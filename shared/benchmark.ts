/**
 * KataGo 引擎真机性能基准报告数据结构、统计纯函数与运行时校验守卫
 *
 * 前后端共享（同时被 tsconfig.app.json 与 tsconfig.worker.json 引用），
 * 仅使用跨端标准 TypeScript 类型，不依赖 DOM 或 Workers 专有全局对象。
 */

export const BENCHMARK_SCHEMA_VERSION = 1 as const;
export const BENCHMARK_MAX_BODY_BYTES = 32 * 1024;
export const BENCHMARK_R2_PREFIX = 'benchmarks/';

export interface ModelInitTiming {
  modelKey: string;
  modelName: string;
  fromCache: boolean;
  unpackedBytes: number;
  loadBytesMs: number;
  parseModelMs: number;
  buildTensorsMs: number;
  warmUpMs: number;
  totalInitMs: number;
}

export interface WebGpuAdapterSummary {
  vendor?: string;
  architecture?: string;
  device?: string;
  description?: string;
}

export interface WebGpuLimitsSummary {
  maxBufferSize?: number;
  maxStorageBufferBindingSize?: number;
  maxComputeWorkgroupStorageSize?: number;
  maxComputeInvocationsPerWorkgroup?: number;
}

export interface WebGpuProbeInfo {
  available: boolean;
  adapterInfo: WebGpuAdapterSummary | null;
  hasShaderF16: boolean;
  hasSubgroups: boolean;
  limits: WebGpuLimitsSummary | null;
}

export interface TfMemorySnapshot {
  numTensors: number;
  numDataBuffers: number;
  numBytes: number;
  numBytesInGPU: number | null;
  unreliable: boolean;
}

export interface LatencyStatsMs {
  minMs: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
  meanMs: number;
}

export interface BatchBenchItem {
  batchSize: number;
  compileAndWarmupMs: number;
  samplesMs: number[];
  stats: LatencyStatsMs;
  msPerPositionP50: number;
}

export interface BatchSweepResult {
  items: BatchBenchItem[];
  batch1ToBatch8Ratio: number | null;
  batch1SavedMsVsBatch8: number | null;
}

export interface MctsProfileStats {
  targetVisits: number;
  completedVisits: number;
  configuredBatchSize: number;
  totalSearchMs: number;
  selectLeafMs: number;
  /** legalAndBannedMs 是 selectLeafMs 的子项，统计时勿与 selectLeafMs 重复相加 */
  legalAndBannedMs: number;
  backupMs: number;
  featureEncodeMs: number;
  gpuEvalMs: number;
  otherOverheadMs: number;
  gpuSharePct: number;
  cpuSharePct: number;
  gpuBatches: number;
  totalEvaluatedPositions: number;
  batchSizeHistogram: Record<string, number>;
  cacheHits: number;
}

export interface WorkerBenchmarkEngineInfo {
  backend: string;
  gpuAccelerated: boolean;
  mainModelName: string;
  humanModelName: string | null;
  defaultFixedBatch: number;
  batchBuckets?: number[] | null;
  hasMetaEncoder: boolean;
}

export interface WorkerBenchmarkMemorySummary {
  before: TfMemorySnapshot;
  after: TfMemorySnapshot;
  leakedTensors: number;
}

export interface WorkerBenchmarkPayload {
  engine: WorkerBenchmarkEngineInfo;
  webgpu: WebGpuProbeInfo;
  initTimings: {
    main: ModelInitTiming | null;
    human: ModelInitTiming | null;
  };
  memory: WorkerBenchmarkMemorySummary;
  batchSweep: BatchSweepResult;
  mctsProfile: MctsProfileStats;
  totalWorkerBenchMs: number;
}

export interface DeviceEnvironmentInfo {
  userAgent: string;
  platform: string;
  deviceTag: string;
  screenWidth: number;
  screenHeight: number;
  devicePixelRatio: number;
  hardwareConcurrency: number | null;
  deviceMemoryGb: number | null;
  maxTouchPoints: number;
  crossOriginIsolated: boolean;
  hasSharedArrayBuffer: boolean;
  isStandalone: boolean;
  isOffline: boolean;
}

