import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CheckCircle2,
  Eye,
  Flame,
  RotateCcw,
  Target,
  Trash2,
} from 'lucide-react';
import type { PlayerProfileState } from '../../shared/types';
import {
  formatTacticalTagZh,
  type MistakeDrillItem,
  sortMistakesByPriority,
} from '../core/mistakeBook';
import { sanitizeNoCoords } from '../core/progressiveHint19';
import { MiniBoardThumbnail } from './MiniBoardThumbnail';
import { YiLingSigilIcon } from './ui/GoIcons';
import { Button, IconButton } from './ui/TouchControls';

export interface DrillsBookViewProps {
  mistakes: MistakeDrillItem[];
  profile: PlayerProfileState;
  onPracticeMistake: (item: MistakeDrillItem) => void;
  onInspectSolution: (item: MistakeDrillItem) => void;
  onDeleteMistake: (id: string) => void;
  onBackToBoard: () => void;
}

type DrillFilter = 'all' | 'unsolved' | 'severe' | 'mastered';
type DrillSort = 'priority' | 'recent';

export function DrillsBookView(props: DrillsBookViewProps) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState<DrillFilter>('all');
  const [sortBy, setSortBy] = useState<DrillSort>('priority');
  const [selectedTag, setSelectedTag] = useState<string | null>(null);

  const stats = useMemo(() => {
    const unsolved = props.mistakes.filter((m) => m.solvedCount === 0).length;
    const mastered = props.mistakes.filter((m) => m.solvedCount > 0).length;
    const severe = props.mistakes.filter((m) => m.ptLoss >= 5.0).length;

    const tagFreq = new Map<string, number>();
    for (const [t, cnt] of Object.entries(props.profile.mistakeTagCounts)) {
      if (cnt > 0) tagFreq.set(t, (tagFreq.get(t) ?? 0) + cnt);
    }
    for (const m of props.mistakes) {
      for (const t of m.tacticalTags) {
        tagFreq.set(t, (tagFreq.get(t) ?? 0) + 1);
      }
    }
    const topTags = [...tagFreq.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6);

    return { unsolved, mastered, severe, topTags };
  }, [props.mistakes, props.profile.mistakeTagCounts]);

  const orderedMistakes = useMemo(() => {
    if (sortBy === 'recent') {
      return [...props.mistakes].sort((a, b) => b.updatedAt - a.updatedAt);
    }
    return sortMistakesByPriority(props.mistakes);
  }, [props.mistakes, sortBy]);

  const filteredMistakes = useMemo(() => {
    return orderedMistakes.filter((m) => {
      if (filter === 'unsolved' && m.solvedCount > 0) return false;
      if (filter === 'mastered' && m.solvedCount === 0) return false;
      if (filter === 'severe' && m.ptLoss < 5.0) return false;
      if (selectedTag && !m.tacticalTags.includes(selectedTag)) return false;
      return true;
    });
  }, [filter, orderedMistakes, selectedTag]);

  const firstUnsolved = useMemo(() => {
    const prioritized = sortMistakesByPriority(props.mistakes);
    return prioritized.find((m) => m.solvedCount === 0) ?? prioritized[0] ?? null;
  }, [props.mistakes]);

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-5 px-5 py-6 sm:px-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-xl font-bold tracking-tight text-[var(--go-text-1)]">{t('drills.title')}</h1>

        <div className="flex items-center gap-2.5">
          <span className="rounded-full bg-[var(--go-badge-soft-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--go-badge-soft-text)] tabular-nums">
            {t('drills.statsBadge', { unsolved: stats.unsolved, mastered: stats.mastered })}
          </span>
          {firstUnsolved && (
            <Button variant="primary" size="md" onClick={() => props.onPracticeMistake(firstUnsolved)}>
              <Flame className="h-3.5 w-3.5" /> {t('drills.nextBtn')}
            </Button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {[
            { key: 'all' as const, label: t('drills.filterAll', { n: props.mistakes.length }) },
            { key: 'unsolved' as const, label: t('drills.filterUnsolved', { n: stats.unsolved }) },
            { key: 'severe' as const, label: t('drills.filterSevere', { n: stats.severe }) },
            { key: 'mastered' as const, label: t('drills.filterMastered', { n: stats.mastered }) },
          ].map((tab) => {
            const active = filter === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setFilter(tab.key)}
                className={[
                  'inline-flex min-h-9 items-center rounded-full px-3.5 text-sm font-semibold transition',
                  active
                    ? 'go-btn-primary'
                    : 'border border-[var(--go-line)] bg-[var(--go-surface-2)] text-[var(--go-text-2)] hover:text-[var(--go-text-1)]',
                ].join(' ')}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div
          role="group"
          aria-label={t('drills.sortAria')}
          className="inline-flex items-center rounded-full border border-[var(--go-line)] bg-[var(--go-surface-2)] p-0.5 text-xs"
        >
          {(
            [
              { key: 'priority', label: t('drills.sortPriority') },
              { key: 'recent', label: t('drills.sortRecent') },
            ] as const
          ).map((opt) => (
            <button
              key={opt.key}
              type="button"
              aria-pressed={sortBy === opt.key}
              onClick={() => setSortBy(opt.key)}
              className={[
                'relative min-h-8 any-pointer-coarse:min-h-9 rounded-full px-3 font-medium transition',
                sortBy === opt.key
                  ? 'bg-[var(--go-accent-soft)] text-[var(--go-accent-text)]'
                  : 'text-[var(--go-text-3)] hover:text-[var(--go-text-1)]',
              ].join(' ')}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {stats.topTags.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-medium text-[var(--go-text-3)]">{t('drills.weakTagsLabel')}</span>
            {stats.topTags.map(([tag]) => {
              const active = selectedTag === tag;
              return (
                <button
                  key={tag}
                  type="button"
                  onClick={() => setSelectedTag(active ? null : tag)}
                  className={[
                    'inline-flex min-h-8 items-center rounded-lg px-2.5 text-xs font-medium transition',
                    active
                      ? 'go-btn-primary'
                      : 'bg-[var(--go-badge-soft-bg)] text-[var(--go-badge-soft-text)] hover:brightness-110',
                  ].join(' ')}
                >
                  {formatTacticalTagZh(tag)}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {filteredMistakes.length === 0 ? (
        <div className="go-card flex flex-col items-center justify-center rounded-2xl border-dashed px-6 py-16 text-center">
          <YiLingSigilIcon className="h-9 w-9 text-[var(--go-accent)]/75" />
          <p className="mt-3 text-base font-medium text-[var(--go-text-1)]">
            {props.mistakes.length === 0 ? t('drills.emptyTitle') : t('drills.emptyFiltered')}
          </p>
          <p className="mt-1 text-sm text-[var(--go-text-3)]">
            {t('drills.emptyDesc')}
          </p>
          <Button variant="primary" size="md" onClick={props.onBackToBoard} className="mt-4">
            {t('drills.backHome')}
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {filteredMistakes.map((item) => {
            const solved = item.solvedCount > 0;
            const isSevere = item.grade === 'blunder' || item.ptLoss >= 8.0;

            return (
              <div
                key={item.id}
                className="go-card flex flex-col justify-between gap-3.5 rounded-2xl p-4 transition hover:border-[var(--go-accent-border)]"
              >
                <div className="flex items-start gap-3.5">
                  <MiniBoardThumbnail
                    gameId={item.gameId}
                    upToMoveNum={item.moveNum}
                    cropAroundCoord={item.playedCoord}
                    size={88}
                  />

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span
                        className={[
                          'rounded-md px-2 py-0.5 text-xs font-semibold',
                          isSevere
                            ? 'bg-[var(--go-badge-rose-bg)] text-[var(--go-badge-rose-text)]'
                            : 'bg-[var(--go-badge-soft-bg)] text-[var(--go-badge-soft-text)]',
                        ].join(' ')}
                      >
                        {t('drills.gradeLoss', { grade: item.gradeLabelZh, loss: item.ptLoss.toFixed(1) })}
                      </span>

                      {solved ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--go-badge-emerald-bg)] px-2.5 py-0.5 text-xs font-semibold text-[var(--go-badge-emerald-text)]">
                          <CheckCircle2 className="h-3.5 w-3.5" /> {t('drills.mastered')}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--go-surface-2)] px-2.5 py-0.5 text-xs font-medium text-[var(--go-text-3)]">
                          <Target className="h-3.5 w-3.5" /> {t('drills.pending')}
                        </span>
                      )}
                    </div>

                    <div className="mt-1.5 truncate text-base font-bold text-[var(--go-text-1)]">
                      {t('drills.gameMoveTitle', { title: item.gameTitle, n: item.moveNum })}
                    </div>

                    <p className="mt-1 line-clamp-2 text-sm leading-relaxed text-[var(--go-text-2)]">
                      {item.noteZh
                        ? solved
                          ? item.noteZh
                          : sanitizeNoCoords(
                              item.noteZh,
                              item.playedCoord ? [item.playedCoord] : undefined,
                            )
                        : ''}
                    </p>

                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <span className="rounded-md bg-[var(--go-badge-rose-bg)] px-2 py-0.5 font-mono text-xs text-[var(--go-badge-rose-text)]">
                        {t('drills.playedTag', { coord: item.playedCoord })}
                      </span>
                      {solved && (
                        <span className="rounded-md bg-[var(--go-badge-emerald-bg)] px-2 py-0.5 font-mono text-xs text-[var(--go-badge-emerald-text)]">
                          {t('drills.bestTag', { coord: item.bestCoord })}
                        </span>
                      )}
                      {item.tacticalTags.slice(0, 2).map((t) => (
                        <span
                          key={t}
                          className="rounded-md bg-[var(--go-surface-2)] px-2 py-0.5 text-xs font-medium text-[var(--go-text-2)]"
                        >
                          {formatTacticalTagZh(t)}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-[var(--go-line)] pt-3">
                  <div className="flex items-center gap-2">
                    <Button variant="primary" size="sm" onClick={() => props.onPracticeMistake(item)}>
                      <RotateCcw className="h-3.5 w-3.5" /> {t('drills.practiceBtn')}
                    </Button>
                    <Button variant="secondary" size="sm" onClick={() => props.onInspectSolution(item)}>
                      <Eye className="h-3.5 w-3.5" /> {t('drills.solutionBtn')}
                    </Button>
                  </div>

                  <IconButton
                    tone="danger"
                    size="md"
                    onClick={() => props.onDeleteMistake(item.id)}
                    title={t('drills.deleteAria')}
                    aria-label={t('drills.deleteAria')}
                  >
                    <Trash2 className="h-4 w-4" />
                  </IconButton>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
