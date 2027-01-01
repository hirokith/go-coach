/**
 * 19×19 局面重建、合法点/劫禁计算与批量评估器边界（不依赖 @tensorflow/tfjs）
 */
import { type GoRuleset, isTerritoryRuleset, usesPositionalSuperko } from '../../shared/rules';
import {
  AREA,
  BLACK,
  Board19,
  EMPTY,
  PASS,
  POINTS,
  type StoneNumColor,
  toFlatIndex,
  WHITE,
} from '../core/board19';
import { computeWhiteBonusScoreTerritory } from '../core/scoring';
import type { PositionRecipe19 } from '../core/sgf';
import { MCTS_SEARCH_TUNING } from './aiTuning';
import {
  fillHumanSlMeta19,
  fillInputsV7_19,
  GLOBAL_CHANNELS,
  type KataInputPosition19,
  PASS_FLAT,
  SPATIAL_CHANNELS,
} from './features19';
import { NUM_INPUT_META_CHANNELS_V1 } from './katagoParser';

export interface NetEvalOutput19 {
  policyLogits: Float32Array; // 362 (0..360 board + 361 pass)
  blackWinProb: number;
  blackLossProb: number;
  noResultProb: number;
  blackScoreLead: number;
  blackOwnership: Float32Array; // 361 (+1 black, -1 white)
}

/** 底层神经网络批量前向接口（由 KataGoTfNet19 或测试桩实现） */
export interface NetBatchRunner19 {
  readonly hasMetaEncoder?: boolean;
  evaluateBatch(
    spatialBuf: Float32Array,
    globalBuf: Float32Array,
    toPlays: StoneNumColor[],
    metaBuf?: Float32Array,
  ): Promise<NetEvalOutput19[]>;
}

/** 搜索与快读共用的抽象评估器接口 */
export interface PositionEvaluator19 {
  readonly maxBatch: number;
  evaluatePositions(
    items: Array<{ pos: KataInputPosition19; key: string }>,
    humanProfile?: string,
  ): Promise<NetEvalOutput19[]>;
}

export interface BuiltRecipeState19 {
  board: Board19;
  seenHashes: Set<number>;
  history: Array<{ move: number; color: StoneNumColor; board: Board19 }>;
}

export interface DirectNetEvalRequest19 {
  pos: KataInputPosition19;
  key: string;
  legal: Uint8Array;
}

/** 紧凑编码全局同形禁着掩码（无禁着点时返回空串，零数组分配） */
export function encodeBannedCacheKey19(banned: Uint8Array | null | undefined): string {
  if (!banned) return '';
  let out = '';
  for (let i = 0; i < AREA; i++) {
    if (banned[i]) {
      out = out ? `${out}.${i}` : String(i);
    }
  }
  return out;
}

