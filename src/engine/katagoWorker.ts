/**
 * KataGo 19×19 专用后台推理 Web Worker
 *
 * 按 WebGPU -> WebGL -> WASM -> CPU 顺序自动探测最快后端，
 * 默认单载 `b18c384nbt` 主网（若本地缓存已有 `humanv0` 则零流量自动挂载），
 * 对 `init` 请求做 Singleflight 合并防重入，并通过严格 FIFO 任务队列串行调度 GPU 推理：
 * - 玩家落子后的单批次并行四路快读 (`analyze_four_way` `fast: true`，仅 1~2 次 GPU Batch，约 40~65ms) 先于 `bot_move` 执行，
 *   并且直接预热 `after` 局面的评估缓存，使右侧着法简评永远先于/同步于 AI 应手落子呈现！
 */
import * as tf from '@tensorflow/tfjs';
import { setWasmPaths } from '@tensorflow/tfjs-backend-wasm';
import '@tensorflow/tfjs-backend-webgpu';

import type { DiagnosticEvent } from '../../shared/diagnostics';
import { kyuToHumanSlProfile } from '../../shared/types';
import { BLACK, PASS, type StoneNumColor } from '../core/board19';
import type { FourWayReads19, PositionAnalysis19 } from '../core/explain19';
import { getRankBotParams } from '../core/rankLadder';
import type { PositionRecipe19 } from '../core/sgf';
import {
  BatchedNetEvaluator19,
  buildDirectNetEvalRequest19,
  buildPositionFromRecipe19,
  type BuiltRecipeState19,
} from './evaluator19';
import { parseKataGoModel } from './katagoParser';
import { DEFAULT_GPU_BATCH_BUCKETS, KataGoTfNet19, maskedPolicySoftmax } from './katagoTfNet';
import { MctsSearch19 } from './mcts19';
import {
  DEFAULT_HUMAN_MODEL_URLS,
  DEFAULT_MAIN_MODEL_URLS,
  hasCachedModel,
  HUMAN_B18_CACHE_KEY,
  loadOrDownloadParsedModel,
  MAIN_B18_CACHE_KEY,
  maybeGunzipWeights,
  type ModelLoadProgress,
  saveCustomModelToCache,
  shouldEnableDualNetByDefault,
} from './modelCache';
import { selectBotMoveForKyu19 } from './movePolicy19';
import { fastAnalyzeFourWay19, type FastCruxCandidate19, scanGameCrux19 } from './quickReads19';
import type { WinratePoint19 } from './territory19';
import { WorkerPriorityScheduler, type WorkerTaskPriority } from './workerScheduler';

export type EngineWorkerRequest =
  | {
      type: 'init';
      id: string;
      mainUrls?: string[];
      humanUrls?: string[];
      enableDualNet?: boolean;
    }
  | {
      type: 'upload_model';
      id: string;
      slot: 'main' | 'human';
      bytes: Uint8Array;
    }
  | {
      type: 'bot_move';
      id: string;
      recipe: PositionRecipe19;
      kyu: number;
    }
  | {
      type: 'analyze';
      id: string;
      recipe: PositionRecipe19;
      visits: number;
      kyu?: number;
    }
  | {
      type: 'analyze_four_way';
      id: string;
      beforeRecipe: PositionRecipe19;
      move: number;
      visits: number;
      kyu: number;
      fast?: boolean;
      withBestBranch?: boolean;
      interactive?: boolean;
    }
  | {
      type: 'scan_game_crux';
      id: string;
      recipe: PositionRecipe19;
      targetColor: StoneNumColor | 'both';
    }
  | {
      type: 'cancel';
      targetId?: string;
    };

