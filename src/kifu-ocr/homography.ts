/**
 * 四角单应性透视变换（Homography）与 19×19 交叉点网格切分器
 *
 * 通过用户对齐的棋盘外框四角（左上、右上、右下、左下），
 * 将任意斜拍照片精确映射到 19×19 = 361 个交叉点，物理杜绝行列错位。
 */
import { AREA, N } from '../core/board19';

export interface Point2D {
  x: number;
  y: number;
}

/** 依次为：左上 (0,0)、右上 (1,0)、右下 (1,1)、左下 (0,1) */
export type QuadCorners = readonly [Point2D, Point2D, Point2D, Point2D];

export function defaultCornersForImage(width: number, height: number, marginRatio = 0.07): QuadCorners {
  const mx = width * marginRatio;
  const my = height * marginRatio;
  return [
    { x: mx, y: my },
    { x: width - mx, y: my },
    { x: width - mx, y: height - my },
    { x: mx, y: height - my },
  ];
}

/** 校验凸四边形方向有效，防止拖拽交叉翻转 */
export function isConvexQuad(corners: QuadCorners): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = corners[i]!;
    const b = corners[(i + 1) % 4]!;
    const c = corners[(i + 2) % 4]!;
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) < 1e-3) return false;
    const s = cross > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (sign !== s) return false;
  }
  return true;
}

/** 单位正方形 [0,1]×[0,1] 到实拍四边形的精确单应性投影函数 */
export function createProjectiveMapper(corners: QuadCorners): (u: number, v: number) => Point2D {
  const [p0, p1, p2, p3] = corners;
  const dx1 = p1.x - p2.x;
  const dx2 = p3.x - p2.x;
  const dx3 = p0.x - p1.x + p2.x - p3.x;
  const dy1 = p1.y - p2.y;
  const dy2 = p3.y - p2.y;
  const dy3 = p0.y - p1.y + p2.y - p3.y;

  const denom = dx1 * dy2 - dx2 * dy1;
  let a: number;
  let b: number;
  let d: number;
  let e: number;
  let g: number;
  let h: number;

  if ((dx3 === 0 && dy3 === 0) || Math.abs(denom) < 1e-8) {
    g = 0;
    h = 0;
    a = p1.x - p0.x;
    b = p3.x - p0.x;
    d = p1.y - p0.y;
    e = p3.y - p0.y;
  } else {
    g = (dx3 * dy2 - dx2 * dy3) / denom;
    h = (dx1 * dy3 - dx3 * dy1) / denom;
    a = p1.x - p0.x + g * p1.x;
    b = p3.x - p0.x + h * p3.x;
    d = p1.y - p0.y + g * p1.y;
    e = p3.y - p0.y + h * p3.y;
  }
  const c = p0.x;
  const f = p0.y;

  return (u: number, v: number): Point2D => {
    const w = g * u + h * v + 1;
    const safeW = Math.abs(w) < 1e-6 ? 1e-6 : w;
    return {
      x: (a * u + b * v + c) / safeW,
      y: (d * u + e * v + f) / safeW,
    };
  };
}

export interface GridIntersectionPatch {
  index: number; // 0..360 (y * 19 + x)
  gridX: number; // 0..18
  gridY: number; // 0..18
  size: number;  // patch 像素边长 (如 40)
  rgba: Uint8ClampedArray;
}

/**
 * 将原图像素通过逆透视双线性采样提取为 361 个标准正方形切片（每个切片覆盖以交叉点为中心的 1.08 倍格距）
 */
export function extractRectifiedPatches19(
  image: { width: number; height: number; data: Uint8ClampedArray | ArrayLike<number> },
  corners: QuadCorners,
  patchSize = 40,
): GridIntersectionPatch[] {
  const project = createProjectiveMapper(corners);
  const step = 1 / (N - 1); // 1/18
  const halfSpan = step * 0.52;
  const patches: GridIntersectionPatch[] = new Array(AREA);

  const sampleBilinear = (px: number, py: number, out: Uint8ClampedArray, offset: number) => {
    const cx = Math.max(0, Math.min(image.width - 1.001, px));
    const cy = Math.max(0, Math.min(image.height - 1.001, py));
    const x0 = Math.floor(cx);
    const y0 = Math.floor(cy);
    const x1 = Math.min(image.width - 1, x0 + 1);
    const y1 = Math.min(image.height - 1, y0 + 1);
    const fx = cx - x0;
    const fy = cy - y0;

    const i00 = (y0 * image.width + x0) * 4;
    const i10 = (y0 * image.width + x1) * 4;
    const i01 = (y1 * image.width + x0) * 4;
    const i11 = (y1 * image.width + x1) * 4;

    for (let ch = 0; ch < 3; ch++) {
      const v00 = image.data[i00 + ch] ?? 200;
      const v10 = image.data[i10 + ch] ?? 200;
      const v01 = image.data[i01 + ch] ?? 200;
      const v11 = image.data[i11 + ch] ?? 200;
      const top = v00 * (1 - fx) + v10 * fx;
      const bot = v01 * (1 - fx) + v11 * fx;
      out[offset + ch] = Math.round(top * (1 - fy) + bot * fy);
    }
    out[offset + 3] = 255;
  };

  for (let gy = 0; gy < N; gy++) {
    for (let gx = 0; gx < N; gx++) {
      const uCenter = gx * step;
      const vCenter = gy * step;
      const rgba = new Uint8ClampedArray(patchSize * patchSize * 4);

      for (let py = 0; py < patchSize; py++) {
        const dv = ((py / (patchSize - 1)) * 2 - 1) * halfSpan;
        for (let px = 0; px < patchSize; px++) {
          const du = ((px / (patchSize - 1)) * 2 - 1) * halfSpan;
          const srcPt = project(uCenter + du, vCenter + dv);
          sampleBilinear(srcPt.x, srcPt.y, rgba, (py * patchSize + px) * 4);
        }
      }

      const index = gy * N + gx;
      patches[index] = { index, gridX: gx, gridY: gy, size: patchSize, rgba };
    }
  }

  return patches;
}
