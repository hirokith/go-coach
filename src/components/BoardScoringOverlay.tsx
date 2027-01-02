/**
 * 终局胜负战报匾额与点目/形势判断卡（BoardScoringOverlay）
 *
 * - 双层描金乌木漆匣外框 + 四角古铜回纹榫卯 + 胜负氛围光晕；
 * - 点目态与人人对战：立体高光大云子徽章（实时跟随死子翻转黑白）+ 双色领地拉锯条 + 胜方描金席位；
 * - 人机终局态：行楷大印（胜 / 惜 / 悟 / 和）+ 定制情绪鼓励或安慰语；
 * - 去冗余：客观比分与唯一一行规则微注分离，告别重复贴目与公文腔。
 */
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  Award,
  Calculator,
  Check,
  CheckCircle2,
  Flame,
  MessageSquareWarning,
  Swords,
  X,
} from 'lucide-react';
import { formatStandardRankForLocale } from '../../shared/i18n';
import type { SettlementGrowthFeedback } from '../../shared/practiceGrowth';
import { isTerritoryRuleset } from '../../shared/rules';
import type { OpponentMode } from '../../shared/types';
import { formatAchievementProgressLabel } from '../core/achievementDisplay';
import { BLACK, type StoneNumColor, WHITE } from '../core/board19';
import type { PendingDoublePassRisk } from '../core/gameSessionHelpers';
import type { TerritoryJudgment19 } from '../engine/mcts19';
import { useAppLocale } from '../i18n';
import { CharacterAvatar } from './CharacterAvatar';
import { CornerFiligree } from './ui/GameModalShell';
import { YiLingSigilIcon } from './ui/GoIcons';
import { Button, IconButton } from './ui/TouchControls';

import type { ScoringBreakdown } from '../core/scoringTypes';
export type { ScoringBreakdown };

export interface BoardScoringOverlayProps {
  mode: 'judgment' | 'confirming' | 'finished';
  opponentMode?: OpponentMode;
  playerNumColor: StoneNumColor;
  playerDisplayName?: string;
  playerAvatarUrl?: string | null;
  headlineZh: string;
  sublineZh?: string;
  winner?: StoneNumColor | 0;
  resultCode?: string;
  resultMarginAbs?: number | null;
  score?: ScoringBreakdown | null;
  judgment?: TerritoryJudgment19 | null;
  judgmentLoading?: boolean;
  canEnterCounting?: boolean;
  growthFeedback?: SettlementGrowthFeedback | null;
  doublePassRisk?: PendingDoublePassRisk | null;
  onEnterCounting?: () => void;
  onConfirmScore?: () => void;
  onCancelConfirm?: () => void;
  onRequestGameSummary?: () => void;
  onStartNewGame?: () => void;
  onOpenFeedback?: () => void;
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

function formatScoreValue(val: number, target: number): string {
  return Number.isInteger(target) ? String(Math.round(val)) : val.toFixed(1);
}

/** 立体云子徽章（用于点目领先态与人人手谈终局，点击死子时实时翻转黑白） */
const WinnerStoneBadge: React.FC<{
  winnerColor: StoneNumColor | 0;
}> = ({ winnerColor }) => {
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
    </div>
  );
};

