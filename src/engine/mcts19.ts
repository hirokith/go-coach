/**
 * 19×19 KataGo 批量 PUCT 蒙特卡洛树搜索（不依赖 @tensorflow/tfjs）
 *
 * 策略、终局收束、形势判断、批量评估器与极速读盘已拆分到独立无 TF 模块，
 * 本文件保留 MctsSearch19 核心搜索树，并兼容转发原有公共导出。
 */
import { type GoRuleset, isTerritoryRuleset } from '../../shared/rules';
import {
  AREA,
  BLACK,
  type Board19,
  boardSymmetries19,
  fromFlatIndex,
  POINTS,
  type StoneNumColor,
  toFlatIndex,
  WHITE,
} from '../core/board19';
import type { CandidateMoveAnalysis, PositionAnalysis19 } from '../core/explain19';
import { computeWhiteBonusScoreTerritory, scorePositionByRuleset } from '../core/scoring';
import {
  ENDGAME_POLICY_TUNING,
  MCTS_SEARCH_TUNING,
  MOVE_POLICY_TUNING,
  QUICK_READS_TUNING,
  TERRITORY_TUNING,
} from './aiTuning';
import {
  assessCountingReadiness19,
  canAllowAiPass19,
  computeSettledOwnershipRatio19,
  type CountingReadiness19,
  findOneLibReflexMove19,
  isTerritorySettledForPass19,
  selectMeaningfulNonPassAlternative19,
  shouldAiRequestCounting19,
  shouldAiResign19,
} from './endgamePolicy19';
import {
  BatchedNetEvaluator19,
  buildDirectNetEvalRequest19,
  buildEvalCacheKey19,
  buildPositionFromRecipe19,
  type BuiltRecipeState19,
  computeLegalAndBannedMoves19,
  type DirectNetEvalRequest19,
  encodeBannedCacheKey19,
  type NetBatchRunner19,
  type NetEvalOutput19,
  type PositionEvaluator19,
} from './evaluator19';
import { type KataInputPosition19, PASS_FLAT } from './features19';
import {
  findNoviceChaseAtariMove19,
  isIsolatedFirstLinePoint19,
  selectBotMoveForKyu19,
  selectDomesticBeginnerMove19,
} from './movePolicy19';
import { maskedPolicySoftmax } from './policyMath';
import {
  fastAnalyzeFourWay19,
  type FastCruxCandidate19,
  scanGameCrux19,
  type ScanGameCruxResult19,
} from './quickReads19';
import {
  buildTerritoryJudgment19,
  estimateDeadStones19,
  type TerritoryJudgment19,
  type WinratePoint19,
} from './territory19';

export {
  assessCountingReadiness19,
  BatchedNetEvaluator19,
  buildDirectNetEvalRequest19,
  buildEvalCacheKey19,
  buildPositionFromRecipe19,
  buildTerritoryJudgment19,
  type BuiltRecipeState19,
  canAllowAiPass19,
  computeLegalAndBannedMoves19,
  computeSettledOwnershipRatio19,
  type CountingReadiness19,
  type DirectNetEvalRequest19,
  encodeBannedCacheKey19,
  ENDGAME_POLICY_TUNING,
  estimateDeadStones19,
  fastAnalyzeFourWay19,
  type FastCruxCandidate19,
  findNoviceChaseAtariMove19,
  findOneLibReflexMove19,
  isIsolatedFirstLinePoint19,
  isTerritorySettledForPass19,
  MCTS_SEARCH_TUNING,
  MOVE_POLICY_TUNING,
  type NetBatchRunner19,
  type NetEvalOutput19,
  type PositionEvaluator19,
  QUICK_READS_TUNING,
  scanGameCrux19,
  type ScanGameCruxResult19,
  selectBotMoveForKyu19,
  selectDomesticBeginnerMove19,
  selectMeaningfulNonPassAlternative19,
  shouldAiRequestCounting19,
  shouldAiResign19,
  TERRITORY_TUNING,
  type TerritoryJudgment19,
  type WinratePoint19,
};

