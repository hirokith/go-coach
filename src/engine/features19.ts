/**
 * 19×19 KataGo v7 神经网络输入特征层 + SGFMetadata 192维人类段位特征层
 */
import { type GoRuleset, isTerritoryRuleset } from '../../shared/rules';
import type { PlayerColor } from '../../shared/types';
import { AREA, BLACK, EMPTY, N, oppColor, type StoneNumColor, WHITE } from '../core/board19';
import { NUM_INPUT_META_CHANNELS_V1 } from './katagoParser';

export const SPATIAL_CHANNELS = 22;
export const GLOBAL_CHANNELS = 19;
export const PASS_FLAT = AREA; // 361

// 19×19 平铺邻接表
const NS = new Int16Array(AREA);
const NC = new Int8Array(AREA);
const NB = new Int16Array(AREA * 4);
{
  let k = 0;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const p = y * N + x;
      NS[p] = k;
      if (x > 0) NB[k++] = p - 1;
      if (x < N - 1) NB[k++] = p + 1;
      if (y > 0) NB[k++] = p - N;
      if (y < N - 1) NB[k++] = p + N;
      NC[p] = k - NS[p]!;
    }
  }
}

const VISITED = new Int32Array(AREA);
const LIB_VISITED = new Int32Array(AREA);
const GROUP = new Int16Array(AREA);
const STACK = new Int16Array(AREA);
let bfsStamp = 0;
let groupLen = 0;

function floodChain(
  stones: Uint8Array,
  start: number,
  color: number,
  maxLibs: number,
  libBuf: Int16Array | null = null,
  libAt = 0,
): number {
  const st = ++bfsStamp;
  let sp = 0;
  let libs = 0;
  groupLen = 0;
  VISITED[start] = st;
  STACK[sp++] = start;
  while (sp > 0) {
    const p = STACK[--sp]!;
    GROUP[groupLen++] = p;
    for (let i = NS[p]!, e = i + NC[p]!; i < e; i++) {
      const n = NB[i]!;
      const c = stones[n]!;
      if (c === EMPTY) {
        if (libs < maxLibs && LIB_VISITED[n] !== st) {
          LIB_VISITED[n] = st;
          if (libBuf) libBuf[libAt + libs] = n;
          libs++;
        }
      } else if (c === color && VISITED[n] !== st) {
        VISITED[n] = st;
        STACK[sp++] = n;
      }
    }
  }
  return libs;
}

const SEEN = new Int32Array(AREA);
let seenStamp = 0;

export function fillLibertyMap19(stones: Uint8Array, out = new Uint8Array(AREA)): Uint8Array {
  out.fill(0);
  const st = ++seenStamp;
  for (let p = 0; p < AREA; p++) {
    const c = stones[p]!;
    if (c === EMPTY || SEEN[p] === st) continue;
    const libs = Math.min(4, floodChain(stones, p, c, 4));
    for (let i = 0; i < groupLen; i++) {
      const gp = GROUP[i]!;
      out[gp] = libs;
      SEEN[gp] = st;
    }
  }
  return out;
}

/** 简化版领地控制图（连通空点仅接触单色棋子时归属该色，非空点归属棋子本身） */
const AREA_SEEN = new Uint8Array(AREA);
const REGION_BUF = new Int16Array(AREA);

export function fillAreaMap19(stones: Uint8Array, out = new Uint8Array(AREA)): Uint8Array {
  out.set(stones);
  AREA_SEEN.fill(0);
  for (let p = 0; p < AREA; p++) {
    if (stones[p] !== EMPTY || AREA_SEEN[p]) continue;
    let sp = 0;
    let rLen = 0;
    let touch = 0;
    AREA_SEEN[p] = 1;
    STACK[sp++] = p;
    while (sp > 0) {
      const cur = STACK[--sp]!;
      REGION_BUF[rLen++] = cur;
      for (let i = NS[cur]!, e = i + NC[cur]!; i < e; i++) {
        const n = NB[i]!;
        const c = stones[n]!;
        if (c === EMPTY) {
          if (!AREA_SEEN[n]) {
            AREA_SEEN[n] = 1;
            STACK[sp++] = n;
          }
        } else {
          touch |= c;
        }
      }
    }
    if (touch === BLACK || touch === WHITE) {
      for (let i = 0; i < rLen; i++) out[REGION_BUF[i]!] = touch;
    }
  }
  return out;
}

