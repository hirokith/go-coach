import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { expect, it, vi } from 'vitest';
import type { DiagnosticEvent } from '../shared/diagnostics';
import type { WorkerEnv } from '../worker/gameCoachDO';
import worker from '../worker/index';

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }));

it('stores only small same-origin reports, deduplicates and prunes old reports', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync('worker/db/migrations/0003_client_diagnostics.sql', 'utf8'));
  sqlite.exec("INSERT INTO client_diagnostics VALUES ('expired', 0, '{}')");
  const limit = vi.fn(async () => ({ success: true }));
  const env = {
    DB: {
      prepare: (sql: string) => ({
        bind: (...params: string[]) => ({ run: () => sqlite.prepare(sql).run(...params) }),
      }),
    },
    DIAGNOSTIC_LIMIT: { limit },
  } as unknown as WorkerEnv;
  const event: DiagnosticEvent = {
    id: crypto.randomUUID(),
    kind: 'interrupted',
    at: Date.now(),
    build: 'test1234',
    phase: 'bot_move',
    view: 'play',
    move: 42,
    ageSec: 600,
    repeats: 1,
    mode: 'standalone',
    device: 'ipad',
    uaMajor: 27,
    uaMinor: 2,
    backend: 'webgpu',
    tensors: 741,
    tensorMiB: 202,
    gpuMiB: 260,
    gpuPeakMiB: 347,
    fault: 'none',
    line: 0,
    column: 0,
    navigation: 'reload',
  };
  const send = async (body: unknown, origin = 'https://sai.tensio.cc') => {
    const request = new Request('https://sai.tensio.cc/api/diagnostics', {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
    return (await worker.fetch(request, env, {} as ExecutionContext)).status;
  };
  expect(await send(event, 'https://other.example')).toBe(403);
  expect(await send('x'.repeat(1025))).toBe(413);
  expect(await send('{')).toBe(400);
  for (const bad of [
    { url: '/g/private' },
    { move: -1 },
    { kind: 'sgf' },
    { phase: 'private' },
    { at: 1 },
    { build: '?secret' },
  ]) {
    expect(await send({ ...event, ...bad })).toBe(400);
  }
  expect(await send(event)).toBe(204);
  expect(await send(event)).toBe(204);
  expect(sqlite.prepare('SELECT event FROM client_diagnostics').all()).toEqual([
    { event: JSON.stringify(event) },
  ]);

  // Accept new slow_drill event with optional durationMs / computeMs fields
  const slowEvent: DiagnosticEvent = {
    ...event,
    id: crypto.randomUUID(),
    kind: 'slow_drill',
    phase: 'analyze_four_way',
    durationMs: 2400,
    computeMs: 88,
  };
  expect(await send(slowEvent)).toBe(204);
  expect(await send({ ...slowEvent, id: crypto.randomUUID(), durationMs: -1 })).toBe(400);
  expect(await send({ ...slowEvent, id: crypto.randomUUID(), computeMs: 1.5 })).toBe(400);
  expect(await send({ ...slowEvent, id: crypto.randomUUID(), sgf: '(;GM[1])' })).toBe(400);

  limit.mockResolvedValue({ success: false });
  expect(await send(event)).toBe(429);
  sqlite.close();
});
