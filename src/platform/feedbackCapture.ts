/**
 * 按需加载的 WebKit PWA 友好截屏与图片压缩模块
 *
 * 设计要点：
 * - 不依赖 getDisplayMedia（iPad Safari PWA 兼容性差），采用纯同源 Canvas + SVG 序列化合成管线；
 * - 严格限制画布边长（≤1280px）、DPR（≤1.5）与输出字节预算（默认 ≤360 KiB，服务端硬上限 512 KiB），并在 finally 中归零画布释放内存；
 * - 重点保障 SVG 棋盘（Board19Svg / MiniBoardThumbnail / 趋势图 / 图标）真实可辨：解析 CSS 变量与 currentColor、移除瞬态动画层、必要时降级去掉 SVG filter；
 * - 遇到 `[data-feedback-exclude="true"]` 跳过渲染；遇到 `[data-feedback-redact="true"]`、密码/邮箱框及表单输入值做遮罩脱敏，绝不采集敏感内容；
 * - 兼容 Safari WebP `toBlob` 静默回退 PNG 的已知行为，自动降级为 JPEG 多档质量压缩与尺寸缩放。
 */
import {
  type FeedbackImageMime,
  MAX_FEEDBACK_MANUAL_FILE_BYTES,
  TARGET_FEEDBACK_IMAGE_BYTES,
} from '../../shared/feedback';

export interface CapturedScreenshot {
  blob: Blob;
  contentType: FeedbackImageMime;
  width: number;
  height: number;
  byteLength: number;
}

const DEFAULT_MAX_EDGE = 1280;
const JPEG_QUALITIES = [0.82, 0.72, 0.6, 0.48] as const;
const TRANSIENT_SVG_CLASSES = ['.go-impact-ripple', '.go-stone-vanish'];

const SVG_PAINT_ATTRS = ['fill', 'stroke', 'stop-color', 'flood-color', 'color', 'font-family'];

function resolveCssVarsInString(input: string, computed: CSSStyleDeclaration, fallbackColor: string): string {
  let out = input;
  if (out.includes('var(')) {
    out = out.replace(/var\(\s*(--[A-Za-z0-9_-]+)\s*(?:,\s*([^)]+))?\)/g, (_m, varName: string, fallback?: string) => {
      const val = computed.getPropertyValue(varName).trim();
      if (val) return val;
      if (fallback) return fallback.trim();
      return fallbackColor;
    });
  }
  if (out === 'currentColor') {
    return computed.color || fallbackColor;
  }
  return out;
}

/**
 * 将 DOM 中的 SVG 克隆并规范化为独立可光栅化的 SVG XML 字符串。
 * 导出供单元测试直接验证 CSS 变量解析、瞬态动效剔除与尺寸/命名空间补全。
 */
export function prepareSvgCloneForRasterization(
  svg: SVGSVGElement,
  width: number,
  height: number,
  options?: { stripFilters?: boolean; fallbackColor?: string },
): string {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  const computed = window.getComputedStyle(svg);
  const fallbackColor = options?.fallbackColor ?? (computed.color || '#f0ece4');

  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', String(Math.max(1, Math.round(width))));
  clone.setAttribute('height', String(Math.max(1, Math.round(height))));
  if (!clone.getAttribute('viewBox')) {
    const vbW = Math.max(1, Math.round(width));
    const vbH = Math.max(1, Math.round(height));
    clone.setAttribute('viewBox', `0 0 ${vbW} ${vbH}`);
  }

  for (const selector of TRANSIENT_SVG_CLASSES) {
    for (const el of clone.querySelectorAll(selector)) {
      el.remove();
    }
  }

  if (options?.stripFilters) {
    for (const el of clone.querySelectorAll('filter')) {
      el.remove();
    }
    for (const el of clone.querySelectorAll('[filter]')) {
      el.removeAttribute('filter');
    }
  }

  // 解析 SVG 根与子节点上的 CSS 变量与 currentColor
  const allElements: Element[] = [clone, ...Array.from(clone.querySelectorAll('*'))];
  for (const el of allElements) {
    if (el.getAttribute('data-feedback-exclude') === 'true') {
      el.remove();
      continue;
    }
    for (const attr of SVG_PAINT_ATTRS) {
      const val = el.getAttribute(attr);
      if (!val) continue;
      if (val.includes('var(') || val === 'currentColor') {
        el.setAttribute(attr, resolveCssVarsInString(val, computed, fallbackColor));
      }
    }
    const inlineStyle = el.getAttribute('style');
    if (inlineStyle && (inlineStyle.includes('var(') || inlineStyle.includes('currentColor'))) {
      el.setAttribute('style', resolveCssVarsInString(inlineStyle, computed, fallbackColor));
    }
    // 将无显式 stroke/fill 属性且依赖 CSS currentColor 的 Lucide 图标补全颜色
    if (el.tagName.toLowerCase() === 'svg') {
      const rootFill = el.getAttribute('fill');
      if (rootFill === 'currentColor') el.setAttribute('fill', fallbackColor);
      const rootStroke = el.getAttribute('stroke');
      if (rootStroke === 'currentColor') el.setAttribute('stroke', fallbackColor);
    }
  }

  const serializer = new XMLSerializer();
  return serializer.serializeToString(clone);
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality?: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), mime, quality);
    } catch {
      resolve(null);
    }
  });
}

