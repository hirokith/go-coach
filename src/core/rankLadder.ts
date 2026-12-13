/**
 * 19 路国内标准级段位（25级 ~ 6段）自适应升降级与本土化棋力标定参数
 *
 * 解决欧美 OGS/KaTrain 级位比国内少儿考级/野狐紧 5~6.5 级的问题：
 * 先通过 `chineseKyuToOgsEffectiveKyu` 换算为等效 OGS 级位再计算视野抽样数 `nMoves`：
 * - 国内 25级 (空盘): 仅看 2 个点（零基础启蒙）
 * - 国内 20级 (空盘): 仅看 4 个点（吃子入门）
 * - 国内 15级 (空盘): 仅看 ~8 个点（刚上 19 路新手，经常漏看大场与定式）
 * - 国内 10级 (空盘): 看 ~22 个点
 * - 国内 5级  (空盘): 看 ~52 个点
 * - 国内 1段  (空盘): 看 ~108 个点
 */
import {
  BOARD_AREA_19,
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

export function computeKaTrainCalibratedPickN19(chineseKyu: number, legalCount: number): number {
  if (legalCount <= 1) return 1;
  const kyuRank = chineseKyuToOgsEffectiveKyu(chineseKyu);
  const boardSquares = BOARD_AREA_19; // 361
  const normLegMoves = legalCount / boardSquares;

  const origCalibAveModRank =
    0.063015 + (0.7624 * boardSquares) / Math.pow(10, -0.05737 * kyuRank + 1.9482);

  const exponentTerm =
    3.002 * normLegMoves * normLegMoves - normLegMoves - 0.034889 * kyuRank - 0.5097;

  const modifiedCalibAveModRank =
    (0.3931 +
      0.6559 * normLegMoves * Math.exp(-1 * exponentTerm * exponentTerm) -
      0.01093 * kyuRank) *
    origCalibAveModRank;

  const denominator = Math.max(0.25, 1.31165 * (modifiedCalibAveModRank + 1) - 0.082653);
  const nMoves = Math.round((boardSquares * normLegMoves) / denominator);
  return Math.max(2, Math.min(legalCount, nMoves));
}

export function getRankBotParams(kyu: number): RankBotParams {
  const c = clampKyu(kyu);
  const ogsEffectiveKyu = chineseKyuToOgsEffectiveKyu(c);

  // 国内 25级 ~ 2段 (c >= -1)：1 visit 纯策略分布抽样，杜绝深算超纲；
  // 国内 3段 ~ 6段 (c <= -2)：逐步加深 MCTS 算路
  let visits: number;
  if (c >= -1) visits = 1;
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
