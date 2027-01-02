/**
 * 管理员问题反馈处理清单面板（复用 AccountModal，仅 role === 'admin' 可见）
 *
 * 安全原则：
 * - 所有用户提交描述一律通过 React 纯文本节点渲染，严禁 dangerouslySetInnerHTML；
 * - 列表不携带图片二进制；点击进入详情后按需通过带凭证 fetch + ObjectURL 私有读取大图。
 */
import type React from 'react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowLeft,
  Image as ImageIcon,
  Maximize2,
  Minimize2,
  RefreshCw,
} from 'lucide-react';
import { FEEDBACK_STATUSES, type FeedbackStatus } from '../../shared/feedback';
import type { FeedbackFilterStatus, UseAdminFeedbackResult } from '../hooks/useAdminFeedback';
import { useAppLocale } from '../i18n';
import { Button } from './ui/TouchControls';

export interface AdminFeedbackPanelProps {
  feedback: UseAdminFeedbackResult;
}

const STATUS_BADGE_CLASS: Record<FeedbackStatus, string> = {
  open: 'border-amber-400/45 bg-amber-500/15 text-[var(--go-accent-text)]',
  in_progress: 'border-sky-400/45 bg-sky-500/15 text-[var(--go-badge-sky-text)]',
  resolved: 'border-emerald-400/45 bg-emerald-500/15 text-[var(--go-badge-emerald-text)]',
};

function statusLabelKey(status: FeedbackStatus): 'adminFeedback.statusOpen' | 'adminFeedback.statusInProgress' | 'adminFeedback.statusResolved' {
  if (status === 'in_progress') return 'adminFeedback.statusInProgress';
  if (status === 'resolved') return 'adminFeedback.statusResolved';
  return 'adminFeedback.statusOpen';
}

