/**
 * 19×19 高速一维加边围棋棋盘与规则引擎
 *
 * 采用 (19+2)×(19+2) = 441 一维哨兵边界数组消除越界分支；
 * 棋串使用循环单链表存储，并维护伪气数、伪气坐标和与平方和，
 * 利用柯西不等式取等条件 (libSum^2 === libs * libSumSq) O(1) 判定打吃。
 */

export const N = 19;
export const AREA = N * N; // 361
export const W = N + 2; // 21
export const SIZE = W * W; // 441

export const EMPTY = 0 as const;
export const BLACK = 1 as const;
export const WHITE = 2 as const;
export const EDGE = 3 as const;
export type CellColor = 0 | 1 | 2 | 3;
export type StoneNumColor = 1 | 2;

export const PASS = -1 as const;
export const D4 = [-W, -1, 1, W] as const;
export const DIAG = [-W - 1, -W + 1, W - 1, W + 1] as const;

export const pt = (x: number, y: number): number => (y + 1) * W + (x + 1);
export const ptX = (p: number): number => (p % W) - 1;
export const ptY = (p: number): number => ((p / W) | 0) - 1;
export const oppColor = (c: StoneNumColor): StoneNumColor => (c === BLACK ? WHITE : BLACK);

export const toFlatIndex = (p: number): number => (p === PASS ? AREA : ptY(p) * N + ptX(p));
export const fromFlatIndex = (idx: number): number =>
  idx === AREA || idx < 0 ? PASS : pt(idx % N, (idx / N) | 0);

/** 棋盘全部 361 个交叉点（按行优先 y=0..18, x=0..18） */
export const POINTS: readonly number[] = (() => {
  const arr: number[] = [];
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) arr.push(pt(x, y));
  }
  return arr;
})();

/** GTP 标准横坐标（跳过 I） */
export const COLS_19 = 'ABCDEFGHJKLMNOPQRST';

export function ptToCoord(p: number): string {
  if (p === PASS) return 'PASS';
  const x = ptX(p);
  const y = ptY(p);
  if (x < 0 || x >= N || y < 0 || y >= N) return 'PASS';
  return `${COLS_19[x]}${N - y}`;
}

export function coordToPt(coord: string): number | null {
  const s = coord.trim().toUpperCase();
  if (s === 'PASS' || s === 'TT' || s === '') return PASS;
  const colChar = s[0];
  if (!colChar) return null;
  const x = COLS_19.indexOf(colChar);
  const row = Number.parseInt(s.slice(1), 10);
  if (x < 0 || !Number.isInteger(row) || row < 1 || row > N) return null;
  return pt(x, N - row);
}

/** 19 路标准 9 星位（0-indexed [x, y]） */
export const STAR_POINTS_19: ReadonlyArray<readonly [number, number]> = [
  [3, 3], [9, 3], [15, 3],
  [3, 9], [9, 9], [15, 9],
  [3, 15], [9, 15], [15, 15],
];

/** 19 路中国规则标准让子星位表（2~9 子） */
export const HANDICAP_19: Record<number, ReadonlyArray<readonly [number, number]>> = {
  2: [[15, 3], [3, 15]],
  3: [[15, 3], [3, 15], [15, 15]],
  4: [[15, 3], [3, 15], [15, 15], [3, 3]],
  5: [[15, 3], [3, 15], [15, 15], [3, 3], [9, 9]],
  6: [[15, 3], [3, 15], [15, 15], [3, 3], [3, 9], [15, 9]],
  7: [[15, 3], [3, 15], [15, 15], [3, 3], [3, 9], [15, 9], [9, 9]],
  8: [[15, 3], [3, 15], [15, 15], [3, 3], [3, 9], [15, 9], [9, 3], [9, 15]],
  9: [[15, 3], [3, 15], [15, 15], [3, 3], [3, 9], [15, 9], [9, 3], [9, 15], [9, 9]],
};

// 固定种子 PRNG 生成可复现的 Zobrist 哈希表
let zobristSeed = 0x9e3779b9;
function nextRand32(): number {
  zobristSeed ^= zobristSeed << 13;
  zobristSeed ^= zobristSeed >>> 17;
  zobristSeed ^= zobristSeed << 5;
  return zobristSeed >>> 0;
}

