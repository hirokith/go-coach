/**
 * 19×19 棋理纯结构化事实判定引擎（零 i18n 依赖）
 *
 * 将静态棋形、即时战术、四路搜索对比、双分支反事实归属权账本与全局三阶段概览
 * 提取为确定性结构化数据结构，供 `tactics/copy.ts` 多语渲染与下游纯逻辑模块消费。
 */
import type {
  AreaPurposeFact,
  BoardRegion19,
  KeyMomentItem,
  MoveFactSheet,
  MoveGrade,
  OwnershipLedgerItemKind,
  PlayerColor,
} from '../../../shared/types';
import { formatStandardRank, kyuToCoachTier } from '../../../shared/types';
import {
  AREA,
  BLACK,
  type Board19,
  D4,
  DIAG,
  EMPTY,
  oppColor,
  PASS,
  POINTS,
  ptToCoord,
  type StoneNumColor,
  toFlatIndex,
  WHITE,
} from './../board19';
import { ladderCapture19, ladderThreat19 } from './../ladder';
import {
  collectAtariEnemyPoints19,
  collectCapturedPoints19,
  lineHeight19,
  linkThrough19,
  manhattan19,
  REGIONS_ORDER,
  regionIndex19,
  regionOf19,
  signOfColor,
} from './geometry';
import { hasFatalTacticalTag, type TacticalTag } from './tags';
import {
  AREA_PURPOSE_THRESHOLDS,
  CRUX_SEVERITY_THRESHOLDS,
  GAME_PHASE_THRESHOLDS,
  KEY_MOMENTS_THRESHOLDS,
  MOVE_GRADE_THRESHOLDS,
  OVERVIEW_THRESHOLDS,
  OWNERSHIP_LEDGER_THRESHOLDS,
  TACTIC_THRESHOLDS,
} from './thresholds';

export interface CandidateMoveAnalysis {
  move: number; // Board19 point or PASS
  visits: number;
  winrate: number; // 0..1 from side-to-move perspective
  blackWinrate: number; // 0..1 from Black perspective
  blackScoreLead: number; // >0 means Black leads
  prior: number; // main net policy prior
  humanPrior?: number; // humanSL policy prior when dual-net active
  pv: number[]; // Board19 points
}

export interface PositionAnalysis19 {
  toPlay: StoneNumColor;
  visits: number;
  blackWinrate: number;
  blackScoreLead: number;
  /** 361 长度归属数组，+1 表示完全归黑，-1 表示完全归白 */
  blackOwnership: Float32Array | number[];
  moves: CandidateMoveAnalysis[];
  policy: Float32Array | number[]; // 362 length (361 points + pass)
  humanPolicy?: Float32Array | number[];
}

export interface FourWayReads19 {
  before: PositionAnalysis19;
  after: PositionAnalysis19;
  /** 与 after 等 visits 的正解分支分析，用于双分支反事实归属权对账（仅关键手深算时提供） */
  bestAfter?: PositionAnalysis19 | null;
  /** 落子后假设对手脱先（Pass），看本手产生了什么严厉后续手段 */
  threat?: PositionAnalysis19 | null;
  /** 落子前假设己方脱先（Pass），看本手棋在哪个区域围空/护空/破空 */
  baseline?: PositionAnalysis19 | null;
}

/** 复盘全局走势摘要所需的精简粗扫失误输入 */
export interface ReviewCruxInput {
  moveNum: number;
  mover: StoneNumColor;
  estimatedPtLoss: number;
  wrLoss: number;
}

/** 复盘全局走势摘要所需的胜率曲线采样点 */
export interface ReviewCurvePoint {
  moveNum: number;
  blackWinratePct: number;
  blackScoreLead: number;
}

/** 单条即时战术事实（可辨识联合类型，不含自然语言） */
export type ImmediateTacticFact =
  | { kind: 'pass'; polarity: 'positive'; isFatal: false; tags: readonly ['pass'] }
  | {
      kind: 'ko';
      polarity: 'positive';
      isFatal: false;
      tags: readonly ['ko'];
      coord: string;
      capturedCoord: string;
    }
  | {
      kind: 'capture';
      polarity: 'positive';
      isFatal: false;
      tags: readonly ['capture'];
      count: number;
      coord: string;
    }
  | {
      kind: 'ladder_escape_fails';
      polarity: 'flaw';
      isFatal: true;
      tags: readonly ['ladder_escape_fails'];
      coord: string;
    }
  | {
      kind: 'rescue';
      polarity: 'positive';
      isFatal: false;
      tags: readonly ['rescue'];
      count: number;
      libs: number;
    }
  | {
      kind: 'still_in_atari';
      polarity: 'flaw';
      isFatal: true;
      tags: readonly ['self_atari'];
    }
  | {
      kind: 'double_atari';
      polarity: 'positive';
      isFatal: false;
      tags: readonly ['double_atari'];
    }
  | {
      kind: 'atari_ladder';
      polarity: 'positive';
      isFatal: false;
      tags: readonly ['atari', 'ladder_works'];
      coord: string;
      count: number;
    }
  | {
      kind: 'atari_capture';
      polarity: 'positive';
      isFatal: false;
      tags: readonly ['atari'];
      coord: string;
      count: number;
    }
  | {
      kind: 'atari';
      polarity: 'positive';
      isFatal: false;
      tags: readonly ['atari'];
      coord: string;
      count: number;
    }
  | {
      kind: 'redundant_connect';
      polarity: 'flaw';
      isFatal: false;
      tags: readonly ['redundant_connect'];
      linkKind: 'diagonal' | 'bamboo';
    }
  | {
      kind: 'connect';
      polarity: 'positive';
      isFatal: false;
      tags: readonly ['connect'];
      count: number;
    }
  | {
      kind: 'self_atari';
      polarity: 'flaw';
      isFatal: true;
      tags: readonly ['self_atari'];
      count: number;
    }
  | {
      kind: 'low_liberties';
      polarity: 'flaw';
      isFatal: false;
      tags: readonly ['low_liberties'];
      count: number;
    }
  | {
      kind: 'fills_own_eye';
      polarity: 'flaw';
      isFatal: true;
      tags: readonly ['fills_own_eye'];
    }
  | {
      kind: 'empty_triangle';
      polarity: 'flaw';
      isFatal: false;
      tags: readonly ['empty_triangle'];
    }
  | {
      kind: 'early_first_line';
      polarity: 'flaw';
      isFatal: false;
      tags: readonly ['early_first_line'];
    };

export interface ImmediateTacticAnalysis19 {
  positiveFacts: ImmediateTacticFact[];
  positiveTags: TacticalTag[];
  flawFacts: ImmediateTacticFact[];
  flawTags: TacticalTag[];
  fatalTags: TacticalTag[];
  facts: ImmediateTacticFact[];
  tags: TacticalTag[];
  rescuedStones: number[];
  capturedCount: number;
  cutTargets: number[];
}

export interface OwnershipLedgerItemData {
  kind: OwnershipLedgerItemKind;
  region: BoardRegion19;
  repCoord: string;
  stoneCount?: number;
  pts: number;
  aliveBestPct?: number;
  alivePlayedPct?: number;
}

export interface OwnershipLedgerData {
  totalDeltaPts: number;
  ptLoss: number;
  confidence: 'high' | 'low';
  isGote: boolean;
  items: OwnershipLedgerItemData[];
  residualPts: number;
}

export type LookaheadNoteFact =
  | { kind: 'line3' }
  | { kind: 'line4' }
  | { kind: 'kosumi' }
  | { kind: 'slow_direction'; region: BoardRegion19; coord: string }
  | { kind: 'cut_success' }
  | { kind: 'self_dead' }
  | { kind: 'hopeless_rescue' }
  | { kind: 'dead_target'; coord: string }
  | { kind: 'loses_stones'; coord: string; count: number };

export type SenteThreatData = {
  threatCoord: string;
  actionFact?: ImmediateTacticFact;
  fallbackActionKind?: 'severe_cut' | 'severe_attack';
  isForcing: boolean;
  expectedReplyCoord?: string;
};

export interface AreaPurposeData {
  region: BoardRegion19;
  kind: AreaPurposeFact['kind'];
  gainPts: number;
  isMutualKeyPoint: boolean;
}

export type RefutationConsequenceData =
  | { kind: 'tactic'; fact: ImmediateTacticFact }
  | { kind: 'reply_cut'; coord: string }
  | { kind: 'gote_take'; region: BoardRegion19; coord: string; pts: number }
  | { kind: 'tenuki_take'; region: BoardRegion19; coord: string }
  | { kind: 'counter_take'; coord: string };

export interface RefutationData {
  replyCoord: string;
  consequence: RefutationConsequenceData;
  pv: string[];
}

