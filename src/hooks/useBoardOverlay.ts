/**
 * 类型安全的棋盘临时浮层与互斥交互状态管理（P4）
 *
 * 将 tactical / presentation / demo / judgment / scoring / annotate / solved_brief
 * 收拢为单一互斥 discriminated union + 纯 reducer，消除成对清理与 presentation -> tactical 派生 effect，
 * 同时保持所有动作回调引用恒定以守护 #15 Board19Svg 零额外重绘。
 */
import { type Dispatch, type SetStateAction, useCallback, useReducer, useRef } from 'react';
import type { BoardDemoInstruction, MoveFactSheet } from '../../shared/types';
import type { TacticalOverlayState } from '../components/GameTableView';
import type { DrillSessionState, LiveMistakeSolvedBrief } from '../core/drillSession';
import {
  buildTacticalOverlayFromSlide19,
  type TacticalOverlayModel,
} from '../core/tacticalOverlay19';
import type { PresentationPlaybackState } from './usePresentationSlides';

export const EMPTY_OVERLAY_SELECTED_POINTS: number[] = [];

export type BoardOverlayLayer =
  | { kind: 'none' }
  | { kind: 'tactical'; overlay: TacticalOverlayState }
  | {
      kind: 'presentation';
      presentation: PresentationPlaybackState;
      tactical: TacticalOverlayState | null;
    }
  | { kind: 'demo'; demo: BoardDemoInstruction }
  | { kind: 'judgment' }
  | { kind: 'scoring' }
  | { kind: 'annotate'; active: boolean; selectedPoints: number[] }
  | { kind: 'solved_brief'; brief: LiveMistakeSolvedBrief };

export type BoardOverlayKind = BoardOverlayLayer['kind'];

export interface BoardOverlayState {
  layer: BoardOverlayLayer;
  spotlightCoord: string | null;
}

export const INITIAL_BOARD_OVERLAY_STATE: BoardOverlayState = {
  layer: { kind: 'none' },
  spotlightCoord: null,
};

export interface ShowTacticalOverlayMeta {
  sourceNodeId?: string;
  sourceFact?: MoveFactSheet;
  drillSessionKey?: string;
  drillSyncedState?: DrillSessionState;
}

export type BoardOverlayAction =
  | { type: 'clear_all' }
  | { type: 'clear_guidance_overlays' }
  | { type: 'close'; onlyKind?: BoardOverlayKind }
  | { type: 'open_tactical'; model: TacticalOverlayModel; meta?: ShowTacticalOverlayMeta }
  | { type: 'set_tactical'; action: SetStateAction<TacticalOverlayState | null> }
  | { type: 'select_tactical_option'; optionId: string }
  | { type: 'highlight_tactical_step'; step: number | null }
  | {
      type: 'sync_drill_reveal';
      sessionKey: string;
      drillState: DrillSessionState;
      buildModel: (ds: DrillSessionState) => TacticalOverlayModel | null;
    }
  | { type: 'set_presentation'; action: SetStateAction<PresentationPlaybackState | null> }
  | { type: 'set_demo'; action: SetStateAction<BoardDemoInstruction | null> }
  | { type: 'open_judgment' }
  | { type: 'open_scoring' }
  | { type: 'toggle_annotate' }
  | { type: 'set_annotate_active'; action: SetStateAction<boolean> }
  | { type: 'set_selected_points'; action: SetStateAction<number[]> }
  | { type: 'clear_selection' }
  | { type: 'open_solved_brief'; brief: LiveMistakeSolvedBrief }
  | {
      type: 'set_spotlight';
      action: SetStateAction<string | null>;
      fallbackDemo?: BoardDemoInstruction | null;
    };

function buildTacticalOverlayState(
  model: TacticalOverlayModel,
  prev: TacticalOverlayState | null,
  meta?: ShowTacticalOverlayMeta,
): TacticalOverlayState {
  const keepActiveOption =
    prev !== null &&
    prev.model.id === model.id &&
    model.options.some((o) => o.id === prev.activeOptionId);
  return {
    model,
    activeOptionId: keepActiveOption ? prev.activeOptionId : model.defaultOptionId,
    highlightedStep: null,
    ...(meta?.sourceNodeId ? { sourceNodeId: meta.sourceNodeId } : {}),
    ...(meta?.sourceFact ? { sourceFact: meta.sourceFact } : {}),
    ...(meta?.drillSessionKey ? { drillSessionKey: meta.drillSessionKey } : {}),
    ...(meta?.drillSyncedState ? { drillSyncedState: meta.drillSyncedState } : {}),
  };
}