const ZA: [null, Uint32Array, Uint32Array] = [null, new Uint32Array(SIZE), new Uint32Array(SIZE)];
const ZB: [null, Uint32Array, Uint32Array] = [null, new Uint32Array(SIZE), new Uint32Array(SIZE)];
for (let c = 1 as 1 | 2; c <= 2; c = (c + 1) as 1 | 2) {
  for (let p = 0; p < SIZE; p++) {
    ZA[c][p] = nextRand32();
    ZB[c][p] = nextRand32();
  }
}

export class Board19 {
  readonly color = new Uint8Array(SIZE);
  readonly head = new Int16Array(SIZE);
  readonly next = new Int16Array(SIZE);
  readonly size = new Int16Array(SIZE);
  readonly libs = new Int32Array(SIZE);
  readonly libSum = new Float64Array(SIZE);
  readonly libSumSq = new Float64Array(SIZE);
  private readonly mark = new Int32Array(SIZE);
  private stamp = 0;

  ko = 0;
  toPlay: StoneNumColor = BLACK;
  lastMove: number = PASS;
  lastMove2: number = PASS;
  passes = 0;
  moveCount = 0;
  captures: [number, number, number] = [0, 0, 0];
  hashA = 0;
  hashB = 0;

  readonly empty = new Int16Array(AREA);
  readonly emptyIdx = new Int16Array(SIZE);
  emptyCount = 0;

  constructor() {
    this.color.fill(EDGE);
    for (const p of POINTS) {
      this.color[p] = EMPTY;
      this.emptyIdx[p] = this.emptyCount;
      this.empty[this.emptyCount++] = p;
    }
  }

  clone(): Board19 {
    const b = new Board19();
    b.copyFrom(this);
    return b;
  }

  copyFrom(o: Board19): void {
    this.color.set(o.color);
    this.head.set(o.head);
    this.next.set(o.next);
    this.size.set(o.size);
    this.libs.set(o.libs);
    this.libSum.set(o.libSum);
    this.libSumSq.set(o.libSumSq);
    this.ko = o.ko;
    this.toPlay = o.toPlay;
    this.lastMove = o.lastMove;
    this.lastMove2 = o.lastMove2;
    this.passes = o.passes;
    this.moveCount = o.moveCount;
    this.captures[1] = o.captures[1];
    this.captures[2] = o.captures[2];
    this.hashA = o.hashA;
    this.hashB = o.hashB;
    this.empty.set(o.empty);
    this.emptyIdx.set(o.emptyIdx);
    this.emptyCount = o.emptyCount;
  }

  /** 53-bit 局面哈希（仅棋子分布，用于全局同形禁着判定） */
  get hash(): number {
    return (this.hashA >>> 0) * 2097152 + (this.hashB >>> 11);
  }

  inAtari(h: number): boolean {
    const n = this.libs[h]!;
    return n > 0 && this.libSum[h]! * this.libSum[h]! === n * this.libSumSq[h]!;
  }

  /** 仅在 inAtari(h) 为 true 时返回唯一气点 */
  atariLib(h: number): number {
    return Math.round(this.libSum[h]! / this.libs[h]!);
  }

  isLegal(p: number, c: StoneNumColor = this.toPlay): boolean {
    if (p === PASS) return true;
    const col = this.color;
    if (col[p] !== EMPTY || (p === this.ko && c === this.toPlay)) return false;
    for (let i = 0; i < 4; i++) {
      const q = p + D4[i]!;
      const cq = col[q]!;
      if (cq === EMPTY) return true;
      if (cq === EDGE) continue;
      const atari = this.inAtari(this.head[q]!);
      if (cq === c ? !atari : atari) return true;
    }
    return false;
  }

