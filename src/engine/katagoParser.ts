/**
 * KataGo 神经网络模型解析器（支持 Model Version 8~16）
 *
 * 同时兼容：
 * - 官方 `@BIN@` 32位浮点二进制权重
 * - `@F16@` 16位半精度二进制权重（R2 同源分发体积减半）
 * - `nested_bottleneck_block`（b18c384nbt 必需）与 `metaEncoder`（humanv0 人类棋风网必需）
 */

export type ActivationKind = 'identity' | 'relu' | 'mish';

export interface ParsedBatchNorm {
  readonly channels: number;
  readonly mergedScale: Float32Array;
  readonly mergedBias: Float32Array;
}

export interface ParsedConv2d {
  readonly name: string;
  readonly kernelY: number;
  readonly kernelX: number;
  readonly inChannels: number;
  readonly outChannels: number;
  readonly dilationY: number;
  readonly dilationX: number;
  readonly weights: Float32Array;
}

export interface ParsedMatMul {
  readonly name: string;
  readonly inChannels: number;
  readonly outChannels: number;
  readonly weights: Float32Array;
}

export interface ParsedMatBias {
  readonly name: string;
  readonly channels: number;
  readonly weights: Float32Array;
}

export type ParsedTrunkBlock =
  | {
      kind: 'ordinary';
      preBN: ParsedBatchNorm;
      preActivation: ActivationKind;
      w1: ParsedConv2d;
      midBN: ParsedBatchNorm;
      midActivation: ActivationKind;
      w2: ParsedConv2d;
    }
  | {
      kind: 'gpool';
      preBN: ParsedBatchNorm;
      preActivation: ActivationKind;
      w1a: ParsedConv2d;
      w1b: ParsedConv2d;
      gpoolBN: ParsedBatchNorm;
      gpoolActivation: ActivationKind;
      w1r: ParsedMatMul;
      midBN: ParsedBatchNorm;
      midActivation: ActivationKind;
      w2: ParsedConv2d;
    }
  | {
      kind: 'nested_bottleneck';
      numBlocks: number;
      preBN: ParsedBatchNorm;
      preActivation: ActivationKind;
      preConv: ParsedConv2d;
      blocks: ParsedTrunkBlock[];
      postBN: ParsedBatchNorm;
      postActivation: ActivationKind;
      postConv: ParsedConv2d;
    };

export interface ParsedKataGoModel {
  modelName: string;
  modelVersion: number;
  numInputChannels: number;
  numInputGlobalChannels: number;
  metaEncoderVersion: number;
  metaEncoder?: {
    numInputMetaChannels: number;
    mul1: ParsedMatMul;
    bias1: ParsedMatBias;
    act1: ActivationKind;
    mul2: ParsedMatMul;
    bias2: ParsedMatBias;
    act2: ActivationKind;
    mul3: ParsedMatMul;
  };
  postProcessParams: {
    tdScoreMultiplier: number;
    scoreMeanMultiplier: number;
    scoreStdevMultiplier: number;
    leadMultiplier: number;
    varianceTimeMultiplier: number;
    shorttermValueErrorMultiplier: number;
    shorttermScoreErrorMultiplier: number;
    outputScaleMultiplier: number;
  };
  policyOutChannels: number;
  scoreValueChannels: number;
  trunk: {
    numBlocks: number;
    trunkNumChannels: number;
    conv1: ParsedConv2d;
    ginput: ParsedMatMul;
    blocks: ParsedTrunkBlock[];
    tipBN: ParsedBatchNorm;
    tipActivation: ActivationKind;
  };
  policy: {
    p1: ParsedConv2d;
    g1: ParsedConv2d;
    g1BN: ParsedBatchNorm;
    g1Activation: ActivationKind;
    gpoolToBias: ParsedMatMul;
    p1BN: ParsedBatchNorm;
    p1Activation: ActivationKind;
    p2: ParsedConv2d;
    passMul: ParsedMatMul;
    passBias?: ParsedMatBias;
    passActivation?: ActivationKind;
    passMul2?: ParsedMatMul;
  };
  value: {
    v1: ParsedConv2d;
    v1BN: ParsedBatchNorm;
    v1Activation: ActivationKind;
    v2: ParsedMatMul;
    v2Bias: ParsedMatBias;
    v2Activation: ActivationKind;
    v3: ParsedMatMul;
    v3Bias: ParsedMatBias;
    sv3: ParsedMatMul;
    sv3Bias: ParsedMatBias;
    ownership: ParsedConv2d;
  };
  fp16EncodedBytes?: Uint8Array;
}

