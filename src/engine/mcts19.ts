/**
 * 19×19 KataGo 批量 PUCT 蒙特卡洛树搜索与拟真段位走子选择
 */
import {
  AREA,
  BLACK,
  Board19,
  boardSymmetries19,
  EMPTY,
  fromFlatIndex,
  N,
  PASS,
  POINTS,
  type StoneNumColor,
  toFlatIndex,
  WHITE,
} from '../core/board19';
import type { CandidateMoveAnalysis, PositionAnalysis19 } from '../core/explain19';
import { getRankBotParams } from '../core/rankLadder';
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

export class BatchedNetEvaluator19 {
  private readonly net: KataGoTfNet19;
  readonly maxBatch: number;
  private readonly spatialBuf: Float32Array;
  private readonly globalBuf: Float32Array;
  private readonly metaBuf: Float32Array;
  private readonly cache = new Map<string, NetEvalOutput19>();
  private readonly maxCacheSize: number;

  constructor(net: KataGoTfNet19, maxBatch = 8, maxCacheSize = 8000) {
    this.net = net;
    this.maxBatch = maxBatch;
    this.maxCacheSize = maxCacheSize;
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
      if (hit) out[i] = hit;
      else missIndices.push(i);
    }

    for (let start = 0; start < missIndices.length; start += this.maxBatch) {
      const chunk = missIndices.slice(start, start + this.maxBatch);
      const toPlays: StoneNumColor[] = [];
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

      const evaluated = await this.net.evaluateBatch(
        this.spatialBuf,
        this.globalBuf,
        toPlays,
        this.net.hasMetaEncoder ? this.metaBuf : undefined,
      );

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

  constructor(
    built: BuiltRecipeState19,
    opts: { komi: number; evaluator: BatchedNetEvaluator19; batchSize?: number },
  ) {
    this.board = built.board.clone();
    this.seenHashes = built.seenHashes;
    this.komi = opts.komi;
    this.evaluator = opts.evaluator;
    this.batchSize = opts.batchSize ?? opts.evaluator.maxBatch;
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
        const sel = this.selectLeaf();
        if (sel.leaf.terminal) {
          this.backup(sel.path, sel.leaf, sel.leaf.terminal);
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
 * 按标准级段位（20级 ~ 6段）选择 AI 的实战应手：
 * - 若挂载了 humanv0 人类棋风网，优先按该级位人类先验概率 + 适度胜率保护采样（PIKL 思想）；
 * - 若为低显存单网模式，按校准温度与候选门槛从主网策略/搜索结果采样。
 */
export function selectBotMoveForKyu19(args: {
  board: Board19;
  komi: number;
  kyu: number;
  analysis: PositionAnalysis19;
  rand?: () => number;
}): number {
  const { board, komi, kyu, analysis } = args;
  const rand = args.rand ?? Math.random;
  const params = getRankBotParams(kyu);
  const s = sign(board.toPlay);

  // 终局判定：对手已停一手且己方盘面领先稳定，或全盘已完全定型时停一手
  const top = analysis.moves[0];
  if (!top || top.move === PASS) return PASS;
  if (board.lastMove === PASS && board.moveCount > 30) {
    const dead = estimateDeadStones19(board, analysis.blackOwnership);
    const sc = board.areaScore(dead);
    const margin = (sc.black - sc.white - komi) * s;
    if (margin > 0.5 && Math.abs(sc.black - sc.white - komi - analysis.blackScoreLead) < 4) {
      return PASS;
    }
  }

  // 双网模式：使用 humanPolicy 拟真对应级段位的人类选点
  if (analysis.humanPolicy) {
    const hp = analysis.humanPolicy;
    const candidates: Array<{ move: number; weight: number }> = [];
    let maxH = 0;
    for (let i = 0; i < AREA; i++) {
      const p = POINTS[i]!;
      if (board.color[p] !== EMPTY || !board.isLegal(p)) continue;
      if ((hp[i] ?? 0) > maxH) maxH = hp[i]!;
    }
    const cutoff = maxH * 0.02;
    const bestLead = top.blackScoreLead * s;

    for (let i = 0; i < AREA; i++) {
      const prob = hp[i] ?? 0;
      if (prob < cutoff) continue;
      const p = POINTS[i]!;
      if (board.color[p] !== EMPTY || !board.isLegal(p)) continue;
      const searched = analysis.moves.find((m) => m.move === p);
      // 高段位（3k~6d）抑制离谱暴跌超过 15 目的送死着法；入门级保留真实人类失误分布
      let penalty = 1;
      if (searched && kyu <= 5) {
        const loss = Math.max(0, bestLead - searched.blackScoreLead * s);
        penalty = Math.exp(-loss / (kyu <= 0 ? 2.5 : 6.0));
      }
      const temp = board.moveCount < 24 ? 0.85 : 0.72;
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

  // 单网回退模式：基于主网策略与校准温度采样
  const policyPool: Array<{ move: number; share: number }> = [];
  for (let i = 0; i < AREA; i++) {
    const pr = analysis.policy[i] ?? 0;
    const p = POINTS[i]!;
    if (pr > 0 && board.color[p] === EMPTY && board.isLegal(p)) {
      policyPool.push({ move: p, share: pr });
    }
  }
  policyPool.sort((a, b) => b.share - a.share);
  if (policyPool.length === 0) return PASS;

  if (params.missProb > 0 && rand() < params.missProb && policyPool.length > 2) {
    const topShare = policyPool[0]!.share;
    const subPool = policyPool.slice(1).filter((m) => m.share >= topShare * 0.005);
    if (subPool.length > 0) {
      return subPool[Math.floor(rand() * Math.min(6, subPool.length))]!.move;
    }
  }

  const baseList =
    analysis.moves.length >= 2 && params.kyu <= 6
      ? analysis.moves.filter((m) => m.move !== PASS).map((m) => ({ move: m.move, share: m.visits + m.prior }))
      : policyPool;

  const topShare = baseList[0]?.share ?? 0;
  const filtered = baseList.filter((m) => m.share >= topShare * params.singleNetFloor);
  const weights = filtered.map((m) => Math.pow(m.share, 1 / params.singleNetTemp));
  let r = rand() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < filtered.length; i++) {
    r -= weights[i]!;
    if (r <= 0) return filtered[i]!.move;
  }
  return filtered[0]?.move ?? top.move;
}
