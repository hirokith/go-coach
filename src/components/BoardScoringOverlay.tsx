/**
 * 终局胜负战报匾额与点目/形势判断卡（BoardScoringOverlay）
 *
 * - 双层描金乌木漆匣外框 + 四角古铜回纹榫卯 + 胜负氛围光晕；
 * - 点目态与人人对战：立体高光大云子徽章（实时跟随死子翻转黑白）+ 双色领地拉锯条 + 胜方描金席位；
 * - 人机终局态：行楷大印（胜 / 惜 / 悟 / 和）+ 定制情绪鼓励或安慰语；
 * - 去冗余：客观比分与唯一一行规则微注分离，告别重复贴目与公文腔。
 */
import React, { useEffect, useState } from 'react';
import { Calculator, Check, X } from 'lucide-react';
import type { OpponentMode } from '../../shared/types';
import { BLACK, type StoneNumColor, WHITE } from '../core/board19';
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

function formatScoreValue(val: number): string {
  return Number.isInteger(val) ? String(Math.round(val)) : val.toFixed(1);
}

/** 立体云子徽章（用于点目领先态与人人手谈终局，点击死子时实时翻转黑白） */
const WinnerStoneBadge: React.FC<{
  winnerColor: StoneNumColor | 0;
  cornerTag: string;
}> = ({ winnerColor, cornerTag }) => {
  const isDraw = winnerColor === 0;
  const isBlack = winnerColor === BLACK;

  return (
    <div className="relative grid h-14 w-14 shrink-0 place-items-center rounded-lg border border-[var(--go-accent-border)] bg-[radial-gradient(circle_at_35%_25%,rgba(255,190,94,0.18),rgba(14,17,24,0.55)_75%)] shadow-[0_0_20px_-8px_rgba(255,168,72,0.55),inset_0_1px_0_rgba(255,232,186,0.2)]">
      {isDraw ? (
        <div className="flex items-center -space-x-2.5">
          <span
            aria-hidden="true"
            className="h-7 w-7 rounded-full shadow-[0_3px_8px_rgba(0,0,0,0.65)] ring-1 ring-white/20"
            style={{
              background: 'radial-gradient(circle at 32% 28%, #6b7280, #1c1d22 50%, #050507)',
            }}
          />
          <span
            aria-hidden="true"
            className="h-7 w-7 rounded-full shadow-[0_3px_8px_rgba(0,0,0,0.45)] ring-1 ring-stone-400/50"
            style={{
              background: 'radial-gradient(circle at 32% 28%, #ffffff, #f3efe6 60%, #c0b7a6)',
            }}
          />
        </div>
      ) : (
        <span
          aria-hidden="true"
          className={[
            'h-10 w-10 rounded-full transition-all duration-300',
            isBlack
              ? 'shadow-[0_6px_14px_rgba(0,0,0,0.75),inset_0_1px_2px_rgba(255,255,255,0.22)] ring-1 ring-white/25'
              : 'shadow-[0_6px_14px_rgba(0,0,0,0.52),inset_0_-2px_4px_rgba(120,104,80,0.3)] ring-1 ring-amber-100/75',
          ].join(' ')}
          style={{
            background: isBlack
              ? 'radial-gradient(circle at 32% 26%, #747882 0%, #24262d 42%, #070709 100%)'
              : 'radial-gradient(circle at 32% 26%, #ffffff 0%, #f6f2e9 58%, #c2b9a7 100%)',
          }}
        />
      )}
      <span className="go-seal-gold absolute -right-1 -bottom-1 rounded px-1 py-0.5 text-[10px] font-bold shadow-md">
        {cornerTag}
      </span>
    </div>
  );
};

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
  const winnerColor: StoneNumColor | 0 = score
    ? score.winner
    : headlineZh.includes('和棋')
      ? 0
      : headlineZh.startsWith('黑')
        ? BLACK
        : headlineZh.startsWith('白')
          ? WHITE
          : headlineZh.includes('恭喜')
            ? playerNumColor
            : playerNumColor === BLACK
              ? WHITE
              : BLACK;

  const isDraw = winnerColor === 0;
  const isHumanVsAi = opponentMode !== 'human';
  const isPlayerWin = !isDraw && winnerColor === playerNumColor;
  const marginVal = score ? Math.abs(score.margin) : null;
  const marginText =
    marginVal !== null
      ? `${Number.isInteger(marginVal) ? Math.round(marginVal) : marginVal.toFixed(1)} 目`
      : '';
  const winnerColorZh = winnerColor === BLACK ? '黑' : '白';

  const shortRuleTagZh = isDraw
    ? '双方和棋'
    : score
      ? `${winnerColorZh}胜 ${marginText}`
      : headlineZh.includes('AI 投子')
        ? `${winnerColorZh}中盘胜 · AI 认负`
        : `${winnerColorZh}中盘胜`;

  // 情绪化直觉主标题
  const heroTitleZh = (() => {
    if (isDraw) return '旗鼓相当 · 握手言和';
    if (!isHumanVsAi) {
      if (mode === 'confirming') return `${winnerColorZh}棋当前领先 ${marginText}`;
      return score ? `${winnerColorZh}棋获胜 · 赢 ${marginText}` : `${winnerColorZh}棋中盘获胜`;
    }
    if (mode === 'confirming') {
      return isPlayerWin ? `当前你领先 ${marginText}` : `当前落后 ${marginText}`;
    }
    if (isPlayerWin) {
      if (!score) return '漂亮！对手投子认负';
      if (marginVal !== null && marginVal >= 25) return `太棒了！大胜 ${marginText}`;
      if (marginVal !== null && marginVal <= 2.5) return `精彩收官！险胜 ${marginText}`;
      return `太棒了！你赢了 ${marginText}`;
    }
    if (!score) return '投子认负 · 虽败犹荣';
    if (marginVal !== null && marginVal <= 3.5) return `仅差 ${marginText} · 惜败毫厘`;
    return `本局惜败 ${marginText}`;
  })();

  // 精炼副文案：点目态单行操作指引，终局态鼓励或安慰语
  const moodSublineZh = (() => {
    if (mode === 'confirming') return '轻点盘面棋块可切换死活';
    if (isDraw) return '棋逢对手，平分秋色！每一目官子都拼到了最后。';
    if (!isHumanVsAi) return '纹枰论道，精彩手谈 · 可点下方复盘共赏胜负手。';
    if (isPlayerWin) {
      if (marginVal !== null && marginVal >= 25) {
        return '势如破竹的大捷！全局视野与行棋气势都非常出色。';
      }
      if (marginVal !== null && marginVal <= 2.5) {
        return '毫厘胜负！收官算路滴水不漏，这盘赢在硬实力。';
      }
      return '攻守有度，好棋连连！你的棋感又扎实精进了一步。';
    }
    if (marginVal !== null && marginVal <= 3.5) {
      return '打得难解难分！胜负只在一两处官子，复盘看看定能翻盘。';
    }
    return '胜败乃兵家常事，局中不乏好手，让弈灵陪你复盘找胜负手。';
  })();

  const ambientGlowStyle = (() => {
    if (mode === 'judgment') return undefined;
    if (isHumanVsAi && isPlayerWin) {
      return 'radial-gradient(85% 90% at 18% 0%, rgba(255, 184, 77, 0.22), rgba(220, 62, 42, 0.08) 58%, transparent 100%)';
    }
    if (isHumanVsAi && !isPlayerWin && !isDraw) {
      return 'radial-gradient(85% 90% at 18% 0%, rgba(122, 162, 247, 0.16), transparent 85%)';
    }
    return 'radial-gradient(85% 90% at 18% 0%, rgba(255, 184, 77, 0.14), transparent 85%)';
  })();

  const blackRatioPct = judgment
    ? Math.max(8, Math.min(92, (judgment.blackEst / Math.max(1, judgment.blackEst + judgment.whiteEst)) * 100))
    : 50;

  const scoreBlackRatioPct = score
    ? Math.max(10, Math.min(90, (score.black / Math.max(1, score.black + score.white)) * 100))
    : 50;

  const animatedBlack = useCountUpNumber(score?.black ?? 0, mode === 'finished' && Boolean(score));
  const animatedWhite = useCountUpNumber(score?.white ?? 0, mode === 'finished' && Boolean(score));

  const dialogLabel =
    mode === 'judgment' ? '形势判断' : mode === 'confirming' ? '点目确认' : '对局结算结果';

  const lossStampChar = marginVal !== null && marginVal <= 3.5 ? '惜' : '悟';

  const blackSeatLabel = isHumanVsAi
    ? playerNumColor === BLACK
      ? '黑棋 · 你'
      : '黑棋 · AI'
    : '黑棋';
  const whiteSeatLabel = isHumanVsAi
    ? playerNumColor === WHITE
      ? '白棋 · 你'
      : '白棋 · AI'
    : '白棋';

  const blackWon = !isDraw && winnerColor === BLACK;
  const whiteWon = !isDraw && winnerColor === WHITE;

  return (
    <div
      className="go-lacquer-frame go-modal-unfold relative w-full shrink-0 overflow-hidden rounded-lg p-4 text-[var(--go-text-1)]"
      role="region"
      aria-label={dialogLabel}
    >
      {ambientGlowStyle && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-28"
          style={{ background: ambientGlowStyle }}
        />
      )}
      <CornerFiligree />

      <div className="relative flex items-center justify-between gap-2 text-xs">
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
                    : isPlayerWin || !isHumanVsAi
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
                ? '点目核验'
                : '终局战报'}
          </span>
        </div>

        <IconButton
          size="sm"
          onClick={onClose}
          className="-mr-1 rounded-md text-[var(--go-text-3)] hover:text-[var(--go-text-1)]"
          title="关闭卡片"
          aria-label="关闭"
        >
          <X className="h-3.5 w-3.5" />
        </IconButton>
      </div>

      {mode === 'judgment' && judgment ? (
        <div className="relative mt-2.5">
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
        <div className="relative">
          {/* 第一层：胜负英雄横幅（一眼辨输赢 + 人机情绪反馈） */}
          <div className="mt-3 flex items-center gap-3">
            {mode === 'finished' && isHumanVsAi ? (
              isDraw ? (
                <span className="go-seal-gold go-font-brush grid h-14 w-14 shrink-0 place-items-center rounded-md text-4xl leading-none">
                  和
                </span>
              ) : isPlayerWin ? (
                <span className="go-seal go-font-brush grid h-14 w-14 shrink-0 rotate-[-4deg] place-items-center rounded-md text-4xl leading-none ring-2 ring-amber-300/60 shadow-[0_0_24px_-4px_rgba(239,68,68,0.62)]">
                  胜
                </span>
              ) : (
                <span className="go-font-brush grid h-14 w-14 shrink-0 rotate-[-2deg] place-items-center rounded-md border-2 border-sky-300/45 bg-[linear-gradient(180deg,rgba(68,94,148,0.46),rgba(30,42,68,0.68))] text-4xl leading-none text-sky-100 shadow-[inset_0_0_0_1px_rgba(224,242,254,0.18),0_6px_16px_-6px_rgba(0,0,0,0.65)]">
                  {lossStampChar}
                </span>
              )
            ) : (
              <WinnerStoneBadge
                winnerColor={winnerColor}
                cornerTag={isDraw ? '平' : mode === 'confirming' ? '优' : '胜'}
              />
            )}

            <div className="min-w-0 flex-1">
              <p className="go-font-display text-[17px] leading-snug font-bold tracking-wide text-[var(--go-text-1)]">
                {heroTitleZh}
              </p>
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] leading-relaxed">
                <span
                  className={[
                    'go-font-display shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold tabular-nums',
                    isDraw
                      ? 'go-seal-gold'
                      : mode === 'confirming'
                        ? 'go-seal-jade'
                        : isPlayerWin || !isHumanVsAi
                          ? 'go-seal-gold'
                          : 'border border-sky-300/35 bg-sky-400/12 text-sky-200',
                  ].join(' ')}
                >
                  {shortRuleTagZh}
                </span>
                <span
                  className={
                    isHumanVsAi && isPlayerWin
                      ? 'text-[var(--go-accent-text)]'
                      : 'text-[var(--go-text-2)]'
                  }
                >
                  {moodSublineZh}
                </span>
              </div>
            </div>
          </div>

          {/* 第二层：双色领地拉锯条 + 胜方描金加冕席位卡 */}
          {score && (
            <div className="mt-3.5 space-y-2">
              <div
                aria-hidden="true"
                className="flex h-2 w-full overflow-hidden rounded-full border border-[var(--go-accent-border)]/70 bg-[linear-gradient(180deg,#f8f5ee,#cdc5b4)] shadow-[inset_0_1px_3px_rgba(0,0,0,0.4)]"
              >
                <div
                  className="h-full bg-[linear-gradient(180deg,#4b4f5a,#0b0c10)] transition-all duration-300"
                  style={{ width: `${scoreBlackRatioPct.toFixed(1)}%` }}
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div
                  className={[
                    'flex items-center justify-between gap-2 rounded-md border px-3 py-2 transition-all',
                    blackWon
                      ? 'border-[var(--go-accent-border)] bg-[var(--go-accent-soft)] shadow-[0_0_16px_-8px_rgba(255,168,72,0.5)]'
                      : 'border-[var(--go-line)] bg-[var(--go-surface-2)]/65',
                  ].join(' ')}
                >
                  <span className="go-font-display truncate text-[11px] text-[var(--go-text-2)]">
                    ● {blackSeatLabel}
                  </span>
                  <span
                    className={[
                      'go-font-display shrink-0 font-bold tabular-nums',
                      blackWon
                        ? 'text-base text-[var(--go-accent-text)]'
                        : 'text-sm text-[var(--go-text-2)]',
                    ].join(' ')}
                  >
                    {formatScoreValue(animatedBlack)}
                  </span>
                </div>

                <div
                  className={[
                    'flex items-center justify-between gap-2 rounded-md border px-3 py-2 transition-all',
                    whiteWon
                      ? 'border-[var(--go-accent-border)] bg-[var(--go-accent-soft)] shadow-[0_0_16px_-8px_rgba(255,168,72,0.5)]'
                      : 'border-[var(--go-line)] bg-[var(--go-surface-2)]/65',
                  ].join(' ')}
                >
                  <span className="go-font-display truncate text-[11px] text-[var(--go-text-2)]">
                    ○ {whiteSeatLabel}
                  </span>
                  <span
                    className={[
                      'go-font-display shrink-0 font-bold tabular-nums',
                      whiteWon
                        ? 'text-base text-[var(--go-accent-text)]'
                        : 'text-sm text-[var(--go-text-2)]',
                    ].join(' ')}
                  >
                    {formatScoreValue(animatedWhite)}
                  </span>
                </div>
              </div>

              <p className="go-font-display text-center text-[10.5px] text-[var(--go-text-3)] tabular-nums">
                中国规则 · 贴 {score.komi} 目
                {score.bonus > 0 ? ` · 还子 ${score.bonus}` : ''}
                {score.deadCount > 0 ? ` · 死子 ${score.deadCount}` : ''}
              </p>
            </div>
          )}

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
        </div>
      )}
    </div>
  );
};