export const NUM_INPUT_META_CHANNELS_V1 = 192;

const isSpace = (b: number): boolean => b === 0x20 || b === 0x0a || b === 0x0d || b === 0x09;

function halfToFloat(h: number): number {
  const s = h & 0x8000 ? -1 : 1;
  const e = (h >> 10) & 0x1f;
  const m = h & 0x3ff;
  if (e === 0) return s * m * 2 ** -24;
  if (e === 31) return m ? Number.NaN : s * Number.POSITIVE_INFINITY;
  return s * (1 + m / 1024) * 2 ** (e - 15);
}

const HALF_TABLE = new Float32Array(65536);
for (let i = 0; i < 65536; i++) HALF_TABLE[i] = halfToFloat(i);

export function floatToHalf(f: number): number {
  const buf = new DataView(new ArrayBuffer(4));
  buf.setFloat32(0, f);
  const x = buf.getUint32(0);
  const s = (x >>> 16) & 0x8000;
  const e = ((x >>> 23) & 0xff) - 127 + 15;
  let m = x & 0x7fffff;
  if (e >= 31) return s | 0x7c00;
  if (e <= 0) {
    if (e < -10) return s;
    m = (m | 0x800000) >> (1 - e);
    return s | ((m + 0x1000) >> 13);
  }
  const h = s | (e << 10) | (m >> 13);
  return m & 0x1000 ? h + 1 : h;
}

class BinParser {
  private readonly data: Uint8Array;
  private idx = 0;
  private readonly decoder = new TextDecoder('utf-8');
  private readonly encoder = new TextEncoder();
  private outChunks: Uint8Array[] | null;

  constructor(data: Uint8Array, recordFp16 = false) {
    this.data = data;
    this.outChunks = recordFp16 ? [] : null;
  }

  private skipWhitespace(): void {
    while (this.idx < this.data.length && isSpace(this.data[this.idx]!)) {
      this.idx++;
    }
  }

  readToken(): string {
    this.skipWhitespace();
    const start = this.idx;
    while (this.idx < this.data.length && !isSpace(this.data[this.idx]!)) {
      this.idx++;
    }
    if (this.idx <= start) throw new Error('Unexpected EOF while reading model token');
    const tok = this.decoder.decode(this.data.subarray(start, this.idx));
    if (this.outChunks) this.outChunks.push(this.encoder.encode(`${tok}\n`));
    return tok;
  }

  readInt(): number {
    const v = Number.parseInt(this.readToken(), 10);
    if (!Number.isFinite(v)) throw new Error('Invalid integer in KataGo model');
    return v;
  }

  readFloatAscii(): number {
    const v = Number.parseFloat(this.readToken());
    if (!Number.isFinite(v)) throw new Error('Invalid float in KataGo model');
    return v;
  }

  private hasMarker(tag: string): boolean {
    if (this.idx + 5 > this.data.length) return false;
    for (let k = 0; k < 5; k++) {
      if (this.data[this.idx + k] !== tag.charCodeAt(k)) return false;
    }
    this.idx += 5;
    return true;
  }

  readFloats(count: number): Float32Array {
    this.skipWhitespace();
    let arr: Float32Array;
    if (this.hasMarker('@BIN@')) {
      const byteLen = count * 4;
      if (this.idx + byteLen > this.data.length) throw new Error('Unexpected EOF in @BIN@ weights');
      const slice = this.data.slice(this.idx, this.idx + byteLen);
      this.idx += byteLen;
      arr = new Float32Array(slice.buffer);
    } else if (this.hasMarker('@F16@')) {
      const byteLen = count * 2;
      if (this.idx + byteLen > this.data.length) throw new Error('Unexpected EOF in @F16@ weights');
      const dv = new DataView(this.data.buffer, this.data.byteOffset + this.idx, byteLen);
      this.idx += byteLen;
      arr = new Float32Array(count);
      for (let k = 0; k < count; k++) arr[k] = HALF_TABLE[dv.getUint16(k * 2, true)]!;
    } else {
      const saved = this.outChunks;
      this.outChunks = null;
      arr = new Float32Array(count);
      for (let k = 0; k < count; k++) arr[k] = this.readFloatAscii();
      this.outChunks = saved;
    }

    if (this.outChunks) {
      const packed = new Uint8Array(5 + count * 2 + 1);
      packed.set([0x40, 0x46, 0x31, 0x36, 0x40]); // @F16@
      const dv = new DataView(packed.buffer, 5, count * 2);
      for (let k = 0; k < count; k++) dv.setUint16(k * 2, floatToHalf(arr[k]!), true);
      packed[packed.length - 1] = 0x0a;
      this.outChunks.push(packed);
    }
    return arr;
  }

