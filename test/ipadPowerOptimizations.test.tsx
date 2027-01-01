// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerToClientMessage } from '../shared/protocol';
import type { MoveFactSheet } from '../shared/types';
import { BLACK, type Board19, coordToPt, pt, WHITE } from '../src/core/board19';
import type { DrillSessionState } from '../src/core/drillSession';
import { saveLocalGameSnapshot, upsertRecentGame } from '../src/core/gameRouter';
import { recordMistakeFromFact } from '../src/core/mistakeBook';
import { DIRECTION_HINT_THRESHOLD } from '../src/core/progressiveHint19';
import { GameTree19 } from '../src/core/sgf';
import type { TacticalOverlayModel } from '../src/core/tacticalOverlay19';
import type { FactCacheEntry } from '../src/core/workbenchHelpers';
import { KataGoClient19 } from '../src/engine/client';
import type { FourWayReads19, PositionAnalysis19 } from '../src/core/explain19';
import {
  DRILL_SPECULATIVE_DEEP_DELAY_MS,
  useDrillSession,
} from '../src/hooks/useDrillSession';
import { setUserLocale } from '../src/i18n';

const boardSpy = vi.hoisted(() => ({
  renderCount: 0,
  lastProps: null as Record<string, unknown> | null,
}));

vi.mock('../src/components/Board19Svg', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/components/Board19Svg')>();
  const Inner = (actual.Board19Svg as unknown as { type: React.ComponentType<Record<string, unknown>> }).type;
  const SpyBoard = React.memo((props: Record<string, unknown>) => {
    boardSpy.renderCount += 1;
    boardSpy.lastProps = props;
    return React.createElement(Inner, props);
  });
  return {
    ...actual,
    Board19Svg: SpyBoard,
  };
});

import App from '../src/App';

function makeDeepFact(playedCoord = 'R14', bestCoord = 'Q16'): MoveFactSheet {
  return {
    moveNum: 1,
    beforeNodeId: 'root',
    mover: 'black',
    playerRankLabel: '15级',
    coachTier: 'beginner',
    phase: 'opening',
    playedCoord,
    bestCoord,
    grade: 'blunder',
    gradeLabelZh: '恶手',
    ptLoss: 6.2,
    wrLossPct: 14,
    blackWinrateAfter: 36,
    blackScoreLeadAfter: -6.2,
    tacticalTags: ['slow'],
    tacticalNotesZh: ['右上角方向更急'],
    bestPv: [bestCoord, 'Q14'],
    playedPv: [playedCoord],
    ownershipLedger: {
      totalDeltaPts: 6.2,
      ptLoss: 6.2,
      confidence: 'high',
      isGote: false,
      items: [],
      residualPts: 6.2,
    },
  };
}

function makeDrillState(args: {
  gameId?: string;
  moveNum?: number;
  mistakeNodeId: string;
  parentNodeId: string;
  expectedCoord?: string;
  playedCoord?: string;
  mode?: DrillSessionState['mode'];
}): DrillSessionState {
  const expected = args.expectedCoord ?? 'Q16';
  const played = args.playedCoord ?? 'R14';
  return {
    mode: args.mode ?? 'live_mistake',
    mistakeGameId: args.gameId ?? 'g_pwr',
    mistakeMoveNum: args.moveNum ?? 1,
    mistakeNodeId: args.mistakeNodeId,
    parentNodeId: args.parentNodeId,
    gameTitle: 'Power Test',
    mover: 'black',
    expectedCoord: expected,
    topCoords: [expected],
    playedCoord: played,
    bestPv: [expected],
    playedPv: [played],
    ptLoss: 5.0,
    gradeLabelZh: '失误',
    tacticalTags: [],
    status: 'trying',
    hintLevel: 0,
    wrongAttemptCount: 0,
    triedCoords: [],
    attempts: [],
    feedback: null,
    returnTo: { view: 'play', nodeId: args.mistakeNodeId, moveNum: args.moveNum ?? 1 },
  };
}

function invokeBoardPlayPoint(p: number) {
  const fn = boardSpy.lastProps?.onPlayPoint as ((point: number) => void) | undefined;
  expect(typeof fn).toBe('function');
  fn!(p);
}

function setDocHidden(hidden: boolean) {
  Object.defineProperty(document, 'hidden', { configurable: true, value: hidden });
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: hidden ? 'hidden' : 'visible',
  });
}

