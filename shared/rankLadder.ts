/**
 * 前后端共享的玩家段位档案工厂与自适应升降级纯函数
 */
import {
  clampKyu,
  type PlayerProfileState,
  STRONGEST_KYU,
  WEAKEST_KYU,
} from './types';

export type ProfileLevelStep = 'up' | 'down' | 'same' | 'top' | 'bottom';

export function createInitialProfile(startKyu = 15): PlayerProfileState {
  return {
    currentKyu: clampKyu(startKyu),
    wins: 0,
    losses: 0,
    streak: 0,
    bestKyu: null,
    mistakeTagCounts: {},
  };
}

export function applyGameOutcomeToProfile(
  profile: PlayerProfileState,
  outcome: 'win' | 'loss' | 'draw',
  opts: { marginAbs?: number; mistakeTags?: string[] } = {},
): { next: PlayerProfileState; step: ProfileLevelStep } {
  const tagCounts = { ...profile.mistakeTagCounts };
  for (const tag of opts.mistakeTags ?? []) {
    tagCounts[tag] = (tagCounts[tag] ?? 0) + 1;
  }

  if (outcome === 'win') {
    const playedKyu = profile.currentKyu;
    const bestKyu = profile.bestKyu === null ? playedKyu : Math.min(profile.bestKyu, playedKyu);
    if (playedKyu <= STRONGEST_KYU) {
      return {
        next: {
          ...profile,
          wins: profile.wins + 1,
          streak: Math.max(1, profile.streak + 1),
          bestKyu,
          mistakeTagCounts: tagCounts,
        },
        step: 'top',
      };
    }
    return {
      next: {
        ...profile,
        currentKyu: clampKyu(playedKyu - 1),
        wins: profile.wins + 1,
        streak: Math.max(1, profile.streak + 1),
        bestKyu,
        mistakeTagCounts: tagCounts,
      },
      step: 'up',
    };
  }

  if (outcome === 'loss') {
    const nextStreak = Math.min(-1, profile.streak - 1);
    const heavyLoss = (opts.marginAbs ?? 0) >= 25;
    const shouldDemote = nextStreak <= -2 || heavyLoss;

    if (!shouldDemote) {
      return {
        next: {
          ...profile,
          losses: profile.losses + 1,
          streak: nextStreak,
          mistakeTagCounts: tagCounts,
        },
        step: 'same',
      };
    }

    if (profile.currentKyu >= WEAKEST_KYU) {
      return {
        next: {
          ...profile,
          losses: profile.losses + 1,
          streak: nextStreak,
          mistakeTagCounts: tagCounts,
        },
        step: 'bottom',
      };
    }

    return {
      next: {
        ...profile,
        currentKyu: clampKyu(profile.currentKyu + 1),
        losses: profile.losses + 1,
        streak: 0,
        mistakeTagCounts: tagCounts,
      },
      step: 'down',
    };
  }

  return {
    next: { ...profile, mistakeTagCounts: tagCounts },
    step: 'same',
  };
}
