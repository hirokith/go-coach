import { readFileSync } from 'node:fs';
import path from 'node:path';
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

import worker, { GameCoachDO } from '../worker/index';
import { validateAndSanitizeAvatar } from '../worker/auth/avatar';
import { verifyTurnstileToken } from '../worker/auth/turnstile';
import { parseCookieHeader, SESSION_COOKIE_NAME } from '../worker/auth/session';
import type { WorkerEnv } from '../worker/gameCoachDO';

const MIGRATION_SQL = readFileSync(
  path.resolve(process.cwd(), 'worker/db/migrations/0001_account_and_credits.sql'),
  'utf-8',
);

function createMemoryD1(opts: { failNextAvatarUpdate?: boolean } = {}) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  sqlite.exec(MIGRATION_SQL);

  const state = { failNextAvatarUpdate: Boolean(opts.failNextAvatarUpdate) };

  const makeStmt = (sql: string, bound: unknown[] = []) => {
    const checkFail = () => {
      if (state.failNextAvatarUpdate && /UPDATE users SET avatar_key = \?/i.test(sql)) {
        state.failNextAvatarUpdate = false;
        throw new Error('D1 write failed');
      }
    };
    return {
      bind: (...params: unknown[]) => makeStmt(sql, params),
      first: async <T = unknown>() => {
        const row = sqlite
          .prepare(sql)
          .get(...(bound as Array<string | number | bigint | Uint8Array | null>));
        return (row ?? null) as T | null;
      },
      run: async () => {
        checkFail();
        const res = sqlite
          .prepare(sql)
          .run(...(bound as Array<string | number | bigint | Uint8Array | null>));
        return {
          success: true,
          meta: { changes: Number(res.changes ?? 0) },
        };
      },
      all: async <T = unknown>() => {
        const results = sqlite
          .prepare(sql)
          .all(...(bound as Array<string | number | bigint | Uint8Array | null>));
        return { results: results as T[] };
      },
    };
  };

  return {
    sqlite,
    state,
    db: {
      prepare: (sql: string) => makeStmt(sql),
    } as unknown as D1Database,
  };
}

function createFakeR2() {
  const store = new Map<string, Uint8Array>();
  return {
    store,
    put: vi.fn(async (key: string, value: Uint8Array | ArrayBuffer | string) => {
      const bytes =
        value instanceof Uint8Array
          ? value.slice()
          : value instanceof ArrayBuffer
            ? new Uint8Array(value).slice()
            : new TextEncoder().encode(value);
      store.set(key, bytes);
    }),
    get: vi.fn(async (key: string) => {
      const bytes = store.get(key);
      if (!bytes) return null;
      return {
        size: bytes.byteLength,
        body: new ReadableStream({
          start(c) {
            c.enqueue(bytes.slice());
            c.close();
          },
        }),
      };
    }),
    delete: vi.fn(async (key: string) => {
      store.delete(key);
    }),
  };
}

function makeCtx() {
  const tasks: Promise<unknown>[] = [];
  return {
    waitUntil: (p: Promise<unknown>) => tasks.push(p.catch(() => {})),
    passThroughOnException: () => {},
    flush: () => Promise.all(tasks),
  };
}

function buildPngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.byteLength);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.byteLength, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  return out;
}

function buildTestPng(width = 64, height = 64, extraChunks: Uint8Array[] = []): Uint8Array {
  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width, false);
  view.setUint32(4, height, false);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const parts = [sig, buildPngChunk('IHDR', ihdr), ...extraChunks, buildPngChunk('IEND', new Uint8Array())];
  let len = 0;
  for (const p of parts) len += p.byteLength;
  const out = new Uint8Array(len);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}

