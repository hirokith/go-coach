/**
 * 订阅本地日历日 `YYYY-MM-DD`，在跨过本地午夜、窗口重新聚焦或页面恢复可见时自动更新，
 * 确保大厅与战绩页的「今日 1 局 AI 目标」「连续天数」「近 28 天热力图」跨日自动刷新。
 */
import { useEffect, useState } from 'react';
import { msUntilNextLocalMidnight, toLocalDayKey } from '../../shared/practiceGrowth';

export function useLocalDayKey(): string {
  const [dayKey, setDayKey] = useState<string>(() => toLocalDayKey(Date.now()));

  useEffect(() => {
    let timerId: number | null = null;

    const refreshIfChanged = () => {
      const next = toLocalDayKey(Date.now());
      setDayKey((prev) => (prev === next ? prev : next));
    };

    const scheduleMidnightTick = () => {
      if (timerId !== null) window.clearTimeout(timerId);
      const waitMs = msUntilNextLocalMidnight(Date.now(), 300);
      timerId = window.setTimeout(() => {
        refreshIfChanged();
        scheduleMidnightTick();
      }, waitMs);
    };

    const onVisibilityOrFocus = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      refreshIfChanged();
      scheduleMidnightTick();
    };

    scheduleMidnightTick();
    window.addEventListener('focus', onVisibilityOrFocus);
    document.addEventListener('visibilitychange', onVisibilityOrFocus);

    return () => {
      if (timerId !== null) window.clearTimeout(timerId);
      window.removeEventListener('focus', onVisibilityOrFocus);
      document.removeEventListener('visibilitychange', onVisibilityOrFocus);
    };
  }, []);

  return dayKey;
}
