/**
 * 本地引擎启动进度与侧边栏状态多语格式化（仅类型依赖 engine，零运行时耦合）
 */
import type { EngineReadyStatus } from '../engine/client';
import type { ModelLoadProgress } from '../engine/modelCache';
import { getActiveLocale, i18n } from '../i18n';

export interface EngineBootStatus {
  shortLabel: string;
  detail: string;
  isError: boolean;
  isDownloading: boolean;
}

export interface SidebarEngineState {
  status: 'ready' | 'loading' | 'error';
  headline: string;
  subline: string;
}

export function formatEngineBootStatus(
  engineReady: EngineReadyStatus | null,
  engineError: string | null,
  engineProgress: ModelLoadProgress | null,
): EngineBootStatus | null {
  if (engineReady) return null;
  const t = i18n.getFixedT(getActiveLocale());
  if (engineError) {
    return {
      shortLabel: t('engineStatus.blockedShort'),
      detail: t('engineStatus.blockedDetail', { error: engineError }),
      isError: true,
      isDownloading: false,
    };
  }
  if (!engineProgress) {
    return {
      shortLabel: t('engineStatus.preparingShort'),
      detail: t('engineStatus.preparingDetail'),
      isError: false,
      isDownloading: false,
    };
  }
  const isHuman = engineProgress.modelKey.includes('human');
  const shortNet = t(isHuman ? 'engineStatus.netHumanShort' : 'engineStatus.netMainShort');
  const netLabel = t(isHuman ? 'engineStatus.netHumanFull' : 'engineStatus.netMainFull');
  if (engineProgress.phase === 'downloading') {
    const mb = ((engineProgress.loadedBytes ?? 0) / 1048576).toFixed(1);
    const pct = engineProgress.totalBytes
      ? Math.min(
          100,
          Math.round(((engineProgress.loadedBytes ?? 0) / engineProgress.totalBytes) * 100),
        )
      : null;
    const totalMb = engineProgress.totalBytes
      ? ` / ${(engineProgress.totalBytes / 1048576).toFixed(1)} MB`
      : '';
    return {
      shortLabel:
        pct !== null
          ? t('engineStatus.downloadPct', { net: shortNet, pct })
          : t('engineStatus.downloadMb', { net: shortNet, mb }),
      detail: t('engineStatus.downloadDetail', { net: netLabel, mb, total: totalMb }),
      isError: false,
      isDownloading: true,
    };
  }
  if (engineProgress.phase === 'decompressing') {
    return {
      shortLabel: t(
        engineProgress.fromCache
          ? 'engineStatus.loadingCacheShort'
          : 'engineStatus.cachingShort',
        { net: shortNet },
      ),
      detail: t(
        engineProgress.fromCache
          ? 'engineStatus.loadingCacheDetail'
          : 'engineStatus.unpackingDetail',
        { net: netLabel },
      ),
      isError: false,
      isDownloading: false,
    };
  }
  if (engineProgress.phase === 'compiling_gpu') {
    return {
      shortLabel: t('engineStatus.compilingShort'),
      detail: t('engineStatus.compilingDetail'),
      isError: false,
      isDownloading: false,
    };
  }
  return {
    shortLabel: t('engineStatus.preparingShort'),
    detail: t('engineStatus.checkCacheDetail'),
    isError: false,
    isDownloading: false,
  };
}

export function formatSidebarEngineState(
  engineReady: EngineReadyStatus | null,
  engineError: string | null,
  bootStatus: EngineBootStatus | null,
): SidebarEngineState {
  const t = i18n.getFixedT(getActiveLocale());
  if (engineReady) {
    return {
      status: 'ready',
      headline: t('engineStatus.sidebarReadyHeadline'),
      subline: t(
        engineReady.humanModelName
          ? 'engineStatus.sidebarReadyHumanSub'
          : 'engineStatus.sidebarReadyStdSub',
      ),
    };
  }
  if (engineError) {
    return {
      status: 'error',
      headline: t('engineStatus.sidebarBlockedHeadline'),
      subline: t('engineStatus.sidebarBlockedSub'),
    };
  }
  return {
    status: 'loading',
    headline: bootStatus?.shortLabel ?? t('engineStatus.sidebarLoadingHeadline'),
    subline: t('engineStatus.sidebarLoadingSub'),
  };
}
