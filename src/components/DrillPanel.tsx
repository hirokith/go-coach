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

export type DrillStatus = 'trying' | 'solved' | 'revealed';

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
}

/**
 * 错题闯关专属纯净任务卡：
 * - 彻底隔离原局复盘聊天记录与胜率曲线，杜绝答案剧透；
 * - 支持两级渐进提示（区域+棋理标签 → 棋盘高亮）、实战误着排除线索、答后解析与连续刷题。
 */
export const DrillPanel: React.FC<DrillPanelProps> = ({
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

  return (
    <aside className="flex h-[540px] max-h-[78dvh] min-h-0 flex-col overflow-hidden rounded-2xl border border-[#ebe7df] bg-white shadow-[0_1px_3px_rgba(28,25,23,0.03)] lg:h-full lg:max-h-none">
      {/* 顶栏 */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-stone-100 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="shrink-0 text-sm font-bold text-stone-900">本题任务</h2>
          {typeof drill.ptLoss === 'number' && drill.ptLoss > 0 && (
            <span className="shrink-0 rounded-md bg-[#f5eee3] px-2 py-0.5 text-[11px] font-semibold text-[#9a5519] tabular-nums">
              {drill.gradeLabelZh ? `${drill.gradeLabelZh} · ` : ''}-{drill.ptLoss.toFixed(1)}目
            </span>
          )}
        </div>

        <span
          className={[
            'inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold tabular-nums',
            solvedCount > 0 || drill.status === 'solved'
              ? 'bg-[#f5eee3] text-[#9a5519]'
              : 'bg-stone-100 text-stone-500',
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
        {/* 1. 题面任务卡 */}
        <section className="rounded-xl border border-[#ebe5dc] bg-[#faf8f4] p-3.5">
          <div className="flex items-center gap-2 text-xs font-bold text-stone-900">
            <span
              className={[
                'h-2.5 w-2.5 shrink-0 rounded-full',
                drill.mover === 'black'
                  ? 'bg-stone-900'
                  : 'bg-white ring-1 ring-stone-400',
              ].join(' ')}
            />
            <span>
              轮到{moverZh} · 第 {drill.mistakeMoveNum} 手
            </span>
          </div>

          {drill.status === 'trying' && (
            <div className="mt-2 space-y-1.5 text-xs leading-relaxed text-stone-600">
              <p>请在左侧棋盘点选你认为更好的落子位置。</p>
              {drill.playedCoord && (
                <p className="text-[11px] text-stone-500">
                  排除线索：实战曾走{' '}
                  <span className="rounded bg-[#f5eee3] px-1.5 py-0.5 font-mono font-semibold text-[#9a5519]">
                    {drill.playedCoord}
                  </span>
                  （已在棋盘用淡环标出）
                </p>
              )}
            </div>
          )}

          {drill.status === 'solved' && (
            <div className="mt-2 space-y-1 text-xs leading-relaxed text-stone-700">
              <p className="flex items-center gap-1.5 font-semibold text-stone-900">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[#9a5519]" />
                <span>答对了！</span>
              </p>
              <p className="text-[11px] text-stone-500">
                {drill.attempts.length === 0
                  ? '一次击中要点，已记录掌握次数。'
                  : `共尝试 ${drill.attempts.length + 1} 次攻克本题，已记录掌握次数。`}
              </p>
            </div>
          )}

          {drill.status === 'revealed' && (
            <div className="mt-2 space-y-1 text-xs leading-relaxed text-stone-700">
              <p className="font-semibold text-stone-900">已查看参考正解</p>
              <p className="text-[11px] text-stone-500">
                已在棋盘上标出推荐位置，建议播放推演后再重练一遍巩固记忆。
              </p>
            </div>
          )}
        </section>

        {/* 2. 渐进提示区 */}
        {drill.status === 'trying' && drill.hintLevel >= 1 && (
          <section className="space-y-2 rounded-xl border border-[#ece6db] bg-white p-3.5 text-xs">
            <div className="flex items-center gap-1.5 font-semibold text-stone-800">
              <Lightbulb className="h-3.5 w-3.5 text-[#9a5519]" />
              <span>提示 {drill.hintLevel}/2</span>
            </div>

            {regionLabel && (
              <p className="text-stone-600">
                重点关注 <strong className="font-semibold text-stone-900">{regionLabel}</strong> 一带。
              </p>
            )}

            {tagLabels.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {tagLabels.map((tag) => (
                  <span
                    key={tag}
                    className="rounded-md bg-[#f6f3ec] px-2 py-0.5 text-[11px] font-medium text-stone-600"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            )}

            {drill.hintLevel >= 2 && (
              <p className="text-[11px] font-medium text-[#9a5519]">
                已在左侧棋盘高亮推荐选点，点击高亮处即可落子。
              </p>
            )}
          </section>
        )}

        {/* 3. 答后 / 看答案后的正解解析卡 */}
        {isDone && (
          <section className="space-y-3 rounded-xl border border-[#e8e2d7] bg-white p-3.5 text-xs">
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-lg bg-[#faf8f4] px-3 py-2">
                <div className="text-[10px] text-stone-400">推荐正解</div>
                <div className="mt-0.5 font-mono text-sm font-bold text-stone-900">
                  {drill.expectedCoord}
                </div>
              </div>
              <div className="rounded-lg bg-[#faf8f4] px-3 py-2">
                <div className="text-[10px] text-stone-400">实战误着</div>
                <div className="mt-0.5 font-mono text-sm font-bold text-[#9a5519]">
                  {drill.playedCoord ?? '—'}
                </div>
              </div>
            </div>

            {drill.noteZh && (
              <p className="leading-relaxed text-stone-600">{drill.noteZh}</p>
            )}

            {tagLabels.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {tagLabels.map((tag) => (
                  <span
                    key={tag}
                    className="rounded-md bg-[#f6f3ec] px-2 py-0.5 text-[11px] font-medium text-stone-600"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            )}

            {canShowSolution && (
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={onPlaySolution}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#dcd5c9] bg-[#f7f4ee] px-3 text-xs font-semibold text-stone-900 transition hover:bg-[#efeae0]"
                >
                  <Play className="h-3 w-3 fill-current" />
                  <span>播放正解推演</span>
                </button>
              </div>
            )}
          </section>
        )}

        {/* 4. 本次试下记录 */}
        {drill.attempts.length > 0 && (
          <section className="space-y-1.5">
            <div className="text-[11px] font-medium text-stone-400">
              尝试记录（{drill.attempts.length}）
            </div>
            <div className="space-y-1.5">
              {drill.attempts.map((a, idx) => (
                <div
                  key={`${a.coord}-${idx}`}
                  className="flex items-start gap-2 rounded-lg border border-stone-100 bg-stone-50/70 px-3 py-2 text-xs text-stone-600"
                >
                  <span className="shrink-0 font-mono font-semibold text-[#9a5519]">
                    {a.coord}
                  </span>
                  <span className="leading-snug">{a.feedbackZh}</span>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>

      {/* 纯净底栏（无自由提问输入框） */}
      <div className="shrink-0 border-t border-stone-100 bg-[#fcfbf9] px-4 py-3">
        <div className="mb-2.5 flex items-center justify-between text-[11px] text-stone-400 tabular-nums">
          <span className="truncate">{drill.gameTitle}</span>
          <span className="shrink-0">
            待攻克 {unsolvedTotal} · 已掌握 {masteredTotal}
          </span>
        </div>

        {drill.status === 'trying' ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={drill.hintLevel >= 2}
              onClick={onHint}
              className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#dcd5c9] bg-[#f7f4ee] px-3 text-xs font-semibold text-stone-900 transition hover:bg-[#efeae0] disabled:opacity-45"
            >
              <Lightbulb className="h-3.5 w-3.5" />
              <span>{drill.hintLevel === 0 ? '给点提示' : drill.hintLevel === 1 ? '高亮位置' : '已提示'}</span>
            </button>

            <button
              type="button"
              onClick={onReveal}
              className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 text-xs font-medium text-stone-700 transition hover:bg-stone-50 hover:text-stone-900"
            >
              <Eye className="h-3.5 w-3.5 text-stone-500" />
              <span>看答案</span>
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3.5 text-xs font-medium text-stone-700 transition hover:bg-stone-50 hover:text-stone-900"
            >
              <RotateCcw className="h-3.5 w-3.5 text-stone-500" />
              <span>重练此题</span>
            </button>

            {hasNextDrill ? (
              <button
                type="button"
                onClick={onNextDrill}
                className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#1c1b1a] px-4 text-xs font-semibold text-white transition hover:bg-stone-800"
              >
                <span>下一题</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={onBackToDrillsBook}
                className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#1c1b1a] px-4 text-xs font-semibold text-white transition hover:bg-stone-800"
              >
                <span>返回错题本</span>
              </button>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
