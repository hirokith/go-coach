/**
 * 前端全路由管理与本地棋谱快照索引
 *
 * 支持的完整前端路由矩阵：
 * 0. `/`：弈灵首页 (`view = 'home'`)，对弈中心、AI 错题实战特训、棋谱数字化工具箱与最近棋局
 * 1. `/g/:gameId`（可选 `?m=手数`）：人机陪练对弈详情页 (`view = 'play'`, `studyMode = false`)
 * 2. `/review/:gameId`（可选 `?m=手数`、`&drill=1`）：打谱复盘/错手重练详情页 (`view = 'review'`, `studyMode = true`)
 * 3. `/games`：独立棋谱复盘库视图 (`view = 'games'`)
 * 4. `/drills`：独立错题训练视图 (`view = 'drills'`)
 * 5. `/stats`：独立棋力分析视图 (`view = 'stats'`)
 */
import {
  deleteLocalGame,
  loadLastGameId,
  loadLocalGameSnapshot,
  loadLocalPlayerProfile,
  loadRecentGames,
  type LocalGameSnapshot,
  pruneOrphanGameSnapshots,
  type RecentGameEntry,
  saveLastGameId,
  saveLocalGameSnapshot,
  saveLocalPlayerProfile,
  upsertRecentGame,
} from './gameRepository';

export type { LocalGameSnapshot, RecentGameEntry };
export {
  deleteLocalGame,
  loadLocalGameSnapshot,
  loadLocalPlayerProfile,
  loadRecentGames,
  pruneOrphanGameSnapshots,
  saveLocalGameSnapshot,
  saveLocalPlayerProfile,
  upsertRecentGame,
};

const HOME_PATH_RE = /^\/$/;
const PLAY_PATH_RE = /^\/g\/([a-zA-Z0-9_-]{3,48})\/?$/;
const REVIEW_PATH_RE = /^\/review\/([a-zA-Z0-9_-]{3,48})\/?$/;
const GAMES_PATH_RE = /^\/games\/?$/;
const DRILLS_PATH_RE = /^\/drills\/?$/;
const STATS_PATH_RE = /^\/stats\/?$/;

export type AppRouteView = 'home' | 'play' | 'review' | 'games' | 'drills' | 'stats';

export interface ParsedAppRoute {
  view: AppRouteView;
  gameId: string | null;
  moveNum: number | null;
  drill: boolean;
}

export interface ResolvedAppRoute {
  view: AppRouteView;
  gameId: string;
  moveNum: number | null;
  drill: boolean;
  fromUrl: boolean;
}

export function createGameId(): string {
  const ts = Date.now().toString(36);
  const rnd = Math.random().toString(36).slice(2, 6);
  return `g_${ts}_${rnd}`;
}

export function parseMoveNumFromSearch(search: string): { moveNum: number | null; drill: boolean } {
  if (!search) return { moveNum: null, drill: false };
  const qs = search.startsWith('?') ? search.slice(1) : search;
  const params = new URLSearchParams(qs);
  const rawM = params.get('m');
  let moveNum: number | null = null;
  if (rawM !== null && /^\d{1,3}$/.test(rawM.trim())) {
    const parsed = Number.parseInt(rawM.trim(), 10);
    if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 600) {
      moveNum = parsed;
    }
  }
  const drill = params.get('drill') === '1' || params.get('drill') === 'true';
  return { moveNum, drill };
}

/**
 * 解析当前 URL 的 pathname + search 为结构化前端路由；未知非法路径返回 `null`
 */
export function parseAppRoute(pathname: string, search = ''): ParsedAppRoute | null {
  const cleanPath = pathname.trim();
  const { moveNum, drill } = parseMoveNumFromSearch(search);

  if (HOME_PATH_RE.test(cleanPath)) {
    return { view: 'home', gameId: null, moveNum: null, drill: false };
  }

  const playMatch = PLAY_PATH_RE.exec(cleanPath);
  if (playMatch) {
    return { view: 'play', gameId: playMatch[1]!, moveNum, drill };
  }

  const reviewMatch = REVIEW_PATH_RE.exec(cleanPath);
  if (reviewMatch) {
    return { view: 'review', gameId: reviewMatch[1]!, moveNum, drill };
  }

  if (GAMES_PATH_RE.test(cleanPath)) {
    return { view: 'games', gameId: null, moveNum: null, drill: false };
  }

  if (DRILLS_PATH_RE.test(cleanPath)) {
    return { view: 'drills', gameId: null, moveNum: null, drill: false };
  }

  if (STATS_PATH_RE.test(cleanPath)) {
    return { view: 'stats', gameId: null, moveNum: null, drill: false };
  }

  return null;
}

