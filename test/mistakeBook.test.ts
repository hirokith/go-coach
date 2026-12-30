import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MoveFactSheet } from '../shared/types';
import { BLACK, WHITE } from '../src/core/board19';
import { SAI_CHARACTER } from '../src/core/characters';
import {
  buildMistakeId,
  computeMistakePriority,
  loadMistakeBook,
  MAX_MISTAKE_ITEMS,
  MAX_MISTAKES_PER_GAME,
  type MistakeDrillItem,
  purgeLegacyLowValueMistakes,
  recordMistakeFromFact,
  shouldRecordMistake,
  sortMistakesByPriority,
} from '../src/core/mistakeBook';
import { shouldRecordEvaluatedNodeMistake } from '../src/hooks/useCoachActions';

function makeFact(overrides: Partial<MoveFactSheet> = {}): MoveFactSheet {
  return {
    moveNum: 88,
    mover: 'black',
    playerRankLabel: '7级',
    coachTier: 'improving',
    phase: 'middlegame',
    playedCoord: 'Q5',
    bestCoord: 'R6',
    grade: 'mistake',
    gradeLabelZh: '失误',
    ptLoss: 6.2,
    wrLossPct: 16,
    blackWinrateAfter: 36,
    blackScoreLeadAfter: -4.5,
    playedPv: ['R6', 'S5'],
    bestPv: ['R6', 'Q6'],
    tacticalTags: ['cut'],
    tacticalNotesZh: ['中盘冲断要点'],
    ...overrides,
  };
}

function makeItem(overrides: Partial<MistakeDrillItem> = {}): MistakeDrillItem {
  const gameId = overrides.gameId ?? 'g_1';
  const moveNum = overrides.moveNum ?? 80;
  return {
    id: overrides.id ?? buildMistakeId(gameId, moveNum),
    gameId,
    gameTitle: '人机对弈 (7级)',
    moveNum,
    mover: 'black',
    playerRankLabel: '7级',
    grade: 'mistake',
    gradeLabelZh: '失误',
    ptLoss: 6.5,
    wrLossPct: 15,
    phase: 'middlegame',
    playedCoord: 'Q5',
    bestCoord: 'R6',
    bestPv: ['R6'],
    playedPv: ['Q5'],
    tacticalTags: [],
    noteZh: '实战亏损',
    solvedCount: 0,
    createdAt: 1_000_000,
    updatedAt: 1_000_000,
    ...overrides,
  };
}

function installMemoryStorage() {
  const store = new Map<string, string>();
  const localStorageMock = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
  };
  Object.defineProperty(globalThis, 'window', {
    value: { localStorage: localStorageMock },
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'localStorage', {
    value: localStorageMock,
    configurable: true,
    writable: true,
  });
  return store;
}

