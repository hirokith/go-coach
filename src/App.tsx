import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Calculator,
  Camera,
  ChevronDown,
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  Download,
  FileUp,
  Flag,
  FolderOpen,
  Home,
  Lightbulb,
  Link2,
  Play,
  Plus,
  RotateCcw,
  Scale,
  Settings,
  SkipForward,
  Sparkles,
  Swords,
  Target,
} from 'lucide-react';
import type { ChatMessageRecord } from '../shared/protocol';
import type { BoardDemoInstruction, KeyMomentItem, MoveFactSheet, PlayerColor } from '../shared/types';
import { formatStandardRank } from '../shared/types';
import { buildLocalFallbackCoachReply } from '../worker/localCoachFallback';
import { Board19Svg } from './components/Board19Svg';
import { BoardPresentationOverlay } from './components/BoardPresentationOverlay';
import { BoardScoringOverlay, type ScoringBreakdown } from './components/BoardScoringOverlay';
import { BrandLogoIcon } from './components/BrandLogoIcon';
import { CoachPanel, type ReviewTaskProgress } from './components/CoachPanel';
import { DrillsBookView } from './components/DrillsBookView';
import { GamesLibraryView } from './components/GamesLibraryView';
import { HomeView } from './components/HomeView';
import { NewGameDialog } from './components/NewGameDialog';
import { PhotoImportModal } from './components/PhotoImportModal';
import { RankBadge } from './components/RankBadge';
import { SettingsDialog } from './components/SettingsDialog';
import { BLACK, coordToPt, EMPTY, PASS, ptToCoord, type StoneNumColor, WHITE } from './core/board19';
import { buildMoveFactSheet19, selectKeyMoments19 } from './core/explain19';
import {
  type AppRouteView,
  buildAppUrl,
  createGameId,
  deleteLocalGame,
  loadLocalGameSnapshot,
  loadRecentGames,
  parseAppRoute,
  pushAppRoute,
  type RecentGameEntry,
  replaceAppRoute,
  resolveInitialGameRoute,
  saveLocalGameSnapshot,
  upsertRecentGame,
} from './core/gameRouter';
import {
  buildMistakeId,
  deleteMistakeItem,
  deleteMistakesByGame,
  loadMistakeBook,
  markMistakeSolved,
  type MistakeDrillItem,
  recordMistakeFromFact,
} from './core/mistakeBook';
import {
  buildFallbackSlideFromProse19,
  buildSlideFromBoardDemo19,
  buildSlideFromFactSheet19,
  extractProseMoveNumbers19,
  type PresentationBranchKey,
  type PresentationSlide,
} from './core/presentation19';
import { applyGameOutcomeToProfile } from './core/rankLadder';
import { buildBoardSelectionContext19 } from './core/selection19';
import { type GameNode19, GameTree19, ILLEGAL_REASON_ZH } from './core/sgf';
import { type EngineReadyStatus, KataGoClient19 } from './engine/client';
import { clearCachedModels, type ModelLoadProgress } from './engine/modelCache';
import {
  buildTerritoryJudgment19,
  estimateDeadStones19,
  shouldAiResign19,
  type TerritoryJudgment19,
  type WinratePoint19,
} from './engine/mcts19';
import { useCoachSession } from './hooks/useCoachSession';
import { useSpeechSynthesis } from './hooks/useSpeechSynthesis';

const INITIAL_ROUTE = resolveInitialGameRoute();

export interface ActiveScoringState {
  mode: 'confirming' | 'finished';
  overlayVisible: boolean;
  headlineZh: string;
  sublineZh?: string;
  deadStones: Set<number>;
  score: (ScoringBreakdown & { owner: Int8Array }) | null;
}

function deriveFinishedScoringFromTree(tree: GameTree19): ActiveScoringState | null {
  const re = (tree.info.RE ?? '').trim();
  if (!re && !tree.isOver()) return null;

  if (/^[BW]\+R$/i.test(re)) {
    const isBlack = re.toUpperCase().startsWith('B');
    return {
      mode: 'finished',
      overlayVisible: false,
      headlineZh: `${isBlack ? '黑' : '白'}中盘胜`,
      deadStones: new Set<number>(),
      score: null,
    };
  }

  const sc = tree.scoreChinese(new Set<number>());
  let headlineZh = sc.resultZh;
  if (re === '0' || /^draw$/i.test(re)) {
    headlineZh = '和棋';
  } else {
    const m = /^([BW])\+([0-9.]+)$/i.exec(re);
    if (m) {
      const isBlack = m[1]!.toUpperCase() === 'B';
      headlineZh = `${isBlack ? '黑胜' : '白胜'} ${m[2]} 目（中国规则贴 ${tree.komi} 目）`;
    }
  }

  return {
    mode: 'finished',
    overlayVisible: false,
    headlineZh,
    deadStones: new Set<number>(),
    score: { ...sc, deadCount: 0 },
  };
}

function goToMainLineMove(tree: GameTree19, moveNum: number | null | undefined): void {
  const line = tree.mainLine(tree.root);
  if (line.length === 0) return;
  if (typeof moveNum === 'number' && Number.isFinite(moveNum)) {
    const idx = Math.max(0, Math.min(line.length - 1, Math.floor(moveNum)));
    tree.goTo(line[idx]!);
  } else {
    tree.goTo(line[line.length - 1]!);
  }
}

function hydrateTreeFromLocal(
  gameId: string,
  moveNum: number | null,
  drillMistake: MistakeDrillItem | null,
): { tree: GameTree19; playerColor: PlayerColor; hydrated: boolean } {
  const snap = loadLocalGameSnapshot(gameId);
  if (snap?.sgf) {
    try {
      const loaded = GameTree19.fromSGF(snap.sgf);
      if (drillMistake) {
        goToMainLineMove(loaded, Math.max(0, drillMistake.moveNum - 1));
      } else {
        goToMainLineMove(loaded, moveNum);
      }
      return { tree: loaded, playerColor: snap.playerColor, hydrated: true };
    } catch {
      // ignore corrupted local snapshot
    }
  }
  return { tree: new GameTree19({ komi: 7.5 }), playerColor: 'black', hydrated: false };
}

function splitProseSectionForMove(fullText: string, moveNum: number): string {
  const targetRe = new RegExp(`第\\s*${moveNum}\\s*手`);
  const startMatch = targetRe.exec(fullText);
  if (!startMatch) return fullText;
  const tail = fullText.slice(startMatch.index);
  const nextMoveRe = /第\s*(\d{1,3})\s*手/g;
  let m: RegExpExecArray | null;
  while ((m = nextMoveRe.exec(tail)) !== null) {
    if (m.index > 0 && Number(m[1]) !== moveNum) {
      return tail.slice(0, m.index);
    }
  }
  return tail;
}

