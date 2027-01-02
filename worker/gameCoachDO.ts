/**
 * GameCoachDO: 基于 Cloudflare Durable Objects (SQLite) 的有状态围棋教练运行时
 *
 * 职责：
 * 1. 持久化保存对局 SGF、标准级段位进度、只追加（Append-only）消息流与 LLM 上下文轨迹；
 * 2. 完全通过服务端环境变量控制走 Google Gemini (`GEMINI_API_KEY` / `GOOGLE_API_KEY`) 还是 OpenAI (`OPENAI_API_KEY`)，前端零感知；
 * 3. WebSocket Hibernation 实时广播流式讲解，iPad 锁屏断连期间后台继续收完流并落库（真·Resume）；
 * 4. 客户端工具挂起与恢复（`analyze_variation` 下发给浏览器跑本地 KataGo，回传后无缝续接对话）；
 * 5. 未配置任何云端 API Key 时降级本地确定性棋理简评；当云端 API 调用报错时，透出明确错误诊断并附带本地 KataGo 保底解析与摆图。
 */
import { DurableObject } from 'cloudflare:workers';
import type { AppLocale } from '../shared/i18n';
import type {
  ChatMessageRecord,
  ClientToServerMessage,
  CoachTriggerMode,
  ServerToClientMessage,
} from '../shared/protocol';
import { applyGameOutcomeToProfile } from '../shared/rankLadder';
import {
  type BoardDemoInstruction,
  clampKyu,
  type OpponentMode,
  type PlayerColor,
  type PlayerProfileState,
} from '../shared/types';
import { getCoachCreditCost, type LlmTokenUsage } from '../shared/credits';
import type { AuthEnv } from './auth/session';
import {
  recordUnlimitedAiUsage,
  refundAiCredits,
  reserveAiCredits,
  settleAiCredits,
} from './credits/ledger';
import type { PlayerDO } from './playerDO';
import {
  type GeminiContent,
  type GeminiPart,
  streamGeminiResponses,
} from './geminiResponses';
import {
  compactHistoricalUserPayloadJson,
  type LlmEnvVars,
  type ResolvedLlmTarget,
  resolveLlmCandidates,
  shouldFailoverToBackupProvider,
} from './llmProvider';
import { buildLocalFallbackCoachReply } from './localCoachFallback';
import { buildLocalizedErrorJson, resolveRequestLocale } from './i18n';
import {
  type ReasoningEffortLevel,
  type ResponseInputItem,
  streamOpenAiResponses,
} from './openaiResponses';

export interface WorkerEnv extends LlmEnvVars, AuthEnv {
  ASSETS: Fetcher;
  DIAGNOSTIC_LIMIT?: RateLimit;
  FEEDBACK_LIMIT?: RateLimit;
  GAME_COACH_DO: DurableObjectNamespace<GameCoachDO>;
  PLAYER_DO?: DurableObjectNamespace<PlayerDO>;
  MODEL_BUCKET?: R2Bucket;
  BROWSER?: BrowserRun;
  FAMILY_PASSCODE?: string;
  ALLOW_UNAUTHENTICATED_ACCESS?: string;
  HF_LOCAL_PROXY_PORT?: string;
  JSDELIVR_LOCAL_PROXY_PORT?: string;
  GSTATIC_LOCAL_PROXY_PORT?: string;
}

interface WsSessionMeta {
  userId?: string;
  canUseCloudAi: boolean;
  isUnlimited: boolean;
  displayName?: string;
  locale: AppLocale;
}

function readTrustedSessionMeta(request: Request): WsSessionMeta {
  const userId = request.headers.get('X-Go-Coach-User-Id')?.trim() || undefined;
  const rawCanUseAi = request.headers.get('X-Go-Coach-Can-Use-Ai');
  const canUseCloudAi = rawCanUseAi === null ? true : rawCanUseAi === '1';
  const rawUnlimited = request.headers.get('X-Go-Coach-Is-Unlimited');
  const isUnlimited = rawUnlimited === null ? true : rawUnlimited === '1';
  const rawName = request.headers.get('X-Go-Coach-Display-Name');
  let displayName: string | undefined;
  if (rawName) {
    try {
      displayName = decodeURIComponent(rawName).trim() || undefined;
    } catch {
      displayName = rawName.trim() || undefined;
    }
  }
  const locale = resolveRequestLocale(request, undefined, 'zh-CN');
  return { userId, canUseCloudAi, isUnlimited, displayName, locale };
}

const MAX_QUESTION_CHARS = 4_000;
const MAX_SGF_CHARS = 200_000;
const MAX_TOOL_TURN_DEPTH = 4;
const STALE_PENDING_MESSAGE_MS = 5 * 60_000;

