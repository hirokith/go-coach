/**
 * 本地持久化错题本 (`go-coach:mistake-book-v1`)
 *
 * 自动精选对弈与复盘中本地引擎识别出的高价值失误/恶手（默认亏损 ≥ 4.0 目，或细棋胜率暴跌 ≥ 15% 且亏 ≥ 2.5 目），
 * 自动过滤缓手、大局已定的垃圾时间以及深官子低价值波动，并按局部合并、单局上限与教学重要度排序。
 */
import {
  formatRefutationClauseZh,
  type MoveFactSheet,
  type MoveGrade,
  type PlayerColor,
} from '../../shared/types';

const MISTAKE_BOOK_STORAGE_KEY = 'go-coach:mistake-book-v1';
const MISTAKE_BOOK_PURGED_V2_KEY = 'go-coach:mistake-book-purged-v2';
export const MAX_MISTAKE_ITEMS = 120;
export const MAX_MISTAKES_PER_GAME = 6;
export const LOCAL_CLUSTER_MOVE_GAP = 4;

const RECENCY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export const TACTICAL_TAG_ZH: Record<string, string> = {
  self_atari: '自撞一气',
  ladder_escape_fails: '强逃征子',
  hopeless_rescue: '强救死棋',
  loses_stones: '漏补被杀',
  stone_lost: '孤子被吃',
  empty_triangle: '空三角愚形',
  redundant_connect: '愚形实粘',
  fills_own_eye: '自填真眼',
  early_first_line: '过早爬一线',
  dead_target: '贪吃废子',
  low_liberties: '气紧欠补',
  double_atari: '双打吃攻防',
  atari: '打吃应对',
  ladder_works: '征子计算',
  cut: '冲断攻防',
  connect: '联络补强',
  capture: '提子时机',
  rescue: '逃子方向',
  ko: '劫争判断',
  direction: '行棋方向',
  pass: '过早停手',
};

export function formatTacticalTagZh(tag: string): string {
  return TACTICAL_TAG_ZH[tag] ?? tag;
}

export interface MistakeDrillItem {
  id: string; // `${gameId}:${moveNum}`
  gameId: string;
  gameTitle: string;
  moveNum: number;
  mover: PlayerColor;
  playerRankLabel: string;
  grade: MoveGrade;
  gradeLabelZh: string;
  ptLoss: number;
  wrLossPct?: number;
  phase?: MoveFactSheet['phase'];
  playedCoord: string;
  bestCoord: string;
  bestPv: string[];
  playedPv: string[];
  tacticalTags: string[];
  noteZh: string;
  solvedCount: number;
  createdAt: number;
  updatedAt: number;
}

export function buildMistakeId(gameId: string, moveNum: number): string {
  return `${gameId}:${moveNum}`;
}

/**
 * 判断一手评估结果是否值得收录进错题本：
 * 1. 只收失误（mistake）与恶手（blunder），不收缓手（inaccuracy）；
 * 2. 亏损 ≥ 4.0 目，或细棋胜负手（胜率暴跌 ≥ 15% 且亏损 ≥ 2.5 目）；
 * 3. 排除大局已定的垃圾时间（落子前胜率 ≥ 97% 或 ≤ 3% 且无翻盘级波动 wrLossPct < 5%）；
 * 4. 排除 200 手以后深官子的轻微波动（ptLoss < 6.0 且 wrLossPct < 10%）。
 */
export function shouldRecordMistake(fact: MoveFactSheet): boolean {
  if (fact.grade !== 'mistake' && fact.grade !== 'blunder') return false;
  if (!fact.bestCoord || fact.bestCoord === 'PASS' || fact.bestCoord === fact.playedCoord) {
    return false;
  }

  const meetsLossBar = fact.ptLoss >= 4.0 || (fact.wrLossPct >= 15 && fact.ptLoss >= 2.5);
  if (!meetsLossBar) return false;

  const winrateAfter =
    fact.mover === 'black' ? fact.blackWinrateAfter : 100 - fact.blackWinrateAfter;
  const winrateBefore = Math.min(100, Math.max(0, winrateAfter + fact.wrLossPct));
  if ((winrateBefore >= 97 || winrateBefore <= 3) && fact.wrLossPct < 5) {
    return false;
  }

  if (fact.moveNum >= 200 && fact.ptLoss < 6.0 && fact.wrLossPct < 10) {
    return false;
  }

  return true;
}

/**
 * 计算错题的教学重要度评分（用于首页「挑战下一关」、错题本默认排序与满额淘汰）：
 * - 以亏损目数为主（封顶 25 目防止单题极端数值霸榜），叠加细棋胜率冲击加分；
 * - 中盘略高于布局和官子；带明确战术标签加权；近 7 天错题轻微加权以趁热打铁。
 */
