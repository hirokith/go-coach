/**
 * 错题闯关与对弈实时错手试改会话数据结构与初始化工厂
 */
import type { MoveFactSheet, PlayerColor } from '../../shared/types';
import { getActiveLocale, i18n } from '../i18n';
import { formatLocalizedRefutationClause } from './explain19';
import type { MistakeDrillItem } from './mistakeBook';
import type { DirectionHintInfo, FullMistakeExplanation } from './progressiveHint19';

export type DrillStatus = 'trying' | 'solved' | 'revealed';
export type DrillSessionMode = 'live_mistake' | 'book_drill';

export interface DrillReturnTarget {
  view: 'play' | 'review';
  nodeId: string;
  moveNum: number;
}

export interface DrillAttemptRecord {
  coord: string;
  feedbackZh: string;
  ptLoss?: number;
  counted: boolean;
}

export interface DrillSessionState {
  mode: DrillSessionMode;
  mistakeGameId: string;
  mistakeMoveNum: number;
  mistakeNodeId?: string;
  parentNodeId: string;
  gameTitle: string;
  mover: PlayerColor;
  expectedCoord: string;
  topCoords: string[];
  playedCoord?: string;
  bestPv: string[];
  playedPv: string[];
  ptLoss?: number;
  gradeLabelZh?: string;
  tacticalTags: string[];
  noteZh?: string;
  returnTo?: DrillReturnTarget;
  status: DrillStatus;
  hintLevel: 0 | 1 | 2;
  wrongAttemptCount: number;
  triedCoords: string[];
  directionHint?: DirectionHintInfo;
  factSheet?: MoveFactSheet;
  explanation?: FullMistakeExplanation;
  solvedQuality?: 'best' | 'good';
  solvedPtLoss?: number;
  solvedMoveNoteZh?: string;
  evaluatingAttempt?: boolean;
  attempts: DrillAttemptRecord[];
  feedback: string | null;
  solvedCoord?: string;
}

export interface LiveMistakeSolvedBrief {
  gameId: string;
  moveNum: number;
  solvedCoord: string;
  expectedCoord: string;
  quality: 'best' | 'good';
  headlineZh: string;
  playedCoord?: string;
  ptLoss?: number;
  /** 玩家改下着法的自身亏损目数（最佳一选为 0；次选好手可能 > 0） */
  solvedPtLoss?: number;
  /** 玩家改下的是非一选稳健好手时，补充这手自身的即时亮点 */
  chosenMoveNoteZh?: string;
  explanation: FullMistakeExplanation;
}

/** 提取非一选稳健好手自身的简短亮点说明，避免与一选思路逐字重复 */
export function extractChosenGoodMoveNoteZh(
  solvedCoord: string,
  expectedCoord: string,
  tryFact: MoveFactSheet | null | undefined,
  explanation: FullMistakeExplanation,
): string | undefined {
  if (solvedCoord === expectedCoord || !tryFact) return undefined;
  const t = i18n.getFixedT(getActiveLocale());
  const candidate =
    tryFact.tacticalNotesZh[0]?.trim() ||
    (tryFact.areaPurpose
      ? t('drill.areaPurposeGood', {
          region: tryFact.areaPurpose.regionZh,
          kind: tryFact.areaPurpose.kindZh,
        })
      : '');
  if (!candidate) return undefined;
  if (explanation.whyBestGoodZh.some((line) => line === candidate || line.includes(candidate))) {
    return undefined;
  }
  return candidate;
}

/** 由实战试改会话与评估结果构建右侧栏「破题简析卡」数据 */
export function buildLiveMistakeSolvedBrief(args: {
  drill: DrillSessionState;
  solvedCoord: string;
  quality: 'best' | 'good';
  tryFact?: MoveFactSheet | null;
  explanation: FullMistakeExplanation;
  playerDisplayName?: string;
}): LiveMistakeSolvedBrief {
  const { drill, solvedCoord, quality, tryFact, explanation } = args;
  const t = i18n.getFixedT(getActiveLocale());
  const playerName =
    (args.playerDisplayName ?? '').trim() || t('common.characters.hikaruShort');
  const headlineZh =
    quality === 'best'
      ? t('drill.solvedBest', { name: playerName, coord: solvedCoord })
      : t('drill.solvedGood', { coord: solvedCoord });
  const chosenMoveNoteZh = extractChosenGoodMoveNoteZh(
    solvedCoord,
    drill.expectedCoord,
    tryFact,
    explanation,
  );
  const solvedPtLoss =
    quality === 'best' ? 0 : tryFact?.ptLoss !== undefined ? tryFact.ptLoss : undefined;
  return {
    gameId: drill.mistakeGameId,
    moveNum: drill.mistakeMoveNum,
    solvedCoord,
    expectedCoord: drill.expectedCoord,
    quality,
    headlineZh,
    ...(drill.playedCoord ? { playedCoord: drill.playedCoord } : {}),
    ...(drill.ptLoss !== undefined ? { ptLoss: drill.ptLoss } : {}),
    ...(solvedPtLoss !== undefined ? { solvedPtLoss } : {}),
    ...(chosenMoveNoteZh ? { chosenMoveNoteZh } : {}),
    explanation,
  };
}

