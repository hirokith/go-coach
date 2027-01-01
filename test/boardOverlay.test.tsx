// @vitest-environment happy-dom
import { useState } from 'react';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BoardDemoInstruction, MoveFactSheet } from '../shared/types';
import { BLACK, Board19, coordToPt, WHITE } from '../src/core/board19';
import {
  buildLiveMistakeSession,
  buildLiveMistakeSolvedBrief,
  deriveVisibleLiveSolvedBrief,
  type DrillSessionState,
} from '../src/core/drillSession';
import type { PresentationSlide } from '../src/core/presentation19';
import { buildFullExplanation19 } from '../src/core/progressiveHint19';
import { GameTree19 } from '../src/core/sgf';
import { buildTacticalOverlayFromFact19, type TacticalOverlayModel } from '../src/core/tacticalOverlay19';
import { KataGoClient19 } from '../src/engine/client';
import {
  boardOverlayReducer,
  EMPTY_OVERLAY_SELECTED_POINTS,
  INITIAL_BOARD_OVERLAY_STATE,
  useBoardOverlay,
} from '../src/hooks/useBoardOverlay';
import type { PresentationPlaybackState } from '../src/hooks/usePresentationSlides';
import { useWorkbenchNavigation } from '../src/hooks/useWorkbenchNavigation';
import App from '../src/App';

function makeFact(args: { moveNum: number; playedCoord: string; bestCoord: string; ptLoss: number }): MoveFactSheet {
  return {
    moveNum: args.moveNum,
    mover: 'black',
    playerRankLabel: '15级',
    coachTier: 'beginner',
    phase: 'opening',
    playedCoord: args.playedCoord,
    bestCoord: args.bestCoord,
    grade: args.ptLoss >= 5 ? 'blunder' : 'mistake',
    gradeLabelZh: args.ptLoss >= 5 ? '严重失误' : '失误',
    ptLoss: args.ptLoss,
    wrLossPct: args.ptLoss * 2,
    blackWinrateAfter: 0.3,
    blackScoreLeadAfter: -args.ptLoss,
    bestPv: [args.bestCoord, 'D4'],
    playedPv: [args.playedCoord, 'Q4'],
    tacticalTags: ['corner'],
    tacticalNotesZh: ['角部要点'],
    rootCauseZh: '方向有误',
  };
}

function makeTacticalModel(id: string, bestCoord = 'Q16', playedCoord = 'A19'): TacticalOverlayModel {
  const board = new Board19();
  const model = buildTacticalOverlayFromFact19({
    id,
    source: 'mistake_alert',
    baseBoard: board,
    fact: makeFact({ moveNum: 1, playedCoord, bestCoord, ptLoss: 6.5 }),
  });
  if (!model) throw new Error('expected tactical model');
  return model;
}

function makeSlide(id: string, moveNum: number, bestCoord: string, playedCoord: string): PresentationSlide {
  const board = new Board19();
  const ptBest = coordToPt(bestCoord)!;
  const ptPlayed = coordToPt(playedCoord)!;
  const bAfterBest = board.clone();
  bAfterBest.play(ptBest);
  const bAfterPlayed = board.clone();
  bAfterPlayed.play(ptPlayed);

  return {
    id,
    moveNum,
    titleZh: `第 ${moveNum} 手推演`,
    defaultBranchKey: 'best',
    branches: [
      {
        key: 'best',
        labelZh: '推荐',
        tone: 'good',
        baseBoard: board,
        frames: [
          {
            step: 1,
            pt: ptBest,
            coord: bestCoord,
            color: BLACK,
            tone: 'good',
            captionZh: '正解一选',
            capturedPoints: [],
            atariTargetPoints: [],
            boardAfter: bAfterBest,
          },
        ],
      },
      {
        key: 'actual',
        labelZh: '实战',
        tone: 'bad',
        baseBoard: board,
        frames: [
          {
            step: 1,
            pt: ptPlayed,
            coord: playedCoord,
            color: BLACK,
            tone: 'bad',
            captionZh: '实战失着',
            capturedPoints: [],
            atariTargetPoints: [],
            boardAfter: bAfterPlayed,
          },
        ],
      },
    ],
  };
}