const sign = (c: StoneNumColor): number => (c === BLACK ? 1 : -1);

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
  terminal: {
    blackWin: number;
    blackLoss: number;
    blackLead: number;
    blackOwnership: Float32Array;
    bonus: number;
  } | null = null;
  pending = false;

  constructor(move: number, prior: number) {
    this.move = move;
    this.prior = prior;
  }
}

export class MctsSearch19 {
  private readonly board: Board19;
  private readonly seenHashes: Set<number>;
  private readonly komi: number;
  private readonly ruleset: GoRuleset;
  private readonly evaluator: PositionEvaluator19;
  private readonly batchSize: number;
  private readonly recent: Array<{ move: number; color: StoneNumColor }>;
  private readonly snaps: Array<{ stones: Uint8Array; ko: number; hash: string }>;
  private readonly root = new MctsNode(PASS_FLAT, 1);
  private readonly ownSum = new Float64Array(AREA);
  private centerScore: number | null = null;
  private rootFullPolicy: Float32Array<ArrayBufferLike> = new Float32Array(AREA + 1);
  private rootLegal: Uint8Array | null = null;
  private readonly workBoard: Board19;
  private readonly tmpBoard: Board19;

  constructor(
    built: BuiltRecipeState19,
    opts: { komi: number; ruleset?: GoRuleset; evaluator: PositionEvaluator19; batchSize?: number },
  ) {
    this.board = built.board.clone();
    this.seenHashes = built.seenHashes;
    this.komi = opts.komi;
    this.ruleset = opts.ruleset ?? 'chinese';
    this.evaluator = opts.evaluator;
    this.batchSize = opts.batchSize ?? opts.evaluator.maxBatch;
    this.recent = built.history
      .slice(1)
      .slice(-MCTS_SEARCH_TUNING.recentHistoryLen)
      .map((h) => ({ move: toFlatIndex(h.move), color: h.color }));
    this.snaps = built.history.slice(-MCTS_SEARCH_TUNING.snapshotHistoryLen).map((h) => ({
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

  get rootLegalMask(): Uint8Array | null {
    return this.rootLegal;
  }

  private utility(blackWin: number, blackLoss: number, blackLead: number): number {
    const P = MCTS_SEARCH_TUNING;
    const su = (x: number) => Math.atan(x / P.scoreScale) * (2 / Math.PI);
    const center = this.centerScore ?? blackLead;
    return blackWin - blackLoss + P.staticScore * su(blackLead) + P.dynamicScore * su(blackLead - center);
  }

  private legalAndBanned(
    b: Board19,
    pathHashes: Set<number>,
  ): { legal: Uint8Array; banned: Uint8Array; bannedKey: string } {
    return computeLegalAndBannedMoves19(b, this.ruleset, this.seenHashes, pathHashes, this.tmpBoard);
  }

  private pickChild(node: MctsNode, c: StoneNumColor, isRoot: boolean): MctsNode {
    const P = MCTS_SEARCH_TUNING;
    const s = sign(c);
    const total = node.n + node.vl;
    const cpuct = P.cpuct + P.cpuctLog * Math.log((total + P.cpuctBase) / P.cpuctBase);
    const sq = Math.sqrt(total + P.visitSqrtEpsilon);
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
    const P = MCTS_SEARCH_TUNING;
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
      if (snaps.length > P.snapshotHistoryLen) snaps.shift();
      path.push(child);
      child.vl++;
      node = child;

      if (!node.kids && !node.terminal && b.passes >= 2) {
        const parentOwn = path[path.length - 2]?.blackOwn ?? new Float32Array(AREA);
        const dead = estimateDeadStones19(b, parentOwn);
        const scored = scorePositionByRuleset(b, dead, {
          ruleset: this.ruleset,
          komi: this.komi,
          handicapBonus: 0,
        });
        const score = scored.margin;
        const blackOwnership = new Float32Array(AREA);
        for (let i = 0; i < AREA; i++) {
          const o = scored.owner[POINTS[i]!];
          blackOwnership[i] = o === BLACK ? 1 : o === WHITE ? -1 : 0;
        }
        node.terminal = {
          blackWin: score > 0 ? 1 : score < 0 ? 0 : 0.5,
          blackLoss: score < 0 ? 1 : score > 0 ? 0 : 0.5,
          blackLead: score,
          blackOwnership,
          bonus: -sign(b.toPlay) * P.endBonus,
        };
      }
    }

    if (node.terminal || node.pending) {
      return { path, leaf: node, req: null };
    }

    const { legal, banned, bannedKey } = this.legalAndBanned(b, pathHashes);
    const curSnap = snaps[snaps.length - 1]!;
    const prevSnap = snaps[snaps.length - 2];
    const prevPrevSnap = snaps[snaps.length - 3];
    const tail = recent.slice(-P.recentHistoryLen);
    const effectiveKomi = isTerritoryRuleset(this.ruleset)
      ? this.komi + computeWhiteBonusScoreTerritory(b)
      : this.komi;
    const key = buildEvalCacheKey19({
      hashA: b.hashA,
      hashB: b.hashB,
      pla: b.toPlay,
      ko: curSnap.ko,
      ruleset: this.ruleset,
      effectiveKomi,
      recent: tail,
      bannedKey,
      prev: prevSnap,
      prevPrev: prevPrevSnap,
    });
    const pos: KataInputPosition19 = {
      stones: curSnap.stones,
      ko: curSnap.ko,
      pla: b.toPlay,
      recent: tail,
      komi: effectiveKomi,
      ruleset: this.ruleset,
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
        this.rootLegal = expand.legal;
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

      if (leaf === this.root && this.board.moveCount <= MCTS_SEARCH_TUNING.symmetryFoldMaxMoveCount) {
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
    opts: {
      maxTimeMs?: number;
      shouldAbort?: () => boolean;
      beforeBatch?: () => Promise<number | void>;
    } = {},
  ): Promise<void> {
    const goal = Math.max(1, targetVisits);
    const startMs = performance.now();
    let pausedMs = 0;
    const maxTimeMs = opts.maxTimeMs ?? MCTS_SEARCH_TUNING.defaultMaxTimeMs;

    while (this.root.n < goal) {
      if (opts.shouldAbort?.()) break;
      if (opts.beforeBatch) {
        const paused = await opts.beforeBatch();
        if (typeof paused === 'number' && paused > 0) pausedMs += paused;
        if (opts.shouldAbort?.()) break;
      }
      if (this.root.n > 0 && performance.now() - startMs - pausedMs >= maxTimeMs) break;

      const batchLimit = this.root.kids ? Math.min(this.batchSize, goal - this.root.n) : 1;
      const pendingLeaves: Array<{
        path: MctsNode[];
        leaf: MctsNode;
        legal: Uint8Array;
        pos: KataInputPosition19;
        key: string;
      }> = [];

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

  private extractPv(node: MctsNode, maxLen: number = MCTS_SEARCH_TUNING.defaultPvMaxLen): number[] {
    const pv: number[] = [];
    let cur = node;
    while (cur.kids && pv.length < maxLen) {
      let best: MctsNode | undefined;
      for (const k of cur.kids) {
        if (k && (!best || k.n > best.n)) best = k;
      }
      if (!best || best.n < MCTS_SEARCH_TUNING.pvMinVisits) break;
      pv.push(fromFlatIndex(best.move));
      cur = best;
    }
    return pv;
  }

  toAnalysis(
    maxCandidates: number = MCTS_SEARCH_TUNING.defaultMaxCandidates,
    humanPolicy?: Float32Array,
  ): PositionAnalysis19 {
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