function deriveTacticalFromPresentation(
  presentation: PresentationPlaybackState,
  prevTactical: TacticalOverlayState | null,
): TacticalOverlayState | null {
  if (presentation.slides.length === 0) return null;
  const safeIdx = Math.max(0, Math.min(presentation.slides.length - 1, presentation.slideIdx));
  const slide = presentation.slides[safeIdx];
  if (!slide) return null;
  const model = buildTacticalOverlayFromSlide19(slide);
  if (!model) return null;
  return buildTacticalOverlayState(model, prevTactical);
}

function updateActiveTactical(
  state: BoardOverlayState,
  updater: (prev: TacticalOverlayState) => TacticalOverlayState,
): BoardOverlayState {
  if (state.layer.kind === 'tactical') {
    const next = updater(state.layer.overlay);
    if (next === state.layer.overlay) return state;
    return { ...state, layer: { kind: 'tactical', overlay: next } };
  }
  if (state.layer.kind === 'presentation' && state.layer.tactical) {
    const next = updater(state.layer.tactical);
    if (next === state.layer.tactical) return state;
    return {
      ...state,
      layer: { ...state.layer, tactical: next },
    };
  }
  return state;
}

export function boardOverlayReducer(
  state: BoardOverlayState,
  action: BoardOverlayAction,
): BoardOverlayState {
  switch (action.type) {
    case 'clear_all': {
      if (state.layer.kind === 'none' && state.spotlightCoord === null) return state;
      return INITIAL_BOARD_OVERLAY_STATE;
    }

    case 'clear_guidance_overlays': {
      if (state.layer.kind === 'scoring') {
        if (state.spotlightCoord === null) return state;
        return { ...state, spotlightCoord: null };
      }
      if (state.layer.kind === 'none' && state.spotlightCoord === null) return state;
      return INITIAL_BOARD_OVERLAY_STATE;
    }

    case 'close': {
      if (action.onlyKind && state.layer.kind !== action.onlyKind) return state;
      if (state.layer.kind === 'none' && state.spotlightCoord === null) return state;
      return INITIAL_BOARD_OVERLAY_STATE;
    }

    case 'open_tactical': {
      const prev = state.layer.kind === 'tactical' ? state.layer.overlay : null;
      return {
        layer: {
          kind: 'tactical',
          overlay: buildTacticalOverlayState(action.model, prev, action.meta),
        },
        spotlightCoord: null,
      };
    }

    case 'set_tactical': {
      const prev =
        state.layer.kind === 'tactical'
          ? state.layer.overlay
          : state.layer.kind === 'presentation'
            ? state.layer.tactical
            : null;
      const next = typeof action.action === 'function' ? action.action(prev) : action.action;
      if (next === null) {
        if (state.layer.kind === 'tactical') {
          return INITIAL_BOARD_OVERLAY_STATE;
        }
        return state;
      }
      if (next === prev) return state;
      return {
        layer: { kind: 'tactical', overlay: next },
        spotlightCoord: null,
      };
    }

    case 'select_tactical_option': {
      return updateActiveTactical(state, (prev) => {
        if (prev.activeOptionId === action.optionId && prev.highlightedStep === null) {
          return prev;
        }
        return { ...prev, activeOptionId: action.optionId, highlightedStep: null };
      });
    }

    case 'highlight_tactical_step': {
      return updateActiveTactical(state, (prev) => {
        if (prev.highlightedStep === action.step) return prev;
        return { ...prev, highlightedStep: action.step };
      });
    }

    case 'sync_drill_reveal': {
      if (state.layer.kind !== 'tactical') return state;
      const prev = state.layer.overlay;
      if (prev.drillSessionKey !== action.sessionKey) return state;
      if (prev.drillSyncedState === action.drillState) return state;
      const model = action.buildModel(action.drillState);
      if (!model) return state;
      const keepActiveOption = model.options.some((o) => o.id === prev.activeOptionId);
      return {
        ...state,
        layer: {
          kind: 'tactical',
          overlay: {
            ...prev,
            model,
            activeOptionId: keepActiveOption ? prev.activeOptionId : model.defaultOptionId,
            highlightedStep: null,
            ...(action.drillState.mistakeNodeId
              ? { sourceNodeId: action.drillState.mistakeNodeId }
              : {}),
            ...(action.drillState.factSheet ? { sourceFact: action.drillState.factSheet } : {}),
            drillSessionKey: action.sessionKey,
            drillSyncedState: action.drillState,
          },
        },
      };
    }

    case 'set_presentation': {
      const prevPresentation =
        state.layer.kind === 'presentation' ? state.layer.presentation : null;
      const prevTactical =
        state.layer.kind === 'presentation' ? state.layer.tactical : null;
      const nextPresentation =
        typeof action.action === 'function' ? action.action(prevPresentation) : action.action;
      if (nextPresentation === null) {
        if (state.layer.kind !== 'presentation') return state;
        return INITIAL_BOARD_OVERLAY_STATE;
      }
      if (state.layer.kind === 'presentation' && nextPresentation === prevPresentation) {
        return state;
      }
      const nextTactical = deriveTacticalFromPresentation(nextPresentation, prevTactical);
      return {
        layer: {
          kind: 'presentation',
          presentation: nextPresentation,
          tactical: nextTactical,
        },
        spotlightCoord: null,
      };
    }

    case 'set_demo': {
      const prevDemo = state.layer.kind === 'demo' ? state.layer.demo : null;
      const nextDemo =
        typeof action.action === 'function' ? action.action(prevDemo) : action.action;
      if (nextDemo === null) {
        if (state.layer.kind !== 'demo') return state;
        return INITIAL_BOARD_OVERLAY_STATE;
      }
      if (state.layer.kind === 'demo' && nextDemo === prevDemo) {
        return state;
      }
      return {
        layer: { kind: 'demo', demo: nextDemo },
        spotlightCoord: state.spotlightCoord,
      };
    }

    case 'open_judgment': {
      if (state.layer.kind === 'judgment' && state.spotlightCoord === null) return state;
      return { layer: { kind: 'judgment' }, spotlightCoord: null };
    }

    case 'open_scoring': {
      if (state.layer.kind === 'scoring' && state.spotlightCoord === null) return state;
      return { layer: { kind: 'scoring' }, spotlightCoord: null };
    }

    case 'toggle_annotate': {
      if (state.layer.kind === 'annotate') {
        if (state.layer.active) {
          if (state.layer.selectedPoints.length > 0) {
            return {
              layer: {
                kind: 'annotate',
                active: false,
                selectedPoints: state.layer.selectedPoints,
              },
              spotlightCoord: null,
            };
          }
          return INITIAL_BOARD_OVERLAY_STATE;
        }
        return {
          layer: {
            kind: 'annotate',
            active: true,
            selectedPoints: state.layer.selectedPoints,
          },
          spotlightCoord: null,
        };
      }
      return {
        layer: {
          kind: 'annotate',
          active: true,
          selectedPoints: EMPTY_OVERLAY_SELECTED_POINTS,
        },
        spotlightCoord: null,
      };
    }

    case 'set_annotate_active': {
      const prevActive = state.layer.kind === 'annotate' ? state.layer.active : false;
      const nextActive =
        typeof action.action === 'function' ? action.action(prevActive) : action.action;
      if (nextActive) {
        const selectedPoints =
          state.layer.kind === 'annotate'
            ? state.layer.selectedPoints
            : EMPTY_OVERLAY_SELECTED_POINTS;
        if (
          state.layer.kind === 'annotate' &&
          state.layer.active &&
          state.spotlightCoord === null
        ) {
          return state;
        }
        return {
          layer: { kind: 'annotate', active: true, selectedPoints },
          spotlightCoord: null,
        };
      }
      if (state.layer.kind !== 'annotate') return state;
      if (state.layer.selectedPoints.length > 0) {
        if (!state.layer.active) return state;
        return {
          ...state,
          layer: {
            kind: 'annotate',
            active: false,
            selectedPoints: state.layer.selectedPoints,
          },
        };
      }
      return {
        layer: { kind: 'none' },
        spotlightCoord: state.spotlightCoord,
      };
    }

    case 'set_selected_points': {
      const prevActive = state.layer.kind === 'annotate' ? state.layer.active : false;
      const prevPts =
        state.layer.kind === 'annotate'
          ? state.layer.selectedPoints
          : EMPTY_OVERLAY_SELECTED_POINTS;
      const nextPts = typeof action.action === 'function' ? action.action(prevPts) : action.action;
      if (nextPts.length === 0) {
        if (prevActive) {
          if (prevPts.length === 0) return state;
          return {
            layer: {
              kind: 'annotate',
              active: true,
              selectedPoints: EMPTY_OVERLAY_SELECTED_POINTS,
            },
            spotlightCoord: state.spotlightCoord,
          };
        }
        if (state.layer.kind === 'annotate') {
          return {
            layer: { kind: 'none' },
            spotlightCoord: state.spotlightCoord,
          };
        }
        return state;
      }
      return {
        layer: {
          kind: 'annotate',
          active: prevActive,
          selectedPoints: nextPts,
        },
        spotlightCoord: null,
      };
    }

    case 'clear_selection': {
      if (state.layer.kind !== 'annotate') return state;
      return {
        layer: { kind: 'none' },
        spotlightCoord: state.spotlightCoord,
      };
    }

    case 'open_solved_brief': {
      return {
        layer: { kind: 'solved_brief', brief: action.brief },
        spotlightCoord: null,
      };
    }

    case 'set_spotlight': {
      const nextCoord =
        typeof action.action === 'function' ? action.action(state.spotlightCoord) : action.action;
      if (nextCoord && action.fallbackDemo && state.layer.kind === 'none') {
        return {
          layer: { kind: 'demo', demo: action.fallbackDemo },
          spotlightCoord: nextCoord,
        };
      }
      if (nextCoord === state.spotlightCoord) return state;
      return {
        ...state,
        spotlightCoord: nextCoord,
      };
    }
  }
}

