/**
 * 问题反馈弹窗（FeedbackModal）
 *
 * - 统一使用 GameModalShell 乌木漆匣壳，整个容器标 `data-feedback-exclude="true"` 确保永不入镜；
 * - 展示自动截屏/手动选图预览，支持移除、替换图片、仅图/仅文字提交（不接受空白）；
 * - 失败/断网时保留全部当次草稿与幂等编号，支持原位重试；
 * - 成功后展示可复制的反馈编号。
 */
import type React from 'react';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  ImagePlus,
  MessageSquareWarning,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import {
  type FeedbackContext,
  MAX_FEEDBACK_DESCRIPTION_CHARS,
} from '../../shared/feedback';
import type { FeedbackCaptureStatus, SubmittedFeedbackSummary } from '../hooks/useFeedback';
import type { CapturedScreenshot } from '../platform/feedbackCapture';
import { GameModalShell } from './ui/GameModalShell';
import { Button } from './ui/TouchControls';

export interface FeedbackModalProps {
  open: boolean;
  captureStatus: FeedbackCaptureStatus;
  screenshot: CapturedScreenshot | null;
  previewUrl: string | null;
  description: string;
  imageError: string | null;
  context: FeedbackContext | null;
  submitting: boolean;
  replacingImage?: boolean;
  submitError: string | null;
  submittedReport: SubmittedFeedbackSummary | null;
  onClose: () => void;
  onChangeDescription: (next: string) => void;
  onRemoveScreenshot: () => void;
  onReplaceScreenshot: (file: File) => void;
  onSubmit: () => void;
}

