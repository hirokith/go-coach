// @vitest-environment happy-dom
import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerToClientMessage } from '../shared/protocol';
import { BLACK, Board19, pt, WHITE } from '../src/core/board19';
import { loadLocalPlayerProfile, saveLocalPlayerProfile } from '../src/core/gameRouter';
import { GameTree19 } from '../src/core/sgf';
import { Board19Svg } from '../src/components/Board19Svg';
import { BoardScoringOverlay } from '../src/components/BoardScoringOverlay';
import { PhotoImportModal } from '../src/components/PhotoImportModal';
import { EngineRequestCancelledError, type KataGoClient19 } from '../src/engine/client';
import { useCoachSession } from '../src/hooks/useCoachSession';
import { usePreferences } from '../src/hooks/usePreferences';
import { useSmartHint } from '../src/hooks/useSmartHint';
import { STORAGE_KEYS } from '../src/platform/storage';

beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('BoardScoringOverlay (D4 structured winner)', () => {
  it('uses explicit winner for resignation instead of parsing headlineZh', () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <BoardScoringOverlay
        mode="finished"
        opponentMode="ai"
        playerNumColor={BLACK}
        headlineZh="Custom Resign Title"
        winner={BLACK}
        score={null}
        onClose={onClose}
      />,
    );

    expect(screen.getByText('漂亮！对手投子认负')).toBeTruthy();
    expect(screen.getByText('胜')).toBeTruthy();

    rerender(
      <BoardScoringOverlay
        mode="finished"
        opponentMode="ai"
        playerNumColor={BLACK}
        headlineZh="Custom Resign Title"
        winner={WHITE}
        score={null}
        onClose={onClose}
      />,
    );

    expect(screen.getByText('投子认负 · 虽败犹荣')).toBeTruthy();
    expect(screen.getByText('悟')).toBeTruthy();
  });

  it('fires confirm and cancel callbacks in confirming mode', () => {
    const onConfirmScore = vi.fn();
    const onCancelConfirm = vi.fn();
    const onClose = vi.fn();
    render(
      <BoardScoringOverlay
        mode="confirming"
        opponentMode="ai"
        playerNumColor={BLACK}
        headlineZh="点目"
        score={{
          black: 185,
          white: 176,
          komi: 7.5,
          bonus: 0,
          margin: 1.5,
          winner: BLACK,
          resultCode: 'B+1.5',
          resultZh: '黑胜1.5目',
          deadCount: 0,
        }}
        onConfirmScore={onConfirmScore}
        onCancelConfirm={onCancelConfirm}
        onClose={onClose}
      />,
    );

    expect(screen.getByText('当前你领先 1.5 目')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '确认结算' }));
    fireEvent.click(screen.getByRole('button', { name: '继续对弈' }));
    expect(onConfirmScore).toHaveBeenCalledTimes(1);
    expect(onCancelConfirm).toHaveBeenCalledTimes(1);
  });
});

describe('Board19Svg (P4 Enter guard & D5 timer cleanup)', () => {
  it('ignores Enter keydown when a button is focused, and commits pendingPt otherwise', () => {
    const board = new Board19();
    const onPlayPoint = vi.fn();

    const { container } = render(
      <div>
        <button type="button" data-testid="toolbar-btn">
          工具按钮
        </button>
        <Board19Svg
          board={board}
          lastMove={-1}
          interactive
          confirmTap
          showLiberties={false}
          onPlayPoint={onPlayPoint}
        />
      </div>,
    );

    const svg = container.querySelector('svg[aria-label="19路围棋棋盘"]')!;
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 760,
      bottom: 760,
      width: 760,
      height: 760,
      toJSON: () => ({}),
    });

    // Select a point under confirmTap to establish pendingPt
    fireEvent.click(svg, { clientX: 380, clientY: 380 });
    expect(onPlayPoint).not.toHaveBeenCalled();

    // Pressing Enter while a button has focus must NOT play the stone
    const toolbarBtn = screen.getByTestId('toolbar-btn');
    toolbarBtn.focus();
    fireEvent.keyDown(toolbarBtn, { key: 'Enter', bubbles: true });
    expect(onPlayPoint).not.toHaveBeenCalled();

    // Pressing Enter when focus is outside interactive controls commits pendingPt
    toolbarBtn.blur();
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(onPlayPoint).toHaveBeenCalledTimes(1);
  });

  it('clears FX timers cleanly on unmount after a stone is placed', () => {
    vi.useFakeTimers();
    const board1 = new Board19();
    const board2 = board1.clone();
    board2.play(pt(9, 9));

    const { rerender, unmount } = render(
      <Board19Svg
        board={board1}
        lastMove={-1}
        interactive
        confirmTap={false}
        showLiberties={false}
        onPlayPoint={vi.fn()}
      />,
    );
    rerender(
      <Board19Svg
        board={board2}
        lastMove={pt(9, 9)}
        interactive
        confirmTap={false}
        showLiberties={false}
        onPlayPoint={vi.fn()}
      />,
    );

    const clearSpy = vi.spyOn(window, 'clearTimeout');
    unmount();
    expect(clearSpy).toHaveBeenCalled();
    vi.runAllTimers();
  });
});

