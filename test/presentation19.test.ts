import { describe, expect, it } from 'vitest';
import { BLACK, Board19, coordToPt, WHITE } from '../src/core/board19';
import {
  buildFallbackSlideFromProse19,
  chooseOverlayDock19,
  chooseOverlayPlacement19,
  type PresentationBranch,
  simulateVariationFrames19,
} from '../src/core/presentation19';

function placeStones(board: Board19, color: typeof BLACK | typeof WHITE, coords: string[]): void {
  for (const c of coords) {
    board.toPlay = color;
    board.play(coordToPt(c)!);
  }
}

describe('presentation19 on-board slideshow & variation simulation', () => {
  it('simulates real stone captures and atari alerts frame-by-frame', () => {
    const base = new Board19();
    placeStones(base, BLACK, ['E2']);
    placeStones(base, WHITE, ['E3', 'D2', 'F2']);
    base.toPlay = WHITE;

    const frames = simulateVariationFrames19({
      baseBoard: base,
      coords: ['E1', 'Q16'],
      tone: 'bad',
    });

    expect(frames).toHaveLength(2);
    expect(frames[0]!.coord).toBe('E1');
    expect(frames[0]!.capturedPoints).toEqual([coordToPt('E2')!]);
    expect(frames[0]!.badgeZh).toBe('提子');
    expect(frames[0]!.captionZh).toContain('提掉黑子 1 颗');
    expect(frames[0]!.boardAfter.color[coordToPt('E2')!]).toBe(0);
  });

  it('extracts both actual refutation and recommended variation from prose while skipping occupied reference stones', () => {
    const before55 = new Board19();
    placeStones(before55, BLACK, ['E2']);
    placeStones(before55, WHITE, ['E3', 'F2']);
    before55.toPlay = BLACK;

    const prose = `第55手 (H5，本局转折点)
这一手亏损超过 8 目，是整盘棋的胜负转折点。实战 H5 只顾着在下边护空，却错过了左下角 F4 的要点，同时留下了严重的气紧隐患。白棋立刻在 E1 打吃 E2 一子（仅剩 1 口气），迫使黑棋 D2 应一手后白棋再抢到 G5，黑棋局部非常被动。当时若能果断先走 F4，后续配合 D12、F5、C12，整体配置会舒展得多。`;

    const slide = buildFallbackSlideFromProse19({
      id: 'slide_55',
      moveNum: 55,
      beforeBoard: before55,
      actualMovePt: coordToPt('H5')!,
      proseSection: prose,
    });

    expect(slide).not.toBeNull();
    expect(slide!.titleZh).toBe('第 55 手 · 胜负处');
    const bestBranch = slide!.branches.find((b) => b.key === 'best')!;
    const actualBranch = slide!.branches.find((b) => b.key === 'actual')!;

    expect(bestBranch.frames.map((f) => f.coord)).toEqual(['F4', 'D12', 'F5', 'C12']);
    expect(actualBranch.frames.map((f) => f.coord)).toEqual(['H5', 'E1', 'D2', 'G5']);
    expect(actualBranch.frames[1]!.atariTargetPoints).toContain(coordToPt('E2')!);

    expect(chooseOverlayDock19(actualBranch, 2)).toBe('top');
  });

  it('never covers a bottom-center tenuki move (like J2 on step 3) even when earlier moves were in the upper half (G15 / F17)', () => {
    const base = new Board19();
    base.toPlay = WHITE;
    // 复现截图中上边先走两手（F17, G16）随后第 3 手脱先至下边 J2 的跨区推演
    const frames = simulateVariationFrames19({
      baseBoard: base,
      coords: ['F17', 'G16', 'J2'],
      tone: 'bad',
    });

    const branch: PresentationBranch = {
      key: 'actual',
      labelZh: '实战吃亏',
      tone: 'bad',
      baseBoard: base,
      compareMarker: {
        pt: coordToPt('G15')!,
        coord: 'G15',
        labelZh: '正解',
        tone: 'good',
      },
      frames,
    };

    // 第 3 步落子在底边中腹 J2 (x=8, y=17)，绝不能停靠在任何 bottom-* 槽位遮挡 J2，且自动避开左上 F17/G16 选择空旷的 top-right
    const slotAtStep3 = chooseOverlayPlacement19(branch, 3);
    expect(slotAtStep3).toBe('top-right');
  });
});
