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
} from '../../shared/types';

export {
  applyGameOutcomeToProfile,
  createInitialProfile,
  type ProfileLevelStep,
} from '../../shared/rankLadder';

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
