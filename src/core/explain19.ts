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

export function getGradeLabel(grade: MoveGrade, locale?: AppLocale): string {
  return i18n.getFixedT(locale ?? getActiveLocale())(`grades.${grade}`);
}

export function getRegionLabel(region: BoardRegion19, locale?: AppLocale): string {
  return i18n.getFixedT(locale ?? getActiveLocale())(`regions.${region}`);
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
): ImmediateTacticResult19 {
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
    pushPositive(['pass'], '选择了停一手（虚着）');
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
      pushPositive(['ko'], `在 ${ptToCoord(move)} 提劫（吃掉 ${ptToCoord(captured[0]!)} 一子）`);
    } else {
      pushPositive(
        ['capture'],
        `提掉对方 ${captured.length} 颗棋子（位于 ${ptToCoord(captured[0]!)} 一带）`,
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
        `试图跑出被打吃的棋子，但只长出 2 口气且会被对方从 ${ptToCoord(lad[0]!)} 征死`,
        true,
      );
    } else if (libsNow >= 2) {
      pushPositive(
        ['rescue'],
        `救出被打吃的 ${rescuedStones.length} 颗己方棋子，长至 ${libsNow} 口气`,
      );
    } else {
      pushFlaw(
        ['self_atari'],
        `接上后整块棋仍然只有 1 口气（处于被打吃状态）`,
        true,
      );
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
    pushPositive(['double_atari'], `形成严厉的双打吃！同时叫吃对方两块棋`);
  } else if (atariEnemyPoints.length === 1) {
    const targetPt = atariEnemyPoints[0]!;
    const targetStones = after.chainStones(targetPt);
    const ladSeq = ladderCapture19(after, targetPt);
    if (ladSeq && ladSeq.length >= 5) {
      pushPositive(
        ['atari', 'ladder_works'],
        `打吃对方 ${ptToCoord(targetPt)} 的 ${targetStones.length} 子，且征子成立可直接征死`,
      );
    } else if (ladSeq) {
      pushPositive(['atari'], `打吃并可吃住对方 ${ptToCoord(targetPt)} 的 ${targetStones.length} 子`);
    } else {
      pushPositive(['atari'], `打吃对方 ${ptToCoord(targetPt)} 的 ${targetStones.length} 子（剩 1 口气）`);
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
      alreadyLinked === 'bamboo'
        ? '这两块己方棋子原本已是“双”的可靠连接，无需在此实粘补棋'
        : '这两块己方棋子原本已是虎口斜连，实粘容易形成凝重愚形',
    );
  } else if (friendHeads.size >= 2) {
    pushPositive(['connect'], `将 ${friendHeads.size} 块己方棋子牢固联络成一块`);
  }

  const cutTargets =
    enemyMap.size >= 2 &&
    captured.length === 0 &&
    libsNow >= 2 &&
    !(enemyMap.size === 2 && linkThrough19(before, move, o))
      ? [...enemyMap.values()]
      : [];

  if (libsNow === 1 && captured.length === 0 && rescuedStones.length === 0) {
    pushFlaw(
      ['self_atari'],
      `自撞一气（送吃 ${groupSizeNow} 子），对方下一手可直接提掉`,
      true,
    );
  } else if (libsNow === 2 && groupSizeNow >= 3 && rescuedStones.length === 0) {
    pushFlaw(
      ['low_liberties'],
      `落子后整块棋（${groupSizeNow} 子）仅剩 2 口气，棋形偏紧需注意对方打吃`,
    );
  }

  if (before.isEyeish(move, c)) {
    pushFlaw(['fills_own_eye'], '填掉了自己的眼位，对己方做活不利', true);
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
    pushFlaw(
      ['empty_triangle'],
      '走出了“空三角”愚形，三颗棋子挤在弯角里效率低且气紧',
    );
  }

  if (
    lineHeight === 1 &&
    before.moveCount < 50 &&
    captured.length === 0 &&
    rescuedStones.length === 0 &&
    atariEnemyPoints.length === 0
  ) {
    pushFlaw(['early_first_line'], '布局/中盘阶段过早走在一线（死亡线），围空效率极低');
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
      const region = regionOf19(repPt);
      const regionZh = REGION_ZH[region];
      const repCoord = ptToCoord(repPt);
      const isOwnGroup = col === moverNum;

      let kind: OwnershipLedgerItemKind;
      let summaryZh: string;

      if (isOwnGroup) {
        if (pts > 0 && aliveBestPct >= 55 && alivePlayedPct <= 45) {
          kind = 'own_group_died';
          summaryZh = `${regionZh} ${repCoord} 一带 ${stones.length} 颗己方棋子存活率从 ${aliveBestPct}% 骤降至 ${alivePlayedPct}%（由活变死，约亏 ${pts} 目）`;
        } else if (pts > 0) {
          kind = 'own_group_weakened';
          summaryZh = `${regionZh} ${repCoord} 一带 ${stones.length} 颗己方棋子存活率从 ${aliveBestPct}% 降至 ${alivePlayedPct}%（约亏 ${pts} 目）`;
        } else {
          kind = 'own_group_saved';
          summaryZh = `实战虽将${regionZh} ${repCoord} 一带 ${stones.length} 颗己方棋子存活率从 ${aliveBestPct}% 提至 ${alivePlayedPct}%（局部多得约 ${Math.abs(pts)} 目）`;
        }
      } else {
        if (pts > 0 && aliveBestPct <= 45 && alivePlayedPct >= 55) {
          kind = 'enemy_group_lived';
          summaryZh = `对方${regionZh} ${repCoord} 一带 ${stones.length} 子存活率从 ${aliveBestPct}% 升至 ${alivePlayedPct}%（敌块借机做活，约亏 ${pts} 目）`;
        } else if (pts > 0) {
          kind = 'enemy_group_strengthened';
          summaryZh = `对方${regionZh} ${repCoord} 一带 ${stones.length} 子存活率从 ${aliveBestPct}% 升至 ${alivePlayedPct}%（放任走畅，约亏 ${pts} 目）`;
        } else {
          kind = 'enemy_group_captured';
          summaryZh = `实战虽压制了对方${regionZh} ${repCoord} 一带 ${stones.length} 子（局部多得约 ${Math.abs(pts)} 目）`;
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
      const region = regionOf19(repPt);
      const regionZh = REGION_ZH[region];
      const repCoord = ptToCoord(repPt);
      const kind: OwnershipLedgerItemKind = pts > 0 ? 'territory_lost' : 'territory_gained';
      const summaryZh =
        pts > 0
          ? `${regionZh} ${repCoord} 一带地域/实地易手（约亏 ${pts} 目）`
          : `实战在${regionZh} ${repCoord} 一带局部多得约 ${Math.abs(pts)} 目`;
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

  const isSolidMove = grade === 'best' || grade === 'good';
  const immediate = describeImmediateTacticZh(beforeBoard, afterBoard, move);
  const tags = isSolidMove
    ? [...immediate.positiveTags, ...immediate.fatalTags]
    : [...immediate.tags];
  const notes = isSolidMove ? [...immediate.positiveNotes] : [...immediate.notes];

  // 仅在稳健/最佳手时附加正向布局/棋形描述，避免失误手出现“小尖好形”矛盾
  if (isSolidMove && move !== PASS && beforeBoard.moveCount < 36 && tags.length === 0) {
    const x = ptX(move);
    const y = ptY(move);
    const lineHeight = Math.min(x, y, N - 1 - x, N - 1 - y) + 1;
    if (lineHeight === 3) notes.push('三线实地着法，稳健抢占角边根据地');
    else if (lineHeight === 4) notes.push('四线外势着法，面向中腹发展模样与速度');
    else if (DIAG.some((d) => beforeBoard.color[move + d] === moverNum)) notes.push('小尖行棋，棋形富有弹性不易被断');
  } else if (!isSolidMove && notes.length === 0 && bestMove !== PASS) {
    notes.push(`局部行棋方向偏缓，错过了 ${REGION_ZH[regionOf19(bestMove)]} ${ptToCoord(bestMove)} 的要点`);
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
        notes.push('成功冲断对方棋形，将对方分成两块作战');
      }
    }

    // 仅在失误/缓手时标记孤子被吃，避免单次估值对稳健手推测性夸奖“弃子腾挪”
    if (moveAlive < -0.55 && !isSolidMove) {
      tags.push('stone_lost');
      notes.push('落下的棋子自身难以做活，后续大概率被对方吃掉');
    }

    if (immediate.rescuedStones.length > 0) {
      const avgOwn =
        immediate.rescuedStones.reduce((acc, p) => acc + ownForColor(after, p, moverNum), 0) /
        immediate.rescuedStones.length;
      if (avgOwn < -0.5 && (grade === 'mistake' || grade === 'blunder')) {
        tags.push('hopeless_rescue');
        notes.push('强行逃跑已经难以做活的死棋，反而越死越多亏损更大');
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
          notes.push(`对方 ${ptToCoord(chain[0]!)} 一带的棋子原本已是死棋（废子），现在去吃它或紧气价值很小`);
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
      notes.push(`由于没有及时补棋，导致己方 ${ptToCoord(newlyLost[0]!)} 一带的 ${newlyLost.length} 颗棋子陷入被杀危险`);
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
          (tInfo.cutTargets.length >= 2
            ? `在 ${ptToCoord(cand.move)} 严厉冲断对方棋形`
            : `在 ${ptToCoord(cand.move)} 严厉出击`);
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
      const kindZhMap: Record<AreaPurposeFact['kind'], AreaPurposeFact['kindZh']> = {
        claims: '围空',
        protects: '护空',
        reduces: '破空',
        builds: '成势',
      };
      const oppWanted = baseline.moves.find((m) => m.move !== PASS);
      const isMutualKeyPoint = oppWanted !== undefined && manhattan(oppWanted.move, move) <= 1;
      const reg = REGIONS_ORDER[topR]!;
      areaPurpose = {
        region: reg,
        regionZh: REGION_ZH[reg],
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
    const replyTactic = describeImmediateTacticZh(afterBoard, rb, topReply.move);
    const replyCoord = ptToCoord(topReply.move);
    // replyTactic 站在对手落子视角描述，转为玩家视角时将“己方→自身、对方→己方”避免“对手打吃对方”语病
    const replyPositiveRaw =
      replyTactic.positiveNotes[0]?.replace(/己方/g, '自身').replace(/对方/g, '己方') ??
      (replyTactic.cutTargets.length >= 2 ? `在 ${replyCoord} 冲断己方棋形` : undefined);
    const consequenceZh =
      replyPositiveRaw ??
      (ownershipLedger?.confidence === 'high' && ownershipLedger.isGote && primaryLoss
        ? `抢占${primaryLoss.regionZh}要点 ${replyCoord}，扩大约 ${primaryLoss.pts} 目优势`
        : regionOf19(bestMove !== PASS ? bestMove : topReply.move) !==
            (move !== PASS ? regionOf19(move) : 'center')
          ? `脱先抢占${REGION_ZH[regionOf19(topReply.move)]}要点 ${replyCoord}`
          : `在 ${replyCoord} 抢占要点反击`);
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
    const hasSuperficialAction =
      tags.includes('atari') || tags.includes('capture') || tags.includes('connect');
    const loseNote = notes.find((n) => n.includes('陷入被杀危险'));
    const deadTargetNote = notes.find((n) => n.includes('废子'));

    const deterministicFootnotes: string[] = [];
    if (tags.includes('self_atari')) deterministicFootnotes.push('且自身落子后只剩 1 口气');
    else if (tags.includes('ladder_escape_fails')) deterministicFootnotes.push('且强逃征子不成立');
    else if (tags.includes('fills_own_eye')) deterministicFootnotes.push('且填掉了己方眼位');
    else if (tags.includes('dead_target')) deterministicFootnotes.push('局部紧气的目标原本已是废子');
    else if (tags.includes('redundant_connect')) deterministicFootnotes.push('局部原本已连无需实粘');

    if (ownershipLedger && ownershipLedger.confidence === 'low') {
      // 低置信账本：诚实只讲大方向与目差，严禁硬点具体棋块死活
      rootCauseZh =
        bestMove !== PASS
          ? `本手在${REGION_ZH[playedReg]} ${playedCoord} 效率偏低（约亏 ${ptLoss} 目），全局得失较分散，宜改走${REGION_ZH[bestReg]} ${bestCoordStr} 争夺主动`
          : `本手效率偏低（约亏 ${ptLoss} 目），全局得失较分散`;
    } else if (ownershipLedger && ownershipLedger.confidence === 'high') {
      if (primaryLoss) {
        const compSuffix = localComp
          ? `（实战虽在${localComp.regionZh}局部多得约 ${Math.abs(localComp.pts)} 目，但整体得不偿失）`
          : '';
        const footnoteSuffix =
          deterministicFootnotes.length > 0 ? `；${deterministicFootnotes[0]}` : '';

        if (ownershipLedger.isGote && refutation) {
          rootCauseZh = `实战在${REGION_ZH[playedReg]} ${playedCoord} 落了后手，被对手抢在${primaryLoss.regionZh} ${refutation.replyCoord} 一带反击，${primaryLoss.summaryZh}${compSuffix}${footnoteSuffix}`;
        } else if (hasSuperficialAction && (primaryLoss.kind === 'own_group_died' || primaryLoss.kind === 'own_group_weakened')) {
          const actionHint = tags.includes('atari')
            ? `在 ${playedCoord} 打吃`
            : tags.includes('capture')
              ? `在 ${playedCoord} 提子`
              : `在 ${playedCoord} 粘连`;
          rootCauseZh = `表面上${actionHint}，实则${primaryLoss.summaryZh}${compSuffix}${footnoteSuffix}`;
        } else {
          rootCauseZh = `${primaryLoss.summaryZh}${compSuffix}${footnoteSuffix}`;
        }
      } else {
        // 账本高置信但单点亏损均未超阈值：说明是全盘分散的厚薄/官子味道亏损
        rootCauseZh =
          bestMove !== PASS
            ? `全盘多处厚薄与目数分散受损（共约亏 ${ptLoss} 目），错失${REGION_ZH[bestReg]} ${bestCoordStr} 要点`
            : `全盘多处厚薄与目数分散受损（共约亏 ${ptLoss} 目）`;
      }
    } else {
      // 未启用双分支账本（如 fast 实时轻提示路径）：回退至确定性战术与单分支判定
      if (tags.includes('loses_stones') && loseNote) {
        const actionHint = tags.includes('atari')
          ? `在 ${playedCoord} 打吃`
          : tags.includes('capture')
            ? `在 ${playedCoord} 提子`
            : tags.includes('connect')
              ? `在 ${playedCoord} 粘连`
              : `在 ${playedCoord} 落子`;
        rootCauseZh = hasSuperficialAction
          ? `表面上${actionHint}，实则错失局部防线急所，${loseNote}`
          : `未及时补棋，${loseNote}`;
      } else if (tags.includes('self_atari')) {
        rootCauseZh =
          notes.find((n) => n.includes('自撞一气') || n.includes('仍然只有 1 口气')) ??
          `在 ${playedCoord} 自撞一气，白白给对手送吃机会`;
      } else if (tags.includes('ladder_escape_fails')) {
        rootCauseZh =
          notes.find((n) => n.includes('征死')) ?? `在 ${playedCoord} 强行逃征，棋子反而越跑越死`;
      } else if (tags.includes('hopeless_rescue')) {
        rootCauseZh = '强行逃跑原本难以做活的死棋，结果越死越多、亏损进一步扩大';
      } else if (tags.includes('fills_own_eye')) {
        rootCauseZh = `在 ${playedCoord} 填掉了自己的眼位，严重削弱局部做活余地`;
      } else if (tags.includes('dead_target') && deadTargetNote) {
        rootCauseZh = `${deadTargetNote}${bestMove !== PASS ? `，错失${REGION_ZH[bestReg]} ${bestCoordStr} 的要点` : ''}`;
      } else if (tags.includes('redundant_connect')) {
        rootCauseZh =
          notes.find((n) => n.includes('实粘')) ?? `在 ${playedCoord} 重复补棋形成凝形，落了后手`;
      } else if (tags.includes('empty_triangle')) {
        rootCauseZh = `在 ${playedCoord} 走出空三角愚形，棋子挤在一处效率偏低且气紧`;
      } else if (tags.includes('early_first_line')) {
        rootCauseZh = `布局/中盘阶段过早在 ${playedCoord} 一线爬行，围空效率极低`;
      } else if (tags.includes('low_liberties') && ptLoss >= 3.5) {
        rootCauseZh =
          notes.find((n) => n.includes('仅剩 2 口气')) ??
          `在 ${playedCoord} 落子后己方棋块气紧，陷入被动受攻`;
      } else if (bestMove !== PASS && bestReg !== playedReg) {
        rootCauseZh = `局部行棋偏缓，错失了转战${REGION_ZH[bestReg]} ${bestCoordStr} 的要点`;
      } else if (bestMove !== PASS) {
        rootCauseZh = `在${REGION_ZH[playedReg]} ${playedCoord} 的选点偏缓，未能抓住 ${bestCoordStr} 这一局部要点`;
      } else {
        rootCauseZh = '局部行棋方向偏缓，亏损了目数与先手主动';
      }
    }
  }

  // 6. 正解棋理意图分析（以双分支账本与确定性战术为据，彻底移除按线高凑出来的套话）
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
          `可保住${primaryLoss.regionZh} ${primaryLoss.repCoord} 一带 ${primaryLoss.stoneCount} 颗己方棋子，存活率从 ${primaryLoss.alivePlayedPct}% 回到 ${primaryLoss.aliveBestPct}%（挽回约 ${primaryLoss.pts} 目）`,
        );
      } else if (
        primaryLoss.kind === 'enemy_group_lived' ||
        primaryLoss.kind === 'enemy_group_strengthened'
      ) {
        bestMoveNotesZh.push(
          `可压制对方${primaryLoss.regionZh} ${primaryLoss.repCoord} 一带 ${primaryLoss.stoneCount} 子（敌方存活率从 ${primaryLoss.alivePlayedPct}% 压回 ${primaryLoss.aliveBestPct}%，挽回约 ${primaryLoss.pts} 目）`,
        );
      } else if (primaryLoss.kind === 'territory_lost') {
        bestMoveNotesZh.push(
          ownershipLedger?.isGote
            ? `可先手抢占${primaryLoss.regionZh} ${primaryLoss.repCoord} 一带，避免落入后手（挽回约 ${primaryLoss.pts} 目）`
            : `可守住或扩大${primaryLoss.regionZh} ${primaryLoss.repCoord} 一带地域（挽回约 ${primaryLoss.pts} 目）`,
        );
      }
    }

    if (
      bestMoveNotesZh.length < 2 &&
      topReply &&
      topReply.move !== PASS &&
      bestMove === topReply.move
    ) {
      bestMoveNotesZh.push(`敌之要点即我之要点，抢先占据 ${bestCoordStr} 这一双方必争急所`);
    }

    if (bestMoveNotesZh.length < 2) {
      if (bestTactic.positiveTags.includes('double_atari')) {
        bestMoveNotesZh.push('形成双打吃反击，直接掌握局部主动');
      } else if (bestTactic.positiveTags.includes('rescue')) {
        bestMoveNotesZh.push('及时救出受攻要子并舒展气数');
      } else if (bestTactic.cutTargets.length >= 2) {
        bestMoveNotesZh.push('直接切断对方联系，将敌形分而攻之');
      } else if (bestTactic.positiveTags.includes('atari')) {
        bestMoveNotesZh.push('以先手打吃施压，逼迫对手应对');
      } else if (bestTactic.positiveTags.includes('connect')) {
        bestMoveNotesZh.push('可靠联络己方分散棋块，消除断点隐患');
      } else if (!ownershipLedger && tags.includes('loses_stones') && bestMoveNotesZh.length === 0) {
        bestMoveNotesZh.push('优先护住己方薄味与做活要害，避免局部棋块受损');
      } else if (
        bestReg !== playedReg &&
        bestMoveNotesZh.length === 0 &&
        (!ownershipLedger || ownershipLedger.confidence === 'high')
      ) {
        bestMoveNotesZh.push(`脱先转战${REGION_ZH[bestReg]} ${bestCoordStr} 抢占主动`);
      }
    }
    // 无账本主项且无确定性战术证据时（含低置信场景），宁可留空，不输出线高万金油套话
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
  const abs = Math.abs(blackLead).toFixed(1);
  if (Math.abs(blackLead) < 1.5) return '势均力敌';
  return blackLead > 0 ? `黑领先约 ${abs} 目` : `白领先约 ${abs} 目`;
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
  const {
    curve,
    cruxCandidates,
    keyMoments,
    totalMoves,
    komi,
    blackName = '黑方',
    whiteName = '白方',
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
    { key: 'opening', labelZh: '布局', startMove: 1, endMove: Math.min(50, totalMoves) },
    { key: 'middlegame', labelZh: '中盘', startMove: 51, endMove: Math.min(160, totalMoves) },
    { key: 'endgame', labelZh: '官子与收束', startMove: 161, endMove: totalMoves },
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

    let narrativeZh = `收于黑胜率 ${endWr}%（${formatLeadZh(endLead)}）`;
    if (Math.abs(swing) >= 18) {
      narrativeZh = `${swing > 0 ? '黑方大幅扭转并确立优势' : '白方强力反攻占据主动'}，收于黑胜率 ${endWr}%（${formatLeadZh(endLead)}）`;
    } else if (def.key === 'opening') {
      narrativeZh = `布局定型后${formatLeadZh(endLead)}（黑胜率 ${endWr}%）`;
    } else if (def.key === 'endgame') {
      narrativeZh = `进入官子收束后${formatLeadZh(endLead)}（黑胜率 ${endWr}%）`;
    } else {
      narrativeZh = `中盘鏖战后${formatLeadZh(endLead)}（黑胜率 ${endWr}%）`;
    }
    if (peak && peak.estimatedPtLoss >= 4.0) {
      const peakSide = peak.mover === BLACK ? '黑' : '白';
      narrativeZh += `；最大波动出现在第 ${peak.moveNum} 手（${peakSide}约亏 ${peak.estimatedPtLoss.toFixed(1)} 目）`;
    }

    return {
      key: def.key,
      labelZh: def.labelZh,
      rangeLabelZh: `${def.startMove}–${def.endMove}手`,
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
  let headlineZh = `共 ${totalMoves} 手，终盘${formatLeadZh(endCurve.blackScoreLead)}（黑胜率 ${endCurve.blackWinratePct.toFixed(1)}%）`;
  if (turning) {
    const turnSide = turning.factSheet.mover === 'black' ? blackName : whiteName;
    headlineZh += `；全场最大转折在第 ${turning.moveNum} 手（${turnSide}失约 ${turning.ptLoss.toFixed(1)} 目）`;
  }
  if (resultText) {
    headlineZh += `，记录结果：${resultText}`;
  }
  headlineZh += '。';

  // 统计核心棋理短板标签
  const tagCounts = new Map<string, number>();
  for (const km of keyMoments) {
    for (const tag of km.factSheet.tacticalTags) {
      tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
    }
  }
  const hasTag = (t: string) => (tagCounts.get(t) ?? 0) > 0;
  const totalBlunders = (blackMistakeStats?.blunders ?? 0) + (whiteMistakeStats?.blunders ?? 0);
  const totalMistakes = (blackMistakeStats?.mistakes ?? 0) + (whiteMistakeStats?.mistakes ?? 0);
  const habits: string[] = [];
  if (hasTag('loses_stones')) {
    habits.push('战斗时需优先排查自身薄弱棋块与生死要害，切忌贪吃小利忽视补棋');
  }
  if (hasTag('empty_triangle') || hasTag('redundant_connect')) {
    habits.push('补棋前多看一步是否已有虎口或双的弹性连接，少走凝形空三角');
  }
  if (hasTag('early_first_line') || hasTag('dead_target')) {
    habits.push('注意区分活子与废子，避免在低位或死棋上耗费先手');
  }
  if (hasTag('self_atari') || hasTag('ladder_escape_fails') || hasTag('hopeless_rescue')) {
    habits.push('接子逃跑前务必先数清气数并推算征子与退路，不可强行硬跑');
  }
  if (habits.length === 0) {
    if (totalBlunders >= 8 || totalMistakes >= 16) {
      habits.push('本局中后盘大幅波动与失误较多，建议复盘时先盯紧关键节点的大局取舍与薄棋防卫');
    } else if (turning && turning.ptLoss >= 8) {
      habits.push('整体局面一度咬得很紧，重点强化复杂战斗中的关键胜负手判断');
    } else {
      habits.push('行棋节奏较为稳健，下局可多留意先手交换与跨区域大场转换');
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
