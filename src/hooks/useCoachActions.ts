import { useCallback, useRef } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { ChatMessageRecord } from '../../shared/protocol';
import type {
  BoardDemoInstruction,
  KeyMomentItem,
  MoveFactSheet,
  OpponentMode,
  PlayerColor,
  PlayGuidanceMode,
} from '../../shared/types';
import { buildLocalFallbackCoachReply } from '../../worker/localCoachFallback';
import { getActiveLocale, i18n } from '../i18n';
import type { ReviewTaskProgress } from '../components/CoachPanel';
import type { DrillSessionState } from '../core/drillSession';
import { BLACK, coordToPt, EMPTY, PASS, ptToCoord, type StoneNumColor, WHITE } from '../core/board19';
import { HIKARU_CHARACTER, SAI_CHARACTER } from '../core/characters';
import {
  buildGameReviewOverview19,
  buildMoveFactSheet19,
  selectKeyMoments19,
} from '../core/explain19';
import { type MistakeDrillItem, recordMistakeFromFact } from '../core/mistakeBook';
import {
  buildSlideFromFactSheet19,
  type PresentationSlide,
} from '../core/presentation19';
import { buildBoardSelectionContext19 } from '../core/selection19';
import type { GameNode19, GameTree19 } from '../core/sgf';
import {
  type ActiveScoringState,
  type FactCacheEntry,
  goToMainLineMove,
} from '../core/workbenchHelpers';
import { type EngineReadyStatus, isEngineCancelledError, type KataGoClient19 } from '../engine/client';
import type { WinratePoint19 } from '../engine/mcts19';
import type { useCoachSession } from './useCoachSession';

export type EvaluateMoveNodeFn = (
  nodeId: string,
  opts?: {
    silentActiveFact?: boolean;
    visits?: number;
    fast?: boolean;
    requireDeep?: boolean;
    withBestBranch?: boolean;
    /** 为 false 时仅评估展示，不写入错题本（如复盘随手翻步预览） */
    recordMistake?: boolean;
    /** 为 true 时允许在对战模式下执行（如终局主动复盘/总结） */
    allowInMatchMode?: boolean;
    signal?: AbortSignal;
  },
) => Promise<MoveFactSheet | null>;

const DEFAULT_SGF_PLAYER_NAMES = new Set(['', '黑方', '白方', HIKARU_CHARACTER.nameZh, SAI_CHARACTER.nameZh]);

/**
 * 判断一次节点评估是否应当尝试写入错题本：
 * - 双人对弈或显式关闭（复盘翻步预览）不收录；
 * - 本机人机对局（含切到复盘/全谱扫描）严格只收玩家执子方，不把 AI 的错手收进错题本；
 * - 外部导入棋谱在主动精算（全谱扫描/讲这手）时允许收录高价值失误。
 */
export function shouldRecordEvaluatedNodeMistake(args: {
  opponentMode: OpponentMode;
  studyMode: boolean;
  nodeColor: StoneNumColor | 0;
  playerColor: PlayerColor;
  sgfInfo?: Record<string, string>;
  recordMistake?: boolean;
}): boolean {
  if (args.recordMistake === false) return false;
  if (args.opponentMode === 'human') return false;
  if (args.nodeColor !== BLACK && args.nodeColor !== WHITE) return false;

  const playerNum: StoneNumColor = args.playerColor === 'black' ? BLACK : WHITE;
  if (!args.studyMode) {
    return args.nodeColor === playerNum;
  }

  const pb = (args.sgfInfo?.PB ?? '').trim();
  const pw = (args.sgfInfo?.PW ?? '').trim();
  if (pw === SAI_CHARACTER.nameZh) return args.nodeColor === BLACK;
  if (pb === SAI_CHARACTER.nameZh) return args.nodeColor === WHITE;

  const hasExternalMeta =
    Boolean((args.sgfInfo?.EV ?? '').trim()) ||
    Boolean((args.sgfInfo?.GN ?? '').trim()) ||
    !DEFAULT_SGF_PLAYER_NAMES.has(pb) ||
    !DEFAULT_SGF_PLAYER_NAMES.has(pw);

  if (!hasExternalMeta) {
    return args.nodeColor === playerNum;
  }
  return true;
}

/**
 * 解析自由提问对应的目标手节点：
 * 1. 若明确指定 `targetMoveNum`（如破题简析卡「请佐为细讲」指定第 71 手），优先沿当前分支/主线定位该手节点；
 * 2. 若未圈选区域且处于人机对弈（非复盘）、当前树尾是 AI 刚落的应手，则默认锚定玩家刚落的那一手（`cur.parent`），
 *    避免把 AI 的应手误评并覆写进顶部 `activeFact` 点评条。
 */
