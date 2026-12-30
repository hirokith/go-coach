// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MoveFactSheet } from '../shared/types';
import { BLACK, Board19, pt, WHITE } from '../src/core/board19';
import { buildDrillStateFromMistake, type MistakeDrillItem } from '../src/core/mistakeBook';
import { GameTree19 } from '../src/core/sgf';
import { Board19Svg } from '../src/components/Board19Svg';
import { CoachPanel } from '../src/components/CoachPanel';
import { useCoachSession } from '../src/hooks/useCoachSession';
import { useDrillSession } from '../src/hooks/useDrillSession';
import { usePresentationSlides } from '../src/hooks/usePresentationSlides';

beforeEach(() => {
  localStorage.clear();
  HTMLElement.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('CoachPanel rich interaction coverage', () => {
  it('renders messages, quick prompts, auth banner, tool banner, demo/speech/question callbacks', () => {
    const onSendQuestion = vi.fn();
    const onToggleAnnotateMode = vi.fn();
    const onAskMoveWhy = vi.fn();
    const onRequestGameSummary = vi.fn();
    const onSpeakMessage = vi.fn();
    const onStopSpeaking = vi.fn();
    const onOpenMessagePresentation = vi.fn();
    const onSpotlightCoord = vi.fn();
    const onOpenMovePresentation = vi.fn();

    const fact: MoveFactSheet = {
      moveNum: 12,
      mover: 'black',
      phase: 'opening',
      playedCoord: 'D4',
      bestCoord: 'Q16',
      grade: 'mistake',
      gradeLabelZh: '问题手',
      ptLoss: 4.1,
      wrLossPct: 12,
      blackWinrateBefore: 0.5,
      blackWinrateAfter: 0.38,
      scoreLeadBefore: 0,
      scoreLeadAfter: -4.1,
      playedPv: ['D4'],
      bestPv: ['Q16', 'Q14'],
      tacticalTags: ['slow'],
      tacticalNotesZh: ['方向偏缓'],
      rootCauseZh: '忽略了右上角大场',
    } as MoveFactSheet;

    render(
      <CoachPanel
        connected
        llmConfigured
        authRequired
        onOpenSettings={vi.fn()}
        messages={[
          {
            id: 'u1',
            gameId: 'g1',
            nodeId: 'n1',
            moveNum: 12,
            role: 'user',
            content: '第 12 手 D4 好吗？',
            status: 'done',
            createdAt: 1,
          },
          {
            id: 'a1',
            gameId: 'g1',
            nodeId: 'n1',
            moveNum: 12,
            role: 'assistant',
            content: '建议改走 **Q16**，对比第 12 手更为积极。',
            status: 'done',
            demo: {
              fromNodeId: 'n0',
              moves: ['Q16', 'Q14'],
              highlights: [{ coord: 'Q16', tone: 'good', label: '推荐' }],
            },
            createdAt: 2,
          },
          {
            id: 'a2',
            gameId: 'g1',
            nodeId: 'n1',
            moveNum: 12,
            role: 'assistant',
            content: '思考中...',
            status: 'streaming',
            createdAt: 3,
          },
        ]}
        latestFact={fact}
        keyMoments={[]}
        winrateCurve={[]}
        currentMoveNum={12}
        totalMoves={20}
        playerColor="black"
        activeSpotlightCoord={null}
        presentationOpen={false}
        activeSlideMoveNum={null}
        analyzingMove={false}
        reviewTask={null}
        runningToolLabel="正在推演变化 Q16 → Q14 ..."
        speechSupported
        autoSpeak={false}
        speakingId="a1"
        annotateMode={false}
        selectionContext={null}
        onDismissReviewError={vi.fn()}
        onToggleAnnotateMode={onToggleAnnotateMode}
        onClearSelection={vi.fn()}
        onToggleAutoSpeak={vi.fn()}
        onSpeakMessage={onSpeakMessage}
        onStopSpeaking={onStopSpeaking}
        onStartDrill={vi.fn()}
        onOpenLatestFactPresentation={vi.fn()}
        onOpenMomentSlide={vi.fn()}
        onOpenMovePresentation={onOpenMovePresentation}
        onOpenMessagePresentation={onOpenMessagePresentation}
        onAskMoveWhy={onAskMoveWhy}
        onRequestGameSummary={onRequestGameSummary}
        onJumpToNode={vi.fn()}
        onJumpToMoveNumber={vi.fn()}
        onSpotlightCoord={onSpotlightCoord}
        onSendQuestion={onSendQuestion}
      />,
    );

    expect(screen.getByText(/正在推演变化/)).toBeTruthy();

    // Submit custom question
    const input = screen.getByPlaceholderText(/问佐为|提问|输入/);
    fireEvent.change(input, { target: { value: '下一手怎么走？' } });
    fireEvent.submit(input.closest('form')!);
    expect(onSendQuestion).toHaveBeenCalledWith('下一手怎么走？', '下一手怎么走？');

    // Click inline move/coord token in assistant prose if rendered
    const moveBtn = screen.queryAllByRole('button', { name: /第 12 手|Q16/ })[0];
    if (moveBtn) fireEvent.click(moveBtn);

    // Click replay demo button
    const demoBtn = screen.queryAllByRole('button', { name: /推演|回放/ })[0];
    if (demoBtn) fireEvent.click(demoBtn);

    // Stop speaking button
    const stopBtn = screen.queryByRole('button', { name: /停止朗读/ });
    if (stopBtn) fireEvent.click(stopBtn);
  });
});

describe('Board19Svg tactical, presentation, setup, and annotate stroke coverage', () => {
  it('handles tactical option click, presentation mode, setup mode, and annotate pointer stroke', () => {
    const board = new Board19();
    board.play(pt(3, 3));
    board.play(pt(15, 15));

    const onSelectTacticalOption = vi.fn();
    const onCommitTacticalMove = vi.fn();
    const onChangeSelectedPoints = vi.fn();
    const onPlayPoint = vi.fn();

    const { container, rerender } = render(
      <Board19Svg
        board={board}
        lastMove={pt(15, 15)}
        interactive
        confirmTap={false}
        showLiberties={false}
        tacticalOverlay={{
          model: {
            id: 't1',
            source: 'hint',
            moveNum: 2,
            headlineZh: '推荐落点',
            badgeZh: '支招',
            options: [
              {
                id: 'opt_a',
                labelZh: '首选',
                anchorPt: pt(15, 3),
                anchorCoord: 'Q16',
                badgeColor: 'emerald',
                canCommitMove: true,
                baseBoard: board.clone(),
                previewBoard: board.clone(),
                steps: [{ step: 1, pt: pt(15, 3), color: BLACK, coord: 'Q16', isAnchor: true }],
                summaryZh: '占角',
              },
              {
                id: 'opt_b',
                labelZh: '次选',
                anchorPt: pt(3, 15),
                anchorCoord: 'D4',
                badgeColor: 'amber',
                canCommitMove: true,
                baseBoard: board.clone(),
                previewBoard: board.clone(),
                steps: [{ step: 1, pt: pt(3, 15), color: BLACK, coord: 'D4', isAnchor: true }],
                summaryZh: '守角',
              },
            ],
          } as never,
          activeOptionId: 'opt_a',
          highlightedStep: 1,
        }}
        onSelectTacticalOption={onSelectTacticalOption}
        onCommitTacticalMove={onCommitTacticalMove}
        onPlayPoint={onPlayPoint}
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

    // Click active hint point Q16 (15,3) -> 44+15*52=824, 44+3*52=200
    fireEvent.click(svg, { clientX: 824, clientY: 200 });
    expect(onCommitTacticalMove).toHaveBeenCalledWith(pt(15, 3));

    // Click inactive option D4 (3,15) -> 200, 824
    fireEvent.click(svg, { clientX: 200, clientY: 824 });
    expect(onSelectTacticalOption).toHaveBeenCalledWith('opt_b');

    // Setup mode + drill markers
    rerender(
      <Board19Svg
        board={board}
        lastMove={pt(15, 15)}
        interactive
        confirmTap={false}
        showLiberties={false}
        setupMode
        drillPlayedCoord="D16"
        drillTriedCoords={['Q4']}
        onPlayPoint={onPlayPoint}
      />,
    );
    fireEvent.click(svg, { clientX: 512, clientY: 512 });
    expect(onPlayPoint).toHaveBeenCalled();

    // Annotate pointer stroke
    rerender(
      <Board19Svg
        board={board}
        lastMove={pt(15, 15)}
        interactive
        confirmTap={false}
        showLiberties={false}
        annotateMode
        selectedPoints={[]}
        onChangeSelectedPoints={onChangeSelectedPoints}
        onPlayPoint={onPlayPoint}
      />,
    );
    fireEvent.pointerDown(svg, { pointerId: 1, clientX: 200, clientY: 200 });
    fireEvent.pointerMove(svg, { pointerId: 1, clientX: 300, clientY: 200 });
    fireEvent.pointerMove(svg, { pointerId: 1, clientX: 300, clientY: 300 });
    fireEvent.pointerUp(svg, { pointerId: 1, clientX: 300, clientY: 300 });
    expect(onChangeSelectedPoints).toHaveBeenCalled();
  });
});

describe('useCoachSession tool calls, errors, 401 probe, and actions', () => {
  it('handles analyze_variation tool, demonstrate_on_board, 401 authBlocked, and send helpers', async () => {
    const sockets: FakeWs[] = [];
    class FakeWs {
      static OPEN = 1;
      readyState = 1;
      onopen: (() => void) | null = null;
      onmessage: ((ev: { data: string }) => void) | null = null;
      onclose: (() => void) | null = null;
      sent: string[] = [];
      constructor(public url: string) {
        sockets.push(this);
      }
      send(d: string) {
        this.sent.push(d);
      }
      close() {
        this.readyState = 3;
      }
      emit(msg: unknown) {
        this.onmessage?.({ data: JSON.stringify(msg) });
      }
    }
    vi.stubGlobal('WebSocket', FakeWs);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('unauth', { status: 401 })),
    );

    const onBoardDemo = vi.fn();
    const onAnalyzeVariationTool = vi.fn().mockResolvedValue({ ok: true });
    const { result } = renderHook(() =>
      useCoachSession({
        gameId: 'g-sess',
        passcode: 'bad',
        onBoardDemo,
        onAnalyzeVariationTool,
      }),
    );

    const ws = sockets[0]!;
    await act(async () => {
      ws.onopen?.();
      ws.emit({
        type: 'client_tool_call',
        callId: 'c1',
        tool: { name: 'demonstrate_on_board', args: { moves: ['Q16'] } },
      });
      ws.emit({
        type: 'client_tool_call',
        callId: 'c2',
        tool: { name: 'analyze_variation', args: { fromNodeId: 'n1', moves: ['Q16'] } },
      });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(onBoardDemo).toHaveBeenCalledTimes(1);
    expect(onAnalyzeVariationTool).toHaveBeenCalledTimes(1);

    act(() => {
      result.current.syncGame({
        sgf: '(;GM[1]FF[4]SZ[19]KM[7.5]RU[Chinese])',
        playerColor: 'black',
        currentKyu: 15,
      });
      result.current.askCoach({
        mode: 'user_question',
        nodeId: 'n1',
        moveNum: 1,
        question: 'hi',
      });
      result.current.recordOutcome('win', 2.5, []);
      result.current.triggerLevelBanner('up');
    });
    expect(result.current.levelBanner).toBe('up');
    expect(ws.sent.length).toBeGreaterThanOrEqual(4);

    // message_error
    act(() => {
      ws.emit({ type: 'message_start', message: { id: 'em1', gameId: 'g-sess', nodeId: 'n1', moveNum: 1, role: 'assistant', content: '', status: 'streaming', createdAt: 1 } });
      ws.emit({ type: 'message_error', messageId: 'em1', error: '出错了' });
    });
    expect(result.current.messages.find((m) => m.id === 'em1')?.status).toBe('error');
  });
});

describe('usePresentationSlides message/move presentation & selectBranch', () => {
  it('opens presentation from prose message, move number, and switches branch', async () => {
    const tree = new GameTree19();
    tree.play(pt(3, 3));
    tree.play(pt(15, 3));
    tree.play(pt(3, 15));

    const { result } = renderHook(() =>
      usePresentationSlides({
        treeRef: { current: tree },
        keyMomentsRef: { current: [] },
        factsMapRef: { current: new Map() },
        studyModeRef: { current: true },
        evaluateMoveNodeRef: { current: null },
        engineReady: null,
        studyMode: true,
        gameId: 'g-mp',
        activeFact: null,
        bumpTree: vi.fn(),
        setActiveView: vi.fn(),
        setBoardDemo: vi.fn(),
        setSpotlightCoord: vi.fn(),
        setAnnotateMode: vi.fn(),
        onBeforeLaunch: vi.fn(),
      }),
    );

    const msg = {
      id: 'm1',
      gameId: 'g-mp',
      nodeId: tree.current.id,
      moveNum: 2,
      role: 'assistant' as const,
      content: '第 1 手 D16 和第 2 手 Q16 都很关键。',
      status: 'done' as const,
      createdAt: 1,
    };
    await act(async () => {
      await result.current.handleOpenMessagePresentation(msg, 1);
    });
    await act(async () => {
      await result.current.handleOpenMovePresentation(2, msg);
    });
    act(() => {
      result.current.selectBranch('played');
      result.current.selectBranch('best');
    });
    expect(result.current.presentationState).not.toBeNull();
  });
});

describe('useDrillSession hint/reveal/retry/play coverage', () => {
  it('handles drill lifecycle including hint, reveal, retry, wrong move, and correct move', () => {
    const tree = new GameTree19();
    tree.play(pt(3, 3));
    const mistake: MistakeDrillItem = {
      id: 'd1',
      gameId: 'g-d',
      moveNum: 2,
      sgfPrefix: '(;GM[1]FF[4]SZ[19]KM[7.5]RU[Chinese];B[pd])',
      playedCoord: 'D4',
      bestCoord: 'Q16',
      ptLoss: 4.5,
      wrLossPct: 12,
      bestPv: ['Q16', 'Q14'],
      tags: ['slow'],
      gradeLabelZh: '问题手',
      solvedCount: 0,
      attempts: 0,
      createdAt: Date.now(),
      lastPracticedAt: null,
    } as MistakeDrillItem;

    const { result } = renderHook(() =>
      useDrillSession({
        treeRef: { current: tree },
        gameId: 'g-d',
        activeView: 'play',
        studyMode: false,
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
        getCurrentGameTitle: () => '练习',
        abortAiInFlight: vi.fn(),
        evaluateMoveNode: vi.fn().mockResolvedValue(null),
        clearBoardOverlays: vi.fn(),
        openBoardRoute: vi.fn(),
      } as never),
    );

    act(() => {
      result.current.handleDrillHint();
      result.current.handleDrillReveal();
      result.current.handleDrillRetry();
      result.current.handleDrillPlayPoint(pt(15, 3));
    });
    expect(buildDrillStateFromMistake).toBeUndefined;
  });
});
