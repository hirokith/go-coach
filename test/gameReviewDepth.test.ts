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
  buildOwnershipLedger19,
  type PositionAnalysis19,
} from '../src/core/explain19';
import { buildLocalFallbackCoachReply } from '../worker/localCoachFallback';
import {
  isMoveFreshForTableWhisper,
  resolveFactWhisperCoord,
  shouldAutoFlashWhisperSpotlight,
} from '../src/components/GameTableView';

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

  it('resolveFactWhisperCoord 语义收口：best/good 肯定简评不从文案抠坐标，错手简评仍保留定位', () => {
    // 复现真实截图：第 91 手最佳选点提到旧白子 M9，不得把 M9 当作全盘十字准星坐标
    expect(
      resolveFactWhisperCoord({
        grade: 'best',
        text: '第91手 最佳选点：打吃对方 M9 的 1 子（剩 1 口气）',
        bestCoord: 'L9',
        playedCoord: 'L9',
      }),
    ).toBeNull();
    expect(
      resolveFactWhisperCoord({
        grade: 'good',
        text: '第91手 稳健：护住 L10 断点',
        bestCoord: 'M10',
        playedCoord: 'L9',
      }),
    ).toBeNull();

    // 缓手 / 问题手 / 恶手仍优先提取文案中的急所坐标，无坐标时回退到推荐最佳点
    expect(
      resolveFactWhisperCoord({
        grade: 'mistake',
        text: '第79手 问题手：对手可紧接着在 S7 打吃己方 S6 的 1 子',
        bestCoord: 'L12',
        playedCoord: 'N6',
      }),
    ).toBe('S7');
    expect(
      resolveFactWhisperCoord({
        grade: 'inaccuracy',
        text: '第50手 缓手：局部方向偏慢，大场价值更高',
        bestCoord: 'Q16',
        playedCoord: 'D4',
      }),
    ).toBe('Q16');
    expect(
      resolveFactWhisperCoord({
        grade: 'blunder',
        text: '第50手 恶手：落子偏缓',
        bestCoord: 'PASS',
        playedCoord: 'D4',
      }),
    ).toBeNull();
  });

  it('shouldAutoFlashWhisperSpotlight 时机收口：AI 落子后上一手简评绝不抢焦点，仅复盘或当前手主动问答自动闪烁', () => {
    // 实战对弈：AI 已落第 92 手，第 91 手的上一手简评与旧问答均不得自动弹聚光灯
    expect(
      shouldAutoFlashWhisperSpotlight({
        source: 'fact',
        coord: 'L9',
        moveNum: 91,
        currentDepth: 92,
        studyMode: false,
      }),
    ).toBe(false);
    expect(
      shouldAutoFlashWhisperSpotlight({
        source: 'message',
        coord: 'L9',
        moveNum: 91,
        currentDepth: 92,
        studyMode: false,
      }),
    ).toBe(false);
    // 实战对弈中的自动单手简评（即使手数相等）也不主动弹全盘十字线打扰落子
    expect(
      shouldAutoFlashWhisperSpotlight({
        source: 'fact',
        coord: 'Q16',
        moveNum: 92,
        currentDepth: 92,
        studyMode: false,
      }),
    ).toBe(false);

    // 实战对弈中刚主动问完佐为的当前手回复，平板仍可自动定位
    expect(
      shouldAutoFlashWhisperSpotlight({
        source: 'message',
        coord: 'Q16',
        moveNum: 92,
        currentDepth: 92,
        studyMode: false,
      }),
    ).toBe(true);

    // 复盘模式下当前手错手简评与当前手问答均保留自动定位，跨手即停
    expect(
      shouldAutoFlashWhisperSpotlight({
        source: 'fact',
        coord: 'L12',
        moveNum: 79,
        currentDepth: 79,
        studyMode: true,
      }),
    ).toBe(true);
    expect(
      shouldAutoFlashWhisperSpotlight({
        source: 'fact',
        coord: 'L12',
        moveNum: 79,
        currentDepth: 80,
        studyMode: true,
      }),
    ).toBe(false);
    expect(
      shouldAutoFlashWhisperSpotlight({
        source: 'fact',
        coord: null,
        moveNum: 79,
        currentDepth: 79,
        studyMode: true,
      }),
    ).toBe(false);
  });
});

