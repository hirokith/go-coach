/**
 * GameCoachDO: 基于 Cloudflare Durable Objects (SQLite) 的有状态围棋教练运行时
 *
 * 职责：
 * 1. 持久化保存对局 SGF、标准级段位进度、只追加（Append-only）消息流与 LLM 上下文轨迹；
 * 2. WebSocket Hibernation 实时广播流式讲解，iPad 锁屏断连期间后台继续收完 OpenAI 流并落库（真·Resume）；
 * 3. 客户端工具挂起与恢复（`analyze_variation` 下发给浏览器跑本地 KataGo，回传后无缝续接对话）。
 */
import { DurableObject } from 'cloudflare:workers';
import type {
  ChatMessageRecord,
  ClientToServerMessage,
  ServerToClientMessage,
} from '../shared/protocol';
import {
  type BoardDemoInstruction,
  clampKyu,
  type PlayerColor,
  type PlayerProfileState,
  STRONGEST_KYU,
  WEAKEST_KYU,
} from '../shared/types';
import {
  type ReasoningEffortLevel,
  type ResponseInputItem,
  streamOpenAiResponses,
} from './openaiResponses';

export interface WorkerEnv {
  ASSETS: Fetcher;
  GAME_COACH_DO: DurableObjectNamespace<GameCoachDO>;
  MODEL_BUCKET?: R2Bucket;
  OPENAI_API_KEY?: string;
  OPENAI_BASE_URL?: string;
  OPENAI_MODEL_FAST?: string;
  OPENAI_MODEL_DEEP?: string;
  FAMILY_PASSCODE?: string;
}

interface PendingClientToolState {
  callId: string;
  messageId: string;
  gameId: string;
  effort: ReasoningEffortLevel;
  useDeepModel: boolean;
}

export class GameCoachDO extends DurableObject<WorkerEnv> {
  private initialized = false;
  private pendingTool: PendingClientToolState | null = null;

