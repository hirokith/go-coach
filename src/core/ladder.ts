/**
 * 19 路征子（Ladder）与战术紧气推演器
 */
import { BLACK, Board19, EMPTY, oppColor, type StoneNumColor, WHITE } from './board19';

/**
 * 棋串 p 当前处于被打吃状态（仅剩 1 气）且轮到其所属方逃跑，
 * 判断是否会被连续打吃征死。若必死则返回追捕手序列，能逃脱则返回 null。
 */
export function ladderCapture19(board: Board19, p: number, maxDepth = 80): number[] | null {
  const c = board.color[p];
  if (c !== BLACK && c !== WHITE) return null;
  const b = board.clone();
  b.toPlay = c;
  b.ko = 0;
  if (!b.inAtari(b.head[p]!)) return null;
  const seq: number[] = [];
  return defenderLoses(b, p, maxDepth, seq) ? seq : null;
}

/**
 * 棋串 p 当前剩 2 口气且轮到进攻方落子，
 * 判断进攻方能否通过叫吃任一气启动成立的征子。若成立则返回征子序列，否则返回 null。
 */
export function ladderThreat19(board: Board19, p: number, maxDepth = 80): number[] | null {
  const c = board.color[p];
  if (c !== BLACK && c !== WHITE) return null;
  const attacker = oppColor(c as StoneNumColor);
  const b = board.clone();
  b.toPlay = attacker;
  b.ko = 0;
  const libs = b.chainLibs(p);
  if (libs.length !== 2) return null;

  for (const a of libs) {
    if (!b.isLegal(a) || b.isSelfAtari(a, attacker, 1)) continue;
    const d = b.clone();
    d.play(a);
    const seq = [a];
    if (d.color[p] === EMPTY || defenderLoses(d, p, maxDepth, seq)) {
      return seq;
    }
  }
  return null;
}

function defenderLoses(b: Board19, p: number, depth: number, seq: number[]): boolean {
  const h = b.head[p]!;
  if (!b.inAtari(h)) return false;
  if (depth <= 0) return false;

  // 若相邻敌方包围棋串自身也在打吃状态，逃跑方可直接反提突围
  for (const e of b.adjacentEnemyChains(h)) {
    if (b.inAtari(e)) return false;
  }

  const lib = b.atariLib(h);
  if (lib === b.ko) return false;
  if (!b.isLegal(lib)) return true;

  const c = b.clone();
  c.play(lib);
  const libs = c.chainLibs(p);
  if (libs.length >= 3) return false;
  if (libs.length <= 1) {
    seq.push(lib);
    return true;
  }

  for (const a of libs) {
    if (!c.isLegal(a)) continue;
    const d = c.clone();
    d.play(a);
    const mark = seq.length;
    seq.push(lib, a);
    if (d.color[p] === EMPTY) return true;
    if (d.inAtari(d.head[p]!) && defenderLoses(d, p, depth - 1, seq)) {
      return true;
    }
    seq.length = mark;
  }
  return false;
}
