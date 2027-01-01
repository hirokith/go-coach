/**
 * 19×19 整盘高速一阶扫描与实时落子极速四路并批读盘（不依赖 @tensorflow/tfjs）
 */
import { type GoRuleset, isTerritoryRuleset } from '../../shared/rules';
import {
  AREA,
  BLACK,
  Board19,
  fromFlatIndex,
  PASS,
  type StoneNumColor,
  toFlatIndex,
  WHITE,
} from '../core/board19';
import type { CandidateMoveAnalysis, FourWayReads19, PositionAnalysis19 } from '../core/explain19';
import { computeWhiteBonusScoreTerritory } from '../core/scoring';
import type { PositionRecipe19 } from '../core/sgf';
import { QUICK_READS_TUNING } from './aiTuning';
import {
  buildDirectNetEvalRequest19,
  buildEvalCacheKey19,
  buildPositionFromRecipe19,
  type BuiltRecipeState19,
  computeLegalAndBannedMoves19,
  type DirectNetEvalRequest19,
  type NetEvalOutput19,
  type PositionEvaluator19,
} from './evaluator19';
import { type KataInputPosition19, PASS_FLAT } from './features19';
import { maskedPolicySoftmax } from './policyMath';
import type { WinratePoint19 } from './territory19';

const sign = (c: StoneNumColor): number => (c === BLACK ? 1 : -1);

export interface FastCruxCandidate19 {
  moveNum: number; // 1-indexed move along recipe.moves
  mover: StoneNumColor;
  move: number;
  estimatedPtLoss: number;
  wrLoss: number;
  bestMovePrior: number;
}

export interface ScanGameCruxResult19 {
  candidates: FastCruxCandidate19[];
  curve: WinratePoint19[];
}

/**
 * 整盘胜率曲线高速批量一阶扫描（Batch = 8 GPU 并行）：
 * 一次遍历全谱所有局面（相邻着法复用前后局面评估），2~3 秒内同时产出全谱逐手胜率走势曲线与全场最大胜负波动手。
 */
