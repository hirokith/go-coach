/**
 * 19×19 搜索引擎与拟真对弈策略调参常量集中归档（不依赖 @tensorflow/tfjs）
 *
 * 所有阈值与权重均保留既有实测参数，仅做归集与用途标注，便于后续回溯与单测断言。
 */
import { N } from '../core/board19';

/** PUCT 树搜索核心超参数与批评估默认配置 */
export const MCTS_SEARCH_TUNING = {
  /** 基础探索系数 cPUCT */
  cpuct: 1.05,
  /** 访问次数增长对探索项的对数放大系数 */
  cpuctLog: 0.45,
  /** cPUCT 对数平滑基数 */
  cpuctBase: 500,
  /** 非根节点首次访问价值折减（FPU Reduction） */
  fpuReduction: 0.2,
  /** 根节点首次访问价值折减（略低于内层以鼓励多选点对比） */
  rootFpuReduction: 0.1,
  /** 静态目差效用权重（防止胜率饱和区忽视大幅盈亏） */
  staticScore: 0.1,
  /** 相对根局面中心目差的动态效用权重 */
  dynamicScore: 0.3,
  /** 19 路目差反正切缩放因子（scoreScale = 0.75 * N = 14.25） */
  scoreScaleFactor: 0.75,
  /** 19 路目差效用缩放尺度（arctan(x / scoreScale) * 2 / π） */
  scoreScale: 0.75 * N,
  /** 提取主要变例（PV）时子节点所需的最小访问次数 */
  pvMinVisits: 2,
  /** 终局双停一手后给最后停手方的轻微效用偏移，鼓励尽早收敛 */
  endBonus: 0.1,
  /** sqrt(total + ε) 中的数值平滑项，避免根节点 0 访问时探索项归零 */
  visitSqrtEpsilon: 0.01,
  /** 开局前 N 手在根节点折叠 D4 对称等效点以集中搜索预算 */
  symmetryFoldMaxMoveCount: 6,
  /** 单次搜索默认最大耗时（毫秒） */
  defaultMaxTimeMs: 15000,
  /** toAnalysis 默认返回的最大候选着法数 */
  defaultMaxCandidates: 12,
  /** 提取 PV 的默认最大深度 */
  defaultPvMaxLen: 6,
  /** 送入 V7 特征的最近着法历史长度 */
  recentHistoryLen: 6,
  /** 送入 V7 特征的棋盘历史快照帧数（当前 + 前 2 帧） */
  snapshotHistoryLen: 3,
  /** BatchedNetEvaluator19 默认最大批大小 */
  defaultMaxBatch: 8,
  /** BatchedNetEvaluator19 默认 LRU 评估缓存上限 */
  defaultMaxCacheSize: 8000,
} as const;

/** 死子判定与实时形势判断阈值 */
export const TERRITORY_TUNING = {
  /** 棋块平均己方归属度低于 -threshold 时判为死子 */
  deadStoneOwnershipThreshold: 0.38,
  /** 空点归属度 |own| >= threshold 计为稳固实空 */
  firmTerritoryOwnershipThreshold: 0.52,
  /** 判断盘面已明确归属点占比的默认阈值 */
  settledOwnershipThreshold: 0.55,
  /** 贴目后净目差绝对值小于该值视为均势 */
  evenLeadThreshold: 1.0,
  /** 缺少引擎胜率时用目差估算黑棋胜率的缩放尺度 */
  fallbackWinrateScale: 12,
} as const;

