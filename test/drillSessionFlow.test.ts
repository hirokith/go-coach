// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MoveFactSheet } from '../shared/types';
import { BLACK, coordToPt, WHITE } from '../src/core/board19';
import {
  buildLiveMistakeSession,
  type DrillSessionState,
  type LiveMistakeSolvedBrief,
} from '../src/core/drillSession';
import type { FourWayReads19, PositionAnalysis19 } from '../src/core/explain19';
import { GameTree19 } from '../src/core/sgf';
import type { EngineReadyStatus, KataGoClient19 } from '../src/engine/client';
import type { EvaluateMoveNodeFn } from '../src/hooks/useCoachActions';
import { useDrillSession } from '../src/hooks/useDrillSession';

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

function createFourWayReadsStub(tryMove: number): FourWayReads19 {
  const r4Pt = coordToPt('R4')!;
  const before: PositionAnalysis19 = {
    toPlay: BLACK,
    visits: 16,
    blackWinrate: 0.5,
    blackScoreLead: 0,
    blackOwnership: new Float32Array(361),
    policy: new Float32Array(362),
    moves: [
      {
        move: r4Pt,
        visits: 10,
        winrate: 0.5,
        blackWinrate: 0.5,
        blackScoreLead: 0,
        prior: 0.4,
        pv: [r4Pt],
      },
      {
        move: tryMove,
        visits: 6,
        winrate: 0.49,
        blackWinrate: 0.49,
        blackScoreLead: -0.6,
        prior: 0.3,
        pv: [tryMove],
      },
    ],
  };
  const after: PositionAnalysis19 = {
    toPlay: WHITE,
    visits: 8,
    blackWinrate: 0.49,
    blackScoreLead: -0.6,
    blackOwnership: new Float32Array(361),
    policy: new Float32Array(362),
    moves: [],
  };
  return { before, after };
}

