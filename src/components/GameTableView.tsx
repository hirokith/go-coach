/**
 * 全屏棋桌剧场（GameTableView）
 *
 * 彻底取代「左后台栏 + 中棋盘 + 右长条聊天框」三栏 SaaS 工作台：
 * - 顶栏：悬浮对峙 HUD（返回大厅 · 黑白对称席位铭牌与碁笥提子 · 视角/日夜/声效/菜单）
 * - 中区：最大化 1:1 榧木棋盘剧场 + 按战斗重心自动避让的侧翼战术说明浮卡（零遮挡）
 * - 底栏：单行紧凑游戏技能动作坞（支一招 / 悔棋 / 形势领地 / 停一手 / 摆子 / 终局 / 复盘火焰时间轴 / 闯关条）
 * - 角落：弈灵精灵呼吸光核 + 单句棋理气泡，点击或画圈提问后才滑出半透明战术对话抽屉
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowLeft,
  BookOpen,
  Calculator,
  Check,
  ChevronDown,
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  Download,
  Eraser,
  FileUp,
  Flag,
  Flame,
  Hash,
  Lasso,
  LayoutGrid,
  Lightbulb,
  Link2,
  Moon,
  MoreHorizontal,
  Pause,
  Play,
  Plus,
  RotateCcw,
  ScanLine,
  Scale,
  Settings,
  Sun,
  Swords,
  Trash2,
  User,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  formatRulesetNameForLocale,
  formatStandardRankForLocale,
} from '../../shared/i18n';
import type { GoRuleset } from '../../shared/rules';
import type { ChatMessageRecord } from '../../shared/protocol';
import {
  clampKyu,
  type BoardDemoInstruction,
  type BoardSelectionContext,
  type KeyMomentItem,
  type MoveFactSheet,
  type OpponentMode,
  type PlayerColor,
  type PlayGuidanceMode,
} from '../../shared/types';
import { BLACK, type Board19, PASS, type StoneNumColor, WHITE } from '../core/board19';
import { deriveBoardRenderMode } from '../core/boardMode';
import type { AppRouteView } from '../core/gameRouter';
import type { MistakeDrillItem } from '../core/mistakeBook';
import type { PresentationBranch, PresentationBranchKey } from '../core/presentation19';
import type { BoardSetupDraft, SetupTool } from '../core/setup19';
import type { TacticalOverlayModel } from '../core/tacticalOverlay19';
import type { BoardPerspective, GoThemeMode } from '../core/theme';
import type { ActiveScoringState } from '../core/workbenchHelpers';
import type { TerritoryJudgment19, WinratePoint19 } from '../engine/mcts19';
import type { PresentationPlaybackState } from '../hooks/usePresentationSlides';
import type { AiPassNotice } from '../hooks/useGamePlayActions';
import { Board19Svg } from './Board19Svg';
import { BoardScoringOverlay } from './BoardScoringOverlay';
import { BoardTacticalCard } from './BoardTacticalCard';
import { CoachPanel, type ReviewTaskProgress } from './CoachPanel';
import { MistakeRetryCard, MistakeSolvedBriefCard } from './MistakeRetryCard';
import type { DrillSessionState, LiveMistakeSolvedBrief } from '../core/drillSession';
import {
  DIRECTION_HINT_THRESHOLD,
  REVEAL_ANSWER_THRESHOLD,
} from '../core/progressiveHint19';
import { getSeatCharacterMeta } from '../core/characters';
import { getActiveLocale, i18n, useAppLocale } from '../i18n';
import { CharacterAvatar } from './CharacterAvatar';
import { GoBowlBadge } from './GoBowlBadge';
import {
  resolveDrillSaiTone,
  resolveTacticalSaiTone,
  SaiSpiritFigure,
  type SaiSpiritTone,
} from './SaiSpiritFigure';
import { type SpiritOrbMood } from './SpiritOrb';
import { CornerFiligree } from './ui/GameModalShell';
import { BoardPerspectiveIcon, YiLingSigilIcon } from './ui/GoIcons';
import { Button, IconButton, TouchTarget } from './ui/TouchControls';
import { playUiTick } from '../core/gameSound';

const EMPTY_SELECTED_POINTS: number[] = [];

const RANK_GROUPS: ReadonlyArray<{ labelKey: string; kyus: readonly number[] }> = [
  { labelKey: 'game.rankGroupBeginner', kyus: [25, 24, 23, 22, 21, 20] },
  { labelKey: 'game.rankGroupEntry', kyus: [19, 18, 17, 16, 15, 14, 13] },
  { labelKey: 'game.rankGroupMid', kyus: [12, 11, 10, 9, 8, 7, 6] },
  { labelKey: 'game.rankGroupHigh', kyus: [5, 4, 3, 2, 1] },
  { labelKey: 'game.rankGroupDan', kyus: [0, -1, -2, -3, -4, -5] },
];

const GO_COORD_TOKEN_RE = /\b([A-HJ-T](?:1[0-9]|[1-9]))\b/i;
const GO_COORD_SPLIT_RE = /(\b[A-HJ-T](?:1[0-9]|[1-9])\b)/gi;

function extractFirstGoCoord(text: string): string | null {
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

export interface TacticalOverlayState {
  model: TacticalOverlayModel;
  activeOptionId: string;
  highlightedStep: number | null;
  sourceNodeId?: string;
  sourceFact?: MoveFactSheet;
  drillSessionKey?: string;
  drillSyncedState?: DrillSessionState;
}

export interface GameTableViewProps {
  activeView: AppRouteView;
  gameId: string;
  gameTitle: string;
  ruleset?: GoRuleset;
  currentKyu: number;
  onChangeKyu: (kyu: number) => void;
  studyMode: boolean;
  opponentMode: OpponentMode;
  playGuidanceMode?: PlayGuidanceMode;
  setupDraft: BoardSetupDraft | null;
  setupPreviewBoard: Board19 | null;
  setupStoneCounts: { black: number; white: number };
  onEnterSetupMode: () => void;
  onChangeSetupTool: (tool: SetupTool) => void;
  onChangeSetupToPlay: (toPlay: PlayerColor) => void;
  onClearSetupStones: () => void;
  onCancelSetupMode: () => void;
  onCommitSetupMode: () => void;
  playerColor: PlayerColor;
  playerNumColor: StoneNumColor;
  currentBoard: Board19;
  currentDepth: number;
  currentMove: number;
  currentMoveIsPass: boolean;
  currentMoveColor: StoneNumColor | 0;
  hasChildren: boolean;
  hasParent: boolean;
  hasSetup: boolean;
  totalMainLineMoves: number;
  isPlayFinished: boolean;
  isCountingConfirm: boolean;
  aiThinking: boolean;
  engineReady: boolean;
  canHumanPlayNow: boolean;
  confirmTap: boolean;
  showLiberties: boolean;
  hintCoord: string | null;
  hintLoading: boolean;
  spotlightCoord: string | null;
  boardDemo: BoardDemoInstruction | null;
  demoBaseBoard: Board19 | null;
  annotateMode: boolean;
  selectedPoints: readonly number[];
  liveSelectionContext: BoardSelectionContext | null;
  // 棋盘内生战术透视
  tacticalOverlay: TacticalOverlayState | null;
  onSelectTacticalOption: (optionId: string) => void;
  onHighlightTacticalStep: (step: number | null) => void;
  onCommitTacticalMove: (pt: number) => void;
  onUndoAndPlayBest: (bestPt: number) => void;
  onCloseTacticalOverlay: () => void;
  onOpenCurrentReviewOverlay: () => void;
  // 兼容旧式逐帧推演状态
  presentationState: PresentationPlaybackState | null;
  activePresentationBranch: PresentationBranch | null;
  activeSlideMoveNum: number | null;
  onSelectStep: (step: number) => void;
  onToggleBranch: () => void;
  // 形势判断与结算
  scoringState: ActiveScoringState | null;
  judgmentOpen: boolean;
  judgmentData: TerritoryJudgment19 | null;
  judgmentLoading: boolean;
  onToggleJudgment: () => void;
  onDismissJudgment: () => void;
  onEnterCountingFromJudgment: () => void;
  onToggleDeadStoneChain: (p: number) => void;
  onConfirmManualScore: () => void;
  onCancelConfirmScore: () => void;
  onCloseScoringOverlay: () => void;
  onToggleScoringOverlay: () => void;
  onRequestManualCounting: () => void;
  onRequestResign: () => void;
  // 错题闯关
  drillState: DrillSessionState | null;
  drillDisplayBoard: Board19 | null;
  drillDisplayLastMove: number;
  liveSolvedBrief?: LiveMistakeSolvedBrief | null;
  onDismissLiveSolvedBrief?: () => void;
  unsolvedMistakeCount: number;
  prevDrillMistake: MistakeDrillItem | null;
  nextDrillMistake: MistakeDrillItem | null;
  onOpenDrillMistake: (item: MistakeDrillItem) => void;
  onBackToDrillsBook: () => void;
  onDrillHint: () => void;
  onDrillReveal: () => void;
  onDrillRetry: () => void;
  onDrillPlaySolution: () => void;
  onReturnFromDrill: () => void;
  onKeepOriginalLiveMove?: () => void;
  onStartDrill: () => void;
  onPracticeActiveTacticalMove: () => void;
  // 导航与操作
  onBackHome: () => void;
  onSwitchPlay: () => void;
  onContinuePlay: () => void;
  onSwitchReview: () => void;
  onExportSgf: () => void;
  onImportSgfClick: () => void;
  onOpenPhotoImport: () => void;
  onShareLink: () => void;
  onOpenNewGame: () => void;
  onOpenSettings: () => void;
  onOpenAccount?: () => void;
  playerDisplayName?: string;
  playerAvatarUrl?: string | null;
  onPlayPoint: (p: number) => void;
  onChangeSelectedPoints: (pts: number[]) => void;
  onExitAnnotateMode: () => void;
  onExitDemoPreview: () => void;
  onJumpMoveNumber: (moveNum: number) => void;
  onStepBy: (delta: number) => void;
  onUndo: () => void;
  onHint: () => void;
  onPass: () => void;
  // 弈灵抽屉与教练面板
  coachDrawerOpen: boolean;
  onSetCoachDrawerOpen: (open: boolean) => void;
  connected: boolean;
  llmConfigured: boolean;
  authRequired?: boolean;
  insufficientCredits?: boolean;
  onOpenCredits?: () => void;
  messages: ChatMessageRecord[];
  activeFact: MoveFactSheet | null;
  keyMoments: KeyMomentItem[];
  winrateCurve: WinratePoint19[];
  analyzingMove: boolean;
  reviewTask: ReviewTaskProgress | null;
  runningToolLabel: string | null;
  speechSupported: boolean;
  autoSpeak: boolean;
  speakingId: string | null;
  ttsStatusLabel?: string | null;
  onDismissReviewError: () => void;
  onToggleAnnotateMode: () => void;
  onClearSelection: () => void;
  onToggleAutoSpeak: () => void;
  onSpeakMessage: (msg: ChatMessageRecord) => void;
  onStopSpeaking: () => void;
  onOpenLatestFactPresentation: () => void;
  onOpenMomentSlide: (idx: number) => void;
  onOpenMovePresentation: (moveNum: number, msg?: ChatMessageRecord) => void;
  onOpenMessagePresentation: (msg: ChatMessageRecord) => void;
  onAskMoveWhy: () => void;
  onRequestGameSummary: () => void;
  onJumpToNode: (nodeId: string, demo?: BoardDemoInstruction) => void;
  onCoachJumpToMoveNumber: (targetMove: number) => void;
  onSpotlightCoord: (coord: string | null, contextMsg?: ChatMessageRecord) => void;
  onSendQuestion: (
    q: string,
    label?: string,
    opts?: { targetMoveNum?: number },
  ) => void;
  // 外观与声效
  themeMode: GoThemeMode;
  soundEnabled: boolean;
  boardPerspective: BoardPerspective;
  onToggleTheme: () => void;
  onToggleSound: () => void;
  onToggleBoardPerspective: () => void;
  // 一键手数：moveNumbers 为当前盘面每颗子的手数，关闭时为 null
  showMoveNumbers?: boolean;
  moveNumbers?: ReadonlyMap<number, number> | null;
  onToggleMoveNumbers?: () => void;
  // AI 停一手后的点目提议
  aiPassNotice?: AiPassNotice | null;
  onDismissAiPassNotice?: () => void;
  // 保持兼容类型签名（由 App 层管理）
  onSelectSlide?: (idx: number) => void;
  onSelectBranch?: (key: PresentationBranchKey) => void;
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

export const GameTableView: React.FC<GameTableViewProps> = ({
  gameId,
  gameTitle,
  ruleset = 'chinese',
  currentKyu,
  onChangeKyu,
  studyMode,
  opponentMode,
  playGuidanceMode = 'guided',
  setupDraft,
  setupPreviewBoard,
  setupStoneCounts,
  onEnterSetupMode,
  onChangeSetupTool,
  onChangeSetupToPlay,
  onClearSetupStones,
  onCancelSetupMode,
  onCommitSetupMode,
  playerColor,
  playerNumColor,
  currentBoard,
  currentDepth,
  currentMove,
  currentMoveIsPass,
  currentMoveColor,
  hasChildren,
  hasParent,
  hasSetup,
  totalMainLineMoves,
  isPlayFinished,
  isCountingConfirm,
  aiThinking,
  engineReady,
  canHumanPlayNow,
  confirmTap,
  showLiberties,
  hintCoord,
  hintLoading,
  spotlightCoord,
  boardDemo,
  demoBaseBoard,
  annotateMode,
  selectedPoints,
  liveSelectionContext,
  tacticalOverlay,
  onSelectTacticalOption,
  onHighlightTacticalStep,
  onCommitTacticalMove,
  onUndoAndPlayBest,
  onCloseTacticalOverlay,
  onOpenCurrentReviewOverlay,
  presentationState,
  activePresentationBranch,
  activeSlideMoveNum,
  onSelectSlide,
  onSelectStep,
  onToggleBranch,
  scoringState,
  judgmentOpen,
  judgmentData,
  judgmentLoading,
  onToggleJudgment,
  onDismissJudgment,
  onEnterCountingFromJudgment,
  onToggleDeadStoneChain,
  onConfirmManualScore,
  onCancelConfirmScore,
  onCloseScoringOverlay,
  onToggleScoringOverlay,
  onRequestManualCounting,
  onRequestResign,
  drillState,
  drillDisplayBoard,
  drillDisplayLastMove,
  liveSolvedBrief = null,
  onDismissLiveSolvedBrief,
  unsolvedMistakeCount,
  prevDrillMistake,
  nextDrillMistake,
  onOpenDrillMistake,
  onBackToDrillsBook,
  onDrillRetry,
  onDrillPlaySolution,
  onReturnFromDrill,
  onKeepOriginalLiveMove,
  onStartDrill,
  onPracticeActiveTacticalMove,
  onBackHome,
  onSwitchPlay,
  onContinuePlay,
  onSwitchReview,
  onExportSgf,
  onImportSgfClick,
  onOpenPhotoImport,
  onShareLink,
  onOpenNewGame,
  onOpenSettings,
  onOpenAccount,
  playerDisplayName,
  playerAvatarUrl,
  onPlayPoint,
  onChangeSelectedPoints,
  onExitAnnotateMode,
  onExitDemoPreview,
  onJumpMoveNumber,
  onStepBy,
  onUndo,
  onHint,
  onPass,
  coachDrawerOpen,
  onSetCoachDrawerOpen,
  connected,
  llmConfigured,
  authRequired = false,
  insufficientCredits = false,
  onOpenCredits,
  messages,
  activeFact,
  keyMoments,
  winrateCurve,
  analyzingMove,
  reviewTask,
  runningToolLabel,
  speechSupported,
  autoSpeak,
  speakingId,
  ttsStatusLabel = null,
  onDismissReviewError,
  onToggleAnnotateMode,
  onClearSelection,
  onToggleAutoSpeak,
  onSpeakMessage,
  onStopSpeaking,
  onOpenLatestFactPresentation,
  onOpenMomentSlide,
  onOpenMovePresentation,
  onOpenMessagePresentation,
  onAskMoveWhy,
  onRequestGameSummary,
  onJumpToNode,
  onCoachJumpToMoveNumber,
  onSpotlightCoord,
  onSendQuestion,
  themeMode,
  soundEnabled,
  boardPerspective,
  onToggleTheme,
  onToggleSound,
  onToggleBoardPerspective,
  showMoveNumbers = false,
  moveNumbers = null,
  onToggleMoveNumbers,
  aiPassNotice = null,
  onDismissAiPassNotice,
}) => {
  const { t } = useTranslation();
  const locale = useAppLocale();
  const saiName = t('common.characters.sai');
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [endMenuOpen, setEndMenuOpen] = useState(false);
  const [rankMenuOpen, setRankMenuOpen] = useState(false);
  const [dismissedWhisperId, setDismissedWhisperId] = useState<string | null>(null);
  const [transientSpotlight, setTransientSpotlight] = useState<{
    coord: string;
    depth: number;
  } | null>(null);
  const [whisperHovered, setWhisperHovered] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const rankRef = useRef<HTMLDivElement>(null);

  const isPlayMatchActive = !studyMode && playGuidanceMode === 'match' && !isPlayFinished;

  const renderMode = useMemo(
    () =>
      deriveBoardRenderMode({
        setupActive: Boolean(setupDraft),
        annotateMode,
        studyMode,
        isPlayMatchActive,
        isCountingConfirm,
        hasTactical: Boolean(tacticalOverlay),
        tacticalSource: tacticalOverlay?.model.source ?? null,
        hasPresentation: Boolean(presentationState && activePresentationBranch),
        hasScoringOverlay: Boolean(
          scoringState && (scoringState.mode === 'confirming' || scoringState.overlayVisible),
        ),
        hasScoringScore: Boolean(scoringState?.score),
        hasTerritory: Boolean(judgmentOpen && judgmentData),
        hasDemo: Boolean(boardDemo),
        hasLegacyDemoBoard: Boolean(!setupDraft && demoBaseBoard && demoBaseBoard !== currentBoard),
        hasDrill: Boolean(drillState),
        drillMode: drillState?.mode ?? null,
        hasLiveSolvedBrief: Boolean(liveSolvedBrief),
        showLiberties,
      }),
    [
      activePresentationBranch,
      annotateMode,
      boardDemo,
      currentBoard,
      demoBaseBoard,
      drillState,
      isCountingConfirm,
      isPlayMatchActive,
      judgmentData,
      judgmentOpen,
      liveSolvedBrief,
      presentationState,
      scoringState,
      setupDraft,
      showLiberties,
      studyMode,
      tacticalOverlay,
    ],
  );

  const boardPresentationProp = useMemo(
    () =>
      renderMode.showPresentation && presentationState && activePresentationBranch
        ? {
            branch: activePresentationBranch,
            step: presentationState.step,
          }
        : null,
    [activePresentationBranch, presentationState, renderMode.showPresentation],
  );
  const boardScoringViewProp = useMemo(
    () =>
      renderMode.showScoringView && scoringState?.score
        ? {
            deadStones: scoringState.deadStones,
            owner: scoringState.score.owner,
            interactiveDeadToggle: scoringState.mode === 'confirming',
          }
        : null,
    [renderMode.showScoringView, scoringState],
  );
  const boardTerritoryViewProp = useMemo(
    () =>
      renderMode.showTerritoryView && judgmentData
        ? {
            blackOwnership: judgmentData.blackOwnership,
            deadStones: judgmentData.deadStones,
          }
        : null,
    [judgmentData, renderMode.showTerritoryView],
  );
  const boardSelectedPointsProp = setupDraft ? EMPTY_SELECTED_POINTS : selectedPoints;
  const stageRef = useRef<HTMLDivElement>(null);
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

  // VR 第一人称视线微视差（仅更新 CSS 变量 --vr-rx / --vr-ry，零 React state 渲染开销）
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const lockFlat = Boolean(
      boardPerspective !== 'tilt' ||
        annotateMode ||
        setupDraft ||
        scoringState?.mode === 'confirming' ||
        judgmentOpen,
    );
    if (lockFlat) {
      el.style.setProperty('--vr-rx', '0deg');
      el.style.setProperty('--vr-ry', '0deg');
      return;
    }
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    if (still) return;

    let rafId = 0;
    let targetRx = 0;
    let targetRy = 0;
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      const nx = e.clientX / Math.max(1, window.innerWidth) - 0.5;
      const ny = e.clientY / Math.max(1, window.innerHeight) - 0.5;
      targetRy = nx * 0.75;
      targetRx = -ny * 0.55;
      if (!rafId) {
        rafId = window.requestAnimationFrame(() => {
          rafId = 0;
          el.style.setProperty('--vr-rx', `${targetRx.toFixed(2)}deg`);
          el.style.setProperty('--vr-ry', `${targetRy.toFixed(2)}deg`);
        });
      }
    };
    const onLeave = () => {
      el.style.setProperty('--vr-rx', '0deg');
      el.style.setProperty('--vr-ry', '0deg');
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    document.addEventListener('mouseleave', onLeave);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', onMove);
      document.removeEventListener('mouseleave', onLeave);
    };
  }, [annotateMode, boardPerspective, judgmentOpen, scoringState?.mode, setupDraft]);

  useEffect(() => {
    if (!moreMenuOpen && !endMenuOpen && !rankMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (moreMenuOpen && moreRef.current && !moreRef.current.contains(target)) {
        setMoreMenuOpen(false);
      }
      if (endMenuOpen && endRef.current && !endRef.current.contains(target)) {
        setEndMenuOpen(false);
      }
      if (rankMenuOpen && rankRef.current && !rankRef.current.contains(target)) {
        setRankMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMoreMenuOpen(false);
        setEndMenuOpen(false);
        setRankMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [moreMenuOpen, endMenuOpen, rankMenuOpen]);

  const isHumanVsHuman = opponentMode === 'human';
  const addressedPlayerName = (playerDisplayName ?? '').trim() || t('common.characters.hikaruShort');
  const blackSeat = getSeatCharacterMeta({
    color: BLACK,
    opponentMode,
    playerColor,
    playerDisplayName,
  });
  const whiteSeat = getSeatCharacterMeta({
    color: WHITE,
    opponentMode,
    playerColor,
    playerDisplayName,
  });
  const blackSeatLabel = blackSeat.label;
  const whiteSeatLabel = whiteSeat.label;
  const blackActive = !setupDraft && !isCountingConfirm && !isPlayFinished && currentBoard.toPlay === BLACK;
  const whiteActive = !setupDraft && !isCountingConfirm && !isPlayFinished && currentBoard.toPlay === WHITE;
  const blackPassed = !isCountingConfirm && currentMoveIsPass && currentMoveColor === BLACK;
  const whitePassed = !isCountingConfirm && currentMoveIsPass && currentMoveColor === WHITE;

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
    if (freshActiveFact && (freshActiveFact.grade === 'mistake' || freshActiveFact.grade === 'blunder')) {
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
  const whisper = useMemo<{
    id: string;
    text: string;
    tone: 'normal' | 'warn';
    coord: string | null;
    autoSpotlight: boolean;
  } | null>(() => {
    if (isPlayMatchActive || coachDrawerOpen || setupDraft || drillState || tacticalOverlay || liveSolvedBrief) return null;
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
      const isBad =
        freshActiveFact.grade === 'mistake' || freshActiveFact.grade === 'blunder';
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
    setupDraft,
    studyMode,
    tacticalOverlay,
  ]);

  const showWhisper = Boolean(whisper && whisper.id !== dismissedWhisperId);

  const activeWhisperCoordKey =
    showWhisper &&
    whisper?.autoSpotlight &&
    whisper.coord &&
    !tacticalOverlay &&
    !setupDraft &&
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
        Boolean(tacticalOverlay) ||
        Boolean(setupDraft) ||
        isCountingConfirm
      ) {
        return null;
      }
      return cur;
    });
  }, [currentDepth, isCountingConfirm, setupDraft, tacticalOverlay]);

  const effectiveSpotlightCoord =
    spotlightCoord ??
    (showWhisper && whisperHovered && whisper?.coord
      ? whisper.coord
      : transientSpotlight?.coord ?? null);

  const isLiveMistakeReveal = Boolean(
    drillState?.mode === 'live_mistake' && drillState.status === 'revealed',
  );

  // 桌面端右侧整栏全高佐为漫画大背景触发时机（按统一 sidePanel 仲裁结果驱动）
  const saiBackdropTone: SaiSpiritTone | null = useMemo(() => {
    if (coachDrawerOpen) return null;
    if (renderMode.sidePanel === 'tactical' && tacticalOverlay) {
      return resolveTacticalSaiTone(tacticalOverlay.model.source, isLiveMistakeReveal);
    }
    if (renderMode.sidePanel === 'drill' && drillState) {
      return resolveDrillSaiTone(drillState);
    }
    if (renderMode.sidePanel === 'solved_brief') {
      return 'praise';
    }
    return null;
  }, [
    coachDrawerOpen,
    drillState,
    isLiveMistakeReveal,
    renderMode.sidePanel,
    tacticalOverlay,
  ]);

  const sidePanelContent =
    renderMode.sidePanel === 'tactical' && tacticalOverlay ? (
      <BoardTacticalCard
        model={tacticalOverlay.model}
        activeOptionId={tacticalOverlay.activeOptionId}
        highlightedStep={tacticalOverlay.highlightedStep}
        isLiveMistakeReveal={isLiveMistakeReveal}
        slideNav={
          tacticalOverlay.model.source === 'demo' &&
          presentationState &&
          presentationState.slides.length > 1 &&
          onSelectSlide
            ? {
                index: presentationState.slideIdx,
                total: presentationState.slides.length,
                onSelectSlide,
              }
            : null
        }
        onSelectOption={onSelectTacticalOption}
        onHighlightStep={onHighlightTacticalStep}
        onCommitMove={onCommitTacticalMove}
        onUndoAndPlayBest={onUndoAndPlayBest}
        onAskCoachDetail={() => {
          onSetCoachDrawerOpen(true);
          if (tacticalOverlay.model.source === 'hint') {
            onSendQuestion(
              t('game.askHintQuestion', {
                coord: tacticalOverlay.model.options[0]?.anchorCoord ?? '',
              }),
              t('game.askHintLabel'),
            );
          } else {
            onAskMoveWhy();
          }
        }}
        onPracticeDrill={
          tacticalOverlay.model.source === 'mistake_alert' ||
          tacticalOverlay.model.source === 'review_fact'
            ? onPracticeActiveTacticalMove
            : undefined
        }
        onRetryDrill={drillState ? onDrillRetry : undefined}
        onNextDrill={
          drillState && nextDrillMistake
            ? () => onOpenDrillMistake(nextDrillMistake)
            : undefined
        }
        onClose={onCloseTacticalOverlay}
      />
    ) : renderMode.sidePanel === 'drill' && drillState ? (
      <MistakeRetryCard
        drillState={drillState}
        unsolvedMistakeCount={unsolvedMistakeCount}
        hasNextDrill={Boolean(nextDrillMistake)}
        playerDisplayName={playerDisplayName}
        onKeepOriginalLiveMove={onKeepOriginalLiveMove}
        onViewSolution={onDrillPlaySolution}
        onRetryDrill={onDrillRetry}
        onNextDrill={
          nextDrillMistake ? () => onOpenDrillMistake(nextDrillMistake) : undefined
        }
      />
    ) : renderMode.sidePanel === 'scoring' && scoringState ? (
      <div className="w-full max-w-[440px] lg:max-h-full lg:w-full lg:max-w-none lg:overflow-y-auto">
        <BoardScoringOverlay
          mode={scoringState.mode}
          opponentMode={opponentMode}
          playerNumColor={playerNumColor}
          playerDisplayName={playerDisplayName}
          playerAvatarUrl={playerAvatarUrl}
          headlineZh={scoringState.headlineZh}
          sublineZh={scoringState.sublineZh}
          winner={scoringState.winner}
          resultCode={scoringState.resultCode}
          resultMarginAbs={scoringState.resultMarginAbs}
          score={scoringState.score}
          growthFeedback={scoringState.growthFeedback}
          onConfirmScore={onConfirmManualScore}
          onCancelConfirm={onCancelConfirmScore}
          onStartNewGame={onOpenNewGame}
          onRequestGameSummary={() => {
            if (!studyMode && playGuidanceMode === 'match') {
              onSwitchReview();
            }
            onSetCoachDrawerOpen(true);
            onRequestGameSummary();
          }}
          onClose={onCloseScoringOverlay}
        />
      </div>
    ) : renderMode.sidePanel === 'judgment' && judgmentData ? (
      <div className="w-full max-w-[440px] lg:max-h-full lg:w-full lg:max-w-none lg:overflow-y-auto">
        <BoardScoringOverlay
          mode="judgment"
          opponentMode={opponentMode}
          playerNumColor={playerNumColor}
          playerDisplayName={playerDisplayName}
          playerAvatarUrl={playerAvatarUrl}
          headlineZh={judgmentData.headlineZh}
          judgment={judgmentData}
          judgmentLoading={judgmentLoading}
          canEnterCounting={!studyMode && !isPlayFinished && currentDepth >= 20}
          onEnterCounting={onEnterCountingFromJudgment}
          onClose={onDismissJudgment}
        />
      </div>
    ) : renderMode.sidePanel === 'solved_brief' && liveSolvedBrief ? (
      <MistakeSolvedBriefCard
        brief={liveSolvedBrief}
        onAskCoachDetail={() => {
          onSetCoachDrawerOpen(true);
          const playedPart = liveSolvedBrief.playedCoord
            ? t('game.askSolvedPlayedPart', { coord: liveSolvedBrief.playedCoord })
            : '';
          const bestPart =
            liveSolvedBrief.solvedCoord !== liveSolvedBrief.expectedCoord
              ? t('game.askSolvedBestPart', { coord: liveSolvedBrief.expectedCoord })
              : '';
          onSendQuestion(
            t('game.askSolvedDetailQuestion', {
              n: liveSolvedBrief.moveNum,
              played: playedPart,
              solved: liveSolvedBrief.solvedCoord,
              best: bestPart,
            }),
            t('game.askSolvedDetailLabel', {
              n: liveSolvedBrief.moveNum,
              coord: liveSolvedBrief.solvedCoord,
            }),
            { targetMoveNum: liveSolvedBrief.moveNum },
          );
        }}
        onClose={() => onDismissLiveSolvedBrief?.()}
      />
    ) : null;

  const isUnstartedPlay = !studyMode && !isPlayFinished && !isCountingConfirm && !hasParent && !hasSetup;
  const showSetupBtn = (isHumanVsHuman || isUnstartedPlay) && !isPlayFinished;
  const isBookDrill = Boolean(drillState && drillState.mode !== 'live_mistake');

  const renderWhisperText = (text: string) =>
    text.split(GO_COORD_SPLIT_RE).map((part, i) =>
      GO_COORD_TOKEN_RE.test(part) ? (
        <span
          key={i}
          className="mx-0.5 rounded bg-[var(--go-accent-soft)] px-1 py-0.5 font-bold text-[var(--go-accent-text)]"
        >
          {part}
        </span>
      ) : (
        <React.Fragment key={i}>{part}</React.Fragment>
      ),
    );

  return (
    <div
      ref={stageRef}
      className="relative flex min-h-0 w-full flex-1 flex-col gap-2 px-2.5 pt-[max(0.5rem,var(--app-safe-top))] pb-[max(0.5rem,var(--app-safe-bottom))] sm:px-4 lg:h-full lg:overflow-hidden lg:px-6 lg:py-2.5"
    >
      {/* 一、顶部悬浮交锋 HUD（乌木描金漆框 + 自定义段位玉牌） */}
      <header className="go-lacquer-frame relative z-30 flex min-h-[52px] shrink-0 items-center justify-between gap-2 rounded-lg px-3 py-1 sm:px-3.5">
        <CornerFiligree />

        {/* 左区：返回大厅 + 自定义段位腰牌弹出匣 */}
        <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={onBackHome}
            className="go-font-display gap-1 rounded-xl px-2 whitespace-nowrap text-[var(--go-text-2)] hover:text-[var(--go-accent-text)]"
            aria-label={t('game.backHomeAria')}
          >
            <ArrowLeft className="h-4 w-4" />
            <span className="hidden sm:inline">{t('game.backHome')}</span>
          </Button>

          <span className="hidden h-4 w-px bg-[var(--go-line)] sm:block" aria-hidden="true" />

          {isBookDrill && drillState ? (
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="go-seal shrink-0 px-2 py-0.5 text-xs font-bold">
                {t('drillCard.sealDrill')}
              </span>
              <span className="go-font-display truncate text-sm font-bold text-[var(--go-text-1)]">
                {t('common.moveNumber', { n: drillState.mistakeMoveNum })}
              </span>
            </div>
          ) : !studyMode && !isHumanVsHuman ? (
            <div ref={rankRef} className="relative flex min-w-0 items-center">
              <button
                type="button"
                onClick={() => {
                  playUiTick('open');
                  setRankMenuOpen((v) => !v);
                }}
                aria-haspopup="menu"
                aria-expanded={rankMenuOpen}
                aria-label={t('game.rankSelectAria')}
                className="go-btn-warm go-font-display relative inline-flex min-h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-bold whitespace-nowrap transition-all"
              >
                <TouchTarget axis="vertical" />
                <span>
                  {t(playGuidanceMode === 'match' ? 'game.rankLabelMatch' : 'game.rankLabel', {
                    rank: formatStandardRankForLocale(currentKyu, locale),
                  })}
                </span>
                <ChevronDown className="h-3.5 w-3.5 opacity-80" />
              </button>

              {rankMenuOpen && (
                <div
                  role="menu"
                  aria-label={t('game.rankMenuAria')}
                  className="go-lacquer-frame go-modal-unfold absolute top-full left-0 z-40 mt-2 max-h-[70dvh] w-[288px] overflow-y-auto rounded-lg p-3"
                >
                  <CornerFiligree />
                  <div className="mb-2 flex items-center justify-between px-0.5">
                    <span className="go-font-display text-sm font-bold text-[var(--go-text-1)]">
                      {t('game.rankAdjustTitle')}
                    </span>
                    <span className="go-seal-gold rounded px-2 py-0.5 text-xs font-bold">
                      {formatStandardRankForLocale(currentKyu, locale)}
                    </span>
                  </div>
                  <div className="space-y-2">
                    {RANK_GROUPS.map((grp) => (
                      <div key={grp.labelKey} className="flex items-start gap-1.5">
                        <span className="go-font-display w-11 shrink-0 pt-1 text-xs font-semibold text-[var(--go-text-3)]">
                          {t(grp.labelKey as never)}
                        </span>
                        <div className="grid flex-1 grid-cols-4 gap-1">
                          {grp.kyus.map((k) => {
                            const selected = k === currentKyu;
                            return (
                              <button
                                key={k}
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  playUiTick('switch');
                                  onChangeKyu(clampKyu(k));
                                  setRankMenuOpen(false);
                                }}
                                className={[
                                  'go-font-display relative min-h-8 rounded-lg border px-1 text-xs font-semibold transition',
                                  selected
                                    ? 'border-[var(--go-accent-border)] bg-[var(--go-accent-soft)] text-[var(--go-accent-text)]'
                                    : 'border-[var(--go-line)] bg-[var(--go-surface-2)]/70 text-[var(--go-text-2)] hover:border-[var(--go-accent-border)] hover:text-[var(--go-text-1)]',
                                ].join(' ')}
                              >
                                <TouchTarget axis="vertical" />
                                {formatStandardRankForLocale(k, locale)}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <span className="go-font-display truncate text-xs font-bold text-[var(--go-text-1)]">
              {gameTitle}
            </span>
          )}
        </div>

        {/* 中区：对称黑白交锋选手铭牌（近藤光 vs 藤原佐为 / 双人碁笥棋盒） */}
        {!isBookDrill && (
          <div className="hidden items-center gap-2 lg:flex">
            <div className="w-[168px] shrink-0 xl:w-[182px]">
              <GoBowlBadge
                color={BLACK}
                label={blackSeatLabel}
                avatarCharacter={blackSeat.character}
                avatarMood={blackSeat.character === 'sai' ? spiritMood : undefined}
                customAvatarUrl={blackSeat.character === 'hikaru' ? playerAvatarUrl : undefined}
                captures={currentBoard.captures[BLACK]}
                active={blackActive}
                thinking={blackActive && aiThinking}
                passed={blackPassed}
              />
            </div>
            <span className="go-seal-gold shrink-0 rounded px-2.5 py-1 text-xs font-bold tabular-nums">
              {setupDraft ? t('game.setup') : t('common.moveNumber', { n: currentDepth })}
            </span>
            <div className="w-[168px] shrink-0 xl:w-[182px]">
              <GoBowlBadge
                color={WHITE}
                label={whiteSeatLabel}
                avatarCharacter={whiteSeat.character}
                avatarMood={whiteSeat.character === 'sai' ? spiritMood : undefined}
                customAvatarUrl={whiteSeat.character === 'hikaru' ? playerAvatarUrl : undefined}
                captures={currentBoard.captures[WHITE]}
                active={whiteActive}
                thinking={whiteActive && aiThinking}
                passed={whitePassed}
              />
            </div>
          </div>
        )}

        {/* 右区：模式切换 + 视角/日夜/声效 + 棋局菜单 */}
        <div className="flex shrink-0 items-center gap-1">
          {isBookDrill && drillState ? (
            <>
              <Button
                variant="secondary"
                size="xs"
                disabled={!prevDrillMistake}
                onClick={() => prevDrillMistake && onOpenDrillMistake(prevDrillMistake)}
                aria-label={t('game.prevDrill')}
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{t('game.prevDrill')}</span>
              </Button>
              <Button
                variant="secondary"
                size="xs"
                disabled={!nextDrillMistake}
                onClick={() => nextDrillMistake && onOpenDrillMistake(nextDrillMistake)}
                aria-label={t('game.nextDrill')}
              >
                <span className="hidden sm:inline">{t('game.nextDrill')}</span>
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="xs"
                onClick={drillState.returnTo ? onReturnFromDrill : onBackToDrillsBook}
              >
                {drillState.returnTo
                  ? drillState.returnTo.view === 'play'
                    ? t('game.backToGame')
                    : t('game.backToReview')
                  : t('nav.drills')}
              </Button>
            </>
          ) : (
            <div className="go-segmented hidden items-center rounded-md p-0.5 sm:flex">
              <button
                type="button"
                onClick={onSwitchPlay}
                className={[
                  'go-font-display relative inline-flex min-h-7 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold transition',
                  !studyMode
                    ? 'go-segmented-active'
                    : 'text-[var(--go-text-2)] hover:text-[var(--go-text-1)]',
                ].join(' ')}
              >
                <TouchTarget axis="vertical" />
                <Swords className="h-3.5 w-3.5" />
                <span>{t('game.modePlay')}</span>
              </button>
              <button
                type="button"
                onClick={onSwitchReview}
                className={[
                  'go-font-display relative inline-flex min-h-7 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold transition',
                  studyMode
                    ? 'go-segmented-active'
                    : 'text-[var(--go-text-2)] hover:text-[var(--go-text-1)]',
                ].join(' ')}
              >
                <TouchTarget axis="vertical" />
                <BookOpen className="h-3.5 w-3.5" />
                <span>{t('game.modeReview')}</span>
              </button>
            </div>
          )}

          <IconButton
            size="md"
            onClick={onToggleBoardPerspective}
            aria-pressed={boardPerspective === 'tilt'}
            title={boardPerspective === 'tilt' ? t('game.perspectiveTiltTitle') : t('game.perspectiveFlatTitle')}
            aria-label={t('game.switchPerspective')}
            className="hidden sm:inline-flex"
          >
            <BoardPerspectiveIcon
              tilted={boardPerspective === 'tilt'}
              className={[
                'h-4 w-4',
                boardPerspective === 'tilt' ? 'text-[var(--go-accent)]' : '',
              ].join(' ')}
            />
          </IconButton>
          {onToggleMoveNumbers && (
            <IconButton
              size="md"
              onClick={onToggleMoveNumbers}
              aria-pressed={showMoveNumbers}
              title={showMoveNumbers ? t('game.hideNumbers') : t('game.showNumbers')}
              aria-label={showMoveNumbers ? t('game.hideNumbers') : t('game.showNumbers')}
            >
              <Hash className={['h-4 w-4', showMoveNumbers ? 'text-[var(--go-accent)]' : ''].join(' ')} />
            </IconButton>
          )}
          <IconButton
            size="md"
            onClick={onToggleTheme}
            title={themeMode === 'night' ? t('game.switchThemeDay') : t('game.switchThemeNight')}
            aria-label={t('nav.themeToggle')}
          >
            {themeMode === 'night' ? (
              <Sun className="h-4 w-4 text-[var(--go-accent)]" />
            ) : (
              <Moon className="h-4 w-4 text-[var(--go-accent)]" />
            )}
          </IconButton>
          <IconButton
            size="md"
            onClick={onToggleSound}
            title={soundEnabled ? t('game.soundOff') : t('game.soundOn')}
            aria-label={soundEnabled ? t('game.soundOff') : t('game.soundOn')}
          >
            {soundEnabled ? (
              <Volume2 className="h-4 w-4 text-[var(--go-accent)]" />
            ) : (
              <VolumeX className="h-4 w-4" />
            )}
          </IconButton>

          {/* 更多棋局操作菜单 */}
          <div ref={moreRef} className="relative">
            <IconButton
              size="md"
              onClick={() => setMoreMenuOpen((v) => !v)}
              aria-haspopup="menu"
              aria-expanded={moreMenuOpen}
              aria-label={t('game.moreMenu')}
            >
              <MoreHorizontal className="h-4 w-4" />
            </IconButton>
            {moreMenuOpen && (
              <div
                role="menu"
                className="go-lacquer-frame go-font-display go-modal-unfold absolute top-full right-0 z-40 mt-2 w-48 overflow-hidden rounded-lg p-1.5 text-xs"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    onOpenNewGame();
                  }}
                  className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left hover:bg-[var(--go-surface-2)]"
                >
                  <Plus className="h-3.5 w-3.5 text-[var(--go-accent)]" />
                  <span>{t('newGame.title')}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    onEnterSetupMode();
                  }}
                  className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left hover:bg-[var(--go-surface-2)]"
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                  <span>{t('game.sandboxSetup')}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    onToggleBoardPerspective();
                  }}
                  className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left hover:bg-[var(--go-surface-2)] sm:hidden"
                >
                  <BoardPerspectiveIcon tilted={boardPerspective !== 'tilt'} className="h-3.5 w-3.5" />
                  <span>{boardPerspective === 'tilt' ? t('game.tiltOff') : t('game.tiltOn')}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    if (studyMode) onSwitchPlay();
                    else onSwitchReview();
                  }}
                  className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left hover:bg-[var(--go-surface-2)] sm:hidden"
                >
                  {studyMode ? <Swords className="h-3.5 w-3.5" /> : <BookOpen className="h-3.5 w-3.5" />}
                  <span>{studyMode ? t('game.switchToPlay') : t('game.switchToReview')}</span>
                </button>
                <div className="my-1 border-t border-[var(--go-line)]" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    onOpenPhotoImport();
                  }}
                  className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left hover:bg-[var(--go-surface-2)]"
                >
                  <ScanLine className="h-3.5 w-3.5" />
                  <span>{t('home.photoImport')}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    onImportSgfClick();
                  }}
                  className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left hover:bg-[var(--go-surface-2)]"
                >
                  <FileUp className="h-3.5 w-3.5" />
                  <span>{t('importSgf.title')}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    onExportSgf();
                  }}
                  className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left hover:bg-[var(--go-surface-2)]"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>{t('game.exportSgf')}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    onShareLink();
                  }}
                  className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left hover:bg-[var(--go-surface-2)]"
                >
                  <Link2 className="h-3.5 w-3.5" />
                  <span>{t('game.copyLink')}</span>
                </button>
                <div className="my-1 border-t border-[var(--go-line)]" />
                {onOpenAccount && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      onOpenAccount();
                    }}
                    className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left hover:bg-[var(--go-surface-2)]"
                  >
                    <User className="h-3.5 w-3.5 text-[var(--go-accent)]" />
                    <span>{t('game.accountProfile')}</span>
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    onOpenSettings();
                  }}
                  className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left hover:bg-[var(--go-surface-2)]"
                >
                  <Settings className="h-3.5 w-3.5" />
                  <span>{t('nav.settings')}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* 窄屏/平板竖屏紧凑对峙条（lg 以下展示） */}
      {!isBookDrill && (
        <div className="flex shrink-0 items-center justify-center gap-1.5 lg:hidden">
          <GoBowlBadge
            color={BLACK}
            label={blackSeat.compactLabel}
            avatarCharacter={blackSeat.character}
            avatarMood={blackSeat.character === 'sai' ? spiritMood : undefined}
            customAvatarUrl={blackSeat.character === 'hikaru' ? playerAvatarUrl : undefined}
            captures={currentBoard.captures[BLACK]}
            active={blackActive}
            thinking={blackActive && aiThinking}
            passed={blackPassed}
          />
          <span className="go-seal-gold shrink-0 rounded px-2 py-0.5 text-xs font-bold tabular-nums">
            {setupDraft ? t('game.setup') : t('game.moveBadgeCompact', { n: currentDepth })}
          </span>
          <GoBowlBadge
            color={WHITE}
            label={whiteSeat.compactLabel}
            avatarCharacter={whiteSeat.character}
            avatarMood={whiteSeat.character === 'sai' ? spiritMood : undefined}
            customAvatarUrl={whiteSeat.character === 'hikaru' ? playerAvatarUrl : undefined}
            captures={currentBoard.captures[WHITE]}
            active={whiteActive}
            thinking={whiteActive && aiThinking}
            passed={whitePassed}
          />
        </div>
      )}

      {/* 二、中央固定棋盘剧场 + 右侧恒定战术指挥栏（棋盘零位移） */}
      <main className="relative flex min-h-0 flex-1 flex-col items-center justify-center gap-2.5 lg:flex-row lg:items-stretch lg:justify-center lg:gap-5">
        {/* 桌面端无界全高佐为漫画大背景层（置于 <main> 最底层，四边无硬裁切，折扇与长发完整舒展） */}
        {saiBackdropTone && (
          <div className="hidden lg:block">
            <SaiSpiritFigure variant="rail_backdrop" tone={saiBackdropTone} />
          </div>
        )}

        <section className="relative z-10 flex min-h-0 w-full flex-1 flex-col items-center justify-center lg:h-full lg:min-w-0">
          <Board19Svg
            board={setupPreviewBoard ?? drillDisplayBoard ?? currentBoard}
            demoBaseBoard={setupPreviewBoard ? null : demoBaseBoard}
            lastMove={
              setupPreviewBoard
                ? PASS
                : drillDisplayBoard
                  ? drillDisplayLastMove
                  : currentMoveIsPass
                    ? PASS
                    : currentMove
            }
            interactive={setupDraft ? true : canHumanPlayNow}
            confirmTap={setupDraft ? false : confirmTap}
            showLiberties={isPlayMatchActive ? false : showLiberties}
            moveNumbers={setupPreviewBoard || drillDisplayBoard || drillState ? null : moveNumbers}
            hintCoord={setupDraft ? null : hintCoord}
            spotlightCoord={effectiveSpotlightCoord}
            demo={renderMode.surface === 'setup' ? null : boardDemo}
            tacticalOverlay={renderMode.showTactical ? tacticalOverlay : null}
            onSelectTacticalOption={onSelectTacticalOption}
            onCommitTacticalMove={onCommitTacticalMove}
            onUndoAndPlayBest={onUndoAndPlayBest}
            onDismissTacticalOverlay={onCloseTacticalOverlay}
            presentation={boardPresentationProp}
            onSelectPresentationStep={onSelectStep}
            onTogglePresentationBranch={onToggleBranch}
            scoringView={boardScoringViewProp}
            territoryView={boardTerritoryViewProp}
            onDismissTerritoryView={onDismissJudgment}
            onToggleDeadStoneChain={onToggleDeadStoneChain}
            drillPlayedCoord={
              !setupDraft && drillState && drillState.status === 'trying'
                ? (drillState.playedCoord ?? null)
                : null
            }
            drillTriedCoords={
              !setupDraft && !tacticalOverlay && drillState?.status === 'trying'
                ? drillState.triedCoords
                : undefined
            }
            directionZone={
              !setupDraft &&
              !tacticalOverlay &&
              drillState?.status === 'trying' &&
              drillState.wrongAttemptCount >= DIRECTION_HINT_THRESHOLD
                ? (drillState.directionHint?.zoneBounds ?? null)
                : null
            }
            setupTool={setupDraft?.tool ?? null}
            annotateMode={renderMode.surface === 'annotate'}
            selectedPoints={boardSelectedPointsProp}
            onChangeSelectedPoints={onChangeSelectedPoints}
            onExitAnnotateMode={onExitAnnotateMode}
            onExitDemoPreview={onExitDemoPreview}
            onPlayPoint={onPlayPoint}
            perspectiveMode={boardPerspective}
            themeMode={themeMode}
          />
        </section>

        {/* 三、右侧常驻战术指挥栏（移动端顺排于棋盘下方） */}
        <div
          data-tactical-rail="true"
          data-sai-backdrop-active={saiBackdropTone ? 'true' : undefined}
          className={[
            'relative z-20 flex w-full shrink-0 flex-col items-center gap-1.5 lg:h-full lg:w-[364px] lg:items-stretch lg:justify-end lg:gap-2.5 lg:pr-1.5 lg:pb-3.5 xl:w-[396px] xl:pr-2.5 xl:pb-4',
            saiBackdropTone ? 'lg:pt-[clamp(150px,25vh,236px)]' : '',
          ].join(' ')}
        >
          {/* 层 A：动态战术 / 形势 / 战报卡槽 */}
          {sidePanelContent && (
            <div className="relative z-10 flex w-full justify-center lg:min-h-0 lg:flex-1 lg:flex-col lg:justify-end">
              {sidePanelContent}
            </div>
          )}

          {/* 层 B：桌面端弈灵坐镇条（对战模式隐藏） */}
          {!isPlayMatchActive && !coachDrawerOpen && (
            <div
              onMouseEnter={() => setWhisperHovered(true)}
              onMouseLeave={() => setWhisperHovered(false)}
              className={[
                'go-lacquer-frame go-font-display relative z-10 hidden items-center gap-2.5 rounded-lg px-3.5 py-2.5 text-sm lg:flex',
                showWhisper && whisper?.tone === 'warn'
                  ? 'border-rose-400/45 text-[var(--go-badge-rose-text)]'
                  : 'text-[var(--go-text-1)]',
              ].join(' ')}
            >
              <CharacterAvatar character="sai" mood={spiritMood} size="sm" decorative />
              <button
                type="button"
                onClick={() => onSetCoachDrawerOpen(true)}
                className="relative min-h-7 min-w-0 flex-1 text-left leading-snug hover:underline"
              >
                <TouchTarget axis="vertical" />
                {showWhisper && whisper ? (
                  renderWhisperText(whisper.text)
                ) : (
                  <span className="text-[var(--go-text-2)]">
                    {aiThinking
                      ? t('game.whisperThinking')
                      : studyMode
                        ? t('game.whisperReview')
                        : t('game.whisperPlay')}
                  </span>
                )}
              </button>
              {showWhisper && whisper && (
                <IconButton
                  size="sm"
                  onClick={() => setDismissedWhisperId(whisper.id)}
                  aria-label={t('game.whisperDismiss')}
                >
                  <X className="h-3 w-3" />
                </IconButton>
              )}
            </div>
          )}

          {/* 层 C：常驻战术技能盘（移动端单行紧凑，桌面端等宽满格矩阵） */}
          {studyMode && !drillState && !setupDraft && keyMoments.length > 0 && (
            <div className="flex max-w-full flex-wrap items-center justify-center gap-1.5 lg:justify-start">
              {keyMoments.map((km, idx) => {
                const isActive = currentDepth === km.moveNum;
                return (
                  <button
                    key={`${km.nodeId}-${km.moveNum}`}
                    type="button"
                    onClick={() => onOpenMomentSlide(idx)}
                    className={[
                      'go-font-display relative inline-flex min-h-8 items-center gap-1 rounded-full border px-2.5 text-xs font-semibold tabular-nums transition',
                      isActive
                        ? 'border-[var(--go-accent-border)] bg-[var(--go-accent-soft)] text-[var(--go-accent-text)]'
                        : 'border-[var(--go-line)] bg-[var(--go-surface-glass)] text-[var(--go-text-2)] hover:text-[var(--go-text-1)]',
                    ].join(' ')}
                  >
                    <TouchTarget axis="vertical" />
                    <Flame className="h-3 w-3 text-rose-400" />
                    <span>{t('common.moveNumberCompact', { n: km.moveNum })}</span>
                    {km.factSheet.ptLoss >= 1 && (
                      <span className="text-[var(--go-badge-rose-text)]">
                        -{t('common.pts', { n: km.factSheet.ptLoss })}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {/* AI 停一手后的点目提议（大局已定 / 引擎停一手），与停一手操作就近放在技能盘上方 */}
          {aiPassNotice && !setupDraft && !drillState && (
            <div
              role="status"
              data-ai-pass-notice={aiPassNotice.reason}
              className="go-lacquer-frame go-font-display relative z-10 flex w-full max-w-md flex-col gap-2.5 rounded-lg px-3.5 py-3 lg:max-w-none"
            >
              <div className="flex items-start gap-2">
                <Flag className="mt-0.5 h-4 w-4 shrink-0 text-[var(--go-accent)]" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-[var(--go-text-1)]">
                    {aiPassNotice.reason === 'decided'
                      ? t('game.passProposalTitle')
                      : t('game.enginePassTitle')}
                  </p>
                  <p className="mt-1 text-sm leading-relaxed text-[var(--go-text-2)]">
                    {aiPassNotice.reason === 'decided'
                      ? t('game.passProposalDesc', {
                          ruleset: formatRulesetNameForLocale(ruleset, locale),
                        })
                      : t('game.enginePassDesc', {
                          ruleset: formatRulesetNameForLocale(ruleset, locale),
                        })}
                  </p>
                </div>
              </div>
              <div className="flex gap-2">
                <Button variant="emerald" size="sm" onClick={onPass} className="flex-1 gap-1">
                  <Calculator className="h-3.5 w-3.5" />
                  <span>{t('game.passAndCount')}</span>
                </Button>
                <Button variant="ghost" size="sm" onClick={onDismissAiPassNotice} className="flex-1">
                  {t('game.keepPlaying')}
                </Button>
              </div>
            </div>
          )}

          <div
            className={[
              'go-lacquer-frame relative z-10 flex w-fit max-w-full flex-wrap items-center justify-center gap-1 rounded-lg px-2.5 py-2 sm:gap-1.5 sm:px-3 lg:w-full lg:flex-col lg:items-stretch lg:gap-1.5 lg:p-2.5',
              drillState && !annotateMode ? 'hidden' : '',
            ].join(' ')}
          >
            <CornerFiligree />
            {setupDraft ? (
              <>
                <div className="flex items-center gap-1 lg:grid lg:w-full lg:grid-cols-3 lg:gap-1.5">
                  <Button
                    variant={setupDraft.tool === 'black' ? 'primary' : 'subtle'}
                    size="sm"
                    onClick={() => onChangeSetupTool('black')}
                    aria-pressed={setupDraft.tool === 'black'}
                    className="gap-1.5 px-2.5 lg:w-full"
                  >
                    <span className="h-2.5 w-2.5 rounded-full bg-stone-950 ring-1 ring-white/50" />
                    <span>{t('game.setupBlack')}</span>
                  </Button>
                  <Button
                    variant={setupDraft.tool === 'white' ? 'primary' : 'subtle'}
                    size="sm"
                    onClick={() => onChangeSetupTool('white')}
                    aria-pressed={setupDraft.tool === 'white'}
                    className="gap-1.5 px-2.5 lg:w-full"
                  >
                    <span className="h-2.5 w-2.5 rounded-full bg-white ring-1 ring-stone-400" />
                    <span>{t('game.setupWhite')}</span>
                  </Button>
                  <Button
                    variant={setupDraft.tool === 'erase' ? 'primary' : 'subtle'}
                    size="sm"
                    onClick={() => onChangeSetupTool('erase')}
                    aria-pressed={setupDraft.tool === 'erase'}
                    className="gap-1 px-2.5 lg:w-full"
                  >
                    <Eraser className="h-3.5 w-3.5" />
                    <span>{t('game.setupErase')}</span>
                  </Button>
                </div>
                <span className="h-5 w-px bg-[var(--go-line)] lg:hidden" aria-hidden="true" />
                <div className="flex items-center gap-1 lg:grid lg:w-full lg:grid-cols-3 lg:gap-1.5">
                  <Button
                    variant={setupDraft.toPlay === 'black' ? 'warm' : 'secondary'}
                    size="sm"
                    onClick={() => onChangeSetupToPlay('black')}
                    className="lg:w-full"
                  >
                    {t('game.setupToPlayBlack')}
                  </Button>
                  <Button
                    variant={setupDraft.toPlay === 'white' ? 'warm' : 'secondary'}
                    size="sm"
                    onClick={() => onChangeSetupToPlay('white')}
                    className="lg:w-full"
                  >
                    {t('game.setupToPlayWhite')}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={setupStoneCounts.black + setupStoneCounts.white === 0}
                    onClick={onClearSetupStones}
                    className="gap-1 lg:w-full"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">{t('game.setupClear')}</span>
                  </Button>
                </div>
                <span className="h-5 w-px bg-[var(--go-line)] lg:hidden" aria-hidden="true" />
                <div className="flex items-center gap-1 lg:grid lg:w-full lg:grid-cols-2 lg:gap-1.5">
                  <Button variant="secondary" size="sm" onClick={onCancelSetupMode} className="gap-1 lg:w-full">
                    <X className="h-3.5 w-3.5" />
                    <span>{t('game.setupCancel')}</span>
                  </Button>
                  <Button variant="emerald" size="sm" onClick={onCommitSetupMode} className="gap-1 px-3 lg:w-full">
                    <Check className="h-3.5 w-3.5" />
                    <span>{t('game.setupDone')}</span>
                  </Button>
                </div>
              </>
            ) : drillState ? (
              <>
                <span className="go-font-display max-w-[210px] truncate px-1 text-xs font-semibold text-[var(--go-text-1)] sm:max-w-xs lg:w-full lg:max-w-none lg:py-0.5 lg:text-center">
                  {drillState.status === 'solved'
                    ? drillState.solvedQuality === 'best'
                      ? t('game.drillBest')
                      : t('game.drillGood')
                    : drillState.status === 'revealed'
                      ? t('game.drillSolution', { coord: drillState.expectedCoord })
                      : drillState.wrongAttemptCount >= DIRECTION_HINT_THRESHOLD
                        ? t('game.drillHintOn', {
                            count: drillState.wrongAttemptCount,
                            total: REVEAL_ANSWER_THRESHOLD,
                          })
                        : t('game.drillThinking', {
                            count: drillState.wrongAttemptCount,
                            total: REVEAL_ANSWER_THRESHOLD,
                          })}
                </span>
                <div className="flex items-center gap-1 sm:gap-1.5 lg:flex lg:w-full lg:gap-1.5 [&>button]:lg:flex-1">
                  {drillState.status === 'trying' &&
                    (drillState.mode === 'live_mistake' ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={onKeepOriginalLiveMove}
                      >
                        {t('drillCard.keepOriginal')}
                      </Button>
                    ) : (
                      <span className="go-font-display px-2 text-xs text-[var(--go-text-2)] lg:w-full lg:text-center">
                        {t('game.drillTapHint')}
                      </span>
                    ))}
                  {drillState.status === 'revealed' && drillState.mode === 'live_mistake' && (
                    <>
                      <Button variant="secondary" size="sm" onClick={onDrillRetry} className="gap-1">
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>{t('drillCard.retry')}</span>
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={onKeepOriginalLiveMove}
                      >
                        {t('game.drillKeepShort')}
                      </Button>
                    </>
                  )}
                  {drillState.status !== 'trying' && drillState.mode !== 'live_mistake' && (
                    <>
                      <Button variant="primary" size="sm" onClick={onDrillPlaySolution} className="gap-1">
                        <YiLingSigilIcon className="h-3.5 w-3.5 shrink-0" />
                        <span>{t('drillCard.viewSolution')}</span>
                      </Button>
                      <Button variant="secondary" size="sm" onClick={onDrillRetry} className="gap-1">
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>{t('drillCard.retry')}</span>
                      </Button>
                      {nextDrillMistake && (
                        <Button
                          variant="emerald"
                          size="sm"
                          onClick={() => onOpenDrillMistake(nextDrillMistake)}
                        >
                          {t('drillCard.nextDrill', { n: unsolvedMistakeCount })}
                        </Button>
                      )}
                    </>
                  )}
                </div>
              </>
            ) : studyMode ? (
              <>
                <div className="flex items-center gap-1 lg:w-full lg:justify-between">
                  <IconButton
                    size="md"
                    onClick={() => onJumpMoveNumber(0)}
                    disabled={currentDepth === 0}
                    aria-label={t('game.firstMove')}
                  >
                    <ChevronFirst className="h-4 w-4" />
                  </IconButton>
                  <IconButton
                    size="md"
                    onClick={() => onStepBy(-1)}
                    disabled={currentDepth === 0}
                    aria-label={t('game.prevMove')}
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </IconButton>
                  <div className="flex w-32 items-center gap-2 px-1 sm:w-44 lg:w-auto lg:min-w-0 lg:flex-1">
                    <input
                      type="range"
                      min={0}
                      max={Math.max(1, totalMainLineMoves)}
                      disabled={totalMainLineMoves === 0}
                      value={Math.min(currentDepth, totalMainLineMoves)}
                      onChange={(e) => onJumpMoveNumber(Number(e.target.value))}
                      className="h-2 w-full cursor-pointer accent-[var(--go-accent)] disabled:opacity-30"
                      aria-label={t('game.reviewSliderAria')}
                    />
                    <span className="go-font-display shrink-0 text-xs font-semibold text-[var(--go-text-2)] tabular-nums">
                      {currentDepth}/{totalMainLineMoves}
                    </span>
                  </div>
                  <IconButton
                    size="md"
                    onClick={() => onStepBy(1)}
                    disabled={currentDepth >= totalMainLineMoves && !hasChildren}
                    aria-label={t('game.nextMove')}
                  >
                    <ChevronRight className="h-4 w-4" />
                  </IconButton>
                  <IconButton
                    size="md"
                    onClick={() => onJumpMoveNumber(totalMainLineMoves)}
                    disabled={currentDepth >= totalMainLineMoves}
                    aria-label={t('game.lastMove')}
                  >
                    <ChevronLast className="h-4 w-4" />
                  </IconButton>
                </div>
                <span className="h-5 w-px bg-[var(--go-line)] lg:hidden" aria-hidden="true" />
                <div className="flex items-center gap-1 sm:gap-1.5 lg:grid lg:w-full lg:grid-cols-3 lg:gap-1.5">
                  <Button
                    variant={tacticalOverlay ? 'primary' : 'warm'}
                    size="sm"
                    disabled={!engineReady || hintLoading}
                    onClick={tacticalOverlay ? onCloseTacticalOverlay : onOpenCurrentReviewOverlay}
                    className="gap-1 lg:w-full"
                  >
                    <YiLingSigilIcon className="h-3.5 w-3.5 shrink-0" />
                    <span>{tacticalOverlay ? t('game.hideVariations') : t('game.showVariations')}</span>
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!engineReady || isCoachBusy || totalMainLineMoves < 4}
                    onClick={() => {
                      onSetCoachDrawerOpen(true);
                      onRequestGameSummary();
                    }}
                    className="gap-1 lg:w-full"
                  >
                    <Scale className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">{t('game.scanGame')}</span>
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={onContinuePlay}
                    className="gap-1 lg:w-full"
                  >
                    <Play className="h-3 w-3" />
                    <span className="hidden sm:inline">{t('game.continuePlay')}</span>
                  </Button>
                </div>
              </>
            ) : (
              <div
                className={[
                  'flex flex-wrap items-center justify-center gap-1 sm:gap-1.5 lg:grid lg:w-full lg:gap-1.5',
                  isPlayMatchActive
                    ? showSetupBtn
                      ? 'lg:grid-cols-2'
                      : 'lg:grid-cols-3'
                    : 'lg:grid-cols-3',
                ].join(' ')}
              >
                {!isPlayMatchActive && (
                  <Button
                    variant={tacticalOverlay?.model.source === 'hint' ? 'primary' : 'warm'}
                    size="sm"
                    disabled={aiThinking || !engineReady || isPlayFinished || hintLoading}
                    onClick={onHint}
                    className={[
                      'gap-1 px-2 sm:gap-1.5 sm:px-3 lg:w-full',
                      showSetupBtn ? 'lg:col-span-3' : '',
                    ].join(' ')}
                  >
                    <Lightbulb className="h-3.5 w-3.5" />
                    <span>{hintLoading ? t('game.hintThinking') : t('game.hint')}</span>
                  </Button>
                )}

                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!hasParent || isCountingConfirm}
                  onClick={onUndo}
                  className="gap-1 px-2 sm:px-2.5 lg:w-full"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>{t('game.undo')}</span>
                </Button>

                {!isPlayMatchActive && (
                  <Button
                    variant={judgmentOpen ? 'primary' : 'secondary'}
                    size="sm"
                    disabled={!engineReady && currentDepth < 8}
                    onClick={onToggleJudgment}
                    className="gap-1 px-2 sm:px-2.5 lg:w-full"
                  >
                    <Scale className="h-3.5 w-3.5" />
                    <span>{t('game.judgment')}</span>
                  </Button>
                )}

                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!canHumanPlayNow || isPlayFinished || isCountingConfirm}
                  onClick={onPass}
                  aria-label={t('game.pass')}
                  className="gap-1 px-2 sm:px-2.5 lg:w-full"
                >
                  <Pause className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">{t('game.pass')}</span>
                </Button>

                {showSetupBtn && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={onEnterSetupMode}
                    aria-label={t('game.setupTitle')}
                    className="gap-1 px-2 sm:px-2.5 lg:w-full"
                  >
                    <LayoutGrid className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">{t('game.setup')}</span>
                  </Button>
                )}

                {!isPlayMatchActive && (
                  <Button
                    variant={annotateMode ? 'primary' : 'ghost'}
                    size="sm"
                    onClick={onToggleAnnotateMode}
                    className="gap-1 px-2 sm:px-2.5 lg:w-full"
                    aria-label={t('coach.annotate')}
                    title={t('game.cannotDropTooltip')}
                  >
                    <Lasso className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">{t('coach.annotate')}</span>
                  </Button>
                )}

                {isPlayFinished ? (
                  <Button
                    variant="emerald"
                    size="sm"
                    onClick={onToggleScoringOverlay}
                    className="gap-1 px-2 sm:px-2.5 lg:w-full"
                  >
                    <Calculator className="h-3.5 w-3.5" />
                    <span>{t('game.showScoring')}</span>
                  </Button>
                ) : (
                  <div ref={endRef} className="relative lg:flex">
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={isCountingConfirm}
                      onClick={() => setEndMenuOpen((v) => !v)}
                      aria-label={t('game.endMenuAria')}
                      className="gap-1 px-2 hover:text-[var(--go-badge-rose-text)] sm:px-2.5 lg:w-full"
                    >
                      <Flag className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">{t('game.endMenu')}</span>
                    </Button>
                    {endMenuOpen && (
                      <div
                        role="menu"
                        className="go-lacquer-frame go-font-display go-modal-unfold absolute right-0 bottom-full z-40 mb-2 w-44 overflow-hidden rounded-lg p-1.5 text-xs"
                      >
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setEndMenuOpen(false);
                            onRequestManualCounting();
                          }}
                          className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left hover:bg-[var(--go-surface-2)]"
                        >
                          <Calculator className="h-3.5 w-3.5 text-emerald-400" />
                          <span>{t('game.countSettlement')}</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setEndMenuOpen(false);
                            onRequestResign();
                          }}
                          className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-[var(--go-badge-rose-text)] hover:bg-[var(--go-badge-rose-bg)]"
                        >
                          <Flag className="h-3.5 w-3.5" />
                          <span>{t('game.resignSettlement')}</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </main>

      {/* 四、移动端/窄屏右下角悬浮弈灵精灵 + 单句棋理气泡（对战模式隐藏） */}
      {!isPlayMatchActive && !coachDrawerOpen && (
        <div className="fixed right-[calc(0.875rem+env(safe-area-inset-right))] bottom-[calc(4.75rem+var(--app-safe-bottom))] z-30 flex items-end gap-2 sm:bottom-[calc(1rem+var(--app-safe-bottom))] lg:hidden">
          {showWhisper && whisper && (
            <div
              onMouseEnter={() => setWhisperHovered(true)}
              onMouseLeave={() => setWhisperHovered(false)}
              className={[
                'go-lacquer-frame go-font-display relative hidden max-w-[320px] items-center gap-2 rounded-lg px-3.5 py-2.5 text-sm shadow-lg sm:flex',
                whisper.tone === 'warn'
                  ? 'border-rose-400/45 text-[var(--go-badge-rose-text)]'
                  : 'text-[var(--go-text-1)]',
              ].join(' ')}
            >
              <button
                type="button"
                onClick={() => onSetCoachDrawerOpen(true)}
                className="relative min-h-7 min-w-0 flex-1 text-left leading-snug hover:underline"
              >
                <TouchTarget axis="vertical" />
                {renderWhisperText(whisper.text)}
              </button>
              <IconButton
                size="sm"
                onClick={() => setDismissedWhisperId(whisper.id)}
                aria-label={t('game.whisperDismiss')}
              >
                <X className="h-3 w-3" />
              </IconButton>
            </div>
          )}

          <button
            type="button"
            onClick={() => onSetCoachDrawerOpen(true)}
            aria-label={t('game.openCoachDrawer')}
            title={t('game.openCoachDrawerTitle')}
            className="go-glass-panel relative grid h-12 w-12 place-items-center rounded-full border-[var(--go-accent-border)] transition hover:scale-105 active:scale-95"
          >
            <CharacterAvatar character="sai" mood={spiritMood} size="md" decorative />
          </button>
        </div>
      )}

      {/* 五、按需滑出的毛玻璃藤原佐为棋理对话抽屉（对战模式隐藏） */}
      {!isPlayMatchActive && coachDrawerOpen && (
        <>
          <div
            className="fixed inset-0 z-40 bg-black/35 backdrop-blur-[1px] lg:hidden"
            onClick={() => onSetCoachDrawerOpen(false)}
            aria-hidden="true"
          />
          <aside
            role="dialog"
            aria-label={t('game.coachDrawerAria', { name: saiName })}
            className="go-modal-panel fixed top-[max(0.5rem,var(--app-safe-top))] right-[calc(0.5rem+env(safe-area-inset-right))] bottom-[max(0.5rem,var(--app-safe-bottom))] z-50 flex w-[calc(100vw-1rem)] max-w-[396px] flex-col overflow-hidden rounded-lg lg:top-3 lg:right-5 lg:bottom-4"
          >
            <div className="flex shrink-0 items-center justify-between border-b border-[var(--go-line)] bg-[var(--go-surface-header)]/80 px-3.5 py-2.5">
              <div className="flex items-center gap-2">
                <CharacterAvatar character="sai" mood={spiritMood} size="sm" decorative />
                <span className="go-font-display text-sm font-bold text-[var(--go-text-1)]">
                  {saiName}
                </span>
              </div>
              <IconButton
                size="sm"
                onClick={() => onSetCoachDrawerOpen(false)}
                aria-label={t('game.closeCoachDrawer')}
              >
                <X className="h-4 w-4" />
              </IconButton>
            </div>

            <div className="flex min-h-0 flex-1 flex-col">
              <CoachPanel
                embedded
                hideHeader
                connected={connected}
                llmConfigured={llmConfigured}
                authRequired={authRequired}
                insufficientCredits={insufficientCredits}
                playerDisplayName={playerDisplayName}
                playerAvatarUrl={playerAvatarUrl}
                onOpenCredits={
                  onOpenCredits
                    ? () => {
                        onSetCoachDrawerOpen(false);
                        onOpenCredits();
                      }
                    : undefined
                }
                onOpenAccount={
                  onOpenAccount
                    ? () => {
                        onSetCoachDrawerOpen(false);
                        onOpenAccount();
                      }
                    : undefined
                }
                onOpenSettings={() => {
                  onSetCoachDrawerOpen(false);
                  onOpenSettings();
                }}
                messages={messages}
                latestFact={activeFact}
                keyMoments={keyMoments}
                winrateCurve={winrateCurve}
                currentMoveNum={currentDepth}
                totalMoves={totalMainLineMoves}
                playerColor={playerColor}
                studyMode={studyMode}
                opponentMode={opponentMode}
                activeSpotlightCoord={spotlightCoord}
                presentationOpen={Boolean(tacticalOverlay || presentationState)}
                activeSlideMoveNum={tacticalOverlay?.model.moveNum ?? activeSlideMoveNum}
                analyzingMove={analyzingMove}
                reviewTask={reviewTask}
                runningToolLabel={runningToolLabel}
                speechSupported={speechSupported}
                autoSpeak={autoSpeak}
                speakingId={speakingId}
                ttsStatusLabel={ttsStatusLabel}
                annotateMode={annotateMode}
                selectionContext={liveSelectionContext}
                hideLatestFactSolution={Boolean(
                  drillState?.status === 'trying' &&
                    activeFact?.moveNum === drillState.mistakeMoveNum,
                )}
                hideSolutionMoveNum={
                  drillState?.status === 'trying' ? drillState.mistakeMoveNum : null
                }
                onDismissReviewError={onDismissReviewError}
                onToggleAnnotateMode={() => {
                  onSetCoachDrawerOpen(false);
                  onToggleAnnotateMode();
                }}
                onClearSelection={onClearSelection}
                onToggleAutoSpeak={onToggleAutoSpeak}
                onSpeakMessage={onSpeakMessage}
                onStopSpeaking={onStopSpeaking}
                onStartDrill={() => {
                  onSetCoachDrawerOpen(false);
                  onStartDrill();
                }}
                onOpenLatestFactPresentation={onOpenLatestFactPresentation}
                onOpenMomentSlide={onOpenMomentSlide}
                onOpenMovePresentation={onOpenMovePresentation}
                onOpenMessagePresentation={onOpenMessagePresentation}
                onAskMoveWhy={onAskMoveWhy}
                onRequestGameSummary={onRequestGameSummary}
                onJumpToNode={onJumpToNode}
                onJumpToMoveNumber={onCoachJumpToMoveNumber}
                onSpotlightCoord={onSpotlightCoord}
                onSendQuestion={onSendQuestion}
                aiThinking={aiThinking}
              />
            </div>
          </aside>
        </>
      )}
    </div>
  );
};