/** 终局停一手收束、认输与提议点目策略阈值 */
export const ENDGAME_POLICY_TUNING = {
  /** AI 主动停一手所需的最小手数 */
  proactivePassMinMoveCount: 150,
  /** 玩家先停一手后 AI 考虑礼貌响应所需的最小手数 */
  replyPassMinMoveCount: 20,
  /** AI 主动停一手的主网 pass 先验阈值 */
  proactivePassPolicyThreshold: 0.55,
  /** 响应玩家 PASS 的主网 pass 先验阈值 */
  replyPassPolicyThreshold: 0.025,
  /** 响应玩家 PASS 的人类网 pass 先验阈值 */
  replyPassHumanPolicyThreshold: 0.035,
  /** 主动停一手时，非自眼合法空点所需的最小 |ownership| */
  proactiveEmptySettledThreshold: 0.74,
  /** 响应 PASS 时，视为疑似单官/半中立点的 |ownership| 上限 */
  replySemiNeutralThreshold: 0.35,
  /** 响应 PASS 时，允许残留的纯单官/半中立空点上限 */
  replyMaxSemiNeutralPoints: 2,
  /** 响应 PASS 时，低于该 |ownership| 的非中立空点视为未定边界 */
  replyUnsettledThreshold: 0.62,
  /** 死活未定棋块平均 |ownership| 阈值（低于此值拒绝停一手） */
  settledChainOwnershipThreshold: 0.48,
  /** 大局已定时允许直接投子认输的最高级位（kyu <= 2，即 2级~6段） */
  resignMaxKyu: 2,
  /** AI 认输所需的最小手数 */
  resignMinMoveCount: 120,
  /** AI 认输所需的最小落后目数 */
  resignMinDeficitPts: 35,
  /** 判定大局已定的 AI 胜率上限 */
  decidedWinrateThreshold: 0.01,
  /** 初中级大局已定提议点目所需的最小手数 */
  countingMinMoveCount: 160,
  /** 初中级大局已定提议点目所需的最小落后目数 */
  countingMinDeficitPts: 45,
  /** 初中级提议点目所需的全盘明确归属占比下限 */
  countingMinSettledRatio: 0.7,
  /** 去死子后单个连通未归属空区达到该点数即判为大片未封口（正常终局单官 1~2 点，双活公气 1~4 点） */
  countingRiskMinLargestUnassignedRegion: 6,
  /** 去死子后全盘未归属空点总计达到该点数即判为边界未收完（正常收官仅剩 0~8 个零星单官/公气） */
  countingRiskMinUnassignedPoints: 12,
  /** 实际数子/数目 owner===0 但 |ownership| >= settledOwnershipThreshold 的点数达到该值即判为归属已明但未封口漏算 */
  countingRiskMinClaimedUnassignedPoints: 4,
  /** 寻找非 PASS 替代手时，已封口且归属强于该阈值的己方实空填子与对方实空送死视为无意义着法 */
  meaningfulMoveSettledOwnThreshold: 0.75,
  /** 主动停手检查中，无大片未封口且最大未归属区 <= 4 时，低于该 |ownership| 的自打吃点视为双活公气不阻断停手 */
  sekiSelfAtariNeutralThreshold: 0.35,
} as const;

