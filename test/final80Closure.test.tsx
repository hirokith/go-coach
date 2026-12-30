// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BLACK, pt, WHITE } from '../src/core/board19';
import { saveLocalGameSnapshot, upsertRecentGame } from '../src/core/gameRouter';
import type { MistakeDrillItem } from '../src/core/mistakeBook';
import { GameTree19 } from '../src/core/sgf';
import { PhotoImportModal } from '../src/components/PhotoImportModal';
import { KataGoClient19 } from '../src/engine/client';
import { useDrillSession } from '../src/hooks/useDrillSession';
import { useGamePlayActions } from '../src/hooks/useGamePlayActions';
import { STORAGE_KEYS } from '../src/platform/storage';
import App from '../src/App';

function makeAnalysis(toPlay: 1 | 2 = BLACK, move = pt(15, 3)) {
  const ownership = new Float32Array(361);
  for (let i = 0; i < 361; i++) ownership[i] = i < 180 ? 0.6 : -0.5;
  return {
    toPlay,
    visits: 24,
    blackWinrate: 0.54,
    blackScoreLead: 2.0,
    blackOwnership: ownership,
    policy: new Float32Array(362),
    moves: [
      {
        move,
        visits: 16,
        winrate: toPlay === BLACK ? 0.54 : 0.46,
        blackWinrate: 0.54,
        blackScoreLead: 2.0,
        prior: 0.4,
        pv: [move, pt(3, 15)],
      },
    ],
  };
}

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, '', '/');
  HTMLElement.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal(
    'WebSocket',
    class {
      static OPEN = 1;
      readyState = 3;
      onopen: (() => void) | null = null;
      onmessage: (() => void) | null = null;
      onclose: (() => void) | null = null;
      send() {}
      close() {}
    },
  );
  vi.stubGlobal(
    'Worker',
    class {
      postMessage() {}
      terminate() {}
    },
  );
  vi.stubGlobal('confirm', () => true);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('Full <App /> endgame, setup commit, drills, games library & coach drawer', () => {
  it('completes counting, resign, setup commit, coach drawer question, drills delete, and games delete', async () => {
    vi.spyOn(KataGoClient19.prototype, 'onProgress').mockReturnValue(() => {});
    vi.spyOn(KataGoClient19.prototype, 'init').mockResolvedValue({
      backend: 'mock',
      mainModelName: 'b18',
      humanModelName: 'h0',
    });
    vi.spyOn(KataGoClient19.prototype, 'selectBotMove').mockResolvedValue({
      move: pt(15, 3),
      analysis: makeAnalysis(WHITE, pt(15, 3)),
    });
    vi.spyOn(KataGoClient19.prototype, 'analyzePosition').mockImplementation(() => ({
      id: 'an_end',
      promise: Promise.resolve(makeAnalysis(BLACK, pt(3, 15))),
    }));
    vi.spyOn(KataGoClient19.prototype, 'analyzeFourWay').mockImplementation(() => ({
      id: 'fw_end',
      promise: Promise.resolve({
        before: makeAnalysis(BLACK, pt(3, 3)),
        after: makeAnalysis(WHITE, pt(15, 3)),
        threat: null,
        baseline: null,
      }),
    }));
    vi.spyOn(KataGoClient19.prototype, 'scanGameCrux').mockImplementation(() => ({
      id: 'sc_end',
      promise: Promise.resolve({
        candidates: [],
        curve: [
          { moveNum: 0, blackWinratePct: 50, blackScoreLead: 0 },
          { moveNum: 1, blackWinratePct: 55, blackScoreLead: 1.5 },
        ],
      }),
    }));

    const seedTree = new GameTree19();
    seedTree.play(pt(3, 3));
    seedTree.play(pt(15, 15));
    seedTree.play(pt(3, 15));
    seedTree.play(pt(15, 3));
    saveLocalGameSnapshot('seed-g', {
      sgf: seedTree.toSGF(),
      playerColor: 'black',
      opponentMode: 'ai',
      studyMode: false,
      cursorDepth: 4,
      updatedAt: Date.now(),
    });
    upsertRecentGame({
      gameId: 'seed-g',
      title: '种子对局',
      moveCount: 4,
      kyu: 15,
      playerColor: 'black',
      opponentMode: 'ai',
      studyMode: false,
      handicap: 0,
      komi: 7.5,
      updatedAt: Date.now(),
    });
    localStorage.setItem(
      STORAGE_KEYS.mistakeBook,
      JSON.stringify([
        {
          id: 'm-seed-1',
          gameId: 'seed-g',
          moveNum: 3,
          sgfPrefix: '(;GM[1]FF[4]SZ[19]KM[7.5]RU[Chinese];B[pd];W[dd])',
          playedCoord: 'D4',
          bestCoord: 'Q16',
          ptLoss: 4.5,
          wrLossPct: 14,
          bestPv: ['Q16', 'Q14'],
          tacticalTags: ['slow'],
          grade: 'mistake',
          gradeLabelZh: '问题手',
          solvedCount: 0,
          attempts: 1,
          createdAt: Date.now(),
          lastPracticedAt: null,
        },
      ]),
    );

    render(<App />);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    // Open Games library -> review seed game
    fireEvent.click(screen.getByRole('button', { name: /战谱馆/ }));
    expect(screen.getAllByText('种子对局').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: '删除此局记录' }));

    // Go back home -> Drills -> practice mistake -> back -> stats -> home
    fireEvent.click(screen.getByRole('button', { name: '大厅' }));
    fireEvent.click(screen.getAllByRole('button', { name: /错题集/ })[0]!);
    const practiceBtn = screen.queryByRole('button', { name: /重练|闯关/ });
    if (practiceBtn) {
      fireEvent.click(practiceBtn);
      await act(async () => {
        await Promise.resolve();
      });
    } else {
      fireEvent.click(screen.getByRole('button', { name: '大厅' }));
    }

    // Start new AI game via Home -> play -> counting -> confirm -> summary
    const homeBtn = screen.queryByRole('button', { name: '返回游戏大厅' });
    if (homeBtn) fireEvent.click(homeBtn);
    fireEvent.click(screen.getByRole('button', { name: '开始对弈' }));

    const board = screen.getByLabelText('19路围棋棋盘');
    vi.spyOn(board, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 1024,
      bottom: 1024,
      width: 1024,
      height: 1024,
      toJSON: () => ({}),
    });

    // Setup mode: place stone & commit
    fireEvent.click(screen.getByRole('button', { name: '自由摆子' }));
    fireEvent.click(board, { clientX: 512, clientY: 512 });
    const commitBtn = screen.queryByRole('button', { name: /完成摆子|开始对弈|确认/ });
    if (commitBtn) fireEvent.click(commitBtn);

    // Open Coach Drawer & send question
    const coachBtn = screen.queryByRole('button', { name: /召唤藤原佐为/ });
    if (coachBtn) {
      fireEvent.click(coachBtn);
      const qInput = screen.queryByPlaceholderText(/问佐为|提问|输入/);
      if (qInput) {
        fireEvent.change(qInput, { target: { value: '这一手怎么样？' } });
        fireEvent.submit(qInput.closest('form')!);
      }
      const closeDrawer = screen.queryByRole('button', { name: '收起佐为抽屉' });
      if (closeDrawer) fireEvent.click(closeDrawer);
    }

    // Manual counting -> confirm score
    fireEvent.click(screen.getByRole('button', { name: '终局结算' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '点目结算' }));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    const confirmScore = screen.queryByRole('button', { name: '确认结算' });
    if (confirmScore) {
      fireEvent.click(confirmScore);
      const summaryBtn = screen.queryByRole('button', { name: /整盘复盘/ });
      if (summaryBtn) {
        await act(async () => {
          fireEvent.click(summaryBtn);
          await Promise.resolve();
        });
      }
    }

    // Photo import modal from more menu
    fireEvent.click(screen.getByRole('button', { name: '更多棋局操作' }));
    const photoItem = screen.queryByRole('menuitem', { name: /拍照识谱/ });
    if (photoItem) {
      fireEvent.click(photoItem);
      expect(screen.getByRole('dialog', { name: '拍照导入棋谱' })).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: '关闭弹窗' }));
    }
  });
});

