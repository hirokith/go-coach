/**
 * 19×19 终局收束、死子初判、可数子风险评估、一气提子/救打吃反射、认输与提议点目策略（不依赖 @tensorflow/tfjs）
 */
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
  SIZE,
  type StoneNumColor,
  toFlatIndex,
  WHITE,
} from '../core/board19';
import type { PositionAnalysis19 } from '../core/explain19';
import { ENDGAME_POLICY_TUNING, MOVE_POLICY_TUNING, TERRITORY_TUNING } from './aiTuning';

const sign = (c: StoneNumColor): number => (c === BLACK ? 1 : -1);

/** 按棋块平均己方归属度估算死子集合（单一真源，供可数子评估与形势判断共用） */
export function estimateDeadStones19(
  board: Board19,
  blackOwnership: Float32Array | number[],
  threshold: number = TERRITORY_TUNING.deadStoneOwnershipThreshold,
): Set<number> {
  const dead = new Set<number>();
  const seen = new Set<number>();
  for (let i = 0; i < AREA; i++) {
    const p = POINTS[i]!;
    const c = board.color[p]!;
    if ((c !== BLACK && c !== WHITE) || seen.has(p)) continue;
    const stones = board.chainStones(p);
    let sum = 0;
    for (const sPt of stones) {
      seen.add(sPt);
      sum += blackOwnership[toFlatIndex(sPt)] ?? 0;
    }
    const avgForSide = (sum / stones.length) * sign(c);
    if (avgForSide < -threshold) {
      for (const sPt of stones) dead.add(sPt);
    }
  }
  return dead;
}

export type CountingReadinessReason =
  | 'large_unclosed_region'
  | 'many_unassigned_points'
  | 'claimed_territory_unclosed'
  | 'unsettled_chains'
  | 'tactical_atari';

export interface CountingReadiness19 {
  owner: Int8Array;
  deadStones: Set<number>;
  hasOwnership: boolean;
  unassignedPoints: number;
  largestUnassignedRegion: number;
  claimedUnassignedPoints: number;
  unsettledChainCount: number;
  unsettledBoundaryPoints: number;
  semiNeutralPoints: number;
  proactiveUnsettledEmptyPoints: number;
  hasTacticalAtari: boolean;
  hasLiveTacticalAtari: boolean;
  hasMajorUnclosedArea: boolean;
  riskLevel: 'safe' | 'risky';
  reasons: CountingReadinessReason[];
}

