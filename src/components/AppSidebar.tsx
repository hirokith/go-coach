import React from 'react';
import {
  ArrowLeftRight,
  BookOpen,
  Camera,
  Download,
  Home,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Settings,
  Sun,
  Target,
  TrendingDown,
  TrendingUp,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  clampKyu,
  describeChineseRankStage,
  formatStandardRank,
  type PlayerProfileState,
  STRONGEST_KYU,
} from '../../shared/types';
import type { AppRouteView } from '../core/gameRouter';
import type { GoThemeMode } from '../core/theme';
import { BrandLogoIcon } from './BrandLogoIcon';
import { Button, IconButton } from './ui/TouchControls';

export interface AppSidebarProps {
  activeView: AppRouteView;
  drillActive: boolean;
  fillViewport?: boolean;
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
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
  themeMode: GoThemeMode;
  onToggleTheme: () => void;
  soundEnabled: boolean;
  onToggleSound: () => void;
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

function GoPlayerAvatarSvg({ className = 'h-10 w-10' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 40 40"
      className={`${className} shrink-0 rounded-full border border-[var(--go-accent-border)] bg-[var(--go-surface-3)]`}
      aria-hidden="true"
    >
      <circle cx="20" cy="20" r="20" fill="#2a2420" />
      <path d="M9 38c1.6-6.2 6-9.5 11-9.5s9.4 3.3 11 9.5" fill="#4b3f36" />
      <path d="M16.5 28.8 20 34l3.5-5.2" fill="#f5efe6" />
      <circle cx="20" cy="18.2" r="7.6" fill="#f5d0b5" />
      <path
        d="M12.2 17.5c0-5.4 3.5-8.8 8-8.8 4.4 0 7.7 3.2 7.7 8.4-.9-2.1-2.5-3.2-4.8-3.6-2.4-.4-5.4.4-7.9 1.6-1.3.6-2.2 1.4-3 2.4Z"
        fill="#1c1917"
      />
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

function formatBadgeCount(count: number): string {
  return count > 99 ? '99+' : String(count);
}

export const AppSidebar: React.FC<AppSidebarProps> = ({
  activeView,
  drillActive,
  fillViewport = false,
  collapsed = false,
  onToggleCollapsed,
  profile,
  levelBanner,
  gamesCount,
  unsolvedMistakeCount,
  engineState,
  isOffline = false,
  canInstallPwa = false,
  installingPwa = false,
  onInstallPwa,
  themeMode,
  onToggleTheme,
  soundEnabled,
  onToggleSound,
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

  const engineSubline =
    isOffline && engineState.status === 'ready'
      ? '离线模式 · 本地引擎可用'
      : engineState.subline;

  const navBtnClass = (active: boolean) =>
    [
      'flex min-h-10 w-full items-center rounded-xl px-3 py-2 text-[13px] transition',
      active
        ? 'bg-[var(--go-accent-soft)] font-semibold text-[var(--go-accent-text)] ring-1 ring-[var(--go-accent-border)]'
        : 'font-medium text-[var(--go-text-2)] hover:bg-[var(--go-surface-2)] hover:text-[var(--go-text-1)]',
    ].join(' ');

  const iconNavClass = (active: boolean) =>
    [
      'relative grid h-10 w-10 place-items-center rounded-xl transition',
      active
        ? 'bg-[var(--go-accent-soft)] text-[var(--go-accent-text)] ring-1 ring-[var(--go-accent-border)]'
        : 'text-[var(--go-text-2)] hover:bg-[var(--go-surface-2)] hover:text-[var(--go-text-1)]',
    ].join(' ');

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between px-3.5 pt-[calc(0.9rem+var(--app-safe-top))] pb-[calc(0.9rem+var(--app-safe-bottom))] select-none">
      <div className="space-y-4">
        <div className="flex items-center justify-between px-1">
          <button
            type="button"
            onClick={closeMobileAnd(onNavigateHome)}
            title="返回弈灵主厅"
            className="flex min-h-9 items-center gap-2.5 rounded-xl py-1 pr-2 text-left transition hover:opacity-85"
          >
            <BrandLogoIcon className="h-7 w-7 shrink-0 drop-shadow-sm" />
            <span className="text-[17px] font-bold tracking-tight text-[var(--go-text-1)]">弈灵</span>
          </button>

          {onToggleCollapsed && (
            <IconButton
              size="md"
              onClick={onToggleCollapsed}
              title="收起坞站"
              aria-label="收起侧边栏"
              className="hidden lg:grid"
            >
              <PanelLeftClose className="h-4 w-4" />
            </IconButton>
          )}

          <IconButton
            size="md"
            onClick={() => onToggleMobileOpen(false)}
            className="lg:hidden"
            aria-label="收起导航菜单"
          >
            <X className="h-4 w-4" />
          </IconButton>
        </div>

        {/* 棋手修行档案卡 */}
        <button
          type="button"
          onClick={closeMobileAnd(onNavigateStats)}
          title="查看棋力分析与升降级进度"
          className="go-subcard block w-full rounded-2xl p-3.5 text-left transition hover:border-[var(--go-accent-border)]"
        >
          <div className="flex items-center gap-2.5">
            <GoPlayerAvatarSvg />
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-bold text-[var(--go-text-1)]">
                修行段位 · {rankText}
              </div>
              <div className="mt-0.5 text-[11px] text-[var(--go-text-3)]">
                {describeChineseRankStage(profile.currentKyu)}
              </div>
            </div>
          </div>

          <div className="mt-3 flex items-center gap-2">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--go-surface-3)]">
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: `${progressPct}%`,
                  background: 'linear-gradient(90deg, #ff7a18 0%, #ffc26b 100%)',
                }}
              />
            </div>
            <span className="shrink-0 text-[11px] font-medium text-[var(--go-text-3)] tabular-nums">
              {nextRankText}
            </span>
          </div>

