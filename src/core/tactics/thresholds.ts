/**
 * 19×19 棋理判定、复盘统计、变化推演与错题试改的集中阈值与正则单一事实源
 *
 * 所有数值与既有线上实现（基线 cc5a675）保持 100% 一致，仅消除散落魔法数字。
 */

/** 对局阶段手数分界（与单手 fact.phase 及全局复盘三阶段对齐） */
export const GAME_PHASE_THRESHOLDS = {
  /** 布局阶段最大手数（含） */
  OPENING_MAX_MOVE: 50,
  /** 中盘阶段最大手数（含）；超出即为官子 */
  MIDDLEGAME_MAX_MOVE: 160,
  /** 过早爬一线判定的前盘手数上限（board.moveCount < 50） */
  EARLY_FIRST_LINE_MAX_MOVE_COUNT: 50,
  /** 稳健手附加正向布局/棋形描述的前盘手数上限（board.moveCount < 36） */
  OPENING_SOLID_NOTE_MAX_MOVE_COUNT: 36,
} as const;

/** 单手精算评级阈值（MoveFactSheet） */
export const MOVE_GRADE_THRESHOLDS = {
  GOOD_MAX_PT_LOSS: 1.5,
  GOOD_MAX_WR_LOSS: 0.05,
  INACCURACY_MAX_PT_LOSS: 4.0,
  INACCURACY_MAX_WR_LOSS: 0.12,
  MISTAKE_MAX_PT_LOSS: 9.0,
  MISTAKE_MAX_WR_LOSS: 0.25,
  /** 胜势或绝境（胜率 >97% 或 <3%）时胜率几乎不动，以目数损失为准 */
  DECISIVE_WINRATE_HIGH: 0.97,
  DECISIVE_WINRATE_LOW: 0.03,
} as const;

/**
 * 全谱粗扫失误分级阈值（GameReviewOverview）
 * 粗扫访问量较低，为防止漏掉关键波动，缓手口径（1.8 目 / 4%）与单手精算（1.5 目 / 5%）略有区分。
 */
export const CRUX_SEVERITY_THRESHOLDS = {
  BLUNDER_MIN_PT_LOSS: 9.0,
  BLUNDER_MIN_WR_LOSS: 0.25,
  MISTAKE_MIN_PT_LOSS: 4.0,
  MISTAKE_MIN_WR_LOSS: 0.12,
  INACCURACY_MIN_PT_LOSS: 1.8,
  INACCURACY_MIN_WR_LOSS: 0.04,
} as const;

/** 即时战术与前瞻验证阈值 */
export const TACTIC_THRESHOLDS = {
  /** 征子序列长度 ≥ 5 才标为典型征子（过滤 1~2 步短促直接提子） */
  LADDER_MIN_LENGTH: 5,
  /** “仅剩 2 口气”警示的最小棋块子数 */
  LOW_LIBERTIES_MIN_GROUP_SIZE: 3,
  /** 仅靠气紧作为 rootCause 兜底病因所需的最小目数损失 */
  LOW_LIBERTIES_ROOT_CAUSE_MIN_PT_LOSS: 3.5,
  /** 真冲断前瞻 PV 模拟最大步数 */
  CUT_PV_STEPS: 6,
  /** 真冲断己方子力最低存活归属 */
  CUT_MOVE_ALIVE_MIN: 0.25,
  /** 孤子被吃归属上限 */
  STONE_LOST_OWNERSHIP_MAX: -0.55,
  /** 无望救子平均归属上限 */
  HOPELESS_RESCUE_OWNERSHIP_MAX: -0.5,
  /** 死棋废子判定平均归属下限 */
  DEAD_TARGET_OWNERSHIP_MIN: 0.65,
  /** 己方原有活棋失守前后归属门槛 */
  NEWLY_LOST_BEFORE_OWNERSHIP_MIN: 0.35,
  NEWLY_LOST_AFTER_OWNERSHIP_MAX: -0.5,
  /** 虚拟脱先威胁：距离落点最大曼哈顿距离 */
  THREAT_MAX_MANHATTAN: 5,
  /** 虚拟脱先威胁：最小访问量占比（相对第一威胁手） */
  THREAT_MIN_VISIT_RATIO: 0.1,
  /** 先手强迫判断：对手预期应手访问占比与局部距离 */
  THREAT_FORCING_VISIT_RATIO: 0.38,
  THREAT_FORCING_MOVE_DIST: 4,
  THREAT_FORCING_CAND_DIST: 2,
} as const;