function isIsolatedFirstLineLocal(board: Board19, p: number): boolean {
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
 * 分离胜负预测与“是否可安全数子”评估（纯 O(361)，零搜索）：
 * 复用现有 ownership、棋盘连通空区与去死子后的实际数子边界，
 * 识别大片未封口、归属已明却未封口漏算、死活未定棋块与一气打吃争夺。
 */
export function assessCountingReadiness19(args: {
  board: Board19;
  blackOwnership?: Float32Array | number[] | null;
  deadStones?: ReadonlySet<number>;
  legalMask?: Uint8Array;
}): CountingReadiness19 {
  const T = ENDGAME_POLICY_TUNING;
  const { board, blackOwnership, legalMask } = args;
  const hasOwnership = Boolean(blackOwnership && blackOwnership.length >= AREA);
  const deadStones = args.deadStones
    ? new Set(args.deadStones)
    : hasOwnership
      ? estimateDeadStones19(board, blackOwnership!)
      : new Set<number>();

  // 1. 去死子后构建实际连通空区归属（与 Board19.areaScore 边界一致）
  const col = new Uint8Array(board.color);
  for (const p of deadStones) {
    if (col[p] === BLACK || col[p] === WHITE) col[p] = EMPTY;
  }

  const owner = new Int8Array(SIZE);
  const seen = new Uint8Array(SIZE);
  let unassignedPoints = 0;
  let largestUnassignedRegion = 0;
  let claimedUnassignedPoints = 0;
  const claimedThreshold = TERRITORY_TUNING.settledOwnershipThreshold;

  for (let i = 0; i < AREA; i++) {
    const p = POINTS[i]!;
    const cp = col[p]!;
    if (cp === BLACK || cp === WHITE) {
      owner[p] = cp;
      continue;
    }
    if (seen[p]) continue;

    const region: number[] = [p];
    const stack: number[] = [p];
    seen[p] = 1;
    let touch = 0;
    while (stack.length > 0) {
      const q = stack.pop()!;
      for (let d = 0; d < 4; d++) {
        const r = q + D4[d]!;
        const cr = col[r]!;
        if (cr === EMPTY) {
          if (!seen[r]) {
            seen[r] = 1;
            region.push(r);
            stack.push(r);
          }
        } else if (cr === BLACK || cr === WHITE) {
          touch |= cr;
        }
      }
    }

    if (touch === BLACK || touch === WHITE) {
      for (const q of region) owner[q] = touch;
    } else {
      unassignedPoints += region.length;
      if (region.length > largestUnassignedRegion) {
        largestUnassignedRegion = region.length;
      }
      if (hasOwnership) {
        for (const q of region) {
          if (Math.abs(blackOwnership![toFlatIndex(q)] ?? 0) >= claimedThreshold) {
            claimedUnassignedPoints++;
          }
        }
      }
    }
  }

  const reasons: CountingReadinessReason[] = [];
  if (largestUnassignedRegion >= T.countingRiskMinLargestUnassignedRegion) {
    reasons.push('large_unclosed_region');
  }
  if (unassignedPoints >= T.countingRiskMinUnassignedPoints) {
    reasons.push('many_unassigned_points');
  }
  if (claimedUnassignedPoints >= T.countingRiskMinClaimedUnassignedPoints) {
    reasons.push('claimed_territory_unclosed');
  }
  const hasMajorUnclosedArea = reasons.length > 0;

  // 2. 扫描合法非自眼空点（统一主动/跟停收束计数）与死活未定棋块
  let unsettledChainCount = 0;
  let unsettledBoundaryPoints = 0;
  let semiNeutralPoints = 0;
  let proactiveUnsettledEmptyPoints = 0;
  const allowSekiSkip =
    !hasMajorUnclosedArea && largestUnassignedRegion <= 4 && claimedUnassignedPoints === 0;

  const me = board.toPlay;
  for (let i = 0; i < AREA; i++) {
    const p = POINTS[i]!;
    if (board.color[p] !== EMPTY || !board.isLegal(p, me)) continue;
    if (legalMask && !legalMask[i]) continue;
    if (board.isEyeish(p, me)) continue;

    const ownAbs = hasOwnership ? Math.abs(blackOwnership![i] ?? 0) : 0;
    if (ownAbs < T.replySemiNeutralThreshold) {
      semiNeutralPoints++;
    } else if (ownAbs < T.replyUnsettledThreshold) {
      unsettledBoundaryPoints++;
    }

    if (ownAbs < T.proactiveEmptySettledThreshold) {
      const isSekiNeutralSelfAtari =
        allowSekiSkip &&
        ownAbs < T.sekiSelfAtariNeutralThreshold &&
        board.isSelfAtari(p, me, 1);
      if (!isSekiNeutralSelfAtari) {
        proactiveUnsettledEmptyPoints++;
      }
    }
  }

  if (hasOwnership) {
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
      for (const sp of stones) sum += blackOwnership![toFlatIndex(sp)] ?? 0;
      if (Math.abs(sum / stones.length) < T.settledChainOwnershipThreshold) {
        unsettledChainCount++;
      }
    }
  }

  const hasTacticalAtari = findOneLibReflexMove19(board, legalMask) !== null;
  const hasLiveTacticalAtari =
    findLiveOneLibReflexMove19(board, deadStones, legalMask) !== null;

  if (unsettledChainCount > 0) reasons.push('unsettled_chains');
  if (hasLiveTacticalAtari) reasons.push('tactical_atari');

  // 双停结算风险确认过滤已判死子的残气，仅在存在未封口、死活未定或真实活棋可提/救时提示确认
  const riskLevel: 'safe' | 'risky' =
    hasMajorUnclosedArea || unsettledChainCount > 0 || hasLiveTacticalAtari ? 'risky' : 'safe';

  return {
    owner,
    deadStones,
    hasOwnership,
    unassignedPoints,
    largestUnassignedRegion,
    claimedUnassignedPoints,
    unsettledChainCount,
    unsettledBoundaryPoints,
    semiNeutralPoints,
    proactiveUnsettledEmptyPoints,
    hasTacticalAtari,
    hasLiveTacticalAtari,
    hasMajorUnclosedArea,
    riskLevel,
    reasons,
  };
}

