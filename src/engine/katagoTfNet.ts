/**
 * TensorFlow.js 19×19 KataGo 推理图封装（支持 WebGPU / WASM）
 */
import * as tf from '@tensorflow/tfjs';
import { AREA, BLACK, N, type StoneNumColor } from '../core/board19';
import { GLOBAL_CHANNELS, SPATIAL_CHANNELS } from './features19';
import {
  type ActivationKind,
  NUM_INPUT_META_CHANNELS_V1,
  type ParsedBatchNorm,
  type ParsedConv2d,
  type ParsedKataGoModel,
  type ParsedMatBias,
  type ParsedMatMul,
  type ParsedTrunkBlock,
} from './katagoParser';

type TfBn = { scale: tf.Tensor4D; bias: tf.Tensor4D };
type TfConv = { dilationY: number; dilationX: number; filter: tf.Tensor4D };
type TfMatMul = { w: tf.Tensor2D };
type TfMatBias = { b: tf.Tensor2D };

type TfBlock =
  | { kind: 'ordinary'; preBN: TfBn; preAct: ActivationKind; w1: TfConv; midBN: TfBn; midAct: ActivationKind; w2: TfConv }
  | {
      kind: 'gpool';
      preBN: TfBn;
      preAct: ActivationKind;
      w1a: TfConv;
      w1b: TfConv;
      gpoolBN: TfBn;
      gpoolAct: ActivationKind;
      w1r: TfMatMul;
      midBN: TfBn;
      midAct: ActivationKind;
      w2: TfConv;
    }
  | {
      kind: 'nested_bottleneck';
      preBN: TfBn;
      preAct: ActivationKind;
      preConv: TfConv;
      blocks: TfBlock[];
      postBN: TfBn;
      postAct: ActivationKind;
      postConv: TfConv;
    };

function act4D(x: tf.Tensor4D, kind: ActivationKind): tf.Tensor4D {
  if (kind === 'identity') return x;
  if (kind === 'relu') return tf.relu(x) as tf.Tensor4D;
  return tf.mul(x, tf.tanh(tf.softplus(x))) as tf.Tensor4D;
}

function act2D(x: tf.Tensor2D, kind: ActivationKind): tf.Tensor2D {
  if (kind === 'identity') return x;
  if (kind === 'relu') return tf.relu(x) as tf.Tensor2D;
  return tf.mul(x, tf.tanh(tf.softplus(x))) as tf.Tensor2D;
}

function bnAct(x: tf.Tensor4D, bn: TfBn, kind: ActivationKind): tf.Tensor4D {
  return act4D(tf.add(tf.mul(x, bn.scale), bn.bias) as tf.Tensor4D, kind);
}

function conv2d(x: tf.Tensor4D, c: TfConv): tf.Tensor4D {
  return tf.conv2d(x, c.filter, 1, 'same', 'NHWC', [c.dilationY, c.dilationX]) as tf.Tensor4D;
}

// 19×19 全局池化因子：(19 - 14) * 0.1 = 0.5
function gpool19(x: tf.Tensor4D): tf.Tensor2D {
  const mean = tf.mean(x, [1, 2]) as tf.Tensor2D;
  const max = tf.max(x, [1, 2]) as tf.Tensor2D;
  return tf.concat([mean, mean.mul(0.5), max], 1) as tf.Tensor2D;
}

// 19×19 价值头池化因子：base = 5 -> factor1 = 0.5, factor2 = 25 * 0.01 - 0.1 = 0.15
function valuePool19(x: tf.Tensor4D): tf.Tensor2D {
  const mean = tf.mean(x, [1, 2]) as tf.Tensor2D;
  return tf.concat([mean, mean.mul(0.5), mean.mul(0.15)], 1) as tf.Tensor2D;
}

export interface NetEvalOutput19 {
  policyLogits: Float32Array; // 362 (0..360 board + 361 pass)
  blackWinProb: number;
  blackLossProb: number;
  noResultProb: number;
  blackScoreLead: number;
  blackOwnership: Float32Array; // 361 (+1 black, -1 white)
}

