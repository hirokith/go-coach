export type PlayerColor = 'black' | 'white';

export type OpponentMode = 'ai' | 'human';

export type MoveGrade = 'best' | 'good' | 'inaccuracy' | 'mistake' | 'blunder';

export type BoardRegion19 =
  | 'top_left'
  | 'top_side'
  | 'top_right'
  | 'left_side'
  | 'center'
  | 'right_side'
  | 'bottom_left'
  | 'bottom_side'
  | 'bottom_right';

export const BOARD_SIZE_19 = 19 as const;
export const BOARD_AREA_19 = 361 as const;

/**
 * 对齐《中国围棋业余段位级位制》与国内主流少儿围棋教学/线上平台标准：
 * - 25级 ~ 15级：刚入门·吃子训练期（对应新博/弈客少儿 25~15级吃子阶段、野狐 18k~15k 刚注册萌新）
 * - 14级 ~ 10级：初学围空过渡期
 * - 9级 ~ 1级：19 路正规全局对弈进阶期
 * - 1段 ~ 6段 (0 ~ -5)：业余段位实战期
 */
export const WEAKEST_KYU = 25;
export const STRONGEST_KYU = -5;

export function clampKyu(kyu: number): number {
  const r = Math.round(Number.isFinite(kyu) ? kyu : 15);
  return Math.min(WEAKEST_KYU, Math.max(STRONGEST_KYU, r));
}

/** 标准中文级段位展示，如 25 -> "25级"，15 -> "15级"，0 -> "1段"，-5 -> "6段" */
export function formatStandardRank(kyu: number): string {
  const c = clampKyu(kyu);
  return c >= 1 ? `${c}级` : `${1 - c}段`;
}

/** 国内级段位阶段简注（对齐国内少儿围棋行业分界：25~15级吃子入门、14~10级初学围空、9级起19路正规对弈） */
export function describeChineseRankStage(kyu: number): string {
  const c = clampKyu(kyu);
  if (c >= 21) return '零基础启蒙';
  if (c >= 15) return '刚入门·练吃子';
  if (c >= 10) return '初学围空';
  if (c >= 5) return '19路进阶';
  if (c >= 1) return '冲段预备';
  if (c >= -1) return '业余初低段';
  return '业余高段';
}

/**
 * 将国内业余级段位换算为欧美 OGS / KGS / KataGo 标定体系的等效级位：
 * 国内少儿培训 25级~15级 尚处吃子入门，9级 起才正式上 19 路全局对弈（约对应 KGS/OGS 18k~20k）。
 */
export function chineseKyuToOgsEffectiveKyu(kyu: number): number {
  const c = clampKyu(kyu);
  if (c >= 15) {
    // 15级 -> 26k, 20级 -> 31k, 25级 -> 36k（显著低于 KataGo humanv0 最低的 KGS rank_20k）
    return 26 + (c - 15) * 1.0;
  }
  if (c >= 10) {
    // 10级 -> 19.5k, 14级 -> 24.7k
    return 19.5 + (c - 10) * 1.3;
  }
  if (c >= 1) {
    // 1级 -> 4.5k, 5级 -> 11.2k, 9级 -> 17.8k
    return 4.5 + ((c - 1) * (17.8 - 4.5)) / 8;
  }
  // 段位区：1段(0) -> 3.0k, 2段(-1) -> 1.5k, 3段(-2) -> 0k(1d), 6段(-5) -> -4.5k(5d+)
  return 3.0 + c * 1.5;
}

/** 转换为 KataGo humanSLProfile 参数（9级~6段使用；10级~25级由本土入门行为模型接管，不直采 rank_20k） */
export function kyuToHumanSlProfile(kyu: number): string {
  const ogsKyu = Math.round(chineseKyuToOgsEffectiveKyu(kyu));
  if (ogsKyu >= 1) {
    return `rank_${Math.min(20, ogsKyu)}k`;
  }
  return `rank_${Math.min(9, 1 - ogsKyu)}d`;
}