export function computeMistakePriority(
  item: Pick<
    MistakeDrillItem,
    'ptLoss' | 'wrLossPct' | 'moveNum' | 'phase' | 'tacticalTags' | 'updatedAt'
  >,
  nowMs: number = Date.now(),
): number {
  const lossBase = Math.min(Math.max(0, item.ptLoss), 25);
  const wrBonus =
    typeof item.wrLossPct === 'number' ? Math.min(Math.max(0, item.wrLossPct), 40) * 0.15 : 0;
  const phase =
    item.phase ??
    (item.moveNum <= 34 ? 'opening' : item.moveNum <= 160 ? 'middlegame' : 'endgame');
  const phaseMult = phase === 'middlegame' ? 1.15 : phase === 'opening' ? 1.0 : 0.85;
  const tacticMult = item.tacticalTags.length > 0 ? 1.1 : 1.0;
  const ageMs = Math.max(0, nowMs - item.updatedAt);
  const recencyMult = ageMs <= RECENCY_WINDOW_MS ? 1.15 : 1.0;
  return +((lossBase + wrBonus) * phaseMult * tacticMult * recencyMult).toFixed(3);
}

/**
 * 按教学重要度排序：待破永远排在已悟前；待破按重要度降序；已悟按最近练习时间降序。
 */
export function sortMistakesByPriority(
  items: readonly MistakeDrillItem[],
  nowMs: number = Date.now(),
): MistakeDrillItem[] {
  return [...items].sort((a, b) => {
    const aSolved = a.solvedCount > 0 ? 1 : 0;
    const bSolved = b.solvedCount > 0 ? 1 : 0;
    if (aSolved !== bSolved) return aSolved - bSolved;
    if (aSolved === 0) {
      const diff = computeMistakePriority(b, nowMs) - computeMistakePriority(a, nowMs);
      if (Math.abs(diff) > 1e-6) return diff;
    }
    return b.updatedAt - a.updatedAt;
  });
}

function isLegacyUnsolvedLowValue(item: MistakeDrillItem): boolean {
  if (item.solvedCount > 0) return false;
  if (item.grade !== 'mistake' && item.grade !== 'blunder') return true;
  const wrLoss = item.wrLossPct ?? 0;
  const meetsLossBar = item.ptLoss >= 4.0 || (wrLoss >= 15 && item.ptLoss >= 2.5);
  if (!meetsLossBar) return true;
  if (item.moveNum >= 200 && item.ptLoss < 6.0 && wrLoss < 10) return true;
  return false;
}

/**
 * 按单局上限裁切同一局错题：优先保留待破高重要度题，超限时先淘汰低分已悟题，再淘汰低分待破题。
 */
function enforcePerGameCap(
  items: MistakeDrillItem[],
  gameId: string,
  nowMs: number,
): MistakeDrillItem[] {
  const sameGame = items.filter((x) => x.gameId === gameId);
  if (sameGame.length <= MAX_MISTAKES_PER_GAME) return items;

  const keptIds = new Set(
    [...sameGame]
      .sort((a, b) => {
        const aSolved = a.solvedCount > 0 ? 1 : 0;
        const bSolved = b.solvedCount > 0 ? 1 : 0;
        if (aSolved !== bSolved) return aSolved - bSolved;
        const diff = computeMistakePriority(b, nowMs) - computeMistakePriority(a, nowMs);
        if (Math.abs(diff) > 1e-6) return diff;
        return b.updatedAt - a.updatedAt;
      })
      .slice(0, MAX_MISTAKES_PER_GAME)
      .map((x) => x.id),
  );

  return items.filter((x) => x.gameId !== gameId || keptIds.has(x.id));
}

/**
 * 全局 120 题容量裁切：优先保留高重要度待破题，剩余名额给最近练习的已悟题，避免水题或旧已悟挤掉核心待破题。
 */
function trimMistakeBook(items: MistakeDrillItem[], nowMs: number): MistakeDrillItem[] {
  if (items.length <= MAX_MISTAKE_ITEMS) {
    return [...items].sort((a, b) => b.updatedAt - a.updatedAt);
  }
  const kept = sortMistakesByPriority(items, nowMs).slice(0, MAX_MISTAKE_ITEMS);
  return kept.sort((a, b) => b.updatedAt - a.updatedAt);
}

/**
 * 对旧版本（≥2.0 目含缓手）存量错题做一次性轻量净化：
 * - 完整保留已悟记录（不丢历史掌握战绩）；
 * - 清理待破中的缓手、<4.0 目小错以及 ≥200 手的轻微官子波动；
 * - 同局相邻 ≤4 手的连续待破错题合并为最严重一手，并按单局上限 6 题精炼。
 */
