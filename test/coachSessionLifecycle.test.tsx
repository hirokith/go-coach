// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerToClientMessage } from '../shared/protocol';
import { useCoachSession } from '../src/hooks/useCoachSession';

class FakeWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: FakeWebSocket[] = [];

  readyState = FakeWebSocket.CONNECTING;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  send = vi.fn((data: string) => {
    this.sent.push(data);
  });
  close = vi.fn(() => {
    this.readyState = FakeWebSocket.CLOSED;
  });
  sent: string[] = [];

  constructor(public url: string) {
    FakeWebSocket.instances.push(this);
  }

  emitOpen() {
    this.readyState = FakeWebSocket.OPEN;
    this.onopen?.();
  }

  emitMessage(msg: ServerToClientMessage) {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }

  emitClose() {
    this.readyState = FakeWebSocket.CLOSED;
    this.onclose?.();
  }
}

function setDocHidden(hidden: boolean) {
  Object.defineProperty(document, 'hidden', { configurable: true, value: hidden });
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: hidden ? 'hidden' : 'visible',
  });
}

async function flushMicrotasks(ticks = 4) {
  for (let i = 0; i < ticks; i++) {
    await Promise.resolve();
  }
}

describe('useCoachSession lifecycle & reconnect control', () => {
  beforeEach(() => {
    localStorage.clear();
    FakeWebSocket.instances = [];
    setDocHidden(false);
    vi.stubGlobal('WebSocket', FakeWebSocket);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('ok', { status: 200 })),
    );
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    setDocHidden(false);
  });

  it('断线且隐藏时不探测 /state 也不循环重连，回前台 visibilitychange + pageshow 仅恢复一次', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.mocked(fetch);

    const { unmount } = renderHook(() =>
      useCoachSession({
        gameId: 'g-hidden-close',
        passcode: '',
      }),
    );

    expect(FakeWebSocket.instances).toHaveLength(1);
    const ws1 = FakeWebSocket.instances[0]!;

    // 先隐藏再断开（含握手前断开场景）
    act(() => {
      setDocHidden(true);
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('pagehide'));
      ws1.emitClose();
    });

    await act(async () => {
      vi.advanceTimersByTime(60_000);
      await flushMicrotasks();
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(FakeWebSocket.instances).toHaveLength(1);

    // 回到前台连续触发 visibilitychange + pageshow，新 socket 仍在 CONNECTING 时不得重复建连
    act(() => {
      setDocHidden(false);
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('pageshow'));
    });

    expect(FakeWebSocket.instances).toHaveLength(2);
    expect(FakeWebSocket.instances[1]!.readyState).toBe(FakeWebSocket.CONNECTING);

    unmount();
  });

  it('重连退避计时器已挂载时进入后台立即取消，回前台仅恢复一次', async () => {
    vi.useFakeTimers();

    const { result, unmount } = renderHook(() =>
      useCoachSession({
        gameId: 'g-timer-cancel',
        passcode: '',
      }),
    );

    const ws1 = FakeWebSocket.instances[0]!;
    act(() => {
      ws1.emitOpen();
    });
    expect(result.current.connected).toBe(true);

    // 前台断线挂载 800ms 退避定时器
    act(() => {
      ws1.emitClose();
    });
    expect(result.current.connected).toBe(false);

    // 退避到期前进入后台（hidden + pagehide）
    act(() => {
      vi.advanceTimersByTime(300);
      setDocHidden(true);
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('pagehide'));
    });

    await act(async () => {
      vi.advanceTimersByTime(60_000);
      await flushMicrotasks();
    });
    expect(FakeWebSocket.instances).toHaveLength(1);

    // 回前台立即且仅重连一次
    act(() => {
      setDocHidden(false);
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('pageshow'));
    });
    expect(FakeWebSocket.instances).toHaveLength(2);

    unmount();
  });

  it('/state 探测在途时进入后台不触发循环重连；前台收到 401 后切前后台不再恢复', async () => {
    vi.useFakeTimers();
    const resolvers: Array<(res: Response) => void> = [];
    const rejecters: Array<(err: unknown) => void> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>((resolve, reject) => {
            resolvers.push(resolve);
            rejecters.push(reject);
          }),
      ),
    );

    const { result, unmount } = renderHook(() =>
      useCoachSession({
        gameId: 'g-probe-race',
        passcode: 'bad',
      }),
    );

    // 1. 探测返回 500 时页面已隐藏 -> 不调度重试
    const ws1 = FakeWebSocket.instances[0]!;
    act(() => {
      ws1.emitClose();
    });
    expect(resolvers).toHaveLength(1);

    act(() => {
      setDocHidden(true);
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await act(async () => {
      resolvers[0]!(new Response('server error', { status: 500 }));
      await flushMicrotasks();
      vi.advanceTimersByTime(60_000);
    });
    expect(FakeWebSocket.instances).toHaveLength(1);

    // 回前台恢复一次 -> ws2
    act(() => {
      setDocHidden(false);
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(FakeWebSocket.instances).toHaveLength(2);

    // 2. 探测网络失败时页面已隐藏 -> 不调度重试
    const ws2 = FakeWebSocket.instances[1]!;
    act(() => {
      ws2.emitClose();
    });
    expect(rejecters).toHaveLength(2);

    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    await act(async () => {
      rejecters[1]!(new Error('offline'));
      await flushMicrotasks();
      vi.advanceTimersByTime(60_000);
    });
    expect(FakeWebSocket.instances).toHaveLength(2);

    // 回前台（pageshow）恢复一次 -> ws3
    act(() => {
      window.dispatchEvent(new Event('pageshow'));
    });
    expect(FakeWebSocket.instances).toHaveLength(3);

    // 3. 前台探测返回 401 -> authRequired=true，后续切前后台不再重连
    const ws3 = FakeWebSocket.instances[2]!;
    act(() => {
      ws3.emitClose();
    });
    await act(async () => {
      resolvers[2]!(new Response('unauthorized', { status: 401 }));
      await flushMicrotasks();
    });
    expect(result.current.authRequired).toBe(true);

    act(() => {
      setDocHidden(true);
      document.dispatchEvent(new Event('visibilitychange'));
      setDocHidden(false);
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('pageshow'));
    });
    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    expect(FakeWebSocket.instances).toHaveLength(3);

    unmount();
  });

  it('健康连接与流式进行中消息在 hidden / pagehide 往返期间保持不断开且不新建连接', () => {
    const onAssistantMessageComplete = vi.fn();
    const { result, unmount } = renderHook(() =>
      useCoachSession({
        gameId: 'g-healthy-stream',
        passcode: '',
        onAssistantMessageComplete,
      }),
    );

    const ws1 = FakeWebSocket.instances[0]!;
    act(() => {
      ws1.emitOpen();
      ws1.emitMessage({
        type: 'message_start',
        message: {
          id: 'stream-1',
          gameId: 'g-healthy-stream',
          nodeId: 'n1',
          moveNum: 1,
          role: 'assistant',
          content: '',
          status: 'streaming',
          createdAt: 100,
        },
      });
      ws1.emitMessage({
        type: 'message_delta',
        messageId: 'stream-1',
        delta: '第一段 ',
      });
    });

    // 隐藏再回来
    act(() => {
      setDocHidden(true);
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(ws1.close).not.toHaveBeenCalled();
    expect(result.current.connected).toBe(true);

    act(() => {
      ws1.emitMessage({
        type: 'message_delta',
        messageId: 'stream-1',
        delta: '第二段',
      });
      setDocHidden(false);
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('pageshow'));
      ws1.emitMessage({
        type: 'message_done',
        messageId: 'stream-1',
        content: '第一段 第二段',
      });
    });

    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(ws1.close).not.toHaveBeenCalled();
    expect(result.current.connected).toBe(true);
    expect(result.current.messages[0]?.content).toBe('第一段 第二段');
    expect(result.current.messages[0]?.status).toBe('done');
    expect(onAssistantMessageComplete).toHaveBeenCalledTimes(1);

    unmount();
  });

  it('登录态（authSessionKey）或口令（passcode）变化会关闭旧连接并在 401 拦截后重建连接', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('unauthorized', { status: 401 })),
    );

    const { result, rerender, unmount } = renderHook(
      ({ passcode, authSessionKey }) =>
        useCoachSession({
          gameId: 'g-auth-switch',
          passcode,
          authSessionKey,
        }),
      {
        initialProps: { passcode: '', authSessionKey: 'guest' },
      },
    );

    const ws1 = FakeWebSocket.instances[0]!;
    act(() => {
      ws1.emitClose();
    });
    await act(async () => {
      await flushMicrotasks();
    });
    expect(result.current.authRequired).toBe(true);

    // 登录切换 authSessionKey
    rerender({ passcode: '', authSessionKey: 'user:42' });
    expect(FakeWebSocket.instances).toHaveLength(2);
    expect(result.current.authRequired).toBe(false);
    const ws2 = FakeWebSocket.instances[1]!;
    act(() => {
      ws2.emitOpen();
    });
    expect(result.current.connected).toBe(true);

    // 修改 passcode
    rerender({ passcode: 'new-pass', authSessionKey: 'user:42' });
    expect(ws2.close).toHaveBeenCalledTimes(1);
    expect(FakeWebSocket.instances).toHaveLength(3);
    expect(FakeWebSocket.instances[2]!.url).toContain('passcode=new-pass');

    unmount();
  });

  it('切换对局取消旧局定时器并隔离旧局回调、401 探测与异步工具回执', async () => {
    vi.useFakeTimers();
    let resolveOldTool!: (value: unknown) => void;
    let resolveOldProbe!: (res: Response) => void;
    const onSocketReadyForGame = vi.fn();
    const onBoardDemo = vi.fn();

    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((resolve) => { resolveOldProbe = resolve; })),
    );

    const { result, rerender, unmount } = renderHook(
      ({ gameId }) =>
        useCoachSession({
          gameId,
          passcode: '',
          onSocketReadyForGame,
          onBoardDemo,
          onAnalyzeVariationTool: () =>
            new Promise((resolve) => {
              resolveOldTool = resolve;
            }),
        }),
      {
        initialProps: { gameId: 'game-A' },
      },
    );

    const wsA = FakeWebSocket.instances[0]!;
    act(() => {
      wsA.emitOpen();
      wsA.emitMessage({
        type: 'client_tool_call',
        callId: 'old-call-1',
        messageId: 'old-msg-1',
        tool: { name: 'analyze_variation', args: { fromNodeId: 'nA', moves: ['Q16'] } },
      });
    });

    // 切局前再触发一个未打开的新建重连或直接触发切局（先让 game-A 发起探测并挂载清理）
    rerender({ gameId: 'game-B' });
    expect(wsA.close).toHaveBeenCalledTimes(1);
    expect(FakeWebSocket.instances).toHaveLength(2);
    const wsB = FakeWebSocket.instances[1]!;
    act(() => {
      wsB.emitOpen();
    });
    expect(result.current.connected).toBe(true);
    expect(onSocketReadyForGame).toHaveBeenLastCalledWith('game-B');

    // 旧局延迟的 open / message / close 不得污染新局
    act(() => {
      wsA.emitOpen();
      wsA.emitMessage({
        type: 'message_start',
        message: {
          id: 'stale-msg',
          gameId: 'game-A',
          nodeId: 'nA',
          moveNum: 1,
          role: 'assistant',
          content: '旧局消息',
          status: 'done',
          createdAt: 1,
        },
      });
      wsA.emitMessage({
        type: 'client_tool_call',
        callId: 'stale-demo',
        messageId: 'stale-msg-demo',
        tool: { name: 'demonstrate_on_board', args: { moves: ['D4'] } },
      });
      wsA.emitClose();
    });
    expect(result.current.connected).toBe(true);
    expect(result.current.messages).toHaveLength(0);
    expect(onBoardDemo).not.toHaveBeenCalled();

    // 旧局在途 analyze_variation 返回后不得把 tool_result 发进 wsB
    await act(async () => {
      resolveOldTool({ ok: true, stale: true });
      await flushMicrotasks();
    });
    expect(wsB.send).not.toHaveBeenCalled();

    // 切局时旧局挂载的退避定时器 / 401 探测也不得污染新局
    rerender({ gameId: 'game-C' });
    const wsC = FakeWebSocket.instances[2]!;
    act(() => {
      wsC.emitOpen();
    });
    const wsC2OnClose = () => {
      rerender({ gameId: 'game-D' });
    };
    act(() => {
      wsC.emitClose();
    });
    expect(result.current.connected).toBe(false);
    // wsC 已经 open 过，改为测试未 open 断线触发旧局 401 探测
    act(() => {
      vi.advanceTimersByTime(800);
    });
    const wsCProbe = FakeWebSocket.instances[3]!;
    act(() => {
      wsCProbe.emitClose();
    });
    expect(resolveOldProbe).toBeTypeOf('function');

    act(wsC2OnClose);
    const wsD = FakeWebSocket.instances[4]!;
    act(() => {
      wsD.emitOpen();
    });
    await act(async () => {
      resolveOldProbe(new Response('unauthorized', { status: 401 }));
      await flushMicrotasks();
      vi.advanceTimersByTime(10_000);
    });
    expect(result.current.authRequired).toBe(false);
    expect(result.current.connected).toBe(true);
    expect(FakeWebSocket.instances).toHaveLength(5);

    unmount();
  });

  it('主动断开（unmount）关闭活动连接、清理监听与定时器，后续 close 与页面生命周期事件不再重连', async () => {
    vi.useFakeTimers();

    // 1. 活动连接卸载时主动 close 且忽略后续事件
    const openSession = renderHook(() =>
      useCoachSession({
        gameId: 'g-unmount-open',
        passcode: '',
      }),
    );

    const wsOpen = FakeWebSocket.instances[0]!;
    act(() => {
      wsOpen.emitOpen();
    });

    openSession.unmount();
    expect(wsOpen.close).toHaveBeenCalledTimes(1);

    await act(async () => {
      wsOpen.emitClose();
      setDocHidden(true);
      document.dispatchEvent(new Event('visibilitychange'));
      setDocHidden(false);
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('pageshow'));
      vi.advanceTimersByTime(60_000);
      await flushMicrotasks();
    });
    expect(FakeWebSocket.instances).toHaveLength(1);

    // 2. 重连定时器挂载期间卸载时取消定时器，不再触发建连
    const retrySession = renderHook(() =>
      useCoachSession({
        gameId: 'g-unmount-retry',
        passcode: '',
      }),
    );

    const wsRetry = FakeWebSocket.instances[1]!;
    act(() => {
      wsRetry.emitOpen();
      wsRetry.emitClose(); // 挂载重连定时器（wsRef 已清空）
    });

    retrySession.unmount();
    expect(wsRetry.close).not.toHaveBeenCalled();

    await act(async () => {
      setDocHidden(true);
      document.dispatchEvent(new Event('visibilitychange'));
      setDocHidden(false);
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('pageshow'));
      vi.advanceTimersByTime(60_000);
      await flushMicrotasks();
    });

    expect(FakeWebSocket.instances).toHaveLength(2);
  });

  it('同局断线重连清理旧 analyze_variation 的 runningToolLabel，且不影响健康连接或新工具状态', async () => {
    vi.useFakeTimers();
    const resolvers: Array<(value: unknown) => void> = [];

    const { result, unmount } = renderHook(() =>
      useCoachSession({
        gameId: 'g-tool-reconnect',
        passcode: '',
        onAnalyzeVariationTool: () =>
          new Promise((resolve) => {
            resolvers.push(resolve);
          }),
      }),
    );

    const ws1 = FakeWebSocket.instances[0]!;
    act(() => {
      ws1.emitOpen();
      ws1.emitMessage({
        type: 'client_tool_call',
        callId: 'old-tool-1',
        messageId: 'msg-1',
        tool: { name: 'analyze_variation', args: { fromNodeId: 'n1', moves: ['Q16', 'D4'] } },
      });
    });
    expect(result.current.runningToolLabel).toContain('Q16');

    // 健康连接退后台再回前台期间，runningToolLabel 必须保留
    act(() => {
      setDocHidden(true);
      document.dispatchEvent(new Event('visibilitychange'));
      setDocHidden(false);
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('pageshow'));
    });
    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(result.current.runningToolLabel).toContain('Q16');

    // 断线后清理旧 label；后台不重连
    act(() => {
      setDocHidden(true);
      document.dispatchEvent(new Event('visibilitychange'));
      ws1.emitClose();
    });
    expect(result.current.runningToolLabel).toBeNull();

    // 回到前台同局重连，收到已完成的 session_state 后保持 idle
    act(() => {
      setDocHidden(false);
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(FakeWebSocket.instances).toHaveLength(2);
    const ws2 = FakeWebSocket.instances[1]!;
    act(() => {
      ws2.emitOpen();
      ws2.emitMessage({
        type: 'session_state',
        gameId: 'g-tool-reconnect',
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
        messages: [
          {
            id: 'msg-1',
            gameId: 'g-tool-reconnect',
            nodeId: 'n1',
            moveNum: 1,
            role: 'assistant',
            content: '已完成讲解',
            status: 'done',
            createdAt: 1,
          },
        ],
        llmConfigured: true,
      });
    });
    expect(result.current.runningToolLabel).toBeNull();

    // 新连接启动新的 analyze_variation；旧工具晚到返回不得发回 ws2 也不得清掉新 label
    act(() => {
      ws2.emitMessage({
        type: 'client_tool_call',
        callId: 'new-tool-2',
        messageId: 'msg-2',
        tool: { name: 'analyze_variation', args: { fromNodeId: 'n2', moves: ['R14'] } },
      });
    });
    expect(result.current.runningToolLabel).toContain('R14');

    await act(async () => {
      resolvers[0]!({ ok: true, from: 'stale' });
      await flushMicrotasks();
    });
    expect(ws2.send).not.toHaveBeenCalled();
    expect(result.current.runningToolLabel).toContain('R14');

    // 新工具返回后正常回传 ws2 并清除 label
    await act(async () => {
      resolvers[1]!({ ok: true, from: 'fresh' });
      await flushMicrotasks();
    });
    expect(ws2.send).toHaveBeenCalledTimes(1);
    expect(ws2.sent[0]).toContain('new-tool-2');
    expect(result.current.runningToolLabel).toBeNull();

    unmount();
  });

  it('同局同账号重连仍为 waiting_client_tool 时：重连后完成与断线期间完成（含报错）均可正确交付', async () => {
    vi.useFakeTimers();
    const resolvers: Array<(value: unknown) => void> = [];
    const rejecters: Array<(err: unknown) => void> = [];

    const makeWaitingState = (gameId: string, messageId: string): ServerToClientMessage => ({
      type: 'session_state',
      gameId,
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
      messages: [
        {
          id: messageId,
          gameId,
          nodeId: 'n1',
          moveNum: 1,
          role: 'assistant',
          content: '思考变化中',
          status: 'waiting_client_tool',
          createdAt: 1,
        },
      ],
      llmConfigured: true,
    });

    const { result, unmount } = renderHook(() =>
      useCoachSession({
        gameId: 'g-tool-resume',
        passcode: '',
        authSessionKey: 'user:1',
        onAnalyzeVariationTool: () =>
          new Promise((resolve, reject) => {
            resolvers.push(resolve);
            rejecters.push(reject);
          }),
      }),
    );

    // 场景 1：断线 -> 重连收到 waiting_client_tool -> 恢复 label -> 工具完成后交付
    const ws1 = FakeWebSocket.instances[0]!;
    act(() => {
      ws1.emitOpen();
      ws1.emitMessage({
        type: 'client_tool_call',
        callId: 'c-after',
        messageId: 'm-after',
        tool: { name: 'analyze_variation', args: { fromNodeId: 'n1', moves: ['Q16'] } },
      });
    });
    expect(result.current.runningToolLabel).toContain('Q16');

    act(() => {
      setDocHidden(true);
      document.dispatchEvent(new Event('visibilitychange'));
      ws1.emitClose();
    });
    expect(result.current.runningToolLabel).toBeNull();

    act(() => {
      setDocHidden(false);
      document.dispatchEvent(new Event('visibilitychange'));
    });
    const ws2 = FakeWebSocket.instances[1]!;
    act(() => {
      ws2.emitOpen();
      ws2.emitMessage(makeWaitingState('g-tool-resume', 'm-after'));
    });
    expect(result.current.runningToolLabel).toContain('Q16');
    expect(ws2.send).not.toHaveBeenCalled();

    await act(async () => {
      resolvers[0]!({ ok: true, scoreLead: 2.5 });
      await flushMicrotasks();
    });
    expect(ws2.send).toHaveBeenCalledTimes(1);
    expect(JSON.parse(ws2.sent[0]!)).toEqual({
      type: 'tool_result',
      callId: 'c-after',
      output: { ok: true, scoreLead: 2.5 },
    });
    expect(result.current.runningToolLabel).toBeNull();

    // 场景 2：断线期间工具完成 -> 先缓存不发 -> 新连接 open 尚未收到 session_state 不发 -> session_state 确认 waiting_client_tool 后立即冲刷
    act(() => {
      ws2.emitMessage({
        type: 'client_tool_call',
        callId: 'c-buf',
        messageId: 'm-buf',
        tool: { name: 'analyze_variation', args: { fromNodeId: 'n2', moves: ['D4'] } },
      });
      setDocHidden(true);
      document.dispatchEvent(new Event('visibilitychange'));
      ws2.emitClose();
    });
    expect(result.current.runningToolLabel).toBeNull();

    await act(async () => {
      resolvers[1]!({ ok: true, buffered: true });
      await flushMicrotasks();
    });
    expect(result.current.runningToolLabel).toBeNull();

    act(() => {
      setDocHidden(false);
      document.dispatchEvent(new Event('visibilitychange'));
    });
    const ws3 = FakeWebSocket.instances[2]!;
    act(() => {
      ws3.emitOpen();
    });
    expect(ws3.send).not.toHaveBeenCalled();

    act(() => {
      ws3.emitMessage(makeWaitingState('g-tool-resume', 'm-buf'));
    });
    expect(ws3.send).toHaveBeenCalledTimes(1);
    expect(JSON.parse(ws3.sent[0]!)).toEqual({
      type: 'tool_result',
      callId: 'c-buf',
      output: { ok: true, buffered: true },
    });
    expect(result.current.runningToolLabel).toBeNull();

    // 场景 3：断线期间工具抛错 -> 缓存 { error }，待 session_state 确认后交付
    act(() => {
      ws3.emitMessage({
        type: 'client_tool_call',
        callId: 'c-err',
        messageId: 'm-err',
        tool: { name: 'analyze_variation', args: { fromNodeId: 'n3', moves: ['R4'] } },
      });
      setDocHidden(true);
      document.dispatchEvent(new Event('visibilitychange'));
      ws3.emitClose();
    });
    await act(async () => {
      rejecters[2]!(new Error('engine hiccup'));
      await flushMicrotasks();
    });
    act(() => {
      setDocHidden(false);
      document.dispatchEvent(new Event('visibilitychange'));
    });
    const ws4 = FakeWebSocket.instances[3]!;
    act(() => {
      ws4.emitOpen();
      ws4.emitMessage(makeWaitingState('g-tool-resume', 'm-err'));
    });
    expect(ws4.send).toHaveBeenCalledTimes(1);
    expect(JSON.parse(ws4.sent[0]!)).toEqual({
      type: 'tool_result',
      callId: 'c-err',
      output: { error: 'engine hiccup' },
    });
    expect(result.current.runningToolLabel).toBeNull();

    unmount();
  });

  it('重连确认消息已 done/error 或发生鉴权切换时，缓存或晚到的旧 tool_result 均不得发送', async () => {
    vi.useFakeTimers();
    const resolvers: Array<(value: unknown) => void> = [];

    const makeStateWithStatus = (
      gameId: string,
      messageId: string,
      status: 'done' | 'error' | 'waiting_client_tool',
    ): ServerToClientMessage => ({
      type: 'session_state',
      gameId,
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
      messages: [
        {
          id: messageId,
          gameId,
          nodeId: 'n1',
          moveNum: 1,
          role: 'assistant',
          content: 'status check',
          status,
          createdAt: 1,
        },
      ],
      llmConfigured: true,
    });

    const { result, rerender, unmount } = renderHook(
      ({ gameId, authSessionKey }) =>
        useCoachSession({
          gameId,
          passcode: '',
          authSessionKey,
          onAnalyzeVariationTool: () =>
            new Promise((resolve) => {
              resolvers.push(resolve);
            }),
        }),
      { initialProps: { gameId: 'g-guard', authSessionKey: 'user:1' } },
    );

    // 1. 断线期间已缓存完成结果，但重连后服务端状态为 error -> 丢弃不发
    const ws1 = FakeWebSocket.instances[0]!;
    act(() => {
      ws1.emitOpen();
      ws1.emitMessage({
        type: 'client_tool_call',
        callId: 'c-stale-err',
        messageId: 'm-stale-err',
        tool: { name: 'analyze_variation', args: { fromNodeId: 'n1', moves: ['Q16'] } },
      });
      setDocHidden(true);
      document.dispatchEvent(new Event('visibilitychange'));
      ws1.emitClose();
    });
    await act(async () => {
      resolvers[0]!({ ok: true, stale: true });
      await flushMicrotasks();
    });
    act(() => {
      setDocHidden(false);
      document.dispatchEvent(new Event('visibilitychange'));
    });
    const ws2 = FakeWebSocket.instances[1]!;
    act(() => {
      ws2.emitOpen();
      ws2.emitMessage(makeStateWithStatus('g-guard', 'm-stale-err', 'error'));
    });
    expect(ws2.send).not.toHaveBeenCalled();
    expect(result.current.runningToolLabel).toBeNull();

    // 2. 断线期间缓存完成结果后发生登录态切换（authSessionKey）-> 新会话不发旧回执
    act(() => {
      ws2.emitMessage({
        type: 'client_tool_call',
        callId: 'c-auth-old',
        messageId: 'm-auth-old',
        tool: { name: 'analyze_variation', args: { fromNodeId: 'n2', moves: ['D16'] } },
      });
      ws2.emitClose();
    });
    await act(async () => {
      resolvers[1]!({ ok: true, oldAuth: true });
      await flushMicrotasks();
    });
    rerender({ gameId: 'g-guard', authSessionKey: 'user:2' });
    const ws3 = FakeWebSocket.instances[2]!;
    act(() => {
      ws3.emitOpen();
      ws3.emitMessage(makeStateWithStatus('g-guard', 'm-auth-old', 'waiting_client_tool'));
    });
    expect(ws3.send).not.toHaveBeenCalled();
    expect(result.current.runningToolLabel).toBeNull();

    unmount();
  });
});
