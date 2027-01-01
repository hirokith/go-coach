/**
 * 19×19 本地棋理事实提取器 (MoveFactSheet Generator)
 *
 * 将 GoYomi 的 4 路搜索对比理念扩展至 19 路标准棋盘：
 * 1. 静态棋形与战术判定（提子、打劫、救子、打吃/双打吃、征子、空三角、虎口/双愚形粘、自撞一气、填自眼、过早爬一线）；
 * 2. 19 路九大语义区域映射（四角 0..5×0..5、四边 0..5×6..12、中腹 6..12×6..12）；
 * 3. 四路搜索对比（before / after / threat 虚拟脱先威胁 / baseline 虚拟脱先价值），
 *    在毫秒内生成 100% 确定性的 MoveFactSheet JSON 供云端 gpt-6-luna 老师讲解。
 */
import type {
  AreaPurposeFact,
  BoardRegion19,
  GameReviewOverview,
  GameStageSummary,
  KeyMomentItem,
  MoveFactSheet,
  MoveGrade,
  OwnershipLedgerFact,
  OwnershipLedgerItem,
  OwnershipLedgerItemKind,
  PlayerColor,
  RefutationFact,
  SenteThreatFact,
} from '../../shared/types';
import type { AppLocale } from '../../shared/i18n';
import { formatStandardRank, kyuToCoachTier } from '../../shared/types';
import { getActiveLocale, i18n } from '../i18n';
import {
  AREA,
  BLACK,
  Board19,
  D4,
  DIAG,
  EMPTY,
  N,
  oppColor,
  PASS,
  POINTS,
  ptToCoord,
  ptX,
  ptY,
  type StoneNumColor,
  toFlatIndex,
  WHITE,
} from './board19';
import { ladderCapture19, ladderThreat19 } from './ladder';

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

const REGIONS_ORDER: readonly BoardRegion19[] = [
  'top_left',
  'top_side',
  'top_right',
  'left_side',
  'center',
  'right_side',
  'bottom_left',
  'bottom_side',
  'bottom_right',
];

export const REGION_ZH: Record<BoardRegion19, string> = {
  top_left: '左上角',
  top_side: '上边',
  top_right: '右上角',
  left_side: '左边',
  center: '中腹',
  right_side: '右边',
  bottom_left: '左下角',
  bottom_side: '下边',
  bottom_right: '右下角',
};

export const GRADE_ZH: Record<MoveGrade, string> = {
  best: '最佳选点',
  good: '稳健',
  inaccuracy: '缓手',
  mistake: '失误',
  blunder: '恶手',
};

export function getRegionLabel(region: BoardRegion19, locale?: AppLocale): string {
  return i18n.getFixedT(locale ?? getActiveLocale())(`regions.${region}`);
}

export function formatLocalizedRefutationClause(
  refutation: Pick<RefutationFact, 'replyCoord' | 'consequenceZh'>,
  prefixKind: 'opponent' | 'opponentNext' | 'rival' = 'opponentNext',
  locale?: AppLocale,
): string {
  const t = i18n.getFixedT(locale ?? getActiveLocale());
  const prefix =
    prefixKind === 'opponent'
      ? t('explain.refutation.prefixOpponent')
      : prefixKind === 'rival'
        ? t('explain.refutation.prefixRival')
        : t('explain.refutation.prefixOpponentNext');
  const coord = refutation.replyCoord.trim();
  const cons = refutation.consequenceZh.trim();
  if (!cons) {
    return coord
      ? t('explain.refutation.fallbackCounterCoord', { prefix, coord })
      : t('explain.refutation.fallbackCounter', { prefix });
  }
  if (coord && cons.toUpperCase().split(/[^A-Z0-9]+/).includes(coord.toUpperCase())) {
    return `${prefix}${cons}`;
  }
  return coord ? t('explain.refutation.withCoord', { prefix, coord, cons }) : `${prefix}${cons}`;
}

export function getGradeLabel(grade: MoveGrade, locale?: AppLocale): string {
  return i18n.getFixedT(locale ?? getActiveLocale())(`grades.${grade}`);
}

/** 19 路九大区域划分：0..5 为角边线带，6..12 为中腹段，13..18 为对侧角边线带 */
export function regionIndex19(p: number): number {
  const x = ptX(p);
  const y = ptY(p);
  const rx = x <= 5 ? 0 : x <= 12 ? 1 : 2;
  const ry = y <= 5 ? 0 : y <= 12 ? 1 : 2;
  return ry * 3 + rx;
}

export function regionOf19(p: number): BoardRegion19 {
  return REGIONS_ORDER[regionIndex19(p)]!;
}

const signOf = (c: StoneNumColor): number => (c === BLACK ? 1 : -1);
const manhattan = (a: number, b: number): number =>
  Math.abs(ptX(a) - ptX(b)) + Math.abs(ptY(a) - ptY(b));

function ownForColor(an: PositionAnalysis19, p: number, c: StoneNumColor): number {
  const idx = toFlatIndex(p);
  if (idx < 0 || idx >= AREA) return 0;
  return (an.blackOwnership[idx] ?? 0) * signOf(c);
}

/** 检测空点 p 两侧同色棋串是否已经通过虎口（diagonal）或双（bamboo）自然连接 */
export function linkThrough19(board: Board19, p: number, c: StoneNumColor): 'diagonal' | 'bamboo' | null {
  for (const d of D4) {
    for (const e of D4) {
      if (e === d || e === -d) continue;
      const a = p + d;
      const b = p + e;
      if (
        board.color[a] === c &&
        board.color[b] === c &&
        board.head[a] !== board.head[b] &&
        board.color[p + d + e] === EMPTY
      ) {
        return 'diagonal';
      }
      const pairs = [p - d, p + d, p - d + e, p + d + e];
      if (
        pairs.every((q) => board.color[q] === c) &&
        board.color[b] === EMPTY &&
        board.head[p - d] !== board.head[p + d]
      ) {
        return 'bamboo';
      }
    }
  }
  return null;
}

function classifyMoveGrade(ptLoss: number, wrLoss: number, bestSideWinrate: number): MoveGrade {
  let grade: MoveGrade;
  if (ptLoss < 1.5 && wrLoss < 0.05) grade = 'good';
  else if (ptLoss < 4.0 && wrLoss < 0.12) grade = 'inaccuracy';
  else if (ptLoss < 9.0 && wrLoss < 0.25) grade = 'mistake';
  else grade = 'blunder';

  // 胜势或绝境（胜率 >97% 或 <3%）时胜率几乎不动，以目数损失为准避免误判好手
  if (ptLoss < 1.5 && (bestSideWinrate > 0.97 || bestSideWinrate < 0.03)) {
    grade = 'good';
  }
  return grade;
}

