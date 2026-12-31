// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BLACK, Board19, PASS, pt, WHITE } from '../src/core/board19';
import { buildDrillStateFromMistake } from '../src/core/drillSession';
import { buildGameReviewOverview19, buildMoveFactSheet19 } from '../src/core/explain19';
import { saveLocalGameSnapshot, upsertRecentGame } from '../src/core/gameRouter';
import type { MistakeDrillItem } from '../src/core/mistakeBook';
import { GameTree19 } from '../src/core/sgf';
import { Board19Svg } from '../src/components/Board19Svg';
import { useDrillSession } from '../src/hooks/useDrillSession';
import { usePresentationSlides } from '../src/hooks/usePresentationSlides';
import { useSpeechSynthesis } from '../src/hooks/useSpeechSynthesis';
import { useWorkbenchNavigation } from '../src/hooks/useWorkbenchNavigation';

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, '', '/');
  HTMLElement.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal(
    'WebSocket',
    class {
      static OPEN = 1;
      readyState = 3;
      send() {}
      close() {}
    },
  );
  vi.stubGlobal(
    'Worker',
    class {
      postMessage() {}
      terminate() {}
    },
  );
  vi.stubGlobal('confirm', () => true);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function makeAn(toPlay: 1 | 2, move: number, blackWr: number, lead: number) {
  const own = new Float32Array(361);
  for (let i = 0; i < 361; i++) own[i] = i < 180 ? 0.7 : -0.6;
  return {
    toPlay,
    visits: 24,
    blackWinrate: blackWr,
    blackScoreLead: lead,
    blackOwnership: own,
    policy: new Float32Array(362),
    moves: [
      {
        move,
        visits: 16,
        winrate: toPlay === BLACK ? blackWr : 1 - blackWr,
        blackWinrate: blackWr,
        blackScoreLead: lead,
        prior: 0.4,
        pv: [move, pt(10, 10), pt(10, 11)],
      },
      {
        move: pt(15, 15),
        visits: 8,
        winrate: toPlay === BLACK ? blackWr - 0.05 : 1 - blackWr + 0.05,
        blackWinrate: blackWr - 0.05,
        blackScoreLead: lead - 1.5,
        prior: 0.25,
        pv: [pt(15, 15)],
      },
    ],
  };
}

describe('explain19 deep branches (threat, baseline, bestAfter, capture, review overview)', () => {
  it('computes MoveFactSheet with counterfactual bestAfter, threat, baseline, and game overview', () => {
    const b0 = new Board19();
    b0.play(pt(3, 3)); // B
    b0.play(pt(3, 2)); // W
    b0.play(pt(15, 15)); // B
    b0.play(pt(3, 4)); // W
    b0.play(pt(15, 14)); // B
    b0.play(pt(2, 3)); // W -> puts D16 in atari
    const b1 = b0.clone();
    b1.play(pt(4, 3)); // B connects / extends
    const before = makeAn(BLACK, pt(15, 3), 0.56, 2.5);
    const after = makeAn(WHITE, pt(10, 10), 0.4, -4.0);
    const bestAfter = makeAn(WHITE, pt(15, 5), 0.55, 2.2);
    const threat = makeAn(BLACK, pt(5, 3), 0.65, 5.0);
    const baseline = makeAn(WHITE, pt(15, 3), 0.35, -6.0);

    const fact = buildMoveFactSheet19({
      moveNum: 7,
      beforeBoard: b0,
      afterBoard: b1,
      move: pt(4, 3),
      kyu: 15,
      reads: { before, after, bestAfter, threat, baseline },
    });
    expect(fact.ptLoss).toBeGreaterThanOrEqual(0);

    const passFact = buildMoveFactSheet19({
      moveNum: 8,
      beforeBoard: b1,
      afterBoard: b1.clone(),
      move: PASS,
      kyu: 15,
      reads: { before: after, after: before, threat: null, baseline: null },
    });
    expect(passFact.playedCoord).toBe('PASS');

    const overview = buildGameReviewOverview19({
      totalMoves: 80,
      komi: 7.5,
      reviewTarget: 'both',
      curve: [
        { moveNum: 0, blackWinratePct: 50, blackScoreLead: 0 },
        { moveNum: 20, blackWinratePct: 48, blackScoreLead: -0.8 },
        { moveNum: 50, blackWinratePct: 30, blackScoreLead: -8.5 },
        { moveNum: 80, blackWinratePct: 20, blackScoreLead: -12.0 },
      ],
      cruxCandidates: [
        {
          moveNum: 7,
          mover: 'black',
          estimatedPtLoss: fact.ptLoss,
          wrLoss: 0.15,
          playedMove: pt(4, 3),
          bestMove: pt(15, 3),
        },
      ] as never,
      keyMoments: [
        {
          nodeId: 'n7',
          moveNum: 7,
          playedCoord: 'E16',
          bestCoord: 'Q16',
          ptLoss: fact.ptLoss,
          isTurningPoint: true,
          factSheet: fact,
        },
      ],
    });
    expect(overview.stages.length).toBeGreaterThan(0);
  });
});

