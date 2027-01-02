import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Board19Svg } from '../src/components/Board19Svg';
import { BLACK, Board19, coordToPt, pt, WHITE } from '../src/core/board19';
import type { PositionAnalysis19 } from '../src/core/explain19';
import { buildMoveNumberMap19, GameTree19, hasPassedInLine19 } from '../src/core/sgf';
import { shouldAiRequestCounting19, shouldAiResign19 } from '../src/engine/mcts19';

const at = (coord: string): number => coordToPt(coord)!;

function buildCaptureAndRefillTree(): GameTree19 {
  const tree = new GameTree19({ komi: 7.5 });
  tree.play(at('B1')); // 1 黑
  tree.play(at('A1')); // 2 白
  tree.play(at('A2')); // 3 黑提掉 A1
  tree.pass(); // 4 白停一手
  tree.play(at('A1')); // 5 黑在被提的点复落
  return tree;
}

describe('一键展示手数', () => {
  it('只给盘上仍在的棋子编号：被提的不编号，同点复落取最新一手，停一手不占编号', () => {
    const numbers = buildMoveNumberMap19(buildCaptureAndRefillTree().current);
    expect(numbers.get(at('B1'))).toBe(1);
    expect(numbers.get(at('A2'))).toBe(3);
    expect(numbers.get(at('A1'))).toBe(5);
    expect(numbers.size).toBe(3);
  });

  it('棋盘渲染手数，最新一手用数字替代红点；打开气数显示时让位给气数', () => {
    const tree = buildCaptureAndRefillTree();
    const baseProps = {
      board: tree.board,
      lastMove: at('A1'),
      interactive: false,
      confirmTap: false,
      moveNumbers: buildMoveNumberMap19(tree.current),
      onPlayPoint: () => {},
    };

    const html = renderToStaticMarkup(React.createElement(Board19Svg, { ...baseProps, showLiberties: false }));
    const rendered = [...html.matchAll(/data-move-number="(\d+)"/g)].map((m) => Number(m[1]));
    expect(rendered.sort((a, b) => a - b)).toEqual([1, 3, 5]);
    expect(html).not.toContain('data-last-move-marker');

    const withLiberties = renderToStaticMarkup(
      React.createElement(Board19Svg, { ...baseProps, showLiberties: true }),
    );
    expect(withLiberties).not.toContain('data-move-number');
  });
});

describe('大局已定时的收尾', () => {
  const buildClosedBoard = (toPlay: typeof BLACK | typeof WHITE, moveCount = 180): Board19 => {
    const b = new Board19();
    for (let y = 0; y < 19; y++) {
      b.toPlay = BLACK;
      b.play(pt(9, y));
      b.toPlay = WHITE;
      b.play(pt(10, y));
    }
    b.toPlay = toPlay;
    b.moveCount = moveCount;
    return b;
  };
  const settledOwnership = (): Float32Array => {
    const own = new Float32Array(361);
    for (let y = 0; y < 19; y++) {
      for (let x = 0; x < 19; x++) {
        own[y * 19 + x] = x <= 9 ? 0.92 : -0.92;
      }
    }
    return own;
  };
  const analysis = (
    blackWinrate: number,
    blackScoreLead: number,
    settledRatio = 0.8,
    closed = true,
  ): PositionAnalysis19 => {
    const blackOwnership = closed ? settledOwnership() : new Float32Array(361);
    if (!closed) {
      const settledCount = Math.round(361 * settledRatio);
      for (let i = 0; i < settledCount; i++) {
        blackOwnership[i] = 0.85;
      }
    }
    return {
      toPlay: WHITE,
      visits: 1,
      blackWinrate,
      blackScoreLead,
      blackOwnership,
      moves: [],
      policy: new Float32Array(362),
    };
  };

  it('初中级（3级及以下）仅在已实际封口收束时才允许提议点目，且一条分支只提议一次；未封口盘面绝不强制停手', () => {
    const hopelessClosed = analysis(0.998, 48, 1, true);
    const closedBoard = buildClosedBoard(WHITE, 180);
    expect(shouldAiResign19({ board: closedBoard, kyu: 7, analysis: hopelessClosed })).toBe(false);
    expect(shouldAiRequestCounting19({ board: closedBoard, kyu: 7, analysis: hopelessClosed, aiHasPassed: false })).toBe(true);
    expect(shouldAiRequestCounting19({ board: closedBoard, kyu: 3, analysis: hopelessClosed, aiHasPassed: false })).toBe(true);
    expect(shouldAiRequestCounting19({ board: closedBoard, kyu: 7, analysis: hopelessClosed, aiHasPassed: true })).toBe(false);

    // 未封口盘面即便归属比例 80% 且大劣，也绝不返回 true
    const openBoard = new Board19();
    openBoard.toPlay = WHITE;
    openBoard.moveCount = 180;
    expect(
      shouldAiRequestCounting19({ board: openBoard, kyu: 7, analysis: analysis(0.998, 67, 0.8, false), aiHasPassed: false }),
    ).toBe(false);
  });

  it('2级及以上依旧投子认输，不走点目提议', () => {
    const hopeless = analysis(0.998, 48, 1, true);
    const board = buildClosedBoard(WHITE, 180);
    expect(shouldAiResign19({ board, kyu: 2, analysis: hopeless })).toBe(true);
    expect(shouldAiRequestCounting19({ board, kyu: 2, analysis: hopeless, aiHasPassed: false })).toBe(false);
  });

  it('差距不够大、手数太早、盘面尚有大片未定空或 AI 领先时都不提议', () => {
    const board = buildClosedBoard(WHITE, 180);
    expect(shouldAiRequestCounting19({ board, kyu: 7, analysis: analysis(0.998, 20), aiHasPassed: false })).toBe(false);
    expect(shouldAiRequestCounting19({ board, kyu: 7, analysis: analysis(0.998, 40), aiHasPassed: false })).toBe(false);
    expect(shouldAiRequestCounting19({ board, kyu: 7, analysis: analysis(0.95, 48), aiHasPassed: false })).toBe(false);
    expect(shouldAiRequestCounting19({ board, kyu: 7, analysis: analysis(0.998, 55, 0.45, false), aiHasPassed: false })).toBe(false);
    expect(
      shouldAiRequestCounting19({ board: buildClosedBoard(BLACK, 180), kyu: 7, analysis: analysis(0.998, 48), aiHasPassed: false }),
    ).toBe(false);
    const early = buildClosedBoard(WHITE, 140);
    expect(shouldAiRequestCounting19({ board: early, kyu: 7, analysis: analysis(0.998, 48), aiHasPassed: false })).toBe(false);
  });

  it('按分支判断某方是否停过一手', () => {
    const tree = buildCaptureAndRefillTree();
    expect(hasPassedInLine19(tree.current, WHITE)).toBe(true);
    expect(hasPassedInLine19(tree.current, BLACK)).toBe(false);
  });
});