export const AdminFeedbackPanel: React.FC<AdminFeedbackPanelProps> = ({ feedback }) => {
  const { t } = useTranslation();
  const locale = useAppLocale();
  const [expandedImage, setExpandedImage] = useState(false);

  const formatTime = (ms: number) =>
    new Date(ms).toLocaleString(locale, {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });

  if (feedback.selectedId) {
    const report = feedback.detail;
    return (
      <div className="space-y-3.5 text-xs" data-testid="admin-feedback-detail">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button
            variant="ghost"
            size="xs"
            onClick={() => {
              setExpandedImage(false);
              feedback.closeDetail();
            }}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{t('adminFeedback.backToList')}</span>
          </Button>
          {report && (
            <span className="font-mono text-xs font-bold text-[var(--go-accent-text)]">
              {report.reportCode}
            </span>
          )}
        </div>

        {feedback.detailLoading && (
          <p className="py-6 text-center text-[var(--go-text-3)]">{t('adminFeedback.loading')}</p>
        )}

        {feedback.detailError && (
          <p role="alert" className="rounded border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-[var(--go-badge-rose-text)]">
            {feedback.detailError}
          </p>
        )}

        {report && (
          <div className="space-y-3">
            {/* 状态切换栏 */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--go-line)] bg-[var(--go-surface-2)]/65 px-3 py-2.5">
              <span className={`rounded-full border px-2.5 py-0.5 font-semibold ${STATUS_BADGE_CLASS[report.status]}`}>
                {t(statusLabelKey(report.status))}
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {FEEDBACK_STATUSES.map((st) => {
                  const active = report.status === st;
                  return (
                    <Button
                      key={st}
                      variant={active ? 'warm' : 'secondary'}
                      size="xs"
                      disabled={feedback.updatingStatus || active}
                      onClick={() => void feedback.updateStatus(report.id, st)}
                    >
                      {t(statusLabelKey(st))}
                    </Button>
                  );
                })}
              </div>
            </div>

            {/* 描述正文（纯文本渲染） */}
            <div className="space-y-1 rounded-lg border border-[var(--go-line)] bg-[var(--go-surface-2)]/55 p-3">
              <div className="go-font-display font-semibold text-[var(--go-text-2)]">
                {t('adminFeedback.description')}
              </div>
              {report.description ? (
                <p
                  data-testid="admin-feedback-description"
                  className="text-sm leading-relaxed break-words whitespace-pre-wrap text-[var(--go-text-1)]"
                >
                  {report.description}
                </p>
              ) : (
                <p className="text-[var(--go-text-3)]">{t('adminFeedback.noDescription')}</p>
              )}
            </div>

            {/* 私有截图按需展示 */}
            <div className="space-y-2 rounded-lg border border-[var(--go-line)] bg-[var(--go-surface-2)]/55 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="go-font-display font-semibold text-[var(--go-text-2)]">
                  {t('adminFeedback.screenshotTitle')}
                </span>
                {feedback.screenshotState === 'ready' && feedback.screenshotUrl && (
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => setExpandedImage((v) => !v)}
                  >
                    {expandedImage ? (
                      <>
                        <Minimize2 className="h-3 w-3" />
                        <span>{t('adminFeedback.closePreview')}</span>
                      </>
                    ) : (
                      <>
                        <Maximize2 className="h-3 w-3" />
                        <span>{t('adminFeedback.viewFullImage')}</span>
                      </>
                    )}
                  </Button>
                )}
              </div>

              {feedback.screenshotState === 'loading' && (
                <p className="py-4 text-center text-[var(--go-text-3)]">
                  {t('adminFeedback.screenshotLoading')}
                </p>
              )}
              {feedback.screenshotState === 'ready' && feedback.screenshotUrl && (
                <div className="overflow-auto rounded border border-[var(--go-line)] bg-black/30 p-2">
                  <button
                    type="button"
                    onClick={() => setExpandedImage((v) => !v)}
                    aria-label={
                      expandedImage
                        ? t('adminFeedback.closePreview')
                        : t('adminFeedback.viewFullImage')
                    }
                    className="block w-full focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--go-accent-border)]"
                  >
                    <img
                      src={feedback.screenshotUrl}
                      alt={t('adminFeedback.screenshotTitle')}
                      className={[
                        'mx-auto rounded object-contain',
                        expandedImage
                          ? 'max-h-[70dvh] w-full cursor-zoom-out'
                          : 'max-h-56 w-auto max-w-full cursor-zoom-in',
                      ].join(' ')}
                    />
                  </button>
                </div>
              )}
              {feedback.screenshotState === 'error' && (
                <p className="text-[var(--go-badge-rose-text)]">
                  {t('adminFeedback.screenshotLoadFail')}
                </p>
              )}
              {feedback.screenshotState === 'missing' && (
                <p className="text-[var(--go-text-3)]">{t('adminFeedback.screenshotCleaned')}</p>
              )}
              {feedback.screenshotState === 'idle' && !report.hasScreenshot && (
                <p className="text-[var(--go-text-3)]">
                  {report.screenshotCleaned
                    ? t('adminFeedback.screenshotCleaned')
                    : t('adminFeedback.screenshotNone')}
                </p>
              )}
            </div>

            {/* 来源与环境元数据 */}
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg border border-[var(--go-line)] bg-[var(--go-surface-2)]/50 p-3 sm:grid-cols-3">
              <div>
                <dt className="text-[11px] text-[var(--go-text-3)]">{t('adminFeedback.source')}</dt>
                <dd className="mt-0.5 text-[var(--go-text-1)]">
                  {t(`feedback.views.${report.context.view}`)}
                  {report.context.submode !== 'none'
                    ? ` · ${t(`feedback.submodes.${report.context.submode}`)}`
                    : ''}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] text-[var(--go-text-3)]">{t('adminFeedback.move')}</dt>
                <dd className="mt-0.5 text-[var(--go-text-1)] tabular-nums">
                  {report.context.move}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] text-[var(--go-text-3)]">{t('adminFeedback.device')}</dt>
                <dd className="mt-0.5 text-[var(--go-text-1)]">
                  {report.context.device} · {report.context.appMode}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] text-[var(--go-text-3)]">{t('adminFeedback.locale')}</dt>
                <dd className="mt-0.5 text-[var(--go-text-1)]">{report.context.locale}</dd>
              </div>
              <div>
                <dt className="text-[11px] text-[var(--go-text-3)]">{t('adminFeedback.build')}</dt>
                <dd className="mt-0.5 font-mono text-[var(--go-text-1)]">{report.context.build}</dd>
              </div>
              <div>
                <dt className="text-[11px] text-[var(--go-text-3)]">{t('adminFeedback.captureMode')}</dt>
                <dd className="mt-0.5 text-[var(--go-text-1)]">
                  {t(`feedback.captureModes.${report.context.captureMode}`)}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] text-[var(--go-text-3)]">{t('adminFeedback.createdAt')}</dt>
                <dd className="mt-0.5 text-[var(--go-text-1)] tabular-nums">
                  {formatTime(report.createdAt)}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] text-[var(--go-text-3)]">{t('adminFeedback.updatedAt')}</dt>
                <dd className="mt-0.5 text-[var(--go-text-1)] tabular-nums">
                  {formatTime(report.updatedAt)}
                </dd>
              </div>
            </dl>
          </div>
        )}
      </div>
    );
  }

  const filterOptions: Array<{ value: FeedbackFilterStatus; label: string; count: number }> = [
    { value: 'all', label: t('adminFeedback.filterAll'), count: feedback.counts.all },
    { value: 'open', label: t('adminFeedback.statusOpen'), count: feedback.counts.open },
    {
      value: 'in_progress',
      label: t('adminFeedback.statusInProgress'),
      count: feedback.counts.in_progress,
    },
    { value: 'resolved', label: t('adminFeedback.statusResolved'), count: feedback.counts.resolved },
  ];

  return (
    <div className="space-y-3 text-xs" data-testid="admin-feedback-list">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {filterOptions.map((opt) => {
            const active = feedback.statusFilter === opt.value;
            return (
              <Button
                key={opt.value}
                variant={active ? 'warm' : 'secondary'}
                size="xs"
                onClick={() => void feedback.loadList({ status: opt.value, reset: true })}
              >
                <span>{opt.label}</span>
                <span className="tabular-nums opacity-80">{opt.count}</span>
              </Button>
            );
          })}
        </div>
        <Button
          variant="ghost"
          size="xs"
          disabled={feedback.listLoading}
          onClick={() => void feedback.loadList({ status: feedback.statusFilter, reset: true })}
        >
          <RefreshCw className={`h-3 w-3 ${feedback.listLoading ? 'animate-spin' : ''}`} />
          <span>{t('adminFeedback.refresh')}</span>
        </Button>
      </div>

      {feedback.listError && (
        <p role="alert" className="rounded border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-[var(--go-badge-rose-text)]">
          {feedback.listError}
        </p>
      )}

      {feedback.listLoading && feedback.items.length === 0 ? (
        <p className="py-6 text-center text-[var(--go-text-3)]">{t('adminFeedback.loading')}</p>
      ) : feedback.items.length === 0 ? (
        <p className="rounded-lg border border-[var(--go-line)] bg-[var(--go-surface-2)]/40 py-6 text-center text-[var(--go-text-3)]">
          {t('adminFeedback.empty')}
        </p>
      ) : (
        <ul className="max-h-80 space-y-2 overflow-y-auto pr-1">
          {feedback.items.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => void feedback.openDetail(item.id)}
                className="flex w-full flex-col gap-1.5 rounded-lg border border-[var(--go-line)] bg-[var(--go-surface-2)]/60 px-3 py-2.5 text-left transition hover:border-[var(--go-accent-border)] hover:bg-[var(--go-surface-2)]/90"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold text-[var(--go-text-1)]">
                      {item.reportCode}
                    </span>
                    <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${STATUS_BADGE_CLASS[item.status]}`}>
                      {t(statusLabelKey(item.status))}
                    </span>
                    {item.hasScreenshot && (
                      <span className="inline-flex items-center gap-0.5 rounded bg-[var(--go-surface-1)] px-1.5 py-0.5 text-[10px] text-[var(--go-text-2)]">
                        <ImageIcon className="h-2.5 w-2.5 text-[var(--go-accent)]" />
                        <span>{t('adminFeedback.hasScreenshotBadge')}</span>
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] text-[var(--go-text-3)] tabular-nums">
                    {formatTime(item.createdAt)}
                  </span>
                </div>
                <p className="line-clamp-2 text-[var(--go-text-2)]">
                  {item.descriptionPreview || t('adminFeedback.noDescription')}
                </p>
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--go-text-3)]">
                  <span>{t(`feedback.views.${item.view}`)}</span>
                  {item.moveNum > 0 && (
                    <span className="tabular-nums">
                      {t('adminFeedback.moveBadge', { n: item.moveNum })}
                    </span>
                  )}
                  <span>{item.device}</span>
                  <span>{item.locale}</span>
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}

      {feedback.hasMore && (
        <div className="flex justify-center pt-1">
          <Button
            variant="secondary"
            size="xs"
            disabled={feedback.listLoading}
            onClick={() => void feedback.loadMore()}
          >
            {feedback.listLoading ? t('adminFeedback.loading') : t('adminFeedback.loadMore')}
          </Button>
        </div>
      )}
    </div>
  );
};