export function resolveQuestionTargetNode(args: {
  tree: GameTree19;
  targetMoveNum?: number;
  hasSelection: boolean;
  studyMode: boolean;
  opponentMode: OpponentMode;
  playerNumColor: StoneNumColor;
}): GameNode19 {
  const { tree, targetMoveNum, hasSelection, studyMode, opponentMode, playerNumColor } = args;
  const cur = tree.current;
  if (typeof targetMoveNum === 'number' && targetMoveNum >= 1) {
    for (let nd: GameNode19 | null = cur; nd; nd = nd.parent) {
      if (nd.depth === targetMoveNum) return nd;
    }
    const onMain = tree.mainLine(tree.root)[targetMoveNum];
    if (onMain) return onMain;
  }
  if (
    !hasSelection &&
    !studyMode &&
    opponentMode !== 'human' &&
    cur.color !== playerNumColor &&
    cur.parent?.parent
  ) {
    return cur.parent;
  }
  return cur;
}

type AskCoachFn = ReturnType<typeof useCoachSession>['askCoach'];

export interface UseCoachActionsOptions {
  treeRef: MutableRefObject<GameTree19>;
  engineRef: MutableRefObject<KataGoClient19 | null>;
  engineReady: EngineReadyStatus | null;
  engineError: string | null;
  gameId: string;
  studyMode: boolean;
  opponentMode: OpponentMode;
  opponentModeRef: MutableRefObject<OpponentMode>;
  playGuidanceModeRef?: MutableRefObject<PlayGuidanceMode>;
  guidanceDisabledRef?: MutableRefObject<boolean>;
  playerNumColor: StoneNumColor;
  activeFact: MoveFactSheet | null;
  selectedPoints: readonly number[];
  factsMapRef: MutableRefObject<Map<string, FactCacheEntry>>;
  keyMomentsRef: MutableRefObject<KeyMomentItem[]>;
  drillStateRef: MutableRefObject<DrillSessionState | null>;
  currentKyuRef: MutableRefObject<number>;
  studyModeRef: MutableRefObject<boolean>;
  playerColorRef: MutableRefObject<PlayerColor>;
  getCurrentGameTitle: (isReview: boolean, kyu: number) => string;
  askCoach: AskCoachFn;
  setMessages: Dispatch<SetStateAction<ChatMessageRecord[]>>;
  setActiveFact: Dispatch<SetStateAction<MoveFactSheet | null>>;
  setKeyMoments: Dispatch<SetStateAction<KeyMomentItem[]>>;
  setWinrateCurve: Dispatch<SetStateAction<WinratePoint19[]>>;
  setMistakes: Dispatch<SetStateAction<MistakeDrillItem[]>>;
  setReviewTask: Dispatch<SetStateAction<ReviewTaskProgress | null>>;
  gameEpochRef?: MutableRefObject<number>;
  beginAnalyzing?: (delayMs?: number) => () => void;
  setAnalyzingMove: Dispatch<SetStateAction<boolean>>;
  setAnnotateMode: Dispatch<SetStateAction<boolean>>;
  onClearDrill: () => void;
  setScoringState: Dispatch<SetStateAction<ActiveScoringState | null>>;
  onDismissScoringOverlay?: () => void;
  showToast: (msg: string) => void;
  bumpTree: () => void;
  onMoveFactReady?: (nodeId: string, fact: MoveFactSheet, fastMode: boolean) => void;
  launchPresentationSlides: (
    slides: PresentationSlide[],
    initialIdx?: number,
    opts?: { keepDrill?: boolean },
  ) => void;
  openDemoAsPresentation: (demo: BoardDemoInstruction, fallbackMoveNum?: number) => void;
}