describe('双分支反事实归属权账本 (buildOwnershipLedger19)', () => {
  it('严格遵循中国规则数子公式：9 子由活变死直接算得约 16.2 目且残差守恒', () => {
    const before = new Board19();
    // 在下边摆出一块 9 子连通黑棋（M3/N3/O3/M4/N4/O4/M5/N5/O5）
    const nineCoords = ['M3', 'N3', 'O3', 'M4', 'N4', 'O4', 'M5', 'N5', 'O5'];
    for (const c of nineCoords) {
      before.toPlay = BLACK;
      before.play(coordToPt(c)!);
    }
    // 旁边摆一块 4 子连通白棋（P2/Q2/P3/Q3）
    const whiteFourCoords = ['P2', 'Q2', 'P3', 'Q3'];
    for (const c of whiteFourCoords) {
      before.toPlay = WHITE;
      before.play(coordToPt(c)!);
    }
    before.toPlay = BLACK;

    const played = coordToPt('L2')!;
    const best = coordToPt('N2')!;
    const after = before.clone();
    after.play(played);

    const ownBest = new Float32Array(AREA);
    const ownPlayed = new Float32Array(AREA);

    // 9 颗黑子：正解存活 +0.82（存活率 91%），实战死亡 -0.88（存活率 6%） -> Δ = 1.7 * 9 = 15.3 目
    for (const c of nineCoords) {
      const idx = toFlatIndex(coordToPt(c)!);
      ownBest[idx] = 0.82;
      ownPlayed[idx] = -0.88;
    }
    // 4 颗白子：正解被杀 +0.76（白存活率 12%），实战做活 -0.76（白存活率 88%） -> Δ = 1.52 * 4 = 6.08 目
    for (const c of whiteFourCoords) {
      const idx = toFlatIndex(coordToPt(c)!);
      ownBest[idx] = 0.76;
      ownPlayed[idx] = -0.76;
    }
    // 再给 3 个零散点加 0.1 的微小噪声，检验 residualPts 守恒
    ownBest[toFlatIndex(coordToPt('D16')!)] = 0.1;
    ownBest[toFlatIndex(coordToPt('D15')!)] = 0.1;
    ownBest[toFlatIndex(coordToPt('Q16')!)] = 0.1;

    const playedAfter = makeEmptyAnalysis({
      toPlay: WHITE,
      blackWinrate: 0.09,
      blackScoreLead: -16.2,
      topMove: best,
      topPv: [coordToPt('O2')!],
      blackOwnership: ownPlayed,
    });
    const bestAfter = makeEmptyAnalysis({
      toPlay: WHITE,
      blackWinrate: 0.72,
      blackScoreLead: 5.8,
      topMove: coordToPt('O2')!,
      topPv: [],
      blackOwnership: ownBest,
    });

    const ledger = buildOwnershipLedger19({
      beforeBoard: before,
      playedMove: played,
      bestMove: best,
      moverNum: BLACK,
      ptLoss: 22.0,
      playedAfter,
      bestAfter,
      topReplyMove: best,
    });

    expect(ledger.confidence).toBe('high');
    expect(ledger.isGote).toBe(false);
    expect(ledger.items.length).toBe(2);
    expect(ledger.items[0]?.kind).toBe('own_group_died');
    expect(ledger.items[0]?.stoneCount).toBe(9);
    expect(ledger.items[0]?.aliveBestPct).toBe(91);
    expect(ledger.items[0]?.alivePlayedPct).toBe(6);
    expect(ledger.items[0]?.pts).toBeCloseTo(15.3, 1);

    expect(ledger.items[1]?.kind).toBe('enemy_group_lived');
    expect(ledger.items[1]?.stoneCount).toBe(4);
    expect(ledger.items[1]?.aliveBestPct).toBe(12);
    expect(ledger.items[1]?.alivePlayedPct).toBe(88);
    expect(ledger.items[1]?.pts).toBeCloseTo(6.1, 1);

    // 严格守恒：sum(items.pts) + residualPts === totalDeltaPts
    const sumItems = ledger.items.reduce((acc, it) => acc + it.pts, 0);
    expect(+(sumItems + ledger.residualPts).toFixed(1)).toBeCloseTo(ledger.totalDeltaPts, 1);

    // 端到端写入 MoveFactSheet：rootCauseZh 与 bestMoveNotesZh 直接引用账本数据且无二线套话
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
          blackWinrate: 0.72,
          blackScoreLead: 5.8,
          topMove: best,
          topPv: [coordToPt('O2')!],
          blackOwnership: ownBest,
        }),
        after: playedAfter,
        bestAfter,
      },
    });

    expect(fact.ownershipLedger?.confidence).toBe('high');
    expect(fact.rootCauseZh).toContain('9 颗己方棋子');
    expect(fact.rootCauseZh).toContain('91%');
    expect(fact.rootCauseZh).toContain('6%');
    expect(fact.bestMoveNotesZh?.[0]).toContain('保住');
    expect(fact.bestMoveNotesZh?.join('')).not.toMatch(/位置更紧凑关键|兼顾三线实地|面向中腹取势舒展/);
  });

  it('跨区落后手自然识别：实战在左下局部小赚，对侧右上角失空且对手反击落在右上角', () => {
    const before = new Board19();
    before.toPlay = BLACK;

    const played = coordToPt('D3')!;
    const best = coordToPt('Q16')!;
    const after = before.clone();
    after.play(played);

    const ownBest = new Float32Array(AREA);
    const ownPlayed = new Float32Array(AREA);

    // 右上角 4x4 空地片区：正解比实战多赚 12.8 目（每点 +0.8）
    for (let x = 14; x <= 17; x++) {
      for (let y = 1; y <= 4; y++) {
        const idx = toFlatIndex(pt(x, y));
        ownBest[idx] = 0.6;
        ownPlayed[idx] = -0.2;
      }
    }
    // 左下角 2x2 局部补偿：实战多得 3.2 目（每点 -0.8）
    for (let x = 1; x <= 2; x++) {
      for (let y = 15; y <= 16; y++) {
        const idx = toFlatIndex(pt(x, y));
        ownBest[idx] = -0.2;
        ownPlayed[idx] = 0.6;
      }
    }

    const playedAfter = makeEmptyAnalysis({
      toPlay: WHITE,
      blackWinrate: 0.34,
      blackScoreLead: -6.4,
      topMove: best,
      topPv: [coordToPt('R14')!],
      blackOwnership: ownPlayed,
    });
    const bestAfter = makeEmptyAnalysis({
      toPlay: WHITE,
      blackWinrate: 0.61,
      blackScoreLead: 3.2,
      topMove: coordToPt('R14')!,
      topPv: [],
      blackOwnership: ownBest,
    });

    const fact = buildMoveFactSheet19({
      moveNum: 51,
      beforeNodeId: 'n_50',
      beforeBoard: before,
      afterBoard: after,
      move: played,
      kyu: 5,
      reads: {
        before: makeEmptyAnalysis({
          toPlay: BLACK,
          blackWinrate: 0.61,
          blackScoreLead: 3.2,
          topMove: best,
          topPv: [coordToPt('R14')!],
          blackOwnership: ownBest,
        }),
        after: playedAfter,
        bestAfter,
      },
    });

    expect(fact.ownershipLedger?.confidence).toBe('high');
    expect(fact.ownershipLedger?.isGote).toBe(true);
    expect(fact.ownershipLedger?.items[0]?.kind).toBe('territory_lost');
    expect(fact.ownershipLedger?.items[0]?.region).toBe('top_right');
    expect(fact.ownershipLedger?.items[1]?.kind).toBe('territory_gained');
    expect(fact.ownershipLedger?.items[1]?.region).toBe('bottom_left');
    expect(fact.rootCauseZh).toContain('落了后手');
    expect(fact.rootCauseZh).toContain('右上角');
    expect(fact.rootCauseZh).toContain('得不偿失');
    expect(fact.bestMoveNotesZh?.join('')).toContain('避免落入后手');
  });

  it('低置信度对账检查与套话清零：ΣΔown 与 ptLoss 偏差超过 40% 时仅讲大方向、不硬点棋块死活且不输出万金油套话', () => {
    const before = new Board19();
    before.toPlay = BLACK;
    before.play(coordToPt('F3')!);
    before.toPlay = BLACK;

    const played = coordToPt('G2')!;
    const best = coordToPt('G4')!; // 同区二/四线无直接接触战
    const after = before.clone();
    after.play(played);

    // 刻意制造 ΣΔown = 1.6 目，但引擎 ptLoss = 10.0 目（偏差 84% > 40%）
    const ownBest = new Float32Array(AREA);
    const ownPlayed = new Float32Array(AREA);
    ownBest[toFlatIndex(coordToPt('F3')!)] = 0.8;
    ownPlayed[toFlatIndex(coordToPt('F3')!)] = -0.8;

    const playedAfter = makeEmptyAnalysis({
      toPlay: WHITE,
      blackWinrate: 0.25,
      blackScoreLead: -8.0,
      topMove: coordToPt('H4')!,
      blackOwnership: ownPlayed,
    });
    const bestAfter = makeEmptyAnalysis({
      toPlay: WHITE,
      blackWinrate: 0.58,
      blackScoreLead: 2.0,
      topMove: coordToPt('H4')!,
      blackOwnership: ownBest,
    });

    const fact = buildMoveFactSheet19({
      moveNum: 59,
      beforeNodeId: 'n_58',
      beforeBoard: before,
      afterBoard: after,
      move: played,
      kyu: 3,
      reads: {
        before: makeEmptyAnalysis({
          toPlay: BLACK,
          blackWinrate: 0.58,
          blackScoreLead: 2.0,
          topMove: best,
          blackOwnership: ownBest,
        }),
        after: playedAfter,
        bestAfter,
      },
    });

    expect(fact.ownershipLedger?.confidence).toBe('low');
    expect(fact.rootCauseZh).toContain('效率偏低');
    expect(fact.rootCauseZh).not.toContain('由活变死');
    expect(fact.rootCauseZh).not.toContain('存活率');
    expect(fact.bestMoveNotesZh).toBeUndefined();

    // 验证本地保底报告也不会硬凑“更能兼顾全局大局与局部效率”
    const reply = buildLocalFallbackCoachReply({
      type: 'ask_coach',
      requestId: 'req_low_conf',
      mode: 'game_summary',
      nodeId: 'n_59',
      moveNum: 59,
      keyMoments: [
        {
          nodeId: 'n_59',
          moveNum: 59,
          playedCoord: fact.playedCoord,
          bestCoord: fact.bestCoord,
          ptLoss: fact.ptLoss,
          isTurningPoint: true,
          factSheet: fact,
        },
      ],
    });
    expect(reply.text).not.toContain('更能兼顾全局大局与局部效率');
    expect(reply.text).not.toMatch(/位置更紧凑关键|兼顾三线实地|面向中腹取势舒展/);
  });

  it('单边复盘 (reviewTarget="black") 省略未扫描白方失误统计，避免本地与模型误读为 0 失误', () => {
    const overview = buildGameReviewOverview19({
      curve: [
        { moveNum: 0, blackWinratePct: 50, blackScoreLead: 0 },
        { moveNum: 50, blackWinratePct: 45, blackScoreLead: -1.5 },
        { moveNum: 120, blackWinratePct: 30, blackScoreLead: -8.2 },
      ],
      cruxCandidates: [{ moveNum: 42, mover: BLACK, estimatedPtLoss: 4.5, wrLoss: 0.14 }],
      keyMoments: [],
      totalMoves: 120,
      komi: 7.5,
      blackName: '我',
      whiteName: 'AI',
      reviewTarget: 'black',
    });

    expect(overview.blackMistakeStats).toEqual({ inaccuracies: 0, mistakes: 1, blunders: 0 });
    expect(overview.whiteMistakeStats).toBeUndefined();
    for (const st of overview.stages) {
      expect(st.blackMistakes).toBeDefined();
      expect(st.whiteMistakes).toBeUndefined();
    }

    const reply = buildLocalFallbackCoachReply({
      type: 'ask_coach',
      requestId: 'req_single_side',
      mode: 'game_summary',
      nodeId: 'n_120',
      moveNum: 120,
      keyMoments: [],
      gameOverview: overview,
    });
    expect(reply.text).toContain('黑方 缓手 0 / 失误 1 / 恶手 0');
    expect(reply.text).not.toContain('白方 缓手');
  });

  it('第二级空地 BFS 严格限制在盘内空点，避免边缘哨兵越界折返或将原盘棋子混入空地片区', () => {
    const before = new Board19();
    // 在右缘旁 S19 放一颗小幅变化（0.35 目，不满足棋块归属 >= 1.8 目且存活率变化 >= 25% 阈值）的白子，检验其不会混入邻近空地片区
    before.toPlay = WHITE;
    before.play(coordToPt('S19')!);
    before.toPlay = BLACK;

    const played = coordToPt('D4')!;
    const best = coordToPt('Q16')!;

    const ownBest = new Float32Array(AREA);
    const ownPlayed = new Float32Array(AREA);

    // 右上角边缘空点（T19, T18, S18）与相邻白子 S19 均有正向 Δown
    for (const c of ['T19', 'T18', 'S18', 'R19', 'R18']) {
      ownBest[toFlatIndex(coordToPt(c)!)] = 0.65;
      ownPlayed[toFlatIndex(coordToPt(c)!)] = -0.15; // Δ = +0.8
    }
    // S19 上的白子变化 +0.35（未达棋块归属 >= 1.8 目且存活率变化 >= 25% 阈值，不应被吞并进空地片区）
    ownBest[toFlatIndex(coordToPt('S19')!)] = 0.1;
    ownPlayed[toFlatIndex(coordToPt('S19')!)] = -0.25;

    // 另一侧左缘空点（A18, A17, B18, B17）也有正向 Δown，物理下标靠近 T19 的边框哨兵，不得跨行合并
    for (const c of ['A18', 'A17', 'B18', 'B17']) {
      ownBest[toFlatIndex(coordToPt(c)!)] = 0.65;
      ownPlayed[toFlatIndex(coordToPt(c)!)] = -0.15; // Δ = +0.8
    }

    const playedAfter = makeEmptyAnalysis({
      toPlay: WHITE,
      blackWinrate: 0.35,
      blackScoreLead: -5.0,
      topMove: best,
      blackOwnership: ownPlayed,
    });
    const bestAfter = makeEmptyAnalysis({
      toPlay: WHITE,
      blackWinrate: 0.62,
      blackScoreLead: 2.6,
      topMove: coordToPt('Q15')!,
      blackOwnership: ownBest,
    });

    const ledger = buildOwnershipLedger19({
      beforeBoard: before,
      playedMove: played,
      bestMove: best,
      moverNum: BLACK,
      ptLoss: 7.6,
      playedAfter,
      bestAfter,
      topReplyMove: best,
    });

    const territoryItems = ledger.items.filter((it) => it.kind === 'territory_lost');
    // 左右边缘两片空地必须独立成项（右上角 4.0 目与左上角 3.2 目），且不含 S19 棋子（若是 4.35 目即说明白子被吞并）
    expect(territoryItems.length).toBe(2);
    const regions = territoryItems.map((it) => it.region).sort();
    expect(regions).toEqual(['top_left', 'top_right']);
    const topRight = territoryItems.find((it) => it.region === 'top_right');
    const topLeft = territoryItems.find((it) => it.region === 'top_left');
    expect(topRight?.pts).toBeCloseTo(4.0, 1);
    expect(topLeft?.pts).toBeCloseTo(3.2, 1);
    expect(topRight?.repCoord).not.toBe('S19');
  });
});
