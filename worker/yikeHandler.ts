/**
 * 弈客公开棋谱分享链接提取处理器（`GET /api/yike-sgf?url=...`）
 *
 * 通过 Cloudflare Browser Run（`env.BROWSER.script`）打开弈客公开分享页，
 * 拦截其自身「下载」按钮生成的 SGF Blob，并在 `MODEL_BUCKET` 中按确定性 Key 缓存。
 * 不导入 `cloudflare:workers` 运行时模块，以便在 Vitest 中直接进行单元测试。
 */
import { parseYikeShareUrl } from '../shared/yike';

const MAX_SGF_CHARS = 512_000;

export interface BrowserScriptBinding {
  script(
    code: string,
    options?: { library?: 'playwright' | 'puppeteer'; timeout?: number; keepAlive?: number },
  ): Promise<Response>;
  closeSession(sessionId: string): Promise<unknown>;
}

export interface KifuCacheBucket {
  get(key: string): Promise<{ text(): Promise<string> } | null>;
  put(
    key: string,
    value: string,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<unknown>;
}

export interface YikeHandlerDeps {
  browser?: BrowserScriptBinding;
  bucket?: KifuCacheBucket;
  isAuthorized: boolean;
  waitUntil?: (promise: Promise<unknown>) => void;
}

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Cross-Origin-Resource-Policy': 'cross-origin',
  'Cache-Control': 'no-store',
};

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return Response.json(body, {
    status,
    headers: CORS_HEADERS,
  });
}

function buildPlaywrightExtractScript(canonicalUrl: string): string {
  const urlLiteral = JSON.stringify(canonicalUrl);
  return `async ({ page }) => {
  await page.route('**/*', (route) => {
    const type = route.request().resourceType();
    if (type === 'image' || type === 'font' || type === 'media') {
      return route.abort();
    }
    return route.continue();
  });

  await page.addInitScript(() => {
    const OrigBlob = window.Blob;
    window.__goCoachCapturedSgf = '';
    function WrappedBlob(parts, options) {
      try {
        if (Array.isArray(parts)) {
          const text = parts
            .map((part) => (typeof part === 'string' ? part : ''))
            .join('')
            .trim();
          if (text.startsWith('(;')) {
            window.__goCoachCapturedSgf = text;
          }
        }
      } catch {}
      return new OrigBlob(parts, options);
    }
    WrappedBlob.prototype = OrigBlob.prototype;
    window.Blob = WrappedBlob;
  });

  await page.goto(${urlLiteral}, { waitUntil: 'domcontentloaded', timeout: 18000 });
  const dl = page.locator('a', { hasText: '下载' }).first();
  await dl.waitFor({ state: 'visible', timeout: 15000 });

  for (let i = 0; i < 12; i++) {
    await dl.click();
    const sgf = await page.evaluate(() => window.__goCoachCapturedSgf || '');
    if (typeof sgf === 'string' && sgf.trim().startsWith('(;')) {
      return { sgf: sgf.trim() };
    }
    await page.waitForTimeout(400);
  }
  return { sgf: '' };
}`;
}

function extractSgfFromScriptPayload(payload: unknown): string {
  if (!payload || typeof payload !== 'object') return '';
  const root = payload as Record<string, unknown>;
  const result = root.result;
  if (!result || typeof result !== 'object') return '';
  const sgf = (result as Record<string, unknown>).sgf;
  return typeof sgf === 'string' ? sgf.trim() : '';
}

export async function handleYikeSgfRequest(
  request: Request,
  url: URL,
  deps: YikeHandlerDeps,
): Promise<Response> {
  if (request.method !== 'GET') {
    return jsonResponse({ error: '仅支持 GET 请求' }, 405);
  }

  if (!deps.isAuthorized) {
    return jsonResponse(
      { error: '解析弈客链接需要先在左下角「设置」中填入正确的家庭访问口令' },
      401,
    );
  }

  const rawTarget = url.searchParams.get('url') ?? '';
  const parsed = parseYikeShareUrl(rawTarget);
  if (!parsed) {
    return jsonResponse({ error: '未识别到有效的弈客棋谱分享链接' }, 400);
  }

  if (deps.bucket) {
    try {
      const hit = await deps.bucket.get(parsed.cacheKey);
      if (hit) {
        const cachedSgf = (await hit.text()).trim();
        if (cachedSgf.startsWith('(;') && cachedSgf.length <= MAX_SGF_CHARS) {
          return jsonResponse({
            ok: true,
            sgf: cachedSgf,
            cached: true,
            canonicalUrl: parsed.canonicalUrl,
          });
        }
      }
    } catch {
      // 缓存读取失败时降级为实时提取
    }
  }

  if (!deps.browser) {
    return jsonResponse(
      { error: '当前本地环境未连接云端浏览器，请打开弈客页面点「下载」后用本地文件导入' },
      503,
    );
  }

  let scriptRes: Response | null = null;
  let sessionId: string | null = null;
  try {
    const code = buildPlaywrightExtractScript(parsed.canonicalUrl);
    scriptRes = await deps.browser.script(code, {
      library: 'playwright',
      timeout: 28_000,
      keepAlive: 10_000,
    });
    sessionId = scriptRes.headers.get('cf-browser-session-id');

    if (scriptRes.status === 429) {
      return jsonResponse(
        { error: '云端浏览器正忙（免费版每 20 秒限开 1 次），请稍候重试或打开原网页下载' },
        429,
      );
    }

    if (!scriptRes.ok) {
      return jsonResponse(
        {
          error: `云端浏览器访问弈客失败（HTTP ${scriptRes.status}），可打开原网页点「下载」后导入`,
        },
        502,
      );
    }

    let payload: unknown;
    try {
      payload = await scriptRes.json();
    } catch {
      return jsonResponse(
        { error: '未能从该弈客页面提取到棋谱，请确认链接有效或打开原网页下载' },
        422,
      );
    }

    const sgf = extractSgfFromScriptPayload(payload);
    if (!sgf.startsWith('(;') || sgf.length > MAX_SGF_CHARS) {
      return jsonResponse(
        { error: '未能从该弈客页面提取到棋谱，请确认链接有效或打开原网页下载' },
        422,
      );
    }

    if (deps.bucket) {
      const putPromise = deps.bucket
        .put(parsed.cacheKey, sgf, {
          httpMetadata: { contentType: 'application/x-go-sgf; charset=utf-8' },
        })
        .catch(() => {});
      if (deps.waitUntil) deps.waitUntil(putPromise);
      else await putPromise;
    }

    return jsonResponse({
      ok: true,
      sgf,
      cached: false,
      canonicalUrl: parsed.canonicalUrl,
    });
  } catch {
    return jsonResponse(
      { error: '云端浏览器访问弈客超时或异常，请稍候重试或打开原网页点「下载」后导入' },
      502,
    );
  } finally {
    if (sessionId) {
      const closePromise = deps.browser.closeSession(sessionId).catch(() => {});
      if (deps.waitUntil) deps.waitUntil(closePromise);
      else await closePromise;
    }
  }
}
