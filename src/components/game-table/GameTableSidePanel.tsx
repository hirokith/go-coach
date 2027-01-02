import { useTranslation } from 'react-i18next';
import type { BoardSidePanelKind } from '../../core/boardMode';
import { BoardScoringOverlay } from '../BoardScoringOverlay';
import { BoardTacticalCard } from '../BoardTacticalCard';
import { MistakeRetryCard, MistakeSolvedBriefCard } from '../MistakeRetryCard';
import {
  resolveDrillSaiTone,
  resolveTacticalSaiTone,
  type SaiSpiritTone,
} from '../SaiSpiritFigure';
import type {
  TacticalOverlayState,
  TableBoardState,
  TableCoachActions,
  TableDrillActions,
  TableDrillState,
  TableGameMeta,
  TablePlayerInfo,
  TablePresentationActions,
  TablePresentationState,
  TableScoringActions,
  TableScoringState,
  TableTacticalActions,
} from './types';
import { buildSolvedBriefDetailQuestion } from './whisperLogic';

/** 桌面端右侧整栏全高佐为漫画大背景触发时机（按统一 sidePanel 仲裁结果驱动） */
export function resolveSaiBackdropTone(args: {
  coachDrawerOpen: boolean;
  sidePanel: BoardSidePanelKind;
  tacticalOverlay: TacticalOverlayState | null;
  drillState: TableDrillState['state'];
  isLiveMistakeReveal: boolean;
}): SaiSpiritTone | null {
  if (args.coachDrawerOpen) return null;
  if (args.sidePanel === 'tactical' && args.tacticalOverlay) {
    return resolveTacticalSaiTone(args.tacticalOverlay.model.source, args.isLiveMistakeReveal);
  }
  if (args.sidePanel === 'drill' && args.drillState) {
    return resolveDrillSaiTone(args.drillState);
  }
  if (args.sidePanel === 'solved_brief') {
    return 'praise';
  }
  return null;
}

export interface GameTableSidePanelProps {
  sidePanel: BoardSidePanelKind;
  game: TableGameMeta;
  player?: TablePlayerInfo;
  board: TableBoardState;
  isLiveMistakeReveal: boolean;
  tacticalOverlay: TacticalOverlayState | null;
  tacticalActions: TableTacticalActions;
  presentation: TablePresentationState;
  presentationActions: TablePresentationActions;
  scoring: TableScoringState;
  scoringActions: TableScoringActions;
  drill: TableDrillState;
  drillActions: TableDrillActions;
  coachActions: TableCoachActions;
  onOpenNewGame: () => void;
  onSwitchReview: () => void;
  onOpenFeedback?: () => void;
}

