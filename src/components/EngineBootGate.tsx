/**
 * 双模型阻塞式启动门禁（EngineBootGate）
 *
 * 首次打开必须将两套 KataGo 神经网络权重全部下载并完成 GPU 预热后方放行进入：
 * 1. 主力推理模型（kata1-b18c384nbt，~47MB）
 * 2. 拟真棋风模型（b18c384nbt-humanv0，~47MB）
 *
 * 缓存落地后二次打开自动从本地 OPFS / Cache 唤醒，确保进入棋桌即满血双核就绪。
 */
import React from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  CheckCircle2,
  Circle,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import type { EngineReadyStatus } from '../engine/client';
import {
  HUMAN_B18_CACHE_KEY,
  MAIN_B18_CACHE_KEY,
  type ModelLoadProgress,
} from '../engine/modelCache';
import { i18n } from '../i18n';
import { BrandLogoIcon } from './BrandLogoIcon';
import { CornerFiligree } from './ui/GameModalShell';
import { Button } from './ui/TouchControls';

export type BootModelSlot = 'main' | 'human';
export type BootModelPhase = 'waiting' | ModelLoadProgress['phase'];

export interface BootModelSlotProgress {
  slot: BootModelSlot;
  modelKey: string;
  titleZh: string;
  subtitleZh: string;
  approxSizeMb: number;
  phase: BootModelPhase;
  loadedBytes?: number;
  totalBytes?: number;
  fromCache?: boolean;
}

export interface EngineBootProgressState {
  main: BootModelSlotProgress;
  human: BootModelSlotProgress;
}

export function createInitialEngineBootProgress(): EngineBootProgressState {
  return {
    main: {
      slot: 'main',
      modelKey: MAIN_B18_CACHE_KEY,
      titleZh: '对局与复盘数据',
      subtitleZh: '支持实时对弈、形势判断与复盘讲解',
      approxSizeMb: 47,
      phase: 'waiting',
    },
    human: {
      slot: 'human',
      modelKey: HUMAN_B18_CACHE_KEY,
      titleZh: '分级陪练棋风',
      subtitleZh: '贴合各段位真实棋感与行棋习惯',
      approxSizeMb: 47,
      phase: 'waiting',
    },
  };
}

export function applyModelProgressToBootState(
  prev: EngineBootProgressState,
  progress: ModelLoadProgress,
): EngineBootProgressState {
  const slot: BootModelSlot | null =
    progress.modelKey === MAIN_B18_CACHE_KEY
      ? 'main'
      : progress.modelKey === HUMAN_B18_CACHE_KEY
        ? 'human'
        : null;
  if (!slot) return prev;

  const cur = prev[slot];
  const nextSlot: BootModelSlotProgress = {
    ...cur,
    phase: progress.phase,
    loadedBytes: progress.loadedBytes ?? cur.loadedBytes,
    totalBytes: progress.totalBytes ?? cur.totalBytes,
    fromCache: progress.fromCache ?? cur.fromCache,
  };
  return {
    ...prev,
    [slot]: nextSlot,
  };
}

export function computeBootSlotPercent(slot: BootModelSlotProgress): number {
  switch (slot.phase) {
    case 'waiting':
      return 0;
    case 'checking_cache':
      return 4;
    case 'downloading': {
      const loaded = slot.loadedBytes ?? 0;
      const total = slot.totalBytes ?? 0;
      if (total > 0) {
        const ratio = Math.max(0, Math.min(1, loaded / total));
        return Math.round(6 + ratio * 78);
      }
      return 28;
    }
    case 'decompressing':
      return 88;
    case 'compiling_gpu':
      return 94;
    case 'ready':
      return 100;
  }
}

export function computeOverallBootPercent(state: EngineBootProgressState): number {
  return Math.round((computeBootSlotPercent(state.main) + computeBootSlotPercent(state.human)) / 2);
}

/** 严格放行条件：必须两套模型均已完成下载与 GPU 预热 */
export function isDualEngineBootReady(status: EngineReadyStatus | null): boolean {
  return Boolean(status && status.mainModelName !== 'unloaded' && status.humanModelName);
}

function formatMb(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1);
}

