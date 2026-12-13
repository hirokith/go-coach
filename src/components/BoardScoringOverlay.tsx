import React, { useRef, useState } from 'react';
import { Calculator, Check, GripHorizontal, Plus, Sparkles, X } from 'lucide-react';
import { BLACK, type StoneNumColor } from '../core/board19';
import type { TerritoryJudgment19 } from '../engine/mcts19';

export interface ScoringBreakdown {
  black: number;
  white: number;
  komi: number;
  bonus: number;
  margin: number;
  winner: StoneNumColor | 0;
  resultCode: string;
  resultZh: string;
  deadCount: number;
}

export interface BoardScoringOverlayProps {
  mode: 'judgment' | 'confirming' | 'finished';
  playerNumColor: StoneNumColor;
  headlineZh: string;
  sublineZh?: string;
  score?: ScoringBreakdown | null;
  judgment?: TerritoryJudgment19 | null;
  judgmentLoading?: boolean;
  canEnterCounting?: boolean;
  onEnterCounting?: () => void;
  onConfirmScore?: () => void;
  onCancelConfirm?: () => void;
  onRequestGameSummary?: () => void;
  onStartNewGame?: () => void;
  onClose: () => void;
}

/**
 * 叠加在 19×19 棋盘上的形势判断、点目确认与终局胜负结算毛玻璃卡片
 * （支持自由画中画拖拽移位，不遮挡盘面领地方块与死子点选）
 */