/** 双分支反事实归属权账本阈值 */
export const OWNERSHIP_LEDGER_THRESHOLDS = {
  GROUP_MIN_PTS: 1.8,
  GROUP_MIN_ALIVE_PCT_DELTA: 25,
  GROUP_DEAD_BEST_MIN_PCT: 55,
  GROUP_DEAD_PLAYED_MAX_PCT: 45,
  ENEMY_LIVED_BEST_MAX_PCT: 45,
  ENEMY_LIVED_PLAYED_MIN_PCT: 55,
  TERRITORY_CELL_MIN_DELTA: 0.3,
  TERRITORY_PATCH_MIN_PTS: 1.8,
  MAX_LOSS_ITEMS: 3,
  COMPENSATION_MIN_ABS_PTS: 2.5,
  MAX_COMP_ITEMS: 1,
  CONFIDENCE_MIN_PT_LOSS: 2.0,
  CONFIDENCE_MAX_MISMATCH_RATIO: 0.4,
  GOTE_NEAR_REPLY_MANHATTAN: 5,
  GOTE_FAR_PLAYED_MANHATTAN: 6,
} as const;

/** 九大区域领地目的判定阈值 */
export const AREA_PURPOSE_THRESHOLDS = {
  MIN_GAIN_PTS: 1.8,
  PROTECTS_PRE_OWN: 0.25,
  REDUCES_PRE_OWN: -0.25,
  CLAIMS_POST_OWN: 0.4,
  MUTUAL_KEY_POINT_MAX_MANHATTAN: 1,
} as const;

/** 关键转折手筛选阈值 */
export const KEY_MOMENTS_THRESHOLDS = {
  FINDABLE_PRIOR_BY_TIER: {
    beginner: 0.1,
    improving: 0.05,
    strong: 0.02,
  } as Record<'beginner' | 'improving' | 'strong', number>,
  DEFAULT_MAX: 3,
  DEFAULT_MIN_MOVE_GAP: 8,
  DEFAULT_PT_CAP: 18,
  MIN_PT_LOSS: 2.0,
  MIN_PRIOR_WEIGHT: 0.15,
} as const;

/** 全局复盘概览文案阈值 */
export const OVERVIEW_THRESHOLDS = {
  EVEN_LEAD_MAX: 1.5,
  STAGE_SWING_MIN_WR: 18,
  STAGE_PEAK_MIN_PT_LOSS: 4.0,
  HABIT_VOLATILE_BLUNDERS: 8,
  HABIT_VOLATILE_MISTAKES: 16,
  HABIT_CLOSE_TURNING_PT_LOSS: 8,
} as const;

/** 变化推演幻灯与战术透视浮层阈值 */
export const VARIATION_THRESHOLDS = {
  DEFAULT_MAX_STEPS: 5,
  HINT_MAX_CANDIDATES: 3,
  HINT_MIN_VISIT_RATIO: 0.05,
  HINT_MIN_PRIOR: 0.04,
  HINT_SCORE_GAP_DISPLAY_MIN: 0.2,
  FACT_LOSS_DISPLAY_MIN: 1.0,
  FACT_META_LOSS_MIN: 0.8,
  FACT_ACTUAL_BAD_MIN: 1.2,
} as const;

/** 渐进式思考试改阈值 */
export const RETRY_THRESHOLDS = {
  DIRECTION_HINT_THRESHOLD: 3,
  REVEAL_ANSWER_THRESHOLD: 7,
  CLOSE_ALT_STRONG_MAX_PT_LOSS: 1.2,
  CLOSE_ALT_DEFAULT_MAX_PT_LOSS: 1.5,
  CLOSE_ALT_ORIGINAL_RATIO: 0.6,
  RELAXED_IMPROVED_RATIO: 0.45,
  BEGINNER_MAX_PT_LOSS: 2.5,
  BEGINNER_MAX_WR_LOSS_PCT: 14,
  IMPROVING_MAX_PT_LOSS: 2.0,
  IMPROVING_MAX_WR_LOSS_PCT: 10,
  GOOD_GAP_DISPLAY_MIN: 0.3,
  SLOW_IMPROVEMENT_MARGIN: 1.5,
} as const;

/** 常用围棋坐标与手数正则（共享模式 + 工厂方法避免 /g lastIndex 污染） */
export const GO_COORD_REGEX = /\b[A-HJ-T](?:1[0-9]|[1-9])\b/gi;
export const GO_COORD_SCAN_PATTERN = '(?<![A-Za-z0-9])([A-HJ-T](?:1[0-9]|[1-9]))(?![A-Za-z0-9])';
export const MOVE_NUM_MENTION_PATTERN =
  '第\\s*(\\d{1,3})\\s*手|(\\d{1,3})\\s*手目|(\\d{1,3})\\s*수|\\b[Mm]ove\\s+(\\d{1,3})\\b';

export function createGoCoordScanRegex(): RegExp {
  return new RegExp(GO_COORD_SCAN_PATTERN, 'g');
}

export function createMoveNumMentionRegex(): RegExp {
  return new RegExp(MOVE_NUM_MENTION_PATTERN, 'g');
}
