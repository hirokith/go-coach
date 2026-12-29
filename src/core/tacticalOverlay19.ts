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
import { formatRefutationClauseZh, type MoveFactSheet, type PlayerColor } from '../../shared/types';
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
import { type PositionAnalysis19, REGION_ZH, regionOf19 } from './explain19';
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
        ? `胜率 ${wrPct}%`
        : scoreGap >= 0.2
          ? `-${scoreGap}目`
          : `胜率 ${wrPct}%`;

    const frames = simulateVariationFrames19({
      baseBoard,
      coords: pvCoords,
      tone: i === 0 ? 'good' : 'info',
      stepOverrides: {
        1: {
          badgeZh: i === 0 ? '推荐' : `候选${tag}`,
        },
      },
      maxSteps: 5,
    });

    if (frames.length === 0) continue;

    const steps = framesToStepItems(frames);
    const { allCapturedPoints, allAtariPoints } = summarizeCapturedAndAtari(baseBoard, frames);
    const regionZh = REGION_ZH[regionOf19(cand.move)];
    const firstSummary = steps[0]?.summaryZh ?? `在${regionZh}抢占要点`;
    const headlineZh =
      i === 0
        ? `首选 ${anchorCoord}（${regionZh}）· ${firstSummary}，当前行棋方胜率约 ${wrPct}%`
        : `备选 ${anchorCoord}（${regionZh}）· ${firstSummary}${scoreGap >= 0.2 ? `，较首选略亏约 ${scoreGap} 目` : ''}`;

    options.push({
      id: `opt_${tag.toLowerCase()}_${anchorCoord}`,
      tag,
      tabLabelZh: i === 0 ? `★ 首选 ${anchorCoord}` : `候选${tag} ${anchorCoord}`,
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
    titleZh: `第 ${moveNum + 1} 手 · AI 支一招`,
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

  if (bestCoords.length > 0 && bestPt !== null && bestPt !== PASS) {
    const firstBestWhy = fact.areaPurpose
      ? `抢占${fact.areaPurpose.regionZh}${fact.areaPurpose.kindZh}急所${fact.ptLoss >= 1 ? `，较实战挽回约 ${fact.ptLoss} 目` : ''}`
      : fact.ptLoss >= 1
        ? `全局最佳选点，较实战挽回约 ${fact.ptLoss} 目`
        : '符合棋理的稳健好点';

    const bestFrames = simulateVariationFrames19({
      baseBoard,
      coords: bestCoords,
      tone: 'good',
      stepOverrides: {
        1: {
          badgeZh: '正解',
          captionZh: firstBestWhy,
        },
      },
      maxSteps: 5,
    });

    if (bestFrames.length > 0) {
      const steps = framesToStepItems(bestFrames);
      const { allCapturedPoints, allAtariPoints } = summarizeCapturedAndAtari(
        baseBoard,
        bestFrames,
      );
      options.push({
        id: 'best',
        tag: '正',
        tabLabelZh: '✦ 推荐正解',
        ...(fact.ptLoss >= 0.8 ? { metaBadgeZh: `挽回 +${fact.ptLoss}目` } : {}),
        tone: 'good',
        anchorPt: bestFrames[0]!.pt,
        anchorCoord: bestFrames[0]!.coord,
        headlineZh: firstBestWhy,
        baseBoard,
        steps,
        allCapturedPoints,
        allAtariPoints,
        canCommitMove: false,
      });
    }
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
        ? `${fact.gradeLabelZh}（亏损 ${fact.ptLoss} 目），错失 ${fact.bestCoord} 要点`
        : `${fact.gradeLabelZh}`);
    const stepOverrides: Record<number, { badgeZh?: string; captionZh?: string }> = {
      1: {
        badgeZh: '实战',
        captionZh:
          fact.ptLoss >= 1 && !firstActualWhy.includes('目')
            ? `${firstActualWhy}（亏损 ${fact.ptLoss} 目）`
            : firstActualWhy,
      },
    };
    if (fact.refutation && actualCoords[1] === fact.refutation.replyCoord) {
      stepOverrides[2] = {
        badgeZh: '反击',
        captionZh: `对手反击，${fact.refutation.consequenceZh}`,
      };
    }

    const actualFrames = simulateVariationFrames19({
      baseBoard,
      coords: actualCoords,
      tone: hasDivergence || fact.ptLoss >= 1.2 ? 'bad' : 'info',
      stepOverrides,
      maxSteps: 5,
    });

    if (actualFrames.length > 0) {
      const steps = framesToStepItems(actualFrames);
      const { allCapturedPoints, allAtariPoints } = summarizeCapturedAndAtari(
        baseBoard,
        actualFrames,
      );
      const headlineZh = fact.refutation
        ? `${firstActualWhy}；${formatRefutationClauseZh(fact.refutation, '对手可')}`
        : firstActualWhy;
      options.push({
        id: 'actual',
        tag: '实',
        tabLabelZh: hasDivergence || fact.ptLoss >= 1.2 ? '⚠ 实战变化' : '实战进程',
        ...(fact.ptLoss >= 0.8 ? { metaBadgeZh: `亏 -${fact.ptLoss}目` } : {}),
        tone: hasDivergence || fact.ptLoss >= 1.2 ? 'bad' : 'alt',
        anchorPt: actualFrames[0]!.pt,
        anchorCoord: actualFrames[0]!.coord,
        headlineZh,
        baseBoard,
        steps,
        allCapturedPoints,
        allAtariPoints,
        canCommitMove: false,
      });
    }
  }

  if (options.length === 0) return null;

  const titleZh =
    source === 'mistake_alert'
      ? `第 ${fact.moveNum} 手 · ${fact.gradeLabelZh}提醒`
      : `第 ${fact.moveNum} 手${isTurningPoint ? ' · 胜负处' : ' · 棋理透视'}`;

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

  if (bestCoords.length > 0) {
    const bestFrames = simulateVariationFrames19({
      baseBoard,
      coords: bestCoords,
      tone: 'good',
      stepOverrides: {
        1: {
          badgeZh: '正解',
          captionZh:
            drill.ptLoss && drill.ptLoss >= 1
              ? `推荐正解，较实战挽回约 ${drill.ptLoss} 目`
              : '本题推荐正解起点',
        },
      },
      maxSteps: 5,
    });
    if (bestFrames.length > 0) {
      const steps = framesToStepItems(bestFrames);
      const { allCapturedPoints, allAtariPoints } = summarizeCapturedAndAtari(
        baseBoard,
        bestFrames,
      );
      options.push({
        id: 'best',
        tag: '正',
        tabLabelZh: '✦ 正解变化',
        ...(drill.ptLoss && drill.ptLoss >= 1 ? { metaBadgeZh: `+${drill.ptLoss}目` } : {}),
        tone: 'good',
        anchorPt: bestFrames[0]!.pt,
        anchorCoord: bestFrames[0]!.coord,
        headlineZh: steps[0]?.summaryZh ?? `推荐落点 ${bestFrames[0]!.coord}`,
        baseBoard,
        steps,
        allCapturedPoints,
        allAtariPoints,
        canCommitMove: false,
      });
    }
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
          badgeZh: '实战',
          ...(drill.noteZh ? { captionZh: drill.noteZh } : {}),
        },
      },
      maxSteps: 5,
    });
    if (actualFrames.length > 0) {
      const steps = framesToStepItems(actualFrames);
      const { allCapturedPoints, allAtariPoints } = summarizeCapturedAndAtari(
        baseBoard,
        actualFrames,
      );
      options.push({
        id: 'actual',
        tag: '实',
        tabLabelZh: '⚠ 实战误着',
        ...(drill.ptLoss && drill.ptLoss >= 1 ? { metaBadgeZh: `-${drill.ptLoss}目` } : {}),
        tone: 'bad',
        anchorPt: actualFrames[0]!.pt,
        anchorCoord: actualFrames[0]!.coord,
        headlineZh: drill.noteZh ?? steps[0]?.summaryZh ?? `实战落点 ${drill.playedCoord}`,
        baseBoard,
        steps,
        allCapturedPoints,
        allAtariPoints,
        canCommitMove: false,
      });
    }
  }

  if (options.length === 0) return null;

  return {
    id: `drill_${drill.mistakeGameId}_${drill.mistakeMoveNum}`,
    source: 'drill_solution',
    moveNum: drill.mistakeMoveNum,
    titleZh: `第 ${drill.mistakeMoveNum} 手 · 正解变化图`,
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

    options.push({
      id: br.key,
      tag,
      tabLabelZh:
        br.key === 'best'
          ? '✦ 推荐正解'
          : br.key === 'actual'
            ? '⚠ 实战变化'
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
