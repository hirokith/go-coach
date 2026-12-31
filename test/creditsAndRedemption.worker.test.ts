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
import { parseCookieHeader, SESSION_COOKIE_NAME } from '../worker/auth/session';
import {
  expireDueGrants,
  getWalletSummary,
  grantCredits,
  recordUnlimitedAiUsage,
  refundAiCredits,
  refundStaleReservations,
  reserveAiCredits,
  settleAiCredits,
  STALE_RESERVATION_MS,
} from '../worker/credits/ledger';
import {
  createRedemptionCodes,
  listRedemptionCodes,
  redeemCodeForUser,
  setRedemptionCodeStatus,
} from '../worker/credits/redemption';
import type { WorkerEnv } from '../worker/gameCoachDO';
import { formatCompactCreditsBadge, getCoachCreditCost } from '../shared/credits';
import { streamGeminiResponses } from '../worker/geminiResponses';
import { streamOpenAiResponses } from '../worker/openaiResponses';

const MIGRATION_0001 = readFileSync(
  path.resolve(process.cwd(), 'worker/db/migrations/0001_account_and_credits.sql'),
  'utf-8',
);
const MIGRATION_0002 = readFileSync(
  path.resolve(process.cwd(), 'worker/db/migrations/0002_credits_and_redemption.sql'),
  'utf-8',
);

const STMT_SPEC = Symbol('stmtSpec');

interface MockStmtSpec {
  sql: string;
  bound: Array<string | number | bigint | Uint8Array | null>;
}

function createMemoryD1(opts: { readDelayMs?: number } = {}) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  sqlite.exec(MIGRATION_0001);
  sqlite.exec(MIGRATION_0002);
  const readDelayMs = opts.readDelayMs ?? 0;

  const sleepRead = async () => {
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
        await sleepRead();
        const row = sqlite.prepare(sql).get(...spec.bound);
        return (row ?? null) as T | null;
      },
      run: async () => {
        const res = sqlite.prepare(sql).run(...spec.bound);
        return { success: true, meta: { changes: Number(res.changes ?? 0) } };
      },
      all: async <T = unknown>() => {
        await sleepRead();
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

function seedUser(sqlite: DatabaseSync, id: string, email: string, role: 'user' | 'admin' = 'user') {
  const now = Date.now();
  sqlite
    .prepare(
      `INSERT INTO users (id, primary_email, display_name, role, status, ai_access, created_at, updated_at)
       VALUES (?, ?, '', ?, 'active', 0, ?, ?)`,
    )
    .run(id, email, role, now, now);
}

function makeCtx() {
  const tasks: Promise<unknown>[] = [];
  return {
    waitUntil: (p: Promise<unknown>) => tasks.push(p.catch(() => {})),
    passThroughOnException: () => {},
    flush: () => Promise.all(tasks),
  };
}

function makeSseResponse(events: string[]): Response {
  const payload = events.map((e) => `data: ${e}\n\n`).join('');
  return new Response(
    new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode(payload));
        c.close();
      },
    }),
    { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
  );
}

