/**
 * 野狐 / 弈客分享链接导入工具
 *
 * - 野狐：提取 `chessid`，直连官方 H5 公开接口（返回 `Access-Control-Allow-Origin: *`）；
 * - 弈客：校验分享链接白名单后，经同源 Worker `/api/yike-sgf`（Cloudflare Browser Run + R2 缓存）提取 SGF。
 */
import { parseYikeShareUrl } from '../../shared/yike';

const FOX_FETCH_CHESS_URL = 'https://h5.foxwq.com/yehuDiamond/chessbook_local/YHWQFetchChess';
const CHESS_ID_RE = /^\d{10,24}$/;

export type ImportInput =
  | { kind: 'sgf'; sgf: string }
  | { kind: 'fox'; chessId: string }
  | { kind: 'yike'; canonicalUrl: string }
  | { kind: 'unknown' };

/** 从分享链接、分享文案或纯数字编号中提取野狐 chessid */
export function extractFoxChessId(text: string): string | null {
  const trimmed = text.trim();
  if (CHESS_ID_RE.test(trimmed)) return trimmed;
  const match = /[?&]chessid=(\d{10,24})(?!\d)/i.exec(trimmed);
  return match ? match[1]! : null;
}

/** 判断用户粘贴的内容是 SGF 文本、野狐分享链接还是弈客分享链接 */
export function classifyImportInput(text: string): ImportInput {
  const sgfStart = text.search(/\(\s*;/);
  if (sgfStart >= 0) return { kind: 'sgf', sgf: text.slice(sgfStart).trim() };
  const chessId = extractFoxChessId(text);
  if (chessId) return { kind: 'fox', chessId };
  const yike = parseYikeShareUrl(text);
  if (yike) return { kind: 'yike', canonicalUrl: yike.canonicalUrl };
  return { kind: 'unknown' };
}

interface FoxFetchChessResponse {
  result?: number;
  chess?: string;
}

export async function fetchFoxSgf(
  chessId: string,
  opts: { timeoutMs?: number; fetchImpl?: typeof fetch } = {},
): Promise<string> {
  if (!CHESS_ID_RE.test(chessId)) throw new Error('野狐棋谱编号格式不正确');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 12_000);
  try {
    const res = await (opts.fetchImpl ?? fetch)(`${FOX_FETCH_CHESS_URL}?chessid=${chessId}`, {
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`野狐棋谱服务暂时不可用（HTTP ${res.status}），可改用本地 SGF 文件导入`);
    }
    const data = (await res.json()) as FoxFetchChessResponse;
    const sgf = typeof data.chess === 'string' ? data.chess.trim() : '';
    if (data.result !== 0 || !sgf.startsWith('(;')) {
      throw new Error('没有找到这盘棋谱，请确认分享链接完整，或改用本地 SGF 文件导入');
    }
    return sgf;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('连接野狐超时，请检查网络后重试');
    }
    if (err instanceof TypeError) {
      throw new Error('无法连接野狐服务器，请检查网络后重试');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

interface YikeSgfApiResponse {
  ok?: boolean;
  sgf?: string;
  error?: string;
}

export async function fetchYikeSgf(
  canonicalUrl: string,
  opts: { passcode?: string; timeoutMs?: number; fetchImpl?: typeof fetch } = {},
): Promise<string> {
  const headers: Record<string, string> = {};
  const trimmedCode = opts.passcode?.trim() ?? '';
  if (trimmedCode) {
    headers.Authorization = `Bearer ${trimmedCode}`;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 35_000);
  try {
    const res = await (opts.fetchImpl ?? fetch)(
      `/api/yike-sgf?url=${encodeURIComponent(canonicalUrl)}`,
      {
        headers,
        signal: controller.signal,
      },
    );

    let data: YikeSgfApiResponse | null = null;
    try {
      data = (await res.json()) as YikeSgfApiResponse;
    } catch {
      data = null;
    }

    if (!res.ok) {
      throw new Error(
        data?.error || `弈客棋谱提取失败（HTTP ${res.status}），可打开原网页点「下载」后导入`,
      );
    }

    const sgf = typeof data?.sgf === 'string' ? data.sgf.trim() : '';
    if (!sgf.startsWith('(;')) {
      throw new Error('未能从该弈客页面提取到有效棋谱，可打开原网页点「下载」后导入');
    }
    return sgf;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('提取弈客棋谱超时，请稍候重试或打开原网页点「下载」后导入');
    }
    if (err instanceof TypeError) {
      throw new Error('无法连接星弈服务，请检查网络后重试');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