  concatRecorded(): Uint8Array | undefined {
    if (!this.outChunks) return undefined;
    const total = this.outChunks.reduce((sum, b) => sum + b.length, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of this.outChunks) {
      out.set(chunk, offset);
      offset += chunk.length;
    }
    return out;
  }
}

function parseBatchNorm(p: BinParser): ParsedBatchNorm {
  p.readToken();
  const channels = p.readInt();
  const epsilon = p.readFloatAscii();
  const hasScale = p.readInt() !== 0;
  const hasBias = p.readInt() !== 0;
  const mean = p.readFloats(channels);
  const variance = p.readFloats(channels);
  const scale = hasScale ? p.readFloats(channels) : new Float32Array(channels).fill(1);
  const bias = hasBias ? p.readFloats(channels) : new Float32Array(channels);

  const mergedScale = new Float32Array(channels);
  const mergedBias = new Float32Array(channels);
  for (let i = 0; i < channels; i++) {
    const ms = scale[i]! / Math.sqrt(variance[i]! + epsilon);
    mergedScale[i] = ms;
    mergedBias[i] = bias[i]! - ms * mean[i]!;
  }
  return { channels, mergedScale, mergedBias };
}

function parseActivation(p: BinParser, version: number): ActivationKind {
  p.readToken();
  if (version < 11) return 'relu';
  const tok = p.readToken();
  if (tok === 'ACTIVATION_IDENTITY') return 'identity';
  if (tok === 'ACTIVATION_RELU') return 'relu';
  if (tok === 'ACTIVATION_MISH') return 'mish';
  throw new Error(`Unsupported KataGo activation: ${tok}`);
}

function parseConv(p: BinParser): ParsedConv2d {
  const name = p.readToken();
  const kernelY = p.readInt();
  const kernelX = p.readInt();
  const inChannels = p.readInt();
  const outChannels = p.readInt();
  const dilationY = p.readInt();
  const dilationX = p.readInt();
  const weights = p.readFloats(kernelY * kernelX * inChannels * outChannels);
  return { name, kernelY, kernelX, inChannels, outChannels, dilationY, dilationX, weights };
}

function parseMatMul(p: BinParser): ParsedMatMul {
  const name = p.readToken();
  const inChannels = p.readInt();
  const outChannels = p.readInt();
  const weights = p.readFloats(inChannels * outChannels);
  return { name, inChannels, outChannels, weights };
}

function parseMatBias(p: BinParser): ParsedMatBias {
  const name = p.readToken();
  const channels = p.readInt();
  const weights = p.readFloats(channels);
  return { name, channels, weights };
}

export interface KataGoModelHeaderInfo {
  modelName: string;
  modelVersion: number;
  numInputChannels: number;
  numInputGlobalChannels: number;
  metaEncoderVersion: number;
  numBlocks: number;
  trunkNumChannels: number;
}

const STRICT_INT_RE = /^-?\d+$/;
const STRICT_FLOAT_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
const HEADER_TOKEN_MAX_LEN = 256;

/**
 * O(1) KataGo 权重头格式校验：仅扫描开头 ASCII 元信息与首层卷积标记，
 * 避免为了识别零填充、HTML 或截断文件而解压/解析整份权重。
 */
