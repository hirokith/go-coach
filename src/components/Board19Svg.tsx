/**
 * 19×19 木纹交互 SVG 棋盘组件
 *
 * 特性：
 * - 真实柔和榧木纹理与立体黑白云子光影；
 * - 棋盘逐帧走势推演（`presentation`）：
 *   逐帧真实模拟盘面（被提棋子实时消失并标出提子残影、打吃红环预警、跨区脱先虚线轨迹箭头、当前手脉冲光环及分叉对比虚影）；
 *   播放与结算控件收拢至右侧工作舱动态态势卡槽，保证 100% 零遮挡、零缩放抖动；
 * - 评语坐标悬浮聚光灯（`spotlightCoord`：悬停或点击右侧评语中的任意坐标如 `F4`，棋盘立即亮起十字导引线与金色聚光信标）；
 * - iPad 触屏二段防误触准星确认与手指画圈套索（Lasso）标注提问。
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getActiveLocale, i18n } from '../i18n';
import { Check, X } from 'lucide-react';
import type { BoardDemoInstruction } from '../../shared/types';
import {
  BLACK,
  type Board19,
  COLS_19,
  coordToPt,
  EMPTY,
  N,
  PASS,
  POINTS,
  pt,
  ptToCoord,
  ptX,
  ptY,
  STAR_POINTS_19,
  type StoneNumColor,
  WHITE,
} from '../core/board19';
import { deriveBoardRenderMode } from '../core/boardMode';
import type { PresentationBranch } from '../core/presentation19';
import type { TacticalOptionBranch, TacticalOverlayModel } from '../core/tacticalOverlay19';
import {
  type GridFloatPoint,
  projectClientToUnitQuad19,
  resolveStrokeToPoints19,
  snapGridFloatToBoardPoint19,
} from '../core/selection19';
import type { SetupTool } from '../core/setup19';
import type { RegionZoneBounds } from '../core/progressiveHint19';
import type { BoardPerspective, GoThemeMode } from '../core/theme';
import { TouchTarget } from './ui/TouchControls';

const CELL = 52;
const MARGIN = 44;
const VIEW_SIZE = MARGIN * 2 + CELL * (N - 1); // 1024
const STONE_R = 24.4;
const LABEL_CHARS = ['A', 'B', 'C', 'D'] as const;

const posX = (x: number): number => MARGIN + x * CELL;
const posY = (y: number): number => MARGIN + y * CELL;

interface StrokeSample extends GridFloatPoint {
  svgX: number;
  svgY: number;
}

export type TacticalBoardClickAction =
  | { type: 'select_option'; optionId: string }
  | { type: 'commit_hint'; pt: number }
  | { type: 'adopt_best'; pt: number }
  | { type: 'dismiss' }
  | { type: 'passthrough' }
  | { type: 'noop' };

export function resolveTacticalBoardClickAction(args: {
  source: TacticalOverlayModel['source'];
  activeOption: TacticalOptionBranch;
  inactiveOptions: readonly TacticalOptionBranch[];
  clickedPt: number | null;
  canAdoptMistakeBest: boolean;
}): TacticalBoardClickAction {
  const { source, activeOption, inactiveOptions, clickedPt, canAdoptMistakeBest } = args;
  if (clickedPt !== null) {
    const hitInactive = inactiveOptions.find((opt) => opt.anchorPt === clickedPt);
    if (hitInactive) {
      return { type: 'select_option', optionId: hitInactive.id };
    }
    if (source === 'hint' && activeOption.canCommitMove && clickedPt === activeOption.anchorPt) {
      return { type: 'commit_hint', pt: clickedPt };
    }
    if (
      source === 'mistake_alert' &&
      canAdoptMistakeBest &&
      activeOption.id === 'best' &&
      clickedPt === activeOption.anchorPt
    ) {
      return { type: 'adopt_best', pt: clickedPt };
    }
  }
  if (source === 'hint') return { type: 'passthrough' };
  if (source === 'demo') return { type: 'dismiss' };
  return { type: 'noop' };
}

/** 仅允许桌面鼠标在可交互且未锁定的状态下更新悬停预览点，避免触屏/手写笔残留虚影 */
export function shouldUpdateBoardHover(args: {
  pointerType: string;
  annotateMode: boolean;
  interactive: boolean;
  isPreviewLocked: boolean;
}): boolean {
  return (
    args.pointerType === 'mouse' &&
    !args.annotateMode &&
    args.interactive &&
    !args.isPreviewLocked
  );
}

export interface Board19SvgProps {
  board: Board19;
  demoBaseBoard?: Board19 | null;
  lastMove: number;
  interactive: boolean;
  confirmTap: boolean;
  showLiberties: boolean;
  /** 当前盘面每颗子的手数；为空时不显示 */
  moveNumbers?: ReadonlyMap<number, number> | null;
  hintCoord?: string | null;
  spotlightCoord?: string | null;
  demo?: BoardDemoInstruction | null;
  presentation?: {
    branch: PresentationBranch;
    step: number;
  } | null;
  onSelectPresentationStep?: (step: number) => void;
  onTogglePresentationBranch?: () => void;
  tacticalOverlay?: {
    model: TacticalOverlayModel;
    activeOptionId: string;
    highlightedStep: number | null;
  } | null;
  onSelectTacticalOption?: (optionId: string) => void;
  onCommitTacticalMove?: (pt: number) => void;
  onUndoAndPlayBest?: (bestPt: number) => void;
  onDismissTacticalOverlay?: () => void;
  scoringView?: {
    deadStones: ReadonlySet<number>;
    owner: Int8Array;
    interactiveDeadToggle: boolean;
  } | null;
  territoryView?: {
    blackOwnership: Float32Array;
    deadStones: ReadonlySet<number>;
  } | null;
  onDismissTerritoryView?: () => void;
  onToggleDeadStoneChain?: (p: number) => void;
  drillPlayedCoord?: string | null;
  drillTriedCoords?: readonly string[];
  directionZone?: RegionZoneBounds | null;
  setupTool?: SetupTool | null;
  annotateMode?: boolean;
  selectedPoints?: readonly number[];
  onChangeSelectedPoints?: (pts: number[]) => void;
  onExitAnnotateMode?: () => void;
  onExitDemoPreview?: () => void;
  onPlayPoint: (p: number) => void;
  perspectiveMode?: BoardPerspective;
  themeMode?: GoThemeMode;
}

interface RippleFx {
  id: number;
  pt: number;
}

interface VanishStoneFx {
  id: number;
  pt: number;
  color: StoneNumColor;
}

interface BoardStaticGridLayerProps {
  isNight: boolean;
  woodGrainPaths: ReadonlyArray<{ d: string; opacity: number; width: number }>;
}

const BoardStaticGridLayer: React.FC<BoardStaticGridLayerProps> = React.memo(
  ({ isNight, woodGrainPaths }) => (
    <>
      <defs>
        <linearGradient id="kayaWood" x1="0" y1="0" x2="1" y2="1">
          {isNight ? (
            <>
              <stop offset="0%" stopColor="#eec884" />
              <stop offset="48%" stopColor="#d9a659" />
              <stop offset="100%" stopColor="#b8833b" />
            </>
          ) : (
            <>
              <stop offset="0%" stopColor="#e8c78a" />
              <stop offset="52%" stopColor="#ddb46e" />
              <stop offset="100%" stopColor="#cfa35a" />
            </>
          )}
        </linearGradient>
        <radialGradient id="overheadLampGlow" cx="48%" cy="28%" r="72%">
          <stop offset="0%" stopColor="#fff3d6" stopOpacity={isNight ? 0.25 : 0.08} />
          <stop offset="54%" stopColor="#ffb454" stopOpacity={isNight ? 0.06 : 0} />
          <stop offset="100%" stopColor="#140b02" stopOpacity={isNight ? 0.2 : 0.03} />
        </radialGradient>
        <radialGradient id="blackStoneGrad" cx="34%" cy="30%" r="72%">
          <stop offset="0%" stopColor="#6c7078" />
          <stop offset="32%" stopColor="#25262a" />
          <stop offset="100%" stopColor="#070709" />
        </radialGradient>
        <radialGradient id="whiteStoneGrad" cx="34%" cy="30%" r="76%">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="58%" stopColor="#f3efe7" />
          <stop offset="100%" stopColor="#c1baa9" />
        </radialGradient>
        <filter id="stoneShadow" x="-28%" y="-28%" width="156%" height="156%">
          <feDropShadow
            dx="1.8"
            dy="3.4"
            stdDeviation={isNight ? '2.8' : '2.0'}
            floodColor="#1e0e02"
            floodOpacity={isNight ? 0.46 : 0.3}
          />
        </filter>
      </defs>

      {/* 榧木底板与木纹 */}
      <rect width={VIEW_SIZE} height={VIEW_SIZE} rx="18" fill="url(#kayaWood)" />
      <g pointerEvents="none">
        {woodGrainPaths.map((g, idx) => (
          <path
            key={idx}
            d={g.d}
            stroke="#6b3f0f"
            strokeOpacity={g.opacity}
            strokeWidth={g.width}
            fill="none"
          />
        ))}
      </g>

      {/* 19×19 网格线与加粗外框 */}
      <g stroke="#3d2912" strokeWidth="1.55" strokeLinecap="square">
        {Array.from({ length: N }, (_, i) => {
          const coord = MARGIN + i * CELL;
          return (
            <React.Fragment key={i}>
              <line x1={MARGIN} y1={coord} x2={VIEW_SIZE - MARGIN} y2={coord} />
              <line x1={coord} y1={MARGIN} x2={coord} y2={VIEW_SIZE - MARGIN} />
            </React.Fragment>
          );
        })}
      </g>
      <rect
        x={MARGIN}
        y={MARGIN}
        width={VIEW_SIZE - 2 * MARGIN}
        height={VIEW_SIZE - 2 * MARGIN}
        fill="none"
        stroke="#35220d"
        strokeWidth="2.8"
      />
    </>
  ),
);
BoardStaticGridLayer.displayName = 'BoardStaticGridLayer';

