import type { BoardDemoInstruction, MoveFactSheet } from '../../../shared/types';
import type { ChatMessageRecord } from '../../../shared/protocol';
import { type AppRouteView, pushAppRoute } from '../../core/gameRouter';
import type { GameTree19 } from '../../core/sgf';
import { type FactCacheEntry, goToMainLineMove } from '../../core/workbenchHelpers';

export function jumpCoachToTreeNode(args: {
  nodeId: string;
  demo?: BoardDemoInstruction;
  tree: GameTree19;
  studyMode: boolean;
  gameId: string;
  factsMap: Map<string, FactCacheEntry>;
  setActiveView: (view: AppRouteView) => void;
  bumpTree: () => void;
  setActiveFact: (fact: MoveFactSheet | null) => void;
  openDemoAsPresentation: (demo: BoardDemoInstruction, fallbackMoveNum?: number) => void;
  clearOverlay: () => void;
}): void {
  const nd = args.tree.findNodeById(args.nodeId);
  if (!nd) return;
  args.tree.goTo(nd);
  if (!args.studyMode) {
    args.setActiveView('review');
    pushAppRoute({ view: 'review', gameId: args.gameId, moveNum: nd.depth > 0 ? nd.depth : null });
  }
  args.bumpTree();
  args.setActiveFact(args.factsMap.get(args.nodeId)?.fact ?? null);
  if (args.demo) {
    args.openDemoAsPresentation(args.demo, nd.depth);
  } else {
    args.clearOverlay();
  }
}

export function jumpCoachToMoveNumber(args: {
  targetMove: number;
  tree: GameTree19;
  studyMode: boolean;
  gameId: string;
  factsMap: Map<string, FactCacheEntry>;
  setActiveView: (view: AppRouteView) => void;
  bumpTree: () => void;
  setActiveFact: (fact: MoveFactSheet | null) => void;
  clearOverlay: () => void;
  handleJumpMoveNumber: (moveNum: number) => void;
}): void {
  args.clearOverlay();
  if (!args.studyMode) {
    goToMainLineMove(args.tree, args.targetMove);
    args.setActiveView('review');
    pushAppRoute({
      view: 'review',
      gameId: args.gameId,
      moveNum: args.targetMove > 0 ? args.targetMove : null,
    });
    args.setActiveFact(args.factsMap.get(args.tree.current.id)?.fact ?? null);
    args.bumpTree();
    return;
  }
  args.handleJumpMoveNumber(args.targetMove);
}

export function spotlightCoachCoord(args: {
  coord: string | null;
  contextMsg?: ChatMessageRecord;
  overlayKind: string;
  tree: GameTree19;
  studyMode: boolean;
  bumpTree: () => void;
  applySpotlight: (coord: string | null, fallbackDemo?: BoardDemoInstruction | null) => void;
}): void {
  let fallbackDemo: BoardDemoInstruction | null = null;
  if (args.coord && args.contextMsg?.nodeId && args.overlayKind === 'none') {
    const nd = args.tree.findNodeById(args.contextMsg.nodeId);
    if (nd && args.studyMode && args.tree.current.id !== nd.id) {
      args.tree.goTo(nd);
      args.bumpTree();
    } else if (nd && !args.studyMode) {
      fallbackDemo = { fromNodeId: nd.id, moves: [], highlights: [] };
    }
  }
  args.applySpotlight(args.coord, fallbackDemo);
}
