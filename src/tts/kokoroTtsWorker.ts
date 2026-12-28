/**
 * Kokoro-82M v1.1 中文神经 TTS 独立后台推理线程
 *
 * - 通过同源 `/r2-models/hf/...` 拉取模型与音色，结合浏览器 `CacheStorage` 实现按需下载一次、永久离线秒开；
 * - 优先使用 `webgpu` + `fp16`（无金属底噪）；WebGPU 不可用或初始化失败时自动回退多线程 SIMD `wasm`；
 * - 所有 ONNX Runtime WASM/MJS 均自同源 `/r2-models/ort/` 加载并缓存进 `CacheStorage`，严格兼容 `COEP: require-corp`。
 */
import { env as transformersEnv } from '@huggingface/transformers';
import { KokoroTTS, env as kokoroEnv } from '@uzen/kokoro-js';
import { KOKORO_MODEL_ID, type KokoroVoiceId } from '../../shared/kokoroModelKeys';
import {
  createKokoroProgressAggregator,
  ESTIMATED_FP16_ONNX_BYTES,
  ESTIMATED_Q8_ONNX_BYTES,
  type KokoroProgressEventInfo,
} from './kokoroProgress';

export type TtsRuntimeDevice = 'webgpu' | 'wasm';

export type TtsWorkerRequest =
  | {
      type: 'init';
      baseOrigin: string;
    }
  | {
      type: 'synthesize';
      requestId: number;
      baseOrigin: string;
      clauses: string[];
      voice: Exclude<KokoroVoiceId, 'system'>;
      speed?: number;
    }
  | {
      type: 'cancel';
      requestId?: number;
    };

export type TtsWorkerResponse =
  | {
      type: 'progress';
      percent: number;
      label: string;
    }
  | {
      type: 'ready';
      device: TtsRuntimeDevice;
    }
  | {
      type: 'chunk';
      requestId: number;
      pcm: Float32Array;
      sampleRate: number;
    }
  | {
      type: 'done';
      requestId: number;
    }
  | {
      type: 'error';
      requestId?: number;
      message: string;
    };

interface NavigatorWithGpu {
  gpu?: {
    requestAdapter: () => Promise<unknown | null>;
  };
}

let ttsInstance: KokoroTTS | null = null;
let ttsDevice: TtsRuntimeDevice | null = null;
let initPromise: Promise<KokoroTTS> | null = null;
let assetsConfigured = false;
let activeRequestId = 0;

function rewriteOrtAssetUrl(
  rawUrl: string | URL | undefined,
  ortRoot: string,
  fallbackFile: string,
): string {
  if (!rawUrl) return `${ortRoot}${fallbackFile}`;
  const rawStr = typeof rawUrl === 'string' ? rawUrl : rawUrl.href;
  if (rawStr.startsWith('blob:')) return rawStr;
  const filename = rawStr.split('/').pop()?.split('?')[0] || fallbackFile;
  return `${ortRoot}${filename}`;
}

function toTransferableMonoPcm(samples: Float32Array | Float32Array[]): Float32Array {
  const mono = Array.isArray(samples) ? (samples[0] ?? new Float32Array(0)) : samples;
  return mono.byteOffset === 0 && mono.byteLength === mono.buffer.byteLength ? mono : mono.slice();
}

function post(msg: TtsWorkerResponse, transfer?: Transferable[]): void {
  if (transfer && transfer.length > 0) {
    (self as unknown as DedicatedWorkerGlobalScope).postMessage(msg, transfer);
  } else {
    (self as unknown as DedicatedWorkerGlobalScope).postMessage(msg);
  }
}

function configureAssetOrigins(baseOrigin: string): { voicePath: string } {
  const origin = baseOrigin.replace(/\/+$/, '');
  const hfRoot = `${origin}/r2-models/hf/`;
  if (!assetsConfigured) {
    const ortRoot = `${origin}/r2-models/ort/`;
    transformersEnv.allowLocalModels = false;
    transformersEnv.useBrowserCache = true;
    transformersEnv.remoteHost = hfRoot;
    transformersEnv.remotePathTemplate = '{model}/resolve/{revision}/';

    const curPaths = kokoroEnv.wasmPaths;
    if (curPaths && typeof curPaths === 'object') {
      const mjs = rewriteOrtAssetUrl(curPaths.mjs, ortRoot, 'ort-wasm-simd-threaded.asyncify.mjs');
      const wasm = rewriteOrtAssetUrl(
        curPaths.wasm,
        ortRoot,
        'ort-wasm-simd-threaded.asyncify.wasm',
      );
      kokoroEnv.wasmPaths = { ...curPaths, mjs, wasm };
    } else {
      kokoroEnv.wasmPaths = {
        mjs: `${ortRoot}ort-wasm-simd-threaded.asyncify.mjs`,
        wasm: `${ortRoot}ort-wasm-simd-threaded.asyncify.wasm`,
      };
    }
    assetsConfigured = true;
  }
  return {
    voicePath: `${hfRoot}${KOKORO_MODEL_ID}/resolve/main/voices`,
  };
}

