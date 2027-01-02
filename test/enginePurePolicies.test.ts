/**
 * 纯逻辑策略、终局收束、批量评估器边界与快读回归测试
 * （严禁导入 @tensorflow/tfjs 或 katagoTfNet，确保策略层可脱离 TF 独立单测）
 */
import { describe, expect, it, vi } from 'vitest';
import {
  AREA,
  BLACK,
  Board19,
  coordToPt,
  PASS,
  pt,
  toFlatIndex,
  WHITE,
} from '../src/core/board19';
import type { PositionAnalysis19 } from '../src/core/explain19';
import { GameTree19 } from '../src/core/sgf';
import {
  ENDGAME_POLICY_TUNING,
  MCTS_SEARCH_TUNING,
  MOVE_POLICY_TUNING,
  QUICK_READS_TUNING,
  TERRITORY_TUNING,
} from '../src/engine/aiTuning';
import {
  computeSettledOwnershipRatio19,
  findOneLibReflexMove19,
  isTerritorySettledForPass19,
  shouldAiRequestCounting19,
  shouldAiResign19,
} from '../src/engine/endgamePolicy19';
import {
  BatchedNetEvaluator19,
  buildDirectNetEvalRequest19,
  buildEvalCacheKey19,
  buildPositionFromRecipe19,
  computeLegalAndBannedMoves19,
  encodeBannedCacheKey19,
  type NetBatchRunner19,
  type NetEvalOutput19,
} from '../src/engine/evaluator19';
import {
  fillInputsV7_19,
  GLOBAL_CHANNELS,
  PASS_FLAT,
  SPATIAL_CHANNELS,
} from '../src/engine/features19';
import { MctsSearch19 } from '../src/engine/mcts19';
import {
  findNoviceChaseAtariMove19,
  isIsolatedFirstLinePoint19,
  selectBotMoveForKyu19,
  selectDomesticBeginnerMove19,
} from '../src/engine/movePolicy19';
import { fastAnalyzeFourWay19, scanGameCrux19 } from '../src/engine/quickReads19';

function makeRng(seedStart: number): () => number {
  let seed = seedStart >>> 0;
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
}

function makeEvalOutput(args?: {
  topFlat?: number;
  topLogit?: number;
  passLogit?: number;
  blackWinProb?: number;
  blackScoreLead?: number;
  ownFill?: number;
}): NetEvalOutput19 {
  const policyLogits = new Float32Array(AREA + 1).fill(-3);
  if (args?.topFlat !== undefined) {
    policyLogits[args.topFlat] = args.topLogit ?? 5;
  }
  if (args?.passLogit !== undefined) {
    policyLogits[PASS_FLAT] = args.passLogit;
  }
  const bw = args?.blackWinProb ?? 0.52;
  return {
    policyLogits,
    blackWinProb: bw,
    blackLossProb: 1 - bw,
    noResultProb: 0,
    blackScoreLead: args?.blackScoreLead ?? 0.8,
    blackOwnership: new Float32Array(AREA).fill(args?.ownFill ?? 0),
  };
}

function makeAnalysis(overrides: Partial<PositionAnalysis19> = {}): PositionAnalysis19 {
  return {
    toPlay: WHITE,
    visits: 16,
    blackWinrate: 0.5,
    blackScoreLead: 0,
    blackOwnership: new Float32Array(AREA),
    moves: [
      {
        move: coordToPt('D4')!,
        visits: 16,
        winrate: 0.5,
        blackWinrate: 0.5,
        blackScoreLead: 0,
        prior: 0.5,
        pv: [],
      },
    ],
    policy: new Float32Array(AREA + 1),
    ...overrides,
  };
}

describe('aiTuning invariants', () => {
  it('keeps rank tier cutoffs strictly ordered and positive scaling constants valid', () => {
    expect(MOVE_POLICY_TUNING.beginnerMinKyu).toBeGreaterThan(
      MOVE_POLICY_TUNING.humanTempHighKyuCutoff,
    );
    expect(MOVE_POLICY_TUNING.humanTempHighKyuCutoff).toBeGreaterThan(
      MOVE_POLICY_TUNING.humanLossPenaltyMaxKyu,
    );
    expect(MOVE_POLICY_TUNING.humanLossPenaltyMaxKyu).toBeGreaterThanOrEqual(
      MOVE_POLICY_TUNING.humanDualNetMinKyu,
    );
    expect(MOVE_POLICY_TUNING.humanDualNetMinKyu).toBeGreaterThan(MOVE_POLICY_TUNING.highDanMaxKyu);
    expect(MOVE_POLICY_TUNING.highDanMaxKyu).toBeGreaterThan(MOVE_POLICY_TUNING.greedyHighDanMaxKyu);
    expect(MCTS_SEARCH_TUNING.scoreScale).toBeCloseTo(14.25, 6);
    expect(ENDGAME_POLICY_TUNING.countingMinMoveCount).toBeGreaterThan(
      ENDGAME_POLICY_TUNING.resignMinMoveCount,
    );
    expect(TERRITORY_TUNING.deadStoneOwnershipThreshold).toBeLessThan(
      TERRITORY_TUNING.firmTerritoryOwnershipThreshold,
    );
    expect(QUICK_READS_TUNING.scanWrLossWeight).toBeGreaterThan(0);
  });
});

