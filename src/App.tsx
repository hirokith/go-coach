import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Download,
  FileUp,
  Lightbulb,
  Plus,
  RotateCcw,
  Settings,
  SkipForward,
} from 'lucide-react';
import type { BoardDemoInstruction, KeyMomentItem, MoveFactSheet, PlayerColor } from '../shared/types';
import { formatStandardRank } from '../shared/types';
import { Board19Svg } from './components/Board19Svg';
import { CoachPanel } from './components/CoachPanel';
import { PhotoImportModal } from './components/PhotoImportModal';
import { RankBadge } from './components/RankBadge';
import { SettingsDialog } from './components/SettingsDialog';
import { BLACK, coordToPt, PASS, ptToCoord, type StoneNumColor, WHITE } from './core/board19';
import { buildMoveFactSheet19, selectKeyMoments19 } from './core/explain19';
import { applyGameOutcomeToProfile } from './core/rankLadder';
import { GameTree19, ILLEGAL_REASON_ZH } from './core/sgf';
import { type EngineReadyStatus, KataGoClient19 } from './engine/client';
import { clearCachedModels, type ModelLoadProgress } from './engine/modelCache';
import { estimateDeadStones19 } from './engine/mcts19';
import { useCoachSession } from './hooks/useCoachSession';
import { useSpeechSynthesis } from './hooks/useSpeechSynthesis';

const DEFAULT_GAME_ID = (() => {
  try {
    const existing = localStorage.getItem('go-coach:game-id');
    if (existing) return existing;
    const created = `g_${Date.now().toString(36)}`;
    localStorage.setItem('go-coach:game-id', created);
    return created;
  } catch {
    return 'default_game';
  }
})();

