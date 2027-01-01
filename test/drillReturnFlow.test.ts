import React, { useRef, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { BoardDemoInstruction, MoveFactSheet, PlayerColor } from '../shared/types';
import { BoardScoringOverlay } from '../src/components/BoardScoringOverlay';
import { CoachPanel, resolveCoachFactSummaryZh } from '../src/components/CoachPanel';
import {
  buildSolvedBriefDetailQuestion,
  GameTableView,
  shouldAutoFlashWhisperSpotlight,
} from '../src/components/GameTableView';
import { MistakeRetryCard, MistakeSolvedBriefCard } from '../src/components/MistakeRetryCard';
import { BLACK, Board19, coordToPt, PASS, WHITE } from '../src/core/board19';
import {
  buildDrillStateFromMistake,
  buildLiveMistakeSession,
  buildLiveMistakeSolvedBrief,
  type DrillSessionState,
  type LiveMistakeSolvedBrief,
  shouldKeepLiveSolvedBrief,
} from '../src/core/drillSession';
import type { FourWayReads19, PositionAnalysis19 } from '../src/core/explain19';
import type { EngineReadyStatus, KataGoClient19 } from '../src/engine/client';
import { buildDirectionHint19, buildFullExplanation19 } from '../src/core/progressiveHint19';
import type { AppRouteView, RecentGameEntry } from '../src/core/gameRouter';
import type { MistakeDrillItem } from '../src/core/mistakeBook';
import { buildSlideFromFactSheet19 } from '../src/core/presentation19';
import { GameTree19 } from '../src/core/sgf';
import type { ActiveScoringState, FactCacheEntry } from '../src/core/workbenchHelpers';
import { resolveQuestionTargetNode, useCoachActions } from '../src/hooks/useCoachActions';
import { useDrillSession } from '../src/hooks/useDrillSession';
import {
  type PresentationPlaybackState,
  usePresentationSlides,
} from '../src/hooks/usePresentationSlides';
import { useWorkbenchNavigation } from '../src/hooks/useWorkbenchNavigation';

function createSampleMistake(): MistakeDrillItem {
  return {
    id: 'g_test:3',
    gameId: 'g_test',
    gameTitle: '人机对弈 (15级)',
    moveNum: 3,
    mover: 'black',
    playerRankLabel: '15级',
    grade: 'mistake',
    gradeLabelZh: '恶手',
    playedCoord: 'D4',
    bestCoord: 'Q16',
    bestPv: ['Q16', 'D16', 'Q4'],
    playedPv: ['R14'],
    ptLoss: 5.5,
    tacticalTags: ['direction'],
    noteZh: '上方更大',
    createdAt: 1,
    updatedAt: 1,
    solvedCount: 0,
  };
}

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

function renderDrillTableView(
  drillState: DrillSessionState | null,
  opts?: {
    hasPrev?: boolean;
    hasNext?: boolean;
    activeView?: AppRouteView;
    studyMode?: boolean;
    currentDepth?: number;
    liveSolvedBrief?: LiveMistakeSolvedBrief | null;
    activeFact?: MoveFactSheet | null;
  },
): string {
  const board = new Board19();
  const sampleItem = createSampleMistake();
  const noop = () => {};
  return renderToStaticMarkup(
    React.createElement(GameTableView, {
      game: {
        gameId: 'g_test',
        gameTitle: '人机对弈 (15级)',
        currentKyu: 15,
        studyMode: opts?.studyMode ?? true,
        opponentMode: 'ai',
        playerColor: 'black',
        playerNumColor: BLACK,
      },
      board: {
        currentBoard: board,
        currentDepth: opts?.currentDepth ?? 2,
        currentMove: PASS,
        currentMoveIsPass: false,
        currentMoveColor: 0,
        hasChildren: true,
        hasParent: true,
        hasSetup: false,
        totalMainLineMoves: 4,
        isPlayFinished: false,
        isCountingConfirm: false,
        aiThinking: false,
        engineReady: true,
        canHumanPlayNow: true,
      },
      boardActions: {
        onPlayPoint: noop,
        onJumpMoveNumber: noop,
        onStepBy: noop,
        onUndo: noop,
        onHint: noop,
        onPass: noop,
        onChangeKyu: noop,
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
        onChangeSelectedPoints: noop,
        onToggleAnnotateMode: noop,
        onClearSelection: noop,
        onExitAnnotateMode: noop,
        onExitDemoPreview: noop,
      },
      setup: {
        draft: null,
        previewBoard: null,
        stoneCounts: { black: 0, white: 0 },
      },
      setupActions: {
        onEnter: noop,
        onChangeTool: noop,
        onChangeToPlay: noop,
        onClearStones: noop,
        onCancel: noop,
        onCommit: noop,
      },
      tacticalOverlay: null,
      tacticalActions: {
        onSelectOption: noop,
        onHighlightStep: noop,
        onCommitMove: noop,
        onUndoAndPlayBest: noop,
        onClose: noop,
        onOpenCurrentReview: noop,
      },
      presentation: {
        state: null,
        activeBranch: null,
        activeSlideMoveNum: null,
      },
      presentationActions: {
        onSelectStep: noop,
        onToggleBranch: noop,
      },
      scoring: {
        scoringState: null,
        judgmentOpen: false,
        judgmentData: null,
        judgmentLoading: false,
      },
      scoringActions: {
        onToggleJudgment: noop,
        onDismissJudgment: noop,
        onEnterCountingFromJudgment: noop,
        onToggleDeadStoneChain: noop,
        onConfirmManualScore: noop,
        onCancelConfirmScore: noop,
        onCloseScoringOverlay: noop,
        onToggleScoringOverlay: noop,
        onRequestManualCounting: noop,
        onRequestResign: noop,
      },
      drill: {
        state: drillState,
        displayBoard: drillState ? board : null,
        displayLastMove: PASS,
        liveSolvedBrief: opts?.liveSolvedBrief ?? null,
        unsolvedMistakeCount: 2,
        prevMistake: opts?.hasPrev ? sampleItem : null,
        nextMistake: opts?.hasNext ? sampleItem : null,
      },
      drillActions: {
        onOpenMistake: noop,
        onBackToBook: noop,
        onRetry: noop,
        onPlaySolution: noop,
        onReturnFromDrill: noop,
        onStartDrill: noop,
        onPracticeActiveTacticalMove: noop,
        onDismissLiveSolvedBrief: noop,
      },
      coach: {
        drawerOpen: false,
        connected: false,
        llmConfigured: false,
        messages: [],
        activeFact: opts?.activeFact ?? null,
        keyMoments: [],
        winrateCurve: [],
        analyzingMove: false,
        reviewTask: null,
        runningToolLabel: null,
      },
      coachActions: {
        onSetDrawerOpen: noop,
        onDismissReviewError: noop,
        onOpenLatestFactPresentation: noop,
        onOpenMomentSlide: noop,
        onOpenMovePresentation: noop,
        onOpenMessagePresentation: noop,
        onAskMoveWhy: noop,
        onRequestGameSummary: noop,
        onJumpToNode: noop,
        onJumpToMoveNumber: noop,
        onSpotlightCoord: noop,
        onSendQuestion: noop,
      },
      speech: {
        supported: false,
        autoSpeak: false,
        speakingId: null,
        onToggleAutoSpeak: noop,
        onSpeakMessage: noop,
        onStopSpeaking: noop,
      },
      preferences: {
        themeMode: 'night',
        soundEnabled: true,
        boardPerspective: 'pedestal',
        confirmTap: false,
        showLiberties: false,
      },
      preferenceActions: {
        onToggleTheme: noop,
        onToggleSound: noop,
        onToggleBoardPerspective: noop,
      },
      navigation: {
        onBackHome: noop,
        onSwitchPlay: noop,
        onContinuePlay: noop,
        onSwitchReview: noop,
        onExportSgf: noop,
        onImportSgfClick: noop,
        onOpenPhotoImport: noop,
        onShareLink: noop,
        onOpenNewGame: noop,
        onOpenSettings: noop,
      },
    }),
  );
}

describe('drill return flow', () => {
  it('GameTableView 按错题来源区分返回入口与渐进式试改阶段（无提前揭晓按钮）', () => {
    const baseDrill = buildDrillStateFromMistake(createSampleMistake(), 'n_2');

    const playTryingHtml = renderDrillTableView({
      ...baseDrill,
      returnTo: { view: 'play', nodeId: 'n_4', moveNum: 4 },
    });
    expect(playTryingHtml).toContain('破局');
    expect(playTryingHtml).toContain('第 3 手');
    expect(playTryingHtml).toContain('回对局');
    expect(playTryingHtml).not.toContain('错题集');
    expect(playTryingHtml).toContain('自主思考');
    expect(playTryingHtml).not.toContain('揭晓变化');
    expect(playTryingHtml).not.toContain('>提示<');
    expect(playTryingHtml).not.toContain('Q16');

    const hintHint = buildDirectionHint19({
      beforeBoard: new Board19(),
      expectedCoord: 'Q16',
      playedCoord: 'D4',
    });
    const directionTryingHtml = renderDrillTableView({
      ...baseDrill,
      wrongAttemptCount: 3,
      hintLevel: 1,
      triedCoords: ['E4', 'F4', 'G4'],
      directionHint: hintHint,
      returnTo: { view: 'play', nodeId: 'n_4', moveNum: 4 },
    });
    expect(directionTryingHtml).toContain('方向提示已开启');
    expect(directionTryingHtml).toContain('右上角');
    expect(directionTryingHtml).not.toContain('Q16');

    const liveTryingHtml = renderDrillTableView(
      buildLiveMistakeSession({
        gameId: 'g_test',
        gameTitle: '人机对弈 (15级)',
        mistakeNodeId: 'n_3',
        parentNodeId: 'n_2',
        fact: createSampleFact('n_2'),
      }),
    );
    expect(liveTryingHtml).toContain('警策');
    expect(liveTryingHtml).toContain('保留原手继续');
    expect(liveTryingHtml).not.toContain('R4');

    const reviewRevealedHtml = renderDrillTableView({
      ...baseDrill,
      status: 'revealed',
      returnTo: { view: 'review', nodeId: 'n_3', moveNum: 3 },
    });
    expect(reviewRevealedHtml).toContain('回复盘');
    expect(reviewRevealedHtml).toContain('正解 Q16');
    expect(reviewRevealedHtml).toContain('正解 1–5');
    expect(reviewRevealedHtml).toContain('重做');

    const bookSolvedHtml = renderDrillTableView(
      { ...baseDrill, status: 'solved', solvedCoord: 'Q16', solvedQuality: 'best' },
      { hasPrev: true, hasNext: true },
    );
    expect(bookSolvedHtml).toContain('错题集');
    expect(bookSolvedHtml).toContain('正中最佳一选');
    expect(bookSolvedHtml).toContain('下一关 (2)');
    expect(bookSolvedHtml).not.toContain('已找到最佳一选');
    expect(bookSolvedHtml).not.toContain('已找到稳健好手');

    const solvedCardHtml = renderToStaticMarkup(
      React.createElement(MistakeRetryCard, {
        drillState: {
          ...baseDrill,
          status: 'solved',
          solvedCoord: 'Q16',
          solvedQuality: 'best',
          feedback: '漂亮，小光！Q16 正是全局最佳一选',
        },
        unsolvedMistakeCount: 2,
        hasNextDrill: true,
        onViewSolution: () => {},
        onRetryDrill: () => {},
        onNextDrill: () => {},
      }),
    );
    expect(solvedCardHtml).toContain('漂亮，小光！Q16 正是全局最佳一选');
    expect(solvedCardHtml).not.toContain('已找到最佳一选');
    expect(solvedCardHtml).not.toContain('已找到稳健好手');

    // 回归：错题闯关 revealed 态关闭 overlay 后，MistakeRetryCard 仍保留正解/重做/下一关按钮
    const revealedCardHtml = renderToStaticMarkup(
      React.createElement(MistakeRetryCard, {
        drillState: { ...baseDrill, status: 'revealed', wrongAttemptCount: 7, hintLevel: 2 },
        unsolvedMistakeCount: 2,
        hasNextDrill: true,
        onViewSolution: () => {},
        onRetryDrill: () => {},
        onNextDrill: () => {},
      }),
    );
    expect(revealedCardHtml).toContain('已揭晓正解 Q16');
    expect(revealedCardHtml).toContain('正解 1–5');
    expect(revealedCardHtml).toContain('重做');
    expect(revealedCardHtml).toContain('下一关 (2)');

    // 回归：CoachPanel 在 hideLatestFactSolution=true 且传入 hideSolutionMoveNum 时遮蔽同手历史讲评
    const maskedCoachHtml = renderToStaticMarkup(
      React.createElement(CoachPanel, {
        connected: false,
        llmConfigured: false,
        messages: [
          {
            id: 'm1',
            gameId: 'g_test',
            nodeId: 'n_3',
            moveNum: 3,
            role: 'assistant',
            content: '第 3 手应当改下 Q16 抢占右上角大场',
            status: 'done',
            createdAt: 1,
          },
        ],
        latestFact: createSampleFact('n_2'),
        keyMoments: [],
        winrateCurve: [],
        currentMoveNum: 3,
        totalMoves: 4,
        playerColor: 'black',
        activeSpotlightCoord: null,
        presentationOpen: false,
        activeSlideMoveNum: null,
        analyzingMove: false,
        reviewTask: null,
        runningToolLabel: null,
        speechSupported: false,
        autoSpeak: false,
        speakingId: null,
        annotateMode: false,
        selectionContext: null,
        hideLatestFactSolution: true,
        hideSolutionMoveNum: 3,
        onDismissReviewError: () => {},
        onToggleAnnotateMode: () => {},
        onClearSelection: () => {},
        onToggleAutoSpeak: () => {},
        onSpeakMessage: () => {},
        onStopSpeaking: () => {},
        onStartDrill: () => {},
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
      }),
    );
    expect(maskedCoachHtml).not.toContain('Q16');
    expect(maskedCoachHtml).toContain('该手正在自主试改中');
  });

  it('BoardScoringOverlay 在引擎未就绪走粗估兜底时展示「初估」，引擎就绪时展示胜率', () => {
    const baseJudgment = {
      moveNum: 24,
      blackEst: 42,
      whiteEst: 38,
      firmBlackTerritory: 24,
      firmWhiteTerritory: 20,
      komi: 7.5,
      bonus: 0,
      boardDiff: 4,
      netLead: -3.5,
      leader: WHITE,
      blackWinratePct: 46,
      headlineZh: '白棋稍优约 3.5 目',
      blackOwnership: new Float32Array(361),
      deadStones: new Set<number>(),
    };

    const roughHtml = renderToStaticMarkup(
      React.createElement(BoardScoringOverlay, {
        mode: 'judgment',
        playerNumColor: BLACK,
        headlineZh: baseJudgment.headlineZh,
        judgment: { ...baseJudgment, fromEngine: false },
        onClose: () => {},
      }),
    );
    expect(roughHtml).toContain('初估');
    expect(roughHtml).not.toContain('黑 46%');

    const engineHtml = renderToStaticMarkup(
      React.createElement(BoardScoringOverlay, {
        mode: 'judgment',
        playerNumColor: BLACK,
        headlineZh: baseJudgment.headlineZh,
        judgment: { ...baseJudgment, fromEngine: true },
        onClose: () => {},
      }),
    );
    expect(engineHtml).toContain('黑 46%');
    expect(engineHtml).not.toContain('初估');
  });

  it('验证 0→3 方向提示→7 揭晓完整原因状态机（重复点与原错手不计次）', async () => {
    const tree = new GameTree19({ komi: 7.5 });
    tree.play(coordToPt('D4')!); // n_1
    tree.play(coordToPt('Q16')!); // n_2
    const move3 = tree.play(coordToPt('D16')!)!; // n_3 (错手)
    const move2 = move3.parent!;

    const fact = { ...createSampleFact(move2.id), playedCoord: 'D16' };
    const noop = () => {};
    let revealedCount = 0;
    let lastRevealed: DrillSessionState | null = null;
    let drillHolder: ReturnType<typeof useDrillSession> | null = null;
    let currentDrillState: DrillSessionState | null = null;

    const hookSlots: unknown[] = [];
    let slotCursor = 0;
    const render = () => {
      slotCursor = 0;
      const origInternals = (
        React as unknown as {
          __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: {
            H: Record<string, unknown> | null;
          };
        }
      ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
      const prevDispatcher = origInternals.H;
      origInternals.H = {
        useState: <T,>(init: T | (() => T)) => {
          const idx = slotCursor++;
          if (!(idx in hookSlots)) {
            hookSlots[idx] = typeof init === 'function' ? (init as () => T)() : init;
          }
          const setState = (next: T | ((prev: T) => T)) => {
            hookSlots[idx] =
              typeof next === 'function'
                ? (next as (prev: T) => T)(hookSlots[idx] as T)
                : next;
          };
          return [hookSlots[idx] as T, setState];
        },
        useCallback: <T,>(cb: T) => {
          slotCursor++;
          return cb;
        },
        useMemo: <T,>(factory: () => T) => {
          slotCursor++;
          return factory();
        },
        useRef: <T,>(init: T) => {
          const idx = slotCursor++;
          if (!(idx in hookSlots)) hookSlots[idx] = { current: init };
          return hookSlots[idx] as { current: T };
        },
        useEffect: () => {
          slotCursor++;
        },
      };
      try {
        drillHolder = useDrillSession({
          initialDrillState: buildLiveMistakeSession({
            gameId: 'g_prog',
            gameTitle: '人机对弈 (15级)',
            mistakeNodeId: move3.id,
            parentNodeId: move2.id,
            fact,
          }),
          mistakes: [],
          setMistakes: noop,
          treeRef: { current: tree },
          gameId: 'g_prog',
          activeView: 'play',
          studyMode: false,
          activeFact: fact,
          factsMapRef: { current: new Map() },
          presentationState: null,
          currentKyuRef: { current: 15 },
          abortAiInFlight: noop,
          bumpTree: noop,
          getCurrentGameTitle: () => '人机对弈 (15级)',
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
        });
        currentDrillState = drillHolder.drillState;
      } finally {
        origInternals.H = prevDispatcher;
      }
    };

    render();
    expect(currentDrillState!.wrongAttemptCount).toBe(0);
    expect(currentDrillState!.directionHint).toBeUndefined();

    // 点回原错手 D16：不计次
    await drillHolder!.handleDrillPlayPoint(coordToPt('D16')!);
    render();
    expect(currentDrillState!.wrongAttemptCount).toBe(0);

    // 错试 1 遍：C3
    await drillHolder!.handleDrillPlayPoint(coordToPt('C3')!);
    render();
    expect(currentDrillState!.wrongAttemptCount).toBe(1);
    expect(currentDrillState!.hintLevel).toBe(0);
    expect(currentDrillState!.directionHint).toBeUndefined();

    // 重复点 C3：不计次
    await drillHolder!.handleDrillPlayPoint(coordToPt('C3')!);
    render();
    expect(currentDrillState!.wrongAttemptCount).toBe(1);

    // 错试 2 遍：C4
    await drillHolder!.handleDrillPlayPoint(coordToPt('C4')!);
    render();
    expect(currentDrillState!.wrongAttemptCount).toBe(2);
    expect(currentDrillState!.hintLevel).toBe(0);

    // 错试 3 遍：C5 -> 自动解锁方向提示（右下角），不揭晓答案
    await drillHolder!.handleDrillPlayPoint(coordToPt('C5')!);
    render();
    expect(currentDrillState!.wrongAttemptCount).toBe(3);
    expect(currentDrillState!.hintLevel).toBe(1);
    expect(currentDrillState!.status).toBe('trying');
    expect(currentDrillState!.directionHint).toBeDefined();
    expect(currentDrillState!.directionHint!.regionZh).toBe('右下角');
    expect(revealedCount).toBe(0);

    // 错试 4~6 遍
    for (const c of ['C6', 'C7', 'C8']) {
      await drillHolder!.handleDrillPlayPoint(coordToPt(c)!);
      render();
    }
    expect(currentDrillState!.wrongAttemptCount).toBe(6);
    expect(currentDrillState!.status).toBe('trying');
    expect(revealedCount).toBe(0);

    // 错试 7 遍：C9 -> 自动揭晓正解与完整原因说明并触发 overlay
    await drillHolder!.handleDrillPlayPoint(coordToPt('C9')!);
    render();
    expect(currentDrillState!.wrongAttemptCount).toBe(7);
    expect(currentDrillState!.hintLevel).toBe(2);
    expect(currentDrillState!.status).toBe('revealed');
    expect(currentDrillState!.explanation).toBeDefined();
    expect(currentDrillState!.explanation!.summaryZh).toContain('R4');
    expect(revealedCount).toBe(1);
    expect(lastRevealed!.status).toBe('revealed');

    // 回归：若深算将已试过的 C3 修正为当前 expectedCoord，重新点击 C3 应放行判对而不被重复去重拦下
    drillHolder!.setDrillState({
      ...currentDrillState!,
      status: 'trying',
      expectedCoord: 'C3',
      triedCoords: ['C3'],
      wrongAttemptCount: 1,
    });
    render();
    await drillHolder!.handleDrillPlayPoint(coordToPt('C3')!);
    render();
    expect(currentDrillState!.status).toBe('solved');
    expect(currentDrillState!.solvedCoord).toBe('C3');
    expect(currentDrillState!.solvedQuality).toBe('best');
  });

  it('串联对弈进错题、远端推演防清空、原位返回对局以及复盘续弈/切换对弈语义', () => {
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

    // 使用最小 Hook 驱动器按真实渲染周期执行 useDrillSession / usePresentationSlides / useWorkbenchNavigation
    interface HarnessHandle {
      drill: ReturnType<typeof useDrillSession>;
      presentation: ReturnType<typeof usePresentationSlides>;
      nav: ReturnType<typeof useWorkbenchNavigation>;
      receiveRemoteDemo: (demo: BoardDemoInstruction) => void;
      getView: () => AppRouteView;
      getActiveFact: () => MoveFactSheet | null;
      getPresentationState: () => PresentationPlaybackState | null;
      getTreeNodeId: () => string;
      getTreeDepth: () => number;
    }

    const factsMap = new Map<string, FactCacheEntry>([[move3.id, { fact, bestPrior: 0.2, isDeep: true }]]);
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

    const state = {
      activeView: 'play' as AppRouteView,
      gameId: 'g_test',
      playerColor: 'black' as PlayerColor,
      boardVersion: 0,
      activeFact: fact as MoveFactSheet | null,
      drillState: null as DrillSessionState | null,
      presentationState: null as PresentationPlaybackState | null,
      scoringState: null as ActiveScoringState | null,
      judgmentOpen: false,
      recentGames: [] as RecentGameEntry[],
    };

    let captured: HarnessHandle | null = null;
    const makeSetter =
      <K extends keyof typeof state>(key: K) =>
      (next: (typeof state)[K] | ((prev: (typeof state)[K]) => (typeof state)[K])) => {
        state[key] =
          typeof next === 'function'
            ? (next as (prev: (typeof state)[K]) => (typeof state)[K])(state[key])
            : next;
      };

    // 通过轻量 render 函数验证实际 hook 源码的回调行为（配合 React Dispatcher 替身）
    const hookSlots: unknown[] = [];
    let slotCursor = 0;
    const mountOrUpdate = (fn: () => void) => {
      slotCursor = 0;
      const origInternals = (
        React as unknown as {
          __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: {
            H: Record<string, unknown> | null;
          };
        }
      ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
      const prevDispatcher = origInternals.H;
      origInternals.H = {
        useState: <T,>(init: T | (() => T)) => {
          const idx = slotCursor++;
          if (!(idx in hookSlots)) {
            hookSlots[idx] = typeof init === 'function' ? (init as () => T)() : init;
          }
          const setState = (next: T | ((prev: T) => T)) => {
            hookSlots[idx] =
              typeof next === 'function'
                ? (next as (prev: T) => T)(hookSlots[idx] as T)
                : next;
          };
          return [hookSlots[idx] as T, setState];
        },
        useCallback: <T,>(cb: T) => {
          slotCursor++;
          return cb;
        },
        useMemo: <T,>(factory: () => T) => {
          slotCursor++;
          return factory();
        },
        useRef: <T,>(init: T) => {
          const idx = slotCursor++;
          if (!(idx in hookSlots)) {
            hookSlots[idx] = { current: init };
          }
          return hookSlots[idx] as { current: T };
        },
        useEffect: () => {
          slotCursor++;
        },
      };
      try {
        fn();
      } finally {
        origInternals.H = prevDispatcher;
      }
    };

    const noop = () => {};
    const drillStateRef = { current: null as DrillSessionState | null };
    const presentationSlotRef = { current: null as PresentationPlaybackState | null };

    const renderHarness = () => {
      mountOrUpdate(() => {
        const [activeView, setActiveView] = useState<AppRouteView>(state.activeView);
        const [activeFact, setActiveFact] = useState<MoveFactSheet | null>(state.activeFact);
        const [, setBoardVersion] = useState(0);
        const bumpTree = () => setBoardVersion((v) => v + 1);
        studyModeRef.current = activeView === 'review';

        const drillStateHolder = useRef<DrillSessionState | null>(null);
        const setDrillStateProxy = (
          next: DrillSessionState | null | ((prev: DrillSessionState | null) => DrillSessionState | null),
        ) => {
          const resolved =
            typeof next === 'function' ? next(drillStateHolder.current) : next;
          drillStateHolder.current = resolved;
          drillStateRef.current = resolved;
          state.drillState = resolved;
        };

        const presentation = usePresentationSlides({
          treeRef,
          keyMomentsRef,
          factsMapRef,
          studyModeRef,
          evaluateMoveNodeRef,
          engineReady: null,
          studyMode: activeView === 'review',
          gameId: state.gameId,
          activeFact,
          bumpTree,
          setActiveView,
          setBoardDemo: noop,
          setSpotlightCoord: noop,
          setAnnotateMode: noop,
          onBeforeLaunch: (keepDrill) => {
            if (!keepDrill) setDrillStateProxy(null);
          },
        });
        presentationSlotRef.current = presentation.presentationState;

        const drill = useDrillSession({
          initialDrillState: null,
          mistakes: [],
          setMistakes: noop,
          treeRef,
          gameId: state.gameId,
          activeView,
          studyMode: activeView === 'review',
          activeFact,
          factsMapRef,
          presentationState: presentation.presentationState,
          currentKyuRef,
          abortAiInFlight: noop,
          bumpTree,
          getCurrentGameTitle: () => '人机对弈 (15级)',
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
        drillStateHolder.current = drill.drillState;
        drillStateRef.current = drill.drillState;

        const nav = useWorkbenchNavigation({
          treeRef,
          gameId: state.gameId,
          activeView,
          isWorkbenchView: true,
          boardVersion: state.boardVersion,
          playerColor: state.playerColor,
          opponentMode: 'ai',
          setOpponentMode: noop,
          setupDraft: null,
          setSetupDraft: noop,
          currentKyu: 15,
          recentGames: state.recentGames,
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
          scoringState: state.scoringState,
          setScoringState: makeSetter('scoringState'),
          judgmentOpen: state.judgmentOpen,
          setJudgmentOpen: makeSetter('judgmentOpen'),
          resetJudgmentForGameSwitch: noop,
          abortAiInFlight: noop,
          clearBoardOverlays: () => presentation.setPresentationState(null),
          bumpTree,
          getCurrentGameTitle: () => '人机对弈 (15级)',
          handleStartNewGame: noop,
          setActiveView,
          setGameId: makeSetter('gameId'),
          setPlayerColor: makeSetter('playerColor'),
          setActiveFact,
          setKeyMoments: noop,
          setWinrateCurve: noop,
          setBoardDemo: noop,
          setSelectedPoints: noop,
          setAnnotateMode: noop,
          setMobileNavOpen: noop,
          setReviewTask: noop,
          setRecentGames: makeSetter('recentGames'),
        });

        captured = {
          drill,
          presentation,
          nav,
          receiveRemoteDemo: (demo) => {
            if (drillStateRef.current) return;
            presentation.openDemoAsPresentation(demo);
          },
          getView: () => activeView,
          getActiveFact: () => activeFact,
          getPresentationState: () => presentationSlotRef.current,
          getTreeNodeId: () => treeRef.current.current.id,
          getTreeDepth: () => treeRef.current.current.depth,
        };
      });
    };

    // 1. 初始在对弈第 4 手（AI 刚应手 n_4），打开第 3 手本地推演
    renderHarness();
    expect(captured!.getView()).toBe('play');
    expect(captured!.getTreeNodeId()).toBe(move4.id);
    expect(captured!.getTreeDepth()).toBe(4);

    captured!.presentation.launchPresentationSlides([localSlide!], 0);
    renderHarness();
    expect(captured!.getPresentationState()).not.toBeNull();

    // 2. 点击「自己试一下」进入练题，returnTo 应记录 n_4（depth 4）且盘面退至 n_2（depth 2）
    captured!.drill.handlePracticeActivePresentationSlide();
    renderHarness();
    expect(captured!.drill.drillState?.returnTo).toEqual({
      view: 'play',
      nodeId: move4.id,
      moveNum: 4,
    });
    expect(captured!.getView()).toBe('review');
    expect(captured!.getTreeNodeId()).toBe(move2.id);
    expect(captured!.getTreeDepth()).toBe(2);

    // 3. P1 回归：练题途中远端推演到达，不得清空 drillState / returnTo
    captured!.receiveRemoteDemo({
      fromNodeId: move2.id,
      moves: ['Q16', 'D16'],
      highlights: [{ coord: 'Q16', tone: 'good', label: '推荐' }],
    });
    renderHarness();
    expect(captured!.drill.drillState?.returnTo).toEqual({
      view: 'play',
      nodeId: move4.id,
      moveNum: 4,
    });
    expect(captured!.getPresentationState()).toBeNull();

    // 4. 点击「返回对局 / 返回继续对弈」，视图回到 play、棋盘恢复 n_4、activeFact 回退至 n_3 缓存
    captured!.drill.handleReturnFromDrill();
    renderHarness();
    expect(captured!.drill.drillState).toBeNull();
    expect(captured!.getView()).toBe('play');
    expect(captured!.getTreeNodeId()).toBe(move4.id);
    expect(captured!.getTreeDepth()).toBe(4);
    expect(captured!.getActiveFact()).toBe(fact);

    // 5. 同局复盘停在第 2 手：keepCurrentNode: true（续弈）保持第 2 手；默认切换对弈回到主线末尾第 4 手
    captured!.nav.openBoardRoute({
      view: 'review',
      targetGameId: 'g_test',
      moveNum: 2,
      pushUrl: false,
    });
    renderHarness();
    expect(captured!.getView()).toBe('review');
    expect(captured!.getTreeDepth()).toBe(2);

    captured!.nav.openBoardRoute({
      view: 'play',
      targetGameId: 'g_test',
      keepCurrentNode: true,
      pushUrl: false,
    });
    renderHarness();
    expect(captured!.getView()).toBe('play');
    expect(captured!.getTreeDepth()).toBe(2);

    captured!.nav.openBoardRoute({
      view: 'review',
      targetGameId: 'g_test',
      moveNum: 2,
      pushUrl: false,
    });
    renderHarness();
    captured!.nav.openBoardRoute({
      view: 'play',
      targetGameId: 'g_test',
      pushUrl: false,
    });
    renderHarness();
    expect(captured!.getView()).toBe('play');
    expect(captured!.getTreeNodeId()).toBe(move4.id);
    expect(captured!.getTreeDepth()).toBe(4);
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
      const tree = new GameTree19({ komi: 7.5 });
      tree.play(coordToPt('D4')!); // n_1
      tree.play(coordToPt('Q16')!); // n_2
      const move3 = tree.play(coordToPt('D16')!)!; // n_3 (错手)
      const move2 = move3.parent!;

      const fact = { ...createSampleFact(move2.id), playedCoord: 'D16' };
      const noop = () => {};
      const adopted: Array<{ parentNodeId: string; pt: number; isFromReveal: boolean }> = [];
      const solvedBriefs: LiveMistakeSolvedBrief[] = [];
      let setMistakesCalls = 0;
      let analyzeFourWayCalls = 0;
      let drillHolder: ReturnType<typeof useDrillSession> | null = null;
      let currentDrillState: DrillSessionState | null = null;

      const engineReadyStub: EngineReadyStatus | null = options.withEngineStub
        ? { backend: 'wasm', mainModelName: 'stub', humanModelName: null }
        : null;
      const engineStub: Pick<KataGoClient19, 'analyzeFourWay'> = {
        analyzeFourWay: (_recipe, tryMove) => {
          analyzeFourWayCalls += 1;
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
          const reads: FourWayReads19 = { before, after };
          return { id: 'stub_4way', promise: Promise.resolve(reads) };
        },
      };

      const hookSlots: unknown[] = [];
      let slotCursor = 0;
      const render = () => {
        slotCursor = 0;
        const origInternals = (
          React as unknown as {
            __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: {
              H: Record<string, unknown> | null;
            };
          }
        ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
        const prevDispatcher = origInternals.H;
        origInternals.H = {
          useState: <T,>(init: T | (() => T)) => {
            const idx = slotCursor++;
            if (!(idx in hookSlots)) {
              hookSlots[idx] = typeof init === 'function' ? (init as () => T)() : init;
            }
            const setState = (next: T | ((prev: T) => T)) => {
              hookSlots[idx] =
                typeof next === 'function'
                  ? (next as (prev: T) => T)(hookSlots[idx] as T)
                  : next;
            };
            return [hookSlots[idx] as T, setState];
          },
          useCallback: <T,>(cb: T) => {
            slotCursor++;
            return cb;
          },
          useMemo: <T,>(factory: () => T) => {
            slotCursor++;
            return factory();
          },
          useRef: <T,>(init: T) => {
            const idx = slotCursor++;
            if (!(idx in hookSlots)) hookSlots[idx] = { current: init };
            return hookSlots[idx] as { current: T };
          },
          useEffect: () => {
            slotCursor++;
          },
        };
        try {
          drillHolder = useDrillSession({
            initialDrillState: {
              ...buildLiveMistakeSession({
                gameId: 'g_direct',
                gameTitle: '人机对弈 (15级)',
                mistakeNodeId: move3.id,
                parentNodeId: move2.id,
                fact,
              }),
              topCoords: options.topCoords,
            },
            mistakes: [],
            setMistakes: () => {
              setMistakesCalls += 1;
            },
            treeRef: { current: tree },
            engineRef: options.withEngineStub
              ? { current: engineStub as unknown as KataGoClient19 }
              : undefined,
            engineReady: engineReadyStub,
            gameId: 'g_direct',
            activeView: 'play',
            studyMode: false,
            activeFact: fact,
            factsMapRef: { current: new Map() },
            presentationState: null,
            currentKyuRef: { current: 15 },
            abortAiInFlight: noop,
            bumpTree: noop,
            getCurrentGameTitle: () => '人机对弈 (15级)',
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
          });
          currentDrillState = drillHolder.drillState;
        } finally {
          origInternals.H = prevDispatcher;
        }
      };

      render();
      await drillHolder!.handleDrillPlayPoint(coordToPt(options.tryCoord)!);
      render();

      expect(analyzeFourWayCalls).toBe(options.expectedAnalyzeCalls);
      expect(adopted).toEqual([
        {
          parentNodeId: move2.id,
          pt: coordToPt(options.tryCoord)!,
          isFromReveal: false,
        },
      ]);
      if (options.expectedAccepted) {
        expect(currentDrillState).toBeNull();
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
        expect(currentDrillState).not.toBeNull();
        expect(currentDrillState!.status).toBe('trying');
        expect(currentDrillState!.evaluatingAttempt).toBe(false);
        expect(setMistakesCalls).toBe(0);
        expect(solvedBriefs).toHaveLength(0);
      }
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

  it('live_mistake 揭晓态点击“请佐为细讲”时保留试改会话，不清空 drillState 也不覆写揭晓卡', async () => {
    const tree = new GameTree19({ komi: 7.5 });
    tree.play(coordToPt('D4')!); // n_1
    tree.play(coordToPt('Q16')!); // n_2
    const mistakeNode = tree.play(coordToPt('D16')!)!; // n_3 (黑错手)
    const parentNode = mistakeNode.parent!;

    const fact = {
      ...createSampleFact(parentNode.id),
      moveNum: 3,
      playedCoord: 'D16',
    };
    const liveDrill = buildLiveMistakeSession({
      gameId: 'g_live',
      gameTitle: '人机对弈 (15级)',
      mistakeNodeId: mistakeNode.id,
      parentNodeId: parentNode.id,
      fact,
    });
    liveDrill.status = 'revealed';

    let clearDrillCalls = 0;
    let launchSlidesCalls = 0;
    let openDemoCalls = 0;
    const askedPayloads: Array<{ nodeId: string; moveNum: number }> = [];
    const noop = () => {};
    let coachHolder: ReturnType<typeof useCoachActions> | null = null;

    const factsMap = new Map<string, FactCacheEntry>([
      [mistakeNode.id, { fact, bestPrior: 0.4, isDeep: true }],
    ]);

    const origInternals = (
      React as unknown as {
        __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: {
          H: Record<string, unknown> | null;
        };
      }
    ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
    const prevDispatcher = origInternals.H;
    origInternals.H = {
      useCallback: <T,>(cb: T) => cb,
      useRef: <T,>(init: T) => ({ current: init }),
    };

    try {
      coachHolder = useCoachActions({
        treeRef: { current: tree },
        engineRef: { current: null },
        engineReady: null,
        engineError: null,
        gameId: 'g_live',
        studyMode: false,
        opponentMode: 'ai',
        opponentModeRef: { current: 'ai' },
        playerNumColor: BLACK,
        activeFact: fact,
        selectedPoints: [],
        factsMapRef: { current: factsMap },
        keyMomentsRef: { current: [] },
        drillStateRef: { current: liveDrill },
        currentKyuRef: { current: 15 },
        studyModeRef: { current: false },
        playerColorRef: { current: 'black' },
        getCurrentGameTitle: () => '人机对弈 (15级)',
        askCoach: (args) => {
          askedPayloads.push({ nodeId: args.nodeId, moveNum: args.moveNum });
          return false; // 走离线兜底，同时验证离线分支也不调用 openDemoAsPresentation 覆写揭晓卡
        },
        setMessages: noop,
        setActiveFact: noop,
        setKeyMoments: noop,
        setWinrateCurve: noop,
        setMistakes: noop,
        setReviewTask: noop,
        setAnalyzingMove: noop,
        setAnnotateMode: noop,
        onClearDrill: () => {
          clearDrillCalls += 1;
        },
        setScoringState: noop,
        showToast: noop,
        bumpTree: noop,
        launchPresentationSlides: () => {
          launchSlidesCalls += 1;
        },
        openDemoAsPresentation: () => {
          openDemoCalls += 1;
        },
      });
    } finally {
      origInternals.H = prevDispatcher;
    }

    await coachHolder!.handleAskMoveWhy();

    expect(clearDrillCalls).toBe(0);
    expect(launchSlidesCalls).toBe(0);
    expect(openDemoCalls).toBe(0);
    expect(askedPayloads).toEqual([{ nodeId: mistakeNode.id, moveNum: 3 }]);
  });

  it('右侧破题简析卡完整展示原手病因/这手妙处/棋理要点，与坐镇条不重复，并在玩家落下一手时自动收起', () => {
    const fact = createSampleFact('n_128');
    const drill = buildLiveMistakeSession({
      gameId: 'g_live',
      gameTitle: '人机对弈 (15级)',
      mistakeNodeId: 'n_129',
      parentNodeId: 'n_128',
      fact: { ...fact, moveNum: 129, playedCoord: 'M8', bestCoord: 'O9' },
    });
    const explanation = buildFullExplanation19({
      moveNum: 129,
      playedCoord: 'M8',
      expectedCoord: 'O9',
      ptLoss: 6.2,
      gradeLabelZh: '严重失误',
      fact: { ...fact, moveNum: 129, playedCoord: 'M8', bestCoord: 'O9' },
    });

    const bestBrief = buildLiveMistakeSolvedBrief({
      drill,
      solvedCoord: 'O9',
      quality: 'best',
      explanation,
    });

    // 1. 生命周期自动收起边界
    expect(
      shouldKeepLiveSolvedBrief({
        brief: bestBrief,
        gameId: 'g_live',
        activeView: 'play',
        studyMode: false,
        currentDepth: 129,
        isHumanVsHuman: false,
      }),
    ).toBe(true);
    // AI 应第 130 手后仍保留，便于玩家阅读破题原因
    expect(
      shouldKeepLiveSolvedBrief({
        brief: bestBrief,
        gameId: 'g_live',
        activeView: 'play',
        studyMode: false,
        currentDepth: 130,
        isHumanVsHuman: false,
      }),
    ).toBe(true);
    // 玩家落第 131 手或悔棋至 128 手后自动收起
    expect(
      shouldKeepLiveSolvedBrief({
        brief: bestBrief,
        gameId: 'g_live',
        activeView: 'play',
        studyMode: false,
        currentDepth: 131,
        isHumanVsHuman: false,
      }),
    ).toBe(false);
    expect(
      shouldKeepLiveSolvedBrief({
        brief: bestBrief,
        gameId: 'g_live',
        activeView: 'play',
        studyMode: false,
        currentDepth: 128,
        isHumanVsHuman: false,
      }),
    ).toBe(false);
    // 双人对弈下对手落第 130 手即翻篇
    expect(
      shouldKeepLiveSolvedBrief({
        brief: bestBrief,
        gameId: 'g_live',
        activeView: 'play',
        studyMode: false,
        currentDepth: 130,
        isHumanVsHuman: true,
      }),
    ).toBe(false);
    // 进复盘或切局即收起
    expect(
      shouldKeepLiveSolvedBrief({
        brief: bestBrief,
        gameId: 'g_live',
        activeView: 'review',
        studyMode: true,
        currentDepth: 129,
        isHumanVsHuman: false,
      }),
    ).toBe(false);

    // 2. 独立卡片渲染：含一选亮点、原手为何吃亏、棋理要点、请佐为细讲与自动收起提示
    const briefHtml = renderToStaticMarkup(
      React.createElement(MistakeSolvedBriefCard, {
        brief: bestBrief,
        onAskCoachDetail: () => {},
        onClose: () => {},
      }),
    );
    expect(briefHtml).toContain('data-live-solved-brief="true"');
    expect(briefHtml).toContain('漂亮，小光！O9 正是最佳一选');
    expect(briefHtml).toContain('这手妙处');
    expect(briefHtml).toContain('原手为何吃亏');
    expect(briefHtml).toContain('棋理要点：');
    expect(briefHtml).toContain('请佐为细讲');
    expect(briefHtml).toContain('落下一手自动收起');

    // 3. 错题本答对态同步展示解析块（不再只给一句话贺词）
    const bookSolvedHtml = renderToStaticMarkup(
      React.createElement(MistakeRetryCard, {
        drillState: {
          ...drill,
          mode: 'book_drill',
          status: 'solved',
          solvedCoord: 'O9',
          solvedQuality: 'best',
          explanation,
          feedback: '漂亮，小光！O9 正是最佳一选',
        },
        unsolvedMistakeCount: 2,
        hasNextDrill: true,
        onViewSolution: () => {},
        onRetryDrill: () => {},
        onNextDrill: () => {},
      }),
    );
    expect(bookSolvedHtml).toContain('这手妙处');
    expect(bookSolvedHtml).toContain('原手为何吃亏');
    expect(bookSolvedHtml).toContain('棋理要点：');

    // 4. 整页 GameTableView 联动：右侧展示破题简析卡 + 佐为 praise 大背景，且下方坐镇条不重复刷同手简评
    const tableHtml = renderDrillTableView(null, {
      activeView: 'play',
      studyMode: false,
      currentDepth: 130,
      liveSolvedBrief: bestBrief,
      activeFact: {
        ...fact,
        moveNum: 129,
        grade: 'best',
        gradeLabelZh: '最佳选点',
        rootCauseZh: '打吃并可吃住对方 O8 的 1 子',
      },
    });
    expect(tableHtml).toContain('data-live-solved-brief="true"');
    expect(tableHtml).toContain('data-sai-spirit="rail_backdrop" data-tone="praise"');
    // 破题简析卡展示时，坐镇条退回静默伴弈态，不重复刷第 129 手截断简评
    expect(tableHtml).not.toContain('第129手 最佳选点');
  });

  it('细讲提问精准锚定目标手数，不误评 AI 应手；抽屉顶条优先展示核心病因且不对 AI 棋显示重练', () => {
    const tree = new GameTree19({ komi: 7.5 });
    tree.play(coordToPt('D4')!); // 1 黑
    tree.play(coordToPt('Q16')!); // 2 白
    const playerMove3 = tree.play(coordToPt('D15')!)!; // 3 黑（玩家刚改对的手）
    const aiReply4 = tree.play(coordToPt('F15')!)!; // 4 白（AI 紧接着应的手）

    // 1. 明确指定 targetMoveNum=3（破题卡点「请佐为细讲」），即使 AI 已落第 4 手也精准锚定第 3 手
    expect(
      resolveQuestionTargetNode({
        tree,
        targetMoveNum: 3,
        hasSelection: false,
        studyMode: false,
        opponentMode: 'ai',
        playerNumColor: BLACK,
      }).id,
    ).toBe(playerMove3.id);

    // 2. 人机实战无圈选自由提问，当前树尾是 AI 第 4 手时自动回退锚定玩家第 3 手
    expect(
      resolveQuestionTargetNode({
        tree,
        hasSelection: false,
        studyMode: false,
        opponentMode: 'ai',
        playerNumColor: BLACK,
      }).id,
    ).toBe(playerMove3.id);

    // 3. 圈选局部提问或复盘/双人模式保留当前最新局面节点
    expect(
      resolveQuestionTargetNode({
        tree,
        hasSelection: true,
        studyMode: false,
        opponentMode: 'ai',
        playerNumColor: BLACK,
      }).id,
    ).toBe(aiReply4.id);
    expect(
      resolveQuestionTargetNode({
        tree,
        hasSelection: false,
        studyMode: true,
        opponentMode: 'ai',
        playerNumColor: BLACK,
      }).id,
    ).toBe(aiReply4.id);

    // 4. 抽屉顶条摘要优先展示 rootCauseZh，不把「缓手 -3.6目」错配成正面提子动作；且不对 AI 的棋显示「重练」
    const aiInaccuracyFact: MoveFactSheet = {
      ...createSampleFact(playerMove3.id),
      moveNum: 4,
      mover: 'white',
      playedCoord: 'F15',
      bestCoord: 'E14',
      grade: 'inaccuracy',
      gradeLabelZh: '缓手',
      ptLoss: 3.6,
      rootCauseZh: '忽略左上角 E14 断点，被黑棋抢先反击（约亏 3.6 目）',
      tacticalNotesZh: ['提掉对方 1 颗棋子（位于 F14 一带）'],
    };
    expect(resolveCoachFactSummaryZh(aiInaccuracyFact)).toBe(
      '忽略左上角 E14 断点，被黑棋抢先反击（约亏 3.6 目）。',
    );

    const noop = () => {};
    const aiFactHtml = renderToStaticMarkup(
      React.createElement(CoachPanel, {
        embedded: true,
        hideHeader: true,
        connected: true,
        llmConfigured: true,
        messages: [],
        latestFact: aiInaccuracyFact,
        keyMoments: [],
        winrateCurve: [],
        currentMoveNum: 4,
        totalMoves: 4,
        playerColor: 'black',
        studyMode: false,
        opponentMode: 'ai',
        activeSpotlightCoord: null,
        presentationOpen: false,
        activeSlideMoveNum: null,
        analyzingMove: false,
        reviewTask: null,
        runningToolLabel: null,
        speechSupported: false,
        autoSpeak: false,
        speakingId: null,
        annotateMode: false,
        selectionContext: null,
        onDismissReviewError: noop,
        onToggleAnnotateMode: noop,
        onClearSelection: noop,
        onToggleAutoSpeak: noop,
        onSpeakMessage: noop,
        onStopSpeaking: noop,
        onStartDrill: noop,
        onOpenLatestFactPresentation: noop,
        onOpenMomentSlide: noop,
        onOpenMovePresentation: noop,
        onOpenMessagePresentation: noop,
        onAskMoveWhy: noop,
        onRequestGameSummary: noop,
        onJumpToNode: noop,
        onJumpToMoveNumber: noop,
        onSpotlightCoord: noop,
        onSendQuestion: noop,
      }),
    );
    expect(aiFactHtml).toContain('忽略左上角 E14 断点');
    expect(aiFactHtml).not.toContain('提掉对方 1 颗棋子');
    expect(aiFactHtml).not.toContain('>重练<');

    // 玩家己方错手则正常保留「重练」
    const playerMistakeHtml = renderToStaticMarkup(
      React.createElement(CoachPanel, {
        embedded: true,
        hideHeader: true,
        connected: true,
        llmConfigured: true,
        messages: [],
        latestFact: { ...aiInaccuracyFact, moveNum: 3, mover: 'black', playedCoord: 'D15' },
        keyMoments: [],
        winrateCurve: [],
        currentMoveNum: 4,
        totalMoves: 4,
        playerColor: 'black',
        studyMode: false,
        opponentMode: 'ai',
        activeSpotlightCoord: null,
        presentationOpen: false,
        activeSlideMoveNum: null,
        analyzingMove: false,
        reviewTask: null,
        runningToolLabel: null,
        speechSupported: false,
        autoSpeak: false,
        speakingId: null,
        annotateMode: false,
        selectionContext: null,
        onDismissReviewError: noop,
        onToggleAnnotateMode: noop,
        onClearSelection: noop,
        onToggleAutoSpeak: noop,
        onSpeakMessage: noop,
        onStopSpeaking: noop,
        onStartDrill: noop,
        onOpenLatestFactPresentation: noop,
        onOpenMomentSlide: noop,
        onOpenMovePresentation: noop,
        onOpenMessagePresentation: noop,
        onAskMoveWhy: noop,
        onRequestGameSummary: noop,
        onJumpToNode: noop,
        onJumpToMoveNumber: noop,
        onSpotlightCoord: noop,
        onSendQuestion: noop,
      }),
    );
    expect(playerMistakeHtml).toContain('>重练<');

    // 5. 破题卡「请佐为细讲」构造的提问选项携带 targetMoveNum，且非一选好手不会虚报全额挽回
    const altSolvedBrief: LiveMistakeSolvedBrief = buildLiveMistakeSolvedBrief({
      drill: buildLiveMistakeSession({
        gameId: 'g_alt',
        gameTitle: '人机对弈 (7级)',
        mistakeNodeId: playerMove3.id,
        parentNodeId: playerMove3.parent!.id,
        fact: { ...aiInaccuracyFact, moveNum: 3, mover: 'black', playedCoord: 'D15', ptLoss: 6.0 },
      }),
      solvedCoord: 'C14',
      quality: 'good',
      tryFact: { ...aiInaccuracyFact, moveNum: 3, mover: 'black', playedCoord: 'C14', ptLoss: 1.5 },
      explanation: buildFullExplanation19({
        moveNum: 3,
        playedCoord: 'D15',
        expectedCoord: 'E14',
        ptLoss: 6.0,
        gradeLabelZh: '失误',
        fact: { ...aiInaccuracyFact, moveNum: 3, mover: 'black', playedCoord: 'D15', ptLoss: 6.0 },
      }),
    });
    const detailCall = buildSolvedBriefDetailQuestion(altSolvedBrief);
    expect(detailCall.opts).toEqual({ targetMoveNum: 3 });
    expect(detailCall.label).toContain('第 3 手 C14');

    const altHtml = renderToStaticMarkup(
      React.createElement(MistakeSolvedBriefCard, {
        brief: altSolvedBrief,
        onAskCoachDetail: noop,
        onClose: noop,
      }),
    );
    expect(altHtml).toContain('>挽回约 4.5 目<');
    expect(altHtml).not.toContain('>挽回约 6.0 目<');

    // 6. 从历史会话恢复的旧回复不应自动触发 5.2s 全盘十字准星
    expect(
      shouldAutoFlashWhisperSpotlight({
        source: 'message',
        coord: 'Q16',
        moveNum: 40,
        currentDepth: 40,
        studyMode: false,
        isRestoredHistory: true,
      }),
    ).toBe(false);
  });
});
