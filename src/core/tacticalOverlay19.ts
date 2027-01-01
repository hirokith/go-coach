/**
 * 棋盘内生战术透视数据模型与纯函数构建器 (19×19)
 *
 * 复盘事实表（MoveFactSheet）、错题闯关正解（DrillOverlayInput）与推演剧本（PresentationSlide）
 * 统一经由 `presentation19` 构建变化帧后，再由 `mapSlideToTacticalOverlay19` 映射为静态数字透视模型。
 */
import type { MoveFactSheet, PlayerColor } from '../../shared/types';
import { getActiveLocale, i18n } from '../i18n';
import {
  BLACK,
  type Board19,
  EMPTY,
  PASS,
  ptToCoord,
  ptX,
  type StoneNumColor,
  WHITE,
} from './board19';
import {
  formatLocalizedRefutationClause,
  type PositionAnalysis19,
  regionOf19,
} from './explain19';
import {
  buildDrillSolutionSlide19,
  buildSlideFromFactSheet19,
  type PresentationBranch,
  type PresentationSlide,
  type PresentationStepFrame,
  resolveFactActualFirstCaption19,
  resolveFactBestFirstCaption19,
  simulateVariationFrames19,
} from './presentation19';
import type { FullMistakeExplanation } from './progressiveHint19';
import { VARIATION_THRESHOLDS } from './tactics/thresholds';

export type TacticalOverlaySource =
  | 'hint'
  | 'mistake_alert'
  | 'review_fact'
  | 'drill_solution'
  | 'demo';

export type TacticalOptionTag = 'A' | 'B' | 'C' | '正' | '实';
export type TacticalOptionTone = 'good' | 'alt' | 'bad';

export interface TacticalStepItem {
  step: number;
  pt: number;
  coord: string;
  color: StoneNumColor;
  badgeZh?: string;
  summaryZh: string;
  capturedPoints: number[];
  atariTargetPoints: number[];
}

export interface TacticalOptionBranch {
  id: string;
  tag: TacticalOptionTag;
  tabLabelZh: string;
  metaBadgeZh?: string;
  tone: TacticalOptionTone;
  anchorPt: number;
  anchorCoord: string;
  headlineZh: string;
  baseBoard: Board19;
  steps: TacticalStepItem[];
  allCapturedPoints: number[];
  allAtariPoints: number[];
  canCommitMove: boolean;
}

export interface TacticalOverlayModel {
  id: string;
  source: TacticalOverlaySource;
  moveNum: number;
  titleZh: string;
  options: TacticalOptionBranch[];
  defaultOptionId: string;
  preferredSide: 'left' | 'right';
  explanation?: FullMistakeExplanation;
}

export interface DrillOverlayInput {
  mistakeGameId: string;
  mistakeMoveNum: number;
  mover: PlayerColor;
  expectedCoord: string;
  playedCoord?: string;
  bestPv: readonly string[];
  playedPv: readonly string[];
  ptLoss?: number;
  noteZh?: string;
  explanation?: FullMistakeExplanation;
}

const CANDIDATE_TAGS: readonly TacticalOptionTag[] = ['A', 'B', 'C'];

function stripStepPrefix(captionZh: string): string {
  const idx = captionZh.indexOf('：');
  return idx >= 0 ? captionZh.slice(idx + 1).trim() : captionZh;
}

function summarizeCapturedAndAtari(
  baseBoard: Board19,
  frames: readonly PresentationStepFrame[],
): { allCapturedPoints: number[]; allAtariPoints: number[] } {
  const capturedSet = new Set<number>();
  for (const frame of frames) {
    for (const q of frame.capturedPoints) {
      if (baseBoard.color[q] === BLACK || baseBoard.color[q] === WHITE) {
        capturedSet.add(q);
      }
    }
  }
  const finalAtari = frames.length > 0 ? frames[frames.length - 1]!.atariTargetPoints : [];
  return {
    allCapturedPoints: [...capturedSet],
    allAtariPoints: [...new Set(finalAtari)],
  };
}

function computePreferredSide(steps: readonly TacticalStepItem[]): 'left' | 'right' {
  if (steps.length === 0) return 'right';
  const sumX = steps.reduce((acc, s) => acc + ptX(s.pt), 0);
  const avgX = sumX / steps.length;
  return avgX >= 9 ? 'left' : 'right';
}

function framesToStepItems(frames: readonly PresentationStepFrame[]): TacticalStepItem[] {
  return frames.map((f) => ({
    step: f.step,
    pt: f.pt,
    coord: f.coord,
    color: f.color,
    ...(f.badgeZh ? { badgeZh: f.badgeZh } : {}),
    summaryZh: f.summaryZh ?? stripStepPrefix(f.captionZh),
    capturedPoints: [...f.capturedPoints],
    atariTargetPoints: [...f.atariTargetPoints],
  }));
}

