/**
 * 弈客少儿围棋 / 弈客围棋公开分享链接校验与缓存 Key 归一化工具
 *
 * 供前端导入弹窗（`src/`）与 Cloudflare Worker（`worker/`）共享，纯标准 TS 实现，零外部依赖。
 */

const MAX_URL_LENGTH = 1024;
const NUMERIC_ID_RE = /^\d{4,24}$/;
const BASE64_PARAM_RE = /^[A-Za-z0-9+/=_%-]+$/;
const TRAILING_PUNCT_RE = /[，。！？、；：）》」』\]】"'》.,!?;:)]+$/;

export interface ParsedYikeShareUrl {
  canonicalUrl: string;
  cacheKey: string;
}

/** 从纯链接或夹杂文案的分享文本中提取首个 HTTP(S) URL */
export function extractFirstHttpUrl(text: string): string | null {
  const match = /https?:\/\/[^\s"'<>]+/i.exec(text);
  if (!match) return null;
  const cleaned = match[0].replace(TRAILING_PUNCT_RE, '');
  return cleaned.length > 0 ? cleaned : null;
}

function decodeBase64Utf8(raw: string): string | null {
  try {
    const unescaped = decodeURIComponent(raw);
    const normalized = unescaped.replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (normalized.length % 4)) % 4;
    const padded = normalized + '='.repeat(padLen);
    return atob(padded);
  } catch {
    return null;
  }
}

function extractNumericDepotId(jsonText: string): string | null {
  try {
    const parsed: unknown = JSON.parse(jsonText);
    if (!parsed || typeof parsed !== 'object') return null;
    const record = parsed as Record<string, unknown>;
    const candidate = record.userSgfDepotId ?? record.famousSgfDepotId;
    if (typeof candidate === 'number' && Number.isSafeInteger(candidate) && candidate > 0) {
      const str = String(candidate);
      return NUMERIC_ID_RE.test(str) ? str : null;
    }
    if (typeof candidate === 'string' && NUMERIC_ID_RE.test(candidate.trim())) {
      return candidate.trim();
    }
    return null;
  } catch {
    return null;
  }
}

/** 解码弈客 `p` 参数（最多 2 层 Base64 JSON），提取正整数棋谱库 ID */
export function tryExtractYikeDepotIdFromParam(pParam: string): string | null {
  const trimmed = pParam.trim();
  if (!trimmed || !BASE64_PARAM_RE.test(trimmed)) return null;

  const firstLayer = decodeBase64Utf8(trimmed);
  if (!firstLayer) return null;

  const directId = extractNumericDepotId(firstLayer);
  if (directId) return directId;

  const secondLayer = decodeBase64Utf8(firstLayer.trim());
  if (!secondLayer) return null;

  return extractNumericDepotId(secondLayer);
}

function fnv1aHex32(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * 校验并归一化弈客公开分享链接（严格限定域名白名单以防 SSRF），同时计算确定性 R2 缓存 Key。
 */
export function parseYikeShareUrl(input: string): ParsedYikeShareUrl | null {
  const rawUrl = extractFirstHttpUrl(input);
  if (!rawUrl || rawUrl.length > MAX_URL_LENGTH) return null;

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  const hostname = parsed.hostname.toLowerCase();
  const isYikeHost = hostname === 'yikeweiqi.com' || hostname.endsWith('.yikeweiqi.com');
  if (!isYikeHost) return null;

  const pathname = parsed.pathname;
  if (pathname.startsWith('/api/') || pathname.includes('..')) {
    return null;
  }

  if (pathname === '/' && !parsed.search) {
    return null;
  }

  if (pathname === '/ifk/chess_detail') {
    const pParam = parsed.searchParams.get('p')?.trim() ?? '';
    if (!pParam || !BASE64_PARAM_RE.test(pParam)) {
      return null;
    }
  }

  parsed.protocol = 'https:';
  parsed.hash = '';
  parsed.username = '';
  parsed.password = '';

  const canonicalUrl = parsed.toString();
  if (canonicalUrl.length > MAX_URL_LENGTH) return null;

  const pParam = parsed.searchParams.get('p');
  const depotId = pParam ? tryExtractYikeDepotIdFromParam(pParam) : null;
  const queryId = parsed.searchParams.get('id')?.trim() ?? '';

  let cacheKey: string;
  if (depotId) {
    cacheKey = `kifu-cache/yike-depot-${depotId}.sgf`;
  } else if (NUMERIC_ID_RE.test(queryId)) {
    cacheKey = `kifu-cache/yike-id-${queryId}.sgf`;
  } else {
    cacheKey = `kifu-cache/yike-url-${fnv1aHex32(canonicalUrl)}.sgf`;
  }

  return { canonicalUrl, cacheKey };
}
