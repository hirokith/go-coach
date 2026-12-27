/**
 * 弈境游戏主大厅舞台（HomeView）
 *
 * - 大号行楷毛笔书法题匾「弈境」+ 朱砂「手谈」小方印；
 * - 四大战牌全部采用双层描金乌木漆匣 `.go-lacquer-frame` + 四角古铜回纹 `<CornerFiligree />` + 暗刻棋格星位纹；
 * - 零原生 `<select>`：让子规制改为精致 `<GameTokenPicker>` 令牌阵，段位采用毛笔行楷步进坛；
 * - 立体器物按键（鎏金主战键 / 碧玉键 / 乌木镶铜键）与宋刻字体体系。
 */
import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Download,
  FileUp,
  Flame,
  LayoutGrid,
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
import { playUiTick } from '../core/gameSound';
import type { RecentGameEntry } from '../core/gameRouter';
import { formatTacticalTagZh, type MistakeDrillItem } from '../core/mistakeBook';
import type { GoThemeMode } from '../core/theme';
import { formatGameRuleSummary } from '../core/workbenchHelpers';
import { MiniBoardThumbnail } from './MiniBoardThumbnail';
import { SpiritOrb } from './SpiritOrb';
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
  onStartQuickGame: (opts: {
    opponentMode?: OpponentMode;
    kyu: number;
    playerColor: PlayerColor;
    handicap: number;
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

const LOBBY_HANDICAPS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 0, label: '分先' },
  { value: 2, label: '让2' },
  { value: 4, label: '让4' },
  { value: 6, label: '让6' },
  { value: 9, label: '让9' },
];

