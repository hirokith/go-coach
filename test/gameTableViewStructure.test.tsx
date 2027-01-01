// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AREA, BLACK, Board19, coordToPt } from '../src/core/board19';
import type { LiveMistakeSolvedBrief } from '../src/core/drillSession';
import { buildFullExplanation19 } from '../src/core/progressiveHint19';
import { GameTree19 } from '../src/core/sgf';
import { createSetupDraftFromTree } from '../src/core/setup19';
import {
  buildSolvedBriefDetailQuestion,
  GameTableView,
  type GameTableViewProps,
} from '../src/components/GameTableView';
import { GameTableActionDock } from '../src/components/game-table/GameTableActionDock';
import { GameTableSidePanel } from '../src/components/game-table/GameTableSidePanel';
import { VenueHeader } from '../src/components/VenueHeader';
import { setUserLocale } from '../src/i18n';

function createBaseProps(overrides?: Partial<GameTableViewProps>): GameTableViewProps {
  const board = new Board19();
  return {
    game: {
      gameId: 'g_p5_struct',
      gameTitle: 'P5 Table Test',
      ruleset: 'chinese',
      currentKyu: 15,
      studyMode: false,
      opponentMode: 'ai',
      playGuidanceMode: 'guided',
      playerColor: 'black',
      playerNumColor: BLACK,
    },
    player: {
      displayName: '阿光',
      avatarUrl: null,
    },
    board: {
      currentBoard: board,
      currentDepth: 12,
      currentMove: coordToPt('Q16')!,
      currentMoveIsPass: false,
      currentMoveColor: BLACK,
      hasChildren: false,
      hasParent: true,
      hasSetup: false,
      totalMainLineMoves: 12,
      isPlayFinished: false,
      isCountingConfirm: false,
      aiThinking: false,
      engineReady: true,
      canHumanPlayNow: true,
      moveNumbers: null,
    },
    boardActions: {
      onPlayPoint: vi.fn(),
      onJumpMoveNumber: vi.fn(),
      onStepBy: vi.fn(),
      onUndo: vi.fn(),
      onHint: vi.fn(),
      onPass: vi.fn(),
      onChangeKyu: vi.fn(),
    },
    interaction: {
      hintLoading: false,
      spotlightCoord: null,
      boardDemo: null,
      demoBaseBoard: null,
      annotateMode: false,
      selectedPoints: [],
      liveSelectionContext: null,
    },
    interactionActions: {
      onChangeSelectedPoints: vi.fn(),
      onToggleAnnotateMode: vi.fn(),
      onClearSelection: vi.fn(),
      onExitAnnotateMode: vi.fn(),
      onExitDemoPreview: vi.fn(),
    },
    setup: {
      draft: null,
      previewBoard: null,
      stoneCounts: { black: 0, white: 0 },
    },
    setupActions: {
      onEnter: vi.fn(),
      onChangeTool: vi.fn(),
      onChangeToPlay: vi.fn(),
      onClearStones: vi.fn(),
      onCancel: vi.fn(),
      onCommit: vi.fn(),
    },
    tacticalOverlay: null,
    tacticalActions: {
      onSelectOption: vi.fn(),
      onHighlightStep: vi.fn(),
      onCommitMove: vi.fn(),
      onUndoAndPlayBest: vi.fn(),
      onClose: vi.fn(),
      onOpenCurrentReview: vi.fn(),
    },
    presentation: {
      state: null,
      activeBranch: null,
      activeSlideMoveNum: null,
    },
    presentationActions: {
      onSelectSlide: vi.fn(),
      onSelectStep: vi.fn(),
      onToggleBranch: vi.fn(),
    },
    scoring: {
      scoringState: null,
      judgmentOpen: false,
      judgmentData: null,
      judgmentLoading: false,
    },
    scoringActions: {
      onToggleJudgment: vi.fn(),
      onDismissJudgment: vi.fn(),
      onEnterCountingFromJudgment: vi.fn(),
      onToggleDeadStoneChain: vi.fn(),
      onConfirmManualScore: vi.fn(),
      onCancelConfirmScore: vi.fn(),
      onCloseScoringOverlay: vi.fn(),
      onToggleScoringOverlay: vi.fn(),
      onRequestManualCounting: vi.fn(),
      onRequestResign: vi.fn(),
    },
    drill: {
      state: null,
      displayBoard: null,
      displayLastMove: -1,
      liveSolvedBrief: null,
      unsolvedMistakeCount: 0,
      prevMistake: null,
      nextMistake: null,
    },
    drillActions: {
      onOpenMistake: vi.fn(),
      onBackToBook: vi.fn(),
      onRetry: vi.fn(),
      onPlaySolution: vi.fn(),
      onReturnFromDrill: vi.fn(),
      onKeepOriginalLiveMove: vi.fn(),
      onStartDrill: vi.fn(),
      onPracticeActiveTacticalMove: vi.fn(),
      onDismissLiveSolvedBrief: vi.fn(),
    },
    coach: {
      drawerOpen: false,
      connected: true,
      llmConfigured: true,
      messages: [],
      activeFact: null,
      keyMoments: [],
      winrateCurve: [],
      analyzingMove: false,
      reviewTask: null,
      runningToolLabel: null,
    },
    coachActions: {
      onSetDrawerOpen: vi.fn(),
      onDismissReviewError: vi.fn(),
      onOpenLatestFactPresentation: vi.fn(),
      onOpenMomentSlide: vi.fn(),
      onOpenMovePresentation: vi.fn(),
      onOpenMessagePresentation: vi.fn(),
      onAskMoveWhy: vi.fn(),
      onRequestGameSummary: vi.fn(),
      onJumpToNode: vi.fn(),
      onJumpToMoveNumber: vi.fn(),
      onSpotlightCoord: vi.fn(),
      onSendQuestion: vi.fn(),
    },
    speech: {
      supported: false,
      autoSpeak: false,
      speakingId: null,
      statusLabel: null,
      onToggleAutoSpeak: vi.fn(),
      onSpeakMessage: vi.fn(),
      onStopSpeaking: vi.fn(),
    },
    preferences: {
      themeMode: 'night',
      soundEnabled: true,
      boardPerspective: 'pedestal',
      confirmTap: false,
      showLiberties: false,
      showMoveNumbers: false,
    },
    preferenceActions: {
      onToggleTheme: vi.fn(),
      onToggleSound: vi.fn(),
      onToggleBoardPerspective: vi.fn(),
      onToggleMoveNumbers: vi.fn(),
    },
    navigation: {
      onBackHome: vi.fn(),
      onSwitchPlay: vi.fn(),
      onContinuePlay: vi.fn(),
      onSwitchReview: vi.fn(),
      onExportSgf: vi.fn(),
      onImportSgfClick: vi.fn(),
      onOpenPhotoImport: vi.fn(),
      onShareLink: vi.fn(),
      onOpenNewGame: vi.fn(),
      onOpenSettings: vi.fn(),
      onOpenAccount: vi.fn(),
      onOpenCredits: vi.fn(),
    },
    aiPassNotice: null,
    onDismissAiPassNotice: vi.fn(),
    ...overrides,
  };
}

