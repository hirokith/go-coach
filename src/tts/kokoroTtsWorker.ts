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

interface ProgressEventInfo {
  status?: string;
  file?: string;
  loaded?: number;
  total?: number;
  progress?: number;
}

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

function createProgressAggregator() {
  const files = new Map<string, { loaded: number; total: number }>();
  let lastEmitAt = 0;
  let lastPct = -1;

  return (info: ProgressEventInfo) => {
    const file = info.file ?? 'model';
    if (info.status === 'progress' || info.status === 'download') {
      const total = typeof info.total === 'number' && info.total > 0 ? info.total : 0;
      const loaded = typeof info.loaded === 'number' ? info.loaded : 0;
      if (total > 0) {
        files.set(file, { loaded, total });
      }
    } else if (info.status === 'done' && files.has(file)) {
      const prev = files.get(file)!;
      files.set(file, { loaded: prev.total, total: prev.total });
    }

    let sumLoaded = 0;
    let sumTotal = 0;
    for (const item of files.values()) {
      sumLoaded += item.loaded;
      sumTotal += item.total;
    }

    const percent =
      sumTotal > 0
        ? Math.min(99, Math.round((sumLoaded / sumTotal) * 100))
        : typeof info.progress === 'number'
          ? Math.min(99, Math.round(info.progress))
          : 0;

    const now = performance.now();
    if (percent > lastPct && (now - lastEmitAt >= 120 || percent >= 99)) {
      lastEmitAt = now;
      lastPct = percent;
      post({
        type: 'progress',
        percent,
        label: percent > 0 ? `加载语音 ${percent}%` : '准备语音引擎…',
      });
    }
  };
}

async function ensureKokoroReady(baseOrigin: string): Promise<KokoroTTS> {
  if (ttsInstance && ttsDevice) {
    return ttsInstance;
  }
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const { voicePath } = configureAssetOrigins(baseOrigin);
    const onProgress = createProgressAggregator();
    const canWebGpu = await detectWebGpuAvailable();
    const attempts: TtsRuntimeDevice[] = canWebGpu ? ['webgpu', 'wasm'] : ['wasm'];

    let lastError: unknown = null;
    for (const device of attempts) {
      try {
        post({
          type: 'progress',
          percent: 0,
          label: device === 'webgpu' ? '准备语音引擎…' : '准备兼容语音引擎…',
        });
        const model = await KokoroTTS.from_pretrained(KOKORO_MODEL_ID, {
          dtype: 'fp16',
          device,
          voicePath,
          progress_callback: (ev) => onProgress(ev as ProgressEventInfo),
        });
        ttsInstance = model;
        ttsDevice = device;
        post({ type: 'ready', device });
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
