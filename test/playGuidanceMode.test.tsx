// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AREA, BLACK, Board19, coordToPt } from '../src/core/board19';
import { GameTree19 } from '../src/core/sgf';
import { GameTableView, type GameTableViewProps } from '../src/components/GameTableView';
import { HomeView } from '../src/components/HomeView';
import { NewGameDialog } from '../src/components/NewGameDialog';
import { SettingsDialog } from '../src/components/SettingsDialog';
import type { KataGoClient19 } from '../src/engine/client';
import { useCloudSync } from '../src/hooks/useCloudSync';
import { useCoachActions } from '../src/hooks/useCoachActions';
import { useGamePlayActions } from '../src/hooks/useGamePlayActions';
import { usePreferences } from '../src/hooks/usePreferences';
import { useScoringAndJudgment } from '../src/hooks/useScoringAndJudgment';
import { setUserLocale } from '../src/i18n';
import { STORAGE_KEYS } from '../src/platform/storage';
import type { MoveFactSheet, PlayGuidanceMode } from '../shared/types';

function makeDummyReads(move: number) {
  const an = {
    toPlay: BLACK,
    visits: 1,
    blackWinrate: 0.52,
    blackScoreLead: 0.8,
    blackOwnership: new Float32Array(AREA),
    moves: [
      {
        move,
        visits: 1,
        winrate: 0.52,
        blackWinrate: 0.52,
        blackScoreLead: 0.8,
        prior: 0.4,
        pv: [],
      },
    ],
    policy: new Float32Array(AREA + 1),
  };
  return { before: an, after: an, threat: null, baseline: null };
}

interface BaseTableOverrides {
  game?: Partial<GameTableViewProps['game']>;
  board?: Partial<GameTableViewProps['board']>;
  scoring?: Partial<GameTableViewProps['scoring']>;
  coach?: Partial<GameTableViewProps['coach']>;
  preferences?: Partial<GameTableViewProps['preferences']>;
}