// 快速征子特征检测（用于特征通道 14..17）
const PROCESSED = new Int32Array(AREA);
let procStamp = 0;

function playFlat(
  pos: { stones: Uint8Array; ko: number },
  move: number,
  pla: StoneNumColor,
  caps: number[],
): { ok: boolean; prevKo: number; capStart: number } {
  const prevKo = pos.ko;
  const capStart = caps.length;
  if (move === PASS_FLAT) {
    pos.ko = -1;
    return { ok: true, prevKo, capStart };
  }
  if (pos.stones[move] !== EMPTY || pos.ko === move) return { ok: false, prevKo, capStart };
  const opp = oppColor(pla);
  pos.stones[move] = pla;
  let total = 0;
  let single = -1;
  const st = ++procStamp;
  for (let i = NS[move]!, e = i + NC[move]!; i < e; i++) {
    const n = NB[i]!;
    if (pos.stones[n] !== opp || PROCESSED[n] === st) continue;
    const libs = floodChain(pos.stones, n, opp, 1);
    for (let j = 0; j < groupLen; j++) PROCESSED[GROUP[j]!] = st;
    if (libs > 0) continue;
    for (let j = 0; j < groupLen; j++) {
      const gp = GROUP[j]!;
      pos.stones[gp] = EMPTY;
      caps.push(gp);
    }
    total += groupLen;
    single = total === 1 && groupLen === 1 ? GROUP[0]! : -1;
  }
  const selfLibs = floodChain(pos.stones, move, pla, 2);
  if (selfLibs === 0) {
    pos.stones[move] = EMPTY;
    for (let i = capStart; i < caps.length; i++) pos.stones[caps[i]!] = opp;
    caps.length = capStart;
    pos.ko = prevKo;
    return { ok: false, prevKo, capStart };
  }
  pos.ko = total === 1 && single >= 0 && groupLen === 1 && selfLibs === 1 ? single : -1;
  return { ok: true, prevKo, capStart };
}

function unplayFlat(
  pos: { stones: Uint8Array; ko: number },
  move: number,
  pla: StoneNumColor,
  prevKo: number,
  capStart: number,
  caps: number[],
): void {
  const opp = oppColor(pla);
  if (move !== PASS_FLAT) pos.stones[move] = EMPTY;
  for (let i = capStart; i < caps.length; i++) pos.stones[caps[i]!] = opp;
  caps.length = capStart;
  pos.ko = prevKo;
}

function isLadderDeadRec(
  pos: { stones: Uint8Array; ko: number },
  target: number,
  pla: StoneNumColor,
  defenderTurn: boolean,
  depth: number,
  caps: number[],
): boolean {
  if (depth <= 0 || pos.stones[target] !== pla) return pos.stones[target] !== pla;
  const libsBuf = new Int16Array(3);
  const libs = floodChain(pos.stones, target, pla, 3, libsBuf, 0);
  const opp = oppColor(pla);

  if (defenderTurn) {
    if (libs >= 2) return false;
    if (libs === 0) return true;
    // 尝试反提相邻只有 1 气的敌串或逃跑唯一气点
    const candidates: number[] = [libsBuf[0]!];
    const chainCopy = Array.from(GROUP.subarray(0, groupLen));
    for (const s of chainCopy) {
      for (let i = NS[s]!, e = i + NC[s]!; i < e; i++) {
        const n = NB[i]!;
        if (pos.stones[n] === opp) {
          const elib = new Int16Array(2);
          if (floodChain(pos.stones, n, opp, 2, elib, 0) === 1 && !candidates.includes(elib[0]!)) {
            candidates.unshift(elib[0]!);
          }
        }
      }
    }
    for (const mv of candidates) {
      const r = playFlat(pos, mv, pla, caps);
      if (!r.ok) continue;
      const dead = isLadderDeadRec(pos, target, pla, false, depth - 1, caps);
      unplayFlat(pos, mv, pla, r.prevKo, r.capStart, caps);
      if (!dead) return false;
    }
    return true;
  }

  if (libs <= 1) return true;
  if (libs >= 3) return false;
  for (const mv of [libsBuf[0]!, libsBuf[1]!]) {
    const r = playFlat(pos, mv, opp, caps);
    if (!r.ok) continue;
    const dead = isLadderDeadRec(pos, target, pla, true, depth - 1, caps);
    unplayFlat(pos, mv, opp, r.prevKo, r.capStart, caps);
    if (dead) return true;
  }
  return false;
}

