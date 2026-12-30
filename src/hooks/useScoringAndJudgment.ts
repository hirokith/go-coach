import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { ScoringBreakdown } from '../components/BoardScoringOverlay';
import { BLACK, type StoneNumColor, WHITE } from '../core/board19';
import { playSettlementChime } from '../core/gameSound';
import {
  type AppRouteView,
  type RecentGameEntry,
  saveLocalGameSnapshot,
  upsertRecentGame,
} from '../core/gameRouter';
import { applyGameOutcomeToProfile } from '../core/rankLadder';
import type { GameNode19, GameTree19 } from '../core/sgf';
import type { ActiveScoringState, FactCacheEntry } from '../core/workbenchHelpers';
import { type EngineReadyStatus, isEngineCancelledError, type KataGoClient19 } from '../engine/client';
import {
  buildTerritoryJudgment19,
  estimateDeadStones19,
  type TerritoryJudgment19,
} from '../engine/territory19';
import type { OpponentMode, PlayerColor, PlayerProfileState } from '../../shared/types';

export interface UseScoringAndJudgmentOptions {
  initialScoringState: ActiveScoringState | null;
  treeRef: MutableRefObject<GameTree19>;
  engineRef: MutableRefObject<KataGoClient19 | null>;
  engineReady: EngineReadyStatus | null;
  gameId: string;
  playerColor: PlayerColor;
  playerNumColor: StoneNumColor;
  opponentModeRef: MutableRefObject<OpponentMode>;
  isWorkbenchView: boolean;
  boardVersion: number;
  currentKyuRef: MutableRefObject<number>;
  activeViewRef: MutableRefObject<AppRouteView>;
  factsMapRef: MutableRefObject<Map<string, FactCacheEntry>>;
  settledGamesRef: MutableRefObject<Set<string>>;
  abortAiInFlight: () => void;
  bumpTree: () => void;
  getCurrentGameTitle: (isReview: boolean, kyu: number) => string;
  syncGame: (payload: {
    sgf: string;
    playerColor: PlayerColor;
    opponentMode?: OpponentMode;
    currentKyu: number;
  }) => void;
  recordOutcome: (
    outcome: 'win' | 'loss' | 'draw',
    marginAbs: number,
    mistakeTags: string[],
  ) => void;
  setProfile: Dispatch<SetStateAction<PlayerProfileState>>;
  profile?: PlayerProfileState;
  triggerLevelBanner?: (step: 'up' | 'down') => void;
  setRecentGames: Dispatch<SetStateAction<RecentGameEntry[]>>;
  gameEpochRef?: MutableRefObject<number>;
  beginAnalyzing?: (delayMs?: number) => () => void;
  setAnalyzingMove: Dispatch<SetStateAction<boolean>>;
  onClearBoardOverlays: () => void;
  onSnapshotSaved: (gameId: string, sgf: string) => void;
}

