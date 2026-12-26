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

import type { ModelInitTiming, WorkerBenchmarkPayload } from '../../shared/benchmark';
import { kyuToHumanSlProfile } from '../../shared/types';
import { AREA, BLACK, EMPTY, PASS, POINTS, type StoneNumColor } from '../core/board19';
import type { FourWayReads19, PositionAnalysis19 } from '../core/explain19';
import { getRankBotParams } from '../core/rankLadder';
import type { PositionRecipe19 } from '../core/sgf';
import { runWorkerEngineBenchmark } from './benchmark19';
import { parseKataGoModel } from './katagoParser';
import { DEFAULT_GPU_BATCH_BUCKETS, KataGoTfNet19, maskedPolicySoftmax } from './katagoTfNet';
import {
  BatchedNetEvaluator19,
  buildPositionFromRecipe19,
  fastAnalyzeFourWay19,
  type FastCruxCandidate19,
  MctsSearch19,
  scanGameCrux19,
  selectBotMoveForKyu19,
  type WinratePoint19,
} from './mcts19';
import {
  DEFAULT_HUMAN_MODEL_URLS,
  DEFAULT_MAIN_MODEL_URLS,
  hasCachedModel,
  HUMAN_B18_CACHE_KEY,
  loadOrDownloadModelBytes,
  MAIN_B18_CACHE_KEY,
  type ModelLoadProgress,
  saveCustomModelToCache,
  shouldEnableDualNetByDefault,
} from './modelCache';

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
    }
  | {
      type: 'scan_game_crux';
      id: string;
      recipe: PositionRecipe19;
      targetColor: StoneNumColor | 'both';
    }
  | {
      type: 'benchmark';
      id: string;
    }
  | {
      type: 'cancel';
      targetId?: string;
    };