function makeScaledCanvas(source: HTMLCanvasElement, scale: number): HTMLCanvasElement {
  const next = document.createElement('canvas');
  next.width = Math.max(32, Math.round(source.width * scale));
  next.height = Math.max(32, Math.round(source.height * scale));
  const ctx = next.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#0f1219';
    ctx.fillRect(0, 0, next.width, next.height);
    ctx.drawImage(source, 0, 0, next.width, next.height);
  }
  return next;
}

/**
 * 将画布编码并压缩至目标字节上限以内：
 * 1. 优先 WebP（0.82），若 Safari 静默回退 PNG 或超限，立即改走 JPEG 多档质量；
 * 2. 若仍超出上限，缩小至 0.75 倍再编码一轮 JPEG。
 */
export async function encodeCanvasWithinBudget(
  canvas: HTMLCanvasElement,
  maxBytes = TARGET_FEEDBACK_IMAGE_BYTES,
): Promise<CapturedScreenshot> {
  const webpBlob = await canvasToBlob(canvas, 'image/webp', 0.82);
  if (webpBlob && webpBlob.type === 'image/webp' && webpBlob.size > 0 && webpBlob.size <= maxBytes) {
    return {
      blob: webpBlob,
      contentType: 'image/webp',
      width: canvas.width,
      height: canvas.height,
      byteLength: webpBlob.size,
    };
  }

  for (const q of JPEG_QUALITIES) {
    const jpegBlob = await canvasToBlob(canvas, 'image/jpeg', q);
    if (jpegBlob && jpegBlob.type === 'image/jpeg' && jpegBlob.size > 0 && jpegBlob.size <= maxBytes) {
      return {
        blob: jpegBlob,
        contentType: 'image/jpeg',
        width: canvas.width,
        height: canvas.height,
        byteLength: jpegBlob.size,
      };
    }
  }

  // 若仍超限（如超高细节棋盘），缩放到 75% 再做 JPEG 压缩
  const scaled = makeScaledCanvas(canvas, 0.75);
  try {
    for (const q of [0.78, 0.62, 0.46] as const) {
      const jpegBlob = await canvasToBlob(scaled, 'image/jpeg', q);
      if (jpegBlob && jpegBlob.size > 0 && jpegBlob.size <= maxBytes) {
        const mime: FeedbackImageMime =
          jpegBlob.type === 'image/png' ? 'image/png' : jpegBlob.type === 'image/webp' ? 'image/webp' : 'image/jpeg';
        return {
          blob: jpegBlob,
          contentType: mime,
          width: scaled.width,
          height: scaled.height,
          byteLength: jpegBlob.size,
        };
      }
    }
    throw new Error('feedback_image_too_large');
  } finally {
    scaled.width = 0;
    scaled.height = 0;
  }
}

function parseRgbaAlpha(color: string): number {
  const trimmed = color.trim();
  if (!trimmed || trimmed === 'transparent') return 0;
  const rgba = /^rgba\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+\s*,\s*([\d.]+)\s*\)$/i.exec(trimmed);
  if (rgba) return Number(rgba[1]);
  return 1;
}

function parseBorderRadius(style: CSSStyleDeclaration, w: number, h: number): number {
  const raw = Number.parseFloat(style.borderTopLeftRadius || '0');
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  return Math.min(raw, w / 2, h / 2);
}

function traceRoundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  if (radius <= 0.5) {
    ctx.rect(x, y, w, h);
    return;
  }
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, radius);
    return;
  }
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function loadImageWithTimeout(src: string, timeoutMs = 1500): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    let settled = false;
    const finish = (res: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      resolve(res);
    };
    const timer = window.setTimeout(() => finish(null), timeoutMs);
    img.onload = () => finish(img);
    img.onerror = () => finish(null);
    img.src = src;
  });
}

function isSafeSameOriginImage(img: HTMLImageElement): boolean {
  const src = img.currentSrc || img.src;
  if (!src) return false;
  if (src.startsWith('data:image/') || src.startsWith('blob:')) return true;
  try {
    const parsed = new URL(src, window.location.href);
    return parsed.origin === window.location.origin;
  } catch {
    return false;
  }
}

/**
 * 检测 `.sr-only` 与常见视觉隐藏元素（clip / clip-path / 1×1 裁切盒），避免隐藏无障碍文本混入截图。
 */
export function isVisuallyHiddenElement(
  el: Element,
  style: CSSStyleDeclaration,
  rect: { width: number; height: number },
): boolean {
  if (el.classList.contains('sr-only')) return true;
  if (style.clipPath === 'inset(50%)') return true;
  if (/^rect\(\s*0(?:px)?\s*,\s*0(?:px)?\s*,\s*0(?:px)?\s*,\s*0(?:px)?\s*\)$/i.test(style.clip || '')) {
    return true;
  }
  if (
    rect.width > 0 &&
    rect.height > 0 &&
    rect.width <= 1 &&
    rect.height <= 1 &&
    style.overflow === 'hidden'
  ) {
    return true;
  }
  return false;
}

export function resolveSemanticGradientFallback(el: Element, isNight: boolean): string[] | null {
  if (el.classList.contains('go-btn-primary')) {
    return isNight ? ['#ffca73', '#ff9933', '#e07615'] : ['#3c332b', '#241e19', '#16120f'];
  }
  if (el.classList.contains('go-btn-emerald')) {
    return ['#17aa75', '#0d8257', '#096643'];
  }
  if (el.classList.contains('go-btn-warm')) {
    return isNight ? ['rgba(255, 190, 96, 0.34)', 'rgba(196, 108, 22, 0.28)'] : ['#fae7c3', '#e9c98e'];
  }
  if (el.classList.contains('go-btn-secondary')) {
    return isNight ? ['#272d3d', '#191d28'] : ['#fbf7ee', '#e9dec9'];
  }
  if (el.classList.contains('go-btn-danger')) {
    return ['rgba(225, 29, 72, 0.32)', 'rgba(136, 19, 55, 0.34)'];
  }
  if (el.classList.contains('go-seal')) {
    return ['rgba(196, 48, 36, 0.94)', 'rgba(148, 28, 20, 0.96)'];
  }
  if (el.classList.contains('go-seal-jade')) {
    return ['rgba(14, 134, 93, 0.94)', 'rgba(8, 92, 64, 0.96)'];
  }
  if (el.classList.contains('go-seal-gold')) {
    return ['rgba(255, 178, 72, 0.24)', 'rgba(180, 92, 18, 0.22)'];
  }
  if (el.classList.contains('go-lacquer-frame')) {
    return isNight
      ? ['rgba(20, 23, 31, 0.94)', 'rgba(11, 13, 19, 0.97)']
      : ['rgba(253, 250, 244, 0.97)', 'rgba(244, 237, 224, 0.98)'];
  }
  if (el.classList.contains('go-board-slab')) {
    return isNight ? ['#986832', '#6b431b', '#44270d'] : ['#b88a4f', '#946834', '#6e4a20'];
  }
  const testId = el.getAttribute('data-testid');
  if (testId === 'daily-goal-bar' || testId === 'next-seal-bar') {
    return ['#ff7a18', '#ffd07a'];
  }
  return null;
}

