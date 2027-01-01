/**
 * 极简少儿友好“围棋老师”定高滚动卡片：
 * - 严格锁定面板高度（桌面端 `lg:h-full min-h-0` 与左侧棋盘等高，移动端固定 `h-[540px]`），消息区独立滚动；
 * - 胜率走势索引台（`ReviewDeck`）+ 左侧棋盘叠加式“视频 / PPT 幻灯”走势推演联动；
 * - 低噪内联坐标与手数联动：点击正文内任意 `第 55 手` 或气泡底部的“棋盘播放推演”，即刻在左侧棋盘叠加逐帧动画与同步字幕；
 * - 全局单一加载态原则：所有读盘/复盘/推演进度统一收拢至底部单条待回复气泡内，零布局跳动。
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  ArrowDown,
  Lasso,
  Loader2,
  Play,
  RotateCcw,
  Send,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { YiLingSigilIcon } from './ui/GoIcons';
import type { ChatMessageRecord } from '../../shared/protocol';
import type {
  BoardDemoInstruction,
  BoardSelectionContext,
  KeyMomentItem,
  MoveFactSheet,
  OpponentMode,
  PlayerColor,
} from '../../shared/types';
import { extractProseMoveNumbers19 } from '../core/presentation19';
import { getQuickQuestionsForSelection } from '../core/selection19';
import type { WinratePoint19 } from '../engine/mcts19';
import { CharacterAvatar } from './CharacterAvatar';
import { ReviewDeck } from './ReviewDeck';
import { SaiSpiritFigure } from './SaiSpiritFigure';
import type { SpiritOrbMood } from './SpiritOrb';
import { Button, IconButton, TouchTarget } from './ui/TouchControls';

export interface ReviewTaskProgress {
  kind: 'game_summary' | 'move_review';
  stage: 'scanning' | 'deep_checking' | 'waiting_coach' | 'error';
  detail: string;
  percent: number;
  startedAt: number;
  error?: string;
}

export interface CoachPanelProps {
  embedded?: boolean;
  hideHeader?: boolean;
  connected: boolean;
  llmConfigured: boolean;
  authRequired?: boolean;
  insufficientCredits?: boolean;
  onOpenSettings?: () => void;
  onOpenAccount?: () => void;
  onOpenCredits?: () => void;
  playerDisplayName?: string;
  playerAvatarUrl?: string | null;
  messages: ChatMessageRecord[];
  latestFact: MoveFactSheet | null;
  keyMoments: KeyMomentItem[];
  winrateCurve: WinratePoint19[];
  currentMoveNum: number;
  totalMoves: number;
  playerColor: PlayerColor;
  studyMode?: boolean;
  opponentMode?: OpponentMode;
  activeSpotlightCoord: string | null;
  presentationOpen: boolean;
  activeSlideMoveNum: number | null;
  analyzingMove: boolean;
  reviewTask: ReviewTaskProgress | null;
  runningToolLabel: string | null;
  speechSupported: boolean;
  autoSpeak: boolean;
  speakingId: string | null;
  ttsStatusLabel?: string | null;
  annotateMode: boolean;
  selectionContext: BoardSelectionContext | null;
  hideLatestFactSolution?: boolean;
  hideSolutionMoveNum?: number | null;
  onDismissReviewError: () => void;
  onToggleAnnotateMode: () => void;
  onClearSelection: () => void;
  onToggleAutoSpeak: () => void;
  onSpeakMessage: (msg: ChatMessageRecord) => void;
  onStopSpeaking: () => void;
  onStartDrill: () => void;
  onOpenLatestFactPresentation: () => void;
  onOpenMomentSlide: (momentIdx: number) => void;
  onOpenMovePresentation: (moveNum: number, contextMsg?: ChatMessageRecord) => void;
  onOpenMessagePresentation: (msg: ChatMessageRecord) => void;
  onAskMoveWhy: () => void;
  onRequestGameSummary: () => void;
  onJumpToNode: (nodeId: string, demo?: BoardDemoInstruction) => void;
  onJumpToMoveNumber: (moveNum: number) => void;
  onSpotlightCoord: (coord: string | null, contextMsg?: ChatMessageRecord) => void;
  onSendQuestion: (
    question: string,
    displayLabel?: string,
    opts?: { targetMoveNum?: number },
  ) => void;
  aiThinking?: boolean;
}

/** 抽屉顶部单手摘要：优先展示核心病因/价值（rootCauseZh），无时再回退局部战术描述，避免「缓手 -3.6目」下只写正面提子动作 */
export function resolveCoachFactSummaryZh(fact: MoveFactSheet): string | null {
  const root = fact.rootCauseZh?.trim();
  const raw = root || fact.tacticalNotesZh[0]?.trim() || '';
  if (!raw) return null;
  if (/[。！？!?.]$/.test(raw)) return raw;
  const endPunct = /[A-Za-z]$/.test(raw) || /[\uac00-\ud7af]$/.test(raw) ? '.' : '。';
  return `${raw}${endPunct}`;
}

