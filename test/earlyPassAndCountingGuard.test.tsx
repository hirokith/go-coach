// @vitest-environment happy-dom
/**
 * 防止 AI 过早停手与双停误结算综合回归测试
 */
import { act, renderHook } from '@testing-library/react';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInitialProfile } from '../shared/rankLadder';
import { BoardScoringOverlay } from '../src/components/BoardScoringOverlay';
import {
  AREA,
  BLACK,
  Board19,
  coordToPt,
  PASS,
  pt,
  toFlatIndex,
  WHITE,
} from '../src/core/board19';
import type { PositionAnalysis19 } from '../src/core/explain19';
import { deriveFinishedScoringFromTree } from '../src/core/gameSessionHelpers';
import { GameTree19 } from '../src/core/sgf';
import type { KataGoClient19 } from '../src/engine/client';
import {
  assessCountingReadiness19,
  canAllowAiPass19,
  isTerritorySettledForPass19,
  selectMeaningfulNonPassAlternative19,
  shouldAiRequestCounting19,
} from '../src/engine/endgamePolicy19';
import { PASS_FLAT } from '../src/engine/features19';
import { selectBotMoveForKyu19 } from '../src/engine/movePolicy19';
import { useGamePlayActions } from '../src/hooks/useGamePlayActions';
import { useScoringAndJudgment } from '../src/hooks/useScoringAndJudgment';
import { i18n } from '../src/i18n';

const at = (coord: string): number => coordToPt(coord)!;

// 181 手中国规则未封口实局盘面快照（仅含棋形与死子标记）
const UNCLOSED_181_ROWS = [
  '..wwb.....w',
  '..wbbbw....wwb',
  '.w.wbww.w.wbb',
  'wwwwbw.wbwwwb..b',
  'wbbwbbbwbw.bb',
  'bbww.bbbbwbb.b',
  'bbbwb.bwwbwwbw',
  'wbbb..bwwbbww',
  '.wwbb.bwbwbbb.b',
  'wwbb..bwbww.w',
  '.wwbbbwwbbwwbb',
  'wbwb..bwwbbbw',
  '.bbwb.bwbwwb',
  'wbwwb.bwb',
  '.wwbwbbwbb',
  '..wbwwwwwb.....b',
  '..wb',
  '.....b',
  '',
];

const UNCLOSED_181_DEAD =
  'B8 B7 C7 B6 D5 D4 D3 L13 M13 O13 M12 N12 K11 K10 L10 N10 L9 M9 N8 K7 L7'
    .split(' ')
    .map(at);

function buildUnclosed181Board(): Board19 {
  const b = new Board19();
  UNCLOSED_181_ROWS.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const ch = row[x];
      if (ch === '.') continue;
      b.toPlay = ch === 'b' ? BLACK : WHITE;
      b.play(pt(x, y));
    }
  });
  b.toPlay = WHITE;
  b.moveCount = 181;
  b.lastMove = at('Q4');
  return b;
}

/** 构造已完全封口、且贴目后黑仅赢 0.5 目的 19 路盘面 */
function buildClosedCloseMarginBoard(toPlay: typeof BLACK | typeof WHITE, moveCount = 180): {
  board: Board19;
  ownership: Float32Array;
} {
  const b = new Board19();
  for (let y = 0; y < 19; y++) {
    b.toPlay = BLACK;
    b.play(pt(9, y));
    b.toPlay = WHITE;
    b.play(pt(10, y));
  }
  b.toPlay = toPlay;
  b.moveCount = moveCount;
  // 左 10 列 = 190 (黑)，右 9 列 = 171 (白)，扣 7.5 目后黑领先 11.5 目
  // 若要微差 0.5 目：需要黑 184 / 白 177 -> 184 - 177 - 7.5 = -0.5（白胜 0.5 目）
  // 在黑空左侧放白块围不出，直接按行补黑子在右列会破坏封口；改用标准棋形：黑占 0..9 全列 (190) 并在左空填满至 184 不适用数子。
  // 数子法改变胜负差的最干净做法：将第 9/10 列交界处向左侧折回 6 格（y=0..5 黑退至 x=8, 白跟至 x=9）。
  const closeBoard = new Board19();
  for (let y = 0; y < 19; y++) {
    const bx = y < 6 ? 8 : 9;
    closeBoard.toPlay = BLACK;
    closeBoard.play(pt(bx, y));
    closeBoard.toPlay = WHITE;
    closeBoard.play(pt(bx + 1, y));
  }
  // 把 (9,5) 黑墙拐点连起来保证左黑右白彻底封闭
  closeBoard.toPlay = BLACK;
  closeBoard.play(pt(8, 6));
  closeBoard.toPlay = WHITE;
  closeBoard.play(pt(10, 5));
  closeBoard.toPlay = toPlay;
  closeBoard.moveCount = moveCount;

  const ownership = new Float32Array(AREA);
  for (let y = 0; y < 19; y++) {
    const bx = y < 6 ? 8 : 9;
    for (let x = 0; x < 19; x++) {
      ownership[y * 19 + x] = x <= bx ? 0.92 : -0.92;
    }
  }
  return { board: closeBoard, ownership };
}

