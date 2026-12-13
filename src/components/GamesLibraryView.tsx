import { useMemo, useState } from 'react';
import {
  BookOpen,
  Camera,
  Download,
  FileUp,
  Link2,
  Play,
  Plus,
  Swords,
  Trash2,
} from 'lucide-react';
import { formatStandardRank } from '../../shared/types';
import { buildGamePath, buildReviewPath, type RecentGameEntry } from '../core/gameRouter';
import type { MistakeDrillItem } from '../core/mistakeBook';

export interface GamesLibraryViewProps {
  currentGameId: string;
  games: RecentGameEntry[];
  mistakes: MistakeDrillItem[];
  onOpenPlay: (gameId: string) => void;
  onOpenReview: (gameId: string) => void;
  onStartNewGame: () => void;
  onImportSgfClick: () => void;
  onOpenPhotoImport: () => void;
  onExportGameSgf: (gameId: string) => void;
  onCopyGameLink: (path: string, label: string) => void;
  onDeleteGame: (gameId: string) => void;
}

type GameFilter = 'all' | 'play' | 'review';

function formatTimeAgo(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return '刚刚';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`;
  const d = new Date(ts);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

export function GamesLibraryView(props: GamesLibraryViewProps) {
  const [filter, setFilter] = useState<GameFilter>('all');

  const mistakeCountByGame = useMemo(() => {
    const map = new Map<string, number>();
    for (const m of props.mistakes) {
      map.set(m.gameId, (map.get(m.gameId) ?? 0) + 1);
    }
    return map;
  }, [props.mistakes]);

  const filteredGames = useMemo(() => {
    if (filter === 'play') return props.games.filter((g) => !g.studyMode);
    if (filter === 'review') return props.games.filter((g) => g.studyMode);
    return props.games;
  }, [filter, props.games]);

  const playCount = useMemo(() => props.games.filter((g) => !g.studyMode).length, [props.games]);
  const reviewCount = useMemo(() => props.games.filter((g) => g.studyMode).length, [props.games]);

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-5 px-4 pb-10 sm:px-6">
      {/* 顶部标题与快捷新建区 */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-stone-200/80 bg-white px-5 py-4 shadow-2xs">
        <div>
          <h2 className="text-base font-semibold text-stone-900">棋谱库</h2>
          <p className="mt-0.5 text-xs text-stone-500">
            每盘人机对弈（<span className="font-mono">/g/:id</span>）与复盘棋谱（<span className="font-mono">/review/:id</span>）均拥有独立固定链接，支持随时续弈或分享复盘。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={props.onStartNewGame}
            className="inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-stone-800"
          >
            <Plus className="h-3.5 w-3.5" /> 新建人机对局
          </button>
          <button
            type="button"
            onClick={props.onOpenPhotoImport}
            className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs font-semibold text-stone-700 transition hover:bg-stone-50"
          >
            <Camera className="h-3.5 w-3.5" /> 拍谱导入
          </button>
          <button
            type="button"
            onClick={props.onImportSgfClick}
            className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs font-semibold text-stone-700 transition hover:bg-stone-50"
          >
            <FileUp className="h-3.5 w-3.5" /> 导入 SGF
          </button>
        </div>
      </div>

      {/* 分类过滤胶囊 */}
      <div className="flex items-center gap-2">
        {[
          { key: 'all' as const, label: `全部棋局 (${props.games.length})` },
          { key: 'play' as const, label: `人机陪练 (${playCount})` },
          { key: 'review' as const, label: `打谱复盘 (${reviewCount})` },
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

      {/* 棋谱卡片网格 */}
      {filteredGames.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-stone-300 bg-white/70 px-6 py-16 text-center">
          <BookOpen className="h-8 w-8 text-stone-300" />
          <p className="mt-3 text-sm font-medium text-stone-700">当前分类下暂无棋谱记录</p>
          <p className="mt-1 text-xs text-stone-400">
            开始一盘新对弈，或导入本地 SGF / 拍照识谱后会自动保存在这里
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
          {filteredGames.map((g) => {
            const isCurrent = g.gameId === props.currentGameId;
            const mistakeCnt = mistakeCountByGame.get(g.gameId) ?? 0;
            const canonicalPath = g.studyMode ? buildReviewPath(g.gameId) : buildGamePath(g.gameId);

            return (
              <div
                key={g.gameId}
                className={[
                  'flex flex-col justify-between gap-3.5 rounded-2xl border bg-white p-4 shadow-2xs transition',
                  isCurrent ? 'border-amber-300 ring-1 ring-amber-200/70' : 'border-stone-200/80 hover:border-stone-300',
                ].join(' ')}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={[
                          'inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold',
                          g.studyMode
                            ? 'bg-sky-50 text-sky-700 ring-1 ring-sky-200/70'
                            : 'bg-amber-50 text-amber-800 ring-1 ring-amber-200/70',
                        ].join(' ')}
                      >
                        {g.studyMode ? <BookOpen className="h-3 w-3" /> : <Swords className="h-3 w-3" />}
                        {g.studyMode ? '打谱复盘' : '人机陪练'}
                      </span>
                      <span className="truncate text-sm font-semibold text-stone-900">{g.title}</span>
                      {isCurrent && (
                        <span className="rounded-full bg-stone-900 px-2 py-0.5 text-[10px] font-medium text-white">
                          当前棋局
                        </span>
                      )}
                    </div>

                    <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-stone-500">
                      <span>第 {g.moveCount} 手</span>
                      <span>·</span>
                      <span>{formatStandardRank(g.kyu)}</span>
                      <span>·</span>
                      <span>玩家执{g.playerColor === 'black' ? '黑' : '白'}</span>
                      {g.resultZh && (
                        <>
                          <span>·</span>
                          <span className="font-medium text-emerald-700">{g.resultZh}</span>
                        </>
                      )}
                      {mistakeCnt > 0 && (
                        <>
                          <span>·</span>
                          <span className="font-medium text-rose-600">{mistakeCnt} 处待复盘失误</span>
                        </>
                      )}
                    </div>

                    <div className="mt-1 font-mono text-[11px] text-stone-400">
                      {canonicalPath} · 更新于 {formatTimeAgo(g.updatedAt)}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stone-100 pt-3">
                  <div className="flex items-center gap-2">
                    {g.studyMode ? (
                      <>
                        <button
                          type="button"
                          onClick={() => props.onOpenReview(g.gameId)}
                          className="inline-flex items-center gap-1 rounded-lg bg-stone-900 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-stone-800"
                        >
                          <BookOpen className="h-3.5 w-3.5" /> 进入复盘
                        </button>
                        <button
                          type="button"
                          onClick={() => props.onOpenPlay(g.gameId)}
                          className="inline-flex items-center gap-1 rounded-lg bg-stone-100 px-2.5 py-1.5 text-xs font-semibold text-stone-700 transition hover:bg-stone-200"
                        >
                          <Play className="h-3.5 w-3.5" /> 转人机续弈
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => props.onOpenPlay(g.gameId)}
                          className="inline-flex items-center gap-1 rounded-lg bg-stone-900 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-stone-800"
                        >
                          <Play className="h-3.5 w-3.5" /> 继续对弈
                        </button>
                        <button
                          type="button"
                          onClick={() => props.onOpenReview(g.gameId)}
                          className="inline-flex items-center gap-1 rounded-lg bg-sky-50 px-2.5 py-1.5 text-xs font-semibold text-sky-800 transition hover:bg-sky-100"
                        >
                          <BookOpen className="h-3.5 w-3.5" /> 复盘研究
                        </button>
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => props.onCopyGameLink(canonicalPath, g.title)}
                      className="grid h-7 w-7 place-items-center rounded-lg text-stone-500 transition hover:bg-stone-100 hover:text-stone-800"
                      title="复制独立链接"
                    >
                      <Link2 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => props.onExportGameSgf(g.gameId)}
                      className="grid h-7 w-7 place-items-center rounded-lg text-stone-500 transition hover:bg-stone-100 hover:text-stone-800"
                      title="导出 SGF 棋谱"
                    >
                      <Download className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => props.onDeleteGame(g.gameId)}
                      className="grid h-7 w-7 place-items-center rounded-lg text-stone-400 transition hover:bg-rose-50 hover:text-rose-600"
                      title="删除此局记录"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </main>
  );
}