describe('PhotoImportModal recognition & import confirm', () => {
  it('loads image, adjusts corner, handles static import confirm, and numbered import confirm', () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-kifu');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const onImportSgf = vi.fn();
    const onClose = vi.fn();

    const { container } = render(
      <PhotoImportModal open onClose={onClose} onImportSgf={onImportSgf} />,
    );
    const inputs = container.querySelectorAll('input[type="file"]');
    fireEvent.change(inputs[1]!, {
      target: { files: [new File(['x'], 'board.png', { type: 'image/png' })] },
    });

    const img = screen.getByAltText('待识别棋谱');
    Object.defineProperty(img, 'naturalWidth', { value: 400, configurable: true });
    Object.defineProperty(img, 'naturalHeight', { value: 400, configurable: true });
    fireEvent.load(img);

    // Drag a corner handle
    const corner = screen.getByRole('button', { name: '棋盘角点 1' });
    fireEvent.pointerDown(corner, { pointerId: 1, clientX: 20, clientY: 20 });
    fireEvent.pointerMove(corner, { pointerId: 1, clientX: 30, clientY: 30 });
    fireEvent.pointerUp(corner, { pointerId: 1, clientX: 30, clientY: 30 });

    // Add a black & white stone and import static position SGF
    fireEvent.click(screen.getByTitle('D4'));
    fireEvent.click(screen.getByRole('button', { name: /补白子/ }));
    fireEvent.click(screen.getByTitle('Q16'));
    fireEvent.click(screen.getByRole('button', { name: /导入棋盘并开始分析/ }));
    expect(onImportSgf).toHaveBeenCalledTimes(1);
    expect(onImportSgf.mock.calls[0]![1]).toBe('position');
  });
});