describe('evaluator19 (TF-free)', () => {
  it('rebuilds positions, rejects illegal moves, and distinguishes Chinese superko vs Japanese rules', () => {
    const built = buildPositionFromRecipe19({
      setup: [[coordToPt('D4')!, BLACK]],
      whiteFirst: true,
      moves: [
        [coordToPt('Q16')!, WHITE],
        [coordToPt('D16')!, BLACK],
      ],
      komi: 7.5,
      resetPasses: false,
    });
    expect(built.board.color[coordToPt('D4')!]).toBe(BLACK);
    expect(built.board.color[coordToPt('Q16')!]).toBe(WHITE);
    expect(built.history).toHaveLength(3);

    expect(() =>
      buildPositionFromRecipe19({
        setup: [[coordToPt('D4')!, BLACK]],
        whiteFirst: true,
        moves: [[coordToPt('D4')!, WHITE]],
        komi: 7.5,
        resetPasses: false,
      }),
    ).toThrow('非法棋步序列');

    // Positional superko: simulate a seen hash after playing an empty move
    const b = new Board19();
    const candidate = coordToPt('C3')!;
    const clone = b.clone();
    clone.play(candidate);
    const seen = new Set<number>([clone.hash]);

    const cnRes = computeLegalAndBannedMoves19(b, 'chinese', seen);
    expect(cnRes.banned[toFlatIndex(candidate)]).toBe(1);
    expect(cnRes.legal[toFlatIndex(candidate)]).toBe(0);

    const jpRes = computeLegalAndBannedMoves19(b, 'japanese', seen);
    expect(jpRes.banned[toFlatIndex(candidate)]).toBe(0);
    expect(jpRes.legal[toFlatIndex(candidate)]).toBe(1);
  });

  it('produces identical cache keys between buildEvalCacheKey19 and buildDirectNetEvalRequest19', () => {
    const tree = new GameTree19({ komi: 7.5 });
    tree.play(coordToPt('Q16')!);
    const built = buildPositionFromRecipe19(tree.recipe(tree.current));
    const req = buildDirectNetEvalRequest19(built, 7.5, 'chinese');
    const tail = built.history
      .slice(1)
      .slice(-MCTS_SEARCH_TUNING.recentHistoryLen)
      .map((h) => ({ move: toFlatIndex(h.move), color: h.color }));
    const prevBoard = built.history[built.history.length - 2]?.board;
    const prevPrevBoard = built.history[built.history.length - 3]?.board;
    const manualKey = buildEvalCacheKey19({
      hashA: built.board.hashA,
      hashB: built.board.hashB,
      pla: built.board.toPlay,
      ko: built.board.ko ? toFlatIndex(built.board.ko) : -1,
      ruleset: 'chinese',
      effectiveKomi: 7.5,
      recent: tail,
      bannedKey: encodeBannedCacheKey19(req.pos.banned),
      prev: prevBoard
        ? { hash: `${prevBoard.hashA},${prevBoard.hashB}`, ko: prevBoard.ko ? toFlatIndex(prevBoard.ko) : -1 }
        : undefined,
      prevPrev: prevPrevBoard
        ? {
            hash: `${prevPrevBoard.hashA},${prevPrevBoard.hashB}`,
            ko: prevPrevBoard.ko ? toFlatIndex(prevPrevBoard.ko) : -1,
          }
        : undefined,
    });
    expect(req.key).toBe(manualKey);
  });

  it('batches misses, isolates humanProfile cache keys, evicts oldest entry, and fills metaBuf when enabled', async () => {
    let sawMetaBuf = false;
    const evaluateBatch = vi.fn(
      async (
        _s: Float32Array,
        _g: Float32Array,
        toPlays: Array<1 | 2>,
        metaBuf?: Float32Array,
      ) => {
        if (metaBuf && metaBuf.some((v) => v !== 0)) sawMetaBuf = true;
        return toPlays.map((_, idx) => makeEvalOutput({ blackScoreLead: idx + 1 }));
      },
    );
    const runner: NetBatchRunner19 = { hasMetaEncoder: true, evaluateBatch };
    const ev = new BatchedNetEvaluator19(runner, 2, 2);

    const b1 = buildPositionFromRecipe19({
      setup: [],
      whiteFirst: false,
      moves: [],
      komi: 7.5,
      resetPasses: false,
    });
    const r1 = buildDirectNetEvalRequest19(b1, 7.5, 'chinese');
    const b2 = buildPositionFromRecipe19({
      setup: [],
      whiteFirst: false,
      moves: [[coordToPt('D4')!, BLACK]],
      komi: 7.5,
      resetPasses: false,
    });
    const r2 = buildDirectNetEvalRequest19(b2, 7.5, 'chinese');
    const b3 = buildPositionFromRecipe19({
      setup: [],
      whiteFirst: false,
      moves: [
        [coordToPt('D4')!, BLACK],
        [coordToPt('Q16')!, WHITE],
      ],
      komi: 7.5,
      resetPasses: false,
    });
    const r3 = buildDirectNetEvalRequest19(b3, 7.5, 'chinese');

    const firstBatch = await ev.evaluatePositions([
      { pos: r1.pos, key: r1.key },
      { pos: r2.pos, key: r2.key },
    ]);
    expect(firstBatch).toHaveLength(2);
    expect(evaluateBatch).toHaveBeenCalledTimes(1);
    expect(sawMetaBuf).toBe(true);

    // Same key with a different humanProfile must miss cache
    await ev.evaluatePositions([{ pos: r1.pos, key: r1.key }], 'rank_5k');
    expect(evaluateBatch).toHaveBeenCalledTimes(2);

    // Inserting r3 evicts the oldest key (r1 without profile), keeping cache bounded at maxCacheSize=2
    await ev.evaluatePositions([{ pos: r3.pos, key: r3.key }]);
    expect(evaluateBatch).toHaveBeenCalledTimes(3);

    await ev.evaluatePositions([{ pos: r1.pos, key: r1.key }]);
    expect(evaluateBatch).toHaveBeenCalledTimes(4);
  });
});

