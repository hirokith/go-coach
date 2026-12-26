import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { ChatMessageRecord } from '../../shared/protocol';
import type { BoardDemoInstruction, KeyMomentItem, MoveFactSheet } from '../../shared/types';
import type { AppRouteView } from '../core/gameRouter';
import { pushAppRoute } from '../core/gameRouter';
import {
  buildFallbackSlideFromProse19,
  buildSlideFromBoardDemo19,
  buildSlideFromFactSheet19,
  extractProseMoveNumbers19,
  type PresentationBranchKey,
  type PresentationSlide,
} from '../core/presentation19';
import type { GameTree19 } from '../core/sgf';
import {
  type FactCacheEntry,
  goToMainLineMove,
  splitProseSectionForMove,
} from '../core/workbenchHelpers';
import type { EngineReadyStatus } from '../engine/client';
import type { EvaluateMoveNodeFn } from './useCoachActions';

export interface PresentationPlaybackState {
  slides: PresentationSlide[];
  slideIdx: number;
  branchKey: PresentationBranchKey;
  step: number;
  playing: boolean;
}

export interface UsePresentationSlidesOptions {
  treeRef: MutableRefObject<GameTree19>;
  keyMomentsRef: MutableRefObject<KeyMomentItem[]>;
  factsMapRef: MutableRefObject<Map<string, FactCacheEntry>>;
  studyModeRef: MutableRefObject<boolean>;
  evaluateMoveNodeRef: MutableRefObject<EvaluateMoveNodeFn | null>;
  engineReady: EngineReadyStatus | null;
  studyMode: boolean;
  gameId: string;
  activeFact: MoveFactSheet | null;
  bumpTree: () => void;
  setActiveView: Dispatch<SetStateAction<AppRouteView>>;
  setBoardDemo: Dispatch<SetStateAction<BoardDemoInstruction | null>>;
  setSpotlightCoord: Dispatch<SetStateAction<string | null>>;
  setAnnotateMode: Dispatch<SetStateAction<boolean>>;
  onBeforeLaunch: (keepDrill: boolean) => void;
}

