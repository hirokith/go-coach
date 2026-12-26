/**
 * Worker 侧 KataGo 19×19 引擎性能基准执行器
 *
 * 测量内容紧扣性能优化决策所需数据：
 * 1. WebGPU 适配器信息、shader-f16 / subgroups 能力与关键 Buffer 限制；
 * 2. Batch size {1, 4, 8} 独立预热编译耗时与稳态 P50 / P95 延迟（临时切换 fixedBatch 并在 finally 恢复）；
 * 3. 全新空缓存下的 MCTS 搜索 CPU（selectLeaf / legalAndBanned / backup / featureEncode）vs GPU 耗时占比；
 * 4. 执行前后 tf.memory() 张量占用与泄漏检查。
 */
import * as tf from '@tensorflow/tfjs';
import {
  type BatchBenchItem,
  computeLatencyStats,
  type ModelInitTiming,
  type TfMemorySnapshot,
  type WebGpuAdapterSummary,
  type WebGpuLimitsSummary,
  type WebGpuProbeInfo,
  type WorkerBenchmarkPayload,
} from '../../shared/benchmark';
import {
  AREA,
  BLACK,
  Board19,
  coordToPt,
  EMPTY,
  PASS,
  POINTS,
  type StoneNumColor,
  toFlatIndex,
} from '../core/board19';
import type { PositionRecipe19 } from '../core/sgf';
import {
  fillHumanSlMeta19,
  fillInputsV7_19,
  GLOBAL_CHANNELS,
  type KataInputPosition19,
  SPATIAL_CHANNELS,
} from './features19';
import { NUM_INPUT_META_CHANNELS_V1 } from './katagoParser';
import type { KataGoTfNet19 } from './katagoTfNet';
import {
  BatchedNetEvaluator19,
  buildPositionFromRecipe19,
  createMctsTimingAccumulator,
  MctsSearch19,
} from './mcts19';

/** 固定的 24 手合法开局 + 局部接触战棋谱，包含紧气棋串以便真实触发 legalAndBanned 与气数特征编码 */
const BENCHMARK_MOVE_COORDS: readonly string[] = [
  'Q16', 'D16', 'Q4', 'D4', 'C6', 'F3', 'Q10', 'O17',
  'R14', 'C14', 'D14', 'C13', 'D13', 'C12', 'D12', 'C11',
  'E16', 'D17', 'E17', 'D15', 'E15', 'C15', 'F16', 'B14',
];

const BATCH_SWEEP_SIZES: readonly number[] = [1, 4, 8];

interface GpuAdapterInfoLike {
  vendor?: string;
  architecture?: string;
  device?: string;
  description?: string;
}

interface GpuLimitsLike {
  maxBufferSize?: number;
  maxStorageBufferBindingSize?: number;
  maxComputeWorkgroupStorageSize?: number;
  maxComputeInvocationsPerWorkgroup?: number;
}

interface GpuAdapterLike {
  info?: GpuAdapterInfoLike;
  requestAdapterInfo?: () => Promise<GpuAdapterInfoLike>;
  features?: { has(feature: string): boolean };
  limits?: GpuLimitsLike;
}