export function GameTableSidePanel({
  sidePanel,
  game,
  player,
  board,
  isLiveMistakeReveal,
  tacticalOverlay,
  tacticalActions,
  presentation,
  presentationActions,
  scoring,
  scoringActions,
  drill,
  drillActions,
  coachActions,
  onOpenNewGame,
  onSwitchReview,
  onOpenFeedback,
}: GameTableSidePanelProps) {
  const { t } = useTranslation();
  const { studyMode, opponentMode, playGuidanceMode = 'guided', playerNumColor } = game;
  const { currentDepth, isPlayFinished } = board;
  const { scoringState, judgmentData, judgmentLoading } = scoring;
  const drillState = drill.state;
  const liveSolvedBrief = drill.liveSolvedBrief ?? null;

  if (sidePanel === 'tactical' && tacticalOverlay) {
    return (
      <BoardTacticalCard
        model={tacticalOverlay.model}
        activeOptionId={tacticalOverlay.activeOptionId}
        highlightedStep={tacticalOverlay.highlightedStep}
        isLiveMistakeReveal={isLiveMistakeReveal}
        slideNav={
          tacticalOverlay.model.source === 'demo' &&
          presentation.state &&
          presentation.state.slides.length > 1 &&
          presentationActions.onSelectSlide
            ? {
                index: presentation.state.slideIdx,
                total: presentation.state.slides.length,
                onSelectSlide: presentationActions.onSelectSlide,
              }
            : null
        }
        onSelectOption={tacticalActions.onSelectOption}
        onHighlightStep={tacticalActions.onHighlightStep}
        onCommitMove={tacticalActions.onCommitMove}
        onUndoAndPlayBest={tacticalActions.onUndoAndPlayBest}
        onAskCoachDetail={() => {
          coachActions.onSetDrawerOpen(true);
          if (tacticalOverlay.model.source === 'hint') {
            coachActions.onSendQuestion(
              t('game.askHintQuestion', {
                coord: tacticalOverlay.model.options[0]?.anchorCoord ?? '',
              }),
              t('game.askHintLabel'),
            );
          } else {
            coachActions.onAskMoveWhy();
          }
        }}
        onPracticeDrill={
          tacticalOverlay.model.source === 'mistake_alert' ||
          tacticalOverlay.model.source === 'review_fact'
            ? drillActions.onPracticeActiveTacticalMove
            : undefined
        }
        onRetryDrill={drillState ? drillActions.onRetry : undefined}
        onNextDrill={
          drillState && drill.nextMistake
            ? () => drillActions.onOpenMistake(drill.nextMistake!)
            : undefined
        }
        onClose={tacticalActions.onClose}
      />
    );
  }

  if (sidePanel === 'drill' && drillState) {
    return (
      <MistakeRetryCard
        drillState={drillState}
        unsolvedMistakeCount={drill.unsolvedMistakeCount}
        hasNextDrill={Boolean(drill.nextMistake)}
        playerDisplayName={player?.displayName}
        onKeepOriginalLiveMove={drillActions.onKeepOriginalLiveMove}
        onViewSolution={drillActions.onPlaySolution}
        onRetryDrill={drillActions.onRetry}
        onNextDrill={
          drill.nextMistake ? () => drillActions.onOpenMistake(drill.nextMistake!) : undefined
        }
      />
    );
  }

  if (sidePanel === 'scoring' && scoringState) {
    return (
      <div className="w-full max-w-[440px] lg:max-h-full lg:w-full lg:max-w-none lg:overflow-y-auto">
        <BoardScoringOverlay
          mode={scoringState.mode}
          opponentMode={opponentMode}
          playerNumColor={playerNumColor}
          playerDisplayName={player?.displayName}
          playerAvatarUrl={player?.avatarUrl}
          headlineZh={scoringState.headlineZh}
          sublineZh={scoringState.sublineZh}
          winner={scoringState.winner}
          resultCode={scoringState.resultCode}
          resultMarginAbs={scoringState.resultMarginAbs}
          score={scoringState.score}
          growthFeedback={scoringState.growthFeedback}
          doublePassRisk={scoringState.doublePassRisk}
          onConfirmScore={scoringActions.onConfirmManualScore}
          onCancelConfirm={scoringActions.onCancelConfirmScore}
          onStartNewGame={onOpenNewGame}
          onOpenFeedback={onOpenFeedback}
          onRequestGameSummary={() => {
            if (!studyMode && playGuidanceMode === 'match') {
              onSwitchReview();
            }
            coachActions.onSetDrawerOpen(true);
            coachActions.onRequestGameSummary();
          }}
          onClose={scoringActions.onCloseScoringOverlay}
        />
      </div>
    );
  }

  if (sidePanel === 'judgment' && judgmentData) {
    return (
      <div className="w-full max-w-[440px] lg:max-h-full lg:w-full lg:max-w-none lg:overflow-y-auto">
        <BoardScoringOverlay
          mode="judgment"
          opponentMode={opponentMode}
          playerNumColor={playerNumColor}
          playerDisplayName={player?.displayName}
          playerAvatarUrl={player?.avatarUrl}
          headlineZh={judgmentData.headlineZh}
          judgment={judgmentData}
          judgmentLoading={judgmentLoading}
          canEnterCounting={!studyMode && !isPlayFinished && currentDepth >= 20}
          onEnterCounting={scoringActions.onEnterCountingFromJudgment}
          onClose={scoringActions.onDismissJudgment}
        />
      </div>
    );
  }

  if (sidePanel === 'solved_brief' && liveSolvedBrief) {
    return (
      <MistakeSolvedBriefCard
        brief={liveSolvedBrief}
        onAskCoachDetail={() => {
          coachActions.onSetDrawerOpen(true);
          const { question, label, opts } = buildSolvedBriefDetailQuestion(liveSolvedBrief);
          coachActions.onSendQuestion(question, label, opts);
        }}
        onClose={() => drillActions.onDismissLiveSolvedBrief?.()}
      />
    );
  }

  return null;
}
