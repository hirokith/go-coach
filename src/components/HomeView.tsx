import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  ChevronDown,
  FileUp,
  Play,
  RotateCcw,
  ScanLine,
} from 'lucide-react';
import {
  clampKyu,
  describeChineseRankStage,
  formatStandardRank,
  type OpponentMode,
  type PlayerColor,
  type PlayerProfileState,
  STRONGEST_KYU,
  WEAKEST_KYU,
} from '../../shared/types';
import type { RecentGameEntry } from '../core/gameRouter';
import { formatTacticalTagZh, type MistakeDrillItem } from '../core/mistakeBook';
import { formatGameRuleSummary } from '../core/workbenchHelpers';
import { MiniBoardThumbnail } from './MiniBoardThumbnail';
import { TouchTarget } from './ui/TouchControls';

export interface HomeViewProps {
  profile: PlayerProfileState;
  recentGames: RecentGameEntry[];
  mistakes: MistakeDrillItem[];
  onStartQuickGame: (opts: {
    opponentMode?: OpponentMode;
    kyu: number;
    playerColor: PlayerColor;
    handicap: number;
  }) => void;
  onOpenPlay: (gameId: string) => void;
  onOpenReview: (gameId: string) => void;
  onPracticeMistake: (item: MistakeDrillItem) => void;
  onOpenPhotoImport: () => void;
  onImportSgfClick: () => void;
  onOpenGamesLibrary: () => void;
  onOpenDrillsBook: () => void;
}

const ALL_KYUS: number[] = [];
for (let k = WEAKEST_KYU; k >= STRONGEST_KYU; k--) ALL_KYUS.push(k);

type ColorChoice = PlayerColor | 'random';

