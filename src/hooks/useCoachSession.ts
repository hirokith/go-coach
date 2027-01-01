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
  const explicitBase = (import.meta as { env?: { VITE_WORKER_ORIGIN?: string } }).env
    ?.VITE_WORKER_ORIGIN;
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
    if (!ws || ws.readyState !== (WebSocket.OPEN ?? 1)) return false;
    ws.send(JSON.stringify(msg));
    return true;
  }, []);

  useEffect(() => {
    let disposed = false;
    let attempt = 0;
    let authBlocked = false;
    let socketSeq = 0;
    interface PendingAnalyzeTool {
      callId: string;
      runId: number;
      messageId: string;
      label: string;
      completed: boolean;
      output?: unknown;
      awaitingReconnectConfirmation: boolean;
    }
    let toolRunSeq = 0;
    let pendingTool: PendingAnalyzeTool | null = null;
    const boundGameId = opts.gameId;
    // 账号会话切换时重建 WebSocket 连接以刷新服务端鉴权上下文
    const boundAuthSessionKey = opts.authSessionKey;
    void boundAuthSessionKey;

    const pausePendingToolOnSocketChange = () => {
      if (!pendingTool) return;
      pendingTool.awaitingReconnectConfirmation = true;
      if (!disposed && activeGameIdRef.current === boundGameId) {
        setRunningToolLabel(null);
      }
    };

    const completePendingTool = (callId: string, runId: number, output: unknown) => {
      if (
        disposed ||
        activeGameIdRef.current !== boundGameId ||
        !pendingTool ||
        pendingTool.callId !== callId ||
        pendingTool.runId !== runId
      ) {
        return;
      }
      pendingTool.completed = true;
      pendingTool.output = output;
      if (
        !pendingTool.awaitingReconnectConfirmation &&
        sendRaw({ type: 'tool_result', callId, output })
      ) {
        pendingTool = null;
        setRunningToolLabel(null);
        return;
      }
      // 连接已断开或正在等待重连后的 session_state 确认：缓存结果，待重连确认后交付或丢弃
      pendingTool.awaitingReconnectConfirmation = true;
      setRunningToolLabel(null);
    };

    const reconcilePendingToolWithSessionState = (serverMessages: ChatMessageRecord[]) => {
      if (!pendingTool) return;
      const stillWaiting =
        pendingTool.messageId !== '' &&
        serverMessages.some(
          (m) => m.id === pendingTool!.messageId && m.status === 'waiting_client_tool',
        );
      if (!stillWaiting) {
        pendingTool = null;
        if (!disposed && activeGameIdRef.current === boundGameId) {
          setRunningToolLabel(null);
        }
        return;
      }
      pendingTool.awaitingReconnectConfirmation = false;
      if (pendingTool.completed) {
        const { callId, output } = pendingTool;
        if (sendRaw({ type: 'tool_result', callId, output })) {
          pendingTool = null;
          if (!disposed && activeGameIdRef.current === boundGameId) {
            setRunningToolLabel(null);
          }
        } else {
          pendingTool.awaitingReconnectConfirmation = true;
        }
      } else if (!disposed && activeGameIdRef.current === boundGameId) {
        setRunningToolLabel(pendingTool.label);
      }
    };

    const isDocumentHidden = (): boolean =>
      typeof document !== 'undefined' &&
      (document.hidden === true || document.visibilityState === 'hidden');
    let pageHidden = isDocumentHidden();
    const isHiddenNow = (): boolean => pageHidden || isDocumentHidden();
    const isSocketActive = (socket: WebSocket | null): boolean => {
      if (!socket) return false;
      const openState = WebSocket.OPEN ?? 1;
      const connectingState = WebSocket.CONNECTING ?? 0;
      return socket.readyState === openState || socket.readyState === connectingState;
    };
    const clearReconnectTimer = () => {
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
    };
    const scheduleReconnect = (expectedSeq: number) => {
      if (
        disposed ||
        authBlocked ||
        activeGameIdRef.current !== boundGameId ||
        expectedSeq !== socketSeq
      ) {
        return;
      }
      clearReconnectTimer();
      if (isHiddenNow()) return;
      const delay = Math.min(8000, 800 * 2 ** Math.min(attempt++, 4));
      reconnectTimerRef.current = window.setTimeout(() => {
        reconnectTimerRef.current = null;
        if (
          disposed ||
          authBlocked ||
          activeGameIdRef.current !== boundGameId ||
          expectedSeq !== socketSeq ||
          isHiddenNow()
        ) {
          return;
        }
        connect();
      }, delay);
    };

    setConnected(false);
    setAuthRequired(false);
    setAiAccessDenied(false);
    setInsufficientCredits(false);
    setRunningToolLabel(null);
    setMessages([]);
    lastAskModeRef.current = null;

    const connect = () => {
      if (disposed || authBlocked || activeGameIdRef.current !== boundGameId) return;
      if (isSocketActive(wsRef.current)) return;
      clearReconnectTimer();
      let opened = false;
      const mySeq = ++socketSeq;
      pausePendingToolOnSocketChange();
      let ws: WebSocket;
      try {
        ws = new WebSocket(resolveWsEndpoint(boundGameId, opts.passcode));
      } catch {
        return;
      }
      wsRef.current = ws;

      ws.onopen = () => {
        if (disposed || activeGameIdRef.current !== boundGameId || mySeq !== socketSeq) return;
        opened = true;
        attempt = 0;
        authBlocked = false;
        setAuthRequired(false);
        setConnected(true);
        callbacksRef.current.onSocketReadyForGame?.(boundGameId);
      };

      ws.onmessage = (ev) => {
        if (disposed || activeGameIdRef.current !== boundGameId || mySeq !== socketSeq) return;
        let data: ServerToClientMessage;
        try {
          data = JSON.parse(String(ev.data)) as ServerToClientMessage;
        } catch {
          return;
        }

        if (data.type === 'session_state') {
          reconcilePendingToolWithSessionState(data.messages);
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
          if (!pendingTool || pendingTool.messageId === data.messageId) {
            pendingTool = null;
            setRunningToolLabel(null);
          }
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
          if (!data.messageId || !pendingTool || pendingTool.messageId === data.messageId) {
            pendingTool = null;
            setRunningToolLabel(null);
          }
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
          void handleClientTool(mySeq, data.callId, data.messageId ?? '', data.tool);
        }
      };

      ws.onclose = () => {
        const isCurrentSocket = mySeq === socketSeq;
        if (wsRef.current === ws) {
          wsRef.current = null;
          if (!disposed && activeGameIdRef.current === boundGameId) {
            setConnected(false);
          }
        }
        if (
          disposed ||
          activeGameIdRef.current !== boundGameId ||
          !isCurrentSocket ||
          authBlocked
        ) {
          return;
        }
        pausePendingToolOnSocketChange();
        if (isHiddenNow()) {
          clearReconnectTimer();
          return;
        }

        // 握手前即断开时探测一次 /state 是否为 401 口令鉴权拦截，避免静默重试与无声降级
        if (!opened && !authBlocked) {
          void fetch(resolveStateEndpoint(boundGameId, opts.passcode), {
            credentials: 'include',
          })
            .then((res) => {
              if (disposed || activeGameIdRef.current !== boundGameId || mySeq !== socketSeq) {
                return;
              }
              if (res.status === 401) {
                authBlocked = true;
                pendingTool = null;
                setRunningToolLabel(null);
                setAuthRequired(true);
                clearReconnectTimer();
                return;
              }
              scheduleReconnect(mySeq);
            })
            .catch(() => {
              scheduleReconnect(mySeq);
            });
          return;
        }

        scheduleReconnect(mySeq);
      };
    };

    const handleClientTool = async (
      expectedSeq: number,
      callId: string,
      messageId: string,
      tool: ClientToolCallPayload,
    ) => {
      if (disposed || activeGameIdRef.current !== boundGameId || expectedSeq !== socketSeq) return;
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
        const label = i18n.getFixedT(getActiveLocale())('hookErrors.runningVariation', {
          moves: tool.args.moves.join(' → '),
        });
        const runId = ++toolRunSeq;
        pendingTool = {
          callId,
          runId,
          messageId,
          label,
          completed: false,
          awaitingReconnectConfirmation: false,
        };
        setRunningToolLabel(label);
        try {
          const output = (await callbacksRef.current.onAnalyzeVariationTool?.(tool.args)) ?? {
            error: i18n.getFixedT(getActiveLocale())('hookErrors.engineNotReadyShort'),
          };
          completePendingTool(callId, runId, output);
        } catch (err) {
          completePendingTool(callId, runId, {
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    };

    connect();

    // iPad 锁屏唤醒（visibilitychange / pageshow）时仅在断线且非鉴权拦截状态下恢复一次，保留健康连接与进行中消息
    const recoverIfNeeded = () => {
      if (
        disposed ||
        authBlocked ||
        activeGameIdRef.current !== boundGameId ||
        isHiddenNow() ||
        isSocketActive(wsRef.current)
      ) {
        return;
      }
      clearReconnectTimer();
      attempt = 0;
      connect();
    };
    const onVisibility = () => {
      if (isDocumentHidden()) {
        pageHidden = true;
        clearReconnectTimer();
      } else {
        pageHidden = false;
        recoverIfNeeded();
      }
    };
    const onPageHide = () => {
      pageHidden = true;
      clearReconnectTimer();
    };
    const onPageShow = () => {
      pageHidden = isDocumentHidden();
      if (!pageHidden) {
        recoverIfNeeded();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);

    return () => {
      disposed = true;
      socketSeq += 1;
      pendingTool = null;
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
      clearReconnectTimer();
      const activeWs = wsRef.current;
      wsRef.current = null;
      activeWs?.close();
    };
  }, [opts.gameId, opts.passcode, opts.authSessionKey, sendRaw]);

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
