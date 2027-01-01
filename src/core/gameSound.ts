/**
 * 零依赖 Web Audio API 物理围棋声效合成器
 *
 * - 黑子（那智黑石）：清脆厚实（高频石击瞬态 ~3150Hz + 紧实木腔托底）
 * - 白子（蛤碁石）：清亮玉润（高频石击瞬态 ~3950Hz + 轻盈木腔余振）
 * - 提子：随被提子数叠加清脆石子入盒碰撞声（最多 3 声错落）
 * - 停一手 / 禁入点 / 错题反馈 / 终局五声琶音
 */
import { BLACK, type StoneNumColor } from './board19';

const SOUND_STORAGE_KEY = 'go-coach:sound-fx';

interface WindowWithWebkitAudio extends Window {
  AudioContext?: typeof AudioContext;
  webkitAudioContext?: typeof AudioContext;
}

let cachedEnabled: boolean | null = null;
let sharedAudioCtx: AudioContext | null = null;
let pageHidden = false;
let scheduledUntilCtxTime = 0;
let scheduledUntilWallMs = 0;
let suspendRequestedForCtx: AudioContext | null = null;
let lifecycleDoc: Document | null = null;
let lifecycleWin: Window | null = null;

function isDocumentHidden(): boolean {
  return (
    typeof document !== 'undefined' &&
    (document.hidden === true || document.visibilityState === 'hidden')
  );
}

function isPageBackgrounded(): boolean {
  return pageHidden || isDocumentHidden();
}

function resetScheduledWindow(): void {
  scheduledUntilCtxTime = 0;
  scheduledUntilWallMs = 0;
}

function markScheduledAudio(ctx: AudioContext, endCtxTime: number): void {
  const remainingSec = Math.max(0, endCtxTime - ctx.currentTime);
  scheduledUntilCtxTime = Math.max(scheduledUntilCtxTime, endCtxTime);
  scheduledUntilWallMs = Math.max(scheduledUntilWallMs, Date.now() + Math.ceil(remainingSec * 1000));
}

function hasScheduledAudioInFlight(ctx: AudioContext): boolean {
  return Date.now() < scheduledUntilWallMs && ctx.currentTime < scheduledUntilCtxTime;
}

function closeAudioContext(ctx: AudioContext): void {
  if (sharedAudioCtx === ctx) {
    sharedAudioCtx = null;
  }
  if (suspendRequestedForCtx === ctx) {
    suspendRequestedForCtx = null;
  }
  resetScheduledWindow();
  if (ctx.state === 'closed') return;
  try {
    if (typeof ctx.close === 'function') {
      void Promise.resolve(ctx.close()).catch(() => {});
    } else if (typeof ctx.suspend === 'function' && ctx.state === 'running') {
      void Promise.resolve(ctx.suspend()).catch(() => {});
    }
  } catch {
    // 忽略浏览器音频上下文关闭异常
  }
}

function suspendOrReleaseAudioContext(preferClose: boolean): void {
  const ctx = sharedAudioCtx;
  if (!ctx) return;
  if (ctx.state === 'closed') {
    sharedAudioCtx = null;
    if (suspendRequestedForCtx === ctx) {
      suspendRequestedForCtx = null;
    }
    resetScheduledWindow();
    return;
  }
  if (preferClose || hasScheduledAudioInFlight(ctx)) {
    closeAudioContext(ctx);
    return;
  }
  if (ctx.state !== 'running' || suspendRequestedForCtx === ctx) {
    return;
  }
  if (typeof ctx.suspend === 'function') {
    suspendRequestedForCtx = ctx;
    try {
      void Promise.resolve(ctx.suspend()).catch(() => {
        if (suspendRequestedForCtx === ctx) {
          suspendRequestedForCtx = null;
        }
      });
    } catch {
      if (suspendRequestedForCtx === ctx) {
        suspendRequestedForCtx = null;
      }
    }
  } else {
    closeAudioContext(ctx);
  }
}

function handleVisibilityChange(): void {
  if (isDocumentHidden()) {
    pageHidden = true;
    suspendOrReleaseAudioContext(false);
  } else {
    pageHidden = false;
  }
}

