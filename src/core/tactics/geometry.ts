/**
 * 19×19 棋理几何辅助（九大区域、线位、连接判定、提子与打吃邻接扫描）
 *
 * 零 i18n 依赖，供 tactics/facts、presentation19 与 progressiveHint19 共用。
 */
import type { BoardRegion19 } from '../../../shared/types';
import {
  BLACK,
  type Board19,
  D4,
  EMPTY,
  N,
  POINTS,
  ptX,
  ptY,
  type StoneNumColor,
} from '../board19';

export const REGIONS_ORDER: readonly BoardRegion19[] = [
  'top_left',
  'top_side',
  'top_right',
  'left_side',
  'center',
  'right_side',
  'bottom_left',
  'bottom_side',
  'bottom_right',
];

export interface RegionZoneBounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** 19 路九大区域划分：0..5 为角边线带，6..12 为中腹段，13..18 为对侧角边线带 */
export function regionIndex19(p: number): number {
  const x = ptX(p);
  const y = ptY(p);
  const rx = x <= 5 ? 0 : x <= 12 ? 1 : 2;
  const ry = y <= 5 ? 0 : y <= 12 ? 1 : 2;
  return ry * 3 + rx;
}

export function regionOf19(p: number): BoardRegion19 {
  return REGIONS_ORDER[regionIndex19(p)]!;
}

/** 将九大语义区域严格映射为 19 路棋盘宽范围坐标框（与 regionIndex19 对齐，36~49 格） */
export function getRegionZoneBounds19(region: BoardRegion19): RegionZoneBounds {
  switch (region) {
    case 'top_left':
      return { x0: 0, y0: 0, x1: 5, y1: 5 };
    case 'top_side':
      return { x0: 6, y0: 0, x1: 12, y1: 5 };
    case 'top_right':
      return { x0: 13, y0: 0, x1: 18, y1: 5 };
    case 'left_side':
      return { x0: 0, y0: 6, x1: 5, y1: 12 };
    case 'center':
      return { x0: 6, y0: 6, x1: 12, y1: 12 };
    case 'right_side':
      return { x0: 13, y0: 6, x1: 18, y1: 12 };
    case 'bottom_left':
      return { x0: 0, y0: 13, x1: 5, y1: 18 };
    case 'bottom_side':
      return { x0: 6, y0: 13, x1: 12, y1: 18 };
    case 'bottom_right':
      return { x0: 13, y0: 13, x1: 18, y1: 18 };
  }
}

/** 计算交叉点线位（1 = 一线，3 = 三线，4 = 四线） */
export function lineHeight19(p: number): number {
  const x = ptX(p);
  const y = ptY(p);
  return Math.min(x, y, N - 1 - x, N - 1 - y) + 1;
}

export function manhattan19(a: number, b: number): number {
  return Math.abs(ptX(a) - ptX(b)) + Math.abs(ptY(a) - ptY(b));
}

export function signOfColor(c: StoneNumColor): number {
  return c === BLACK ? 1 : -1;
}

/** 检测空点 p 两侧同色棋串是否已经通过虎口（diagonal）或双（bamboo）自然连接 */
export function linkThrough19(
  board: Board19,
  p: number,
  c: StoneNumColor,
): 'diagonal' | 'bamboo' | null {
  for (const d of D4) {
    for (const e of D4) {
      if (e === d || e === -d) continue;
      const a = p + d;
      const b = p + e;
      if (
        board.color[a] === c &&
        board.color[b] === c &&
        board.head[a] !== board.head[b] &&
        board.color[p + d + e] === EMPTY
      ) {
        return 'diagonal';
      }
      const pairs = [p - d, p + d, p - d + e, p + d + e];
      if (
        pairs.every((q) => board.color[q] === c) &&
        board.color[b] === EMPTY &&
        board.head[p - d] !== board.head[p + d]
      ) {
        return 'bamboo';
      }
    }
  }
  return null;
}

/** 扫描落子后被提掉的对方棋子交叉点 */
export function collectCapturedPoints19(
  before: Board19,
  after: Board19,
  opp: StoneNumColor,
): number[] {
  return POINTS.filter((p) => before.color[p] === opp && after.color[p] === EMPTY);
}

/**
 * 扫描落子点四周处于打吃（1 气）状态的对方棋串代表点。
 * 传入 before 时仅收集“本手新陷入打吃”的棋串；未传入时收集全部相邻 1 气棋串。
 */
export function collectAtariEnemyPoints19(
  after: Board19,
  move: number,
  opp: StoneNumColor,
  before?: Board19,
): number[] {
  const seenEnemy = new Set<number>();
  const atariEnemyPoints: number[] = [];
  for (const d of D4) {
    const q = move + d;
    if (after.color[q] !== opp) continue;
    const hq = after.head[q]!;
    if (seenEnemy.has(hq)) continue;
    seenEnemy.add(hq);
    if (!after.inAtari(hq)) continue;
    if (before?.inAtari(before.head[q]!)) continue;
    atariEnemyPoints.push(q);
  }
  return atariEnemyPoints;
}
