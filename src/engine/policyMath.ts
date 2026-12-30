/**
 * 纯数值策略分布计算（不依赖 @tensorflow/tfjs，供主线程与 Worker 共用）
 */
import { AREA } from '../core/board19';

export function maskedPolicySoftmax(
  logits: Float32Array,
  legalMask: Uint8Array,
  temperature = 1,
): Float32Array {
  const probs = new Float32Array(AREA + 1);
  let mx = Number.NEGATIVE_INFINITY;
  for (let i = 0; i <= AREA; i++) {
    if (legalMask[i] && logits[i]! > mx) mx = logits[i]!;
  }
  if (!Number.isFinite(mx)) return probs;
  let sum = 0;
  const safeT = Math.max(1e-4, temperature);
  for (let i = 0; i <= AREA; i++) {
    if (legalMask[i]) {
      const w = Math.exp((logits[i]! - mx) / safeT);
      probs[i] = w;
      sum += w;
    }
  }
  if (sum > 0) {
    for (let i = 0; i <= AREA; i++) probs[i]! /= sum;
  }
  return probs;
}
