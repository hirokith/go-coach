/**
 * 全屏棋桌剧场（GameTableView）
 *
 * 彻底取代「左后台栏 + 中棋盘 + 右长条聊天框」三栏 SaaS 工作台：
 * - 顶栏：悬浮对峙 HUD（返回大厅 · 黑白对称席位铭牌与碁笥提子 · 视角/日夜/声效/菜单）
 * - 中区：最大化 1:1 榧木棋盘剧场 + 按战斗重心自动避让的侧翼战术说明浮卡（零遮挡）
 * - 底栏：单行紧凑游戏技能动作坞（支一招 / 悔棋 / 形势领地 / 停一手 / 摆子 / 终局 / 复盘火焰时间轴 / 闯关条）
 * - 角落：弈灵精灵呼吸光核 + 单句棋理气泡，点击或画圈提问后才滑出半透明战术对话抽屉
 */
import type React from 'react';
import { useCallback, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { PASS } from '../core/board19';
import { deriveBoardRenderMode } from '../core/boardMode';
import { DIRECTION_HINT_THRESHOLD } from '../core/progressiveHint19';
import { Board19Svg } from './Board19Svg';
import { SaiSpiritFigure } from './SaiSpiritFigure';
import { GameTableActionDock } from './game-table/GameTableActionDock';
import { GameTableCoachDrawer } from './game-table/GameTableCoachDrawer';
import { GameTableHeader } from './game-table/GameTableHeader';
import { GameTableSidePanel, resolveSaiBackdropTone } from './game-table/GameTableSidePanel';
import type { GameTableViewProps } from './game-table/types';
import { useBoardParallax } from './game-table/useBoardParallax';
import { DesktopWhisperBar, MobileWhisperFab } from './game-table/GameTableWhisperBar';
import { useTableWhisper } from './game-table/whisperLogic';

export type {
  GameTableViewProps,
  TacticalOverlayState,
  TableBoardActions,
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
  TablePreferenceActions,
  TablePreferencesState,
  TablePresentationActions,
  TablePresentationState,
  TableScoringActions,
  TableScoringState,
  TableSetupActions,
  TableSetupState,
  TableSpeechControl,
  TableTacticalActions,
} from './game-table/types';

export {
  buildSolvedBriefDetailQuestion,
  isMoveFreshForTableWhisper,
  resolveFactWhisperCoord,
  shouldAutoFlashWhisperSpotlight,
  type TableWhisperSource,
} from './game-table/whisperLogic';

const EMPTY_SELECTED_POINTS: number[] = [];

export const GameTableView: React.FC<GameTableViewProps> = ({
  game,
  player,
  board,
  boardActions,
  interaction,
  interactionActions,
  setup,
  setupActions,
  tacticalOverlay,
  tacticalActions,
  presentation,
  presentationActions,
  scoring,
  scoringActions,
  drill,
  drillActions,
  coach,
  coachActions,
  speech,
  preferences,
  preferenceActions,
  navigation,
  aiPassNotice = null,
  onDismissAiPassNotice,
}) => {
  const { t } = useTranslation();
  const stageRef = useRef<HTMLDivElement>(null);

  const playGuidanceMode = game.playGuidanceMode ?? 'guided';
  const isHumanVsHuman = game.opponentMode === 'human';
  const isPlayMatchActive = !game.studyMode && playGuidanceMode === 'match' && !board.isPlayFinished;
  const setupActive = Boolean(setup.draft);
  const addressedPlayerName =
    (player?.displayName ?? '').trim() || t('common.characters.hikaruShort');
  const drillState = drill.state;
  const liveSolvedBrief = drill.liveSolvedBrief ?? null;

  const renderMode = useMemo(
    () =>
      deriveBoardRenderMode({
        setupActive,
        annotateMode: interaction.annotateMode,
        studyMode: game.studyMode,
        isPlayMatchActive,
        isCountingConfirm: board.isCountingConfirm,
        hasTactical: Boolean(tacticalOverlay),
        tacticalSource: tacticalOverlay?.model.source ?? null,
        hasPresentation: Boolean(presentation.state && presentation.activeBranch),
        hasScoringOverlay: Boolean(
          scoring.scoringState &&
            (scoring.scoringState.mode === 'confirming' || scoring.scoringState.overlayVisible),
        ),
        hasScoringScore: Boolean(scoring.scoringState?.score),
        hasTerritory: Boolean(scoring.judgmentOpen && scoring.judgmentData),
        hasDemo: Boolean(interaction.boardDemo),
        hasLegacyDemoBoard: Boolean(
          !setup.draft && interaction.demoBaseBoard && interaction.demoBaseBoard !== board.currentBoard,
        ),
        hasDrill: Boolean(drillState),
        drillMode: drillState?.mode ?? null,
        hasLiveSolvedBrief: Boolean(liveSolvedBrief),
        showLiberties: preferences.showLiberties,
      }),
    [
      board.currentBoard,
      board.isCountingConfirm,
      drillState,
      game.studyMode,
      interaction.annotateMode,
      interaction.boardDemo,
      interaction.demoBaseBoard,
      isPlayMatchActive,
      liveSolvedBrief,
      preferences.showLiberties,
      presentation.activeBranch,
      presentation.state,
      scoring.judgmentData,
      scoring.judgmentOpen,
      scoring.scoringState,
      setup.draft,
      setupActive,
      tacticalOverlay,
    ],
  );

  // 以下传递给 Board19Svg 的派生对象严格依赖细粒度字段，避免外层领域对象重建导致 React.memo 失效
  const boardPresentationProp = useMemo(
    () =>
      renderMode.showPresentation && presentation.state && presentation.activeBranch
        ? {
            branch: presentation.activeBranch,
            step: presentation.state.step,
          }
        : null,
    [presentation.activeBranch, presentation.state, renderMode.showPresentation],
  );

  const boardScoringViewProp = useMemo(
    () =>
      renderMode.showScoringView && scoring.scoringState?.score
        ? {
            deadStones: scoring.scoringState.deadStones,
            owner: scoring.scoringState.score.owner,
            interactiveDeadToggle: scoring.scoringState.mode === 'confirming',
          }
        : null,
    [renderMode.showScoringView, scoring.scoringState],
  );

  const boardTerritoryViewProp = useMemo(
    () =>
      renderMode.showTerritoryView && scoring.judgmentData
        ? {
            blackOwnership: scoring.judgmentData.blackOwnership,
            deadStones: scoring.judgmentData.deadStones,
          }
        : null,
    [renderMode.showTerritoryView, scoring.judgmentData],
  );

  const boardSelectedPointsProp = setup.draft ? EMPTY_SELECTED_POINTS : interaction.selectedPoints;

  useBoardParallax({
    stageRef,
    boardPerspective: preferences.boardPerspective,
    annotateMode: interaction.annotateMode,
    setupActive,
    scoringConfirming: scoring.scoringState?.mode === 'confirming',
    judgmentOpen: scoring.judgmentOpen,
  });

  const {
    isCoachBusy,
    spiritMood,
    whisper,
    showWhisper,
    dismissWhisper,
    setWhisperHovered,
    effectiveSpotlightCoord,
  } = useTableWhisper({
    gameId: game.gameId,
    currentDepth: board.currentDepth,
    studyMode: game.studyMode,
    isHumanVsHuman,
    isPlayMatchActive,
    coachDrawerOpen: coach.drawerOpen,
    setupActive,
    isCountingConfirm: board.isCountingConfirm,
    aiThinking: board.aiThinking,
    analyzingMove: coach.analyzingMove,
    speakingId: speech.speakingId,
    messages: coach.messages,
    activeFact: coach.activeFact,
    reviewTask: coach.reviewTask,
    runningToolLabel: coach.runningToolLabel,
    tacticalOverlay,
    drillState,
    liveSolvedBrief,
    spotlightCoord: interaction.spotlightCoord,
    addressedPlayerName,
  });

  const isLiveMistakeReveal = Boolean(
    drillState?.mode === 'live_mistake' && drillState.status === 'revealed',
  );

  const saiBackdropTone = useMemo(
    () =>
      resolveSaiBackdropTone({
        coachDrawerOpen: coach.drawerOpen,
        sidePanel: renderMode.sidePanel,
        tacticalOverlay,
        drillState,
        isLiveMistakeReveal,
      }),
    [coach.drawerOpen, drillState, isLiveMistakeReveal, renderMode.sidePanel, tacticalOverlay],
  );

  const handleOpenCoachDrawer = useCallback(() => {
    coachActions.onSetDrawerOpen(true);
  }, [coachActions]);

  const handleOpenCoachSummary = useCallback(() => {
    coachActions.onSetDrawerOpen(true);
    coachActions.onRequestGameSummary();
  }, [coachActions]);

  return (
    <div
      ref={stageRef}
      className="relative flex min-h-0 w-full flex-1 flex-col gap-2 px-2.5 pt-[max(0.5rem,var(--app-safe-top))] pb-[max(0.5rem,var(--app-safe-bottom))] sm:px-4 lg:h-full lg:overflow-hidden lg:px-6 lg:py-2.5"
    >
      <GameTableHeader
        game={game}
        player={player}
        board={board}
        setupActive={setupActive}
        drill={drill}
        drillActions={drillActions}
        preferences={preferences}
        preferenceActions={preferenceActions}
        navigation={navigation}
        onChangeKyu={boardActions.onChangeKyu}
        onEnterSetupMode={setupActions.onEnter}
        spiritMood={spiritMood}
      />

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
            board={setup.previewBoard ?? drill.displayBoard ?? board.currentBoard}
            demoBaseBoard={setup.previewBoard ? null : interaction.demoBaseBoard}
            lastMove={
              setup.previewBoard
                ? PASS
                : drill.displayBoard
                  ? drill.displayLastMove
                  : board.currentMoveIsPass
                    ? PASS
                    : board.currentMove
            }
            interactive={setup.draft ? true : board.canHumanPlayNow}
            confirmTap={setup.draft ? false : preferences.confirmTap}
            showLiberties={isPlayMatchActive ? false : preferences.showLiberties}
            moveNumbers={
              setup.previewBoard || drill.displayBoard || drillState
                ? null
                : (board.moveNumbers ?? null)
            }
            spotlightCoord={effectiveSpotlightCoord}
            demo={renderMode.surface === 'setup' ? null : interaction.boardDemo}
            tacticalOverlay={renderMode.showTactical ? tacticalOverlay : null}
            onSelectTacticalOption={tacticalActions.onSelectOption}
            onCommitTacticalMove={tacticalActions.onCommitMove}
            onUndoAndPlayBest={tacticalActions.onUndoAndPlayBest}
            onDismissTacticalOverlay={tacticalActions.onClose}
            presentation={boardPresentationProp}
            onSelectPresentationStep={presentationActions.onSelectStep}
            onTogglePresentationBranch={presentationActions.onToggleBranch}
            scoringView={boardScoringViewProp}
            territoryView={boardTerritoryViewProp}
            onDismissTerritoryView={scoringActions.onDismissJudgment}
            onToggleDeadStoneChain={scoringActions.onToggleDeadStoneChain}
            drillPlayedCoord={
              !setup.draft && drillState && drillState.status === 'trying'
                ? (drillState.playedCoord ?? null)
                : null
            }
            drillTriedCoords={
              !setup.draft && !tacticalOverlay && drillState?.status === 'trying'
                ? drillState.triedCoords
                : undefined
            }
            directionZone={
              !setup.draft &&
              !tacticalOverlay &&
              drillState?.status === 'trying' &&
              drillState.wrongAttemptCount >= DIRECTION_HINT_THRESHOLD
                ? (drillState.directionHint?.zoneBounds ?? null)
                : null
            }
            setupTool={setup.draft?.tool ?? null}
            annotateMode={renderMode.surface === 'annotate'}
            selectedPoints={boardSelectedPointsProp}
            onChangeSelectedPoints={interactionActions.onChangeSelectedPoints}
            onExitAnnotateMode={interactionActions.onExitAnnotateMode}
            onExitDemoPreview={interactionActions.onExitDemoPreview}
            onPlayPoint={boardActions.onPlayPoint}
            perspectiveMode={preferences.boardPerspective}
            themeMode={preferences.themeMode}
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
          <div className="relative z-10 flex w-full justify-center empty:hidden lg:min-h-0 lg:flex-1 lg:flex-col lg:justify-end">
            <GameTableSidePanel
              sidePanel={renderMode.sidePanel}
              game={game}
              player={player}
              board={board}
              isLiveMistakeReveal={isLiveMistakeReveal}
              tacticalOverlay={tacticalOverlay}
              tacticalActions={tacticalActions}
              presentation={presentation}
              presentationActions={presentationActions}
              scoring={scoring}
              scoringActions={scoringActions}
              drill={drill}
              drillActions={drillActions}
              coachActions={coachActions}
              onOpenNewGame={navigation.onOpenNewGame}
              onSwitchReview={navigation.onSwitchReview}
              onOpenFeedback={navigation.onOpenSettlementFeedback ?? navigation.onOpenFeedback}
            />
          </div>

          {/* 层 B：桌面端弈灵坐镇条（对战模式隐藏） */}
          {!isPlayMatchActive && !coach.drawerOpen && (
            <DesktopWhisperBar
              spiritMood={spiritMood}
              whisper={whisper}
              showWhisper={showWhisper}
              aiThinking={board.aiThinking}
              studyMode={game.studyMode}
              onHoverChange={setWhisperHovered}
              onOpenDrawer={handleOpenCoachDrawer}
              onDismiss={dismissWhisper}
            />
          )}

          {/* 层 C：常驻战术技能盘（移动端单行紧凑，桌面端等宽满格矩阵） */}
          <GameTableActionDock
            game={game}
            board={board}
            boardActions={boardActions}
            setup={setup}
            setupActions={setupActions}
            drill={drill}
            drillActions={drillActions}
            tacticalOverlay={tacticalOverlay}
            onCloseTacticalOverlay={tacticalActions.onClose}
            onOpenCurrentReviewOverlay={tacticalActions.onOpenCurrentReview}
            hintLoading={interaction.hintLoading}
            annotateMode={interaction.annotateMode}
            onToggleAnnotateMode={interactionActions.onToggleAnnotateMode}
            judgmentOpen={scoring.judgmentOpen}
            scoringActions={scoringActions}
            keyMoments={coach.keyMoments}
            onOpenMomentSlide={coachActions.onOpenMomentSlide}
            isCoachBusy={isCoachBusy}
            isPlayMatchActive={isPlayMatchActive}
            onOpenCoachSummary={handleOpenCoachSummary}
            onContinuePlay={navigation.onContinuePlay}
            aiPassNotice={aiPassNotice}
            onDismissAiPassNotice={onDismissAiPassNotice}
          />
        </div>
      </main>

      {/* 四、移动端/窄屏右下角悬浮弈灵精灵 + 单句棋理气泡（对战模式隐藏） */}
      {!isPlayMatchActive && !coach.drawerOpen && (
        <MobileWhisperFab
          spiritMood={spiritMood}
          whisper={whisper}
          showWhisper={showWhisper}
          onHoverChange={setWhisperHovered}
          onOpenDrawer={handleOpenCoachDrawer}
          onDismiss={dismissWhisper}
        />
      )}

      {/* 五、按需滑出的毛玻璃藤原佐为棋理对话抽屉（对战模式隐藏） */}
      {!isPlayMatchActive && coach.drawerOpen && (
        <GameTableCoachDrawer
          game={game}
          player={player}
          board={board}
          interaction={interaction}
          interactionActions={interactionActions}
          tacticalOverlay={tacticalOverlay}
          presentation={presentation}
          drill={drill}
          drillActions={drillActions}
          coach={coach}
          coachActions={coachActions}
          speech={speech}
          navigation={navigation}
          spiritMood={spiritMood}
        />
      )}
    </div>
  );
};
