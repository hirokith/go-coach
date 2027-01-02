import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { getDefaultKomiForRuleset, type GoRuleset, isTerritoryRuleset } from '../../shared/rules';
import { getActiveLocale, i18n } from '../i18n';
import { formatStandardRankForLocale, type GameResultReason } from '../../shared/i18n';
import type { ChatMessageRecord } from '../../shared/protocol';
import type {
  KeyMomentItem,
  MoveFactSheet,
  OpponentMode,
  PlayerColor,
  PlayerProfileState,
  PlayGuidanceMode,
} from '../../shared/types';
import { clampKyu } from '../../shared/types';
import type { ReviewTaskProgress } from '../components/CoachPanel';
import type { DrillSessionState } from '../core/drillSession';
import type { ScoringBreakdown } from '../core/scoringTypes';
import { deriveBoardMode } from '../core/boardMode';
import { BLACK, PASS, ptToCoord, type StoneNumColor, WHITE } from '../core/board19';
import { getSgfPlayerNames } from '../core/characters';
import { playIllegalTap, playPassTone, playStoneClack } from '../core/gameSound';
import {
  type AppRouteView,
  createGameId,
  deleteLocalGame,
  loadLocalGameSnapshot,
  loadRecentGames,
  pruneOrphanGameSnapshots,
  pushAppRoute,
  type RecentGameEntry,
  saveLocalGameSnapshot,
  upsertRecentGame,
} from '../core/gameRouter';
import { deleteMistakesByGame, type MistakeDrillItem } from '../core/mistakeBook';
import {
  applySetupToolAtPoint,
  type BoardSetupDraft,
  buildGameTreeFromSetupDraft,
  clearSetupDraftStones,
  createSetupDraftFromTree,
  type SetupTool,
} from '../core/setup19';
import { GameTree19, ILLEGAL_REASON_ZH } from '../core/sgf';
import {
  type ActiveScoringState,
  buildSnapshotSignature,
  deriveFinishedScoringFromTree,
  downloadSgfString,
  type FactCacheEntry,
  goToMainLineMove,
  hydrateTreeFromLocal,
} from '../core/workbenchHelpers';
import { type EngineReadyStatus, isEngineCancelledError, type KataGoClient19 } from '../engine/client';
import {
  assessCountingReadiness19,
  estimateDeadStones19,
  shouldAiResign19,
  type WinratePoint19,
} from '../engine/territory19';
import type { EvaluateMoveNodeFn } from './useCoachActions';
import type { OpenDoublePassRiskConfirmArgs } from './useScoringAndJudgment';

export interface FinalizeSettlementArgs {
  resultCode: string;
  resultZh: string;
  resultReason?: GameResultReason;
  sublineZh?: string;
  winner: StoneNumColor | 0;
  marginAbs: number;
  deadStones?: Set<number>;
  score?: (ScoringBreakdown & { owner: Int8Array }) | null;
  recordRankOutcome?: boolean;
}

/** AI 停一手后给玩家的提示：decided = 大局已定提议点目，settled = 官子已收完 */
export interface AiPassNotice {
  nodeId: string;
  reason: 'decided' | 'settled';
}

export const AI_MIN_THINK_MS = 650;
export const AI_THINK_JITTER_MS = 220;

export function computeAiThinkRemainingMs(elapsedMs: number, minDelayMs: number): number {
  return Math.max(0, Math.round(minDelayMs - elapsedMs));
}

export interface UseGamePlayActionsOptions {
  treeRef: MutableRefObject<GameTree19>;
  engineRef: MutableRefObject<KataGoClient19 | null>;
  engineReady: EngineReadyStatus | null;
  activeView: AppRouteView;
  activeViewRef: MutableRefObject<AppRouteView>;
  studyMode: boolean;
  gameId: string;
  boardVersion: number;
  playerColor: PlayerColor;
  playerNumColor: StoneNumColor;
  opponentMode: OpponentMode;
  opponentModeRef: MutableRefObject<OpponentMode>;
  setOpponentMode: Dispatch<SetStateAction<OpponentMode>>;
  playGuidanceModeRef?: MutableRefObject<PlayGuidanceMode>;
  onChangePlayGuidanceMode?: (mode: PlayGuidanceMode) => void;
  defaultRuleset?: GoRuleset;
  setupDraft: BoardSetupDraft | null;
  setSetupDraft: Dispatch<SetStateAction<BoardSetupDraft | null>>;
  currentKyu: number;
  currentKyuRef: MutableRefObject<number>;
  playerDisplayName?: string;
  aiThinking: boolean;
  setAiThinking: Dispatch<SetStateAction<boolean>>;
  aiInFlightNodeIdRef: MutableRefObject<string | null>;
  aiEpochRef: MutableRefObject<number>;
  gameEpochRef: MutableRefObject<number>;
  beginGameSwitch: () => number;
  beginAnalyzing: (delayMs?: number) => () => void;
  abortAiInFlight: () => void;
  factsMapRef: MutableRefObject<Map<string, FactCacheEntry>>;
  settledGamesRef: MutableRefObject<Set<string>>;
  lastSavedSgfRef: MutableRefObject<Map<string, string>>;
  pendingInitialSyncGameRef: MutableRefObject<string | null>;
  pendingRouteJumpRef: MutableRefObject<{
    gameId: string;
    moveNum: number | null;
    drill: boolean;
  } | null>;
  scoringState: ActiveScoringState | null;
  scoringStateRef: MutableRefObject<ActiveScoringState | null>;
  setScoringState: Dispatch<SetStateAction<ActiveScoringState | null>>;
  finalizeGameSettlement: (args: FinalizeSettlementArgs) => void;
  openDoublePassRiskConfirm?: (args: OpenDoublePassRiskConfirmArgs) => void;
  dismissConfirmingScoring?: () => void;
  onCancelPendingManualCounting?: () => void;
  resetJudgmentForGameSwitch: () => void;
  drillState: DrillSessionState | null;
  setDrillState: Dispatch<SetStateAction<DrillSessionState | null>>;
  handleDrillPlayPoint: (p: number) => void;
  evaluateMoveNode: EvaluateMoveNodeFn;
  clearBoardOverlays: () => void;
  annotateMode?: boolean;
  bumpTree: () => void;
  syncGame: (payload: {
    sgf: string;
    playerColor: PlayerColor;
    opponentMode?: OpponentMode;
    currentKyu: number;
  }) => void;
  showToast: (msg: string) => void;
  setActiveView: Dispatch<SetStateAction<AppRouteView>>;
  setGameId: Dispatch<SetStateAction<string>>;
  setPlayerColor: Dispatch<SetStateAction<PlayerColor>>;
  setActiveFact: Dispatch<SetStateAction<MoveFactSheet | null>>;
  setKeyMoments: Dispatch<SetStateAction<KeyMomentItem[]>>;
  setWinrateCurve: Dispatch<SetStateAction<WinratePoint19[]>>;
  setHintCoord?: Dispatch<SetStateAction<string | null>>;
  setSpotlightCoord: Dispatch<SetStateAction<string | null>>;
  setMobileNavOpen: Dispatch<SetStateAction<boolean>>;
  setReviewTask: Dispatch<SetStateAction<ReviewTaskProgress | null>>;
  setAnalyzingMove: Dispatch<SetStateAction<boolean>>;
  setProfile: Dispatch<SetStateAction<PlayerProfileState>>;
  setMessages: Dispatch<SetStateAction<ChatMessageRecord[]>>;
  setRecentGames: Dispatch<SetStateAction<RecentGameEntry[]>>;
  setMistakes: Dispatch<SetStateAction<MistakeDrillItem[]>>;
}