async function detectWebGpuAvailable(): Promise<boolean> {
  try {
    const nav = self.navigator as unknown as NavigatorWithGpu;
    if (!nav?.gpu || typeof nav.gpu.requestAdapter !== 'function') return false;
    const adapter = await nav.gpu.requestAdapter();
    return Boolean(adapter);
  } catch {
    return false;
  }
}

async function ensureKokoroReady(baseOrigin: string): Promise<KokoroTTS> {
  if (ttsInstance && ttsDevice) {
    return ttsInstance;
  }
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const { voicePath } = configureAssetOrigins(baseOrigin);
    const canWebGpu = await detectWebGpuAvailable();
    // WebGPU 走 fp16（音质最佳）；WASM 降级走 q8（model_quantized.onnx），避免重复触发 fp16 失败且显著降内存提速
    const attempts: ReadonlyArray<{ device: TtsRuntimeDevice; dtype: 'fp16' | 'q8' }> = canWebGpu
      ? [
          { device: 'webgpu', dtype: 'fp16' },
          { device: 'wasm', dtype: 'q8' },
        ]
      : [{ device: 'wasm', dtype: 'q8' }];

    let lastError: unknown = null;
    for (const attempt of attempts) {
      try {
        const estimatedBytes =
          attempt.dtype === 'q8' ? ESTIMATED_Q8_ONNX_BYTES : ESTIMATED_FP16_ONNX_BYTES;
        const onProgress = createKokoroProgressAggregator(
          (snap) => {
            post({ type: 'progress', percent: snap.percent, label: snap.label });
          },
          undefined,
          estimatedBytes,
        );
        post({
          type: 'progress',
          percent: 0,
          label: attempt.device === 'webgpu' ? '准备语音引擎…' : '准备兼容语音引擎…',
        });
        const model = await KokoroTTS.from_pretrained(KOKORO_MODEL_ID, {
          dtype: attempt.dtype,
          device: attempt.device,
          voicePath,
          progress_callback: (ev) => onProgress(ev as KokoroProgressEventInfo),
        });
        ttsInstance = model;
        ttsDevice = attempt.device;
        post({ type: 'ready', device: attempt.device });
        return model;
      } catch (err) {
        lastError = err;
      }
    }

    initPromise = null;
    throw lastError instanceof Error ? lastError : new Error('Kokoro 语音模型初始化失败');
  })();

  return initPromise;
}

self.addEventListener('message', (ev: MessageEvent<TtsWorkerRequest>) => {
  const msg = ev.data;
  if (!msg) return;

  if (msg.type === 'cancel') {
    if (msg.requestId === undefined || msg.requestId === activeRequestId) {
      activeRequestId += 1;
    }
    return;
  }

  if (msg.type === 'init') {
    void ensureKokoroReady(msg.baseOrigin).catch((err) => {
      post({
        type: 'error',
        message: err instanceof Error ? err.message : '语音模型初始化失败',
      });
    });
    return;
  }

  if (msg.type === 'synthesize') {
    const myRequestId = msg.requestId;
    activeRequestId = myRequestId;

    void (async () => {
      try {
        const tts = await ensureKokoroReady(msg.baseOrigin);
        if (activeRequestId !== myRequestId) return;

        const speed = msg.speed ?? 1.03;
        for (const clause of msg.clauses) {
          if (activeRequestId !== myRequestId) return;
          const text = clause.trim();
          if (!text) continue;
          const rawAudio = await tts.generate(text, {
            voice: msg.voice,
            speed,
          });
          if (activeRequestId !== myRequestId) return;

          const pcm = toTransferableMonoPcm(rawAudio.audio);
          post(
            {
              type: 'chunk',
              requestId: myRequestId,
              pcm,
              sampleRate: rawAudio.sampling_rate || 24000,
            },
            [pcm.buffer],
          );
        }

        if (activeRequestId === myRequestId) {
          post({ type: 'done', requestId: myRequestId });
        }
      } catch (err) {
        if (activeRequestId === myRequestId) {
          post({
            type: 'error',
            requestId: myRequestId,
            message: err instanceof Error ? err.message : '语音合成失败',
          });
        }
      }
    })();
  }
});
