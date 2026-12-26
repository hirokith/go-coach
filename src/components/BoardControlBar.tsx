import React, { useEffect, useRef, useState } from 'react';
import {
  Calculator,
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  Flag,
  Lightbulb,
  Play,
  RotateCcw,
  Scale,
  SkipForward,
} from 'lucide-react';
import { BLACK, type StoneNumColor } from '../core/board19';
import { buildAppUrl } from '../core/gameRouter';

export interface BoardControlBarProps {
  gameId: string;
  studyMode: boolean;
  isPlayFinished: boolean;
  finishedHeadlineZh?: string;
  scoringOverlayVisible: boolean;
  isCountingConfirm: boolean;
  aiThinking: boolean;
  engineReady: boolean;
  canHumanPlayNow: boolean;
  judgmentOpen: boolean;
  currentDepth: number;
  totalMainLineMoves: number;
  hasChildren: boolean;
  hasParent: boolean;
  hasSetup: boolean;
  toPlay: StoneNumColor;
  lastMoveIsPass: boolean;
  lastMoveColor: StoneNumColor | 0;
  playerNumColor: StoneNumColor;
  blackCaptures: number;
  whiteCaptures: number;
  onJumpMoveNumber: (moveNum: number) => void;
  onStepBy: (delta: number) => void;
  onToggleJudgment: () => void;
  onContinuePlay: () => void;
  onToggleScoringOverlay: () => void;
  onUndo: () => void;
  onHint: () => void;
  onPass: () => void;
  onRequestManualCounting: () => void;
  onRequestResign: () => void;
}

