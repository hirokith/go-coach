/**
 * 游客本地数据导入确认弹窗（GuestImportModal）
 *
 * 防止共用 iPad / 电脑时将他人游客棋谱静默并入当前登录账号。
 */
import React from 'react';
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
  if (!summary) return null;

  return (
    <GameModalShell
      open={open}
      onClose={onSkip}
      badgeZh="同步"
      title="发现本机游客记录"
      icon={<CloudUpload className="h-4 w-4" />}
      ariaLabel="发现本机游客记录"
    >
      <div className="space-y-4 px-6 py-4 text-sm">
        <div className="flex items-start gap-2.5 rounded-lg border border-[var(--go-accent-border)]/50 bg-[var(--go-accent-soft)] px-3.5 py-3 text-xs leading-relaxed text-[var(--go-text-1)]">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[var(--go-accent)]" />
          <p>
            检测到当前设备上存在未归属的本地对局记录。为避免共用设备误合并，请确认是否将它们导入账号{' '}
            <span className="font-semibold text-[var(--go-accent-text)]">
              {accountEmail ?? '当前账号'}
            </span>
            ：
          </p>
        </div>

        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-lg border border-[var(--go-line)] bg-[var(--go-surface-2)]/80 px-2 py-2.5">
            <div className="go-font-display text-lg font-bold text-[var(--go-text-1)] tabular-nums">
              {summary.gameCount}
            </div>
            <div className="text-[11px] text-[var(--go-text-3)]">本机对局</div>
          </div>
          <div className="rounded-lg border border-[var(--go-line)] bg-[var(--go-surface-2)]/80 px-2 py-2.5">
            <div className="go-font-display text-lg font-bold text-[var(--go-text-1)] tabular-nums">
              {summary.mistakeCount}
            </div>
            <div className="text-[11px] text-[var(--go-text-3)]">错题记录</div>
          </div>
          <div className="rounded-lg border border-[var(--go-line)] bg-[var(--go-surface-2)]/80 px-2 py-2.5">
            <div className="go-font-display text-lg font-bold text-[var(--go-text-1)] tabular-nums">
              {summary.playedCount}
            </div>
            <div className="text-[11px] text-[var(--go-text-3)]">胜负局数</div>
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
            {busy ? '正在导入合并…' : '导入并合并到当前账号'}
          </Button>
          <Button
            variant="secondary"
            size="md"
            disabled={busy}
            onClick={onSkip}
            className="flex-1 justify-center"
          >
            暂不导入，仅加载云端
          </Button>
        </div>
      </div>
    </GameModalShell>
  );
};