export function purgeLegacyLowValueMistakes(
  items: readonly MistakeDrillItem[],
  nowMs: number = Date.now(),
): MistakeDrillItem[] {
  const solved: MistakeDrillItem[] = [];
  const rawUnsolved: MistakeDrillItem[] = [];
  for (const item of items) {
    if (item.solvedCount > 0) solved.push(item);
    else if (!isLegacyUnsolvedLowValue(item)) rawUnsolved.push(item);
  }

  // 按重要度从高到低挑选待破题，同局间隔 ≤ LOCAL_CLUSTER_MOVE_GAP 手自动去重
  const sortedUnsolved = [...rawUnsolved].sort((a, b) => {
    const diff = computeMistakePriority(b, nowMs) - computeMistakePriority(a, nowMs);
    if (Math.abs(diff) > 1e-6) return diff;
    return b.updatedAt - a.updatedAt;
  });
  const dedupedUnsolved: MistakeDrillItem[] = [];
  for (const cand of sortedUnsolved) {
    const clustered = dedupedUnsolved.some(
      (kept) =>
        kept.gameId === cand.gameId &&
        Math.abs(kept.moveNum - cand.moveNum) <= LOCAL_CLUSTER_MOVE_GAP,
    );
    if (!clustered) dedupedUnsolved.push(cand);
  }

  let merged = [...dedupedUnsolved, ...solved];
  const gameIds = new Set(merged.map((x) => x.gameId));
  for (const gid of gameIds) {
    merged = enforcePerGameCap(merged, gid, nowMs);
  }
  return trimMistakeBook(merged, nowMs);
}

function readRawMistakeBook(): MistakeDrillItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(MISTAKE_BOOK_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: MistakeDrillItem[] = [];
    for (const rawItem of parsed) {
      if (!rawItem || typeof rawItem !== 'object') continue;
      const x = rawItem as Record<string, unknown>;
      if (
        typeof x.id !== 'string' ||
        typeof x.gameId !== 'string' ||
        typeof x.moveNum !== 'number' ||
        !Number.isFinite(x.moveNum) ||
        (x.mover !== 'black' && x.mover !== 'white') ||
        typeof x.bestCoord !== 'string' ||
        typeof x.ptLoss !== 'number' ||
        !Number.isFinite(x.ptLoss)
      ) {
        continue;
      }
      const tacticalTags = Array.isArray(x.tacticalTags)
        ? x.tacticalTags.filter((t): t is string => typeof t === 'string')
        : [];
      const bestPv = Array.isArray(x.bestPv)
        ? x.bestPv.filter((s): s is string => typeof s === 'string')
        : [];
      const playedPv = Array.isArray(x.playedPv)
        ? x.playedPv.filter((s): s is string => typeof s === 'string')
        : [];
      const solvedCount =
        typeof x.solvedCount === 'number' && Number.isFinite(x.solvedCount) && x.solvedCount > 0
          ? Math.floor(x.solvedCount)
          : 0;
      const createdAt =
        typeof x.createdAt === 'number' && Number.isFinite(x.createdAt) ? x.createdAt : 0;
      const updatedAt =
        typeof x.updatedAt === 'number' && Number.isFinite(x.updatedAt) ? x.updatedAt : createdAt;
      const wrLossPct =
        typeof x.wrLossPct === 'number' && Number.isFinite(x.wrLossPct) ? x.wrLossPct : undefined;
      const phase =
        x.phase === 'opening' || x.phase === 'middlegame' || x.phase === 'endgame'
          ? x.phase
          : undefined;
      const grade: MoveGrade =
        x.grade === 'best' ||
        x.grade === 'good' ||
        x.grade === 'inaccuracy' ||
        x.grade === 'mistake' ||
        x.grade === 'blunder'
          ? x.grade
          : 'mistake';
      out.push({
        id: x.id,
        gameId: x.gameId,
        gameTitle: typeof x.gameTitle === 'string' ? x.gameTitle : '对弈错题',
        moveNum: x.moveNum,
        mover: x.mover,
        playerRankLabel: typeof x.playerRankLabel === 'string' ? x.playerRankLabel : '',
        grade,
        gradeLabelZh: typeof x.gradeLabelZh === 'string' ? x.gradeLabelZh : '失误',
        ptLoss: x.ptLoss,
        ...(wrLossPct !== undefined ? { wrLossPct } : {}),
        ...(phase !== undefined ? { phase } : {}),
        playedCoord: typeof x.playedCoord === 'string' ? x.playedCoord : '',
        bestCoord: x.bestCoord,
        bestPv,
        playedPv,
        tacticalTags,
        noteZh: typeof x.noteZh === 'string' ? x.noteZh : '',
        solvedCount,
        createdAt,
        updatedAt,
      });
    }
    return out.sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

function persistMistakeBook(
  items: MistakeDrillItem[],
  nowMs: number = Date.now(),
): MistakeDrillItem[] {
  const trimmed = trimMistakeBook(items, nowMs);
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(MISTAKE_BOOK_STORAGE_KEY, JSON.stringify(trimmed));
    } catch {
      // ignore
    }
  }
  return trimmed;
}