export function inspectKataGoModelHeader(
  data: Uint8Array,
  opts?: { totalByteLength?: number },
): KataGoModelHeaderInfo {
  if (data.byteLength === 0) {
    throw new Error('KataGo model header is empty');
  }
  const totalLen = opts?.totalByteLength ?? data.byteLength;
  const decoder = new TextDecoder('ascii');
  let idx = 0;

  const skipWs = (): void => {
    while (idx < data.length && isSpace(data[idx]!)) idx++;
  };

  const readHeaderToken = (label: string): string => {
    skipWs();
    if (idx >= data.length) {
      throw new Error(`Unexpected EOF while reading KataGo model header (${label})`);
    }
    const start = idx;
    while (idx < data.length && !isSpace(data[idx]!)) {
      const b = data[idx]!;
      if (b < 0x21 || b > 0x7e) {
        throw new Error(`Invalid non-ASCII byte in KataGo model header (${label})`);
      }
      idx++;
      if (idx - start > HEADER_TOKEN_MAX_LEN) {
        throw new Error(`Header token too long in KataGo model (${label})`);
      }
    }
    if (idx <= start) {
      throw new Error(`Empty token in KataGo model header (${label})`);
    }
    return decoder.decode(data.subarray(start, idx));
  };

  const readStrictInt = (label: string): number => {
    const tok = readHeaderToken(label);
    if (!STRICT_INT_RE.test(tok)) {
      throw new Error(`Invalid integer in KataGo model header (${label}): ${tok}`);
    }
    const v = Number.parseInt(tok, 10);
    if (!Number.isFinite(v)) {
      throw new Error(`Non-finite integer in KataGo model header (${label}): ${tok}`);
    }
    return v;
  };

  const readStrictFloat = (label: string): number => {
    const tok = readHeaderToken(label);
    if (!STRICT_FLOAT_RE.test(tok)) {
      throw new Error(`Invalid float in KataGo model header (${label}): ${tok}`);
    }
    const v = Number.parseFloat(tok);
    if (!Number.isFinite(v)) {
      throw new Error(`Non-finite float in KataGo model header (${label}): ${tok}`);
    }
    return v;
  };

  const modelName = readHeaderToken('modelName');
  if (modelName.startsWith('<')) {
    throw new Error('KataGo model header looks like HTML/XML');
  }
  const modelVersion = readStrictInt('modelVersion');
  if (modelVersion < 8 || modelVersion > 16) {
    throw new Error(`Unsupported KataGo model version ${modelVersion} (expected 8..16)`);
  }
  const numInputChannels = readStrictInt('numInputChannels');
  const numInputGlobalChannels = readStrictInt('numInputGlobalChannels');
  if (numInputChannels !== 22 || numInputGlobalChannels !== 19) {
    throw new Error(
      `Unexpected KataGo input channels (${numInputChannels}, ${numInputGlobalChannels})`,
    );
  }

  if (modelVersion >= 13) {
    for (let i = 0; i < 7; i++) {
      readStrictFloat(`postProcess[${i}]`);
    }
  }

  let metaEncoderVersion = 0;
  if (modelVersion >= 15) {
    metaEncoderVersion = readStrictInt('metaEncoderVersion');
    if (metaEncoderVersion !== 0 && metaEncoderVersion !== 1) {
      throw new Error(`Unsupported metaEncoderVersion ${metaEncoderVersion}`);
    }
    for (let i = 0; i < 7; i++) {
      readStrictInt(`metaReserved[${i}]`);
    }
  }

  const trunkTok = readHeaderToken('trunk');
  if (trunkTok !== 'trunk') {
    throw new Error(`Expected 'trunk' section in KataGo model header, got '${trunkTok}'`);
  }

  const numBlocks = readStrictInt('numBlocks');
  const trunkNumChannels = readStrictInt('trunkNumChannels');
  if (numBlocks < 1 || trunkNumChannels < 1) {
    throw new Error(`Invalid trunk dimensions (${numBlocks}, ${trunkNumChannels})`);
  }
  for (let i = 0; i < 4; i++) {
    const dim = readStrictInt(`trunkDim[${i}]`);
    if (dim < 0) {
      throw new Error(`Invalid negative trunk dimension (${dim})`);
    }
  }

  if (modelVersion >= 15) {
    const trunkNormKind = readStrictInt('trunkNormKind');
    if (trunkNormKind !== 0) {
      throw new Error(`Unsupported trunkNormKind ${trunkNormKind}`);
    }
    for (let i = 0; i < 5; i++) {
      readStrictInt(`trunkReserved[${i}]`);
    }
  }

  readHeaderToken('conv1Name');
  const kernelY = readStrictInt('conv1.kernelY');
  const kernelX = readStrictInt('conv1.kernelX');
  const inChannels = readStrictInt('conv1.inChannels');
  const outChannels = readStrictInt('conv1.outChannels');
  const dilationY = readStrictInt('conv1.dilationY');
  const dilationX = readStrictInt('conv1.dilationX');
  if (
    kernelY < 1 ||
    kernelX < 1 ||
    inChannels !== numInputChannels ||
    outChannels !== trunkNumChannels ||
    dilationY < 1 ||
    dilationX < 1
  ) {
    throw new Error('Invalid conv1 shape in KataGo model header');
  }

  skipWs();
  if (idx + 5 <= data.length) {
    const marker = decoder.decode(data.subarray(idx, idx + 5));
    const count = kernelY * kernelX * inChannels * outChannels;
    if (marker === '@BIN@') {
      if (idx + 5 + count * 4 > totalLen) {
        throw new Error('Truncated @BIN@ conv1 weights in KataGo model');
      }
    } else if (marker === '@F16@') {
      if (idx + 5 + count * 2 > totalLen) {
        throw new Error('Truncated @F16@ conv1 weights in KataGo model');
      }
    }
  }

  return {
    modelName,
    modelVersion,
    numInputChannels,
    numInputGlobalChannels,
    metaEncoderVersion,
    numBlocks,
    trunkNumChannels,
  };
}