export const BoardControlBar: React.FC<BoardControlBarProps> = ({
  gameId,
  studyMode,
  isPlayFinished,
  finishedHeadlineZh,
  scoringOverlayVisible,
  isCountingConfirm,
  aiThinking,
  engineReady,
  canHumanPlayNow,
  judgmentOpen,
  currentDepth,
  totalMainLineMoves,
  hasChildren,
  hasParent,
  hasSetup,
  toPlay,
  lastMoveIsPass,
  lastMoveColor,
  playerNumColor,
  blackCaptures,
  whiteCaptures,
  onJumpMoveNumber,
  onStepBy,
  onToggleJudgment,
  onContinuePlay,
  onToggleScoringOverlay,
  onUndo,
  onHint,
  onPass,
  onRequestManualCounting,
  onRequestResign,
}) => {
  const [endMenuOpen, setEndMenuOpen] = useState(false);
  const endMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!endMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (endMenuRef.current && !endMenuRef.current.contains(target)) {
        setEndMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setEndMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [endMenuOpen]);

  return (
    <div className="flex h-11 w-full max-w-[760px] shrink-0 items-center justify-between gap-3 rounded-2xl border border-stone-200/80 bg-white px-3.5 text-xs shadow-2xs">
      {studyMode ? (
        <>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => onJumpMoveNumber(0)}
              disabled={currentDepth === 0}
              className="grid h-7 w-7 place-items-center rounded-lg text-stone-600 transition hover:bg-stone-100 hover:text-stone-900 disabled:opacity-30"
              title="回到开局 (第 0 手)"
            >
              <ChevronFirst className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => onStepBy(-1)}
              disabled={currentDepth === 0}
              className="grid h-7 w-7 place-items-center rounded-lg text-stone-600 transition hover:bg-stone-100 hover:text-stone-900 disabled:opacity-30"
              title="上一手 (←)"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
          </div>

          <div className="flex min-w-[100px] flex-1 items-center gap-2.5">
            <input
              type="range"
              min={0}
              max={Math.max(1, totalMainLineMoves)}
              disabled={totalMainLineMoves === 0}
              value={Math.min(currentDepth, totalMainLineMoves)}
              onChange={(e) => onJumpMoveNumber(Number(e.target.value))}
              className="h-1.5 w-full cursor-pointer accent-stone-800 disabled:opacity-30"
              aria-label="复盘手数进度条"
            />
            <span className="shrink-0 font-mono text-[11px] font-medium text-stone-600 tabular-nums">
              {currentDepth} / {totalMainLineMoves}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => onStepBy(1)}
              disabled={currentDepth >= totalMainLineMoves && !hasChildren}
              className="grid h-7 w-7 place-items-center rounded-lg text-stone-600 transition hover:bg-stone-100 hover:text-stone-900 disabled:opacity-30"
              title="下一手 (→)"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => onJumpMoveNumber(totalMainLineMoves)}
              disabled={currentDepth >= totalMainLineMoves}
              className="grid h-7 w-7 place-items-center rounded-lg text-stone-600 transition hover:bg-stone-100 hover:text-stone-900 disabled:opacity-30"
              title="跳至终局末手"
            >
              <ChevronLast className="h-4 w-4" />
            </button>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={onToggleJudgment}
              aria-pressed={judgmentOpen}
              className={[
                'inline-flex h-7 shrink-0 items-center gap-1 rounded-lg px-2.5 text-xs font-medium transition',
                judgmentOpen
                  ? 'bg-stone-900 text-white'
                  : 'border border-stone-200 bg-white text-stone-700 hover:bg-stone-100 hover:text-stone-900',
              ].join(' ')}
              title="一键查看当前手黑白领地与目数形势判断"
            >
              <Scale className="h-3.5 w-3.5" />
              <span>形势判断</span>
            </button>

            <button
              type="button"
              onClick={onContinuePlay}
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 px-2.5 text-xs font-medium text-stone-700 transition hover:bg-stone-100 hover:text-stone-900"
              title={`切换至 ${buildAppUrl({ view: 'play', gameId })} 由 AI 继续对弈`}
            >
              <Play className="h-3 w-3" /> 续弈
            </button>
          </div>
        </>
      ) : isPlayFinished && finishedHeadlineZh ? (
        <>
          <div className="flex min-w-0 items-center gap-2 truncate text-xs">
            <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500" />
            <span className="truncate font-semibold text-stone-800">
              已终局 · {finishedHeadlineZh}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setEndMenuOpen(false);
                onUndo();
              }}
              disabled={!hasParent}
              className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-medium text-stone-500 transition hover:bg-stone-100 hover:text-stone-900 disabled:opacity-35"
              title="撤回终局状态并退回上一手"
            >
              <RotateCcw className="h-3.5 w-3.5" /> 悔棋
            </button>
            <button
              type="button"
              onClick={onToggleJudgment}
              aria-pressed={judgmentOpen}
              className={[
                'inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-medium transition',
                judgmentOpen
                  ? 'bg-stone-900 text-white'
                  : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900',
              ].join(' ')}
            >
              <Scale className="h-3.5 w-3.5" />
              <span>形势判断</span>
            </button>
            <button
              type="button"
              onClick={onToggleScoringOverlay}
              className={[
                'inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-xs font-medium transition',
                scoringOverlayVisible
                  ? 'bg-stone-900 text-white'
                  : 'bg-stone-100 text-stone-700 hover:bg-stone-200/80 hover:text-stone-900',
              ].join(' ')}
            >
              <Calculator className="h-3.5 w-3.5" />
              <span>{scoringOverlayVisible ? '收起结算' : '结算结果'}</span>
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="flex min-w-0 items-center gap-2 truncate text-xs text-stone-600">
            <span className="inline-flex shrink-0 items-center gap-1.5 font-medium text-stone-800">
              <span
                className={[
                  'h-2.5 w-2.5 rounded-full',
                  isCountingConfirm
                    ? 'bg-emerald-500'
                    : toPlay === BLACK
                      ? 'bg-stone-900'
                      : 'bg-white ring-1 ring-stone-400',
                ].join(' ')}
              />
              {isCountingConfirm
                ? '点目确认中（点击死子可切换归属）'
                : aiThinking
                  ? 'AI 思考中...'
                  : `轮到${toPlay === BLACK ? '黑棋' : '白棋'} · 第 ${currentDepth} 手`}
            </span>
            {!isCountingConfirm && lastMoveIsPass && lastMoveColor !== playerNumColor && (
              <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                AI 已停一手
              </span>
            )}
            {!isCountingConfirm && (blackCaptures > 0 || whiteCaptures > 0) && (
              <span className="hidden truncate text-stone-400 sm:inline">
                提子 黑{blackCaptures}·白{whiteCaptures}
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setEndMenuOpen(false);
                onUndo();
              }}
              disabled={!hasParent && !isCountingConfirm}
              className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-medium text-stone-600 transition hover:bg-stone-100 hover:text-stone-900 disabled:opacity-35"
            >
              <RotateCcw className="h-3.5 w-3.5" /> 悔棋
            </button>
            <button
              type="button"
              onClick={onHint}
              disabled={!engineReady || aiThinking || isCountingConfirm}
              className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-medium text-stone-600 transition hover:bg-stone-100 hover:text-stone-900 disabled:opacity-35"
            >
              <Lightbulb className="h-3.5 w-3.5 text-amber-600" /> 支一招
            </button>
            <button
              type="button"
              onClick={() => {
                setEndMenuOpen(false);
                onToggleJudgment();
              }}
              disabled={isCountingConfirm}
              aria-pressed={judgmentOpen}
              className={[
                'inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-medium transition disabled:opacity-35',
                judgmentOpen
                  ? 'bg-stone-900 text-white'
                  : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900',
              ].join(' ')}
              title="一键查看当前黑白领地分布与目数形势判断"
            >
              <Scale className="h-3.5 w-3.5" />
              <span>
                形势<span className="hidden sm:inline">判断</span>
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setEndMenuOpen(false);
                onPass();
              }}
              disabled={!canHumanPlayNow}
              className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-medium text-stone-600 transition hover:bg-stone-100 hover:text-stone-900 disabled:opacity-35"
            >
              <SkipForward className="h-3.5 w-3.5" /> 停一手
            </button>

            <div ref={endMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setEndMenuOpen((v) => !v)}
                disabled={!hasParent && !hasSetup}
                aria-expanded={endMenuOpen}
                className={[
                  'inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-medium transition disabled:opacity-35',
                  endMenuOpen || isCountingConfirm
                    ? 'bg-stone-900 text-white'
                    : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900',
                ].join(' ')}
              >
                <Flag className="h-3.5 w-3.5" />
                <span>结束</span>
              </button>

              {endMenuOpen && (
                <div className="absolute right-0 bottom-9 z-40 w-44 overflow-hidden rounded-xl border border-stone-200/90 bg-white py-1 text-xs shadow-lg">
                  <button
                    type="button"
                    onClick={() => {
                      setEndMenuOpen(false);
                      onRequestManualCounting();
                    }}
                    className="flex w-full items-center gap-2 px-3 py-2 text-left text-stone-700 transition hover:bg-stone-50"
                  >
                    <Calculator className="h-3.5 w-3.5 text-emerald-600" />
                    <span>点目结算</span>
                  </button>
                  <div className="my-1 border-t border-stone-100" />
                  <button
                    type="button"
                    onClick={() => {
                      setEndMenuOpen(false);
                      onRequestResign();
                    }}
                    className="flex w-full items-center gap-2 px-3 py-2 text-left font-medium text-rose-600 transition hover:bg-rose-50/70"
                  >
                    <Flag className="h-3.5 w-3.5 text-rose-500" />
                    <span>投子认输</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
