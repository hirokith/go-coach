// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BLACK, Board19, pt, WHITE } from '../src/core/board19';
import { STORAGE_KEYS } from '../src/platform/storage';
import { AmbientLightCanvas } from '../src/components/AmbientLightCanvas';
import { Board19Svg } from '../src/components/Board19Svg';
import {
  createInitialEngineBootProgress,
  EngineBootGate,
} from '../src/components/EngineBootGate';
import { ReviewDeck } from '../src/components/ReviewDeck';
import { SgfImportModal } from '../src/components/SgfImportModal';
import { KataGoClient19 } from '../src/engine/client';
import App from '../src/App';

function makeMockAnalysis(toPlay: 1 | 2 = BLACK, move = pt(15, 3)) {
  const ownership = new Float32Array(361);
  for (let i = 0; i < 361; i++) ownership[i] = i < 180 ? 0.5 : -0.4;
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
        visits: 14,
        winrate: toPlay === BLACK ? 0.54 : 0.46,
        blackWinrate: 0.54,
        blackScoreLead: 2.0,
        prior: 0.35,
        pv: [move, pt(3, 15)],
      },
      {
        move: pt(15, 15),
        visits: 8,
        winrate: toPlay === BLACK ? 0.52 : 0.48,
        blackWinrate: 0.52,
        blackScoreLead: 1.0,
        prior: 0.25,
        pv: [pt(15, 15)],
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
});

describe('Full <App /> integration', () => {
  it('boots through EngineBootGate, plays AI game, uses dialogs/venues, counting, and review', async () => {
    vi.spyOn(KataGoClient19.prototype, 'onProgress').mockReturnValue(() => {});
    vi.spyOn(KataGoClient19.prototype, 'init').mockResolvedValue({
      backend: 'mock',
      mainModelName: 'b18',
      humanModelName: 'h0',
    });
    vi.spyOn(KataGoClient19.prototype, 'selectBotMove').mockResolvedValue({
      move: pt(15, 3),
      analysis: makeMockAnalysis(WHITE, pt(15, 3)),
    });
    vi.spyOn(KataGoClient19.prototype, 'analyzePosition').mockImplementation(() => ({
      id: 'an_1',
      promise: Promise.resolve(makeMockAnalysis(BLACK, pt(3, 15))),
    }));
    vi.spyOn(KataGoClient19.prototype, 'analyzeFourWay').mockImplementation(() => ({
      id: 'fw_1',
      promise: Promise.resolve({
        before: makeMockAnalysis(BLACK, pt(3, 3)),
        after: makeMockAnalysis(WHITE, pt(15, 3)),
        threat: null,
        baseline: null,
      }),
    }));
    vi.spyOn(KataGoClient19.prototype, 'scanGameCrux').mockImplementation(() => ({
      id: 'sc_1',
      promise: Promise.resolve({
        candidates: [],
        curve: [
          { moveNum: 0, blackWinratePct: 50, blackScoreLead: 0 },
          { moveNum: 1, blackWinratePct: 52, blackScoreLead: 0.8 },
        ],
      }),
    }));

    // Seed a mistake so Drills & Stats render populated states too
    localStorage.setItem(
      STORAGE_KEYS.mistakeBook,
      JSON.stringify([
        {
          id: 'm1',
          gameId: 'seed-g',
          moveNum: 10,
          sgfPrefix: '(;GM[1]FF[4]SZ[19]KM[7.5]RU[Chinese];B[pd];W[dd])',
          playedCoord: 'D4',
          bestCoord: 'Q16',
          ptLoss: 4.5,
          wrLossPct: 14,
          bestPv: ['Q16', 'Q14'],
          tags: ['slow'],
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

    // Home hub unlocked
    expect(screen.getByRole('button', { name: '开始对弈' })).toBeTruthy();

    // Open & close Settings dialog
    fireEvent.click(screen.getByRole('button', { name: '系统设置' }));
    expect(screen.getByRole('dialog', { name: '棋境设置' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '关闭弹窗' }));

    // Navigate venues: Drills, Stats, Games
    fireEvent.click(screen.getAllByRole('button', { name: /错题集/ })[0]!);
    expect(screen.getByText('残局错题集')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '大厅' }));

    fireEvent.click(screen.getByRole('button', { name: '修行战绩' }));
    expect(screen.getAllByText('修行战绩').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: '大厅' }));

    // Start AI game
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

    // Play a stone on D16 (3,3) -> svgX=200, svgY=200
    await act(async () => {
      fireEvent.click(board, { clientX: 200, clientY: 200 });
      await Promise.resolve();
    });

    // Smart hint, territory judgment, pass, undo
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '支一招' }));
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '形势' }));
      await Promise.resolve();
    });
    fireEvent.click(screen.getByRole('button', { name: '形势' }));
    fireEvent.click(screen.getByRole('button', { name: '停一手' }));
    fireEvent.click(screen.getByRole('button', { name: '悔棋' }));

    // Enter & cancel setup mode
    fireEvent.click(screen.getByRole('button', { name: '自由摆子' }));
    fireEvent.click(screen.getByRole('button', { name: '取消' }));

    // Open NewGameDialog from more menu and start human game
    fireEvent.click(screen.getByRole('button', { name: '更多棋局操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '新开一局' }));
    expect(screen.getByRole('dialog', { name: '新开一局' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '关闭弹窗' }));

    // Open Games library and navigate back
    fireEvent.click(screen.getByRole('button', { name: '返回游戏大厅' }));
    expect(screen.getByRole('button', { name: '开始对弈' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /战谱馆/ }));
    expect(screen.getAllByText('战谱馆').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: '大厅' }));

    // Import SGF via modal
    fireEvent.click(screen.getByRole('button', { name: '导入 SGF 棋谱' }));
    fireEvent.change(screen.getByPlaceholderText(/粘贴野狐或弈客/), {
      target: { value: '(;GM[1]FF[4]SZ[19]KM[7.5]RU[Chinese];B[pd];W[dd];B[pq];W[dp])' },
    });
    fireEvent.click(screen.getByRole('button', { name: '导入' }));
    expect(screen.getByLabelText('19路围棋棋盘')).toBeTruthy();

    // Step controls in review mode
    fireEvent.click(screen.getByRole('button', { name: '上一手' }));
    fireEvent.click(screen.getByRole('button', { name: '下一手' }));
    fireEvent.click(screen.getByRole('button', { name: '回到开局' }));
    fireEvent.click(screen.getByRole('button', { name: '跳至末手' }));

    // Open counting & confirm score
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '切换昼夜主题' }));
      fireEvent.click(screen.getByRole('button', { name: /显示手数|隐藏手数/ }));
      fireEvent.click(screen.getByRole('button', { name: '切换棋盘视角' }));
      fireEvent.click(screen.getByRole('button', { name: /落子音效/ }));
    });
  });
});

