import React, { useEffect, useRef, useState } from 'react';
import {
  Calculator,
  Check,
  ChevronDown,
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  Eraser,
  Flag,
  LayoutGrid,
  Lightbulb,
  Play,
  RotateCcw,
  Scale,
  SkipForward,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { OpponentMode, PlayerColor } from '../../shared/types';
import { BLACK, type StoneNumColor, WHITE } from '../core/board19';
import { buildAppUrl } from '../core/gameRouter';
import type { BoardSetupDraft, SetupTool } from '../core/setup19';
import { GoBowlBadge } from './GoBowlBadge';
import { YiLingSigilIcon } from './ui/GoIcons';
import { Button, IconButton } from './ui/TouchControls';

export interface BoardControlBarProps {
  gameId: string;
  studyMode: boolean;
  opponentMode?: OpponentMode;
  setupDraft?: BoardSetupDraft | null;
  setupStoneCounts?: { black: number; white: number };
  onEnterSetupMode?: () => void;
  onChangeSetupTool?: (tool: SetupTool) => void;
  onChangeSetupToPlay?: (toPlay: PlayerColor) => void;
  onClearSetupStones?: () => void;
  onCancelSetupMode?: () => void;
  onCommitSetupMode?: () => void;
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
  playerColor?: PlayerColor;
  blackCaptures: number;
  whiteCaptures: number;
  isCoachBusy?: boolean;
  speechSupported?: boolean;
  autoSpeak?: boolean;
  onToggleAutoSpeak?: () => void;
  onRequestGameSummary?: () => void;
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
  opponentMode = 'ai',
  setupDraft = null,
  setupStoneCounts,
  onEnterSetupMode,
  onChangeSetupTool,
  onChangeSetupToPlay,
  onClearSetupStones,
  onCancelSetupMode,
  onCommitSetupMode,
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
  playerColor = 'black',
  blackCaptures,
  whiteCaptures,
  isCoachBusy = false,
  speechSupported = false,
  autoSpeak = false,
  onToggleAutoSpeak,
  onRequestGameSummary,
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
  const endContainerRef = useRef<HTMLDivElement>(null);
  const endTriggerRef = useRef<HTMLButtonElement>(null);
  const endMenuRef = useRef<HTMLDivElement>(null);
  const focusFirstOnOpenRef = useRef(false);

  useEffect(() => {
    if (!endMenuOpen) return;
    if (focusFirstOnOpenRef.current) {
      focusFirstOnOpenRef.current = false;
      const firstItem = endMenuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)');
      firstItem?.focus();
    }

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (endContainerRef.current && !endContainerRef.current.contains(target)) {
        setEndMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setEndMenuOpen(false);
        endTriggerRef.current?.focus();
        return;
      }
      if (!endMenuRef.current) return;
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
      const items = Array.from(
        endMenuRef.current.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)'),
      );
      if (items.length === 0) return;
      e.preventDefault();
      const idx = items.indexOf(document.activeElement as HTMLButtonElement);
      let nextIdx = 0;
      if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = items.length - 1;
      else if (e.key === 'ArrowDown') nextIdx = idx < 0 ? 0 : (idx + 1) % items.length;
      else nextIdx = idx <= 0 ? items.length - 1 : idx - 1;
      items[nextIdx]?.focus();
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [endMenuOpen]);

  const handleEndTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!endMenuOpen) {
        focusFirstOnOpenRef.current = true;
        setEndMenuOpen(true);
      } else {
        const firstItem = endMenuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)');
        firstItem?.focus();
      }
    }
  };

  const hasCaptures = blackCaptures > 0 || whiteCaptures > 0;
  const isHumanVsHuman = opponentMode === 'human';
  const isUnstartedPlay = !studyMode && !isPlayFinished && !isCountingConfirm && !hasParent && !hasSetup;
  const isEmptyReview = studyMode && totalMainLineMoves === 0 && !hasSetup && !hasChildren;
  const passBadgeLabel = isHumanVsHuman
    ? lastMoveColor === BLACK
      ? '黑方已停一手'
      : '白方已停一手'
    : 'AI 已停一手';

  const blackSeatLabel = isHumanVsHuman ? '黑方' : playerColor === 'black' ? '黑棋 · 你' : '黑棋 · AI';
  const whiteSeatLabel = isHumanVsHuman ? '白方' : playerColor === 'white' ? '白棋 · 你' : '白棋 · AI';
  const blackActive = !isCountingConfirm && !isPlayFinished && toPlay === BLACK;
  const whiteActive = !isCountingConfirm && !isPlayFinished && toPlay === WHITE;
  const blackPassed = !isCountingConfirm && lastMoveIsPass && lastMoveColor === BLACK;
  const whitePassed = !isCountingConfirm && lastMoveIsPass && lastMoveColor === WHITE;

  const autoSpeakBtn =
    speechSupported && onToggleAutoSpeak ? (
      <IconButton
        size="md"
        onClick={onToggleAutoSpeak}
        className={
          autoSpeak
            ? 'border border-[var(--go-accent-border)] bg-[var(--go-accent-soft)] text-[var(--go-accent-text)]'
            : ''
        }
        title={autoSpeak ? '自动语音朗读：已开启（点击静音）' : '自动语音朗读：已静音（点击开启）'}
        aria-label={autoSpeak ? '关闭自动朗读' : '开启自动朗读'}
      >
        {autoSpeak ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
      </IconButton>
    ) : null;

  return (
    <div className="w-full shrink-0 border-b border-[var(--go-line)] bg-[var(--go-surface-header)]/60 px-2.5 py-2 text-xs sm:px-3">
      {setupDraft ? (
        <div className="space-y-1.5" role="region" aria-label="自由摆子控制栏">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <div className="flex items-center gap-1">
              <Button
                variant={setupDraft.tool === 'black' ? 'primary' : 'subtle'}
                size="sm"
                onClick={() => onChangeSetupTool?.('black')}
                aria-pressed={setupDraft.tool === 'black'}
                className="gap-1.5 px-2.5"
              >
                <span className="h-2.5 w-2.5 rounded-full bg-stone-950 ring-1 ring-white/50" />
                <span>黑子</span>
              </Button>
              <Button
                variant={setupDraft.tool === 'white' ? 'primary' : 'subtle'}
                size="sm"
                onClick={() => onChangeSetupTool?.('white')}
                aria-pressed={setupDraft.tool === 'white'}
                className="gap-1.5 px-2.5"
              >
                <span className="h-2.5 w-2.5 rounded-full bg-white ring-1 ring-stone-400" />
                <span>白子</span>
              </Button>
              <Button
                variant={setupDraft.tool === 'erase' ? 'primary' : 'subtle'}
                size="sm"
                onClick={() => onChangeSetupTool?.('erase')}
                aria-pressed={setupDraft.tool === 'erase'}
                className="gap-1 px-2.5"
              >
                <Eraser className="h-3.5 w-3.5" />
                <span>擦除</span>
              </Button>
            </div>

            <Button
              variant="ghost"
              size="sm"
              onClick={onClearSetupStones}
              disabled={(setupStoneCounts?.black ?? 0) + (setupStoneCounts?.white ?? 0) === 0}
              className="gap-1 px-2 hover:text-[var(--go-badge-rose-text)]"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>清空</span>
            </Button>
          </div>

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-medium text-[var(--go-text-2)]">先手</span>
              <Button
                variant={setupDraft.toPlay === 'black' ? 'primary' : 'secondary'}
                size="sm"
                onClick={() => onChangeSetupToPlay?.('black')}
                aria-pressed={setupDraft.toPlay === 'black'}
                className="gap-1 px-2.5"
              >
                黑先
              </Button>
              <Button
                variant={setupDraft.toPlay === 'white' ? 'primary' : 'secondary'}
                size="sm"
                onClick={() => onChangeSetupToPlay?.('white')}
                aria-pressed={setupDraft.toPlay === 'white'}
                className="gap-1 px-2.5"
              >
                白先
              </Button>
            </div>

            {setupStoneCounts && (
              <span className="shrink-0 text-[11px] text-[var(--go-text-3)] tabular-nums">
                黑{setupStoneCounts.black}·白{setupStoneCounts.white}
              </span>
            )}
          </div>

          <div className="flex items-center justify-between gap-2 border-t border-[var(--go-line)] pt-1.5">
            <span className="truncate text-[11px] text-[var(--go-text-3)]">
              {currentDepth > 0 ? '完成后将作为第 0 手初始局面' : '摆好后点完成即可开始试下'}
            </span>
            <div className="flex shrink-0 items-center gap-1.5">
              <Button variant="secondary" size="sm" onClick={onCancelSetupMode} className="gap-1 px-2.5">
                <X className="h-3.5 w-3.5" />
                <span>取消</span>
              </Button>
              <Button variant="emerald" size="sm" onClick={onCommitSetupMode} className="gap-1 px-3">
                <Check className="h-3.5 w-3.5" />
                <span>完成摆子</span>
              </Button>
            </div>
          </div>
        </div>
      ) : studyMode ? (
        isEmptyReview ? (
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-[var(--go-text-2)]">空谱研究 · 点击棋盘摆子</span>
            <div className="flex shrink-0 items-center gap-1">
              <Button
                variant="secondary"
                size="sm"
                onClick={onContinuePlay}
                title={`切换至 ${buildAppUrl({ view: 'play', gameId })} 由 AI 继续对弈`}
              >
                <Play className="h-3 w-3" /> 续弈
              </Button>
              {autoSpeakBtn}
            </div>
          </div>
        ) : (
          <div className="space-y-1.5">
            <div className="flex items-center gap-0.5">
              <IconButton
                size="md"
                onClick={() => onJumpMoveNumber(0)}
                disabled={currentDepth === 0}
                title="回到开局 (第 0 手)"
                aria-label="回到开局"
              >
                <ChevronFirst className="h-4 w-4" />
              </IconButton>
              <IconButton
                size="md"
                onClick={() => onStepBy(-1)}
                disabled={currentDepth === 0}
                title="上一手 (←)"
                aria-label="上一手"
              >
                <ChevronLeft className="h-4 w-4" />
              </IconButton>

              <div className="flex min-w-0 flex-1 items-center gap-2 px-1">
                <input
                  type="range"
                  min={0}
                  max={Math.max(1, totalMainLineMoves)}
                  disabled={totalMainLineMoves === 0}
                  value={Math.min(currentDepth, totalMainLineMoves)}
                  onChange={(e) => onJumpMoveNumber(Number(e.target.value))}
                  className="h-2 w-full cursor-pointer accent-[var(--go-accent)] disabled:opacity-30"
                  aria-label="复盘手数进度条"
                />
                <span className="shrink-0 font-mono text-[11px] font-medium text-[var(--go-text-2)] tabular-nums">
                  {currentDepth}/{totalMainLineMoves}
                </span>
              </div>

              <IconButton
                size="md"
                onClick={() => onStepBy(1)}
                disabled={currentDepth >= totalMainLineMoves && !hasChildren}
                title="下一手 (→)"
                aria-label="下一手"
              >
                <ChevronRight className="h-4 w-4" />
              </IconButton>
              <IconButton
                size="md"
                onClick={() => onJumpMoveNumber(totalMainLineMoves)}
                disabled={currentDepth >= totalMainLineMoves}
                title="跳至终局末手"
                aria-label="跳至终局末手"
              >
                <ChevronLast className="h-4 w-4" />
              </IconButton>
            </div>

            <div className="flex items-center justify-between gap-1.5">
              <span className="truncate text-[11px] text-[var(--go-text-3)] tabular-nums">
                {hasCaptures ? `提子 黑${blackCaptures}·白${whiteCaptures}` : ''}
              </span>
              <div className="flex shrink-0 items-center gap-1">
                {onRequestGameSummary && (
                  <Button
                    variant="warm"
                    size="sm"
                    disabled={isCoachBusy}
                    onClick={onRequestGameSummary}
                    className="gap-1 px-2"
                  >
                    <YiLingSigilIcon className="h-3.5 w-3.5 shrink-0" />
                    <span>整盘复盘</span>
                  </Button>
                )}
                <Button
                  variant={judgmentOpen ? 'primary' : 'secondary'}
                  size="sm"
                  onClick={onToggleJudgment}
                  aria-pressed={judgmentOpen}
                  title="一键查看当前手黑白领地与目数形势判断"
                  className="gap-1 px-2"
                >
                  <Scale className="h-3.5 w-3.5" />
                  <span>形势</span>
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={onContinuePlay}
                  title={`切换至 ${buildAppUrl({ view: 'play', gameId })} 由 AI 继续对弈`}
                  className="gap-1 px-2"
                >
                  <Play className="h-3 w-3" />
                  <span>续弈</span>
                </Button>
                {autoSpeakBtn}
              </div>
            </div>
          </div>
        )
      ) : isPlayFinished && finishedHeadlineZh ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <div className="flex min-w-0 items-center gap-2">
              <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]" />
              <span className="truncate font-semibold text-[var(--go-text-1)]">
                已终局 · {finishedHeadlineZh}
              </span>
            </div>
            {autoSpeakBtn}
          </div>

          <div className="flex items-center justify-end gap-1">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setEndMenuOpen(false);
                onUndo();
              }}
              disabled={!hasParent}
              title="撤回终局状态并退回上一手"
              className="gap-1 px-2"
            >
              <RotateCcw className="h-3.5 w-3.5" /> 悔棋
            </Button>
            <Button
              variant={judgmentOpen ? 'primary' : 'ghost'}
              size="sm"
              onClick={onToggleJudgment}
              aria-pressed={judgmentOpen}
              className="gap-1 px-2"
            >
              <Scale className="h-3.5 w-3.5" />
              <span>形势</span>
            </Button>
            <Button
              variant={scoringOverlayVisible ? 'primary' : 'subtle'}
              size="sm"
              onClick={onToggleScoringOverlay}
              className="gap-1 px-2"
            >
              <Calculator className="h-3.5 w-3.5" />
              <span>{scoringOverlayVisible ? '收起结算' : '结算'}</span>
            </Button>
            {onRequestGameSummary && (
              <Button
                variant="warm"
                size="sm"
                disabled={isCoachBusy}
                onClick={onRequestGameSummary}
                className="gap-1 px-2"
              >
                <YiLingSigilIcon className="h-3.5 w-3.5 shrink-0" />
                <span>整盘复盘</span>
              </Button>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          {/* 双席位黑白碁笥棋盒 */}
          <div className="flex items-stretch gap-2">
            <GoBowlBadge
              color={BLACK}
              label={blackSeatLabel}
              captures={blackCaptures}
              active={blackActive}
              thinking={blackActive && aiThinking}
              passed={blackPassed}
            />
            <GoBowlBadge
              color={WHITE}
              label={whiteSeatLabel}
              captures={whiteCaptures}
              active={whiteActive}
              thinking={whiteActive && aiThinking}
              passed={whitePassed}
            />
          </div>

          {isUnstartedPlay ? (
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-[11px] font-medium text-[var(--go-text-2)]">
                {aiThinking ? 'AI 思索开局…' : '落子开局'}
              </span>
              <div className="flex shrink-0 items-center gap-1">
                {isHumanVsHuman && onEnterSetupMode && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={onEnterSetupMode}
                    title="进入自由摆子模式，摆死活题或指定初始棋形"
                    className="gap-1 px-2"
                  >
                    <LayoutGrid className="h-3.5 w-3.5" />
                    <span>自由摆子</span>
                  </Button>
                )}
                <Button
                  variant="warm"
                  size="sm"
                  onClick={onHint}
                  disabled={!engineReady || aiThinking}
                >
                  <Lightbulb className="h-3.5 w-3.5" /> 支一招
                </Button>
                {autoSpeakBtn}
              </div>
            </div>
          ) : (
            <div>
              <div className="flex items-center justify-between gap-1">
                <div className="flex min-w-0 items-center gap-1.5 text-[11px] text-[var(--go-text-2)]">
                  <span className="font-mono font-semibold text-[var(--go-accent-text)] tabular-nums">
                    第 {currentDepth} 手
                  </span>
                  {isCountingConfirm && (
                    <span className="truncate text-[var(--go-badge-emerald-text)]">
                      点目确认中（点击死子切换）
                    </span>
                  )}
                  {!isCountingConfirm &&
                    lastMoveIsPass &&
                    (isHumanVsHuman || lastMoveColor !== playerNumColor) && (
                      <span className="shrink-0 rounded-full bg-[var(--go-badge-soft-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--go-badge-soft-text)]">
                        {passBadgeLabel}
                      </span>
                    )}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {isHumanVsHuman && !isCountingConfirm && onEnterSetupMode && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setEndMenuOpen(false);
                        onEnterSetupMode();
                      }}
                      title="编辑初始棋形，完成后从第 0 手重新试下"
                      className="gap-1 px-2"
                    >
                      <LayoutGrid className="h-3.5 w-3.5" />
                      <span>摆子</span>
                    </Button>
                  )}
                  {autoSpeakBtn}
                </div>
              </div>

              <div className="mt-1.5 flex items-center justify-between gap-0.5">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setEndMenuOpen(false);
                    onUndo();
                  }}
                  disabled={!hasParent && !isCountingConfirm}
                  className="gap-1 px-1.5"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> 悔棋
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={onHint}
                  disabled={!engineReady || aiThinking || isCountingConfirm}
                  className="gap-1 px-1.5"
                >
                  <Lightbulb className="h-3.5 w-3.5 text-[var(--go-accent)]" /> 支一招
                </Button>
                <Button
                  variant={judgmentOpen ? 'primary' : 'ghost'}
                  size="sm"
                  onClick={() => {
                    setEndMenuOpen(false);
                    onToggleJudgment();
                  }}
                  disabled={isCountingConfirm}
                  aria-pressed={judgmentOpen}
                  title="一键查看当前黑白领地分布与目数形势判断"
                  className="gap-1 px-1.5"
                >
                  <Scale className="h-3.5 w-3.5" />
                  <span>形势</span>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setEndMenuOpen(false);
                    onPass();
                  }}
                  disabled={!canHumanPlayNow}
                  className="gap-1 px-1.5"
                >
                  <SkipForward className="h-3.5 w-3.5" /> 停一手
                </Button>

                <div ref={endContainerRef} className="relative shrink-0">
                  <Button
                    ref={endTriggerRef}
                    variant={endMenuOpen || isCountingConfirm ? 'primary' : 'ghost'}
                    size="sm"
                    onClick={() => setEndMenuOpen((v) => !v)}
                    onKeyDown={handleEndTriggerKeyDown}
                    disabled={!hasParent && !hasSetup}
                    aria-haspopup="menu"
                    aria-expanded={endMenuOpen}
                    className="gap-0.5 px-1.5"
                  >
                    <Flag className="h-3.5 w-3.5" />
                    <span>结束</span>
                    <ChevronDown className="h-3 w-3 opacity-70" />
                  </Button>

                  {endMenuOpen && (
                    <div
                      ref={endMenuRef}
                      role="menu"
                      aria-label="结束对局选项"
                      className="go-modal-panel absolute top-full right-0 z-40 mt-1.5 w-44 rounded-xl py-1 text-xs"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setEndMenuOpen(false);
                          endTriggerRef.current?.focus();
                          onRequestManualCounting();
                        }}
                        className="flex min-h-9 w-full items-center gap-2 px-3 py-2 text-left text-[var(--go-text-1)] transition hover:bg-[var(--go-surface-2)] focus:bg-[var(--go-surface-2)] focus:outline-none"
                      >
                        <Calculator className="h-3.5 w-3.5 text-emerald-400" />
                        <span>点目结算</span>
                      </button>
                      <div className="my-1 border-t border-[var(--go-line)]" aria-hidden="true" />
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setEndMenuOpen(false);
                          endTriggerRef.current?.focus();
                          onRequestResign();
                        }}
                        className="flex min-h-9 w-full items-center gap-2 px-3 py-2 text-left font-medium text-[var(--go-badge-rose-text)] transition hover:bg-rose-500/12 focus:bg-rose-500/12 focus:outline-none"
                      >
                        <Flag className="h-3.5 w-3.5" />
                        <span>投子认输</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
