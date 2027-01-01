import { type RefObject, useEffect } from 'react';
import type { BoardPerspective } from '../../core/theme';

export interface UseBoardParallaxOptions {
  stageRef: RefObject<HTMLDivElement | null>;
  boardPerspective: BoardPerspective;
  annotateMode: boolean;
  setupActive: boolean;
  scoringConfirming: boolean;
  judgmentOpen: boolean;
}

/** VR 第一人称视线微视差（仅更新 CSS 变量 --vr-rx / --vr-ry，零 React state 渲染开销） */
export function useBoardParallax({
  stageRef,
  boardPerspective,
  annotateMode,
  setupActive,
  scoringConfirming,
  judgmentOpen,
}: UseBoardParallaxOptions): void {
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const lockFlat = Boolean(
      boardPerspective !== 'tilt' ||
        annotateMode ||
        setupActive ||
        scoringConfirming ||
        judgmentOpen,
    );
    if (lockFlat) {
      el.style.setProperty('--vr-rx', '0deg');
      el.style.setProperty('--vr-ry', '0deg');
      return;
    }
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    if (still) return;

    let rafId = 0;
    let targetRx = 0;
    let targetRy = 0;
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      const nx = e.clientX / Math.max(1, window.innerWidth) - 0.5;
      const ny = e.clientY / Math.max(1, window.innerHeight) - 0.5;
      targetRy = nx * 0.75;
      targetRx = -ny * 0.55;
      if (!rafId) {
        rafId = window.requestAnimationFrame(() => {
          rafId = 0;
          el.style.setProperty('--vr-rx', `${targetRx.toFixed(2)}deg`);
          el.style.setProperty('--vr-ry', `${targetRy.toFixed(2)}deg`);
        });
      }
    };
    const onLeave = () => {
      el.style.setProperty('--vr-rx', '0deg');
      el.style.setProperty('--vr-ry', '0deg');
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    document.addEventListener('mouseleave', onLeave);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', onMove);
      document.removeEventListener('mouseleave', onLeave);
    };
  }, [annotateMode, boardPerspective, judgmentOpen, scoringConfirming, setupActive, stageRef]);
}