export function loadMistakeBook(): MistakeDrillItem[] {
  if (typeof window === 'undefined') return [];
  const rawList = readRawMistakeBook();
  try {
    if (localStorage.getItem(MISTAKE_BOOK_PURGED_V2_KEY) !== '1') {
      const purged = rawList.length > 0 ? purgeLegacyLowValueMistakes(rawList) : [];
      if (rawList.length > 0) {
        localStorage.setItem(MISTAKE_BOOK_STORAGE_KEY, JSON.stringify(purged));
      }
      localStorage.setItem(MISTAKE_BOOK_PURGED_V2_KEY, '1');
      return purged;
    }
  } catch {
    // ignore storage errors
  }
  return rawList.slice(0, MAX_MISTAKE_ITEMS);
}

/**
 * 将本地引擎评估出的高价值失误着法写入错题本（自动过滤缓手、垃圾时间、局部连环重复并控制单局与总容量）
 */
export function recordMistakeFromFact(args: {
  gameId: string;
  gameTitle: string;
  fact: MoveFactSheet;
  nowMs?: number;
}): MistakeDrillItem[] | null {
  const { gameId, gameTitle, fact, nowMs = Date.now() } = args;
  if (!shouldRecordMistake(fact)) {
    return null;
  }

  const id = buildMistakeId(gameId, fact.moveNum);
  const list = loadMistakeBook();
  const prev = list.find((x) => x.id === id);

  const noteZh =
    fact.refutation?.consequenceZh
      ? `实战走 ${fact.playedCoord} 后，${formatRefutationClauseZh(fact.refutation, '对方可')}`
      : fact.tacticalNotesZh[0] ?? `此手亏损约 ${fact.ptLoss.toFixed(1)} 目`;

  const item: MistakeDrillItem = {
    id,
    gameId,
    gameTitle,
    moveNum: fact.moveNum,
    mover: fact.mover,
    playerRankLabel: fact.playerRankLabel,
    grade: fact.grade,
    gradeLabelZh: fact.gradeLabelZh,
    ptLoss: fact.ptLoss,
    wrLossPct: fact.wrLossPct,
    phase: fact.phase,
    playedCoord: fact.playedCoord,
    bestCoord: fact.bestCoord,
    bestPv: fact.bestPv,
    playedPv: fact.playedPv,
    tacticalTags: fact.tacticalTags,
    noteZh,
    solvedCount: prev?.solvedCount ?? 0,
    createdAt: prev?.createdAt ?? nowMs,
    updatedAt: prev ? prev.updatedAt : nowMs,
  };

  let nextList: MistakeDrillItem[];
  if (prev) {
    nextList = [item, ...list.filter((x) => x.id !== id)];
  } else {
    // 同局相邻 ≤ 4 手的未破连续失误，只保留重要度更高的那一手
    const newPriority = computeMistakePriority(item, nowMs);
    const nearbyUnsolved = list.filter(
      (x) =>
        x.gameId === gameId &&
        x.solvedCount === 0 &&
        Math.abs(x.moveNum - item.moveNum) <= LOCAL_CLUSTER_MOVE_GAP,
    );
    if (nearbyUnsolved.some((x) => computeMistakePriority(x, nowMs) >= newPriority)) {
      return null;
    }
    const replacedIds = new Set(nearbyUnsolved.map((x) => x.id));
    nextList = [item, ...list.filter((x) => !replacedIds.has(x.id))];
  }

  const capped = enforcePerGameCap(nextList, gameId, nowMs);
  if (!prev && !capped.some((x) => x.id === id)) {
    return null;
  }

  return persistMistakeBook(capped, nowMs);
}

export function markMistakeSolved(gameId: string, moveNum: number): MistakeDrillItem[] {
  const id = buildMistakeId(gameId, moveNum);
  const now = Date.now();
  const next = loadMistakeBook().map((item) =>
    item.id === id
      ? {
          ...item,
          solvedCount: item.solvedCount + 1,
          updatedAt: now,
        }
      : item,
  );
  return persistMistakeBook(next, now);
}

export function deleteMistakeItem(id: string): MistakeDrillItem[] {
  const next = loadMistakeBook().filter((item) => item.id !== id);
  return persistMistakeBook(next);
}

export function deleteMistakesByGame(gameId: string): MistakeDrillItem[] {
  const next = loadMistakeBook().filter((item) => item.gameId !== gameId);
  return persistMistakeBook(next);
}
