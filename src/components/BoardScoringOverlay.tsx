/**
 * 终局胜负战报匾额与形势判断卡（BoardScoringOverlay）
 *
 * - 双层描金乌木漆匣外框 + 四角古铜回纹榫卯；
 * - 终局态呈现大号行楷朱砂印章（胜 / 惜 / 和）+ 宋刻战果匾额标题；
 * - 黑曜/白玉双色领地对决能量槽。
 */
import React, { useEffect, useState } from 'react';
import { Calculator, Check, X } from 'lucide-react';
import type { OpponentMode } from '../../shared/types';
import { BLACK, type StoneNumColor } from '../core/board19';
import type { TerritoryJudgment19 } from '../engine/mcts19';
import { CornerFiligree } from './ui/GameModalShell';
import { YiLingSigilIcon } from './ui/GoIcons';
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

function useCountUpNumber(target: number, enabled: boolean): number {
  const [val, setVal] = useState(enabled ? 0 : target);

  useEffect(() => {
    if (!enabled) {
      setVal(target);
      return;
    }
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    if (still) {
      setVal(target);
      return;
    }
    const start = performance.now();
    const duration = 450;
    let raf = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      setVal(Math.round(target * eased * 10) / 10);
      if (p < 1) raf = window.requestAnimationFrame(tick);
      else setVal(target);
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [target, enabled]);

  return val;
}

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
      ? '黑胜'
      : '白胜'
    : headlineZh.startsWith('黑')
      ? '黑胜'
      : '白胜';

  const blackRatioPct = judgment
    ? Math.max(8, Math.min(92, (judgment.blackEst / Math.max(1, judgment.blackEst + judgment.whiteEst)) * 100))
    : 50;

  const animatedBlack = useCountUpNumber(score?.black ?? 0, mode === 'finished' && Boolean(score));
  const animatedWhite = useCountUpNumber(score?.white ?? 0, mode === 'finished' && Boolean(score));

  const dialogLabel =
    mode === 'judgment' ? '形势判断' : mode === 'confirming' ? '点目确认' : '对局结算结果';

  const stampChar = isDraw ? '和' : opponentMode === 'human' ? '毕' : isPlayerWin ? '胜' : '惜';

  return (
    <div
      className="go-lacquer-frame go-modal-unfold relative w-full shrink-0 overflow-hidden rounded-2xl p-4 text-[var(--go-text-1)]"
      role="region"
      aria-label={dialogLabel}
    >
      <CornerFiligree />

      <div className="flex items-center justify-between gap-2 text-xs">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={[
              'shrink-0 px-1.5 py-0.5 text-[10px] font-bold',
              mode === 'judgment'
                ? 'go-seal-gold'
                : mode === 'confirming'
                  ? 'go-seal-jade'
                  : isDraw
                    ? 'go-seal-gold'
                    : isPlayerWin || opponentMode === 'human'
                      ? 'go-seal'
                      : 'go-seal-gold',
            ].join(' ')}
          >
            {mode === 'judgment' ? '形势' : mode === 'confirming' ? '点目' : '战报'}
          </span>
          <span className="go-font-display truncate text-xs font-bold text-[var(--go-text-2)]">
            {mode === 'judgment'
              ? `局势推算${judgment ? ` · 第 ${judgment.moveNum} 手` : ''}`
              : mode === 'confirming'
                ? '点目数子核验'
                : '终局战果'}
          </span>
        </div>

        <IconButton
          tone="outlined"
          size="sm"
          onClick={onClose}
          className="rounded-full"
          title="关闭卡片"
          aria-label="关闭"
        >
          <X className="h-3.5 w-3.5" />
        </IconButton>
      </div>

      {mode === 'judgment' && judgment ? (
        <div className="mt-2.5">
          <div className="flex items-baseline justify-between gap-2">
            <p className="go-font-display text-base font-bold text-[var(--go-text-1)]">
              {headlineZh}
            </p>
            <span className="go-seal-gold go-font-display shrink-0 rounded px-1.5 py-0.5 text-[10px] tabular-nums">
              {judgmentLoading
                ? '更新中'
                : judgment.fromEngine
                  ? `黑 ${judgment.blackWinratePct}%`
                  : '几何'}
            </span>
          </div>

          <div className="mt-2.5 flex h-2.5 w-full overflow-hidden rounded-full border border-[var(--go-accent-border)] bg-[linear-gradient(180deg,#ffffff,#ddd5c5)] shadow-[inset_0_1px_3px_rgba(0,0,0,0.4)]">
            <div
              className="h-full bg-[linear-gradient(180deg,#3f3f46,#09090b)] transition-all duration-300"
              style={{ width: `${blackRatioPct.toFixed(1)}%` }}
            />
          </div>

          <div className="go-font-display mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-xs text-[var(--go-text-2)] tabular-nums">
            <span>
              ● 黑 {judgment.blackEst}
              <span className="text-[var(--go-text-3)]">（空 {judgment.firmBlackTerritory}）</span>
            </span>
            <span>
              ○ 白 {judgment.whiteEst}
              <span className="text-[var(--go-text-3)]">（空 {judgment.firmWhiteTerritory}）</span>
            </span>
          </div>

          <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px] text-[var(--go-text-3)]">
            <span className="truncate">
              {sublineZh ?? `贴 ${judgment.komi} 目${judgment.bonus > 0 ? `（让子还 ${judgment.bonus}）` : ''}`}
            </span>
            {canEnterCounting && onEnterCounting && (
              <Button variant="secondary" size="sm" onClick={onEnterCounting} className="px-2.5 text-[11px]">
                <Calculator className="h-3.5 w-3.5 text-emerald-400" />
                <span>点目结算</span>
              </Button>
            )}
          </div>
        </div>
      ) : (
        <>
          <div className="mt-3 flex items-center gap-3">
            {mode === 'finished' && (
              <span
                className={[
                  'go-font-brush grid h-14 w-14 shrink-0 rotate-[-4deg] place-items-center text-4xl leading-none',
                  isDraw
                    ? 'go-seal-gold'
                    : isPlayerWin || opponentMode === 'human'
                      ? 'go-seal'
                      : 'go-seal-gold',
                ].join(' ')}
              >
                {stampChar}
              </span>
            )}
            <div className="min-w-0 flex-1">
              <p className="go-font-display text-lg font-bold tracking-wide text-[var(--go-text-1)]">
                {headlineZh}
              </p>
              {mode === 'finished' && (
                <p className="mt-0.5 text-[11px] text-[var(--go-accent-text)]">
                  {isDraw
                    ? '棋逢对手 · 握手言和'
                    : opponentMode === 'human'
                      ? `${winnerLabelZh} · 精彩手谈`
                      : isPlayerWin
                        ? '本局奏凯 · 段位精进'
                        : '虽败犹荣 · 复盘悟道'}
                </p>
              )}
            </div>
          </div>

          {score && (
            <div className="mt-3 grid grid-cols-2 gap-2">
              <div className="flex items-baseline justify-between rounded-xl border border-[var(--go-line)] bg-[var(--go-surface-2)]/75 px-3 py-2">
                <span className="go-font-display text-[11px] text-[var(--go-text-3)]">● 黑方子空</span>
                <span className="go-font-display text-sm font-bold text-[var(--go-text-1)] tabular-nums">
                  {Number.isInteger(score.black) ? Math.round(animatedBlack) : animatedBlack.toFixed(1)}
                </span>
              </div>
              <div className="flex items-baseline justify-between rounded-xl border border-[var(--go-line)] bg-[var(--go-surface-2)]/75 px-3 py-2">
                <span className="go-font-display text-[11px] text-[var(--go-text-3)]">○ 白方子空</span>
                <span className="go-font-display text-sm font-bold text-[var(--go-text-1)] tabular-nums">
                  {Number.isInteger(score.white) ? Math.round(animatedWhite) : animatedWhite.toFixed(1)}
                </span>
              </div>
            </div>
          )}

          {score && (
            <p className="go-font-display mt-2 text-[11px] text-[var(--go-text-3)] tabular-nums">
              贴 {score.komi} 目{score.bonus > 0 ? ` · 让子贴还 ${score.bonus}` : ''}
              {score.deadCount > 0 ? ` · 提死子 ${score.deadCount}` : ''}
            </p>
          )}
          {sublineZh && <p className="mt-1 text-[11px] text-[var(--go-text-2)]">{sublineZh}</p>}

          {mode === 'confirming' ? (
            <div className="mt-3.5 flex items-center justify-end gap-2">
              <Button variant="secondary" size="sm" onClick={onCancelConfirm}>
                继续对弈
              </Button>
              <Button variant="emerald" size="sm" onClick={onConfirmScore}>
                <Check className="h-3.5 w-3.5" />
                <span>确认结算</span>
              </Button>
            </div>
          ) : (
            <div className="mt-3.5 flex items-center justify-end gap-2">
              <Button variant="secondary" size="sm" onClick={onClose}>
                查看盘面
              </Button>
              {onRequestGameSummary && (
                <Button variant="primary" size="sm" onClick={onRequestGameSummary}>
                  <YiLingSigilIcon className="h-3.5 w-3.5 shrink-0" />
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
