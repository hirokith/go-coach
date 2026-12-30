// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BoardDemoInstruction, KeyMomentItem, MoveFactSheet } from '../shared/types';
import { BLACK, pt, WHITE } from '../src/core/board19';
import { saveLocalGameSnapshot, upsertRecentGame } from '../src/core/gameRouter';
import { GameTree19 } from '../src/core/sgf';
import type { KataGoClient19 } from '../src/engine/client';
import { useCoachActions } from '../src/hooks/useCoachActions';
import { useGamePlayActions } from '../src/hooks/useGamePlayActions';
import { usePresentationSlides } from '../src/hooks/usePresentationSlides';
import { useSpeechSynthesis } from '../src/hooks/useSpeechSynthesis';
import { useWorkbenchNavigation } from '../src/hooks/useWorkbenchNavigation';

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, '', '/');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function makeMockAnalysis(toPlay: 1 | 2 = BLACK, move = pt(15, 3)) {
  return {
    toPlay,
    visits: 24,
    blackWinrate: 0.54,
    blackScoreLead: 2.1,
    blackOwnership: new Float32Array(361).fill(0.1),
    policy: new Float32Array(362),
    moves: [
      {
        move,
        visits: 16,
        winrate: toPlay === BLACK ? 0.54 : 0.46,
        blackWinrate: 0.54,
        blackScoreLead: 2.1,
        prior: 0.35,
        pv: [move, pt(3, 15)],
      },
    ],
  };
}

function makeFact(overrides: Partial<MoveFactSheet> = {}): MoveFactSheet {
  return {
    moveNum: 1,
    mover: 'black',
    phase: 'opening',
    playedCoord: 'D16',
    bestCoord: 'Q16',
    grade: 'mistake',
    gradeLabelZh: '问题手',
    ptLoss: 3.8,
    wrLossPct: 11,
    blackWinrateBefore: 0.52,
    blackWinrateAfter: 0.41,
    scoreLeadBefore: 1.0,
    scoreLeadAfter: -2.8,
    playedPv: ['D16', 'D14'],
    bestPv: ['Q16', 'Q14'],
    tacticalTags: ['slow'],
    tacticalNotesZh: ['方向偏缓'],
    ...overrides,
  } as MoveFactSheet;
}

