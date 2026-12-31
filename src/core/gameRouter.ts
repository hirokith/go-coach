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
import type { GameResultReason } from '../../shared/i18n';
import type { GoRuleset } from '../../shared/rules';
import type { OpponentMode, PlayerColor, PlayerProfileState } from '../../shared/types';
import { clampKyu } from '../../shared/types';
import { createInitialProfile } from './rankLadder';

const LAST_GAME_STORAGE_KEY = 'go-coach:game-id';
const RECENT_GAMES_STORAGE_KEY = 'go-coach:recent-games-v1';
const GAME_SGF_PREFIX = 'go-coach:sgf-v1:';
const PROFILE_STORAGE_KEY = 'go-coach:player-profile-v1';
const MAX_RECENT_GAMES = 50;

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

export interface RecentGameEntry {
  gameId: string;
  title: string;
  moveCount: number;
  kyu: number;
  playerColor: PlayerColor;
  opponentMode?: OpponentMode;
  studyMode: boolean;
  ruleset?: GoRuleset;
  handicap?: number;
  komi?: number;
  resultCode?: string;
  resultReason?: GameResultReason;
  resultZh?: string;
  updatedAt: number;
}

export interface LocalGameSnapshot {
  sgf: string;
  playerColor: PlayerColor;
  opponentMode?: OpponentMode;
  studyMode: boolean;
  cursorDepth?: number;
  deadStoneCoords?: string[];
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
  try {
    const saved = localStorage.getItem(LAST_GAME_STORAGE_KEY);
    if (saved && /^[a-zA-Z0-9_-]{3,48}$/.test(saved)) {
      return saved;
    }
  } catch {
    // ignore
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

export function pruneOrphanGameSnapshots(keepGameIds?: ReadonlySet<string>): number {
  if (typeof window === 'undefined') return 0;
  try {
    const knownIds = new Set(loadRecentGames().map((x) => x.gameId));
    if (keepGameIds) {
      for (const id of keepGameIds) knownIds.add(id);
    }
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith(GAME_SGF_PREFIX)) continue;
      const gameId = key.slice(GAME_SGF_PREFIX.length);
      if (!knownIds.has(gameId)) keysToRemove.push(key);
    }
    for (const key of keysToRemove) {
      localStorage.removeItem(key);
    }
    return keysToRemove.length;
  } catch {
    return 0;
  }
}

export function upsertRecentGame(entry: RecentGameEntry): RecentGameEntry[] {
  const existing = loadRecentGames();
  const prev = existing.find((x) => x.gameId === entry.gameId);
  const nextResultCode = Object.prototype.hasOwnProperty.call(entry, 'resultCode')
    ? entry.resultCode
    : prev?.resultCode;
  const nextResultReason = Object.prototype.hasOwnProperty.call(entry, 'resultReason')
    ? entry.resultReason
    : prev?.resultReason;
  const nextResultZh = Object.prototype.hasOwnProperty.call(entry, 'resultZh')
    ? entry.resultZh
    : prev?.resultZh;
  const merged: RecentGameEntry = {
    ...prev,
    ...entry,
    ...(entry.opponentMode !== undefined
      ? { opponentMode: entry.opponentMode }
      : prev?.opponentMode !== undefined
        ? { opponentMode: prev.opponentMode }
        : {}),
    ...(entry.ruleset !== undefined
      ? { ruleset: entry.ruleset }
      : prev?.ruleset !== undefined
        ? { ruleset: prev.ruleset }
        : {}),
    ...(entry.handicap !== undefined
      ? { handicap: entry.handicap }
      : prev?.handicap !== undefined
        ? { handicap: prev.handicap }
        : {}),
    ...(entry.komi !== undefined
      ? { komi: entry.komi }
      : prev?.komi !== undefined
        ? { komi: prev.komi }
        : {}),
  };
  if (nextResultCode) merged.resultCode = nextResultCode;
  else delete merged.resultCode;
  if (nextResultReason) merged.resultReason = nextResultReason;
  else delete merged.resultReason;
  if (nextResultZh) merged.resultZh = nextResultZh;
  else delete merged.resultZh;
  const rest = existing.filter((x) => x.gameId !== entry.gameId);
  const allSorted = [merged, ...rest].sort((a, b) => b.updatedAt - a.updatedAt);
  const next = allSorted.slice(0, MAX_RECENT_GAMES);

  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(RECENT_GAMES_STORAGE_KEY, JSON.stringify(next));
      for (const evicted of allSorted.slice(MAX_RECENT_GAMES)) {
        localStorage.removeItem(`${GAME_SGF_PREFIX}${evicted.gameId}`);
      }
      pruneOrphanGameSnapshots(new Set([entry.gameId]));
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
    const cursorDepth =
      typeof parsed.cursorDepth === 'number' &&
      Number.isInteger(parsed.cursorDepth) &&
      parsed.cursorDepth >= 0
        ? parsed.cursorDepth
        : undefined;
    const deadStoneCoords = Array.isArray(parsed.deadStoneCoords)
      ? parsed.deadStoneCoords.filter(
          (c): c is string => typeof c === 'string' && c.trim().length > 0,
        )
      : undefined;
    return {
      sgf: parsed.sgf,
      playerColor: parsed.playerColor === 'white' ? 'white' : 'black',
      opponentMode: parsed.opponentMode === 'human' ? 'human' : 'ai',
      studyMode: Boolean(parsed.studyMode),
      ...(cursorDepth !== undefined ? { cursorDepth } : {}),
      ...(deadStoneCoords !== undefined ? { deadStoneCoords } : {}),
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