export interface BenchmarkReportV1 extends WorkerBenchmarkPayload {
  schemaVersion: typeof BENCHMARK_SCHEMA_VERSION;
  reportId: string;
  createdAt: string;
  pageOrigin: string;
  /** 仅记录 pathname，严禁包含 location.search，避免将口令参数写入报告 */
  pagePath: string;
  device: DeviceEnvironmentInfo;
  totalBenchMs: number;
}

export interface BenchmarkUploadResponse {
  ok: true;
  key: string;
  reportId: string;
  storedInR2: boolean;
  sizeBytes: number;
}

export interface BenchmarkStoredItemSummary {
  key: string;
  size: number;
  uploadedAt: string;
}

export interface BenchmarkListResponse {
  ok: true;
  count: number;
  items: BenchmarkStoredItemSummary[];
  latest: BenchmarkReportV1 | null;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function computeLatencyStats(samples: readonly number[]): LatencyStatsMs {
  const valid = samples.filter((v) => Number.isFinite(v) && v >= 0);
  if (valid.length === 0) {
    return { minMs: 0, p50Ms: 0, p95Ms: 0, maxMs: 0, meanMs: 0 };
  }
  const sorted = [...valid].sort((a, b) => a - b);
  const pickPercentile = (p: number): number => {
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1));
    return sorted[idx]!;
  };
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  return {
    minMs: round2(sorted[0]!),
    p50Ms: round2(pickPercentile(0.5)),
    p95Ms: round2(pickPercentile(0.95)),
    maxMs: round2(sorted[sorted.length - 1]!),
    meanMs: round2(sum / sorted.length),
  };
}

export function deriveDeviceTag(userAgent: string, platform: string): string {
  const ua = userAgent.toLowerCase();
  const plat = platform.toLowerCase();
  if (ua.includes('ipad') || (plat.includes('mac') && ua.includes('safari') && ua.includes('mobile/'))) {
    return 'ipad';
  }
  if (ua.includes('iphone')) return 'iphone';
  if (ua.includes('android')) {
    return ua.includes('mobile') ? 'android' : 'android-pad';
  }
  if (ua.includes('macintosh') || plat.includes('mac')) return 'mac';
  if (ua.includes('windows') || plat.includes('win')) return 'win';
  if (ua.includes('linux') || plat.includes('linux')) return 'linux';
  return 'unknown';
}

export function sanitizeBenchSlug(input: string, fallback = 'unknown'): string {
  const cleaned = input.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24);
  return cleaned.length > 0 ? cleaned : fallback;
}

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function isFiniteNumber(val: unknown): val is number {
  return typeof val === 'number' && Number.isFinite(val);
}

function isNonEmptyString(val: unknown): val is string {
  return typeof val === 'string' && val.trim().length > 0;
}

function isLatencyStats(val: unknown): val is LatencyStatsMs {
  return (
    isRecord(val) &&
    isFiniteNumber(val.minMs) &&
    isFiniteNumber(val.p50Ms) &&
    isFiniteNumber(val.p95Ms) &&
    isFiniteNumber(val.maxMs) &&
    isFiniteNumber(val.meanMs)
  );
}

function isTfMemorySnapshot(val: unknown): val is TfMemorySnapshot {
  return (
    isRecord(val) &&
    isFiniteNumber(val.numTensors) &&
    isFiniteNumber(val.numDataBuffers) &&
    isFiniteNumber(val.numBytes) &&
    (val.numBytesInGPU === null || isFiniteNumber(val.numBytesInGPU)) &&
    typeof val.unreliable === 'boolean'
  );
}

