/**
 * 对局会话纯辅助函数（快照签名、终局判定派生、主线跳转、规则与结果简注）
 *
 * 零 DOM、零存储、零引擎依赖。
 */
import {
  formatGameResultForLocale,
  formatGameRuleSummaryForLocale,
  parseResultCode,
} from '../../shared/i18n';
import type { SettlementGrowthFeedback } from '../../shared/practiceGrowth';
import type { GoRuleset } from '../../shared/rules';
import type { MoveFactSheet, OpponentMode, PlayerColor } from '../../shared/types';
import { getActiveLocale } from '../i18n';
import { BLACK, coordToPt, EMPTY, PASS, type StoneNumColor, WHITE } from './board19';
import type { ScoringBreakdown } from './scoringTypes';
import type { GameTree19 } from './sgf';

export function buildSnapshotSignature(args: {
  sgf: string;
  playerColor: PlayerColor;
  opponentMode: OpponentMode;
  cursorDepth: number;
}): string {
  return `${args.opponentMode}:${args.playerColor}:${args.cursorDepth}:${args.sgf}`;
}

export interface PendingDoublePassRisk {
  nodeId: string;
  initiator: 'human' | 'ai';
  recordRankOutcome: boolean;
  unassignedPoints: number;
  largestUnassignedRegion: number;
  claimedUnassignedPoints: number;
  unsettledChainCount: number;
  hasMajorUnclosedArea?: boolean;
  hasLiveTacticalAtari?: boolean;
}

export interface ActiveScoringState {
  mode: 'confirming' | 'finished';
  overlayVisible: boolean;
  headlineZh: string;
  sublineZh?: string;
  winner?: StoneNumColor | 0;
  resultCode?: string;
  resultMarginAbs?: number | null;
  deadStones: Set<number>;
  score: (ScoringBreakdown & { owner: Int8Array }) | null;
  growthFeedback?: SettlementGrowthFeedback | null;
  doublePassRisk?: PendingDoublePassRisk | null;
}

export interface FactCacheEntry {
  fact: MoveFactSheet;
  bestPrior: number;
  isDeep: boolean;
}

export function deriveFinishedScoringFromTree(
  tree: GameTree19,
  deadStoneCoords?: readonly string[],
): ActiveScoringState | null {
  const re = (tree.info.RE ?? '').trim();
  if (!re && !tree.isOver()) return null;

  const locale = getActiveLocale();
  const parsedRe = re ? parseResultCode(re) : null;
  if (parsedRe?.byResign) {
    const isBlack = parsedRe.winner === 'black';
    const isResignCode = /^([BW])\+R(?:esign)?$/i.test(re);
    const resultCode = isResignCode ? parsedRe.code : re;
    const headlineZh = isResignCode
      ? formatGameResultForLocale({ resultCode: parsedRe.code }, locale)
      : re;
    return {
      mode: 'finished',
      overlayVisible: false,
      headlineZh,
      winner: isBlack ? BLACK : WHITE,
      resultCode,
      resultMarginAbs: null,
      deadStones: new Set<number>(),
      score: null,
    };
  }

  const scoreNode = tree.mainLine(tree.root).at(-1) ?? tree.current;
  const deadSet = new Set<number>();
  if (deadStoneCoords && deadStoneCoords.length > 0) {
    for (const coord of deadStoneCoords) {
      const p = coordToPt(coord);
      if (p !== null && p !== PASS && scoreNode.board.color[p] !== EMPTY) {
        deadSet.add(p);
      }
    }
  }
  const sc = tree.scoreByRuleset(deadSet, scoreNode, locale);

  let parsedWinner: StoneNumColor | 0 | null = null;
  let parsedMarginAbs: number | null = null;
  let parsedResultCode: string | null = null;
  if (parsedRe && !parsedRe.byResign) {
    parsedWinner = parsedRe.winner === 'draw' ? 0 : parsedRe.winner === 'black' ? BLACK : WHITE;
    parsedMarginAbs = parsedRe.margin ?? 0;
    parsedResultCode = parsedRe.code;
  }

  if (parsedResultCode !== null && parsedWinner !== null && parsedMarginAbs !== null) {
    const headlineZh = formatGameResultForLocale({ resultCode: parsedResultCode }, locale);
    const reSignedMargin =
      parsedWinner === 0 ? 0 : parsedWinner === BLACK ? parsedMarginAbs : -parsedMarginAbs;
    const matchesRe = Math.abs(sc.margin - reSignedMargin) < 0.05;
    if (matchesRe) {
      return {
        mode: 'finished',
        overlayVisible: false,
        headlineZh,
        winner: parsedWinner,
        resultCode: parsedResultCode,
        resultMarginAbs: parsedMarginAbs,
        deadStones: deadSet,
        score: { ...sc, winner: parsedWinner, deadCount: deadSet.size },
      };
    }
    return {
      mode: 'finished',
      overlayVisible: false,
      headlineZh,
      winner: parsedWinner,
      resultCode: parsedResultCode,
      resultMarginAbs: parsedMarginAbs,
      deadStones: new Set<number>(),
      score: null,
    };
  }

  return {
    mode: 'finished',
    overlayVisible: false,
    headlineZh: sc.resultZh,
    winner: sc.winner,
    resultCode: sc.resultCode,
    resultMarginAbs: Math.abs(sc.margin),
    deadStones: deadSet,
    score: { ...sc, deadCount: deadSet.size },
  };
}

export function goToMainLineMove(tree: GameTree19, moveNum: number | null | undefined): void {
  const line = tree.mainLine(tree.root);
  if (line.length === 0) return;
  if (typeof moveNum === 'number' && Number.isFinite(moveNum)) {
    const idx = Math.max(0, Math.min(line.length - 1, Math.floor(moveNum)));
    tree.goTo(line[idx]!);
  } else {
    tree.goTo(line[line.length - 1]!);
  }
}

export function formatGameRuleSummary(
  handicap?: number,
  komi?: number,
  ruleset?: GoRuleset,
): string {
  return formatGameRuleSummaryForLocale({ handicap, komi, ruleset }, getActiveLocale());
}

/** 去除旧版缓存结果文案中冗余的「（中国规则贴 X 目）」后缀，避免与旁边的贴目规则重复展示 */
export function formatCompactResultZh(resultZh: string): string {
  return resultZh
    .replace(/\s*[（(]中国规则贴\s*[-+]?(?:\d+(?:\.\d*)?|\.\d+)\s*目[）)]\s*$/, '')
    .trim();
}