/** 兼容旧调用：从 `/g/:gameId` 或 `/review/:gameId` 提取 `gameId` */
export function parseGameIdFromPathname(pathname: string): string | null {
  const parsed = parseAppRoute(pathname);
  return parsed?.gameId ?? null;
}

export function buildGamePath(gameId: string, moveNum?: number | null): string {
  return buildAppUrl({ view: 'play', gameId, moveNum });
}

export function buildReviewPath(gameId: string, moveNum?: number | null, drill = false): string {
  return buildAppUrl({ view: 'review', gameId, moveNum, drill });
}

export function buildAppUrl(route: {
  view: AppRouteView;
  gameId?: string;
  moveNum?: number | null;
  drill?: boolean;
}): string {
  if (route.view === 'home') return '/';
  if (route.view === 'games') return '/games';
  if (route.view === 'drills') return '/drills';
  if (route.view === 'stats') return '/stats';

  const id = encodeURIComponent(route.gameId || 'default_game');
  const basePath = route.view === 'review' ? `/review/${id}` : `/g/${id}`;
  const params = new URLSearchParams();
  if (typeof route.moveNum === 'number' && Number.isInteger(route.moveNum) && route.moveNum > 0) {
    params.set('m', String(route.moveNum));
  }
  if (route.drill) {
    params.set('drill', '1');
  }
  const qs = params.toString();
  return qs ? `${basePath}?${qs}` : basePath;
}

function getFallbackGameId(): string {
  const saved = loadLastGameId();
  if (saved) {
    return saved;
  }
  const recent = loadRecentGames();
  if (recent[0]) {
    return recent[0].gameId;
  }
  return createGameId();
}

/**
 * 首屏解析完整路由：
 * - 访问根路径 `/` 时直接进入弈灵首页；
 * - 访问 `/g/:id`、`/review/:id`、`/games`、`/drills`、`/stats` 时严格按 URL 进入对应视图；
 * - 遇到未知路径时回退到首页 `/`。
 */
export function resolveInitialGameRoute(): ResolvedAppRoute {
  if (typeof window === 'undefined') {
    return { view: 'home', gameId: 'default_game', moveNum: null, drill: false, fromUrl: false };
  }

  const parsed = parseAppRoute(window.location.pathname, window.location.search);
  const fallbackId = getFallbackGameId();

  if (parsed) {
    const activeGameId = parsed.gameId ?? fallbackId;
    if (parsed.gameId) {
      saveLastGameId(parsed.gameId);
    }
    return {
      view: parsed.view,
      gameId: activeGameId,
      moveNum: parsed.moveNum,
      drill: parsed.drill,
      fromUrl: true,
    };
  }

  try {
    window.history.replaceState(
      { view: 'home', gameId: null, moveNum: null },
      '',
      `/${window.location.hash || ''}`,
    );
  } catch {
    // ignore
  }

  return {
    view: 'home',
    gameId: fallbackId,
    moveNum: null,
    drill: false,
    fromUrl: false,
  };
}

export function pushAppRoute(route: {
  view: AppRouteView;
  gameId?: string;
  moveNum?: number | null;
  drill?: boolean;
}): void {
  if (typeof window === 'undefined') return;
  try {
    if (route.gameId) {
      saveLastGameId(route.gameId);
    }
    const nextUrl = buildAppUrl(route);
    const curUrl = `${window.location.pathname}${window.location.search}`;
    if (curUrl !== nextUrl) {
      window.history.pushState(
        { view: route.view, gameId: route.gameId ?? null, moveNum: route.moveNum ?? null },
        '',
        nextUrl,
      );
    }
  } catch {
    // ignore
  }
}

export function replaceAppRoute(route: {
  view: AppRouteView;
  gameId?: string;
  moveNum?: number | null;
  drill?: boolean;
}): void {
  if (typeof window === 'undefined') return;
  try {
    if (route.gameId) {
      saveLastGameId(route.gameId);
    }
    const nextUrl = buildAppUrl(route);
    const curUrl = `${window.location.pathname}${window.location.search}`;
    if (curUrl !== nextUrl) {
      window.history.replaceState(
        { view: route.view, gameId: route.gameId ?? null, moveNum: route.moveNum ?? null },
        '',
        nextUrl,
      );
    }
  } catch {
    // ignore
  }
}

export function pushGameRoute(gameId: string): void {
  pushAppRoute({ view: 'play', gameId });
}