export interface UseBoardOverlayOptions {
  onLeaveScoring?: () => void;
  onLeaveJudgment?: () => void;
  onAutoCloseMobileDrawer?: () => void;
}

export function useBoardOverlay(options?: UseBoardOverlayOptions) {
  const [state, dispatch] = useReducer(boardOverlayReducer, INITIAL_BOARD_OVERLAY_STATE);

  const onLeaveScoringRef = useRef(options?.onLeaveScoring);
  onLeaveScoringRef.current = options?.onLeaveScoring;
  const onLeaveJudgmentRef = useRef(options?.onLeaveJudgment);
  onLeaveJudgmentRef.current = options?.onLeaveJudgment;
  const onAutoCloseMobileDrawerRef = useRef(options?.onAutoCloseMobileDrawer);
  onAutoCloseMobileDrawerRef.current = options?.onAutoCloseMobileDrawer;

  const clearAll = useCallback(() => {
    onLeaveScoringRef.current?.();
    onLeaveJudgmentRef.current?.();
    dispatch({ type: 'clear_all' });
  }, []);

  const clearGuidanceOverlays = useCallback(() => {
    onLeaveJudgmentRef.current?.();
    dispatch({ type: 'clear_guidance_overlays' });
  }, []);

  const close = useCallback((onlyKind?: BoardOverlayKind) => {
    if (!onlyKind || onlyKind === 'scoring') {
      onLeaveScoringRef.current?.();
    }
    if (!onlyKind || onlyKind === 'judgment') {
      onLeaveJudgmentRef.current?.();
    }
    dispatch(onlyKind ? { type: 'close', onlyKind } : { type: 'close' });
  }, []);

  const openTactical = useCallback((model: TacticalOverlayModel, meta?: ShowTacticalOverlayMeta) => {
    onLeaveScoringRef.current?.();
    onLeaveJudgmentRef.current?.();
    onAutoCloseMobileDrawerRef.current?.();
    dispatch({ type: 'open_tactical', model, meta });
  }, []);

  const setTacticalOverlay: Dispatch<SetStateAction<TacticalOverlayState | null>> = useCallback(
    (action) => {
      if (action !== null && typeof action !== 'function') {
        onLeaveScoringRef.current?.();
        onLeaveJudgmentRef.current?.();
      }
      dispatch({ type: 'set_tactical', action });
    },
    [],
  );

  const selectTacticalOption = useCallback((optionId: string) => {
    dispatch({ type: 'select_tactical_option', optionId });
  }, []);

  const highlightTacticalStep = useCallback((step: number | null) => {
    dispatch({ type: 'highlight_tactical_step', step });
  }, []);

  const syncDrillReveal = useCallback(
    (args: {
      sessionKey: string;
      drillState: DrillSessionState;
      buildModel: (ds: DrillSessionState) => TacticalOverlayModel | null;
    }) => {
      dispatch({ type: 'sync_drill_reveal', ...args });
    },
    [],
  );

  const setPresentationState: Dispatch<SetStateAction<PresentationPlaybackState | null>> =
    useCallback((action) => {
      if (action !== null && typeof action !== 'function') {
        onLeaveScoringRef.current?.();
        onLeaveJudgmentRef.current?.();
        onAutoCloseMobileDrawerRef.current?.();
      }
      dispatch({ type: 'set_presentation', action });
    }, []);

  const setBoardDemo: Dispatch<SetStateAction<BoardDemoInstruction | null>> = useCallback(
    (action) => {
      if (action !== null && typeof action !== 'function') {
        onLeaveScoringRef.current?.();
        onLeaveJudgmentRef.current?.();
      }
      dispatch({ type: 'set_demo', action });
    },
    [],
  );

  const openJudgment = useCallback(() => {
    onLeaveScoringRef.current?.();
    dispatch({ type: 'open_judgment' });
  }, []);

  const closeJudgment = useCallback(() => {
    onLeaveJudgmentRef.current?.();
    dispatch({ type: 'close', onlyKind: 'judgment' });
  }, []);

  const setJudgmentOpen = useCallback((open: boolean) => {
    if (open) {
      onLeaveScoringRef.current?.();
      dispatch({ type: 'open_judgment' });
    } else {
      onLeaveJudgmentRef.current?.();
      dispatch({ type: 'close', onlyKind: 'judgment' });
    }
  }, []);

  const openScoring = useCallback(() => {
    onLeaveJudgmentRef.current?.();
    dispatch({ type: 'open_scoring' });
  }, []);

  const closeScoring = useCallback(() => {
    onLeaveScoringRef.current?.();
    dispatch({ type: 'close', onlyKind: 'scoring' });
  }, []);

  const toggleAnnotate = useCallback(() => {
    onLeaveScoringRef.current?.();
    onLeaveJudgmentRef.current?.();
    dispatch({ type: 'toggle_annotate' });
  }, []);

  const setAnnotateMode: Dispatch<SetStateAction<boolean>> = useCallback((action) => {
    if (action === true) {
      onLeaveScoringRef.current?.();
      onLeaveJudgmentRef.current?.();
    }
    dispatch({ type: 'set_annotate_active', action });
  }, []);

  const setSelectedPoints: Dispatch<SetStateAction<number[]>> = useCallback((action) => {
    if (Array.isArray(action) && action.length > 0) {
      onLeaveScoringRef.current?.();
      onLeaveJudgmentRef.current?.();
    }
    dispatch({ type: 'set_selected_points', action });
  }, []);

  const clearSelection = useCallback(() => {
    dispatch({ type: 'clear_selection' });
  }, []);

  const openSolvedBrief = useCallback((brief: LiveMistakeSolvedBrief) => {
    onLeaveScoringRef.current?.();
    onLeaveJudgmentRef.current?.();
    dispatch({ type: 'open_solved_brief', brief });
  }, []);

  const dismissSolvedBrief = useCallback(() => {
    dispatch({ type: 'close', onlyKind: 'solved_brief' });
  }, []);

  const setSpotlightCoord: Dispatch<SetStateAction<string | null>> = useCallback((action) => {
    dispatch({ type: 'set_spotlight', action });
  }, []);

  const applySpotlight = useCallback(
    (coord: string | null, fallbackDemo?: BoardDemoInstruction | null) => {
      dispatch({ type: 'set_spotlight', action: coord, fallbackDemo });
    },
    [],
  );

  const tacticalOverlay =
    state.layer.kind === 'tactical'
      ? state.layer.overlay
      : state.layer.kind === 'presentation'
        ? state.layer.tactical
        : null;
  const presentationState =
    state.layer.kind === 'presentation' ? state.layer.presentation : null;
  const boardDemo = state.layer.kind === 'demo' ? state.layer.demo : null;
  const judgmentOpen = state.layer.kind === 'judgment';
  const scoringOpen = state.layer.kind === 'scoring';
  const annotateMode = state.layer.kind === 'annotate' && state.layer.active;
  const selectedPoints =
    state.layer.kind === 'annotate' ? state.layer.selectedPoints : EMPTY_OVERLAY_SELECTED_POINTS;
  const solvedBrief = state.layer.kind === 'solved_brief' ? state.layer.brief : null;

  return {
    state,
    layer: state.layer,
    kind: state.layer.kind,
    tacticalOverlay,
    presentationState,
    boardDemo,
    judgmentOpen,
    scoringOpen,
    annotateMode,
    selectedPoints,
    solvedBrief,
    spotlightCoord: state.spotlightCoord,
    clearAll,
    clearGuidanceOverlays,
    close,
    openTactical,
    setTacticalOverlay,
    selectTacticalOption,
    highlightTacticalStep,
    syncDrillReveal,
    setPresentationState,
    setBoardDemo,
    openJudgment,
    closeJudgment,
    setJudgmentOpen,
    openScoring,
    closeScoring,
    toggleAnnotate,
    setAnnotateMode,
    setSelectedPoints,
    clearSelection,
    openSolvedBrief,
    dismissSolvedBrief,
    setSpotlightCoord,
    applySpotlight,
  };
}
