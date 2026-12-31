/**
 * 游客本地数据导入确认弹窗（GuestImportModal）
 *
 * 防止共用 iPad / 电脑时将他人游客棋谱静默并入当前登录账号。
 */
import React from 'react';
import { useTranslation } from 'react-i18next';
import { CloudUpload, ShieldAlert } from 'lucide-react';
import type { GuestLocalSummary } from '../../shared/sync';
import { GameModalShell } from './ui/GameModalShell';
import { Button } from './ui/TouchControls';

export interface GuestImportModalProps {
  open: boolean;
  summary: GuestLocalSummary | null;
  accountEmail: string | null;
  busy?: boolean;
  onConfirmImport: () => void;
  onSkip: () => void;
}

export const GuestImportModal: React.FC<GuestImportModalProps> = ({
  open,
  summary,
  accountEmail,
  busy = false,
  onConfirmImport,
  onSkip,
}) => {
  const { t } = useTranslation();
  if (!summary) return null;

  return (
    <GameModalShell
      open={open}
      onClose={onSkip}
      badgeZh={t('guestImport.badge')}
      title={t('guestImport.title')}
      icon={<CloudUpload className="h-4 w-4" />}
      ariaLabel={t('guestImport.title')}
    >
      <div className="space-y-4 px-6 py-4 text-sm">
        <div className="flex items-start gap-2.5 rounded-lg border border-[var(--go-accent-border)]/50 bg-[var(--go-accent-soft)] px-3.5 py-3 text-xs leading-relaxed text-[var(--go-text-1)]">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[var(--go-accent)]" />
          <p>
            {(() => {
              const emailLabel = accountEmail ?? t('guestImport.currentAccount');
              const parts = t('guestImport.desc', { email: '__EMAIL__' }).split('__EMAIL__');
              return (
                <>
                  {parts[0]}
                  <strong className="font-semibold text-[var(--go-text-1)]">{emailLabel}</strong>
                  {parts[1] ?? ''}
                </>
              );
            })()}
          </p>
        </div>

        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-lg border border-[var(--go-line)] bg-[var(--go-surface-2)]/80 px-2 py-2.5">
            <div className="go-font-display text-lg font-bold text-[var(--go-text-1)] tabular-nums">
              {summary.gameCount}
            </div>
            <div className="text-[11px] text-[var(--go-text-3)]">{t('guestImport.games')}</div>
          </div>
          <div className="rounded-lg border border-[var(--go-line)] bg-[var(--go-surface-2)]/80 px-2 py-2.5">
            <div className="go-font-display text-lg font-bold text-[var(--go-text-1)] tabular-nums">
              {summary.mistakeCount}
            </div>
            <div className="text-[11px] text-[var(--go-text-3)]">{t('guestImport.mistakes')}</div>
          </div>
          <div className="rounded-lg border border-[var(--go-line)] bg-[var(--go-surface-2)]/80 px-2 py-2.5">
            <div className="go-font-display text-lg font-bold text-[var(--go-text-1)] tabular-nums">
              {summary.playedCount}
            </div>
            <div className="text-[11px] text-[var(--go-text-3)]">{t('guestImport.played')}</div>
          </div>
        </div>

        <div className="flex flex-col gap-2 pt-1 sm:flex-row-reverse">
          <Button
            variant="primary"
            size="md"
            disabled={busy}
            onClick={onConfirmImport}
            className="flex-1 justify-center"
          >
            {busy ? t('guestImport.importing') : t('guestImport.confirm')}
          </Button>
          <Button
            variant="secondary"
            size="md"
            disabled={busy}
            onClick={onSkip}
            className="flex-1 justify-center"
          >
            {t('guestImport.skip')}
          </Button>
        </div>
      </div>
    </GameModalShell>
  );
};
