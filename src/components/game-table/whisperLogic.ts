import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChatMessageRecord } from '../../../shared/protocol';
import type { MoveFactSheet } from '../../../shared/types';
import type { DrillSessionState, LiveMistakeSolvedBrief } from '../../core/drillSession';
import { getActiveLocale, i18n } from '../../i18n';
import type { ReviewTaskProgress } from '../CoachPanel';
import type { SpiritOrbMood } from '../SpiritOrb';
import type { TacticalOverlayState } from './types';

export const GO_COORD_TOKEN_RE = /\b([A-HJ-T](?:1[0-9]|[1-9]))\b/i;
export const GO_COORD_SPLIT_RE = /(\b[A-HJ-T](?:1[0-9]|[1-9])\b)/gi;

export function extractFirstGoCoord(text: string): string | null {
  const m = GO_COORD_TOKEN_RE.exec(text);
  return m?.[1] ? m[1].toUpperCase() : null;
}

/** 判定历史点评或棋理事实相对于当前手数是否仍具有坐镇条提醒时效 */
export function isMoveFreshForTableWhisper(args: {
  moveNum: number;
  currentDepth: number;
  studyMode: boolean;
  isHumanVsHuman: boolean;
}): boolean {
  const { moveNum, currentDepth, studyMode, isHumanVsHuman } = args;
  if (currentDepth <= 0 || moveNum <= 0) return false;
  if (studyMode || isHumanVsHuman) {
    return moveNum === currentDepth;
  }
  // 人机对弈中，仅当前刚落下的手或 AI 刚应完的上一手（玩家刚下的那一手）有效；玩家继续落下一手即翻篇过期
  return moveNum === currentDepth || moveNum === currentDepth - 1;
}

/** 仅在非正面评价（缓手/问题手/恶手）时为坐镇条解析定位坐标；best/good 肯定简评不亮全盘十字准星 */
export function resolveFactWhisperCoord(args: {
  grade: MoveFactSheet['grade'];
  text: string;
  bestCoord: string;
  playedCoord: string;
}): string | null {
  if (args.grade === 'best' || args.grade === 'good') return null;
  const textCoord = extractFirstGoCoord(args.text);
  if (textCoord) return textCoord;
  if (args.bestCoord && args.bestCoord !== 'PASS' && args.bestCoord !== args.playedCoord) {
    return args.bestCoord;
  }
  return null;
}

export type TableWhisperSource = 'message' | 'fact';

/**
 * 判定坐镇条是否允许自动触发 5.2 秒全盘十字聚光灯：
 * - 仅复盘模式当前手（source === 'fact' && studyMode）或刚主动提问的当前手回复（source === 'message'）允许自动闪烁；
 * - 实战对弈中 AI 落子后浮现的上一手简评（moveNum < currentDepth）或普通对弈自动简评绝不自动抢焦点。
 */
export function shouldAutoFlashWhisperSpotlight(args: {
  source: TableWhisperSource;
  coord: string | null;
  moveNum: number;
  currentDepth: number;
  studyMode: boolean;
  isRestoredHistory?: boolean;
}): boolean {
  if (!args.coord || args.currentDepth <= 0 || args.moveNum !== args.currentDepth) {
    return false;
  }
  if (args.source === 'message') {
    return !args.isRestoredHistory;
  }
  return args.studyMode;
}

export function buildSolvedBriefDetailQuestion(brief: LiveMistakeSolvedBrief): {
  question: string;
  label: string;
  opts: { targetMoveNum: number };
} {
  const t = i18n.getFixedT(getActiveLocale());
  const playedPart = brief.playedCoord
    ? t('game.askSolvedPlayedPart', { coord: brief.playedCoord })
    : '';
  const bestPart =
    brief.solvedCoord !== brief.expectedCoord
      ? t('game.askSolvedBestPart', { coord: brief.expectedCoord })
      : '';
  return {
    question: t('game.askSolvedDetailQuestion', {
      n: brief.moveNum,
      played: playedPart,
      solved: brief.solvedCoord,
      best: bestPart,
    }),
    label: t('game.askSolvedDetailLabel', {
      n: brief.moveNum,
      coord: brief.solvedCoord,
    }),
    opts: { targetMoveNum: brief.moveNum },
  };
}

