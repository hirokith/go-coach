import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('cloudflare:workers', () => ({
  DurableObject: class {
    ctx: unknown;
    env: unknown;
    constructor(ctx: unknown, env: unknown) {
      this.ctx = ctx;
      this.env = env;
    }
  },
}));

import worker, { GameCoachDO, resolveUpstreamModelStoreKey } from '../worker/index';
import type { WorkerEnv } from '../worker/gameCoachDO';
import { buildLocalFallbackCoachReply } from '../worker/localCoachFallback';
import { streamOpenAiResponses } from '../worker/openaiResponses';
import { ORT_WEB_VERSION } from '../shared/kokoroModelKeys';
import type { MoveFactSheet } from '../shared/types';

function makeExecutionContext() {
  const tasks: Promise<unknown>[] = [];
  return {
    waitUntil(p: Promise<unknown>) {
      tasks.push(p.catch(() => {}));
    },
    passThroughOnException() {},
    flush: async () => {
      await Promise.all(tasks);
    },
  };
}

function makeFakeBucket(initial: Record<string, string | Uint8Array> = {}) {
  const store = new Map<string, Uint8Array>();
  for (const [k, v] of Object.entries(initial)) {
    store.set(k, typeof v === 'string' ? new TextEncoder().encode(v) : v);
  }
  return {
    store,
    get: vi.fn(async (key: string) => {
      const val = store.get(key);
      if (!val) return null;
      return {
        size: val.byteLength,
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(val.slice());
            controller.close();
          },
        }),
      };
    }),
    put: vi.fn(async (key: string, value: ReadableStream<Uint8Array> | Uint8Array | string) => {
      if (value instanceof Uint8Array) {
        store.set(key, value);
      } else if (typeof value === 'string') {
        store.set(key, new TextEncoder().encode(value));
      } else {
        const reader = value.getReader();
        const chunks: Uint8Array[] = [];
        let total = 0;
        for (;;) {
          const { done, value: chunk } = await reader.read();
          if (done) break;
          if (chunk) {
            chunks.push(chunk);
            total += chunk.byteLength;
          }
        }
        const merged = new Uint8Array(total);
        let at = 0;
        for (const c of chunks) {
          merged.set(c, at);
          at += c.byteLength;
        }
        store.set(key, merged);
      }
    }),
  };
}

function createDoHarness(extraEnv: Partial<WorkerEnv> = {}) {
  const db = new DatabaseSync(':memory:');
  const sockets: Array<{ send: ReturnType<typeof vi.fn> }> = [];
  const tasks: Promise<unknown>[] = [];
  const ctx = {
    storage: {
      sql: {
        exec(sql: string, ...params: unknown[]) {
          const trimmed = sql.trim();
          const returnsRows = trimmed.startsWith('SELECT') || trimmed.startsWith('PRAGMA');
          if (returnsRows) {
            const rows = db
              .prepare(sql)
              .all(...(params as Array<string | number | bigint | Uint8Array | null>));
            return { toArray: () => rows };
          }
          if (params.length > 0) {
            db.prepare(sql).run(...(params as Array<string | number | bigint | Uint8Array | null>));
          } else {
            db.exec(sql);
          }
          return { toArray: () => [] };
        },
      },
    },
    acceptWebSocket: vi.fn((ws: { send: ReturnType<typeof vi.fn> }) => sockets.push(ws)),
    getWebSockets: () => sockets,
    waitUntil: (p: Promise<unknown>) => {
      tasks.push(p.catch(() => {}));
    },
  };
  const env: WorkerEnv = {
    ASSETS: { fetch: vi.fn(async () => new Response('asset')) } as unknown as Fetcher,
    GAME_COACH_DO: {} as DurableObjectNamespace<GameCoachDO>,
    ...extraEnv,
  };
  const instance = new GameCoachDO(ctx as unknown as DurableObjectState, env);
  return {
    db,
    sockets,
    instance,
    flush: async () => {
      await Promise.all(tasks);
      await new Promise((r) => setTimeout(r, 0));
      await Promise.all(tasks);
    },
  };
}

