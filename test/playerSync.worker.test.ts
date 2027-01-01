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

import worker, { PlayerDO } from '../worker/index';
import { parseCookieHeader, SESSION_COOKIE_NAME } from '../worker/auth/session';
import type { WorkerEnv } from '../worker/gameCoachDO';
import type { CloudSyncSnapshot } from '../shared/sync';

const MIGRATION_0001 = readFileSync(
  path.resolve(process.cwd(), 'worker/db/migrations/0001_account_and_credits.sql'),
  'utf-8',
);
const MIGRATION_0002 = readFileSync(
  path.resolve(process.cwd(), 'worker/db/migrations/0002_credits_and_redemption.sql'),
  'utf-8',
);

function createMemoryD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  sqlite.exec(MIGRATION_0001);
  sqlite.exec(MIGRATION_0002);

  const makeStmt = (sql: string, bound: unknown[] = []) => ({
    bind: (...params: unknown[]) => makeStmt(sql, params),
    first: async <T = unknown>() => {
      const row = sqlite
        .prepare(sql)
        .get(...(bound as Array<string | number | bigint | Uint8Array | null>));
      return (row ?? null) as T | null;
    },
    run: async () => {
      const res = sqlite
        .prepare(sql)
        .run(...(bound as Array<string | number | bigint | Uint8Array | null>));
      return { success: true, meta: { changes: Number(res.changes ?? 0) } };
    },
    all: async <T = unknown>() => {
      const results = sqlite
        .prepare(sql)
        .all(...(bound as Array<string | number | bigint | Uint8Array | null>));
      return { results: results as T[] };
    },
  });

  return {
    sqlite,
    db: { prepare: (sql: string) => makeStmt(sql) } as unknown as D1Database,
  };
}

function createFakeSqlStorage() {
  const sqlite = new DatabaseSync(':memory:');
  return {
    sql: {
      exec: (sql: string, ...params: unknown[]) => {
        if (params.length === 0) {
          const trimmed = sql.trim();
          if (/^SELECT\b/i.test(trimmed)) {
            const rows = sqlite.prepare(trimmed).all();
            return { toArray: () => rows };
          }
          sqlite.exec(sql);
          return { toArray: () => [] };
        }
        const stmt = sqlite.prepare(sql);
        if (/^\s*SELECT\b/i.test(sql)) {
          const rows = stmt.all(...(params as Array<string | number | bigint | Uint8Array | null>));
          return { toArray: () => rows };
        }
        stmt.run(...(params as Array<string | number | bigint | Uint8Array | null>));
        return { toArray: () => [] };
      },
    },
  };
}

