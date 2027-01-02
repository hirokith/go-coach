/**
 * 19×19 按国内标准级段位（25级 ~ 6段）选点与本土化拟人行为策略（不依赖 @tensorflow/tfjs）
 */
import { type GoRuleset, usesPositionalSuperko } from '../../shared/rules';
import {
  AREA,
  BLACK,
  type Board19,
  D4,
  EMPTY,
  N,
  PASS,
  POINTS,
  pt,
  ptX,
  ptY,
  type StoneNumColor,
  toFlatIndex,
  WHITE,
} from '../core/board19';
import type { PositionAnalysis19 } from '../core/explain19';
import { getRankBotParams } from '../core/rankLadder';
import { ENDGAME_POLICY_TUNING, MOVE_POLICY_TUNING } from './aiTuning';
import {
  assessCountingReadiness19,
  canAllowAiPass19,
  type CountingReadiness19,
  findOneLibReflexMove19,
  isMeaningfulNonPassMove19,
  isTerritorySettledForPass19,
  selectMeaningfulNonPassAlternative19,
} from './endgamePolicy19';
import { computeLegalAndBannedMoves19 } from './evaluator19';
import { PASS_FLAT } from './features19';

const sign = (c: StoneNumColor): number => (c === BLACK ? 1 : -1);

/**
 * 国内吃子入门期（13级~22级）最典型的“见二气就追着叫吃”习性（哪怕打吃方向笨拙是俗手）
 */
export function findNoviceChaseAtariMove19(
  board: Board19,
  rand: () => number,
  legalMask?: Uint8Array,
): number | null {
  const T = MOVE_POLICY_TUNING;
  const me = board.toPlay;
  const opp: StoneNumColor = me === BLACK ? WHITE : BLACK;
  const seenHeads = new Set<number>();
  const atariSpots: number[] = [];

  for (let i = 0; i < AREA; i++) {
    const p = POINTS[i]!;
    if (board.color[p] !== opp) continue;
    const h = board.head[p]!;
    if (seenHeads.has(h)) continue;
    seenHeads.add(h);

    const libs = board.chainLibs(p);
    if (libs.length !== T.noviceChaseTargetLibs) continue;
    for (const lp of libs) {
      if (
        board.isLegal(lp, me) &&
        (!legalMask || legalMask[toFlatIndex(lp)]) &&
        board.libsAfter(lp, me, 3) >= T.noviceChaseMinLibsAfter
      ) {
        atariSpots.push(lp);
      }
    }
  }

  if (atariSpots.length === 0) return null;
  if (board.lastMove !== PASS) {
    const lx = ptX(board.lastMove);
    const ly = ptY(board.lastMove);
    atariSpots.sort(
      (a, b) =>
        Math.abs(ptX(a) - lx) + Math.abs(ptY(a) - ly) - (Math.abs(ptX(b) - lx) + Math.abs(ptY(b) - ly)),
    );
    if (Math.abs(ptX(atariSpots[0]!) - lx) + Math.abs(ptY(atariSpots[0]!) - ly) <= T.noviceChaseLocalMaxDist) {
      return atariSpots[0]!;
    }
  }
  return atariSpots[Math.floor(rand() * atariSpots.length)]!;
}

/**
 * 国内入门~初学级位（25级 ~ 10级）本土化拟真行为模型：
 * - 彻底绕开 KataGo `humanv0` 的 `rank_20k`（KGS 20k 自带现代星小目定式布局，实为国内 9~10级）与 `b18` 跨越 10^6 量级的尖峰先验；
 * - 改用“策略名次钟形分布 (Rank-Order Bell Curve) + 紧盯上一手贴身扭打偏好 + 带漏看率的一气/二气吃子习性”：
 *   - 25级~15级（吃子入门期）：不懂占角拆边与定式，喜欢贴着对方刚下的子扭打追吃，约 32%~66% 概率漏看打吃，常走出凝形/二线/断点；
 *   - 14级~10级（初学围空期）：逐步降低盲目贴靠，名次中心平滑前移，开始学会基本占角与围空。
 */