export function parseKataGoModel(data: Uint8Array, recordFp16 = false): ParsedKataGoModel {
  const p = new BinParser(data, recordFp16);
  const modelName = p.readToken();
  const modelVersion = p.readInt();
  if (modelVersion < 8 || modelVersion > 16) {
    throw new Error(`Unsupported KataGo model version ${modelVersion} (expected 8..16)`);
  }
  const numInputChannels = p.readInt();
  const numInputGlobalChannels = p.readInt();

  const postProcessParams =
    modelVersion >= 13
      ? {
          tdScoreMultiplier: p.readFloatAscii(),
          scoreMeanMultiplier: p.readFloatAscii(),
          scoreStdevMultiplier: p.readFloatAscii(),
          leadMultiplier: p.readFloatAscii(),
          varianceTimeMultiplier: p.readFloatAscii(),
          shorttermValueErrorMultiplier: p.readFloatAscii(),
          shorttermScoreErrorMultiplier: p.readFloatAscii(),
          outputScaleMultiplier: 1.0,
        }
      : {
          tdScoreMultiplier: 20.0,
          scoreMeanMultiplier: 20.0,
          scoreStdevMultiplier: 20.0,
          leadMultiplier: 20.0,
          varianceTimeMultiplier: 40.0,
          shorttermValueErrorMultiplier: 0.25,
          shorttermScoreErrorMultiplier: 30.0,
          outputScaleMultiplier: 1.0,
        };

  const metaEncoderVersion = modelVersion >= 15 ? p.readInt() : 0;
  if (modelVersion >= 15) {
    for (let i = 0; i < 7; i++) p.readInt();
  }
  if (metaEncoderVersion !== 0 && metaEncoderVersion !== 1) {
    throw new Error(`Unsupported metaEncoderVersion ${metaEncoderVersion}`);
  }

  p.readToken(); // trunk
  const numBlocks = p.readInt();
  const trunkNumChannels = p.readInt();
  p.readInt(); // midNumChannels
  p.readInt(); // regularNumChannels
  p.readInt(); // dilatedNumChannels
  p.readInt(); // gpoolNumChannels

  if (modelVersion >= 15) {
    const trunkNormKind = p.readInt();
    if (trunkNormKind !== 0) throw new Error(`Unsupported trunkNormKind ${trunkNormKind}`);
    for (let i = 0; i < 5; i++) p.readInt();
  }

  const conv1 = parseConv(p);
  const ginput = parseMatMul(p);

  let metaEncoder: ParsedKataGoModel['metaEncoder'];
  if (metaEncoderVersion > 0) {
    p.readToken();
    const numInputMetaChannels = p.readInt();
    if (numInputMetaChannels !== NUM_INPUT_META_CHANNELS_V1) {
      throw new Error(`Unexpected numInputMetaChannels ${numInputMetaChannels}`);
    }
    const mul1 = parseMatMul(p);
    const bias1 = parseMatBias(p);
    const act1 = parseActivation(p, modelVersion);
    const mul2 = parseMatMul(p);
    const bias2 = parseMatBias(p);
    const act2 = parseActivation(p, modelVersion);
    const mul3 = parseMatMul(p);
    metaEncoder = { numInputMetaChannels, mul1, bias1, act1, mul2, bias2, act2, mul3 };
  }

  const parseBlock = (): ParsedTrunkBlock => {
    const kind = p.readToken();
    if (kind === 'ordinary_block') {
      p.readToken();
      return {
        kind: 'ordinary',
        preBN: parseBatchNorm(p),
        preActivation: parseActivation(p, modelVersion),
        w1: parseConv(p),
        midBN: parseBatchNorm(p),
        midActivation: parseActivation(p, modelVersion),
        w2: parseConv(p),
      };
    }
    if (kind === 'gpool_block') {
      p.readToken();
      return {
        kind: 'gpool',
        preBN: parseBatchNorm(p),
        preActivation: parseActivation(p, modelVersion),
        w1a: parseConv(p),
        w1b: parseConv(p),
        gpoolBN: parseBatchNorm(p),
        gpoolActivation: parseActivation(p, modelVersion),
        w1r: parseMatMul(p),
        midBN: parseBatchNorm(p),
        midActivation: parseActivation(p, modelVersion),
        w2: parseConv(p),
      };
    }
    if (kind === 'nested_bottleneck_block') {
      p.readToken();
      const innerCount = p.readInt();
      const preBN = parseBatchNorm(p);
      const preActivation = parseActivation(p, modelVersion);
      const preConv = parseConv(p);
      const inner: ParsedTrunkBlock[] = [];
      for (let i = 0; i < innerCount; i++) inner.push(parseBlock());
      const postBN = parseBatchNorm(p);
      const postActivation = parseActivation(p, modelVersion);
      const postConv = parseConv(p);
      return {
        kind: 'nested_bottleneck',
        numBlocks: innerCount,
        preBN,
        preActivation,
        preConv,
        blocks: inner,
        postBN,
        postActivation,
        postConv,
      };
    }
    throw new Error(`Unsupported residual block kind: ${kind}`);
  };

  const blocks: ParsedTrunkBlock[] = [];
  for (let i = 0; i < numBlocks; i++) blocks.push(parseBlock());
  const tipBN = parseBatchNorm(p);
  const tipActivation = parseActivation(p, modelVersion);

  p.readToken(); // policy head
  const p1 = parseConv(p);
  const g1 = parseConv(p);
  const g1BN = parseBatchNorm(p);
  const g1Activation = parseActivation(p, modelVersion);
  const gpoolToBias = parseMatMul(p);
  const p1BN = parseBatchNorm(p);
  const p1Activation = parseActivation(p, modelVersion);
  const p2 = parseConv(p);
  const passMul = parseMatMul(p);
  const passBias = modelVersion >= 15 ? parseMatBias(p) : undefined;
  const passActivation = modelVersion >= 15 ? parseActivation(p, modelVersion) : undefined;
  const passMul2 = modelVersion >= 15 ? parseMatMul(p) : undefined;

  p.readToken(); // value head
  const v1 = parseConv(p);
  const v1BN = parseBatchNorm(p);
  const v1Activation = parseActivation(p, modelVersion);
  const v2 = parseMatMul(p);
  const v2Bias = parseMatBias(p);
  const v2Activation = parseActivation(p, modelVersion);
  const v3 = parseMatMul(p);
  const v3Bias = parseMatBias(p);
  const sv3 = parseMatMul(p);
  const sv3Bias = parseMatBias(p);
  const ownership = parseConv(p);

  return {
    modelName,
    modelVersion,
    numInputChannels,
    numInputGlobalChannels,
    metaEncoderVersion,
    metaEncoder,
    postProcessParams,
    policyOutChannels: p2.outChannels,
    scoreValueChannels: sv3.outChannels,
    trunk: {
      numBlocks,
      trunkNumChannels,
      conv1,
      ginput,
      blocks,
      tipBN,
      tipActivation,
    },
    policy: {
      p1,
      g1,
      g1BN,
      g1Activation,
      gpoolToBias,
      p1BN,
      p1Activation,
      p2,
      passMul,
      passBias,
      passActivation,
      passMul2,
    },
    value: {
      v1,
      v1BN,
      v1Activation,
      v2,
      v2Bias,
      v2Activation,
      v3,
      v3Bias,
      sv3,
      sv3Bias,
      ownership,
    },
    fp16EncodedBytes: p.concatRecorded(),
  };
}
