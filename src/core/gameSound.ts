/**
 * 零依赖 Web Audio API 物理围棋声效合成器
 *
 * - 黑子（那智黑石）：略低沉厚实（带通 ~1420Hz + 低频木盘共鸣）
 * - 白子（蛤碁石）：略清脆温润（带通 ~1980Hz + 轻盈木腔余振）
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
}

/** 测试隔离辅助：重置内部缓存与音频上下文引用 */
export function resetSoundRuntimeForTest(): void {
  cachedEnabled = null;
  sharedAudioCtx = null;
}

interface NavigatorWithUserActivation {
  userActivation?: {
    isActive: boolean;
    hasBeenActive: boolean;
  };
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const win = window as WindowWithWebkitAudio;
  const AudioCtx = win.AudioContext ?? win.webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    sharedAudioCtx = new AudioCtx();
  }
  const ctx = sharedAudioCtx;
  if (ctx.state !== 'running') {
    // 无当前用户激活手势（如页面初载后台 AI 自动落子）时，避免在 suspended 上下文堆积陈旧节点在后续点击集中爆音；
    // 若用户正在交互或环境不支持 userActivation，则允许异步 resume 并正常调度，防止吞掉首声。
    const ua =
      typeof navigator !== 'undefined'
        ? (navigator as Navigator & NavigatorWithUserActivation).userActivation
        : undefined;
    if (ua && !ua.isActive) {
      return null;
    }
    void ctx.resume().catch(() => {});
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
): void {
  const sampleCount = Math.max(8, Math.floor(ctx.sampleRate * durationSec));
  const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
  const channel = buffer.getChannelData(0);
  const decay = Math.max(1, sampleCount * 0.17);
  for (let i = 0; i < sampleCount; i++) {
    channel[i] = (Math.random() * 2 - 1) * Math.exp(-i / decay);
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
}

function triggerTone(
  ctx: AudioContext,
  type: OscillatorType,
  startTime: number,
  startFreq: number,
  endFreq: number,
  durationSec: number,
  peakGain: number,
): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(startFreq, startTime);
  if (endFreq !== startFreq) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), startTime + durationSec);
  }

  gain.gain.setValueAtTime(0.0008, startTime);
  gain.gain.linearRampToValueAtTime(peakGain, startTime + Math.min(0.006, durationSec * 0.15));
  gain.gain.exponentialRampToValueAtTime(0.0006, startTime + durationSec);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(startTime);
  osc.stop(startTime + durationSec + 0.015);
}

export function playStoneClack(color: StoneNumColor, capturedCount = 0): void {
  if (!isSoundEnabled()) return;
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const jitter = 0.96 + Math.random() * 0.08;
    const isBlack = color === BLACK;

    // 1. 榧木棋盘双三角波腔体共鸣
    triggerTone(ctx, 'triangle', now, (isBlack ? 186 : 212) * jitter, (isBlack ? 86 : 98) * jitter, 0.082, isBlack ? 0.2 : 0.17);
    triggerTone(ctx, 'sine', now, (isBlack ? 390 : 455) * jitter, (isBlack ? 175 : 210) * jitter, 0.042, 0.085);

    // 2. 云子叩盘瞬态脆响
    triggerClickNoise(ctx, now, 0.032, (isBlack ? 1420 : 1980) * jitter, isBlack ? 1.85 : 2.15, isBlack ? 0.24 : 0.22);

    // 3. 若发生提子，错落叠加清脆石子入盒碰击声
    if (capturedCount > 0) {
      const clinkCount = Math.min(3, capturedCount);
      for (let i = 0; i < clinkCount; i++) {
        const t = now + 0.08 + i * 0.052;
        const pitch = (660 + i * 85) * (0.97 + Math.random() * 0.06);
        triggerTone(ctx, 'sine', t, pitch, pitch * 0.68, 0.095, 0.095 - i * 0.015);
        triggerClickNoise(ctx, t, 0.018, 2600 + i * 260, 2.8, 0.08);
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
