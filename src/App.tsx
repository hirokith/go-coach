import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import type { BenchmarkReportV1 } from '../shared/benchmark';
import type { BoardDemoInstruction, KeyMomentItem, MoveFactSheet, PlayerColor } from '../shared/types';
import { formatStandardRank } from '../shared/types';
import { AppSidebar } from './components/AppSidebar';
import { BoardWorkbenchView } from './components/BoardWorkbenchView';
import type { ReviewTaskProgress } from './components/CoachPanel';
import { buildDrillStateFromMistake, type DrillSessionState } from './components/DrillPanel';
import { DrillsBookView } from './components/DrillsBookView';
import { GamesLibraryView } from './components/GamesLibraryView';
import { HomeView } from './components/HomeView';
import { NewGameDialog } from './components/NewGameDialog';
import { PhotoImportModal } from './components/PhotoImportModal';
import { type BenchmarkUploadStatus, SettingsDialog } from './components/SettingsDialog';
import { SgfImportModal } from './components/SgfImportModal';
import { StatsAnalysisView } from './components/StatsAnalysisView';
import { Button, IconButton } from './components/ui/TouchControls';
import {
  assembleBenchmarkReport,
  collectDeviceEnvironmentInfo,
  uploadBenchmarkReport,
} from './core/benchmarkClient';
import { BLACK, type StoneNumColor, WHITE } from './core/board19';
import {
  type AppRouteView,
  loadRecentGames,
  pushAppRoute,
  type RecentGameEntry,
  resolveInitialGameRoute,
  saveLocalGameSnapshot,
} from './core/gameRouter';
import {
  buildMistakeId,
  deleteMistakeItem,
  loadMistakeBook,
  type MistakeDrillItem,
} from './core/mistakeBook';
import { buildBoardSelectionContext19 } from './core/selection19';
import { GameTree19 } from './core/sgf';
import {
  type ActiveScoringState,
  deriveFinishedScoringFromTree,
  type FactCacheEntry,
  formatEngineBootStatus,
  formatSidebarEngineState,
  goToMainLineMove,
  hydrateTreeFromLocal,
} from './core/workbenchHelpers';
import { type EngineReadyStatus, KataGoClient19 } from './engine/client';
import type { WinratePoint19 } from './engine/mcts19';
import { clearCachedModels, type ModelLoadProgress } from './engine/modelCache';
import { type EvaluateMoveNodeFn, useCoachActions } from './hooks/useCoachActions';
import { useCoachSession } from './hooks/useCoachSession';
import { useDrillSession } from './hooks/useDrillSession';
import { useGamePlayActions } from './hooks/useGamePlayActions';
import { usePresentationSlides } from './hooks/usePresentationSlides';
import { usePwa } from './hooks/usePwa';
import { useScoringAndJudgment } from './hooks/useScoringAndJudgment';
import { useSpeechSynthesis } from './hooks/useSpeechSynthesis';
import { useWorkbenchNavigation } from './hooks/useWorkbenchNavigation';

const INITIAL_ROUTE = resolveInitialGameRoute();
const INITIAL_BENCH_MODE: 'open' | 'auto' | null = (() => {
  if (typeof window === 'undefined') return null;
  const raw = new URLSearchParams(window.location.search).get('bench')?.trim().toLowerCase();
  if (raw === 'auto') return 'auto';
  if (raw === '1' || raw === 'true') return 'open';
  return null;
})();