describe('endgamePolicy19', () => {
  it('prioritizes capturing enemy atari over saving own chain and skips saving 1-stone or self-atari', () => {
    const b = new Board19();
    // Black 2-stone chain at (1,1)-(1,2) in atari at (1,3)
    b.toPlay = BLACK;
    b.play(pt(1, 1));
    b.toPlay = BLACK;
    b.play(pt(1, 2));
    b.toPlay = WHITE;
    b.play(pt(0, 1));
    b.toPlay = WHITE;
    b.play(pt(2, 1));
    b.toPlay = WHITE;
    b.play(pt(0, 2));
    b.toPlay = WHITE;
    b.play(pt(2, 2));
    b.toPlay = WHITE;
    b.play(pt(1, 0));
    b.toPlay = BLACK;
    expect(findOneLibReflexMove19(b)).toBe(pt(1, 3));

    // Add a 1-stone white group at (18,0) in atari at (17,0) -> capture takes priority over save
    b.toPlay = WHITE;
    b.play(pt(18, 0));
    b.toPlay = BLACK;
    b.play(pt(18, 1));
    b.toPlay = BLACK;
    expect(findOneLibReflexMove19(b)).toBe(pt(17, 0));

    // Single black stone in atari should not be saved
    const single = new Board19();
    single.toPlay = BLACK;
    single.play(pt(5, 5));
    single.toPlay = WHITE;
    single.play(pt(4, 5));
    single.toPlay = WHITE;
    single.play(pt(6, 5));
    single.toPlay = WHITE;
    single.play(pt(5, 4));
    single.toPlay = BLACK;
    expect(findOneLibReflexMove19(single)).toBeNull();
  });

  it('checks proactive vs reply_to_pass settlement boundaries and chain stability', () => {
    const b = new Board19();
    for (let y = 0; y < 19; y++) {
      b.toPlay = BLACK;
      b.play(pt(9, y));
      b.toPlay = WHITE;
      b.play(pt(10, y));
    }
    const own = new Float32Array(AREA);
    for (let y = 0; y < 19; y++) {
      for (let x = 0; x < 19; x++) {
        own[y * 19 + x] = x <= 9 ? 0.9 : -0.9;
      }
    }

    b.toPlay = WHITE;
    b.moveCount = 149;
    expect(isTerritorySettledForPass19(b, own, 'proactive')).toBe(false);
    b.moveCount = 150;
    expect(isTerritorySettledForPass19(b, own, 'proactive')).toBe(true);

    // Reply mode allows up to 2 semi-neutral points (|own| < 0.35), rejects 3
    b.moveCount = 25;
    own[0] = 0.2;
    own[1] = -0.2;
    expect(isTerritorySettledForPass19(b, own, 'reply_to_pass')).toBe(true);
    own[2] = 0.1;
    expect(isTerritorySettledForPass19(b, own, 'reply_to_pass')).toBe(false);

    // Unsettled boundary point (0.35 <= |own| < 0.62) rejects reply_to_pass
    own[2] = 0.5;
    expect(isTerritorySettledForPass19(b, own, 'reply_to_pass')).toBe(false);

    // Unsettled chain (|avgOwn| < 0.48) rejects both modes
    const chainUnsettled = new Float32Array(AREA).fill(0.9);
    for (let y = 0; y < 19; y++) {
      chainUnsettled[toFlatIndex(pt(9, y))] = 0.2;
    }
    b.moveCount = 180;
    expect(isTerritorySettledForPass19(b, chainUnsettled, 'proactive')).toBe(false);
    expect(isTerritorySettledForPass19(b, chainUnsettled, 'reply_to_pass')).toBe(false);
  });

  it('computes settled ratio and resign/counting thresholds accurately', () => {
    expect(computeSettledOwnershipRatio19(undefined)).toBe(0);
    const own = new Float32Array(AREA);
    for (let i = 0; i < 260; i++) own[i] = 0.8;
    expect(computeSettledOwnershipRatio19(own, 0.55)).toBeCloseTo(260 / AREA, 6);

    // Empty unclosed board with 260/361 high-confidence ownership still cannot pass for counting
    const open = new Board19();
    open.toPlay = WHITE;
    open.moveCount = 165;
    const hopelessOpen = makeAnalysis({
      blackWinrate: 0.997,
      blackScoreLead: 50,
      blackOwnership: own,
    });
    expect(shouldAiResign19({ board: open, kyu: 2, analysis: hopelessOpen })).toBe(true);
    expect(shouldAiResign19({ board: open, kyu: 3, analysis: hopelessOpen })).toBe(false);
    expect(
      shouldAiRequestCounting19({ board: open, kyu: 3, analysis: hopelessOpen, aiHasPassed: false }),
    ).toBe(false);

    // Closed settled board allows counting proposal only for kyu >= 3 and when AI has not passed
    const closed = new Board19();
    for (let y = 0; y < 19; y++) {
      closed.toPlay = BLACK;
      closed.play(pt(9, y));
      closed.toPlay = WHITE;
      closed.play(pt(10, y));
    }
    closed.toPlay = WHITE;
    closed.moveCount = 165;
    const settledOwn = new Float32Array(AREA);
    for (let y = 0; y < 19; y++) {
      for (let x = 0; x < 19; x++) settledOwn[y * 19 + x] = x <= 9 ? 0.92 : -0.92;
    }
    const hopelessClosed = makeAnalysis({
      blackWinrate: 0.997,
      blackScoreLead: 50,
      blackOwnership: settledOwn,
    });
    expect(
      shouldAiRequestCounting19({ board: closed, kyu: 3, analysis: hopelessClosed, aiHasPassed: false }),
    ).toBe(true);
    expect(
      shouldAiRequestCounting19({ board: closed, kyu: 3, analysis: hopelessClosed, aiHasPassed: true }),
    ).toBe(false);
    expect(
      shouldAiRequestCounting19({ board: closed, kyu: 2, analysis: hopelessClosed, aiHasPassed: false }),
    ).toBe(false);
  });
});