/** 根据国内级段位划分教练讲解深度档位（10级~25级均为启蒙鼓励档） */
export function kyuToCoachTier(kyu: number): 'beginner' | 'improving' | 'strong' {
  const c = clampKyu(kyu);
  if (c >= 10) return 'beginner';
  if (c >= 3) return 'improving';
  return 'strong';
}

export interface SenteThreatFact {
  threatCoord: string;
  actionZh: string;
  isForcing: boolean;
  expectedReplyCoord?: string;
}

export interface AreaPurposeFact {
  region: BoardRegion19;
  regionZh: string;
  kind: 'claims' | 'protects' | 'reduces' | 'builds';
  kindZh: string;
  gainPts: number;
  isMutualKeyPoint: boolean;
}

export interface RefutationFact {
  replyCoord: string;
  consequenceZh: string;
  pv: string[];
}

/**
 * 统一拼接对手反击话术，避免 replyCoord 与 consequenceZh 重复出现（如“于 R16 在 R16 …”）。
 */
export function formatRefutationClauseZh(
  refutation: Pick<RefutationFact, 'replyCoord' | 'consequenceZh'>,
  prefix = '对手可紧接着',
): string {
  const coord = refutation.replyCoord.trim();
  const cons = refutation.consequenceZh.trim();
  if (!cons) {
    return coord ? `${prefix}在 ${coord} 反击` : `${prefix}反击`;
  }
  if (coord && cons.toUpperCase().split(/[^A-Z0-9]+/).includes(coord.toUpperCase())) {
    return `${prefix}${cons}`;
  }
  return coord ? `${prefix}在 ${coord} ${cons}` : `${prefix}${cons}`;
}

export type OwnershipLedgerItemKind =
  | 'own_group_died'
  | 'own_group_weakened'
  | 'own_group_saved'
  | 'enemy_group_lived'
  | 'enemy_group_strengthened'
  | 'enemy_group_captured'
  | 'territory_lost'
  | 'territory_gained';

export interface OwnershipLedgerItem {
  kind: OwnershipLedgerItemKind;
  region: BoardRegion19;
  regionZh: string;
  repCoord: string;
  stoneCount?: number;
  /** 正值表示正解比实战多赚（即实战亏损），负值表示实战局部补偿 */
  pts: number;
  /** 0–100，从该棋块所属方视角的正解存活率 */
  aliveBestPct?: number;
  /** 0–100，从该棋块所属方视角的实战存活率 */
  alivePlayedPct?: number;
  summaryZh: string;
}

export interface OwnershipLedgerFact {
  /** 361 点归属权总差值（中国规则数子单位，严格与各条目+残差守恒） */
  totalDeltaPts: number;
  /** KataGo 引擎报告的目数损失 */
  ptLoss: number;
  /** 当 ptLoss >= 2.0 且（totalDeltaPts <= 0 或 ΣΔown 与 ptLoss 偏差超过 40%）时标记为 low，提示老师仅讲大方向；小于 2 目不做比例偏差降级 */
  confidence: 'high' | 'low';
  /** 主亏损区与对手反击区重合且远离实战落子时，自然判定为落后手 */
  isGote: boolean;
  items: OwnershipLedgerItem[];
  residualPts: number;
}

export interface MoveFactSheet {
  moveNum: number;
  beforeNodeId?: string;
  mover: PlayerColor;
  playerRankLabel: string;
  coachTier: 'beginner' | 'improving' | 'strong';
  phase: 'opening' | 'middlegame' | 'endgame';
  playedCoord: string;
  bestCoord: string;
  grade: MoveGrade;
  gradeLabelZh: string;
  ptLoss: number;
  wrLossPct: number;
  blackWinrateAfter: number;
  blackScoreLeadAfter: number;
  playedPv: string[];
  bestPv: string[];
  tacticalTags: string[];
  tacticalNotesZh: string[];
  rootCauseZh?: string;
  bestMoveNotesZh?: string[];
  ownershipLedger?: OwnershipLedgerFact;
  senteThreat?: SenteThreatFact;
  areaPurpose?: AreaPurposeFact;
  refutation?: RefutationFact;
}

