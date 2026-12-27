import React from 'react';
import type { ChatMessageRecord } from '../../shared/protocol';
import type {
  BoardDemoInstruction,
  BoardSelectionContext,
  KeyMomentItem,
  MoveFactSheet,
  OpponentMode,
  PlayerColor,
} from '../../shared/types';
import { BLACK, type Board19, PASS, type StoneNumColor, WHITE } from '../core/board19';
import type { AppRouteView } from '../core/gameRouter';
import type { MistakeDrillItem } from '../core/mistakeBook';
import type { PresentationBranch, PresentationBranchKey } from '../core/presentation19';
import type { BoardSetupDraft, SetupTool } from '../core/setup19';
import type { BoardPerspective, GoThemeMode } from '../core/theme';
import type { ActiveScoringState } from '../core/workbenchHelpers';
import type { TerritoryJudgment19, WinratePoint19 } from '../engine/mcts19';
import type { PresentationPlaybackState } from '../hooks/usePresentationSlides';
import { Board19Svg } from './Board19Svg';
import { BoardControlBar } from './BoardControlBar';
import { BoardPresentationOverlay } from './BoardPresentationOverlay';
import { BoardScoringOverlay } from './BoardScoringOverlay';
import { CoachPanel, type ReviewTaskProgress } from './CoachPanel';
import { DrillPanel, type DrillSessionState } from './DrillPanel';
import { WorkbenchHeader } from './WorkbenchHeader';

export interface BoardWorkbenchViewProps {
  activeView: AppRouteView;
  gameId: string;
  gameTitle: string;
  currentKyu: number;
  onChangeKyu: (kyu: number) => void;
  studyMode: boolean;
  opponentMode: OpponentMode;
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
  spotlightCoord: string | null;
  boardDemo: BoardDemoInstruction | null;
  demoBaseBoard: Board19 | null;
  annotateMode: boolean;
  selectedPoints: readonly number[];
  liveSelectionContext: BoardSelectionContext | null;
  // 推演状态
  presentationState: PresentationPlaybackState | null;
  activePresentationBranch: PresentationBranch | null;
  activeSlideMoveNum: number | null;
  onSelectSlide: (idx: number) => void;
  onSelectBranch: (key: PresentationBranchKey) => void;
  onSelectStep: (step: number) => void;
  onToggleBranch: () => void;
  onClosePresentation: () => void;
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
  drillSolvedCount: number;
  unsolvedMistakeCount: number;
  masteredMistakeCount: number;
  prevDrillMistake: MistakeDrillItem | null;
  nextDrillMistake: MistakeDrillItem | null;
  onOpenDrillMistake: (item: MistakeDrillItem) => void;
  onBackToDrillsBook: () => void;
  onDrillHint: () => void;
  onDrillReveal: () => void;
  onDrillRetry: () => void;
  onDrillPlaySolution: () => void;
  onDrillViewOriginalReview: () => void;
  onReturnFromDrill: () => void;
  onStartDrill: () => void;
  onPracticeKeyMoment: (moment: KeyMomentItem) => void;
  onPracticeActivePresentationSlide: () => void;
  // 顶部与棋盘操作
  onSwitchPlay: () => void;
  onContinuePlay: () => void;
  onSwitchReview: () => void;
  onExportSgf: () => void;
  onShareLink: () => void;
  onOpenNewGame: () => void;
  onPlayPoint: (p: number) => void;
  onChangeSelectedPoints: (pts: number[]) => void;
  onExitAnnotateMode: () => void;
  onExitDemoPreview: () => void;
  onJumpMoveNumber: (moveNum: number) => void;
  onStepBy: (delta: number) => void;
  onUndo: () => void;
  onHint: () => void;
  onPass: () => void;
  // 教练面板
  connected: boolean;
  llmConfigured: boolean;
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
  onSendQuestion: (q: string, label?: string) => void;
  themeMode: GoThemeMode;
  boardPerspective: BoardPerspective;
  onToggleBoardPerspective: () => void;
}