export interface SlideToOverlayOptions {
  source: TacticalOverlaySource;
  id?: string;
  titleZh?: string;
  explanation?: FullMistakeExplanation;
  mapTabLabel?: (branch: PresentationBranch) => string;
  mapMetaBadge?: (branch: PresentationBranch) => string | undefined;
  mapHeadline?: (branch: PresentationBranch, steps: readonly TacticalStepItem[]) => string;
}

/**
 * 统一将 PresentationSlide 映射为静态数字战术透视模型（TacticalOverlayModel）
 */
export function mapSlideToTacticalOverlay19(
  slide: PresentationSlide,
  opts: SlideToOverlayOptions,
): TacticalOverlayModel | null {
  const t = i18n.getFixedT(getActiveLocale());
  const options: TacticalOptionBranch[] = [];

  for (const br of slide.branches) {
    if (br.frames.length === 0) continue;
    const steps = framesToStepItems(br.frames);
    const { allCapturedPoints, allAtariPoints } = summarizeCapturedAndAtari(
      br.baseBoard,
      br.frames,
    );
    const isActual = br.key === 'actual';
    const tag: TacticalOptionTag = isActual ? '实' : '正';
    const tone: TacticalOptionTone =
      br.tone === 'bad' ? 'bad' : br.tone === 'good' ? 'good' : 'alt';
    const tabLabelZh = opts.mapTabLabel
      ? opts.mapTabLabel(br)
      : br.key === 'best'
        ? t('tacticalOverlay.tabSolution')
        : br.key === 'actual'
          ? t('tacticalOverlay.tabActualLoss')
          : `✦ ${br.labelZh}`;
    const metaBadgeZh = opts.mapMetaBadge
      ? opts.mapMetaBadge(br)
      : isActual && slide.lossLabelZh
        ? slide.lossLabelZh
        : undefined;
    const headlineZh = opts.mapHeadline
      ? opts.mapHeadline(br, steps)
      : (steps[0]?.summaryZh ?? br.labelZh);

    options.push({
      id: br.key,
      tag,
      tabLabelZh,
      ...(metaBadgeZh ? { metaBadgeZh } : {}),
      tone,
      anchorPt: br.frames[0]!.pt,
      anchorCoord: br.frames[0]!.coord,
      headlineZh,
      baseBoard: br.baseBoard,
      steps,
      allCapturedPoints,
      allAtariPoints,
      canCommitMove: false,
    });
  }

  if (options.length === 0) return null;

  const defaultOpt = options.find((o) => o.id === slide.defaultBranchKey) ?? options[0]!;

  return {
    id: opts.id ?? slide.id,
    source: opts.source,
    moveNum: slide.moveNum,
    titleZh: opts.titleZh ?? slide.titleZh,
    options,
    defaultOptionId: defaultOpt.id,
    preferredSide: computePreferredSide(defaultOpt.steps),
    ...(opts.explanation ? { explanation: opts.explanation } : {}),
  };
}

/**
 * 由 KataGo 局面分析构建「支一招」多候选闪烁推荐与 1..5 静态数字变化
 */