/** 将底层网络/文件报错转化为普通用户易懂的友好提示，避免暴露技术术语与内部路径 */
export function formatUserFacingBootError(rawError: string): string {
  if (/failed to fetch|networkerror|network|offline|load failed/i.test(rawError)) {
    return i18n.t('boot.errNetwork');
  }
  if (/http\s+\d+|html|二进制|权重|无法加载模型/i.test(rawError)) {
    return i18n.t('boot.errFetch');
  }
  return i18n.t('boot.errGeneric');
}

function describeSlotStatus(slot: BootModelSlotProgress, hasError: boolean): string {
  switch (slot.phase) {
    case 'waiting':
      return hasError ? i18n.t('boot.statusNotStarted') : i18n.t('boot.statusWaiting');
    case 'checking_cache':
      return i18n.t('boot.statusPreparing');
    case 'downloading': {
      const loaded = slot.loadedBytes ?? 0;
      const total = slot.totalBytes ?? 0;
      if (total > 0) {
        return i18n.t('boot.statusDownloading', { loaded: formatMb(loaded), total: formatMb(total) });
      }
      return loaded > 0
        ? i18n.t('boot.statusDownloadingUnknown', { loaded: formatMb(loaded) })
        : i18n.t('boot.statusConnecting');
    }
    case 'decompressing':
      return slot.fromCache ? i18n.t('boot.statusLoadingCache') : i18n.t('boot.statusUnpacking');
    case 'compiling_gpu':
      return i18n.t('boot.statusCompiling');
    case 'ready':
      return i18n.t('boot.statusReady');
  }
}

export interface EngineBootGateProps {
  progress: EngineBootProgressState;
  error: string | null;
  retrying: boolean;
  onRetry: () => void;
}

