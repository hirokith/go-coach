import React from 'react';
import { ChevronLeft, ChevronRight, StepBack } from 'lucide-react';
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
  /** 顶部返回文案，如「返回棋谱」「返回对局」 */
  backLabel: string;
  onSelectSlide: (idx: number) => void;
  onSelectBranch: (key: PresentationBranchKey) => void;
  onSelectStep: (step: number) => void;
  onPracticeMoment?: (moment: KeyMomentItem) => void;
  onPracticeCurrentSlide?: () => void;
  onClose: () => void;
}

const BRANCH_ACTIVE_CLASS: Record<PresentationBranch['tone'], string> = {
  good: 'bg-emerald-500 text-white shadow-2xs',
  bad: 'bg-rose-500 text-white shadow-2xs',
  info: 'bg-sky-500 text-white shadow-2xs',
};

const BRANCH_PAST_BAR_CLASS: Record<PresentationBranch['tone'], string> = {
  good: 'bg-emerald-500',
  bad: 'bg-rose-500',
  info: 'bg-sky-500',
};

/**
 * 「讲这一手」专注模式卡片：
 * - 打开时右侧棋谱进度条与功能按钮整体收起，由顶部「返回」一键恢复；
 * - 关键手切换只保留右上角 ‹ ›，推演只靠手动逐步（无自动播放）；
 * - 主按钮随进度渐进切换：下一步 → 看实战 → 自己试一下。
 */
export const BoardPresentationOverlay: React.FC<BoardPresentationOverlayProps> = ({
  slides,
  activeSlideIdx,
  activeBranch,
  currentStep,
  backLabel,
  onSelectSlide,
  onSelectBranch,
  onSelectStep,
  onPracticeMoment,
  onPracticeCurrentSlide,
  onClose,
}) => {
  const activeSlide = slides[activeSlideIdx];

  if (!activeSlide || activeBranch.frames.length === 0) return null;

  const totalSteps = activeBranch.frames.length;
  const clampedStep = Math.max(1, Math.min(totalSteps, currentStep));
  const activeFrame = activeBranch.frames[clampedStep - 1]!;
  const atEnd = clampedStep >= totalSteps;

  const hasActualBranch = activeSlide.branches.some((b) => b.key === 'actual');
  const practice =
    activeSlide.moment && onPracticeMoment
      ? () => onPracticeMoment(activeSlide.moment!)
      : onPracticeCurrentSlide;

  let primary: { label: string; onClick: () => void };
  if (!atEnd) {
    primary = { label: '下一步', onClick: () => onSelectStep(clampedStep + 1) };
  } else if (activeBranch.key === 'best' && hasActualBranch) {
    primary = { label: '看实战 →', onClick: () => onSelectBranch('actual') };
  } else if (practice) {
    primary = { label: '自己试一下', onClick: practice };
  } else {
    primary = { label: '重看', onClick: () => onSelectStep(1) };
  }

  return (
    <div
      className="go-subcard w-full shrink-0 rounded-xl px-2.5 py-2 text-[var(--go-text-1)]"
      role="region"
      aria-label="棋盘走势推演播放器"
    >
      {/* 顶部：返回 + 关键手切换 */}
      <div className="flex items-center justify-between gap-2">
        <Button
          variant="ghost"
          size="sm"
          onClick={onClose}
          className="-ml-1 gap-0.5 px-1.5 font-semibold"
          title={`${backLabel} (Esc)`}
        >
          <ChevronLeft className="h-4 w-4" />
          <span>{backLabel}</span>
        </Button>

        {slides.length > 1 && (
          <div className="flex items-center gap-1">
            <IconButton
              tone="outlined"
              size="md"
              disabled={activeSlideIdx <= 0}
              onClick={() => onSelectSlide(activeSlideIdx - 1)}
              title="上一处关键手"
              aria-label="上一处关键手"
            >
              <ChevronLeft className="h-4 w-4" />
            </IconButton>
            <IconButton
              tone="outlined"
              size="md"
              disabled={activeSlideIdx >= slides.length - 1}
              onClick={() => onSelectSlide(activeSlideIdx + 1)}
              title="下一处关键手"
              aria-label="下一处关键手"
            >
              <ChevronRight className="h-4 w-4" />
            </IconButton>
          </div>
        )}
      </div>

      {/* 标题 */}
      <div className="mt-1 flex items-baseline gap-2 px-0.5">
        <h3 className="truncate text-sm font-bold text-[var(--go-text-1)]">{activeSlide.titleZh}</h3>
        {activeSlide.lossLabelZh && (
          <span className="shrink-0 font-mono text-xs font-semibold text-[var(--go-badge-rose-text)]">
            {activeSlide.lossLabelZh}
          </span>
        )}
      </div>

      {/* 正解 / 实战 */}
      {activeSlide.branches.length > 1 && (
        <div
          role="tablist"
          aria-label="推演分支切换"
          className="go-segmented mt-1.5 inline-flex min-h-8 items-center rounded-lg p-0.5 text-[11px] any-pointer-coarse:min-h-9"
        >
          {activeSlide.branches.map((br) => {
            const selected = br.key === activeBranch.key;
            return (
              <button
                key={br.key}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => onSelectBranch(br.key)}
                className={[
                  'relative inline-flex min-h-7 items-center rounded-md px-3 font-medium transition any-pointer-coarse:min-h-8',
                  selected
                    ? BRANCH_ACTIVE_CLASS[br.tone]
                    : 'text-[var(--go-text-2)] hover:text-[var(--go-text-1)]',
                ].join(' ')}
              >
                <TouchTarget axis="vertical" />
                {br.labelZh}
              </button>
            );
          })}
        </div>
      )}

      {/* 棋理字幕 */}
      <p
        className="mt-1.5 line-clamp-3 px-0.5 text-[13px] leading-snug text-[var(--go-text-1)]"
        title={activeFrame.captionZh}
      >
        {activeFrame.captionZh}
      </p>

      {/* 逐步控制：上一步 · 进度格 · 主按钮 */}
      <div className="mt-1.5 flex items-center gap-1.5">
        <IconButton
          tone="light"
          size="md"
          disabled={clampedStep <= 1}
          onClick={() => onSelectStep(clampedStep - 1)}
          title="上一步 (←)"
          aria-label="上一步"
        >
          <StepBack className="h-4 w-4" />
        </IconButton>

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
                    'h-1.5 w-full rounded-full transition-colors',
                    isCurrent
                      ? 'bg-[var(--go-accent)]'
                      : isPast
                        ? BRANCH_PAST_BAR_CLASS[activeBranch.tone]
                        : 'bg-[var(--go-surface-3)] group-hover:bg-[var(--go-line-strong)]',
                  ].join(' ')}
                />
              </button>
            );
          })}
        </div>

        <Button variant="primary" size="sm" onClick={primary.onClick} className="px-3">
          {primary.label}
        </Button>
      </div>
    </div>
  );
};
