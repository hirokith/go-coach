import React, { useMemo } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Eye,
  Lightbulb,
  Play,
  RotateCcw,
} from 'lucide-react';
import type { PlayerColor } from '../../shared/types';
import { coordToPt, PASS } from '../core/board19';
import { REGION_ZH, regionOf19 } from '../core/explain19';
import { formatTacticalTagZh, type MistakeDrillItem } from '../core/mistakeBook';
import { Button } from './ui/TouchControls';

export type DrillStatus = 'trying' | 'solved' | 'revealed';

export interface DrillReturnTarget {
  view: 'play' | 'review';
  nodeId: string;
  moveNum: number;
}

export interface DrillAttemptRecord {
  coord: string;
  feedbackZh: string;
}

export interface DrillSessionState {
  mistakeGameId: string;
  mistakeMoveNum: number;
  parentNodeId: string;
  gameTitle: string;
  mover: PlayerColor;
  expectedCoord: string;
  topCoords: string[];
  playedCoord?: string;
  bestPv: string[];
  playedPv: string[];
  ptLoss?: number;
  gradeLabelZh?: string;
  tacticalTags: string[];
  noteZh?: string;
  returnTo?: DrillReturnTarget;
  status: DrillStatus;
  hintLevel: 0 | 1 | 2;
  attempts: DrillAttemptRecord[];
  feedback: string | null;
  solvedCoord?: string;
}

export function buildDrillStateFromMistake(
  item: MistakeDrillItem,
  parentNodeId: string,
): DrillSessionState {
  return {
    mistakeGameId: item.gameId,
    mistakeMoveNum: item.moveNum,
    parentNodeId,
    gameTitle: item.gameTitle,
    mover: item.mover,
    expectedCoord: item.bestCoord,
    topCoords: [item.bestCoord, ...item.bestPv.slice(0, 1)],
    playedCoord: item.playedCoord,
    bestPv: item.bestPv,
    playedPv: item.playedPv,
    ptLoss: item.ptLoss,
    gradeLabelZh: item.gradeLabelZh,
    tacticalTags: item.tacticalTags,
    noteZh: item.noteZh,
    status: 'trying',
    hintLevel: 0,
    attempts: [],
    feedback: null,
  };
}

export interface DrillPanelProps {
  embedded?: boolean;
  drill: DrillSessionState;
  solvedCount: number;
  unsolvedTotal: number;
  masteredTotal: number;
  hasNextDrill: boolean;
  onHint: () => void;
  onReveal: () => void;
  onRetry: () => void;
  onPlaySolution: () => void;
  onNextDrill: () => void;
  onBackToDrillsBook: () => void;
  onReturnFromDrill?: () => void;
}

/**
 * 错题闯关专属纯净任务卡：
 * - 彻底隔离原局复盘聊天记录与胜率曲线，杜绝答案剧透；
 * - 支持两级渐进提示（区域+棋理标签 → 棋盘高亮）、实战误着排除线索、答后解析与连续刷题。
 */
