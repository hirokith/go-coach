import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  applySyncedGamesSnapshot,
  clearLastGameId,
  clearLocalGameStorage,
  collectLocalGameRecords,
  deleteLocalGame,
  type GameRepositoryChangeEvent,
  getGameSnapshotStorageKey,
  isPlausibleSgf,
  loadLastGameId,
  loadLocalGameSnapshot,
  loadLocalPlayerProfile,
  loadRecentGames,
  MAX_RECENT_GAMES,
  pruneOrphanGameSnapshots,
  type RecentGameEntry,
  replaceRecentGames,
  saveGameSnapshotResult,
  saveLastGameId,
  saveLocalGameSnapshot,
  saveLocalPlayerProfile,
  saveLocalPlayerProfileResult,
  subscribeGameRepository,
  subscribeLocalPlayerProfile,
  subscribeRecentGames,
  upsertRecentGame,
  upsertRecentGameResult,
} from '../src/core/gameRepository';
import { STORAGE_KEYS } from '../src/platform/storage';

function makeQuotaError(): Error {
  const err = new Error('The quota has been exceeded.');
  err.name = 'QuotaExceededError';
  return err;
}

function makeEntry(gameId: string, overrides?: Partial<RecentGameEntry>): RecentGameEntry {
  return {
    gameId,
    title: `Game ${gameId}`,
    moveCount: 24,
    kyu: 15,
    playerColor: 'black',
    opponentMode: 'ai',
    studyMode: false,
    updatedAt: 1000,
    ...overrides,
  };
}

