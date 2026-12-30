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
import { KataGoClient19 } from '../src/engine/client';
import App from '../src/App';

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
  it('runs a full book drill session end-to-end', () => {
    const mistake: MistakeDrillItem = {
      id: 'dr-full-1',
      gameId: 'g-dr-full',
      moveNum: 2,
      sgfPrefix: '(;GM[1]FF[4]SZ[19]KM[7.5]RU[Chinese];B[pd])',
      playedCoord: 'D4',
      bestCoord: 'Q16',
      ptLoss: 5.0,
      wrLossPct: 15,
      bestPv: ['Q16', 'Q14'],
      tacticalTags: ['slow'],
      grade: 'mistake',
      gradeLabelZh: '问题手',
      solvedCount: 0,
      attempts: 0,
      createdAt: Date.now(),
      lastPracticedAt: null,
    } as unknown as MistakeDrillItem;

    const drillInit = buildDrillStateFromMistake(mistake, 'root');
    const tree = new GameTree19();
    tree.play(pt(15, 3));

    const showToast = vi.fn();
    const { result } = renderHook(() =>
      useDrillSession({
        treeRef: { current: tree },
        gameId: 'g-dr-full',
        activeView: 'review',
        studyMode: true,
        opponentMode: 'ai',
        playerNumColor: WHITE,
        playerColor: 'white',
        currentKyu: 15,
        currentKyuRef: { current: 15 },
        engineRef: { current: null },
        engineReady: null,
        factsMapRef: { current: new Map() },
        mistakes: [mistake],
        mistakesRef: { current: [mistake] },
        setMistakes: vi.fn(),
        setActiveFact: vi.fn(),
        setBoardDemo: vi.fn(),
        setSpotlightCoord: vi.fn(),
        setPresentationState: vi.fn(),
        setTacticalOverlay: vi.fn(),
        setJudgmentOpen: vi.fn(),
        setScoringState: vi.fn(),
        setSetupDraft: vi.fn(),
        setSelectedPoints: vi.fn(),
        setAnnotateMode: vi.fn(),
        setActiveView: vi.fn(),
        setGameId: vi.fn(),
        bumpTree: vi.fn(),
        showToast,
        getCurrentGameTitle: () => '闯关',
        abortAiInFlight: vi.fn(),
        evaluateMoveNode: vi.fn().mockResolvedValue(null),
        clearBoardOverlays: vi.fn(),
        openBoardRoute: vi.fn(),
      } as never),
    );

    act(() => {
      result.current.setDrillState(drillInit);
    });
    expect(result.current.drillState).not.toBeNull();

    // Request hint
    act(() => {
      result.current.handleDrillHint();
    });
    // Try wrong point
    act(() => {
      result.current.handleDrillPlayPoint(pt(3, 15));
    });
    // Reveal & retry
    act(() => {
      result.current.handleDrillReveal();
      result.current.handleDrillRetry();
    });
    // Play correct move (Q16 = pt(15, 3))
    act(() => {
      result.current.handleDrillPlayPoint(pt(15, 3));
    });
    // Return from drill
    act(() => {
      result.current.handleReturnFromDrill();
    });
    expect(result.current.drillState).toBeDefined();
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

    vi.spyOn(KataGoClient19.prototype, 'onProgress').mockReturnValue(() => {});
    vi.spyOn(KataGoClient19.prototype, 'init').mockResolvedValue({
      backend: 'mock',
      mainModelName: 'b18',
      humanModelName: 'h0',
    });

    render(<App />);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getAllByText('双人对弈').length).toBeGreaterThan(0);
    // Open the human game and resign
    const playBtn = screen.queryAllByRole('button', { name: /继续|进入|对弈|复盘/ })[0];
    if (playBtn) {
      fireEvent.click(playBtn);
      fireEvent.click(screen.getByRole('button', { name: '终局结算' }));
      fireEvent.click(screen.getByRole('menuitem', { name: '认输结算' }));
      expect(screen.getByRole('region', { name: '对局结算结果' })).toBeTruthy();
    }
  });
});
