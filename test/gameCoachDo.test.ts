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

import { GameCoachDO, type WorkerEnv } from '../worker/gameCoachDO';

function createSqliteHarness() {
  const db = new DatabaseSync(':memory:');
  const ctx = {
    storage: {
      sql: {
        exec(sql: string, ...params: unknown[]) {
          const trimmed = sql.trim();
          const returnsRows =
            trimmed.startsWith('SELECT') || trimmed.startsWith('PRAGMA');
          if (returnsRows) {
            const stmt = db.prepare(sql);
            const rows = stmt.all(...(params as Array<string | number | bigint | Uint8Array | null>));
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
    acceptWebSocket: vi.fn(),
    getWebSockets: () => [],
    waitUntil: (p: Promise<unknown>) => p,
  };
  const env = {
    ASSETS: {} as Fetcher,
    GAME_COACH_DO: {} as DurableObjectNamespace<GameCoachDO>,
  } as WorkerEnv;
  const instance = new GameCoachDO(
    ctx as unknown as DurableObjectState,
    env,
  );
  return { db, instance };
}

function makeFakeWs() {
  const sent: string[] = [];
  const ws = {
    send: (data: string) => {
      sent.push(data);
    },
  } as unknown as WebSocket;
  return { ws, sent };
}

describe('GameCoachDO SQLite hardening (D6 / D7 / P3)', () => {
  it('returns the latest 200 ui_messages ordered ASC (D7)', async () => {
    const { db, instance } = createSqliteHarness();

    // Initialize schema via /state
    await instance.fetch(new Request('http://local/state'));

    const insert = db.prepare(
      `INSERT INTO ui_messages (id, game_id, node_id, move_num, role, content, status, demo_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (let i = 1; i <= 210; i++) {
      insert.run(`m_${i}`, 'g1', 'n1', i, i % 2 === 0 ? 'assistant' : 'user', `msg-${i}`, 'done', null, 1_000 + i);
    }

    const res = await instance.fetch(new Request('http://local/state'));
    const body = (await res.json()) as { messages: Array<{ id: string; content: string }> };

    expect(body.messages).toHaveLength(200);
    expect(body.messages[0]?.id).toBe('m_11');
    expect(body.messages[0]?.content).toBe('msg-11');
    expect(body.messages[199]?.id).toBe('m_210');
    expect(body.messages[199]?.content).toBe('msg-210');
  });

  it('creates pending_tool table without apiKey column and rejects oversized WS payloads (D6 / P3)', async () => {
    const { db, instance } = createSqliteHarness();
    await instance.fetch(new Request('http://local/state'));

    const cols = db.prepare('PRAGMA table_info(pending_tool)').all() as Array<{ name: string }>;
    const colNames = cols.map((c) => c.name);
    expect(colNames).toContain('call_id');
    expect(colNames).toContain('state_json');
    expect(colNames.some((n) => n.toLowerCase().includes('apikey') || n.toLowerCase().includes('api_key'))).toBe(false);

    const { ws, sent } = makeFakeWs();
    await instance.webSocketMessage(
      ws,
      JSON.stringify({
        type: 'sync_game',
        gameId: 'g1',
        sgf: `(;${'A'.repeat(200_005)})`,
        playerColor: 'black',
        currentKyu: 15,
      }),
    );
    expect(sent).toHaveLength(1);
    expect(JSON.parse(sent[0]!)).toMatchObject({ type: 'message_error' });

    await instance.webSocketMessage(
      ws,
      JSON.stringify({
        type: 'ask_coach',
        requestId: 'r1',
        mode: 'user_question',
        nodeId: 'n1',
        moveNum: 1,
        question: '问'.repeat(4_005),
      }),
    );
    expect(sent).toHaveLength(2);
    expect(JSON.parse(sent[1]!)).toMatchObject({ type: 'message_error' });
  });
});