const GRADE_PILL_STYLE: Record<MoveFactSheet['grade'], string> = {
  best: 'bg-emerald-500/18 text-[var(--go-badge-emerald-text)] ring-emerald-500/35',
  good: 'bg-sky-500/18 text-[var(--go-badge-sky-text)] ring-sky-500/35',
  inaccuracy: 'bg-amber-500/18 text-[var(--go-badge-soft-text)] ring-amber-500/35',
  mistake: 'bg-orange-500/20 text-[var(--go-badge-soft-text)] ring-orange-500/35',
  blunder: 'bg-rose-500/20 text-[var(--go-badge-rose-text)] ring-rose-500/35',
};

const INTERACTIVE_TOKEN_RE =
  /(\*\*[^*]+\*\*|第\s*\d{1,3}\s*手|\d{1,3}\s*手目|\d{1,3}\s*수|\b[Mm]ove\s+\d{1,3}\b|(?<![A-Za-z0-9])[A-HJ-T](?:1[0-9]|[1-9])(?![A-Za-z0-9]))/g;
const MOVE_TOKEN_RE = /^(?:第\s*(\d{1,3})\s*手|(\d{1,3})\s*手目|(\d{1,3})\s*수|[Mm]ove\s+(\d{1,3}))$/;
const COORD_TOKEN_RE = /^[A-HJ-T](?:1[0-9]|[1-9])$/;

function renderInteractiveCoachText(
  text: string,
  opts: {
    msg: ChatMessageRecord;
    activeSpotlightCoord: string | null;
    onSpotlightCoord: (coord: string | null, contextMsg?: ChatMessageRecord) => void;
    onOpenMovePresentation: (moveNum: number, contextMsg?: ChatMessageRecord) => void;
    moveTokenTitle: (n: number) => string;
    coordTokenTitle: (coord: string) => string;
  },
): React.ReactNode {
  const parts = text.split(INTERACTIVE_TOKEN_RE);
  return parts.map((seg, i) => {
    if (!seg) return null;

    if (seg.startsWith('**') && seg.endsWith('**') && seg.length > 4) {
      return (
        <strong key={i} className="font-semibold text-[var(--go-text-1)]">
          {renderInteractiveCoachText(seg.slice(2, -2), opts)}
        </strong>
      );
    }

    const moveMatch = MOVE_TOKEN_RE.exec(seg);
    if (moveMatch) {
      const moveNum = Number(moveMatch[1] ?? moveMatch[2] ?? moveMatch[3] ?? moveMatch[4]);
      return (
        <button
          key={i}
          type="button"
          data-inline-token="move"
          onClick={(e) => {
            e.stopPropagation();
            opts.onOpenMovePresentation(moveNum, opts.msg);
          }}
          className="cursor-pointer font-semibold text-[var(--go-accent-text)] underline decoration-[var(--go-accent-border)] decoration-dotted underline-offset-4 transition hover:brightness-110"
          title={opts.moveTokenTitle(moveNum)}
        >
          {seg.startsWith('第') ? seg.replace(/\s+/g, '') : seg}
        </button>
      );
    }

    if (COORD_TOKEN_RE.test(seg)) {
      const isLit = opts.activeSpotlightCoord === seg;
      return (
        <button
          key={i}
          type="button"
          data-inline-token="coord"
          onMouseEnter={() => opts.onSpotlightCoord(seg)}
          onMouseLeave={() => opts.onSpotlightCoord(null)}
          onClick={(e) => {
            e.stopPropagation();
            opts.onSpotlightCoord(seg, opts.msg);
          }}
          className={[
            'cursor-pointer font-mono text-[0.9375rem] font-semibold underline decoration-dotted underline-offset-4 transition',
            isLit
              ? 'rounded-xs bg-[var(--go-accent)] px-1 text-[var(--go-accent-ink)] decoration-transparent'
              : 'text-[var(--go-accent-text)] decoration-[var(--go-accent-border)] hover:brightness-110',
          ].join(' ')}
          title={opts.coordTokenTitle(seg)}
        >
          {seg}
        </button>
      );
    }

    return <React.Fragment key={i}>{seg}</React.Fragment>;
  });
}

