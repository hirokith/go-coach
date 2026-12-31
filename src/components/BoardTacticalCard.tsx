/**
 * 棋理秘籍悬牌（BoardTacticalCard）
 *
 * 与棋盘上的闪烁信标和 1..5 静态数字模拟一一联动：
 * - 双层描金乌木漆匣外框 + 四角古铜回纹榫卯；
 * - 顶部朱砂/翠玉方印 + 宋刻标题；
 * - 1..5 手顺列表采用带纵向细金脉络连线的棋谱卷轴与逼真黑白微缩云子序号章。
 */
import React from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  Swords,
  X,
  Zap,
} from 'lucide-react';
import { BLACK } from '../core/board19';
import { playUiTick } from '../core/gameSound';
import type { TacticalOverlayModel } from '../core/tacticalOverlay19';
import { resolveTacticalSaiTone, SaiSpiritFigure } from './SaiSpiritFigure';
import { CornerFiligree } from './ui/GameModalShell';
import { YiLingSigilIcon } from './ui/GoIcons';
import { Button, IconButton, TouchTarget } from './ui/TouchControls';

export interface BoardTacticalSlideNav {
  index: number;
  total: number;
  onSelectSlide: (idx: number) => void;
}

export interface BoardTacticalCardProps {
  model: TacticalOverlayModel;
  activeOptionId: string;
  highlightedStep: number | null;
  slideNav?: BoardTacticalSlideNav | null;
  isLiveMistakeReveal?: boolean;
  onSelectOption: (optionId: string) => void;
  onHighlightStep: (step: number | null) => void;
  onCommitMove?: (pt: number) => void;
  onUndoAndPlayBest?: (bestPt: number) => void;
  onAskCoachDetail?: () => void;
  onPracticeDrill?: () => void;
  onRetryDrill?: () => void;
  onNextDrill?: () => void;
  onClose: () => void;
}

const SOURCE_SEAL: Record<
  TacticalOverlayModel['source'],
  { label: string; className: string }
> = {
  hint: { label: '支招', className: 'go-seal-jade' },
  mistake_alert: { label: '警策', className: 'go-seal' },
  review_fact: { label: '透视', className: 'go-seal-gold' },
  drill_solution: { label: '正解', className: 'go-seal-jade' },
  demo: { label: '推演', className: 'go-seal-gold' },
};

