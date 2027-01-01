/**
 * 统一的棋盘交互模式推导纯函数（消除 UI 可落子态与点击/停一手 handler 之间的规则分叉，修复 D10）
 */
import type { OpponentMode, PlayGuidanceMode } from '../../shared/types';
import type { StoneNumColor } from './board19';
import type { DrillSessionMode, DrillStatus } from './drillSession';
import type { TacticalOverlayModel } from './tacticalOverlay19';

export type BoardInteractionMode =
  | 'setup'
  | 'scoring_confirm'
  | 'annotate'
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
  playGuidanceMode?: PlayGuidanceMode;
  scoringMode: 'confirming' | 'finished' | null;
  drillStatus: DrillStatus | null;
  annotateMode?: boolean;
  toPlay: StoneNumColor;
  playerNumColor: StoneNumColor;
  aiBusy: boolean;
}

export interface DerivedBoardMode {
  mode: BoardInteractionMode;
  canHumanPlay: boolean;
  canPass: boolean;
  isPlayFinished: boolean;
  isPlayMatchActive: boolean;
  isCountingConfirm: boolean;
}

export function deriveBoardMode(input: DeriveBoardModeInput): DerivedBoardMode {
  const {
    setupActive,
    studyMode,
    opponentMode,
    playGuidanceMode = 'guided',
    scoringMode,
    drillStatus,
    annotateMode = false,
    toPlay,
    playerNumColor,
    aiBusy,
  } = input;

  const isCountingConfirm = !studyMode && scoringMode === 'confirming';
  const isPlayFinished = !studyMode && drillStatus === null && scoringMode === 'finished';
  const isPlayMatchActive = !studyMode && !isPlayFinished && playGuidanceMode === 'match';

  if (setupActive) {
    return {
      mode: 'setup',
      canHumanPlay: true,
      canPass: false,
      isPlayFinished,
      isPlayMatchActive,
      isCountingConfirm,
    };
  }

  if (isCountingConfirm) {
    return {
      mode: 'scoring_confirm',
      canHumanPlay: false,
      canPass: false,
      isPlayFinished,
      isPlayMatchActive,
      isCountingConfirm,
    };
  }

  if (annotateMode) {
    return {
      mode: 'annotate',
      canHumanPlay: false,
      canPass: false,
      isPlayFinished,
      isPlayMatchActive,
      isCountingConfirm,
    };
  }

  if (drillStatus === 'trying') {
    return {
      mode: 'drill_trying',
      canHumanPlay: !aiBusy,
      canPass: false,
      isPlayFinished,
      isPlayMatchActive,
      isCountingConfirm,
    };
  }

  if (drillStatus !== null) {
    return {
      mode: 'drill_locked',
      canHumanPlay: false,
      canPass: false,
      isPlayFinished,
      isPlayMatchActive,
      isCountingConfirm,
    };
  }

  if (studyMode) {
    return {
      mode: 'review',
      canHumanPlay: !aiBusy,
      canPass: !aiBusy,
      isPlayFinished,
      isPlayMatchActive,
      isCountingConfirm,
    };
  }

  if (scoringMode === 'finished') {
    return {
      mode: 'finished',
      canHumanPlay: false,
      canPass: false,
      isPlayFinished,
      isPlayMatchActive,
      isCountingConfirm,
    };
  }

  if (opponentMode === 'human' || toPlay === playerNumColor) {
    return {
      mode: 'play_turn',
      canHumanPlay: !aiBusy,
      canPass: !aiBusy,
      isPlayFinished,
      isPlayMatchActive,
      isCountingConfirm,
    };
  }

  return {
    mode: 'play_waiting_ai',
    canHumanPlay: false,
    canPass: false,
    isPlayFinished,
    isPlayMatchActive,
    isCountingConfirm,
  };
}

export type BoardSurfaceKind =
  | 'setup'
  | 'annotate'
  | 'tactical'
  | 'presentation'
  | 'scoring'
  | 'territory'
  | 'legacy_demo'
  | 'live';

export type BoardSidePanelKind =
  | 'tactical'
  | 'drill'
  | 'scoring'
  | 'judgment'
  | 'solved_brief'
  | 'none';

