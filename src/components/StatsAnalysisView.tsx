import { useMemo } from 'react';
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
  describeChineseRankStage,
  formatStandardRank,
  type PlayerProfileState,
} from '../../shared/types';
import type { RecentGameEntry } from '../core/gameRouter';
import { formatTacticalTagZh, type MistakeDrillItem } from '../core/mistakeBook';

export interface StatsAnalysisViewProps {
  profile: PlayerProfileState;
  games: RecentGameEntry[];
  mistakes: MistakeDrillItem[];
  onStartNewGame: () => void;
  onOpenDrills: () => void;
  onPracticeMistake: (item: MistakeDrillItem) => void;
  onOpenGames: () => void;
}

const STAGE_MILESTONES: ReadonlyArray<{
  title: string;
  rangeLabel: string;
  minKyu: number;
  maxKyu: number;
  focusZh: string;
}> = [
  {
    title: '启蒙感知',
    rangeLabel: '25级 ~ 18级',
    minKyu: 18,
    maxKyu: 25,
    focusZh: '气与打吃、连接分断、真眼假眼基础',
  },
  {
    title: '入门成型',
    rangeLabel: '17级 ~ 10级',
    minKyu: 10,
    maxKyu: 17,
    focusZh: '金角银边草肚皮、基本好形与吃子方向',
  },
  {
    title: '19路围空',
    rangeLabel: '9级 ~ 5级',
    minKyu: 5,
    maxKyu: 9,
    focusZh: '先后手意识、高低配合围空与急所抢占',
  },
  {
    title: '级位高阶',
    rangeLabel: '4级 ~ 1级',
    minKyu: 1,
    maxKyu: 4,
    focusZh: '厚薄攻防、弃子转换与中盘胜负处判断',
  },
  {
    title: '业余段位',
    rangeLabel: '1段 ~ 6段',
    minKyu: -5,
    maxKyu: 0,
    focusZh: '全局大局观、定式后续配置与精密官子收束',
  },
];

