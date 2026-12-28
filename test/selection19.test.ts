import { describe, expect, it } from 'vitest';
import { Board19, coordToPt, ptToCoord } from '../src/core/board19';
import {
  buildBoardSelectionContext19,
  getQuickQuestionsForSelection,
  type GridFloatPoint,
  projectClientToUnitQuad19,
  resolveStrokeToPoints19,
  snapGridFloatToBoardPoint19,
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

  it('2.5D 透视下四角平面单应性逆矩阵应精确还原全部 361 个交叉点并合理吸附边线外沿', () => {
    // 模拟 perspective(1280px) rotateX(6.5deg) rotateY(1.1deg) scale(0.985)
    const rx = (6.5 * Math.PI) / 180;
    const ry = (1.1 * Math.PI) / 180;
    const persp = 1280;
    const scale = 0.985;
    const halfSpan = 350;
    const cx = 640;
    const cy = 430;
    const project = (u: number, v: number) => {
      const x0 = (u * 2 - 1) * halfSpan * scale;
      const y0 = (v * 2 - 1) * halfSpan * scale;
      const y1 = y0 * Math.cos(rx);
      const z1 = y0 * Math.sin(rx);
      const x2 = x0 * Math.cos(ry) + z1 * Math.sin(ry);
      const z2 = -x0 * Math.sin(ry) + z1 * Math.cos(ry);
      const w = 1 - z2 / persp;
      return { x: cx + x2 / w, y: cy + y1 / w };
    };

    const p00 = project(0, 0);
    const p10 = project(1, 0);
    const p11 = project(1, 1);
    const p01 = project(0, 1);

    let maxErrGrid = 0;
    for (let gy = 0; gy < 19; gy++) {
      for (let gx = 0; gx < 19; gx++) {
        const sp = project(gx / 18, gy / 18);
        const uv = projectClientToUnitQuad19(sp.x, sp.y, p00, p10, p11, p01);
        expect(uv).not.toBeNull();
        const fx = uv!.u * 18;
        const fy = uv!.v * 18;
        maxErrGrid = Math.max(maxErrGrid, Math.hypot(fx - gx, fy - gy));
        const snapped = snapGridFloatToBoardPoint19(fx, fy, 0.62);
        expect(snapped).not.toBeNull();
        expect(ptToCoord(snapped!)).toBe('ABCDEFGHJKLMNOPQRST'[gx]! + (19 - gy));
      }
    }
    expect(maxErrGrid).toBeLessThan(1e-5);

    // 验证 R1 外侧边缘（半颗棋子内）仍吸附至 R1，过远则返回 null
    expect(ptToCoord(snapGridFloatToBoardPoint19(16, 18.48, 0.62)!)).toBe('R1');
    expect(snapGridFloatToBoardPoint19(16, 18.8, 0.62)).toBeNull();
  });
});