/** 国内标准级段位（25级 ~ 6段）选点与拟人行为模型调参 */
export const MOVE_POLICY_TUNING = {
  /** 本土启蒙新手模型接管的最高级位（kyu >= 10，即 25级~10级） */
  beginnerMinKyu: 10,
  /** 人类网双网采样适用的最低段位值（kyu >= -1，即 9级~2段） */
  humanDualNetMinKyu: -1,
  /** 人类网分支叠加主网亏损惩罚的最高段位值（kyu <= 0，即 1段~2段） */
  humanLossPenaltyMaxKyu: 0,
  /** 走深度 MCTS 访问量择优的最低段位（kyu <= -2，即 3段~6段） */
  highDanMaxKyu: -2,
  /** 高段位直接贪心取一选的最低段位（kyu <= -4，即 5段~6段） */
  greedyHighDanMaxKyu: -4,

  // —— 一气提子/救打吃本能反射与二气追吃习性 ——
  /** 初学者愿意主动救出的己方被打吃棋块最小子数 */
  noviceSaveMinChainSize: 2,
  /** 救打吃后该点至少需具备的气数（libsAfter(p, me, 3) >= 2） */
  noviceSaveMinLibsAfter: 2,
  /** 追着叫吃的敌方棋块当前气数 */
  noviceChaseTargetLibs: 2,
  /** 发起叫吃后落子自身至少需保留的气数 */
  noviceChaseMinLibsAfter: 2,
  /** 追吃时优先响应上一手附近的曼哈顿距离上限 */
  noviceChaseLocalMaxDist: 4,
  /** 10级一气反射基准察觉概率 */
  noviceReflexBaseProb: 0.88,
  /** 每降 1 级一气反射察觉概率的递减斜率 */
  noviceReflexSlopePerKyu: 0.036,
  /** 一气反射察觉概率下限（25级） */
  noviceReflexMinProb: 0.34,
  /** 一气反射察觉概率上限（10级） */
  noviceReflexMaxProb: 0.88,
  /** 见二气就追叫吃习性生效的最低级位（含） */
  noviceChaseMinKyu: 13,
  /** 见二气就追叫吃习性生效的最高级位（含） */
  noviceChaseMaxKyu: 23,
  /** 吃子追打高概率分界级位（>= 15级为高概率） */
  noviceChaseHighKyuCutoff: 15,
  /** 15级~23级追打吃触发概率 */
  noviceChaseHighProb: 0.42,
  /** 13级~14级追打吃触发概率 */
  noviceChaseLowProb: 0.25,

  // —— 国内 25级~10级本土新手钟形分布与贴身扭打参数 ——
  /** 自打吃过滤最小块数切换级位 */
  beginnerSelfAtariHighKyuCutoff: 18,
  /** 18级及以上自打吃过滤最小棋块子数 */
  beginnerSelfAtariHighMinChain: 4,
  /** 10级~17级自打吃过滤最小棋块子数 */
  beginnerSelfAtariLowMinChain: 3,
  /** 吃子入门期与初学围空期的级位分界 */
  beginnerTierCutoffKyu: 15,
  /** 15级~25级钟形分布中心名次基准 */
  beginnerTargetRankHighBase: 58,
  /** 15级~25级钟形分布中心名次斜率 */
  beginnerTargetRankHighSlope: 8.5,
  /** 10级~14级钟形分布中心名次基准 */
  beginnerTargetRankLowBase: 12,
  /** 10级~14级钟形分布中心名次斜率 */
  beginnerTargetRankLowSlope: 9.5,
  /** 15级~25级钟形分布标准差基准 */
  beginnerSigmaHighBase: 38,
  /** 15级~25级钟形分布标准差斜率 */
  beginnerSigmaHighSlope: 4.5,
  /** 10级~14级钟形分布标准差基准 */
  beginnerSigmaLowBase: 14,
  /** 10级~14级钟形分布标准差斜率 */
  beginnerSigmaLowSlope: 5.0,
  /** 基础概率地板切换级位 */
  beginnerFloorHighKyuCutoff: 18,
  /** 18级及以上基础概率地板 */
  beginnerFloorHigh: 0.08,
  /** 10级~17级基础概率地板 */
  beginnerFloorLow: 0.015,
  /** 15级~25级抑制正规星小目/定式点的前 N 名数量 */
  beginnerSuppressTopN: 8,
  /** 15级~25级前 N 名定式点权重抑制系数 */
  beginnerSuppressFactor: 0.1,
  /** 贴身跟手强度计算级位偏移（(kyu - 9) / 7.5） */
  beginnerFollowOffsetKyu: 9,
  /** 贴身跟手强度计算分母 */
  beginnerFollowDivisor: 7.5,
  /** 贴身跟手强度下限 */
  beginnerFollowMin: 0.12,
  /** 贴身跟手强度上限 */
  beginnerFollowMax: 1.0,
  /** 距上一手曼哈顿距离 1..4 的跟手加权系数（索引对应距离） */
  beginnerFollowDistBoosts: [0, 5.8, 4.0, 2.0, 0.7] as const,
  /** 贴靠已有棋子偏好生效的最低级位 */
  beginnerTouchMinKyu: 14,
  /** 相邻已有棋子时的权重放大系数 */
  beginnerTouchBoost: 1.1,
  /** 一路边缘落子惩罚系数 */
  beginnerFirstLinePenalty: 0.32,

  // —— 人类双网（9级~2段）采样与 1段/2段亏损惩罚 ——
  /** 相对最大人类先验的候选截断比例 */
  humanCutoffRatio: 0.01,
  /** 人类网高温度分界级位（kyu >= 5） */
  humanTempHighKyuCutoff: 5,
  /** 5级~9级采样温度 */
  humanTempHighKyu: 0.98,
  /** 布局期采样温度切换手数 */
  humanTempOpeningMaxMove: 24,
  /** 4级~2段布局期采样温度 */
  humanTempOpening: 0.85,
  /** 4级~2段中后盘采样温度 */
  humanTempMidgame: 0.72,
  /** 施加主网亏损惩罚所需的最少已搜索候选数 */
  humanLossPenaltyMinSearched: 2,
  /** 主网亏损指数惩罚尺度 exp(-loss / 6.0) */
  humanLossPenaltyScale: 6.0,

  // —— 高段位（3段~4段）MCTS 候选池采样 ——
  /** 候选点所需 visits 占一选 visits 的最低比例 */
  highDanPoolMinVisitRatio: 0.25,
  /** 按访问次数加权采样的温度 */
  highDanVisitTemp: 0.35,

  // —— 单网极端兜底（9级~2段缺少 humanPolicy） ——
  /** 单网兜底允许比较 pass 先验的最小手数 */
  fallbackPassMinMoveCount: 100,
  /** 兜底候选池最小长度 */
  fallbackPoolMin: 6,
  /** 兜底候选池最大长度 */
  fallbackPoolMax: 28,
  /** 兜底候选池基础长度 */
  fallbackPoolBase: 8,
  /** 每降 1 级增加的候选池长度 */
  fallbackPoolPerKyu: 2,
  /** 兜底候选池相对一选先验的截断比例 */
  fallbackProbCutoffRatio: 0.004,
  /** 兜底候选池绝对先验下限 */
  fallbackProbCutoffFloor: 0.001,
  /** 过滤孤立一路废点的先验门槛（低于该值且孤立则剔除） */
  fallbackIsolatedFirstLineMaxProb: 0.03,
  /** 过滤后为空时的安全回退截取数量 */
  fallbackSafeSlice: 4,
  /** 单网兜底温度下限 */
  fallbackTempMin: 0.45,
  /** 单网兜底温度上限 */
  fallbackTempMax: 1.65,
  /** 单网兜底基准温度 */
  fallbackTempBase: 0.6,
  /** 单网兜底每级温度增幅 */
  fallbackTempPerKyu: 0.115,
} as const;

/** 整盘快扫与极速四路并批读盘调参 */
export const QUICK_READS_TUNING = {
  /** 整盘扫描单批最小请求数 */
  scanMinChunkSize: 4,
  /** 纳入关键手候选的最小估计目损 */
  scanMinPtLoss: 1.8,
  /** 纳入关键手候选的最小胜率损失 */
  scanMinWrLoss: 0.04,
  /** 扫描时首选先验兜底基线 */
  scanDefaultBestPrior: 0.08,
  /** 候选排序中胜率损失折算为目损的权重 */
  scanWrLossWeight: 25,
  /** 极速四路读盘返回的最大候选数 */
  fastFourWayMaxCandidates: 10,
  /** 将先验概率映射为展示用 visits 的放大倍数 */
  fastFourWayPriorVisitScale: 1000,
  /** 极速四路挑选首选时允许直接选 PASS 的先验门槛 */
  fastTopPolicyPassThreshold: 0.5,
} as const;
