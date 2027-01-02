import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { CharacterAvatar } from '../CharacterAvatar';
import { CoachPanel } from '../CoachPanel';
import type { SpiritOrbMood } from '../SpiritOrb';
import { IconButton } from '../ui/TouchControls';
import type {
  TacticalOverlayState,
  TableBoardInteractionActions,
  TableBoardInteractionState,
  TableBoardState,
  TableCoachActions,
  TableCoachState,
  TableDrillActions,
  TableDrillState,
  TableGameMeta,
  TableNavigationActions,
  TablePlayerInfo,
  TablePresentationState,
  TableSpeechControl,
} from './types';

export interface GameTableCoachDrawerProps {
  game: TableGameMeta;
  player?: TablePlayerInfo;
  board: TableBoardState;
  interaction: TableBoardInteractionState;
  interactionActions: TableBoardInteractionActions;
  tacticalOverlay: TacticalOverlayState | null;
  presentation: TablePresentationState;
  drill: TableDrillState;
  drillActions: TableDrillActions;
  coach: TableCoachState;
  coachActions: TableCoachActions;
  speech: TableSpeechControl;
  navigation: TableNavigationActions;
  spiritMood: SpiritOrbMood;
}

export function GameTableCoachDrawer({
  game,
  player,
  board,
  interaction,
  interactionActions,
  tacticalOverlay,
  presentation,
  drill,
  drillActions,
  coach,
  coachActions,
  speech,
  navigation,
  spiritMood,
}: GameTableCoachDrawerProps) {
  const { t } = useTranslation();
  const saiName = t('common.characters.sai');
  const drillState = drill.state;

  return (
    <>
      <div
        className="fixed inset-0 z-40 bg-black/35 backdrop-blur-[1px] lg:hidden"
        onClick={() => coachActions.onSetDrawerOpen(false)}
        aria-hidden="true"
      />
      <aside
        role="dialog"
        data-feedback-redact="true"
        data-feedback-sensitive-surface="true"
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
            onClick={() => coachActions.onSetDrawerOpen(false)}
            aria-label={t('game.closeCoachDrawer')}
          >
            <X className="h-4 w-4" />
          </IconButton>
        </div>

        <div className="flex min-h-0 flex-1 flex-col">
          <CoachPanel
            embedded
            hideHeader
            connected={coach.connected}
            llmConfigured={coach.llmConfigured}
            authRequired={coach.authRequired}
            insufficientCredits={coach.insufficientCredits}
            playerDisplayName={player?.displayName}
            playerAvatarUrl={player?.avatarUrl}
            onOpenCredits={
              navigation.onOpenCredits
                ? () => {
                    coachActions.onSetDrawerOpen(false);
                    navigation.onOpenCredits?.();
                  }
                : undefined
            }
            onOpenAccount={
              navigation.onOpenAccount
                ? () => {
                    coachActions.onSetDrawerOpen(false);
                    navigation.onOpenAccount?.();
                  }
                : undefined
            }
            onOpenSettings={() => {
              coachActions.onSetDrawerOpen(false);
              navigation.onOpenSettings();
            }}
            messages={coach.messages}
            latestFact={coach.activeFact}
            keyMoments={coach.keyMoments}
            winrateCurve={coach.winrateCurve}
            currentMoveNum={board.currentDepth}
            totalMoves={board.totalMainLineMoves}
            playerColor={game.playerColor}
            studyMode={game.studyMode}
            opponentMode={game.opponentMode}
            activeSpotlightCoord={interaction.spotlightCoord}
            presentationOpen={Boolean(tacticalOverlay || presentation.state)}
            activeSlideMoveNum={tacticalOverlay?.model.moveNum ?? presentation.activeSlideMoveNum}
            analyzingMove={coach.analyzingMove}
            reviewTask={coach.reviewTask}
            runningToolLabel={coach.runningToolLabel}
            speechSupported={speech.supported}
            autoSpeak={speech.autoSpeak}
            speakingId={speech.speakingId}
            ttsStatusLabel={speech.statusLabel ?? null}
            annotateMode={interaction.annotateMode}
            selectionContext={interaction.liveSelectionContext}
            hideLatestFactSolution={Boolean(
              drillState?.status === 'trying' &&
                coach.activeFact?.moveNum === drillState.mistakeMoveNum,
            )}
            hideSolutionMoveNum={
              drillState?.status === 'trying' ? drillState.mistakeMoveNum : null
            }
            onDismissReviewError={coachActions.onDismissReviewError}
            onToggleAnnotateMode={() => {
              coachActions.onSetDrawerOpen(false);
              interactionActions.onToggleAnnotateMode();
            }}
            onClearSelection={interactionActions.onClearSelection}
            onToggleAutoSpeak={speech.onToggleAutoSpeak}
            onSpeakMessage={speech.onSpeakMessage}
            onStopSpeaking={speech.onStopSpeaking}
            onStartDrill={() => {
              coachActions.onSetDrawerOpen(false);
              drillActions.onStartDrill();
            }}
            onOpenLatestFactPresentation={coachActions.onOpenLatestFactPresentation}
            onOpenMomentSlide={coachActions.onOpenMomentSlide}
            onOpenMovePresentation={coachActions.onOpenMovePresentation}
            onOpenMessagePresentation={coachActions.onOpenMessagePresentation}
            onAskMoveWhy={coachActions.onAskMoveWhy}
            onRequestGameSummary={coachActions.onRequestGameSummary}
            onJumpToNode={coachActions.onJumpToNode}
            onJumpToMoveNumber={coachActions.onJumpToMoveNumber}
            onSpotlightCoord={coachActions.onSpotlightCoord}
            onSendQuestion={coachActions.onSendQuestion}
            aiThinking={board.aiThinking}
          />
        </div>
      </aside>
    </>
  );
}
