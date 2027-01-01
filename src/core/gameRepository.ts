/**
 * 本地棋谱仓库与版本化存储（最近对局索引 / SGF 快照 / 活跃局 ID / 玩家档案 / 云同步桥接 / 订阅）
 *
 * 回退兼容策略（与 cc5a675 旧版及现有 E2E 保持 100% 互通）：
 * - `go-coach:recent-games-v1` 写入校验规范化后的 `RecentGameEntry[]` 数组，并同步在
 *   `go-coach:game-repo-meta-v1` 以 `{ v, data }` 信封记录仓库版本元数据；读取同时兼容数组与信封格式。
 * - `go-coach:sgf-v1:<id>` 与 `go-coach:player-profile-v1` 写入内联版本 `{ ...fields, v: 1 }`，
 *   旧版可直接读取，新版读取时剥离 `v` 字段并兼容 v0 无版本格式与 `{ v, data }` 信封格式。
 */
import type { GameResultReason } from '../../shared/i18n';
import { sanitizeProfileState } from '../../shared/practiceGrowth';
import { type GoRuleset, isGoRuleset } from '../../shared/rules';
import type { SyncedGameRecord } from '../../shared/sync';
import {
  clampKyu,
  type OpponentMode,
  type PlayerColor,
  type PlayerProfileState,
} from '../../shared/types';
import {
  listStorageKeys,
  readStorageString,
  readVersionedStorageWithMeta,
  removeStorageKey,
  STORAGE_KEYS,
  type StorageSubscribeOptions,
  type StorageWriteErrorKind,
  type StorageWriteResult,
  subscribeStorageChanges,
  type VersionedReadMeta,
  writeInlineVersionedStorage,
  writeStorageJsonResult,
  writeStorageString,
  writeVersionedStorageResult,
} from '../platform/storage';
import { createInitialProfile } from './rankLadder';

export const MAX_RECENT_GAMES = 50;
export const GAME_ID_RE = /^[a-zA-Z0-9_-]{3,48}$/;
const ENTRY_GAME_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;

export const GAME_REPO_SCHEMA_VERSION = 1;
export const RECENT_GAMES_SCHEMA_VERSION = 1;
export const GAME_SNAPSHOT_SCHEMA_VERSION = 1;
export const PLAYER_PROFILE_SCHEMA_VERSION = 1;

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

export interface GameRepositoryMeta {
  schemaVersion: number;
  recentSchemaVersion: number;
  snapshotSchemaVersion: number;
  profileSchemaVersion: number;
  recentCount: number;
  updatedAt: number;
}

export type GameRepositoryChangeKind =
  | 'recent_games'
  | 'snapshot'
  | 'profile'
  | 'last_game_id'
  | 'clear';

export interface GameRepositoryChangeEvent {
  kind: GameRepositoryChangeKind;
  key: string | null;
  gameId?: string;
  source: 'storage' | 'local';
}

export interface RecentGamesWriteResult extends StorageWriteResult {
  entries: RecentGameEntry[];
}

export interface ApplySyncedGamesResult {
  ok: boolean;
  recentGames: RecentGameEntry[];
  failedSnapshotIds: string[];
  recentWriteResult: RecentGamesWriteResult;
}

function isValidResultReason(value: unknown): value is GameResultReason {
  return (
    value === 'count' ||
    value === 'ai_resign' ||
    value === 'player_resign' ||
    value === 'manual_resign'
  );
}

export function isValidGameId(value: unknown): value is string {
  return typeof value === 'string' && GAME_ID_RE.test(value);
}

export function getGameSnapshotStorageKey(gameId: string): string {
  return `${STORAGE_KEYS.gameSgfPrefix}${gameId}`;
}

function isValidEntryGameId(value: unknown): value is string {
  return typeof value === 'string' && ENTRY_GAME_ID_RE.test(value);
}