  private ensureSchema(): void {
    if (this.initialized) return;
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS game_meta (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        game_id TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT '',
        sgf TEXT NOT NULL DEFAULT '(;GM[1]FF[4]SZ[19]KM[7.5]RU[Chinese])',
        player_color TEXT NOT NULL DEFAULT 'black',
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS player_profile (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        current_kyu INTEGER NOT NULL DEFAULT 15,
        wins INTEGER NOT NULL DEFAULT 0,
        losses INTEGER NOT NULL DEFAULT 0,
        streak INTEGER NOT NULL DEFAULT 0,
        best_kyu INTEGER,
        mistake_tags_json TEXT NOT NULL DEFAULT '{}'
      );

      CREATE TABLE IF NOT EXISTS ui_messages (
        id TEXT PRIMARY KEY,
        game_id TEXT NOT NULL,
        node_id TEXT NOT NULL,
        move_num INTEGER NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        status TEXT NOT NULL,
        demo_json TEXT,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS llm_items (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        item_json TEXT NOT NULL
      );
    `);

    const profRows = this.ctx.storage.sql.exec('SELECT id FROM player_profile WHERE id = 1').toArray();
    if (profRows.length === 0) {
      this.ctx.storage.sql.exec(
        `INSERT INTO player_profile (id, current_kyu, wins, losses, streak, best_kyu, mistake_tags_json)
         VALUES (1, 15, 0, 0, 0, NULL, '{}')`,
      );
    }
    this.initialized = true;
  }

  private readProfile(): PlayerProfileState {
    this.ensureSchema();
    const row = this.ctx.storage.sql
      .exec('SELECT current_kyu, wins, losses, streak, best_kyu, mistake_tags_json FROM player_profile WHERE id = 1')
      .toArray()[0] as Record<string, unknown> | undefined;
    if (!row) {
      return { currentKyu: 15, wins: 0, losses: 0, streak: 0, bestKyu: null, mistakeTagCounts: {} };
    }
    let tags: Record<string, number> = {};
    try {
      tags = JSON.parse(String(row.mistake_tags_json || '{}'));
    } catch {
      tags = {};
    }
    return {
      currentKyu: clampKyu(Number(row.current_kyu ?? 15)),
      wins: Number(row.wins ?? 0),
      losses: Number(row.losses ?? 0),
      streak: Number(row.streak ?? 0),
      bestKyu: row.best_kyu === null || row.best_kyu === undefined ? null : Number(row.best_kyu),
      mistakeTagCounts: tags,
    };
  }

  private readGameMeta(): { gameId: string; sgf: string; playerColor: PlayerColor } {
    this.ensureSchema();
    const row = this.ctx.storage.sql
      .exec('SELECT game_id, sgf, player_color FROM game_meta WHERE id = 1')
      .toArray()[0] as Record<string, unknown> | undefined;
    return {
      gameId: String(row?.game_id ?? 'default'),
      sgf: String(row?.sgf ?? '(;GM[1]FF[4]SZ[19]KM[7.5]RU[Chinese])'),
      playerColor: row?.player_color === 'white' ? 'white' : 'black',
    };
  }

  private readUiMessages(): ChatMessageRecord[] {
    this.ensureSchema();
    const rows = this.ctx.storage.sql
      .exec(
        'SELECT id, game_id, node_id, move_num, role, content, status, demo_json, created_at FROM ui_messages ORDER BY created_at ASC LIMIT 200',
      )
      .toArray() as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: String(r.id),
      gameId: String(r.game_id),
      nodeId: String(r.node_id),
      moveNum: Number(r.move_num ?? 0),
      role: r.role === 'user' ? 'user' : 'assistant',
      content: String(r.content ?? ''),
      status: (r.status as ChatMessageRecord['status']) ?? 'done',
      ...(r.demo_json ? { demo: JSON.parse(String(r.demo_json)) as BoardDemoInstruction } : {}),
      createdAt: Number(r.created_at ?? Date.now()),
    }));
  }

  private appendLlmItem(item: ResponseInputItem): void {
    this.ensureSchema();
    this.ctx.storage.sql.exec('INSERT INTO llm_items (item_json) VALUES (?)', JSON.stringify(item));
  }

  private readLlmHistory(): ResponseInputItem[] {
    this.ensureSchema();
    const rows = this.ctx.storage.sql
      .exec('SELECT item_json FROM llm_items ORDER BY seq ASC LIMIT 120')
      .toArray() as Array<Record<string, unknown>>;
    return rows.map((r) => JSON.parse(String(r.item_json)) as ResponseInputItem);
  }

  private broadcast(msg: ServerToClientMessage): void {
    const payload = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(payload);
      } catch {
        // ignore closed socket
      }
    }
  }

  override async fetch(request: Request): Promise<Response> {
    this.ensureSchema();
    const url = new URL(request.url);

    if (request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
      this.ctx.acceptWebSocket(server);

      const meta = this.readGameMeta();
      const stateMsg: ServerToClientMessage = {
        type: 'session_state',
        gameId: meta.gameId,
        sgf: meta.sgf,
        playerColor: meta.playerColor,
        profile: this.readProfile(),
        messages: this.readUiMessages(),
      };
      server.send(JSON.stringify(stateMsg));
      return new Response(null, { status: 101, webSocket: client });
    }

    if (url.pathname.endsWith('/state')) {
      const meta = this.readGameMeta();
      return Response.json({
        type: 'session_state',
        gameId: meta.gameId,
        sgf: meta.sgf,
        playerColor: meta.playerColor,
        profile: this.readProfile(),
        messages: this.readUiMessages(),
      } satisfies ServerToClientMessage);
    }

    return new Response('Not found', { status: 404 });
  }

  override async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    this.ensureSchema();
    let msg: ClientToServerMessage;
    try {
      const text = typeof raw === 'string' ? raw : new TextDecoder().decode(raw);
      msg = JSON.parse(text) as ClientToServerMessage;
    } catch {
      ws.send(JSON.stringify({ type: 'message_error', error: '无效的客户端消息格式' } satisfies ServerToClientMessage));
      return;
    }

    if (msg.type === 'sync_game') {
      this.ctx.storage.sql.exec(
        `INSERT INTO game_meta (id, game_id, title, sgf, player_color, updated_at)
         VALUES (1, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           game_id = excluded.game_id,
           title = excluded.title,
           sgf = excluded.sgf,
           player_color = excluded.player_color,
           updated_at = excluded.updated_at`,
        msg.gameId,
        msg.title ?? '',
        msg.sgf,
        msg.playerColor,
        Date.now(),
      );
      this.ctx.storage.sql.exec(
        'UPDATE player_profile SET current_kyu = ? WHERE id = 1',
        clampKyu(msg.currentKyu),
      );
      return;
    }

    if (msg.type === 'record_game_result') {
      const cur = this.readProfile();
      const tagMap = { ...cur.mistakeTagCounts };
      for (const tag of msg.mistakeTags ?? []) {
        tagMap[tag] = (tagMap[tag] ?? 0) + 1;
      }

      let nextKyu = cur.currentKyu;
      let wins = cur.wins;
      let losses = cur.losses;
      let streak = cur.streak;
      let bestKyu = cur.bestKyu;
      let step: 'up' | 'down' | 'same' | 'top' | 'bottom' = 'same';

      if (msg.outcome === 'win') {
        wins++;
        streak = Math.max(1, streak + 1);
        bestKyu = bestKyu === null ? cur.currentKyu : Math.min(bestKyu, cur.currentKyu);
        if (cur.currentKyu <= STRONGEST_KYU) {
          step = 'top';
        } else {
          nextKyu = clampKyu(cur.currentKyu - 1);
          step = 'up';
        }
      } else if (msg.outcome === 'loss') {
        losses++;
        streak = Math.min(-1, streak - 1);
        const heavy = Math.abs(msg.margin ?? 0) >= 25;
        if (streak <= -2 || heavy) {
          if (cur.currentKyu >= WEAKEST_KYU) {
            step = 'bottom';
          } else {
            nextKyu = clampKyu(cur.currentKyu + 1);
            streak = 0;
            step = 'down';
          }
        }
      }

      this.ctx.storage.sql.exec(
        `UPDATE player_profile
         SET current_kyu = ?, wins = ?, losses = ?, streak = ?, best_kyu = ?, mistake_tags_json = ?
         WHERE id = 1`,
        nextKyu,
        wins,
        losses,
        streak,
        bestKyu,
        JSON.stringify(tagMap),
      );

      this.broadcast({
        type: 'profile_updated',
        profile: this.readProfile(),
        levelStep: step,
      });
      return;
    }

    if (msg.type === 'ask_coach') {
      this.ctx.waitUntil(this.handleAskCoach(msg));
      return;
    }

    if (msg.type === 'tool_result') {
      if (this.pendingTool && this.pendingTool.callId === msg.callId) {
        const pending = this.pendingTool;
        this.pendingTool = null;
        this.appendLlmItem({
          type: 'function_call_output',
          call_id: msg.callId,
          output: JSON.stringify(msg.output),
        });
        this.ctx.waitUntil(
          this.runModelTurn({
            messageId: pending.messageId,
            gameId: pending.gameId,
            effort: pending.effort,
            useDeepModel: pending.useDeepModel,
          }),
        );
      }
    }
  }

  private async handleAskCoach(msg: Extract<ClientToServerMessage, { type: 'ask_coach' }>): Promise<void> {
    const meta = this.readGameMeta();
    const now = Date.now();

    // 若用户输入了自然语言追问，先记录一条用户可见气泡
    if (msg.question?.trim()) {
      const userUiMsg: ChatMessageRecord = {
        id: `u_${msg.requestId}`,
        gameId: meta.gameId,
        nodeId: msg.nodeId,
        moveNum: msg.moveNum,
        role: 'user',
        content: msg.question.trim(),
        status: 'done',
        createdAt: now,
      };
      this.ctx.storage.sql.exec(
        `INSERT OR REPLACE INTO ui_messages (id, game_id, node_id, move_num, role, content, status, demo_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
        userUiMsg.id,
        userUiMsg.gameId,
        userUiMsg.nodeId,
        userUiMsg.moveNum,
        userUiMsg.role,
        userUiMsg.content,
        userUiMsg.status,
        userUiMsg.createdAt,
      );
      this.broadcast({ type: 'message_start', message: userUiMsg });
    }

    // 仅在消息队列最尾部追加紧凑的动态载荷，严格保持历史前缀不可变
    const contextHeader = msg.switchedBranch ? `[学生已切换至棋盘第 ${msg.moveNum} 手 (nodeId=${msg.nodeId})]\n` : '';
    const turnPayload = JSON.stringify({
      mode: msg.mode,
      nodeId: msg.nodeId,
      moveNum: msg.moveNum,
      ...(msg.factSheet ? { factSheet: msg.factSheet } : {}),
      ...(msg.keyMoments ? { keyMoments: msg.keyMoments } : {}),
      ...(msg.question ? { studentQuestion: msg.question } : {}),
    });

    this.appendLlmItem({
      role: 'user',
      content: `${contextHeader}${turnPayload}`,
    });

    const assistantMsgId = `a_${msg.requestId}`;
    const assistantRecord: ChatMessageRecord = {
      id: assistantMsgId,
      gameId: meta.gameId,
      nodeId: msg.nodeId,
      moveNum: msg.moveNum,
      role: 'assistant',
      content: '',
      status: 'streaming',
      createdAt: now + 1,
    };

    this.ctx.storage.sql.exec(
      `INSERT OR REPLACE INTO ui_messages (id, game_id, node_id, move_num, role, content, status, demo_json, created_at)
       VALUES (?, ?, ?, ?, 'assistant', '', 'streaming', NULL, ?)`,
      assistantRecord.id,
      assistantRecord.gameId,
      assistantRecord.nodeId,
      assistantRecord.moveNum,
      assistantRecord.createdAt,
    );
    this.broadcast({ type: 'message_start', message: assistantRecord });

    // 单手点评使用 low 推理强度秒回；整盘复盘或追问切换至 medium 推理强度（GPT-6 不破缓存）
    const effort: ReasoningEffortLevel = msg.mode === 'move_review' ? 'low' : 'medium';
    const useDeepModel = msg.mode !== 'move_review';

    await this.runModelTurn({
      messageId: assistantMsgId,
      gameId: meta.gameId,
      effort,
      useDeepModel,
    });
  }

  private async runModelTurn(args: {
    messageId: string;
    gameId: string;
    effort: ReasoningEffortLevel;
    useDeepModel: boolean;
  }): Promise<void> {
    const apiKey = this.env.OPENAI_API_KEY;
    if (!apiKey) {
      const fallbackText =
        '尚未在 Cloudflare Worker 环境变量中配置 `OPENAI_API_KEY`。本地开发可在 `.dev.vars` 中设置 `OPENAI_API_KEY=sk-...` 后重启 Worker 即可启用 AI 围棋老师流式讲解。';
      this.ctx.storage.sql.exec(
        `UPDATE ui_messages SET content = ?, status = 'error' WHERE id = ?`,
        fallbackText,
        args.messageId,
      );
      this.broadcast({ type: 'message_error', messageId: args.messageId, error: fallbackText });
      return;
    }

    const model = args.useDeepModel
      ? this.env.OPENAI_MODEL_DEEP || 'gpt-6-luna'
      : this.env.OPENAI_MODEL_FAST || 'gpt-6-luna';
    const baseUrl = this.env.OPENAI_BASE_URL || 'https://api.openai.com/v1';

    let accumulated = '';
    const existingRow = this.ctx.storage.sql
      .exec('SELECT content FROM ui_messages WHERE id = ?', args.messageId)
      .toArray()[0] as Record<string, unknown> | undefined;
    if (existingRow?.content) {
      accumulated = String(existingRow.content);
    }

    let capturedDemo: BoardDemoInstruction | undefined;

    try {
      const history = this.readLlmHistory();
      const result = await streamOpenAiResponses({
        apiKey,
        baseUrl,
        model,
        effort: args.effort,
        promptCacheKey: `go-coach:${args.gameId}`,
        input: history,
        onTextDelta: (delta) => {
          accumulated += delta;
          this.broadcast({ type: 'message_delta', messageId: args.messageId, delta });
        },
      });

      if (result.fullText.trim()) {
        this.appendLlmItem({ role: 'assistant', content: result.fullText });
      }

      for (const fc of result.functionCalls) {
        this.appendLlmItem({
          type: 'function_call',
          call_id: fc.callId,
          name: fc.name,
          arguments: fc.argumentsJson,
        });

        let parsedArgs: any = {};
        try {
          parsedArgs = JSON.parse(fc.argumentsJson);
        } catch {
          parsedArgs = {};
        }

        if (fc.name === 'demonstrate_on_board') {
          capturedDemo = {
            fromNodeId: parsedArgs.fromNodeId,
            moves: Array.isArray(parsedArgs.moves) ? parsedArgs.moves : [],
            highlights: Array.isArray(parsedArgs.highlights) ? parsedArgs.highlights : [],
          };
          this.broadcast({
            type: 'client_tool_call',
            callId: fc.callId,
            messageId: args.messageId,
            tool: { name: 'demonstrate_on_board', args: capturedDemo },
          });
          this.appendLlmItem({
            type: 'function_call_output',
            call_id: fc.callId,
            output: '{"shown":true}',
          });
        } else if (fc.name === 'analyze_variation') {
          this.pendingTool = {
            callId: fc.callId,
            messageId: args.messageId,
            gameId: args.gameId,
            effort: args.effort,
            useDeepModel: args.useDeepModel,
          };
          this.ctx.storage.sql.exec(
            `UPDATE ui_messages SET content = ?, status = 'waiting_client_tool' WHERE id = ?`,
            accumulated,
            args.messageId,
          );
          this.broadcast({
            type: 'client_tool_call',
            callId: fc.callId,
            messageId: args.messageId,
            tool: {
              name: 'analyze_variation',
              args: {
                fromNodeId: String(parsedArgs.fromNodeId || 'root'),
                moves: Array.isArray(parsedArgs.moves) ? parsedArgs.moves.map(String) : [],
                ...(parsedArgs.reason ? { reason: String(parsedArgs.reason) } : {}),
              },
            },
          });
          return; // 挂起等待浏览器本地 KataGo 回传 tool_result
        }
      }

      // 若调用了 demonstrate_on_board 但模型尚未输出正文，自动续跑一轮生成讲解文字
      if (!accumulated.trim() && result.functionCalls.some((c) => c.name === 'demonstrate_on_board')) {
        await this.runModelTurn(args);
        return;
      }

      this.ctx.storage.sql.exec(
        `UPDATE ui_messages SET content = ?, status = 'done', demo_json = ? WHERE id = ?`,
        accumulated,
        capturedDemo ? JSON.stringify(capturedDemo) : null,
        args.messageId,
      );
      this.broadcast({
        type: 'message_done',
        messageId: args.messageId,
        content: accumulated,
        ...(capturedDemo ? { demo: capturedDemo } : {}),
      });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      this.ctx.storage.sql.exec(
        `UPDATE ui_messages SET content = ?, status = 'error' WHERE id = ?`,
        accumulated || errMsg,
        args.messageId,
      );
      this.broadcast({ type: 'message_error', messageId: args.messageId, error: errMsg });
    }
  }
}
