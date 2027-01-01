import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Award,
  BookOpen,
  Calendar,
  CheckCircle2,
  Flame,
  Info,
  Swords,
  Target,
  TrendingUp,
} from 'lucide-react';
import {
  describeRankStageForLocale,
  formatStandardRankForLocale,
} from '../../shared/i18n';
import {
  type AchievementCategory,
  buildOpponentRankTrend,
  buildPracticeHeatmap28Days,
  evaluateAchievements,
  getPracticeStreakSummary,
  hasLegacyStatsBeforePracticeLog,
  localDayKeyToNoonMs,
  MIN_PRACTICE_MOVES,
} from '../../shared/practiceGrowth';
import { clampKyu, type PlayerProfileState } from '../../shared/types';
import { formatAchievementProgressLabel } from '../core/achievementDisplay';
import type { RecentGameEntry } from '../core/gameRouter';
import {
  formatTacticalTagZh,
  type MistakeDrillItem,
  sortMistakesByPriority,
} from '../core/mistakeBook';
import { useLocalDayKey } from '../hooks/useLocalDayKey';
import { useAppLocale } from '../i18n';
import { CornerFiligree } from './ui/GameModalShell';
import { Button } from './ui/TouchControls';

export interface StatsAnalysisViewProps {
  profile: PlayerProfileState;
  games: RecentGameEntry[];
  mistakes: MistakeDrillItem[];
  onStartNewGame: () => void;
  onOpenDrills: () => void;
  onPracticeMistake: (item: MistakeDrillItem) => void;
  onOpenGames: () => void;
}

type SealFilter = 'all' | AchievementCategory;

const HEATMAP_LEVEL_CLASSES: Record<0 | 1 | 2 | 3, string> = {
  0: 'border-[var(--go-line)] bg-[var(--go-surface-2)]/75',
  1: 'border-amber-400/40 bg-amber-500/30',
  2: 'border-amber-300/65 bg-amber-400/55',
  3: 'border-orange-300/85 bg-gradient-to-br from-orange-400 to-amber-300 shadow-[0_0_10px_-2px_rgba(251,146,60,0.65)]',
};