function handlePageHide(): void {
  pageHidden = true;
  suspendOrReleaseAudioContext(false);
}

function handlePageShow(): void {
  pageHidden = isDocumentHidden();
}

function detachLifecycleListeners(): void {
  if (lifecycleDoc && typeof lifecycleDoc.removeEventListener === 'function') {
    lifecycleDoc.removeEventListener('visibilitychange', handleVisibilityChange);
  }
  lifecycleDoc = null;
  if (lifecycleWin && typeof lifecycleWin.removeEventListener === 'function') {
    lifecycleWin.removeEventListener('pagehide', handlePageHide);
    lifecycleWin.removeEventListener('pageshow', handlePageShow);
  }
  lifecycleWin = null;
}

function ensureLifecycleListeners(): void {
  const nextDoc = typeof document !== 'undefined' ? document : null;
  if (nextDoc !== lifecycleDoc) {
    if (lifecycleDoc && typeof lifecycleDoc.removeEventListener === 'function') {
      lifecycleDoc.removeEventListener('visibilitychange', handleVisibilityChange);
    }
    lifecycleDoc = nextDoc;
    if (lifecycleDoc && typeof lifecycleDoc.addEventListener === 'function') {
      lifecycleDoc.addEventListener('visibilitychange', handleVisibilityChange);
    }
  }
  const nextWin = typeof window !== 'undefined' ? window : null;
  if (nextWin !== lifecycleWin) {
    if (lifecycleWin && typeof lifecycleWin.removeEventListener === 'function') {
      lifecycleWin.removeEventListener('pagehide', handlePageHide);
      lifecycleWin.removeEventListener('pageshow', handlePageShow);
    }
    lifecycleWin = nextWin;
    if (lifecycleWin && typeof lifecycleWin.addEventListener === 'function') {
      lifecycleWin.addEventListener('pagehide', handlePageHide);
      lifecycleWin.addEventListener('pageshow', handlePageShow);
    }
  }
}

export function loadSoundEnabled(): boolean {
  try {
    const raw = localStorage.getItem(SOUND_STORAGE_KEY);
    if (raw === '0' || raw === 'false') return false;
    return true;
  } catch {
    return true;
  }
}

export function saveSoundEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(SOUND_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}

export function isSoundEnabled(): boolean {
  if (cachedEnabled === null) {
    cachedEnabled = loadSoundEnabled();
  }
  return cachedEnabled;
}

export function setSoundEnabled(enabled: boolean): void {
  cachedEnabled = enabled;
  saveSoundEnabled(enabled);
  if (!enabled) {
    suspendOrReleaseAudioContext(true);
  }
}

/** 测试隔离辅助：重置内部缓存与音频上下文引用 */
export function resetSoundRuntimeForTest(): void {
  detachLifecycleListeners();
  if (sharedAudioCtx) {
    closeAudioContext(sharedAudioCtx);
  }
  cachedEnabled = null;
  sharedAudioCtx = null;
  pageHidden = false;
  suspendRequestedForCtx = null;
  resetScheduledWindow();
}

interface NavigatorWithUserActivation {
  userActivation?: {
    isActive: boolean;
    hasBeenActive: boolean;
  };
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  ensureLifecycleListeners();
  if (isPageBackgrounded()) {
    suspendOrReleaseAudioContext(false);
    return null;
  }
  const win = window as WindowWithWebkitAudio;
  const AudioCtx = win.AudioContext ?? win.webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    sharedAudioCtx = new AudioCtx();
    suspendRequestedForCtx = null;
    resetScheduledWindow();
  }
  const ctx = sharedAudioCtx;
  if (ctx.state !== 'running' || suspendRequestedForCtx === ctx) {
    // 无当前用户激活手势（如页面初载后台 AI 自动落子）时，避免在 suspended 上下文堆积陈旧节点在后续点击集中爆音；
    // 若用户正在交互或环境不支持 userActivation，则允许异步 resume 并正常调度，防止吞掉首声。
    const ua =
      typeof navigator !== 'undefined'
        ? (navigator as Navigator & NavigatorWithUserActivation).userActivation
        : undefined;
    if (ua && !ua.isActive) {
      return null;
    }
    suspendRequestedForCtx = null;
    if (typeof ctx.resume === 'function') {
      void Promise.resolve(ctx.resume()).catch(() => {});
    }
  }
  return ctx;
}