export const BoardWorkbenchView: React.FC<BoardWorkbenchViewProps> = ({
  activeView,
  gameId,
  gameTitle,
  currentKyu,
  onChangeKyu,
  studyMode,
  opponentMode,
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
  spotlightCoord,
  boardDemo,
  demoBaseBoard,
  annotateMode,
  selectedPoints,
  liveSelectionContext,
  presentationState,
  activePresentationBranch,
  activeSlideMoveNum,
  onSelectSlide,
  onSelectBranch,
  onSelectStep,
  onToggleBranch,
  onClosePresentation,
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
  drillSolvedCount,
  unsolvedMistakeCount,
  masteredMistakeCount,
  prevDrillMistake,
  nextDrillMistake,
  onOpenDrillMistake,
  onBackToDrillsBook,
  onDrillHint,
  onDrillReveal,
  onDrillRetry,
  onDrillPlaySolution,
  onDrillViewOriginalReview,
  onReturnFromDrill,
  onStartDrill,
  onPracticeKeyMoment,
  onPracticeActivePresentationSlide,
  onSwitchPlay,
  onContinuePlay,
  onSwitchReview,
  onExportSgf,
  onShareLink,
  onOpenNewGame,
  onPlayPoint,
  onChangeSelectedPoints,
  onExitAnnotateMode,
  onExitDemoPreview,
  onJumpMoveNumber,
  onStepBy,
  onUndo,
  onHint,
  onPass,
  connected,
  llmConfigured,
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
  boardPerspective,
  onToggleBoardPerspective,
}) => {
  const lastMessage = messages[messages.length - 1];
  const isCoachBusy = Boolean(
    (reviewTask && reviewTask.stage !== 'error') ||
      runningToolLabel ||
      (lastMessage &&
        lastMessage.role === 'assistant' &&
        (lastMessage.status === 'streaming' || lastMessage.status === 'waiting_client_tool')),
  );

  const presentationFocus = Boolean(!annotateMode && presentationState && activePresentationBranch);

  const dynamicStatusSlot =
    presentationFocus && presentationState && activePresentationBranch ? (
      <BoardPresentationOverlay
        slides={presentationState.slides}
        activeSlideIdx={presentationState.slideIdx}
        activeBranch={activePresentationBranch}
        currentStep={presentationState.step}
        backLabel={drillState ? '返回题目' : studyMode ? '返回棋谱' : '返回对局'}
        onSelectSlide={onSelectSlide}
        onSelectBranch={onSelectBranch}
        onSelectStep={onSelectStep}
        onPracticeMoment={drillState ? undefined : onPracticeKeyMoment}
        onPracticeCurrentSlide={drillState ? undefined : onPracticeActivePresentationSlide}
        onClose={onClosePresentation}
      />
    ) : !annotateMode && !studyMode && scoringState?.overlayVisible ? (
      <BoardScoringOverlay
        mode={scoringState.mode}
        opponentMode={opponentMode}
        playerNumColor={playerNumColor}
        headlineZh={scoringState.headlineZh}
        sublineZh={scoringState.sublineZh}
        score={scoringState.score}
        onConfirmScore={onConfirmManualScore}
        onCancelConfirm={onCancelConfirmScore}
        onRequestGameSummary={onRequestGameSummary}
        onClose={onCloseScoringOverlay}
      />
    ) : !annotateMode && judgmentOpen && judgmentData ? (
      <BoardScoringOverlay
        mode="judgment"
        opponentMode={opponentMode}
        playerNumColor={playerNumColor}
        headlineZh={judgmentData.headlineZh}
        judgment={judgmentData}
        judgmentLoading={judgmentLoading}
        canEnterCounting={!studyMode && !isPlayFinished && currentDepth >= 20}
        onEnterCounting={onEnterCountingFromJudgment}
        onClose={onDismissJudgment}
      />
    ) : null;

  return (
    <main className="mx-auto grid min-h-0 w-full max-w-[1600px] flex-1 grid-cols-1 gap-2.5 px-2.5 pt-2.5 pb-[calc(0.625rem+var(--app-safe-bottom))] sm:px-3.5 lg:grid-cols-[minmax(0,1fr)_344px] lg:grid-rows-[minmax(0,1fr)] lg:gap-3 lg:overflow-hidden lg:px-3 lg:pt-[calc(0.625rem+var(--app-safe-top))] lg:pb-[calc(0.625rem+var(--app-safe-bottom))] xl:grid-cols-[minmax(0,1fr)_384px] 2xl:grid-cols-[minmax(0,1fr)_416px]">
      {/* 左侧全高纯粹棋盘舞台（无全宽顶栏与底部常驻栏） */}
      <section className="flex min-h-0 flex-col items-center justify-center lg:h-full">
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
          showLiberties={showLiberties}
          hintCoord={setupDraft ? null : hintCoord}
          spotlightCoord={spotlightCoord}
          demo={setupDraft ? null : boardDemo}
          presentation={
            !setupDraft && presentationState && activePresentationBranch
              ? {
                  branch: activePresentationBranch,
                  step: presentationState.step,
                }
              : null
          }
          onSelectPresentationStep={onSelectStep}
          onTogglePresentationBranch={onToggleBranch}
          scoringView={
            !setupDraft &&
            !studyMode &&
            !presentationState &&
            !boardDemo &&
            scoringState?.score &&
            (scoringState.mode === 'confirming' || scoringState.overlayVisible)
              ? {
                  deadStones: scoringState.deadStones,
                  owner: scoringState.score.owner,
                  interactiveDeadToggle: scoringState.mode === 'confirming',
                }
              : null
          }
          territoryView={
            !setupDraft &&
            !presentationState &&
            !boardDemo &&
            !isCountingConfirm &&
            !scoringState?.overlayVisible &&
            judgmentOpen &&
            judgmentData
              ? {
                  blackOwnership: judgmentData.blackOwnership,
                  deadStones: judgmentData.deadStones,
                }
              : null
          }
          onDismissTerritoryView={onDismissJudgment}
          onToggleDeadStoneChain={onToggleDeadStoneChain}
          drillPlayedCoord={
            !setupDraft && drillState && drillState.status === 'trying'
              ? (drillState.playedCoord ?? null)
              : null
          }
          setupTool={setupDraft?.tool ?? null}
          annotateMode={setupDraft ? false : annotateMode}
          selectedPoints={setupDraft ? [] : selectedPoints}
          onChangeSelectedPoints={onChangeSelectedPoints}
          onExitAnnotateMode={onExitAnnotateMode}
          onExitDemoPreview={onExitDemoPreview}
          onPlayPoint={onPlayPoint}
          perspectiveMode={boardPerspective}
          themeMode={themeMode}
        />
      </section>

      {/* 右侧悬浮毛玻璃战术舱（不设 overflow-hidden 以避免下拉菜单被裁切） */}
      <aside className="go-glass-panel flex h-[580px] max-h-[82dvh] min-h-0 flex-col rounded-2xl lg:h-full lg:max-h-none">
        {/* 第 1 层：紧凑对局顶栏 */}
        <WorkbenchHeader
          activeView={activeView}
          gameTitle={gameTitle}
          opponentMode={opponentMode}
          currentKyu={currentKyu}
          onChangeKyu={onChangeKyu}
          boardPerspective={boardPerspective}
          onToggleBoardPerspective={onToggleBoardPerspective}
          drill={
            drillState
              ? {
                  mistakeMoveNum: drillState.mistakeMoveNum,
                  gameTitle: drillState.gameTitle,
                  hasPrev: Boolean(prevDrillMistake),
                  hasNext: Boolean(nextDrillMistake),
                  ...(drillState.returnTo
                    ? {
                        returnLabelZh:
                          drillState.returnTo.view === 'play' ? '返回对局' : '返回复盘',
                        onReturnFromDrill,
                      }
                    : {}),
                  onBackToDrillsBook,
                  onPrev: () => prevDrillMistake && onOpenDrillMistake(prevDrillMistake),
                  onNext: () => nextDrillMistake && onOpenDrillMistake(nextDrillMistake),
                  onViewOriginalReview: onDrillViewOriginalReview,
                }
              : null
          }
          onSwitchPlay={onSwitchPlay}
          onSwitchReview={onSwitchReview}
          onExportSgf={onExportSgf}
          onShareLink={onShareLink}
          onOpenNewGame={onOpenNewGame}
        />

        {/* 第 2 层：状态驱动操作控制条（「讲这一手」专注模式下收起） */}
        {!drillState && !presentationFocus && (
          <BoardControlBar
            gameId={gameId}
            studyMode={studyMode}
            opponentMode={opponentMode}
            setupDraft={setupDraft}
            setupStoneCounts={setupStoneCounts}
            onEnterSetupMode={onEnterSetupMode}
            onChangeSetupTool={onChangeSetupTool}
            onChangeSetupToPlay={onChangeSetupToPlay}
            onClearSetupStones={onClearSetupStones}
            onCancelSetupMode={onCancelSetupMode}
            onCommitSetupMode={onCommitSetupMode}
            isPlayFinished={isPlayFinished}
            finishedHeadlineZh={scoringState?.headlineZh}
            scoringOverlayVisible={Boolean(scoringState?.overlayVisible)}
            isCountingConfirm={isCountingConfirm}
            aiThinking={aiThinking}
            engineReady={engineReady}
            canHumanPlayNow={canHumanPlayNow}
            judgmentOpen={judgmentOpen}
            currentDepth={currentDepth}
            totalMainLineMoves={totalMainLineMoves}
            hasChildren={hasChildren}
            hasParent={hasParent}
            hasSetup={hasSetup}
            toPlay={currentBoard.toPlay}
            lastMoveIsPass={currentMoveIsPass}
            lastMoveColor={currentMoveColor}
            playerNumColor={playerNumColor}
            playerColor={playerColor}
            blackCaptures={currentBoard.captures[BLACK]}
            whiteCaptures={currentBoard.captures[WHITE]}
            isCoachBusy={isCoachBusy}
            speechSupported={speechSupported}
            autoSpeak={autoSpeak}
            onToggleAutoSpeak={onToggleAutoSpeak}
            onRequestGameSummary={onRequestGameSummary}
            onJumpMoveNumber={onJumpMoveNumber}
            onStepBy={onStepBy}
            onToggleJudgment={onToggleJudgment}
            onContinuePlay={onContinuePlay}
            onToggleScoringOverlay={onToggleScoringOverlay}
            onUndo={onUndo}
            onHint={onHint}
            onPass={onPass}
            onRequestManualCounting={onRequestManualCounting}
            onRequestResign={onRequestResign}
          />
        )}

        {/* 第 3 层：按需弹出动态态势卡槽（平时高度为 0，弹出时左侧棋盘零抖动） */}
        {dynamicStatusSlot && (
          <div className="shrink-0 border-b border-[var(--go-line)] bg-[var(--go-surface-2)]/70 px-2.5 py-2">
            {dynamicStatusSlot}
          </div>
        )}

        {/* 第 4 层：老师对话区 / 错题闯关任务区 */}
        {drillState ? (
          <DrillPanel
            embedded
            drill={drillState}
            solvedCount={drillSolvedCount}
            unsolvedTotal={unsolvedMistakeCount}
            masteredTotal={masteredMistakeCount}
            hasNextDrill={Boolean(nextDrillMistake)}
            onHint={onDrillHint}
            onReveal={onDrillReveal}
            onRetry={onDrillRetry}
            onPlaySolution={onDrillPlaySolution}
            onNextDrill={() => nextDrillMistake && onOpenDrillMistake(nextDrillMistake)}
            onBackToDrillsBook={onBackToDrillsBook}
            {...(drillState.returnTo ? { onReturnFromDrill } : {})}
          />
        ) : (
          <CoachPanel
            embedded
            connected={connected}
            llmConfigured={llmConfigured}
            messages={messages}
            latestFact={activeFact}
            keyMoments={keyMoments}
            winrateCurve={winrateCurve}
            currentMoveNum={currentDepth}
            totalMoves={totalMainLineMoves}
            playerColor={playerColor}
            activeSpotlightCoord={spotlightCoord}
            presentationOpen={Boolean(presentationState)}
            activeSlideMoveNum={activeSlideMoveNum}
            analyzingMove={analyzingMove}
            reviewTask={reviewTask}
            runningToolLabel={runningToolLabel}
            speechSupported={speechSupported}
            autoSpeak={autoSpeak}
            speakingId={speakingId}
            annotateMode={annotateMode}
            selectionContext={liveSelectionContext}
            onDismissReviewError={onDismissReviewError}
            onToggleAnnotateMode={onToggleAnnotateMode}
            onClearSelection={onClearSelection}
            onToggleAutoSpeak={onToggleAutoSpeak}
            onSpeakMessage={onSpeakMessage}
            onStopSpeaking={onStopSpeaking}
            onStartDrill={onStartDrill}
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
        )}
      </aside>
    </main>
  );
};
