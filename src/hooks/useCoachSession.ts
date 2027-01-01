/**
 * 云端 GameCoachDO WebSocket 会话管理、自动断线重连（Resume）与客户端本地 KataGo 工具桥
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ChatMessageRecord,
  ClientToolCallPayload,
  ClientToServerMessage,
  CoachTriggerMode,
  ServerToClientMessage,
} from '../../shared/protocol';
import type {
  BoardDemoInstruction,
  BoardSelectionContext,
  GameReviewOverview,
  KeyMomentItem,
  MoveFactSheet,
  OpponentMode,
  PlayerColor,
  PlayerProfileState,
} from '../../shared/types';
import type { AppLocale } from '../../shared/i18n';
import type { GoRuleset } from '../../shared/rules';
import { loadLocalPlayerProfile, saveLocalPlayerProfile } from '../core/gameRouter';
import { getActiveLocale, i18n } from '../i18n';

export interface UseCoachSessionOptions {
  gameId: string;
  passcode: string;
  authSessionKey?: string;
  playerDisplayName?: string;
  onCreditsUpdated?: (available: number, isUnlimited: boolean) => void;
  onSocketReadyForGame?: (gameId: string) => void;
  onRemoteSessionHydrate?: (data: {
    gameId: string;
    sgf: string;
    playerColor: PlayerColor;
    opponentMode?: OpponentMode;
    profile: PlayerProfileState;
  }) => void;
  onBoardDemo?: (demo: BoardDemoInstruction, fallbackMoveNum?: number) => void;
  onAnalyzeVariationTool?: (args: { fromNodeId: string; moves: string[]; reason?: string }) => Promise<unknown>;
  onAssistantMessageComplete?: (msg: ChatMessageRecord) => void;
}

function resolveWsEndpoint(gameId: string, passcode: string): string {
  const explicitBase = (import.meta as any).env?.VITE_WORKER_ORIGIN as string | undefined;
  let wsOrigin: string;
  if (explicitBase) {
    wsOrigin = explicitBase.replace(/^http/, 'ws').replace(/\/+$/, '');
  } else if (typeof window !== 'undefined' && window.location.port === '5173') {
    wsOrigin = `ws://${window.location.hostname}:8787`;
  } else if (typeof window !== 'undefined') {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    wsOrigin = `${proto}//${window.location.host}`;
  } else {
    wsOrigin = 'ws://localhost:8787';
  }
  const qs = passcode.trim() ? `?passcode=${encodeURIComponent(passcode.trim())}` : '';
  return `${wsOrigin}/api/session/${encodeURIComponent(gameId)}/ws${qs}`;
}

function resolveStateEndpoint(gameId: string, passcode: string): string {
  const explicitBase = (import.meta as { env?: { VITE_WORKER_ORIGIN?: string } }).env
    ?.VITE_WORKER_ORIGIN;
  let httpOrigin: string;
  if (explicitBase) {
    httpOrigin = explicitBase.replace(/\/+$/, '');
  } else if (typeof window !== 'undefined' && window.location.port === '5173') {
    httpOrigin = `http://${window.location.hostname}:8787`;
  } else if (typeof window !== 'undefined') {
    httpOrigin = window.location.origin;
  } else {
    httpOrigin = 'http://localhost:8787';
  }
  const qs = passcode.trim() ? `?passcode=${encodeURIComponent(passcode.trim())}` : '';
  return `${httpOrigin}/api/session/${encodeURIComponent(gameId)}/state${qs}`;
}

export function useCoachSession(opts: UseCoachSessionOptions) {
  const [connected, setConnected] = useState(false);
  const [llmConfigured, setLlmConfigured] = useState(false);
  const [authRequired, setAuthRequired] = useState(false);
  const [aiAccessDenied, setAiAccessDenied] = useState(false);
  const [insufficientCredits, setInsufficientCredits] = useState(false);
  const [messages, setMessages] = useState<ChatMessageRecord[]>([]);
  const [profile, setProfileState] = useState<PlayerProfileState>(() => loadLocalPlayerProfile(15));
  const profileRef = useRef<PlayerProfileState>(profile);
  const [levelBanner, setLevelBanner] = useState<'up' | 'down' | null>(null);
  const [runningToolLabel, setRunningToolLabel] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const activeGameIdRef = useRef<string>(opts.gameId);
  activeGameIdRef.current = opts.gameId;
  const reconnectTimerRef = useRef<number | null>(null);
  const levelBannerTimerRef = useRef<number | null>(null);
  const lastAskModeRef = useRef<CoachTriggerMode | null>(null);
  const lastAskMoveNumRef = useRef<number | undefined>(undefined);
  const messageMoveNumRef = useRef<Map<string, number>>(new Map());
  const activeAssistantMoveNumRef = useRef<number | undefined>(undefined);
  const callbacksRef = useRef(opts);
  callbacksRef.current = opts;

  const setProfile = useCallback(
    (updater: PlayerProfileState | ((prev: PlayerProfileState) => PlayerProfileState)) => {
      const next = typeof updater === 'function' ? updater(profileRef.current) : updater;
      profileRef.current = next;
      saveLocalPlayerProfile(next);
      setProfileState(next);
    },
    [],
  );

  const triggerLevelBanner = useCallback((step: 'up' | 'down') => {
    setLevelBanner(step);
    if (levelBannerTimerRef.current !== null) {
      window.clearTimeout(levelBannerTimerRef.current);
    }
    levelBannerTimerRef.current = window.setTimeout(() => {
      levelBannerTimerRef.current = null;
      setLevelBanner(null);
    }, 4000);
  }, []);

  useEffect(() => {
    return () => {
      if (levelBannerTimerRef.current !== null) {
        window.clearTimeout(levelBannerTimerRef.current);
        levelBannerTimerRef.current = null;
      }
    };
  }, []);

  const sendRaw = useCallback((msg: ClientToServerMessage): boolean => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    ws.send(JSON.stringify(msg));
    return true;
  }, []);

  useEffect(() => {
    let disposed = false;
    let attempt = 0;
    let authBlocked = false;
    const boundGameId = opts.gameId;
    setConnected(false);
    setAuthRequired(false);
    setAiAccessDenied(false);
    setInsufficientCredits(false);
    setRunningToolLabel(null);
    setMessages([]);
    lastAskModeRef.current = null;

    const connect = () => {
      if (disposed || authBlocked) return;
      let opened = false;
      let ws: WebSocket;
      try {
        ws = new WebSocket(resolveWsEndpoint(boundGameId, opts.passcode));
      } catch {
        return;
      }
      wsRef.current = ws;

      ws.onopen = () => {
        if (disposed || activeGameIdRef.current !== boundGameId) return;
        opened = true;
        attempt = 0;
        authBlocked = false;
        setAuthRequired(false);
        setConnected(true);
        callbacksRef.current.onSocketReadyForGame?.(boundGameId);
      };

      ws.onmessage = (ev) => {
        if (disposed || activeGameIdRef.current !== boundGameId) return;
        let data: ServerToClientMessage;
        try {
          data = JSON.parse(String(ev.data)) as ServerToClientMessage;
        } catch {
          return;
        }

        if (data.type === 'session_state') {
          setLlmConfigured(Boolean(data.llmConfigured));
          setAiAccessDenied(Boolean(data.aiAccessDenied));
          // 每局一个 GameCoachDO 实例，不具备全局档案事实源资格；云同步 PlayerDO 落地前以本机 profile 为准
          messageMoveNumRef.current.clear();
          for (const m of data.messages) {
            messageMoveNumRef.current.set(m.id, m.moveNum);
          }
          setMessages(data.messages);
          callbacksRef.current.onRemoteSessionHydrate?.({
            gameId: boundGameId,
            sgf: data.sgf,
            playerColor: data.playerColor,
            ...(data.opponentMode ? { opponentMode: data.opponentMode } : {}),
            profile: data.profile,
          });
          return;
        }

        if (data.type === 'profile_updated') {
          // 忽略按局隔离 DO 回传的档案快照，避免覆盖客户端已结算的全局战绩与连败计数（D1）
          return;
        }

        if (data.type === 'message_start') {
          messageMoveNumRef.current.set(data.message.id, data.message.moveNum);
          if (data.message.role === 'assistant') {
            activeAssistantMoveNumRef.current = data.message.moveNum;
          }
          setMessages((prev) => {
            const idx = prev.findIndex((m) => m.id === data.message.id);
            if (idx >= 0) {
              const copy = [...prev];
              copy[idx] = data.message;
              return copy;
            }
            return [...prev, data.message];
          });
          return;
        }

        if (data.type === 'message_delta') {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === data.messageId ? { ...m, content: m.content + data.delta, status: 'streaming' } : m,
            ),
          );
          return;
        }

        if (data.type === 'message_done') {
          setRunningToolLabel(null);
          const resolvedMoveNum =
            messageMoveNumRef.current.get(data.messageId) ?? lastAskMoveNumRef.current;
          messageMoveNumRef.current.delete(data.messageId);
          const completedMsg: ChatMessageRecord = {
            id: data.messageId,
            gameId: boundGameId,
            nodeId: '',
            moveNum: resolvedMoveNum ?? 0,
            role: 'assistant',
            content: data.content,
            status: 'done',
            ...(data.demo ? { demo: data.demo } : {}),
            createdAt: Date.now(),
          };
          setMessages((prev) =>
            prev.map((m) =>
              m.id === data.messageId
                ? {
                    ...m,
                    content: data.content,
                    status: 'done' as const,
                    ...(data.demo ? { demo: data.demo } : {}),
                  }
                : m,
            ),
          );
          callbacksRef.current.onAssistantMessageComplete?.(completedMsg);
          if (data.demo && lastAskModeRef.current !== 'game_summary') {
            callbacksRef.current.onBoardDemo?.(data.demo, resolvedMoveNum);
          }
          return;
        }

        if (data.type === 'credits_updated') {
          if (data.available > 0 || data.isUnlimited) {
            setInsufficientCredits(false);
          }
          callbacksRef.current.onCreditsUpdated?.(data.available, data.isUnlimited);
          return;
        }

        if (data.type === 'message_error') {
          setRunningToolLabel(null);
          if (data.insufficientCredits) {
            setInsufficientCredits(true);
          }
          if (data.messageId) {
            messageMoveNumRef.current.delete(data.messageId);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === data.messageId ? { ...m, content: m.content || data.error, status: 'error' } : m,
              ),
            );
          }
          return;
        }

        if (data.type === 'client_tool_call') {
          void handleClientTool(data.callId, data.tool);
        }
      };

      ws.onclose = () => {
        if (wsRef.current === ws) {
          setConnected(false);
        }
        if (disposed || activeGameIdRef.current !== boundGameId) return;

        // 握手前即断开时探测一次 /state 是否为 401 口令鉴权拦截，避免静默重试与无声降级
        if (!opened && !authBlocked) {
          void fetch(resolveStateEndpoint(boundGameId, opts.passcode), {
            credentials: 'include',
          })
            .then((res) => {
              if (disposed || activeGameIdRef.current !== boundGameId) return;
              if (res.status === 401) {
                authBlocked = true;
                setAuthRequired(true);
                if (reconnectTimerRef.current) {
                  window.clearTimeout(reconnectTimerRef.current);
                  reconnectTimerRef.current = null;
                }
                return;
              }
              const delay = Math.min(8000, 800 * 2 ** Math.min(attempt++, 4));
              reconnectTimerRef.current = window.setTimeout(connect, delay);
            })
            .catch(() => {
              if (disposed || activeGameIdRef.current !== boundGameId || authBlocked) return;
              const delay = Math.min(8000, 800 * 2 ** Math.min(attempt++, 4));
              reconnectTimerRef.current = window.setTimeout(connect, delay);
            });
          return;
        }

        if (authBlocked) return;
        const delay = Math.min(8000, 800 * 2 ** Math.min(attempt++, 4));
        reconnectTimerRef.current = window.setTimeout(connect, delay);
      };
    };

    const handleClientTool = async (callId: string, tool: ClientToolCallPayload) => {
      if (tool.name === 'demonstrate_on_board') {
        if (lastAskModeRef.current !== 'game_summary') {
          callbacksRef.current.onBoardDemo?.(
            tool.args,
            activeAssistantMoveNumRef.current ?? lastAskMoveNumRef.current,
          );
        }
        return;
      }
      if (tool.name === 'analyze_variation') {
        setRunningToolLabel(
          i18n.getFixedT(getActiveLocale())('hookErrors.runningVariation', {
            moves: tool.args.moves.join(' → '),
          }),
        );
        try {
          const output = (await callbacksRef.current.onAnalyzeVariationTool?.(tool.args)) ?? {
            error: i18n.getFixedT(getActiveLocale())('hookErrors.engineNotReadyShort'),
          };
          sendRaw({ type: 'tool_result', callId, output });
        } catch (err) {
          sendRaw({
            type: 'tool_result',
            callId,
            output: { error: err instanceof Error ? err.message : String(err) },
          });
        } finally {
          setRunningToolLabel(null);
        }
      }
    };

    connect();

    // iPad 锁屏唤醒（visibilitychange）时立即重连同步后台已跑完的讲解消息
    const onVisibility = () => {
      if (
        !authBlocked &&
        document.visibilityState === 'visible' &&
        wsRef.current?.readyState !== WebSocket.OPEN
      ) {
        if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
        connect();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibility);
      if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
      wsRef.current?.close();
    };
  }, [opts.gameId, opts.passcode, opts.authSessionKey, sendRaw, setProfile]);

  const syncGame = useCallback(
    (args: {
      sgf: string;
      playerColor: PlayerColor;
      opponentMode?: OpponentMode;
      currentKyu: number;
      title?: string;
    }) => {
      sendRaw({
        type: 'sync_game',
        gameId: opts.gameId,
        ...args,
      });
    },
    [opts.gameId, sendRaw],
  );

  const askCoach = useCallback(
    (args: {
      mode: CoachTriggerMode;
      nodeId: string;
      moveNum: number;
      autoTriggered?: boolean;
      switchedBranch?: boolean;
      factSheet?: MoveFactSheet;
      keyMoments?: KeyMomentItem[];
      gameOverview?: GameReviewOverview;
      question?: string;
      displayQuestion?: string;
      boardSelection?: BoardSelectionContext;
      locale?: AppLocale;
      ruleset?: GoRuleset;
      komi?: number;
      handicap?: number;
      handicapBonus?: number;
    }): boolean => {
      lastAskModeRef.current = args.mode;
      lastAskMoveNumRef.current = args.moveNum;
      const requestId = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const displayName = callbacksRef.current.playerDisplayName?.trim();
      return sendRaw({
        type: 'ask_coach',
        requestId,
        locale: args.locale ?? getActiveLocale(),
        ...(displayName ? { playerDisplayName: displayName } : {}),
        ...args,
      });
    },
    [sendRaw],
  );

  const recordOutcome = useCallback(
    (outcome: 'win' | 'loss' | 'draw', margin?: number, mistakeTags?: string[]) => {
      sendRaw({ type: 'record_game_result', outcome, margin, mistakeTags });
    },
    [sendRaw],
  );

  return useMemo(
    () => ({
      connected,
      llmConfigured,
      authRequired,
      aiAccessDenied,
      insufficientCredits,
      messages,
      setMessages,
      profile,
      setProfile,
      levelBanner,
      triggerLevelBanner,
      runningToolLabel,
      syncGame,
      askCoach,
      recordOutcome,
    }),
    [
      connected,
      llmConfigured,
      authRequired,
      aiAccessDenied,
      insufficientCredits,
      messages,
      profile,
      setProfile,
      levelBanner,
      triggerLevelBanner,
      runningToolLabel,
      syncGame,
      askCoach,
      recordOutcome,
    ],
  );
}
