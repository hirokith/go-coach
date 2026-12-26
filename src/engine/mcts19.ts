/**
 * 19×19 KataGo 批量 PUCT 蒙特卡洛树搜索与拟真段位走子选择
 */
import {
  AREA,
  BLACK,
  Board19,
  boardSymmetries19,
  D4,
  EMPTY,
  fromFlatIndex,
  N,
  PASS,
  POINTS,
  ptX,
  ptY,
  type StoneNumColor,
  toFlatIndex,
  WHITE,
} from '../core/board19';
import type { CandidateMoveAnalysis, FourWayReads19, PositionAnalysis19 } from '../core/explain19';
import { computeKaTrainCalibratedPickN19, getRankBotParams } from '../core/rankLadder';
import type { PositionRecipe19 } from '../core/sgf';
import {
  fillHumanSlMeta19,
  fillInputsV7_19,
  GLOBAL_CHANNELS,
  type KataInputPosition19,
  PASS_FLAT,
  SPATIAL_CHANNELS,
} from './features19';
import { NUM_INPUT_META_CHANNELS_V1 } from './katagoParser';
import { type KataGoTfNet19, maskedPolicySoftmax, type NetEvalOutput19 } from './katagoTfNet';

const SEARCH_PARAMS = {
  cpuct: 1.05,
  cpuctLog: 0.45,
  cpuctBase: 500,
  fpuReduction: 0.2,
  rootFpuReduction: 0.1,
  staticScore: 0.1,
  dynamicScore: 0.3,
  scoreScale: 0.75 * N, // 14.25 for 19x19
  pvMinVisits: 2,
  endBonus: 0.1,
};

const sign = (c: StoneNumColor): number => (c === BLACK ? 1 : -1);

export interface BuiltRecipeState19 {
  board: Board19;
  seenHashes: Set<number>;
  history: Array<{ move: number; color: StoneNumColor; board: Board19 }>;
}

export function buildPositionFromRecipe19(recipe: PositionRecipe19): BuiltRecipeState19 {
  const b = new Board19();
  for (const [p, c] of recipe.setup) {
    b.toPlay = c;
    b.play(p);
  }
  b.toPlay = recipe.whiteFirst ? WHITE : BLACK;
  b.ko = 0;
  b.lastMove = PASS;
  b.lastMove2 = PASS;
  b.passes = 0;
  b.moveCount = 0;
  b.captures = [0, 0, 0];

  const seenHashes = new Set<number>([b.hash]);
  const history: Array<{ move: number; color: StoneNumColor; board: Board19 }> = [
    { move: PASS, color: BLACK, board: b.clone() },
  ];

  for (const [mv, col] of recipe.moves) {
    b.toPlay = col;
    if (mv !== PASS && !b.isLegal(mv, col)) {
      throw new Error('非法棋步序列，无法重建局面');
    }
    b.play(mv);
    seenHashes.add(b.hash);
    history.push({ move: mv, color: col, board: b.clone() });
  }

  if (recipe.resetPasses) {
    b.passes = 0;
  }
  return { board: b, seenHashes, history };
}