export function selectDomesticBeginnerMove19(
  board: Board19,
  kyu: number,
  basePolicy: Float32Array | number[],
  rand: () => number,
  legalMask?: Uint8Array,
): number {
  const T = MOVE_POLICY_TUNING;
  const me = board.toPlay;

  // 1. 一气提子/救打吃本能（15级约 68% 概率察觉，20级约 50%，25级约 34%，10级约 86%）
  const reflexMove = findOneLibReflexMove19(board, legalMask);
  if (reflexMove !== null) {
    const attentionProb = Math.max(
      T.noviceReflexMinProb,
      Math.min(T.noviceReflexMaxProb, T.noviceReflexBaseProb - (kyu - T.beginnerMinKyu) * T.noviceReflexSlopePerKyu),
    );
    if (rand() < attentionProb) {
      return reflexMove;
    }
  }

  // 2. 吃子班典型习惯：见到二气敌子总想冲上去叫吃（13级~23级生效）
  if (kyu >= T.noviceChaseMinKyu && kyu <= T.noviceChaseMaxKyu) {
    const chaseProb = kyu >= T.noviceChaseHighKyuCutoff ? T.noviceChaseHighProb : T.noviceChaseLowProb;
    if (rand() < chaseProb) {
      const chasePt = findNoviceChaseAtariMove19(board, rand, legalMask);
      if (chasePt !== null) return chasePt;
    }
  }

  // 3. 收集不自填真眼、不把大块送死的所有合法空点，并按先验排定名次 (0..M-1)，彻底消除 10^6 指数断崖
  const selfAtariMinChain =
    kyu >= T.beginnerSelfAtariHighKyuCutoff ? T.beginnerSelfAtariHighMinChain : T.beginnerSelfAtariLowMinChain;
  const ranked: Array<{ move: number; prob: number }> = [];
  for (let i = 0; i < AREA; i++) {
    const p = POINTS[i]!;
    if (board.color[p] !== EMPTY || !board.isLegal(p, me)) continue;
    if (legalMask && !legalMask[i]) continue;
    if (board.isEyeish(p, me)) continue;
    if (board.isSelfAtari(p, me, selfAtariMinChain)) continue;
    ranked.push({ move: p, prob: basePolicy[i] ?? 0 });
  }

  if (ranked.length === 0) return PASS;
  ranked.sort((a, b) => b.prob - a.prob);

  const targetRank =
    kyu >= T.beginnerTierCutoffKyu
      ? T.beginnerTargetRankHighBase + (kyu - T.beginnerTierCutoffKyu) * T.beginnerTargetRankHighSlope // 15级->58, 20级->100.5, 25级->143
      : T.beginnerTargetRankLowBase + (kyu - T.beginnerMinKyu) * T.beginnerTargetRankLowSlope; // 10级->12, 12级->31, 14级->50
  const sigma =
    kyu >= T.beginnerTierCutoffKyu
      ? T.beginnerSigmaHighBase + (kyu - T.beginnerTierCutoffKyu) * T.beginnerSigmaHighSlope
      : T.beginnerSigmaLowBase + (kyu - T.beginnerMinKyu) * T.beginnerSigmaLowSlope;

  const followStrength = Math.max(
    T.beginnerFollowMin,
    Math.min(T.beginnerFollowMax, (kyu - T.beginnerFollowOffsetKyu) / T.beginnerFollowDivisor),
  );
  const hasLast = board.lastMove !== PASS;
  const lx = hasLast ? ptX(board.lastMove) : 9;
  const ly = hasLast ? ptY(board.lastMove) : 9;

  const weights = new Float64Array(ranked.length);
  let totalW = 0;

  for (let rank = 0; rank < ranked.length; rank++) {
    const p = ranked[rank]!.move;
    const x = ptX(p);
    const y = ptY(p);

    const z = (rank - targetRank) / sigma;
    let w =
      Math.exp(-0.5 * z * z) + (kyu >= T.beginnerFloorHighKyuCutoff ? T.beginnerFloorHigh : T.beginnerFloorLow);

    // 15级~25级显式抑制前 8 名正规星小目/挂角定式点，避免开局连占角部星小目与走标准定式
    if (kyu >= T.beginnerTierCutoffKyu && rank < T.beginnerSuppressTopN) {
      w *= T.beginnerSuppressFactor;
    }

    if (hasLast) {
      const dist = Math.abs(x - lx) + Math.abs(y - ly);
      const boost = T.beginnerFollowDistBoosts[dist];
      if (boost !== undefined && boost > 0) {
        w *= 1 + boost * followStrength;
      }
    }

    if (kyu >= T.beginnerTouchMinKyu) {
      let touchesStone = false;
      for (let d = 0; d < 4; d++) {
        const cq = board.color[p + D4[d]!];
        if (cq === BLACK || cq === WHITE) {
          touchesStone = true;
          break;
        }
      }
      if (touchesStone) w *= 1 + T.beginnerTouchBoost * followStrength;
    }

    if (x === 0 || x === N - 1 || y === 0 || y === N - 1) {
      w *= T.beginnerFirstLinePenalty;
    }

    weights[rank] = w;
    totalW += w;
  }

  if (totalW <= 0) return ranked[Math.min(ranked.length - 1, Math.round(targetRank))]!.move;
  let r = rand() * totalW;
  for (let i = 0; i < ranked.length; i++) {
    r -= weights[i]!;
    if (r <= 0) return ranked[i]!.move;
  }
  return ranked[ranked.length - 1]!.move;
}

