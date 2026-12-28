import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { BoardDemoInstruction, KeyMomentItem, MoveFactSheet } from '../../shared/types';
import {
  buildLiveMistakeSession,
  type DrillSessionState,
} from '../core/drillSession';
import { BLACK, type Board19, coordToPt, PASS, ptToCoord } from '../core/board19';
import { buildMoveFactSheet19 } from '../core/explain19';
import { playDrillFeedback, playIllegalTap } from '../core/gameSound';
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
import {
  buildDirectionHint19,
  buildFullExplanation19,
  DIRECTION_HINT_THRESHOLD,
  evaluateRetryAttempt19,
  REVEAL_ANSWER_THRESHOLD,
} from '../core/progressiveHint19';
import type { GameTree19 } from '../core/sgf';
import { type FactCacheEntry, goToMainLineMove } from '../core/workbenchHelpers';
import type { EngineReadyStatus, KataGoClient19 } from '../engine/client';
import type { EvaluateMoveNodeFn } from './useCoachActions';
import type { PresentationPlaybackState } from './usePresentationSlides';

export interface UseDrillSessionOptions {
  initialDrillState: DrillSessionState | null;
  mistakes: MistakeDrillItem[];
  setMistakes: Dispatch<SetStateAction<MistakeDrillItem[]>>;
  treeRef: MutableRefObject<GameTree19>;
  engineRef?: MutableRefObject<KataGoClient19 | null>;
  engineReady?: EngineReadyStatus | null;
  evaluateMoveNodeRef?: MutableRefObject<EvaluateMoveNodeFn | null>;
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
  onRevealOverlay?: (state: DrillSessionState) => void;
  onAdoptLiveMistakeMove?: (parentNodeId: string, chosenPt: number, isFromReveal: boolean) => void;
  onKeepOriginalLiveMistake?: (mistakeNodeId: string) => void;
}

export function getDrillSessionKey(ds: DrillSessionState | null): string | null {
  if (!ds) return null;
  return `${ds.mode}:${ds.mistakeGameId}:${ds.mistakeMoveNum}:${ds.parentNodeId}:${ds.mistakeNodeId ?? ''}`;
}

