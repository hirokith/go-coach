/**
 * 统一的棋盘交互模式推导纯函数（消除 UI 可落子态与点击/停一手 handler 之间的规则分叉，修复 D10）
 */
import type { OpponentMode } from '../../shared/types';
import type { StoneNumColor } from './board19';
import type { DrillStatus } from './drillSession';

export type BoardInteractionMode =
  | 'setup'
  | 'scoring_confirm'
  | 'drill_trying'
  | 'drill_locked'
  | 'review'
  | 'finished'
  | 'play_turn'
  | 'play_waiting_ai';

export interface DeriveBoardModeInput {
  setupActive: boolean;
  studyMode: boolean;
  opponentMode: OpponentMode;
  scoringMode: 'confirming' | 'finished' | null;
  drillStatus: DrillStatus | null;
  toPlay: StoneNumColor;
  playerNumColor: StoneNumColor;
  aiBusy: boolean;
}

export interface DerivedBoardMode {
  mode: BoardInteractionMode;
  canHumanPlay: boolean;
  canPass: boolean;
  isPlayFinished: boolean;
  isCountingConfirm: boolean;
}

export function deriveBoardMode(input: DeriveBoardModeInput): DerivedBoardMode {
  const {
    setupActive,
    studyMode,
    opponentMode,
    scoringMode,
    drillStatus,
    toPlay,
    playerNumColor,
    aiBusy,
  } = input;

  const isCountingConfirm = !studyMode && scoringMode === 'confirming';
  const isPlayFinished = !studyMode && drillStatus === null && scoringMode === 'finished';

  if (setupActive) {
    return {
      mode: 'setup',
      canHumanPlay: true,
      canPass: false,
      isPlayFinished,
      isCountingConfirm,
    };
  }

  if (isCountingConfirm) {
    return {
      mode: 'scoring_confirm',
      canHumanPlay: false,
      canPass: false,
      isPlayFinished,
      isCountingConfirm,
    };
  }

  if (drillStatus === 'trying') {
    return {
      mode: 'drill_trying',
      canHumanPlay: !aiBusy,
      canPass: false,
      isPlayFinished,
      isCountingConfirm,
    };
  }

  if (drillStatus !== null) {
    return {
      mode: 'drill_locked',
      canHumanPlay: false,
      canPass: false,
      isPlayFinished,
      isCountingConfirm,
    };
  }

  if (studyMode) {
    return {
      mode: 'review',
      canHumanPlay: !aiBusy,
      canPass: !aiBusy,
      isPlayFinished,
      isCountingConfirm,
    };
  }

  if (scoringMode === 'finished') {
    return {
      mode: 'finished',
      canHumanPlay: false,
      canPass: false,
      isPlayFinished,
      isCountingConfirm,
    };
  }

  if (opponentMode === 'human' || toPlay === playerNumColor) {
    return {
      mode: 'play_turn',
      canHumanPlay: !aiBusy,
      canPass: !aiBusy,
      isPlayFinished,
      isCountingConfirm,
    };
  }

  return {
    mode: 'play_waiting_ai',
    canHumanPlay: false,
    canPass: false,
    isPlayFinished,
    isCountingConfirm,
  };
}