describe('错题本精选收录与垃圾时间过滤', () => {
  it('过滤缓手与 <4.0 目小错，保留常规 ≥4.0 目失误以及细棋胜负手', () => {
    expect(shouldRecordMistake(makeFact({ grade: 'inaccuracy', ptLoss: 3.2, wrLossPct: 4 }))).toBe(
      false,
    );
    expect(shouldRecordMistake(makeFact({ grade: 'mistake', ptLoss: 3.2, wrLossPct: 8 }))).toBe(
      false,
    );
    expect(shouldRecordMistake(makeFact({ grade: 'mistake', ptLoss: 4.0, wrLossPct: 8 }))).toBe(
      true,
    );
    // 细棋胜负手：虽只亏 2.8 目，但胜率暴跌 18%
    expect(
      shouldRecordMistake(
        makeFact({ grade: 'mistake', ptLoss: 2.8, wrLossPct: 18, blackWinrateAfter: 35 }),
      ),
    ).toBe(true);
  });

  it('排除大局已定的垃圾时间，但保留领先 98% 突然送死大龙的翻盘级大勺子', () => {
    // 胜率 99.8% 领先时的 5 目随手（胜率几乎没动）
    expect(
      shouldRecordMistake(
        makeFact({
          mover: 'black',
          ptLoss: 5.5,
          wrLossPct: 0.4,
          blackWinrateAfter: 99.4,
        }),
      ),
    ).toBe(false);

    // 落后胜率 0.8% 时的无意义挣扎
    expect(
      shouldRecordMistake(
        makeFact({
          mover: 'white',
          ptLoss: 6.0,
          wrLossPct: 0.2,
          blackWinrateAfter: 99.5,
        }),
      ),
    ).toBe(false);

    // 落子前胜率 98%，但一手恶手直接跌到 42%（wrLossPct = 56%）→ 必须收录
    expect(
      shouldRecordMistake(
        makeFact({
          mover: 'black',
          grade: 'blunder',
          ptLoss: 24.0,
          wrLossPct: 56,
          blackWinrateAfter: 42,
        }),
      ),
    ).toBe(true);
  });

  it('排除 200 手后深官子轻微波动，保留真正影响胜负的大官子勺子', () => {
    // 截图同款场景：第 237 手失 3.2~5.0 目且胜率未剧烈波动
    expect(
      shouldRecordMistake(
        makeFact({
          moveNum: 237,
          phase: 'endgame',
          ptLoss: 4.5,
          wrLossPct: 5,
          blackWinrateAfter: 65,
        }),
      ),
    ).toBe(false);

    // 215 手官子亏 7.5 目大勺子 → 收录
    expect(
      shouldRecordMistake(
        makeFact({
          moveNum: 215,
          phase: 'endgame',
          ptLoss: 7.5,
          wrLossPct: 6,
          blackWinrateAfter: 55,
        }),
      ),
    ).toBe(true);
  });
});