export type RootCauseFootnoteKind =
  | 'self_atari'
  | 'ladder_escape_fails'
  | 'fills_own_eye'
  | 'dead_target'
  | 'redundant_connect';

export type RootCauseActionKind = 'atari' | 'capture' | 'connect' | 'play';

export type RootCauseFact =
  | {
      kind: 'scattered_with_best';
      playedRegion: BoardRegion19;
      playedCoord: string;
      ptLoss: number;
      bestRegion: BoardRegion19;
      bestCoord: string;
    }
  | { kind: 'scattered'; ptLoss: number }
  | {
      kind: 'gote_loss';
      playedRegion: BoardRegion19;
      playedCoord: string;
      lossRegion: BoardRegion19;
      replyCoord: string;
      primaryLoss: OwnershipLedgerItemData;
      localComp?: OwnershipLedgerItemData;
      footnote?: RootCauseFootnoteKind;
    }
  | {
      kind: 'superficial_loss';
      action: Exclude<RootCauseActionKind, 'play'>;
      playedCoord: string;
      primaryLoss: OwnershipLedgerItemData;
      localComp?: OwnershipLedgerItemData;
      footnote?: RootCauseFootnoteKind;
    }
  | {
      kind: 'ledger_primary';
      primaryLoss: OwnershipLedgerItemData;
      localComp?: OwnershipLedgerItemData;
      footnote?: RootCauseFootnoteKind;
    }
  | {
      kind: 'dispersed_with_best';
      ptLoss: number;
      bestRegion: BoardRegion19;
      bestCoord: string;
    }
  | { kind: 'dispersed_no_best'; ptLoss: number }
  | {
      kind: 'missed_defense_with_action';
      action: RootCauseActionKind;
      playedCoord: string;
      loseCoord: string;
      loseCount: number;
    }
  | { kind: 'missed_defense_no_action'; loseCoord: string; loseCount: number }
  | { kind: 'self_atari'; coord: string; fact?: ImmediateTacticFact }
  | { kind: 'ladder_escape_fails'; coord: string; fact?: ImmediateTacticFact }
  | { kind: 'hopeless_rescue' }
  | { kind: 'fills_own_eye'; coord: string }
  | { kind: 'dead_target'; noteCoord: string; bestRegion?: BoardRegion19; bestCoord?: string }
  | { kind: 'redundant_connect'; coord: string; fact?: ImmediateTacticFact }
  | { kind: 'empty_triangle'; coord: string }
  | { kind: 'early_first_line'; coord: string }
  | { kind: 'low_liberties'; coord: string; fact?: ImmediateTacticFact }
  | { kind: 'slow_with_best'; bestRegion: BoardRegion19; bestCoord: string }
  | {
      kind: 'slow_local';
      playedRegion: BoardRegion19;
      playedCoord: string;
      bestCoord: string;
    }
  | { kind: 'slow_generic' };

export type BestMoveReasonFact =
  | { kind: 'save_group'; item: OwnershipLedgerItemData }
  | { kind: 'press_enemy'; item: OwnershipLedgerItemData }
  | { kind: 'sente_territory'; item: OwnershipLedgerItemData }
  | { kind: 'guard_territory'; item: OwnershipLedgerItemData }
  | { kind: 'vital_point'; coord: string }
  | { kind: 'double_atari' }
  | { kind: 'rescue' }
  | { kind: 'cut' }
  | { kind: 'atari' }
  | { kind: 'connect' }
  | { kind: 'protect_weak' }
  | { kind: 'tenuki'; region: BoardRegion19; coord: string };

export interface MoveTacticalAnalysis19 {
  moveNum: number;
  beforeNodeId?: string;
  mover: PlayerColor;
  playerRankLabel: string;
  coachTier: 'beginner' | 'improving' | 'strong';
  phase: MoveFactSheet['phase'];
  playedCoord: string;
  bestCoord: string;
  grade: MoveGrade;
  ptLoss: number;
  wrLossPct: number;
  blackWinrateAfter: number;
  blackScoreLeadAfter: number;
  playedPv: string[];
  bestPv: string[];
  tacticalTags: TacticalTag[];
  immediateFacts: ImmediateTacticFact[];
  lookaheadNotes: LookaheadNoteFact[];
  rootCause?: RootCauseFact;
  bestMoveReasons: BestMoveReasonFact[];
  ownershipLedger?: OwnershipLedgerData;
  senteThreat?: SenteThreatData;
  areaPurpose?: AreaPurposeData;
  refutation?: RefutationData;
}

export type ReviewHabitKind =
  | 'loses_stones'
  | 'shape'
  | 'dead_waste'
  | 'ladder'
  | 'volatile'
  | 'close'
  | 'steady';

export interface ReviewStageData {
  key: 'opening' | 'middlegame' | 'endgame';
  startMove: number;
  endMove: number;
  startBlackWinratePct: number;
  endBlackWinratePct: number;
  startBlackScoreLead: number;
  endBlackScoreLead: number;
  swing: number;
  blackMistakes?: number;
  whiteMistakes?: number;
  peak?: ReviewCruxInput;
}

export interface GameReviewOverviewData {
  blackName?: string;
  whiteName?: string;
  komi: number;
  totalMoves: number;
  resultText?: string;
  reviewTarget: 'black' | 'white' | 'both';
  endCurve: ReviewCurvePoint;
  turning?: KeyMomentItem;
  stages: ReviewStageData[];
  blackMistakeStats?: { inaccuracies: number; mistakes: number; blunders: number };
  whiteMistakeStats?: { inaccuracies: number; mistakes: number; blunders: number };
  habits: ReviewHabitKind[];
}

export function getGamePhase19(moveNum: number): MoveFactSheet['phase'] {
  if (moveNum <= GAME_PHASE_THRESHOLDS.OPENING_MAX_MOVE) return 'opening';
  if (moveNum <= GAME_PHASE_THRESHOLDS.MIDDLEGAME_MAX_MOVE) return 'middlegame';
  return 'endgame';
}

export function classifyMoveGrade19(
  ptLoss: number,
  wrLoss: number,
  bestSideWinrate: number,
): MoveGrade {
  let grade: MoveGrade;
  if (
    ptLoss < MOVE_GRADE_THRESHOLDS.GOOD_MAX_PT_LOSS &&
    wrLoss < MOVE_GRADE_THRESHOLDS.GOOD_MAX_WR_LOSS
  ) {
    grade = 'good';
  } else if (
    ptLoss < MOVE_GRADE_THRESHOLDS.INACCURACY_MAX_PT_LOSS &&
    wrLoss < MOVE_GRADE_THRESHOLDS.INACCURACY_MAX_WR_LOSS
  ) {
    grade = 'inaccuracy';
  } else if (
    ptLoss < MOVE_GRADE_THRESHOLDS.MISTAKE_MAX_PT_LOSS &&
    wrLoss < MOVE_GRADE_THRESHOLDS.MISTAKE_MAX_WR_LOSS
  ) {
    grade = 'mistake';
  } else {
    grade = 'blunder';
  }

  // 胜势或绝境（胜率 >97% 或 <3%）时胜率几乎不动，以目数损失为准避免误判好手
  if (
    ptLoss < MOVE_GRADE_THRESHOLDS.GOOD_MAX_PT_LOSS &&
    (bestSideWinrate > MOVE_GRADE_THRESHOLDS.DECISIVE_WINRATE_HIGH ||
      bestSideWinrate < MOVE_GRADE_THRESHOLDS.DECISIVE_WINRATE_LOW)
  ) {
    grade = 'good';
  }
  return grade;
}

export function classifyCruxSeverity19(
  ptLoss: number,
  wrLoss: number,
): 'inaccuracy' | 'mistake' | 'blunder' | null {
  if (
    ptLoss >= CRUX_SEVERITY_THRESHOLDS.BLUNDER_MIN_PT_LOSS ||
    wrLoss >= CRUX_SEVERITY_THRESHOLDS.BLUNDER_MIN_WR_LOSS
  ) {
    return 'blunder';
  }
  if (
    ptLoss >= CRUX_SEVERITY_THRESHOLDS.MISTAKE_MIN_PT_LOSS ||
    wrLoss >= CRUX_SEVERITY_THRESHOLDS.MISTAKE_MIN_WR_LOSS
  ) {
    return 'mistake';
  }
  if (
    ptLoss >= CRUX_SEVERITY_THRESHOLDS.INACCURACY_MIN_PT_LOSS ||
    wrLoss >= CRUX_SEVERITY_THRESHOLDS.INACCURACY_MIN_WR_LOSS
  ) {
    return 'inaccuracy';
  }
  return null;
}

function ownForColor(an: PositionAnalysis19, p: number, c: StoneNumColor): number {
  const idx = toFlatIndex(p);
  if (idx < 0 || idx >= AREA) return 0;
  return (an.blackOwnership[idx] ?? 0) * signOfColor(c);
}

