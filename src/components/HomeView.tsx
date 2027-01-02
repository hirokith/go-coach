/**
 * 弈境游戏主大厅舞台（HomeView）
 *
 * - 大号行楷毛笔书法题匾「弈境」+ 朱砂「手谈」小方印；
 * - 四大战牌全部采用双层描金乌木漆匣 `.go-lacquer-frame` + 四角古铜回纹 `<CornerFiligree />` + 暗刻棋格星位纹；
 * - 零原生 `<select>`：段位采用毛笔行楷步进坛，排位开局默认分先；
 * - 立体器物按键（鎏金主战键 / 碧玉键 / 乌木镶铜键）与宋刻字体体系。
 */
import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Award,
  BookOpen,
  CheckCircle2,
  Download,
  FileUp,
  Flame,
  LayoutGrid,
  MessageSquareWarning,
  Minus,
  Moon,
  Play,
  Plus,
  ScanLine,
  ScrollText,
  Settings,
  Sun,
  Swords,
  Target,
  TrendingUp,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  APP_LOCALES,
  type AppLocale,
  describeRankStageForLocale,
  formatGameResultForLocale,
  formatGameRuleSummaryForLocale,
  formatStandardRankForLocale,
  isGameFinished,
  LOCALE_NATIVE_LABELS,
  LOCALE_SHORT_LABELS,
} from '../../shared/i18n';
import {
  evaluateAchievements,
  getPracticeStreakSummary,
  localDayKeyToNoonMs,
  MIN_PRACTICE_MOVES,
  pickNextAchievement,
} from '../../shared/practiceGrowth';
import type { GoRuleset } from '../../shared/rules';
import {
  clampKyu,
  type OpponentMode,
  type PlayerColor,
  type PlayerProfileState,
  type PlayGuidanceMode,
  STRONGEST_KYU,
  WEAKEST_KYU,
} from '../../shared/types';
import { formatAchievementProgressLabel } from '../core/achievementDisplay';
import { playUiTick } from '../core/gameSound';
import type { RecentGameEntry } from '../core/gameRouter';
import { type MistakeDrillItem, sortMistakesByPriority } from '../core/mistakeBook';
import type { GoThemeMode } from '../core/theme';
import { useLocalDayKey } from '../hooks/useLocalDayKey';
import { useAppLocale } from '../i18n';
import { BrandLogoIcon } from './BrandLogoIcon';
import { CharacterAvatar } from './CharacterAvatar';
import { MiniBoardThumbnail } from './MiniBoardThumbnail';
import { CornerFiligree, GameTokenPicker } from './ui/GameModalShell';
import { Button, IconButton, TouchTarget } from './ui/TouchControls';

export interface HomeViewProps {
  profile: PlayerProfileState;
  recentGames: RecentGameEntry[];
  mistakes: MistakeDrillItem[];
  themeMode: GoThemeMode;
  soundEnabled: boolean;
  canInstallPwa?: boolean;
  installingPwa?: boolean;
  onInstallPwa?: () => void;
  onToggleTheme: () => void;
  onToggleSound: () => void;
  onOpenSettings: () => void;
  onOpenFeedback?: () => void;
  defaultRuleset?: GoRuleset;
  playGuidanceMode?: PlayGuidanceMode;
  onChangePlayGuidanceMode?: (mode: PlayGuidanceMode) => void;
  onChangeLocale?: (locale: AppLocale) => void;
  accountLabel?: string;
  accountAvatarUrl?: string | null;
  accountLoggedIn?: boolean;
  accountCreditsBadge?: string | null;
  onOpenAccount?: () => void;
  onStartQuickGame: (opts: {
    opponentMode?: OpponentMode;
    guidanceMode?: PlayGuidanceMode;
    kyu: number;
    playerColor: PlayerColor;
    handicap: number;
    ruleset?: GoRuleset;
    enterSetup?: boolean;
  }) => void;
  onOpenPlay: (gameId: string) => void;
  onOpenReview: (gameId: string) => void;
  onPracticeMistake: (item: MistakeDrillItem) => void;
  onOpenPhotoImport: () => void;
  onImportSgfClick: () => void;
  onOpenGamesLibrary: () => void;
  onOpenDrillsBook: () => void;
  onOpenStats: () => void;
}