export function useDrillSession(opts: UseDrillSessionOptions) {
  const {
    initialDrillState,
    mistakes,
    setMistakes,
    treeRef,
    engineRef,
    engineReady = null,
    evaluateMoveNodeRef,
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
    onRevealOverlay,
    onAdoptLiveMistakeMove,
    onKeepOriginalLiveMistake,
  } = opts;

  const [drillState, setDrillState] = useState<DrillSessionState | null>(initialDrillState);
  const drillStateRef = useRef<DrillSessionState | null>(drillState);
  drillStateRef.current = drillState;
  const attemptEpochRef = useRef(0);
  const evaluatingRef = useRef(false);
  const deepFetchedKeysRef = useRef<Set<string>>(new Set());

  const resolveParentNode = useCallback(
    (ds: DrillSessionState) => {
      const tree = treeRef.current;
      return (
        tree.findNodeById(ds.parentNodeId) ??
        tree.mainLine(tree.root)[Math.max(0, ds.mistakeMoveNum - 1)] ??
        null
      );
    },
    [treeRef],
  );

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

  // 进入试改或错题闯关时后台静默深算（含双分支归属权对账与反击手段），为 3 遍方向提示与 7 遍完整原因提供确定性事实
  const activeSessionKey = getDrillSessionKey(drillState);
  const activeSessionStatus = drillState?.status ?? null;
  const prevSessionKeyRef = useRef<string | null>(activeSessionKey);

  // 外部（如 useWorkbenchNavigation.openBoardRoute）直接替换 drillState 时也立即失效旧异步试手评估
  useEffect(() => {
    if (prevSessionKeyRef.current !== activeSessionKey) {
      prevSessionKeyRef.current = activeSessionKey;
      attemptEpochRef.current += 1;
      evaluatingRef.current = false;
    }
  }, [activeSessionKey]);

  useEffect(() => {
    const ds = drillStateRef.current;
    if (!ds || !activeSessionKey || activeSessionStatus !== 'trying') return;
    if (!engineReady || !evaluateMoveNodeRef?.current) return;
    if (deepFetchedKeysRef.current.has(activeSessionKey)) return;

    const tree = treeRef.current;
    const targetNode =
      (ds.mistakeNodeId ? tree.findNodeById(ds.mistakeNodeId) : null) ??
      tree.mainLine(tree.root)[ds.mistakeMoveNum] ??
      null;
    if (!targetNode || !targetNode.parent) return;

    const cached = factsMapRef.current.get(targetNode.id);
    if (
      cached &&
      cached.isDeep &&
      (cached.fact.ownershipLedger !== undefined ||
        cached.fact.grade === 'best' ||
        cached.fact.bestCoord === 'PASS')
    ) {
      deepFetchedKeysRef.current.add(activeSessionKey);
      if (!ds.factSheet) {
        const parentNd = targetNode.parent;
        setDrillState((prev) => {
          if (!prev || getDrillSessionKey(prev) !== activeSessionKey) return prev;
          const nextExpected =
            cached.fact.bestCoord !== 'PASS' ? cached.fact.bestCoord : prev.expectedCoord;
          const nextDirectionHint =
            prev.wrongAttemptCount >= DIRECTION_HINT_THRESHOLD
              ? buildDirectionHint19({
                  beforeBoard: parentNd.board,
                  expectedCoord: nextExpected,
                  playedCoord: prev.playedCoord,
                  fact: cached.fact,
                  tacticalTags: cached.fact.tacticalTags,
                })
              : prev.directionHint;
          return {
            ...prev,
            factSheet: cached.fact,
            expectedCoord: nextExpected,
            topCoords: [nextExpected, ...cached.fact.bestPv.slice(0, 1)],
            bestPv: cached.fact.bestPv.length > 0 ? cached.fact.bestPv : prev.bestPv,
            playedPv: cached.fact.playedPv.length > 0 ? cached.fact.playedPv : prev.playedPv,
            ptLoss: cached.fact.ptLoss,
            gradeLabelZh: cached.fact.gradeLabelZh,
            tacticalTags: cached.fact.tacticalTags,
            ...(nextDirectionHint ? { directionHint: nextDirectionHint } : {}),
          };
        });
      }
      return;
    }

    deepFetchedKeysRef.current.add(activeSessionKey);
    let cancelled = false;
    let settled = false;
    void evaluateMoveNodeRef
      .current(targetNode.id, {
        silentActiveFact: true,
        requireDeep: true,
        visits: 32,
        withBestBranch: true,
      })
      .then((deepFact) => {
        settled = true;
        if (cancelled || !deepFact || !targetNode.parent) return;
        const parentNd = targetNode.parent;
        setDrillState((prev) => {
          if (!prev || getDrillSessionKey(prev) !== activeSessionKey) return prev;
          const nextExpected =
            deepFact.bestCoord !== 'PASS' ? deepFact.bestCoord : prev.expectedCoord;
          const noteZh = deepFact.refutation?.consequenceZh
            ? `实战走 ${deepFact.playedCoord} 后，对方可${deepFact.refutation.consequenceZh}`
            : deepFact.tacticalNotesZh[0] ?? prev.noteZh;
          const nextDirectionHint =
            prev.wrongAttemptCount >= DIRECTION_HINT_THRESHOLD
              ? buildDirectionHint19({
                  beforeBoard: parentNd.board,
                  expectedCoord: nextExpected,
                  playedCoord: prev.playedCoord,
                  fact: deepFact,
                  tacticalTags: deepFact.tacticalTags,
                })
              : prev.directionHint;
          const nextExplanation =
            prev.status === 'revealed' || prev.status === 'solved'
              ? buildFullExplanation19({
                  moveNum: prev.mistakeMoveNum,
                  playedCoord: prev.playedCoord,
                  expectedCoord: nextExpected,
                  ptLoss: deepFact.ptLoss,
                  gradeLabelZh: deepFact.gradeLabelZh,
                  fact: deepFact,
                  noteZh,
                  tacticalTags: deepFact.tacticalTags,
                })
              : prev.explanation;
          return {
            ...prev,
            factSheet: deepFact,
            expectedCoord: nextExpected,
            topCoords: [nextExpected, ...deepFact.bestPv.slice(0, 1)],
            bestPv: deepFact.bestPv.length > 0 ? deepFact.bestPv : prev.bestPv,
            playedPv: deepFact.playedPv.length > 0 ? deepFact.playedPv : prev.playedPv,
            ptLoss: deepFact.ptLoss,
            gradeLabelZh: deepFact.gradeLabelZh,
            tacticalTags: deepFact.tacticalTags,
            ...(noteZh ? { noteZh } : {}),
            ...(nextDirectionHint ? { directionHint: nextDirectionHint } : {}),
            ...(nextExplanation ? { explanation: nextExplanation } : {}),
          };
        });
      })
      .catch(() => {
        settled = true;
        deepFetchedKeysRef.current.delete(activeSessionKey);
      });

    return () => {
      cancelled = true;
      if (!settled) {
        deepFetchedKeysRef.current.delete(activeSessionKey);
      }
    };
  }, [
    activeSessionKey,
    activeSessionStatus,
    engineReady,
    evaluateMoveNodeRef,
    factsMapRef,
    treeRef,
  ]);

  // 仅克隆父节点盘面叠加显示正解/好手预览，或在对弈实时错手试改中退回父节点盘面供试改（绝不篡改 GameTree19 主线）
  const previewSnapshot = useMemo<{ board: Board19; lastMove: number } | null>(() => {
    if (!drillState) return null;
    const parentNd = resolveParentNode(drillState);
    if (!parentNd) return null;

    if (drillState.status === 'solved' && drillState.solvedCoord) {
      const p = coordToPt(drillState.solvedCoord);
      if (p !== null && p !== PASS) {
        const cloned = parentNd.board.clone();
        if (cloned.isLegal(p)) {
          cloned.play(p);
          return { board: cloned, lastMove: p };
        }
      }
    }

    if (drillState.mode === 'live_mistake') {
      return {
        board: parentNd.board,
        lastMove: parentNd.isPass ? PASS : parentNd.move,
      };
    }

    return null;
  }, [drillState, resolveParentNode]);

  const handleDrillPlayPoint = useCallback(
    async (p: number) => {
      const current = drillStateRef.current;
      if (!current || current.status !== 'trying' || evaluatingRef.current) return;

      const parentNd = resolveParentNode(current);
      if (!parentNd) return;

      if (!parentNd.board.isLegal(p)) {
        playIllegalTap();
        return;
      }

      const coord = ptToCoord(p);
      // 点回原实战误着位置：给予提醒，不计入 3/7 遍尝试次数
      if (current.playedCoord && coord === current.playedCoord) {
        playDrillFeedback(false);
        setDrillState((prev) =>
          prev
            ? {
                ...prev,
                attempts: [
                  ...prev.attempts,
                  {
                    coord,
                    feedbackZh: '正是实战下错的位置，换个思路试试看',
                    counted: false,
                  },
                ],
                feedback: `${coord} 正是实战下错的位置，换个思路试试看`,
              }
            : null,
        );
        return;
      }

      // 重复点击已试错坐标：不计入 3/7 遍尝试次数
      if (current.triedCoords.includes(coord)) {
        playDrillFeedback(false);
        setDrillState((prev) =>
          prev
            ? {
                ...prev,
                attempts: [
                  ...prev.attempts,
                  {
                    coord,
                    feedbackZh: '刚才已经试过这个位置了，换一处想想',
                    counted: false,
                  },
                ],
                feedback: `${coord} 刚才已经试过了，换一处再想想`,
              }
            : null,
        );
        return;
      }

      const originSessionKey = getDrillSessionKey(current);
      const myEpoch = ++attemptEpochRef.current;
      const kyu = currentKyuRef.current;
      let tryFact: MoveFactSheet | null = null;

      // 命中一选时 0ms 直接判对；否则用本地引擎单步快评判断是否达到“好手”标准（不一定需一选）
      if (coord !== current.expectedCoord && engineRef?.current && engineReady) {
        evaluatingRef.current = true;
        setDrillState((prev) => (prev ? { ...prev, evaluatingAttempt: true } : null));
        try {
          const beforeRecipe = treeRef.current.recipe(parentNd);
          const { promise } = engineRef.current.analyzeFourWay(beforeRecipe, p, 1, kyu, true);
          const reads = await promise;
          if (
            attemptEpochRef.current !== myEpoch ||
            getDrillSessionKey(drillStateRef.current) !== originSessionKey
          ) {
            return;
          }
          const afterBoard = parentNd.board.clone();
          afterBoard.play(p);
          tryFact = buildMoveFactSheet19({
            moveNum: current.mistakeMoveNum,
            beforeNodeId: parentNd.id,
            beforeBoard: parentNd.board,
            afterBoard,
            move: p,
            kyu,
            reads,
          });
        } catch {
          tryFact = null;
        } finally {
          if (attemptEpochRef.current === myEpoch) {
            evaluatingRef.current = false;
          }
        }
      }

      const latest = drillStateRef.current;
      if (
        attemptEpochRef.current !== myEpoch ||
        !latest ||
        latest.status !== 'trying' ||
        getDrillSessionKey(latest) !== originSessionKey
      ) {
        return;
      }

      const evalRes = evaluateRetryAttempt19({
        triedCoord: coord,
        expectedCoord: latest.expectedCoord,
        acceptableCoords: latest.topCoords,
        originalPtLoss: latest.ptLoss,
        kyu,
        tryFact,
      });

      if (evalRes.accepted) {
        playDrillFeedback(true);
        const solvedMistakes = markMistakeSolved(latest.mistakeGameId, latest.mistakeMoveNum);
        setMistakes(solvedMistakes);
        setHintCoord(null);
        const explanation = buildFullExplanation19({
          moveNum: latest.mistakeMoveNum,
          playedCoord: latest.playedCoord,
          expectedCoord: latest.expectedCoord,
          ptLoss: latest.ptLoss,
          gradeLabelZh: latest.gradeLabelZh,
          fact: latest.factSheet,
          noteZh: latest.noteZh,
          tacticalTags: latest.tacticalTags,
        });
        setDrillState((prev) =>
          prev
            ? {
                ...prev,
                status: 'solved',
                solvedCoord: coord,
                solvedQuality: evalRes.quality === 'best' ? 'best' : 'good',
                solvedPtLoss: evalRes.ptLoss,
                evaluatingAttempt: false,
                explanation,
                feedback: evalRes.feedbackZh,
              }
            : null,
        );
        showToast(
          evalRes.quality === 'best'
            ? `太棒了！${coord} 正是最佳一选`
            : `好手！${coord} 已化解失误`,
        );
        return;
      }

      // 有效错试：累加计数并在满 3 遍解锁方向提示、满 7 遍自动揭晓答案与完整原因说明
      playDrillFeedback(false);
      const nextWrongCount = latest.wrongAttemptCount + 1;
      const nextTriedCoords = [...latest.triedCoords, coord];
      const nextAttemptRecord = {
        coord,
        feedbackZh: evalRes.feedbackZh,
        ...(evalRes.ptLoss !== undefined ? { ptLoss: evalRes.ptLoss } : {}),
        counted: true,
      };

      if (nextWrongCount >= REVEAL_ANSWER_THRESHOLD) {
        const explanation = buildFullExplanation19({
          moveNum: latest.mistakeMoveNum,
          playedCoord: latest.playedCoord,
          expectedCoord: latest.expectedCoord,
          ptLoss: latest.ptLoss,
          gradeLabelZh: latest.gradeLabelZh,
          fact: latest.factSheet,
          noteZh: latest.noteZh,
          tacticalTags: latest.tacticalTags,
        });
        const revealedState: DrillSessionState = {
          ...latest,
          status: 'revealed',
          hintLevel: 2,
          wrongAttemptCount: nextWrongCount,
          triedCoords: nextTriedCoords,
          attempts: [...latest.attempts, nextAttemptRecord],
          explanation,
          evaluatingAttempt: false,
          feedback: `已尝试 ${REVEAL_ANSWER_THRESHOLD} 遍，为你揭晓正解 ${latest.expectedCoord} 与完整原因`,
        };
        setHintCoord(null);
        setDrillState(revealedState);
        showToast(`已尝试 ${REVEAL_ANSWER_THRESHOLD} 遍，为你揭晓正解与完整原因`);
        onRevealOverlay?.(revealedState);
        return;
      }

      if (nextWrongCount >= DIRECTION_HINT_THRESHOLD) {
        const directionHint =
          latest.directionHint ??
          buildDirectionHint19({
            beforeBoard: parentNd.board,
            expectedCoord: latest.expectedCoord,
            playedCoord: latest.playedCoord,
            fact: latest.factSheet,
            tacticalTags: latest.tacticalTags,
          });
        setDrillState((prev) =>
          prev
            ? {
                ...prev,
                hintLevel: 1,
                wrongAttemptCount: nextWrongCount,
                triedCoords: nextTriedCoords,
                directionHint,
                attempts: [...prev.attempts, nextAttemptRecord],
                evaluatingAttempt: false,
                feedback: evalRes.feedbackZh,
              }
            : null,
        );
        if (nextWrongCount === DIRECTION_HINT_THRESHOLD) {
          showToast(
            `已试 ${DIRECTION_HINT_THRESHOLD} 遍，为你点亮方向提示：关注${directionHint.regionZh}`,
          );
        }
        return;
      }

      setDrillState((prev) =>
        prev
          ? {
              ...prev,
              hintLevel: 0,
              wrongAttemptCount: nextWrongCount,
              triedCoords: nextTriedCoords,
              attempts: [...prev.attempts, nextAttemptRecord],
              evaluatingAttempt: false,
              feedback: evalRes.feedbackZh,
            }
          : null,
      );
    },
    [
      currentKyuRef,
      engineReady,
      engineRef,
      onRevealOverlay,
      resolveParentNode,
      setHintCoord,
      setMistakes,
      showToast,
      treeRef,
    ],
  );

  // 兼容旧调用签名（思考期间不放提前剧透按钮）
  const handleDrillHint = useCallback(() => {
    const current = drillStateRef.current;
    if (!current || current.status !== 'trying') return;
    if (current.wrongAttemptCount < DIRECTION_HINT_THRESHOLD) return;
    const parentNd = resolveParentNode(current);
    if (!parentNd) return;
    const directionHint =
      current.directionHint ??
      buildDirectionHint19({
        beforeBoard: parentNd.board,
        expectedCoord: current.expectedCoord,
        playedCoord: current.playedCoord,
        fact: current.factSheet,
        tacticalTags: current.tacticalTags,
      });
    setDrillState((prev) =>
      prev ? { ...prev, hintLevel: 1, directionHint } : null,
    );
  }, [resolveParentNode]);

  const handleDrillReveal = useCallback(() => {
    const current = drillStateRef.current;
    if (!current) return;
    const explanation =
      current.explanation ??
      buildFullExplanation19({
        moveNum: current.mistakeMoveNum,
        playedCoord: current.playedCoord,
        expectedCoord: current.expectedCoord,
        ptLoss: current.ptLoss,
        gradeLabelZh: current.gradeLabelZh,
        fact: current.factSheet,
        noteZh: current.noteZh,
        tacticalTags: current.tacticalTags,
      });
    const nextRevealed: DrillSessionState = {
      ...current,
      status: 'revealed',
      hintLevel: 2,
      explanation,
      evaluatingAttempt: false,
    };
    setHintCoord(null);
    setDrillState(nextRevealed);
    onRevealOverlay?.(nextRevealed);
  }, [onRevealOverlay, setHintCoord]);

  const handleDrillRetry = useCallback(() => {
    attemptEpochRef.current += 1;
    evaluatingRef.current = false;
    if (!drillStateRef.current) return;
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
            wrongAttemptCount: 0,
            triedCoords: [],
            directionHint: undefined,
            evaluatingAttempt: false,
            attempts: [],
            feedback: null,
            solvedCoord: undefined,
            solvedQuality: undefined,
            solvedPtLoss: undefined,
          }
        : null,
    );
  }, [setBoardDemo, setHintCoord, setPresentationState, setSelectedPoints, setSpotlightCoord]);

  const handleDrillPlaySolution = useCallback(() => {
    const current = drillStateRef.current;
    if (!current) return;
    const parentNd = resolveParentNode(current) ?? treeRef.current.current;
    const slide = buildDrillSolutionSlide19({
      mistakeGameId: current.mistakeGameId,
      mistakeMoveNum: current.mistakeMoveNum,
      baseBoard: parentNd.board,
      expectedCoord: current.expectedCoord,
      playedCoord: current.playedCoord,
      bestPv: current.bestPv,
      playedPv: current.playedPv,
      ptLoss: current.ptLoss,
      noteZh: current.noteZh,
    });
    if (!slide) return;
    setHintCoord(null);
    launchPresentationSlides([slide], 0, { keepDrill: true });
  }, [launchPresentationSlides, resolveParentNode, setHintCoord, treeRef]);

  const handleDrillViewOriginalReview = useCallback(() => {
    const current = drillStateRef.current;
    if (!current) return;
    attemptEpochRef.current += 1;
    evaluatingRef.current = false;
    const targetMove = current.mistakeMoveNum;
    const targetGame = current.mistakeGameId;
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
    factsMapRef,
    setActiveFact,
    setActiveView,
    setBoardDemo,
    setHintCoord,
    setPresentationState,
    treeRef,
  ]);

  const handleReturnFromDrill = useCallback(() => {
    const current = drillStateRef.current;
    const returnTo = current?.returnTo;
    if (!returnTo) return;
    attemptEpochRef.current += 1;
    evaluatingRef.current = false;
    const tree = treeRef.current;
    const targetGame = current.mistakeGameId;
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

  const startLiveMistakeSession = useCallback(
    (args: { mistakeNodeId: string; parentNodeId: string; fact: MoveFactSheet }) => {
      abortAiInFlight();
      attemptEpochRef.current += 1;
      evaluatingRef.current = false;
      setPresentationState(null);
      setBoardDemo(null);
      setHintCoord(null);
      setSpotlightCoord(null);
      setSelectedPoints([]);
      setAnnotateMode(false);
      const next = buildLiveMistakeSession({
        gameId,
        gameTitle: getCurrentGameTitle(false, currentKyuRef.current),
        mistakeNodeId: args.mistakeNodeId,
        parentNodeId: args.parentNodeId,
        fact: args.fact,
      });
      setDrillState(next);
    },
    [
      abortAiInFlight,
      currentKyuRef,
      gameId,
      getCurrentGameTitle,
      setAnnotateMode,
      setBoardDemo,
      setHintCoord,
      setPresentationState,
      setSelectedPoints,
      setSpotlightCoord,
    ],
  );

  const handleAdoptLiveMove = useCallback(
    (coord?: string, isFromReveal = false) => {
      const current = drillStateRef.current;
      if (!current) return;
      const targetCoord = coord ?? current.solvedCoord ?? current.expectedCoord;
      const pt = coordToPt(targetCoord);
      if (pt === null || pt === PASS) return;
      attemptEpochRef.current += 1;
      evaluatingRef.current = false;
      const parentNodeId = current.parentNodeId;
      setDrillState(null);
      setHintCoord(null);
      setPresentationState(null);
      setBoardDemo(null);
      onAdoptLiveMistakeMove?.(parentNodeId, pt, isFromReveal);
    },
    [onAdoptLiveMistakeMove, setBoardDemo, setHintCoord, setPresentationState],
  );

  const handleKeepOriginalLiveMove = useCallback(() => {
    const current = drillStateRef.current;
    if (!current) return;
    attemptEpochRef.current += 1;
    evaluatingRef.current = false;
    const mistakeNodeId = current.mistakeNodeId ?? treeRef.current.current.id;
    setDrillState(null);
    setHintCoord(null);
    setPresentationState(null);
    setBoardDemo(null);
    onKeepOriginalLiveMistake?.(mistakeNodeId);
  }, [onKeepOriginalLiveMistake, setBoardDemo, setHintCoord, setPresentationState, treeRef]);

  const enterDrillAtNode = useCallback(
    (nextState: DrillSessionState, parentNodeId: string) => {
      abortAiInFlight();
      attemptEpochRef.current += 1;
      evaluatingRef.current = false;
      const tree = treeRef.current;
      const current = drillStateRef.current;
      const returnTo =
        nextState.returnTo ??
        (current
          ? current.returnTo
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
          mode: 'book_drill',
          mistakeGameId: gameId,
          mistakeMoveNum: targetFact.moveNum,
          mistakeNodeId: nd.id,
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
          factSheet: targetFact,
          status: 'trying',
          hintLevel: 0,
          wrongAttemptCount: 0,
          triedCoords: [],
          attempts: [],
          feedback: null,
        },
        nd.parent.id,
      );
    },
    [
      activeFact,
      currentKyuRef,
      enterDrillAtNode,
      factsMapRef,
      gameId,
      getCurrentGameTitle,
      studyMode,
      treeRef,
    ],
  );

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
          mode: 'book_drill',
          mistakeGameId: gameId,
          mistakeMoveNum: moment.moveNum,
          mistakeNodeId: nd.id,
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
          factSheet: moment.factSheet,
          status: 'trying',
          hintLevel: 0,
          wrongAttemptCount: 0,
          triedCoords: [],
          attempts: [],
          feedback: null,
        },
        nd.parent.id,
      );
    },
    [
      currentKyuRef,
      enterDrillAtNode,
      gameId,
      getCurrentGameTitle,
      setActiveFact,
      studyMode,
      treeRef,
    ],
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
        mode: 'book_drill',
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
        wrongAttemptCount: 0,
        triedCoords: [],
        attempts: [],
        feedback: null,
      },
      parentNd.id,
    );
  }, [
    currentKyuRef,
    enterDrillAtNode,
    gameId,
    getCurrentGameTitle,
    handlePracticeKeyMoment,
    presentationState,
    studyMode,
    treeRef,
  ]);

  return {
    drillState,
    setDrillState,
    currentDrillRecord,
    prevDrillMistake,
    nextDrillMistake,
    unsolvedMistakeCount,
    masteredMistakeCount,
    displayBoard: previewSnapshot?.board ?? null,
    displayLastMove: previewSnapshot?.lastMove ?? PASS,
    handleDrillPlayPoint,
    handleDrillHint,
    handleDrillReveal,
    handleDrillRetry,
    handleDrillPlaySolution,
    handleDrillViewOriginalReview,
    handleReturnFromDrill,
    startLiveMistakeSession,
    handleAdoptLiveMove,
    handleKeepOriginalLiveMove,
    handleStartDrill,
    handlePracticeKeyMoment,
    handlePracticeActivePresentationSlide,
  };
}