describe('movePolicy19 & human branch regressions', () => {
  it('domestic beginner (25k-10k): reflex scaling, local chase-atari, top-8 suppression, determinism', () => {
    const reflexBoard = new Board19();
    reflexBoard.toPlay = WHITE;
    reflexBoard.play(pt(5, 5));
    reflexBoard.toPlay = BLACK;
    reflexBoard.play(pt(4, 5));
    reflexBoard.toPlay = BLACK;
    reflexBoard.play(pt(6, 5));
    reflexBoard.toPlay = BLACK;
    reflexBoard.play(pt(5, 4));
    reflexBoard.toPlay = BLACK; // capture at (5,6)
    const policy = new Float32Array(AREA + 1).fill(0.002);
    // 10k has 0.88 attention, 25k has 0.34 attention
    expect(selectDomesticBeginnerMove19(reflexBoard, 10, policy, () => 0.8)).toBe(pt(5, 6));
    expect(selectDomesticBeginnerMove19(reflexBoard, 25, policy, () => 0.8)).not.toBe(pt(5, 6));

    // Local 2-liberty chase atari near lastMove
    const chaseBoard = new Board19();
    chaseBoard.toPlay = WHITE;
    chaseBoard.play(pt(10, 10));
    chaseBoard.toPlay = BLACK;
    chaseBoard.play(pt(10, 9));
    chaseBoard.toPlay = BLACK;
    chaseBoard.play(pt(9, 10));
    chaseBoard.toPlay = WHITE;
    chaseBoard.lastMove = pt(10, 10);
    chaseBoard.toPlay = BLACK;
    const chasePt = findNoviceChaseAtariMove19(chaseBoard, () => 0);
    expect(chasePt === pt(11, 10) || chasePt === pt(10, 11)).toBe(true);

    // Determinism & top-8 suppression for 20k vs 10k
    const open = new Board19();
    open.play(coordToPt('Q16')!);
    const spiky = new Float32Array(AREA + 1);
    for (let i = 0; i < AREA; i++) spiky[i] = Math.exp(-i / 20) * 0.01;
    const corners = ['D4', 'D16', 'Q4', 'C4', 'R16', 'C16', 'R4', 'D3'];
    corners.forEach((c, idx) => {
      spiky[toFlatIndex(coordToPt(c)!)] = 0.25 - idx * 0.02;
    });
    const m1 = selectDomesticBeginnerMove19(open, 20, spiky, makeRng(12345));
    const m2 = selectDomesticBeginnerMove19(open, 20, spiky, makeRng(12345));
    expect(m1).toBe(m2);

    const rng20k = makeRng(2027);
    const rng10k = makeRng(2027);
    let cornerHits20k = 0;
    let cornerHits10k = 0;
    const cornerSet = new Set(corners.map((c) => coordToPt(c)!));
    for (let i = 0; i < 400; i++) {
      if (cornerSet.has(selectDomesticBeginnerMove19(open, 20, spiky, rng20k))) cornerHits20k++;
      if (cornerSet.has(selectDomesticBeginnerMove19(open, 10, spiky, rng10k))) cornerHits10k++;
    }
    expect(cornerHits20k).toBeLessThan(cornerHits10k);
  });

  it('human dual-net (9k-2d): applies loss penalty ONLY for 1d/2d on BOTH Black and White when >=2 moves searched', () => {
    const ptGood = coordToPt('D4')!;
    const ptBlunder = coordToPt('Q4')!;
    const ptUnsearched = coordToPt('D16')!;

    for (const mover of [BLACK, WHITE] as const) {
      const b = new Board19();
      if (mover === WHITE) b.play(coordToPt('Q16')!);
      const s = mover === BLACK ? 1 : -1;

      const humanPolicy = new Float32Array(AREA + 1);
      humanPolicy[toFlatIndex(ptGood)] = 0.45;
      humanPolicy[toFlatIndex(ptBlunder)] = 0.45;
      humanPolicy[toFlatIndex(ptUnsearched)] = 0.09;

      const policy = new Float32Array(AREA + 1);
      policy[toFlatIndex(ptGood)] = 0.4;
      policy[toFlatIndex(ptBlunder)] = 0.4;

      const analysis = makeAnalysis({
        toPlay: mover,
        visits: 16,
        moves: [
          {
            move: ptGood,
            visits: 10,
            winrate: 0.6,
            blackWinrate: mover === BLACK ? 0.6 : 0.4,
            blackScoreLead: 2 * s,
            prior: 0.4,
            humanPrior: 0.45,
            pv: [],
          },
          {
            move: ptBlunder,
            visits: 6,
            winrate: 0.05,
            blackWinrate: mover === BLACK ? 0.05 : 0.95,
            blackScoreLead: -38 * s, // 40-pt loss for mover
            prior: 0.4,
            humanPrior: 0.45,
            pv: [],
          },
          {
            move: ptUnsearched,
            visits: 0,
            winrate: 0.5,
            blackWinrate: 0.5,
            blackScoreLead: 0,
            prior: 0.05,
            humanPrior: 0.09,
            pv: [],
          },
        ],
        policy,
        humanPolicy,
      });

      const sampleBlunderRate = (kyu: number, an: PositionAnalysis19) => {
        const rng = makeRng(777);
        let blunders = 0;
        for (let i = 0; i < 600; i++) {
          if (selectBotMoveForKyu19({ board: b, komi: 7.5, kyu, analysis: an, rand: rng }) === ptBlunder) {
            blunders++;
          }
        }
        return blunders;
      };

      // 1d (kyu=0) & 2d (kyu=-1) sharply suppress the blunder
      expect(sampleBlunderRate(0, analysis)).toBeLessThan(15);
      expect(sampleBlunderRate(-1, analysis)).toBeLessThan(15);

      // 1k (kyu=1) & 5k (kyu=5) keep human prior without main-net loss penalty
      expect(sampleBlunderRate(1, analysis)).toBeGreaterThan(200);
      expect(sampleBlunderRate(5, analysis)).toBeGreaterThan(200);

      // Fewer than 2 searched moves -> no penalty even at 1d
      const singleSearched = {
        ...analysis,
        moves: [analysis.moves[0]!],
      };
      expect(sampleBlunderRate(0, singleSearched)).toBeGreaterThan(200);

      // Unsearched candidate (visits=0) stays selectable
      const unsearchedHit = selectBotMoveForKyu19({
        board: b,
        komi: 7.5,
        kyu: 0,
        analysis,
        rand: () => 0.05,
      });
      expect(unsearchedHit).toBe(ptUnsearched);
    }
  });

  it('high-dan (3d-6d) greedy vs visit-ratio pool and human temperature / illegal-mass fallback', () => {
    const b = new Board19();
    b.play(coordToPt('Q16')!);
    const m1 = coordToPt('D4')!;
    const m2 = coordToPt('Q4')!;
    const m3 = coordToPt('D16')!;

    const highDanAnalysis = makeAnalysis({
      toPlay: WHITE,
      visits: 180,
      moves: [
        { move: m1, visits: 100, winrate: 0.55, blackWinrate: 0.45, blackScoreLead: -1, prior: 0.5, pv: [] },
        { move: m2, visits: 40, winrate: 0.52, blackWinrate: 0.48, blackScoreLead: -0.5, prior: 0.3, pv: [] },
        { move: m3, visits: 10, winrate: 0.48, blackWinrate: 0.52, blackScoreLead: 0.5, prior: 0.1, pv: [] }, // < 25% of topV
      ],
      policy: new Float32Array(AREA + 1),
    });

    // 5d (kyu=-4) and 6d (kyu=-5) are strictly greedy
    expect(
      selectBotMoveForKyu19({ board: b, komi: 7.5, kyu: -4, analysis: highDanAnalysis, rand: () => 0.99 }),
    ).toBe(m1);
    expect(
      selectBotMoveForKyu19({ board: b, komi: 7.5, kyu: -5, analysis: highDanAnalysis, rand: () => 0.99 }),
    ).toBe(m1);

    // 3d (kyu=-2) samples only moves with visits >= topV * 0.25 (m1 and m2, never m3)
    const rng = makeRng(88);
    const seen = new Set<number>();
    for (let i = 0; i < 300; i++) {
      seen.add(
        selectBotMoveForKyu19({ board: b, komi: 7.5, kyu: -2, analysis: highDanAnalysis, rand: rng }),
      );
    }
    expect(seen.has(m1)).toBe(true);
    expect(seen.has(m2)).toBe(true);
    expect(seen.has(m3)).toBe(false);

    // If humanPolicy places all mass on occupied point Q16, gracefully fall back to main policy
    const badHuman = new Float32Array(AREA + 1);
    badHuman[toFlatIndex(coordToPt('Q16')!)] = 1;
    const fallbackPolicy = new Float32Array(AREA + 1);
    fallbackPolicy[toFlatIndex(m1)] = 0.8;
    const picked = selectBotMoveForKyu19({
      board: b,
      komi: 7.5,
      kyu: 5,
      analysis: makeAnalysis({ policy: fallbackPolicy, humanPolicy: badHuman }),
      rand: () => 0.5,
    });
    expect(picked).toBe(m1);
  });

  it('guards isolated first-line points and respects late-game pass fallback', () => {
    const b = new Board19();
    const g1 = coordToPt('G1')!;
    const h2 = coordToPt('H2')!;
    expect(isIsolatedFirstLinePoint19(b, g1)).toBe(true);
    b.play(h2);
    expect(isIsolatedFirstLinePoint19(b, g1)).toBe(false);

    // Late game unclosed board must NOT pass even when policy[PASS] > top move
    const lateOpen = new Board19();
    lateOpen.moveCount = 120;
    const pol = new Float32Array(AREA + 1);
    pol[toFlatIndex(coordToPt('D4')!)] = 0.2;
    pol[PASS_FLAT] = 0.45;
    expect(
      selectBotMoveForKyu19({
        board: lateOpen,
        komi: 7.5,
        kyu: 5,
        analysis: makeAnalysis({ toPlay: BLACK, policy: pol }),
      }),
    ).toBe(coordToPt('D4')!);

    // Closed settled board late game allows PASS in single-net fallback
    const lateClosed = new Board19();
    for (let y = 0; y < 19; y++) {
      lateClosed.toPlay = BLACK;
      lateClosed.play(pt(9, y));
      lateClosed.toPlay = WHITE;
      lateClosed.play(pt(10, y));
    }
    lateClosed.toPlay = BLACK;
    lateClosed.moveCount = 160;
    const settledOwn = new Float32Array(AREA);
    for (let y = 0; y < 19; y++) {
      for (let x = 0; x < 19; x++) settledOwn[y * 19 + x] = x <= 9 ? 0.92 : -0.92;
    }
    const closedPol = new Float32Array(AREA + 1);
    closedPol[toFlatIndex(coordToPt('A1')!)] = 0.2;
    closedPol[PASS_FLAT] = 0.45;
    expect(
      selectBotMoveForKyu19({
        board: lateClosed,
        komi: 7.5,
        kyu: 5,
        analysis: makeAnalysis({
          toPlay: BLACK,
          policy: closedPol,
          blackOwnership: settledOwn,
        }),
      }),
    ).toBe(PASS);
  });
});