export const DEFAULT_GPU_BATCH_BUCKETS = [1, 2, 4, 8] as const;

export function resolveEvalBatchRows(
  count: number,
  maxCap: number,
  fixedBatch: number,
  batchBuckets: readonly number[] | null,
): number {
  if (count <= 0) return 0;
  if (fixedBatch > 0) {
    return Math.max(count, Math.min(fixedBatch, maxCap));
  }
  if (batchBuckets && batchBuckets.length > 0) {
    const matched = batchBuckets.find((b) => b >= count) ?? count;
    return Math.max(count, Math.min(matched, maxCap));
  }
  return count;
}

export class KataGoTfNet19 {
  readonly modelName: string;
  readonly modelVersion: number;
  readonly hasMetaEncoder: boolean;
  fixedBatch = 0;
  batchBuckets: readonly number[] | null = null;

  private readonly keptTensors: tf.Tensor[] = [];
  private readonly post: ParsedKataGoModel['postProcessParams'];
  private readonly policyOutChannels: number;
  private readonly scoreChannels: number;

  private readonly trunkConv1: TfConv;
  private readonly trunkGInput: TfMatMul;
  private readonly trunkBlocks: TfBlock[];
  private readonly trunkTipBN: TfBn;
  private readonly trunkTipAct: ActivationKind;

  private readonly metaEnc?: {
    mul1: TfMatMul;
    bias1: TfMatBias;
    act1: ActivationKind;
    mul2: TfMatMul;
    bias2: TfMatBias;
    act2: ActivationKind;
    mul3: TfMatMul;
  };

  private readonly p1: TfConv;
  private readonly g1: TfConv;
  private readonly g1BN: TfBn;
  private readonly g1Act: ActivationKind;
  private readonly gpoolToBias: TfMatMul;
  private readonly p1BN: TfBn;
  private readonly p1Act: ActivationKind;
  private readonly p2: TfConv;
  private readonly passMul: TfMatMul;
  private readonly passBias?: TfMatBias;
  private readonly passAct?: ActivationKind;
  private readonly passMul2?: TfMatMul;

  private readonly v1: TfConv;
  private readonly v1BN: TfBn;
  private readonly v1Act: ActivationKind;
  private readonly v2: TfMatMul;
  private readonly v2Bias: TfMatBias;
  private readonly v2Act: ActivationKind;
  private readonly v3: TfMatMul;
  private readonly v3Bias: TfMatBias;
  private readonly sv3: TfMatMul;
  private readonly sv3Bias: TfMatBias;
  private readonly ownership: TfConv;

