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
import {
  ArrowRight,
  CheckCircle2,
  Compass,
  Loader2,
  RotateCcw,
} from 'lucide-react';
import type { DrillSessionState } from '../core/drillSession';
import {
  DIRECTION_HINT_THRESHOLD,
  REVEAL_ANSWER_THRESHOLD,
} from '../core/progressiveHint19';
import { resolveDrillSaiTone, SaiSpiritFigure } from './SaiSpiritFigure';
import { CornerFiligree } from './ui/GameModalShell';
import { YiLingSigilIcon } from './ui/GoIcons';
import { Button } from './ui/TouchControls';

export interface MistakeRetryCardProps {
  drillState: DrillSessionState;
  unsolvedMistakeCount: number;
  hasNextDrill: boolean;
  onKeepOriginalLiveMove?: () => void;
  onViewSolution?: () => void;
  onRetryDrill?: () => void;
  onNextDrill?: () => void;
}

export const MistakeRetryCard: React.FC<MistakeRetryCardProps> = ({
  drillState,
  unsolvedMistakeCount,
  hasNextDrill,
  onKeepOriginalLiveMove,
  onViewSolution,
  onRetryDrill,
  onNextDrill,
}) => {
  const isLive = drillState.mode === 'live_mistake';
  const isSolved = drillState.status === 'solved';
  const isRevealed = drillState.status === 'revealed';
  const wrongCount = drillState.wrongAttemptCount;
  const hintUnlocked = !isSolved && !isRevealed && wrongCount >= DIRECTION_HINT_THRESHOLD;
  const remainForHint = Math.max(0, DIRECTION_HINT_THRESHOLD - wrongCount);
  const remainForReveal = Math.max(0, REVEAL_ANSWER_THRESHOLD - wrongCount);
  const moverZh = drillState.mover === 'black' ? '黑' : '白';

  const stageLabel = isRevealed
    ? `已揭晓正解 ${drillState.expectedCoord}`
    : hintUnlocked
      ? `方向提示已开启 · 再试 ${remainForReveal} 遍揭晓解析`
      : `自主思考 · 再试 ${remainForHint} 遍解锁方向提示`;

  return (
    <aside
      role="region"
      aria-label={`第 ${drillState.mistakeMoveNum} 手失误反思`}
      className="go-lacquer-frame go-modal-unfold relative flex w-full max-w-[440px] flex-col gap-2.5 overflow-hidden rounded-lg p-4 text-[var(--go-text-1)] lg:max-h-full lg:min-h-0 lg:w-full lg:max-w-none lg:shrink-0"
    >
      <CornerFiligree />

      {/* 顶栏：方印 + 标题 + 约亏目数徽章（绝不含正解坐标） */}
      <div className="relative flex shrink-0 items-center justify-between gap-2 pb-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={`${isSolved ? 'go-seal-jade' : isRevealed ? 'go-seal-gold' : isLive ? 'go-seal' : 'go-seal-gold'} shrink-0 px-2 py-0.5 text-xs font-bold`}
          >
            {isSolved ? '破题' : isRevealed ? '揭晓' : isLive ? '警策' : '破局'}
          </span>
          <h3 className="go-font-display truncate text-base font-bold text-[var(--go-text-1)]">
            第 {drillState.mistakeMoveNum} 手 · {isLive ? '失误反思' : '错题闯关'}
          </h3>
        </div>
        {!isSolved && !isRevealed && (drillState.gradeLabelZh || (drillState.ptLoss && drillState.ptLoss >= 1)) && (
          <span className="shrink-0 rounded-full bg-rose-500/18 px-2.5 py-0.5 text-xs font-semibold text-[var(--go-badge-rose-text)] ring-1 ring-rose-500/35 tabular-nums">
            {drillState.gradeLabelZh ?? '失误'}
            {drillState.ptLoss && drillState.ptLoss >= 1 ? ` -${drillState.ptLoss.toFixed(1)}目` : ''}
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
              佐为指点 · 方向提示 · {drillState.directionHint.regionZh}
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
        <div className="space-y-2 rounded-lg border border-emerald-500/35 bg-emerald-500/12 px-3.5 py-3 text-[0.9375rem] leading-[1.65] text-[var(--go-text-1)]">
          <div className="flex items-start gap-2">
            <CheckCircle2 className="mt-1 h-4 w-4 shrink-0 text-emerald-400" />
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-[var(--go-badge-emerald-text)] [text-wrap:pretty]">
                {drillState.feedback ?? `改对了！${drillState.solvedCoord} 是好手`}
              </p>
              {drillState.solvedQuality === 'good' &&
                drillState.solvedCoord !== drillState.expectedCoord && (
                  <p className="mt-1 text-sm text-[var(--go-text-2)]">
                    小光，这一手也很稳健（佐为一选是{' '}
                    <span className="font-mono font-bold text-[var(--go-text-1)]">
                      {drillState.expectedCoord}
                    </span>
                    ，可按需对比两手区别）。
                  </p>
                )}
            </div>
          </div>
        </div>
      ) : (
        <div className="rounded-lg border border-[var(--go-line)] bg-[var(--go-surface-2)]/70 px-3.5 py-3 text-[0.9375rem] leading-[1.65] text-[var(--go-text-1)] [text-wrap:pretty]">
          {drillState.evaluatingAttempt ? (
            <span className="inline-flex items-center gap-2 text-[var(--go-text-2)]">
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[var(--go-accent)]" />
              <span>佐为正在审视这一手…</span>
            </span>
          ) : drillState.feedback ? (
            <span>{drillState.feedback}</span>
          ) : (
            <span className="text-[var(--go-text-2)]">
              {drillState.playedCoord
                ? `小光，刚才 ${drillState.playedCoord} 略显吃亏。先静心观察全盘，为${moverZh}棋重找一步更好的着法（不限于一选）。`
                : `小光，请静心观察全盘，为${moverZh}棋寻找一步更好的着法（不限于一选）。`}
            </span>
          )}
        </div>
      )}

      {/* 已试错点位紧凑胶囊记录 */}
      {!isSolved && !isRevealed && drillState.triedCoords.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 px-0.5">
          <span className="text-xs text-[var(--go-text-3)]">已试：</span>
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
                  <span>正解 1–5</span>
                </Button>
              )}
              {onRetryDrill && (
                <Button variant="secondary" size="sm" onClick={onRetryDrill} className="gap-1">
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>重做</span>
                </Button>
              )}
              {hasNextDrill && onNextDrill && (
                <Button variant="emerald" size="sm" onClick={onNextDrill} className="ml-auto gap-1">
                  <span>下一关 ({unsolvedMistakeCount})</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              )}
            </>
          ) : isRevealed ? (
            <>
              {onViewSolution && (
                <Button variant="primary" size="sm" onClick={onViewSolution} className="gap-1">
                  <YiLingSigilIcon className="h-3.5 w-3.5 shrink-0" />
                  <span>正解 1–5</span>
                </Button>
              )}
              {onRetryDrill && (
                <Button variant="secondary" size="sm" onClick={onRetryDrill} className="gap-1">
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>重做</span>
                </Button>
              )}
              {isLive
                ? onKeepOriginalLiveMove && (
                    <Button variant="ghost" size="sm" onClick={onKeepOriginalLiveMove} className="ml-auto">
                      保留原手继续
                    </Button>
                  )
                : hasNextDrill &&
                  onNextDrill && (
                    <Button variant="emerald" size="sm" onClick={onNextDrill} className="ml-auto gap-1">
                      <span>下一关 ({unsolvedMistakeCount})</span>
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
                保留原手继续
              </Button>
            )
          )}
        </div>
      )}
    </aside>
  );
};