export async function scanGameCrux19(args: {
  recipe: PositionRecipe19;
  evaluator: PositionEvaluator19;
  targetColor: StoneNumColor | 'both';
  onProgress?: (completed: number, total: number) => void;
  shouldAbort?: () => boolean;
  beforeBatch?: () => Promise<number | void>;
}): Promise<ScanGameCruxResult19> {
  const T = QUICK_READS_TUNING;
  const { recipe, evaluator, targetColor, onProgress, shouldAbort, beforeBatch } = args;
  const built = buildPositionFromRecipe19(recipe);
  const totalMoves = recipe.moves.length;
  if (totalMoves === 0) return { candidates: [], curve: [] };

  const snaps = built.history.map((h) => ({
    stones: h.board.toFlatStones(),
    ko: h.board.ko ? toFlatIndex(h.board.ko) : -1,
    pla: h.board.toPlay,
    hashA: h.board.hashA,
    hashB: h.board.hashB,
    hash: `${h.board.hashA},${h.board.hashB}`,
    board: h.board,
  }));

  const reqs: DirectNetEvalRequest19[] = [];
  const tmpBoard = new Board19();
  const seenSoFar = new Set<number>();

  for (let idx = 0; idx < snaps.length; idx++) {
    const cur = snaps[idx]!;
    seenSoFar.add(cur.board.hash);
    const ruleset: GoRuleset = recipe.ruleset ?? 'chinese';
    const { legal, banned, bannedKey } = computeLegalAndBannedMoves19(
      cur.board,
      ruleset,
      seenSoFar,
      undefined,
      tmpBoard,
    );

    const tailStart = Math.max(1, idx - 5);
    const tail: Array<{ move: number; color: StoneNumColor }> = [];
    for (let t = tailStart; t <= idx; t++) {
      const hm = built.history[t]!;
      tail.push({ move: toFlatIndex(hm.move), color: hm.color });
    }

    const prev = idx >= 1 ? snaps[idx - 1] : undefined;
    const prevPrev = idx >= 2 ? snaps[idx - 2] : undefined;
    const effectiveKomi = isTerritoryRuleset(ruleset)
      ? recipe.komi + computeWhiteBonusScoreTerritory(cur.board)
      : recipe.komi;
    const key = buildEvalCacheKey19({
      hashA: cur.hashA,
      hashB: cur.hashB,
      pla: cur.pla,
      ko: cur.ko,
      ruleset,
      effectiveKomi,
      recent: tail,
      bannedKey,
      prev,
      prevPrev,
    });
    reqs.push({
      pos: {
        stones: cur.stones,
        ko: cur.ko,
        pla: cur.pla,
        recent: tail,
        komi: effectiveKomi,
        ruleset,
        banned,
        prev,
        prevPrev,
      },
      key,
      legal,
    });
  }

  const evalOutputs: NetEvalOutput19[] = new Array(reqs.length);
  const chunkSize = Math.max(T.scanMinChunkSize, evaluator.maxBatch);
  for (let start = 0; start < reqs.length; start += chunkSize) {
    if (shouldAbort?.()) break;
    if (beforeBatch) {
      await beforeBatch();
      if (shouldAbort?.()) break;
    }
    const slice = reqs.slice(start, start + chunkSize);
    const chunkRes = await evaluator.evaluatePositions(
      slice.map((r) => ({ pos: r.pos, key: r.key })),
    );
    chunkRes.forEach((out, offset) => {
      evalOutputs[start + offset] = out;
    });
    onProgress?.(Math.min(totalMoves, start + slice.length), totalMoves);
  }

  const curve: WinratePoint19[] = [];
  for (let idx = 0; idx < evalOutputs.length; idx++) {
    const out = evalOutputs[idx];
    if (!out) continue;
    const bw = out.blackWinProb + out.noResultProb * 0.5;
    curve.push({
      moveNum: idx,
      blackWinratePct: +(bw * 100).toFixed(1),
      blackScoreLead: +out.blackScoreLead.toFixed(1),
    });
  }

  const candidates: FastCruxCandidate19[] = [];
  for (let k = 1; k <= totalMoves; k++) {
    const beforeOut = evalOutputs[k - 1];
    const afterOut = evalOutputs[k];
    if (!beforeOut || !afterOut) continue;

    const [mv, mover] = recipe.moves[k - 1]!;
    if (targetColor !== 'both' && mover !== targetColor) continue;
    if (mv === PASS) continue;

    const s = sign(mover);
    const beforeSideLead = beforeOut.blackScoreLead * s;
    const afterSideLead = afterOut.blackScoreLead * s;
    const beforeSideWr =
      mover === BLACK
        ? beforeOut.blackWinProb + beforeOut.noResultProb * 0.5
        : beforeOut.blackLossProb + beforeOut.noResultProb * 0.5;
    const afterSideWr =
      mover === BLACK
        ? afterOut.blackWinProb + afterOut.noResultProb * 0.5
        : afterOut.blackLossProb + afterOut.noResultProb * 0.5;

    const ptLoss = Math.max(0, +(beforeSideLead - afterSideLead).toFixed(1));
    const wrLoss = Math.max(0, beforeSideWr - afterSideWr);
    if (ptLoss < T.scanMinPtLoss && wrLoss < T.scanMinWrLoss) continue;

    const probs = maskedPolicySoftmax(beforeOut.policyLogits, reqs[k - 1]!.legal);
    let bestMovePrior: number = T.scanDefaultBestPrior;
    for (let i = 0; i < AREA; i++) {
      if ((probs[i] ?? 0) > bestMovePrior) bestMovePrior = probs[i]!;
    }

    candidates.push({
      moveNum: k,
      mover,
      move: mv,
      estimatedPtLoss: ptLoss,
      wrLoss,
      bestMovePrior,
    });
  }

  candidates.sort(
    (a, b) =>
      b.estimatedPtLoss + b.wrLoss * T.scanWrLossWeight - (a.estimatedPtLoss + a.wrLoss * T.scanWrLossWeight),
  );
  return { candidates, curve };
}

