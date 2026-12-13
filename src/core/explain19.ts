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
  KeyMomentItem,
  MoveFactSheet,
  MoveGrade,
  PlayerColor,
  RefutationFact,
  SenteThreatFact,
} from '../../shared/types';
import { formatStandardRank, kyuToCoachTier } from '../../shared/types';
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
  good: '好手',
  inaccuracy: '缓手',
  mistake: '失误',
  blunder: '恶手',
};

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

function describeImmediateTacticZh(before: Board19, after: Board19, move: number): {
  tags: string[];
  notes: string[];
  rescuedStones: number[];
  capturedCount: number;
  cutTargets: number[];
} {
  const tags: string[] = [];
  const notes: string[] = [];
  if (move === PASS) {
    tags.push('pass');
    notes.push('选择了停一手（虚着）');
    return { tags, notes, rescuedStones: [], capturedCount: 0, cutTargets: [] };
  }

  const c = before.toPlay;
  const o = oppColor(c);
  const x = ptX(move);
  const y = ptY(move);
  const lineHeight = Math.min(x, y, N - 1 - x, N - 1 - y) + 1; // 1 = 一线, 3 = 三线, 4 = 四线

  const captured = POINTS.filter((p) => before.color[p] === o && after.color[p] === EMPTY);
  if (captured.length > 0) {
    if (captured.length === 1 && after.ko !== 0) {
      tags.push('ko');
      notes.push(`在 ${ptToCoord(move)} 提劫（吃掉 ${ptToCoord(captured[0]!)} 一子）`);
    } else {
      tags.push('capture');
      notes.push(`提掉对方 ${captured.length} 颗棋子（位于 ${ptToCoord(captured[0]!)} 一带）`);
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
      tags.push('ladder_escape_fails');
      notes.push(`试图跑出被打吃的棋子，但只长出 2 口气且会被对方从 ${ptToCoord(lad[0]!)} 征死`);
    } else if (libsNow >= 2) {
      tags.push('rescue');
      notes.push(`救出被打吃的 ${rescuedStones.length} 颗己方棋子，长至 ${libsNow} 口气`);
    } else {
      tags.push('self_atari');
      notes.push(`接上后整块棋仍然只有 1 口气（处于被打吃状态）`);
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
    tags.push('double_atari');
    notes.push(`形成严厉的双打吃！同时叫吃对方两块棋`);
  } else if (atariEnemyPoints.length === 1) {
    const targetPt = atariEnemyPoints[0]!;
    const targetStones = after.chainStones(targetPt);
    const ladSeq = ladderCapture19(after, targetPt);
    if (ladSeq && ladSeq.length >= 3) {
      tags.push('atari', 'ladder_works');
      notes.push(`打吃对方 ${ptToCoord(targetPt)} 的 ${targetStones.length} 子，且征子成立可直接征死`);
    } else if (ladSeq) {
      tags.push('atari');
      notes.push(`打吃并吃住对方 ${ptToCoord(targetPt)} 的 ${targetStones.length} 子`);
    } else {
      tags.push('atari');
      notes.push(`打吃对方 ${ptToCoord(targetPt)} 的 ${targetStones.length} 子（剩 1 口气）`);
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
    tags.push('redundant_connect');
    notes.push(
      alreadyLinked === 'bamboo'
        ? '这两块己方棋子原本已是“双”的可靠连接，无需在此实粘补棋'
        : '这两块己方棋子原本已是虎口斜连，实粘容易形成凝重愚形',
    );
  } else if (friendHeads.size >= 2) {
    tags.push('connect');
    notes.push(`将 ${friendHeads.size} 块己方棋子牢固联络成一块`);
  }

  const cutTargets =
    enemyMap.size >= 2 &&
    captured.length === 0 &&
    libsNow >= 2 &&
    !(enemyMap.size === 2 && linkThrough19(before, move, o))
      ? [...enemyMap.values()]
      : [];

  if (libsNow === 1 && captured.length === 0 && rescuedStones.length === 0) {
    tags.push('self_atari');
    notes.push(`自撞一气（送吃 ${groupSizeNow} 子），对方下一手可直接提掉`);
  } else if (libsNow === 2 && groupSizeNow >= 3 && rescuedStones.length === 0) {
    tags.push('low_liberties');
    notes.push(`落子后整块棋（${groupSizeNow} 子）仅剩 2 口气，棋形偏紧需注意对方打吃`);
  }

  if (before.isEyeish(move, c)) {
    tags.push('fills_own_eye');
    notes.push('填掉了自己的眼位，对己方做活不利');
  }

  // 空三角检测
  const isEmptyTriangle = D4.some((d1) =>
    D4.some((d2) => {
      if (d1 >= d2 || d1 === -d2) return false;
      const sq = [move + d1, move + d2, move + d1 + d2];
      const gaps = sq.filter((q) => after.color[q] !== c);
      return gaps.length === 1 && after.color[gaps[0]!] === EMPTY && before.color[gaps[0]!] === EMPTY;
    }),
  );
  if (isEmptyTriangle && captured.length === 0) {
    tags.push('empty_triangle');
    notes.push('走出了“空三角”愚形，三颗棋子挤在弯角里效率低且气紧');
  }

  if (lineHeight === 1 && before.moveCount < 50 && captured.length === 0 && rescuedStones.length === 0 && atariEnemyPoints.length === 0) {
    tags.push('early_first_line');
    notes.push('布局/中盘阶段过早走在一线（死亡线），围空效率极低');
  }

  return { tags, notes, rescuedStones, capturedCount: captured.length, cutTargets };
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

  const immediate = describeImmediateTacticZh(beforeBoard, afterBoard, move);
  const tags = [...immediate.tags];
  const notes = [...immediate.notes];

  // 仅在好手（best/good）时附加正向布局/棋形描述，避免失误手出现“小尖好形”矛盾
  if ((grade === 'best' || grade === 'good') && move !== PASS && beforeBoard.moveCount < 36 && tags.length === 0) {
    const x = ptX(move);
    const y = ptY(move);
    const lineHeight = Math.min(x, y, N - 1 - x, N - 1 - y) + 1;
    if (lineHeight === 3) notes.push('三线实地着法，稳健抢占角边根据地');
    else if (lineHeight === 4) notes.push('四线外势着法，面向中腹发展模样与速度');
    else if (DIAG.some((d) => beforeBoard.color[move + d] === moverNum)) notes.push('小尖行棋，棋形富有弹性不易被断');
  } else if ((grade === 'inaccuracy' || grade === 'mistake' || grade === 'blunder') && notes.length === 0 && bestMove !== PASS) {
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

    if (moveAlive < -0.55) {
      tags.push('stone_lost');
      notes.push(
        grade === 'best' || grade === 'good'
          ? '此手属于弃子腾挪（这颗子虽会被吃，但能在外围争得更大利益）'
          : '落下的棋子自身难以做活，后续大概率被对方吃掉',
      );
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
        tInfo.tags.includes('capture') ||
        tInfo.tags.includes('atari') ||
        tInfo.tags.includes('double_atari') ||
        tInfo.cutTargets.length >= 2
      ) {
        const expectedReply = after.moves[0]?.move ?? PASS;
        const isForcing =
          expectedReply !== PASS &&
          (after.moves[0]?.visits ?? 0) >= Math.max(1, after.visits) * 0.38 &&
          (manhattan(expectedReply, move) <= 4 || manhattan(expectedReply, cand.move) <= 2);
        const actionZh = tInfo.notes[0] ?? `在 ${ptToCoord(cand.move)} 严厉出击`;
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

  // 4. 失误后的对手反击惩罚（refutation）
  let refutation: RefutationFact | undefined;
  const topReply = after.moves[0];
  if (
    (grade === 'inaccuracy' || grade === 'mistake' || grade === 'blunder') &&
    topReply &&
    topReply.move !== PASS &&
    afterBoard.isLegal(topReply.move)
  ) {
    const rb = afterBoard.clone();
    rb.play(topReply.move);
    const replyTactic = describeImmediateTacticZh(afterBoard, rb, topReply.move);
    const consequenceZh =
      replyTactic.notes[0] ??
      (regionOf19(bestMove !== PASS ? bestMove : topReply.move) !== (move !== PASS ? regionOf19(move) : 'center')
        ? `脱先抢占 ${REGION_ZH[regionOf19(topReply.move)]} 的大场 ${ptToCoord(topReply.move)}`
        : `在 ${ptToCoord(topReply.move)} 反击占优`);
    refutation = {
      replyCoord: ptToCoord(topReply.move),
      consequenceZh,
      pv: [topReply.move, ...topReply.pv.slice(0, 4)].map(ptToCoord),
    };
  }

  const phase: MoveFactSheet['phase'] =
    moveNum <= 50 ? 'opening' : moveNum <= 170 ? 'middlegame' : 'endgame';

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
    ...(senteThreat ? { senteThreat } : {}),
    ...(areaPurpose ? { areaPurpose } : {}),
    ...(refutation ? { refutation } : {}),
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
