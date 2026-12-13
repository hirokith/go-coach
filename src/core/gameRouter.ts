/**
 * 前端全路由管理与本地棋谱快照索引
 *
 * 支持的完整前端路由矩阵：
 * 1. `/g/:gameId`（可选 `?m=手数`）：人机陪练对弈模式 (`view = 'play'`, `studyMode = false`)
 * 2. `/review/:gameId`（可选 `?m=手数`、`&drill=1`）：打谱复盘/错手重练模式 (`view = 'review'`, `studyMode = true`)，刷新后永不触发 AI 自动落子
 * 3. `/games`：独立棋谱库视图 (`view = 'games'`)，汇总全部本地对局与导入棋谱，支持筛选、导出 SGF、删除与一键进入对弈/复盘
 * 4. `/drills`：独立错题本视图 (`view = 'drills'`)，汇总历史对局中的失误与恶手，支持按薄弱棋理标签筛选与一键上盘重练
 */
import type { PlayerColor, PlayerProfileState } from '../../shared/types';
import { clampKyu } from '../../shared/types';
import { createInitialProfile } from './rankLadder';

const LAST_GAME_STORAGE_KEY = 'go-coach:game-id';
const RECENT_GAMES_STORAGE_KEY = 'go-coach:recent-games-v1';
const GAME_SGF_PREFIX = 'go-coach:sgf-v1:';
const PROFILE_STORAGE_KEY = 'go-coach:player-profile-v1';
const MAX_RECENT_GAMES = 50;

const PLAY_PATH_RE = /^\/g\/([a-zA-Z0-9_-]{3,48})\/?$/;
const REVIEW_PATH_RE = /^\/review\/([a-zA-Z0-9_-]{3,48})\/?$/;
const GAMES_PATH_RE = /^\/games\/?$/;
const DRILLS_PATH_RE = /^\/drills\/?$/;

export type AppRouteView = 'play' | 'review' | 'games' | 'drills';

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

export interface RecentGameEntry {
  gameId: string;
  title: string;
  moveCount: number;
  kyu: number;
  playerColor: PlayerColor;
  studyMode: boolean;
  resultZh?: string;
  updatedAt: number;
}

