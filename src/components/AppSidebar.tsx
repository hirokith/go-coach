import React from 'react';
import {
  ArrowLeftRight,
  BookOpen,
  Camera,
  Download,
  Home,
  Menu,
  Plus,
  Settings,
  Target,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  clampKyu,
  formatStandardRank,
  type PlayerProfileState,
  STRONGEST_KYU,
} from '../../shared/types';
import type { AppRouteView } from '../core/gameRouter';
import { BrandLogoIcon } from './BrandLogoIcon';

export interface AppSidebarProps {
  activeView: AppRouteView;
  drillActive: boolean;
  profile: PlayerProfileState;
  levelBanner: 'up' | 'down' | null;
  gamesCount: number;
  unsolvedMistakeCount: number;
  engineState: {
    status: 'ready' | 'loading' | 'error';
    headline: string;
    subline: string;
  };
  isOffline?: boolean;
  canInstallPwa?: boolean;
  installingPwa?: boolean;
  onInstallPwa?: () => void;
  mobileOpen: boolean;
  onToggleMobileOpen: (open: boolean) => void;
  onNavigateHome: () => void;
  onNavigatePlay: () => void;
  onNavigateGames: () => void;
  onNavigateDrills: () => void;
  onOpenPhotoImport: () => void;
  onNavigateStats: () => void;
  onOpenNewGameDialog: () => void;
  onOpenSettings: () => void;
}

/**
 * 温润国风少年棋手头像 SVG
 */
function GoPlayerAvatarSvg() {
  return (
    <svg
      viewBox="0 0 40 40"
      className="h-10 w-10 shrink-0 rounded-full border border-[#e3ddd3] bg-[#efeae1]"
      aria-hidden="true"
    >
      <circle cx="20" cy="20" r="20" fill="#efeae1" />
      {/* 衣领 */}
      <path d="M9 38c1.6-6.2 6-9.5 11-9.5s9.4 3.3 11 9.5" fill="#44403c" />
      <path d="M16.5 28.8 20 34l3.5-5.2" fill="#fafaf9" />
      {/* 脸庞 */}
      <circle cx="20" cy="18.2" r="7.6" fill="#f5d0b5" />
      {/* 头发 */}
      <path
        d="M12.2 17.5c0-5.4 3.5-8.8 8-8.8 4.4 0 7.7 3.2 7.7 8.4-.9-2.1-2.5-3.2-4.8-3.6-2.4-.4-5.4.4-7.9 1.6-1.3.6-2.2 1.4-3 2.4Z"
        fill="#292524"
      />
      {/* 眉眼微笑 */}
      <circle cx="17.3" cy="18.3" r="0.85" fill="#292524" />
      <circle cx="22.7" cy="18.3" r="0.85" fill="#292524" />
      <path
        d="M17.8 21.5c1.3 1.1 3.1 1.1 4.4 0"
        fill="none"
        stroke="#78350f"
        strokeWidth="1.1"
        strokeLinecap="round"
      />
    </svg>
  );
}