function pickTopPolicyFlatMove(probs: Float32Array, legal: Uint8Array): number {
  let bestBoardIdx = -1;
  let bestBoardProb = -1;
  for (let i = 0; i < AREA; i++) {
    if (!legal[i]) continue;
    const pr = probs[i] ?? 0;
    if (pr > bestBoardProb) {
      bestBoardProb = pr;
      bestBoardIdx = i;
    }
  }
  const passProb = probs[PASS_FLAT] ?? 0;
  if (
    bestBoardIdx < 0 ||
    (passProb > QUICK_READS_TUNING.fastTopPolicyPassThreshold && passProb > bestBoardProb)
  ) {
    return PASS_FLAT;
  }
  return bestBoardIdx;
}

function netOutputToPositionAnalysis19(args: {
  toPlay: StoneNumColor;
  out: NetEvalOutput19;
  legal: Uint8Array;
  humanPolicy?: Float32Array;
  overrideMoves?: Map<number, { blackWinrate: number; blackScoreLead: number; pv: number[] }>;
  maxCandidates?: number;
}): PositionAnalysis19 {
  const {
    toPlay,
    out,
    legal,
    humanPolicy,
    overrideMoves,
    maxCandidates = QUICK_READS_TUNING.fastFourWayMaxCandidates,
  } = args;
  const probs = maskedPolicySoftmax(out.policyLogits, legal);
  const rootBw = out.blackWinProb + out.noResultProb * 0.5;
  const rootLead = out.blackScoreLead;

  const order: number[] = [];
  for (let i = 0; i <= AREA; i++) {
    if (legal[i]) order.push(i);
  }
  order.sort((a, b) => (probs[b] ?? 0) - (probs[a] ?? 0));

  const moves: CandidateMoveAnalysis[] = [];
  for (let i = 0; i < Math.min(maxCandidates, order.length); i++) {
    const fm = order[i]!;
    const pt = fromFlatIndex(fm);
    const ov = overrideMoves?.get(pt);
    const bw = ov ? ov.blackWinrate : rootBw;
    const lead = ov ? ov.blackScoreLead : rootLead;
    const pr = probs[fm] ?? 0;
    moves.push({
      move: pt,
      visits: Math.max(1, Math.round(pr * QUICK_READS_TUNING.fastFourWayPriorVisitScale)),
      winrate: toPlay === BLACK ? bw : 1 - bw,
      blackWinrate: bw,
      blackScoreLead: lead,
      prior: pr,
      ...(humanPolicy ? { humanPrior: humanPolicy[fm] } : {}),
      pv: ov ? ov.pv : [],
    });
  }

  return {
    toPlay,
    visits: 1,
    blackWinrate: rootBw,
    blackScoreLead: rootLead,
    blackOwnership: out.blackOwnership,
    moves,
    policy: probs,
    ...(humanPolicy ? { humanPolicy } : {}),
  };
}

/**
 * 实时落子极速四路并批读盘：
 * - 第 1 个 GPU Batch（1 次前向传播同时算完 `[before, after, threat, baseline]` 4 个局面，约 35~45ms），
 *   并自动将 `after` 写入 `PositionEvaluator19` 缓存供紧随其后的 `bot_move` 0ms 复用；
 * - 若实战着法并非首选点，追加 1 个轻量 1~2 局面同深校准 Batch（同时算出 `bestMove` 落子后 1-ply 价值与应对 PV，消除 0/1-ply 深度差偏差）。
 * 相比旧版串行 216 次 MCTS 访问（约 2.5s），延迟降低约 40 倍，保证右侧单手简评在 AI 落子前即时呈现。
 */
