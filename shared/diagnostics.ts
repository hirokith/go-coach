// Closed schema shared by the browser outbox and Worker. Never accept arbitrary
// strings such as exception messages, URLs, SGF, account IDs or console output.
const categories = {
  kind: [
    'interrupted',
    'update',
    'worker',
    'message',
    'engine',
    'gpu_lost',
    'js',
    'promise',
    'react',
    'slow_drill',
  ],
  phase: [
    'boot',
    'init',
    'checking_cache',
    'downloading',
    'decompressing',
    'compiling_gpu',
    'ready',
    'upload_model',
    'analyze',
    'analyze_four_way',
    'bot_move',
    'scan_game_crux',
    'idle',
  ],
  view: ['home', 'play', 'review', 'games', 'drills', 'stats'],
  backend: ['unknown', 'cpu', 'wasm', 'webgpu', 'webgl'],
  fault: [
    'none',
    'TypeError',
    'RangeError',
    'ReferenceError',
    'SyntaxError',
    'QuotaExceededError',
    'AbortError',
    'NetworkError',
    'memory',
    'gpu',
    'other',
  ],
  mode: ['tab', 'standalone'],
  device: ['ipad', 'iphone', 'android', 'other'],
  navigation: ['navigate', 'reload', 'back_forward', 'other'],
} as const;
const limits = {
  at: Number.MAX_SAFE_INTEGER,
  ageSec: 604800,
  move: 10000,
  tensors: 1000000,
  tensorMiB: 65536,
  gpuMiB: 65536,
  gpuPeakMiB: 65536,
  line: 10000000,
  column: 10000000,
  repeats: 99,
  uaMajor: 999,
  uaMinor: 999,
};
const optionalLimits = {
  durationMs: 600000,
  computeMs: 600000,
} as const;
const allowedKeys = new Set<string>([
  'id',
  'build',
  ...Object.keys(categories),
  ...Object.keys(limits),
  ...Object.keys(optionalLimits),
]);
export type DiagnosticEvent = {
  [K in keyof typeof categories]: (typeof categories)[K][number];
} & Record<keyof typeof limits, number> &
  Partial<Record<keyof typeof optionalLimits, number>> & { id: string; build: string };

export function isDiagnostic(value: unknown): value is DiagnosticEvent {
  if (!value || typeof value !== 'object') return false;
  const data = value as Record<string, unknown>;
  const keys = Object.keys(data);
  if (
    !keys.every((k) => allowedKeys.has(k)) ||
    typeof data.id !== 'string' ||
    !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(data.id) ||
    typeof data.build !== 'string' ||
    !/^[A-Za-z0-9_-]{1,16}$/.test(data.build)
  )
    return false;
  return (
    Object.entries(categories).every(([k, list]) =>
      (list as readonly unknown[]).includes(data[k]),
    ) &&
    Object.entries(limits).every(([k, max]) => {
      const n = data[k];
      return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= max;
    }) &&
    Object.entries(optionalLimits).every(([k, max]) => {
      if (!(k in data)) return true;
      const n = data[k];
      return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= max;
    })
  );
}
