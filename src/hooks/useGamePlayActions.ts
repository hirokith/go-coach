import { useCallback, useEffect } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { ChatMessageRecord } from '../../shared/protocol';
import type { KeyMomentItem, MoveFactSheet, PlayerColor, PlayerProfileState } from '../../shared/types';
import { clampKyu, formatStandardRank } from '../../shared/types';
import type { ReviewTaskProgress } from '../components/CoachPanel';
import type { DrillSessionState } from '../components/DrillPanel';
import type { ScoringBreakdown } from '../components/BoardScoringOverlay';
import { BLACK, PASS, ptToCoord, type StoneNumColor } from '../core/board19';
import {
  type AppRouteView,
  createGameId,
  deleteLocalGame,
  loadLocalGameSnapshot,
  loadRecentGames,
  pushAppRoute,
  type RecentGameEntry,
  saveLocalGameSnapshot,
  upsertRecentGame,
} from '../core/gameRouter';
import { deleteMistakesByGame, type MistakeDrillItem } from '../core/mistakeBook';
import { GameTree19, ILLEGAL_REASON_ZH } from '../core/sgf';
import {
  type ActiveScoringState,
  deriveFinishedScoringFromTree,
  downloadSgfString,
  type FactCacheEntry,
  goToMainLineMove,
  hydrateTreeFromLocal,
} from '../core/workbenchHelpers';
import type { EngineReadyStatus, KataGoClient19 } from '../engine/client';
import { estimateDeadStones19, shouldAiResign19, type WinratePoint19 } from '../engine/mcts19';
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
  syncGame: (payload: { sgf: string; playerColor: PlayerColor; currentKyu: number }) => void;
  showToast: (msg: string) => void;
  setActiveView: Dispatch<SetStateAction<AppRouteView>>;
  setGameId: Dispatch<SetStateAction<string>>;
  setPlayerColor: Dispatch<SetStateAction<PlayerColor>>;
  setActiveFact: Dispatch<SetStateAction<MoveFactSheet | null>>;
  setKeyMoments: Dispatch<SetStateAction<KeyMomentItem[]>>;
  setWinrateCurve: Dispatch<SetStateAction<WinratePoint19[]>>;
  setHintCoord: Dispatch<SetStateAction<string | null>>;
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
    setMobileNavOpen,
    setReviewTask,
    setAnalyzingMove,
    setProfile,
    setMessages,
    setRecentGames,
    setMistakes,
  } = opts;

  const triggerAiReplyIfNeeded = useCallback(async () => {
    const engine = engineRef.current;
    const tree = treeRef.current;
    if (!engine || !engineReady || activeView !== 'play' || drillState) return;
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
      const { move, analysis } = await engine.selectBotMove(tree.recipe(targetNode), kyu);

      if (
        aiEpochRef.current !== myEpoch ||
        aiInFlightNodeIdRef.current !== targetNodeId ||
        activeViewRef.current !== 'play' ||
        scoringStateRef.current !== null ||
        treeRef.current !== tree ||
        tree.current.id !== targetNodeId ||
        tree.toPlay !== expectedAiColor ||
        tree.toPlay === playerNumColor
      ) {
        return;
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

      const child = tree.play(move);
      aiInFlightNodeIdRef.current = null;
      setAiThinking(false);
      bumpTree();

      if (child) {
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

        syncGame({ sgf: tree.toSGF(), playerColor, currentKyu: kyu });
        if (move === PASS) {
          showToast('AI 判断官子已收完，选择停一手（点下方“停一手”或“结束 → 点目结算”即可终局）');
        }
      }
    } catch (err) {
      if (aiEpochRef.current === myEpoch) {
        showToast(err instanceof Error ? err.message : 'AI 思考出错');
      }
    } finally {
      if (aiInFlightNodeIdRef.current === targetNodeId) {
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
    playerColor,
    playerNumColor,
    scoringStateRef,
    setAiThinking,
    showToast,
    syncGame,
    treeRef,
  ]);

  useEffect(() => {
    if (
      engineReady &&
      activeView === 'play' &&
      !drillState &&
      !scoringState &&
      !treeRef.current.isOver() &&
      treeRef.current.toPlay !== playerNumColor
    ) {
      void triggerAiReplyIfNeeded();
    }
  }, [
    activeView,
    boardVersion,
    drillState,
    engineReady,
    playerNumColor,
    scoringState,
    treeRef,
    triggerAiReplyIfNeeded,
  ]);

  const handlePlayPoint = useCallback(
    (p: number) => {
      if (aiThinking || aiInFlightNodeIdRef.current !== null) return;
      if (scoringStateRef.current !== null && !studyMode && !drillState) return;
      const tree = treeRef.current;

      if (!studyMode && !drillState && tree.toPlay !== playerNumColor) return;

      clearBoardOverlays();

      if (drillState) {
        handleDrillPlayPoint(p);
        return;
      }

      const check = tree.checkMove(p);
      if (!check.ok) {
        showToast(ILLEGAL_REASON_ZH[check.reason]);
        return;
      }

      const node = tree.play(p);
      if (!node) return;
      bumpTree();

      syncGame({ sgf: tree.toSGF(), playerColor, currentKyu: currentKyuRef.current });
      if (node.color === playerNumColor || studyMode) {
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
      evaluateMoveNode,
      handleDrillPlayPoint,
      playerColor,
      playerNumColor,
      scoringStateRef,
      showToast,
      studyMode,
      syncGame,
      treeRef,
    ],
  );

  const handlePass = useCallback(async () => {
    if (aiThinking || aiInFlightNodeIdRef.current !== null) return;
    if (scoringStateRef.current !== null && !studyMode && !drillState) return;
    if (!studyMode && !drillState && treeRef.current.toPlay !== playerNumColor) return;

    const tree = treeRef.current;
    const node = tree.pass();
    if (!node) return;

    clearBoardOverlays();
    bumpTree();

    if (!studyMode && tree.isOver()) {
      let dead = new Set<number>();
      const engine = engineRef.current;
      if (engine && engineReady) {
        const busyTimer = window.setTimeout(() => setAnalyzingMove(true), 180);
        try {
          const { promise } = engine.analyzePosition(
            tree.recipe(tree.current),
            48,
            currentKyuRef.current,
          );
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
      });
      return;
    }

    syncGame({ sgf: tree.toSGF(), playerColor, currentKyu: currentKyuRef.current });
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
    playerColor,
    playerNumColor,
    scoringStateRef,
    setAnalyzingMove,
    studyMode,
    syncGame,
    treeRef,
  ]);

  const handleUndo = useCallback(() => {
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
    if (!studyMode && tree.current.parent && tree.toPlay !== playerNumColor) {
      tree.undo();
    }
    setActiveFact(factsMapRef.current.get(tree.current.id)?.fact ?? null);
    bumpTree();
  }, [
    abortAiInFlight,
    bumpTree,
    clearBoardOverlays,
    factsMapRef,
    playerNumColor,
    scoringState?.mode,
    setActiveFact,
    setDrillState,
    setScoringState,
    studyMode,
    treeRef,
  ]);

  const handleStepBy = useCallback(
    (delta: number) => {
      const tree = treeRef.current;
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
      64,
      currentKyuRef.current,
    );
    const an = await promise;
    const top = an.moves[0];
    if (top && top.move !== PASS) {
      const c = ptToCoord(top.move);
      setHintCoord(c);
      showToast(`提示选点：${c}`);
    }
  }, [currentKyuRef, engineReady, engineRef, setHintCoord, showToast, treeRef]);

  const handleStartNewGame = useCallback(
    (startOpts: { kyu: number; playerColor: PlayerColor; handicap: number }) => {
      abortAiInFlight();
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
      setPlayerColor(startOpts.playerColor);
      currentKyuRef.current = startOpts.kyu;
      setProfile((prev) => ({ ...prev, currentKyu: startOpts.kyu }));
      setMessages([]);

      treeRef.current = new GameTree19({
        komi: startOpts.handicap >= 2 ? 0.5 : 7.5,
        handicap: startOpts.handicap,
      });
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
      setPlayerColor,
      setProfile,
      setReviewTask,
      setScoringState,
      setWinrateCurve,
      treeRef,
    ],
  );

  const handleImportSgfText = useCallback(
    (sgfText: string, asStudy = true) => {
      try {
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
        setMobileNavOpen(false);
        setReviewTask(null);
        setMessages([]);

        treeRef.current = loaded;
        const sgf = loaded.toSGF();
        const now = Date.now();
        saveLocalGameSnapshot(newId, { sgf, playerColor, studyMode: asStudy, updatedAt: now });
        lastSavedSgfRef.current.set(newId, sgf);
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

        showToast(
          asStudy
            ? `棋谱已导入独立复盘路由 /review/${newId}`
            : `实拍局面已生成独立对弈路由 /g/${newId}`,
        );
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
      setRecentGames,
      setReviewTask,
      setScoringState,
      settledGamesRef,
      showToast,
      treeRef,
    ],
  );

  const handleExportCurrentSgf = useCallback(() => {
    const sgf = treeRef.current.toSGF({
      blackName: playerColor === 'black' ? '学生' : `KataGo (${formatStandardRank(currentKyu)})`,
      whiteName: playerColor === 'white' ? '学生' : `KataGo (${formatStandardRank(currentKyu)})`,
    });
    downloadSgfString(sgf, `${gameId}-${new Date().toISOString().slice(0, 10)}`);
  }, [currentKyu, gameId, playerColor, treeRef]);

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
          const derivedScoring = deriveFinishedScoringFromTree(hydrated.tree);
          setScoringState(derivedScoring);
          if (derivedScoring) settledGamesRef.current.add(fallback.gameId);
          if (hydrated.hydrated && hydrated.sgf) {
            lastSavedSgfRef.current.set(fallback.gameId, hydrated.sgf);
          }
          setGameId(fallback.gameId);
        } else {
          const freshId = createGameId();
          treeRef.current = new GameTree19({ komi: 7.5 });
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
      setGameId,
      setMistakes,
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

      syncGame({ sgf: treeRef.current.toSGF(), playerColor, currentKyu: nextKyu });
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
      playerColor,
      setProfile,
      setRecentGames,
      showToast,
      syncGame,
      treeRef,
    ],
  );

  return {
    handlePlayPoint,
    handlePass,
    handleUndo,
    handleStepBy,
    handleJumpMoveNumber,
    handleHint,
    handleStartNewGame,
    handleChangeCurrentKyu,
    handleImportSgfText,
    handleExportCurrentSgf,
    handleExportSavedGameSgf,
    handleDeleteSavedGame,
  };
}