          <div className="mt-1.5 flex items-center justify-between text-[11px] text-[var(--go-text-3)] tabular-nums">
            <span>
              {profile.wins}胜 {profile.losses}负 · 最高 {bestRankText}
            </span>
            {levelBanner && (
              <span
                className={[
                  'inline-flex items-center gap-0.5 font-semibold',
                  levelBanner === 'up'
                    ? 'text-[var(--go-badge-emerald-text)]'
                    : 'text-[var(--go-accent-text)]',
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
          <button type="button" onClick={closeMobileAnd(onNavigateHome)} className={`${navBtnClass(isNavActive('home'))} gap-2.5`}>
            <Home className="h-4 w-4 shrink-0" />
            <span>对弈主厅</span>
          </button>

          <button type="button" onClick={closeMobileAnd(onNavigatePlay)} className={`${navBtnClass(isNavActive('play'))} gap-2.5`}>
            <ArrowLeftRight className="h-4 w-4 shrink-0" />
            <span>进入棋局</span>
          </button>

          <button
            type="button"
            onClick={closeMobileAnd(onNavigateGames)}
            className={`${navBtnClass(isNavActive('games'))} justify-between`}
          >
            <span className="flex items-center gap-2.5">
              <BookOpen className="h-4 w-4 shrink-0" />
              <span>战谱馆</span>
            </span>
            {gamesCount > 0 && (
              <span className="rounded-full bg-[var(--go-badge-soft-bg)] px-2 py-0.5 text-[11px] font-semibold text-[var(--go-badge-soft-text)] tabular-nums">
                {gamesCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={closeMobileAnd(onNavigateDrills)}
            className={`${navBtnClass(isNavActive('drills'))} justify-between`}
          >
            <span className="flex items-center gap-2.5">
              <Target className="h-4 w-4 shrink-0" />
              <span>错题试炼</span>
            </span>
            {unsolvedMistakeCount > 0 && (
              <span className="rounded-full bg-[var(--go-badge-rose-bg)] px-2 py-0.5 text-[11px] font-semibold text-[var(--go-badge-rose-text)] tabular-nums">
                {unsolvedMistakeCount}
              </span>
            )}
          </button>

          <button type="button" onClick={closeMobileAnd(onOpenPhotoImport)} className={`${navBtnClass(false)} gap-2.5`}>
            <Camera className="h-4 w-4 shrink-0" />
            <span>拍照识谱</span>
          </button>

          <button type="button" onClick={closeMobileAnd(onNavigateStats)} className={`${navBtnClass(isNavActive('stats'))} gap-2.5`}>
            <TrendingUp className="h-4 w-4 shrink-0" />
            <span>棋力阶梯</span>
          </button>
        </nav>
      </div>

      <div className="space-y-2 pt-4">
        {/* 快捷意境与落子声效控制 */}
        <div className="grid grid-cols-2 gap-1.5">
          <Button
            variant="secondary"
            size="sm"
            onClick={onToggleTheme}
            className="w-full justify-center gap-1.5"
            title={themeMode === 'night' ? '切换为昼弈茶室（明亮）' : '切换为夜弈暖灯（暗色）'}
          >
            {themeMode === 'night' ? (
              <>
                <Sun className="h-3.5 w-3.5 text-[var(--go-accent)]" />
                <span>昼弈</span>
              </>
            ) : (
              <>
                <Moon className="h-3.5 w-3.5 text-[var(--go-accent)]" />
                <span>夜弈</span>
              </>
            )}
          </Button>
          <Button
            variant={soundEnabled ? 'warm' : 'secondary'}
            size="sm"
            onClick={onToggleSound}
            className="w-full justify-center gap-1.5"
            title={soundEnabled ? '关闭落子物理声效' : '开启落子物理声效'}
          >
            {soundEnabled ? (
              <>
                <Volume2 className="h-3.5 w-3.5" />
                <span>音效开</span>
              </>
            ) : (
              <>
                <VolumeX className="h-3.5 w-3.5" />
                <span>静音</span>
              </>
            )}
          </Button>
        </div>

        {/* 本地 KataGo 引擎状态 */}
        <div
          onClick={engineState.status === 'error' ? closeMobileAnd(onOpenSettings) : undefined}
          className={[
            'rounded-xl border px-3 py-2.5 transition',
            engineState.status === 'error'
              ? 'cursor-pointer border-rose-500/35 bg-rose-500/10 hover:bg-rose-500/15'
              : 'border-[var(--go-line)] bg-[var(--go-surface-2)]',
          ].join(' ')}
        >
          <div className="flex items-center gap-2">
            <span
              className={[
                'h-2 w-2 shrink-0 rounded-full',
                engineState.status === 'ready'
                  ? 'bg-emerald-400 shadow-[0_0_8px_#34d399]'
                  : engineState.status === 'error'
                    ? 'bg-rose-500'
                    : 'animate-pulse bg-amber-400',
              ].join(' ')}
            />
            <span
              className={[
                'truncate text-xs font-semibold tabular-nums',
                engineState.status === 'ready'
                  ? 'text-[var(--go-badge-emerald-text)]'
                  : engineState.status === 'error'
                    ? 'text-[var(--go-badge-rose-text)]'
                    : 'text-[var(--go-text-1)]',
              ].join(' ')}
            >
              {engineState.headline}
            </span>
          </div>
          <div className="mt-0.5 truncate pl-4 text-[11px] text-[var(--go-text-3)]">
            {engineSubline}
          </div>
        </div>

        {canInstallPwa && onInstallPwa && (
          <Button
            variant="warm"
            size="md"
            aria-disabled={installingPwa}
            onClick={closeMobileAnd(() => {
              if (!installingPwa) onInstallPwa();
            })}
            className="w-full justify-start gap-2.5 px-3"
          >
            <Download className="h-4 w-4 shrink-0" />
            <span>{installingPwa ? '正在安装…' : '安装到桌面'}</span>
          </Button>
        )}

        <button
          type="button"
          onClick={closeMobileAnd(onOpenSettings)}
          className="flex min-h-9 w-full items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-medium text-[var(--go-text-2)] transition hover:bg-[var(--go-surface-2)] hover:text-[var(--go-text-1)]"
        >
          <Settings className="h-4 w-4" />
          <span>棋境设置</span>
        </button>
      </div>
    </div>
  );

  const collapsedSidebarContent = (
    <div className="flex h-full flex-col items-center justify-between px-1.5 pt-[calc(0.75rem+var(--app-safe-top))] pb-[calc(0.75rem+var(--app-safe-bottom))] select-none">
      <div className="flex flex-col items-center gap-2.5">
        <button
          type="button"
          onClick={onNavigateHome}
          title="返回弈灵主厅"
          aria-label="返回弈灵首页"
          className="grid h-9 w-9 place-items-center rounded-xl transition hover:opacity-85"
        >
          <BrandLogoIcon className="h-7 w-7 shrink-0 drop-shadow-sm" />
        </button>

        {onToggleCollapsed && (
          <IconButton
            size="md"
            onClick={onToggleCollapsed}
            title="展开坞站"
            aria-label="展开侧边栏"
            className="rounded-xl"
          >
            <PanelLeftOpen className="h-4 w-4" />
          </IconButton>
        )}

        <button
          type="button"
          onClick={onNavigateStats}
          title={`修行段位 · ${rankText}（查看棋力阶梯）`}
          aria-label={`当前段位 ${rankText}，查看棋力分析`}
          className="flex flex-col items-center gap-1 rounded-xl px-1 py-1 transition hover:bg-[var(--go-surface-2)]"
        >
          <GoPlayerAvatarSvg className="h-8 w-8" />
          <span className="max-w-[46px] truncate text-[10px] font-semibold text-[var(--go-accent-text)] tabular-nums">
            {rankText}
          </span>
        </button>

        <nav aria-label="主导航" className="flex flex-col items-center gap-1 pt-0.5">
          <button type="button" onClick={onNavigateHome} title="对弈主厅" aria-label="首页" className={iconNavClass(isNavActive('home'))}>
            <Home className="h-[18px] w-[18px]" />
          </button>

          <button type="button" onClick={onNavigatePlay} title="进入棋局" aria-label="人机对弈" className={iconNavClass(isNavActive('play'))}>
            <ArrowLeftRight className="h-[18px] w-[18px]" />
          </button>

          <button
            type="button"
            onClick={onNavigateGames}
            title={gamesCount > 0 ? `战谱馆（${gamesCount}）` : '战谱馆'}
            aria-label={gamesCount > 0 ? `棋谱复盘（${gamesCount}）` : '棋谱复盘'}
            className={iconNavClass(isNavActive('games'))}
          >
            <BookOpen className="h-[18px] w-[18px]" />
            {gamesCount > 0 && (
              <span className="absolute top-0.5 right-0.5 grid min-w-[16px] place-items-center rounded-full bg-[var(--go-accent)] px-1 text-[9px] leading-4 font-bold text-[var(--go-accent-ink)] tabular-nums">
                {formatBadgeCount(gamesCount)}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={onNavigateDrills}
            title={unsolvedMistakeCount > 0 ? `错题试炼（${unsolvedMistakeCount}）` : '错题试炼'}
            aria-label={unsolvedMistakeCount > 0 ? `错题训练（${unsolvedMistakeCount}）` : '错题训练'}
            className={iconNavClass(isNavActive('drills'))}
          >
            <Target className="h-[18px] w-[18px]" />
            {unsolvedMistakeCount > 0 && (
              <span className="absolute top-0.5 right-0.5 grid min-w-[16px] place-items-center rounded-full bg-rose-500 px-1 text-[9px] leading-4 font-bold text-white tabular-nums">
                {formatBadgeCount(unsolvedMistakeCount)}
              </span>
            )}
          </button>

          <button type="button" onClick={onOpenPhotoImport} title="拍照识谱" aria-label="拍照识谱" className={iconNavClass(false)}>
            <Camera className="h-[18px] w-[18px]" />
          </button>

          <button type="button" onClick={onNavigateStats} title="棋力阶梯" aria-label="棋力分析" className={iconNavClass(isNavActive('stats'))}>
            <TrendingUp className="h-[18px] w-[18px]" />
          </button>
        </nav>
      </div>

      <div className="flex flex-col items-center gap-1.5 pt-2">
        <IconButton
          size="md"
          onClick={onToggleTheme}
          title={themeMode === 'night' ? '切换为昼弈茶室' : '切换为夜弈暖灯'}
          aria-label={themeMode === 'night' ? '切换为昼弈茶室' : '切换为夜弈暖灯'}
          className="rounded-xl"
        >
          {themeMode === 'night' ? (
            <Sun className="h-4 w-4 text-[var(--go-accent)]" />
          ) : (
            <Moon className="h-4 w-4 text-[var(--go-accent)]" />
          )}
        </IconButton>

        <IconButton
          size="md"
          onClick={onToggleSound}
          title={soundEnabled ? '关闭落子物理声效' : '开启落子物理声效'}
          aria-label={soundEnabled ? '静音' : '开启音效'}
          className="rounded-xl"
        >
          {soundEnabled ? (
            <Volume2 className="h-4 w-4 text-[var(--go-accent-text)]" />
          ) : (
            <VolumeX className="h-4 w-4" />
          )}
        </IconButton>

        {engineState.status === 'error' ? (
          <button
            type="button"
            onClick={onOpenSettings}
            title={`${engineState.headline} · ${engineSubline}`}
            aria-label={`${engineState.headline}，点击打开设置`}
            className="grid h-9 w-9 place-items-center rounded-xl border border-rose-500/40 bg-rose-500/12"
          >
            <span className="h-2.5 w-2.5 rounded-full bg-rose-500" />
          </button>
        ) : (
          <div
            title={`${engineState.headline} · ${engineSubline}`}
            aria-label={`${engineState.headline} · ${engineSubline}`}
            className="grid h-9 w-9 place-items-center rounded-xl border border-[var(--go-line)] bg-[var(--go-surface-2)]"
          >
            <span
              className={[
                'h-2.5 w-2.5 rounded-full',
                engineState.status === 'ready'
                  ? 'bg-emerald-400 shadow-[0_0_8px_#34d399]'
                  : 'animate-pulse bg-amber-400',
              ].join(' ')}
            />
          </div>
        )}

        {canInstallPwa && onInstallPwa && (
          <IconButton
            size="md"
            aria-disabled={installingPwa}
            onClick={() => {
              if (!installingPwa) onInstallPwa();
            }}
            title={installingPwa ? '正在安装…' : '安装到桌面'}
            aria-label={installingPwa ? '正在安装…' : '安装到桌面'}
            className="rounded-xl border border-[var(--go-accent-border)] bg-[var(--go-accent-soft)] text-[var(--go-accent-text)] aria-disabled:opacity-60"
          >
            <Download className="h-4 w-4" />
          </IconButton>
        )}

        <button
          type="button"
          onClick={onOpenSettings}
          title="棋境设置"
          aria-label="设置"
          className="grid h-10 w-10 place-items-center rounded-xl text-[var(--go-text-2)] transition hover:bg-[var(--go-surface-2)] hover:text-[var(--go-text-1)]"
        >
          <Settings className="h-[18px] w-[18px]" />
        </button>
      </div>
    </div>
  );

  return (
    <>
      {/* 桌面端悬浮毛玻璃游戏坞站（Floating Dock） */}
      <aside
        className={[
          'go-glass-panel relative z-20 hidden shrink-0 transition-[width] duration-200 ease-out lg:sticky lg:top-2.5 lg:my-2.5 lg:ml-2.5 lg:block lg:rounded-2xl lg:overflow-y-auto',
          fillViewport ? 'lg:h-[calc(100%-1.25rem)]' : 'lg:h-[calc(100dvh-1.25rem)]',
          collapsed ? 'w-[60px]' : 'w-[224px]',
        ].join(' ')}
      >
        {collapsed ? collapsedSidebarContent : sidebarContent}
      </aside>

      {/* 移动端与平板竖屏紧凑毛玻璃顶栏 */}
      <header className="go-glass-panel relative z-20 w-full shrink-0 border-x-0 border-t-0 pt-[var(--app-safe-top)] pr-[var(--app-safe-right)] pl-[var(--app-safe-left)] lg:hidden">
        <div className="flex h-13 w-full items-center justify-between px-3.5">
          <div className="flex items-center gap-2">
            <IconButton
              tone="outlined"
              size="md"
              onClick={() => onToggleMobileOpen(true)}
              aria-label="打开导航菜单"
              className="rounded-xl"
            >
              <Menu className="h-4 w-4" />
            </IconButton>
            <button
              type="button"
              onClick={onNavigateHome}
              className="flex min-h-9 items-center gap-1.5 text-left"
            >
              <BrandLogoIcon className="h-6 w-6 shrink-0" />
              <span className="text-base font-bold tracking-tight text-[var(--go-text-1)]">弈灵</span>
            </button>
            <span className="rounded-full bg-[var(--go-badge-soft-bg)] px-2 py-0.5 text-[11px] font-semibold text-[var(--go-badge-soft-text)]">
              {rankText}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <IconButton
              size="md"
              onClick={onToggleTheme}
              aria-label={themeMode === 'night' ? '切换为昼弈茶室' : '切换为夜弈暖灯'}
              className="rounded-xl"
            >
              {themeMode === 'night' ? (
                <Sun className="h-4 w-4 text-[var(--go-accent)]" />
              ) : (
                <Moon className="h-4 w-4 text-[var(--go-accent)]" />
              )}
            </IconButton>
            <IconButton
              size="md"
              onClick={onToggleSound}
              aria-label={soundEnabled ? '静音' : '开启音效'}
              className="rounded-xl"
            >
              {soundEnabled ? (
                <Volume2 className="h-4 w-4 text-[var(--go-accent-text)]" />
              ) : (
                <VolumeX className="h-4 w-4" />
              )}
            </IconButton>
            <Button variant="primary" size="sm" onClick={onOpenNewGameDialog} className="rounded-xl px-3">
              <Plus className="h-3.5 w-3.5" /> 新局
            </Button>
          </div>
        </div>
      </header>

      {/* 移动端抽屉遮罩 */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 flex bg-[var(--go-scrim)] backdrop-blur-xs lg:hidden"
          onClick={() => onToggleMobileOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="go-glass-panel h-full w-[calc(248px+var(--app-safe-left))] rounded-r-2xl border-y-0 border-l-0 pl-[var(--app-safe-left)] shadow-2xl"
          >
            {sidebarContent}
          </div>
        </div>
      )}
    </>
  );
};