export type EngineWorkerResponse =
  | { type: 'backend'; backend: DiagnosticEvent['backend'] }
  | { type: 'task'; phase: DiagnosticEvent['phase'] }
  | { type: 'memory'; tensors: number; tensorMiB: number; gpuMiB: number }
  | { type: 'gpu_lost' }
  | {
      type: 'progress';
      progress: ModelLoadProgress;
    }
  | {
      type: 'scan_progress';
      id: string;
      completed: number;
      total: number;
    }
  | {
      type: 'ready';
      id: string;
      backend: string;
      mainModelName: string;
      humanModelName: string | null;
    }
  | {
      type: 'bot_move_done';
      id: string;
      move: number;
      analysis: PositionAnalysis19;
    }
  | {
      type: 'analyze_done';
      id: string;
      analysis: PositionAnalysis19;
    }
  | {
      type: 'four_way_done';
      id: string;
      reads: FourWayReads19;
      computeMs?: number;
    }
  | {
      type: 'scan_game_crux_done';
      id: string;
      candidates: FastCruxCandidate19[];
      curve: WinratePoint19[];
    }
  | {
      type: 'cancelled';
      id: string;
    }
  | {
      type: 'error';
      id?: string;
      message: string;
    };

let activeBackend = 'cpu';
let mainNet: KataGoTfNet19 | null = null;
let humanNet: KataGoTfNet19 | null = null;
let mainEval: BatchedNetEvaluator19 | null = null;
let humanEval: BatchedNetEvaluator19 | null = null;
let initInFlight: Promise<void> | null = null;

type ActiveEngineRequest = Exclude<EngineWorkerRequest, { type: 'cancel' }>;

function post(msg: EngineWorkerResponse): void {
  self.postMessage(msg);
}

const scheduler = new WorkerPriorityScheduler<ActiveEngineRequest>({
  runTask: (msg, priority) => handleMessage(msg, priority),
  onCancelled: (id) => post({ type: 'cancelled', id }),
  onError: (id, err) =>
    post({
      type: 'error',
      id,
      message: err instanceof Error ? err.message : String(err),
    }),
  onAfterTask: () => sampleMemory(),
});

function getRequestPriority(msg: ActiveEngineRequest): WorkerTaskPriority {
  if (msg.type === 'init' || msg.type === 'upload_model') return 'control';
  if (msg.type === 'analyze_four_way' && msg.interactive) return 'interactive';
  return 'normal';
}

async function selectBestTfBackend(): Promise<{ backend: string; gpu: boolean }> {
  setWasmPaths('/tfjs/');
  const hasSab = typeof SharedArrayBuffer !== 'undefined';
  tf.env().set('WASM_HAS_MULTITHREAD_SUPPORT', hasSab);

  const candidates = ['webgpu', 'webgl', 'wasm', 'cpu'] as const;
  for (const b of candidates) {
    if (b === 'webgpu' && !(typeof navigator !== 'undefined' && 'gpu' in navigator)) continue;
    try {
      const ok = await tf.setBackend(b);
      if (!ok) continue;
      await tf.ready();
      post({ type: 'backend', backend: b });
      if (b === 'webgl') {
        const gl = (tf.backend() as { gpgpu?: { gl?: WebGLRenderingContext } }).gpgpu?.gl;
        gl?.canvas?.addEventListener('webglcontextlost', () => post({ type: 'gpu_lost' }), { once: true });
      }
      if (b === 'webgpu') {
        const device = (tf.backend() as { device?: GPUDevice }).device;
        void device?.lost?.then(info => {
          if (info.reason !== 'destroyed') post({ type: 'gpu_lost' });
        });
      }
      return { backend: b, gpu: b === 'webgpu' || b === 'webgl' };
    } catch {
      // try next backend
    }
  }
  await tf.setBackend('cpu');
  await tf.ready();
  return { backend: 'cpu', gpu: false };
}