const LAD_SEEN = new Int32Array(AREA);
const WORK_POS = { stones: new Uint8Array(AREA), ko: -1 };
let ladStamp = 0;

export function fillLadders19(
  stones: Uint8Array,
  ko: number,
  outLaddered: Uint8Array,
  outWorking: Uint8Array | null = null,
  opp: StoneNumColor | 0 = 0,
): void {
  outLaddered.fill(0);
  if (outWorking) outWorking.fill(0);
  const st = ++ladStamp;
  const caps: number[] = [];

  for (let p = 0; p < AREA; p++) {
    const c = stones[p]! as StoneNumColor | 0;
    if (c === EMPTY || LAD_SEEN[p] === st) continue;
    const twoLibs = new Int16Array(3);
    const libs = floodChain(stones, p, c, 3, twoLibs, 0);
    const members = Array.from(GROUP.subarray(0, groupLen));
    for (const m of members) LAD_SEEN[m] = st;
    if (libs !== 1 && libs !== 2) continue;

    WORK_POS.stones.set(stones);
    WORK_POS.ko = ko;
    caps.length = 0;

    if (libs === 1) {
      WORK_POS.ko = -1;
      if (isLadderDeadRec(WORK_POS, p, c, true, 50, caps)) {
        for (const m of members) outLaddered[m] = 1;
      }
    } else if (libs === 2) {
      const attacker = oppColor(c);
      const workingMoves: number[] = [];
      for (const mv of [twoLibs[0]!, twoLibs[1]!]) {
        const r = playFlat(WORK_POS, mv, attacker, caps);
        if (!r.ok) continue;
        const dead = isLadderDeadRec(WORK_POS, p, c, true, 50, caps);
        unplayFlat(WORK_POS, mv, attacker, r.prevKo, r.capStart, caps);
        if (dead) workingMoves.push(mv);
      }
      if (workingMoves.length > 0) {
        for (const m of members) outLaddered[m] = 1;
        if (outWorking && c === opp) {
          for (const wm of workingMoves) outWorking[wm] = 1;
        }
      }
    }
  }
}

export interface KataInputPosition19 {
  stones: Uint8Array; // 361
  ko: number; // -1 or 0..360
  pla: StoneNumColor;
  recent: Array<{ move: number; color: StoneNumColor }>;
  komi: number;
  ruleset?: GoRuleset;
  banned: Uint8Array | null;
  prev?: { stones: Uint8Array; ko: number };
  prevPrev?: { stones: Uint8Array; ko: number };
}

const scratchLibs = new Uint8Array(AREA);
const scratchArea = new Uint8Array(AREA);
const scratchLad0 = new Uint8Array(AREA);
const scratchLad1 = new Uint8Array(AREA);
const scratchLad2 = new Uint8Array(AREA);
const scratchWork = new Uint8Array(AREA);