export interface PresentationPlaybackState {
  slides: PresentationSlide[];
  slideIdx: number;
  branchKey: PresentationBranchKey;
  step: number;
  playing: boolean;
}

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

  const [activeView, setActiveView] = useState<AppRouteView>(INITIAL_ROUTE.view);
  const [gameId, setGameId] = useState<string>(INITIAL_ROUTE.gameId);
  const [recentGames, setRecentGames] = useState<RecentGameEntry[]>(() => loadRecentGames());
  const [mistakes, setMistakes] = useState<MistakeDrillItem[]>(initialMistakes);
  const [kifuMenuOpen, setKifuMenuOpen] = useState(false);
  const kifuMenuRef = useRef<HTMLDivElement>(null);
  const [endMenuOpen, setEndMenuOpen] = useState(false);
  const endMenuRef = useRef<HTMLDivElement>(null);

  const [scoringState, setScoringState] = useState<ActiveScoringState | null>(() =>
    deriveFinishedScoringFromTree(initialHydration.tree),
  );
  const scoringStateRef = useRef<ActiveScoringState | null>(scoringState);
  scoringStateRef.current = scoringState;
  const settledGamesRef = useRef<Set<string>>(
    new Set(
      initialHydration.tree.info.RE || initialHydration.tree.isOver()
        ? [INITIAL_ROUTE.gameId]
        : [],
    ),
  );

  const pendingInitialSyncGameRef = useRef<string | null>(null);
  const pendingRouteJumpRef = useRef<{
    gameId: string;
    moveNum: number | null;
    drill: boolean;
  } | null>(
    !initialHydration.hydrated && (INITIAL_ROUTE.moveNum !== null || INITIAL_ROUTE.drill)
      ? {
          gameId: INITIAL_ROUTE.gameId,
          moveNum: INITIAL_ROUTE.moveNum,
          drill: INITIAL_ROUTE.drill,
        }
      : null,
  );

  const [passcode, setPasscode] = useState<string>(() => {
    try {
      return localStorage.getItem('go-coach:passcode') ?? '';
    } catch {
      return '';
    }
  });

  const treeRef = useRef<GameTree19>(initialHydration.tree);
  const [boardVersion, setBoardVersion] = useState(0);
  const bumpTree = useCallback(() => setBoardVersion((v) => v + 1), []);

  const [playerColor, setPlayerColor] = useState<PlayerColor>(initialHydration.playerColor);
  const studyMode = activeView === 'review';
  const isWorkbenchView = activeView === 'play' || activeView === 'review';

  const [confirmTap, setConfirmTap] = useState<boolean>(() => {
    if (typeof navigator === 'undefined') return false;
    return /iPad|Tablet|Touch/i.test(navigator.userAgent) || navigator.maxTouchPoints > 1;
  });
  const [showLiberties, setShowLiberties] = useState(false);

  const [annotateMode, setAnnotateMode] = useState(false);
  const [selectedPoints, setSelectedPoints] = useState<number[]>([]);

  const engineRef = useRef<KataGoClient19 | null>(null);
  if (!engineRef.current && typeof Worker !== 'undefined') {
    engineRef.current = new KataGoClient19();
  }
  const [engineReady, setEngineReady] = useState<EngineReadyStatus | null>(null);
  const [engineProgress, setEngineProgress] = useState<ModelLoadProgress | null>(null);
  const [engineError, setEngineError] = useState<string | null>(null);
  const [aiThinking, setAiThinking] = useState(false);
  const [analyzingMove, setAnalyzingMove] = useState(false);
  const [reviewTask, setReviewTask] = useState<ReviewTaskProgress | null>(null);

  const aiInFlightNodeIdRef = useRef<string | null>(null);
  const aiEpochRef = useRef(0);

  const abortAiInFlight = useCallback(() => {
    aiEpochRef.current += 1;
    aiInFlightNodeIdRef.current = null;
    setAiThinking(false);
  }, []);

  const factsMapRef = useRef<Map<string, { fact: MoveFactSheet; bestPrior: number; isDeep: boolean }>>(new Map());
  const [activeFact, setActiveFact] = useState<MoveFactSheet | null>(null);
  const [keyMoments, setKeyMoments] = useState<KeyMomentItem[]>([]);
  const [winrateCurve, setWinrateCurve] = useState<WinratePoint19[]>([]);
  const [boardDemo, setBoardDemo] = useState<BoardDemoInstruction | null>(null);
  const [presentationState, setPresentationState] = useState<PresentationPlaybackState | null>(null);
  const [judgmentOpen, setJudgmentOpen] = useState(false);
  const [judgmentData, setJudgmentData] = useState<TerritoryJudgment19 | null>(null);
  const [judgmentLoading, setJudgmentLoading] = useState(false);
  const judgmentCacheRef = useRef<Map<string, TerritoryJudgment19>>(new Map());
  const judgmentReqEpochRef = useRef(0);
  const [hintCoord, setHintCoord] = useState<string | null>(null);
  const [spotlightCoord, setSpotlightCoord] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const [drillState, setDrillState] = useState<{
    mistakeGameId: string;
    mistakeMoveNum: number;
    parentNodeId: string;
    expectedCoord: string;
    topCoords: string[];
    feedback: string | null;
  } | null>(() =>
    initialHydration.hydrated && initialDrillTarget
      ? {
          mistakeGameId: initialDrillTarget.gameId,
          mistakeMoveNum: initialDrillTarget.moveNum,
          parentNodeId: initialHydration.tree.current.id,
          expectedCoord: initialDrillTarget.bestCoord,
          topCoords: [initialDrillTarget.bestCoord, ...initialDrillTarget.bestPv.slice(0, 1)],
          feedback: null,
        }
      : null,
  );

  const [photoModalOpen, setPhotoModalOpen] = useState(false);
  const [newGameOpen, setNewGameOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const sgfFileInputRef = useRef<HTMLInputElement>(null);

  const studyModeRef = useRef(studyMode);
  studyModeRef.current = studyMode;
  const activeViewRef = useRef(activeView);
  activeViewRef.current = activeView;
  const mistakesRef = useRef(mistakes);
  mistakesRef.current = mistakes;
  const keyMomentsRef = useRef(keyMoments);
  keyMomentsRef.current = keyMoments;

  const speech = useSpeechSynthesis(false);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => setToastMsg((cur) => (cur === msg ? null : cur)), 3200);
  }, []);

  const launchPresentationSlides = useCallback(
    (slides: PresentationSlide[], initialIdx = 0) => {
      if (slides.length === 0) return;
      const safeIdx = Math.max(0, Math.min(slides.length - 1, initialIdx));
      const slide = slides[safeIdx]!;
      const defaultBr =
        slide.branches.find((b) => b.key === slide.defaultBranchKey) ?? slide.branches[0]!;
      setDrillState(null);
      setBoardDemo(null);
      setSpotlightCoord(null);
      setAnnotateMode(false);
      setJudgmentOpen(false);
      setScoringState((prev) =>
        prev ? (prev.mode === 'finished' ? { ...prev, overlayVisible: false } : null) : null,
      );
      setPresentationState({
        slides,
        slideIdx: safeIdx,
        branchKey: defaultBr.key,
        step: 1,
        playing: defaultBr.frames.length > 1,
      });
      if (studyModeRef.current && slide.moveNum > 0) {
        goToMainLineMove(treeRef.current, slide.moveNum);
        bumpTree();
      }
    },
    [bumpTree],
  );

  const openDemoAsPresentation = useCallback(
    (demo: BoardDemoInstruction, fallbackMoveNum?: number) => {
      const tree = treeRef.current;
      const startNode =
        (demo.fromNodeId ? tree.findNodeById(demo.fromNodeId) : null) ?? tree.current;
      const slide = buildSlideFromBoardDemo19({
        id: `demo_${startNode.id}_${Date.now()}`,
        moveNum: fallbackMoveNum ?? startNode.depth,
        baseBoard: startNode.board,
        demo,
      });
      if (slide) {
        launchPresentationSlides([slide], 0);
      } else {
        setBoardDemo(demo);
      }
    },
    [launchPresentationSlides],
  );

  // 当前激活的推演幻灯与分支
  const activePresentationBranch = useMemo(() => {
    if (!presentationState || presentationState.slides.length === 0) return null;
    const slide =
      presentationState.slides[
        Math.max(0, Math.min(presentationState.slides.length - 1, presentationState.slideIdx))
      ];
    if (!slide || slide.branches.length === 0) return null;
    return (
      slide.branches.find((b) => b.key === presentationState.branchKey) ?? slide.branches[0]!
    );
  }, [presentationState]);

  // 自动逐帧播放定时器（1.15 秒/步，像视频一样自动推进并在最后一帧平稳停住供观察）
  useEffect(() => {
    if (!presentationState?.playing || !activePresentationBranch) return;
    const total = activePresentationBranch.frames.length;
    if (presentationState.step >= total) {
      setPresentationState((prev) => (prev ? { ...prev, playing: false } : null));
      return;
    }
    const timer = window.setTimeout(() => {
      setPresentationState((prev) => {
        if (!prev || !prev.playing) return prev;
        const slide = prev.slides[prev.slideIdx];
        const branch = slide?.branches.find((b) => b.key === prev.branchKey) ?? slide?.branches[0];
        if (!branch) return prev;
        const nextStep = prev.step + 1;
        return {
          ...prev,
          step: Math.min(branch.frames.length, nextStep),
          playing: nextStep < branch.frames.length,
        };
      });
    }, 1150);
    return () => window.clearTimeout(timer);
  }, [activePresentationBranch, presentationState?.playing, presentationState?.step]);

  useEffect(() => {
    if (!kifuMenuOpen && !endMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (kifuMenuOpen && kifuMenuRef.current && !kifuMenuRef.current.contains(target)) {
        setKifuMenuOpen(false);
      }
      if (endMenuOpen && endMenuRef.current && !endMenuRef.current.contains(target)) {
        setEndMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setKifuMenuOpen(false);
        setEndMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [endMenuOpen, kifuMenuOpen]);

  const currentKyuRef = useRef(15);

  const handleAnalyzeVariationTool = useCallback(
    async (args: { fromNodeId: string; moves: string[]; reason?: string }) => {
      const engine = engineRef.current;
      if (!engine || !engineReady) {
        return { error: '本地 KataGo b18 引擎尚未加载完成' };
      }
      const tree = treeRef.current;
      const startNode = tree.findNodeById(args.fromNodeId) ?? tree.current;
      const baseRecipe = tree.recipe(startNode);
      const simBoard = startNode.board.clone();
      const appliedMoves: Array<[number, StoneNumColor]> = [];

      for (const coord of args.moves) {
        const p = coordToPt(coord);
        if (p === null) {
          return { error: `坐标 "${coord}" 无效` };
        }
        const mover = simBoard.toPlay;
        if (p !== PASS && !simBoard.isLegal(p, mover)) {
          return { error: `坐标 ${coord} 在当前局面不合法` };
        }
        simBoard.play(p);
        appliedMoves.push([p, mover]);
      }

      if (appliedMoves.length === 0) {
        const { promise } = engine.analyzePosition(baseRecipe, 100);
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
      const { promise } = engine.analyzeFourWay(baseRecipe, firstMove, 90, kyu);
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
      const { promise: endPromise } = engine.analyzePosition(fullVarRecipe, 90);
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
    [engineReady],
  );

  const playerColorRef = useRef<PlayerColor>('black');
  playerColorRef.current = playerColor;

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
            setDrillState({
              mistakeGameId: hydratedId,
              mistakeMoveNum: matchedDrill.moveNum,
              parentNodeId: loaded.current.id,
              expectedCoord: matchedDrill.bestCoord,
              topCoords: [matchedDrill.bestCoord, ...matchedDrill.bestPv.slice(0, 1)],
              feedback: null,
            });
          } else {
            goToMainLineMove(loaded, pendingJump?.moveNum ?? null);
          }

          treeRef.current = loaded;
          setPlayerColor(remoteColor);
          const derivedScoring = deriveFinishedScoringFromTree(loaded);
          setScoringState(derivedScoring);
          if (derivedScoring) {
            settledGamesRef.current.add(hydratedId);
          }
          saveLocalGameSnapshot(hydratedId, {
            sgf,
            playerColor: remoteColor,
            studyMode: activeViewRef.current === 'review',
            updatedAt: Date.now(),
          });
          bumpTree();
        } catch {
          // ignore malformed remote SGF
        }
      } else if (pendingRouteJumpRef.current?.gameId === hydratedId) {
        pendingRouteJumpRef.current = null;
      }
    },
    onBoardDemo: (demo) => {
      openDemoAsPresentation(demo);
    },
    onAnalyzeVariationTool: handleAnalyzeVariationTool,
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

  const getCurrentGameTitle = useCallback(
    (isReview: boolean, kyu: number) =>
      isReview
        ? treeRef.current.info.EV || treeRef.current.info.GN || '棋谱复盘研究'
        : `人机对弈 (${formatStandardRank(kyu)})`,
    [],
  );

  const openBoardRoute = useCallback(
    (opts: {
      view: 'play' | 'review';
      targetGameId: string;
      moveNum?: number | null;
      drillItem?: MistakeDrillItem | null;
      inspectDemo?: BoardDemoInstruction | null;
      pushUrl?: boolean;
    }) => {
      const { view, targetGameId, moveNum, drillItem = null, inspectDemo = null, pushUrl = true } = opts;
      if (!targetGameId) return;

      abortAiInFlight();
      setKifuMenuOpen(false);
      setEndMenuOpen(false);
      setHintCoord(null);
      setSpotlightCoord(null);
      setSelectedPoints([]);
      setAnnotateMode(false);
      setReviewTask(null);
      setPresentationState(null);

      const switchingGame = targetGameId !== gameId;
      if (switchingGame) {
        setJudgmentOpen(false);
        setJudgmentData(null);
        pendingInitialSyncGameRef.current = null;
        factsMapRef.current.clear();
        setActiveFact(null);
        setKeyMoments([]);
        setWinrateCurve([]);

        const hydrated = hydrateTreeFromLocal(targetGameId, moveNum ?? null, drillItem);
        treeRef.current = hydrated.tree;
        setPlayerColor(hydrated.playerColor);
        const derivedScoring = deriveFinishedScoringFromTree(hydrated.tree);
        setScoringState(derivedScoring);
        if (derivedScoring) {
          settledGamesRef.current.add(targetGameId);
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
          prev ? (prev.mode === 'finished' ? { ...prev, overlayVisible: false } : null) : null,
        );
        if (drillItem) {
          goToMainLineMove(treeRef.current, Math.max(0, drillItem.moveNum - 1));
        } else if (moveNum !== undefined) {
          goToMainLineMove(treeRef.current, moveNum);
        }
      }

      if (drillItem) {
        setBoardDemo(null);
        setDrillState({
          mistakeGameId: drillItem.gameId,
          mistakeMoveNum: drillItem.moveNum,
          parentNodeId: treeRef.current.current.id,
          expectedCoord: drillItem.bestCoord,
          topCoords: [drillItem.bestCoord, ...drillItem.bestPv.slice(0, 1)],
          feedback: null,
        });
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
              playing: slide.branches[0]!.frames.length > 1,
            });
          } else {
            setBoardDemo(inspectDemo);
          }
        } else {
          setBoardDemo(null);
        }
        const cached = factsMapRef.current.get(treeRef.current.current.id);
        setActiveFact(cached?.fact ?? null);
      }

      setActiveView(view);

      if (pushUrl) {
        const urlMove = drillItem
          ? drillItem.moveNum
          : view === 'review'
            ? (moveNum ?? (treeRef.current.current.depth > 0 ? treeRef.current.current.depth : null))
            : (moveNum ?? null);
        pushAppRoute({
          view,
          gameId: targetGameId,
          moveNum: urlMove,
          drill: Boolean(drillItem),
        });
      }

      bumpTree();
    },
    [abortAiInFlight, bumpTree, gameId],
  );

  const openStandalonePage = useCallback(
    (view: 'home' | 'games' | 'drills', pushUrl = true) => {
      abortAiInFlight();
      setKifuMenuOpen(false);
      setEndMenuOpen(false);
      setJudgmentOpen(false);
      setAnnotateMode(false);
      setReviewTask(null);
      setPresentationState(null);
      setActiveView(view);
      if (pushUrl) {
        pushAppRoute({ view });
      }
    },
    [abortAiInFlight],
  );

  useEffect(() => {
    const onPopState = () => {
      const parsed = parseAppRoute(window.location.pathname, window.location.search);
      if (!parsed) {
        openStandalonePage('home', false);
        return;
      }
      if (parsed.view === 'home' || parsed.view === 'games' || parsed.view === 'drills') {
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
  }, [openBoardRoute, openStandalonePage]);

  useEffect(() => {
    if (activeView !== 'play' && activeView !== 'review') return;
    if (pendingRouteJumpRef.current?.gameId === gameId) return;

    const tree = treeRef.current;
    const totalMoves = Math.max(0, tree.mainLine(tree.root).length - 1);
    const curDepth = tree.current.depth;

    if (drillState && drillState.mistakeGameId === gameId) {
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
  }, [activeView, boardVersion, drillState, gameId]);

  useEffect(() => {
    if (activeView !== 'play' && activeView !== 'review') return;
    const tree = treeRef.current;
    const moveCount = Math.max(0, tree.mainLine(tree.root).length - 1);
    if (moveCount <= 0 && tree.setup.length === 0 && !tree.info.RE) return;

    const now = Date.now();
    const isReview = activeView === 'review';
    const sgf = tree.toSGF();
    saveLocalGameSnapshot(gameId, {
      sgf,
      playerColor,
      studyMode: isReview,
      updatedAt: now,
    });

    const title = getCurrentGameTitle(isReview, session.profile.currentKyu);
    setRecentGames(
      upsertRecentGame({
        gameId,
        title,
        moveCount,
        kyu: session.profile.currentKyu,
        playerColor,
        studyMode: isReview,
        updatedAt: now,
      }),
    );
  }, [activeView, boardVersion, gameId, getCurrentGameTitle, playerColor, session.profile.currentKyu]);

  // 键盘快捷键：当棋盘推演播放器开启时，Space 播放/暂停，Esc 关闭，左右方向键控制逐帧步进；否则复盘下左右键进退手数
  useEffect(() => {
    if (!isWorkbenchView) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (photoModalOpen || newGameOpen || settingsOpen) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (presentationState && activePresentationBranch) {
        if (e.key === 'Escape') {
          e.preventDefault();
          setPresentationState(null);
          return;
        }
        if (e.key === ' ') {
          e.preventDefault();
          setPresentationState((prev) => {
            if (!prev) return null;
            const total = activePresentationBranch.frames.length;
            if (!prev.playing && prev.step >= total) {
              return { ...prev, step: 1, playing: true };
            }
            return { ...prev, playing: !prev.playing };
          });
          return;
        }
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          setPresentationState((prev) =>
            prev ? { ...prev, step: Math.max(1, prev.step - 1), playing: false } : null,
          );
          return;
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          const total = activePresentationBranch.frames.length;
          setPresentationState((prev) =>
            prev ? { ...prev, step: Math.min(total, prev.step + 1), playing: false } : null,
          );
          return;
        }
      }

      if (scoringState?.overlayVisible && e.key === 'Escape') {
        e.preventDefault();
        if (scoringState.mode === 'confirming') {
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

      if (activeView !== 'review') return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        treeRef.current.undo();
        setBoardDemo(null);
        setSelectedPoints([]);
        const cached = factsMapRef.current.get(treeRef.current.current.id);
        setActiveFact(cached?.fact ?? null);
        bumpTree();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        treeRef.current.redo();
        setBoardDemo(null);
        setSelectedPoints([]);
        const cached = factsMapRef.current.get(treeRef.current.current.id);
        setActiveFact(cached?.fact ?? null);
        bumpTree();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activePresentationBranch,
    activeView,
    bumpTree,
    isWorkbenchView,
    judgmentOpen,
    newGameOpen,
    photoModalOpen,
    presentationState,
    scoringState,
    settingsOpen,
  ]);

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
      const engine = engineRef.current;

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
      setJudgmentData((prev) =>
        prev ??
        buildTerritoryJudgment19({
          board: node.board,
          moveNum: node.depth,
          komi: tree.komi,
          handicapBonus: tree.handicapBonus,
        }),
      );

      try {
        const { promise } = engine.analyzePosition(
          tree.recipe(node),
          16,
          currentKyuRef.current,
        );
        const an = await promise;
        if (judgmentReqEpochRef.current !== myEpoch) return;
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
      } catch {
        // 引擎繁忙时保留几何围空降级结果
      } finally {
        if (judgmentReqEpochRef.current === myEpoch) {
          setJudgmentLoading(false);
        }
      }
    },
    [engineReady, gameId],
  );

  const handleToggleTerritoryJudgment = useCallback(() => {
    if (judgmentOpen) {
      judgmentReqEpochRef.current += 1;
      setJudgmentOpen(false);
      setJudgmentLoading(false);
      return;
    }
    setEndMenuOpen(false);
    setPresentationState(null);
    setBoardDemo(null);
    setAnnotateMode(false);
    setScoringState((prev) =>
      prev ? (prev.mode === 'finished' ? { ...prev, overlayVisible: false } : null) : null,
    );
    setJudgmentOpen(true);
    void refreshTerritoryJudgment(treeRef.current.current);
  }, [judgmentOpen, refreshTerritoryJudgment]);

  useEffect(() => {
    if (!judgmentOpen || !isWorkbenchView) return;
    void refreshTerritoryJudgment(treeRef.current.current);
  }, [boardVersion, engineReady, isWorkbenchView, judgmentOpen, refreshTerritoryJudgment]);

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
      .catch((err) => {
        setEngineError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      unsub();
    };
  }, []);

  const playerNumColor: StoneNumColor = playerColor === 'black' ? BLACK : WHITE;

  /**
   * 统一终局结算：写入 SGF `RE[...]`、同步本地快照与后端会话、记录升降级阶梯，并在棋盘上展示点目/胜负结算卡片
   */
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

      setEndMenuOpen(false);
      setJudgmentOpen(false);
      setPresentationState(null);
      setBoardDemo(null);
      setHintCoord(null);
      setSpotlightCoord(null);
      setAnnotateMode(false);
      setSelectedPoints([]);

      setScoringState({
        mode: 'finished',
        overlayVisible: true,
        headlineZh: args.resultZh,
        ...(args.sublineZh ? { sublineZh: args.sublineZh } : {}),
        deadStones: args.deadStones ?? new Set<number>(),
        score: args.score ?? null,
      });

      const sgf = tree.toSGF();
      const now = Date.now();
      saveLocalGameSnapshot(gameId, {
        sgf,
        playerColor,
        studyMode: activeViewRef.current === 'review',
        updatedAt: now,
      });
      syncGame({
        sgf,
        playerColor,
        currentKyu: kyu,
      });

      if (args.recordRankOutcome !== false && !settledGamesRef.current.has(gameId)) {
        settledGamesRef.current.add(gameId);
        const outcome =
          args.winner === 0 ? 'draw' : args.winner === playerNumColor ? 'win' : 'loss';
        const mistakeTags = [...factsMapRef.current.values()].flatMap(
          (v) => v.fact.tacticalTags,
        );
        recordOutcome(outcome, args.marginAbs, mistakeTags);
        setProfile((prev) =>
          applyGameOutcomeToProfile(prev, outcome, {
            marginAbs: args.marginAbs,
            mistakeTags,
          }).next,
        );
      }

      setRecentGames(
        upsertRecentGame({
          gameId,
          title: getCurrentGameTitle(false, kyu),
          moveCount: Math.max(0, tree.mainLine(tree.root).length - 1),
          kyu,
          playerColor,
          studyMode: false,
          resultZh: args.resultZh,
          updatedAt: now,
        }),
      );
      bumpTree();
    },
    [
      bumpTree,
      gameId,
      getCurrentGameTitle,
      playerColor,
      playerNumColor,
      recordOutcome,
      setProfile,
      syncGame,
    ],
  );

  const evaluateMoveNode = useCallback(
    async (
      nodeId: string,
      opts: { silentActiveFact?: boolean; visits?: number; fast?: boolean; requireDeep?: boolean } = {},
    ) => {
      const engine = engineRef.current;
      if (!engine || !engineReady) return null;
      const cached = factsMapRef.current.get(nodeId);
      if (cached && (!opts.requireDeep || cached.isDeep)) {
        if (!opts.silentActiveFact) {
          setActiveFact(cached.fact);
        }
        return cached.fact;
      }

      const tree = treeRef.current;
      const node = tree.findNodeById(nodeId);
      if (!node || !node.parent) return null;

      const useFast = Boolean(opts.fast && !opts.requireDeep);
      const busyTimer = window.setTimeout(() => setAnalyzingMove(true), 220);
      try {
        const kyu = currentKyuRef.current;
        const beforeRecipe = tree.recipe(node.parent);
        const visits = useFast ? 1 : (opts.visits ?? 56);
        const { promise } = engine.analyzeFourWay(
          beforeRecipe,
          node.move,
          visits,
          kyu,
          useFast,
        );
        const reads = await promise;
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
        if (!opts.silentActiveFact && (tree.current.id === nodeId || tree.current.parent?.id === nodeId)) {
          setActiveFact(fact);
        }

        if (studyModeRef.current || node.color === (playerColorRef.current === 'black' ? BLACK : WHITE)) {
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
        window.clearTimeout(busyTimer);
        setAnalyzingMove(false);
      }
    },
    [engineReady, gameId, getCurrentGameTitle],
  );

  // 为任意指定手数构建棋盘叠加幻灯（优先使用已缓存的 KataGo 四路精算，其次即时提取评语合法序列并后台 45ms 补齐 KataGo 主变化）
  const buildInstantSlideForMove = useCallback(
    (moveNum: number, proseText?: string): { slide: PresentationSlide; needsFastEnrich: boolean } | null => {
      const tree = treeRef.current;
      const km = keyMomentsRef.current.find((m) => m.moveNum === moveNum);
      if (km) {
        const baseNode =
          (km.factSheet.beforeNodeId ? tree.findNodeById(km.factSheet.beforeNodeId) : null) ??
          tree.findNodeById(km.nodeId)?.parent;
        if (baseNode) {
          const s = buildSlideFromFactSheet19({
            id: km.nodeId,
            baseBoard: baseNode.board,
            fact: km.factSheet,
            isTurningPoint: km.isTurningPoint,
            moment: km,
          });
          if (s) return { slide: s, needsFastEnrich: false };
        }
      }

      const line = tree.mainLine(tree.root);
      const moveNode = line[moveNum];
      const parentNode = line[moveNum - 1];
      if (!moveNode || !parentNode) return null;

      const cached = factsMapRef.current.get(moveNode.id);
      if (cached) {
        const s = buildSlideFromFactSheet19({
          id: moveNode.id,
          baseBoard: parentNode.board,
          fact: cached.fact,
        });
        if (s) return { slide: s, needsFastEnrich: false };
      }

      if (proseText) {
        const section = splitProseSectionForMove(proseText, moveNum);
        const fallback = buildFallbackSlideFromProse19({
          id: moveNode.id,
          moveNum,
          beforeBoard: parentNode.board,
          actualMovePt: moveNode.move,
          proseSection: section,
        });
        if (fallback) {
          const bestCount = fallback.branches.find((b) => b.key === 'best')?.frames.length ?? 0;
          const actualCount = fallback.branches.find((b) => b.key === 'actual')?.frames.length ?? 0;
          return {
            slide: fallback,
            needsFastEnrich: bestCount < 2 || actualCount < 2,
          };
        }
      }

      return null;
    },
    [],
  );

  const enrichSlidesWithFastEngine = useCallback(
    async (moveNums: number[]) => {
      if (!engineReady || moveNums.length === 0) return;
      const tree = treeRef.current;
      const line = tree.mainLine(tree.root);

      for (const moveNum of moveNums) {
        const moveNode = line[moveNum];
        const parentNode = line[moveNum - 1];
        if (!moveNode || !parentNode) continue;
        const fact = await evaluateMoveNode(moveNode.id, { fast: true, silentActiveFact: true });
        if (!fact) continue;
        const upgraded = buildSlideFromFactSheet19({
          id: moveNode.id,
          baseBoard: parentNode.board,
          fact,
        });
        if (!upgraded) continue;

        setPresentationState((prev) => {
          if (!prev) return null;
          const idx = prev.slides.findIndex((s) => s.id === moveNode.id);
          if (idx < 0) return prev;
          const nextSlides = [...prev.slides];
          nextSlides[idx] = upgraded;
          if (idx === prev.slideIdx) {
            const validBr =
              upgraded.branches.find((b) => b.key === prev.branchKey) ?? upgraded.branches[0]!;
            return {
              ...prev,
              slides: nextSlides,
              branchKey: validBr.key,
              step: Math.min(prev.step, validBr.frames.length),
            };
          }
          return { ...prev, slides: nextSlides };
        });
      }
    },
    [engineReady, evaluateMoveNode],
  );

  const buildSlidesFromKeyMoments = useCallback((moments: KeyMomentItem[]): PresentationSlide[] => {
    const tree = treeRef.current;
    const slides: PresentationSlide[] = [];
    for (const km of moments) {
      const baseNode =
        (km.factSheet.beforeNodeId ? tree.findNodeById(km.factSheet.beforeNodeId) : null) ??
        tree.findNodeById(km.nodeId)?.parent;
      if (!baseNode) continue;
      const s = buildSlideFromFactSheet19({
        id: km.nodeId,
        baseBoard: baseNode.board,
        fact: km.factSheet,
        isTurningPoint: km.isTurningPoint,
        moment: km,
      });
      if (s) slides.push(s);
    }
    return slides;
  }, []);

  const handleOpenMomentSlide = useCallback(
    (momentIdx: number) => {
      const slides = buildSlidesFromKeyMoments(keyMomentsRef.current);
      if (slides.length === 0) return;
      launchPresentationSlides(slides, momentIdx);
    },
    [buildSlidesFromKeyMoments, launchPresentationSlides],
  );

  const handleOpenLatestFactPresentation = useCallback(() => {
    if (!activeFact) return;
    const tree = treeRef.current;
    const baseNode =
      (activeFact.beforeNodeId ? tree.findNodeById(activeFact.beforeNodeId) : null) ??
      tree.mainLine(tree.root)[Math.max(0, activeFact.moveNum - 1)];
    if (!baseNode) return;
    const slide = buildSlideFromFactSheet19({
      id: `fact_${activeFact.moveNum}`,
      baseBoard: baseNode.board,
      fact: activeFact,
    });
    if (slide) {
      launchPresentationSlides([slide], 0);
    }
  }, [activeFact, launchPresentationSlides]);

  const handleOpenMessagePresentation = useCallback(
    async (msg: ChatMessageRecord, focusMoveNum?: number) => {
      const tree = treeRef.current;
      const maxMove = Math.max(0, tree.mainLine(tree.root).length - 1);
      const proseMoves = extractProseMoveNumbers19(msg.content).filter(
        (n) => n >= 1 && n <= maxMove,
      );

      if (proseMoves.length > 0) {
        const slides: PresentationSlide[] = [];
        const toEnrich: number[] = [];

        for (const mNum of proseMoves) {
          const built = buildInstantSlideForMove(mNum, msg.content);
          if (built) {
            slides.push(built.slide);
            if (built.needsFastEnrich) toEnrich.push(mNum);
          } else if (engineReady) {
            const line = tree.mainLine(tree.root);
            const nd = line[mNum];
            const parentNd = line[mNum - 1];
            if (nd && parentNd) {
              const fact = await evaluateMoveNode(nd.id, { fast: true, silentActiveFact: true });
              if (fact) {
                const s = buildSlideFromFactSheet19({
                  id: nd.id,
                  baseBoard: parentNd.board,
                  fact,
                });
                if (s) slides.push(s);
              }
            }
          }
        }

        if (slides.length > 0) {
          const targetIdx =
            focusMoveNum !== undefined
              ? Math.max(
                  0,
                  slides.findIndex((s) => s.moveNum === focusMoveNum),
                )
              : Math.max(
                  0,
                  slides.findIndex((s) => s.titleZh.includes('胜负处')),
                );
          launchPresentationSlides(slides, targetIdx);
          if (toEnrich.length > 0) {
            void enrichSlidesWithFastEngine(toEnrich);
          }
          return;
        }
      }

      if (msg.demo) {
        openDemoAsPresentation(msg.demo, msg.moveNum);
      }
    },
    [
      buildInstantSlideForMove,
      engineReady,
      enrichSlidesWithFastEngine,
      evaluateMoveNode,
      launchPresentationSlides,
      openDemoAsPresentation,
    ],
  );

  const handleOpenMovePresentation = useCallback(
    async (targetMove: number, contextMsg?: ChatMessageRecord) => {
      setSpotlightCoord(null);
      const tree = treeRef.current;
      const maxMove = Math.max(0, tree.mainLine(tree.root).length - 1);

      if (targetMove <= 0 || targetMove > maxMove) {
        goToMainLineMove(tree, targetMove);
        if (!studyMode) {
          setActiveView('review');
          pushAppRoute({ view: 'review', gameId, moveNum: targetMove > 0 ? targetMove : null });
        }
        setPresentationState(null);
        setBoardDemo(null);
        bumpTree();
        return;
      }

      if (contextMsg) {
        const msgMoves = extractProseMoveNumbers19(contextMsg.content).filter(
          (n) => n >= 1 && n <= maxMove,
        );
        if (msgMoves.includes(targetMove)) {
          await handleOpenMessagePresentation(contextMsg, targetMove);
          return;
        }
      }

      const built = buildInstantSlideForMove(targetMove, contextMsg?.content);
      if (built) {
        launchPresentationSlides([built.slide], 0);
        if (built.needsFastEnrich) {
          void enrichSlidesWithFastEngine([targetMove]);
        }
        return;
      }

      const line = tree.mainLine(tree.root);
      const nd = line[targetMove];
      const parentNd = line[targetMove - 1];
      if (nd && parentNd && engineReady) {
        const fact = await evaluateMoveNode(nd.id, { fast: true, silentActiveFact: true });
        if (fact) {
          const s = buildSlideFromFactSheet19({
            id: nd.id,
            baseBoard: parentNd.board,
            fact,
          });
          if (s) {
            launchPresentationSlides([s], 0);
            return;
          }
        }
      }

      goToMainLineMove(tree, targetMove);
      if (!studyMode) {
        setActiveView('review');
        pushAppRoute({ view: 'review', gameId, moveNum: targetMove });
      }
      bumpTree();
    },
    [
      buildInstantSlideForMove,
      bumpTree,
      engineReady,
      enrichSlidesWithFastEngine,
      evaluateMoveNode,
      gameId,
      handleOpenMessagePresentation,
      launchPresentationSlides,
      studyMode,
    ],
  );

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
      const recipe = tree.recipe(targetNode);
      const { move, analysis } = await engine.selectBotMove(recipe, kyu);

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

      // 中高段位 AI 在大局已定且目差悬殊时礼貌投子认输，避免无意义垃圾时间
      if (shouldAiResign19({ board: targetNode.board, kyu, analysis })) {
        aiInFlightNodeIdRef.current = null;
        setAiThinking(false);
        const winnerColor = playerNumColor;
        const resultCode = winnerColor === BLACK ? 'B+R' : 'W+R';
        const resultZh = `${winnerColor === BLACK ? '黑' : '白'}中盘胜（AI 投子认输）`;
        finalizeGameSettlement({
          resultCode,
          resultZh,
          sublineZh: '盘面差距已难以挽回，AI 主动投子认输',
          winner: winnerColor,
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

        syncGame({
          sgf: tree.toSGF(),
          playerColor,
          currentKyu: kyu,
        });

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
    bumpTree,
    drillState,
    engineReady,
    finalizeGameSettlement,
    playerColor,
    playerNumColor,
    showToast,
    syncGame,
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
    boardVersion,
    engineReady,
    activeView,
    drillState,
    playerNumColor,
    scoringState,
    triggerAiReplyIfNeeded,
  ]);

  const handlePlayPoint = useCallback(
    (p: number) => {
      if (aiThinking || aiInFlightNodeIdRef.current !== null) return;
      if (scoringStateRef.current !== null && !studyMode && !drillState) return;
      const tree = treeRef.current;

      if (!studyMode && !drillState && tree.toPlay !== playerNumColor) {
        return;
      }

      setPresentationState(null);
      setBoardDemo(null);
      setHintCoord(null);
      setSpotlightCoord(null);
      setSelectedPoints([]);

      if (drillState) {
        const coord = ptToCoord(p);
        if (coord === drillState.expectedCoord || drillState.topCoords.includes(coord)) {
          const solvedMistakes = markMistakeSolved(
            drillState.mistakeGameId,
            drillState.mistakeMoveNum,
          );
          setMistakes(solvedMistakes);
          setDrillState(null);
          const played = tree.play(p);
          bumpTree();
          showToast(`答对了！${coord} 正是老师推荐的好点，已标记为练会！`);
          if (played && !studyMode) {
            void triggerAiReplyIfNeeded();
          }
        } else {
          setDrillState((prev) =>
            prev
              ? {
                  ...prev,
                  feedback: `${coord} 还不是最理想的位置哦，再想想看（或点“请老师讲这手”看提示）！`,
                }
              : null,
          );
        }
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

      syncGame({
        sgf: tree.toSGF(),
        playerColor,
        currentKyu: currentKyuRef.current,
      });

      if (node.color === playerNumColor || studyMode) {
        void evaluateMoveNode(node.id, { fast: true });
      }
    },
    [
      aiThinking,
      bumpTree,
      drillState,
      evaluateMoveNode,
      playerColor,
      playerNumColor,
      showToast,
      studyMode,
      syncGame,
      triggerAiReplyIfNeeded,
    ],
  );

  const handlePass = useCallback(async () => {
    if (aiThinking || aiInFlightNodeIdRef.current !== null) return;
    if (scoringStateRef.current !== null && !studyMode && !drillState) return;
    if (!studyMode && !drillState && treeRef.current.toPlay !== playerNumColor) return;

    const tree = treeRef.current;
    const node = tree.pass();
    if (!node) return;

    setEndMenuOpen(false);
    setPresentationState(null);
    setBoardDemo(null);
    setSelectedPoints([]);
    setAnnotateMode(false);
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

    syncGame({
      sgf: tree.toSGF(),
      playerColor,
      currentKyu: currentKyuRef.current,
    });
  }, [
    aiThinking,
    bumpTree,
    drillState,
    engineReady,
    finalizeGameSettlement,
    playerColor,
    playerNumColor,
    studyMode,
    syncGame,
  ]);

  const handleOpenManualCounting = useCallback(async () => {
    setEndMenuOpen(false);
    setJudgmentOpen(false);
    abortAiInFlight();
    const tree = treeRef.current;
    setPresentationState(null);
    setBoardDemo(null);
    setHintCoord(null);
    setSpotlightCoord(null);
    setSelectedPoints([]);
    setAnnotateMode(false);

    let dead = new Set<number>();
    const engine = engineRef.current;
    if (engine && engineReady) {
      const busyTimer = window.setTimeout(() => setAnalyzingMove(true), 160);
      try {
        const { promise } = engine.analyzePosition(
          tree.recipe(tree.current),
          48,
          currentKyuRef.current,
        );
        const an = await promise;
        dead = estimateDeadStones19(tree.board, an.blackOwnership);
      } catch {
        // 引擎繁忙时允许直接手动点击死子
      } finally {
        window.clearTimeout(busyTimer);
        setAnalyzingMove(false);
      }
    }

    const sc = tree.scoreChinese(dead);
    setScoringState({
      mode: 'confirming',
      overlayVisible: true,
      headlineZh: sc.resultZh,
      sublineZh: '轻点棋盘上的棋块可手动切换死子/活棋，核对无误后点击“确认终局结算”',
      deadStones: dead,
      score: { ...sc, deadCount: dead.size },
    });
  }, [abortAiInFlight, engineReady]);

  const handleToggleDeadStoneChain = useCallback((p: number) => {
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
        deadStones: nextDead,
        score: { ...sc, deadCount: nextDead.size },
      };
    });
  }, []);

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
  }, [finalizeGameSettlement]);

  const handleManualResign = useCallback(() => {
    setEndMenuOpen(false);
    abortAiInFlight();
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
  }, [abortAiInFlight, finalizeGameSettlement, playerNumColor]);

  const handleUndo = () => {
    abortAiInFlight();
    const tree = treeRef.current;
    setEndMenuOpen(false);
    setPresentationState(null);
    setBoardDemo(null);
    setDrillState(null);
    setSelectedPoints([]);
    setAnnotateMode(false);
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
    const cached = factsMapRef.current.get(tree.current.id);
    setActiveFact(cached?.fact ?? null);
    bumpTree();
  };

  const handleStepBy = (delta: number) => {
    const tree = treeRef.current;
    setPresentationState(null);
    setBoardDemo(null);
    setDrillState(null);
    setSelectedPoints([]);
    if (delta < 0) {
      for (let i = 0; i < -delta; i++) tree.undo();
    } else {
      for (let i = 0; i < delta; i++) tree.redo();
    }
    const cached = factsMapRef.current.get(tree.current.id);
    setActiveFact(cached?.fact ?? null);
    bumpTree();
  };

  const handleJumpMoveNumber = (targetMove: number) => {
    const tree = treeRef.current;
    setPresentationState(null);
    setBoardDemo(null);
    setDrillState(null);
    setSelectedPoints([]);
    goToMainLineMove(tree, targetMove);
    const cached = factsMapRef.current.get(tree.current.id);
    setActiveFact(cached?.fact ?? null);
    bumpTree();
  };

  const handleHint = async () => {
    const engine = engineRef.current;
    if (!engine || !engineReady) {
      showToast('引擎仍在准备中，请稍候');
      return;
    }
    const recipe = treeRef.current.recipe(treeRef.current.current);
    const { promise } = engine.analyzePosition(recipe, 64, currentKyuRef.current);
    const an = await promise;
    const top = an.moves[0];
    if (top && top.move !== PASS) {
      const c = ptToCoord(top.move);
      setHintCoord(c);
      showToast(`提示选点：${c}`);
    }
  };

  const handleStartNewGame = (opts: { kyu: number; playerColor: PlayerColor; handicap: number }) => {
    abortAiInFlight();
    const newId = createGameId();
    pendingInitialSyncGameRef.current = newId;
    pendingRouteJumpRef.current = null;
    factsMapRef.current.clear();
    setActiveFact(null);
    setKeyMoments([]);
    setWinrateCurve([]);
    setPresentationState(null);
    setScoringState(null);
    setJudgmentOpen(false);
    setJudgmentData(null);
    setBoardDemo(null);
    setHintCoord(null);
    setSpotlightCoord(null);
    setDrillState(null);
    setSelectedPoints([]);
    setAnnotateMode(false);
    setKifuMenuOpen(false);
    setEndMenuOpen(false);
    setReviewTask(null);
    setPlayerColor(opts.playerColor);
    currentKyuRef.current = opts.kyu;
    setProfile((prev) => ({ ...prev, currentKyu: opts.kyu }));
    setMessages([]);

    treeRef.current = new GameTree19({
      komi: opts.handicap >= 2 ? 0.5 : 7.5,
      handicap: opts.handicap,
    });
    setGameId(newId);
    setActiveView('play');
    pushAppRoute({ view: 'play', gameId: newId });
    bumpTree();
  };

  const handleStartDrill = () => {
    if (!activeFact) return;
    abortAiInFlight();
    const tree = treeRef.current;
    const targetNode =
      [...factsMapRef.current.entries()].find(([, v]) => v.fact === activeFact)?.[0] ??
      tree.current.id;
    const nd = tree.findNodeById(targetNode);
    if (!nd || !nd.parent) return;

    tree.goTo(nd.parent);
    setPresentationState(null);
    setBoardDemo(null);
    setHintCoord(null);
    setSpotlightCoord(null);
    setSelectedPoints([]);
    setAnnotateMode(false);
    setDrillState({
      mistakeGameId: gameId,
      mistakeMoveNum: activeFact.moveNum,
      parentNodeId: nd.parent.id,
      expectedCoord: activeFact.bestCoord,
      topCoords: [activeFact.bestCoord, ...activeFact.bestPv.slice(0, 1)],
      feedback: null,
    });
    bumpTree();
  };

  const handlePracticeKeyMoment = (moment: KeyMomentItem) => {
    abortAiInFlight();
    const tree = treeRef.current;
    const nd = tree.findNodeById(moment.nodeId);
    if (!nd || !nd.parent) return;

    tree.goTo(nd.parent);
    setPresentationState(null);
    setBoardDemo(null);
    setHintCoord(null);
    setSpotlightCoord(null);
    setSelectedPoints([]);
    setAnnotateMode(false);
    setActiveFact(moment.factSheet);
    setDrillState({
      mistakeGameId: gameId,
      mistakeMoveNum: moment.moveNum,
      parentNodeId: nd.parent.id,
      expectedCoord: moment.bestCoord,
      topCoords: [moment.bestCoord, ...moment.factSheet.bestPv.slice(0, 1)],
      feedback: null,
    });
    if (activeView !== 'review') {
      setActiveView('review');
      pushAppRoute({ view: 'review', gameId, moveNum: moment.moveNum, drill: true });
    }
    bumpTree();
  };

  const handlePracticeActivePresentationSlide = useCallback(() => {
    if (!presentationState) return;
    const slide = presentationState.slides[presentationState.slideIdx];
    if (!slide) return;
    if (slide.moment) {
      handlePracticeKeyMoment(slide.moment);
      return;
    }
    const bestBranch = slide.branches.find((b) => b.key === 'best') ?? slide.branches[0];
    const bestFirst = bestBranch?.frames[0]?.coord;
    if (!bestFirst || slide.moveNum <= 0) return;

    const tree = treeRef.current;
    const line = tree.mainLine(tree.root);
    const parentNd = line[slide.moveNum - 1];
    if (!parentNd) return;

    abortAiInFlight();
    tree.goTo(parentNd);
    setPresentationState(null);
    setBoardDemo(null);
    setHintCoord(null);
    setSpotlightCoord(null);
    setSelectedPoints([]);
    setAnnotateMode(false);
    setDrillState({
      mistakeGameId: gameId,
      mistakeMoveNum: slide.moveNum,
      parentNodeId: parentNd.id,
      expectedCoord: bestFirst,
      topCoords: [bestFirst],
      feedback: null,
    });
    if (activeView !== 'review') {
      setActiveView('review');
      pushAppRoute({ view: 'review', gameId, moveNum: slide.moveNum, drill: true });
    }
    bumpTree();
  }, [abortAiInFlight, activeView, bumpTree, gameId, presentationState]); // eslint-disable-line react-hooks/exhaustive-deps

  const appendOfflineLocalReply = useCallback(
    (payload: Parameters<typeof askCoach>[0]) => {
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
          content: `${local.text}\n\n（注：当前未连接 Worker 后端服务，已由本地 KataGo b18 引擎直接生成解析）`,
          status: 'done',
          ...(local.demo ? { demo: local.demo } : {}),
          createdAt: Date.now(),
        },
      ]);
      if (local.demo && payload.mode !== 'game_summary') {
        openDemoAsPresentation(local.demo, payload.moveNum);
      }
      setReviewTask(null);
    },
    [gameId, openDemoAsPresentation, setMessages],
  );

  const handleAskMoveWhy = async () => {
    const tree = treeRef.current;
    const rawCur = tree.current;
    const node =
      !studyMode && rawCur.color !== playerNumColor && rawCur.parent?.parent
        ? rawCur.parent
        : rawCur.parent
          ? rawCur
          : null;
    if (!node) {
      showToast('请先落子后再请老师点评');
      return;
    }

    const startedAt = Date.now();
    setDrillState(null);
    setReviewTask({
      kind: 'move_review',
      stage: 'deep_checking',
      detail: `正在四路验算第 ${node.depth} 手棋理得失...`,
      percent: 35,
      startedAt,
    });

    try {
      const fact =
        (await evaluateMoveNode(node.id, { requireDeep: true, visits: 56 })) ??
        activeFact ??
        undefined;
      if (fact && node.parent) {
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
        detail: `已锁定第 ${node.depth} 手关键变化，围棋老师正在组织讲评...`,
        percent: 82,
        startedAt,
      });

      const sent = askCoach({
        mode: 'move_review',
        nodeId: node.id,
        moveNum: node.depth,
        factSheet: fact,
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
      setReviewTask({
        kind: 'move_review',
        stage: 'error',
        detail: '单手点评分析出错',
        percent: 100,
        startedAt,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handleRequestGameSummary = async () => {
    const tree = treeRef.current;
    const line = tree.mainLine(tree.root).filter((n) => n.parent !== null);
    if (line.length < 4) {
      showToast('棋局手数太少，多下几步再生成整盘复盘吧');
      return;
    }

    setScoringState((prev) =>
      prev ? (prev.mode === 'finished' ? { ...prev, overlayVisible: false } : null) : null,
    );

    const engine = engineRef.current;
    if (!engine || !engineReady) {
      setReviewTask({
        kind: 'game_summary',
        stage: 'error',
        detail: '本地 KataGo b18 引擎尚未准备就绪',
        percent: 100,
        startedAt: Date.now(),
        error: engineError ?? '请等待顶部引擎权重加载完成后再点击整盘复盘',
      });
      return;
    }

    const startedAt = Date.now();
    setReviewTask({
      kind: 'game_summary',
      stage: 'scanning',
      detail: `① 正在扫描全谱胜率波动 (0 / ${line.length} 手)...`,
      percent: 8,
      startedAt,
    });

    try {
      const endNode = line[line.length - 1]!;
      const fullRecipe = tree.recipe(endNode);
      const targetColor: StoneNumColor | 'both' = studyMode ? 'both' : playerNumColor;

      const { promise: scanPromise } = engine.scanGameCrux(
        fullRecipe,
        targetColor,
        (completed, total) => {
          const ratio = total > 0 ? completed / total : 0;
          setReviewTask({
            kind: 'game_summary',
            stage: 'scanning',
            detail: `① 正在快速扫描全谱胜率曲线 (${completed} / ${total} 手)...`,
            percent: Math.round(8 + ratio * 38),
            startedAt,
          });
        },
      );
      const { candidates: cruxList, curve } = await scanPromise;
      setWinrateCurve(curve);

      const pickedMoveNums: number[] = [];
      for (const c of cruxList) {
        if (pickedMoveNums.length >= 4) break;
        if (pickedMoveNums.every((m) => Math.abs(m - c.moveNum) >= 6)) {
          pickedMoveNums.push(c.moveNum);
        }
      }

      const suspectNodes = pickedMoveNums
        .map((m) => line[m - 1])
        .filter((nd): nd is NonNullable<typeof nd> => Boolean(nd));

      for (let i = 0; i < suspectNodes.length; i++) {
        const nd = suspectNodes[i]!;
        setReviewTask({
          kind: 'game_summary',
          stage: 'deep_checking',
          detail: `② 正在四路精算第 ${nd.depth} 手胜负处变化 (${i + 1} / ${suspectNodes.length})...`,
          percent: Math.round(48 + ((i + 0.5) / Math.max(1, suspectNodes.length)) * 34),
          startedAt,
        });
        await evaluateMoveNode(nd.id, { silentActiveFact: true, requireDeep: true, visits: 56 });
      }

      const playerNodes = line.filter((n) => studyMode || n.color === playerNumColor);
      const candidates = playerNodes
        .map((nd) => {
          const hit = factsMapRef.current.get(nd.id);
          return hit ? { nodeId: nd.id, bestMovePrior: hit.bestPrior, factSheet: hit.fact } : null;
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      const moments = selectKeyMoments19(candidates, currentKyuRef.current, { max: 3 });
      setKeyMoments(moments);
      keyMomentsRef.current = moments;

      // 整盘复盘一锁定关键手，立即在左侧棋盘开启叠加式 PPT 幻灯播放器，边看动画边流式接收老师总结
      const deckSlides = buildSlidesFromKeyMoments(moments);
      if (deckSlides.length > 0) {
        const turningIdx = Math.max(
          0,
          moments.findIndex((m) => m.isTurningPoint),
        );
        launchPresentationSlides(deckSlides, turningIdx);
      }

      setReviewTask({
        kind: 'game_summary',
        stage: 'waiting_coach',
        detail:
          moments.length > 0
            ? `③ 已锁定第 ${moments.map((m) => m.moveNum).join('、')} 手关键转折，围棋老师正在撰写复盘报告...`
            : '③ 全谱扫描完毕（发挥稳健无大失误），围棋老师正在生成总结...',
        percent: 88,
        startedAt,
      });

      const sent = askCoach({
        mode: 'game_summary',
        nodeId: tree.current.id,
        moveNum: tree.current.depth,
        keyMoments: moments,
      });

      if (!sent) {
        appendOfflineLocalReply({
          mode: 'game_summary',
          nodeId: tree.current.id,
          moveNum: tree.current.depth,
          keyMoments: moments,
        });
      }
    } catch (err) {
      setReviewTask({
        kind: 'game_summary',
        stage: 'error',
        detail: '整盘复盘过程中出现异常',
        percent: 100,
        startedAt,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handleSendQuestion = async (question: string, displayLabel?: string) => {
    const tree = treeRef.current;
    const cur = tree.current;
    const engine = engineRef.current;
    const selSnapshot = [...selectedPoints];
    const kyu = currentKyuRef.current;

    setAnnotateMode(false);

    let enrichedSelection =
      selSnapshot.length > 0 ? buildBoardSelectionContext19(cur.board, selSnapshot) : null;

    if (selSnapshot.length > 0 && engine && engineReady) {
      setAnalyzingMove(true);
      try {
        const curRecipe = tree.recipe(cur);
        if (
          selSnapshot.length === 1 &&
          cur.board.color[selSnapshot[0]!] === EMPTY &&
          cur.board.isLegal(selSnapshot[0]!)
        ) {
          const candPt = selSnapshot[0]!;
          const { promise } = engine.analyzeFourWay(curRecipe, candPt, 72, kyu);
          const reads = await promise;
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
          const { promise } = engine.analyzePosition(curRecipe, 64, kyu);
          const posAnalysis = await promise;
          enrichedSelection = buildBoardSelectionContext19(cur.board, selSnapshot, {
            analysis: posAnalysis,
          });
        }
      } catch {
        // 本地引擎繁忙时降级使用纯几何气数事实
      } finally {
        setAnalyzingMove(false);
      }
    }

    const fact =
      !enrichedSelection && cur.parent
        ? ((await evaluateMoveNode(cur.id)) ?? undefined)
        : factsMapRef.current.get(cur.id)?.fact;

    const payload = {
      mode: 'free_question' as const,
      nodeId: cur.id,
      moveNum: cur.depth,
      ...(fact ? { factSheet: fact } : {}),
      ...(enrichedSelection ? { boardSelection: enrichedSelection } : {}),
      question,
      ...(displayLabel ? { displayQuestion: displayLabel } : {}),
    };

    const sent = askCoach(payload);
    if (!sent) {
      appendOfflineLocalReply(payload);
    }
  };

  const handleImportSgfText = (sgfText: string, asStudy = true) => {
    try {
      abortAiInFlight();
      const loaded = GameTree19.fromSGF(sgfText);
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
      setPresentationState(null);
      const derivedScoring = asStudy ? null : deriveFinishedScoringFromTree(loaded);
      setScoringState(derivedScoring);
      if (derivedScoring) {
        settledGamesRef.current.add(newId);
      }
      setBoardDemo(null);
      setSpotlightCoord(null);
      setDrillState(null);
      setSelectedPoints([]);
      setAnnotateMode(false);
      setKifuMenuOpen(false);
      setEndMenuOpen(false);
      setReviewTask(null);
      setMessages([]);

      treeRef.current = loaded;
      saveLocalGameSnapshot(newId, {
        sgf: loaded.toSGF(),
        playerColor,
        studyMode: asStudy,
        updatedAt: Date.now(),
      });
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
  };

  const downloadSgfString = (sgf: string, filenameSuffix: string) => {
    const blob = new Blob([sgf], { type: 'application/x-go-sgf;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `go-coach-${filenameSuffix}.sgf`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportCurrentSgf = () => {
    const sgf = treeRef.current.toSGF({
      blackName: playerColor === 'black' ? '学生' : `KataGo (${formatStandardRank(session.profile.currentKyu)})`,
      whiteName: playerColor === 'white' ? '学生' : `KataGo (${formatStandardRank(session.profile.currentKyu)})`,
    });
    downloadSgfString(sgf, `${gameId}-${new Date().toISOString().slice(0, 10)}`);
  };

  const handleExportSavedGameSgf = (targetGameId: string) => {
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
  };

  const handleDeleteSavedGame = (targetGameId: string) => {
    const nextGames = deleteLocalGame(targetGameId);
    setRecentGames(nextGames);
    setMistakes(deleteMistakesByGame(targetGameId));
    if (targetGameId === gameId) {
      const fallback = nextGames[0];
      if (fallback) {
        const hydrated = hydrateTreeFromLocal(fallback.gameId, null, null);
        treeRef.current = hydrated.tree;
        setPlayerColor(hydrated.playerColor);
        const derivedScoring = deriveFinishedScoringFromTree(hydrated.tree);
        setScoringState(derivedScoring);
        if (derivedScoring) {
          settledGamesRef.current.add(fallback.gameId);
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
  };

  const currentBoard = treeRef.current.board;
  const currentNode = treeRef.current.current;
  const totalMainLineMoves = Math.max(0, treeRef.current.mainLine(treeRef.current.root).length - 1);
  const isPlayFinished = !studyMode && !drillState && scoringState?.mode === 'finished';
  const isCountingConfirm = !studyMode && scoringState?.mode === 'confirming';
  const canHumanPlayNow =
    !aiThinking &&
    !isCountingConfirm &&
    !isPlayFinished &&
    (studyMode || Boolean(drillState) || currentBoard.toPlay === playerNumColor);

  const unsolvedMistakeCount = useMemo(
    () => mistakes.filter((m) => m.solvedCount === 0).length,
    [mistakes],
  );

  const liveSelectionContext = useMemo(
    () =>
      selectedPoints.length > 0
        ? buildBoardSelectionContext19(currentBoard, selectedPoints)
        : null,
    [boardVersion, currentBoard, selectedPoints],
  );

  const engineBootStatus = useMemo(() => {
    if (engineReady) return null;
    if (engineError) {
      return {
        shortLabel: '引擎受阻 · 点此设置',
        detail: `引擎加载受阻：${engineError}（可在“设置”中手动导入本地 b18 模型）`,
        isError: true,
        isDownloading: false,
      };
    }
    if (!engineProgress) {
      return {
        shortLabel: '准备引擎…',
        detail: '正在初始化 KataGo b18 引擎...',
        isError: false,
        isDownloading: false,
      };
    }
    const isHuman = engineProgress.modelKey.includes('human');
    const shortNet = isHuman ? '棋风网' : '引擎';
    const netLabel = isHuman ? '人类棋风网络 (humanv0)' : '主分析引擎 (b18)';
    if (engineProgress.phase === 'downloading') {
      const mb = ((engineProgress.loadedBytes ?? 0) / 1048576).toFixed(1);
      const pct = engineProgress.totalBytes
        ? Math.min(100, Math.round(((engineProgress.loadedBytes ?? 0) / engineProgress.totalBytes) * 100))
        : null;
      const totalMb = engineProgress.totalBytes
        ? ` / ${(engineProgress.totalBytes / 1048576).toFixed(1)} MB`
        : '';
      return {
        shortLabel: pct !== null ? `下载${shortNet} ${pct}%` : `下载${shortNet} ${mb}MB`,
        detail: `首次下载${netLabel}权重 (${mb}${totalMb})，完成后永久缓存在本机...`,
        isError: false,
        isDownloading: true,
      };
    }
    if (engineProgress.phase === 'decompressing') {
      return {
        shortLabel: engineProgress.fromCache ? `加载${shortNet}…` : `缓存${shortNet}…`,
        detail: engineProgress.fromCache
          ? `已命中本机缓存，正在秒读${netLabel}...`
          : `正在解压${netLabel}并写入本机持久化缓存...`,
        isError: false,
        isDownloading: false,
      };
    }
    if (engineProgress.phase === 'compiling_gpu') {
      return {
        shortLabel: '编译 WebGPU…',
        detail: '正在编译 WebGPU 神经网络加速管线...',
        isError: false,
        isDownloading: false,
      };
    }
    return {
      shortLabel: '准备引擎…',
      detail: '正在检查本机引擎缓存...',
      isError: false,
      isDownloading: false,
    };
  }, [engineError, engineProgress, engineReady]);

  const activeSlideMoveNum =
    presentationState?.slides[presentationState.slideIdx]?.moveNum ?? null;

  return (
    <div
      className={[
        'flex min-h-dvh flex-col bg-[#f8f7f4] text-stone-900',
        isWorkbenchView ? 'lg:h-dvh lg:max-h-dvh lg:overflow-hidden' : '',
      ].join(' ')}
    >
      {/* 极简定高顶栏（桌面端严格锁定高度 md:h-[52px] md:flex-nowrap 杜绝高度跳变） */}
      <header className="mx-auto flex w-full max-w-7xl shrink-0 flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6 md:h-[52px] md:flex-nowrap">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => openStandalonePage('home')}
            title="返回星弈首页"
            className="flex items-center gap-2 rounded-lg py-0.5 pr-1 text-left transition hover:opacity-80"
          >
            <BrandLogoIcon className="h-7 w-7 shrink-0 drop-shadow-2xs" />
            <h1 className="text-base font-semibold tracking-tight text-stone-900">星弈</h1>
          </button>

          <RankBadge
            profile={session.profile}
            levelBanner={session.levelBanner}
            onClick={() => setNewGameOpen(true)}
          />

          <nav
            aria-label="主路由导航"
            className="inline-flex items-center rounded-xl border border-stone-200/90 bg-stone-100/80 p-0.5 text-xs"
          >
            <button
              type="button"
              onClick={() => openStandalonePage('home')}
              className={[
                'inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold transition',
                activeView === 'home'
                  ? 'bg-white text-stone-900 shadow-2xs'
                  : 'text-stone-600 hover:text-stone-900',
              ].join(' ')}
            >
              <Home className="h-3.5 w-3.5" /> 首页
            </button>

            {isWorkbenchView && (
              <>
                <button
                  type="button"
                  onClick={() => openBoardRoute({ view: 'play', targetGameId: gameId })}
                  className={[
                    'inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold transition',
                    activeView === 'play'
                      ? 'bg-white text-stone-900 shadow-2xs'
                      : 'text-stone-600 hover:text-stone-900',
                  ].join(' ')}
                >
                  <Swords className="h-3.5 w-3.5" /> 对弈
                </button>
                <button
                  type="button"
                  onClick={() =>
                    openBoardRoute({
                      view: 'review',
                      targetGameId: gameId,
                      moveNum: currentNode.depth > 0 ? currentNode.depth : null,
                    })
                  }
                  className={[
                    'inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold transition',
                    activeView === 'review'
                      ? 'bg-white text-stone-900 shadow-2xs'
                      : 'text-stone-600 hover:text-stone-900',
                  ].join(' ')}
                >
                  <BookOpen className="h-3.5 w-3.5" /> 复盘
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => openStandalonePage('games')}
              className={[
                'inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold transition',
                activeView === 'games'
                  ? 'bg-white text-stone-900 shadow-2xs'
                  : 'text-stone-600 hover:text-stone-900',
              ].join(' ')}
            >
              <FolderOpen className="h-3.5 w-3.5" /> 棋谱库
              {recentGames.length > 0 && (
                <span className="rounded-full bg-stone-200/80 px-1.5 text-[10px] text-stone-700">
                  {recentGames.length}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => openStandalonePage('drills')}
              className={[
                'inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold transition',
                activeView === 'drills'
                  ? 'bg-white text-stone-900 shadow-2xs'
                  : 'text-stone-600 hover:text-stone-900',
              ].join(' ')}
            >
              <Target className="h-3.5 w-3.5" /> 错题本
              {unsolvedMistakeCount > 0 && (
                <span className="rounded-full bg-rose-100 px-1.5 text-[10px] font-bold text-rose-700">
                  {unsolvedMistakeCount}
                </span>
              )}
            </button>
          </nav>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {engineBootStatus &&
            (engineBootStatus.isError ? (
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                title={engineBootStatus.detail}
                className="hidden h-7 items-center gap-1.5 rounded-full bg-rose-50 px-2.5 text-xs font-medium whitespace-nowrap text-rose-700 ring-1 ring-rose-200/80 transition hover:bg-rose-100 md:inline-flex"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
                <span>{engineBootStatus.shortLabel}</span>
              </button>
            ) : (
              <span
                title={engineBootStatus.detail}
                className="hidden h-7 items-center gap-1.5 rounded-full bg-stone-200/60 px-2.5 text-xs font-medium whitespace-nowrap text-stone-600 tabular-nums md:inline-flex"
              >
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-500" />
                <span>{engineBootStatus.shortLabel}</span>
              </span>
            ))}

          <button
            type="button"
            onClick={() => setNewGameOpen(true)}
            className="inline-flex h-8 items-center gap-1 rounded-xl bg-stone-900 px-3 text-xs font-semibold text-white shadow-2xs transition hover:bg-stone-800"
          >
            <Plus className="h-3.5 w-3.5" /> 新对局
          </button>

          <div ref={kifuMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setKifuMenuOpen((v) => !v)}
              className="inline-flex h-8 items-center gap-1 rounded-xl border border-stone-200 bg-white px-2.5 text-xs font-medium text-stone-700 shadow-2xs transition hover:bg-stone-50"
              aria-expanded={kifuMenuOpen}
            >
              <span>棋谱</span>
              <ChevronDown className="h-3.5 w-3.5 text-stone-400" />
            </button>

            {kifuMenuOpen && (
              <div className="absolute top-9 right-0 z-40 w-44 overflow-hidden rounded-xl border border-stone-200/90 bg-white py-1 text-xs shadow-lg">
                <button
                  type="button"
                  onClick={() => {
                    setKifuMenuOpen(false);
                    setPhotoModalOpen(true);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-stone-700 transition hover:bg-stone-50"
                >
                  <Camera className="h-3.5 w-3.5 text-stone-500" />
                  <span>拍照识谱导入</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setKifuMenuOpen(false);
                    sgfFileInputRef.current?.click();
                  }}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-stone-700 transition hover:bg-stone-50"
                >
                  <FileUp className="h-3.5 w-3.5 text-stone-500" />
                  <span>导入本地 SGF</span>
                </button>
                {isWorkbenchView && (
                  <>
                    <div className="my-1 border-t border-stone-100" />
                    <button
                      type="button"
                      onClick={() => {
                        setKifuMenuOpen(false);
                        handleExportCurrentSgf();
                      }}
                      className="flex w-full items-center gap-2 px-3 py-2 text-left text-stone-700 transition hover:bg-stone-50"
                    >
                      <Download className="h-3.5 w-3.5 text-stone-500" />
                      <span>导出当前 SGF</span>
                    </button>
                  </>
                )}
                <div className="my-1 border-t border-stone-100" />
                <button
                  type="button"
                  onClick={async () => {
                    setKifuMenuOpen(false);
                    try {
                      await navigator.clipboard.writeText(window.location.href);
                      const suffix =
                        activeView === 'review' && currentNode.depth > 0
                          ? `（复盘第 ${currentNode.depth} 手）`
                          : '';
                      showToast(`已复制当前页面链接${suffix}`);
                    } catch {
                      showToast(`当前链接：${window.location.pathname}${window.location.search}`);
                    }
                  }}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-stone-700 transition hover:bg-stone-50"
                >
                  <Link2 className="h-3.5 w-3.5 text-stone-500" />
                  <span>复制当前链接</span>
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="grid h-8 w-8 place-items-center rounded-xl border border-stone-200 bg-white text-stone-600 shadow-2xs transition hover:bg-stone-50 hover:text-stone-900"
            aria-label="打开设置"
          >
            <Settings className="h-4 w-4" />
          </button>

          <input
            ref={sgfFileInputRef}
            type="file"
            accept=".sgf"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              const txt = await f.text();
              handleImportSgfText(txt, true);
              e.target.value = '';
            }}
          />
        </div>
      </header>

      {/* 移动端窄屏下的脱离文档流引擎下载/异常浮层 */}
      {engineBootStatus && (engineBootStatus.isError || engineBootStatus.isDownloading) && (
        <button
          type="button"
          onClick={() => {
            if (engineBootStatus.isError) setSettingsOpen(true);
          }}
          className={[
            'fixed bottom-16 left-1/2 z-40 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium whitespace-nowrap shadow-lg backdrop-blur md:hidden',
            engineBootStatus.isError
              ? 'bg-rose-950/92 text-rose-50'
              : 'bg-stone-900/90 text-stone-100 tabular-nums',
          ].join(' ')}
        >
          <span
            className={[
              'h-1.5 w-1.5 rounded-full',
              engineBootStatus.isError ? 'bg-rose-400' : 'animate-pulse bg-amber-400',
            ].join(' ')}
          />
          <span>{engineBootStatus.shortLabel}</span>
        </button>
      )}

      {activeView === 'home' && (
        <HomeView
          profile={session.profile}
          recentGames={recentGames}
          mistakes={mistakes}
          engineIsReady={Boolean(engineReady)}
          engineReadyLabel={
            engineReady
              ? `${engineReady.backend.toUpperCase()} 本地引擎已就绪`
              : (engineBootStatus?.shortLabel ?? '引擎准备中…')
          }
          onStartQuickGame={handleStartNewGame}
          onOpenPlay={(id) => openBoardRoute({ view: 'play', targetGameId: id })}
          onOpenReview={(id) => openBoardRoute({ view: 'review', targetGameId: id })}
          onPracticeMistake={(item) =>
            openBoardRoute({
              view: 'review',
              targetGameId: item.gameId,
              moveNum: item.moveNum,
              drillItem: item,
            })
          }
          onOpenPhotoImport={() => setPhotoModalOpen(true)}
          onImportSgfClick={() => sgfFileInputRef.current?.click()}
          onOpenGamesLibrary={() => openStandalonePage('games')}
          onOpenDrillsBook={() => openStandalonePage('drills')}
        />
      )}

      {activeView === 'games' && (
        <GamesLibraryView
          currentGameId={gameId}
          games={recentGames}
          mistakes={mistakes}
          onOpenPlay={(id) => openBoardRoute({ view: 'play', targetGameId: id })}
          onOpenReview={(id) => openBoardRoute({ view: 'review', targetGameId: id })}
          onStartNewGame={() => setNewGameOpen(true)}
          onImportSgfClick={() => sgfFileInputRef.current?.click()}
          onOpenPhotoImport={() => setPhotoModalOpen(true)}
          onExportGameSgf={handleExportSavedGameSgf}
          onCopyGameLink={async (path, label) => {
            const fullUrl = `${window.location.origin}${path}`;
            try {
              await navigator.clipboard.writeText(fullUrl);
              showToast(`已复制「${label}」独立链接`);
            } catch {
              showToast(fullUrl);
            }
          }}
          onDeleteGame={handleDeleteSavedGame}
        />
      )}

      {activeView === 'drills' && (
        <DrillsBookView
          mistakes={mistakes}
          profile={session.profile}
          onPracticeMistake={(item) =>
            openBoardRoute({
              view: 'review',
              targetGameId: item.gameId,
              moveNum: item.moveNum,
              drillItem: item,
            })
          }
          onInspectSolution={(item) =>
            openBoardRoute({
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
          onBackToBoard={() => openStandalonePage('home')}
        />
      )}

      {/* 定高双栏主工作台 */}
      {isWorkbenchView && (
        <main className="mx-auto grid min-h-0 w-full max-w-7xl flex-1 grid-cols-1 gap-4 px-4 pb-4 sm:px-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(360px,0.82fr)] lg:grid-rows-[minmax(0,1fr)] lg:overflow-hidden">
          <section className="flex min-h-0 flex-col items-center justify-center gap-2.5 lg:h-full">
            <Board19Svg
              board={currentBoard}
              demoBaseBoard={
                boardDemo?.fromNodeId
                  ? (treeRef.current.findNodeById(boardDemo.fromNodeId)?.board ?? null)
                  : null
              }
              lastMove={currentNode.isPass ? PASS : currentNode.move}
              interactive={canHumanPlayNow}
              confirmTap={confirmTap}
              showLiberties={showLiberties}
              hintCoord={hintCoord}
              spotlightCoord={spotlightCoord}
              demo={boardDemo}
              presentation={
                presentationState && activePresentationBranch
                  ? {
                      branch: activePresentationBranch,
                      step: presentationState.step,
                    }
                  : null
              }
              presentationOverlay={
                presentationState && activePresentationBranch ? (
                  <BoardPresentationOverlay
                    slides={presentationState.slides}
                    activeSlideIdx={presentationState.slideIdx}
                    activeBranch={activePresentationBranch}
                    currentStep={presentationState.step}
                    playing={presentationState.playing}
                    onSelectSlide={(idx) => {
                      const safeIdx = Math.max(
                        0,
                        Math.min(presentationState.slides.length - 1, idx),
                      );
                      const nextSlide = presentationState.slides[safeIdx]!;
                      const defaultBr =
                        nextSlide.branches.find((b) => b.key === nextSlide.defaultBranchKey) ??
                        nextSlide.branches[0]!;
                      setPresentationState({
                        ...presentationState,
                        slideIdx: safeIdx,
                        branchKey: defaultBr.key,
                        step: 1,
                        playing: defaultBr.frames.length > 1,
                      });
                      if (studyMode && nextSlide.moveNum > 0) {
                        goToMainLineMove(treeRef.current, nextSlide.moveNum);
                        bumpTree();
                      }
                    }}
                    onSelectBranch={(key) => {
                      const slide = presentationState.slides[presentationState.slideIdx];
                      const br = slide?.branches.find((b) => b.key === key);
                      if (!br) return;
                      setPresentationState({
                        ...presentationState,
                        branchKey: key,
                        step: 1,
                        playing: br.frames.length > 1,
                      });
                    }}
                    onSelectStep={(step) => {
                      setPresentationState((prev) =>
                        prev ? { ...prev, step, playing: false } : null,
                      );
                    }}
                    onTogglePlay={() => {
                      setPresentationState((prev) => {
                        if (!prev) return null;
                        const total = activePresentationBranch.frames.length;
                        if (!prev.playing && prev.step >= total) {
                          return { ...prev, step: 1, playing: true };
                        }
                        return { ...prev, playing: !prev.playing };
                      });
                    }}
                    onPracticeMoment={handlePracticeKeyMoment}
                    onPracticeCurrentSlide={handlePracticeActivePresentationSlide}
                    onClose={() => setPresentationState(null)}
                  />
                ) : null
              }
              onSelectPresentationStep={(step) => {
                setPresentationState((prev) =>
                  prev ? { ...prev, step, playing: false } : null,
                );
              }}
              onTogglePresentationBranch={() => {
                setPresentationState((prev) => {
                  if (!prev) return null;
                  const slide = prev.slides[prev.slideIdx];
                  if (!slide || slide.branches.length < 2) return prev;
                  const other =
                    slide.branches.find((b) => b.key !== prev.branchKey) ?? slide.branches[0]!;
                  return {
                    ...prev,
                    branchKey: other.key,
                    step: 1,
                    playing: other.frames.length > 1,
                  };
                });
              }}
              scoringView={
                !studyMode &&
                !presentationState &&
                !boardDemo &&
                scoringState?.score &&
                (scoringState.mode === 'confirming' || scoringState.overlayVisible)
                  ? {
                      deadStones: scoringState.deadStones,
                      owner: scoringState.score.owner,
                      interactiveDeadToggle: scoringState.mode === 'confirming',
                    }
                  : null
              }
              territoryView={
                !presentationState &&
                !boardDemo &&
                !isCountingConfirm &&
                !(scoringState?.overlayVisible) &&
                judgmentOpen &&
                judgmentData
                  ? {
                      blackOwnership: judgmentData.blackOwnership,
                      deadStones: judgmentData.deadStones,
                    }
                  : null
              }
              onDismissTerritoryView={() => setJudgmentOpen(false)}
              scoringOverlay={
                !studyMode && scoringState?.overlayVisible ? (
                  <BoardScoringOverlay
                    mode={scoringState.mode}
                    playerNumColor={playerNumColor}
                    headlineZh={scoringState.headlineZh}
                    sublineZh={scoringState.sublineZh}
                    score={scoringState.score}
                    onConfirmScore={handleConfirmManualScore}
                    onCancelConfirm={() => setScoringState(null)}
                    onRequestGameSummary={() => void handleRequestGameSummary()}
                    onStartNewGame={() => setNewGameOpen(true)}
                    onClose={() => {
                      if (scoringState.mode === 'confirming') {
                        setScoringState(null);
                      } else {
                        setScoringState((prev) =>
                          prev ? { ...prev, overlayVisible: false } : null,
                        );
                      }
                    }}
                  />
                ) : judgmentOpen && judgmentData ? (
                  <BoardScoringOverlay
                    mode="judgment"
                    playerNumColor={playerNumColor}
                    headlineZh={judgmentData.headlineZh}
                    judgment={judgmentData}
                    judgmentLoading={judgmentLoading}
                    canEnterCounting={!studyMode && !isPlayFinished && currentNode.depth >= 20}
                    onEnterCounting={() => {
                      setJudgmentOpen(false);
                      void handleOpenManualCounting();
                    }}
                    onClose={() => setJudgmentOpen(false)}
                  />
                ) : null
              }
              onToggleDeadStoneChain={handleToggleDeadStoneChain}
              drillPromptMove={Boolean(drillState)}
              annotateMode={annotateMode}
              selectedPoints={selectedPoints}
              onChangeSelectedPoints={(pts) => {
                setPresentationState(null);
                setBoardDemo(null);
                setSelectedPoints(pts);
              }}
              onExitAnnotateMode={() => setAnnotateMode(false)}
              onExitDemoPreview={() => {
                setPresentationState(null);
                setBoardDemo(null);
                setSpotlightCoord(null);
              }}
              onPlayPoint={handlePlayPoint}
            />

            {/* 棋盘下方单一固定高度控制栏（严格锁定 h-11 = 44px，对弈/点目/终局/复盘切换零抖动） */}
            <div className="flex h-11 w-full max-w-[760px] shrink-0 items-center justify-between gap-3 rounded-2xl border border-stone-200/80 bg-white px-3.5 text-xs shadow-2xs">
              {studyMode ? (
                <>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleJumpMoveNumber(0)}
                      disabled={currentNode.depth === 0}
                      className="grid h-7 w-7 place-items-center rounded-lg text-stone-600 transition hover:bg-stone-100 hover:text-stone-900 disabled:opacity-30"
                      title="回到开局 (第 0 手)"
                    >
                      <ChevronFirst className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleStepBy(-1)}
                      disabled={currentNode.depth === 0}
                      className="grid h-7 w-7 place-items-center rounded-lg text-stone-600 transition hover:bg-stone-100 hover:text-stone-900 disabled:opacity-30"
                      title="上一手 (←)"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="flex min-w-[100px] flex-1 items-center gap-2.5">
                    <input
                      type="range"
                      min={0}
                      max={Math.max(1, totalMainLineMoves)}
                      disabled={totalMainLineMoves === 0}
                      value={Math.min(currentNode.depth, totalMainLineMoves)}
                      onChange={(e) => handleJumpMoveNumber(Number(e.target.value))}
                      className="h-1.5 w-full cursor-pointer accent-stone-800 disabled:opacity-30"
                      aria-label="复盘手数进度条"
                    />
                    <span className="shrink-0 font-mono text-[11px] font-medium text-stone-600 tabular-nums">
                      {currentNode.depth} / {totalMainLineMoves}
                    </span>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleStepBy(1)}
                      disabled={currentNode.depth >= totalMainLineMoves && currentNode.children.length === 0}
                      className="grid h-7 w-7 place-items-center rounded-lg text-stone-600 transition hover:bg-stone-100 hover:text-stone-900 disabled:opacity-30"
                      title="下一手 (→)"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleJumpMoveNumber(totalMainLineMoves)}
                      disabled={currentNode.depth >= totalMainLineMoves}
                      className="grid h-7 w-7 place-items-center rounded-lg text-stone-600 transition hover:bg-stone-100 hover:text-stone-900 disabled:opacity-30"
                      title="跳至终局末手"
                    >
                      <ChevronLast className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleToggleTerritoryJudgment}
                      aria-pressed={judgmentOpen}
                      className={[
                        'inline-flex h-7 shrink-0 items-center gap-1 rounded-lg px-2.5 text-xs font-medium transition',
                        judgmentOpen
                          ? 'bg-stone-900 text-white'
                          : 'border border-stone-200 bg-white text-stone-700 hover:bg-stone-100 hover:text-stone-900',
                      ].join(' ')}
                      title="一键查看当前手黑白领地与目数形势判断"
                    >
                      <Scale className="h-3.5 w-3.5" />
                      <span>形势判断</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => openBoardRoute({ view: 'play', targetGameId: gameId })}
                      className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 px-2.5 text-xs font-medium text-stone-700 transition hover:bg-stone-100 hover:text-stone-900"
                      title={`切换至 ${buildAppUrl({ view: 'play', gameId })} 由 AI 继续对弈`}
                    >
                      <Play className="h-3 w-3" /> 续弈
                    </button>
                  </div>
                </>
              ) : isPlayFinished && scoringState ? (
                <>
                  <div className="flex min-w-0 items-center gap-2 truncate text-xs">
                    <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500" />
                    <span className="truncate font-semibold text-stone-800">
                      已终局 · {scoringState.headlineZh}
                    </span>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={handleUndo}
                      disabled={!currentNode.parent}
                      className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-medium text-stone-500 transition hover:bg-stone-100 hover:text-stone-900 disabled:opacity-35"
                      title="撤回终局状态并退回上一手"
                    >
                      <RotateCcw className="h-3.5 w-3.5" /> 悔棋
                    </button>
                    <button
                      type="button"
                      onClick={handleToggleTerritoryJudgment}
                      aria-pressed={judgmentOpen}
                      className={[
                        'inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-medium transition',
                        judgmentOpen
                          ? 'bg-stone-900 text-white'
                          : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900',
                      ].join(' ')}
                    >
                      <Scale className="h-3.5 w-3.5" />
                      <span>形势判断</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setJudgmentOpen(false);
                        setScoringState((prev) =>
                          prev ? { ...prev, overlayVisible: !prev.overlayVisible } : null,
                        );
                      }}
                      className={[
                        'inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-xs font-medium transition',
                        scoringState.overlayVisible
                          ? 'bg-stone-900 text-white'
                          : 'bg-stone-100 text-stone-700 hover:bg-stone-200/80 hover:text-stone-900',
                      ].join(' ')}
                    >
                      <Calculator className="h-3.5 w-3.5" />
                      <span>{scoringState.overlayVisible ? '收起结算' : '结算结果'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleRequestGameSummary()}
                      className="inline-flex h-7 items-center gap-1 rounded-lg bg-amber-500/15 px-2.5 text-xs font-semibold text-amber-900 transition hover:bg-amber-500/25"
                    >
                      <Sparkles className="h-3.5 w-3.5 text-amber-600" /> 整盘复盘
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex min-w-0 items-center gap-2 truncate text-xs text-stone-600">
                    <span className="inline-flex shrink-0 items-center gap-1.5 font-medium text-stone-800">
                      <span
                        className={[
                          'h-2.5 w-2.5 rounded-full',
                          isCountingConfirm
                            ? 'bg-emerald-500'
                            : currentBoard.toPlay === BLACK
                              ? 'bg-stone-900'
                              : 'bg-white ring-1 ring-stone-400',
                        ].join(' ')}
                      />
                      {isCountingConfirm
                        ? '点目确认中（点击死子可切换归属）'
                        : aiThinking
                          ? 'AI 思考中...'
                          : `轮到${currentBoard.toPlay === BLACK ? '黑棋' : '白棋'} · 第 ${currentNode.depth} 手`}
                    </span>
                    {!isCountingConfirm &&
                      currentNode.isPass &&
                      currentNode.color !== playerNumColor && (
                        <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                          AI 已停一手
                        </span>
                      )}
                    {!isCountingConfirm &&
                      (currentBoard.captures[BLACK] > 0 || currentBoard.captures[WHITE] > 0) && (
                        <span className="hidden truncate text-stone-400 sm:inline">
                          提子 黑{currentBoard.captures[BLACK]}·白{currentBoard.captures[WHITE]}
                        </span>
                      )}
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={handleUndo}
                      disabled={!currentNode.parent && !isCountingConfirm}
                      className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-medium text-stone-600 transition hover:bg-stone-100 hover:text-stone-900 disabled:opacity-35"
                    >
                      <RotateCcw className="h-3.5 w-3.5" /> 悔棋
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleHint()}
                      disabled={!engineReady || aiThinking || isCountingConfirm}
                      className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-medium text-stone-600 transition hover:bg-stone-100 hover:text-stone-900 disabled:opacity-35"
                    >
                      <Lightbulb className="h-3.5 w-3.5 text-amber-600" /> 支一招
                    </button>
                    <button
                      type="button"
                      onClick={handleToggleTerritoryJudgment}
                      disabled={isCountingConfirm}
                      aria-pressed={judgmentOpen}
                      className={[
                        'inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-medium transition disabled:opacity-35',
                        judgmentOpen
                          ? 'bg-stone-900 text-white'
                          : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900',
                      ].join(' ')}
                      title="一键查看当前黑白领地分布与目数形势判断"
                    >
                      <Scale className="h-3.5 w-3.5" />
                      <span>
                        形势<span className="hidden sm:inline">判断</span>
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handlePass()}
                      disabled={!canHumanPlayNow}
                      className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-medium text-stone-600 transition hover:bg-stone-100 hover:text-stone-900 disabled:opacity-35"
                    >
                      <SkipForward className="h-3.5 w-3.5" /> 停一手
                    </button>

                    <div ref={endMenuRef} className="relative">
                      <button
                        type="button"
                        onClick={() => setEndMenuOpen((v) => !v)}
                        disabled={!currentNode.parent && treeRef.current.setup.length === 0}
                        aria-expanded={endMenuOpen}
                        className={[
                          'inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-medium transition disabled:opacity-35',
                          endMenuOpen || isCountingConfirm
                            ? 'bg-stone-900 text-white'
                            : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900',
                        ].join(' ')}
                      >
                        <Flag className="h-3.5 w-3.5" />
                        <span>结束</span>
                      </button>

                      {endMenuOpen && (
                        <div className="absolute right-0 bottom-9 z-40 w-44 overflow-hidden rounded-xl border border-stone-200/90 bg-white py-1 text-xs shadow-lg">
                          <button
                            type="button"
                            onClick={() => void handleOpenManualCounting()}
                            className="flex w-full items-center gap-2 px-3 py-2 text-left text-stone-700 transition hover:bg-stone-50"
                          >
                            <Calculator className="h-3.5 w-3.5 text-emerald-600" />
                            <span>点目结算</span>
                          </button>
                          <div className="my-1 border-t border-stone-100" />
                          <button
                            type="button"
                            onClick={handleManualResign}
                            className="flex w-full items-center gap-2 px-3 py-2 text-left font-medium text-rose-600 transition hover:bg-rose-50/70"
                          >
                            <Flag className="h-3.5 w-3.5 text-rose-500" />
                            <span>投子认输</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          </section>

          <CoachPanel
            connected={session.connected}
            llmConfigured={session.llmConfigured}
            messages={session.messages}
            latestFact={activeFact}
            keyMoments={keyMoments}
            winrateCurve={winrateCurve}
            currentMoveNum={currentNode.depth}
            totalMoves={totalMainLineMoves}
            playerColor={playerColor}
            activeSpotlightCoord={spotlightCoord}
            presentationOpen={Boolean(presentationState)}
            activeSlideMoveNum={activeSlideMoveNum}
            drillActive={Boolean(drillState)}
            drillFeedback={drillState?.feedback ?? null}
            analyzingMove={analyzingMove}
            reviewTask={reviewTask}
            runningToolLabel={session.runningToolLabel}
            speechSupported={speech.supported}
            autoSpeak={speech.autoSpeak}
            speakingId={speech.speakingId}
            annotateMode={annotateMode}
            selectionContext={liveSelectionContext}
            onDismissReviewError={() => setReviewTask(null)}
            onToggleAnnotateMode={() => {
              setDrillState(null);
              setPresentationState(null);
              setJudgmentOpen(false);
              setAnnotateMode((v) => !v);
            }}
            onClearSelection={() => {
              setSelectedPoints([]);
              setAnnotateMode(false);
            }}
            onToggleAutoSpeak={() => speech.toggleAutoSpeak()}
            onSpeakMessage={(m) => speech.speakText(m.content, m.id)}
            onStopSpeaking={speech.stopSpeaking}
            onStartDrill={handleStartDrill}
            onOpenLatestFactPresentation={handleOpenLatestFactPresentation}
            onOpenMomentSlide={handleOpenMomentSlide}
            onOpenMovePresentation={(moveNum, msg) => void handleOpenMovePresentation(moveNum, msg)}
            onOpenMessagePresentation={(msg) => void handleOpenMessagePresentation(msg)}
            onAskMoveWhy={() => void handleAskMoveWhy()}
            onRequestGameSummary={() => void handleRequestGameSummary()}
            onJumpToNode={(nodeId, demo) => {
              const nd = treeRef.current.findNodeById(nodeId);
              if (nd) {
                if (studyMode) {
                  treeRef.current.goTo(nd);
                  bumpTree();
                } else {
                  treeRef.current.goTo(nd);
                  setActiveView('review');
                  pushAppRoute({ view: 'review', gameId, moveNum: nd.depth > 0 ? nd.depth : null });
                  bumpTree();
                }
                setActiveFact(factsMapRef.current.get(nodeId)?.fact ?? null);
                if (demo) {
                  openDemoAsPresentation(demo, nd.depth);
                } else {
                  setPresentationState(null);
                  setBoardDemo(null);
                }
              }
            }}
            onJumpToMoveNumber={(targetMove) => {
              setSpotlightCoord(null);
              setPresentationState(null);
              if (!studyMode) {
                goToMainLineMove(treeRef.current, targetMove);
                setActiveView('review');
                pushAppRoute({ view: 'review', gameId, moveNum: targetMove > 0 ? targetMove : null });
                setBoardDemo(null);
                setActiveFact(factsMapRef.current.get(treeRef.current.current.id)?.fact ?? null);
                bumpTree();
                return;
              }
              handleJumpMoveNumber(targetMove);
            }}
            onSpotlightCoord={(coord, contextMsg) => {
              setSpotlightCoord(coord);
              if (coord && contextMsg?.nodeId && !presentationState) {
                const nd = treeRef.current.findNodeById(contextMsg.nodeId);
                if (nd && studyMode && treeRef.current.current.id !== nd.id) {
                  treeRef.current.goTo(nd);
                  bumpTree();
                } else if (nd && !studyMode && !boardDemo) {
                  setBoardDemo({ fromNodeId: nd.id, moves: [], highlights: [] });
                }
              }
            }}
            onSendQuestion={(q, label) => void handleSendQuestion(q, label)}
          />
        </main>
      )}

      {toastMsg && (
        <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full bg-stone-900/92 px-4 py-2 text-xs font-medium text-white shadow-xl backdrop-blur">
          {toastMsg}
        </div>
      )}

      <PhotoImportModal
        open={photoModalOpen}
        onClose={() => setPhotoModalOpen(false)}
        onImportSgf={(sgf, importMode) => handleImportSgfText(sgf, importMode === 'numbered')}
      />

      <NewGameDialog
        open={newGameOpen}
        currentKyu={session.profile.currentKyu}
        playerColor={playerColor}
        handicap={treeRef.current.handicap}
        onClose={() => setNewGameOpen(false)}
        onStartNewGame={handleStartNewGame}
      />

      <SettingsDialog
        open={settingsOpen}
        passcode={passcode}
        confirmTap={confirmTap}
        showLiberties={showLiberties}
        hasHumanNet={Boolean(engineReady?.humanModelName)}
        engineSummary={
          engineReady
            ? `${engineReady.backend.toUpperCase()} · ${engineReady.humanModelName ? 'b18 + humanv0 双网' : 'b18 级位校准单网'}`
            : '加载中 / 未就绪'
        }
        onClose={() => setSettingsOpen(false)}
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
