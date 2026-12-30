import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { ChatMessageRecord } from '../../shared/protocol';
import type {
  KeyMomentItem,
  MoveFactSheet,
  OpponentMode,
  PlayerColor,
  PlayerProfileState,
} from '../../shared/types';
import { clampKyu, formatStandardRank } from '../../shared/types';
import type { ReviewTaskProgress } from '../components/CoachPanel';
import type { DrillSessionState } from '../core/drillSession';
import type { ScoringBreakdown } from '../components/BoardScoringOverlay';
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
import { GameTree19, hasPassedInLine19, ILLEGAL_REASON_ZH } from '../core/sgf';
import {
  type ActiveScoringState,
  buildSnapshotSignature,
  deriveFinishedScoringFromTree,
  downloadSgfString,
  type FactCacheEntry,
  goToMainLineMove,
  hydrateTreeFromLocal,
} from '../core/workbenchHelpers';
import type { EngineReadyStatus, KataGoClient19 } from '../engine/client';
import {
  estimateDeadStones19,
  shouldAiRequestCounting19,
  shouldAiResign19,
  type WinratePoint19,
} from '../engine/territory19';
import type { EvaluateMoveNodeFn } from './useCoachActions';

export interface FinalizeSettlementArgs {
  resultCode: string;
  resultZh: string;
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
  setupDraft: BoardSetupDraft | null;
  setSetupDraft: Dispatch<SetStateAction<BoardSetupDraft | null>>;
  currentKyu: number;
  currentKyuRef: MutableRefObject<number>;
  aiThinking: boolean;
  setAiThinking: Dispatch<SetStateAction<boolean>>;
  aiInFlightNodeIdRef: MutableRefObject<string | null>;
  aiEpochRef: MutableRefObject<number>;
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
  resetJudgmentForGameSwitch: () => void;
  drillState: DrillSessionState | null;
  setDrillState: Dispatch<SetStateAction<DrillSessionState | null>>;
  handleDrillPlayPoint: (p: number) => void;
  evaluateMoveNode: EvaluateMoveNodeFn;
  clearBoardOverlays: () => void;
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
  setHintCoord: Dispatch<SetStateAction<string | null>>;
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
    setupDraft,
    setSetupDraft,
    currentKyu,
    currentKyuRef,
    aiThinking,
    setAiThinking,
    aiInFlightNodeIdRef,
    aiEpochRef,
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
    resetJudgmentForGameSwitch,
    drillState,
    setDrillState,
    handleDrillPlayPoint,
    evaluateMoveNode,
    clearBoardOverlays,
    bumpTree,
    syncGame,
    showToast,
    setActiveView,
    setGameId,
    setPlayerColor,
    setActiveFact,
    setKeyMoments,
    setWinrateCurve,
    setHintCoord,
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
  const clearMistakeGate = useCallback(() => {
    awaitingMistakeGateNodeIdRef.current = null;
    setAwaitingMistakeGate(false);
  }, []);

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
    aiInFlightNodeIdRef.current = targetNodeId;
    setAiThinking(true);

    try {
      const kyu = currentKyuRef.current;
      const isStaleAiReply = () =>
        aiEpochRef.current !== myEpoch ||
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
        finalizeGameSettlement({
          resultCode: playerNumColor === BLACK ? 'B+R' : 'W+R',
          resultZh: `${playerNumColor === BLACK ? '黑' : '白'}中盘胜（AI 投子认输）`,
          sublineZh: '盘面差距已难以挽回，AI 主动投子认输',
          winner: playerNumColor,
          marginAbs: Math.max(20, Math.abs(analysis.blackScoreLead)),
        });
        return;
      }

