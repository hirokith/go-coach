// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { isDiagnostic } from '../shared/diagnostics';

const active = 'go-coach:diagnostics:active';
const queue = 'go-coach:diagnostics:pending';
const sent: string[] = [];

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  sessionStorage.clear();
  localStorage.clear();
  sent.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url, opts) => {
      sent.push(opts.body);
      return { status: 204 };
    }),
  );
  // Avoid leaking listeners from previous launches into the next test.
  vi.spyOn(window, 'addEventListener').mockImplementation(() => {});
  vi.spyOn(document, 'addEventListener').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('marks active games, records peak TFJS allocation and filters raw errors', async () => {
  const d = await import('../src/platform/diagnostics');
  d.startDiagnostics();
  d.checkpoint({ view: 'play', move: 44, phase: 'bot_move', backend: 'webgl', gpuMiB: 322 });
  d.checkpoint({ gpuMiB: 245 });
  const previous = JSON.parse(sessionStorage.getItem(active)!);
  expect(isDiagnostic(previous)).toBe(true);
  expect(previous).toMatchObject({ gpuPeakMiB: 322, move: 44, phase: 'bot_move' });
  d.reportDiagnostic('engine', 'GPU device lost: private text');
  d.reportDiagnostic('engine', 'GPU device lost: private text');
  d.reportDiagnostic('promise', new RangeError('out of memory: private text'));
  await vi.advanceTimersByTimeAsync(5);
  expect(sent.map((s) => JSON.parse(s).fault)).toEqual(['gpu', 'memory']);
  expect(sent.join('')).not.toContain('private');
  expect(localStorage.getItem(queue)).toBeNull();
  d.notePwaUpdate();
  expect(sessionStorage.getItem(active)).toBeNull();
  expect(JSON.parse(sent.at(-1)!)).toMatchObject({ kind: 'update', move: 44 });
});

it('ignores stale checkpoints and injected fields and clears reports on opt out', async () => {
  const d = await import('../src/platform/diagnostics');
  d.startDiagnostics();
  const old = JSON.parse(sessionStorage.getItem(active)!);
  sessionStorage.setItem(active, JSON.stringify({ ...old, at: Date.now() - 310000 }));
  localStorage.setItem(queue, JSON.stringify([{ ...old, email: 'private' }]));
  vi.resetModules();
  const next = await import('../src/platform/diagnostics');
  next.startDiagnostics();
  expect(sent).toEqual([]);
  next.setDiagnosticsEnabled(false);
  expect(sessionStorage.getItem(active)).toBeNull();
  expect(localStorage.getItem(queue)).toBeNull();
  next.reportDiagnostic('worker');
  expect(sent).toEqual([]);
  next.setDiagnosticsEnabled(true);
  next.checkpoint({ view: 'home', phase: 'idle' });
  expect(sessionStorage.getItem(active)).toBeNull();
  next.checkpoint({ view: 'review' });
  expect(sessionStorage.getItem(active)).not.toBeNull();
});

it('increments consecutive restarts only during a short foreground window', async () => {
  let d = await import('../src/platform/diagnostics');
  d.startDiagnostics();
  d.checkpoint({ phase: 'compiling_gpu' });
  for (let i = 1; i <= 2; i++) {
    vi.resetModules();
    d = await import('../src/platform/diagnostics');
    d.startDiagnostics();
    await vi.advanceTimersByTimeAsync(10);
    expect(JSON.parse(sent.at(-1)!)).toMatchObject({ kind: 'interrupted', repeats: i });
  }
});

it('reports slow_drill events with total/compute durations under opt-out and dedup controls', async () => {
  const d = await import('../src/platform/diagnostics');
  d.startDiagnostics();
  d.checkpoint({ view: 'review', move: 15, backend: 'webgpu' });
  d.reportSlowDrill(d.SLOW_DRILL_THRESHOLD_MS - 1, 50);
  await vi.advanceTimersByTimeAsync(5);
  expect(sent).toEqual([]);

  d.reportSlowDrill(2450, 95);
  d.reportSlowDrill(3100, 120);
  await vi.advanceTimersByTimeAsync(5);
  expect(sent).toHaveLength(1);
  const parsed = JSON.parse(sent[0]!);
  expect(isDiagnostic(parsed)).toBe(true);
  expect(parsed).toMatchObject({
    kind: 'slow_drill',
    phase: 'analyze_four_way',
    durationMs: 2450,
    computeMs: 95,
    fault: 'none',
  });
  expect(sent[0]).not.toMatch(/sgf|coord|email|user/i);

  d.setDiagnosticsEnabled(false);
  vi.resetModules();
  const next = await import('../src/platform/diagnostics');
  next.startDiagnostics();
  next.reportSlowDrill(5000, 200);
  await vi.advanceTimersByTimeAsync(5);
  expect(sent).toHaveLength(1);
});
