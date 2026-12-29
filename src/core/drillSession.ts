/**
 * 错题闯关与对弈实时错手试改会话数据结构与初始化工厂
 */
import { formatRefutationClauseZh, type MoveFactSheet, type PlayerColor } from '../../shared/types';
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
  evaluatingAttempt?: boolean;
  attempts: DrillAttemptRecord[];
  feedback: string | null;
  solvedCoord?: string;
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
    topCoords: [item.bestCoord, ...item.bestPv.slice(0, 1)],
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
  const noteZh = fact.refutation?.consequenceZh
    ? `实战走 ${fact.playedCoord} 后，${formatRefutationClauseZh(fact.refutation, '对方可')}`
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
    topCoords: [fact.bestCoord, ...fact.bestPv.slice(0, 1)],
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