export function HomeView(props: HomeViewProps) {
  const [draftKyu, setDraftKyu] = useState<number>(props.profile.currentKyu);
  const [draftColor, setDraftColor] = useState<ColorChoice>('black');
  const [draftHandicap, setDraftHandicap] = useState<number>(0);

  useEffect(() => {
    setDraftKyu(props.profile.currentKyu);
  }, [props.profile.currentKyu]);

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

  const activeDrillTags = useMemo(() => {
    if (nextDrill && nextDrill.tacticalTags.length > 0) {
      return nextDrill.tacticalTags.slice(0, 3).map(formatTacticalTagZh);
    }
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
  }, [nextDrill, props.mistakes, props.profile.mistakeTagCounts]);

  const rankText = formatStandardRank(props.profile.currentKyu);
  const stageText = describeChineseRankStage(props.profile.currentKyu);
  const nextTargetKyu = clampKyu(Math.max(STRONGEST_KYU, props.profile.currentKyu - 1));
  const nextRankText =
    props.profile.currentKyu <= STRONGEST_KYU ? '满段' : formatStandardRank(nextTargetKyu);
  const totalPlayed = props.profile.wins + props.profile.losses;
  const rankProgressPct =
    props.profile.currentKyu <= STRONGEST_KYU
      ? 100
      : props.profile.streak > 0
        ? Math.min(92, 48 + props.profile.streak * 22)
        : totalPlayed > 0
          ? Math.max(24, Math.min(78, Math.round((props.profile.wins / totalPlayed) * 85)))
          : 30;

  const handleStartRanked = () => {
    const resolvedColor: PlayerColor =
      draftColor === 'random' ? (Math.random() < 0.5 ? 'black' : 'white') : draftColor;
    props.onStartQuickGame({
      opponentMode: 'ai',
      kyu: draftKyu,
      playerColor: resolvedColor,
      handicap: draftHandicap,
    });
  };

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-5 px-4 pt-[calc(1rem+var(--app-safe-top))] pb-[calc(1.5rem+var(--app-safe-bottom))] sm:px-7">
      {/* 一、山门顶栏：毛笔书法牌匾「弈境」+ 朱砂印章 + 场馆入口 */}
      <header className="go-lacquer-frame relative flex flex-wrap items-center justify-between gap-3 rounded-2xl px-5 py-3.5">
        <CornerFiligree />

        <div className="flex items-center gap-3.5">
          <SpiritOrb mood="calm" size="lg" />
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="go-font-brush text-3xl leading-none tracking-wider text-[var(--go-text-1)] sm:text-[34px]">
                弈境
              </h1>
              <span className="go-seal px-1.5 py-1 text-[10px] font-bold">手谈</span>
              <span className="go-seal-gold rounded px-2 py-0.5 text-[11px] font-bold">
                {rankText} · {stageText}
              </span>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-2.5 text-[11px] text-[var(--go-text-3)]">
              <div className="flex items-center gap-2">
                <div className="h-1.5 w-24 overflow-hidden rounded-full border border-[var(--go-accent-border)]/40 bg-black/35 sm:w-28">
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{
                      width: `${rankProgressPct}%`,
                      background: 'linear-gradient(90deg, #ff7a18 0%, #ffd07a 100%)',
                    }}
                  />
                </div>
                <span className="go-font-display tabular-nums">冲刺 {nextRankText}</span>
              </div>
              <span className="hidden sm:inline">·</span>
              <span className="go-font-display hidden tabular-nums sm:inline">
                {props.profile.wins}胜 {props.profile.losses}负
              </span>
            </div>
          </div>
        </div>

        {/* 游戏场馆入口 + 外观/声效/设置 */}
        <nav aria-label="场馆导航" className="flex flex-wrap items-center gap-1.5">
          <Button variant="ghost" size="sm" onClick={props.onOpenGamesLibrary} className="go-font-display gap-1.5">
            <ScrollText className="h-3.5 w-3.5 text-[var(--go-accent)]" />
            <span>战谱馆</span>
          </Button>
          <Button variant="ghost" size="sm" onClick={props.onOpenDrillsBook} className="go-font-display gap-1.5">
            <Target className="h-3.5 w-3.5 text-rose-400" />
            <span>错题集</span>
            {unsolvedMistakes.length > 0 && (
              <span className="go-seal px-1.5 py-0.5 text-[10px] font-bold tabular-nums">
                {unsolvedMistakes.length}
              </span>
            )}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={props.onOpenStats}
            aria-label="修行战绩"
            className="go-font-display gap-1.5"
          >
            <TrendingUp className="h-3.5 w-3.5 text-emerald-400" />
            <span className="hidden sm:inline">战绩</span>
          </Button>
          <span className="hidden h-5 w-px bg-[var(--go-line)] sm:block" aria-hidden="true" />
          <IconButton
            tone="outlined"
            size="md"
            onClick={props.onOpenPhotoImport}
            title="拍照识谱"
            aria-label="拍照识谱"
          >
            <ScanLine className="h-4 w-4" />
          </IconButton>
          <IconButton
            tone="outlined"
            size="md"
            onClick={props.onImportSgfClick}
            title="导入 SGF 棋谱"
            aria-label="导入 SGF 棋谱"
          >
            <FileUp className="h-4 w-4" />
          </IconButton>
          {props.canInstallPwa && props.onInstallPwa && (
            <Button
              variant="warm"
              size="xs"
              disabled={props.installingPwa}
              onClick={props.onInstallPwa}
              className="gap-1"
            >
              <Download className="h-3.5 w-3.5" />
              <span className="hidden md:inline">安装应用</span>
            </Button>
          )}
          <IconButton
            tone="outlined"
            size="md"
            onClick={props.onToggleTheme}
            title={props.themeMode === 'night' ? '切换昼弈茶室' : '切换夜弈暖灯'}
            aria-label="切换昼夜主题"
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
            title={props.soundEnabled ? '关闭落子音效' : '开启落子音效'}
            aria-label="切换落子音效"
          >
            {props.soundEnabled ? (
              <Volume2 className="h-4 w-4 text-[var(--go-accent)]" />
            ) : (
              <VolumeX className="h-4 w-4" />
            )}
          </IconButton>
          <IconButton
            tone="outlined"
            size="md"
            onClick={props.onOpenSettings}
            title="系统设置"
            aria-label="系统设置"
          >
            <Settings className="h-4 w-4" />
          </IconButton>
        </nav>
      </header>

      {/* 二、中央主战舞台：左（排位道场）+ 右（继续战局） */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)]">
        {/* 模式 1：排位道场（人机闯段） */}
        <article className="go-lacquer-frame go-lattice-subtle relative flex flex-col justify-between gap-4 overflow-hidden rounded-3xl p-6">
          <CornerFiligree />

          <div>
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="go-seal px-2 py-1.5 text-xs font-bold">排位</span>
                <div>
                  <h2 className="go-font-display text-xl font-bold tracking-wider text-[var(--go-text-1)]">
                    道场试炼
                  </h2>
                  <p className="text-[11px] text-[var(--go-text-3)]">
                    KataGo 拟真级段位 · 棋盘闪烁支招与失误警策
                  </p>
                </div>
              </div>
              <span className="go-seal-gold shrink-0 whitespace-nowrap rounded px-2 py-1 text-[10px] font-bold">
                十九路 · 中国规则
              </span>
            </div>

            {/* 级段位毛笔行楷步进坛 */}
            <div className="mt-5 flex items-center justify-between gap-3 rounded-2xl border border-[var(--go-accent-border)] bg-[var(--go-surface-2)]/70 px-4 py-3 shadow-[inset_0_2px_8px_rgba(0,0,0,0.35)]">
              <IconButton
                tone="outlined"
                size="md"
                disabled={draftKyu >= WEAKEST_KYU}
                onClick={() => {
                  playUiTick('switch');
                  setDraftKyu((k) => clampKyu(k + 1));
                }}
                aria-label="降低对手强度"
              >
                <Minus className="h-4 w-4" />
              </IconButton>

              <div className="flex flex-col items-center text-center">
                <span className="go-font-brush text-4xl leading-none tracking-wide text-[var(--go-accent-text)]">
                  {formatStandardRank(draftKyu)}
                </span>
                <span className="go-font-display mt-1 text-[11px] text-[var(--go-text-3)]">
                  {describeChineseRankStage(draftKyu)}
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
                aria-label="提高对手强度"
              >
                <Plus className="h-4 w-4" />
              </IconButton>
            </div>

            {/* 黑白执子棋牌 + 让子令牌阵 */}
            <div className="mt-3.5 space-y-2.5">
              <div
                role="radiogroup"
                aria-label="选择执子颜色"
                className="grid grid-cols-3 gap-2"
              >
                {(
                  [
                    { value: 'black', label: '执黑先行', stone: 'black' as const },
                    { value: 'white', label: '执白后行', stone: 'white' as const },
                    { value: 'random', label: '猜先', stone: null },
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
                        'relative flex min-h-9 items-center justify-center gap-1.5 rounded-xl border text-xs transition-all duration-150',
                        selected
                          ? 'go-font-display border-[var(--go-accent-border)] bg-[linear-gradient(180deg,rgba(255,190,94,0.28),rgba(180,92,16,0.2))] font-bold text-[var(--go-accent-text)] shadow-[0_2px_0_rgba(120,56,10,0.68)]'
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

              <GameTokenPicker
                ariaLabel="选择分先或让子"
                columnsClass="grid-cols-5"
                value={draftHandicap}
                onChange={setDraftHandicap}
                options={LOBBY_HANDICAPS}
              />
            </div>
          </div>

          <Button
            variant="primary"
            size="md"
            onClick={handleStartRanked}
            className="h-12 w-full justify-center gap-2 rounded-xl text-base tracking-widest"
          >
            <Swords className="h-4.5 w-4.5" />
            <span>奉子开局</span>
          </Button>
        </article>

        {/* 模式 2：继续战局（立体迷你棋盘预览） */}
        <article className="go-lacquer-frame go-lattice-subtle relative flex flex-col justify-between gap-4 overflow-hidden rounded-3xl p-6">
          <CornerFiligree />

          {featuredGame ? (
            <div className="flex flex-1 flex-col items-start gap-5 sm:flex-row sm:items-center">
              <div className="go-board-slab shrink-0 p-1 pb-2.5">
                <MiniBoardThumbnail gameId={featuredGame.gameId} size={150} />
              </div>

              <div className="min-w-0 flex-1">
                <span
                  className={[
                    'px-2 py-0.5 text-[10.5px] font-bold',
                    featuredGame.resultZh ? 'go-seal-jade' : 'go-seal-gold rounded',
                  ].join(' ')}
                >
                  {featuredGame.resultZh
                    ? '终局战谱'
                    : featuredGame.studyMode
                      ? '打谱研究'
                      : '对局未歇'}
                </span>

                <h2 className="go-font-display mt-3 truncate text-xl font-bold tracking-wide text-[var(--go-text-1)]">
                  {featuredGame.title}
                </h2>
                <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-[var(--go-text-2)]">
                  <span className="go-font-display tabular-nums">第 {featuredGame.moveCount} 手</span>
                  <span className="text-[var(--go-line-strong)]">|</span>
                  <span>
                    {featuredGame.opponentMode === 'human'
                      ? '双人博弈'
                      : `执${featuredGame.playerColor === 'black' ? '黑' : '白'}`}
                  </span>
                  <span className="text-[var(--go-line-strong)]">|</span>
                  <span>{formatGameRuleSummary(featuredGame.handicap, featuredGame.komi)}</span>
                </div>
                {featuredGame.resultZh && (
                  <p className="go-font-display mt-1.5 text-sm font-bold text-[var(--go-badge-emerald-text)]">
                    {featuredGame.resultZh}
                  </p>
                )}

                <div className="mt-5 flex flex-wrap items-center gap-2.5">
                  {!featuredGame.studyMode && !featuredGame.resultZh ? (
                    <>
                      <Button
                        variant="emerald"
                        size="md"
                        onClick={() => props.onOpenPlay(featuredGame.gameId)}
                        className="gap-1.5"
                      >
                        <Play className="h-3.5 w-3.5 fill-current" />
                        <span>重返棋桌</span>
                      </Button>
                      <Button
                        variant="secondary"
                        size="md"
                        onClick={() => props.onOpenReview(featuredGame.gameId)}
                        className="gap-1.5"
                      >
                        <BookOpen className="h-3.5 w-3.5" />
                        <span>复盘透视</span>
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
                        <span>复盘透视</span>
                      </Button>
                      <Button
                        variant="secondary"
                        size="md"
                        onClick={() => props.onOpenPlay(featuredGame.gameId)}
                        className="gap-1.5"
                      >
                        <Play className="h-3.5 w-3.5" />
                        <span>打开棋盘</span>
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
                  榧木棋案已备好
                </h2>
                <p className="mt-1.5 text-xs leading-relaxed text-[var(--go-text-2)]">
                  轻点左侧「奉子开局」入座对弈，推荐选点与 1–5 静态变化将直接在棋盘上闪烁浮现。
                </p>
              </div>
            </div>
          )}
        </article>
      </section>

      {/* 三、双副模式战牌：双人博弈 & 摆题沙盒 / 残局错题闯关 */}
      <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {/* 模式 3：双人博弈 & 摆题沙盒 */}
        <article className="go-lacquer-frame relative flex flex-col justify-between gap-4 overflow-hidden rounded-3xl p-5">
          <CornerFiligree />

          <div className="flex items-start gap-3">
            <span className="go-seal-gold shrink-0 px-2 py-1.5 text-xs font-bold">雅集</span>
            <div>
              <h3 className="go-font-display text-lg font-bold tracking-wide text-[var(--go-text-1)]">
                双人博弈与摆题沙盒
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-[var(--go-text-2)]">
                同屏面对面轮流落子，或开启自由摆子沙盒摆设死活题与定式推演，随时呼唤弈灵闪烁支招。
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
                })
              }
              className="gap-1.5"
            >
              <Users className="h-3.5 w-3.5 text-[var(--go-accent)]" />
              <span>双人对弈</span>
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
                  enterSetup: true,
                })
              }
              className="gap-1.5"
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              <span>自由摆子沙盒</span>
            </Button>
          </div>
        </article>

        {/* 模式 4：残局错题闯关 */}
        <article className="go-lacquer-frame relative flex flex-col justify-between gap-4 overflow-hidden rounded-3xl p-5">
          <CornerFiligree />

          <div className="flex items-start gap-3">
            <span className="go-seal shrink-0 px-2 py-1.5 text-xs font-bold">破局</span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="go-font-display text-lg font-bold tracking-wide text-[var(--go-text-1)]">
                  残局错题闯关
                </h3>
                <span className="go-seal-gold rounded px-1.5 py-0.5 text-[10px] font-bold tabular-nums">
                  待破 {unsolvedMistakes.length} · 已悟 {masteredCount}
                </span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-[var(--go-text-2)]">
                {nextDrill
                  ? `源自「${nextDrill.gameTitle}」第 ${nextDrill.moveNum} 手（失 ${nextDrill.ptLoss} 目），找出正解并查看 1–5 静态变化。`
                  : '对局中的重大失误会自动收录为闯关残局，供你反复推敲棋感。'}
              </p>
              {activeDrillTags.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {activeDrillTags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded border border-[var(--go-line)] bg-[var(--go-surface-2)]/70 px-2 py-0.5 text-[10px] font-semibold text-[var(--go-text-3)]"
                    >
                      #{tag}
                    </span>
                  ))}
                </div>
              )}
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
                <span>挑战下一关</span>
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
                <span>浏览错题集</span>
              </Button>
            )}
            <Button
              variant="ghost"
              size="md"
              onClick={props.onOpenDrillsBook}
              className="go-font-display"
            >
              全部关卡 ({props.mistakes.length})
            </Button>
          </div>
        </article>
      </section>
    </div>
  );
}