async function warmUpNet(
  net: KataGoTfNet19,
  gpu: boolean,
  slot: 'main' | 'human' = 'main',
): Promise<BatchedNetEvaluator19> {
  const isHuman = slot === 'human';
  const batch = isHuman ? 1 : gpu ? 8 : 4;
  if (isHuman) {
    net.batchBuckets = null;
    net.fixedBatch = gpu ? 1 : 0;
  } else {
    net.fixedBatch = 0;
    net.batchBuckets = gpu ? DEFAULT_GPU_BATCH_BUCKETS : null;
  }
  const ev = new BatchedNetEvaluator19(net, batch, isHuman ? 2000 : 8000);
  const emptyBuilt = buildPositionFromRecipe19({
    setup: [],
    whiteFirst: false,
    moves: [],
    komi: 7.5,
    resetPasses: false,
  });
  const warmSearch = new MctsSearch19(emptyBuilt, { komi: 7.5, evaluator: ev, batchSize: batch });
  await warmSearch.runPlayouts(1);
  return ev;
}

async function queryHumanPolicy(
  recipe: PositionRecipe19,
  kyu: number,
  prebuilt?: BuiltRecipeState19,
): Promise<Float32Array | undefined> {
  if (!humanEval) return undefined;
  const built = prebuilt ?? buildPositionFromRecipe19(recipe);
  const req = buildDirectNetEvalRequest19(built, recipe.komi, recipe.ruleset ?? 'chinese');
  const [out] = await humanEval.evaluatePositions(
    [{ pos: req.pos, key: `hsl:${req.key}` }],
    kyuToHumanSlProfile(kyu),
  );
  return out ? maskedPolicySoftmax(out.policyLogits, req.legal) : undefined;
}

async function runSingleAnalysisWithLegal(
  recipe: PositionRecipe19,
  visits: number,
  reqId: string,
  withHumanKyu?: number,
  beforeBatch?: () => Promise<number | void>,
  prebuilt?: BuiltRecipeState19,
): Promise<{ analysis: PositionAnalysis19; legalMask: Uint8Array | null }> {
  if (!mainEval) throw new Error('KataGo b18 引擎尚未初始化完成');
  const built = prebuilt ?? buildPositionFromRecipe19(recipe);
  const search = new MctsSearch19(built, {
    komi: recipe.komi,
    ruleset: recipe.ruleset ?? 'chinese',
    evaluator: mainEval,
  });
  await search.runPlayouts(visits, {
    maxTimeMs: 12000,
    shouldAbort: () => scheduler.isCancelled(reqId),
    beforeBatch,
  });
  if (scheduler.isCancelled(reqId)) {
    return { analysis: search.toAnalysis(12), legalMask: search.rootLegalMask };
  }
  if (withHumanKyu !== undefined && beforeBatch) {
    await beforeBatch();
    if (scheduler.isCancelled(reqId)) {
      return { analysis: search.toAnalysis(12), legalMask: search.rootLegalMask };
    }
  }
  const humanPol =
    withHumanKyu !== undefined ? await queryHumanPolicy(recipe, withHumanKyu, built) : undefined;
  return { analysis: search.toAnalysis(12, humanPol), legalMask: search.rootLegalMask };
}

async function runSingleAnalysis(
  recipe: PositionRecipe19,
  visits: number,
  reqId: string,
  withHumanKyu?: number,
  beforeBatch?: () => Promise<number | void>,
): Promise<PositionAnalysis19> {
  return (await runSingleAnalysisWithLegal(recipe, visits, reqId, withHumanKyu, beforeBatch))
    .analysis;
}