export const BoardScoringOverlay: React.FC<BoardScoringOverlayProps> = ({
  mode,
  opponentMode = 'ai',
  playerNumColor,
  playerDisplayName,
  playerAvatarUrl,
  headlineZh,
  sublineZh,
  winner,
  resultCode,
  resultMarginAbs,
  score,
  judgment,
  judgmentLoading = false,
  canEnterCounting = false,
  growthFeedback = null,
  doublePassRisk = null,
  onEnterCounting,
  onConfirmScore,
  onCancelConfirm,
  onRequestGameSummary,
  onStartNewGame,
  onOpenFeedback,
  onClose,
}) => {
  const { t } = useTranslation();
  const locale = useAppLocale();
  const winnerColor: StoneNumColor | 0 =
    winner !== undefined
      ? winner
      : score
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
  const isResignResult = Boolean(resultCode && /^[BW]\+R(?:esign)?$/i.test(resultCode.trim()));
  const parsedReMargin = (() => {
    if (isResignResult) return null;
    if (resultMarginAbs !== undefined && resultMarginAbs !== null) {
      return Math.abs(resultMarginAbs);
    }
    if (resultCode) {
      const trimmed = resultCode.trim();
      if (trimmed === '0') return 0;
      const m = /^[BW]\+([0-9]+(?:\.[0-9]+)?)$/i.exec(trimmed);
      if (m) return Number(m[1]);
    }
    return null;
  })();
  const marginVal =
    mode === 'finished' && parsedReMargin !== null
      ? parsedReMargin
      : score
        ? Math.abs(score.margin)
        : null;
  const hasPointResult = marginVal !== null && !isResignResult;

  // 情绪化直觉主标题
  const heroTitleZh = (() => {
    const marginTxt = marginVal !== null ? t('common.pts', { n: marginVal }) : '';
    const winnerLabel = winnerColor === BLACK ? t('common.black') : t('common.white');
    if (isDraw) return t('scoring.drawHeadline');
    if (!isHumanVsAi) {
      if (mode === 'confirming') return t('scoring.twoPlayerLead', { winner: winnerLabel, margin: marginTxt });
      return hasPointResult
        ? t('scoring.twoPlayerWin', { winner: winnerLabel, margin: marginTxt })
        : t('scoring.twoPlayerResignWin', { winner: winnerLabel });
    }
    if (mode === 'confirming') {
      return isPlayerWin
        ? t('scoring.playerLeading', { margin: marginTxt })
        : t('scoring.playerTrailing', { margin: marginTxt });
    }
    if (isPlayerWin) {
      if (!hasPointResult) return t('scoring.playerWinResign');
      if (marginVal !== null && marginVal >= 25) return t('scoring.playerWinBig', { margin: marginTxt });
      if (marginVal !== null && marginVal <= 2.5) return t('scoring.playerWinClose', { margin: marginTxt });
      return t('scoring.playerWin', { margin: marginTxt });
    }
    if (!hasPointResult) return t('scoring.playerLossResign');
    if (marginVal !== null && marginVal <= 3.5) return t('scoring.playerLossClose', { margin: marginTxt });
    return t('scoring.playerLoss', { margin: marginTxt });
  })();

  // 精炼副文案：仅终局态展示佐为对学生的温润寄语
  const addressedName = (playerDisplayName ?? '').trim() || t('common.characters.hikaruShort');
  const moodSublineZh = (() => {
    if (mode !== 'finished') return null;
    if (isDraw) return t('scoring.moodDraw', { name: addressedName });
    if (!isHumanVsAi) return t('scoring.moodTwoPlayer');
    if (isPlayerWin) {
      if (marginVal !== null && marginVal >= 25) {
        return t('scoring.moodWinBig', { name: addressedName });
      }
      if (marginVal !== null && marginVal <= 2.5) {
        return t('scoring.moodWinClose', { name: addressedName });
      }
      return t('scoring.moodWin', { name: addressedName });
    }
    if (marginVal !== null && marginVal <= 3.5) {
      return t('scoring.moodLossClose', { name: addressedName });
    }
    return t('scoring.moodLoss', { name: addressedName });
  })();

  const isTerritory = isTerritoryRuleset(score?.ruleset);
  const headerMetaZh =
    mode === 'judgment'
      ? judgment
        ? judgment.moveNum > 0
          ? t('scoring.moveMeta', { n: judgment.moveNum })
          : t('scoring.openingBoard')
        : ''
      : score
        ? `${score.komi > 0 ? t('scoring.komiMeta', { komi: score.komi }) : t('scoring.noKomi')}${score.bonus > 0 ? ` · ${t('scoring.bonusMeta', { bonus: score.bonus })}` : ''}${score.ruleset ? ` · ${t(`common.rulesets.${score.ruleset}`)}` : ''}`
        : hasPointResult
          ? headlineZh
          : t('scoring.middlegameEnd');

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
    mode === 'judgment'
      ? t('scoring.dialogJudgment')
      : mode === 'confirming'
        ? t('scoring.dialogConfirm')
        : t('scoring.dialogResult');

  const lossStampChar =
    marginVal !== null && marginVal <= 3.5
      ? t('scoringStamps.lossClose')
      : t('scoringStamps.lossLearn');
  const stampTextSize = locale === 'en' ? 'text-sm tracking-wide font-sans font-extrabold' : 'text-4xl';

  const blackIsPlayer = playerNumColor === BLACK;
  const whiteIsPlayer = playerNumColor === WHITE;
  const humanSeatLabel = (playerDisplayName ?? '').trim() || t('common.characters.hikaru');
  const saiSeatLabel = t('common.characters.sai');
  const blackSeatLabel = isHumanVsAi
    ? blackIsPlayer
      ? humanSeatLabel
      : saiSeatLabel
    : t('scoring.blackSeat');
  const whiteSeatLabel = isHumanVsAi
    ? whiteIsPlayer
      ? humanSeatLabel
      : saiSeatLabel
    : t('scoring.whiteSeat');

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
              'shrink-0 px-2 py-0.5 text-xs font-bold',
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
            {mode === 'judgment'
              ? t('scoring.sealJudgment')
              : mode === 'confirming'
                ? t('scoring.sealConfirm')
                : t('scoring.sealResult')}
          </span>
          <span className="go-font-display truncate text-xs text-[var(--go-text-3)] tabular-nums">
            {headerMetaZh}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {onOpenFeedback && (mode === 'finished' || mode === 'confirming') && (
            <IconButton
              size="sm"
              data-feedback-exclude="true"
              onClick={onOpenFeedback}
              className="rounded-md text-[var(--go-text-3)] hover:text-[var(--go-text-1)]"
              title={t('nav.feedback')}
              aria-label={t('nav.feedback')}
            >
              <MessageSquareWarning className="h-3.5 w-3.5" />
            </IconButton>
          )}
          <IconButton
            size="sm"
            onClick={onClose}
            className="-mr-1 rounded-md text-[var(--go-text-3)] hover:text-[var(--go-text-1)]"
            title={t('common.close')}
            aria-label={t('common.close')}
          >
            <X className="h-3.5 w-3.5" />
          </IconButton>
        </div>
      </div>

      {mode === 'judgment' && judgment ? (
        <div className="relative mt-2.5">
          <div className="flex items-baseline justify-between gap-2">
            <p className="go-font-display text-base font-bold text-[var(--go-text-1)]">
              {headlineZh}
            </p>
            {judgmentLoading || judgment.fromEngine ? (
              <span className="go-seal-gold go-font-display shrink-0 rounded px-2 py-0.5 text-xs tabular-nums">
                {judgmentLoading
                  ? t('game.analyzing')
                  : `${t('scoring.blackShort')} ${judgment.blackWinratePct}%`}
              </span>
            ) : (
              <span
                className="go-font-display shrink-0 rounded border border-[var(--go-line)] bg-[var(--go-surface-2)] px-2 py-0.5 text-xs text-[var(--go-text-3)]"
                title={t('scoring.dialogJudgment')}
              >
                {t('scoring.roughEstimate')}
              </span>
            )}
          </div>

          <div className="mt-2.5 flex h-2.5 w-full overflow-hidden rounded-full border border-[var(--go-accent-border)] bg-[linear-gradient(180deg,#ffffff,#ddd5c5)] shadow-[inset_0_1px_3px_rgba(0,0,0,0.4)]">
            <div
              className="h-full bg-[linear-gradient(180deg,#3f3f46,#09090b)] transition-all duration-300"
              style={{ width: `${blackRatioPct.toFixed(1)}%` }}
            />
          </div>

          <div className="go-font-display mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-sm text-[var(--go-text-2)] tabular-nums">
            <span>
              ● {t('scoring.blackSeat')} {judgment.blackEst}
              <span className="text-[var(--go-text-3)]">
                {' '}({t('scoring.territoryScoreLabel')} {judgment.firmBlackTerritory})
              </span>
            </span>
            <span>
              ○ {t('scoring.whiteSeat')} {judgment.whiteEst}
              <span className="text-[var(--go-text-3)]">
                {' '}({t('scoring.territoryScoreLabel')} {judgment.firmWhiteTerritory})
              </span>
            </span>
          </div>

          <div className="mt-2.5 flex items-center justify-between gap-2 text-xs text-[var(--go-text-3)]">
            <span className="truncate">
              {sublineZh ??
                `${t('scoring.judgmentSubline', {
                  komi: judgment.komi,
                  bonus: judgment.bonus > 0 ? t('scoring.judgmentSublineBonus', { bonus: judgment.bonus }) : '',
                })}${judgment.ruleset ? ` · ${t(`common.rulesets.${judgment.ruleset}`)}` : ''}`}
            </span>
            {canEnterCounting && onEnterCounting && (
              <Button variant="secondary" size="sm" onClick={onEnterCounting} className="px-2.5 text-xs">
                <Calculator className="h-3.5 w-3.5 text-emerald-400" />
                <span>{t('scoring.judgmentManualCount')}</span>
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
                <span className={`go-seal-gold go-font-brush grid h-14 w-14 shrink-0 place-items-center rounded-md leading-none ${stampTextSize}`}>
                  {t('scoringStamps.draw')}
                </span>
              ) : isPlayerWin ? (
                <span className={`go-seal go-font-brush grid h-14 w-14 shrink-0 rotate-[-4deg] place-items-center rounded-md leading-none ring-2 ring-amber-300/60 shadow-[0_0_24px_-4px_rgba(239,68,68,0.62)] ${stampTextSize}`}>
                  {t('scoringStamps.win')}
                </span>
              ) : (
                <span className={`go-font-brush grid h-14 w-14 shrink-0 rotate-[-2deg] place-items-center rounded-md border-2 border-sky-300/45 bg-[linear-gradient(180deg,rgba(68,94,148,0.46),rgba(30,42,68,0.68))] leading-none text-sky-100 shadow-[inset_0_0_0_1px_rgba(224,242,254,0.18),0_6px_16px_-6px_rgba(0,0,0,0.65)] ${stampTextSize}`}>
                  {lossStampChar}
                </span>
              )
            ) : (
              <WinnerStoneBadge winnerColor={winnerColor} />
            )}

            <div className="min-w-0 flex-1">
              <p className="go-font-display text-lg leading-snug font-bold tracking-wide text-[var(--go-text-1)]">
                {heroTitleZh}
              </p>
              {moodSublineZh && (
                <p
                  data-feedback-redact={isHumanVsAi ? 'true' : undefined}
                  className={[
                    'mt-1 text-sm leading-relaxed',
                    isHumanVsAi && isPlayerWin
                      ? 'text-[var(--go-accent-text)]'
                      : 'text-[var(--go-text-2)]',
                  ].join(' ')}
                >
                  {moodSublineZh}
                </p>
              )}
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
                  <span
                    data-feedback-redact={isHumanVsAi && blackIsPlayer ? 'true' : undefined}
                    className="go-font-display flex min-w-0 items-center gap-1.5 truncate text-xs text-[var(--go-text-2)]"
                  >
                    {isHumanVsAi ? (
                      <CharacterAvatar
                        character={blackIsPlayer ? 'hikaru' : 'sai'}
                        size="xs"
                        stoneColor={BLACK}
                        customAvatarUrl={blackIsPlayer ? playerAvatarUrl : undefined}
                        customAlt={blackIsPlayer ? humanSeatLabel : undefined}
                        decorative
                      />
                    ) : (
                      <span>●</span>
                    )}
                    <span className="truncate">{blackSeatLabel}</span>
                  </span>
                  <span
                    className={[
                      'go-font-display shrink-0 font-bold tabular-nums',
                      blackWon
                        ? 'text-base text-[var(--go-accent-text)]'
                        : 'text-sm text-[var(--go-text-2)]',
                    ].join(' ')}
                  >
                    {formatScoreValue(animatedBlack, score.black)}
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
                  <span
                    data-feedback-redact={isHumanVsAi && whiteIsPlayer ? 'true' : undefined}
                    className="go-font-display flex min-w-0 items-center gap-1.5 truncate text-xs text-[var(--go-text-2)]"
                  >
                    {isHumanVsAi ? (
                      <CharacterAvatar
                        character={whiteIsPlayer ? 'hikaru' : 'sai'}
                        size="xs"
                        stoneColor={WHITE}
                        customAvatarUrl={whiteIsPlayer ? playerAvatarUrl : undefined}
                        customAlt={whiteIsPlayer ? humanSeatLabel : undefined}
                        decorative
                      />
                    ) : (
                      <span>○</span>
                    )}
                    <span className="truncate">{whiteSeatLabel}</span>
                  </span>
                  <span
                    className={[
                      'go-font-display shrink-0 font-bold tabular-nums',
                      whiteWon
                        ? 'text-base text-[var(--go-accent-text)]'
                        : 'text-sm text-[var(--go-text-2)]',
                    ].join(' ')}
                  >
                    {formatScoreValue(animatedWhite, score.white)}
                  </span>
                </div>
              </div>
            </div>
          )}

          {score && isTerritory && (
            <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-md border border-[var(--go-line)] bg-[var(--go-surface-2)]/50 px-3 py-1.5 text-[11px] text-[var(--go-text-3)] tabular-nums">
              <span>
                {t('scoring.blackSeat')}: {t('scoring.territoryScoreLabel')} {score.blackTerritory ?? 0} ·{' '}
                {t('scoring.capturesLabel')} {score.blackCaptures ?? 0} · {t('scoring.deadStonesLabel')}{' '}
                {score.deadWhite ?? 0}
              </span>
              <span>
                {t('scoring.whiteSeat')}: {t('scoring.territoryScoreLabel')} {score.whiteTerritory ?? 0} ·{' '}
                {t('scoring.capturesLabel')} {score.whiteCaptures ?? 0} · {t('scoring.deadStonesLabel')}{' '}
                {score.deadBlack ?? 0} · {t('scoring.komiLabel')} {score.komi}
              </span>
              {score.captureHistoryIncomplete && (
                <span className="w-full text-[var(--go-accent-text)]">
                  {t('scoring.captureIncompleteNote')}
                </span>
              )}
            </div>
          )}

          {mode === 'finished' && isHumanVsAi && growthFeedback && (
            <div
              data-testid="settlement-growth-feedback"
              className="mt-3 space-y-2 rounded-md border border-[var(--go-accent-border)]/45 bg-[var(--go-surface-2)]/75 px-3 py-2.5 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="go-font-display inline-flex items-center gap-1.5 font-bold text-[var(--go-text-1)]">
                  {growthFeedback.qualifiedPractice ? (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  ) : (
                    <Flame className="h-3.5 w-3.5 shrink-0 text-[var(--go-accent)]" />
                  )}
                  <span>{t('growth.settlementTitle')}</span>
                </span>
                {growthFeedback.rankStep === 'up' && (
                  <span className="go-seal-gold go-font-display rounded px-1.5 py-0.5 text-[11px] font-bold">
                    {t('growth.settlementRankUp', {
                      rank: formatStandardRankForLocale(growthFeedback.nextKyu, locale),
                    })}
                  </span>
                )}
                {growthFeedback.rankStep === 'down' && (
                  <span className="go-font-display rounded border border-[var(--go-line-strong)] bg-[var(--go-surface-3)] px-1.5 py-0.5 text-[11px] text-[var(--go-text-2)]">
                    {t('growth.settlementRankDown', {
                      rank: formatStandardRankForLocale(growthFeedback.nextKyu, locale),
                    })}
                  </span>
                )}
              </div>

              {growthFeedback.qualifiedPractice ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="go-font-display inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 font-semibold text-emerald-300">
                    <Check className="h-3 w-3" />
                    {growthFeedback.dailyGoalCompletedNow
                      ? t('growth.settlementDailyDoneNow')
                      : t('growth.settlementDailyProgress', {
                          count: growthFeedback.todayPracticeCount,
                        })}
                  </span>
                  {growthFeedback.currentStreakDays > 0 && (
                    <span className="go-font-display inline-flex items-center gap-1 rounded-full border border-[var(--go-accent-border)]/50 bg-[var(--go-accent-soft)] px-2 py-0.5 font-semibold text-[var(--go-accent-text)] tabular-nums">
                      <Flame className="h-3 w-3" />
                      {t('growth.streakActive', { days: growthFeedback.currentStreakDays })}
                    </span>
                  )}
                </div>
              ) : (
                <p className="leading-relaxed text-[var(--go-text-3)]">
                  {t('growth.settlementShortGameNote', {
                    moves: growthFeedback.moveCount,
                    minMoves: growthFeedback.minMovesRequired,
                  })}
                </p>
              )}

              {!isPlayerWin && !isDraw && (
                <p className="leading-relaxed text-[var(--go-text-2)]">
                  {t('growth.settlementLossKeepGoing')}
                </p>
              )}

              {growthFeedback.newlyUnlockedIds.length > 0 && (
                <div
                  data-testid="settlement-new-achievements"
                  className="rounded border border-[var(--go-accent-border)]/65 bg-[var(--go-accent-soft)]/80 px-2.5 py-2"
                >
                  <div className="go-font-display flex items-center gap-1 font-bold text-[var(--go-accent-text)]">
                    <Award className="h-3.5 w-3.5 shrink-0" />
                    <span>{t('growth.settlementUnlockedTitle')}</span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {growthFeedback.newlyUnlockedIds.map((sealId) => (
                      <span
                        key={sealId}
                        className="go-font-display inline-flex items-center gap-1 rounded border border-[var(--go-accent-border)] bg-[var(--go-surface-1)]/80 px-2 py-0.5 font-semibold text-[var(--go-text-1)]"
                      >
                        <span className="go-seal px-1 py-0 text-[10px] font-bold">
                          {t(`growth.seals.${sealId}.seal`)}
                        </span>
                        <span>{t(`growth.seals.${sealId}.title`)}</span>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {growthFeedback.nextAchievement && (
                <div className="space-y-1 pt-0.5">
                  <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--go-text-3)] tabular-nums">
                    <span className="truncate">
                      {t('growth.settlementNextSeal', {
                        title: t(`growth.seals.${growthFeedback.nextAchievement.id}.title`),
                        progress: formatAchievementProgressLabel(growthFeedback.nextAchievement, t),
                      })}
                    </span>
                    <span className="shrink-0 font-semibold text-[var(--go-text-2)]">
                      {growthFeedback.nextAchievement.progressPct}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/30">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${growthFeedback.nextAchievement.progressPct}%`,
                        background: 'linear-gradient(90deg, #ff7a18 0%, #ffd07a 100%)',
                      }}
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {mode === 'confirming' ? (
            <>
              {doublePassRisk && (
                <div
                  role="alert"
                  data-testid="double-pass-risk-warning"
                  className="mt-3 flex items-start gap-2 rounded-md border border-amber-400/50 bg-amber-500/12 px-3 py-2.5 text-xs text-amber-100"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                  <div className="min-w-0 space-y-1">
                    <p className="go-font-display font-bold text-amber-200">
                      {t('scoring.doublePassRiskTitle')}
                    </p>
                    <p className="leading-relaxed text-amber-100/90">
                      {(doublePassRisk.hasMajorUnclosedArea ?? doublePassRisk.unassignedPoints > 0) &&
                      doublePassRisk.unassignedPoints > 0
                        ? t('scoring.doublePassRiskDesc', {
                            unassigned: doublePassRisk.unassignedPoints,
                            largest: doublePassRisk.largestUnassignedRegion,
                          })
                        : doublePassRisk.unsettledChainCount > 0
                          ? t('scoring.doublePassRiskChainsDesc', {
                              chains: doublePassRisk.unsettledChainCount,
                            })
                          : t('scoring.doublePassRiskAtariDesc')}
                    </p>
                  </div>
                </div>
              )}
              <div className="mt-3.5 flex flex-wrap items-center justify-end gap-2">
                {doublePassRisk ? (
                  <>
                    <Button variant="emerald" size="sm" onClick={onCancelConfirm}>
                      {t('scoring.doublePassContinueBtn')}
                    </Button>
                    <Button variant="secondary" size="sm" onClick={onConfirmScore}>
                      <Check className="h-3.5 w-3.5" />
                      <span>{t('scoring.doublePassSettleAnywayBtn')}</span>
                    </Button>
                  </>
                ) : (
                  <>
                    <Button variant="secondary" size="sm" onClick={onCancelConfirm}>
                      {t('scoring.cancelBtn')}
                    </Button>
                    <Button variant="emerald" size="sm" onClick={onConfirmScore}>
                      <Check className="h-3.5 w-3.5" />
                      <span>{t('scoring.confirmBtn')}</span>
                    </Button>
                  </>
                )}
              </div>
            </>
          ) : (
            <div className="mt-3.5 flex flex-wrap items-center justify-end gap-2">
              <Button variant="secondary" size="sm" onClick={onClose}>
                {t('scoring.hideOverlay')}
              </Button>
              {onStartNewGame && (
                <Button variant="emerald" size="sm" onClick={onStartNewGame}>
                  <Swords className="h-3.5 w-3.5 shrink-0" />
                  <span>{t('scoring.newGameBtn')}</span>
                </Button>
              )}
              {onRequestGameSummary && (
                <Button variant="primary" size="sm" onClick={onRequestGameSummary}>
                  <YiLingSigilIcon className="h-3.5 w-3.5 shrink-0" />
                  <span>{t('scoring.reviewBtn')}</span>
                </Button>
              )}
            </div>
          )}
          <span className="sr-only" data-locale={locale} />
        </div>
      )}
    </div>
  );
};
