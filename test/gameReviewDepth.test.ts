import { describe, expect, it } from 'vitest';
import {
  AREA,
  BLACK,
  Board19,
  coordToPt,
  pt,
  toFlatIndex,
  WHITE,
} from '../src/core/board19';
import {
  buildGameReviewOverview19,
  buildMoveFactSheet19,
  type PositionAnalysis19,
} from '../src/core/explain19';
import { buildLocalFallbackCoachReply } from '../worker/localCoachFallback';
import { isMoveFreshForTableWhisper } from '../src/components/GameTableView';

function makeEmptyAnalysis(args: {
  toPlay: typeof BLACK | typeof WHITE;
  blackWinrate: number;
  blackScoreLead: number;
  topMove: number;
  topPv?: number[];
  blackOwnership?: Float32Array;
}): PositionAnalysis19 {
  const ownership = args.blackOwnership ?? new Float32Array(AREA);
  const policy = new Float32Array(AREA + 1);
  if (args.topMove >= 0) policy[toFlatIndex(args.topMove)] = 0.45;
  const sideWr = args.toPlay === BLACK ? args.blackWinrate : 1 - args.blackWinrate;
  return {
    toPlay: args.toPlay,
    visits: 32,
    blackWinrate: args.blackWinrate,
    blackScoreLead: args.blackScoreLead,
    blackOwnership: ownership,
    moves: [
      {
        move: args.topMove,
        visits: 20,
        winrate: sideWr,
        blackWinrate: args.blackWinrate,
        blackScoreLead: args.blackScoreLead,
        prior: 0.45,
        pv: args.topPv ?? [],
      },
    ],
    policy,
  };
}