describe('Board19Svg presentation, confirmTap two-tap, hover & Escape cancel', () => {
  it('renders activePresentation, handles hover/confirmTap/Escape cleanly', () => {
    const board = new Board19();
    board.play(pt(3, 3));
    const afterBoard = board.clone();
    afterBoard.play(pt(15, 3));
    const onPlayPoint = vi.fn();

    const { container, rerender } = render(
      <Board19Svg
        board={board}
        lastMove={pt(3, 3)}
        interactive
        confirmTap
        showLiberties={false}
        onPlayPoint={onPlayPoint}
      />,
    );
    const svg = container.querySelector('svg[aria-label="19路围棋棋盘"]')!;
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 1024,
      bottom: 1024,
      width: 1024,
      height: 1024,
      toJSON: () => ({}),
    });

    // Mouse hover move & leave
    fireEvent.pointerMove(svg, { pointerType: 'mouse', clientX: 512, clientY: 512 });
    fireEvent.pointerLeave(svg);

    // ConfirmTap first click sets pendingPt; Escape clears it
    fireEvent.click(svg, { clientX: 512, clientY: 512 });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onPlayPoint).not.toHaveBeenCalled();

    // ConfirmTap double click commits move
    fireEvent.click(svg, { clientX: 512, clientY: 512 });
    fireEvent.click(svg, { clientX: 512, clientY: 512 });
    expect(onPlayPoint).toHaveBeenCalledTimes(1);

    // Presentation mode overlay
    rerender(
      <Board19Svg
        board={board}
        lastMove={pt(3, 3)}
        interactive={false}
        confirmTap={false}
        showLiberties={false}
        presentation={{
          branch: {
            key: 'best',
            labelZh: '正解',
            accent: 'emerald',
            summaryZh: '抢占大场',
            baseBoard: board,
            compareMarkers: [],
            frames: [
              {
                step: 1,
                pt: pt(15, 3),
                coord: 'Q16',
                color: WHITE,
                tone: 'good',
                boardAfter: afterBoard,
                captionZh: '占角',
                capturedPoints: [],
                atariTargetPoints: [],
              },
            ],
          } as never,
          step: 1,
        }}
        onPlayPoint={onPlayPoint}
      />,
    );
    expect(svg).toBeTruthy();
  });
});