export const AppSidebar: React.FC<AppSidebarProps> = ({
  activeView,
  drillActive,
  profile,
  levelBanner,
  gamesCount,
  unsolvedMistakeCount,
  engineState,
  isOffline = false,
  canInstallPwa = false,
  installingPwa = false,
  onInstallPwa,
  mobileOpen,
  onToggleMobileOpen,
  onNavigateHome,
  onNavigatePlay,
  onNavigateGames,
  onNavigateDrills,
  onOpenPhotoImport,
  onNavigateStats,
  onOpenNewGameDialog,
  onOpenSettings,
}) => {
  const rankText = formatStandardRank(profile.currentKyu);
  const nextTargetKyu = clampKyu(Math.max(STRONGEST_KYU, profile.currentKyu - 1));
  const nextRankText =
    profile.currentKyu <= STRONGEST_KYU ? '满段' : formatStandardRank(nextTargetKyu);
  const bestRankText =
    profile.bestKyu !== null ? formatStandardRank(profile.bestKyu) : rankText;

  // 根据当前连胜与总胜场平滑计算晋级进度条视觉占比
  const totalPlayed = profile.wins + profile.losses;
  const progressPct =
    profile.currentKyu <= STRONGEST_KYU
      ? 100
      : profile.streak > 0
        ? Math.min(92, 48 + profile.streak * 22)
        : totalPlayed > 0
          ? Math.max(24, Math.min(78, Math.round((profile.wins / totalPlayed) * 85)))
          : 32;

  const isNavActive = (key: 'home' | 'play' | 'games' | 'drills' | 'stats') => {
    if (key === 'home') return activeView === 'home';
    if (key === 'play') return activeView === 'play';
    if (key === 'games') return activeView === 'games' || (activeView === 'review' && !drillActive);
    if (key === 'drills') return activeView === 'drills' || (activeView === 'review' && drillActive);
    if (key === 'stats') return activeView === 'stats';
    return false;
  };

  const closeMobileAnd = (fn: () => void) => () => {
    onToggleMobileOpen(false);
    fn();
  };

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between px-3.5 py-4 select-none">
      <div className="space-y-4">
        {/* 左上角品牌区（点击默认返回首页 /） */}
        <div className="flex items-center justify-between px-1.5">
          <button
            type="button"
            onClick={closeMobileAnd(onNavigateHome)}
            title="返回星弈首页"
            className="flex items-center gap-2.5 rounded-xl py-1 pr-2 text-left transition hover:opacity-85"
          >
            <BrandLogoIcon className="h-7 w-7 shrink-0 drop-shadow-2xs" />
            <span className="text-[17px] font-bold tracking-tight text-stone-900">星弈</span>
          </button>

          <button
            type="button"
            onClick={() => onToggleMobileOpen(false)}
            className="grid h-7 w-7 place-items-center rounded-lg text-stone-400 hover:bg-stone-100 hover:text-stone-700 lg:hidden"
            aria-label="收起导航菜单"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 棋手级段位成长档案卡 */}
        <button
          type="button"
          onClick={closeMobileAnd(onNavigateStats)}
          title="查看棋力分析与升降级进度"
          className="block w-full rounded-2xl border border-[#ebe5dc] bg-[#faf8f4] p-3.5 text-left transition hover:border-[#dfd7ca] hover:bg-[#f6f3ec]"
        >
          <div className="flex items-center gap-2.5">
            <GoPlayerAvatarSvg />
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-bold text-stone-900">
                AI 陪练 · {rankText}
              </div>
              <div className="mt-0.5 text-[11px] text-stone-500">{rankText}</div>
            </div>
          </div>

          <div className="mt-3 flex items-center gap-2">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#e8e2d8]">
              <div
                className="h-full rounded-full bg-[#d47a27] transition-all duration-300"
                style={{ width: `${progressPct}%` }}
              />
            </div>
            <span className="shrink-0 text-[11px] font-medium text-stone-500 tabular-nums">
              {nextRankText}
            </span>
          </div>

          <div className="mt-1.5 flex items-center justify-between text-[11px] text-stone-500 tabular-nums">
            <span>
              {profile.wins}胜 {profile.losses}负 · 最高 {bestRankText}
            </span>
            {levelBanner && (
              <span
                className={[
                  'inline-flex items-center gap-0.5 font-semibold',
                  levelBanner === 'up' ? 'text-emerald-700' : 'text-amber-700',
                ].join(' ')}
              >
                {levelBanner === 'up' ? (
                  <>
                    <TrendingUp className="h-3 w-3" /> 晋级
                  </>
                ) : (
                  <>
                    <TrendingDown className="h-3 w-3" /> 调级
                  </>
                )}
              </span>
            )}
          </div>
        </button>

        {/* 主导航菜单 */}
        <nav aria-label="主导航" className="space-y-1">
          <button
            type="button"
            onClick={closeMobileAnd(onNavigateHome)}
            className={[
              'flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-[13px] transition',
              isNavActive('home')
                ? 'bg-[#f3ede2] font-semibold text-[#c86d1f]'
                : 'font-medium text-stone-600 hover:bg-stone-100/80 hover:text-stone-900',
            ].join(' ')}
          >
            <Home className="h-4 w-4 shrink-0" />
            <span>首页</span>
          </button>

          <button
            type="button"
            onClick={closeMobileAnd(onNavigatePlay)}
            className={[
              'flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-[13px] transition',
              isNavActive('play')
                ? 'bg-[#f3ede2] font-semibold text-[#c86d1f]'
                : 'font-medium text-stone-600 hover:bg-stone-100/80 hover:text-stone-900',
            ].join(' ')}
          >
            <ArrowLeftRight className="h-4 w-4 shrink-0" />
            <span>人机对弈</span>
          </button>

          <button
            type="button"
            onClick={closeMobileAnd(onNavigateGames)}
            className={[
              'flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-[13px] transition',
              isNavActive('games')
                ? 'bg-[#f3ede2] font-semibold text-[#c86d1f]'
                : 'font-medium text-stone-600 hover:bg-stone-100/80 hover:text-stone-900',
            ].join(' ')}
          >
            <span className="flex items-center gap-2.5">
              <BookOpen className="h-4 w-4 shrink-0" />
              <span>棋谱复盘</span>
            </span>
            {gamesCount > 0 && (
              <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-500 tabular-nums">
                {gamesCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={closeMobileAnd(onNavigateDrills)}
            className={[
              'flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-[13px] transition',
              isNavActive('drills')
                ? 'bg-[#f3ede2] font-semibold text-[#c86d1f]'
                : 'font-medium text-stone-600 hover:bg-stone-100/80 hover:text-stone-900',
            ].join(' ')}
          >
            <span className="flex items-center gap-2.5">
              <Target className="h-4 w-4 shrink-0" />
              <span>错题训练</span>
            </span>
            {unsolvedMistakeCount > 0 && (
              <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-500 tabular-nums">
                {unsolvedMistakeCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={closeMobileAnd(onOpenPhotoImport)}
            className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-[13px] font-medium text-stone-600 transition hover:bg-stone-100/80 hover:text-stone-900"
          >
            <Camera className="h-4 w-4 shrink-0" />
            <span>拍照识谱</span>
          </button>

          <button
            type="button"
            onClick={closeMobileAnd(onNavigateStats)}
            className={[
              'flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-[13px] transition',
              isNavActive('stats')
                ? 'bg-[#f3ede2] font-semibold text-[#c86d1f]'
                : 'font-medium text-stone-600 hover:bg-stone-100/80 hover:text-stone-900',
            ].join(' ')}
          >
            <TrendingUp className="h-4 w-4 shrink-0" />
            <span>棋力分析</span>
          </button>
        </nav>
      </div>

      {/* 左下角本地 WebGPU KataGo 引擎状态卡片 + 设置 */}
      <div className="space-y-2 pt-4">
        <div
          onClick={engineState.status === 'error' ? closeMobileAnd(onOpenSettings) : undefined}
          className={[
            'rounded-xl border px-3 py-2.5 transition',
            engineState.status === 'error'
              ? 'cursor-pointer border-rose-200 bg-rose-50/70 hover:bg-rose-50'
              : 'border-[#ebe5dc] bg-[#faf8f4]',
          ].join(' ')}
        >
          <div className="flex items-center gap-2">
            <span
              className={[
                'h-2 w-2 shrink-0 rounded-full',
                engineState.status === 'ready'
                  ? 'bg-emerald-500'
                  : engineState.status === 'error'
                    ? 'bg-rose-500'
                    : 'animate-pulse bg-amber-500',
              ].join(' ')}
            />
            <span
              className={[
                'truncate text-xs font-semibold tabular-nums',
                engineState.status === 'ready'
                  ? 'text-emerald-700'
                  : engineState.status === 'error'
                    ? 'text-rose-700'
                    : 'text-stone-700',
              ].join(' ')}
            >
              {engineState.headline}
            </span>
          </div>
          <div className="mt-0.5 truncate pl-4 text-[11px] text-stone-400">
            {isOffline && engineState.status === 'ready'
              ? '离线模式 · 本地引擎可用'
              : engineState.subline}
          </div>
        </div>

        {canInstallPwa && onInstallPwa && (
          <button
            type="button"
            aria-disabled={installingPwa}
            onClick={closeMobileAnd(() => {
              if (!installingPwa) onInstallPwa();
            })}
            className="flex w-full items-center gap-2.5 rounded-xl border border-[#e6dccb] bg-[#f8f3ea] px-3 py-2 text-[13px] font-medium text-[#9a5519] transition hover:bg-[#f2e9da] aria-disabled:opacity-60"
          >
            <Download className="h-4 w-4 shrink-0" />
            <span>{installingPwa ? '正在安装…' : '安装到桌面'}</span>
          </button>
        )}

        <button
          type="button"
          onClick={closeMobileAnd(onOpenSettings)}
          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-medium text-stone-600 transition hover:bg-stone-100 hover:text-stone-900"
        >
          <Settings className="h-4 w-4 text-stone-500" />
          <span>设置</span>
        </button>
      </div>
    </div>
  );

  return (
    <>
      {/* 桌面端固定左侧边栏 */}
      <aside className="hidden w-[228px] shrink-0 border-r border-[#eae5dc] bg-[#fcfbf9] lg:block lg:h-[var(--app-safe-height)] lg:sticky lg:top-0">
        {sidebarContent}
      </aside>

      {/* 移动端与平板竖屏紧凑顶栏 */}
      <header className="flex h-13 w-full shrink-0 items-center justify-between border-b border-[#eae5dc] bg-[#fcfbf9] px-4 lg:hidden">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => onToggleMobileOpen(true)}
            className="grid h-8 w-8 place-items-center rounded-xl border border-[#e6e0d6] bg-white text-stone-700"
            aria-label="打开导航菜单"
          >
            <Menu className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onNavigateHome}
            className="flex items-center gap-2 text-left"
          >
            <BrandLogoIcon className="h-6 w-6 shrink-0" />
            <span className="text-base font-bold tracking-tight text-stone-900">星弈</span>
          </button>
          <span className="rounded-full bg-[#f3ede2] px-2.5 py-0.5 text-[11px] font-semibold text-[#c86d1f]">
            {rankText}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenNewGameDialog}
            className="inline-flex h-8 items-center gap-1 rounded-xl bg-[#1c1b1a] px-3 text-xs font-semibold text-white"
          >
            <Plus className="h-3.5 w-3.5" /> 新对局
          </button>
        </div>
      </header>

      {/* 移动端抽屉遮罩 */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 flex bg-black/35 backdrop-blur-2xs lg:hidden"
          onClick={() => onToggleMobileOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="h-full w-[248px] bg-[#fcfbf9] shadow-2xl"
          >
            {sidebarContent}
          </div>
        </div>
      )}
    </>
  );
};
