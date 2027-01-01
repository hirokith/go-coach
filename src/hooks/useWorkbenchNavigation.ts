import { useCallback, useEffect } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { GoRuleset } from '../../shared/rules';
import type {
  BoardDemoInstruction,
  KeyMomentItem,
  MoveFactSheet,
  OpponentMode,
  PlayerColor,
} from '../../shared/types';
import type { ReviewTaskProgress } from '../components/CoachPanel';
import { ptToCoord } from '../core/board19';
import { buildDrillStateFromMistake, type DrillSessionState } from '../core/drillSession';
import {
  type AppRouteView,
  loadLocalGameSnapshot,
  loadRecentGames,
  parseAppRoute,
  pushAppRoute,
  type RecentGameEntry,
  replaceAppRoute,
  saveLocalGameSnapshot,
  upsertRecentGame,
} from '../core/gameRouter';
import { buildMistakeId, type MistakeDrillItem } from '../core/mistakeBook';
import { buildSlideFromBoardDemo19 } from '../core/presentation19';
import type { BoardSetupDraft } from '../core/setup19';
import type { GameTree19 } from '../core/sgf';
import {
  type ActiveScoringState,
  buildSnapshotSignature,
  deriveFinishedScoringFromTree,
  type FactCacheEntry,
  goToMainLineMove,
  hydrateTreeFromLocal,
} from '../core/workbenchHelpers';
import type { WinratePoint19 } from '../engine/mcts19';
import type { PresentationPlaybackState } from './usePresentationSlides';

export interface OpenBoardRouteOptions {
  view: 'play' | 'review';
  targetGameId: string;
  moveNum?: number | null;
  keepCurrentNode?: boolean;
  drillItem?: MistakeDrillItem | null;
  inspectDemo?: BoardDemoInstruction | null;
  pushUrl?: boolean;
}

export interface UseWorkbenchNavigationOptions {
  treeRef: MutableRefObject<GameTree19>;
  gameId: string;
  activeView: AppRouteView;
  isWorkbenchView: boolean;
  boardVersion: number;
  playerColor: PlayerColor;
  opponentMode: OpponentMode;
  setOpponentMode: Dispatch<SetStateAction<OpponentMode>>;
  setupDraft: BoardSetupDraft | null;
  setSetupDraft: Dispatch<SetStateAction<BoardSetupDraft | null>>;
  currentKyu: number;
  recentGames: RecentGameEntry[];
  mistakesRef: MutableRefObject<MistakeDrillItem[]>;
  factsMapRef: MutableRefObject<Map<string, FactCacheEntry>>;
  settledGamesRef: MutableRefObject<Set<string>>;
  lastSavedSgfRef: MutableRefObject<Map<string, string>>;
  pendingInitialSyncGameRef: MutableRefObject<string | null>;
  pendingRouteJumpRef: MutableRefObject<{
    gameId: string;
    moveNum: number | null;
    drill: boolean;
  } | null>;
  photoModalOpen: boolean;
  newGameOpen: boolean;
  settingsOpen: boolean;
  drillState: DrillSessionState | null;
  setDrillState: Dispatch<SetStateAction<DrillSessionState | null>>;
  presentationState: PresentationPlaybackState | null;
  activePresentationFrameCount: number;
  setPresentationState: Dispatch<SetStateAction<PresentationPlaybackState | null>>;
  selectPresentationStep: (step: number) => void;
  selectPresentationSlide?: (idx: number) => void;
  scoringState: ActiveScoringState | null;
  setScoringState: Dispatch<SetStateAction<ActiveScoringState | null>>;
  judgmentOpen: boolean;
  setJudgmentOpen: (open: boolean) => void;
  resetJudgmentForGameSwitch: () => void;
  beginGameSwitch?: () => number;
  abortAiInFlight: () => void;
  clearBoardOverlays: () => void;
  bumpTree: () => void;
  getCurrentGameTitle: (isReview: boolean, kyu: number) => string;
  handleStartNewGame: (opts: {
    opponentMode?: OpponentMode;
    kyu: number;
    playerColor: PlayerColor;
    handicap: number;
    ruleset?: GoRuleset;
    komi?: number;
  }) => void;
  setActiveView: Dispatch<SetStateAction<AppRouteView>>;
  setGameId: Dispatch<SetStateAction<string>>;
  setPlayerColor: Dispatch<SetStateAction<PlayerColor>>;
  setActiveFact: Dispatch<SetStateAction<MoveFactSheet | null>>;
  setKeyMoments: Dispatch<SetStateAction<KeyMomentItem[]>>;
  setWinrateCurve: Dispatch<SetStateAction<WinratePoint19[]>>;
  setBoardDemo: Dispatch<SetStateAction<BoardDemoInstruction | null>>;
  setSelectedPoints: Dispatch<SetStateAction<number[]>>;
  setAnnotateMode: Dispatch<SetStateAction<boolean>>;
  setMobileNavOpen: Dispatch<SetStateAction<boolean>>;
  setReviewTask: Dispatch<SetStateAction<ReviewTaskProgress | null>>;
  setRecentGames: Dispatch<SetStateAction<RecentGameEntry[]>>;
  hasActiveOverlay?: boolean;
  onDismissActiveOverlay?: () => void;
}

