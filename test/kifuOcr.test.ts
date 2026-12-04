import { describe, expect, it } from 'vitest';
import {
  createProjectiveMapper,
  defaultCornersForImage,
  extractRectifiedPatches19,
  isConvexQuad,
} from '../src/kifu-ocr/homography';
import {
  buildStaticPositionSgf19,
  parseSamePointAnnotations,
  validateAndBuildNumberedKifuSgf19,
} from '../src/kifu-ocr/ocrPipeline';
import { classifyGridPatches19, prepareStoneDigitPatchForOcr } from '../src/kifu-ocr/stoneClassifier';

describe('拍照识谱几何透视、黑子反色与手数闭合校验', () => {
  it('验证四角凸四边形与单应性变换中心点对齐', () => {
    const corners = defaultCornersForImage(1000, 1000, 0.1);
    expect(isConvexQuad(corners)).toBe(true);
    const mapper = createProjectiveMapper(corners);
    const center = mapper(0.5, 0.5);
    expect(center.x).toBeCloseTo(500, 1);
    expect(center.y).toBeCloseTo(500, 1);
  });

  it('合成 19×19 木纹棋盘图准确识别黑白子并将黑子反色为白底', () => {
    const W = 400;
    const H = 400;
    const rgba = new Uint8ClampedArray(W * H * 4);
    // 填充木色底 (#dca860)
    for (let i = 0; i < W * H; i++) {
      rgba[i * 4] = 220;
      rgba[i * 4 + 1] = 168;
      rgba[i * 4 + 2] = 96;
      rgba[i * 4 + 3] = 255;
    }

    const corners = defaultCornersForImage(W, H, 0.1);
    const mapper = createProjectiveMapper(corners);

    const drawDisc = (gx: number, gy: number, color: [number, number, number], radius: number) => {
      const p = mapper(gx / 18, gy / 18);
      for (let y = Math.max(0, Math.floor(p.y - radius)); y <= Math.min(H - 1, Math.ceil(p.y + radius)); y++) {
        for (let x = Math.max(0, Math.floor(p.x - radius)); x <= Math.min(W - 1, Math.ceil(p.x + radius)); x++) {
          if (Math.hypot(x - p.x, y - p.y) <= radius) {
            const off = (y * W + x) * 4;
            rgba[off] = color[0];
            rgba[off + 1] = color[1];
            rgba[off + 2] = color[2];
          }
        }
      }
    };

    // 在 (3, 3) 画一颗黑子，中心带一个白点模拟白字；在 (15, 3) 画一颗白子
    drawDisc(3, 3, [20, 20, 20], 8);
    drawDisc(3, 3, [245, 245, 245], 2.2);
    drawDisc(15, 3, [250, 250, 250], 8);

    const patches = extractRectifiedPatches19({ width: W, height: H, data: rgba }, corners, 36);
    expect(patches.length).toBe(361);

    const classified = classifyGridPatches19(patches, 50);
    const bCell = classified[3 * 19 + 3]!;
    const wCell = classified[3 * 19 + 15]!;
    const emptyCell = classified[9 * 19 + 9]!;

    expect(bCell.stone).toBe('black');
    expect(bCell.hasInnerGlyphCandidate).toBe(true);
    expect(wCell.stone).toBe('white');
    expect(emptyCell.stone).toBeNull();

    // 验证黑底白字反色增强后四角与背景为纯白 (255)
    const prep = prepareStoneDigitPatchForOcr(patches[3 * 19 + 3]!, 'black');
    expect(prep.rgba[0]).toBe(255);

    const staticSgf = buildStaticPositionSgf19({
      stones: classified.map((c) => c.stone),
      nextPlayer: 'black',
    });
    expect(staticSgf).toContain('SZ[19]');
    expect(staticSgf).toContain('AB[dd]');
    expect(staticSgf).toContain('AW[pd]');
  });

  it('解析谱底“同某手”附注并构建逐手合法校验 SGF', () => {
    const notes = parseSamePointAnnotations('本局共153手，112同45，153粘于87，黑中盘胜');
    expect(notes).toEqual([
      { moveNum: 112, refMoveNum: 45 },
      { moveNum: 153, refMoveNum: 87 },
    ]);

    const stones = new Array<'black' | 'white' | null>(361).fill(null);
    stones[3 * 19 + 15] = 'black';
    stones[15 * 19 + 3] = 'white';
    stones[3 * 19 + 3] = 'black';

    const moveNumbers = new Map<number, number>([
      [3 * 19 + 15, 1],
      [15 * 19 + 3, 2],
      [3 * 19 + 3, 3],
    ]);

    const res = validateAndBuildNumberedKifuSgf19({ stones, moveNumbers });
    expect(res.issues.length).toBe(0);
    expect(res.validMoveCount).toBe(3);
    expect(res.sgf).toContain(';B[pd];W[dp];B[dd]');
  });
});