export async function fastAnalyzeFourWay19(args: {
  beforeRecipe: PositionRecipe19;
  move: number;
  evaluator: PositionEvaluator19;
  humanPolicy?: Float32Array;
}): Promise<FourWayReads19> {
  const { beforeRecipe, move, evaluator, humanPolicy } = args;
  const komi = beforeRecipe.komi;
  const ruleset: GoRuleset = beforeRecipe.ruleset ?? 'chinese';
  const beforeBuilt = buildPositionFromRecipe19(beforeRecipe);
  const mover = beforeBuilt.board.toPlay;
  const opp: StoneNumColor = mover === BLACK ? WHITE : BLACK;

  const afterRecipe: PositionRecipe19 = {
    ...beforeRecipe,
    moves: [...beforeRecipe.moves, [move, mover]],
    resetPasses: move === PASS && beforeBuilt.board.passes >= 1,
  };
  const afterBuilt = buildPositionFromRecipe19(afterRecipe);

  const beforeReq = buildDirectNetEvalRequest19(beforeBuilt, komi, ruleset);
  const afterReq = buildDirectNetEvalRequest19(afterBuilt, komi, ruleset);

  let threatBuilt: BuiltRecipeState19 | null = null;
  let baselineBuilt: BuiltRecipeState19 | null = null;
  let threatReq: DirectNetEvalRequest19 | null = null;
  let baselineReq: DirectNetEvalRequest19 | null = null;

  if (move !== PASS) {
    const threatRecipe: PositionRecipe19 = {
      ...afterRecipe,
      moves: [...afterRecipe.moves, [PASS, opp]],
      resetPasses: true,
    };
    const baselineRecipe: PositionRecipe19 = {
      ...beforeRecipe,
      moves: [...beforeRecipe.moves, [PASS, mover]],
      resetPasses: true,
    };
    threatBuilt = buildPositionFromRecipe19(threatRecipe);
    baselineBuilt = buildPositionFromRecipe19(baselineRecipe);
    threatReq = buildDirectNetEvalRequest19(threatBuilt, komi, ruleset);
    baselineReq = buildDirectNetEvalRequest19(baselineBuilt, komi, ruleset);
  }

  const batch1Items = [
    { pos: beforeReq.pos, key: beforeReq.key },
    { pos: afterReq.pos, key: afterReq.key },
    ...(threatReq ? [{ pos: threatReq.pos, key: threatReq.key }] : []),
    ...(baselineReq ? [{ pos: baselineReq.pos, key: baselineReq.key }] : []),
  ];

  const batch1Outs = await evaluator.evaluatePositions(batch1Items);
  const beforeOut = batch1Outs[0]!;
  const afterOut = batch1Outs[1]!;
  const threatOut = threatReq ? batch1Outs[2]! : null;
  const baselineOut = baselineReq ? batch1Outs[threatReq ? 3 : 2]! : null;

  const beforeProbs = maskedPolicySoftmax(beforeOut.policyLogits, beforeReq.legal);
  const afterProbs = maskedPolicySoftmax(afterOut.policyLogits, afterReq.legal);
  const bestFlat = pickTopPolicyFlatMove(beforeProbs, beforeReq.legal);
  const bestMovePt = fromFlatIndex(bestFlat);
  const topReplyFlat = pickTopPolicyFlatMove(afterProbs, afterReq.legal);
  const topReplyPt = fromFlatIndex(topReplyFlat);

  const beforeOverrides = new Map<
    number,
    { blackWinrate: number; blackScoreLead: number; pv: number[] }
  >();
  const afterOverrides = new Map<
    number,
    { blackWinrate: number; blackScoreLead: number; pv: number[] }
  >();

  const afterBw = afterOut.blackWinProb + afterOut.noResultProb * 0.5;
  beforeOverrides.set(move, {
    blackWinrate: afterBw,
    blackScoreLead: afterOut.blackScoreLead,
    pv: topReplyPt !== PASS ? [topReplyPt] : [],
  });

  if (
    bestMovePt !== PASS &&
    bestMovePt !== move &&
    beforeBuilt.board.isLegal(bestMovePt, mover)
  ) {
    const bestAfterRecipe: PositionRecipe19 = {
      ...beforeRecipe,
      moves: [...beforeRecipe.moves, [bestMovePt, mover]],
    };
    const bestAfterBuilt = buildPositionFromRecipe19(bestAfterRecipe);
    const bestAfterReq = buildDirectNetEvalRequest19(bestAfterBuilt, komi, ruleset);

    const followItems: Array<{ pos: KataInputPosition19; key: string }> = [
      { pos: bestAfterReq.pos, key: bestAfterReq.key },
    ];
    let replyAfterReq: DirectNetEvalRequest19 | null = null;
    if (topReplyPt !== PASS && afterBuilt.board.isLegal(topReplyPt, opp)) {
      const replyAfterRecipe: PositionRecipe19 = {
        ...afterRecipe,
        moves: [...afterRecipe.moves, [topReplyPt, opp]],
      };
      const replyAfterBuilt = buildPositionFromRecipe19(replyAfterRecipe);
      replyAfterReq = buildDirectNetEvalRequest19(replyAfterBuilt, komi, ruleset);
      followItems.push({ pos: replyAfterReq.pos, key: replyAfterReq.key });
    }

    const followOuts = await evaluator.evaluatePositions(followItems);
    const bestAfterOut = followOuts[0]!;
    const bestAfterProbs = maskedPolicySoftmax(bestAfterOut.policyLogits, bestAfterReq.legal);
    const bestReplyPt = fromFlatIndex(
      pickTopPolicyFlatMove(bestAfterProbs, bestAfterReq.legal),
    );
    beforeOverrides.set(bestMovePt, {
      blackWinrate: bestAfterOut.blackWinProb + bestAfterOut.noResultProb * 0.5,
      blackScoreLead: bestAfterOut.blackScoreLead,
      pv: bestReplyPt !== PASS ? [bestReplyPt] : [],
    });

    if (replyAfterReq && followOuts[1]) {
      const replyAfterOut = followOuts[1];
      const replyFollowProbs = maskedPolicySoftmax(
        replyAfterOut.policyLogits,
        replyAfterReq.legal,
      );
      const replyFollowPt = fromFlatIndex(
        pickTopPolicyFlatMove(replyFollowProbs, replyAfterReq.legal),
      );
      afterOverrides.set(topReplyPt, {
        blackWinrate: replyAfterOut.blackWinProb + replyAfterOut.noResultProb * 0.5,
        blackScoreLead: replyAfterOut.blackScoreLead,
        pv: replyFollowPt !== PASS ? [replyFollowPt] : [],
      });
    }
  }

  const before = netOutputToPositionAnalysis19({
    toPlay: mover,
    out: beforeOut,
    legal: beforeReq.legal,
    humanPolicy,
    overrideMoves: beforeOverrides,
  });

  const after = netOutputToPositionAnalysis19({
    toPlay: opp,
    out: afterOut,
    legal: afterReq.legal,
    overrideMoves: afterOverrides,
  });

  const threat =
    threatOut && threatReq && threatBuilt
      ? netOutputToPositionAnalysis19({
          toPlay: threatBuilt.board.toPlay,
          out: threatOut,
          legal: threatReq.legal,
        })
      : null;

  const baseline =
    baselineOut && baselineReq && baselineBuilt
      ? netOutputToPositionAnalysis19({
          toPlay: baselineBuilt.board.toPlay,
          out: baselineOut,
          legal: baselineReq.legal,
        })
      : null;

  return { before, after, threat, baseline };
}