      const requestCounting = shouldAiRequestCounting19({
        board: targetNode.board,
        kyu,
        analysis,
        aiHasPassed: hasPassedInLine19(targetNode, expectedAiColor),
      });
      const finalMove = requestCounting ? PASS : move;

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
          const sc = tree.scoreChinese(dead);
          finalizeGameSettlement({
            resultCode: sc.resultCode,
            resultZh: sc.resultZh,
            sublineZh: '双方连续停一手，按中国规则自动数子结算',
            winner: sc.winner,
            marginAbs: Math.abs(sc.margin),
            deadStones: dead,
            score: { ...sc, deadCount: dead.size },
          });
          return;
        }

        syncGame({ sgf: tree.toSGF(), playerColor, opponentMode: 'ai', currentKyu: kyu });
        if (finalMove === PASS) {
          setAiPassNotice({ nodeId: child.id, reason: requestCounting ? 'decided' : 'settled' });
        }
      }
    } catch (err) {
      if (aiEpochRef.current === myEpoch) {
        showToast(err instanceof Error ? err.message : 'AI 思考出错');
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

      if (aiThinking || aiInFlightNodeIdRef.current !== null) return;
      if (scoringStateRef.current !== null && !studyMode && !drillState) return;
      const tree = treeRef.current;
      const isHumanVsHuman = opponentModeRef.current === 'human';

      if (!studyMode && !isHumanVsHuman && !drillState && tree.toPlay !== playerNumColor) return;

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

      const moverColor = tree.toPlay;
      const prevCaptures = tree.board.captures[moverColor];
      const node = tree.play(p);
      if (!node) return;
      const capturedDelta = Math.max(0, tree.board.captures[moverColor] - prevCaptures);
      playStoneClack(moverColor, capturedDelta);

      // 人机对弈中等待约 50ms 快评完成再决定是否放行 AI 应手，避免 AI 先落子剧透反击点
      const shouldGateAiForMistakeCheck =
        !studyMode && !isHumanVsHuman && node.color === playerNumColor && Boolean(engineReady);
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
      if (shouldGateAiForMistakeCheck) {
        const gatedNodeId = node.id;
        void evaluateMoveNode(gatedNodeId, { fast: true }).finally(() => {
          if (awaitingMistakeGateNodeIdRef.current === gatedNodeId) {
            awaitingMistakeGateNodeIdRef.current = null;
            setAwaitingMistakeGate(false);
          }
        });
      } else if (node.color === playerNumColor || studyMode || isHumanVsHuman) {
        void evaluateMoveNode(node.id, { fast: true });
      }
    },
    [
      aiInFlightNodeIdRef,
      aiThinking,
      bumpTree,
      clearBoardOverlays,
      currentKyuRef,
      drillState,
      engineReady,
      evaluateMoveNode,
      handleDrillPlayPoint,
      opponentModeRef,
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
    if (setupDraft !== null) return;
    if (aiThinking || aiInFlightNodeIdRef.current !== null) return;
    if (scoringStateRef.current !== null && !studyMode && !drillState) return;
    const isHumanVsHuman = opponentModeRef.current === 'human';
    if (!studyMode && !isHumanVsHuman && !drillState && treeRef.current.toPlay !== playerNumColor) {
      return;
    }

    const tree = treeRef.current;
    const node = tree.pass();
    if (!node) return;

    clearMistakeGate();
    playPassTone();
    clearBoardOverlays();
    bumpTree();

    if (!studyMode && tree.isOver()) {
      let dead = new Set<number>();
      const engine = engineRef.current;
      if (engine && engineReady) {
        const busyTimer = window.setTimeout(() => setAnalyzingMove(true), 180);
        try {
          const { promise } = engine.analyzePosition(tree.recipe(tree.current), 24);
          const an = await promise;
          dead = estimateDeadStones19(tree.board, an.blackOwnership);
        } catch {
          // 降级使用纯净空盘面数子
        } finally {
          window.clearTimeout(busyTimer);
          setAnalyzingMove(false);
        }
      }
      const sc = tree.scoreChinese(dead);
      finalizeGameSettlement({
        resultCode: sc.resultCode,
        resultZh: sc.resultZh,
        sublineZh: '双方连续停一手，按中国规则自动数子结算',
        winner: sc.winner,
        marginAbs: Math.abs(sc.margin),
        deadStones: dead,
        score: { ...sc, deadCount: dead.size },
        recordRankOutcome: !isHumanVsHuman,
      });
      return;
    }

    syncGame({
      sgf: tree.toSGF(),
      playerColor,
      opponentMode: opponentModeRef.current,
      currentKyu: currentKyuRef.current,
    });
  }, [
    aiInFlightNodeIdRef,
    aiThinking,
    bumpTree,
    clearBoardOverlays,
    currentKyuRef,
    drillState,
    engineReady,
    engineRef,
    finalizeGameSettlement,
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
    clearMistakeGate();
    abortAiInFlight();
    const tree = treeRef.current;
    clearBoardOverlays();
    setDrillState(null);
    if (scoringState?.mode === 'confirming') {
      setScoringState(null);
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
      clearMistakeGate();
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
      clearMistakeGate();
      clearBoardOverlays();
      setDrillState(null);
      goToMainLineMove(tree, targetMove);
      setActiveFact(factsMapRef.current.get(tree.current.id)?.fact ?? null);
      bumpTree();
    },
    [bumpTree, clearBoardOverlays, factsMapRef, setActiveFact, setDrillState, treeRef],
  );

  const handleHint = useCallback(async () => {
    const engine = engineRef.current;
    if (!engine || !engineReady) {
      showToast('引擎仍在准备中，请稍候');
      return;
    }
    const { promise } = engine.analyzePosition(
      treeRef.current.recipe(treeRef.current.current),
      32,
    );
    const an = await promise;
    const top = an.moves[0];
    if (top && top.move !== PASS) {
      const c = ptToCoord(top.move);
      setHintCoord(c);
      showToast(`佐为轻点选点：${c}`);
    }
  }, [currentKyuRef, engineReady, engineRef, setHintCoord, showToast, treeRef]);

  const handleStartNewGame = useCallback(
    (startOpts: {
      opponentMode?: OpponentMode;
      kyu: number;
      playerColor: PlayerColor;
      handicap: number;
      enterSetup?: boolean;
    }) => {
      clearMistakeGate();
      abortAiInFlight();
      const nextMode: OpponentMode = startOpts.opponentMode === 'human' ? 'human' : 'ai';
      const newId = createGameId();
      pendingInitialSyncGameRef.current = newId;
      pendingRouteJumpRef.current = null;
      factsMapRef.current.clear();
      setActiveFact(null);
      setKeyMoments([]);
      setWinrateCurve([]);
      setScoringState(null);
      resetJudgmentForGameSwitch();
      clearBoardOverlays();
      setDrillState(null);
      setMobileNavOpen(false);
      setReviewTask(null);
      setOpponentMode(nextMode);
      opponentModeRef.current = nextMode;
      setPlayerColor(startOpts.playerColor);
      if (nextMode === 'ai') {
        currentKyuRef.current = startOpts.kyu;
        setProfile((prev) => ({ ...prev, currentKyu: startOpts.kyu }));
      }
      setMessages([]);

      const nextTree = new GameTree19({
        komi: startOpts.handicap >= 2 ? 0.5 : 7.5,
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
      abortAiInFlight,
      bumpTree,
      clearBoardOverlays,
      currentKyuRef,
      factsMapRef,
      lastSavedSgfRef,
      opponentModeRef,
      pendingInitialSyncGameRef,
      pendingRouteJumpRef,
      resetJudgmentForGameSwitch,
      setActiveFact,
      setActiveView,
      setDrillState,
      setGameId,
      setKeyMoments,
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
    clearMistakeGate();
    abortAiInFlight();
    clearBoardOverlays();
    setDrillState(null);
    setScoringState((prev) =>
      prev ? (prev.mode === 'finished' ? { ...prev, overlayVisible: false } : null) : null,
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
    const komi = treeRef.current.komi;
    const built = buildGameTreeFromSetupDraft(setupDraft, komi);
    if (!built.ok) {
      const samplePt = built.zeroLibertyPoints[0];
      const sampleCoord = samplePt !== undefined ? ptToCoord(samplePt) : '';
      if (sampleCoord && sampleCoord !== 'PASS') {
        setSpotlightCoord(sampleCoord);
      }
      showToast(
        sampleCoord && sampleCoord !== 'PASS'
          ? `盘面存在无气棋子（如 ${sampleCoord}），请先留气或擦除后再完成`
          : '盘面存在无气棋子，请先留气或擦除后再完成',
      );
      return;
    }

    abortAiInFlight();
    clearBoardOverlays();
    setDrillState(null);
    setScoringState(null);
    settledGamesRef.current.delete(gameId);
    resetJudgmentForGameSwitch();
    factsMapRef.current.clear();
    setActiveFact(null);
    setKeyMoments([]);
    setWinrateCurve([]);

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
            (mode === 'human' ? '人人对弈' : `人机对弈 (${formatStandardRank(currentKyuRef.current)})`),
          moveCount: 0,
          kyu: prevEntry?.kyu ?? currentKyuRef.current,
          playerColor,
          opponentMode: mode,
          studyMode: prevEntry?.studyMode ?? studyMode,
          handicap: built.tree.handicap,
          komi: built.tree.komi,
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
    showToast(`已设为初始局面，${setupDraft.toPlay === 'white' ? '白先' : '黑先'}从第 0 手开始试下`);
  }, [
    abortAiInFlight,
    bumpTree,
    clearBoardOverlays,
    currentKyuRef,
    factsMapRef,
    gameId,
    lastSavedSgfRef,
    opponentModeRef,
    playerColor,
    resetJudgmentForGameSwitch,
    setActiveFact,
    setDrillState,
    setKeyMoments,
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
        clearMistakeGate();
        abortAiInFlight();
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
        factsMapRef.current.clear();
        setActiveFact(null);
        setKeyMoments([]);
        setWinrateCurve([]);
        resetJudgmentForGameSwitch();
        const derivedScoring = asStudy ? null : deriveFinishedScoringFromTree(loaded);
        setScoringState(derivedScoring);
        if (derivedScoring) settledGamesRef.current.add(newId);
        clearBoardOverlays();
        setDrillState(null);
        setSetupDraft(null);
        setMobileNavOpen(false);
        setReviewTask(null);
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
              (asStudy ? '棋谱复盘研究' : `人机对弈 (${formatStandardRank(currentKyu)})`),
            moveCount: Math.max(0, loaded.mainLine(loaded.root).length - 1),
            kyu: currentKyu,
            playerColor,
            opponentMode: 'ai',
            studyMode: asStudy,
            handicap: loaded.handicap,
            komi: loaded.komi,
            updatedAt: now,
          }),
        );
        setGameId(newId);
        setActiveView(targetView);
        pushAppRoute({ view: targetView, gameId: newId, moveNum: asStudy ? endMoveNum : null });
        bumpTree();

        showToast(asStudy ? '棋谱已导入' : '实拍局面已导入');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'SGF 棋谱解析失败');
      }
    },
    [
      abortAiInFlight,
      bumpTree,
      clearBoardOverlays,
      currentKyu,
      factsMapRef,
      lastSavedSgfRef,
      opponentModeRef,
      pendingInitialSyncGameRef,
      pendingRouteJumpRef,
      playerColor,
      resetJudgmentForGameSwitch,
      setActiveFact,
      setActiveView,
      setDrillState,
      setGameId,
      setKeyMoments,
      setMessages,
      setMobileNavOpen,
      setOpponentMode,
      setRecentGames,
      setReviewTask,
      setScoringState,
      setSetupDraft,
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
    });
    const sgf = treeRef.current.toSGF(sgfNames);
    downloadSgfString(sgf, `${gameId}-${new Date().toISOString().slice(0, 10)}`);
  }, [currentKyu, gameId, opponentModeRef, playerColor, treeRef]);

  const handleExportSavedGameSgf = useCallback(
    (targetGameId: string) => {
      if (targetGameId === gameId) {
        handleExportCurrentSgf();
        return;
      }
      const snap = loadLocalGameSnapshot(targetGameId);
      if (!snap?.sgf) {
        showToast('本地暂未缓存该局 SGF，请先点进该局加载后再导出');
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
        const fallback = nextGames[0];
        if (fallback) {
          const hydrated = hydrateTreeFromLocal(fallback.gameId, null, null);
          treeRef.current = hydrated.tree;
          setPlayerColor(hydrated.playerColor);
          setOpponentMode(hydrated.opponentMode);
          opponentModeRef.current = hydrated.opponentMode;
          const derivedScoring = deriveFinishedScoringFromTree(hydrated.tree);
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
          treeRef.current = new GameTree19({ komi: 7.5 });
          setOpponentMode('ai');
          opponentModeRef.current = 'ai';
          setScoringState(null);
          setGameId(freshId);
        }
        bumpTree();
      }
      showToast('已删除该局棋谱记录');
    },
    [
      bumpTree,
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
          !prevEntry.studyMode && /^人机对弈\s*[（(].+[)）]$/.test(prevEntry.title)
            ? `人机对弈 (${formatStandardRank(nextKyu)})`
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
      showToast(`AI 陪练已调为 ${formatStandardRank(nextKyu)}`);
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
    handlePlayPoint,
    handlePass,
    handleUndo,
    handleStepBy,
    handleJumpMoveNumber,
    handleHint,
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
