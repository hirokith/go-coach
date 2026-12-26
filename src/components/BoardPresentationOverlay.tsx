import React from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  RotateCcw,
  StepBack,
  StepForward,
  X,
} from 'lucide-react';
import type { KeyMomentItem } from '../../shared/types';
import type {
  PresentationBranch,
  PresentationBranchKey,
  PresentationSlide,
} from '../core/presentation19';

export interface BoardPresentationOverlayProps {
  slides: PresentationSlide[];
  activeSlideIdx: number;
  activeBranch: PresentationBranch;
  currentStep: number;
  playing: boolean;
  onSelectSlide: (idx: number) => void;
  onSelectBranch: (key: PresentationBranchKey) => void;
  onSelectStep: (step: number) => void;
  onTogglePlay: () => void;
  onPracticeMoment?: (moment: KeyMomentItem) => void;
  onPracticeCurrentSlide?: () => void;
  onClose: () => void;
}

/**
 * 固定停靠在 19×19 棋盘正下方的推演播放器卡片：
 * 替代常规底部控制栏，零遮挡盘面棋子，逐帧播放时单行稳高无抖动。
 */
export const BoardPresentationOverlay: React.FC<BoardPresentationOverlayProps> = ({
  slides,
  activeSlideIdx,
  activeBranch,
  currentStep,
  playing,
  onSelectSlide,
  onSelectBranch,
  onSelectStep,
  onTogglePlay,
  onPracticeMoment,
  onPracticeCurrentSlide,
  onClose,
}) => {
  const activeSlide = slides[activeSlideIdx];

  if (!activeSlide || activeBranch.frames.length === 0) return null;

  const totalSteps = activeBranch.frames.length;
  const clampedStep = Math.max(1, Math.min(totalSteps, currentStep));
  const activeFrame = activeBranch.frames[clampedStep - 1]!;
  const atEnd = !playing && clampedStep >= totalSteps;

  const hasActualBranch = activeSlide.branches.some((b) => b.key === 'actual');
  const hasNextSlide = slides.length > 1 && activeSlideIdx < slides.length - 1;
  const canPractice = Boolean(
    (activeSlide.moment && onPracticeMoment) || onPracticeCurrentSlide,
  );

  const pastBarColor =
    activeBranch.tone === 'good'
      ? 'bg-emerald-400'
      : activeBranch.tone === 'bad'
        ? 'bg-rose-400'
        : 'bg-sky-400';

  return (
    <div
      className="w-full max-w-[760px] shrink-0 rounded-2xl bg-[#1c1b1a] px-3.5 py-2.5 text-stone-100 shadow-sm ring-1 ring-stone-800/80"
      role="region"
      aria-label="棋盘走势推演播放器"
    >
      {/* 第一行：幻灯页码标题 + 正解/实战分段切换 + 重练/关闭 */}
      <div className="flex items-center justify-between gap-2 text-xs">
        <div className="flex min-w-0 items-center gap-1">
          {slides.length > 1 && (
            <button
              type="button"
              disabled={activeSlideIdx <= 0}
              onClick={() => onSelectSlide(activeSlideIdx - 1)}
              className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-stone-300 transition hover:bg-white/12 hover:text-white disabled:opacity-30"
              title="上一幕关键手"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
          )}

          <span className="truncate font-semibold text-white">
            {slides.length > 1 ? `${activeSlideIdx + 1}/${slides.length} · ` : ''}
            {activeSlide.titleZh}
          </span>

          {activeSlide.lossLabelZh && (
            <span className="shrink-0 rounded bg-rose-500/25 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-rose-200">
              {activeSlide.lossLabelZh}
            </span>
          )}

          {slides.length > 1 && (
            <button
              type="button"
              disabled={activeSlideIdx >= slides.length - 1}
              onClick={() => onSelectSlide(activeSlideIdx + 1)}
              className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-stone-300 transition hover:bg-white/12 hover:text-white disabled:opacity-30"
              title="下一幕关键手"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {activeSlide.branches.length > 1 && (
            <div className="inline-flex rounded-lg bg-white/12 p-0.5 text-[11px]">
              {activeSlide.branches.map((br) => {
                const selected = br.key === activeBranch.key;
                const activeBg =
                  br.tone === 'good'
                    ? 'bg-emerald-500 text-white shadow-2xs'
                    : br.tone === 'bad'
                      ? 'bg-rose-500 text-white shadow-2xs'
                      : 'bg-sky-500 text-white shadow-2xs';
                return (
                  <button
                    key={br.key}
                    type="button"
                    onClick={() => onSelectBranch(br.key)}
                    className={[
                      'rounded-md px-2 py-0.5 font-medium transition',
                      selected ? activeBg : 'text-stone-300 hover:text-white',
                    ].join(' ')}
                  >
                    {br.labelZh}
                  </button>
                );
              })}
            </div>
          )}

          {canPractice && (
            <button
              type="button"
              onClick={() => {
                if (activeSlide.moment && onPracticeMoment) {
                  onPracticeMoment(activeSlide.moment);
                } else if (onPracticeCurrentSlide) {
                  onPracticeCurrentSlide();
                }
              }}
              className="rounded-md px-1.5 py-0.5 text-[11px] font-medium text-emerald-300 transition hover:bg-white/10 hover:text-emerald-200"
              title="遮住答案在棋盘上亲自试下一遍"
            >
              重练
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            className="grid h-6 w-6 place-items-center rounded-full text-stone-400 transition hover:bg-white/12 hover:text-white"
            title="关闭推演播放器 (Esc)"
            aria-label="关闭推演播放器"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* 第二行：当前帧同步棋理字幕（单行截断保证高度稳定不引发棋盘缩放抖动） */}
      <p
        className="mt-1.5 truncate text-xs leading-snug font-medium text-stone-100"
        title={activeFrame.captionZh}
      >
        {activeFrame.captionZh}
      </p>

      {/* 第三行：播放/暂停 + 逐帧步进 + 分段故事进度轨 */}
      <div className="mt-2 flex items-center gap-2">
        <button
          type="button"
          onClick={onTogglePlay}
          className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-white text-stone-950 shadow-xs transition hover:bg-stone-200"
          title={playing ? '暂停播放 (Space)' : atEnd ? '重新播放 (Space)' : '继续播放 (Space)'}
          aria-label={playing ? '暂停' : atEnd ? '重播' : '播放'}
        >
          {playing ? (
            <Pause className="h-3.5 w-3.5 fill-current" />
          ) : atEnd ? (
            <RotateCcw className="h-3.5 w-3.5" />
          ) : (
            <Play className="ml-0.5 h-3.5 w-3.5 fill-current" />
          )}
        </button>

        <button
          type="button"
          disabled={clampedStep <= 1}
          onClick={() => onSelectStep(clampedStep - 1)}
          className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-stone-300 transition hover:bg-white/12 hover:text-white disabled:opacity-30"
          title="上一步 (←)"
        >
          <StepBack className="h-3.5 w-3.5" />
        </button>

        {/* 分段式交互进度条 */}
        <div className="flex flex-1 items-center gap-1" role="tablist" aria-label="推演步骤进度">
          {activeBranch.frames.map((frame) => {
            const isPast = frame.step < clampedStep;
            const isCurrent = frame.step === clampedStep;
            return (
              <button
                key={frame.step}
                type="button"
                role="tab"
                aria-selected={isCurrent}
                onClick={() => onSelectStep(frame.step)}
                title={`第 ${frame.step} 步：${frame.color === 1 ? '黑' : '白'} ${frame.coord}`}
                className="group flex h-5 flex-1 items-center"
              >
                <span
                  className={[
                    'h-1.5 w-full rounded-full transition-all',
                    isCurrent
                      ? 'bg-white shadow-[0_0_8px_rgba(255,255,255,0.75)]'
                      : isPast
                        ? pastBarColor
                        : 'bg-white/22 group-hover:bg-white/40',
                  ].join(' ')}
                />
              </button>
            );
          })}
        </div>

        <button
          type="button"
          disabled={clampedStep >= totalSteps}
          onClick={() => onSelectStep(clampedStep + 1)}
          className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-stone-300 transition hover:bg-white/12 hover:text-white disabled:opacity-30"
          title="下一步 (→)"
        >
          <StepForward className="h-3.5 w-3.5" />
        </button>

        <span className="shrink-0 font-mono text-[11px] text-stone-300 tabular-nums">
          {clampedStep}/{totalSteps}
        </span>

        {atEnd && activeBranch.key === 'best' && hasActualBranch ? (
          <button
            type="button"
            onClick={() => onSelectBranch('actual')}
            className="shrink-0 rounded-md bg-rose-500/28 px-2 py-1 text-[11px] font-medium text-rose-200 ring-1 ring-rose-400/40 transition hover:bg-rose-500/45"
          >
            看实战 →
          </button>
        ) : atEnd && hasNextSlide ? (
          <button
            type="button"
            onClick={() => onSelectSlide(activeSlideIdx + 1)}
            className="shrink-0 rounded-md bg-white/15 px-2 py-1 text-[11px] font-medium text-white transition hover:bg-white/25"
          >
            下一幕 ›
          </button>
        ) : null}
      </div>
    </div>
  );
};