describe('错题本局部合并、单局上限、重要度排序与存量净化', () => {
  const originalWindow = globalThis.window;
  const originalStorage = globalThis.localStorage;

  beforeEach(() => {
    installMemoryStorage();
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'window', {
      value: originalWindow,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'localStorage', {
      value: originalStorage,
      configurable: true,
      writable: true,
    });
  });

  it('同局相邻 ≤4 手的连续未破失误合并为重要度更高的那一手', () => {
    const now = 10_000_000;
    recordMistakeFromFact({
      gameId: 'g_cluster',
      gameTitle: '人机对弈 (7级)',
      fact: makeFact({ moveNum: 85, ptLoss: 5.0, wrLossPct: 10 }),
      nowMs: now,
    });

    // 第 87 手只亏 4.2 目（不如 85 手严重）→ 忽略
    const weaker = recordMistakeFromFact({
      gameId: 'g_cluster',
      gameTitle: '人机对弈 (7级)',
      fact: makeFact({ moveNum: 87, ptLoss: 4.2, wrLossPct: 8 }),
      nowMs: now + 1000,
    });
    expect(weaker).toBeNull();

    // 第 89 手大恶手亏 14 目（距 85 手正好 4 手）→ 替换掉 85 手
    const stronger = recordMistakeFromFact({
      gameId: 'g_cluster',
      gameTitle: '人机对弈 (7级)',
      fact: makeFact({ moveNum: 89, grade: 'blunder', ptLoss: 14.0, wrLossPct: 28 }),
      nowMs: now + 2000,
    });
    expect(stronger).not.toBeNull();
    expect(stronger!.map((x) => x.moveNum)).toEqual([89]);
  });

  it('单局最多保留 6 道最重要错题，且满 120 题时优先保留高重要度待破题', () => {
    const now = 20_000_000;
    const losses = [4.5, 11.0, 6.0, 15.5, 5.2, 9.0, 13.0, 4.1];
    losses.forEach((loss, idx) => {
      recordMistakeFromFact({
        gameId: 'g_cap',
        gameTitle: '人机对弈 (7级)',
        fact: makeFact({
          moveNum: 20 + idx * 12,
          ptLoss: loss,
          wrLossPct: Math.min(35, loss * 2),
        }),
        nowMs: now + idx * 1000,
      });
    });

    const saved = loadMistakeBook();
    expect(saved.length).toBe(MAX_MISTAKES_PER_GAME);
    expect(saved.map((x) => x.ptLoss).sort((a, b) => b - a)).toEqual([15.5, 13.0, 11.0, 9.0, 6.0, 5.2]);

    // 填满 120 道已悟旧题后再写入一道新待破题，待破题不应被挤掉
    const seededSolved: MistakeDrillItem[] = Array.from({ length: MAX_MISTAKE_ITEMS }, (_, i) =>
      makeItem({
        gameId: `g_old_${i}`,
        moveNum: 50,
        ptLoss: 6,
        solvedCount: 1,
        updatedAt: now + 100_000 + i,
      }),
    );
    localStorage.setItem('go-coach:mistake-book-v1', JSON.stringify(seededSolved));
    localStorage.setItem('go-coach:mistake-book-purged-v2', '1');

    const afterInsert = recordMistakeFromFact({
      gameId: 'g_fresh',
      gameTitle: '人机对弈 (7级)',
      fact: makeFact({ moveNum: 77, ptLoss: 12.0, wrLossPct: 24 }),
      nowMs: now,
    });
    expect(afterInsert).not.toBeNull();
    expect(afterInsert!.length).toBe(MAX_MISTAKE_ITEMS);
    expect(afterInsert!.some((x) => x.id === 'g_fresh:77')).toBe(true);
  });

  it('按教学重要度排序：待破优先、中盘大错压过昨日小官子、已悟排后', () => {
    const now = 30_000_000_000;
    const recentSmallEndgame = makeItem({
      id: 'g_1:185',
      gameId: 'g_1',
      moveNum: 185,
      phase: 'endgame',
      ptLoss: 4.2,
      wrLossPct: 5,
      tacticalTags: [],
      updatedAt: now - 1000,
    });
    const olderBigMiddlegame = makeItem({
      id: 'g_2:88',
      gameId: 'g_2',
      moveNum: 88,
      phase: 'middlegame',
      ptLoss: 14.5,
      wrLossPct: 26,
      tacticalTags: ['loses_stones'],
      updatedAt: now - 14 * 24 * 60 * 60 * 1000,
    });
    const solvedHuge = makeItem({
      id: 'g_3:95',
      gameId: 'g_3',
      moveNum: 95,
      ptLoss: 25,
      solvedCount: 2,
      updatedAt: now,
    });

    expect(computeMistakePriority(olderBigMiddlegame, now)).toBeGreaterThan(
      computeMistakePriority(recentSmallEndgame, now),
    );
    const ordered = sortMistakesByPriority([recentSmallEndgame, solvedHuge, olderBigMiddlegame], now);
    expect(ordered.map((x) => x.id)).toEqual(['g_2:88', 'g_1:185', 'g_3:95']);
  });

  it('存量旧数据首次加载自动净化：清理待破水题与 237 手收官缓手，完整保留已悟记录', () => {
    const now = 40_000_000;
    const legacy: MistakeDrillItem[] = [
      // 截图同款：第 237 手失 3.2 目缓手（应清除）
      makeItem({
        gameId: 'g_legacy',
        moveNum: 237,
        grade: 'inaccuracy',
        gradeLabelZh: '缓手',
        ptLoss: 3.2,
        wrLossPct: undefined,
        phase: undefined,
        solvedCount: 0,
        updatedAt: now,
      }),
      // 同局相邻 85/87 两手待破（应合并保留 87）
      makeItem({
        gameId: 'g_legacy',
        moveNum: 85,
        grade: 'mistake',
        ptLoss: 5.5,
        wrLossPct: undefined,
        solvedCount: 0,
        updatedAt: now - 1000,
      }),
      makeItem({
        gameId: 'g_legacy',
        moveNum: 87,
        grade: 'blunder',
        ptLoss: 13.0,
        wrLossPct: undefined,
        solvedCount: 0,
        updatedAt: now - 500,
      }),
      // 已悟记录（哪怕原本只有 2.4 目，也不丢用户的掌握战绩）
      makeItem({
        gameId: 'g_done',
        moveNum: 42,
        grade: 'inaccuracy',
        ptLoss: 2.4,
        solvedCount: 1,
        updatedAt: now - 2000,
      }),
    ];

    const purgedPure = purgeLegacyLowValueMistakes(legacy, now);
    expect(purgedPure.map((x) => x.id)).toEqual(['g_legacy:87', 'g_done:42']);

    // 验证 loadMistakeBook 首次启动自动执行并落盘标记
    localStorage.setItem('go-coach:mistake-book-v1', JSON.stringify(legacy));
    const loaded = loadMistakeBook();
    expect(loaded.map((x) => x.id)).toEqual(['g_legacy:87', 'g_done:42']);
    expect(localStorage.getItem('go-coach:mistake-book-purged-v2')).toBe('1');

    // 验证畸形旧持久化记录不会导致排序或首页渲染崩溃（缺 ptLoss 或无效 mover 均丢弃）
    localStorage.setItem(
      'go-coach:mistake-book-v1',
      JSON.stringify([
        { id: 'bad:1', gameId: 'bad', moveNum: 10, mover: 'black', bestCoord: 'D4' }, // 缺 ptLoss
        { id: 'bad:2', gameId: 'bad', moveNum: 12, bestCoord: 'D4', ptLoss: 5.0 }, // 缺 mover
        { id: 'partial:2', gameId: 'partial', moveNum: 55, mover: 'white', bestCoord: 'Q16', ptLoss: 6.5 }, // 缺 tacticalTags
      ]),
    );
    const normalized = loadMistakeBook();
    expect(normalized.map((x) => x.id)).toEqual(['partial:2']);
    expect(normalized[0]?.tacticalTags).toEqual([]);
    expect(() => sortMistakesByPriority(normalized, now)).not.toThrow();
  });
});

