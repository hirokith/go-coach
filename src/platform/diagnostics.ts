import { type DiagnosticEvent, isDiagnostic } from '../../shared/diagnostics';
import { isRunningStandalone } from '../pwa/pwaCore';
import {
  readStorageJson,
  readStorageString,
  removeStorageKey,
  writeStorageJson,
  writeStorageString,
} from './storage';

const ACTIVE = 'go-coach:diagnostics:active';
const QUEUE = 'go-coach:diagnostics:pending';
const OFF = 'go-coach:diagnostics:off';
const WINDOW_MS = 5 * 60 * 1000;
type EventKind = DiagnosticEvent['kind'];
type Snapshot = Pick<
  DiagnosticEvent,
  'backend' | 'phase' | 'view' | 'move' | 'tensors' | 'tensorMiB' | 'gpuMiB'
>;
let current: DiagnosticEvent | undefined;
let started = 0;
let paused = false;
let optedOut = false;
let sending = false;
const seen = new Set<string>();

export function diagnosticsEnabled() {
  return !optedOut && readStorageString(OFF) !== '1';
}

export function setDiagnosticsEnabled(enabled: boolean) {
  optedOut = !enabled;
  if (enabled) removeStorageKey(OFF);
  else {
    writeStorageString(OFF, '1');
    removeStorageKey(QUEUE);
    removeStorageKey(ACTIVE);
    saveMarker(null);
  }
  if (enabled) checkpoint({});
}

// Installed PWAs can lose sessionStorage with the WebContent process.
// Browser tabs use independent sessionStorage to avoid cross-tab reports.
function saveMarker(data: DiagnosticEvent | null) {
  try {
    const store = current?.mode === 'standalone' ? localStorage : sessionStorage;
    if (data) store.setItem(ACTIVE, JSON.stringify(data));
    else store.removeItem(ACTIVE);
  } catch {
    /* blocked or full storage must never interfere with play */
  }
}

function readQueue(): DiagnosticEvent[] {
  const pending = readStorageJson(QUEUE, Array.isArray, []);
  const valid = pending
    .filter((e): e is DiagnosticEvent => isDiagnostic(e) && Math.abs(Date.now() - e.at) < 86400000)
    .slice(-4);
  if (valid.length !== pending.length) {
    if (valid.length) writeStorageJson(QUEUE, valid);
    else removeStorageKey(QUEUE);
  }
  return valid;
}

async function flush() {
  if (sending || !diagnosticsEnabled()) return;
  sending = true;
  try {
    for (let i = 0; i < 4; i++) {
      const e = readQueue()[0];
      if (!e) return;
      if (!diagnosticsEnabled()) return;
      const result = await fetch('/api/diagnostics', {
        method: 'POST',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        redirect: 'error',
        keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(e),
        signal: AbortSignal.timeout(6000),
      });
      if (result.status !== 204 && result.status !== 400) break;
      const left = readQueue().filter((item) => item.id !== e.id);
      if (left.length) writeStorageJson(QUEUE, left);
      else removeStorageKey(QUEUE);
    }
  } catch {
    /* retry after reconnect or on the next launch */
  } finally {
    sending = false;
  }
}

function enqueue(event: DiagnosticEvent) {
  if (!isDiagnostic(event) || !diagnosticsEnabled()) return;
  writeStorageJson(QUEUE, [...readQueue().filter((e) => e.id !== event.id), event].slice(-4));
  void flush();
}

export function checkpoint(patch: Partial<Snapshot>) {
  if (!current) return;
  Object.assign(current, patch);
  current.gpuPeakMiB = Math.max(current.gpuPeakMiB, current.gpuMiB);
  if (paused || document.visibilityState === 'hidden' || !diagnosticsEnabled()) return;
  current.at = Date.now();
  current.ageSec = Math.max(0, Math.min(604800, Math.floor((current.at - started) / 1000)));
  if (current.at - started > WINDOW_MS) current.repeats = 0;
  if (current.phase === 'idle' && current.view !== 'play' && current.view !== 'review')
    saveMarker(null);
  else saveMarker(current);
}

function faultType(error: unknown): DiagnosticEvent['fault'] {
  if (!(error instanceof Error) && typeof error !== 'string') return error ? 'other' : 'none';
  const message = typeof error === 'string' ? error : error.message;
  if (/out of memory|allocation failed|memory limit/i.test(message)) return 'memory';
  if (/webgpu|webgl|device lost|gpu device/i.test(message)) return 'gpu';
  if (error instanceof Error) {
    switch (error.name) {
      case 'RangeError':
      case 'TypeError':
      case 'SyntaxError':
      case 'ReferenceError':
      case 'QuotaExceededError':
      case 'AbortError':
      case 'NetworkError':
        return error.name;
    }
  }
  return 'other';
}