  constructor(parsed: ParsedKataGoModel) {
    this.modelName = parsed.modelName;
    this.modelVersion = parsed.modelVersion;
    this.hasMetaEncoder = Boolean(parsed.metaEncoder);
    this.post = parsed.postProcessParams;
    this.policyOutChannels = parsed.policyOutChannels;
    this.scoreChannels = parsed.scoreValueChannels;

    const keep = <T extends tf.Tensor>(t: T): T => {
      this.keptTensors.push(t);
      return t;
    };
    const mkBn = (b: ParsedBatchNorm): TfBn => ({
      scale: keep(tf.tensor4d(b.mergedScale, [1, 1, 1, b.channels])),
      bias: keep(tf.tensor4d(b.mergedBias, [1, 1, 1, b.channels])),
    });
    const mkConv = (c: ParsedConv2d): TfConv => ({
      dilationY: c.dilationY,
      dilationX: c.dilationX,
      filter: keep(tf.tensor4d(c.weights, [c.kernelY, c.kernelX, c.inChannels, c.outChannels])),
    });
    const mkMm = (m: ParsedMatMul): TfMatMul => ({
      w: keep(tf.tensor2d(m.weights, [m.inChannels, m.outChannels])),
    });
    const mkBias = (b: ParsedMatBias): TfMatBias => ({
      b: keep(tf.tensor2d(b.weights, [1, b.channels])),
    });
    const mkBlock = (blk: ParsedTrunkBlock): TfBlock => {
      if (blk.kind === 'ordinary') {
        return {
          kind: 'ordinary',
          preBN: mkBn(blk.preBN),
          preAct: blk.preActivation,
          w1: mkConv(blk.w1),
          midBN: mkBn(blk.midBN),
          midAct: blk.midActivation,
          w2: mkConv(blk.w2),
        };
      }
      if (blk.kind === 'gpool') {
        return {
          kind: 'gpool',
          preBN: mkBn(blk.preBN),
          preAct: blk.preActivation,
          w1a: mkConv(blk.w1a),
          w1b: mkConv(blk.w1b),
          gpoolBN: mkBn(blk.gpoolBN),
          gpoolAct: blk.gpoolActivation,
          w1r: mkMm(blk.w1r),
          midBN: mkBn(blk.midBN),
          midAct: blk.midActivation,
          w2: mkConv(blk.w2),
        };
      }
      return {
        kind: 'nested_bottleneck',
        preBN: mkBn(blk.preBN),
        preAct: blk.preActivation,
        preConv: mkConv(blk.preConv),
        blocks: blk.blocks.map(mkBlock),
        postBN: mkBn(blk.postBN),
        postAct: blk.postActivation,
        postConv: mkConv(blk.postConv),
      };
    };

    try {
      this.trunkConv1 = mkConv(parsed.trunk.conv1);
      this.trunkGInput = mkMm(parsed.trunk.ginput);
      this.trunkBlocks = parsed.trunk.blocks.map(mkBlock);
      this.trunkTipBN = mkBn(parsed.trunk.tipBN);
      this.trunkTipAct = parsed.trunk.tipActivation;

      if (parsed.metaEncoder) {
        this.metaEnc = {
          mul1: mkMm(parsed.metaEncoder.mul1),
          bias1: mkBias(parsed.metaEncoder.bias1),
          act1: parsed.metaEncoder.act1,
          mul2: mkMm(parsed.metaEncoder.mul2),
          bias2: mkBias(parsed.metaEncoder.bias2),
          act2: parsed.metaEncoder.act2,
          mul3: mkMm(parsed.metaEncoder.mul3),
        };
      }

      this.p1 = mkConv(parsed.policy.p1);
      this.g1 = mkConv(parsed.policy.g1);
      this.g1BN = mkBn(parsed.policy.g1BN);
      this.g1Act = parsed.policy.g1Activation;
      this.gpoolToBias = mkMm(parsed.policy.gpoolToBias);
      this.p1BN = mkBn(parsed.policy.p1BN);
      this.p1Act = parsed.policy.p1Activation;
      this.p2 = mkConv(parsed.policy.p2);
      this.passMul = mkMm(parsed.policy.passMul);
      this.passBias = parsed.policy.passBias ? mkBias(parsed.policy.passBias) : undefined;
      this.passAct = parsed.policy.passActivation;
      this.passMul2 = parsed.policy.passMul2 ? mkMm(parsed.policy.passMul2) : undefined;

      this.v1 = mkConv(parsed.value.v1);
      this.v1BN = mkBn(parsed.value.v1BN);
      this.v1Act = parsed.value.v1Activation;
      this.v2 = mkMm(parsed.value.v2);
      this.v2Bias = mkBias(parsed.value.v2Bias);
      this.v2Act = parsed.value.v2Activation;
      this.v3 = mkMm(parsed.value.v3);
      this.v3Bias = mkBias(parsed.value.v3Bias);
      this.sv3 = mkMm(parsed.value.sv3);
      this.sv3Bias = mkBias(parsed.value.sv3Bias);
      this.ownership = mkConv(parsed.value.ownership);
    } catch (err) {
      this.dispose();
      throw err;
    }
  }