export const CoachPanel: React.FC<CoachPanelProps> = ({
  embedded = false,
  hideHeader = false,
  authRequired = false,
  insufficientCredits = false,
  onOpenSettings,
  onOpenAccount,
  onOpenCredits,
  playerDisplayName,
  playerAvatarUrl,
  messages,
  latestFact,
  keyMoments,
  winrateCurve,
  currentMoveNum,
  totalMoves,
  playerColor,
  studyMode = false,
  opponentMode = 'ai',
  activeSpotlightCoord,
  presentationOpen,
  activeSlideMoveNum,
  analyzingMove,
  reviewTask,
  runningToolLabel,
  speechSupported,
  autoSpeak,
  speakingId,
  ttsStatusLabel = null,
  annotateMode,
  selectionContext,
  hideLatestFactSolution = false,
  hideSolutionMoveNum = null,
  onDismissReviewError,
  onToggleAnnotateMode,
  onClearSelection,
  onToggleAutoSpeak,
  onSpeakMessage,
  onStopSpeaking,
  onStartDrill,
  onOpenLatestFactPresentation,
  onOpenMomentSlide,
  onOpenMovePresentation,
  onOpenMessagePresentation,
  onAskMoveWhy,
  onRequestGameSummary,
  onJumpToNode,
  onJumpToMoveNumber,
  onSpotlightCoord,
  onSendQuestion,
  aiThinking = false,
}) => {
  const { t } = useTranslation();
  const saiName = t('common.characters.sai');
  const [questionText, setQuestionText] = useState('');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [hasUnreadBelow, setHasUnreadBelow] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  const isGameSummaryFlowRef = useRef(false);
  const prevMsgCountRef = useRef(messages.length);

  const lastMessage = messages[messages.length - 1];
  const hasPendingAssistantBubble = Boolean(
    lastMessage &&
      lastMessage.role === 'assistant' &&
      (lastMessage.status === 'streaming' || lastMessage.status === 'waiting_client_tool'),
  );

  const isTaskRunning = Boolean(reviewTask && reviewTask.stage !== 'error');
  const isCoachBusy = isTaskRunning || hasPendingAssistantBubble || Boolean(runningToolLabel);

  const scrollToBottom = useCallback((smooth = false) => {
    const el = scrollRef.current;
    if (!el) return;
    stickToBottomRef.current = true;
    setHasUnreadBelow(false);
    if (smooth && typeof el.scrollTo === 'function') {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    } else {
      el.scrollTop = el.scrollHeight;
    }
  }, []);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceFromBottom <= 72;
    stickToBottomRef.current = nearBottom;
    if (nearBottom) {
      setHasUnreadBelow(false);
    }
  }, []);

  const hasVisualReviewDeck = winrateCurve.length > 1 || keyMoments.length > 0;
  const addressedName = (playerDisplayName ?? '').trim() || t('common.characters.hikaruShort');
  const bubbleUserName = (playerDisplayName ?? '').trim() || t('common.characters.hikaru');

  useEffect(() => {
    if (reviewTask?.kind === 'game_summary') {
      isGameSummaryFlowRef.current = true;
      stickToBottomRef.current = false;
      if (hasVisualReviewDeck && scrollRef.current) {
        scrollRef.current.scrollTop = 0;
        if (messages.length <= 1) {
          setHasUnreadBelow(false);
        }
      }
      return;
    }
    if (reviewTask?.kind === 'move_review') {
      isGameSummaryFlowRef.current = false;
      stickToBottomRef.current = true;
    }
  }, [reviewTask?.kind, hasVisualReviewDeck, messages.length]);

  useEffect(() => {
    if (messages.length > prevMsgCountRef.current || reviewTask) {
      prevMsgCountRef.current = messages.length;
      if (lastMessage?.role === 'user') {
        isGameSummaryFlowRef.current = false;
        requestAnimationFrame(() => scrollToBottom(false));
        return;
      }
      if (isGameSummaryFlowRef.current) {
        stickToBottomRef.current = false;
        if (scrollRef.current) {
          scrollRef.current.scrollTop = 0;
        }
        setHasUnreadBelow(messages.length > 1);
        return;
      }
      requestAnimationFrame(() => scrollToBottom(false));
      return;
    }
    prevMsgCountRef.current = messages.length;
  }, [messages.length, lastMessage?.role, reviewTask, scrollToBottom]);

  const lastMsgSignature = useMemo(() => {
    return lastMessage ? `${lastMessage.id}:${lastMessage.status}:${lastMessage.content.length}` : '';
  }, [lastMessage]);

  useEffect(() => {
    if (!lastMsgSignature && !runningToolLabel) return;
    const el = scrollRef.current;
    if (!el) return;
    if (isGameSummaryFlowRef.current && messages.length <= 1) {
      return;
    }
    if (stickToBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    } else if (el.scrollHeight > el.clientHeight + 40) {
      setHasUnreadBelow(true);
    }
  }, [lastMsgSignature, runningToolLabel, messages.length]);

  const activeStartTime = useMemo(() => {
    if (reviewTask && reviewTask.stage !== 'error') return reviewTask.startedAt;
    if (hasPendingAssistantBubble && lastMessage && !lastMessage.content) {
      return lastMessage.createdAt;
    }
    return null;
  }, [hasPendingAssistantBubble, lastMessage, reviewTask]);

  useEffect(() => {
    if (!activeStartTime) {
      setElapsedSec(0);
      return;
    }
    const update = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - activeStartTime) / 1000)));
    };
    update();
    const timer = window.setInterval(update, 500);
    return () => window.clearInterval(timer);
  }, [activeStartTime]);

  const quickChips = useMemo(
    () => (selectionContext ? getQuickQuestionsForSelection(selectionContext) : []),
    [selectionContext],
  );

  const submitQuestion = (e: React.FormEvent) => {
    e.preventDefault();
    const q = questionText.trim();
    if (!q && !selectionContext) return;
    const finalQuestion = q || quickChips[0]?.question || t('coach.defaultSelectionQuestion');
    setQuestionText('');
    isGameSummaryFlowRef.current = false;
    stickToBottomRef.current = true;
    onSendQuestion(finalQuestion, q || quickChips[0]?.label);
  };

  const isMistake =
    latestFact &&
    (latestFact.grade === 'inaccuracy' ||
      latestFact.grade === 'mistake' ||
      latestFact.grade === 'blunder');

  const canDrillLatestFact = Boolean(
    isMistake &&
      latestFact &&
      (studyMode || opponentMode === 'human' || latestFact.mover === playerColor),
  );

  const latestFactSummaryZh = latestFact ? resolveCoachFactSummaryZh(latestFact) : null;

  const latestFactHasVariation = Boolean(
    latestFact &&
      (latestFact.bestPv.length > 0 || latestFact.playedPv.length > 0 || isMistake),
  );

  const showStandalonePreBubble = isTaskRunning && !hasPendingAssistantBubble;
  const showStandaloneErrorBubble = Boolean(reviewTask && reviewTask.stage === 'error');
  const RootTag = embedded ? 'div' : 'aside';

  const orbMood: SpiritOrbMood = speakingId
    ? 'speaking'
    : aiThinking || analyzingMove || isCoachBusy
      ? 'thinking'
      : latestFact?.grade === 'best' || latestFact?.grade === 'good'
        ? 'brilliant'
        : latestFact?.grade === 'mistake' || latestFact?.grade === 'blunder'
          ? 'warning'
          : 'calm';

  const orbStatusZh = speakingId
    ? t('coach.statusSpeaking')
    : aiThinking
      ? t('coach.statusAiThinking')
      : isCoachBusy
        ? t('coach.statusBusy')
        : analyzingMove
          ? t('coach.statusAnalyzing')
          : latestFact
            ? `${t('common.moveNumber', { n: latestFact.moveNum })} · ${t(`grades.${latestFact.grade}`)}`
            : t('coach.statusCalm');

  return (
    <RootTag
      className={
        embedded
          ? 'flex min-h-0 flex-1 flex-col'
          : 'go-glass-panel flex h-[540px] max-h-[78dvh] min-h-0 flex-col overflow-hidden rounded-2xl lg:h-full lg:max-h-none'
      }
    >
      {/* 嵌入工作舱时展示精巧的「藤原佐为」生命体征栏 */}
      {embedded && !hideHeader && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--go-line)] px-3.5 py-1.5">
          <div className="flex min-w-0 items-center gap-2">
            <CharacterAvatar character="sai" mood={orbMood} size="sm" decorative />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="go-font-display text-sm font-semibold text-[var(--go-text-1)]">
                  {saiName}
                </span>
                <span className="truncate text-xs text-[var(--go-text-3)]">{orbStatusZh}</span>
              </div>
            </div>
          </div>
          {latestFact && !hasVisualReviewDeck && (
            <span
              className={[
                'shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ring-1',
                GRADE_PILL_STYLE[latestFact.grade],
              ].join(' ')}
            >
              {t(`grades.${latestFact.grade}`)}
            </span>
          )}
        </div>
      )}

      {/* 独立面板时保留顶栏 */}
      {!embedded && (
        <div className="flex shrink-0 items-center justify-between border-b border-[var(--go-line)] px-4 py-2.5">
          <div className="flex items-center gap-2">
            <CharacterAvatar character="sai" mood={orbMood} size="sm" decorative />
            <h2 className="go-font-display text-sm font-semibold text-[var(--go-text-1)]">
              {saiName}
            </h2>
          </div>

          <div className="flex items-center gap-1.5">
            {speechSupported && (
              <IconButton
                size="md"
                onClick={onToggleAutoSpeak}
                className={autoSpeak ? 'bg-[var(--go-accent-soft)] text-[var(--go-accent-text)]' : ''}
                title={autoSpeak ? t('coach.autoSpeakOnTitle') : t('coach.autoSpeakOffTitle')}
                aria-label={autoSpeak ? t('coach.autoSpeakOnAria') : t('coach.autoSpeakOffAria')}
              >
                {autoSpeak ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
              </IconButton>
            )}
            <Button
              variant="warm"
              size="sm"
              disabled={isCoachBusy}
              onClick={() => {
                stickToBottomRef.current = true;
                onRequestGameSummary();
              }}
            >
              <YiLingSigilIcon className="h-3.5 w-3.5 shrink-0" />
              <span>{t('coach.gameSummary')}</span>
            </Button>
          </div>
        </div>
      )}

      {/* 定高独立滚动区 */}
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
        >
          {insufficientCredits && (
            <div className="mx-3 mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-[var(--go-accent-border)] bg-[var(--go-accent-soft)] px-3 py-2 text-xs leading-relaxed text-[var(--go-accent-text)]">
              <span className="min-w-0 flex-1">
                {t('coach.insufficientCreditsBanner')}
              </span>
              {onOpenCredits && (
                <Button
                  variant="primary"
                  size="xs"
                  onClick={onOpenCredits}
                  className="shrink-0 whitespace-nowrap"
                >
                  {t('coach.goToCreditsBtn')}
                </Button>
              )}
            </div>
          )}

          {authRequired && (
            <div className="mx-3 mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-[var(--go-accent-border)] bg-[var(--go-accent-soft)] px-3 py-2 text-xs leading-relaxed text-[var(--go-accent-text)]">
              <span className="min-w-0 flex-1">
                {onOpenAccount
                  ? t('coach.authBannerUser')
                  : t('coach.authBannerPasscode')}
              </span>
              {(onOpenAccount || onOpenSettings) && (
                <div className="flex shrink-0 items-center gap-1.5">
                  {onOpenAccount && (
                    <Button
                      variant="primary"
                      size="xs"
                      onClick={onOpenAccount}
                      className="shrink-0 whitespace-nowrap"
                    >
                      {t('coach.loginBtn')}
                    </Button>
                  )}
                  {onOpenSettings && (
                    <Button
                      variant="warm"
                      size="xs"
                      onClick={onOpenSettings}
                      className="shrink-0 whitespace-nowrap"
                    >
                      {t('coach.passcodeBtn')}
                    </Button>
                  )}
                </div>
              )}
            </div>
          )}

          {hasVisualReviewDeck ? (
            <ReviewDeck
              curve={winrateCurve}
              keyMoments={keyMoments}
              currentMoveNum={currentMoveNum}
              playerColor={playerColor}
              activeSlideMoveNum={activeSlideMoveNum}
              presentationOpen={presentationOpen}
              onJumpToMove={onJumpToMoveNumber}
              onOpenMomentSlide={onOpenMomentSlide}
            />
          ) : (
            latestFact && (
              <div className="space-y-2 border-b border-[var(--go-line)] bg-[var(--go-surface-2)]/65 px-3.5 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="go-font-display text-sm font-semibold text-[var(--go-text-1)] tabular-nums">
                    {t('common.moveNumber', { n: latestFact.moveNum })} ({latestFact.playedCoord})
                  </span>
                  <span
                    className={[
                      'shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 tabular-nums',
                      GRADE_PILL_STYLE[latestFact.grade],
                    ].join(' ')}
                  >
                    {t(`grades.${latestFact.grade}`)}
                    {latestFact.ptLoss >= 1 ? t('coach.factLossSuffix', { loss: latestFact.ptLoss }) : ''}
                  </span>
                </div>

                {hideLatestFactSolution ? (
                  <p className="text-sm leading-relaxed text-[var(--go-text-2)] [text-wrap:pretty]">
                    {t('coach.factMaskText')}
                  </p>
                ) : (
                  latestFactSummaryZh && (
                    <p className="text-sm leading-relaxed text-[var(--go-text-2)] [text-wrap:pretty]">
                      {latestFactSummaryZh}
                    </p>
                  )
                )}

                {!hideLatestFactSolution && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    {latestFactHasVariation && (
                      <Button
                        variant="secondary"
                        size="xs"
                        onClick={onOpenLatestFactPresentation}
                        className="gap-1 px-2.5 font-medium"
                        title={t('coach.playVariationTitle')}
                      >
                        <Play className="h-3 w-3 fill-current" />
                        <span>{t('coach.playVariationBtn')}</span>
                      </Button>
                    )}
                    {canDrillLatestFact && (
                      <Button
                        variant="secondary"
                        size="xs"
                        onClick={onStartDrill}
                        className="gap-1 px-2.5 font-medium text-[var(--go-badge-emerald-text)]"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>{t('coach.drillBtn')}</span>
                      </Button>
                    )}
                    <Button
                      variant="secondary"
                      size="xs"
                      disabled={isCoachBusy}
                      onClick={() => {
                        isGameSummaryFlowRef.current = false;
                        stickToBottomRef.current = true;
                        onAskMoveWhy();
                      }}
                      className="px-2.5 font-medium"
                    >
                      {t('coach.askMoveBtn')}
                    </Button>
                  </div>
                )}
              </div>
            )
          )}

          <div className="space-y-3 px-3.5 py-2.5">
          {messages.length === 0 && !showStandalonePreBubble && !showStandaloneErrorBubble ? (
            <div
              className={[
                'flex flex-col items-center justify-center text-center',
                hasVisualReviewDeck || latestFact ? 'py-6' : 'min-h-[168px] py-8',
              ].join(' ')}
            >
              <SaiSpiritFigure variant="empty_stage" tone="calm" className="mb-2" />
              <p className="go-font-display text-base font-medium text-[var(--go-text-1)]">
                {t('coach.emptyHeadline', { name: addressedName })}
              </p>
              <p className="mt-1.5 max-w-[280px] text-sm text-[var(--go-text-3)]">
                {t('coach.emptyHint')}
              </p>
            </div>
          ) : (
            messages.map((m, idx) => {
              const isUser = m.role === 'user';
              const isError = m.status === 'error';
              const isSpeaking = speakingId === m.id;
              const isLastPending =
                !isUser &&
                idx === messages.length - 1 &&
                (m.status === 'streaming' || m.status === 'waiting_client_tool');
              const pendingStatusText =
                runningToolLabel ||
                (reviewTask && reviewTask.stage !== 'error' ? reviewTask.detail : '') ||
                t('coach.pendingDefault');

              const mentionedMoves =
                !isUser && !isError && !isLastPending && m.content
                  ? extractProseMoveNumbers19(m.content).filter((n) => n >= 1 && n <= totalMoves)
                  : [];
              const isSpoilerMasked = Boolean(
                !isUser &&
                  !isError &&
                  hideLatestFactSolution &&
                  hideSolutionMoveNum !== null &&
                  (m.moveNum === hideSolutionMoveNum ||
                    mentionedMoves.includes(hideSolutionMoveNum)),
              );
              const hasDemoMoves = Boolean(
                !isSpoilerMasked &&
                  !isUser &&
                  !isLastPending &&
                  m.demo &&
                  (m.demo.moves.length > 0 || (m.demo.highlights && m.demo.highlights.length > 0)),
              );
              const showPlayableFooter =
                !isSpoilerMasked && (mentionedMoves.length > 0 || hasDemoMoves);
              const playableLabelZh =
                mentionedMoves.length >= 2
                  ? t('coach.playSlideshow', { n: mentionedMoves.length })
                  : t('coach.playDemoSingle');

              return (
                <div
                  key={m.id}
                  className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                >
                  <div
                    onClick={() => !isSpoilerMasked && m.nodeId && onJumpToNode(m.nodeId, m.demo)}
                    className={[
                      'group max-w-[94%] rounded-2xl border px-4 py-3 text-[0.9375rem] leading-[1.7] transition [text-wrap:pretty]',
                      isSpoilerMasked ? 'cursor-default' : 'cursor-pointer',
                      isUser
                        ? 'border-[var(--go-bubble-user-border)] bg-[var(--go-bubble-user-bg)] text-white'
                        : isError
                          ? 'border-rose-500/35 bg-rose-500/12 text-[var(--go-text-1)]'
                          : 'border-[var(--go-line)] bg-[var(--go-bubble-ai-bg)] text-[var(--go-text-1)] hover:border-[var(--go-line-strong)]',
                    ].join(' ')}
                  >
                    <div className="mb-1.5 flex items-center justify-between gap-3 text-xs text-[var(--go-text-3)]">
                      <span
                        className={`inline-flex items-center gap-1.5 ${isUser ? 'text-[var(--go-accent-text)]' : isError ? 'text-[var(--go-badge-rose-text)]' : ''}`}
                      >
                        {isError ? (
                          <AlertCircle className="h-3.5 w-3.5" />
                        ) : (
                          <CharacterAvatar
                            character={isUser ? 'hikaru' : 'sai'}
                            size="xs"
                            customAvatarUrl={isUser ? playerAvatarUrl : undefined}
                            customAlt={isUser ? bubbleUserName : undefined}
                            decorative
                          />
                        )}
                        {isUser
                          ? bubbleUserName
                          : isError
                            ? t('coach.errorFallbackTitle')
                            : saiName}{' '}
                        · {t('common.moveNumber', { n: m.moveNum })}
                      </span>
                      {isLastPending && !m.content && elapsedSec >= 1 ? (
                        <span className="font-mono text-xs text-[var(--go-text-3)]">{elapsedSec}s</span>
                      ) : !isSpoilerMasked && !isUser && speechSupported && m.content ? (
                        <button
                          type="button"
                          aria-label={isSpeaking ? t('coach.stopSpeakAria') : t('coach.speakAria')}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (isSpeaking) onStopSpeaking();
                            else onSpeakMessage(m);
                          }}
                          className={[
                            'relative inline-flex min-h-7 items-center gap-1 rounded-md px-2 py-1 transition hover:bg-[var(--go-surface-3)] hover:text-[var(--go-text-1)]',
                            isSpeaking
                              ? 'opacity-100 text-[var(--go-accent-text)]'
                              : 'any-pointer-coarse:opacity-100 sm:opacity-0 sm:group-hover:opacity-100',
                          ].join(' ')}
                        >
                          <TouchTarget />
                          {isSpeaking ? (
                            ttsStatusLabel ? (
                              <>
                                <Loader2 className="h-2.5 w-2.5 animate-spin" /> {t('coach.stopSpeak')} · {ttsStatusLabel}
                              </>
                            ) : (
                              <>
                                <Square className="h-2.5 w-2.5" /> {t('coach.stopSpeak')}
                              </>
                            )
                          ) : (
                            <>
                              <Play className="h-2.5 w-2.5" /> {t('coach.speak')}
                            </>
                          )}
                        </button>
                      ) : null}
                    </div>

                    <div className="whitespace-pre-wrap">
                      {isSpoilerMasked ? (
                        <span className="text-sm text-[var(--go-text-3)]">
                          {t('coach.spoilerMask')}
                        </span>
                      ) : m.content ? (
                        <>
                          {isUser
                            ? m.content
                            : renderInteractiveCoachText(m.content, {
                                msg: m,
                                activeSpotlightCoord,
                                onSpotlightCoord,
                                onOpenMovePresentation,
                                moveTokenTitle: (n) => t('coach.moveTokenTitle', { n }),
                                coordTokenTitle: (coord) => t('coach.coordTokenTitle', { coord }),
                              })}
                          {isLastPending && runningToolLabel && (
                            <div className="mt-2 flex items-center gap-1.5 border-t border-[var(--go-line)] pt-2 text-sm text-[var(--go-text-2)]">
                              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[var(--go-accent)]" />
                              <span>{runningToolLabel}</span>
                            </div>
                          )}
                        </>
                      ) : isLastPending ? (
                        <span className="inline-flex items-center gap-2 text-sm text-[var(--go-text-2)]">
                          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[var(--go-accent)]" />
                          <span>{pendingStatusText}</span>
                        </span>
                      ) : (
                        ''
                      )}
                    </div>

                    {showPlayableFooter && (
                      <div className="mt-2 border-t border-[var(--go-line)] pt-2">
                        <Button
                          variant="warm"
                          size="sm"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenMessagePresentation(m);
                          }}
                        >
                          <Play className="h-3 w-3 fill-current" />
                          <span>{playableLabelZh}</span>
                        </Button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}

          {showStandalonePreBubble && reviewTask && (
            <div className="flex flex-col items-start">
              <div className="w-full max-w-[94%] rounded-2xl border border-[var(--go-line)] bg-[var(--go-bubble-ai-bg)] px-4 py-3 text-sm text-[var(--go-text-1)]">
                <div className="mb-1.5 flex items-center justify-between gap-3 text-xs text-[var(--go-text-3)]">
                  <span>
                    {saiName} · {reviewTask.kind === 'game_summary' ? t('coach.summaryTaskLabel') : t('coach.singleMoveTaskLabel')}
                  </span>
                  {elapsedSec >= 1 && <span className="font-mono">{elapsedSec}s</span>}
                </div>
                <div className="flex items-center gap-2 text-[var(--go-text-2)]">
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[var(--go-accent)]" />
                  <span>{reviewTask.detail}</span>
                </div>
                {reviewTask.kind === 'game_summary' && reviewTask.stage !== 'waiting_coach' && (
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--go-surface-3)]">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{
                        width: `${Math.max(6, Math.min(100, reviewTask.percent))}%`,
                        background: 'linear-gradient(90deg, #ff7a18 0%, #ffc26b 100%)',
                      }}
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          {showStandaloneErrorBubble && reviewTask && (
            <div className="flex flex-col items-start">
              <div className="w-full max-w-[94%] rounded-2xl border border-rose-500/35 bg-rose-500/12 px-4 py-3 text-sm text-[var(--go-text-1)]">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--go-badge-rose-text)]" />
                    <div className="leading-relaxed">{reviewTask.error || reviewTask.detail}</div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        stickToBottomRef.current = true;
                        if (reviewTask.kind === 'game_summary') onRequestGameSummary();
                        else onAskMoveWhy();
                      }}
                      className="relative inline-flex min-h-8 items-center rounded-lg bg-rose-600 px-3 text-xs font-semibold text-white hover:bg-rose-500"
                    >
                      <TouchTarget axis="vertical" />
                      {t('common.retry')}
                    </button>
                    <IconButton
                      tone="rose"
                      size="sm"
                      onClick={onDismissReviewError}
                      aria-label={t('coach.dismissErrorAria')}
                    >
                      <X className="h-4 w-4" />
                    </IconButton>
                  </div>
                </div>
              </div>
            </div>
          )}
          </div>
        </div>

        {hasUnreadBelow && (
          <button
            type="button"
            onClick={() => scrollToBottom(true)}
            className="go-btn-primary absolute bottom-3 left-1/2 z-10 inline-flex min-h-9 -translate-x-1/2 items-center gap-1 rounded-full px-3.5 py-1.5 text-xs font-semibold shadow-lg"
          >
            <ArrowDown className="h-3.5 w-3.5" /> {t('coach.latestBanner')}
          </button>
        )}
      </div>

      {selectionContext && (
        <div className="shrink-0 border-t border-sky-500/25 bg-sky-500/10 px-3.5 py-2.5">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-sm font-semibold text-[var(--go-badge-sky-text)]">
                {t('coach.selectedPrefix', { summary: selectionContext.summaryZh })}
              </span>
              <div className="flex shrink-0 items-center gap-2">
                {!annotateMode && (
                  <button
                    type="button"
                    onClick={onToggleAnnotateMode}
                    className="relative inline-flex min-h-8 items-center rounded-lg border border-sky-500/35 bg-[var(--go-surface-1)] px-2.5 text-xs font-medium text-[var(--go-badge-sky-text)] hover:bg-sky-500/15"
                  >
                    <TouchTarget axis="vertical" />
                    {t('coach.adjustBtn')}
                  </button>
                )}
                <IconButton
                  tone="sky"
                  size="sm"
                  onClick={onClearSelection}
                  aria-label={t('coach.clearSelection')}
                >
                  <X className="h-4 w-4" />
                </IconButton>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {quickChips.map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  onClick={() => {
                    stickToBottomRef.current = true;
                    onSendQuestion(chip.question, chip.label);
                  }}
                  className="inline-flex min-h-9 items-center rounded-full border border-sky-500/30 bg-[var(--go-surface-1)] px-3.5 text-sm font-medium text-[var(--go-text-1)] transition hover:border-sky-400 hover:bg-sky-500/20"
                >
                  {chip.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      <form
        onSubmit={submitQuestion}
        className={[
          'shrink-0 border-t border-[var(--go-line)] px-2.5 py-2',
          embedded ? 'rounded-b-2xl bg-[var(--go-surface-header)]/70' : '',
        ].join(' ')}
      >
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleAnnotateMode}
            className={[
              'inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl px-3 text-sm font-medium transition',
              annotateMode
                ? 'bg-sky-500 font-semibold text-white shadow-xs hover:bg-sky-400'
                : selectionContext
                  ? 'border border-sky-500/35 bg-sky-500/14 font-semibold text-[var(--go-badge-sky-text)]'
                  : 'border border-[var(--go-line)] bg-[var(--go-surface-2)] text-[var(--go-text-2)] hover:border-[var(--go-line-strong)] hover:text-[var(--go-text-1)]',
            ].join(' ')}
            title={t('coach.annotateTitle')}
          >
            <Lasso className="h-4 w-4" />
            <span>{annotateMode ? t('coach.annotating') : t('coach.annotate')}</span>
          </button>

          <input
            type="text"
            value={questionText}
            onChange={(e) => setQuestionText(e.target.value)}
            placeholder={
              selectionContext
                ? t('coach.inputPlaceholderSelected')
                : t('coach.inputPlaceholderDefault')
            }
            className="go-input min-h-10 min-w-0 flex-1 rounded-xl px-3 text-base"
          />

          <button
            type="submit"
            disabled={!questionText.trim() && !selectionContext}
            className="go-btn-primary grid h-10 w-10 shrink-0 place-items-center rounded-xl transition disabled:opacity-30"
            aria-label={t('coach.sendAria')}
          >
            <Send className="h-4 w-4" />
          </button>
        </div>
      </form>
    </RootTag>
  );
};