export type EngineWorkerResponse =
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
    }
  | {
      type: 'scan_game_crux_done';
      id: string;
      candidates: FastCruxCandidate19[];
      curve: WinratePoint19[];
    }
  | {
      type: 'benchmark_progress';
      id: string;
      stage: string;
      detail?: string;
    }
  | {
      type: 'benchmark_done';
      id: string;
      result: WorkerBenchmarkPayload;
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
let mainInitTiming: ModelInitTiming | null = null;
let humanInitTiming: ModelInitTiming | null = null;
let initInFlight: Promise<void> | null = null;
let taskQueue: Promise<void> = Promise.resolve();
const cancelledIds = new Set<string>();

function post(msg: EngineWorkerResponse): void {
  self.postMessage(msg);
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

async function queryHumanPolicy(recipe: PositionRecipe19, kyu: number): Promise<Float32Array | undefined> {
  if (!humanEval) return undefined;
  const built = buildPositionFromRecipe19(recipe);
  const b = built.board;
  const legal = new Uint8Array(AREA + 1);
  legal[AREA] = 1;
  for (let i = 0; i < AREA; i++) {
    const p = POINTS[i]!;
    if (b.color[p] === EMPTY && b.isLegal(p)) legal[i] = 1;
  }
  const snaps = built.history.slice(-3).map((h) => ({
    stones: h.board.toFlatStones(),
    ko: h.board.ko ? POINTS.indexOf(h.board.ko) : -1,
  }));
  const cur = snaps[snaps.length - 1]!;
  const recent = built.history
    .slice(1)
    .slice(-6)
    .map((h) => ({ move: h.move === PASS ? AREA : POINTS.indexOf(h.move), color: h.color }));

  const [out] = await humanEval.evaluatePositions(
    [
      {
        pos: {
          stones: cur.stones,
          ko: cur.ko,
          pla: b.toPlay,
          recent,
          komi: recipe.komi,
          banned: null,
          prev: snaps[snaps.length - 2],
          prevPrev: snaps[snaps.length - 3],
        },
        key: `hsl:${b.hashA},${b.hashB},${b.toPlay}`,
      },
    ],
    kyuToHumanSlProfile(kyu),
  );
  return out ? maskedPolicySoftmax(out.policyLogits, legal) : undefined;
}

async function runSingleAnalysis(
  recipe: PositionRecipe19,
  visits: number,
  reqId: string,
  withHumanKyu?: number,
): Promise<PositionAnalysis19> {
  if (!mainEval) throw new Error('KataGo b18 引擎尚未初始化完成');
  const built = buildPositionFromRecipe19(recipe);
  const search = new MctsSearch19(built, { komi: recipe.komi, evaluator: mainEval });
  await search.runPlayouts(visits, {
    maxTimeMs: 12000,
    shouldAbort: () => cancelledIds.has(reqId),
  });
  const humanPol = withHumanKyu !== undefined ? await queryHumanPolicy(recipe, withHumanKyu) : undefined;
  return search.toAnalysis(12, humanPol);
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
      const initT0 = performance.now();
      let fromCache = false;
      const loadT0 = performance.now();
      const mainBytes = await loadOrDownloadModelBytes(
        MAIN_B18_CACHE_KEY,
        msg.mainUrls ?? DEFAULT_MAIN_MODEL_URLS,
        (progress) => {
          if (typeof progress.fromCache === 'boolean') fromCache = progress.fromCache;
          post({ type: 'progress', progress });
        },
      );
      const loadBytesMs = Math.round((performance.now() - loadT0) * 100) / 100;
      post({ type: 'progress', progress: { modelKey: MAIN_B18_CACHE_KEY, phase: 'compiling_gpu' } });
      const parseT0 = performance.now();
      const parsedMain = parseKataGoModel(mainBytes);
      const parseModelMs = Math.round((performance.now() - parseT0) * 100) / 100;
      const buildT0 = performance.now();
      mainNet = new KataGoTfNet19(parsedMain);
      const buildTensorsMs = Math.round((performance.now() - buildT0) * 100) / 100;
      const warmT0 = performance.now();
      mainEval = await warmUpNet(mainNet, gpu, 'main');
      const warmUpMs = Math.round((performance.now() - warmT0) * 100) / 100;
      mainInitTiming = {
        modelKey: MAIN_B18_CACHE_KEY,
        modelName: mainNet.modelName,
        fromCache,
        unpackedBytes: mainBytes.byteLength,
        loadBytesMs,
        parseModelMs,
        buildTensorsMs,
        warmUpMs,
        totalInitMs: Math.round((performance.now() - initT0) * 100) / 100,
      };
      post({ type: 'progress', progress: { modelKey: MAIN_B18_CACHE_KEY, phase: 'ready' } });
    }

    const wantDual =
      (msg.enableDualNet ?? shouldEnableDualNetByDefault()) ||
      (await hasCachedModel(HUMAN_B18_CACHE_KEY));
    if (wantDual && !humanNet) {
      try {
        const initT0 = performance.now();
        let fromCache = false;
        const loadT0 = performance.now();
        const humanBytes = await loadOrDownloadModelBytes(
          HUMAN_B18_CACHE_KEY,
          msg.humanUrls ?? DEFAULT_HUMAN_MODEL_URLS,
          (progress) => {
            if (typeof progress.fromCache === 'boolean') fromCache = progress.fromCache;
            post({ type: 'progress', progress });
          },
        );
        const loadBytesMs = Math.round((performance.now() - loadT0) * 100) / 100;
        post({ type: 'progress', progress: { modelKey: HUMAN_B18_CACHE_KEY, phase: 'compiling_gpu' } });
        const parseT0 = performance.now();
        const parsedHuman = parseKataGoModel(humanBytes);
        const parseModelMs = Math.round((performance.now() - parseT0) * 100) / 100;
        const buildT0 = performance.now();
        humanNet = new KataGoTfNet19(parsedHuman);
        const buildTensorsMs = Math.round((performance.now() - buildT0) * 100) / 100;
        const warmT0 = performance.now();
        humanEval = await warmUpNet(humanNet, gpu, 'human');
        const warmUpMs = Math.round((performance.now() - warmT0) * 100) / 100;
        humanInitTiming = {
          modelKey: HUMAN_B18_CACHE_KEY,
          modelName: humanNet.modelName,
          fromCache,
          unpackedBytes: humanBytes.byteLength,
          loadBytesMs,
          parseModelMs,
          buildTensorsMs,
          warmUpMs,
          totalInitMs: Math.round((performance.now() - initT0) * 100) / 100,
        };
        post({ type: 'progress', progress: { modelKey: HUMAN_B18_CACHE_KEY, phase: 'ready' } });
      } catch {
        humanNet = null;
        humanEval = null;
        humanInitTiming = null;
      }
    }
  })();

  try {
    await initInFlight;
  } finally {
    initInFlight = null;
  }
}

self.onmessage = (ev: MessageEvent<EngineWorkerRequest>) => {
  const msg = ev.data;
  // cancel 指令走带外即时标记，其余 GPU 推理任务严格按 FIFO 串行调度，杜绝并发争抢 GPU 导致简评滞后于 AI 落子
  if (msg.type === 'cancel') {
    if (msg.targetId) cancelledIds.add(msg.targetId);
    return;
  }
  taskQueue = taskQueue
    .then(() => handleMessage(msg))
    .catch((err) => {
      post({
        type: 'error',
        id: 'id' in msg ? msg.id : undefined,
        message: err instanceof Error ? err.message : String(err),
      });
    });
};