function playSequenceOnClone(
  board: Board19,
  seq: number[],
  maxSteps = TACTIC_THRESHOLDS.CUT_PV_STEPS,
): Board19 {
  const b = board.clone();
  for (const m of seq.slice(0, maxSteps)) {
    if (m !== PASS && !b.isLegal(m)) break;
    b.play(m);
  }
  return b;
}

/**
 * 纯结构化即时战术判定（提子、打劫、救子、打吃/双打吃、征子、空三角、虎口/双愚形粘、自撞一气、填自眼、过早爬一线）
 */
export function analyzeImmediateTactic19(
  before: Board19,
  after: Board19,
  move: number,
): ImmediateTacticAnalysis19 {
  const positiveFacts: ImmediateTacticFact[] = [];
  const positiveTags: TacticalTag[] = [];
  const flawFacts: ImmediateTacticFact[] = [];
  const flawTags: TacticalTag[] = [];
  const fatalTags: TacticalTag[] = [];

  const pushPositive = (fact: ImmediateTacticFact) => {
    positiveFacts.push(fact);
    positiveTags.push(...fact.tags);
  };
  const pushFlaw = (fact: ImmediateTacticFact) => {
    flawFacts.push(fact);
    flawTags.push(...fact.tags);
    if (fact.isFatal) fatalTags.push(...fact.tags);
  };

  if (move === PASS) {
    pushPositive({ kind: 'pass', polarity: 'positive', isFatal: false, tags: ['pass'] });
    return {
      positiveFacts,
      positiveTags,
      flawFacts,
      flawTags,
      fatalTags,
      facts: [...positiveFacts],
      tags: [...positiveTags],
      rescuedStones: [],
      capturedCount: 0,
      cutTargets: [],
    };
  }

  const c = before.toPlay;
  const o = oppColor(c);
  const lineHeight = lineHeight19(move);
  const captured = collectCapturedPoints19(before, after, o);

  if (captured.length > 0) {
    if (captured.length === 1 && after.ko !== 0) {
      pushPositive({
        kind: 'ko',
        polarity: 'positive',
        isFatal: false,
        tags: ['ko'],
        coord: ptToCoord(move),
        capturedCoord: ptToCoord(captured[0]!),
      });
    } else {
      pushPositive({
        kind: 'capture',
        polarity: 'positive',
        isFatal: false,
        tags: ['capture'],
        count: captured.length,
        coord: ptToCoord(captured[0]!),
      });
    }
  }

  const rescuedHeads = new Set<number>();
  for (const d of D4) {
    const q = move + d;
    if (before.color[q] === c && before.inAtari(before.head[q]!)) {
      rescuedHeads.add(before.head[q]!);
    }
  }
  const rescuedStones = [...rescuedHeads].flatMap((h) => before.chainStones(h));
  const libsNow = after.libCount(move);
  const groupSizeNow = after.size[after.head[move]!]!;

  if (rescuedStones.length > 0) {
    const lad = libsNow === 2 ? ladderThreat19(after, move) : null;
    if (lad) {
      pushFlaw({
        kind: 'ladder_escape_fails',
        polarity: 'flaw',
        isFatal: true,
        tags: ['ladder_escape_fails'],
        coord: ptToCoord(lad[0]!),
      });
    } else if (libsNow >= 2) {
      pushPositive({
        kind: 'rescue',
        polarity: 'positive',
        isFatal: false,
        tags: ['rescue'],
        count: rescuedStones.length,
        libs: libsNow,
      });
    } else {
      pushFlaw({
        kind: 'still_in_atari',
        polarity: 'flaw',
        isFatal: true,
        tags: ['self_atari'],
      });
    }
  }

  // 检查新陷入打吃的敌方棋串
  const atariEnemyPoints = collectAtariEnemyPoints19(after, move, o, before);

  if (atariEnemyPoints.length >= 2) {
    pushPositive({
      kind: 'double_atari',
      polarity: 'positive',
      isFatal: false,
      tags: ['double_atari'],
    });
  } else if (atariEnemyPoints.length === 1) {
    const targetPt = atariEnemyPoints[0]!;
    const targetStones = after.chainStones(targetPt);
    const ladSeq = ladderCapture19(after, targetPt);
    if (ladSeq && ladSeq.length >= TACTIC_THRESHOLDS.LADDER_MIN_LENGTH) {
      pushPositive({
        kind: 'atari_ladder',
        polarity: 'positive',
        isFatal: false,
        tags: ['atari', 'ladder_works'],
        coord: ptToCoord(targetPt),
        count: targetStones.length,
      });
    } else if (ladSeq) {
      pushPositive({
        kind: 'atari_capture',
        polarity: 'positive',
        isFatal: false,
        tags: ['atari'],
        coord: ptToCoord(targetPt),
        count: targetStones.length,
      });
    } else {
      pushPositive({
        kind: 'atari',
        polarity: 'positive',
        isFatal: false,
        tags: ['atari'],
        coord: ptToCoord(targetPt),
        count: targetStones.length,
      });
    }
  }

  // 检查连接、愚形粘与分断候选
  const friendHeads = new Set<number>();
  const enemyMap = new Map<number, number>();
  for (const d of D4) {
    const q = move + d;
    if (before.color[q] === c) friendHeads.add(before.head[q]!);
    if (before.color[q] === o && !enemyMap.has(before.head[q]!)) {
      enemyMap.set(before.head[q]!, q);
    }
  }

  const alreadyLinked = friendHeads.size === 2 ? linkThrough19(before, move, c) : null;
  if (alreadyLinked) {
    pushFlaw({
      kind: 'redundant_connect',
      polarity: 'flaw',
      isFatal: false,
      tags: ['redundant_connect'],
      linkKind: alreadyLinked,
    });
  } else if (friendHeads.size >= 2) {
    pushPositive({
      kind: 'connect',
      polarity: 'positive',
      isFatal: false,
      tags: ['connect'],
      count: friendHeads.size,
    });
  }

  const cutTargets =
    enemyMap.size >= 2 &&
    captured.length === 0 &&
    libsNow >= 2 &&
    !(enemyMap.size === 2 && linkThrough19(before, move, o))
      ? [...enemyMap.values()]
      : [];

  if (libsNow === 1 && captured.length === 0 && rescuedStones.length === 0) {
    pushFlaw({
      kind: 'self_atari',
      polarity: 'flaw',
      isFatal: true,
      tags: ['self_atari'],
      count: groupSizeNow,
    });
  } else if (
    libsNow === 2 &&
    groupSizeNow >= TACTIC_THRESHOLDS.LOW_LIBERTIES_MIN_GROUP_SIZE &&
    rescuedStones.length === 0
  ) {
    pushFlaw({
      kind: 'low_liberties',
      polarity: 'flaw',
      isFatal: false,
      tags: ['low_liberties'],
      count: groupSizeNow,
    });
  }

  if (before.isEyeish(move, c)) {
    pushFlaw({
      kind: 'fills_own_eye',
      polarity: 'flaw',
      isFatal: true,
      tags: ['fills_own_eye'],
    });
  }

  // 空三角检测：若本手正在提子、有效救子、打吃或冲断，则属有效战术着法，不误判为空三角愚形
  const isEmptyTriangle = D4.some((d1) =>
    D4.some((d2) => {
      if (d1 >= d2 || d1 === -d2) return false;
      const sq = [move + d1, move + d2, move + d1 + d2];
      const gaps = sq.filter((q) => after.color[q] !== c);
      return gaps.length === 1 && after.color[gaps[0]!] === EMPTY && before.color[gaps[0]!] === EMPTY;
    }),
  );
  const hasActiveTactic =
    captured.length > 0 ||
    positiveTags.includes('rescue') ||
    atariEnemyPoints.length > 0 ||
    cutTargets.length >= 2;
  if (isEmptyTriangle && !hasActiveTactic) {
    pushFlaw({
      kind: 'empty_triangle',
      polarity: 'flaw',
      isFatal: false,
      tags: ['empty_triangle'],
    });
  }

  if (
    lineHeight === 1 &&
    before.moveCount < GAME_PHASE_THRESHOLDS.EARLY_FIRST_LINE_MAX_MOVE_COUNT &&
    captured.length === 0 &&
    rescuedStones.length === 0 &&
    atariEnemyPoints.length === 0
  ) {
    pushFlaw({
      kind: 'early_first_line',
      polarity: 'flaw',
      isFatal: false,
      tags: ['early_first_line'],
    });
  }

  return {
    positiveFacts,
    positiveTags,
    flawFacts,
    flawTags,
    fatalTags,
    facts: [...positiveFacts, ...flawFacts],
    tags: [...positiveTags, ...flawTags],
    rescuedStones,
    capturedCount: captured.length,
    cutTargets,
  };
}