/** 统一 AI PASS 完整准入门槛（与 isTerritorySettledForPass19 单一真源）：用于首选停、所有概率捷径与单网回退 */
export function canAllowAiPass19(args: {
  board: Board19;
  mode: 'proactive' | 'reply_to_pass';
  readiness: CountingReadiness19;
}): boolean {
  const T = ENDGAME_POLICY_TUNING;
  if (args.mode === 'proactive' && args.board.moveCount < T.proactivePassMinMoveCount) {
    return false;
  }
  if (args.mode === 'reply_to_pass' && args.board.moveCount < T.replyPassMinMoveCount) {
    return false;
  }
  const r = args.readiness;
  if (r.hasMajorUnclosedArea || r.unsettledChainCount > 0 || r.hasTacticalAtari) {
    return false;
  }
  if (args.mode === 'proactive') {
    return r.proactiveUnsettledEmptyPoints === 0;
  }
  return (
    r.unsettledBoundaryPoints === 0 && r.semiNeutralPoints <= T.replyMaxSemiNeutralPoints
  );
}

/**
 * 判定某个候选非 PASS 点在当前盘面上是否为合法且有意义的着法：
 * 遵守禁着/超劫掩码，避免填自眼、无意义自打吃、已封口己方实空填子与对方实空送死。
 */
export function isMeaningfulNonPassMove19(args: {
  board: Board19;
  move: number;
  legalMask?: Uint8Array;
  readiness: CountingReadiness19;
  blackOwnership?: Float32Array | number[] | null;
}): boolean {
  const { board, move: p, legalMask, readiness } = args;
  const flatIdx = toFlatIndex(p);
  if (p === PASS || flatIdx < 0 || flatIdx >= AREA) return false;
  const me = board.toPlay;
  const opp: StoneNumColor = me === BLACK ? WHITE : BLACK;
  const mySign = sign(me);
  const ownership =
    readiness.hasOwnership && args.blackOwnership && args.blackOwnership.length >= AREA
      ? args.blackOwnership
      : null;
  const settledOwnThreshold = ENDGAME_POLICY_TUNING.meaningfulMoveSettledOwnThreshold;

  if (board.color[p] !== EMPTY || !board.isLegal(p, me)) return false;
  if (legalMask && !legalMask[flatIdx]) return false;
  if (board.isEyeish(p, me)) return false;

  if (board.isSelfAtari(p, me, 1)) {
    let capturesLiveEnemy = false;
    for (let d = 0; d < 4; d++) {
      const q = p + D4[d]!;
      if (board.color[q] !== opp) continue;
      const hq = board.head[q]!;
      if (!board.inAtari(hq)) continue;
      const ownForMe = ownership ? (ownership[toFlatIndex(q)] ?? 0) * mySign : 0;
      const isDeadInMyTerritory =
        readiness.deadStones.has(q) && ownership !== null && ownForMe >= settledOwnThreshold;
      if (!isDeadInMyTerritory) {
        capturesLiveEnemy = true;
        break;
      }
    }
    if (!capturesLiveEnemy) return false;
  }

  const pointOwner = readiness.owner[p]!;
  if (ownership) {
    const ownForMe = (ownership[flatIdx] ?? 0) * mySign;
    if (pointOwner === me && ownForMe >= settledOwnThreshold) return false;
    if (pointOwner === opp && ownForMe <= -settledOwnThreshold) return false;
  } else if (pointOwner === me) {
    return false;
  }

  return true;
}

/**
 * 未收完局面被拦截 PASS 时，优选合法且有意义的非 PASS 替代手：
 * 遵守禁着/超劫掩码，避免填自眼、已封口己方实空填子与对方实空无意义送死；
 * 全盘无有效着点时返回 null（允许停手，防止无限续弈）。
 */