export default function App() {
  const [gameId, setGameId] = useState<string>(DEFAULT_GAME_ID);
  const [passcode, setPasscode] = useState<string>(() => {
    try {
      return localStorage.getItem('go-coach:passcode') ?? '';
    } catch {
      return '';
    }
  });

  const treeRef = useRef<GameTree19>(new GameTree19({ komi: 7.5 }));
  const [boardVersion, setBoardVersion] = useState(0);
  const bumpTree = useCallback(() => setBoardVersion((v) => v + 1), []);

  const [playerColor, setPlayerColor] = useState<PlayerColor>('black');
  const [studyMode, setStudyMode] = useState(false); // 导入棋谱复盘时双方都不自动落子
  const [confirmTap, setConfirmTap] = useState<boolean>(() => {
    if (typeof navigator === 'undefined') return false;
    return /iPad|Tablet|Touch/i.test(navigator.userAgent) || navigator.maxTouchPoints > 1;
  });
  const [showLiberties, setShowLiberties] = useState(false);

  // KataGo 引擎与模型下载进度
  const engineRef = useRef<KataGoClient19 | null>(null);
  if (!engineRef.current && typeof Worker !== 'undefined') {
    engineRef.current = new KataGoClient19();
  }
  const [engineReady, setEngineReady] = useState<EngineReadyStatus | null>(null);
  const [engineProgress, setEngineProgress] = useState<ModelLoadProgress | null>(null);
  const [engineError, setEngineError] = useState<string | null>(null);
  const [aiThinking, setAiThinking] = useState(false);
  const [analyzingMove, setAnalyzingMove] = useState(false);

  // 教练数据：按 nodeId 缓存每步棋的 MoveFactSheet 与 bestMovePrior
  const factsMapRef = useRef<Map<string, { fact: MoveFactSheet; bestPrior: number }>>(new Map());
  const [activeFact, setActiveFact] = useState<MoveFactSheet | null>(null);
  const [keyMoments, setKeyMoments] = useState<KeyMomentItem[]>([]);
  const [boardDemo, setBoardDemo] = useState<BoardDemoInstruction | null>(null);
  const [hintCoord, setHintCoord] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // 错手重练（Drill Mistake）状态
  const [drillState, setDrillState] = useState<{
    parentNodeId: string;
    expectedCoord: string;
    topCoords: string[];
    feedback: string | null;
  } | null>(null);

  const [photoModalOpen, setPhotoModalOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const sgfFileInputRef = useRef<HTMLInputElement>(null);

  const speech = useSpeechSynthesis(true);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => setToastMsg((cur) => (cur === msg ? null : cur)), 3200);
  }, []);

  // 处理云端 Coach Agent 下发的 `analyze_variation` 工具请求（在本地 KataGo b18 上真实推演分支）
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

      const firstMove = appliedMoves[0]![0];
      const { promise } = engine.analyzeFourWay(baseRecipe, firstMove, 90, session.profile.currentKyu);
      const reads = await promise;
      const bAfterFirst = startNode.board.clone();
      bAfterFirst.play(firstMove);
      const firstFact = buildMoveFactSheet19({
        moveNum: startNode.depth + 1,
        beforeBoard: startNode.board,
        afterBoard: bAfterFirst,
        move: firstMove,
        kyu: session.profile.currentKyu,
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

  const session = useCoachSession({
    gameId,
    passcode,
    onRemoteSessionHydrate: ({ sgf, playerColor: remoteColor }) => {
      if (treeRef.current.root.children.length === 0 && sgf.includes(';B[') || sgf.includes(';W[')) {
        try {
          const loaded = GameTree19.fromSGF(sgf);
          let last = loaded.root;
          while (last.children[0]) last = last.children[0];
          loaded.goTo(last);
          treeRef.current = loaded;
          setPlayerColor(remoteColor);
          bumpTree();
        } catch {
          // ignore malformed remote SGF
        }
      }
    },
    onBoardDemo: (demo) => {
      if (demo.fromNodeId) {
        const nd = treeRef.current.findNodeById(demo.fromNodeId);
        if (nd) {
          treeRef.current.goTo(nd);
          bumpTree();
        }
      }
      setBoardDemo(demo);
    },
    onAnalyzeVariationTool: handleAnalyzeVariationTool,
    onAssistantMessageComplete: (msg) => {
      if (speech.autoSpeak && msg.content) {
        speech.speakText(msg.content, msg.id);
      }
    },
  });

  // 初始化 KataGo b18 引擎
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

  // 分析指定玩家节点（4 路对比搜索）并在出现明显失误时自动请老师点评
  const evaluateMoveNode = useCallback(
    async (nodeId: string, autoAskOnMistake: boolean) => {
      const engine = engineRef.current;
      if (!engine || !engineReady) return null;
      const cached = factsMapRef.current.get(nodeId);
      if (cached) {
        setActiveFact(cached.fact);
        return cached.fact;
      }

      const tree = treeRef.current;
      const node = tree.findNodeById(nodeId);
      if (!node || !node.parent) return null;

      setAnalyzingMove(true);
      try {
        const beforeRecipe = tree.recipe(node.parent);
        const { promise } = engine.analyzeFourWay(
          beforeRecipe,
          node.move,
          72,
          session.profile.currentKyu,
        );
        const reads = await promise;
        const fact = buildMoveFactSheet19({
          moveNum: node.depth,
          beforeBoard: node.parent.board,
          afterBoard: node.board,
          move: node.move,
          kyu: session.profile.currentKyu,
          reads,
        });
        const bestPrior = reads.before.moves[0]?.prior ?? 0.1;
        factsMapRef.current.set(nodeId, { fact, bestPrior });
        if (tree.current.id === nodeId || tree.current.parent?.id === nodeId) {
          setActiveFact(fact);
        }

        if (
          autoAskOnMistake &&
          (fact.grade === 'mistake' || fact.grade === 'blunder') &&
          fact.ptLoss >= 4.5
        ) {
          session.askCoach({
            mode: 'move_review',
            nodeId,
            moveNum: node.depth,
            factSheet: fact,
          });
        }
        return fact;
      } catch {
        return null;
      } finally {
        setAnalyzingMove(false);
      }
    },
    [engineReady, session],
  );

  // AI 自动应手
  const triggerAiReplyIfNeeded = useCallback(async () => {
    const engine = engineRef.current;
    const tree = treeRef.current;
    if (!engine || !engineReady || studyMode || drillState) return;
    if (tree.isOver() || tree.toPlay === playerNumColor) return;

    setAiThinking(true);
    try {
      const recipe = tree.recipe(tree.current);
      const { move, analysis } = await engine.selectBotMove(recipe, session.profile.currentKyu);
      const child = tree.play(move);
      bumpTree();

      if (child) {
        session.syncGame({
          sgf: tree.toSGF(),
          playerColor,
          currentKyu: session.profile.currentKyu,
        });

        // 双方连续停一手终局：自动数目并触发段位升降级
        if (tree.isOver()) {
          const dead = estimateDeadStones19(tree.board, analysis.blackOwnership);
          const sc = tree.scoreChinese(dead);
          showToast(`对局结束：${sc.resultZh}`);
          const outcome =
            sc.winner === 0 ? 'draw' : sc.winner === playerNumColor ? 'win' : 'loss';
          const mistakeTags = [...factsMapRef.current.values()].flatMap((v) => v.fact.tacticalTags);
          session.recordOutcome(outcome, Math.abs(sc.margin), mistakeTags);
          session.setProfile((prev) =>
            applyGameOutcomeToProfile(prev, outcome, {
              marginAbs: Math.abs(sc.margin),
              mistakeTags,
            }).next,
          );
        }
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'AI 思考出错');
    } finally {
      setAiThinking(false);
    }
  }, [bumpTree, drillState, engineReady, playerColor, playerNumColor, session, showToast, studyMode]);

  useEffect(() => {
    if (engineReady && !studyMode && !drillState && treeRef.current.toPlay !== playerNumColor) {
      void triggerAiReplyIfNeeded();
    }
  }, [boardVersion, engineReady, studyMode, drillState, playerNumColor, triggerAiReplyIfNeeded]);

  // 玩家点击棋盘落子
  const handlePlayPoint = useCallback(
    (p: number) => {
      if (aiThinking) return;
      const tree = treeRef.current;
      setBoardDemo(null);
      setHintCoord(null);

      // 错手重练判定模式
      if (drillState) {
        const coord = ptToCoord(p);
        if (coord === drillState.expectedCoord || drillState.topCoords.includes(coord)) {
          setDrillState(null);
          const played = tree.play(p);
          bumpTree();
          showToast(`太棒了！${coord} 正是老师推荐的好点！`);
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

      session.syncGame({
        sgf: tree.toSGF(),
        playerColor,
        currentKyu: session.profile.currentKyu,
      });

      if (node.color === playerNumColor || studyMode) {
        void evaluateMoveNode(node.id, !studyMode);
      }
    },
    [aiThinking, bumpTree, drillState, evaluateMoveNode, playerColor, playerNumColor, session, showToast, studyMode, triggerAiReplyIfNeeded],
  );

  const handlePass = () => {
    if (aiThinking) return;
    const node = treeRef.current.pass();
    if (!node) return;
    setBoardDemo(null);
    bumpTree();
    session.syncGame({
      sgf: treeRef.current.toSGF(),
      playerColor,
      currentKyu: session.profile.currentKyu,
    });
  };

  const handleUndo = () => {
    if (aiThinking) return;
    const tree = treeRef.current;
    setBoardDemo(null);
    setDrillState(null);
    tree.undo();
    // 对弈模式下连退两步回到玩家回合
    if (!studyMode && tree.current.parent && tree.toPlay !== playerNumColor) {
      tree.undo();
    }
    const cached = factsMapRef.current.get(tree.current.id);
    setActiveFact(cached?.fact ?? null);
    bumpTree();
  };

  const handleStepForward = () => {
    const tree = treeRef.current;
    setBoardDemo(null);
    tree.redo();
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
    const { promise } = engine.analyzePosition(recipe, 64, session.profile.currentKyu);
    const an = await promise;
    const top = an.moves[0];
    if (top && top.move !== PASS) {
      const c = ptToCoord(top.move);
      setHintCoord(c);
      showToast(`提示选点：${c}`);
    }
  };

  const handleStartNewGame = (opts: { kyu: number; playerColor: PlayerColor; handicap: number }) => {
    const newId = `g_${Date.now().toString(36)}`;
    try {
      localStorage.setItem('go-coach:game-id', newId);
    } catch {
      // ignore
    }
    factsMapRef.current.clear();
    setActiveFact(null);
    setKeyMoments([]);
    setBoardDemo(null);
    setHintCoord(null);
    setDrillState(null);
    setStudyMode(false);
    setPlayerColor(opts.playerColor);
    session.setProfile((prev) => ({ ...prev, currentKyu: opts.kyu }));
    session.setMessages([]);

    treeRef.current = new GameTree19({
      komi: opts.handicap >= 2 ? 0.5 : 7.5,
      handicap: opts.handicap,
    });
    setGameId(newId);
    bumpTree();
  };

  // 启动错手重练：退回失误手父节点，隐藏答案让孩子重找
  const handleStartDrill = () => {
    if (!activeFact) return;
    const tree = treeRef.current;
    const targetNode =
      [...factsMapRef.current.entries()].find(([, v]) => v.fact === activeFact)?.[0] ??
      tree.current.id;
    const nd = tree.findNodeById(targetNode);
    if (!nd || !nd.parent) return;

    tree.goTo(nd.parent);
    setBoardDemo(null);
    setHintCoord(null);
    setDrillState({
      parentNodeId: nd.parent.id,
      expectedCoord: activeFact.bestCoord,
      topCoords: [activeFact.bestCoord, ...(activeFact.bestPv.slice(0, 1))],
      feedback: null,
    });
    bumpTree();
  };

  const handleAskMoveWhy = async () => {
    const tree = treeRef.current;
    const node = tree.current.parent ? tree.current : null;
    if (!node) {
      showToast('请先落子后再请老师点评');
      return;
    }
    setDrillState(null);
    const fact = (await evaluateMoveNode(node.id, false)) ?? activeFact ?? undefined;
    session.askCoach({
      mode: 'move_review',
      nodeId: node.id,
      moveNum: node.depth,
      factSheet: fact,
    });
  };

  const handleRequestGameSummary = async () => {
    const tree = treeRef.current;
    const line = tree.mainLine(tree.root).filter((n) => n.parent !== null);
    if (line.length < 4) {
      showToast('棋局手数太少，多下几步再生成整盘复盘吧');
      return;
    }

    // 对尚未分析过的玩家着法补齐快速扫描
    const playerNodes = line.filter((n) => studyMode || n.color === playerNumColor);
    for (const nd of playerNodes.slice(-24)) {
      if (!factsMapRef.current.has(nd.id) && engineReady) {
        await evaluateMoveNode(nd.id, false);
      }
    }

    const candidates = playerNodes
      .map((nd) => {
        const hit = factsMapRef.current.get(nd.id);
        return hit ? { nodeId: nd.id, bestMovePrior: hit.bestPrior, factSheet: hit.fact } : null;
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    const moments = selectKeyMoments19(candidates, session.profile.currentKyu, { max: 3 });
    setKeyMoments(moments);
    session.askCoach({
      mode: 'game_summary',
      nodeId: tree.current.id,
      moveNum: tree.current.depth,
      keyMoments: moments,
    });
  };

  const handleSendQuestion = async (question: string) => {
    const tree = treeRef.current;
    const cur = tree.current;
    const fact = cur.parent ? ((await evaluateMoveNode(cur.id, false)) ?? undefined) : undefined;
    session.askCoach({
      mode: 'free_question',
      nodeId: cur.id,
      moveNum: cur.depth,
      factSheet: fact,
      question,
    });
  };

  const handleImportSgfText = (sgfText: string, asStudy = true) => {
    try {
      const loaded = GameTree19.fromSGF(sgfText);
      let endNode = loaded.root;
      while (endNode.children[0]) endNode = endNode.children[0];
      loaded.goTo(endNode);

      factsMapRef.current.clear();
      setActiveFact(null);
      setKeyMoments([]);
      setBoardDemo(null);
      setDrillState(null);
      setStudyMode(asStudy);
      treeRef.current = loaded;
      bumpTree();

      session.syncGame({
        sgf: loaded.toSGF(),
        playerColor,
        currentKyu: session.profile.currentKyu,
      });
      showToast(asStudy ? '棋谱已导入，可点击前后步复盘或点“整盘复盘”' : '实拍局面已导入，可继续对弈或请老师分析');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'SGF 棋谱解析失败');
    }
  };

  const handleExportSgf = () => {
    const sgf = treeRef.current.toSGF({
      blackName: playerColor === 'black' ? '学生' : `KataGo (${formatStandardRank(session.profile.currentKyu)})`,
      whiteName: playerColor === 'white' ? '学生' : `KataGo (${formatStandardRank(session.profile.currentKyu)})`,
    });
    const blob = new Blob([sgf], { type: 'application/x-go-sgf;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `go-coach-${new Date().toISOString().slice(0, 10)}.sgf`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const currentBoard = treeRef.current.board;
  const currentNode = treeRef.current.current;

  const loadingBannerText = useMemo(() => {
    if (engineReady) return null;
    if (engineError) return `引擎加载受阻：${engineError}（可在右上角“设置”中手动导入本地 b18 模型）`;
    if (!engineProgress) return '正在初始化 KataGo b18 围棋老师引擎...';
    if (engineProgress.phase === 'downloading') {
      const mb = ((engineProgress.loadedBytes ?? 0) / 1048576).toFixed(1);
      const totalMb = engineProgress.totalBytes
        ? ` / ${(engineProgress.totalBytes / 1048576).toFixed(1)} MB`
        : '';
      return `首次准备围棋老师引擎权重 (${mb}${totalMb})，下载后将永久保存在本机...`;
    }
    if (engineProgress.phase === 'decompressing') return '正在解压模型权重并写入本地 OPFS 缓存...';
    if (engineProgress.phase === 'compiling_gpu') return '正在编译 WebGPU 神经网络加速管线...';
    return '正在检查本机引擎缓存...';
  }, [engineError, engineProgress, engineReady]);

  return (
    <div className="flex min-h-dvh flex-col bg-[#f8f7f4] text-stone-900">
      {/* 极简顶栏 */}
      <header className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <span className="grid h-7 w-7 place-items-center rounded-lg bg-stone-900 text-xs font-bold text-white">
              围
            </span>
            <h1 className="text-base font-semibold tracking-tight text-stone-900">围棋教练</h1>
          </div>
          <RankBadge
            profile={session.profile}
            levelBanner={session.levelBanner}
            onClick={() => setSettingsOpen(true)}
          />
          {studyMode && (
            <button
              type="button"
              onClick={() => setStudyMode(false)}
              className="rounded-full bg-sky-50 px-2.5 py-1 text-xs font-medium text-sky-700 ring-1 ring-sky-200 hover:bg-sky-100"
            >
              摆谱复盘模式 · 点此转人机续弈
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() =>
              handleStartNewGame({
                kyu: session.profile.currentKyu,
                playerColor,
                handicap: treeRef.current.handicap,
              })
            }
            className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-xs font-semibold text-stone-700 shadow-2xs transition hover:bg-stone-50"
          >
            <Plus className="h-3.5 w-3.5" /> 新对局
          </button>
          <button
            type="button"
            onClick={() => setPhotoModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-xs font-semibold text-stone-700 shadow-2xs transition hover:bg-stone-50"
          >
            <Camera className="h-3.5 w-3.5" /> 拍谱导入
          </button>
          <button
            type="button"
            onClick={() => sgfFileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-xs font-semibold text-stone-700 shadow-2xs transition hover:bg-stone-50"
          >
            <FileUp className="h-3.5 w-3.5" /> 导入 SGF
          </button>
          <button
            type="button"
            onClick={handleExportSgf}
            className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-xs font-semibold text-stone-700 shadow-2xs transition hover:bg-stone-50"
            title="保存当前棋谱 SGF"
          >
            <Download className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="grid h-8 w-8 place-items-center rounded-xl border border-stone-200 bg-white text-stone-700 shadow-2xs transition hover:bg-stone-50"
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

      {/* 首次加载 b18 模型进度横幅 */}
      {loadingBannerText && (
        <div className="mx-auto mb-2 w-full max-w-7xl px-4 sm:px-6">
          <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-200/80 bg-amber-50/90 px-4 py-2 text-xs font-medium text-amber-900">
            <span>{loadingBannerText}</span>
            {engineProgress?.totalBytes ? (
              <span className="font-mono">
                {Math.min(100, Math.round(((engineProgress.loadedBytes ?? 0) / engineProgress.totalBytes) * 100))}%
              </span>
            ) : null}
          </div>
        </div>
      )}

      {/* 主工作台：左 19×19 棋盘 + 极简控制条，右 AI 围棋老师卡片 */}
      <main className="mx-auto grid w-full max-w-7xl flex-1 grid-cols-1 gap-5 px-4 pb-6 sm:px-6 lg:grid-cols-[minmax(0,1.28fr)_minmax(350px,0.78fr)]">
        <section className="flex flex-col items-center justify-center gap-3">
          <Board19Svg
            board={currentBoard}
            lastMove={currentNode.isPass ? PASS : currentNode.move}
            interactive={!aiThinking}
            confirmTap={confirmTap}
            showLiberties={showLiberties}
            hintCoord={hintCoord}
            demo={boardDemo}
            drillPromptMove={Boolean(drillState)}
            onPlayPoint={handlePlayPoint}
          />

          {/* 棋盘下方极简操作栏 */}
          <div className="flex w-full max-w-[min(86vh,760px)] flex-wrap items-center justify-between gap-2 rounded-2xl border border-stone-200/80 bg-white px-4 py-2.5 shadow-2xs">
            <div className="flex items-center gap-2.5 text-xs font-medium text-stone-600">
              <span className="inline-flex items-center gap-1.5">
                <span
                  className={[
                    'h-3 w-3 rounded-full',
                    currentBoard.toPlay === BLACK
                      ? 'bg-stone-900'
                      : 'bg-white ring-1 ring-stone-400',
                  ].join(' ')}
                />
                {aiThinking
                  ? 'AI 正在思考落子...'
                  : `轮到${currentBoard.toPlay === BLACK ? '黑棋' : '白棋'} · 第 ${currentNode.depth} 手`}
              </span>
              <span className="text-stone-300">|</span>
              <span>
                提子 黑{currentBoard.captures[BLACK]} · 白{currentBoard.captures[WHITE]}
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              {studyMode && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      treeRef.current.undo();
                      setBoardDemo(null);
                      bumpTree();
                    }}
                    className="grid h-8 w-8 place-items-center rounded-lg bg-stone-100 text-stone-700 hover:bg-stone-200"
                    title="上一手"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={handleStepForward}
                    className="grid h-8 w-8 place-items-center rounded-lg bg-stone-100 text-stone-700 hover:bg-stone-200"
                    title="下一手"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={handleUndo}
                disabled={!currentNode.parent || aiThinking}
                className="inline-flex items-center gap-1 rounded-lg bg-stone-100 px-3 py-1.5 text-xs font-semibold text-stone-700 transition hover:bg-stone-200 disabled:opacity-40"
              >
                <RotateCcw className="h-3.5 w-3.5" /> 悔棋
              </button>
              <button
                type="button"
                onClick={() => void handleHint()}
                disabled={!engineReady || aiThinking}
                className="inline-flex items-center gap-1 rounded-lg bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 transition hover:bg-amber-100 disabled:opacity-40"
              >
                <Lightbulb className="h-3.5 w-3.5" /> 支一招
              </button>
              <button
                type="button"
                onClick={handlePass}
                disabled={aiThinking}
                className="inline-flex items-center gap-1 rounded-lg bg-stone-100 px-3 py-1.5 text-xs font-semibold text-stone-700 transition hover:bg-stone-200 disabled:opacity-40"
              >
                <SkipForward className="h-3.5 w-3.5" /> 停一手
              </button>
            </div>
          </div>
        </section>

        <CoachPanel
          connected={session.connected}
          messages={session.messages}
          latestFact={activeFact}
          keyMoments={keyMoments}
          drillActive={Boolean(drillState)}
          drillFeedback={drillState?.feedback ?? null}
          analyzingMove={analyzingMove}
          runningToolLabel={session.runningToolLabel}
          speechSupported={speech.supported}
          autoSpeak={speech.autoSpeak}
          speakingId={speech.speakingId}
          onToggleAutoSpeak={() => speech.toggleAutoSpeak()}
          onSpeakMessage={(m) => speech.speakText(m.content, m.id)}
          onStopSpeaking={speech.stopSpeaking}
          onStartDrill={handleStartDrill}
          onAskMoveWhy={() => void handleAskMoveWhy()}
          onRequestGameSummary={() => void handleRequestGameSummary()}
          onJumpToNode={(nodeId, demo) => {
            const nd = treeRef.current.findNodeById(nodeId);
            if (nd) {
              treeRef.current.goTo(nd);
              setBoardDemo(demo ?? null);
              setActiveFact(factsMapRef.current.get(nodeId)?.fact ?? null);
              bumpTree();
            }
          }}
          onSendQuestion={(q) => void handleSendQuestion(q)}
        />
      </main>

      {/* 轻提示 Toast */}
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

      <SettingsDialog
        open={settingsOpen}
        passcode={passcode}
        currentKyu={session.profile.currentKyu}
        playerColor={playerColor}
        handicap={treeRef.current.handicap}
        confirmTap={confirmTap}
        showLiberties={showLiberties}
        engineSummary={
          engineReady
            ? `${engineReady.backend.toUpperCase()} · ${engineReady.humanModelName ? 'b18 + humanv0 双网' : 'b18 单网'}`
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
        onStartNewGame={handleStartNewGame}
        onToggleConfirmTap={setConfirmTap}
        onToggleShowLiberties={setShowLiberties}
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