function shouldSkipSubtree(el: Element, style: CSSStyleDeclaration): boolean {
  if (el.getAttribute('data-feedback-exclude') === 'true') return true;
  if (el.classList.contains('go-vr-vignette')) return true;
  if (
    el.getAttribute('aria-hidden') === 'true' &&
    style.position === 'fixed' &&
    style.pointerEvents === 'none'
  ) {
    return true;
  }
  if (style.display === 'none' || style.visibility === 'hidden') return true;
  const opacity = Number.parseFloat(style.opacity || '1');
  if (Number.isFinite(opacity) && opacity <= 0.01) return true;
  const tag = el.tagName.toLowerCase();
  if (tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'template') return true;
  return false;
}

function isSensitiveRedactElement(el: Element): boolean {
  if (el.getAttribute('data-feedback-redact') === 'true') return true;
  const tag = el.tagName.toLowerCase();
  if (tag === 'input') {
    const type = (el.getAttribute('type') ?? 'text').toLowerCase();
    return type === 'password' || type === 'email';
  }
  return false;
}

function drawRedactedBox(
  ctx: CanvasRenderingContext2D,
  rect: DOMRect,
  isNight: boolean,
): void {
  ctx.save();
  traceRoundedRect(ctx, rect.left, rect.top, rect.width, rect.height, 8);
  ctx.fillStyle = isNight ? '#1c212c' : '#e2dbd0';
  ctx.fill();
  ctx.strokeStyle = isNight ? 'rgba(255, 255, 255, 0.14)' : 'rgba(28, 25, 23, 0.16)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
}

function drawElementBox(
  ctx: CanvasRenderingContext2D,
  el: Element,
  rect: DOMRect,
  style: CSSStyleDeclaration,
): void {
  if (rect.width <= 0 || rect.height <= 0) return;
  const radius = parseBorderRadius(style, rect.width, rect.height);
  const bgAlpha = parseRgbaAlpha(style.backgroundColor);

  if (bgAlpha > 0.01) {
    ctx.save();
    traceRoundedRect(ctx, rect.left, rect.top, rect.width, rect.height, radius);
    ctx.fillStyle = style.backgroundColor;
    ctx.fill();
    ctx.restore();
  } else {
    const isNight = document.documentElement.getAttribute('data-theme') !== 'day';
    const fillColors = resolveSemanticGradientFallback(el, isNight);
    if (fillColors && fillColors.length >= 2) {
      ctx.save();
      traceRoundedRect(ctx, rect.left, rect.top, rect.width, rect.height, radius);
      const grad = ctx.createLinearGradient(rect.left, rect.top, rect.left, rect.top + rect.height);
      const step = 1 / (fillColors.length - 1);
      for (let idx = 0; idx < fillColors.length; idx++) {
        grad.addColorStop(Math.min(1, idx * step), fillColors[idx]!);
      }
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.restore();
    } else if (fillColors && fillColors.length === 1) {
      ctx.save();
      traceRoundedRect(ctx, rect.left, rect.top, rect.width, rect.height, radius);
      ctx.fillStyle = fillColors[0]!;
      ctx.fill();
      ctx.restore();
    }
  }

  const bt = Number.parseFloat(style.borderTopWidth || '0');
  const borderAlpha = parseRgbaAlpha(style.borderTopColor);
  if (bt > 0 && borderAlpha > 0.01 && style.borderTopStyle !== 'none') {
    ctx.save();
    traceRoundedRect(ctx, rect.left + bt / 2, rect.top + bt / 2, Math.max(0, rect.width - bt), Math.max(0, rect.height - bt), radius);
    ctx.strokeStyle = style.borderTopColor;
    ctx.lineWidth = Math.min(bt, 4);
    ctx.stroke();
    ctx.restore();
  }
}

