import { type Dispatch, type SetStateAction, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RefreshCw, X } from 'lucide-react';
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
import type {
  FeedbackDevice,
  FeedbackViewport,
} from '../shared/feedback';
import { AccountModal, type AccountModalTab } from './components/AccountModal';
import { AmbientLightCanvas } from './components/AmbientLightCanvas';
import type { ReviewTaskProgress } from './components/CoachPanel';
import { FeedbackModal } from './components/FeedbackModal';
import { GuestImportModal } from './components/GuestImportModal';
import { VenueHeader } from './components/VenueHeader';
import { copyCurrentGameLink, copySavedGameLink } from './components/game-table/tableClipboard';
import {
  jumpCoachToMoveNumber,
  jumpCoachToTreeNode,
  spotlightCoachCoord,
} from './components/game-table/tableCoachNav';
import { deriveBoardMode } from './core/boardMode';
import {
  buildDrillStateFromMistake,
  deriveVisibleLiveSolvedBrief,
  type DrillSessionState,
} from './core/drillSession';
import { DrillsBookView } from './components/DrillsBookView';
import { EngineBootGate } from './components/EngineBootGate';
import { GameTableView } from './components/GameTableView';
import { GamesLibraryView } from './components/GamesLibraryView';
import { HomeView } from './components/HomeView';
import { NewGameDialog } from './components/NewGameDialog';
import { PhotoImportModal } from './components/PhotoImportModal';
import { SettingsDialog } from './components/SettingsDialog';
import { SgfImportModal } from './components/SgfImportModal';
import { StatsAnalysisView } from './components/StatsAnalysisView';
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
import { useAdminFeedback } from './hooks/useAdminFeedback';
import { useAuth } from './hooks/useAuth';
import { useBoardOverlay } from './hooks/useBoardOverlay';
import {
  clearLocalAccountScopedData,
  shouldAutoSyncBoardToSession,
  useCloudSync,
} from './hooks/useCloudSync';
import { type EvaluateMoveNodeFn, useCoachActions } from './hooks/useCoachActions';
import { useCoachSession } from './hooks/useCoachSession';
import { useCredits } from './hooks/useCredits';
import { getDrillSessionKey, useDrillSession } from './hooks/useDrillSession';
import { resolveFeedbackContext, useFeedback } from './hooks/useFeedback';
import { isRunningStandalone } from './pwa/pwaCore';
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
  const [playerColor, setPlayerColor] = useState<PlayerColor>(initialHydration.playerColor);
  const [opponentMode, setOpponentMode] = useState<OpponentMode>(initialHydration.opponentMode);
  const [setupDraft, setSetupDraft] = useState<BoardSetupDraft | null>(null);
  const [boardVersion, setBoardVersion] = useState(0);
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
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [openDialog, setOpenDialog] = useState<
    'new_game' | 'settings' | 'sgf_import' | 'photo_import' | 'account' | 'feedback' | null
  >(null);
  const openDialogRef = useRef(openDialog);
  openDialogRef.current = openDialog;
  const coachDrawerOpenRef = useRef(coachDrawerOpen);
  coachDrawerOpenRef.current = coachDrawerOpen;
  const feedbackCapturePendingRef = useRef(false);
  const appMountedRef = useRef(true);
  useEffect(() => {
    appMountedRef.current = true;
    return () => {
      appMountedRef.current = false;
    };
  }, []);
  const photoModalOpen = openDialog === 'photo_import';
  const sgfImportOpen = openDialog === 'sgf_import';
  const newGameOpen = openDialog === 'new_game';
  const settingsOpen = openDialog === 'settings';
  const accountOpen = openDialog === 'account';
  const feedbackOpen = openDialog === 'feedback';
  const auth = useAuth();
  const credits = useCredits(auth.user?.id ?? null, auth.user?.role === 'admin');
  const feedback = useFeedback();
  const adminFeedback = useAdminFeedback(auth.user?.id ?? null, auth.user?.role === 'admin');
  const [accountTab, setAccountTab] = useState<AccountModalTab>('profile');
  const openAccountModal = useCallback((tab: AccountModalTab = 'profile') => {
    if (feedbackCapturePendingRef.current) return;
    setAccountTab(tab);
    setOpenDialog('account');
  }, []);
  const openSettingsModal = useCallback(() => {
    if (feedbackCapturePendingRef.current) return;
    setOpenDialog('settings');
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
  const dismissedMistakeNodeIdsRef = useRef<Set<string>>(new Set());
  const lastAutoReviewKeyRef = useRef<string | null>(null);
  const drillStateRef = useRef<DrillSessionState | null>(initialDrillState);
  const setDrillStateRef = useRef<(next: DrillSessionState | null) => void>(() => {});
  const startLiveMistakeRef = useRef<
    (args: { mistakeNodeId: string; parentNodeId: string; fact: MoveFactSheet }) => void
  >(() => {});
  const revealOverlayRef = useRef<(ds: DrillSessionState) => void>(() => {});
  const setScoringStateRef = useRef<(next: ActiveScoringState | null) => void>(() => {});
  const dismissConfirmingScoringRef = useRef<() => void>(() => {});
  const cancelJudgmentRequestRef = useRef<() => void>(() => {});
  const cancelPendingPassRef = useRef<() => void>(() => {});
  const cancelManualCountingRef = useRef<() => void>(() => {});

  const handleLeaveScoringOverlay = useCallback(() => {
    dismissConfirmingScoringRef.current();
  }, []);
  const handleLeaveJudgmentOverlay = useCallback(() => {
    cancelJudgmentRequestRef.current();
  }, []);
  const handleCancelPendingPass = useCallback(() => {
    cancelPendingPassRef.current();
  }, []);
  const handleAutoCloseMobileDrawer = useCallback(() => {
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      setCoachDrawerOpen(false);
    }
  }, []);

  const boardOverlay = useBoardOverlay({
    onLeaveScoring: handleLeaveScoringOverlay,
    onLeaveJudgment: handleLeaveJudgmentOverlay,
    onAutoCloseMobileDrawer: handleAutoCloseMobileDrawer,
  });

  const prevLocaleRef = useRef(locale);
  useEffect(() => {
    if (prevLocaleRef.current === locale) return;
    prevLocaleRef.current = locale;
    factsMapRef.current.clear();
    setActiveFact(null);
    boardOverlay.close('tactical');
    boardOverlay.close('presentation');
  }, [boardOverlay.close, locale]);

  const bumpTree = useCallback(() => setBoardVersion((v) => v + 1), []);
  const abortAiInFlight = useCallback(() => {
    aiEpochRef.current += 1;
    aiInFlightNodeIdRef.current = null;
    cancelPendingPassRef.current();
    setAiThinking(false);
  }, []);
  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => setToastMsg((cur) => (cur === msg ? null : cur)), 3200);
  }, []);
  const clearBoardOverlays = boardOverlay.clearAll;
  const showTacticalOverlay = boardOverlay.openTactical;
  const handleScoringOverlayOpenChange = useCallback(
    (open: boolean) => {
      if (open) boardOverlay.openScoring();
      else boardOverlay.closeScoring();
    },
    [boardOverlay.closeScoring, boardOverlay.openScoring],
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
    onCancelPendingPass: handleCancelPendingPass,
    judgmentOpen: boardOverlay.judgmentOpen,
    onJudgmentOpenChange: boardOverlay.setJudgmentOpen,
    onScoringOverlayOpenChange: handleScoringOverlayOpenChange,
  });
  setScoringStateRef.current = scoring.setScoringState;
  dismissConfirmingScoringRef.current = scoring.dismissConfirmingScoring;
  cancelJudgmentRequestRef.current = scoring.cancelJudgmentRequest;
  cancelManualCountingRef.current = scoring.cancelManualCountingRequest;

  const effectiveScoringState = useMemo<ActiveScoringState | null>(() => {
    if (!scoring.scoringState) return null;
    const overlayVisible = boardOverlay.scoringOpen;
    if (scoring.scoringState.overlayVisible === overlayVisible) {
      return scoring.scoringState;
    }
    return { ...scoring.scoringState, overlayVisible };
  }, [boardOverlay.scoringOpen, scoring.scoringState]);

  const beginGameSwitch = useCallback(() => {
    gameEpochRef.current += 1;
    abortAiInFlight();
    cancelManualCountingRef.current();
    engineRef.current?.cancelActiveAnalyses();
    scoring.clearScoringForGameSwitch();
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
  }, [
    abortAiInFlight,
    clearBoardOverlays,
    scoring.clearScoringForGameSwitch,
    scoring.resetJudgmentForGameSwitch,
  ]);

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

  const handleBeforeLaunchSlides = useCallback((keepDrill: boolean) => {
    if (!keepDrill) setDrillStateRef.current(null);
  }, []);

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
    setBoardDemo: boardOverlay.setBoardDemo,
    setSpotlightCoord: boardOverlay.setSpotlightCoord,
    setAnnotateMode: boardOverlay.setAnnotateMode,
    onBeforeLaunch: handleBeforeLaunchSlides,
    presentationState: boardOverlay.presentationState,
    setPresentationState: boardOverlay.setPresentationState,
  });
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
    selectedPoints: boardOverlay.selectedPoints,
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
    setAnnotateMode: boardOverlay.setAnnotateMode,
    onClearDrill: clearDrill,
    setScoringState: scoring.setScoringState,
    onDismissScoringOverlay: boardOverlay.closeScoring,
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
      clearBoardOverlays();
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
    [bumpTree, clearBoardOverlays, coachActions, showToast, syncGame],
  );

  const handleKeepOriginalLiveMistake = useCallback(
    (mistakeNodeId: string) => {
      dismissedMistakeNodeIdsRef.current.add(mistakeNodeId);
      clearBoardOverlays();
      const targetNd = treeRef.current.findNodeById(mistakeNodeId);
      if (targetNd) treeRef.current.goTo(targetNd);
      bumpTree();
    },
    [bumpTree, clearBoardOverlays],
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
    setPresentationState: boardOverlay.setPresentationState,
    setBoardDemo: boardOverlay.setBoardDemo,
    setSpotlightCoord: boardOverlay.setSpotlightCoord,
    setSelectedPoints: boardOverlay.setSelectedPoints,
    setAnnotateMode: boardOverlay.setAnnotateMode,
    launchPresentationSlides: presentation.launchPresentationSlides,
    onRevealOverlay: onRevealOverlayStable,
    onAdoptLiveMistakeMove: onAdoptLiveMistakeMoveStable,
    onLiveMistakeSolved: boardOverlay.openSolvedBrief,
    onKeepOriginalLiveMistake: onKeepOriginalLiveMistakeStable,
    onClearBoardOverlays: clearBoardOverlays,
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
    openDoublePassRiskConfirm: scoring.openDoublePassRiskConfirm,
    dismissConfirmingScoring: scoring.dismissConfirmingScoring,
    onCancelPendingManualCounting: scoring.cancelManualCountingRequest,
    resetJudgmentForGameSwitch: scoring.resetJudgmentForGameSwitch,
    drillState: drill.drillState,
    setDrillState: drill.setDrillState,
    handleDrillPlayPoint: drill.handleDrillPlayPoint,
    evaluateMoveNode: coachActions.evaluateMoveNode,
    clearBoardOverlays,
    annotateMode: boardOverlay.annotateMode,
    bumpTree,
    syncGame,
    showToast,
    setActiveView,
    setGameId,
    setPlayerColor,
    setActiveFact,
    setKeyMoments,
    setWinrateCurve,
    setSpotlightCoord: boardOverlay.setSpotlightCoord,
    setMobileNavOpen,
    setReviewTask,
    setAnalyzingMove,
    setProfile,
    setMessages,
    setRecentGames,
    setMistakes,
  });
  cancelPendingPassRef.current = gameActions.cancelPassEvaluation;

  const handleCloseTacticalOverlay = useStableCallback(() => {
    if (drill.drillState?.mode === 'live_mistake' && drill.drillState.status === 'revealed') {
      drill.handleKeepOriginalLiveMove();
      return;
    }
    boardOverlay.close();
  });

  const handleDismissActiveOverlay = useStableCallback(() => {
    if (boardOverlay.kind === 'tactical') {
      handleCloseTacticalOverlay();
      return;
    }
    boardOverlay.close();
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
    settingsOpen: settingsOpen || accountOpen || sgfImportOpen || feedbackOpen,
    drillState: drill.drillState,
    setDrillState: drill.setDrillState,
    presentationState: boardOverlay.presentationState,
    activePresentationFrameCount: presentation.activePresentationBranch?.frames.length ?? 0,
    setPresentationState: boardOverlay.setPresentationState,
    selectPresentationStep: presentation.selectStep,
    selectPresentationSlide: presentation.selectSlide,
    scoringState: effectiveScoringState,
    setScoringState: scoring.setScoringState,
    judgmentOpen: boardOverlay.judgmentOpen,
    setJudgmentOpen: boardOverlay.setJudgmentOpen,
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
    setBoardDemo: boardOverlay.setBoardDemo,
    setSelectedPoints: boardOverlay.setSelectedPoints,
    setAnnotateMode: boardOverlay.setAnnotateMode,
    setMobileNavOpen,
    setReviewTask,
    setRecentGames,
    hasActiveOverlay: boardOverlay.kind !== 'none',
    onDismissActiveOverlay: handleDismissActiveOverlay,
  });

  const currentBoard = treeRef.current.board;
  const currentNode = treeRef.current.current;
  useEffect(() => {
    checkpoint({ view: activeView, move: currentNode.depth });
  }, [activeView, currentNode.depth]);
  const totalMainLineMoves = Math.max(0, treeRef.current.mainLine(treeRef.current.root).length - 1);

  const boardModeState = deriveBoardMode({
    setupActive: Boolean(setupDraft),
    studyMode,
    opponentMode,
    playGuidanceMode,
    scoringMode: scoring.scoringState?.mode ?? null,
    drillStatus: drill.drillState?.status ?? null,
    annotateMode: boardOverlay.annotateMode,
    toPlay: currentBoard.toPlay,
    playerNumColor,
    aiBusy: aiThinking,
  });
  const canCommitHintMove = boardOverlay.annotateMode
    ? deriveBoardMode({
        setupActive: Boolean(setupDraft),
        studyMode,
        opponentMode,
        playGuidanceMode,
        scoringMode: scoring.scoringState?.mode ?? null,
        drillStatus: drill.drillState?.status ?? null,
        annotateMode: false,
        toPlay: currentBoard.toPlay,
        playerNumColor,
        aiBusy: aiThinking,
      }).canHumanPlay
    : boardModeState.canHumanPlay;
  const isPlayFinished = boardModeState.isPlayFinished;
  const isPlayMatchActive = boardModeState.isPlayMatchActive;
  playGuidanceDisabledRef.current = isPlayMatchActive;
  const isCountingConfirm = boardModeState.isCountingConfirm;
  // 实战破题简析卡派生显示：唯一状态源在 boardOverlay.solvedBrief，由纯函数按局/视图/手数/模式派生
  const visibleLiveSolvedBrief = useMemo(
    () =>
      deriveVisibleLiveSolvedBrief({
        brief: boardOverlay.solvedBrief,
        hasDrill: Boolean(drill.drillState),
        isPlayMatchActive,
        gameId,
        activeView,
        studyMode,
        currentDepth: currentNode.depth,
        isHumanVsHuman: opponentMode === 'human',
      }),
    [
      activeView,
      boardOverlay.solvedBrief,
      currentNode.depth,
      drill.drillState,
      gameId,
      isPlayMatchActive,
      opponentMode,
      studyMode,
    ],
  );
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
      boardOverlay.selectedPoints.length > 0
        ? buildBoardSelectionContext19(currentBoard, boardOverlay.selectedPoints, { locale })
        : null,
    [boardOverlay.selectedPoints, boardVersion, currentBoard, locale],
  );

  const { evaluateMoveNode } = coachActions;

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
    const sessionKey = getDrillSessionKey(ds);
    if (!sessionKey) return;
    boardOverlay.syncDrillReveal({
      sessionKey,
      drillState: ds,
      buildModel: buildDrillRevealOverlayModel,
    });
  }, [boardOverlay.syncDrillReveal, buildDrillRevealOverlayModel, drill.drillState]);

  // 复盘模式下切换手数，自动在棋盘闪烁该手最佳推荐点并展示 1..5 静态数字变化对比
  useEffect(() => {
    if (
      !isWorkbenchView ||
      !studyMode ||
      setupDraft ||
      drill.drillState ||
      boardOverlay.annotateMode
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
    boardOverlay.annotateMode,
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
    canHumanPlayNow: canCommitHintMove,
    studyMode,
    guidanceDisabledRef: playGuidanceDisabledRef,
    tacticalOverlay: boardOverlay.tacticalOverlay,
    setTacticalOverlay: boardOverlay.setTacticalOverlay,
    setActiveFact,
    evaluateMoveNode,
    showTacticalOverlay,
    showToast,
  });

  // 局中切换至「对战模式」时，取消在途快评/支招/形势分析并清除残留引导（保留结算浮层）；若正在实时错手试改则回到原实战手以放行 AI 正常应手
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
    boardOverlay.clearGuidanceOverlays();
    setCoachDrawerOpen(false);
    if (drillStateRef.current?.mode === 'live_mistake') {
      const mistakeNodeId = drillStateRef.current.mistakeNodeId ?? treeRef.current.current.id;
      drill.setDrillState(null);
      handleKeepOriginalLiveMistake(mistakeNodeId);
    }
  }, [
    boardOverlay.clearGuidanceOverlays,
    cancelSmartHint,
    coachActions.cancelActiveCoachActions,
    drill,
    gameActions.cancelPlayEvaluation,
    handleKeepOriginalLiveMistake,
    isPlayMatchActive,
    playGuidanceMode,
    scoring.resetJudgmentForGameSwitch,
  ]);

  const handleSelectTacticalOption = boardOverlay.selectTacticalOption;

  const handleHighlightTacticalStep = boardOverlay.highlightTacticalStep;

  const handleCommitTacticalMove = useStableCallback((pt: number) => {
    boardOverlay.close('tactical');
    gameActions.handlePlayPoint(pt);
  });

  const handleUndoAndPlayBest = useStableCallback((bestPt: number) => {
    if (drill.drillState?.mode === 'live_mistake') {
      if (handleAdoptLiveMistakeMove(drill.drillState.parentNodeId, bestPt)) {
        drill.setDrillState(null);
        boardOverlay.clearAll();
      }
      return;
    }
    boardOverlay.clearAll();
    gameActions.handleUndo();
    window.setTimeout(() => {
      gameActions.handlePlayPoint(bestPt);
    }, 60);
  });

  const handleDismissJudgment = boardOverlay.closeJudgment;

  const handlePlayPointStable = useStableCallback((p: number) => {
    gameActions.handlePlayPoint(p);
  });

  const handleChangeSelectedPoints = boardOverlay.setSelectedPoints;

  const handleExitAnnotateMode = useStableCallback(() => {
    boardOverlay.setAnnotateMode(false);
    if (boardOverlay.selectedPoints.length > 0) {
      setCoachDrawerOpen(true);
    }
  });

  const handleExitDemoPreview = boardOverlay.clearAll;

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
    boardOverlay.clearAll();
    drill.handleDrillRetry();
  }, [boardOverlay.clearAll, drill]);

  const handleReturnFromDrillWrapped = useCallback(() => {
    boardOverlay.clearAll();
    drill.handleReturnFromDrill();
  }, [boardOverlay.clearAll, drill]);

  const handlePracticeActiveTacticalMove = useCallback(() => {
    const sourceFact = boardOverlay.tacticalOverlay?.sourceFact;
    const sourceNodeId = boardOverlay.tacticalOverlay?.sourceNodeId;
    boardOverlay.clearAll();
    if (sourceFact) {
      drill.handleStartDrill({ ...(sourceNodeId ? { nodeId: sourceNodeId } : {}), fact: sourceFact });
    } else {
      drill.handleStartDrill();
    }
  }, [boardOverlay.clearAll, boardOverlay.tacticalOverlay, drill]);

  const handleOpenFeedback = useCallback(
    (source?: 'settings' | 'settlement') => {
      if (feedbackCapturePendingRef.current) return;

      const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
      const device: FeedbackDevice =
        /iPad/.test(ua) || (/Macintosh/.test(ua) && typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1)
          ? 'ipad'
          : /iPhone/.test(ua)
            ? 'iphone'
            : /Android/.test(ua)
              ? 'android'
              : /Macintosh|Windows|Linux/i.test(ua)
                ? 'desktop'
                : 'other';

      const width = typeof window !== 'undefined' ? window.innerWidth : 1024;
      const viewport: FeedbackViewport =
        width < 640 ? 'narrow' : width < 1024 ? 'tablet' : 'desktop';

      const rawBuild = import.meta.url.match(/\/index-([\w-]+)\.js/)?.[1] ?? '0.1.0';
      const context = resolveFeedbackContext({
        source,
        activeView,
        moveDepth: currentNode.depth,
        scoringMode: scoring.scoringState?.mode ?? null,
        scoringOverlayVisible: Boolean(boardOverlay.scoringOpen),
        judgmentOpen: Boolean(boardOverlay.judgmentOpen),
        setupActive: Boolean(setupDraft),
        drillMode: drill.drillState?.mode ?? null,
        opponentMode,
        playGuidanceMode,
        locale,
        theme: themeMode,
        appMode: isRunningStandalone() ? 'standalone' : 'tab',
        device,
        viewport,
        build: rawBuild,
      });

      const isSensitiveNow = () =>
        openDialogRef.current === 'settings' ||
        openDialogRef.current === 'account' ||
        coachDrawerOpenRef.current ||
        Boolean(
          typeof document !== 'undefined' &&
            document.querySelector('[data-feedback-sensitive-surface="true"]'),
        );

      const expectedView = activeViewRef.current;
      const expectedDialog = source === 'settings' ? null : openDialogRef.current;
      const isContextStillValid = () =>
        appMountedRef.current &&
        activeViewRef.current === expectedView &&
        openDialogRef.current === expectedDialog;

      const sensitive = source === 'settings' || isSensitiveNow();

      if (source === 'settings') {
        openDialogRef.current = null;
        setOpenDialog(null);
      }

      feedbackCapturePendingRef.current = true;
      void feedback
        .openFeedback({ context, sensitive, isSensitiveNow, isContextStillValid })
        .then((shouldOpen) => {
          if (shouldOpen && isContextStillValid()) {
            setOpenDialog('feedback');
          }
        })
        .finally(() => {
          feedbackCapturePendingRef.current = false;
        });
    },
    [
      activeView,
      boardOverlay.judgmentOpen,
      boardOverlay.scoringOpen,
      currentNode.depth,
      drill.drillState?.mode,
      feedback,
      locale,
      opponentMode,
      playGuidanceMode,
      scoring.scoringState?.mode,
      setupDraft,
      themeMode,
    ],
  );

  const venueHeaderSharedProps = {
    activeView,
    themeMode,
    soundEnabled,
    authUserLoggedIn: Boolean(auth.user),
    playerDisplayName: auth.displayName,
    playerAvatarUrl: auth.avatarUrl,
    accountCreditsBadge,
    onOpenStandalonePage: nav.openStandalonePage,
    onToggleTheme: handleToggleTheme,
    onToggleSound: handleToggleSound,
    onOpenSettings: openSettingsModal,
    onOpenFeedback: () => handleOpenFeedback(),
    onOpenAccount: () => openAccountModal('profile'),
  };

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
            onOpenSettings={openSettingsModal}
            onOpenFeedback={() => handleOpenFeedback()}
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
            <VenueHeader title={t('games.title')} {...venueHeaderSharedProps} />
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
              onCopyGameLink={(path, label) => void copySavedGameLink(path, label, showToast)}
              onDeleteGame={(targetGameId) => {
                cloudSync.recordDeletedGame(targetGameId);
                gameActions.handleDeleteSavedGame(targetGameId);
              }}
            />
          </>
        )}

        {activeView === 'drills' && (
          <>
            <VenueHeader title={t('drills.venueTitle')} {...venueHeaderSharedProps} />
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
            <VenueHeader title={t('stats.title')} {...venueHeaderSharedProps} />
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
            game={{
              gameId,
              gameTitle: getCurrentGameTitle(studyMode, session.profile.currentKyu),
              ruleset: treeRef.current.ruleset,
              currentKyu: session.profile.currentKyu,
              studyMode,
              opponentMode,
              playGuidanceMode,
              playerColor,
              playerNumColor,
            }}
            player={{
              displayName: auth.displayName,
              avatarUrl: auth.avatarUrl,
            }}
            board={{
              currentBoard,
              currentDepth: currentNode.depth,
              currentMove: currentNode.move,
              currentMoveIsPass: currentNode.isPass,
              currentMoveColor: currentNode.color,
              hasChildren: currentNode.children.length > 0,
              hasParent: Boolean(currentNode.parent),
              hasSetup: treeRef.current.setup.length > 0,
              totalMainLineMoves,
              isPlayFinished,
              isCountingConfirm,
              aiThinking,
              engineReady: Boolean(engineReady),
              canHumanPlayNow,
              moveNumbers,
            }}
            boardActions={{
              onPlayPoint: handlePlayPointStable,
              onJumpMoveNumber: gameActions.handleJumpMoveNumber,
              onStepBy: gameActions.handleStepBy,
              onUndo: gameActions.handleUndo,
              onHint: () => void handleSmartHint(),
              onPass: () => void gameActions.handlePass(),
              onChangeKyu: gameActions.handleChangeCurrentKyu,
            }}
            interaction={{
              hintLoading,
              spotlightCoord: boardOverlay.spotlightCoord,
              boardDemo: boardOverlay.boardDemo,
              demoBaseBoard: boardOverlay.boardDemo?.fromNodeId
                ? (treeRef.current.findNodeById(boardOverlay.boardDemo.fromNodeId)?.board ?? null)
                : null,
              annotateMode: boardOverlay.annotateMode,
              selectedPoints: boardOverlay.selectedPoints,
              liveSelectionContext,
            }}
            interactionActions={{
              onChangeSelectedPoints: handleChangeSelectedPoints,
              onToggleAnnotateMode: () => {
                if (isPlayMatchActive) return;
                if (setupDraft) {
                  showToast(t('game.toastSetupFirst'));
                  return;
                }
                boardOverlay.toggleAnnotate();
              },
              onClearSelection: boardOverlay.clearSelection,
              onExitAnnotateMode: handleExitAnnotateMode,
              onExitDemoPreview: handleExitDemoPreview,
            }}
            setup={{
              draft: setupDraft,
              previewBoard: setupPreviewBoard,
              stoneCounts: setupStoneCounts,
            }}
            setupActions={{
              onEnter: gameActions.handleEnterSetupMode,
              onChangeTool: gameActions.handleChangeSetupTool,
              onChangeToPlay: gameActions.handleChangeSetupToPlay,
              onClearStones: gameActions.handleClearSetupStones,
              onCancel: gameActions.handleCancelSetupMode,
              onCommit: gameActions.handleCommitSetupMode,
            }}
            tacticalOverlay={boardOverlay.tacticalOverlay}
            tacticalActions={{
              onSelectOption: handleSelectTacticalOption,
              onHighlightStep: handleHighlightTacticalStep,
              onCommitMove: handleCommitTacticalMove,
              onUndoAndPlayBest: handleUndoAndPlayBest,
              onClose: handleCloseTacticalOverlay,
              onOpenCurrentReview: () => void handleOpenCurrentReviewOverlay(),
            }}
            presentation={{
              state: boardOverlay.presentationState,
              activeBranch: presentation.activePresentationBranch,
              activeSlideMoveNum: presentation.activeSlideMoveNum,
            }}
            presentationActions={{
              onSelectSlide: presentation.selectSlide,
              onSelectStep: presentation.selectStep,
              onToggleBranch: presentation.toggleBranch,
            }}
            scoring={{
              scoringState: effectiveScoringState,
              judgmentOpen: boardOverlay.judgmentOpen,
              judgmentData: scoring.judgmentData,
              judgmentLoading: scoring.judgmentLoading,
            }}
            scoringActions={{
              onToggleJudgment: scoring.handleToggleTerritoryJudgment,
              onDismissJudgment: handleDismissJudgment,
              onEnterCountingFromJudgment: () => {
                boardOverlay.closeJudgment();
                void scoring.handleOpenManualCounting();
              },
              onToggleDeadStoneChain: scoring.handleToggleDeadStoneChain,
              onConfirmManualScore: scoring.handleConfirmManualScore,
              onCancelConfirmScore: () => {
                scoring.dismissConfirmingScoring();
                boardOverlay.closeScoring();
              },
              onCloseScoringOverlay: boardOverlay.closeScoring,
              onToggleScoringOverlay: () => {
                if (boardOverlay.scoringOpen) boardOverlay.closeScoring();
                else if (scoring.scoringState) boardOverlay.openScoring();
              },
              onRequestManualCounting: () => void scoring.handleOpenManualCounting(),
              onRequestResign: scoring.handleManualResign,
            }}
            drill={{
              state: drill.drillState,
              displayBoard: drill.displayBoard,
              displayLastMove: drill.displayLastMove,
              liveSolvedBrief: visibleLiveSolvedBrief,
              unsolvedMistakeCount: drill.unsolvedMistakeCount,
              prevMistake: drill.prevDrillMistake,
              nextMistake: drill.nextDrillMistake,
            }}
            drillActions={{
              onOpenMistake: nav.openDrillMistake,
              onBackToBook: () => nav.openStandalonePage('drills'),
              onRetry: handleDrillRetryWrapped,
              onPlaySolution: handleDrillPlaySolutionOverlay,
              onReturnFromDrill: handleReturnFromDrillWrapped,
              onKeepOriginalLiveMove: drill.handleKeepOriginalLiveMove,
              onStartDrill: drill.handleStartDrill,
              onPracticeActiveTacticalMove: handlePracticeActiveTacticalMove,
              onDismissLiveSolvedBrief: boardOverlay.dismissSolvedBrief,
            }}
            coach={{
              drawerOpen: coachDrawerOpen,
              connected: session.connected,
              llmConfigured: session.llmConfigured,
              authRequired: session.authRequired,
              insufficientCredits: session.insufficientCredits,
              messages: session.messages,
              activeFact,
              keyMoments,
              winrateCurve,
              analyzingMove,
              reviewTask,
              runningToolLabel: session.runningToolLabel,
            }}
            coachActions={{
              onSetDrawerOpen: (open) => {
                if (open && (isPlayMatchActive || feedbackCapturePendingRef.current)) return;
                setCoachDrawerOpen(open);
              },
              onDismissReviewError: () => setReviewTask(null),
              onOpenLatestFactPresentation: presentation.handleOpenLatestFactPresentation,
              onOpenMomentSlide: presentation.handleOpenMomentSlide,
              onOpenMovePresentation: (moveNum, msg) =>
                void presentation.handleOpenMovePresentation(moveNum, msg),
              onOpenMessagePresentation: (msg) =>
                void presentation.handleOpenMessagePresentation(msg),
              onAskMoveWhy: () => void coachActions.handleAskMoveWhy(),
              onRequestGameSummary: () => void coachActions.handleRequestGameSummary(),
              onJumpToNode: (nodeId, demo) =>
                jumpCoachToTreeNode({
                  nodeId,
                  demo,
                  tree: treeRef.current,
                  studyMode,
                  gameId,
                  factsMap: factsMapRef.current,
                  setActiveView,
                  bumpTree,
                  setActiveFact,
                  openDemoAsPresentation: presentation.openDemoAsPresentation,
                  clearOverlay: boardOverlay.clearAll,
                }),
              onJumpToMoveNumber: (targetMove) =>
                jumpCoachToMoveNumber({
                  targetMove,
                  tree: treeRef.current,
                  studyMode,
                  gameId,
                  factsMap: factsMapRef.current,
                  setActiveView,
                  bumpTree,
                  setActiveFact,
                  clearOverlay: boardOverlay.clearAll,
                  handleJumpMoveNumber: gameActions.handleJumpMoveNumber,
                }),
              onSpotlightCoord: (coord, contextMsg) =>
                spotlightCoachCoord({
                  coord,
                  contextMsg,
                  overlayKind: boardOverlay.kind,
                  tree: treeRef.current,
                  studyMode,
                  bumpTree,
                  applySpotlight: boardOverlay.applySpotlight,
                }),
              onSendQuestion: (q, label, qOpts) =>
                void coachActions.handleSendQuestion(q, label, qOpts),
            }}
            speech={{
              supported: speech.supported,
              autoSpeak: speech.autoSpeak,
              speakingId: speech.speakingId,
              statusLabel: speech.ttsStatusLabel,
              onToggleAutoSpeak: () => speech.toggleAutoSpeak(),
              onSpeakMessage: (m) => speech.speakText(m.content, m.id),
              onStopSpeaking: speech.stopSpeaking,
            }}
            preferences={{
              themeMode,
              soundEnabled,
              boardPerspective,
              confirmTap,
              showLiberties,
              showMoveNumbers,
            }}
            preferenceActions={{
              onToggleTheme: handleToggleTheme,
              onToggleSound: handleToggleSound,
              onToggleBoardPerspective: handleTogglePerspective,
              onToggleMoveNumbers: handleToggleMoveNumbers,
            }}
            navigation={{
              onBackHome: () => nav.openStandalonePage('home'),
              onSwitchPlay: () => nav.openBoardRoute({ view: 'play', targetGameId: gameId }),
              onContinuePlay: () =>
                nav.openBoardRoute({ view: 'play', targetGameId: gameId, keepCurrentNode: true }),
              onSwitchReview: () =>
                nav.openBoardRoute({
                  view: 'review',
                  targetGameId: gameId,
                  moveNum: currentNode.depth > 0 ? currentNode.depth : null,
                }),
              onExportSgf: gameActions.handleExportCurrentSgf,
              onImportSgfClick: () => setOpenDialog('sgf_import'),
              onOpenPhotoImport: () => setOpenDialog('photo_import'),
              onShareLink: () =>
                void copyCurrentGameLink({
                  activeView,
                  moveDepth: currentNode.depth,
                  showToast,
                }),
              onOpenNewGame: () => setOpenDialog('new_game'),
              onOpenSettings: openSettingsModal,
              onOpenFeedback: () => handleOpenFeedback(),
              onOpenSettlementFeedback: () =>
                handleOpenFeedback(
                  scoring.scoringState?.mode === 'finished' ? 'settlement' : undefined,
                ),
              onOpenAccount: () => openAccountModal('profile'),
              onOpenCredits: () => openAccountModal('credits'),
            }}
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
        onOpenFeedback={() => handleOpenFeedback('settings')}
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
        adminFeedback={adminFeedback}
      />

      <FeedbackModal
        open={feedbackOpen}
        captureStatus={feedback.captureStatus}
        screenshot={feedback.screenshot}
        previewUrl={feedback.previewUrl}
        description={feedback.description}
        imageError={feedback.imageError}
        context={feedback.context}
        submitting={feedback.submitting}
        replacingImage={feedback.replacingImage}
        submitError={feedback.submitError}
        submittedReport={feedback.submittedReport}
        onClose={() => {
          feedback.closeFeedback();
          setOpenDialog(null);
        }}
        onChangeDescription={feedback.setDescription}
        onRemoveScreenshot={feedback.removeScreenshot}
        onReplaceScreenshot={(file) => void feedback.replaceScreenshot(file)}
        onSubmit={() => void feedback.submit()}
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