function makeBaseTableProps(overrides: BaseTableOverrides = {}): GameTableViewProps {
  const board = new Board19();
  return {
    game: {
      gameId: 'g_guidance_ui',
      gameTitle: 'Test Game',
      ruleset: 'chinese',
      currentKyu: 15,
      studyMode: false,
      opponentMode: 'ai',
      playGuidanceMode: 'guided',
      playerColor: 'black',
      playerNumColor: BLACK,
      ...overrides.game,
    },
    board: {
      currentBoard: board,
      currentDepth: 1,
      currentMove: coordToPt('Q16')!,
      currentMoveIsPass: false,
      currentMoveColor: BLACK,
      hasChildren: false,
      hasParent: true,
      hasSetup: false,
      totalMainLineMoves: 1,
      isPlayFinished: false,
      isCountingConfirm: false,
      aiThinking: false,
      engineReady: true,
      canHumanPlayNow: true,
      ...overrides.board,
    },
    boardActions: {
      onPlayPoint: () => {},
      onJumpMoveNumber: () => {},
      onStepBy: () => {},
      onUndo: () => {},
      onHint: () => {},
      onPass: () => {},
      onChangeKyu: () => {},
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
      onChangeSelectedPoints: () => {},
      onToggleAnnotateMode: () => {},
      onClearSelection: () => {},
      onExitAnnotateMode: () => {},
      onExitDemoPreview: () => {},
    },
    setup: {
      draft: null,
      previewBoard: null,
      stoneCounts: { black: 0, white: 0 },
    },
    setupActions: {
      onEnter: () => {},
      onChangeTool: () => {},
      onChangeToPlay: () => {},
      onClearStones: () => {},
      onCancel: () => {},
      onCommit: () => {},
    },
    tacticalOverlay: null,
    tacticalActions: {
      onSelectOption: () => {},
      onHighlightStep: () => {},
      onCommitMove: () => {},
      onUndoAndPlayBest: () => {},
      onClose: () => {},
      onOpenCurrentReview: () => {},
    },
    presentation: {
      state: null,
      activeBranch: null,
      activeSlideMoveNum: null,
    },
    presentationActions: {
      onSelectSlide: () => {},
      onSelectStep: () => {},
      onToggleBranch: () => {},
    },
    scoring: {
      scoringState: null,
      judgmentOpen: false,
      judgmentData: null,
      judgmentLoading: false,
      ...overrides.scoring,
    },
    scoringActions: {
      onToggleJudgment: () => {},
      onDismissJudgment: () => {},
      onEnterCountingFromJudgment: () => {},
      onToggleDeadStoneChain: () => {},
      onConfirmManualScore: () => {},
      onCancelConfirmScore: () => {},
      onCloseScoringOverlay: () => {},
      onToggleScoringOverlay: () => {},
      onRequestManualCounting: () => {},
      onRequestResign: () => {},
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
      onOpenMistake: () => {},
      onBackToBook: () => {},
      onRetry: () => {},
      onPlaySolution: () => {},
      onReturnFromDrill: () => {},
      onKeepOriginalLiveMove: () => {},
      onStartDrill: () => {},
      onPracticeActiveTacticalMove: () => {},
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
      ...overrides.coach,
    },
    coachActions: {
      onSetDrawerOpen: () => {},
      onDismissReviewError: () => {},
      onOpenLatestFactPresentation: () => {},
      onOpenMomentSlide: () => {},
      onOpenMovePresentation: () => {},
      onOpenMessagePresentation: () => {},
      onAskMoveWhy: () => {},
      onRequestGameSummary: () => {},
      onJumpToNode: () => {},
      onJumpToMoveNumber: () => {},
      onSpotlightCoord: () => {},
      onSendQuestion: () => {},
    },
    speech: {
      supported: false,
      autoSpeak: false,
      speakingId: null,
      statusLabel: null,
      onToggleAutoSpeak: () => {},
      onSpeakMessage: () => {},
      onStopSpeaking: () => {},
    },
    preferences: {
      themeMode: 'night',
      soundEnabled: true,
      boardPerspective: 'pedestal',
      confirmTap: false,
      showLiberties: true,
      showMoveNumbers: false,
      ...overrides.preferences,
    },
    preferenceActions: {
      onToggleTheme: () => {},
      onToggleSound: () => {},
      onToggleBoardPerspective: () => {},
      onToggleMoveNumbers: () => {},
    },
    navigation: {
      onBackHome: () => {},
      onSwitchPlay: () => {},
      onContinuePlay: () => {},
      onSwitchReview: () => {},
      onExportSgf: () => {},
      onImportSgfClick: () => {},
      onOpenPhotoImport: () => {},
      onShareLink: () => {},
      onOpenNewGame: () => {},
      onOpenSettings: () => {},
    },
    aiPassNotice: null,
    onDismissAiPassNotice: () => {},
  };
}

