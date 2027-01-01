/**
 * PlayerDO 云同步 Hook（含游客数据导入确认、按字段组增量 LWW 合并、删除墓碑与跨账号强隔离）
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { sanitizeProfileState } from '../../shared/practiceGrowth';
import type {
  CloudSyncPushPayload,
  CloudSyncSnapshot,
  GuestLocalSummary,
  SyncedMistakeRecord,
  SyncedPreferences,
} from '../../shared/sync';
import {
  isPlayGuidanceMode,
  type PlayerProfileState,
} from '../../shared/types';
import {
  applySyncedGamesSnapshot,
  clearLocalGameStorage,
  collectLocalGameRecords,
  loadLocalPlayerProfile,
  loadRecentGames,
  type RecentGameEntry,
  saveLocalPlayerProfileResult,
} from '../core/gameRepository';
import { loadMistakeBook, type MistakeDrillItem } from '../core/mistakeBook';
import { createInitialProfile } from '../core/rankLadder';
import type { BoardPerspective, GoThemeMode } from '../core/theme';
import {
  readStorageString,
  removeStorageKey,
  STORAGE_KEYS,
  writeStorageJsonResult,
  writeStorageString,
} from '../platform/storage';
import { resolveApiUrl } from './useAuth';

export type CloudSyncStatus = 'idle' | 'syncing' | 'synced' | 'error';

type PrefsValue = Omit<SyncedPreferences, 'updatedAt'>;

function serializeProfile(profile: PlayerProfileState): string {
  return JSON.stringify(profile);
}

function serializePrefs(prefs: PrefsValue): string {
  return JSON.stringify({
    themeMode: prefs.themeMode,
    soundEnabled: prefs.soundEnabled,
    boardPerspective: prefs.boardPerspective,
    showMoveNumbers: prefs.showMoveNumbers,
    locale: prefs.locale,
    defaultRuleset: prefs.defaultRuleset,
    playGuidanceMode: prefs.playGuidanceMode,
  });
}

function serializeGames(games: RecentGameEntry[]): string {
  return JSON.stringify(
    games.map((g) => [
      g.gameId,
      g.updatedAt,
      g.moveCount,
      g.resultCode ?? g.resultZh ?? '',
      g.ruleset ?? '',
    ]),
  );
}

function serializeMistakes(mistakes: MistakeDrillItem[]): string {
  return JSON.stringify(mistakes.map((m) => [m.id, m.updatedAt, m.solvedCount]));
}

export function buildGuestLocalSummary(): GuestLocalSummary {
  const games = loadRecentGames();
  const mistakes = loadMistakeBook();
  const profile = loadLocalPlayerProfile(15);
  const playedCount = Math.max(profile.wins + profile.losses, profile.practiceHistory?.length ?? 0);
  return {
    gameCount: games.length,
    mistakeCount: mistakes.length,
    playedCount,
    hasData: games.length > 0 || mistakes.length > 0 || playedCount > 0,
  };
}

export function clearLocalAccountScopedData(): void {
  clearLocalGameStorage();
  removeStorageKey(STORAGE_KEYS.mistakeBook);
  removeStorageKey(STORAGE_KEYS.localDataOwner);
}

function collectLocalSyncPayload(args: {
  profile?: { value: PlayerProfileState; updatedAt: number };
  prefs?: { value: PrefsValue; updatedAt: number };
  includeGames?: boolean;
  includeMistakes?: boolean;
  deletedGameIds?: Array<{ gameId: string; deletedAt: number }>;
  deletedMistakeIds?: Array<{ id: string; deletedAt: number }>;
}): CloudSyncPushPayload {
  const payload: CloudSyncPushPayload = {};
  if (args.profile) {
    payload.profile = { profile: args.profile.value, updatedAt: args.profile.updatedAt };
  }
  if (args.prefs) {
    payload.prefs = { ...args.prefs.value, updatedAt: args.prefs.updatedAt };
  }
  if (args.includeGames) {
    payload.games = collectLocalGameRecords();
  }
  if (args.includeMistakes) {
    payload.mistakes = loadMistakeBook() as unknown as SyncedMistakeRecord[];
  }
  if (args.deletedGameIds?.length) {
    payload.deletedGameIds = args.deletedGameIds;
  }
  if (args.deletedMistakeIds?.length) {
    payload.deletedMistakeIds = args.deletedMistakeIds;
  }
  return payload;
}

export function shouldAutoSyncBoardToSession(args: {
  authLoading: boolean;
  authEnabled: boolean;
  userId: string | null;
  syncedUserId: string | null;
  localDataOwner: string;
}): boolean {
  if (args.authLoading) return false;
  if (!args.authEnabled || !args.userId) return true;
  return args.syncedUserId === args.userId && args.localDataOwner === args.userId;
}

export interface UseCloudSyncOptions {
  userId: string | null;
  authEnabled: boolean;
  profile: PlayerProfileState;
  recentGames: RecentGameEntry[];
  mistakes: MistakeDrillItem[];
  prefs: PrefsValue;
  onApplyCloudSnapshot: (snap: {
    profile?: PlayerProfileState;
    recentGames: RecentGameEntry[];
    mistakes: MistakeDrillItem[];
    prefs?: SyncedPreferences | null;
    resetBoardContext?: boolean;
  }) => void;
}

export function useCloudSync(opts: UseCloudSyncOptions) {
  const [status, setStatus] = useState<CloudSyncStatus>('idle');
  const [syncedUserId, setSyncedUserId] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [pendingGuestImport, setPendingGuestImport] = useState<GuestLocalSummary | null>(null);
  const [importing, setImporting] = useState(false);

  const cloudSnapshotRef = useRef<CloudSyncSnapshot | null>(null);
  const activeSyncedUserRef = useRef<string | null>(null);
  const suspendedForUserIdRef = useRef<string | null>(null);
  const isolatedForUserIdRef = useRef<string | null>(null);
  const pendingDeletedGamesRef = useRef<Array<{ gameId: string; deletedAt: number }>>([]);
  const pendingDeletedMistakesRef = useRef<Array<{ id: string; deletedAt: number }>>([]);

  // 按字段组维护基线签名、脏标记与首次修改时间戳（失败重试时绝不刷新时间戳）
  const baselineProfileSigRef = useRef<string | null>(null);
  const dirtyProfileSigRef = useRef<string | null>(null);
  const dirtyProfileAtRef = useRef<number | null>(null);

  const baselinePrefsSigRef = useRef<string | null>(null);
  const dirtyPrefsSigRef = useRef<string | null>(null);
  const dirtyPrefsAtRef = useRef<number | null>(null);

  const baselineGamesSigRef = useRef<string | null>(null);
  const dirtyGamesRef = useRef(false);

  const baselineMistakesSigRef = useRef<string | null>(null);
  const dirtyMistakesRef = useRef(false);

  const guestImportProfileAtRef = useRef<number | null>(null);
  const guestImportPrefsAtRef = useRef<number | null>(null);

  const optsRef = useRef(opts);
  optsRef.current = opts;
  const debounceTimerRef = useRef<number | null>(null);

  const clearBaselines = useCallback(() => {
    baselineProfileSigRef.current = null;
    dirtyProfileSigRef.current = null;
    dirtyProfileAtRef.current = null;

    baselinePrefsSigRef.current = null;
    dirtyPrefsSigRef.current = null;
    dirtyPrefsAtRef.current = null;

    baselineGamesSigRef.current = null;
    dirtyGamesRef.current = false;

    baselineMistakesSigRef.current = null;
    dirtyMistakesRef.current = false;
  }, []);

  const resetBaselines = useCallback(
    (state: {
      profile: PlayerProfileState;
      prefs: PrefsValue;
      recentGames: RecentGameEntry[];
      mistakes: MistakeDrillItem[];
    }) => {
      baselineProfileSigRef.current = serializeProfile(state.profile);
      dirtyProfileSigRef.current = null;
      dirtyProfileAtRef.current = null;

      baselinePrefsSigRef.current = serializePrefs(state.prefs);
      dirtyPrefsSigRef.current = null;
      dirtyPrefsAtRef.current = null;

      baselineGamesSigRef.current = serializeGames(state.recentGames);
      dirtyGamesRef.current = false;

      baselineMistakesSigRef.current = serializeMistakes(state.mistakes);
      dirtyMistakesRef.current = false;
    },
    [],
  );

  const markDirtyGroupsFromCurrentState = useCallback(() => {
    if (baselineProfileSigRef.current === null) return;
    const cur = optsRef.current;

    const curProfileSig = serializeProfile(cur.profile);
    if (curProfileSig !== baselineProfileSigRef.current) {
      if (dirtyProfileAtRef.current === null || dirtyProfileSigRef.current !== curProfileSig) {
        dirtyProfileAtRef.current = Date.now();
      }
      dirtyProfileSigRef.current = curProfileSig;
    } else {
      dirtyProfileSigRef.current = null;
      dirtyProfileAtRef.current = null;
    }

    const curPrefsSig = serializePrefs(cur.prefs);
    if (curPrefsSig !== baselinePrefsSigRef.current) {
      if (dirtyPrefsAtRef.current === null || dirtyPrefsSigRef.current !== curPrefsSig) {
        dirtyPrefsAtRef.current = Date.now();
      }
      dirtyPrefsSigRef.current = curPrefsSig;
    } else {
      dirtyPrefsSigRef.current = null;
      dirtyPrefsAtRef.current = null;
    }

    const curGamesSig = serializeGames(cur.recentGames);
    dirtyGamesRef.current = curGamesSig !== baselineGamesSigRef.current;

    const curMistakesSig = serializeMistakes(cur.mistakes);
    dirtyMistakesRef.current = curMistakesSig !== baselineMistakesSigRef.current;
  }, []);

  const ensureSameOwnerBaseline = useCallback(
    (userId: string) => {
      if (
        isolatedForUserIdRef.current !== userId &&
        baselineProfileSigRef.current === null &&
        readStorageString(STORAGE_KEYS.localDataOwner, '') === userId
      ) {
        const cur = optsRef.current;
        resetBaselines({
          profile: cur.profile,
          prefs: cur.prefs,
          recentGames: cur.recentGames,
          mistakes: cur.mistakes,
        });
      }
    },
    [resetBaselines],
  );

  const applySnapshotLocally = useCallback(
    (
      snap: CloudSyncSnapshot,
      options?: {
        resetMissingProfile?: boolean;
        resetBoardContext?: boolean;
        preserveSameOwnerBaseline?: boolean;
      },
    ): boolean => {
      const handleFailureBaseline = () => {
        if (!options?.resetBoardContext && options?.preserveSameOwnerBaseline) {
          // 同 owner 普通失败保留已有基线；若初始失败尚无基线则记录失败当时未变更的本地状态
          if (baselineProfileSigRef.current === null) {
            const curState = optsRef.current;
            resetBaselines({
              profile: curState.profile,
              prefs: curState.prefs,
              recentGames: curState.recentGames,
              mistakes: curState.mistakes,
            });
          }
          return;
        }
        // 跨账号隔离 / 游客 / 非同 owner 落盘失败时一律清空基线，防止反向脏写
        clearBaselines();
      };

      const gamesApplied = applySyncedGamesSnapshot({
        games: snap.games,
        deletedGameIds: snap.deletedGameIds,
      });
      if (!gamesApplied.recentWriteResult.ok && !options?.resetBoardContext) {
        handleFailureBaseline();
        return false;
      }
      const trimmedRecent = gamesApplied.recentGames;

      const nextMistakes = snap.mistakes as unknown as MistakeDrillItem[];
      const mistakesRes = writeStorageJsonResult(STORAGE_KEYS.mistakeBook, nextMistakes);

      const cur = optsRef.current;
      const shouldResetProfile = Boolean(!snap.profile?.profile && options?.resetMissingProfile);
      const nextProfile = snap.profile?.profile
        ? sanitizeProfileState(snap.profile.profile, 15)
        : shouldResetProfile
          ? createInitialProfile(15)
          : cur.profile;
      const profileRes =
        snap.profile?.profile || shouldResetProfile
          ? saveLocalPlayerProfileResult(nextProfile)
          : { ok: true as const };

      const allPersisted = gamesApplied.ok && mistakesRes.ok && profileRes.ok;

      const nextPrefs: PrefsValue = snap.prefs
        ? {
            themeMode: snap.prefs.themeMode ?? cur.prefs.themeMode,
            soundEnabled:
              typeof snap.prefs.soundEnabled === 'boolean'
                ? snap.prefs.soundEnabled
                : cur.prefs.soundEnabled,
            boardPerspective: snap.prefs.boardPerspective ?? cur.prefs.boardPerspective,
            showMoveNumbers:
              typeof snap.prefs.showMoveNumbers === 'boolean'
                ? snap.prefs.showMoveNumbers
                : cur.prefs.showMoveNumbers,
            locale: snap.prefs.locale ?? cur.prefs.locale,
            defaultRuleset: snap.prefs.defaultRuleset ?? cur.prefs.defaultRuleset,
            playGuidanceMode: isPlayGuidanceMode(snap.prefs.playGuidanceMode)
              ? snap.prefs.playGuidanceMode
              : cur.prefs.playGuidanceMode,
          }
        : cur.prefs;

      if (!allPersisted) {
        handleFailureBaseline();
        // 切换账号隔离或跳过游客导入时仍重置为非前账号的安全内存态，但返回 false 禁止误报 synced
        if (options?.resetBoardContext) {
          cur.onApplyCloudSnapshot({
            profile: profileRes.ok ? nextProfile : createInitialProfile(15),
            recentGames: gamesApplied.recentWriteResult.ok ? trimmedRecent : [],
            mistakes: mistakesRes.ok ? nextMistakes : [],
            prefs: null,
            resetBoardContext: true,
          });
        }
        return false;
      }

      // 应用云端快照前同步更新基线，避免把云端回填误判为本地新改动或残留前账号战绩
      resetBaselines({
        profile: nextProfile,
        prefs: nextPrefs,
        recentGames: trimmedRecent,
        mistakes: nextMistakes,
      });

      let appliedPrefs: SyncedPreferences | null = null;
      if (snap.prefs) {
        const sanitized: SyncedPreferences = { ...snap.prefs };
        if (nextPrefs.playGuidanceMode) {
          sanitized.playGuidanceMode = nextPrefs.playGuidanceMode;
        } else {
          delete sanitized.playGuidanceMode;
        }
        appliedPrefs = sanitized;
      }

      cur.onApplyCloudSnapshot({
        ...(snap.profile?.profile || shouldResetProfile ? { profile: nextProfile } : {}),
        recentGames: trimmedRecent,
        mistakes: nextMistakes,
        prefs: appliedPrefs,
        ...(options?.resetBoardContext ? { resetBoardContext: true } : {}),
      });
      return true;
    },
    [clearBaselines, resetBaselines],
  );

  const isolateForeignCacheAndResetState = useCallback(
    (snap: CloudSyncSnapshot | null): boolean => {
      clearLocalAccountScopedData();
      pendingDeletedGamesRef.current = [];
      pendingDeletedMistakesRef.current = [];
      guestImportProfileAtRef.current = null;
      guestImportPrefsAtRef.current = null;

      if (snap?.hasCloudData) {
        return applySnapshotLocally(snap, { resetMissingProfile: true, resetBoardContext: true });
      }

      const freshProfile = createInitialProfile(15);
      resetBaselines({
        profile: freshProfile,
        prefs: optsRef.current.prefs,
        recentGames: [],
        mistakes: [],
      });
      optsRef.current.onApplyCloudSnapshot({
        profile: freshProfile,
        recentGames: [],
        mistakes: [],
        resetBoardContext: true,
      });
      return true;
    },
    [applySnapshotLocally, resetBaselines],
  );

  const suspendSyncForLogout = useCallback(() => {
    suspendedForUserIdRef.current = optsRef.current.userId;
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    activeSyncedUserRef.current = null;
    isolatedForUserIdRef.current = null;
    setSyncedUserId(null);
    pendingDeletedGamesRef.current = [];
    pendingDeletedMistakesRef.current = [];
    guestImportProfileAtRef.current = null;
    guestImportPrefsAtRef.current = null;
    clearBaselines();
    setPendingGuestImport(null);
    setStatus('idle');
  }, [clearBaselines]);

  const pushNow = useCallback(async (): Promise<CloudSyncSnapshot | null> => {
    const curUserId = optsRef.current.userId;
    if (!curUserId || !optsRef.current.authEnabled) return null;
    if (suspendedForUserIdRef.current === curUserId) return null;
    if (pendingGuestImport) return null;

    markDirtyGroupsFromCurrentState();

    const sentProfileSig =
      dirtyProfileAtRef.current !== null ? serializeProfile(optsRef.current.profile) : null;
    const sentProfileAt = dirtyProfileAtRef.current;

    const sentPrefsSig =
      dirtyPrefsAtRef.current !== null ? serializePrefs(optsRef.current.prefs) : null;
    const sentPrefsAt = dirtyPrefsAtRef.current;

    const sentGames = dirtyGamesRef.current;
    const sentGamesSig = sentGames ? serializeGames(optsRef.current.recentGames) : null;

    const sentMistakes = dirtyMistakesRef.current;
    const sentMistakesSig = sentMistakes ? serializeMistakes(optsRef.current.mistakes) : null;

    const sentDelGames = pendingDeletedGamesRef.current.slice();
    const sentDelMistakes = pendingDeletedMistakesRef.current.slice();

    const hasAnyChange = Boolean(
      sentProfileSig !== null ||
        sentPrefsSig !== null ||
        sentGames ||
        sentMistakes ||
        sentDelGames.length > 0 ||
        sentDelMistakes.length > 0,
    );

    // 没有任何本地脏字段时（例如手动点击「立即同步」），只拉取云端状态，绝不推送旧数据覆盖新设备
    if (!hasAnyChange) {
      setStatus('syncing');
      try {
        const res = await fetch(resolveApiUrl('/api/me/sync/state'), {
          method: 'GET',
          credentials: 'include',
        });
        if (!res.ok) {
          ensureSameOwnerBaseline(curUserId);
          setStatus('error');
          return null;
        }
        const snap = (await res.json()) as CloudSyncSnapshot;
        if (optsRef.current.userId !== curUserId || suspendedForUserIdRef.current === curUserId) {
          return null;
        }
        cloudSnapshotRef.current = snap;

        const owner = readStorageString(STORAGE_KEYS.localDataOwner, '');
        if (owner && owner !== curUserId) {
          isolatedForUserIdRef.current = curUserId;
          const applied = isolateForeignCacheAndResetState(snap);
          const ownerPersisted = writeStorageString(STORAGE_KEYS.localDataOwner, curUserId);
          setPendingGuestImport(null);
          if (applied && ownerPersisted) {
            isolatedForUserIdRef.current = null;
            activeSyncedUserRef.current = curUserId;
            setSyncedUserId(curUserId);
            setLastSyncedAt(snap.serverTime);
            setStatus('synced');
            return snap;
          }
          activeSyncedUserRef.current = null;
          setSyncedUserId(null);
          setStatus('error');
          return null;
        }

        const wasPendingIsolation = isolatedForUserIdRef.current === curUserId;
        if (
          !owner &&
          !wasPendingIsolation &&
          activeSyncedUserRef.current !== curUserId &&
          buildGuestLocalSummary().hasData
        ) {
          guestImportProfileAtRef.current = null;
          guestImportPrefsAtRef.current = null;
          setPendingGuestImport(buildGuestLocalSummary());
          setStatus('idle');
          return null;
        }

        if (snap.hasCloudData) {
          const isSameOwner =
            !wasPendingIsolation &&
            (owner === curUserId || activeSyncedUserRef.current === curUserId);
          const applied = applySnapshotLocally(
            snap,
            wasPendingIsolation
              ? { resetMissingProfile: true, resetBoardContext: true }
              : { preserveSameOwnerBaseline: isSameOwner },
          );
          if (!applied) {
            activeSyncedUserRef.current = null;
            setSyncedUserId(null);
            setStatus('error');
            return null;
          }
        } else if (wasPendingIsolation) {
          const freshProfile = createInitialProfile(15);
          resetBaselines({
            profile: freshProfile,
            prefs: optsRef.current.prefs,
            recentGames: [],
            mistakes: [],
          });
          optsRef.current.onApplyCloudSnapshot({
            profile: freshProfile,
            recentGames: [],
            mistakes: [],
            resetBoardContext: true,
          });
        } else if (baselineProfileSigRef.current === null) {
          resetBaselines({
            profile: optsRef.current.profile,
            prefs: optsRef.current.prefs,
            recentGames: optsRef.current.recentGames,
            mistakes: optsRef.current.mistakes,
          });
        }

        if (!writeStorageString(STORAGE_KEYS.localDataOwner, curUserId)) {
          activeSyncedUserRef.current = null;
          setSyncedUserId(null);
          setStatus('error');
          return null;
        }
        isolatedForUserIdRef.current = null;
        activeSyncedUserRef.current = curUserId;
        setSyncedUserId(curUserId);
        setLastSyncedAt(snap.serverTime);
        setStatus('synced');
        return snap;
      } catch {
        ensureSameOwnerBaseline(curUserId);
        setStatus('error');
        return null;
      }
    }

    setStatus('syncing');
    try {
      const payload = collectLocalSyncPayload({
        ...(sentProfileSig !== null && sentProfileAt !== null
          ? { profile: { value: optsRef.current.profile, updatedAt: sentProfileAt } }
          : {}),
        ...(sentPrefsSig !== null && sentPrefsAt !== null
          ? { prefs: { value: optsRef.current.prefs, updatedAt: sentPrefsAt } }
          : {}),
        includeGames: sentGames,
        includeMistakes: sentMistakes,
        deletedGameIds: sentDelGames,
        deletedMistakeIds: sentDelMistakes,
      });
      // 发送前再次校验是否已进入退出登录流程，避免慢登出期间重置资料被误写入云端
      if (suspendedForUserIdRef.current === curUserId) {
        return null;
      }
      const res = await fetch(resolveApiUrl('/api/me/sync/push'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        // 失败时保留所有脏标记和原修改时间戳，重试不刷新时间戳
        setStatus('error');
        return null;
      }
      const snap = (await res.json()) as CloudSyncSnapshot;
      // A pending push may finish after logout or an account switch.
      if (optsRef.current.userId !== curUserId || suspendedForUserIdRef.current === curUserId) {
        return null;
      }
      cloudSnapshotRef.current = snap;

      if (sentProfileSig !== null && serializeProfile(optsRef.current.profile) === sentProfileSig) {
        const mergedServerProfile = snap.profile?.profile
          ? sanitizeProfileState(snap.profile.profile, 15)
          : null;
        const mergedSig = mergedServerProfile ? serializeProfile(mergedServerProfile) : null;
        if (mergedServerProfile && mergedSig && mergedSig !== sentProfileSig) {
          const saved = saveLocalPlayerProfileResult(mergedServerProfile);
          if (!saved.ok) {
            setStatus('error');
            return null;
          }
          baselineProfileSigRef.current = mergedSig;
          dirtyProfileSigRef.current = null;
          dirtyProfileAtRef.current = null;
          optsRef.current.onApplyCloudSnapshot({
            profile: mergedServerProfile,
            recentGames: optsRef.current.recentGames,
            mistakes: optsRef.current.mistakes,
          });
        } else {
          baselineProfileSigRef.current = sentProfileSig;
          dirtyProfileSigRef.current = null;
          dirtyProfileAtRef.current = null;
        }
      }
      if (sentPrefsSig !== null && serializePrefs(optsRef.current.prefs) === sentPrefsSig) {
        baselinePrefsSigRef.current = sentPrefsSig;
        dirtyPrefsSigRef.current = null;
        dirtyPrefsAtRef.current = null;
      }
      if (sentGamesSig !== null && serializeGames(optsRef.current.recentGames) === sentGamesSig) {
        baselineGamesSigRef.current = sentGamesSig;
        dirtyGamesRef.current = false;
      }
      if (
        sentMistakesSig !== null &&
        serializeMistakes(optsRef.current.mistakes) === sentMistakesSig
      ) {
        baselineMistakesSigRef.current = sentMistakesSig;
        dirtyMistakesRef.current = false;
      }

      if (sentDelGames.length > 0) {
        const sentSet = new Set(sentDelGames.map((d) => `${d.gameId}:${d.deletedAt}`));
        pendingDeletedGamesRef.current = pendingDeletedGamesRef.current.filter(
          (d) => !sentSet.has(`${d.gameId}:${d.deletedAt}`),
        );
      }
      if (sentDelMistakes.length > 0) {
        const sentSet = new Set(sentDelMistakes.map((d) => `${d.id}:${d.deletedAt}`));
        pendingDeletedMistakesRef.current = pendingDeletedMistakesRef.current.filter(
          (d) => !sentSet.has(`${d.id}:${d.deletedAt}`),
        );
      }

      if (!writeStorageString(STORAGE_KEYS.localDataOwner, curUserId)) {
        setStatus('error');
        return null;
      }
      activeSyncedUserRef.current = curUserId;
      setSyncedUserId(curUserId);
      setLastSyncedAt(snap.serverTime);
      setStatus('synced');
      return snap;
    } catch {
      setStatus('error');
      return null;
    }
  }, [
    applySnapshotLocally,
    ensureSameOwnerBaseline,
    isolateForeignCacheAndResetState,
    markDirtyGroupsFromCurrentState,
    pendingGuestImport,
    resetBaselines,
  ]);

  // 登录或切换账号时拉取云端状态；仅无归属纯游客数据才弹导入确认，其他账号遗留缓存直接隔离
  useEffect(() => {
    if (!opts.userId || !opts.authEnabled) {
      activeSyncedUserRef.current = null;
      suspendedForUserIdRef.current = null;
      isolatedForUserIdRef.current = null;
      pendingDeletedGamesRef.current = [];
      pendingDeletedMistakesRef.current = [];
      guestImportProfileAtRef.current = null;
      guestImportPrefsAtRef.current = null;
      clearBaselines();
      setPendingGuestImport(null);
      setSyncedUserId(null);
      setStatus('idle');
      return;
    }
    if (suspendedForUserIdRef.current === opts.userId) return;
    if (suspendedForUserIdRef.current && suspendedForUserIdRef.current !== opts.userId) {
      suspendedForUserIdRef.current = null;
    }
    if (activeSyncedUserRef.current === opts.userId) return;

    isolatedForUserIdRef.current = null;

    let cancelled = false;
    setSyncedUserId(null);
    setStatus('syncing');
    void (async () => {
      try {
        const res = await fetch(resolveApiUrl('/api/me/sync/state'), {
          method: 'GET',
          credentials: 'include',
        });
        if (cancelled) return;
        if (!res.ok) {
          ensureSameOwnerBaseline(opts.userId!);
          setStatus('error');
          return;
        }
        const snap = (await res.json()) as CloudSyncSnapshot;
        cloudSnapshotRef.current = snap;

        const owner = readStorageString(STORAGE_KEYS.localDataOwner, '');
        const summary = buildGuestLocalSummary();

        // 若本机缓存明确归属其他账号（例如前账号会话自然过期），严禁进入游客导入流程，直接清空隔离
        if (owner && owner !== opts.userId) {
          isolatedForUserIdRef.current = opts.userId;
          const applied = isolateForeignCacheAndResetState(snap);
          const ownerPersisted = writeStorageString(STORAGE_KEYS.localDataOwner, opts.userId!);
          setPendingGuestImport(null);
          if (applied && ownerPersisted) {
            isolatedForUserIdRef.current = null;
            activeSyncedUserRef.current = opts.userId;
            setSyncedUserId(opts.userId);
            setLastSyncedAt(snap.serverTime);
            setStatus('synced');
          } else {
            activeSyncedUserRef.current = null;
            setSyncedUserId(null);
            setStatus('error');
          }
          return;
        }

        // 仅完全无归属（纯游客）且存在记录时，弹窗让用户确认是否导入
        if (!owner && summary.hasData) {
          guestImportProfileAtRef.current = null;
          guestImportPrefsAtRef.current = null;
          setPendingGuestImport(summary);
          setStatus('idle');
          return;
        }

        if (snap.hasCloudData) {
          const isSameOwner = owner === opts.userId;
          if (!applySnapshotLocally(snap, { preserveSameOwnerBaseline: isSameOwner })) {
            activeSyncedUserRef.current = null;
            setSyncedUserId(null);
            setStatus('error');
            return;
          }
        } else {
          resetBaselines({
            profile: optsRef.current.profile,
            prefs: optsRef.current.prefs,
            recentGames: optsRef.current.recentGames,
            mistakes: optsRef.current.mistakes,
          });
        }
        if (!writeStorageString(STORAGE_KEYS.localDataOwner, opts.userId!)) {
          activeSyncedUserRef.current = null;
          setSyncedUserId(null);
          setStatus('error');
          return;
        }
        isolatedForUserIdRef.current = null;
        activeSyncedUserRef.current = opts.userId;
        setSyncedUserId(opts.userId);
        setLastSyncedAt(snap.serverTime);
        setStatus('synced');
      } catch {
        if (!cancelled) {
          ensureSameOwnerBaseline(opts.userId!);
          setStatus('error');
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    opts.userId,
    opts.authEnabled,
    applySnapshotLocally,
    clearBaselines,
    ensureSameOwnerBaseline,
    isolateForeignCacheAndResetState,
    resetBaselines,
  ]);

  const confirmGuestImport = useCallback(async () => {
    const uid = optsRef.current.userId;
    if (!uid) return;

    // 兜底防护：若确认瞬间本机已被标记归属其他账号，绝不上传跨账号数据
    const owner = readStorageString(STORAGE_KEYS.localDataOwner, '');
    if (owner && owner !== uid) {
      isolatedForUserIdRef.current = uid;
      const applied = isolateForeignCacheAndResetState(cloudSnapshotRef.current);
      const ownerPersisted = writeStorageString(STORAGE_KEYS.localDataOwner, uid);
      setPendingGuestImport(null);
      if (applied && ownerPersisted) {
        isolatedForUserIdRef.current = null;
        activeSyncedUserRef.current = uid;
        setSyncedUserId(uid);
        setLastSyncedAt(cloudSnapshotRef.current?.serverTime ?? Date.now());
        setStatus('synced');
      } else {
        activeSyncedUserRef.current = null;
        setSyncedUserId(null);
        setStatus('error');
      }
      return;
    }

    const summary = buildGuestLocalSummary();
    if (summary.playedCount > 0 && guestImportProfileAtRef.current === null) {
      guestImportProfileAtRef.current = Date.now();
    }
    if (!cloudSnapshotRef.current?.prefs && guestImportPrefsAtRef.current === null) {
      guestImportPrefsAtRef.current = Date.now();
    }

    setImporting(true);
    setStatus('syncing');
    try {
      const payload = collectLocalSyncPayload({
        ...(summary.playedCount > 0 && guestImportProfileAtRef.current !== null
          ? { profile: { value: optsRef.current.profile, updatedAt: guestImportProfileAtRef.current } }
          : {}),
        ...(!cloudSnapshotRef.current?.prefs && guestImportPrefsAtRef.current !== null
          ? { prefs: { value: optsRef.current.prefs, updatedAt: guestImportPrefsAtRef.current } }
          : {}),
        includeGames: summary.gameCount > 0,
        includeMistakes: summary.mistakeCount > 0,
      });
      // 发送前再次校验是否已进入退出登录流程，避免慢登出期间重置资料被误写入云端
      if (suspendedForUserIdRef.current === uid) {
        return;
      }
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
      cloudSnapshotRef.current = merged;
      guestImportProfileAtRef.current = null;
      guestImportPrefsAtRef.current = null;
      const applied = applySnapshotLocally(merged);
      const ownerPersisted = writeStorageString(STORAGE_KEYS.localDataOwner, uid);
      setPendingGuestImport(null);
      if (applied && ownerPersisted) {
        isolatedForUserIdRef.current = null;
        activeSyncedUserRef.current = uid;
        setSyncedUserId(uid);
        setLastSyncedAt(merged.serverTime);
        setStatus('synced');
      } else {
        isolatedForUserIdRef.current = uid;
        activeSyncedUserRef.current = null;
        setSyncedUserId(null);
        setStatus('error');
      }
    } catch {
      setStatus('error');
    } finally {
      setImporting(false);
    }
  }, [applySnapshotLocally, isolateForeignCacheAndResetState]);

  const skipGuestImport = useCallback(() => {
    const uid = optsRef.current.userId;
    if (!uid) return;
    const snap = cloudSnapshotRef.current;
    isolatedForUserIdRef.current = uid;
    const applied = isolateForeignCacheAndResetState(snap);
    const ownerPersisted = writeStorageString(STORAGE_KEYS.localDataOwner, uid);
    setPendingGuestImport(null);
    if (applied && ownerPersisted) {
      isolatedForUserIdRef.current = null;
      activeSyncedUserRef.current = uid;
      setSyncedUserId(uid);
      setLastSyncedAt(snap?.serverTime ?? Date.now());
      setStatus('synced');
    } else {
      activeSyncedUserRef.current = null;
      setSyncedUserId(null);
      setStatus('error');
    }
  }, [isolateForeignCacheAndResetState]);

  const recordDeletedGame = useCallback((gameId: string) => {
    if (!optsRef.current.userId) return;
    pendingDeletedGamesRef.current.push({ gameId, deletedAt: Date.now() });
  }, []);

  const recordDeletedMistake = useCallback((id: string) => {
    if (!optsRef.current.userId) return;
    pendingDeletedMistakesRef.current.push({ id, deletedAt: Date.now() });
  }, []);

  // 已绑定账号状态下仅对实际变更的字段组防抖上传至 PlayerDO
  useEffect(() => {
    if (
      !opts.userId ||
      !opts.authEnabled ||
      suspendedForUserIdRef.current === opts.userId ||
      pendingGuestImport ||
      activeSyncedUserRef.current !== opts.userId
    ) {
      return;
    }
    markDirtyGroupsFromCurrentState();
    const hasDirty = Boolean(
      dirtyProfileAtRef.current !== null ||
        dirtyPrefsAtRef.current !== null ||
        dirtyGamesRef.current ||
        dirtyMistakesRef.current ||
        pendingDeletedGamesRef.current.length > 0 ||
        pendingDeletedMistakesRef.current.length > 0,
    );
    if (!hasDirty) return;

    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = window.setTimeout(() => {
      debounceTimerRef.current = null;
      if (suspendedForUserIdRef.current === optsRef.current.userId) return;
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
    opts.prefs.locale,
    opts.prefs.defaultRuleset,
    opts.prefs.playGuidanceMode,
    markDirtyGroupsFromCurrentState,
    pushNow,
  ]);

  return {
    status,
    syncedUserId,
    lastSyncedAt,
    pendingGuestImport,
    importing,
    confirmGuestImport,
    skipGuestImport,
    pushNow,
    suspendSyncForLogout,
    recordDeletedGame,
    recordDeletedMistake,
  };
}

export type SyncedPrefTheme = GoThemeMode;
export type SyncedPrefPerspective = BoardPerspective;