describe('useSpeechSynthesis', () => {
  it('supports system speech fallback, autoSpeak toggle, voice persistence, and stop', () => {
    const speak = vi.fn();
    const cancel = vi.fn();
    vi.stubGlobal('speechSynthesis', {
      speak,
      cancel,
      getVoices: () => [{ lang: 'zh-CN', name: 'Tingting' }],
    });
    vi.stubGlobal(
      'SpeechSynthesisUtterance',
      class {
        text: string;
        lang = '';
        rate = 1;
        voice: unknown = null;
        onstart: (() => void) | null = null;
        onend: (() => void) | null = null;
        onerror: (() => void) | null = null;
        constructor(t: string) {
          this.text = t;
        }
      },
    );

    const { result } = renderHook(() => useSpeechSynthesis(false));
    expect(result.current.supported).toBe(true);

    act(() => {
      result.current.setVoiceId('system');
      result.current.toggleAutoSpeak(true);
    });
    expect(result.current.voiceId).toBe('system');
    expect(result.current.autoSpeak).toBe(true);

    act(() => {
      result.current.speakText('黑棋 D16 占据星位。', 'msg-1');
    });
    expect(speak).toHaveBeenCalledTimes(1);

    act(() => {
      result.current.stopSpeaking();
    });
    expect(cancel).toHaveBeenCalled();
    expect(result.current.speakingId).toBeNull();
  });

  it('streams PCM via Kokoro worker and falls back on worker error', () => {
    const workers: FakeTtsWorker[] = [];
    class FakeTtsWorker {
      onmessage: ((ev: MessageEvent) => void) | null = null;
      onerror: (() => void) | null = null;
      posted: Array<Record<string, unknown>> = [];
      constructor() {
        workers.push(this);
      }
      postMessage(msg: Record<string, unknown>) {
        this.posted.push(msg);
      }
      terminate() {}
    }
    vi.stubGlobal('Worker', FakeTtsWorker);

    const startMock = vi.fn();
    vi.stubGlobal(
      'AudioContext',
      class {
        state = 'running';
        currentTime = 0;
        destination = {};
        resume = vi.fn().mockResolvedValue(undefined);
        close = vi.fn().mockResolvedValue(undefined);
        createBuffer = (_ch: number, len: number, sr: number) => ({
          duration: len / sr,
          getChannelData: () => new Float32Array(len),
        });
        createBufferSource = () => ({
          buffer: null,
          onended: null,
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: startMock,
          stop: vi.fn(),
        });
      },
    );
    const speak = vi.fn();
    vi.stubGlobal('speechSynthesis', {
      speak,
      cancel: vi.fn(),
      getVoices: () => [],
    });
    vi.stubGlobal(
      'SpeechSynthesisUtterance',
      class {
        onstart: (() => void) | null = null;
        onend: (() => void) | null = null;
        onerror: (() => void) | null = null;
        constructor(public text: string) {}
      },
    );

    const { result, unmount } = renderHook(() => useSpeechSynthesis(false));
    act(() => {
      result.current.setVoiceId('zf_001');
      result.current.speakText('这一手厚实有力。', 'msg-k');
    });
    expect(workers).toHaveLength(1);
    const reqId = Number(workers[0]!.posted[0]!.requestId);

    act(() => {
      workers[0]!.onmessage?.({
        data: { type: 'progress', label: '加载中…' },
      } as MessageEvent);
      workers[0]!.onmessage?.({
        data: { type: 'ready', device: 'wasm' },
      } as MessageEvent);
      workers[0]!.onmessage?.({
        data: {
          type: 'chunk',
          requestId: reqId,
          pcm: new Float32Array(2400),
          sampleRate: 24000,
        },
      } as MessageEvent);
      workers[0]!.onmessage?.({
        data: { type: 'done', requestId: reqId },
      } as MessageEvent);
    });
    expect(result.current.ttsDevice).toBe('wasm');

    // Trigger worker error fallback on next call
    act(() => {
      result.current.speakText('回退测试', 'msg-fb');
    });
    act(() => {
      workers[0]!.onerror?.();
    });
    expect(speak).toHaveBeenCalledTimes(1);

    unmount();
  });
});

describe('usePresentationSlides', () => {
  it('launches slides from demo/moments, switches slide/branch/step', () => {
    const tree = new GameTree19();
    tree.play(pt(3, 3));
    const node = tree.current;
    const fact = makeFact({ beforeNodeId: tree.root.id });
    const km: KeyMomentItem = {
      nodeId: node.id,
      moveNum: 1,
      playedCoord: 'D16',
      bestCoord: 'Q16',
      ptLoss: 3.8,
      isTurningPoint: true,
      factSheet: fact,
    };

    const setBoardDemo = vi.fn();
    const { result } = renderHook(() =>
      usePresentationSlides({
        treeRef: { current: tree },
        keyMomentsRef: { current: [km] },
        factsMapRef: {
          current: new Map([
            [node.id, { fact, analysis: makeMockAnalysis(), bestPrior: 0.35, isDeep: false }],
          ]),
        },
        studyModeRef: { current: true },
        evaluateMoveNodeRef: { current: null },
        engineReady: null,
        studyMode: true,
        gameId: 'g-pres',
        activeFact: fact,
        bumpTree: vi.fn(),
        setActiveView: vi.fn(),
        setBoardDemo,
        setSpotlightCoord: vi.fn(),
        setAnnotateMode: vi.fn(),
        onBeforeLaunch: vi.fn(),
      }),
    );

    act(() => {
      result.current.openDemoAsPresentation(
        {
          fromNodeId: tree.root.id,
          moves: ['Q16', 'Q14'],
          highlights: [{ coord: 'Q16', tone: 'good', label: '推荐' }],
        } satisfies BoardDemoInstruction,
        1,
      );
    });
    expect(result.current.presentationState?.slides).toHaveLength(1);

    act(() => {
      result.current.selectStep(2);
      result.current.toggleBranch();
    });
    expect(result.current.activePresentationBranch).not.toBeNull();

    act(() => {
      result.current.handleOpenMomentSlide(0);
      result.current.selectSlide(0);
    });
    expect(result.current.activeSlideMoveNum).toBe(1);

    act(() => {
      result.current.handleOpenLatestFactPresentation();
    });
    expect(result.current.presentationState).not.toBeNull();
  });
});