  /** 为当前执子方落子（调用前需已确认合法），返回提子数量 */
  play(p: number): number {
    const c = this.toPlay;
    const o = oppColor(c);
    this.ko = 0;
    this.lastMove2 = this.lastMove;
    this.lastMove = p;
    this.toPlay = o;
    this.moveCount++;
    if (p === PASS) {
      this.passes++;
      return 0;
    }
    this.passes = 0;

    const { color, head, next, size, libs, libSum, libSumSq } = this;
    const ei = this.emptyIdx[p]!;
    const moved = this.empty[--this.emptyCount]!;
    this.empty[ei] = moved;
    this.emptyIdx[moved] = ei;

    color[p] = c;
    head[p] = p;
    next[p] = p;
    size[p] = 1;
    libs[p] = 0;
    libSum[p] = 0;
    libSumSq[p] = 0;
    this.hashA = (this.hashA ^ ZA[c][p]!) >>> 0;
    this.hashB = (this.hashB ^ ZB[c][p]!) >>> 0;
    const pp = p * p;

    for (let i = 0; i < 4; i++) {
      const q = p + D4[i]!;
      const cq = color[q]!;
      if (cq === EMPTY) {
        libs[p]!++;
        libSum[p]! += q;
        libSumSq[p]! += q * q;
      } else if (cq !== EDGE) {
        const h = head[q]!;
        libs[h]!--;
        libSum[h]! -= p;
        libSumSq[h]! -= pp;
      }
    }

    for (let i = 0; i < 4; i++) {
      const q = p + D4[i]!;
      if (color[q] === c && head[q] !== head[p]) {
        this.mergeChains(head[p]!, head[q]!);
      }
    }

    let captured = 0;
    let capPoint = 0;
    for (let i = 0; i < 4; i++) {
      const q = p + D4[i]!;
      if (color[q] === o && libs[head[q]!] === 0) {
        const hq = head[q]!;
        captured += size[hq]!;
        capPoint = q;
        this.removeChain(hq);
      }
    }

    if (captured > 0) {
      this.captures[c] += captured;
      const h = head[p]!;
      if (captured === 1 && size[h] === 1 && libs[h] === 1) {
        this.ko = capPoint;
      }
    }
    return captured;
  }

  private mergeChains(a: number, b: number): void {
    const { head, next, size, libs, libSum, libSumSq } = this;
    let ra = a;
    let rb = b;
    if (size[ra]! < size[rb]!) {
      const t = ra;
      ra = rb;
      rb = t;
    }
    let s = rb;
    do {
      head[s] = ra;
      s = next[s]!;
    } while (s !== rb);
    const t = next[ra]!;
    next[ra] = next[rb]!;
    next[rb] = t;
    size[ra]! += size[rb]!;
    libs[ra]! += libs[rb]!;
    libSum[ra]! += libSum[rb]!;
    libSumSq[ra]! += libSumSq[rb]!;
  }

  private removeChain(h: number): void {
    const { color, head, next, libs, libSum, libSumSq } = this;
    const c = color[h] as StoneNumColor;
    let s = h;
    do {
      color[s] = EMPTY;
      this.hashA = (this.hashA ^ ZA[c][s]!) >>> 0;
      this.hashB = (this.hashB ^ ZB[c][s]!) >>> 0;
      this.emptyIdx[s] = this.emptyCount;
      this.empty[this.emptyCount++] = s;
      s = next[s]!;
    } while (s !== h);

    s = h;
    do {
      for (let i = 0; i < 4; i++) {
        const q = s + D4[i]!;
        const cq = color[q]!;
        if (cq === BLACK || cq === WHITE) {
          const hq = head[q]!;
          libs[hq]!++;
          libSum[hq]! += s;
          libSumSq[hq]! += s * s;
        }
      }
      s = next[s]!;
    } while (s !== h);
  }

  chainStones(p: number): number[] {
    const out: number[] = [];
    const h = this.head[p]!;
    let s = h;
    do {
      out.push(s);
      s = this.next[s]!;
    } while (s !== h);
    return out;
  }

  chainLibs(p: number): number[] {
    const out: number[] = [];
    const st = ++this.stamp;
    const h = this.head[p]!;
    let s = h;
    do {
      for (let i = 0; i < 4; i++) {
        const q = s + D4[i]!;
        if (this.color[q] === EMPTY && this.mark[q] !== st) {
          this.mark[q] = st;
          out.push(q);
        }
      }
      s = this.next[s]!;
    } while (s !== h);
    return out;
  }

  libCount(p: number): number {
    return this.chainLibs(p).length;
  }