function buildClosedTree(toPlayMoves = 180): {
  tree: GameTree19;
  ownership: Float32Array;
} {
  const { ownership } = buildClosedCloseMarginBoard(WHITE, toPlayMoves);
  const setup: Array<[number, 1 | 2]> = [];
  for (let y = 0; y < 19; y++) {
    const bx = y < 6 ? 8 : 9;
    setup.push([pt(bx, y), BLACK]);
    setup.push([pt(bx + 1, y), WHITE]);
  }
  setup.push([pt(8, 6), BLACK]);
  setup.push([pt(10, 5), WHITE]);
  const tree = new GameTree19({ ruleset: 'chinese', komi: 7.5, setup });
  return { tree, ownership };
}

function makeUnclosed181Ownership(): Float32Array {
  const own = new Float32Array(AREA);
  const deadSet = new Set(UNCLOSED_181_DEAD);
  const board = buildUnclosed181Board();
  // 模拟约 80% 归属明确，其中包含未封口区内的点
  let settled = 0;
  for (let i = 0; i < AREA; i++) {
    const p = pt(i % 19, (i / 19) | 0);
    if (board.color[p] === BLACK && !deadSet.has(p)) {
      own[i] = 0.9;
      settled++;
    } else if (board.color[p] === WHITE && !deadSet.has(p)) {
      own[i] = -0.9;
      settled++;
    } else if (deadSet.has(p)) {
      own[i] = board.color[p] === BLACK ? -0.85 : 0.85;
      settled++;
    }
  }
  for (let i = 0; i < AREA && settled < Math.round(AREA * 0.8); i++) {
    if (own[i] !== 0) continue;
    own[i] = i < 200 ? 0.8 : -0.8;
    settled++;
  }
  return own;
}

function makeAnalysis(overrides: Partial<PositionAnalysis19> = {}): PositionAnalysis19 {
  return {
    toPlay: WHITE,
    visits: 16,
    blackWinrate: 0.996,
    blackScoreLead: 67,
    blackOwnership: makeUnclosed181Ownership(),
    moves: [
      {
        move: at('K3'),
        visits: 10,
        winrate: 0.004,
        blackWinrate: 0.996,
        blackScoreLead: 67,
        prior: 0.42,
        pv: [],
      },
    ],
    policy: new Float32Array(AREA + 1),
    ...overrides,
  };
}

