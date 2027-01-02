import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowLeft,
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  FileUp,
  Hash,
  LayoutGrid,
  Link2,
  MessageSquareWarning,
  Moon,
  MoreHorizontal,
  Plus,
  ScanLine,
  Settings,
  Sun,
  Swords,
  User,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { formatStandardRankForLocale } from '../../../shared/i18n';
import { clampKyu } from '../../../shared/types';
import { BLACK, WHITE } from '../../core/board19';
import { getSeatCharacterMeta } from '../../core/characters';
import { playUiTick } from '../../core/gameSound';
import { useAppLocale } from '../../i18n';
import { GoBowlBadge } from '../GoBowlBadge';
import type { SpiritOrbMood } from '../SpiritOrb';
import { CornerFiligree } from '../ui/GameModalShell';
import { BoardPerspectiveIcon } from '../ui/GoIcons';
import { Button, IconButton, TouchTarget } from '../ui/TouchControls';
import type {
  TableBoardState,
  TableDrillActions,
  TableDrillState,
  TableGameMeta,
  TableNavigationActions,
  TablePlayerInfo,
  TablePreferenceActions,
  TablePreferencesState,
} from './types';

type RankGroupLabelKey =
  | 'game.rankGroupBeginner'
  | 'game.rankGroupEntry'
  | 'game.rankGroupMid'
  | 'game.rankGroupHigh'
  | 'game.rankGroupDan';

const RANK_GROUPS: ReadonlyArray<{ labelKey: RankGroupLabelKey; kyus: readonly number[] }> = [
  { labelKey: 'game.rankGroupBeginner', kyus: [25, 24, 23, 22, 21, 20] },
  { labelKey: 'game.rankGroupEntry', kyus: [19, 18, 17, 16, 15, 14, 13] },
  { labelKey: 'game.rankGroupMid', kyus: [12, 11, 10, 9, 8, 7, 6] },
  { labelKey: 'game.rankGroupHigh', kyus: [5, 4, 3, 2, 1] },
  { labelKey: 'game.rankGroupDan', kyus: [0, -1, -2, -3, -4, -5] },
];

export interface GameTableHeaderProps {
  game: TableGameMeta;
  player?: TablePlayerInfo;
  board: TableBoardState;
  setupActive: boolean;
  drill: TableDrillState;
  drillActions: TableDrillActions;
  preferences: TablePreferencesState;
  preferenceActions: TablePreferenceActions;
  navigation: TableNavigationActions;
  onChangeKyu: (kyu: number) => void;
  onEnterSetupMode: () => void;
  spiritMood: SpiritOrbMood;
}

