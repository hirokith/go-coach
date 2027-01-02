import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { formatRulesetNameForLocale } from '../../shared/i18n';
import {
  applyPracticeSettlement,
  type SettlementGrowthFeedback,
} from '../../shared/practiceGrowth';
import { isTerritoryRuleset } from '../../shared/rules';
import { getActiveLocale, i18n } from '../i18n';
import type { ScoringBreakdown } from '../core/scoringTypes';
import { BLACK, ptToCoord, type StoneNumColor, WHITE } from '../core/board19';
import { playPassTone, playSettlementChime } from '../core/gameSound';
import {
  type AppRouteView,
  type RecentGameEntry,
  saveLocalGameSnapshot,
  upsertRecentGame,
} from '../core/gameRouter';
import { applyGameOutcomeToProfile } from '../core/rankLadder';
import type { GameNode19, GameTree19 } from '../core/sgf';
import type { ActiveScoringState, FactCacheEntry, PendingDoublePassRisk } from '../core/workbenchHelpers';
import { type EngineReadyStatus, isEngineCancelledError, type KataGoClient19 } from '../engine/client';
import {
  buildTerritoryJudgment19,
  type CountingReadiness19,
  estimateDeadStones19,
  type TerritoryJudgment19,
} from '../engine/territory19';