export function estimateDeadStones19(board: Board19, blackOwnership: Float32Array | number[], threshold = 0.38): Set<number> {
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

export interface TerritoryJudgment19 {
  moveNum: number;
  blackOwnership: Float32Array;
  deadStones: Set<number>;
  blackEst: number;
  whiteEst: number;
  firmBlackTerritory: number;
  firmWhiteTerritory: number;
  komi: number;
  bonus: number;
  boardDiff: number;
  netLead: number;
  blackWinratePct: number;
  leader: StoneNumColor | 0;
  headlineZh: string;
  fromEngine: boolean;
}

/**
 * 基于 KataGo 逐点归属度（`blackOwnership`）生成对局中/复盘中的实时形势判断数据；
 * 若引擎尚未加载完成（`blackOwnership` 为空），平滑降级为当前已闭合围空的几何统计。
 */
export function buildTerritoryJudgment19(args: {
  board: Board19;
  moveNum: number;
  komi: number;
  handicapBonus?: number;
  blackOwnership?: Float32Array | number[] | null;
  blackWinrate?: number | null;
}): TerritoryJudgment19 {
  const { board, moveNum, komi, handicapBonus = 0 } = args;

  if (args.blackOwnership && args.blackOwnership.length >= AREA) {
    const ownArr = new Float32Array(AREA);
    for (let i = 0; i < AREA; i++) {
      ownArr[i] = Math.max(-1, Math.min(1, args.blackOwnership[i] ?? 0));
    }
    const deadStones = estimateDeadStones19(board, ownArr, 0.38);

    let rawBlackArea = 0;
    let firmBlackTerritory = 0;
    let firmWhiteTerritory = 0;

    for (let i = 0; i < AREA; i++) {
      const p = POINTS[i]!;
      const c = board.color[p];
      const own = ownArr[i]!;
      rawBlackArea += (1 + own) * 0.5;
      const isDead = deadStones.has(p);
      if (c === EMPTY || isDead) {
        if (own >= 0.52 || (c === WHITE && isDead)) firmBlackTerritory++;
        else if (own <= -0.52 || (c === BLACK && isDead)) firmWhiteTerritory++;
      }
    }

    const blackEst = Math.round(rawBlackArea * 2) / 2;
    const whiteEst = +(AREA - blackEst).toFixed(1);
    const boardDiff = +(blackEst - whiteEst).toFixed(1);
    const netLead = +(boardDiff - komi - handicapBonus).toFixed(1);
    const absLead = Math.abs(netLead);
    const leader: StoneNumColor | 0 = absLead < 1.0 ? 0 : netLead > 0 ? BLACK : WHITE;
    const boardDiffText =
      Math.abs(boardDiff) < 0.5
        ? '盘面相当'
        : `${boardDiff > 0 ? '盘面黑多' : '盘面白多'} ${Math.abs(boardDiff)} 目`;
    const headlineZh =
      leader === 0
        ? `双方形势接近（${netLead === 0 ? '持平' : `${netLead > 0 ? '黑' : '白'}稍优 ${absLead} 目`}）`
        : `${leader === BLACK ? '黑' : '白'}方领先约 ${absLead} 目（${boardDiffText}）`;

    const blackWinratePct =
      typeof args.blackWinrate === 'number' && Number.isFinite(args.blackWinrate)
        ? +Math.max(0, Math.min(100, args.blackWinrate * 100)).toFixed(1)
        : +(50 + Math.atan(netLead / 12) * (100 / Math.PI)).toFixed(1);

    return {
      moveNum,
      blackOwnership: ownArr,
      deadStones,
      blackEst,
      whiteEst,
      firmBlackTerritory,
      firmWhiteTerritory,
      komi,
      bonus: handicapBonus,
      boardDiff,
      netLead,
      blackWinratePct,
      leader,
      headlineZh,
      fromEngine: true,
    };
  }

  // 引擎未就绪时的几何围空降级统计
  const deadStones = new Set<number>();
  const { black, white, owner } = board.areaScore(deadStones);
  const ownArr = new Float32Array(AREA);
  let firmBlackTerritory = 0;
  let firmWhiteTerritory = 0;
  for (let i = 0; i < AREA; i++) {
    const p = POINTS[i]!;
    const ow = owner[p];
    if (ow === BLACK) {
      ownArr[i] = 1;
      if (board.color[p] === EMPTY) firmBlackTerritory++;
    } else if (ow === WHITE) {
      ownArr[i] = -1;
      if (board.color[p] === EMPTY) firmWhiteTerritory++;
    }
  }
  const boardDiff = +(black - white).toFixed(1);
  const netLead = +(boardDiff - komi - handicapBonus).toFixed(1);
  const absLead = Math.abs(netLead);
  const leader: StoneNumColor | 0 = absLead < 1.0 ? 0 : netLead > 0 ? BLACK : WHITE;
  const headlineZh =
    leader === 0
      ? '已围闭合子空相当'
      : `${leader === BLACK ? '黑' : '白'}方已围子空领先约 ${absLead} 目`;

  return {
    moveNum,
    blackOwnership: ownArr,
    deadStones,
    blackEst: black,
    whiteEst: white,
    firmBlackTerritory,
    firmWhiteTerritory,
    komi,
    bonus: handicapBonus,
    boardDiff,
    netLead,
    blackWinratePct: 50,
    leader,
    headlineZh,
    fromEngine: false,
  };
}

class MctsNode {
  readonly move: number; // 0..360 or 361 (PASS_FLAT)
  readonly prior: number;
  n = 0;
  vl = 0;
  u = 0;
  blackWinSum = 0;
  blackLeadSum = 0;
  moves: Int16Array | null = null;
  priors: Float32Array | null = null;
  kids: Array<MctsNode | undefined> | null = null;
  blackOwn: Float32Array | null = null;
  terminal: { blackWin: number; blackLoss: number; blackLead: number; blackOwnership: Float32Array; bonus: number } | null = null;
  pending = false;

  constructor(move: number, prior: number) {
    this.move = move;
    this.prior = prior;
  }
}

export interface MctsTimingAccumulator {
  selectLeafMs: number;
  legalAndBannedMs: number;
  backupMs: number;
  featureEncodeMs: number;
  gpuEvalMs: number;
  gpuBatches: number;
  totalEvaluatedPositions: number;
  batchSizes: number[];
  cacheHits: number;
}

export function createMctsTimingAccumulator(): MctsTimingAccumulator {
  return {
    selectLeafMs: 0,
    legalAndBannedMs: 0,
    backupMs: 0,
    featureEncodeMs: 0,
    gpuEvalMs: 0,
    gpuBatches: 0,
    totalEvaluatedPositions: 0,
    batchSizes: [],
    cacheHits: 0,
  };
}

export class BatchedNetEvaluator19 {
  private readonly net: KataGoTfNet19;
  readonly maxBatch: number;
  profiler: MctsTimingAccumulator | null = null;
  private readonly spatialBuf: Float32Array;
  private readonly globalBuf: Float32Array;
  private readonly metaBuf: Float32Array;
  private readonly cache = new Map<string, NetEvalOutput19>();
  private readonly maxCacheSize: number;

  constructor(net: KataGoTfNet19, maxBatch = 8, maxCacheSize = 8000, profiler?: MctsTimingAccumulator) {
    this.net = net;
    this.maxBatch = maxBatch;
    this.maxCacheSize = maxCacheSize;
    this.profiler = profiler ?? null;
    this.spatialBuf = new Float32Array(maxBatch * AREA * SPATIAL_CHANNELS);
    this.globalBuf = new Float32Array(maxBatch * GLOBAL_CHANNELS);
    this.metaBuf = new Float32Array(maxBatch * NUM_INPUT_META_CHANNELS_V1);
  }

  async evaluatePositions(
    items: Array<{ pos: KataInputPosition19; key: string }>,
    humanProfile?: string,
  ): Promise<NetEvalOutput19[]> {
    const out: Array<NetEvalOutput19 | null> = new Array(items.length).fill(null);
    const missIndices: number[] = [];

    for (let i = 0; i < items.length; i++) {
      const k = humanProfile ? `${items[i]!.key}|${humanProfile}` : items[i]!.key;
      const hit = this.cache.get(k);
      if (hit) {
        out[i] = hit;
        if (this.profiler) this.profiler.cacheHits += 1;
      } else {
        missIndices.push(i);
      }
    }

    for (let start = 0; start < missIndices.length; start += this.maxBatch) {
      const chunk = missIndices.slice(start, start + this.maxBatch);
      const toPlays: StoneNumColor[] = [];
      const encodeT0 = this.profiler ? performance.now() : 0;
      chunk.forEach((origIdx, slot) => {
        const { pos } = items[origIdx]!;
        fillInputsV7_19(pos, this.spatialBuf, this.globalBuf, slot * AREA * SPATIAL_CHANNELS, slot * GLOBAL_CHANNELS);
        if (this.net.hasMetaEncoder) {
          fillHumanSlMeta19(
            humanProfile ?? 'rank_10k',
            pos.pla === BLACK ? 'black' : 'white',
            this.metaBuf,
            slot * NUM_INPUT_META_CHANNELS_V1,
          );
        }
        toPlays.push(pos.pla);
      });
      if (this.profiler) this.profiler.featureEncodeMs += performance.now() - encodeT0;

      const gpuT0 = this.profiler ? performance.now() : 0;
      const evaluated = await this.net.evaluateBatch(
        this.spatialBuf,
        this.globalBuf,
        toPlays,
        this.net.hasMetaEncoder ? this.metaBuf : undefined,
      );
      if (this.profiler) {
        this.profiler.gpuEvalMs += performance.now() - gpuT0;
        this.profiler.gpuBatches += 1;
        this.profiler.totalEvaluatedPositions += toPlays.length;
        this.profiler.batchSizes.push(toPlays.length);
      }

      chunk.forEach((origIdx, slot) => {
        const res = evaluated[slot]!;
        out[origIdx] = res;
        const k = humanProfile ? `${items[origIdx]!.key}|${humanProfile}` : items[origIdx]!.key;
        if (this.cache.size >= this.maxCacheSize) {
          const oldest = this.cache.keys().next().value;
          if (oldest !== undefined) this.cache.delete(oldest);
        }
        this.cache.set(k, res);
      });
    }

    return out as NetEvalOutput19[];
  }
}

export class MctsSearch19 {
  private readonly board: Board19;
  private readonly seenHashes: Set<number>;
  private readonly komi: number;
  private readonly evaluator: BatchedNetEvaluator19;
  private readonly batchSize: number;
  private readonly recent: Array<{ move: number; color: StoneNumColor }>;
  private readonly snaps: Array<{ stones: Uint8Array; ko: number; hash: string }>;
  private readonly root = new MctsNode(PASS_FLAT, 1);
  private readonly ownSum = new Float64Array(AREA);
  private centerScore: number | null = null;
  private rootFullPolicy: Float32Array<ArrayBufferLike> = new Float32Array(AREA + 1);
  private readonly workBoard: Board19;
  private readonly tmpBoard: Board19;
  private readonly profiler: MctsTimingAccumulator | null;

  constructor(
    built: BuiltRecipeState19,
    opts: { komi: number; evaluator: BatchedNetEvaluator19; batchSize?: number; profiler?: MctsTimingAccumulator },
  ) {
    this.board = built.board.clone();
    this.seenHashes = built.seenHashes;
    this.komi = opts.komi;
    this.evaluator = opts.evaluator;
    this.batchSize = opts.batchSize ?? opts.evaluator.maxBatch;
    this.profiler = opts.profiler ?? opts.evaluator.profiler ?? null;
    this.recent = built.history
      .slice(1)
      .slice(-6)
      .map((h) => ({ move: toFlatIndex(h.move), color: h.color }));
    this.snaps = built.history.slice(-3).map((h) => ({
      stones: h.board.toFlatStones(),
      ko: h.board.ko ? toFlatIndex(h.board.ko) : -1,
      hash: `${h.board.hashA},${h.board.hashB}`,
    }));
    this.workBoard = this.board.clone();
    this.tmpBoard = this.board.clone();
  }

  get visits(): number {
    return this.root.n;
  }

  private utility(blackWin: number, blackLoss: number, blackLead: number): number {
    const P = SEARCH_PARAMS;
    const su = (x: number) => Math.atan(x / P.scoreScale) * (2 / Math.PI);
    const center = this.centerScore ?? blackLead;
    return blackWin - blackLoss + P.staticScore * su(blackLead) + P.dynamicScore * su(blackLead - center);
  }

  private legalAndBanned(b: Board19, pathHashes: Set<number>): { legal: Uint8Array; banned: Uint8Array } {
    const t0 = this.profiler ? performance.now() : 0;
    const legal = new Uint8Array(AREA + 1);
    const banned = new Uint8Array(AREA);
    legal[PASS_FLAT] = 1;
    const c = b.toPlay;
    const t = this.tmpBoard;
    for (let i = 0; i < AREA; i++) {
      const p = POINTS[i]!;
      if (b.color[p] !== EMPTY || !b.isLegal(p, c)) continue;
      t.copyFrom(b);
      t.play(p);
      if (this.seenHashes.has(t.hash) || pathHashes.has(t.hash)) {
        banned[i] = 1;
        continue;
      }
      legal[i] = 1;
    }
    if (this.profiler) this.profiler.legalAndBannedMs += performance.now() - t0;
    return { legal, banned };
  }

  private pickChild(node: MctsNode, c: StoneNumColor, isRoot: boolean): MctsNode {
    const P = SEARCH_PARAMS;
    const s = sign(c);
    const total = node.n + node.vl;
    const cpuct = P.cpuct + P.cpuctLog * Math.log((total + P.cpuctBase) / P.cpuctBase);
    const sq = Math.sqrt(total + 0.01);
    const moves = node.moves!;
    const priors = node.priors!;
    const kids = node.kids!;

    let visitedPolicy = 0;
    for (let i = 0; i < moves.length; i++) {
      const k = kids[i];
      if (k && k.n + k.vl > 0) visitedPolicy += priors[i]!;
    }
    const parentU = node.n > 0 ? (s * node.u) / node.n : 0;
    const fpu = parentU - (isRoot ? P.rootFpuReduction : P.fpuReduction) * Math.sqrt(visitedPolicy);

    let bestIdx = 0;
    let bestVal = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < moves.length; i++) {
      const k = kids[i];
      const n = k ? k.n + k.vl : 0;
      const q = n > 0 ? (s * k!.u - k!.vl) / n : fpu;
      const v = q + (cpuct * priors[i]! * sq) / (1 + n);
      if (v > bestVal) {
        bestVal = v;
        bestIdx = i;
      }
    }
    if (!kids[bestIdx]) {
      kids[bestIdx] = new MctsNode(moves[bestIdx]!, priors[bestIdx]!);
    }
    return kids[bestIdx]!;
  }

  private selectLeaf() {
    const b = this.workBoard;
    b.copyFrom(this.board);
    const path: MctsNode[] = [this.root];
    const pathHashes = new Set<number>();
    const recent = this.recent.slice();
    const snaps = this.snaps.slice();
    let node = this.root;
    node.vl++;

    while (node.kids && !node.terminal) {
      const child = this.pickChild(node, b.toPlay, node === this.root);
      recent.push({ move: child.move, color: b.toPlay });
      b.play(fromFlatIndex(child.move));
      pathHashes.add(b.hash);
      snaps.push({
        stones: b.toFlatStones(),
        ko: b.ko ? toFlatIndex(b.ko) : -1,
        hash: `${b.hashA},${b.hashB}`,
      });
      if (snaps.length > 3) snaps.shift();
      path.push(child);
      child.vl++;
      node = child;

      if (!node.kids && !node.terminal && b.passes >= 2) {
        const parentOwn = path[path.length - 2]?.blackOwn ?? new Float32Array(AREA);
        const dead = estimateDeadStones19(b, parentOwn);
        const area = b.areaScore(dead);
        const score = area.black - area.white - this.komi;
        const blackOwnership = new Float32Array(AREA);
        for (let i = 0; i < AREA; i++) {
          const o = area.owner[POINTS[i]!];
          blackOwnership[i] = o === BLACK ? 1 : o === WHITE ? -1 : 0;
        }
        node.terminal = {
          blackWin: score > 0 ? 1 : score < 0 ? 0 : 0.5,
          blackLoss: score < 0 ? 1 : score > 0 ? 0 : 0.5,
          blackLead: score,
          blackOwnership,
          bonus: -sign(b.toPlay) * SEARCH_PARAMS.endBonus,
        };
      }
    }

    if (node.terminal || node.pending) {
      return { path, leaf: node, req: null };
    }

    const { legal, banned } = this.legalAndBanned(b, pathHashes);
    const curSnap = snaps[snaps.length - 1]!;
    const prevSnap = snaps[snaps.length - 2];
    const prevPrevSnap = snaps[snaps.length - 3];
    const tail = recent.slice(-6);
    const key = `${b.hashA},${b.hashB},${b.toPlay},${curSnap.ko},${this.komi},${tail.map((m) => `${m.move}:${m.color}`).join('.')}`;
    const pos: KataInputPosition19 = {
      stones: curSnap.stones,
      ko: curSnap.ko,
      pla: b.toPlay,
      recent: tail,
      komi: this.komi,
      banned,
      prev: prevSnap,
      prevPrev: prevPrevSnap,
    };
    return { path, leaf: node, req: { pos, key, legal } };
  }

  private backup(
    path: MctsNode[],
    leaf: MctsNode,
    val: { blackWin: number; blackLoss: number; blackLead: number; blackOwnership: Float32Array; bonus?: number },
    expand?: { out: NetEvalOutput19; legal: Uint8Array },
  ): void {
    if (expand) {
      const probs = maskedPolicySoftmax(expand.out.policyLogits, expand.legal);
      if (leaf === this.root) {
        this.rootFullPolicy = probs;
      }
      const order: number[] = [];
      for (let i = 0; i <= AREA; i++) {
        if (expand.legal[i]) order.push(i);
      }
      order.sort((a, b) => probs[b]! - probs[a]!);
      leaf.moves = Int16Array.from(order);
      leaf.priors = Float32Array.from(order, (idx) => probs[idx]!);
      leaf.kids = new Array(order.length);
      leaf.blackOwn = expand.out.blackOwnership;

      if (leaf === this.root && this.board.moveCount <= 6) {
        this.foldSymmetricRoot();
      }
    }

    const u = this.utility(val.blackWin, val.blackLoss, val.blackLead) + (val.bonus ?? 0);
    for (const nd of path) {
      nd.vl--;
      nd.n++;
      nd.u += u;
      nd.blackWinSum += val.blackWin;
      nd.blackLeadSum += val.blackLead;
    }
    for (let i = 0; i < AREA; i++) {
      this.ownSum[i]! += val.blackOwnership[i]!;
    }
    leaf.pending = false;
  }

  private foldSymmetricRoot(): void {
    const syms = boardSymmetries19(this.board);
    if (syms.length === 0 || !this.root.moves || !this.root.priors) return;
    const idxMap = new Map<number, number>();
    this.root.moves.forEach((m, i) => idxMap.set(m, i));
    const keep: Array<[number, number]> = [];
    const taken = new Set<number>();

    for (let i = 0; i < this.root.moves.length; i++) {
      const m = this.root.moves[i]!;
      if (taken.has(m)) continue;
      let pr = this.root.priors[i]!;
      if (m !== PASS_FLAT) {
        for (const sym of syms) {
          const twin = toFlatIndex(sym[fromFlatIndex(m)]!);
          if (twin !== m && idxMap.has(twin) && !taken.has(twin)) {
            taken.add(twin);
            pr += this.root.priors[idxMap.get(twin)!]!;
          }
        }
      }
      keep.push([m, pr]);
    }
    this.root.moves = Int16Array.from(keep, (k) => k[0]);
    this.root.priors = Float32Array.from(keep, (k) => k[1]);
    this.root.kids = new Array(keep.length);
  }

  async runPlayouts(
    targetVisits: number,
    opts: { maxTimeMs?: number; shouldAbort?: () => boolean } = {},
  ): Promise<void> {
    const goal = Math.max(1, targetVisits);
    const startMs = performance.now();
    const maxTimeMs = opts.maxTimeMs ?? 15000;

    while (this.root.n < goal) {
      if (opts.shouldAbort?.()) break;
      if (this.root.n > 0 && performance.now() - startMs >= maxTimeMs) break;

      const batchLimit = this.root.kids ? Math.min(this.batchSize, goal - this.root.n) : 1;
      const pendingLeaves: Array<{ path: MctsNode[]; leaf: MctsNode; legal: Uint8Array; pos: KataInputPosition19; key: string }> = [];

      for (let i = 0; i < batchLimit; i++) {
        const selT0 = this.profiler ? performance.now() : 0;
        const sel = this.selectLeaf();
        if (this.profiler) this.profiler.selectLeafMs += performance.now() - selT0;
        if (sel.leaf.terminal) {
          const bkT0 = this.profiler ? performance.now() : 0;
          this.backup(sel.path, sel.leaf, sel.leaf.terminal);
          if (this.profiler) this.profiler.backupMs += performance.now() - bkT0;
          continue;
        }
        if (!sel.req) {
          for (const nd of sel.path) nd.vl--;
          break;
        }
        sel.leaf.pending = true;
        pendingLeaves.push({
          path: sel.path,
          leaf: sel.leaf,
          legal: sel.req.legal,
          pos: sel.req.pos,
          key: sel.req.key,
        });
      }

      if (pendingLeaves.length > 0) {
        const outs = await this.evaluator.evaluatePositions(
          pendingLeaves.map((l) => ({ pos: l.pos, key: l.key })),
        );
        const bkT0 = this.profiler ? performance.now() : 0;
        pendingLeaves.forEach((l, idx) => {
          const out = outs[idx]!;
          if (this.centerScore === null) this.centerScore = out.blackScoreLead;
          this.backup(
            l.path,
            l.leaf,
            {
              blackWin: out.blackWinProb + out.noResultProb * 0.5,
              blackLoss: out.blackLossProb + out.noResultProb * 0.5,
              blackLead: out.blackScoreLead,
              blackOwnership: out.blackOwnership,
            },
            { out, legal: l.legal },
          );
        });
        if (this.profiler) this.profiler.backupMs += performance.now() - bkT0;
      }
    }
  }

  private extractPv(node: MctsNode, maxLen = 6): number[] {
    const pv: number[] = [];
    let cur = node;
    while (cur.kids && pv.length < maxLen) {
      let best: MctsNode | undefined;
      for (const k of cur.kids) {
        if (k && (!best || k.n > best.n)) best = k;
      }
      if (!best || best.n < SEARCH_PARAMS.pvMinVisits) break;
      pv.push(fromFlatIndex(best.move));
      cur = best;
    }
    return pv;
  }

  toAnalysis(maxCandidates = 12, humanPolicy?: Float32Array): PositionAnalysis19 {
    const n = Math.max(1, this.root.n);
    const toPlay = this.board.toPlay;
    const moves: CandidateMoveAnalysis[] = [];

    if (this.root.kids && this.root.priors) {
      this.root.kids.forEach((k, i) => {
        if (!k || k.n === 0) return;
        const bw = k.blackWinSum / k.n;
        moves.push({
          move: fromFlatIndex(k.move),
          visits: k.n,
          winrate: toPlay === BLACK ? bw : 1 - bw,
          blackWinrate: bw,
          blackScoreLead: k.blackLeadSum / k.n,
          prior: this.root.priors![i]!,
          ...(humanPolicy ? { humanPrior: humanPolicy[k.move] } : {}),
          pv: this.extractPv(k),
        });
      });
    }

    // 1-visit 轻搜时 kids 尚未展开，从 root priors 补充首选点保证始终有候选
    if (moves.length === 0 && this.root.moves && this.root.priors && this.root.moves.length > 0) {
      const rootBw = this.root.blackWinSum / n;
      const rootLead = this.root.blackLeadSum / n;
      for (let i = 0; i < Math.min(maxCandidates, this.root.moves.length); i++) {
        const fm = this.root.moves[i]!;
        moves.push({
          move: fromFlatIndex(fm),
          visits: i === 0 ? 1 : 0,
          winrate: toPlay === BLACK ? rootBw : 1 - rootBw,
          blackWinrate: rootBw,
          blackScoreLead: rootLead,
          prior: this.root.priors[i]!,
          ...(humanPolicy ? { humanPrior: humanPolicy[fm] } : {}),
          pv: [],
        });
      }
    }

    moves.sort((a, b) => b.visits - a.visits || b.prior - a.prior);

    const blackOwnership = new Float32Array(AREA);
    for (let i = 0; i < AREA; i++) blackOwnership[i] = this.ownSum[i]! / n;

    return {
      toPlay,
      visits: this.root.n,
      blackWinrate: this.root.blackWinSum / n,
      blackScoreLead: this.root.blackLeadSum / n,
      blackOwnership,
      moves: moves.slice(0, maxCandidates),
      policy: this.rootFullPolicy,
      ...(humanPolicy ? { humanPolicy } : {}),
    };
  }
}