export function HomeView(props: HomeViewProps) {
  const [draftMode, setDraftMode] = useState<OpponentMode>('ai');
  const [draftKyu, setDraftKyu] = useState<number>(props.profile.currentKyu);
  const [draftColor, setDraftColor] = useState<ColorChoice>('black');
  const [draftHandicap, setDraftHandicap] = useState<number>(0);

  useEffect(() => {
    setDraftKyu(props.profile.currentKyu);
  }, [props.profile.currentKyu]);

  // 优先在对弈中心左卡展示未终局的进行中人机对局，否则展示最近一盘棋
  const featuredGame = useMemo(() => {
    return (
      props.recentGames.find((g) => !g.studyMode && !g.resultZh) ??
      props.recentGames[0] ??
      null
    );
  }, [props.recentGames]);

  const unsolvedMistakes = useMemo(
    () => props.mistakes.filter((m) => m.solvedCount === 0),
    [props.mistakes],
  );
  const masteredCount = props.mistakes.length - unsolvedMistakes.length;
  const nextDrill = unsolvedMistakes[0] ?? props.mistakes[0] ?? null;

  const fallbackWeaknessTags = useMemo(() => {
    const freq = new Map<string, number>();
    for (const [t, c] of Object.entries(props.profile.mistakeTagCounts)) {
      if (c > 0) freq.set(t, (freq.get(t) ?? 0) + c);
    }
    for (const m of props.mistakes) {
      for (const t of m.tacticalTags) {
        freq.set(t, (freq.get(t) ?? 0) + 1);
      }
    }
    return [...freq.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([tag]) => formatTacticalTagZh(tag));
  }, [props.mistakes, props.profile.mistakeTagCounts]);

  const activeDrillTags = useMemo(() => {
    if (nextDrill && nextDrill.tacticalTags.length > 0) {
      return nextDrill.tacticalTags.slice(0, 3).map(formatTacticalTagZh);
    }
    return fallbackWeaknessTags;
  }, [fallbackWeaknessTags, nextDrill]);

  const handleQuickStart = () => {
    if (draftMode === 'human') {
      props.onStartQuickGame({
        opponentMode: 'human',
        kyu: draftKyu,
        playerColor: 'black',
        handicap: draftHandicap,
      });
      return;
    }
    const resolvedColor: PlayerColor =
      draftColor === 'random' ? (Math.random() < 0.5 ? 'black' : 'white') : draftColor;
    props.onStartQuickGame({
      opponentMode: 'ai',
      kyu: draftKyu,
      playerColor: resolvedColor,
      handicap: draftHandicap,
    });
  };

  const rankText = formatStandardRank(props.profile.currentKyu);
  const stageText = describeChineseRankStage(props.profile.currentKyu);

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-5 px-5 py-5 sm:px-7">
      {/* 顶部状态栏 */}
      <header>
        <h1 className="text-xl font-bold tracking-tight text-stone-900 sm:text-[22px]">
          你好，棋友
        </h1>
        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-stone-500">
          <span>
            当前棋力：
            <strong className="font-semibold text-[#9a5519]">
              {rankText} · {stageText}
            </strong>
          </span>
          <span className="text-stone-300">|</span>
          <span className="tabular-nums">
            待练错题 {unsolvedMistakes.length} · 棋谱 {props.recentGames.length}
          </span>
        </div>
      </header>

      {/* 一、对弈中心（lg 以上左右双栏一体白卡，宣纸 + 墨黑主按钮 + 暖榧木点缀） */}
      <section className="space-y-2.5">
        <h2 className="text-sm font-bold text-stone-800">对弈中心</h2>

        <div className="grid grid-cols-1 gap-5 rounded-2xl border border-[#ebe7df] bg-white p-5 shadow-[0_1px_3px_rgba(28,25,23,0.03)] sm:p-6 lg:grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)] lg:items-center lg:gap-7">
          {/* 左半区：进行中/最近一局缩略续弈 */}
          <div className="flex flex-col justify-center">
            {featuredGame ? (
              <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center">
                <MiniBoardThumbnail gameId={featuredGame.gameId} size={136} />

                <div className="min-w-0 flex-1">
                  <span
                    className={[
                      'inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold',
                      featuredGame.resultZh
                        ? 'bg-stone-100 text-stone-600'
                        : 'bg-[#f5eee3] text-[#9a5519]',
                    ].join(' ')}
                  >
                    {featuredGame.resultZh
                      ? '已完赛'
                      : featuredGame.studyMode
                        ? '打谱研究'
                        : '进行中'}
                  </span>

                  <h3 className="mt-2 truncate text-lg font-bold tracking-tight text-stone-900">
                    {featuredGame.title} · 第 {featuredGame.moveCount} 手
                  </h3>

                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-stone-500">
                    <span>
                      {featuredGame.opponentMode === 'human'
                        ? '双人对弈'
                        : `执${featuredGame.playerColor === 'black' ? '黑' : '白'}`}
                    </span>
                    <span className="text-stone-300">|</span>
                    <span>{formatGameRuleSummary(featuredGame.handicap, featuredGame.komi)}</span>
                    {featuredGame.resultZh && (
                      <>
                        <span className="text-stone-300">|</span>
                        <span>{featuredGame.resultZh}</span>
                      </>
                    )}
                  </div>

                  <div className="mt-4 flex flex-wrap items-center gap-2.5">
                    {!featuredGame.studyMode && !featuredGame.resultZh ? (
                      <>
                        <button
                          type="button"
                          onClick={() => props.onOpenPlay(featuredGame.gameId)}
                          className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#1c1b1a] px-4 text-xs font-semibold text-white shadow-2xs transition hover:bg-stone-800"
                        >
                          <Play className="h-3.5 w-3.5" />
                          <span>继续对弈</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => props.onOpenReview(featuredGame.gameId)}
                          className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3.5 text-xs font-medium text-stone-700 transition hover:bg-stone-50 hover:text-stone-900"
                        >
                          <BookOpen className="h-3.5 w-3.5 text-stone-500" />
                          <span>复盘分析</span>
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => props.onOpenReview(featuredGame.gameId)}
                          className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#1c1b1a] px-4 text-xs font-semibold text-white shadow-2xs transition hover:bg-stone-800"
                        >
                          <BookOpen className="h-3.5 w-3.5" />
                          <span>复盘分析</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => props.onOpenPlay(featuredGame.gameId)}
                          className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3.5 text-xs font-medium text-stone-700 transition hover:bg-stone-50 hover:text-stone-900"
                        >
                          <Play className="h-3.5 w-3.5 text-stone-500" />
                          <span>打开棋盘</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center">
                <MiniBoardThumbnail size={136} />

                <div className="min-w-0 flex-1">
                  <h3 className="text-base font-bold tracking-tight text-stone-900">暂无对局记录</h3>
                  <p className="mt-1 text-xs text-stone-500">
                    在右侧选好棋力与先后手即可开局
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* 右半区：新开一局配置（人机 / 人人） */}
          <div className="border-t border-stone-100 pt-5 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-7">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-stone-900">新开一局</h3>
              <span className="text-[11px] text-stone-400">19 路 · 中国规则</span>
            </div>

            {/* 对弈模式分段切换 */}
            <div
              role="tablist"
              aria-label="选择对弈模式"
              className="mt-3 grid grid-cols-2 rounded-xl border border-[#e8e2d7] bg-[#f3efe7] p-1"
            >
              {(
                [
                  { value: 'ai', label: '人机对弈' },
                  { value: 'human', label: '人人对弈' },
                ] as const
              ).map((item) => {
                const selected = draftMode === item.value;
                return (
                  <button
                    key={item.value}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setDraftMode(item.value)}
                    className={[
                      'relative inline-flex min-h-8 items-center justify-center rounded-lg text-xs transition',
                      selected
                        ? 'bg-white font-semibold text-stone-900 shadow-2xs'
                        : 'font-medium text-stone-600 hover:text-stone-900',
                    ].join(' ')}
                  >
                    <TouchTarget axis="vertical" />
                    {item.label}
                  </button>
                );
              })}
            </div>

            {draftMode === 'human' ? (
              <div className="mt-2.5 space-y-2.5">
                <div className="relative">
                  <select
                    value={draftHandicap}
                    onChange={(e) => setDraftHandicap(Number(e.target.value))}
                    aria-label="选择分先或让子"
                    className="h-9 w-full appearance-none rounded-xl border border-[#e5dfd4] bg-[#faf8f4] pr-8 pl-3 text-xs font-medium text-stone-800 transition focus:border-stone-400 focus:bg-white focus:outline-none"
                  >
                    <option value={0}>分先（黑贴 7.5 目）</option>
                    {[2, 3, 4, 5, 6, 7, 8, 9].map((h) => (
                      <option key={h} value={h}>
                        让 {h} 子（黑贴 0.5 目）
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    className="pointer-events-none absolute top-1/2 right-2.5 h-3.5 w-3.5 -translate-y-1/2 text-stone-400"
                    aria-hidden="true"
                  />
                </div>
                <p className="rounded-xl bg-[#faf8f4] px-3 py-2 text-[11px] leading-relaxed text-stone-500">
                  支持面对面轮流落子与「自由摆子」摆死活题试下，不计入排位与错题本。
                </p>
              </div>
            ) : (
              <>
                {/* 级段位与贴目/让子双下拉 */}
                <div className="mt-2.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div className="relative">
                    <select
                      value={draftKyu}
                      onChange={(e) => setDraftKyu(clampKyu(Number(e.target.value)))}
                      aria-label="选择陪练级段位"
                      className="h-9 w-full appearance-none rounded-xl border border-[#e5dfd4] bg-[#faf8f4] pr-8 pl-3 text-xs font-medium text-stone-800 transition focus:border-stone-400 focus:bg-white focus:outline-none"
                    >
                      {ALL_KYUS.map((k) => (
                        <option key={k} value={k}>
                          {formatStandardRank(k)} · {describeChineseRankStage(k)}
                        </option>
                      ))}
                    </select>
                    <ChevronDown
                      className="pointer-events-none absolute top-1/2 right-2.5 h-3.5 w-3.5 -translate-y-1/2 text-stone-400"
                      aria-hidden="true"
                    />
                  </div>

                  <div className="relative">
                    <select
                      value={draftHandicap}
                      onChange={(e) => setDraftHandicap(Number(e.target.value))}
                      aria-label="选择分先或让子"
                      className="h-9 w-full appearance-none rounded-xl border border-[#e5dfd4] bg-[#faf8f4] pr-8 pl-3 text-xs font-medium text-stone-800 transition focus:border-stone-400 focus:bg-white focus:outline-none"
                    >
                      <option value={0}>分先（黑贴 7.5 目）</option>
                      {[2, 3, 4, 5, 6, 7, 8, 9].map((h) => (
                        <option key={h} value={h}>
                          让 {h} 子（黑贴 0.5 目）
                        </option>
                      ))}
                    </select>
                    <ChevronDown
                      className="pointer-events-none absolute top-1/2 right-2.5 h-3.5 w-3.5 -translate-y-1/2 text-stone-400"
                      aria-hidden="true"
                    />
                  </div>
                </div>

                {/* 先后手统一分段控件 */}
                <div
                  role="radiogroup"
                  aria-label="选择先后手"
                  className="mt-2.5 grid grid-cols-3 rounded-xl border border-[#e8e2d7] bg-[#f3efe7] p-1"
                >
                  {(
                    [
                      { value: 'black', label: draftHandicap >= 2 ? '执黑受让' : '执黑先行' },
                      { value: 'white', label: draftHandicap >= 2 ? '执白让子' : '执白后行' },
                      { value: 'random', label: '随机猜先' },
                    ] as const
                  ).map((item) => {
                    const selected = draftColor === item.value;
                    return (
                      <button
                        key={item.value}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => setDraftColor(item.value)}
                        className={[
                          'relative inline-flex min-h-8 items-center justify-center rounded-lg text-xs transition',
                          selected
                            ? 'bg-white font-semibold text-stone-900 shadow-2xs'
                            : 'font-medium text-stone-600 hover:text-stone-900',
                        ].join(' ')}
                      >
                        <TouchTarget axis="vertical" />
                        {item.label}
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            <button
              type="button"
              onClick={handleQuickStart}
              className={[
                'mt-3.5 flex h-9.5 w-full items-center justify-center rounded-xl px-4 text-xs font-semibold transition',
                featuredGame
                  ? 'border border-[#dcd5c9] bg-[#f7f4ee] text-stone-900 hover:border-stone-400 hover:bg-[#efeae0]'
                  : 'bg-[#1c1b1a] text-white shadow-xs hover:bg-stone-800',
              ].join(' ')}
            >
              {draftMode === 'human' ? '开始人人对弈' : '开启新对弈'}
            </button>
          </div>
        </div>
      </section>

      {/* 二、中排双栏：错题训练 + 棋谱工具 */}
      <section className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        {/* 左栏：错题训练 */}
        <div className="flex flex-col space-y-2.5">
          <h2 className="text-sm font-bold text-stone-800">错题训练</h2>

          <div className="flex flex-1 flex-col justify-between rounded-2xl border border-[#ebe7df] bg-white p-5 shadow-[0_1px_3px_rgba(28,25,23,0.03)]">
            <div>
              <span
                className={[
                  'inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold tabular-nums',
                  unsolvedMistakes.length > 0
                    ? 'bg-[#f5eee3] text-[#9a5519]'
                    : 'bg-stone-100 text-stone-500',
                ].join(' ')}
              >
                {unsolvedMistakes.length} 待练 · {masteredCount} 已掌握
              </span>

              <div className="mt-3.5 flex items-start gap-4">
                <MiniBoardThumbnail
                  gameId={nextDrill?.gameId}
                  upToMoveNum={nextDrill?.moveNum}
                  cropAroundCoord={nextDrill?.playedCoord ?? 'Q14'}
                  size={104}
                />

                <div className="min-w-0 flex-1">
                  <h3 className="truncate text-sm font-bold text-stone-900">
                    {nextDrill
                      ? `${nextDrill.gameTitle} · 第 ${nextDrill.moveNum} 手`
                      : '暂无待练错题'}
                  </h3>

                  <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-stone-500">
                    {nextDrill ? nextDrill.noteZh : '对局与复盘中的关键失误会自动收录至此。'}
                  </p>

                  {activeDrillTags.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {activeDrillTags.map((tag) => (
                        <span
                          key={tag}
                          className="rounded-md bg-[#f6f3ec] px-2 py-0.5 text-[11px] font-medium text-stone-600"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="mt-3.5 flex flex-wrap items-center gap-3">
                    {nextDrill ? (
                      <>
                        <button
                          type="button"
                          onClick={() => props.onPracticeMistake(nextDrill)}
                          className="inline-flex h-8.5 items-center gap-1.5 rounded-xl border border-[#dcd5c9] bg-[#f7f4ee] px-3.5 py-1.5 text-xs font-semibold text-stone-900 transition hover:bg-[#efeae0]"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          <span>练这一题</span>
                        </button>
                        <button
                          type="button"
                          onClick={props.onOpenDrillsBook}
                          className="inline-flex items-center gap-1 text-xs font-medium text-stone-500 transition hover:text-stone-900"
                        >
                          <span>全部 ({props.mistakes.length})</span>
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={props.onOpenDrillsBook}
                        className="inline-flex h-8.5 items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-stone-700 transition hover:bg-stone-50"
                      >
                        <span>查看错题本</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* 右栏：棋谱导入 */}
        <div className="flex flex-col space-y-2.5">
          <h2 className="text-sm font-bold text-stone-800">棋谱导入</h2>

          <div className="grid flex-1 grid-cols-2 gap-3.5 rounded-2xl border border-[#ebe7df] bg-white p-4 shadow-[0_1px_3px_rgba(28,25,23,0.03)]">
            <button
              type="button"
              onClick={props.onOpenPhotoImport}
              className="group flex flex-col items-center justify-center rounded-xl border border-[#ece7de] bg-[#f7f5f0] px-3 py-6 text-center transition hover:border-[#dcd4c6] hover:bg-[#f1eee6]"
            >
              <ScanLine className="h-6 w-6 text-stone-600 transition group-hover:text-stone-900" />
              <div className="mt-2.5 text-sm font-bold text-stone-900">拍照识谱</div>
              <p className="mt-1 text-[11px] text-stone-500">识别实体棋盘或棋书</p>
            </button>

            <button
              type="button"
              onClick={props.onImportSgfClick}
              className="group flex flex-col items-center justify-center rounded-xl border border-[#ece7de] bg-[#f7f5f0] px-3 py-6 text-center transition hover:border-[#dcd4c6] hover:bg-[#f1eee6]"
            >
              <FileUp className="h-6 w-6 text-stone-600 transition group-hover:text-stone-900" />
              <div className="mt-2.5 text-sm font-bold text-stone-900">导入棋谱</div>
              <p className="mt-1 text-[11px] text-stone-500">野狐 / 弈客链接或 SGF</p>
            </button>
          </div>
        </div>
      </section>

      {/* 三、最近棋局 */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-stone-800">最近棋局</h2>
          <button
            type="button"
            onClick={props.onOpenGamesLibrary}
            className="inline-flex items-center gap-1 text-xs font-medium text-stone-500 transition hover:text-stone-900"
          >
            <span>全部 ({props.recentGames.length})</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        {props.recentGames.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#ded8cd] bg-white/70 px-5 py-8 text-center text-xs text-stone-400">
            暂无对局记录
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3.5 md:grid-cols-3">
            {props.recentGames.slice(0, 3).map((g) => {
              const isOngoing = !g.studyMode && !g.resultZh;
              return (
                <button
                  key={g.gameId}
                  type="button"
                  onClick={() =>
                    isOngoing ? props.onOpenPlay(g.gameId) : props.onOpenReview(g.gameId)
                  }
                  className="flex items-center gap-3.5 rounded-2xl border border-[#ebe7df] bg-white p-3.5 text-left shadow-[0_1px_2px_rgba(28,25,23,0.03)] transition hover:border-stone-300 hover:bg-[#fcfbf9]"
                >
                  <MiniBoardThumbnail gameId={g.gameId} size={58} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-bold text-stone-900">{g.title}</div>
                    <div className="mt-1 truncate text-[11px] text-stone-500 tabular-nums">
                      第 {g.moveCount} 手 ·{' '}
                      {g.opponentMode === 'human'
                        ? '双人对弈'
                        : `玩家执${g.playerColor === 'black' ? '黑' : '白'} · ${formatStandardRank(g.kyu)}`}
                    </div>
                    {isOngoing ? (
                      <span className="mt-1 inline-flex rounded-md bg-[#f5eee3] px-2 py-0.5 text-[10px] font-semibold text-[#9a5519]">
                        进行中 · 续弈
                      </span>
                    ) : (
                      <div className="mt-1 truncate text-[11px] text-stone-400">
                        {g.resultZh ?? formatGameRuleSummary(g.handicap, g.komi)}
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
