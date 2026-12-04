/**
 * 19 路标准级段位（20级 ~ 6段）自适应升降级与对手走法采样参数
 */
import {
  clampKyu,
  formatStandardRank,
  kyuToHumanSlProfile,
  type PlayerProfileState,
  STRONGEST_KYU,
  WEAKEST_KYU,
} from '../../shared/types';

export interface RankBotParams {
  kyu: number;
  label: string;
  humanSlProfile: string;
  /** 搜索 visits 数（双网 humanSL 模式下少量搜索辅助防低级送死，单网回退时按段位递增） */
  visits: number;
  /** 单网回退模式下的选点温度与门槛 */
  singleNetTemp: number;
  singleNetFloor: number;
  /** 极低级位（15级~20级）偶发模拟漏看局部手段的概率 */
  missProb: number;
}

export function getRankBotParams(kyu: number): RankBotParams {
  const c = clampKyu(kyu);
  // progress: 0.0 (20级) -> 1.0 (6段)
  const progress = (WEAKEST_KYU - c) / (WEAKEST_KYU - STRONGEST_KYU);

  let visits: number;
  if (c >= 12) visits = 4;
  else if (c >= 6) visits = 16;
  else if (c >= 1) visits = 48;
  else if (c >= -2) visits = 120;
  else visits = 280;

  const singleNetTemp = Math.max(0.08, +(1.45 - progress * 1.32).toFixed(2));
  const singleNetFloor = +(0.008 + progress * 0.14).toFixed(3);
  const missProb = c >= 14 ? +((c - 13) * 0.06).toFixed(2) : 0;

  return {
    kyu: c,
    label: formatStandardRank(c),
    humanSlProfile: kyuToHumanSlProfile(c),
    visits,
    singleNetTemp,
    singleNetFloor,
    missProb,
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

/**
 * 双向平滑升降级：
 * - 获胜：直接晋升 1 级（例如 15级 -> 14级，1级 -> 1段），封顶 6段；
 * - 失利：连续失利 2 局（或净输超过 25 子的大败）自动降 1 级保护信心，保底 20级。
 */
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