async function ensureInitialized(msg: Extract<EngineWorkerRequest, { type: 'init' }>): Promise<void> {
  if (initInFlight) {
    await initInFlight;
    return;
  }

  initInFlight = (async () => {
    const { backend, gpu } = await selectBestTfBackend();
    activeBackend = backend;

    if (!mainNet) {
      const parsedMain = await loadOrDownloadParsedModel(
        MAIN_B18_CACHE_KEY,
        msg.mainUrls ?? DEFAULT_MAIN_MODEL_URLS,
        (bytes) => parseKataGoModel(bytes),
        (progress) => {
          post({ type: 'progress', progress });
        },
      );
      post({ type: 'progress', progress: { modelKey: MAIN_B18_CACHE_KEY, phase: 'compiling_gpu' } });
      try {
        mainNet = new KataGoTfNet19(parsedMain);
        mainEval = await warmUpNet(mainNet, gpu, 'main');
        sampleMemory();
        post({ type: 'progress', progress: { modelKey: MAIN_B18_CACHE_KEY, phase: 'ready' } });
      } catch (err) {
        mainNet?.dispose();
        mainNet = null;
        mainEval = null;
        throw err;
      }
    } else {
      post({
        type: 'progress',
        progress: { modelKey: MAIN_B18_CACHE_KEY, phase: 'ready', fromCache: true },
      });
    }

    const requireDual = msg.enableDualNet ?? shouldEnableDualNetByDefault();
    const wantDual = requireDual || (await hasCachedModel(HUMAN_B18_CACHE_KEY));
    if (wantDual && !humanNet) {
      try {
        const parsedHuman = await loadOrDownloadParsedModel(
          HUMAN_B18_CACHE_KEY,
          msg.humanUrls ?? DEFAULT_HUMAN_MODEL_URLS,
          (bytes) => parseKataGoModel(bytes),
          (progress) => {
            post({ type: 'progress', progress });
          },
        );
        post({ type: 'progress', progress: { modelKey: HUMAN_B18_CACHE_KEY, phase: 'compiling_gpu' } });
        humanNet = new KataGoTfNet19(parsedHuman);
        humanEval = await warmUpNet(humanNet, gpu, 'human');
        post({ type: 'progress', progress: { modelKey: HUMAN_B18_CACHE_KEY, phase: 'ready' } });
      } catch (err) {
        humanNet?.dispose();
        humanNet = null;
        humanEval = null;
        if (requireDual) {
          throw err;
        }
      }
    } else if (humanNet) {
      post({
        type: 'progress',
        progress: { modelKey: HUMAN_B18_CACHE_KEY, phase: 'ready', fromCache: true },
      });
    }
  })();

  try {
    await initInFlight;
  } finally {
    initInFlight = null;
  }
}

// Sample between requests. These are TF.js counters, not OS resident memory.
function sampleMemory() {
  try {
    const info = tf.memory() as ReturnType<typeof tf.memory> & { numBytesAllocatedInGPU?: number; numBytesInGPUAllocated?: number };
    post({ type: 'memory', tensors: info.numTensors, tensorMiB: Math.round(info.numBytes / 1048576),
      gpuMiB: Math.round((info.numBytesAllocatedInGPU ?? info.numBytesInGPUAllocated ?? 0) / 1048576) });
  } catch { /* a lost backend may no longer expose counters */ }
}

self.onmessage = (ev: MessageEvent<EngineWorkerRequest>) => {
  const msg = ev.data;
  // cancel 走带外通道即时移除队列任务或标记在途取消；其余推理任务经三级优先级调度器严格串行执行，避免重开模型
  if (msg.type === 'cancel') {
    if (msg.targetId) scheduler.cancel(msg.targetId);
    return;
  }
  scheduler.enqueue(msg, getRequestPriority(msg));
};

function consumeCancellation(id: string): boolean {
  return scheduler.consumeCancellation(id);
}