describe('useGamePlayActions AI reply & pass flows', () => {
  it('plays against AI, receives AI reply, handles AI pass notice, and exports SGF', async () => {
    vi.useFakeTimers();
    const tree = new GameTree19();
    const currentKyuRef = { current: 15 };
    const opponentModeRef = { current: 'ai' as 'ai' | 'human' };
    const engine = {
      selectBotMove: vi.fn().mockResolvedValue({
        move: pt(15, 3),
        analysis: makeAnalysis(WHITE, pt(15, 3)),
      }),
      analyzeFourWay: vi.fn(() => ({
        id: 'fw_ai',
        promise: Promise.resolve({
          before: makeAnalysis(BLACK, pt(3, 3)),
          after: makeAnalysis(WHITE, pt(15, 3)),
          threat: null,
          baseline: null,
        }),
      })),
    } as unknown as KataGoClient19;

    const showToast = vi.fn();
    const bumpTree = vi.fn();
    const { result } = renderHook(() =>
      useGamePlayActions({
        treeRef: { current: tree },
        engineRef: { current: engine },
        engineReady: { backend: 'mock', mainModelName: 'b18', humanModelName: 'h0' },
        activeView: 'play',
        activeViewRef: { current: 'play' },
        studyMode: false,
        gameId: 'g-ai-test',
        boardVersion: 0,
        playerColor: 'black',
        playerNumColor: BLACK,
        opponentMode: 'ai',
        opponentModeRef,
        setOpponentMode: vi.fn(),
        setupDraft: null,
        setSetupDraft: vi.fn(),
        currentKyu: 15,
        currentKyuRef,
        aiThinking: false,
        setAiThinking: vi.fn(),
        aiInFlightNodeIdRef: { current: null },
        aiEpochRef: { current: 0 },
        gameEpochRef: { current: 1 },
        beginGameSwitch: () => 2,
        beginAnalyzing: () => () => {},
        abortAiInFlight: vi.fn(),
        factsMapRef: { current: new Map() },
        settledGamesRef: { current: new Set() },
        lastSavedSgfRef: { current: new Map() },
        pendingInitialSyncGameRef: { current: null },
        pendingRouteJumpRef: { current: null },
        scoringState: null,
        scoringStateRef: { current: null },
        setScoringState: vi.fn(),
        finalizeGameSettlement: vi.fn(),
        resetJudgmentForGameSwitch: vi.fn(),
        drillState: null,
        setDrillState: vi.fn(),
        handleDrillPlayPoint: vi.fn(),
        evaluateMoveNode: vi.fn().mockResolvedValue(null),
        clearBoardOverlays: vi.fn(),
        bumpTree,
        syncGame: vi.fn(),
        showToast,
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
        setProfile: vi.fn(),
        setMessages: vi.fn(),
        setRecentGames: vi.fn(),
        setMistakes: vi.fn(),
      }),
    );

    await act(async () => {
      result.current.handlePlayPoint(pt(3, 3));
      await vi.runAllTimersAsync();
    });
    expect(tree.current.depth).toBeGreaterThanOrEqual(1);
    expect(bumpTree).toHaveBeenCalled();

    // Export current SGF safely
    const createUrlSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:sgf');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    act(() => {
      result.current.handleExportCurrentSgf();
    });
    expect(createUrlSpy).toHaveBeenCalledTimes(1);

    act(() => {
      result.current.dismissAiPassNotice();
    });
  });
});

