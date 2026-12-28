import { useCallback, useMemo, useState } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { BoardDemoInstruction, KeyMomentItem, MoveFactSheet } from '../../shared/types';
import type { DrillSessionState } from '../components/DrillPanel';
import { BLACK, type Board19, coordToPt, PASS, ptToCoord } from '../core/board19';
import { playDrillFeedback } from '../core/gameSound';
import { type AppRouteView, pushAppRoute } from '../core/gameRouter';
import {
  buildMistakeId,
  markMistakeSolved,
  type MistakeDrillItem,
} from '../core/mistakeBook';
import {
  buildDrillSolutionSlide19,
  type PresentationSlide,
} from '../core/presentation19';
import type { GameTree19 } from '../core/sgf';
import { type FactCacheEntry, goToMainLineMove } from '../core/workbenchHelpers';
import type { PresentationPlaybackState } from './usePresentationSlides';

export interface UseDrillSessionOptions {
  initialDrillState: DrillSessionState | null;
  mistakes: MistakeDrillItem[];
  setMistakes: Dispatch<SetStateAction<MistakeDrillItem[]>>;
  treeRef: MutableRefObject<GameTree19>;
  gameId: string;
  activeView: AppRouteView;
  studyMode: boolean;
  activeFact: MoveFactSheet | null;
  factsMapRef: MutableRefObject<Map<string, FactCacheEntry>>;
  presentationState: PresentationPlaybackState | null;
  currentKyuRef: MutableRefObject<number>;
  abortAiInFlight: () => void;
  bumpTree: () => void;
  showToast: (msg: string) => void;
  getCurrentGameTitle: (isReview: boolean, kyu: number) => string;
  setActiveView: Dispatch<SetStateAction<AppRouteView>>;
  setActiveFact: Dispatch<SetStateAction<MoveFactSheet | null>>;
  setPresentationState: Dispatch<SetStateAction<PresentationPlaybackState | null>>;
  setBoardDemo: Dispatch<SetStateAction<BoardDemoInstruction | null>>;
  setHintCoord: Dispatch<SetStateAction<string | null>>;
  setSpotlightCoord: Dispatch<SetStateAction<string | null>>;
  setSelectedPoints: Dispatch<SetStateAction<number[]>>;
  setAnnotateMode: Dispatch<SetStateAction<boolean>>;
  launchPresentationSlides: (
    slides: PresentationSlide[],
    initialIdx?: number,
    opts?: { keepDrill?: boolean },
  ) => void;
}

