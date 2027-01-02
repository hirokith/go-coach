import type { GoRuleset } from '../../../shared/rules';
import type { ChatMessageRecord } from '../../../shared/protocol';
import type {
  BoardDemoInstruction,
  BoardSelectionContext,
  KeyMomentItem,
  MoveFactSheet,
  OpponentMode,
  PlayerColor,
  PlayGuidanceMode,
} from '../../../shared/types';
import type { Board19, StoneNumColor } from '../../core/board19';
import type { DrillSessionState, LiveMistakeSolvedBrief } from '../../core/drillSession';
import type { MistakeDrillItem } from '../../core/mistakeBook';
import type { PresentationBranch } from '../../core/presentation19';
import type { BoardSetupDraft, SetupTool } from '../../core/setup19';
import type { TacticalOverlayModel } from '../../core/tacticalOverlay19';
import type { BoardPerspective, GoThemeMode } from '../../core/theme';
import type { ActiveScoringState } from '../../core/workbenchHelpers';
import type { TerritoryJudgment19, WinratePoint19 } from '../../engine/mcts19';
import type { AiPassNotice } from '../../hooks/useGamePlayActions';
import type { PresentationPlaybackState } from '../../hooks/usePresentationSlides';
import type { ReviewTaskProgress } from '../CoachPanel';

export interface TacticalOverlayState {
  model: TacticalOverlayModel;
  activeOptionId: string;
  highlightedStep: number | null;
  sourceNodeId?: string;
  sourceFact?: MoveFactSheet;
  drillSessionKey?: string;
  drillSyncedState?: DrillSessionState;
}

export interface TableGameMeta {
  gameId: string;
  gameTitle: string;
  ruleset?: GoRuleset;
  currentKyu: number;
  studyMode: boolean;
  opponentMode: OpponentMode;
  playGuidanceMode?: PlayGuidanceMode;
  playerColor: PlayerColor;
  playerNumColor: StoneNumColor;
}

export interface TablePlayerInfo {
  displayName?: string;
  avatarUrl?: string | null;
}

export interface TableBoardState {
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
  moveNumbers?: ReadonlyMap<number, number> | null;
}

export interface TableBoardActions {
  onPlayPoint: (p: number) => void;
  onJumpMoveNumber: (moveNum: number) => void;
  onStepBy: (delta: number) => void;
  onUndo: () => void;
  onHint: () => void;
  onPass: () => void;
  onChangeKyu: (kyu: number) => void;
}

export interface TableBoardInteractionState {
  hintLoading: boolean;
  spotlightCoord: string | null;
  boardDemo: BoardDemoInstruction | null;
  demoBaseBoard: Board19 | null;
  annotateMode: boolean;
  selectedPoints: readonly number[];
  liveSelectionContext: BoardSelectionContext | null;
}

export interface TableBoardInteractionActions {
  onChangeSelectedPoints: (pts: number[]) => void;
  onToggleAnnotateMode: () => void;
  onClearSelection: () => void;
  onExitAnnotateMode: () => void;
  onExitDemoPreview: () => void;
}

export interface TableSetupState {
  draft: BoardSetupDraft | null;
  previewBoard: Board19 | null;
  stoneCounts: { black: number; white: number };
}

export interface TableSetupActions {
  onEnter: () => void;
  onChangeTool: (tool: SetupTool) => void;
  onChangeToPlay: (toPlay: PlayerColor) => void;
  onClearStones: () => void;
  onCancel: () => void;
  onCommit: () => void;
}

export interface TableTacticalActions {
  onSelectOption: (optionId: string) => void;
  onHighlightStep: (step: number | null) => void;
  onCommitMove: (pt: number) => void;
  onUndoAndPlayBest: (bestPt: number) => void;
  onClose: () => void;
  onOpenCurrentReview: () => void;
}

export interface TablePresentationState {
  state: PresentationPlaybackState | null;
  activeBranch: PresentationBranch | null;
  activeSlideMoveNum: number | null;
}

export interface TablePresentationActions {
  onSelectSlide?: (idx: number) => void;
  onSelectStep: (step: number) => void;
  onToggleBranch: () => void;
}

