// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyPracticeSettlement, evaluateAchievements, pickNextAchievement } from '../shared/practiceGrowth';
import { applyGameOutcomeToProfile, createInitialProfile } from '../shared/rankLadder';
import type { PlayerProfileState } from '../shared/types';
import { BoardScoringOverlay } from '../src/components/BoardScoringOverlay';
import { HomeView } from '../src/components/HomeView';
import { StatsAnalysisView } from '../src/components/StatsAnalysisView';
import { BLACK, pt } from '../src/core/board19';
import { GameTree19 } from '../src/core/sgf';
import { useScoringAndJudgment } from '../src/hooks/useScoringAndJudgment';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const noop = () => {};

describe('HomeView daily goal, real next-seal progress & midnight refresh', () => {
  it('renders 0% real progress for new players instead of fake streak progress and updates across midnight', () => {
    vi.useFakeTimers();
    const beforeMidnight = new Date(2027, 0, 10, 23, 59, 58, 0);
    vi.setSystemTime(beforeMidnight);

    const onOpenStats = vi.fn();
    const freshProfile = createInitialProfile(15);
    const { rerender } = render(
      <HomeView
        profile={freshProfile}
        recentGames={[]}
        mistakes={[]}
        themeMode="night"
        soundEnabled={false}
        onToggleTheme={noop}
        onToggleSound={noop}
        onOpenSettings={noop}
        onStartQuickGame={noop}
        onOpenPlay={noop}
        onOpenReview={noop}
        onPracticeMistake={noop}
        onOpenPhotoImport={noop}
        onImportSgfClick={noop}
        onOpenGamesLibrary={noop}
        onOpenDrillsBook={noop}
        onOpenStats={onOpenStats}
      />,
    );

    // Brand new player: real 0% daily bar and real 0% next-seal bar (no fake 30%!)
    expect(screen.getByTestId('daily-goal-bar').style.width).toBe('0%');
    expect(screen.getByTestId('next-seal-bar').style.width).toBe('0%');
    expect(screen.getByText(/今日完成 0\/1 局 AI 对局/)).toBeTruthy();

    fireEvent.click(screen.getByTestId('home-next-seal-btn'));
    expect(onOpenStats).toHaveBeenCalledTimes(1);

    // Complete 1 qualifying AI game today -> 1/1 done (100%)
    const doneProfile: PlayerProfileState = {
      ...freshProfile,
      wins: 1,
      streak: 1,
      bestKyu: 15,
      practiceHistory: [
        {
          gameId: 'g_today_1',
          settledAt: new Date(2027, 0, 10, 21, 0, 0, 0).getTime(),
          opponentKyu: 15,
          outcome: 'win',
          moveCount: 40,
        },
      ],
      bestPracticeStreakDays: 1,
    };
    rerender(
      <HomeView
        profile={doneProfile}
        recentGames={[]}
        mistakes={[]}
        themeMode="night"
        soundEnabled={false}
        onToggleTheme={noop}
        onToggleSound={noop}
        onOpenSettings={noop}
        onStartQuickGame={noop}
        onOpenPlay={noop}
        onOpenReview={noop}
        onPracticeMistake={noop}
        onOpenPhotoImport={noop}
        onImportSgfClick={noop}
        onOpenGamesLibrary={noop}
        onOpenDrillsBook={noop}
        onOpenStats={onOpenStats}
      />,
    );
    expect(screen.getByTestId('daily-goal-bar').style.width).toBe('100%');
    expect(screen.getByText(/今日目标已达成/)).toBeTruthy();

    // Advance past local midnight into Jan 11 -> daily goal automatically resets to 0/1!
    act(() => {
      vi.advanceTimersByTime(3500);
    });
    expect(screen.getByTestId('daily-goal-bar').style.width).toBe('0%');
    expect(screen.getByText(/今日完成 0\/1 局 AI 对局/)).toBeTruthy();
  });
});