export const BoardScoringOverlay: React.FC<BoardScoringOverlayProps> = ({
  mode,
  playerNumColor,
  headlineZh,
  sublineZh,
  score,
  judgment,
  judgmentLoading = false,
  canEnterCounting = false,
  onEnterCounting,
  onConfirmScore,
  onCancelConfirm,
  onRequestGameSummary,
  onStartNewGame,
  onClose,
}) => {
  const [dragOffset, setDragOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if ((e.target as HTMLElement).closest('button')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic events
    }
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origX: dragOffset.x,
      origY: dragOffset.y,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = dragRef.current;
    if (!s || s.pointerId !== e.pointerId) return;
    e.stopPropagation();
    setDragOffset({
      x: s.origX + (e.clientX - s.startX),
      y: s.origY + (e.clientY - s.startY),
    });
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = dragRef.current;
    if (!s || s.pointerId !== e.pointerId) return;
    e.stopPropagation();
    dragRef.current = null;
  };

  const isPlayerWin = score
    ? score.winner === playerNumColor
    : headlineZh.includes('恭喜') ||
      (playerNumColor === BLACK ? headlineZh.startsWith('黑') : headlineZh.startsWith('白'));
  const isDraw = score ? score.winner === 0 : headlineZh.includes('和棋');

  const blackRatioPct = judgment
    ? Math.max(8, Math.min(92, (judgment.blackEst / Math.max(1, judgment.blackEst + judgment.whiteEst)) * 100))
    : 50;

  const dialogLabel =
    mode === 'judgment' ? '形势判断' : mode === 'confirming' ? '点目确认' : '对局结算结果';

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      style={
        dragOffset.x !== 0 || dragOffset.y !== 0
          ? { translate: `${Math.round(dragOffset.x)}px ${Math.round(dragOffset.y)}px` }
          : undefined
      }
      className="pointer-events-auto absolute top-3 left-1/2 z-20 w-[min(92%,436px)] -translate-x-1/2 cursor-grab rounded-2xl bg-stone-950/86 px-4 py-3 text-stone-100 shadow-[0_14px_36px_rgba(0,0,0,0.38)] ring-1 ring-white/15 backdrop-blur-md active:cursor-grabbing"
      role="dialog"
      aria-label={dialogLabel}
    >
      <div className="flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1.5">
          <GripHorizontal className="h-3.5 w-3.5 text-stone-500" aria-hidden="true" />
          <span className="font-semibold text-stone-300">
            {mode === 'judgment'
              ? `形势判断${judgment ? ` · 第 ${judgment.moveNum} 手` : ''}`
              : mode === 'confirming'
                ? '点目数子确认'
                : '对局结算完成'}
          </span>

          {mode === 'judgment' && judgment && (
            <span
              className={[
                'rounded-full px-2 py-0.5 text-[10px] font-semibold tabular-nums',
                judgment.leader === 0
                  ? 'bg-stone-500/30 text-stone-200'
                  : judgment.leader === BLACK
                    ? 'bg-white/16 text-white'
                    : 'bg-amber-400/22 text-amber-200',
              ].join(' ')}
            >
              {judgmentLoading
                ? '更新中…'
                : judgment.fromEngine
                  ? `黑胜率 ${judgment.blackWinratePct}%`
                  : '几何围空'}
            </span>
          )}

          {mode === 'finished' && (
            <span
              className={[
                'rounded-full px-2 py-0.5 text-[10px] font-semibold',
                isDraw
                  ? 'bg-stone-500/30 text-stone-200'
                  : isPlayerWin
                    ? 'bg-emerald-500/28 text-emerald-200'
                    : 'bg-amber-500/25 text-amber-200',
              ].join(' ')}
            >
              {isDraw ? '平局' : isPlayerWin ? '本局获胜' : '本局惜败'}
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={onClose}
          className="grid h-6 w-6 place-items-center rounded-full text-stone-400 transition hover:bg-white/12 hover:text-white"
          title="关闭浮层"
          aria-label="关闭"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {mode === 'judgment' && judgment ? (
        <div className="mt-1.5">
          <p className="text-sm font-semibold text-white">{headlineZh}</p>

          {/* 黑白子空占比对照条 */}
          <div className="mt-2 flex h-1.5 w-full overflow-hidden rounded-full bg-white/85 ring-1 ring-white/20">
            <div
              className="h-full bg-stone-900 transition-all duration-200"
              style={{ width: `${blackRatioPct.toFixed(1)}%` }}
            />
          </div>

          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 font-mono text-xs text-stone-300 tabular-nums">
            <span>
              ● 黑预估 {judgment.blackEst}
              <span className="text-stone-400">（实空 {judgment.firmBlackTerritory}）</span>
            </span>
            <span>
              ○ 白预估 {judgment.whiteEst}
              <span className="text-stone-400">（实空 {judgment.firmWhiteTerritory}）</span>
            </span>
          </div>

          <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-stone-400">
            <span className="truncate">
              {sublineZh ??
                `贴 ${judgment.komi} 目${judgment.bonus > 0 ? `（让子贴还 ${judgment.bonus}）` : ''} · 方块越大代表领地越稳固`}
            </span>
            {canEnterCounting && onEnterCounting && (
              <button
                type="button"
                onClick={onEnterCounting}
                className="inline-flex h-6 shrink-0 items-center gap-1 rounded-lg bg-white/14 px-2 text-[11px] font-medium text-stone-100 transition hover:bg-white/24"
              >
                <Calculator className="h-3 w-3 text-emerald-400" />
                <span>点目结算</span>
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          <div className="mt-1.5">
            <p className="text-sm font-semibold text-white">{headlineZh}</p>
            {score && (
              <p className="mt-1 font-mono text-xs text-stone-300 tabular-nums">
                ● 黑方子空 {score.black} · ○ 白方子空 {score.white} · 贴 {score.komi} 目
                {score.bonus > 0 ? `（让子贴还 ${score.bonus}）` : ''}
                {score.deadCount > 0 ? ` · 死子 ${score.deadCount}` : ''}
              </p>
            )}
            {sublineZh && <p className="mt-1 text-[11px] text-stone-400">{sublineZh}</p>}
          </div>

          {mode === 'confirming' ? (
            <div className="mt-3 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onCancelConfirm}
                className="h-7 rounded-lg bg-white/12 px-3 text-xs font-medium text-stone-200 transition hover:bg-white/20"
              >
                继续下棋
              </button>
              <button
                type="button"
                onClick={onConfirmScore}
                className="inline-flex h-7 items-center gap-1 rounded-lg bg-emerald-500 px-3 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-400"
              >
                <Check className="h-3.5 w-3.5" />
                <span>确认终局结算</span>
              </button>
            </div>
          ) : (
            <div className="mt-3 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="h-7 rounded-lg bg-white/10 px-2.5 text-xs font-medium text-stone-300 transition hover:bg-white/18 hover:text-white"
              >
                查看盘面
              </button>
              {onStartNewGame && (
                <button
                  type="button"
                  onClick={onStartNewGame}
                  className="inline-flex h-7 items-center gap-1 rounded-lg bg-white/14 px-2.5 text-xs font-medium text-white transition hover:bg-white/24"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>新对局</span>
                </button>
              )}
              {onRequestGameSummary && (
                <button
                  type="button"
                  onClick={onRequestGameSummary}
                  className="inline-flex h-7 items-center gap-1 rounded-lg bg-amber-500 px-3 text-xs font-semibold text-stone-950 shadow-xs transition hover:bg-amber-400"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>整盘复盘</span>
                </button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
};