export interface TableScoringState {
  scoringState: ActiveScoringState | null;
  judgmentOpen: boolean;
  judgmentData: TerritoryJudgment19 | null;
  judgmentLoading: boolean;
}

export interface TableScoringActions {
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
}

export interface TableDrillState {
  state: DrillSessionState | null;
  displayBoard: Board19 | null;
  displayLastMove: number;
  liveSolvedBrief?: LiveMistakeSolvedBrief | null;
  unsolvedMistakeCount: number;
  prevMistake: MistakeDrillItem | null;
  nextMistake: MistakeDrillItem | null;
}

export interface TableDrillActions {
  onOpenMistake: (item: MistakeDrillItem) => void;
  onBackToBook: () => void;
  onRetry: () => void;
  onPlaySolution: () => void;
  onReturnFromDrill: () => void;
  onKeepOriginalLiveMove?: () => void;
  onStartDrill: () => void;
  onPracticeActiveTacticalMove: () => void;
  onDismissLiveSolvedBrief?: () => void;
}

export interface TableCoachState {
  drawerOpen: boolean;
  connected: boolean;
  llmConfigured: boolean;
  authRequired?: boolean;
  insufficientCredits?: boolean;
  messages: ChatMessageRecord[];
  activeFact: MoveFactSheet | null;
  keyMoments: KeyMomentItem[];
  winrateCurve: WinratePoint19[];
  analyzingMove: boolean;
  reviewTask: ReviewTaskProgress | null;
  runningToolLabel: string | null;
}

export interface TableCoachActions {
  onSetDrawerOpen: (open: boolean) => void;
  onDismissReviewError: () => void;
  onOpenLatestFactPresentation: () => void;
  onOpenMomentSlide: (idx: number) => void;
  onOpenMovePresentation: (moveNum: number, msg?: ChatMessageRecord) => void;
  onOpenMessagePresentation: (msg: ChatMessageRecord) => void;
  onAskMoveWhy: () => void;
  onRequestGameSummary: () => void;
  onJumpToNode: (nodeId: string, demo?: BoardDemoInstruction) => void;
  onJumpToMoveNumber: (targetMove: number) => void;
  onSpotlightCoord: (coord: string | null, contextMsg?: ChatMessageRecord) => void;
  onSendQuestion: (
    q: string,
    label?: string,
    opts?: { targetMoveNum?: number },
  ) => void;
}

export interface TableSpeechControl {
  supported: boolean;
  autoSpeak: boolean;
  speakingId: string | null;
  statusLabel?: string | null;
  onToggleAutoSpeak: () => void;
  onSpeakMessage: (msg: ChatMessageRecord) => void;
  onStopSpeaking: () => void;
}

export interface TablePreferencesState {
  themeMode: GoThemeMode;
  soundEnabled: boolean;
  boardPerspective: BoardPerspective;
  confirmTap: boolean;
  showLiberties: boolean;
  showMoveNumbers?: boolean;
}

export interface TablePreferenceActions {
  onToggleTheme: () => void;
  onToggleSound: () => void;
  onToggleBoardPerspective: () => void;
  onToggleMoveNumbers?: () => void;
}

export interface TableNavigationActions {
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
  onOpenFeedback?: () => void;
  onOpenSettlementFeedback?: () => void;
  onOpenAccount?: () => void;
  onOpenCredits?: () => void;
}

export interface GameTableViewProps {
  game: TableGameMeta;
  player?: TablePlayerInfo;
  board: TableBoardState;
  boardActions: TableBoardActions;
  interaction: TableBoardInteractionState;
  interactionActions: TableBoardInteractionActions;
  setup: TableSetupState;
  setupActions: TableSetupActions;
  tacticalOverlay: TacticalOverlayState | null;
  tacticalActions: TableTacticalActions;
  presentation: TablePresentationState;
  presentationActions: TablePresentationActions;
  scoring: TableScoringState;
  scoringActions: TableScoringActions;
  drill: TableDrillState;
  drillActions: TableDrillActions;
  coach: TableCoachState;
  coachActions: TableCoachActions;
  speech: TableSpeechControl;
  preferences: TablePreferencesState;
  preferenceActions: TablePreferenceActions;
  navigation: TableNavigationActions;
  aiPassNotice?: AiPassNotice | null;
  onDismissAiPassNotice?: () => void;
}