export default function App() {
  const initialMistakes = useMemo(() => loadMistakeBook(), []);
  const initialDrillTarget = useMemo(() => {
    if (!INITIAL_ROUTE.drill || !INITIAL_ROUTE.moveNum) return null;
    return (
      initialMistakes.find(
        (m) => m.id === buildMistakeId(INITIAL_ROUTE.gameId, INITIAL_ROUTE.moveNum!),
      ) ?? null
    );
  }, [initialMistakes]);
  const initialHydration = useMemo(
    () => hydrateTreeFromLocal(INITIAL_ROUTE.gameId, INITIAL_ROUTE.moveNum, initialDrillTarget),
    [initialDrillTarget],
  );
  const initialScoringState = useMemo(
    () => deriveFinishedScoringFromTree(initialHydration.tree),
    [initialHydration.tree],
  );
  const initialDrillState = useMemo(
    () =>
      initialHydration.hydrated && initialDrillTarget
        ? buildDrillStateFromMistake(initialDrillTarget, initialHydration.tree.current.id)
        : null,
    [initialDrillTarget, initialHydration],
  );

  const [activeView, setActiveView] = useState<AppRouteView>(INITIAL_ROUTE.view);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(
    INITIAL_ROUTE.view === 'play' || INITIAL_ROUTE.view === 'review',
  );
  const [gameId, setGameId] = useState<string>(INITIAL_ROUTE.gameId);
  const [recentGames, setRecentGames] = useState<RecentGameEntry[]>(() => loadRecentGames());
  const [mistakes, setMistakes] = useState<MistakeDrillItem[]>(initialMistakes);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [passcode, setPasscode] = useState<string>(() => {
    try {
      return localStorage.getItem('go-coach:passcode') ?? '';
    } catch {
      return '';
    }
  });
  const [playerColor, setPlayerColor] = useState<PlayerColor>(initialHydration.playerColor);
  const [boardVersion, setBoardVersion] = useState(0);
  const [confirmTap, setConfirmTap] = useState<boolean>(() => {
    if (typeof navigator === 'undefined') return false;
    return /iPad|Tablet|Touch/i.test(navigator.userAgent) || navigator.maxTouchPoints > 1;
  });
  const [showLiberties, setShowLiberties] = useState(false);
  const [annotateMode, setAnnotateMode] = useState(false);
  const [selectedPoints, setSelectedPoints] = useState<number[]>([]);
  const [engineReady, setEngineReady] = useState<EngineReadyStatus | null>(null);
  const [engineProgress, setEngineProgress] = useState<ModelLoadProgress | null>(null);
  const [engineError, setEngineError] = useState<string | null>(null);
  const [aiThinking, setAiThinking] = useState(false);
  const [analyzingMove, setAnalyzingMove] = useState(false);
  const [reviewTask, setReviewTask] = useState<ReviewTaskProgress | null>(null);
  const [activeFact, setActiveFact] = useState<MoveFactSheet | null>(null);
  const [keyMoments, setKeyMoments] = useState<KeyMomentItem[]>([]);
  const [winrateCurve, setWinrateCurve] = useState<WinratePoint19[]>([]);
  const [boardDemo, setBoardDemo] = useState<BoardDemoInstruction | null>(null);
  const [hintCoord, setHintCoord] = useState<string | null>(null);
  const [spotlightCoord, setSpotlightCoord] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [photoModalOpen, setPhotoModalOpen] = useState(false);
  const [sgfImportOpen, setSgfImportOpen] = useState(false);
  const [newGameOpen, setNewGameOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(INITIAL_BENCH_MODE !== null);
  const [benchRunning, setBenchRunning] = useState(false);
  const [benchProgressText, setBenchProgressText] = useState<string | null>(null);
  const [benchReport, setBenchReport] = useState<BenchmarkReportV1 | null>(null);
  const [benchError, setBenchError] = useState<string | null>(null);
  const [benchUploadStatus, setBenchUploadStatus] = useState<BenchmarkUploadStatus>('idle');
  const [benchUploadKey, setBenchUploadKey] = useState<string | null>(null);
  const [benchUploadError, setBenchUploadError] = useState<string | null>(null);
  const autoBenchTriggeredRef = useRef(false);

  const treeRef = useRef<GameTree19>(initialHydration.tree);
  const engineRef = useRef<KataGoClient19 | null>(null);
  if (!engineRef.current && typeof Worker !== 'undefined') {
    engineRef.current = new KataGoClient19();
  }
  const aiInFlightNodeIdRef = useRef<string | null>(null);
  const aiEpochRef = useRef(0);
  const factsMapRef = useRef<Map<string, FactCacheEntry>>(new Map());
  const settledGamesRef = useRef<Set<string>>(
    new Set(
      initialHydration.tree.info.RE || initialHydration.tree.isOver()
        ? [INITIAL_ROUTE.gameId]
        : [],
    ),
  );
  const lastSavedSgfRef = useRef<Map<string, string>>(
    initialHydration.hydrated && initialHydration.sgf
      ? new Map([[INITIAL_ROUTE.gameId, initialHydration.sgf]])
      : new Map(),
  );
  const pendingInitialSyncGameRef = useRef<string | null>(null);
  const pendingRouteJumpRef = useRef<{
    gameId: string;
    moveNum: number | null;
    drill: boolean;
  } | null>(
    !initialHydration.hydrated && (INITIAL_ROUTE.moveNum !== null || INITIAL_ROUTE.drill)
      ? { gameId: INITIAL_ROUTE.gameId, moveNum: INITIAL_ROUTE.moveNum, drill: INITIAL_ROUTE.drill }
      : null,
  );

  const studyMode = activeView === 'review';
  const isWorkbenchView = activeView === 'play' || activeView === 'review';
  const playerNumColor: StoneNumColor = playerColor === 'black' ? BLACK : WHITE;

  const studyModeRef = useRef(studyMode);
  studyModeRef.current = studyMode;
  const activeViewRef = useRef(activeView);
  activeViewRef.current = activeView;
  const mistakesRef = useRef(mistakes);
  mistakesRef.current = mistakes;
  const keyMomentsRef = useRef(keyMoments);
  keyMomentsRef.current = keyMoments;
  const currentKyuRef = useRef(15);
  const playerColorRef = useRef<PlayerColor>('black');
  playerColorRef.current = playerColor;

  // 解耦 Hook 间单向回调的 ref 桥
  const evaluateMoveNodeRef = useRef<EvaluateMoveNodeFn | null>(null);
  const onBoardDemoRef = useRef<(demo: BoardDemoInstruction) => void>(() => {});
  const onAnalyzeVariationToolRef = useRef<
    (args: { fromNodeId: string; moves: string[]; reason?: string }) => Promise<unknown>
  >(async () => ({ error: '本地 KataGo b18 引擎尚未加载完成' }));
  const clearPresentationRef = useRef<() => void>(() => {});
  const drillStateRef = useRef<DrillSessionState | null>(initialDrillState);
  const setDrillStateRef = useRef<(next: DrillSessionState | null) => void>(() => {});
  const setScoringStateRef = useRef<(next: ActiveScoringState | null) => void>(() => {});
  const setJudgmentOpenRef = useRef<(open: boolean) => void>(() => {});

  const bumpTree = useCallback(() => setBoardVersion((v) => v + 1), []);
  const abortAiInFlight = useCallback(() => {
    aiEpochRef.current += 1;
    aiInFlightNodeIdRef.current = null;
    setAiThinking(false);
  }, []);
  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => setToastMsg((cur) => (cur === msg ? null : cur)), 3200);
  }, []);
  const clearBoardOverlays = useCallback(() => {
    clearPresentationRef.current();
    setBoardDemo(null);
    setHintCoord(null);
    setSpotlightCoord(null);
    setSelectedPoints([]);
    setAnnotateMode(false);
  }, []);
  const handleSnapshotSaved = useCallback((id: string, sgf: string) => {
    lastSavedSgfRef.current.set(id, sgf);
  }, []);
  const getCurrentGameTitle = useCallback(
    (isReview: boolean, kyu: number) =>
      isReview
        ? treeRef.current.info.EV || treeRef.current.info.GN || '棋谱复盘研究'
        : `人机对弈 (${formatStandardRank(kyu)})`,
    [],
  );

  const speech = useSpeechSynthesis(false);
  const pwa = usePwa();

  useEffect(() => {
    setSidebarCollapsed(isWorkbenchView);
  }, [isWorkbenchView]);

  useEffect(() => {
    document.documentElement.classList.toggle('workbench-locked', isWorkbenchView);
    return () => {
      document.documentElement.classList.remove('workbench-locked');
    };
  }, [isWorkbenchView]);

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const unsub = engine.onProgress((p) => setEngineProgress(p));
    engine
      .init()
      .then((status) => {
        setEngineReady(status);
        setEngineError(null);
      })
      .catch((err) => setEngineError(err instanceof Error ? err.message : String(err)));
    return () => {
      unsub();
    };
  }, []);

  const handleInstallPwa = useCallback(async () => {
    const outcome = await pwa.installApp();
    if (outcome === 'installed') showToast('弈灵已安装或将在独立窗口中打开');
    else if (outcome === 'canceled') showToast('已取消安装，之后可随时在左侧栏或设置中再次安装');
    else if (outcome === 'error') showToast('暂无法启动安装，请尝试通过浏览器菜单添加到主屏幕');
  }, [pwa, showToast]);

  const submitBenchmarkReport = useCallback(
    async (report: BenchmarkReportV1) => {
      setBenchUploadStatus('uploading');
      setBenchUploadKey(null);
      setBenchUploadError(null);
      const uploaded = await uploadBenchmarkReport(report, passcode);
      if (uploaded.ok) {
        setBenchUploadStatus('uploaded');
        setBenchUploadKey(uploaded.response.key);
        showToast(uploaded.response.storedInR2 ? '基准报告已自动上报至 R2' : '基准报告已上报（当前未落盘 R2）');
      } else {
        setBenchUploadStatus('error');
        setBenchUploadError(uploaded.error);
        showToast(`基准已测完，但上报失败：${uploaded.error}`);
      }
    },
    [passcode, showToast],
  );

  const handleRunBenchmark = useCallback(async () => {
    const engine = engineRef.current;
    if (!engine || !engineReady || benchRunning) return;
    setBenchRunning(true);
    setBenchError(null);
    setBenchProgressText('准备启动引擎基准...');
    setBenchUploadStatus('idle');
    setBenchUploadKey(null);
    setBenchUploadError(null);

    const t0 = performance.now();
    try {
      const payload = await engine.runBenchmark((stage, detail) => {
        setBenchProgressText(detail || stage);
      });
      const device = collectDeviceEnvironmentInfo({
        isStandalone: pwa.isStandalone,
        isOffline: pwa.isOffline,
      });
      const report = assembleBenchmarkReport({
        payload,
        device,
        totalBenchMs: performance.now() - t0,
      });
      setBenchReport(report);
      setBenchRunning(false);
      setBenchProgressText(null);
      await submitBenchmarkReport(report);
    } catch (err) {
      setBenchError(err instanceof Error ? err.message : String(err));
      setBenchRunning(false);
      setBenchProgressText(null);
    }
  }, [benchRunning, engineReady, pwa.isOffline, pwa.isStandalone, submitBenchmarkReport]);

  const handleRetryUploadBenchmark = useCallback(() => {
    if (!benchReport) return;
    void submitBenchmarkReport(benchReport);
  }, [benchReport, submitBenchmarkReport]);

  const handleCopyBenchmarkJson = useCallback(async () => {
    if (!benchReport) return;
    const text = JSON.stringify(benchReport, null, 2);
    try {
      await navigator.clipboard.writeText(text);
      showToast('已复制基准报告 JSON');
    } catch {
      showToast('剪贴板不可用，请展开「查看原始 JSON」手动复制');
    }
  }, [benchReport, showToast]);

  useEffect(() => {
    if (INITIAL_BENCH_MODE !== 'auto' || !engineReady || autoBenchTriggeredRef.current) return;
    autoBenchTriggeredRef.current = true;
    void handleRunBenchmark();
  }, [engineReady, handleRunBenchmark]);

  const session = useCoachSession({
    gameId,
    passcode,
    onSocketReadyForGame: (readyGameId) => {
      if (
        pendingInitialSyncGameRef.current === readyGameId ||
        treeRef.current.root.children.length > 0 ||
        treeRef.current.setup.length > 0
      ) {
        pendingInitialSyncGameRef.current = null;
        session.syncGame({
          sgf: treeRef.current.toSGF(),
          playerColor: playerColorRef.current,
          currentKyu: currentKyuRef.current,
        });
      }
    },
    onRemoteSessionHydrate: ({ gameId: hydratedId, sgf, playerColor: remoteColor }) => {
      if (
        treeRef.current.root.children.length === 0 &&
        treeRef.current.setup.length === 0 &&
        aiInFlightNodeIdRef.current === null &&
        (sgf.includes(';B[') || sgf.includes(';W[') || sgf.includes('AB[') || sgf.includes('AW['))
      ) {
        try {
          const loaded = GameTree19.fromSGF(sgf);
          const pendingJump =
            pendingRouteJumpRef.current?.gameId === hydratedId ? pendingRouteJumpRef.current : null;
          pendingRouteJumpRef.current = null;
          const matchedDrill =
            pendingJump?.drill && pendingJump.moveNum
              ? (mistakesRef.current.find(
                  (m) => m.id === buildMistakeId(hydratedId, pendingJump.moveNum!),
                ) ?? null)
              : null;
          if (matchedDrill) {
            goToMainLineMove(loaded, Math.max(0, matchedDrill.moveNum - 1));
            setDrillStateRef.current(buildDrillStateFromMistake(matchedDrill, loaded.current.id));
          } else {
            goToMainLineMove(loaded, pendingJump?.moveNum ?? null);
          }
          treeRef.current = loaded;
          setPlayerColor(remoteColor);
          const derivedScoring = deriveFinishedScoringFromTree(loaded);
          setScoringStateRef.current(derivedScoring);
          if (derivedScoring) settledGamesRef.current.add(hydratedId);
          saveLocalGameSnapshot(hydratedId, {
            sgf,
            playerColor: remoteColor,
            studyMode: activeViewRef.current === 'review',
            updatedAt: Date.now(),
          });
          lastSavedSgfRef.current.set(hydratedId, sgf);
          bumpTree();
        } catch {
          // ignore malformed remote SGF
        }
      } else if (pendingRouteJumpRef.current?.gameId === hydratedId) {
        pendingRouteJumpRef.current = null;
      }
    },
    onBoardDemo: (demo) => onBoardDemoRef.current(demo),
    onAnalyzeVariationTool: (args) => onAnalyzeVariationToolRef.current(args),
    onAssistantMessageComplete: (msg) => {
      setReviewTask(null);
      if (speech.autoSpeak && msg.status !== 'error' && msg.content) {
        speech.speakText(msg.content, msg.id);
      }
    },
  });

  useEffect(() => {
    const last = session.messages[session.messages.length - 1];
    if (!last || last.role !== 'assistant') return;
    if (
      last.status === 'error' ||
      last.status === 'done' ||
      (last.status === 'streaming' && last.content.length > 0)
    ) {
      setReviewTask(null);
    }
  }, [session.messages]);

  currentKyuRef.current = session.profile.currentKyu;
  const { syncGame, askCoach, recordOutcome, setProfile, setMessages } = session;

  const scoring = useScoringAndJudgment({
    initialScoringState,
    treeRef,
    engineRef,
    engineReady,
    gameId,
    playerColor,
    playerNumColor,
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
    setRecentGames,
    setAnalyzingMove,
    onClearBoardOverlays: clearBoardOverlays,
    onSnapshotSaved: handleSnapshotSaved,
  });
  setScoringStateRef.current = scoring.setScoringState;
  setJudgmentOpenRef.current = scoring.setJudgmentOpen;

  const handleBeforeLaunchSlides = useCallback(
    (keepDrill: boolean) => {
      if (!keepDrill) setDrillStateRef.current(null);
      setJudgmentOpenRef.current(false);
      scoring.setScoringState((prev) =>
        prev ? (prev.mode === 'finished' ? { ...prev, overlayVisible: false } : null) : null,
      );
    },
    [scoring.setScoringState],
  );

  const presentation = usePresentationSlides({
    treeRef,
    keyMomentsRef,
    factsMapRef,
    studyModeRef,
    evaluateMoveNodeRef,
    engineReady,
    studyMode,
    gameId,
    activeFact,
    bumpTree,
    setActiveView,
    setBoardDemo,
    setSpotlightCoord,
    setAnnotateMode,
    onBeforeLaunch: handleBeforeLaunchSlides,
  });
  clearPresentationRef.current = () => presentation.setPresentationState(null);
  onBoardDemoRef.current = (demo) => {
    if (drillStateRef.current) return;
    presentation.openDemoAsPresentation(demo);
  };

  const clearDrill = useCallback(() => setDrillStateRef.current(null), []);
  const coachActions = useCoachActions({
    treeRef,
    engineRef,
    engineReady,
    engineError,
    gameId,
    studyMode,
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
    setAnalyzingMove,
    setAnnotateMode,
    onClearDrill: clearDrill,
    setScoringState: scoring.setScoringState,
    showToast,
    bumpTree,
    launchPresentationSlides: presentation.launchPresentationSlides,
    openDemoAsPresentation: presentation.openDemoAsPresentation,
  });
  evaluateMoveNodeRef.current = coachActions.evaluateMoveNode;
  onAnalyzeVariationToolRef.current = coachActions.handleAnalyzeVariationTool;

  const drill = useDrillSession({
    initialDrillState,
    mistakes,
    setMistakes,
    treeRef,
    gameId,
    activeView,
    studyMode,
    activeFact,
    factsMapRef,
    presentationState: presentation.presentationState,
    currentKyuRef,
    abortAiInFlight,
    bumpTree,
    showToast,
    getCurrentGameTitle,
    setActiveView,
    setActiveFact,
    setPresentationState: presentation.setPresentationState,
    setBoardDemo,
    setHintCoord,
    setSpotlightCoord,
    setSelectedPoints,
    setAnnotateMode,
    launchPresentationSlides: presentation.launchPresentationSlides,
  });
  setDrillStateRef.current = drill.setDrillState;
  drillStateRef.current = drill.drillState;

  const gameActions = useGamePlayActions({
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
    currentKyu: session.profile.currentKyu,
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
    scoringState: scoring.scoringState,
    scoringStateRef: scoring.scoringStateRef,
    setScoringState: scoring.setScoringState,
    finalizeGameSettlement: scoring.finalizeGameSettlement,
    resetJudgmentForGameSwitch: scoring.resetJudgmentForGameSwitch,
    drillState: drill.drillState,
    setDrillState: drill.setDrillState,
    handleDrillPlayPoint: drill.handleDrillPlayPoint,
    evaluateMoveNode: coachActions.evaluateMoveNode,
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
  });

  const nav = useWorkbenchNavigation({
    treeRef,
    gameId,
    activeView,
    isWorkbenchView,
    boardVersion,
    playerColor,
    currentKyu: session.profile.currentKyu,
    recentGames,
    mistakesRef,
    factsMapRef,
    settledGamesRef,
    lastSavedSgfRef,
    pendingInitialSyncGameRef,
    pendingRouteJumpRef,
    photoModalOpen,
    newGameOpen,
    settingsOpen,
    drillState: drill.drillState,
    setDrillState: drill.setDrillState,
    presentationState: presentation.presentationState,
    activePresentationFrameCount: presentation.activePresentationBranch?.frames.length ?? 0,
    setPresentationState: presentation.setPresentationState,
    selectPresentationStep: presentation.selectStep,
    scoringState: scoring.scoringState,
    setScoringState: scoring.setScoringState,
    judgmentOpen: scoring.judgmentOpen,
    setJudgmentOpen: scoring.setJudgmentOpen,
    resetJudgmentForGameSwitch: scoring.resetJudgmentForGameSwitch,
    abortAiInFlight,
    clearBoardOverlays,
    bumpTree,
    getCurrentGameTitle,
    handleStartNewGame: gameActions.handleStartNewGame,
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
  });

  const currentBoard = treeRef.current.board;
  const currentNode = treeRef.current.current;
  const totalMainLineMoves = Math.max(0, treeRef.current.mainLine(treeRef.current.root).length - 1);
  const isPlayFinished = !studyMode && !drill.drillState && scoring.scoringState?.mode === 'finished';
  const isCountingConfirm = !studyMode && scoring.scoringState?.mode === 'confirming';
  const canHumanPlayNow =
    !aiThinking &&
    !isCountingConfirm &&
    !isPlayFinished &&
    (drill.drillState
      ? drill.drillState.status === 'trying'
      : studyMode || currentBoard.toPlay === playerNumColor);

  const liveSelectionContext = useMemo(
    () => (selectedPoints.length > 0 ? buildBoardSelectionContext19(currentBoard, selectedPoints) : null),
    [boardVersion, currentBoard, selectedPoints],
  );
  const engineBootStatus = useMemo(
    () => formatEngineBootStatus(engineReady, engineError, engineProgress),
    [engineError, engineProgress, engineReady],
  );
  const sidebarEngineState = useMemo(
    () => formatSidebarEngineState(engineReady, engineError, engineBootStatus),
    [engineBootStatus, engineError, engineReady],
  );

  return (
    <div
      className={[
        'flex min-h-full flex-col bg-[#f6f4f0] text-stone-900 lg:flex-row',
        isWorkbenchView ? 'lg:h-full lg:min-h-0 lg:max-h-full lg:overflow-hidden' : '',
      ].join(' ')}
    >
      <AppSidebar
        activeView={activeView}
        drillActive={Boolean(drill.drillState)}
        fillViewport={isWorkbenchView}
        collapsed={sidebarCollapsed}
        onToggleCollapsed={() => setSidebarCollapsed((v) => !v)}
        profile={session.profile}
        levelBanner={session.levelBanner}
        gamesCount={recentGames.length}
        unsolvedMistakeCount={drill.unsolvedMistakeCount}
        engineState={sidebarEngineState}
        isOffline={pwa.isOffline}
        canInstallPwa={pwa.canInstall}
        installingPwa={pwa.installing}
        onInstallPwa={() => void handleInstallPwa()}
        mobileOpen={mobileNavOpen}
        onToggleMobileOpen={setMobileNavOpen}
        onNavigateHome={() => nav.openStandalonePage('home')}
        onNavigatePlay={nav.handleNavigateSidebarPlay}
        onNavigateGames={() => nav.openStandalonePage('games')}
        onNavigateDrills={() => nav.openStandalonePage('drills')}
        onOpenPhotoImport={() => setPhotoModalOpen(true)}
        onNavigateStats={() => nav.openStandalonePage('stats')}
        onOpenNewGameDialog={() => setNewGameOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <div
        className={[
          'flex min-w-0 flex-1 flex-col pr-[var(--app-safe-right)]',
          isWorkbenchView
            ? 'min-h-0 pl-[var(--app-safe-left)] lg:h-full lg:overflow-hidden lg:pl-0'
            : 'pb-[var(--app-safe-bottom)] pl-[var(--app-safe-left)] lg:pt-[var(--app-safe-top)] lg:pl-0',
        ].join(' ')}
      >
        {activeView === 'home' && (
          <HomeView
            profile={session.profile}
            recentGames={recentGames}
            mistakes={mistakes}
            onStartQuickGame={gameActions.handleStartNewGame}
            onOpenPlay={(id) => nav.openBoardRoute({ view: 'play', targetGameId: id })}
            onOpenReview={(id) => nav.openBoardRoute({ view: 'review', targetGameId: id })}
            onPracticeMistake={nav.openDrillMistake}
            onOpenPhotoImport={() => setPhotoModalOpen(true)}
            onImportSgfClick={() => setSgfImportOpen(true)}
            onOpenGamesLibrary={() => nav.openStandalonePage('games')}
            onOpenDrillsBook={() => nav.openStandalonePage('drills')}
          />
        )}

        {activeView === 'games' && (
          <GamesLibraryView
            currentGameId={gameId}
            games={recentGames}
            mistakes={mistakes}
            onOpenPlay={(id) => nav.openBoardRoute({ view: 'play', targetGameId: id })}
            onOpenReview={(id) => nav.openBoardRoute({ view: 'review', targetGameId: id })}
            onStartNewGame={() => setNewGameOpen(true)}
            onImportSgfClick={() => setSgfImportOpen(true)}
            onOpenPhotoImport={() => setPhotoModalOpen(true)}
            onExportGameSgf={gameActions.handleExportSavedGameSgf}
            onCopyGameLink={async (path, label) => {
              const fullUrl = `${window.location.origin}${path}`;
              try {
                await navigator.clipboard.writeText(fullUrl);
                showToast(`已复制「${label}」独立链接`);
              } catch {
                showToast(fullUrl);
              }
            }}
            onDeleteGame={gameActions.handleDeleteSavedGame}
          />
        )}

        {activeView === 'drills' && (
          <DrillsBookView
            mistakes={mistakes}
            profile={session.profile}
            onPracticeMistake={nav.openDrillMistake}
            onInspectSolution={(item) =>
              nav.openBoardRoute({
                view: 'review',
                targetGameId: item.gameId,
                moveNum: item.moveNum,
                inspectDemo: {
                  moves: item.bestPv.slice(0, 4),
                  highlights: [
                    { coord: item.playedCoord, tone: 'bad', label: '实战' },
                    { coord: item.bestCoord, tone: 'good', label: '正解' },
                  ],
                },
              })
            }
            onDeleteMistake={(id) => {
              setMistakes(deleteMistakeItem(id));
              showToast('已从错题本移除');
            }}
            onBackToBoard={() => nav.openStandalonePage('home')}
          />
        )}

        {activeView === 'stats' && (
          <StatsAnalysisView
            profile={session.profile}
            games={recentGames}
            mistakes={mistakes}
            onStartNewGame={() => setNewGameOpen(true)}
            onOpenDrills={() => nav.openStandalonePage('drills')}
            onPracticeMistake={nav.openDrillMistake}
            onOpenGames={() => nav.openStandalonePage('games')}
          />
        )}

        {isWorkbenchView && (
          <BoardWorkbenchView
            activeView={activeView}
            gameId={gameId}
            gameTitle={getCurrentGameTitle(studyMode, session.profile.currentKyu)}
            currentKyu={session.profile.currentKyu}
            onChangeKyu={gameActions.handleChangeCurrentKyu}
            studyMode={studyMode}
            playerColor={playerColor}
            playerNumColor={playerNumColor}
            currentBoard={currentBoard}
            currentDepth={currentNode.depth}
            currentMove={currentNode.move}
            currentMoveIsPass={currentNode.isPass}
            currentMoveColor={currentNode.color}
            hasChildren={currentNode.children.length > 0}
            hasParent={Boolean(currentNode.parent)}
            hasSetup={treeRef.current.setup.length > 0}
            totalMainLineMoves={totalMainLineMoves}
            isPlayFinished={isPlayFinished}
            isCountingConfirm={isCountingConfirm}
            aiThinking={aiThinking}
            engineReady={Boolean(engineReady)}
            canHumanPlayNow={canHumanPlayNow}
            confirmTap={confirmTap}
            showLiberties={showLiberties}
            hintCoord={hintCoord}
            spotlightCoord={spotlightCoord}
            boardDemo={boardDemo}
            demoBaseBoard={
              boardDemo?.fromNodeId
                ? (treeRef.current.findNodeById(boardDemo.fromNodeId)?.board ?? null)
                : null
            }
            annotateMode={annotateMode}
            selectedPoints={selectedPoints}
            liveSelectionContext={liveSelectionContext}
            presentationState={presentation.presentationState}
            activePresentationBranch={presentation.activePresentationBranch}
            activeSlideMoveNum={presentation.activeSlideMoveNum}
            onSelectSlide={presentation.selectSlide}
            onSelectBranch={presentation.selectBranch}
            onSelectStep={presentation.selectStep}
            onToggleBranch={presentation.toggleBranch}
            onClosePresentation={() => presentation.setPresentationState(null)}
            scoringState={scoring.scoringState}
            judgmentOpen={scoring.judgmentOpen}
            judgmentData={scoring.judgmentData}
            judgmentLoading={scoring.judgmentLoading}
            onToggleJudgment={scoring.handleToggleTerritoryJudgment}
            onDismissJudgment={() => scoring.setJudgmentOpen(false)}
            onEnterCountingFromJudgment={() => {
              scoring.setJudgmentOpen(false);
              void scoring.handleOpenManualCounting();
            }}
            onToggleDeadStoneChain={scoring.handleToggleDeadStoneChain}
            onConfirmManualScore={scoring.handleConfirmManualScore}
            onCancelConfirmScore={() => scoring.setScoringState(null)}
            onCloseScoringOverlay={() => {
              if (scoring.scoringState?.mode === 'confirming') scoring.setScoringState(null);
              else {
                scoring.setScoringState((prev) =>
                  prev ? { ...prev, overlayVisible: false } : null,
                );
              }
            }}
            onToggleScoringOverlay={() => {
              scoring.setJudgmentOpen(false);
              scoring.setScoringState((prev) =>
                prev ? { ...prev, overlayVisible: !prev.overlayVisible } : null,
              );
            }}
            onRequestManualCounting={() => void scoring.handleOpenManualCounting()}
            onRequestResign={scoring.handleManualResign}
            drillState={drill.drillState}
            drillDisplayBoard={drill.displayBoard}
            drillDisplayLastMove={drill.displayLastMove}
            drillSolvedCount={drill.currentDrillRecord?.solvedCount ?? 0}
            unsolvedMistakeCount={drill.unsolvedMistakeCount}
            masteredMistakeCount={drill.masteredMistakeCount}
            prevDrillMistake={drill.prevDrillMistake}
            nextDrillMistake={drill.nextDrillMistake}
            onOpenDrillMistake={nav.openDrillMistake}
            onBackToDrillsBook={() => nav.openStandalonePage('drills')}
            onDrillHint={drill.handleDrillHint}
            onDrillReveal={drill.handleDrillReveal}
            onDrillRetry={drill.handleDrillRetry}
            onDrillPlaySolution={drill.handleDrillPlaySolution}
            onDrillViewOriginalReview={drill.handleDrillViewOriginalReview}
            onReturnFromDrill={drill.handleReturnFromDrill}
            onStartDrill={drill.handleStartDrill}
            onPracticeKeyMoment={drill.handlePracticeKeyMoment}
            onPracticeActivePresentationSlide={drill.handlePracticeActivePresentationSlide}
            onSwitchPlay={() => nav.openBoardRoute({ view: 'play', targetGameId: gameId })}
            onContinuePlay={() =>
              nav.openBoardRoute({ view: 'play', targetGameId: gameId, keepCurrentNode: true })
            }
            onSwitchReview={() =>
              nav.openBoardRoute({
                view: 'review',
                targetGameId: gameId,
                moveNum: currentNode.depth > 0 ? currentNode.depth : null,
              })
            }
            onExportSgf={gameActions.handleExportCurrentSgf}
            onShareLink={async () => {
              try {
                await navigator.clipboard.writeText(window.location.href);
                const suffix =
                  activeView === 'review' && currentNode.depth > 0
                    ? `（复盘第 ${currentNode.depth} 手）`
                    : '';
                showToast(`已复制当前棋局链接${suffix}`);
              } catch {
                showToast(`当前链接：${window.location.pathname}${window.location.search}`);
              }
            }}
            onOpenNewGame={() => setNewGameOpen(true)}
            onPlayPoint={gameActions.handlePlayPoint}
            onChangeSelectedPoints={(pts) => {
              presentation.setPresentationState(null);
              setBoardDemo(null);
              setSelectedPoints(pts);
            }}
            onExitAnnotateMode={() => setAnnotateMode(false)}
            onExitDemoPreview={() => {
              presentation.setPresentationState(null);
              setBoardDemo(null);
              setSpotlightCoord(null);
            }}
            onJumpMoveNumber={gameActions.handleJumpMoveNumber}
            onStepBy={gameActions.handleStepBy}
            onUndo={gameActions.handleUndo}
            onHint={() => void gameActions.handleHint()}
            onPass={() => void gameActions.handlePass()}
            connected={session.connected}
            llmConfigured={session.llmConfigured}
            messages={session.messages}
            activeFact={activeFact}
            keyMoments={keyMoments}
            winrateCurve={winrateCurve}
            analyzingMove={analyzingMove}
            reviewTask={reviewTask}
            runningToolLabel={session.runningToolLabel}
            speechSupported={speech.supported}
            autoSpeak={speech.autoSpeak}
            speakingId={speech.speakingId}
            onDismissReviewError={() => setReviewTask(null)}
            onToggleAnnotateMode={() => {
              presentation.setPresentationState(null);
              scoring.setJudgmentOpen(false);
              setAnnotateMode((v) => !v);
            }}
            onClearSelection={() => {
              setSelectedPoints([]);
              setAnnotateMode(false);
            }}
            onToggleAutoSpeak={() => speech.toggleAutoSpeak()}
            onSpeakMessage={(m) => speech.speakText(m.content, m.id)}
            onStopSpeaking={speech.stopSpeaking}
            onOpenLatestFactPresentation={presentation.handleOpenLatestFactPresentation}
            onOpenMomentSlide={presentation.handleOpenMomentSlide}
            onOpenMovePresentation={(moveNum, msg) =>
              void presentation.handleOpenMovePresentation(moveNum, msg)
            }
            onOpenMessagePresentation={(msg) =>
              void presentation.handleOpenMessagePresentation(msg)
            }
            onAskMoveWhy={() => void coachActions.handleAskMoveWhy()}
            onRequestGameSummary={() => void coachActions.handleRequestGameSummary()}
            onJumpToNode={(nodeId, demo) => {
              const nd = treeRef.current.findNodeById(nodeId);
              if (!nd) return;
              treeRef.current.goTo(nd);
              if (!studyMode) {
                setActiveView('review');
                pushAppRoute({ view: 'review', gameId, moveNum: nd.depth > 0 ? nd.depth : null });
              }
              bumpTree();
              setActiveFact(factsMapRef.current.get(nodeId)?.fact ?? null);
              if (demo) presentation.openDemoAsPresentation(demo, nd.depth);
              else {
                presentation.setPresentationState(null);
                setBoardDemo(null);
              }
            }}
            onCoachJumpToMoveNumber={(targetMove) => {
              setSpotlightCoord(null);
              presentation.setPresentationState(null);
              if (!studyMode) {
                goToMainLineMove(treeRef.current, targetMove);
                setActiveView('review');
                pushAppRoute({ view: 'review', gameId, moveNum: targetMove > 0 ? targetMove : null });
                setBoardDemo(null);
                setActiveFact(factsMapRef.current.get(treeRef.current.current.id)?.fact ?? null);
                bumpTree();
                return;
              }
              gameActions.handleJumpMoveNumber(targetMove);
            }}
            onSpotlightCoord={(coord, contextMsg) => {
              setSpotlightCoord(coord);
              if (coord && contextMsg?.nodeId && !presentation.presentationState) {
                const nd = treeRef.current.findNodeById(contextMsg.nodeId);
                if (nd && studyMode && treeRef.current.current.id !== nd.id) {
                  treeRef.current.goTo(nd);
                  bumpTree();
                } else if (nd && !studyMode && !boardDemo) {
                  setBoardDemo({ fromNodeId: nd.id, moves: [], highlights: [] });
                }
              }
            }}
            onSendQuestion={(q, label) => void coachActions.handleSendQuestion(q, label)}
          />
        )}
      </div>

      {pwa.updateAvailable && !pwa.updateDismissed && (
        <div
          role="status"
          className="fixed right-[calc(1rem+env(safe-area-inset-right))] bottom-[calc(1rem+env(safe-area-inset-bottom))] z-50 flex items-center gap-2 rounded-2xl border border-[#e3dbd0] bg-white/95 py-1.5 pr-1.5 pl-3.5 text-xs text-stone-800 shadow-lg backdrop-blur"
        >
          <span className="font-medium">发现弈灵新版本</span>
          <Button variant="primary" size="xs" onClick={pwa.applyUpdate}>
            <RefreshCw className="h-3 w-3" />
            <span>立即更新</span>
          </Button>
          <IconButton size="sm" onClick={pwa.dismissUpdate} aria-label="稍后更新">
            <X className="h-3.5 w-3.5" />
          </IconButton>
        </div>
      )}

      {toastMsg && (
        <div className="fixed bottom-[calc(1.5rem+env(safe-area-inset-bottom))] left-1/2 z-50 -translate-x-1/2 rounded-full bg-stone-900/92 px-4 py-2 text-xs font-medium text-white shadow-xl backdrop-blur">
          {toastMsg}
        </div>
      )}

      <PhotoImportModal
        open={photoModalOpen}
        onClose={() => setPhotoModalOpen(false)}
        onImportSgf={(sgf, importMode) =>
          gameActions.handleImportSgfText(sgf, importMode === 'numbered')
        }
      />

      <SgfImportModal
        open={sgfImportOpen}
        passcode={passcode}
        onClose={() => setSgfImportOpen(false)}
        onImportSgf={(sgf) => gameActions.handleImportSgfText(sgf, true)}
      />

      <NewGameDialog
        open={newGameOpen}
        currentKyu={session.profile.currentKyu}
        playerColor={playerColor}
        handicap={treeRef.current.handicap}
        onClose={() => setNewGameOpen(false)}
        onStartNewGame={gameActions.handleStartNewGame}
      />

      <SettingsDialog
        open={settingsOpen}
        passcode={passcode}
        confirmTap={confirmTap}
        showLiberties={showLiberties}
        engineReady={Boolean(engineReady)}
        hasHumanNet={Boolean(engineReady?.humanModelName)}
        isStandalone={pwa.isStandalone}
        isOffline={pwa.isOffline}
        canInstallPwa={pwa.canInstall}
        installingPwa={pwa.installing}
        updateAvailable={pwa.updateAvailable}
        benchRunning={benchRunning}
        benchProgressText={benchProgressText}
        benchReport={benchReport}
        benchError={benchError}
        benchUploadStatus={benchUploadStatus}
        benchUploadKey={benchUploadKey}
        benchUploadError={benchUploadError}
        engineSummary={
          engineReady
            ? `${engineReady.backend.toUpperCase()} · ${engineReady.humanModelName ? 'b18 + humanv0 双网' : 'b18 级位校准单网'}`
            : '加载中 / 未就绪'
        }
        onClose={() => setSettingsOpen(false)}
        onInstallPwa={() => void handleInstallPwa()}
        onApplyPwaUpdate={pwa.applyUpdate}
        onRunBenchmark={() => void handleRunBenchmark()}
        onRetryUploadBenchmark={handleRetryUploadBenchmark}
        onCopyBenchmarkJson={() => void handleCopyBenchmarkJson()}
        onChangePasscode={(val) => {
          setPasscode(val);
          try {
            localStorage.setItem('go-coach:passcode', val);
          } catch {
            // ignore
          }
        }}
        onToggleConfirmTap={setConfirmTap}
        onToggleShowLiberties={setShowLiberties}
        onEnableHumanNet={async () => {
          const engine = engineRef.current;
          if (!engine) return;
          try {
            showToast('开始下载并缓存 humanv0 真人级段位棋风网...');
            const status = await engine.init({ enableDualNet: true });
            setEngineReady(status);
            showToast(
              status.humanModelName
                ? 'humanv0 真人级段位棋风网已启用并永久缓存！'
                : '未能加载 humanv0，继续使用 KaTrain 级位校准模式',
            );
          } catch (err) {
            showToast(err instanceof Error ? err.message : 'humanv0 加载失败');
          }
        }}
        onUploadModelFile={async (slot, file) => {
          const engine = engineRef.current;
          if (!engine) return;
          try {
            showToast(`正在解析并缓存 ${file.name}...`);
            const bytes = new Uint8Array(await file.arrayBuffer());
            const status = await engine.uploadCustomModel(slot, bytes);
            setEngineReady(status);
            setEngineError(null);
            showToast('模型导入并缓存成功！');
          } catch (err) {
            showToast(err instanceof Error ? err.message : '模型解析失败');
          }
        }}
        onClearModelCache={async () => {
          await clearCachedModels();
          showToast('本地 OPFS / IndexedDB 模型缓存已清空');
        }}
      />
    </div>
  );
}
