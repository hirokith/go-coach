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
import { Button, IconButton, TouchTarget } from './ui/TouchControls';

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
 * 嵌入右侧工作舱动态态势卡槽的推演播放器卡片：
 * - 顶栏解挤：右上角独立 36×36px 关闭按钮，分支切换与「重练」独立成行，彻底消除平板误触；
 * - 弹出时左侧棋盘零遮挡、零缩放抖动，字幕支持两行完整阅读。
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
  const showBranchRow = activeSlide.branches.length > 1 || canPractice;

  const pastBarColor =
    activeBranch.tone === 'good'
      ? 'bg-emerald-400'
      : activeBranch.tone === 'bad'
        ? 'bg-rose-400'
        : 'bg-sky-400';

  return (
    <div
      className="w-full shrink-0 rounded-xl bg-[#1c1b1a] px-2.5 py-2 text-stone-100 shadow-sm ring-1 ring-stone-800/80"
      role="region"
      aria-label="棋盘走势推演播放器"
    >
      {/* 第一行：幻灯页码标题 + 右侧独立宽松关闭按钮 (36×36px) */}
      <div className="flex items-center justify-between gap-2 text-xs">
        <div className="flex min-w-0 items-center gap-1">
          {slides.length > 1 && (
            <IconButton
              tone="dark"
              size="md"
              disabled={activeSlideIdx <= 0}
              onClick={() => onSelectSlide(activeSlideIdx - 1)}
              className="-ml-1"
              title="上一幕关键手"
              aria-label="上一幕关键手"
            >
              <ChevronLeft className="h-4 w-4" />
            </IconButton>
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
            <IconButton
              tone="dark"
              size="md"
              disabled={activeSlideIdx >= slides.length - 1}
              onClick={() => onSelectSlide(activeSlideIdx + 1)}
              title="下一幕关键手"
              aria-label="下一幕关键手"
            >
              <ChevronRight className="h-4 w-4" />
            </IconButton>
          )}
        </div>

        <IconButton
          tone="dark"
          size="md"
          onClick={onClose}
          className="-mt-0.5 -mr-1 rounded-full"
          title="关闭推演播放器 (Esc)"
          aria-label="关闭推演播放器"
        >
          <X className="h-4 w-4" />
        </IconButton>
      </div>

      {/* 第二行（按需）：正解/实战分段切换 + 重练（桌面 32px / 触屏 36px 对齐，不与关闭按钮抢空间） */}
      {showBranchRow && (
        <div className="mt-1 flex items-center justify-between gap-2">
          {activeSlide.branches.length > 1 ? (
            <div
              role="tablist"
              aria-label="推演分支切换"
              className="inline-flex min-h-8 items-center rounded-lg bg-white/12 p-0.5 text-[11px] any-pointer-coarse:min-h-9"
            >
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
                    role="tab"
                    aria-selected={selected}
                    onClick={() => onSelectBranch(br.key)}
                    className={[
                      'relative inline-flex min-h-7 items-center rounded-md px-2.5 font-medium transition any-pointer-coarse:min-h-8',
                      selected ? activeBg : 'text-stone-300 hover:text-white',
                    ].join(' ')}
                  >
                    <TouchTarget axis="vertical" />
                    {br.labelZh}
                  </button>
                );
              })}
            </div>
          ) : (
            <span />
          )}

          {canPractice && (
            <Button
              variant="dark"
              size="sm"
              onClick={() => {
                if (activeSlide.moment && onPracticeMoment) {
                  onPracticeMoment(activeSlide.moment);
                } else if (onPracticeCurrentSlide) {
                  onPracticeCurrentSlide();
                }
              }}
              className="px-2.5 text-emerald-300 hover:text-emerald-200"
              title="遮住答案在棋盘上亲自试下一遍"
            >
              <RotateCcw className="h-3 w-3" />
              <span>重练</span>
            </Button>
          )}
        </div>
      )}

      {/* 同步棋理字幕 */}
      <p
        className="mt-1 line-clamp-2 text-xs leading-snug font-medium text-stone-100"
        title={activeFrame.captionZh}
      >
        {activeFrame.captionZh}
      </p>

      {/* 底部播放控制行：桌面紧凑 32px，触屏 36px 真实命中热区 */}
      <div className="mt-1 flex items-center gap-1.5">
        <button
          type="button"
          onClick={onTogglePlay}
          className="relative grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white text-stone-950 shadow-xs transition hover:bg-stone-200 active:scale-95 any-pointer-coarse:h-9 any-pointer-coarse:w-9"
          title={playing ? '暂停播放 (Space)' : atEnd ? '重新播放 (Space)' : '继续播放 (Space)'}
          aria-label={playing ? '暂停' : atEnd ? '重播' : '播放'}
        >
          <TouchTarget />
          {playing ? (
            <Pause className="h-4 w-4 fill-current" />
          ) : atEnd ? (
            <RotateCcw className="h-4 w-4" />
          ) : (
            <Play className="ml-0.5 h-4 w-4 fill-current" />
          )}
        </button>

        <IconButton
          tone="dark"
          size="md"
          disabled={clampedStep <= 1}
          onClick={() => onSelectStep(clampedStep - 1)}
          title="上一步 (←)"
          aria-label="上一步"
        >
          <StepBack className="h-4 w-4" />
        </IconButton>

        {/* 分段式交互进度条：视觉 6px 细轨，外层 36px 高度触控盒 */}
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
                className="group flex h-9 flex-1 items-center"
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

        <IconButton
          tone="dark"
          size="md"
          disabled={clampedStep >= totalSteps}
          onClick={() => onSelectStep(clampedStep + 1)}
          title="下一步 (→)"
          aria-label="下一步"
        >
          <StepForward className="h-4 w-4" />
        </IconButton>

        <span className="shrink-0 font-mono text-[11px] text-stone-300 tabular-nums">
          {clampedStep}/{totalSteps}
        </span>

        {atEnd && activeBranch.key === 'best' && hasActualBranch ? (
          <Button
            variant="dark"
            size="sm"
            onClick={() => onSelectBranch('actual')}
            className="bg-rose-500/28 px-2 text-[11px] text-rose-200 ring-1 ring-rose-400/40 hover:bg-rose-500/45"
          >
            看实战 →
          </Button>
        ) : atEnd && hasNextSlide ? (
          <Button
            variant="dark"
            size="sm"
            onClick={() => onSelectSlide(activeSlideIdx + 1)}
            className="px-2 text-[11px]"
          >
            下一幕 ›
          </Button>
        ) : null}
      </div>
    </div>
  );
};