export function useCoachActions(opts: UseCoachActionsOptions) {
  const {
    treeRef,
    engineRef,
    engineReady,
    engineError,
    gameId,
    studyMode,
    opponentMode,
    opponentModeRef,
    playGuidanceModeRef,
    guidanceDisabledRef,
    playerNumColor,
    activeFact,
    selectedPoints,
    factsMapRef,
    keyMomentsRef,
    drillStateRef,
    currentKyuRef,
    studyModeRef,
    playerColorRef,
    getCurrentGameTitle,
    askCoach,
    setMessages,
    setActiveFact,
    setKeyMoments,
    setWinrateCurve,
    setMistakes,
    setReviewTask,
    gameEpochRef,
    beginAnalyzing,
    setAnalyzingMove,
    setAnnotateMode,
    onClearDrill,
    setScoringState,
    onDismissScoringOverlay,
    showToast,
    bumpTree,
    onMoveFactReady,
    launchPresentationSlides,
    openDemoAsPresentation,
  } = opts;

  const coachActionEpochRef = useRef(0);
  const activeCoachControllersRef = useRef<Set<AbortController>>(new Set());
  const activeCoachReqIdsRef = useRef<Set<string>>(new Set());
  const activeCoachStopsRef = useRef<Set<() => void>>(new Set());

  const cancelActiveCoachActions = useCallback(() => {
    coachActionEpochRef.current += 1;
    for (const ctrl of activeCoachControllersRef.current) {
      ctrl.abort();
    }
    activeCoachControllersRef.current.clear();
    const engine = engineRef.current;
    for (const reqId of activeCoachReqIdsRef.current) {
      engine?.cancel(reqId);
    }
    activeCoachReqIdsRef.current.clear();
    for (const stop of activeCoachStopsRef.current) {
      stop();
    }
    activeCoachStopsRef.current.clear();
    setReviewTask(null);
  }, [engineRef, setReviewTask]);

  const evaluateMoveNode = useCallback<EvaluateMoveNodeFn>(
    async (nodeId, evalOpts = {}) => {
      const engine = engineRef.current;
      const isBlockedByMatchMode = () =>
        !evalOpts.allowInMatchMode &&
        (guidanceDisabledRef
          ? guidanceDisabledRef.current
          : !studyModeRef.current && playGuidanceModeRef?.current === 'match');
      if (!engine || !engineReady || evalOpts.signal?.aborted || isBlockedByMatchMode()) {
        return null;
      }
      const cached = factsMapRef.current.get(nodeId);
      const hasSatisfiedLedger =
        !evalOpts.withBestBranch ||
        cached?.fact.ownershipLedger !== undefined ||
        cached?.fact.grade === 'best' ||
        cached?.fact.bestCoord === 'PASS';
      if (cached && (!evalOpts.requireDeep || cached.isDeep) && hasSatisfiedLedger) {
        if (!evalOpts.silentActiveFact) {
          setActiveFact(cached.fact);
          onMoveFactReady?.(nodeId, cached.fact, !cached.isDeep);
        }
        return cached.fact;
      }

      const tree = treeRef.current;
      const node = tree.findNodeById(nodeId);
      if (!node || !node.parent) return null;

      const useFast = Boolean(evalOpts.fast && !evalOpts.requireDeep);
      const myGameEpoch = gameEpochRef?.current ?? 0;
      const myCoachEpoch = coachActionEpochRef.current;
      const trackForCancel = !evalOpts.allowInMatchMode;
      const stopAnalyzing = beginAnalyzing
        ? beginAnalyzing(220)
        : (() => {
            const busyTimer = window.setTimeout(() => setAnalyzingMove(true), 220);
            return () => {
              window.clearTimeout(busyTimer);
              setAnalyzingMove(false);
            };
          })();
      if (trackForCancel) {
        activeCoachStopsRef.current.add(stopAnalyzing);
      }
      let onAbort: (() => void) | null = null;
      let reqId: string | null = null;
      try {
        const kyu = currentKyuRef.current;
        const beforeRecipe = tree.recipe(node.parent);
        const visits = useFast ? 1 : (evalOpts.visits ?? 32);
        const { id, promise } = engine.analyzeFourWay(
          beforeRecipe,
          node.move,
          visits,
          kyu,
          useFast,
          Boolean(!useFast && evalOpts.withBestBranch),
        );
        reqId = id;
        if (trackForCancel) {
          activeCoachReqIdsRef.current.add(id);
        }
        if (evalOpts.signal) {
          onAbort = () => {
            if (trackForCancel) {
              activeCoachReqIdsRef.current.delete(id);
            }
            engine.cancel(id);
          };
          if (evalOpts.signal.aborted) {
            onAbort();
            return null;
          }
          evalOpts.signal.addEventListener('abort', onAbort, { once: true });
        }
        const reads = await promise;
        if (
          evalOpts.signal?.aborted ||
          (trackForCancel && coachActionEpochRef.current !== myCoachEpoch) ||
          isBlockedByMatchMode() ||
          (gameEpochRef && gameEpochRef.current !== myGameEpoch) ||
          treeRef.current !== tree
        ) {
          return null;
        }
        const fact = buildMoveFactSheet19({
          moveNum: node.depth,
          beforeNodeId: node.parent.id,
          beforeBoard: node.parent.board,
          afterBoard: node.board,
          move: node.move,
          kyu,
          reads,
        });
        const bestPrior = reads.before.moves[0]?.prior ?? 0.1;
        factsMapRef.current.set(nodeId, { fact, bestPrior, isDeep: !useFast });
        if (
          !evalOpts.silentActiveFact &&
          (tree.current.id === nodeId || tree.current.parent?.id === nodeId)
        ) {
          setActiveFact(fact);
        }

        if (!evalOpts.silentActiveFact && onMoveFactReady) {
          onMoveFactReady(nodeId, fact, useFast);
        }

        if (
          shouldRecordEvaluatedNodeMistake({
            opponentMode: opponentModeRef.current,
            studyMode: studyModeRef.current,
            nodeColor: node.color,
            playerColor: playerColorRef.current,
            sgfInfo: tree.info,
            recordMistake: evalOpts.recordMistake,
          })
        ) {
          const updatedMistakes = recordMistakeFromFact({
            gameId,
            gameTitle: getCurrentGameTitle(studyModeRef.current, kyu),
            fact,
          });
          if (updatedMistakes) {
            setMistakes(updatedMistakes);
          }
        }

        return fact;
      } catch {
        return null;
      } finally {
        if (reqId && trackForCancel) {
          activeCoachReqIdsRef.current.delete(reqId);
        }
        if (onAbort && evalOpts.signal) {
          evalOpts.signal.removeEventListener('abort', onAbort);
        }
        if (trackForCancel) {
          activeCoachStopsRef.current.delete(stopAnalyzing);
        }
        stopAnalyzing();
      }
    },
    [
      beginAnalyzing,
      currentKyuRef,
      engineReady,
      engineRef,
      factsMapRef,
      gameEpochRef,
      gameId,
      getCurrentGameTitle,
      onMoveFactReady,
      guidanceDisabledRef,
      opponentModeRef,
      playGuidanceModeRef,
      playerColorRef,
      setActiveFact,
      setAnalyzingMove,
      setMistakes,
      studyModeRef,
      treeRef,
    ],
  );

  const handleAnalyzeVariationTool = useCallback(
    async (args: { fromNodeId: string; moves: string[]; reason?: string }) => {
      const engine = engineRef.current;
      if (!engine || !engineReady) {
        return { error: i18n.getFixedT(getActiveLocale())('hookErrors.engineNotReady') };
      }
      const tree = treeRef.current;
      const startNode = tree.findNodeById(args.fromNodeId) ?? tree.current;
      const baseRecipe = tree.recipe(startNode);
      const simBoard = startNode.board.clone();
      const appliedMoves: Array<[number, StoneNumColor]> = [];

      for (const coord of args.moves) {
        const p = coordToPt(coord);
        if (p === null) {
          return {
            error: i18n.getFixedT(getActiveLocale())('hookErrors.invalidCoord', { coord }),
          };
        }
        const mover = simBoard.toPlay;
        if (p !== PASS && !simBoard.isLegal(p, mover)) {
          return {
            error: i18n.getFixedT(getActiveLocale())('hookErrors.illegalCoord', { coord }),
          };
        }
        simBoard.play(p);
        appliedMoves.push([p, mover]);
      }

      if (appliedMoves.length === 0) {
        const { promise } = engine.analyzePosition(baseRecipe, 40);
        const an = await promise;
        return {
          blackWinratePct: +(an.blackWinrate * 100).toFixed(1),
          blackScoreLead: +an.blackScoreLead.toFixed(1),
          topMoves: an.moves.slice(0, 4).map((m) => ({
            coord: ptToCoord(m.move),
            pv: m.pv.slice(0, 4).map(ptToCoord),
          })),
        };
      }

      const kyu = currentKyuRef.current;
      const firstMove = appliedMoves[0]![0];
      const { promise } = engine.analyzeFourWay(baseRecipe, firstMove, 36, kyu);
      const reads = await promise;
      const bAfterFirst = startNode.board.clone();
      bAfterFirst.play(firstMove);
      const firstFact = buildMoveFactSheet19({
        moveNum: startNode.depth + 1,
        beforeBoard: startNode.board,
        afterBoard: bAfterFirst,
        move: firstMove,
        kyu,
        reads,
      });

      const fullVarRecipe = {
        ...baseRecipe,
        moves: [...baseRecipe.moves, ...appliedMoves],
      };
      const { promise: endPromise } = engine.analyzePosition(fullVarRecipe, 36);
      const endAn = await endPromise;

      return {
        testedMoves: args.moves,
        firstMoveEvaluation: firstFact,
        afterSequence: {
          toPlay: endAn.toPlay === BLACK ? 'black' : 'white',
          blackWinratePct: +(endAn.blackWinrate * 100).toFixed(1),
          blackScoreLead: +endAn.blackScoreLead.toFixed(1),
          bestFollowUpPv: endAn.moves[0]
            ? [ptToCoord(endAn.moves[0].move), ...endAn.moves[0].pv.slice(0, 4).map(ptToCoord)]
            : [],
        },
      };
    },
    [currentKyuRef, engineReady, engineRef, treeRef],
  );

  const appendOfflineLocalReply = useCallback(
    (payload: Parameters<AskCoachFn>[0]) => {
      const local = buildLocalFallbackCoachReply({
        type: 'ask_coach',
        requestId: `offline_${Date.now()}`,
        ...payload,
      });
      const msgId = `local_${Date.now()}`;
      setMessages((prev) => [
        ...prev,
        {
          id: msgId,
          gameId,
          nodeId: payload.nodeId,
          moveNum: payload.moveNum,
          role: 'assistant',
          content: local.text,
          status: 'done',
          ...(local.demo ? { demo: local.demo } : {}),
          createdAt: Date.now(),
        },
      ]);
      if (local.demo && payload.mode !== 'game_summary' && !drillStateRef.current) {
        openDemoAsPresentation(local.demo, payload.moveNum);
      }
      setReviewTask(null);
    },
    [drillStateRef, gameId, openDemoAsPresentation, setMessages, setReviewTask],
  );

  const handleAskMoveWhy = useCallback(async () => {
    if (guidanceDisabledRef?.current) return;
    const tree = treeRef.current;
    const activeDrill = drillStateRef.current;
    const isLiveMistakeDrill = activeDrill?.mode === 'live_mistake';
    const drillTargetNode =
      isLiveMistakeDrill && activeDrill.mistakeNodeId
        ? tree.findNodeById(activeDrill.mistakeNodeId)
        : null;
    const rawCur = tree.current;
    const node =
      drillTargetNode ??
      (!studyMode &&
      opponentMode !== 'human' &&
      rawCur.color !== playerNumColor &&
      rawCur.parent?.parent
        ? rawCur.parent
        : rawCur.parent
          ? rawCur
          : null);
    if (!node) {
      showToast(i18n.getFixedT(getActiveLocale())('hookErrors.playBeforeReview'));
      return;
    }

    const startedAt = Date.now();
    const myGameEpoch = gameEpochRef?.current ?? 0;
    const myCoachEpoch = coachActionEpochRef.current;
    const ctrl = new AbortController();
    activeCoachControllersRef.current.add(ctrl);
    const isStale = () =>
      ctrl.signal.aborted ||
      coachActionEpochRef.current !== myCoachEpoch ||
      Boolean(guidanceDisabledRef?.current) ||
      (gameEpochRef !== undefined && gameEpochRef.current !== myGameEpoch) ||
      treeRef.current !== tree;

    // 实战失误反思/揭晓（live_mistake）期间保留试改会话，防止 AI 后台偷跑落子或用推演卡覆盖揭晓操作栏
    if (!isLiveMistakeDrill) {
      onClearDrill();
    }
    setReviewTask({
      kind: 'move_review',
      stage: 'deep_checking',
      detail: i18n.getFixedT(getActiveLocale())('reviewProgress.moveChecking', { n: node.depth }),
      percent: 35,
      startedAt,
    });

    try {
      const evaluatedFact = await evaluateMoveNode(node.id, {
        requireDeep: true,
        visits: 32,
        withBestBranch: true,
        signal: ctrl.signal,
      });
      if (isStale()) {
        return;
      }
      const fact = evaluatedFact ?? activeFact ?? undefined;
      if (fact && node.parent && !drillStateRef.current) {
        const slide = buildSlideFromFactSheet19({
          id: node.id,
          baseBoard: node.parent.board,
          fact,
        });
        if (slide) {
          launchPresentationSlides([slide], 0);
        }
      }

      setReviewTask({
        kind: 'move_review',
        stage: 'waiting_coach',
        detail: i18n.getFixedT(getActiveLocale())('reviewProgress.moveWaitingCoach', { n: node.depth }),
        percent: 82,
        startedAt,
      });

      const sent = askCoach({
        mode: 'move_review',
        nodeId: node.id,
        moveNum: node.depth,
        factSheet: fact,
        ruleset: tree.ruleset,
        komi: tree.komi,
        handicap: tree.handicap,
        handicapBonus: tree.handicapBonus,
      });
      if (!sent) {
        appendOfflineLocalReply({
          mode: 'move_review',
          nodeId: node.id,
          moveNum: node.depth,
          factSheet: fact,
        });
      }
    } catch (err) {
      if (isEngineCancelledError(err) || isStale()) return;
      setReviewTask({
        kind: 'move_review',
        stage: 'error',
        detail: i18n.getFixedT(getActiveLocale())('reviewProgress.moveError'),
        percent: 100,
        startedAt,
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      activeCoachControllersRef.current.delete(ctrl);
    }
  }, [
    activeFact,
    appendOfflineLocalReply,
    askCoach,
    drillStateRef,
    evaluateMoveNode,
    gameEpochRef,
    guidanceDisabledRef,
    launchPresentationSlides,
    onClearDrill,
    opponentMode,
    playerNumColor,
    setReviewTask,
    showToast,
    studyMode,
    treeRef,
  ]);

  const handleRequestGameSummary = useCallback(async () => {
    const t = i18n.getFixedT(getActiveLocale());
    const tree = treeRef.current;
    const line = tree.mainLine(tree.root).filter((n) => n.parent !== null);
    if (line.length < 4) {
      showToast(t('reviewProgress.summaryTooShort'));
      return;
    }

    if (onDismissScoringOverlay) {
      onDismissScoringOverlay();
    } else {
      setScoringState((prev) =>
        prev ? (prev.mode === 'finished' ? { ...prev, overlayVisible: false } : null) : null,
      );
    }

    const engine = engineRef.current;
    if (!engine || !engineReady) {
      setReviewTask({
        kind: 'game_summary',
        stage: 'error',
        detail: t('reviewProgress.enginePreparingDetail'),
        percent: 100,
        startedAt: Date.now(),
        error: engineError ?? t('reviewProgress.enginePreparingError'),
      });
      return;
    }

    const startedAt = Date.now();
    const myGameEpoch = gameEpochRef?.current ?? 0;
    setReviewTask({
      kind: 'game_summary',
      stage: 'scanning',
      detail: t('reviewProgress.summaryScanningInit', { total: line.length }),
      percent: 8,
      startedAt,
    });

    try {
      const endNode = line[line.length - 1]!;
      const fullRecipe = tree.recipe(endNode);
      const reviewBothSides = studyMode || opponentMode === 'human';
      const targetColor: StoneNumColor | 'both' = reviewBothSides ? 'both' : playerNumColor;

      const { promise: scanPromise } = engine.scanGameCrux(
        fullRecipe,
        targetColor,
        (completed, total) => {
          if (gameEpochRef && gameEpochRef.current !== myGameEpoch) return;
          const ratio = total > 0 ? completed / total : 0;
          setReviewTask({
            kind: 'game_summary',
            stage: 'scanning',
            detail: t('reviewProgress.summaryScanningProgress', { completed, total }),
            percent: Math.round(8 + ratio * 38),
            startedAt,
          });
        },
      );
      const { candidates: cruxList, curve } = await scanPromise;
      if ((gameEpochRef && gameEpochRef.current !== myGameEpoch) || treeRef.current !== tree) {
        return;
      }
      setWinrateCurve(curve);

      const pickedMoveNums: number[] = [];
      for (const c of cruxList) {
        if (pickedMoveNums.length >= 5) break;
        if (pickedMoveNums.every((m) => Math.abs(m - c.moveNum) >= 6)) {
          pickedMoveNums.push(c.moveNum);
        }
      }

      const suspectNodes = pickedMoveNums
        .map((m) => line[m - 1])
        .filter((nd): nd is NonNullable<typeof nd> => Boolean(nd));

      for (let i = 0; i < suspectNodes.length; i++) {
        if ((gameEpochRef && gameEpochRef.current !== myGameEpoch) || treeRef.current !== tree) {
          return;
        }
        const nd = suspectNodes[i]!;
        setReviewTask({
          kind: 'game_summary',
          stage: 'deep_checking',
          detail: t('reviewProgress.summaryDeepChecking', {
            moveNum: nd.depth,
            index: i + 1,
            total: suspectNodes.length,
          }),
          percent: Math.round(48 + ((i + 0.5) / Math.max(1, suspectNodes.length)) * 34),
          startedAt,
        });
        await evaluateMoveNode(nd.id, {
          silentActiveFact: true,
          requireDeep: true,
          visits: 32,
          withBestBranch: true,
          allowInMatchMode: true,
        });
      }
      if ((gameEpochRef && gameEpochRef.current !== myGameEpoch) || treeRef.current !== tree) {
        return;
      }

      const playerNodes = line.filter((n) => reviewBothSides || n.color === playerNumColor);
      const candidates = playerNodes
        .map((nd) => {
          const hit = factsMapRef.current.get(nd.id);
          return hit ? { nodeId: nd.id, bestMovePrior: hit.bestPrior, factSheet: hit.fact } : null;
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      const moments = selectKeyMoments19(candidates, currentKyuRef.current, { max: 4 });
      setKeyMoments(moments);
      keyMomentsRef.current = moments;

      const gameOverview = buildGameReviewOverview19({
        curve,
        cruxCandidates: cruxList,
        keyMoments: moments,
        totalMoves: line.length,
        komi: tree.komi,
        ...(tree.info.PB ? { blackName: tree.info.PB } : {}),
        ...(tree.info.PW ? { whiteName: tree.info.PW } : {}),
        ...(tree.info.RE ? { resultText: tree.info.RE } : {}),
        reviewTarget: reviewBothSides ? 'both' : playerNumColor === BLACK ? 'black' : 'white',
      });

      // 整盘复盘完成不自动强弹推演黑卡，仅将棋盘安静定位到胜负手，保留右侧阅读空间
      if (moments.length > 0 && studyMode) {
        const turning = moments.find((m) => m.isTurningPoint) ?? moments[0];
        if (turning) {
          goToMainLineMove(tree, turning.moveNum);
          bumpTree();
        }
      }

      setReviewTask({
        kind: 'game_summary',
        stage: 'waiting_coach',
        detail:
          moments.length > 0
            ? t('reviewProgress.summaryWaitingCoachMoments', {
                moves: moments.map((m) => m.moveNum).join(getActiveLocale() === 'en' ? ', ' : '、'),
              })
            : t('reviewProgress.summaryWaitingCoachClean'),
        percent: 88,
        startedAt,
      });

      const sent = askCoach({
        mode: 'game_summary',
        nodeId: tree.current.id,
        moveNum: tree.current.depth,
        keyMoments: moments,
        gameOverview,
        ruleset: tree.ruleset,
        komi: tree.komi,
        handicap: tree.handicap,
        handicapBonus: tree.handicapBonus,
      });

      if (!sent) {
        appendOfflineLocalReply({
          mode: 'game_summary',
          nodeId: tree.current.id,
          moveNum: tree.current.depth,
          keyMoments: moments,
          gameOverview,
        });
      }
    } catch (err) {
      if (isEngineCancelledError(err)) return;
      if (gameEpochRef && gameEpochRef.current !== myGameEpoch) return;
      setReviewTask({
        kind: 'game_summary',
        stage: 'error',
        detail: t('reviewProgress.summaryError'),
        percent: 100,
        startedAt,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }, [
    appendOfflineLocalReply,
    askCoach,
    bumpTree,
    currentKyuRef,
    engineError,
    engineReady,
    engineRef,
    evaluateMoveNode,
    factsMapRef,
    gameEpochRef,
    keyMomentsRef,
    onDismissScoringOverlay,
    opponentMode,
    playerNumColor,
    setKeyMoments,
    setReviewTask,
    setScoringState,
    setWinrateCurve,
    showToast,
    studyMode,
    treeRef,
  ]);

  const handleSendQuestion = useCallback(
    async (
      question: string,
      displayLabel?: string,
      questionOpts?: { targetMoveNum?: number },
    ) => {
      if (guidanceDisabledRef?.current) return;
      const tree = treeRef.current;
      const cur = tree.current;
      const engine = engineRef.current;
      const hasExplicitTargetMove =
        typeof questionOpts?.targetMoveNum === 'number' && questionOpts.targetMoveNum >= 1;
      const selSnapshot = hasExplicitTargetMove ? [] : [...selectedPoints];
      const kyu = currentKyuRef.current;
      const myGameEpoch = gameEpochRef?.current ?? 0;
      const myCoachEpoch = coachActionEpochRef.current;
      const ctrl = new AbortController();
      activeCoachControllersRef.current.add(ctrl);
      const isStale = () =>
        ctrl.signal.aborted ||
        coachActionEpochRef.current !== myCoachEpoch ||
        Boolean(guidanceDisabledRef?.current) ||
        (gameEpochRef !== undefined && gameEpochRef.current !== myGameEpoch) ||
        treeRef.current !== tree;

      setAnnotateMode(false);

      try {
        let enrichedSelection =
          selSnapshot.length > 0 ? buildBoardSelectionContext19(cur.board, selSnapshot) : null;

        if (selSnapshot.length > 0 && engine && engineReady) {
          const stopAnalyzing = beginAnalyzing
            ? beginAnalyzing(0)
            : (() => {
                setAnalyzingMove(true);
                return () => setAnalyzingMove(false);
              })();
          activeCoachStopsRef.current.add(stopAnalyzing);
          let reqId: string | null = null;
          try {
            const curRecipe = tree.recipe(cur);
            if (
              selSnapshot.length === 1 &&
              cur.board.color[selSnapshot[0]!] === EMPTY &&
              cur.board.isLegal(selSnapshot[0]!)
            ) {
              const candPt = selSnapshot[0]!;
              const { id, promise } = engine.analyzeFourWay(curRecipe, candPt, 32, kyu);
              reqId = id;
              activeCoachReqIdsRef.current.add(id);
              const reads = await promise;
              if (isStale()) {
                return;
              }
              const afterBoard = cur.board.clone();
              afterBoard.play(candPt);
              const candidateFact = buildMoveFactSheet19({
                moveNum: cur.depth + 1,
                beforeBoard: cur.board,
                afterBoard,
                move: candPt,
                kyu,
                reads,
              });
              enrichedSelection = buildBoardSelectionContext19(cur.board, selSnapshot, {
                analysis: reads.before,
                candidateFact,
              });
            } else {
              const { id, promise } = engine.analyzePosition(curRecipe, 32);
              reqId = id;
              activeCoachReqIdsRef.current.add(id);
              const posAnalysis = await promise;
              if (isStale()) {
                return;
              }
              enrichedSelection = buildBoardSelectionContext19(cur.board, selSnapshot, {
                analysis: posAnalysis,
              });
            }
          } catch (err) {
            if (isEngineCancelledError(err) || isStale()) return;
            // 本地引擎繁忙时降级使用纯几何气数事实
          } finally {
            if (reqId) {
              activeCoachReqIdsRef.current.delete(reqId);
            }
            activeCoachStopsRef.current.delete(stopAnalyzing);
            stopAnalyzing();
          }
        }

        if (isStale()) {
          return;
        }

        const targetNode = resolveQuestionTargetNode({
          tree,
          targetMoveNum: questionOpts?.targetMoveNum,
          hasSelection: selSnapshot.length > 0,
          studyMode: studyModeRef.current,
          opponentMode: opponentModeRef.current,
          playerNumColor,
        });
        const isAiMoveInHumanVsAi =
          !studyModeRef.current &&
          opponentModeRef.current !== 'human' &&
          targetNode.color !== playerNumColor;

        const fact =
          !enrichedSelection && targetNode.parent
            ? ((await evaluateMoveNode(targetNode.id, {
                silentActiveFact: isAiMoveInHumanVsAi,
                signal: ctrl.signal,
              })) ?? undefined)
            : factsMapRef.current.get(targetNode.id)?.fact;

        if (isStale()) {
          return;
        }

        const payload = {
          mode: 'free_question' as const,
          nodeId: targetNode.id,
          moveNum: targetNode.depth,
          ruleset: tree.ruleset,
          komi: tree.komi,
          handicap: tree.handicap,
          handicapBonus: tree.handicapBonus,
          ...(fact ? { factSheet: fact } : {}),
          ...(enrichedSelection ? { boardSelection: enrichedSelection } : {}),
          question,
          ...(displayLabel ? { displayQuestion: displayLabel } : {}),
        };

        const sent = askCoach(payload);
        if (!sent) {
          appendOfflineLocalReply(payload);
        }
      } finally {
        activeCoachControllersRef.current.delete(ctrl);
      }
    },
    [
      appendOfflineLocalReply,
      askCoach,
      beginAnalyzing,
      currentKyuRef,
      engineReady,
      engineRef,
      evaluateMoveNode,
      factsMapRef,
      gameEpochRef,
      guidanceDisabledRef,
      opponentModeRef,
      playerNumColor,
      selectedPoints,
      setAnalyzingMove,
      setAnnotateMode,
      studyModeRef,
      treeRef,
    ],
  );

  return {
    cancelActiveCoachActions,
    evaluateMoveNode,
    handleAnalyzeVariationTool,
    handleAskMoveWhy,
    handleRequestGameSummary,
    handleSendQuestion,
  };
}