/** 判定右侧「破题简析卡」在当前局面是否仍应保留：人机允许 AI 应完下一手，玩家再落子或悔棋/切模式即自动收起 */
export function shouldKeepLiveSolvedBrief(args: {
  brief: LiveMistakeSolvedBrief | null;
  gameId: string;
  activeView: string;
  studyMode: boolean;
  currentDepth: number;
  isHumanVsHuman: boolean;
}): boolean {
  const { brief, gameId, activeView, studyMode, currentDepth, isHumanVsHuman } = args;
  if (!brief) return false;
  if (brief.gameId !== gameId || activeView !== 'play' || studyMode) return false;
  const maxDepth = isHumanVsHuman ? brief.moveNum : brief.moveNum + 1;
  return currentDepth >= brief.moveNum && currentDepth <= maxDepth;
}

export function deriveVisibleLiveSolvedBrief(args: {
  brief: LiveMistakeSolvedBrief | null;
  hasDrill: boolean;
  isPlayMatchActive: boolean;
  gameId: string;
  activeView: string;
  studyMode: boolean;
  currentDepth: number;
  isHumanVsHuman: boolean;
}): LiveMistakeSolvedBrief | null {
  if (!args.brief || args.hasDrill || args.isPlayMatchActive) return null;
  return shouldKeepLiveSolvedBrief(args) ? args.brief : null;
}

export function buildInitialTopCoords(primary: string, pv?: readonly string[]): string[] {
  if (primary) return [primary];
  const fallback = pv?.[0];
  return fallback ? [fallback] : [];
}

export function buildDrillStateFromMistake(
  item: MistakeDrillItem,
  parentNodeId: string,
): DrillSessionState {
  return {
    mode: 'book_drill',
    mistakeGameId: item.gameId,
    mistakeMoveNum: item.moveNum,
    parentNodeId,
    gameTitle: item.gameTitle,
    mover: item.mover,
    expectedCoord: item.bestCoord,
    topCoords: buildInitialTopCoords(item.bestCoord, item.bestPv),
    playedCoord: item.playedCoord,
    bestPv: item.bestPv,
    playedPv: item.playedPv,
    ptLoss: item.ptLoss,
    gradeLabelZh: item.gradeLabelZh,
    tacticalTags: item.tacticalTags,
    noteZh: item.noteZh,
    status: 'trying',
    hintLevel: 0,
    wrongAttemptCount: 0,
    triedCoords: [],
    attempts: [],
    feedback: null,
  };
}

export function buildLiveMistakeSession(args: {
  gameId: string;
  gameTitle: string;
  mistakeNodeId: string;
  parentNodeId: string;
  fact: MoveFactSheet;
}): DrillSessionState {
  const { gameId, gameTitle, mistakeNodeId, parentNodeId, fact } = args;
  const t = i18n.getFixedT(getActiveLocale());
  const noteZh = fact.refutation?.consequenceZh
    ? t('explain.refutation.afterPlayed', {
        coord: fact.playedCoord,
        clause: formatLocalizedRefutationClause(fact.refutation, 'opponent'),
      })
    : fact.tacticalNotesZh[0];

  return {
    mode: 'live_mistake',
    mistakeGameId: gameId,
    mistakeMoveNum: fact.moveNum,
    mistakeNodeId,
    parentNodeId,
    gameTitle,
    mover: fact.mover,
    expectedCoord: fact.bestCoord,
    topCoords: buildInitialTopCoords(fact.bestCoord, fact.bestPv),
    ...(fact.playedCoord !== 'PASS' ? { playedCoord: fact.playedCoord } : {}),
    bestPv: fact.bestPv,
    playedPv: fact.playedPv,
    ptLoss: fact.ptLoss,
    gradeLabelZh: fact.gradeLabelZh,
    tacticalTags: fact.tacticalTags,
    ...(noteZh ? { noteZh } : {}),
    factSheet: fact,
    status: 'trying',
    hintLevel: 0,
    wrongAttemptCount: 0,
    triedCoords: [],
    attempts: [],
    feedback: null,
  };
}