export const DrillPanel: React.FC<DrillPanelProps> = ({
  embedded = false,
  drill,
  solvedCount,
  unsolvedTotal,
  masteredTotal,
  hasNextDrill,
  onHint,
  onReveal,
  onRetry,
  onPlaySolution,
  onNextDrill,
  onBackToDrillsBook,
  onReturnFromDrill,
}) => {
  const regionLabel = useMemo(() => {
    const p = coordToPt(drill.expectedCoord);
    if (p === null || p === PASS) return null;
    return REGION_ZH[regionOf19(p)];
  }, [drill.expectedCoord]);

  const tagLabels = useMemo(
    () => drill.tacticalTags.slice(0, 3).map(formatTacticalTagZh),
    [drill.tacticalTags],
  );

  const isDone = drill.status === 'solved' || drill.status === 'revealed';
  const moverZh = drill.mover === 'black' ? '黑棋' : '白棋';
  const canShowSolution = Boolean(drill.expectedCoord || drill.bestPv.length > 0);

  const RootTag = embedded ? 'div' : 'aside';

  return (
    <RootTag
      className={
        embedded
          ? 'flex min-h-0 flex-1 flex-col'
          : 'go-glass-panel flex h-[540px] max-h-[78dvh] min-h-0 flex-col overflow-hidden rounded-2xl lg:h-full lg:max-h-none'
      }
    >
      {/* 顶栏 */}
      <div
        className={[
          'flex shrink-0 items-center justify-between gap-2 border-b border-[var(--go-line)]',
          embedded ? 'bg-[var(--go-surface-header)]/70 px-3.5 py-2' : 'px-4 py-3',
        ].join(' ')}
      >
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="shrink-0 text-sm font-bold text-[var(--go-text-1)]">本题试炼</h2>
          {typeof drill.ptLoss === 'number' && drill.ptLoss > 0 && (
            <span className="shrink-0 rounded-md bg-[var(--go-badge-soft-bg)] px-2 py-0.5 text-[11px] font-semibold text-[var(--go-badge-soft-text)] tabular-nums">
              {drill.gradeLabelZh ? `${drill.gradeLabelZh} · ` : ''}-{drill.ptLoss.toFixed(1)}目
            </span>
          )}
        </div>

        <span
          className={[
            'inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold tabular-nums',
            solvedCount > 0 || drill.status === 'solved'
              ? 'bg-[var(--go-badge-emerald-bg)] text-[var(--go-badge-emerald-text)]'
              : 'bg-[var(--go-surface-2)] text-[var(--go-text-3)]',
          ].join(' ')}
        >
          {solvedCount > 0 || drill.status === 'solved' ? (
            <>
              <CheckCircle2 className="h-3 w-3" />
              <span>已掌握{solvedCount > 0 ? ` ×${solvedCount}` : ''}</span>
            </>
          ) : (
            <span>待攻克</span>
          )}
        </span>
      </div>

      {/* 主体滚动区 */}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-4">
        <section className="go-subcard rounded-xl p-3.5">
          <div className="flex items-center gap-2 text-xs font-bold text-[var(--go-text-1)]">
            <span
              className={[
                'h-2.5 w-2.5 shrink-0 rounded-full',
                drill.mover === 'black'
                  ? 'bg-stone-950 ring-1 ring-white/40'
                  : 'bg-white ring-1 ring-stone-400',
              ].join(' ')}
            />
            <span>
              轮到{moverZh} · 第 {drill.mistakeMoveNum} 手
            </span>
          </div>

          {drill.status === 'trying' && (
            <div className="mt-2 space-y-1.5 text-xs leading-relaxed text-[var(--go-text-2)]">
              <p>请在左侧棋盘点选你认为更好的落子位置。</p>
              {drill.playedCoord && (
                <p className="text-[11px] text-[var(--go-text-3)]">
                  排除线索：实战曾走{' '}
                  <span className="rounded bg-[var(--go-badge-soft-bg)] px-1.5 py-0.5 font-mono font-semibold text-[var(--go-badge-soft-text)]">
                    {drill.playedCoord}
                  </span>
                  （已在棋盘用淡环标出）
                </p>
              )}
            </div>
          )}

          {drill.status === 'solved' && (
            <div className="mt-2 space-y-1 text-xs leading-relaxed text-[var(--go-text-2)]">
              <p className="flex items-center gap-1.5 font-semibold text-[var(--go-badge-emerald-text)]">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>答对了！</span>
              </p>
              <p className="text-[11px] text-[var(--go-text-3)]">
                {drill.attempts.length === 0
                  ? '一次击中要点，已记录掌握次数。'
                  : `共尝试 ${drill.attempts.length + 1} 次攻克本题，已记录掌握次数。`}
              </p>
            </div>
          )}

          {drill.status === 'revealed' && (
            <div className="mt-2 space-y-1 text-xs leading-relaxed text-[var(--go-text-2)]">
              <p className="font-semibold text-[var(--go-text-1)]">已查看参考正解</p>
              <p className="text-[11px] text-[var(--go-text-3)]">
                已在棋盘上标出推荐位置，建议播放推演后再重练一遍巩固记忆。
              </p>
            </div>
          )}
        </section>

        {drill.status === 'trying' && drill.hintLevel >= 1 && (
          <section className="space-y-2 rounded-xl border border-[var(--go-accent-border)] bg-[var(--go-accent-soft)] p-3.5 text-xs">
            <div className="flex items-center gap-1.5 font-semibold text-[var(--go-accent-text)]">
              <Lightbulb className="h-3.5 w-3.5" />
              <span>提示 {drill.hintLevel}/2</span>
            </div>

            {regionLabel && (
              <p className="text-[var(--go-text-2)]">
                重点关注 <strong className="font-semibold text-[var(--go-text-1)]">{regionLabel}</strong> 一带。
              </p>
            )}

            {tagLabels.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {tagLabels.map((tag) => (
                  <span
                    key={tag}
                    className="rounded-md bg-[var(--go-surface-1)] px-2 py-0.5 text-[11px] font-medium text-[var(--go-text-2)]"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            )}

            {drill.hintLevel >= 2 && (
              <p className="text-[11px] font-medium text-[var(--go-accent-text)]">
                已在左侧棋盘高亮推荐选点，点击高亮处即可落子。
              </p>
            )}
          </section>
        )}

        {isDone && (
          <section className="go-subcard space-y-3 rounded-xl p-3.5 text-xs">
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-lg bg-[var(--go-surface-1)] px-3 py-2">
                <div className="text-[10px] text-[var(--go-text-3)]">推荐正解</div>
                <div className="mt-0.5 font-mono text-sm font-bold text-[var(--go-badge-emerald-text)]">
                  {drill.expectedCoord}
                </div>
              </div>
              <div className="rounded-lg bg-[var(--go-surface-1)] px-3 py-2">
                <div className="text-[10px] text-[var(--go-text-3)]">实战误着</div>
                <div className="mt-0.5 font-mono text-sm font-bold text-[var(--go-badge-soft-text)]">
                  {drill.playedCoord ?? '—'}
                </div>
              </div>
            </div>

            {drill.noteZh && (
              <p className="leading-relaxed text-[var(--go-text-2)]">{drill.noteZh}</p>
            )}

            {tagLabels.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {tagLabels.map((tag) => (
                  <span
                    key={tag}
                    className="rounded-md bg-[var(--go-surface-1)] px-2 py-0.5 text-[11px] font-medium text-[var(--go-text-2)]"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            )}

            {canShowSolution && (
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <Button variant="warm" size="sm" onClick={onPlaySolution}>
                  <Play className="h-3 w-3 fill-current" />
                  <span>播放正解推演</span>
                </Button>
              </div>
            )}
          </section>
        )}

        {drill.attempts.length > 0 && (
          <section className="space-y-1.5">
            <div className="text-[11px] font-medium text-[var(--go-text-3)]">
              尝试记录（{drill.attempts.length}）
            </div>
            <div className="space-y-1.5">
              {drill.attempts.map((a, idx) => (
                <div
                  key={`${a.coord}-${idx}`}
                  className="go-subcard flex items-start gap-2 rounded-lg px-3 py-2 text-xs text-[var(--go-text-2)]"
                >
                  <span className="shrink-0 font-mono font-semibold text-[var(--go-accent-text)]">
                    {a.coord}
                  </span>
                  <span className="leading-snug">{a.feedbackZh}</span>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>

      {/* 纯净底栏 */}
      <div
        className={[
          'shrink-0 border-t border-[var(--go-line)] bg-[var(--go-surface-header)]/70 px-4 py-3',
          embedded ? 'rounded-b-2xl' : '',
        ].join(' ')}
      >
        <div className="mb-2.5 flex items-center justify-between text-[11px] text-[var(--go-text-3)] tabular-nums">
          <span className="truncate">{drill.gameTitle}</span>
          <span className="shrink-0">
            待攻克 {unsolvedTotal} · 已掌握 {masteredTotal}
          </span>
        </div>

        {drill.status === 'trying' ? (
          <div className="flex items-center gap-2">
            <Button
              variant="warm"
              size="md"
              disabled={drill.hintLevel >= 2}
              onClick={onHint}
              className="flex-1"
            >
              <Lightbulb className="h-3.5 w-3.5" />
              <span>{drill.hintLevel === 0 ? '给点提示' : drill.hintLevel === 1 ? '高亮位置' : '已提示'}</span>
            </Button>

            <Button variant="secondary" size="md" onClick={onReveal} className="flex-1">
              <Eye className="h-3.5 w-3.5" />
              <span>看答案</span>
            </Button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="md" onClick={onRetry}>
              <RotateCcw className="h-3.5 w-3.5" />
              <span>重练此题</span>
            </Button>

            {drill.returnTo && onReturnFromDrill ? (
              <Button variant="primary" size="md" onClick={onReturnFromDrill} className="flex-1">
                <span>{drill.returnTo.view === 'play' ? '返回继续对弈' : '返回复盘'}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            ) : hasNextDrill ? (
              <Button variant="primary" size="md" onClick={onNextDrill} className="flex-1">
                <span>下一题</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            ) : (
              <Button variant="primary" size="md" onClick={onBackToDrillsBook} className="flex-1">
                <span>返回错题本</span>
              </Button>
            )}
          </div>
        )}
      </div>
    </RootTag>
  );
};
