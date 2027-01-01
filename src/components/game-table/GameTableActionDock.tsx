import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Calculator,
  Check,
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  Eraser,
  Flag,
  Flame,
  Lasso,
  LayoutGrid,
  Lightbulb,
  Pause,
  Play,
  RotateCcw,
  Scale,
  Trash2,
  X,
} from 'lucide-react';
import { formatRulesetNameForLocale } from '../../../shared/i18n';
import type { KeyMomentItem } from '../../../shared/types';
import {
  DIRECTION_HINT_THRESHOLD,
  REVEAL_ANSWER_THRESHOLD,
} from '../../core/progressiveHint19';
import type { AiPassNotice } from '../../hooks/useGamePlayActions';
import { useAppLocale } from '../../i18n';
import { CornerFiligree } from '../ui/GameModalShell';
import { YiLingSigilIcon } from '../ui/GoIcons';
import { Button, IconButton, TouchTarget } from '../ui/TouchControls';
import type {
  TacticalOverlayState,
  TableBoardActions,
  TableBoardState,
  TableDrillActions,
  TableDrillState,
  TableGameMeta,
  TableScoringActions,
  TableSetupActions,
  TableSetupState,
} from './types';

export interface GameTableActionDockProps {
  game: TableGameMeta;
  board: TableBoardState;
  boardActions: TableBoardActions;
  setup: TableSetupState;
  setupActions: TableSetupActions;
  drill: TableDrillState;
  drillActions: TableDrillActions;
  tacticalOverlay: TacticalOverlayState | null;
  onCloseTacticalOverlay: () => void;
  onOpenCurrentReviewOverlay: () => void;
  hintLoading: boolean;
  annotateMode: boolean;
  onToggleAnnotateMode: () => void;
  judgmentOpen: boolean;
  scoringActions: TableScoringActions;
  keyMoments: KeyMomentItem[];
  onOpenMomentSlide: (idx: number) => void;
  isCoachBusy: boolean;
  isPlayMatchActive: boolean;
  onOpenCoachSummary: () => void;
  onContinuePlay: () => void;
  aiPassNotice?: AiPassNotice | null;
  onDismissAiPassNotice?: () => void;
}

