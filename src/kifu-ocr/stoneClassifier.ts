/**
 * 局部自适应环形对比度棋子分类器 + 黑底白字反色增强器
 *
 * 相比全局单阈值法，采用“圆心环区域 vs 四角背景区”局部对比度，
 * 有效抵抗台灯光照渐变阴影；并对黑子执行中心反色二值化，消除黑底白字 OCR 漏检。
 */
import type { PlayerColor } from '../../shared/types';
import type { GridIntersectionPatch } from './homography';

export type DetectedStoneKind = PlayerColor | null;

export interface ClassifiedIntersection {
  index: number;
  gridX: number;
  gridY: number;
  stone: DetectedStoneKind;
  hasInnerGlyphCandidate: boolean;
  confidence: number;
}

const luma = (r: number, g: number, b: number): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;

export function classifyGridPatches19(
  patches: GridIntersectionPatch[],
  sensitivity = 50,
): ClassifiedIntersection[] {
  const normSens = (Math.max(0, Math.min(100, sensitivity)) - 50) / 50; // -1..1
  const blackDiffCutoff = 32 - normSens * 12;
  const whiteDiffCutoff = 22 - normSens * 10;

  return patches.map((patch) => {
    const s = patch.size;
    const c = (s - 1) / 2;
    const rInnerMax = s * 0.22; // 棋子最中心（可能印数字）
    const rMidMax = s * 0.39;   // 棋子外圈纯色环（避开中心数字干扰！）
    const rCornerMin = s * 0.52; // 四角棋盘木纹/纸张背景

    let innerSum = 0;
    let innerSq = 0;
    let innerCnt = 0;

    let ringSum = 0;
    let ringCnt = 0;

    let bgValues: number[] = [];

    for (let y = 0; y < s; y++) {
      for (let x = 0; x < s; x++) {
        const dist = Math.hypot(x - c, y - c);
        const off = (y * s + x) * 4;
        const yVal = luma(patch.rgba[off]!, patch.rgba[off + 1]!, patch.rgba[off + 2]!);

        if (dist <= rInnerMax) {
          innerSum += yVal;
          innerSq += yVal * yVal;
          innerCnt++;
        } else if (dist <= rMidMax) {
          ringSum += yVal;
          ringCnt++;
        } else if (dist >= rCornerMin) {
          bgValues.push(yVal);
        }
      }
    }

    bgValues.sort((a, b) => a - b);
    // 取背景较高分位数避开十字黑棋盘线拉低背景亮度
    const bgRef = bgValues[Math.floor(bgValues.length * 0.72)] ?? 185;
    const ringMean = ringCnt > 0 ? ringSum / ringCnt : bgRef;
    const innerMean = innerCnt > 0 ? innerSum / innerCnt : ringMean;
    const innerStd =
      innerCnt > 0 ? Math.sqrt(Math.max(0, innerSq / innerCnt - innerMean * innerMean)) : 0;

    let stone: DetectedStoneKind = null;
    let confidence = 0;

    if (ringMean <= Math.min(95 + normSens * 18, bgRef - blackDiffCutoff)) {
      stone = 'black';
      confidence = Math.min(1, (bgRef - ringMean) / 90);
    } else if (ringMean >= Math.min(246, Math.max(202 - normSens * 18, bgRef + whiteDiffCutoff))) {
      stone = 'white';
      confidence = Math.min(1, (ringMean - bgRef + 25) / 80);
    }

    // 若棋子中心标准差显著高于纯色表面（如黑子中心有白字、白子中心有黑字），标记为带手数候选
    const hasInnerGlyphCandidate =
      stone !== null &&
      (innerStd >= 24 ||
        (stone === 'black' && innerMean - ringMean >= 16) ||
        (stone === 'white' && ringMean - innerMean >= 16));

    return {
      index: patch.index,
      gridX: patch.gridX,
      gridY: patch.gridY,
      stone,
      hasInnerGlyphCandidate,
      confidence,
    };
  });
}

/**
 * 将单个棋子切片裁剪中心区域并统一转换为“白底黑字”高对比度 RGBA 切片，
 * 使 `@paddleocr/paddleocr-js` 对黑底白字与白底黑字均达到高识别率。
 */
export function prepareStoneDigitPatchForOcr(
  patch: GridIntersectionPatch,
  stoneColor: PlayerColor,
): { width: number; height: number; rgba: Uint8ClampedArray } {
  const s = patch.size;
  const margin = Math.floor(s * 0.16);
  const crop = s - margin * 2;
  const out = new Uint8ClampedArray(crop * crop * 4);
  const center = (crop - 1) / 2;
  const maxR = crop * 0.48;

  const lums = new Float32Array(crop * crop);
  let minL = 255;
  let maxL = 0;

  for (let y = 0; y < crop; y++) {
    for (let x = 0; x < crop; x++) {
      const srcOff = ((y + margin) * s + (x + margin)) * 4;
      let v = luma(patch.rgba[srcOff]!, patch.rgba[srcOff + 1]!, patch.rgba[srcOff + 2]!);
      // 黑子反色：黑底白字 -> 白底黑字
      if (stoneColor === 'black') v = 255 - v;
      lums[y * crop + x] = v;
      if (Math.hypot(x - center, y - center) <= maxR) {
        if (v < minL) minL = v;
        if (v > maxL) maxL = v;
      }
    }
  }

  const span = Math.max(20, maxL - minL);
  for (let y = 0; y < crop; y++) {
    for (let x = 0; x < crop; x++) {
      const idx = y * crop + x;
      const off = idx * 4;
      if (Math.hypot(x - center, y - center) > maxR) {
        // 圆圈外统一涂成纯白底，彻底消除棋盘线与圆弧边缘对数字 OCR 的干扰
        out[off] = 255;
        out[off + 1] = 255;
        out[off + 2] = 255;
        out[off + 3] = 255;
        continue;
      }
      const norm = Math.max(0, Math.min(255, ((lums[idx]! - minL) / span) * 255));
      const bw = norm < 135 ? Math.max(0, norm * 0.4) : 255;
      out[off] = bw;
      out[off + 1] = bw;
      out[off + 2] = bw;
      out[off + 3] = 255;
    }
  }

  return { width: crop, height: crop, rgba: out };
}
