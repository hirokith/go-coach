/**
 * 「✦ 支一招」与当前手棋理透视 Hook（带对局代际校验与引擎取消静默回收）
 */
import { type Dispatch, type MutableRefObject, type SetStateAction, useCallback, useRef, useState } from 'react';
import type { MoveFactSheet } from '../../shared/types';
import type { TacticalOverlayState } from '../components/GameTableView';
import type { GameTree19 } from '../core/sgf';
import {
  buildTacticalOverlayFromAnalysis19,
  buildTacticalOverlayFromFact19,
  type TacticalOverlayModel,
} from '../core/tacticalOverlay19';
import type { FactCacheEntry } from '../core/workbenchHelpers';
import { type EngineReadyStatus, isEngineCancelledError, type KataGoClient19 } from '../engine/client';
import { getActiveLocale, i18n } from '../i18n';
import type { EvaluateMoveNodeFn } from './useCoachActions';

export interface UseSmartHintOptions {
  engineRef: MutableRefObject<KataGoClient19 | null>;
  treeRef: MutableRefObject<GameTree19>;
  factsMapRef: MutableRefObject<Map<string, FactCacheEntry>>;
  gameEpochRef: MutableRefObject<number>;
  engineReady: EngineReadyStatus | null;
  activeFact: MoveFactSheet | null;
  canHumanPlayNow: boolean;
  studyMode: boolean;
  guidanceDisabledRef?: MutableRefObject<boolean>;
  tacticalOverlay: TacticalOverlayState | null;
  setTacticalOverlay: Dispatch<SetStateAction<TacticalOverlayState | null>>;
  setActiveFact: Dispatch<SetStateAction<MoveFactSheet | null>>;
  evaluateMoveNode: EvaluateMoveNodeFn;
  showTacticalOverlay: (
    model: TacticalOverlayModel,
    meta?: { sourceNodeId?: string; sourceFact?: MoveFactSheet; keepPresentation?: boolean },
  ) => void;
  showToast: (msg: string) => void;
}

export function useSmartHint(opts: UseSmartHintOptions) {
  const {
    engineRef,
    treeRef,
    factsMapRef,
    gameEpochRef,
    engineReady,
    activeFact,
    canHumanPlayNow,
    studyMode,
    guidanceDisabledRef,
    tacticalOverlay,
    setTacticalOverlay,
    setActiveFact,
    evaluateMoveNode,
    showTacticalOverlay,
    showToast,
  } = opts;

  const [hintLoading, setHintLoading] = useState(false);
  const activeHintReqIdRef = useRef<string | null>(null);
  const hintEpochRef = useRef(0);

  const cancelSmartHint = useCallback(() => {
    hintEpochRef.current += 1;
    const reqId = activeHintReqIdRef.current;
    activeHintReqIdRef.current = null;
    if (reqId) {
      engineRef.current?.cancel(reqId);
    }
    setHintLoading(false);
  }, [engineRef]);

  const handleSmartHint = useCallback(async () => {
    if (tacticalOverlay?.model.source === 'hint') {
      setTacticalOverlay(null);
      return;
    }
    if (guidanceDisabledRef?.current) return;
    const engine = engineRef.current;
    if (!engine || !engineReady) {
      showToast(i18n.getFixedT(getActiveLocale())('hookErrors.engineNotReady'));
      return;
    }
    const myEpoch = gameEpochRef.current;
    const myHintEpoch = hintEpochRef.current;
    setHintLoading(true);
    let myReqId: string | null = null;
    try {
      const tree = treeRef.current;
      const curNode = tree.current;
      const { id, promise } = engine.analyzePosition(tree.recipe(curNode), 36);
      myReqId = id;
      activeHintReqIdRef.current = id;
      const an = await promise;
      if (
        hintEpochRef.current !== myHintEpoch ||
        guidanceDisabledRef?.current ||
        gameEpochRef.current !== myEpoch ||
        treeRef.current !== tree ||
        treeRef.current.current !== curNode
      ) {
        return;
      }
      const model = buildTacticalOverlayFromAnalysis19({
        id: `hint_${curNode.id}_${Date.now()}`,
        moveNum: curNode.depth,
        baseBoard: curNode.board,
        analysis: an,
        canCommitMove: canHumanPlayNow && !studyMode,
        maxCandidates: 3,
      });
      if (model) {
        showTacticalOverlay(model);
      } else {
        showToast(i18n.getFixedT(getActiveLocale())('hookErrors.hintNoMoves'));
      }
    } catch (err) {
      if (
        isEngineCancelledError(err) ||
        hintEpochRef.current !== myHintEpoch ||
        guidanceDisabledRef?.current ||
        gameEpochRef.current !== myEpoch
      ) {
        return;
      }
      showToast(
        err instanceof Error
          ? err.message
          : i18n.getFixedT(getActiveLocale())('hookErrors.hintFailed'),
      );
    } finally {
      if (myReqId && activeHintReqIdRef.current === myReqId) {
        activeHintReqIdRef.current = null;
      }
      if (hintEpochRef.current === myHintEpoch) {
        setHintLoading(false);
      }
    }
  }, [
    canHumanPlayNow,
    engineReady,
    engineRef,
    gameEpochRef,
    guidanceDisabledRef,
    setTacticalOverlay,
    showTacticalOverlay,
    showToast,
    studyMode,
    tacticalOverlay?.model.source,
    treeRef,
  ]);

  const handleOpenCurrentReviewOverlay = useCallback(async () => {
    if (guidanceDisabledRef?.current) return;
    const tree = treeRef.current;
    const node = tree.current;
    const myEpoch = gameEpochRef.current;
    const myHintEpoch = hintEpochRef.current;
    if (node.depth > 0 && node.parent) {
      const fromCache = factsMapRef.current.get(node.id)?.fact;
      const matchedActive =
        activeFact &&
        activeFact.moveNum === node.depth &&
        activeFact.beforeNodeId === node.parent.id
          ? activeFact
          : undefined;
      let resolvedFact = fromCache ?? matchedActive;

      if (!resolvedFact && engineReady) {
        setHintLoading(true);
        try {
          const evaluated = await evaluateMoveNode(node.id, { fast: true });
          if (
            hintEpochRef.current !== myHintEpoch ||
            guidanceDisabledRef?.current ||
            gameEpochRef.current !== myEpoch ||
            treeRef.current !== tree ||
            treeRef.current.current !== node
          ) {
            return;
          }
          resolvedFact = evaluated ?? undefined;
        } finally {
          if (hintEpochRef.current === myHintEpoch) {
            setHintLoading(false);
          }
        }
      }

      if (resolvedFact && resolvedFact.bestCoord !== 'PASS') {
        const model = buildTacticalOverlayFromFact19({
          id: `rev_manual_${node.id}`,
          source: 'review_fact',
          baseBoard: node.parent.board,
          fact: resolvedFact,
        });
        if (model) {
          setActiveFact(resolvedFact);
          showTacticalOverlay(model, { sourceNodeId: node.id, sourceFact: resolvedFact });
          return;
        }
      }
    }
    await handleSmartHint();
  }, [
    activeFact,
    engineReady,
    evaluateMoveNode,
    factsMapRef,
    gameEpochRef,
    guidanceDisabledRef,
    handleSmartHint,
    setActiveFact,
    showTacticalOverlay,
    treeRef,
  ]);

  return {
    hintLoading,
    cancelSmartHint,
    handleSmartHint,
    handleOpenCurrentReviewOverlay,
  };
}