export function fillInputsV7_19(
  pos: KataInputPosition19,
  spatial: Float32Array,
  global: Float32Array,
  sOffset = 0,
  gOffset = 0,
): void {
  const { stones, pla, recent } = pos;
  const opp = oppColor(pla);
  spatial.fill(0, sOffset, sOffset + AREA * SPATIAL_CHANNELS);
  global.fill(0, gOffset, gOffset + GLOBAL_CHANNELS);
  const set = (p: number, ch: number) => {
    spatial[sOffset + p * SPATIAL_CHANNELS + ch] = 1;
  };

  fillLibertyMap19(stones, scratchLibs);
  for (let p = 0; p < AREA; p++) {
    set(p, 0); // on-board mask
    const c = stones[p]!;
    if (c === EMPTY) continue;
    set(p, c === pla ? 1 : 2);
    const l = scratchLibs[p]!;
    if (l >= 1 && l <= 3) set(p, 2 + l);
  }
  if (pos.ko >= 0 && pos.ko < AREA) set(pos.ko, 6);
  if (pos.banned) {
    for (let p = 0; p < AREA; p++) {
      if (pos.banned[p]) set(p, 6);
    }
  }

  // History turns (up to 5)
  const lastIdx = recent.length - 1;
  const afterPass = lastIdx >= 0 && recent[lastIdx]!.move === PASS_FLAT;
  const afterTwoPasses = afterPass && lastIdx >= 1 && recent[lastIdx - 1]!.move === PASS_FLAT;
  let turns = 0;
  let passEnds = false;
  if (!(afterPass && !afterTwoPasses)) {
    let cap = 5;
    for (let k = 0; k < cap && lastIdx - k > 0; k++) {
      if (recent[lastIdx - k]!.move === PASS_FLAT && recent[lastIdx - k - 1]!.move === PASS_FLAT) {
        cap = k + 1;
        break;
      }
    }
    let expect: StoneNumColor = opp;
    for (let k = 0; k < cap; k++) {
      const m = recent[lastIdx - k];
      if (!m || m.color !== expect) break;
      turns++;
      expect = oppColor(expect);
    }
    passEnds = afterPass;
  }

  const expectOrder: StoneNumColor[] = [opp, pla, opp, pla, opp];
  for (let i = 0; i < turns; i++) {
    const m = recent[recent.length - 1 - i]!;
    if (m.color !== expectOrder[i]) break;
    if (m.move === PASS_FLAT) global[gOffset + i] = 1;
    else if (m.move >= 0 && m.move < AREA) set(m.move, 9 + i);
  }

  const prev = turns < 1 ? pos : pos.prev ?? pos;
  const prevPrev = turns < 2 ? prev : pos.prevPrev ?? prev;
  const isTerritory = isTerritoryRuleset(pos.ruleset);
  fillLadders19(stones, pos.ko, scratchLad0, scratchWork, opp);
  fillLadders19(prev.stones, prev.ko, scratchLad1);
  fillLadders19(prevPrev.stones, prevPrev.ko, scratchLad2);
  // 对齐 KataGo 上游 nninputs.cpp：SCORING_TERRITORY 且 encorePhase < 2 时省略空间通道 18..19
  if (!isTerritory) {
    fillAreaMap19(stones, scratchArea);
  }

  for (let p = 0; p < AREA; p++) {
    if (scratchLad0[p]) set(p, 14);
    if (scratchLad1[p]) set(p, 15);
    if (scratchLad2[p]) set(p, 16);
    if (scratchWork[p]) set(p, 17);
    if (!isTerritory) {
      if (scratchArea[p] === pla) set(p, 18);
      else if (scratchArea[p] === opp) set(p, 19);
    }
  }

  const selfKomi = pla === WHITE ? pos.komi : -pos.komi;
  const bound = AREA + 20;
  const clampedKomi = Math.max(-bound, Math.min(bound, selfKomi));
  global[gOffset + 5] = clampedKomi / 20.0;
  // 对齐 KataGo NNInputs::fillRowV7：
  // [6],[7] 共同编码劫规则（KO_SIMPLE: 0,0 / KO_POSITIONAL: 1,0.5）
  global[gOffset + 6] = isTerritory ? 0.0 : 1.0;
  global[gOffset + 7] = isTerritory ? 0.0 : 0.5;
  // [8] multiStoneSuicideLegal (禁止多子自杀 = 0)
  global[gOffset + 8] = 0.0;
  // [9] scoringRule（SCORING_AREA = 0, SCORING_TERRITORY = 1）
  global[gOffset + 9] = isTerritory ? 1.0 : 0.0;
  // [10],[11] taxRule（TAX_NONE = 0,0 / TAX_SEKI = 1,0）
  global[gOffset + 10] = isTerritory ? 1.0 : 0.0;
  global[gOffset + 11] = 0.0;
  // [12],[13] encorePhase（主对弈阶段 = 0,0）
  global[gOffset + 12] = 0.0;
  global[gOffset + 13] = 0.0;
  // [14] passWouldEndPhase
  global[gOffset + 14] = passEnds ? 1.0 : 0.0;

  // [18] 仅数子规则（或二阶段 Encore）填充 19×19 奇数盘贴目奇偶波；日韩数目主阶段置 0
  if (!isTerritory) {
    const floorOdd = Math.floor((clampedKomi - 1) / 2) * 2 + 1;
    const delta = Math.max(0, Math.min(2, clampedKomi - floorOdd));
    global[gOffset + 18] = delta < 0.5 ? delta : delta < 1.5 ? 1 - delta : delta - 2;
  } else {
    global[gOffset + 18] = 0.0;
  }
}