export const FeedbackModal: React.FC<FeedbackModalProps> = ({
  open,
  captureStatus,
  screenshot,
  previewUrl,
  description,
  imageError,
  context,
  submitting,
  replacingImage = false,
  submitError,
  submittedReport,
  onClose,
  onChangeDescription,
  onRemoveScreenshot,
  onReplaceScreenshot,
  onSubmit,
}) => {
  const { t } = useTranslation();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  const trimmedLen = Array.from(description.trim()).length;
  const charCount = Array.from(description).length;
  const canSubmit = !submitting && !replacingImage && (trimmedLen > 0 || Boolean(screenshot));

  const handleCopyCode = async () => {
    if (!submittedReport?.reportCode) return;
    try {
      await navigator.clipboard.writeText(submittedReport.reportCode);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      // ignore clipboard restrictions
    }
  };

  return (
    <div data-feedback-exclude="true">
      <GameModalShell
        open={open}
        onClose={onClose}
        badgeZh={t('feedback.badge')}
        title={t('feedback.title')}
        icon={<MessageSquareWarning className="h-4 w-4" />}
        maxWidthClass="max-w-lg"
        ariaLabel={t('feedback.title')}
      >
        <div className="space-y-4 overflow-y-auto px-6 py-4 text-sm">
          {submittedReport ? (
            <div className="space-y-4 py-2 text-center" data-testid="feedback-success-panel">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-emerald-400/45 bg-emerald-500/15 text-emerald-400">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <div className="space-y-1">
                <h4 className="go-font-display text-lg font-bold text-[var(--go-text-1)]">
                  {t('feedback.successTitle')}
                </h4>
                <p className="text-xs leading-relaxed text-[var(--go-text-2)]">
                  {t('feedback.successDesc')}
                </p>
              </div>
              <div className="mx-auto max-w-xs rounded-lg border border-[var(--go-accent-border)]/60 bg-[var(--go-surface-2)]/80 px-4 py-3">
                <div className="text-[11px] text-[var(--go-text-3)]">
                  {t('feedback.reportCodeLabel')}
                </div>
                <div
                  data-testid="feedback-report-code"
                  className="mt-1 font-mono text-base font-bold tracking-wider text-[var(--go-accent-text)] select-all"
                >
                  {submittedReport.reportCode}
                </div>
                <Button
                  variant="secondary"
                  size="xs"
                  className="mt-2.5"
                  onClick={() => void handleCopyCode()}
                >
                  {copiedCode ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  <span>{copiedCode ? t('feedback.copied') : t('feedback.copyCode')}</span>
                </Button>
              </div>
              <div className="pt-1">
                <Button
                  variant="primary"
                  size="md"
                  className="min-w-28 justify-center"
                  onClick={() => {
                    setCopiedCode(false);
                    onClose();
                  }}
                >
                  {t('feedback.doneBtn')}
                </Button>
              </div>
            </div>
          ) : (
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                if (canSubmit) onSubmit();
              }}
            >
              {captureStatus === 'skipped_sensitive' && (
                <div
                  role="status"
                  className="flex items-start gap-2 rounded-lg border border-[var(--go-accent-border)]/55 bg-[var(--go-accent-soft)] px-3 py-2 text-xs leading-relaxed text-[var(--go-accent-text)]"
                >
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{t('feedback.captureSensitiveNotice')}</span>
                </div>
              )}

              {captureStatus === 'failed' && !screenshot && (
                <div
                  role="status"
                  className="flex items-start gap-2 rounded-lg border border-amber-400/45 bg-amber-500/12 px-3 py-2 text-xs leading-relaxed text-amber-200"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                  <span>{t('feedback.captureFailedNotice')}</span>
                </div>
              )}

              {/* 截图预览与手动选图替换 */}
              <div className="space-y-2">
                {previewUrl && screenshot ? (
                  <div className="overflow-hidden rounded-lg border border-[var(--go-line-strong)] bg-[var(--go-surface-2)]/70">
                    <div className="flex max-h-52 items-center justify-center bg-black/25 p-2">
                      <img
                        src={previewUrl}
                        alt={t('feedback.previewAlt')}
                        className="max-h-48 w-auto max-w-full rounded object-contain"
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--go-line)] px-3 py-2 text-xs">
                      <span className="text-[var(--go-text-3)] tabular-nums">
                        {t('feedback.imageMeta', {
                          kb: Math.max(1, Math.round(screenshot.byteLength / 1024)),
                          w: screenshot.width,
                          h: screenshot.height,
                        })}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          variant="secondary"
                          size="xs"
                          disabled={submitting || replacingImage}
                          onClick={() => fileInputRef.current?.click()}
                        >
                          <ImagePlus className="h-3 w-3" />
                          <span>{t('feedback.replaceImage')}</span>
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          disabled={submitting || replacingImage}
                          onClick={onRemoveScreenshot}
                        >
                          <Trash2 className="h-3 w-3" />
                          <span>{t('feedback.removeScreenshot')}</span>
                        </Button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-3 rounded-lg border border-dashed border-[var(--go-line-strong)] bg-[var(--go-surface-2)]/50 px-3.5 py-3">
                    <span className="text-xs text-[var(--go-text-3)]">
                      {t('feedback.captureModes.none')}
                    </span>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={submitting || replacingImage}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <ImagePlus className="h-3.5 w-3.5" />
                      <span>{t('feedback.addImage')}</span>
                    </Button>
                  </div>
                )}

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) onReplaceScreenshot(file);
                    e.target.value = '';
                  }}
                />

                {imageError && (
                  <p role="alert" className="text-xs text-[var(--go-badge-rose-text)]">
                    {imageError}
                  </p>
                )}
              </div>

              {/* 问题描述 */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="go-feedback-description"
                    className="go-font-display text-xs font-semibold text-[var(--go-text-2)]"
                  >
                    {t('feedback.descriptionLabel')}
                  </label>
                  <span className="text-[11px] text-[var(--go-text-3)] tabular-nums">
                    {t('feedback.charCount', {
                      count: charCount,
                      max: MAX_FEEDBACK_DESCRIPTION_CHARS,
                    })}
                  </span>
                </div>
                <textarea
                  id="go-feedback-description"
                  rows={4}
                  maxLength={MAX_FEEDBACK_DESCRIPTION_CHARS}
                  value={description}
                  disabled={submitting}
                  onChange={(e) => onChangeDescription(e.target.value)}
                  placeholder={t('feedback.descriptionPlaceholder')}
                  className="go-input w-full resize-y rounded-md px-3 py-2 text-sm leading-relaxed"
                />
              </div>

              {/* 安全闭集上下文摘要 */}
              {context && (
                <div className="space-y-1.5 rounded-lg border border-[var(--go-line)] bg-[var(--go-surface-2)]/55 px-3 py-2 text-[11px] text-[var(--go-text-3)]">
                  <div className="font-medium text-[var(--go-text-2)]">
                    {t('feedback.contextLabel')}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded bg-[var(--go-surface-1)] px-1.5 py-0.5 text-[var(--go-text-2)]">
                      {t(`feedback.views.${context.view}`)}
                    </span>
                    {context.submode !== 'none' && (
                      <span className="rounded bg-[var(--go-surface-1)] px-1.5 py-0.5 text-[var(--go-text-2)]">
                        {t(`feedback.submodes.${context.submode}`)}
                      </span>
                    )}
                    {context.move > 0 && (
                      <span className="rounded bg-[var(--go-surface-1)] px-1.5 py-0.5 text-[var(--go-text-2)] tabular-nums">
                        {t('common.moveNumber', { n: context.move })}
                      </span>
                    )}
                    <span className="rounded bg-[var(--go-surface-1)] px-1.5 py-0.5 font-mono text-[var(--go-text-3)]">
                      {context.build}
                    </span>
                  </div>
                  <p className="leading-relaxed">{t('feedback.contextPrivacyNote')}</p>
                </div>
              )}

              {submitError && (
                <p role="alert" className="text-xs text-[var(--go-badge-rose-text)]">
                  {submitError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 border-t border-[var(--go-line)] pt-3">
                <Button type="button" variant="ghost" size="sm" onClick={onClose}>
                  {t('common.cancel')}
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  disabled={!canSubmit}
                >
                  {submitting
                    ? t('feedback.submittingBtn')
                    : submitError
                      ? t('feedback.retryBtn')
                      : t('feedback.submitBtn')}
                </Button>
              </div>
            </form>
          )}
        </div>
      </GameModalShell>
    </div>
  );
};