export function GameTableHeader({
  game,
  player,
  board,
  setupActive,
  drill,
  drillActions,
  preferences,
  preferenceActions,
  navigation,
  onChangeKyu,
  onEnterSetupMode,
  spiritMood,
}: GameTableHeaderProps) {
  const { t } = useTranslation();
  const locale = useAppLocale();
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [rankMenuOpen, setRankMenuOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  const rankRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!moreMenuOpen && !rankMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (moreMenuOpen && moreRef.current && !moreRef.current.contains(target)) {
        setMoreMenuOpen(false);
      }
      if (rankMenuOpen && rankRef.current && !rankRef.current.contains(target)) {
        setRankMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMoreMenuOpen(false);
        setRankMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [moreMenuOpen, rankMenuOpen]);

  const {
    gameTitle,
    currentKyu,
    studyMode,
    opponentMode,
    playGuidanceMode = 'guided',
    playerColor,
  } = game;
  const {
    currentBoard,
    currentDepth,
    currentMoveIsPass,
    currentMoveColor,
    isPlayFinished,
    isCountingConfirm,
    aiThinking,
  } = board;
  const drillState = drill.state;
  const playerAvatarUrl = player?.avatarUrl;
  const playerDisplayName = player?.displayName;
  const { themeMode, soundEnabled, boardPerspective, showMoveNumbers = false } = preferences;
  const isHumanVsHuman = opponentMode === 'human';
  const isBookDrill = Boolean(drillState && drillState.mode !== 'live_mistake');

  const blackSeat = getSeatCharacterMeta({
    color: BLACK,
    opponentMode,
    playerColor,
    playerDisplayName,
  });
  const whiteSeat = getSeatCharacterMeta({
    color: WHITE,
    opponentMode,
    playerColor,
    playerDisplayName,
  });
  const blackActive =
    !setupActive && !isCountingConfirm && !isPlayFinished && currentBoard.toPlay === BLACK;
  const whiteActive =
    !setupActive && !isCountingConfirm && !isPlayFinished && currentBoard.toPlay === WHITE;
  const blackPassed = !isCountingConfirm && currentMoveIsPass && currentMoveColor === BLACK;
  const whitePassed = !isCountingConfirm && currentMoveIsPass && currentMoveColor === WHITE;

  return (
    <>
      {/* 一、顶部悬浮交锋 HUD（乌木描金漆框 + 自定义段位玉牌） */}
      <header className="go-lacquer-frame relative z-30 flex min-h-[52px] shrink-0 items-center justify-between gap-1.5 rounded-lg px-2.5 py-1 sm:gap-2 sm:px-3.5">
        <CornerFiligree />

        {/* 左区：返回大厅 + 自定义段位腰牌弹出匣 */}
        <div className="flex min-w-0 flex-1 items-center gap-1 sm:gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={navigation.onBackHome}
            className="go-font-display gap-1 rounded-xl px-2 whitespace-nowrap text-[var(--go-text-2)] hover:text-[var(--go-accent-text)]"
            aria-label={t('game.backHomeAria')}
          >
            <ArrowLeft className="h-4 w-4" />
            <span className="hidden sm:inline">{t('game.backHome')}</span>
          </Button>

          <span className="hidden h-4 w-px bg-[var(--go-line)] sm:block" aria-hidden="true" />

          {isBookDrill && drillState ? (
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="go-seal shrink-0 px-2 py-0.5 text-xs font-bold">
                {t('drillCard.sealDrill')}
              </span>
              <span className="go-font-display truncate text-sm font-bold text-[var(--go-text-1)]">
                {t('common.moveNumber', { n: drillState.mistakeMoveNum })}
              </span>
            </div>
          ) : !studyMode && !isHumanVsHuman ? (
            <div ref={rankRef} className="relative flex min-w-0 items-center">
              <button
                type="button"
                onClick={() => {
                  playUiTick('open');
                  setRankMenuOpen((v) => !v);
                }}
                aria-haspopup="menu"
                aria-expanded={rankMenuOpen}
                aria-label={t('game.rankSelectAria')}
                className="go-btn-warm go-font-display relative inline-flex min-h-8 max-w-full items-center gap-1 rounded-md px-2 text-xs font-bold whitespace-nowrap transition-all sm:gap-1.5 sm:px-2.5"
              >
                <TouchTarget axis="vertical" />
                <span className="truncate">
                  {t(playGuidanceMode === 'match' ? 'game.rankLabelMatch' : 'game.rankLabel', {
                    rank: formatStandardRankForLocale(currentKyu, locale),
                  })}
                </span>
                <ChevronDown className="h-3.5 w-3.5 opacity-80" />
              </button>

              {rankMenuOpen && (
                <div
                  role="menu"
                  aria-label={t('game.rankMenuAria')}
                  className="go-lacquer-frame go-modal-unfold absolute top-full left-0 z-40 mt-2 max-h-[70dvh] w-[288px] overflow-y-auto rounded-lg p-3"
                >
                  <CornerFiligree />
                  <div className="mb-2 flex items-center justify-between px-0.5">
                    <span className="go-font-display text-sm font-bold text-[var(--go-text-1)]">
                      {t('game.rankAdjustTitle')}
                    </span>
                    <span className="go-seal-gold rounded px-2 py-0.5 text-xs font-bold">
                      {formatStandardRankForLocale(currentKyu, locale)}
                    </span>
                  </div>
                  <div className="space-y-2">
                    {RANK_GROUPS.map((grp) => (
                      <div key={grp.labelKey} className="flex items-start gap-1.5">
                        <span className="go-font-display w-11 shrink-0 pt-1 text-xs font-semibold text-[var(--go-text-3)]">
                          {t(grp.labelKey)}
                        </span>
                        <div className="grid flex-1 grid-cols-4 gap-1">
                          {grp.kyus.map((k) => {
                            const selected = k === currentKyu;
                            return (
                              <button
                                key={k}
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  playUiTick('switch');
                                  onChangeKyu(clampKyu(k));
                                  setRankMenuOpen(false);
                                }}
                                className={[
                                  'go-font-display relative min-h-8 rounded-lg border px-1 text-xs font-semibold transition',
                                  selected
                                    ? 'border-[var(--go-accent-border)] bg-[var(--go-accent-soft)] text-[var(--go-accent-text)]'
                                    : 'border-[var(--go-line)] bg-[var(--go-surface-2)]/70 text-[var(--go-text-2)] hover:border-[var(--go-accent-border)] hover:text-[var(--go-text-1)]',
                                ].join(' ')}
                              >
                                <TouchTarget axis="vertical" />
                                {formatStandardRankForLocale(k, locale)}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <span className="go-font-display truncate text-xs font-bold text-[var(--go-text-1)]">
              {gameTitle}
            </span>
          )}
        </div>

        {/* 中区：对称黑白交锋选手铭牌（近藤光 vs 藤原佐为 / 双人碁笥棋盒） */}
        {!isBookDrill && (
          <div className="hidden items-center gap-2 lg:flex">
            <div className="w-[168px] shrink-0 xl:w-[182px]">
              <GoBowlBadge
                color={BLACK}
                label={blackSeat.label}
                avatarCharacter={blackSeat.character}
                avatarMood={blackSeat.character === 'sai' ? spiritMood : undefined}
                customAvatarUrl={blackSeat.character === 'hikaru' ? playerAvatarUrl : undefined}
                captures={currentBoard.captures[BLACK]}
                active={blackActive}
                thinking={blackActive && aiThinking}
                passed={blackPassed}
              />
            </div>
            <span className="go-seal-gold shrink-0 rounded px-2.5 py-1 text-xs font-bold tabular-nums">
              {setupActive ? t('game.setup') : t('common.moveNumber', { n: currentDepth })}
            </span>
            <div className="w-[168px] shrink-0 xl:w-[182px]">
              <GoBowlBadge
                color={WHITE}
                label={whiteSeat.label}
                avatarCharacter={whiteSeat.character}
                avatarMood={whiteSeat.character === 'sai' ? spiritMood : undefined}
                customAvatarUrl={whiteSeat.character === 'hikaru' ? playerAvatarUrl : undefined}
                captures={currentBoard.captures[WHITE]}
                active={whiteActive}
                thinking={whiteActive && aiThinking}
                passed={whitePassed}
              />
            </div>
          </div>
        )}

        {/* 右区：模式切换 + 视角/日夜/声效 + 棋局菜单 */}
        <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
          {isBookDrill && drillState ? (
            <>
              <Button
                variant="secondary"
                size="xs"
                disabled={!drill.prevMistake}
                onClick={() => drill.prevMistake && drillActions.onOpenMistake(drill.prevMistake)}
                aria-label={t('game.prevDrill')}
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{t('game.prevDrill')}</span>
              </Button>
              <Button
                variant="secondary"
                size="xs"
                disabled={!drill.nextMistake}
                onClick={() => drill.nextMistake && drillActions.onOpenMistake(drill.nextMistake)}
                aria-label={t('game.nextDrill')}
              >
                <span className="hidden sm:inline">{t('game.nextDrill')}</span>
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="xs"
                onClick={
                  drillState.returnTo ? drillActions.onReturnFromDrill : drillActions.onBackToBook
                }
              >
                {drillState.returnTo
                  ? drillState.returnTo.view === 'play'
                    ? t('game.backToGame')
                    : t('game.backToReview')
                  : t('nav.drills')}
              </Button>
            </>
          ) : (
            <div className="go-segmented hidden items-center rounded-md p-0.5 sm:flex">
              <button
                type="button"
                onClick={navigation.onSwitchPlay}
                className={[
                  'go-font-display relative inline-flex min-h-7 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold transition',
                  !studyMode
                    ? 'go-segmented-active'
                    : 'text-[var(--go-text-2)] hover:text-[var(--go-text-1)]',
                ].join(' ')}
              >
                <TouchTarget axis="vertical" />
                <Swords className="h-3.5 w-3.5" />
                <span>{t('game.modePlay')}</span>
              </button>
              <button
                type="button"
                onClick={navigation.onSwitchReview}
                className={[
                  'go-font-display relative inline-flex min-h-7 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold transition',
                  studyMode
                    ? 'go-segmented-active'
                    : 'text-[var(--go-text-2)] hover:text-[var(--go-text-1)]',
                ].join(' ')}
              >
                <TouchTarget axis="vertical" />
                <BookOpen className="h-3.5 w-3.5" />
                <span>{t('game.modeReview')}</span>
              </button>
            </div>
          )}

          <IconButton
            size="md"
            onClick={preferenceActions.onToggleBoardPerspective}
            aria-pressed={boardPerspective === 'tilt'}
            title={
              boardPerspective === 'tilt'
                ? t('game.perspectiveTiltTitle')
                : t('game.perspectiveFlatTitle')
            }
            aria-label={t('game.switchPerspective')}
            className="hidden sm:inline-flex"
          >
            <BoardPerspectiveIcon
              tilted={boardPerspective === 'tilt'}
              className={[
                'h-4 w-4',
                boardPerspective === 'tilt' ? 'text-[var(--go-accent)]' : '',
              ].join(' ')}
            />
          </IconButton>
          {preferenceActions.onToggleMoveNumbers && (
            <IconButton
              size="md"
              onClick={preferenceActions.onToggleMoveNumbers}
              aria-pressed={showMoveNumbers}
              title={showMoveNumbers ? t('game.hideNumbers') : t('game.showNumbers')}
              aria-label={showMoveNumbers ? t('game.hideNumbers') : t('game.showNumbers')}
            >
              <Hash
                className={['h-4 w-4', showMoveNumbers ? 'text-[var(--go-accent)]' : ''].join(' ')}
              />
            </IconButton>
          )}
          <IconButton
            size="md"
            onClick={preferenceActions.onToggleTheme}
            title={themeMode === 'night' ? t('game.switchThemeDay') : t('game.switchThemeNight')}
            aria-label={t('nav.themeToggle')}
          >
            {themeMode === 'night' ? (
              <Sun className="h-4 w-4 text-[var(--go-accent)]" />
            ) : (
              <Moon className="h-4 w-4 text-[var(--go-accent)]" />
            )}
          </IconButton>
          <IconButton
            size="md"
            onClick={preferenceActions.onToggleSound}
            title={soundEnabled ? t('game.soundOff') : t('game.soundOn')}
            aria-label={soundEnabled ? t('game.soundOff') : t('game.soundOn')}
          >
            {soundEnabled ? (
              <Volume2 className="h-4 w-4 text-[var(--go-accent)]" />
            ) : (
              <VolumeX className="h-4 w-4" />
            )}
          </IconButton>

          {navigation.onOpenFeedback && (
            <IconButton
              size="md"
              data-feedback-exclude="true"
              onClick={navigation.onOpenFeedback}
              title={t('nav.feedback')}
              aria-label={t('nav.feedback')}
            >
              <MessageSquareWarning className="h-4 w-4" />
            </IconButton>
          )}

          {/* 更多棋局操作菜单 */}
          <div ref={moreRef} className="relative">
            <IconButton
              size="md"
              onClick={() => setMoreMenuOpen((v) => !v)}
              aria-haspopup="menu"
              aria-expanded={moreMenuOpen}
              aria-label={t('game.moreMenu')}
            >
              <MoreHorizontal className="h-4 w-4" />
            </IconButton>
            {moreMenuOpen && (
              <div
                role="menu"
                className="go-lacquer-frame go-font-display go-modal-unfold absolute top-full right-0 z-40 mt-2 w-48 overflow-hidden rounded-lg p-1.5 text-xs"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    navigation.onOpenNewGame();
                  }}
                  className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left hover:bg-[var(--go-surface-2)]"
                >
                  <Plus className="h-3.5 w-3.5 text-[var(--go-accent)]" />
                  <span>{t('newGame.title')}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    onEnterSetupMode();
                  }}
                  className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left hover:bg-[var(--go-surface-2)]"
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                  <span>{t('game.sandboxSetup')}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    preferenceActions.onToggleBoardPerspective();
                  }}
                  className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left hover:bg-[var(--go-surface-2)] sm:hidden"
                >
                  <BoardPerspectiveIcon
                    tilted={boardPerspective !== 'tilt'}
                    className="h-3.5 w-3.5"
                  />
                  <span>{boardPerspective === 'tilt' ? t('game.tiltOff') : t('game.tiltOn')}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    if (studyMode) navigation.onSwitchPlay();
                    else navigation.onSwitchReview();
                  }}
                  className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left hover:bg-[var(--go-surface-2)] sm:hidden"
                >
                  {studyMode ? (
                    <Swords className="h-3.5 w-3.5" />
                  ) : (
                    <BookOpen className="h-3.5 w-3.5" />
                  )}
                  <span>{studyMode ? t('game.switchToPlay') : t('game.switchToReview')}</span>
                </button>
                <div className="my-1 border-t border-[var(--go-line)]" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    navigation.onOpenPhotoImport();
                  }}
                  className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left hover:bg-[var(--go-surface-2)]"
                >
                  <ScanLine className="h-3.5 w-3.5" />
                  <span>{t('home.photoImport')}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    navigation.onImportSgfClick();
                  }}
                  className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left hover:bg-[var(--go-surface-2)]"
                >
                  <FileUp className="h-3.5 w-3.5" />
                  <span>{t('importSgf.title')}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    navigation.onExportSgf();
                  }}
                  className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left hover:bg-[var(--go-surface-2)]"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>{t('game.exportSgf')}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    navigation.onShareLink();
                  }}
                  className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left hover:bg-[var(--go-surface-2)]"
                >
                  <Link2 className="h-3.5 w-3.5" />
                  <span>{t('game.copyLink')}</span>
                </button>
                <div className="my-1 border-t border-[var(--go-line)]" />
                {navigation.onOpenAccount && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      navigation.onOpenAccount?.();
                    }}
                    className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left hover:bg-[var(--go-surface-2)]"
                  >
                    <User className="h-3.5 w-3.5 text-[var(--go-accent)]" />
                    <span>{t('game.accountProfile')}</span>
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    navigation.onOpenSettings();
                  }}
                  className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left hover:bg-[var(--go-surface-2)]"
                >
                  <Settings className="h-3.5 w-3.5" />
                  <span>{t('nav.settings')}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* 窄屏/平板竖屏紧凑对峙条（lg 以下展示） */}
      {!isBookDrill && (
        <div className="flex shrink-0 items-center justify-center gap-1.5 lg:hidden">
          <GoBowlBadge
            color={BLACK}
            label={blackSeat.compactLabel}
            avatarCharacter={blackSeat.character}
            avatarMood={blackSeat.character === 'sai' ? spiritMood : undefined}
            customAvatarUrl={blackSeat.character === 'hikaru' ? playerAvatarUrl : undefined}
            captures={currentBoard.captures[BLACK]}
            active={blackActive}
            thinking={blackActive && aiThinking}
            passed={blackPassed}
          />
          <span className="go-seal-gold shrink-0 rounded px-2 py-0.5 text-xs font-bold tabular-nums">
            {setupActive ? t('game.setup') : t('game.moveBadgeCompact', { n: currentDepth })}
          </span>
          <GoBowlBadge
            color={WHITE}
            label={whiteSeat.compactLabel}
            avatarCharacter={whiteSeat.character}
            avatarMood={whiteSeat.character === 'sai' ? spiritMood : undefined}
            customAvatarUrl={whiteSeat.character === 'hikaru' ? playerAvatarUrl : undefined}
            captures={currentBoard.captures[WHITE]}
            active={whiteActive}
            thinking={whiteActive && aiThinking}
            passed={whitePassed}
          />
        </div>
      )}
    </>
  );
}
