import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Board19Svg } from '../src/components/Board19Svg';
import { BLACK, Board19, coordToPt, WHITE } from '../src/core/board19';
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
  const lateBoard = (toPlay: typeof BLACK | typeof WHITE): Board19 => {
    const b = new Board19();
    b.toPlay = toPlay;
    b.moveCount = 180;
    return b;
  };
  const analysis = (
    blackWinrate: number,
    blackScoreLead: number,
    settledRatio = 0.8,
  ): PositionAnalysis19 => {
    const blackOwnership = new Float32Array(361);
    const settledCount = Math.round(361 * settledRatio);
    for (let i = 0; i < settledCount; i++) {
      blackOwnership[i] = 0.85;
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

  it('初中级（3级及以下）不认输，改为停一手提议点目，且一条分支只提议一次', () => {
    const hopeless = analysis(0.998, 48);
    const board = lateBoard(WHITE);
    expect(shouldAiResign19({ board, kyu: 7, analysis: hopeless })).toBe(false);
    expect(shouldAiRequestCounting19({ board, kyu: 7, analysis: hopeless, aiHasPassed: false })).toBe(true);
    expect(shouldAiRequestCounting19({ board, kyu: 3, analysis: hopeless, aiHasPassed: false })).toBe(true);
    expect(shouldAiRequestCounting19({ board, kyu: 7, analysis: hopeless, aiHasPassed: true })).toBe(false);
  });

  it('2级及以上依旧投子认输，不走点目提议', () => {
    const hopeless = analysis(0.998, 48);
    const board = lateBoard(WHITE);
    expect(shouldAiResign19({ board, kyu: 2, analysis: hopeless })).toBe(true);
    expect(shouldAiRequestCounting19({ board, kyu: 2, analysis: hopeless, aiHasPassed: false })).toBe(false);
  });

  it('差距不够大、手数太早、盘面尚有大片未定空或 AI 领先时都不提议', () => {
    const board = lateBoard(WHITE);
    expect(shouldAiRequestCounting19({ board, kyu: 7, analysis: analysis(0.998, 20), aiHasPassed: false })).toBe(false);
    expect(shouldAiRequestCounting19({ board, kyu: 7, analysis: analysis(0.998, 40), aiHasPassed: false })).toBe(false);
    expect(shouldAiRequestCounting19({ board, kyu: 7, analysis: analysis(0.95, 48), aiHasPassed: false })).toBe(false);
    expect(shouldAiRequestCounting19({ board, kyu: 7, analysis: analysis(0.998, 55, 0.45), aiHasPassed: false })).toBe(false);
    expect(
      shouldAiRequestCounting19({ board: lateBoard(BLACK), kyu: 7, analysis: analysis(0.998, 48), aiHasPassed: false }),
    ).toBe(false);
    const early = lateBoard(WHITE);
    early.moveCount = 140;
    expect(shouldAiRequestCounting19({ board: early, kyu: 7, analysis: analysis(0.998, 48), aiHasPassed: false })).toBe(false);
  });

  it('按分支判断某方是否停过一手', () => {
    const tree = buildCaptureAndRefillTree();
    expect(hasPassedInLine19(tree.current, WHITE)).toBe(true);
    expect(hasPassedInLine19(tree.current, BLACK)).toBe(false);
  });
});
