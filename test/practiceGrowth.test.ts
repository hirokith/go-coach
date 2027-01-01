import { describe, expect, it } from 'vitest';
import {
  applyPracticeSettlement,
  buildOpponentRankTrend,
  buildPracticeHeatmap28Days,
  evaluateAchievements,
  getPracticeStreakSummary,
  hasLegacyStatsBeforePracticeLog,
  MAX_PRACTICE_DAILY_DAYS,
  MAX_PRACTICE_HISTORY,
  mergeProfilesForSync,
  MIN_PRACTICE_MOVES,
  pickNextAchievement,
  sanitizePracticeDailyCounts,
  sanitizePracticeHistory,
  sanitizeProfileState,
} from '../shared/practiceGrowth';
import { applyGameOutcomeToProfile, createInitialProfile } from '../shared/rankLadder';
import type { PlayerProfileState, PracticeGameRecord } from '../shared/types';
import { loadLocalPlayerProfile, saveLocalPlayerProfile } from '../src/core/gameRouter';

function makeLocalMs(year: number, month: number, day: number, hour = 15, minute = 0): number {
  return new Date(year, month - 1, day, hour, minute, 0, 0).getTime();
}

describe('shared/practiceGrowth core rules', () => {
  it('counts >=10 move AI games idempotently with fixed settledAt and ignores <10 moves', () => {
    const base = createInitialProfile(15);
    const t1 = makeLocalMs(2027, 1, 10, 14, 0);

    // < 10 moves: rank ladder unchanged, not added to practiceHistory
    const shortRank = applyGameOutcomeToProfile(base, 'loss', { marginAbs: 15 });
    const shortSettled = applyPracticeSettlement(base, shortRank.next, {
      gameId: 'g_short_1',
      settledAt: t1,
      opponentKyu: 15,
      outcome: 'loss',
      moveCount: MIN_PRACTICE_MOVES - 1,
      rankStep: shortRank.step,
    });
    expect(shortSettled.feedback.qualifiedPractice).toBe(false);
    expect(shortSettled.nextProfile.practiceHistory).toBeUndefined();
    expect(shortSettled.nextProfile.losses).toBe(1);
    expect(shortSettled.nextProfile.currentKyu).toBe(15);

    // >= 10 moves loss still qualifies as daily practice and unlocks first_game + practice_day_1
    const qualRank = applyGameOutcomeToProfile(base, 'loss', { marginAbs: 8 });
    const qualSettled = applyPracticeSettlement(base, qualRank.next, {
      gameId: 'g_qual_1',
      settledAt: t1,
      opponentKyu: 15,
      outcome: 'loss',
      moveCount: 42,
      rankStep: qualRank.step,
    });
    expect(qualSettled.feedback.qualifiedPractice).toBe(true);
    expect(qualSettled.feedback.dailyGoalCompletedNow).toBe(true);
    expect(qualSettled.feedback.currentStreakDays).toBe(1);
    expect(qualSettled.feedback.newlyUnlockedIds).toEqual(
      expect.arrayContaining(['first_game', 'practice_day_1']),
    );
    expect(qualSettled.nextProfile.practiceHistory).toHaveLength(1);
    expect(qualSettled.nextProfile.practiceHistory?.[0]?.settledAt).toBe(t1);

    // Re-settling same gameId later must be idempotent and keep original fixed settledAt
    const dupSettled = applyPracticeSettlement(qualSettled.nextProfile, qualSettled.nextProfile, {
      gameId: 'g_qual_1',
      settledAt: t1 + 60_000,
      opponentKyu: 10,
      outcome: 'win',
      moveCount: 120,
      rankStep: 'same',
    });
    expect(dupSettled.nextProfile.practiceHistory).toHaveLength(1);
    expect(dupSettled.nextProfile.practiceHistory?.[0]?.settledAt).toBe(t1);
    expect(dupSettled.nextProfile.practiceHistory?.[0]?.opponentKyu).toBe(15);
  });

  it('trims practiceHistory to 100 records while preserving bestPracticeStreakDays high-water mark', () => {
    const startDay = makeLocalMs(2026, 6, 1, 12, 0);
    // Build a 14-day consecutive streak first, followed by 105 later games on scattered days
    const records: PracticeGameRecord[] = [];
    for (let d = 0; d < 14; d++) {
      records.push({
        gameId: `g_streak_${d}`,
        settledAt: startDay + d * 86_400_000,
        opponentKyu: 12,
        outcome: 'win',
        moveCount: 80,
      });
    }

    const withStreak = sanitizeProfileState(
      {
        currentKyu: 10,
        wins: 14,
        losses: 0,
        streak: 14,
        bestKyu: 10,
        mistakeTagCounts: {},
        practiceHistory: records,
      },
      15,
      startDay + 14 * 86_400_000,
    );
    expect(withStreak.bestPracticeStreakDays).toBe(14);

    // Add 105 newer games (pushing all 14 early streak records out of the 100-record window)
    let profile = withStreak;
    const laterBase = makeLocalMs(2026, 9, 1, 10, 0);
    for (let i = 0; i < 105; i++) {
      const ts = laterBase + i * 3_600_000;
      const settled = applyPracticeSettlement(profile, profile, {
        gameId: `g_later_${i}`,
        settledAt: ts,
        opponentKyu: 10,
        outcome: i % 2 === 0 ? 'win' : 'loss',
        moveCount: 50,
        rankStep: 'same',
      });
      profile = settled.nextProfile;
    }

    expect(profile.practiceHistory).toHaveLength(MAX_PRACTICE_HISTORY);
    expect(profile.bestPracticeStreakDays).toBe(14);
    const seals = evaluateAchievements(profile, laterBase + 106 * 3_600_000);
    expect(seals.find((s) => s.id === 'streak_days_14')?.unlocked).toBe(true);
  });

  it('computes cross-day daily goal reset, 28-day heatmap, and opponent-rank trend', () => {
    const day1 = makeLocalMs(2027, 1, 10, 19, 0);
    const day2 = makeLocalMs(2027, 1, 11, 20, 0);
    const day2b = makeLocalMs(2027, 1, 11, 21, 0);
    const day3 = makeLocalMs(2027, 1, 12, 9, 0);
    const day5 = makeLocalMs(2027, 1, 14, 9, 0);

    const profile: PlayerProfileState = {
      currentKyu: 11,
      wins: 2,
      losses: 1,
      streak: 1,
      bestKyu: 11,
      mistakeTagCounts: {},
      practiceHistory: [
        { gameId: 'g_d2b', settledAt: day2b, opponentKyu: 9, outcome: 'draw', moveCount: 150 },
        { gameId: 'g_d2a', settledAt: day2, opponentKyu: 11, outcome: 'win', moveCount: 95 },
        { gameId: 'g_d1', settledAt: day1, opponentKyu: 14, outcome: 'loss', moveCount: 70 },
      ],
    };

    // On day 2 evening: today goal met (2/1), streak = 2
    const sDay2 = getPracticeStreakSummary(profile, day2b);
    expect(sDay2.dailyGoalDone).toBe(true);
    expect(sDay2.todayCount).toBe(2);
    expect(sDay2.currentStreakDays).toBe(2);

    // Cross midnight to day 3 morning: daily goal resets to 0/1, streak preserved at 2 while yesterday active
    const sDay3 = getPracticeStreakSummary(profile, day3);
    expect(sDay3.dailyGoalDone).toBe(false);
    expect(sDay3.todayCount).toBe(0);
    expect(sDay3.currentStreakDays).toBe(2);

    // Skip day 3 & day 4 -> on day 5, currentStreakDays resets to 0, bestStreakDays remains 2
    const sDay5 = getPracticeStreakSummary(profile, day5);
    expect(sDay5.currentStreakDays).toBe(0);
    expect(sDay5.bestStreakDays).toBe(2);

    // 28-day heatmap always has 28 cells ending on anchor day
    const heatmap = buildPracticeHeatmap28Days(profile, day2b);
    expect(heatmap).toHaveLength(28);
    expect(heatmap.at(-1)?.isToday).toBe(true);
    expect(heatmap.at(-1)?.count).toBe(2);
    expect(heatmap.at(-1)?.level).toBe(2);
    expect(heatmap.at(-2)?.count).toBe(1);
    expect(heatmap.at(-2)?.level).toBe(1);

    // Opponent trend is chronological (oldest -> newest)
    const trend = buildOpponentRankTrend(profile);
    expect(trend.map((p) => p.gameId)).toEqual(['g_d1', 'g_d2a', 'g_d2b']);
    expect(trend.map((p) => p.opponentKyu)).toEqual([14, 11, 9]);
    expect(trend.map((p) => p.outcome)).toEqual(['loss', 'win', 'draw']);
  });

  it('derives long-term achievements directly for legacy players and flags legacy start point', () => {
    const legacyProfile: PlayerProfileState = {
      currentKyu: 8,
      wins: 12,
      losses: 6,
      streak: 3,
      bestKyu: 8,
      mistakeTagCounts: {},
    };
    const now = makeLocalMs(2027, 1, 15, 10, 0);
    expect(hasLegacyStatsBeforePracticeLog(legacyProfile)).toBe(true);

    const seals = evaluateAchievements(legacyProfile, now);
    const unlockedIds = seals.filter((s) => s.unlocked).map((s) => s.id);
    expect(unlockedIds).toEqual(
      expect.arrayContaining(['first_game', 'games_10', 'first_win', 'wins_10', 'win_streak_3', 'rank_sdk']),
    );
    // Consistency seals require post-rollout practice log
    expect(seals.find((s) => s.id === 'practice_day_1')?.unlocked).toBe(false);
    expect(seals.find((s) => s.id === 'rank_dan')?.unlocked).toBe(false);

    const next = pickNextAchievement(seals);
    expect(next).not.toBeNull();
    expect(next?.unlocked).toBe(false);
  });

  it('preserves and sanitizes practice fields through localStorage loadLocalPlayerProfile', () => {
    const store = new Map<string, string>();
    const prevWindow = (globalThis as { window?: unknown }).window;
    const prevLocalStorage = (globalThis as { localStorage?: unknown }).localStorage;
    (globalThis as { window?: unknown }).window = {};
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    };

    try {
      const ts = makeLocalMs(2027, 1, 5, 18, 0);
      saveLocalPlayerProfile({
        currentKyu: 12,
        wins: 4,
        losses: 2,
        streak: 2,
        bestKyu: 12,
        mistakeTagCounts: { cut: 2 },
        practiceHistory: [
          { gameId: 'g_valid_1', settledAt: ts, opponentKyu: 12, outcome: 'win', moveCount: 45 },
          // corrupted entries that should be filtered out on load
          { gameId: 'bad id!', settledAt: ts, opponentKyu: 12, outcome: 'win', moveCount: 45 },
          { gameId: 'g_too_short', settledAt: ts, opponentKyu: 12, outcome: 'loss', moveCount: 5 },
        ],
        bestPracticeStreakDays: 5,
        bestWinStreak: 4,
      });

      const loaded = loadLocalPlayerProfile(15);
      expect(loaded.practiceHistory).toHaveLength(1);
      expect(loaded.practiceHistory?.[0]?.gameId).toBe('g_valid_1');
      expect(loaded.bestPracticeStreakDays).toBe(5);
      expect(loaded.bestWinStreak).toBe(4);
    } finally {
      (globalThis as { window?: unknown }).window = prevWindow;
      (globalThis as { localStorage?: unknown }).localStorage = prevLocalStorage;
    }
  });

  it('merges profiles monotonically, deduplicates by gameId, trims to 100, and protects against old clients', () => {
    const t1 = makeLocalMs(2026, 12, 20, 12, 0);
    const t2 = makeLocalMs(2026, 12, 21, 12, 0);
    const t3 = makeLocalMs(2026, 12, 22, 12, 0);

    const cloudProfile: PlayerProfileState = {
      currentKyu: 13,
      wins: 2,
      losses: 1,
      streak: 2,
      bestKyu: 13,
      mistakeTagCounts: {},
      practiceHistory: [
        { gameId: 'g_dev_a2', settledAt: t2, opponentKyu: 13, outcome: 'win', moveCount: 55 },
        { gameId: 'g_dev_a1', settledAt: t1, opponentKyu: 14, outcome: 'win', moveCount: 40 },
      ],
      bestPracticeStreakDays: 6,
      bestWinStreak: 3,
    };

    // Old client without optional growth fields pushes newer core state
    const mergedFromOldClient = mergeProfilesForSync(
      cloudProfile,
      { currentKyu: 12, wins: 3, losses: 1, streak: 3, bestKyu: 12, mistakeTagCounts: {} },
      true,
      t3,
    );
    expect(mergedFromOldClient.currentKyu).toBe(12);
    expect(mergedFromOldClient.practiceHistory?.map((r) => r.gameId)).toEqual(['g_dev_a2', 'g_dev_a1']);
    expect(mergedFromOldClient.bestPracticeStreakDays).toBe(6);
    expect(mergedFromOldClient.bestWinStreak).toBe(3);

    // Pure sanitizePracticeHistory trims >100 items and keeps earliest settledAt on duplicate gameId
    const overflow = Array.from({ length: 120 }, (_, i) => ({
      gameId: `g_trim_${i}`,
      settledAt: t1 + i * 1000,
      opponentKyu: 15,
      outcome: 'win' as const,
      moveCount: 30,
    }));
    const trimmed = sanitizePracticeHistory(overflow, t1 + 200_000);
    expect(trimmed).toHaveLength(100);
    expect(trimmed[0]?.gameId).toBe('g_trim_119');

    const mergedDirect = mergeProfilesForSync(
      { ...createInitialProfile(15), practiceHistory: overflow.slice(0, 80) },
      { ...createInitialProfile(14), practiceHistory: overflow.slice(50, 120) },
      true,
      t1 + 200_000,
    );
    expect(mergedDirect.practiceHistory).toHaveLength(100);
    expect(mergedDirect.currentKyu).toBe(14);
  });

  it('keeps growing streak past 101 consecutive days even though practiceHistory caps at 100', () => {
    const startDay = makeLocalMs(2026, 8, 1, 14, 0);
    let profile = createInitialProfile(15);
    let lastTs = startDay;

    for (let day = 0; day < 101; day++) {
      lastTs = startDay + day * 86_400_000;
      const settled = applyPracticeSettlement(profile, profile, {
        gameId: `g_101d_${day}`,
        settledAt: lastTs,
        opponentKyu: 15,
        outcome: 'win',
        moveCount: 40,
        rankStep: 'same',
      });
      profile = settled.nextProfile;
    }

    expect(profile.practiceHistory).toHaveLength(MAX_PRACTICE_HISTORY);
    expect(Object.keys(profile.practiceDailyCounts ?? {})).toHaveLength(101);
    const summary = getPracticeStreakSummary(profile, lastTs);
    expect(summary.currentStreakDays).toBe(101);
    expect(summary.bestStreakDays).toBe(101);
    expect(profile.bestPracticeStreakDays).toBe(101);

    // Syncing with a legacy client (no practiceDailyCounts / practiceHistory) preserves all 101 days
    const afterLegacySync = mergeProfilesForSync(
      profile,
      { currentKyu: 14, wins: 102, losses: 0, streak: 102, bestKyu: 14, mistakeTagCounts: {} },
      true,
      lastTs + 1000,
    );
    expect(Object.keys(afterLegacySync.practiceDailyCounts ?? {})).toHaveLength(101);
    expect(getPracticeStreakSummary(afterLegacySync, lastTs).currentStreakDays).toBe(101);
  });

  it('preserves early heatmap days and streak when multiple games per day exceed 100 total games', () => {
    // 12 consecutive days * 10 games/day = 120 games -> days 1 & 2 fall out of 100-game history
    const startDay = makeLocalMs(2026, 12, 1, 9, 0);
    let profile = createInitialProfile(15);
    let lastTs = startDay;

    for (let day = 0; day < 12; day++) {
      for (let g = 0; g < 10; g++) {
        lastTs = startDay + day * 86_400_000 + g * 60_000;
        const settled = applyPracticeSettlement(profile, profile, {
          gameId: `g_multi_d${day}_n${g}`,
          settledAt: lastTs,
          opponentKyu: 15,
          outcome: g % 2 === 0 ? 'win' : 'loss',
          moveCount: 35,
          rankStep: 'same',
        });
        profile = settled.nextProfile;
      }
    }

    expect(profile.practiceHistory).toHaveLength(MAX_PRACTICE_HISTORY);
    // Early days 1 & 2 are no longer in practiceHistory, yet remain in streak & 28-day heatmap
    const summary = getPracticeStreakSummary(profile, lastTs);
    expect(summary.currentStreakDays).toBe(12);
    expect(summary.bestStreakDays).toBe(12);
    expect(summary.activeDaysInWindow).toBe(12);
    expect(summary.todayCount).toBe(10);

    const heatmap = buildPracticeHeatmap28Days(profile, lastTs);
    const activeCells = heatmap.filter((c) => c.count > 0);
    expect(activeCells).toHaveLength(12);
    expect(activeCells[0]?.count).toBe(10);
    expect(activeCells[0]?.level).toBe(3);

    // Same-game idempotency: re-settling existing gameId must NOT increment daily count
    const dup = applyPracticeSettlement(profile, profile, {
      gameId: 'g_multi_d11_n9',
      settledAt: lastTs + 5000,
      opponentKyu: 15,
      outcome: 'win',
      moveCount: 50,
      rankStep: 'same',
    });
    expect(getPracticeStreakSummary(dup.nextProfile, lastTs).todayCount).toBe(10);
  });

  it('merges daily counts by per-day max covering deduped history, enforces multi-year cap, keeps reads pure & timezone-safe', () => {
    const now = Date.UTC(2026, 11, 10, 12, 0, 0);
    // Two devices overlap on g_shared and each have distinct games on 2026-12-04 (total 3 unique games on that day)
    const d4a = { gameId: 'g_d4_a', settledAt: Date.parse('2026-12-04T07:00+08:00'), dayKey: '2026-12-04', opponentKyu: 15, outcome: 'win' as const, moveCount: 30 };
    const d4s = { gameId: 'g_d4_s', settledAt: Date.parse('2026-12-04T10:00+08:00'), dayKey: '2026-12-04', opponentKyu: 15, outcome: 'win' as const, moveCount: 30 };
    const d4b = { gameId: 'g_d4_b', settledAt: Date.parse('2026-12-04T11:00+08:00'), dayKey: '2026-12-04', opponentKyu: 15, outcome: 'loss' as const, moveCount: 30 };

    const devA: PlayerProfileState = {
      ...createInitialProfile(15),
      practiceHistory: [d4s, d4a],
      practiceDailyCounts: { '2026-12-01': 3, '2026-12-02': 1, '2026-12-04': 2 },
    };
    const devB: PlayerProfileState = {
      ...createInitialProfile(14),
      practiceHistory: [d4b, d4s],
      practiceDailyCounts: { '2026-12-01': 2, '2026-12-02': 4, '2026-12-03': 1, '2026-12-04': 2 },
    };

    const merged = mergeProfilesForSync(devA, devB, true, now);
    expect(merged.practiceDailyCounts?.['2026-12-01']).toBe(3);
    expect(merged.practiceDailyCounts?.['2026-12-02']).toBe(4);
    expect(merged.practiceDailyCounts?.['2026-12-03']).toBe(1);
    // Deduped merged history has 3 distinct games on 2026-12-04, exceeding each device's individual count of 2
    expect(merged.practiceDailyCounts?.['2026-12-04']).toBe(3);
    expect(merged.bestPracticeStreakDays).toBe(4);

    // Multi-year cap (MAX_PRACTICE_DAILY_DAYS = 1500) & invalid key filtering
    const hugeDaily: Record<string, number> = {
      '2026-02-30': 5, // invalid date
      'not-a-date': 2,
      '2026-05-01': 0, // non-positive
    };
    const baseUtc = Date.UTC(2022, 0, 1, 12, 0, 0);
    for (let i = 0; i < MAX_PRACTICE_DAILY_DAYS + 80; i++) {
      const d = new Date(baseUtc + i * 86_400_000);
      const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
      hugeDaily[key] = 1;
    }
    const cleanDaily = sanitizePracticeDailyCounts(hugeDaily, baseUtc + (MAX_PRACTICE_DAILY_DAYS + 90) * 86_400_000);
    expect(Object.keys(cleanDaily)).toHaveLength(MAX_PRACTICE_DAILY_DAYS);
    expect(cleanDaily['2026-02-30']).toBeUndefined();
    expect(cleanDaily['2026-05-01']).toBeUndefined();

    // Pure read without side effects on frozen legacy profile (only practiceHistory, no practiceDailyCounts)
    const frozenLegacy: PlayerProfileState = Object.freeze({
      currentKyu: 12,
      wins: 2,
      losses: 0,
      streak: 2,
      bestKyu: 12,
      mistakeTagCounts: Object.freeze({}),
      practiceHistory: Object.freeze([d4s, d4a]) as unknown as PracticeGameRecord[],
    });
    expect(() => getPracticeStreakSummary(frozenLegacy, Date.parse('2026-12-04T18:00+08:00'))).not.toThrow();
    expect(() => buildPracticeHeatmap28Days(frozenLegacy, Date.parse('2026-12-04T18:00+08:00'))).not.toThrow();
    expect(() => evaluateAchievements(frozenLegacy, Date.parse('2026-12-04T18:00+08:00'))).not.toThrow();
    expect(frozenLegacy.practiceDailyCounts).toBeUndefined();
  });
});