interface LedgerCandidateInternal extends OwnershipLedgerItemData {
  repPt: number;
}

/**
 * 双分支反事实归属权账本（中国规则数子）：
 * ΔLead(mover) = Σ_p (own_best(p) - own_played(p)) * sign(mover)
 */
export function analyzeOwnershipLedger19(args: {
  beforeBoard: Board19;
  playedMove: number;
  bestMove: number;
  moverNum: StoneNumColor;
  ptLoss: number;
  playedAfter: PositionAnalysis19;
  bestAfter: PositionAnalysis19;
  topReplyMove?: number;
}): OwnershipLedgerData {
  const { beforeBoard, playedMove, moverNum, ptLoss, playedAfter, bestAfter, topReplyMove } = args;
  const s = signOfColor(moverNum);
  const delta = new Float64Array(AREA);
  let totalDeltaRaw = 0;

  for (let i = 0; i < AREA; i++) {
    const d = ((bestAfter.blackOwnership[i] ?? 0) - (playedAfter.blackOwnership[i] ?? 0)) * s;
    delta[i] = d;
    totalDeltaRaw += d;
  }

  const totalDeltaPts = +totalDeltaRaw.toFixed(1);
  const claimed = new Uint8Array(AREA);
  const candidates: LedgerCandidateInternal[] = [];

  // 第一级：按落子前盘面既有连通棋块聚合死活变化
  const seenHeads = new Set<number>();
  for (const p of POINTS) {
    const col = beforeBoard.color[p];
    if (col !== BLACK && col !== WHITE) continue;
    const head = beforeBoard.head[p]!;
    if (seenHeads.has(head)) continue;
    seenHeads.add(head);

    const stones = beforeBoard.chainStones(head);
    const ownerSign = signOfColor(col);
    let ptsSum = 0;
    let bestOwnerOwnSum = 0;
    let playedOwnerOwnSum = 0;
    let repPt = stones[0]!;
    let maxAbsDelta = -1;

    for (const sp of stones) {
      const idx = toFlatIndex(sp);
      const d = delta[idx] ?? 0;
      ptsSum += d;
      bestOwnerOwnSum += (bestAfter.blackOwnership[idx] ?? 0) * ownerSign;
      playedOwnerOwnSum += (playedAfter.blackOwnership[idx] ?? 0) * ownerSign;
      if (Math.abs(d) > maxAbsDelta) {
        maxAbsDelta = Math.abs(d);
        repPt = sp;
      }
    }

    const aliveBestPct = Math.max(
      0,
      Math.min(100, Math.round(((bestOwnerOwnSum / stones.length + 1) / 2) * 100)),
    );
    const alivePlayedPct = Math.max(
      0,
      Math.min(100, Math.round(((playedOwnerOwnSum / stones.length + 1) / 2) * 100)),
    );

    if (
      Math.abs(ptsSum) >= OWNERSHIP_LEDGER_THRESHOLDS.GROUP_MIN_PTS &&
      Math.abs(aliveBestPct - alivePlayedPct) >= OWNERSHIP_LEDGER_THRESHOLDS.GROUP_MIN_ALIVE_PCT_DELTA
    ) {
      for (const sp of stones) {
        claimed[toFlatIndex(sp)] = 1;
      }
      const pts = +ptsSum.toFixed(1);
      const isOwnGroup = col === moverNum;

      let kind: OwnershipLedgerItemKind;
      if (isOwnGroup) {
        if (
          pts > 0 &&
          aliveBestPct >= OWNERSHIP_LEDGER_THRESHOLDS.GROUP_DEAD_BEST_MIN_PCT &&
          alivePlayedPct <= OWNERSHIP_LEDGER_THRESHOLDS.GROUP_DEAD_PLAYED_MAX_PCT
        ) {
          kind = 'own_group_died';
        } else if (pts > 0) {
          kind = 'own_group_weakened';
        } else {
          kind = 'own_group_saved';
        }
      } else if (
        pts > 0 &&
        aliveBestPct <= OWNERSHIP_LEDGER_THRESHOLDS.ENEMY_LIVED_BEST_MAX_PCT &&
        alivePlayedPct >= OWNERSHIP_LEDGER_THRESHOLDS.ENEMY_LIVED_PLAYED_MIN_PCT
      ) {
        kind = 'enemy_group_lived';
      } else if (pts > 0) {
        kind = 'enemy_group_strengthened';
      } else {
        kind = 'enemy_group_captured';
      }

      candidates.push({
        kind,
        region: regionOf19(repPt),
        repCoord: ptToCoord(repPt),
        repPt,
        stoneCount: stones.length,
        pts,
        aliveBestPct,
        alivePlayedPct,
      });
    }
  }

  // 第二级：对剩余未归属的空点（color === EMPTY）且 |Δ| >= 0.30 的同号点按 4-邻接 BFS 聚合成地域片区
  const bfsVisited = new Uint8Array(AREA);
  const TERRITORY_THRESHOLD = OWNERSHIP_LEDGER_THRESHOLDS.TERRITORY_CELL_MIN_DELTA;

  for (const startPt of POINTS) {
    if (beforeBoard.color[startPt] !== EMPTY) continue;
    const startIdx = toFlatIndex(startPt);
    if (claimed[startIdx] || bfsVisited[startIdx]) continue;
    const startDelta = delta[startIdx] ?? 0;
    if (Math.abs(startDelta) < TERRITORY_THRESHOLD) continue;

    const wantPositive = startDelta > 0;
    const queue: number[] = [startPt];
    bfsVisited[startIdx] = 1;
    const patchPts: number[] = [];
    let ptsSum = 0;
    let repPt = startPt;
    let maxAbs = Math.abs(startDelta);

    for (let head = 0; head < queue.length; head++) {
      const cur = queue[head]!;
      const curIdx = toFlatIndex(cur);
      const curDelta = delta[curIdx] ?? 0;
      patchPts.push(cur);
      ptsSum += curDelta;
      if (Math.abs(curDelta) > maxAbs) {
        maxAbs = Math.abs(curDelta);
        repPt = cur;
      }

      for (const d of D4) {
        const nb = cur + d;
        if (beforeBoard.color[nb] !== EMPTY) continue;
        const nbIdx = toFlatIndex(nb);
        if (nbIdx < 0 || nbIdx >= AREA || claimed[nbIdx] || bfsVisited[nbIdx]) continue;
        const nbDelta = delta[nbIdx] ?? 0;
        if (Math.abs(nbDelta) < TERRITORY_THRESHOLD) continue;
        if ((nbDelta > 0) !== wantPositive) continue;
        bfsVisited[nbIdx] = 1;
        queue.push(nb);
      }
    }

    if (Math.abs(ptsSum) >= OWNERSHIP_LEDGER_THRESHOLDS.TERRITORY_PATCH_MIN_PTS) {
      for (const pp of patchPts) {
        claimed[toFlatIndex(pp)] = 1;
      }
      const pts = +ptsSum.toFixed(1);
      candidates.push({
        kind: pts > 0 ? 'territory_lost' : 'territory_gained',
        region: regionOf19(repPt),
        repCoord: ptToCoord(repPt),
        repPt,
        pts,
      });
    }
  }

  // 排序筛选：最多 3 条主要亏损项 + 最多 1 条显著局部补偿项（仅在有正亏损项时附带）
  const lossItems = candidates
    .filter((c) => c.pts > 0)
    .sort((a, b) => b.pts - a.pts)
    .slice(0, OWNERSHIP_LEDGER_THRESHOLDS.MAX_LOSS_ITEMS);
  const compItems =
    lossItems.length > 0
      ? candidates
          .filter((c) => c.pts <= -OWNERSHIP_LEDGER_THRESHOLDS.COMPENSATION_MIN_ABS_PTS)
          .sort((a, b) => a.pts - b.pts)
          .slice(0, OWNERSHIP_LEDGER_THRESHOLDS.MAX_COMP_ITEMS)
      : [];
  const selectedInternal = [...lossItems, ...compItems];

  const selectedSum = selectedInternal.reduce((acc, it) => acc + it.pts, 0);
  const residualPts = +(totalDeltaPts - selectedSum).toFixed(1);

  const mismatchRatio =
    ptLoss >= OWNERSHIP_LEDGER_THRESHOLDS.CONFIDENCE_MIN_PT_LOSS
      ? Math.abs(totalDeltaPts - ptLoss) / ptLoss
      : 0;
  const confidence: 'high' | 'low' =
    ptLoss >= OWNERSHIP_LEDGER_THRESHOLDS.CONFIDENCE_MIN_PT_LOSS &&
    (totalDeltaPts <= 0 || mismatchRatio > OWNERSHIP_LEDGER_THRESHOLDS.CONFIDENCE_MAX_MISMATCH_RATIO)
      ? 'low'
      : 'high';

  const primary = lossItems[0];
  let isGote = false;
  if (
    confidence === 'high' &&
    primary &&
    topReplyMove !== undefined &&
    topReplyMove !== PASS &&
    playedMove !== PASS
  ) {
    const replyReg = regionOf19(topReplyMove);
    const playedReg = regionOf19(playedMove);
    const nearReply =
      primary.region === replyReg ||
      manhattan19(primary.repPt, topReplyMove) <= OWNERSHIP_LEDGER_THRESHOLDS.GOTE_NEAR_REPLY_MANHATTAN;
    const farFromPlayed =
      primary.region !== playedReg &&
      manhattan19(primary.repPt, playedMove) > OWNERSHIP_LEDGER_THRESHOLDS.GOTE_FAR_PLAYED_MANHATTAN;
    isGote = nearReply && farFromPlayed;
  }

  const items: OwnershipLedgerItemData[] = selectedInternal.map(({ repPt: _ignored, ...rest }) => rest);

  return {
    totalDeltaPts,
    ptLoss,
    confidence,
    isGote,
    items,
    residualPts,
  };
}