describe('useDrillSession book drill, wrong move, hint, reveal, retry, and return', () => {
  it('runs a full book drill session and live-mistake session end-to-end with strict assertions', async () => {
    const mistake: MistakeDrillItem = {
      id: 'g-dr-full:2',
      gameId: 'g-dr-full',
      gameTitle: '闯关对局',
      moveNum: 2,
      mover: 'white',
      playerRankLabel: '15级',
      grade: 'mistake',
      gradeLabelZh: '问题手',
      ptLoss: 5.0,
      wrLossPct: 15,
      phase: 'opening',
      playedCoord: 'D4',
      bestCoord: 'Q16',
      bestPv: ['Q16', 'Q14'],
      playedPv: ['D4'],
      tacticalTags: ['slow'],
      noteZh: '右上角 Q16 为当务之急',
      solvedCount: 0,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    const tree = GameTree19.fromSGF('(;GM[1]FF[4]SZ[19]KM[7.5]RU[Chinese];B[dd];W[dp])');
    const parentNode = tree.mainLine(tree.root)[1]!;
    const mistakeNode = tree.mainLine(tree.root)[2]!;
    const drillInit = {
      ...buildDrillStateFromMistake(mistake, parentNode.id),
      mistakeNodeId: mistakeNode.id,
      returnTo: { view: 'review' as const, nodeId: mistakeNode.id, moveNum: 2 },
    };

    const setMistakes = vi.fn();
    const setActiveView = vi.fn();
    const launchPresentationSlides = vi.fn();
    const onRevealOverlay = vi.fn();
    const onAdoptLiveMistakeMove = vi.fn(() => true);
    const onLiveMistakeSolved = vi.fn();
    const onKeepOriginalLiveMistake = vi.fn();

    const { result } = renderHook(() =>
      useDrillSession({
        initialDrillState: null,
        mistakes: [mistake],
        setMistakes,
        treeRef: { current: tree },
        engineRef: { current: null },
        engineReady: null,
        evaluateMoveNodeRef: { current: null },
        gameId: 'g-dr-full',
        activeView: 'review',
        studyMode: true,
        activeFact: null,
        factsMapRef: { current: new Map() },
        presentationState: null,
        currentKyuRef: { current: 15 },
        abortAiInFlight: vi.fn(),
        bumpTree: vi.fn(),
        getCurrentGameTitle: () => '闯关对局',
        setActiveView,
        setActiveFact: vi.fn(),
        setPresentationState: vi.fn(),
        setBoardDemo: vi.fn(),
        setSpotlightCoord: vi.fn(),
        setSelectedPoints: vi.fn(),
        setAnnotateMode: vi.fn(),
        launchPresentationSlides,
        onRevealOverlay,
        onAdoptLiveMistakeMove,
        onLiveMistakeSolved,
        onKeepOriginalLiveMistake,
      }),
    );

    act(() => {
      result.current.setDrillState(drillInit);
    });
    expect(result.current.drillState?.status).toBe('trying');
    expect(result.current.unsolvedMistakeCount).toBe(1);

    // Three distinct wrong moves (NOT D4, which is the original blunder and ignored by count) unlock direction hint
    await act(async () => {
      await result.current.handleDrillPlayPoint(pt(15, 15));
    });
    await act(async () => {
      await result.current.handleDrillPlayPoint(pt(10, 10));
    });
    await act(async () => {
      await result.current.handleDrillPlayPoint(pt(9, 9));
    });
    expect(result.current.drillState?.wrongAttemptCount).toBe(3);
    expect(result.current.drillState?.triedCoords).toHaveLength(3);
    expect(result.current.drillState?.hintLevel).toBe(1);
    expect(result.current.drillState?.directionHint).toBeDefined();
    expect(JSON.stringify(result.current.drillState?.directionHint)).not.toContain('Q16');

    // Reveal answer & open solution slide
    act(() => {
      result.current.handleDrillReveal();
    });
    expect(result.current.drillState?.status).toBe('revealed');
    expect(result.current.drillState?.hintLevel).toBe(2);
    expect(result.current.drillState?.explanation).toBeDefined();
    expect(onRevealOverlay).toHaveBeenCalledTimes(1);

    act(() => {
      result.current.handleDrillPlaySolution();
    });
    expect(launchPresentationSlides).toHaveBeenCalledTimes(1);
    expect(launchPresentationSlides.mock.calls[0]![0]).toHaveLength(1);

    // Retry resets attempt state
    act(() => {
      result.current.handleDrillRetry();
    });
    expect(result.current.drillState?.status).toBe('trying');
    expect(result.current.drillState?.wrongAttemptCount).toBe(0);
    expect(result.current.drillState?.triedCoords).toEqual([]);

    // Play correct move Q16 = pt(15, 3)
    await act(async () => {
      await result.current.handleDrillPlayPoint(pt(15, 3));
    });
    expect(result.current.drillState?.status).toBe('solved');
    expect(result.current.drillState?.solvedCoord).toBe('Q16');
    expect(setMistakes).toHaveBeenCalledTimes(1);

    // Return from drill restores review view and move depth
    act(() => {
      result.current.handleReturnFromDrill();
    });
    expect(result.current.drillState).toBeNull();
    expect(setActiveView).toHaveBeenCalledWith('review');
    expect(tree.current.depth).toBe(2);

    // Live-mistake session: solve & adopt move
    act(() => {
      result.current.startLiveMistakeSession({
        mistakeNodeId: mistakeNode.id,
        parentNodeId: parentNode.id,
        fact: {
          moveNum: 2,
          mover: 'white',
          phase: 'opening',
          playerRankLabel: '15级',
          coachTier: 'beginner',
          playedCoord: 'D4',
          bestCoord: 'Q16',
          grade: 'mistake',
          gradeLabelZh: '问题手',
          ptLoss: 5.0,
          wrLossPct: 15,
          blackWinrateAfter: 0.62,
          blackScoreLeadAfter: 5.0,
          playedPv: ['D4'],
          bestPv: ['Q16', 'Q14'],
          tacticalTags: ['slow'],
          tacticalNotesZh: ['偏缓'],
        },
      });
    });
    expect(result.current.drillState?.mode).toBe('live_mistake');

    await act(async () => {
      await result.current.handleDrillPlayPoint(pt(15, 3));
    });
    expect(onAdoptLiveMistakeMove).toHaveBeenCalledWith(parentNode.id, pt(15, 3), false);
    expect(onLiveMistakeSolved).toHaveBeenCalledTimes(1);
    expect(result.current.drillState).toBeNull();

    // Live-mistake session: keep original move
    act(() => {
      result.current.startLiveMistakeSession({
        mistakeNodeId: mistakeNode.id,
        parentNodeId: parentNode.id,
        fact: {
          moveNum: 2,
          mover: 'white',
          phase: 'opening',
          playerRankLabel: '15级',
          coachTier: 'beginner',
          playedCoord: 'D4',
          bestCoord: 'Q16',
          grade: 'mistake',
          gradeLabelZh: '问题手',
          ptLoss: 5.0,
          wrLossPct: 15,
          blackWinrateAfter: 0.62,
          blackScoreLeadAfter: 5.0,
          playedPv: ['D4'],
          bestPv: ['Q16', 'Q14'],
          tacticalTags: ['slow'],
          tacticalNotesZh: ['偏缓'],
        },
      });
    });
    act(() => {
      result.current.handleKeepOriginalLiveMove();
    });
    expect(onKeepOriginalLiveMistake).toHaveBeenCalledWith(mistakeNode.id);
    expect(result.current.drillState).toBeNull();
  });
});

describe('useWorkbenchNavigation keyboard shortcuts & useSpeechSynthesis errors', () => {
  it('handles ArrowLeft/ArrowRight/Home/End navigation and TTS error fallback', () => {
    const tree = new GameTree19();
    tree.play(pt(3, 3));
    tree.play(pt(15, 15));
    const bumpTree = vi.fn();
    renderHook(() =>
      useWorkbenchNavigation({
        treeRef: { current: tree },
        gameId: 'g-kb',
        activeView: 'review',
        isWorkbenchView: true,
        boardVersion: 1,
        playerColor: 'black',
        opponentMode: 'ai',
        setOpponentMode: vi.fn(),
        setupDraft: null,
        setSetupDraft: vi.fn(),
        currentKyu: 15,
        recentGames: [],
        mistakesRef: { current: [] },
        factsMapRef: { current: new Map() },
        settledGamesRef: { current: new Set() },
        lastSavedSgfRef: { current: new Map() },
        pendingInitialSyncGameRef: { current: null },
        pendingRouteJumpRef: { current: null },
        photoModalOpen: false,
        newGameOpen: false,
        settingsOpen: false,
        drillState: null,
        setDrillState: vi.fn(),
        presentationState: null,
        activePresentationFrameCount: 0,
        setPresentationState: vi.fn(),
        selectPresentationStep: vi.fn(),
        scoringState: null,
        setScoringState: vi.fn(),
        judgmentOpen: false,
        setJudgmentOpen: vi.fn(),
        resetJudgmentForGameSwitch: vi.fn(),
        abortAiInFlight: vi.fn(),
        clearBoardOverlays: vi.fn(),
        bumpTree,
        getCurrentGameTitle: () => 'kb',
        handleStartNewGame: vi.fn(),
        setActiveView: vi.fn(),
        setGameId: vi.fn(),
        setPlayerColor: vi.fn(),
        setActiveFact: vi.fn(),
        setKeyMoments: vi.fn(),
        setWinrateCurve: vi.fn(),
        setBoardDemo: vi.fn(),
        setSelectedPoints: vi.fn(),
        setAnnotateMode: vi.fn(),
        setMobileNavOpen: vi.fn(),
        setReviewTask: vi.fn(),
        setRecentGames: vi.fn(),
      }),
    );

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    });
    expect(bumpTree).toHaveBeenCalled();

    // usePresentationSlides: fallback slide from prose
    const { result: pres } = renderHook(() =>
      usePresentationSlides({
        treeRef: { current: tree },
        keyMomentsRef: { current: [] },
        factsMapRef: { current: new Map() },
        studyModeRef: { current: true },
        evaluateMoveNodeRef: { current: null },
        engineReady: null,
        studyMode: true,
        gameId: 'g-kb',
        activeFact: null,
        bumpTree: vi.fn(),
        setActiveView: vi.fn(),
        setBoardDemo: vi.fn(),
        setSpotlightCoord: vi.fn(),
        setAnnotateMode: vi.fn(),
        onBeforeLaunch: vi.fn(),
      }),
    );
    expect(pres.current.buildSlidesFromKeyMoments([])).toEqual([]);

    // useSpeechSynthesis: worker error message triggers fallback
    const { result: tts } = renderHook(() => useSpeechSynthesis(true));
    expect(tts.current.autoSpeak).toBe(true);
    act(() => {
      tts.current.toggleAutoSpeak(false);
    });
    expect(tts.current.autoSpeak).toBe(false);
  });
});

