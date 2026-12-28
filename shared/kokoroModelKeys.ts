/**
 * Kokoro-82M v1.1 中文模型同源白名单映射与精选音色清单
 *
 * 严格限定仅允许通过 `/r2-models/hf/...` 代理回源与 R2 缓存本应用所需的
 * `onnx-community/Kokoro-82M-v1.1-zh-ONNX` 配置文件、ONNX 权重与中文音色包。
 */

export const KOKORO_MODEL_ID = 'onnx-community/Kokoro-82M-v1.1-zh-ONNX' as const;
export const ORT_WEB_VERSION = '1.31.0-dev.20260914-8d85527a0' as const;

export const KOKORO_VOICE_IDS = ['zf_001', 'zf_018', 'zm_009', 'system'] as const;
export type KokoroVoiceId = (typeof KOKORO_VOICE_IDS)[number];

export interface KokoroVoiceOption {
  value: KokoroVoiceId;
  label: string;
  sublabel: string;
}

export const KOKORO_VOICE_OPTIONS: ReadonlyArray<KokoroVoiceOption> = [
  { value: 'zf_001', label: '温润女声', sublabel: '默认 · Kokoro' },
  { value: 'zf_018', label: '清雅女声', sublabel: '明亮 · Kokoro' },
  { value: 'zm_009', label: '儒雅男声', sublabel: '沉稳 · Kokoro' },
  { value: 'system', label: '系统轻量', sublabel: '免下载备用' },
];

const HF_PREFIX = `hf/${KOKORO_MODEL_ID}/resolve/main/`;

const ALLOWED_JSON_FILES = new Set([
  'config.json',
  'tokenizer.json',
  'tokenizer_config.json',
]);

const ALLOWED_ONNX_FILES = new Set([
  'onnx/model_fp16.onnx',
  'onnx/model_q4f16.onnx',
  'onnx/model_quantized.onnx',
]);

const ALLOWED_VOICE_FILES = new Set(
  KOKORO_VOICE_IDS.filter(
    (id): id is Exclude<KokoroVoiceId, 'system'> => id !== 'system',
  ).map((id) => `voices/${id}.bin`),
);

const ALLOWED_ORT_FILES = new Set([
  'ort-wasm-simd-threaded.mjs',
  'ort-wasm-simd-threaded.wasm',
  'ort-wasm-simd-threaded.asyncify.mjs',
  'ort-wasm-simd-threaded.asyncify.wasm',
  'ort-wasm-simd-threaded.jsep.mjs',
  'ort-wasm-simd-threaded.jsep.wasm',
  'ort-wasm-simd-threaded.jspi.mjs',
  'ort-wasm-simd-threaded.jspi.wasm',
]);

const ORT_PREFIX = 'ort/';

export interface AllowedKokoroHfTarget {
  upstreamPath: string;
  storeKey: string;
  contentType: string;
  allowBufferCacheWhenChunked?: boolean;
}

/**
 * 校验并解析 `/r2-models/` 之后的子键是否为合法的 Kokoro v1.1-zh 资源请求；
 * 拒绝任何路径穿越（`..`、反斜杠）或非白名单仓库/文件。
 */
export function resolveAllowedKokoroHfPath(r2SubKey: string): AllowedKokoroHfTarget | null {
  if (!r2SubKey.startsWith(HF_PREFIX)) return null;
  if (r2SubKey.includes('..') || r2SubKey.includes('\\') || r2SubKey.includes('\0')) {
    return null;
  }
  const rel = r2SubKey.slice(HF_PREFIX.length);
  if (!rel || rel.startsWith('/')) return null;

  let contentType: string | null = null;
  if (ALLOWED_JSON_FILES.has(rel)) {
    contentType = 'application/json; charset=utf-8';
  } else if (ALLOWED_ONNX_FILES.has(rel) || ALLOWED_VOICE_FILES.has(rel)) {
    contentType = 'application/octet-stream';
  }
  if (!contentType) return null;

  return {
    upstreamPath: `${KOKORO_MODEL_ID}/resolve/main/${rel}`,
    storeKey: `kokoro-v1.1-zh/${rel}`,
    contentType,
    allowBufferCacheWhenChunked: !rel.endsWith('.onnx'),
  };
}

/**
 * 校验并解析 `/r2-models/ort/<filename>` 是否为合法的 ONNX Runtime WASM/MJS 资源请求；
 * 拒绝任何路径穿越、子目录或非白名单文件。
 */
export function resolveAllowedOrtPath(r2SubKey: string): AllowedKokoroHfTarget | null {
  if (!r2SubKey.startsWith(ORT_PREFIX)) return null;
  if (r2SubKey.includes('..') || r2SubKey.includes('\\') || r2SubKey.includes('\0')) {
    return null;
  }
  const filename = r2SubKey.slice(ORT_PREFIX.length);
  if (!filename || filename.includes('/') || !ALLOWED_ORT_FILES.has(filename)) {
    return null;
  }

  return {
    upstreamPath: `npm/onnxruntime-web@${ORT_WEB_VERSION}/dist/${filename}`,
    storeKey: `ort-${ORT_WEB_VERSION}/${filename}`,
    contentType: filename.endsWith('.mjs')
      ? 'text/javascript; charset=utf-8'
      : 'application/wasm',
    allowBufferCacheWhenChunked: true,
  };
}