export function buildTacticalOverlayFromAnalysis19(opts: {
  id: string;
  moveNum: number;
  baseBoard: Board19;
  analysis: PositionAnalysis19;
  canCommitMove: boolean;
  maxCandidates?: number;
}): TacticalOverlayModel | null {
  const {
    id,
    moveNum,
    baseBoard,
    analysis,
    canCommitMove,
    maxCandidates = VARIATION_THRESHOLDS.HINT_MAX_CANDIDATES,
  } = opts;
  const topVisits = analysis.moves[0]?.visits ?? 0;
  const moverSign = baseBoard.toPlay === BLACK ? 1 : -1;

  const picked = analysis.moves.filter((cand, idx) => {
    if (cand.move === PASS) return false;
    if (baseBoard.color[cand.move] !== EMPTY || !baseBoard.isLegal(cand.move, baseBoard.toPlay)) {
      return false;
    }
    if (idx === 0) return true;
    return (
      cand.visits >= Math.max(1, topVisits * VARIATION_THRESHOLDS.HINT_MIN_VISIT_RATIO) ||
      cand.prior >= VARIATION_THRESHOLDS.HINT_MIN_PRIOR
    );
  });

  if (picked.length === 0) return null;

  const topLead = picked[0]!.blackScoreLead * moverSign;
  const limited = picked.slice(
    0,
    Math.max(1, Math.min(VARIATION_THRESHOLDS.HINT_MAX_CANDIDATES, maxCandidates)),
  );
  const options: TacticalOptionBranch[] = [];

  const t = i18n.getFixedT(getActiveLocale());
  for (let i = 0; i < limited.length; i++) {
    const cand = limited[i]!;
    const tag = CANDIDATE_TAGS[i] ?? 'C';
    const anchorCoord = ptToCoord(cand.move);
    const pvCoords = [
      anchorCoord,
      ...cand.pv.slice(0, VARIATION_THRESHOLDS.DEFAULT_MAX_STEPS - 1).map(ptToCoord),
    ];
    const wrPct = Math.round(
      (baseBoard.toPlay === BLACK ? cand.blackWinrate : 1 - cand.blackWinrate) * 100,
    );
    const scoreGap = +(topLead - cand.blackScoreLead * moverSign).toFixed(1);
    const metaBadgeZh =
      i === 0
        ? t('tacticalOverlay.wrPct', { wr: wrPct })
        : scoreGap >= VARIATION_THRESHOLDS.HINT_SCORE_GAP_DISPLAY_MIN
          ? t('tacticalOverlay.scoreGap', { gap: scoreGap })
          : t('tacticalOverlay.wrPct', { wr: wrPct });

    const frames = simulateVariationFrames19({
      baseBoard,
      coords: pvCoords,
      tone: i === 0 ? 'good' : 'info',
      stepOverrides: {
        1: {
          badgeZh:
            i === 0
              ? t('tacticalOverlay.badgeRec')
              : t('tacticalOverlay.badgeCand', { tag }),
        },
      },
      maxSteps: VARIATION_THRESHOLDS.DEFAULT_MAX_STEPS,
    });

    if (frames.length === 0) continue;

    const steps = framesToStepItems(frames);
    const { allCapturedPoints, allAtariPoints } = summarizeCapturedAndAtari(baseBoard, frames);
    const regionZh = t(`regions.${regionOf19(cand.move)}`);
    const firstSummary =
      steps[0]?.summaryZh ?? t('tacticalOverlay.firstSummaryFallback', { region: regionZh });
    const headlineZh =
      i === 0
        ? t('tacticalOverlay.summaryBest', {
            coord: anchorCoord,
            region: regionZh,
            summary: firstSummary,
            wr: wrPct,
          })
        : scoreGap >= VARIATION_THRESHOLDS.HINT_SCORE_GAP_DISPLAY_MIN
          ? t('tacticalOverlay.summaryAltGap', {
              coord: anchorCoord,
              region: regionZh,
              summary: firstSummary,
              gap: scoreGap,
            })
          : t('tacticalOverlay.summaryAlt', {
              coord: anchorCoord,
              region: regionZh,
              summary: firstSummary,
            });

    options.push({
      id: `opt_${tag.toLowerCase()}_${anchorCoord}`,
      tag,
      tabLabelZh:
        i === 0
          ? t('tacticalOverlay.tabBest', { coord: anchorCoord })
          : t('tacticalOverlay.tabCand', { tag, coord: anchorCoord }),
      metaBadgeZh,
      tone: i === 0 ? 'good' : 'alt',
      anchorPt: cand.move,
      anchorCoord,
      headlineZh,
      baseBoard,
      steps,
      allCapturedPoints,
      allAtariPoints,
      canCommitMove,
    });
  }

  if (options.length === 0) return null;

  return {
    id,
    source: 'hint',
    moveNum,
    titleZh: t('tacticalOverlay.hintTitle', { n: moveNum + 1 }),
    options,
    defaultOptionId: options[0]!.id,
    preferredSide: computePreferredSide(options[0]!.steps),
  };
}

/**
 * 由四路对比事实表（MoveFactSheet）构建「推荐正解 ⇄ 实战变化」静态数字对比模型
 */