describe('BoardScoringOverlay settlement positive feedback (win & loss)', () => {
  it('shows instant positive feedback, newly unlocked seals, and keeps Full Review CTA even on a loss', () => {
    const prev = createInitialProfile(15);
    const ranked = applyGameOutcomeToProfile(prev, 'loss', { marginAbs: 6.5 });
    const settled = applyPracticeSettlement(prev, ranked.next, {
      gameId: 'g_loss_feedback_1',
      settledAt: new Date(2027, 0, 12, 16, 0, 0, 0).getTime(),
      opponentKyu: 15,
      outcome: 'loss',
      moveCount: 54,
      rankStep: ranked.step,
    });

    const onReview = vi.fn();
    const onNewGame = vi.fn();

    render(
      <BoardScoringOverlay
        mode="finished"
        opponentMode="ai"
        playerNumColor={BLACK}
        headlineZh="白胜 6.5 目"
        winner={2}
        resultCode="W+6.5"
        resultMarginAbs={6.5}
        growthFeedback={settled.feedback}
        onRequestGameSummary={onReview}
        onStartNewGame={onNewGame}
        onClose={noop}
      />,
    );

    expect(screen.getByTestId('settlement-growth-feedback')).toBeTruthy();
    expect(screen.getByText(/今日 1 局 AI 目标已达成/)).toBeTruthy();
    expect(screen.getByTestId('settlement-new-achievements')).toBeTruthy();
    expect(screen.getByText('初试纹枰')).toBeTruthy();
    expect(screen.getByText('今日落子')).toBeTruthy();
    expect(screen.getByText(/每一盘完整终局都在沉淀棋感/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '整盘复盘' }));
    expect(onReview).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '再来一局' }));
    expect(onNewGame).toHaveBeenCalledTimes(1);
  });

  it('shows gentle short-game note when <10 moves while still displaying next seal progress', () => {
    const prev = createInitialProfile(15);
    const achievements = evaluateAchievements(prev, Date.now());
    render(
      <BoardScoringOverlay
        mode="finished"
        opponentMode="ai"
        playerNumColor={BLACK}
        headlineZh="白中盘胜"
        winner={2}
        resultCode="W+R"
        growthFeedback={{
          qualifiedPractice: false,
          minMovesRequired: 10,
          moveCount: 4,
          dailyGoalCompletedNow: false,
          dailyGoalDone: false,
          todayPracticeCount: 0,
          dailyGoalTarget: 1,
          currentStreakDays: 0,
          bestStreakDays: 0,
          rankStep: 'same',
          opponentKyu: 15,
          nextKyu: 15,
          outcome: 'loss',
          newlyUnlockedIds: [],
          nextAchievement: pickNextAchievement(achievements),
        }}
        onRequestGameSummary={noop}
        onClose={noop}
      />,
    );
    expect(screen.getByText(/本局 4 手/)).toBeTruthy();
    expect(screen.getByText(/下一印章/)).toBeTruthy();
    expect(screen.getByText(/满 10 手 AI 终局/)).toBeTruthy();
  });
});

describe('StatsAnalysisView heatmap, opponent-rank trend, seal wall & legacy notice', () => {
  it('renders 28-day heatmap, opponent-rank chart with disclaimer, 12-seal wall & legacy start-point notice', () => {
    const now = new Date(2027, 0, 15, 18, 0, 0, 0);
    vi.useFakeTimers();
    vi.setSystemTime(now);

    const profile: PlayerProfileState = {
      currentKyu: 10,
      wins: 12,
      losses: 5,
      streak: 3,
      bestKyu: 9,
      mistakeTagCounts: {},
      practiceHistory: [
        {
          gameId: 'g_t1',
          settledAt: new Date(2027, 0, 14, 19, 0, 0, 0).getTime(),
          opponentKyu: 12,
          outcome: 'loss',
          moveCount: 68,
        },
        {
          gameId: 'g_t2',
          settledAt: new Date(2027, 0, 15, 15, 0, 0, 0).getTime(),
          opponentKyu: 10,
          outcome: 'win',
          moveCount: 102,
        },
      ],
      bestPracticeStreakDays: 2,
      bestWinStreak: 3,
    };

    render(
      <StatsAnalysisView
        profile={profile}
        games={[]}
        mistakes={[]}
        onStartNewGame={noop}
        onOpenDrills={noop}
        onPracticeMistake={noop}
        onOpenGames={noop}
      />,
    );

    // Legacy start-point notice shown since 17 historical games > 2 logged practice records
    expect(screen.getByTestId('legacy-data-notice')).toBeTruthy();

    // 28-day heatmap has 28 cells
    const heatmapCard = screen.getByTestId('practice-heatmap-card');
    expect(heatmapCard.querySelectorAll('[data-day-key]').length).toBe(28);
    expect(screen.getByText(/连续 2 天/)).toBeTruthy();

    // Opponent-rank trend chart with explicit non-rating disclaimer & win/loss markers
    const trendCard = screen.getByTestId('opponent-trend-card');
    expect(trendCard.textContent).toContain('不代表真实棋力');
    expect(trendCard.querySelectorAll('[data-outcome="win"]').length).toBe(1);
    expect(trendCard.querySelectorAll('[data-outcome="loss"]').length).toBe(1);

    // 12-seal achievement wall & category filtering
    const wall = screen.getByTestId('achievement-seal-wall');
    expect(wall.querySelectorAll('[data-seal-id]').length).toBe(12);
    expect(wall.querySelector('[data-seal-id="rank_sdk"]')?.getAttribute('data-unlocked')).toBe('true');

    fireEvent.click(screen.getByRole('tab', { name: '每日坚持' }));
    expect(wall.querySelectorAll('[data-seal-id]').length).toBe(4);
  });
});