describe('quickReads19 (TF-free)', () => {
  it('fastAnalyzeFourWay19: 1-batch on best move + MCTS cache hit, 2-batch calibration on non-best, skips threat/baseline on PASS', async () => {
    const q16 = coordToPt('Q16')!;
    const d4 = coordToPt('D4')!;
    let batchCalls = 0;
    const runner: NetBatchRunner19 = {
      evaluateBatch: async (_s, _g, toPlays) => {
        batchCalls++;
        return toPlays.map(() =>
          makeEvalOutput({ topFlat: toFlatIndex(q16), topLogit: 6, blackWinProb: 0.56, blackScoreLead: 1.5 }),
        );
      },
    };
    const ev = new BatchedNetEvaluator19(runner, 8, 256);
    const tree = new GameTree19({ komi: 7.5 });
    const recipe = tree.recipe(tree.root);

    // Best move -> single batch, and MctsSearch19 reuses cached `after`
    const bestReads = await fastAnalyzeFourWay19({ beforeRecipe: recipe, move: q16, evaluator: ev });
    expect(batchCalls).toBe(1);
    expect(bestReads.threat).not.toBeNull();
    expect(bestReads.baseline).not.toBeNull();

    const afterNode = tree.play(q16)!;
    const search = new MctsSearch19(buildPositionFromRecipe19(tree.recipe(afterNode)), {
      komi: 7.5,
      evaluator: ev,
    });
    await search.runPlayouts(1);
    expect(batchCalls).toBe(1);

    // Non-best move -> triggers 2nd batch calibration
    const ev2 = new BatchedNetEvaluator19(
      {
        evaluateBatch: async (_s, _g, toPlays) => {
          batchCalls++;
          return toPlays.map(() =>
            makeEvalOutput({ topFlat: toFlatIndex(q16), topLogit: 6, blackWinProb: 0.55, blackScoreLead: 1.2 }),
          );
        },
      },
      8,
      256,
    );
    batchCalls = 0;
    const nonBest = await fastAnalyzeFourWay19({ beforeRecipe: recipe, move: d4, evaluator: ev2 });
    expect(batchCalls).toBe(2);
    expect(nonBest.before.moves.some((m) => m.move === q16)).toBe(true);

    // PASS move skips threat & baseline
    batchCalls = 0;
    const passReads = await fastAnalyzeFourWay19({ beforeRecipe: recipe, move: PASS, evaluator: ev2 });
    expect(passReads.threat).toBeNull();
    expect(passReads.baseline).toBeNull();
  });

  it('scanGameCrux19 filters by targetColor and loss threshold, sorts candidates, and supports abort/beforeBatch', async () => {
    const recipe = {
      setup: [],
      whiteFirst: false,
      moves: [
        [coordToPt('D4')!, BLACK] as [number, 1 | 2],
        [coordToPt('Q16')!, WHITE] as [number, 1 | 2],
        [coordToPt('Q4')!, BLACK] as [number, 1 | 2],
      ],
      komi: 7.5,
      resetPasses: false,
    };
    const leads = [0, -5, -4.5, -9]; // B loses 5 on move 1, W gains 0.5 on move 2, B loses 4.5 on move 3
    let callIdx = 0;
    const ev = new BatchedNetEvaluator19(
      {
        evaluateBatch: async (_s, _g, toPlays) =>
          toPlays.map(() => {
            const lead = leads[callIdx++] ?? 0;
            return makeEvalOutput({
              topFlat: toFlatIndex(coordToPt('D4')!),
              blackWinProb: 0.5,
              blackScoreLead: lead,
            });
          }),
      },
      8,
      64,
    );

    const beforeBatch = vi.fn(async () => {});
    const res = await scanGameCrux19({
      recipe,
      evaluator: ev,
      targetColor: BLACK,
      beforeBatch,
    });
    expect(beforeBatch).toHaveBeenCalledTimes(1);
    expect(res.curve).toHaveLength(4);
    expect(res.candidates.map((c) => c.moveNum)).toEqual([1, 3]);
    expect(res.candidates[0]!.estimatedPtLoss).toBeGreaterThanOrEqual(
      res.candidates[1]!.estimatedPtLoss,
    );

    // Abort prevents evaluation
    const abortEval = vi.fn(async () => []);
    const aborted = await scanGameCrux19({
      recipe,
      evaluator: { maxBatch: 8, evaluatePositions: abortEval },
      targetColor: 'both',
      shouldAbort: () => true,
    });
    expect(abortEval).not.toHaveBeenCalled();
    expect(aborted.curve).toHaveLength(0);
  });
});

