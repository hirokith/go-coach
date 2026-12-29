/**
 * 本地持久化错题本 (`go-coach:mistake-book-v1`)
 *
 * 自动收录对弈与复盘中本地 KataGo b18 识别出的失误/恶手/明显缓手（亏损 ≥ 2.0 目），
 * 支持在 `/drills` 独立错题本页面按严重程度、掌握状态或薄弱棋理标签筛选，并一键跳回原局第 `m` 手上盘重练。
 */
import { formatRefutationClauseZh, type MoveFactSheet, type MoveGrade, type PlayerColor } from '../../shared/types';

const MISTAKE_BOOK_STORAGE_KEY = 'go-coach:mistake-book-v1';
const MAX_MISTAKE_ITEMS = 120;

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

export function loadMistakeBook(): MistakeDrillItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(MISTAKE_BOOK_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (x): x is MistakeDrillItem =>
          Boolean(x) &&
          typeof x.id === 'string' &&
          typeof x.gameId === 'string' &&
          typeof x.moveNum === 'number' &&
          typeof x.bestCoord === 'string',
      )
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_MISTAKE_ITEMS);
  } catch {
    return [];
  }
}

function persistMistakeBook(items: MistakeDrillItem[]): MistakeDrillItem[] {
  const trimmed = items.slice(0, MAX_MISTAKE_ITEMS);
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(MISTAKE_BOOK_STORAGE_KEY, JSON.stringify(trimmed));
    } catch {
      // ignore
    }
  }
  return trimmed;
}

/**
 * 将本地引擎评估出的失误着法写入错题本（自动过滤好手、虚着或亏损 < 2.0 目的轻微波动）
 */
export function recordMistakeFromFact(args: {
  gameId: string;
  gameTitle: string;
  fact: MoveFactSheet;
}): MistakeDrillItem[] | null {
  const { gameId, gameTitle, fact } = args;
  if (
    fact.grade === 'best' ||
    fact.grade === 'good' ||
    fact.ptLoss < 2.0 ||
    !fact.bestCoord ||
    fact.bestCoord === 'PASS' ||
    fact.bestCoord === fact.playedCoord
  ) {
    return null;
  }

  const id = buildMistakeId(gameId, fact.moveNum);
  const list = loadMistakeBook();
  const prev = list.find((x) => x.id === id);
  const now = Date.now();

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
    playedCoord: fact.playedCoord,
    bestCoord: fact.bestCoord,
    bestPv: fact.bestPv,
    playedPv: fact.playedPv,
    tacticalTags: fact.tacticalTags,
    noteZh,
    solvedCount: prev?.solvedCount ?? 0,
    createdAt: prev?.createdAt ?? now,
    updatedAt: prev ? prev.updatedAt : now,
  };

  const rest = list.filter((x) => x.id !== id);
  return persistMistakeBook([item, ...rest].sort((a, b) => b.updatedAt - a.updatedAt));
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
  return persistMistakeBook(next);
}

export function deleteMistakeItem(id: string): MistakeDrillItem[] {
  const next = loadMistakeBook().filter((item) => item.id !== id);
  return persistMistakeBook(next);
}

export function deleteMistakesByGame(gameId: string): MistakeDrillItem[] {
  const next = loadMistakeBook().filter((item) => item.gameId !== gameId);
  return persistMistakeBook(next);
}
