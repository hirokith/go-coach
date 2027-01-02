import { readFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';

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

import {
  type AdminFeedbackDetailResponse,
  type AdminFeedbackListResponse,
  type FeedbackContext,
  MAX_FEEDBACK_IMAGE_BYTES,
  MAX_FEEDBACK_REQUEST_BYTES,
  type SubmitFeedbackResponse,
} from '../shared/feedback';
import { createSession, SESSION_COOKIE_NAME } from '../worker/auth/session';
import { validateAndSanitizeFeedbackImage } from '../worker/feedback/image';
import { FEEDBACK_SHORT_LIMIT } from '../worker/feedback/store';
import type { WorkerEnv } from '../worker/gameCoachDO';
import worker from '../worker/index';

const MIGRATION_0001 = readFileSync(
  path.resolve(process.cwd(), 'worker/db/migrations/0001_account_and_credits.sql'),
  'utf-8',
);
const MIGRATION_0002 = readFileSync(
  path.resolve(process.cwd(), 'worker/db/migrations/0002_credits_and_redemption.sql'),
  'utf-8',
);
const MIGRATION_0004 = readFileSync(
  path.resolve(process.cwd(), 'worker/db/migrations/0004_feedback_reports.sql'),
  'utf-8',
);

const STMT_SPEC = Symbol('stmtSpec');
interface MockStmtSpec {
  sql: string;
  bound: Array<string | number | bigint | Uint8Array | null>;
}

function createMemoryD1(opts?: { readDelayMs?: number }) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  sqlite.exec(MIGRATION_0001);
  sqlite.exec(MIGRATION_0002);
  sqlite.exec(MIGRATION_0004);
  const readDelayMs = opts?.readDelayMs ?? 0;

  const sleep = async () => {
    if (readDelayMs > 0) {
      await new Promise((r) => setTimeout(r, readDelayMs));
    }
  };

  const makeStmt = (sql: string, bound: unknown[] = []) => {
    const spec: MockStmtSpec = {
      sql,
      bound: bound as Array<string | number | bigint | Uint8Array | null>,
    };
    return {
      [STMT_SPEC]: spec,
      bind: (...params: unknown[]) => makeStmt(sql, params),
      first: async <T = unknown>() => {
        await sleep();
        const row = sqlite.prepare(sql).get(...spec.bound);
        return (row ?? null) as T | null;
      },
      run: async () => {
        await sleep();
        const res = sqlite.prepare(sql).run(...spec.bound);
        return { success: true, meta: { changes: Number(res.changes ?? 0) } };
      },
      all: async <T = unknown>() => {
        await sleep();
        const results = sqlite.prepare(sql).all(...spec.bound);
        return { results: results as T[] };
      },
    };
  };

  return {
    sqlite,
    db: {
      prepare: (sql: string) => makeStmt(sql),
      batch: async (stmts: Array<{ [STMT_SPEC]: MockStmtSpec }>) => {
        await sleep();
        sqlite.exec('BEGIN IMMEDIATE');
        try {
          const out = stmts.map((stmt) => {
            const { sql, bound } = stmt[STMT_SPEC];
            const res = sqlite.prepare(sql).run(...bound);
            return {
              success: true,
              meta: { changes: Number(res.changes ?? 0) },
              results: [],
            };
          });
          sqlite.exec('COMMIT');
          return out;
        } catch (err) {
          sqlite.exec('ROLLBACK');
          throw err;
        }
      },
    } as unknown as D1Database,
  };
}

function seedUser(
  sqlite: DatabaseSync,
  id: string,
  email: string,
  role: 'user' | 'vip_unlimited' | 'admin',
) {
  const now = Date.now();
  sqlite
    .prepare(
      `INSERT INTO users (id, primary_email, display_name, role, status, ai_access, created_at, updated_at)
       VALUES (?, ?, '', ?, 'active', 0, ?, ?)`,
    )
    .run(id, email, role, now, now);
}

function writeU32BE(buf: Uint8Array, offset: number, val: number) {
  buf[offset] = (val >>> 24) & 0xff;
  buf[offset + 1] = (val >>> 16) & 0xff;
  buf[offset + 2] = (val >>> 8) & 0xff;
  buf[offset + 3] = val & 0xff;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.byteLength);
  writeU32BE(out, 0, data.byteLength);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  // CRC left zeroed (validator does not verify CRC)
  return out;
}

