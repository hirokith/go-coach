import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { MoveFactSheet } from '../shared/types';
import { BoardScoringOverlay } from '../src/components/BoardScoringOverlay';
import { CoachPanel } from '../src/components/CoachPanel';
import { GameTableView } from '../src/components/GameTableView';
import { MistakeRetryCard, MistakeSolvedBriefCard } from '../src/components/MistakeRetryCard';
import { BLACK, Board19, PASS, WHITE } from '../src/core/board19';
import {
  buildDrillStateFromMistake,
  buildLiveMistakeSession,
  buildLiveMistakeSolvedBrief,
  type DrillSessionState,
  type LiveMistakeSolvedBrief,
  shouldKeepLiveSolvedBrief,
} from '../src/core/drillSession';
import type { AppRouteView } from '../src/core/gameRouter';
import type { MistakeDrillItem } from '../src/core/mistakeBook';
import { buildDirectionHint19, buildFullExplanation19 } from '../src/core/progressiveHint19';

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

describe('drill UI presentation', () => {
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
});