/** 判定某落点是否为空旷无棋子相邻的孤立一路点（非官子/死活急所时绝不应在单网兜底中被抽中） */
export function isIsolatedFirstLinePoint19(board: Board19, p: number): boolean {
  const x = ptX(p);
  const y = ptY(p);
  if (x !== 0 && x !== N - 1 && y !== 0 && y !== N - 1) return false;
  for (let dy = -1; dy <= 1; dy++) {
    const ny = y + dy;
    if (ny < 0 || ny >= N) continue;
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dy === 0) continue;
      const nx = x + dx;
      if (nx < 0 || nx >= N) continue;
      const c = board.color[pt(nx, ny)];
      if (c === BLACK || c === WHITE) return false;
    }
  }
  return true;
}

/**
 * 按国内标准级段位（25级 ~ 6段，对齐新博/弈客少儿教学阶梯与野狐等级体系）选择 AI 的实战应手：
 * 1. 国内 25级 ~ 10级（刚入门吃子期 -> 初学围空期）：无论本机是否缓存 `humanv0`，一律走 `selectDomesticBeginnerMove19`
 *    本土新手行为模型（彻底避免 `humanv0` 最低档 `rank_20k` 按欧美 KGS 20k 下出正规星小目布局与定式）；
 * 2. 国内 9级 ~ 2段：使用 KataGo 官方 `humanv0` (rank_18k ~ rank_2k) 真人棋风分布采样；若极端情况缺少 `humanPolicy`，
 *    走“合理候选池 + 孤立一路守卫 + 温度加权采样”干净兜底（彻底移除 KaTrain 全盘随机抽奖 `pick-N`）；
 * 3. 国内 3段 ~ 6段：走深度 MCTS 树搜索访问量择优。
 */
function isPointAllowed(
  board: Board19,
  p: number,
  flatIdx: number,
  legalMask?: Uint8Array,
): boolean {
  return (
    board.color[p] === EMPTY &&
    board.isLegal(p) &&
    (!legalMask || legalMask[flatIdx] === 1)
  );
}

function buildLegalMaskFromBanned(board: Board19, bannedMask: Uint8Array): Uint8Array {
  const legal = new Uint8Array(AREA + 1);
  legal[PASS_FLAT] = 1;
  for (let i = 0; i < AREA; i++) {
    const p = POINTS[i]!;
    if (!bannedMask[i] && board.color[p] === EMPTY && board.isLegal(p)) {
      legal[i] = 1;
    }
  }
  return legal;
}