describe('useScoringAndJudgment integration with >=10 move practice settlement', () => {
  function playMoves(tree: GameTree19, count: number) {
    let idx = 0;
    for (let y = 2; y < 17 && idx < count; y++) {
      for (let x = 2; x < 17 && idx < count; x++) {
        tree.play(pt(x, y));
        idx++;
      }
    }
  }

  it('records pre-promotion opponentKyu for >=10 move AI games and skips practiceHistory for <10 moves', () => {
    const longTree = new GameTree19();
    playMoves(longTree, 12);

    let currentProfile = createInitialProfile(14);
    const setProfile = vi.fn((updater: PlayerProfileState | ((p: PlayerProfileState) => PlayerProfileState)) => {
      currentProfile = typeof updater === 'function' ? updater(currentProfile) : updater;
    });

    const { result } = renderHook(() =>
      useScoringAndJudgment({
        initialScoringState: null,
        treeRef: { current: longTree },
        engineRef: { current: null },
        engineReady: null,
        gameId: 'g_long_ai_1',
        playerColor: 'black',
        playerNumColor: BLACK,
        opponentModeRef: { current: 'ai' },
        isWorkbenchView: true,
        boardVersion: 1,
        currentKyuRef: { current: 14 },
        activeViewRef: { current: 'play' },
        factsMapRef: { current: new Map() },
        settledGamesRef: { current: new Set<string>() },
        abortAiInFlight: vi.fn(),
        bumpTree: vi.fn(),
        getCurrentGameTitle: () => 'AI 14级',
        syncGame: vi.fn(),
        recordOutcome: vi.fn(),
        setProfile,
        profile: currentProfile,
        triggerLevelBanner: vi.fn(),
        setRecentGames: vi.fn(),
        setAnalyzingMove: vi.fn(),
        onClearBoardOverlays: vi.fn(),
        onSnapshotSaved: vi.fn(),
      }),
    );

    act(() => {
      result.current.finalizeGameSettlement({
        resultCode: 'B+5.5',
        resultZh: '黑胜 5.5 目',
        winner: BLACK,
        marginAbs: 5.5,
      });
    });

    // Original rank ladder promoted 14k -> 13k; practiceHistory recorded opponentKyu=14 (actual opponent!)
    expect(currentProfile.currentKyu).toBe(13);
    expect(currentProfile.wins).toBe(1);
    expect(currentProfile.practiceHistory).toHaveLength(1);
    expect(currentProfile.practiceHistory?.[0]?.opponentKyu).toBe(14);
    expect(currentProfile.practiceHistory?.[0]?.moveCount).toBe(12);
    expect(result.current.scoringState?.growthFeedback?.qualifiedPractice).toBe(true);
    expect(result.current.scoringState?.growthFeedback?.newlyUnlockedIds).toContain('first_win');

    // Now verify <10 moves does NOT append to practiceHistory
    const shortTree = new GameTree19();
    playMoves(shortTree, 4);
    const shortProfileStart = createInitialProfile(15);
    let shortProfile = shortProfileStart;
    const { result: shortHook } = renderHook(() =>
      useScoringAndJudgment({
        initialScoringState: null,
        treeRef: { current: shortTree },
        engineRef: { current: null },
        engineReady: null,
        gameId: 'g_short_ai_1',
        playerColor: 'black',
        playerNumColor: BLACK,
        opponentModeRef: { current: 'ai' },
        isWorkbenchView: true,
        boardVersion: 1,
        currentKyuRef: { current: 15 },
        activeViewRef: { current: 'play' },
        factsMapRef: { current: new Map() },
        settledGamesRef: { current: new Set<string>() },
        abortAiInFlight: vi.fn(),
        bumpTree: vi.fn(),
        getCurrentGameTitle: () => 'AI 15级',
        syncGame: vi.fn(),
        recordOutcome: vi.fn(),
        setProfile: (u) => {
          shortProfile = typeof u === 'function' ? u(shortProfile) : u;
        },
        profile: shortProfileStart,
        setRecentGames: vi.fn(),
        setAnalyzingMove: vi.fn(),
        onClearBoardOverlays: vi.fn(),
        onSnapshotSaved: vi.fn(),
      }),
    );

    act(() => {
      shortHook.current.handleManualResign();
    });
    expect(shortProfile.losses).toBe(1);
    expect(shortProfile.practiceHistory).toBeUndefined();
    expect(shortHook.current.scoringState?.growthFeedback?.qualifiedPractice).toBe(false);
  });
});
