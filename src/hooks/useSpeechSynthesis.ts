/**
 * 弈灵中文神经语音朗读 Hook（Kokoro-82M v1.1-zh WebGPU 优先 + WASM 降级 + 系统语音兜底）
 *
 * 1. 按需懒加载：仅当用户点击「朗读」或「试听音色」或开启自动朗读时，才启动 `kokoroTtsWorker` 并从同源 `/r2-models/hf/...` 拉取模型写入浏览器 CacheStorage；
 * 2. iPadOS / iOS 手势解锁：在用户点击回调内同步创建/恢复 `AudioContext`；
 * 3. 多句流式排队播报：按短句逐段接收 24kHz PCM，用 `AudioBufferSourceNode` 无缝衔接播放；
 * 4. 优雅兜底：选为 `system` 或 Kokoro 加载失败时，自动使用经围棋文本规范化的浏览器 `speechSynthesis` 朗读。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppLocale } from '../../shared/i18n';
import { KOKORO_VOICE_IDS, type KokoroVoiceId } from '../../shared/kokoroModelKeys';
import { i18n } from '../i18n';
import type {
  TtsRuntimeDevice,
  TtsWorkerRequest,
  TtsWorkerResponse,
} from '../tts/kokoroTtsWorker';
import {
  normalizeGoSpeechText,
  splitGoSpeechClauses,
} from '../tts/normalizeGoSpeechText';

const AUTO_SPEAK_STORAGE_KEY = 'go-coach:auto-speak-v2';
const VOICE_ID_STORAGE_KEY = 'go-coach:tts-voice-v1';

function isValidVoiceId(raw: string | null): raw is KokoroVoiceId {
  return raw !== null && (KOKORO_VOICE_IDS as readonly string[]).includes(raw);
}

function resolveTtsAssetOrigin(): string {
  const explicitBase = (import.meta as { env?: { VITE_WORKER_ORIGIN?: string } }).env
    ?.VITE_WORKER_ORIGIN;
  if (explicitBase) return explicitBase.replace(/\/+$/, '');
  if (typeof window !== 'undefined' && window.location.port === '5173') {
    return `${window.location.protocol}//${window.location.hostname}:8787`;
  }
  if (typeof window !== 'undefined') return window.location.origin;
  return 'http://localhost:8787';
}

const LOCALE_SPEECH_LANG: Record<AppLocale, string> = {
  'zh-CN': 'zh-CN',
  ja: 'ja-JP',
  ko: 'ko-KR',
  en: 'en-US',
};

export function useSpeechSynthesis(initialEnabled = false, locale: AppLocale = 'zh-CN') {
  const [autoSpeak, setAutoSpeak] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(AUTO_SPEAK_STORAGE_KEY);
      return saved === null ? initialEnabled : saved === '1';
    } catch {
      return initialEnabled;
    }
  });
  const [voiceId, setVoiceIdState] = useState<KokoroVoiceId>(() => {
    try {
      const saved = localStorage.getItem(VOICE_ID_STORAGE_KEY);
      return isValidVoiceId(saved) ? saved : 'zf_001';
    } catch {
      return 'zf_001';
    }
  });
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [ttsStatusLabel, setTtsStatusLabel] = useState<string | null>(null);
  const [ttsDevice, setTtsDevice] = useState<TtsRuntimeDevice | 'system' | null>(null);

  const webAudioSupported =
    typeof window !== 'undefined' &&
    ('AudioContext' in window || 'webkitAudioContext' in window);
  const systemSpeechSupported =
    typeof window !== 'undefined' && 'speechSynthesis' in window;
  const supported = webAudioSupported || systemSpeechSupported;

  const voiceIdRef = useRef<KokoroVoiceId>(voiceId);
  voiceIdRef.current = voiceId;
  const workerRef = useRef<Worker | null>(null);
  const workerFailedRef = useRef(false);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const nextPlayTimeRef = useRef(0);
  const streamFinishedRef = useRef(true);
  const enqueueChainRef = useRef<Promise<void>>(Promise.resolve());
  const requestIdRef = useRef(0);
  const activeMessageIdRef = useRef<string | null>(null);
  const utterRef = useRef<SpeechSynthesisUtterance | null>(null);
  const fallbackWarnedRef = useRef(false);
  const pendingFallbackTextRef = useRef<{ requestId: number; messageId: string; text: string } | null>(
    null,
  );

  const ensureAudioContextUnlocked = useCallback((): AudioContext | null => {
    if (!webAudioSupported) return null;
    try {
      if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
        const win = window as Window & { webkitAudioContext?: typeof AudioContext };
        const Ctor = window.AudioContext ?? win.webkitAudioContext;
        if (!Ctor) return null;
        audioCtxRef.current = new Ctor();
      }
      if (audioCtxRef.current.state === 'suspended') {
        void audioCtxRef.current.resume().catch(() => {});
      }
      return audioCtxRef.current;
    } catch {
      return null;
    }
  }, [webAudioSupported]);

  const stopAudioNodes = useCallback(() => {
    for (const src of activeSourcesRef.current) {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {
        // ignore already stopped nodes
      }
    }
    activeSourcesRef.current.clear();
    nextPlayTimeRef.current = 0;
    streamFinishedRef.current = true;
  }, []);

  const stopSystemSpeech = useCallback(() => {
    if (systemSpeechSupported) {
      window.speechSynthesis.cancel();
    }
    utterRef.current = null;
  }, [systemSpeechSupported]);

  const speakViaSystem = useCallback(
    (cleanedText: string, messageId: string) => {
      if (!systemSpeechSupported || !cleanedText) {
        setSpeakingId(null);
        setTtsStatusLabel(null);
        return;
      }
      stopAudioNodes();
      stopSystemSpeech();
      setTtsDevice('system');
      setTtsStatusLabel(null);

      const utter = new SpeechSynthesisUtterance(cleanedText);
      const bcp47 = LOCALE_SPEECH_LANG[locale] ?? 'en-US';
      const langPrefix = bcp47.split('-')[0]!;
      utter.lang = bcp47;
      utter.rate = locale === 'zh-CN' ? 1.02 : 1.0;

      const voices = window.speechSynthesis.getVoices();
      const matchedVoice =
        (locale === 'zh-CN'
          ? voices.find((v) => v.lang === 'zh-CN' && /Tingting|Meijia|Xiaoxiao|Natural/i.test(v.name))
          : voices.find((v) => v.lang.toLowerCase() === bcp47.toLowerCase())) ??
        voices.find((v) => v.lang.toLowerCase().startsWith(langPrefix.toLowerCase()));
      if (matchedVoice) utter.voice = matchedVoice;

      utter.onstart = () => setSpeakingId(messageId);
      utter.onend = () => {
        if (activeMessageIdRef.current === messageId) {
          activeMessageIdRef.current = null;
        }
        setSpeakingId((cur) => (cur === messageId ? null : cur));
      };
      utter.onerror = () => {
        if (activeMessageIdRef.current === messageId) {
          activeMessageIdRef.current = null;
        }
        setSpeakingId((cur) => (cur === messageId ? null : cur));
      };

      activeMessageIdRef.current = messageId;
      utterRef.current = utter;
      window.speechSynthesis.speak(utter);
    },
    [locale, stopAudioNodes, stopSystemSpeech, systemSpeechSupported],
  );

  // 开启自动朗读时，在页面首次真实手势中提前解锁 AudioContext（适配 iPadOS / iOS 自动播放限制）
  useEffect(() => {
    if (!autoSpeak || !webAudioSupported) return;
    const unlock = () => {
      ensureAudioContextUnlocked();
    };
    window.addEventListener('pointerdown', unlock, { capture: true, passive: true, once: true });
    window.addEventListener('keydown', unlock, { capture: true, passive: true, once: true });
    return () => {
      window.removeEventListener('pointerdown', unlock, { capture: true });
      window.removeEventListener('keydown', unlock, { capture: true });
    };
  }, [autoSpeak, ensureAudioContextUnlocked, webAudioSupported]);

  const enqueuePcmChunk = useCallback(
    async (requestId: number, pcm: Float32Array, sampleRate: number) => {
      if (requestId !== requestIdRef.current) return;
      const ctx = ensureAudioContextUnlocked();
      if (!ctx) return;

      if (ctx.state !== 'running') {
        try {
          await Promise.race([
            ctx.resume(),
            new Promise<void>((resolve) => window.setTimeout(resolve, 400)),
          ]);
        } catch {
          // ignore autoplay rejection
        }
        if (requestId !== requestIdRef.current) return;
        if ((ctx.state as AudioContextState) !== 'running') {
          // 浏览器策略仍拦截音频播放（如刷新后无手势自动播报），作废当前请求并清理状态避免后续分片重复等待
          requestIdRef.current += 1;
          pendingFallbackTextRef.current = null;
          activeMessageIdRef.current = null;
          streamFinishedRef.current = true;
          setSpeakingId(null);
          setTtsStatusLabel(null);
          return;
        }
      }

      const buffer = ctx.createBuffer(1, pcm.length, sampleRate);
      buffer.copyToChannel(pcm as Float32Array<ArrayBuffer>, 0);

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);

      const now = ctx.currentTime;
      const startAt = Math.max(now + 0.03, nextPlayTimeRef.current);
      nextPlayTimeRef.current = startAt + buffer.duration + 0.06;

      activeSourcesRef.current.add(source);
      setTtsStatusLabel(null);

      source.onended = () => {
        activeSourcesRef.current.delete(source);
        source.disconnect();
        if (
          requestId === requestIdRef.current &&
          streamFinishedRef.current &&
          activeSourcesRef.current.size === 0
        ) {
          activeMessageIdRef.current = null;
          setSpeakingId(null);
          setTtsStatusLabel(null);
        }
      };

      source.start(startAt);
    },
    [ensureAudioContextUnlocked],
  );

  const ensureWorker = useCallback((): Worker | null => {
    if (workerFailedRef.current || !webAudioSupported || typeof Worker === 'undefined') {
      return null;
    }
    if (workerRef.current) return workerRef.current;

    try {
      const worker = new Worker(new URL('../tts/kokoroTtsWorker.ts', import.meta.url), {
        type: 'module',
      });
      worker.onmessage = (ev: MessageEvent<TtsWorkerResponse>) => {
        const msg = ev.data;
        if (!msg) return;

        if (msg.type === 'progress') {
          if (activeMessageIdRef.current !== null) {
            setTtsStatusLabel(msg.label);
          }
          return;
        }

        if (msg.type === 'ready') {
          setTtsDevice(msg.device);
          return;
        }

        if (msg.type === 'chunk') {
          const { requestId, pcm, sampleRate } = msg;
          enqueueChainRef.current = enqueueChainRef.current
            .catch(() => {})
            .then(() => enqueuePcmChunk(requestId, pcm, sampleRate));
          return;
        }

        if (msg.type === 'done') {
          const doneRequestId = msg.requestId;
          enqueueChainRef.current = enqueueChainRef.current
            .catch(() => {})
            .then(() => {
              if (doneRequestId !== requestIdRef.current) return;
              pendingFallbackTextRef.current = null;
              streamFinishedRef.current = true;
              if (activeSourcesRef.current.size === 0) {
                activeMessageIdRef.current = null;
                setSpeakingId(null);
                setTtsStatusLabel(null);
              }
            });
          return;
        }

        if (msg.type === 'error') {
          const curReqId = requestIdRef.current;
          const isCurrent = msg.requestId === undefined || msg.requestId === curReqId;
          if (!isCurrent) return;
          // 首次加载或合成失败时作废当前请求（阻止排队 PCM 继续入队）并降级回系统语音
          requestIdRef.current += 1;
          workerFailedRef.current = true;
          const pending = pendingFallbackTextRef.current;
          pendingFallbackTextRef.current = null;
          if (!fallbackWarnedRef.current) {
            fallbackWarnedRef.current = true;
            console.warn('[kokoro-tts] 神经语音暂不可用，已回退系统语音:', msg.message);
          }
          if (pending && pending.requestId === curReqId) {
            speakViaSystem(pending.text, pending.messageId);
          } else {
            activeMessageIdRef.current = null;
            setSpeakingId(null);
            setTtsStatusLabel(null);
          }
        }
      };

      worker.onerror = () => {
        const curReqId = requestIdRef.current;
        requestIdRef.current += 1;
        workerFailedRef.current = true;
        const pending = pendingFallbackTextRef.current;
        pendingFallbackTextRef.current = null;
        if (pending && pending.requestId === curReqId) {
          speakViaSystem(pending.text, pending.messageId);
        } else {
          activeMessageIdRef.current = null;
          setSpeakingId(null);
          setTtsStatusLabel(null);
        }
      };

      workerRef.current = worker;
      return worker;
    } catch {
      workerFailedRef.current = true;
      return null;
    }
  }, [enqueuePcmChunk, speakViaSystem, webAudioSupported]);

  const stopSpeaking = useCallback(() => {
    requestIdRef.current += 1;
    pendingFallbackTextRef.current = null;
    activeMessageIdRef.current = null;
    stopAudioNodes();
    stopSystemSpeech();
    if (workerRef.current) {
      const msg: TtsWorkerRequest = { type: 'cancel' };
      workerRef.current.postMessage(msg);
    }
    setSpeakingId(null);
    setTtsStatusLabel(null);
  }, [stopAudioNodes, stopSystemSpeech]);

  const setVoiceId = useCallback(
    (next: KokoroVoiceId) => {
      voiceIdRef.current = next;
      setVoiceIdState(next);
      try {
        localStorage.setItem(VOICE_ID_STORAGE_KEY, next);
      } catch {
        // ignore
      }
      if (next === 'system') {
        setTtsDevice('system');
      }
      // 若切换为 Kokoro 音色，允许重新尝试 Worker（覆盖先前瞬时失败状态）
      if (next !== 'system' && workerFailedRef.current) {
        workerFailedRef.current = false;
        workerRef.current?.terminate();
        workerRef.current = null;
      }
    },
    [],
  );

  const toggleAutoSpeak = useCallback(
    (next?: boolean) => {
      setAutoSpeak((prev) => {
        const val = next ?? !prev;
        try {
          localStorage.setItem(AUTO_SPEAK_STORAGE_KEY, val ? '1' : '0');
        } catch {
          // ignore
        }
        if (val) {
          ensureAudioContextUnlocked();
        } else {
          stopSpeaking();
        }
        return val;
      });
    },
    [ensureAudioContextUnlocked, stopSpeaking],
  );

  const speakText = useCallback(
    (text: string, messageId = 'manual', overrideVoice?: KokoroVoiceId) => {
      if (!supported) return;
      const cleaned = normalizeGoSpeechText(text, locale);
      if (!cleaned) return;

      const targetVoice = overrideVoice ?? voiceIdRef.current;
      stopSpeaking();

      const myReqId = ++requestIdRef.current;
      activeMessageIdRef.current = messageId;

      if (locale !== 'zh-CN' || targetVoice === 'system' || workerFailedRef.current) {
        speakViaSystem(cleaned, messageId);
        return;
      }

      // 必须在用户点击手势调用栈内同步解锁 AudioContext（适配 iPadOS / iOS）
      const ctx = ensureAudioContextUnlocked();
      const worker = ensureWorker();
      if (!ctx || !worker) {
        speakViaSystem(cleaned, messageId);
        return;
      }

      const clauses = splitGoSpeechClauses(cleaned, 110, locale);
      if (clauses.length === 0) return;

      streamFinishedRef.current = false;
      nextPlayTimeRef.current = 0;
      pendingFallbackTextRef.current = { requestId: myReqId, messageId, text: cleaned };
      setSpeakingId(messageId);
      setTtsStatusLabel(
        i18n.getFixedT(locale)(
          ttsDevice === 'webgpu' || ttsDevice === 'wasm'
            ? 'hookErrors.ttsSynthesizing'
            : 'hookErrors.ttsPreparing',
        ),
      );

      const payload: TtsWorkerRequest = {
        type: 'synthesize',
        requestId: myReqId,
        baseOrigin: resolveTtsAssetOrigin(),
        clauses,
        voice: targetVoice,
        speed: 1.03,
      };
      worker.postMessage(payload);
    },
    [
      ensureAudioContextUnlocked,
      ensureWorker,
      locale,
      speakViaSystem,
      stopSpeaking,
      supported,
      ttsDevice,
    ],
  );

  useEffect(() => {
    return () => {
      stopAudioNodes();
      stopSystemSpeech();
      workerRef.current?.terminate();
      workerRef.current = null;
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        void audioCtxRef.current.close().catch(() => {});
      }
    };
  }, [stopAudioNodes, stopSystemSpeech]);

  return {
    supported,
    autoSpeak,
    speakingId,
    ttsStatusLabel,
    ttsDevice,
    voiceId,
    setVoiceId,
    toggleAutoSpeak,
    speakText,
    stopSpeaking,
  };
}