/** 构造与 MctsSearch19 / fastAnalyzeFourWay19 / scanGameCrux19 严格一致的评估缓存键（含 banned/prev/prevPrev） */
export function buildEvalCacheKey19(args: {
  hashA: number;
  hashB: number;
  pla: StoneNumColor;
  ko: number;
  ruleset: GoRuleset;
  effectiveKomi: number;
  recent: ReadonlyArray<{ move: number; color: StoneNumColor }>;
  bannedKey?: string;
  banned?: Uint8Array | null;
  prev?: { hash: string; ko: number } | null;
  prevPrev?: { hash: string; ko: number } | null;
}): string {
  const {
    hashA,
    hashB,
    pla,
    ko,
    ruleset,
    effectiveKomi,
    recent,
    bannedKey,
    banned,
    prev,
    prevPrev,
  } = args;
  const bKey = bannedKey ?? (banned ? encodeBannedCacheKey19(banned) : '');
  const p1 = prev ? `${prev.hash},${prev.ko}` : '';
  const p2 = prevPrev ? `${prevPrev.hash},${prevPrev.ko}` : '';
  return `${hashA},${hashB},${pla},${ko},${ruleset},${effectiveKomi},${recent.map((m) => `${m.move}:${m.color}`).join('.')}|b:${bKey}|p1:${p1}|p2:${p2}`;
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

export function computeLegalAndBannedMoves19(
  b: Board19,
  ruleset: GoRuleset,
  seenHashes: ReadonlySet<number>,
  pathHashes?: ReadonlySet<number>,
  tmpBoard?: Board19,
): { legal: Uint8Array; banned: Uint8Array; bannedKey: string } {
  const legal = new Uint8Array(AREA + 1);
  const banned = new Uint8Array(AREA);
  let bannedKey = '';
  legal[PASS_FLAT] = 1;
  const c = b.toPlay;
  const checkSuperko = usesPositionalSuperko(ruleset);
  const t = checkSuperko ? (tmpBoard ?? b.clone()) : null;
  for (let i = 0; i < AREA; i++) {
    const p = POINTS[i]!;
    if (b.color[p] !== EMPTY || !b.isLegal(p, c)) continue;
    if (checkSuperko && t) {
      t.copyFrom(b);
      t.play(p);
      if (seenHashes.has(t.hash) || pathHashes?.has(t.hash)) {
        banned[i] = 1;
        bannedKey = bannedKey ? `${bannedKey}.${i}` : String(i);
        continue;
      }
    }
    legal[i] = 1;
  }
  return { legal, banned, bannedKey };
}

export function buildDirectNetEvalRequest19(
  built: BuiltRecipeState19,
  komi: number,
  ruleset: GoRuleset = 'chinese',
): DirectNetEvalRequest19 {
  const b = built.board;
  const { legal, banned, bannedKey } = computeLegalAndBannedMoves19(b, ruleset, built.seenHashes);

  const snaps = built.history.slice(-MCTS_SEARCH_TUNING.snapshotHistoryLen).map((h) => ({
    stones: h.board.toFlatStones(),
    ko: h.board.ko ? toFlatIndex(h.board.ko) : -1,
    hash: `${h.board.hashA},${h.board.hashB}`,
  }));
  const curSnap = snaps[snaps.length - 1]!;
  const prevSnap = snaps[snaps.length - 2];
  const prevPrevSnap = snaps[snaps.length - 3];
  const tail = built.history
    .slice(1)
    .slice(-MCTS_SEARCH_TUNING.recentHistoryLen)
    .map((h) => ({ move: toFlatIndex(h.move), color: h.color }));

  const effectiveKomi = isTerritoryRuleset(ruleset)
    ? komi + computeWhiteBonusScoreTerritory(b)
    : komi;
  // 与 MctsSearch19.selectLeaf 严格一致的缓存键，使 after 评估结果可被紧随其后的 bot_move 0ms 直接命中复用
  const key = buildEvalCacheKey19({
    hashA: b.hashA,
    hashB: b.hashB,
    pla: b.toPlay,
    ko: curSnap.ko,
    ruleset,
    effectiveKomi,
    recent: tail,
    bannedKey,
    prev: prevSnap,
    prevPrev: prevPrevSnap,
  });
  return {
    pos: {
      stones: curSnap.stones,
      ko: curSnap.ko,
      pla: b.toPlay,
      recent: tail,
      komi: effectiveKomi,
      ruleset,
      banned,
      prev: prevSnap,
      prevPrev: prevPrevSnap,
    },
    key,
    legal,
  };
}

export class BatchedNetEvaluator19 implements PositionEvaluator19 {
  private readonly net: NetBatchRunner19;
  readonly maxBatch: number;
  private readonly spatialBuf: Float32Array;
  private readonly globalBuf: Float32Array;
  private readonly metaBuf: Float32Array;
  private readonly cache = new Map<string, NetEvalOutput19>();
  private readonly maxCacheSize: number;

  constructor(
    net: NetBatchRunner19,
    maxBatch: number = MCTS_SEARCH_TUNING.defaultMaxBatch,
    maxCacheSize: number = MCTS_SEARCH_TUNING.defaultMaxCacheSize,
  ) {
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
        fillInputsV7_19(
          pos,
          this.spatialBuf,
          this.globalBuf,
          slot * AREA * SPATIAL_CHANNELS,
          slot * GLOBAL_CHANNELS,
        );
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