export interface OpenDoublePassRiskConfirmArgs {
  nodeId: string;
  initiator: 'human' | 'ai';
  recordRankOutcome: boolean;
  deadStones: Set<number>;
  readiness: CountingReadiness19;
}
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
  guidanceDisabledRef?: MutableRefObject<boolean>;
  setAnalyzingMove: Dispatch<SetStateAction<boolean>>;
  onClearBoardOverlays: () => void;
  onSnapshotSaved: (gameId: string, sgf: string) => void;
  onCancelPendingPass?: () => void;
  judgmentOpen?: boolean;
  onJudgmentOpenChange?: (open: boolean) => void;
  onScoringOverlayOpenChange?: (open: boolean) => void;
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
    guidanceDisabledRef,
    setAnalyzingMove,
    onClearBoardOverlays,
    onSnapshotSaved,
    onCancelPendingPass,
    judgmentOpen: controlledJudgmentOpen,
    onJudgmentOpenChange,
    onScoringOverlayOpenChange,
  } = opts;

  const [scoringState, setScoringState] = useState<ActiveScoringState | null>(initialScoringState);
  const scoringStateRef = useRef<ActiveScoringState | null>(scoringState);
  scoringStateRef.current = scoringState;

  const [internalJudgmentOpen, setInternalJudgmentOpen] = useState(false);
  const judgmentOpen = onJudgmentOpenChange ? Boolean(controlledJudgmentOpen) : internalJudgmentOpen;
  const setJudgmentOpen = useCallback(
    (open: boolean) => {
      if (onJudgmentOpenChange) {
        onJudgmentOpenChange(open);
      } else {
        setInternalJudgmentOpen(open);
      }
    },
    [onJudgmentOpenChange],
  );
  const [judgmentData, setJudgmentData] = useState<TerritoryJudgment19 | null>(null);
  const [judgmentLoading, setJudgmentLoading] = useState(false);
  const judgmentCacheRef = useRef<Map<string, TerritoryJudgment19>>(new Map());
  const judgmentReqEpochRef = useRef(0);
  const activeJudgmentReqIdRef = useRef<string | null>(null);
  const manualCountingEpochRef = useRef(0);
  const manualCountingReqIdRef = useRef<string | null>(null);

  const cancelManualCountingRequest = useCallback(() => {
    manualCountingEpochRef.current += 1;
    const reqId = manualCountingReqIdRef.current;
    manualCountingReqIdRef.current = null;
    if (reqId) {
      engineRef.current?.cancel(reqId);
    }
  }, [engineRef]);

  useEffect(() => {
    if (!isWorkbenchView) {
      cancelManualCountingRequest();
    }
  }, [cancelManualCountingRequest, isWorkbenchView]);

  useEffect(() => () => cancelManualCountingRequest(), [cancelManualCountingRequest]);

  const cancelJudgmentRequest = useCallback(() => {
    if (activeJudgmentReqIdRef.current) {
      judgmentReqEpochRef.current += 1;
      engineRef.current?.cancel(activeJudgmentReqIdRef.current);
      activeJudgmentReqIdRef.current = null;
    }
    setJudgmentLoading((prev) => (prev ? false : prev));
  }, [engineRef]);

  const clearScoringForGameSwitch = useCallback(() => {
    cancelManualCountingRequest();
    scoringStateRef.current = null;
    setScoringState(null);
  }, [cancelManualCountingRequest]);

  const dismissConfirmingScoring = useCallback(() => {
    const cur = scoringStateRef.current;
    if (!cur || cur.mode !== 'confirming') return;
    scoringStateRef.current = null;
    setScoringState(null);
    const pending = cur.doublePassRisk;
    if (pending?.initiator === 'ai') {
      const tree = treeRef.current;
      const node = tree.current;
      if (
        node.id === pending.nodeId &&
        node.isPass &&
        node.color === playerNumColor &&
        node.parent
      ) {
        const parent = node.parent;
        tree.undo();
        if (node.children.length === 0) {
          parent.children = parent.children.filter((ch) => ch !== node);
          if (parent.lastChild === node) {
            parent.lastChild = parent.children[parent.children.length - 1] ?? null;
          }
        }
        syncGame({
          sgf: tree.toSGF(),
          playerColor,
          opponentMode: opponentModeRef.current,
          currentKyu: currentKyuRef.current,
        });
        bumpTree();
      }
    }
  }, [bumpTree, currentKyuRef, opponentModeRef, playerColor, playerNumColor, syncGame, treeRef]);

  const openDoublePassRiskConfirm = useCallback(
    (args: OpenDoublePassRiskConfirmArgs) => {
      if (
        Boolean(treeRef.current.info.RE?.trim()) ||
        treeRef.current.isOver() ||
        scoringStateRef.current?.mode === 'finished'
      ) {
        return;
      }
      cancelManualCountingRequest();
      cancelJudgmentRequest();
      if (!onScoringOverlayOpenChange) {
        setInternalJudgmentOpen(false);
      }
      onClearBoardOverlays();
      const tree = treeRef.current;
      const locale = getActiveLocale();
      const t = i18n.getFixedT(locale);
      const dead = new Set(args.deadStones);
      const sc = tree.scoreByRuleset(dead, tree.current, locale);
      const risk: PendingDoublePassRisk = {
        nodeId: args.nodeId,
        initiator: args.initiator,
        recordRankOutcome: args.recordRankOutcome,
        unassignedPoints: args.readiness.unassignedPoints,
        largestUnassignedRegion: args.readiness.largestUnassignedRegion,
        claimedUnassignedPoints: args.readiness.claimedUnassignedPoints,
        unsettledChainCount: args.readiness.unsettledChainCount,
        hasMajorUnclosedArea: args.readiness.hasMajorUnclosedArea,
        hasLiveTacticalAtari: args.readiness.hasLiveTacticalAtari,
      };
      const nextState: ActiveScoringState = {
        mode: 'confirming',
        overlayVisible: true,
        headlineZh: sc.resultZh,
        sublineZh: `${t('scoring.deadToggleHint')}${sc.captureHistoryIncomplete ? t('scoring.captureIncompleteNote') : ''}`,
        winner: sc.winner,
        deadStones: dead,
        score: { ...sc, deadCount: dead.size },
        doublePassRisk: risk,
      };
      scoringStateRef.current = nextState;
      setScoringState(nextState);
      onScoringOverlayOpenChange?.(true);
    },
    [
      cancelJudgmentRequest,
      cancelManualCountingRequest,
      onClearBoardOverlays,
      onScoringOverlayOpenChange,
      treeRef,
    ],
  );

  const resetJudgmentForGameSwitch = useCallback(() => {
    cancelManualCountingRequest();
    judgmentReqEpochRef.current += 1;
    cancelJudgmentRequest();
    setJudgmentOpen(false);
    setJudgmentData(null);
    setJudgmentLoading(false);
  }, [cancelJudgmentRequest, cancelManualCountingRequest, setJudgmentOpen]);

  const refreshTerritoryJudgment = useCallback(
    async (node: GameNode19) => {
      if (guidanceDisabledRef?.current) return;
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
          ruleset: tree.ruleset,
          locale: getActiveLocale(),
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
            ruleset: tree.ruleset,
            locale: getActiveLocale(),
            handicapBonus: tree.handicapBonus,
          }),
      );

      try {
        const { id, promise } = engine.analyzePosition(tree.recipe(node), 16);
        activeJudgmentReqIdRef.current = id;
        const an = await promise;
        if (activeJudgmentReqIdRef.current === id) activeJudgmentReqIdRef.current = null;
        if (guidanceDisabledRef?.current) return;
        if (judgmentReqEpochRef.current !== myEpoch) return;
        if (gameEpochRef && gameEpochRef.current !== myGameEpoch) return;
        const next = buildTerritoryJudgment19({
          board: node.board,
          moveNum: node.depth,
          komi: tree.komi,
          ruleset: tree.ruleset,
          locale: getActiveLocale(),
          handicapBonus: tree.handicapBonus,
          blackOwnership: an.blackOwnership,
          blackWinrate: an.blackWinrate,
          blackScoreLead: an.blackScoreLead,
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
    [currentKyuRef, engineReady, engineRef, gameEpochRef, gameId, guidanceDisabledRef, treeRef],
  );

  const handleToggleTerritoryJudgment = useCallback(() => {
    if (judgmentOpen) {
      cancelJudgmentRequest();
      setJudgmentOpen(false);
      return;
    }
    if (guidanceDisabledRef?.current) return;
    if (onJudgmentOpenChange) {
      onJudgmentOpenChange(true);
    } else {
      onClearBoardOverlays();
      setScoringState((prev) =>
        prev ? (prev.mode === 'finished' ? { ...prev, overlayVisible: false } : null) : null,
      );
      setInternalJudgmentOpen(true);
    }
    void refreshTerritoryJudgment(treeRef.current.current);
  }, [
    cancelJudgmentRequest,
    guidanceDisabledRef,
    judgmentOpen,
    onClearBoardOverlays,
    onJudgmentOpenChange,
    refreshTerritoryJudgment,
    setJudgmentOpen,
    treeRef,
  ]);

  useEffect(() => {
    if (!judgmentOpen || !isWorkbenchView) return;
    void refreshTerritoryJudgment(treeRef.current.current);
  }, [boardVersion, engineReady, isWorkbenchView, judgmentOpen, refreshTerritoryJudgment, treeRef]);

  const finalizeGameSettlement = useCallback(
    (args: {
      resultCode: string;
      resultZh: string;
      resultReason?: 'count' | 'ai_resign' | 'player_resign' | 'manual_resign';
      sublineZh?: string;
      winner: StoneNumColor | 0;
      marginAbs: number;
      deadStones?: Set<number>;
      score?: (ScoringBreakdown & { owner: Int8Array }) | null;
      recordRankOutcome?: boolean;
    }) => {
      cancelManualCountingRequest();
      onCancelPendingPass?.();
      const tree = treeRef.current;
      const kyu = currentKyuRef.current;
      tree.info.RE = args.resultCode;

      if (onScoringOverlayOpenChange) {
        onScoringOverlayOpenChange(true);
      } else {
        setInternalJudgmentOpen(false);
        onClearBoardOverlays();
      }

      const isResignCode = /^[BW]\+R(?:esign)?$/i.test(args.resultCode.trim());
      const deadStoneCoords =
        args.deadStones !== undefined
          ? [...args.deadStones]
              .map((p) => ptToCoord(p))
              .filter((c) => c && c !== 'PASS')
          : undefined;

      const sgf = tree.toSGF();
      const now = Date.now();
      const mode = opponentModeRef.current;
      const moveCount = Math.max(0, tree.mainLine(tree.root).length - 1);

      const shouldRecordRank = mode !== 'human' && args.recordRankOutcome !== false;
      let growthFeedback: SettlementGrowthFeedback | null = null;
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
          const settled = applyPracticeSettlement(profile, res.next, {
            gameId,
            settledAt: now,
            opponentKyu: kyu,
            outcome,
            moveCount,
            rankStep: res.step,
          });
          growthFeedback = settled.feedback;
          setProfile(settled.nextProfile);
          if (res.step === 'up' || res.step === 'down') {
            triggerLevelBanner?.(res.step);
          }
        } else {
          setProfile((prev) => {
            const res = applyGameOutcomeToProfile(prev, outcome, {
              marginAbs: args.marginAbs,
              mistakeTags,
            });
            return applyPracticeSettlement(prev, res.next, {
              gameId,
              settledAt: now,
              opponentKyu: kyu,
              outcome,
              moveCount,
              rankStep: res.step,
            }).nextProfile;
          });
        }
      }

      const nextFinishedState: ActiveScoringState = {
        mode: 'finished',
        overlayVisible: true,
        headlineZh: args.resultZh,
        ...(args.sublineZh ? { sublineZh: args.sublineZh } : {}),
        winner: args.winner,
        resultCode: args.resultCode,
        resultMarginAbs: isResignCode ? null : args.marginAbs,
        deadStones: args.deadStones ?? new Set<number>(),
        score: args.score ?? null,
        ...(growthFeedback ? { growthFeedback } : {}),
      };
      scoringStateRef.current = nextFinishedState;
      setScoringState(nextFinishedState);

      saveLocalGameSnapshot(gameId, {
        sgf,
        playerColor,
        opponentMode: mode,
        studyMode: activeViewRef.current === 'review',
        cursorDepth: tree.current.depth,
        ...(deadStoneCoords !== undefined ? { deadStoneCoords } : {}),
        updatedAt: now,
      });
      onSnapshotSaved(gameId, sgf);
      syncGame({
        sgf,
        playerColor,
        opponentMode: mode,
        currentKyu: kyu,
      });

      playSettlementChime(
        mode === 'human' || args.winner === 0
          ? 'neutral'
          : args.winner === playerNumColor
            ? 'win'
            : 'loss',
      );

      setRecentGames(
        upsertRecentGame({
          gameId,
          title: getCurrentGameTitle(false, kyu),
          moveCount,
          kyu,
          playerColor,
          opponentMode: mode,
          studyMode: false,
          ruleset: tree.ruleset,
          handicap: tree.handicap,
          komi: tree.komi,
          resultCode: args.resultCode,
          resultReason: args.resultReason,
          resultZh: args.resultZh,
          updatedAt: now,
        }),
      );
      bumpTree();
    },
    [
      activeViewRef,
      bumpTree,
      cancelManualCountingRequest,
      currentKyuRef,
      factsMapRef,
      gameId,
      getCurrentGameTitle,
      onCancelPendingPass,
      onClearBoardOverlays,
      onScoringOverlayOpenChange,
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
    const tree = treeRef.current;
    if (
      activeViewRef.current !== 'play' ||
      tree.isOver() ||
      Boolean(tree.info.RE?.trim()) ||
      scoringStateRef.current?.mode === 'finished'
    ) {
      return;
    }
    onCancelPendingPass?.();
    cancelManualCountingRequest();
    cancelJudgmentRequest();
    if (!onScoringOverlayOpenChange) {
      setInternalJudgmentOpen(false);
    }
    abortAiInFlight();
    onClearBoardOverlays();

    const targetNode = tree.current;
    const targetNodeId = targetNode.id;
    const myManualEpoch = ++manualCountingEpochRef.current;
    const myGameEpoch = gameEpochRef?.current ?? 0;
    const isManualCountingStale = () =>
      manualCountingEpochRef.current !== myManualEpoch ||
      (gameEpochRef !== undefined && gameEpochRef.current !== myGameEpoch) ||
      activeViewRef.current !== 'play' ||
      treeRef.current !== tree ||
      tree.current.id !== targetNodeId ||
      tree.isOver() ||
      Boolean(tree.info.RE?.trim()) ||
      scoringStateRef.current !== null;

    let dead = new Set<number>();
    const engine = engineRef.current;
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
        const { id, promise } = engine.analyzePosition(tree.recipe(targetNode), 24);
        manualCountingReqIdRef.current = id;
        const an = await promise;
        if (manualCountingReqIdRef.current === id) {
          manualCountingReqIdRef.current = null;
        }
        if (isManualCountingStale()) {
          return;
        }
        dead = estimateDeadStones19(targetNode.board, an.blackOwnership);
      } catch (err) {
        if (isEngineCancelledError(err)) return;
        // 引擎繁忙时允许直接手动点击死子
      } finally {
        if (manualCountingEpochRef.current === myManualEpoch) {
          manualCountingReqIdRef.current = null;
        }
        stopAnalyzing();
      }
    }
    if (isManualCountingStale()) {
      return;
    }

    const locale = getActiveLocale();
    const sc = tree.scoreByRuleset(dead, targetNode, locale);
    const t = i18n.getFixedT(locale);
    const nextConfirmState: ActiveScoringState = {
      mode: 'confirming',
      overlayVisible: true,
      headlineZh: sc.resultZh,
      sublineZh: `${t('scoring.deadToggleHint')}${sc.captureHistoryIncomplete ? t('scoring.captureIncompleteNote') : ''}`,
      winner: sc.winner,
      deadStones: dead,
      score: { ...sc, deadCount: dead.size },
    };
    scoringStateRef.current = nextConfirmState;
    setScoringState(nextConfirmState);
    onScoringOverlayOpenChange?.(true);
  }, [
    abortAiInFlight,
    activeViewRef,
    beginAnalyzing,
    cancelJudgmentRequest,
    cancelManualCountingRequest,
    engineReady,
    engineRef,
    gameEpochRef,
    onCancelPendingPass,
    onClearBoardOverlays,
    onScoringOverlayOpenChange,
    setAnalyzingMove,
    treeRef,
  ]);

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
        const sc = tree.scoreByRuleset(nextDead, tree.current, getActiveLocale());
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
    if (!cur || cur.mode !== 'confirming') return;
    // 同步置空 ref，防止同帧双击“仍然结算/确认结算”导致重复写入或重复结算
    scoringStateRef.current = null;
    const dead = cur.deadStones ?? new Set<number>();
    const locale = getActiveLocale();
    const t = i18n.getFixedT(locale);
    const tree = treeRef.current;
    if (Boolean(tree.info.RE?.trim())) {
      setScoringState(null);
      return;
    }
    let recordRankOutcome: boolean | undefined;
    if (cur.doublePassRisk) {
      if (tree.current.id !== cur.doublePassRisk.nodeId || tree.board.passes < 1) {
        setScoringState(null);
        return;
      }
      if (tree.board.passes === 1) {
        tree.pass();
        playPassTone();
      }
      recordRankOutcome = cur.doublePassRisk.recordRankOutcome;
    }
    const sc = tree.scoreByRuleset(dead, tree.current, locale);
    const baseSubline = isTerritoryRuleset(tree.ruleset)
      ? t('scoring.confirmedTerritory', { ruleset: formatRulesetNameForLocale(tree.ruleset, locale) })
      : t('scoring.confirmedChinese');
    finalizeGameSettlement({
      resultCode: sc.resultCode,
      resultZh: sc.resultZh,
      resultReason: 'count',
      sublineZh: `${baseSubline}${sc.captureHistoryIncomplete ? t('scoring.captureIncompleteNote') : ''}`,
      winner: sc.winner,
      marginAbs: Math.abs(sc.margin),
      deadStones: dead,
      score: { ...sc, deadCount: dead.size },
      ...(recordRankOutcome !== undefined ? { recordRankOutcome } : {}),
    });
  }, [finalizeGameSettlement, treeRef]);

  const handleManualResign = useCallback(() => {
    onCancelPendingPass?.();
    cancelManualCountingRequest();
    abortAiInFlight();
    const locale = getActiveLocale();
    const t = i18n.getFixedT(locale);
    if (opponentModeRef.current === 'human') {
      const loser: StoneNumColor = treeRef.current.toPlay;
      const winner: StoneNumColor = loser === BLACK ? WHITE : BLACK;
      const resultCode = winner === BLACK ? 'B+R' : 'W+R';
      const resultZh = t('scoring.humanResignResult', {
        winner: winner === BLACK ? t('common.black') : t('common.white'),
        loser: loser === BLACK ? t('common.black') : t('common.white'),
      });
      finalizeGameSettlement({
        resultCode,
        resultZh,
        resultReason: 'manual_resign',
        sublineZh: t('scoring.resignSubline'),
        winner,
        marginAbs: 15,
        recordRankOutcome: false,
      });
      return;
    }
    const aiColor: StoneNumColor = playerNumColor === BLACK ? WHITE : BLACK;
    const resultCode = aiColor === BLACK ? 'B+R' : 'W+R';
    const resultZh = t('scoring.playerResignResult', {
      winner: aiColor === BLACK ? t('common.black') : t('common.white'),
    });
    finalizeGameSettlement({
      resultCode,
      resultZh,
      resultReason: 'player_resign',
      sublineZh: t('scoring.resignSubline'),
      winner: aiColor,
      marginAbs: 15,
    });
  }, [
    abortAiInFlight,
    cancelManualCountingRequest,
    finalizeGameSettlement,
    onCancelPendingPass,
    opponentModeRef,
    playerNumColor,
    treeRef,
  ]);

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
    cancelJudgmentRequest,
    cancelManualCountingRequest,
    clearScoringForGameSwitch,
    dismissConfirmingScoring,
    openDoublePassRiskConfirm,
    resetJudgmentForGameSwitch,
  };
}
