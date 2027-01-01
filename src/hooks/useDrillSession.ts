import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import {
  type BoardDemoInstruction,
  type KeyMomentItem,
  type MoveFactSheet,
} from '../../shared/types';
import { getActiveLocale, i18n } from '../i18n';
import {
  buildInitialTopCoords,
  buildLiveMistakeSession,
  buildLiveMistakeSolvedBrief,
  type DrillSessionState,
  extractChosenGoodMoveNoteZh,
  type LiveMistakeSolvedBrief,
} from '../core/drillSession';
import { BLACK, type Board19, coordToPt, PASS, ptToCoord } from '../core/board19';
import { buildMoveFactSheet19, formatLocalizedRefutationClause } from '../core/explain19';
import { playDrillFeedback, playIllegalTap } from '../core/gameSound';
import { type AppRouteView, pushAppRoute } from '../core/gameRouter';
import {
  buildMistakeId,
  markMistakeSolved,
  type MistakeDrillItem,
  sortMistakesByPriority,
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
import { reportSlowDrill } from '../platform/diagnostics';
import type { EvaluateMoveNodeFn } from './useCoachActions';
import type { PresentationPlaybackState } from './usePresentationSlides';

export const DRILL_SPECULATIVE_DEEP_DELAY_MS = 1800;

export interface UseDrillSessionOptions {
  initialDrillState: DrillSessionState | null;
  mistakes: MistakeDrillItem[];
  setMistakes: Dispatch<SetStateAction<MistakeDrillItem[]>>;
  treeRef: MutableRefObject<GameTree19>;
  engineRef?: MutableRefObject<KataGoClient19 | null>;
  engineReady?: EngineReadyStatus | null;
  evaluateMoveNodeRef?: MutableRefObject<EvaluateMoveNodeFn | null>;
  speculativeDeepDelayMs?: number;
  gameId: string;
  activeView: AppRouteView;
  studyMode: boolean;
  activeFact: MoveFactSheet | null;
  factsMapRef: MutableRefObject<Map<string, FactCacheEntry>>;
  presentationState: PresentationPlaybackState | null;
  currentKyuRef: MutableRefObject<number>;
  playerDisplayName?: string;
  abortAiInFlight: () => void;
  bumpTree: () => void;
  getCurrentGameTitle: (isReview: boolean, kyu: number) => string;
  setActiveView: Dispatch<SetStateAction<AppRouteView>>;
  setActiveFact: Dispatch<SetStateAction<MoveFactSheet | null>>;
  setPresentationState: Dispatch<SetStateAction<PresentationPlaybackState | null>>;
  setBoardDemo: Dispatch<SetStateAction<BoardDemoInstruction | null>>;
  setHintCoord?: Dispatch<SetStateAction<string | null>>;
  setSpotlightCoord: Dispatch<SetStateAction<string | null>>;
  setSelectedPoints: Dispatch<SetStateAction<number[]>>;
  setAnnotateMode: Dispatch<SetStateAction<boolean>>;
  launchPresentationSlides: (
    slides: PresentationSlide[],
    initialIdx?: number,
    opts?: { keepDrill?: boolean },
  ) => void;
  onRevealOverlay?: (state: DrillSessionState) => void;
  onAdoptLiveMistakeMove?: (parentNodeId: string, chosenPt: number, isFromReveal: boolean) => boolean;
  onLiveMistakeSolved?: (brief: LiveMistakeSolvedBrief) => void;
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
    speculativeDeepDelayMs = DRILL_SPECULATIVE_DEEP_DELAY_MS,
    gameId,
    activeView,
    studyMode,
    activeFact,
    factsMapRef,
    presentationState,
    currentKyuRef,
    playerDisplayName,
    abortAiInFlight,
    bumpTree,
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
    onLiveMistakeSolved,
    onKeepOriginalLiveMistake,
  } = opts;

  const [drillState, setDrillState] = useState<DrillSessionState | null>(initialDrillState);
  const drillStateRef = useRef<DrillSessionState | null>(drillState);
  drillStateRef.current = drillState;
  const attemptEpochRef = useRef(0);
  const evaluatingRef = useRef(false);
  const activeAttemptReqIdRef = useRef<string | null>(null);
  const deepCompletedKeysRef = useRef<Set<string>>(new Set());
  const deepEvalEpochRef = useRef(0);
  const deepDelayTimerRef = useRef<number | null>(null);
  const deepAbortRef = useRef<AbortController | null>(null);
  const deepInFlightKeyRef = useRef<string | null>(null);
  const engineReadyRef = useRef(engineReady);
  engineReadyRef.current = engineReady;
  const speculativeDeepDelayMsRef = useRef(speculativeDeepDelayMs);
  speculativeDeepDelayMsRef.current = speculativeDeepDelayMs;

  const cancelActiveAttempt = useCallback(() => {
    const reqId = activeAttemptReqIdRef.current;
    activeAttemptReqIdRef.current = null;
    if (reqId) {
      engineRef?.current?.cancel?.(reqId);
    }
  }, [engineRef]);

  useEffect(() => () => cancelActiveAttempt(), [cancelActiveAttempt]);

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

  const orderedDrillQueue = useMemo(
    () => sortMistakesByPriority(mistakes),
    [mistakes],
  );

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

  // 进入试改或错题闯关时延迟后台静默深算（含双分支归属权对账与反击手段），
  // 快速保留原手/首试解出/切题时零深算；达 3 遍提示或揭晓时立即加速；页面隐藏时暂停并取消在途推测性深算。
  const activeSessionKey = getDrillSessionKey(drillState);
  const activeSessionStatus = drillState?.status ?? null;
  const isDeepEligible = activeSessionStatus === 'trying' || activeSessionStatus === 'revealed';
  const activeWrongCount = drillState?.wrongAttemptCount ?? 0;
  const activeHintLevel = drillState?.hintLevel ?? 0;
  const needsDeepUrgently =
    activeSessionStatus === 'revealed' ||
    activeHintLevel >= 1 ||
    activeWrongCount >= DIRECTION_HINT_THRESHOLD;
  const needsDeepUrgentlyRef = useRef(needsDeepUrgently);
  needsDeepUrgentlyRef.current = needsDeepUrgently;
  const prevSessionKeyRef = useRef<string | null>(activeSessionKey);

  // 外部（如 useWorkbenchNavigation.openBoardRoute）直接替换 drillState 时也立即失效旧异步试手评估
  useEffect(() => {
    if (prevSessionKeyRef.current !== activeSessionKey) {
      prevSessionKeyRef.current = activeSessionKey;
      attemptEpochRef.current += 1;
      evaluatingRef.current = false;
      cancelActiveAttempt();
    }
  }, [activeSessionKey, cancelActiveAttempt]);

  const cancelPendingDeepEval = useCallback(() => {
    deepEvalEpochRef.current += 1;
    if (deepDelayTimerRef.current !== null) {
      window.clearTimeout(deepDelayTimerRef.current);
      deepDelayTimerRef.current = null;
    }
    if (deepAbortRef.current) {
      deepAbortRef.current.abort();
      deepAbortRef.current = null;
    }
    deepInFlightKeyRef.current = null;
  }, []);

  const applyDeepFactForSession = useCallback(
    (deepFact: MoveFactSheet, sessionKey: string, parentBoard: Board19) => {
      setDrillState((prev) => {
        if (!prev || getDrillSessionKey(prev) !== sessionKey) return prev;
        const nextExpected =
          deepFact.bestCoord !== 'PASS' ? deepFact.bestCoord : prev.expectedCoord;
        const nextTriedCoords = prev.triedCoords.filter((c) => c !== nextExpected);
        const noteZh = deepFact.refutation?.consequenceZh
          ? i18n.getFixedT(getActiveLocale())('explain.refutation.afterPlayed', {
              coord: deepFact.playedCoord,
              clause: formatLocalizedRefutationClause(deepFact.refutation, 'opponent'),
            })
          : deepFact.tacticalNotesZh[0] ?? prev.noteZh;
        const nextDirectionHint =
          prev.wrongAttemptCount >= DIRECTION_HINT_THRESHOLD
            ? buildDirectionHint19({
                beforeBoard: parentBoard,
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
        const nextFeedback =
          prev.status === 'revealed' &&
          prev.wrongAttemptCount >= REVEAL_ANSWER_THRESHOLD &&
          prev.feedback !== null
            ? i18n.getFixedT(getActiveLocale())('drill.revealedAfterTries', {
                count: REVEAL_ANSWER_THRESHOLD,
                coord: nextExpected,
              })
            : prev.feedback;
        return {
          ...prev,
          factSheet: deepFact,
          expectedCoord: nextExpected,
          triedCoords: nextTriedCoords,
          topCoords: buildInitialTopCoords(nextExpected, deepFact.bestPv),
          bestPv: deepFact.bestPv.length > 0 ? deepFact.bestPv : prev.bestPv,
          playedPv: deepFact.playedPv.length > 0 ? deepFact.playedPv : prev.playedPv,
          ptLoss: deepFact.ptLoss,
          gradeLabelZh: deepFact.gradeLabelZh,
          tacticalTags: deepFact.tacticalTags,
          feedback: nextFeedback,
          ...(noteZh ? { noteZh } : {}),
          ...(nextDirectionHint ? { directionHint: nextDirectionHint } : {}),
          ...(nextExplanation ? { explanation: nextExplanation } : {}),
        };
      });
    },
    [],
  );

  const launchDeepEvalNow = useCallback(
    (sessionKey: string) => {
      if (typeof document !== 'undefined' && (document.hidden || document.visibilityState === 'hidden')) {
        return;
      }
      const ds = drillStateRef.current;
      if (!ds || getDrillSessionKey(ds) !== sessionKey) return;
      if (ds.status !== 'trying' && ds.status !== 'revealed') return;
      if (deepCompletedKeysRef.current.has(sessionKey)) return;
      if (
        deepInFlightKeyRef.current === sessionKey &&
        deepAbortRef.current &&
        !deepAbortRef.current.signal.aborted
      ) {
        return;
      }
      if (!engineReadyRef.current || !evaluateMoveNodeRef?.current) return;

      const tree = treeRef.current;
      const targetNode =
        (ds.mistakeNodeId ? tree.findNodeById(ds.mistakeNodeId) : null) ??
        tree.mainLine(tree.root)[ds.mistakeMoveNum] ??
        null;
      if (!targetNode || !targetNode.parent) return;
      const parentBoard = targetNode.parent.board;

      if (deepDelayTimerRef.current !== null) {
        window.clearTimeout(deepDelayTimerRef.current);
        deepDelayTimerRef.current = null;
      }

      const cached = factsMapRef.current.get(targetNode.id);
      if (
        cached &&
        cached.isDeep &&
        (cached.fact.ownershipLedger !== undefined ||
          cached.fact.grade === 'best' ||
          cached.fact.bestCoord === 'PASS')
      ) {
        deepCompletedKeysRef.current.add(sessionKey);
        if (ds.factSheet !== cached.fact) {
          applyDeepFactForSession(cached.fact, sessionKey, parentBoard);
        }
        return;
      }

      const myEpoch = ++deepEvalEpochRef.current;
      const abortController = new AbortController();
      deepAbortRef.current = abortController;
      deepInFlightKeyRef.current = sessionKey;

      void evaluateMoveNodeRef
        .current(targetNode.id, {
          silentActiveFact: true,
          requireDeep: true,
          visits: 32,
          withBestBranch: true,
          signal: abortController.signal,
        })
        .then((deepFact) => {
          if (deepAbortRef.current === abortController) {
            deepAbortRef.current = null;
            deepInFlightKeyRef.current = null;
          }
          if (abortController.signal.aborted || deepEvalEpochRef.current !== myEpoch) return;
          const cur = drillStateRef.current;
          if (!cur || getDrillSessionKey(cur) !== sessionKey) return;
          if (cur.status !== 'trying' && cur.status !== 'revealed') return;
          if (!deepFact) return;
          deepCompletedKeysRef.current.add(sessionKey);
          applyDeepFactForSession(deepFact, sessionKey, parentBoard);
        })
        .catch(() => {
          if (deepAbortRef.current === abortController) {
            deepAbortRef.current = null;
            deepInFlightKeyRef.current = null;
          }
        });
    },
    [applyDeepFactForSession, evaluateMoveNodeRef, factsMapRef, treeRef],
  );

  const scheduleSpeculativeDeepEval = useCallback(
    (urgent: boolean) => {
      const ds = drillStateRef.current;
      const sessionKey = getDrillSessionKey(ds);
      if (!ds || !sessionKey || (ds.status !== 'trying' && ds.status !== 'revealed')) return;

      const tree = treeRef.current;
      const targetNode =
        (ds.mistakeNodeId ? tree.findNodeById(ds.mistakeNodeId) : null) ??
        tree.mainLine(tree.root)[ds.mistakeMoveNum] ??
        null;
      if (!targetNode || !targetNode.parent) return;

      // 优先检查本地已缓存的深算结果，重开同一道错题时无需延迟即可立即回填 ownershipLedger
      const cached = factsMapRef.current.get(targetNode.id);
      if (
        cached &&
        cached.isDeep &&
        (cached.fact.ownershipLedger !== undefined ||
          cached.fact.grade === 'best' ||
          cached.fact.bestCoord === 'PASS')
      ) {
        deepCompletedKeysRef.current.add(sessionKey);
        if (ds.factSheet !== cached.fact) {
          applyDeepFactForSession(cached.fact, sessionKey, targetNode.parent.board);
        }
        return;
      }

      if (deepCompletedKeysRef.current.has(sessionKey)) return;
      if (
        deepInFlightKeyRef.current === sessionKey &&
        deepAbortRef.current &&
        !deepAbortRef.current.signal.aborted
      ) {
        return;
      }
      if (typeof document !== 'undefined' && (document.hidden || document.visibilityState === 'hidden')) {
        return;
      }
      if (!engineReadyRef.current || !evaluateMoveNodeRef?.current) return;

      if (urgent || speculativeDeepDelayMsRef.current <= 0) {
        launchDeepEvalNow(sessionKey);
        return;
      }

      if (deepDelayTimerRef.current !== null) return;
      const myEpoch = deepEvalEpochRef.current;
      deepDelayTimerRef.current = window.setTimeout(() => {
        deepDelayTimerRef.current = null;
        if (deepEvalEpochRef.current !== myEpoch) return;
        launchDeepEvalNow(sessionKey);
      }, speculativeDeepDelayMsRef.current);
    },
    [applyDeepFactForSession, evaluateMoveNodeRef, factsMapRef, launchDeepEvalNow, treeRef],
  );

  // Effect A：仅在切换/退出题目、已解出或卸载时取消 pending / 在途推测性深算
  useEffect(() => {
    if (!activeSessionKey || !isDeepEligible) return;
    scheduleSpeculativeDeepEval(needsDeepUrgentlyRef.current);
    return () => cancelPendingDeepEval();
  }, [activeSessionKey, isDeepEligible, cancelPendingDeepEval, scheduleSpeculativeDeepEval]);

  // Effect B：引擎就绪或玩家需要提示/揭晓时按需加速（无破坏性 cleanup，不打断同题在途深算）
  useEffect(() => {
    if (!activeSessionKey || !isDeepEligible || !engineReady) return;
    scheduleSpeculativeDeepEval(needsDeepUrgently);
  }, [activeSessionKey, isDeepEligible, engineReady, needsDeepUrgently, scheduleSpeculativeDeepEval]);

  // Effect C：页面隐藏/pagehide 时暂停定时器并取消推测性深算；回到可见时仅对仍有效且未完成的同一题恢复一次
  useEffect(() => {
    if (!activeSessionKey || !isDeepEligible) return;
    const isHidden = () =>
      typeof document !== 'undefined' && (document.hidden || document.visibilityState === 'hidden');
    const onVisibilityChange = () => {
      if (isHidden()) cancelPendingDeepEval();
      else scheduleSpeculativeDeepEval(needsDeepUrgentlyRef.current);
    };
    const onPageHide = () => {
      cancelPendingDeepEval();
    };
    const onPageShow = () => {
      if (!isHidden()) scheduleSpeculativeDeepEval(needsDeepUrgentlyRef.current);
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
    };
  }, [activeSessionKey, isDeepEligible, cancelPendingDeepEval, scheduleSpeculativeDeepEval]);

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
                    feedbackZh: i18n.getFixedT(getActiveLocale())('drill.triedPlayed'),
                    counted: false,
                  },
                ],
                feedback: i18n.getFixedT(getActiveLocale())('drill.triedPlayedFull', { coord }),
              }
            : null,
        );
        return;
      }

      // 重复点击已试错坐标：不计入 3/7 遍尝试次数（但若深算修正后该点已成当前一选正解则放行判定）
      if (coord !== current.expectedCoord && current.triedCoords.includes(coord)) {
        playDrillFeedback(false);
        setDrillState((prev) =>
          prev
            ? {
                ...prev,
                attempts: [
                  ...prev.attempts,
                  {
                    coord,
                    feedbackZh: i18n.getFixedT(getActiveLocale())('drill.triedDuplicate'),
                    counted: false,
                  },
                ],
                feedback: i18n.getFixedT(getActiveLocale())('drill.triedDuplicateFull', { coord }),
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
        const attemptStartMs = performance.now();
        let timing: { totalMs: number; computeMs: number } | null = null;
        let activeReqId: string | null = null;
        try {
          const beforeRecipe = treeRef.current.recipe(parentNd);
          const { id, promise } = engineRef.current.analyzeFourWay(
            beforeRecipe,
            p,
            1,
            kyu,
            true,
            false,
            {
              interactive: true,
              onTiming: (t) => {
                timing = t;
              },
            },
          );
          activeReqId = id;
          activeAttemptReqIdRef.current = id;
          const reads = await promise;
          if (
            attemptEpochRef.current !== myEpoch ||
            getDrillSessionKey(drillStateRef.current) !== originSessionKey
          ) {
            return;
          }
          const finalTiming = timing ?? {
            totalMs: Math.max(0, Math.round(performance.now() - attemptStartMs)),
            computeMs: 0,
          };
          reportSlowDrill(finalTiming.totalMs, finalTiming.computeMs);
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
          if (activeReqId && activeAttemptReqIdRef.current === activeReqId) {
            activeAttemptReqIdRef.current = null;
          }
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
        playerDisplayName,
      });

      if (evalRes.accepted) {
        const solvedQuality: 'best' | 'good' = evalRes.quality === 'best' ? 'best' : 'good';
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

        if (latest.mode === 'live_mistake' && onAdoptLiveMistakeMove) {
          const adopted = onAdoptLiveMistakeMove(latest.parentNodeId, p, false);
          if (!adopted) {
            setDrillState((prev) => (prev ? { ...prev, evaluatingAttempt: false } : null));
            return;
          }
          playDrillFeedback(true);
          const solvedMistakes = markMistakeSolved(latest.mistakeGameId, latest.mistakeMoveNum);
          setMistakes(solvedMistakes);
          setHintCoord?.(null);
          attemptEpochRef.current += 1;
          evaluatingRef.current = false;
          setDrillState(null);
          setPresentationState(null);
          setBoardDemo(null);
          onLiveMistakeSolved?.(
            buildLiveMistakeSolvedBrief({
              drill: latest,
              solvedCoord: coord,
              quality: solvedQuality,
              tryFact,
              explanation,
              playerDisplayName,
            }),
          );
          return;
        }
        playDrillFeedback(true);
        const solvedMistakes = markMistakeSolved(latest.mistakeGameId, latest.mistakeMoveNum);
        setMistakes(solvedMistakes);
        setHintCoord?.(null);
        const solvedMoveNoteZh = extractChosenGoodMoveNoteZh(
          coord,
          latest.expectedCoord,
          tryFact,
          explanation,
        );
        setDrillState((prev) =>
          prev
            ? {
                ...prev,
                status: 'solved',
                solvedCoord: coord,
                solvedQuality,
                solvedPtLoss: evalRes.ptLoss,
                ...(solvedMoveNoteZh ? { solvedMoveNoteZh } : {}),
                evaluatingAttempt: false,
                explanation,
                feedback: evalRes.feedbackZh,
              }
            : null,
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
          feedback: i18n.getFixedT(getActiveLocale())('drill.revealedAfterTries', {
            count: REVEAL_ANSWER_THRESHOLD,
            coord: latest.expectedCoord,
          }),
        };
        setHintCoord?.(null);
        setDrillState(revealedState);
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
      onAdoptLiveMistakeMove,
      onLiveMistakeSolved,
      onRevealOverlay,
      resolveParentNode,
      setBoardDemo,
      setHintCoord,
      setMistakes,
      setPresentationState,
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
    attemptEpochRef.current += 1;
    evaluatingRef.current = false;
    cancelActiveAttempt();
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
    setHintCoord?.(null);
    setDrillState(nextRevealed);
    onRevealOverlay?.(nextRevealed);
  }, [cancelActiveAttempt, onRevealOverlay, setHintCoord]);

  const handleDrillRetry = useCallback(() => {
    attemptEpochRef.current += 1;
    evaluatingRef.current = false;
    cancelActiveAttempt();
    if (!drillStateRef.current) return;
    setPresentationState(null);
    setBoardDemo(null);
    setHintCoord?.(null);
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
  }, [cancelActiveAttempt, setBoardDemo, setHintCoord, setPresentationState, setSelectedPoints, setSpotlightCoord]);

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
    setHintCoord?.(null);
    launchPresentationSlides([slide], 0, { keepDrill: true });
  }, [launchPresentationSlides, resolveParentNode, setHintCoord, treeRef]);

  const handleDrillViewOriginalReview = useCallback(() => {
    const current = drillStateRef.current;
    if (!current) return;
    attemptEpochRef.current += 1;
    evaluatingRef.current = false;
    cancelActiveAttempt();
    const targetMove = current.mistakeMoveNum;
    const targetGame = current.mistakeGameId;
    setDrillState(null);
    setHintCoord?.(null);
    setPresentationState(null);
    setBoardDemo(null);
    goToMainLineMove(treeRef.current, targetMove);
    setActiveView('review');
    pushAppRoute({ view: 'review', gameId: targetGame, moveNum: targetMove });
    setActiveFact(factsMapRef.current.get(treeRef.current.current.id)?.fact ?? null);
    bumpTree();
  }, [
    bumpTree,
    cancelActiveAttempt,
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
    cancelActiveAttempt();
    const tree = treeRef.current;
    const targetGame = current.mistakeGameId;
    setDrillState(null);
    setHintCoord?.(null);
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
    cancelActiveAttempt,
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
      cancelActiveAttempt();
      setPresentationState(null);
      setBoardDemo(null);
      setHintCoord?.(null);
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
      cancelActiveAttempt,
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

  const handleKeepOriginalLiveMove = useCallback(() => {
    const current = drillStateRef.current;
    if (!current) return;
    attemptEpochRef.current += 1;
    evaluatingRef.current = false;
    cancelActiveAttempt();
    const mistakeNodeId = current.mistakeNodeId ?? treeRef.current.current.id;
    setDrillState(null);
    setHintCoord?.(null);
    setPresentationState(null);
    setBoardDemo(null);
    onKeepOriginalLiveMistake?.(mistakeNodeId);
  }, [cancelActiveAttempt, onKeepOriginalLiveMistake, setBoardDemo, setHintCoord, setPresentationState, treeRef]);

  const enterDrillAtNode = useCallback(
    (nextState: DrillSessionState, parentNodeId: string) => {
      abortAiInFlight();
      attemptEpochRef.current += 1;
      evaluatingRef.current = false;
      cancelActiveAttempt();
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
      setHintCoord?.(null);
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
      cancelActiveAttempt,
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
        ? i18n.getFixedT(getActiveLocale())('explain.refutation.afterPlayed', {
            coord: targetFact.playedCoord,
            clause: formatLocalizedRefutationClause(targetFact.refutation, 'opponent'),
          })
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
          topCoords: buildInitialTopCoords(targetFact.bestCoord, targetFact.bestPv),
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
        ? i18n.getFixedT(getActiveLocale())('explain.refutation.afterPlayed', {
            coord: moment.factSheet.playedCoord,
            clause: formatLocalizedRefutationClause(moment.factSheet.refutation, 'opponent'),
          })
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
          topCoords: buildInitialTopCoords(moment.bestCoord, moment.factSheet.bestPv),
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
    handleKeepOriginalLiveMove,
    handleStartDrill,
    handlePracticeKeyMoment,
    handlePracticeActivePresentationSlide,
  };
}
