import React from 'react';
import { Calculator, Check, Sparkles, X } from 'lucide-react';
import type { OpponentMode } from '../../shared/types';
import { BLACK, type StoneNumColor } from '../core/board19';
import type { TerritoryJudgment19 } from '../engine/mcts19';
import { Button, IconButton } from './ui/TouchControls';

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
  opponentMode?: OpponentMode;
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
  onClose: () => void;
}

/**
 * 嵌入右侧工作舱动态态势卡槽的形势判断、点目确认与终局胜负结算卡片
 * （弹出时左侧棋盘零遮挡、零缩放抖动，所有操作与关闭按钮均达标 >=36px 触控热区）
 */
export const BoardScoringOverlay: React.FC<BoardScoringOverlayProps> = ({
  mode,
  opponentMode = 'ai',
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
  onClose,
}) => {
  const isPlayerWin = score
    ? score.winner === playerNumColor
    : headlineZh.includes('恭喜') ||
      (playerNumColor === BLACK ? headlineZh.startsWith('黑') : headlineZh.startsWith('白'));
  const isDraw = score ? score.winner === 0 : headlineZh.includes('和棋');
  const winnerLabelZh = score
    ? score.winner === BLACK
      ? '黑方胜'
      : '白方胜'
    : headlineZh.startsWith('黑')
      ? '黑方胜'
      : '白方胜';

  const blackRatioPct = judgment
    ? Math.max(8, Math.min(92, (judgment.blackEst / Math.max(1, judgment.blackEst + judgment.whiteEst)) * 100))
    : 50;

  const dialogLabel =
    mode === 'judgment' ? '形势判断' : mode === 'confirming' ? '点目确认' : '对局结算结果';

  return (
    <div
      className="w-full shrink-0 rounded-xl bg-[#1c1b1a] px-3.5 py-2.5 text-stone-100 shadow-sm ring-1 ring-stone-800/80"
      role="region"
      aria-label={dialogLabel}
    >
      <div className="flex items-center justify-between gap-2 text-xs">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate font-semibold text-stone-300">
            {mode === 'judgment'
              ? `形势判断${judgment ? ` · 第 ${judgment.moveNum} 手` : ''}`
              : mode === 'confirming'
                ? '点目数子确认'
                : '对局结算完成'}
          </span>

          {mode === 'judgment' && judgment && (
            <span
              className={[
                'shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold tabular-nums',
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
                'shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold',
                isDraw
                  ? 'bg-stone-500/30 text-stone-200'
                  : opponentMode === 'human'
                    ? 'bg-emerald-500/28 text-emerald-200'
                    : isPlayerWin
                      ? 'bg-emerald-500/28 text-emerald-200'
                      : 'bg-amber-500/25 text-amber-200',
              ].join(' ')}
            >
              {isDraw
                ? opponentMode === 'human'
                  ? '和棋'
                  : '平局'
                : opponentMode === 'human'
                  ? winnerLabelZh
                  : isPlayerWin
                    ? '本局获胜'
                    : '本局惜败'}
            </span>
          )}
        </div>

        <IconButton
          tone="dark"
          size="md"
          onClick={onClose}
          className="-mt-0.5 -mr-1 rounded-full"
          title="关闭卡片"
          aria-label="关闭"
        >
          <X className="h-4 w-4" />
        </IconButton>
      </div>

      {mode === 'judgment' && judgment ? (
        <div className="mt-1">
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

          <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-stone-400">
            <span className="truncate">
              {sublineZh ??
                `贴 ${judgment.komi} 目${judgment.bonus > 0 ? `（让子贴还 ${judgment.bonus}）` : ''} · 方块越大代表领地越稳固`}
            </span>
            {canEnterCounting && onEnterCounting && (
              <Button variant="dark" size="sm" onClick={onEnterCounting} className="px-2.5 text-[11px]">
                <Calculator className="h-3.5 w-3.5 text-emerald-400" />
                <span>点目结算</span>
              </Button>
            )}
          </div>
        </div>
      ) : (
        <>
          <div className="mt-1">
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
              <Button variant="dark" size="sm" onClick={onCancelConfirm}>
                继续下棋
              </Button>
              <Button variant="emerald" size="sm" onClick={onConfirmScore}>
                <Check className="h-3.5 w-3.5" />
                <span>确认终局结算</span>
              </Button>
            </div>
          ) : (
            <div className="mt-3 flex items-center justify-end gap-2">
              <Button variant="dark" size="sm" onClick={onClose}>
                查看盘面
              </Button>
              {onRequestGameSummary && (
                <Button variant="amber" size="sm" onClick={onRequestGameSummary}>
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>整盘复盘</span>
                </Button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
};
