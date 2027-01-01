/**
 * 19×19 终局收束、一气提子/救打吃反射、认输与提议点目策略（不依赖 @tensorflow/tfjs）
 */
import {
  AREA,
  BLACK,
  type Board19,
  EMPTY,
  POINTS,
  type StoneNumColor,
  toFlatIndex,
  WHITE,
} from '../core/board19';
import type { PositionAnalysis19 } from '../core/explain19';
import { ENDGAME_POLICY_TUNING, MOVE_POLICY_TUNING, TERRITORY_TUNING } from './aiTuning';

const sign = (c: StoneNumColor): number => (c === BLACK ? 1 : -1);

/**
 * 初学者（10级~25级）及终局收束检测共用的“一气提子/救打吃”本能反射（无任何二步以上算路）
 */
export function findOneLibReflexMove19(
  board: Board19,
  legalMask?: Uint8Array,
): number | null {
  const me = board.toPlay;
  const opp: StoneNumColor = me === BLACK ? WHITE : BLACK;
  const seenHeads = new Set<number>();
  let bestCapturePt: number | null = null;
  let bestCaptureSize = 0;
  let bestSavePt: number | null = null;
  let bestSaveSize = 0;

  for (let i = 0; i < AREA; i++) {
    const p = POINTS[i]!;
    const c = board.color[p];
    if (c !== BLACK && c !== WHITE) continue;
    const h = board.head[p]!;
    if (seenHeads.has(h)) continue;
    seenHeads.add(h);
    if (!board.inAtari(h)) continue;

    const libPt = board.atariLib(h);
    if (!board.isLegal(libPt, me)) continue;
    if (legalMask && !legalMask[toFlatIndex(libPt)]) continue;
    const sz = board.size[h]!;

    if (c === opp && sz > bestCaptureSize) {
      bestCaptureSize = sz;
      bestCapturePt = libPt;
    } else if (
      c === me &&
      sz >= MOVE_POLICY_TUNING.noviceSaveMinChainSize &&
      sz > bestSaveSize &&
      board.libsAfter(libPt, me, 3) >= MOVE_POLICY_TUNING.noviceSaveMinLibsAfter
    ) {
      bestSaveSize = sz;
      bestSavePt = libPt;
    }
  }

  return bestCapturePt ?? bestSavePt;
}

/**
 * 判断盘面边界与单官是否已收束完毕、适合停一手进入点目：
 * - 若仍存在一气提子或救打吃战术，返回 false；
 * - 'proactive'（AI 主动停一手）：要求手数 >= 150，且所有合法非自眼空点的归属度均已高度明确（|ownership| >= 0.74），即无未定边界也无公共单官；
 * - 'reply_to_pass'（玩家已先停一手，AI 判断是否响应停一手终局）：不论 AI 当前领先或落后，只要无死活未定的边界争夺点（|ownership| < 0.62，且 |ownership| < 0.35 的纯单官不超过 2 个），即礼貌响应 PASS 结束对局。
 */