async function drawSvgElement(
  ctx: CanvasRenderingContext2D,
  svg: SVGSVGElement,
  rect: DOMRect,
): Promise<boolean> {
  if (rect.width < 2 || rect.height < 2) return false;
  const xml = prepareSvgCloneForRasterization(svg, rect.width, rect.height);
  const src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`;
  let img = await loadImageWithTimeout(src, 1500);

  if (!img) {
    // 某些旧版 WebKit 对 SVG <filter> 光栅化失败时降级剥离 filter 重试
    const fallbackXml = prepareSvgCloneForRasterization(svg, rect.width, rect.height, {
      stripFilters: true,
    });
    img = await loadImageWithTimeout(
      `data:image/svg+xml;charset=utf-8,${encodeURIComponent(fallbackXml)}`,
      1200,
    );
  }
  if (!img) return false;
  ctx.drawImage(img, rect.left, rect.top, rect.width, rect.height);
  return true;
}

function drawTextNode(
  ctx: CanvasRenderingContext2D,
  node: Text,
  style: CSSStyleDeclaration,
  vw: number,
  vh: number,
): void {
  const raw = node.nodeValue ?? '';
  if (!raw.trim()) return;
  const fontSize = Number.parseFloat(style.fontSize || '14');
  if (!Number.isFinite(fontSize) || fontSize <= 0) return;

  let range: Range;
  try {
    range = document.createRange();
    range.selectNodeContents(node);
  } catch {
    return;
  }
  const rect = range.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;
  if (rect.right < 0 || rect.bottom < 0 || rect.left > vw || rect.top > vh) return;

  const fontWeight = style.fontWeight || '400';
  const fontFamily = style.fontFamily || 'sans-serif';
  ctx.save();
  ctx.font = `${fontWeight} ${fontSize}px ${fontFamily}`;
  ctx.fillStyle = style.color || '#f0ece4';
  ctx.textBaseline = 'top';
  ctx.fillText(raw.trim().slice(0, 180), rect.left, rect.top, Math.max(rect.width + 6, 16));
  ctx.restore();
}

interface DrawEntry {
  el: Element;
  style: CSSStyleDeclaration;
  rect: DOMRect;
  layer: number;
  zIndex: number;
  order: number;
}

function collectDrawableEntries(
  root: Element,
  vw: number,
  vh: number,
): { entries: DrawEntry[]; redactedRects: DOMRect[] } {
  const entries: DrawEntry[] = [];
  const redactedRects: DOMRect[] = [];
  let order = 0;

  const walk = (el: Element, layer: number, zIndex: number) => {
    const style = window.getComputedStyle(el);
    if (shouldSkipSubtree(el, style)) return;

    const rect = el.getBoundingClientRect();
    if (isVisuallyHiddenElement(el, style, rect)) return;
    if (isSensitiveRedactElement(el)) {
      if (rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.right > 0 && rect.top < vh && rect.left < vw) {
        redactedRects.push(rect);
      }
      return;
    }

    const pos = style.position;
    let nextLayer = layer;
    let nextZ = zIndex;
    if (pos === 'fixed' || pos === 'absolute' || pos === 'sticky') {
      const parsedZ = Number.parseInt(style.zIndex, 10);
      if (pos === 'fixed') nextLayer = Math.max(layer, 2);
      else if (Number.isFinite(parsedZ) && parsedZ >= 20) nextLayer = Math.max(layer, 1);
      if (Number.isFinite(parsedZ)) nextZ = parsedZ;
    }

    const tag = el.tagName.toLowerCase();
    const visibleInViewport =
      rect.width > 0 && rect.height > 0 && rect.right > 0 && rect.bottom > 0 && rect.left < vw && rect.top < vh;

    if (visibleInViewport) {
      entries.push({ el, style, rect, layer: nextLayer, zIndex: nextZ, order: order++ });
    }

    // SVG 整棵子树由 drawSvgElement 统一光栅化，不再展开子标签
    if (tag === 'svg' || tag === 'canvas' || tag === 'img' || tag === 'input' || tag === 'textarea') {
      return;
    }

    for (const child of el.children) {
      walk(child, nextLayer, nextZ);
    }
  };

  walk(root, 0, 0);
  entries.sort((a, b) => a.layer - b.layer || a.zIndex - b.zIndex || a.order - b.order);
  return { entries, redactedRects };
}

/**
 * 截取当前应用可见画面（自动排除 feedback 入口与弹窗、脱敏敏感区域与输入框）。
 */
export async function captureAppScreenshot(opts?: {
  root?: HTMLElement;
  maxEdge?: number;
  maxBytes?: number;
}): Promise<CapturedScreenshot> {
  const root = opts?.root ?? document.getElementById('root') ?? document.body;
  const maxEdge = opts?.maxEdge ?? DEFAULT_MAX_EDGE;
  const maxBytes = opts?.maxBytes ?? TARGET_FEEDBACK_IMAGE_BYTES;

  const vw = Math.max(320, Math.round(window.innerWidth || 1024));
  const vh = Math.max(240, Math.round(window.innerHeight || 768));
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  const scale = Math.min(dpr, maxEdge / Math.max(vw, vh));

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(32, Math.round(vw * scale));
  canvas.height = Math.max(32, Math.round(vh * scale));

  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('canvas_unavailable');
    }

    ctx.scale(scale, scale);

    const isNight = document.documentElement.getAttribute('data-theme') !== 'day';
    const rootBg = window.getComputedStyle(document.documentElement).backgroundColor;
    ctx.fillStyle = parseRgbaAlpha(rootBg) > 0.05 ? rootBg : isNight ? '#07080b' : '#f3efe8';
    ctx.fillRect(0, 0, vw, vh);

    const { entries, redactedRects } = collectDrawableEntries(root, vw, vh);
    let drewAnyVisual = false;

    for (const entry of entries) {
      const { el, style, rect } = entry;
      const tag = el.tagName.toLowerCase();

      if (tag === 'svg') {
        const ok = await drawSvgElement(ctx, el as SVGSVGElement, rect);
        if (ok) drewAnyVisual = true;
        continue;
      }

      if (tag === 'canvas') {
        try {
          ctx.drawImage(el as HTMLCanvasElement, rect.left, rect.top, rect.width, rect.height);
          drewAnyVisual = true;
        } catch {
          // 跨域污染或不可读取画布时跳过
        }
        continue;
      }

      if (tag === 'img') {
        const img = el as HTMLImageElement;
        if (img.complete && img.naturalWidth > 0 && isSafeSameOriginImage(img)) {
          try {
            const radius = parseBorderRadius(style, rect.width, rect.height);
            ctx.save();
            traceRoundedRect(ctx, rect.left, rect.top, rect.width, rect.height, radius);
            ctx.clip();
            ctx.drawImage(img, rect.left, rect.top, rect.width, rect.height);
            ctx.restore();
            drewAnyVisual = true;
          } catch {
            // ignore tainted image
          }
        }
        continue;
      }

      if (tag === 'input' || tag === 'textarea') {
        // 输入框仅绘制空壳轮廓，绝不截取其中输入的文字/邮箱/口令
        drawElementBox(ctx, el, rect, style);
        continue;
      }

      drawElementBox(ctx, el, rect, style);
      if (parseRgbaAlpha(style.backgroundColor) > 0.05) {
        drewAnyVisual = true;
      }

      // 仅绘制该元素直接拥有的文本子节点
      for (const childNode of el.childNodes) {
        if (childNode.nodeType === Node.TEXT_NODE) {
          drawTextNode(ctx, childNode as Text, style, vw, vh);
        }
      }
    }

    for (const rr of redactedRects) {
      drawRedactedBox(ctx, rr, isNight);
    }

    if (!drewAnyVisual) {
      throw new Error('empty_capture');
    }

    return await encodeCanvasWithinBudget(canvas, maxBytes);
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * 压缩用户手动选择的图片文件（重绘到受控画布以去除 EXIF/GPS 并控制在字节预算内）。
 */
export async function compressFeedbackImageFile(
  file: File,
  opts?: { maxEdge?: number; maxBytes?: number },
): Promise<CapturedScreenshot> {
  const allowedTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
  if (!allowedTypes.has(file.type)) {
    throw new Error('feedback_image_format');
  }
  if (file.size <= 0 || file.size > MAX_FEEDBACK_MANUAL_FILE_BYTES) {
    throw new Error('feedback_image_file_too_large');
  }

  const maxEdge = opts?.maxEdge ?? DEFAULT_MAX_EDGE;
  const maxBytes = opts?.maxBytes ?? TARGET_FEEDBACK_IMAGE_BYTES;
  const objectUrl = URL.createObjectURL(file);
  const canvas = document.createElement('canvas');

  try {
    const img = await loadImageWithTimeout(objectUrl, 5000);
    if (!img || img.naturalWidth <= 0 || img.naturalHeight <= 0) {
      throw new Error('feedback_image_process');
    }

    const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight));
    const width = Math.max(32, Math.round(img.naturalWidth * scale));
    const height = Math.max(32, Math.round(img.naturalHeight * scale));

    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('feedback_image_process');

    ctx.fillStyle = '#0f1219';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    return await encodeCanvasWithinBudget(canvas, maxBytes);
  } finally {
    URL.revokeObjectURL(objectUrl);
    canvas.width = 0;
    canvas.height = 0;
  }
}