  private runBlocks(trunk: tf.Tensor4D, blocks: TfBlock[]): tf.Tensor4D {
    let x = trunk;
    for (const blk of blocks) {
      if (blk.kind === 'ordinary') {
        const a = bnAct(x, blk.preBN, blk.preAct);
        const b = conv2d(a, blk.w1);
        const c = bnAct(b, blk.midBN, blk.midAct);
        x = x.add(conv2d(c, blk.w2)) as tf.Tensor4D;
      } else if (blk.kind === 'gpool') {
        const a = bnAct(x, blk.preBN, blk.preAct);
        let reg = conv2d(a, blk.w1a);
        const gp = gpool19(bnAct(conv2d(a, blk.w1b), blk.gpoolBN, blk.gpoolAct));
        const gpBias = tf.matMul(gp, blk.w1r.w) as tf.Tensor2D;
        reg = reg.add(gpBias.reshape([gpBias.shape[0], 1, 1, gpBias.shape[1]])) as tf.Tensor4D;
        x = x.add(conv2d(bnAct(reg, blk.midBN, blk.midAct), blk.w2)) as tf.Tensor4D;
      } else {
        const a = bnAct(x, blk.preBN, blk.preAct);
        let mid = conv2d(a, blk.preConv);
        mid = this.runBlocks(mid, blk.blocks);
        const c = bnAct(mid, blk.postBN, blk.postAct);
        x = x.add(conv2d(c, blk.postConv)) as tf.Tensor4D;
      }
    }
    return x;
  }

  private forwardFlat(spatial: tf.Tensor4D, global: tf.Tensor2D, meta?: tf.Tensor2D): tf.Tensor2D {
    return tf.tidy(() => {
      const batch = spatial.shape[0];
      let trunk = conv2d(spatial, this.trunkConv1);
      const gb = tf.matMul(global, this.trunkGInput.w) as tf.Tensor2D;
      trunk = trunk.add(gb.reshape([batch, 1, 1, gb.shape[1]])) as tf.Tensor4D;

      if (this.metaEnc && meta) {
        let m = tf.matMul(meta, this.metaEnc.mul1.w) as tf.Tensor2D;
        m = act2D(m.add(this.metaEnc.bias1.b) as tf.Tensor2D, this.metaEnc.act1);
        m = tf.matMul(m, this.metaEnc.mul2.w) as tf.Tensor2D;
        m = act2D(m.add(this.metaEnc.bias2.b) as tf.Tensor2D, this.metaEnc.act2);
        const mb = tf.matMul(m, this.metaEnc.mul3.w) as tf.Tensor2D;
        trunk = trunk.add(mb.reshape([batch, 1, 1, mb.shape[1]])) as tf.Tensor4D;
      }

      trunk = bnAct(this.runBlocks(trunk, this.trunkBlocks), this.trunkTipBN, this.trunkTipAct);

      // Policy head (take channel 0 = main/human move policy)
      const g1 = gpool19(bnAct(conv2d(trunk, this.g1), this.g1BN, this.g1Act));
      const pBias = tf.matMul(g1, this.gpoolToBias.w) as tf.Tensor2D;
      const p1 = bnAct(
        conv2d(trunk, this.p1).add(pBias.reshape([batch, 1, 1, pBias.shape[1]])) as tf.Tensor4D,
        this.p1BN,
        this.p1Act,
      );
      const p2Raw = conv2d(p1, this.p2);
      const p2Ch0 =
        this.policyOutChannels > 1 ? tf.slice(p2Raw, [0, 0, 0, 0], [batch, N, N, 1]) : p2Raw;
      const policy = tf.reshape(p2Ch0, [batch, AREA]);

      let passRaw = tf.matMul(g1, this.passMul.w) as tf.Tensor2D;
      if (this.passBias && this.passAct && this.passMul2) {
        passRaw = act2D(passRaw.add(this.passBias.b) as tf.Tensor2D, this.passAct);
        passRaw = tf.matMul(passRaw, this.passMul2.w) as tf.Tensor2D;
      }
      const passCh0 = passRaw.shape[1] > 1 ? tf.slice(passRaw, [0, 0], [batch, 1]) : passRaw;

      // Value head
      const v1 = bnAct(conv2d(trunk, this.v1), this.v1BN, this.v1Act);
      let v2 = tf.matMul(valuePool19(v1), this.v2.w) as tf.Tensor2D;
      v2 = act2D(v2.add(this.v2Bias.b) as tf.Tensor2D, this.v2Act);
      const val = (tf.matMul(v2, this.v3.w) as tf.Tensor2D).add(this.v3Bias.b) as tf.Tensor2D;
      const sc = (tf.matMul(v2, this.sv3.w) as tf.Tensor2D).add(this.sv3Bias.b) as tf.Tensor2D;
      const own = tf.reshape(conv2d(v1, this.ownership), [batch, AREA]);

      return tf.concat([policy, passCh0, val, sc, own], 1) as tf.Tensor2D;
    });
  }