export function isTerritorySettledForPass19(
  board: Board19,
  blackOwnership: Float32Array | number[],
  mode: 'proactive' | 'reply_to_pass',
  legalMask?: Uint8Array,
): boolean {
  const T = ENDGAME_POLICY_TUNING;
  if (findOneLibReflexMove19(board, legalMask) !== null) return false;
  if (mode === 'proactive' && board.moveCount < T.proactivePassMinMoveCount) return false;
  if (mode === 'reply_to_pass' && board.moveCount < T.replyPassMinMoveCount) return false;

  const me = board.toPlay;
  let unsettledCount = 0;
  let semiNeutralCount = 0;

  for (let i = 0; i < AREA; i++) {
    const p = POINTS[i]!;
    if (board.color[p] !== EMPTY || !board.isLegal(p, me)) continue;
    if (legalMask && !legalMask[i]) continue;
    if (board.isEyeish(p, me)) continue;

    const ownAbs = Math.abs(blackOwnership[i] ?? 0);
    if (mode === 'proactive') {
      if (ownAbs < T.proactiveEmptySettledThreshold) return false;
    } else {
      if (ownAbs < T.replySemiNeutralThreshold) {
        semiNeutralCount++;
        if (semiNeutralCount > T.replyMaxSemiNeutralPoints) return false;
      } else if (ownAbs < T.replyUnsettledThreshold) {
        unsettledCount++;
        if (unsettledCount > 0) return false;
      }
    }
  }

  // 检查盘面上是否仍有归属高度摇摆（|avgOwn| < 0.48）的死活未定棋块
  const seenHeads = new Set<number>();
  for (let i = 0; i < AREA; i++) {
    const p = POINTS[i]!;
    const c = board.color[p];
    if (c !== BLACK && c !== WHITE) continue;
    const h = board.head[p]!;
    if (seenHeads.has(h)) continue;
    seenHeads.add(h);
    const stones = board.chainStones(p);
    if (stones.length < 2) continue;
    let sum = 0;
    for (const sp of stones) sum += blackOwnership[toFlatIndex(sp)] ?? 0;
    const avgAbs = Math.abs(sum / stones.length);
    if (avgAbs < T.settledChainOwnershipThreshold) return false;
  }

  return true;
}

/** 计算全盘 361 个交叉点中，归属已明确（|ownership| >= threshold）的比例（0..1） */
export function computeSettledOwnershipRatio19(
  blackOwnership: Float32Array | number[] | undefined,
  threshold: number = TERRITORY_TUNING.settledOwnershipThreshold,
): number {
  if (!blackOwnership || blackOwnership.length < AREA) return 0;
  let settled = 0;
  for (let i = 0; i < AREA; i++) {
    if (Math.abs(blackOwnership[i] ?? 0) >= threshold) settled++;
  }
  return settled / AREA;
}

/** 大局已定判定：按手数、AI 胜率与目差阈值判断是否已大幅落后 */
function isGameDecidedAgainstAi19(
  board: Board19,
  analysis: PositionAnalysis19,
  minMoveCount: number,
  minDeficitPts: number,
): boolean {
  if (board.moveCount < minMoveCount) return false;
  const aiWinrate = board.toPlay === BLACK ? analysis.blackWinrate : 1 - analysis.blackWinrate;
  const aiLead = analysis.blackScoreLead * sign(board.toPlay);
  return aiWinrate < ENDGAME_POLICY_TUNING.decidedWinrateThreshold && aiLead <= -minDeficitPts;
}

/** 中高段位（2级 ~ 6段）120 手后大局已定时投子认输，避免无意义的垃圾时间 */
export function shouldAiResign19(args: {
  board: Board19;
  kyu: number;
  analysis: PositionAnalysis19;
}): boolean {
  const T = ENDGAME_POLICY_TUNING;
  return (
    args.kyu <= T.resignMaxKyu &&
    isGameDecidedAgainstAi19(args.board, args.analysis, T.resignMinMoveCount, T.resignMinDeficitPts)
  );
}

/**
 * 初中级（25级 ~ 3级）大局已定时不认输，而是停一手提议点目，让学棋者照样走完数子结算；
 * 要求手数 >= 160、落后 >= 45 目且全盘明确归属占比 >= 70%，避免大片空白时提前停手。
 * 每条分支只提议一次：对手拒绝继续下后，AI 恢复正常应对。
 */
export function shouldAiRequestCounting19(args: {
  board: Board19;
  kyu: number;
  analysis: PositionAnalysis19;
  aiHasPassed: boolean;
}): boolean {
  const T = ENDGAME_POLICY_TUNING;
  if (args.kyu <= T.resignMaxKyu || args.aiHasPassed) return false;
  if (!isGameDecidedAgainstAi19(args.board, args.analysis, T.countingMinMoveCount, T.countingMinDeficitPts)) {
    return false;
  }
  return (
    computeSettledOwnershipRatio19(args.analysis.blackOwnership, TERRITORY_TUNING.settledOwnershipThreshold) >=
    T.countingMinSettledRatio
  );
}