function makePresentation(id: string, moveNum = 1, bestCoord = 'Q16', playedCoord = 'A19'): PresentationPlaybackState {
  return {
    slides: [makeSlide(id, moveNum, bestCoord, playedCoord)],
    slideIdx: 0,
    branchKey: 'best',
    step: 1,
  };
}

function makeSolvedBrief(gameId = 'g1', moveNum = 1) {
  const fact = makeFact({ moveNum, playedCoord: 'A19', bestCoord: 'Q16', ptLoss: 6.2 });
  const drill = buildLiveMistakeSession({
    gameId,
    gameTitle: '测试对局',
    mistakeNodeId: `n_${moveNum}`,
    parentNodeId: `p_${moveNum}`,
    fact,
  });
  const explanation = buildFullExplanation19({
    moveNum,
    playedCoord: 'A19',
    expectedCoord: 'Q16',
    ptLoss: 6.2,
    gradeLabelZh: '严重失误',
    fact,
    tacticalTags: ['corner'],
  });
  return buildLiveMistakeSolvedBrief({
    drill,
    solvedCoord: 'Q16',
    quality: 'best',
    explanation,
  });
}

describe('useBoardOverlay P4 互斥状态机与可恢复底层状态', () => {
  it('各临时浮层严格互斥：打开任意一层会替代前一层，关闭/清理无残留', () => {
    const onLeaveScoring = vi.fn();
    const onLeaveJudgment = vi.fn();
    const onAutoCloseMobileDrawer = vi.fn();

    const { result } = renderHook(() =>
      useBoardOverlay({ onLeaveScoring, onLeaveJudgment, onAutoCloseMobileDrawer }),
    );

    const initialClearAll = result.current.clearAll;
    const initialSetSelectedPoints = result.current.setSelectedPoints;
    const tacticalModel = makeTacticalModel('tac_1');
    const presentation = makePresentation('pres_1');
    const demo: BoardDemoInstruction = { fromNodeId: 'n0', moves: ['D4'], highlights: [] };
    const brief = makeSolvedBrief();

    expect(result.current.kind).toBe('none');
    expect(result.current.selectedPoints).toBe(EMPTY_OVERLAY_SELECTED_POINTS);

    // 1. tactical
    act(() => result.current.openTactical(tacticalModel));
    expect(result.current.kind).toBe('tactical');
    expect(result.current.tacticalOverlay?.model.id).toBe('tac_1');
    expect(result.current.presentationState).toBeNull();
    expect(result.current.boardDemo).toBeNull();
    expect(result.current.judgmentOpen).toBe(false);
    expect(result.current.scoringOpen).toBe(false);
    expect(result.current.annotateMode).toBe(false);
    expect(result.current.solvedBrief).toBeNull();

    // 2. presentation 同步派生 tactical，无需额外 useEffect
    act(() => result.current.setPresentationState(presentation));
    expect(result.current.kind).toBe('presentation');
    expect(result.current.presentationState).toBe(presentation);
    expect(result.current.tacticalOverlay?.model.id).toBe('pres_1');

    // 在 presentation 内切换选项与高亮步骤，不应退化为 standalone tactical
    const altOptionId = result.current.tacticalOverlay!.model.options.find((o) => o.id !== result.current.tacticalOverlay!.activeOptionId)?.id;
    if (altOptionId) {
      act(() => result.current.selectTacticalOption(altOptionId));
      expect(result.current.kind).toBe('presentation');
      expect(result.current.tacticalOverlay?.activeOptionId).toBe(altOptionId);
    }
    act(() => result.current.highlightTacticalStep(1));
    expect(result.current.tacticalOverlay?.highlightedStep).toBe(1);

    // 3. demo
    act(() => result.current.setBoardDemo(demo));
    expect(result.current.kind).toBe('demo');
    expect(result.current.boardDemo).toEqual(demo);
    expect(result.current.presentationState).toBeNull();
    expect(result.current.tacticalOverlay).toBeNull();

    // 异步迟到 presentation updater 不得复活或覆写当前 demo 层
    act(() => {
      result.current.setPresentationState((prev) => (prev ? { ...prev, step: 2 } : null));
    });
    expect(result.current.kind).toBe('demo');
    expect(result.current.boardDemo).toEqual(demo);

    // 4. judgment（离开 demo 并通知 scoring 清理 confirming）
    onLeaveScoring.mockClear();
    act(() => result.current.openJudgment());
    expect(result.current.kind).toBe('judgment');
    expect(result.current.judgmentOpen).toBe(true);
    expect(result.current.boardDemo).toBeNull();
    expect(onLeaveScoring).toHaveBeenCalledTimes(1);

    // 5. scoring（通知离开 judgment）
    onLeaveJudgment.mockClear();
    act(() => result.current.openScoring());
    expect(result.current.kind).toBe('scoring');
    expect(result.current.scoringOpen).toBe(true);
    expect(result.current.judgmentOpen).toBe(false);
    expect(onLeaveJudgment).toHaveBeenCalledTimes(1);

    // 6. annotate + selectedPoints
    act(() => result.current.toggleAnnotate());
    expect(result.current.kind).toBe('annotate');
    expect(result.current.annotateMode).toBe(true);
    expect(result.current.scoringOpen).toBe(false);

    act(() => result.current.setSelectedPoints([coordToPt('D4')!]));
    expect(result.current.selectedPoints).toEqual([coordToPt('D4')!]);

    // 退出画圈但保留非空选点供提问面板使用；无选点时直接回到 none
    act(() => result.current.setAnnotateMode(false));
    expect(result.current.kind).toBe('annotate');
    expect(result.current.annotateMode).toBe(false);
    expect(result.current.selectedPoints).toEqual([coordToPt('D4')!]);

    act(() => result.current.clearSelection());
    expect(result.current.kind).toBe('none');
    expect(result.current.selectedPoints).toBe(EMPTY_OVERLAY_SELECTED_POINTS);

    // 7. solved_brief（唯一真值源）
    act(() => result.current.openSolvedBrief(brief));
    expect(result.current.kind).toBe('solved_brief');
    expect(result.current.solvedBrief).toBe(brief);

    // 无关层的 null/false 清理不得误伤当前 solved_brief
    act(() => {
      result.current.setPresentationState(null);
      result.current.setBoardDemo(null);
      result.current.setAnnotateMode(false);
      result.current.setSelectedPoints([]);
      result.current.setTacticalOverlay(null);
    });
    expect(result.current.kind).toBe('solved_brief');
    expect(result.current.solvedBrief).toBe(brief);

    // clearAll 全部清空且回调引用稳定（守护 #15 Board19Svg memo）
    act(() => result.current.clearAll());
    expect(result.current.kind).toBe('none');
    expect(result.current.solvedBrief).toBeNull();
    expect(result.current.spotlightCoord).toBeNull();
    expect(result.current.clearAll).toBe(initialClearAll);
    expect(result.current.setSelectedPoints).toBe(initialSetSelectedPoints);
  });

  it('#14 clearGuidanceOverlays 清除所有引导浮层但保留进行中的结算浮层', () => {
    const brief = makeSolvedBrief();
    const withSolved = boardOverlayReducer(INITIAL_BOARD_OVERLAY_STATE, {
      type: 'open_solved_brief',
      brief,
    });
    const withSpotlight = boardOverlayReducer(withSolved, {
      type: 'set_spotlight',
      action: 'Q16',
    });
    expect(boardOverlayReducer(withSpotlight, { type: 'clear_guidance_overlays' })).toBe(
      INITIAL_BOARD_OVERLAY_STATE,
    );

    const scoringState = { layer: { kind: 'scoring' as const }, spotlightCoord: 'Q16' };
    const afterMatchSwitch = boardOverlayReducer(scoringState, {
      type: 'clear_guidance_overlays',
    });
    expect(afterMatchSwitch).toEqual({
      layer: { kind: 'scoring' },
      spotlightCoord: null,
    });
  });

  it('#15 sync_drill_reveal 仅原地刷新同一题打开的揭晓浮层，不重开已关闭浮层、不打断推演、不串题', () => {
    const fact1 = makeFact({ moveNum: 1, playedCoord: 'A19', bestCoord: 'Q16', ptLoss: 11.5 });
    const ds1: DrillSessionState = {
      ...buildLiveMistakeSession({
        gameId: 'g1',
        gameTitle: 'G1',
        mistakeNodeId: 'n1',
        parentNodeId: 'p0',
        fact: fact1,
      }),
      status: 'revealed',
    };
    const ds1Updated: DrillSessionState = {
      ...ds1,
      expectedCoord: 'D4',
      factSheet: makeFact({ moveNum: 1, playedCoord: 'A19', bestCoord: 'D4', ptLoss: 12.7 }),
    };
    const buildModel = (ds: DrillSessionState) =>
      makeTacticalModel(`rev_${ds.mistakeMoveNum}`, ds.expectedCoord, ds.playedCoord ?? 'A19');

    // 1. 已关闭 -> 不重开（引用不变）
    expect(
      boardOverlayReducer(INITIAL_BOARD_OVERLAY_STATE, {
        type: 'sync_drill_reveal',
        sessionKey: 'live_mistake:g1:1:p0:n1',
        drillState: ds1Updated,
        buildModel,
      }),
    ).toBe(INITIAL_BOARD_OVERLAY_STATE);

    // 2. 正在推演 presentation -> 不打断
    const presState = boardOverlayReducer(INITIAL_BOARD_OVERLAY_STATE, {
      type: 'set_presentation',
      action: makePresentation('p_other'),
    });
    expect(
      boardOverlayReducer(presState, {
        type: 'sync_drill_reveal',
        sessionKey: 'live_mistake:g1:1:p0:n1',
        drillState: ds1Updated,
        buildModel,
      }),
    ).toBe(presState);

    // 3. 不同 sessionKey -> 不串题
    const openState = boardOverlayReducer(INITIAL_BOARD_OVERLAY_STATE, {
      type: 'open_tactical',
      model: buildModel(ds1),
      meta: { drillSessionKey: 'live_mistake:g1:1:p0:n1', drillSyncedState: ds1 },
    });
    expect(
      boardOverlayReducer(openState, {
        type: 'sync_drill_reveal',
        sessionKey: 'live_mistake:g1:7:p6:n7',
        drillState: ds1Updated,
        buildModel,
      }),
    ).toBe(openState);

    // 4. 同一 sessionKey -> 原地刷新为 D4，不改变 layer.kind
    const synced = boardOverlayReducer(openState, {
      type: 'sync_drill_reveal',
      sessionKey: 'live_mistake:g1:1:p0:n1',
      drillState: ds1Updated,
      buildModel,
    });
    expect(synced.layer.kind).toBe('tactical');
    if (synced.layer.kind === 'tactical') {
      expect(synced.layer.overlay.model.options.find((o) => o.id === 'best')?.anchorCoord).toBe(
        'D4',
      );
      expect(synced.layer.overlay.drillSyncedState).toBe(ds1Updated);
    }
  });

  it('applySpotlight 原子设置聚光灯与兜底 demo；关闭 demo 同时清除 spotlightCoord', () => {
    const fallbackDemo: BoardDemoInstruction = { fromNodeId: 'n1', moves: [], highlights: [] };
    const { result } = renderHook(() => useBoardOverlay());

    act(() => result.current.applySpotlight('Q16', fallbackDemo));
    expect(result.current.kind).toBe('demo');
    expect(result.current.boardDemo).toEqual(fallbackDemo);
    expect(result.current.spotlightCoord).toBe('Q16');

    act(() => result.current.close('demo'));
    expect(result.current.kind).toBe('none');
    expect(result.current.boardDemo).toBeNull();
    expect(result.current.spotlightCoord).toBeNull();
  });

  it('deriveVisibleLiveSolvedBrief 单一真值派生规则', () => {
    const brief = makeSolvedBrief('g1', 5);
    expect(
      deriveVisibleLiveSolvedBrief({
        brief,
        hasDrill: false,
        isPlayMatchActive: false,
        gameId: 'g1',
        activeView: 'play',
        studyMode: false,
        currentDepth: 5,
        isHumanVsHuman: false,
      }),
    ).toBe(brief);
    expect(
      deriveVisibleLiveSolvedBrief({
        brief,
        hasDrill: true,
        isPlayMatchActive: false,
        gameId: 'g1',
        activeView: 'play',
        studyMode: false,
        currentDepth: 5,
        isHumanVsHuman: false,
      }),
    ).toBeNull();
    expect(
      deriveVisibleLiveSolvedBrief({
        brief,
        hasDrill: false,
        isPlayMatchActive: true,
        gameId: 'g1',
        activeView: 'play',
        studyMode: false,
        currentDepth: 5,
        isHumanVsHuman: false,
      }),
    ).toBeNull();
    expect(
      deriveVisibleLiveSolvedBrief({
        brief,
        hasDrill: false,
        isPlayMatchActive: false,
        gameId: 'g2',
        activeView: 'play',
        studyMode: false,
        currentDepth: 5,
        isHumanVsHuman: false,
      }),
    ).toBeNull();
  });

  it('useWorkbenchNavigation 按 Escape 可关闭独立浮层（tactical / annotate / demo / solved_brief）', () => {
    const onDismissActiveOverlay = vi.fn();
    renderHook(() =>
      useWorkbenchNavigation({
        treeRef: { current: new GameTree19() },
        gameId: 'g-esc',
        activeView: 'play',
        isWorkbenchView: true,
        boardVersion: 0,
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
        bumpTree: vi.fn(),
        getCurrentGameTitle: () => '测试局',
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
        hasActiveOverlay: true,
        onDismissActiveOverlay,
      }),
    );

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(onDismissActiveOverlay).toHaveBeenCalledTimes(1);
  });

  it('#20 useWorkbenchNavigation 配合 useBoardOverlay 按 Escape 关闭终局结算浮层（保留结果）与点目确认浮层（彻底清空）', () => {
    const finishedScoring = {
      mode: 'finished' as const,
      overlayVisible: true,
      headlineZh: '黑胜',
      winner: BLACK,
      resultCode: 'B+R',
      resultMarginAbs: null,
      deadStones: new Set<number>(),
      score: null,
    };
    const confirmingScoring = {
      mode: 'confirming' as const,
      overlayVisible: true,
      headlineZh: '黑胜 1.5 目',
      winner: BLACK,
      deadStones: new Set<number>(),
      score: null,
    };

    const { result } = renderHook(() => {
      const [rawScoring, setRawScoring] = useState<
        | typeof finishedScoring
        | typeof confirmingScoring
        | null
      >(null);
      const overlay = useBoardOverlay({
        onLeaveScoring: () => {
          setRawScoring((prev) => (prev?.mode === 'confirming' ? null : prev));
        },
      });
      const effectiveScoring = rawScoring
        ? { ...rawScoring, overlayVisible: overlay.scoringOpen }
        : null;

      useWorkbenchNavigation({
        treeRef: { current: new GameTree19() },
        gameId: 'g-score-esc',
        activeView: 'play',
        isWorkbenchView: true,
        boardVersion: 0,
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
        scoringState: effectiveScoring,
        setScoringState: setRawScoring as never,
        judgmentOpen: false,
        setJudgmentOpen: vi.fn(),
        resetJudgmentForGameSwitch: vi.fn(),
        abortAiInFlight: vi.fn(),
        clearBoardOverlays: overlay.clearAll,
        bumpTree: vi.fn(),
        getCurrentGameTitle: () => '测试局',
        handleStartNewGame: vi.fn(),
        setActiveView: vi.fn(),
        setGameId: vi.fn(),
        setPlayerColor: vi.fn(),
        setActiveFact: vi.fn(),
        setKeyMoments: vi.fn(),
        setWinrateCurve: vi.fn(),
        setBoardDemo: overlay.setBoardDemo,
        setSelectedPoints: overlay.setSelectedPoints,
        setAnnotateMode: overlay.setAnnotateMode,
        setMobileNavOpen: vi.fn(),
        setReviewTask: vi.fn(),
        setRecentGames: vi.fn(),
        hasActiveOverlay: overlay.kind !== 'none',
        onDismissActiveOverlay: overlay.close,
      });

      return { overlay, rawScoring, setRawScoring, effectiveScoring };
    });

    // 1. finished 终局结算：Escape 关闭浮层但保留底层终局结果，可再次打开
    act(() => {
      result.current.setRawScoring(finishedScoring);
      result.current.overlay.openScoring();
    });
    expect(result.current.overlay.scoringOpen).toBe(true);
    expect(result.current.effectiveScoring?.overlayVisible).toBe(true);

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(result.current.overlay.kind).toBe('none');
    expect(result.current.overlay.scoringOpen).toBe(false);
    expect(result.current.rawScoring?.mode).toBe('finished');
    expect(result.current.effectiveScoring?.overlayVisible).toBe(false);

    act(() => {
      result.current.overlay.openScoring();
    });
    expect(result.current.overlay.scoringOpen).toBe(true);
    expect(result.current.effectiveScoring?.overlayVisible).toBe(true);

    // 2. confirming 点目确认：Escape 取消并彻底清空 confirming 状态（无残留）
    act(() => {
      result.current.setRawScoring(confirmingScoring);
      result.current.overlay.openScoring();
    });
    expect(result.current.overlay.scoringOpen).toBe(true);
    expect(result.current.rawScoring?.mode).toBe('confirming');

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(result.current.overlay.kind).toBe('none');
    expect(result.current.overlay.scoringOpen).toBe(false);
    expect(result.current.rawScoring).toBeNull();
  });
});