export function usePresentationSlides(opts: UsePresentationSlidesOptions) {
  const {
    treeRef,
    keyMomentsRef,
    factsMapRef,
    studyModeRef,
    evaluateMoveNodeRef,
    engineReady,
    studyMode,
    gameId,
    activeFact,
    bumpTree,
    setActiveView,
    setBoardDemo,
    setSpotlightCoord,
    setAnnotateMode,
    onBeforeLaunch,
  } = opts;

  const [presentationState, setPresentationState] = useState<PresentationPlaybackState | null>(null);

  const launchPresentationSlides = useCallback(
    (slides: PresentationSlide[], initialIdx = 0, launchOpts?: { keepDrill?: boolean }) => {
      if (slides.length === 0) return;
      const safeIdx = Math.max(0, Math.min(slides.length - 1, initialIdx));
      const slide = slides[safeIdx]!;
      const defaultBr =
        slide.branches.find((b) => b.key === slide.defaultBranchKey) ?? slide.branches[0]!;
      const keepDrill = Boolean(launchOpts?.keepDrill);
      onBeforeLaunch(keepDrill);
      setBoardDemo(null);
      setSpotlightCoord(null);
      setAnnotateMode(false);
      setPresentationState({
        slides,
        slideIdx: safeIdx,
        branchKey: defaultBr.key,
        step: 1,
        playing: defaultBr.frames.length > 1,
      });
      if (!keepDrill && studyModeRef.current && slide.moveNum > 0) {
        goToMainLineMove(treeRef.current, slide.moveNum);
        bumpTree();
      }
    },
    [bumpTree, onBeforeLaunch, setAnnotateMode, setBoardDemo, setSpotlightCoord, studyModeRef, treeRef],
  );

  const openDemoAsPresentation = useCallback(
    (demo: BoardDemoInstruction, fallbackMoveNum?: number) => {
      const tree = treeRef.current;
      const startNode =
        (demo.fromNodeId ? tree.findNodeById(demo.fromNodeId) : null) ?? tree.current;
      const slide = buildSlideFromBoardDemo19({
        id: `demo_${startNode.id}_${Date.now()}`,
        moveNum: fallbackMoveNum ?? startNode.depth,
        baseBoard: startNode.board,
        demo,
      });
      if (slide) {
        launchPresentationSlides([slide], 0);
      } else {
        setBoardDemo(demo);
      }
    },
    [launchPresentationSlides, setBoardDemo, treeRef],
  );

  const activePresentationBranch = useMemo(() => {
    if (!presentationState || presentationState.slides.length === 0) return null;
    const slide =
      presentationState.slides[
        Math.max(0, Math.min(presentationState.slides.length - 1, presentationState.slideIdx))
      ];
    if (!slide || slide.branches.length === 0) return null;
    return (
      slide.branches.find((b) => b.key === presentationState.branchKey) ?? slide.branches[0]!
    );
  }, [presentationState]);

  const activeSlideMoveNum =
    presentationState?.slides[presentationState.slideIdx]?.moveNum ?? null;

  useEffect(() => {
    if (!presentationState?.playing || !activePresentationBranch) return;
    const total = activePresentationBranch.frames.length;
    if (presentationState.step >= total) {
      setPresentationState((prev) => (prev ? { ...prev, playing: false } : null));
      return;
    }
    const timer = window.setTimeout(() => {
      setPresentationState((prev) => {
        if (!prev || !prev.playing) return prev;
        const slide = prev.slides[prev.slideIdx];
        const branch = slide?.branches.find((b) => b.key === prev.branchKey) ?? slide?.branches[0];
        if (!branch) return prev;
        const nextStep = prev.step + 1;
        return {
          ...prev,
          step: Math.min(branch.frames.length, nextStep),
          playing: nextStep < branch.frames.length,
        };
      });
    }, 1150);
    return () => window.clearTimeout(timer);
  }, [activePresentationBranch, presentationState?.playing, presentationState?.step]);

  const buildInstantSlideForMove = useCallback(
    (
      moveNum: number,
      proseText?: string,
    ): { slide: PresentationSlide; needsFastEnrich: boolean } | null => {
      const tree = treeRef.current;
      const km = keyMomentsRef.current.find((m) => m.moveNum === moveNum);
      if (km) {
        const baseNode =
          (km.factSheet.beforeNodeId ? tree.findNodeById(km.factSheet.beforeNodeId) : null) ??
          tree.findNodeById(km.nodeId)?.parent;
        if (baseNode) {
          const s = buildSlideFromFactSheet19({
            id: km.nodeId,
            baseBoard: baseNode.board,
            fact: km.factSheet,
            isTurningPoint: km.isTurningPoint,
            moment: km,
          });
          if (s) return { slide: s, needsFastEnrich: false };
        }
      }

      const line = tree.mainLine(tree.root);
      const moveNode = line[moveNum];
      const parentNode = line[moveNum - 1];
      if (!moveNode || !parentNode) return null;

      const cached = factsMapRef.current.get(moveNode.id);
      if (cached) {
        const s = buildSlideFromFactSheet19({
          id: moveNode.id,
          baseBoard: parentNode.board,
          fact: cached.fact,
        });
        if (s) return { slide: s, needsFastEnrich: false };
      }

      if (proseText) {
        const section = splitProseSectionForMove(proseText, moveNum);
        const fallback = buildFallbackSlideFromProse19({
          id: moveNode.id,
          moveNum,
          beforeBoard: parentNode.board,
          actualMovePt: moveNode.move,
          proseSection: section,
        });
        if (fallback) {
          const bestCount = fallback.branches.find((b) => b.key === 'best')?.frames.length ?? 0;
          const actualCount = fallback.branches.find((b) => b.key === 'actual')?.frames.length ?? 0;
          return {
            slide: fallback,
            needsFastEnrich: bestCount < 2 || actualCount < 2,
          };
        }
      }

      return null;
    },
    [factsMapRef, keyMomentsRef, treeRef],
  );

  const enrichSlidesWithFastEngine = useCallback(
    async (moveNums: number[]) => {
      const evalFn = evaluateMoveNodeRef.current;
      if (!engineReady || !evalFn || moveNums.length === 0) return;
      const tree = treeRef.current;
      const line = tree.mainLine(tree.root);

      for (const moveNum of moveNums) {
        const moveNode = line[moveNum];
        const parentNode = line[moveNum - 1];
        if (!moveNode || !parentNode) continue;
        const fact = await evalFn(moveNode.id, { fast: true, silentActiveFact: true });
        if (!fact) continue;
        const upgraded = buildSlideFromFactSheet19({
          id: moveNode.id,
          baseBoard: parentNode.board,
          fact,
        });
        if (!upgraded) continue;

        setPresentationState((prev) => {
          if (!prev) return null;
          const idx = prev.slides.findIndex((s) => s.id === moveNode.id);
          if (idx < 0) return prev;
          const nextSlides = [...prev.slides];
          nextSlides[idx] = upgraded;
          if (idx === prev.slideIdx) {
            const validBr =
              upgraded.branches.find((b) => b.key === prev.branchKey) ?? upgraded.branches[0]!;
            return {
              ...prev,
              slides: nextSlides,
              branchKey: validBr.key,
              step: Math.min(prev.step, validBr.frames.length),
            };
          }
          return { ...prev, slides: nextSlides };
        });
      }
    },
    [engineReady, evaluateMoveNodeRef, treeRef],
  );

  const buildSlidesFromKeyMoments = useCallback(
    (moments: KeyMomentItem[]): PresentationSlide[] => {
      const tree = treeRef.current;
      const slides: PresentationSlide[] = [];
      for (const km of moments) {
        const baseNode =
          (km.factSheet.beforeNodeId ? tree.findNodeById(km.factSheet.beforeNodeId) : null) ??
          tree.findNodeById(km.nodeId)?.parent;
        if (!baseNode) continue;
        const s = buildSlideFromFactSheet19({
          id: km.nodeId,
          baseBoard: baseNode.board,
          fact: km.factSheet,
          isTurningPoint: km.isTurningPoint,
          moment: km,
        });
        if (s) slides.push(s);
      }
      return slides;
    },
    [treeRef],
  );

  const handleOpenMomentSlide = useCallback(
    (momentIdx: number) => {
      const slides = buildSlidesFromKeyMoments(keyMomentsRef.current);
      if (slides.length === 0) return;
      launchPresentationSlides(slides, momentIdx);
    },
    [buildSlidesFromKeyMoments, keyMomentsRef, launchPresentationSlides],
  );

  const handleOpenLatestFactPresentation = useCallback(() => {
    if (!activeFact) return;
    const tree = treeRef.current;
    const baseNode =
      (activeFact.beforeNodeId ? tree.findNodeById(activeFact.beforeNodeId) : null) ??
      tree.mainLine(tree.root)[Math.max(0, activeFact.moveNum - 1)];
    if (!baseNode) return;
    const slide = buildSlideFromFactSheet19({
      id: `fact_${activeFact.moveNum}`,
      baseBoard: baseNode.board,
      fact: activeFact,
    });
    if (slide) {
      launchPresentationSlides([slide], 0);
    }
  }, [activeFact, launchPresentationSlides, treeRef]);

  const handleOpenMessagePresentation = useCallback(
    async (msg: ChatMessageRecord, focusMoveNum?: number) => {
      const tree = treeRef.current;
      const maxMove = Math.max(0, tree.mainLine(tree.root).length - 1);
      const proseMoves = extractProseMoveNumbers19(msg.content).filter(
        (n) => n >= 1 && n <= maxMove,
      );

      if (proseMoves.length > 0) {
        const slides: PresentationSlide[] = [];
        const toEnrich: number[] = [];
        const evalFn = evaluateMoveNodeRef.current;

        for (const mNum of proseMoves) {
          const built = buildInstantSlideForMove(mNum, msg.content);
          if (built) {
            slides.push(built.slide);
            if (built.needsFastEnrich) toEnrich.push(mNum);
          } else if (engineReady && evalFn) {
            const line = tree.mainLine(tree.root);
            const nd = line[mNum];
            const parentNd = line[mNum - 1];
            if (nd && parentNd) {
              const fact = await evalFn(nd.id, { fast: true, silentActiveFact: true });
              if (fact) {
                const s = buildSlideFromFactSheet19({
                  id: nd.id,
                  baseBoard: parentNd.board,
                  fact,
                });
                if (s) slides.push(s);
              }
            }
          }
        }

        if (slides.length > 0) {
          const targetIdx =
            focusMoveNum !== undefined
              ? Math.max(
                  0,
                  slides.findIndex((s) => s.moveNum === focusMoveNum),
                )
              : Math.max(
                  0,
                  slides.findIndex((s) => s.titleZh.includes('胜负处')),
                );
          launchPresentationSlides(slides, targetIdx);
          if (toEnrich.length > 0) {
            void enrichSlidesWithFastEngine(toEnrich);
          }
          return;
        }
      }

      if (msg.demo) {
        openDemoAsPresentation(msg.demo, msg.moveNum);
      }
    },
    [
      buildInstantSlideForMove,
      engineReady,
      enrichSlidesWithFastEngine,
      evaluateMoveNodeRef,
      launchPresentationSlides,
      openDemoAsPresentation,
      treeRef,
    ],
  );

  const handleOpenMovePresentation = useCallback(
    async (targetMove: number, contextMsg?: ChatMessageRecord) => {
      setSpotlightCoord(null);
      const tree = treeRef.current;
      const maxMove = Math.max(0, tree.mainLine(tree.root).length - 1);

      if (targetMove <= 0 || targetMove > maxMove) {
        goToMainLineMove(tree, targetMove);
        if (!studyMode) {
          setActiveView('review');
          pushAppRoute({ view: 'review', gameId, moveNum: targetMove > 0 ? targetMove : null });
        }
        setPresentationState(null);
        setBoardDemo(null);
        bumpTree();
        return;
      }

      if (contextMsg) {
        const msgMoves = extractProseMoveNumbers19(contextMsg.content).filter(
          (n) => n >= 1 && n <= maxMove,
        );
        if (msgMoves.includes(targetMove)) {
          await handleOpenMessagePresentation(contextMsg, targetMove);
          return;
        }
      }

      const built = buildInstantSlideForMove(targetMove, contextMsg?.content);
      if (built) {
        launchPresentationSlides([built.slide], 0);
        if (built.needsFastEnrich) {
          void enrichSlidesWithFastEngine([targetMove]);
        }
        return;
      }

      const line = tree.mainLine(tree.root);
      const nd = line[targetMove];
      const parentNd = line[targetMove - 1];
      const evalFn = evaluateMoveNodeRef.current;
      if (nd && parentNd && engineReady && evalFn) {
        const fact = await evalFn(nd.id, { fast: true, silentActiveFact: true });
        if (fact) {
          const s = buildSlideFromFactSheet19({
            id: nd.id,
            baseBoard: parentNd.board,
            fact,
          });
          if (s) {
            launchPresentationSlides([s], 0);
            return;
          }
        }
      }

      goToMainLineMove(tree, targetMove);
      if (!studyMode) {
        setActiveView('review');
        pushAppRoute({ view: 'review', gameId, moveNum: targetMove });
      }
      bumpTree();
    },
    [
      buildInstantSlideForMove,
      bumpTree,
      engineReady,
      enrichSlidesWithFastEngine,
      evaluateMoveNodeRef,
      gameId,
      handleOpenMessagePresentation,
      launchPresentationSlides,
      setActiveView,
      setBoardDemo,
      setSpotlightCoord,
      studyMode,
      treeRef,
    ],
  );

  const selectSlide = useCallback(
    (idx: number) => {
      setPresentationState((prev) => {
        if (!prev) return null;
        const safeIdx = Math.max(0, Math.min(prev.slides.length - 1, idx));
        const nextSlide = prev.slides[safeIdx]!;
        const defaultBr =
          nextSlide.branches.find((b) => b.key === nextSlide.defaultBranchKey) ??
          nextSlide.branches[0]!;
        if (studyMode && nextSlide.moveNum > 0) {
          goToMainLineMove(treeRef.current, nextSlide.moveNum);
          bumpTree();
        }
        return {
          ...prev,
          slideIdx: safeIdx,
          branchKey: defaultBr.key,
          step: 1,
          playing: defaultBr.frames.length > 1,
        };
      });
    },
    [bumpTree, studyMode, treeRef],
  );

  const selectBranch = useCallback((key: PresentationBranchKey) => {
    setPresentationState((prev) => {
      if (!prev) return null;
      const slide = prev.slides[prev.slideIdx];
      const br = slide?.branches.find((b) => b.key === key);
      if (!br) return prev;
      return {
        ...prev,
        branchKey: key,
        step: 1,
        playing: br.frames.length > 1,
      };
    });
  }, []);

  const selectStep = useCallback((step: number) => {
    setPresentationState((prev) => (prev ? { ...prev, step, playing: false } : null));
  }, []);

  const togglePlay = useCallback(() => {
    setPresentationState((prev) => {
      if (!prev) return null;
      const slide = prev.slides[prev.slideIdx];
      const br = slide?.branches.find((b) => b.key === prev.branchKey) ?? slide?.branches[0];
      const total = br?.frames.length ?? 0;
      if (!prev.playing && prev.step >= total) {
        return { ...prev, step: 1, playing: true };
      }
      return { ...prev, playing: !prev.playing };
    });
  }, []);

  const toggleBranch = useCallback(() => {
    setPresentationState((prev) => {
      if (!prev) return null;
      const slide = prev.slides[prev.slideIdx];
      if (!slide || slide.branches.length < 2) return prev;
      const other = slide.branches.find((b) => b.key !== prev.branchKey) ?? slide.branches[0]!;
      return {
        ...prev,
        branchKey: other.key,
        step: 1,
        playing: other.frames.length > 1,
      };
    });
  }, []);

  return {
    presentationState,
    setPresentationState,
    activePresentationBranch,
    activeSlideMoveNum,
    launchPresentationSlides,
    openDemoAsPresentation,
    buildSlidesFromKeyMoments,
    handleOpenMomentSlide,
    handleOpenLatestFactPresentation,
    handleOpenMessagePresentation,
    handleOpenMovePresentation,
    selectSlide,
    selectBranch,
    selectStep,
    togglePlay,
    toggleBranch,
  };
}