type ColorChoice = PlayerColor | 'random';

export function HomeView(props: HomeViewProps) {
  const { t } = useTranslation();
  const locale = useAppLocale();
  const [draftKyu, setDraftKyu] = useState<number>(props.profile.currentKyu);
  const [draftColor, setDraftColor] = useState<ColorChoice>('black');

  useEffect(() => {
    setDraftKyu(props.profile.currentKyu);
  }, [props.profile.currentKyu]);

  const featuredGame = useMemo(() => {
    return (
      props.recentGames.find((g) => !g.studyMode && !isGameFinished(g)) ??
      props.recentGames[0] ??
      null
    );
  }, [props.recentGames]);

  const prioritizedMistakes = useMemo(
    () => sortMistakesByPriority(props.mistakes),
    [props.mistakes],
  );
  const unsolvedMistakes = useMemo(
    () => prioritizedMistakes.filter((m) => m.solvedCount === 0),
    [prioritizedMistakes],
  );
  const masteredCount = prioritizedMistakes.length - unsolvedMistakes.length;
  const nextDrill = unsolvedMistakes[0] ?? prioritizedMistakes[0] ?? null;

  const rankText = formatStandardRankForLocale(props.profile.currentKyu, locale);
  const localDayKey = useLocalDayKey();
  const growthSummary = useMemo(() => {
    const anchorMs = localDayKeyToNoonMs(localDayKey);
    const streak = getPracticeStreakSummary(props.profile, anchorMs);
    const achievements = evaluateAchievements(props.profile, anchorMs);
    const unlockedCount = achievements.filter((a) => a.unlocked).length;
    const nextSeal = pickNextAchievement(achievements);
    return {
      streak,
      achievements,
      unlockedCount,
      nextSeal,
    };
  }, [props.profile, localDayKey]);

  const dailyProgressPct = growthSummary.streak.dailyGoalDone ? 100 : 0;

  const handleStartRanked = () => {
    const resolvedColor: PlayerColor =
      draftColor === 'random' ? (Math.random() < 0.5 ? 'black' : 'white') : draftColor;
    props.onStartQuickGame({
      opponentMode: 'ai',
      guidanceMode: props.playGuidanceMode ?? 'guided',
      kyu: draftKyu,
      playerColor: resolvedColor,
      handicap: 0,
      ruleset: props.defaultRuleset,
    });
  };

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-5 px-4 pt-[calc(1rem+var(--app-safe-top))] pb-[calc(1.5rem+var(--app-safe-bottom))] sm:px-7">
      {/* 一、山门顶栏：毛笔书法牌匾「弈境」+ 朱砂印章 + 场馆入口 */}
      <header className="go-lacquer-frame relative flex flex-wrap items-center justify-between gap-3 rounded-lg px-5 py-3.5">
        <CornerFiligree />

        <div className="flex items-center gap-3.5">
          <BrandLogoIcon className="h-11 w-11 shrink-0 drop-shadow-[0_4px_12px_rgba(109,40,217,0.35)]" />
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="go-font-brush text-3xl leading-none tracking-wider text-[var(--go-text-1)] sm:text-[34px]">
                {t('common.brand')}
              </h1>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-[var(--go-text-3)]">
              <span className="go-font-display font-bold text-[var(--go-accent-text)] tabular-nums">
                {rankText}
              </span>
              <span>·</span>
              <span className="go-font-display tabular-nums">
                {t('home.recordSummary', { wins: props.profile.wins, losses: props.profile.losses })}
              </span>
              {growthSummary.streak.currentStreakDays > 0 && (
                <>
                  <span className="hidden sm:inline">·</span>
                  <span className="go-font-display hidden items-center gap-1 font-semibold text-[var(--go-accent-text)] tabular-nums sm:inline-flex">
                    <Flame className="h-3 w-3 text-amber-400" />
                    {t('growth.streakActive', { days: growthSummary.streak.currentStreakDays })}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* 游戏场馆入口 + 外观/声效/设置 */}
        <nav aria-label={t('nav.home')} className="flex flex-wrap items-center gap-1.5">
          <Button variant="ghost" size="sm" onClick={props.onOpenGamesLibrary} className="go-font-display gap-1.5">
            <ScrollText className="h-3.5 w-3.5 text-[var(--go-accent)]" />
            <span>{t('nav.games')}</span>
          </Button>
          <Button variant="ghost" size="sm" onClick={props.onOpenDrillsBook} className="go-font-display gap-1.5">
            <Target className="h-3.5 w-3.5 text-rose-400" />
            <span>{t('nav.drills')}</span>
            {unsolvedMistakes.length > 0 && (
              <span className="go-seal px-1.5 py-0.5 text-xs font-bold tabular-nums">
                {unsolvedMistakes.length}
              </span>
            )}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={props.onOpenStats}
            aria-label={t('nav.stats')}
            className="go-font-display gap-1.5"
          >
            <TrendingUp className="h-3.5 w-3.5 text-emerald-400" />
            <span className="hidden sm:inline">{t('nav.stats')}</span>
          </Button>
          <span className="hidden h-5 w-px bg-[var(--go-line)] sm:block" aria-hidden="true" />
          <IconButton
            tone="outlined"
            size="md"
            onClick={props.onOpenPhotoImport}
            title={t('home.photoImport')}
            aria-label={t('home.photoImport')}
          >
            <ScanLine className="h-4 w-4" />
          </IconButton>
          <IconButton
            tone="outlined"
            size="md"
            onClick={props.onImportSgfClick}
            title={t('home.importSgf')}
            aria-label={t('home.importSgf')}
          >
            <FileUp className="h-4 w-4" />
          </IconButton>
          {props.onChangeLocale && (
            <div
              role="group"
              aria-label={t('common.selectLanguage')}
              className="hidden items-center gap-0.5 rounded-full border border-[var(--go-line-strong)] bg-[var(--go-surface-2)]/80 p-0.5 sm:inline-flex"
            >
              {APP_LOCALES.map((loc) => {
                const active = locale === loc;
                return (
                  <button
                    key={loc}
                    type="button"
                    aria-pressed={active}
                    title={LOCALE_NATIVE_LABELS[loc]}
                    aria-label={LOCALE_NATIVE_LABELS[loc]}
                    onClick={() => {
                      playUiTick('switch');
                      props.onChangeLocale?.(loc);
                    }}
                    className={[
                      'min-h-7 min-w-7 rounded-full px-2 text-xs font-semibold transition',
                      active
                        ? 'bg-[var(--go-accent-soft)] text-[var(--go-accent-text)]'
                        : 'text-[var(--go-text-3)] hover:text-[var(--go-text-1)]',
                    ].join(' ')}
                  >
                    {LOCALE_SHORT_LABELS[loc]}
                  </button>
                );
              })}
            </div>
          )}
          {props.canInstallPwa && props.onInstallPwa && (
            <Button
              variant="warm"
              size="xs"
              disabled={props.installingPwa}
              onClick={props.onInstallPwa}
              aria-label={t('nav.installApp')}
              title={t('nav.installApp')}
              className="gap-1"
            >
              <Download className="h-3.5 w-3.5" />
              <span className="hidden md:inline">
                {props.installingPwa ? t('nav.installing') : t('nav.installApp')}
              </span>
            </Button>
          )}
          <IconButton
            tone="outlined"
            size="md"
            onClick={props.onToggleTheme}
            title={t('nav.themeToggle')}
            aria-label={t('nav.themeToggle')}
          >
            {props.themeMode === 'night' ? (
              <Sun className="h-4 w-4 text-[var(--go-accent)]" />
            ) : (
              <Moon className="h-4 w-4 text-[var(--go-accent)]" />
            )}
          </IconButton>
          <IconButton
            tone="outlined"
            size="md"
            onClick={props.onToggleSound}
            title={t('nav.soundToggle')}
            aria-label={t('nav.soundToggle')}
          >
            {props.soundEnabled ? (
              <Volume2 className="h-4 w-4 text-[var(--go-accent)]" />
            ) : (
              <VolumeX className="h-4 w-4" />
            )}
          </IconButton>
          {props.onOpenFeedback && (
            <IconButton
              tone="outlined"
              size="md"
              data-feedback-exclude="true"
              onClick={props.onOpenFeedback}
              title={t('nav.feedback')}
              aria-label={t('nav.feedback')}
            >
              <MessageSquareWarning className="h-4 w-4" />
            </IconButton>
          )}
          <IconButton
            tone="outlined"
            size="md"
            onClick={props.onOpenSettings}
            title={t('nav.settings')}
            aria-label={t('nav.settings')}
          >
            <Settings className="h-4 w-4" />
          </IconButton>
          {props.onOpenAccount && (
            <button
              type="button"
              data-feedback-redact="true"
              onClick={props.onOpenAccount}
              aria-label={
                props.accountLoggedIn
                  ? `${t('nav.account')}: ${props.accountLabel ?? t('common.characters.hikaruShort')}`
                  : t('nav.login')
              }
              title={
                props.accountLoggedIn
                  ? `${t('nav.account')} · ${props.accountLabel ?? t('common.characters.hikaruShort')}`
                  : t('nav.login')
              }
              className="go-font-display inline-flex min-h-9 items-center gap-1.5 rounded-full border border-[var(--go-line-strong)] bg-[var(--go-surface-2)]/85 py-1 pr-2.5 pl-1 text-xs font-semibold text-[var(--go-text-1)] transition hover:border-[var(--go-accent-border)] hover:text-[var(--go-accent-text)]"
            >
              <CharacterAvatar
                character="hikaru"
                size="xs"
                customAvatarUrl={props.accountAvatarUrl}
                decorative
              />
              <span className="max-w-[72px] truncate">
                {props.accountLoggedIn
                  ? (props.accountLabel ?? t('common.characters.hikaruShort'))
                  : t('nav.login')}
              </span>
              {props.accountLoggedIn && props.accountCreditsBadge && (
                <span className="rounded-full bg-[var(--go-accent-soft)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--go-accent-text)] tabular-nums">
                  {props.accountCreditsBadge}
                </span>
              )}
            </button>
          )}
        </nav>
      </header>

      {/* 一点五、今日修行目标 & 下一枚印章真实进度（替代旧版虚拟进度条） */}
      <section
        aria-label={t('growth.dailyGoalLabel')}
        data-testid="home-practice-strip"
        className="go-lacquer-frame relative grid grid-cols-1 gap-3.5 rounded-lg px-4 py-3.5 sm:px-5 md:grid-cols-2 md:gap-5"
      >
        <CornerFiligree />

        {/* 左：今日 1 局 AI 修行目标 */}
        <div className="flex min-w-0 flex-col justify-between gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              {growthSummary.streak.dailyGoalDone ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
              ) : (
                <Flame className="h-4 w-4 shrink-0 text-[var(--go-accent)]" />
              )}
              <span className="go-font-display text-sm font-bold text-[var(--go-text-1)]">
                {growthSummary.streak.dailyGoalDone
                  ? t('growth.dailyGoalDone', {
                      count: growthSummary.streak.todayCount,
                      target: growthSummary.streak.dailyGoalTarget,
                    })
                  : t('growth.dailyGoalPending', {
                      count: growthSummary.streak.todayCount,
                      target: growthSummary.streak.dailyGoalTarget,
                    })}
              </span>
            </div>
            <span
              className={[
                'go-font-display shrink-0 rounded-full border px-2 py-0.5 text-xs font-semibold tabular-nums',
                growthSummary.streak.currentStreakDays > 0
                  ? 'border-[var(--go-accent-border)] bg-[var(--go-accent-soft)] text-[var(--go-accent-text)]'
                  : 'border-[var(--go-line)] bg-[var(--go-surface-2)]/75 text-[var(--go-text-3)]',
              ].join(' ')}
            >
              {growthSummary.streak.currentStreakDays > 0
                ? t('growth.streakActive', { days: growthSummary.streak.currentStreakDays })
                : t('growth.streakZero')}
            </span>
          </div>

          <div className="space-y-1.5">
            <div className="h-2 w-full overflow-hidden rounded-full border border-[var(--go-line-strong)] bg-black/30">
              <div
                data-testid="daily-goal-bar"
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: `${dailyProgressPct}%`,
                  background: growthSummary.streak.dailyGoalDone
                    ? 'linear-gradient(90deg, #10b981 0%, #34d399 100%)'
                    : 'linear-gradient(90deg, #ff7a18 0%, #ffd07a 100%)',
                }}
              />
            </div>
            <p className="text-xs text-[var(--go-text-3)]">
              {t('growth.dailyGoalRuleHint', { minMoves: MIN_PRACTICE_MOVES })}
            </p>
          </div>
        </div>

        {/* 右：下一枚印章真实进度（点击直达战绩印章墙） */}
        <button
          type="button"
          onClick={props.onOpenStats}
          data-testid="home-next-seal-btn"
          className="group flex min-w-0 flex-col justify-between gap-2 rounded-md border border-[var(--go-line)] bg-[var(--go-surface-2)]/55 px-3.5 py-2.5 text-left transition hover:border-[var(--go-accent-border)] hover:bg-[var(--go-surface-2)]/85"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              {growthSummary.nextSeal ? (
                <span className="go-seal-gold shrink-0 px-1.5 py-0.5 text-[11px] font-bold">
                  {t(`growth.seals.${growthSummary.nextSeal.id}.seal`)}
                </span>
              ) : (
                <Award className="h-4 w-4 shrink-0 text-[var(--go-accent)]" />
              )}
              <span className="go-font-display truncate text-sm font-bold text-[var(--go-text-1)]">
                {growthSummary.nextSeal
                  ? `${t('growth.nextSealLabel')} · ${t(`growth.seals.${growthSummary.nextSeal.id}.title`)}`
                  : t('growth.nextSealAllDone', { total: growthSummary.achievements.length })}
              </span>
            </div>
            <span className="go-font-display inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-[var(--go-accent-text)] tabular-nums">
              <span>
                {t('growth.sealsCount', {
                  unlocked: growthSummary.unlockedCount,
                  total: growthSummary.achievements.length,
                })}
              </span>
              <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
            </span>
          </div>

          <div className="space-y-1">
            <div className="h-2 w-full overflow-hidden rounded-full border border-[var(--go-line-strong)] bg-black/30">
              <div
                data-testid="next-seal-bar"
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: `${growthSummary.nextSeal ? growthSummary.nextSeal.progressPct : 100}%`,
                  background: 'linear-gradient(90deg, #ff7a18 0%, #ffd07a 100%)',
                }}
              />
            </div>
            <div className="flex items-center justify-between gap-2 text-xs text-[var(--go-text-3)] tabular-nums">
              <span className="truncate">
                {growthSummary.nextSeal
                  ? t(`growth.seals.${growthSummary.nextSeal.id}.desc`)
                  : t('growth.viewSealWall')}
              </span>
              {growthSummary.nextSeal && (
                <span className="go-font-display shrink-0 font-semibold text-[var(--go-text-2)]">
                  {formatAchievementProgressLabel(growthSummary.nextSeal, t)}
                </span>
              )}
            </div>
          </div>
        </button>
      </section>

      {/* 二、中央主战舞台：左（排位道场）+ 右（继续战局） */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* 模式 1：排位道场（人机闯段） */}
        <article className="go-lacquer-frame go-lattice-subtle relative flex flex-col justify-between gap-4 overflow-hidden rounded-lg p-6">
          <CornerFiligree />

          <div>
            <div className="flex items-center gap-2.5">
              <span
                className={[
                  'px-2 py-1.5 text-xs font-bold',
                  props.playGuidanceMode === 'match' ? 'go-seal-gold' : 'go-seal',
                ].join(' ')}
              >
                {props.playGuidanceMode === 'match'
                  ? t('home.matchSeal')
                  : t('home.aiCoachSeal')}
              </span>
              <div>
                <h2 className="go-font-display text-xl font-bold tracking-wider text-[var(--go-text-1)]">
                  {t('home.aiCoachCardTitle')}
                </h2>
              </div>
            </div>

            {/* 级段位毛笔行楷步进坛 */}
            <div className="mt-5 flex items-center justify-between gap-3 rounded-md border border-[var(--go-accent-border)] bg-[var(--go-surface-2)]/70 px-4 py-3 shadow-[inset_0_2px_8px_rgba(0,0,0,0.35)]">
              <IconButton
                tone="outlined"
                size="md"
                disabled={draftKyu >= WEAKEST_KYU}
                onClick={() => {
                  playUiTick('switch');
                  setDraftKyu((k) => clampKyu(k + 1));
                }}
                aria-label={t('home.decreaseStrength')}
              >
                <Minus className="h-4 w-4" />
              </IconButton>

              <div className="flex flex-col items-center text-center">
                <span className="go-font-brush text-4xl leading-none tracking-wide text-[var(--go-accent-text)]">
                  {formatStandardRankForLocale(draftKyu, locale)}
                </span>
                <span className="go-font-display mt-1 text-xs text-[var(--go-text-3)]">
                  {describeRankStageForLocale(draftKyu, locale)}
                </span>
              </div>

              <IconButton
                tone="outlined"
                size="md"
                disabled={draftKyu <= STRONGEST_KYU}
                onClick={() => {
                  playUiTick('switch');
                  setDraftKyu((k) => clampKyu(k - 1));
                }}
                aria-label={t('home.increaseStrength')}
              >
                <Plus className="h-4 w-4" />
              </IconButton>
            </div>

            {/* 黑白执子棋牌 */}
            <div
              role="radiogroup"
              aria-label={t('home.sideChoice')}
              className="mt-3.5 grid grid-cols-3 gap-2"
            >
              {(
                [
                  { value: 'black', label: t('home.playBlack'), stone: 'black' as const },
                  { value: 'white', label: t('home.playWhite'), stone: 'white' as const },
                  { value: 'random', label: t('home.playRandom'), stone: null },
                ] as const
              ).map((item) => {
                const selected = draftColor === item.value;
                return (
                  <button
                    key={item.value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => {
                      playUiTick('switch');
                      setDraftColor(item.value);
                    }}
                    className={[
                      'go-font-display relative flex min-h-10 items-center justify-center gap-1.5 rounded-md border text-xs transition-all duration-150 sm:text-sm',
                      selected
                        ? 'border-[var(--go-accent-border)] bg-[linear-gradient(180deg,rgba(255,190,94,0.28),rgba(180,92,16,0.2))] font-bold text-[var(--go-accent-text)] shadow-[0_2px_0_rgba(120,56,10,0.68)]'
                        : 'border-[var(--go-line)] bg-[var(--go-surface-2)]/70 font-medium text-[var(--go-text-2)] shadow-[0_2px_0_rgba(0,0,0,0.28)] hover:border-[var(--go-accent-border)]',
                    ].join(' ')}
                  >
                    <TouchTarget axis="vertical" />
                    {item.stone && (
                      <span
                        className={[
                          'h-3 w-3 rounded-full shadow-[0_1px_3px_rgba(0,0,0,0.5)]',
                          item.stone === 'black'
                            ? 'bg-[radial-gradient(circle_at_35%_30%,#6b7280,#18181b_55%,#050507)] ring-1 ring-white/25'
                            : 'bg-[radial-gradient(circle_at_35%_30%,#ffffff,#f3efe6_62%,#beb6a6)] ring-1 ring-stone-400/50',
                        ].join(' ')}
                      />
                    )}
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 指导棋 / 对战模式选择 */}
          <div className="space-y-1.5">
            <GameTokenPicker
              ariaLabel={t('newGame.guidanceModeAria')}
              columnsClass="grid-cols-2"
              value={props.playGuidanceMode ?? 'guided'}
              onChange={(mode) => props.onChangePlayGuidanceMode?.(mode)}
              options={[
                {
                  value: 'guided',
                  label: t('newGame.guidedMode'),
                  sublabel: t('newGame.guidedModeDesc'),
                },
                {
                  value: 'match',
                  label: t('newGame.matchMode'),
                  sublabel: t('newGame.matchModeDesc'),
                },
              ]}
            />
          </div>

          <Button
            variant="primary"
            size="md"
            onClick={handleStartRanked}
            className="h-12 w-full justify-center gap-2 rounded-md text-base tracking-widest"
          >
            <Swords className="h-4.5 w-4.5" />
            <span>{t('home.startGame')}</span>
          </Button>
        </article>

        {/* 模式 2：继续战局（立体迷你棋盘预览） */}
        <article className="go-lacquer-frame go-lattice-subtle relative flex flex-col justify-between gap-4 overflow-hidden rounded-lg p-6">
          <CornerFiligree />

          {featuredGame ? (
            <div className="flex flex-1 flex-col items-start gap-5 sm:flex-row sm:items-center">
              <div className="go-board-slab shrink-0 p-1 pb-2.5">
                <MiniBoardThumbnail gameId={featuredGame.gameId} size={150} />
              </div>

              <div className="min-w-0 flex-1">
                <h2 className="go-font-display truncate text-xl font-bold tracking-wide text-[var(--go-text-1)]">
                  {featuredGame.title}
                </h2>
                <div className="mt-1.5 flex flex-wrap items-center gap-2 text-sm text-[var(--go-text-2)]">
                  <span className="go-font-display tabular-nums">
                    {t('common.moveNumber', { n: featuredGame.moveCount })}
                  </span>
                  <span className="text-[var(--go-line-strong)]">|</span>
                  <span>
                    {featuredGame.opponentMode === 'human'
                      ? t('home.humanModeBtn')
                      : featuredGame.playerColor === 'black'
                        ? t('common.black')
                        : t('common.white')}
                  </span>
                  <span className="text-[var(--go-line-strong)]">|</span>
                  <span>
                    {formatGameRuleSummaryForLocale(
                      {
                        ruleset: featuredGame.ruleset,
                        handicap: featuredGame.handicap,
                        komi: featuredGame.komi,
                      },
                      locale,
                    )}
                  </span>
                </div>
                {isGameFinished(featuredGame) && (
                  <p className="go-font-display mt-1.5 text-sm font-bold text-[var(--go-badge-emerald-text)]">
                    {formatGameResultForLocale(featuredGame, locale)}
                  </p>
                )}

                <div className="mt-5 flex flex-wrap items-center gap-2.5">
                  {!featuredGame.studyMode && !isGameFinished(featuredGame) ? (
                    <>
                      <Button
                        variant="emerald"
                        size="md"
                        onClick={() => props.onOpenPlay(featuredGame.gameId)}
                        className="gap-1.5"
                      >
                        <Play className="h-3.5 w-3.5 fill-current" />
                        <span>{t('home.resumeGame')}</span>
                      </Button>
                      <Button
                        variant="secondary"
                        size="md"
                        onClick={() => props.onOpenReview(featuredGame.gameId)}
                        className="gap-1.5"
                      >
                        <BookOpen className="h-3.5 w-3.5" />
                        <span>{t('home.reviewGame')}</span>
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button
                        variant="emerald"
                        size="md"
                        onClick={() => props.onOpenReview(featuredGame.gameId)}
                        className="gap-1.5"
                      >
                        <BookOpen className="h-3.5 w-3.5" />
                        <span>{t('home.reviewGame')}</span>
                      </Button>
                      <Button
                        variant="secondary"
                        size="md"
                        onClick={() => props.onOpenPlay(featuredGame.gameId)}
                        className="gap-1.5"
                      >
                        <Play className="h-3.5 w-3.5" />
                        <span>{t('games.openBtn')}</span>
                      </Button>
                    </>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="flex flex-1 flex-col items-start gap-5 sm:flex-row sm:items-center">
              <div className="go-board-slab shrink-0 p-1 pb-2.5">
                <MiniBoardThumbnail size={150} />
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="go-font-display text-xl font-bold text-[var(--go-text-1)]">
                  {t('home.continueTitle')}
                </h2>
                <p className="mt-1.5 text-sm leading-relaxed text-[var(--go-text-2)]">
                  {t('home.noGamesYet')}
                </p>
              </div>
            </div>
          )}
        </article>
      </section>

      {/* 三、双副模式战牌：双人博弈 & 摆题沙盒 / 残局错题闯关 */}
      <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {/* 模式 3：双人博弈 & 摆题沙盒 */}
        <article className="go-lacquer-frame relative flex flex-col justify-between gap-4 overflow-hidden rounded-lg p-5">
          <CornerFiligree />

          <div className="flex items-start gap-3">
            <span className="go-seal-gold shrink-0 px-2 py-1.5 text-xs font-bold">
              {t('home.sandboxSeal')}
            </span>
            <div>
              <h3 className="go-font-display text-lg font-bold tracking-wide text-[var(--go-text-1)]">
                {t('home.sandboxCardTitle')}
              </h3>
              <p className="mt-1 text-sm leading-relaxed text-[var(--go-text-2)]">
                {t('home.sandboxCardSubtitle')}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              variant="secondary"
              size="md"
              onClick={() =>
                props.onStartQuickGame({
                  opponentMode: 'human',
                  kyu: draftKyu,
                  playerColor: 'black',
                  handicap: 0,
                  ruleset: props.defaultRuleset ?? 'chinese',
                })
              }
              className="gap-1.5"
            >
              <Users className="h-3.5 w-3.5 text-[var(--go-accent)]" />
              <span>{t('home.humanModeBtn')}</span>
            </Button>
            <Button
              variant="warm"
              size="md"
              onClick={() =>
                props.onStartQuickGame({
                  opponentMode: 'human',
                  kyu: draftKyu,
                  playerColor: 'black',
                  handicap: 0,
                  ruleset: props.defaultRuleset ?? 'chinese',
                  enterSetup: true,
                })
              }
              className="gap-1.5"
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              <span>{t('home.freeSetupSandboxBtn')}</span>
            </Button>
          </div>
        </article>

        {/* 模式 4：残局错题闯关 */}
        <article className="go-lacquer-frame relative flex flex-col justify-between gap-4 overflow-hidden rounded-lg p-5">
          <CornerFiligree />

          <div className="flex items-start gap-3">
            <span className="go-seal shrink-0 px-2 py-1.5 text-xs font-bold">
              {t('home.drillsSeal')}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline gap-2.5">
                <h3 className="go-font-display text-lg font-bold tracking-wide text-[var(--go-text-1)]">
                  {t('home.drillsHeroTitle')}
                </h3>
                {props.mistakes.length > 0 && (
                  <span className="go-font-display text-xs text-[var(--go-text-3)] tabular-nums">
                    {t('home.drillsProgressBadge', {
                      pending: unsolvedMistakes.length,
                      mastered: masteredCount,
                    })}
                  </span>
                )}
              </div>
              <p className="mt-1 text-sm leading-relaxed text-[var(--go-text-2)]">
                {nextDrill
                  ? t('home.nextDrillSummary', {
                      title: nextDrill.gameTitle,
                      moveNum: nextDrill.moveNum,
                      grade: t(`grades.${nextDrill.grade}`, {
                        defaultValue: nextDrill.gradeLabelZh,
                      }),
                      ptLoss: nextDrill.ptLoss.toFixed(1),
                    })
                  : t('home.drillsCardSubtitleEmpty')}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {nextDrill ? (
              <Button
                variant="primary"
                size="md"
                onClick={() => props.onPracticeMistake(nextDrill)}
                className="gap-1.5"
              >
                <Flame className="h-3.5 w-3.5" />
                <span>{t('home.challengeNextDrill')}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            ) : (
              <Button
                variant="secondary"
                size="md"
                onClick={props.onOpenDrillsBook}
                className="gap-1.5"
              >
                <Target className="h-3.5 w-3.5 text-rose-400" />
                <span>{t('home.browseDrillsBtn')}</span>
              </Button>
            )}
            <Button
              variant="ghost"
              size="md"
              onClick={props.onOpenDrillsBook}
              className="go-font-display"
            >
              {t('home.allDrillsCount', { count: props.mistakes.length })}
            </Button>
          </div>
        </article>
      </section>
    </div>
  );
}