export function useWorkbenchNavigation(opts: UseWorkbenchNavigationOptions) {
  const {
    treeRef,
    gameId,
    activeView,
    isWorkbenchView,
    boardVersion,
    playerColor,
    opponentMode,
    setOpponentMode,
    setupDraft,
    setSetupDraft,
    currentKyu,
    mistakesRef,
    factsMapRef,
    settledGamesRef,
    lastSavedSgfRef,
    pendingInitialSyncGameRef,
    pendingRouteJumpRef,
    photoModalOpen,
    newGameOpen,
    settingsOpen,
    drillState,
    setDrillState,
    presentationState,
    activePresentationFrameCount,
    setPresentationState,
    selectPresentationStep,
    selectPresentationSlide,
    scoringState,
    setScoringState,
    judgmentOpen,
    setJudgmentOpen,
    resetJudgmentForGameSwitch,
    beginGameSwitch,
    abortAiInFlight,
    clearBoardOverlays,
    bumpTree,
    getCurrentGameTitle,
    setActiveView,
    setGameId,
    setPlayerColor,
    setActiveFact,
    setKeyMoments,
    setWinrateCurve,
    setBoardDemo,
    setSelectedPoints,
    setAnnotateMode,
    setMobileNavOpen,
    setReviewTask,
    setRecentGames,
    hasActiveOverlay = false,
    onDismissActiveOverlay,
  } = opts;

  const openBoardRoute = useCallback(
    (routeOpts: OpenBoardRouteOptions) => {
      const {
        view,
        targetGameId,
        moveNum,
        keepCurrentNode = false,
        drillItem = null,
        inspectDemo = null,
        pushUrl = true,
      } = routeOpts;
      if (!targetGameId) return;

      abortAiInFlight();
      setMobileNavOpen(false);
      clearBoardOverlays();
      setSetupDraft(null);
      setReviewTask(null);

      const switchingGame = targetGameId !== gameId;
      if (switchingGame) {
        if (beginGameSwitch) {
          beginGameSwitch();
        } else {
          resetJudgmentForGameSwitch();
          factsMapRef.current.clear();
          setActiveFact(null);
          setKeyMoments([]);
          setWinrateCurve([]);
        }
        pendingInitialSyncGameRef.current = null;

        const hydrated = hydrateTreeFromLocal(targetGameId, moveNum ?? null, drillItem);
        treeRef.current = hydrated.tree;
        setPlayerColor(hydrated.playerColor);
        setOpponentMode(hydrated.opponentMode);
        const derivedScoring = deriveFinishedScoringFromTree(
          hydrated.tree,
          hydrated.deadStoneCoords,
        );
        setScoringState(derivedScoring);
        if (derivedScoring) {
          settledGamesRef.current.add(targetGameId);
        }
        if (hydrated.hydrated && hydrated.sgf) {
          lastSavedSgfRef.current.set(
            targetGameId,
            buildSnapshotSignature({
              sgf: hydrated.sgf,
              playerColor: hydrated.playerColor,
              opponentMode: hydrated.opponentMode,
              cursorDepth: hydrated.tree.current.depth,
            }),
          );
        }

        if (!hydrated.hydrated && (moveNum !== undefined || drillItem)) {
          pendingRouteJumpRef.current = {
            gameId: targetGameId,
            moveNum: drillItem ? drillItem.moveNum : (moveNum ?? null),
            drill: Boolean(drillItem),
          };
        } else {
          pendingRouteJumpRef.current = null;
        }
        setGameId(targetGameId);
      } else {
        pendingRouteJumpRef.current = null;
        setScoringState((prev) =>
          prev?.mode === 'finished' ? (prev.overlayVisible ? { ...prev, overlayVisible: false } : prev) : null,
        );
        if (drillItem) {
          goToMainLineMove(treeRef.current, Math.max(0, drillItem.moveNum - 1));
        } else if (moveNum !== undefined) {
          goToMainLineMove(treeRef.current, moveNum);
        } else if (view === 'play' && !keepCurrentNode) {
          goToMainLineMove(treeRef.current, null);
        }
      }

      if (drillItem) {
        setBoardDemo(null);
        setDrillState(buildDrillStateFromMistake(drillItem, treeRef.current.current.id));
      } else {
        setDrillState(null);
        if (inspectDemo) {
          const baseNd = treeRef.current.current.parent ?? treeRef.current.current;
          const slide = buildSlideFromBoardDemo19({
            id: `drill_sol_${baseNd.id}`,
            moveNum: moveNum ?? treeRef.current.current.depth,
            baseBoard: baseNd.board,
            demo: inspectDemo,
          });
          if (slide) {
            setBoardDemo(null);
            setPresentationState({
              slides: [slide],
              slideIdx: 0,
              branchKey: slide.defaultBranchKey,
              step: 1,
            });
          } else {
            setBoardDemo(inspectDemo);
          }
        } else {
          setBoardDemo(null);
        }
        const curNd = treeRef.current.current;
        const nextFact =
          factsMapRef.current.get(curNd.id)?.fact ??
          (view === 'play' && curNd.parent
            ? factsMapRef.current.get(curNd.parent.id)?.fact
            : undefined) ??
          null;
        setActiveFact(nextFact);
      }

      setActiveView(view);

      if (pushUrl) {
        const curDepth = treeRef.current.current.depth;
        const totalMoves = Math.max(0, treeRef.current.mainLine(treeRef.current.root).length - 1);
        const urlMove = drillItem
          ? drillItem.moveNum
          : view === 'review'
            ? (moveNum ?? (curDepth > 0 ? curDepth : null))
            : (moveNum ?? (curDepth > 0 && curDepth < totalMoves ? curDepth : null));
        pushAppRoute({
          view,
          gameId: targetGameId,
          moveNum: urlMove,
          drill: Boolean(drillItem),
        });
      }

      bumpTree();
    },
    [
      abortAiInFlight,
      bumpTree,
      clearBoardOverlays,
      factsMapRef,
      gameId,
      beginGameSwitch,
      lastSavedSgfRef,
      pendingInitialSyncGameRef,
      pendingRouteJumpRef,
      resetJudgmentForGameSwitch,
      setActiveFact,
      setActiveView,
      setBoardDemo,
      setDrillState,
      setGameId,
      setKeyMoments,
      setMobileNavOpen,
      setOpponentMode,
      setPlayerColor,
      setPresentationState,
      setReviewTask,
      setScoringState,
      setSetupDraft,
      setWinrateCurve,
      settledGamesRef,
      treeRef,
    ],
  );

  const openStandalonePage = useCallback(
    (view: 'home' | 'games' | 'drills' | 'stats', pushUrl = true) => {
      abortAiInFlight();
      setMobileNavOpen(false);
      clearBoardOverlays();
      setJudgmentOpen(false);
      setAnnotateMode(false);
      setReviewTask(null);
      setPresentationState(null);
      setDrillState(null);
      setSetupDraft(null);
      setActiveView(view);
      if (pushUrl) {
        pushAppRoute({ view });
      }
    },
    [
      abortAiInFlight,
      clearBoardOverlays,
      setActiveView,
      setAnnotateMode,
      setDrillState,
      setJudgmentOpen,
      setMobileNavOpen,
      setPresentationState,
      setReviewTask,
      setSetupDraft,
    ],
  );

  const openDrillMistake = useCallback(
    (item: MistakeDrillItem) => {
      openBoardRoute({
        view: 'review',
        targetGameId: item.gameId,
        moveNum: item.moveNum,
        drillItem: item,
      });
    },
    [openBoardRoute],
  );

  useEffect(() => {
    const onPopState = () => {
      const parsed = parseAppRoute(window.location.pathname, window.location.search);
      if (!parsed) {
        openStandalonePage('home', false);
        return;
      }
      if (
        parsed.view === 'home' ||
        parsed.view === 'games' ||
        parsed.view === 'drills' ||
        parsed.view === 'stats'
      ) {
        openStandalonePage(parsed.view, false);
        return;
      }
      if (parsed.gameId) {
        const matchedDrill =
          parsed.drill && parsed.moveNum
            ? (mistakesRef.current.find(
                (m) => m.id === buildMistakeId(parsed.gameId!, parsed.moveNum!),
              ) ?? null)
            : null;
        openBoardRoute({
          view: parsed.view,
          targetGameId: parsed.gameId,
          moveNum: parsed.moveNum,
          drillItem: matchedDrill,
          pushUrl: false,
        });
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [mistakesRef, openBoardRoute, openStandalonePage]);

  // URL 同步
  useEffect(() => {
    if (activeView !== 'play' && activeView !== 'review') return;
    if (pendingRouteJumpRef.current?.gameId === gameId) return;

    const tree = treeRef.current;
    const totalMoves = Math.max(0, tree.mainLine(tree.root).length - 1);
    const curDepth = tree.current.depth;

    if (drillState && drillState.mode === 'book_drill' && drillState.mistakeGameId === gameId) {
      replaceAppRoute({
        view: activeView,
        gameId,
        moveNum: drillState.mistakeMoveNum,
        drill: true,
      });
      return;
    }

    if (activeView === 'review') {
      replaceAppRoute({
        view: 'review',
        gameId,
        moveNum: curDepth > 0 ? curDepth : null,
      });
    } else {
      const isInspectingEarlierMove = curDepth > 0 && curDepth < totalMoves;
      replaceAppRoute({
        view: 'play',
        gameId,
        moveNum: isInspectingEarlierMove ? curDepth : null,
      });
    }
  }, [activeView, boardVersion, drillState, gameId, pendingRouteJumpRef, treeRef]);

  // 本地快照持久化：错题/自由摆子下跳过、使用完整签名判定变更、不覆盖既有对弈/研究模式与标题
  useEffect(() => {
    if (activeView !== 'play' && activeView !== 'review') return;
    if (drillState || setupDraft) return;
    const tree = treeRef.current;
    const moveCount = Math.max(0, tree.mainLine(tree.root).length - 1);
    if (
      moveCount <= 0 &&
      tree.setup.length === 0 &&
      !tree.info.RE &&
      opponentMode !== 'human'
    ) {
      return;
    }

    const sgf = tree.toSGF();
    const cursorDepth = tree.current.depth;
    const sig = buildSnapshotSignature({ sgf, playerColor, opponentMode, cursorDepth });
    if (lastSavedSgfRef.current.get(gameId) === sig) return;

    const now = Date.now();
    const prevEntry = loadRecentGames().find((g) => g.gameId === gameId);
    const persistedStudyMode = prevEntry ? prevEntry.studyMode : activeView === 'review';
    const title = prevEntry
      ? prevEntry.title
      : getCurrentGameTitle(persistedStudyMode, currentKyu);

    const existingDeadStoneCoords = tree.info.RE
      ? (loadLocalGameSnapshot(gameId)?.deadStoneCoords ??
        (scoringState?.mode === 'finished'
          ? [...scoringState.deadStones]
              .map((p) => ptToCoord(p))
              .filter((c) => c && c !== 'PASS')
          : undefined))
      : undefined;
    saveLocalGameSnapshot(gameId, {
      sgf,
      playerColor,
      opponentMode,
      studyMode: persistedStudyMode,
      cursorDepth,
      ...(existingDeadStoneCoords !== undefined
        ? { deadStoneCoords: existingDeadStoneCoords }
        : {}),
      updatedAt: now,
    });
    lastSavedSgfRef.current.set(gameId, sig);

    if (moveCount > 0 || tree.setup.length > 0 || tree.info.RE || prevEntry) {
      setRecentGames(
        upsertRecentGame({
          gameId,
          title,
          moveCount,
          kyu: prevEntry?.kyu ?? currentKyu,
          playerColor,
          opponentMode,
          studyMode: persistedStudyMode,
          ruleset: tree.ruleset,
          handicap: tree.handicap,
          komi: tree.komi,
          updatedAt: now,
        }),
      );
    }
  }, [
    activeView,
    boardVersion,
    currentKyu,
    drillState,
    gameId,
    getCurrentGameTitle,
    lastSavedSgfRef,
    opponentMode,
    playerColor,
    scoringState,
    setRecentGames,
    setupDraft,
    treeRef,
  ]);

  // 键盘快捷键
  useEffect(() => {
    if (!isWorkbenchView) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (photoModalOpen || newGameOpen || settingsOpen) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (setupDraft && e.key === 'Escape') {
        e.preventDefault();
        setSetupDraft(null);
        return;
      }

      if (presentationState && activePresentationFrameCount > 0) {
        if (e.key === 'Escape') {
          e.preventDefault();
          clearBoardOverlays();
          return;
        }
        if (presentationState.slides.length > 1 && selectPresentationSlide) {
          if (e.key === 'ArrowRight' || e.key === ' ') {
            e.preventDefault();
            selectPresentationSlide(
              Math.min(presentationState.slides.length - 1, presentationState.slideIdx + 1),
            );
            return;
          }
          if (e.key === 'ArrowLeft') {
            e.preventDefault();
            selectPresentationSlide(Math.max(0, presentationState.slideIdx - 1));
            return;
          }
        }
      }

      if (scoringState?.overlayVisible && e.key === 'Escape') {
        e.preventDefault();
        if (onDismissActiveOverlay) {
          onDismissActiveOverlay();
        } else if (scoringState.mode === 'confirming') {
          setScoringState(null);
        } else {
          setScoringState((prev) => (prev ? { ...prev, overlayVisible: false } : null));
        }
        return;
      }

      if (judgmentOpen && e.key === 'Escape') {
        e.preventDefault();
        setJudgmentOpen(false);
        return;
      }

      if (hasActiveOverlay && onDismissActiveOverlay && e.key === 'Escape') {
        e.preventDefault();
        onDismissActiveOverlay();
        return;
      }

      if (activeView !== 'review' || drillState) return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        clearBoardOverlays();
        treeRef.current.undo();
        setBoardDemo(null);
        setSelectedPoints([]);
        setActiveFact(factsMapRef.current.get(treeRef.current.current.id)?.fact ?? null);
        bumpTree();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        clearBoardOverlays();
        treeRef.current.redo();
        setBoardDemo(null);
        setSelectedPoints([]);
        setActiveFact(factsMapRef.current.get(treeRef.current.current.id)?.fact ?? null);
        bumpTree();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activePresentationFrameCount,
    activeView,
    bumpTree,
    clearBoardOverlays,
    drillState,
    factsMapRef,
    hasActiveOverlay,
    isWorkbenchView,
    judgmentOpen,
    newGameOpen,
    onDismissActiveOverlay,
    photoModalOpen,
    presentationState,
    scoringState?.mode,
    scoringState?.overlayVisible,
    selectPresentationSlide,
    selectPresentationStep,
    setActiveFact,
    setBoardDemo,
    setJudgmentOpen,
    setPresentationState,
    setSelectedPoints,
    setScoringState,
    setSetupDraft,
    settingsOpen,
    setupDraft,
    treeRef,
  ]);

  return {
    openBoardRoute,
    openStandalonePage,
    openDrillMistake,
  };
}
