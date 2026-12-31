/**
 * PlayerDO 云同步 Hook（含游客数据导入确认、LWW 合并、删除墓碑与退出清缓存）
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  CloudSyncPushPayload,
  CloudSyncSnapshot,
  GuestLocalSummary,
  SyncedGameRecord,
  SyncedMistakeRecord,
  SyncedPreferences,
} from '../../shared/sync';
import type { PlayerProfileState } from '../../shared/types';
import {
  deleteLocalGame,
  loadLocalGameSnapshot,
  loadLocalPlayerProfile,
  loadRecentGames,
  type RecentGameEntry,
  saveLocalGameSnapshot,
  saveLocalPlayerProfile,
} from '../core/gameRouter';
import { loadMistakeBook, type MistakeDrillItem } from '../core/mistakeBook';
import type { BoardPerspective, GoThemeMode } from '../core/theme';
import {
  readStorageString,
  removeStorageKey,
  STORAGE_KEYS,
  writeStorageJson,
  writeStorageString,
} from '../platform/storage';
import { resolveApiUrl } from './useAuth';

export type CloudSyncStatus = 'idle' | 'syncing' | 'synced' | 'error';

export function buildGuestLocalSummary(): GuestLocalSummary {
  const games = loadRecentGames();
  const mistakes = loadMistakeBook();
  const profile = loadLocalPlayerProfile(15);
  const playedCount = profile.wins + profile.losses;
  return {
    gameCount: games.length,
    mistakeCount: mistakes.length,
    playedCount,
    hasData: games.length > 0 || mistakes.length > 0 || playedCount > 0,
  };
}

export function clearLocalAccountScopedData(): void {
  const recent = loadRecentGames();
  for (const g of recent) {
    removeStorageKey(`${STORAGE_KEYS.gameSgfPrefix}${g.gameId}`);
  }
  removeStorageKey(STORAGE_KEYS.recentGames);
  removeStorageKey(STORAGE_KEYS.lastGameId);
  removeStorageKey(STORAGE_KEYS.playerProfile);
  removeStorageKey(STORAGE_KEYS.mistakeBook);
  removeStorageKey(STORAGE_KEYS.localDataOwner);
}

function collectLocalSyncPayload(args: {
  profile: PlayerProfileState;
  prefs: Omit<SyncedPreferences, 'updatedAt'>;
  deletedGameIds?: Array<{ gameId: string; deletedAt: number }>;
  deletedMistakeIds?: Array<{ id: string; deletedAt: number }>;
}): CloudSyncPushPayload {
  const now = Date.now();
  const recent = loadRecentGames();
  const games: SyncedGameRecord[] = recent.map((entry) => {
    const snap = loadLocalGameSnapshot(entry.gameId);
    return {
      gameId: entry.gameId,
      entry,
      snapshot: snap ?? null,
      updatedAt: Math.max(entry.updatedAt ?? 0, snap?.updatedAt ?? 0) || now,
    };
  });
  const mistakes = loadMistakeBook() as unknown as SyncedMistakeRecord[];
  return {
    profile: { profile: args.profile, updatedAt: now },
    prefs: { ...args.prefs, updatedAt: now },
    games,
    mistakes,
    ...(args.deletedGameIds?.length ? { deletedGameIds: args.deletedGameIds } : {}),
    ...(args.deletedMistakeIds?.length ? { deletedMistakeIds: args.deletedMistakeIds } : {}),
  };
}

export interface UseCloudSyncOptions {
  userId: string | null;
  authEnabled: boolean;
  profile: PlayerProfileState;
  recentGames: RecentGameEntry[];
  mistakes: MistakeDrillItem[];
  prefs: Omit<SyncedPreferences, 'updatedAt'>;
  onApplyCloudSnapshot: (snap: {
    profile?: PlayerProfileState;
    recentGames: RecentGameEntry[];
    mistakes: MistakeDrillItem[];
    prefs?: SyncedPreferences | null;
  }) => void;
}

export function useCloudSync(opts: UseCloudSyncOptions) {
  const [status, setStatus] = useState<CloudSyncStatus>('idle');
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [pendingGuestImport, setPendingGuestImport] = useState<GuestLocalSummary | null>(null);
  const [importing, setImporting] = useState(false);

  const cloudSnapshotRef = useRef<CloudSyncSnapshot | null>(null);
  const activeSyncedUserRef = useRef<string | null>(null);
  const pendingDeletedGamesRef = useRef<Array<{ gameId: string; deletedAt: number }>>([]);
  const pendingDeletedMistakesRef = useRef<Array<{ id: string; deletedAt: number }>>([]);
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const debounceTimerRef = useRef<number | null>(null);

  const applySnapshotLocally = useCallback((snap: CloudSyncSnapshot) => {
    const nextRecent: RecentGameEntry[] = [];
    for (const g of snap.games) {
      nextRecent.push(g.entry);
      if (g.snapshot?.sgf) {
        saveLocalGameSnapshot(g.gameId, {
          sgf: g.snapshot.sgf,
          playerColor: g.snapshot.playerColor,
          opponentMode: g.snapshot.opponentMode,
          studyMode: g.snapshot.studyMode,
          ...(g.snapshot.cursorDepth !== undefined ? { cursorDepth: g.snapshot.cursorDepth } : {}),
          updatedAt: g.snapshot.updatedAt || g.updatedAt,
        });
      }
    }
    const deletedSet = new Set(snap.deletedGameIds.map((d) => d.gameId));
    for (const id of deletedSet) {
      deleteLocalGame(id);
    }
    writeStorageJson(STORAGE_KEYS.recentGames, nextRecent.slice(0, 50));

    const nextMistakes = snap.mistakes as unknown as MistakeDrillItem[];
    writeStorageJson(STORAGE_KEYS.mistakeBook, nextMistakes);

    if (snap.profile?.profile) {
      saveLocalPlayerProfile(snap.profile.profile);
    }

    optsRef.current.onApplyCloudSnapshot({
      ...(snap.profile?.profile ? { profile: snap.profile.profile } : {}),
      recentGames: nextRecent.slice(0, 50),
      mistakes: nextMistakes,
      prefs: snap.prefs,
    });
  }, []);

  const pushNow = useCallback(async (): Promise<CloudSyncSnapshot | null> => {
    const curUserId = optsRef.current.userId;
    if (!curUserId || !optsRef.current.authEnabled) return null;
    if (pendingGuestImport) return null;
    setStatus('syncing');
    try {
      const payload = collectLocalSyncPayload({
        profile: optsRef.current.profile,
        prefs: optsRef.current.prefs,
        deletedGameIds: pendingDeletedGamesRef.current,
        deletedMistakeIds: pendingDeletedMistakesRef.current,
      });
      const res = await fetch(resolveApiUrl('/api/me/sync/push'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        setStatus('error');
        return null;
      }
      const snap = (await res.json()) as CloudSyncSnapshot;
      pendingDeletedGamesRef.current = [];
      pendingDeletedMistakesRef.current = [];
      activeSyncedUserRef.current = curUserId;
      writeStorageString(STORAGE_KEYS.localDataOwner, curUserId);
      setLastSyncedAt(snap.serverTime);
      setStatus('synced');
      return snap;
    } catch {
      setStatus('error');
      return null;
    }
  }, [pendingGuestImport]);

  // 登录或切换账号时拉取云端状态，必要时弹出「游客数据导入确认」
  useEffect(() => {
    if (!opts.userId || !opts.authEnabled) {
      activeSyncedUserRef.current = null;
      setPendingGuestImport(null);
      setStatus('idle');
      return;
    }
    if (activeSyncedUserRef.current === opts.userId) return;

    let cancelled = false;
    setStatus('syncing');
    void (async () => {
      try {
        const res = await fetch(resolveApiUrl('/api/me/sync/state'), {
          method: 'GET',
          credentials: 'include',
        });
        if (cancelled) return;
        if (!res.ok) {
          setStatus('error');
          return;
        }
        const snap = (await res.json()) as CloudSyncSnapshot;
        cloudSnapshotRef.current = snap;

        const owner = readStorageString(STORAGE_KEYS.localDataOwner, '');
        const summary = buildGuestLocalSummary();

        // 若本机数据尚未归属当前账号且存在游客记录，强制弹窗确认，绝不静默合号
        if (owner !== opts.userId && summary.hasData) {
          setPendingGuestImport(summary);
          setStatus('idle');
          return;
        }

        if (snap.hasCloudData) {
          applySnapshotLocally(snap);
        }
        writeStorageString(STORAGE_KEYS.localDataOwner, opts.userId!);
        activeSyncedUserRef.current = opts.userId;
        setLastSyncedAt(snap.serverTime);
        setStatus('synced');
      } catch {
        if (!cancelled) setStatus('error');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [opts.userId, opts.authEnabled, applySnapshotLocally]);

  const confirmGuestImport = useCallback(async () => {
    const uid = optsRef.current.userId;
    if (!uid) return;
    setImporting(true);
    setStatus('syncing');
    try {
      const payload = collectLocalSyncPayload({
        profile: optsRef.current.profile,
        prefs: optsRef.current.prefs,
      });
      const res = await fetch(resolveApiUrl('/api/me/sync/push'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        setStatus('error');
        return;
      }
      const merged = (await res.json()) as CloudSyncSnapshot;
      applySnapshotLocally(merged);
      writeStorageString(STORAGE_KEYS.localDataOwner, uid);
      activeSyncedUserRef.current = uid;
      setPendingGuestImport(null);
      setLastSyncedAt(merged.serverTime);
      setStatus('synced');
    } catch {
      setStatus('error');
    } finally {
      setImporting(false);
    }
  }, [applySnapshotLocally]);

  const skipGuestImport = useCallback(() => {
    const uid = optsRef.current.userId;
    if (!uid) return;
    clearLocalAccountScopedData();
    const snap = cloudSnapshotRef.current;
    if (snap && snap.hasCloudData) {
      applySnapshotLocally(snap);
    } else {
      optsRef.current.onApplyCloudSnapshot({
        recentGames: [],
        mistakes: [],
      });
    }
    writeStorageString(STORAGE_KEYS.localDataOwner, uid);
    activeSyncedUserRef.current = uid;
    setPendingGuestImport(null);
    setLastSyncedAt(snap?.serverTime ?? Date.now());
    setStatus('synced');
  }, [applySnapshotLocally]);

  const recordDeletedGame = useCallback((gameId: string) => {
    if (!optsRef.current.userId) return;
    pendingDeletedGamesRef.current.push({ gameId, deletedAt: Date.now() });
  }, []);

  const recordDeletedMistake = useCallback((id: string) => {
    if (!optsRef.current.userId) return;
    pendingDeletedMistakesRef.current.push({ id, deletedAt: Date.now() });
  }, []);

  // 已绑定账号状态下防抖自动同步变更至 PlayerDO
  useEffect(() => {
    if (
      !opts.userId ||
      !opts.authEnabled ||
      pendingGuestImport ||
      activeSyncedUserRef.current !== opts.userId
    ) {
      return;
    }
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = window.setTimeout(() => {
      debounceTimerRef.current = null;
      void pushNow();
    }, 1200);
    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };
  }, [
    opts.userId,
    opts.authEnabled,
    pendingGuestImport,
    opts.profile,
    opts.recentGames,
    opts.mistakes,
    opts.prefs.themeMode,
    opts.prefs.soundEnabled,
    opts.prefs.boardPerspective,
    opts.prefs.showMoveNumbers,
    pushNow,
  ]);

  return {
    status,
    lastSyncedAt,
    pendingGuestImport,
    importing,
    confirmGuestImport,
    skipGuestImport,
    pushNow,
    recordDeletedGame,
    recordDeletedMistake,
  };
}

export type SyncedPrefTheme = GoThemeMode;
export type SyncedPrefPerspective = BoardPerspective;