describe('core/gameRepository 棋谱仓库与版本化存储 (P6)', () => {
  let backing: Map<string, string>;
  let listeners: Map<string, Set<(ev: StorageEvent) => void>>;
  let prevLocalStorage: unknown;
  let prevWindow: unknown;
  let setItemGuard: ((key: string, value: string, store: Map<string, string>) => void) | null;

  beforeEach(() => {
    backing = new Map();
    listeners = new Map();
    setItemGuard = null;
    prevLocalStorage = (globalThis as { localStorage?: unknown }).localStorage;
    prevWindow = (globalThis as { window?: unknown }).window;

    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => backing.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (setItemGuard) setItemGuard(k, v, backing);
        backing.set(k, v);
      },
      removeItem: (k: string) => {
        backing.delete(k);
      },
      key: (i: number) => [...backing.keys()][i] ?? null,
      get length() {
        return backing.size;
      },
    };
    (globalThis as { window?: unknown }).window = {
      addEventListener: (type: string, cb: (ev: StorageEvent) => void) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(cb);
      },
      removeEventListener: (type: string, cb: (ev: StorageEvent) => void) => {
        listeners.get(type)?.delete(cb);
      },
    };
  });

  afterEach(() => {
    setItemGuard = null;
    (globalThis as { localStorage?: unknown }).localStorage = prevLocalStorage;
    (globalThis as { window?: unknown }).window = prevWindow;
  });

  const emitStorage = (ev: Partial<StorageEvent>) => {
    for (const cb of listeners.get('storage') ?? []) cb(ev as StorageEvent);
  };

  it('完整持久化最近对局、快照、活跃局 ID、玩家档案并支持 50 条淘汰与删除', () => {
    expect(saveLastGameId('ab')).toBe(false);
    expect(saveLastGameId('g_active_01')).toBe(true);
    expect(loadLastGameId()).toBe('g_active_01');
    clearLastGameId();
    expect(loadLastGameId()).toBeNull();

    // 写入 52 条最近对局与快照，自动淘汰最旧的 2 条快照
    for (let i = 1; i <= MAX_RECENT_GAMES + 2; i++) {
      const id = `g_${String(i).padStart(3, '0')}`;
      saveLocalGameSnapshot(id, {
        sgf: `(;GM[1]FF[4]SZ[19];B[pd])`,
        playerColor: 'black',
        opponentMode: 'ai',
        studyMode: false,
        cursorDepth: i,
        updatedAt: i * 100,
      });
      upsertRecentGame(makeEntry(id, { updatedAt: i * 100 }));
    }

    const loaded = loadRecentGames();
    expect(loaded).toHaveLength(MAX_RECENT_GAMES);
    expect(loaded[0]?.gameId).toBe('g_052');
    expect(loaded.at(-1)?.gameId).toBe('g_003');
    expect(backing.has(getGameSnapshotStorageKey('g_001'))).toBe(false);
    expect(backing.has(getGameSnapshotStorageKey('g_002'))).toBe(false);
    expect(backing.has(getGameSnapshotStorageKey('g_052'))).toBe(true);

    // 仓库元数据信封已写入
    const metaRaw = JSON.parse(backing.get(STORAGE_KEYS.gameRepoMeta)!) as {
      v: number;
      data: { recentCount: number; schemaVersion: number };
    };
    expect(metaRaw.v).toBe(1);
    expect(metaRaw.data.recentCount).toBe(MAX_RECENT_GAMES);
    expect(metaRaw.data.schemaVersion).toBe(1);

    // hasOwnProperty 结果字段合并/清除 semantics
    upsertRecentGame(
      makeEntry('g_052', {
        resultCode: 'B+R',
        resultReason: 'ai_resign',
        resultZh: '黑中盘胜',
        ruleset: 'japanese',
        komi: 6.5,
        handicap: 2,
        updatedAt: 9000,
      }),
    );
    const updatedOmit = upsertRecentGame({
      gameId: 'g_052',
      title: 'Renamed',
      moveCount: 55,
      kyu: 12,
      playerColor: 'black',
      studyMode: true,
      updatedAt: 9500,
    }).find((g) => g.gameId === 'g_052')!;
    expect(updatedOmit.resultCode).toBe('B+R');
    expect(updatedOmit.ruleset).toBe('japanese');
    expect(updatedOmit.komi).toBe(6.5);
    expect(updatedOmit.handicap).toBe(2);

    const cleared = upsertRecentGame(
      makeEntry('g_052', {
        resultCode: undefined,
        resultReason: undefined,
        resultZh: undefined,
        updatedAt: 9600,
      }),
    ).find((g) => g.gameId === 'g_052')!;
    expect(cleared.resultCode).toBeUndefined();
    expect(cleared.resultReason).toBeUndefined();
    expect(cleared.resultZh).toBeUndefined();

    // 删除对局同步移除快照与索引
    const afterDelete = deleteLocalGame('g_052');
    expect(afterDelete.some((g) => g.gameId === 'g_052')).toBe(false);
    expect(backing.has(getGameSnapshotStorageKey('g_052'))).toBe(false);

    // 玩家档案返回无内部 v 字段
    const profile = {
      currentKyu: 8,
      wins: 12,
      losses: 4,
      streak: 3,
      bestKyu: 7,
      mistakeTagCounts: { cut: 2 },
    };
    saveLocalPlayerProfile(profile);
    const rawProfile = JSON.parse(backing.get(STORAGE_KEYS.playerProfile)!) as Record<
      string,
      unknown
    >;
    expect(rawProfile.v).toBe(1);
    expect(rawProfile.currentKyu).toBe(8);
    expect(loadLocalPlayerProfile(15)).toEqual(profile);
    expect('v' in loadLocalPlayerProfile(15)).toBe(false);
  });

  it('兼容读取旧版 v0 无版本数据与 { v, data } 信封格式', () => {
    // v0 最近对局（缺少 studyMode、opponentMode）
    backing.set(
      STORAGE_KEYS.recentGames,
      JSON.stringify([
        { gameId: 'legacy_1', title: '旧档', moveCount: 30, kyu: 12, playerColor: 'white', updatedAt: 500 },
      ]),
    );
    expect(loadRecentGames()).toEqual([
      {
        gameId: 'legacy_1',
        title: '旧档',
        moveCount: 30,
        kyu: 12,
        playerColor: 'white',
        studyMode: false,
        updatedAt: 500,
      },
    ]);

    // v0 快照
    backing.set(
      getGameSnapshotStorageKey('legacy_1'),
      JSON.stringify({
        sgf: '(;GM[1]FF[4]SZ[19];B[dd])',
        playerColor: 'white',
        studyMode: false,
        deadStoneCoords: [],
        updatedAt: 500,
      }),
    );
    expect(loadLocalGameSnapshot('legacy_1')).toEqual({
      sgf: '(;GM[1]FF[4]SZ[19];B[dd])',
      playerColor: 'white',
      opponentMode: 'ai',
      studyMode: false,
      deadStoneCoords: [],
      updatedAt: 500,
    });

    // v0 档案
    backing.set(
      STORAGE_KEYS.playerProfile,
      JSON.stringify({
        currentKyu: 11,
        wins: 3,
        losses: 1,
        streak: 1,
        bestKyu: 10,
        mistakeTagCounts: {},
      }),
    );
    expect(loadLocalPlayerProfile(15).currentKyu).toBe(11);

    // { v, data } 信封格式的最近对局 / 快照 / 档案
    backing.set(
      STORAGE_KEYS.recentGames,
      JSON.stringify({
        v: 2,
        data: { entries: [makeEntry('env_1', { updatedAt: 2000 })] },
      }),
    );
    expect(loadRecentGames()[0]?.gameId).toBe('env_1');

    backing.set(
      getGameSnapshotStorageKey('env_1'),
      JSON.stringify({
        v: 2,
        data: {
          sgf: '(;GM[1]FF[4]SZ[19];B[qq])',
          playerColor: 'black',
          opponentMode: 'human',
          studyMode: true,
          cursorDepth: 1,
          updatedAt: 2000,
        },
      }),
    );
    expect(loadLocalGameSnapshot('env_1')?.opponentMode).toBe('human');
    expect(loadLocalGameSnapshot('env_1')?.cursorDepth).toBe(1);

    backing.set(
      STORAGE_KEYS.playerProfile,
      JSON.stringify({
        v: 2,
        data: {
          currentKyu: 6,
          wins: 10,
          losses: 2,
          streak: 3,
          bestKyu: 6,
          mistakeTagCounts: {},
        },
      }),
    );
    expect(loadLocalPlayerProfile(15).currentKyu).toBe(6);
  });

  it('保证旧版 cc5a675 回退可读与往返升级无数据丢失', () => {
    // 新版写入
    upsertRecentGame(
      makeEntry('g_rb_1', {
        ruleset: 'japanese',
        komi: 6.5,
        resultCode: 'B+3.5',
        resultReason: 'count',
        updatedAt: 3000,
      }),
    );
    saveLocalGameSnapshot('g_rb_1', {
      sgf: '(;GM[1]FF[4]SZ[19]RU[Japanese]KM[6.5]RE[B+3.5];B[pd])',
      playerColor: 'black',
      opponentMode: 'human',
      studyMode: false,
      cursorDepth: 1,
      deadStoneCoords: ['B18'],
      updatedAt: 3000,
    });
    saveLocalPlayerProfile({
      currentKyu: 10,
      wins: 5,
      losses: 2,
      streak: 2,
      bestKyu: 9,
      mistakeTagCounts: { shape: 1 },
    });

    // 模拟旧版 cc5a675 直接读取原始 JSON 结构
    const rawRecent = JSON.parse(backing.get(STORAGE_KEYS.recentGames)!);
    expect(Array.isArray(rawRecent)).toBe(true);
    expect(rawRecent[0].gameId).toBe('g_rb_1');
    expect(rawRecent[0].resultCode).toBe('B+3.5');

    const rawSnap = JSON.parse(backing.get(getGameSnapshotStorageKey('g_rb_1'))!) as Record<
      string,
      unknown
    >;
    expect(typeof rawSnap.sgf).toBe('string');
    expect(rawSnap.deadStoneCoords).toEqual(['B18']);
    expect(rawSnap.cursorDepth).toBe(1);

    const rawProfile = JSON.parse(backing.get(STORAGE_KEYS.playerProfile)!) as Record<
      string,
      unknown
    >;
    expect(rawProfile.currentKyu).toBe(10);
    expect(rawProfile.wins).toBe(5);

    // 模拟回退后旧版写入一条无 v 新对局，再切回新版读取
    rawRecent.unshift({
      gameId: 'g_old_added',
      title: '旧版新增',
      moveCount: 5,
      kyu: 10,
      playerColor: 'white',
      studyMode: false,
      updatedAt: 4000,
    });
    backing.set(STORAGE_KEYS.recentGames, JSON.stringify(rawRecent));
    backing.set(
      getGameSnapshotStorageKey('g_old_added'),
      JSON.stringify({
        sgf: '(;GM[1]FF[4]SZ[19];B[dp])',
        playerColor: 'white',
        studyMode: false,
        updatedAt: 4000,
      }),
    );

    const games = loadRecentGames();
    expect(games.map((g) => g.gameId)).toEqual(['g_old_added', 'g_rb_1']);
    expect(loadLocalGameSnapshot('g_old_added')?.sgf).toContain('B[dp]');
    expect(loadLocalGameSnapshot('g_rb_1')?.deadStoneCoords).toEqual(['B18']);
  });

  it('损坏数据安全过滤回退且绝不清空原始存储键', () => {
    // 坏 JSON 不删原键
    backing.set(STORAGE_KEYS.recentGames, '{broken-recent');
    expect(loadRecentGames()).toEqual([]);
    expect(backing.get(STORAGE_KEYS.recentGames)).toBe('{broken-recent');

    backing.set(getGameSnapshotStorageKey('g_bad'), '{broken-snap');
    expect(loadLocalGameSnapshot('g_bad')).toBeNull();
    expect(backing.get(getGameSnapshotStorageKey('g_bad'))).toBe('{broken-snap');

    backing.set(STORAGE_KEYS.playerProfile, '[1,2,3]');
    expect(loadLocalPlayerProfile(14).currentKyu).toBe(14);
    expect(backing.get(STORAGE_KEYS.playerProfile)).toBe('[1,2,3]');

    // 混合有效/无效项、重复 gameId、越界字段
    backing.set(
      STORAGE_KEYS.recentGames,
      JSON.stringify([
        null,
        { gameId: '', moveCount: 1, updatedAt: 100 },
        { gameId: 'bad id!', moveCount: 1, updatedAt: 100 },
        { gameId: 'g_neg', moveCount: -1, updatedAt: 100 },
        {
          gameId: 'g_dup',
          title: 'older',
          moveCount: 2.9,
          kyu: 99,
          playerColor: 'white',
          ruleset: 'mars_rules',
          handicap: 99,
          komi: 999,
          resultReason: 'unknown_reason',
          resultCode: '   ',
          updatedAt: 100,
        },
        {
          gameId: 'g_dup',
          title: 'newer',
          moveCount: 10.7,
          kyu: -99,
          playerColor: 'black',
          opponentMode: 'human',
          ruleset: 'korean',
          handicap: 3.4,
          komi: 6.5,
          resultReason: 'count',
          resultCode: 'B+6.5',
          updatedAt: 200,
        },
      ]),
    );
    const cleaned = loadRecentGames();
    expect(cleaned).toHaveLength(1);
    expect(cleaned[0]).toEqual({
      gameId: 'g_dup',
      title: 'newer',
      moveCount: 10,
      kyu: -5,
      playerColor: 'black',
      opponentMode: 'human',
      studyMode: false,
      ruleset: 'korean',
      handicap: 3,
      komi: 6.5,
      resultReason: 'count',
      resultCode: 'B+6.5',
      updatedAt: 200,
    });

    // 快照缺少/空白 sgf 返回 null；非法 cursorDepth 与空死子坐标过滤
    backing.set(getGameSnapshotStorageKey('g_empty'), JSON.stringify({ sgf: '   ', updatedAt: 1 }));
    expect(loadLocalGameSnapshot('g_empty')).toBeNull();
    // 尝试写入空 sgf 不得覆盖已有有效快照
    saveLocalGameSnapshot('g_keep', {
      sgf: '(;GM[1]FF[4]SZ[19];B[dd])',
      playerColor: 'black',
      studyMode: false,
      updatedAt: 10,
    });
    expect(
      saveGameSnapshotResult('g_keep', {
        sgf: '   ',
        playerColor: 'black',
        studyMode: false,
        updatedAt: 20,
      }),
    ).toEqual({ ok: false, errorKind: 'serialization' });
    expect(loadLocalGameSnapshot('g_keep')?.sgf).toContain('B[dd]');

    backing.set(
      getGameSnapshotStorageKey('g_partial'),
      JSON.stringify({
        v: 1,
        sgf: '(;GM[1]FF[4]SZ[19])',
        cursorDepth: -2,
        deadStoneCoords: ['A1', '', 123, 'B2'],
        updatedAt: 'bad',
      }),
    );
    const partial = loadLocalGameSnapshot('g_partial');
    expect(partial?.cursorDepth).toBeUndefined();
    expect(partial?.deadStoneCoords).toEqual(['A1', 'B2']);
    expect(typeof partial?.updatedAt).toBe('number');
  });

  it('配额不足时不执行破坏性清理（覆盖 Codex 3 项阻断回归）', () => {
    const snap = {
      sgf: '(;SZ[19];B[dd];W[pp])',
      playerColor: 'black' as const,
      studyMode: false,
      updatedAt: 100,
    };
    const seed50 = () => {
      backing.clear();
      setItemGuard = null;
      backing.set(
        STORAGE_KEYS.recentGames,
        JSON.stringify(Array.from({ length: 50 }, (_, i) => makeEntry(`gid_${i}`, { updatedAt: i + 1 }))),
      );
      for (let i = 0; i < 50; i++) {
        backing.set(getGameSnapshotStorageKey(`gid_${i}`), JSON.stringify(snap));
      }
    };

    // 回归 ①：已有 50 局，插入第 51 局时最近列表写抛 QuotaExceededError，gid_0 不得被删除，且返回持久化原列表
    seed50();
    setItemGuard = (key) => {
      if (key === STORAGE_KEYS.recentGames) throw makeQuotaError();
    };
    const upsertRes = upsertRecentGameResult(makeEntry('gid_51', { updatedAt: 52 }));
    expect(upsertRes.ok).toBe(false);
    expect(upsertRes.errorKind).toBe('quota_exceeded');
    expect(upsertRes.entries).toHaveLength(50);
    expect(upsertRes.entries.some((g) => g.gameId === 'gid_51')).toBe(false);
    const returnedByWrapper = upsertRecentGame(makeEntry('gid_51', { updatedAt: 52 }));
    expect(returnedByWrapper.some((g) => g.gameId === 'gid_51')).toBe(false);
    const missingFromIndex = loadRecentGames().filter((g) => !loadLocalGameSnapshot(g.gameId));
    expect(missingFromIndex).toEqual([]);
    expect(backing.has(getGameSnapshotStorageKey('gid_0'))).toBe(true);
    expect(loadRecentGames()).toHaveLength(50);

    // 回归 ②：recent-games-v1 损坏时，保存档案/快照触发配额错误或调用 pruneOrphanGameSnapshots，50 局 SGF 全保
    seed50();
    backing.set(STORAGE_KEYS.recentGames, '{broken');
    setItemGuard = (key) => {
      if (key === STORAGE_KEYS.playerProfile || key === getGameSnapshotStorageKey('gid_99')) {
        throw makeQuotaError();
      }
    };
    expect(pruneOrphanGameSnapshots()).toBe(0);
    expect(
      saveLocalPlayerProfileResult({
        currentKyu: 1,
        wins: 99,
        losses: 0,
        streak: 10,
        bestKyu: 1,
        mistakeTagCounts: {},
      }),
    ).toEqual({ ok: false, errorKind: 'quota_exceeded' });
    expect(saveGameSnapshotResult('gid_99', snap)).toEqual({
      ok: false,
      errorKind: 'quota_exceeded',
    });
    expect(
      [...backing.keys()].filter((k) => k.startsWith(STORAGE_KEYS.gameSgfPrefix)),
    ).toHaveLength(50);
    expect(backing.get(STORAGE_KEYS.recentGames)).toBe('{broken');

    // 全损坏数组同样视为不可信索引，禁止删孤儿或覆写损坏索引
    backing.set(STORAGE_KEYS.recentGames, JSON.stringify([{ bad: true }, null]));
    expect(pruneOrphanGameSnapshots()).toBe(0);
    deleteLocalGame('gid_0');
    expect(backing.has(getGameSnapshotStorageKey('gid_0'))).toBe(false);
    expect(backing.get(STORAGE_KEYS.recentGames)).toBe(JSON.stringify([{ bad: true }, null]));

    // 回归 ③：云合并写第 4 个快照时配额错误，不提交残缺索引、不清理旧快照，保留成功写的快照并精准报告第 4 个
    seed50();
    setItemGuard = (key) => {
      if (key === getGameSnapshotStorageKey('gid_63')) throw makeQuotaError();
    };
    const syncRes = applySyncedGamesSnapshot({
      games: [60, 61, 62, 63].map((i) => ({
        gameId: `gid_${i}`,
        entry: makeEntry(`gid_${i}`, { updatedAt: i + 1 }),
        snapshot: snap,
        updatedAt: 100,
      })),
    });
    expect(syncRes.ok).toBe(false);
    expect(syncRes.recentWriteResult.ok).toBe(false);
    expect(syncRes.failedSnapshotIds).toEqual(['gid_63']);
    // 成功写入的快照保留
    expect(backing.has(getGameSnapshotStorageKey('gid_60'))).toBe(true);
    expect(backing.has(getGameSnapshotStorageKey('gid_61'))).toBe(true);
    expect(backing.has(getGameSnapshotStorageKey('gid_62'))).toBe(true);
    // 原索引与旧快照完整保留，未提交残缺索引
    expect(loadRecentGames()).toHaveLength(50);
    expect(loadRecentGames().some((g) => g.gameId === 'gid_63')).toBe(false);
    expect(loadRecentGames().filter((g) => !loadLocalGameSnapshot(g.gameId))).toEqual([]);

    // 回归 ④：真满盘下 replaceRecentGames / 显式删除均安全
    seed50();
    setItemGuard = () => {
      throw makeQuotaError();
    };
    expect(replaceRecentGames([makeEntry('g_other', { updatedAt: 4000 })]).errorKind).toBe(
      'quota_exceeded',
    );
    expect(loadRecentGames()).toHaveLength(50);
    deleteLocalGame('gid_0');
    expect(backing.has(getGameSnapshotStorageKey('gid_0'))).toBe(false);
  });

  it('云合并拒绝用全畸形列表或损坏快照覆盖已有良好数据', () => {
    upsertRecentGame(makeEntry('g_good', { updatedAt: 2000 }));
    saveLocalGameSnapshot('g_good', {
      sgf: '(;GM[1]FF[4]SZ[19];B[pd])',
      playerColor: 'black',
      studyMode: false,
      updatedAt: 2000,
    });

    // 全畸形列表：拒绝清空已有良好记录
    const badListRes = applySyncedGamesSnapshot({
      games: [
        {
          gameId: 'bad id!',
          entry: { gameId: 'bad id!' } as RecentGameEntry,
          snapshot: null,
          updatedAt: 3000,
        },
      ],
    });
    expect(badListRes.ok).toBe(false);
    expect(loadRecentGames().map((g) => g.gameId)).toEqual(['g_good']);
    expect(loadLocalGameSnapshot('g_good')?.sgf).toContain('B[pd]');

    // 同局云端快照 sgf 为空/损坏：报告失败且不覆盖本地好快照
    const badSnapRes = applySyncedGamesSnapshot({
      games: [
        {
          gameId: 'g_good',
          entry: makeEntry('g_good', { updatedAt: 3000 }),
          snapshot: {
            sgf: '   ',
            playerColor: 'black',
            studyMode: false,
            updatedAt: 3000,
          },
          updatedAt: 3000,
        },
      ],
    });
    expect(badSnapRes.ok).toBe(false);
    expect(badSnapRes.failedSnapshotIds).toEqual(['g_good']);
    expect(loadLocalGameSnapshot('g_good')?.sgf).toContain('B[pd]');
  });

  it('防止自动无差别孤儿清理误删快照并拒绝混合畸形云端条目（覆盖 quota2.cjs）', () => {
    const snap = {
      sgf: '(;SZ[19];B[dd];W[pp])',
      playerColor: 'black' as const,
      studyMode: false,
      updatedAt: 100,
    };
    const seed50 = () => {
      backing.clear();
      setItemGuard = null;
      backing.set(
        STORAGE_KEYS.recentGames,
        JSON.stringify(Array.from({ length: 50 }, (_, i) => makeEntry(`gid_${i}`, { updatedAt: i + 1 }))),
      );
      for (let i = 0; i < 50; i++) {
        backing.set(getGameSnapshotStorageKey(`gid_${i}`), JSON.stringify(snap));
      }
    };

    // quota2 回归 ①：损坏索引后连续两次 upsert 同局，原 50 份 SGF 快照必须全部保留
    seed50();
    backing.set(STORAGE_KEYS.recentGames, '{broken');
    upsertRecentGame(makeEntry('gid_51', { updatedAt: 52 }));
    upsertRecentGame(makeEntry('gid_51', { updatedAt: 52 }));
    const remainingOriginal = [...backing.keys()].filter((k) =>
      k.startsWith(STORAGE_KEYS.gameSgfPrefix),
    );
    expect(remainingOriginal).toHaveLength(50);

    // quota2 回归 ②：云端 4 条仅第 2 条 updatedAt 畸形，整批拒绝覆盖并保留本地 gid_1
    seed50();
    const mixedRes = applySyncedGamesSnapshot({
      games: [0, 1, 2, 3].map((i) => ({
        gameId: `gid_${i}`,
        entry: (i === 1
          ? { ...makeEntry(`gid_${i}`), updatedAt: 'not-valid' }
          : makeEntry(`gid_${i}`, { updatedAt: i + 1 })) as RecentGameEntry,
        snapshot: snap,
        updatedAt: 100,
      })),
    });
    expect(mixedRes.ok).toBe(false);
    expect(mixedRes.recentWriteResult.ok).toBe(false);
    expect(mixedRes.failedSnapshotIds).toEqual(['gid_1']);
    expect(loadLocalGameSnapshot('gid_1')?.sgf).toBe(snap.sgf);
    expect(loadRecentGames()).toHaveLength(50);
  });

  it('按有效时间裁剪续下局并阻止畸形 SGF 覆盖好局（覆盖 quota3.cjs）', () => {
    const snap = {
      sgf: '(;SZ[19];B[dd];W[pp])',
      playerColor: 'black' as const,
      studyMode: false,
      updatedAt: 100,
    };
    const seed50 = () => {
      backing.clear();
      setItemGuard = null;
      backing.set(
        STORAGE_KEYS.recentGames,
        JSON.stringify(
          Array.from({ length: 50 }, (_, i) => makeEntry(`gid_${i}`, { updatedAt: i + 1 })),
        ),
      );
      for (let i = 0; i < 50; i++) {
        backing.set(getGameSnapshotStorageKey(`gid_${i}`), JSON.stringify(snap));
      }
    };

    // quota3 回归 ①：51 局云合并中 gid_0 的 entry.updatedAt=1 但 snapshot/record.updatedAt=200
    seed50();
    const trimRes = applySyncedGamesSnapshot({
      games: Array.from({ length: 51 }, (_, i) => ({
        gameId: `gid_${i}`,
        entry: makeEntry(`gid_${i}`, { updatedAt: i + 1 }),
        snapshot: { ...snap, updatedAt: i === 0 ? 200 : i + 1 },
        updatedAt: i === 0 ? 200 : i + 1,
      })),
    });
    expect(trimRes.ok).toBe(true);
    expect(loadLocalGameSnapshot('gid_0')?.sgf).toBe(snap.sgf);
    expect(loadRecentGames()[0]?.gameId).toBe('gid_0');
    expect(loadRecentGames()[0]?.updatedAt).toBe(200);
    // 淘汰的应是最旧的 gid_1 而非刚续下的 gid_0
    expect(backing.has(getGameSnapshotStorageKey('gid_1'))).toBe(false);
    // 后续再 upsert 新局时，gid_0 仍因有效时间 200 留存不被误删
    upsertRecentGame(makeEntry('gid_99', { updatedAt: 150 }));
    expect(loadLocalGameSnapshot('gid_0')?.sgf).toBe(snap.sgf);
    expect(loadRecentGames().some((g) => g.gameId === 'gid_0')).toBe(true);

    // quota3 回归 ②：非空损坏 SGF "corrupt" / 未闭合括号 / 孤立符号不得覆盖好局
    seed50();
    for (const badSgf of ['corrupt', '(;B[dd', '(;B[dd]) trailing', '(;B[dd]) ] (;W[pp])', '(;B[dd] (x))']) {
      const badRes = applySyncedGamesSnapshot({
        games: [
          {
            gameId: 'gid_0',
            entry: makeEntry('gid_0', { updatedAt: 200 }),
            snapshot: { ...snap, sgf: badSgf },
            updatedAt: 200,
          },
        ],
      });
      expect(badRes.ok).toBe(false);
      expect(badRes.failedSnapshotIds).toEqual(['gid_0']);
      expect(loadLocalGameSnapshot('gid_0')?.sgf).toBe(snap.sgf);
    }

    // 兼容合法 SGF：空根、注释内括号与转义、多分支及真实 FoxWQ / Yike 夹具
    expect(isPlausibleSgf('(;)')).toBe(true);
    expect(isPlausibleSgf('\uFEFF(;C[hi ) \\] ( there\\\\];B[dd])')).toBe(true);
    expect(isPlausibleSgf('(;B[dd](;W[pp])(;W[dp]))')).toBe(true);
    expect(isPlausibleSgf(readFileSync('test/fixtures/foxwq-293.sgf', 'utf8'))).toBe(true);
    expect(isPlausibleSgf(readFileSync('test/fixtures/yike-259.sgf', 'utf8'))).toBe(true);
  });

  it('collectLocalGameRecords / applySyncedGamesSnapshot / clearLocalGameStorage 保持协议纯净与墓碑清理', () => {
    upsertRecentGame(makeEntry('g_local', { updatedAt: 1000 }));
    saveLocalGameSnapshot('g_local', {
      sgf: '(;GM[1]FF[4]SZ[19];B[pd])',
      playerColor: 'black',
      opponentMode: 'ai',
      studyMode: false,
      cursorDepth: 1,
      updatedAt: 1100,
    });
    saveLocalGameSnapshot('g_stale_orphan', {
      sgf: '(;GM[1]FF[4]SZ[19])',
      playerColor: 'black',
      studyMode: false,
      updatedAt: 100,
    });

    const collected = collectLocalGameRecords();
    expect(collected).toHaveLength(1);
    expect(collected[0]?.updatedAt).toBe(1100);
    expect('v' in (collected[0]?.snapshot ?? {})).toBe(false);

    const applied = applySyncedGamesSnapshot({
      games: [
        {
          gameId: 'g_cloud',
          entry: makeEntry('g_cloud', { updatedAt: 2000 }),
          snapshot: {
            sgf: '(;GM[1]FF[4]SZ[19];B[dd])',
            playerColor: 'black',
            opponentMode: 'human',
            studyMode: false,
            updatedAt: 2000,
          },
          updatedAt: 2000,
        },
        {
          gameId: 'g_deleted',
          entry: makeEntry('g_deleted', { updatedAt: 1500 }),
          snapshot: {
            sgf: '(;GM[1]FF[4]SZ[19];B[pp])',
            playerColor: 'black',
            studyMode: false,
            updatedAt: 1500,
          },
          updatedAt: 1500,
        },
      ],
      deletedGameIds: [{ gameId: 'g_deleted', deletedAt: 2500 }],
    });

    expect(applied.ok).toBe(true);
    expect(applied.failedSnapshotIds).toEqual([]);
    expect(applied.recentGames.map((g) => g.gameId)).toEqual(['g_cloud']);
    expect(backing.has(getGameSnapshotStorageKey('g_cloud'))).toBe(true);
    expect(backing.has(getGameSnapshotStorageKey('g_deleted'))).toBe(false);
    // 自动同步不无差别删除本地未上传/未在云端列表的快照
    expect(backing.has(getGameSnapshotStorageKey('g_local'))).toBe(true);
    expect(backing.has(getGameSnapshotStorageKey('g_stale_orphan'))).toBe(true);

    // 显式调用独立 pruneOrphanGameSnapshots API 才清理孤儿（g_local + g_stale_orphan + g_orphan_extra）
    saveLocalGameSnapshot('g_orphan_extra', {
      sgf: '(;GM[1]FF[4]SZ[19])',
      playerColor: 'black',
      studyMode: false,
      updatedAt: 100,
    });
    expect(pruneOrphanGameSnapshots()).toBe(3);

    // clearLocalGameStorage 清空所有棋谱键及元数据
    saveLocalGameSnapshot('g_orphan_clear', {
      sgf: '(;GM[1]FF[4]SZ[19])',
      playerColor: 'black',
      studyMode: false,
      updatedAt: 100,
    });
    clearLocalGameStorage();
    expect(backing.size).toBe(0);
  });

  it('订阅机制覆盖跨标签页与同标签页写入、clear 去重与退订', () => {
    const repoEvents: GameRepositoryChangeEvent[] = [];
    const recentUpdates: number[] = [];
    const profileUpdates: number[] = [];

    const unsubRepo = subscribeGameRepository((ev) => repoEvents.push(ev), { includeLocal: true });
    const unsubRecent = subscribeRecentGames((games) => recentUpdates.push(games.length), {
      includeLocal: true,
    });
    const unsubProfile = subscribeLocalPlayerProfile((p) => profileUpdates.push(p.currentKyu), 15, {
      includeLocal: true,
    });

    saveLastGameId('g_sub_1');
    saveLocalGameSnapshot('g_sub_1', {
      sgf: '(;GM[1]FF[4]SZ[19];B[pd])',
      playerColor: 'black',
      studyMode: false,
      updatedAt: 1000,
    });
    upsertRecentGame(makeEntry('g_sub_1', { updatedAt: 1000 }));
    saveLocalPlayerProfile({
      currentKyu: 7,
      wins: 1,
      losses: 0,
      streak: 1,
      bestKyu: 7,
      mistakeTagCounts: {},
    });

    // 跨标签页 clear 事件只派发一次
    backing.clear();
    emitStorage({ key: null, newValue: null });

    unsubRepo();
    unsubRecent();
    unsubProfile();

    // 退订后不再回调
    saveLastGameId('g_sub_2');

    expect(repoEvents.some((e) => e.kind === 'last_game_id' && e.source === 'local')).toBe(true);
    expect(repoEvents.some((e) => e.kind === 'snapshot' && e.gameId === 'g_sub_1')).toBe(true);
    expect(repoEvents.some((e) => e.kind === 'recent_games')).toBe(true);
    expect(repoEvents.some((e) => e.kind === 'profile')).toBe(true);
    expect(repoEvents.filter((e) => e.kind === 'clear')).toHaveLength(1);
    expect(repoEvents.some((e) => e.key === STORAGE_KEYS.lastGameId && e.source === 'storage')).toBe(
      false,
    );
    expect(recentUpdates).toContain(1);
    expect(recentUpdates.at(-1)).toBe(0);
    expect(profileUpdates).toEqual([7, 15]);
  });
});