export function sanitizeRecentGameEntry(raw: unknown): RecentGameEntry | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!isValidEntryGameId(r.gameId)) return null;
  if (typeof r.moveCount !== 'number' || !Number.isFinite(r.moveCount) || r.moveCount < 0) {
    return null;
  }
  if (typeof r.updatedAt !== 'number' || !Number.isFinite(r.updatedAt) || r.updatedAt < 0) {
    return null;
  }

  const entry: RecentGameEntry = {
    gameId: r.gameId,
    title: typeof r.title === 'string' ? r.title : '',
    moveCount: Math.floor(r.moveCount),
    kyu: clampKyu(typeof r.kyu === 'number' ? r.kyu : 15),
    playerColor: r.playerColor === 'white' ? 'white' : 'black',
    studyMode: Boolean(r.studyMode),
    updatedAt: r.updatedAt,
  };

  if (r.opponentMode === 'ai' || r.opponentMode === 'human') {
    entry.opponentMode = r.opponentMode;
  }
  if (isGoRuleset(r.ruleset)) {
    entry.ruleset = r.ruleset;
  }
  if (
    typeof r.handicap === 'number' &&
    Number.isFinite(r.handicap) &&
    r.handicap >= 0 &&
    r.handicap <= 9
  ) {
    entry.handicap = Math.floor(r.handicap);
  }
  if (typeof r.komi === 'number' && Number.isFinite(r.komi) && r.komi >= -100 && r.komi <= 100) {
    entry.komi = r.komi;
  }
  if (typeof r.resultCode === 'string' && r.resultCode.trim().length > 0) {
    entry.resultCode = r.resultCode;
  }
  if (isValidResultReason(r.resultReason)) {
    entry.resultReason = r.resultReason;
  }
  if (typeof r.resultZh === 'string' && r.resultZh.trim().length > 0) {
    entry.resultZh = r.resultZh;
  }

  return entry;
}

function normalizeRecentGameList(rawItems: readonly unknown[]): RecentGameEntry[] {
  const byId = new Map<string, RecentGameEntry>();
  for (const raw of rawItems) {
    const clean = sanitizeRecentGameEntry(raw);
    if (!clean) continue;
    const prev = byId.get(clean.gameId);
    if (!prev || clean.updatedAt > prev.updatedAt) {
      byId.set(clean.gameId, clean);
    }
  }
  return [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_RECENT_GAMES);
}

/**
 * 轻量 SGF 结构校验：拦截明显畸形字符串（如 "corrupt"、未闭合括号/方括号、孤立符号），
 * 同时兼容空根 `(;)`、注释内括号/转义、多分支变着及 FoxWQ/Yike 真实棋谱。
 */
export function isPlausibleSgf(sgf: unknown): sgf is string {
  if (typeof sgf !== 'string') return false;
  const trimmed = sgf.replace(/^\uFEFF/, '').trim();
  if (trimmed.length < 3 || trimmed[0] !== '(' || trimmed[trimmed.length - 1] !== ')') {
    return false;
  }

  let depth = 0;
  let inBracket = false;
  let escaped = false;
  let seenRootClose = false;

  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]!;
    if (inBracket) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === ']') {
        inBracket = false;
      }
      continue;
    }

    if (ch === '[') {
      if (depth === 0) return false;
      inBracket = true;
    } else if (ch === ']') {
      return false;
    } else if (ch === '(') {
      let j = i + 1;
      while (j < trimmed.length && /\s/.test(trimmed[j]!)) j++;
      if (trimmed[j] !== ';') return false;
      depth += 1;
      seenRootClose = false;
    } else if (ch === ')') {
      if (depth === 0) return false;
      depth -= 1;
      if (depth === 0) seenRootClose = true;
    } else if (depth === 0 && !/\s/.test(ch)) {
      return false;
    }
  }

  return !inBracket && !escaped && depth === 0 && seenRootClose;
}

export function sanitizeLocalGameSnapshot(raw: unknown): LocalGameSnapshot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.sgf !== 'string' || r.sgf.trim().length === 0) return null;

  const cursorDepth =
    typeof r.cursorDepth === 'number' && Number.isInteger(r.cursorDepth) && r.cursorDepth >= 0
      ? r.cursorDepth
      : undefined;
  const deadStoneCoords = Array.isArray(r.deadStoneCoords)
    ? r.deadStoneCoords.filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
    : undefined;
  const updatedAt =
    typeof r.updatedAt === 'number' && Number.isFinite(r.updatedAt) && r.updatedAt >= 0
      ? r.updatedAt
      : Date.now();

  return {
    sgf: r.sgf,
    playerColor: r.playerColor === 'white' ? 'white' : 'black',
    opponentMode: r.opponentMode === 'human' ? 'human' : 'ai',
    studyMode: Boolean(r.studyMode),
    ...(cursorDepth !== undefined ? { cursorDepth } : {}),
    ...(deadStoneCoords !== undefined ? { deadStoneCoords } : {}),
    updatedAt,
  };
}