async function loginAs(env: WorkerEnv, email: string): Promise<{ cookie: string; userId: string }> {
  let capturedOtp = '';
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { subject?: string };
      const m = /\b(\d{6})\b/.exec(body.subject ?? '');
      if (m) capturedOtp = m[1]!;
      return Response.json({ id: 're_test' }, { status: 200 });
    }),
  );

  const ctx = makeCtx();
  const sendRes = await worker.fetch(
    new Request('https://sai.tensio.cc/api/auth/email/send-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://sai.tensio.cc' },
      body: JSON.stringify({ email }),
    }),
    env,
    ctx as unknown as ExecutionContext,
  );
  expect(sendRes.status).toBe(200);
  const verifyRes = await worker.fetch(
    new Request('https://sai.tensio.cc/api/auth/email/verify-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://sai.tensio.cc' },
      body: JSON.stringify({ email, code: capturedOtp }),
    }),
    env,
    ctx as unknown as ExecutionContext,
  );
  expect(verifyRes.status).toBe(200);
  const setCookie = verifyRes.headers.get('Set-Cookie');
  const token = parseCookieHeader(setCookie, SESSION_COOKIE_NAME);
  expect(token).toBeTruthy();
  const json = (await verifyRes.json()) as { user: { id: string } };
  return { cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(token!)}`, userId: json.user.id };
}

describe('Credit ledger & redemption codes', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('enforces unidirectional reservation state machine and FIFO expiring grant deduction', async () => {
    const { sqlite, db } = createMemoryD1();
    seedUser(sqlite, 'u_1', 'u1@qq.com');
    const t0 = 1_700_000_000_000;

    // 发放快过期 grant (3)、永久 grant (5)、paid (4)
    await grantCredits(db, {
      userId: 'u_1',
      bucket: 'grant',
      amount: 3,
      sourceType: 'signup_bonus',
      sourceRef: 'g_exp',
      expiresAt: t0 + 1000,
      idempotencyKey: 'k_exp',
      now: t0,
    });
    await grantCredits(db, {
      userId: 'u_1',
      bucket: 'grant',
      amount: 5,
      sourceType: 'redeem_code',
      sourceRef: 'g_perm',
      idempotencyKey: 'k_perm',
      now: t0,
    });
    await grantCredits(db, {
      userId: 'u_1',
      bucket: 'paid',
      amount: 4,
      sourceType: 'purchase',
      sourceRef: 'p_1',
      idempotencyKey: 'k_paid',
      kind: 'purchase',
      now: t0,
    });

    // 幂等重复发放不双加
    const dup = await grantCredits(db, {
      userId: 'u_1',
      bucket: 'paid',
      amount: 4,
      sourceType: 'purchase',
      sourceRef: 'p_1',
      idempotencyKey: 'k_paid',
      now: t0,
    });
    expect(dup.duplicate).toBe(true);

    // 预扣 5 点并结算：优先扣光 3 点快过期 grant，再扣 2 点永久 grant
    const r1 = await reserveAiCredits(db, {
      messageId: 'msg_1',
      userId: 'u_1',
      mode: 'game_summary',
      amount: 5,
      now: t0 + 10,
    });
    expect(r1).toEqual({ ok: true, available: 7 });

    const s1 = await settleAiCredits(db, {
      messageId: 'msg_1',
      usage: { provider: 'gemini', model: 'gemini-test', inputTokens: 100, cachedInputTokens: 20, outputTokens: 50 },
      now: t0 + 20,
    });
    expect(s1).toEqual({ settled: true, available: 7 });

    // 已结算不能再退款或再结算
    expect(await refundAiCredits(db, { messageId: 'msg_1', reason: 'late', now: t0 + 30 })).toEqual({
      refunded: false,
      available: null,
    });
    expect(await settleAiCredits(db, { messageId: 'msg_1', now: t0 + 30 })).toEqual({
      settled: false,
      available: null,
    });

    const summaryAfterSettle = await getWalletSummary(db, 'u_1', false, t0 + 40);
    expect(summaryAfterSettle.grantBalance).toBe(3); // 剩余 3 点永久 grant
    expect(summaryAfterSettle.paidBalance).toBe(4);
    expect(summaryAfterSettle.availableBalance).toBe(7);

    // 预扣后退款 -> 迟到结算绝不能双扣
    const r2 = await reserveAiCredits(db, {
      messageId: 'msg_2',
      userId: 'u_1',
      mode: 'free_question',
      amount: 2,
      now: t0 + 50,
    });
    expect(r2).toEqual({ ok: true, available: 5 });
    const ref2 = await refundAiCredits(db, {
      messageId: 'msg_2',
      reason: 'llm_error',
      now: t0 + 60,
    });
    expect(ref2).toEqual({ refunded: true, available: 7 });
    const lateSettle = await settleAiCredits(db, { messageId: 'msg_2', now: t0 + 70 });
    expect(lateSettle).toEqual({ settled: false, available: null });

    // 余额不足时拒绝预扣
    const tooMuch = await reserveAiCredits(db, {
      messageId: 'msg_big',
      userId: 'u_1',
      mode: 'game_summary',
      amount: 99,
      now: t0 + 80,
    });
    expect(tooMuch).toEqual({ ok: false, insufficient: true, available: 7 });

    // 超时未结算预扣自动退回 & 过期 grant 清理
    await reserveAiCredits(db, {
      messageId: 'msg_stale',
      userId: 'u_1',
      mode: 'move_review',
      amount: 1,
      now: t0 + 90,
    });
    const staleRefunded = await refundStaleReservations(db, 'u_1', t0 + 90 + STALE_RESERVATION_MS + 1);
    expect(staleRefunded).toBe(1);

    await grantCredits(db, {
      userId: 'u_1',
      bucket: 'grant',
      amount: 6,
      sourceType: 'signup_bonus',
      sourceRef: 'g_will_exp',
      expiresAt: t0 + 500,
      idempotencyKey: 'k_will_exp',
      now: t0 + 100,
    });
    const expiredCount = await expireDueGrants(db, 'u_1', t0 + 600);
    expect(expiredCount).toBe(6);

    // 管理员无限账号仅记录 usage 流水
    await recordUnlimitedAiUsage(db, {
      userId: 'u_1',
      messageId: 'msg_unlim',
      mode: 'free_question',
      usage: { provider: 'openai', model: 'gpt-test', inputTokens: 80, cachedInputTokens: 0, outputTokens: 40 },
      now: t0 + 700,
    });
    const wFinal = await getWalletSummary(db, 'u_1', true, t0 + 710);
    expect(wFinal.isUnlimited).toBe(true);
    expect(wFinal.recentLedger.some((l) => l.kind === 'ai_usage_unlimited')).toBe(true);
  });

  it('prevents last-seat over-redemption races and rejects invalid/disabled/expired codes', async () => {
    const { sqlite, db } = createMemoryD1();
    seedUser(sqlite, 'u_a', 'a@qq.com');
    seedUser(sqlite, 'u_b', 'b@qq.com');
    const now = Date.now();

    // 批量生成 + 自定义码校验
    const badCustom = await createRedemptionCodes(db, {
      mode: 'custom',
      customCode: 'a',
      batchName: 'bad',
      creditAmount: 10,
    });
    expect(badCustom.ok).toBe(false);

    const batchRes = await createRedemptionCodes(
      db,
      { mode: 'batch', count: 2, batchName: 'beta', creditAmount: 20, grantTtlDays: 30 },
      now,
    );
    expect(batchRes.ok).toBe(true);
    if (!batchRes.ok) return;
    expect(batchRes.codes).toHaveLength(2);

    // 并发抢同一张单次码 -> 只有一人成功
    const targetCode = batchRes.codes[0]!;
    const [resA, resB] = await Promise.all([
      redeemCodeForUser(db, { userId: 'u_a', rawCode: targetCode.toLowerCase(), now }),
      redeemCodeForUser(db, { userId: 'u_b', rawCode: targetCode.replace(/-/g, ' '), now }),
    ]);
    const successes = [resA, resB].filter((r) => r.ok);
    const failures = [resA, resB].filter((r) => !r.ok);
    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(1);

    // 同一用户重复兑换被拦截
    const winnerId = resA.ok ? 'u_a' : 'u_b';
    const dupRedeem = await redeemCodeForUser(db, { userId: winnerId, rawCode: targetCode, now });
    expect(dupRedeem.ok).toBe(false);
    if (!dupRedeem.ok) expect(dupRedeem.status).toBe(409);

    // 停用码 / 过期码 / 不存在码
    const secondRow = batchRes.rows[1]!;
    expect(await setRedemptionCodeStatus(db, secondRow.id, 'disabled')).toBe(true);
    const disabledRes = await redeemCodeForUser(db, { userId: 'u_a', rawCode: batchRes.codes[1]!, now });
    expect(disabledRes.ok).toBe(false);

    const customExp = await createRedemptionCodes(
      db,
      {
        mode: 'custom',
        customCode: 'EXPIRED2025',
        batchName: 'old',
        creditAmount: 5,
        maxRedemptions: 10,
        expiresAt: now + 1000,
      },
      now,
    );
    expect(customExp.ok).toBe(true);
    const expiredRes = await redeemCodeForUser(db, {
      userId: 'u_a',
      rawCode: 'expired-2025',
      now: now + 5000,
    });
    expect(expiredRes.ok).toBe(false);

    const missing = await redeemCodeForUser(db, { userId: 'u_a', rawCode: 'NO-SUCH-CODE', now });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.status).toBe(404);

    // 重复自定义码 409
    const dupCustom = await createRedemptionCodes(
      db,
      { mode: 'custom', customCode: 'EXPIRED2025', batchName: 'dup', creditAmount: 5 },
      now,
    );
    expect(dupCustom.ok).toBe(false);
    if (!dupCustom.ok) expect(dupCustom.status).toBe(409);

    const listed = await listRedemptionCodes(db);
    expect(listed.length).toBe(3);
  });

  it('enforces auth & admin RBAC on /api/credits/* and /api/admin/*', async () => {
    const d1 = createMemoryD1();
    const env: WorkerEnv = {
      GAME_COACH_DO: {} as DurableObjectNamespace,
      DB: d1.db,
      OTP_PEPPER: 'test-pepper',
      ADMIN_EMAILS: 'boss@gmail.com',
      RESEND_API_KEY: 're_test',
      ASSETS: { fetch: async () => new Response('ok') } as unknown as Fetcher,
    };
    const ctx = makeCtx();

    expect(
      (
        await worker.fetch(
          new Request('https://sai.tensio.cc/api/credits/wallet'),
          env,
          ctx as unknown as ExecutionContext,
        )
      ).status,
    ).toBe(401);

    const normal = await loginAs(env, 'player@qq.com');
    const admin = await loginAs(env, 'boss@gmail.com');

    // 普通用户无法访问发码管理
    const forbid = await worker.fetch(
      new Request('https://sai.tensio.cc/api/admin/redemption-codes', {
        headers: { Cookie: normal.cookie },
      }),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect(forbid.status).toBe(403);

    // 管理员创建活动码
    const createdRes = await worker.fetch(
      new Request('https://sai.tensio.cc/api/admin/redemption-codes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://sai.tensio.cc',
          Cookie: admin.cookie,
        },
        body: JSON.stringify({
          mode: 'custom',
          customCode: 'LAUNCH2026',
          batchName: 'launch',
          creditAmount: 50,
          maxRedemptions: 5,
        }),
      }),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect(createdRes.status).toBe(200);
    const createdJson = (await createdRes.json()) as { codes: string[]; rows: Array<{ id: string }> };
    expect(createdJson.codes).toEqual(['LAUNCH2026']);

    // 普通用户兑换
    const redeemRes = await worker.fetch(
      new Request('https://sai.tensio.cc/api/credits/redeem', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://sai.tensio.cc',
          Cookie: normal.cookie,
        },
        body: JSON.stringify({ code: 'launch-2026' }),
      }),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect(redeemRes.status).toBe(200);
    const redeemJson = (await redeemRes.json()) as {
      creditAmount: number;
      wallet: { availableBalance: number };
    };
    expect(redeemJson.creditAmount).toBe(50);
    expect(redeemJson.wallet.availableBalance).toBe(50);

    // 管理员停用
    const patchRes = await worker.fetch(
      new Request(`https://sai.tensio.cc/api/admin/redemption-codes/${createdJson.rows[0]!.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://sai.tensio.cc',
          Cookie: admin.cookie,
        },
        body: JSON.stringify({ status: 'disabled' }),
      }),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect(patchRes.status).toBe(200);
  });

  it('extracts token usage from Gemini and OpenAI SSE responses', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        makeSseResponse([
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: '好棋' }] } }],
            usageMetadata: {
              promptTokenCount: 120,
              cachedContentTokenCount: 30,
              candidatesTokenCount: 45,
              thoughtsTokenCount: 15,
            },
          }),
        ]),
      ),
    );
    const gemRes = await streamGeminiResponses({
      apiKey: 'k',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      model: 'gemini-2.5-flash',
      effort: 'none',
      input: [{ role: 'user', content: 'hi' }],
      onTextDelta: () => {},
    });
    expect(gemRes.usage).toEqual({
      provider: 'gemini',
      model: 'gemini-2.5-flash',
      inputTokens: 120,
      cachedInputTokens: 30,
      outputTokens: 45,
      thoughtTokens: 15,
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        makeSseResponse([
          JSON.stringify({ type: 'response.output_text.delta', delta: '你好' }),
          JSON.stringify({
            type: 'response.completed',
            response: {
              id: 'resp_1',
              usage: {
                input_tokens: 200,
                input_tokens_details: { cached_tokens: 50 },
                output_tokens: 60,
              },
            },
          }),
        ]),
      ),
    );
    const oaiRes = await streamOpenAiResponses({
      apiKey: 'k',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini',
      input: [{ role: 'user', content: 'hi' }],
      onTextDelta: () => {},
    });
    expect(oaiRes.usage).toEqual({
      provider: 'openai',
      model: 'gpt-4o-mini',
      inputTokens: 200,
      cachedInputTokens: 50,
      outputTokens: 60,
    });
  });

  it('gates GameCoachDO LLM calls via credits: fallback on 0, charge on success, refund on error, log unlimited', async () => {
    expect(getCoachCreditCost('move_review')).toBe(10);
    expect(getCoachCreditCost('free_question')).toBe(30);
    expect(getCoachCreditCost('game_summary')).toBe(100);
    expect(formatCompactCreditsBadge(500)).toBe('500点');
    expect(formatCompactCreditsBadge(1000)).toBe('1,000点');
    expect(formatCompactCreditsBadge(10000)).toBe('1万点');
    expect(formatCompactCreditsBadge(12000)).toBe('1.2万点');

    const { sqlite, db } = createMemoryD1();
    seedUser(sqlite, 'u_zero', 'zero@qq.com');
    seedUser(sqlite, 'u_rich', 'rich@qq.com');
    seedUser(sqlite, 'u_admin', 'admin@gmail.com', 'admin');

    await grantCredits(db, {
      userId: 'u_rich',
      bucket: 'grant',
      amount: 100,
      sourceType: 'signup_bonus',
      sourceRef: 's1',
      idempotencyKey: 's1',
    });

    const env: WorkerEnv = {
      GAME_COACH_DO: {} as DurableObjectNamespace,
      DB: db,
      OPENAI_API_KEY: 'sk-test',
      LLM_PROVIDER: 'openai',
      OPENAI_BASE_URL: 'https://api.openai.com/v1',
      OPENAI_MODEL: 'gpt-test',
    };

    let reqSeq = 0;
    const runWsMessage = async (userId: string, isUnlimited: boolean) => {
      const sent: Array<Record<string, unknown>> = [];
      const tasks: Promise<unknown>[] = [];
      const doSqlite = new DatabaseSync(':memory:');
      const fakeWs = {
        send: (raw: string) => sent.push(JSON.parse(raw) as Record<string, unknown>),
        serializeAttachment: () => {},
        deserializeAttachment: () => ({
          userId,
          canUseCloudAi: true,
          isUnlimited,
        }),
      } as unknown as WebSocket;

      const doCtx = {
        storage: {
          sql: {
            exec(sql: string, ...params: unknown[]) {
              const trimmed = sql.trim();
              if (/^(SELECT|PRAGMA)\b/i.test(trimmed)) {
                return {
                  toArray: () =>
                    doSqlite.prepare(sql).all(...(params as Array<string | number | null>)),
                };
              }
              if (params.length > 0) {
                doSqlite.prepare(sql).run(...(params as Array<string | number | null>));
              } else {
                doSqlite.exec(sql);
              }
              return { toArray: () => [] };
            },
          },
        },
        acceptWebSocket: vi.fn(),
        getWebSockets: () => [fakeWs],
        waitUntil: (p: Promise<unknown>) => tasks.push(p),
      };

      const doInst = new GameCoachDO(doCtx as unknown as DurableObjectState, env);
      await doInst.webSocketMessage(
        fakeWs,
        JSON.stringify({
          type: 'ask_coach',
          requestId: `req_${++reqSeq}`,
          mode: 'free_question',
          gameId: 'g_credit_test',
          nodeId: 'n1',
          moveNum: 1,
          sgf: '(;GM[1]FF[4]SZ[19];B[pd])',
          currentKyu: 15,
          question: '这一手怎么下？',
          factSheet: {
            moveNum: 1,
            mover: 'black',
            playedCoord: 'D4',
            bestCoord: 'Q16',
            ptLoss: 0.5,
            winrateBefore: 50,
            winrateAfter: 49.5,
            grade: 'good',
            gradeLabelZh: '好棋',
            bestPv: ['Q16'],
            playedPv: ['D4'],
            tacticalTags: [],
            tacticalNotesZh: [],
          },
        }),
      );
      await Promise.all(tasks);
      return sent;
    };

    // 1. 0 积分用户：走本地降级并下发 insufficientCredits: true
    const zeroMsgs = await runWsMessage('u_zero', false);
    const errZero = zeroMsgs.find((m) => m.type === 'message_error');
    expect(errZero?.insufficientCredits).toBe(true);
    expect(zeroMsgs.some((m) => m.type === 'credits_updated' && m.available === 0)).toBe(true);

    // 2. 充足积分用户：扣 30 点并下发 credits_updated
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        makeSseResponse([
          JSON.stringify({ type: 'response.output_text.delta', delta: '推荐守角。' }),
          JSON.stringify({
            type: 'response.completed',
            response: {
              id: 'r1',
              usage: { input_tokens: 100, output_tokens: 20 },
            },
          }),
        ]),
      ),
    );
    const richMsgs = await runWsMessage('u_rich', false);
    expect(richMsgs.some((m) => m.type === 'message_done')).toBe(true);
    const richWalletAfter = await getWalletSummary(db, 'u_rich', false);
    expect(richWalletAfter.availableBalance).toBe(70);

    // 3. LLM 报错：自动退回预扣的 30 点
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('upstream boom', { status: 500 })),
    );
    const refundMsgs = await runWsMessage('u_rich', false);
    expect(refundMsgs.some((m) => m.type === 'message_error')).toBe(true);
    const richWalletRefunded = await getWalletSummary(db, 'u_rich', false);
    expect(richWalletRefunded.availableBalance).toBe(70);

    // 4. 管理员无限账号：不扣费但记 ai_usage_unlimited
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        makeSseResponse([
          JSON.stringify({ type: 'response.output_text.delta', delta: '管理员讲评。' }),
          JSON.stringify({
            type: 'response.completed',
            response: { id: 'r2', usage: { input_tokens: 50, output_tokens: 10 } },
          }),
        ]),
      ),
    );
    const adminMsgs = await runWsMessage('u_admin', true);
    expect(adminMsgs.some((m) => m.type === 'message_done')).toBe(true);
    const adminWallet = await getWalletSummary(db, 'u_admin', true);
    expect(adminWallet.recentLedger.some((l) => l.kind === 'ai_usage_unlimited')).toBe(true);
  });

  it('prevents duplicate credits on same-user concurrent multi-seat promo redemption with delayed reads', async () => {
    const { sqlite, db } = createMemoryD1({ readDelayMs: 5 });
    seedUser(sqlite, 'u_same', 'same@qq.com');
    const now = Date.now();

    const created = await createRedemptionCodes(
      db,
      {
        mode: 'custom',
        customCode: 'PROMO100',
        batchName: 'multi-seat',
        creditAmount: 100,
        maxRedemptions: 10,
      },
      now,
    );
    expect(created.ok).toBe(true);

    const [r1, r2] = await Promise.all([
      redeemCodeForUser(db, { userId: 'u_same', rawCode: 'PROMO100', now }),
      redeemCodeForUser(db, { userId: 'u_same', rawCode: 'promo-100', now }),
    ]);
    const okCount = [r1, r2].filter((r) => r.ok).length;
    const failResults = [r1, r2].filter((r) => !r.ok);
    expect(okCount).toBe(1);
    expect(failResults).toHaveLength(1);
    expect(failResults[0]?.status).toBe(409);

    const codeRow = sqlite
      .prepare('SELECT redeemed_count FROM redemption_codes LIMIT 1')
      .get() as { redeemed_count: number };
    const claimCount = (
      sqlite.prepare('SELECT COUNT(*) AS c FROM redemption_claims').get() as { c: number }
    ).c;
    const grantCount = (
      sqlite.prepare('SELECT COUNT(*) AS c FROM credit_grants').get() as { c: number }
    ).c;
    const ledgerCount = (
      sqlite.prepare('SELECT COUNT(*) AS c FROM credit_ledger').get() as { c: number }
    ).c;
    const walletRow = sqlite
      .prepare('SELECT grant_balance FROM credit_wallets WHERE user_id = ?')
      .get('u_same') as { grant_balance: number };

    expect(codeRow.redeemed_count).toBe(1);
    expect(claimCount).toBe(1);
    expect(grantCount).toBe(1);
    expect(ledgerCount).toBe(1);
    expect(walletRow.grant_balance).toBe(100);
  });

  it('prevents duplicate balance on concurrent grantCredits with same idempotencyKey and rolls back batch on UNIQUE collision', async () => {
    const { sqlite, db } = createMemoryD1({ readDelayMs: 5 });
    seedUser(sqlite, 'u_dup', 'dup@qq.com');
    const now = Date.now();

    const [g1, g2] = await Promise.all([
      grantCredits(db, {
        userId: 'u_dup',
        bucket: 'grant',
        amount: 100,
        sourceType: 'signup_bonus',
        sourceRef: 'ref_1',
        idempotencyKey: 'same_key',
        now,
      }),
      grantCredits(db, {
        userId: 'u_dup',
        bucket: 'grant',
        amount: 100,
        sourceType: 'signup_bonus',
        sourceRef: 'ref_1',
        idempotencyKey: 'same_key',
        now,
      }),
    ]);

    expect([g1, g2].filter((g) => !g.duplicate)).toHaveLength(1);
    expect([g1, g2].filter((g) => g.duplicate)).toHaveLength(1);
    expect(
      (sqlite.prepare('SELECT grant_balance FROM credit_wallets WHERE user_id = ?').get('u_dup') as {
        grant_balance: number;
      }).grant_balance,
    ).toBe(100);
    expect(
      (sqlite.prepare('SELECT COUNT(*) AS c FROM credit_grants WHERE user_id = ?').get('u_dup') as {
        c: number;
      }).c,
    ).toBe(1);
    expect(
      (sqlite.prepare('SELECT COUNT(*) AS c FROM credit_ledger WHERE user_id = ?').get('u_dup') as {
        c: number;
      }).c,
    ).toBe(1);

    // 强制触发 batch 内 UNIQUE 冲突，验证事务整体回滚不留半截余额
    await expect(
      db.batch([
        db
          .prepare('UPDATE credit_wallets SET grant_balance = grant_balance + 999 WHERE user_id = ?')
          .bind('u_dup'),
        db
          .prepare(
            `INSERT INTO credit_ledger (
               id, user_id, idempotency_key, kind, delta_grant, delta_paid, delta_reserved,
               balance_after_available, ref_type, ref_id, meta_json, created_at
             ) VALUES (?, ?, ?, 'grant', 999, 0, 0, 1099, 'signup_bonus', 'bad', '{}', ?)`,
          )
          .bind('led_clash', 'u_dup', 'same_key', now),
      ]),
    ).rejects.toThrow();

    expect(
      (sqlite.prepare('SELECT grant_balance FROM credit_wallets WHERE user_id = ?').get('u_dup') as {
        grant_balance: number;
      }).grant_balance,
    ).toBe(100);
  });
});