describe('App P4 端到端互斥、切局清理与终局底层状态恢复', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem('gocoach-auth-prompt-dismissed-v1', '1');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ authEnabled: false, user: null }), { status: 200 })),
    );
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
    vi.spyOn(KataGoClient19.prototype, 'analyzePosition').mockReturnValue({
      id: 'mock_pos_1',
      promise: Promise.resolve({
        toPlay: BLACK,
        visits: 16,
        blackWinrate: 0.52,
        blackScoreLead: 1.5,
        blackOwnership: new Float32Array(361).fill(0.2),
        policy: new Float32Array(362),
        moves: [
          {
            move: coordToPt('Q16')!,
            visits: 16,
            winrate: 0.52,
            blackWinrate: 0.52,
            blackScoreLead: 1.5,
            prior: 0.4,
            pv: [coordToPt('Q16')!, coordToPt('D4')!],
          },
        ],
      }),
    });
    vi.spyOn(KataGoClient19.prototype, 'selectBotMove').mockResolvedValue({
      move: coordToPt('D4')!,
      analysis: {
        toPlay: WHITE,
        visits: 1,
        blackWinrate: 0.5,
        blackScoreLead: 0,
        blackOwnership: new Float32Array(361),
        policy: new Float32Array(362),
        moves: [],
      },
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('打开形势与支招互斥；认输终局后关闭结算再切形势仍保留终局态，并可重新打开结算浮层；新开对局清空浮层', async () => {
    window.history.replaceState(null, '', '/');
    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: '开始对弈' }));
    await screen.findByLabelText('19路围棋棋盘');

    // 1. 打开形势判断
    fireEvent.click(screen.getByRole('button', { name: '形势' }));
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: /关闭形势判断|关闭/ }).length).toBeGreaterThan(0);
    });
    expect(screen.queryByRole('button', { name: '关闭战术透视' })).toBeNull();

    // 2. 打开支招 -> 自动关闭形势判断，只留战术透视
    fireEvent.click(screen.getByRole('button', { name: '支一招' }));
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: '关闭战术透视' }).length).toBeGreaterThan(0);
    });
    expect(screen.queryByRole('button', { name: '关闭形势判断' })).toBeNull();

    // 3. 认输终局 -> 出现结算浮层
    fireEvent.click(screen.getByRole('button', { name: /终局|认输或数子/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /认输/ }));
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: /结算单/ }).length).toBeGreaterThan(0);
      expect(screen.getAllByRole('button', { name: /再来一局/ }).length).toBeGreaterThan(0);
    });
    expect(screen.queryByRole('button', { name: '关闭战术透视' })).toBeNull();

    // 4. 打开形势判断 -> 结算浮层退隐，但终局底层状态（"结算单"按钮）仍保留可恢复
    fireEvent.click(screen.getByRole('button', { name: '形势' }));
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: /关闭形势判断|关闭/ }).length).toBeGreaterThan(0);
    });
    expect(screen.getAllByRole('button', { name: /结算单/ }).length).toBeGreaterThan(0);
    expect(screen.queryAllByRole('button', { name: /再来一局/ })).toHaveLength(0);

    // 5. 点击"结算单" -> 恢复结算浮层，形势自动收起
    fireEvent.click(screen.getByRole('button', { name: /结算单/ }));
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: /再来一局/ }).length).toBeGreaterThan(0);
    });

    // 6. 新开对局 -> 所有浮层和终局态彻底清空
    fireEvent.click(screen.getAllByRole('button', { name: /再来一局/ })[0]!);
    const startBtn = await screen.findByRole('button', { name: /开始对弈|立即开局/ });
    fireEvent.click(startBtn);
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /结算单/ })).toBeNull();
      expect(screen.queryByRole('button', { name: '关闭战术透视' })).toBeNull();
    });
  });

  it('#20 App：终局结算按 Escape 可关闭并保留「结算单」可恢复；点目确认按 Escape 取消且无残留', async () => {
    window.history.replaceState(null, '', '/');
    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: '开始对弈' }));
    await screen.findByLabelText('19路围棋棋盘');

    // 1. 进入点目确认态（confirming）-> 按 Escape 取消且恢复可落子态（无残留）
    fireEvent.click(screen.getByRole('button', { name: /终局|认输或数子/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /点目结算/ }));
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: '确认结算' }).length).toBeGreaterThan(0);
    });
    expect(screen.getByRole('button', { name: '停一手' }).hasAttribute('disabled')).toBe(true);

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    await waitFor(() => {
      expect(screen.queryAllByRole('button', { name: '确认结算' })).toHaveLength(0);
      expect(screen.queryAllByRole('button', { name: '继续对弈' })).toHaveLength(0);
    });
    expect(screen.queryByRole('button', { name: /结算单/ })).toBeNull();
    expect(screen.getByRole('button', { name: '停一手' }).hasAttribute('disabled')).toBe(false);

    // 2. 认输终局（finished）-> 按 Escape 关闭结算浮层，但保留「结算单」并可恢复
    fireEvent.click(screen.getByRole('button', { name: /终局|认输或数子/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /认输/ }));
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: /结算单/ }).length).toBeGreaterThan(0);
      expect(screen.getAllByRole('button', { name: /再来一局/ }).length).toBeGreaterThan(0);
    });

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    await waitFor(() => {
      expect(screen.queryAllByRole('button', { name: /再来一局/ })).toHaveLength(0);
    });
    expect(screen.getAllByRole('button', { name: /结算单/ }).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: /结算单/ }));
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: /再来一局/ }).length).toBeGreaterThan(0);
    });
  });
});