function selectBotMoveWithMask(
  board: Board19,
  kyu: number,
  analysis: PositionAnalysis19,
  rand: () => number,
  legalMask?: Uint8Array,
): number {
  const E = ENDGAME_POLICY_TUNING;
  const T = MOVE_POLICY_TUNING;
  const params = getRankBotParams(kyu);
  const s = sign(board.toPlay);

  const passMode: 'proactive' | 'reply_to_pass' =
    board.lastMove === PASS ? 'reply_to_pass' : 'proactive';
  let cachedReadiness: CountingReadiness19 | null = null;
  const getReadiness = (): CountingReadiness19 => {
    if (!cachedReadiness) {
      cachedReadiness = assessCountingReadiness19({
        board,
        blackOwnership: analysis.blackOwnership,
        legalMask,
      });
    }
    return cachedReadiness;
  };
  const canPass = (mode: 'proactive' | 'reply_to_pass'): boolean =>
    canAllowAiPass19({ board, mode, readiness: getReadiness() });
  let passShortcutIntercepted = false;
  const finalizeMove = (chosen: number): number => {
    if (chosen !== PASS) {
      if (!passShortcutIntercepted) return chosen;
      if (
        isMeaningfulNonPassMove19({
          board,
          move: chosen,
          legalMask,
          readiness: getReadiness(),
          blackOwnership: analysis.blackOwnership,
        })
      ) {
        return chosen;
      }
      return (
        selectMeaningfulNonPassAlternative19({
          board,
          kyu: params.kyu,
          analysis,
          legalMask,
          readiness: getReadiness(),
        }) ?? PASS
      );
    }
    if (canPass(passMode)) return PASS;
    return (
      selectMeaningfulNonPassAlternative19({
        board,
        kyu: params.kyu,
        analysis,
        legalMask,
        readiness: getReadiness(),
      }) ?? PASS
    );
  };

  const top = analysis.moves[0];
  if (!top || top.move === PASS) {
    return finalizeMove(PASS);
  }
  const passProb = analysis.policy[PASS_FLAT] ?? 0;
  const humanPassProb = analysis.humanPolicy?.[PASS_FLAT] ?? 0;

  // 1. 玩家刚停一手（PASS）：仅在盘面已无重大未定边界、死活未定棋块与战术争夺时才响应 PASS，不机械跟停
  if (board.lastMove === PASS && board.moveCount >= E.replyPassMinMoveCount) {
    if (passProb >= E.replyPassPolicyThreshold || humanPassProb >= E.replyPassHumanPolicyThreshold) {
      if (canPass('reply_to_pass')) return PASS;
      passShortcutIntercepted = true;
    }
    if (
      isTerritorySettledForPass19(
        board,
        analysis.blackOwnership,
        'reply_to_pass',
        legalMask,
        getReadiness(),
      )
    ) {
      return PASS;
    }
  }

  // 2. 官子与单官已全部收完：AI 主动停一手提示终局点目（19 路至少 150 手后，且不凭低阈值 humanPassProb 提前停手）
  if (board.moveCount >= E.proactivePassMinMoveCount) {
    if (passProb >= E.proactivePassPolicyThreshold) {
      if (canPass('proactive')) return PASS;
      passShortcutIntercepted = true;
    }
    if (
      isTerritorySettledForPass19(
        board,
        analysis.blackOwnership,
        'proactive',
        legalMask,
        getReadiness(),
      )
    ) {
      return PASS;
    }
  }

  // 0. 国内 25级 ~ 10级（入门吃子 ~ 初学围空）：优先走本土新手行为模型，绝不被缓存的 humanv0 rank_20k 或 b18 尖峰先验拉高棋力
  if (params.kyu >= T.beginnerMinKyu) {
    const basePol = analysis.humanPolicy ?? analysis.policy;
    return finalizeMove(selectDomesticBeginnerMove19(board, params.kyu, basePol, rand, legalMask));
  }

  // 1. 国内 9级 ~ 2段 双网模式：使用换算后的 humanv0 (rank_18k ~ rank_2k) 真人棋风分布
  if (analysis.humanPolicy && params.kyu >= T.humanDualNetMinKyu) {
    const hp = analysis.humanPolicy;
    const candidates: Array<{ move: number; weight: number }> = [];
    let maxH = 0;
    for (let i = 0; i < AREA; i++) {
      const p = POINTS[i]!;
      if (!isPointAllowed(board, p, i, legalMask)) continue;
      if ((hp[i] ?? 0) > maxH) maxH = hp[i]!;
    }
    const cutoff = maxH * T.humanCutoffRatio;
    const searchedMoves = analysis.moves.filter((m) => m.visits > 0);
    const searchedByMove = new Map(searchedMoves.map((m) => [m.move, m]));
    const bestSearchedLead =
      searchedMoves.length > 0
        ? Math.max(...searchedMoves.map((m) => m.blackScoreLead * s))
        : (top ? top.blackScoreLead : analysis.blackScoreLead) * s;
    const temp =
      params.kyu >= T.humanTempHighKyuCutoff
        ? T.humanTempHighKyu
        : board.moveCount < T.humanTempOpeningMaxMove
          ? T.humanTempOpening
          : T.humanTempMidgame;

    if (maxH > 0) {
      for (let i = 0; i < AREA; i++) {
        const prob = hp[i] ?? 0;
        if (prob < cutoff) continue;
        const p = POINTS[i]!;
        if (!isPointAllowed(board, p, i, legalMask)) continue;
        const searched = searchedByMove.get(p);
        let penalty = 1;
        if (
          params.kyu <= T.humanLossPenaltyMaxKyu &&
          searched &&
          searched.visits > 0 &&
          searchedMoves.length >= T.humanLossPenaltyMinSearched
        ) {
          const loss = Math.max(0, bestSearchedLead - searched.blackScoreLead * s);
          penalty = Math.exp(-loss / T.humanLossPenaltyScale);
        }
        candidates.push({ move: p, weight: Math.pow(prob, 1 / temp) * penalty });
      }
    }

    if (candidates.length > 0) {
      const totalW = candidates.reduce((sum, c) => sum + c.weight, 0);
      if (totalW > 0) {
        let r = rand() * totalW;
        for (const c of candidates) {
          r -= c.weight;
          if (r <= 0) return finalizeMove(c.move);
        }
        return finalizeMove(candidates[0]!.move);
      }
    }
  }

  // 2. 高段位（国内 3段 ~ 6段，kyu <= -2）：走深度 MCTS 搜索着法
  if (params.kyu <= T.highDanMaxKyu && analysis.moves.length >= 1) {
    const nonPass = analysis.moves.filter(
      (m) => m.move !== PASS && isPointAllowed(board, m.move, toFlatIndex(m.move), legalMask),
    );
    if (nonPass.length === 0) return finalizeMove(PASS);
    if (params.kyu <= T.greedyHighDanMaxKyu) return finalizeMove(nonPass[0]!.move);
    const topV = nonPass[0]!.visits;
    const pool = nonPass.filter((m) => m.visits >= topV * T.highDanPoolMinVisitRatio);
    const weights = pool.map((m) => Math.pow(m.visits, 1 / T.highDanVisitTemp));
    let r = rand() * weights.reduce((a, b) => a + b, 0);
    for (let i = 0; i < pool.length; i++) {
      r -= weights[i]!;
      if (r <= 0) return finalizeMove(pool[i]!.move);
    }
    return finalizeMove(pool[0]!.move);
  }

  // 3. 单网极端兜底（-1 <= kyu <= 9）：合理候选池 + 孤立一路守卫 + 温度加权采样（绝不从全盘低先验废点均匀抽奖）
  const legalPolicyMoves: Array<{ move: number; prob: number }> = [];
  for (let i = 0; i < AREA; i++) {
    const pr = analysis.policy[i] ?? 0;
    const p = POINTS[i]!;
    if (pr > 0 && isPointAllowed(board, p, i, legalMask)) {
      legalPolicyMoves.push({ move: p, prob: pr });
    }
  }
  legalPolicyMoves.sort((a, b) => b.prob - a.prob);
  if (legalPolicyMoves.length === 0) return finalizeMove(PASS);

  const first = legalPolicyMoves[0]!;
  if (passProb > first.prob && board.moveCount > T.fallbackPassMinMoveCount) {
    if (canPass(passMode)) return PASS;
    passShortcutIntercepted = true;
  }

  const maxPool = Math.max(
    T.fallbackPoolMin,
    Math.min(T.fallbackPoolMax, T.fallbackPoolBase + Math.max(0, params.kyu) * T.fallbackPoolPerKyu),
  );
  const probCutoff = Math.max(first.prob * T.fallbackProbCutoffRatio, T.fallbackProbCutoffFloor);
  const filteredPool = legalPolicyMoves
    .slice(0, maxPool)
    .filter(
      (m) =>
        m.prob >= probCutoff &&
        !(isIsolatedFirstLinePoint19(board, m.move) && m.prob < T.fallbackIsolatedFirstLineMaxProb),
    );
  const safeFallback = legalPolicyMoves.filter(
    (m) => !(isIsolatedFirstLinePoint19(board, m.move) && m.prob < T.fallbackIsolatedFirstLineMaxProb),
  );
  const basePool =
    filteredPool.length > 0
      ? filteredPool
      : safeFallback.length > 0
        ? safeFallback.slice(0, T.fallbackSafeSlice)
        : legalPolicyMoves.slice(0, T.fallbackSafeSlice);
  const pool =
    board.moveCount > T.fallbackPassMinMoveCount && passProb >= probCutoff && canPass(passMode)
      ? [...basePool, { move: PASS, prob: passProb }]
      : basePool;
  const temp = Math.max(
    T.fallbackTempMin,
    Math.min(T.fallbackTempMax, T.fallbackTempBase + Math.max(0, params.kyu) * T.fallbackTempPerKyu),
  );
  const weights = pool.map((m) => Math.pow(m.prob, 1 / temp));
  let r = rand() * weights.reduce((sum, w) => sum + w, 0);
  for (let i = 0; i < pool.length; i++) {
    r -= weights[i]!;
    if (r <= 0) return finalizeMove(pool[i]!.move);
  }
  return finalizeMove(pool[0]!.move);
}