/**
 * 纯结构化单手四路搜索事实提取（无自然语言文案拼接）
 */
export function analyzeMoveFacts19(args: {
  moveNum: number;
  beforeNodeId?: string;
  beforeBoard: Board19;
  afterBoard: Board19;
  move: number;
  kyu: number;
  reads: FourWayReads19;
}): MoveTacticalAnalysis19 {
  const { moveNum, beforeNodeId, beforeBoard, afterBoard, move, kyu, reads } = args;
  const moverNum = beforeBoard.toPlay;
  const mover: PlayerColor = moverNum === BLACK ? 'black' : 'white';
  const s = signOfColor(moverNum);
  const { before, after, threat, baseline } = reads;

  const bestEntry = before.moves[0];
  const bestMove = bestEntry ? bestEntry.move : PASS;
  const bestSideWinrate = bestEntry
    ? moverNum === BLACK
      ? bestEntry.blackWinrate
      : 1 - bestEntry.blackWinrate
    : moverNum === BLACK
      ? before.blackWinrate
      : 1 - before.blackWinrate;
  const bestSideScore = bestEntry ? bestEntry.blackScoreLead * s : before.blackScoreLead * s;

  const afterSideWinrate = moverNum === BLACK ? after.blackWinrate : 1 - after.blackWinrate;
  const afterSideScore = after.blackScoreLead * s;

  const playedEntry = before.moves.find((m) => m.move === move);
  const isBest = bestMove === move || (playedEntry !== undefined && playedEntry === bestEntry);

  const wrLoss = isBest ? 0 : Math.max(0, bestSideWinrate - afterSideWinrate);
  const ptLoss = isBest ? 0 : Math.max(0, +(bestSideScore - afterSideScore).toFixed(1));
  const grade: MoveGrade = isBest ? 'best' : classifyMoveGrade19(ptLoss, wrLoss, bestSideWinrate);

  const isSolidMove = grade === 'best' || grade === 'good';
  const immediate = analyzeImmediateTactic19(beforeBoard, afterBoard, move);
  const tags: TacticalTag[] = isSolidMove
    ? [...immediate.positiveTags, ...immediate.fatalTags]
    : [...immediate.tags];
  const immediateFacts: ImmediateTacticFact[] = isSolidMove
    ? [...immediate.positiveFacts]
    : [...immediate.facts];
  const lookaheadNotes: LookaheadNoteFact[] = [];

  const hasFactTag = (f: ImmediateTacticFact, tag: TacticalTag): boolean =>
    (f.tags as readonly TacticalTag[]).includes(tag);
  const selfAtariFact = immediate.flawFacts.find((f) => hasFactTag(f, 'self_atari'));
  const ladderFact = immediate.flawFacts.find((f) => hasFactTag(f, 'ladder_escape_fails'));
  const redundantConnectFact = immediate.flawFacts.find((f) => hasFactTag(f, 'redundant_connect'));
  const lowLibFact = immediate.flawFacts.find((f) => hasFactTag(f, 'low_liberties'));

  // 仅在稳健/最佳手时附加正向布局/棋形描述，避免失误手出现“小尖好形”矛盾
  if (
    isSolidMove &&
    move !== PASS &&
    beforeBoard.moveCount < GAME_PHASE_THRESHOLDS.OPENING_SOLID_NOTE_MAX_MOVE_COUNT &&
    tags.length === 0
  ) {
    const lh = lineHeight19(move);
    if (lh === 3) lookaheadNotes.push({ kind: 'line3' });
    else if (lh === 4) lookaheadNotes.push({ kind: 'line4' });
    else if (DIAG.some((d) => beforeBoard.color[move + d] === moverNum)) {
      lookaheadNotes.push({ kind: 'kosumi' });
    }
  } else if (
    !isSolidMove &&
    immediateFacts.length === 0 &&
    lookaheadNotes.length === 0 &&
    bestMove !== PASS
  ) {
    lookaheadNotes.push({
      kind: 'slow_direction',
      region: regionOf19(bestMove),
      coord: ptToCoord(bestMove),
    });
  }

  let loseStoneFact: { coord: string; count: number } | undefined;
  let deadTargetCoord: string | undefined;

  // 1. 前瞻验证（是否真切断、救死棋、吃废子、送死己方活棋）
  if (move !== PASS) {
    const moveAlive = ownForColor(after, move, moverNum);
    if (immediate.cutTargets.length >= 2 && moveAlive > TACTIC_THRESHOLDS.CUT_MOVE_ALIVE_MIN) {
      const topAfter = after.moves[0];
      const pvSeq = topAfter ? [topAfter.move, ...topAfter.pv] : [];
      const bOut = playSequenceOnClone(afterBoard, pvSeq, TACTIC_THRESHOLDS.CUT_PV_STEPS);
      const o = oppColor(moverNum);
      const stillApart =
        immediate.cutTargets.every((p) => bOut.color[p] === o) &&
        new Set(immediate.cutTargets.map((p) => bOut.head[p])).size === immediate.cutTargets.length;
      if (stillApart) {
        tags.push('cut');
        lookaheadNotes.push({ kind: 'cut_success' });
      }
    }

    // 仅在失误/缓手时标记孤子被吃，避免单次估值对稳健手推测性夸奖“弃子腾挪”
    if (moveAlive < TACTIC_THRESHOLDS.STONE_LOST_OWNERSHIP_MAX && !isSolidMove) {
      tags.push('stone_lost');
      lookaheadNotes.push({ kind: 'self_dead' });
    }

    if (immediate.rescuedStones.length > 0) {
      const avgOwn =
        immediate.rescuedStones.reduce((acc, p) => acc + ownForColor(after, p, moverNum), 0) /
        immediate.rescuedStones.length;
      if (
        avgOwn < TACTIC_THRESHOLDS.HOPELESS_RESCUE_OWNERSHIP_MAX &&
        (grade === 'mistake' || grade === 'blunder')
      ) {
        tags.push('hopeless_rescue');
        lookaheadNotes.push({ kind: 'hopeless_rescue' });
      }
    }

    if (baseline && (grade === 'inaccuracy' || grade === 'mistake' || grade === 'blunder')) {
      const o = oppColor(moverNum);
      const seenDead = new Set<number>();
      for (const d of D4) {
        const q = move + d;
        if (beforeBoard.color[q] !== o || seenDead.has(beforeBoard.head[q]!)) continue;
        seenDead.add(beforeBoard.head[q]!);
        const chain = beforeBoard.chainStones(q);
        const avgDead =
          chain.reduce(
            (acc, p) =>
              acc + Math.min(ownForColor(before, p, moverNum), ownForColor(baseline, p, moverNum)),
            0,
          ) / chain.length;
        if (avgDead > TACTIC_THRESHOLDS.DEAD_TARGET_OWNERSHIP_MIN) {
          tags.push('dead_target');
          deadTargetCoord = ptToCoord(chain[0]!);
          lookaheadNotes.push({ kind: 'dead_target', coord: deadTargetCoord });
          break;
        }
      }
    }

    const newlyLost = POINTS.filter(
      (p) =>
        beforeBoard.color[p] === moverNum &&
        afterBoard.color[p] === moverNum &&
        ownForColor(before, p, moverNum) > TACTIC_THRESHOLDS.NEWLY_LOST_BEFORE_OWNERSHIP_MIN &&
        ownForColor(after, p, moverNum) < TACTIC_THRESHOLDS.NEWLY_LOST_AFTER_OWNERSHIP_MAX,
    );
    if (newlyLost.length > 0 && (grade === 'mistake' || grade === 'blunder')) {
      tags.push('loses_stones');
      loseStoneFact = { coord: ptToCoord(newlyLost[0]!), count: newlyLost.length };
      lookaheadNotes.push({ kind: 'loses_stones', ...loseStoneFact });
    }
  }

  // 2. 先手威胁检测（threat 虚拟脱先读盘）
  let senteThreat: SenteThreatData | undefined;
  if (threat && move !== PASS && threat.moves.length > 0) {
    const topThreatVisits = threat.moves[0]!.visits;
    const tb = afterBoard.clone();
    tb.play(PASS);

    for (const cand of threat.moves) {
      if (
        cand.move === PASS ||
        manhattan19(cand.move, move) > TACTIC_THRESHOLDS.THREAT_MAX_MANHATTAN ||
        cand.visits < topThreatVisits * TACTIC_THRESHOLDS.THREAT_MIN_VISIT_RATIO
      ) {
        continue;
      }
      if (!tb.isLegal(cand.move)) continue;
      const tb2 = tb.clone();
      tb2.play(cand.move);
      const tInfo = analyzeImmediateTactic19(tb, tb2, cand.move);
      if (
        tInfo.positiveTags.includes('capture') ||
        tInfo.positiveTags.includes('atari') ||
        tInfo.positiveTags.includes('double_atari') ||
        tInfo.cutTargets.length >= 2
      ) {
        const expectedReply = after.moves[0]?.move ?? PASS;
        const isForcing =
          expectedReply !== PASS &&
          (after.moves[0]?.visits ?? 0) >=
            Math.max(1, after.visits) * TACTIC_THRESHOLDS.THREAT_FORCING_VISIT_RATIO &&
          (manhattan19(expectedReply, move) <= TACTIC_THRESHOLDS.THREAT_FORCING_MOVE_DIST ||
            manhattan19(expectedReply, cand.move) <= TACTIC_THRESHOLDS.THREAT_FORCING_CAND_DIST);
        const firstPositive = tInfo.positiveFacts[0];
        senteThreat = {
          threatCoord: ptToCoord(cand.move),
          ...(firstPositive
            ? { actionFact: firstPositive }
            : {
                fallbackActionKind:
                  tInfo.cutTargets.length >= 2 ? 'severe_cut' : 'severe_attack',
              }),
          isForcing,
          ...(expectedReply !== PASS ? { expectedReplyCoord: ptToCoord(expectedReply) } : {}),
        };
        break;
      }
    }
  }

  // 3. 九大区域领地目的检测（baseline 虚拟脱先读盘）
  let areaPurpose: AreaPurposeData | undefined;
  if (baseline && move !== PASS) {
    const gain = new Float64Array(9);
    const ownedBefore = new Float64Array(9);
    const ownedAfter = new Float64Array(9);
    const regionCounts = new Int16Array(9);

    POINTS.forEach((p, idx) => {
      const r = regionIndex19(p);
      regionCounts[r]!++;
      gain[r]! += ((after.blackOwnership[idx] ?? 0) - (baseline.blackOwnership[idx] ?? 0)) * s * 0.5;
      ownedBefore[r]! += (before.blackOwnership[idx] ?? 0) * s;
      ownedAfter[r]! += (after.blackOwnership[idx] ?? 0) * s;
    });

    let topR = 0;
    for (let r = 1; r < 9; r++) {
      if (gain[r]! > gain[topR]!) topR = r;
    }

    if (gain[topR]! >= AREA_PURPOSE_THRESHOLDS.MIN_GAIN_PTS) {
      const cnt = Math.max(1, regionCounts[topR]!);
      const avgPre = ownedBefore[topR]! / cnt;
      const avgPost = ownedAfter[topR]! / cnt;
      const kind: AreaPurposeFact['kind'] =
        avgPre > AREA_PURPOSE_THRESHOLDS.PROTECTS_PRE_OWN
          ? 'protects'
          : avgPre < AREA_PURPOSE_THRESHOLDS.REDUCES_PRE_OWN
            ? 'reduces'
            : avgPost > AREA_PURPOSE_THRESHOLDS.CLAIMS_POST_OWN
              ? 'claims'
              : 'builds';
      const oppWanted = baseline.moves.find((m) => m.move !== PASS);
      const isMutualKeyPoint =
        oppWanted !== undefined &&
        manhattan19(oppWanted.move, move) <= AREA_PURPOSE_THRESHOLDS.MUTUAL_KEY_POINT_MAX_MANHATTAN;
      areaPurpose = {
        region: REGIONS_ORDER[topR]!,
        kind,
        gainPts: +gain[topR]!.toFixed(1),
        isMutualKeyPoint,
      };
    }
  }

  // 4. 失误后的对手反击惩罚（refutation）与双分支归属权账本（ownershipLedger）
  const phase = getGamePhase19(moveNum);
  const isBadMove = grade === 'inaccuracy' || grade === 'mistake' || grade === 'blunder';
  const topReply = after.moves[0];

  const ownershipLedger: OwnershipLedgerData | undefined =
    !isBest && reads.bestAfter && bestMove !== PASS && bestMove !== move
      ? analyzeOwnershipLedger19({
          beforeBoard,
          playedMove: move,
          bestMove,
          moverNum,
          ptLoss,
          playedAfter: after,
          bestAfter: reads.bestAfter,
          ...(topReply && topReply.move !== PASS ? { topReplyMove: topReply.move } : {}),
        })
      : undefined;

  const primaryLoss =
    ownershipLedger?.confidence === 'high'
      ? ownershipLedger.items.find((it) => it.pts > 0)
      : undefined;
  const localComp =
    ownershipLedger?.confidence === 'high'
      ? ownershipLedger.items.find((it) => it.pts < 0)
      : undefined;

  let refutation: RefutationData | undefined;
  if (isBadMove && topReply && topReply.move !== PASS && afterBoard.isLegal(topReply.move)) {
    const rb = afterBoard.clone();
    rb.play(topReply.move);
    const replyTactic = analyzeImmediateTactic19(afterBoard, rb, topReply.move);
    const replyCoord = ptToCoord(topReply.move);
    const firstReplyPositive = replyTactic.positiveFacts[0];
    let consequence: RefutationConsequenceData;
    if (firstReplyPositive) {
      consequence = { kind: 'tactic', fact: firstReplyPositive };
    } else if (replyTactic.cutTargets.length >= 2) {
      consequence = { kind: 'reply_cut', coord: replyCoord };
    } else if (ownershipLedger?.confidence === 'high' && ownershipLedger.isGote && primaryLoss) {
      consequence = {
        kind: 'gote_take',
        region: primaryLoss.region,
        coord: replyCoord,
        pts: primaryLoss.pts,
      };
    } else if (
      regionOf19(bestMove !== PASS ? bestMove : topReply.move) !==
      (move !== PASS ? regionOf19(move) : 'center')
    ) {
      consequence = {
        kind: 'tenuki_take',
        region: regionOf19(topReply.move),
        coord: replyCoord,
      };
    } else {
      consequence = { kind: 'counter_take', coord: replyCoord };
    }
    refutation = {
      replyCoord,
      consequence,
      pv: [topReply.move, ...topReply.pv.slice(0, 4)].map(ptToCoord),
    };
  }

  // 5. 提炼失误真实病因（高置信账本第一优先定性；低置信只讲大方向；战术标签作补充）
  let rootCause: RootCauseFact | undefined;
  if (isBadMove) {
    const playedCoord = ptToCoord(move);
    const bestCoordStr = ptToCoord(bestMove);
    const playedReg = move !== PASS ? regionOf19(move) : 'center';
    const bestReg = bestMove !== PASS ? regionOf19(bestMove) : 'center';
    const hasSuperficialAction =
      tags.includes('atari') || tags.includes('capture') || tags.includes('connect');
    const superficialAction: Exclude<RootCauseActionKind, 'play'> = tags.includes('atari')
      ? 'atari'
      : tags.includes('capture')
        ? 'capture'
        : 'connect';

    const footnote: RootCauseFootnoteKind | undefined = tags.includes('self_atari')
      ? 'self_atari'
      : tags.includes('ladder_escape_fails')
        ? 'ladder_escape_fails'
        : tags.includes('fills_own_eye')
          ? 'fills_own_eye'
          : tags.includes('dead_target')
            ? 'dead_target'
            : tags.includes('redundant_connect')
              ? 'redundant_connect'
              : undefined;

    if (ownershipLedger && ownershipLedger.confidence === 'low') {
      rootCause =
        bestMove !== PASS
          ? {
              kind: 'scattered_with_best',
              playedRegion: playedReg,
              playedCoord,
              ptLoss,
              bestRegion: bestReg,
              bestCoord: bestCoordStr,
            }
          : { kind: 'scattered', ptLoss };
    } else if (ownershipLedger && ownershipLedger.confidence === 'high') {
      if (primaryLoss) {
        if (ownershipLedger.isGote && refutation) {
          rootCause = {
            kind: 'gote_loss',
            playedRegion: playedReg,
            playedCoord,
            lossRegion: primaryLoss.region,
            replyCoord: refutation.replyCoord,
            primaryLoss,
            ...(localComp ? { localComp } : {}),
            ...(footnote ? { footnote } : {}),
          };
        } else if (
          hasSuperficialAction &&
          (primaryLoss.kind === 'own_group_died' || primaryLoss.kind === 'own_group_weakened')
        ) {
          rootCause = {
            kind: 'superficial_loss',
            action: superficialAction,
            playedCoord,
            primaryLoss,
            ...(localComp ? { localComp } : {}),
            ...(footnote ? { footnote } : {}),
          };
        } else {
          rootCause = {
            kind: 'ledger_primary',
            primaryLoss,
            ...(localComp ? { localComp } : {}),
            ...(footnote ? { footnote } : {}),
          };
        }
      } else {
        rootCause =
          bestMove !== PASS
            ? {
                kind: 'dispersed_with_best',
                ptLoss,
                bestRegion: bestReg,
                bestCoord: bestCoordStr,
              }
            : { kind: 'dispersed_no_best', ptLoss };
      }
    } else if (tags.includes('loses_stones') && loseStoneFact) {
      rootCause = hasSuperficialAction
        ? {
            kind: 'missed_defense_with_action',
            action: superficialAction,
            playedCoord,
            loseCoord: loseStoneFact.coord,
            loseCount: loseStoneFact.count,
          }
        : {
            kind: 'missed_defense_no_action',
            loseCoord: loseStoneFact.coord,
            loseCount: loseStoneFact.count,
          };
    } else if (tags.includes('self_atari')) {
      rootCause = {
        kind: 'self_atari',
        coord: playedCoord,
        ...(selfAtariFact ? { fact: selfAtariFact } : {}),
      };
    } else if (tags.includes('ladder_escape_fails')) {
      rootCause = {
        kind: 'ladder_escape_fails',
        coord: playedCoord,
        ...(ladderFact ? { fact: ladderFact } : {}),
      };
    } else if (tags.includes('hopeless_rescue')) {
      rootCause = { kind: 'hopeless_rescue' };
    } else if (tags.includes('fills_own_eye')) {
      rootCause = { kind: 'fills_own_eye', coord: playedCoord };
    } else if (tags.includes('dead_target') && deadTargetCoord) {
      rootCause =
        bestMove !== PASS
          ? {
              kind: 'dead_target',
              noteCoord: deadTargetCoord,
              bestRegion: bestReg,
              bestCoord: bestCoordStr,
            }
          : { kind: 'dead_target', noteCoord: deadTargetCoord };
    } else if (tags.includes('redundant_connect')) {
      rootCause = {
        kind: 'redundant_connect',
        coord: playedCoord,
        ...(redundantConnectFact ? { fact: redundantConnectFact } : {}),
      };
    } else if (tags.includes('empty_triangle')) {
      rootCause = { kind: 'empty_triangle', coord: playedCoord };
    } else if (tags.includes('early_first_line')) {
      rootCause = { kind: 'early_first_line', coord: playedCoord };
    } else if (
      tags.includes('low_liberties') &&
      ptLoss >= TACTIC_THRESHOLDS.LOW_LIBERTIES_ROOT_CAUSE_MIN_PT_LOSS
    ) {
      rootCause = {
        kind: 'low_liberties',
        coord: playedCoord,
        ...(lowLibFact ? { fact: lowLibFact } : {}),
      };
    } else if (bestMove !== PASS && bestReg !== playedReg) {
      rootCause = { kind: 'slow_with_best', bestRegion: bestReg, bestCoord: bestCoordStr };
    } else if (bestMove !== PASS) {
      rootCause = {
        kind: 'slow_local',
        playedRegion: playedReg,
        playedCoord,
        bestCoord: bestCoordStr,
      };
    } else {
      rootCause = { kind: 'slow_generic' };
    }
  }

  // 6. 正解棋理意图分析
  const bestMoveReasons: BestMoveReasonFact[] = [];
  if (!isBest && bestMove !== PASS && beforeBoard.isLegal(bestMove)) {
    const bestCoordStr = ptToCoord(bestMove);
    const bestReg = regionOf19(bestMove);
    const playedReg = move !== PASS ? regionOf19(move) : 'center';

    const bestAfterBoard = beforeBoard.clone();
    bestAfterBoard.play(bestMove);
    const bestTactic = analyzeImmediateTactic19(beforeBoard, bestAfterBoard, bestMove);

    if (primaryLoss) {
      if (primaryLoss.kind === 'own_group_died' || primaryLoss.kind === 'own_group_weakened') {
        bestMoveReasons.push({ kind: 'save_group', item: primaryLoss });
      } else if (
        primaryLoss.kind === 'enemy_group_lived' ||
        primaryLoss.kind === 'enemy_group_strengthened'
      ) {
        bestMoveReasons.push({ kind: 'press_enemy', item: primaryLoss });
      } else if (primaryLoss.kind === 'territory_lost') {
        bestMoveReasons.push({
          kind: ownershipLedger?.isGote ? 'sente_territory' : 'guard_territory',
          item: primaryLoss,
        });
      }
    }

    if (
      bestMoveReasons.length < 2 &&
      topReply &&
      topReply.move !== PASS &&
      bestMove === topReply.move
    ) {
      bestMoveReasons.push({ kind: 'vital_point', coord: bestCoordStr });
    }

    if (bestMoveReasons.length < 2) {
      if (bestTactic.positiveTags.includes('double_atari')) {
        bestMoveReasons.push({ kind: 'double_atari' });
      } else if (bestTactic.positiveTags.includes('rescue')) {
        bestMoveReasons.push({ kind: 'rescue' });
      } else if (bestTactic.cutTargets.length >= 2) {
        bestMoveReasons.push({ kind: 'cut' });
      } else if (bestTactic.positiveTags.includes('atari')) {
        bestMoveReasons.push({ kind: 'atari' });
      } else if (bestTactic.positiveTags.includes('connect')) {
        bestMoveReasons.push({ kind: 'connect' });
      } else if (!ownershipLedger && tags.includes('loses_stones') && bestMoveReasons.length === 0) {
        bestMoveReasons.push({ kind: 'protect_weak' });
      } else if (
        bestReg !== playedReg &&
        bestMoveReasons.length === 0 &&
        (!ownershipLedger || ownershipLedger.confidence === 'high')
      ) {
        bestMoveReasons.push({ kind: 'tenuki', region: bestReg, coord: bestCoordStr });
      }
    }
  }

  return {
    moveNum,
    ...(beforeNodeId ? { beforeNodeId } : {}),
    mover,
    playerRankLabel: formatStandardRank(kyu),
    coachTier: kyuToCoachTier(kyu),
    phase,
    playedCoord: ptToCoord(move),
    bestCoord: ptToCoord(bestMove),
    grade,
    ptLoss,
    wrLossPct: Math.round(wrLoss * 100),
    blackWinrateAfter: +(after.blackWinrate * 100).toFixed(1),
    blackScoreLeadAfter: +after.blackScoreLead.toFixed(1),
    playedPv: topReply ? [topReply.move, ...topReply.pv.slice(0, 4)].map(ptToCoord) : [],
    bestPv: bestEntry ? [bestEntry.move, ...bestEntry.pv.slice(0, 4)].map(ptToCoord) : [],
    tacticalTags: [...new Set(tags)],
    immediateFacts,
    lookaheadNotes,
    ...(rootCause ? { rootCause } : {}),
    bestMoveReasons: bestMoveReasons.slice(0, 2),
    ...(ownershipLedger ? { ownershipLedger } : {}),
    ...(senteThreat ? { senteThreat } : {}),
    ...(areaPurpose ? { areaPurpose } : {}),
    ...(refutation ? { refutation } : {}),
  };
}