function buildTestJpeg(width = 64, height = 64, withExif = true): Uint8Array {
  const parts: number[] = [0xff, 0xd8]; // SOI
  if (withExif) {
    const payload = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00, 0x41, 0x42];
    parts.push(0xff, 0xe1, 0x00, payload.length + 2, ...payload);
  }
  // SOF0 (length = 11: 2 len + 1 prec + 2 height + 2 width + 1 nf + 3 comp)
  parts.push(
    0xff,
    0xc0,
    0x00,
    0x0b,
    0x08,
    (height >>> 8) & 0xff,
    height & 0xff,
    (width >>> 8) & 0xff,
    width & 0xff,
    0x01,
    0x01,
    0x11,
    0x00,
  );
  // SOS + minimal bytes + EOI
  parts.push(0xff, 0xda, 0x00, 0x04, 0x00, 0x00, 0xff, 0xd9);
  return new Uint8Array(parts);
}

function buildTestWebp(width = 64, height = 64, opts: { animated?: boolean; withExif?: boolean } = {}): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const vp8x = new Uint8Array(18);
  vp8x.set(enc.encode('VP8X'), 0);
  new DataView(vp8x.buffer).setUint32(4, 10, true);
  vp8x[8] = (opts.animated ? 0x02 : 0) | (opts.withExif ? 0x08 : 0);
  const wm = width - 1;
  const hm = height - 1;
  vp8x[12] = wm & 0xff;
  vp8x[13] = (wm >>> 8) & 0xff;
  vp8x[14] = (wm >>> 16) & 0xff;
  vp8x[15] = hm & 0xff;
  vp8x[16] = (hm >>> 8) & 0xff;
  vp8x[17] = (hm >>> 16) & 0xff;
  chunks.push(vp8x);

  if (opts.withExif) {
    const exif = new Uint8Array(16);
    exif.set(enc.encode('EXIF'), 0);
    new DataView(exif.buffer).setUint32(4, 8, true);
    exif.set(enc.encode('SECRETEX'), 8);
    chunks.push(exif);
  }

  let bodyLen = 0;
  for (const c of chunks) bodyLen += c.byteLength;
  const out = new Uint8Array(12 + bodyLen);
  out.set(enc.encode('RIFF'), 0);
  new DataView(out.buffer).setUint32(4, 4 + bodyLen, true);
  out.set(enc.encode('WEBP'), 8);
  let at = 12;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

function makeBaseEnv(overrides: Partial<WorkerEnv> = {}) {
  const d1 = createMemoryD1();
  const r2 = createFakeR2();
  const doCalls: Array<{ name: string; req: Request }> = [];
  const env: WorkerEnv = {
    ASSETS: { fetch: vi.fn(async () => new Response('ok')) } as unknown as Fetcher,
    GAME_COACH_DO: {
      idFromName: vi.fn((name: string) => name),
      get: vi.fn((name: unknown) => ({
        fetch: vi.fn(async (req: Request) => {
          doCalls.push({ name: String(name), req });
          return Response.json({
            doName: String(name),
            userId: req.headers.get('X-Go-Coach-User-Id'),
            canUseAi: req.headers.get('X-Go-Coach-Can-Use-Ai'),
            isUnlimited: req.headers.get('X-Go-Coach-Is-Unlimited'),
            displayName: req.headers.get('X-Go-Coach-Display-Name'),
          });
        }),
      })),
    } as unknown as DurableObjectNamespace<GameCoachDO>,
    MODEL_BUCKET: r2 as unknown as R2Bucket,
    DB: d1.db,
    OTP_PEPPER: 'test-pepper-secret-value',
    ALLOW_DEV_OTP_RESPONSE: 'true',
    ...overrides,
  };
  return { d1, r2, doCalls, env };
}