describe('useDrillSession 试改状态机与 effect 清理', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('验证 0→3 方向提示→7 揭晓完整原因状态机（重复点与原错手不计次）', async () => {
    const tree = new GameTree19({ komi: 7.5 });
    tree.play(coordToPt('D4')!); // n_1
    tree.play(coordToPt('Q16')!); // n_2
    const move3 = tree.play(coordToPt('D16')!)!; // n_3 (错手)
    const move2 = move3.parent!;

    const fact = { ...createSampleFact(move2.id), playedCoord: 'D16' };
    const initialDrillState = buildLiveMistakeSession({
      gameId: 'g_prog',
      gameTitle: '人机对弈 (15级)',
      mistakeNodeId: move3.id,
      parentNodeId: move2.id,
      fact,
    });
    const treeRef = { current: tree };
    const factsMapRef = { current: new Map() };
    const currentKyuRef = { current: 15 };
    let revealedCount = 0;
    let lastRevealed: DrillSessionState | null = null;

    const { result, unmount } = renderHook(() =>
      useDrillSession({
        initialDrillState,
        mistakes: [],
        setMistakes: noop,
        treeRef,
        gameId: 'g_prog',
        activeView: 'play',
        studyMode: false,
        activeFact: fact,
        factsMapRef,
        presentationState: null,
        currentKyuRef,
        abortAiInFlight: noop,
        bumpTree: noop,
        getCurrentGameTitle: getGameTitle,
        setActiveView: noop,
        setActiveFact: noop,
        setPresentationState: noop,
        setBoardDemo: noop,
        setHintCoord: noop,
        setSpotlightCoord: noop,
        setSelectedPoints: noop,
        setAnnotateMode: noop,
        launchPresentationSlides: noop,
        onRevealOverlay: (ds) => {
          revealedCount += 1;
          lastRevealed = ds;
        },
      }),
    );

    expect(result.current.drillState!.wrongAttemptCount).toBe(0);
    expect(result.current.drillState!.directionHint).toBeUndefined();

    // 点回原错手 D16：不计次
    await act(async () => {
      await result.current.handleDrillPlayPoint(coordToPt('D16')!);
    });
    expect(result.current.drillState!.wrongAttemptCount).toBe(0);

    // 错试 1 遍：C3
    await act(async () => {
      await result.current.handleDrillPlayPoint(coordToPt('C3')!);
    });
    expect(result.current.drillState!.wrongAttemptCount).toBe(1);
    expect(result.current.drillState!.hintLevel).toBe(0);
    expect(result.current.drillState!.directionHint).toBeUndefined();

    // 重复点 C3：不计次
    await act(async () => {
      await result.current.handleDrillPlayPoint(coordToPt('C3')!);
    });
    expect(result.current.drillState!.wrongAttemptCount).toBe(1);

    // 错试 2 遍：C4
    await act(async () => {
      await result.current.handleDrillPlayPoint(coordToPt('C4')!);
    });
    expect(result.current.drillState!.wrongAttemptCount).toBe(2);
    expect(result.current.drillState!.hintLevel).toBe(0);

    // 错试 3 遍：C5 -> 自动解锁方向提示（右下角），不揭晓答案
    await act(async () => {
      await result.current.handleDrillPlayPoint(coordToPt('C5')!);
    });
    expect(result.current.drillState!.wrongAttemptCount).toBe(3);
    expect(result.current.drillState!.hintLevel).toBe(1);
    expect(result.current.drillState!.status).toBe('trying');
    expect(result.current.drillState!.directionHint).toBeDefined();
    expect(result.current.drillState!.directionHint!.regionZh).toBe('右下角');
    expect(revealedCount).toBe(0);

    // 错试 4~6 遍
    for (const c of ['C6', 'C7', 'C8']) {
      await act(async () => {
        await result.current.handleDrillPlayPoint(coordToPt(c)!);
      });
    }
    expect(result.current.drillState!.wrongAttemptCount).toBe(6);
    expect(result.current.drillState!.status).toBe('trying');
    expect(revealedCount).toBe(0);

    // 错试 7 遍：C9 -> 自动揭晓正解与完整原因说明并触发 overlay
    await act(async () => {
      await result.current.handleDrillPlayPoint(coordToPt('C9')!);
    });
    expect(result.current.drillState!.wrongAttemptCount).toBe(7);
    expect(result.current.drillState!.hintLevel).toBe(2);
    expect(result.current.drillState!.status).toBe('revealed');
    expect(result.current.drillState!.explanation).toBeDefined();
    expect(result.current.drillState!.explanation!.summaryZh).toContain('R4');
    expect(revealedCount).toBe(1);
    expect(lastRevealed!.status).toBe('revealed');

    // 回归：若深算将已试过的 C3 修正为当前 expectedCoord，重新点击 C3 应放行判对而不被重复去重拦下
    act(() => {
      result.current.setDrillState({
        ...result.current.drillState!,
        status: 'trying',
        expectedCoord: 'C3',
        triedCoords: ['C3'],
        wrongAttemptCount: 1,
      });
    });
    await act(async () => {
      await result.current.handleDrillPlayPoint(coordToPt('C3')!);
    });
    expect(result.current.drillState!.status).toBe('solved');
    expect(result.current.drillState!.solvedCoord).toBe('C3');
    expect(result.current.drillState!.solvedQuality).toBe('best');

    unmount();
  });

  it('实战失误试改命中最佳一选或非一选好手时直接采用并继续对局，并通过右侧破题简析卡展示原因（不弹底部 toast）', async () => {
    const runCase = async (options: {
      tryCoord: string;
      topCoords: string[];
      withEngineStub?: boolean;
      adoptResult?: boolean;
      expectedAnalyzeCalls: number;
      expectedAccepted: boolean;
      expectedQuality?: 'best' | 'good';
      expectedHeadlineIncludes: string[];
    }) => {
      localStorage.clear();
      const tree = new GameTree19({ komi: 7.5 });
      tree.play(coordToPt('D4')!); // n_1
      tree.play(coordToPt('Q16')!); // n_2
      const move3 = tree.play(coordToPt('D16')!)!; // n_3 (错手)
      const move2 = move3.parent!;

      const fact = { ...createSampleFact(move2.id), playedCoord: 'D16' };
      const initialDrillState: DrillSessionState = {
        ...buildLiveMistakeSession({
          gameId: 'g_direct',
          gameTitle: '人机对弈 (15级)',
          mistakeNodeId: move3.id,
          parentNodeId: move2.id,
          fact,
        }),
        topCoords: options.topCoords,
      };
      const adopted: Array<{ parentNodeId: string; pt: number; isFromReveal: boolean }> = [];
      const solvedBriefs: LiveMistakeSolvedBrief[] = [];
      let setMistakesCalls = 0;
      let analyzeFourWayCalls = 0;

      const engineReadyStub: EngineReadyStatus | null = options.withEngineStub
        ? { backend: 'wasm', mainModelName: 'stub', humanModelName: null }
        : null;
      const engineStub: Pick<KataGoClient19, 'analyzeFourWay'> = {
        analyzeFourWay: (_recipe, tryMove) => {
          analyzeFourWayCalls += 1;
          return { id: 'stub_4way', promise: Promise.resolve(createFourWayReadsStub(tryMove)) };
        },
      };

      const treeRef = { current: tree };
      const engineRef = options.withEngineStub
        ? { current: engineStub as unknown as KataGoClient19 }
        : undefined;
      const factsMapRef = { current: new Map() };
      const currentKyuRef = { current: 15 };

      const { result, unmount } = renderHook(() =>
        useDrillSession({
          initialDrillState,
          mistakes: [],
          setMistakes: () => {
            setMistakesCalls += 1;
          },
          treeRef,
          engineRef,
          engineReady: engineReadyStub,
          gameId: 'g_direct',
          activeView: 'play',
          studyMode: false,
          activeFact: fact,
          factsMapRef,
          presentationState: null,
          currentKyuRef,
          abortAiInFlight: noop,
          bumpTree: noop,
          getCurrentGameTitle: getGameTitle,
          setActiveView: noop,
          setActiveFact: noop,
          setPresentationState: noop,
          setBoardDemo: noop,
          setHintCoord: noop,
          setSpotlightCoord: noop,
          setSelectedPoints: noop,
          setAnnotateMode: noop,
          launchPresentationSlides: noop,
          onAdoptLiveMistakeMove: (parentNodeId, chosenPt, isFromReveal) => {
            adopted.push({ parentNodeId, pt: chosenPt, isFromReveal });
            return options.adoptResult ?? true;
          },
          onLiveMistakeSolved: (brief) => {
            solvedBriefs.push(brief);
          },
        }),
      );

      await act(async () => {
        await result.current.handleDrillPlayPoint(coordToPt(options.tryCoord)!);
      });

      expect(analyzeFourWayCalls).toBe(options.expectedAnalyzeCalls);
      expect(adopted).toEqual([
        {
          parentNodeId: move2.id,
          pt: coordToPt(options.tryCoord)!,
          isFromReveal: false,
        },
      ]);
      if (options.expectedAccepted) {
        expect(result.current.drillState).toBeNull();
        expect(setMistakesCalls).toBe(1);
        expect(solvedBriefs).toHaveLength(1);
        const brief = solvedBriefs[0]!;
        expect(brief.solvedCoord).toBe(options.tryCoord);
        expect(brief.expectedCoord).toBe('R4');
        expect(brief.quality).toBe(options.expectedQuality);
        expect(brief.explanation.whyPlayedBadZh.length).toBeGreaterThan(0);
        expect(brief.explanation.whyBestGoodZh.length).toBeGreaterThan(0);
        expect(brief.explanation.takeawayZh.length).toBeGreaterThan(0);
        for (const kw of options.expectedHeadlineIncludes) {
          expect(brief.headlineZh).toContain(kw);
        }
      } else {
        expect(result.current.drillState).not.toBeNull();
        expect(result.current.drillState!.status).toBe('trying');
        expect(result.current.drillState!.evaluatingAttempt).toBe(false);
        expect(setMistakesCalls).toBe(0);
        expect(solvedBriefs).toHaveLength(0);
      }

      unmount();
    };

    await runCase({
      tryCoord: 'R4',
      topCoords: ['R4'],
      expectedAnalyzeCalls: 0,
      expectedAccepted: true,
      expectedQuality: 'best',
      expectedHeadlineIncludes: ['R4', '最佳一选'],
    });
    await runCase({
      tryCoord: 'R14',
      topCoords: ['R4'],
      withEngineStub: true,
      expectedAnalyzeCalls: 1,
      expectedAccepted: true,
      expectedQuality: 'good',
      expectedHeadlineIncludes: ['R14', '化解失误'],
    });
    await runCase({
      tryCoord: 'R4',
      topCoords: ['R4'],
      adoptResult: false,
      expectedAnalyzeCalls: 0,
      expectedAccepted: false,
      expectedHeadlineIncludes: [],
    });
  });

  it('卸载与切换试改题时真实取消在途试手评估并 abort 推测性深算', async () => {
    const tree = new GameTree19({ komi: 7.5 });
    tree.play(coordToPt('D4')!); // n_1
    tree.play(coordToPt('Q16')!); // n_2
    const move3 = tree.play(coordToPt('D16')!)!; // n_3
    const move4 = tree.play(coordToPt('Q4')!)!; // n_4
    const move2 = move3.parent!;

    const fact = { ...createSampleFact(move2.id), playedCoord: 'D16' };
    const engineReadyStub: EngineReadyStatus = {
      backend: 'wasm',
      mainModelName: 'stub',
      humanModelName: null,
    };

    // 1. 卸载时取消在途试手评估
    // 注：useDrillSession 当前卸载 cleanup 仅调用 cancel('req_unmount')，未递增 attemptEpochRef；
    // 切换试改题分支会同时递增 attemptEpochRef 并丢弃过期 resolve，见下方第 2 部分验证。
    const unmountCancel = vi.fn();
    const unmountEngine: Pick<KataGoClient19, 'analyzeFourWay' | 'cancel'> = {
      analyzeFourWay: () => ({
        id: 'req_unmount',
        promise: new Promise<FourWayReads19>(() => {}),
      }),
      cancel: unmountCancel,
    };
    const unmountTreeRef = { current: tree };
    const unmountEngineRef = { current: unmountEngine as unknown as KataGoClient19 };
    const unmountFactsMapRef = { current: new Map() };
    const unmountKyuRef = { current: 15 };
    const unmountInitial = buildLiveMistakeSession({
      gameId: 'g_unmount',
      gameTitle: '人机对弈 (15级)',
      mistakeNodeId: move3.id,
      parentNodeId: move2.id,
      fact,
    });

    const first = renderHook(() =>
      useDrillSession({
        initialDrillState: unmountInitial,
        mistakes: [],
        setMistakes: noop,
        treeRef: unmountTreeRef,
        engineRef: unmountEngineRef,
        engineReady: engineReadyStub,
        gameId: 'g_unmount',
        activeView: 'play',
        studyMode: false,
        activeFact: fact,
        factsMapRef: unmountFactsMapRef,
        presentationState: null,
        currentKyuRef: unmountKyuRef,
        abortAiInFlight: noop,
        bumpTree: noop,
        getCurrentGameTitle: getGameTitle,
        setActiveView: noop,
        setActiveFact: noop,
        setPresentationState: noop,
        setBoardDemo: noop,
        setSpotlightCoord: noop,
        setSelectedPoints: noop,
        setAnnotateMode: noop,
        launchPresentationSlides: noop,
      }),
    );

    act(() => {
      void first.result.current.handleDrillPlayPoint(coordToPt('R14')!);
    });
    expect(unmountCancel).not.toHaveBeenCalled();

    first.unmount();
    expect(unmountCancel).toHaveBeenCalledWith('req_unmount');

    // 2. 切换试改题时：取消旧 req_switch、丢弃过期 resolve 并 abort 旧推测性深算；卸载时 abort 新推测性深算
    const switchCancel = vi.fn();
    const switchAdopt = vi.fn(() => true);
    let resolveSwitchAttempt!: (reads: FourWayReads19) => void;
    const switchEngine: Pick<KataGoClient19, 'analyzeFourWay' | 'cancel'> = {
      analyzeFourWay: () => ({
        id: 'req_switch',
        promise: new Promise<FourWayReads19>((resolve) => {
          resolveSwitchAttempt = resolve;
        }),
      }),
      cancel: switchCancel,
    };
    const deepSignals: AbortSignal[] = [];
    const evaluateMoveNodeRef: { current: EvaluateMoveNodeFn | null } = {
      current: (_nodeId, evalOpts) => {
        if (evalOpts?.signal) deepSignals.push(evalOpts.signal);
        return new Promise(() => {});
      },
    };
    const switchTreeRef = { current: tree };
    const switchEngineRef = { current: switchEngine as unknown as KataGoClient19 };
    const switchFactsMapRef = { current: new Map() };
    const switchKyuRef = { current: 15 };
    const sessionA = buildLiveMistakeSession({
      gameId: 'g_switch',
      gameTitle: '人机对弈 (15级)',
      mistakeNodeId: move3.id,
      parentNodeId: move2.id,
      fact,
    });
    const sessionB = buildLiveMistakeSession({
      gameId: 'g_switch',
      gameTitle: '人机对弈 (15级)',
      mistakeNodeId: move4.id,
      parentNodeId: move3.id,
      fact: { ...fact, moveNum: 4, beforeNodeId: move3.id, mover: 'white', playedCoord: 'Q4' },
    });

    const second = renderHook(() =>
      useDrillSession({
        initialDrillState: sessionA,
        mistakes: [],
        setMistakes: noop,
        treeRef: switchTreeRef,
        engineRef: switchEngineRef,
        engineReady: engineReadyStub,
        evaluateMoveNodeRef,
        speculativeDeepDelayMs: 0,
        gameId: 'g_switch',
        activeView: 'play',
        studyMode: false,
        activeFact: fact,
        factsMapRef: switchFactsMapRef,
        presentationState: null,
        currentKyuRef: switchKyuRef,
        abortAiInFlight: noop,
        bumpTree: noop,
        getCurrentGameTitle: getGameTitle,
        setActiveView: noop,
        setActiveFact: noop,
        setPresentationState: noop,
        setBoardDemo: noop,
        setSpotlightCoord: noop,
        setSelectedPoints: noop,
        setAnnotateMode: noop,
        launchPresentationSlides: noop,
        onAdoptLiveMistakeMove: switchAdopt,
      }),
    );

    expect(deepSignals).toHaveLength(1);
    expect(deepSignals[0]!.aborted).toBe(false);

    let switchAttemptPromise!: Promise<void>;
    act(() => {
      switchAttemptPromise = second.result.current.handleDrillPlayPoint(coordToPt('R14')!);
    });
    expect(switchCancel).not.toHaveBeenCalled();

    act(() => {
      second.result.current.setDrillState(sessionB);
    });
    expect(switchCancel).toHaveBeenCalledWith('req_switch');
    expect(deepSignals[0]!.aborted).toBe(true);
    expect(deepSignals).toHaveLength(2);
    expect(deepSignals[1]!.aborted).toBe(false);

    resolveSwitchAttempt(createFourWayReadsStub(coordToPt('R14')!));
    await switchAttemptPromise;
    expect(switchAdopt).not.toHaveBeenCalled();

    second.unmount();
    expect(deepSignals[1]!.aborted).toBe(true);
  });
});