describe('PlayGuidanceMode preference, suppression, cancellation & UI', () => {
  beforeEach(() => {
    localStorage.clear();
    setUserLocale('zh-CN', { persist: false });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    setUserLocale('zh-CN', { persist: false });
  });

  it('defaults to guided, persists match mode, and keeps unrelated prefs intact', () => {
    const first = renderHook(() => usePreferences());
    expect(first.result.current.playGuidanceMode).toBe('guided');

    act(() => {
      first.result.current.handleChangeDefaultRuleset('japanese');
      first.result.current.handleChangePlayGuidanceMode('match');
      first.result.current.setShowLiberties(true);
    });
    expect(localStorage.getItem(STORAGE_KEYS.playGuidanceMode)).toBe('match');
    expect(first.result.current.defaultRuleset).toBe('japanese');
    expect(first.result.current.showLiberties).toBe(true);
    first.unmount();

    const second = renderHook(() => usePreferences());
    expect(second.result.current.playGuidanceMode).toBe('match');
    expect(second.result.current.defaultRuleset).toBe('japanese');
  });

  it('skips play evaluation & lets AI reply in match mode, aborts in-flight eval on switch, and restores on guided', async () => {
    const tree = new GameTree19();
    const factsMapRef = { current: new Map() };
    const playGuidanceModeRef = { current: 'match' as PlayGuidanceMode };
    const guidanceDisabledRef = { current: true };
    const studyModeRef = { current: false };
    const opponentModeRef = { current: 'ai' as const };
    const playerColorRef = { current: 'black' as const };
    const currentKyuRef = { current: 15 };
    const activeViewRef = { current: 'play' as const };
    const aiInFlightNodeIdRef = { current: null as string | null };
    const aiEpochRef = { current: 0 };
    const gameEpochRef = { current: 0 };
    const scoringStateRef = { current: null };
    const cancelledIds: string[] = [];
    const onMoveFactReady = vi.fn();
    const setActiveFact = vi.fn();

    let resolveEval!: (val: ReturnType<typeof makeDummyReads>) => void;
    const engineStub = {
      analyzeFourWay: vi.fn((_recipe, move: number) => ({
        id: `eval_${move}`,
        promise: new Promise((resolve) => {
          resolveEval = resolve;
        }),
      })),
      selectBotMove: vi.fn(async () => ({
        move: coordToPt('D4')!,
        analysis: makeDummyReads(coordToPt('D4')!).before,
      })),
      analyzePosition: vi.fn(() => ({
        id: 'jdg_1',
        promise: Promise.resolve(makeDummyReads(coordToPt('Q16')!).before),
      })),
      cancel: vi.fn((id: string) => {
        cancelledIds.push(id);
      }),
    } as unknown as KataGoClient19;

    const coachHook = renderHook(() =>
      useCoachActions({
        treeRef: { current: tree },
        engineRef: { current: engineStub },
        engineReady: { backend: 'webgpu', mainModelName: 'b18', humanModelName: null },
        engineError: null,
        gameId: 'g_m1',
        studyMode: false,
        opponentMode: 'ai',
        opponentModeRef,
        playGuidanceModeRef,
        playerNumColor: BLACK,
        activeFact: null,
        selectedPoints: [],
        factsMapRef,
        keyMomentsRef: { current: [] },
        drillStateRef: { current: null },
        currentKyuRef,
        studyModeRef,
        playerColorRef,
        getCurrentGameTitle: () => 'Match',
        askCoach: vi.fn(),
        setMessages: vi.fn(),
        setActiveFact,
        setKeyMoments: vi.fn(),
        setWinrateCurve: vi.fn(),
        setMistakes: vi.fn(),
        setReviewTask: vi.fn(),
        gameEpochRef,
        setAnalyzingMove: vi.fn(),
        setAnnotateMode: vi.fn(),
        onClearDrill: vi.fn(),
        setScoringState: vi.fn(),
        showToast: vi.fn(),
        bumpTree: vi.fn(),
        onMoveFactReady,
        launchPresentationSlides: vi.fn(),
        openDemoAsPresentation: vi.fn(),
      }),
    );

    const scoringHook = renderHook(() =>
      useScoringAndJudgment({
        initialScoringState: null,
        treeRef: { current: tree },
        engineRef: { current: engineStub },
        engineReady: { backend: 'webgpu', mainModelName: 'b18', humanModelName: null },
        gameId: 'g_m1',
        playerColor: 'black',
        playerNumColor: BLACK,
        opponentModeRef,
        isWorkbenchView: true,
        boardVersion: 0,
        currentKyuRef,
        activeViewRef,
        factsMapRef,
        settledGamesRef: { current: new Set() },
        abortAiInFlight: vi.fn(),
        bumpTree: vi.fn(),
        getCurrentGameTitle: () => 'Match',
        syncGame: vi.fn(),
        recordOutcome: vi.fn(),
        setProfile: vi.fn(),
        setRecentGames: vi.fn(),
        gameEpochRef,
        guidanceDisabledRef,
        setAnalyzingMove: vi.fn(),
        onClearBoardOverlays: vi.fn(),
        onSnapshotSaved: vi.fn(),
      }),
    );

    // 1. In match mode, playing a stone fires 0 evaluations and triggers AI reply directly; judgment is a no-op
    let boardVersion = 0;
    const playHook = renderHook(
      ({ bv }) =>
        useGamePlayActions({
          treeRef: { current: tree },
          engineRef: { current: engineStub },
          engineReady: { backend: 'webgpu', mainModelName: 'b18', humanModelName: null },
          activeView: 'play',
          activeViewRef,
          studyMode: false,
          gameId: 'g_m1',
          boardVersion: bv,
          playerColor: 'black',
          playerNumColor: BLACK,
          opponentMode: 'ai',
          opponentModeRef,
          setOpponentMode: vi.fn(),
          playGuidanceModeRef,
          setupDraft: null,
          setSetupDraft: vi.fn(),
          currentKyu: 15,
          currentKyuRef,
          aiThinking: false,
          setAiThinking: vi.fn(),
          aiInFlightNodeIdRef,
          aiEpochRef,
          gameEpochRef,
          beginGameSwitch: () => 0,
          beginAnalyzing: () => () => {},
          abortAiInFlight: vi.fn(),
          factsMapRef,
          settledGamesRef: { current: new Set() },
          lastSavedSgfRef: { current: new Map() },
          pendingInitialSyncGameRef: { current: null },
          pendingRouteJumpRef: { current: null },
          scoringState: null,
          scoringStateRef,
          setScoringState: vi.fn(),
          finalizeGameSettlement: vi.fn(),
          resetJudgmentForGameSwitch: vi.fn(),
          drillState: null,
          setDrillState: vi.fn(),
          handleDrillPlayPoint: vi.fn(),
          evaluateMoveNode: coachHook.result.current.evaluateMoveNode,
          clearBoardOverlays: vi.fn(),
          bumpTree: () => {
            boardVersion += 1;
          },
          syncGame: vi.fn(),
          showToast: vi.fn(),
          setActiveView: vi.fn(),
          setGameId: vi.fn(),
          setPlayerColor: vi.fn(),
          setActiveFact,
          setKeyMoments: vi.fn(),
          setWinrateCurve: vi.fn(),
          setSpotlightCoord: vi.fn(),
          setMobileNavOpen: vi.fn(),
          setReviewTask: vi.fn(),
          setAnalyzingMove: vi.fn(),
          setProfile: vi.fn(),
          setMessages: vi.fn(),
          setRecentGames: vi.fn(),
          setMistakes: vi.fn(),
        }),
      { initialProps: { bv: 0 } },
    );

    act(() => {
      scoringHook.result.current.handleToggleTerritoryJudgment();
    });
    expect(scoringHook.result.current.judgmentOpen).toBe(false);
    expect(engineStub.analyzePosition).not.toHaveBeenCalled();

    act(() => {
      playHook.result.current.handlePlayPoint(coordToPt('Q16')!);
    });
    expect(engineStub.analyzeFourWay).not.toHaveBeenCalled();
    playHook.rerender({ bv: boardVersion });
    await waitFor(() => expect(engineStub.selectBotMove).toHaveBeenCalledTimes(1));
    await waitFor(() => {
      expect(tree.toPlay).toBe(BLACK);
      expect(aiInFlightNodeIdRef.current).toBeNull();
    });
    playHook.rerender({ bv: boardVersion });

    // 2. Switch back to guided -> playing a move triggers fast eval
    playGuidanceModeRef.current = 'guided';
    guidanceDisabledRef.current = false;
    act(() => {
      playHook.result.current.handlePlayPoint(coordToPt('Q4')!);
    });
    expect(engineStub.analyzeFourWay).toHaveBeenCalledTimes(1);

    // 3. Switch to match WHILE fast eval is in flight -> cancels eval and blocks late async write-back
    playGuidanceModeRef.current = 'match';
    guidanceDisabledRef.current = true;
    act(() => {
      playHook.result.current.cancelPlayEvaluation();
    });
    expect(cancelledIds).toHaveLength(1);
    await act(async () => {
      resolveEval(makeDummyReads(coordToPt('Q4')!));
      await Promise.resolve();
    });
    expect(onMoveFactReady).not.toHaveBeenCalled();
    expect(setActiveFact).not.toHaveBeenCalled();
  });

  it('switches AI opponent wording in NewGameDialog and passes selected guidanceMode independently', () => {
    const onStartNewGame = vi.fn();
    render(
      <NewGameDialog
        open
        currentKyu={15}
        playerColor="black"
        handicap={0}
        defaultRuleset="chinese"
        playGuidanceMode="guided"
        onClose={() => {}}
        onStartNewGame={onStartNewGame}
      />,
    );

    expect(screen.getByText('佐为指导棋')).toBeTruthy();
    expect(screen.getByText(/计入段位与错题/)).toBeTruthy();

    fireEvent.click(screen.getByRole('radio', { name: /对战模式/ }));
    expect(screen.queryByText('佐为指导棋')).toBeNull();
    expect(screen.queryByText(/计入段位与错题/)).toBeNull();
    expect(screen.getByText('人机对战')).toBeTruthy();
    expect(screen.getByText(/计入段位与成长/)).toBeTruthy();
    expect(screen.getByText('对手棋力')).toBeTruthy();
    expect(screen.queryByText('佐为指导棋力')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /开始对弈/ }));
    expect(onStartNewGame).toHaveBeenCalledWith(
      expect.objectContaining({
        opponentMode: 'ai',
        guidanceMode: 'match',
        kyu: 15,
        ruleset: 'chinese',
      }),
    );
  });

  it('exposes guidance selector in HomeView and SettingsDialog without touching unrelated settings', () => {
    const onChangeGuidance = vi.fn();
    const onStartQuickGame = vi.fn();
    render(
      <HomeView
        profile={{ currentKyu: 15, wins: 0, losses: 0, streak: 0, bestKyu: null, mistakeTagCounts: {} }}
        recentGames={[]}
        mistakes={[]}
        themeMode="night"
        soundEnabled
        onToggleTheme={() => {}}
        onToggleSound={() => {}}
        onOpenSettings={() => {}}
        playGuidanceMode="match"
        onChangePlayGuidanceMode={onChangeGuidance}
        onStartQuickGame={onStartQuickGame}
        onOpenPlay={() => {}}
        onOpenReview={() => {}}
        onPracticeMistake={() => {}}
        onOpenPhotoImport={() => {}}
        onImportSgfClick={() => {}}
        onOpenGamesLibrary={() => {}}
        onOpenDrillsBook={() => {}}
        onOpenStats={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole('radio', { name: /指导棋/ }));
    expect(onChangeGuidance).toHaveBeenCalledWith('guided');
    fireEvent.click(screen.getByRole('button', { name: /开始对弈/ }));
    expect(onStartQuickGame).toHaveBeenCalledWith(
      expect.objectContaining({ opponentMode: 'ai', guidanceMode: 'match' }),
    );

    render(
      <SettingsDialog
        open
        passcode=""
        confirmTap={false}
        showLiberties
        themeMode="night"
        boardPerspective="pedestal"
        soundEnabled
        playGuidanceMode="guided"
        onChangePlayGuidanceMode={onChangeGuidance}
        engineSummary="ready"
        onChangeTheme={() => {}}
        onChangePerspective={() => {}}
        onToggleSound={() => {}}
        onClose={() => {}}
        onChangePasscode={() => {}}
        onToggleConfirmTap={() => {}}
        onToggleShowLiberties={() => {}}
        onUploadModelFile={() => {}}
        onClearModelCache={() => {}}
      />,
    );
    const radios = screen.getAllByRole('radio', { name: /对战模式/ });
    fireEvent.click(radios[radios.length - 1]!);
    expect(onChangeGuidance).toHaveBeenCalledWith('match');
  });

  it('hides Hint, Judgment, Annotate, Sai UI, and liberty numbers during match play, and restores them in review/guided', () => {
    // Build a tight 2-liberty black stone so showLiberties renders a visible "2" warning in guided mode
    const board = new Board19();
    board.play(coordToPt('A1')!); // black at corner A1 has only 2 liberties (A2, B1)
    const fact: MoveFactSheet = {
      moveNum: 1,
      beforeNodeId: 'n0',
      mover: 'black',
      playerRankLabel: '15级',
      coachTier: 'beginner',
      phase: 'opening',
      playedCoord: 'A1',
      bestCoord: 'Q16',
      grade: 'blunder',
      gradeLabelZh: '恶手',
      ptLoss: 8,
      wrLossPct: 15,
      blackWinrateAfter: 35,
      blackScoreLeadAfter: -8,
      tacticalTags: [],
      tacticalNotesZh: ['角部过小'],
      bestPv: ['Q16'],
      playedPv: ['A1'],
    };

    const { rerender, container } = render(
      <GameTableView
        {...makeBaseTableProps({
          game: { playGuidanceMode: 'match' },
          board: { currentBoard: board },
          preferences: { showLiberties: true },
          coach: { activeFact: fact },
          scoring: {
            judgmentOpen: true,
            judgmentData: {
              moveNum: 1,
              fromEngine: true,
              komi: 7.5,
              ruleset: 'chinese',
              blackEst: 40,
              whiteEst: 40,
              firmBlackTerritory: 10,
              firmWhiteTerritory: 10,
              blackWinratePct: 50,
              bonus: 0,
              boardDiff: 0,
              netLead: 0,
              leader: 0,
              headlineZh: '局势接近',
              blackOwnership: new Float32Array(AREA),
              deadStones: new Set(),
            },
          },
        })}
      />,
    );

    expect(screen.getByText(/对战 · 15级/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /切换陪练级段位/ }));
    expect(screen.getByText('调整对手棋力')).toBeTruthy();
    expect(screen.queryByText('调整佐为指导棋力')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /切换陪练级段位/ }));
    expect(screen.queryByRole('button', { name: /支一招|提示/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /形势/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /圈选/ })).toBeNull();
    expect(screen.queryByLabelText(/召唤藤原佐为/)).toBeNull();
    expect(screen.queryByText(/局势接近/)).toBeNull();
    expect(container.textContent).not.toContain('恶手');
    // Liberty warning number "2" must be suppressed on the board SVG during match play
    expect(container.querySelector('svg[aria-label="19路围棋棋盘"]')).toBeTruthy();
    expect(container.querySelector('svg[aria-label="19路围棋棋盘"] text[font-weight="700"]')).toBeNull();

    // Restore guided mode -> Hint, Judgment, Annotate, Sai button, and liberty number return
    rerender(
      <GameTableView
        {...makeBaseTableProps({
          game: { playGuidanceMode: 'guided' },
          board: { currentBoard: board },
          preferences: { showLiberties: true },
          coach: { activeFact: fact },
        })}
      />,
    );
    expect(screen.getByText(/指导棋 · 15级/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /形势/ })).toBeTruthy();
    expect(screen.getByLabelText(/召唤藤原佐为/)).toBeTruthy();
    expect(container.querySelector('svg[aria-label="19路围棋棋盘"] text[font-weight="700"]')?.textContent).toBe('2');

    // Review mode ignores match preference so active post-game review stays complete
    rerender(
      <GameTableView
        {...makeBaseTableProps({
          game: { playGuidanceMode: 'match', studyMode: true },
          board: { currentBoard: board },
          preferences: { showLiberties: true },
          coach: { activeFact: fact },
        })}
      />,
    );
    expect(screen.getByLabelText(/召唤藤原佐为/)).toBeTruthy();
    expect(container.querySelector('svg[aria-label="19路围棋棋盘"] text[font-weight="700"]')?.textContent).toBe('2');

    // Finished match game unlocks post-game Territory Judgment and Sai coach controls
    rerender(
      <GameTableView
        {...makeBaseTableProps({
          game: { playGuidanceMode: 'match', studyMode: false },
          board: { currentBoard: board, isPlayFinished: true },
          preferences: { showLiberties: true },
          coach: { activeFact: fact },
        })}
      />,
    );
    expect(screen.getByRole('button', { name: /形势/ })).toBeTruthy();
    expect(screen.getByLabelText(/召唤藤原佐为/)).toBeTruthy();
  });

  it('cancels in-flight handleAskMoveWhy on match switch, clears busy/task, prevents resurrection on rapid toggle back, and allows fresh guided/review asks', async () => {
    const tree = new GameTree19();
    const d16 = coordToPt('D16')!;
    const q16 = coordToPt('Q16')!;
    tree.play(d16);
    tree.play(q16);
    const activeFact: MoveFactSheet = {
      moveNum: 1,
      beforeNodeId: 'root',
      mover: 'black',
      playerRankLabel: '15级',
      coachTier: 'beginner',
      phase: 'opening',
      playedCoord: 'D16',
      bestCoord: 'Q4',
      grade: 'mistake',
      gradeLabelZh: '缓手',
      ptLoss: 4.5,
      wrLossPct: 9,
      blackWinrateAfter: 44,
      blackScoreLeadAfter: -4.2,
      tacticalTags: [],
      tacticalNotesZh: ['方向偏窄'],
      bestPv: ['Q4'],
      playedPv: ['D16'],
    };

    const guidanceDisabledRef = { current: false };
    const playGuidanceModeRef = { current: 'guided' as PlayGuidanceMode };
    const studyModeRef = { current: false };
    const cancelledIds: string[] = [];
    const resolvers: Array<(val: ReturnType<typeof makeDummyReads>) => void> = [];
    let nextId = 0;

    const engineStub = {
      analyzeFourWay: vi.fn(() => {
        const id = `why_${++nextId}`;
        return {
          id,
          promise: new Promise<ReturnType<typeof makeDummyReads>>((resolve) => {
            resolvers.push(resolve);
          }),
        };
      }),
      cancel: vi.fn((id: string) => {
        cancelledIds.push(id);
      }),
    } as unknown as KataGoClient19;

    const stopAnalyzing = vi.fn();
    const beginAnalyzing = vi.fn(() => stopAnalyzing);
    const askCoach = vi.fn(() => true);
    const launchPresentationSlides = vi.fn();
    const setMessages = vi.fn();
    const setActiveFact = vi.fn();
    const setReviewTask = vi.fn();

    const { result } = renderHook(() =>
      useCoachActions({
        treeRef: { current: tree },
        engineRef: { current: engineStub },
        engineReady: { backend: 'webgpu', mainModelName: 'b18', humanModelName: null },
        engineError: null,
        gameId: 'g_why_cancel',
        studyMode: false,
        opponentMode: 'ai',
        opponentModeRef: { current: 'ai' },
        playGuidanceModeRef,
        guidanceDisabledRef,
        playerNumColor: BLACK,
        activeFact,
        selectedPoints: [],
        factsMapRef: { current: new Map() },
        keyMomentsRef: { current: [] },
        drillStateRef: { current: null },
        currentKyuRef: { current: 15 },
        studyModeRef,
        playerColorRef: { current: 'black' },
        getCurrentGameTitle: () => 'Test',
        askCoach,
        setMessages,
        setActiveFact,
        setKeyMoments: vi.fn(),
        setWinrateCurve: vi.fn(),
        setMistakes: vi.fn(),
        setReviewTask,
        gameEpochRef: { current: 0 },
        beginAnalyzing,
        setAnalyzingMove: vi.fn(),
        setAnnotateMode: vi.fn(),
        onClearDrill: vi.fn(),
        setScoringState: vi.fn(),
        showToast: vi.fn(),
        bumpTree: vi.fn(),
        launchPresentationSlides,
        openDemoAsPresentation: vi.fn(),
      }),
    );

    let pendingAsk!: Promise<void>;
    act(() => {
      pendingAsk = result.current.handleAskMoveWhy();
    });
    expect(engineStub.analyzeFourWay).toHaveBeenCalledTimes(1);
    expect(beginAnalyzing).toHaveBeenCalledTimes(1);
    expect(setReviewTask).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'move_review', stage: 'deep_checking' }),
    );

    // Switch to match mid-flight -> cancels engine request, releases busy, clears review task
    act(() => {
      playGuidanceModeRef.current = 'match';
      guidanceDisabledRef.current = true;
      result.current.cancelActiveCoachActions();
    });
    expect(cancelledIds).toEqual(['why_1']);
    expect(stopAnalyzing).toHaveBeenCalledTimes(1);
    expect(setReviewTask).toHaveBeenLastCalledWith(null);

    // Rapidly toggle back to guided before resolving stale promise -> MUST NOT resurrect
    act(() => {
      playGuidanceModeRef.current = 'guided';
      guidanceDisabledRef.current = false;
    });
    await act(async () => {
      resolvers[0]!(makeDummyReads(q16));
      await pendingAsk;
    });
    expect(launchPresentationSlides).not.toHaveBeenCalled();
    expect(askCoach).not.toHaveBeenCalled();
    expect(setMessages).not.toHaveBeenCalled();
    expect(setActiveFact).not.toHaveBeenCalled();
    expect(setReviewTask).not.toHaveBeenCalledWith(
      expect.objectContaining({ stage: 'waiting_coach' }),
    );

    // Fresh ask in guided mode succeeds normally
    let freshAsk!: Promise<void>;
    act(() => {
      freshAsk = result.current.handleAskMoveWhy();
    });
    expect(engineStub.analyzeFourWay).toHaveBeenCalledTimes(2);
    await act(async () => {
      resolvers[1]!(makeDummyReads(q16));
      await freshAsk;
    });
    expect(askCoach).toHaveBeenCalledTimes(1);
    expect(launchPresentationSlides).toHaveBeenCalledTimes(1);
  });

  it('sanitizes cloud backfill playGuidanceMode before calling onApplyCloudSnapshot', async () => {
    const onApply = vi.fn();

    const makeSnapshot = (playGuidanceMode: unknown, updatedAt: number) => ({
      hasCloudData: true,
      serverTime: updatedAt + 1000,
      profile: null,
      games: [],
      deletedGameIds: [],
      mistakes: [],
      deletedMistakeIds: [],
      prefs: {
        themeMode: 'night' as const,
        soundEnabled: true,
        boardPerspective: 'tilt' as const,
        showMoveNumbers: false,
        playGuidanceMode,
        updatedAt,
      },
    });

    // 1. Valid 'match' from cloud is applied cleanly
    let activeSnap = makeSnapshot('match', 2000);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/me/sync/state')) return Response.json(activeSnap);
        if (url.endsWith('/api/me/sync/push')) return Response.json(activeSnap);
        return Response.json({}, { status: 404 });
      }),
    );

    const first = renderHook(() =>
      useCloudSync({
        userId: 'u_valid',
        authEnabled: true,
        profile: { currentKyu: 15, wins: 0, losses: 0, streak: 0, bestKyu: null, mistakeTagCounts: {} },
        recentGames: [],
        mistakes: [],
        prefs: {
          themeMode: 'night',
          soundEnabled: true,
          boardPerspective: 'tilt',
          showMoveNumbers: false,
          playGuidanceMode: 'guided',
        },
        onApplyCloudSnapshot: onApply,
      }),
    );
    await waitFor(() => expect(first.result.current.syncedUserId).toBe('u_valid'));
    expect(onApply).toHaveBeenCalledWith(
      expect.objectContaining({
        prefs: expect.objectContaining({ playGuidanceMode: 'match' }),
      }),
    );
    first.unmount();

    // 2. Invalid value from cloud falls back to validated local preference ('guided')
    onApply.mockClear();
    activeSnap = makeSnapshot('bogus_mode', 3000);

    const second = renderHook(() =>
      useCloudSync({
        userId: 'u_invalid',
        authEnabled: true,
        profile: { currentKyu: 15, wins: 0, losses: 0, streak: 0, bestKyu: null, mistakeTagCounts: {} },
        recentGames: [],
        mistakes: [],
        prefs: {
          themeMode: 'night',
          soundEnabled: true,
          boardPerspective: 'tilt',
          showMoveNumbers: false,
          playGuidanceMode: 'guided',
        },
        onApplyCloudSnapshot: onApply,
      }),
    );
    await waitFor(() => expect(second.result.current.syncedUserId).toBe('u_invalid'));
    expect(onApply).toHaveBeenCalledWith(
      expect.objectContaining({
        prefs: expect.objectContaining({ playGuidanceMode: 'guided' }),
      }),
    );
    second.unmount();
  });
});
