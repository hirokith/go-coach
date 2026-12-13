import { describe, expect, it } from 'vitest';
import { Board19, coordToPt, ptToCoord } from '../src/core/board19';
import {
  buildBoardSelectionContext19,
  getQuickQuestionsForSelection,
  type GridFloatPoint,
  resolveStrokeToPoints19,
} from '../src/core/selection19';

describe('19×19 手指画圈套索与点选区域上下文解析', () => {
  it('轻点单个交叉点应识别为 tap 模式并返回对应坐标', () => {
    const board = new Board19();
    const res = resolveStrokeToPoints19(
      [
        { gx: 2.08, gy: 13.94 }, // 靠近 C5 (gx=2, gy=14)
        { gx: 2.12, gy: 13.98 },
      ],
      board,
    );
    expect(res.mode).toBe('tap');
    expect(res.points.map(ptToCoord)).toEqual(['C5']);
  });

  it('闭合画圈套索应自动框住右上角局部区域及擦边的棋子', () => {
    const board = new Board19();
    board.play(coordToPt('Q16')!); // 黑
    board.play(coordToPt('R14')!); // 白
    board.play(coordToPt('P16')!); // 黑

    // 围绕 gx=15, gy=3 (Q16) 画一个半径约 1.6 格的手指圆圈
    const circle: GridFloatPoint[] = [];
    for (let i = 0; i <= 16; i++) {
      const ang = (i / 16) * Math.PI * 2;
      circle.push({
        gx: 15 + Math.cos(ang) * 1.55,
        gy: 3.5 + Math.sin(ang) * 1.65,
      });
    }

    const res = resolveStrokeToPoints19(circle, board);
    expect(res.mode).toBe('lasso');
    const coords = res.points.map(ptToCoord);
    expect(coords).toContain('Q16');
    expect(coords).toContain('P16');
    expect(coords).toContain('R14');
  });

  it('构建 BoardSelectionContext 应准确提取连通棋串气数、死活归属与快捷提问气泡', () => {
    const board = new Board19();
    board.play(coordToPt('Q16')!); // 黑
    board.play(coordToPt('R16')!); // 白
    board.play(coordToPt('P16')!); // 黑（与 Q16 连成 2 子棋串，共 5 口气）

    const ownership = new Float32Array(361).fill(0.75); // 模拟 KataGo 判定右上角归黑成活
    const ctx = buildBoardSelectionContext19(
      board,
      [coordToPt('Q16')!, coordToPt('R16')!],
      {
        analysis: {
          toPlay: 2,
          visits: 64,
          blackWinrate: 0.62,
          blackScoreLead: 4.2,
          blackOwnership: ownership,
          moves: [],
          policy: new Float32Array(362),
        },
      },
    );

    expect(ctx).not.toBeNull();
    expect(ctx!.kind).toBe('stone_region');
    expect(ctx!.regionZh).toBe('右上角');
    const blackChain = ctx!.chains.find((c) => c.color === 'black');
    const whiteChain = ctx!.chains.find((c) => c.color === 'white');
    expect(blackChain?.stoneCount).toBe(2);
    expect(blackChain?.liberties).toBe(5);
    expect(blackChain?.survivalZh).toBe('基本活棋');
    expect(whiteChain?.survivalZh).toBe('大概率被吃(死子)');

    const chips = getQuickQuestionsForSelection(ctx!);
    expect(chips.length).toBeGreaterThanOrEqual(3);
    expect(chips[0]!.label).toContain('安全');
  });
});
