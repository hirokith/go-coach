/**
 * 错题闯关会话数据结构与初始化工厂
 */
import type { PlayerColor } from '../../shared/types';
import type { MistakeDrillItem } from './mistakeBook';

export type DrillStatus = 'trying' | 'solved' | 'revealed';

export interface DrillReturnTarget {
  view: 'play' | 'review';
  nodeId: string;
  moveNum: number;
}

export interface DrillAttemptRecord {
  coord: string;
  feedbackZh: string;
}

export interface DrillSessionState {
  mistakeGameId: string;
  mistakeMoveNum: number;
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
  attempts: DrillAttemptRecord[];
  feedback: string | null;
  solvedCoord?: string;
}

export function buildDrillStateFromMistake(
  item: MistakeDrillItem,
  parentNodeId: string,
): DrillSessionState {
  return {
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
    attempts: [],
    feedback: null,
  };
}