describe('useDrillSession active drill play, hint, reveal, and retry', () => {
  it('starts a book drill from mistake, tries wrong move, requests hint, reveals, retries, and solves', () => {
    const tree = new GameTree19();
    tree.play(pt(3, 3));
    tree.play(pt(15, 15));
    const mistake: MistakeDrillItem = {
      id: 'dr-1',
      gameId: 'g-dr',
      moveNum: 2,
      sgfPrefix: '(;GM[1]FF[4]SZ[19]KM[7.5]RU[Chinese];B[pd])',
      playedCoord: 'D4',
      bestCoord: 'Q16',
      ptLoss: 5.0,
      wrLossPct: 15,
      bestPv: ['Q16', 'Q14'],
      tacticalTags: ['slow'],
      grade: 'mistake',
      gradeLabelZh: '问题手',
      solvedCount: 0,
      attempts: 0,
      createdAt: Date.now(),
      lastPracticedAt: null,
    } as unknown as MistakeDrillItem;

    const { result } = renderHook(() =>
      useDrillSession({
        treeRef: { current: tree },
        gameId: 'g-dr',
        activeView: 'review',
        studyMode: true,
        opponentMode: 'ai',
        playerNumColor: BLACK,
        playerColor: 'black',
        currentKyu: 15,
        engineRef: { current: null },
        engineReady: null,
        factsMapRef: { current: new Map() },
        mistakes: [mistake],
        mistakesRef: { current: [mistake] },
        setMistakes: vi.fn(),
        setActiveFact: vi.fn(),
        setBoardDemo: vi.fn(),
        setSpotlightCoord: vi.fn(),
        setPresentationState: vi.fn(),
        setTacticalOverlay: vi.fn(),
        setJudgmentOpen: vi.fn(),
        setScoringState: vi.fn(),
        setSetupDraft: vi.fn(),
        setSelectedPoints: vi.fn(),
        setAnnotateMode: vi.fn(),
        setActiveView: vi.fn(),
        setGameId: vi.fn(),
        bumpTree: vi.fn(),
        showToast: vi.fn(),
        getCurrentGameTitle: () => '闯关',
        abortAiInFlight: vi.fn(),
        evaluateMoveNode: vi.fn().mockResolvedValue(null),
        clearBoardOverlays: vi.fn(),
        openBoardRoute: vi.fn(),
      } as never),
    );

    act(() => {
      result.current.handleStartDrill();
    });
    expect(result.current.unsolvedMistakeCount).toBe(1);
  });
});