const Board19SvgInner: React.FC<Board19SvgProps> = ({
  board,
  demoBaseBoard,
  lastMove,
  interactive,
  confirmTap,
  showLiberties,
  moveNumbers = null,
  hintCoord,
  spotlightCoord,
  demo,
  presentation = null,
  onSelectPresentationStep,
  onTogglePresentationBranch,
  tacticalOverlay = null,
  onSelectTacticalOption,
  onCommitTacticalMove,
  onUndoAndPlayBest,
  onDismissTacticalOverlay,
  scoringView: scoringViewProp = null,
  territoryView: territoryViewProp = null,
  onDismissTerritoryView,
  onToggleDeadStoneChain,
  drillPlayedCoord = null,
  drillTriedCoords,
  directionZone = null,
  setupTool = null,
  annotateMode = false,
  selectedPoints = [],
  onChangeSelectedPoints,
  onExitAnnotateMode,
  onExitDemoPreview,
  onPlayPoint,
  perspectiveMode = 'pedestal',
  themeMode = 'night',
}) => {
  const t = i18n.getFixedT(getActiveLocale());
  const [hoverPt, setHoverPt] = useState<number | null>(null);
  const [pendingPt, setPendingPt] = useState<number | null>(null);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [liveStroke, setLiveStroke] = useState<StrokeSample[]>([]);
  const [ripples, setRipples] = useState<RippleFx[]>([]);
  const [vanishStones, setVanishStones] = useState<VanishStoneFx[]>([]);
  const [poppedStonePt, setPoppedStonePt] = useState<number | null>(null);
  const prevBoardSnapshotRef = useRef<{ board: Board19; colors: Int8Array } | null>(null);
  const fxIdRef = useRef(0);
  const fxTimersRef = useRef<Set<number>>(new Set());
  const corner00Ref = useRef<SVGCircleElement | null>(null);
  const corner10Ref = useRef<SVGCircleElement | null>(null);
  const corner11Ref = useRef<SVGCircleElement | null>(null);
  const corner01Ref = useRef<SVGCircleElement | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const strokeRef = useRef<StrokeSample[]>([]);
  const scrubRef = useRef<{
    pointerId: number;
    startPt: number | null;
    initialPendingPt: number | null;
    movedToOtherPt: boolean;
  } | null>(null);
  const lastScrubSnapshotRef = useRef<{
    initialPendingPt: number | null;
    movedToOtherPt: boolean;
    at: number;
  } | null>(null);

  const rawActivePresentation = useMemo(() => {
    if (!presentation || presentation.branch.frames.length === 0) return null;
    const total = presentation.branch.frames.length;
    const clamped = Math.max(1, Math.min(total, presentation.step));
    return {
      branch: presentation.branch,
      step: clamped,
      activeFrame: presentation.branch.frames[clamped - 1]!,
      prevFrame: clamped >= 2 ? presentation.branch.frames[clamped - 2]! : null,
      playedFrames: presentation.branch.frames.slice(0, clamped),
    };
  }, [presentation]);

  const rawActiveTactical = useMemo<{
    model: TacticalOverlayModel;
    activeOption: TacticalOptionBranch;
    inactiveOptions: TacticalOptionBranch[];
    capturedSet: Set<number>;
    atariSet: Set<number>;
    highlightedStep: number | null;
  } | null>(() => {
    if (!tacticalOverlay || tacticalOverlay.model.options.length === 0) return null;
    const activeOption =
      tacticalOverlay.model.options.find((o) => o.id === tacticalOverlay.activeOptionId) ??
      tacticalOverlay.model.options[0]!;
    const inactiveOptions = tacticalOverlay.model.options.filter((o) => o.id !== activeOption.id);
    return {
      model: tacticalOverlay.model,
      activeOption,
      inactiveOptions,
      capturedSet: new Set(activeOption.allCapturedPoints),
      atariSet: new Set(activeOption.allAtariPoints),
      highlightedStep: tacticalOverlay.highlightedStep,
    };
  }, [tacticalOverlay]);

  const isSetupMode = setupTool !== null;
  const renderMode = useMemo(
    () =>
      deriveBoardRenderMode({
        setupActive: isSetupMode,
        annotateMode,
        hasTactical: Boolean(rawActiveTactical),
        tacticalSource: rawActiveTactical?.model.source ?? null,
        hasPresentation: Boolean(rawActivePresentation),
        hasScoringOverlay: Boolean(scoringViewProp),
        hasScoringScore: Boolean(scoringViewProp),
        hasTerritory: Boolean(territoryViewProp),
        hasDemo: Boolean(demo),
        hasLegacyDemoBoard: Boolean(demoBaseBoard && demoBaseBoard !== board),
        showLiberties,
      }),
    [
      annotateMode,
      board,
      demo,
      demoBaseBoard,
      isSetupMode,
      rawActivePresentation,
      rawActiveTactical,
      scoringViewProp,
      showLiberties,
      territoryViewProp,
    ],
  );
  const activeTactical = renderMode.showTactical ? rawActiveTactical : null;
  const activePresentation = renderMode.showPresentation ? rawActivePresentation : null;
  const scoringView = renderMode.showScoringView ? scoringViewProp : null;
  const territoryView = renderMode.showTerritoryView ? territoryViewProp : null;

  // 优先渲染战术透视静态数字基准盘面，其次逐帧推演盘面、静态历史预演盘面，最后为当前实战盘面
  const isLegacyHistoricalPreview = renderMode.isLegacyHistoricalPreview;
  const renderBoard = activeTactical
    ? activeTactical.activeOption.baseBoard
    : activePresentation
      ? activePresentation.activeFrame.boardAfter
      : (demoBaseBoard ?? board);
  const effectiveLastMove = renderMode.hideLastMove
    ? PASS
    : isLegacyHistoricalPreview
      ? renderBoard.lastMove
      : lastMove;
  // 手数只标在实战盘面上；气数、支招/推演编号、点目形势与历史预演出现时隐藏，避免两套数字打架
  const visibleMoveNumbers = renderMode.hideMoveNumbers ? null : moveNumbers;
  const isPreviewLocked = renderMode.isPreviewLocked;

  useEffect(() => {
    setHoverPt(null);
    setPendingPt(null);
    setIsScrubbing(false);
    scrubRef.current = null;
    lastScrubSnapshotRef.current = null;
  }, [board, interactive, annotateMode, isPreviewLocked, isSetupMode]);

  const fxSuppressed = renderMode.suppressFx;

  useEffect(() => {
    const timers = fxTimersRef.current;
    return () => {
      for (const id of timers) window.clearTimeout(id);
      timers.clear();
    };
  }, []);

  // 监测常规单手落子与提子，驱动 60fps 落子弹簧微弹、钨丝金扩散波纹与提子消散残影
  useEffect(() => {
    const prev = prevBoardSnapshotRef.current;
    const nextColors = new Int8Array(renderBoard.color);
    prevBoardSnapshotRef.current = { board: renderBoard, colors: nextColors };

    if (!prev || fxSuppressed) {
      return;
    }

    const added: number[] = [];
    const removed: Array<{ pt: number; color: StoneNumColor }> = [];
    for (const p of POINTS) {
      const oldC = prev.colors[p] ?? 0;
      const newC = nextColors[p] ?? 0;
      if (oldC === EMPTY && (newC === BLACK || newC === WHITE)) {
        added.push(p);
      } else if ((oldC === BLACK || oldC === WHITE) && newC === EMPTY) {
        removed.push({ pt: p, color: oldC as StoneNumColor });
      }
    }

    if (added.length !== 1) return;
    const placedPt = added[0]!;
    const rippleId = ++fxIdRef.current;
    setPoppedStonePt(placedPt);
    setRipples((cur) => [...cur.slice(-3), { id: rippleId, pt: placedPt }]);

    const scheduleFxTimer = (fn: () => void, ms: number) => {
      const id = window.setTimeout(() => {
        fxTimersRef.current.delete(id);
        fn();
      }, ms);
      fxTimersRef.current.add(id);
    };

    scheduleFxTimer(() => {
      setRipples((cur) => cur.filter((r) => r.id !== rippleId));
    }, 1150);
    scheduleFxTimer(() => {
      setPoppedStonePt((cur) => (cur === placedPt ? null : cur));
    }, 280);

    if (removed.length > 0 && removed.length <= 24) {
      const batchId = ++fxIdRef.current;
      const batch = removed.map((r, i) => ({
        id: batchId * 100 + i,
        pt: r.pt,
        color: r.color,
      }));
      const batchIds = new Set(batch.map((b) => b.id));
      setVanishStones((cur) => [...cur, ...batch]);
      scheduleFxTimer(() => {
        setVanishStones((cur) => cur.filter((v) => !batchIds.has(v.id)));
      }, 360);
    }
  }, [renderBoard, fxSuppressed]);

  useEffect(() => {
    if (annotateMode || isPreviewLocked || !interactive || pendingPt === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setHoverPt(null);
        setPendingPt(null);
      } else if (e.key === 'Enter') {
        if (
          target instanceof Element &&
          (target.tagName === 'BUTTON' ||
            target.tagName === 'A' ||
            Boolean(target.closest('button, a, [role="button"]')))
        ) {
          return;
        }
        e.preventDefault();
        const ptToPlay = pendingPt;
        setHoverPt(null);
        setPendingPt(null);
        onPlayPoint(ptToPlay);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [annotateMode, isPreviewLocked, interactive, pendingPt, onPlayPoint]);

  const woodGrainPaths = useMemo(() => {
    let seed = 19;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const items: Array<{ d: string; opacity: number; width: number }> = [];
    for (let i = 0; i < 36; i++) {
      const y = rand() * VIEW_SIZE;
      const amp = 4 + rand() * 14;
      const w = 0.8 + rand() * 2.6;
      items.push({
        d: `M -8 ${y.toFixed(0)} C ${(VIEW_SIZE * 0.32).toFixed(0)} ${(y + amp).toFixed(0)}, ${(VIEW_SIZE * 0.68).toFixed(0)} ${(y - amp).toFixed(0)}, ${VIEW_SIZE + 8} ${(y + amp * 0.4).toFixed(0)}`,
        opacity: +(0.028 + rand() * 0.055).toFixed(3),
        width: +w.toFixed(1),
      });
    }
    return items;
  }, []);

  const libertyByHead = useMemo(() => {
    const map = new Map<number, number>();
    if (!showLiberties) return map;
    for (const p of POINTS) {
      const c = renderBoard.color[p];
      if (c !== BLACK && c !== WHITE) continue;
      const h = renderBoard.head[p]!;
      if (!map.has(h)) map.set(h, renderBoard.libCount(p));
    }
    return map;
  }, [renderBoard, showLiberties]);

  const demoOverlay = useMemo(() => {
    if (activeTactical || activePresentation || !demo) return { stones: [], highlights: [] };
    const bClone = renderBoard.clone();
    const stones: Array<{ p: number; color: StoneNumColor; step: number }> = [];
    const seen = new Set<number>();

    demo.moves.forEach((coord, idx) => {
      const p = coordToPt(coord);
      if (p === null || p === PASS) return;
      const mover = bClone.toPlay;
      if (bClone.color[p] === EMPTY && bClone.isLegal(p, mover)) {
        if (!seen.has(p) && renderBoard.color[p] === EMPTY) {
          seen.add(p);
          stones.push({ p, color: mover, step: idx + 1 });
        }
        bClone.play(p);
      }
    });

    const highlights = (demo.highlights ?? [])
      .map((h) => {
        const p = coordToPt(h.coord);
        if (p === null || p === PASS) return null;
        return { p, tone: h.tone, label: h.label };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    return { stones, highlights };
  }, [activeTactical, activePresentation, demo, renderBoard]);

  const hintPoint = useMemo(() => {
    if (!hintCoord) return null;
    const p = coordToPt(hintCoord);
    return p !== null && p !== PASS ? p : null;
  }, [hintCoord]);

  const spotlightPoint = useMemo(() => {
    if (!spotlightCoord) return null;
    const p = coordToPt(spotlightCoord);
    return p !== null && p !== PASS ? p : null;
  }, [spotlightCoord]);

  const drillPlayedPoint = useMemo(() => {
    if (!drillPlayedCoord) return null;
    const p = coordToPt(drillPlayedCoord);
    return p !== null && p !== PASS ? p : null;
  }, [drillPlayedCoord]);

  const drillTriedPoints = useMemo(() => {
    if (!drillTriedCoords || drillTriedCoords.length === 0) return [];
    const pts: number[] = [];
    for (const c of drillTriedCoords) {
      const p = coordToPt(c);
      if (p !== null && p !== PASS) pts.push(p);
    }
    return pts;
  }, [drillTriedCoords]);

  const selectionBounds = useMemo(() => {
    if (selectedPoints.length < 2) return null;
    let minX = N - 1;
    let maxX = 0;
    let minY = N - 1;
    let maxY = 0;
    for (const p of selectedPoints) {
      const x = ptX(p);
      const y = ptY(p);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    return {
      x: posX(minX) - CELL * 0.48,
      y: posY(minY) - CELL * 0.48,
      width: (maxX - minX) * CELL + CELL * 0.96,
      height: (maxY - minY) * CELL + CELL * 0.96,
    };
  }, [selectedPoints]);

  const clientToSvgCoords = (
    clientX: number,
    clientY: number,
    svgEl: SVGSVGElement,
  ): { svgX: number; svgY: number } | null => {
    // 优先使用四角锚点的真实屏幕投影求解 3×3 平面单应性逆矩阵，确保 2.5D 透视下全盘 361 点零偏移
    const c00 = corner00Ref.current;
    const c10 = corner10Ref.current;
    const c11 = corner11Ref.current;
    const c01 = corner01Ref.current;
    if (c00 && c10 && c11 && c01) {
      const r00 = c00.getBoundingClientRect();
      const r10 = c10.getBoundingClientRect();
      const r11 = c11.getBoundingClientRect();
      const r01 = c01.getBoundingClientRect();
      const uv = projectClientToUnitQuad19(
        clientX,
        clientY,
        { x: r00.left + r00.width / 2, y: r00.top + r00.height / 2 },
        { x: r10.left + r10.width / 2, y: r10.top + r10.height / 2 },
        { x: r11.left + r11.width / 2, y: r11.top + r11.height / 2 },
        { x: r01.left + r01.width / 2, y: r01.top + r01.height / 2 },
      );
      if (uv) {
        return {
          svgX: MARGIN + uv.u * (VIEW_SIZE - 2 * MARGIN),
          svgY: MARGIN + uv.v * (VIEW_SIZE - 2 * MARGIN),
        };
      }
    }
    // 无真实布局（如测试环境退化）时回退至 SVG 逆矩阵 / bounding rect
    if (typeof svgEl.createSVGPoint === 'function' && typeof svgEl.getScreenCTM === 'function') {
      const ctm = svgEl.getScreenCTM();
      if (ctm) {
        try {
          const svgPt = svgEl.createSVGPoint();
          svgPt.x = clientX;
          svgPt.y = clientY;
          const local = svgPt.matrixTransform(ctm.inverse());
          if (Number.isFinite(local.x) && Number.isFinite(local.y)) {
            return { svgX: local.x, svgY: local.y };
          }
        } catch {
          // 矩阵不可逆时回退 bounding rect
        }
      }
    }
    const rect = svgEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      svgX: ((clientX - rect.left) / rect.width) * VIEW_SIZE,
      svgY: ((clientY - rect.top) / rect.height) * VIEW_SIZE,
    };
  };

  const pointerToSample = (e: React.PointerEvent<SVGSVGElement>): StrokeSample => {
    const coords = clientToSvgCoords(e.clientX, e.clientY, e.currentTarget) ?? {
      svgX: VIEW_SIZE / 2,
      svgY: VIEW_SIZE / 2,
    };
    return {
      svgX: coords.svgX,
      svgY: coords.svgY,
      gx: (coords.svgX - MARGIN) / CELL,
      gy: (coords.svgY - MARGIN) / CELL,
    };
  };

  const clientToBoardPoint = (
    clientX: number,
    clientY: number,
    svgEl: SVGSVGElement,
    maxDist = 0.62,
  ): number | null => {
    const coords = clientToSvgCoords(clientX, clientY, svgEl);
    if (!coords) return null;
    return snapGridFloatToBoardPoint19(
      (coords.svgX - MARGIN) / CELL,
      (coords.svgY - MARGIN) / CELL,
      maxDist,
    );
  };

  const eventToBoardPoint = (e: React.MouseEvent<SVGSVGElement>): number | null => {
    return clientToBoardPoint(e.clientX, e.clientY, e.currentTarget, 0.62);
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.pointerType !== 'mouse') {
      setHoverPt(null);
    }
    if (annotateMode) {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore synthetic pointer events
      }
      activePointerIdRef.current = e.pointerId;
      const first = pointerToSample(e);
      strokeRef.current = [first];
      setLiveStroke([first]);
      setPendingPt(null);
      return;
    }

    if (!confirmTap || !interactive || isPreviewLocked || isSetupMode) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const p = clientToBoardPoint(e.clientX, e.clientY, e.currentTarget, 0.62);
    scrubRef.current = {
      pointerId: e.pointerId,
      startPt: p,
      initialPendingPt: pendingPt,
      movedToOtherPt: false,
    };
    if (p !== null && board.color[p] === EMPTY && board.isLegal(p) && p !== pendingPt) {
      setPendingPt(p);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (annotateMode) {
      if (activePointerIdRef.current !== e.pointerId) return;
      e.preventDefault();
      const cur = pointerToSample(e);
      const prev = strokeRef.current[strokeRef.current.length - 1];
      if (prev && Math.hypot(cur.svgX - prev.svgX, cur.svgY - prev.svgY) < 4.5) return;
      const next = [...strokeRef.current, cur];
      strokeRef.current = next;
      setLiveStroke(next);
      return;
    }

    const scrub = scrubRef.current;
    if (scrub && scrub.pointerId === e.pointerId) {
      const p = clientToBoardPoint(e.clientX, e.clientY, e.currentTarget, 0.72);
      if (p !== null && board.color[p] === EMPTY && board.isLegal(p)) {
        if (p !== scrub.startPt) {
          scrub.movedToOtherPt = true;
          setIsScrubbing(true);
        }
        setPendingPt(p);
      }
      return;
    }

    if (
      shouldUpdateBoardHover({
        pointerType: e.pointerType,
        annotateMode,
        interactive,
        isPreviewLocked,
      })
    ) {
      setHoverPt(clientToBoardPoint(e.clientX, e.clientY, e.currentTarget, 0.62));
    }
  };

  const handlePointerFinish = (e: React.PointerEvent<SVGSVGElement>, cancelled: boolean) => {
    if (cancelled) {
      setHoverPt(null);
    }
    if (annotateMode) {
      finishAnnotateStroke(e, cancelled);
      return;
    }
    const scrub = scrubRef.current;
    if (!scrub || scrub.pointerId !== e.pointerId) return;
    if (!cancelled) {
      lastScrubSnapshotRef.current = {
        initialPendingPt: scrub.initialPendingPt,
        movedToOtherPt: scrub.movedToOtherPt,
        at: performance.now(),
      };
    } else {
      lastScrubSnapshotRef.current = null;
    }
    scrubRef.current = null;
    setIsScrubbing(false);
  };

  const finishAnnotateStroke = (e: React.PointerEvent<SVGSVGElement>, cancelled: boolean) => {
    if (!annotateMode) return;
    if (activePointerIdRef.current !== e.pointerId) return;
    activePointerIdRef.current = null;
    const samples = strokeRef.current;
    strokeRef.current = [];
    setLiveStroke([]);
    if (cancelled || samples.length === 0 || !onChangeSelectedPoints) return;

    const resolved = resolveStrokeToPoints19(samples, renderBoard);
    if (resolved.mode === 'tap') {
      const p = resolved.points[0];
      if (p === undefined) return;
      const exists = selectedPoints.includes(p);
      const next = exists
        ? selectedPoints.filter((x) => x !== p)
        : [...selectedPoints.slice(-35), p];
      onChangeSelectedPoints(next);
      return;
    }

    if (resolved.points.length > 0) {
      onChangeSelectedPoints(resolved.points);
    }
  };

  const handleCommitTacticalHintPoint = (clickedPt: number) => {
    if (confirmTap) {
      const snap = lastScrubSnapshotRef.current;
      lastScrubSnapshotRef.current = null;
      const useSnap = snap !== null && performance.now() - snap.at < 500;
      const prevPending = useSnap ? snap.initialPendingPt : pendingPt;
      const movedToOtherPt = useSnap ? snap.movedToOtherPt : false;
      if (!movedToOtherPt && prevPending === clickedPt) {
        setPendingPt(null);
        if (onCommitTacticalMove) onCommitTacticalMove(clickedPt);
        else onPlayPoint(clickedPt);
      } else {
        setPendingPt(clickedPt);
      }
      return;
    }
    setPendingPt(null);
    if (onCommitTacticalMove) onCommitTacticalMove(clickedPt);
    else onPlayPoint(clickedPt);
  };

  const handleBoardClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (scoringView) {
      if (scoringView.interactiveDeadToggle && onToggleDeadStoneChain) {
        const clickedPt = eventToBoardPoint(e);
        if (
          clickedPt !== null &&
          (renderBoard.color[clickedPt] === BLACK || renderBoard.color[clickedPt] === WHITE)
        ) {
          onToggleDeadStoneChain(clickedPt);
        }
      }
      return;
    }
    if (territoryView) {
      onDismissTerritoryView?.();
      return;
    }
    if (activeTactical) {
      const action = resolveTacticalBoardClickAction({
        source: activeTactical.model.source,
        activeOption: activeTactical.activeOption,
        inactiveOptions: activeTactical.inactiveOptions,
        clickedPt: eventToBoardPoint(e),
        canAdoptMistakeBest: Boolean(onUndoAndPlayBest),
      });
      if (action.type === 'select_option') {
        setHoverPt(null);
        setPendingPt(null);
        onSelectTacticalOption?.(action.optionId);
        return;
      }
      if (action.type === 'commit_hint') {
        setHoverPt(null);
        handleCommitTacticalHintPoint(action.pt);
        return;
      }
      if (action.type === 'adopt_best') {
        setHoverPt(null);
        setPendingPt(null);
        onUndoAndPlayBest?.(action.pt);
        return;
      }
      if (action.type === 'dismiss') {
        setHoverPt(null);
        setPendingPt(null);
        onDismissTacticalOverlay?.();
        return;
      }
      if (action.type === 'noop') {
        return;
      }
    }
    if (activePresentation) {
      const clickedPt = eventToBoardPoint(e);
      if (clickedPt !== null) {
        const hitStep = activePresentation.playedFrames.find((f) => f.pt === clickedPt);
        if (hitStep && onSelectPresentationStep) {
          onSelectPresentationStep(hitStep.step);
          return;
        }
        if (
          activePresentation.branch.compareMarker &&
          activePresentation.branch.compareMarker.pt === clickedPt &&
          onTogglePresentationBranch
        ) {
          onTogglePresentationBranch();
          return;
        }
      }
      return;
    }
    if (isLegacyHistoricalPreview && onExitDemoPreview) {
      onExitDemoPreview();
      return;
    }
    if (annotateMode || !interactive) return;
    const p = eventToBoardPoint(e);
    if (p === null) {
      setPendingPt(null);
      return;
    }
    if (isSetupMode) {
      onPlayPoint(p);
      return;
    }
    if (board.color[p] !== EMPTY || !board.isLegal(p)) {
      setPendingPt(null);
      return;
    }
    if (confirmTap) {
      const snap = lastScrubSnapshotRef.current;
      lastScrubSnapshotRef.current = null;
      const useSnap = snap !== null && performance.now() - snap.at < 500;
      const prevPending = useSnap ? snap.initialPendingPt : pendingPt;
      const movedToOtherPt = useSnap ? snap.movedToOtherPt : false;
      if (!movedToOtherPt && prevPending === p) {
        setPendingPt(null);
        onPlayPoint(p);
      } else {
        setPendingPt(p);
      }
      return;
    }
    onPlayPoint(p);
  };

  const activePreviewPt = annotateMode || isPreviewLocked ? null : (pendingPt ?? hoverPt);
  const axisHighlightPt =
    spotlightPoint ??
    (activeTactical
      ? activeTactical.activeOption.anchorPt
      : activePresentation
        ? activePresentation.activeFrame.pt
        : activePreviewPt);
  const livePointsAttr = liveStroke.map((s) => `${s.svgX.toFixed(1)},${s.svgY.toFixed(1)}`).join(' ');

  const isNight = themeMode === 'night';
  const tiltActive =
    perspectiveMode === 'tilt' && !annotateMode && !isSetupMode && !scoringView && !territoryView;

  return (
    <div className="relative flex min-h-0 w-full flex-1 items-center justify-center select-none lg:[container-type:size]">
      {/* 2.5D 高拟物厚榧木棋桌底座（进入圈选/摆子/点目时平滑回归正俯视） */}
      <div
        data-tilt={tiltActive ? 'true' : 'false'}
        className={[
          'go-board-pedestal relative flex w-full max-w-[min(82dvh,740px)] items-center justify-center lg:max-w-none',
          tiltActive
            ? 'lg:w-[min(calc(100cqw-12px),calc(100cqh-20px),920px)]'
            : 'lg:w-[min(calc(100cqw-12px),calc(100cqh-14px),920px)]',
        ].join(' ')}
      >
        {/* 旧式无播放器静态历史回放提示浮条 */}
        {!annotateMode && !activePresentation && isLegacyHistoricalPreview && onExitDemoPreview && (
          <button
            type="button"
            onClick={onExitDemoPreview}
            className="absolute top-3 left-1/2 z-10 flex min-h-9 w-max max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-2 rounded-full bg-stone-900/90 px-4 py-1.5 text-sm font-medium text-white shadow-lg backdrop-blur transition hover:bg-stone-800"
          >
            <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-400" />
            <span className="truncate">
              {t('game.replayMoveBar', { n: renderBoard.moveCount })}
            </span>
            <span className="shrink-0 whitespace-nowrap rounded-full bg-white/15 px-2.5 py-1 text-xs font-semibold">
              {t('game.backToCurrent')}
            </span>
          </button>
        )}

        {/* 自由摆子模式顶部轻浮条 */}
        {!annotateMode && isSetupMode && (
          <div className="pointer-events-none absolute top-3 left-1/2 z-20 flex min-h-9 w-max max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-2 rounded-full bg-stone-900/88 px-4 py-1 text-sm font-medium text-amber-100 shadow-lg ring-1 ring-amber-400/30 backdrop-blur">
            <span className="h-2 w-2 shrink-0 rounded-full bg-amber-400" />
            <span className="truncate">{t('game.setupHint')}</span>
          </div>
        )}

        {/* 圈选模式顶部轻浮条（iPad 单手友好） */}
        {annotateMode && (
          <div className="absolute top-3 left-1/2 z-20 flex min-h-10 w-max max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-2 rounded-full bg-sky-950/90 px-4 py-1 text-sm font-medium text-white shadow-lg ring-1 ring-sky-400/35 backdrop-blur">
            <span className="h-2 w-2 shrink-0 rounded-full bg-sky-400" />
            <span className="truncate">{t('game.annotateHint')}</span>
            {selectedPoints.length > 0 && onChangeSelectedPoints && (
              <button
                type="button"
                onClick={(ev) => {
                  ev.stopPropagation();
                  onChangeSelectedPoints([]);
                }}
                className="relative inline-flex min-h-8 shrink-0 items-center whitespace-nowrap rounded-full bg-white/15 px-3 text-xs font-semibold hover:bg-white/25"
              >
                <TouchTarget axis="vertical" />
                {t('game.setupClear')}
              </button>
            )}
            {onExitAnnotateMode && (
              <button
                type="button"
                onClick={(ev) => {
                  ev.stopPropagation();
                  onExitAnnotateMode();
                }}
                className="relative inline-flex min-h-8 shrink-0 items-center whitespace-nowrap rounded-full bg-sky-500 px-3 text-xs font-semibold text-white hover:bg-sky-400"
              >
                <TouchTarget axis="vertical" />
                {t('game.annotateDone')}
              </button>
            )}
          </div>
        )}

        <div className="go-board-slab w-full">
        <svg
          viewBox={`0 0 ${VIEW_SIZE} ${VIEW_SIZE}`}
          style={annotateMode ? { touchAction: 'none' } : undefined}
          className={[
            'block aspect-square w-full rounded-2xl ring-1 transition-shadow',
            annotateMode ? 'cursor-crosshair ring-2 ring-sky-400' : 'ring-amber-950/25',
          ].join(' ')}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerLeave={() => setHoverPt(null)}
          onPointerUp={(e) => handlePointerFinish(e, false)}
          onPointerCancel={(e) => handlePointerFinish(e, true)}
          onClick={handleBoardClick}
          role="application"
          aria-label={t('game.boardAria')}
        >
          <BoardStaticGridLayer isNight={isNight} woodGrainPaths={woodGrainPaths} />

          {/* 四角常驻几何锚点（用于 2.5D 透视下求解平面单应性逆矩阵，零视觉干扰） */}
          <g pointerEvents="none" aria-hidden="true">
            <circle ref={corner00Ref} cx={MARGIN} cy={MARGIN} r="0.25" fill="transparent" />
            <circle ref={corner10Ref} cx={VIEW_SIZE - MARGIN} cy={MARGIN} r="0.25" fill="transparent" />
            <circle ref={corner11Ref} cx={VIEW_SIZE - MARGIN} cy={VIEW_SIZE - MARGIN} r="0.25" fill="transparent" />
            <circle ref={corner01Ref} cx={MARGIN} cy={VIEW_SIZE - MARGIN} r="0.25" fill="transparent" />
          </g>

          {/* 九星位 */}
          <g fill="#35220d">
            {STAR_POINTS_19.map(([sx, sy]) => (
              <circle key={`${sx}-${sy}`} cx={posX(sx)} cy={posY(sy)} r="4.6" />
            ))}
          </g>

          {/* 四边标准坐标 */}
          <g
            fill="#5c4020"
            fontSize="15.5"
            fontWeight="600"
            fontFamily="ui-sans-serif, system-ui, sans-serif"
            textAnchor="middle"
            dominantBaseline="central"
            pointerEvents="none"
          >
            {Array.from({ length: N }, (_, i) => {
              const c = MARGIN + i * CELL;
              const activeCol = axisHighlightPt !== null && ptX(axisHighlightPt) === i;
              const activeRow = axisHighlightPt !== null && ptY(axisHighlightPt) === i;
              return (
                <React.Fragment key={i}>
                  <text
                    x={c}
                    y={MARGIN * 0.42}
                    fill={activeCol ? '#b45309' : undefined}
                    fontWeight={activeCol ? '800' : undefined}
                  >
                    {COLS_19[i]}
                  </text>
                  <text
                    x={c}
                    y={VIEW_SIZE - MARGIN * 0.42}
                    fill={activeCol ? '#b45309' : undefined}
                    fontWeight={activeCol ? '800' : undefined}
                  >
                    {COLS_19[i]}
                  </text>
                  <text
                    x={MARGIN * 0.42}
                    y={c}
                    fill={activeRow ? '#b45309' : undefined}
                    fontWeight={activeRow ? '800' : undefined}
                  >
                    {N - i}
                  </text>
                  <text
                    x={VIEW_SIZE - MARGIN * 0.42}
                    y={c}
                    fill={activeRow ? '#b45309' : undefined}
                    fontWeight={activeRow ? '800' : undefined}
                  >
                    {N - i}
                  </text>
                </React.Fragment>
              );
            })}
          </g>

          {/* 评语坐标悬停十字导引线 */}
          {spotlightPoint !== null && (
            <g stroke="#d97706" strokeOpacity="0.65" strokeWidth="2.4" strokeDasharray="7 5" pointerEvents="none">
              <line
                x1={MARGIN}
                y1={posY(ptY(spotlightPoint))}
                x2={VIEW_SIZE - MARGIN}
                y2={posY(ptY(spotlightPoint))}
              />
              <line
                x1={posX(ptX(spotlightPoint))}
                y1={MARGIN}
                x2={posX(ptX(spotlightPoint))}
                y2={VIEW_SIZE - MARGIN}
              />
            </g>
          )}

          {/* 用户手指圈选区域底色衬垫 */}
          {selectedPoints.length > 0 && (
            <g pointerEvents="none">
              {selectionBounds && selectedPoints.length > 4 && (
                <rect
                  x={selectionBounds.x}
                  y={selectionBounds.y}
                  width={selectionBounds.width}
                  height={selectionBounds.height}
                  rx="16"
                  fill="#0ea5e9"
                  fillOpacity="0.08"
                  stroke="#0284c7"
                  strokeWidth="2.4"
                  strokeDasharray="8 6"
                />
              )}
              {selectedPoints.map((p) => (
                <rect
                  key={`sel-pad-${p}`}
                  x={posX(ptX(p)) - CELL * 0.44}
                  y={posY(ptY(p)) - CELL * 0.44}
                  width={CELL * 0.88}
                  height={CELL * 0.88}
                  rx="11"
                  fill="#0ea5e9"
                  fillOpacity="0.22"
                  stroke="#0284c7"
                  strokeOpacity="0.55"
                  strokeWidth="1.8"
                />
              ))}
            </g>
          )}

          {/* 二段确认落子十字准星 */}
          {!annotateMode && pendingPt !== null && (
            <g stroke="#0284c7" strokeWidth="1.8" strokeDasharray="5 4" pointerEvents="none">
              <line
                x1={MARGIN}
                y1={posY(ptY(pendingPt))}
                x2={VIEW_SIZE - MARGIN}
                y2={posY(ptY(pendingPt))}
              />
              <line
                x1={posX(ptX(pendingPt))}
                y1={MARGIN}
                x2={posX(ptX(pendingPt))}
                y2={VIEW_SIZE - MARGIN}
              />
            </g>
          )}

          {/* 错题试改满 3 遍解锁的九宫方向提示柔和引导框（宽范围提示区域，不泄露具体落点） */}
          {!activeTactical && !activePresentation && !scoringView && !territoryView && directionZone && (() => {
            const pad = CELL * 0.32;
            const x = posX(directionZone.x0) - pad;
            const y = posY(directionZone.y0) - pad;
            const w = (directionZone.x1 - directionZone.x0) * CELL + pad * 2;
            const h = (directionZone.y1 - directionZone.y0) * CELL + pad * 2;
            const corner = 24;
            return (
              <g pointerEvents="none" aria-hidden="true">
                <rect
                  x={x}
                  y={y}
                  width={w}
                  height={h}
                  rx="20"
                  fill="#f59e0b"
                  fillOpacity="0.09"
                  stroke="#d97706"
                  strokeOpacity="0.62"
                  strokeWidth="3"
                  strokeDasharray="12 8"
                />
                <path
                  d={`M ${x} ${y + corner} L ${x} ${y} L ${x + corner} ${y} M ${x + w - corner} ${y} L ${x + w} ${y} L ${x + w} ${y + corner} M ${x + w} ${y + h - corner} L ${x + w} ${y + h} L ${x + w - corner} ${y + h} M ${x + corner} ${y + h} L ${x} ${y + h} L ${x} ${y + h - corner}`}
                  fill="none"
                  stroke="#b45309"
                  strokeOpacity="0.88"
                  strokeWidth="4.2"
                  strokeLinecap="round"
                />
              </g>
            );
          })()}

          {/* 顶部暖灯聚光柔和蒙版 */}
          <rect
            width={VIEW_SIZE}
            height={VIEW_SIZE}
            rx="18"
            fill="url(#overheadLampGlow)"
            pointerEvents="none"
          />

          {/* 提子收缩消散残影 */}
          {vanishStones.map((vs) => (
            <circle
              key={`van-${vs.id}`}
              cx={posX(ptX(vs.pt))}
              cy={posY(ptY(vs.pt))}
              r={STONE_R}
              fill={vs.color === BLACK ? 'url(#blackStoneGrad)' : 'url(#whiteStoneGrad)'}
              className="go-stone-vanish"
            />
          ))}

          {/* 盘面棋子（点目或形势判断下被判定为死子的棋子自动半透明化，方便直观核对领地归属） */}
          <g filter="url(#stoneShadow)">
            {POINTS.map((p) => {
              const c = renderBoard.color[p];
              if (c !== BLACK && c !== WHITE) return null;
              const isDead = Boolean(
                scoringView?.deadStones.has(p) ||
                  (!scoringView && territoryView?.deadStones.has(p)) ||
                  activeTactical?.capturedSet.has(p),
              );
              const cx = posX(ptX(p));
              const cy = posY(ptY(p));
              const isPop = poppedStonePt === p;
              return (
                <g key={p} className={isPop ? 'go-stone-pop' : undefined}>
                  <circle
                    cx={cx}
                    cy={cy}
                    r={STONE_R}
                    opacity={isDead ? 0.34 : 1}
                    className={scoringView?.interactiveDeadToggle ? 'cursor-pointer' : undefined}
                    fill={c === BLACK ? 'url(#blackStoneGrad)' : 'url(#whiteStoneGrad)'}
                  />
                  {isNight && c === BLACK && !isDead && (
                    <ellipse
                      cx={cx - STONE_R * 0.28}
                      cy={cy - STONE_R * 0.33}
                      rx={STONE_R * 0.26}
                      ry={STONE_R * 0.13}
                      fill="#ffebc4"
                      opacity="0.2"
                      pointerEvents="none"
                    />
                  )}
                </g>
              );
            })}
          </g>

          {/* 实时形势判断模式下的逐点归属领地方块（方块大小随归属确信度自适应缩放） */}
          {!scoringView && territoryView && (
            <g pointerEvents="none">
              {POINTS.map((p, idx) => {
                const own = territoryView.blackOwnership[idx] ?? 0;
                const absOwn = Math.abs(own);
                if (absOwn < 0.24) return null;
                const c = renderBoard.color[p];
                const isDead = territoryView.deadStones.has(p);
                if (c !== EMPTY && !isDead) return null;

                const cx = posX(ptX(p));
                const cy = posY(ptY(p));
                const strength = Math.min(1, (absOwn - 0.2) / 0.72);
                const size = +(7.6 + strength * 7.4).toFixed(1);
                const half = +(size / 2).toFixed(2);
                const isBlack = own > 0;
                return (
                  <rect
                    key={`tj-${p}`}
                    x={cx - half}
                    y={cy - half}
                    width={size}
                    height={size}
                    rx={size >= 11 ? 3 : 2.2}
                    fill={isBlack ? '#111827' : '#ffffff'}
                    fillOpacity={+(0.56 + strength * 0.36).toFixed(2)}
                    stroke={isBlack ? '#ffffff' : '#1c1917'}
                    strokeOpacity={+(0.48 + strength * 0.42).toFixed(2)}
                    strokeWidth={1.45}
                  />
                );
              })}
            </g>
          )}

          {/* 点目数子模式下的黑白领地方块与死子叉号标记 */}
          {scoringView && (
            <g pointerEvents="none">
              {POINTS.map((p) => {
                const ow = scoringView.owner[p];
                const c = renderBoard.color[p];
                const isDead = scoringView.deadStones.has(p);
                const cx = posX(ptX(p));
                const cy = posY(ptY(p));
                const showTerritoryMark =
                  (ow === BLACK || ow === WHITE) && (c === EMPTY || isDead);
                return (
                  <React.Fragment key={`sc-${p}`}>
                    {isDead && (
                      <path
                        d={`M ${cx - 8} ${cy - 8} L ${cx + 8} ${cy + 8} M ${cx + 8} ${cy - 8} L ${cx - 8} ${cy + 8}`}
                        stroke="#dc2626"
                        strokeWidth="3"
                        strokeLinecap="round"
                      />
                    )}
                    {showTerritoryMark && (
                      <rect
                        x={cx - 6.5}
                        y={cy - 6.5}
                        width={13}
                        height={13}
                        rx={3}
                        fill={ow === BLACK ? '#111827' : '#ffffff'}
                        stroke={ow === BLACK ? '#ffffff' : '#1c1917'}
                        strokeOpacity={0.88}
                        strokeWidth={1.5}
                      />
                    )}
                  </React.Fragment>
                );
              })}
            </g>
          )}

          {/* 最新落子标记、手数与气数预警（手数在气数、推演、点目等各类数字标注出现时隐藏，避免叠字） */}
          <g pointerEvents="none">
            {POINTS.map((p) => {
              const c = renderBoard.color[p];
              if (c !== BLACK && c !== WHITE) return null;
              const cx = posX(ptX(p));
              const cy = posY(ptY(p));
              const isLast = p === effectiveLastMove;
              const libs = showLiberties ? libertyByHead.get(renderBoard.head[p]!) : undefined;
              const showLibertyNum = libs !== undefined && libs <= 3;
              const moveNum = visibleMoveNumbers?.get(p);
              const markerColor =
                c === WHITE ? '#cf3a3a' : isNight ? '#f05d54' : '#e04840';

              return (
                <React.Fragment key={p}>
                  {isLast && moveNum === undefined && (
                    <g data-last-move-marker="true">
                      {!showLibertyNum ? (
                        <circle cx={cx} cy={cy} r="6" fill={markerColor} />
                      ) : (
                        <circle
                          cx={cx}
                          cy={cy}
                          r={libs === 1 ? STONE_R + 4.4 : STONE_R + 1.5}
                          fill="none"
                          stroke={markerColor}
                          strokeWidth="1.8"
                          strokeOpacity="0.62"
                        />
                      )}
                    </g>
                  )}
                  {moveNum !== undefined && (
                    <text
                      data-move-number={moveNum}
                      x={cx}
                      y={cy + 1}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fontFamily="ui-sans-serif, system-ui, sans-serif"
                      fontSize={moveNum >= 100 ? 15.5 : 18}
                      fontWeight="600"
                      letterSpacing={moveNum >= 100 ? -0.6 : 0}
                      style={{ fontVariantNumeric: 'tabular-nums' }}
                      fill={isLast ? markerColor : c === BLACK ? '#f5f5f4' : '#1c1917'}
                    >
                      {moveNum}
                    </text>
                  )}
                  {showLibertyNum && (
                    <text
                      x={cx}
                      y={cy + 1}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fontSize="17"
                      fontWeight="700"
                      fill={libs === 1 ? '#ef4444' : libs === 2 ? '#f59e0b' : c === BLACK ? '#e7e5e4' : '#292524'}
                    >
                      {libs}
                    </text>
                  )}
                  {libs === 1 && (
                    <circle
                      cx={cx}
                      cy={cy}
                      r={STONE_R + 1.5}
                      fill="none"
                      stroke="#ef4444"
                      strokeWidth="2.6"
                      strokeDasharray="6 4"
                    />
                  )}
                </React.Fragment>
              );
            })}
          </g>

          {/* 落子高对比双层扩散波纹（置顶于棋子之上，牵引视线快速锁定最新落点；标注/推演模式下隐藏避免遮挡） */}
          {!scoringView && !territoryView && !activeTactical && !activePresentation && ripples.length > 0 && (
            <g pointerEvents="none">
              {ripples.map((r) => (
                <g
                  key={`rip-${r.id}`}
                  transform={`translate(${posX(ptX(r.pt))} ${posY(ptY(r.pt))})`}
                >
                  <circle cx={0} cy={0} r={STONE_R} className="go-impact-ripple" />
                  <circle
                    cx={0}
                    cy={0}
                    r={STONE_R}
                    className="go-impact-ripple go-impact-ripple-secondary"
                  />
                </g>
              ))}
            </g>
          )}

          {/* 棋盘内生闪烁推荐与 1..5 静态数字变化模拟层（免动画一眼看清局部定型、提子与分支切换） */}
          {activeTactical && (() => {
            const { activeOption, inactiveOptions, capturedSet, atariSet, highlightedStep } =
              activeTactical;
            const steps = activeOption.steps;
            const firstStep = steps[0];
            const accentColor =
              activeOption.tone === 'good'
                ? '#10b981'
                : activeOption.tone === 'bad'
                  ? '#f43f5e'
                  : '#f59e0b';
            const badgeBg =
              activeOption.tone === 'good'
                ? '#047857'
                : activeOption.tone === 'bad'
                  ? '#be123c'
                  : '#b45309';

            // 聚合同一交叉点的多步手顺（如劫争或填补复落显示 1/4）
            const groupedByPt = new Map<
              number,
              {
                pt: number;
                color: StoneNumColor;
                stepNums: number[];
                isFirst: boolean;
                isHighlighted: boolean;
              }
            >();
            for (const s of steps) {
              const prevGroup = groupedByPt.get(s.pt);
              if (prevGroup) {
                prevGroup.stepNums.push(s.step);
                if (highlightedStep === s.step) prevGroup.isHighlighted = true;
              } else {
                groupedByPt.set(s.pt, {
                  pt: s.pt,
                  color: s.color,
                  stepNums: [s.step],
                  isFirst: s.step === 1,
                  isHighlighted: highlightedStep === s.step,
                });
              }
            }

            const inactiveAnchorPts = new Set(inactiveOptions.map((o) => o.anchorPt));
            const isOccupiedAt = (gx: number, gy: number) => {
              if (gx < 0 || gx >= N || gy < 0 || gy >= N) return true;
              const q = pt(gx, gy);
              return (
                renderBoard.color[q] !== EMPTY ||
                groupedByPt.has(q) ||
                inactiveAnchorPts.has(q)
              );
            };

            const canAdoptMistakeBestOnBoard = Boolean(
              activeTactical.model.source === 'mistake_alert' &&
                activeOption.id === 'best' &&
                onUndoAndPlayBest,
            );
            const canClickFirstAnchorOnBoard = Boolean(
              canAdoptMistakeBestOnBoard ||
                (activeTactical.model.source === 'hint' && activeOption.canCommitMove),
            );
            const firstAnchorInteractiveProps = canClickFirstAnchorOnBoard
              ? {
                  className: 'cursor-pointer',
                  pointerEvents: 'auto' as const,
                  'data-tactical-commit-target': 'true',
                  onPointerDown: (ev: React.PointerEvent<SVGGElement>) => {
                    ev.stopPropagation();
                    scrubRef.current = null;
                    lastScrubSnapshotRef.current = null;
                  },
                  onClick: (ev: React.MouseEvent<SVGGElement>) => {
                    ev.stopPropagation();
                    setHoverPt(null);
                    if (canAdoptMistakeBestOnBoard) {
                      setPendingPt(null);
                      onUndoAndPlayBest?.(activeOption.anchorPt);
                    } else {
                      handleCommitTacticalHintPoint(activeOption.anchorPt);
                    }
                  },
                }
              : {};

            return (
              <g pointerEvents="none">
                {/* 1. 静态变化 1..5 内被提掉的原盘面棋子红叉标记 */}
                {[...capturedSet].map((capPt) => {
                  const cx = posX(ptX(capPt));
                  const cy = posY(ptY(capPt));
                  return (
                    <g key={`tac-cap-${capPt}`}>
                      <circle
                        cx={cx}
                        cy={cy}
                        r={STONE_R * 0.72}
                        fill="#f43f5e"
                        fillOpacity="0.22"
                        stroke="#e11d48"
                        strokeWidth="2.4"
                        strokeDasharray="5 3"
                      />
                      <path
                        d={`M ${cx - 6.5} ${cy - 6.5} L ${cx + 6.5} ${cy + 6.5} M ${cx + 6.5} ${cy - 6.5} L ${cx - 6.5} ${cy + 6.5}`}
                        stroke="#e11d48"
                        strokeWidth="2.8"
                        strokeLinecap="round"
                      />
                    </g>
                  );
                })}

                {/* 2. 模拟结束时处于打吃（1口气）的敌子虚线警报环 */}
                {[...atariSet].map((atPt) => (
                  <circle
                    key={`tac-at-${atPt}`}
                    cx={posX(ptX(atPt))}
                    cy={posY(ptY(atPt))}
                    r={STONE_R + 2.5}
                    fill="none"
                    stroke="#f43f5e"
                    strokeWidth="3"
                    strokeDasharray="6 4"
                  />
                ))}

                {/* 3. 相邻大跨度脱先步之间的轻盈视线牵引虚线 */}
                {steps.slice(1).map((s, idx) => {
                  const prevStep = steps[idx]!;
                  const sx = posX(ptX(prevStep.pt));
                  const sy = posY(ptY(prevStep.pt));
                  const tx = posX(ptX(s.pt));
                  const ty = posY(ptY(s.pt));
                  const dist = Math.hypot(tx - sx, ty - sy);
                  if (dist <= CELL * 2.2) return null;
                  const ux = (tx - sx) / dist;
                  const uy = (ty - sy) / dist;
                  return (
                    <line
                      key={`tac-line-${s.step}`}
                      x1={sx + ux * (STONE_R + 3)}
                      y1={sy + uy * (STONE_R + 3)}
                      x2={tx - ux * (STONE_R + 3)}
                      y2={ty - uy * (STONE_R + 3)}
                      stroke={accentColor}
                      strokeOpacity="0.48"
                      strokeWidth="2.2"
                      strokeDasharray="6 5"
                      strokeLinecap="round"
                    />
                  );
                })}

                {/* 4. 静态铺开的 1..5 编号模拟棋子（半透明立体云子） */}
                {[...groupedByPt.values()].map((g) => {
                  const cx = posX(ptX(g.pt));
                  const cy = posY(ptY(g.pt));
                  const isBlack = g.color === BLACK;
                  const label = g.stepNums.join('/');
                  const isMulti = g.stepNums.length > 1;
                  return (
                    <g key={`tac-stone-${g.pt}`} {...(g.isFirst ? firstAnchorInteractiveProps : {})}>
                      {g.isFirst && (
                        <>
                          <circle
                            cx={cx}
                            cy={cy}
                            r={STONE_R + 7}
                            fill="none"
                            stroke={accentColor}
                            strokeWidth="3.8"
                            className="go-beacon-pulse"
                          />
                          <circle
                            cx={cx}
                            cy={cy}
                            r={STONE_R + 3.2}
                            fill="none"
                            stroke={accentColor}
                            strokeWidth="4.2"
                            className="go-beacon-core"
                          />
                        </>
                      )}
                      {g.isHighlighted && (
                        <circle
                          cx={cx}
                          cy={cy}
                          r={STONE_R + 6}
                          fill="#ffb454"
                          fillOpacity="0.18"
                          stroke="#ffb454"
                          strokeWidth="4"
                        />
                      )}
                      <circle
                        cx={cx}
                        cy={cy}
                        r={STONE_R}
                        fill={isBlack ? 'url(#blackStoneGrad)' : 'url(#whiteStoneGrad)'}
                        fillOpacity={g.isFirst ? 0.96 : 0.88}
                        stroke={g.isFirst ? accentColor : isBlack ? 'rgba(255,255,255,0.28)' : 'rgba(28,25,23,0.24)'}
                        strokeWidth={g.isFirst ? 2.6 : 1.5}
                        filter="url(#stoneShadow)"
                      />
                      <text
                        x={cx}
                        y={cy + 0.8}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fontSize={isMulti ? '14.5' : g.isFirst ? '21' : '19'}
                        fontWeight="800"
                        fontFamily="ui-sans-serif, system-ui, sans-serif"
                        fill={isBlack ? '#ffffff' : '#111827'}
                      >
                        {label}
                      </text>
                    </g>
                  );
                })}

                {/* 5. 当前激活第 1 手的战术胶囊角标 */}
                {firstStep && (() => {
                  const gx = ptX(firstStep.pt);
                  const gy = ptY(firstStep.pt);
                  const cx = posX(gx);
                  const cy = posY(gy);
                  const badgeText =
                    activeOption.tag === 'A'
                      ? t('fallbackCoach.hlBest')
                      : activeOption.tag === 'B' || activeOption.tag === 'C'
                        ? activeOption.tag
                        : activeOption.tag === '正'
                          ? t('tactical.sealSolution')
                          : t('fallbackCoach.hlActual');
                  const pillW = badgeText.length >= 3 ? 62 : 48;
                  const pillH = 22;
                  const topFree = gy > 0 && !isOccupiedAt(gx, gy - 1);
                  const bottomFree = gy < N - 1 && !isOccupiedAt(gx, gy + 1);
                  const placeBelow = !topFree && (bottomFree || gy === 0);
                  const badgeCy = placeBelow
                    ? cy + STONE_R + 14.5
                    : cy - STONE_R - 14.5;
                  const badgeCx = Math.max(
                    pillW / 2 + 6,
                    Math.min(VIEW_SIZE - pillW / 2 - 6, cx),
                  );
                  return (
                    <g filter="url(#stoneShadow)" {...firstAnchorInteractiveProps}>
                      <rect
                        x={badgeCx - pillW / 2}
                        y={badgeCy - pillH / 2}
                        width={pillW}
                        height={pillH}
                        rx={pillH / 2}
                        fill={badgeBg}
                        stroke="#ffffff"
                        strokeWidth="2"
                      />
                      <text
                        x={badgeCx}
                        y={badgeCy + 0.5}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fontSize="13.5"
                        fontWeight="800"
                        fontFamily="ui-sans-serif, system-ui, sans-serif"
                        fill="#ffffff"
                      >
                        {badgeText}
                      </text>
                    </g>
                  );
                })()}

                {/* 6. 未激活的候选点 B/C 或 实/正 对比信标（可直接点击一键切换） */}
                {inactiveOptions.map((opt) => {
                  const ptOccupiedByStep = groupedByPt.has(opt.anchorPt);
                  if (ptOccupiedByStep) return null;
                  const cx = posX(ptX(opt.anchorPt));
                  const cy = posY(ptY(opt.anchorPt));
                  const optStroke =
                    opt.tone === 'good'
                      ? '#10b981'
                      : opt.tone === 'bad'
                        ? '#f43f5e'
                        : '#f59e0b';
                  const optBg =
                    opt.tone === 'good'
                      ? 'rgba(4,120,87,0.88)'
                      : opt.tone === 'bad'
                        ? 'rgba(190,18,60,0.88)'
                        : 'rgba(180,83,9,0.88)';
                  return (
                    <g
                      key={`tac-alt-${opt.id}`}
                      className="cursor-pointer"
                      pointerEvents="auto"
                      onPointerDown={(ev) => {
                        ev.stopPropagation();
                        scrubRef.current = null;
                        lastScrubSnapshotRef.current = null;
                        setPendingPt(null);
                      }}
                      onClick={(ev) => {
                        ev.stopPropagation();
                        setHoverPt(null);
                        setPendingPt(null);
                        onSelectTacticalOption?.(opt.id);
                      }}
                    >
                      <circle
                        cx={cx}
                        cy={cy}
                        r={STONE_R + 2}
                        fill={optStroke}
                        fillOpacity="0.16"
                        stroke={optStroke}
                        strokeWidth="2.8"
                        strokeDasharray="6 4"
                      />
                      <circle cx={cx} cy={cy} r={STONE_R * 0.62} fill={optBg} stroke="#ffffff" strokeWidth="2" />
                      <text
                        x={cx}
                        y={cy + 0.8}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fontSize="16"
                        fontWeight="800"
                        fill="#ffffff"
                      >
                        {opt.tag}
                      </text>
                    </g>
                  );
                })}
              </g>
            );
          })()}

          {/* 棋盘叠加式视频 / PPT 推演逐帧视觉层（含手顺编号、跨区轨迹箭头、提子残影、打吃预警与分叉对比标记） */}
          {!activeTactical && activePresentation && (() => {
            const { branch, step, activeFrame, prevFrame, playedFrames } = activePresentation;
            const accentColor =
              activeFrame.tone === 'good'
                ? '#10b981'
                : activeFrame.tone === 'bad'
                  ? '#ef4444'
                  : '#0ea5e9';
            const badgeBg =
              activeFrame.tone === 'good'
                ? '#047857'
                : activeFrame.tone === 'bad'
                  ? '#dc2626'
                  : '#0369a1';

            // 计算上一帧到当前帧的视线牵引虚线箭头（当距离超过相邻格时引导跨区脱先视线）
            let trajectoryArrow: {
              x1: number;
              y1: number;
              x2: number;
              y2: number;
              headPoints: string;
            } | null = null;
            if (prevFrame) {
              const sx = posX(ptX(prevFrame.pt));
              const sy = posY(ptY(prevFrame.pt));
              const tx = posX(ptX(activeFrame.pt));
              const ty = posY(ptY(activeFrame.pt));
              const dist = Math.hypot(tx - sx, ty - sy);
              if (dist > CELL * 1.25) {
                const ux = (tx - sx) / dist;
                const uy = (ty - sy) / dist;
                const x1 = sx + ux * (STONE_R + 4);
                const y1 = sy + uy * (STONE_R + 4);
                const tipX = tx - ux * (STONE_R + 6);
                const tipY = ty - uy * (STONE_R + 6);
                const x2 = tipX - ux * 6;
                const y2 = tipY - uy * 6;
                const px = -uy;
                const py = ux;
                const headLen = 11;
                const headHalfW = 5.8;
                const bx = tipX - ux * headLen;
                const by = tipY - uy * headLen;
                const headPoints = `${tipX.toFixed(1)},${tipY.toFixed(1)} ${(bx + px * headHalfW).toFixed(1)},${(by + py * headHalfW).toFixed(1)} ${(bx - px * headHalfW).toFixed(1)},${(by - py * headHalfW).toFixed(1)}`;
                trajectoryArrow = { x1, y1, x2, y2, headPoints };
              }
            }

            const cmp = branch.compareMarker;
            const showCompare =
              step === 1 && cmp && renderBoard.color[cmp.pt] === EMPTY && cmp.pt !== activeFrame.pt;

            const isOccupiedAt = (gx: number, gy: number) => {
              if (gx < 0 || gx >= N || gy < 0 || gy >= N) return true;
              const q = pt(gx, gy);
              return renderBoard.color[q] !== EMPTY || (showCompare && cmp?.pt === q);
            };

            const activeGx = ptX(activeFrame.pt);
            const activeGy = ptY(activeFrame.pt);
            const activeCx = posX(activeGx);
            const activeCy = posY(activeGy);

            return (
              <g pointerEvents="none">
                {/* 1. 本帧刚刚被提掉的棋子残影提示环 */}
                {activeFrame.capturedPoints.map((capPt) => {
                  const cx = posX(ptX(capPt));
                  const cy = posY(ptY(capPt));
                  return (
                    <g key={`cap-ghost-${capPt}`}>
                      <circle
                        cx={cx}
                        cy={cy}
                        r={STONE_R * 0.72}
                        fill="#ef4444"
                        fillOpacity="0.16"
                        stroke="#dc2626"
                        strokeWidth="2.6"
                        strokeDasharray="5 4"
                      />
                      <path
                        d={`M ${cx - 6} ${cy - 6} L ${cx + 6} ${cy + 6} M ${cx + 6} ${cy - 6} L ${cx - 6} ${cy + 6}`}
                        stroke="#dc2626"
                        strokeWidth="2.6"
                        strokeLinecap="round"
                      />
                    </g>
                  );
                })}

                {/* 2. 本帧被打吃（仅剩 1 气）的敌子红环高亮 */}
                {activeFrame.atariTargetPoints.map((atPt) => (
                  <circle
                    key={`atari-warn-${atPt}`}
                    cx={posX(ptX(atPt))}
                    cy={posY(ptY(atPt))}
                    r={STONE_R + 2}
                    fill="none"
                    stroke="#ef4444"
                    strokeWidth="3.2"
                    strokeDasharray="6 4"
                  />
                ))}

                {/* 3. 第 1 帧分叉对比虚影（例如播放“正解 F4”时标出“实战 H5”，点击可直接切换分支） */}
                {showCompare && cmp && (() => {
                  const cx = posX(ptX(cmp.pt));
                  const cy = posY(ptY(cmp.pt));
                  const cmpColor = cmp.tone === 'good' ? '#10b981' : '#ef4444';
                  const cmpBg = cmp.tone === 'good' ? '#047857' : '#dc2626';
                  return (
                    <g
                      className="cursor-pointer"
                      pointerEvents="auto"
                      onClick={(ev) => {
                        ev.stopPropagation();
                        onTogglePresentationBranch?.();
                      }}
                    >
                      <circle
                        cx={cx}
                        cy={cy}
                        r={STONE_R - 1}
                        fill={cmpColor}
                        fillOpacity="0.16"
                        stroke={cmpColor}
                        strokeWidth="3.2"
                        strokeDasharray="6 4"
                      />
                      <text
                        x={cx}
                        y={cy + 0.6}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fontSize="13.5"
                        fontWeight="800"
                        fill={cmpBg}
                      >
                        {cmp.labelZh}
                      </text>
                    </g>
                  );
                })()}

                {/* 4. 跨区脱先视线牵引虚线箭头 */}
                {trajectoryArrow && (
                  <g>
                    <line
                      x1={trajectoryArrow.x1}
                      y1={trajectoryArrow.y1}
                      x2={trajectoryArrow.x2}
                      y2={trajectoryArrow.y2}
                      stroke="#ffffff"
                      strokeOpacity="0.75"
                      strokeWidth="4.6"
                      strokeDasharray="7 5"
                      strokeLinecap="round"
                    />
                    <line
                      x1={trajectoryArrow.x1}
                      y1={trajectoryArrow.y1}
                      x2={trajectoryArrow.x2}
                      y2={trajectoryArrow.y2}
                      stroke={accentColor}
                      strokeOpacity="0.9"
                      strokeWidth="2.6"
                      strokeDasharray="7 5"
                      strokeLinecap="round"
                    />
                    <polygon points={trajectoryArrow.headPoints} fill={accentColor} />
                  </g>
                )}

                {/* 5. 已落下的推演手顺数字 1..step */}
                {playedFrames.map((f) => {
                  if (renderBoard.color[f.pt] !== f.color) return null;
                  const cx = posX(ptX(f.pt));
                  const cy = posY(ptY(f.pt));
                  const isCurrent = f.step === step;
                  return (
                    <text
                      key={`pstep-${f.step}-${f.pt}`}
                      x={cx}
                      y={cy + 0.8}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fontSize={isCurrent ? '20' : '18.5'}
                      fontWeight="800"
                      fontFamily="ui-sans-serif, system-ui, sans-serif"
                      fill={f.color === BLACK ? '#ffffff' : '#111827'}
                      fillOpacity={isCurrent ? 1 : 0.85}
                    >
                      {f.step}
                    </text>
                  );
                })}

                {/* 6. 当前帧落子焦点双层光环与高反差胶囊标签 */}
                <circle
                  cx={activeCx}
                  cy={activeCy}
                  r={STONE_R + 2.4}
                  fill="none"
                  stroke="#ffffff"
                  strokeOpacity="0.94"
                  strokeWidth="6.4"
                />
                <circle
                  cx={activeCx}
                  cy={activeCy}
                  r={STONE_R + 2.4}
                  fill="none"
                  stroke={accentColor}
                  strokeWidth="3.8"
                />

                {activeFrame.badgeZh && (() => {
                  let textW = 0;
                  for (const ch of activeFrame.badgeZh) {
                    textW += ch.charCodeAt(0) > 0x2ff ? 15.6 : 9.6;
                  }
                  const pillW = Math.max(44, Math.round(textW + 18));
                  const pillH = 23;
                  const topFree = activeGy > 0 && !isOccupiedAt(activeGx, activeGy - 1);
                  const bottomFree = activeGy < N - 1 && !isOccupiedAt(activeGx, activeGy + 1);
                  const placeBelow = !topFree && (bottomFree || activeGy === 0);
                  const badgeCy = placeBelow
                    ? activeCy + STONE_R + 13.5
                    : activeCy - STONE_R - 13.5;
                  const badgeCx = Math.max(
                    pillW / 2 + 6,
                    Math.min(VIEW_SIZE - pillW / 2 - 6, activeCx),
                  );

                  return (
                    <g filter="url(#stoneShadow)">
                      <rect
                        x={badgeCx - pillW / 2}
                        y={badgeCy - pillH / 2}
                        width={pillW}
                        height={pillH}
                        rx={pillH / 2}
                        fill={badgeBg}
                        stroke="#ffffff"
                        strokeWidth="2.1"
                      />
                      <text
                        x={badgeCx}
                        y={badgeCy + 0.5}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fontSize="14.5"
                        fontWeight="800"
                        fontFamily="ui-sans-serif, system-ui, sans-serif"
                        fill="#ffffff"
                      >
                        {activeFrame.badgeZh}
                      </text>
                    </g>
                  );
                })()}
              </g>
            );
          })()}

          {/* 用户选中的单点/多点 (<=4) 高亮环与 A/B/C/D 标记 */}
          {selectedPoints.length > 0 && selectedPoints.length <= 4 && (
            <g pointerEvents="none">
              {selectedPoints.map((p, idx) => {
                const cx = posX(ptX(p));
                const cy = posY(ptY(p));
                const hasStone = renderBoard.color[p] === BLACK || renderBoard.color[p] === WHITE;
                const tag = selectedPoints.length === 1 ? '★' : (LABEL_CHARS[idx] ?? String(idx + 1));
                return (
                  <g key={`sel-mark-${p}`}>
                    <circle
                      cx={cx}
                      cy={cy}
                      r={STONE_R + 2}
                      fill={hasStone ? 'none' : '#0284c7'}
                      fillOpacity={hasStone ? 0 : 0.2}
                      stroke="#0284c7"
                      strokeWidth="3.6"
                    />
                    {hasStone ? (
                      <g transform={`translate(${cx + STONE_R * 0.68}, ${cy - STONE_R * 0.68})`}>
                        <circle r="10.5" fill="#0284c7" />
                        <text
                          textAnchor="middle"
                          dominantBaseline="central"
                          fontSize="12.5"
                          fontWeight="800"
                          fill="#ffffff"
                        >
                          {tag}
                        </text>
                      </g>
                    ) : (
                      <text
                        x={cx}
                        y={cy + 0.5}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fontSize="19"
                        fontWeight="800"
                        fill="#0369a1"
                      >
                        {tag}
                      </text>
                    )}
                  </g>
                );
              })}
            </g>
          )}

          {/* 提示选点（绿圈，仅在未开启战术透视时兜底） */}
          {!activeTactical && hintPoint !== null && (
            <g pointerEvents="none">
              <circle
                cx={posX(ptX(hintPoint))}
                cy={posY(ptY(hintPoint))}
                r={STONE_R - 1}
                fill="#10b981"
                fillOpacity="0.24"
                stroke="#059669"
                strokeWidth="3.5"
              />
            </g>
          )}

          {/* 旧式静态摆图后备层（仅在未开启逐帧播放器与战术透视时使用） */}
          {!activeTactical && !activePresentation && (demoOverlay.stones.length > 0 || demoOverlay.highlights.length > 0) && (() => {
            const demoStonePts = new Set(demoOverlay.stones.map((s) => s.p));
            const highlightPts = new Set(demoOverlay.highlights.map((h) => h.p));
            const isOccupied = (gx: number, gy: number) => {
              if (gx < 0 || gx >= N || gy < 0 || gy >= N) return true;
              const q = pt(gx, gy);
              return renderBoard.color[q] !== EMPTY || demoStonePts.has(q) || highlightPts.has(q);
            };

            return (
              <g pointerEvents="none">
                {demoOverlay.stones.map((st) => {
                  const cx = posX(ptX(st.p));
                  const cy = posY(ptY(st.p));
                  const isBlack = st.color === BLACK;
                  return (
                    <g key={`demo-${st.p}-${st.step}`}>
                      <circle
                        cx={cx}
                        cy={cy}
                        r={STONE_R}
                        fill={isBlack ? 'url(#blackStoneGrad)' : 'url(#whiteStoneGrad)'}
                        opacity="0.95"
                        filter="url(#stoneShadow)"
                      />
                      <text
                        x={cx}
                        y={cy + 0.8}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fontSize="19.5"
                        fontWeight="800"
                        fontFamily="ui-sans-serif, system-ui, sans-serif"
                        fill={isBlack ? '#ffffff' : '#111827'}
                      >
                        {st.step}
                      </text>
                    </g>
                  );
                })}

                {demoOverlay.highlights.map((hl, idx) => {
                  const cx = posX(ptX(hl.p));
                  const cy = posY(ptY(hl.p));
                  const ringColor =
                    hl.tone === 'good' ? '#10b981' : hl.tone === 'bad' ? '#ef4444' : '#0ea5e9';
                  const hasStoneHere = renderBoard.color[hl.p] !== EMPTY || demoStonePts.has(hl.p);
                  return (
                    <g key={`hl-ring-${idx}-${hl.p}`}>
                      <circle
                        cx={cx}
                        cy={cy}
                        r={STONE_R + 2.2}
                        fill="none"
                        stroke="#ffffff"
                        strokeOpacity="0.92"
                        strokeWidth="6.4"
                      />
                      <circle
                        cx={cx}
                        cy={cy}
                        r={STONE_R + 2.2}
                        fill={hasStoneHere ? 'none' : ringColor}
                        fillOpacity={hasStoneHere ? 0 : 0.22}
                        stroke={ringColor}
                        strokeWidth="3.8"
                      />
                    </g>
                  );
                })}

                {demoOverlay.highlights.map((hl, idx) => {
                  if (!hl.label) return null;
                  const gx = ptX(hl.p);
                  const gy = ptY(hl.p);
                  const cx = posX(gx);
                  const cy = posY(gy);
                  const badgeBg =
                    hl.tone === 'good' ? '#047857' : hl.tone === 'bad' ? '#dc2626' : '#0369a1';

                  let textW = 0;
                  for (const ch of hl.label) {
                    textW += ch.charCodeAt(0) > 0x2ff ? 15.8 : 9.6;
                  }
                  const pillW = Math.max(44, Math.round(textW + 18));
                  const pillH = 24;

                  const topFree = gy > 0 && !isOccupied(gx, gy - 1);
                  const bottomFree = gy < N - 1 && !isOccupied(gx, gy + 1);
                  const placeBelow = !topFree && (bottomFree || gy === 0);

                  const badgeCy = placeBelow ? cy + STONE_R + 13.5 : cy - STONE_R - 13.5;
                  const badgeCx = Math.max(
                    pillW / 2 + 6,
                    Math.min(VIEW_SIZE - pillW / 2 - 6, cx),
                  );

                  return (
                    <g key={`hl-pill-${idx}-${hl.p}`} filter="url(#stoneShadow)">
                      <rect
                        x={badgeCx - pillW / 2}
                        y={badgeCy - pillH / 2}
                        width={pillW}
                        height={pillH}
                        rx={pillH / 2}
                        fill={badgeBg}
                        stroke="#ffffff"
                        strokeWidth="2.2"
                      />
                      <text
                        x={badgeCx}
                        y={badgeCy + 0.6}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fontSize="15"
                        fontWeight="800"
                        fontFamily="ui-sans-serif, system-ui, sans-serif"
                        fill="#ffffff"
                      >
                        {hl.label}
                      </text>
                    </g>
                  );
                })}
              </g>
            );
          })()}

          {/* 评语坐标悬浮聚光灯顶层信标 */}
          {spotlightPoint !== null && (() => {
            const gx = ptX(spotlightPoint);
            const gy = ptY(spotlightPoint);
            const cx = posX(gx);
            const cy = posY(gy);
            const label = ptToCoord(spotlightPoint);
            const hasStoneHere = renderBoard.color[spotlightPoint] !== EMPTY;
            const pillW = 54;
            const pillH = 24;
            const placeBelow = gy <= 1;
            const badgeCy = placeBelow ? cy + STONE_R + 17 : cy - STONE_R - 17;
            const badgeCx = Math.max(pillW / 2 + 6, Math.min(VIEW_SIZE - pillW / 2 - 6, cx));

            return (
              <g pointerEvents="none" filter="url(#stoneShadow)">
                <circle
                  cx={cx}
                  cy={cy}
                  r={hasStoneHere ? STONE_R + 5 : STONE_R + 3}
                  fill="none"
                  stroke="#ffb454"
                  strokeWidth="3.4"
                  className="go-beacon-pulse"
                />
                <g className="go-beacon-core">
                  <circle
                    cx={cx}
                    cy={cy}
                    r={STONE_R + 8}
                    fill="#ffb454"
                    fillOpacity={hasStoneHere ? 0.12 : 0.2}
                  />
                  {!hasStoneHere && (
                    <>
                      <circle
                        cx={cx}
                        cy={cy}
                        r={STONE_R * 0.76}
                        fill="#ffb454"
                        fillOpacity="0.22"
                        stroke="#ffe4a8"
                        strokeWidth="2.6"
                      />
                      <circle cx={cx} cy={cy} r="5.2" fill="#ffe7ba" />
                    </>
                  )}
                  <circle
                    cx={cx}
                    cy={cy}
                    r={hasStoneHere ? STONE_R + 2.6 : STONE_R + 1.5}
                    fill="none"
                    stroke="#1a1208"
                    strokeOpacity="0.55"
                    strokeWidth="5.2"
                  />
                  <circle
                    cx={cx}
                    cy={cy}
                    r={hasStoneHere ? STONE_R + 2.6 : STONE_R + 1.5}
                    fill="none"
                    stroke="#ffd27d"
                    strokeWidth="3.2"
                  />
                </g>
                <rect
                  x={badgeCx - pillW / 2}
                  y={badgeCy - pillH / 2}
                  width={pillW}
                  height={pillH}
                  rx={pillH / 2}
                  fill="#1a130c"
                  stroke="#ffb454"
                  strokeWidth="1.8"
                />
                <text
                  x={badgeCx}
                  y={badgeCy + 0.6}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fontSize="14.5"
                  fontWeight="800"
                  fontFamily="var(--go-font-display), serif"
                  letterSpacing="0.04em"
                  fill="#ffe8be"
                >
                  {label}
                </text>
              </g>
            );
          })()}

          {/* 错题闯关：已试过但未通过的空点轻标（避免重复点击，不拦截落子） */}
          {!activeTactical &&
            !activePresentation &&
            !scoringView &&
            !territoryView &&
            drillTriedPoints.length > 0 && (
              <g pointerEvents="none">
                {drillTriedPoints.map((tp) => {
                  if (renderBoard.color[tp] !== EMPTY || tp === drillPlayedPoint) return null;
                  const cx = posX(ptX(tp));
                  const cy = posY(ptY(tp));
                  return (
                    <g key={`drill-tried-${tp}`}>
                      <circle
                        cx={cx}
                        cy={cy}
                        r={STONE_R * 0.52}
                        fill="#78716c"
                        fillOpacity="0.14"
                        stroke="#78716c"
                        strokeOpacity="0.58"
                        strokeWidth="2"
                      />
                      <path
                        d={`M ${cx - 5.5} ${cy - 5.5} L ${cx + 5.5} ${cy + 5.5} M ${cx + 5.5} ${cy - 5.5} L ${cx - 5.5} ${cy + 5.5}`}
                        stroke="#57534e"
                        strokeOpacity="0.72"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                      />
                    </g>
                  );
                })}
              </g>
            )}

          {/* 错题闯关：淡暖棕圆环标记实战误着位置（排除线索，不拦截落子点击） */}
          {!activePresentation &&
            !scoringView &&
            !territoryView &&
            drillPlayedPoint !== null &&
            renderBoard.color[drillPlayedPoint] === EMPTY && (() => {
              const cx = posX(ptX(drillPlayedPoint));
              const cy = posY(ptY(drillPlayedPoint));
              return (
                <g pointerEvents="none">
                  <circle
                    cx={cx}
                    cy={cy}
                    r={STONE_R * 0.88}
                    fill="#faf5eb"
                    fillOpacity="0.88"
                    stroke="#b45309"
                    strokeOpacity="0.72"
                    strokeWidth="2.4"
                    strokeDasharray="5 4"
                  />
                  <text
                    x={cx}
                    y={cy + 0.5}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize="13"
                    fontWeight="700"
                    fill="#78350f"
                  >
                    {t('fallbackCoach.hlActual')}
                  </text>
                </g>
              );
            })()}

          {/* 手指实时画圈套索墨迹层 */}
          {liveStroke.length >= 2 && (
            <g pointerEvents="none">
              <polyline
                points={livePointsAttr}
                fill="none"
                stroke="#38bdf8"
                strokeOpacity="0.34"
                strokeWidth="16"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <polyline
                points={livePointsAttr}
                fill="#0ea5e9"
                fillOpacity={liveStroke.length >= 6 ? 0.08 : 0}
                stroke="#0284c7"
                strokeWidth="4.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {liveStroke.length >= 6 && (
                <line
                  x1={liveStroke[liveStroke.length - 1]!.svgX}
                  y1={liveStroke[liveStroke.length - 1]!.svgY}
                  x2={liveStroke[0]!.svgX}
                  y2={liveStroke[0]!.svgY}
                  stroke="#0284c7"
                  strokeOpacity="0.5"
                  strokeWidth="2.4"
                  strokeDasharray="6 6"
                />
              )}
            </g>
          )}

          {/* 悬停或待确认半透明预览棋子（自由摆子模式下支持摆子预览与擦除红圈） */}
          {!annotateMode &&
            !isPreviewLocked &&
            interactive &&
            isSetupMode &&
            hoverPt !== null && (() => {
              const curStone = board.color[hoverPt];
              const isErasePreview =
                setupTool === 'erase' ||
                (setupTool === 'black' && curStone === BLACK) ||
                (setupTool === 'white' && curStone === WHITE);
              if (isErasePreview) {
                return curStone === BLACK || curStone === WHITE ? (
                  <g pointerEvents="none">
                    <circle
                      cx={posX(ptX(hoverPt))}
                      cy={posY(ptY(hoverPt))}
                      r={STONE_R + 2.5}
                      fill="#ef4444"
                      fillOpacity="0.16"
                      stroke="#dc2626"
                      strokeWidth="3"
                      strokeDasharray="6 4"
                    />
                  </g>
                ) : null;
              }
              return (
                <g pointerEvents="none">
                  <circle
                    cx={posX(ptX(hoverPt))}
                    cy={posY(ptY(hoverPt))}
                    r={STONE_R}
                    fill={setupTool === 'white' ? 'url(#whiteStoneGrad)' : 'url(#blackStoneGrad)'}
                    opacity={0.5}
                  />
                </g>
              );
            })()}

          {!annotateMode &&
            !isPreviewLocked &&
            !isSetupMode &&
            interactive &&
            activePreviewPt !== null &&
            board.color[activePreviewPt] === EMPTY &&
            board.isLegal(activePreviewPt) && (
              <g
                pointerEvents="none"
                data-board-preview-stone={pendingPt !== null ? 'pending' : 'hover'}
              >
                <circle
                  cx={posX(ptX(activePreviewPt))}
                  cy={posY(ptY(activePreviewPt))}
                  r={STONE_R}
                  fill={board.toPlay === BLACK ? 'url(#blackStoneGrad)' : 'url(#whiteStoneGrad)'}
                  opacity={pendingPt !== null ? 0.8 : 0.45}
                />
                {pendingPt !== null && (
                  <circle
                    cx={posX(ptX(pendingPt))}
                    cy={posY(ptY(pendingPt))}
                    r={STONE_R + 3}
                    fill="none"
                    stroke="#0284c7"
                    strokeWidth="3.2"
                  />
                )}
              </g>
            )}
        </svg>
        </div>

        {!annotateMode &&
          !isPreviewLocked &&
          !isSetupMode &&
          interactive &&
          pendingPt !== null &&
          !isScrubbing &&
          board.color[pendingPt] === EMPTY &&
          board.isLegal(pendingPt) && (() => {
            const gx = ptX(pendingPt);
            const gy = ptY(pendingPt);
            const coord = ptToCoord(pendingPt);
            const xPct = (posX(gx) / VIEW_SIZE) * 100;
            const yPct = (posY(gy) / VIEW_SIZE) * 100;
            const placeBelow = gy <= 2;
            const posStyle: React.CSSProperties = {
              left: `clamp(84px, ${xPct.toFixed(2)}%, calc(100% - 84px))`,
              ...(placeBelow
                ? { top: `calc(${yPct.toFixed(2)}% + 5.6%)` }
                : { bottom: `calc(${(100 - yPct).toFixed(2)}% + 5.6%)` }),
            };
            return (
              <div
                style={posStyle}
                role="group"
                aria-label={`${t('game.confirmMove')} ${coord}`}
                onPointerDown={(e) => e.stopPropagation()}
                onPointerUp={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
                className="pointer-events-auto absolute z-20 flex -translate-x-1/2 items-center overflow-hidden rounded-full bg-stone-900/92 text-xs text-white shadow-[0_8px_24px_rgba(0,0,0,0.28)] ring-1 ring-white/15 backdrop-blur-xs"
              >
                <button
                  type="button"
                  onClick={() => {
                    const target = pendingPt;
                    setHoverPt(null);
                    setPendingPt(null);
                    onPlayPoint(target);
                  }}
                  className="inline-flex h-10 items-center gap-1.5 whitespace-nowrap pr-3 pl-3.5 font-semibold transition hover:bg-white/10 active:bg-white/15"
                >
                  <span
                    className={[
                      'h-2.5 w-2.5 shrink-0 rounded-full',
                      board.toPlay === BLACK
                        ? 'bg-stone-950 ring-1 ring-white/60'
                        : 'bg-white ring-1 ring-stone-300',
                    ].join(' ')}
                    aria-hidden="true"
                  />
                  <span className="font-mono tabular-nums">{coord}</span>
                  <span>{t('game.confirmMove')}</span>
                  <Check className="h-3.5 w-3.5 text-emerald-400" strokeWidth={2.5} />
                </button>
                <span className="h-5 w-px bg-white/15" aria-hidden="true" />
                <button
                  type="button"
                  onClick={() => {
                    setHoverPt(null);
                    setPendingPt(null);
                  }}
                  aria-label={t('game.cancelMove')}
                  title={t('game.cancelMove')}
                  className="grid h-10 w-10 place-items-center text-stone-300 transition hover:bg-white/10 hover:text-white active:bg-white/15"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            );
          })()}
      </div>
    </div>
  );
};

export const Board19Svg = React.memo(Board19SvgInner);
Board19Svg.displayName = 'Board19Svg';