export interface TableWhisperModel {
  id: string;
  text: string;
  tone: 'normal' | 'warn';
  coord: string | null;
  autoSpotlight: boolean;
}

export interface UseTableWhisperOptions {
  gameId: string;
  currentDepth: number;
  studyMode: boolean;
  isHumanVsHuman: boolean;
  isPlayMatchActive: boolean;
  coachDrawerOpen: boolean;
  setupActive: boolean;
  isCountingConfirm: boolean;
  aiThinking: boolean;
  analyzingMove: boolean;
  speakingId: string | null;
  messages: ChatMessageRecord[];
  activeFact: MoveFactSheet | null;
  reviewTask: ReviewTaskProgress | null;
  runningToolLabel: string | null;
  tacticalOverlay: TacticalOverlayState | null;
  drillState: DrillSessionState | null;
  liveSolvedBrief: LiveMistakeSolvedBrief | null;
  spotlightCoord: string | null;
  addressedPlayerName: string;
}

export function useTableWhisper(opts: UseTableWhisperOptions) {
  const {
    gameId,
    currentDepth,
    studyMode,
    isHumanVsHuman,
    isPlayMatchActive,
    coachDrawerOpen,
    setupActive,
    isCountingConfirm,
    aiThinking,
    analyzingMove,
    speakingId,
    messages,
    activeFact,
    reviewTask,
    runningToolLabel,
    tacticalOverlay,
    drillState,
    liveSolvedBrief,
    spotlightCoord,
    addressedPlayerName,
  } = opts;

  const { t } = useTranslation();
  const [dismissedWhisperId, setDismissedWhisperId] = useState<string | null>(null);
  const [transientSpotlight, setTransientSpotlight] = useState<{
    coord: string;
    depth: number;
  } | null>(null);
  const [whisperHovered, setWhisperHovered] = useState(false);

  const autoFlashedKeysRef = useRef<Set<string>>(new Set());
  const restoredMessageIdsRef = useRef<Set<string>>(
    new Set(
      messages
        .filter((m) => m.role === 'assistant' && m.status === 'done')
        .map((m) => `msg_${m.id}`),
    ),
  );
  const messageHistorySeedRef = useRef<{
    gameId: string;
    seeded: boolean;
    openedAt: number;
  }>({
    gameId,
    seeded: messages.length > 0,
    openedAt: Date.now(),
  });

  const lastMessage = messages[messages.length - 1];
  const isCoachBusy = Boolean(
    (reviewTask && reviewTask.stage !== 'error') ||
      runningToolLabel ||
      (lastMessage &&
        lastMessage.role === 'assistant' &&
        (lastMessage.status === 'streaming' || lastMessage.status === 'waiting_client_tool')),
  );

  const freshActiveFact = useMemo(() => {
    if (!activeFact || isPlayMatchActive) return null;
    return isMoveFreshForTableWhisper({
      moveNum: activeFact.moveNum,
      currentDepth,
      studyMode,
      isHumanVsHuman,
    })
      ? activeFact
      : null;
  }, [activeFact, currentDepth, isHumanVsHuman, isPlayMatchActive, studyMode]);

  const freshLastMessage = useMemo(() => {
    if (
      isPlayMatchActive ||
      !lastMessage ||
      lastMessage.role !== 'assistant' ||
      !lastMessage.content ||
      lastMessage.status === 'error'
    ) {
      return null;
    }
    return isMoveFreshForTableWhisper({
      moveNum: lastMessage.moveNum,
      currentDepth,
      studyMode,
      isHumanVsHuman,
    })
      ? lastMessage
      : null;
  }, [currentDepth, isHumanVsHuman, isPlayMatchActive, lastMessage, studyMode]);

  const spiritMood: SpiritOrbMood = useMemo(() => {
    if (aiThinking || analyzingMove || isCoachBusy) return 'thinking';
    if (tacticalOverlay?.model.source === 'mistake_alert') return 'warning';
    if (
      freshActiveFact &&
      (freshActiveFact.grade === 'mistake' || freshActiveFact.grade === 'blunder')
    ) {
      return 'warning';
    }
    if (liveSolvedBrief || (freshActiveFact && freshActiveFact.grade === 'best')) {
      return 'brilliant';
    }
    if (speakingId) return 'speaking';
    return 'calm';
  }, [
    aiThinking,
    analyzingMove,
    freshActiveFact,
    isCoachBusy,
    liveSolvedBrief,
    speakingId,
    tacticalOverlay,
  ]);

  // 弈灵角落精炼单句气泡（只在非抽屉打开且没有占用侧翼浮卡时展示，且严格过滤过期手数）
  const whisper = useMemo<TableWhisperModel | null>(() => {
    if (
      isPlayMatchActive ||
      coachDrawerOpen ||
      setupActive ||
      drillState ||
      tacticalOverlay ||
      liveSolvedBrief
    ) {
      return null;
    }
    if (reviewTask && reviewTask.stage !== 'error') {
      return {
        id: `task_${reviewTask.stage}`,
        text: reviewTask.detail,
        tone: 'normal',
        coord: null,
        autoSpotlight: false,
      };
    }
    if (aiThinking) {
      return {
        id: 'ai_think',
        text: t('game.whisperThinking'),
        tone: 'normal',
        coord: null,
        autoSpotlight: false,
      };
    }
    if (freshLastMessage) {
      const firstSentence =
        freshLastMessage.content.replace(/\*\*/g, '').split(/[。\n！!]/)[0]?.trim() ?? '';
      if (firstSentence.length >= 4) {
        const coord =
          extractFirstGoCoord(firstSentence) ??
          extractFirstGoCoord(freshLastMessage.content.slice(0, 120));
        return {
          id: `msg_${freshLastMessage.id}`,
          text: firstSentence.length > 34 ? `${firstSentence.slice(0, 34)}…` : firstSentence,
          tone: 'normal',
          coord,
          autoSpotlight: shouldAutoFlashWhisperSpotlight({
            source: 'message',
            coord,
            moveNum: freshLastMessage.moveNum,
            currentDepth,
            studyMode,
          }),
        };
      }
    }
    const briefReason = freshActiveFact?.rootCauseZh ?? freshActiveFact?.tacticalNotesZh[0];
    if (freshActiveFact && briefReason) {
      const isBad = freshActiveFact.grade === 'mistake' || freshActiveFact.grade === 'blunder';
      // 避免在对弈刚下出明显错手尚未进入/跳过试改前直接剧透答案坐标与病因
      if (!studyMode && !isHumanVsHuman && isBad && freshActiveFact.ptLoss >= 3.5) {
        return {
          id: `fact_guard_${freshActiveFact.moveNum}_${freshActiveFact.playedCoord}`,
          text: t('game.whisperMistakeGuard', {
            name: addressedPlayerName,
            n: freshActiveFact.moveNum,
            grade: t(`grades.${freshActiveFact.grade}`),
          }),
          tone: 'warn',
          coord: null,
          autoSpotlight: false,
        };
      }
      const txt = `${t('common.moveNumberCompact', { n: freshActiveFact.moveNum })} ${t(`grades.${freshActiveFact.grade}`)}: ${briefReason}`;
      const coord = resolveFactWhisperCoord({
        grade: freshActiveFact.grade,
        text: txt,
        bestCoord: freshActiveFact.bestCoord,
        playedCoord: freshActiveFact.playedCoord,
      });
      return {
        id: `fact_${freshActiveFact.moveNum}_${freshActiveFact.playedCoord}`,
        text: txt.length > 34 ? `${txt.slice(0, 34)}…` : txt,
        tone: isBad ? 'warn' : 'normal',
        coord,
        autoSpotlight: shouldAutoFlashWhisperSpotlight({
          source: 'fact',
          coord,
          moveNum: freshActiveFact.moveNum,
          currentDepth,
          studyMode,
        }),
      };
    }
    return null;
  }, [
    addressedPlayerName,
    aiThinking,
    coachDrawerOpen,
    currentDepth,
    drillState,
    freshActiveFact,
    freshLastMessage,
    isHumanVsHuman,
    isPlayMatchActive,
    liveSolvedBrief,
    reviewTask,
    setupActive,
    studyMode,
    t,
    tacticalOverlay,
  ]);

  const showWhisper = Boolean(whisper && whisper.id !== dismissedWhisperId);

  const activeWhisperCoordKey =
    showWhisper &&
    whisper?.autoSpotlight &&
    whisper.coord &&
    !tacticalOverlay &&
    !setupActive &&
    !isCountingConfirm
      ? `${whisper.id}:${whisper.coord}`
      : null;

  useEffect(() => {
    autoFlashedKeysRef.current.clear();
    if (messageHistorySeedRef.current.gameId !== gameId) {
      restoredMessageIdsRef.current.clear();
      messageHistorySeedRef.current = {
        gameId,
        seeded: false,
        openedAt: Date.now(),
      };
    }
  }, [gameId]);

  useEffect(() => {
    const seed = messageHistorySeedRef.current;
    if (seed.gameId === gameId && !seed.seeded && messages.length > 0) {
      seed.seeded = true;
      for (const m of messages) {
        if (m.role === 'assistant' && m.status === 'done' && m.createdAt < seed.openedAt - 1500) {
          restoredMessageIdsRef.current.add(`msg_${m.id}`);
        }
      }
    }
  }, [gameId, messages]);

  useEffect(() => {
    if (currentDepth === 0 || autoFlashedKeysRef.current.size > 200) {
      autoFlashedKeysRef.current.clear();
    }
  }, [currentDepth]);

  useEffect(() => {
    if (
      !activeWhisperCoordKey ||
      !whisper?.autoSpotlight ||
      !whisper.coord ||
      restoredMessageIdsRef.current.has(whisper.id)
    ) {
      setTransientSpotlight(null);
      return;
    }
    // 同一条提醒整盘仅自动呼吸闪烁 1 次，避免 AI 思考周期切换导致旧坐标反复闪烁
    if (autoFlashedKeysRef.current.has(activeWhisperCoordKey)) {
      setTransientSpotlight(null);
      return;
    }
    autoFlashedKeysRef.current.add(activeWhisperCoordKey);
    setTransientSpotlight({ coord: whisper.coord, depth: currentDepth });
    const timer = window.setTimeout(() => {
      setTransientSpotlight(null);
    }, 5200);
    return () => window.clearTimeout(timer);
    // 仅在气泡坐标标识切换时重新触发 5.2s 呼吸，避免其它无关渲染重置计时
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeWhisperCoordKey]);

  // 玩家继续落下一手棋或进入摆子/战术透视浮卡时，立即收起残留的临时高亮
  useEffect(() => {
    setTransientSpotlight((cur) => {
      if (!cur) return null;
      if (
        currentDepth !== cur.depth ||
        tacticalOverlay ||
        setupActive ||
        isCountingConfirm
      ) {
        return null;
      }
      return cur;
    });
  }, [currentDepth, isCountingConfirm, setupActive, tacticalOverlay]);

  const effectiveSpotlightCoord =
    spotlightCoord ??
    (showWhisper && whisperHovered && whisper?.coord
      ? whisper.coord
      : transientSpotlight?.coord ?? null);

  const dismissWhisper = useCallback((id: string) => {
    setDismissedWhisperId(id);
  }, []);

  return {
    isCoachBusy,
    spiritMood,
    whisper,
    showWhisper,
    dismissWhisper,
    setWhisperHovered,
    effectiveSpotlightCoord,
  };
}