export function reportDiagnostic(kind: EventKind, error?: unknown, line = 0, column = 0) {
  if (!current || !diagnosticsEnabled()) return;
  const key = kind + current.phase;
  if (seen.has(key) || seen.size >= 8) return;
  seen.add(key);
  checkpoint({});
  // Keep compiled coordinates without sending the stack, message or URL.
  if (!line && error instanceof Error && typeof error.stack === 'string') {
    const location = error.stack.match(/\/assets\/index-[\w-]+\.js:(\d+):(\d+)/);
    if (location) {
      line = Number(location[1]);
      column = Number(location[2]);
    }
  }
  enqueue({
    ...current,
    kind,
    id: crypto.randomUUID(),
    at: Date.now(),
    fault: faultType(error),
    line,
    column,
  });
}

export const SLOW_DRILL_THRESHOLD_MS = 1200;

export function reportSlowDrill(durationMs: number, computeMs: number) {
  const duration = Math.max(0, Math.min(600000, Math.round(durationMs)));
  const compute = Math.max(0, Math.min(duration, Math.round(computeMs)));
  if (duration < SLOW_DRILL_THRESHOLD_MS || !current || !diagnosticsEnabled()) return;
  const key = 'slow_drill:analyze_four_way';
  if (seen.has(key) || seen.size >= 8) return;
  seen.add(key);
  checkpoint({});
  enqueue({
    ...current,
    kind: 'slow_drill',
    phase: 'analyze_four_way',
    id: crypto.randomUUID(),
    at: Date.now(),
    fault: 'none',
    line: 0,
    column: 0,
    durationMs: duration,
    computeMs: compute,
  });
}

export function notePwaUpdate() {
  if (!current) return;
  reportDiagnostic('update');
  paused = true;
  saveMarker(null);
}

export function startDiagnostics() {
  if (current || !globalThis.crypto?.randomUUID) return;
  const mode = isRunningStandalone() ? 'standalone' : 'tab';
  const ua = navigator.userAgent;
  // iPadOS may freeze the OS version in the user agent. Treat this as a browser hint only.
  const version = ua.match(/(?:Version|EdgiOS|CriOS|Chrome)\/(\d+)\.(\d+)/);
  const device =
    /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
      ? 'ipad'
      : /iPhone/.test(ua)
        ? 'iphone'
        : /Android/.test(ua)
          ? 'android'
          : 'other';
  const nav = (
    performance.getEntriesByType?.('navigation')?.[0] as PerformanceNavigationTiming | undefined
  )?.type;
  const navigation =
    nav === 'navigate' || nav === 'back_forward' || nav === 'reload' ? nav : 'other';
  let old: unknown;
  try {
    const store = mode === 'standalone' ? localStorage : sessionStorage;
    old = JSON.parse(store.getItem(ACTIVE) || 'null');
    store.removeItem(ACTIVE);
  } catch {
    /* storage unavailable */
  }
  started = Date.now();
  let repeats = 0;
  if (
    isDiagnostic(old) &&
    old.kind === 'interrupted' &&
    old.mode === mode &&
    started >= old.at &&
    started - old.at <= WINDOW_MS &&
    navigation !== 'back_forward'
  ) {
    repeats = Math.min(99, old.repeats + 1);
    enqueue({ ...old, navigation, repeats });
  }
  current = {
    kind: 'interrupted',
    id: crypto.randomUUID(),
    at: started,
    ageSec: 0,
    view: 'home',
    move: 0,
    phase: 'boot',
    backend: 'unknown',
    tensors: 0,
    tensorMiB: 0,
    gpuMiB: 0,
    gpuPeakMiB: 0,
    fault: 'none',
    line: 0,
    column: 0,
    repeats,
    device,
    mode,
    navigation,
    uaMajor: Number(version?.[1] || 0),
    uaMinor: Number(version?.[2] || 0),
    build: import.meta.url.match(/\/index-([\w-]+)\.js/)?.[1] ?? 'dev',
  };
  checkpoint({});
  void flush();
  window.addEventListener('online', flush);
  window.addEventListener('error', (e) => reportDiagnostic('js', e.error, e.lineno, e.colno));
  window.addEventListener('unhandledrejection', (e) => reportDiagnostic('promise', e.reason));
  const hide = () => {
    paused = true;
    saveMarker(null);
  };
  const show = () => {
    paused = false;
    checkpoint({});
    void flush();
  };
  window.addEventListener('pagehide', hide);
  window.addEventListener('pageshow', show);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') hide();
    else show();
  });
  window.setInterval(() => {
    if (!paused) {
      checkpoint({});
      void flush();
    }
  }, 30000);
}