describe('#18 regressions: Chinese positional superko filtering & eval cache key isolation', () => {
  it('blocks superko-banned moves across reflex, chase-atari, beginner, human, high-dan, and fallback paths (Japanese still allows)', async () => {
    // 1. Setup a white 1-stone group at (5,5) in atari at (5,6) -> black capturing at (5,6) is superko-banned
    const b = new Board19();
    b.toPlay = WHITE;
    b.play(pt(5, 5));
    b.toPlay = BLACK;
    b.play(pt(4, 5));
    b.toPlay = BLACK;
    b.play(pt(6, 5));
    b.toPlay = BLACK;
    b.play(pt(5, 4));
    b.toPlay = BLACK;
    const capturePt = pt(5, 6);
    const captureFlat = toFlatIndex(capturePt);

    // Record the board hash resulting from playing capturePt so Chinese positional superko bans it
    const afterCap = b.clone();
    afterCap.play(capturePt);
    const seenHashes = new Set<number>([b.hash, afterCap.hash]);
    const { legal: cnLegal, banned: cnBanned } = computeLegalAndBannedMoves19(
      b,
      'chinese',
      seenHashes,
    );
    expect(cnBanned[captureFlat]).toBe(1);
    expect(cnLegal[captureFlat]).toBe(0);

    // Reflex skips superko-banned capture under Chinese rules
    expect(findOneLibReflexMove19(b)).toBe(capturePt);
    expect(findOneLibReflexMove19(b, cnLegal)).toBeNull();

    // Chase-atari skips superko-banned spot
    const chaseBoard = new Board19();
    chaseBoard.toPlay = WHITE;
    chaseBoard.play(pt(10, 10));
    chaseBoard.toPlay = BLACK;
    chaseBoard.play(pt(10, 9));
    chaseBoard.toPlay = BLACK;
    chaseBoard.play(pt(9, 10));
    chaseBoard.toPlay = BLACK;
    const bannedChase = pt(11, 10);
    const legalChase = pt(10, 11);
    const afterChase = chaseBoard.clone();
    afterChase.play(bannedChase);
    const chaseLegal = computeLegalAndBannedMoves19(
      chaseBoard,
      'chinese',
      new Set([chaseBoard.hash, afterChase.hash]),
    ).legal;
    expect(findNoviceChaseAtariMove19(chaseBoard, () => 0, chaseLegal)).toBe(legalChase);

    // Build analysis where banned capturePt dominates EVERY policy/move list
    const safePt = coordToPt('Q16')!;
    const policy = new Float32Array(AREA + 1);
    const humanPolicy = new Float32Array(AREA + 1);
    policy[captureFlat] = 0.99;
    policy[toFlatIndex(safePt)] = 0.01;
    humanPolicy[captureFlat] = 0.99;
    humanPolicy[toFlatIndex(safePt)] = 0.01;

    const analysis = makeAnalysis({
      toPlay: BLACK,
      visits: 100,
      moves: [
        { move: capturePt, visits: 90, winrate: 0.9, blackWinrate: 0.9, blackScoreLead: 20, prior: 0.99, pv: [] },
        { move: safePt, visits: 10, winrate: 0.5, blackWinrate: 0.5, blackScoreLead: 0, prior: 0.01, pv: [] },
      ],
      policy,
      humanPolicy,
    });

    // Domestic beginner (20k / 15k) with legalMask AND post-check fallback
    for (const kyu of [20, 15]) {
      expect(selectDomesticBeginnerMove19(b, kyu, humanPolicy, () => 0.01, cnLegal)).not.toBe(
        capturePt,
      );
      expect(
        selectBotMoveForKyu19({ board: b, komi: 7.5, kyu, analysis, rand: () => 0.01, legalMask: cnLegal }),
      ).not.toBe(capturePt);
      expect(
        selectBotMoveForKyu19({
          board: b,
          komi: 7.5,
          kyu,
          analysis,
          rand: () => 0.01,
          ruleset: 'chinese',
          seenHashes,
        }),
      ).not.toBe(capturePt);
    }

    // Human dual-net (5k / 1d) with legalMask AND post-check fallback
    for (const kyu of [5, 0]) {
      expect(
        selectBotMoveForKyu19({ board: b, komi: 7.5, kyu, analysis, rand: () => 0.01, legalMask: cnLegal }),
      ).toBe(safePt);
      expect(
        selectBotMoveForKyu19({
          board: b,
          komi: 7.5,
          kyu,
          analysis,
          rand: () => 0.01,
          ruleset: 'chinese',
          seenHashes,
        }),
      ).toBe(safePt);
    }

    // High-dan (5d) & single-net fallback (no humanPolicy)
    expect(
      selectBotMoveForKyu19({ board: b, komi: 7.5, kyu: -4, analysis, legalMask: cnLegal }),
    ).toBe(safePt);
    expect(
      selectBotMoveForKyu19({
        board: b,
        komi: 7.5,
        kyu: -4,
        analysis,
        ruleset: 'chinese',
        seenHashes,
      }),
    ).toBe(safePt);
    const singleNetAnalysis = { ...analysis, humanPolicy: undefined };
    expect(
      selectBotMoveForKyu19({
        board: b,
        komi: 7.5,
        kyu: 5,
        analysis: singleNetAnalysis,
        rand: () => 0.01,
        legalMask: cnLegal,
      }),
    ).toBe(safePt);

    // MctsSearch19 exposes rootLegalMask directly matching Chinese superko legality
    const search = new MctsSearch19(
      { board: b, seenHashes, history: [{ move: PASS, color: BLACK, board: b.clone() }] },
      {
        komi: 7.5,
        ruleset: 'chinese',
        evaluator: {
          maxBatch: 8,
          evaluatePositions: async (items) => items.map(() => makeEvalOutput({ topFlat: captureFlat })),
        },
      },
    );
    await search.runPlayouts(1);
    expect(search.rootLegalMask?.[captureFlat]).toBe(0);

    // Japanese rules still allow the move when only Chinese positional superko banned it
    expect(
      selectBotMoveForKyu19({
        board: b,
        komi: 6.5,
        kyu: 5,
        analysis,
        rand: () => 0.01,
        ruleset: 'japanese',
        seenHashes,
      }),
    ).toBe(capturePt);
  });

  it('distinguishes banned, prev, and prevPrev in eval cache keys and prevents false BatchedNetEvaluator19 hits', async () => {
    const b = new Board19();
    const bannedPt = coordToPt('C3')!;
    const bannedFlat = toFlatIndex(bannedPt);
    const noBanned = new Uint8Array(AREA);
    const withBanned = new Uint8Array(AREA);
    withBanned[bannedFlat] = 1;

    // Build two distinct previous board snapshots that differ in a laddered stone:
    // White at (0,0) with Black at (1,0), (1,1), (0,2) -> (0,0) has 1 liberty (0,1) which is suicide, so laddered!
    const ladderBoard = new Board19();
    ladderBoard.toPlay = WHITE;
    ladderBoard.play(pt(0, 0));
    ladderBoard.toPlay = BLACK;
    ladderBoard.play(pt(1, 0));
    ladderBoard.toPlay = BLACK;
    ladderBoard.play(pt(1, 1));
    ladderBoard.toPlay = BLACK;
    ladderBoard.play(pt(0, 2));
    const ladderPt = toFlatIndex(pt(0, 0));

    const prevEmpty = { stones: new Board19().toFlatStones(), ko: -1, hash: '0,0' };
    const prevLadder = {
      stones: ladderBoard.toFlatStones(),
      ko: -1,
      hash: `${ladderBoard.hashA},${ladderBoard.hashB}`,
    };

    const basePos = {
      stones: b.toFlatStones(),
      ko: -1,
      pla: BLACK,
      recent: [
        { move: toFlatIndex(coordToPt('D4')!), color: BLACK },
        { move: toFlatIndex(coordToPt('Q16')!), color: WHITE },
      ],
      komi: 7.5,
      ruleset: 'chinese' as const,
    };

    // Verify fillInputsV7_19 actually encodes banned (ch 6), prev ladder (ch 15), and prevPrev ladder (ch 16)
    const spA = new Float32Array(AREA * SPATIAL_CHANNELS);
    const glA = new Float32Array(GLOBAL_CHANNELS);
    const spB = new Float32Array(AREA * SPATIAL_CHANNELS);
    const glB = new Float32Array(GLOBAL_CHANNELS);
    fillInputsV7_19({ ...basePos, banned: noBanned, prev: prevEmpty, prevPrev: prevEmpty }, spA, glA);
    fillInputsV7_19({ ...basePos, banned: withBanned, prev: prevEmpty, prevPrev: prevEmpty }, spB, glB);
    expect(spA[bannedFlat * SPATIAL_CHANNELS + 6]).toBe(0);
    expect(spB[bannedFlat * SPATIAL_CHANNELS + 6]).toBe(1);

    const spPrev = new Float32Array(AREA * SPATIAL_CHANNELS);
    fillInputsV7_19({ ...basePos, banned: noBanned, prev: prevLadder, prevPrev: prevEmpty }, spPrev, glB);
    expect(spPrev[ladderPt * SPATIAL_CHANNELS + 15]).toBe(1);

    const spPrevPrev = new Float32Array(AREA * SPATIAL_CHANNELS);
    fillInputsV7_19(
      { ...basePos, banned: noBanned, prev: prevEmpty, prevPrev: prevLadder },
      spPrevPrev,
      glB,
    );
    expect(spPrevPrev[ladderPt * SPATIAL_CHANNELS + 16]).toBe(1);

    // Keys must differ for banned, prev, and prevPrev
    const keyBase = buildEvalCacheKey19({
      hashA: b.hashA,
      hashB: b.hashB,
      pla: BLACK,
      ko: -1,
      ruleset: 'chinese',
      effectiveKomi: 7.5,
      recent: basePos.recent,
      banned: noBanned,
      prev: prevEmpty,
      prevPrev: prevEmpty,
    });
    const keyBanned = buildEvalCacheKey19({
      hashA: b.hashA,
      hashB: b.hashB,
      pla: BLACK,
      ko: -1,
      ruleset: 'chinese',
      effectiveKomi: 7.5,
      recent: basePos.recent,
      banned: withBanned,
      prev: prevEmpty,
      prevPrev: prevEmpty,
    });
    const keyPrev = buildEvalCacheKey19({
      hashA: b.hashA,
      hashB: b.hashB,
      pla: BLACK,
      ko: -1,
      ruleset: 'chinese',
      effectiveKomi: 7.5,
      recent: basePos.recent,
      banned: noBanned,
      prev: prevLadder,
      prevPrev: prevEmpty,
    });
    const keyPrevPrev = buildEvalCacheKey19({
      hashA: b.hashA,
      hashB: b.hashB,
      pla: BLACK,
      ko: -1,
      ruleset: 'chinese',
      effectiveKomi: 7.5,
      recent: basePos.recent,
      banned: noBanned,
      prev: prevEmpty,
      prevPrev: prevLadder,
    });

    expect(new Set([keyBase, keyBanned, keyPrev, keyPrevPrev]).size).toBe(4);

    // BatchedNetEvaluator19 must NOT falsely reuse cached results across any of these differences
    const evaluateBatch = vi.fn(async (_s: Float32Array, _g: Float32Array, toPlays: Array<1 | 2>) =>
      toPlays.map(() => makeEvalOutput()),
    );
    const ev = new BatchedNetEvaluator19({ evaluateBatch }, 1, 64);

    await ev.evaluatePositions([
      { pos: { ...basePos, banned: noBanned, prev: prevEmpty, prevPrev: prevEmpty }, key: keyBase },
    ]);
    await ev.evaluatePositions([
      { pos: { ...basePos, banned: withBanned, prev: prevEmpty, prevPrev: prevEmpty }, key: keyBanned },
    ]);
    await ev.evaluatePositions([
      { pos: { ...basePos, banned: noBanned, prev: prevLadder, prevPrev: prevEmpty }, key: keyPrev },
    ]);
    await ev.evaluatePositions([
      { pos: { ...basePos, banned: noBanned, prev: prevEmpty, prevPrev: prevLadder }, key: keyPrevPrev },
    ]);
    expect(evaluateBatch).toHaveBeenCalledTimes(4);
  });
});