export function isValidBenchmarkReportV1(val: unknown): val is BenchmarkReportV1 {
  if (!isRecord(val)) return false;
  if (val.schemaVersion !== BENCHMARK_SCHEMA_VERSION) return false;
  if (!isNonEmptyString(val.reportId) || !isNonEmptyString(val.createdAt)) return false;
  if (typeof val.pageOrigin !== 'string' || typeof val.pagePath !== 'string') return false;
  if (!isFiniteNumber(val.totalWorkerBenchMs) || !isFiniteNumber(val.totalBenchMs)) return false;

  const device = val.device;
  if (
    !isRecord(device) ||
    typeof device.userAgent !== 'string' ||
    typeof device.platform !== 'string' ||
    typeof device.deviceTag !== 'string' ||
    !isFiniteNumber(device.screenWidth) ||
    !isFiniteNumber(device.screenHeight) ||
    !isFiniteNumber(device.devicePixelRatio) ||
    !isFiniteNumber(device.maxTouchPoints) ||
    typeof device.crossOriginIsolated !== 'boolean' ||
    typeof device.hasSharedArrayBuffer !== 'boolean' ||
    typeof device.isStandalone !== 'boolean' ||
    typeof device.isOffline !== 'boolean'
  ) {
    return false;
  }

  const engine = val.engine;
  if (
    !isRecord(engine) ||
    !isNonEmptyString(engine.backend) ||
    typeof engine.gpuAccelerated !== 'boolean' ||
    !isNonEmptyString(engine.mainModelName) ||
    (engine.humanModelName !== null && typeof engine.humanModelName !== 'string') ||
    !isFiniteNumber(engine.defaultFixedBatch) ||
    (engine.batchBuckets !== undefined &&
      engine.batchBuckets !== null &&
      (!Array.isArray(engine.batchBuckets) || !engine.batchBuckets.every(isFiniteNumber))) ||
    typeof engine.hasMetaEncoder !== 'boolean'
  ) {
    return false;
  }

  const webgpu = val.webgpu;
  if (
    !isRecord(webgpu) ||
    typeof webgpu.available !== 'boolean' ||
    typeof webgpu.hasShaderF16 !== 'boolean' ||
    typeof webgpu.hasSubgroups !== 'boolean' ||
    (webgpu.adapterInfo !== null && !isRecord(webgpu.adapterInfo)) ||
    (webgpu.limits !== null && !isRecord(webgpu.limits))
  ) {
    return false;
  }

  const initTimings = val.initTimings;
  if (!isRecord(initTimings)) return false;

  const memory = val.memory;
  if (
    !isRecord(memory) ||
    !isTfMemorySnapshot(memory.before) ||
    !isTfMemorySnapshot(memory.after) ||
    !isFiniteNumber(memory.leakedTensors)
  ) {
    return false;
  }

  const batchSweep = val.batchSweep;
  if (!isRecord(batchSweep) || !Array.isArray(batchSweep.items) || batchSweep.items.length === 0) {
    return false;
  }
  for (const item of batchSweep.items) {
    if (
      !isRecord(item) ||
      !isFiniteNumber(item.batchSize) ||
      !isFiniteNumber(item.compileAndWarmupMs) ||
      !Array.isArray(item.samplesMs) ||
      !item.samplesMs.every(isFiniteNumber) ||
      !isLatencyStats(item.stats) ||
      !isFiniteNumber(item.msPerPositionP50)
    ) {
      return false;
    }
  }

  const mcts = val.mctsProfile;
  if (
    !isRecord(mcts) ||
    !isFiniteNumber(mcts.targetVisits) ||
    !isFiniteNumber(mcts.completedVisits) ||
    !isFiniteNumber(mcts.configuredBatchSize) ||
    !isFiniteNumber(mcts.totalSearchMs) ||
    !isFiniteNumber(mcts.selectLeafMs) ||
    !isFiniteNumber(mcts.legalAndBannedMs) ||
    !isFiniteNumber(mcts.backupMs) ||
    !isFiniteNumber(mcts.featureEncodeMs) ||
    !isFiniteNumber(mcts.gpuEvalMs) ||
    !isFiniteNumber(mcts.gpuBatches) ||
    !isFiniteNumber(mcts.totalEvaluatedPositions) ||
    !isFiniteNumber(mcts.cacheHits) ||
    !isRecord(mcts.batchSizeHistogram)
  ) {
    return false;
  }

  return true;
}