  adjacentEnemyChains(p: number): number[] {
    const out: number[] = [];
    const st = ++this.stamp;
    const h = this.head[p]!;
    const o = oppColor(this.color[p] as StoneNumColor);
    let s = h;
    do {
      for (let i = 0; i < 4; i++) {
        const q = s + D4[i]!;
        if (this.color[q] === o) {
          const hq = this.head[q]!;
          if (this.mark[hq] !== st) {
            this.mark[hq] = st;
            out.push(hq);
          }
        }
      }
      s = this.next[s]!;
    } while (s !== h);
    return out;
  }

  libsAfter(p: number, c: StoneNumColor, max = 3): number {
    const { color, mark, head, next } = this;
    const st = ++this.stamp;
    const o = oppColor(c);
    let n = 0;
    mark[p] = st;
    for (let i = 0; i < 4; i++) {
      const q = p + D4[i]!;
      if (color[q] === EMPTY) {
        mark[q] = st;
        if (++n >= max) return n;
      }
    }
    for (let i = 0; i < 4; i++) {
      const q = p + D4[i]!;
      if (color[q] !== c) continue;
      const h = head[q]!;
      if (mark[h] === st) continue;
      mark[h] = st;
      let s = h;
      do {
        for (let j = 0; j < 4; j++) {
          const r = s + D4[j]!;
          if (color[r] === EMPTY && mark[r] !== st) {
            mark[r] = st;
            if (++n >= max) return n;
          }
        }
        s = next[s]!;
      } while (s !== h);
    }
    for (let i = 0; i < 4; i++) {
      const q = p + D4[i]!;
      if (color[q] !== o) continue;
      const h = head[q]!;
      if (!this.inAtari(h)) continue;
      let s = h;
      do {
        if (mark[s] !== st) {
          let touches = false;
          for (let j = 0; j < 4 && !touches; j++) {
            const r = s + D4[j]!;
            touches = r === p || (color[r] === c && mark[head[r]!] === st);
          }
          if (touches) {
            mark[s] = st;
            if (++n >= max) return n;
          }
        }
        s = next[s]!;
      } while (s !== h);
    }
    return n;
  }

  isSelfAtari(p: number, c: StoneNumColor, minSize = 1): boolean {
    if (this.libsAfter(p, c, 2) >= 2) return false;
    if (minSize <= 1) return true;
    let sz = 1;
    const st = ++this.stamp;
    for (let i = 0; i < 4; i++) {
      const q = p + D4[i]!;
      if (this.color[q] !== c) continue;
      const h = this.head[q]!;
      if (this.mark[h] !== st) {
        this.mark[h] = st;
        sz += this.size[h]!;
      }
    }
    return sz >= minSize;
  }

  /** 单点真眼形态判定（四邻均为己方或边界，且对角控制权不构成假眼） */
  isEyeish(p: number, c: StoneNumColor): boolean {
    const col = this.color;
    for (let i = 0; i < 4; i++) {
      const cq = col[p + D4[i]!];
      if (cq !== c && cq !== EDGE) return false;
    }
    let bad = 0;
    let edge = 0;
    const o = oppColor(c);
    for (let i = 0; i < 4; i++) {
      const cq = col[p + DIAG[i]!];
      if (cq === o) bad++;
      else if (cq === EDGE) edge = 1;
    }
    return bad + edge < 2;
  }

  /** 中国规则数子法（子空皆地，dead 死子集合视为提净归对方） */
  areaScore(dead?: ReadonlySet<number>): { black: number; white: number; owner: Int8Array } {
    const col = new Uint8Array(this.color);
    if (dead) {
      for (const p of dead) col[p] = EMPTY;
    }
    const owner = new Int8Array(SIZE);
    const seen = new Uint8Array(SIZE);
    let black = 0;
    let white = 0;

    for (const p of POINTS) {
      if (col[p] === BLACK) {
        black++;
        owner[p] = BLACK;
        continue;
      }
      if (col[p] === WHITE) {
        white++;
        owner[p] = WHITE;
        continue;
      }
      if (seen[p]) continue;
      const region = [p];
      const stack = [p];
      seen[p] = 1;
      let touch = 0;
      while (stack.length > 0) {
        const q = stack.pop()!;
        for (const d of D4) {
          const r = q + d;
          const cr = col[r]!;
          if (cr === EMPTY) {
            if (!seen[r]) {
              seen[r] = 1;
              region.push(r);
              stack.push(r);
            }
          } else if (cr !== EDGE) {
            touch |= cr;
          }
        }
      }
      if (touch === BLACK || touch === WHITE) {
        for (const q of region) owner[q] = touch;
        if (touch === BLACK) black += region.length;
        else white += region.length;
      }
    }
    return { black, white, owner };
  }

