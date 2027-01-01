/**
 * 19×19 本地棋理事实提取器门面 (MoveFactSheet Generator)
 *
 * 已拆分为纯结构化判定 (`./tactics/facts`)、多语文案渲染 (`./tactics/copy`)、
 * 几何辅助 (`./tactics/geometry`) 与集中阈值 (`./tactics/thresholds`)，
 * 此文件保留全部既有导出及新增结构化导出以维持向后兼容。
 */
import type { AppLocale } from '../../shared/i18n';
import type {
  GameReviewOverview,
  KeyMomentItem,
  MoveFactSheet,
  OwnershipLedgerFact,
} from '../../shared/types';
import type { Board19, StoneNumColor } from './board19';
import {
  formatLocalizedRefutationClause,
  GRADE_ZH,
  getGradeLabel,
  getRegionLabel,
  type ImmediateTacticResult19,
  REGION_ZH,
  renderGameReviewOverview19,
  renderImmediateTacticResult,
  renderMoveFactSheet19,
  renderOwnershipLedger19,
} from './tactics/copy';
import {
  analyzeGameReviewOverview19,
  analyzeImmediateTactic19,
  analyzeMoveFacts19,
  analyzeOwnershipLedger19,
  type AreaPurposeData,
  type BestMoveReasonFact,
  type CandidateMoveAnalysis,
  classifyCruxSeverity19,
  classifyMoveGrade19,
  type FourWayReads19,
  type GameReviewOverviewData,
  getGamePhase19,
  type ImmediateTacticAnalysis19,
  type ImmediateTacticFact,
  type LookaheadNoteFact,
  type MoveTacticalAnalysis19,
  type OwnershipLedgerData,
  type OwnershipLedgerItemData,
  type PositionAnalysis19,
  type RefutationData,
  type ReviewCruxInput,
  type ReviewCurvePoint,
  type ReviewHabitKind,
  type ReviewStageData,
  type RootCauseFact,
  type SenteThreatData,
  selectKeyMoments19,
} from './tactics/facts';
import { linkThrough19, regionIndex19, regionOf19 } from './tactics/geometry';

export type {
  AreaPurposeData,
  BestMoveReasonFact,
  CandidateMoveAnalysis,
  FourWayReads19,
  GameReviewOverviewData,
  ImmediateTacticAnalysis19,
  ImmediateTacticFact,
  ImmediateTacticResult19,
  LookaheadNoteFact,
  MoveTacticalAnalysis19,
  OwnershipLedgerData,
  OwnershipLedgerItemData,
  PositionAnalysis19,
  RefutationData,
  ReviewCruxInput,
  ReviewCurvePoint,
  ReviewHabitKind,
  ReviewStageData,
  RootCauseFact,
  SenteThreatData,
};

export {
  REGION_ZH,
  GRADE_ZH,
  getRegionLabel,
  getGradeLabel,
  formatLocalizedRefutationClause,
  regionIndex19,
  regionOf19,
  linkThrough19,
  getGamePhase19,
  classifyMoveGrade19,
  classifyCruxSeverity19,
  analyzeImmediateTactic19,
  analyzeOwnershipLedger19,
  analyzeMoveFacts19,
  analyzeGameReviewOverview19,
  renderMoveFactSheet19,
  selectKeyMoments19,
};

export function describeImmediateTacticZh(
  before: Board19,
  after: Board19,
  move: number,
  perspective: 'self' | 'opponent' = 'self',
  locale?: AppLocale,
): ImmediateTacticResult19 {
  return renderImmediateTacticResult(analyzeImmediateTactic19(before, after, move), perspective, locale);
}

export function buildOwnershipLedger19(args: {
  beforeBoard: Board19;
  playedMove: number;
  bestMove: number;
  moverNum: StoneNumColor;
  ptLoss: number;
  playedAfter: PositionAnalysis19;
  bestAfter: PositionAnalysis19;
  topReplyMove?: number;
}): OwnershipLedgerFact {
  return renderOwnershipLedger19(analyzeOwnershipLedger19(args));
}

export function buildMoveFactSheet19(args: {
  moveNum: number;
  beforeNodeId?: string;
  beforeBoard: Board19;
  afterBoard: Board19;
  move: number;
  kyu: number;
  reads: FourWayReads19;
}): MoveFactSheet {
  return renderMoveFactSheet19(analyzeMoveFacts19(args));
}

export function buildGameReviewOverview19(args: {
  curve: ReviewCurvePoint[];
  cruxCandidates: ReviewCruxInput[];
  keyMoments: KeyMomentItem[];
  totalMoves: number;
  komi: number;
  blackName?: string;
  whiteName?: string;
  resultText?: string;
  reviewTarget: 'black' | 'white' | 'both';
}): GameReviewOverview {
  return renderGameReviewOverview19(analyzeGameReviewOverview19(args));
}
