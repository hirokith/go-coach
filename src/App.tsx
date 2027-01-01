import { type Dispatch, type SetStateAction, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowLeft,
  Moon,
  RefreshCw,
  ScrollText,
  Settings,
  Sun,
  Target,
  TrendingUp,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  type BoardDemoInstruction,
  isPlayGuidanceMode,
  type KeyMomentItem,
  type MoveFactSheet,
  type OpponentMode,
  type PlayerColor,
  type PlayGuidanceMode,
} from '../shared/types';
import { formatCompactCreditsBadge } from '../shared/credits';
import { formatStandardRankForLocale } from '../shared/i18n';
import { applyCloudLocalePreference, getActiveLocale, i18n } from './i18n';
import { AccountModal, type AccountModalTab } from './components/AccountModal';
import { AmbientLightCanvas } from './components/AmbientLightCanvas';
import { CharacterAvatar } from './components/CharacterAvatar';
import type { ReviewTaskProgress } from './components/CoachPanel';
import { GuestImportModal } from './components/GuestImportModal';
import { deriveBoardMode } from './core/boardMode';
import {
  buildDrillStateFromMistake,
  type DrillSessionState,
  type LiveMistakeSolvedBrief,
  shouldKeepLiveSolvedBrief,
} from './core/drillSession';
import { DrillsBookView } from './components/DrillsBookView';
import { EngineBootGate } from './components/EngineBootGate';
import {
  GameTableView,
  type TacticalOverlayState,
} from './components/GameTableView';
import { GamesLibraryView } from './components/GamesLibraryView';
import { HomeView } from './components/HomeView';
import { NewGameDialog } from './components/NewGameDialog';
import { PhotoImportModal } from './components/PhotoImportModal';
import { SettingsDialog } from './components/SettingsDialog';
import { BrandLogoIcon } from './components/BrandLogoIcon';
import { SgfImportModal } from './components/SgfImportModal';
import { StatsAnalysisView } from './components/StatsAnalysisView';
import { CornerFiligree } from './components/ui/GameModalShell';
import { Button, IconButton } from './components/ui/TouchControls';
import { BLACK, PASS, type StoneNumColor, WHITE } from './core/board19';
import {
  type AppRouteView,
  createGameId,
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
import { createInitialProfile } from './core/rankLadder';
import { buildFullExplanation19 } from './core/progressiveHint19';
import { buildBoardSelectionContext19 } from './core/selection19';
import {
  type BoardSetupDraft,
  buildSetupPreviewBoard19,
  countSetupDraftStones,
} from './core/setup19';
import { playStoneClack } from './core/gameSound';
import { buildMoveNumberMap19, GameTree19 } from './core/sgf';
import {
  buildTacticalOverlayFromDrill19,
  buildTacticalOverlayFromFact19,
  buildTacticalOverlayFromSlide19,
  type TacticalOverlayModel,
} from './core/tacticalOverlay19';
import {
  type ActiveScoringState,
  buildSnapshotSignature,
  deriveFinishedScoringFromTree,
  type FactCacheEntry,
  goToMainLineMove,
  hydrateTreeFromLocal,
} from './core/workbenchHelpers';
import type { WinratePoint19 } from './engine/territory19';
import { useAuth } from './hooks/useAuth';
import {
  clearLocalAccountScopedData,
  shouldAutoSyncBoardToSession,
  useCloudSync,
} from './hooks/useCloudSync';
import { type EvaluateMoveNodeFn, useCoachActions } from './hooks/useCoachActions';
import { useCoachSession } from './hooks/useCoachSession';
import { useCredits } from './hooks/useCredits';
import { getDrillSessionKey, useDrillSession } from './hooks/useDrillSession';
import { checkpoint } from './platform/diagnostics';
import { useEngineBoot } from './hooks/useEngineBoot';
import { useGamePlayActions } from './hooks/useGamePlayActions';
import { usePreferences } from './hooks/usePreferences';
import { usePresentationSlides } from './hooks/usePresentationSlides';
import { usePwa } from './hooks/usePwa';
import { useScoringAndJudgment } from './hooks/useScoringAndJudgment';
import { useSmartHint } from './hooks/useSmartHint';
import { useSpeechSynthesis } from './hooks/useSpeechSynthesis';
import { readStorageString, STORAGE_KEYS, writeStorageString } from './platform/storage';
import { useWorkbenchNavigation } from './hooks/useWorkbenchNavigation';

const INITIAL_ROUTE = resolveInitialGameRoute();

function useStableCallback<Args extends unknown[], Ret>(
  fn: (...args: Args) => Ret,
): (...args: Args) => Ret {
  const fnRef = useRef(fn);
  fnRef.current = fn;
  return useCallback((...args: Args) => fnRef.current(...args), []);
}

export default function App() {
  const { t } = useTranslation();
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
    () =>
      deriveFinishedScoringFromTree(initialHydration.tree, initialHydration.deadStoneCoords),
    [initialHydration.deadStoneCoords, initialHydration.tree],
  );
  const initialDrillState = useMemo(
    () =>
      initialHydration.hydrated && initialDrillTarget
        ? buildDrillStateFromMistake(initialDrillTarget, initialHydration.tree.current.id)
        : null,
    [initialDrillTarget, initialHydration],
  );

  const [activeView, setActiveView] = useState<AppRouteView>(INITIAL_ROUTE.view);
  const [gameId, setGameId] = useState<string>(INITIAL_ROUTE.gameId);
  const [recentGames, setRecentGames] = useState<RecentGameEntry[]>(() => loadRecentGames());
  const [mistakes, setMistakes] = useState<MistakeDrillItem[]>(initialMistakes);
  const setMobileNavOpen = useCallback((_open: boolean | ((prev: boolean) => boolean)) => {}, []);
  const [coachDrawerOpen, setCoachDrawerOpen] = useState(false);
  const [tacticalOverlay, setTacticalOverlay] = useState<TacticalOverlayState | null>(null);
  const [liveSolvedBrief, setLiveSolvedBrief] = useState<LiveMistakeSolvedBrief | null>(null);
  const [playerColor, setPlayerColor] = useState<PlayerColor>(initialHydration.playerColor);
  const [opponentMode, setOpponentMode] = useState<OpponentMode>(initialHydration.opponentMode);
  const [setupDraft, setSetupDraft] = useState<BoardSetupDraft | null>(null);
  const [boardVersion, setBoardVersion] = useState(0);
  const [annotateMode, setAnnotateMode] = useState(false);
  const [selectedPoints, setSelectedPoints] = useState<number[]>([]);
  const [aiThinking, setAiThinking] = useState(false);
  const [analyzingCount, setAnalyzingCount] = useState(0);
  const analyzingMove = analyzingCount > 0;
  const setAnalyzingMove: Dispatch<SetStateAction<boolean>> = useCallback((action) => {
    setAnalyzingCount((prev) => {
      const next = typeof action === 'function' ? action(prev > 0) : action;
      return next ? Math.max(1, prev) : Math.max(0, prev - 1);
    });
  }, []);
  const beginAnalyzing = useCallback((delayMs = 0): (() => void) => {
    let finished = false;
    let started = false;
    let timer: number | null = null;
    if (delayMs > 0) {
      timer = window.setTimeout(() => {
        timer = null;
        if (finished) return;
        started = true;
        setAnalyzingCount((c) => c + 1);
      }, delayMs);
    } else {
      started = true;
      setAnalyzingCount((c) => c + 1);
    }
    return () => {
      if (finished) return;
      finished = true;
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      if (started) {
        setAnalyzingCount((c) => Math.max(0, c - 1));
      }
    };
  }, []);
  const [reviewTask, setReviewTask] = useState<ReviewTaskProgress | null>(null);
  const [activeFact, setActiveFact] = useState<MoveFactSheet | null>(null);
  const [keyMoments, setKeyMoments] = useState<KeyMomentItem[]>([]);
  const [winrateCurve, setWinrateCurve] = useState<WinratePoint19[]>([]);
  const [boardDemo, setBoardDemo] = useState<BoardDemoInstruction | null>(null);
  const [spotlightCoord, setSpotlightCoord] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [openDialog, setOpenDialog] = useState<
    'new_game' | 'settings' | 'sgf_import' | 'photo_import' | 'account' | null
  >(null);
  const photoModalOpen = openDialog === 'photo_import';
  const sgfImportOpen = openDialog === 'sgf_import';
  const newGameOpen = openDialog === 'new_game';
  const settingsOpen = openDialog === 'settings';
  const accountOpen = openDialog === 'account';
  const auth = useAuth();
  const credits = useCredits(auth.user?.id ?? null, auth.user?.role === 'admin');
  const [accountTab, setAccountTab] = useState<AccountModalTab>('profile');
  const openAccountModal = useCallback((tab: AccountModalTab = 'profile') => {
    setAccountTab(tab);
    setOpenDialog('account');
  }, []);
  const canAutoSyncBoardToSessionRef = useRef(false);
  const deferredInitialSyncGameRef = useRef<string | null>(null);
  const resetActiveBoardContextRef = useRef<() => void>(() => {});
  const hasAutoPromptedAuthRef = useRef(false);
  const {
    locale,
    handleChangeLocale,
    defaultRuleset,
    handleChangeDefaultRuleset,
    playGuidanceMode,
    handleChangePlayGuidanceMode,
    themeMode,
    handleToggleTheme,
    handleChangeTheme,
    soundEnabled,
    handleToggleSound,
    handleChangeSound,
    boardPerspective,
    handleTogglePerspective,
    handleChangePerspective,
    showMoveNumbers,
    handleToggleMoveNumbers,
    handleChangeShowMoveNumbers,
    confirmTap,
    setConfirmTap,
    showLiberties,
    setShowLiberties,
    passcode,
    handleChangePasscode,
  } = usePreferences();

  const treeRef = useRef<GameTree19>(initialHydration.tree);
  const aiInFlightNodeIdRef = useRef<string | null>(null);
  const aiEpochRef = useRef(0);
  const gameEpochRef = useRef(0);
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
      ? new Map([
          [
            INITIAL_ROUTE.gameId,
            buildSnapshotSignature({
              sgf: initialHydration.sgf,
              playerColor: initialHydration.playerColor,
              opponentMode: initialHydration.opponentMode,
              cursorDepth: initialHydration.tree.current.depth,
            }),
          ],
        ])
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
  const opponentModeRef = useRef<OpponentMode>(initialHydration.opponentMode);
  opponentModeRef.current = opponentMode;
  const setupDraftRef = useRef<BoardSetupDraft | null>(setupDraft);
  setupDraftRef.current = setupDraft;

  // 解耦 Hook 间单向回调的 ref 桥
  const evaluateMoveNodeRef = useRef<EvaluateMoveNodeFn | null>(null);
  const onBoardDemoRef = useRef<(demo: BoardDemoInstruction, fallbackMoveNum?: number) => void>(
    () => {},
  );
  const onAnalyzeVariationToolRef = useRef<
    (args: { fromNodeId: string; moves: string[]; reason?: string }) => Promise<unknown>
  >(async () => ({ error: i18n.getFixedT(getActiveLocale())('hookErrors.engineNotReady') }));
  const clearPresentationRef = useRef<() => void>(() => {});
  const prevLocaleRef = useRef(locale);
  useEffect(() => {
    if (prevLocaleRef.current === locale) return;
    prevLocaleRef.current = locale;
    factsMapRef.current.clear();
    setActiveFact(null);
    clearPresentationRef.current();
    setTacticalOverlay(null);
  }, [locale]);
  const dismissedMistakeNodeIdsRef = useRef<Set<string>>(new Set());
  const lastAutoReviewKeyRef = useRef<string | null>(null);
  const drillStateRef = useRef<DrillSessionState | null>(initialDrillState);
  const setDrillStateRef = useRef<(next: DrillSessionState | null) => void>(() => {});
  const startLiveMistakeRef = useRef<
    (args: { mistakeNodeId: string; parentNodeId: string; fact: MoveFactSheet }) => void
  >(() => {});
  const revealOverlayRef = useRef<(ds: DrillSessionState) => void>(() => {});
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
    setTacticalOverlay(null);
    setLiveSolvedBrief(null);
    setBoardDemo(null);
    setSpotlightCoord(null);
    setSelectedPoints([]);
    setAnnotateMode(false);
  }, []);
  const showTacticalOverlay = useCallback(
    (
      model: TacticalOverlayModel,
      meta?: {
        sourceNodeId?: string;
        sourceFact?: MoveFactSheet;
        keepPresentation?: boolean;
        drillSessionKey?: string;
        drillSyncedState?: DrillSessionState;
      },
    ) => {
      if (!meta?.keepPresentation) {
        clearPresentationRef.current();
      }
      setLiveSolvedBrief(null);
      setSpotlightCoord(null);
      setBoardDemo(null);
      setAnnotateMode(false);
      setTacticalOverlay((prev) => {
        const keepActiveOption =
          prev &&
          prev.model.id === model.id &&
          model.options.some((o) => o.id === prev.activeOptionId);
        return {
          model,
          activeOptionId: keepActiveOption ? prev.activeOptionId : model.defaultOptionId,
          highlightedStep: null,
          ...(meta?.sourceNodeId ? { sourceNodeId: meta.sourceNodeId } : {}),
          ...(meta?.sourceFact ? { sourceFact: meta.sourceFact } : {}),
          ...(meta?.drillSessionKey ? { drillSessionKey: meta.drillSessionKey } : {}),
          ...(meta?.drillSyncedState ? { drillSyncedState: meta.drillSyncedState } : {}),
        };
      });
      if (typeof window !== 'undefined' && window.innerWidth < 1024) {
        setCoachDrawerOpen(false);
      }
    },
    [],
  );
  const handleSnapshotSaved = useCallback((id: string, sgf: string) => {
    lastSavedSgfRef.current.set(
      id,
      buildSnapshotSignature({
        sgf,
        playerColor: playerColorRef.current,
        opponentMode: opponentModeRef.current,
        cursorDepth: treeRef.current.current.depth,
      }),
    );
  }, []);
  const getCurrentGameTitle = useCallback(
    (isReview: boolean, kyu: number) =>
      isReview
        ? treeRef.current.info.EV || treeRef.current.info.GN || t('game.studyTitle')
        : opponentModeRef.current === 'human'
          ? treeRef.current.info.EV || treeRef.current.info.GN || t('game.humanPlayingTitle')
          : t('game.aiPlayingTitle', { rank: formatStandardRankForLocale(kyu, locale) }),
    [locale, t],
  );

  const speech = useSpeechSynthesis(false, locale);
  const pwa = usePwa();

  const {
    engineRef,
    engineReady,
    engineError,
    bootProgress,
    bootRetrying,
    dualEngineReady,
    startDualEngineBoot,
    handleUploadModelFile,
    handleEnableHumanNet,
    handleClearModelCache,
  } = useEngineBoot({ showToast });

  useEffect(() => {
    document.documentElement.classList.toggle('workbench-locked', dualEngineReady && isWorkbenchView);
    if (!isWorkbenchView) {
      setCoachDrawerOpen(false);
    }
    return () => {
      document.documentElement.classList.remove('workbench-locked');
    };
  }, [dualEngineReady, isWorkbenchView]);

  // 首次访问自动弹出一次邮箱登录窗（关闭后记录在本地，不再打扰游客下棋）
  useEffect(() => {
    if (hasAutoPromptedAuthRef.current || !dualEngineReady || auth.loading) return;
    if (auth.user || readStorageString(STORAGE_KEYS.authPromptDismissed, '') === '1') {
      hasAutoPromptedAuthRef.current = true;
      return;
    }
    if (!auth.authEnabled) return;
    hasAutoPromptedAuthRef.current = true;
    setOpenDialog((prev) => prev ?? 'account');
  }, [dualEngineReady, auth.loading, auth.authEnabled, auth.user]);

  const handleInstallPwa = useCallback(async () => {
    const outcome = await pwa.installApp();
    if (outcome === 'installed') showToast(t('game.toastInstalled'));
    else if (outcome === 'canceled') showToast(t('game.toastInstallCanceled'));
    else if (outcome === 'error') showToast(t('game.toastInstallError'));
  }, [pwa, showToast, t]);

  const session = useCoachSession({
    gameId,
    passcode,
    authSessionKey: auth.accountSessionKey,
    playerDisplayName: auth.displayName,
    onCreditsUpdated: credits.applyRealtimeBalance,
    onSocketReadyForGame: (readyGameId) => {
      // 身份加载或账号归属未确认（auth.loading / 拉取云端 / 待游客导入确认）时，暂缓自动向 DO 发送旧棋谱
      if (!canAutoSyncBoardToSessionRef.current) {
        deferredInitialSyncGameRef.current = readyGameId;
        return;
      }
      deferredInitialSyncGameRef.current = null;
      if (
        pendingInitialSyncGameRef.current === readyGameId ||
        treeRef.current.root.children.length > 0 ||
        treeRef.current.setup.length > 0
      ) {
        pendingInitialSyncGameRef.current = null;
        session.syncGame({
          sgf: treeRef.current.toSGF(),
          playerColor: playerColorRef.current,
          opponentMode: opponentModeRef.current,
          currentKyu: currentKyuRef.current,
        });
      }
    },
    onRemoteSessionHydrate: ({
      gameId: hydratedId,
      sgf,
      playerColor: remoteColor,
      opponentMode: remoteOpponentMode,
    }) => {
      if (!canAutoSyncBoardToSessionRef.current) {
        return;
      }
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
          const resolvedMode: OpponentMode =
            remoteOpponentMode === 'human' ? 'human' : opponentModeRef.current;
          treeRef.current = loaded;
          setPlayerColor(remoteColor);
          setOpponentMode(resolvedMode);
          opponentModeRef.current = resolvedMode;
          const derivedScoring = deriveFinishedScoringFromTree(loaded);
          setScoringStateRef.current(derivedScoring);
          if (derivedScoring) settledGamesRef.current.add(hydratedId);
          saveLocalGameSnapshot(hydratedId, {
            sgf,
            playerColor: remoteColor,
            opponentMode: resolvedMode,
            studyMode: activeViewRef.current === 'review',
            cursorDepth: loaded.current.depth,
            updatedAt: Date.now(),
          });
          lastSavedSgfRef.current.set(
            hydratedId,
            buildSnapshotSignature({
              sgf,
              playerColor: remoteColor,
              opponentMode: resolvedMode,
              cursorDepth: loaded.current.depth,
            }),
          );
          bumpTree();
        } catch {
          // ignore malformed remote SGF
        }
      } else if (pendingRouteJumpRef.current?.gameId === hydratedId) {
        pendingRouteJumpRef.current = null;
      }
    },
    onBoardDemo: (demo, fallbackMoveNum) => onBoardDemoRef.current(demo, fallbackMoveNum),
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
  const { syncGame, askCoach, recordOutcome, setProfile, setMessages, triggerLevelBanner } = session;

  const syncedPrefs = useMemo(
    () => ({
      themeMode,
      soundEnabled,
      boardPerspective,
      showMoveNumbers,
      locale,
      defaultRuleset,
      playGuidanceMode,
    }),
    [
      themeMode,
      soundEnabled,
      boardPerspective,
      showMoveNumbers,
      locale,
      defaultRuleset,
      playGuidanceMode,
    ],
  );
  const cloudSync = useCloudSync({
    userId: auth.user?.id ?? null,
    authEnabled: auth.authEnabled,
    profile: session.profile,
    recentGames,
    mistakes,
    prefs: syncedPrefs,
    onApplyCloudSnapshot: (snap) => {
      if (snap.resetBoardContext) {
        resetActiveBoardContextRef.current();
      }
      if (snap.profile) setProfile(snap.profile);
      setRecentGames(snap.recentGames);
      setMistakes(snap.mistakes);
      if (snap.prefs) {
        if (snap.prefs.themeMode) handleChangeTheme(snap.prefs.themeMode);
        if (typeof snap.prefs.soundEnabled === 'boolean') handleChangeSound(snap.prefs.soundEnabled);
        if (snap.prefs.boardPerspective) handleChangePerspective(snap.prefs.boardPerspective);
        if (typeof snap.prefs.showMoveNumbers === 'boolean') {
          handleChangeShowMoveNumbers(snap.prefs.showMoveNumbers);
        }
        if (snap.prefs.locale) {
          applyCloudLocalePreference(snap.prefs.locale, snap.prefs.updatedAt ?? Date.now());
        }
        if (snap.prefs.defaultRuleset) {
          handleChangeDefaultRuleset(snap.prefs.defaultRuleset);
        }
        if (isPlayGuidanceMode(snap.prefs.playGuidanceMode)) {
          handleChangePlayGuidanceMode(snap.prefs.playGuidanceMode);
        }
      }
    },
  });
  const canAutoSyncBoardToSession = shouldAutoSyncBoardToSession({
    authLoading: auth.loading,
    authEnabled: auth.authEnabled,
    userId: auth.user?.id ?? null,
    syncedUserId: cloudSync.syncedUserId,
    localDataOwner: readStorageString(STORAGE_KEYS.localDataOwner, ''),
  });
  canAutoSyncBoardToSessionRef.current = canAutoSyncBoardToSession;

  // 身份与本地归属确认后，若首屏连接曾被门控暂缓，自动恢复本次正常同步
  useEffect(() => {
    if (!canAutoSyncBoardToSession || !session.connected) return;
    if (deferredInitialSyncGameRef.current !== gameId) return;
    deferredInitialSyncGameRef.current = null;
    if (
      pendingInitialSyncGameRef.current === gameId ||
      treeRef.current.root.children.length > 0 ||
      treeRef.current.setup.length > 0
    ) {
      pendingInitialSyncGameRef.current = null;
      syncGame({
        sgf: treeRef.current.toSGF(),
        playerColor: playerColorRef.current,
        opponentMode: opponentModeRef.current,
        currentKyu: currentKyuRef.current,
      });
    }
  }, [canAutoSyncBoardToSession, session.connected, gameId, syncGame]);
  const accountCreditsBadge =
    auth.user && (credits.wallet?.isUnlimited || auth.user.isUnlimitedAi)
      ? t('game.creditsUnlimitedShort')
      : auth.user && credits.wallet
        ? formatCompactCreditsBadge(credits.wallet.availableBalance)
        : null;

  const playGuidanceModeRef = useRef<PlayGuidanceMode>(playGuidanceMode);
  playGuidanceModeRef.current = playGuidanceMode;
  const playGuidanceDisabledRef = useRef(false);

  const scoring = useScoringAndJudgment({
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
    profile: session.profile,
    triggerLevelBanner,
    setRecentGames,
    gameEpochRef,
    beginAnalyzing,
    guidanceDisabledRef: playGuidanceDisabledRef,
    setAnalyzingMove,
    onClearBoardOverlays: clearBoardOverlays,
    onSnapshotSaved: handleSnapshotSaved,
  });
  setScoringStateRef.current = scoring.setScoringState;
  setJudgmentOpenRef.current = scoring.setJudgmentOpen;

  const beginGameSwitch = useCallback(() => {
    gameEpochRef.current += 1;
    abortAiInFlight();
    engineRef.current?.cancelActiveAnalyses();
    clearBoardOverlays();
    scoring.resetJudgmentForGameSwitch();
    factsMapRef.current.clear();
    setActiveFact(null);
    setKeyMoments([]);
    setWinrateCurve([]);
    setSetupDraft(null);
    setDrillStateRef.current(null);
    setReviewTask(null);
    return gameEpochRef.current;
  }, [abortAiInFlight, clearBoardOverlays, scoring.resetJudgmentForGameSwitch]);

  const resetActiveBoardContext = useCallback(() => {
    beginGameSwitch();
    treeRef.current = new GameTree19();
    deferredInitialSyncGameRef.current = null;
    pendingInitialSyncGameRef.current = null;
    pendingRouteJumpRef.current = null;
    lastSavedSgfRef.current.clear();
    settledGamesRef.current.clear();
    scoring.setScoringState(null);
    setMessages([]);
    setPlayerColor('black');
    setOpponentMode('ai');
    const nextGameId = createGameId();
    setGameId(nextGameId);
    if (activeViewRef.current === 'play' || activeViewRef.current === 'review') {
      setActiveView('home');
      pushAppRoute({ view: 'home', gameId: nextGameId });
    }
    bumpTree();
  }, [beginGameSwitch, bumpTree, scoring.setScoringState, setMessages]);
  resetActiveBoardContextRef.current = resetActiveBoardContext;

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
  const presentationStateRef = useRef(presentation.presentationState);
  presentationStateRef.current = presentation.presentationState;
  onBoardDemoRef.current = (demo, fallbackMoveNum) => {
    if (drillStateRef.current) return;
    if (playGuidanceDisabledRef.current) return;
    presentation.openDemoAsPresentation(demo, fallbackMoveNum);
  };

  const clearDrill = useCallback(() => setDrillStateRef.current(null), []);
  const handleMoveFactReady = useCallback(
    (nodeId: string, fact: MoveFactSheet) => {
      if (
        activeViewRef.current !== 'play' ||
        studyModeRef.current ||
        playGuidanceDisabledRef.current ||
        opponentModeRef.current === 'human' ||
        setupDraftRef.current !== null ||
        scoring.scoringStateRef.current !== null ||
        drillStateRef.current ||
        dismissedMistakeNodeIdsRef.current.has(nodeId)
      ) {
        return;
      }
      const isPlayerMove =
        fact.mover === (playerColorRef.current === 'black' ? 'black' : 'white');
      const curNode = treeRef.current.current;
      if (
        isPlayerMove &&
        curNode.id === nodeId &&
        curNode.parent &&
        fact.ptLoss >= 3.5 &&
        (fact.grade === 'mistake' || fact.grade === 'blunder') &&
        fact.bestCoord !== 'PASS' &&
        fact.bestCoord !== fact.playedCoord
      ) {
        dismissedMistakeNodeIdsRef.current.add(nodeId);
        startLiveMistakeRef.current({
          mistakeNodeId: nodeId,
          parentNodeId: curNode.parent.id,
          fact,
        });
      }
    },
    [],
  );
  const coachActions = useCoachActions({
    treeRef,
    engineRef,
    engineReady,
    engineError,
    gameId,
    studyMode,
    opponentMode,
    opponentModeRef,
    playGuidanceModeRef,
    guidanceDisabledRef: playGuidanceDisabledRef,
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
    onClearDrill: clearDrill,
    setScoringState: scoring.setScoringState,
    showToast,
    bumpTree,
    onMoveFactReady: handleMoveFactReady,
    launchPresentationSlides: presentation.launchPresentationSlides,
    openDemoAsPresentation: presentation.openDemoAsPresentation,
  });
  evaluateMoveNodeRef.current = coachActions.evaluateMoveNode;
  onAnalyzeVariationToolRef.current = coachActions.handleAnalyzeVariationTool;

  const handleAdoptLiveMistakeMove = useCallback(
    (parentNodeId: string, chosenPt: number): boolean => {
      const tree = treeRef.current;
      const parentNd = tree.findNodeById(parentNodeId);
      if (!parentNd) return false;
      if (chosenPt !== PASS && !parentNd.board.isLegal(chosenPt)) {
        showToast(t('game.toastIllegalPos'));
        return false;
      }
      setTacticalOverlay(null);
      presentation.setPresentationState(null);
      tree.goTo(parentNd);
      const moverColor = tree.toPlay;
      const prevCaptures = tree.board.captures[moverColor];
      const newNode = tree.play(chosenPt);
      if (!newNode) return false;
      dismissedMistakeNodeIdsRef.current.add(newNode.id);
      const capturedDelta = Math.max(0, tree.board.captures[moverColor] - prevCaptures);
      playStoneClack(moverColor, capturedDelta);
      syncGame({
        sgf: tree.toSGF(),
        playerColor: playerColorRef.current,
        opponentMode: opponentModeRef.current,
        currentKyu: currentKyuRef.current,
      });
      bumpTree();
      void coachActions.evaluateMoveNode(newNode.id, { fast: true });
      return true;
    },
    [bumpTree, coachActions, presentation, showToast, syncGame],
  );

  const handleKeepOriginalLiveMistake = useCallback(
    (mistakeNodeId: string) => {
      dismissedMistakeNodeIdsRef.current.add(mistakeNodeId);
      setTacticalOverlay(null);
      presentation.setPresentationState(null);
      const targetNd = treeRef.current.findNodeById(mistakeNodeId);
      if (targetNd) treeRef.current.goTo(targetNd);
      bumpTree();
    },
    [bumpTree, presentation],
  );

  const onRevealOverlayStable = useStableCallback((ds: DrillSessionState) =>
    revealOverlayRef.current(ds),
  );
  const onAdoptLiveMistakeMoveStable = useStableCallback(
    (parentNodeId: string, chosenPt: number) =>
      handleAdoptLiveMistakeMove(parentNodeId, chosenPt),
  );
  const onKeepOriginalLiveMistakeStable = useStableCallback((mistakeNodeId: string) =>
    handleKeepOriginalLiveMistake(mistakeNodeId),
  );

  const drill = useDrillSession({
    initialDrillState,
    mistakes,
    setMistakes,
    treeRef,
    engineRef,
    engineReady,
    evaluateMoveNodeRef,
    gameId,
    activeView,
    studyMode,
    activeFact,
    factsMapRef,
    presentationState: presentation.presentationState,
    currentKyuRef,
    playerDisplayName: auth.displayName,
    abortAiInFlight,
    bumpTree,
    getCurrentGameTitle,
    setActiveView,
    setActiveFact,
    setPresentationState: presentation.setPresentationState,
    setBoardDemo,
    setSpotlightCoord,
    setSelectedPoints,
    setAnnotateMode,
    launchPresentationSlides: presentation.launchPresentationSlides,
    onRevealOverlay: onRevealOverlayStable,
    onAdoptLiveMistakeMove: onAdoptLiveMistakeMoveStable,
    onLiveMistakeSolved: setLiveSolvedBrief,
    onKeepOriginalLiveMistake: onKeepOriginalLiveMistakeStable,
  });
  setDrillStateRef.current = drill.setDrillState;
  drillStateRef.current = drill.drillState;
  startLiveMistakeRef.current = drill.startLiveMistakeSession;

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
    opponentMode,
    opponentModeRef,
    setOpponentMode,
    playGuidanceModeRef,
    onChangePlayGuidanceMode: handleChangePlayGuidanceMode,
    defaultRuleset,
    setupDraft,
    setSetupDraft,
    currentKyu: session.profile.currentKyu,
    currentKyuRef,
    playerDisplayName: auth.displayName,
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
    setSpotlightCoord,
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
    opponentMode,
    setOpponentMode,
    setupDraft,
    setSetupDraft,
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
    settingsOpen: settingsOpen || accountOpen,
    drillState: drill.drillState,
    setDrillState: drill.setDrillState,
    presentationState: presentation.presentationState,
    activePresentationFrameCount: presentation.activePresentationBranch?.frames.length ?? 0,
    setPresentationState: presentation.setPresentationState,
    selectPresentationStep: presentation.selectStep,
    selectPresentationSlide: presentation.selectSlide,
    scoringState: scoring.scoringState,
    setScoringState: scoring.setScoringState,
    judgmentOpen: scoring.judgmentOpen,
    setJudgmentOpen: scoring.setJudgmentOpen,
    resetJudgmentForGameSwitch: scoring.resetJudgmentForGameSwitch,
    beginGameSwitch,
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
  useEffect(() => {
    checkpoint({ view: activeView, move: currentNode.depth });
  }, [activeView, currentNode.depth]);
  const totalMainLineMoves = Math.max(0, treeRef.current.mainLine(treeRef.current.root).length - 1);

  // 实战破题简析卡派生显示：玩家落下一手、悔棋、切局或进入复盘/试改时自动收起，交棒日常坐镇条
  const visibleLiveSolvedBrief =
    !drill.drillState &&
    shouldKeepLiveSolvedBrief({
      brief: liveSolvedBrief,
      gameId,
      activeView,
      studyMode,
      currentDepth: currentNode.depth,
      isHumanVsHuman: opponentMode === 'human',
    })
      ? liveSolvedBrief
      : null;
  const boardModeState = deriveBoardMode({
    setupActive: Boolean(setupDraft),
    studyMode,
    opponentMode,
    scoringMode: scoring.scoringState?.mode ?? null,
    drillStatus: drill.drillState?.status ?? null,
    toPlay: currentBoard.toPlay,
    playerNumColor,
    aiBusy: aiThinking,
  });
  const isPlayFinished = boardModeState.isPlayFinished;
  const isPlayMatchActive = !studyMode && !isPlayFinished && playGuidanceMode === 'match';
  playGuidanceDisabledRef.current = isPlayMatchActive;
  const isCountingConfirm = boardModeState.isCountingConfirm;
  const moveNumbers = useMemo(
    () => (showMoveNumbers ? buildMoveNumberMap19(currentNode) : null),
    [currentNode, showMoveNumbers],
  );
  // 只在 AI 停的那一手仍是当前手时展示；玩家继续落子、悔棋或终局后自然消失
  const aiPassNotice =
    !studyMode && !isPlayFinished && gameActions.aiPassNotice?.nodeId === currentNode.id
      ? gameActions.aiPassNotice
      : null;
  const setupPreviewBoard = useMemo(
    () => (setupDraft ? buildSetupPreviewBoard19(setupDraft) : null),
    [setupDraft],
  );
  const setupStoneCounts = useMemo(
    () => (setupDraft ? countSetupDraftStones(setupDraft.stones) : { black: 0, white: 0 }),
    [setupDraft],
  );
  const canHumanPlayNow = boardModeState.canHumanPlay;

  const liveSelectionContext = useMemo(
    () =>
      selectedPoints.length > 0
        ? buildBoardSelectionContext19(currentBoard, selectedPoints, { locale })
        : null,
    [boardVersion, currentBoard, selectedPoints, locale],
  );

  const { evaluateMoveNode } = coachActions;

  // 将所有 PresentationSlide（教练评语第X手、工具演示、关键失误跳转）统一升级为棋盘静态数字透视，
  // 保留 presentationState 以承接异步快评补全及多幕推演翻页，关闭浮层时一并清空。
  useEffect(() => {
    const ps = presentation.presentationState;
    if (!ps || ps.slides.length === 0) return;
    const slide = ps.slides[Math.max(0, Math.min(ps.slides.length - 1, ps.slideIdx))];
    if (!slide) return;
    const model = buildTacticalOverlayFromSlide19(slide);
    if (model) {
      showTacticalOverlay(model, { keepPresentation: true });
    }
  }, [presentation.presentationState, showTacticalOverlay]);

  const buildDrillRevealOverlayModel = useCallback((ds: DrillSessionState): TacticalOverlayModel | null => {
    const tree = treeRef.current;
    const parentNd =
      tree.findNodeById(ds.parentNodeId) ??
      tree.mainLine(tree.root)[Math.max(0, ds.mistakeMoveNum - 1)] ??
      tree.current;
    const explanation =
      ds.explanation ??
      buildFullExplanation19({
        moveNum: ds.mistakeMoveNum,
        playedCoord: ds.playedCoord,
        expectedCoord: ds.expectedCoord,
        ptLoss: ds.ptLoss,
        gradeLabelZh: ds.gradeLabelZh,
        fact: ds.factSheet,
        noteZh: ds.noteZh,
        tacticalTags: ds.tacticalTags,
      });
    if (ds.factSheet && ds.mode === 'live_mistake') {
      const fromFact = buildTacticalOverlayFromFact19({
        id: `reveal_live_${ds.mistakeGameId}_${ds.mistakeMoveNum}`,
        source: 'mistake_alert',
        baseBoard: parentNd.board,
        fact: ds.factSheet,
        explanation,
      });
      if (fromFact) return fromFact;
    }
    return buildTacticalOverlayFromDrill19({
      baseBoard: parentNd.board,
      drill: { ...ds, explanation },
    });
  }, []);

  // 满 7 遍揭晓正解答案与完整原因说明（统一支持对弈实时错手试改与错题闯关）
  revealOverlayRef.current = (ds: DrillSessionState) => {
    const model = buildDrillRevealOverlayModel(ds);
    const sessionKey = getDrillSessionKey(ds);
    if (model) {
      showTacticalOverlay(model, {
        ...(ds.mistakeNodeId ? { sourceNodeId: ds.mistakeNodeId } : {}),
        ...(ds.factSheet ? { sourceFact: ds.factSheet } : {}),
        ...(sessionKey ? { drillSessionKey: sessionKey, drillSyncedState: ds } : {}),
      });
    }
  };

  // 迟到深算完成后原地刷新当前同一题仍打开的揭晓/正解浮层，不重开已关闭浮层、不打断其他推演、不串题
  useEffect(() => {
    const ds = drill.drillState;
    if (!ds || ds.status !== 'revealed') return;
    if (presentationStateRef.current) return;
    const sessionKey = getDrillSessionKey(ds);
    if (!sessionKey) return;
    setTacticalOverlay((prev) => {
      if (!prev || prev.drillSessionKey !== sessionKey) return prev;
      if (prev.drillSyncedState === ds) return prev;
      const model = buildDrillRevealOverlayModel(ds);
      if (!model) return prev;
      const keepActiveOption = model.options.some((o) => o.id === prev.activeOptionId);
      return {
        ...prev,
        model,
        activeOptionId: keepActiveOption ? prev.activeOptionId : model.defaultOptionId,
        highlightedStep: null,
        ...(ds.mistakeNodeId ? { sourceNodeId: ds.mistakeNodeId } : {}),
        ...(ds.factSheet ? { sourceFact: ds.factSheet } : {}),
        drillSessionKey: sessionKey,
        drillSyncedState: ds,
      };
    });
  }, [buildDrillRevealOverlayModel, drill.drillState]);

  // 复盘模式下切换手数，自动在棋盘闪烁该手最佳推荐点并展示 1..5 静态数字变化对比
  useEffect(() => {
    if (
      !isWorkbenchView ||
      !studyMode ||
      setupDraft ||
      drill.drillState ||
      annotateMode
    ) {
      return;
    }
    const tree = treeRef.current;
    const node = tree.current;
    if (node.depth === 0 || node.isPass || !node.parent) {
      lastAutoReviewKeyRef.current = null;
      return;
    }
    const viewKey = `${gameId}:${node.id}`;
    if (lastAutoReviewKeyRef.current === viewKey) return;

    const cached = factsMapRef.current.get(node.id);
    if (cached) {
      lastAutoReviewKeyRef.current = viewKey;
      const fact = cached.fact;
      if (fact.bestCoord !== 'PASS' && fact.bestCoord !== fact.playedCoord && fact.ptLoss >= 1.0) {
        const model = buildTacticalOverlayFromFact19({
          id: `rev_${node.id}`,
          source: 'review_fact',
          baseBoard: node.parent.board,
          fact,
        });
        if (model) {
          setActiveFact(fact);
          showTacticalOverlay(model, { sourceNodeId: node.id, sourceFact: fact });
        }
      }
      return;
    }

    if (!engineReady) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void evaluateMoveNode(node.id, { fast: true, recordMistake: false }).then((fact) => {
        if (
          cancelled ||
          !fact ||
          treeRef.current !== tree ||
          treeRef.current.current !== node ||
          !node.parent
        ) {
          return;
        }
        lastAutoReviewKeyRef.current = viewKey;
        if (fact.bestCoord !== 'PASS' && fact.bestCoord !== fact.playedCoord && fact.ptLoss >= 1.5) {
          const model = buildTacticalOverlayFromFact19({
            id: `rev_${node.id}`,
            source: 'review_fact',
            baseBoard: node.parent.board,
            fact,
          });
          if (model) {
            setActiveFact(fact);
            showTacticalOverlay(model, { sourceNodeId: node.id, sourceFact: fact });
          }
        }
      });
    }, 260);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    annotateMode,
    boardVersion,
    drill.drillState,
    engineReady,
    evaluateMoveNode,
    gameId,
    isWorkbenchView,
    setupDraft,
    showTacticalOverlay,
    studyMode,
  ]);

  const { hintLoading, cancelSmartHint, handleSmartHint, handleOpenCurrentReviewOverlay } = useSmartHint({
    engineRef,
    treeRef,
    factsMapRef,
    gameEpochRef,
    engineReady,
    activeFact,
    canHumanPlayNow,
    studyMode,
    guidanceDisabledRef: playGuidanceDisabledRef,
    tacticalOverlay,
    setTacticalOverlay,
    setActiveFact,
    evaluateMoveNode,
    showTacticalOverlay,
    showToast,
  });

  // 局中切换至「对战模式」时，取消在途快评/支招/形势分析并清除残留引导；若正在实时错手试改则回到原实战手以放行 AI 正常应手
  const prevPlayGuidanceModeRef = useRef<PlayGuidanceMode>(playGuidanceMode);
  useEffect(() => {
    const prev = prevPlayGuidanceModeRef.current;
    prevPlayGuidanceModeRef.current = playGuidanceMode;
    if (prev === playGuidanceMode || !isPlayMatchActive) return;
    gameActions.cancelPlayEvaluation();
    coachActions.cancelActiveCoachActions();
    cancelSmartHint();
    scoring.resetJudgmentForGameSwitch();
    setActiveFact(null);
    setTacticalOverlay(null);
    clearPresentationRef.current();
    setBoardDemo(null);
    setSpotlightCoord(null);
    setAnnotateMode(false);
    setSelectedPoints([]);
    setCoachDrawerOpen(false);
    setLiveSolvedBrief(null);
    if (drillStateRef.current?.mode === 'live_mistake') {
      const mistakeNodeId = drillStateRef.current.mistakeNodeId ?? treeRef.current.current.id;
      drill.setDrillState(null);
      handleKeepOriginalLiveMistake(mistakeNodeId);
    }
  }, [
    cancelSmartHint,
    coachActions.cancelActiveCoachActions,
    drill,
    gameActions.cancelPlayEvaluation,
    handleKeepOriginalLiveMistake,
    isPlayMatchActive,
    playGuidanceMode,
    scoring.resetJudgmentForGameSwitch,
  ]);

  const handleSelectTacticalOption = useCallback((optionId: string) => {
    setTacticalOverlay((prev) =>
      prev ? { ...prev, activeOptionId: optionId, highlightedStep: null } : null,
    );
  }, []);

  const handleHighlightTacticalStep = useCallback((step: number | null) => {
    setTacticalOverlay((prev) => (prev ? { ...prev, highlightedStep: step } : null));
  }, []);

  const handleCommitTacticalMove = useStableCallback((pt: number) => {
    setTacticalOverlay(null);
    gameActions.handlePlayPoint(pt);
  });

  const handleUndoAndPlayBest = useStableCallback((bestPt: number) => {
    if (drill.drillState?.mode === 'live_mistake') {
      if (handleAdoptLiveMistakeMove(drill.drillState.parentNodeId, bestPt)) {
        drill.setDrillState(null);
        setLiveSolvedBrief(null);
      }
      return;
    }
    setTacticalOverlay(null);
    setLiveSolvedBrief(null);
    gameActions.handleUndo();
    window.setTimeout(() => {
      gameActions.handlePlayPoint(bestPt);
    }, 60);
  });

  const handleCloseTacticalOverlay = useStableCallback(() => {
    if (drill.drillState?.mode === 'live_mistake' && drill.drillState.status === 'revealed') {
      drill.handleKeepOriginalLiveMove();
      return;
    }
    setTacticalOverlay(null);
    presentation.setPresentationState(null);
  });

  const handleDismissJudgment = useCallback(() => {
    scoring.setJudgmentOpen(false);
  }, [scoring.setJudgmentOpen]);

  const handlePlayPointStable = useStableCallback((p: number) => {
    gameActions.handlePlayPoint(p);
  });

  const handleChangeSelectedPoints = useCallback(
    (pts: number[]) => {
      presentation.setPresentationState(null);
      setTacticalOverlay(null);
      setBoardDemo(null);
      setSelectedPoints(pts);
    },
    [presentation.setPresentationState],
  );

  const handleExitAnnotateMode = useStableCallback(() => {
    setAnnotateMode(false);
    if (selectedPoints.length > 0) {
      setCoachDrawerOpen(true);
    }
  });

  const handleExitDemoPreview = useCallback(() => {
    presentation.setPresentationState(null);
    setTacticalOverlay(null);
    setBoardDemo(null);
    setSpotlightCoord(null);
  }, [presentation.setPresentationState]);

  const handleDrillRevealOverlay = useCallback(() => {
    drill.handleDrillReveal();
  }, [drill]);

  const handleDrillPlaySolutionOverlay = useCallback(() => {
    const ds = drill.drillState;
    if (!ds) return;
    const model = buildDrillRevealOverlayModel(ds);
    const sessionKey = getDrillSessionKey(ds);
    if (model) {
      showTacticalOverlay(model, {
        ...(ds.mistakeNodeId ? { sourceNodeId: ds.mistakeNodeId } : {}),
        ...(ds.factSheet ? { sourceFact: ds.factSheet } : {}),
        ...(sessionKey ? { drillSessionKey: sessionKey, drillSyncedState: ds } : {}),
      });
    } else {
      drill.handleDrillPlaySolution();
    }
  }, [buildDrillRevealOverlayModel, drill, showTacticalOverlay]);

  const handleDrillRetryWrapped = useCallback(() => {
    setTacticalOverlay(null);
    presentation.setPresentationState(null);
    drill.handleDrillRetry();
  }, [drill, presentation]);

  const handleReturnFromDrillWrapped = useCallback(() => {
    setTacticalOverlay(null);
    presentation.setPresentationState(null);
    drill.handleReturnFromDrill();
  }, [drill, presentation]);

  const handlePracticeActiveTacticalMove = useCallback(() => {
    const sourceFact = tacticalOverlay?.sourceFact;
    const sourceNodeId = tacticalOverlay?.sourceNodeId;
    setTacticalOverlay(null);
    presentation.setPresentationState(null);
    if (sourceFact) {
      drill.handleStartDrill({ ...(sourceNodeId ? { nodeId: sourceNodeId } : {}), fact: sourceFact });
    } else {
      drill.handleStartDrill();
    }
  }, [drill, presentation, tacticalOverlay]);

  const renderVenueHeader = (title: string) => (
    <header className="mx-auto w-full max-w-6xl px-4 pt-[calc(0.875rem+var(--app-safe-top))] sm:px-7">
      <div className="go-lacquer-frame relative flex flex-wrap items-center justify-between gap-2 rounded-lg px-4 py-2.5">
        <CornerFiligree />
        <div className="flex items-center gap-2.5">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => nav.openStandalonePage('home')}
            className="go-font-display gap-1 px-2 text-[var(--go-text-2)] hover:text-[var(--go-accent-text)]"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>{t('nav.home')}</span>
          </Button>
          <span className="h-4 w-px bg-[var(--go-line)]" aria-hidden="true" />
          <BrandLogoIcon className="h-7 w-7 shrink-0" />
          <h1 className="go-font-brush text-2xl leading-none tracking-wider text-[var(--go-text-1)]">
            {title}
          </h1>
        </div>

        <nav className="flex items-center gap-1" aria-label={t('game.venueNavAria')}>
          <Button
            variant={activeView === 'games' ? 'warm' : 'ghost'}
            size="sm"
            onClick={() => nav.openStandalonePage('games')}
            className="gap-1"
          >
            <ScrollText className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{t('nav.games')}</span>
          </Button>
          <Button
            variant={activeView === 'drills' ? 'warm' : 'ghost'}
            size="sm"
            onClick={() => nav.openStandalonePage('drills')}
            className="gap-1"
          >
            <Target className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{t('nav.drills')}</span>
          </Button>
          <Button
            variant={activeView === 'stats' ? 'warm' : 'ghost'}
            size="sm"
            onClick={() => nav.openStandalonePage('stats')}
            className="gap-1"
          >
            <TrendingUp className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{t('nav.stats')}</span>
          </Button>
          <span className="mx-0.5 hidden h-4 w-px bg-[var(--go-line)] sm:block" aria-hidden="true" />
          <IconButton
            size="md"
            onClick={handleToggleTheme}
            aria-label={t('nav.themeToggle')}
          >
            {themeMode === 'night' ? (
              <Sun className="h-4 w-4 text-[var(--go-accent)]" />
            ) : (
              <Moon className="h-4 w-4 text-[var(--go-accent)]" />
            )}
          </IconButton>
          <IconButton
            size="md"
            onClick={handleToggleSound}
            aria-label={t('nav.soundToggle')}
          >
            {soundEnabled ? (
              <Volume2 className="h-4 w-4 text-[var(--go-accent)]" />
            ) : (
              <VolumeX className="h-4 w-4" />
            )}
          </IconButton>
          <IconButton
            size="md"
            onClick={() => setOpenDialog('settings')}
            aria-label={t('nav.settings')}
          >
            <Settings className="h-4 w-4" />
          </IconButton>
          <button
            type="button"
            onClick={() => openAccountModal('profile')}
            aria-label={auth.user ? `${t('nav.account')}: ${auth.displayName}` : t('nav.login')}
            className="go-font-display inline-flex min-h-9 items-center gap-1.5 rounded-full border border-[var(--go-line-strong)] bg-[var(--go-surface-2)]/85 py-1 pr-2.5 pl-1 text-xs font-semibold text-[var(--go-text-1)] transition hover:border-[var(--go-accent-border)] hover:text-[var(--go-accent-text)]"
          >
            <CharacterAvatar
              character="hikaru"
              size="xs"
              customAvatarUrl={auth.avatarUrl}
              decorative
            />
            <span className="max-w-[72px] truncate">
              {auth.user ? auth.displayName : t('nav.login')}
            </span>
            {auth.user && accountCreditsBadge && (
              <span className="rounded-full bg-[var(--go-accent-soft)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--go-accent-text)] tabular-nums">
                {accountCreditsBadge}
              </span>
            )}
          </button>
        </nav>
      </div>
    </header>
  );

  if (!dualEngineReady) {
    return (
      <div className="relative flex min-h-full flex-col bg-transparent text-[var(--go-text-1)]">
        <AmbientLightCanvas theme={themeMode} />
        <EngineBootGate
          progress={bootProgress}
          error={engineError}
          retrying={bootRetrying}
          onRetry={() => void startDualEngineBoot(true)}
        />
      </div>
    );
  }

  return (
    <div
      className={[
        'relative flex min-h-full flex-col bg-transparent text-[var(--go-text-1)]',
        isWorkbenchView ? 'lg:h-full lg:min-h-0 lg:max-h-full lg:overflow-hidden' : '',
      ].join(' ')}
    >
      <AmbientLightCanvas theme={themeMode} />

      <div
        className={[
          'relative z-10 flex min-w-0 flex-1 flex-col pr-[var(--app-safe-right)] pl-[var(--app-safe-left)]',
          isWorkbenchView
            ? 'min-h-0 lg:h-full lg:overflow-hidden'
            : 'pb-[var(--app-safe-bottom)]',
        ].join(' ')}
      >
        {activeView === 'home' && (
          <HomeView
            profile={session.profile}
            recentGames={recentGames}
            mistakes={mistakes}
            themeMode={themeMode}
            soundEnabled={soundEnabled}
            canInstallPwa={pwa.canInstall}
            installingPwa={pwa.installing}
            onInstallPwa={() => void handleInstallPwa()}
            onToggleTheme={handleToggleTheme}
            onToggleSound={handleToggleSound}
            onOpenSettings={() => setOpenDialog('settings')}
            defaultRuleset={defaultRuleset}
            playGuidanceMode={playGuidanceMode}
            onChangePlayGuidanceMode={handleChangePlayGuidanceMode}
            onChangeLocale={handleChangeLocale}
            accountLabel={auth.displayName}
            accountAvatarUrl={auth.avatarUrl}
            accountLoggedIn={Boolean(auth.user)}
            accountCreditsBadge={accountCreditsBadge}
            onOpenAccount={() => openAccountModal('profile')}
            onStartQuickGame={gameActions.handleStartNewGame}
            onOpenPlay={(id) => nav.openBoardRoute({ view: 'play', targetGameId: id })}
            onOpenReview={(id) => nav.openBoardRoute({ view: 'review', targetGameId: id })}
            onPracticeMistake={nav.openDrillMistake}
            onOpenPhotoImport={() => setOpenDialog('photo_import')}
            onImportSgfClick={() => setOpenDialog('sgf_import')}
            onOpenGamesLibrary={() => nav.openStandalonePage('games')}
            onOpenDrillsBook={() => nav.openStandalonePage('drills')}
            onOpenStats={() => nav.openStandalonePage('stats')}
          />
        )}

        {activeView === 'games' && (
          <>
            {renderVenueHeader(t('games.title'))}
            <GamesLibraryView
              currentGameId={gameId}
              games={recentGames}
              mistakes={mistakes}
              onOpenPlay={(id) => nav.openBoardRoute({ view: 'play', targetGameId: id })}
              onOpenReview={(id) => nav.openBoardRoute({ view: 'review', targetGameId: id })}
              onStartNewGame={() => setOpenDialog('new_game')}
              onImportSgfClick={() => setOpenDialog('sgf_import')}
              onOpenPhotoImport={() => setOpenDialog('photo_import')}
              onExportGameSgf={gameActions.handleExportSavedGameSgf}
              onCopyGameLink={async (path, label) => {
                const fullUrl = `${window.location.origin}${path}`;
                try {
                  await navigator.clipboard.writeText(fullUrl);
                  showToast(t('game.toastLinkCopiedNamed', { label }));
                } catch {
                  showToast(fullUrl);
                }
              }}
              onDeleteGame={(targetGameId) => {
                cloudSync.recordDeletedGame(targetGameId);
                gameActions.handleDeleteSavedGame(targetGameId);
              }}
            />
          </>
        )}

        {activeView === 'drills' && (
          <>
            {renderVenueHeader(t('drills.venueTitle'))}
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
                      { coord: item.playedCoord, tone: 'bad', label: t('fallbackCoach.hlActual') },
                      { coord: item.bestCoord, tone: 'good', label: t('tactical.sealSolution') },
                    ],
                  },
                })
              }
              onDeleteMistake={(id) => {
                cloudSync.recordDeletedMistake(id);
                setMistakes(deleteMistakeItem(id));
                showToast(t('game.toastMistakeDeleted'));
              }}
              onBackToBoard={() => nav.openStandalonePage('home')}
            />
          </>
        )}

        {activeView === 'stats' && (
          <>
            {renderVenueHeader(t('stats.title'))}
            <StatsAnalysisView
              profile={session.profile}
              games={recentGames}
              mistakes={mistakes}
              onStartNewGame={() => setOpenDialog('new_game')}
              onOpenDrills={() => nav.openStandalonePage('drills')}
              onPracticeMistake={nav.openDrillMistake}
              onOpenGames={() => nav.openStandalonePage('games')}
            />
          </>
        )}

        {isWorkbenchView && (
          <GameTableView
            activeView={activeView}
            gameId={gameId}
            gameTitle={getCurrentGameTitle(studyMode, session.profile.currentKyu)}
            ruleset={treeRef.current.ruleset}
            currentKyu={session.profile.currentKyu}
            onChangeKyu={gameActions.handleChangeCurrentKyu}
            studyMode={studyMode}
            opponentMode={opponentMode}
            playGuidanceMode={playGuidanceMode}
            setupDraft={setupDraft}
            setupPreviewBoard={setupPreviewBoard}
            setupStoneCounts={setupStoneCounts}
            onEnterSetupMode={gameActions.handleEnterSetupMode}
            onChangeSetupTool={gameActions.handleChangeSetupTool}
            onChangeSetupToPlay={gameActions.handleChangeSetupToPlay}
            onClearSetupStones={gameActions.handleClearSetupStones}
            onCancelSetupMode={gameActions.handleCancelSetupMode}
            onCommitSetupMode={gameActions.handleCommitSetupMode}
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
            hintCoord={null}
            hintLoading={hintLoading}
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
            tacticalOverlay={tacticalOverlay}
            onSelectTacticalOption={handleSelectTacticalOption}
            onHighlightTacticalStep={handleHighlightTacticalStep}
            onCommitTacticalMove={handleCommitTacticalMove}
            onUndoAndPlayBest={handleUndoAndPlayBest}
            onCloseTacticalOverlay={handleCloseTacticalOverlay}
            onOpenCurrentReviewOverlay={() => void handleOpenCurrentReviewOverlay()}
            presentationState={presentation.presentationState}
            activePresentationBranch={presentation.activePresentationBranch}
            activeSlideMoveNum={presentation.activeSlideMoveNum}
            onSelectSlide={presentation.selectSlide}
            onSelectStep={presentation.selectStep}
            onToggleBranch={presentation.toggleBranch}
            scoringState={scoring.scoringState}
            judgmentOpen={scoring.judgmentOpen}
            judgmentData={scoring.judgmentData}
            judgmentLoading={scoring.judgmentLoading}
            onToggleJudgment={scoring.handleToggleTerritoryJudgment}
            onDismissJudgment={handleDismissJudgment}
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
            liveSolvedBrief={visibleLiveSolvedBrief}
            onDismissLiveSolvedBrief={() => setLiveSolvedBrief(null)}
            unsolvedMistakeCount={drill.unsolvedMistakeCount}
            prevDrillMistake={drill.prevDrillMistake}
            nextDrillMistake={drill.nextDrillMistake}
            onOpenDrillMistake={nav.openDrillMistake}
            onBackToDrillsBook={() => nav.openStandalonePage('drills')}
            onDrillHint={drill.handleDrillHint}
            onDrillReveal={handleDrillRevealOverlay}
            onDrillRetry={handleDrillRetryWrapped}
            onDrillPlaySolution={handleDrillPlaySolutionOverlay}
            onReturnFromDrill={handleReturnFromDrillWrapped}
            onKeepOriginalLiveMove={drill.handleKeepOriginalLiveMove}
            onStartDrill={drill.handleStartDrill}
            onPracticeActiveTacticalMove={handlePracticeActiveTacticalMove}
            onBackHome={() => nav.openStandalonePage('home')}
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
            onImportSgfClick={() => setOpenDialog('sgf_import')}
            onOpenPhotoImport={() => setOpenDialog('photo_import')}
            onShareLink={async () => {
              try {
                await navigator.clipboard.writeText(window.location.href);
                const suffix =
                  activeView === 'review' && currentNode.depth > 0
                    ? ` (${t('common.moveNumber', { n: currentNode.depth })})`
                    : '';
                showToast(t('game.toastLinkCopied', { suffix }));
              } catch {
                showToast(
                  t('hookErrors.currentLink', {
                    url: `${window.location.pathname}${window.location.search}`,
                  }),
                );
              }
            }}
            onOpenNewGame={() => setOpenDialog('new_game')}
            onOpenSettings={() => setOpenDialog('settings')}
            onOpenAccount={() => openAccountModal('profile')}
            onOpenCredits={() => openAccountModal('credits')}
            playerDisplayName={auth.displayName}
            playerAvatarUrl={auth.avatarUrl}
            onPlayPoint={handlePlayPointStable}
            onChangeSelectedPoints={handleChangeSelectedPoints}
            onExitAnnotateMode={handleExitAnnotateMode}
            onExitDemoPreview={handleExitDemoPreview}
            onJumpMoveNumber={gameActions.handleJumpMoveNumber}
            onStepBy={gameActions.handleStepBy}
            onUndo={gameActions.handleUndo}
            onHint={() => void handleSmartHint()}
            onPass={() => void gameActions.handlePass()}
            coachDrawerOpen={coachDrawerOpen}
            onSetCoachDrawerOpen={(open) => {
              if (open && isPlayMatchActive) return;
              setCoachDrawerOpen(open);
            }}
            connected={session.connected}
            llmConfigured={session.llmConfigured}
            authRequired={session.authRequired}
            insufficientCredits={session.insufficientCredits}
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
            ttsStatusLabel={speech.ttsStatusLabel}
            onDismissReviewError={() => setReviewTask(null)}
            onToggleAnnotateMode={() => {
              if (isPlayMatchActive) return;
              if (setupDraft) {
                showToast(t('game.toastSetupFirst'));
                return;
              }
              presentation.setPresentationState(null);
              setTacticalOverlay(null);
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
                setTacticalOverlay(null);
                setBoardDemo(null);
              }
            }}
            onCoachJumpToMoveNumber={(targetMove) => {
              setSpotlightCoord(null);
              presentation.setPresentationState(null);
              setTacticalOverlay(null);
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
              if (coord && contextMsg?.nodeId && !presentation.presentationState && !tacticalOverlay) {
                const nd = treeRef.current.findNodeById(contextMsg.nodeId);
                if (nd && studyMode && treeRef.current.current.id !== nd.id) {
                  treeRef.current.goTo(nd);
                  bumpTree();
                } else if (nd && !studyMode && !boardDemo) {
                  setBoardDemo({ fromNodeId: nd.id, moves: [], highlights: [] });
                }
              }
            }}
            onSendQuestion={(q, label, qOpts) =>
              void coachActions.handleSendQuestion(q, label, qOpts)
            }
            themeMode={themeMode}
            soundEnabled={soundEnabled}
            boardPerspective={boardPerspective}
            onToggleTheme={handleToggleTheme}
            onToggleSound={handleToggleSound}
            onToggleBoardPerspective={handleTogglePerspective}
            showMoveNumbers={showMoveNumbers}
            moveNumbers={moveNumbers}
            onToggleMoveNumbers={handleToggleMoveNumbers}
            aiPassNotice={aiPassNotice}
            onDismissAiPassNotice={gameActions.dismissAiPassNotice}
          />
        )}
      </div>

      {pwa.updateAvailable && !pwa.updateDismissed && (
        <div
          role="status"
          className="go-glass-panel fixed right-[calc(1rem+env(safe-area-inset-right))] bottom-[calc(1rem+env(safe-area-inset-bottom))] z-50 flex items-center gap-2 rounded-2xl py-1.5 pr-1.5 pl-3.5 text-xs text-[var(--go-text-1)]"
        >
          <span className="font-medium">{t('game.toastNewVersion')}</span>
          <Button variant="primary" size="xs" onClick={pwa.applyUpdate}>
            <RefreshCw className="h-3 w-3" />
            <span>{t('settings.updateNow')}</span>
          </Button>
          <IconButton size="sm" onClick={pwa.dismissUpdate} aria-label={t('game.toastUpdateLater')}>
            <X className="h-3.5 w-3.5" />
          </IconButton>
        </div>
      )}

      {toastMsg && (
        <div className="go-glass-panel fixed bottom-[calc(1.5rem+env(safe-area-inset-bottom))] left-1/2 z-50 -translate-x-1/2 rounded-full border-[var(--go-accent-border)] px-4 py-2 text-xs font-medium text-[var(--go-text-1)]">
          {toastMsg}
        </div>
      )}

      <PhotoImportModal
        open={photoModalOpen}
        onClose={() => setOpenDialog(null)}
        onImportSgf={(sgf, importMode) =>
          gameActions.handleImportSgfText(sgf, importMode === 'numbered')
        }
      />

      <SgfImportModal
        open={sgfImportOpen}
        passcode={passcode}
        onClose={() => setOpenDialog(null)}
        onImportSgf={(sgf) => gameActions.handleImportSgfText(sgf, true)}
      />

      <NewGameDialog
        open={newGameOpen}
        currentKyu={session.profile.currentKyu}
        playerColor={playerColor}
        handicap={treeRef.current.handicap}
        defaultRuleset={defaultRuleset}
        playGuidanceMode={playGuidanceMode}
        onClose={() => setOpenDialog(null)}
        onStartNewGame={gameActions.handleStartNewGame}
      />

      <SettingsDialog
        open={settingsOpen}
        locale={locale}
        onChangeLocale={handleChangeLocale}
        defaultRuleset={defaultRuleset}
        onChangeDefaultRuleset={handleChangeDefaultRuleset}
        playGuidanceMode={playGuidanceMode}
        onChangePlayGuidanceMode={handleChangePlayGuidanceMode}
        passcode={passcode}
        confirmTap={confirmTap}
        showLiberties={showLiberties}
        themeMode={themeMode}
        boardPerspective={boardPerspective}
        soundEnabled={soundEnabled}
        voiceId={speech.voiceId}
        ttsStatusLabel={speech.ttsStatusLabel}
        isPreviewingVoice={speech.speakingId === 'settings_preview'}
        onChangeVoiceId={speech.supported ? speech.setVoiceId : undefined}
        onPreviewVoice={
          speech.supported
            ? () =>
                speech.speakText(
                  t('game.voicePreviewSample', { name: auth.displayName }),
                  'settings_preview',
                )
            : undefined
        }
        onStopPreviewVoice={speech.stopSpeaking}
        onChangeTheme={handleChangeTheme}
        onChangePerspective={handleChangePerspective}
        onToggleSound={handleToggleSound}
        hasHumanNet={Boolean(engineReady?.humanModelName)}
        isStandalone={pwa.isStandalone}
        isOffline={pwa.isOffline}
        canInstallPwa={pwa.canInstall}
        installingPwa={pwa.installing}
        updateAvailable={pwa.updateAvailable}
        engineSummary={
          engineReady
            ? engineReady.humanModelName
              ? t('game.engineReadyHuman')
              : t('game.engineReady')
            : t('game.enginePreparing')
        }
        onClose={() => setOpenDialog(null)}
        onInstallPwa={() => void handleInstallPwa()}
        onApplyPwaUpdate={pwa.applyUpdate}
        onChangePasscode={handleChangePasscode}
        onToggleConfirmTap={setConfirmTap}
        onToggleShowLiberties={setShowLiberties}
        onEnableHumanNet={() => void handleEnableHumanNet()}
        onUploadModelFile={(slot, file) => void handleUploadModelFile(slot, file)}
        onClearModelCache={() => void handleClearModelCache(() => setOpenDialog(null))}
      />

      <AccountModal
        open={accountOpen}
        initialTab={accountTab}
        user={auth.user}
        authEnabled={auth.authEnabled}
        turnstileSiteKey={auth.turnstileSiteKey}
        onClose={() => {
          if (!auth.user) {
            writeStorageString(STORAGE_KEYS.authPromptDismissed, '1');
          }
          setOpenDialog(null);
        }}
        onSendOtp={auth.sendEmailOtp}
        onVerifyOtp={auth.verifyEmailOtp}
        onLogout={async () => {
          cloudSync.suspendSyncForLogout();
          resetActiveBoardContext();
          clearLocalAccountScopedData();
          setRecentGames([]);
          setMistakes([]);
          setProfile(createInitialProfile(15));
          await auth.logout();
          clearLocalAccountScopedData();
        }}
        onUpdateDisplayName={auth.updateDisplayName}
        onUploadAvatar={auth.uploadAvatar}
        onResetAvatar={auth.resetAvatar}
        syncStatus={cloudSync.status}
        lastSyncedAt={cloudSync.lastSyncedAt}
        onTriggerSync={cloudSync.pushNow}
        wallet={credits.wallet}
        onRefreshWallet={credits.refreshWallet}
        onRedeemCode={credits.redeemCode}
        adminCodes={credits.adminCodes}
        onLoadAdminCodes={credits.loadAdminCodes}
        onCreateAdminCodes={credits.createAdminCodes}
        onToggleAdminCodeStatus={credits.toggleAdminCodeStatus}
      />

      <GuestImportModal
        open={Boolean(cloudSync.pendingGuestImport)}
        summary={cloudSync.pendingGuestImport}
        accountEmail={auth.user?.email ?? null}
        busy={cloudSync.importing}
        onConfirmImport={() => void cloudSync.confirmGuestImport()}
        onSkip={cloudSync.skipGuestImport}
      />
    </div>
  );
}