  /** 统计当前盘面活子数（黑/白），供数目法等效贴目计算与残局校验使用 */
  countStones(): { black: number; white: number } {
    let black = 0;
    let white = 0;
    for (const p of POINTS) {
      const c = this.color[p];
      if (c === BLACK) black++;
      else if (c === WHITE) white++;
    }
    return { black, white };
  }

  /**
   * 数目法（日/韩规则）盘面统计：纯围空 + 提子 + 盘面死子（不含贴目）。
   * - 黑方得分 = 黑纯围空 + captures[BLACK] + 盘面死白子
   * - 白方得分 = 白纯围空 + captures[WHITE] + 盘面死黑子
   */
  territoryScore(dead?: ReadonlySet<number>): {
    black: number;
    white: number;
    blackTerritory: number;
    whiteTerritory: number;
    blackCaptures: number;
    whiteCaptures: number;
    deadWhite: number;
    deadBlack: number;
    owner: Int8Array;
  } {
    const col = new Uint8Array(this.color);
    let deadBlack = 0;
    let deadWhite = 0;
    if (dead) {
      for (const p of dead) {
        if (this.color[p] === BLACK) {
          deadBlack++;
          col[p] = EMPTY;
        } else if (this.color[p] === WHITE) {
          deadWhite++;
          col[p] = EMPTY;
        }
      }
    }
    const owner = new Int8Array(SIZE);
    const seen = new Uint8Array(SIZE);
    const chainId = new Int16Array(SIZE).fill(-1);
    const chainColor: StoneNumColor[] = [];

    // 1. 给活棋块编号（死子已在 col 中移除）
    for (const p of POINTS) {
      const cp = col[p]!;
      if ((cp !== BLACK && cp !== WHITE) || chainId[p] !== -1) continue;
      const cid = chainColor.length;
      chainColor.push(cp);
      const stack = [p];
      chainId[p] = cid;
      while (stack.length > 0) {
        const q = stack.pop()!;
        for (const d of D4) {
          const r = q + d;
          if (col[r] === cp && chainId[r] === -1) {
            chainId[r] = cid;
            stack.push(r);
          }
        }
      }
    }

    // 2. 划分连通空区并记录相邻黑白棋块
    const regions: Array<{
      points: number[];
      touch: number;
      blackChains: Set<number>;
      whiteChains: Set<number>;
    }> = [];
    for (const p of POINTS) {
      if (col[p] !== EMPTY || seen[p]) continue;
      const points = [p];
      const stack = [p];
      const blackChains = new Set<number>();
      const whiteChains = new Set<number>();
      seen[p] = 1;
      let touch = 0;
      while (stack.length > 0) {
        const q = stack.pop()!;
        for (const d of D4) {
          const r = q + d;
          const cr = col[r]!;
          if (cr === EMPTY) {
            if (!seen[r]) {
              seen[r] = 1;
              points.push(r);
              stack.push(r);
            }
          } else if (cr === BLACK || cr === WHITE) {
            touch |= cr;
            const cid = chainId[r]!;
            if (cr === BLACK) blackChains.add(cid);
            else whiteChains.add(cid);
          }
        }
      }
      regions.push({ points, touch, blackChains, whiteChains });
    }

    // 3. 记录每个棋块相邻的单色围空区，判断独立活棋（≥2 眼或围空 ≥5）
    const chainRegions: number[][] = chainColor.map(() => []);
    for (let idx = 0; idx < regions.length; idx++) {
      const reg = regions[idx]!;
      if (reg.touch === BLACK) {
        for (const cid of reg.blackChains) chainRegions[cid]!.push(idx);
      } else if (reg.touch === WHITE) {
        for (const cid of reg.whiteChains) chainRegions[cid]!.push(idx);
      }
    }
    const chainIndepAlive = new Uint8Array(chainColor.length);
    for (let cid = 0; cid < chainColor.length; cid++) {
      const regs = chainRegions[cid]!;
      if (regs.length >= 2 || regs.some((ri) => regions[ri]!.points.length >= 5)) {
        chainIndepAlive[cid] = 1;
      }
    }

    // 4. 识别双活（Seki）：局部共享公气区同时接触未独立做活的黑白棋块
    const inSeki = new Uint8Array(chainColor.length);
    for (const reg of regions) {
      if (reg.touch !== (BLACK | WHITE)) continue;
      let hasDirectSharedPoint = false;
      if (reg.points.length <= 3) {
        for (const q of reg.points) {
          let adjColors = 0;
          for (const d of D4) {
            const cr = col[q + d]!;
            if (cr === BLACK || cr === WHITE) adjColors |= cr;
          }
          if (adjColors === (BLACK | WHITE)) {
            hasDirectSharedPoint = true;
            break;
          }
        }
      }
      if (reg.points.length > 2 && !(reg.points.length <= 3 && hasDirectSharedPoint)) continue;
      const nonAliveB = [...reg.blackChains].filter((cid) => !chainIndepAlive[cid]);
      const nonAliveW = [...reg.whiteChains].filter((cid) => !chainIndepAlive[cid]);
      if (nonAliveB.length > 0 && nonAliveW.length > 0) {
        for (const cid of nonAliveB) inSeki[cid] = 1;
        for (const cid of nonAliveW) inSeki[cid] = 1;
      }
    }

    // 5. 日韩数目：排除双活棋块围住的小眼位（≤4 目且无独立活棋相邻）
    let blackTerritory = 0;
    let whiteTerritory = 0;
    for (const reg of regions) {
      if (reg.touch !== BLACK && reg.touch !== WHITE) continue;
      const borderChains = reg.touch === BLACK ? reg.blackChains : reg.whiteChains;
      const hasSekiBorder = [...borderChains].some((cid) => inSeki[cid] === 1);
      const hasIndepAliveBorder = [...borderChains].some((cid) => chainIndepAlive[cid] === 1);
      if (reg.points.length <= 4 && hasSekiBorder && !hasIndepAliveBorder) {
        continue;
      }
      for (const q of reg.points) owner[q] = reg.touch;
      if (reg.touch === BLACK) blackTerritory += reg.points.length;
      else whiteTerritory += reg.points.length;
    }

    const blackCaptures = this.captures[BLACK];
    const whiteCaptures = this.captures[WHITE];
    return {
      black: blackTerritory + blackCaptures + deadWhite,
      white: whiteTerritory + whiteCaptures + deadBlack,
      blackTerritory,
      whiteTerritory,
      blackCaptures,
      whiteCaptures,
      deadWhite,
      deadBlack,
      owner,
    };
  }