export interface DeriveBoardRenderModeInput {
  setupActive: boolean;
  annotateMode: boolean;
  studyMode?: boolean;
  isPlayMatchActive?: boolean;
  isCountingConfirm?: boolean;
  hasTactical: boolean;
  tacticalSource?: TacticalOverlayModel['source'] | null;
  hasPresentation: boolean;
  hasScoringOverlay: boolean;
  hasScoringScore?: boolean;
  hasTerritory: boolean;
  hasDemo?: boolean;
  hasLegacyDemoBoard?: boolean;
  hasDrill?: boolean;
  drillMode?: DrillSessionMode | null;
  hasLiveSolvedBrief?: boolean;
  showLiberties?: boolean;
}

export interface DerivedBoardRenderMode {
  surface: BoardSurfaceKind;
  sidePanel: BoardSidePanelKind;
  showTactical: boolean;
  showPresentation: boolean;
  showScoringView: boolean;
  showTerritoryView: boolean;
  isLegacyHistoricalPreview: boolean;
  isPreviewLocked: boolean;
  hideLastMove: boolean;
  hideMoveNumbers: boolean;
  suppressFx: boolean;
}

export function deriveBoardRenderMode(
  input: DeriveBoardRenderModeInput,
): DerivedBoardRenderMode {
  const {
    setupActive,
    annotateMode,
    studyMode = false,
    isPlayMatchActive = false,
    isCountingConfirm = false,
    hasTactical,
    tacticalSource = null,
    hasPresentation,
    hasScoringOverlay,
    hasScoringScore = false,
    hasTerritory,
    hasDemo = false,
    hasLegacyDemoBoard = false,
    hasDrill = false,
    drillMode = null,
    hasLiveSolvedBrief = false,
    showLiberties = false,
  } = input;

  let surface: BoardSurfaceKind;
  if (setupActive) {
    surface = 'setup';
  } else if (annotateMode) {
    surface = 'annotate';
  } else if (hasTactical && !isPlayMatchActive) {
    surface = 'tactical';
  } else if (hasPresentation && !isPlayMatchActive) {
    surface = 'presentation';
  } else if (hasScoringOverlay && !studyMode) {
    surface = 'scoring';
  } else if (hasTerritory && !isPlayMatchActive && !isCountingConfirm && !hasScoringOverlay && !hasDemo) {
    surface = 'territory';
  } else if (hasLegacyDemoBoard) {
    surface = 'legacy_demo';
  } else {
    surface = 'live';
  }

  let sidePanel: BoardSidePanelKind;
  if (setupActive || annotateMode) {
    sidePanel = 'none';
  } else if (!isPlayMatchActive && hasTactical) {
    sidePanel = 'tactical';
  } else if (hasDrill && (!isPlayMatchActive || drillMode !== 'live_mistake')) {
    sidePanel = 'drill';
  } else if (!studyMode && hasScoringOverlay) {
    sidePanel = 'scoring';
  } else if (!isPlayMatchActive && hasTerritory) {
    sidePanel = 'judgment';
  } else if (!isPlayMatchActive && !studyMode && hasLiveSolvedBrief) {
    sidePanel = 'solved_brief';
  } else {
    sidePanel = 'none';
  }

  const showTactical = surface === 'tactical';
  const showPresentation = surface === 'presentation';
  const showScoringView = surface === 'scoring' && hasScoringScore;
  const showTerritoryView = surface === 'territory';
  const isLegacyHistoricalPreview = surface === 'legacy_demo';
  const isPreviewLocked =
    !setupActive &&
    ((surface === 'tactical' && tacticalSource !== 'hint') ||
      surface === 'presentation' ||
      surface === 'scoring' ||
      surface === 'territory' ||
      surface === 'legacy_demo');
  const hideLastMove =
    surface === 'tactical' ||
    surface === 'presentation' ||
    surface === 'scoring' ||
    surface === 'territory';
  const hideMoveNumbers =
    showLiberties ||
    hasDemo ||
    hasDrill ||
    surface === 'setup' ||
    surface === 'tactical' ||
    surface === 'presentation' ||
    surface === 'scoring' ||
    surface === 'territory' ||
    surface === 'legacy_demo';
  const suppressFx =
    surface === 'setup' ||
    surface === 'tactical' ||
    surface === 'presentation' ||
    surface === 'scoring' ||
    surface === 'territory' ||
    surface === 'legacy_demo';

  return {
    surface,
    sidePanel,
    showTactical,
    showPresentation,
    showScoringView,
    showTerritoryView,
    isLegacyHistoricalPreview,
    isPreviewLocked,
    hideLastMove,
    hideMoveNumbers,
    suppressFx,
  };
}
