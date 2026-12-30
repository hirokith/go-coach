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
import { formatCompactResultZh } from '../core/workbenchHelpers';
import { MiniBoardThumbnail } from './MiniBoardThumbnail';
import { Button, IconButton } from './ui/TouchControls';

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
    <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-5 px-5 py-6 sm:px-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold tracking-tight text-[var(--go-text-1)]">战谱馆</h1>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" size="md" onClick={props.onStartNewGame}>
            <Plus className="h-3.5 w-3.5" /> 新建对局
          </Button>
          <Button variant="secondary" size="md" onClick={props.onOpenPhotoImport}>
            <Camera className="h-3.5 w-3.5" /> 拍照识谱
          </Button>
          <Button variant="secondary" size="md" onClick={props.onImportSgfClick}>
            <FileUp className="h-3.5 w-3.5" /> 导入棋谱
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {[
          { key: 'all' as const, label: `全部棋谱 (${props.games.length})` },
          { key: 'play' as const, label: `对局记录 (${playCount})` },
          { key: 'review' as const, label: `打谱研究 (${reviewCount})` },
        ].map((tab) => {
          const active = filter === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setFilter(tab.key)}
              className={[
                'inline-flex min-h-9 items-center rounded-full px-3.5 text-xs font-semibold transition',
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

      {filteredGames.length === 0 ? (
        <div className="go-card flex flex-col items-center justify-center rounded-2xl border-dashed px-6 py-16 text-center">
          <BookOpen className="h-8 w-8 text-[var(--go-text-3)]" />
          <p className="mt-3 text-sm font-medium text-[var(--go-text-1)]">当前分类下暂无棋谱记录</p>
          <p className="mt-1 text-xs text-[var(--go-text-3)]">
            开始一盘新对弈，或导入野狐 / 弈客链接、SGF、拍照识谱后会自动保存在这里
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {filteredGames.map((g) => {
            const isCurrent = g.gameId === props.currentGameId;
            const mistakeCnt = mistakeCountByGame.get(g.gameId) ?? 0;
            const canonicalPath = g.studyMode ? buildReviewPath(g.gameId) : buildGamePath(g.gameId);
            const isOngoing = !g.studyMode && !g.resultZh;

            return (
              <div
                key={g.gameId}
                className={[
                  'flex flex-col justify-between gap-3.5 rounded-2xl p-4 transition',
                  isCurrent ? 'go-card-lit' : 'go-card hover:border-[var(--go-accent-border)]',
                ].join(' ')}
              >
                <div className="flex items-start gap-3.5">
                  <MiniBoardThumbnail gameId={g.gameId} size={74} />

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={[
                          'inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold',
                          g.studyMode
                            ? 'bg-[var(--go-badge-sky-bg)] text-[var(--go-badge-sky-text)]'
                            : isOngoing
                              ? 'bg-[var(--go-badge-soft-bg)] text-[var(--go-badge-soft-text)]'
                              : 'bg-[var(--go-badge-emerald-bg)] text-[var(--go-badge-emerald-text)]',
                        ].join(' ')}
                      >
                        {g.studyMode ? (
                          <BookOpen className="h-3.5 w-3.5" />
                        ) : (
                          <Swords className="h-3.5 w-3.5" />
                        )}
                        {g.studyMode ? '打谱复盘' : isOngoing ? '进行中' : '已完赛'}
                      </span>
                      <span className="truncate text-base font-bold text-[var(--go-text-1)]">{g.title}</span>
                    </div>

                    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-[var(--go-text-2)]">
                      <span>第 {g.moveCount} 手</span>
                      {g.opponentMode === 'human' ? (
                        <>
                          <span className="text-[var(--go-line-strong)]">·</span>
                          <span>双人对弈</span>
                        </>
                      ) : (
                        <>
                          <span className="text-[var(--go-line-strong)]">·</span>
                          <span>{formatStandardRank(g.kyu)}</span>
                          <span className="text-[var(--go-line-strong)]">·</span>
                          <span>执{g.playerColor === 'black' ? '黑' : '白'}</span>
                        </>
                      )}
                      {mistakeCnt > 0 && (
                        <>
                          <span className="text-[var(--go-line-strong)]">·</span>
                          <span className="font-medium text-[var(--go-badge-rose-text)]">{mistakeCnt} 处失误</span>
                        </>
                      )}
                    </div>

                    <div className="mt-1 truncate text-xs text-[var(--go-text-3)]">
                      {g.resultZh ? (
                        <span className="font-medium text-[var(--go-badge-emerald-text)]">
                          {formatCompactResultZh(g.resultZh)}
                        </span>
                      ) : (
                        <span>更新于 {formatTimeAgo(g.updatedAt)}</span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--go-line)] pt-3">
                  <div className="flex items-center gap-2">
                    {isOngoing ? (
                      <>
                        <Button variant="primary" size="sm" onClick={() => props.onOpenPlay(g.gameId)}>
                          <Play className="h-3.5 w-3.5" /> 继续对弈
                        </Button>
                        <Button variant="secondary" size="sm" onClick={() => props.onOpenReview(g.gameId)}>
                          <BookOpen className="h-3.5 w-3.5" /> 复盘分析
                        </Button>
                      </>
                    ) : (
                      <>
                        <Button variant="primary" size="sm" onClick={() => props.onOpenReview(g.gameId)}>
                          <BookOpen className="h-3.5 w-3.5" /> 复盘分析
                        </Button>
                        <Button variant="secondary" size="sm" onClick={() => props.onOpenPlay(g.gameId)}>
                          <Play className="h-3.5 w-3.5" />{' '}
                          {g.opponentMode === 'human' ? '打开棋盘' : '转人机续弈'}
                        </Button>
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <IconButton
                      size="md"
                      onClick={() => props.onCopyGameLink(canonicalPath, g.title)}
                      title="复制独立链接"
                      aria-label="复制独立链接"
                    >
                      <Link2 className="h-4 w-4" />
                    </IconButton>
                    <IconButton
                      size="md"
                      onClick={() => props.onExportGameSgf(g.gameId)}
                      title="导出 SGF 棋谱"
                      aria-label="导出 SGF 棋谱"
                    >
                      <Download className="h-4 w-4" />
                    </IconButton>
                    <IconButton
                      tone="danger"
                      size="md"
                      onClick={() => props.onDeleteGame(g.gameId)}
                      title="删除此局记录"
                      aria-label="删除此局记录"
                    >
                      <Trash2 className="h-4 w-4" />
                    </IconButton>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