function parseToolArgs(json: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(json);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // ignore malformed tool arguments
  }
  return {};
}

interface PendingClientToolState {
  provider: 'gemini' | 'openai';
  callId: string;
  rawCallId?: string;
  toolName: string;
  messageId: string;
  gameId: string;
  effort: ReasoningEffortLevel;
  useDeepModel: boolean;
  locale: AppLocale;
  previousResponseId: string | null;
  priorOutputs: ResponseInputItem[];
  geminiBaseContents?: GeminiContent[];
  geminiPriorResponseParts?: GeminiPart[];
  fallbackReply?: { text: string; demo?: BoardDemoInstruction };
  creditUserId?: string;
  creditMode?: CoachTriggerMode;
  creditIsUnlimited?: boolean;
  creditReservedMessageId?: string;
}

export class GameCoachDO extends DurableObject<WorkerEnv> {
  private initialized = false;
  private pendingTool: PendingClientToolState | null = null;
  private wsMetaFallback = new WeakMap<WebSocket, WsSessionMeta>();

  private setWsMeta(ws: WebSocket, meta: WsSessionMeta): void {
    this.wsMetaFallback.set(ws, meta);
    try {
      (ws as unknown as { serializeAttachment?: (v: unknown) => void }).serializeAttachment?.(meta);
    } catch {
      // ignore in unit test mocks
    }
  }

  private getWsMeta(ws: WebSocket): WsSessionMeta {
    try {
      const attached = (
        ws as unknown as { deserializeAttachment?: () => unknown }
      ).deserializeAttachment?.();
      if (attached && typeof attached === 'object' && 'canUseCloudAi' in attached) {
        return attached as WsSessionMeta;
      }
    } catch {
      // ignore in unit test mocks
    }
    return this.wsMetaFallback.get(ws) ?? { canUseCloudAi: true, isUnlimited: true, locale: 'zh-CN' };
  }

  private hasApiKey(): boolean {
    return resolveLlmCandidates(this.env, false).length > 0;
  }

