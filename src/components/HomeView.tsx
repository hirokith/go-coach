import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Award,
  BookOpen,
  Camera,
  FileUp,
  Flame,
  FolderOpen,
  Play,
  Shuffle,
  Sparkles,
  Swords,
  Target,
} from 'lucide-react';
import {
  clampKyu,
  describeChineseRankStage,
  formatStandardRank,
  type PlayerColor,
  type PlayerProfileState,
  STRONGEST_KYU,
  WEAKEST_KYU,
} from '../../shared/types';
import { BLACK, N, PASS, POINTS, ptX, ptY, WHITE } from '../core/board19';
import { loadLocalGameSnapshot, type RecentGameEntry } from '../core/gameRouter';
import { formatTacticalTagZh, type MistakeDrillItem } from '../core/mistakeBook';
import { GameTree19 } from '../core/sgf';

export interface HomeViewProps {
  profile: PlayerProfileState;
  recentGames: RecentGameEntry[];
  mistakes: MistakeDrillItem[];
  engineReadyLabel: string;
  engineIsReady: boolean;
  onStartQuickGame: (opts: { kyu: number; playerColor: PlayerColor; handicap: number }) => void;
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

const QUICK_RANK_PRESETS: ReadonlyArray<{ kyu: number; tag: string }> = [
  { kyu: 22, tag: '启蒙' },
  { kyu: 15, tag: '入门' },
  { kyu: 10, tag: '围空' },
  { kyu: 5, tag: '进阶' },
  { kyu: 0, tag: '1段' },
];

const STAR_PTS: ReadonlyArray<[number, number]> = [
  [3, 3],
  [9, 3],
  [15, 3],
  [3, 9],
  [9, 9],
  [15, 9],
  [3, 15],
  [9, 15],
  [15, 15],
];

type ColorChoice = PlayerColor | 'random';

function formatRelativeTime(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return '刚刚';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`;
  const d = new Date(ts);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

/**
 * 真实渲染本地 SGF 棋局当前盘面的 19×19 迷你榧木缩略棋盘
 */
function MiniBoardThumbnail({ gameId, size = 84 }: { gameId?: string; size?: number }) {
  const preview = useMemo(() => {
    if (!gameId) return null;
    const snap = loadLocalGameSnapshot(gameId);
    if (!snap?.sgf) return null;
    try {
      const tree = GameTree19.fromSGF(snap.sgf);
      let end = tree.root;
      while (end.children[0]) end = end.children[0];
      tree.goTo(end);
      const stones: Array<{ x: number; y: number; color: number; isLast: boolean }> = [];
      const lastMove = end.isPass ? PASS : end.move;
      for (const p of POINTS) {
        const c = tree.board.color[p];
        if (c === BLACK || c === WHITE) {
          stones.push({
            x: ptX(p),
            y: ptY(p),
            color: c,
            isLast: p === lastMove,
          });
        }
      }
      return stones;
    } catch {
      return null;
    }
  }, [gameId]);

  // 无存档时的雅致星小目示意摆子
  const decorativeStones = useMemo(
    () => [
      { x: 15, y: 3, color: BLACK, isLast: false },
      { x: 3, y: 15, color: WHITE, isLast: false },
      { x: 15, y: 15, color: BLACK, isLast: false },
      { x: 3, y: 3, color: WHITE, isLast: false },
      { x: 16, y: 13, color: WHITE, isLast: false },
      { x: 13, y: 16, color: BLACK, isLast: true },
    ],
    [],
  );

  const stones = preview && preview.length > 0 ? preview : decorativeStones;
  const pad = 6;
  const span = 100 - pad * 2;
  const cell = span / (N - 1);

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      className="shrink-0 rounded-xl border border-amber-900/15 bg-[#dfb678] shadow-2xs"
      aria-hidden="true"
    >
      {/* 19 路细网格线 */}
      {Array.from({ length: N }, (_, i) => {
        const pos = +(pad + i * cell).toFixed(2);
        return (
          <g key={i}>
            <line
              x1={pad}
              y1={pos}
              x2={100 - pad}
              y2={pos}
              stroke="#5c4021"
              strokeOpacity={i === 0 || i === N - 1 ? 0.55 : 0.28}
              strokeWidth={i === 0 || i === N - 1 ? 0.8 : 0.45}
            />
            <line
              x1={pos}
              y1={pad}
              x2={pos}
              y2={100 - pad}
              stroke="#5c4021"
              strokeOpacity={i === 0 || i === N - 1 ? 0.55 : 0.28}
              strokeWidth={i === 0 || i === N - 1 ? 0.8 : 0.45}
            />
          </g>
        );
      })}

      {/* 星位 */}
      {STAR_PTS.map(([sx, sy]) => (
        <circle
          key={`${sx}-${sy}`}
          cx={+(pad + sx * cell).toFixed(2)}
          cy={+(pad + sy * cell).toFixed(2)}
          r={0.95}
          fill="#4a3319"
          fillOpacity={0.65}
        />
      ))}

      {/* 盘面黑白子 */}
      {stones.map((s, idx) => {
        const cx = +(pad + s.x * cell).toFixed(2);
        const cy = +(pad + s.y * cell).toFixed(2);
        return (
          <g key={idx}>
            <circle
              cx={cx}
              cy={cy}
              r={+(cell * 0.47).toFixed(2)}
              fill={s.color === BLACK ? '#18181b' : '#fafaf9'}
              stroke={s.color === BLACK ? '#09090b' : '#78716c'}
              strokeWidth={0.35}
            />
            {s.isLast && (
              <circle
                cx={cx}
                cy={cy}
                r={+(cell * 0.21).toFixed(2)}
                fill="none"
                stroke={s.color === BLACK ? '#fbbf24' : '#dc2626'}
                strokeWidth={0.75}
              />
            )}
          </g>
        );
      })}
    </svg>
  );
}

export function HomeView(props: HomeViewProps) {
  const [draftKyu, setDraftKyu] = useState<number>(props.profile.currentKyu);
  const [draftColor, setDraftColor] = useState<ColorChoice>('black');
  const [draftHandicap, setDraftHandicap] = useState<number>(0);

  useEffect(() => {
    setDraftKyu(props.profile.currentKyu);
  }, [props.profile.currentKyu]);

  const latestGame = props.recentGames[0] ?? null;
  const unsolvedMistakes = useMemo(
    () => props.mistakes.filter((m) => m.solvedCount === 0),
    [props.mistakes],
  );
  const masteredCount = props.mistakes.length - unsolvedMistakes.length;
  const nextDrill = unsolvedMistakes[0] ?? null;

  const topWeaknessTags = useMemo(() => {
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

  const handleQuickStart = () => {
    const resolvedColor: PlayerColor =
      draftColor === 'random' ? (Math.random() < 0.5 ? 'black' : 'white') : draftColor;
    props.onStartQuickGame({
      kyu: draftKyu,
      playerColor: resolvedColor,
      handicap: draftHandicap,
    });
  };

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-4 pt-2 pb-12 sm:px-6">
      {/* 第一屏主工作区：左侧快速开局台 + 右侧续弈/错题双情境卡 */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        {/* 左侧：棋力成长状态 + 免弹窗一键开局工作台 */}
        <div className="flex flex-col justify-between gap-5 rounded-3xl border border-stone-200/85 bg-white p-6 shadow-2xs">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="inline-flex items-center gap-2 rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-900 ring-1 ring-amber-200/70">
                <Award className="h-3.5 w-3.5 text-amber-600" />
                <span>
                  当前棋力 {formatStandardRank(props.profile.currentKyu)} ·{' '}
                  {describeChineseRankStage(props.profile.currentKyu)}
                </span>
              </div>
              <h2 className="mt-3 text-xl font-semibold tracking-tight text-stone-900 sm:text-2xl">
                一局一复盘，步步见棋理
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-stone-500 sm:text-sm">
                浏览器本地 WebGPU 驱动 19 路 KataGo 陪练，结合棋盘逐帧动画推演与 AI 老师语音讲评。
              </p>
            </div>

            <div className="flex flex-col items-end gap-1.5 text-right">
              <span
                className={[
                  'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium',
                  props.engineIsReady
                    ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/70'
                    : 'bg-stone-100 text-stone-600',
                ].join(' ')}
              >
                <span
                  className={[
                    'h-1.5 w-1.5 rounded-full',
                    props.engineIsReady ? 'bg-emerald-500' : 'animate-pulse bg-amber-500',
                  ].join(' ')}
                />
                <span>{props.engineReadyLabel}</span>
              </span>
              <span className="text-xs text-stone-400 tabular-nums">
                累计 {props.profile.wins} 胜 {props.profile.losses} 负
                {props.profile.bestKyu !== null
                  ? ` · 最高 ${formatStandardRank(props.profile.bestKyu)}`
                  : ''}
              </span>
            </div>
          </div>

          {/* 内联开局参数面板 */}
          <div className="space-y-3.5 rounded-2xl border border-stone-100 bg-[#faf9f6] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-stone-700">选择本局 AI 陪练棋力</span>
              <div className="flex flex-wrap items-center gap-1.5">
                {QUICK_RANK_PRESETS.map((p) => {
                  const active = draftKyu === p.kyu;
                  return (
                    <button
                      key={p.kyu}
                      type="button"
                      onClick={() => setDraftKyu(p.kyu)}
                      className={[
                        'rounded-full px-2.5 py-0.5 text-[11px] font-medium transition',
                        active
                          ? 'bg-stone-900 text-white'
                          : 'bg-white text-stone-600 ring-1 ring-stone-200/80 hover:bg-stone-100',
                      ].join(' ')}
                    >
                      {formatStandardRank(p.kyu)}·{p.tag}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <select
                value={draftKyu}
                onChange={(e) => setDraftKyu(clampKyu(Number(e.target.value)))}
                aria-label="选择陪练级段位"
                className="h-9 w-full rounded-xl border border-stone-200 bg-white px-3 text-xs font-medium text-stone-800 focus:border-stone-400 focus:outline-none"
              >
                {ALL_KYUS.map((k) => (
                  <option key={k} value={k}>
                    {formatStandardRank(k)} · {describeChineseRankStage(k)}
                  </option>
                ))}
              </select>

              <select
                value={draftHandicap}
                onChange={(e) => setDraftHandicap(Number(e.target.value))}
                aria-label="选择分先或让子"
                className="h-9 w-full rounded-xl border border-stone-200 bg-white px-3 text-xs font-medium text-stone-800 focus:border-stone-400 focus:outline-none"
              >
                <option value={0}>分先对局（黑贴 7.5 目）</option>
                {[2, 3, 4, 5, 6, 7, 8, 9].map((h) => (
                  <option key={h} value={h}>
                    让 {h} 子局（星位预设黑子）
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setDraftColor('black')}
                className={[
                  'inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border text-xs font-semibold transition',
                  draftColor === 'black'
                    ? 'border-stone-900 bg-stone-900 text-white'
                    : 'border-stone-200 bg-white text-stone-700 hover:bg-stone-50',
                ].join(' ')}
              >
                <span className="h-2.5 w-2.5 rounded-full bg-stone-950 ring-1 ring-white/40" />
                <span>{draftHandicap >= 2 ? '执黑受让' : '执黑先行'}</span>
              </button>

              <button
                type="button"
                onClick={() => setDraftColor('white')}
                className={[
                  'inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border text-xs font-semibold transition',
                  draftColor === 'white'
                    ? 'border-stone-900 bg-stone-900 text-white'
                    : 'border-stone-200 bg-white text-stone-700 hover:bg-stone-50',
                ].join(' ')}
              >
                <span className="h-2.5 w-2.5 rounded-full bg-white ring-1 ring-stone-400" />
                <span>{draftHandicap >= 2 ? '执白让子' : '执白后行'}</span>
              </button>

              <button
                type="button"
                onClick={() => setDraftColor('random')}
                className={[
                  'inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border text-xs font-semibold transition',
                  draftColor === 'random'
                    ? 'border-stone-900 bg-stone-900 text-white'
                    : 'border-stone-200 bg-white text-stone-700 hover:bg-stone-50',
                ].join(' ')}
              >
                <Shuffle className="h-3.5 w-3.5" />
                <span>随机猜先</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={handleQuickStart}
              className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-2xl bg-stone-900 px-6 text-sm font-semibold text-white shadow-xs transition hover:bg-stone-800"
            >
              <Swords className="h-4 w-4" />
              <span>开始人机对弈</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* 右侧：最近一局实时缩略续弈卡 + 错题靶向闯关卡 */}
        <div className="flex flex-col gap-4">
          {/* 卡片 A：继续最近一局 / 新手三步引导 */}
          <div className="flex flex-1 flex-col justify-between gap-4 rounded-3xl border border-stone-200/85 bg-white p-5 shadow-2xs">
            {latestGame ? (
              <>
                <div className="flex items-start justify-between gap-3.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span
                        className={[
                          'inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold',
                          latestGame.resultZh
                            ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/70'
                            : latestGame.studyMode
                              ? 'bg-sky-50 text-sky-700 ring-1 ring-sky-200/70'
                              : 'bg-amber-50 text-amber-800 ring-1 ring-amber-200/70',
                        ].join(' ')}
                      >
                        {latestGame.resultZh
                          ? '已终局'
                          : latestGame.studyMode
                            ? '复盘研究'
                            : '进行中'}
                      </span>
                      <span className="text-xs text-stone-400">
                        {formatRelativeTime(latestGame.updatedAt)}
                      </span>
                    </div>

                    <h3 className="mt-2 truncate text-base font-semibold text-stone-900">
                      {latestGame.title}
                    </h3>
                    <p className="mt-1 text-xs text-stone-500">
                      已下至第 {latestGame.moveCount} 手 · 玩家执
                      {latestGame.playerColor === 'black' ? '黑' : '白'} ·{' '}
                      {formatStandardRank(latestGame.kyu)}
                    </p>
                    {latestGame.resultZh && (
                      <p className="mt-1 truncate text-xs font-medium text-emerald-700">
                        结果：{latestGame.resultZh}
                      </p>
                    )}
                  </div>

                  <MiniBoardThumbnail gameId={latestGame.gameId} size={88} />
                </div>

                <div className="flex items-center gap-2 border-t border-stone-100 pt-3.5">
                  {!latestGame.studyMode && !latestGame.resultZh ? (
                    <>
                      <button
                        type="button"
                        onClick={() => props.onOpenPlay(latestGame.gameId)}
                        className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl bg-amber-600 px-3.5 text-xs font-semibold text-white transition hover:bg-amber-700"
                      >
                        <Play className="h-3.5 w-3.5" /> 继续这盘对弈
                      </button>
                      <button
                        type="button"
                        onClick={() => props.onOpenReview(latestGame.gameId)}
                        className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3.5 text-xs font-semibold text-stone-700 transition hover:bg-stone-50"
                      >
                        <BookOpen className="h-3.5 w-3.5" /> 复盘
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => props.onOpenReview(latestGame.gameId)}
                        className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl bg-stone-900 px-3.5 text-xs font-semibold text-white transition hover:bg-stone-800"
                      >
                        <BookOpen className="h-3.5 w-3.5" /> 进入复盘研究
                      </button>
                      <button
                        type="button"
                        onClick={() => props.onOpenPlay(latestGame.gameId)}
                        className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3.5 text-xs font-semibold text-stone-700 transition hover:bg-stone-50"
                      >
                        <Play className="h-3.5 w-3.5" /> 打开棋盘
                      </button>
                    </>
                  )}
                </div>
              </>
            ) : (
              <div className="flex h-full items-center justify-between gap-4">
                <div className="space-y-2">
                  <span className="inline-flex items-center gap-1 rounded-md bg-stone-100 px-2 py-0.5 text-[11px] font-semibold text-stone-700">
                    <Sparkles className="h-3 w-3 text-amber-600" /> 欢迎来到星弈
                  </span>
                  <h3 className="text-base font-semibold text-stone-900">三步闭环提升实战棋力</h3>
                  <ul className="space-y-1 text-xs text-stone-500">
                    <li>1. 选择匹配级段位，与拟人化 AI 实战对弈</li>
                    <li>2. 棋盘叠加动画逐手对比「正解推演」与「实战吃亏」</li>
                    <li>3. 失误自动收录错题本，随时上盘闯关重练</li>
                  </ul>
                </div>
                <MiniBoardThumbnail size={88} />
              </div>
            )}
          </div>

          {/* 卡片 B：实战错题靶向闯关 */}
          <div className="flex flex-1 flex-col justify-between gap-3.5 rounded-3xl border border-stone-200/85 bg-white p-5 shadow-2xs">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded-md bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700 ring-1 ring-rose-200/70">
                    <Target className="h-3 w-3" /> 实战错题本
                  </span>
                  <span className="text-xs text-stone-400 tabular-nums">
                    待攻克 {unsolvedMistakes.length} · 已掌握 {masteredCount}
                  </span>
                </div>
                <h3 className="mt-2 text-base font-semibold text-stone-900">
                  {nextDrill
                    ? `待重练：${nextDrill.gameTitle} · 第 ${nextDrill.moveNum} 手`
                    : '暂无待攻克错题'}
                </h3>
                <p className="mt-1 line-clamp-2 text-xs text-stone-500">
                  {nextDrill
                    ? nextDrill.noteZh
                    : '对弈或整盘复盘中亏损超过 2 目的失误会自动整理到这里，供你回到失误前一刻重新找正解。'}
                </p>
              </div>
            </div>

            {topWeaknessTags.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-stone-400">近期高频薄弱项：</span>
                {topWeaknessTags.map((label) => (
                  <span
                    key={label}
                    className="rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-medium text-amber-800 ring-1 ring-amber-200/60"
                  >
                    {label}
                  </span>
                ))}
              </div>
            )}

            <div className="flex items-center gap-2 border-t border-stone-100 pt-3">
              {nextDrill ? (
                <>
                  <button
                    type="button"
                    onClick={() => props.onPracticeMistake(nextDrill)}
                    className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-xs font-semibold text-white transition hover:bg-emerald-700"
                  >
                    <Flame className="h-3.5 w-3.5" /> 立即闯关这一题
                  </button>
                  <button
                    type="button"
                    onClick={props.onOpenDrillsBook}
                    className="inline-flex h-9 items-center justify-center rounded-xl border border-stone-200 bg-white px-3.5 text-xs font-semibold text-stone-700 transition hover:bg-stone-50"
                  >
                    全部错题
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={props.onOpenDrillsBook}
                  className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-stone-200 bg-stone-50 px-3.5 text-xs font-semibold text-stone-700 transition hover:bg-stone-100"
                >
                  <Target className="h-3.5 w-3.5" /> 查看错题本
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* 第二排：三大常用棋谱工具快捷入口 */}
      <section className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
        <button
          type="button"
          onClick={props.onOpenPhotoImport}
          className="group flex items-start gap-3.5 rounded-2xl border border-stone-200/80 bg-white p-4 text-left shadow-2xs transition hover:border-stone-300 hover:bg-stone-50/50"
        >
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-amber-50 text-amber-700 ring-1 ring-amber-200/60 transition group-hover:bg-amber-100">
            <Camera className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-stone-900">拍照识谱导入</div>
            <p className="mt-0.5 text-xs leading-relaxed text-stone-500">
              拍摄实体棋盘或棋书局面，自动识别黑白子生成可推演棋盘
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={props.onImportSgfClick}
          className="group flex items-start gap-3.5 rounded-2xl border border-stone-200/80 bg-white p-4 text-left shadow-2xs transition hover:border-stone-300 hover:bg-stone-50/50"
        >
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-sky-50 text-sky-700 ring-1 ring-sky-200/60 transition group-hover:bg-sky-100">
            <FileUp className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-stone-900">导入 SGF 复盘</div>
            <p className="mt-0.5 text-xs leading-relaxed text-stone-500">
              导入网棋或比赛 `.sgf` 棋谱，扫描全谱胜率曲线与关键胜负处
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={props.onOpenGamesLibrary}
          className="group flex items-start gap-3.5 rounded-2xl border border-stone-200/80 bg-white p-4 text-left shadow-2xs transition hover:border-stone-300 hover:bg-stone-50/50"
        >
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-stone-100 text-stone-700 ring-1 ring-stone-200/80 transition group-hover:bg-stone-200/80">
            <FolderOpen className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-stone-900">
              棋谱库（{props.recentGames.length} 局）
            </div>
            <p className="mt-0.5 text-xs leading-relaxed text-stone-500">
              管理全部对弈与研究记录，支持导出标准 SGF 与复制分享链接
            </p>
          </div>
        </button>
      </section>

      {/* 第三排：最近棋局列表（有历史记录时展示前 3 局带缩略棋盘） */}
      {props.recentGames.length > 1 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-stone-800">最近棋局</h3>
            <button
              type="button"
              onClick={props.onOpenGamesLibrary}
              className="inline-flex items-center gap-1 text-xs font-medium text-stone-500 transition hover:text-stone-900"
            >
              <span>查看全部 {props.recentGames.length} 局</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {props.recentGames.slice(0, 3).map((g) => (
              <button
                key={g.gameId}
                type="button"
                onClick={() =>
                  g.studyMode || g.resultZh
                    ? props.onOpenReview(g.gameId)
                    : props.onOpenPlay(g.gameId)
                }
                className="flex items-center gap-3 rounded-2xl border border-stone-200/80 bg-white p-3.5 text-left shadow-2xs transition hover:border-stone-300 hover:bg-stone-50/40"
              >
                <MiniBoardThumbnail gameId={g.gameId} size={56} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-semibold text-stone-900">{g.title}</div>
                  <div className="mt-1 text-[11px] text-stone-500">
                    第 {g.moveCount} 手 · {formatStandardRank(g.kyu)}
                  </div>
                  <div className="mt-0.5 truncate text-[11px] font-medium text-emerald-700">
                    {g.resultZh ?? (g.studyMode ? '点击进入复盘' : '进行中 · 点击续弈')}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}
    </main>
  );
}