export interface GameStageSummary {
  key: 'opening' | 'middlegame' | 'endgame';
  labelZh: string;
  rangeLabelZh: string;
  startMove: number;
  endMove: number;
  startBlackWinratePct: number;
  endBlackWinratePct: number;
  startBlackScoreLead: number;
  endBlackScoreLead: number;
  /** 仅当该方被纳入扫描时填充；单边复盘省略未扫描一方避免误报 0 失误 */
  blackMistakes?: number;
  whiteMistakes?: number;
  peakSwingMove?: number;
  peakSwingPtLoss?: number;
  narrativeZh: string;
}

export interface GameReviewOverview {
  blackName: string;
  whiteName: string;
  komi: number;
  totalMoves: number;
  resultText?: string;
  reviewTarget: 'black' | 'white' | 'both';
  headlineZh: string;
  stages: GameStageSummary[];
  /** 仅当该方被纳入扫描时填充；单边复盘省略未扫描一方 */
  blackMistakeStats?: { inaccuracies: number; mistakes: number; blunders: number };
  whiteMistakeStats?: { inaccuracies: number; mistakes: number; blunders: number };
  habitSummaryZh: string;
}

export interface KeyMomentItem {
  nodeId: string;
  moveNum: number;
  playedCoord: string;
  bestCoord: string;
  ptLoss: number;
  isTurningPoint: boolean;
  factSheet: MoveFactSheet;
}

export interface BoardHighlight {
  coord: string;
  tone: 'good' | 'bad' | 'focus';
  label?: string;
}

export interface BoardDemoInstruction {
  fromNodeId?: string;
  moves: string[];
  highlights?: BoardHighlight[];
}

export interface BoardSelectionChainFact {
  color: PlayerColor;
  repCoord: string;
  stoneCount: number;
  coords: string[];
  liberties: number;
  inAtari: boolean;
  survivalScore?: number;
  survivalZh?: string;
}

export interface BoardSelectionContext {
  kind: 'single_empty' | 'multi_empty' | 'stone_region';
  summaryZh: string;
  regionZh: string;
  bboxCoordRange: string;
  selectedCoords: string[];
  labeledPoints?: Array<{
    label: string;
    coord: string;
    cellState: 'empty' | 'black' | 'white';
  }>;
  chains: BoardSelectionChainFact[];
  emptyCoords: string[];
  candidateMoveFact?: MoveFactSheet;
  localBestMoves?: Array<{
    coord: string;
    inSelection: boolean;
    blackWinratePct: number;
    blackScoreLead: number;
    pv: string[];
  }>;
}

export interface PracticeGameRecord {
  gameId: string;
  settledAt: number;
  /** 结算时玩家本地日历日 YYYY-MM-DD（跨时区与 Worker UTC 同步时保留玩家日历口径） */
  dayKey?: string;
  opponentKyu: number;
  outcome: 'win' | 'loss' | 'draw';
  moveCount: number;
}

export interface PlayerProfileState {
  currentKyu: number;
  wins: number;
  losses: number;
  streak: number;
  bestKyu: number | null;
  mistakeTagCounts: Record<string, number>;
  /** 最近最多 100 条 ≥10 手 AI 正式终局精简记录（按 gameId 幂等，settledAt 固定） */
  practiceHistory?: PracticeGameRecord[];
  /** 精简按日有效修行局数（本地 YYYY-MM-DD -> 局数，最多保留最近 1500 个活跃日，支持多年连续天数与热力图） */
  practiceDailyCounts?: Record<string, number>;
  /** 历史最长连续修行天数（跨裁剪保留最高纪录） */
  bestPracticeStreakDays?: number;
  /** 历史最高 AI 连胜纪录（用于长线连胜成就与兼容回溯） */
  bestWinStreak?: number;
}

export type PlayGuidanceMode = 'guided' | 'match';

export function isPlayGuidanceMode(value: unknown): value is PlayGuidanceMode {
  return value === 'guided' || value === 'match';
}