function writeGameRepoMetaBestEffort(recentCount: number): void {
  const meta: GameRepositoryMeta = {
    schemaVersion: GAME_REPO_SCHEMA_VERSION,
    recentSchemaVersion: RECENT_GAMES_SCHEMA_VERSION,
    snapshotSchemaVersion: GAME_SNAPSHOT_SCHEMA_VERSION,
    profileSchemaVersion: PLAYER_PROFILE_SCHEMA_VERSION,
    recentCount,
    updatedAt: Date.now(),
  };
  writeVersionedStorageResult(STORAGE_KEYS.gameRepoMeta, GAME_REPO_SCHEMA_VERSION, meta);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

export function loadLastGameId(): string | null {
  const saved = readStorageString(STORAGE_KEYS.lastGameId, '');
  return isValidGameId(saved) ? saved : null;
}

export function saveLastGameId(gameId: string): boolean {
  if (!isValidGameId(gameId)) return false;
  return writeStorageString(STORAGE_KEYS.lastGameId, gameId);
}

export function clearLastGameId(): void {
  removeStorageKey(STORAGE_KEYS.lastGameId);
}

export function loadRecentGamesWithMeta(): VersionedReadMeta<RecentGameEntry[]> {
  return readVersionedStorageWithMeta<RecentGameEntry[]>(
    STORAGE_KEYS.recentGames,
    RECENT_GAMES_SCHEMA_VERSION,
    (raw) => {
      const items = Array.isArray(raw)
        ? raw
        : isPlainRecord(raw) && Array.isArray(raw.entries)
          ? raw.entries
          : null;
      if (!items) return null;
      const normalized = normalizeRecentGameList(items);
      // 非空索引数组清洗后为空，视为索引已损坏/不可信，禁止当作合法空列表推断孤儿
      if (items.length > 0 && normalized.length === 0) {
        return null;
      }
      return normalized;
    },
    [],
  );
}

export function loadRecentGames(): RecentGameEntry[] {
  return loadRecentGamesWithMeta().value;
}

export function pruneOrphanGameSnapshots(keepGameIds?: ReadonlySet<string>): number {
  const recentMeta = loadRecentGamesWithMeta();
  // 索引损坏/不可信时禁止用空列表推断孤儿，避免误删用户棋谱
  if (!recentMeta.rawValid) {
    return 0;
  }
  const knownIds = new Set(recentMeta.value.map((x) => x.gameId));
  if (keepGameIds) {
    for (const id of keepGameIds) knownIds.add(id);
  }
  const keys = listStorageKeys(STORAGE_KEYS.gameSgfPrefix);
  let removed = 0;
  for (const key of keys) {
    const gameId = key.slice(STORAGE_KEYS.gameSgfPrefix.length);
    if (!knownIds.has(gameId)) {
      removeStorageKey(key);
      removed += 1;
    }
  }
  return removed;
}

export function replaceRecentGames(entries: readonly RecentGameEntry[]): RecentGamesWriteResult {
  const normalized = normalizeRecentGameList(entries);
  const res = writeStorageJsonResult(STORAGE_KEYS.recentGames, normalized);
  if (res.ok) {
    writeGameRepoMetaBestEffort(normalized.length);
  }
  return {
    ...res,
    entries: res.ok ? normalized : loadRecentGames(),
  };
}

export function upsertRecentGameResult(entry: RecentGameEntry): RecentGamesWriteResult {
  const existingMeta = loadRecentGamesWithMeta();
  const existing = existingMeta.value;
  const prev = existing.find((x) => x.gameId === entry.gameId);
  const nextResultCode = Object.hasOwn(entry, 'resultCode')
    ? entry.resultCode
    : prev?.resultCode;
  const nextResultReason = Object.hasOwn(entry, 'resultReason')
    ? entry.resultReason
    : prev?.resultReason;
  const nextResultZh = Object.hasOwn(entry, 'resultZh')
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

  const cleanMerged = sanitizeRecentGameEntry(merged) ?? merged;
  const rest = existing.filter((x) => x.gameId !== entry.gameId);
  const allSorted = [cleanMerged, ...rest].sort((a, b) => b.updatedAt - a.updatedAt);
  const next = allSorted.slice(0, MAX_RECENT_GAMES);
  const evicted = allSorted.slice(MAX_RECENT_GAMES);

  const writeRes = writeStorageJsonResult(STORAGE_KEYS.recentGames, next);
  if (writeRes.ok) {
    // 仅在新列表成功持久化后，删除确认超出 50 局上限的淘汰项；不再自动无差别清理孤儿
    if (existingMeta.rawValid) {
      for (const item of evicted) {
        removeStorageKey(getGameSnapshotStorageKey(item.gameId));
      }
    }
    writeGameRepoMetaBestEffort(next.length);
  }
  return {
    ...writeRes,
    entries: writeRes.ok ? next : existing,
  };
}

export function upsertRecentGame(entry: RecentGameEntry): RecentGameEntry[] {
  return upsertRecentGameResult(entry).entries;
}

export function loadLocalGameSnapshot(gameId: string): LocalGameSnapshot | null {
  if (!gameId) return null;
  return readVersionedStorageWithMeta<LocalGameSnapshot | null>(
    getGameSnapshotStorageKey(gameId),
    GAME_SNAPSHOT_SCHEMA_VERSION,
    (raw) => sanitizeLocalGameSnapshot(raw),
    null,
  ).value;
}

export function saveGameSnapshotResult(
  gameId: string,
  snapshot: LocalGameSnapshot,
): StorageWriteResult {
  if (!gameId) return { ok: false, errorKind: 'unknown' };
  const clean = sanitizeLocalGameSnapshot(snapshot);
  if (!clean) return { ok: false, errorKind: 'serialization' };

  const key = getGameSnapshotStorageKey(gameId);
  return writeInlineVersionedStorage(key, GAME_SNAPSHOT_SCHEMA_VERSION, clean);
}

export function saveLocalGameSnapshot(gameId: string, snapshot: LocalGameSnapshot): void {
  saveGameSnapshotResult(gameId, snapshot);
}

export function deleteLocalGame(gameId: string): RecentGameEntry[] {
  if (gameId) {
    // 显式删除时先移除目标快照释放空间，避免满盘时删除操作本身失败
    removeStorageKey(getGameSnapshotStorageKey(gameId));
  }
  const recentMeta = loadRecentGamesWithMeta();
  if (!recentMeta.rawValid) {
    return recentMeta.value;
  }
  const next = recentMeta.value.filter((x) => x.gameId !== gameId);
  const res = writeStorageJsonResult(STORAGE_KEYS.recentGames, next);
  if (res.ok) {
    writeGameRepoMetaBestEffort(next.length);
  }
  return res.ok ? next : recentMeta.value;
}

export function loadLocalPlayerProfile(defaultKyu = 15): PlayerProfileState {
  return readVersionedStorageWithMeta<PlayerProfileState>(
    STORAGE_KEYS.playerProfile,
    PLAYER_PROFILE_SCHEMA_VERSION,
    (raw) => {
      if (!isPlainRecord(raw)) return null;
      return sanitizeProfileState(raw, defaultKyu);
    },
    createInitialProfile(defaultKyu),
  ).value;
}

export function saveLocalPlayerProfileResult(profile: PlayerProfileState): StorageWriteResult {
  const clean = sanitizeProfileState(profile);
  return writeInlineVersionedStorage(
    STORAGE_KEYS.playerProfile,
    PLAYER_PROFILE_SCHEMA_VERSION,
    clean,
  );
}

export function saveLocalPlayerProfile(profile: PlayerProfileState): void {
  saveLocalPlayerProfileResult(profile);
}

export function collectLocalGameRecords(): SyncedGameRecord[] {
  const recent = loadRecentGames();
  return recent.map((entry) => {
    const snap = loadLocalGameSnapshot(entry.gameId);
    const updatedAt = Math.max(entry.updatedAt ?? 0, snap?.updatedAt ?? 0);
    return {
      gameId: entry.gameId,
      entry,
      snapshot: snap ?? null,
      updatedAt,
    };
  });
}

export function applySyncedGamesSnapshot(args: {
  games: readonly SyncedGameRecord[];
  deletedGameIds?: ReadonlyArray<{ gameId: string; deletedAt: number }>;
}): ApplySyncedGamesResult {
  const deletedSet = new Set((args.deletedGameIds ?? []).map((d) => d.gameId));
  let hasMalformedEntry = false;
  const invalidEntryIds: string[] = [];
  const failedSnapshotIdSet = new Set<string>();
  let firstSnapshotErrorKind: StorageWriteErrorKind | undefined;

  const candidates: Array<{
    gameId: string;
    entry: RecentGameEntry;
    snapshot: LocalGameSnapshot | null;
    updatedAt: number;
  }> = [];
  for (const record of args.games) {
    if (!record || typeof record !== 'object') {
      hasMalformedEntry = true;
      continue;
    }
    if (deletedSet.has(record.gameId)) continue;
    if (
      isPlainRecord(record.entry) &&
      typeof record.entry.gameId === 'string' &&
      deletedSet.has(record.entry.gameId)
    ) {
      continue;
    }
    const cleanEntry = sanitizeRecentGameEntry(record.entry);
    if (!cleanEntry) {
      // 混合畸形云端条目一律拒绝整批覆盖，防止误删或丢失既有本地数据
      hasMalformedEntry = true;
      if (typeof record.gameId === 'string' && record.gameId) {
        invalidEntryIds.push(record.gameId);
      }
      continue;
    }
    const hasProvidedSnapshot = record.snapshot !== null && record.snapshot !== undefined;
    const rawCleanSnapshot = hasProvidedSnapshot ? sanitizeLocalGameSnapshot(record.snapshot) : null;
    const cleanSnapshot =
      rawCleanSnapshot && isPlausibleSgf(rawCleanSnapshot.sgf) ? rawCleanSnapshot : null;
    if (hasProvidedSnapshot && !cleanSnapshot) {
      // 损坏/空/明显畸形 SGF 快照不得覆盖本地已有好数据，记入失败列表
      failedSnapshotIdSet.add(cleanEntry.gameId);
      firstSnapshotErrorKind ??= 'serialization';
    }
    const effectiveUpdatedAt = Math.max(
      cleanEntry.updatedAt,
      cleanSnapshot?.updatedAt ?? 0,
      typeof record.updatedAt === 'number' && Number.isFinite(record.updatedAt)
        ? record.updatedAt
        : 0,
    );
    candidates.push({
      gameId: cleanEntry.gameId,
      // 索引条目统一落盘有效时间戳，保证裁剪与后续 upsert 新鲜度语义一致
      entry: { ...cleanEntry, updatedAt: effectiveUpdatedAt },
      snapshot: cleanSnapshot
        ? {
            ...cleanSnapshot,
            updatedAt: cleanSnapshot.updatedAt || effectiveUpdatedAt,
          }
        : null,
      updatedAt: effectiveUpdatedAt,
    });
  }

  // 云端非墓碑列表包含任意畸形条目时拒绝覆盖本地数据，显式返回失败
  if (hasMalformedEntry) {
    const existing = loadRecentGames();
    return {
      ok: false,
      recentGames: existing,
      failedSnapshotIds: invalidEntryIds,
      recentWriteResult: { ok: false, errorKind: 'serialization', entries: existing },
    };
  }

  const byId = new Map<string, (typeof candidates)[number]>();
  for (const item of candidates) {
    const prev = byId.get(item.gameId);
    if (!prev || item.updatedAt > prev.updatedAt) {
      byId.set(item.gameId, item);
    }
  }
  const sortedAll = [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  const trimmed = sortedAll.slice(0, MAX_RECENT_GAMES);
  const evicted = sortedAll.slice(MAX_RECENT_GAMES);

  // 先写本批合法快照（无配额清理，保留成功写的快照）
  for (const item of trimmed) {
    if (!item.snapshot) continue;
    const res = saveGameSnapshotResult(item.gameId, item.snapshot);
    if (!res.ok) {
      failedSnapshotIdSet.add(item.gameId);
      firstSnapshotErrorKind ??= res.errorKind ?? 'unknown';
    }
  }

  const failedSnapshotIds = [...failedSnapshotIdSet].filter((id) =>
    trimmed.some((item) => item.gameId === id),
  );
  // 批次内任意快照失败时，不提交残缺索引、不清理旧快照或墓碑
  if (failedSnapshotIds.length > 0) {
    const existing = loadRecentGames();
    return {
      ok: false,
      recentGames: existing,
      failedSnapshotIds,
      recentWriteResult: {
        ok: false,
        errorKind: firstSnapshotErrorKind ?? 'unknown',
        entries: existing,
      },
    };
  }

  const recentWriteResult = replaceRecentGames(trimmed.map((item) => item.entry));
  if (recentWriteResult.ok) {
    // 仅在新索引成功持久化后，删除云端显式墓碑与确认超出 50 局上限的淘汰项
    for (const id of deletedSet) {
      if (id) removeStorageKey(getGameSnapshotStorageKey(id));
    }
    for (const item of evicted) {
      removeStorageKey(getGameSnapshotStorageKey(item.gameId));
    }
  }

  return {
    ok: recentWriteResult.ok,
    recentGames: recentWriteResult.ok ? recentWriteResult.entries : loadRecentGames(),
    failedSnapshotIds,
    recentWriteResult,
  };
}

export function clearLocalGameStorage(): void {
  const snapshotKeys = listStorageKeys(STORAGE_KEYS.gameSgfPrefix);
  for (const key of snapshotKeys) {
    removeStorageKey(key);
  }
  removeStorageKey(STORAGE_KEYS.recentGames);
  removeStorageKey(STORAGE_KEYS.lastGameId);
  removeStorageKey(STORAGE_KEYS.playerProfile);
  removeStorageKey(STORAGE_KEYS.gameRepoMeta);
}

export function subscribeGameRepository(
  onChange: (event: GameRepositoryChangeEvent) => void,
  options?: StorageSubscribeOptions,
): () => void {
  return subscribeStorageChanges((ev) => {
    if (ev.key === null) {
      onChange({ kind: 'clear', key: null, source: ev.source });
      return;
    }
    if (ev.key === STORAGE_KEYS.recentGames) {
      onChange({ kind: 'recent_games', key: ev.key, source: ev.source });
      return;
    }
    if (ev.key === STORAGE_KEYS.playerProfile) {
      onChange({ kind: 'profile', key: ev.key, source: ev.source });
      return;
    }
    if (ev.key === STORAGE_KEYS.lastGameId) {
      onChange({ kind: 'last_game_id', key: ev.key, source: ev.source });
      return;
    }
    if (ev.key.startsWith(STORAGE_KEYS.gameSgfPrefix)) {
      const gameId = ev.key.slice(STORAGE_KEYS.gameSgfPrefix.length);
      onChange({ kind: 'snapshot', key: ev.key, gameId, source: ev.source });
    }
  }, options);
}

export function subscribeRecentGames(
  onChange: (games: RecentGameEntry[]) => void,
  options?: StorageSubscribeOptions,
): () => void {
  return subscribeGameRepository((event) => {
    if (event.kind === 'recent_games' || event.kind === 'clear') {
      onChange(loadRecentGames());
    }
  }, options);
}

export function subscribeLocalPlayerProfile(
  onChange: (profile: PlayerProfileState) => void,
  defaultKyu = 15,
  options?: StorageSubscribeOptions,
): () => void {
  return subscribeGameRepository((event) => {
    if (event.kind === 'profile' || event.kind === 'clear') {
      onChange(loadLocalPlayerProfile(defaultKyu));
    }
  }, options);
}

export type { StorageWriteErrorKind, StorageWriteResult };
