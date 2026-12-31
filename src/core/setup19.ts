/**
 * 19×19 轻量自由摆子纯函数核心
 *
 * 用于人人对弈与死活题摆形：
 * - 摆子草稿与对局棋谱树彻底隔离，取消摆子不污染原局；
 * - 暂态允许无气棋子留在草稿盘面上方便继续摆棋，完成摆子时统一拦截 0 气棋块；
 * - 复用 GameTree19 的标准 AB/AW/PL 静态摆子能力，从第 0 手开始试下。
 */
import type { GoRuleset } from '../../shared/rules';
import type { PlayerColor } from '../../shared/types';
import {
  BLACK,
  Board19,
  D4,
  EMPTY,
  N,
  PASS,
  POINTS,
  ptX,
  ptY,
  type StoneNumColor,
  WHITE,
} from './board19';
import { GameTree19 } from './sgf';

export type SetupTool = 'black' | 'white' | 'erase';

export interface BoardSetupDraft {
  stones: ReadonlyMap<number, StoneNumColor>;
  toPlay: PlayerColor;
  tool: SetupTool;
}

const VALID_POINTS_SET = new Set<number>(POINTS);

function extractStonesFromBoard(board: Board19): Map<number, StoneNumColor> {
  const stones = new Map<number, StoneNumColor>();
  for (const p of POINTS) {
    const c = board.color[p];
    if (c === BLACK || c === WHITE) {
      stones.set(p, c);
    }
  }
  return stones;
}

/**
 * 从当前棋谱树初始化自由摆子草稿：
 * - 若原局本身包含静态摆子初形（`tree.setup.length > 0`），直接读取 `root.board`，便于试下中途重新编辑初形；
 * - 否则读取当前局面 `current.board`（兼容空盘、让子盘或行棋中途转为自由摆子）。
 */
export function createSetupDraftFromTree(tree: GameTree19): BoardSetupDraft {
  const sourceBoard = tree.setup.length > 0 ? tree.root.board : tree.current.board;
  return {
    stones: extractStonesFromBoard(sourceBoard),
    toPlay: sourceBoard.toPlay === WHITE ? 'white' : 'black',
    tool: 'black',
  };
}

/**
 * 在指定交叉点应用当前摆子工具（同色再点一次移除，方便快速修正）
 */
export function applySetupToolAtPoint(draft: BoardSetupDraft, p: number): BoardSetupDraft {
  if (!VALID_POINTS_SET.has(p)) return draft;
  const x = ptX(p);
  const y = ptY(p);
  if (x < 0 || x >= N || y < 0 || y >= N) return draft;

  const nextStones = new Map(draft.stones);
  if (draft.tool === 'erase') {
    if (!nextStones.delete(p)) return draft;
    return { ...draft, stones: nextStones };
  }

  const targetColor: StoneNumColor = draft.tool === 'white' ? WHITE : BLACK;
  if (nextStones.get(p) === targetColor) {
    nextStones.delete(p);
  } else {
    nextStones.set(p, targetColor);
  }
  return { ...draft, stones: nextStones };
}

export function clearSetupDraftStones(draft: BoardSetupDraft): BoardSetupDraft {
  return {
    ...draft,
    stones: new Map<number, StoneNumColor>(),
    toPlay: 'black',
  };
}

export function countSetupDraftStones(stones: ReadonlyMap<number, StoneNumColor>): {
  black: number;
  white: number;
} {
  let black = 0;
  let white = 0;
  for (const c of stones.values()) {
    if (c === BLACK) black++;
    else if (c === WHITE) white++;
  }
  return { black, white };
}

/**
 * 查找所有没有任何气的连通同色棋块中的交叉点（按棋盘行优先顺序返回）
 */
export function findZeroLibertySetupStones(stones: ReadonlyMap<number, StoneNumColor>): number[] {
  if (stones.size === 0) return [];
  const edgeProbe = new Board19();
  const visited = new Set<number>();
  const zeroLibertySet = new Set<number>();

  for (const startPt of POINTS) {
    const color = stones.get(startPt);
    if (!color || visited.has(startPt)) continue;

    const queue: number[] = [startPt];
    const chain: number[] = [];
    visited.add(startPt);
    let hasLiberty = false;

    while (queue.length > 0) {
      const cur = queue.pop()!;
      chain.push(cur);
      for (const d of D4) {
        const nb = cur + d;
        if (edgeProbe.color[nb] !== EMPTY) continue;
        const nbColor = stones.get(nb);
        if (!nbColor) {
          hasLiberty = true;
        } else if (nbColor === color && !visited.has(nb)) {
          visited.add(nb);
          queue.push(nb);
        }
      }
    }

    if (!hasLiberty) {
      for (const p of chain) zeroLibertySet.add(p);
    }
  }

  return POINTS.filter((p) => zeroLibertySet.has(p));
}

/**
 * 将摆子草稿构建为可直接交给 Board19Svg 渲染的预览盘面
 * - 有气棋块正常通过 Board19.play 填入，气数与棋串链表保持精确；
 * - 暂态无气草稿子直接写入色盘，保证编辑过程中棋子如实展示不消失。
 */
export function buildSetupPreviewBoard19(draft: BoardSetupDraft): Board19 {
  const b = new Board19();
  const zeroLibSet = new Set(findZeroLibertySetupStones(draft.stones));

  for (const p of POINTS) {
    const c = draft.stones.get(p);
    if (!c || zeroLibSet.has(p)) continue;
    b.toPlay = c;
    b.play(p);
  }

  for (const p of zeroLibSet) {
    const c = draft.stones.get(p);
    if (!c) continue;
    b.color[p] = c;
    b.head[p] = p;
    b.next[p] = p;
    b.size[p] = 1;
    b.libs[p] = 0;
  }

  b.toPlay = draft.toPlay === 'white' ? WHITE : BLACK;
  b.ko = 0;
  b.lastMove = PASS;
  b.lastMove2 = PASS;
  b.passes = 0;
  b.moveCount = 0;
  b.captures = [0, 0, 0];
  return b;
}

/**
 * 校验并提交摆子草稿为从第 0 手开始的新棋谱树（复用 AB/AW/PL）
 */
export function buildGameTreeFromSetupDraft(
  draft: BoardSetupDraft,
  komi = 7.5,
  ruleset: GoRuleset = 'chinese',
): { ok: true; tree: GameTree19 } | { ok: false; zeroLibertyPoints: number[] } {
  const zeroLibertyPoints = findZeroLibertySetupStones(draft.stones);
  if (zeroLibertyPoints.length > 0) {
    return { ok: false, zeroLibertyPoints };
  }

  const blackStones: Array<[number, StoneNumColor]> = [];
  const whiteStones: Array<[number, StoneNumColor]> = [];
  for (const p of POINTS) {
    const c = draft.stones.get(p);
    if (c === BLACK) blackStones.push([p, BLACK]);
    else if (c === WHITE) whiteStones.push([p, WHITE]);
  }
  const setup = [...blackStones, ...whiteStones];

  const tree = new GameTree19({
    ruleset,
    komi,
    setup: setup.length > 0 ? setup : undefined,
    handicap: 0,
  });
  tree.root.board.toPlay = draft.toPlay === 'white' ? WHITE : BLACK;
  return { ok: true, tree };
}