async function handleMessage(msg: EngineWorkerRequest): Promise<void> {
  if ('id' in msg && cancelledIds.has(msg.id)) {
    return;
  }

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
    const initT0 = performance.now();
    const loadT0 = performance.now();
    const unpacked = await saveCustomModelToCache(key, msg.bytes);
    const loadBytesMs = Math.round((performance.now() - loadT0) * 100) / 100;
    const parseT0 = performance.now();
    const parsed = parseKataGoModel(unpacked);
    const parseModelMs = Math.round((performance.now() - parseT0) * 100) / 100;

    if (msg.slot === 'main') {
      mainNet?.dispose();
      const buildT0 = performance.now();
      mainNet = new KataGoTfNet19(parsed);
      const buildTensorsMs = Math.round((performance.now() - buildT0) * 100) / 100;
      const warmT0 = performance.now();
      mainEval = await warmUpNet(mainNet, gpu, 'main');
      const warmUpMs = Math.round((performance.now() - warmT0) * 100) / 100;
      mainInitTiming = {
        modelKey: key,
        modelName: mainNet.modelName,
        fromCache: false,
        unpackedBytes: unpacked.byteLength,
        loadBytesMs,
        parseModelMs,
        buildTensorsMs,
        warmUpMs,
        totalInitMs: Math.round((performance.now() - initT0) * 100) / 100,
      };
    } else {
      humanNet?.dispose();
      const buildT0 = performance.now();
      humanNet = new KataGoTfNet19(parsed);
      const buildTensorsMs = Math.round((performance.now() - buildT0) * 100) / 100;
      const warmT0 = performance.now();
      humanEval = await warmUpNet(humanNet, gpu);
      const warmUpMs = Math.round((performance.now() - warmT0) * 100) / 100;
      humanInitTiming = {
        modelKey: key,
        modelName: humanNet.modelName,
        fromCache: false,
        unpackedBytes: unpacked.byteLength,
        loadBytesMs,
        parseModelMs,
        buildTensorsMs,
        warmUpMs,
        totalInitMs: Math.round((performance.now() - initT0) * 100) / 100,
      };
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

  if (msg.type === 'benchmark') {
    if (!mainNet) throw new Error('KataGo b18 引擎尚未初始化完成');
    const result = await runWorkerEngineBenchmark({
      mainNet,
      backend: activeBackend,
      gpuAccelerated: activeBackend === 'webgpu' || activeBackend === 'webgl',
      humanModelName: humanNet?.modelName ?? null,
      initTimings: {
        main: mainInitTiming,
        human: humanInitTiming,
      },
      onProgress: (stage, detail) => {
        post({ type: 'benchmark_progress', id: msg.id, stage, detail });
      },
    });
    post({ type: 'benchmark_done', id: msg.id, result });
    return;
  }

  if (msg.type === 'bot_move') {
    const params = getRankBotParams(msg.kyu);
    const built = buildPositionFromRecipe19(msg.recipe);
    const analysis = await runSingleAnalysis(
      msg.recipe,
      params.visits,
      msg.id,
      params.kyu >= -1 ? msg.kyu : undefined,
    );
    const chosen = selectBotMoveForKyu19({
      board: built.board,
      komi: msg.recipe.komi,
      kyu: msg.kyu,
      analysis,
    });
    post({ type: 'bot_move_done', id: msg.id, move: chosen, analysis });
    return;
  }

  if (msg.type === 'analyze') {
    const analysis = await runSingleAnalysis(msg.recipe, msg.visits, msg.id, msg.kyu);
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
      shouldAbort: () => cancelledIds.has(msg.id),
    });
    post({ type: 'scan_game_crux_done', id: msg.id, candidates, curve });
    return;
  }

  if (msg.type === 'analyze_four_way') {
    if (!mainEval) throw new Error('KataGo b18 引擎尚未初始化完成');

    // 实时落子极速四路并批模式：将 before / after / threat / baseline 打包进单次 GPU Batch (~40-65ms)，同时预热 after 缓存加速后续 bot_move
    if (msg.fast || msg.visits <= 2) {
      const reads = await fastAnalyzeFourWay19({
        beforeRecipe: msg.beforeRecipe,
        move: msg.move,
        evaluator: mainEval,
      });
      post({
        type: 'four_way_done',
        id: msg.id,
        reads,
      });
      return;
    }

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
    const before = await runSingleAnalysis(msg.beforeRecipe, msg.visits, msg.id);
    const after = await runSingleAnalysis(afterRecipe, msg.visits, msg.id);
    const threat = msg.move !== PASS ? await runSingleAnalysis(threatRecipe, subVisits, msg.id) : null;
    const baseline = msg.move !== PASS ? await runSingleAnalysis(baselineRecipe, subVisits, msg.id) : null;

    post({
      type: 'four_way_done',
      id: msg.id,
      reads: { before, after, threat, baseline },
    });
  }
}
