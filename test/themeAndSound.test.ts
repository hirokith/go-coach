import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BLACK, WHITE } from '../src/core/board19';
import {
  isSoundEnabled,
  playDrillFeedback,
  playIllegalTap,
  playPassTone,
  playSettlementChime,
  playStoneClack,
  playUiTick,
  resetSoundRuntimeForTest,
  setSoundEnabled,
} from '../src/core/gameSound';
import {
  applyThemeToDocument,
  loadBoardPerspective,
  loadThemeMode,
  saveBoardPerspective,
  saveThemeMode,
} from '../src/core/theme';

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
  };
}

function createFakeAudioContextClass() {
  const createdNodes = {
    oscillators: 0,
    buffers: 0,
    filters: 0,
    gains: 0,
    filterFreqs: [] as number[],
  };

  class FakeAudioParam {
    value = 0;
    setValueAtTime = vi.fn();
    linearRampToValueAtTime = vi.fn();
    exponentialRampToValueAtTime = vi.fn();
  }

  class FakeOscillator {
    type: OscillatorType = 'sine';
    frequency = new FakeAudioParam();
    connect = vi.fn();
    start = vi.fn();
    stop = vi.fn();
    constructor() {
      createdNodes.oscillators += 1;
    }
  }

  class FakeGain {
    gain = new FakeAudioParam();
    connect = vi.fn();
    constructor() {
      createdNodes.gains += 1;
    }
  }

  class FakeFilter {
    type: BiquadFilterType = 'bandpass';
    frequency = {
      value: 0,
      setValueAtTime: vi.fn((val: number) => {
        createdNodes.filterFreqs.push(val);
      }),
      linearRampToValueAtTime: vi.fn(),
      exponentialRampToValueAtTime: vi.fn(),
    };
    Q = new FakeAudioParam();
    connect = vi.fn();
    constructor() {
      createdNodes.filters += 1;
    }
  }

  class FakeBufferSource {
    buffer: AudioBuffer | null = null;
    connect = vi.fn();
    start = vi.fn();
    constructor() {
      createdNodes.buffers += 1;
    }
  }

  class FakeAudioContext {
    state: AudioContextState = 'running';
    currentTime = 1.25;
    sampleRate = 48000;
    destination = {};
    resume = vi.fn(async () => {
      this.state = 'running';
    });
    suspend = vi.fn(async () => {
      this.state = 'suspended';
    });
    close = vi.fn(async () => {
      this.state = 'closed';
    });
    createOscillator = () => new FakeOscillator();
    createGain = () => new FakeGain();
    createBiquadFilter = () => new FakeFilter();
    createBuffer = (_channels: number, length: number) => ({
      getChannelData: () => new Float32Array(length),
    });
    createBufferSource = () => new FakeBufferSource();
  }

  return { FakeAudioContext, createdNodes };
}

function createEventHost() {
  const listeners = new Map<string, Set<() => void>>();
  return {
    addEventListener(type: string, fn: () => void) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener(type: string, fn: () => void) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type: string) {
      for (const fn of listeners.get(type) ?? []) {
        fn();
      }
    },
  };
}

describe('双主题与棋盘视角持久化 (theme.ts)', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('默认采用 night 夜弈暖灯，并正确读写 day / night', () => {
    expect(loadThemeMode()).toBe('night');
    saveThemeMode('day');
    expect(loadThemeMode()).toBe('day');
    saveThemeMode('night');
    expect(loadThemeMode()).toBe('night');
  });

  it('默认采用 pedestal 正俯视，并正确读写 tilt / pedestal', () => {
    expect(loadBoardPerspective()).toBe('pedestal');
    saveBoardPerspective('tilt');
    expect(loadBoardPerspective()).toBe('tilt');
    saveBoardPerspective('pedestal');
    expect(loadBoardPerspective()).toBe('pedestal');
  });

  it('applyThemeToDocument 同步 dataset.theme、colorScheme 与 theme-color meta', () => {
    const meta = { content: '' };
    const doc = {
      documentElement: {
        dataset: {} as Record<string, string>,
        style: { colorScheme: '' },
      },
      querySelector: vi.fn((selector: string) =>
        selector === 'meta[name="theme-color"]' ? meta : null,
      ),
    };
    vi.stubGlobal('document', doc);

    applyThemeToDocument('night');
    expect(doc.documentElement.dataset.theme).toBe('night');
    expect(doc.documentElement.style.colorScheme).toBe('dark');
    expect(meta.content).toBe('#07080b');

    applyThemeToDocument('day');
    expect(doc.documentElement.dataset.theme).toBe('day');
    expect(doc.documentElement.style.colorScheme).toBe('light');
    expect(meta.content).toBe('#f3efe8');
  });
});