export function StatsAnalysisView({
  profile,
  games,
  mistakes,
  onStartNewGame,
  onOpenDrills,
  onPracticeMistake,
  onOpenGames,
}: StatsAnalysisViewProps) {
  const rankText = formatStandardRank(profile.currentKyu);
  const bestRankText =
    profile.bestKyu !== null ? formatStandardRank(profile.bestKyu) : rankText;
  const totalFinished = profile.wins + profile.losses;
  const winRatePct =
    totalFinished > 0 ? Math.round((profile.wins / totalFinished) * 100) : 0;

  const drillStats = useMemo(() => {
    const unsolved = mistakes.filter((m) => m.solvedCount === 0);
    const mastered = mistakes.filter((m) => m.solvedCount > 0);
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

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-5 py-6 sm:px-8">
      {/* 顶部页头 */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-stone-900">棋力成长分析</h1>
          <p className="mt-1 text-xs text-stone-500">
            基于实战对局战绩与本地 KataGo 四路精算收录的棋理薄弱项，生成针对性训练建议
          </p>
        </div>

        <button
          type="button"
          onClick={onStartNewGame}
          className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#1c1b1a] px-4 text-xs font-semibold text-white transition hover:bg-stone-800"
        >
          <Swords className="h-3.5 w-3.5" /> 开启升降级对局
        </button>
      </div>

      {/* 四项核心指标卡 */}
      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-2xl border border-[#ebe7df] bg-white p-4 shadow-[0_1px_2px_rgba(28,25,23,0.03)]">
          <div className="flex items-center gap-1.5 text-xs font-medium text-stone-500">
            <Award className="h-3.5 w-3.5 text-[#d47a27]" /> 当前棋力段位
          </div>
          <div className="mt-2 text-2xl font-bold text-stone-900">{rankText}</div>
          <div className="mt-1 text-[11px] text-stone-400">
            {describeChineseRankStage(profile.currentKyu)} · 历史最高 {bestRankText}
          </div>
        </div>

        <div className="rounded-2xl border border-[#ebe7df] bg-white p-4 shadow-[0_1px_2px_rgba(28,25,23,0.03)]">
          <div className="flex items-center gap-1.5 text-xs font-medium text-stone-500">
            <TrendingUp className="h-3.5 w-3.5 text-emerald-600" /> 累计完赛战绩
          </div>
          <div className="mt-2 text-2xl font-bold text-stone-900 tabular-nums">
            {profile.wins}胜 {profile.losses}负
          </div>
          <div className="mt-1 text-[11px] text-stone-400 tabular-nums">
            {totalFinished > 0 ? `综合胜率 ${winRatePct}%` : '完成一局点目或认输后自动计入'}
            {profile.streak > 1 ? ` · 当前 ${profile.streak} 连胜` : ''}
          </div>
        </div>

        <div className="rounded-2xl border border-[#ebe7df] bg-white p-4 shadow-[0_1px_2px_rgba(28,25,23,0.03)]">
          <div className="flex items-center gap-1.5 text-xs font-medium text-stone-500">
            <CheckCircle2 className="h-3.5 w-3.5 text-[#159972]" /> 错题攻克进度
          </div>
          <div className="mt-2 text-2xl font-bold text-stone-900 tabular-nums">
            {drillStats.mastered.length}{' '}
            <span className="text-sm font-normal text-stone-400">/ {mistakes.length} 题</span>
          </div>
          <div className="mt-1 text-[11px] text-stone-400 tabular-nums">
            掌握率 {drillStats.masteryPct}% · 待攻克 {drillStats.unsolved.length} 题
          </div>
        </div>

        <div className="rounded-2xl border border-[#ebe7df] bg-white p-4 shadow-[0_1px_2px_rgba(28,25,23,0.03)]">
          <div className="flex items-center gap-1.5 text-xs font-medium text-stone-500">
            <BookOpen className="h-3.5 w-3.5 text-sky-600" /> 棋谱沉淀总量
          </div>
          <div className="mt-2 text-2xl font-bold text-stone-900 tabular-nums">
            {games.length} <span className="text-sm font-normal text-stone-400">局</span>
          </div>
          <div className="mt-1 text-[11px] text-stone-400 tabular-nums">
            累计行棋 {totalMovesPlayed} 手
          </div>
        </div>
      </section>

      {/* 双栏：高频薄弱棋理剖析 + 五阶成长路线图 */}
      <section className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        {/* 左侧：高频薄弱棋理分布 */}
        <div className="flex flex-col justify-between rounded-2xl border border-[#ebe7df] bg-white p-5 shadow-[0_1px_2px_rgba(28,25,23,0.03)]">
          <div>
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-stone-900">高频失误棋理分布</h2>
              <button
                type="button"
                onClick={onOpenDrills}
                className="text-xs font-medium text-[#c86d1f] hover:underline"
              >
                进入错题训练 →
              </button>
            </div>
            <p className="mt-1 text-xs text-stone-500">
              统计对局中亏损 ≥ 2 目的失误类型，优先消除排名前两项即可明显减少无谓亏损
            </p>

            {drillStats.sortedTags.length === 0 ? (
              <div className="mt-6 rounded-xl bg-[#faf8f4] px-4 py-10 text-center text-xs text-stone-500">
                暂无失误标签统计，完成对局或点击「整盘复盘」后将自动生成棋理画像。
              </div>
            ) : (
              <div className="mt-4 space-y-3">
                {drillStats.sortedTags.map(([tag, count]) => {
                  const pct = Math.max(10, Math.round((count / drillStats.maxTagCount) * 100));
                  const matchedDrill =
                    drillStats.unsolved.find((m) => m.tacticalTags.includes(tag)) ??
                    mistakes.find((m) => m.tacticalTags.includes(tag));
                  return (
                    <div key={tag} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-stone-800">
                          {formatTacticalTagZh(tag)}
                        </span>
                        <div className="flex items-center gap-2.5">
                          <span className="text-stone-400 tabular-nums">出现 {count} 次</span>
                          {matchedDrill && (
                            <button
                              type="button"
                              onClick={() => onPracticeMistake(matchedDrill)}
                              className="text-[11px] font-semibold text-[#159972] hover:underline"
                            >
                              专项重练
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-[#f1ede6]">
                        <div
                          className="h-full rounded-full bg-[#d47a27]"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {drillStats.unsolved[0] && (
            <div className="mt-5 flex items-center justify-between gap-3 rounded-xl bg-[#faf8f4] px-3.5 py-2.5">
              <div className="min-w-0 text-xs text-stone-600">
                <span className="font-semibold text-stone-800">推荐优先攻克：</span>
                {drillStats.unsolved[0].gameTitle} 第 {drillStats.unsolved[0].moveNum} 手（-
                {drillStats.unsolved[0].ptLoss.toFixed(1)}目）
              </div>
              <button
                type="button"
                onClick={() => onPracticeMistake(drillStats.unsolved[0]!)}
                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg bg-[#159972] px-3 text-xs font-semibold text-white transition hover:bg-[#118260]"
              >
                <Flame className="h-3.5 w-3.5" /> 立即闯关
              </button>
            </div>
          )}
        </div>

        {/* 右侧：国内级段位五阶修习阶梯 */}
        <div className="flex flex-col justify-between rounded-2xl border border-[#ebe7df] bg-white p-5 shadow-[0_1px_2px_rgba(28,25,23,0.03)]">
          <div>
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-stone-900">19 路五阶成长路线</h2>
              <button
                type="button"
                onClick={onOpenGames}
                className="text-xs font-medium text-stone-500 hover:text-stone-900"
              >
                历史棋谱 ({games.length}) →
              </button>
            </div>

            <div className="mt-4 space-y-2.5">
              {STAGE_MILESTONES.map((st) => {
                const isCurrent =
                  profile.currentKyu >= st.minKyu && profile.currentKyu <= st.maxKyu;
                const isPassed = profile.currentKyu < st.minKyu;
                return (
                  <div
                    key={st.title}
                    className={[
                      'flex items-start justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-xs transition',
                      isCurrent
                        ? 'border-[#e6c69f] bg-[#fdf6ec]'
                        : isPassed
                          ? 'border-emerald-100 bg-emerald-50/35'
                          : 'border-stone-100 bg-[#faf9f6]',
                    ].join(' ')}
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-stone-900">{st.title}</span>
                        <span className="text-[11px] text-stone-400">{st.rangeLabel}</span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-stone-500">{st.focusZh}</p>
                    </div>

                    <span
                      className={[
                        'shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold',
                        isCurrent
                          ? 'bg-[#d47a27] text-white'
                          : isPassed
                            ? 'bg-emerald-100 text-emerald-700'
                            : 'bg-stone-200/70 text-stone-500',
                      ].join(' ')}
                    >
                      {isCurrent ? `当前 · ${rankText}` : isPassed ? '已通关' : '待解锁'}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="mt-4 flex items-center gap-2 text-[11px] text-stone-400">
            <Target className="h-3.5 w-3.5 shrink-0 text-[#d47a27]" />
            <span>每赢下一盘同级陪练即可稳步晋升，连负或大比分失利时会自动回调至舒适档位。</span>
          </div>
        </div>
      </section>
    </div>
  );
}