describe('评估节点错题写入归属控制', () => {
  it('人机对弈（含切到复盘/全谱扫描）只收玩家执子方，绝不收 AI 的错手；复盘翻步预览跳过收录', () => {
    // 复盘自动翻步预览：明确跳过
    expect(
      shouldRecordEvaluatedNodeMistake({
        opponentMode: 'ai',
        studyMode: true,
        nodeColor: BLACK,
        playerColor: 'black',
        recordMistake: false,
      }),
    ).toBe(false);

    // 复盘本机人机对局（玩家执黑，白方为 AI）→ 只收黑棋，不收白棋
    expect(
      shouldRecordEvaluatedNodeMistake({
        opponentMode: 'ai',
        studyMode: true,
        nodeColor: WHITE,
        playerColor: 'black',
        sgfInfo: {},
      }),
    ).toBe(false);
    expect(
      shouldRecordEvaluatedNodeMistake({
        opponentMode: 'ai',
        studyMode: true,
        nodeColor: BLACK,
        playerColor: 'black',
        sgfInfo: {},
      }),
    ).toBe(true);

    // 历史导出的本机人机 SGF（明确标出白方是藤原佐为）即使当前 playerColor 切成了白，也只收黑方
    expect(
      shouldRecordEvaluatedNodeMistake({
        opponentMode: 'ai',
        studyMode: true,
        nodeColor: WHITE,
        playerColor: 'white',
        sgfInfo: { PB: '近藤光', PW: SAI_CHARACTER.nameZh },
      }),
    ).toBe(false);

    // 外部导入棋谱全谱扫描（带外部棋手名）允许收录
    expect(
      shouldRecordEvaluatedNodeMistake({
        opponentMode: 'ai',
        studyMode: true,
        nodeColor: WHITE,
        playerColor: 'black',
        sgfInfo: { PB: '柯洁', PW: '申真谞', GN: '三星杯决赛' },
      }),
    ).toBe(true);

    // 双人对弈不收录
    expect(
      shouldRecordEvaluatedNodeMistake({
        opponentMode: 'human',
        studyMode: false,
        nodeColor: BLACK,
        playerColor: 'black',
      }),
    ).toBe(false);
  });
});