async function handleMessage(msg: ActiveEngineRequest, priority: WorkerTaskPriority): Promise<void> {
  if (consumeCancellation(msg.id)) {
    return;
  }

  const beforeBatch =
    priority === 'normal'
      ? () => scheduler.yieldToInteractive(msg.id, () => post({ type: 'task', phase: msg.type }))
      : undefined;

  post({ type: 'task', phase: msg.type });
  if (msg.type === 'init') {
    await ensureInitialized(msg);
    post({
      type: 'ready',
      id: msg.id,
      backend: activeBackend,
      mainModelName: mainNet?.modelName ?? 'unloaded',
      humanModelName: humanNet?.modelName ?? null,
    });
    return;
  }

  if (msg.type === 'upload_model') {
    const { gpu } = activeBackend ? { gpu: activeBackend === 'webgpu' || activeBackend === 'webgl' } : await selectBestTfBackend();
    const key = msg.slot === 'main' ? MAIN_B18_CACHE_KEY : HUMAN_B18_CACHE_KEY;
    const unpacked = maybeGunzipWeights(msg.bytes);
    const parsed = parseKataGoModel(unpacked);

    const nextNet = new KataGoTfNet19(parsed);
    let nextEval: BatchedNetEvaluator19;
    try {
      nextEval = await warmUpNet(nextNet, gpu, msg.slot);
    } catch (err) {
      nextNet.dispose();
      throw err;
    }

    await saveCustomModelToCache(key, msg.bytes);
    if (msg.slot === 'main') {
      mainNet?.dispose();
      mainNet = nextNet;
      mainEval = nextEval;
      post({ type: 'progress', progress: { modelKey: MAIN_B18_CACHE_KEY, phase: 'ready' } });
    } else {
      humanNet?.dispose();
      humanNet = nextNet;
      humanEval = nextEval;
      post({ type: 'progress', progress: { modelKey: HUMAN_B18_CACHE_KEY, phase: 'ready' } });
    }

    post({
      type: 'ready',
      id: msg.id,
      backend: activeBackend,
      mainModelName: mainNet?.modelName ?? 'unloaded',
      humanModelName: humanNet?.modelName ?? null,
    });
    return;
  }

  if (msg.type === 'bot_move') {
    const params = getRankBotParams(msg.kyu);
    const built = buildPositionFromRecipe19(msg.recipe);
    const ruleset = msg.recipe.ruleset ?? 'chinese';
    const { analysis, legalMask } = await runSingleAnalysisWithLegal(
      msg.recipe,
      params.visits,
      msg.id,
      params.kyu >= -1 ? msg.kyu : undefined,
      beforeBatch,
      built,
    );
    if (consumeCancellation(msg.id)) return;
    const chosen = selectBotMoveForKyu19({
      board: built.board,
      komi: msg.recipe.komi,
      kyu: msg.kyu,
      analysis,
      legalMask: legalMask ?? undefined,
      ruleset,
      seenHashes: built.seenHashes,
    });
    if (consumeCancellation(msg.id)) return;
    scheduler.clearCancellation(msg.id);
    post({ type: 'bot_move_done', id: msg.id, move: chosen, analysis });
    return;
  }

  if (msg.type === 'analyze') {
    const analysis = await runSingleAnalysis(msg.recipe, msg.visits, msg.id, msg.kyu, beforeBatch);
    if (consumeCancellation(msg.id)) return;
    scheduler.clearCancellation(msg.id);
    post({ type: 'analyze_done', id: msg.id, analysis });
    return;
  }

  if (msg.type === 'scan_game_crux') {
    if (!mainEval) throw new Error('KataGo b18 引擎尚未初始化完成');
    const { candidates, curve } = await scanGameCrux19({
      recipe: msg.recipe,
      evaluator: mainEval,
      targetColor: msg.targetColor,
      onProgress: (completed, total) => post({ type: 'scan_progress', id: msg.id, completed, total }),
      shouldAbort: () => scheduler.isCancelled(msg.id),
      beforeBatch,
    });
    if (consumeCancellation(msg.id)) return;
    scheduler.clearCancellation(msg.id);
    post({ type: 'scan_game_crux_done', id: msg.id, candidates, curve });
    return;
  }

  if (msg.type === 'analyze_four_way') {
    if (!mainEval) throw new Error('KataGo b18 引擎尚未初始化完成');

    // 实时落子极速四路并批模式：将 before / after / threat / baseline 打包进单次 GPU Batch (~40-65ms)，同时预热 after 缓存加速后续 bot_move
    if (msg.fast || msg.visits <= 2) {
      const computeStart = performance.now();
      const reads = await fastAnalyzeFourWay19({
        beforeRecipe: msg.beforeRecipe,
        move: msg.move,
        evaluator: mainEval,
      });
      const computeMs = Math.max(0, Math.round(performance.now() - computeStart));
      if (consumeCancellation(msg.id)) return;
      scheduler.clearCancellation(msg.id);
      post({
        type: 'four_way_done',
        id: msg.id,
        reads,
        computeMs,
      });
      return;
    }

    let pausedMs = 0;
    const computeStart = performance.now();
    const trackedBeforeBatch = beforeBatch
      ? async () => {
          const paused = await beforeBatch();
          pausedMs += paused;
          return paused;
        }
      : undefined;

    const beforeBuilt = buildPositionFromRecipe19(msg.beforeRecipe);
    const mover = beforeBuilt.board.toPlay;
    const opp = mover === BLACK ? 2 : 1;

    const afterRecipe: PositionRecipe19 = {
      ...msg.beforeRecipe,
      moves: [...msg.beforeRecipe.moves, [msg.move, mover]],
      resetPasses: msg.move === PASS && beforeBuilt.board.passes >= 1,
    };

    const threatRecipe: PositionRecipe19 = {
      ...afterRecipe,
      moves: [...afterRecipe.moves, [PASS, opp]],
      resetPasses: true,
    };

    const baselineRecipe: PositionRecipe19 = {
      ...msg.beforeRecipe,
      moves: [...msg.beforeRecipe.moves, [PASS, mover]],
      resetPasses: true,
    };

    const subVisits = Math.max(8, Math.round(msg.visits * 0.35));
    const before = await runSingleAnalysis(msg.beforeRecipe, msg.visits, msg.id, undefined, trackedBeforeBatch);
    if (consumeCancellation(msg.id)) return;
    if (trackedBeforeBatch) {
      await trackedBeforeBatch();
      if (consumeCancellation(msg.id)) return;
    }
    const after = await runSingleAnalysis(afterRecipe, msg.visits, msg.id, undefined, trackedBeforeBatch);
    if (consumeCancellation(msg.id)) return;

    // 仅在关键手深算 / 弈灵细讲时启用等 visits 正解分支搜索，用于双分支归属权反事实对账
    let bestAfter: PositionAnalysis19 | null = null;
    const bestMove = before.moves[0]?.move;
    if (
      msg.withBestBranch &&
      bestMove !== undefined &&
      bestMove !== PASS &&
      bestMove !== msg.move &&
      beforeBuilt.board.isLegal(bestMove, mover)
    ) {
      if (trackedBeforeBatch) {
        await trackedBeforeBatch();
        if (consumeCancellation(msg.id)) return;
      }
      const bestAfterRecipe: PositionRecipe19 = {
        ...msg.beforeRecipe,
        moves: [...msg.beforeRecipe.moves, [bestMove, mover]],
        resetPasses: bestMove === PASS && beforeBuilt.board.passes >= 1,
      };
      bestAfter = await runSingleAnalysis(bestAfterRecipe, msg.visits, msg.id, undefined, trackedBeforeBatch);
      if (consumeCancellation(msg.id)) return;
    }

    if (msg.move !== PASS && trackedBeforeBatch) {
      await trackedBeforeBatch();
      if (consumeCancellation(msg.id)) return;
    }
    const threat =
      msg.move !== PASS
        ? await runSingleAnalysis(threatRecipe, subVisits, msg.id, undefined, trackedBeforeBatch)
        : null;
    if (consumeCancellation(msg.id)) return;
    if (msg.move !== PASS && trackedBeforeBatch) {
      await trackedBeforeBatch();
      if (consumeCancellation(msg.id)) return;
    }
    const baseline =
      msg.move !== PASS
        ? await runSingleAnalysis(baselineRecipe, subVisits, msg.id, undefined, trackedBeforeBatch)
        : null;
    if (consumeCancellation(msg.id)) return;

    const computeMs = Math.max(0, Math.round(performance.now() - computeStart - pausedMs));
    scheduler.clearCancellation(msg.id);
    post({
      type: 'four_way_done',
      id: msg.id,
      reads: { before, after, threat, baseline, bestAfter },
      computeMs,
    });
  }
}