function concat(parts: Uint8Array[]): Uint8Array {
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

function makePng(
  width = 128,
  height = 96,
  extraChunks: Uint8Array[] = [],
  idatPayload = new Uint8Array([0x78, 0x9c, 0x03, 0x00, 0x00, 0x00, 0x00, 0x01]),
): Uint8Array {
  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = new Uint8Array(13);
  writeU32BE(ihdr, 0, width);
  writeU32BE(ihdr, 4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return concat([
    sig,
    makePngChunk('IHDR', ihdr),
    ...extraChunks,
    makePngChunk('IDAT', idatPayload),
    makePngChunk('IEND', new Uint8Array(0)),
  ]);
}

function makeJpeg(width = 160, height = 120, includeExif = true): Uint8Array {
  const soi = new Uint8Array([0xff, 0xd8]);
  const app1 = includeExif
    ? new Uint8Array([0xff, 0xe1, 0x00, 0x0c, ...new TextEncoder().encode('Exif\0\0test')])
    : new Uint8Array(0);
  const sof0 = new Uint8Array([
    0xff, 0xc0, 0x00, 0x0b, 0x08,
    (height >>> 8) & 0xff, height & 0xff,
    (width >>> 8) & 0xff, width & 0xff,
    0x01, 0x01, 0x11, 0x00,
  ]);
  const sos = new Uint8Array([
    0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x12, 0x34, 0x56, 0xff, 0xd9,
  ]);
  return concat([soi, app1, sof0, sos]);
}

function makeWebp(width = 100, height = 80, opts?: { animated?: boolean; includeExif?: boolean }): Uint8Array {
  const vp8xData = new Uint8Array(10);
  vp8xData[0] = (opts?.animated ? 0x02 : 0x00) | (opts?.includeExif ? 0x08 : 0x00);
  const wMinus1 = width - 1;
  const hMinus1 = height - 1;
  vp8xData[4] = wMinus1 & 0xff;
  vp8xData[5] = (wMinus1 >>> 8) & 0xff;
  vp8xData[6] = (wMinus1 >>> 16) & 0xff;
  vp8xData[7] = hMinus1 & 0xff;
  vp8xData[8] = (hMinus1 >>> 8) & 0xff;
  vp8xData[9] = (hMinus1 >>> 16) & 0xff;

  const chunk = (fourcc: string, data: Uint8Array) => {
    const pad = data.byteLength & 1;
    const out = new Uint8Array(8 + data.byteLength + pad);
    for (let i = 0; i < 4; i++) out[i] = fourcc.charCodeAt(i);
    out[4] = data.byteLength & 0xff;
    out[5] = (data.byteLength >>> 8) & 0xff;
    out[6] = (data.byteLength >>> 16) & 0xff;
    out[7] = (data.byteLength >>> 24) & 0xff;
    out.set(data, 8);
    return out;
  };

  const parts = [chunk('VP8X', vp8xData)];
  if (opts?.includeExif) parts.push(chunk('EXIF', new TextEncoder().encode('GPS-SECRET')));
  if (opts?.animated) parts.push(chunk('ANIM', new Uint8Array(6)));
  parts.push(chunk('VP8L', new Uint8Array([0x2f, 0, 0, 0, 0])));
  const body = concat(parts);
  const header = new Uint8Array(12);
  header.set(new TextEncoder().encode('RIFF'), 0);
  const fileSize = body.byteLength + 4;
  header[4] = fileSize & 0xff;
  header[5] = (fileSize >>> 8) & 0xff;
  header[6] = (fileSize >>> 16) & 0xff;
  header[7] = (fileSize >>> 24) & 0xff;
  header.set(new TextEncoder().encode('WEBP'), 8);
  return concat([header, body]);
}

const VALID_CONTEXT: FeedbackContext = {
  view: 'play',
  submode: 'ai_match',
  move: 42,
  locale: 'zh-CN',
  theme: 'night',
  appMode: 'standalone',
  device: 'ipad',
  viewport: 'tablet',
  captureMode: 'auto',
  build: '0.1.0',
};

function makeMultipartRequest(args: {
  origin?: string | null;
  ip?: string;
  clientRequestId?: string;
  description?: string;
  context?: unknown;
  file?: { bytes: Uint8Array; type: string; name: string };
  extraField?: [string, string];
}) {
  const form = new FormData();
  form.append('clientRequestId', args.clientRequestId ?? crypto.randomUUID());
  if (args.description !== undefined) form.append('description', args.description);
  form.append('context', JSON.stringify(args.context ?? VALID_CONTEXT));
  if (args.file) {
    form.append(
      'screenshot',
      new File([args.file.bytes], args.file.name, { type: args.file.type }),
    );
  }
  if (args.extraField) {
    form.append(args.extraField[0], args.extraField[1]);
  }
  const headers = new Headers();
  if (args.origin !== null) headers.set('Origin', args.origin ?? 'https://sai.tensio.cc');
  headers.set('CF-Connecting-IP', args.ip ?? '203.0.113.10');
  return new Request('https://sai.tensio.cc/api/feedback', {
    method: 'POST',
    headers,
    body: form,
  });
}

describe('worker/feedback/image validation and metadata stripping', () => {
  it('accepts valid static PNG/JPEG/WebP and strips metadata chunks', () => {
    const pngWithText = makePng(128, 96, [
      makePngChunk('tEXt', new TextEncoder().encode('Comment\0PRIVATE-NOTE')),
    ]);
    const pngRes = validateAndSanitizeFeedbackImage(pngWithText, 'image/png');
    expect(pngRes.ok).toBe(true);
    if (pngRes.ok) {
      expect(pngRes.value.contentType).toBe('image/png');
      expect(new TextDecoder().decode(pngRes.value.bytes)).not.toContain('PRIVATE-NOTE');
    }

    const jpgRes = validateAndSanitizeFeedbackImage(makeJpeg(160, 120, true), 'image/jpeg');
    expect(jpgRes.ok).toBe(true);
    if (jpgRes.ok) {
      expect(new TextDecoder().decode(jpgRes.value.bytes)).not.toContain('Exif');
    }

    const webpRes = validateAndSanitizeFeedbackImage(
      makeWebp(100, 80, { includeExif: true }),
      'image/webp',
    );
    expect(webpRes.ok).toBe(true);
    if (webpRes.ok) {
      expect(new TextDecoder().decode(webpRes.value.bytes)).not.toContain('GPS-SECRET');
    }
  });

  it('rejects SVG, HTML, animated APNG/WebP, MIME mismatch, invalid dims, and oversized images', () => {
    expect(
      validateAndSanitizeFeedbackImage(new TextEncoder().encode('<svg></svg>'), 'image/png').ok,
    ).toBe(false);
    expect(
      validateAndSanitizeFeedbackImage(new TextEncoder().encode('<html></html>'), 'image/jpeg').ok,
    ).toBe(false);
    expect(
      validateAndSanitizeFeedbackImage(makePng(128, 96, [makePngChunk('acTL', new Uint8Array(8))]), 'image/png').ok,
    ).toBe(false);
    expect(
      validateAndSanitizeFeedbackImage(makeWebp(100, 80, { animated: true }), 'image/webp').ok,
    ).toBe(false);
    expect(validateAndSanitizeFeedbackImage(makePng(128, 96), 'image/jpeg').ok).toBe(false);
    expect(validateAndSanitizeFeedbackImage(makePng(16, 16), 'image/png').ok).toBe(false);
    expect(validateAndSanitizeFeedbackImage(makePng(3000, 100), 'image/png').ok).toBe(false);
    const oversized = validateAndSanitizeFeedbackImage(
      new Uint8Array(MAX_FEEDBACK_IMAGE_BYTES + 1),
      'image/png',
    );
    expect(oversized).toMatchObject({ ok: false, status: 413 });

    // Missing/empty image body & truncated headers must be rejected
    const pngSig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const ihdr = new Uint8Array(13);
    writeU32BE(ihdr, 0, 128);
    writeU32BE(ihdr, 4, 96);
    ihdr[8] = 8;
    ihdr[9] = 6;
    const pngNoIdat = concat([
      pngSig,
      makePngChunk('IHDR', ihdr),
      makePngChunk('IEND', new Uint8Array(0)),
    ]);
    expect(validateAndSanitizeFeedbackImage(pngNoIdat, 'image/png').ok).toBe(false);

    const pngEmptyIdat = makePng(128, 96, [], new Uint8Array(0));
    expect(validateAndSanitizeFeedbackImage(pngEmptyIdat, 'image/png').ok).toBe(false);

    const validJpg = makeJpeg(160, 120, false);
    const jpgMissingEoi = validJpg.subarray(0, validJpg.byteLength - 2);
    expect(validateAndSanitizeFeedbackImage(jpgMissingEoi, 'image/jpeg').ok).toBe(false);

    const jpgMissingSos = concat([
      new Uint8Array([0xff, 0xd8]),
      new Uint8Array([0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x60, 0x00, 0x80, 0x01, 0x01, 0x11, 0x00]),
      new Uint8Array([0xff, 0xd9]),
    ]);
    expect(validateAndSanitizeFeedbackImage(jpgMissingSos, 'image/jpeg').ok).toBe(false);

    const validWebp = makeWebp(100, 80);
    const webpTruncated = validWebp.subarray(0, validWebp.byteLength - 4);
    expect(validateAndSanitizeFeedbackImage(webpTruncated, 'image/webp').ok).toBe(false);

    const vp8xOnly = new Uint8Array(10);
    vp8xOnly[4] = 99;
    vp8xOnly[7] = 79;
    const webpNoBody = concat([
      new TextEncoder().encode('RIFF'),
      new Uint8Array([22, 0, 0, 0]),
      new TextEncoder().encode('WEBP'),
      new TextEncoder().encode('VP8X'),
      new Uint8Array([10, 0, 0, 0]),
      vp8xOnly,
    ]);
    expect(validateAndSanitizeFeedbackImage(webpNoBody, 'image/webp').ok).toBe(false);
  });
});

describe('/api/feedback & /api/admin/feedback end-to-end Worker + D1', () => {
  it('supports anonymous submission, deduplication, validation, rate limiting, and never writes MODEL_BUCKET', async () => {
    const { sqlite, db } = createMemoryD1();
    const bucketPut = vi.fn();
    const limitFn = vi.fn(async () => ({ success: true }));
    const env = {
      DB: db,
      MODEL_BUCKET: { put: bucketPut, get: vi.fn(), delete: vi.fn() },
      FEEDBACK_LIMIT: { limit: limitFn },
    } as unknown as WorkerEnv;
    const ctx = {} as ExecutionContext;

    // 1. Cross-origin and missing Origin rejected
    expect(
      (await worker.fetch(makeMultipartRequest({ origin: 'https://evil.example', description: 'hi' }), env, ctx)).status,
    ).toBe(403);
    expect(
      (await worker.fetch(makeMultipartRequest({ origin: null, description: 'hi' }), env, ctx)).status,
    ).toBe(403);

    // 2. Unsupported content-type rejected
    const badCt = new Request('https://sai.tensio.cc/api/feedback', {
      method: 'POST',
      headers: { Origin: 'https://sai.tensio.cc', 'Content-Type': 'text/plain' },
      body: 'hello',
    });
    expect((await worker.fetch(badCt, env, ctx)).status).toBe(415);

    // 3. Empty submission rejected
    expect(
      (await worker.fetch(makeMultipartRequest({ description: '   ' }), env, ctx)).status,
    ).toBe(400);

    // 4. Too long description & forbidden context fields rejected
    expect(
      (await worker.fetch(makeMultipartRequest({ description: 'a'.repeat(1001) }), env, ctx)).status,
    ).toBe(400);
    expect(
      (
        await worker.fetch(
          makeMultipartRequest({
            description: 'bad ctx',
            context: { ...VALID_CONTEXT, sgf: '(;GM[1])' },
          }),
          env,
          ctx,
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await worker.fetch(
          makeMultipartRequest({
            description: 'extra field',
            extraField: ['email', 'secret@example.com'],
          }),
          env,
          ctx,
        )
      ).status,
    ).toBe(400);

    // 5. Payload over 640 KiB rejected with 413
    const hugeReq = new Request('https://sai.tensio.cc/api/feedback', {
      method: 'POST',
      headers: { Origin: 'https://sai.tensio.cc', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientRequestId: crypto.randomUUID(),
        description: 'x'.repeat(MAX_FEEDBACK_REQUEST_BYTES + 100),
        context: VALID_CONTEXT,
      }),
    });
    expect((await worker.fetch(hugeReq, env, ctx)).status).toBe(413);

    // 6. Fake image rejected
    expect(
      (
        await worker.fetch(
          makeMultipartRequest({
            description: 'bad img',
            file: {
              bytes: new TextEncoder().encode('<svg onload=alert(1)/>'),
              type: 'image/png',
              name: 'x.png',
            },
          }),
          env,
          ctx,
        )
      ).status,
    ).toBe(400);

    // 7. Image-only anonymous submission + idempotent retry (same clientRequestId)
    const reqId = crypto.randomUUID();
    const pngBytes = makePng(128, 96, [
      makePngChunk('tEXt', new TextEncoder().encode('Software\0SENSITIVE')),
    ]);
    const res1 = await worker.fetch(
      makeMultipartRequest({
        clientRequestId: reqId,
        description: '',
        file: { bytes: pngBytes, type: 'image/png', name: 'board.png' },
      }),
      env,
      ctx,
    );
    expect(res1.status).toBe(201);
    expect(res1.headers.get('Cache-Control')).toBe('private, no-store');
    const body1 = (await res1.json()) as SubmitFeedbackResponse;
    expect(body1.ok).toBe(true);
    expect(body1.reportCode).toMatch(/^FB-\d{6}-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/);

    // Duplicate retry returns 200 deduplicated with same id & code
    const resDup = await worker.fetch(
      makeMultipartRequest({
        clientRequestId: reqId,
        description: '',
        file: { bytes: pngBytes, type: 'image/png', name: 'board.png' },
      }),
      env,
      ctx,
    );
    expect(resDup.status).toBe(200);
    const bodyDup = (await resDup.json()) as SubmitFeedbackResponse;
    expect(bodyDup.deduplicated).toBe(true);
    expect(bodyDup.id).toBe(body1.id);
    expect(bodyDup.reportCode).toBe(body1.reportCode);
    expect(sqlite.prepare('SELECT COUNT(*) AS c FROM feedback_reports').get()).toEqual({ c: 1 });
    expect(bucketPut).not.toHaveBeenCalled();

    // 8. Text-only JSON submissions up to D1 short-window limit (5 total for same IP)
    for (let i = 1; i < FEEDBACK_SHORT_LIMIT; i++) {
      const okRes = await worker.fetch(
        new Request('https://sai.tensio.cc/api/feedback', {
          method: 'POST',
          headers: {
            Origin: 'https://sai.tensio.cc',
            'Content-Type': 'application/json',
            'CF-Connecting-IP': '203.0.113.10',
          },
          body: JSON.stringify({
            clientRequestId: crypto.randomUUID(),
            description: `report #${i}`,
            context: { ...VALID_CONTEXT, captureMode: 'none' },
          }),
        }),
        env,
        ctx,
      );
      expect(okRes.status).toBe(201);
    }

    // 6th submission from same IP blocked by D1 sliding-window limiter
    const d1LimitedRes = await worker.fetch(
      makeMultipartRequest({ description: 'too frequent', ip: '203.0.113.10' }),
      env,
      ctx,
    );
    expect(d1LimitedRes.status).toBe(429);
    expect(Number(d1LimitedRes.headers.get('Retry-After'))).toBeGreaterThan(0);

    // Edge rate limiter returns 429 + Retry-After
    limitFn.mockResolvedValueOnce({ success: false });
    const edgeLimitedRes = await worker.fetch(
      makeMultipartRequest({ description: 'edge limit', ip: '198.51.100.2' }),
      env,
      ctx,
    );
    expect(edgeLimitedRes.status).toBe(429);
    expect(edgeLimitedRes.headers.get('Retry-After')).toBe('60');

    sqlite.close();
  });

  it('enforces admin-only RBAC, private no-store headers, pagination, filtering, screenshot read & cleanup, and status updates', async () => {
    const { sqlite, db } = createMemoryD1();
    seedUser(sqlite, 'u_user', 'user@example.com', 'user');
    seedUser(sqlite, 'u_vip', 'vip@example.com', 'vip_unlimited');
    seedUser(sqlite, 'u_admin', 'admin@example.com', 'admin');

    const env = { DB: db } as unknown as WorkerEnv;
    const ctx = {} as ExecutionContext;
    const reqFor = (p: string) => new Request(`https://sai.tensio.cc${p}`);

    const userSess = await createSession(db, 'u_user', reqFor('/'));
    const vipSess = await createSession(db, 'u_vip', reqFor('/'));
    const adminSess = await createSession(db, 'u_admin', reqFor('/'));

    const userCookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(userSess.token)}`;
    const vipCookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(vipSess.token)}`;
    const adminCookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(adminSess.token)}`;

    // Seed 3 reports (first with screenshot, 2nd & 3rd text-only)
    const pngBytes = makePng(128, 96, [
      makePngChunk('tEXt', new TextEncoder().encode('Author\0STRIP-ME')),
    ]);
    const r1 = (await (
      await worker.fetch(
        makeMultipartRequest({
          ip: '10.0.0.1',
          description: '<script>alert(1)</script> first issue',
          file: { bytes: pngBytes, type: 'image/png', name: 's1.png' },
        }),
        env,
        ctx,
      )
    ).json()) as SubmitFeedbackResponse;

    const r2 = (await (
      await worker.fetch(
        makeMultipartRequest({ ip: '10.0.0.2', description: 'second issue' }),
        env,
        ctx,
      )
    ).json()) as SubmitFeedbackResponse;

    const r3 = (await (
      await worker.fetch(
        makeMultipartRequest({ ip: '10.0.0.3', description: 'third issue' }),
        env,
        ctx,
      )
    ).json()) as SubmitFeedbackResponse;

    // Make timestamps strictly ordered so reverse-chronological order is deterministic
    sqlite.prepare('UPDATE feedback_reports SET created_at = ?, updated_at = ? WHERE id = ?').run(1000, 1000, r1.id);
    sqlite.prepare('UPDATE feedback_reports SET created_at = ?, updated_at = ? WHERE id = ?').run(2000, 2000, r2.id);
    sqlite.prepare('UPDATE feedback_reports SET created_at = ?, updated_at = ? WHERE id = ?').run(3000, 3000, r3.id);

    // Unauthenticated -> 401
    expect((await worker.fetch(new Request('https://sai.tensio.cc/api/admin/feedback'), env, ctx)).status).toBe(401);
    expect((await worker.fetch(new Request(`https://sai.tensio.cc/api/admin/feedback/${r1.id}`), env, ctx)).status).toBe(401);
    expect((await worker.fetch(new Request(`https://sai.tensio.cc/api/admin/feedback/${r1.id}/screenshot`), env, ctx)).status).toBe(401);

    // Non-admin user / vip_unlimited -> 403 on all admin endpoints
    for (const cookie of [userCookie, vipCookie]) {
      const h = { Cookie: cookie };
      expect((await worker.fetch(new Request('https://sai.tensio.cc/api/admin/feedback', { headers: h }), env, ctx)).status).toBe(403);
      expect((await worker.fetch(new Request(`https://sai.tensio.cc/api/admin/feedback/${r1.id}`, { headers: h }), env, ctx)).status).toBe(403);
      expect((await worker.fetch(new Request(`https://sai.tensio.cc/api/admin/feedback/${r1.id}/screenshot`, { headers: h }), env, ctx)).status).toBe(403);
      expect(
        (
          await worker.fetch(
            new Request(`https://sai.tensio.cc/api/admin/feedback/${r1.id}`, {
              method: 'PATCH',
              headers: { ...h, Origin: 'https://sai.tensio.cc', 'Content-Type': 'application/json' },
              body: JSON.stringify({ status: 'resolved' }),
            }),
            env,
            ctx,
          )
        ).status,
      ).toBe(403);
    }

    // Cross-origin PATCH rejected even for admin
    expect(
      (
        await worker.fetch(
          new Request(`https://sai.tensio.cc/api/admin/feedback/${r1.id}`, {
            method: 'PATCH',
            headers: {
              Cookie: adminCookie,
              Origin: 'https://evil.example',
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ status: 'resolved' }),
          }),
          env,
          ctx,
        )
      ).status,
    ).toBe(403);

    // Admin list: reverse-chronological, paginated, private no-store, no BLOB data
    const page1Res = await worker.fetch(
      new Request('https://sai.tensio.cc/api/admin/feedback?limit=2', {
        headers: { Cookie: adminCookie },
      }),
      env,
      ctx,
    );
    expect(page1Res.status).toBe(200);
    expect(page1Res.headers.get('Cache-Control')).toBe('private, no-store');
    const page1 = (await page1Res.json()) as AdminFeedbackListResponse;
    expect(page1.items.map((i) => i.id)).toEqual([r3.id, r2.id]);
    expect(page1.hasMore).toBe(true);
    expect(page1.nextCursor).toBeTruthy();
    expect(page1.counts).toEqual({ all: 3, open: 3, in_progress: 0, resolved: 0 });
    expect('data' in (page1.items[0] as unknown as Record<string, unknown>)).toBe(false);

    const page2Res = await worker.fetch(
      new Request(
        `https://sai.tensio.cc/api/admin/feedback?limit=2&cursor=${encodeURIComponent(page1.nextCursor!)}`,
        { headers: { Cookie: adminCookie } },
      ),
      env,
      ctx,
    );
    const page2 = (await page2Res.json()) as AdminFeedbackListResponse;
    expect(page2.items.map((i) => i.id)).toEqual([r1.id]);
    expect(page2.hasMore).toBe(false);
    expect(page2.items[0]!.hasScreenshot).toBe(true);

    // Admin detail + on-demand private screenshot read
    const detailRes = await worker.fetch(
      new Request(`https://sai.tensio.cc/api/admin/feedback/${r1.id}`, {
        headers: { Cookie: adminCookie },
      }),
      env,
      ctx,
    );
    expect(detailRes.status).toBe(200);
    expect(detailRes.headers.get('Cache-Control')).toBe('private, no-store');
    const detailBody = (await detailRes.json()) as AdminFeedbackDetailResponse;
    expect(detailBody.report.hasScreenshot).toBe(true);
    expect(detailBody.report.description).toContain('<script>alert(1)</script>');

    const shotRes = await worker.fetch(
      new Request(`https://sai.tensio.cc/api/admin/feedback/${r1.id}/screenshot`, {
        headers: { Cookie: adminCookie },
      }),
      env,
      ctx,
    );
    expect(shotRes.status).toBe(200);
    expect(shotRes.headers.get('Cache-Control')).toBe('private, no-store');
    expect(shotRes.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(shotRes.headers.get('Content-Security-Policy')).toBe("default-src 'none'");
    expect(shotRes.headers.get('Cross-Origin-Resource-Policy')).toBe('same-origin');
    expect(shotRes.headers.get('Content-Type')).toBe('image/png');
    const shotBytes = new Uint8Array(await shotRes.arrayBuffer());
    expect(new TextDecoder().decode(shotBytes)).not.toContain('STRIP-ME');

    // Status update + invalid status + unknown id + filter by status
    expect(
      (
        await worker.fetch(
          new Request(`https://sai.tensio.cc/api/admin/feedback/${r1.id}`, {
            method: 'PATCH',
            headers: { Cookie: adminCookie, Origin: 'https://sai.tensio.cc', 'Content-Type': 'application/json' },
            body: JSON.stringify({ status: 'bogus' }),
          }),
          env,
          ctx,
        )
      ).status,
    ).toBe(400);

    expect(
      (
        await worker.fetch(
          new Request('https://sai.tensio.cc/api/admin/feedback/fb_missing_id', {
            method: 'PATCH',
            headers: { Cookie: adminCookie, Origin: 'https://sai.tensio.cc', 'Content-Type': 'application/json' },
            body: JSON.stringify({ status: 'resolved' }),
          }),
          env,
          ctx,
        )
      ).status,
    ).toBe(404);

    const patchRes = await worker.fetch(
      new Request(`https://sai.tensio.cc/api/admin/feedback/${r1.id}`, {
        method: 'PATCH',
        headers: { Cookie: adminCookie, Origin: 'https://sai.tensio.cc', 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'in_progress' }),
      }),
      env,
      ctx,
    );
    expect(patchRes.status).toBe(200);
    expect(patchRes.headers.get('Cache-Control')).toBe('private, no-store');

    const filteredRes = await worker.fetch(
      new Request('https://sai.tensio.cc/api/admin/feedback?status=in_progress', {
        headers: { Cookie: adminCookie },
      }),
      env,
      ctx,
    );
    const filtered = (await filteredRes.json()) as AdminFeedbackListResponse;
    expect(filtered.items.map((i) => i.id)).toEqual([r1.id]);
    expect(filtered.counts).toEqual({ all: 3, open: 2, in_progress: 1, resolved: 0 });

    // Simulating cleanup SQL: delete old screenshot while keeping report metadata
    sqlite.prepare('DELETE FROM feedback_screenshots WHERE report_id = ?').run(r1.id);
    const cleanedDetail = (await (
      await worker.fetch(
        new Request(`https://sai.tensio.cc/api/admin/feedback/${r1.id}`, {
          headers: { Cookie: adminCookie },
        }),
        env,
        ctx,
      )
    ).json()) as AdminFeedbackDetailResponse;
    expect(cleanedDetail.report.hasScreenshot).toBe(false);
    expect(cleanedDetail.report.screenshotCleaned).toBe(true);
    expect(
      (
        await worker.fetch(
          new Request(`https://sai.tensio.cc/api/admin/feedback/${r1.id}/screenshot`, {
            headers: { Cookie: adminCookie },
          }),
          env,
          ctx,
        )
      ).status,
    ).toBe(404);

    sqlite.close();
  });

  it('enforces atomic D1 rate limit under 8 concurrent submissions with screenshots and preserves retry idempotency', async () => {
    const { sqlite, db } = createMemoryD1({ readDelayMs: 5 });
    const env = { DB: db } as unknown as WorkerEnv;
    const ctx = {} as ExecutionContext;
    const pngBytes = makePng(128, 96);
    const requestIds = Array.from({ length: 8 }, () => crypto.randomUUID());

    const responses = await Promise.all(
      requestIds.map((clientRequestId, i) =>
        worker.fetch(
          makeMultipartRequest({
            ip: '198.51.100.88',
            clientRequestId,
            description: `concurrent #${i}`,
            file: { bytes: pngBytes, type: 'image/png', name: `c${i}.png` },
          }),
          env,
          ctx,
        ),
      ),
    );

    const accepted = responses.filter((r) => r.status === 201);
    const limited = responses.filter((r) => r.status === 429);
    expect(accepted.length).toBe(FEEDBACK_SHORT_LIMIT);
    expect(limited.length).toBe(8 - FEEDBACK_SHORT_LIMIT);
    for (const r of limited) {
      expect(Number(r.headers.get('Retry-After'))).toBeGreaterThan(0);
    }

    expect(sqlite.prepare('SELECT COUNT(*) AS c FROM feedback_reports').get()).toEqual({
      c: FEEDBACK_SHORT_LIMIT,
    });
    expect(sqlite.prepare('SELECT COUNT(*) AS c FROM feedback_screenshots').get()).toEqual({
      c: FEEDBACK_SHORT_LIMIT,
    });
    expect(sqlite.prepare('SELECT COUNT(*) AS c FROM feedback_rate_events').get()).toEqual({
      c: FEEDBACK_SHORT_LIMIT,
    });
    expect(
      sqlite
        .prepare(
          'SELECT COUNT(*) AS c FROM feedback_screenshots s LEFT JOIN feedback_reports r ON r.id = s.report_id WHERE r.id IS NULL',
        )
        .get(),
    ).toEqual({ c: 0 });

    // Retry with an already-accepted clientRequestId while at 5/5 cap still deduplicates cleanly
    const acceptedIndex = responses.findIndex((r) => r.status === 201);
    const acceptedBody = (await responses[acceptedIndex]!.json()) as SubmitFeedbackResponse;
    const retryRes = await worker.fetch(
      makeMultipartRequest({
        ip: '198.51.100.88',
        clientRequestId: requestIds[acceptedIndex]!,
        description: `concurrent #${acceptedIndex}`,
        file: { bytes: pngBytes, type: 'image/png', name: 'retry.png' },
      }),
      env,
      ctx,
    );
    expect(retryRes.status).toBe(200);
    const retryBody = (await retryRes.json()) as SubmitFeedbackResponse;
    expect(retryBody.deduplicated).toBe(true);
    expect(retryBody.id).toBe(acceptedBody.id);
    expect(retryBody.reportCode).toBe(acceptedBody.reportCode);
    expect(sqlite.prepare('SELECT COUNT(*) AS c FROM feedback_reports').get()).toEqual({
      c: FEEDBACK_SHORT_LIMIT,
    });

    sqlite.close();
  });
});