describe('深度复盘病因提取、全局三阶段走势与本地复盘报告', () => {
  it('表面打吃却漏补导致己方棋块被杀时，rootCauseZh 与 bestMoveNotesZh 准确揭示真实因果', () => {
    const before = new Board19();
    // 黑棋在 L2/L3 留有一块待补棋子，白棋在 M2 留有一颗子
    before.toPlay = BLACK;
    before.play(coordToPt('L3')!);
    before.toPlay = BLACK;
    before.play(coordToPt('K2')!);
    before.toPlay = WHITE;
    before.play(coordToPt('M2')!);
    before.toPlay = WHITE;
    before.play(coordToPt('L1')!);
    before.toPlay = BLACK;

    // 实战黑棋走 L2 试图紧气打吃 M2，却忽略了 N3 关键补防
    const played = coordToPt('L2')!;
    const best = coordToPt('N3')!;
    const after = before.clone();
    after.play(played);

    // 模拟落子前 L3/K2 黑棋稳健 (+0.75)，落子后被白棋反杀变成 (-0.85)
    const ownBefore = new Float32Array(AREA);
    ownBefore[toFlatIndex(coordToPt('L3')!)] = 0.75;
    ownBefore[toFlatIndex(coordToPt('K2')!)] = 0.75;

    const ownAfter = new Float32Array(AREA);
    ownAfter[toFlatIndex(coordToPt('L3')!)] = -0.85;
    ownAfter[toFlatIndex(coordToPt('K2')!)] = -0.85;
    ownAfter[toFlatIndex(played)] = -0.8;

    const fact = buildMoveFactSheet19({
      moveNum: 203,
      beforeNodeId: 'n_202',
      beforeBoard: before,
      afterBoard: after,
      move: played,
      kyu: 0,
      reads: {
        before: makeEmptyAnalysis({
          toPlay: BLACK,
          blackWinrate: 0.68,
          blackScoreLead: 5.5,
          topMove: best,
          topPv: [coordToPt('O2')!, coordToPt('P3')!],
          blackOwnership: ownBefore,
        }),
        after: makeEmptyAnalysis({
          toPlay: WHITE,
          blackWinrate: 0.08,
          blackScoreLead: -26.1,
          topMove: best,
          topPv: [coordToPt('N2')!, coordToPt('O3')!],
          blackOwnership: ownAfter,
        }),
      },
    });

    expect(fact.grade).toBe('blunder');
    expect(fact.tacticalTags).toContain('loses_stones');
    expect(fact.rootCauseZh).toBeDefined();
    expect(fact.rootCauseZh).toContain('陷入被杀危险');
    expect(fact.rootCauseZh).not.toMatch(/征子成立/);
    expect(fact.bestMoveNotesZh && fact.bestMoveNotesZh.length > 0).toBe(true);
    expect(fact.bestMoveNotesZh?.join('')).toContain('双方必争');
  });

  it('短促的一路/二路吃子不误报“征子成立”，并能准确区分局部与跨区正解', () => {
    const before = new Board19();
    // 构造底线仅需一步紧气即可吃住的一颗白子
    before.toPlay = WHITE;
    before.play(pt(0, 18)); // A1
    before.toPlay = BLACK;
    before.play(pt(0, 17)); // A2
    before.toPlay = BLACK;

    // 黑棋走 B1 打吃并吃住 A1（提子）
    const played = coordToPt('B1')!;
    const best = coordToPt('Q16')!;
    const after = before.clone();
    after.play(played);

    const fact = buildMoveFactSheet19({
      moveNum: 25,
      beforeNodeId: 'n_24',
      beforeBoard: before,
      afterBoard: after,
      move: played,
      kyu: 5,
      reads: {
        before: makeEmptyAnalysis({
          toPlay: BLACK,
          blackWinrate: 0.55,
          blackScoreLead: 2.0,
          topMove: best,
          topPv: [coordToPt('D4')!, coordToPt('R14')!],
        }),
        after: makeEmptyAnalysis({
          toPlay: WHITE,
          blackWinrate: 0.36,
          blackScoreLead: -5.2,
          topMove: best,
          topPv: [coordToPt('R14')!],
        }),
      },
    });

    expect(fact.tacticalTags).not.toContain('ladder_works');
    expect(fact.rootCauseZh).toContain('Q16');
    expect(fact.bestMoveNotesZh?.join('')).toContain('Q16');
  });

  it('buildGameReviewOverview19 正确划分布局/中盘/官子并汇总失误分布与本地三段式深度报告', () => {
    const before = new Board19();
    before.toPlay = BLACK;
    const played = coordToPt('F2')!;
    const best = coordToPt('F6')!;
    const after = before.clone();
    after.play(played);

    const sampleFact = buildMoveFactSheet19({
      moveNum: 59,
      beforeNodeId: 'n_58',
      beforeBoard: before,
      afterBoard: after,
      move: played,
      kyu: 0,
      reads: {
        before: makeEmptyAnalysis({
          toPlay: BLACK,
          blackWinrate: 0.62,
          blackScoreLead: 3.5,
          topMove: best,
          topPv: [coordToPt('G5')!, coordToPt('E6')!],
        }),
        after: makeEmptyAnalysis({
          toPlay: WHITE,
          blackWinrate: 0.31,
          blackScoreLead: -7.4,
          topMove: best,
          topPv: [coordToPt('E5')!, coordToPt('G6')!],
        }),
      },
    });

    const keyMoments = [
      {
        nodeId: 'n_59',
        moveNum: 59,
        playedCoord: sampleFact.playedCoord,
        bestCoord: sampleFact.bestCoord,
        ptLoss: sampleFact.ptLoss,
        isTurningPoint: true,
        factSheet: sampleFact,
      },
    ];

    const overview = buildGameReviewOverview19({
      curve: [
        { moveNum: 0, blackWinratePct: 50, blackScoreLead: 0 },
        { moveNum: 50, blackWinratePct: 60, blackScoreLead: 3.2 },
        { moveNum: 59, blackWinratePct: 31, blackScoreLead: -7.4 },
        { moveNum: 160, blackWinratePct: 24, blackScoreLead: -10.5 },
        { moveNum: 210, blackWinratePct: 12, blackScoreLead: -18.2 },
      ],
      cruxCandidates: [
        { moveNum: 20, mover: BLACK, estimatedPtLoss: 2.5, wrLoss: 0.06 },
        { moveNum: 59, mover: BLACK, estimatedPtLoss: 10.9, wrLoss: 0.31 },
        { moveNum: 182, mover: WHITE, estimatedPtLoss: 4.4, wrLoss: 0.13 },
      ],
      keyMoments,
      totalMoves: 210,
      komi: 7.5,
      blackName: '黑方测试',
      whiteName: '白方测试',
      resultText: 'W+18.2',
      reviewTarget: 'both',
    });

    expect(overview.stages.map((s) => s.labelZh)).toEqual(['布局', '中盘', '官子与收束']);
    expect(overview.blackMistakeStats).toEqual({ inaccuracies: 1, mistakes: 0, blunders: 1 });
    expect(overview.whiteMistakeStats).toEqual({ inaccuracies: 0, mistakes: 1, blunders: 0 });
    expect(overview.headlineZh).toContain('第 59 手');
    expect(overview.stages[1]?.narrativeZh).toContain('白方强力反攻');

    const reply = buildLocalFallbackCoachReply({
      type: 'ask_coach',
      requestId: 'req_test_summary',
      mode: 'game_summary',
      nodeId: 'n_59',
      moveNum: 59,
      keyMoments,
      gameOverview: overview,
    });

    expect(reply.text).toContain('【全局形势脉络】');
    expect(reply.text).toContain('【关键转折深度拆解】');
    expect(reply.text).toContain('【棋风诊断与下局锦囊】');
    expect(reply.text).toContain('病因：');
    expect(reply.text).toContain('对手惩罚：');
    expect(reply.text).toContain('正解：');
    expect(reply.text).toContain('F6 → G5 → E6');
    expect(reply.demo?.highlights?.[0]?.coord).toBe('F6');
  });

  it('isMoveFreshForTableWhisper 严格过滤过期手数，避免第 101 手提醒在第 123 手反复残留', () => {
    // 人机对弈：第 101 手仅在 currentDepth 为 101（刚落子）或 102（AI 刚应手）时有效
    expect(
      isMoveFreshForTableWhisper({
        moveNum: 101,
        currentDepth: 101,
        studyMode: false,
        isHumanVsHuman: false,
      }),
    ).toBe(true);
    expect(
      isMoveFreshForTableWhisper({
        moveNum: 101,
        currentDepth: 102,
        studyMode: false,
        isHumanVsHuman: false,
      }),
    ).toBe(true);
    expect(
      isMoveFreshForTableWhisper({
        moveNum: 101,
        currentDepth: 103,
        studyMode: false,
        isHumanVsHuman: false,
      }),
    ).toBe(false);
    expect(
      isMoveFreshForTableWhisper({
        moveNum: 101,
        currentDepth: 123,
        studyMode: false,
        isHumanVsHuman: false,
      }),
    ).toBe(false);

    // 复盘模式与双人对弈：仅当手数严格匹配当前手数时有效
    expect(
      isMoveFreshForTableWhisper({
        moveNum: 101,
        currentDepth: 101,
        studyMode: true,
        isHumanVsHuman: false,
      }),
    ).toBe(true);
    expect(
      isMoveFreshForTableWhisper({
        moveNum: 101,
        currentDepth: 102,
        studyMode: true,
        isHumanVsHuman: false,
      }),
    ).toBe(false);
    expect(
      isMoveFreshForTableWhisper({
        moveNum: 101,
        currentDepth: 102,
        studyMode: false,
        isHumanVsHuman: true,
      }),
    ).toBe(false);
    expect(
      isMoveFreshForTableWhisper({
        moveNum: 0,
        currentDepth: 0,
        studyMode: false,
        isHumanVsHuman: false,
      }),
    ).toBe(false);
  });
});