  async evaluateBatch(
    spatialBuf: Float32Array,
    globalBuf: Float32Array,
    toPlays: StoneNumColor[],
    metaBuf?: Float32Array,
  ): Promise<NetEvalOutput19[]> {
    const count = toPlays.length;
    if (count === 0) return [];
    const maxCap = Math.floor(spatialBuf.length / (AREA * SPATIAL_CHANNELS));
    const rows = resolveEvalBatchRows(count, maxCap, this.fixedBatch, this.batchBuckets);

    let sTensor: tf.Tensor4D | null = null;
    let gTensor: tf.Tensor2D | null = null;
    let mTensor: tf.Tensor2D | null = null;
    let outTensor: tf.Tensor2D | null = null;
    let raw: Float32Array;

    try {
      sTensor = tf.tensor4d(spatialBuf.subarray(0, rows * AREA * SPATIAL_CHANNELS), [
        rows,
        N,
        N,
        SPATIAL_CHANNELS,
      ]);
      gTensor = tf.tensor2d(globalBuf.subarray(0, rows * GLOBAL_CHANNELS), [rows, GLOBAL_CHANNELS]);
      if (this.hasMetaEncoder) {
        const mb = metaBuf ?? new Float32Array(rows * NUM_INPUT_META_CHANNELS_V1);
        mTensor = tf.tensor2d(mb.subarray(0, rows * NUM_INPUT_META_CHANNELS_V1), [
          rows,
          NUM_INPUT_META_CHANNELS_V1,
        ]);
      }
      outTensor = this.forwardFlat(sTensor, gTensor, mTensor ?? undefined);
      raw = (await outTensor.data()) as Float32Array;
    } finally {
      sTensor?.dispose();
      gTensor?.dispose();
      mTensor?.dispose();
      outTensor?.dispose();
    }

    const rowWidth = AREA + 1 + 3 + this.scoreChannels + AREA;
    const results: NetEvalOutput19[] = [];

    for (let i = 0; i < count; i++) {
      const row = raw.subarray(i * rowWidth, (i + 1) * rowWidth);
      const pla = toPlays[i]!;
      const s = pla === BLACK ? 1 : -1;

      const v0 = row[AREA + 1]! * this.post.outputScaleMultiplier;
      const v1 = row[AREA + 2]! * this.post.outputScaleMultiplier;
      const v2 = row[AREA + 3]! * this.post.outputScaleMultiplier;
      const vmax = Math.max(v0, v1, v2);
      const e0 = Math.exp(v0 - vmax);
      const e1 = Math.exp(v1 - vmax);
      const e2 = Math.exp(v2 - vmax);
      const esum = e0 + e1 + e2;
      const winProb = e0 / esum;
      const lossProb = e1 / esum;
      const noResultProb = e2 / esum;

      const scOffset = AREA + 4;
      const leadSide = row[scOffset + 2]! * this.post.leadMultiplier * (1 - noResultProb);

      const ownStart = scOffset + this.scoreChannels;
      const blackOwnership = new Float32Array(AREA);
      for (let k = 0; k < AREA; k++) {
        blackOwnership[k] = Math.tanh(row[ownStart + k]!) * s;
      }

      results.push({
        policyLogits: new Float32Array(row.subarray(0, AREA + 1)),
        blackWinProb: pla === BLACK ? winProb : lossProb,
        blackLossProb: pla === BLACK ? lossProb : winProb,
        noResultProb,
        blackScoreLead: leadSide * s,
        blackOwnership,
      });
    }
    return results;
  }

  dispose(): void {
    tf.dispose(this.keptTensors);
    this.keptTensors.length = 0;
  }
}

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