  private ensureSchema(): void {
    if (this.initialized) return;
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS game_meta (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        game_id TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT '',
        sgf TEXT NOT NULL DEFAULT '(;GM[1]FF[4]SZ[19]KM[7.5]RU[Chinese])',
        player_color TEXT NOT NULL DEFAULT 'black',
        opponent_mode TEXT NOT NULL DEFAULT 'ai',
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

      CREATE TABLE IF NOT EXISTS pending_tool (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        call_id TEXT NOT NULL,
        state_json TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
    `);

    this.ctx.storage.sql.exec(
      `DELETE FROM ui_messages WHERE status = 'error' AND content LIKE '尚未在 Cloudflare Worker 环境变量中配置%'`,
    );

    const gameMetaCols = this.ctx.storage.sql
      .exec('PRAGMA table_info(game_meta)')
      .toArray() as Array<Record<string, unknown>>;
    if (!gameMetaCols.some((c) => String(c.name) === 'opponent_mode')) {
      this.ctx.storage.sql.exec(
        `ALTER TABLE game_meta ADD COLUMN opponent_mode TEXT NOT NULL DEFAULT 'ai'`,
      );
    }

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

  private readGameMeta(): {
    gameId: string;
    sgf: string;
    playerColor: PlayerColor;
    opponentMode: OpponentMode;
  } {
    this.ensureSchema();
    const row = this.ctx.storage.sql
      .exec('SELECT game_id, sgf, player_color, opponent_mode FROM game_meta WHERE id = 1')
      .toArray()[0] as Record<string, unknown> | undefined;
    return {
      gameId: String(row?.game_id ?? 'default'),
      sgf: String(row?.sgf ?? '(;GM[1]FF[4]SZ[19]KM[7.5]RU[Chinese])'),
      playerColor: row?.player_color === 'white' ? 'white' : 'black',
      opponentMode: row?.opponent_mode === 'human' ? 'human' : 'ai',
    };
  }

  private savePendingTool(state: PendingClientToolState): void {
    this.ensureSchema();
    this.pendingTool = state;
    this.ctx.storage.sql.exec(
      `INSERT INTO pending_tool (id, call_id, state_json, created_at)
       VALUES (1, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         call_id = excluded.call_id,
         state_json = excluded.state_json,
         created_at = excluded.created_at`,
      state.callId,
      JSON.stringify(state),
      Date.now(),
    );
  }

  private loadPendingTool(): PendingClientToolState | null {
    this.ensureSchema();
    if (this.pendingTool) return this.pendingTool;
    const row = this.ctx.storage.sql
      .exec('SELECT state_json FROM pending_tool WHERE id = 1')
      .toArray()[0] as Record<string, unknown> | undefined;
    if (!row?.state_json) return null;
    try {
      const parsed = JSON.parse(String(row.state_json)) as PendingClientToolState;
      if (parsed && typeof parsed.callId === 'string' && typeof parsed.messageId === 'string') {
        this.pendingTool = parsed;
        return parsed;
      }
    } catch {
      this.clearPendingTool();
    }
    return null;
  }

  private clearPendingTool(): void {
    this.ensureSchema();
    this.pendingTool = null;
    this.ctx.storage.sql.exec('DELETE FROM pending_tool WHERE id = 1');
  }

  private readUiMessages(): ChatMessageRecord[] {
    this.ensureSchema();
    const activePending = this.loadPendingTool();
    const staleBefore = Date.now() - STALE_PENDING_MESSAGE_MS;
    if (activePending) {
      this.ctx.storage.sql.exec(
        `UPDATE ui_messages
         SET status = 'error',
             content = CASE
               WHEN content = '' THEN '⚠️ 上一次回复已超时中断，请重新提问。'
               ELSE content || char(10) || char(10) || '⚠️ 上一次回复已超时中断。'
             END
         WHERE status IN ('streaming', 'waiting_client_tool')
           AND created_at < ?
           AND id != ?`,
        staleBefore,
        activePending.messageId,
      );
    } else {
      this.ctx.storage.sql.exec(
        `UPDATE ui_messages
         SET status = 'error',
             content = CASE
               WHEN content = '' THEN '⚠️ 上一次回复已超时中断，请重新提问。'
               ELSE content || char(10) || char(10) || '⚠️ 上一次回复已超时中断。'
             END
         WHERE status IN ('streaming', 'waiting_client_tool')
           AND created_at < ?`,
        staleBefore,
      );
    }

    const rows = this.ctx.storage.sql
      .exec(
        `SELECT id, game_id, node_id, move_num, role, content, status, demo_json, created_at
         FROM (
           SELECT id, game_id, node_id, move_num, role, content, status, demo_json, created_at
           FROM ui_messages
           ORDER BY created_at DESC
           LIMIT 200
         )
         ORDER BY created_at ASC`,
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
    // 倒序取最近 12 条再反转为时间正序，修复超过上限后丢失最新提问的问题，并对非最新轮的旧大体积 JSON 瘦身
    const rows = this.ctx.storage.sql
      .exec('SELECT item_json FROM llm_items ORDER BY seq DESC LIMIT 12')
      .toArray()
      .reverse() as Array<Record<string, unknown>>;

    const rawItems = rows.map((r) => JSON.parse(String(r.item_json)) as ResponseInputItem);
    let latestUserIdx = -1;
    for (let i = rawItems.length - 1; i >= 0; i--) {
      const it = rawItems[i];
      if (it && 'role' in it && it.role === 'user') {
        latestUserIdx = i;
        break;
      }
    }

    return rawItems.map((it, idx) => {
      if (idx !== latestUserIdx && 'role' in it && it.role === 'user') {
        return {
          role: 'user',
          content: compactHistoricalUserPayloadJson(it.content),
        };
      }
      return it;
    });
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

    const wsMeta = readTrustedSessionMeta(request);

    if (request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
      this.ctx.acceptWebSocket(server);
      this.setWsMeta(server, wsMeta);

      const meta = this.readGameMeta();
      const stateMsg: ServerToClientMessage = {
        type: 'session_state',
        gameId: meta.gameId,
        sgf: meta.sgf,
        playerColor: meta.playerColor,
        opponentMode: meta.opponentMode,
        profile: this.readProfile(),
        messages: this.readUiMessages(),
        llmConfigured: wsMeta.canUseCloudAi && this.hasApiKey(),
        ...(!wsMeta.canUseCloudAi ? { aiAccessDenied: true } : {}),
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
        opponentMode: meta.opponentMode,
        profile: this.readProfile(),
        messages: this.readUiMessages(),
        llmConfigured: wsMeta.canUseCloudAi && this.hasApiKey(),
        ...(!wsMeta.canUseCloudAi ? { aiAccessDenied: true } : {}),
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
      if (typeof msg.gameId !== 'string' || typeof msg.sgf !== 'string' || msg.sgf.length > MAX_SGF_CHARS) {
        ws.send(JSON.stringify({ type: 'message_error', error: '棋谱数据格式无效或超过长度上限' } satisfies ServerToClientMessage));
        return;
      }
      const opponentMode: OpponentMode = msg.opponentMode === 'human' ? 'human' : 'ai';
      this.ctx.storage.sql.exec(
        `INSERT INTO game_meta (id, game_id, title, sgf, player_color, opponent_mode, updated_at)
         VALUES (1, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           game_id = excluded.game_id,
           title = excluded.title,
           sgf = excluded.sgf,
           player_color = excluded.player_color,
           opponent_mode = excluded.opponent_mode,
           updated_at = excluded.updated_at`,
        msg.gameId,
        msg.title ?? '',
        msg.sgf,
        msg.playerColor,
        opponentMode,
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
      const { next, step } = applyGameOutcomeToProfile(cur, msg.outcome, {
        marginAbs: msg.margin !== undefined ? Math.abs(msg.margin) : undefined,
        mistakeTags: msg.mistakeTags,
      });

      this.ctx.storage.sql.exec(
        `UPDATE player_profile
         SET current_kyu = ?, wins = ?, losses = ?, streak = ?, best_kyu = ?, mistake_tags_json = ?
         WHERE id = 1`,
        next.currentKyu,
        next.wins,
        next.losses,
        next.streak,
        next.bestKyu,
        JSON.stringify(next.mistakeTagCounts),
      );

      this.broadcast({
        type: 'profile_updated',
        profile: this.readProfile(),
        levelStep: step,
      });
      return;
    }

    if (msg.type === 'ask_coach') {
      if (typeof msg.question === 'string' && msg.question.length > MAX_QUESTION_CHARS) {
        ws.send(JSON.stringify({ type: 'message_error', error: '提问内容过长（最多 4000 字）' } satisfies ServerToClientMessage));
        return;
      }
      if (typeof msg.requestId !== 'string' || typeof msg.nodeId !== 'string') {
        ws.send(JSON.stringify({ type: 'message_error', error: '提问参数不完整' } satisfies ServerToClientMessage));
        return;
      }
      this.ctx.waitUntil(this.handleAskCoach(msg, this.getWsMeta(ws)));
      return;
    }

    if (msg.type === 'tool_result') {
      const activePending = this.loadPendingTool();
      if (activePending && activePending.callId === msg.callId) {
        const pending = activePending;
        this.clearPendingTool();
        const available = resolveLlmCandidates(this.env, pending.useDeepModel);
        const target =
          available.find((c) => c.provider === pending.provider) ?? available[0];
        if (!target) {
          const errText = '⚠️ 云端老师密钥不可用，无法续接工具结果。';
          this.ctx.storage.sql.exec(
            `UPDATE ui_messages SET content = CASE WHEN content = '' THEN ? ELSE content || char(10) || ? END, status = 'error' WHERE id = ?`,
            errText,
            errText,
            pending.messageId,
          );
          this.broadcast({ type: 'message_error', messageId: pending.messageId, error: errText });
          return;
        }

        if (pending.provider === 'gemini') {
          const structuredResponse: Record<string, unknown> =
            msg.output && typeof msg.output === 'object' && !Array.isArray(msg.output)
              ? (msg.output as Record<string, unknown>)
              : { result: msg.output };

          const fnRespPart: GeminiPart = {
            functionResponse: {
              name: pending.toolName,
              ...(pending.rawCallId ? { id: pending.rawCallId } : {}),
              response: structuredResponse,
            },
          };

          const nextGeminiContents: GeminiContent[] = [
            ...(pending.geminiBaseContents ?? []),
            {
              role: 'user',
              parts: [...(pending.geminiPriorResponseParts ?? []), fnRespPart],
            },
          ];

          this.ctx.waitUntil(
            this.runModelTurn({
              candidates: [target],
              messageId: pending.messageId,
              gameId: pending.gameId,
              effort: pending.effort,
              useDeepModel: pending.useDeepModel,
              locale: pending.locale ?? 'zh-CN',
              geminiContinuationContents: nextGeminiContents,
              fallbackReply: pending.fallbackReply,
              creditUserId: pending.creditUserId,
              creditMode: pending.creditMode,
              creditIsUnlimited: pending.creditIsUnlimited,
              creditReservedMessageId: pending.creditReservedMessageId,
              depth: 1,
            }),
          );
        } else {
          const toolOutputItem: ResponseInputItem = {
            type: 'function_call_output',
            call_id: msg.callId,
            output: JSON.stringify(msg.output),
          };
          this.ctx.waitUntil(
            this.runModelTurn({
              candidates: [target],
              messageId: pending.messageId,
              gameId: pending.gameId,
              effort: pending.effort,
              useDeepModel: pending.useDeepModel,
              locale: pending.locale ?? 'zh-CN',
              previousResponseId: pending.previousResponseId,
              continuationItems: [...pending.priorOutputs, toolOutputItem],
              fallbackReply: pending.fallbackReply,
              creditUserId: pending.creditUserId,
              creditMode: pending.creditMode,
              creditIsUnlimited: pending.creditIsUnlimited,
              creditReservedMessageId: pending.creditReservedMessageId,
              depth: 1,
            }),
          );
        }
      }
    }
  }

  private resolveEffortForTurn(mode: CoachTriggerMode): ReasoningEffortLevel {
    const raw = (this.env.LLM_REASONING_EFFORT ?? '').trim().toLowerCase();
    if (raw === 'none' || raw === 'low' || raw === 'medium' || raw === 'high') {
      return raw;
    }
    // 整盘深度复盘需要更充裕的棋理整合推演；单手与自由追问默认 low 保障首字低延迟
    if (mode === 'game_summary') {
      return 'medium';
    }
    return 'low';
  }

  private async handleAskCoach(
    msg: Extract<ClientToServerMessage, { type: 'ask_coach' }>,
    wsMeta: WsSessionMeta = { canUseCloudAi: true, isUnlimited: true, locale: 'zh-CN' },
  ): Promise<void> {
    const locale: AppLocale = msg.locale ?? wsMeta.locale ?? 'zh-CN';
    const effort: ReasoningEffortLevel = this.resolveEffortForTurn(msg.mode);
    const useDeepModel = msg.mode !== 'move_review';
    const candidates = wsMeta.canUseCloudAi ? resolveLlmCandidates(this.env, useDeepModel) : [];
    const apiKeyConfigured = wsMeta.canUseCloudAi && candidates.length > 0;
    const playerDisplayName =
      (wsMeta.displayName || msg.playerDisplayName || '').trim() || undefined;

    if (!apiKeyConfigured && msg.autoTriggered) {
      return;
    }

    const meta = this.readGameMeta();
    const now = Date.now();

    if (msg.question?.trim() || msg.boardSelection) {
      const shownQuestion = (msg.displayQuestion ?? msg.question ?? '').trim();
      const bubbleContent = msg.boardSelection
        ? `[圈选：${msg.boardSelection.summaryZh}]${shownQuestion ? `\n${shownQuestion}` : ''}`
        : shownQuestion;
      const selectionDemo: BoardDemoInstruction | undefined = msg.boardSelection
        ? {
            fromNodeId: msg.nodeId,
            moves: [],
            highlights: msg.boardSelection.selectedCoords.slice(0, 24).map((coord, idx) => ({
              coord,
              tone: 'focus' as const,
              ...(msg.boardSelection?.labeledPoints?.[idx]
                ? { label: msg.boardSelection.labeledPoints[idx]!.label }
                : {}),
            })),
          }
        : undefined;

      const userUiMsg: ChatMessageRecord = {
        id: `u_${msg.requestId}`,
        gameId: meta.gameId,
        nodeId: msg.nodeId,
        moveNum: msg.moveNum,
        role: 'user',
        content: bubbleContent,
        status: 'done',
        ...(selectionDemo ? { demo: selectionDemo } : {}),
        createdAt: now,
      };
      this.ctx.storage.sql.exec(
        `INSERT OR REPLACE INTO ui_messages (id, game_id, node_id, move_num, role, content, status, demo_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        userUiMsg.id,
        userUiMsg.gameId,
        userUiMsg.nodeId,
        userUiMsg.moveNum,
        userUiMsg.role,
        userUiMsg.content,
        userUiMsg.status,
        selectionDemo ? JSON.stringify(selectionDemo) : null,
        userUiMsg.createdAt,
      );
      this.broadcast({ type: 'message_start', message: userUiMsg });
    }

    const assistantMsgId = `a_${msg.requestId}`;
    const localReply = buildLocalFallbackCoachReply(msg, playerDisplayName, locale);

    // 积分预扣（普通登录用户且绑定 D1 且配置了云端 LLM 时启用两阶段扣费）
    let creditReservedMessageId: string | undefined;
    const shouldBillCredits = Boolean(
      apiKeyConfigured && this.env.DB && wsMeta.userId && !wsMeta.isUnlimited,
    );
    if (shouldBillCredits && this.env.DB && wsMeta.userId) {
      const cost = getCoachCreditCost(msg.mode);
      const resv = await reserveAiCredits(this.env.DB, {
        messageId: assistantMsgId,
        userId: wsMeta.userId,
        mode: msg.mode,
        amount: cost,
      });
      if (!resv.ok) {
        if (msg.autoTriggered) return;
        const content = `${localReply.text}\n\n（当前积分不足：本操作需 ${cost} 点，当前可用 ${resv.available} 点。可在右上角「账号 → 积分与兑换」输入兑换码后使用云端 AI 讲评）`;
        const localRecord: ChatMessageRecord = {
          id: assistantMsgId,
          gameId: meta.gameId,
          nodeId: msg.nodeId,
          moveNum: msg.moveNum,
          role: 'assistant',
          content,
          status: 'done',
          ...(localReply.demo ? { demo: localReply.demo } : {}),
          createdAt: now + 1,
        };
        this.ctx.storage.sql.exec(
          `INSERT OR REPLACE INTO ui_messages (id, game_id, node_id, move_num, role, content, status, demo_json, created_at)
           VALUES (?, ?, ?, ?, 'assistant', ?, 'done', ?, ?)`,
          localRecord.id,
          localRecord.gameId,
          localRecord.nodeId,
          localRecord.moveNum,
          localRecord.content,
          localReply.demo ? JSON.stringify(localReply.demo) : null,
          localRecord.createdAt,
        );
        this.broadcast({ type: 'message_start', message: localRecord });
        this.broadcast({
          type: 'message_done',
          messageId: assistantMsgId,
          content,
          ...(localReply.demo ? { demo: localReply.demo } : {}),
        });
        this.broadcast({
          type: 'message_error',
          error: buildLocalizedErrorJson(locale, 'insufficient_credits', {
            cost,
            available: resv.available,
          }).error,
          insufficientCredits: true,
        });
        this.broadcast({
          type: 'credits_updated',
          available: resv.available,
          isUnlimited: false,
        });
        return;
      }
      creditReservedMessageId = assistantMsgId;
      this.broadcast({
        type: 'credits_updated',
        available: resv.available,
        isUnlimited: false,
      });
    }

    if (!apiKeyConfigured) {
      const content = !wsMeta.canUseCloudAi
        ? `${localReply.text}\n\n（${buildLocalizedErrorJson(locale, 'cloud_ai_invited_only').error}）`
        : localReply.text;
      const localRecord: ChatMessageRecord = {
        id: assistantMsgId,
        gameId: meta.gameId,
        nodeId: msg.nodeId,
        moveNum: msg.moveNum,
        role: 'assistant',
        content,
        status: 'done',
        ...(localReply.demo ? { demo: localReply.demo } : {}),
        createdAt: now + 1,
      };
      this.ctx.storage.sql.exec(
        `INSERT OR REPLACE INTO ui_messages (id, game_id, node_id, move_num, role, content, status, demo_json, created_at)
         VALUES (?, ?, ?, ?, 'assistant', ?, 'done', ?, ?)`,
        localRecord.id,
        localRecord.gameId,
        localRecord.nodeId,
        localRecord.moveNum,
        localRecord.content,
        localReply.demo ? JSON.stringify(localReply.demo) : null,
        localRecord.createdAt,
      );
      this.broadcast({ type: 'message_start', message: localRecord });
      this.broadcast({
        type: 'message_done',
        messageId: assistantMsgId,
        content,
        ...(localReply.demo ? { demo: localReply.demo } : {}),
      });
      return;
    }

    const contextHeader = msg.switchedBranch ? `[学生已切换至棋盘第 ${msg.moveNum} 手 (nodeId=${msg.nodeId})]\n` : '';
    const turnPayload = JSON.stringify({
      mode: msg.mode,
      locale,
      nodeId: msg.nodeId,
      moveNum: msg.moveNum,
      ...(msg.ruleset ? { ruleset: msg.ruleset } : {}),
      ...(typeof msg.komi === 'number' ? { komi: msg.komi } : {}),
      ...(typeof msg.handicap === 'number' ? { handicap: msg.handicap } : {}),
      ...(typeof msg.handicapBonus === 'number' ? { handicapBonus: msg.handicapBonus } : {}),
      ...(playerDisplayName ? { playerDisplayName } : {}),
      ...(msg.factSheet ? { factSheet: msg.factSheet } : {}),
      ...(msg.keyMoments ? { keyMoments: msg.keyMoments } : {}),
      ...(msg.gameOverview ? { gameOverview: msg.gameOverview } : {}),
      ...(msg.boardSelection ? { boardSelection: msg.boardSelection } : {}),
      ...(msg.question ? { studentQuestion: msg.question } : {}),
    });

    this.appendLlmItem({
      role: 'user',
      content: `${contextHeader}${turnPayload}`,
    });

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

    await this.runModelTurn({
      candidates,
      messageId: assistantMsgId,
      gameId: meta.gameId,
      effort,
      useDeepModel,
      locale,
      fallbackReply: localReply,
      creditUserId: wsMeta.userId,
      creditMode: msg.mode,
      creditIsUnlimited: wsMeta.isUnlimited,
      creditReservedMessageId,
    });
  }

  private async runModelTurn(args: {
    candidates: ResolvedLlmTarget[];
    messageId: string;
    gameId: string;
    effort: ReasoningEffortLevel;
    useDeepModel: boolean;
    locale: AppLocale;
    previousResponseId?: string | null;
    continuationItems?: ResponseInputItem[];
    geminiContinuationContents?: GeminiContent[];
    fallbackReply?: { text: string; demo?: BoardDemoInstruction };
    creditUserId?: string;
    creditMode?: CoachTriggerMode;
    creditIsUnlimited?: boolean;
    creditReservedMessageId?: string;
    depth?: number;
  }): Promise<void> {
    const depth = args.depth ?? 0;
    const target = args.candidates[0];
    if (!target) return;

    let accumulated = '';
    const existingRow = this.ctx.storage.sql
      .exec('SELECT content FROM ui_messages WHERE id = ?', args.messageId)
      .toArray()[0] as Record<string, unknown> | undefined;
    if (existingRow?.content) {
      accumulated = String(existingRow.content);
    }
    const initialLen = accumulated.length;

    let capturedDemo: BoardDemoInstruction | undefined;
    let capturedUsage: LlmTokenUsage | undefined;

    try {
      if (target.provider === 'gemini') {
        const result = await streamGeminiResponses({
          apiKey: target.apiKey,
          baseUrl: target.baseUrl,
          model: target.model,
          effort: args.effort,
          locale: args.locale,
          input: this.readLlmHistory(),
          continuationContents: args.geminiContinuationContents,
          onTextDelta: (delta) => {
            accumulated += delta;
            this.broadcast({ type: 'message_delta', messageId: args.messageId, delta });
          },
        });

        if (result.usage) capturedUsage = result.usage;

        if (result.fullText.trim()) {
          this.appendLlmItem({ role: 'assistant', content: result.fullText });
        }

        const modelTurnContent: GeminiContent = {
          role: 'model',
          parts: result.rawModelParts,
        };
        const immediateResponseParts: GeminiPart[] = [];

        for (const fc of result.functionCalls) {
          const parsedArgs = parseToolArgs(fc.argumentsJson);

          if (fc.name === 'demonstrate_on_board') {
            capturedDemo = {
              fromNodeId: typeof parsedArgs.fromNodeId === 'string' ? parsedArgs.fromNodeId : undefined,
              moves: Array.isArray(parsedArgs.moves) ? parsedArgs.moves : [],
              highlights: Array.isArray(parsedArgs.highlights) ? parsedArgs.highlights : [],
            };
            this.broadcast({
              type: 'client_tool_call',
              callId: fc.callId,
              messageId: args.messageId,
              tool: { name: 'demonstrate_on_board', args: capturedDemo },
            });
            immediateResponseParts.push({
              functionResponse: {
                name: 'demonstrate_on_board',
                ...(fc.rawId ? { id: fc.rawId } : {}),
                response: { shown: true },
              },
            });
          } else if (fc.name === 'analyze_variation') {
            this.savePendingTool({
              provider: 'gemini',
              callId: fc.callId,
              ...(fc.rawId ? { rawCallId: fc.rawId } : {}),
              toolName: 'analyze_variation',
              messageId: args.messageId,
              gameId: args.gameId,
              effort: args.effort,
              useDeepModel: args.useDeepModel,
              locale: args.locale,
              previousResponseId: null,
              priorOutputs: [],
              geminiBaseContents: [...result.requestContents, modelTurnContent],
              geminiPriorResponseParts: immediateResponseParts,
              fallbackReply: args.fallbackReply,
              creditUserId: args.creditUserId,
              creditMode: args.creditMode,
              creditIsUnlimited: args.creditIsUnlimited,
              creditReservedMessageId: args.creditReservedMessageId,
            });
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
            return;
          }
        }

        if (!accumulated.trim() && immediateResponseParts.length > 0 && depth < MAX_TOOL_TURN_DEPTH) {
          await this.runModelTurn({
            ...args,
            effort: 'low',
            depth: depth + 1,
            candidates: [target],
            geminiContinuationContents: [
              ...result.requestContents,
              modelTurnContent,
              { role: 'user', parts: immediateResponseParts },
            ],
          });
          return;
        }
      } else {
        const inputItems =
          args.previousResponseId && args.continuationItems
            ? args.continuationItems
            : this.readLlmHistory();
        const result = await streamOpenAiResponses({
          apiKey: target.apiKey,
          baseUrl: target.baseUrl,
          model: target.model,
          effort: args.effort,
          locale: args.locale,
          promptCacheKey: `go-coach:${args.locale}:${args.gameId}`,
          previousResponseId: args.previousResponseId,
          input: inputItems,
          onTextDelta: (delta) => {
            accumulated += delta;
            this.broadcast({ type: 'message_delta', messageId: args.messageId, delta });
          },
        });

        if (result.usage) capturedUsage = result.usage;

        if (result.fullText.trim()) {
          this.appendLlmItem({ role: 'assistant', content: result.fullText });
        }

        const immediateOutputs: ResponseInputItem[] = [];

        for (const fc of result.functionCalls) {
          const parsedArgs = parseToolArgs(fc.argumentsJson);

          if (fc.name === 'demonstrate_on_board') {
            capturedDemo = {
              fromNodeId: typeof parsedArgs.fromNodeId === 'string' ? parsedArgs.fromNodeId : undefined,
              moves: Array.isArray(parsedArgs.moves) ? parsedArgs.moves : [],
              highlights: Array.isArray(parsedArgs.highlights) ? parsedArgs.highlights : [],
            };
            this.broadcast({
              type: 'client_tool_call',
              callId: fc.callId,
              messageId: args.messageId,
              tool: { name: 'demonstrate_on_board', args: capturedDemo },
            });
            immediateOutputs.push({
              type: 'function_call_output',
              call_id: fc.callId,
              output: '{"shown":true}',
            });
          } else if (fc.name === 'analyze_variation') {
            this.savePendingTool({
              provider: 'openai',
              callId: fc.callId,
              toolName: 'analyze_variation',
              messageId: args.messageId,
              gameId: args.gameId,
              effort: args.effort,
              useDeepModel: args.useDeepModel,
              locale: args.locale,
              previousResponseId: result.responseId,
              priorOutputs: immediateOutputs,
              fallbackReply: args.fallbackReply,
              creditUserId: args.creditUserId,
              creditMode: args.creditMode,
              creditIsUnlimited: args.creditIsUnlimited,
              creditReservedMessageId: args.creditReservedMessageId,
            });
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
            return;
          }
        }

        if (
          !accumulated.trim() &&
          immediateOutputs.length > 0 &&
          result.responseId &&
          depth < MAX_TOOL_TURN_DEPTH
        ) {
          await this.runModelTurn({
            ...args,
            effort: 'low',
            depth: depth + 1,
            candidates: [target],
            previousResponseId: result.responseId,
            continuationItems: immediateOutputs,
          });
          return;
        }
      }

      if (!accumulated.trim() && args.fallbackReply) {
        accumulated = args.fallbackReply.text;
        capturedDemo = capturedDemo ?? args.fallbackReply.demo;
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

      if (this.env.DB && args.creditReservedMessageId) {
        const settled = await settleAiCredits(this.env.DB, {
          messageId: args.creditReservedMessageId,
          usage: capturedUsage,
        });
        if (settled.available !== null) {
          this.broadcast({
            type: 'credits_updated',
            available: settled.available,
            isUnlimited: false,
          });
        }
      } else if (this.env.DB && args.creditUserId && args.creditIsUnlimited && args.creditMode) {
        await recordUnlimitedAiUsage(this.env.DB, {
          userId: args.creditUserId,
          messageId: args.messageId,
          mode: args.creditMode,
          usage: capturedUsage,
        });
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);

      // 若尚未吐出任何增量文本且存在已配置的备选大模型引擎，自动无缝灾备切换
      if (
        accumulated.length === initialLen &&
        args.candidates.length > 1 &&
        shouldFailoverToBackupProvider(errMsg)
      ) {
        await this.runModelTurn({
          ...args,
          candidates: args.candidates.slice(1),
          previousResponseId: undefined,
          continuationItems: undefined,
          geminiContinuationContents: undefined,
        });
        return;
      }

      const fallbackBlock =
        !accumulated.trim() && args.fallbackReply
          ? `\n\n【本地 KataGo b18 保底复盘解析】\n${args.fallbackReply.text}`
          : '';
      const finalErrorContent = accumulated.trim()
        ? `${accumulated}\n\n⚠️ 云端流中断：${errMsg}`
        : `⚠️ 云端老师请求异常：${errMsg}${fallbackBlock}`;
      const fallbackDemo = args.fallbackReply?.demo;

      this.ctx.storage.sql.exec(
        `UPDATE ui_messages SET content = ?, status = 'error', demo_json = ? WHERE id = ?`,
        finalErrorContent,
        fallbackDemo ? JSON.stringify(fallbackDemo) : null,
        args.messageId,
      );
      if (fallbackDemo) {
        this.broadcast({
          type: 'client_tool_call',
          callId: `fallback_${Date.now()}`,
          messageId: args.messageId,
          tool: { name: 'demonstrate_on_board', args: fallbackDemo },
        });
      }
      this.broadcast({
        type: 'message_error',
        messageId: args.messageId,
        error: finalErrorContent,
      });

      if (this.env.DB && args.creditReservedMessageId) {
        const refunded = await refundAiCredits(this.env.DB, {
          messageId: args.creditReservedMessageId,
          reason: errMsg.slice(0, 200),
        });
        if (refunded.available !== null) {
          this.broadcast({
            type: 'credits_updated',
            available: refunded.available,
            isUnlimited: false,
          });
        }
      }
    }
  }
}