describe('Web Audio 物理声效合成器 (gameSound.ts)', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage());
    resetSoundRuntimeForTest();
  });

  afterEach(() => {
    vi.useRealTimers();
    resetSoundRuntimeForTest();
    vi.unstubAllGlobals();
  });

  it('支持持久化静音开关状态', () => {
    expect(isSoundEnabled()).toBe(true);
    setSoundEnabled(false);
    resetSoundRuntimeForTest();
    expect(isSoundEnabled()).toBe(false);
    setSoundEnabled(true);
    resetSoundRuntimeForTest();
    expect(isSoundEnabled()).toBe(true);
  });

  it('在无 AudioContext 时全部声效调用安全降级不抛错', () => {
    vi.stubGlobal('window', {});
    expect(() => playStoneClack(BLACK, 0)).not.toThrow();
    expect(() => playStoneClack(WHITE, 3)).not.toThrow();
    expect(() => playPassTone()).not.toThrow();
    expect(() => playIllegalTap()).not.toThrow();
    expect(() => playDrillFeedback(true)).not.toThrow();
    expect(() => playDrillFeedback(false)).not.toThrow();
    expect(() => playSettlementChime('win')).not.toThrow();
    expect(() => playSettlementChime('loss')).not.toThrow();
    expect(() => playSettlementChime('neutral')).not.toThrow();
    expect(() => playUiTick('tap')).not.toThrow();
    expect(() => playUiTick('switch')).not.toThrow();
    expect(() => playUiTick('open')).not.toThrow();
  });

  it('在可用 AudioContext 下创建对应合成节点且静音时零调度', () => {
    const { FakeAudioContext, createdNodes } = createFakeAudioContextClass();
    vi.stubGlobal('window', { AudioContext: FakeAudioContext });

    setSoundEnabled(false);
    playStoneClack(BLACK, 2);
    expect(createdNodes.oscillators).toBe(0);
    expect(createdNodes.buffers).toBe(0);

    setSoundEnabled(true);
    playStoneClack(BLACK, 2);
    expect(createdNodes.oscillators).toBeGreaterThanOrEqual(4); // 盘腔 2 + 提子碰击 2
    expect(createdNodes.buffers).toBeGreaterThanOrEqual(3); // 叩盘 1 + 提子 2
    expect(createdNodes.filters).toBeGreaterThanOrEqual(3);

    const oscBefore = createdNodes.oscillators;
    playPassTone();
    playIllegalTap();
    playDrillFeedback(true);
    playDrillFeedback(false);
    playSettlementChime('win');
    playSettlementChime('loss');
    playSettlementChime('neutral');
    expect(createdNodes.oscillators).toBeGreaterThan(oscBefore + 10);

    // 验证 UI 按键触觉声效（tap / switch / open）各自调度 1 组噪音瞬态 + 1 个谐波振荡器
    for (const kind of ['tap', 'switch', 'open'] as const) {
      const before = { ...createdNodes };
      playUiTick(kind);
      expect(createdNodes.buffers).toBe(before.buffers + 1);
      expect(createdNodes.filters).toBe(before.filters + 1);
      expect(createdNodes.oscillators).toBe(before.oscillators + 1);
    }
  });

  it('AudioContext 处于 suspended 且无用户激活手势时跳过调度避免堆积爆音，有激活手势时允许唤醒', () => {
    const { FakeAudioContext, createdNodes } = createFakeAudioContextClass();
    const instances: Array<InstanceType<typeof FakeAudioContext>> = [];
    class SuspendedAudioContext extends FakeAudioContext {
      constructor() {
        super();
        this.state = 'suspended';
        instances.push(this);
      }
    }
    vi.stubGlobal('window', { AudioContext: SuspendedAudioContext });

    // 后台无用户手势（例如页面初载 AI 自动落子）：不调度节点也不调用 resume
    vi.stubGlobal('navigator', { userActivation: { isActive: false, hasBeenActive: false } });
    setSoundEnabled(true);
    playStoneClack(BLACK, 0);
    expect(createdNodes.oscillators).toBe(0);
    expect(createdNodes.buffers).toBe(0);
    expect(instances[0]?.resume).not.toHaveBeenCalled();

    // 用户主动交互手势触发时：唤醒上下文并正常调度首声
    vi.stubGlobal('navigator', { userActivation: { isActive: true, hasBeenActive: true } });
    playUiTick('tap');
    expect(instances[0]?.resume).toHaveBeenCalledTimes(1);
    expect(createdNodes.oscillators).toBe(1);
    expect(createdNodes.buffers).toBe(1);
  });

  it('落子声效包含 >= 2800Hz 高频脆响瞬态，且白子比黑子更清亮', () => {
    const { FakeAudioContext, createdNodes } = createFakeAudioContextClass();
    vi.stubGlobal('window', { AudioContext: FakeAudioContext });
    setSoundEnabled(true);

    playStoneClack(BLACK, 0);
    const blackFreqs = [...createdNodes.filterFreqs];
    const blackMax = Math.max(...blackFreqs);
    expect(blackMax).toBeGreaterThanOrEqual(2800);

    createdNodes.filterFreqs.length = 0;
    playStoneClack(WHITE, 0);
    const whiteFreqs = [...createdNodes.filterFreqs];
    const whiteMax = Math.max(...whiteFreqs);
    expect(whiteMax).toBeGreaterThan(blackMax);
  });

  it('关闭音效时释放已创建 AudioContext（无 close 时降级 suspend），重开后按需新建', () => {
    const { FakeAudioContext, createdNodes } = createFakeAudioContextClass();
    const instances: Array<InstanceType<typeof FakeAudioContext>> = [];
    class TrackedAudioContext extends FakeAudioContext {
      constructor() {
        super();
        instances.push(this);
      }
    }
    vi.stubGlobal('window', { AudioContext: TrackedAudioContext });

    setSoundEnabled(true);
    playUiTick('tap');
    expect(instances).toHaveLength(1);
    expect(instances[0]!.close).not.toHaveBeenCalled();

    setSoundEnabled(false);
    expect(instances[0]!.close).toHaveBeenCalledTimes(1);
    expect(instances[0]!.state).toBe('closed');

    const oscAfterMute = createdNodes.oscillators;
    playStoneClack(BLACK, 1);
    expect(instances).toHaveLength(1);
    expect(createdNodes.oscillators).toBe(oscAfterMute);

    // 重新开启不提前创建上下文，下次播放才重建
    setSoundEnabled(true);
    expect(instances).toHaveLength(1);
    playUiTick('switch');
    expect(instances).toHaveLength(2);
    expect(createdNodes.oscillators).toBe(oscAfterMute + 1);

    // 模拟不支持 close 的环境：静音时回退调用 suspend
    resetSoundRuntimeForTest();
    const suspendOnly = vi.fn(async () => {});
    class NoCloseAudioContext extends FakeAudioContext {
      constructor() {
        super();
        // @ts-expect-error test fallback when close is unavailable
        this.close = undefined;
        this.suspend = suspendOnly;
      }
    }
    vi.stubGlobal('window', { AudioContext: NoCloseAudioContext });
    setSoundEnabled(true);
    playUiTick('tap');
    expect(suspendOnly).not.toHaveBeenCalled();
    setSoundEnabled(false);
    expect(suspendOnly).toHaveBeenCalledTimes(1);
  });

  it('音频播完后退后台仅 suspend 一次且不提前 resume，回前台后仅用户激活手势可唤醒', () => {
    vi.useFakeTimers();
    const { FakeAudioContext, createdNodes } = createFakeAudioContextClass();
    const instances: Array<InstanceType<typeof FakeAudioContext>> = [];
    class TrackedAudioContext extends FakeAudioContext {
      constructor() {
        super();
        instances.push(this);
      }
    }
    const winHost = createEventHost();
    const docHost = {
      ...createEventHost(),
      hidden: false,
      visibilityState: 'visible' as DocumentVisibilityState,
    };
    vi.stubGlobal('window', { AudioContext: TrackedAudioContext, ...winHost });
    vi.stubGlobal('document', docHost);
    vi.stubGlobal('navigator', { userActivation: { isActive: true, hasBeenActive: true } });

    setSoundEnabled(true);
    playUiTick('tap');
    expect(instances).toHaveLength(1);
    const ctx = instances[0]!;

    // 推进到已调度音频结束之后
    vi.advanceTimersByTime(200);
    ctx.currentTime += 0.2;

    docHost.hidden = true;
    docHost.visibilityState = 'hidden';
    docHost.dispatch('visibilitychange');
    winHost.dispatch('pagehide');
    expect(ctx.suspend).toHaveBeenCalledTimes(1);
    expect(ctx.close).not.toHaveBeenCalled();

    // 后台期间所有音效均跳过，不创建新节点也不唤醒
    const nodesBeforeHiddenPlay = createdNodes.oscillators;
    playStoneClack(BLACK, 2);
    expect(createdNodes.oscillators).toBe(nodesBeforeHiddenPlay);
    expect(ctx.resume).not.toHaveBeenCalled();

    // 回到前台不主动 resume
    docHost.hidden = false;
    docHost.visibilityState = 'visible';
    docHost.dispatch('visibilitychange');
    winHost.dispatch('pageshow');
    expect(ctx.resume).not.toHaveBeenCalled();

    // 无用户激活手势时仍跳过，避免后台 AI 自动落子提前唤醒堆积节点
    vi.stubGlobal('navigator', { userActivation: { isActive: false, hasBeenActive: true } });
    playStoneClack(WHITE, 0);
    expect(ctx.resume).not.toHaveBeenCalled();
    expect(createdNodes.oscillators).toBe(nodesBeforeHiddenPlay);

    // 用户手势触发时唤醒并正常播放首声
    vi.stubGlobal('navigator', { userActivation: { isActive: true, hasBeenActive: true } });
    playUiTick('open');
    expect(ctx.resume).toHaveBeenCalledTimes(1);
    expect(createdNodes.oscillators).toBe(nodesBeforeHiddenPlay + 1);
  });

  it('有在途音效时退后台立即 close 丢弃剩余调度，避免回前台补播', () => {
    vi.useFakeTimers();
    const { FakeAudioContext, createdNodes } = createFakeAudioContextClass();
    const instances: Array<InstanceType<typeof FakeAudioContext>> = [];
    class TrackedAudioContext extends FakeAudioContext {
      constructor() {
        super();
        instances.push(this);
      }
    }
    const winHost = createEventHost();
    const docHost = {
      ...createEventHost(),
      hidden: false,
      visibilityState: 'visible' as DocumentVisibilityState,
    };
    vi.stubGlobal('window', { AudioContext: TrackedAudioContext, ...winHost });
    vi.stubGlobal('document', docHost);

    setSoundEnabled(true);
    playSettlementChime('win');
    expect(instances).toHaveLength(1);
    const firstCtx = instances[0]!;

    // 琶音仍在播放窗口内时退后台，必须 close 释放而不是仅 suspend
    vi.advanceTimersByTime(100);
    docHost.hidden = true;
    docHost.visibilityState = 'hidden';
    docHost.dispatch('visibilitychange');
    expect(firstCtx.close).toHaveBeenCalledTimes(1);
    expect(firstCtx.state).toBe('closed');

    // 回前台后不主动重建也不补播
    docHost.hidden = false;
    docHost.visibilityState = 'visible';
    docHost.dispatch('visibilitychange');
    winHost.dispatch('pageshow');
    expect(instances).toHaveLength(1);

    // 后续新交互正常创建新上下文播放
    const oscBefore = createdNodes.oscillators;
    playUiTick('tap');
    expect(instances).toHaveLength(2);
    expect(createdNodes.oscillators).toBe(oscBefore + 1);
  });
});
