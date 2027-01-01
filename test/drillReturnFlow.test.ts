// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react';
import { type Dispatch, type SetStateAction, useCallback, useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BoardDemoInstruction, MoveFactSheet, PlayerColor } from '../shared/types';
import { coordToPt } from '../src/core/board19';
import type { DrillSessionState } from '../src/core/drillSession';
import {
  type AppRouteView,
  loadLocalGameSnapshot,
  type RecentGameEntry,
} from '../src/core/gameRouter';
import type { MistakeDrillItem } from '../src/core/mistakeBook';
import { buildSlideFromFactSheet19 } from '../src/core/presentation19';
import { GameTree19 } from '../src/core/sgf';
import type { ActiveScoringState, FactCacheEntry } from '../src/core/workbenchHelpers';
import { useDrillSession } from '../src/hooks/useDrillSession';
import { usePresentationSlides } from '../src/hooks/usePresentationSlides';
import { useWorkbenchNavigation } from '../src/hooks/useWorkbenchNavigation';

const noop = () => {};
const getGameTitle = () => '人机对弈 (15级)';

function createSampleFact(beforeNodeId: string): MoveFactSheet {
  return {
    moveNum: 3,
    beforeNodeId,
    mover: 'black',
    playerRankLabel: '15级',
    coachTier: 'beginner',
    phase: 'opening',
    playedCoord: 'D4',
    bestCoord: 'R4',
    grade: 'mistake',
    gradeLabelZh: '恶手',
    ptLoss: 5.5,
    wrLossPct: 10,
    blackWinrateAfter: 0.4,
    blackScoreLeadAfter: -5.5,
    playedPv: ['R14'],
    bestPv: ['R4', 'D16'],
    tacticalTags: ['direction'],
    tacticalNotesZh: ['方向偏窄'],
  };
}

function setupReturnFlowScenario() {
  const tree = new GameTree19({ komi: 7.5 });
  tree.play(coordToPt('D4')!); // n_1 (black)
  tree.play(coordToPt('Q16')!); // n_2 (white)
  const move3 = tree.play(coordToPt('D16')!)!; // n_3 (black, reviewed move)
  const move4 = tree.play(coordToPt('Q4')!)!; // n_4 (white, AI reply)
  const move2 = move3.parent!;

  const fact = { ...createSampleFact(move2.id), playedCoord: 'D16' };
  const localSlide = buildSlideFromFactSheet19({
    id: move3.id,
    baseBoard: move2.board,
    fact,
  });
  expect(localSlide).not.toBeNull();

  const factsMap = new Map<string, FactCacheEntry>([
    [move3.id, { fact, bestPrior: 0.2, isDeep: true }],
  ]);
  const keyMomentsRef = { current: [] };
  const factsMapRef = { current: factsMap };
  const treeRef = { current: tree };
  const currentKyuRef = { current: 15 };
  const studyModeRef = { current: false };
  const evaluateMoveNodeRef = { current: null };
  const mistakesRef = { current: [] as MistakeDrillItem[] };
  const settledGamesRef = { current: new Set<string>() };
  const lastSavedSgfRef = { current: new Map<string, string>() };
  const pendingInitialSyncGameRef = { current: null as string | null };
  const pendingRouteJumpRef = {
    current: null as { gameId: string; moveNum: number | null; drill: boolean } | null,
  };

  const renderComposed = () =>
    renderHook(() => {
      const [activeView, setActiveView] = useState<AppRouteView>('play');
      const [gameId, setGameId] = useState('g_test');
      const [playerColor, setPlayerColor] = useState<PlayerColor>('black');
      const [boardVersion, setBoardVersion] = useState(0);
      const [activeFact, setActiveFact] = useState<MoveFactSheet | null>(fact);
      const [scoringState, setScoringState] = useState<ActiveScoringState | null>(null);
      const [judgmentOpen, setJudgmentOpen] = useState(false);
      const [recentGames, setRecentGames] = useState<RecentGameEntry[]>([]);

      const bumpTree = useCallback(() => setBoardVersion((v) => v + 1), []);
      studyModeRef.current = activeView === 'review';

      const setDrillStateRef = useRef<Dispatch<SetStateAction<DrillSessionState | null>> | null>(
        null,
      );
      const drillStateRef = useRef<DrillSessionState | null>(null);

      const onBeforeLaunch = useCallback((keepDrill: boolean) => {
        if (!keepDrill) setDrillStateRef.current?.(null);
      }, []);

      const presentation = usePresentationSlides({
        treeRef,
        keyMomentsRef,
        factsMapRef,
        studyModeRef,
        evaluateMoveNodeRef,
        engineReady: null,
        studyMode: activeView === 'review',
        gameId,
        activeFact,
        bumpTree,
        setActiveView,
        setBoardDemo: noop,
        setSpotlightCoord: noop,
        setAnnotateMode: noop,
        onBeforeLaunch,
      });

      const drill = useDrillSession({
        initialDrillState: null,
        mistakes: [],
        setMistakes: noop,
        treeRef,
        gameId,
        activeView,
        studyMode: activeView === 'review',
        activeFact,
        factsMapRef,
        presentationState: presentation.presentationState,
        currentKyuRef,
        abortAiInFlight: noop,
        bumpTree,
        getCurrentGameTitle: getGameTitle,
        setActiveView,
        setActiveFact,
        setPresentationState: presentation.setPresentationState,
        setBoardDemo: noop,
        setHintCoord: noop,
        setSpotlightCoord: noop,
        setSelectedPoints: noop,
        setAnnotateMode: noop,
        launchPresentationSlides: presentation.launchPresentationSlides,
      });

      setDrillStateRef.current = drill.setDrillState;
      drillStateRef.current = drill.drillState;

      const clearBoardOverlays = useCallback(() => {
        presentation.setPresentationState(null);
      }, [presentation.setPresentationState]);

      const nav = useWorkbenchNavigation({
        treeRef,
        gameId,
        activeView,
        isWorkbenchView: true,
        boardVersion,
        playerColor,
        opponentMode: 'ai',
        setOpponentMode: noop,
        setupDraft: null,
        setSetupDraft: noop,
        currentKyu: 15,
        recentGames,
        mistakesRef,
        factsMapRef,
        settledGamesRef,
        lastSavedSgfRef,
        pendingInitialSyncGameRef,
        pendingRouteJumpRef,
        photoModalOpen: false,
        newGameOpen: false,
        settingsOpen: false,
        drillState: drill.drillState,
        setDrillState: drill.setDrillState,
        presentationState: presentation.presentationState,
        activePresentationFrameCount: 0,
        setPresentationState: presentation.setPresentationState,
        selectPresentationStep: presentation.selectStep,
        scoringState,
        setScoringState,
        judgmentOpen,
        setJudgmentOpen,
        resetJudgmentForGameSwitch: noop,
        abortAiInFlight: noop,
        clearBoardOverlays,
        bumpTree,
        getCurrentGameTitle: getGameTitle,
        handleStartNewGame: noop,
        setActiveView,
        setGameId,
        setPlayerColor,
        setActiveFact,
        setKeyMoments: noop,
        setWinrateCurve: noop,
        setBoardDemo: noop,
        setSelectedPoints: noop,
        setAnnotateMode: noop,
        setMobileNavOpen: noop,
        setReviewTask: noop,
        setRecentGames,
      });

      const receiveRemoteDemo = useCallback(
        (demo: BoardDemoInstruction) => {
          if (drillStateRef.current) return;
          presentation.openDemoAsPresentation(demo);
        },
        [presentation.openDemoAsPresentation],
      );

      return {
        drill,
        presentation,
        nav,
        receiveRemoteDemo,
        activeView,
        activeFact,
        presentationState: presentation.presentationState,
        treeNodeId: treeRef.current.current.id,
        treeDepth: treeRef.current.current.depth,
      };
    });

  return { tree, move2, move3, move4, fact, localSlide: localSlide!, renderComposed };
}