function triggerClickNoise(
  ctx: AudioContext,
  startTime: number,
  durationSec: number,
  centerFreq: number,
  qValue: number,
  peakGain: number,
  decayRatio = 0.17,
): void {
  const sampleCount = Math.max(8, Math.floor(ctx.sampleRate * durationSec));
  const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
  const channel = buffer.getChannelData(0);
  const decay = Math.max(1, sampleCount * decayRatio);
  const fadeTail = Math.max(2, Math.floor(sampleCount * 0.08));
  for (let i = 0; i < sampleCount; i++) {
    const tailScale = i >= sampleCount - fadeTail ? (sampleCount - 1 - i) / fadeTail : 1;
    channel[i] = (Math.random() * 2 - 1) * Math.exp(-i / decay) * Math.max(0, tailScale);
  }
  const source = ctx.createBufferSource();
  source.buffer = buffer;

  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(centerFreq, startTime);
  filter.Q.setValueAtTime(qValue, startTime);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(peakGain, startTime);

  source.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);
  source.start(startTime);
  markScheduledAudio(ctx, startTime + durationSec);
}

function triggerTone(
  ctx: AudioContext,
  type: OscillatorType,
  startTime: number,
  startFreq: number,
  endFreq: number,
  durationSec: number,
  peakGain: number,
  attackSec?: number,
): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(startFreq, startTime);
  if (endFreq !== startFreq) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), startTime + durationSec);
  }

  const resolvedAttack = attackSec ?? Math.min(0.006, durationSec * 0.15);
  gain.gain.setValueAtTime(0.0008, startTime);
  gain.gain.linearRampToValueAtTime(peakGain, startTime + Math.min(resolvedAttack, durationSec * 0.5));
  gain.gain.exponentialRampToValueAtTime(0.0006, startTime + durationSec);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(startTime);
  osc.stop(startTime + durationSec + 0.015);
  markScheduledAudio(ctx, startTime + durationSec + 0.015);
}

export function playStoneClack(color: StoneNumColor, capturedCount = 0): void {
  if (!isSoundEnabled()) return;
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const jitter = 0.96 + Math.random() * 0.08;
    const isBlack = color === BLACK;

    // 1. 高频石击锐脆瞬态（Crack，决定清脆度的核心层）
    triggerClickNoise(
      ctx,
      now,
      0.012,
      (isBlack ? 3150 : 3950) * jitter,
      isBlack ? 1.5 : 1.7,
      isBlack ? 0.32 : 0.34,
      0.095,
    );

    // 2. 中高频云子叩盘与石体短共振（Clack Body）
    triggerClickNoise(
      ctx,
      now,
      0.022,
      (isBlack ? 2050 : 2550) * jitter,
      isBlack ? 2.2 : 2.5,
      isBlack ? 0.25 : 0.24,
      0.13,
    );
    triggerTone(
      ctx,
      'sine',
      now,
      (isBlack ? 1180 : 1480) * jitter,
      (isBlack ? 720 : 920) * jitter,
      0.018,
      isBlack ? 0.09 : 0.1,
      0.0008,
    );

    // 3. 轻盈紧实的榧木盘体托底（收敛低频嗡鸣，去闷留韵）
    triggerTone(
      ctx,
      'triangle',
      now,
      (isBlack ? 245 : 285) * jitter,
      (isBlack ? 125 : 148) * jitter,
      0.048,
      isBlack ? 0.115 : 0.095,
      0.0015,
    );
    triggerTone(
      ctx,
      'sine',
      now,
      (isBlack ? 520 : 610) * jitter,
      (isBlack ? 270 : 320) * jitter,
      0.026,
      0.055,
      0.0012,
    );

    // 4. 若发生提子，错落叠加清脆石子入盒碰击声
    if (capturedCount > 0) {
      const clinkCount = Math.min(3, capturedCount);
      for (let i = 0; i < clinkCount; i++) {
        const t = now + 0.08 + i * 0.052;
        const pitch = (760 + i * 95) * (0.97 + Math.random() * 0.06);
        triggerTone(ctx, 'sine', t, pitch, pitch * 0.72, 0.085, 0.095 - i * 0.015, 0.0012);
        triggerClickNoise(ctx, t, 0.016, 3100 + i * 280, 2.8, 0.09, 0.12);
      }
    }
  } catch {
    // 浏览器音频策略或环境限制时静默降级
  }
}

