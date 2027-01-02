/**
 * 错手渐进式反思试改悬牌（MistakeRetryCard）
 *
 * 与 BoardTacticalCard 保持一致的东方漆匣器物视觉体系：
 * - 0–2 遍有效错试：自主思考阶段，展示约亏目数与无剧透即时反馈
 * - 满 3 遍（3–6 遍）：自动展开「方向提示」琥珀锦囊（九宫区域 + 无坐标棋理意图）
 * - 改对态：翠玉贺印，闯关模式支持看正解 1–5 / 下一关（对弈模式改对直接落子继续）
 * - 思考期严格不放提前偷看提示/答案按钮
 */
import React from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowRight,
  CheckCircle2,
  Compass,
  Loader2,
  RotateCcw,
  X,
} from 'lucide-react';
import type { DrillSessionState, LiveMistakeSolvedBrief } from '../core/drillSession';
import {
  DIRECTION_HINT_THRESHOLD,
  type FullMistakeExplanation,
  REVEAL_ANSWER_THRESHOLD,
} from '../core/progressiveHint19';
import { resolveDrillSaiTone, SaiSpiritFigure } from './SaiSpiritFigure';
import { CornerFiligree } from './ui/GameModalShell';
import { YiLingSigilIcon } from './ui/GoIcons';
import { Button, IconButton } from './ui/TouchControls';