describe('PhotoImportModal (P4 StrictMode & ObjectURL lifecycle)', () => {
  it('assigns sequential move numbers cleanly under StrictMode and undoes last', () => {
    render(
      <StrictMode>
        <PhotoImportModal open onClose={vi.fn()} onImportSgf={vi.fn()} />
      </StrictMode>,
    );

    // Switch to numbered kifu mode
    fireEvent.click(screen.getByText('书本带手数棋谱'));
    fireEvent.click(screen.getByRole('button', { name: /标手数 \(#1\)/ }));

    const d4Btn = screen.getByRole('button', { name: 'D4' });
    const q16Btn = screen.getByRole('button', { name: 'Q16' });

    fireEvent.click(d4Btn);
    expect(d4Btn.textContent?.trim()).toBe('1');
    expect(screen.getByRole('button', { name: /标手数 \(#2\)/ })).toBeTruthy();

    fireEvent.click(q16Btn);
    expect(q16Btn.textContent?.trim()).toBe('2');
    expect(screen.getByRole('button', { name: /标手数 \(#3\)/ })).toBeTruthy();

    // Clicking last assigned cell undoes move #2 cleanly
    fireEvent.click(q16Btn);
    expect(q16Btn.textContent?.trim()).toBe('');
    expect(screen.getByRole('button', { name: /标手数 \(#2\)/ })).toBeTruthy();
  });

  it('revokes ObjectURL on image replacement and on unmount', () => {
    const createSpy = vi
      .spyOn(URL, 'createObjectURL')
      .mockReturnValueOnce('blob:test-1')
      .mockReturnValueOnce('blob:test-2');
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    const { container, unmount } = render(
      <PhotoImportModal open onClose={vi.fn()} onImportSgf={vi.fn()} />,
    );
    const fileInputs = container.querySelectorAll('input[type="file"]');
    const albumInput = fileInputs[1]!;

    fireEvent.change(albumInput, {
      target: { files: [new File(['img1'], 'a.png', { type: 'image/png' })] },
    });
    expect(createSpy).toHaveBeenCalledTimes(1);
    expect(revokeSpy).not.toHaveBeenCalled();

    fireEvent.change(albumInput, {
      target: { files: [new File(['img2'], 'b.png', { type: 'image/png' })] },
    });
    expect(createSpy).toHaveBeenCalledTimes(2);
    expect(revokeSpy).toHaveBeenCalledWith('blob:test-1');

    unmount();
    expect(revokeSpy).toHaveBeenCalledWith('blob:test-2');
  });
});

describe('usePreferences (P5/P6 storage persistence)', () => {
  it('persists theme, perspective, move numbers, sound, and passcode', () => {
    const { result } = renderHook(() => usePreferences());

    expect(result.current.themeMode).toBe('night');
    act(() => {
      result.current.handleToggleTheme();
      result.current.handleTogglePerspective();
      result.current.handleToggleMoveNumbers();
      result.current.handleToggleSound();
      result.current.handleChangePasscode('secret-123');
    });

    expect(result.current.themeMode).toBe('day');
    expect(document.documentElement.dataset.theme).toBe('day');
    expect(localStorage.getItem(STORAGE_KEYS.theme)).toBe('day');
    expect(localStorage.getItem(STORAGE_KEYS.passcode)).toBe('secret-123');
    expect(localStorage.getItem(STORAGE_KEYS.perspective)).toBe(result.current.boardPerspective);
    expect(localStorage.getItem(STORAGE_KEYS.moveNumbers)).toBe(
      result.current.showMoveNumbers ? '1' : '0',
    );
  });
});

describe('useSmartHint (P5/P2 epoch guard & cancel handling)', () => {
  const makeBaseOpts = (engine: KataGoClient19) => {
    const tree = new GameTree19();
    return {
      engineRef: { current: engine },
      treeRef: { current: tree },
      factsMapRef: { current: new Map() },
      gameEpochRef: { current: 1 },
      engineReady: { backend: 'mock', mainModelName: 'm', humanModelName: 'h' },
      activeFact: null,
      canHumanPlayNow: true,
      studyMode: false,
      tacticalOverlay: null,
      setTacticalOverlay: vi.fn(),
      setActiveFact: vi.fn(),
      evaluateMoveNode: vi.fn().mockResolvedValue(null),
      showTacticalOverlay: vi.fn(),
      showToast: vi.fn(),
    };
  };

  it('discards stale hint results when gameEpoch changes mid-flight', async () => {
    let resolveAnalysis!: (v: unknown) => void;
    const engine = {
      analyzePosition: vi.fn(() => ({
        id: 'req_1',
        promise: new Promise((res) => {
          resolveAnalysis = res;
        }),
      })),
    } as unknown as KataGoClient19;

    const opts = makeBaseOpts(engine);
    const { result } = renderHook(() => useSmartHint(opts));

    let pending!: Promise<void>;
    act(() => {
      pending = result.current.handleSmartHint();
    });

    // Simulate switching games before engine responds
    opts.gameEpochRef.current = 2;
    await act(async () => {
      resolveAnalysis({
        toPlay: BLACK,
        visits: 36,
        blackWinrate: 0.52,
        blackScoreLead: 1.0,
        blackOwnership: new Float32Array(361),
        policy: new Float32Array(362),
        moves: [
          {
            move: pt(15, 3),
            visits: 20,
            winrate: 0.52,
            blackWinrate: 0.52,
            blackScoreLead: 1.0,
            prior: 0.25,
            pv: [pt(15, 3), pt(3, 3)],
          },
        ],
      });
      await pending;
    });

    expect(opts.showTacticalOverlay).not.toHaveBeenCalled();
    expect(result.current.hintLoading).toBe(false);
  });

  it('silently ignores EngineRequestCancelledError without showing error toast', async () => {
    const engine = {
      analyzePosition: vi.fn(() => ({
        id: 'req_2',
        promise: Promise.reject(new EngineRequestCancelledError('req_2')),
      })),
    } as unknown as KataGoClient19;

    const opts = makeBaseOpts(engine);
    const { result } = renderHook(() => useSmartHint(opts));

    await act(async () => {
      await result.current.handleSmartHint();
    });

    expect(opts.showToast).not.toHaveBeenCalled();
    expect(result.current.hintLoading).toBe(false);
  });

  it('toggles off existing hint overlay when invoked again', async () => {
    const engine = {
      analyzePosition: vi.fn(),
    } as unknown as KataGoClient19;

    const opts = {
      ...makeBaseOpts(engine),
      tacticalOverlay: {
        model: { source: 'hint' },
        activeOptionId: 'opt_1',
        highlightedStep: null,
      } as unknown as Parameters<typeof useSmartHint>[0]['tacticalOverlay'],
    };
    const { result } = renderHook(() => useSmartHint(opts));

    await act(async () => {
      await result.current.handleSmartHint();
    });

    expect(opts.setTacticalOverlay).toHaveBeenCalledWith(null);
    expect(engine.analyzePosition).not.toHaveBeenCalled();
  });
});

describe('useCoachSession (D1 local profile source of truth)', () => {
  it('does not let per-game DO overwrite local global profile and emits completion once', () => {
    const sockets: FakeSocket[] = [];
    class FakeSocket {
      static OPEN = 1;
      readyState = FakeSocket.OPEN;
      onopen: (() => void) | null = null;
      onmessage: ((ev: { data: string }) => void) | null = null;
      onclose: (() => void) | null = null;
      sent: string[] = [];
      constructor(public url: string) {
        sockets.push(this);
      }
      send(data: string) {
        this.sent.push(data);
      }
      close() {
        this.readyState = 3;
      }
      emitMessage(msg: ServerToClientMessage) {
        this.onmessage?.({ data: JSON.stringify(msg) });
      }
    }
    vi.stubGlobal('WebSocket', FakeSocket);

    const localProfile = {
      currentKyu: 10,
      wins: 7,
      losses: 2,
      streak: 2,
      bestKyu: 9,
      mistakeTagCounts: { shape: 3 },
    };
    saveLocalPlayerProfile(localProfile);

    const onAssistantMessageComplete = vi.fn();
    const { result } = renderHook(() =>
      useCoachSession({
        gameId: 'game-d1-test',
        passcode: '',
        onAssistantMessageComplete,
      }),
    );

    const ws = sockets[0]!;
    act(() => {
      ws.onopen?.();
      ws.emitMessage({
        type: 'session_state',
        gameId: 'game-d1-test',
        sgf: '(;GM[1]FF[4]SZ[19]KM[7.5]RU[Chinese])',
        playerColor: 'black',
        profile: {
          currentKyu: 15,
          wins: 0,
          losses: 0,
          streak: 0,
          bestKyu: null,
          mistakeTagCounts: {},
        },
        messages: [],
        llmConfigured: true,
      });
      ws.emitMessage({
        type: 'profile_updated',
        profile: {
          currentKyu: 20,
          wins: 0,
          losses: 99,
          streak: -5,
          bestKyu: null,
          mistakeTagCounts: {},
        },
        levelStep: 'down',
      });
    });

    expect(result.current.profile).toEqual(localProfile);
    expect(loadLocalPlayerProfile(15)).toEqual(localProfile);

    act(() => {
      ws.emitMessage({
        type: 'message_start',
        message: {
          id: 'm1',
          gameId: 'game-d1-test',
          nodeId: 'n1',
          moveNum: 5,
          role: 'assistant',
          content: '',
          status: 'streaming',
          createdAt: Date.now(),
        },
      });
      ws.emitMessage({ type: 'message_delta', messageId: 'm1', delta: '好棋，' });
      ws.emitMessage({ type: 'message_delta', messageId: 'm1', delta: '厚实。' });
      ws.emitMessage({ type: 'message_done', messageId: 'm1', content: '好棋，厚实。' });
    });

    expect(onAssistantMessageComplete).toHaveBeenCalledTimes(1);
    expect(onAssistantMessageComplete).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'm1',
        moveNum: 5,
        content: '好棋，厚实。',
        status: 'done',
      }),
    );

    vi.unstubAllGlobals();
  });
});