const HUMAN_SL_RANKS = [
  '9d', '8d', '7d', '6d', '5d', '4d', '3d', '2d', '1d',
  '1k', '2k', '3k', '4k', '5k', '6k', '7k', '8k', '9k', '10k',
  '11k', '12k', '13k', '14k', '15k', '16k', '17k', '18k', '19k', '20k',
];

/** 填充 humanv0 人类棋风网络所需的 192 维元数据向量（如 rank_15k, rank_1d） */
export function fillHumanSlMeta19(
  profile: string,
  nextPlayer: PlayerColor,
  out: Float32Array<ArrayBufferLike> = new Float32Array(NUM_INPUT_META_CHANNELS_V1),
  offset = 0,
): Float32Array<ArrayBufferLike> {
  out.fill(0, offset, offset + NUM_INPUT_META_CHANNELS_V1);
  const rankName = profile.startsWith('rank_') ? profile.slice(5) : '10k';
  const idx = HUMAN_SL_RANKS.indexOf(rankName);
  const invRank = idx >= 0 ? idx + 1 : 19; // 默认 10k

  out[offset + 0] = 1; // pla is human
  out[offset + 1] = 1; // opp is human
  const RANK_START = 6;
  const RANK_LEN = 34;
  for (let i = 0; i < Math.min(invRank, RANK_LEN); i++) {
    out[offset + RANK_START + i] = 1;
    out[offset + RANK_START + RANK_LEN + i] = 1;
  }
  out[offset + 74] = 0.5;
  out[offset + 79] = 1; // byo-yomi
  out[offset + 82] = 0.4 * (Math.log(1200 + 60) - 6.5);
  out[offset + 83] = 0.3 * (Math.log(30 + 1) - 3.0);
  out[offset + 84] = 0.5 * (Math.log(5 + 2) - 1.5);
  out[offset + 86] = 0; // log(361/361) = 0 for 19x19

  // 2020-03-01 game date encoding
  const days = Math.round((Date.UTC(2020, 2, 1) - Date.UTC(1970, 0, 1)) / 86400000);
  let period = 7.0;
  const factor = Math.pow(80000, 1.0 / 31);
  const twopi = 2 * Math.PI;
  for (let i = 0; i < 32; i++) {
    const rev = days / period;
    out[offset + 87 + i * 2] = Math.cos(rev * twopi);
    out[offset + 87 + i * 2 + 1] = Math.sin(rev * twopi);
    period *= factor;
  }
  out[offset + 151 + 2] = 1; // SOURCE_KGS
  void nextPlayer;
  return out;
}