/** 共享的精炼破题解析块（服务于实战破题简析卡与错题本闯关答对态，避免“蒙对却不明白原因”） */
const MistakeExplanationBlock: React.FC<{
  explanation: FullMistakeExplanation;
  solvedCoord?: string;
  expectedCoord: string;
  chosenMoveNoteZh?: string;
}> = ({ explanation, solvedCoord, expectedCoord, chosenMoveNoteZh }) => {
  const { t } = useTranslation();
  const isAlternateGood = Boolean(solvedCoord && solvedCoord !== expectedCoord);
  const badLines = explanation.whyPlayedBadZh.slice(0, 2);
  const goodLines = explanation.whyBestGoodZh.slice(0, 2);

  return (
    <div className="space-y-2.5 rounded-lg border border-[var(--go-accent-border)]/40 bg-[var(--go-surface-2)]/65 px-3.5 py-3">
      {chosenMoveNoteZh && isAlternateGood && (
        <div className="space-y-1">
          <div className="text-sm font-bold text-[var(--go-badge-emerald-text)]">
            {t('drillCard.yourMoveHighlight', { coord: solvedCoord })}
          </div>
          <p className="text-[0.9375rem] leading-[1.6] text-[var(--go-text-1)]/92 [text-wrap:pretty]">
            {chosenMoveNoteZh}
          </p>
        </div>
      )}

      {goodLines.length > 0 && (
        <div
          className={[
            'space-y-1',
            chosenMoveNoteZh && isAlternateGood ? 'border-t border-[var(--go-line)] pt-2' : '',
          ].join(' ')}
        >
          <div className="text-sm font-bold text-[var(--go-badge-emerald-text)]">
            {isAlternateGood
              ? t('drillCard.saiFirstChoice', { coord: expectedCoord })
              : t('drillCard.goodPoints')}
          </div>
          <ul className="list-disc space-y-1 pl-4 text-[0.9375rem] leading-[1.6] text-[var(--go-text-1)]/92 [text-wrap:pretty]">
            {goodLines.map((line, i) => (
              <li key={`good-${i}`}>{line}</li>
            ))}
          </ul>
        </div>
      )}

      {badLines.length > 0 && (
        <div className="space-y-1 border-t border-[var(--go-line)] pt-2">
          <div className="text-sm font-bold text-[var(--go-badge-rose-text)]">
            {t('drillCard.whyOriginalBad')}
          </div>
          <ul className="list-disc space-y-1 pl-4 text-[0.9375rem] leading-[1.6] text-[var(--go-text-1)]/92 [text-wrap:pretty]">
            {badLines.map((line, i) => (
              <li key={`bad-${i}`}>{line}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="rounded-r-md border-l-[3px] border-[var(--go-accent)] bg-[var(--go-accent-soft)] py-2 pr-3 pl-3 text-sm leading-[1.6] font-medium text-[var(--go-accent-text)] [text-wrap:pretty]">
        <span className="font-bold">{t('drillCard.takeaway')}</span>
        {explanation.takeawayZh}
      </div>
    </div>
  );
};

export interface MistakeRetryCardProps {
  drillState: DrillSessionState;
  unsolvedMistakeCount: number;
  hasNextDrill: boolean;
  playerDisplayName?: string;
  onKeepOriginalLiveMove?: () => void;
  onViewSolution?: () => void;
  onRetryDrill?: () => void;
  onNextDrill?: () => void;
}

export const MistakeRetryCard: React.FC<MistakeRetryCardProps> = ({
  drillState,
  unsolvedMistakeCount,
  hasNextDrill,
  playerDisplayName,
  onKeepOriginalLiveMove,
  onViewSolution,
  onRetryDrill,
  onNextDrill,
}) => {
  const { t } = useTranslation();
  const addressedName = (playerDisplayName ?? '').trim() || t('common.characters.hikaruShort');
  const isLive = drillState.mode === 'live_mistake';
  const isSolved = drillState.status === 'solved';
  const isRevealed = drillState.status === 'revealed';
  const wrongCount = drillState.wrongAttemptCount;
  const hintUnlocked = !isSolved && !isRevealed && wrongCount >= DIRECTION_HINT_THRESHOLD;
  const remainForHint = Math.max(0, DIRECTION_HINT_THRESHOLD - wrongCount);
  const remainForReveal = Math.max(0, REVEAL_ANSWER_THRESHOLD - wrongCount);
  const moverLabel =
    drillState.mover === 'black' ? t('common.blackStone') : t('common.whiteStone');

  const stageLabel = isRevealed
    ? t('drillCard.stageRevealed', { coord: drillState.expectedCoord })
    : hintUnlocked
      ? t('drillCard.stageHint', { remain: remainForReveal })
      : t('drillCard.stageThink', { remain: remainForHint });

  const cardTitle = isLive
    ? t('drillCard.titleLive', { n: drillState.mistakeMoveNum })
    : t('drillCard.titleDrill', { n: drillState.mistakeMoveNum });

  return (
    <aside
      role="region"
      aria-label={cardTitle}
      className="go-lacquer-frame go-modal-unfold relative flex w-full max-w-[440px] flex-col gap-2.5 overflow-hidden rounded-lg p-4 text-[var(--go-text-1)] lg:max-h-full lg:min-h-0 lg:w-full lg:max-w-none lg:shrink-0"
    >
      <CornerFiligree />

      {/* 顶栏：方印 + 标题 + 约亏目数徽章（绝不含正解坐标） */}
      <div className="relative flex shrink-0 items-center justify-between gap-2 pb-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={`${isSolved ? 'go-seal-jade' : isRevealed ? 'go-seal-gold' : isLive ? 'go-seal' : 'go-seal-gold'} shrink-0 px-2 py-0.5 text-xs font-bold`}
          >
            {isSolved
              ? t('drillCard.sealSolved')
              : isRevealed
                ? t('drillCard.sealRevealed')
                : isLive
                  ? t('drillCard.sealLive')
                  : t('drillCard.sealDrill')}
          </span>
          <h3 className="go-font-display truncate text-base font-bold text-[var(--go-text-1)]">
            {cardTitle}
          </h3>
        </div>
        {!isSolved && !isRevealed && (drillState.gradeLabelZh || (drillState.ptLoss && drillState.ptLoss >= 1)) && (
          <span className="shrink-0 rounded-full bg-rose-500/18 px-2.5 py-0.5 text-xs font-semibold text-[var(--go-badge-rose-text)] ring-1 ring-rose-500/35 tabular-nums">
            {drillState.gradeLabelZh ?? t('grades.mistake')}
            {drillState.ptLoss && drillState.ptLoss >= 1
              ? ` -${t('common.pts', { n: drillState.ptLoss.toFixed(1) })}`
              : ''}
          </span>
        )}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute right-0 bottom-0 left-0 h-px"
          style={{
            background: 'linear-gradient(90deg, var(--go-accent-border) 0%, transparent 100%)',
          }}
        />
      </div>

      <div className="flex min-h-0 max-h-[46dvh] flex-1 flex-col gap-3 overflow-y-auto pr-0.5 lg:max-h-none">
      {/* 窄屏卡片顶部漫画特写横幅（桌面端由右栏全高佐为大背景承载，零重复） */}
      <div className="lg:hidden">
        <SaiSpiritFigure variant="mobile_banner" tone={resolveDrillSaiTone(drillState)} />
      </div>

      {/* 7 步渐进式尝试刻度条（前 3 格自主思考，后 4 格方向提示，满 7 格揭晓解析；答对态隐藏避免重复） */}
      {!isSolved && (
        <div className="space-y-2 rounded-md border border-[var(--go-line)] bg-[var(--go-surface-2)]/60 px-3.5 py-2.5">
          <div className="flex items-center justify-between gap-2 text-sm">
            <span className="go-font-display font-semibold text-[var(--go-text-2)]">
              {stageLabel}
            </span>
            {!isRevealed && (
              <span className="shrink-0 font-mono text-xs text-[var(--go-text-3)] tabular-nums">
                {wrongCount}/{REVEAL_ANSWER_THRESHOLD}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5" aria-hidden="true">
            {Array.from({ length: REVEAL_ANSWER_THRESHOLD }, (_, i) => {
              const stepIdx = i + 1;
              const filled = stepIdx <= wrongCount;
              const isHintGate = stepIdx === DIRECTION_HINT_THRESHOLD;
              return (
                <span
                  key={stepIdx}
                  className={[
                    'h-1.5 flex-1 rounded-full transition-colors duration-200',
                    filled
                      ? stepIdx >= DIRECTION_HINT_THRESHOLD
                        ? 'bg-amber-400'
                        : 'bg-rose-400/85'
                      : isHintGate
                        ? 'bg-amber-400/30 ring-1 ring-amber-400/45'
                        : 'bg-[var(--go-surface-3)]',
                  ].join(' ')}
                />
              );
            })}
          </div>
        </div>
      )}

      {/* 满 3 遍解锁的方向提示锦囊（严格零坐标剧透） */}
      {hintUnlocked && drillState.directionHint && (
        <div className="rounded-lg border border-[var(--go-accent-border)] bg-[var(--go-accent-soft)] px-3.5 py-3 text-[0.9375rem] leading-[1.65]">
          <div className="mb-1 flex items-center gap-1.5 text-sm font-bold text-[var(--go-accent-text)]">
            <Compass className="h-4 w-4 shrink-0" />
            <span className="go-font-display">
              {t('drillCard.hintTitle', { region: drillState.directionHint.regionZh })}
            </span>
          </div>
          <p className="font-semibold text-[var(--go-text-1)] [text-wrap:pretty]">
            {drillState.directionHint.headlineZh}
          </p>
          <p className="mt-1 text-[var(--go-text-2)] [text-wrap:pretty]">
            {drillState.directionHint.detailZh}
          </p>
        </div>
      )}

      {/* 答对态 / 试改即时反馈 */}
      {isSolved ? (
        <div className="space-y-2.5">
          <div className="space-y-2 rounded-lg border border-emerald-500/35 bg-emerald-500/12 px-3.5 py-3 text-[0.9375rem] leading-[1.65] text-[var(--go-text-1)]">
            <div className="flex items-start gap-2">
              <CheckCircle2 className="mt-1 h-4 w-4 shrink-0 text-emerald-400" />
              <div className="min-w-0 flex-1">
                <p
                  data-feedback-redact={playerDisplayName?.trim() ? 'true' : undefined}
                  className="font-semibold text-[var(--go-badge-emerald-text)] [text-wrap:pretty]"
                >
                  {drillState.feedback ??
                    t('drillCard.solvedFallback', { coord: drillState.solvedCoord })}
                </p>
                {drillState.solvedQuality === 'good' &&
                  drillState.solvedCoord !== drillState.expectedCoord && (
                    <p
                      data-feedback-redact={playerDisplayName?.trim() ? 'true' : undefined}
                      className="mt-1 text-sm text-[var(--go-text-2)]"
                    >
                      {t('drillCard.solvedAltNote', {
                        name: addressedName,
                        coord: drillState.expectedCoord,
                      })}
                    </p>
                  )}
              </div>
            </div>
          </div>
          {drillState.explanation && (
            <MistakeExplanationBlock
              explanation={drillState.explanation}
              solvedCoord={drillState.solvedCoord}
              expectedCoord={drillState.expectedCoord}
              chosenMoveNoteZh={drillState.solvedMoveNoteZh}
            />
          )}
        </div>
      ) : (
        <div className="rounded-lg border border-[var(--go-line)] bg-[var(--go-surface-2)]/70 px-3.5 py-3 text-[0.9375rem] leading-[1.65] text-[var(--go-text-1)] [text-wrap:pretty]">
          {drillState.evaluatingAttempt ? (
            <span className="inline-flex items-center gap-2 text-[var(--go-text-2)]">
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[var(--go-accent)]" />
              <span>{t('drillCard.evaluating')}</span>
            </span>
          ) : drillState.feedback ? (
            <span data-feedback-redact={playerDisplayName?.trim() ? 'true' : undefined}>
              {drillState.feedback}
            </span>
          ) : (
            <span
              data-feedback-redact={playerDisplayName?.trim() ? 'true' : undefined}
              className="text-[var(--go-text-2)]"
            >
              {drillState.playedCoord
                ? t('drillCard.promptPlayed', {
                    name: addressedName,
                    coord: drillState.playedCoord,
                    mover: moverLabel,
                  })
                : t('drillCard.promptNoPlayed', {
                    name: addressedName,
                    mover: moverLabel,
                  })}
            </span>
          )}
        </div>
      )}

      {/* 已试错点位紧凑胶囊记录 */}
      {!isSolved && !isRevealed && drillState.triedCoords.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 px-0.5">
          <span className="text-xs text-[var(--go-text-3)]">{t('drillCard.triedLabel')}</span>
          {drillState.triedCoords.map((c) => (
            <span
              key={c}
              className="rounded bg-[var(--go-surface-2)] px-2 py-0.5 font-mono text-xs text-[var(--go-text-2)] ring-1 ring-[var(--go-line)]"
            >
              {c}
            </span>
          ))}
        </div>
      )}

      </div>

      {/* 底部动作栏（思考期严格不放提前偷看提示或答案的按钮） */}
      {((isSolved && !isLive) || isRevealed || isLive) && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-[var(--go-line)] pt-2.5">
          {isSolved && !isLive ? (
            <>
              {onViewSolution && (
                <Button variant="primary" size="sm" onClick={onViewSolution} className="gap-1">
                  <YiLingSigilIcon className="h-3.5 w-3.5 shrink-0" />
                  <span>{t('drillCard.viewSolution')}</span>
                </Button>
              )}
              {onRetryDrill && (
                <Button variant="secondary" size="sm" onClick={onRetryDrill} className="gap-1">
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>{t('drillCard.retry')}</span>
                </Button>
              )}
              {hasNextDrill && onNextDrill && (
                <Button variant="emerald" size="sm" onClick={onNextDrill} className="ml-auto gap-1">
                  <span>{t('drillCard.nextDrill', { n: unsolvedMistakeCount })}</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              )}
            </>
          ) : isRevealed ? (
            <>
              {onViewSolution && (
                <Button variant="primary" size="sm" onClick={onViewSolution} className="gap-1">
                  <YiLingSigilIcon className="h-3.5 w-3.5 shrink-0" />
                  <span>{t('drillCard.viewSolution')}</span>
                </Button>
              )}
              {onRetryDrill && (
                <Button variant="secondary" size="sm" onClick={onRetryDrill} className="gap-1">
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>{t('drillCard.retry')}</span>
                </Button>
              )}
              {isLive
                ? onKeepOriginalLiveMove && (
                    <Button variant="ghost" size="sm" onClick={onKeepOriginalLiveMove} className="ml-auto">
                      {t('drillCard.keepOriginal')}
                    </Button>
                  )
                : hasNextDrill &&
                  onNextDrill && (
                    <Button variant="emerald" size="sm" onClick={onNextDrill} className="ml-auto gap-1">
                      <span>{t('drillCard.nextDrill', { n: unsolvedMistakeCount })}</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Button>
                  )}
            </>
          ) : (
            onKeepOriginalLiveMove && (
              <Button
                variant="secondary"
                size="sm"
                onClick={onKeepOriginalLiveMove}
                className="w-full"
              >
                {t('drillCard.keepOriginal')}
              </Button>
            )
          )}
        </div>
      )}
    </aside>
  );
};

export interface MistakeSolvedBriefCardProps {
  brief: LiveMistakeSolvedBrief;
  onAskCoachDetail?: () => void;
  onClose: () => void;
}

/**
 * 实战试改答对后的右侧栏「破题简析卡」：
 * 取代遮挡棋盘底边的瞬时 toast，原地保留在右侧栏讲透「为何对 / 原手为何亏」，
 * 不阻塞 AI 应手与继续对局，玩家落下自己下一手时自动收起交棒坐镇条。
 */
export const MistakeSolvedBriefCard: React.FC<MistakeSolvedBriefCardProps> = ({
  brief,
  onAskCoachDetail,
  onClose,
}) => {
  const { t } = useTranslation();
  const isAlternateGood = brief.solvedCoord !== brief.expectedCoord;
  const recoveredPts =
    brief.ptLoss !== undefined
      ? brief.quality === 'best'
        ? brief.ptLoss
        : brief.solvedPtLoss !== undefined
          ? Math.max(0, +(brief.ptLoss - brief.solvedPtLoss).toFixed(1))
          : undefined
      : undefined;
  const lossBadgeText =
    recoveredPts !== undefined && recoveredPts >= 1
      ? t('drillCard.briefRecovered', { pts: recoveredPts.toFixed(1) })
      : brief.ptLoss !== undefined && brief.ptLoss >= 1
        ? t('drillCard.briefOriginalLoss', { pts: brief.ptLoss.toFixed(1) })
        : null;

  return (
    <aside
      role="region"
      aria-live="polite"
      aria-label={t('drillCard.briefTitle', { n: brief.moveNum })}
      data-live-solved-brief="true"
      className="go-lacquer-frame go-modal-unfold relative flex w-full max-w-[440px] flex-col gap-2.5 overflow-hidden rounded-lg p-4 text-[var(--go-text-1)] lg:max-h-full lg:min-h-0 lg:w-full lg:max-w-none lg:shrink-0"
    >
      <CornerFiligree />

      {/* 顶栏：翠玉破题印 + 手数标题 + 挽回目数 + 显式关闭 */}
      <div className="relative flex shrink-0 items-center justify-between gap-2 pb-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="go-seal-jade shrink-0 px-2 py-0.5 text-xs font-bold">
            {t('drillCard.sealSolved')}
          </span>
          <h3 className="go-font-display truncate text-base font-bold text-[var(--go-text-1)]">
            {t('drillCard.briefTitle', { n: brief.moveNum })}
          </h3>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {lossBadgeText && (
            <span className="rounded-full bg-emerald-500/18 px-2.5 py-0.5 text-xs font-semibold text-[var(--go-badge-emerald-text)] ring-1 ring-emerald-500/35 tabular-nums">
              {lossBadgeText}
            </span>
          )}
          <IconButton size="sm" onClick={onClose} aria-label={t('drillCard.briefClose')}>
            <X className="h-3.5 w-3.5" />
          </IconButton>
        </div>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute right-0 bottom-0 left-0 h-px"
          style={{
            background: 'linear-gradient(90deg, var(--go-accent-border) 0%, transparent 100%)',
          }}
        />
      </div>

      <div className="flex min-h-0 max-h-[46dvh] flex-1 flex-col gap-2.5 overflow-y-auto pr-0.5 lg:max-h-none">
        {/* 窄屏顶部漫画特写（桌面端由右栏全高佐为 praise 大背景承载） */}
        <div className="lg:hidden">
          <SaiSpiritFigure variant="mobile_banner" tone="praise" />
        </div>

        {/* 翠玉贺词主块 */}
        <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/12 px-3.5 py-3 text-[0.9375rem] leading-[1.65] text-[var(--go-text-1)]">
          <div className="flex items-start gap-2">
            <CheckCircle2 className="mt-1 h-4 w-4 shrink-0 text-emerald-400" />
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-[var(--go-badge-emerald-text)] [text-wrap:pretty]">
                {brief.headlineZh}
              </p>
              {isAlternateGood && (
                <p className="mt-1 text-sm text-[var(--go-text-2)]">
                  {t('drillCard.briefAltNote', { coord: brief.expectedCoord })}
                </p>
              )}
            </div>
          </div>
        </div>

        {/* 原因与棋理解析 */}
        <MistakeExplanationBlock
          explanation={brief.explanation}
          solvedCoord={brief.solvedCoord}
          expectedCoord={brief.expectedCoord}
          chosenMoveNoteZh={brief.chosenMoveNoteZh}
        />
      </div>

      {/* 底部轻入口：继续深问 + 告知落下一手自动翻篇 */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[var(--go-line)] pt-2.5">
        {onAskCoachDetail && (
          <Button variant="secondary" size="sm" onClick={onAskCoachDetail} className="gap-1.5">
            <YiLingSigilIcon className="h-3.5 w-3.5 shrink-0" />
            <span>{t('drillCard.askCoach')}</span>
          </Button>
        )}
        <span className="ml-auto text-xs text-[var(--go-text-3)]">
          {t('drillCard.briefFooter')}
        </span>
      </div>
    </aside>
  );
};