describe('drill return flow', () => {
  beforeEach(() => {
    localStorage.clear();
    window.history.replaceState(null, '', '/');
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    localStorage.clear();
    window.history.replaceState(null, '', '/');
  });

  it('串联对弈进错题、远端推演防清空、原位返回对局以及复盘续弈/切换对弈语义', () => {
    const { move2, move4, fact, localSlide, renderComposed } = setupReturnFlowScenario();
    const { result, unmount } = renderComposed();

    // 1. 初始在对弈第 4 手（AI 刚应手 n_4），打开第 3 手本地推演
    expect(result.current.activeView).toBe('play');
    expect(result.current.treeNodeId).toBe(move4.id);
    expect(result.current.treeDepth).toBe(4);

    act(() => {
      result.current.presentation.launchPresentationSlides([localSlide], 0);
    });
    expect(result.current.presentationState).not.toBeNull();

    // 2. 点击「自己试一下」进入练题，returnTo 应记录 n_4（depth 4）且盘面退至 n_2（depth 2）
    act(() => {
      result.current.drill.handlePracticeActivePresentationSlide();
    });
    expect(result.current.drill.drillState?.returnTo).toEqual({
      view: 'play',
      nodeId: move4.id,
      moveNum: 4,
    });
    expect(result.current.activeView).toBe('review');
    expect(result.current.treeNodeId).toBe(move2.id);
    expect(result.current.treeDepth).toBe(2);

    // 3. P1 回归：练题途中远端推演到达，不得清空 drillState / returnTo
    act(() => {
      result.current.receiveRemoteDemo({
        fromNodeId: move2.id,
        moves: ['Q16', 'D16'],
        highlights: [{ coord: 'Q16', tone: 'good', label: '推荐' }],
      });
    });
    expect(result.current.drill.drillState?.returnTo).toEqual({
      view: 'play',
      nodeId: move4.id,
      moveNum: 4,
    });
    expect(result.current.presentationState).toBeNull();

    // 4. 点击「返回对局 / 返回继续对弈」，视图回到 play、棋盘恢复 n_4、activeFact 回退至 n_3 缓存
    act(() => {
      result.current.drill.handleReturnFromDrill();
    });
    expect(result.current.drill.drillState).toBeNull();
    expect(result.current.activeView).toBe('play');
    expect(result.current.treeNodeId).toBe(move4.id);
    expect(result.current.treeDepth).toBe(4);
    expect(result.current.activeFact).toBe(fact);

    // 5. 同局复盘停在第 2 手：keepCurrentNode: true（续弈）保持第 2 手；默认切换对弈回到主线末尾第 4 手
    act(() => {
      result.current.nav.openBoardRoute({
        view: 'review',
        targetGameId: 'g_test',
        moveNum: 2,
        pushUrl: false,
      });
    });
    expect(result.current.activeView).toBe('review');
    expect(result.current.treeDepth).toBe(2);

    act(() => {
      result.current.nav.openBoardRoute({
        view: 'play',
        targetGameId: 'g_test',
        keepCurrentNode: true,
        pushUrl: false,
      });
    });
    expect(result.current.activeView).toBe('play');
    expect(result.current.treeDepth).toBe(2);

    act(() => {
      result.current.nav.openBoardRoute({
        view: 'review',
        targetGameId: 'g_test',
        moveNum: 2,
        pushUrl: false,
      });
    });
    act(() => {
      result.current.nav.openBoardRoute({
        view: 'play',
        targetGameId: 'g_test',
        pushUrl: false,
      });
    });
    expect(result.current.activeView).toBe('play');
    expect(result.current.treeNodeId).toBe(move4.id);
    expect(result.current.treeDepth).toBe(4);

    unmount();
  });

  it('useWorkbenchNavigation 真实执行 URL 同步、快照跳过/落盘、键盘翻步并在卸载后清理监听', () => {
    const { tree, localSlide, renderComposed } = setupReturnFlowScenario();
    const { result, unmount } = renderComposed();

    // 初始 play 态第 4 手：URL 已同步且本地快照已落盘
    expect(window.location.pathname).toBe('/g/g_test');
    expect(loadLocalGameSnapshot('g_test')).not.toBeNull();

    // 进入试改态（盘面退回 depth=2，签名已变）并清除快照：drillState 存在期间不得写入新快照
    localStorage.clear();
    act(() => {
      result.current.presentation.launchPresentationSlides([localSlide], 0);
    });
    act(() => {
      result.current.drill.handlePracticeActivePresentationSlide();
    });
    expect(result.current.drill.drillState).not.toBeNull();
    expect(tree.current.depth).toBe(2);
    expect(loadLocalGameSnapshot('g_test')).toBeNull();

    // 返回对局后切换到 review 第 2 手（drillState=null 且 cursorDepth=2 与已缓存的 depth=4 签名不同）：快照恢复落盘且 URL 同步为 /review/g_test?m=2
    act(() => {
      result.current.drill.handleReturnFromDrill();
    });
    act(() => {
      result.current.nav.openBoardRoute({
        view: 'review',
        targetGameId: 'g_test',
        moveNum: 2,
        pushUrl: false,
      });
    });
    expect(loadLocalGameSnapshot('g_test')?.cursorDepth).toBe(2);
    expect(window.location.pathname).toBe('/review/g_test');
    expect(window.location.search).toBe('?m=2');
    expect(tree.current.depth).toBe(2);

    // 真实 keyboard effect：ArrowLeft 后退一手、ArrowRight 前进一手
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    });
    expect(tree.current.depth).toBe(1);
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    });
    expect(tree.current.depth).toBe(2);

    // 切回 play 主线末尾：URL 回到 /g/g_test 且不含查询参数
    act(() => {
      result.current.nav.openBoardRoute({
        view: 'play',
        targetGameId: 'g_test',
        pushUrl: false,
      });
    });
    expect(window.location.pathname).toBe('/g/g_test');
    expect(window.location.search).toBe('');

    // 切回 review 以便验证卸载后 keydown 与 popstate 监听已清理
    act(() => {
      result.current.nav.openBoardRoute({
        view: 'review',
        targetGameId: 'g_test',
        moveNum: 2,
        pushUrl: false,
      });
    });
    expect(tree.current.depth).toBe(2);

    const removeEventListenerSpy = vi.spyOn(window, 'removeEventListener');
    unmount();
    expect(removeEventListenerSpy).toHaveBeenCalledWith('keydown', expect.any(Function));
    expect(removeEventListenerSpy).toHaveBeenCalledWith('popstate', expect.any(Function));

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    expect(tree.current.depth).toBe(2);

    window.history.pushState(null, '', '/');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(tree.current.depth).toBe(2);
  });
});