export interface LocalGameSnapshot {
  sgf: string;
  playerColor: PlayerColor;
  studyMode: boolean;
  updatedAt: number;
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
 * 解析当前 URL 的 pathname + search 为结构化前端路由；根路径 `/` 或未知路径返回 `null`
 */
export function parseAppRoute(pathname: string, search = ''): ParsedAppRoute | null {
  const cleanPath = pathname.trim();
  const { moveNum, drill } = parseMoveNumFromSearch(search);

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
  if (route.view === 'games') return '/games';
  if (route.view === 'drills') return '/drills';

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

function getFallbackGameIdAndMode(): { gameId: string; studyMode: boolean } {
  let fallbackId: string | null = null;
  try {
    const saved = localStorage.getItem(LAST_GAME_STORAGE_KEY);
    if (saved && /^[a-zA-Z0-9_-]{3,48}$/.test(saved)) {
      fallbackId = saved;
    }
  } catch {
    // ignore
  }
  const recent = loadRecentGames();
  if (fallbackId) {
    const entry = recent.find((x) => x.gameId === fallbackId);
    const snap = loadLocalGameSnapshot(fallbackId);
    return {
      gameId: fallbackId,
      studyMode: snap?.studyMode ?? entry?.studyMode ?? false,
    };
  }
  if (recent[0]) {
    return { gameId: recent[0].gameId, studyMode: recent[0].studyMode };
  }
  return { gameId: createGameId(), studyMode: false };
}

/**
 * 首屏解析完整路由：
 * - 若 URL 已是 `/g/:id`、`/review/:id`、`/games`、`/drills`，严格按 URL 渲染；
 * - 若访问根路径 `/`，自动恢复最近一局对应的 `/g/:id` 或 `/review/:id` 并 `replaceState`。
 */
export function resolveInitialGameRoute(): ResolvedAppRoute {
  if (typeof window === 'undefined') {
    return { view: 'play', gameId: 'default_game', moveNum: null, drill: false, fromUrl: false };
  }

  const parsed = parseAppRoute(window.location.pathname, window.location.search);
  const fallback = getFallbackGameIdAndMode();

  if (parsed) {
    const activeGameId = parsed.gameId ?? fallback.gameId;
    if (parsed.gameId) {
      try {
        localStorage.setItem(LAST_GAME_STORAGE_KEY, parsed.gameId);
      } catch {
        // ignore
      }
    }
    return {
      view: parsed.view,
      gameId: activeGameId,
      moveNum: parsed.moveNum,
      drill: parsed.drill,
      fromUrl: true,
    };
  }

  const { moveNum, drill } = parseMoveNumFromSearch(window.location.search);
  const initialView: AppRouteView = fallback.studyMode ? 'review' : 'play';
  const targetUrl = buildAppUrl({
    view: initialView,
    gameId: fallback.gameId,
    moveNum,
    drill,
  });

  try {
    localStorage.setItem(LAST_GAME_STORAGE_KEY, fallback.gameId);
    window.history.replaceState(
      { view: initialView, gameId: fallback.gameId, moveNum },
      '',
      `${targetUrl}${window.location.hash || ''}`,
    );
  } catch {
    // ignore
  }

  return {
    view: initialView,
    gameId: fallback.gameId,
    moveNum,
    drill,
    fromUrl: false,
  };
}

/**
 * 推入新的前端路由记录（用于切换页面 `/games`、`/drills`、新建对局、切换 `/g/:id` 与 `/review/:id`）
 */
export function pushAppRoute(route: {
  view: AppRouteView;
  gameId?: string;
  moveNum?: number | null;
  drill?: boolean;
}): void {
  if (typeof window === 'undefined') return;
  try {
    if (route.gameId) {
      localStorage.setItem(LAST_GAME_STORAGE_KEY, route.gameId);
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

/**
 * 原地替换当前 URL（用于打谱前后翻手同步 `?m=手数`，避免污染浏览器后退栈）
 */
export function replaceAppRoute(route: {
  view: AppRouteView;
  gameId?: string;
  moveNum?: number | null;
  drill?: boolean;
}): void {
  if (typeof window === 'undefined') return;
  try {
    if (route.gameId) {
      localStorage.setItem(LAST_GAME_STORAGE_KEY, route.gameId);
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

/** 兼容旧调用：推入 `/g/:gameId` */
export function pushGameRoute(gameId: string): void {
  pushAppRoute({ view: 'play', gameId });
}

export function loadRecentGames(): RecentGameEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(RECENT_GAMES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (x): x is RecentGameEntry =>
          Boolean(x) &&
          typeof x.gameId === 'string' &&
          typeof x.moveCount === 'number' &&
          typeof x.updatedAt === 'number',
      )
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_RECENT_GAMES);
  } catch {
    return [];
  }
}

export function upsertRecentGame(entry: RecentGameEntry): RecentGameEntry[] {
  const existing = loadRecentGames();
  const prev = existing.find((x) => x.gameId === entry.gameId);
  const merged: RecentGameEntry = {
    ...prev,
    ...entry,
    ...(entry.resultZh ?? prev?.resultZh ? { resultZh: entry.resultZh ?? prev?.resultZh } : {}),
  };
  const rest = existing.filter((x) => x.gameId !== entry.gameId);
  const allSorted = [merged, ...rest].sort((a, b) => b.updatedAt - a.updatedAt);
  const next = allSorted.slice(0, MAX_RECENT_GAMES);

  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(RECENT_GAMES_STORAGE_KEY, JSON.stringify(next));
      // 清理超出保留上限的历史 SGF 快照，防止 localStorage 膨胀
      for (const evicted of allSorted.slice(MAX_RECENT_GAMES)) {
        localStorage.removeItem(`${GAME_SGF_PREFIX}${evicted.gameId}`);
      }
    } catch {
      // ignore
    }
  }
  return next;
}

export function saveLocalGameSnapshot(gameId: string, snapshot: LocalGameSnapshot): void {
  if (typeof window === 'undefined' || !gameId) return;
  try {
    localStorage.setItem(`${GAME_SGF_PREFIX}${gameId}`, JSON.stringify(snapshot));
  } catch {
    // ignore
  }
}

export function loadLocalGameSnapshot(gameId: string): LocalGameSnapshot | null {
  if (typeof window === 'undefined' || !gameId) return null;
  try {
    const raw = localStorage.getItem(`${GAME_SGF_PREFIX}${gameId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LocalGameSnapshot>;
    if (!parsed || typeof parsed.sgf !== 'string') return null;
    return {
      sgf: parsed.sgf,
      playerColor: parsed.playerColor === 'white' ? 'white' : 'black',
      studyMode: Boolean(parsed.studyMode),
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function deleteLocalGame(gameId: string): RecentGameEntry[] {
  const next = loadRecentGames().filter((x) => x.gameId !== gameId);
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(RECENT_GAMES_STORAGE_KEY, JSON.stringify(next));
      localStorage.removeItem(`${GAME_SGF_PREFIX}${gameId}`);
    } catch {
      // ignore
    }
  }
  return next;
}

/**
 * 跨对局持久化保存玩家的段位与胜负战绩（避免每开新 URL 对局段位归零）
 */
export function loadLocalPlayerProfile(defaultKyu = 15): PlayerProfileState {
  if (typeof window === 'undefined') return createInitialProfile(defaultKyu);
  try {
    const raw = localStorage.getItem(PROFILE_STORAGE_KEY);
    if (!raw) return createInitialProfile(defaultKyu);
    const p = JSON.parse(raw) as Partial<PlayerProfileState>;
    return {
      currentKyu: clampKyu(typeof p.currentKyu === 'number' ? p.currentKyu : defaultKyu),
      wins: typeof p.wins === 'number' ? p.wins : 0,
      losses: typeof p.losses === 'number' ? p.losses : 0,
      streak: typeof p.streak === 'number' ? p.streak : 0,
      bestKyu: typeof p.bestKyu === 'number' ? p.bestKyu : null,
      mistakeTagCounts:
        p.mistakeTagCounts && typeof p.mistakeTagCounts === 'object' ? p.mistakeTagCounts : {},
    };
  } catch {
    return createInitialProfile(defaultKyu);
  }
}

export function saveLocalPlayerProfile(profile: PlayerProfileState): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // ignore
  }
}