describe('181 手未封口实局与 AI 过早停手防护', () => {
  it('复现 91:79、扣 7.5 得 +4.5、191 点未归属、最大未封口区 177 点，评估为 risky 且拦截所有 PASS 入口', () => {
    const board = buildUnclosed181Board();
    const dead = new Set(UNCLOSED_181_DEAD);
    const area = board.areaScore(dead);
    expect(area.black).toBe(91);
    expect(area.white).toBe(79);
    expect(AREA - area.black - area.white).toBe(191);
    expect(area.black - area.white - 7.5).toBe(4.5);

    const ownership = makeUnclosed181Ownership();
    const readiness = assessCountingReadiness19({
      board,
      blackOwnership: ownership,
      deadStones: dead,
    });
    expect(readiness.unassignedPoints).toBe(191);
    expect(readiness.largestUnassignedRegion).toBe(177);
    expect(readiness.riskLevel).toBe('risky');
    expect(readiness.hasMajorUnclosedArea).toBe(true);
    expect(readiness.reasons).toContain('large_unclosed_region');
    expect(readiness.reasons).toContain('many_unassigned_points');
    expect(readiness.reasons).toContain('claimed_territory_unclosed');

    expect(isTerritorySettledForPass19(board, ownership, 'proactive')).toBe(false);
    expect(isTerritorySettledForPass19(board, ownership, 'reply_to_pass')).toBe(false);
    expect(canAllowAiPass19({ board, mode: 'proactive', readiness })).toBe(false);
    expect(canAllowAiPass19({ board, mode: 'reply_to_pass', readiness })).toBe(false);

    const k3 = at('K3');
    const policy = new Float32Array(AREA + 1);
    policy[toFlatIndex(k3)] = 0.35;
    policy[PASS_FLAT] = 0.65; // 主动/被动 pass 先验均超过阈值
    const humanPolicy = new Float32Array(AREA + 1);
    humanPolicy[toFlatIndex(k3)] = 0.45;
    humanPolicy[PASS_FLAT] = 0.4;

    const topPassAnalysis = makeAnalysis({
      blackOwnership: ownership,
      policy,
      humanPolicy,
      moves: [
        {
          move: PASS,
          visits: 12,
          winrate: 0.004,
          blackWinrate: 0.996,
          blackScoreLead: 67,
          prior: 0.65,
          pv: [],
        },
        {
          move: k3,
          visits: 8,
          winrate: 0.004,
          blackWinrate: 0.996,
          blackScoreLead: 67,
          prior: 0.35,
          pv: [],
        },
      ],
    });

    // 6k/7k/3k/1d/5d/15k 在大劣、80% 归属、主网首选 PASS、高 passProb 下均不提前停手
    for (const kyu of [6, 7, 3, 0, -4, 15]) {
      expect(
        shouldAiRequestCounting19({
          board,
          kyu,
          analysis: topPassAnalysis,
          aiHasPassed: false,
        }),
      ).toBe(false);

      const move = selectBotMoveForKyu19({
        board,
        komi: 7.5,
        kyu,
        analysis: topPassAnalysis,
        rand: () => 0.1,
      });
      expect(move, `kyu=${kyu} should not pass on unclosed 181-move board`).not.toBe(PASS);
      expect(board.isLegal(move, WHITE)).toBe(true);
    }

    // 单网回退入口（无 humanPolicy）也绝不因 passProb > top 提前 PASS
    const singleNetFallback = makeAnalysis({
      blackOwnership: ownership,
      policy,
      humanPolicy: undefined,
      moves: [
        {
          move: k3,
          visits: 10,
          winrate: 0.004,
          blackWinrate: 0.996,
          blackScoreLead: 67,
          prior: 0.35,
          pv: [],
        },
      ],
    });
    expect(
      selectBotMoveForKyu19({
        board,
        komi: 7.5,
        kyu: 6,
        analysis: singleNetFallback,
        rand: () => 0.1,
      }),
    ).toBe(k3);
  });

  it('玩家先停但盘面未收完时，AI 不因 passProb/humanPassProb 捷径机械跟停', () => {
    const board = buildUnclosed181Board();
    board.toPlay = BLACK;
    board.play(PASS); // 玩家停一手，轮到白棋 AI
    expect(board.lastMove).toBe(PASS);

    const k3 = at('K3');
    const policy = new Float32Array(AREA + 1);
    policy[PASS_FLAT] = 0.08; // > 0.025
    policy[toFlatIndex(k3)] = 0.5;
    const humanPolicy = new Float32Array(AREA + 1);
    humanPolicy[PASS_FLAT] = 0.12; // > 0.035
    humanPolicy[toFlatIndex(k3)] = 0.45;

    const picked = selectBotMoveForKyu19({
      board,
      komi: 7.5,
      kyu: 6,
      analysis: makeAnalysis({
        policy,
        humanPolicy,
        moves: [
          {
            move: k3,
            visits: 10,
            winrate: 0.004,
            blackWinrate: 0.996,
            blackScoreLead: 67,
            prior: 0.5,
            pv: [],
          },
        ],
      }),
      rand: () => 0.1,
    });
    expect(picked).not.toBe(PASS);
    expect(picked).toBe(k3);
  });

  it('已收官微差（0.5 目）盘面顺畅主动停手与响应停手；存在零星单官或双活公气时不无限续弈', () => {
    const { board, ownership } = buildClosedCloseMarginBoard(WHITE, 180);
    const sc = board.areaScore();
    expect(sc.black - sc.white - 7.5).toBe(-0.5);

    const readiness = assessCountingReadiness19({ board, blackOwnership: ownership });
    expect(readiness.riskLevel).toBe('safe');
    expect(readiness.unassignedPoints).toBe(0);
    expect(isTerritorySettledForPass19(board, ownership, 'proactive')).toBe(true);
    expect(isTerritorySettledForPass19(board, ownership, 'reply_to_pass')).toBe(true);

    const policy = new Float32Array(AREA + 1);
    policy[toFlatIndex(at('A1'))] = 0.3;
    policy[PASS_FLAT] = 0.1;
    const closeAnalysis = makeAnalysis({
      blackWinrate: 0.48,
      blackScoreLead: -0.5,
      blackOwnership: ownership,
      policy,
      moves: [
        {
          move: at('A1'),
          visits: 8,
          winrate: 0.52,
          blackWinrate: 0.48,
          blackScoreLead: -0.5,
          prior: 0.3,
          pv: [],
        },
      ],
    });
    expect(selectBotMoveForKyu19({ board, komi: 7.5, kyu: 5, analysis: closeAnalysis })).toBe(PASS);

    board.toPlay = BLACK;
    board.play(PASS);
    expect(selectBotMoveForKyu19({ board, komi: 7.5, kyu: 5, analysis: closeAnalysis })).toBe(PASS);

    // 封闭盘面仅有 1 个中立自打吃双活公气：proactive 允许跳过并停手，避免无限续弈
    const seki = new Board19();
    for (let y = 0; y < 19; y++) {
      seki.toPlay = BLACK;
      seki.play(pt(9, y));
      seki.toPlay = WHITE;
      seki.play(pt(10, y));
    }
    // 构造左上 (0,0) 黑被白围到只剩 (0,0) 中立自打吃公气场景的等价模拟：
    // 把 (9,0) 设为白、把 (8,0) 设为黑、把 (8,1) 设为白，使 (9,0) 气紧但保持全盘大块封闭
    const sekiOwn = new Float32Array(AREA);
    for (let y = 0; y < 19; y++) {
      for (let x = 0; x < 19; x++) sekiOwn[y * 19 + x] = x <= 9 ? 0.9 : -0.9;
    }
    // (0,0) 被设为唯一自打吃中立空点
    seki.toPlay = WHITE;
    seki.play(pt(0, 1));
    seki.toPlay = WHITE;
    seki.play(pt(1, 0));
    sekiOwn[toFlatIndex(pt(0, 0))] = 0.1;
    seki.toPlay = BLACK;
    seki.moveCount = 180;
    expect(isTerritorySettledForPass19(seki, sekiOwn, 'proactive')).toBe(true);
    expect(isTerritorySettledForPass19(seki, sekiOwn, 'reply_to_pass')).toBe(true);
  });

  it('替代手选择遵守超劫/禁着掩码、避开自眼与已封口实空送死；无有效着点时返回 null 允许停手', () => {
    const board = new Board19();
    const k3 = at('K3');
    const k4 = at('K4');
    // 全盘空点视为未归属，屏蔽 K3（模拟超劫/禁着）
    const legal = new Uint8Array(AREA + 1);
    legal[PASS_FLAT] = 1;
    legal[toFlatIndex(k4)] = 1;

    const readiness = assessCountingReadiness19({ board, legalMask: legal });
    const alt = selectMeaningfulNonPassAlternative19({
      board,
      kyu: 5,
      analysis: makeAnalysis({
        toPlay: BLACK,
        blackOwnership: new Float32Array(AREA),
        moves: [
          {
            move: k3,
            visits: 10,
            winrate: 0.5,
            blackWinrate: 0.5,
            blackScoreLead: 0,
            prior: 0.6,
            pv: [],
          },
          {
            move: k4,
            visits: 5,
            winrate: 0.5,
            blackWinrate: 0.5,
            blackScoreLead: 0,
            prior: 0.3,
            pv: [],
          },
        ],
      }),
      legalMask: legal,
      readiness,
    });
    expect(alt).toBe(k4);

    // 封闭盘面只剩己方自眼与已封口实空内点时，无有效替代手 -> 返回 null（允许停手）
    const { board: closed, ownership } = buildClosedCloseMarginBoard(WHITE, 180);
    const closedReadiness = assessCountingReadiness19({ board: closed, blackOwnership: ownership });
    const emptyPolicy = new Float32Array(AREA + 1);
    emptyPolicy[PASS_FLAT] = 1;
    expect(
      selectMeaningfulNonPassAlternative19({
        board: closed,
        kyu: 5,
        analysis: makeAnalysis({
          blackOwnership: ownership,
          policy: emptyPolicy,
          moves: [],
        }),
        readiness: closedReadiness,
      }),
    ).toBeNull();
  });
});

