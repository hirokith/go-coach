/**
 * 19 路国内标准级段位（25级 ~ 6段）自适应升降级与本土化棋力标定参数
 *
 * 将国内少儿考级/野狐段位换算为 KataGo `humanv0` 拟真人类策略网档位（rank_18k ~ rank_2k），
 * 10级~25级由本土启蒙行为模型接管，3段~6段走深度 MCTS 树搜索。
 */
import {
  chineseKyuToOgsEffectiveKyu,
  clampKyu,
  formatStandardRank,
  kyuToHumanSlProfile,
  type PlayerProfileState,
  STRONGEST_KYU,
  WEAKEST_KYU,
} from '../../shared/types';

export interface RankBotParams {
  kyu: number;
  ogsEffectiveKyu: number;
  label: string;
  humanSlProfile: string;
  visits: number;
}

export function getRankBotParams(kyu: number): RankBotParams {
  const c = clampKyu(kyu);
  const ogsEffectiveKyu = chineseKyuToOgsEffectiveKyu(c);

  // 国内 25级 ~ 1级 (c >= 1)：1 visit 纯策略分布抽样，杜绝深算超纲；
  // 国内 1段 ~ 2段 (c = 0 / -1)：8~16 visits 轻搜，让亏损惩罚在已搜索候选间生效；
  // 国内 3段 ~ 6段 (c <= -2)：逐步加深 MCTS 算路
  let visits: number;
  if (c >= 1) visits = 1;
  else if (c === 0) visits = 8;
  else if (c === -1) visits = 16;
  else if (c === -2) visits = 36;
  else if (c === -3) visits = 96;
  else if (c === -4) visits = 180;
  else visits = 280;

  return {
    kyu: c,
    ogsEffectiveKyu,
    label: formatStandardRank(c),
    humanSlProfile: kyuToHumanSlProfile(c),
    visits,
  };
}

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
): { next: PlayerProfileState; step: 'up' | 'down' | 'same' | 'top' | 'bottom' } {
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