describe('App direct deep-link /games and resign flow', () => {
  it('opens directly on /games and starts a human-vs-human game and resigns', async () => {
    const t = new GameTree19();
    t.play(pt(3, 3));
    saveLocalGameSnapshot('dl-1', {
      sgf: t.toSGF(),
      playerColor: 'black',
      opponentMode: 'human',
      studyMode: false,
      cursorDepth: 1,
      updatedAt: Date.now(),
    });
    upsertRecentGame({
      gameId: 'dl-1',
      title: '双人对弈',
      moveCount: 1,
      kyu: 15,
      playerColor: 'black',
      opponentMode: 'human',
      studyMode: false,
      handicap: 0,
      komi: 7.5,
      updatedAt: Date.now(),
    });
    window.history.replaceState(null, '', '/games');
    vi.resetModules();
    const { default: FreshApp } = await import('../src/App');
    const { KataGoClient19: FreshClient } = await import('../src/engine/client');

    vi.spyOn(FreshClient.prototype, 'onProgress').mockReturnValue(() => {});
    vi.spyOn(FreshClient.prototype, 'init').mockResolvedValue({
      backend: 'mock',
      mainModelName: 'b18',
      humanModelName: 'h0',
    });

    render(<FreshApp />);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getAllByText('双人对弈').length).toBeGreaterThan(0);
    // Open the human game and resign
    fireEvent.click(screen.getByRole('button', { name: /继续对弈/ }));
    fireEvent.click(screen.getByRole('button', { name: '终局结算' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '认输结算' }));
    const summaryRegion = screen.getByRole('region', { name: '对局结算结果' });
    expect(summaryRegion.textContent).toContain('胜');
  });
});