describe('iPad power optimizations', () => {
  beforeEach(() => {
    localStorage.clear();
    setUserLocale('zh-CN', { persist: false });
    setDocHidden(false);
    boardSpy.renderCount = 0;
    boardSpy.lastProps = null;
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    setDocHidden(false);
    setUserLocale('zh-CN', { persist: false });
  });

  it('defers speculative 32v deep eval, skips it on fast dismiss/solve/switch, and reuses deep cache immediately', async () => {
    vi.useFakeTimers();

    const tree = new GameTree19();
    const root = tree.root;
    tree.play(coordToPt('R14')!);
    const node1 = tree.current;
    tree.play(coordToPt('D4')!);
    const node2 = tree.current;

    const evalCalls: Array<{ nodeId: string; signal?: AbortSignal }> = [];
    const evaluateMoveNodeRef = {
      current: vi.fn(async (nodeId: string, opts?: { signal?: AbortSignal }) => {
        evalCalls.push({ nodeId, signal: opts?.signal });
        return makeDeepFact('R14', 'Q4');
      }),
    };
    const factsMapRef = { current: new Map<string, FactCacheEntry>() };

    const { result, unmount } = renderHook(() =>
      useDrillSession({
        initialDrillState: makeDrillState({ mistakeNodeId: node1.id, parentNodeId: root.id }),
        mistakes: [],
        setMistakes: vi.fn(),
        treeRef: { current: tree },
        engineRef: { current: null },
        engineReady: { backend: 'webgpu', mainModelName: 'b18', humanModelName: null },
        evaluateMoveNodeRef,
        gameId: 'g_pwr',
        activeView: 'play',
        studyMode: false,
        activeFact: null,
        factsMapRef,
        presentationState: null,
        currentKyuRef: { current: 15 },
        abortAiInFlight: vi.fn(),
        bumpTree: vi.fn(),
        getCurrentGameTitle: () => 'Power Test',
        setActiveView: vi.fn(),
        setActiveFact: vi.fn(),
        setPresentationState: vi.fn(),
        setBoardDemo: vi.fn(),
        setSpotlightCoord: vi.fn(),
        setSelectedPoints: vi.fn(),
        setAnnotateMode: vi.fn(),
        launchPresentationSlides: vi.fn(),
      }),
    );

    // 1. No deep eval before delay elapses
    await act(async () => {
      vi.advanceTimersByTime(DRILL_SPECULATIVE_DEEP_DELAY_MS - 50);
    });
    expect(evalCalls).toHaveLength(0);

    // 2. Quick dismiss ("keep original") cancels scheduled deep eval -> 0 calls even after delay
    act(() => {
      result.current.setDrillState(null);
    });
    await act(async () => {
      vi.advanceTimersByTime(DRILL_SPECULATIVE_DEEP_DELAY_MS + 500);
    });
    expect(evalCalls).toHaveLength(0);

    // 3. Quick 1st-try solve cancels scheduled deep eval -> 0 calls
    act(() => {
      result.current.setDrillState(makeDrillState({ mistakeNodeId: node1.id, parentNodeId: root.id }));
    });
    await act(async () => {
      await result.current.handleDrillPlayPoint(coordToPt('Q16')!);
    });
    expect(result.current.drillState?.status).toBe('solved');
    await act(async () => {
      vi.advanceTimersByTime(DRILL_SPECULATIVE_DEEP_DELAY_MS + 500);
    });
    expect(evalCalls).toHaveLength(0);

    // 4. Switching to another mistake before delay cancels node1 and launches only node2 once
    act(() => {
      result.current.setDrillState(makeDrillState({ mistakeNodeId: node1.id, parentNodeId: root.id }));
    });
    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    act(() => {
      result.current.setDrillState(
        makeDrillState({
          mistakeNodeId: node2.id,
          parentNodeId: node1.id,
          moveNum: 2,
          mode: 'book_drill',
        }),
      );
    });
    await act(async () => {
      vi.advanceTimersByTime(DRILL_SPECULATIVE_DEEP_DELAY_MS + 100);
    });
    expect(evalCalls).toHaveLength(1);
    expect(evalCalls[0]!.nodeId).toBe(node2.id);

    // 5. Re-opening a mistake with cached deep ownershipLedger backfills immediately with 0 calls
    const cachedDeep = makeDeepFact('R14', 'Q4');
    factsMapRef.current.set(node1.id, { fact: cachedDeep, bestPrior: 0.4, isDeep: true });
    act(() => {
      result.current.setDrillState(makeDrillState({ mistakeNodeId: node1.id, parentNodeId: root.id }));
    });
    expect(evalCalls).toHaveLength(1);
    expect(result.current.drillState?.expectedCoord).toBe('Q4');
    expect(result.current.drillState?.factSheet).toBe(cachedDeep);

    unmount();
  });

  it('accelerates deep eval on reveal / 3rd wrong try without duplicating or aborting in-flight work', async () => {
    vi.useFakeTimers();

    const tree = new GameTree19();
    const root = tree.root;
    tree.play(coordToPt('R14')!);
    const node1 = tree.current;

    const signals: AbortSignal[] = [];
    const resolvers: Array<(f: MoveFactSheet) => void> = [];
    const evaluateMoveNodeRef = {
      current: vi.fn(async (_nodeId: string, opts?: { signal?: AbortSignal }) => {
        if (opts?.signal) signals.push(opts.signal);
        return new Promise<MoveFactSheet>((resolve) => {
          resolvers.push(resolve);
        });
      }),
    };

    const treeRef = { current: tree };
    const engineRef = { current: null };
    const factsMapRef = { current: new Map<string, FactCacheEntry>() };
    const currentKyuRef = { current: 15 };
    const engineReady = { backend: 'webgpu', mainModelName: 'b18', humanModelName: null };

    const { result, unmount } = renderHook(() =>
      useDrillSession({
        initialDrillState: makeDrillState({ mistakeNodeId: node1.id, parentNodeId: root.id }),
        mistakes: [],
        setMistakes: vi.fn(),
        treeRef,
        engineRef,
        engineReady,
        evaluateMoveNodeRef,
        gameId: 'g_pwr',
        activeView: 'play',
        studyMode: false,
        activeFact: null,
        factsMapRef,
        presentationState: null,
        currentKyuRef,
        abortAiInFlight: vi.fn(),
        bumpTree: vi.fn(),
        getCurrentGameTitle: () => 'Power Test',
        setActiveView: vi.fn(),
        setActiveFact: vi.fn(),
        setPresentationState: vi.fn(),
        setBoardDemo: vi.fn(),
        setSpotlightCoord: vi.fn(),
        setSelectedPoints: vi.fn(),
        setAnnotateMode: vi.fn(),
        launchPresentationSlides: vi.fn(),
      }),
    );

    // Trigger reveal before delay -> launches deep eval immediately (1 call)
    expect(evaluateMoveNodeRef.current).toHaveBeenCalledTimes(0);
    act(() => {
      result.current.handleDrillReveal();
    });
    expect(evaluateMoveNodeRef.current).toHaveBeenCalledTimes(1);
    expect(signals[0]!.aborted).toBe(false);

    // Advancing past delay must NOT duplicate the request
    await act(async () => {
      vi.advanceTimersByTime(DRILL_SPECULATIVE_DEEP_DELAY_MS + 500);
    });
    expect(evaluateMoveNodeRef.current).toHaveBeenCalledTimes(1);
    expect(signals[0]!.aborted).toBe(false);

    // Switch to a fresh move2 session and verify 3rd wrong try accelerates cleanly
    tree.play(coordToPt('D4')!);
    const node2 = tree.current;
    act(() => {
      result.current.setDrillState(
        makeDrillState({
          mistakeNodeId: node2.id,
          parentNodeId: node1.id,
          moveNum: 2,
          mode: 'book_drill',
          expectedCoord: 'Q16',
          playedCoord: 'D4',
        }),
      );
    });
    expect(evaluateMoveNodeRef.current).toHaveBeenCalledTimes(1);

    const wrongMoves = ['C3', 'C4', 'C5'];
    for (let i = 0; i < DIRECTION_HINT_THRESHOLD; i++) {
      await act(async () => {
        await result.current.handleDrillPlayPoint(coordToPt(wrongMoves[i]!)!);
      });
    }
    expect(evaluateMoveNodeRef.current).toHaveBeenCalledTimes(2);
    expect(signals[1]!.aborted).toBe(false);

    // Reaching 4th wrong try while still in flight must NOT abort or restart
    await act(async () => {
      await result.current.handleDrillPlayPoint(coordToPt('C6')!);
    });
    expect(evaluateMoveNodeRef.current).toHaveBeenCalledTimes(2);
    expect(signals[1]!.aborted).toBe(false);

    await act(async () => {
      resolvers[1]!(makeDeepFact('D4', 'Q4'));
      await Promise.resolve();
    });
    expect(result.current.drillState?.expectedCoord).toBe('Q4');

    unmount();
  });

  it('pauses/cancels speculative deep eval on hidden/pagehide, blocks stale overwrite, resumes once on visible, and ignores completed/dismissed drills', async () => {
    vi.useFakeTimers();

    const tree = new GameTree19();
    const root = tree.root;
    tree.play(coordToPt('R14')!);
    const node1 = tree.current;

    const signals: AbortSignal[] = [];
    const resolvers: Array<(f: MoveFactSheet) => void> = [];
    const evaluateMoveNodeRef = {
      current: vi.fn(async (_nodeId: string, opts?: { signal?: AbortSignal }) => {
        if (opts?.signal) signals.push(opts.signal);
        return new Promise<MoveFactSheet>((resolve) => {
          resolvers.push(resolve);
        });
      }),
    };

    const treeRef = { current: tree };
    const engineRef = { current: null };
    const factsMapRef = { current: new Map<string, FactCacheEntry>() };
    const currentKyuRef = { current: 15 };
    const engineReady = { backend: 'webgpu', mainModelName: 'b18', humanModelName: null };

    const { result, unmount } = renderHook(() =>
      useDrillSession({
        initialDrillState: makeDrillState({ mistakeNodeId: node1.id, parentNodeId: root.id }),
        mistakes: [],
        setMistakes: vi.fn(),
        treeRef,
        engineRef,
        engineReady,
        evaluateMoveNodeRef,
        gameId: 'g_pwr',
        activeView: 'play',
        studyMode: false,
        activeFact: null,
        factsMapRef,
        presentationState: null,
        currentKyuRef,
        abortAiInFlight: vi.fn(),
        bumpTree: vi.fn(),
        getCurrentGameTitle: () => 'Power Test',
        setActiveView: vi.fn(),
        setActiveFact: vi.fn(),
        setPresentationState: vi.fn(),
        setBoardDemo: vi.fn(),
        setSpotlightCoord: vi.fn(),
        setSelectedPoints: vi.fn(),
        setAnnotateMode: vi.fn(),
        launchPresentationSlides: vi.fn(),
      }),
    );

    // 1. Hide before timer fires -> timer cancelled, 0 calls
    act(() => {
      setDocHidden(true);
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await act(async () => {
      vi.advanceTimersByTime(DRILL_SPECULATIVE_DEEP_DELAY_MS + 1000);
    });
    expect(evaluateMoveNodeRef.current).toHaveBeenCalledTimes(0);

    // 2. Return visible -> schedules once -> fires after delay
    act(() => {
      setDocHidden(false);
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('pageshow'));
    });
    await act(async () => {
      vi.advanceTimersByTime(DRILL_SPECULATIVE_DEEP_DELAY_MS + 50);
    });
    expect(evaluateMoveNodeRef.current).toHaveBeenCalledTimes(1);
    expect(signals[0]!.aborted).toBe(false);

    // 3. pagehide aborts in-flight speculative deep eval; stale resolve MUST NOT overwrite state
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(signals[0]!.aborted).toBe(true);
    await act(async () => {
      resolvers[0]!(makeDeepFact('R14', 'D16'));
      await Promise.resolve();
    });
    expect(result.current.drillState?.expectedCoord).toBe('Q16');

    // 4. Return visible + pageshow -> resumes ONCE for still-valid unfinished drill
    act(() => {
      setDocHidden(false);
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('pageshow'));
    });
    await act(async () => {
      vi.advanceTimersByTime(DRILL_SPECULATIVE_DEEP_DELAY_MS + 50);
    });
    expect(evaluateMoveNodeRef.current).toHaveBeenCalledTimes(2);
    expect(signals[1]!.aborted).toBe(false);

    // Resolve cleanly -> marked completed
    await act(async () => {
      resolvers[1]!(makeDeepFact('R14', 'Q4'));
      await Promise.resolve();
    });
    expect(result.current.drillState?.expectedCoord).toBe('Q4');

    // 5. Subsequent hide/show cycle MUST NOT re-run completed deep eval
    act(() => {
      setDocHidden(true);
      document.dispatchEvent(new Event('visibilitychange'));
    });
    act(() => {
      setDocHidden(false);
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await act(async () => {
      vi.advanceTimersByTime(DRILL_SPECULATIVE_DEEP_DELAY_MS + 1000);
    });
    expect(evaluateMoveNodeRef.current).toHaveBeenCalledTimes(2);

    // 6. Dismiss while hidden -> returning visible MUST NOT launch deep eval
    tree.play(coordToPt('D4')!);
    const node2 = tree.current;
    act(() => {
      result.current.setDrillState(
        makeDrillState({
          mistakeNodeId: node2.id,
          parentNodeId: node1.id,
          moveNum: 2,
          mode: 'book_drill',
        }),
      );
    });
    act(() => {
      setDocHidden(true);
      document.dispatchEvent(new Event('visibilitychange'));
      result.current.setDrillState(null);
    });
    act(() => {
      setDocHidden(false);
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await act(async () => {
      vi.advanceTimersByTime(DRILL_SPECULATIVE_DEEP_DELAY_MS + 1000);
    });
    expect(evaluateMoveNodeRef.current).toHaveBeenCalledTimes(2);

    unmount();
  });

  it('causes 0 extra Board19Svg executions across 20 pure-text message_delta chunks while keeping callbacks live', async () => {
    let wsInstance: {
      readyState: number;
      onopen: (() => void) | null;
      onmessage: ((ev: { data: string }) => void) | null;
      onclose: (() => void) | null;
      send: ReturnType<typeof vi.fn>;
      close: ReturnType<typeof vi.fn>;
    } | null = null;

    vi.stubGlobal(
      'WebSocket',
      class {
        static OPEN = 1;
        readyState = 1;
        onopen: (() => void) | null = null;
        onmessage: ((ev: { data: string }) => void) | null = null;
        onclose: (() => void) | null = null;
        send = vi.fn();
        close = vi.fn();
        constructor() {
          wsInstance = this;
        }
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
    HTMLElement.prototype.scrollIntoView = vi.fn();

    vi.spyOn(KataGoClient19.prototype, 'onProgress').mockReturnValue(() => {});
    vi.spyOn(KataGoClient19.prototype, 'init').mockResolvedValue({
      backend: 'mock',
      mainModelName: 'b18',
      humanModelName: 'h0',
    });
    const ownership = new Float32Array(361);
    const dummyAnalysis = {
      toPlay: BLACK,
      visits: 1,
      blackWinrate: 0.52,
      blackScoreLead: 0.5,
      blackOwnership: ownership,
      policy: new Float32Array(362),
      moves: [
        {
          move: pt(15, 3),
          visits: 1,
          winrate: 0.52,
          blackWinrate: 0.52,
          blackScoreLead: 0.5,
          prior: 0.4,
          pv: [pt(15, 3)],
        },
      ],
    };
    vi.spyOn(KataGoClient19.prototype, 'selectBotMove').mockResolvedValue({
      move: pt(15, 3),
      analysis: dummyAnalysis,
    });
    vi.spyOn(KataGoClient19.prototype, 'analyzeFourWay').mockReturnValue({
      id: 'fw_memo',
      promise: Promise.resolve({
        before: dummyAnalysis,
        after: dummyAnalysis,
        threat: null,
        baseline: null,
      }),
    });

    window.history.replaceState(null, '', '/');
    render(<App />);

    // Enter a game from home
    fireEvent.click(await screen.findByRole('button', { name: '开始对弈' }));
    await screen.findByRole('img', { name: '19路围棋棋盘' }).catch(() =>
      screen.findByLabelText('19路围棋棋盘'),
    );

    // Open Sai coach drawer so streaming text is rendered live in the DOM
    fireEvent.click(screen.getByRole('button', { name: /召唤藤原佐为/ }));

    // Open WebSocket and emit session_state using the real protocol payload
    expect(wsInstance).not.toBeNull();
    const activeGameId =
      window.location.pathname.match(/^\/g\/([^/]+)/)?.[1] ??
      new URLSearchParams(window.location.search).get('game') ??
      'local';
    const sessionStateMsg: ServerToClientMessage = {
      type: 'session_state',
      gameId: activeGameId,
      sgf: '(;GM[1]FF[4]SZ[19]KM[7.5]RU[Chinese])',
      playerColor: 'black',
      opponentMode: 'ai',
      messages: [],
      profile: {
        currentKyu: 15,
        wins: 0,
        losses: 0,
        streak: 0,
        bestKyu: null,
        mistakeTagCounts: {},
      },
      llmConfigured: true,
    };
    const msgStart: ServerToClientMessage = {
      type: 'message_start',
      message: {
        id: 'msg_stream_1',
        gameId: activeGameId,
        nodeId: 'root',
        moveNum: 0,
        role: 'assistant',
        content: '',
        status: 'streaming',
        createdAt: Date.now(),
      },
    };
    act(() => {
      wsInstance!.onopen?.();
      wsInstance!.onmessage?.({ data: JSON.stringify(sessionStateMsg) });
      wsInstance!.onmessage?.({ data: JSON.stringify(msgStart) });
    });

    const rendersBeforeStream = boardSpy.renderCount;
    expect(rendersBeforeStream).toBeGreaterThan(0);

    // Emit 20 pure-text message_delta chunks
    for (let i = 1; i <= 20; i++) {
      act(() => {
        wsInstance!.onmessage?.({
          data: JSON.stringify({
            type: 'message_delta',
            messageId: 'msg_stream_1',
            delta: `段${i} `,
          }),
        });
      });
    }

    // All 20 chunks rendered in the drawer, AND Board19Svg had ZERO extra executions
    expect(screen.getByText(/段20/)).toBeTruthy();
    expect(boardSpy.renderCount - rendersBeforeStream).toBe(0);

    // Toggling sound also causes ZERO extra Board19Svg executions
    fireEvent.click(screen.getByRole('button', { name: /关闭落子音效|开启落子音效/ }));
    expect(boardSpy.renderCount - rendersBeforeStream).toBe(0);

    // Verify stabilized onPlayPoint still calls latest handler and updates board
    const onPlayPoint = boardSpy.lastProps?.onPlayPoint as ((p: number) => void) | undefined;
    expect(typeof onPlayPoint).toBe('function');
    await act(async () => {
      onPlayPoint!(coordToPt('Q16')!);
      await Promise.resolve();
    });
    expect(boardSpy.renderCount).toBeGreaterThan(rendersBeforeStream);
    expect(screen.getAllByText(/第\s*[12]\s*手/).length).toBeGreaterThan(0);
  });

  it('refreshes open live_mistake reveal overlay when late 32v deep eval changes best move and loss, and adopts the updated point', async () => {
    vi.stubGlobal('WebSocket', class {
      static OPEN = 1;
      readyState = 1;
      onopen: (() => void) | null = null;
      onmessage: ((ev: { data: string }) => void) | null = null;
      onclose: (() => void) | null = null;
      send = vi.fn();
      close = vi.fn();
    });
    vi.stubGlobal('Worker', class { postMessage() {} terminate() {} });
    vi.stubGlobal('confirm', () => true);
    HTMLElement.prototype.scrollIntoView = vi.fn();

    const makePos = (args: {
      toPlay: typeof BLACK | typeof WHITE;
      visits: number;
      blackScoreLead: number;
      bestCoord: string;
      pvCoords: string[];
      ownershipVal?: number;
    }): PositionAnalysis19 => {
      const ownership = new Float32Array(361);
      if (args.ownershipVal) ownership.fill(args.ownershipVal);
      const bestPt = coordToPt(args.bestCoord)!;
      const wr = Math.max(0.05, Math.min(0.95, 0.5 + args.blackScoreLead * 0.02));
      return {
        toPlay: args.toPlay,
        visits: args.visits,
        blackWinrate: wr,
        blackScoreLead: args.blackScoreLead,
        blackOwnership: ownership,
        policy: new Float32Array(362),
        moves: [
          {
            move: bestPt,
            visits: args.visits,
            winrate: args.toPlay === BLACK ? wr : 1 - wr,
            blackWinrate: wr,
            blackScoreLead: args.blackScoreLead,
            prior: 0.45,
            pv: args.pvCoords.map((c) => coordToPt(c)!),
          },
        ],
      };
    };

    const a19Pt = coordToPt('A19')!;
    const q16Pt = coordToPt('Q16')!;
    const d4Pt = coordToPt('D4')!;
    let resolveDeep: ((reads: FourWayReads19) => void) | null = null;
    let deepCallCount = 0;

    vi.spyOn(KataGoClient19.prototype, 'onProgress').mockReturnValue(() => {});
    vi.spyOn(KataGoClient19.prototype, 'init').mockResolvedValue({
      backend: 'mock',
      mainModelName: 'b18',
      humanModelName: 'h0',
    });
    vi.spyOn(KataGoClient19.prototype, 'selectBotMove').mockResolvedValue({
      move: coordToPt('R4')!,
      analysis: makePos({
        toPlay: WHITE,
        visits: 1,
        blackScoreLead: -1.0,
        bestCoord: 'R4',
        pvCoords: ['R4'],
      }),
    });
    vi.spyOn(KataGoClient19.prototype, 'analyzeFourWay').mockImplementation(
      (_recipe, move, visits) => {
        if ((visits ?? 0) >= 32) {
          deepCallCount += 1;
          return {
            id: `deep_${deepCallCount}`,
            promise: new Promise<FourWayReads19>((resolve) => {
              resolveDeep = resolve;
            }),
          };
        }
        if (move === a19Pt) {
          return {
            id: 'fast_a19',
            promise: Promise.resolve({
              before: makePos({
                toPlay: BLACK,
                visits: 1,
                blackScoreLead: -1.1,
                bestCoord: 'Q16',
                pvCoords: ['Q16', 'D4'],
              }),
              after: makePos({
                toPlay: WHITE,
                visits: 1,
                blackScoreLead: -12.6,
                bestCoord: 'D16',
                pvCoords: ['D16'],
              }),
              threat: null,
              baseline: null,
            }),
          };
        }
        return {
          id: `fast_try_${move}`,
          promise: Promise.resolve({
            before: makePos({
              toPlay: BLACK,
              visits: 1,
              blackScoreLead: -1.1,
              bestCoord: 'Q16',
              pvCoords: ['Q16', 'D4'],
            }),
            after: makePos({
              toPlay: WHITE,
              visits: 1,
              blackScoreLead: -8.0,
              bestCoord: 'D16',
              pvCoords: ['D16'],
            }),
            threat: null,
            baseline: null,
          }),
        };
      },
    );

    window.history.replaceState(null, '', '/');
    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: '开始对弈' }));
    await screen.findByLabelText('19路围棋棋盘');

    // Play A19 (blunder -> triggers live_mistake drill with Q16 / 11.5)
    await act(async () => {
      invokeBoardPlayPoint(a19Pt);
      await Promise.resolve();
    });
    await screen.findAllByRole('button', { name: '保留原手继续' });

    // Try 7 wrong moves B19..H19 to auto-reveal immediately while 32v deep eval is still pending
    for (const c of ['B19', 'C19', 'D19', 'E19', 'F19', 'G19', 'H19']) {
      await act(async () => {
        invokeBoardPlayPoint(coordToPt(c)!);
        await Promise.resolve();
      });
    }

    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: '改下正解 Q16 继续' }).length).toBeGreaterThan(0);
    });
    expect(screen.getAllByText(/11\.5/).length).toBeGreaterThan(0);
    const initialOverlay = boardSpy.lastProps?.tacticalOverlay as
      | { model: TacticalOverlayModel }
      | null;
    expect(initialOverlay?.model.options.find((o) => o.id === 'best')?.anchorCoord).toBe('Q16');
    expect(resolveDeep).not.toBeNull();

    // Resolve late 32v deep eval with a DIFFERENT best move (D4) and updated loss (12.7)
    const ownershipBefore = new Float32Array(361);
    const ownershipAfter = new Float32Array(361);
    ownershipAfter.fill(-0.04);
    await act(async () => {
      resolveDeep!({
        before: makePos({
          toPlay: BLACK,
          visits: 32,
          blackScoreLead: -1.0,
          bestCoord: 'D4',
          pvCoords: ['D4', 'Q4'],
        }),
        after: {
          ...makePos({
            toPlay: WHITE,
            visits: 32,
            blackScoreLead: -13.7,
            bestCoord: 'D16',
            pvCoords: ['D16'],
          }),
          blackOwnership: ownershipAfter,
        },
        bestAfter: {
          ...makePos({
            toPlay: WHITE,
            visits: 32,
            blackScoreLead: -1.0,
            bestCoord: 'Q4',
            pvCoords: ['Q4'],
          }),
          blackOwnership: ownershipBefore,
        },
        threat: null,
        baseline: null,
      });
      await Promise.resolve();
    });

    // Open overlay must refresh in place: new best move D4, new loss 12.7, no stale 11.5
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: '改下正解 D4 继续' }).length).toBeGreaterThan(0);
    });
    expect(screen.getAllByText(/12\.7/).length).toBeGreaterThan(0);
    expect(screen.queryAllByRole('button', { name: '改下正解 Q16 继续' })).toHaveLength(0);
    expect(document.body.textContent ?? '').not.toContain('11.5');
    const updatedOverlay = boardSpy.lastProps?.tacticalOverlay as
      | { model: TacticalOverlayModel }
      | null;
    expect(updatedOverlay?.model.options.find((o) => o.id === 'best')?.anchorCoord).toBe('D4');

    // Clicking adopt button must commit the NEW best move (D4), not old Q16 or A19
    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name: '改下正解 D4 继续' })[0]!);
      await Promise.resolve();
    });
    const adoptedBoard = boardSpy.lastProps?.board as Board19;
    expect(adoptedBoard.color[d4Pt]).toBe(BLACK);
    expect(adoptedBoard.color[q16Pt]).toBe(0);
    expect(adoptedBoard.color[a19Pt]).toBe(0);
  });

  it('does not reopen closed reveal overlay, cross-contaminate next drill, or interrupt demo overlay on late 32v deep eval', async () => {
    vi.stubGlobal('WebSocket', class {
      static OPEN = 1;
      readyState = 1;
      onopen: (() => void) | null = null;
      onmessage: ((ev: { data: string }) => void) | null = null;
      onclose: (() => void) | null = null;
      send = vi.fn();
      close = vi.fn();
    });
    vi.stubGlobal('Worker', class { postMessage() {} terminate() {} });
    vi.stubGlobal('confirm', () => true);
    HTMLElement.prototype.scrollIntoView = vi.fn();

    const makePos = (args: {
      toPlay: typeof BLACK | typeof WHITE;
      visits: number;
      blackScoreLead: number;
      bestCoord: string;
      pvCoords: string[];
    }): PositionAnalysis19 => {
      const bestPt = coordToPt(args.bestCoord)!;
      const wr = Math.max(0.05, Math.min(0.95, 0.5 + args.blackScoreLead * 0.02));
      return {
        toPlay: args.toPlay,
        visits: args.visits,
        blackWinrate: wr,
        blackScoreLead: args.blackScoreLead,
        blackOwnership: new Float32Array(361),
        policy: new Float32Array(362),
        moves: [
          {
            move: bestPt,
            visits: args.visits,
            winrate: args.toPlay === BLACK ? wr : 1 - wr,
            blackWinrate: wr,
            blackScoreLead: args.blackScoreLead,
            prior: 0.45,
            pv: args.pvCoords.map((c) => coordToPt(c)!),
          },
        ],
      };
    };

    const gId = 'g_reveal_guard';
    const sgf = '(;GM[1]FF[4]SZ[19]KM[7.5]RU[Chinese];B[aa];W[jj];B[jk];W[kj];B[kk];W[lj];B[sa])';
    saveLocalGameSnapshot(gId, {
      sgf,
      playerColor: 'black',
      opponentMode: 'ai',
      studyMode: true,
      cursorDepth: 0,
      updatedAt: Date.now(),
    });
    upsertRecentGame({
      gameId: gId,
      title: 'Reveal Guard Game',
      moveCount: 7,
      kyu: 15,
      playerColor: 'black',
      opponentMode: 'ai',
      studyMode: true,
      updatedAt: Date.now(),
    });
    recordMistakeFromFact({
      gameId: gId,
      gameTitle: 'Reveal Guard Game',
      fact: {
        ...makeDeepFact('A19', 'Q16'),
        moveNum: 1,
        ptLoss: 11.5,
        ownershipLedger: undefined,
      },
      nowMs: Date.now(),
    });
    recordMistakeFromFact({
      gameId: gId,
      gameTitle: 'Reveal Guard Game',
      fact: {
        ...makeDeepFact('T19', 'R16'),
        moveNum: 7,
        ptLoss: 9.0,
        ownershipLedger: undefined,
      },
      nowMs: Date.now() + 1000,
    });

    const deepResolvers: Array<(reads: FourWayReads19) => void> = [];
    vi.spyOn(KataGoClient19.prototype, 'onProgress').mockReturnValue(() => {});
    vi.spyOn(KataGoClient19.prototype, 'init').mockResolvedValue({
      backend: 'mock',
      mainModelName: 'b18',
      humanModelName: 'h0',
    });
    vi.spyOn(KataGoClient19.prototype, 'analyzeFourWay').mockImplementation(
      (_recipe, _move, visits) => {
        if ((visits ?? 0) >= 32) {
          return {
            id: `deep_guard_${deepResolvers.length + 1}`,
            promise: new Promise<FourWayReads19>((resolve) => {
              deepResolvers.push(resolve);
            }),
          };
        }
        return {
          id: 'fast_guard_try',
          promise: Promise.resolve({
            before: makePos({
              toPlay: BLACK,
              visits: 1,
              blackScoreLead: -1.1,
              bestCoord: 'Q16',
              pvCoords: ['Q16', 'D4'],
            }),
            after: makePos({
              toPlay: WHITE,
              visits: 1,
              blackScoreLead: -8.0,
              bestCoord: 'D16',
              pvCoords: ['D16'],
            }),
            threat: null,
            baseline: null,
          }),
        };
      },
    );

    const lateDeepReads: FourWayReads19 = {
      before: makePos({
        toPlay: BLACK,
        visits: 32,
        blackScoreLead: -1.0,
        bestCoord: 'D4',
        pvCoords: ['D4', 'Q4'],
      }),
      after: makePos({
        toPlay: WHITE,
        visits: 32,
        blackScoreLead: -13.7,
        bestCoord: 'D16',
        pvCoords: ['D16'],
      }),
      bestAfter: makePos({
        toPlay: WHITE,
        visits: 32,
        blackScoreLead: -1.0,
        bestCoord: 'Q4',
        pvCoords: ['Q4'],
      }),
      threat: null,
      baseline: null,
    };

    window.history.replaceState(null, '', '/');
    render(<App />);

    // Navigate to drills book and open move 1 drill (highest ptLoss = 11.5)
    fireEvent.click(await screen.findByRole('button', { name: /错题/ }));
    const nextDrillBtn = await screen.findByRole('button', { name: /立即闯关下一题/ });
    fireEvent.click(nextDrillBtn);
    await screen.findByLabelText('19路围棋棋盘');

    // Reveal move 1 via 7 wrong tries
    for (const c of ['B19', 'C19', 'D19', 'E19', 'F19', 'G19', 'H19']) {
      await act(async () => {
        invokeBoardPlayPoint(coordToPt(c)!);
        await Promise.resolve();
      });
    }
    await waitFor(() => {
      expect(boardSpy.lastProps?.tacticalOverlay).toBeTruthy();
      expect(deepResolvers.length).toBeGreaterThanOrEqual(1);
    });
    expect(screen.getAllByText(/11\.5/).length).toBeGreaterThan(0);

    // 1. Close overlay BEFORE late 32v deep eval resolves -> MUST NOT reopen
    fireEvent.click(screen.getAllByRole('button', { name: '关闭战术透视' })[0]!);
    await waitFor(() => {
      expect(boardSpy.lastProps?.tacticalOverlay).toBeNull();
    });

    await act(async () => {
      deepResolvers[0]!(lateDeepReads);
      await Promise.resolve();
    });

    expect(boardSpy.lastProps?.tacticalOverlay).toBeNull();
    // MistakeRetryCard stays updated with the new best coord D4
    expect(screen.getAllByText(/D4/).length).toBeGreaterThan(0);

    // Reopening manually shows fresh D4 & 12.7
    fireEvent.click(screen.getAllByRole('button', { name: '正解 1–5' })[0]!);
    await waitFor(() => {
      const ov = boardSpy.lastProps?.tacticalOverlay as { model: TacticalOverlayModel } | null;
      expect(ov?.model.options.find((o) => o.id === 'best')?.anchorCoord).toBe('D4');
    });
    expect(screen.getAllByText(/12\.7/).length).toBeGreaterThan(0);

    // 2. Switching to next drill (move 7, T19 / R16) must NOT be polluted by move 1 state
    fireEvent.click(screen.getAllByRole('button', { name: '下一关' })[0]!);
    await waitFor(() => {
      expect(screen.getAllByText(/第\s*7\s*手/).length).toBeGreaterThan(0);
    });
    expect(boardSpy.lastProps?.tacticalOverlay).toBeNull();
    expect(screen.queryAllByRole('button', { name: '改下正解 D4 继续' })).toHaveLength(0);
  });
});
