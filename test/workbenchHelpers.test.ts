import { describe, expect, it } from 'vitest';
import { BLACK, coordToPt, WHITE } from '../src/core/board19';
import { buildInitialTopCoords } from '../src/core/drillSession';
import { buildDrillSolutionSlide19 } from '../src/core/presentation19';
import { GameTree19 } from '../src/core/sgf';
import {
  deriveFinishedScoringFromTree,
  formatCompactResultZh,
  formatGameRuleSummary,
  goToMainLineMove,
  splitProseSectionForMove,
} from '../src/core/workbenchHelpers';

describe('workbenchHelpers', () => {
  it('formatGameRuleSummary 正确区分分先、让子与自定义贴目', () => {
    expect(formatGameRuleSummary()).toBe('黑贴 7.5 目');
    expect(formatGameRuleSummary(0, 6.5)).toBe('黑贴 6.5 目');
    expect(formatGameRuleSummary(3, 0.5)).toBe('让 3 子 · 黑贴 0.5 目');
    expect(formatGameRuleSummary(4)).toBe('让 4 子 · 黑贴 0.5 目');
    expect(formatCompactResultZh('黑胜 235.5 目（中国规则贴 7.5 目）')).toBe('黑胜 235.5 目');
    expect(formatCompactResultZh('黑胜 12.5 目（中国规则贴 -0.5 目）')).toBe('黑胜 12.5 目');
    expect(formatCompactResultZh('白胜 2.5 目')).toBe('白胜 2.5 目');
  });

  it('deriveFinishedScoringFromTree 识别未终局、中盘胜与数子胜', () => {
    const ongoing = new GameTree19({ komi: 7.5 });
    ongoing.play(coordToPt('D4')!);
    expect(deriveFinishedScoringFromTree(ongoing)).toBeNull();

    const resignTree = new GameTree19({ komi: 7.5 });
    resignTree.info.RE = 'B+R';
    const resignState = deriveFinishedScoringFromTree(resignTree);
    expect(resignState?.mode).toBe('finished');
    expect(resignState?.headlineZh).toBe('黑中盘胜');
    expect(resignState?.winner).toBe(BLACK);
    expect(resignState?.score).toBeNull();

    const whiteResignTree = new GameTree19({ komi: 7.5 });
    whiteResignTree.info.RE = 'W+R';
    expect(deriveFinishedScoringFromTree(whiteResignTree)?.winner).toBe(WHITE);

    const drawTree = new GameTree19({ komi: 7.5 });
    drawTree.info.RE = '0';
    expect(deriveFinishedScoringFromTree(drawTree)?.winner).toBe(0);

    const scoreTree = new GameTree19({ komi: 7.5 });
    scoreTree.info.RE = 'W+2.5';
    const scoreState = deriveFinishedScoringFromTree(scoreTree);
    expect(scoreState?.mode).toBe('finished');
    expect(scoreState?.headlineZh).toBe('白胜 2.5 目');
    expect(scoreState?.winner).toBe(WHITE);
    expect(scoreState?.score).not.toBeNull();
    expect(buildInitialTopCoords('R4', ['R4', 'S3'])).toEqual(['R4']);
    expect(buildInitialTopCoords('', ['D4', 'Q16'])).toEqual(['D4']);
  });

  it('goToMainLineMove 与 splitProseSectionForMove 行为准确', () => {
    const tree = new GameTree19({ komi: 7.5 });
    tree.play(coordToPt('D4')!);
    tree.play(coordToPt('Q16')!);
    tree.play(coordToPt('Q4')!);

    goToMainLineMove(tree, 1);
    expect(tree.current.depth).toBe(1);
    goToMainLineMove(tree, 99);
    expect(tree.current.depth).toBe(3);
    goToMainLineMove(tree, null);
    expect(tree.current.depth).toBe(3);

    const prose = '前面总评。第12手 D4 偏缓；第38手 Q16 更是败着。';
    expect(splitProseSectionForMove(prose, 12)).toBe('第12手 D4 偏缓；');
    expect(splitProseSectionForMove(prose, 38)).toBe('第38手 Q16 更是败着。');
    expect(splitProseSectionForMove(prose, 99)).toBe(prose);
  });

  it('buildDrillSolutionSlide19 支持双分支分叉对比及无实战坐标单分支降级', () => {
    const tree = new GameTree19({ komi: 7.5 });
    const baseBoard = tree.current.board.clone();

    const dual = buildDrillSolutionSlide19({
      mistakeGameId: 'g_1',
      mistakeMoveNum: 12,
      baseBoard,
      expectedCoord: 'Q16',
      playedCoord: 'D4',
      bestPv: ['Q16', 'D16', 'Q4'],
      playedPv: ['R14'],
      ptLoss: 5.5,
      noteZh: '实战方向有误',
    });
    expect(dual).not.toBeNull();
    expect(dual?.lossLabelZh).toBe('-5.5目');
    expect(dual?.branches.map((b) => b.key)).toEqual(['best', 'actual']);
    expect(dual?.branches[0]?.compareMarker?.labelZh).toBe('实战');
    expect(dual?.branches[1]?.compareMarker?.labelZh).toBe('正解');

    const single = buildDrillSolutionSlide19({
      mistakeGameId: 'g_1',
      mistakeMoveNum: 12,
      baseBoard,
      expectedCoord: 'Q16',
      bestPv: [],
      playedPv: [],
    });
    expect(single?.branches.map((b) => b.key)).toEqual(['best']);
    expect(single?.branches[0]?.compareMarker).toBeUndefined();
  });

  it('错题答对只克隆父节点盘面演示，不污染原局 GameTree19 主线与 SGF', () => {
    const tree = new GameTree19({ komi: 7.5 });
    tree.play(coordToPt('D4')!);
    tree.play(coordToPt('Q16')!);
    tree.play(coordToPt('Q4')!);
    const originalSgf = tree.toSGF();
    const originalLen = tree.mainLine(tree.root).length;

    const parentNd = tree.mainLine(tree.root)[1]!;
    const previewBoard = parentNd.board.clone();
    const solvedPt = coordToPt('R14')!;
    previewBoard.play(solvedPt);

    expect(previewBoard.color[solvedPt]).not.toBe(0);
    expect(parentNd.board.color[solvedPt]).toBe(0);
    expect(tree.mainLine(tree.root).length).toBe(originalLen);
    expect(tree.toSGF()).toBe(originalSgf);
  });
});