describe('双停前防误结算交互、顺序 A/B、状态安全与保留流程', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function setupIntegratedHooks(args: {
    tree: GameTree19;
    opponentMode?: 'ai' | 'human';
    engine?: KataGoClient19 | null;
    playerNumColor?: typeof BLACK | typeof WHITE;
    studyMode?: boolean;
  }) {
    const treeRef = { current: args.tree };
    const opponentMode = args.opponentMode ?? 'ai';
    const opponentModeRef = { current: opponentMode };
    const playerNumColor = args.playerNumColor ?? BLACK;
    const playerColor = playerNumColor === BLACK ? 'black' : 'white';
    const currentKyuRef = { current: 7 };
    const activeViewRef = { current: (args.studyMode ? 'review' : 'play') as 'play' | 'review' };
    const factsMapRef = { current: new Map() };
    const settledGamesRef = { current: new Set<string>() };
    const lastSavedSgfRef = { current: new Map<string, string>() };
    const aiInFlightNodeIdRef = { current: null as string | null };
    const aiEpochRef = { current: 0 };
    const gameEpochRef = { current: 1 };
    const recordOutcome = vi.fn();
    const setProfile = vi.fn();
    const setRecentGames = vi.fn();
    const syncGame = vi.fn();
    const bumpTree = vi.fn();
    const onScoringOverlayOpenChange = vi.fn();

    const { result } = renderHook(() => {
      const [boardVersion, setBoardVersion] = React.useState(0);
      const [aiThinking, setAiThinking] = React.useState(false);
      const bump = () => {
        bumpTree();
        setBoardVersion((v) => v + 1);
      };
      const scoring = useScoringAndJudgment({
        initialScoringState: null,
        treeRef,
        engineRef: { current: args.engine ?? null },
        engineReady: args.engine ? { backend: 'cpu', mainModelName: 'm', humanModelName: null } : null,
        gameId: 'g-guard-1',
        playerColor,
        playerNumColor,
        opponentModeRef,
        isWorkbenchView: true,
        boardVersion,
        currentKyuRef,
        activeViewRef,
        factsMapRef,
        settledGamesRef,
        abortAiInFlight: () => {
          aiEpochRef.current += 1;
          aiInFlightNodeIdRef.current = null;
          setAiThinking(false);
        },
        bumpTree: bump,
        getCurrentGameTitle: () => 'Test Game',
        syncGame,
        recordOutcome,
        setProfile,
        profile: createInitialProfile(7),
        setRecentGames,
        gameEpochRef,
        setAnalyzingMove: vi.fn(),
        onClearBoardOverlays: vi.fn(),
        onSnapshotSaved: vi.fn(),
        onScoringOverlayOpenChange,
      });

      const play = useGamePlayActions({
        treeRef,
        engineRef: { current: args.engine ?? null },
        engineReady: args.engine ? { backend: 'cpu', mainModelName: 'm', humanModelName: null } : null,
        activeView: args.studyMode ? 'review' : 'play',
        activeViewRef,
        studyMode: Boolean(args.studyMode),
        gameId: 'g-guard-1',
        boardVersion,
        playerColor,
        playerNumColor,
        opponentMode,
        opponentModeRef,
        setOpponentMode: vi.fn(),
        setupDraft: null,
        setSetupDraft: vi.fn(),
        currentKyu: 7,
        currentKyuRef,
        aiThinking,
        setAiThinking,
        aiInFlightNodeIdRef,
        aiEpochRef,
        gameEpochRef,
        beginGameSwitch: () => ++gameEpochRef.current,
        beginAnalyzing: () => () => {},
        abortAiInFlight: () => {
          aiEpochRef.current += 1;
          aiInFlightNodeIdRef.current = null;
          setAiThinking(false);
        },
        factsMapRef,
        settledGamesRef,
        lastSavedSgfRef,
        pendingInitialSyncGameRef: { current: null },
        pendingRouteJumpRef: { current: null },
        scoringState: scoring.scoringState,
        scoringStateRef: scoring.scoringStateRef,
        setScoringState: scoring.setScoringState,
        finalizeGameSettlement: scoring.finalizeGameSettlement,
        openDoublePassRiskConfirm: scoring.openDoublePassRiskConfirm,
        dismissConfirmingScoring: scoring.dismissConfirmingScoring,
        resetJudgmentForGameSwitch: scoring.resetJudgmentForGameSwitch,
        drillState: null,
        setDrillState: vi.fn(),
        handleDrillPlayPoint: vi.fn(),
        evaluateMoveNode: vi.fn().mockResolvedValue(null),
        clearBoardOverlays: vi.fn(),
        bumpTree: bump,
        syncGame,
        showToast: vi.fn(),
        setActiveView: vi.fn(),
        setGameId: vi.fn(),
        setPlayerColor: vi.fn(),
        setActiveFact: vi.fn(),
        setKeyMoments: vi.fn(),
        setWinrateCurve: vi.fn(),
        setSpotlightCoord: vi.fn(),
        setMobileNavOpen: vi.fn(),
        setReviewTask: vi.fn(),
        setAnalyzingMove: vi.fn(),
        setProfile,
        setMessages: vi.fn(),
        setRecentGames,
        setMistakes: vi.fn(),
      });

      return { scoring, play };
    });

    return {
      result,
      treeRef,
      recordOutcome,
      setProfile,
      setRecentGames,
      syncGame,
      settledGamesRef,
      onScoringOverlayOpenChange,
    };
  }

  it('顺序 A（AI 先停 -> 玩家点停手）：未封口拦在第 2 次 PASS 前，确认前无 RE/战绩，续下安全，双击仍然结算只结算一次', async () => {
    const tree = new GameTree19({ ruleset: 'chinese', komi: 7.5 });
    tree.play(at('D4')); // 1 黑
    tree.play(at('Q16')); // 2 白
    tree.play(at('D16')); // 3 黑
    tree.pass(); // 4 白(AI)先停
    expect(tree.board.passes).toBe(1);

    const ownership = new Float32Array(AREA);
    const engine = {
      analyzePosition: vi.fn(() => ({
        id: 'p1',
        promise: Promise.resolve(makeAnalysis({ blackOwnership: ownership })),
      })),
      cancel: vi.fn(),
      selectBotMove: vi.fn(),
    } as unknown as KataGoClient19;

    const { result, recordOutcome, setProfile, settledGamesRef } = setupIntegratedHooks({
      tree,
      opponentMode: 'ai',
      engine,
    });

    await act(async () => {
      await result.current.play.handlePass();
    });

    // 拦截在第 2 次 PASS 写入前
    expect(tree.board.passes).toBe(1);
    expect(tree.isOver()).toBe(false);
    expect(tree.info.RE).toBeUndefined();
    expect(deriveFinishedScoringFromTree(tree)).toBeNull();
    expect(recordOutcome).not.toHaveBeenCalled();
    expect(setProfile).not.toHaveBeenCalled();
    expect(settledGamesRef.current.size).toBe(0);

    const risk = result.current.scoring.scoringState?.doublePassRisk;
    expect(result.current.scoring.scoringState?.mode).toBe('confirming');
    expect(risk?.initiator).toBe('human');
    expect(risk?.unassignedPoints).toBe(358);

    // UI 渲染风险警示与“继续下” / “仍然结算”
    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n}>
        <BoardScoringOverlay
          mode="confirming"
          playerNumColor={BLACK}
          headlineZh={result.current.scoring.scoringState!.headlineZh}
          score={result.current.scoring.scoringState!.score}
          doublePassRisk={risk}
          onConfirmScore={() => {}}
          onCancelConfirm={() => {}}
          onClose={() => {}}
        />
      </I18nextProvider>,
    );
    expect(html).toContain('data-testid="double-pass-risk-warning"');
    expect(html).toContain('继续下');
    expect(html).toContain('仍然结算');

    // 手动点目无 doublePassRisk 时保留原按钮文案
    const manualHtml = renderToStaticMarkup(
      <I18nextProvider i18n={i18n}>
        <BoardScoringOverlay
          mode="confirming"
          playerNumColor={BLACK}
          headlineZh="黑胜"
          score={result.current.scoring.scoringState!.score}
          onConfirmScore={() => {}}
          onCancelConfirm={() => {}}
          onClose={() => {}}
        />
      </I18nextProvider>,
    );
    expect(manualHtml).not.toContain('double-pass-risk-warning');
    expect(manualHtml).toContain('确认结算');
    expect(manualHtml).toContain('继续对弈');

    // 点“继续下”后停在玩家轮次、无假终局、不触发重复 AI
    act(() => {
      result.current.scoring.dismissConfirmingScoring();
    });
    expect(result.current.scoring.scoringState).toBeNull();
    expect(tree.toPlay).toBe(BLACK);
    expect(tree.board.passes).toBe(1);
    expect(tree.info.RE).toBeUndefined();
    expect(engine.selectBotMove).not.toHaveBeenCalled();

    // 再次点停手 -> 快速双击“仍然结算”，只写一次第 2 次 PASS 且只结算一次
    await act(async () => {
      await result.current.play.handlePass();
    });
    const depthBeforeConfirm = tree.current.depth;
    act(() => {
      result.current.scoring.handleConfirmManualScore();
      result.current.scoring.handleConfirmManualScore();
    });
    expect(tree.current.depth).toBe(depthBeforeConfirm + 1);
    expect(tree.board.passes).toBe(2);
    expect(tree.info.RE).toBeTruthy();
    expect(recordOutcome).toHaveBeenCalledTimes(1);
    expect(setProfile).toHaveBeenCalledTimes(1);
  });

  it('顺序 B（玩家先停 -> AI 回应停手）：拦在第 2 次 PASS 前，继续下撤回玩家停一手并清理孤立分支，切局不误改旧局', async () => {
    const tree = new GameTree19({ ruleset: 'chinese', komi: 7.5 });
    tree.play(at('D4')); // 1 黑
    tree.play(at('Q16')); // 2 白
    const d4Node = tree.current;

    const engine = {
      selectBotMove: vi.fn().mockResolvedValue({
        move: PASS,
        analysis: makeAnalysis({ blackOwnership: new Float32Array(AREA) }),
      }),
      analyzePosition: vi.fn(),
      cancel: vi.fn(),
    } as unknown as KataGoClient19;

    const { result, recordOutcome, setProfile } = setupIntegratedHooks({
      tree,
      opponentMode: 'ai',
      engine,
    });

    // 玩家先停一手 -> AI 拟跟停，触发顺序 B 风险拦截
    await act(async () => {
      await result.current.play.handlePass();
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(async () => {
      await vi.runAllTimersAsync();
    });

    expect(tree.board.passes).toBe(1);
    expect(tree.isOver()).toBe(false);
    expect(tree.info.RE).toBeUndefined();
    expect(recordOutcome).not.toHaveBeenCalled();
    expect(setProfile).not.toHaveBeenCalled();
    expect(result.current.scoring.scoringState?.mode).toBe('confirming');
    expect(result.current.scoring.scoringState?.doublePassRisk?.initiator).toBe('ai');
    expect(d4Node.children).toHaveLength(1);

    // 点击“继续下”：撤回玩家停一手、清理孤立 PASS 分支、恢复玩家轮次且不重触发 AI
    act(() => {
      result.current.scoring.dismissConfirmingScoring();
    });
    expect(tree.current.id).toBe(d4Node.id);
    expect(tree.toPlay).toBe(BLACK);
    expect(tree.board.passes).toBe(0);
    expect(d4Node.children).toHaveLength(0);
    expect(result.current.scoring.scoringState).toBeNull();
    expect(engine.selectBotMove).toHaveBeenCalledTimes(1);

    // 再次进入顺序 B -> 切局仅清空状态，不误改旧局
    await act(async () => {
      await result.current.play.handlePass();
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(async () => {
      await vi.runAllTimersAsync();
    });
    expect(result.current.scoring.scoringState?.mode).toBe('confirming');
    const passNodeIdBeforeSwitch = tree.current.id;
    act(() => {
      result.current.scoring.clearScoringForGameSwitch();
    });
    expect(result.current.scoring.scoringState).toBeNull();
    expect(tree.current.id).toBe(passNodeIdBeforeSwitch);
    expect(tree.info.RE).toBeUndefined();
  });

  it('正常收完盘面顺序 A/B 均顺畅双停；双人模式未封口弹风险且确认不计人机战绩；复盘模式保留双停不拦截', async () => {
    // 1. 正常收完盘面：顺序 A（AI 先停 -> 玩家停）直接结算
    const { tree: closedA, ownership } = buildClosedTree();
    closedA.board.toPlay = WHITE;
    closedA.pass(); // 白(AI)先停
    const engineClosed = {
      analyzePosition: vi.fn(() => ({
        id: 'c1',
        promise: Promise.resolve(makeAnalysis({ blackOwnership: ownership })),
      })),
      selectBotMove: vi.fn().mockResolvedValue({
        move: PASS,
        analysis: makeAnalysis({ blackOwnership: ownership }),
      }),
      cancel: vi.fn(),
    } as unknown as KataGoClient19;

    const hookA = setupIntegratedHooks({
      tree: closedA,
      opponentMode: 'ai',
      engine: engineClosed,
    });
    await act(async () => {
      await hookA.result.current.play.handlePass();
    });
    expect(hookA.result.current.scoring.scoringState?.mode).toBe('finished');
    expect(closedA.info.RE).toBeTruthy();
    expect(hookA.recordOutcome).toHaveBeenCalledTimes(1);

    // 2. 正常收完盘面：顺序 B（玩家先停 -> AI 跟停）直接结算
    const { tree: closedB } = buildClosedTree();
    const hookB = setupIntegratedHooks({
      tree: closedB,
      opponentMode: 'ai',
      engine: engineClosed,
    });
    await act(async () => {
      await hookB.result.current.play.handlePass();
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(async () => {
      await vi.runAllTimersAsync();
    });
    expect(hookB.result.current.scoring.scoringState?.mode).toBe('finished');
    expect(closedB.info.RE).toBeTruthy();
    expect(hookB.recordOutcome).toHaveBeenCalledTimes(1);

    // 3. 双人模式未封口双停：弹风险确认，确认后不计人机战绩
    const humanTree = new GameTree19({ ruleset: 'chinese', komi: 7.5 });
    humanTree.pass();
    const hookHuman = setupIntegratedHooks({
      tree: humanTree,
      opponentMode: 'human',
      engine: null,
    });
    await act(async () => {
      await hookHuman.result.current.play.handlePass();
    });
    expect(hookHuman.result.current.scoring.scoringState?.mode).toBe('confirming');
    expect(hookHuman.result.current.scoring.scoringState?.doublePassRisk?.recordRankOutcome).toBe(
      false,
    );
    act(() => {
      hookHuman.result.current.scoring.handleConfirmManualScore();
    });
    expect(hookHuman.result.current.scoring.scoringState?.mode).toBe('finished');
    expect(hookHuman.recordOutcome).not.toHaveBeenCalled();

    // 4. 复盘模式保留正常双停，不弹风险确认、不写 RE
    const reviewTree = new GameTree19({ ruleset: 'chinese', komi: 7.5 });
    reviewTree.pass();
    const hookReview = setupIntegratedHooks({
      tree: reviewTree,
      opponentMode: 'ai',
      engine: null,
      studyMode: true,
    });
    await act(async () => {
      await hookReview.result.current.play.handlePass();
    });
    expect(reviewTree.board.passes).toBe(2);
    expect(reviewTree.info.RE).toBeUndefined();
    expect(hookReview.result.current.scoring.scoringState).toBeNull();
  });
});
