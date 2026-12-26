import React from 'react';
import type { ChatMessageRecord } from '../../shared/protocol';
import type {
  BoardDemoInstruction,
  BoardSelectionContext,
  KeyMomentItem,
  MoveFactSheet,
  PlayerColor,
} from '../../shared/types';
import { BLACK, type Board19, PASS, type StoneNumColor, WHITE } from '../core/board19';
import type { AppRouteView } from '../core/gameRouter';
import type { MistakeDrillItem } from '../core/mistakeBook';
import type { PresentationBranch, PresentationBranchKey } from '../core/presentation19';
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
  studyMode: boolean;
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
  onTogglePlay: () => void;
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
  onStartDrill: () => void;
  onPracticeKeyMoment: (moment: KeyMomentItem) => void;
  onPracticeActivePresentationSlide: () => void;
  // 顶部与棋盘操作
  onSwitchPlay: () => void;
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
}

export const BoardWorkbenchView: React.FC<BoardWorkbenchViewProps> = ({
  activeView,
  gameId,
  gameTitle,
  studyMode,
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
  onTogglePlay,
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
  onStartDrill,
  onPracticeKeyMoment,
  onPracticeActivePresentationSlide,
  onSwitchPlay,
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
}) => {
  return (
    <>
      <WorkbenchHeader
        activeView={activeView}
        gameTitle={gameTitle}
        drill={
          drillState
            ? {
                mistakeMoveNum: drillState.mistakeMoveNum,
                gameTitle: drillState.gameTitle,
                hasPrev: Boolean(prevDrillMistake),
                hasNext: Boolean(nextDrillMistake),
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

      <main className="mx-auto grid min-h-0 w-full max-w-7xl flex-1 grid-cols-1 gap-4 px-4 pt-3.5 pb-[calc(0.875rem+var(--app-safe-bottom))] sm:px-6 lg:grid-cols-[minmax(0,1.24fr)_minmax(352px,0.82fr)] lg:grid-rows-[minmax(0,1fr)] lg:overflow-hidden">
        <section className="flex min-h-0 flex-col items-center justify-center gap-2.5 lg:h-full">
          <Board19Svg
            board={drillDisplayBoard ?? currentBoard}
            demoBaseBoard={demoBaseBoard}
            lastMove={
              drillDisplayBoard
                ? drillDisplayLastMove
                : currentMoveIsPass
                  ? PASS
                  : currentMove
            }
            interactive={canHumanPlayNow}
            confirmTap={confirmTap}
            showLiberties={showLiberties}
            hintCoord={hintCoord}
            spotlightCoord={spotlightCoord}
            demo={boardDemo}
            presentation={
              presentationState && activePresentationBranch
                ? {
                    branch: activePresentationBranch,
                    step: presentationState.step,
                  }
                : null
            }
            onSelectPresentationStep={onSelectStep}
            onTogglePresentationBranch={onToggleBranch}
            scoringView={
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
              drillState && drillState.status === 'trying'
                ? (drillState.playedCoord ?? null)
                : null
            }
            annotateMode={annotateMode}
            selectedPoints={selectedPoints}
            onChangeSelectedPoints={onChangeSelectedPoints}
            onExitAnnotateMode={onExitAnnotateMode}
            onExitDemoPreview={onExitDemoPreview}
            onPlayPoint={onPlayPoint}
          />

          {!annotateMode && presentationState && activePresentationBranch ? (
            <BoardPresentationOverlay
              slides={presentationState.slides}
              activeSlideIdx={presentationState.slideIdx}
              activeBranch={activePresentationBranch}
              currentStep={presentationState.step}
              playing={presentationState.playing}
              onSelectSlide={onSelectSlide}
              onSelectBranch={onSelectBranch}
              onSelectStep={onSelectStep}
              onTogglePlay={onTogglePlay}
              onPracticeMoment={drillState ? undefined : onPracticeKeyMoment}
              onPracticeCurrentSlide={drillState ? undefined : onPracticeActivePresentationSlide}
              onClose={onClosePresentation}
            />
          ) : !annotateMode && !studyMode && scoringState?.overlayVisible ? (
            <BoardScoringOverlay
              mode={scoringState.mode}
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
              playerNumColor={playerNumColor}
              headlineZh={judgmentData.headlineZh}
              judgment={judgmentData}
              judgmentLoading={judgmentLoading}
              canEnterCounting={!studyMode && !isPlayFinished && currentDepth >= 20}
              onEnterCounting={onEnterCountingFromJudgment}
              onClose={onDismissJudgment}
            />
          ) : drillState ? null : (
            <BoardControlBar
              gameId={gameId}
              studyMode={studyMode}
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
              blackCaptures={currentBoard.captures[BLACK]}
              whiteCaptures={currentBoard.captures[WHITE]}
              onJumpMoveNumber={onJumpMoveNumber}
              onStepBy={onStepBy}
              onToggleJudgment={onToggleJudgment}
              onContinuePlay={onSwitchPlay}
              onToggleScoringOverlay={onToggleScoringOverlay}
              onUndo={onUndo}
              onHint={onHint}
              onPass={onPass}
              onRequestManualCounting={onRequestManualCounting}
              onRequestResign={onRequestResign}
            />
          )}
        </section>

        {drillState ? (
          <DrillPanel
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
          />
        ) : (
          <CoachPanel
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
          />
        )}
      </main>
    </>
  );
};