/** 基于全谱胜率曲线、粗扫失误与精算关键手，生成结构化三阶段全局复盘概览数据 */
export function analyzeGameReviewOverview19(args: {
  curve: ReviewCurvePoint[];
  cruxCandidates: ReviewCruxInput[];
  keyMoments: KeyMomentItem[];
  totalMoves: number;
  komi: number;
  blackName?: string;
  whiteName?: string;
  resultText?: string;
  reviewTarget: 'black' | 'white' | 'both';
}): GameReviewOverviewData {
  const {
    curve,
    cruxCandidates,
    keyMoments,
    totalMoves,
    komi,
    blackName,
    whiteName,
    resultText,
    reviewTarget,
  } = args;

  const findCurvePoint = (targetMove: number): ReviewCurvePoint => {
    if (curve.length === 0) {
      return { moveNum: targetMove, blackWinratePct: 50, blackScoreLead: 0 };
    }
    const exact = curve.find((p) => p.moveNum === targetMove);
    if (exact) return exact;
    let nearest = curve[0]!;
    let bestDist = Math.abs(nearest.moveNum - targetMove);
    for (const ptItem of curve) {
      const dist = Math.abs(ptItem.moveNum - targetMove);
      if (dist < bestDist) {
        bestDist = dist;
        nearest = ptItem;
      }
    }
    return nearest;
  };

  const scannedBlack = reviewTarget === 'black' || reviewTarget === 'both';
  const scannedWhite = reviewTarget === 'white' || reviewTarget === 'both';
  const blackMistakeStats = scannedBlack ? { inaccuracies: 0, mistakes: 0, blunders: 0 } : undefined;
  const whiteMistakeStats = scannedWhite ? { inaccuracies: 0, mistakes: 0, blunders: 0 } : undefined;

  for (const c of cruxCandidates) {
    const sev = classifyCruxSeverity19(c.estimatedPtLoss, c.wrLoss);
    if (!sev) continue;
    const bucket = c.mover === BLACK ? blackMistakeStats : whiteMistakeStats;
    if (!bucket) continue;
    if (sev === 'blunder') bucket.blunders++;
    else if (sev === 'mistake') bucket.mistakes++;
    else bucket.inaccuracies++;
  }

  const allStageDefs: ReadonlyArray<{
    key: ReviewStageData['key'];
    startMove: number;
    endMove: number;
  }> = [
    {
      key: 'opening',
      startMove: 1,
      endMove: Math.min(GAME_PHASE_THRESHOLDS.OPENING_MAX_MOVE, totalMoves),
    },
    {
      key: 'middlegame',
      startMove: GAME_PHASE_THRESHOLDS.OPENING_MAX_MOVE + 1,
      endMove: Math.min(GAME_PHASE_THRESHOLDS.MIDDLEGAME_MAX_MOVE, totalMoves),
    },
    {
      key: 'endgame',
      startMove: GAME_PHASE_THRESHOLDS.MIDDLEGAME_MAX_MOVE + 1,
      endMove: totalMoves,
    },
  ];
  const stageDefs = allStageDefs.filter((d) => d.startMove <= totalMoves);

  const stages: ReviewStageData[] = stageDefs.map((def) => {
    const startPt = findCurvePoint(Math.max(0, def.startMove - 1));
    const endPt = findCurvePoint(def.endMove);
    const stageCrux = cruxCandidates.filter(
      (c) => c.moveNum >= def.startMove && c.moveNum <= def.endMove,
    );
    const blackMistakes = stageCrux.filter(
      (c) => c.mover === BLACK && classifyCruxSeverity19(c.estimatedPtLoss, c.wrLoss) !== null,
    ).length;
    const whiteMistakes = stageCrux.filter(
      (c) => c.mover === WHITE && classifyCruxSeverity19(c.estimatedPtLoss, c.wrLoss) !== null,
    ).length;

    let peak: ReviewCruxInput | undefined;
    for (const c of stageCrux) {
      if (!peak || c.estimatedPtLoss + c.wrLoss * 20 > peak.estimatedPtLoss + peak.wrLoss * 20) {
        peak = c;
      }
    }

    const startWr = +startPt.blackWinratePct.toFixed(1);
    const endWr = +endPt.blackWinratePct.toFixed(1);
    const startLead = +startPt.blackScoreLead.toFixed(1);
    const endLead = +endPt.blackScoreLead.toFixed(1);
    const swing = +(endWr - startWr).toFixed(1);

    return {
      key: def.key,
      startMove: def.startMove,
      endMove: def.endMove,
      startBlackWinratePct: startWr,
      endBlackWinratePct: endWr,
      startBlackScoreLead: startLead,
      endBlackScoreLead: endLead,
      swing,
      ...(scannedBlack ? { blackMistakes } : {}),
      ...(scannedWhite ? { whiteMistakes } : {}),
      ...(peak ? { peak } : {}),
    };
  });

  const endCurve = findCurvePoint(totalMoves);
  const turning = keyMoments.find((m) => m.isTurningPoint) ?? keyMoments[0];

  const tagCounts = new Map<string, number>();
  for (const km of keyMoments) {
    for (const tag of km.factSheet.tacticalTags) {
      tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
    }
  }
  const hasTag = (tg: string) => (tagCounts.get(tg) ?? 0) > 0;
  const totalBlunders = (blackMistakeStats?.blunders ?? 0) + (whiteMistakeStats?.blunders ?? 0);
  const totalMistakes = (blackMistakeStats?.mistakes ?? 0) + (whiteMistakeStats?.mistakes ?? 0);

  const habits: ReviewHabitKind[] = [];
  if (hasTag('loses_stones')) habits.push('loses_stones');
  if (hasTag('empty_triangle') || hasTag('redundant_connect')) habits.push('shape');
  if (hasTag('early_first_line') || hasTag('dead_target')) habits.push('dead_waste');
  if (hasTag('self_atari') || hasTag('ladder_escape_fails') || hasTag('hopeless_rescue')) {
    habits.push('ladder');
  }
  if (habits.length === 0) {
    if (
      totalBlunders >= OVERVIEW_THRESHOLDS.HABIT_VOLATILE_BLUNDERS ||
      totalMistakes >= OVERVIEW_THRESHOLDS.HABIT_VOLATILE_MISTAKES
    ) {
      habits.push('volatile');
    } else if (turning && turning.ptLoss >= OVERVIEW_THRESHOLDS.HABIT_CLOSE_TURNING_PT_LOSS) {
      habits.push('close');
    } else {
      habits.push('steady');
    }
  }

  return {
    ...(blackName !== undefined ? { blackName } : {}),
    ...(whiteName !== undefined ? { whiteName } : {}),
    komi,
    totalMoves,
    ...(resultText ? { resultText } : {}),
    reviewTarget,
    endCurve,
    ...(turning ? { turning } : {}),
    stages,
    ...(blackMistakeStats ? { blackMistakeStats } : {}),
    ...(whiteMistakeStats ? { whiteMistakeStats } : {}),
    habits,
  };
}