/**
 * 初学者（10级~25级）的“一气提子/救打吃”本能反射（无任何二步以上算路）
 */
function findNoviceOneLibReflexMove(board: Board19): number | null {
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
    const sz = board.size[h]!;

    if (c === opp && sz > bestCaptureSize) {
      bestCaptureSize = sz;
      bestCapturePt = libPt;
    } else if (c === me && sz >= 2 && sz > bestSaveSize && board.libsAfter(libPt, me, 3) >= 2) {
      bestSaveSize = sz;
      bestSavePt = libPt;
    }
  }

  return bestCapturePt ?? bestSavePt;
}

/**
 * 国内吃子入门期（13级~22级）最典型的“见二气就追着叫吃”习性（哪怕打吃方向笨拙是俗手）
 */
function findNoviceChaseAtariMove(board: Board19, rand: () => number): number | null {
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
    if (libs.length !== 2) continue;
    for (const lp of libs) {
      if (board.isLegal(lp, me) && board.libsAfter(lp, me, 3) >= 2) {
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
    if (Math.abs(ptX(atariSpots[0]!) - lx) + Math.abs(ptY(atariSpots[0]!) - ly) <= 4) {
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
function selectDomesticBeginnerMove19(
  board: Board19,
  kyu: number,
  basePolicy: Float32Array | number[],
  rand: () => number,
): number {
  const me = board.toPlay;

  // 1. 一气提子/救打吃本能（15级约 68% 概率察觉，20级约 50%，25级约 34%，10级约 86%）
  const reflexMove = findNoviceOneLibReflexMove(board);
  if (reflexMove !== null) {
    const attentionProb = Math.max(0.34, Math.min(0.88, 0.88 - (kyu - 10) * 0.036));
    if (rand() < attentionProb) {
      return reflexMove;
    }
  }

  // 2. 吃子班典型习惯：见到二气敌子总想冲上去叫吃（13级~23级生效）
  if (kyu >= 13 && kyu <= 23) {
    const chaseProb = kyu >= 15 ? 0.42 : 0.25;
    if (rand() < chaseProb) {
      const chasePt = findNoviceChaseAtariMove(board, rand);
      if (chasePt !== null) return chasePt;
    }
  }

  // 3. 收集不自填真眼、不把大块送死的所有合法空点，并按先验排定名次 (0..M-1)，彻底消除 10^6 指数断崖
  const selfAtariMinChain = kyu >= 18 ? 4 : 3;
  const ranked: Array<{ move: number; prob: number }> = [];
  for (let i = 0; i < AREA; i++) {
    const p = POINTS[i]!;
    if (board.color[p] !== EMPTY || !board.isLegal(p, me)) continue;
    if (board.isEyeish(p, me)) continue;
    if (board.isSelfAtari(p, me, selfAtariMinChain)) continue;
    ranked.push({ move: p, prob: basePolicy[i] ?? 0 });
  }

  if (ranked.length === 0) return PASS;
  ranked.sort((a, b) => b.prob - a.prob);

  const targetRank =
    kyu >= 15
      ? 58 + (kyu - 15) * 8.5 // 15级->58, 20级->100.5, 25级->143
      : 12 + (kyu - 10) * 9.5; // 10级->12, 12级->31, 14级->50
  const sigma =
    kyu >= 15
      ? 38 + (kyu - 15) * 4.5
      : 14 + (kyu - 10) * 5.0;

  const followStrength = Math.max(0.12, Math.min(1.0, (kyu - 9) / 7.5));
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
    let w = Math.exp(-0.5 * z * z) + (kyu >= 18 ? 0.08 : 0.015);

    // 15级~25级显式抑制前 8 名正规星小目/挂角定式点，避免开局连占角部星小目与走标准定式
    if (kyu >= 15 && rank < 8) {
      w *= 0.1;
    }

    if (hasLast) {
      const dist = Math.abs(x - lx) + Math.abs(y - ly);
      if (dist === 1) w *= 1 + 5.8 * followStrength;
      else if (dist === 2) w *= 1 + 4.0 * followStrength;
      else if (dist === 3) w *= 1 + 2.0 * followStrength;
      else if (dist === 4) w *= 1 + 0.7 * followStrength;
    }

    if (kyu >= 14) {
      let touchesStone = false;
      for (let d = 0; d < 4; d++) {
        const cq = board.color[p + D4[d]!];
        if (cq === BLACK || cq === WHITE) {
          touchesStone = true;
          break;
        }
      }
      if (touchesStone) w *= 1 + 1.1 * followStrength;
    }

    if (x === 0 || x === N - 1 || y === 0 || y === N - 1) {
      w *= 0.32;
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

/**
 * 判断盘面边界与单官是否已收束完毕、适合停一手进入点目：
 * - 若仍存在一气提子或救打吃战术，返回 false；
 * - 'proactive'（AI 主动停一手）：要求手数 >= 60，且所有合法非自眼空点的归属度均已高度明确（|ownership| >= 0.74），即无未定边界也无公共单官；
 * - 'reply_to_pass'（玩家已先停一手，AI 判断是否响应停一手终局）：不论 AI 当前领先或落后，只要无死活未定的边界争夺点（|ownership| < 0.55 的空点不超过 2 个纯单官），即礼貌响应 PASS 结束对局。
 */
export function isTerritorySettledForPass19(
  board: Board19,
  blackOwnership: Float32Array | number[],
  mode: 'proactive' | 'reply_to_pass',
): boolean {
  if (findNoviceOneLibReflexMove(board) !== null) return false;
  if (mode === 'proactive' && board.moveCount < 60) return false;
  if (mode === 'reply_to_pass' && board.moveCount < 20) return false;

  const me = board.toPlay;
  let unsettledCount = 0;
  let semiNeutralCount = 0;

  for (let i = 0; i < AREA; i++) {
    const p = POINTS[i]!;
    if (board.color[p] !== EMPTY || !board.isLegal(p, me)) continue;
    if (board.isEyeish(p, me)) continue;

    const ownAbs = Math.abs(blackOwnership[i] ?? 0);
    if (mode === 'proactive') {
      if (ownAbs < 0.74) return false;
    } else {
      if (ownAbs < 0.35) {
        semiNeutralCount++;
        if (semiNeutralCount > 2) return false;
      } else if (ownAbs < 0.62) {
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
    if (avgAbs < 0.48) return false;
  }

  return true;
}

/**
 * 中高段位（2级 ~ 6段）AI 在大局已定、胜率低于 1% 且目差落后超过 35 目时主动投子认输，避免无意义垃圾时间；
 * 初中级（25级 ~ 3级）AI 不提前认输，陪伴学棋者完整体验收官与点目数子。
 */
export function shouldAiResign19(args: {
  board: Board19;
  kyu: number;
  analysis: PositionAnalysis19;
}): boolean {
  const { board, kyu, analysis } = args;
  if (kyu > 2 || board.moveCount < 110) return false;
  const s = sign(board.toPlay);
  const aiWinrate = board.toPlay === BLACK ? analysis.blackWinrate : 1 - analysis.blackWinrate;
  const aiLead = analysis.blackScoreLead * s;
  return aiWinrate < 0.01 && aiLead <= -35;
}

/**
 * 按国内标准级段位（25级 ~ 6段，对齐新博/弈客少儿教学阶梯与野狐等级体系）选择 AI 的实战应手：
 * 1. 国内 25级 ~ 10级（刚入门吃子期 -> 初学围空期）：无论本机是否缓存 `humanv0`，一律走 `selectDomesticBeginnerMove19`
 *    本土新手行为模型（彻底避免 `humanv0` 最低档 `rank_20k` 按欧美 KGS 20k 下出正规星小目布局与定式）；
 * 2. 国内 9级 ~ 2段：已正式进入 19 路全局对弈，若有 `humanv0` 则按换算后的 `rank_18k ~ rank_2k` 采样，单网走 KaTrain 标定子集优选；
 * 3. 国内 3段 ~ 6段：走深度 MCTS 树搜索访问量择优。
 */
export function selectBotMoveForKyu19(args: {
  board: Board19;
  komi: number;
  kyu: number;
  analysis: PositionAnalysis19;
  rand?: () => number;
}): number {
  const { board, kyu, analysis } = args;
  const rand = args.rand ?? Math.random;
  const params = getRankBotParams(kyu);
  const s = sign(board.toPlay);

  const top = analysis.moves[0];
  if (!top || top.move === PASS) return PASS;
  const passProb = analysis.policy[PASS_FLAT] ?? 0;
  const humanPassProb = analysis.humanPolicy?.[PASS_FLAT] ?? 0;

  // 1. 玩家刚停一手（PASS）：不论 AI 当前领先还是落后，只要盘面已无重大未定边界或 pass 先验达标，立即礼貌响应 PASS 终局
  if (board.lastMove === PASS && board.moveCount >= 20) {
    if (passProb >= 0.025 || humanPassProb >= 0.035) return PASS;
    if (isTerritorySettledForPass19(board, analysis.blackOwnership, 'reply_to_pass')) {
      return PASS;
    }
  }

  // 2. 官子与单官已全部收完：AI 主动停一手提示终局点目
  if (board.moveCount >= 60) {
    if (passProb >= 0.24 || humanPassProb >= 0.24) return PASS;
    if (isTerritorySettledForPass19(board, analysis.blackOwnership, 'proactive')) {
      return PASS;
    }
  }

  // 0. 国内 25级 ~ 10级（入门吃子 ~ 初学围空）：优先走本土新手行为模型，绝不被缓存的 humanv0 rank_20k 或 b18 尖峰先验拉高棋力
  if (params.kyu >= 10) {
    const basePol = analysis.humanPolicy ?? analysis.policy;
    return selectDomesticBeginnerMove19(board, params.kyu, basePol, rand);
  }

  // 1. 国内 9级 ~ 2段 双网模式：使用换算后的 humanv0 (rank_18k ~ rank_2k) 真人棋风分布
  if (analysis.humanPolicy && params.kyu >= -1) {
    const hp = analysis.humanPolicy;
    const candidates: Array<{ move: number; weight: number }> = [];
    let maxH = 0;
    for (let i = 0; i < AREA; i++) {
      const p = POINTS[i]!;
      if (board.color[p] !== EMPTY || !board.isLegal(p)) continue;
      if ((hp[i] ?? 0) > maxH) maxH = hp[i]!;
    }
    const cutoff = maxH * 0.01;
    const bestLead = top.blackScoreLead * s;
    const temp = params.kyu >= 5 ? 0.98 : board.moveCount < 24 ? 0.85 : 0.72;

    for (let i = 0; i < AREA; i++) {
      const prob = hp[i] ?? 0;
      if (prob < cutoff) continue;
      const p = POINTS[i]!;
      if (board.color[p] !== EMPTY || !board.isLegal(p)) continue;
      const searched = analysis.moves.find((m) => m.move === p);
      let penalty = 1;
      if (searched && params.kyu <= 0) {
        const loss = Math.max(0, bestLead - searched.blackScoreLead * s);
        penalty = Math.exp(-loss / 6.0);
      }
      candidates.push({ move: p, weight: Math.pow(prob, 1 / temp) * penalty });
    }

    if (candidates.length > 0) {
      const totalW = candidates.reduce((sum, c) => sum + c.weight, 0);
      let r = rand() * totalW;
      for (const c of candidates) {
        r -= c.weight;
        if (r <= 0) return c.move;
      }
      return candidates[0]!.move;
    }
  }

  // 2. 高段位（国内 3段 ~ 6段，kyu <= -2）：走深度 MCTS 搜索着法
  if (params.kyu <= -2 && analysis.moves.length >= 1) {
    const nonPass = analysis.moves.filter((m) => m.move !== PASS);
    if (nonPass.length === 0) return PASS;
    if (params.kyu <= -4) return nonPass[0]!.move;
    const topV = nonPass[0]!.visits;
    const pool = nonPass.filter((m) => m.visits >= topV * 0.25);
    const weights = pool.map((m) => Math.pow(m.visits, 1 / 0.35));
    let r = rand() * weights.reduce((a, b) => a + b, 0);
    for (let i = 0; i < pool.length; i++) {
      r -= weights[i]!;
      if (r <= 0) return pool[i]!.move;
    }
    return pool[0]!.move;
  }

  // 3. 单网国内 9级 ~ 2段（-1 <= kyu <= 9）：经国内->OGS 换算后的 KaTrain 子集优选
  const legalPolicyMoves: Array<{ move: number; prob: number }> = [];
  for (let i = 0; i < AREA; i++) {
    const pr = analysis.policy[i] ?? 0;
    const p = POINTS[i]!;
    if (pr > 0 && board.color[p] === EMPTY && board.isLegal(p)) {
      legalPolicyMoves.push({ move: p, prob: pr });
    }
  }
  legalPolicyMoves.sort((a, b) => b.prob - a.prob);
  if (legalPolicyMoves.length === 0) return PASS;

  const allWithPass = [
    ...legalPolicyMoves.map((m) => ({ ...m, isPass: false })),
    { move: PASS, prob: passProb, isPass: true },
  ].sort((a, b) => b.prob - a.prob);
  const top5Pass = allWithPass.slice(0, 5).some((m) => m.isPass);
  if (top5Pass && board.moveCount > 110) {
    return allWithPass[0]!.move;
  }

  const first = legalPolicyMoves[0]!;
  const second = legalPolicyMoves[1];
  const ratio = (AREA - legalPolicyMoves.length) / AREA;
  const baseOverride = 0.85 + Math.max(0, params.kyu) * 0.013;
  const override = Math.min(0.97, baseOverride * (1 - 0.35 * ratio));
  const overrideTwo = Math.min(0.98, 0.89 + Math.max(0, params.kyu) * 0.011);
  if (first.prob > override || (second && first.prob + second.prob > overrideTwo)) {
    return first.move;
  }

  const nMoves = computeKaTrainCalibratedPickN19(params.kyu, legalPolicyMoves.length);
  const copy = [...legalPolicyMoves];
  const limit = Math.max(2, Math.min(copy.length, nMoves));
  for (let i = 0; i < limit; i++) {
    const j = i + Math.floor(rand() * (copy.length - i));
    const tmp = copy[i]!;
    copy[i] = copy[j]!;
    copy[j] = tmp;
  }
  const sampled = copy.slice(0, limit).sort((a, b) => b.prob - a.prob);
  const picked = sampled[0] ?? first;
  if (passProb > picked.prob && board.moveCount > 100) {
    return PASS;
  }
  return picked.move;
}

export interface FastCruxCandidate19 {
  moveNum: number; // 1-indexed move along recipe.moves
  mover: StoneNumColor;
  move: number;
  estimatedPtLoss: number;
  wrLoss: number;
  bestMovePrior: number;
}

export interface WinratePoint19 {
  moveNum: number; // 0..totalMoves
  blackWinratePct: number; // 0..100
  blackScoreLead: number;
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
  evaluator: BatchedNetEvaluator19;
  targetColor: StoneNumColor | 'both';
  onProgress?: (completed: number, total: number) => void;
  shouldAbort?: () => boolean;
}): Promise<ScanGameCruxResult19> {
  const { recipe, evaluator, targetColor, onProgress, shouldAbort } = args;
  const built = buildPositionFromRecipe19(recipe);
  const totalMoves = recipe.moves.length;
  if (totalMoves === 0) return { candidates: [], curve: [] };

  const snaps = built.history.map((h) => ({
    stones: h.board.toFlatStones(),
    ko: h.board.ko ? toFlatIndex(h.board.ko) : -1,
    pla: h.board.toPlay,
    hashA: h.board.hashA,
    hashB: h.board.hashB,
    board: h.board,
  }));

  const reqs: Array<{ pos: KataInputPosition19; key: string; legal: Uint8Array }> = [];
  const tmpBoard = new Board19();
  const seenSoFar = new Set<number>();

  for (let idx = 0; idx < snaps.length; idx++) {
    const cur = snaps[idx]!;
    seenSoFar.add(cur.board.hash);

    const legal = new Uint8Array(AREA + 1);
    const banned = new Uint8Array(AREA);
    legal[PASS_FLAT] = 1;
    const c = cur.pla;
    for (let i = 0; i < AREA; i++) {
      const p = POINTS[i]!;
      if (cur.board.color[p] !== EMPTY || !cur.board.isLegal(p, c)) continue;
      tmpBoard.copyFrom(cur.board);
      tmpBoard.play(p);
      if (seenSoFar.has(tmpBoard.hash)) {
        banned[i] = 1;
        continue;
      }
      legal[i] = 1;
    }

    const tailStart = Math.max(1, idx - 5);
    const tail: Array<{ move: number; color: StoneNumColor }> = [];
    for (let t = tailStart; t <= idx; t++) {
      const hm = built.history[t]!;
      tail.push({ move: toFlatIndex(hm.move), color: hm.color });
    }

    const prev = idx >= 1 ? snaps[idx - 1] : undefined;
    const prevPrev = idx >= 2 ? snaps[idx - 2] : undefined;
    const key = `${cur.hashA},${cur.hashB},${cur.pla},${cur.ko},${recipe.komi},${tail.map((m) => `${m.move}:${m.color}`).join('.')}`;
    reqs.push({
      pos: {
        stones: cur.stones,
        ko: cur.ko,
        pla: cur.pla,
        recent: tail,
        komi: recipe.komi,
        banned,
        prev,
        prevPrev,
      },
      key,
      legal,
    });
  }

  const evalOutputs: NetEvalOutput19[] = new Array(reqs.length);
  const chunkSize = Math.max(4, evaluator.maxBatch * 2);
  for (let start = 0; start < reqs.length; start += chunkSize) {
    if (shouldAbort?.()) break;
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
    if (ptLoss < 1.8 && wrLoss < 0.04) continue;

    const probs = maskedPolicySoftmax(beforeOut.policyLogits, reqs[k - 1]!.legal);
    let bestMovePrior = 0.08;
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
    (a, b) => b.estimatedPtLoss + b.wrLoss * 25 - (a.estimatedPtLoss + a.wrLoss * 25),
  );
  return { candidates, curve };
}

function buildDirectNetEvalRequest19(
  built: BuiltRecipeState19,
  komi: number,
): { pos: KataInputPosition19; key: string; legal: Uint8Array } {
  const b = built.board;
  const legal = new Uint8Array(AREA + 1);
  const banned = new Uint8Array(AREA);
  legal[PASS_FLAT] = 1;
  const c = b.toPlay;
  const tmp = b.clone();

  for (let i = 0; i < AREA; i++) {
    const p = POINTS[i]!;
    if (b.color[p] !== EMPTY || !b.isLegal(p, c)) continue;
    tmp.copyFrom(b);
    tmp.play(p);
    if (built.seenHashes.has(tmp.hash)) {
      banned[i] = 1;
      continue;
    }
    legal[i] = 1;
  }

  const snaps = built.history.slice(-3).map((h) => ({
    stones: h.board.toFlatStones(),
    ko: h.board.ko ? toFlatIndex(h.board.ko) : -1,
    hash: `${h.board.hashA},${h.board.hashB}`,
  }));
  const curSnap = snaps[snaps.length - 1]!;
  const tail = built.history
    .slice(1)
    .slice(-6)
    .map((h) => ({ move: toFlatIndex(h.move), color: h.color }));

  // 与 MctsSearch19.selectLeaf 严格一致的缓存键，使 after 评估结果可被紧随其后的 bot_move 0ms 直接命中复用
  const key = `${b.hashA},${b.hashB},${b.toPlay},${curSnap.ko},${komi},${tail.map((m) => `${m.move}:${m.color}`).join('.')}`;
  return {
    pos: {
      stones: curSnap.stones,
      ko: curSnap.ko,
      pla: b.toPlay,
      recent: tail,
      komi,
      banned,
      prev: snaps[snaps.length - 2],
      prevPrev: snaps[snaps.length - 3],
    },
    key,
    legal,
  };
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
  if (bestBoardIdx < 0 || (passProb > 0.5 && passProb > bestBoardProb)) {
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
  const { toPlay, out, legal, humanPolicy, overrideMoves, maxCandidates = 10 } = args;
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
      visits: Math.max(1, Math.round(pr * 1000)),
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
 *   并自动将 `after` 写入 `BatchedNetEvaluator19` 缓存供紧随其后的 `bot_move` 0ms 复用；
 * - 若实战着法并非首选点，追加 1 个轻量 1~2 局面同深校准 Batch（同时算出 `bestMove` 落子后 1-ply 价值与应对 PV，消除 0/1-ply 深度差偏差）。
 * 相比旧版串行 216 次 MCTS 访问（约 2.5s），延迟降低约 40 倍，保证右侧单手简评在 AI 落子前即时呈现。
 */
export async function fastAnalyzeFourWay19(args: {
  beforeRecipe: PositionRecipe19;
  move: number;
  evaluator: BatchedNetEvaluator19;
  humanPolicy?: Float32Array;
}): Promise<FourWayReads19> {
  const { beforeRecipe, move, evaluator, humanPolicy } = args;
  const komi = beforeRecipe.komi;
  const beforeBuilt = buildPositionFromRecipe19(beforeRecipe);
  const mover = beforeBuilt.board.toPlay;
  const opp: StoneNumColor = mover === BLACK ? WHITE : BLACK;

  const afterRecipe: PositionRecipe19 = {
    ...beforeRecipe,
    moves: [...beforeRecipe.moves, [move, mover]],
    resetPasses: move === PASS && beforeBuilt.board.passes >= 1,
  };
  const afterBuilt = buildPositionFromRecipe19(afterRecipe);

  const beforeReq = buildDirectNetEvalRequest19(beforeBuilt, komi);
  const afterReq = buildDirectNetEvalRequest19(afterBuilt, komi);

  let threatBuilt: BuiltRecipeState19 | null = null;
  let baselineBuilt: BuiltRecipeState19 | null = null;
  let threatReq: ReturnType<typeof buildDirectNetEvalRequest19> | null = null;
  let baselineReq: ReturnType<typeof buildDirectNetEvalRequest19> | null = null;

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
    threatReq = buildDirectNetEvalRequest19(threatBuilt, komi);
    baselineReq = buildDirectNetEvalRequest19(baselineBuilt, komi);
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
    const bestAfterReq = buildDirectNetEvalRequest19(bestAfterBuilt, komi);

    const followItems: Array<{ pos: KataInputPosition19; key: string }> = [
      { pos: bestAfterReq.pos, key: bestAfterReq.key },
    ];
    let replyAfterReq: ReturnType<typeof buildDirectNetEvalRequest19> | null = null;
    if (topReplyPt !== PASS && afterBuilt.board.isLegal(topReplyPt, opp)) {
      const replyAfterRecipe: PositionRecipe19 = {
        ...afterRecipe,
        moves: [...afterRecipe.moves, [topReplyPt, opp]],
      };
      const replyAfterBuilt = buildPositionFromRecipe19(replyAfterRecipe);
      replyAfterReq = buildDirectNetEvalRequest19(replyAfterBuilt, komi);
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
