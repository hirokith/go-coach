// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import type { MoveFactSheet } from '../shared/types';
import { CoachPanel, resolveCoachFactSummaryZh } from '../src/components/CoachPanel';
import {
  buildSolvedBriefDetailQuestion,
  shouldAutoFlashWhisperSpotlight,
} from '../src/components/GameTableView';
import { MistakeSolvedBriefCard } from '../src/components/MistakeRetryCard';
import { BLACK, coordToPt } from '../src/core/board19';
import {
  buildLiveMistakeSession,
  buildLiveMistakeSolvedBrief,
  type LiveMistakeSolvedBrief,
} from '../src/core/drillSession';
import { buildFullExplanation19 } from '../src/core/progressiveHint19';
import { GameTree19 } from '../src/core/sgf';
import type { FactCacheEntry } from '../src/core/workbenchHelpers';
import { resolveQuestionTargetNode, useCoachActions } from '../src/hooks/useCoachActions';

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

describe('useCoachActions 揭晓细讲与提问目标锚定', () => {
  afterEach(() => {
    cleanup();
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

    const factsMap = new Map<string, FactCacheEntry>([
      [mistakeNode.id, { fact, bestPrior: 0.4, isDeep: true }],
    ]);

    const treeRef = { current: tree };
    const engineRef = { current: null };
    const opponentModeRef = { current: 'ai' as const };
    const factsMapRef = { current: factsMap };
    const keyMomentsRef = { current: [] };
    const drillStateRef = { current: liveDrill };
    const currentKyuRef = { current: 15 };
    const studyModeRef = { current: false };
    const playerColorRef = { current: 'black' as const };

    const { result, unmount } = renderHook(() =>
      useCoachActions({
        treeRef,
        engineRef,
        engineReady: null,
        engineError: null,
        gameId: 'g_live',
        studyMode: false,
        opponentMode: 'ai',
        opponentModeRef,
        playerNumColor: BLACK,
        activeFact: fact,
        selectedPoints: [],
        factsMapRef,
        keyMomentsRef,
        drillStateRef,
        currentKyuRef,
        studyModeRef,
        playerColorRef,
        getCurrentGameTitle: getGameTitle,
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
      }),
    );

    await act(async () => {
      await result.current.handleAskMoveWhy();
    });

    expect(clearDrillCalls).toBe(0);
    expect(launchSlidesCalls).toBe(0);
    expect(openDemoCalls).toBe(0);
    expect(askedPayloads).toEqual([{ nodeId: mistakeNode.id, moveNum: 3 }]);

    unmount();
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