/** 赛后挑出最适合当前段位复盘的最多 3 个关键失误（含全场最大胜负转折点） */
export function selectKeyMoments19(
  candidates: Array<{ nodeId: string; bestMovePrior: number; factSheet: MoveFactSheet }>,
  kyu: number,
  opts: { max?: number; minMoveGap?: number; ptCap?: number } = {},
): KeyMomentItem[] {
  const max = opts.max ?? KEY_MOMENTS_THRESHOLDS.DEFAULT_MAX;
  const gap = opts.minMoveGap ?? KEY_MOMENTS_THRESHOLDS.DEFAULT_MIN_MOVE_GAP;
  const cap = opts.ptCap ?? KEY_MOMENTS_THRESHOLDS.DEFAULT_PT_CAP;
  const tier = kyuToCoachTier(kyu);
  const threshold = KEY_MOMENTS_THRESHOLDS.FINDABLE_PRIOR_BY_TIER[tier];

  const scored: Array<{ nodeId: string; factSheet: MoveFactSheet; score: number }> = [];
  for (const item of candidates) {
    const { factSheet } = item;
    if (
      factSheet.grade === 'best' ||
      factSheet.grade === 'good' ||
      factSheet.ptLoss < KEY_MOMENTS_THRESHOLDS.MIN_PT_LOSS
    ) {
      continue;
    }
    const weight = Math.min(
      1,
      Math.max(KEY_MOMENTS_THRESHOLDS.MIN_PRIOR_WEIGHT, item.bestMovePrior / threshold),
    );
    scored.push({
      nodeId: item.nodeId,
      factSheet,
      score: Math.min(factSheet.ptLoss, cap) * weight,
    });
  }

  scored.sort((a, b) => b.score - a.score);
  const picked: typeof scored = [];
  for (const s of scored) {
    if (picked.length >= max) break;
    if (picked.every((p) => Math.abs(p.factSheet.moveNum - s.factSheet.moveNum) >= gap)) {
      picked.push(s);
    }
  }

  const turning = picked[0];
  return picked
    .sort((a, b) => a.factSheet.moveNum - b.factSheet.moveNum)
    .map((p) => ({
      nodeId: p.nodeId,
      moveNum: p.factSheet.moveNum,
      playedCoord: p.factSheet.playedCoord,
      bestCoord: p.factSheet.bestCoord,
      ptLoss: p.factSheet.ptLoss,
      isTurningPoint: picked.length > 1 && p === turning,
      factSheet: p.factSheet,
    }));
}

export { hasFatalTacticalTag };