function makeFactSheet(overrides: Partial<MoveFactSheet> = {}): MoveFactSheet {
  return {
    moveNum: 12,
    mover: 'black',
    phase: 'opening',
    playedCoord: 'D4',
    bestCoord: 'Q16',
    grade: 'mistake',
    gradeLabelZh: '问题手',
    ptLoss: 4.2,
    wrLossPct: 12,
    blackWinrateBefore: 0.5,
    blackWinrateAfter: 0.38,
    scoreLeadBefore: 0,
    scoreLeadAfter: -4.2,
    playedPv: ['D4', 'D6'],
    bestPv: ['Q16', 'Q14', 'R14'],
    tacticalNotesZh: ['方向偏缓'],
    bestMoveNotesZh: ['占据大场'],
    rootCauseZh: '忽略了右上角大场',
    refutation: {
      replyCoord: 'Q16',
      pv: ['Q16', 'Q14'],
      consequenceZh: '抢占大场',
      ptLoss: 4.2,
    },
    ...overrides,
  } as MoveFactSheet;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('worker/index.ts edge routing', () => {
  it('handles OPTIONS CORS preflight', async () => {
    const ctx = makeExecutionContext();
    const res = await worker.fetch(
      new Request('https://example.test/api/session/g1/state', {
        method: 'OPTIONS',
        headers: { Origin: 'https://app.example.test' },
      }),
      { ASSETS: undefined as unknown as Fetcher, GAME_COACH_DO: {} as DurableObjectNamespace<GameCoachDO> },
      ctx as unknown as ExecutionContext,
    );
    expect(res.status).toBe(204);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://app.example.test');
  });

  it('proxies /r2-fonts allowlist from R2, upstream, and rejects forbidden paths', async () => {
    const bucket = makeFakeBucket({ 'fonts/lxgw-1.7.0/lxgwwenkai-regular-subset-100.woff2': 'font-bytes' });
    const ctx = makeExecutionContext();
    const env = {
      ASSETS: undefined as unknown as Fetcher,
      GAME_COACH_DO: {} as DurableObjectNamespace<GameCoachDO>,
      MODEL_BUCKET: bucket as unknown as R2Bucket,
    };

    const bad = await worker.fetch(
      new Request('https://example.test/r2-fonts/not-in-allowlist.woff2'),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect(bad.status).toBe(403);

    const hit = await worker.fetch(
      new Request('https://example.test/r2-fonts/lxgw/lxgwwenkai-regular-subset-100.woff2'),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect(hit.status).toBe(200);
    expect(await hit.text()).toBe('font-bytes');

    // Cache miss -> upstream fetch
    const upstreamBytes = new Uint8Array([1, 2, 3, 4]);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(upstreamBytes, {
          status: 200,
          headers: { 'Content-Length': String(upstreamBytes.byteLength) },
        }),
      ),
    );
    const miss = await worker.fetch(
      new Request('https://example.test/r2-fonts/lxgw/lxgwwenkai-regular-subset-101.woff2'),
      { ...env, JSDELIVR_LOCAL_PROXY_PORT: '9001' },
      ctx as unknown as ExecutionContext,
    );
    expect(miss.status).toBe(200);
    expect(new Uint8Array(await miss.arrayBuffer())).toEqual(upstreamBytes);
    await ctx.flush();

    // Upstream 404
    vi.stubGlobal('fetch', vi.fn(async () => new Response('missing', { status: 404 })));
    const nf = await worker.fetch(
      new Request('https://example.test/r2-fonts/lxgw/lxgwwenkai-regular-subset-102.woff2'),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect(nf.status).toBe(404);
  });

  it('proxies /r2-models for KataGo allowlist, hf/, ort/, and rejects disallowed keys', async () => {
    const bucket = makeFakeBucket({
      'kata1-b18c384nbt.bin.gz': 'katago-fp32',
    });
    const ctx = makeExecutionContext();
    const env = {
      ASSETS: undefined as unknown as Fetcher,
      GAME_COACH_DO: {} as DurableObjectNamespace<GameCoachDO>,
      MODEL_BUCKET: bucket as unknown as R2Bucket,
    };

    expect(resolveUpstreamModelStoreKey('kata1-b18c384nbt.f16.bin.gz')).toBe(
      'kata1-b18c384nbt.bin.gz',
    );

    const invalid = await worker.fetch(
      new Request('https://example.test/r2-models/%E0%A4%A'),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect(invalid.status).toBe(400);

    const forbidden = await worker.fetch(
      new Request('https://example.test/r2-models/arbitrary-evil.bin.gz'),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect(forbidden.status).toBe(403);

    // Fallback from .f16.bin.gz to .bin.gz in R2
    const hit = await worker.fetch(
      new Request('https://example.test/r2-models/kata1-b18c384nbt.f16.bin.gz'),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect(hit.status).toBe(200);
    expect(await hit.text()).toBe('katago-fp32');

    // hf/ forbidden path
    const hfBad = await worker.fetch(
      new Request('https://example.test/r2-models/hf/not-allowed/model.onnx'),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect(hfBad.status).toBe(403);

    // ort/ forbidden path
    const ortBad = await worker.fetch(
      new Request('https://example.test/r2-models/ort/not-allowed.wasm'),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect(ortBad.status).toBe(403);

    // hf/ upstream miss -> 502 on 500
    vi.stubGlobal('fetch', vi.fn(async () => new Response('boom', { status: 500 })));
    const hfFail = await worker.fetch(
      new Request('https://example.test/r2-models/hf/onnx-community/Kokoro-82M-v1.1-zh-ONNX/resolve/main/config.json'),
      { ...env, HF_LOCAL_PROXY_PORT: '9002' },
      ctx as unknown as ExecutionContext,
    );
    expect(hfFail.status).toBe(502);

    // Upstream mirror for KataGo model when not in bucket
    const emptyBucket = makeFakeBucket();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response('mirror-gz', {
          status: 200,
          headers: { 'Content-Length': '9' },
        }),
      ),
    );
    const mirrorHit = await worker.fetch(
      new Request('https://example.test/r2-models/b18c384nbt-humanv0.f16.bin.gz'),
      { ...env, MODEL_BUCKET: emptyBucket as unknown as R2Bucket },
      ctx as unknown as ExecutionContext,
    );
    expect(mirrorHit.status).toBe(200);
    expect(await mirrorHit.text()).toBe('mirror-gz');
  });

  it('enforces passcode auth on /api/session/:id/* and serves isolated static assets', async () => {
    const doFetch = vi.fn(async () => Response.json({ ok: true }));
    const env: WorkerEnv = {
      FAMILY_PASSCODE: 'pass123',
      ASSETS: {
        fetch: vi.fn(async (req: Request) => new Response(`static:${new URL(req.url).pathname}`)),
      } as unknown as Fetcher,
      GAME_COACH_DO: {
        idFromName: vi.fn((id: string) => id),
        get: vi.fn(() => ({ fetch: doFetch })),
      } as unknown as DurableObjectNamespace<GameCoachDO>,
    };
    const ctx = makeExecutionContext();

    const unauth = await worker.fetch(
      new Request('https://example.test/api/session/g1/state', {
        headers: { Origin: 'https://app.example.test' },
      }),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect(unauth.status).toBe(401);
    expect(unauth.headers.get('Access-Control-Allow-Origin')).toBe('https://app.example.test');

    const authed = await worker.fetch(
      new Request('https://example.test/api/session/g1/state?passcode=pass123', {
        headers: { Origin: 'https://app.example.test' },
      }),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect(authed.status).toBe(200);
    expect(doFetch).toHaveBeenCalledTimes(1);

    const swRes = await worker.fetch(
      new Request('https://example.test/sw.js'),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect(swRes.headers.get('Cross-Origin-Opener-Policy')).toBe('same-origin');
    expect(swRes.headers.get('Cross-Origin-Embedder-Policy')).toBe('require-corp');
    expect(swRes.headers.get('Service-Worker-Allowed')).toBe('/');

    const manifestRes = await worker.fetch(
      new Request('https://example.test/manifest.json'),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect(manifestRes.headers.get('Content-Type')).toContain('manifest+json');

    const yikeRes = await worker.fetch(
      new Request('https://example.test/api/yike-sgf?url=bad'),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect(yikeRes.status).toBe(401);
  });
});

describe('GameCoachDO runtime flows', () => {
  it('syncs game, records outcome, runs local fallback ask_coach, and recovers stale messages', async () => {
    const { db, sockets, instance, flush } = createDoHarness();
    await instance.fetch(new Request('http://local/state'));

    // Insert stale streaming message (> 5 min old)
    db.prepare(
      `INSERT INTO ui_messages (id, game_id, node_id, move_num, role, content, status, demo_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('stale_1', 'g1', 'n1', 1, 'assistant', '', 'streaming', null, Date.now() - 10 * 60_000);

    const stateRes = await instance.fetch(new Request('http://local/state'));
    const state = (await stateRes.json()) as {
      messages: Array<{ id: string; status: string; content: string }>;
    };
    const stale = state.messages.find((m) => m.id === 'stale_1');
    expect(stale?.status).toBe('error');
    expect(stale?.content).toContain('超时');

    const ws = { send: vi.fn() } as unknown as WebSocket;
    sockets.push(ws as unknown as { send: ReturnType<typeof vi.fn> });

    await instance.webSocketMessage(
      ws,
      JSON.stringify({
        type: 'sync_game',
        gameId: 'g-sync',
        sgf: '(;GM[1]FF[4]SZ[19]KM[7.5]RU[Chinese];B[pd])',
        playerColor: 'black',
        opponentMode: 'human',
        currentKyu: 12,
        title: '测试对局',
      }),
    );

    const afterSync = (await (await instance.fetch(new Request('http://local/state'))).json()) as {
      gameId: string;
      opponentMode: string;
      profile: { currentKyu: number };
    };
    expect(afterSync.gameId).toBe('g-sync');
    expect(afterSync.opponentMode).toBe('human');
    expect(afterSync.profile.currentKyu).toBe(12);

    await instance.webSocketMessage(
      ws,
      JSON.stringify({
        type: 'record_game_result',
        outcome: 'win',
        margin: 3.5,
        mistakeTags: ['shape'],
      }),
    );
    expect(
      (ws.send as ReturnType<typeof vi.fn>).mock.calls.some((c) =>
        String(c[0]).includes('"type":"profile_updated"'),
      ),
    ).toBe(true);

    // Ask coach without API key -> local fallback
    await instance.webSocketMessage(
      ws,
      JSON.stringify({
        type: 'ask_coach',
        requestId: 'req-fb',
        mode: 'user_question',
        nodeId: 'n1',
        moveNum: 12,
        factSheet: makeFactSheet(),
      }),
    );
    await flush();

    const payloads = (ws.send as ReturnType<typeof vi.fn>).mock.calls.map((c) =>
      JSON.parse(String(c[0])),
    );
    expect(payloads.some((p) => p.type === 'message_done')).toBe(true);

    // Malformed JSON
    await instance.webSocketMessage(ws, '{bad json');
    expect(JSON.parse(String((ws.send as ReturnType<typeof vi.fn>).mock.lastCall?.[0]))).toMatchObject({
      type: 'message_error',
    });

    // 404 unknown path
    const notFound = await instance.fetch(new Request('http://local/unknown'));
    expect(notFound.status).toBe(404);
  });

  it('persists pending_tool without apiKey and resumes on tool_result with mocked OpenAI SSE', async () => {
    let callCount = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        callCount++;
        const sse =
          callCount === 1
            ? [
                'data: {"type":"response.output_item.done","response":{"id":"resp_1"},"item":{"type":"function_call","call_id":"call_1","name":"analyze_variation","arguments":"{\\"fromNodeId\\":\\"n1\\",\\"moves\\":[\\"Q16\\"]}"}}',
                'data: {"type":"response.completed","response":{"id":"resp_1","output":[]}}',
              ].join('\n\n') + '\n\n'
            : [
                'data: {"type":"response.output_text.delta","delta":"推演完成，"}',
                'data: {"type":"response.output_text.delta","delta":"黑棋更优。"}',
                'data: {"type":"response.completed","response":{"id":"resp_2","output":[]}}',
              ].join('\n\n') + '\n\n';
        return new Response(sse, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        });
      }),
    );

    const { db, sockets, instance, flush } = createDoHarness({
      OPENAI_API_KEY: 'sk-secret-do-not-persist',
    });
    const ws = { send: vi.fn() } as unknown as WebSocket;
    sockets.push(ws as unknown as { send: ReturnType<typeof vi.fn> });

    await instance.webSocketMessage(
      ws,
      JSON.stringify({
        type: 'ask_coach',
        requestId: 'req-tool',
        mode: 'user_question',
        nodeId: 'n1',
        moveNum: 12,
        question: '这里走 Q16 怎么样？',
        factSheet: makeFactSheet(),
      }),
    );
    await flush();

    // Pending tool persisted in SQLite without apiKey
    const row = db.prepare('SELECT call_id, state_json FROM pending_tool WHERE id = 1').get() as {
      call_id: string;
      state_json: string;
    };
    expect(row.call_id).toBe('call_1');
    expect(row.state_json).not.toContain('sk-secret-do-not-persist');
    expect(row.state_json).not.toContain('apiKey');

    // Resume with tool_result
    await instance.webSocketMessage(
      ws,
      JSON.stringify({
        type: 'tool_result',
        callId: 'call_1',
        output: { blackWinrate: 0.62, scoreLead: 3.1 },
      }),
    );
    await flush();

    const payloads = (ws.send as ReturnType<typeof vi.fn>).mock.calls.map((c) =>
      JSON.parse(String(c[0])),
    );
    const doneMsg = payloads.find((p) => p.type === 'message_done');
    expect(doneMsg?.content).toContain('推演完成，黑棋更优。');
    expect(db.prepare('SELECT call_id FROM pending_tool WHERE id = 1').get()).toBeUndefined();
  });

  it('persists Gemini pending_tool and resumes cleanly on tool_result, including demonstrate_on_board', async () => {
    let callCount = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        callCount++;
        const sse =
          callCount === 1
            ? [
                'data: {"candidates":[{"content":{"role":"model","parts":[{"functionCall":{"name":"demonstrate_on_board","args":{"fromNodeId":"n1","moves":["Q16"]}}},{"functionCall":{"name":"analyze_variation","args":{"fromNodeId":"n1","moves":["Q16"],"reason":"test"}}}]}}]}',
              ].join('\n\n') + '\n\n'
            : [
                'data: {"candidates":[{"content":{"role":"model","parts":[{"text":"Gemini 推演完毕。"}]}}]}',
              ].join('\n\n') + '\n\n';
        return new Response(sse, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        });
      }),
    );

    const { db, sockets, instance, flush } = createDoHarness({
      GEMINI_API_KEY: 'gm-secret-not-stored',
    });
    const ws = { send: vi.fn() } as unknown as WebSocket;
    sockets.push(ws as unknown as { send: ReturnType<typeof vi.fn> });

    await instance.webSocketMessage(
      ws,
      JSON.stringify({
        type: 'ask_coach',
        requestId: 'req-gm-tool',
        mode: 'user_question',
        nodeId: 'n1',
        moveNum: 12,
        question: 'Gemini 看看 Q16',
        factSheet: makeFactSheet(),
      }),
    );
    await flush();

    const row = db.prepare('SELECT call_id, state_json FROM pending_tool WHERE id = 1').get() as {
      call_id: string;
      state_json: string;
    };
    expect(row.state_json).not.toContain('gm-secret-not-stored');

    await instance.webSocketMessage(
      ws,
      JSON.stringify({
        type: 'tool_result',
        callId: row.call_id,
        output: { blackWinrate: 0.6 },
      }),
    );
    await flush();

    const payloads = (ws.send as ReturnType<typeof vi.fn>).mock.calls.map((c) =>
      JSON.parse(String(c[0])),
    );
    expect(payloads.some((p) => p.type === 'message_done' && String(p.content).includes('Gemini'))).toBe(
      true,
    );
  });

  it('covers /r2-models hf/ and ort/ R2 hits and upstream streaming', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response('upstream-stream', {
          status: 200,
          headers: { 'Content-Length': '15' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const bucket = makeFakeBucket({
      'kokoro-v1.1-zh/config.json': '{"ok":true}',
      [`ort-${ORT_WEB_VERSION}/ort-wasm-simd-threaded.asyncify.mjs`]: 'export default 1;',
    });
    const ctx = makeExecutionContext();
    const env = {
      ASSETS: undefined as unknown as Fetcher,
      GAME_COACH_DO: {} as DurableObjectNamespace<GameCoachDO>,
      MODEL_BUCKET: bucket as unknown as R2Bucket,
    };

    const hfHit = await worker.fetch(
      new Request('https://example.test/r2-models/hf/onnx-community/Kokoro-82M-v1.1-zh-ONNX/resolve/main/config.json'),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect(hfHit.status).toBe(200);

    const ortHit = await worker.fetch(
      new Request('https://example.test/r2-models/ort/ort-wasm-simd-threaded.asyncify.mjs'),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect(ortHit.status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();

    // Uncached allowed key streams from upstream and caches back to R2
    const ortMiss = await worker.fetch(
      new Request('https://example.test/r2-models/ort/ort-wasm-simd-threaded.mjs'),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect(ortMiss.status).toBe(200);
    expect(await ortMiss.text()).toBe('upstream-stream');
    await ctx.flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('falls back gracefully with diagnostic when upstream LLM returns HTTP 500', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('upstream error', { status: 500 })));
    const { sockets, instance, flush } = createDoHarness({
      OPENAI_API_KEY: 'sk-err-test',
    });
    const ws = { send: vi.fn() } as unknown as WebSocket;
    sockets.push(ws as unknown as { send: ReturnType<typeof vi.fn> });

    await instance.webSocketMessage(
      ws,
      JSON.stringify({
        type: 'ask_coach',
        requestId: 'req-llm-500',
        mode: 'user_question',
        nodeId: 'n1',
        moveNum: 12,
        question: '出错回退测试',
        factSheet: makeFactSheet(),
      }),
    );
    await flush();

    const payloads = (ws.send as ReturnType<typeof vi.fn>).mock.calls.map((c) =>
      JSON.parse(String(c[0])),
    );
    expect(payloads.some((p) => p.type === 'message_done' || p.type === 'message_error')).toBe(true);
  });
});

describe('worker/openaiResponses.ts & worker/localCoachFallback.ts', () => {
  it('parses text deltas, function calls, and surfaces HTTP/SSE errors', async () => {
    const sse = [
      'data: {"type":"response.output_text.delta","delta":"你好"}',
      'data: {"type":"response.output_item.done","response":{"id":"r1"},"item":{"type":"function_call","call_id":"c1","name":"demonstrate_on_board","arguments":"{\\"moves\\":[\\"D4\\"]}"}}',
      'data: {"type":"response.completed","response":{"id":"r1","output":[{"type":"function_call","call_id":"c2","name":"analyze_variation","arguments":"{}"}]}}',
      'data: [DONE]',
    ].join('\n\n');

    vi.stubGlobal('fetch', vi.fn(async () => new Response(sse, { status: 200 })));
    const deltas: string[] = [];
    const res = await streamOpenAiResponses({
      apiKey: 'k',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-test',
      effort: 'low',
      promptCacheKey: 'pck',
      previousResponseId: 'prev-1',
      input: [{ role: 'user', content: 'hi' }],
      onTextDelta: (d) => deltas.push(d),
    });
    expect(res.responseId).toBe('r1');
    expect(res.fullText).toBe('你好');
    expect(deltas).toEqual(['你好']);
    expect(res.functionCalls).toHaveLength(2);

    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response('data: {"type":"response.failed","response":{"error":{"message":"rate limit"}}}\n\n', {
          status: 200,
        }),
      ),
    );
    await expect(
      streamOpenAiResponses({
        apiKey: 'k',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-test',
        effort: 'none',
        promptCacheKey: 'pck',
        input: [{ role: 'user', content: 'hi' }],
        onTextDelta: () => {},
      }),
    ).rejects.toThrow('rate limit');

    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ error: { message: 'bad key' } }), { status: 401 }),
      ),
    );
    await expect(
      streamOpenAiResponses({
        apiKey: 'bad',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-test',
        effort: 'none',
        promptCacheKey: 'pck',
        input: [{ role: 'user', content: 'hi' }],
        onTextDelta: () => {},
      }),
    ).rejects.toThrow('bad key');
  });

  it('builds rich local fallback replies for selection, game_summary, best/good, and free text', () => {
    const selGood = buildLocalFallbackCoachReply({
      type: 'ask_coach',
      requestId: '1',
      mode: 'user_question',
      nodeId: 'n1',
      moveNum: 5,
      boardSelection: {
        kind: 'single_empty',
        summaryZh: 'D4',
        selectedCoords: ['D4'],
        chains: [],
        candidateMoveFact: makeFactSheet({ grade: 'best', gradeLabelZh: '最佳一手' }),
      },
    });
    expect(selGood.text).toContain('最佳一手');
    expect(selGood.demo?.highlights?.[0]?.tone).toBe('good');

    const selBad = buildLocalFallbackCoachReply({
      type: 'ask_coach',
      requestId: '2',
      mode: 'user_question',
      nodeId: 'n1',
      moveNum: 5,
      boardSelection: {
        kind: 'single_empty',
        summaryZh: 'D4',
        selectedCoords: ['D4'],
        chains: [],
        candidateMoveFact: makeFactSheet({ grade: 'blunder', gradeLabelZh: '大恶手' }),
      },
    });
    expect(selBad.text).toContain('推荐下在');

    const selArea = buildLocalFallbackCoachReply({
      type: 'ask_coach',
      requestId: '3',
      mode: 'user_question',
      nodeId: 'n1',
      moveNum: 5,
      boardSelection: {
        kind: 'region',
        summaryZh: '左下角',
        selectedCoords: ['D4', 'E4'],
        chains: [
          {
            repCoord: 'D4',
            color: 'black',
            stoneCount: 2,
            liberties: 1,
            inAtari: true,
          },
        ],
        localBestMoves: [{ coord: 'F4', winratePct: 55, scoreLead: 1, inSelection: true, pv: ['F4', 'G4'] }],
      },
    });
    expect(selArea.text).toContain('被打吃');
    expect(selArea.demo?.moves[0]).toBe('F4');

    const summary = buildLocalFallbackCoachReply({
      type: 'ask_coach',
      requestId: '4',
      mode: 'game_summary',
      nodeId: 'n99',
      moveNum: 99,
      keyMoments: [
        {
          nodeId: 'n12',
          moveNum: 12,
          playedCoord: 'D4',
          bestCoord: 'Q16',
          ptLoss: 4.2,
          isTurningPoint: true,
          factSheet: makeFactSheet(),
        },
      ],
      gameOverview: {
        headlineZh: '布局均衡',
        stages: [{ phase: 'opening', labelZh: '布局', rangeLabelZh: '1-30', narrativeZh: '稳健' }],
        blackMistakeStats: { inaccuracies: 1, mistakes: 1, blunders: 0 },
        whiteMistakeStats: { inaccuracies: 0, mistakes: 0, blunders: 0 },
        habitSummaryZh: '多看大场',
      } as never,
    });
    expect(summary.text).toContain('全局形势脉络');
    expect(summary.text).toContain('关键转折深度拆解');

    const emptySummary = buildLocalFallbackCoachReply({
      type: 'ask_coach',
      requestId: '5',
      mode: 'game_summary',
      nodeId: 'n1',
      moveNum: 1,
      keyMoments: [],
    });
    expect(emptySummary.text).toContain('非常稳健');

    const bestFact = buildLocalFallbackCoachReply({
      type: 'ask_coach',
      requestId: '6',
      mode: 'user_question',
      nodeId: 'n1',
      moveNum: 12,
      factSheet: makeFactSheet({ grade: 'best', gradeLabelZh: '最佳' }),
    });
    expect(bestFact.text).toContain('精准');

    const goodFact = buildLocalFallbackCoachReply({
      type: 'ask_coach',
      requestId: '7',
      mode: 'user_question',
      nodeId: 'n1',
      moveNum: 12,
      factSheet: makeFactSheet({ grade: 'good', gradeLabelZh: '稳健' }),
    });
    expect(goodFact.text).toContain('稳健');

    const freeText = buildLocalFallbackCoachReply({
      type: 'ask_coach',
      requestId: '8',
      mode: 'user_question',
      nodeId: 'n1',
      moveNum: 1,
      question: '你好',
    });
    expect(freeText.text).toContain('本地 KataGo');
  });
});