describe('P5 GameTableView domain-grouped structure', () => {
  beforeEach(() => {
    setUserLocale('zh-CN', { persist: false });
  });

  afterEach(() => {
    cleanup();
    setUserLocale('zh-CN', { persist: false });
  });

  it('keeps GameTableViewProps converged to 24 domain keys and handles rank/more menus with Escape dismissal', () => {
    const props = createBaseProps();
    expect(Object.keys(props)).toHaveLength(24);

    render(<GameTableView {...props} />);

    // Rank selector popover
    fireEvent.click(screen.getByRole('button', { name: /切换陪练级段位/ }));
    expect(screen.getByRole('menu', { name: /选择道场棋力/ })).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('menu', { name: /选择道场棋力/ })).toBeNull();

    // More menu popover -> triggers share link callback
    fireEvent.click(screen.getByRole('button', { name: /更多棋局操作/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: /复制棋局链接/ }));
    expect(props.navigation.onShareLink).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('renders setup sandbox, review mode, AI pass notice, and English i18n cleanly', () => {
    const setupDraft = createSetupDraftFromTree(new GameTree19());
    const setupProps = createBaseProps({
      setup: {
        draft: setupDraft,
        previewBoard: new Board19(),
        stoneCounts: { black: 0, white: 0 },
      },
    });
    const { rerender } = render(<GameTableView {...setupProps} />);
    expect(screen.getByRole('button', { name: '摆黑' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '完成摆子' })).toBeTruthy();

    // AI pass notice in play mode
    const passNoticeProps = createBaseProps({
      aiPassNotice: { nodeId: 'n_ai_pass', reason: 'decided' },
    });
    rerender(<GameTableView {...passNoticeProps} />);
    expect(screen.getByRole('status').getAttribute('data-ai-pass-notice')).toBe('decided');
    fireEvent.click(screen.getByRole('button', { name: /继续下/ }));
    expect(passNoticeProps.onDismissAiPassNotice).toHaveBeenCalledTimes(1);

    // Review mode with English locale
    setUserLocale('en', { persist: false });
    const reviewProps = createBaseProps({
      game: {
        ...createBaseProps().game,
        studyMode: true,
        gameTitle: 'Study Game',
      },
    });
    rerender(<GameTableView {...reviewProps} />);
    expect(screen.getByRole('slider')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Continue/i })).toBeTruthy();
  });

  it('handles GameTableActionDock end menu popover and triggers counting/resign actions', () => {
    const props = createBaseProps();
    render(
      <GameTableActionDock
        game={props.game}
        board={props.board}
        boardActions={props.boardActions}
        setup={props.setup}
        setupActions={props.setupActions}
        drill={props.drill}
        drillActions={props.drillActions}
        tacticalOverlay={null}
        onCloseTacticalOverlay={props.tacticalActions.onClose}
        onOpenCurrentReviewOverlay={props.tacticalActions.onOpenCurrentReview}
        hintLoading={false}
        annotateMode={false}
        onToggleAnnotateMode={props.interactionActions.onToggleAnnotateMode}
        judgmentOpen={false}
        scoringActions={props.scoringActions}
        keyMoments={[]}
        onOpenMomentSlide={props.coachActions.onOpenMomentSlide}
        isCoachBusy={false}
        isPlayMatchActive={false}
        onOpenCoachSummary={vi.fn()}
        onContinuePlay={props.navigation.onContinuePlay}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /终局结算/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: /点目结算/ }));
    expect(props.scoringActions.onRequestManualCounting).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /终局结算/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: /认输结算/ }));
    expect(props.scoringActions.onRequestResign).toHaveBeenCalledTimes(1);
  });

  it('delegates MistakeSolvedBriefCard question building to buildSolvedBriefDetailQuestion', () => {
    const brief: LiveMistakeSolvedBrief = {
      gameId: 'g_p5',
      moveNum: 5,
      playedCoord: 'D15',
      solvedCoord: 'C14',
      expectedCoord: 'E14',
      quality: 'good',
      headlineZh: '不错，C14 也很稳健',
      ptLoss: 6.0,
      solvedPtLoss: 1.5,
      explanation: buildFullExplanation19({
        moveNum: 5,
        playedCoord: 'D15',
        expectedCoord: 'E14',
        ptLoss: 6.0,
        gradeLabelZh: '失误',
      }),
    };
    const expected = buildSolvedBriefDetailQuestion(brief);
    const props = createBaseProps({
      drill: {
        ...createBaseProps().drill,
        liveSolvedBrief: brief,
      },
    });
    render(
      <GameTableSidePanel
        sidePanel="solved_brief"
        game={props.game}
        player={props.player}
        board={props.board}
        isLiveMistakeReveal={false}
        tacticalOverlay={null}
        tacticalActions={props.tacticalActions}
        presentation={props.presentation}
        presentationActions={props.presentationActions}
        scoring={props.scoring}
        scoringActions={props.scoringActions}
        drill={props.drill}
        drillActions={props.drillActions}
        coachActions={props.coachActions}
        onOpenNewGame={props.navigation.onOpenNewGame}
        onSwitchReview={props.navigation.onSwitchReview}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /请佐为细讲/ }));
    expect(props.coachActions.onSetDrawerOpen).toHaveBeenCalledWith(true);
    expect(props.coachActions.onSendQuestion).toHaveBeenCalledWith(
      expected.question,
      expected.label,
      expected.opts,
    );
  });

  it('renders VenueHeader navigation and calls handlers', () => {
    const onOpenStandalonePage = vi.fn();
    const onToggleTheme = vi.fn();
    const onToggleSound = vi.fn();
    const onOpenSettings = vi.fn();
    const onOpenAccount = vi.fn();
    render(
      <VenueHeader
        title="对局大厅"
        activeView="games"
        themeMode="night"
        soundEnabled={true}
        authUserLoggedIn={true}
        playerDisplayName="阿光"
        playerAvatarUrl={null}
        accountCreditsBadge="120"
        onOpenStandalonePage={onOpenStandalonePage}
        onToggleTheme={onToggleTheme}
        onToggleSound={onToggleSound}
        onOpenSettings={onOpenSettings}
        onOpenAccount={onOpenAccount}
      />,
    );

    expect(screen.getByRole('heading', { name: '对局大厅' })).toBeTruthy();
    expect(screen.getByText('120')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /错题集|破局/ }));
    expect(onOpenStandalonePage).toHaveBeenCalledWith('drills');
    fireEvent.click(screen.getByRole('button', { name: /设置/ }));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /阿光/ }));
    expect(onOpenAccount).toHaveBeenCalledTimes(1);
  });

  it('suppresses judgment side panel during match play via deriveBoardRenderMode', () => {
    const props = createBaseProps({
      game: { ...createBaseProps().game, playGuidanceMode: 'match' },
      scoring: {
        scoringState: null,
        judgmentOpen: true,
        judgmentLoading: false,
        judgmentData: {
          moveNum: 12,
          fromEngine: true,
          komi: 7.5,
          ruleset: 'chinese',
          blackEst: 42,
          whiteEst: 42,
          firmBlackTerritory: 12,
          firmWhiteTerritory: 12,
          blackWinratePct: 50,
          bonus: 0,
          boardDiff: 0,
          netLead: 0,
          leader: 0,
          headlineZh: 'MatchHiddenHeadline',
          blackOwnership: new Float32Array(AREA),
          deadStones: new Set(),
        },
      },
    });
    render(<GameTableView {...props} />);
    expect(screen.queryByText('MatchHiddenHeadline')).toBeNull();
  });
});
