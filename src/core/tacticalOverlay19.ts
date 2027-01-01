/**
 * 棋盘内生战术透视数据模型与纯函数构建器 (19×19)
 *
 * 将 KataGo 多候选推荐（PositionAnalysis19）、单手四路棋理事实（MoveFactSheet）、
 * 错题闯关正解（DrillSessionState）以及评语/工具推演剧本（PresentationSlide）
 * 统一编译为可直接铺开在棋盘上的：
 * - 闪烁推荐信标（A / B / C 或 正 / 实）
 * - 静态数字编号变化模拟（1..5 黑白编号棋子，免动画一眼看清局部定型与提子结果）
 * - 棋盘侧翼锚定战术说明浮卡数据（自动避开战斗重心侧）
 */
import type { MoveFactSheet, PlayerColor } from '../../shared/types';
import { getActiveLocale, i18n } from '../i18n';
import {
  BLACK,
  type Board19,
  coordToPt,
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
  type PresentationSlide,
  type PresentationStepFrame,
  simulateVariationFrames19,
} from './presentation19';
import type { FullMistakeExplanation } from './progressiveHint19';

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
  const finalAtari =
    frames.length > 0 ? frames[frames.length - 1]!.atariTargetPoints : [];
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
    summaryZh: stripStepPrefix(f.captionZh),
    capturedPoints: [...f.capturedPoints],
    atariTargetPoints: [...f.atariTargetPoints],
  }));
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
  const { id, moveNum, baseBoard, analysis, canCommitMove, maxCandidates = 3 } = opts;
  const topVisits = analysis.moves[0]?.visits ?? 0;
  const moverSign = baseBoard.toPlay === BLACK ? 1 : -1;

  const picked = analysis.moves.filter((cand, idx) => {
    if (cand.move === PASS) return false;
    if (baseBoard.color[cand.move] !== EMPTY || !baseBoard.isLegal(cand.move, baseBoard.toPlay)) {
      return false;
    }
    if (idx === 0) return true;
    return cand.visits >= Math.max(1, topVisits * 0.05) || cand.prior >= 0.04;
  });

  if (picked.length === 0) return null;

  const topLead = picked[0]!.blackScoreLead * moverSign;
  const limited = picked.slice(0, Math.max(1, Math.min(3, maxCandidates)));
  const options: TacticalOptionBranch[] = [];

  const t = i18n.getFixedT(getActiveLocale());
  for (let i = 0; i < limited.length; i++) {
    const cand = limited[i]!;
    const tag = CANDIDATE_TAGS[i] ?? 'C';
    const anchorCoord = ptToCoord(cand.move);
    const pvCoords = [anchorCoord, ...cand.pv.slice(0, 4).map(ptToCoord)];
    const wrPct = Math.round(
      (baseBoard.toPlay === BLACK ? cand.blackWinrate : 1 - cand.blackWinrate) * 100,
    );
    const scoreGap = +(topLead - cand.blackScoreLead * moverSign).toFixed(1);
    const metaBadgeZh =
      i === 0
        ? t('tacticalOverlay.wrPct', { wr: wrPct })
        : scoreGap >= 0.2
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
      maxSteps: 5,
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
        : scoreGap >= 0.2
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

function buildOptionFromFrames(args: {
  id: string;
  tag: TacticalOptionTag;
  tabLabelZh: string;
  metaBadgeZh?: string;
  tone: TacticalOptionTone;
  headlineZh: string;
  baseBoard: Board19;
  frames: PresentationStepFrame[];
  canCommitMove?: boolean;
}): TacticalOptionBranch | null {
  if (args.frames.length === 0) return null;
  const steps = framesToStepItems(args.frames);
  const { allCapturedPoints, allAtariPoints } = summarizeCapturedAndAtari(
    args.baseBoard,
    args.frames,
  );
  return {
    id: args.id,
    tag: args.tag,
    tabLabelZh: args.tabLabelZh,
    ...(args.metaBadgeZh ? { metaBadgeZh: args.metaBadgeZh } : {}),
    tone: args.tone,
    anchorPt: args.frames[0]!.pt,
    anchorCoord: args.frames[0]!.coord,
    headlineZh: args.headlineZh,
    baseBoard: args.baseBoard,
    steps,
    allCapturedPoints,
    allAtariPoints,
    canCommitMove: args.canCommitMove ?? false,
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
  const options: TacticalOptionBranch[] = [];

  const playedPt = coordToPt(fact.playedCoord);
  const bestPt = coordToPt(fact.bestCoord);
  const hasDivergence =
    fact.playedCoord !== 'PASS' &&
    fact.bestCoord !== 'PASS' &&
    fact.playedCoord !== fact.bestCoord;

  const bestCoords =
    fact.bestPv.length > 0
      ? fact.bestPv.slice(0, 5)
      : fact.bestCoord && fact.bestCoord !== 'PASS'
        ? [fact.bestCoord]
        : [];

  const t = i18n.getFixedT(getActiveLocale());
  if (bestCoords.length > 0 && bestPt !== null && bestPt !== PASS) {
    const firstBestWhy = fact.areaPurpose
      ? fact.ptLoss >= 1
        ? t('presentation.solutionCaptionAreaGain', {
            region: fact.areaPurpose.regionZh,
            kind: fact.areaPurpose.kindZh,
            loss: fact.ptLoss,
          })
        : t('presentation.solutionCaptionArea', {
            region: fact.areaPurpose.regionZh,
            kind: fact.areaPurpose.kindZh,
          })
      : fact.ptLoss >= 1
        ? t('presentation.solutionCaptionBest', { loss: fact.ptLoss })
        : t('presentation.solutionCaptionGood');

    const bestFrames = simulateVariationFrames19({
      baseBoard,
      coords: bestCoords,
      tone: 'good',
      stepOverrides: {
        1: {
          badgeZh: t('presentation.badgeSolution'),
          captionZh: firstBestWhy,
        },
      },
      maxSteps: 5,
    });

    const bestOpt = buildOptionFromFrames({
      id: 'best',
      tag: '正',
      tabLabelZh: t('tacticalOverlay.tabSolution'),
      ...(fact.ptLoss >= 0.8
        ? { metaBadgeZh: t('tacticalOverlay.metaRecover', { loss: fact.ptLoss }) }
        : {}),
      tone: 'good',
      headlineZh: firstBestWhy,
      baseBoard,
      frames: bestFrames,
    });
    if (bestOpt) options.push(bestOpt);
  }

  if (
    fact.playedCoord !== 'PASS' &&
    playedPt !== null &&
    playedPt !== PASS &&
    (hasDivergence || fact.ptLoss >= 0.8 || fact.playedPv.length > 0)
  ) {
    const actualCoords = [fact.playedCoord, ...fact.playedPv.slice(0, 4)];
    const firstActualWhy =
      fact.tacticalNotesZh[0] ??
      (fact.ptLoss >= 1
        ? t('presentation.actualCaptionMissed', {
            grade: fact.gradeLabelZh,
            loss: fact.ptLoss,
            best: fact.bestCoord,
          })
        : `${fact.gradeLabelZh}`);
    const stepOverrides: Record<number, { badgeZh?: string; captionZh?: string }> = {
      1: {
        badgeZh: t('presentation.badgeActual'),
        captionZh:
          fact.ptLoss >= 1 && !/目|pts/i.test(firstActualWhy)
            ? t('presentation.actualCaptionLossSuffix', {
                why: firstActualWhy,
                loss: fact.ptLoss,
              })
            : firstActualWhy,
      },
    };
    if (fact.refutation && actualCoords[1] === fact.refutation.replyCoord) {
      stepOverrides[2] = {
        badgeZh: t('presentation.badgeCounter'),
        captionZh: t('presentation.counterCaption', {
          consequence: fact.refutation.consequenceZh,
        }),
      };
    }

    const actualFrames = simulateVariationFrames19({
      baseBoard,
      coords: actualCoords,
      tone: hasDivergence || fact.ptLoss >= 1.2 ? 'bad' : 'info',
      stepOverrides,
      maxSteps: 5,
    });

    const sep = getActiveLocale() === 'en' || getActiveLocale() === 'ko' ? '; ' : '；';
    const actualOpt = buildOptionFromFrames({
      id: 'actual',
      tag: '实',
      tabLabelZh:
        hasDivergence || fact.ptLoss >= 1.2
          ? t('tacticalOverlay.tabActualLoss')
          : t('tacticalOverlay.tabActualFlow'),
      ...(fact.ptLoss >= 0.8
        ? { metaBadgeZh: t('tacticalOverlay.metaLoss', { loss: fact.ptLoss }) }
        : {}),
      tone: hasDivergence || fact.ptLoss >= 1.2 ? 'bad' : 'alt',
      headlineZh: fact.refutation
        ? `${firstActualWhy}${sep}${formatLocalizedRefutationClause(fact.refutation, 'rival')}`
        : firstActualWhy,
      baseBoard,
      frames: actualFrames,
    });
    if (actualOpt) options.push(actualOpt);
  }

  if (options.length === 0) return null;

  const titleZh =
    source === 'mistake_alert'
      ? t('tacticalOverlay.titleMistake', { n: fact.moveNum, grade: fact.gradeLabelZh })
      : isTurningPoint
        ? t('tacticalOverlay.titleTurning', { n: fact.moveNum })
        : t('tacticalOverlay.titleReview', { n: fact.moveNum });

  return {
    id,
    source,
    moveNum: fact.moveNum,
    titleZh,
    options,
    defaultOptionId: options[0]!.id,
    preferredSide: computePreferredSide(options[0]!.steps),
    ...(explanation ? { explanation } : {}),
  };
}

/**
 * 由错题闯关题目构建静态数字「正解变化 ⇄ 实战误着」对比模型
 */
export function buildTacticalOverlayFromDrill19(opts: {
  baseBoard: Board19;
  drill: DrillOverlayInput;
}): TacticalOverlayModel | null {
  const { baseBoard, drill } = opts;
  const options: TacticalOptionBranch[] = [];

  const bestCoords =
    drill.bestPv.length > 0
      ? drill.bestPv.slice(0, 5)
      : drill.expectedCoord && drill.expectedCoord !== 'PASS'
        ? [drill.expectedCoord]
        : [];

  const t = i18n.getFixedT(getActiveLocale());
  if (bestCoords.length > 0) {
    const bestFrames = simulateVariationFrames19({
      baseBoard,
      coords: bestCoords,
      tone: 'good',
      stepOverrides: {
        1: {
          badgeZh: t('presentation.badgeSolution'),
          captionZh:
            drill.ptLoss && drill.ptLoss >= 1
              ? t('tacticalOverlay.drillCaptionRecover', { loss: drill.ptLoss })
              : t('tacticalOverlay.drillCaptionDefault'),
        },
      },
      maxSteps: 5,
    });
    const bestOpt = buildOptionFromFrames({
      id: 'best',
      tag: '正',
      tabLabelZh: t('tacticalOverlay.drillTabSolution'),
      ...(drill.ptLoss && drill.ptLoss >= 1
        ? { metaBadgeZh: t('tacticalOverlay.metaPlus', { loss: drill.ptLoss }) }
        : {}),
      tone: 'good',
      headlineZh:
        bestFrames.length > 0
          ? (framesToStepItems(bestFrames)[0]?.summaryZh ??
            t('tacticalOverlay.drillBestSummaryFallback', { coord: bestFrames[0]!.coord }))
          : '',
      baseBoard,
      frames: bestFrames,
    });
    if (bestOpt) options.push(bestOpt);
  }

  if (
    drill.playedCoord &&
    drill.playedCoord !== 'PASS' &&
    drill.playedCoord !== drill.expectedCoord
  ) {
    const actualCoords = [drill.playedCoord, ...drill.playedPv.slice(0, 4)];
    const actualFrames = simulateVariationFrames19({
      baseBoard,
      coords: actualCoords,
      tone: 'bad',
      stepOverrides: {
        1: {
          badgeZh: t('presentation.badgeActual'),
          ...(drill.noteZh ? { captionZh: drill.noteZh } : {}),
        },
      },
      maxSteps: 5,
    });
    const actualOpt = buildOptionFromFrames({
      id: 'actual',
      tag: '实',
      tabLabelZh: t('tacticalOverlay.drillTabActual'),
      ...(drill.ptLoss && drill.ptLoss >= 1
        ? { metaBadgeZh: t('tacticalOverlay.metaMinus', { loss: drill.ptLoss }) }
        : {}),
      tone: 'bad',
      headlineZh:
        drill.noteZh ??
        (actualFrames.length > 0 ? framesToStepItems(actualFrames)[0]?.summaryZh : undefined) ??
        t('tacticalOverlay.drillActualFallback', { coord: drill.playedCoord }),
      baseBoard,
      frames: actualFrames,
    });
    if (actualOpt) options.push(actualOpt);
  }

  if (options.length === 0) return null;

  return {
    id: `drill_${drill.mistakeGameId}_${drill.mistakeMoveNum}`,
    source: 'drill_solution',
    moveNum: drill.mistakeMoveNum,
    titleZh: t('tacticalOverlay.drillTitle', { n: drill.mistakeMoveNum }),
    options,
    defaultOptionId: options[0]!.id,
    preferredSide: computePreferredSide(options[0]!.steps),
    ...(drill.explanation ? { explanation: drill.explanation } : {}),
  };
}

/**
 * 将既有的 PresentationSlide（评语跳转 / 教练演示工具）统一映射为静态数字透视模型
 */
export function buildTacticalOverlayFromSlide19(
  slide: PresentationSlide,
): TacticalOverlayModel | null {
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

    const t = i18n.getFixedT(getActiveLocale());
    options.push({
      id: br.key,
      tag,
      tabLabelZh:
        br.key === 'best'
          ? t('tacticalOverlay.tabSolution')
          : br.key === 'actual'
            ? t('tacticalOverlay.tabActualLoss')
            : `✦ ${br.labelZh}`,
      ...(isActual && slide.lossLabelZh ? { metaBadgeZh: slide.lossLabelZh } : {}),
      tone,
      anchorPt: br.frames[0]!.pt,
      anchorCoord: br.frames[0]!.coord,
      headlineZh: steps[0]?.summaryZh ?? br.labelZh,
      baseBoard: br.baseBoard,
      steps,
      allCapturedPoints,
      allAtariPoints,
      canCommitMove: false,
    });
  }

  if (options.length === 0) return null;

  const defaultOpt =
    options.find((o) => o.id === slide.defaultBranchKey) ?? options[0]!;

  return {
    id: slide.id,
    source: 'demo',
    moveNum: slide.moveNum,
    titleZh: slide.titleZh,
    options,
    defaultOptionId: defaultOpt.id,
    preferredSide: computePreferredSide(defaultOpt.steps),
  };
}