export function playPassTone(): void {
  if (!isSoundEnabled()) return;
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    triggerTone(ctx, 'triangle', now, 280, 190, 0.06, 0.09);
    triggerTone(ctx, 'triangle', now + 0.075, 220, 155, 0.07, 0.075);
  } catch {
    // ignore
  }
}

export function playIllegalTap(): void {
  if (!isSoundEnabled()) return;
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    triggerTone(ctx, 'triangle', now, 115, 68, 0.055, 0.14);
  } catch {
    // ignore
  }
}

export function playDrillFeedback(solved: boolean): void {
  if (!isSoundEnabled()) return;
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    if (solved) {
      // 东方五声清磬双音（C5 → G5）
      triggerTone(ctx, 'sine', now, 523.25, 523.25, 0.24, 0.12);
      triggerTone(ctx, 'sine', now + 0.09, 659.25, 659.25, 0.34, 0.13);
      triggerTone(ctx, 'triangle', now + 0.09, 1318.5, 1318.5, 0.2, 0.035);
    } else {
      triggerTone(ctx, 'sine', now, 260, 195, 0.14, 0.09);
    }
  } catch {
    // ignore
  }
}

export function playSettlementChime(outcome: 'win' | 'loss' | 'neutral'): void {
  if (!isSoundEnabled()) return;
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    if (outcome === 'win') {
      // 温暖五声上行琶音：C5 - D5 - E5 - G5
      const notes = [523.25, 587.33, 659.25, 783.99];
      notes.forEach((freq, idx) => {
        const t = now + idx * 0.085;
        triggerTone(ctx, 'sine', t, freq, freq, 0.42, 0.11);
        triggerTone(ctx, 'triangle', t, freq * 2, freq * 2, 0.22, 0.025);
      });
    } else if (outcome === 'loss') {
      // 沉静收官钟磬余音：E4 - C4
      triggerTone(ctx, 'sine', now, 329.63, 324, 0.38, 0.095);
      triggerTone(ctx, 'sine', now + 0.16, 261.63, 258, 0.55, 0.09);
    } else {
      // 客观看盘/人人终局：D4 - A4
      triggerTone(ctx, 'sine', now, 293.66, 293.66, 0.36, 0.09);
      triggerTone(ctx, 'sine', now + 0.12, 440, 440, 0.48, 0.095);
    }
  } catch {
    // ignore
  }
}

export function playUiTick(kind: 'tap' | 'switch' | 'open' = 'tap'): void {
  if (!isSoundEnabled()) return;
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    if (kind === 'open') {
      // 木匣轻启：短促温润木韵上挑
      triggerClickNoise(ctx, now, 0.018, 980, 4.2, 0.055);
      triggerTone(ctx, 'triangle', now, 320, 440, 0.065, 0.045);
    } else if (kind === 'switch') {
      // 玉牌拨动：清脆微咔哒
      triggerClickNoise(ctx, now, 0.015, 2200, 6.2, 0.055);
      triggerTone(ctx, 'sine', now, 680, 820, 0.036, 0.038);
    } else {
      // 竹木按键微叩
      triggerClickNoise(ctx, now, 0.014, 1680, 5.4, 0.05);
      triggerTone(ctx, 'triangle', now, 420, 290, 0.03, 0.035);
    }
  } catch {
    // ignore
  }
}
