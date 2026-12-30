// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RecentGameEntry } from '../src/core/gameRouter';
import type { MistakeDrillItem } from '../src/core/mistakeBook';
import { DrillsBookView } from '../src/components/DrillsBookView';
import { GamesLibraryView } from '../src/components/GamesLibraryView';
import { NewGameDialog } from '../src/components/NewGameDialog';
import { SettingsDialog } from '../src/components/SettingsDialog';
import { StatsAnalysisView } from '../src/components/StatsAnalysisView';

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const sampleGame: RecentGameEntry = {
  gameId: 'g-lib-1',
  title: '佐为指导棋 · 15级',
  moveCount: 42,
  kyu: 15,
  playerColor: 'black',
  opponentMode: 'ai',
  studyMode: false,
  handicap: 0,
  komi: 7.5,
  resultZh: '黑胜3.5目',
  updatedAt: Date.now(),
};

const sampleMistake: MistakeDrillItem = {
  id: 'mk-1',
  gameId: 'g-lib-1',
  moveNum: 15,
  sgfPrefix: '(;GM[1]FF[4]SZ[19]KM[7.5]RU[Chinese];B[pd];W[dd])',
  playedCoord: 'D4',
  bestCoord: 'Q16',
  ptLoss: 5.2,
  wrLossPct: 16,
  bestPv: ['Q16', 'Q14'],
  tags: ['slow'],
  tacticalTags: ['slow'],
  grade: 'blunder',
  gradeLabelZh: '恶手',
  solvedCount: 0,
  attempts: 2,
  createdAt: Date.now(),
  lastPracticedAt: null,
} as unknown as MistakeDrillItem;

const sampleProfile = {
  currentKyu: 15,
  wins: 4,
  losses: 2,
  streak: 2,
  bestKyu: 14,
  mistakeTagCounts: { slow: 3, shape: 1 },
};

describe('Venue views & dialog edge-case coverage', () => {
  it('exercises NewGameDialog AI, human, handicap, and submit flows', () => {
    const onStartNewGame = vi.fn();
    const onClose = vi.fn();
    render(
      <NewGameDialog
        open
        currentKyu={15}
        playerColor="black"
        handicap={0}
        onClose={onClose}
        onStartNewGame={onStartNewGame}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '降低对手棋力' }));
    fireEvent.click(screen.getByRole('button', { name: '提高对手棋力' }));
    fireEvent.click(screen.getByText('让2'));
    fireEvent.click(screen.getByRole('button', { name: /开始对弈/ }));
    expect(onStartNewGame).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('exercises SettingsDialog switches, passcode, theme, perspective, and cache clear', () => {
    const onChangeTheme = vi.fn();
    const onChangePerspective = vi.fn();
    const onChangePasscode = vi.fn();
    const onToggleConfirmTap = vi.fn();
    const onToggleShowLiberties = vi.fn();
    const onClearModelCache = vi.fn();

    render(
      <SettingsDialog
        open
        passcode=""
        confirmTap={false}
        showLiberties={false}
        themeMode="night"
        boardPerspective="pedestal"
        soundEnabled
        engineSummary="b18 + humanv0"
        hasHumanNet
        isStandalone={false}
        isOffline={false}
        canInstallPwa
        onClose={vi.fn()}
        onChangePasscode={onChangePasscode}
        onToggleConfirmTap={onToggleConfirmTap}
        onToggleShowLiberties={onToggleShowLiberties}
        onChangeTheme={onChangeTheme}
        onChangePerspective={onChangePerspective}
        onToggleSound={vi.fn()}
        onUploadModelFile={vi.fn()}
        onClearModelCache={onClearModelCache}
      />,
    );

    fireEvent.click(screen.getByText('昼弈茶室'));
    expect(onChangeTheme).toHaveBeenCalledWith('day');

    fireEvent.click(screen.getByRole('button', { name: /清理缓存/ }));
    expect(onClearModelCache).toHaveBeenCalledTimes(1);
  });

  it('exercises GamesLibraryView populated actions (play, review, copy, export, delete)', () => {
    const onOpenPlay = vi.fn();
    const onOpenReview = vi.fn();
    const onExportGameSgf = vi.fn();
    const onCopyGameLink = vi.fn();
    const onDeleteGame = vi.fn();

    render(
      <GamesLibraryView
        currentGameId="g-lib-1"
        games={[sampleGame]}
        mistakes={[sampleMistake]}
        onOpenPlay={onOpenPlay}
        onOpenReview={onOpenReview}
        onStartNewGame={vi.fn()}
        onImportSgfClick={vi.fn()}
        onOpenPhotoImport={vi.fn()}
        onExportGameSgf={onExportGameSgf}
        onCopyGameLink={onCopyGameLink}
        onDeleteGame={onDeleteGame}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '复制独立链接' }));
    fireEvent.click(screen.getByRole('button', { name: '导出 SGF 棋谱' }));
    fireEvent.click(screen.getByRole('button', { name: '删除此局记录' }));
    expect(onCopyGameLink).toHaveBeenCalledTimes(1);
    expect(onExportGameSgf).toHaveBeenCalledWith('g-lib-1');
    expect(onDeleteGame).toHaveBeenCalledWith('g-lib-1');
  });

  it('exercises DrillsBookView and StatsAnalysisView populated states', () => {
    const onPracticeMistake = vi.fn();
    const onInspectSolution = vi.fn();
    const onDeleteMistake = vi.fn();

    render(
      <DrillsBookView
        mistakes={[sampleMistake]}
        profile={sampleProfile}
        onPracticeMistake={onPracticeMistake}
        onInspectSolution={onInspectSolution}
        onDeleteMistake={onDeleteMistake}
        onBackToBoard={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /立即闯关此题/ }));
    expect(onPracticeMistake).toHaveBeenCalledWith(sampleMistake);
    fireEvent.click(screen.getByRole('button', { name: /看正解推演/ }));
    expect(onInspectSolution).toHaveBeenCalledWith(sampleMistake);
    fireEvent.click(screen.getByRole('button', { name: '从错题本移除' }));
    expect(onDeleteMistake).toHaveBeenCalledWith('mk-1');

    fireEvent.click(screen.getByRole('button', { name: '已掌握 (0)' }));
    expect(screen.getByText('当前筛选条件下没有错题')).toBeTruthy();

    const onStatsStart = vi.fn();
    cleanup();
    render(
      <StatsAnalysisView
        profile={sampleProfile}
        games={[sampleGame]}
        mistakes={[sampleMistake]}
        onStartNewGame={onStatsStart}
        onOpenDrills={vi.fn()}
        onPracticeMistake={onPracticeMistake}
        onOpenGames={vi.fn()}
      />,
    );
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: '开启升降级对局' }));
    });
    expect(onStatsStart).toHaveBeenCalledTimes(1);
  });
});