export function useScoringAndJudgment(opts: UseScoringAndJudgmentOptions) {
  const {
    initialScoringState,
    treeRef,
    engineRef,
    engineReady,
    gameId,
    playerColor,
    playerNumColor,
    opponentModeRef,
    isWorkbenchView,
    boardVersion,
    currentKyuRef,
    activeViewRef,
    factsMapRef,
    settledGamesRef,
    abortAiInFlight,
    bumpTree,
    getCurrentGameTitle,
    syncGame,
    recordOutcome,
    setProfile,
    profile,
    triggerLevelBanner,
    setRecentGames,
    gameEpochRef,
    beginAnalyzing,
    setAnalyzingMove,
    onClearBoardOverlays,
    onSnapshotSaved,
  } = opts;

  const [scoringState, setScoringState] = useState<ActiveScoringState | null>(initialScoringState);
  const scoringStateRef = useRef<ActiveScoringState | null>(scoringState);
  scoringStateRef.current = scoringState;

  const [judgmentOpen, setJudgmentOpen] = useState(false);
  const [judgmentData, setJudgmentData] = useState<TerritoryJudgment19 | null>(null);
  const [judgmentLoading, setJudgmentLoading] = useState(false);
  const judgmentCacheRef = useRef<Map<string, TerritoryJudgment19>>(new Map());
  const judgmentReqEpochRef = useRef(0);
  const activeJudgmentReqIdRef = useRef<string | null>(null);

  const resetJudgmentForGameSwitch = useCallback(() => {
    judgmentReqEpochRef.current += 1;
    if (activeJudgmentReqIdRef.current) {
      engineRef.current?.cancel(activeJudgmentReqIdRef.current);
      activeJudgmentReqIdRef.current = null;
    }
    setJudgmentOpen(false);
    setJudgmentData(null);
    setJudgmentLoading(false);
  }, [engineRef]);

  const refreshTerritoryJudgment = useCallback(
    async (node: GameNode19) => {
      const tree = treeRef.current;
      const cacheKey = `${gameId}:${node.id}`;
      const cached = judgmentCacheRef.current.get(cacheKey);
      if (cached && (cached.fromEngine || !engineReady)) {
        setJudgmentData(cached);
        setJudgmentLoading(false);
        return;
      }

      const myEpoch = ++judgmentReqEpochRef.current;
      const myGameEpoch = gameEpochRef?.current ?? 0;
      const engine = engineRef.current;
      if (activeJudgmentReqIdRef.current && engine) {
        engine.cancel(activeJudgmentReqIdRef.current);
        activeJudgmentReqIdRef.current = null;
      }

      if (!engine || !engineReady) {
        const fallback = buildTerritoryJudgment19({
          board: node.board,
          moveNum: node.depth,
          komi: tree.komi,
          handicapBonus: tree.handicapBonus,
        });
        setJudgmentData(fallback);
        setJudgmentLoading(false);
        return;
      }

      setJudgmentLoading(true);
      setJudgmentData(
        (prev) =>
          prev ??
          buildTerritoryJudgment19({
            board: node.board,
            moveNum: node.depth,
            komi: tree.komi,
            handicapBonus: tree.handicapBonus,
          }),
      );

      try {
        const { id, promise } = engine.analyzePosition(tree.recipe(node), 16);
        activeJudgmentReqIdRef.current = id;
        const an = await promise;
        if (activeJudgmentReqIdRef.current === id) activeJudgmentReqIdRef.current = null;
        if (judgmentReqEpochRef.current !== myEpoch) return;
        if (gameEpochRef && gameEpochRef.current !== myGameEpoch) return;
        const next = buildTerritoryJudgment19({
          board: node.board,
          moveNum: node.depth,
          komi: tree.komi,
          handicapBonus: tree.handicapBonus,
          blackOwnership: an.blackOwnership,
          blackWinrate: an.blackWinrate,
        });
        judgmentCacheRef.current.set(cacheKey, next);
        setJudgmentData(next);
      } catch (err) {
        if (isEngineCancelledError(err)) return;
        // 引擎繁忙时保留几何围空降级结果
      } finally {
        if (judgmentReqEpochRef.current === myEpoch) {
          setJudgmentLoading(false);
        }
      }
    },
    [currentKyuRef, engineReady, engineRef, gameEpochRef, gameId, treeRef],
  );

  const handleToggleTerritoryJudgment = useCallback(() => {
    if (judgmentOpen) {
      judgmentReqEpochRef.current += 1;
      setJudgmentOpen(false);
      setJudgmentLoading(false);
      return;
    }
    onClearBoardOverlays();
    setScoringState((prev) =>
      prev ? (prev.mode === 'finished' ? { ...prev, overlayVisible: false } : null) : null,
    );
    setJudgmentOpen(true);
    void refreshTerritoryJudgment(treeRef.current.current);
  }, [judgmentOpen, onClearBoardOverlays, refreshTerritoryJudgment, treeRef]);

  useEffect(() => {
    if (!judgmentOpen || !isWorkbenchView) return;
    void refreshTerritoryJudgment(treeRef.current.current);
  }, [boardVersion, engineReady, isWorkbenchView, judgmentOpen, refreshTerritoryJudgment, treeRef]);

  const finalizeGameSettlement = useCallback(
    (args: {
      resultCode: string;
      resultZh: string;
      sublineZh?: string;
      winner: StoneNumColor | 0;
      marginAbs: number;
      deadStones?: Set<number>;
      score?: (ScoringBreakdown & { owner: Int8Array }) | null;
      recordRankOutcome?: boolean;
    }) => {
      const tree = treeRef.current;
      const kyu = currentKyuRef.current;
      tree.info.RE = args.resultCode;

      setJudgmentOpen(false);
      onClearBoardOverlays();

      setScoringState({
        mode: 'finished',
        overlayVisible: true,
        headlineZh: args.resultZh,
        ...(args.sublineZh ? { sublineZh: args.sublineZh } : {}),
        winner: args.winner,
        deadStones: args.deadStones ?? new Set<number>(),
        score: args.score ?? null,
      });

      const sgf = tree.toSGF();
      const now = Date.now();
      const mode = opponentModeRef.current;
      saveLocalGameSnapshot(gameId, {
        sgf,
        playerColor,
        opponentMode: mode,
        studyMode: activeViewRef.current === 'review',
        cursorDepth: tree.current.depth,
        updatedAt: now,
      });
      onSnapshotSaved(gameId, sgf);
      syncGame({
        sgf,
        playerColor,
        opponentMode: mode,
        currentKyu: kyu,
      });

      const shouldRecordRank = mode !== 'human' && args.recordRankOutcome !== false;
      playSettlementChime(
        mode === 'human' || args.winner === 0
          ? 'neutral'
          : args.winner === playerNumColor
            ? 'win'
            : 'loss',
      );
      if (shouldRecordRank && !settledGamesRef.current.has(gameId)) {
        settledGamesRef.current.add(gameId);
        const outcome =
          args.winner === 0 ? 'draw' : args.winner === playerNumColor ? 'win' : 'loss';
        const mistakeTags = [...factsMapRef.current.values()].flatMap(
          (v) => v.fact.tacticalTags,
        );
        recordOutcome(outcome, args.marginAbs, mistakeTags);
        if (profile) {
          const res = applyGameOutcomeToProfile(profile, outcome, {
            marginAbs: args.marginAbs,
            mistakeTags,
          });
          setProfile(res.next);
          if (res.step === 'up' || res.step === 'down') {
            triggerLevelBanner?.(res.step);
          }
        } else {
          setProfile((prev) =>
            applyGameOutcomeToProfile(prev, outcome, {
              marginAbs: args.marginAbs,
              mistakeTags,
            }).next,
          );
        }
      }

      setRecentGames(
        upsertRecentGame({
          gameId,
          title: getCurrentGameTitle(false, kyu),
          moveCount: Math.max(0, tree.mainLine(tree.root).length - 1),
          kyu,
          playerColor,
          opponentMode: mode,
          studyMode: false,
          handicap: tree.handicap,
          komi: tree.komi,
          resultZh: args.resultZh,
          updatedAt: now,
        }),
      );
      bumpTree();
    },
    [
      activeViewRef,
      bumpTree,
      currentKyuRef,
      factsMapRef,
      gameId,
      getCurrentGameTitle,
      onClearBoardOverlays,
      onSnapshotSaved,
      opponentModeRef,
      playerColor,
      playerNumColor,
      profile,
      recordOutcome,
      setProfile,
      setRecentGames,
      settledGamesRef,
      syncGame,
      treeRef,
      triggerLevelBanner,
    ],
  );

  const handleOpenManualCounting = useCallback(async () => {
    setJudgmentOpen(false);
    abortAiInFlight();
    const tree = treeRef.current;
    onClearBoardOverlays();

    let dead = new Set<number>();
    const engine = engineRef.current;
    const myGameEpoch = gameEpochRef?.current ?? 0;
    if (engine && engineReady) {
      let busyTimer: number | null = null;
      const stopAnalyzing = beginAnalyzing
        ? beginAnalyzing(160)
        : (() => {
            busyTimer = window.setTimeout(() => setAnalyzingMove(true), 160);
            return () => {
              if (busyTimer !== null) window.clearTimeout(busyTimer);
              setAnalyzingMove(false);
            };
          })();
      try {
        const { promise } = engine.analyzePosition(tree.recipe(tree.current), 24);
        const an = await promise;
        if ((gameEpochRef && gameEpochRef.current !== myGameEpoch) || treeRef.current !== tree) {
          return;
        }
        dead = estimateDeadStones19(tree.board, an.blackOwnership);
      } catch (err) {
        if (isEngineCancelledError(err)) return;
        // 引擎繁忙时允许直接手动点击死子
      } finally {
        stopAnalyzing();
      }
    }
    if ((gameEpochRef && gameEpochRef.current !== myGameEpoch) || treeRef.current !== tree) {
      return;
    }

    const sc = tree.scoreChinese(dead);
    setScoringState({
      mode: 'confirming',
      overlayVisible: true,
      headlineZh: sc.resultZh,
      sublineZh: '轻点棋盘上的棋块可手动切换死子/活棋，核对无误后点击“确认终局结算”',
      winner: sc.winner,
      deadStones: dead,
      score: { ...sc, deadCount: dead.size },
    });
  }, [abortAiInFlight, beginAnalyzing, currentKyuRef, engineReady, engineRef, gameEpochRef, onClearBoardOverlays, setAnalyzingMove, treeRef]);

  const handleToggleDeadStoneChain = useCallback(
    (p: number) => {
      setScoringState((prev) => {
        if (!prev || prev.mode !== 'confirming') return prev;
        const tree = treeRef.current;
        const chain = tree.board.chainStones(p);
        if (chain.length === 0) return prev;
        const nextDead = new Set(prev.deadStones);
        if (nextDead.has(p)) {
          for (const sp of chain) nextDead.delete(sp);
        } else {
          for (const sp of chain) nextDead.add(sp);
        }
        const sc = tree.scoreChinese(nextDead);
        return {
          ...prev,
          headlineZh: sc.resultZh,
          winner: sc.winner,
          deadStones: nextDead,
          score: { ...sc, deadCount: nextDead.size },
        };
      });
    },
    [treeRef],
  );

  const handleConfirmManualScore = useCallback(() => {
    const cur = scoringStateRef.current;
    const dead = cur?.deadStones ?? new Set<number>();
    const sc = treeRef.current.scoreChinese(dead);
    finalizeGameSettlement({
      resultCode: sc.resultCode,
      resultZh: sc.resultZh,
      sublineZh: '已按盘面死子确认完成中国规则数子结算',
      winner: sc.winner,
      marginAbs: Math.abs(sc.margin),
      deadStones: dead,
      score: { ...sc, deadCount: dead.size },
    });
  }, [finalizeGameSettlement, treeRef]);

  const handleManualResign = useCallback(() => {
    abortAiInFlight();
    if (opponentModeRef.current === 'human') {
      const loser: StoneNumColor = treeRef.current.toPlay;
      const winner: StoneNumColor = loser === BLACK ? WHITE : BLACK;
      const resultCode = winner === BLACK ? 'B+R' : 'W+R';
      const resultZh = `${winner === BLACK ? '黑' : '白'}中盘胜（${loser === BLACK ? '黑' : '白'}方投子认输）`;
      finalizeGameSettlement({
        resultCode,
        resultZh,
        sublineZh: '本局已投子认输，可点击“整盘复盘”查看关键胜负处',
        winner,
        marginAbs: 15,
        recordRankOutcome: false,
      });
      return;
    }
    const aiColor: StoneNumColor = playerNumColor === BLACK ? WHITE : BLACK;
    const resultCode = aiColor === BLACK ? 'B+R' : 'W+R';
    const resultZh = `${aiColor === BLACK ? '黑' : '白'}中盘胜（投子认输）`;
    finalizeGameSettlement({
      resultCode,
      resultZh,
      sublineZh: '本局已投子认输，可点击“整盘复盘”查看关键胜负处',
      winner: aiColor,
      marginAbs: 15,
    });
  }, [abortAiInFlight, finalizeGameSettlement, opponentModeRef, playerNumColor, treeRef]);

  return {
    scoringState,
    setScoringState,
    scoringStateRef,
    judgmentOpen,
    setJudgmentOpen,
    judgmentData,
    setJudgmentData,
    judgmentLoading,
    refreshTerritoryJudgment,
    handleToggleTerritoryJudgment,
    finalizeGameSettlement,
    handleOpenManualCounting,
    handleToggleDeadStoneChain,
    handleConfirmManualScore,
    handleManualResign,
    resetJudgmentForGameSwitch,
  };
}