export function GameTableActionDock({
  game,
  board,
  boardActions,
  setup,
  setupActions,
  drill,
  drillActions,
  tacticalOverlay,
  onCloseTacticalOverlay,
  onOpenCurrentReviewOverlay,
  hintLoading,
  annotateMode,
  onToggleAnnotateMode,
  judgmentOpen,
  scoringActions,
  keyMoments,
  onOpenMomentSlide,
  isCoachBusy,
  isPlayMatchActive,
  onOpenCoachSummary,
  onContinuePlay,
  aiPassNotice = null,
  onDismissAiPassNotice,
}: GameTableActionDockProps) {
  const { t } = useTranslation();
  const locale = useAppLocale();
  const [endMenuOpen, setEndMenuOpen] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!endMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (endRef.current && !endRef.current.contains(e.target as Node)) {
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

  const { ruleset = 'chinese', studyMode, opponentMode } = game;
  const {
    currentDepth,
    hasChildren,
    hasParent,
    hasSetup,
    totalMainLineMoves,
    isPlayFinished,
    isCountingConfirm,
    aiThinking,
    engineReady,
    canHumanPlayNow,
  } = board;
  const setupDraft = setup.draft;
  const drillState = drill.state;
  const isHumanVsHuman = opponentMode === 'human';
  const isUnstartedPlay =
    !studyMode && !isPlayFinished && !isCountingConfirm && !hasParent && !hasSetup;
  const showSetupBtn = (isHumanVsHuman || isUnstartedPlay) && !isPlayFinished;

  return (
    <>
      {/* 关键失误火焰时间轴 */}
      {studyMode && !drillState && !setupDraft && keyMoments.length > 0 && (
        <div className="flex max-w-full flex-wrap items-center justify-center gap-1.5 lg:justify-start">
          {keyMoments.map((km, idx) => {
            const isActive = currentDepth === km.moveNum;
            return (
              <button
                key={`${km.nodeId}-${km.moveNum}`}
                type="button"
                onClick={() => onOpenMomentSlide(idx)}
                className={[
                  'go-font-display relative inline-flex min-h-8 items-center gap-1 rounded-full border px-2.5 text-xs font-semibold tabular-nums transition',
                  isActive
                    ? 'border-[var(--go-accent-border)] bg-[var(--go-accent-soft)] text-[var(--go-accent-text)]'
                    : 'border-[var(--go-line)] bg-[var(--go-surface-glass)] text-[var(--go-text-2)] hover:text-[var(--go-text-1)]',
                ].join(' ')}
              >
                <TouchTarget axis="vertical" />
                <Flame className="h-3 w-3 text-rose-400" />
                <span>{t('common.moveNumberCompact', { n: km.moveNum })}</span>
                {km.factSheet.ptLoss >= 1 && (
                  <span className="text-[var(--go-badge-rose-text)]">
                    -{t('common.pts', { n: km.factSheet.ptLoss })}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* AI 停一手后的点目提议（大局已定 / 引擎停一手），与停一手操作就近放在技能盘上方 */}
      {aiPassNotice && !setupDraft && !drillState && (
        <div
          role="status"
          data-ai-pass-notice={aiPassNotice.reason}
          className="go-lacquer-frame go-font-display relative z-10 flex w-full max-w-md flex-col gap-2.5 rounded-lg px-3.5 py-3 lg:max-w-none"
        >
          <div className="flex items-start gap-2">
            <Flag className="mt-0.5 h-4 w-4 shrink-0 text-[var(--go-accent)]" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-[var(--go-text-1)]">
                {aiPassNotice.reason === 'decided'
                  ? t('game.passProposalTitle')
                  : t('game.enginePassTitle')}
              </p>
              <p className="mt-1 text-sm leading-relaxed text-[var(--go-text-2)]">
                {aiPassNotice.reason === 'decided'
                  ? t('game.passProposalDesc', {
                      ruleset: formatRulesetNameForLocale(ruleset, locale),
                    })
                  : t('game.enginePassDesc', {
                      ruleset: formatRulesetNameForLocale(ruleset, locale),
                    })}
              </p>
            </div>
          </div>
          <div className="flex gap-2">
            <Button variant="emerald" size="sm" onClick={boardActions.onPass} className="flex-1 gap-1">
              <Calculator className="h-3.5 w-3.5" />
              <span>{t('game.passAndCount')}</span>
            </Button>
            <Button variant="ghost" size="sm" onClick={onDismissAiPassNotice} className="flex-1">
              {t('game.keepPlaying')}
            </Button>
          </div>
        </div>
      )}

      <div
        className={[
          'go-lacquer-frame relative z-10 flex w-fit max-w-full flex-wrap items-center justify-center gap-1 rounded-lg px-2.5 py-2 sm:gap-1.5 sm:px-3 lg:w-full lg:flex-col lg:items-stretch lg:gap-1.5 lg:p-2.5',
          drillState && !annotateMode ? 'hidden' : '',
        ].join(' ')}
      >
        <CornerFiligree />
        {setupDraft ? (
          <>
            <div className="flex items-center gap-1 lg:grid lg:w-full lg:grid-cols-3 lg:gap-1.5">
              <Button
                variant={setupDraft.tool === 'black' ? 'primary' : 'subtle'}
                size="sm"
                onClick={() => setupActions.onChangeTool('black')}
                aria-pressed={setupDraft.tool === 'black'}
                className="gap-1.5 px-2.5 lg:w-full"
              >
                <span className="h-2.5 w-2.5 rounded-full bg-stone-950 ring-1 ring-white/50" />
                <span>{t('game.setupBlack')}</span>
              </Button>
              <Button
                variant={setupDraft.tool === 'white' ? 'primary' : 'subtle'}
                size="sm"
                onClick={() => setupActions.onChangeTool('white')}
                aria-pressed={setupDraft.tool === 'white'}
                className="gap-1.5 px-2.5 lg:w-full"
              >
                <span className="h-2.5 w-2.5 rounded-full bg-white ring-1 ring-stone-400" />
                <span>{t('game.setupWhite')}</span>
              </Button>
              <Button
                variant={setupDraft.tool === 'erase' ? 'primary' : 'subtle'}
                size="sm"
                onClick={() => setupActions.onChangeTool('erase')}
                aria-pressed={setupDraft.tool === 'erase'}
                className="gap-1 px-2.5 lg:w-full"
              >
                <Eraser className="h-3.5 w-3.5" />
                <span>{t('game.setupErase')}</span>
              </Button>
            </div>
            <span className="h-5 w-px bg-[var(--go-line)] lg:hidden" aria-hidden="true" />
            <div className="flex items-center gap-1 lg:grid lg:w-full lg:grid-cols-3 lg:gap-1.5">
              <Button
                variant={setupDraft.toPlay === 'black' ? 'warm' : 'secondary'}
                size="sm"
                onClick={() => setupActions.onChangeToPlay('black')}
                className="lg:w-full"
              >
                {t('game.setupToPlayBlack')}
              </Button>
              <Button
                variant={setupDraft.toPlay === 'white' ? 'warm' : 'secondary'}
                size="sm"
                onClick={() => setupActions.onChangeToPlay('white')}
                className="lg:w-full"
              >
                {t('game.setupToPlayWhite')}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={setup.stoneCounts.black + setup.stoneCounts.white === 0}
                onClick={setupActions.onClearStones}
                className="gap-1 lg:w-full"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{t('game.setupClear')}</span>
              </Button>
            </div>
            <span className="h-5 w-px bg-[var(--go-line)] lg:hidden" aria-hidden="true" />
            <div className="flex items-center gap-1 lg:grid lg:w-full lg:grid-cols-2 lg:gap-1.5">
              <Button
                variant="secondary"
                size="sm"
                onClick={setupActions.onCancel}
                className="gap-1 lg:w-full"
              >
                <X className="h-3.5 w-3.5" />
                <span>{t('game.setupCancel')}</span>
              </Button>
              <Button
                variant="emerald"
                size="sm"
                onClick={setupActions.onCommit}
                className="gap-1 px-3 lg:w-full"
              >
                <Check className="h-3.5 w-3.5" />
                <span>{t('game.setupDone')}</span>
              </Button>
            </div>
          </>
        ) : drillState ? (
          <>
            <span className="go-font-display max-w-[210px] truncate px-1 text-xs font-semibold text-[var(--go-text-1)] sm:max-w-xs lg:w-full lg:max-w-none lg:py-0.5 lg:text-center">
              {drillState.status === 'solved'
                ? drillState.solvedQuality === 'best'
                  ? t('game.drillBest')
                  : t('game.drillGood')
                : drillState.status === 'revealed'
                  ? t('game.drillSolution', { coord: drillState.expectedCoord })
                  : drillState.wrongAttemptCount >= DIRECTION_HINT_THRESHOLD
                    ? t('game.drillHintOn', {
                        count: drillState.wrongAttemptCount,
                        total: REVEAL_ANSWER_THRESHOLD,
                      })
                    : t('game.drillThinking', {
                        count: drillState.wrongAttemptCount,
                        total: REVEAL_ANSWER_THRESHOLD,
                      })}
            </span>
            <div className="flex items-center gap-1 sm:gap-1.5 lg:flex lg:w-full lg:gap-1.5 [&>button]:lg:flex-1">
              {drillState.status === 'trying' &&
                (drillState.mode === 'live_mistake' ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={drillActions.onKeepOriginalLiveMove}
                  >
                    {t('drillCard.keepOriginal')}
                  </Button>
                ) : (
                  <span className="go-font-display px-2 text-xs text-[var(--go-text-2)] lg:w-full lg:text-center">
                    {t('game.drillTapHint')}
                  </span>
                ))}
              {drillState.status === 'revealed' && drillState.mode === 'live_mistake' && (
                <>
                  <Button variant="secondary" size="sm" onClick={drillActions.onRetry} className="gap-1">
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>{t('drillCard.retry')}</span>
                  </Button>
                  <Button variant="ghost" size="sm" onClick={drillActions.onKeepOriginalLiveMove}>
                    {t('game.drillKeepShort')}
                  </Button>
                </>
              )}
              {drillState.status !== 'trying' && drillState.mode !== 'live_mistake' && (
                <>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={drillActions.onPlaySolution}
                    className="gap-1"
                  >
                    <YiLingSigilIcon className="h-3.5 w-3.5 shrink-0" />
                    <span>{t('drillCard.viewSolution')}</span>
                  </Button>
                  <Button variant="secondary" size="sm" onClick={drillActions.onRetry} className="gap-1">
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>{t('drillCard.retry')}</span>
                  </Button>
                  {drill.nextMistake && (
                    <Button
                      variant="emerald"
                      size="sm"
                      onClick={() => drillActions.onOpenMistake(drill.nextMistake!)}
                    >
                      {t('drillCard.nextDrill', { n: drill.unsolvedMistakeCount })}
                    </Button>
                  )}
                </>
              )}
            </div>
          </>
        ) : studyMode ? (
          <>
            <div className="flex items-center gap-1 lg:w-full lg:justify-between">
              <IconButton
                size="md"
                onClick={() => boardActions.onJumpMoveNumber(0)}
                disabled={currentDepth === 0}
                aria-label={t('game.firstMove')}
              >
                <ChevronFirst className="h-4 w-4" />
              </IconButton>
              <IconButton
                size="md"
                onClick={() => boardActions.onStepBy(-1)}
                disabled={currentDepth === 0}
                aria-label={t('game.prevMove')}
              >
                <ChevronLeft className="h-4 w-4" />
              </IconButton>
              <div className="flex w-32 items-center gap-2 px-1 sm:w-44 lg:w-auto lg:min-w-0 lg:flex-1">
                <input
                  type="range"
                  min={0}
                  max={Math.max(1, totalMainLineMoves)}
                  disabled={totalMainLineMoves === 0}
                  value={Math.min(currentDepth, totalMainLineMoves)}
                  onChange={(e) => boardActions.onJumpMoveNumber(Number(e.target.value))}
                  className="h-2 w-full cursor-pointer accent-[var(--go-accent)] disabled:opacity-30"
                  aria-label={t('game.reviewSliderAria')}
                />
                <span className="go-font-display shrink-0 text-xs font-semibold text-[var(--go-text-2)] tabular-nums">
                  {currentDepth}/{totalMainLineMoves}
                </span>
              </div>
              <IconButton
                size="md"
                onClick={() => boardActions.onStepBy(1)}
                disabled={currentDepth >= totalMainLineMoves && !hasChildren}
                aria-label={t('game.nextMove')}
              >
                <ChevronRight className="h-4 w-4" />
              </IconButton>
              <IconButton
                size="md"
                onClick={() => boardActions.onJumpMoveNumber(totalMainLineMoves)}
                disabled={currentDepth >= totalMainLineMoves}
                aria-label={t('game.lastMove')}
              >
                <ChevronLast className="h-4 w-4" />
              </IconButton>
            </div>
            <span className="h-5 w-px bg-[var(--go-line)] lg:hidden" aria-hidden="true" />
            <div className="flex items-center gap-1 sm:gap-1.5 lg:grid lg:w-full lg:grid-cols-3 lg:gap-1.5">
              <Button
                variant={tacticalOverlay ? 'primary' : 'warm'}
                size="sm"
                disabled={!engineReady || hintLoading}
                onClick={tacticalOverlay ? onCloseTacticalOverlay : onOpenCurrentReviewOverlay}
                className="gap-1 lg:w-full"
              >
                <YiLingSigilIcon className="h-3.5 w-3.5 shrink-0" />
                <span>{tacticalOverlay ? t('game.hideVariations') : t('game.showVariations')}</span>
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={!engineReady || isCoachBusy || totalMainLineMoves < 4}
                onClick={onOpenCoachSummary}
                className="gap-1 lg:w-full"
              >
                <Scale className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{t('game.scanGame')}</span>
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={onContinuePlay}
                className="gap-1 lg:w-full"
              >
                <Play className="h-3 w-3" />
                <span className="hidden sm:inline">{t('game.continuePlay')}</span>
              </Button>
            </div>
          </>
        ) : (
          <div
            className={[
              'flex flex-wrap items-center justify-center gap-1 sm:gap-1.5 lg:grid lg:w-full lg:gap-1.5',
              isPlayMatchActive
                ? showSetupBtn
                  ? 'lg:grid-cols-2'
                  : 'lg:grid-cols-3'
                : 'lg:grid-cols-3',
            ].join(' ')}
          >
            {!isPlayMatchActive && (
              <Button
                variant={tacticalOverlay?.model.source === 'hint' ? 'primary' : 'warm'}
                size="sm"
                disabled={aiThinking || !engineReady || isPlayFinished || hintLoading}
                onClick={boardActions.onHint}
                className={[
                  'gap-1 px-2 sm:gap-1.5 sm:px-3 lg:w-full',
                  showSetupBtn ? 'lg:col-span-3' : '',
                ].join(' ')}
              >
                <Lightbulb className="h-3.5 w-3.5" />
                <span>{hintLoading ? t('game.hintThinking') : t('game.hint')}</span>
              </Button>
            )}

            <Button
              variant="secondary"
              size="sm"
              disabled={!hasParent || isCountingConfirm}
              onClick={boardActions.onUndo}
              className="gap-1 px-2 sm:px-2.5 lg:w-full"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>{t('game.undo')}</span>
            </Button>

            {!isPlayMatchActive && (
              <Button
                variant={judgmentOpen ? 'primary' : 'secondary'}
                size="sm"
                disabled={!engineReady && currentDepth < 8}
                onClick={scoringActions.onToggleJudgment}
                className="gap-1 px-2 sm:px-2.5 lg:w-full"
              >
                <Scale className="h-3.5 w-3.5" />
                <span>{t('game.judgment')}</span>
              </Button>
            )}

            <Button
              variant="secondary"
              size="sm"
              disabled={!canHumanPlayNow || isPlayFinished || isCountingConfirm}
              onClick={boardActions.onPass}
              aria-label={t('game.pass')}
              className="gap-1 px-2 sm:px-2.5 lg:w-full"
            >
              <Pause className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{t('game.pass')}</span>
            </Button>

            {showSetupBtn && (
              <Button
                variant="secondary"
                size="sm"
                onClick={setupActions.onEnter}
                aria-label={t('game.setupTitle')}
                className="gap-1 px-2 sm:px-2.5 lg:w-full"
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{t('game.setup')}</span>
              </Button>
            )}

            {!isPlayMatchActive && (
              <Button
                variant={annotateMode ? 'primary' : 'ghost'}
                size="sm"
                onClick={onToggleAnnotateMode}
                className="gap-1 px-2 sm:px-2.5 lg:w-full"
                aria-label={t('coach.annotate')}
                title={t('game.cannotDropTooltip')}
              >
                <Lasso className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{t('coach.annotate')}</span>
              </Button>
            )}

            {isPlayFinished ? (
              <Button
                variant="emerald"
                size="sm"
                onClick={scoringActions.onToggleScoringOverlay}
                className="gap-1 px-2 sm:px-2.5 lg:w-full"
              >
                <Calculator className="h-3.5 w-3.5" />
                <span>{t('game.showScoring')}</span>
              </Button>
            ) : (
              <div ref={endRef} className="relative lg:flex">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={isCountingConfirm}
                  onClick={() => setEndMenuOpen((v) => !v)}
                  aria-label={t('game.endMenuAria')}
                  className="gap-1 px-2 hover:text-[var(--go-badge-rose-text)] sm:px-2.5 lg:w-full"
                >
                  <Flag className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">{t('game.endMenu')}</span>
                </Button>
                {endMenuOpen && (
                  <div
                    role="menu"
                    className="go-lacquer-frame go-font-display go-modal-unfold absolute right-0 bottom-full z-40 mb-2 w-44 overflow-hidden rounded-lg p-1.5 text-xs"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setEndMenuOpen(false);
                        scoringActions.onRequestManualCounting();
                      }}
                      className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left hover:bg-[var(--go-surface-2)]"
                    >
                      <Calculator className="h-3.5 w-3.5 text-emerald-400" />
                      <span>{t('game.countSettlement')}</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setEndMenuOpen(false);
                        scoringActions.onRequestResign();
                      }}
                      className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-[var(--go-badge-rose-text)] hover:bg-[var(--go-badge-rose-bg)]"
                    >
                      <Flag className="h-3.5 w-3.5" />
                      <span>{t('game.resignSettlement')}</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
}