function createPlayerDONamespace() {
  const instances = new Map<string, PlayerDO>();
  return {
    instances,
    ns: {
      idFromName: (name: string) => ({ toString: () => name }),
      get: (id: { toString: () => string }) => {
        const key = id.toString();
        let inst = instances.get(key);
        if (!inst) {
          inst = new PlayerDO({ storage: createFakeSqlStorage() } as unknown as DurableObjectState, {});
          instances.set(key, inst);
        }
        return inst;
      },
    } as unknown as DurableObjectNamespace,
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
  expect(capturedOtp).toMatch(/^\d{6}$/);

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

describe('PlayerDO cloud sync', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps settlement days across time zones, stale pushes and older clients', async () => {
    const player = new PlayerDO({ storage: createFakeSqlStorage() } as unknown as DurableObjectState, {});
    const push = async (updatedAt: number, wins: number, practiceHistory?: unknown[]) => {
      const response = await player.fetch(new Request('https://internal/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profile: {
            profile: { currentKyu: 15, wins, losses: 0, streak: 0, bestKyu: null, mistakeTagCounts: {}, practiceHistory },
            updatedAt,
          },
        }),
      }));
      expect(response.status).toBe(200);
      return ((await response.json()) as CloudSyncSnapshot).profile?.profile;
    };

    // Two local dates in Shanghai, three in UTC. The Worker must preserve the player's calendar.
    const [a, b, c] = ['2025-12-29T07:00', '2025-12-29T10:00', '2025-12-30T10:00'].map((time, i) => ({
      gameId: 'g_tz_' + i,
      settledAt: Date.parse(time + '+08:00'),
      dayKey: time.slice(0, 10),
      opponentKyu: 15,
      moveCount: 60,
      outcome: 'win',
    }));
    await push(200, 2, [a, b]);
    const merged = await push(100, 1, [b, c]);
    expect(merged?.wins).toBe(2);
    expect(merged?.practiceHistory).toEqual([c, b, a]);
    expect(merged?.bestPracticeStreakDays).toBe(2);

    const legacy = await push(300, 3);
    expect(legacy?.wins).toBe(3);
    expect(legacy?.practiceHistory).toEqual([c, b, a]);
    expect(legacy?.bestPracticeStreakDays).toBe(2);
  });

  it('merges profile/prefs/games via LWW, protects tombstones, and merges mistake solvedCount', async () => {
    const playerDo = new PlayerDO({ storage: createFakeSqlStorage() } as unknown as DurableObjectState, {});

    // 初始空状态
    const emptyRes = await playerDo.fetch(new Request('https://internal/state', { method: 'GET' }));
    expect(emptyRes.status).toBe(200);
    const emptySnap = (await emptyRes.json()) as CloudSyncSnapshot;
    expect(emptySnap.hasCloudData).toBe(false);

    // 首次推送：档案、偏好、棋局、错题
    const push1 = await playerDo.fetch(
      new Request('https://internal/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profile: {
            profile: { currentKyu: 12, wins: 3, losses: 1, streak: 2, bestKyu: 11, mistakeTagCounts: {} },
            updatedAt: 2000,
          },
          prefs: {
            themeMode: 'night',
            soundEnabled: true,
            boardPerspective: 'tilt',
            showMoveNumbers: true,
            updatedAt: 2000,
          },
          games: [
            {
              gameId: 'game_alpha_1',
              entry: {
                gameId: 'game_alpha_1',
                title: 'Alpha',
                kyu: 12,
                playerColor: 'black',
                opponentMode: 'ai',
                moveCount: 10,
                updatedAt: 2000,
              },
              snapshot: {
                sgf: '(;GM[1]FF[4]SZ[19];B[pd];W[dd])',
                playerColor: 'black',
                opponentMode: 'ai',
                studyMode: false,
                cursorDepth: 2,
                updatedAt: 2000,
              },
              updatedAt: 2000,
            },
            {
              gameId: 'bad id!',
              entry: {
                gameId: 'bad id!',
                title: 'Invalid',
                kyu: 15,
                playerColor: 'black',
                opponentMode: 'ai',
                moveCount: 0,
                updatedAt: 2000,
              },
              snapshot: null,
              updatedAt: 2000,
            },
            {
              gameId: 'game_huge_sgf',
              entry: {
                gameId: 'game_huge_sgf',
                title: 'TooBig',
                kyu: 15,
                playerColor: 'black',
                opponentMode: 'ai',
                moveCount: 1,
                updatedAt: 2000,
              },
              snapshot: {
                sgf: 'x'.repeat(205_000),
                playerColor: 'black',
                opponentMode: 'ai',
                studyMode: false,
                updatedAt: 2000,
              },
              updatedAt: 2000,
            },
          ],
          mistakes: [
            {
              id: 'm_1',
              gameId: 'game_alpha_1',
              moveNum: 5,
              sgf: '(;GM[1]FF[4]SZ[19])',
              playedCoord: 'D4',
              bestCoord: 'Q16',
              ptLoss: 6,
              solvedCount: 2,
              updatedAt: 2000,
            },
          ],
        }),
      }),
    );
    expect(push1.status).toBe(200);
    const snap1 = (await push1.json()) as CloudSyncSnapshot;
    expect(snap1.hasCloudData).toBe(true);
    expect(snap1.games.map((g) => g.gameId)).toEqual(['game_alpha_1']);
    expect(snap1.profile?.profile.currentKyu).toBe(12);
    expect(snap1.mistakes[0]?.solvedCount).toBe(2);

    // 旧时间戳推送不能覆盖新档案/偏好/棋局；错题 solvedCount 取 Math.max
    const push2 = await playerDo.fetch(
      new Request('https://internal/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profile: {
            profile: { currentKyu: 18, wins: 0, losses: 0, streak: 0, bestKyu: null, mistakeTagCounts: {} },
            updatedAt: 1000,
          },
          prefs: {
            themeMode: 'day',
            soundEnabled: false,
            boardPerspective: 'pedestal',
            showMoveNumbers: false,
            updatedAt: 1000,
          },
          games: [
            {
              gameId: 'game_alpha_1',
              entry: {
                gameId: 'game_alpha_1',
                title: 'Stale Alpha',
                kyu: 18,
                playerColor: 'black',
                opponentMode: 'ai',
                moveCount: 1,
                updatedAt: 1000,
              },
              snapshot: null,
              updatedAt: 1000,
            },
          ],
          mistakes: [
            {
              id: 'm_1',
              gameId: 'game_alpha_1',
              moveNum: 5,
              sgf: '(;GM[1]FF[4]SZ[19])',
              playedCoord: 'D4',
              bestCoord: 'Q16',
              ptLoss: 6,
              solvedCount: 5,
              updatedAt: 1500,
            },
          ],
        }),
      }),
    );
    const snap2 = (await push2.json()) as CloudSyncSnapshot;
    expect(snap2.profile?.profile.currentKyu).toBe(12);
    expect(snap2.prefs?.themeMode).toBe('night');
    expect(snap2.games[0]?.entry.title).toBe('Alpha');
    expect(snap2.mistakes[0]?.solvedCount).toBe(5);
    expect(snap2.mistakes[0]?.updatedAt).toBe(2000);

    // 删除墓碑：同批携带旧记录不能复活
    const pushDel = await playerDo.fetch(
      new Request('https://internal/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deletedGameIds: [{ gameId: 'game_alpha_1', deletedAt: 3000 }],
          games: [
            {
              gameId: 'game_alpha_1',
              entry: {
                gameId: 'game_alpha_1',
                title: 'Ghost',
                kyu: 12,
                playerColor: 'black',
                opponentMode: 'ai',
                moveCount: 10,
                updatedAt: 2500,
              },
              snapshot: null,
              updatedAt: 2500,
            },
          ],
          deletedMistakeIds: [{ id: 'm_1', deletedAt: 3000 }],
          mistakes: [
            {
              id: 'm_1',
              gameId: 'game_alpha_1',
              moveNum: 5,
              sgf: '(;GM[1]FF[4]SZ[19])',
              playedCoord: 'D4',
              bestCoord: 'Q16',
              ptLoss: 6,
              solvedCount: 6,
              updatedAt: 2500,
            },
          ],
        }),
      }),
    );
    const snapDel = (await pushDel.json()) as CloudSyncSnapshot;
    expect(snapDel.games).toHaveLength(0);
    expect(snapDel.deletedGameIds.map((d) => d.gameId)).toContain('game_alpha_1');
    expect(snapDel.mistakes).toHaveLength(0);
    expect(snapDel.deletedMistakeIds.map((d) => d.id)).toContain('m_1');

    // 严格更新时间戳可重新写入已删除 ID
    const pushRevive = await playerDo.fetch(
      new Request('https://internal/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          games: [
            {
              gameId: 'game_alpha_1',
              entry: {
                gameId: 'game_alpha_1',
                title: 'Reborn',
                kyu: 10,
                playerColor: 'white',
                opponentMode: 'human',
                moveCount: 4,
                updatedAt: 4000,
              },
              snapshot: null,
              updatedAt: 4000,
            },
          ],
        }),
      }),
    );
    const snapRevive = (await pushRevive.json()) as CloudSyncSnapshot;
    expect(snapRevive.games).toHaveLength(1);
    expect(snapRevive.games[0]?.entry.title).toBe('Reborn');
  });

  it('rejects oversized payloads (413), invalid JSON (400), and unknown routes (404)', async () => {
    const playerDo = new PlayerDO({ storage: createFakeSqlStorage() } as unknown as DurableObjectState, {});

    const tooLarge = await playerDo.fetch(
      new Request('https://internal/push', {
        method: 'POST',
        body: 'a'.repeat(2 * 1024 * 1024 + 10),
      }),
    );
    expect(tooLarge.status).toBe(413);

    const badJson = await playerDo.fetch(
      new Request('https://internal/push', {
        method: 'POST',
        body: '{invalid',
      }),
    );
    expect(badJson.status).toBe(400);

    const notFound = await playerDo.fetch(new Request('https://internal/unknown'));
    expect(notFound.status).toBe(404);
  });

  it('isolates /api/me/sync/* per user_id and rejects unauth (401) & cross-origin (403)', async () => {
    const d1 = createMemoryD1();
    const playerDoNs = createPlayerDONamespace();
    const env: WorkerEnv = {
      GAME_COACH_DO: {} as DurableObjectNamespace,
      PLAYER_DO: playerDoNs.ns,
      DB: d1.db,
      OTP_PEPPER: 'test-pepper',
      RESEND_API_KEY: 're_test',
      ASSETS: { fetch: async () => new Response('ok') } as unknown as Fetcher,
    };
    const ctx = makeCtx();

    const unauth = await worker.fetch(
      new Request('https://sai.tensio.cc/api/me/sync/state'),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect(unauth.status).toBe(401);

    const csrf = await worker.fetch(
      new Request('https://sai.tensio.cc/api/me/sync/push', {
        method: 'POST',
        headers: { Origin: 'https://evil.example' },
        body: '{}',
      }),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect(csrf.status).toBe(403);

    const userA = await loginAs(env, 'alice@qq.com');
    const userB = await loginAs(env, 'bob@163.com');
    expect(userA.userId).not.toBe(userB.userId);

    const pushA = await worker.fetch(
      new Request('https://sai.tensio.cc/api/me/sync/push', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://sai.tensio.cc',
          Cookie: userA.cookie,
        },
        body: JSON.stringify({
          profile: {
            profile: { currentKyu: 8, wins: 9, losses: 2, streak: 4, bestKyu: 8, mistakeTagCounts: {} },
            updatedAt: 5000,
          },
        }),
      }),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect(pushA.status).toBe(200);

    const stateB = await worker.fetch(
      new Request('https://sai.tensio.cc/api/me/sync/state', {
        headers: { Cookie: userB.cookie },
      }),
      env,
      ctx as unknown as ExecutionContext,
    );
    expect(stateB.status).toBe(200);
    const snapB = (await stateB.json()) as CloudSyncSnapshot;
    expect(snapB.hasCloudData).toBe(false);
    expect(snapB.profile).toBeNull();
  });

  it('filters invalid practiceHistory records, merges across devices, trims to 100, and survives old clients', async () => {
    const playerDo = new PlayerDO(
      { storage: createFakeSqlStorage() } as unknown as DurableObjectState,
      {},
    );
    const t1 = Date.UTC(2026, 11, 20, 12, 0, 0);
    const t2 = Date.UTC(2026, 11, 21, 12, 0, 0);
    const t3 = Date.UTC(2026, 11, 22, 12, 0, 0);

    // Device A pushes valid + invalid (<10 moves / bad gameId) records
    const res1 = await playerDo.fetch(
      new Request('https://internal/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profile: {
            profile: {
              currentKyu: 13,
              wins: 2,
              losses: 1,
              streak: 2,
              bestKyu: 13,
              mistakeTagCounts: {},
              practiceHistory: [
                { gameId: 'g_dev_a1', settledAt: t1, opponentKyu: 14, outcome: 'win', moveCount: 40 },
                { gameId: 'g_dev_a2', settledAt: t2, opponentKyu: 13, outcome: 'win', moveCount: 55 },
                { gameId: 'g_invalid_short', settledAt: t2, opponentKyu: 13, outcome: 'loss', moveCount: 3 },
                { gameId: 'bad id!', settledAt: t2, opponentKyu: 13, outcome: 'win', moveCount: 40 },
              ],
              bestPracticeStreakDays: 6,
              bestWinStreak: 3,
            },
            updatedAt: 5000,
          },
        }),
      }),
    );
    const snap1 = (await res1.json()) as CloudSyncSnapshot;
    expect(snap1.profile?.profile.practiceHistory?.map((r) => r.gameId)).toEqual(['g_dev_a2', 'g_dev_a1']);
    expect(snap1.profile?.profile.bestPracticeStreakDays).toBe(6);

    // Device B (stale updatedAt=4000) pushes a distinct gameId + duplicate g_dev_a1 with later settledAt
    const res2 = await playerDo.fetch(
      new Request('https://internal/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profile: {
            profile: {
              currentKyu: 18,
              wins: 1,
              losses: 0,
              streak: 1,
              bestKyu: 18,
              mistakeTagCounts: {},
              practiceHistory: [
                { gameId: 'g_dev_b1', settledAt: t3, opponentKyu: 12, outcome: 'loss', moveCount: 60 },
                { gameId: 'g_dev_a1', settledAt: t1 + 99999, opponentKyu: 9, outcome: 'loss', moveCount: 99 },
              ],
              bestPracticeStreakDays: 2,
            },
            updatedAt: 4000,
          },
        }),
      }),
    );
    const snap2 = (await res2.json()) as CloudSyncSnapshot;
    expect(snap2.profile?.profile.currentKyu).toBe(13);
    expect(snap2.profile?.profile.practiceHistory?.map((r) => r.gameId)).toEqual([
      'g_dev_b1',
      'g_dev_a2',
      'g_dev_a1',
    ]);
    expect(
      snap2.profile?.profile.practiceHistory?.find((r) => r.gameId === 'g_dev_a1')?.settledAt,
    ).toBe(t1);
    expect(snap2.profile?.profile.bestPracticeStreakDays).toBe(6);

    // Old client without optional growth fields pushes newer updatedAt=9000
    const res3 = await playerDo.fetch(
      new Request('https://internal/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profile: {
            profile: {
              currentKyu: 12,
              wins: 3,
              losses: 1,
              streak: 3,
              bestKyu: 12,
              mistakeTagCounts: {},
            },
            updatedAt: 9000,
          },
        }),
      }),
    );
    const snap3 = (await res3.json()) as CloudSyncSnapshot;
    expect(snap3.profile?.profile.currentKyu).toBe(12);
    expect(snap3.profile?.profile.wins).toBe(3);
    expect(snap3.profile?.profile.practiceHistory?.map((r) => r.gameId)).toEqual([
      'g_dev_b1',
      'g_dev_a2',
      'g_dev_a1',
    ]);
    expect(snap3.profile?.profile.bestPracticeStreakDays).toBe(6);
    expect(snap3.profile?.profile.bestWinStreak).toBe(3);
  });
});
