import { useTranslation } from 'react-i18next';
import {
  ArrowLeft,
  MessageSquareWarning,
  Moon,
  ScrollText,
  Settings,
  Sun,
  Target,
  TrendingUp,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { AppRouteView } from '../core/gameRouter';
import type { GoThemeMode } from '../core/theme';
import { BrandLogoIcon } from './BrandLogoIcon';
import { CharacterAvatar } from './CharacterAvatar';
import { CornerFiligree } from './ui/GameModalShell';
import { Button, IconButton } from './ui/TouchControls';

export interface VenueHeaderProps {
  title: string;
  activeView: AppRouteView;
  themeMode: GoThemeMode;
  soundEnabled: boolean;
  authUserLoggedIn: boolean;
  playerDisplayName: string;
  playerAvatarUrl: string | null;
  accountCreditsBadge: string | null;
  onOpenStandalonePage: (view: 'home' | 'games' | 'drills' | 'stats') => void;
  onToggleTheme: () => void;
  onToggleSound: () => void;
  onOpenSettings: () => void;
  onOpenFeedback?: () => void;
  onOpenAccount: () => void;
}

export function VenueHeader({
  title,
  activeView,
  themeMode,
  soundEnabled,
  authUserLoggedIn,
  playerDisplayName,
  playerAvatarUrl,
  accountCreditsBadge,
  onOpenStandalonePage,
  onToggleTheme,
  onToggleSound,
  onOpenSettings,
  onOpenFeedback,
  onOpenAccount,
}: VenueHeaderProps) {
  const { t } = useTranslation();

  return (
    <header className="mx-auto w-full max-w-6xl px-4 pt-[calc(0.875rem+var(--app-safe-top))] sm:px-7">
      <div className="go-lacquer-frame relative flex flex-wrap items-center justify-between gap-2 rounded-lg px-4 py-2.5">
        <CornerFiligree />
        <div className="flex items-center gap-2.5">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onOpenStandalonePage('home')}
            className="go-font-display gap-1 px-2 text-[var(--go-text-2)] hover:text-[var(--go-accent-text)]"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>{t('nav.home')}</span>
          </Button>
          <span className="h-4 w-px bg-[var(--go-line)]" aria-hidden="true" />
          <BrandLogoIcon className="h-7 w-7 shrink-0" />
          <h1 className="go-font-brush text-2xl leading-none tracking-wider text-[var(--go-text-1)]">
            {title}
          </h1>
        </div>

        <nav className="flex items-center gap-1" aria-label={t('game.venueNavAria')}>
          <Button
            variant={activeView === 'games' ? 'warm' : 'ghost'}
            size="sm"
            onClick={() => onOpenStandalonePage('games')}
            className="gap-1"
          >
            <ScrollText className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{t('nav.games')}</span>
          </Button>
          <Button
            variant={activeView === 'drills' ? 'warm' : 'ghost'}
            size="sm"
            onClick={() => onOpenStandalonePage('drills')}
            className="gap-1"
          >
            <Target className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{t('nav.drills')}</span>
          </Button>
          <Button
            variant={activeView === 'stats' ? 'warm' : 'ghost'}
            size="sm"
            onClick={() => onOpenStandalonePage('stats')}
            className="gap-1"
          >
            <TrendingUp className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{t('nav.stats')}</span>
          </Button>
          <span className="mx-0.5 hidden h-4 w-px bg-[var(--go-line)] sm:block" aria-hidden="true" />
          <IconButton size="md" onClick={onToggleTheme} aria-label={t('nav.themeToggle')}>
            {themeMode === 'night' ? (
              <Sun className="h-4 w-4 text-[var(--go-accent)]" />
            ) : (
              <Moon className="h-4 w-4 text-[var(--go-accent)]" />
            )}
          </IconButton>
          <IconButton size="md" onClick={onToggleSound} aria-label={t('nav.soundToggle')}>
            {soundEnabled ? (
              <Volume2 className="h-4 w-4 text-[var(--go-accent)]" />
            ) : (
              <VolumeX className="h-4 w-4" />
            )}
          </IconButton>
          {onOpenFeedback && (
            <IconButton
              size="md"
              data-feedback-exclude="true"
              onClick={onOpenFeedback}
              title={t('nav.feedback')}
              aria-label={t('nav.feedback')}
            >
              <MessageSquareWarning className="h-4 w-4" />
            </IconButton>
          )}
          <IconButton size="md" onClick={onOpenSettings} aria-label={t('nav.settings')}>
            <Settings className="h-4 w-4" />
          </IconButton>
          <button
            type="button"
            data-feedback-redact="true"
            onClick={onOpenAccount}
            aria-label={authUserLoggedIn ? `${t('nav.account')}: ${playerDisplayName}` : t('nav.login')}
            className="go-font-display inline-flex min-h-9 items-center gap-1.5 rounded-full border border-[var(--go-line-strong)] bg-[var(--go-surface-2)]/85 py-1 pr-2.5 pl-1 text-xs font-semibold text-[var(--go-text-1)] transition hover:border-[var(--go-accent-border)] hover:text-[var(--go-accent-text)]"
          >
            <CharacterAvatar
              character="hikaru"
              size="xs"
              customAvatarUrl={playerAvatarUrl}
              decorative
            />
            <span className="max-w-[72px] truncate">
              {authUserLoggedIn ? playerDisplayName : t('nav.login')}
            </span>
            {authUserLoggedIn && accountCreditsBadge && (
              <span className="rounded-full bg-[var(--go-accent-soft)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--go-accent-text)] tabular-nums">
                {accountCreditsBadge}
              </span>
            )}
          </button>
        </nav>
      </div>
    </header>
  );
}