describe('useWorkbenchNavigation', () => {
  it('switches standalone pages, opens board routes, handles popstate and Escape', () => {
    const tree = new GameTree19();
    tree.play(pt(3, 3));
    saveLocalGameSnapshot('g-nav-2', {
      sgf: tree.toSGF(),
      playerColor: 'black',
      opponentMode: 'ai',
      studyMode: false,
      cursorDepth: 1,
      updatedAt: Date.now(),
    });
    upsertRecentGame({
      gameId: 'g-nav-2',
      title: '第二局',
      moveCount: 1,
      kyu: 15,
      playerColor: 'black',
      opponentMode: 'ai',
      studyMode: false,
      handicap: 0,
      komi: 7.5,
      updatedAt: Date.now(),
    });

    const setActiveView = vi.fn();
    const setGameId = vi.fn();
    const setScoringState = vi.fn();
    const setJudgmentOpen = vi.fn();
    const setSetupDraft = vi.fn();

    const { result } = renderHook(() =>
      useWorkbenchNavigation({
        treeRef: { current: tree },
        gameId: 'g-nav-1',
        activeView: 'play',
        isWorkbenchView: true,
        boardVersion: 1,
        playerColor: 'black',
        opponentMode: 'ai',
        setOpponentMode: vi.fn(),
        setupDraft: null,
        setSetupDraft,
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
        setScoringState,
        judgmentOpen: true,
        setJudgmentOpen,
        resetJudgmentForGameSwitch: vi.fn(),
        abortAiInFlight: vi.fn(),
        clearBoardOverlays: vi.fn(),
        bumpTree: vi.fn(),
        getCurrentGameTitle: () => '测试局',
        handleStartNewGame: vi.fn(),
        setActiveView,
        setGameId,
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
      result.current.openStandalonePage('drills');
    });
    expect(setActiveView).toHaveBeenCalledWith('drills');
    expect(window.location.pathname).toBe('/drills');

    act(() => {
      result.current.openBoardRoute({ view: 'review', targetGameId: 'g-nav-2', moveNum: 1 });
    });
    expect(setGameId).toHaveBeenCalledWith('g-nav-2');
    expect(setActiveView).toHaveBeenCalledWith('review');

    // Escape closes judgment overlay
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(setJudgmentOpen).toHaveBeenCalledWith(false);
  });
});

describe('useGamePlayActions', () => {
  it('plays human-vs-human, undoes, steps, passes, enters/commits setup, imports SGF, changes kyu, deletes game', () => {
    const tree = new GameTree19();
    const bumpTree = vi.fn();
    const showToast = vi.fn();
    const setScoringState = vi.fn();
    const setSetupDraft = vi.fn();
    const setActiveView = vi.fn();
    const setGameId = vi.fn();
    const finalizeGameSettlement = vi.fn();
    const opponentModeRef = { current: 'human' as 'ai' | 'human' };
    const setupDraftRef = { current: null as ReturnType<typeof Object> | null };
    const currentKyuRef = { current: 15 };

    const { result } = renderHook(() =>
      useGamePlayActions({
        treeRef: { current: tree },
        engineRef: { current: null },
        engineReady: null,
        activeView: 'play',
        activeViewRef: { current: 'play' },
        studyMode: false,
        gameId: 'g-play-1',
        boardVersion: 0,
        playerColor: 'black',
        playerNumColor: BLACK,
        opponentMode: 'human',
        opponentModeRef,
        setOpponentMode: (v) => {
          opponentModeRef.current = typeof v === 'function' ? v(opponentModeRef.current) : v;
        },
        setupDraft: setupDraftRef.current as null,
        setSetupDraft: (v) => {
          setupDraftRef.current = typeof v === 'function' ? v(setupDraftRef.current as null) : v;
          setSetupDraft(v);
        },
        currentKyu: 15,
        currentKyuRef,
        aiThinking: false,
        setAiThinking: vi.fn(),
        aiInFlightNodeIdRef: { current: null },
        aiEpochRef: { current: 0 },
        gameEpochRef: { current: 1 },
        beginGameSwitch: () => 2,
        beginAnalyzing: () => () => {},
        abortAiInFlight: vi.fn(),
        factsMapRef: { current: new Map() },
        settledGamesRef: { current: new Set() },
        lastSavedSgfRef: { current: new Map() },
        pendingInitialSyncGameRef: { current: null },
        pendingRouteJumpRef: { current: null },
        scoringState: null,
        scoringStateRef: { current: null },
        setScoringState,
        finalizeGameSettlement,
        resetJudgmentForGameSwitch: vi.fn(),
        drillState: null,
        setDrillState: vi.fn(),
        handleDrillPlayPoint: vi.fn(),
        evaluateMoveNode: vi.fn().mockResolvedValue(null),
        clearBoardOverlays: vi.fn(),
        bumpTree,
        syncGame: vi.fn(),
        showToast,
        setActiveView,
        setGameId,
        setPlayerColor: vi.fn(),
        setActiveFact: vi.fn(),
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
    );

    // Human-vs-human moves
    act(() => {
      result.current.handlePlayPoint(pt(3, 3));
      result.current.handlePlayPoint(pt(15, 15));
    });
    expect(tree.current.depth).toBe(2);

    // Occupied point triggers toast
    act(() => {
      result.current.handlePlayPoint(pt(3, 3));
    });
    expect(showToast).toHaveBeenCalled();

    // Undo & step & jump
    act(() => {
      result.current.handleUndo();
    });
    expect(tree.current.depth).toBe(1);
    act(() => {
      result.current.handleStepBy(-1);
    });
    expect(tree.current.depth).toBe(0);
    act(() => {
      result.current.handleJumpMoveNumber(1);
    });
    expect(tree.current.depth).toBe(1);

    // Pass in human mode advances tree or opens scoring
    act(() => {
      result.current.handlePass();
      result.current.handlePass();
    });
    expect(bumpTree).toHaveBeenCalled();

    // Change current kyu
    act(() => {
      result.current.handleChangeCurrentKyu(10);
    });
    expect(currentKyuRef.current).toBe(10);

    // Import SGF
    act(() => {
      result.current.handleImportSgfText('(;GM[1]FF[4]SZ[19]KM[7.5]RU[Chinese];B[pd];W[dd])');
    });
    expect(setGameId).toHaveBeenCalled();
    expect(setActiveView).toHaveBeenCalledWith('review');

    // Start new game
    act(() => {
      result.current.handleStartNewGame({
        opponentMode: 'ai',
        kyu: 12,
        playerColor: 'black',
        handicap: 2,
      });
    });
    expect(setActiveView).toHaveBeenCalledWith('play');

    // Setup mode lifecycle
    act(() => {
      result.current.handleEnterSetupMode();
      result.current.handleChangeSetupTool('black');
      result.current.handleChangeSetupToPlay('white');
      result.current.handleClearSetupStones();
      result.current.handleCancelSetupMode();
    });
    expect(setSetupDraft).toHaveBeenCalled();

    // Delete game (D9)
    vi.stubGlobal('confirm', () => true);
    act(() => {
      result.current.handleDeleteSavedGame('g-play-1');
    });
    expect(showToast).toHaveBeenCalledWith(expect.stringContaining('已删除'));
  });
});

describe('useCoachActions', () => {
  it('evaluates node, runs analyzeVariation tool, asks move why, requests summary, and sends offline question', async () => {
    const tree = new GameTree19();
    tree.play(pt(3, 3));
    tree.play(pt(15, 15));
    const playerNodeId = tree.mainLine(tree.root)[1]!.id;

    const engine = {
      analyzePosition: vi.fn(() => ({
        id: 'ev1',
        promise: Promise.resolve(makeMockAnalysis(WHITE, pt(15, 3))),
      })),
      analyzeFourWay: vi.fn(() => ({
        id: 'fw1',
        promise: Promise.resolve({
          before: makeMockAnalysis(BLACK, pt(15, 3)),
          after: makeMockAnalysis(WHITE, pt(3, 15)),
          threat: null,
          baseline: null,
        }),
      })),
      scanGameCrux: vi.fn(() => ({
        id: 'sc1',
        promise: Promise.resolve({
          candidates: [{ nodeId: playerNodeId, moveNum: 1, swingPts: 4.5, playedMove: pt(3, 3), bestMove: pt(15, 3) }],
          curve: [{ moveNum: 1, blackWinrate: 0.52, blackScoreLead: 0.5 }],
        }),
      })),
    } as unknown as KataGoClient19;

    const askCoach = vi.fn().mockReturnValue(false); // offline fallback path
    const setMessages = vi.fn();
    const setActiveFact = vi.fn();
    const setKeyMoments = vi.fn();
    const setWinrateCurve = vi.fn();
    const launchPresentationSlides = vi.fn();

    const { result } = renderHook(() =>
      useCoachActions({
        treeRef: { current: tree },
        engineRef: { current: engine },
        engineReady: { backend: 'mock', mainModelName: 'm', humanModelName: 'h' },
        engineError: null,
        gameId: 'g-coach-1',
        studyMode: false,
        opponentMode: 'ai',
        opponentModeRef: { current: 'ai' },
        playerNumColor: BLACK,
        activeFact: null,
        selectedPoints: [],
        factsMapRef: { current: new Map() },
        keyMomentsRef: { current: [] },
        drillStateRef: { current: null },
        currentKyuRef: { current: 15 },
        studyModeRef: { current: false },
        playerColorRef: { current: 'black' },
        getCurrentGameTitle: () => '测试局',
        askCoach,
        setMessages,
        setActiveFact,
        setKeyMoments,
        setWinrateCurve,
        setMistakes: vi.fn(),
        setReviewTask: vi.fn(),
        gameEpochRef: { current: 1 },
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

    let fact: MoveFactSheet | null = null;
    await act(async () => {
      fact = await result.current.evaluateMoveNode(playerNodeId, { fast: true });
    });
    expect(fact).not.toBeNull();
    expect(setActiveFact).toHaveBeenCalled();

    // Analyze variation tool
    let toolOut: unknown;
    await act(async () => {
      toolOut = await result.current.handleAnalyzeVariationTool({
        fromNodeId: tree.root.id,
        moves: ['Q16', 'D4'],
      });
    });
    expect(toolOut).toMatchObject({ testedMoves: ['Q16', 'D4'] });

    // Send offline question
    await act(async () => {
      await result.current.handleSendQuestion('这手好不好？');
    });
    expect(askCoach).toHaveBeenCalled();
    expect(setMessages).toHaveBeenCalled();

    // Ask move why
    await act(async () => {
      await result.current.handleAskMoveWhy();
    });
    expect(askCoach).toHaveBeenCalledTimes(2);

    // Game summary scan (needs >= 4 moves to pass min-length guard)
    tree.play(pt(3, 15));
    tree.play(pt(15, 3));
    tree.play(pt(5, 3));
    tree.play(pt(3, 5));
    await act(async () => {
      await result.current.handleRequestGameSummary();
    });
    expect(engine.scanGameCrux).toHaveBeenCalledTimes(1);
    expect(setWinrateCurve).toHaveBeenCalled();
    expect(setKeyMoments).toHaveBeenCalled();
  });
});