interface NavigatorGpuLike {
  requestAdapter(): Promise<GpuAdapterLike | null>;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function buildBenchmarkRecipe19(): PositionRecipe19 {
  const board = new Board19();
  const moves: Array<[number, StoneNumColor]> = [];
  for (const coord of BENCHMARK_MOVE_COORDS) {
    const p = coordToPt(coord);
    if (p === null || p === PASS || board.color[p] !== EMPTY || !board.isLegal(p, board.toPlay)) {
      throw new Error(`基准棋谱包含非法着法: ${coord}`);
    }
    const color = board.toPlay;
    board.play(p);
    moves.push([p, color]);
  }
  return {
    setup: [],
    whiteFirst: false,
    moves,
    komi: 7.5,
    resetPasses: false,
  };
}

export async function probeWebGpuCapabilities(): Promise<WebGpuProbeInfo> {
  const fallback: WebGpuProbeInfo = {
    available: false,
    adapterInfo: null,
    hasShaderF16: false,
    hasSubgroups: false,
    limits: null,
  };
  if (typeof navigator === 'undefined' || !('gpu' in navigator)) {
    return fallback;
  }
  const gpu = (navigator as unknown as { gpu?: NavigatorGpuLike }).gpu;
  if (!gpu || typeof gpu.requestAdapter !== 'function') {
    return fallback;
  }

  try {
    const adapter = await gpu.requestAdapter();
    if (!adapter) return fallback;

    let rawInfo: GpuAdapterInfoLike | undefined = adapter.info;
    if (!rawInfo && typeof adapter.requestAdapterInfo === 'function') {
      try {
        rawInfo = await adapter.requestAdapterInfo();
      } catch {
        rawInfo = undefined;
      }
    }

    const adapterInfo: WebGpuAdapterSummary | null = rawInfo
      ? {
          ...(rawInfo.vendor ? { vendor: rawInfo.vendor } : {}),
          ...(rawInfo.architecture ? { architecture: rawInfo.architecture } : {}),
          ...(rawInfo.device ? { device: rawInfo.device } : {}),
          ...(rawInfo.description ? { description: rawInfo.description } : {}),
        }
      : null;

    const rawLimits = adapter.limits;
    const limits: WebGpuLimitsSummary | null = rawLimits
      ? {
          ...(typeof rawLimits.maxBufferSize === 'number'
            ? { maxBufferSize: rawLimits.maxBufferSize }
            : {}),
          ...(typeof rawLimits.maxStorageBufferBindingSize === 'number'
            ? { maxStorageBufferBindingSize: rawLimits.maxStorageBufferBindingSize }
            : {}),
          ...(typeof rawLimits.maxComputeWorkgroupStorageSize === 'number'
            ? { maxComputeWorkgroupStorageSize: rawLimits.maxComputeWorkgroupStorageSize }
            : {}),
          ...(typeof rawLimits.maxComputeInvocationsPerWorkgroup === 'number'
            ? { maxComputeInvocationsPerWorkgroup: rawLimits.maxComputeInvocationsPerWorkgroup }
            : {}),
        }
      : null;

    return {
      available: true,
      adapterInfo,
      hasShaderF16: Boolean(adapter.features?.has('shader-f16')),
      hasSubgroups: Boolean(adapter.features?.has('subgroups')),
      limits,
    };
  } catch {
    return fallback;
  }
}

export function readTfMemorySnapshot(): TfMemorySnapshot {
  const raw: unknown = tf.memory();
  if (typeof raw !== 'object' || raw === null) {
    return { numTensors: 0, numDataBuffers: 0, numBytes: 0, numBytesInGPU: null, unreliable: true };
  }
  const rec = raw as Record<string, unknown>;
  return {
    numTensors: typeof rec.numTensors === 'number' ? rec.numTensors : 0,
    numDataBuffers: typeof rec.numDataBuffers === 'number' ? rec.numDataBuffers : 0,
    numBytes: typeof rec.numBytes === 'number' ? rec.numBytes : 0,
    numBytesInGPU: typeof rec.numBytesInGPU === 'number' ? rec.numBytesInGPU : null,
    unreliable: Boolean(rec.unreliable),
  };
}

function prepareBatchInputs(
  recipe: PositionRecipe19,
  maxBatch: number,
  hasMetaEncoder: boolean,
): {
  spatialBuf: Float32Array;
  globalBuf: Float32Array;
  metaBuf: Float32Array | undefined;
  toPlays: StoneNumColor[];
} {
  const built = buildPositionFromRecipe19(recipe);
  const spatialBuf = new Float32Array(maxBatch * AREA * SPATIAL_CHANNELS);
  const globalBuf = new Float32Array(maxBatch * GLOBAL_CHANNELS);
  const metaBuf = hasMetaEncoder ? new Float32Array(maxBatch * NUM_INPUT_META_CHANNELS_V1) : undefined;
  const toPlays: StoneNumColor[] = [];

  const baseSnaps = built.history.slice(-3).map((h) => ({
    stones: h.board.toFlatStones(),
    ko: h.board.ko ? toFlatIndex(h.board.ko) : -1,
  }));
  const baseRecent = built.history
    .slice(1)
    .slice(-6)
    .map((h) => ({ move: toFlatIndex(h.move), color: h.color }));

  const probePoints: number[] = [PASS];
  for (let i = 0; i < AREA && probePoints.length < maxBatch; i++) {
    const p = POINTS[i]!;
    if (built.board.color[p] === EMPTY && built.board.isLegal(p, built.board.toPlay)) {
      probePoints.push(p);
    }
  }

  for (let slot = 0; slot < maxBatch; slot++) {
    let pos: KataInputPosition19;
    if (slot === 0) {
      const cur = baseSnaps[baseSnaps.length - 1]!;
      pos = {
        stones: cur.stones,
        ko: cur.ko,
        pla: built.board.toPlay,
        recent: baseRecent,
        komi: recipe.komi,
        banned: null,
        prev: baseSnaps[baseSnaps.length - 2],
        prevPrev: baseSnaps[baseSnaps.length - 3],
      };
    } else {
      const move = probePoints[Math.min(slot, probePoints.length - 1)]!;
      const nextBoard = built.board.clone();
      const mover = nextBoard.toPlay;
      nextBoard.play(move);
      const nextRecent = [...baseRecent, { move: toFlatIndex(move), color: mover }].slice(-6);
      pos = {
        stones: nextBoard.toFlatStones(),
        ko: nextBoard.ko ? toFlatIndex(nextBoard.ko) : -1,
        pla: nextBoard.toPlay,
        recent: nextRecent,
        komi: recipe.komi,
        banned: null,
        prev: baseSnaps[baseSnaps.length - 1],
        prevPrev: baseSnaps[baseSnaps.length - 2],
      };
    }

    fillInputsV7_19(
      pos,
      spatialBuf,
      globalBuf,
      slot * AREA * SPATIAL_CHANNELS,
      slot * GLOBAL_CHANNELS,
    );
    if (metaBuf) {
      fillHumanSlMeta19(
        'rank_10k',
        pos.pla === BLACK ? 'black' : 'white',
        metaBuf,
        slot * NUM_INPUT_META_CHANNELS_V1,
      );
    }
    toPlays.push(pos.pla);
  }

  return { spatialBuf, globalBuf, metaBuf, toPlays };
}

export interface RunWorkerBenchmarkOptions {
  mainNet: KataGoTfNet19;
  backend: string;
  gpuAccelerated: boolean;
  humanModelName: string | null;
  initTimings: {
    main: ModelInitTiming | null;
    human: ModelInitTiming | null;
  };
  onProgress?: (stage: string, detail?: string) => void;
}

export async function runWorkerEngineBenchmark(
  opts: RunWorkerBenchmarkOptions,
): Promise<WorkerBenchmarkPayload> {
  const workerBenchT0 = performance.now();
  const { mainNet, backend, gpuAccelerated, humanModelName, initTimings, onProgress } = opts;

  onProgress?.('probing_webgpu', '正在探测 WebGPU 适配器与特性支持...');
  const webgpu = await probeWebGpuCapabilities();
  const memBefore = readTfMemorySnapshot();

  const recipe = buildBenchmarkRecipe19();
  const maxSweepBatch = BATCH_SWEEP_SIZES[BATCH_SWEEP_SIZES.length - 1]!;
  const iterations = gpuAccelerated ? 6 : 2;
  const savedFixedBatch = mainNet.fixedBatch;
  const savedBatchBuckets = mainNet.batchBuckets;
  const batchItems: BatchBenchItem[] = [];

  try {
    const inputs = prepareBatchInputs(recipe, maxSweepBatch, mainNet.hasMetaEncoder);
    mainNet.batchBuckets = null;
    for (const batchSize of BATCH_SWEEP_SIZES) {
      onProgress?.('batch_sweep', `正在测量 batch=${batchSize}（预热 + ${iterations} 次采样）...`);
      mainNet.fixedBatch = batchSize;
      const toPlays = inputs.toPlays.slice(0, batchSize);

      const warmT0 = performance.now();
      await mainNet.evaluateBatch(inputs.spatialBuf, inputs.globalBuf, toPlays, inputs.metaBuf);
      const compileAndWarmupMs = round2(performance.now() - warmT0);

      const samplesMs: number[] = [];
      for (let i = 0; i < iterations; i++) {
        const t0 = performance.now();
        await mainNet.evaluateBatch(inputs.spatialBuf, inputs.globalBuf, toPlays, inputs.metaBuf);
        samplesMs.push(round2(performance.now() - t0));
      }

      const stats = computeLatencyStats(samplesMs);
      batchItems.push({
        batchSize,
        compileAndWarmupMs,
        samplesMs,
        stats,
        msPerPositionP50: round2(stats.p50Ms / batchSize),
      });
    }
  } finally {
    mainNet.fixedBatch = savedFixedBatch;
    mainNet.batchBuckets = savedBatchBuckets;
  }

  const b1 = batchItems.find((item) => item.batchSize === 1);
  const b8 = batchItems.find((item) => item.batchSize === 8);
  const batch1ToBatch8Ratio =
    b1 && b8 && b8.stats.p50Ms > 0 ? Math.round((b1.stats.p50Ms / b8.stats.p50Ms) * 1000) / 1000 : null;
  const batch1SavedMsVsBatch8 =
    b1 && b8 ? round2(b8.stats.p50Ms - b1.stats.p50Ms) : null;

  // MCTS 搜索剖析：使用全新空缓存评估器，不命中历史缓存也不污染线上 mainEval
  const targetVisits = gpuAccelerated ? 96 : 16;
  const configuredBatchSize = gpuAccelerated ? 8 : 4;
  onProgress?.('mcts_profile', `正在执行 ${targetVisits} visits MCTS 搜索剖析...`);
  const profiler = createMctsTimingAccumulator();
  const benchEval = new BatchedNetEvaluator19(mainNet, configuredBatchSize, 8000, profiler);
  const built = buildPositionFromRecipe19(recipe);
  const search = new MctsSearch19(built, {
    komi: recipe.komi,
    evaluator: benchEval,
    batchSize: configuredBatchSize,
    profiler,
  });

  const searchT0 = performance.now();
  await search.runPlayouts(targetVisits, { maxTimeMs: 15000 });
  const totalSearchMs = round2(performance.now() - searchT0);

  const batchSizeHistogram: Record<string, number> = {};
  for (const bs of profiler.batchSizes) {
    const key = String(bs);
    batchSizeHistogram[key] = (batchSizeHistogram[key] ?? 0) + 1;
  }

  const selectLeafMs = round2(profiler.selectLeafMs);
  const legalAndBannedMs = round2(profiler.legalAndBannedMs);
  const backupMs = round2(profiler.backupMs);
  const featureEncodeMs = round2(profiler.featureEncodeMs);
  const gpuEvalMs = round2(profiler.gpuEvalMs);
  const otherOverheadMs = round2(
    Math.max(0, totalSearchMs - selectLeafMs - backupMs - featureEncodeMs - gpuEvalMs),
  );
  const gpuSharePct =
    totalSearchMs > 0 ? Math.round((gpuEvalMs / totalSearchMs) * 1000) / 10 : 0;
  const cpuSharePct = Math.round(Math.max(0, 100 - gpuSharePct) * 10) / 10;

  const memAfter = readTfMemorySnapshot();
  const totalWorkerBenchMs = round2(performance.now() - workerBenchT0);

  return {
    engine: {
      backend,
      gpuAccelerated,
      mainModelName: mainNet.modelName,
      humanModelName,
      defaultFixedBatch: savedFixedBatch,
      batchBuckets: savedBatchBuckets ? [...savedBatchBuckets] : null,
      hasMetaEncoder: mainNet.hasMetaEncoder,
    },
    webgpu,
    initTimings,
    memory: {
      before: memBefore,
      after: memAfter,
      leakedTensors: memAfter.numTensors - memBefore.numTensors,
    },
    batchSweep: {
      items: batchItems,
      batch1ToBatch8Ratio,
      batch1SavedMsVsBatch8,
    },
    mctsProfile: {
      targetVisits,
      completedVisits: search.visits,
      configuredBatchSize,
      totalSearchMs,
      selectLeafMs,
      legalAndBannedMs,
      backupMs,
      featureEncodeMs,
      gpuEvalMs,
      otherOverheadMs,
      gpuSharePct,
      cpuSharePct,
      gpuBatches: profiler.gpuBatches,
      totalEvaluatedPositions: profiler.totalEvaluatedPositions,
      batchSizeHistogram,
      cacheHits: profiler.cacheHits,
    },
    totalWorkerBenchMs,
  };
}