export function buildTacticalOverlayFromFact19(opts: {
  id: string;
  source: 'mistake_alert' | 'review_fact';
  baseBoard: Board19;
  fact: MoveFactSheet;
  isTurningPoint?: boolean;
  explanation?: FullMistakeExplanation;
}): TacticalOverlayModel | null {
  const { id, source, baseBoard, fact, isTurningPoint = false, explanation } = opts;
  const locale = getActiveLocale();
  const t = i18n.getFixedT(locale);
  const firstBestWhy = resolveFactBestFirstCaption19(fact, locale);
  const firstActualWhy = resolveFactActualFirstCaption19(fact, locale);

  const slide = buildSlideFromFactSheet19({
    id,
    baseBoard,
    fact,
    isTurningPoint,
    maxSteps: VARIATION_THRESHOLDS.DEFAULT_MAX_STEPS,
    bestFirstCaptionZh: firstBestWhy,
    actualFirstCaptionZh: firstActualWhy,
  });
  if (!slide) return null;

  const hasDivergence =
    fact.playedCoord !== 'PASS' &&
    fact.bestCoord !== 'PASS' &&
    fact.playedCoord !== fact.bestCoord;
  const isBadActual = hasDivergence || fact.ptLoss >= VARIATION_THRESHOLDS.FACT_ACTUAL_BAD_MIN;
  const sep = locale === 'en' || locale === 'ko' ? '; ' : '；';
  const titleZh =
    source === 'mistake_alert'
      ? t('tacticalOverlay.titleMistake', { n: fact.moveNum, grade: fact.gradeLabelZh })
      : isTurningPoint
        ? t('tacticalOverlay.titleTurning', { n: fact.moveNum })
        : t('tacticalOverlay.titleReview', { n: fact.moveNum });

  return mapSlideToTacticalOverlay19(slide, {
    source,
    id,
    titleZh,
    ...(explanation ? { explanation } : {}),
    mapTabLabel: (br) =>
      br.key === 'best'
        ? t('tacticalOverlay.tabSolution')
        : isBadActual
          ? t('tacticalOverlay.tabActualLoss')
          : t('tacticalOverlay.tabActualFlow'),
    mapMetaBadge: (br) => {
      if (fact.ptLoss < VARIATION_THRESHOLDS.FACT_META_LOSS_MIN) return undefined;
      return br.key === 'best'
        ? t('tacticalOverlay.metaRecover', { loss: fact.ptLoss })
        : t('tacticalOverlay.metaLoss', { loss: fact.ptLoss });
    },
    mapHeadline: (br) =>
      br.key === 'best'
        ? firstBestWhy
        : fact.refutation
          ? `${firstActualWhy}${sep}${formatLocalizedRefutationClause(fact.refutation, 'rival', locale)}`
          : firstActualWhy,
  });
}

/**
 * 由错题闯关题目构建静态数字「正解变化 ⇄ 实战误着」对比模型
 */
export function buildTacticalOverlayFromDrill19(opts: {
  baseBoard: Board19;
  drill: DrillOverlayInput;
}): TacticalOverlayModel | null {
  const { baseBoard, drill } = opts;
  const t = i18n.getFixedT(getActiveLocale());
  const bestFirstCaptionZh =
    drill.ptLoss && drill.ptLoss >= VARIATION_THRESHOLDS.FACT_LOSS_DISPLAY_MIN
      ? t('tacticalOverlay.drillCaptionRecover', { loss: drill.ptLoss })
      : t('tacticalOverlay.drillCaptionDefault');

  const playedCoord =
    drill.playedCoord &&
    drill.playedCoord !== 'PASS' &&
    drill.playedCoord !== drill.expectedCoord
      ? drill.playedCoord
      : undefined;

  const slide = buildDrillSolutionSlide19({
    mistakeGameId: drill.mistakeGameId,
    mistakeMoveNum: drill.mistakeMoveNum,
    baseBoard,
    expectedCoord: drill.expectedCoord,
    ...(playedCoord ? { playedCoord } : {}),
    bestPv: drill.bestPv,
    playedPv: drill.playedPv,
    ...(drill.ptLoss !== undefined ? { ptLoss: drill.ptLoss } : {}),
    ...(drill.noteZh ? { noteZh: drill.noteZh } : {}),
    maxSteps: VARIATION_THRESHOLDS.DEFAULT_MAX_STEPS,
    bestFirstCaptionZh,
  });
  if (!slide) return null;

  return mapSlideToTacticalOverlay19(slide, {
    source: 'drill_solution',
    id: `drill_${drill.mistakeGameId}_${drill.mistakeMoveNum}`,
    titleZh: t('tacticalOverlay.drillTitle', { n: drill.mistakeMoveNum }),
    ...(drill.explanation ? { explanation: drill.explanation } : {}),
    mapTabLabel: (br) =>
      br.key === 'best'
        ? t('tacticalOverlay.drillTabSolution')
        : t('tacticalOverlay.drillTabActual'),
    mapMetaBadge: (br) => {
      if (!drill.ptLoss || drill.ptLoss < VARIATION_THRESHOLDS.FACT_LOSS_DISPLAY_MIN) {
        return undefined;
      }
      return br.key === 'best'
        ? t('tacticalOverlay.metaPlus', { loss: drill.ptLoss })
        : t('tacticalOverlay.metaMinus', { loss: drill.ptLoss });
    },
    mapHeadline: (br, steps) => {
      if (br.key === 'best') {
        return (
          steps[0]?.summaryZh ??
          t('tacticalOverlay.drillBestSummaryFallback', { coord: br.frames[0]!.coord })
        );
      }
      return (
        drill.noteZh ??
        steps[0]?.summaryZh ??
        t('tacticalOverlay.drillActualFallback', { coord: playedCoord ?? br.frames[0]!.coord })
      );
    },
  });
}

/**
 * 将既有的 PresentationSlide（评语跳转 / 教练演示工具）统一映射为静态数字透视模型
 */
export function buildTacticalOverlayFromSlide19(
  slide: PresentationSlide,
): TacticalOverlayModel | null {
  return mapSlideToTacticalOverlay19(slide, { source: 'demo' });
}