export function selectMeaningfulNonPassAlternative19(args: {
  board: Board19;
  kyu: number;
  analysis: PositionAnalysis19;
  legalMask?: Uint8Array;
  readiness: CountingReadiness19;
}): number | null {
  const { board, kyu, analysis, legalMask, readiness } = args;
  const me = board.toPlay;
  const isMeaningfulNonPassMove = (p: number): boolean =>
    isMeaningfulNonPassMove19({
      board,
      move: p,
      legalMask,
      readiness,
      blackOwnership: analysis.blackOwnership,
    });

  // 1. 优先保留已搜索候选中的合法有意义非 PASS 着法
  for (const m of analysis.moves) {
    if (m.move === PASS) continue;
    if (isMeaningfulNonPassMove(m.move)) return m.move;
  }

  // 2. 双网人类级段位优先查阅 humanPolicy，再查阅主网 policy
  const pickBestFromPolicy = (policy: Float32Array | number[] | undefined): number | null => {
    if (!policy || policy.length < AREA) return null;
    let bestMove: number | null = null;
    let bestProb = -1;
    for (let i = 0; i < AREA; i++) {
      const pr = policy[i] ?? 0;
      if (pr <= bestProb) continue;
      const p = POINTS[i]!;
      if (isMeaningfulNonPassMove(p)) {
        bestProb = pr;
        bestMove = p;
      }
    }
    return bestMove;
  };

  if (kyu >= -1 && kyu < 10 && analysis.humanPolicy) {
    const humanPick = pickBestFromPolicy(analysis.humanPolicy);
    if (humanPick !== null) return humanPick;
  }
  const policyPick = pickBestFromPolicy(analysis.policy);
  if (policyPick !== null) return policyPick;

  // 3. 一气提子/救打吃反射
  const reflex = findOneLibReflexMove19(board, legalMask);
  if (reflex !== null && board.isLegal(reflex, me) && !board.isEyeish(reflex, me)) {
    return reflex;
  }

  // 4. 遍历未归属空区，优先非孤立一路点
  let firstLineFallback: number | null = null;
  for (let i = 0; i < AREA; i++) {
    const p = POINTS[i]!;
    if (readiness.owner[p] !== EMPTY) continue;
    if (!isMeaningfulNonPassMove(p)) continue;
    if (!isIsolatedFirstLineLocal(board, p)) return p;
    if (firstLineFallback === null) firstLineFallback = p;
  }
  return firstLineFallback;
}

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
 * 过滤已判死子后的“一气提子/救打吃”检测：
 * 仅在盘面确有真实活敌块可合法提掉、或活己块（size >= noviceSaveMinChainSize 且救出后 >= noviceSaveMinLibsAfter 气）可救时返回着点。
 */
export function findLiveOneLibReflexMove19(
  board: Board19,
  deadStones: ReadonlySet<number>,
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
    if (deadStones.has(p) || deadStones.has(h)) continue;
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
 * 直接复用 assessCountingReadiness19 与 canAllowAiPass19，消除多套判定漂移。
 */
export function isTerritorySettledForPass19(
  board: Board19,
  blackOwnership: Float32Array | number[],
  mode: 'proactive' | 'reply_to_pass',
  legalMask?: Uint8Array,
  precomputedReadiness?: CountingReadiness19,
): boolean {
  const readiness =
    precomputedReadiness ?? assessCountingReadiness19({ board, blackOwnership, legalMask });
  return canAllowAiPass19({ board, mode, readiness });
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
 * 初中级（25级 ~ 3级）大局已定且盘面已实际收束时才允许提议点目：
 * 分离胜负预测与可数子判定——不再仅凭大幅落后与归属比例就强行停手。
 * 要求手数 >= 160、落后 >= 45 目、归属占比 >= 70%，且通过 isTerritorySettledForPass19('proactive')。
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
  if (
    computeSettledOwnershipRatio19(args.analysis.blackOwnership, TERRITORY_TUNING.settledOwnershipThreshold) <
    T.countingMinSettledRatio
  ) {
    return false;
  }
  return isTerritorySettledForPass19(args.board, args.analysis.blackOwnership, 'proactive');
}