export function useDrillSession(opts: UseDrillSessionOptions) {
  const {
    initialDrillState,
    mistakes,
    setMistakes,
    treeRef,
    gameId,
    activeView,
    studyMode,
    activeFact,
    factsMapRef,
    presentationState,
    currentKyuRef,
    abortAiInFlight,
    bumpTree,
    showToast,
    getCurrentGameTitle,
    setActiveView,
    setActiveFact,
    setPresentationState,
    setBoardDemo,
    setHintCoord,
    setSpotlightCoord,
    setSelectedPoints,
    setAnnotateMode,
    launchPresentationSlides,
  } = opts;

  const [drillState, setDrillState] = useState<DrillSessionState | null>(initialDrillState);

  const orderedDrillQueue = useMemo(() => {
    const unsolved = mistakes.filter((m) => m.solvedCount === 0);
    const mastered = mistakes.filter((m) => m.solvedCount > 0);
    return [...unsolved, ...mastered];
  }, [mistakes]);

  const currentDrillId = drillState
    ? buildMistakeId(drillState.mistakeGameId, drillState.mistakeMoveNum)
    : null;
  const currentDrillRecord = useMemo(
    () => (currentDrillId ? (mistakes.find((m) => m.id === currentDrillId) ?? null) : null),
    [currentDrillId, mistakes],
  );
  const currentDrillQueueIdx = currentDrillId
    ? orderedDrillQueue.findIndex((m) => m.id === currentDrillId)
    : -1;
  const prevDrillMistake =
    currentDrillQueueIdx > 0 ? (orderedDrillQueue[currentDrillQueueIdx - 1] ?? null) : null;
  const nextDrillMistake =
    currentDrillQueueIdx >= 0
      ? (orderedDrillQueue[currentDrillQueueIdx + 1] ?? null)
      : (orderedDrillQueue.find((m) => m.id !== currentDrillId) ?? null);

  const unsolvedMistakeCount = useMemo(
    () => mistakes.filter((m) => m.solvedCount === 0).length,
    [mistakes],
  );
  const masteredMistakeCount = mistakes.length - unsolvedMistakeCount;

  // 答对后仅克隆父节点盘面叠加显示正解落子，绝不篡改原局 GameTree19 主线与 SGF 快照
  const solvedPreview = useMemo<{ board: Board19; lastMove: number } | null>(() => {
    if (!drillState || drillState.status !== 'solved' || !drillState.solvedCoord) return null;
    const p = coordToPt(drillState.solvedCoord);
    if (p === null || p === PASS) return null;
    const tree = treeRef.current;
    const parentNd =
      tree.findNodeById(drillState.parentNodeId) ??
      tree.mainLine(tree.root)[Math.max(0, drillState.mistakeMoveNum - 1)];
    if (!parentNd) return null;
    const cloned = parentNd.board.clone();
    if (!cloned.isLegal(p)) return null;
    cloned.play(p);
    return { board: cloned, lastMove: p };
  }, [drillState, treeRef]);

  const handleDrillPlayPoint = useCallback(
    (p: number) => {
      if (!drillState || drillState.status !== 'trying') return;
      const coord = ptToCoord(p);
      if (coord === drillState.expectedCoord || drillState.topCoords.includes(coord)) {
        playDrillFeedback(true);
        const solvedMistakes = markMistakeSolved(
          drillState.mistakeGameId,
          drillState.mistakeMoveNum,
        );
        setMistakes(solvedMistakes);
        setHintCoord(null);
        setDrillState((prev) =>
          prev
            ? {
                ...prev,
                status: 'solved',
                solvedCoord: coord,
                feedback: `答对了！${coord} 正是推荐好点`,
              }
            : null,
        );
        showToast(`答对了！${coord} 正中要点`);
      } else {
        playDrillFeedback(false);
        const feedbackZh =
          drillState.playedCoord && coord === drillState.playedCoord
            ? '正是实战下错的位置，换个思路试试看'
            : '还不够理想，再观察一下局部或点“提示”';
        setDrillState((prev) =>
          prev
            ? {
                ...prev,
                attempts: [...prev.attempts, { coord, feedbackZh }],
                feedback: `${coord} ${feedbackZh}`,
              }
            : null,
        );
      }
    },
    [drillState, setHintCoord, setMistakes, showToast],
  );

  const handleDrillHint = useCallback(() => {
    if (!drillState || drillState.status !== 'trying') return;
    if (drillState.hintLevel === 0) {
      setDrillState((prev) => (prev ? { ...prev, hintLevel: 1 } : null));
    } else if (drillState.hintLevel === 1) {
      setHintCoord(drillState.expectedCoord);
      setDrillState((prev) => (prev ? { ...prev, hintLevel: 2 } : null));
    }
  }, [drillState, setHintCoord]);

  const handleDrillReveal = useCallback(() => {
    if (!drillState) return;
    setHintCoord(drillState.expectedCoord);
    setDrillState((prev) => (prev ? { ...prev, status: 'revealed' } : null));
  }, [drillState, setHintCoord]);

  const handleDrillRetry = useCallback(() => {
    if (!drillState) return;
    setPresentationState(null);
    setBoardDemo(null);
    setHintCoord(null);
    setSpotlightCoord(null);
    setSelectedPoints([]);
    setDrillState((prev) =>
      prev
        ? {
            ...prev,
            status: 'trying',
            hintLevel: 0,
            attempts: [],
            feedback: null,
            solvedCoord: undefined,
          }
        : null,
    );
  }, [drillState, setBoardDemo, setHintCoord, setPresentationState, setSelectedPoints, setSpotlightCoord]);

  const handleDrillPlaySolution = useCallback(() => {
    if (!drillState) return;
    const tree = treeRef.current;
    const parentNd =
      tree.findNodeById(drillState.parentNodeId) ??
      tree.mainLine(tree.root)[Math.max(0, drillState.mistakeMoveNum - 1)] ??
      tree.current;
    const slide = buildDrillSolutionSlide19({
      mistakeGameId: drillState.mistakeGameId,
      mistakeMoveNum: drillState.mistakeMoveNum,
      baseBoard: parentNd.board,
      expectedCoord: drillState.expectedCoord,
      playedCoord: drillState.playedCoord,
      bestPv: drillState.bestPv,
      playedPv: drillState.playedPv,
      ptLoss: drillState.ptLoss,
      noteZh: drillState.noteZh,
    });
    if (!slide) return;
    setHintCoord(null);
    launchPresentationSlides([slide], 0, { keepDrill: true });
  }, [drillState, launchPresentationSlides, setHintCoord, treeRef]);

  const handleDrillViewOriginalReview = useCallback(() => {
    if (!drillState) return;
    const targetMove = drillState.mistakeMoveNum;
    const targetGame = drillState.mistakeGameId;
    setDrillState(null);
    setHintCoord(null);
    setPresentationState(null);
    setBoardDemo(null);
    goToMainLineMove(treeRef.current, targetMove);
    setActiveView('review');
    pushAppRoute({ view: 'review', gameId: targetGame, moveNum: targetMove });
    setActiveFact(factsMapRef.current.get(treeRef.current.current.id)?.fact ?? null);
    bumpTree();
  }, [
    bumpTree,
    drillState,
    factsMapRef,
    setActiveFact,
    setActiveView,
    setBoardDemo,
    setHintCoord,
    setPresentationState,
    treeRef,
  ]);

  const handleReturnFromDrill = useCallback(() => {
    const returnTo = drillState?.returnTo;
    if (!returnTo) return;
    const tree = treeRef.current;
    const targetGame = drillState.mistakeGameId;
    setDrillState(null);
    setHintCoord(null);
    setPresentationState(null);
    setBoardDemo(null);
    setSpotlightCoord(null);
    setSelectedPoints([]);
    setAnnotateMode(false);
    const restored = tree.findNodeById(returnTo.nodeId);
    if (restored) {
      tree.goTo(restored);
    } else {
      goToMainLineMove(tree, null);
    }
    const curNode = tree.current;
    const totalMoves = Math.max(0, tree.mainLine(tree.root).length - 1);
    setActiveView(returnTo.view);
    if (returnTo.view === 'review') {
      pushAppRoute({
        view: 'review',
        gameId: targetGame,
        moveNum: curNode.depth > 0 ? curNode.depth : null,
      });
    } else {
      const isInspectingEarlierMove = curNode.depth > 0 && curNode.depth < totalMoves;
      pushAppRoute({
        view: 'play',
        gameId: targetGame,
        moveNum: isInspectingEarlierMove ? curNode.depth : null,
      });
    }
    const restoredFact =
      factsMapRef.current.get(curNode.id)?.fact ??
      (returnTo.view === 'play' && curNode.parent
        ? factsMapRef.current.get(curNode.parent.id)?.fact
        : undefined) ??
      null;
    setActiveFact(restoredFact);
    bumpTree();
  }, [
    bumpTree,
    drillState,
    factsMapRef,
    setActiveFact,
    setActiveView,
    setAnnotateMode,
    setBoardDemo,
    setHintCoord,
    setPresentationState,
    setSelectedPoints,
    setSpotlightCoord,
    treeRef,
  ]);

  const enterDrillAtNode = useCallback(
    (nextState: DrillSessionState, parentNodeId: string) => {
      abortAiInFlight();
      const tree = treeRef.current;
      const returnTo =
        nextState.returnTo ??
        (drillState
          ? drillState.returnTo
          : activeView === 'play' || activeView === 'review'
            ? {
                view: activeView,
                nodeId: tree.current.id,
                moveNum: tree.current.depth,
              }
            : undefined);
      const parentNd = tree.findNodeById(parentNodeId);
      if (parentNd) tree.goTo(parentNd);
      setPresentationState(null);
      setBoardDemo(null);
      setHintCoord(null);
      setSpotlightCoord(null);
      setSelectedPoints([]);
      setAnnotateMode(false);
      setDrillState(returnTo ? { ...nextState, returnTo } : nextState);
      if (activeView !== 'review') {
        setActiveView('review');
      }
      pushAppRoute({
        view: 'review',
        gameId: nextState.mistakeGameId,
        moveNum: nextState.mistakeMoveNum,
        drill: true,
      });
      bumpTree();
    },
    [
      abortAiInFlight,
      activeView,
      bumpTree,
      drillState,
      setActiveView,
      setAnnotateMode,
      setBoardDemo,
      setHintCoord,
      setPresentationState,
      setSelectedPoints,
      setSpotlightCoord,
      treeRef,
    ],
  );

  const handleStartDrill = useCallback(
    (override?: { nodeId?: string; fact: MoveFactSheet }) => {
      const targetFact = override?.fact ?? activeFact;
      if (!targetFact) return;
      const tree = treeRef.current;
      const targetNode =
        override?.nodeId ??
        [...factsMapRef.current.entries()].find(([, v]) => v.fact === targetFact)?.[0] ??
        tree.current.id;
      const nd = tree.findNodeById(targetNode);
      if (!nd || !nd.parent) return;

      const noteZh = targetFact.refutation?.consequenceZh
        ? `实战走 ${targetFact.playedCoord} 后，对方可${targetFact.refutation.consequenceZh}`
        : targetFact.tacticalNotesZh[0];

      enterDrillAtNode(
        {
          mistakeGameId: gameId,
          mistakeMoveNum: targetFact.moveNum,
          parentNodeId: nd.parent.id,
          gameTitle: getCurrentGameTitle(studyMode, currentKyuRef.current),
          mover: targetFact.mover,
          expectedCoord: targetFact.bestCoord,
          topCoords: [targetFact.bestCoord, ...targetFact.bestPv.slice(0, 1)],
          playedCoord: targetFact.playedCoord !== 'PASS' ? targetFact.playedCoord : undefined,
          bestPv: targetFact.bestPv,
          playedPv: targetFact.playedPv,
          ptLoss: targetFact.ptLoss,
          gradeLabelZh: targetFact.gradeLabelZh,
          tacticalTags: targetFact.tacticalTags,
          ...(noteZh ? { noteZh } : {}),
          status: 'trying',
          hintLevel: 0,
          attempts: [],
        feedback: null,
      },
      nd.parent.id,
    );
  }, [activeFact, currentKyuRef, enterDrillAtNode, factsMapRef, gameId, getCurrentGameTitle, studyMode, treeRef]);

  const handlePracticeKeyMoment = useCallback(
    (moment: KeyMomentItem) => {
      const tree = treeRef.current;
      const nd = tree.findNodeById(moment.nodeId);
      if (!nd || !nd.parent) return;

      setActiveFact(moment.factSheet);
      const noteZh = moment.factSheet.refutation?.consequenceZh
        ? `实战走 ${moment.factSheet.playedCoord} 后，对方可${moment.factSheet.refutation.consequenceZh}`
        : moment.factSheet.tacticalNotesZh[0];

      enterDrillAtNode(
        {
          mistakeGameId: gameId,
          mistakeMoveNum: moment.moveNum,
          parentNodeId: nd.parent.id,
          gameTitle: getCurrentGameTitle(studyMode, currentKyuRef.current),
          mover: moment.factSheet.mover,
          expectedCoord: moment.bestCoord,
          topCoords: [moment.bestCoord, ...moment.factSheet.bestPv.slice(0, 1)],
          playedCoord:
            moment.factSheet.playedCoord !== 'PASS' ? moment.factSheet.playedCoord : undefined,
          bestPv: moment.factSheet.bestPv,
          playedPv: moment.factSheet.playedPv,
          ptLoss: moment.factSheet.ptLoss,
          gradeLabelZh: moment.factSheet.gradeLabelZh,
          tacticalTags: moment.factSheet.tacticalTags,
          ...(noteZh ? { noteZh } : {}),
          status: 'trying',
          hintLevel: 0,
          attempts: [],
          feedback: null,
        },
        nd.parent.id,
      );
    },
    [currentKyuRef, enterDrillAtNode, gameId, getCurrentGameTitle, setActiveFact, studyMode, treeRef],
  );

  const handlePracticeActivePresentationSlide = useCallback(() => {
    if (!presentationState) return;
    const slide = presentationState.slides[presentationState.slideIdx];
    if (!slide) return;
    if (slide.moment) {
      handlePracticeKeyMoment(slide.moment);
      return;
    }
    const bestBranch = slide.branches.find((b) => b.key === 'best') ?? slide.branches[0];
    const actualBranch = slide.branches.find((b) => b.key === 'actual');
    const bestFirst = bestBranch?.frames[0]?.coord;
    if (!bestFirst || slide.moveNum <= 0) return;

    const line = treeRef.current.mainLine(treeRef.current.root);
    const parentNd = line[slide.moveNum - 1];
    if (!parentNd) return;

    const playedCoord = actualBranch?.frames[0]?.coord;
    enterDrillAtNode(
      {
        mistakeGameId: gameId,
        mistakeMoveNum: slide.moveNum,
        parentNodeId: parentNd.id,
        gameTitle: getCurrentGameTitle(studyMode, currentKyuRef.current),
        mover: parentNd.board.toPlay === BLACK ? 'black' : 'white',
        expectedCoord: bestFirst,
        topCoords: [bestFirst],
        ...(playedCoord ? { playedCoord } : {}),
        bestPv: bestBranch ? bestBranch.frames.map((f) => f.coord) : [bestFirst],
        playedPv: actualBranch ? actualBranch.frames.slice(1).map((f) => f.coord) : [],
        tacticalTags: [],
        status: 'trying',
        hintLevel: 0,
        attempts: [],
        feedback: null,
      },
      parentNd.id,
    );
  }, [currentKyuRef, enterDrillAtNode, gameId, getCurrentGameTitle, handlePracticeKeyMoment, presentationState, studyMode, treeRef]);

  return {
    drillState,
    setDrillState,
    currentDrillRecord,
    prevDrillMistake,
    nextDrillMistake,
    unsolvedMistakeCount,
    masteredMistakeCount,
    displayBoard: solvedPreview?.board ?? null,
    displayLastMove: solvedPreview?.lastMove ?? PASS,
    handleDrillPlayPoint,
    handleDrillHint,
    handleDrillReveal,
    handleDrillRetry,
    handleDrillPlaySolution,
    handleDrillViewOriginalReview,
    handleReturnFromDrill,
    handleStartDrill,
    handlePracticeKeyMoment,
    handlePracticeActivePresentationSlide,
  };
}