export const BoardTacticalCard: React.FC<BoardTacticalCardProps> = ({
  model,
  activeOptionId,
  highlightedStep,
  slideNav,
  isLiveMistakeReveal = false,
  onSelectOption,
  onHighlightStep,
  onCommitMove,
  onUndoAndPlayBest,
  onAskCoachDetail,
  onPracticeDrill,
  onRetryDrill,
  onNextDrill,
  onClose,
}) => {
  const { t } = useTranslation();
  const activeOption =
    model.options.find((o) => o.id === activeOptionId) ?? model.options[0];
  if (!activeOption) return null;

  const seal = SOURCE_SEAL[model.source];
  const sealLabel =
    model.source === 'hint'
      ? t('tactical.sealHint')
      : model.source === 'mistake_alert'
        ? t('tactical.sealMistake')
        : model.source === 'review_fact'
          ? t('tactical.sealReview')
          : model.source === 'drill_solution'
            ? t('tactical.sealSolution')
            : t('tactical.sealDemo');
  const bestOption = model.options.find((o) => o.id === 'best') ?? model.options[0]!;
  const isBadBranch = activeOption.tone === 'bad';
  const saiCaptionZh =
    model.source === 'hint'
      ? t('tactical.captionHint')
      : model.source === 'drill_solution' || isLiveMistakeReveal
        ? t('tactical.captionSolution')
        : model.source === 'mistake_alert'
          ? t('tactical.captionMistake')
          : t('tactical.captionReview');
  const saiTone = resolveTacticalSaiTone(model.source, isLiveMistakeReveal);

  return (
    <aside
      role="region"
      aria-label={model.titleZh}
      className="go-lacquer-frame go-modal-unfold relative flex w-full max-w-[440px] flex-col gap-2 overflow-hidden rounded-lg p-3.5 text-[var(--go-text-1)] lg:max-h-full lg:min-h-0 lg:w-full lg:max-w-none"
    >
      <CornerFiligree />

      {/* 顶栏：方印 + 宋刻标题 + 多页切换 + 关闭 */}
      <div className="relative flex shrink-0 items-center justify-between gap-2 pb-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className={`${seal.className} shrink-0 px-2 py-0.5 text-xs font-bold`}>
            {sealLabel}
          </span>
          <h3 className="go-font-display truncate text-base font-bold text-[var(--go-text-1)]">
            {model.titleZh}
          </h3>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {slideNav && slideNav.total > 1 && (
            <div className="mr-1 flex items-center gap-0.5 rounded-md border border-[var(--go-line)] bg-[var(--go-surface-2)] px-1.5 py-0.5 text-xs tabular-nums text-[var(--go-text-2)]">
              <IconButton
                size="sm"
                disabled={slideNav.index <= 0}
                onClick={() => slideNav.onSelectSlide(Math.max(0, slideNav.index - 1))}
                aria-label={t('tactical.prevSlide')}
                className="h-6 w-6 rounded text-[var(--go-text-2)] hover:text-[var(--go-text-1)] disabled:opacity-35"
              >
                <ChevronLeft className="h-4 w-4" />
              </IconButton>
              <span className="px-1 font-medium">
                {slideNav.index + 1}/{slideNav.total}
              </span>
              <IconButton
                size="sm"
                disabled={slideNav.index >= slideNav.total - 1}
                onClick={() => slideNav.onSelectSlide(Math.min(slideNav.total - 1, slideNav.index + 1))}
                aria-label={t('tactical.nextSlide')}
                className="h-6 w-6 rounded text-[var(--go-text-2)] hover:text-[var(--go-text-1)] disabled:opacity-35"
              >
                <ChevronRight className="h-4 w-4" />
              </IconButton>
            </div>
          )}
          <IconButton
            size="sm"
            onClick={onClose}
            aria-label={t('tactical.close')}
            className="-mr-1 rounded-md text-[var(--go-text-3)] hover:text-[var(--go-text-1)]"
          >
            <X className="h-4 w-4" />
          </IconButton>
        </div>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute right-0 bottom-0 left-0 h-px"
          style={{
            background:
              'linear-gradient(90deg, var(--go-accent-border) 0%, transparent 100%)',
          }}
        />
      </div>

      <div className="flex min-h-0 max-h-[48dvh] flex-1 flex-col gap-2.5 overflow-y-auto pr-0.5 lg:max-h-none">
      {/* 窄屏卡片顶部漫画特写横幅（桌面端由右栏全高佐为大背景承载，零重复） */}
      <div className="lg:hidden">
        <SaiSpiritFigure variant="mobile_banner" tone={saiTone} />
      </div>

      {/* 一键切换令牌：候选推荐 / 正解与实战 */}
      {model.options.length > 1 && (
        <div
          role="tablist"
          aria-label={t('tactical.switchBranch')}
          className={[
            'grid gap-2',
            model.options.length === 2 ? 'grid-cols-2' : 'grid-cols-3',
          ].join(' ')}
        >
          {model.options.map((opt) => {
            const selected = opt.id === activeOption.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => {
                  playUiTick('switch');
                  onHighlightStep(null);
                  onSelectOption(opt.id);
                }}
                className={[
                  'go-font-display relative flex min-h-11 flex-col items-center justify-center rounded-md border px-2 py-1.5 text-center transition-all duration-150',
                  selected
                    ? opt.tone === 'bad'
                      ? 'border-rose-500/55 bg-[linear-gradient(180deg,rgba(225,29,72,0.28),rgba(136,19,55,0.22))] font-bold text-[var(--go-badge-rose-text)] shadow-[0_2px_0_rgba(108,12,42,0.65)]'
                      : 'border-[var(--go-accent-border)] bg-[linear-gradient(180deg,rgba(255,190,94,0.28),rgba(180,92,16,0.2))] font-bold text-[var(--go-accent-text)] shadow-[0_2px_0_rgba(120,56,10,0.65)]'
                    : 'border-[var(--go-line)] bg-[var(--go-surface-2)]/65 font-medium text-[var(--go-text-2)] shadow-[0_2px_0_rgba(0,0,0,0.28)] hover:border-[var(--go-accent-border)] hover:text-[var(--go-text-1)]',
                ].join(' ')}
              >
                <TouchTarget axis="vertical" />
                <span className="max-w-full truncate text-sm leading-tight font-bold">
                  {opt.tabLabelZh}
                </span>
                {opt.metaBadgeZh && (
                  <span
                    className={[
                      'mt-0.5 text-xs leading-tight font-normal tabular-nums',
                      opt.tone === 'bad'
                        ? 'text-[var(--go-badge-rose-text)]'
                        : opt.tone === 'good'
                          ? 'text-[var(--go-badge-emerald-text)]'
                          : 'text-[var(--go-text-3)]',
                    ].join(' ')}
                  >
                    {opt.metaBadgeZh}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* 核心解析阅读区：有完整三段式解析时合为单一清爽阅读块避免双层套盒重复 */}
      {model.explanation ? (
        <div
          className={[
            'space-y-2.5 rounded-lg border px-3.5 py-2.5',
            isBadBranch
              ? 'border-rose-500/35 bg-rose-500/10'
              : 'border-[var(--go-accent-border)]/45 bg-[var(--go-surface-2)]/65',
          ].join(' ')}
        >
          <div className="space-y-1">
            <div className="go-font-display text-xs font-bold text-[var(--go-accent-text)]">
              {saiCaptionZh}
            </div>
            <p className="go-font-display text-base leading-snug font-bold text-[var(--go-text-1)]">
              {model.explanation.summaryZh}
            </p>
            {isBadBranch && activeOption.headlineZh && (
              <p className="pt-0.5 text-[0.9375rem] leading-[1.6] text-[var(--go-badge-rose-text)] [text-wrap:pretty]">
                {activeOption.headlineZh}
              </p>
            )}
          </div>

          {model.explanation.whyPlayedBadZh.length > 0 && (
            <div className="space-y-1 border-t border-[var(--go-line)] pt-2">
              <div className="text-sm font-bold text-[var(--go-badge-rose-text)]">{t('tactical.whyBad')}</div>
              <ul className="list-disc space-y-1 pl-4 text-[0.9375rem] leading-[1.6] text-[var(--go-text-1)]/92 [text-wrap:pretty]">
                {model.explanation.whyPlayedBadZh.map((line, i) => (
                  <li key={`bad-${i}`}>{line}</li>
                ))}
              </ul>
            </div>
          )}

          {model.explanation.whyBestGoodZh.length > 0 && (
            <div className="space-y-1 border-t border-[var(--go-line)] pt-2">
              <div className="text-sm font-bold text-[var(--go-badge-emerald-text)]">{t('tactical.whyGood')}</div>
              <ul className="list-disc space-y-1 pl-4 text-[0.9375rem] leading-[1.6] text-[var(--go-text-1)]/92 [text-wrap:pretty]">
                {model.explanation.whyBestGoodZh.map((line, i) => (
                  <li key={`good-${i}`}>{line}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="rounded-r-md border-l-[3px] border-[var(--go-accent)] bg-[var(--go-accent-soft)] py-2 pr-3 pl-3 text-sm leading-[1.6] font-medium text-[var(--go-accent-text)] [text-wrap:pretty]">
            <span className="font-bold">{t('tactical.takeaway')}</span>
            {model.explanation.takeawayZh}
          </div>
        </div>
      ) : (
        <div
          className={[
            'rounded-lg border px-3.5 py-2.5',
            isBadBranch
              ? 'border-rose-500/35 bg-rose-500/12 text-[var(--go-text-1)]'
              : 'border-[var(--go-line)] bg-[var(--go-surface-2)]/70 text-[var(--go-text-1)]',
          ].join(' ')}
        >
          <div className="go-font-display mb-1 text-xs font-bold text-[var(--go-accent-text)]">
            {saiCaptionZh}
          </div>
          <p className="text-[0.9375rem] leading-[1.65] [text-wrap:pretty]">
            {activeOption.headlineZh}
          </p>
        </div>
      )}

      {/* 1..5 纵向细金脉络手顺卷轴 */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between px-0.5 text-xs text-[var(--go-text-3)]">
          <span className="go-font-display font-medium">{t('tactical.sequenceLabel')}</span>
          {activeOption.allCapturedPoints.length > 0 && (
            <span className="go-seal px-2 py-0.5 text-xs font-bold">
              {t('tactical.capturedCount', { n: activeOption.allCapturedPoints.length })}
            </span>
          )}
        </div>
        <div className="flex flex-col gap-1.5">
          {activeOption.steps.map((s, idx) => {
            const isActive = highlightedStep === s.step;
            const isBlack = s.color === BLACK;
            const totalSteps = activeOption.steps.length;
            const isFirst = idx === 0;
            const isLast = idx === totalSteps - 1;
            return (
              <button
                key={`${activeOption.id}-${s.step}-${s.pt}`}
                type="button"
                onMouseEnter={() => onHighlightStep(s.step)}
                onMouseLeave={() => onHighlightStep(null)}
                onClick={() => onHighlightStep(isActive ? null : s.step)}
                className={[
                  'relative flex min-h-9 w-full items-start gap-2.5 rounded-lg border px-2.5 py-1.5 text-left text-sm transition-all',
                  isActive
                    ? 'border-[var(--go-accent-border)] bg-[var(--go-accent-soft)] text-[var(--go-text-1)]'
                    : 'border-transparent bg-transparent text-[var(--go-text-2)] hover:border-[var(--go-line)] hover:bg-[var(--go-surface-2)]/55 hover:text-[var(--go-text-1)]',
                ].join(' ')}
              >
                <TouchTarget axis="vertical" />
                <span className="relative flex w-6 shrink-0 justify-center self-stretch">
                  {totalSteps > 1 && (
                    <span
                      aria-hidden="true"
                      className={[
                        'pointer-events-none absolute left-1/2 w-px -translate-x-1/2 bg-[var(--go-accent-border)]/55',
                        isFirst
                          ? 'top-[12px] bottom-[-10px]'
                          : isLast
                            ? 'top-[-10px] h-[22px]'
                            : 'top-[-10px] bottom-[-10px]',
                      ].join(' ')}
                    />
                  )}
                  <span
                    className={[
                      'relative z-10 grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs leading-none font-extrabold tabular-nums shadow-[0_2px_4px_rgba(0,0,0,0.45)]',
                      isBlack
                        ? 'bg-[radial-gradient(circle_at_35%_30%,#6b7280,#18181b_55%,#050507)] text-white ring-1 ring-white/25'
                        : 'bg-[radial-gradient(circle_at_35%_30%,#ffffff,#f3efe6_62%,#c2baaa)] text-stone-950 ring-1 ring-stone-400/50',
                    ].join(' ')}
                  >
                    {s.step}
                  </span>
                </span>
                <span className="min-w-0 flex-1 leading-6">
                  <span className="go-font-display mr-1.5 font-bold text-[var(--go-text-1)] tabular-nums">
                    {s.coord}
                  </span>
                  {s.badgeZh && (
                    <span className="go-seal-gold mr-1.5 inline-flex items-center rounded px-1.5 py-0.5 align-middle text-xs leading-none font-bold -translate-y-[1px]">
                      {s.badgeZh}
                    </span>
                  )}
                  <span>{s.summaryZh}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
      </div>

      {/* 底部场景化立体器物动作键 */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-[var(--go-line)] pt-2.5">
        {model.source === 'hint' && activeOption.canCommitMove && onCommitMove && (
          <Button
            variant="primary"
            size="sm"
            onClick={() => onCommitMove(activeOption.anchorPt)}
            className="flex-1 gap-1 whitespace-nowrap"
          >
            <Zap className="h-3.5 w-3.5" />
            <span>{t('tactical.playMove', { coord: activeOption.anchorCoord })}</span>
          </Button>
        )}

        {model.source === 'mistake_alert' && onUndoAndPlayBest && (
          <Button
            variant="emerald"
            size="sm"
            onClick={() => onUndoAndPlayBest(bestOption.anchorPt)}
            className="flex-1 gap-1 whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>{t('tactical.undoAndPlayBest', { coord: bestOption.anchorCoord })}</span>
          </Button>
        )}

        {model.source === 'mistake_alert' && isLiveMistakeReveal && onRetryDrill && (
          <Button variant="secondary" size="sm" onClick={onRetryDrill} className="gap-1 whitespace-nowrap">
            <RotateCcw className="h-3.5 w-3.5" />
            <span>{t('tactical.tryAgain')}</span>
          </Button>
        )}

        {((model.source === 'mistake_alert' && !isLiveMistakeReveal) ||
          model.source === 'review_fact') &&
          onPracticeDrill && (
            <Button
              variant="secondary"
              size="sm"
              onClick={onPracticeDrill}
              className="gap-1 whitespace-nowrap"
            >
              <Swords className="h-3.5 w-3.5 text-[var(--go-accent)]" />
              <span>{model.source === 'mistake_alert' ? t('tactical.addToDrill') : t('tactical.practiceMove')}</span>
            </Button>
          )}

        {model.source === 'drill_solution' && (
          <>
            {onRetryDrill && (
              <Button variant="secondary" size="sm" onClick={onRetryDrill} className="gap-1">
                <RotateCcw className="h-3.5 w-3.5" />
                <span>{t('tactical.retry')}</span>
              </Button>
            )}
            {onNextDrill && (
              <Button
                variant="primary"
                size="sm"
                onClick={onNextDrill}
                className="flex-1 gap-1"
              >
                <span>{t('tactical.nextDrill')}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            )}
          </>
        )}

        {onAskCoachDetail && model.source !== 'drill_solution' && model.source !== 'demo' && (
          <Button
            variant="warm"
            size="sm"
            onClick={onAskCoachDetail}
            className="gap-1 whitespace-nowrap"
          >
            <YiLingSigilIcon className="h-4 w-4 shrink-0" />
            <span>{t('tactical.askCoach')}</span>
          </Button>
        )}

        {model.source === 'demo' && (
          <Button
            variant="secondary"
            size="sm"
            onClick={onClose}
            className="flex-1 whitespace-nowrap"
          >
            {t('tactical.closeDemo')}
          </Button>
        )}

        {model.source === 'mistake_alert' && (
          <Button variant="ghost" size="sm" onClick={onClose} className="ml-auto whitespace-nowrap">
            {isLiveMistakeReveal ? t('tactical.keepOriginal') : t('tactical.continueBtn')}
          </Button>
        )}
      </div>
    </aside>
  );
};
