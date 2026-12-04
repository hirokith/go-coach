export type PlayerColor = 'black' | 'white';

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
 * 标准围棋级段位内部数值：
 * 20 = 20级, ..., 1 = 1级, 0 = 1段, -1 = 2段, ..., -5 = 6段
 */
export const WEAKEST_KYU = 20;
export const STRONGEST_KYU = -5;

export function clampKyu(kyu: number): number {
  const r = Math.round(Number.isFinite(kyu) ? kyu : 18);
  return Math.min(WEAKEST_KYU, Math.max(STRONGEST_KYU, r));
}

/** 标准中文级段位展示，如 18 -> "18级"，0 -> "1段"，-5 -> "6段" */
export function formatStandardRank(kyu: number): string {
  const c = clampKyu(kyu);
  return c >= 1 ? `${c}级` : `${1 - c}段`;
}

/** 转换为 KataGo humanSLProfile 参数，如 18 -> "rank_18k"，0 -> "rank_1d" */
export function kyuToHumanSlProfile(kyu: number): string {
  const c = clampKyu(kyu);
  return c >= 1 ? `rank_${c}k` : `rank_${1 - c}d`;
}

/** 根据当前级段位划分教练讲解深度档位 */
export function kyuToCoachTier(kyu: number): 'beginner' | 'improving' | 'strong' {
  const c = clampKyu(kyu);
  if (c >= 10) return 'beginner';
  if (c >= 2) return 'improving';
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
  kindZh: '围空' | '护空' | '破空' | '成势';
  gainPts: number;
  isMutualKeyPoint: boolean;
}

export interface RefutationFact {
  replyCoord: string;
  consequenceZh: string;
  pv: string[];
}

/**
 * 本地 19 路引擎与 4 路搜索对比产出的紧凑确定性棋理数据包（~150 tokens），
 * 供云端 Coach Agent 直接转化为自然语言少儿教学点评，零死活与目数幻觉。
 */
export interface MoveFactSheet {
  moveNum: number;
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
  senteThreat?: SenteThreatFact;
  areaPurpose?: AreaPurposeFact;
  refutation?: RefutationFact;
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

export interface PlayerProfileState {
  currentKyu: number;
  wins: number;
  losses: number;
  streak: number;
  bestKyu: number | null;
  mistakeTagCounts: Record<string, number>;
}