function extractSessionCookie(res: Response): string {
  const setCookie = res.headers.get('Set-Cookie');
  const token = parseCookieHeader(setCookie, SESSION_COOKIE_NAME);
  if (!token) throw new Error('Missing session cookie');
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`;
}

async function loginWithDevOtp(env: WorkerEnv, email: string): Promise<{ cookie: string; userId: string; isNewUser: boolean }> {
  const ctx = makeCtx();
  const sendRes = await worker.fetch(
    new Request('http://127.0.0.1:8787/api/auth/email/send-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    }),
    env,
    ctx as unknown as ExecutionContext,
  );
  expect(sendRes.status).toBe(200);
  const sendData = (await sendRes.json()) as { devOtp: string };
  expect(sendData.devOtp).toMatch(/^\d{6}$/);

  const verifyRes = await worker.fetch(
    new Request('http://127.0.0.1:8787/api/auth/email/verify-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, code: sendData.devOtp }),
    }),
    env,
    ctx as unknown as ExecutionContext,
  );
  expect(verifyRes.status).toBe(200);
  const verifyData = (await verifyRes.json()) as { isNewUser: boolean; user: { id: string } };
  return {
    cookie: extractSessionCookie(verifyRes),
    userId: verifyData.user.id,
    isNewUser: verifyData.isNewUser,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Phase 1 Account & Email OTP API', () => {
  it('handles unconfigured D1 cleanly on /api/auth/me and returns 503 on mutations', async () => {
    const { env } = makeBaseEnv({ DB: undefined });
    const ctx = makeCtx();
    const meRes = await worker.fetch(
      new Request('https://sai.tensio.cc/api/auth/me'),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect(meRes.status).toBe(200);
    expect(await meRes.json()).toMatchObject({ authenticated: false, authEnabled: false, user: null });

    const sendRes = await worker.fetch(
      new Request('https://sai.tensio.cc/api/auth/email/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'a@qq.com' }),
      }),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect(sendRes.status).toBe(503);
  });

  it('registers on first OTP verify, logs back into same user, prevents duplicate users, and revokes on logout', async () => {
    const { env, d1 } = makeBaseEnv();
    const ctx = makeCtx();

    const first = await loginWithDevOtp(env, 'kid@qq.com');
    expect(first.isNewUser).toBe(true);

    // /api/auth/me reflects default display name 小光 and ai_access=false
    const meRes = await worker.fetch(
      new Request('http://127.0.0.1:8787/api/auth/me', { headers: { Cookie: first.cookie } }),
      env,
      ctx as unknown as ExecutionContext,
    );
    const me = (await meRes.json()) as {
      authenticated: boolean;
      user: { effectiveDisplayName: string; canUseCloudAi: boolean; avatarUrl: string | null };
    };
    expect(me.authenticated).toBe(true);
    expect(me.user.effectiveDisplayName).toBe('小光');
    expect(me.user.canUseCloudAi).toBe(false);
    expect(me.user.avatarUrl).toBeNull();

    // Wait past cooldown by aging DB rows
    d1.sqlite.prepare('UPDATE otp_challenges SET last_sent_at = last_sent_at - 65000').run();
    const second = await loginWithDevOtp(env, 'KID@qq.com');
    expect(second.isNewUser).toBe(false);
    expect(second.userId).toBe(first.userId);

    const userCount = d1.sqlite.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number };
    expect(userCount.cnt).toBe(1);

    // Logout clears session
    const logoutRes = await worker.fetch(
      new Request('http://127.0.0.1:8787/api/auth/logout', {
        method: 'POST',
        headers: { Cookie: second.cookie },
      }),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.headers.get('Set-Cookie')).toContain('Max-Age=0');

    const meAfter = await worker.fetch(
      new Request('http://127.0.0.1:8787/api/auth/me', { headers: { Cookie: second.cookie } }),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect((await meAfter.json()) as { authenticated: boolean }).toMatchObject({ authenticated: false });
  });

  it('reuses OTP on resend without extending expiry or resetting attempts, enforces cooldown & lockout, and rejects cross-site mutations', async () => {
    const { env, d1 } = makeBaseEnv();
    const ctx = makeCtx();

    const csrfRes = await worker.fetch(
      new Request('https://sai.tensio.cc/api/auth/email/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'cross-site', Origin: 'https://evil.test' },
        body: JSON.stringify({ email: 'u@163.com' }),
      }),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect(csrfRes.status).toBe(403);

    const send1 = await worker.fetch(
      new Request('http://127.0.0.1:8787/api/auth/email/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'u@163.com' }),
      }),
      env,
      ctx as unknown as ExecutionContext,
    );
    const data1 = (await send1.json()) as { devOtp: string };
    const challengeBefore = d1.sqlite
      .prepare('SELECT id, expires_at FROM otp_challenges LIMIT 1')
      .get() as { id: string; expires_at: number };

    // Immediate resend blocked by 60s cooldown
    const tooSoon = await worker.fetch(
      new Request('http://127.0.0.1:8787/api/auth/email/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'u@163.com' }),
      }),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect(tooSoon.status).toBe(429);

    // 2 wrong attempts -> resend keeps same OTP, expiry, and attempt count
    for (let i = 0; i < 2; i++) {
      const bad = await worker.fetch(
        new Request('http://127.0.0.1:8787/api/auth/email/verify-otp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'u@163.com', code: '000000' === data1.devOtp ? '111111' : '000000' }),
        }),
        env,
        ctx as unknown as ExecutionContext,
      );
      expect(bad.status).toBe(400);
    }

    d1.sqlite.prepare('UPDATE otp_challenges SET last_sent_at = last_sent_at - 65000').run();
    const send2 = await worker.fetch(
      new Request('http://127.0.0.1:8787/api/auth/email/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'u@163.com' }),
      }),
      env,
      ctx as unknown as ExecutionContext,
    );
    const data2 = (await send2.json()) as { devOtp: string };
    expect(data2.devOtp).toBe(data1.devOtp);

    const challengeAfter = d1.sqlite
      .prepare('SELECT attempts, expires_at FROM otp_challenges WHERE id = ?')
      .get(challengeBefore.id) as { attempts: number; expires_at: number };
    expect(challengeAfter.attempts).toBe(2);
    expect(challengeAfter.expires_at).toBe(challengeBefore.expires_at);

    // 3 more wrong attempts lock the challenge
    for (let i = 0; i < 3; i++) {
      const bad = await worker.fetch(
        new Request('http://127.0.0.1:8787/api/auth/email/verify-otp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'u@163.com', code: '000000' === data1.devOtp ? '111111' : '000000' }),
        }),
        env,
        ctx as unknown as ExecutionContext,
      );
      expect(bad.status).toBe(i === 2 ? 429 : 400);
    }
  });

  it('prevents concurrent double-consume of the same OTP and handles Resend->Brevo failover rules', async () => {
    const called: Array<{ url: string; idemp?: string | null }> = [];
    let mode: 'quota' | 'uncertain' | 'bounce' | 'ok' = 'quota';

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const headers = new Headers(init?.headers);
        called.push({ url, idemp: headers.get('Idempotency-Key') });
        if (url.includes('resend.com')) {
          if (mode === 'quota') {
            return Response.json(
              { name: 'daily_quota_exceeded', message: 'Daily quota reached' },
              { status: 429 },
            );
          }
          if (mode === 'uncertain') {
            return new Response('server boom', { status: 502 });
          }
          if (mode === 'bounce') {
            return Response.json(
              { name: 'validation_error', message: 'Recipient is suppressed' },
              { status: 422 },
            );
          }
          return Response.json({ id: 're_1' }, { status: 200 });
        }
        if (url.includes('brevo.com')) {
          return Response.json({ messageId: 'br_1' }, { status: 201 });
        }
        if (url.includes('turnstile')) {
          return Response.json({ success: true }, { status: 200 });
        }
        return new Response('not found', { status: 404 });
      }),
    );

    const { env, d1 } = makeBaseEnv({
      RESEND_API_KEY: 're_key',
      BREVO_API_KEY: 'br_key',
      TURNSTILE_SECRET_KEY: 'ts_secret',
    });
    const ctx = makeCtx();

    // 1. Quota exhausted -> immediately fails over to Brevo
    const r1 = await worker.fetch(
      new Request('https://sai.tensio.cc/api/auth/email/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'q@gmail.com', turnstileToken: 'ok-tok' }),
      }),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect(r1.status).toBe(200);
    expect(await r1.json()).toMatchObject({ provider: 'brevo' });

    // Next request while quota cooldown active goes directly to Brevo
    called.length = 0;
    const r2 = await worker.fetch(
      new Request('https://sai.tensio.cc/api/auth/email/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'q2@outlook.com', turnstileToken: 'ok-tok' }),
      }),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect(r2.status).toBe(200);
    expect(called.some((c) => c.url.includes('resend.com'))).toBe(false);
    expect(called.some((c) => c.url.includes('brevo.com'))).toBe(true);

    // 2. After cooldown expires, Resend 5xx retries ONCE with same Idempotency-Key and does NOT send Brevo
    d1.sqlite.prepare('UPDATE email_provider_state SET quota_exhausted_until = 0').run();
    called.length = 0;
    mode = 'uncertain';
    const r3 = await worker.fetch(
      new Request('https://sai.tensio.cc/api/auth/email/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'unc@126.com', turnstileToken: 'ok-tok' }),
      }),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect(r3.status).toBe(502);
    const resendCalls = called.filter((c) => c.url.includes('resend.com'));
    expect(resendCalls).toHaveLength(2);
    expect(resendCalls[0]?.idemp).toBeTruthy();
    expect(resendCalls[0]?.idemp).toBe(resendCalls[1]?.idemp);
    expect(called.some((c) => c.url.includes('brevo.com'))).toBe(false);

    // 3. Permanent bounce writes email_suppressions and blocks subsequent sends on BOTH providers
    called.length = 0;
    mode = 'bounce';
    const r4 = await worker.fetch(
      new Request('https://sai.tensio.cc/api/auth/email/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'bad@icloud.com', turnstileToken: 'ok-tok' }),
      }),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect(r4.status).toBe(400);
    expect(called.some((c) => c.url.includes('brevo.com'))).toBe(false);

    called.length = 0;
    mode = 'ok';
    const r5 = await worker.fetch(
      new Request('https://sai.tensio.cc/api/auth/email/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'bad@icloud.com', turnstileToken: 'ok-tok' }),
      }),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect(r5.status).toBe(400);
    expect(called.some((c) => c.url.includes('resend.com') || c.url.includes('brevo.com'))).toBe(false);
  });

  it('isolates /api/session/:gameId DO instances by user_id, strips spoofed headers, and blocks cloud AI for non-allowlisted accounts', async () => {
    const { env, doCalls } = makeBaseEnv({ ADMIN_EMAILS: 'vip@qq.com' });
    const ctx = makeCtx();

    const userA = await loginWithDevOtp(env, 'a@qq.com');
    const userB = await loginWithDevOtp(env, 'vip@qq.com');

    const resA = await worker.fetch(
      new Request('http://127.0.0.1:8787/api/session/same_game/state', {
        headers: {
          Cookie: userA.cookie,
          'X-Go-Coach-Can-Use-Ai': '1',
          'X-Go-Coach-User-Id': 'spoofed',
        },
      }),
      env,
      ctx as unknown as ExecutionContext,
    );
    const dataA = (await resA.json()) as {
      doName: string;
      userId: string;
      canUseAi: string;
      isUnlimited: string;
    };
    expect(dataA.doName).toBe(`u:${userA.userId}:g:same_game`);
    expect(dataA.userId).toBe(userA.userId);
    expect(dataA.canUseAi).toBe('1');
    expect(dataA.isUnlimited).toBe('0');

    const resB = await worker.fetch(
      new Request('http://127.0.0.1:8787/api/session/same_game/state', {
        headers: { Cookie: userB.cookie },
      }),
      env,
      ctx as unknown as ExecutionContext,
    );
    const dataB = (await resB.json()) as {
      doName: string;
      userId: string;
      canUseAi: string;
      isUnlimited: string;
    };
    expect(dataB.doName).toBe(`u:${userB.userId}:g:same_game`);
    expect(dataB.doName).not.toBe(dataA.doName);
    expect(dataB.canUseAi).toBe('1');
    expect(dataB.isUnlimited).toBe('1');
    expect(doCalls).toHaveLength(2);

    // GameCoachDO refuses to call cloud LLM when X-Go-Coach-Can-Use-Ai is '0'
    const fetchSpy = vi.fn(async () => new Response('should not be called', { status: 500 }));
    vi.stubGlobal('fetch', fetchSpy);
    const sqlite = new DatabaseSync(':memory:');
    const sockets: Array<{ send: ReturnType<typeof vi.fn> }> = [];
    const tasks: Promise<unknown>[] = [];
    const doCtx = {
      storage: {
        sql: {
          exec(sql: string, ...params: unknown[]) {
            const trimmed = sql.trim();
            if (trimmed.startsWith('SELECT') || trimmed.startsWith('PRAGMA')) {
              return {
                toArray: () =>
                  sqlite.prepare(sql).all(...(params as Array<string | number | null>)),
              };
            }
            if (params.length > 0) {
              sqlite.prepare(sql).run(...(params as Array<string | number | null>));
            } else {
              sqlite.exec(sql);
            }
            return { toArray: () => [] };
          },
        },
      },
      acceptWebSocket: vi.fn(),
      getWebSockets: () => sockets,
      waitUntil: (p: Promise<unknown>) => tasks.push(p.catch(() => {})),
    };
    const instance = new GameCoachDO(doCtx as unknown as DurableObjectState, {
      ...env,
      OPENAI_API_KEY: 'sk-should-not-fire',
    });
    const stateRes = await instance.fetch(
      new Request('http://local/state', {
        headers: {
          'X-Go-Coach-User-Id': userA.userId,
          'X-Go-Coach-Can-Use-Ai': '0',
          'X-Go-Coach-Display-Name': encodeURIComponent('阿明'),
        },
      }),
    );
    expect(await stateRes.json()).toMatchObject({ llmConfigured: false, aiAccessDenied: true });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('supports profile nickname update/reset, avatar sanitize/upload/replace/rollback/delete, and strips metadata', async () => {
    const pngWithText = buildTestPng(64, 64, [
      buildPngChunk('tEXt', new TextEncoder().encode('Comment\0secret-meta')),
    ]);
    const pngClean = validateAndSanitizeAvatar(pngWithText);
    expect(pngClean.ok).toBe(true);
    if (pngClean.ok) {
      expect(new TextDecoder('ascii').decode(pngClean.value.bytes)).not.toContain('secret-meta');
    }

    const jpegClean = validateAndSanitizeAvatar(buildTestJpeg(64, 64, true));
    expect(jpegClean.ok).toBe(true);
    if (jpegClean.ok) {
      expect(new TextDecoder('ascii').decode(jpegClean.value.bytes)).not.toContain('Exif');
    }

    const webpClean = validateAndSanitizeAvatar(buildTestWebp(64, 64, { withExif: true }));
    expect(webpClean.ok).toBe(true);
    if (webpClean.ok) {
      expect(new TextDecoder('ascii').decode(webpClean.value.bytes)).not.toContain('SECRETEX');
    }

    expect(validateAndSanitizeAvatar(buildTestWebp(64, 64, { animated: true })).ok).toBe(false);
    expect(validateAndSanitizeAvatar(new TextEncoder().encode('<svg></svg>')).ok).toBe(false);
    expect(validateAndSanitizeAvatar(buildTestPng(16, 16)).ok).toBe(false);

    const { env, d1, r2 } = makeBaseEnv();
    const ctx = makeCtx();
    const { cookie } = await loginWithDevOtp(env, 'profile@qq.com');

    // Update nickname
    const patchOk = await worker.fetch(
      new Request('http://127.0.0.1:8787/api/me/profile', {
        method: 'PATCH',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: '  弈林少年  ' }),
      }),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect(patchOk.status).toBe(200);
    expect(await patchOk.json()).toMatchObject({
      user: { displayName: '弈林少年', effectiveDisplayName: '弈林少年' },
    });

    // Reject too-long nickname
    const patchBad = await worker.fetch(
      new Request('http://127.0.0.1:8787/api/me/profile', {
        method: 'PATCH',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: '字'.repeat(21) }),
      }),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect(patchBad.status).toBe(400);

    // Reset nickname to default 小光
    const patchReset = await worker.fetch(
      new Request('http://127.0.0.1:8787/api/me/profile', {
        method: 'PATCH',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: '' }),
      }),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect(await patchReset.json()).toMatchObject({
      user: { displayName: '', effectiveDisplayName: '小光' },
    });

    // Upload first avatar
    const form1 = new FormData();
    form1.append('avatar', new File([pngWithText as BlobPart], 'a.png', { type: 'image/png' }));
    const up1 = await worker.fetch(
      new Request('http://127.0.0.1:8787/api/me/avatar', {
        method: 'PUT',
        headers: { Cookie: cookie },
        body: form1,
      }),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect(up1.status).toBe(200);
    expect(r2.store.size).toBe(1);
    const firstKey = Array.from(r2.store.keys())[0]!;

    // GET avatar returns nosniff & CSP
    const getAv = await worker.fetch(
      new Request('http://127.0.0.1:8787/api/me/avatar', { headers: { Cookie: cookie } }),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect(getAv.status).toBe(200);
    expect(getAv.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(getAv.headers.get('Content-Security-Policy')).toBe("default-src 'none'");

    // Failed DB update rolls back new R2 object and preserves original avatar
    d1.state.failNextAvatarUpdate = true;
    const formFail = new FormData();
    formFail.append('avatar', new File([buildTestPng(64, 64) as BlobPart], 'b.png', { type: 'image/png' }));
    const upFail = await worker.fetch(
      new Request('http://127.0.0.1:8787/api/me/avatar', {
        method: 'PUT',
        headers: { Cookie: cookie },
        body: formFail,
      }),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect(upFail.status).toBe(500);
    expect(r2.store.has(firstKey)).toBe(true);
    expect(r2.store.size).toBe(1);

    // Replace succeeds and deletes old key
    const form2 = new FormData();
    form2.append('avatar', new File([buildTestPng(64, 64) as BlobPart], 'c.png', { type: 'image/png' }));
    const up2 = await worker.fetch(
      new Request('http://127.0.0.1:8787/api/me/avatar', {
        method: 'PUT',
        headers: { Cookie: cookie },
        body: form2,
      }),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect(up2.status).toBe(200);
    expect(r2.store.has(firstKey)).toBe(false);
    expect(r2.store.size).toBe(1);

    // Delete restores default avatar
    const delRes = await worker.fetch(
      new Request('http://127.0.0.1:8787/api/me/avatar', {
        method: 'DELETE',
        headers: { Cookie: cookie },
      }),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect(delRes.status).toBe(200);
    expect(await delRes.json()).toMatchObject({ user: { hasCustomAvatar: false, avatarUrl: null } });
    expect(r2.store.size).toBe(0);
  });

  it('covers Turnstile rejection/failure paths and Resend rate_limit failover to Brevo', async () => {
    expect(await verifyTurnstileToken({ secretKey: 's', token: '' })).toMatchObject({ ok: false });
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: false })));
    expect(
      await verifyTurnstileToken({ secretKey: 's', token: 'bad', remoteIp: '1.2.3.4' }),
    ).toMatchObject({ ok: false });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('down', { status: 500 })));
    expect(await verifyTurnstileToken({ secretKey: 's', token: 'tok' })).toMatchObject({ ok: false });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('resend.com')) {
          return Response.json(
            { name: 'rate_limit_exceeded', message: 'Too many requests' },
            { status: 429 },
          );
        }
        if (url.includes('brevo.com')) {
          return Response.json({ messageId: 'br_rate' }, { status: 201 });
        }
        return new Response('ok', { status: 200 });
      }),
    );

    const { env } = makeBaseEnv({
      RESEND_API_KEY: 're_k',
      BREVO_API_KEY: 'br_k',
    });
    const ctx = makeCtx();
    const res = await worker.fetch(
      new Request('https://sai.tensio.cc/api/auth/email/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'rl@qq.com' }),
      }),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ provider: 'brevo' });
  });
});