function playSequenceOnClone(board: Board19, seq: number[], maxSteps = 6): Board19 {
  const b = board.clone();
  for (const m of seq.slice(0, maxSteps)) {
    if (m !== PASS && !b.isLegal(m)) break;
    b.play(m);
  }
  return b;
}

export interface ImmediateTacticResult19 {
  /** 正面/中性战术动作（提子、提劫、救子、打吃/双打吃、征子、有效联络、停一手） */
  positiveTags: string[];
  positiveNotes: string[];
  /** 棋形或致命缺陷（空三角、重复实粘、仅剩 2 气、过早一线、自撞一气、强逃被征、填自眼） */
  flawTags: string[];
  flawNotes: string[];
  /** 致命安全标签（self_atari / ladder_escape_fails / fills_own_eye），供试改判定做安全拦截 */
  fatalTags: string[];
  /** 正面 + 缺陷完整标签合集 */
  tags: string[];
  /** 正面 + 缺陷完整说明合集 */
  notes: string[];
  rescuedStones: number[];
  capturedCount: number;
  cutTargets: number[];
}

export function describeImmediateTacticZh(
  before: Board19,
  after: Board19,
  move: number,
  perspective: 'self' | 'opponent' = 'self',
): ImmediateTacticResult19 {
  const t = i18n.getFixedT(getActiveLocale());
  const isOpp = perspective === 'opponent';
  const positiveTags: string[] = [];
  const positiveNotes: string[] = [];
  const flawTags: string[] = [];
  const flawNotes: string[] = [];
  const fatalTags: string[] = [];

  const pushPositive = (factTags: readonly string[], note: string) => {
    positiveTags.push(...factTags);
    positiveNotes.push(note);
  };
  const pushFlaw = (factTags: readonly string[], note: string, isFatal = false) => {
    flawTags.push(...factTags);
    flawNotes.push(note);
    if (isFatal) fatalTags.push(...factTags);
  };

  if (move === PASS) {
    pushPositive(['pass'], t('explain.tactics.pass'));
    return {
      positiveTags,
      positiveNotes,
      flawTags,
      flawNotes,
      fatalTags,
      tags: [...positiveTags],
      notes: [...positiveNotes],
      rescuedStones: [],
      capturedCount: 0,
      cutTargets: [],
    };
  }

  const c = before.toPlay;
  const o = oppColor(c);
  const x = ptX(move);
  const y = ptY(move);
  const lineHeight = Math.min(x, y, N - 1 - x, N - 1 - y) + 1; // 1 = 一线, 3 = 三线, 4 = 四线

  const captured = POINTS.filter((p) => before.color[p] === o && after.color[p] === EMPTY);
  if (captured.length > 0) {
    if (captured.length === 1 && after.ko !== 0) {
      pushPositive(
        ['ko'],
        t(isOpp ? 'explain.tactics.koOpp' : 'explain.tactics.ko', {
          coord: ptToCoord(move),
          captured: ptToCoord(captured[0]!),
        }),
      );
    } else {
      pushPositive(
        ['capture'],
        t(isOpp ? 'explain.tactics.captureOpp' : 'explain.tactics.capture', {
          count: captured.length,
          coord: ptToCoord(captured[0]!),
        }),
      );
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
      pushFlaw(
        ['ladder_escape_fails'],
        t(isOpp ? 'explain.tactics.ladderEscapeFailsOpp' : 'explain.tactics.ladderEscapeFails', {
          coord: ptToCoord(lad[0]!),
        }),
        true,
      );
    } else if (libsNow >= 2) {
      pushPositive(
        ['rescue'],
        t(isOpp ? 'explain.tactics.rescueOpp' : 'explain.tactics.rescue', {
          count: rescuedStones.length,
          libs: libsNow,
        }),
      );
    } else {
      pushFlaw(['self_atari'], t('explain.tactics.stillInAtari'), true);
    }
  }

  // 检查打吃敌方棋串
  const seenEnemy = new Set<number>();
  const atariEnemyPoints: number[] = [];
  for (const d of D4) {
    const q = move + d;
    if (after.color[q] !== o) continue;
    const hq = after.head[q]!;
    if (seenEnemy.has(hq)) continue;
    seenEnemy.add(hq);
    if (after.inAtari(hq) && !before.inAtari(before.head[q]!)) {
      atariEnemyPoints.push(q);
    }
  }

  if (atariEnemyPoints.length >= 2) {
    pushPositive(
      ['double_atari'],
      t(isOpp ? 'explain.tactics.doubleAtariOpp' : 'explain.tactics.doubleAtari'),
    );
  } else if (atariEnemyPoints.length === 1) {
    const targetPt = atariEnemyPoints[0]!;
    const targetStones = after.chainStones(targetPt);
    const ladSeq = ladderCapture19(after, targetPt);
    if (ladSeq && ladSeq.length >= 5) {
      pushPositive(
        ['atari', 'ladder_works'],
        t(isOpp ? 'explain.tactics.atariLadderOpp' : 'explain.tactics.atariLadder', {
          coord: ptToCoord(targetPt),
          count: targetStones.length,
        }),
      );
    } else if (ladSeq) {
      pushPositive(
        ['atari'],
        t(isOpp ? 'explain.tactics.atariCaptureOpp' : 'explain.tactics.atariCapture', {
          coord: ptToCoord(targetPt),
          count: targetStones.length,
        }),
      );
    } else {
      pushPositive(
        ['atari'],
        t(isOpp ? 'explain.tactics.atariOpp' : 'explain.tactics.atari', {
          coord: ptToCoord(targetPt),
          count: targetStones.length,
        }),
      );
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
    pushFlaw(
      ['redundant_connect'],
      t(
        alreadyLinked === 'bamboo'
          ? 'explain.tactics.redundantConnectBamboo'
          : 'explain.tactics.redundantConnectTiger',
      ),
    );
  } else if (friendHeads.size >= 2) {
    pushPositive(
      ['connect'],
      t(isOpp ? 'explain.tactics.connectOpp' : 'explain.tactics.connect', {
        count: friendHeads.size,
      }),
    );
  }

  const cutTargets =
    enemyMap.size >= 2 &&
    captured.length === 0 &&
    libsNow >= 2 &&
    !(enemyMap.size === 2 && linkThrough19(before, move, o))
      ? [...enemyMap.values()]
      : [];

  if (libsNow === 1 && captured.length === 0 && rescuedStones.length === 0) {
    pushFlaw(['self_atari'], t('explain.tactics.selfAtari', { count: groupSizeNow }), true);
  } else if (libsNow === 2 && groupSizeNow >= 3 && rescuedStones.length === 0) {
    pushFlaw(['low_liberties'], t('explain.tactics.lowLiberties', { count: groupSizeNow }));
  }

  if (before.isEyeish(move, c)) {
    pushFlaw(['fills_own_eye'], t('explain.tactics.fillsOwnEye'), true);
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
    pushFlaw(['empty_triangle'], t('explain.tactics.emptyTriangle'));
  }

  if (
    lineHeight === 1 &&
    before.moveCount < 50 &&
    captured.length === 0 &&
    rescuedStones.length === 0 &&
    atariEnemyPoints.length === 0
  ) {
    pushFlaw(['early_first_line'], t('explain.tactics.earlyFirstLine'));
  }

  return {
    positiveTags,
    positiveNotes,
    flawTags,
    flawNotes,
    fatalTags,
    tags: [...positiveTags, ...flawTags],
    notes: [...positiveNotes, ...flawNotes],
    rescuedStones,
    capturedCount: captured.length,
    cutTargets,
  };
}

interface LedgerCandidateInternal extends OwnershipLedgerItem {
  repPt: number;
}

/**
 * 双分支反事实归属权账本（中国规则数子）：
 * ΔLead(mover) = Σ_p (own_best(p) - own_played(p)) * sign(mover)
 *
 * 按「既有棋串死活翻转 -> 剩余高变化空地片区 (|Δ|>=0.30, 4-邻接 BFS)」两级无重叠聚合，
 * 并校验 ΣΔown 与引擎 ptLoss 偏差（>40% 标为 low 置信度），结合对手反击区域自然识别落后手。
 */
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
  const { beforeBoard, playedMove, moverNum, ptLoss, playedAfter, bestAfter, topReplyMove } = args;
  const s = signOf(moverNum);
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
    const ownerSign = signOf(col);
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

    if (Math.abs(ptsSum) >= 1.8 && Math.abs(aliveBestPct - alivePlayedPct) >= 25) {
      for (const sp of stones) {
        claimed[toFlatIndex(sp)] = 1;
      }
      const pts = +ptsSum.toFixed(1);
      const t = i18n.getFixedT(getActiveLocale());
      const region = regionOf19(repPt);
      const regionZh = t(`regions.${region}`);
      const repCoord = ptToCoord(repPt);
      const isOwnGroup = col === moverNum;

      let kind: OwnershipLedgerItemKind;
      let summaryZh: string;

      if (isOwnGroup) {
        if (pts > 0 && aliveBestPct >= 55 && alivePlayedPct <= 45) {
          kind = 'own_group_died';
          summaryZh = t('explain.impact.ownGroupDropSevere', {
            region: regionZh,
            coord: repCoord,
            count: stones.length,
            bestPct: aliveBestPct,
            playedPct: alivePlayedPct,
            pts,
          });
        } else if (pts > 0) {
          kind = 'own_group_weakened';
          summaryZh = t('explain.impact.ownGroupDrop', {
            region: regionZh,
            coord: repCoord,
            count: stones.length,
            bestPct: aliveBestPct,
            playedPct: alivePlayedPct,
            pts,
          });
        } else {
          kind = 'own_group_saved';
          summaryZh = t('explain.impact.ownGroupGain', {
            region: regionZh,
            coord: repCoord,
            count: stones.length,
            bestPct: aliveBestPct,
            playedPct: alivePlayedPct,
            pts: Math.abs(pts),
          });
        }
      } else {
        if (pts > 0 && aliveBestPct <= 45 && alivePlayedPct >= 55) {
          kind = 'enemy_group_lived';
          summaryZh = t('explain.impact.enemyGroupRiseAlive', {
            region: regionZh,
            coord: repCoord,
            count: stones.length,
            bestPct: aliveBestPct,
            playedPct: alivePlayedPct,
            pts,
          });
        } else if (pts > 0) {
          kind = 'enemy_group_strengthened';
          summaryZh = t('explain.impact.enemyGroupRise', {
            region: regionZh,
            coord: repCoord,
            count: stones.length,
            bestPct: aliveBestPct,
            playedPct: alivePlayedPct,
            pts,
          });
        } else {
          kind = 'enemy_group_captured';
          summaryZh = t('explain.impact.enemyGroupGain', {
            region: regionZh,
            coord: repCoord,
            count: stones.length,
            pts: Math.abs(pts),
          });
        }
      }

      candidates.push({
        kind,
        region,
        regionZh,
        repCoord,
        repPt,
        stoneCount: stones.length,
        pts,
        aliveBestPct,
        alivePlayedPct,
        summaryZh,
      });
    }
  }

  // 第二级：对剩余未归属的空点（color === EMPTY）且 |Δ| >= 0.30 的同号点按 4-邻接 BFS 聚合成地域片区
  // 必须先校验 beforeBoard.color === EMPTY，防止踏入一维加边棋盘的 EDGE 哨兵并经 toFlatIndex 跨行折返，同时避免未进第一级的棋子混报为空地
  const bfsVisited = new Uint8Array(AREA);
  const TERRITORY_THRESHOLD = 0.3;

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

    if (Math.abs(ptsSum) >= 1.8) {
      for (const pp of patchPts) {
        claimed[toFlatIndex(pp)] = 1;
      }
      const pts = +ptsSum.toFixed(1);
      const t = i18n.getFixedT(getActiveLocale());
      const region = regionOf19(repPt);
      const regionZh = t(`regions.${region}`);
      const repCoord = ptToCoord(repPt);
      const kind: OwnershipLedgerItemKind = pts > 0 ? 'territory_lost' : 'territory_gained';
      const summaryZh =
        pts > 0
          ? t('explain.impact.territoryLoss', { region: regionZh, coord: repCoord, pts })
          : t('explain.impact.territoryGain', {
              region: regionZh,
              coord: repCoord,
              pts: Math.abs(pts),
            });
      candidates.push({
        kind,
        region,
        regionZh,
        repCoord,
        repPt,
        pts,
        summaryZh,
      });
    }
  }

  // 排序筛选：最多 3 条主要亏损项 + 最多 1 条显著局部补偿项（仅在有正亏损项时附带）
  const lossItems = candidates.filter((c) => c.pts > 0).sort((a, b) => b.pts - a.pts).slice(0, 3);
  const compItems =
    lossItems.length > 0
      ? candidates
          .filter((c) => c.pts <= -2.5)
          .sort((a, b) => a.pts - b.pts)
          .slice(0, 1)
      : [];
  const selectedInternal = [...lossItems, ...compItems];

  const selectedSum = selectedInternal.reduce((acc, it) => acc + it.pts, 0);
  const residualPts = +(totalDeltaPts - selectedSum).toFixed(1);

  // 对账置信度检查：ΣΔown 与 ptLoss 偏差超过 40% 则标为 low
  const mismatchRatio = ptLoss >= 2.0 ? Math.abs(totalDeltaPts - ptLoss) / ptLoss : 0;
  const confidence: 'high' | 'low' =
    ptLoss >= 2.0 && (totalDeltaPts <= 0 || mismatchRatio > 0.4) ? 'low' : 'high';

  // 自然识别落后手：主亏损区落在对手反击点一带，且远离己方实战落子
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
    const nearReply = primary.region === replyReg || manhattan(primary.repPt, topReplyMove) <= 5;
    const farFromPlayed = primary.region !== playedReg && manhattan(primary.repPt, playedMove) > 6;
    isGote = nearReply && farFromPlayed;
  }

  const items: OwnershipLedgerItem[] = selectedInternal.map(({ repPt: _ignored, ...rest }) => rest);

  return {
    totalDeltaPts,
    ptLoss,
    confidence,
    isGote,
    items,
    residualPts,
  };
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
  const { moveNum, beforeNodeId, beforeBoard, afterBoard, move, kyu, reads } = args;
  const moverNum = beforeBoard.toPlay;
  const mover: PlayerColor = moverNum === BLACK ? 'black' : 'white';
  const s = signOf(moverNum);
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
  const bestSideScore = bestEntry
    ? bestEntry.blackScoreLead * s
    : before.blackScoreLead * s;

  const afterSideWinrate = moverNum === BLACK ? after.blackWinrate : 1 - after.blackWinrate;
  const afterSideScore = after.blackScoreLead * s;

  const playedEntry = before.moves.find((m) => m.move === move);
  const isBest = bestMove === move || (playedEntry !== undefined && playedEntry === bestEntry);

  const wrLoss = isBest ? 0 : Math.max(0, bestSideWinrate - afterSideWinrate);
  const ptLoss = isBest ? 0 : Math.max(0, +(bestSideScore - afterSideScore).toFixed(1));
  const grade: MoveGrade = isBest ? 'best' : classifyMoveGrade(ptLoss, wrLoss, bestSideWinrate);

  const locale = getActiveLocale();
  const t = i18n.getFixedT(locale);
  const isSolidMove = grade === 'best' || grade === 'good';
  const immediate = describeImmediateTacticZh(beforeBoard, afterBoard, move);
  const tags = isSolidMove
    ? [...immediate.positiveTags, ...immediate.fatalTags]
    : [...immediate.tags];
  const notes = isSolidMove ? [...immediate.positiveNotes] : [...immediate.notes];
  let loseNoteText: string | undefined;
  let deadTargetNoteText: string | undefined;
  const selfAtariNoteText = immediate.flawNotes.find((_, idx) => immediate.flawTags[idx] === 'self_atari');
  const ladderNoteText = immediate.flawNotes.find((_, idx) => immediate.flawTags[idx] === 'ladder_escape_fails');
  const redundantConnectNoteText = immediate.flawNotes.find((_, idx) => immediate.flawTags[idx] === 'redundant_connect');
  const lowLibNoteText = immediate.flawNotes.find((_, idx) => immediate.flawTags[idx] === 'low_liberties');

  // 仅在稳健/最佳手时附加正向布局/棋形描述，避免失误手出现“小尖好形”矛盾
  if (isSolidMove && move !== PASS && beforeBoard.moveCount < 36 && tags.length === 0) {
    const x = ptX(move);
    const y = ptY(move);
    const lineHeight = Math.min(x, y, N - 1 - x, N - 1 - y) + 1;
    if (lineHeight === 3) notes.push(t('explain.notes.line3'));
    else if (lineHeight === 4) notes.push(t('explain.notes.line4'));
    else if (DIAG.some((d) => beforeBoard.color[move + d] === moverNum)) notes.push(t('explain.notes.kosumi'));
  } else if (!isSolidMove && notes.length === 0 && bestMove !== PASS) {
    notes.push(
      t('explain.notes.slowDirection', {
        region: t(`regions.${regionOf19(bestMove)}`),
        coord: ptToCoord(bestMove),
      }),
    );
  }

  // 1. 前瞻验证（是否真切断、救死棋、吃废子、送死己方活棋）
  if (move !== PASS) {
    const moveAlive = ownForColor(after, move, moverNum);
    if (immediate.cutTargets.length >= 2 && moveAlive > 0.25) {
      const topAfter = after.moves[0];
      const pvSeq = topAfter ? [topAfter.move, ...topAfter.pv] : [];
      const bOut = playSequenceOnClone(afterBoard, pvSeq, 6);
      const o = oppColor(moverNum);
      const stillApart =
        immediate.cutTargets.every((p) => bOut.color[p] === o) &&
        new Set(immediate.cutTargets.map((p) => bOut.head[p])).size === immediate.cutTargets.length;
      if (stillApart) {
        tags.push('cut');
        notes.push(t('explain.notes.cutSuccess'));
      }
    }

    // 仅在失误/缓手时标记孤子被吃，避免单次估值对稳健手推测性夸奖“弃子腾挪”
    if (moveAlive < -0.55 && !isSolidMove) {
      tags.push('stone_lost');
      notes.push(t('explain.notes.selfDead'));
    }

    if (immediate.rescuedStones.length > 0) {
      const avgOwn =
        immediate.rescuedStones.reduce((acc, p) => acc + ownForColor(after, p, moverNum), 0) /
        immediate.rescuedStones.length;
      if (avgOwn < -0.5 && (grade === 'mistake' || grade === 'blunder')) {
        tags.push('hopeless_rescue');
        notes.push(t('explain.notes.hopelessRescue'));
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
            (acc, p) => acc + Math.min(ownForColor(before, p, moverNum), ownForColor(baseline, p, moverNum)),
            0,
          ) / chain.length;
        if (avgDead > 0.65) {
          tags.push('dead_target');
          deadTargetNoteText = t('explain.notes.deadTarget', { coord: ptToCoord(chain[0]!) });
          notes.push(deadTargetNoteText);
          break;
        }
      }
    }

    const newlyLost = POINTS.filter(
      (p) =>
        beforeBoard.color[p] === moverNum &&
        afterBoard.color[p] === moverNum &&
        ownForColor(before, p, moverNum) > 0.35 &&
        ownForColor(after, p, moverNum) < -0.5,
    );
    if (newlyLost.length > 0 && (grade === 'mistake' || grade === 'blunder')) {
      tags.push('loses_stones');
      loseNoteText = t('explain.notes.losesStones', {
        coord: ptToCoord(newlyLost[0]!),
        count: newlyLost.length,
      });
      notes.push(loseNoteText);
    }
  }

  // 2. 先手威胁检测（threat 虚拟脱先读盘）
  let senteThreat: SenteThreatFact | undefined;
  if (threat && move !== PASS && threat.moves.length > 0) {
    const topThreatVisits = threat.moves[0]!.visits;
    const tb = afterBoard.clone();
    tb.play(PASS);

    for (const cand of threat.moves) {
      if (cand.move === PASS || manhattan(cand.move, move) > 5 || cand.visits < topThreatVisits * 0.1) continue;
      if (!tb.isLegal(cand.move)) continue;
      const tb2 = tb.clone();
      tb2.play(cand.move);
      const tInfo = describeImmediateTacticZh(tb, tb2, cand.move);
      if (
        tInfo.positiveTags.includes('capture') ||
        tInfo.positiveTags.includes('atari') ||
        tInfo.positiveTags.includes('double_atari') ||
        tInfo.cutTargets.length >= 2
      ) {
        const expectedReply = after.moves[0]?.move ?? PASS;
        const isForcing =
          expectedReply !== PASS &&
          (after.moves[0]?.visits ?? 0) >= Math.max(1, after.visits) * 0.38 &&
          (manhattan(expectedReply, move) <= 4 || manhattan(expectedReply, cand.move) <= 2);
        const actionZh =
          tInfo.positiveNotes[0] ??
          t(
            tInfo.cutTargets.length >= 2
              ? 'explain.notes.severeCut'
              : 'explain.notes.severeAttack',
            { coord: ptToCoord(cand.move) },
          );
        senteThreat = {
          threatCoord: ptToCoord(cand.move),
          actionZh,
          isForcing,
          ...(expectedReply !== PASS ? { expectedReplyCoord: ptToCoord(expectedReply) } : {}),
        };
        break;
      }
    }
  }

  // 3. 九大区域领地目的检测（baseline 虚拟脱先读盘）
  let areaPurpose: AreaPurposeFact | undefined;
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

    if (gain[topR]! >= 1.8) {
      const cnt = Math.max(1, regionCounts[topR]!);
      const avgPre = ownedBefore[topR]! / cnt;
      const avgPost = ownedAfter[topR]! / cnt;
      const kind: AreaPurposeFact['kind'] =
        avgPre > 0.25 ? 'protects' : avgPre < -0.25 ? 'reduces' : avgPost > 0.4 ? 'claims' : 'builds';
      const kindZhMap: Record<AreaPurposeFact['kind'], string> = {
        claims: t('explain.areaKinds.claims'),
        protects: t('explain.areaKinds.protects'),
        reduces: t('explain.areaKinds.reduces'),
        builds: t('explain.areaKinds.builds'),
      };
      const oppWanted = baseline.moves.find((m) => m.move !== PASS);
      const isMutualKeyPoint = oppWanted !== undefined && manhattan(oppWanted.move, move) <= 1;
      const reg = REGIONS_ORDER[topR]!;
      areaPurpose = {
        region: reg,
        regionZh: t(`regions.${reg}`),
        kind,
        kindZh: kindZhMap[kind],
        gainPts: +gain[topR]!.toFixed(1),
        isMutualKeyPoint,
      };
    }
  }

  // 4. 失误后的对手反击惩罚（refutation）与双分支归属权账本（ownershipLedger）
  const phase: MoveFactSheet['phase'] =
    moveNum <= 50 ? 'opening' : moveNum <= 160 ? 'middlegame' : 'endgame';

  const isBadMove = grade === 'inaccuracy' || grade === 'mistake' || grade === 'blunder';
  const topReply = after.moves[0];

  const ownershipLedger: OwnershipLedgerFact | undefined =
    !isBest && reads.bestAfter && bestMove !== PASS && bestMove !== move
      ? buildOwnershipLedger19({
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

  let refutation: RefutationFact | undefined;
  if (isBadMove && topReply && topReply.move !== PASS && afterBoard.isLegal(topReply.move)) {
    const rb = afterBoard.clone();
    rb.play(topReply.move);
    const replyTactic = describeImmediateTacticZh(afterBoard, rb, topReply.move, 'opponent');
    const replyCoord = ptToCoord(topReply.move);
    const replyPositiveRaw =
      replyTactic.positiveNotes[0] ??
      (replyTactic.cutTargets.length >= 2
        ? t('explain.refutation.replyCut', { coord: replyCoord })
        : undefined);
    const consequenceZh =
      replyPositiveRaw ??
      (ownershipLedger?.confidence === 'high' && ownershipLedger.isGote && primaryLoss
        ? t('explain.refutation.goteTake', {
            region: primaryLoss.regionZh,
            coord: replyCoord,
            pts: primaryLoss.pts,
          })
        : regionOf19(bestMove !== PASS ? bestMove : topReply.move) !==
            (move !== PASS ? regionOf19(move) : 'center')
          ? t('explain.refutation.tenukiTake', {
              region: t(`regions.${regionOf19(topReply.move)}`),
              coord: replyCoord,
            })
          : t('explain.refutation.counterTake', { coord: replyCoord }));
    refutation = {
      replyCoord,
      consequenceZh,
      pv: [topReply.move, ...topReply.pv.slice(0, 4)].map(ptToCoord),
    };
  }

  // 5. 提炼失误真实病因（高置信账本第一优先定性；低置信只讲大方向；战术标签作补充）
  let rootCauseZh: string | undefined;
  if (isBadMove) {
    const playedCoord = ptToCoord(move);
    const bestCoordStr = ptToCoord(bestMove);
    const playedReg = move !== PASS ? regionOf19(move) : 'center';
    const bestReg = bestMove !== PASS ? regionOf19(bestMove) : 'center';
    const playedRegLabel = t(`regions.${playedReg}`);
    const bestRegLabel = t(`regions.${bestReg}`);
    const hasSuperficialAction =
      tags.includes('atari') || tags.includes('capture') || tags.includes('connect');
    const loseNote = loseNoteText;
    const deadTargetNote = deadTargetNoteText;
    const fnSep = locale === 'en' || locale === 'ko' ? '; ' : '；';

    const deterministicFootnotes: string[] = [];
    if (tags.includes('self_atari')) deterministicFootnotes.push(t('explain.rootCause.fnSelfAtari'));
    else if (tags.includes('ladder_escape_fails')) deterministicFootnotes.push(t('explain.rootCause.fnLadder'));
    else if (tags.includes('fills_own_eye')) deterministicFootnotes.push(t('explain.rootCause.fnFillsEye'));
    else if (tags.includes('dead_target')) deterministicFootnotes.push(t('explain.rootCause.fnDeadTarget'));
    else if (tags.includes('redundant_connect')) deterministicFootnotes.push(t('explain.rootCause.fnRedundantConnect'));

    if (ownershipLedger && ownershipLedger.confidence === 'low') {
      rootCauseZh =
        bestMove !== PASS
          ? t('explain.rootCause.scatteredWithBest', {
              playedRegion: playedRegLabel,
              playedCoord,
              ptLoss,
              bestRegion: bestRegLabel,
              bestCoord: bestCoordStr,
            })
          : t('explain.rootCause.scattered', { ptLoss });
    } else if (ownershipLedger && ownershipLedger.confidence === 'high') {
      if (primaryLoss) {
        const compSuffix = localComp
          ? t('explain.rootCause.compSuffix', {
              region: localComp.regionZh,
              pts: Math.abs(localComp.pts),
            })
          : '';
        const footnoteSuffix =
          deterministicFootnotes.length > 0 ? `${fnSep}${deterministicFootnotes[0]}` : '';

        if (ownershipLedger.isGote && refutation) {
          rootCauseZh = t('explain.rootCause.goteLoss', {
            playedRegion: playedRegLabel,
            playedCoord,
            lossRegion: primaryLoss.regionZh,
            replyCoord: refutation.replyCoord,
            summary: primaryLoss.summaryZh,
            comp: compSuffix,
            footnotes: footnoteSuffix,
          });
        } else if (
          hasSuperficialAction &&
          (primaryLoss.kind === 'own_group_died' || primaryLoss.kind === 'own_group_weakened')
        ) {
          const actionHint = tags.includes('atari')
            ? t('explain.rootCause.actionAtari', { coord: playedCoord })
            : tags.includes('capture')
              ? t('explain.rootCause.actionCapture', { coord: playedCoord })
              : t('explain.rootCause.actionConnect', { coord: playedCoord });
          rootCauseZh = t('explain.rootCause.superficialLoss', {
            action: actionHint,
            summary: primaryLoss.summaryZh,
            comp: compSuffix,
            footnotes: footnoteSuffix,
          });
        } else {
          rootCauseZh = `${primaryLoss.summaryZh}${compSuffix}${footnoteSuffix}`;
        }
      } else {
        rootCauseZh =
          bestMove !== PASS
            ? t('explain.rootCause.dispersedWithBest', {
                ptLoss,
                bestRegion: bestRegLabel,
                bestCoord: bestCoordStr,
              })
            : t('explain.rootCause.dispersedNoBest', { ptLoss });
      }
    } else {
      if (tags.includes('loses_stones') && loseNote) {
        const actionHint = tags.includes('atari')
          ? t('explain.rootCause.actionAtari', { coord: playedCoord })
          : tags.includes('capture')
            ? t('explain.rootCause.actionCapture', { coord: playedCoord })
            : tags.includes('connect')
              ? t('explain.rootCause.actionConnect', { coord: playedCoord })
              : t('explain.rootCause.actionPlay', { coord: playedCoord });
        rootCauseZh = hasSuperficialAction
          ? t('explain.rootCause.missedDefenseWithAction', { action: actionHint, loseNote })
          : t('explain.rootCause.missedDefenseNoAction', { loseNote });
      } else if (tags.includes('self_atari')) {
        rootCauseZh =
          selfAtariNoteText ?? t('explain.rootCause.selfAtariFallback', { coord: playedCoord });
      } else if (tags.includes('ladder_escape_fails')) {
        rootCauseZh =
          ladderNoteText ?? t('explain.rootCause.ladderFallback', { coord: playedCoord });
      } else if (tags.includes('hopeless_rescue')) {
        rootCauseZh = t('explain.rootCause.hopelessRescue');
      } else if (tags.includes('fills_own_eye')) {
        rootCauseZh = t('explain.rootCause.fillsEye', { coord: playedCoord });
      } else if (tags.includes('dead_target') && deadTargetNote) {
        rootCauseZh =
          bestMove !== PASS
            ? t('explain.rootCause.deadTargetWithBest', {
                note: deadTargetNote,
                region: bestRegLabel,
                coord: bestCoordStr,
              })
            : deadTargetNote;
      } else if (tags.includes('redundant_connect')) {
        rootCauseZh =
          redundantConnectNoteText ??
          t('explain.rootCause.redundantConnectFallback', { coord: playedCoord });
      } else if (tags.includes('empty_triangle')) {
        rootCauseZh = t('explain.rootCause.emptyTriangle', { coord: playedCoord });
      } else if (tags.includes('early_first_line')) {
        rootCauseZh = t('explain.rootCause.earlyFirstLine', { coord: playedCoord });
      } else if (tags.includes('low_liberties') && ptLoss >= 3.5) {
        rootCauseZh =
          lowLibNoteText ?? t('explain.rootCause.lowLibertiesFallback', { coord: playedCoord });
      } else if (bestMove !== PASS && bestReg !== playedReg) {
        rootCauseZh = t('explain.rootCause.slowWithBest', {
          region: bestRegLabel,
          coord: bestCoordStr,
        });
      } else if (bestMove !== PASS) {
        rootCauseZh = t('explain.rootCause.slowLocal', {
          playedRegion: playedRegLabel,
          playedCoord,
          bestCoord: bestCoordStr,
        });
      } else {
        rootCauseZh = t('explain.rootCause.slowGeneric');
      }
    }
  }

  // 6. 正解棋理意图分析
  const bestMoveNotesZh: string[] = [];
  if (!isBest && bestMove !== PASS && beforeBoard.isLegal(bestMove)) {
    const bestCoordStr = ptToCoord(bestMove);
    const bestReg = regionOf19(bestMove);
    const playedReg = move !== PASS ? regionOf19(move) : 'center';

    const bestAfterBoard = beforeBoard.clone();
    bestAfterBoard.play(bestMove);
    const bestTactic = describeImmediateTacticZh(beforeBoard, bestAfterBoard, bestMove);

    if (primaryLoss) {
      if (primaryLoss.kind === 'own_group_died' || primaryLoss.kind === 'own_group_weakened') {
        bestMoveNotesZh.push(
          t('explain.bestMove.saveGroup', {
            region: primaryLoss.regionZh,
            coord: primaryLoss.repCoord,
            count: primaryLoss.stoneCount,
            playedPct: primaryLoss.alivePlayedPct,
            bestPct: primaryLoss.aliveBestPct,
            pts: primaryLoss.pts,
          }),
        );
      } else if (
        primaryLoss.kind === 'enemy_group_lived' ||
        primaryLoss.kind === 'enemy_group_strengthened'
      ) {
        bestMoveNotesZh.push(
          t('explain.bestMove.pressEnemy', {
            region: primaryLoss.regionZh,
            coord: primaryLoss.repCoord,
            count: primaryLoss.stoneCount,
            playedPct: primaryLoss.alivePlayedPct,
            bestPct: primaryLoss.aliveBestPct,
            pts: primaryLoss.pts,
          }),
        );
      } else if (primaryLoss.kind === 'territory_lost') {
        bestMoveNotesZh.push(
          t(
            ownershipLedger?.isGote
              ? 'explain.bestMove.senteTerritory'
              : 'explain.bestMove.guardTerritory',
            {
              region: primaryLoss.regionZh,
              coord: primaryLoss.repCoord,
              pts: primaryLoss.pts,
            },
          ),
        );
      }
    }

    if (
      bestMoveNotesZh.length < 2 &&
      topReply &&
      topReply.move !== PASS &&
      bestMove === topReply.move
    ) {
      bestMoveNotesZh.push(t('explain.bestMove.vitalPoint', { coord: bestCoordStr }));
    }

    if (bestMoveNotesZh.length < 2) {
      if (bestTactic.positiveTags.includes('double_atari')) {
        bestMoveNotesZh.push(t('explain.bestMove.doubleAtari'));
      } else if (bestTactic.positiveTags.includes('rescue')) {
        bestMoveNotesZh.push(t('explain.bestMove.rescue'));
      } else if (bestTactic.cutTargets.length >= 2) {
        bestMoveNotesZh.push(t('explain.bestMove.cut'));
      } else if (bestTactic.positiveTags.includes('atari')) {
        bestMoveNotesZh.push(t('explain.bestMove.atari'));
      } else if (bestTactic.positiveTags.includes('connect')) {
        bestMoveNotesZh.push(t('explain.bestMove.connect'));
      } else if (!ownershipLedger && tags.includes('loses_stones') && bestMoveNotesZh.length === 0) {
        bestMoveNotesZh.push(t('explain.bestMove.protectWeak'));
      } else if (
        bestReg !== playedReg &&
        bestMoveNotesZh.length === 0 &&
        (!ownershipLedger || ownershipLedger.confidence === 'high')
      ) {
        bestMoveNotesZh.push(
          t('explain.bestMove.tenuki', {
            region: t(`regions.${bestReg}`),
            coord: bestCoordStr,
          }),
        );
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
    gradeLabelZh: GRADE_ZH[grade],
    ptLoss,
    wrLossPct: Math.round(wrLoss * 100),
    blackWinrateAfter: +(after.blackWinrate * 100).toFixed(1),
    blackScoreLeadAfter: +after.blackScoreLead.toFixed(1),
    playedPv: topReply ? [topReply.move, ...topReply.pv.slice(0, 4)].map(ptToCoord) : [],
    bestPv: bestEntry ? [bestEntry.move, ...bestEntry.pv.slice(0, 4)].map(ptToCoord) : [],
    tacticalTags: [...new Set(tags)],
    tacticalNotesZh: notes,
    ...(rootCauseZh ? { rootCauseZh } : {}),
    ...(bestMoveNotesZh.length > 0 ? { bestMoveNotesZh: bestMoveNotesZh.slice(0, 2) } : {}),
    ...(ownershipLedger ? { ownershipLedger } : {}),
    ...(senteThreat ? { senteThreat } : {}),
    ...(areaPurpose ? { areaPurpose } : {}),
    ...(refutation ? { refutation } : {}),
  };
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

function classifyCruxSeverity(ptLoss: number, wrLoss: number): 'inaccuracy' | 'mistake' | 'blunder' | null {
  if (ptLoss >= 9.0 || wrLoss >= 0.25) return 'blunder';
  if (ptLoss >= 4.0 || wrLoss >= 0.12) return 'mistake';
  if (ptLoss >= 1.8 || wrLoss >= 0.04) return 'inaccuracy';
  return null;
}

function formatLeadZh(blackLead: number): string {
  const t = i18n.getFixedT(getActiveLocale());
  const abs = Math.abs(blackLead).toFixed(1);
  if (Math.abs(blackLead) < 1.5) return t('explain.overview.even');
  return blackLead > 0
    ? t('explain.overview.blackLead', { abs })
    : t('explain.overview.whiteLead', { abs });
}

/** 基于全谱胜率曲线、粗扫失误与精算关键手，生成结构化三阶段全局复盘概览 */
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
  const locale = getActiveLocale();
  const t = i18n.getFixedT(locale);
  const {
    curve,
    cruxCandidates,
    keyMoments,
    totalMoves,
    komi,
    blackName = t('common.black'),
    whiteName = t('common.white'),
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
    const sev = classifyCruxSeverity(c.estimatedPtLoss, c.wrLoss);
    if (!sev) continue;
    const bucket = c.mover === BLACK ? blackMistakeStats : whiteMistakeStats;
    if (!bucket) continue;
    if (sev === 'blunder') bucket.blunders++;
    else if (sev === 'mistake') bucket.mistakes++;
    else bucket.inaccuracies++;
  }

  const allStageDefs: ReadonlyArray<{
    key: GameStageSummary['key'];
    labelZh: GameStageSummary['labelZh'];
    startMove: number;
    endMove: number;
  }> = [
    { key: 'opening', labelZh: t('explain.overview.phaseOpening'), startMove: 1, endMove: Math.min(50, totalMoves) },
    { key: 'middlegame', labelZh: t('explain.overview.phaseMiddlegame'), startMove: 51, endMove: Math.min(160, totalMoves) },
    { key: 'endgame', labelZh: t('explain.overview.phaseEndgame'), startMove: 161, endMove: totalMoves },
  ];
  const stageDefs = allStageDefs.filter((d) => d.startMove <= totalMoves);

  const stages: GameStageSummary[] = stageDefs.map((def) => {
    const startPt = findCurvePoint(Math.max(0, def.startMove - 1));
    const endPt = findCurvePoint(def.endMove);
    const stageCrux = cruxCandidates.filter(
      (c) => c.moveNum >= def.startMove && c.moveNum <= def.endMove,
    );
    const blackMistakes = stageCrux.filter(
      (c) => c.mover === BLACK && classifyCruxSeverity(c.estimatedPtLoss, c.wrLoss) !== null,
    ).length;
    const whiteMistakes = stageCrux.filter(
      (c) => c.mover === WHITE && classifyCruxSeverity(c.estimatedPtLoss, c.wrLoss) !== null,
    ).length;

    let peak: ReviewCruxInput | undefined;
    for (const c of stageCrux) {
      if (
        !peak ||
        c.estimatedPtLoss + c.wrLoss * 20 > peak.estimatedPtLoss + peak.wrLoss * 20
      ) {
        peak = c;
      }
    }

    const startWr = +startPt.blackWinratePct.toFixed(1);
    const endWr = +endPt.blackWinratePct.toFixed(1);
    const startLead = +startPt.blackScoreLead.toFixed(1);
    const endLead = +endPt.blackScoreLead.toFixed(1);
    const swing = +(endWr - startWr).toFixed(1);

    const leadText = formatLeadZh(endLead);
    let narrativeZh = t('explain.overview.narrativeDefault', { wr: endWr, lead: leadText });
    if (Math.abs(swing) >= 18) {
      narrativeZh = t(
        swing > 0 ? 'explain.overview.narrativeSwingBlack' : 'explain.overview.narrativeSwingWhite',
        { wr: endWr, lead: leadText },
      );
    } else if (def.key === 'opening') {
      narrativeZh = t('explain.overview.narrativeOpening', { wr: endWr, lead: leadText });
    } else if (def.key === 'endgame') {
      narrativeZh = t('explain.overview.narrativeEndgame', { wr: endWr, lead: leadText });
    } else {
      narrativeZh = t('explain.overview.narrativeMiddlegame', { wr: endWr, lead: leadText });
    }
    if (peak && peak.estimatedPtLoss >= 4.0) {
      const peakSide = peak.mover === BLACK ? t('common.blackStone') : t('common.whiteStone');
      narrativeZh += t('explain.overview.peakSuffix', {
        moveNum: peak.moveNum,
        side: peakSide,
        loss: peak.estimatedPtLoss.toFixed(1),
      });
    }

    return {
      key: def.key,
      labelZh: def.labelZh,
      rangeLabelZh: t('explain.overview.rangeLabel', { start: def.startMove, end: def.endMove }),
      startMove: def.startMove,
      endMove: def.endMove,
      startBlackWinratePct: startWr,
      endBlackWinratePct: endWr,
      startBlackScoreLead: startLead,
      endBlackScoreLead: endLead,
      ...(scannedBlack ? { blackMistakes } : {}),
      ...(scannedWhite ? { whiteMistakes } : {}),
      ...(peak ? { peakSwingMove: peak.moveNum, peakSwingPtLoss: +peak.estimatedPtLoss.toFixed(1) } : {}),
      narrativeZh,
    };
  });

  const endCurve = findCurvePoint(totalMoves);
  const turning = keyMoments.find((m) => m.isTurningPoint) ?? keyMoments[0];
  let headlineZh = t('explain.overview.headline', {
    total: totalMoves,
    lead: formatLeadZh(endCurve.blackScoreLead),
    wr: endCurve.blackWinratePct.toFixed(1),
  });
  if (turning) {
    const turnSide = turning.factSheet.mover === 'black' ? blackName : whiteName;
    headlineZh += t('explain.overview.headlineTurning', {
      moveNum: turning.moveNum,
      side: turnSide,
      loss: turning.ptLoss.toFixed(1),
    });
  }
  if (resultText) {
    headlineZh += t('explain.overview.headlineResult', { result: resultText });
  }
  headlineZh += locale === 'en' || locale === 'ko' ? '.' : '。';

  // 统计核心棋理短板标签
  const tagCounts = new Map<string, number>();
  for (const km of keyMoments) {
    for (const tag of km.factSheet.tacticalTags) {
      tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
    }
  }
  const hasTag = (tg: string) => (tagCounts.get(tg) ?? 0) > 0;
  const totalBlunders = (blackMistakeStats?.blunders ?? 0) + (whiteMistakeStats?.blunders ?? 0);
  const totalMistakes = (blackMistakeStats?.mistakes ?? 0) + (whiteMistakeStats?.mistakes ?? 0);
  const habits: string[] = [];
  if (hasTag('loses_stones')) {
    habits.push(t('explain.overview.habitLosesStones'));
  }
  if (hasTag('empty_triangle') || hasTag('redundant_connect')) {
    habits.push(t('explain.overview.habitShape'));
  }
  if (hasTag('early_first_line') || hasTag('dead_target')) {
    habits.push(t('explain.overview.habitDeadWaste'));
  }
  if (hasTag('self_atari') || hasTag('ladder_escape_fails') || hasTag('hopeless_rescue')) {
    habits.push(t('explain.overview.habitLadder'));
  }
  if (habits.length === 0) {
    if (totalBlunders >= 8 || totalMistakes >= 16) {
      habits.push(t('explain.overview.habitVolatile'));
    } else if (turning && turning.ptLoss >= 8) {
      habits.push(t('explain.overview.habitClose'));
    } else {
      habits.push(t('explain.overview.habitSteady'));
    }
  }

  return {
    blackName,
    whiteName,
    komi,
    totalMoves,
    ...(resultText ? { resultText } : {}),
    reviewTarget,
    headlineZh,
    stages,
    ...(blackMistakeStats ? { blackMistakeStats } : {}),
    ...(whiteMistakeStats ? { whiteMistakeStats } : {}),
    habitSummaryZh: habits.slice(0, 2).join('；'),
  };
}

/** 赛后挑出最适合当前段位复盘的最多 3 个关键失误（含全场最大胜负转折点） */
const FINDABLE_PRIOR_BY_TIER: Record<'beginner' | 'improving' | 'strong', number> = {
  beginner: 0.1,
  improving: 0.05,
  strong: 0.02,
};

export function selectKeyMoments19(
  candidates: Array<{ nodeId: string; bestMovePrior: number; factSheet: MoveFactSheet }>,
  kyu: number,
  opts: { max?: number; minMoveGap?: number; ptCap?: number } = {},
): KeyMomentItem[] {
  const max = opts.max ?? 3;
  const gap = opts.minMoveGap ?? 8;
  const cap = opts.ptCap ?? 18;
  const tier = kyuToCoachTier(kyu);
  const threshold = FINDABLE_PRIOR_BY_TIER[tier];

  const scored: Array<{ nodeId: string; factSheet: MoveFactSheet; score: number }> = [];
  for (const item of candidates) {
    const { factSheet } = item;
    if (factSheet.grade === 'best' || factSheet.grade === 'good' || factSheet.ptLoss < 2.0) continue;
    const weight = Math.min(1, Math.max(0.15, item.bestMovePrior / threshold));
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