export const EngineBootGate: React.FC<EngineBootGateProps> = ({
  progress,
  error,
  retrying,
  onRetry,
}) => {
  const { t } = useTranslation();
  const overallPct = computeOverallBootPercent(progress);
  const slots = [progress.main, progress.human] as const;
  const activeSlot = slots.find((s) => s.phase !== 'ready' && s.phase !== 'waiting') ?? slots[0];
  const anyDownloading = slots.some((s) => s.phase === 'downloading');
  const allFromCacheSoFar = !anyDownloading && slots.some((s) => s.fromCache === true);

  const slotTitle = (s: BootModelSlotProgress) =>
    s.slot === 'main' ? t('boot.mainTitle') : t('boot.humanTitle');
  const slotSub = (s: BootModelSlotProgress) =>
    s.slot === 'main' ? t('boot.mainSub') : t('boot.humanSub');

  const headlineZh = error
    ? t('boot.headlineError')
    : allFromCacheSoFar
      ? t('boot.headlineWake')
      : t('boot.headlineFirst');

  const activeStepZh = error
    ? t('boot.stepError')
    : activeSlot.phase === 'waiting'
      ? t('boot.stepWaiting')
      : `${slotTitle(activeSlot)} · ${describeSlotStatus(activeSlot, false)}`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="engine-boot-gate-title"
      data-engine-boot-gate="true"
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto px-4 py-6"
    >
      <div className="go-lacquer-frame go-modal-unfold relative flex w-full max-w-[496px] flex-col gap-5 rounded-xl p-6 text-[var(--go-text-1)] shadow-2xl sm:p-7">
        <CornerFiligree />

        {/* 品牌徽标与标题 */}
        <div className="flex items-center gap-3.5">
          <div className="flex h-13 w-13 shrink-0 items-center justify-center rounded-xl border border-[var(--go-accent-border)]/50 bg-[var(--go-surface-2)]/80 shadow-inner">
            <BrandLogoIcon className="h-10 w-10" />
          </div>
          <div className="min-w-0 flex-1">
            <h1
              id="engine-boot-gate-title"
              className="go-font-display text-xl font-bold tracking-wide text-[var(--go-text-1)]"
            >
              {t('common.brand')}
            </h1>
            <p className="mt-0.5 text-sm text-[var(--go-text-2)]">{headlineZh}</p>
          </div>
        </div>

        {/* 总进度条 */}
        <div className="space-y-2">
          <div className="flex items-baseline justify-between gap-2">
            <span className="min-w-0 truncate text-sm font-medium text-[var(--go-text-2)]">
              {activeStepZh}
            </span>
            <span className="shrink-0 font-mono text-base font-bold text-[var(--go-accent-text)] tabular-nums">
              {overallPct}%
            </span>
          </div>
          <div
            role="progressbar"
            aria-label={t('boot.progressAria')}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={overallPct}
            className="h-2.5 w-full overflow-hidden rounded-full bg-[var(--go-surface-3)] ring-1 ring-[var(--go-line)]"
          >
            <div
              className="h-full rounded-full transition-[width] duration-300 ease-out"
              style={{
                width: `${Math.max(overallPct, error ? 0 : 2)}%`,
                background: error
                  ? 'linear-gradient(90deg, #e11d48 0%, #fb7185 100%)'
                  : 'linear-gradient(90deg, var(--go-accent) 0%, #f7d58b 100%)',
              }}
            />
          </div>
        </div>

        {/* 两项资源独立进度列表 */}
        <div className="space-y-2.5">
          {slots.map((slot, idx) => {
            const pct = computeBootSlotPercent(slot);
            const isReady = slot.phase === 'ready';
            const isActive = !error && !isReady && slot.phase !== 'waiting';
            const isFailedSlot = Boolean(error && !isReady && (idx === 0 || progress.main.phase === 'ready'));
            return (
              <div
                key={slot.modelKey}
                data-boot-slot={slot.slot}
                data-boot-phase={slot.phase}
                className={[
                  'rounded-lg border px-3.5 py-3 transition-colors',
                  isReady
                    ? 'border-emerald-500/35 bg-emerald-500/10'
                    : isFailedSlot
                      ? 'border-rose-500/40 bg-rose-500/10'
                      : isActive
                        ? 'border-[var(--go-accent-border)] bg-[var(--go-surface-2)]/90'
                        : 'border-[var(--go-line)] bg-[var(--go-surface-2)]/50',
                ].join(' ')}
              >
                <div className="flex items-start justify-between gap-2.5">
                  <div className="flex min-w-0 items-start gap-2.5">
                    {isReady ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                    ) : isFailedSlot ? (
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                    ) : isActive ? (
                      <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-[var(--go-accent)]" />
                    ) : (
                      <Circle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--go-text-3)]" />
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="go-font-display text-sm font-bold text-[var(--go-text-1)]">
                          {idx + 1}/2 {slotTitle(slot)}
                        </span>
                        <span className="font-mono text-xs text-[var(--go-text-3)] tabular-nums">
                          {t('boot.approxSize', { mb: slot.approxSizeMb })}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-[var(--go-text-3)]">{slotSub(slot)}</p>
                    </div>
                  </div>
                  <span
                    className={[
                      'shrink-0 text-right font-mono text-xs font-semibold tabular-nums',
                      isReady
                        ? 'text-[var(--go-badge-emerald-text)]'
                        : isFailedSlot
                          ? 'text-[var(--go-badge-rose-text)]'
                          : isActive
                            ? 'text-[var(--go-accent-text)]'
                            : 'text-[var(--go-text-3)]',
                    ].join(' ')}
                  >
                    {isFailedSlot ? t('boot.statusFailed') : describeSlotStatus(slot, Boolean(error))}
                  </span>
                </div>

                {!isReady && (
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--go-surface-3)]">
                    <div
                      className="h-full rounded-full transition-[width] duration-200 ease-out"
                      style={{
                        width: `${pct}%`,
                        background: isFailedSlot ? '#f43f5e' : 'var(--go-accent)',
                      }}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* 错误提示与重试按钮 */}
        {error ? (
          <div className="space-y-3 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3.5 py-3">
            <p className="text-sm leading-relaxed text-[var(--go-badge-rose-text)] [text-wrap:pretty]">
              {formatUserFacingBootError(error)}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="primary"
                size="sm"
                disabled={retrying}
                onClick={onRetry}
                className="gap-1.5"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${retrying ? 'animate-spin' : ''}`} />
                <span>{retrying ? t('boot.retrying') : t('boot.retry')}</span>
              </Button>
            </div>
            <details className="pt-0.5 text-xs text-[var(--go-text-3)]">
              <summary className="cursor-pointer select-none hover:text-[var(--go-text-2)]">
                {t('boot.errorDetails')}
              </summary>
              <p className="mt-1.5 break-all font-mono text-xs text-[var(--go-text-3)]">{error}</p>
            </details>
          </div>
        ) : (
          <p className="text-center text-xs leading-relaxed text-[var(--go-text-3)]">
            {t('boot.footerNote')}
          </p>
        )}
      </div>
    </div>
  );
};