export function selectBotMoveForKyu19(args: {
  board: Board19;
  komi: number;
  kyu: number;
  analysis: PositionAnalysis19;
  rand?: () => number;
  legalMask?: Uint8Array;
  bannedMask?: Uint8Array;
  ruleset?: GoRuleset;
  seenHashes?: ReadonlySet<number>;
}): number {
  const { board, kyu, analysis, legalMask, bannedMask, ruleset, seenHashes } = args;
  const rand = args.rand ?? Math.random;
  const effectiveLegalMask =
    legalMask ?? (bannedMask ? buildLegalMaskFromBanned(board, bannedMask) : undefined);

  const chosen = selectBotMoveWithMask(board, kyu, analysis, rand, effectiveLegalMask);
  if (
    !effectiveLegalMask &&
    chosen !== PASS &&
    ruleset &&
    seenHashes &&
    usesPositionalSuperko(ruleset)
  ) {
    // 调用方未传入合法掩码时，仅对最终选中手做一次低开销全局同形校验；命中禁着才计算一次合法掩码重选
    const tmp = board.clone();
    tmp.play(chosen);
    if (seenHashes.has(tmp.hash)) {
      const { legal } = computeLegalAndBannedMoves19(board, ruleset, seenHashes, undefined, tmp);
      return selectBotMoveWithMask(board, kyu, analysis, rand, legal);
    }
  }
  return chosen;
}