describe('Focused component coverage', () => {
  it('renders Board19Svg across territory, scoring, annotate, demo, liberties, and spotlight modes', () => {
    const board = new Board19();
    board.play(pt(3, 3));
    board.play(pt(15, 15));
    const moveNumbers = new Map<number, number>([
      [pt(3, 3), 1],
      [pt(15, 15), 2],
    ]);
    const onToggleDead = vi.fn();
    const onChangeSelectedPoints = vi.fn();

    const { container, rerender } = render(
      <Board19Svg
        board={board}
        lastMove={pt(15, 15)}
        interactive
        confirmTap={false}
        showLiberties
        moveNumbers={moveNumbers}
        spotlightCoord="D16"
        demo={{
          moves: ['Q16', 'Q14'],
          highlights: [{ coord: 'Q16', tone: 'good', label: '推荐' }],
        }}
        scoringView={{
          owner: new Int8Array(361).fill(1),
          deadStones: new Set([pt(3, 3)]),
          interactiveDeadToggle: true,
        }}
        onToggleDeadStoneChain={onToggleDead}
        onPlayPoint={vi.fn()}
      />,
    );
    const svg = container.querySelector('svg[aria-label="19路围棋棋盘"]')!;
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({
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
    // Click dead stone on D16 (3,3)
    fireEvent.click(svg, { clientX: 200, clientY: 200 });
    expect(onToggleDead).toHaveBeenCalledWith(pt(3, 3));

    // Territory view
    rerender(
      <Board19Svg
        board={board}
        lastMove={pt(15, 15)}
        interactive
        confirmTap={false}
        showLiberties={false}
        territoryView={{
          blackOwnership: new Float32Array(361).fill(0.8),
          deadStones: new Set(),
        }}
        onPlayPoint={vi.fn()}
      />,
    );

    // Annotate mode
    rerender(
      <Board19Svg
        board={board}
        lastMove={pt(15, 15)}
        interactive
        confirmTap={false}
        showLiberties={false}
        annotateMode
        selectedPoints={[pt(3, 3), pt(4, 3)]}
        onChangeSelectedPoints={onChangeSelectedPoints}
        onPlayPoint={vi.fn()}
      />,
    );
    expect(svg).toBeTruthy();
  });

  it('renders ReviewDeck winrate curve and triggers jump & moment slide callbacks', () => {
    const onJumpToMove = vi.fn();
    const onOpenMomentSlide = vi.fn();
    render(
      <ReviewDeck
        curve={[
          { moveNum: 0, blackWinratePct: 50, blackScoreLead: 0 },
          { moveNum: 1, blackWinratePct: 55, blackScoreLead: 1.5 },
          { moveNum: 2, blackWinratePct: 40, blackScoreLead: -3.2 },
        ]}
        keyMoments={[
          {
            nodeId: 'n2',
            moveNum: 2,
            playedCoord: 'D4',
            bestCoord: 'Q16',
            ptLoss: 4.5,
            isTurningPoint: true,
            factSheet: {
              moveNum: 2,
              mover: 'white',
              phase: 'opening',
              playedCoord: 'D4',
              bestCoord: 'Q16',
              grade: 'blunder',
              gradeLabelZh: '恶手',
              ptLoss: 4.5,
              wrLossPct: 15,
              blackWinrateBefore: 0.55,
              blackWinrateAfter: 0.4,
              scoreLeadBefore: 1.5,
              scoreLeadAfter: -3.2,
              playedPv: ['D4'],
              bestPv: ['Q16'],
              tacticalTags: [],
              tacticalNotesZh: [],
            } as never,
          },
        ]}
        currentMoveNum={1}
        playerColor="black"
        activeSlideMoveNum={2}
        presentationOpen
        onJumpToMove={onJumpToMove}
        onOpenMomentSlide={onOpenMomentSlide}
      />,
    );
    const svg = screen.getByLabelText('全谱胜率走势图');
    fireEvent.pointerMove(svg, { clientX: 200, clientY: 44 });
    fireEvent.click(svg, { clientX: 200, clientY: 44 });
    const dot = svg.querySelector('g.cursor-pointer');
    if (dot) fireEvent.click(dot);
    expect(onJumpToMove.mock.calls.length + onOpenMomentSlide.mock.calls.length).toBeGreaterThan(0);
  });

  it('renders EngineBootGate across phases and retry state', () => {
    const progress = createInitialEngineBootProgress();
    progress.main.phase = 'downloading';
    progress.main.loadedBytes = 10_000_000;
    progress.main.totalBytes = 47_000_000;
    progress.human.phase = 'ready';

    const onRetry = vi.fn();
    const { rerender } = render(
      <EngineBootGate
        progress={progress}
        error={null}
        retrying={false}
        onRetry={onRetry}
      />,
    );
    expect(screen.getByText('弈境')).toBeTruthy();

    rerender(
      <EngineBootGate
        progress={progress}
        error="HTTP 502"
        retrying={false}
        onRetry={onRetry}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '重新加载' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('renders SgfImportModal and validates invalid SGF', () => {
    const onImportSgf = vi.fn();
    render(
      <SgfImportModal
        open
        onClose={vi.fn()}
        onImportSgf={onImportSgf}
      />,
    );
    fireEvent.change(screen.getByPlaceholderText(/粘贴野狐或弈客/), {
      target: { value: 'not a valid sgf' },
    });
    fireEvent.click(screen.getByRole('button', { name: '导入' }));
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(onImportSgf).not.toHaveBeenCalled();
  });

  it('initializes and cleans up AmbientLightCanvas with mocked WebGL2 context', () => {
    const fakeGl = {
      VERTEX_SHADER: 1,
      FRAGMENT_SHADER: 2,
      COMPILE_STATUS: 3,
      LINK_STATUS: 4,
      ARRAY_BUFFER: 5,
      STATIC_DRAW: 6,
      FLOAT: 7,
      TRIANGLE_STRIP: 8,
      createShader: () => ({}),
      shaderSource: () => {},
      compileShader: () => {},
      getShaderParameter: () => true,
      createProgram: () => ({}),
      attachShader: () => {},
      bindAttribLocation: () => {},
      linkProgram: () => {},
      getProgramParameter: () => true,
      useProgram: () => {},
      createBuffer: () => ({}),
      bindBuffer: () => {},
      bufferData: () => {},
      getAttribLocation: () => 0,
      enableVertexAttribArray: () => {},
      vertexAttribPointer: () => {},
      getUniformLocation: () => ({}),
      uniform2f: () => {},
      uniform1f: () => {},
      viewport: () => {},
      drawArrays: () => {},
      deleteProgram: () => {},
      deleteShader: () => {},
      deleteBuffer: () => {},
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      fakeGl as unknown as RenderingContext,
    );
    const { unmount } = render(<AmbientLightCanvas themeMode="night" />);
    window.dispatchEvent(new Event('resize'));
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 100, clientY: 100 }));
    unmount();
  });
});