export function useGamePlayActions(opts: UseGamePlayActionsOptions) {
  const {
    treeRef,
    engineRef,
    engineReady,
    activeView,
    activeViewRef,
    studyMode,
    gameId,
    boardVersion,
    playerColor,
    playerNumColor,
    opponentMode,
    opponentModeRef,
    setOpponentMode,
    playGuidanceModeRef,
    onChangePlayGuidanceMode,
    defaultRuleset = 'chinese',
    setupDraft,
    setSetupDraft,
    currentKyu,
    currentKyuRef,
    playerDisplayName,
    aiThinking,
    setAiThinking,
    aiInFlightNodeIdRef,
    aiEpochRef,
    gameEpochRef,
    beginGameSwitch,
    beginAnalyzing,
    abortAiInFlight,
    factsMapRef,
    settledGamesRef,
    lastSavedSgfRef,
    pendingInitialSyncGameRef,
    pendingRouteJumpRef,
    scoringState,
    scoringStateRef,
    setScoringState,
    finalizeGameSettlement,
    openDoublePassRiskConfirm,
    dismissConfirmingScoring,
    onCancelPendingManualCounting,
    drillState,
    setDrillState,
    handleDrillPlayPoint,
    evaluateMoveNode,
    clearBoardOverlays,
    annotateMode = false,
    bumpTree,
    syncGame,
    showToast,
    setActiveView,
    setGameId,
    setPlayerColor,
    setActiveFact,
    setWinrateCurve,
    setSpotlightCoord,
    setMobileNavOpen,
    setReviewTask,
    setAnalyzingMove,
    setProfile,
    setMessages,
    setRecentGames,
    setMistakes,
  } = opts;

  const [awaitingMistakeGate, setAwaitingMistakeGate] = useState(false);
  const [aiPassNotice, setAiPassNotice] = useState<AiPassNotice | null>(null);
  const dismissAiPassNotice = useCallback(() => setAiPassNotice(null), []);
  const awaitingMistakeGateNodeIdRef = useRef<string | null>(null);
  const playEvalAbortRef = useRef<AbortController | null>(null);
  const passInFlightRef = useRef(false);
  const passOpSeqRef = useRef(0);
  const passAnalysisReqIdRef = useRef<string | null>(null);
  const studyModeRef = useRef(studyMode);
  studyModeRef.current = studyMode;
  const setupDraftRef = useRef(setupDraft);
  setupDraftRef.current = setupDraft;
  const drillStateRef = useRef(drillState);
  drillStateRef.current = drillState;
  const clearMistakeGate = useCallback(() => {
    awaitingMistakeGateNodeIdRef.current = null;
    setAwaitingMistakeGate(false);
  }, []);
  const cancelPassEvaluation = useCallback(() => {
    const reqId = passAnalysisReqIdRef.current;
    passAnalysisReqIdRef.current = null;
    passOpSeqRef.current += 1;
    passInFlightRef.current = false;
    if (reqId) {
      engineRef.current?.cancel(reqId);
    }
  }, [engineRef]);
  const cancelPlayEvaluation = useCallback(() => {
    const controller = playEvalAbortRef.current;
    playEvalAbortRef.current = null;
    controller?.abort();
    cancelPassEvaluation();
    onCancelPendingManualCounting?.();
    clearMistakeGate();
  }, [cancelPassEvaluation, clearMistakeGate, onCancelPendingManualCounting]);

  useEffect(() => {
    if (
      activeView !== 'play' ||
      studyMode ||
      setupDraft !== null ||
      drillState !== null ||
      scoringState !== null
    ) {
      cancelPassEvaluation();
    }
  }, [activeView, cancelPassEvaluation, drillState, scoringState, setupDraft, studyMode]);

  const openRiskConfirm = useCallback(
    (args: OpenDoublePassRiskConfirmArgs) => {
      if (openDoublePassRiskConfirm) {
        openDoublePassRiskConfirm(args);
        return;
      }
      const tree = treeRef.current;
      const locale = getActiveLocale();
      const t = i18n.getFixedT(locale);
      const dead = new Set(args.deadStones);
      const sc = tree.scoreByRuleset(dead, tree.current, locale);
      const nextState: ActiveScoringState = {
        mode: 'confirming',
        overlayVisible: true,
        headlineZh: sc.resultZh,
        sublineZh: `${t('scoring.deadToggleHint')}${sc.captureHistoryIncomplete ? t('scoring.captureIncompleteNote') : ''}`,
        winner: sc.winner,
        deadStones: dead,
        score: { ...sc, deadCount: dead.size },
        doublePassRisk: {
          nodeId: args.nodeId,
          initiator: args.initiator,
          recordRankOutcome: args.recordRankOutcome,
          unassignedPoints: args.readiness.unassignedPoints,
          largestUnassignedRegion: args.readiness.largestUnassignedRegion,
          claimedUnassignedPoints: args.readiness.claimedUnassignedPoints,
          unsettledChainCount: args.readiness.unsettledChainCount,
          hasMajorUnclosedArea: args.readiness.hasMajorUnclosedArea,
          hasLiveTacticalAtari: args.readiness.hasLiveTacticalAtari,
        },
      };
      scoringStateRef.current = nextState;
      setScoringState(nextState);
    },
    [openDoublePassRiskConfirm, scoringStateRef, setScoringState, treeRef],
  );

  useEffect(() => () => cancelPlayEvaluation(), [cancelPlayEvaluation]);

  const triggerAiReplyIfNeeded = useCallback(async () => {
    const engine = engineRef.current;
    const tree = treeRef.current;
    if (
      !engine ||
      !engineReady ||
      activeView !== 'play' ||
      opponentModeRef.current === 'human' ||
      setupDraft !== null ||
      drillState ||
      awaitingMistakeGateNodeIdRef.current !== null
    ) {
      return;
    }
    if (scoringStateRef.current !== null || tree.isOver() || tree.toPlay === playerNumColor) return;
    if (aiInFlightNodeIdRef.current !== null) return;

    const targetNode = tree.current;
    const targetNodeId = targetNode.id;
    const expectedAiColor = tree.toPlay;
    const myEpoch = ++aiEpochRef.current;
    const myGameEpoch = gameEpochRef.current;
    aiInFlightNodeIdRef.current = targetNodeId;
    setAiThinking(true);

    try {
      const kyu = currentKyuRef.current;
      const isStaleAiReply = () =>
        aiEpochRef.current !== myEpoch ||
        gameEpochRef.current !== myGameEpoch ||
        aiInFlightNodeIdRef.current !== targetNodeId ||
        activeViewRef.current !== 'play' ||
        (opponentModeRef.current as OpponentMode) === 'human' ||
        scoringStateRef.current !== null ||
        treeRef.current !== tree ||
        tree.current.id !== targetNodeId ||
        tree.toPlay !== expectedAiColor ||
        tree.toPlay === playerNumColor;

      const thinkStartedAt = performance.now();
      const targetThinkMs = AI_MIN_THINK_MS + Math.floor(Math.random() * AI_THINK_JITTER_MS);
      const { move, analysis } = await engine.selectBotMove(tree.recipe(targetNode), kyu);

      if (isStaleAiReply()) {
        return;
      }

      const remainingMs = computeAiThinkRemainingMs(
        performance.now() - thinkStartedAt,
        targetThinkMs,
      );
      if (remainingMs > 0) {
        await new Promise<void>((resolve) => {
          window.setTimeout(resolve, remainingMs);
        });
        if (isStaleAiReply()) {
          return;
        }
      }

      if (shouldAiResign19({ board: targetNode.board, kyu, analysis })) {
        aiInFlightNodeIdRef.current = null;
        setAiThinking(false);
        const locale = getActiveLocale();
        const t = i18n.getFixedT(locale);
        finalizeGameSettlement({
          resultCode: playerNumColor === BLACK ? 'B+R' : 'W+R',
          resultZh: t('scoring.aiResignResult', {
            winner: playerNumColor === BLACK ? t('common.black') : t('common.white'),
          }),
          resultReason: 'ai_resign',
          sublineZh: t('scoring.resignSubline'),
          winner: playerNumColor,
          marginAbs: Math.max(20, Math.abs(analysis.blackScoreLead)),
        });
        return;
      }

      // 分离胜负预测与可数子判定：移除大幅落后就覆盖正常着手的行为
      const finalMove = move;

      // 顺序 B（玩家先停 -> AI 拟跟停）：在第 2 次 PASS 正式写入前做未封口/死活风险拦截
      if (finalMove === PASS && targetNode.board.passes >= 1) {
        const dead = estimateDeadStones19(targetNode.board, analysis.blackOwnership);
        const readiness = assessCountingReadiness19({
          board: targetNode.board,
          blackOwnership: analysis.blackOwnership,
          deadStones: dead,
        });
        if (readiness.riskLevel === 'risky') {
          aiInFlightNodeIdRef.current = null;
          setAiThinking(false);
          openRiskConfirm({
            nodeId: targetNodeId,
            initiator: 'ai',
            recordRankOutcome: true,
            deadStones: dead,
            readiness,
          });
          return;
        }
      }

      const prevAiCaptures = tree.board.captures[expectedAiColor];
      const child = tree.play(finalMove);
      aiInFlightNodeIdRef.current = null;
      setAiThinking(false);
      bumpTree();

      if (child) {
        if (finalMove === PASS) {
          playPassTone();
        } else {
          const capturedDelta = Math.max(0, tree.board.captures[expectedAiColor] - prevAiCaptures);
          playStoneClack(expectedAiColor, capturedDelta);
        }
        if (tree.isOver()) {
          const dead = estimateDeadStones19(tree.board, analysis.blackOwnership);
          const locale = getActiveLocale();
          const t = i18n.getFixedT(locale);
          const sc = tree.scoreByRuleset(dead, tree.current, locale);
          const baseSub = isTerritoryRuleset(tree.ruleset)
            ? t('scoring.confirmedTerritory', { ruleset: t(`common.rulesets.${tree.ruleset}`) })
            : t('scoring.confirmedChinese');
          finalizeGameSettlement({
            resultCode: sc.resultCode,
            resultZh: sc.resultZh,
            resultReason: 'count',
            sublineZh: `${baseSub}${sc.captureHistoryIncomplete ? t('scoring.captureIncompleteNote') : ''}`,
            winner: sc.winner,
            marginAbs: Math.abs(sc.margin),
            deadStones: dead,
            score: { ...sc, deadCount: dead.size },
          });
          return;
        }

        syncGame({ sgf: tree.toSGF(), playerColor, opponentMode: 'ai', currentKyu: kyu });
        if (finalMove === PASS) {
          setAiPassNotice({ nodeId: child.id, reason: 'settled' });
        }
      }
    } catch (err) {
      if (isEngineCancelledError(err)) return;
      if (aiEpochRef.current === myEpoch && gameEpochRef.current === myGameEpoch) {
        showToast(
          err instanceof Error
            ? err.message
            : i18n.getFixedT(getActiveLocale())('game.toastAiError'),
        );
      }
    } finally {
      if (aiEpochRef.current === myEpoch && aiInFlightNodeIdRef.current === targetNodeId) {
        aiInFlightNodeIdRef.current = null;
        setAiThinking(false);
      }
    }
  }, [
    activeView,
    activeViewRef,
    aiEpochRef,
    aiInFlightNodeIdRef,
    bumpTree,
    currentKyuRef,
    drillState,
    engineReady,
    engineRef,
    finalizeGameSettlement,
    gameEpochRef,
    openRiskConfirm,
    opponentModeRef,
    playerColor,
    playerNumColor,
    scoringStateRef,
    setAiThinking,
    setupDraft,
    showToast,
    syncGame,
    treeRef,
  ]);

  useEffect(() => {
    if (
      engineReady &&
      activeView === 'play' &&
      opponentMode !== 'human' &&
      setupDraft === null &&
      !drillState &&
      !awaitingMistakeGate &&
      !scoringState &&
      !treeRef.current.isOver() &&
      treeRef.current.toPlay !== playerNumColor
    ) {
      void triggerAiReplyIfNeeded();
    }
  }, [
    activeView,
    awaitingMistakeGate,
    boardVersion,
    drillState,
    engineReady,
    opponentMode,
    playerNumColor,
    scoringState,
    setupDraft,
    treeRef,
    triggerAiReplyIfNeeded,
  ]);

  const handlePlayPoint = useCallback(
    (p: number) => {
      if (setupDraft !== null) {
        setSpotlightCoord(null);
        if (setupDraft.tool === 'black' || setupDraft.tool === 'white') {
          const prevStone = setupDraft.stones.get(p) ?? 0;
          const placingColor = setupDraft.tool === 'black' ? BLACK : WHITE;
          if (prevStone !== placingColor) {
            playStoneClack(placingColor, 0);
          }
        }
        setSetupDraft((prev) => (prev ? applySetupToolAtPoint(prev, p) : null));
        return;
      }

      const tree = treeRef.current;
      const isHumanVsHuman = opponentModeRef.current === 'human';
      const boardMode = deriveBoardMode({
        setupActive: false,
        studyMode,
        opponentMode: opponentModeRef.current,
        scoringMode: scoringStateRef.current?.mode ?? null,
        drillStatus: drillState?.status ?? null,
        annotateMode,
        toPlay: tree.toPlay,
        playerNumColor,
        aiBusy: aiThinking || aiInFlightNodeIdRef.current !== null,
      });
      if (!boardMode.canHumanPlay) return;

      clearBoardOverlays();

      if (drillState) {
        void handleDrillPlayPoint(p);
        return;
      }

      const check = tree.checkMove(p);
      if (!check.ok) {
        playIllegalTap();
        showToast(ILLEGAL_REASON_ZH[check.reason]);
        return;
      }

      cancelPassEvaluation();
      onCancelPendingManualCounting?.();

      const moverColor = tree.toPlay;
      const prevCaptures = tree.board.captures[moverColor];
      const node = tree.play(p);
      if (!node) return;
      const capturedDelta = Math.max(0, tree.board.captures[moverColor] - prevCaptures);
      playStoneClack(moverColor, capturedDelta);

      // 人机对弈（仅指导棋模式）中等待约 50ms 快评完成再决定是否放行 AI 应手，避免 AI 先落子剧透反击点；对战模式跳过自动快评与门控
      const isMatchPlay = !studyMode && playGuidanceModeRef?.current === 'match';
      const shouldGateAiForMistakeCheck =
        !isMatchPlay &&
        !studyMode &&
        !isHumanVsHuman &&
        node.color === playerNumColor &&
        Boolean(engineReady);
      if (shouldGateAiForMistakeCheck) {
        awaitingMistakeGateNodeIdRef.current = node.id;
        setAwaitingMistakeGate(true);
      }

      bumpTree();

      syncGame({
        sgf: tree.toSGF(),
        playerColor,
        opponentMode: opponentModeRef.current,
        currentKyu: currentKyuRef.current,
      });
      if (isMatchPlay) {
        return;
      }
      if (shouldGateAiForMistakeCheck) {
        playEvalAbortRef.current?.abort();
        const controller = new AbortController();
        playEvalAbortRef.current = controller;
        const gatedNodeId = node.id;
        void evaluateMoveNode(gatedNodeId, { fast: true, signal: controller.signal }).finally(() => {
          if (playEvalAbortRef.current === controller) {
            playEvalAbortRef.current = null;
          }
          if (awaitingMistakeGateNodeIdRef.current === gatedNodeId) {
            awaitingMistakeGateNodeIdRef.current = null;
            setAwaitingMistakeGate(false);
          }
        });
      } else if (node.color === playerNumColor || studyMode || isHumanVsHuman) {
        playEvalAbortRef.current?.abort();
        const controller = new AbortController();
        playEvalAbortRef.current = controller;
        void evaluateMoveNode(node.id, { fast: true, signal: controller.signal }).finally(() => {
          if (playEvalAbortRef.current === controller) {
            playEvalAbortRef.current = null;
          }
        });
      }
    },
    [
      aiInFlightNodeIdRef,
      aiThinking,
      annotateMode,
      bumpTree,
      cancelPassEvaluation,
      clearBoardOverlays,
      currentKyuRef,
      drillState,
      engineReady,
      evaluateMoveNode,
      handleDrillPlayPoint,
      onCancelPendingManualCounting,
      opponentModeRef,
      playGuidanceModeRef,
      playerColor,
      playerNumColor,
      scoringStateRef,
      setSetupDraft,
      setSpotlightCoord,
      setupDraft,
      showToast,
      studyMode,
      syncGame,
      treeRef,
    ],
  );

  const handlePass = useCallback(async () => {
    const isHumanVsHuman = opponentModeRef.current === 'human';
    const boardMode = deriveBoardMode({
      setupActive: setupDraft !== null,
      studyMode,
      opponentMode: opponentModeRef.current,
      scoringMode: scoringStateRef.current?.mode ?? null,
      drillStatus: drillState?.status ?? null,
      annotateMode,
      toPlay: treeRef.current.toPlay,
      playerNumColor,
      aiBusy: aiThinking || aiInFlightNodeIdRef.current !== null,
    });
    if (!boardMode.canPass) {
      return;
    }

    const tree = treeRef.current;

    // 顺序 A（AI 或双人前一手已停 -> 玩家点击停手）：在第 2 次 PASS 正式写入前做风险评估与防误结算拦截
    if (!studyMode && tree.board.passes >= 1) {
      if (
        activeViewRef.current !== 'play' ||
        tree.isOver() ||
        Boolean(tree.info.RE?.trim()) ||
        scoringStateRef.current !== null
      ) {
        return;
      }
      if (passInFlightRef.current) return;
      cancelPlayEvaluation();
      setAiPassNotice(null);
      const myPassSeq = ++passOpSeqRef.current;
      passInFlightRef.current = true;
      const targetNode = tree.current;
      const targetNodeId = targetNode.id;
      const myGameEpoch = gameEpochRef.current;
      const myAiEpoch = aiEpochRef.current;
      const isPassEvalStale = () =>
        passOpSeqRef.current !== myPassSeq ||
        gameEpochRef.current !== myGameEpoch ||
        aiEpochRef.current !== myAiEpoch ||
        activeViewRef.current !== 'play' ||
        studyModeRef.current ||
        treeRef.current !== tree ||
        tree.current.id !== targetNodeId ||
        tree.board.passes < 1 ||
        tree.isOver() ||
        Boolean(tree.info.RE?.trim()) ||
        scoringStateRef.current !== null ||
        setupDraftRef.current !== null ||
        drillStateRef.current !== null;
      let dead = new Set<number>();
      let blackOwnership: Float32Array | number[] | undefined;

      try {
        const engine = engineRef.current;
        if (engine && engineReady) {
          const stopAnalyzing = beginAnalyzing(180);
          try {
            const { id, promise } = engine.analyzePosition(tree.recipe(targetNode), 24);
            passAnalysisReqIdRef.current = id;
            const an = await promise;
            if (passAnalysisReqIdRef.current === id) {
              passAnalysisReqIdRef.current = null;
            }
            if (isPassEvalStale()) {
              return;
            }
            blackOwnership = an.blackOwnership;
            dead = estimateDeadStones19(targetNode.board, an.blackOwnership);
          } catch (err) {
            if (isEngineCancelledError(err)) return;
            // 降级使用空死子集与纯棋盘连通空区检查
          } finally {
            stopAnalyzing();
          }
        }
        if (isPassEvalStale()) {
          return;
        }

        const readiness = assessCountingReadiness19({
          board: targetNode.board,
          blackOwnership,
          deadStones: dead,
        });
        if (readiness.riskLevel === 'risky') {
          openRiskConfirm({
            nodeId: targetNodeId,
            initiator: 'human',
            recordRankOutcome: !isHumanVsHuman,
            deadStones: dead,
            readiness,
          });
          return;
        }

        const secondPass = tree.pass();
        if (!secondPass) return;
        playPassTone();
        clearBoardOverlays();
        bumpTree();

        const locale = getActiveLocale();
        const t = i18n.getFixedT(locale);
        const sc = tree.scoreByRuleset(dead, tree.current, locale);
        const baseSub = isTerritoryRuleset(tree.ruleset)
          ? t('scoring.confirmedTerritory', { ruleset: t(`common.rulesets.${tree.ruleset}`) })
          : t('scoring.confirmedChinese');
        finalizeGameSettlement({
          resultCode: sc.resultCode,
          resultZh: sc.resultZh,
          resultReason: 'count',
          sublineZh: `${baseSub}${sc.captureHistoryIncomplete ? t('scoring.captureIncompleteNote') : ''}`,
          winner: sc.winner,
          marginAbs: Math.abs(sc.margin),
          deadStones: dead,
          score: { ...sc, deadCount: dead.size },
          recordRankOutcome: !isHumanVsHuman,
        });
      } finally {
        if (passOpSeqRef.current === myPassSeq) {
          passInFlightRef.current = false;
          passAnalysisReqIdRef.current = null;
        }
      }
      return;
    }

    const node = tree.pass();
    if (!node) return;

    cancelPlayEvaluation();
    playPassTone();
    clearBoardOverlays();
    bumpTree();

    syncGame({
      sgf: tree.toSGF(),
      playerColor,
      opponentMode: opponentModeRef.current,
      currentKyu: currentKyuRef.current,
    });
  }, [
    activeViewRef,
    aiEpochRef,
    aiInFlightNodeIdRef,
    aiThinking,
    annotateMode,
    beginAnalyzing,
    bumpTree,
    cancelPlayEvaluation,
    clearBoardOverlays,
    currentKyuRef,
    drillState,
    engineReady,
    engineRef,
    finalizeGameSettlement,
    gameEpochRef,
    openRiskConfirm,
    opponentModeRef,
    playerColor,
    playerNumColor,
    scoringStateRef,
    setAnalyzingMove,
    setupDraft,
    studyMode,
    syncGame,
    treeRef,
  ]);

  const handleUndo = useCallback(() => {
    if (setupDraft !== null) return;
    cancelPlayEvaluation();
    abortAiInFlight();
    const tree = treeRef.current;
    clearBoardOverlays();
    setDrillState(null);
    if (scoringStateRef.current?.mode === 'confirming' || scoringState?.mode === 'confirming') {
      if (dismissConfirmingScoring) dismissConfirmingScoring();
      else setScoringState(null);
      return;
    }
    if (scoringState?.mode === 'finished') {
      delete tree.info.RE;
      setScoringState(null);
    }
    tree.undo();
    const isHumanVsHuman = opponentModeRef.current === 'human';
    if (!studyMode && !isHumanVsHuman && tree.current.parent && tree.toPlay !== playerNumColor) {
      tree.undo();
    }
    setActiveFact(factsMapRef.current.get(tree.current.id)?.fact ?? null);
    syncGame({
      sgf: tree.toSGF(),
      playerColor,
      opponentMode: opponentModeRef.current,
      currentKyu: currentKyuRef.current,
    });
    bumpTree();
  }, [
    abortAiInFlight,
    bumpTree,
    clearBoardOverlays,
    currentKyuRef,
    dismissConfirmingScoring,
    factsMapRef,
    opponentModeRef,
    playerColor,
    playerNumColor,
    scoringState?.mode,
    setActiveFact,
    setDrillState,
    setScoringState,
    setupDraft,
    studyMode,
    syncGame,
    treeRef,
  ]);

  const handleStepBy = useCallback(
    (delta: number) => {
      const tree = treeRef.current;
      cancelPlayEvaluation();
      clearBoardOverlays();
      setDrillState(null);
      if (delta < 0) {
        for (let i = 0; i < -delta; i++) tree.undo();
      } else {
        for (let i = 0; i < delta; i++) tree.redo();
      }
      setActiveFact(factsMapRef.current.get(tree.current.id)?.fact ?? null);
      bumpTree();
    },
    [bumpTree, clearBoardOverlays, factsMapRef, setActiveFact, setDrillState, treeRef],
  );

  const handleJumpMoveNumber = useCallback(
    (targetMove: number) => {
      const tree = treeRef.current;
      cancelPlayEvaluation();
      clearBoardOverlays();
      setDrillState(null);
      goToMainLineMove(tree, targetMove);
      setActiveFact(factsMapRef.current.get(tree.current.id)?.fact ?? null);
      bumpTree();
    },
    [bumpTree, clearBoardOverlays, factsMapRef, setActiveFact, setDrillState, treeRef],
  );

  const handleStartNewGame = useCallback(
    (startOpts: {
      opponentMode?: OpponentMode;
      guidanceMode?: PlayGuidanceMode;
      kyu: number;
      playerColor: PlayerColor;
      handicap: number;
      ruleset?: GoRuleset;
      komi?: number;
      enterSetup?: boolean;
    }) => {
      cancelPlayEvaluation();
      beginGameSwitch();
      if (startOpts.guidanceMode) {
        onChangePlayGuidanceMode?.(startOpts.guidanceMode);
      }
      const nextMode: OpponentMode = startOpts.opponentMode === 'human' ? 'human' : 'ai';
      const newId = createGameId();
      pendingInitialSyncGameRef.current = newId;
      pendingRouteJumpRef.current = null;
      setScoringState(null);
      setMobileNavOpen(false);
      setOpponentMode(nextMode);
      opponentModeRef.current = nextMode;
      setPlayerColor(startOpts.playerColor);
      if (nextMode === 'ai') {
        currentKyuRef.current = startOpts.kyu;
        setProfile((prev) => ({ ...prev, currentKyu: startOpts.kyu }));
      }
      setMessages([]);

      const nextRuleset: GoRuleset = startOpts.ruleset ?? defaultRuleset;
      const nextTree = new GameTree19({
        ruleset: nextRuleset,
        komi: startOpts.komi ?? getDefaultKomiForRuleset(nextRuleset, startOpts.handicap),
        handicap: startOpts.handicap,
      });
      treeRef.current = nextTree;
      setSetupDraft(startOpts.enterSetup ? createSetupDraftFromTree(nextTree) : null);
      const sgf = nextTree.toSGF();
      const now = Date.now();
      pruneOrphanGameSnapshots(new Set([newId]));
      if (startOpts.handicap >= 2 || nextMode === 'human' || startOpts.enterSetup) {
        saveLocalGameSnapshot(newId, {
          sgf,
          playerColor: startOpts.playerColor,
          opponentMode: nextMode,
          studyMode: false,
          cursorDepth: 0,
          updatedAt: now,
        });
      }
      lastSavedSgfRef.current.set(
        newId,
        buildSnapshotSignature({
          sgf,
          playerColor: startOpts.playerColor,
          opponentMode: nextMode,
          cursorDepth: 0,
        }),
      );
      setGameId(newId);
      setActiveView('play');
      pushAppRoute({ view: 'play', gameId: newId });
      bumpTree();
    },
    [
      beginGameSwitch,
      bumpTree,
      cancelPlayEvaluation,
      currentKyuRef,
      defaultRuleset,
      lastSavedSgfRef,
      onChangePlayGuidanceMode,
      opponentModeRef,
      pendingInitialSyncGameRef,
      pendingRouteJumpRef,
      setActiveView,
      setGameId,
      setMessages,
      setMobileNavOpen,
      setOpponentMode,
      setPlayerColor,
      setProfile,
      setReviewTask,
      setScoringState,
      setSetupDraft,
      setWinrateCurve,
      treeRef,
    ],
  );

  const handleEnterSetupMode = useCallback(() => {
    cancelPlayEvaluation();
    abortAiInFlight();
    clearBoardOverlays();
    setDrillState(null);
    setScoringState((prev) =>
      prev?.mode === 'finished' ? (prev.overlayVisible ? { ...prev, overlayVisible: false } : prev) : null,
    );
    setSetupDraft(createSetupDraftFromTree(treeRef.current));
  }, [abortAiInFlight, clearBoardOverlays, setDrillState, setScoringState, setSetupDraft, treeRef]);

  const handleChangeSetupTool = useCallback(
    (tool: SetupTool) => {
      setSpotlightCoord(null);
      setSetupDraft((prev) => (prev ? { ...prev, tool } : null));
    },
    [setSetupDraft, setSpotlightCoord],
  );

  const handleChangeSetupToPlay = useCallback(
    (toPlay: PlayerColor) => {
      setSetupDraft((prev) => (prev ? { ...prev, toPlay } : null));
    },
    [setSetupDraft],
  );

  const handleClearSetupStones = useCallback(() => {
    setSpotlightCoord(null);
    setSetupDraft((prev) => (prev ? clearSetupDraftStones(prev) : null));
  }, [setSetupDraft, setSpotlightCoord]);

  const handleCancelSetupMode = useCallback(() => {
    setSpotlightCoord(null);
    setSetupDraft(null);
  }, [setSetupDraft, setSpotlightCoord]);

  const handleCommitSetupMode = useCallback(() => {
    if (!setupDraft) return;
    const t = i18n.getFixedT(getActiveLocale());
    const komi = treeRef.current.komi;
    const built = buildGameTreeFromSetupDraft(setupDraft, komi, treeRef.current.ruleset);
    if (!built.ok) {
      const samplePt = built.zeroLibertyPoints[0];
      const sampleCoord = samplePt !== undefined ? ptToCoord(samplePt) : '';
      if (sampleCoord && sampleCoord !== 'PASS') {
        setSpotlightCoord(sampleCoord);
      }
      showToast(
        sampleCoord && sampleCoord !== 'PASS'
          ? t('game.toastSetupZeroLibCoord', { coord: sampleCoord })
          : t('game.toastSetupZeroLib'),
      );
      return;
    }

    beginGameSwitch();
    settledGamesRef.current.delete(gameId);
    setScoringState(null);

    const prevTree = treeRef.current;
    if (prevTree.info.GN) built.tree.info.GN = prevTree.info.GN;
    if (prevTree.info.EV) built.tree.info.EV = prevTree.info.EV;
    treeRef.current = built.tree;
    setSetupDraft(null);

    const sgf = built.tree.toSGF();
    const now = Date.now();
    const mode = opponentModeRef.current;
    saveLocalGameSnapshot(gameId, {
      sgf,
      playerColor,
      opponentMode: mode,
      studyMode,
      cursorDepth: 0,
      updatedAt: now,
    });
    lastSavedSgfRef.current.set(
      gameId,
      buildSnapshotSignature({
        sgf,
        playerColor,
        opponentMode: mode,
        cursorDepth: 0,
      }),
    );

    const prevEntry = loadRecentGames().find((g) => g.gameId === gameId);
    if (built.tree.setup.length > 0 || prevEntry) {
      setRecentGames(
        upsertRecentGame({
          gameId,
          title:
            prevEntry?.title ||
            built.tree.info.EV ||
            built.tree.info.GN ||
            (mode === 'human'
              ? t('game.humanPlayingTitle')
              : t('game.aiPlayingTitle', {
                  rank: formatStandardRankForLocale(currentKyuRef.current, getActiveLocale()),
                })),
          moveCount: 0,
          kyu: prevEntry?.kyu ?? currentKyuRef.current,
          playerColor,
          opponentMode: mode,
          studyMode: prevEntry?.studyMode ?? studyMode,
          handicap: built.tree.handicap,
          komi: built.tree.komi,
          ruleset: built.tree.ruleset,
          resultCode: undefined,
          resultReason: undefined,
          resultZh: undefined,
          updatedAt: now,
        }),
      );
    }

    syncGame({
      sgf,
      playerColor,
      opponentMode: mode,
      currentKyu: currentKyuRef.current,
    });
    bumpTree();
    showToast(
      t('game.toastSetupCommitted', {
        side:
          setupDraft.toPlay === 'white'
            ? t('game.setupToPlayWhite')
            : t('game.setupToPlayBlack'),
      }),
    );
  }, [
    beginGameSwitch,
    bumpTree,
    currentKyuRef,
    gameId,
    lastSavedSgfRef,
    opponentModeRef,
    playerColor,
    setRecentGames,
    setScoringState,
    setSetupDraft,
    setSpotlightCoord,
    setWinrateCurve,
    settledGamesRef,
    setupDraft,
    showToast,
    studyMode,
    syncGame,
    treeRef,
  ]);

  const handleImportSgfText = useCallback(
    (sgfText: string, asStudy = true) => {
      try {
        cancelPlayEvaluation();
        beginGameSwitch();
        const loaded = GameTree19.fromSGF(sgfText);
        if (!loaded.info.EV && !loaded.info.GN && loaded.info.PB && loaded.info.PW) {
          loaded.info.GN = `${loaded.info.PB} vs ${loaded.info.PW}`;
        }
        let endNode = loaded.root;
        while (endNode.children[0]) endNode = endNode.children[0];
        loaded.goTo(endNode);

        const newId = createGameId();
        const targetView: 'play' | 'review' = asStudy ? 'review' : 'play';
        const endMoveNum = endNode.depth > 0 ? endNode.depth : null;

        pendingInitialSyncGameRef.current = newId;
        pendingRouteJumpRef.current = null;
        const derivedScoring = asStudy ? null : deriveFinishedScoringFromTree(loaded);
        setScoringState(derivedScoring);
        if (derivedScoring) settledGamesRef.current.add(newId);
        setMobileNavOpen(false);
        setMessages([]);
        setOpponentMode('ai');
        opponentModeRef.current = 'ai';

        treeRef.current = loaded;
        const sgf = loaded.toSGF();
        const now = Date.now();
        saveLocalGameSnapshot(newId, {
          sgf,
          playerColor,
          opponentMode: 'ai',
          studyMode: asStudy,
          cursorDepth: endNode.depth,
          updatedAt: now,
        });
        lastSavedSgfRef.current.set(
          newId,
          buildSnapshotSignature({
            sgf,
            playerColor,
            opponentMode: 'ai',
            cursorDepth: endNode.depth,
          }),
        );
        setRecentGames(
          upsertRecentGame({
            gameId: newId,
            title:
              loaded.info.EV ||
              loaded.info.GN ||
              (asStudy
                ? i18n.getFixedT(getActiveLocale())('game.studyTitle')
                : i18n.getFixedT(getActiveLocale())('game.aiPlayingTitle', {
                    rank: formatStandardRankForLocale(currentKyu, getActiveLocale()),
                  })),
            moveCount: Math.max(0, loaded.mainLine(loaded.root).length - 1),
            kyu: currentKyu,
            playerColor,
            opponentMode: 'ai',
            studyMode: asStudy,
            ruleset: loaded.ruleset,
            handicap: loaded.handicap,
            komi: loaded.komi,
            updatedAt: now,
          }),
        );
        setGameId(newId);
        setActiveView(targetView);
        pushAppRoute({ view: targetView, gameId: newId, moveNum: asStudy ? endMoveNum : null });
        bumpTree();

        showToast(
          i18n.getFixedT(getActiveLocale())(
            asStudy ? 'game.toastSgfImported' : 'game.toastPhotoImported',
          ),
        );
      } catch (err) {
        showToast(
          err instanceof Error
            ? err.message
            : i18n.getFixedT(getActiveLocale())('game.toastSgfParseFailed'),
        );
      }
    },
    [
      beginGameSwitch,
      bumpTree,
      currentKyu,
      lastSavedSgfRef,
      opponentModeRef,
      pendingInitialSyncGameRef,
      pendingRouteJumpRef,
      playerColor,
      setActiveView,
      setGameId,
      setMessages,
      setMobileNavOpen,
      setOpponentMode,
      setRecentGames,
      setScoringState,
      settledGamesRef,
      showToast,
      treeRef,
    ],
  );

  const handleExportCurrentSgf = useCallback(() => {
    const sgfNames = getSgfPlayerNames({
      opponentMode: opponentModeRef.current,
      playerColor,
      currentKyu,
      playerDisplayName,
    });
    const sgf = treeRef.current.toSGF(sgfNames);
    downloadSgfString(sgf, `${gameId}-${new Date().toISOString().slice(0, 10)}`);
  }, [currentKyu, gameId, opponentModeRef, playerColor, playerDisplayName, treeRef]);

  const handleExportSavedGameSgf = useCallback(
    (targetGameId: string) => {
      if (targetGameId === gameId) {
        handleExportCurrentSgf();
        return;
      }
      const snap = loadLocalGameSnapshot(targetGameId);
      if (!snap?.sgf) {
        showToast(i18n.getFixedT(getActiveLocale())('game.toastNoCachedSgf'));
        return;
      }
      downloadSgfString(snap.sgf, targetGameId);
    },
    [gameId, handleExportCurrentSgf, showToast],
  );

  const handleDeleteSavedGame = useCallback(
    (targetGameId: string) => {
      const nextGames = deleteLocalGame(targetGameId);
      setRecentGames(nextGames);
      setMistakes(deleteMistakesByGame(targetGameId));
      lastSavedSgfRef.current.delete(targetGameId);
      if (targetGameId === gameId) {
        beginGameSwitch();
        const fallback = nextGames[0];
        if (fallback) {
          const hydrated = hydrateTreeFromLocal(fallback.gameId, null, null);
          treeRef.current = hydrated.tree;
          setPlayerColor(hydrated.playerColor);
          setOpponentMode(hydrated.opponentMode);
          opponentModeRef.current = hydrated.opponentMode;
          const derivedScoring = deriveFinishedScoringFromTree(
            hydrated.tree,
            hydrated.deadStoneCoords,
          );
          setScoringState(derivedScoring);
          if (derivedScoring) settledGamesRef.current.add(fallback.gameId);
          if (hydrated.hydrated && hydrated.sgf) {
            lastSavedSgfRef.current.set(
              fallback.gameId,
              buildSnapshotSignature({
                sgf: hydrated.sgf,
                playerColor: hydrated.playerColor,
                opponentMode: hydrated.opponentMode,
                cursorDepth: hydrated.tree.current.depth,
              }),
            );
          }
          setGameId(fallback.gameId);
        } else {
          const freshId = createGameId();
          treeRef.current = new GameTree19({ ruleset: defaultRuleset });
          setOpponentMode('ai');
          opponentModeRef.current = 'ai';
          setScoringState(null);
          setGameId(freshId);
        }
        bumpTree();
      }
      showToast(i18n.getFixedT(getActiveLocale())('game.toastGameDeleted'));
    },
    [
      beginGameSwitch,
      bumpTree,
      defaultRuleset,
      gameId,
      lastSavedSgfRef,
      opponentModeRef,
      setGameId,
      setMistakes,
      setOpponentMode,
      setPlayerColor,
      setRecentGames,
      setScoringState,
      settledGamesRef,
      showToast,
      treeRef,
    ],
  );

  const handleChangeCurrentKyu = useCallback(
    (rawKyu: number) => {
      const nextKyu = clampKyu(rawKyu);
      if (nextKyu === currentKyuRef.current) return;

      const wasAiThinking = aiInFlightNodeIdRef.current !== null;
      if (wasAiThinking) {
        abortAiInFlight();
      }

      currentKyuRef.current = nextKyu;
      setProfile((prev) => ({ ...prev, currentKyu: nextKyu }));

      const prevEntry = loadRecentGames().find((g) => g.gameId === gameId);
      if (prevEntry) {
        const nextTitle =
          !prevEntry.studyMode &&
          /^(?:人机对弈|AI\s*対局|AI\s*대국|vs\s+AI)\s*[（(].+[)）]$/.test(prevEntry.title)
            ? i18n.getFixedT(getActiveLocale())('game.aiPlayingTitle', {
                rank: formatStandardRankForLocale(nextKyu, getActiveLocale()),
              })
            : prevEntry.title;
        setRecentGames(
          upsertRecentGame({
            ...prevEntry,
            kyu: nextKyu,
            title: nextTitle,
            updatedAt: Date.now(),
          }),
        );
      }

      syncGame({
        sgf: treeRef.current.toSGF(),
        playerColor,
        opponentMode: opponentModeRef.current,
        currentKyu: nextKyu,
      });
      if (wasAiThinking) {
        bumpTree();
      }
      showToast(
        i18n.getFixedT(getActiveLocale())('game.toastRankAdjusted', {
          rank: formatStandardRankForLocale(nextKyu, getActiveLocale()),
        }),
      );
    },
    [
      abortAiInFlight,
      aiInFlightNodeIdRef,
      bumpTree,
      currentKyuRef,
      gameId,
      opponentModeRef,
      playerColor,
      setProfile,
      setRecentGames,
      showToast,
      syncGame,
      treeRef,
    ],
  );

  return {
    aiPassNotice,
    dismissAiPassNotice,
    cancelPassEvaluation,
    cancelPlayEvaluation,
    handlePlayPoint,
    handlePass,
    handleUndo,
    handleStepBy,
    handleJumpMoveNumber,
    handleStartNewGame,
    handleEnterSetupMode,
    handleChangeSetupTool,
    handleChangeSetupToPlay,
    handleClearSetupStones,
    handleCancelSetupMode,
    handleCommitSetupMode,
    handleChangeCurrentKyu,
    handleImportSgfText,
    handleExportCurrentSgf,
    handleExportSavedGameSgf,
    handleDeleteSavedGame,
  };
}