export function StatsAnalysisView({
  profile,
  games,
  mistakes,
  onStartNewGame,
  onOpenDrills,
  onPracticeMistake,
  onOpenGames,
}: StatsAnalysisViewProps) {
  const { t } = useTranslation();
  const locale = useAppLocale();
  const localDayKey = useLocalDayKey();
  const [sealFilter, setSealFilter] = useState<SealFilter>('all');

  const rankText = formatStandardRankForLocale(profile.currentKyu, locale);
  const bestRankText =
    profile.bestKyu !== null ? formatStandardRankForLocale(profile.bestKyu, locale) : rankText;
  const totalFinished = profile.wins + profile.losses;
  const winRatePct =
    totalFinished > 0 ? Math.round((profile.wins / totalFinished) * 100) : 0;

  const practiceInsights = useMemo(() => {
    const anchorMs = localDayKeyToNoonMs(localDayKey);
    const streak = getPracticeStreakSummary(profile, anchorMs);
    const heatmap = buildPracticeHeatmap28Days(profile, anchorMs);
    const trend = buildOpponentRankTrend(profile);
    const achievements = evaluateAchievements(profile, anchorMs);
    const unlockedCount = achievements.filter((a) => a.unlocked).length;
    const showLegacyNotice = hasLegacyStatsBeforePracticeLog(profile);
    return {
      streak,
      heatmap,
      trend,
      achievements,
      unlockedCount,
      showLegacyNotice,
    };
  }, [profile, localDayKey]);

  const filteredAchievements = useMemo(
    () =>
      sealFilter === 'all'
        ? practiceInsights.achievements
        : practiceInsights.achievements.filter((a) => a.category === sealFilter),
    [practiceInsights.achievements, sealFilter],
  );

  const trendChartGeometry = useMemo(() => {
    const pts = practiceInsights.trend;
    if (pts.length === 0) return null;

    const width = 360;
    const height = 160;
    const padLeft = 46;
    const padRight = 16;
    const padTop = 18;
    const padBottom = 26;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;

    // 数值越小越强（-5 为 6 段，25 为 25 级），图上方代表更强对手
    const rawMin = Math.min(...pts.map((p) => p.opponentKyu));
    const rawMax = Math.max(...pts.map((p) => p.opponentKyu));
    const topKyu = clampKyu(rawMin - 1);
    const bottomKyu = clampKyu(rawMax + 1);
    const kyuSpan = Math.max(1, bottomKyu - topKyu);
    const midKyu = clampKyu(Math.round((topKyu + bottomKyu) / 2));

    const mapY = (kyu: number) => padTop + ((kyu - topKyu) / kyuSpan) * plotH;
    const mapX = (idx: number) =>
      pts.length === 1 ? padLeft + plotW / 2 : padLeft + (idx / (pts.length - 1)) * plotW;

    const coords = pts.map((p, idx) => ({
      ...p,
      x: Number(mapX(idx).toFixed(1)),
      y: Number(mapY(p.opponentKyu).toFixed(1)),
    }));

    const pathD = coords
      .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x} ${c.y}`)
      .join(' ');

    const yTicks = Array.from(new Set([topKyu, midKyu, bottomKyu])).map((kyu) => ({
      kyu,
      y: Number(mapY(kyu).toFixed(1)),
      label: formatStandardRankForLocale(kyu, locale),
    }));

    return { width, height, padLeft, padRight, padBottom, coords, pathD, yTicks };
  }, [locale, practiceInsights.trend]);

  const drillStats = useMemo(() => {
    const prioritized = sortMistakesByPriority(mistakes);
    const unsolved = prioritized.filter((m) => m.solvedCount === 0);
    const mastered = prioritized.filter((m) => m.solvedCount > 0);
    const masteryPct =
      mistakes.length > 0 ? Math.round((mastered.length / mistakes.length) * 100) : 0;

    const tagMap = new Map<string, number>();
    for (const [tag, cnt] of Object.entries(profile.mistakeTagCounts)) {
      if (cnt > 0) tagMap.set(tag, (tagMap.get(tag) ?? 0) + cnt);
    }
    for (const m of mistakes) {
      for (const tag of m.tacticalTags) {
        tagMap.set(tag, (tagMap.get(tag) ?? 0) + 1);
      }
    }
    const sortedTags = [...tagMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
    const maxTagCount = sortedTags[0]?.[1] ?? 1;

    return {
      unsolved,
      mastered,
      masteryPct,
      sortedTags,
      maxTagCount,
    };
  }, [mistakes, profile.mistakeTagCounts]);

  const totalMovesPlayed = useMemo(
    () => games.reduce((acc, g) => acc + (g.moveCount || 0), 0),
    [games],
  );

  const localizedStages = [
    { key: 's1', title: t('stats.stages.s1Title'), rangeLabel: t('stats.stages.s1Range'), minKyu: 18, maxKyu: 25, focusZh: t('stats.stages.s1Focus') },
    { key: 's2', title: t('stats.stages.s2Title'), rangeLabel: t('stats.stages.s2Range'), minKyu: 10, maxKyu: 17, focusZh: t('stats.stages.s2Focus') },
    { key: 's3', title: t('stats.stages.s3Title'), rangeLabel: t('stats.stages.s3Range'), minKyu: 5, maxKyu: 9, focusZh: t('stats.stages.s3Focus') },
    { key: 's4', title: t('stats.stages.s4Title'), rangeLabel: t('stats.stages.s4Range'), minKyu: 1, maxKyu: 4, focusZh: t('stats.stages.s4Focus') },
    { key: 's5', title: t('stats.stages.s5Title'), rangeLabel: t('stats.stages.s5Range'), minKyu: -5, maxKyu: 0, focusZh: t('stats.stages.s5Focus') },
  ];

  const sealCategories: readonly SealFilter[] = ['all', 'games', 'wins', 'consistency', 'milestone'];

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-4 py-6 sm:px-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-xl font-bold tracking-tight text-[var(--go-text-1)]">{t('stats.title')}</h1>

        <Button variant="primary" size="md" onClick={onStartNewGame}>
          <Swords className="h-3.5 w-3.5" /> {t('stats.startRanked')}
        </Button>
      </div>

      <section className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <div className="go-card-lit rounded-2xl p-4">
          <div className="flex items-center gap-1.5 text-sm font-medium text-[var(--go-text-2)]">
            <Award className="h-4 w-4 text-[var(--go-accent)]" /> {t('stats.currentRank')}
          </div>
          <div className="mt-2 text-2xl font-bold text-[var(--go-text-1)]">{rankText}</div>
          <div className="mt-1 text-xs text-[var(--go-text-3)]">
            {describeRankStageForLocale(profile.currentKyu, locale)} · {t('stats.bestRank', { rank: bestRankText })}
          </div>
        </div>

        <div className="go-card rounded-2xl p-4">
          <div className="flex items-center gap-1.5 text-sm font-medium text-[var(--go-text-2)]">
            <TrendingUp className="h-4 w-4 text-emerald-400" /> {t('stats.totalRecord')}
          </div>
          <div className="mt-2 text-2xl font-bold text-[var(--go-text-1)] tabular-nums">
            {t('stats.winLoss', { wins: profile.wins, losses: profile.losses })}
          </div>
          <div className="mt-1 text-xs text-[var(--go-text-3)] tabular-nums">
            {totalFinished > 0 ? t('stats.winRate', { pct: winRatePct }) : t('stats.winRateEmpty')}
            {profile.streak > 1 ? t('stats.streak', { n: profile.streak }) : ''}
          </div>
        </div>

        <div className="go-card rounded-2xl p-4">
          <div className="flex items-center gap-1.5 text-sm font-medium text-[var(--go-text-2)]">
            <CheckCircle2 className="h-4 w-4 text-[var(--go-badge-emerald-text)]" /> {t('stats.drillProgress')}
          </div>
          <div className="mt-2 text-2xl font-bold text-[var(--go-text-1)] tabular-nums">
            {drillStats.mastered.length}{' '}
            <span className="text-sm font-normal text-[var(--go-text-3)]">
              {t('stats.drillTotal', { n: mistakes.length })}
            </span>
          </div>
          <div className="mt-1 text-xs text-[var(--go-text-3)] tabular-nums">
            {t('stats.drillMastery', { pct: drillStats.masteryPct, unsolved: drillStats.unsolved.length })}
          </div>
        </div>

        <div className="go-card rounded-2xl p-4">
          <div className="flex items-center gap-1.5 text-sm font-medium text-[var(--go-text-2)]">
            <BookOpen className="h-4 w-4 text-sky-400" /> {t('stats.gameVolume')}
          </div>
          <div className="mt-2 text-2xl font-bold text-[var(--go-text-1)] tabular-nums">
            {games.length} <span className="text-sm font-normal text-[var(--go-text-3)]">{t('stats.gamesUnit')}</span>
          </div>
          <div className="mt-1 text-xs text-[var(--go-text-3)] tabular-nums">
            {t('stats.totalMoves', { n: totalMovesPlayed })}
          </div>
        </div>
      </section>

      {practiceInsights.showLegacyNotice && (
        <div
          data-testid="legacy-data-notice"
          className="flex items-start gap-2.5 rounded-xl border border-[var(--go-accent-border)]/45 bg-[var(--go-accent-soft)]/50 px-4 py-3 text-xs leading-relaxed text-[var(--go-text-2)]"
        >
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--go-accent)]" />
          <p>{t('growth.legacyNotice', { minMoves: MIN_PRACTICE_MOVES })}</p>
        </div>
      )}

      {/* 成长可视化区：左（近 28 天热力图 + 连续天数） / 右（近局对手级别走势 + 胜负标注） */}
      <section className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* 近 28 天修行热力图 & 连续天数 */}
        <div
          data-testid="practice-heatmap-card"
          className="go-card flex flex-col justify-between gap-4 rounded-2xl p-5"
        >
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Calendar className="h-4 w-4 text-[var(--go-accent)]" />
                <h2 className="text-base font-bold text-[var(--go-text-1)]">
                  {t('growth.heatmapTitle')}
                </h2>
              </div>
              <span
                className={[
                  'go-font-display rounded-full px-2.5 py-0.5 text-xs font-semibold',
                  practiceInsights.streak.dailyGoalDone
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : 'border border-[var(--go-accent-border)]/50 bg-[var(--go-accent-soft)] text-[var(--go-accent-text)]',
                ].join(' ')}
              >
                {practiceInsights.streak.dailyGoalDone
                  ? t('growth.heatmapTodayDone')
                  : t('growth.heatmapTodayPending')}
              </span>
            </div>

            <p className="mt-1 text-xs text-[var(--go-text-3)]">
              {t('growth.heatmapSubtitle', { minMoves: MIN_PRACTICE_MOVES })}
            </p>

            {/* 连续天数指标胶囊 */}
            <div className="mt-3.5 flex flex-wrap items-center gap-2 text-xs tabular-nums">
              <span className="go-font-display inline-flex items-center gap-1 rounded-lg border border-[var(--go-accent-border)]/50 bg-[var(--go-accent-soft)] px-2.5 py-1 font-bold text-[var(--go-accent-text)]">
                <Flame className="h-3.5 w-3.5" />
                {t('growth.streakActive', { days: practiceInsights.streak.currentStreakDays })}
              </span>
              <span className="go-font-display rounded-lg border border-[var(--go-line)] bg-[var(--go-surface-2)] px-2.5 py-1 font-semibold text-[var(--go-text-2)]">
                {t('growth.streakBest', { days: practiceInsights.streak.bestStreakDays })}
              </span>
              <span className="go-font-display rounded-lg border border-[var(--go-line)] bg-[var(--go-surface-2)] px-2.5 py-1 text-[var(--go-text-2)]">
                {t('growth.heatmapActiveDays', { days: practiceInsights.streak.activeDaysInWindow })}
              </span>
            </div>

            {/* 28 天 7x4 热力格 */}
            <div
              role="list"
              aria-label={t('growth.heatmapTitle')}
              className="mt-4 grid grid-cols-7 gap-1.5 sm:gap-2"
            >
              {practiceInsights.heatmap.map((cell) => {
                const ariaLabel = t('growth.heatmapCellAria', {
                  date: cell.dayKey,
                  count: cell.count,
                });
                return (
                  <div
                    key={cell.dayKey}
                    role="listitem"
                    title={ariaLabel}
                    aria-label={ariaLabel}
                    data-day-key={cell.dayKey}
                    data-level={cell.level}
                    className={[
                      'flex aspect-square flex-col items-center justify-center rounded-md border text-[10px] font-semibold tabular-nums transition',
                      HEATMAP_LEVEL_CLASSES[cell.level],
                      cell.isToday ? 'ring-2 ring-[var(--go-accent)] ring-offset-1 ring-offset-transparent' : '',
                    ].join(' ')}
                  >
                    <span
                      className={
                        cell.level >= 2
                          ? 'text-stone-950 font-bold'
                          : cell.level === 1
                            ? 'text-[var(--go-accent-text)]'
                            : 'text-[var(--go-text-3)]/70'
                      }
                    >
                      {cell.count > 0 ? cell.count : cell.isToday ? cell.monthDayLabel : ''}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--go-text-3)]">
            <span className="truncate">
              {practiceInsights.streak.activeDaysInWindow === 0
                ? t('growth.heatmapEmpty', { minMoves: MIN_PRACTICE_MOVES })
                : `${practiceInsights.heatmap[0]?.monthDayLabel ?? ''} – ${practiceInsights.heatmap.at(-1)?.monthDayLabel ?? ''}`}
            </span>
            <div className="flex shrink-0 items-center gap-1">
              <span>{t('growth.heatmapLegendLess')}</span>
              {([0, 1, 2, 3] as const).map((lvl) => (
                <span
                  key={lvl}
                  aria-hidden="true"
                  className={`h-3 w-3 rounded-[3px] border ${HEATMAP_LEVEL_CLASSES[lvl]}`}
                />
              ))}
              <span>{t('growth.heatmapLegendMore')}</span>
            </div>
          </div>
        </div>

        {/* 近局对手级别走势（明确标注胜负与可自选难度说明，绝不冒充真实棋力） */}
        <div
          data-testid="opponent-trend-card"
          className="go-card flex flex-col justify-between gap-4 rounded-2xl p-5"
        >
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <TrendingUp className="h-4 w-4 text-emerald-400" />
                <h2 className="text-base font-bold text-[var(--go-text-1)]">
                  {t('growth.trendTitle')}
                </h2>
              </div>
              <div className="flex items-center gap-2.5 text-[11px] text-[var(--go-text-2)]">
                <span className="inline-flex items-center gap-1">
                  <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" aria-hidden="true" />
                  {t('growth.trendWin')}
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2.5 w-2.5 rounded-full border-2 border-rose-400 bg-rose-500/20" aria-hidden="true" />
                  {t('growth.trendLoss')}
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rotate-45 bg-amber-300" aria-hidden="true" />
                  {t('growth.trendDraw')}
                </span>
              </div>
            </div>

            <p className="mt-1 text-xs text-[var(--go-text-3)]">
              {t('growth.trendSubtitle', {
                count: practiceInsights.trend.length > 0 ? practiceInsights.trend.length : 20,
              })}
            </p>

            {!trendChartGeometry ? (
              <div className="go-subcard mt-4 rounded-xl px-4 py-10 text-center text-sm text-[var(--go-text-3)]">
                {t('growth.trendEmpty', { minMoves: MIN_PRACTICE_MOVES })}
              </div>
            ) : (
              <div className="go-subcard mt-4 rounded-xl p-3">
                <svg
                  viewBox={`0 0 ${trendChartGeometry.width} ${trendChartGeometry.height}`}
                  role="img"
                  aria-label={t('growth.trendChartAria')}
                  className="h-40 w-full overflow-visible"
                >
                  <title>{t('growth.trendChartAria')}</title>
                  {/* 水平网格与对手级别刻度 */}
                  {trendChartGeometry.yTicks.map((tk) => (
                    <g key={tk.kyu}>
                      <line
                        x1={trendChartGeometry.padLeft}
                        x2={trendChartGeometry.width - trendChartGeometry.padRight}
                        y1={tk.y}
                        y2={tk.y}
                        stroke="currentColor"
                        strokeOpacity={0.14}
                        strokeDasharray="3 3"
                      />
                      <text
                        x={trendChartGeometry.padLeft - 6}
                        y={tk.y + 3.5}
                        textAnchor="end"
                        fontSize="10"
                        fill="currentColor"
                        opacity={0.7}
                      >
                        {tk.label}
                      </text>
                    </g>
                  ))}

                  {/* 走势折线 */}
                  {trendChartGeometry.coords.length > 1 && (
                    <path
                      d={trendChartGeometry.pathD}
                      fill="none"
                      stroke="var(--go-accent, #f59e0b)"
                      strokeWidth="2"
                      strokeOpacity={0.75}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  )}

                  {/* 每局胜/负/和标点 */}
                  {trendChartGeometry.coords.map((pt) => {
                    const outcomeLabel =
                      pt.outcome === 'win'
                        ? t('growth.trendWin')
                        : pt.outcome === 'loss'
                          ? t('growth.trendLoss')
                          : t('growth.trendDraw');
                    const pointTitle = t('growth.trendPointAria', {
                      index: pt.index,
                      date: pt.dayKey,
                      rank: formatStandardRankForLocale(pt.opponentKyu, locale),
                      outcome: outcomeLabel,
                      moves: pt.moveCount,
                    });
                    return (
                      <g key={pt.gameId} data-outcome={pt.outcome}>
                        <title>{pointTitle}</title>
                        {pt.outcome === 'win' ? (
                          <circle
                            cx={pt.x}
                            cy={pt.y}
                            r={4.8}
                            fill="#34d399"
                            stroke="#064e3b"
                            strokeWidth="1.5"
                          />
                        ) : pt.outcome === 'loss' ? (
                          <circle
                            cx={pt.x}
                            cy={pt.y}
                            r={4.6}
                            fill="#1c1917"
                            stroke="#fb7185"
                            strokeWidth="2.2"
                          />
                        ) : (
                          <rect
                            x={pt.x - 3.8}
                            y={pt.y - 3.8}
                            width={7.6}
                            height={7.6}
                            transform={`rotate(45 ${pt.x} ${pt.y})`}
                            fill="#fcd34d"
                            stroke="#78350f"
                            strokeWidth="1.2"
                          />
                        )}
                      </g>
                    );
                  })}

                  {/* X 轴首尾日期标注 */}
                  <text
                    x={trendChartGeometry.padLeft}
                    y={trendChartGeometry.height - 6}
                    textAnchor="start"
                    fontSize="10"
                    fill="currentColor"
                    opacity={0.6}
                  >
                    {trendChartGeometry.coords[0]?.dayKey.slice(5)}
                  </text>
                  {trendChartGeometry.coords.length > 1 && (
                    <text
                      x={trendChartGeometry.width - trendChartGeometry.padRight}
                      y={trendChartGeometry.height - 6}
                      textAnchor="end"
                      fontSize="10"
                      fill="currentColor"
                      opacity={0.6}
                    >
                      {trendChartGeometry.coords.at(-1)?.dayKey.slice(5)}
                    </text>
                  )}
                </svg>
              </div>
            )}
          </div>

          <p className="text-xs leading-relaxed text-[var(--go-text-3)]">
            {t('growth.trendDisclaimer')}
          </p>
        </div>
      </section>

      {/* 精美成就印章墙（含分类筛选与真实进度条） */}
      <section
        data-testid="achievement-seal-wall"
        className="go-lacquer-frame relative rounded-2xl p-5"
      >
        <CornerFiligree />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <Award className="h-4.5 w-4.5 text-[var(--go-accent)]" />
              <h2 className="go-font-display text-base font-bold text-[var(--go-text-1)]">
                {t('growth.sealWallTitle')}
              </h2>
              <span className="go-seal-gold go-font-display rounded px-2 py-0.5 text-xs font-bold tabular-nums">
                {t('growth.sealsCount', {
                  unlocked: practiceInsights.unlockedCount,
                  total: practiceInsights.achievements.length,
                })}
              </span>
            </div>
            <p className="mt-1 text-xs text-[var(--go-text-3)]">
              {t('growth.sealWallSubtitle')}
            </p>
          </div>

          <div
            role="tablist"
            aria-label={t('growth.sealWallTitle')}
            className="flex flex-wrap items-center gap-1.5"
          >
            {sealCategories.map((cat) => {
              const active = sealFilter === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSealFilter(cat)}
                  className={[
                    'go-font-display any-pointer-coarse:min-h-9 rounded-full border px-2.5 py-1 text-xs font-semibold transition',
                    active
                      ? 'border-[var(--go-accent-border)] bg-[var(--go-accent-soft)] text-[var(--go-accent-text)]'
                      : 'border-[var(--go-line)] bg-[var(--go-surface-2)]/70 text-[var(--go-text-3)] hover:text-[var(--go-text-1)]',
                  ].join(' ')}
                >
                  {t(`growth.sealCategories.${cat}`)}
                </button>
              );
            })}
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {filteredAchievements.map((item) => {
            const stampClass = item.unlocked
              ? item.category === 'consistency' || item.category === 'wins'
                ? 'go-seal'
                : 'go-seal-gold'
              : 'border border-[var(--go-line-strong)] bg-[var(--go-surface-3)]/70 text-[var(--go-text-3)]';

            return (
              <article
                key={item.id}
                data-seal-id={item.id}
                data-unlocked={item.unlocked ? 'true' : 'false'}
                className={[
                  'flex flex-col justify-between gap-3 rounded-xl border p-3.5 transition',
                  item.unlocked
                    ? 'border-[var(--go-accent-border)]/70 bg-[linear-gradient(180deg,rgba(255,190,94,0.12),rgba(20,16,12,0.22))] shadow-[0_6px_18px_-10px_rgba(255,168,72,0.45)]'
                    : 'border-[var(--go-line)] bg-[var(--go-surface-2)]/65 opacity-85',
                ].join(' ')}
              >
                <div className="flex items-start gap-3">
                  <span
                    className={`go-font-brush grid h-11 w-11 shrink-0 place-items-center rounded-md text-xs font-bold tracking-wider ${stampClass}`}
                  >
                    {t(`growth.seals.${item.id}.seal`)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1.5">
                      <h3 className="go-font-display truncate text-sm font-bold text-[var(--go-text-1)]">
                        {t(`growth.seals.${item.id}.title`)}
                      </h3>
                      <span
                        className={[
                          'shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold',
                          item.unlocked
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-[var(--go-surface-3)] text-[var(--go-text-3)]',
                        ].join(' ')}
                      >
                        {item.unlocked ? t('growth.sealUnlocked') : t('growth.sealLocked')}
                      </span>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-[var(--go-text-2)]">
                      {t(`growth.seals.${item.id}.desc`)}
                    </p>
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/30">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{
                        width: `${item.progressPct}%`,
                        background: item.unlocked
                          ? 'linear-gradient(90deg, #10b981 0%, #34d399 100%)'
                          : 'linear-gradient(90deg, #ff7a18 0%, #ffd07a 100%)',
                      }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-[var(--go-text-3)] tabular-nums">
                    <span>{formatAchievementProgressLabel(item, t)}</span>
                    <span>{item.progressPct}%</span>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <section className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <div className="go-card flex flex-col justify-between rounded-2xl p-5">
          <div>
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-[var(--go-text-1)]">{t('stats.weaknessTitle')}</h2>
              <button
                type="button"
                onClick={onOpenDrills}
                className="text-sm font-medium text-[var(--go-accent-text)] hover:underline"
              >
                {t('stats.enterDrills')}
              </button>
            </div>
            <p className="mt-1 text-sm text-[var(--go-text-2)]">
              {t('stats.weaknessDesc')}
            </p>

            {drillStats.sortedTags.length === 0 ? (
              <div className="go-subcard mt-6 rounded-xl px-4 py-10 text-center text-sm text-[var(--go-text-3)]">
                {t('stats.weaknessEmpty')}
              </div>
            ) : (
              <div className="mt-4 space-y-3">
                {drillStats.sortedTags.map(([tag, count]) => {
                  const pct = Math.max(10, Math.round((count / drillStats.maxTagCount) * 100));
                  const matchedDrill =
                    drillStats.unsolved.find((m) => m.tacticalTags.includes(tag)) ??
                    mistakes.find((m) => m.tacticalTags.includes(tag));
                  return (
                    <div key={tag} className="space-y-1.5">
                      <div className="flex items-center justify-between text-sm">
                        <span className="font-semibold text-[var(--go-text-1)]">
                          {formatTacticalTagZh(tag)}
                        </span>
                        <div className="flex items-center gap-2.5">
                          <span className="text-[var(--go-text-3)] tabular-nums">
                            {t('stats.occurrences', { n: count })}
                          </span>
                          {matchedDrill && (
                            <button
                              type="button"
                              onClick={() => onPracticeMistake(matchedDrill)}
                              className="text-xs font-semibold text-[var(--go-accent-text)] hover:underline"
                            >
                              {t('stats.practiceSpecific')}
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--go-surface-3)]">
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${pct}%`,
                            background: 'linear-gradient(90deg, #ff7a18 0%, #ffc26b 100%)',
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {drillStats.unsolved[0] && (
            <div className="go-subcard mt-5 flex items-center justify-between gap-3 rounded-xl px-3.5 py-2.5">
              <div className="min-w-0 text-xs text-[var(--go-text-2)]">
                <span className="font-semibold text-[var(--go-text-1)]">{t('stats.recommendTitle')}</span>
                {drillStats.unsolved[0].gameTitle} · {t('common.moveNumber', { n: drillStats.unsolved[0].moveNum })} (-
                {drillStats.unsolved[0].ptLoss.toFixed(1)})
              </div>
              <Button variant="primary" size="sm" onClick={() => onPracticeMistake(drillStats.unsolved[0]!)}>
                <Flame className="h-3.5 w-3.5" /> {t('stats.recommendNow')}
              </Button>
            </div>
          )}
        </div>

        <div className="go-card flex flex-col justify-between rounded-2xl p-5">
          <div>
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-[var(--go-text-1)]">{t('stats.roadmapTitle')}</h2>
              <button
                type="button"
                onClick={onOpenGames}
                className="text-sm font-medium text-[var(--go-text-2)] hover:text-[var(--go-text-1)]"
              >
                {t('stats.historyGames', { n: games.length })}
              </button>
            </div>

            <div className="mt-4 space-y-2.5">
              {localizedStages.map((st) => {
                const isCurrent =
                  profile.currentKyu >= st.minKyu && profile.currentKyu <= st.maxKyu;
                const isPassed = profile.currentKyu < st.minKyu;
                return (
                  <div
                    key={st.key}
                    className={[
                      'flex items-start justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-sm transition',
                      isCurrent
                        ? 'border-[var(--go-accent-border)] bg-[var(--go-accent-soft)]'
                        : isPassed
                          ? 'border-emerald-500/25 bg-emerald-500/10'
                          : 'border-[var(--go-line)] bg-[var(--go-surface-2)]',
                    ].join(' ')}
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-[var(--go-text-1)]">{st.title}</span>
                        <span className="text-xs text-[var(--go-text-3)]">{st.rangeLabel}</span>
                      </div>
                      <p className="mt-0.5 text-xs leading-relaxed text-[var(--go-text-2)]">{st.focusZh}</p>
                    </div>

                    <span
                      className={[
                        'shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold',
                        isCurrent
                          ? 'go-btn-primary'
                          : isPassed
                            ? 'bg-[var(--go-badge-emerald-bg)] text-[var(--go-badge-emerald-text)]'
                            : 'bg-[var(--go-surface-3)] text-[var(--go-text-3)]',
                      ].join(' ')}
                    >
                      {isCurrent
                        ? t('stats.stageCurrent', { rank: rankText })
                        : isPassed
                          ? t('stats.stagePassed')
                          : t('stats.stageLocked')}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="mt-4 flex items-center gap-2 text-xs text-[var(--go-text-3)]">
            <Target className="h-4 w-4 shrink-0 text-[var(--go-accent)]" />
            <span>{t('stats.roadmapFoot')}</span>
          </div>
        </div>
      </section>
    </div>
  );
}
