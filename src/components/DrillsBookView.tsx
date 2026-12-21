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
import { MiniBoardThumbnail } from './MiniBoardThumbnail';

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
    <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-5 px-5 py-6 sm:px-8">
      {/* 顶部错题概览与一键闯关 */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-stone-900">AI 错题实战特训</h1>
          <p className="mt-1 text-xs text-stone-500">
            自动收录对弈与复盘中亏损 ≥ 2 目的关键失误，点击即可退回失误前一刻重新寻找最佳好点。
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <span className="rounded-full bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-600 tabular-nums">
            {stats.unsolved} 道待攻克 · {stats.mastered} 已掌握
          </span>
          {firstUnsolved && (
            <button
              type="button"
              onClick={() => props.onPracticeMistake(firstUnsolved)}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#159972] px-3.5 text-xs font-semibold text-white transition hover:bg-[#118260]"
            >
              <Flame className="h-3.5 w-3.5" /> 立即闯关下一题
            </button>
          )}
        </div>
      </div>

      {/* 状态与薄弱项标签过滤 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {[
            { key: 'all' as const, label: `全部 (${props.mistakes.length})` },
            { key: 'unsolved' as const, label: `待攻克 (${stats.unsolved})` },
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
                    ? 'bg-[#1c1b1a] text-white'
                    : 'border border-[#e5dfd4] bg-white text-stone-600 hover:bg-stone-50',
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
                    'rounded-md px-2.5 py-1 text-[11px] font-medium transition',
                    active
                      ? 'bg-[#d47a27] text-white'
                      : 'bg-[#fdf3e6] text-[#c26a1b] hover:bg-[#f9e7cf]',
                  ].join(' ')}
                >
                  {formatTacticalTagZh(tag)}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* 错题特写卡片列表 */}
      {filteredMistakes.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[#ded8cd] bg-white/75 px-6 py-16 text-center">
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
            className="mt-4 rounded-xl bg-[#1c1b1a] px-4 py-2 text-xs font-semibold text-white hover:bg-stone-800"
          >
            返回首页开局
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {filteredMistakes.map((item) => {
            const solved = item.solvedCount > 0;
            const isSevere = item.grade === 'blunder' || item.ptLoss >= 8.0;

            return (
              <div
                key={item.id}
                className="flex flex-col justify-between gap-3.5 rounded-2xl border border-[#ebe7df] bg-white p-4 shadow-[0_1px_2px_rgba(28,25,23,0.03)] transition hover:border-stone-300"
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
                          'rounded-md px-2 py-0.5 text-[11px] font-semibold',
                          isSevere
                            ? 'bg-rose-50 text-rose-600'
                            : 'bg-[#f8efe2] text-[#b8651b]',
                        ].join(' ')}
                      >
                        {item.gradeLabelZh} · -{item.ptLoss.toFixed(1)}目
                      </span>

                      {solved ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                          <CheckCircle2 className="h-3 w-3" /> 已掌握
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-stone-100 px-2 py-0.5 text-[10px] font-medium text-stone-500">
                          <Target className="h-3 w-3" /> 待攻克
                        </span>
                      )}
                    </div>

                    <div className="mt-1.5 truncate text-sm font-bold text-stone-900">
                      {item.gameTitle} · 第 {item.moveNum} 手
                    </div>

                    <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-stone-500">
                      {item.noteZh}
                    </p>

                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <span className="rounded-md bg-rose-50/80 px-2 py-0.5 font-mono text-[11px] text-rose-600">
                        实战 {item.playedCoord}
                      </span>
                      {solved && (
                        <span className="rounded-md bg-emerald-50 px-2 py-0.5 font-mono text-[11px] text-emerald-700">
                          正解 {item.bestCoord}
                        </span>
                      )}
                      {item.tacticalTags.slice(0, 2).map((t) => (
                        <span
                          key={t}
                          className="rounded-md bg-[#fdf3e6] px-2 py-0.5 text-[11px] font-medium text-[#c26a1b]"
                        >
                          {formatTacticalTagZh(t)}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-stone-100 pt-3">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => props.onPracticeMistake(item)}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#159972] px-3 text-xs font-semibold text-white transition hover:bg-[#118260]"
                    >
                      <RotateCcw className="h-3.5 w-3.5" /> 立即闯关此题
                    </button>
                    <button
                      type="button"
                      onClick={() => props.onInspectSolution(item)}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-stone-200 bg-white px-2.5 text-xs font-semibold text-stone-700 transition hover:bg-stone-50"
                    >
                      <Eye className="h-3.5 w-3.5" /> 看正解推演 ({item.bestCoord})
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
    </div>
  );
}