  /** 导出 361 长度平铺数组（0 空，1 黑，2 白）供 KataGo 特征层使用 */
  toFlatStones(out = new Uint8Array(AREA)): Uint8Array {
    for (let i = 0; i < AREA; i++) {
      out[i] = this.color[POINTS[i]!]!;
    }
    return out;
  }
}

export const SYMMETRIES_19: readonly Int16Array[] = (() => {
  const list: Int16Array[] = [];
  for (let k = 0; k < 8; k++) {
    const map = new Int16Array(SIZE);
    for (let p = 0; p < SIZE; p++) map[p] = p;
    for (const p of POINTS) {
      let x = ptX(p);
      let y = ptY(p);
      if (k & 1) x = N - 1 - x;
      if (k & 2) y = N - 1 - y;
      if (k & 4) [x, y] = [y, x];
      map[p] = pt(x, y);
    }
    list.push(map);
  }
  return list;
})();

export function boardSymmetries19(b: Board19): Int16Array[] {
  const out: Int16Array[] = [];
  const col = b.color;
  for (let k = 1; k < 8; k++) {
    const m = SYMMETRIES_19[k]!;
    if (b.ko && m[b.ko] !== b.ko) continue;
    let same = true;
    for (const p of POINTS) {
      if (col[m[p]!] !== col[p]) {
        same = false;
        break;
      }
    }
    if (same) out.push(m);
  }
  return out;
}
