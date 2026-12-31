import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Award,
  BookOpen,
  CheckCircle2,
  Flame,
  Swords,
  Target,
  TrendingUp,
} from 'lucide-react';
import {
  describeRankStageForLocale,
  formatStandardRankForLocale,
} from '../../shared/i18n';
import type { PlayerProfileState } from '../../shared/types';
import { useAppLocale } from '../i18n';
import { Button } from './ui/TouchControls';
import type { RecentGameEntry } from '../core/gameRouter';
import {
  formatTacticalTagZh,
  type MistakeDrillItem,
  sortMistakesByPriority,
} from '../core/mistakeBook';

export interface StatsAnalysisViewProps {
  profile: PlayerProfileState;
  games: RecentGameEntry[];
  mistakes: MistakeDrillItem[];
  onStartNewGame: () => void;
  onOpenDrills: () => void;
  onPracticeMistake: (item: MistakeDrillItem) => void;
  onOpenGames: () => void;
}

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
  const rankText = formatStandardRankForLocale(profile.currentKyu, locale);
  const bestRankText =
    profile.bestKyu !== null ? formatStandardRankForLocale(profile.bestKyu, locale) : rankText;
  const totalFinished = profile.wins + profile.losses;
  const winRatePct =
    totalFinished > 0 ? Math.round((profile.wins / totalFinished) * 100) : 0;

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

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-5 py-6 sm:px-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-xl font-bold tracking-tight text-[var(--go-text-1)]">{t('stats.title')}</h1>

        <Button variant="primary" size="md" onClick={onStartNewGame}>
          <Swords className="h-3.5 w-3.5" /> {t('stats.startRanked')}
        </Button>
      </div>

      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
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
