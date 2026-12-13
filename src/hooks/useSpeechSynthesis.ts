/**
 * 浏览器原生中文语音朗读 Hook（Web Speech API，预留云端 TTS 扩展口）
 *
 * 默认静音（`initialEnabled = false`），仅当用户主动开启顶部“朗读”开关或点击单条“朗读”时播报。
 */
import { useCallback, useEffect, useRef, useState } from 'react';

const AUTO_SPEAK_STORAGE_KEY = 'go-coach:auto-speak-v2';

function cleanCoachTextForSpeech(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, '')
    .replace(/[*_#>`~•-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function useSpeechSynthesis(initialEnabled = false) {
  const [autoSpeak, setAutoSpeak] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(AUTO_SPEAK_STORAGE_KEY);
      return saved === null ? initialEnabled : saved === '1';
    } catch {
      return initialEnabled;
    }
  });
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const supported = typeof window !== 'undefined' && 'speechSynthesis' in window;
  const utterRef = useRef<SpeechSynthesisUtterance | null>(null);

  const toggleAutoSpeak = useCallback((next?: boolean) => {
    setAutoSpeak((prev) => {
      const val = next ?? !prev;
      try {
        localStorage.setItem(AUTO_SPEAK_STORAGE_KEY, val ? '1' : '0');
      } catch {
        // ignore
      }
      if (!val && typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
        setSpeakingId(null);
      }
      return val;
    });
  }, []);

  const stopSpeaking = useCallback(() => {
    if (!supported) return;
    window.speechSynthesis.cancel();
    utterRef.current = null;
    setSpeakingId(null);
  }, [supported]);

  const speakText = useCallback(
    (text: string, messageId = 'manual') => {
      if (!supported) return;
      const cleaned = cleanCoachTextForSpeech(text);
      if (!cleaned) return;

      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(cleaned);
      utter.lang = 'zh-CN';
      utter.rate = 1.02;

      const voices = window.speechSynthesis.getVoices();
      const zhVoice =
        voices.find((v) => v.lang === 'zh-CN' && /Tingting|Meijia|Xiaoxiao|Natural/i.test(v.name)) ??
        voices.find((v) => v.lang.startsWith('zh'));
      if (zhVoice) utter.voice = zhVoice;

      utter.onstart = () => setSpeakingId(messageId);
      utter.onend = () => setSpeakingId((cur) => (cur === messageId ? null : cur));
      utter.onerror = () => setSpeakingId((cur) => (cur === messageId ? null : cur));

      utterRef.current = utter;
      window.speechSynthesis.speak(utter);
    },
    [supported],
  );

  useEffect(() => {
    return () => {
      if (supported) window.speechSynthesis.cancel();
    };
  }, [supported]);

  return {
    supported,
    autoSpeak,
    speakingId,
    toggleAutoSpeak,
    speakText,
    stopSpeaking,
  };
}
