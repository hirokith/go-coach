import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  Flame,
  RotateCcw,
  Sparkles,
  Target,
  Trash2,
} from 'lucide-react';
import type { PlayerProfileState } from '../../shared/types';
import { formatTacticalTagZh, type MistakeDrillItem } from '../core/mistakeBook';

export interface DrillsBookViewProps {
  mistakes: MistakeDrillItem[];
  profile: PlayerProfileState;
  onPracticeMistake: (item: MistakeDrillItem) => void;
  onInspectSolution: (item: MistakeDrillItem) => void;
  onDeleteMistake: (id: string) => void;
  onBackToBoard: () => void;
}

type DrillFilter = 'all' | 'unsolved' | 'severe' | 'mastered';

export function DrillsBookView(props: DrillsBookViewProps) {
  const [filter, setFilter] = useState<DrillFilter>('all');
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

  const filteredMistakes = useMemo(() => {
    return props.mistakes.filter((m) => {
      if (filter === 'unsolved' && m.solvedCount > 0) return false;
      if (filter === 'mastered' && m.solvedCount === 0) return false;
      if (filter === 'severe' && m.ptLoss < 5.0) return false;
      if (selectedTag && !m.tacticalTags.includes(selectedTag)) return false;
      return true;
    });
  }, [filter, props.mistakes, selectedTag]);

  const firstUnsolved = useMemo(
    () => props.mistakes.find((m) => m.solvedCount === 0) ?? props.mistakes[0] ?? null,
    [props.mistakes],
  );

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-5 px-4 pb-10 sm:px-6">
      {/* 顶部错题概览与一键闯关 */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-stone-200/80 bg-white px-5 py-4 shadow-2xs">
        <div>
          <h2 className="text-base font-semibold text-stone-900">实战错题本</h2>
          <p className="mt-0.5 text-xs text-stone-500">
            自动收录对弈与复盘中亏损 ≥ 2 目的关键失误，点击即可回到失误前一刻（<span className="font-mono">/review/:id?m=手数&amp;drill=1</span>）重新找好点。
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <div className="flex items-center gap-3 rounded-xl bg-stone-50 px-3.5 py-2 text-xs">
            <span>
              待攻克 <strong className="font-semibold text-rose-600">{stats.unsolved}</strong>
            </span>
            <span className="text-stone-300">|</span>
            <span>
              已练会 <strong className="font-semibold text-emerald-700">{stats.mastered}</strong>
            </span>
          </div>
          {firstUnsolved && (
            <button
              type="button"
              onClick={() => props.onPracticeMistake(firstUnsolved)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-emerald-700"
            >
              <Flame className="h-3.5 w-3.5" /> 立即闯关下一题
            </button>
          )}
        </div>
      </div>

      {/* 高频薄弱棋理标签 + 状态过滤 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {[
            { key: 'all' as const, label: `全部 (${props.mistakes.length})` },
            { key: 'unsolved' as const, label: `待重练 (${stats.unsolved})` },
            { key: 'severe' as const, label: `大失误 ≥5目 (${stats.severe})` },
            { key: 'mastered' as const, label: `已掌握 (${stats.mastered})` },
          ].map((tab) => {
            const active = filter === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setFilter(tab.key)}
                className={[
                  'rounded-full px-3.5 py-1.5 text-xs font-semibold transition',
                  active
                    ? 'bg-stone-900 text-white'
                    : 'border border-stone-200 bg-white text-stone-600 hover:bg-stone-50',
                ].join(' ')}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {stats.topTags.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-medium text-stone-400">薄弱项筛选：</span>
            {stats.topTags.map(([tag]) => {
              const active = selectedTag === tag;
              return (
                <button
                  key={tag}
                  type="button"
                  onClick={() => setSelectedTag(active ? null : tag)}
                  className={[
                    'rounded-full px-2.5 py-1 text-[11px] font-medium transition',
                    active
                      ? 'bg-amber-600 text-white'
                      : 'bg-amber-50 text-amber-800 ring-1 ring-amber-200/70 hover:bg-amber-100',
                  ].join(' ')}
                >
                  {formatTacticalTagZh(tag)}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* 错题列表 */}
      {filteredMistakes.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-stone-300 bg-white/70 px-6 py-16 text-center">
          <Sparkles className="h-8 w-8 text-stone-300" />
          <p className="mt-3 text-sm font-medium text-stone-700">
            {props.mistakes.length === 0 ? '还没有收录到实战错题' : '当前筛选条件下没有错题'}
          </p>
          <p className="mt-1 text-xs text-stone-400">
            在对弈落子或点击“整盘复盘”后，亏损超过 2 目的失误手会自动整理到这里供反复练习
          </p>
          <button
            type="button"
            onClick={props.onBackToBoard}
            className="mt-4 rounded-xl bg-stone-900 px-4 py-2 text-xs font-semibold text-white hover:bg-stone-800"
          >
            返回棋盘下棋
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
          {filteredMistakes.map((item) => {
            const solved = item.solvedCount > 0;
            const isSevere = item.grade === 'blunder' || item.ptLoss >= 8.0;

            return (
              <div
                key={item.id}
                className="flex flex-col justify-between gap-3 rounded-2xl border border-stone-200/80 bg-white p-4 shadow-2xs transition hover:border-stone-300"
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={[
                          'rounded-md px-2 py-0.5 text-[11px] font-semibold',
                          isSevere
                            ? 'bg-rose-50 text-rose-700 ring-1 ring-rose-200'
                            : 'bg-amber-50 text-amber-800 ring-1 ring-amber-200',
                        ].join(' ')}
                      >
                        {item.gradeLabelZh} · -{item.ptLoss.toFixed(1)}目
                      </span>
                      <span className="text-sm font-semibold text-stone-900">
                        第 {item.moveNum} 手（执{item.mover === 'black' ? '黑' : '白'}）
                      </span>
                      <span className="text-xs text-stone-400">· {item.gameTitle}</span>
                    </div>

                    {solved ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200">
                        <CheckCircle2 className="h-3 w-3" /> 已练会 ({item.solvedCount}次)
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full bg-stone-100 px-2.5 py-0.5 text-[11px] font-medium text-stone-600">
                        <Target className="h-3 w-3" /> 待重练
                      </span>
                    )}
                  </div>

                  <p className="mt-2 text-xs leading-relaxed text-stone-600">{item.noteZh}</p>

                  <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs">
                    <span className="rounded-lg bg-rose-50/80 px-2.5 py-1 font-mono text-[11px] text-rose-700">
                      实战误着：{item.playedCoord}
                    </span>
                    <span className="rounded-lg bg-emerald-50/80 px-2.5 py-1 font-mono text-[11px] text-emerald-800">
                      推荐好点：{solved ? item.bestCoord : '？上盘找找看'}
                    </span>
                    {item.tacticalTags.slice(0, 3).map((t) => (
                      <span
                        key={t}
                        className="rounded-lg bg-stone-100 px-2 py-0.5 text-[11px] text-stone-600"
                      >
                        {formatTacticalTagZh(t)}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-stone-100 pt-3">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => props.onPracticeMistake(item)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-700"
                    >
                      <RotateCcw className="h-3.5 w-3.5" /> 上盘重练这手
                    </button>
                    <button
                      type="button"
                      onClick={() => props.onInspectSolution(item)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-stone-100 px-3 py-1.5 text-xs font-semibold text-stone-700 transition hover:bg-stone-200"
                    >
                      <Eye className="h-3.5 w-3.5" /> 看复盘正解 ({item.bestCoord})
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => props.onDeleteMistake(item.id)}
                    className="grid h-7 w-7 place-items-center rounded-lg text-stone-400 transition hover:bg-rose-50 hover:text-rose-600"
                    title="从错题本移除"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </main>
  );
}
