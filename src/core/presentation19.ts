/**
 * 棋盘叠加式“视频 / PPT 幻灯”走势推演引擎 (19×19)
 *
 * 将 KataGo 四路对比事实（MoveFactSheet / KeyMoments）、教练工具演示（BoardDemoInstruction）
 * 或历史评语正文中的着法序列，统一编译为可在棋盘上逐帧真实模拟（含提子、打吃高亮、连线轨迹与分步字幕）的幻灯剧本。
 */
import type { AppLocale } from '../../shared/i18n';
import type { BoardDemoInstruction, KeyMomentItem, MoveFactSheet } from '../../shared/types';
import { getActiveLocale, i18n } from '../i18n';
import {
  BLACK,
  type Board19,
  coordToPt,
  D4,
  EMPTY,
  PASS,
  POINTS,
  ptToCoord,
  ptX,
  ptY,
  type StoneNumColor,
  WHITE,
} from './board19';
import {
  collectAtariEnemyPoints19,
  collectCapturedPoints19,
  lineHeight19,
  regionOf19,
} from './tactics/geometry';
import {
  createGoCoordScanRegex,
  createMoveNumMentionRegex,
  VARIATION_THRESHOLDS,
} from './tactics/thresholds';

export type PresentationTone = 'good' | 'bad' | 'info';
export type PresentationBranchKey = 'best' | 'actual' | 'demo';

export interface PresentationCompareMarker {
  pt: number;
  coord: string;
  labelZh: string;
  tone: 'good' | 'bad';
}

export interface PresentationStepFrame {
  step: number;
  pt: number;
  coord: string;
  color: StoneNumColor;
  tone: PresentationTone;
  badgeZh?: string;
  /** 不含“① 黑 Q16：”步骤前缀的结构化短说明，供战术浮层直接复用避免反解析文案 */
  summaryZh?: string;
  captionZh: string;
  capturedPoints: number[];
  atariTargetPoints: number[];
  boardAfter: Board19;
}

export interface PresentationBranch {
  key: PresentationBranchKey;
  labelZh: string;
  tone: PresentationTone;
  baseBoard: Board19;
  compareMarker?: PresentationCompareMarker;
  frames: PresentationStepFrame[];
}

export interface PresentationSlide {
  id: string;
  moveNum: number;
  titleZh: string;
  lossLabelZh?: string;
  isTurningPoint?: boolean;
  branches: PresentationBranch[];
  defaultBranchKey: PresentationBranchKey;
  moment?: KeyMomentItem;
}

const CIRCLED_NUMS = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧'] as const;

function stepPrefix(step: number, color: StoneNumColor, coord: string): string {
  const num = CIRCLED_NUMS[step - 1] ?? `${step}.`;
  const t = i18n.getFixedT(getActiveLocale());
  const colorLabel = color === BLACK ? t('common.blackStone') : t('common.whiteStone');
  return `${num} ${colorLabel} ${coord}`;
}

function describeGenericStep19(
  beforeBoard: Board19,
  afterBoard: Board19,
  p: number,
  color: StoneNumColor,
  capturedPoints: readonly number[],
  atariTargetPoints: readonly number[],
  rescuedFriendly: boolean,
): { summaryZh: string; tacticalBadge?: string } {
  const t = i18n.getFixedT(getActiveLocale());
  const oppLabel = color === BLACK ? t('presentation.oppWhite') : t('presentation.oppBlack');
  if (capturedPoints.length > 0) {
    return {
      summaryZh: t('presentation.capture', { opp: oppLabel, count: capturedPoints.length }),
      tacticalBadge: t('presentation.badgeCapture'),
    };
  }
  if (atariTargetPoints.length >= 2) {
    const c1 = ptToCoord(atariTargetPoints[0]!);
    return {
      summaryZh: t('presentation.atariGroup', { coord: c1, opp: oppLabel }),
      tacticalBadge: t('presentation.badgeAtari'),
    };
  }
  if (atariTargetPoints.length === 1) {
    const c1 = ptToCoord(atariTargetPoints[0]!);
    return {
      summaryZh: t('presentation.atariSingle', { coord: c1 }),
      tacticalBadge: t('presentation.badgeAtari'),
    };
  }
  if (rescuedFriendly) {
    return {
      summaryZh: t('presentation.extend', { libs: afterBoard.libCount(p) }),
      tacticalBadge: t('presentation.badgeExtend'),
    };
  }

  let touchesOpp = false;
  let connectsFriend = false;
  const opp: StoneNumColor = color === BLACK ? WHITE : BLACK;
  for (const d of D4) {
    const nb = p + d;
    if (beforeBoard.color[nb] === opp) touchesOpp = true;
    if (beforeBoard.color[nb] === color) connectsFriend = true;
  }

  const reg = t(`regions.${regionOf19(p)}`);
  const line = lineHeight19(p);
  if (touchesOpp && connectsFriend) {
    return { summaryZh: t('presentation.haneAttach', { region: reg }) };
  }
  if (touchesOpp) {
    return { summaryZh: t('presentation.attachPress', { region: reg }) };
  }
  if (connectsFriend) {
    return { summaryZh: t('presentation.solidShape', { region: reg }) };
  }
  if (line === 3) {
    return { summaryZh: t('presentation.line3', { region: reg }) };
  }
  if (line === 4) {
    return { summaryZh: t('presentation.line4', { region: reg }) };
  }
  return { summaryZh: t('presentation.develop', { region: reg }) };
}

export interface StepOverrideMeta {
  captionZh?: string;
  badgeZh?: string;
}

/** 统一解析正解/推荐变化序列（优先取 PV，退回单个有效坐标，排除 PASS） */
export function resolveVariationCoords19(
  primaryCoord: string | undefined,
  pv: readonly string[],
  maxSteps: number = VARIATION_THRESHOLDS.DEFAULT_MAX_STEPS,
): string[] {
  if (pv.length > 0) return pv.slice(0, maxSteps);
  if (primaryCoord && primaryCoord !== 'PASS') return [primaryCoord];
  return [];
}

/** 统一解析 MoveFactSheet 正解首手文案（供幻灯与战术浮层共用） */
export function resolveFactBestFirstCaption19(fact: MoveFactSheet, locale?: AppLocale): string {
  const t = i18n.getFixedT(locale ?? getActiveLocale());
  if (fact.areaPurpose) {
    return fact.ptLoss >= VARIATION_THRESHOLDS.FACT_LOSS_DISPLAY_MIN
      ? t('presentation.solutionCaptionAreaGain', {
          region: fact.areaPurpose.regionZh,
          kind: fact.areaPurpose.kindZh,
          loss: fact.ptLoss,
        })
      : t('presentation.solutionCaptionArea', {
          region: fact.areaPurpose.regionZh,
          kind: fact.areaPurpose.kindZh,
        });
  }
  return fact.ptLoss >= VARIATION_THRESHOLDS.FACT_LOSS_DISPLAY_MIN
    ? t('presentation.solutionCaptionBest', { loss: fact.ptLoss })
    : t('presentation.solutionCaptionGood');
}

/** 统一解析 MoveFactSheet 实战首手文案（供幻灯与战术浮层共用） */
export function resolveFactActualFirstCaption19(fact: MoveFactSheet, locale?: AppLocale): string {
  const t = i18n.getFixedT(locale ?? getActiveLocale());
  return (
    fact.tacticalNotesZh[0] ??
    (fact.ptLoss >= VARIATION_THRESHOLDS.FACT_LOSS_DISPLAY_MIN
      ? t('presentation.actualCaptionMissed', {
          grade: fact.gradeLabelZh,
          loss: fact.ptLoss,
          best: fact.bestCoord,
        })
      : `${fact.gradeLabelZh}`)
  );
}

/**
 * 在真实 19×19 棋盘上逐帧模拟落子序列，精确追踪每一步的提子、打吃、救子与棋盘快照
 */
export function simulateVariationFrames19(opts: {
  baseBoard: Board19;
  coords: readonly string[];
  tone: PresentationTone;
  stepOverrides?: Readonly<Record<number, StepOverrideMeta>>;
  maxSteps?: number;
}): PresentationStepFrame[] {
  const {
    baseBoard,
    coords,
    tone,
    stepOverrides,
    maxSteps = VARIATION_THRESHOLDS.DEFAULT_MAX_STEPS,
  } = opts;
  const sim = baseBoard.clone();
  const frames: PresentationStepFrame[] = [];

  for (const rawCoord of coords) {
    if (frames.length >= maxSteps) break;
    if (!rawCoord?.trim()) continue;
    const p = coordToPt(rawCoord);
    if (p === null) continue;
    if (p === PASS) {
      // KataGo PV 含停一手时必须同步翻转行棋方并清除劫争，确保后续手颜色正确
      sim.play(PASS);
      continue;
    }

    const mover = sim.toPlay;
    if (sim.color[p] !== EMPTY || !sim.isLegal(p, mover)) {
      break;
    }

    const beforeStep = sim.clone();
    const opp: StoneNumColor = mover === BLACK ? WHITE : BLACK;

    // 检查此手是否救出原本处于 1 口气被打吃的己方棋块
    let hadFriendlyAtariNeighbor = false;
    for (const d of D4) {
      const nb = p + d;
      if (beforeStep.color[nb] === mover && beforeStep.libCount(nb) === 1) {
        hadFriendlyAtariNeighbor = true;
        break;
      }
    }

    sim.play(p);

    const capturedPoints = collectCapturedPoints19(beforeStep, sim, opp);
    const atariTargetPoints = collectAtariEnemyPoints19(sim, p, opp);
    const rescuedFriendly = hadFriendlyAtariNeighbor && sim.libCount(p) >= 2;
    const step = frames.length + 1;
    const coord = ptToCoord(p);
    const autoDesc = describeGenericStep19(
      beforeStep,
      sim,
      p,
      mover,
      capturedPoints,
      atariTargetPoints,
      rescuedFriendly,
    );

    const override = stepOverrides?.[step];
    const prefix = stepPrefix(step, mover, coord);
    const summaryZh = override?.captionZh ?? autoDesc.summaryZh;
    const captionZh = `${prefix}：${summaryZh}`;
    const badgeZh = override?.badgeZh ?? autoDesc.tacticalBadge;

    frames.push({
      step,
      pt: p,
      coord,
      color: mover,
      tone,
      ...(badgeZh ? { badgeZh } : {}),
      summaryZh,
      captionZh,
      capturedPoints,
      atariTargetPoints,
      boardAfter: sim.clone(),
    });
  }

  return frames;
}

/**
 * 由单手棋理事实表（MoveFactSheet）构建包含“正解推演”与“实战吃亏”双分支的棋盘幻灯
 */
export function buildSlideFromFactSheet19(opts: {
  id: string;
  baseBoard: Board19;
  fact: MoveFactSheet;
  isTurningPoint?: boolean;
  moment?: KeyMomentItem;
  maxSteps?: number;
  bestFirstCaptionZh?: string;
  actualFirstCaptionZh?: string;
}): PresentationSlide | null {
  const {
    id,
    baseBoard,
    fact,
    isTurningPoint = false,
    moment,
    maxSteps = VARIATION_THRESHOLDS.DEFAULT_MAX_STEPS,
  } = opts;
  const branches: PresentationBranch[] = [];

  const bestCoords = resolveVariationCoords19(fact.bestCoord, fact.bestPv, maxSteps);
  const playedPt = coordToPt(fact.playedCoord);
  const bestPt = coordToPt(fact.bestCoord);
  const hasDivergence =
    fact.playedCoord !== 'PASS' &&
    fact.bestCoord !== 'PASS' &&
    fact.playedCoord !== fact.bestCoord;

  const locale = getActiveLocale();
  const t = i18n.getFixedT(locale);
  if (bestCoords.length > 0 && bestPt !== null && bestPt !== PASS) {
    const firstBestWhy = opts.bestFirstCaptionZh ?? resolveFactBestFirstCaption19(fact, locale);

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
      maxSteps,
    });

    if (bestFrames.length > 0) {
      branches.push({
        key: 'best',
        labelZh: t('presentation.labelSolutionVar'),
        tone: 'good',
        baseBoard,
        ...(hasDivergence && playedPt !== null && playedPt !== PASS
          ? {
              compareMarker: {
                pt: playedPt,
                coord: fact.playedCoord,
                labelZh: t('presentation.labelActual'),
                tone: 'bad',
              },
            }
          : {}),
        frames: bestFrames,
      });
    }
  }

  const showActualBranch =
    fact.playedCoord !== 'PASS' &&
    playedPt !== null &&
    playedPt !== PASS &&
    (hasDivergence ||
      fact.ptLoss >= VARIATION_THRESHOLDS.FACT_META_LOSS_MIN ||
      fact.playedPv.length > 0);

  if (showActualBranch) {
    const actualCoords = [fact.playedCoord, ...fact.playedPv.slice(0, Math.max(0, maxSteps - 1))];
    const firstActualWhy =
      opts.actualFirstCaptionZh ?? resolveFactActualFirstCaption19(fact, locale);

    const stepOverrides: Record<number, StepOverrideMeta> = {
      1: {
        badgeZh: t('presentation.badgeActual'),
        captionZh:
          fact.ptLoss >= VARIATION_THRESHOLDS.FACT_LOSS_DISPLAY_MIN && !/目|pts/i.test(firstActualWhy)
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

    const isBadActual = hasDivergence || fact.ptLoss >= VARIATION_THRESHOLDS.FACT_ACTUAL_BAD_MIN;
    const actualFrames = simulateVariationFrames19({
      baseBoard,
      coords: actualCoords,
      tone: isBadActual ? 'bad' : 'info',
      stepOverrides,
      maxSteps,
    });

    if (actualFrames.length > 0) {
      branches.push({
        key: 'actual',
        labelZh: isBadActual ? t('presentation.labelActualLoss') : t('presentation.labelActualFlow'),
        tone: isBadActual ? 'bad' : 'info',
        baseBoard,
        ...(hasDivergence && bestPt !== null && bestPt !== PASS
          ? {
              compareMarker: {
                pt: bestPt,
                coord: fact.bestCoord,
                labelZh: t('presentation.labelSolution'),
                tone: 'good',
              },
            }
          : {}),
        frames: actualFrames,
      });
    }
  }

  if (branches.length === 0) return null;

  return {
    id,
    moveNum: fact.moveNum,
    titleZh: isTurningPoint
      ? t('presentation.moveTitleTurning', { n: fact.moveNum })
      : t('presentation.moveTitle', { n: fact.moveNum }),
    ...(fact.ptLoss >= VARIATION_THRESHOLDS.FACT_LOSS_DISPLAY_MIN
      ? { lossLabelZh: t('presentation.lossLabel', { loss: fact.ptLoss }) }
      : {}),
    isTurningPoint,
    branches,
    defaultBranchKey: branches[0]!.key,
    ...(moment ? { moment } : {}),
  };
}

/**
 * 由教练工具调用的 BoardDemoInstruction 构建棋盘单幕推演幻灯
 */
export function buildSlideFromBoardDemo19(opts: {
  id: string;
  moveNum: number;
  baseBoard: Board19;
  demo: BoardDemoInstruction;
  titleZh?: string;
}): PresentationSlide | null {
  const { id, moveNum, baseBoard, demo, titleZh } = opts;
  const badHl = demo.highlights?.find((h) => h.tone === 'bad');
  const goodHl = demo.highlights?.find((h) => h.tone === 'good');

  const coords =
    demo.moves.length > 0
      ? demo.moves
      : goodHl
        ? [goodHl.coord]
        : demo.highlights?.[0]
          ? [demo.highlights[0].coord]
          : [];

  const t = i18n.getFixedT(getActiveLocale());
  const frames = simulateVariationFrames19({
    baseBoard,
    coords,
    tone: 'good',
    stepOverrides: goodHl?.label
      ? {
          1: {
            badgeZh: goodHl.label,
          },
        }
      : {
          1: {
            badgeZh: t('presentation.badgeRecommend'),
          },
        },
  });

  if (frames.length === 0) return null;

  const badPt = badHl ? coordToPt(badHl.coord) : null;

  return {
    id,
    moveNum,
    titleZh:
      titleZh ??
      (moveNum > 0
        ? t('presentation.moveDemoTitle', { n: moveNum })
        : t('presentation.demoTitleDefault')),
    branches: [
      {
        key: 'demo',
        labelZh: t('presentation.labelVarFlow'),
        tone: 'good',
        baseBoard,
        ...(badHl && badPt !== null && badPt !== PASS && badHl.coord !== frames[0]!.coord
          ? {
              compareMarker: {
                pt: badPt,
                coord: badHl.coord,
                labelZh: badHl.label || t('presentation.labelActual'),
                tone: 'bad',
              },
            }
          : {}),
        frames,
      },
    ],
    defaultBranchKey: 'demo',
  };
}

const COUNTERFACTUAL_SPLIT_RE =
  /(?:当时若能|当时如果|当时应|其实这时候应该|其实刚才|如果走在|如果黑棋自己先|如果白棋自己先|若能果断|应优先在|更推荐下在)/;
const MISSED_POINT_PREFIX_RE = /(?:错过|漏过|放过|错失)[^。，；\n]{0,12}$/;

/**
 * 提取评语文本中按段落/重点提及的手数列表（用于把历史文字复盘一键变成多幕 PPT 幻灯）
 */
export function extractProseMoveNumbers19(text: string): number[] {
  const seen = new Set<number>();
  const result: number[] = [];
  for (const match of text.matchAll(createMoveNumMentionRegex())) {
    const n = Number(match[1] ?? match[2] ?? match[3] ?? match[4]);
    if (n > 0 && !seen.has(n)) {
      seen.add(n);
      result.push(n);
    }
  }
  return result;
}

/** 从评语全文切分出针对指定手数的段落 */
export function splitProseSectionForMove(fullText: string, moveNum: number): string {
  const targetRe = new RegExp(`第\\s*${moveNum}\\s*手`);
  const startMatch = targetRe.exec(fullText);
  if (!startMatch) return fullText;
  const tail = fullText.slice(startMatch.index);
  for (const m of tail.matchAll(/第\s*(\d{1,3})\s*手/g)) {
    if ((m.index ?? 0) > 0 && Number(m[1]) !== moveNum) {
      return tail.slice(0, m.index);
    }
  }
  return tail;
}

function collectLegalSequenceFromClause19(
  startBoard: Board19,
  clause: string,
  opts: { skipMissedCoords?: boolean; initialMovePt?: number } = {},
): string[] {
  const sim = startBoard.clone();
  const seq: string[] = [];

  if (opts.initialMovePt !== undefined && opts.initialMovePt !== PASS) {
    if (sim.color[opts.initialMovePt] === EMPTY && sim.isLegal(opts.initialMovePt, sim.toPlay)) {
      sim.play(opts.initialMovePt);
      seq.push(ptToCoord(opts.initialMovePt));
    }
  }

  for (const m of clause.matchAll(createGoCoordScanRegex())) {
    if (seq.length >= VARIATION_THRESHOLDS.DEFAULT_MAX_STEPS) break;
    const coord = m[1]!;
    if (seq[seq.length - 1] === coord) continue;

    const matchIndex = m.index ?? 0;
    const prefix = clause.slice(Math.max(0, matchIndex - 16), matchIndex);
    if (opts.skipMissedCoords && MISSED_POINT_PREFIX_RE.test(prefix)) {
      continue;
    }

    // 若前文紧邻明确指定了执子方（如“白棋立刻在 E1”），校验当前轮走方一致，过滤被提及的参考坐标
    const lastBlackIdx = prefix.lastIndexOf('黑');
    const lastWhiteIdx = prefix.lastIndexOf('白');
    if (lastBlackIdx >= 0 || lastWhiteIdx >= 0) {
      const explicitColor: StoneNumColor = lastBlackIdx > lastWhiteIdx ? BLACK : WHITE;
      // 注意排除“打吃黑棋 E2”这类宾语描述：仅在“黑棋/白棋”后紧跟动词而非“打吃/提掉”宾语时强制校验
      const afterColor = prefix.slice(Math.max(lastBlackIdx, lastWhiteIdx));
      const isVictimMention = /(?:打吃|提掉|吃住|断开)\s*[黑白]/.test(prefix);
      if (!isVictimMention && !afterColor.includes('，') && sim.toPlay !== explicitColor) {
        continue;
      }
    }

    const p = coordToPt(coord);
    if (p === null || p === PASS) continue;
    // 盘面已有子的坐标（例如“打吃 E2 一子”中的 E2）自动被 color[p] === EMPTY 过滤
    if (sim.color[p] === EMPTY && sim.isLegal(p, sim.toPlay)) {
      sim.play(p);
      seq.push(coord);
    }
  }

  return seq;
}

/**
 * 从历史评语单手段落 + 棋谱节点盘面即时提取合法的“正解推演”与“实战吃亏”幻灯（无需重新请求大模型）
 */
export function buildFallbackSlideFromProse19(opts: {
  id: string;
  moveNum: number;
  beforeBoard: Board19;
  actualMovePt: number;
  proseSection: string;
}): PresentationSlide | null {
  const { id, moveNum, beforeBoard, actualMovePt, proseSection } = opts;
  if (actualMovePt === PASS || beforeBoard.color[actualMovePt] !== EMPTY) return null;

  const actualCoord = ptToCoord(actualMovePt);
  const isTurningPoint = /转折点|胜负处/.test(proseSection);

  // 尝试切分实战描述与推荐假设描述（兼容“先讲推荐、再讲实战”与“先讲实战、再讲推荐”两种语序）
  let bestClause = '';
  let actualClause = proseSection;

  const actualSplitIdx = proseSection.search(/实战[黑白]?棋?(?:走了|下在)?/);
  const cfMatch = COUNTERFACTUAL_SPLIT_RE.exec(proseSection);

  if (cfMatch && actualSplitIdx >= 0) {
    if (cfMatch.index < actualSplitIdx) {
      bestClause = proseSection.slice(cfMatch.index, actualSplitIdx);
      actualClause = proseSection.slice(actualSplitIdx);
    } else {
      actualClause = proseSection.slice(actualSplitIdx, cfMatch.index);
      bestClause = proseSection.slice(cfMatch.index);
    }
  } else if (cfMatch) {
    actualClause = proseSection.slice(0, cfMatch.index);
    bestClause = proseSection.slice(cfMatch.index);
  }

  // 若推荐子句为空，尝试捕获“错过了 E6 的要点 / 放过了 O10 的急所”中的单点推荐
  let bestCoords = bestClause ? collectLegalSequenceFromClause19(beforeBoard, bestClause) : [];
  if (bestCoords.length === 0) {
    const missedMatch =
      /(?:错过|漏过|放过|错失|优先在)[^。，；\n]{0,10}?([A-HJ-T](?:1[0-9]|[1-9]))/.exec(
        proseSection,
      );
    if (missedMatch?.[1]) {
      bestCoords = collectLegalSequenceFromClause19(beforeBoard, missedMatch[1]);
    }
  }

  const actualCoords = collectLegalSequenceFromClause19(beforeBoard, actualClause, {
    skipMissedCoords: true,
    initialMovePt: actualMovePt,
  });

  const t = i18n.getFixedT(getActiveLocale());
  const branches: PresentationBranch[] = [];
  const bestFirstCoord = bestCoords[0];
  const bestFirstPt = bestFirstCoord ? coordToPt(bestFirstCoord) : null;
  const hasDivergence = Boolean(bestFirstCoord && bestFirstCoord !== actualCoord);

  if (bestCoords.length > 0) {
    const bestFrames = simulateVariationFrames19({
      baseBoard: beforeBoard,
      coords: bestCoords,
      tone: 'good',
      stepOverrides: {
        1: { badgeZh: t('presentation.badgeSolution') },
      },
    });
    if (bestFrames.length > 0) {
      branches.push({
        key: 'best',
        labelZh: t('presentation.labelSolutionVar'),
        tone: 'good',
        baseBoard: beforeBoard,
        ...(hasDivergence
          ? {
              compareMarker: {
                pt: actualMovePt,
                coord: actualCoord,
                labelZh: t('presentation.labelActual'),
                tone: 'bad',
              },
            }
          : {}),
        frames: bestFrames,
      });
    }
  }

  if (actualCoords.length > 0) {
    const actualOverrides: Record<number, StepOverrideMeta> = {
      1: { badgeZh: t('presentation.badgeActual') },
    };
    if (actualCoords.length >= 2) {
      actualOverrides[2] = { badgeZh: t('presentation.badgeCounter') };
    }
    const actualFrames = simulateVariationFrames19({
      baseBoard: beforeBoard,
      coords: actualCoords,
      tone: 'bad',
      stepOverrides: actualOverrides,
    });
    if (actualFrames.length > 0) {
      branches.push({
        key: 'actual',
        labelZh: t('presentation.labelActualLoss'),
        tone: 'bad',
        baseBoard: beforeBoard,
        ...(hasDivergence && bestFirstPt !== null && bestFirstPt !== PASS
          ? {
              compareMarker: {
                pt: bestFirstPt,
                coord: bestFirstCoord!,
                labelZh: t('presentation.labelSolution'),
                tone: 'good',
              },
            }
          : {}),
        frames: actualFrames,
      });
    }
  }

  if (branches.length === 0) return null;

  return {
    id,
    moveNum,
    titleZh: isTurningPoint
      ? t('presentation.moveTitleTurning', { n: moveNum })
      : t('presentation.moveTitle', { n: moveNum }),
    isTurningPoint,
    branches,
    defaultBranchKey: branches[0]!.key,
  };
}

export type OverlayPlacementSlot =
  | 'bottom-center'
  | 'top-center'
  | 'top-right'
  | 'top-left'
  | 'bottom-right'
  | 'bottom-left';

interface PlacementBoxSpec {
  slot: OverlayPlacementSlot;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  bias: number;
}

const OVERLAY_PLACEMENT_SPECS: readonly PlacementBoxSpec[] = [
  { slot: 'bottom-center', x0: 2.6, x1: 15.4, y0: 13.5, y1: 18.6, bias: 0 },
  { slot: 'top-center', x0: 2.6, x1: 15.4, y0: -0.6, y1: 4.5, bias: 0.25 },
  { slot: 'top-right', x0: 6.6, x1: 18.6, y0: -0.6, y1: 4.5, bias: 0.65 },
  { slot: 'top-left', x0: -0.6, x1: 11.4, y0: -0.6, y1: 4.5, bias: 0.65 },
  { slot: 'bottom-right', x0: 6.6, x1: 18.6, y0: 13.5, y1: 18.6, bias: 0.85 },
  { slot: 'bottom-left', x0: -0.6, x1: 11.4, y0: 13.5, y1: 18.6, bias: 0.85 },
];

function boxHitsPt(box: PlacementBoxSpec, p: number): boolean {
  const x = ptX(p);
  const y = ptY(p);
  return x >= box.x0 && x <= box.x1 && y >= box.y0 && y <= box.y1;
}

/**
 * 基于当前帧与全分支着法 2D 包围盒碰撞检测，在 6 个停靠槽位中选出零遮挡位置
 */
export function chooseOverlayPlacement19(
  branch: PresentationBranch,
  currentStep = 1,
): OverlayPlacementSlot {
  if (branch.frames.length === 0) return 'bottom-center';
  const clamped = Math.max(1, Math.min(branch.frames.length, currentStep));
  const activeFrame = branch.frames[clamped - 1]!;
  const board = activeFrame.boardAfter;

  let bestSlot: OverlayPlacementSlot = 'bottom-center';
  let bestScore = Number.POSITIVE_INFINITY;

  for (const spec of OVERLAY_PLACEMENT_SPECS) {
    let score = spec.bias;

    // 1. 当前帧焦点落子、提子残影与打吃敌子：最高优先级绝对避让
    if (boxHitsPt(spec, activeFrame.pt)) score += 10000;
    for (const cp of activeFrame.capturedPoints) {
      if (boxHitsPt(spec, cp)) score += 6000;
    }
    for (const ap of activeFrame.atariTargetPoints) {
      if (boxHitsPt(spec, ap)) score += 4000;
    }

    // 2. 已落下的前序推演手顺（1 .. currentStep - 1）
    for (let i = 0; i < clamped - 1; i++) {
      const f = branch.frames[i]!;
      if (board.color[f.pt] !== EMPTY && boxHitsPt(spec, f.pt)) {
        score += 240;
      }
    }

    // 3. 第 1 帧才显示的分叉对比虚影（第 2 帧起已隐藏，不再计入遮挡）
    if (clamped === 1 && branch.compareMarker && boxHitsPt(spec, branch.compareMarker.pt)) {
      score += 180;
    }

    // 4. 后续即将落下的步骤：提前选好全程无遮挡的槽位可避免播放途中频繁跳位
    for (let i = clamped; i < branch.frames.length; i++) {
      if (boxHitsPt(spec, branch.frames[i]!.pt)) {
        score += 35;
      }
    }

    // 5. 盘面原有背景棋子密度微调（同等无遮挡时选更空旷的一角/一侧）
    for (const p of POINTS) {
      if (board.color[p] !== EMPTY && boxHitsPt(spec, p)) {
        score += 0.12;
      }
    }

    if (score < bestScore) {
      bestScore = score;
      bestSlot = spec.slot;
    }
  }

  return bestSlot;
}

export function chooseOverlayDock19(
  branch: PresentationBranch,
  currentStep = 1,
): 'top' | 'bottom' {
  return chooseOverlayPlacement19(branch, currentStep).startsWith('top') ? 'top' : 'bottom';
}

export function buildDrillSolutionSlide19(opts: {
  mistakeGameId: string;
  mistakeMoveNum: number;
  baseBoard: Board19;
  expectedCoord: string;
  playedCoord?: string;
  bestPv: readonly string[];
  playedPv: readonly string[];
  ptLoss?: number;
  noteZh?: string;
  maxSteps?: number;
  bestFirstCaptionZh?: string;
}): PresentationSlide | null {
  const {
    mistakeGameId,
    mistakeMoveNum,
    baseBoard,
    expectedCoord,
    playedCoord,
    bestPv,
    playedPv,
    ptLoss,
    noteZh,
    maxSteps = VARIATION_THRESHOLDS.DEFAULT_MAX_STEPS,
  } = opts;

  const bestCoords = resolveVariationCoords19(expectedCoord, bestPv, maxSteps);
  const playedPt = playedCoord ? coordToPt(playedCoord) : null;
  const bestPt = coordToPt(expectedCoord);
  const hasDivergence = Boolean(playedCoord && playedCoord !== expectedCoord);

  const t = i18n.getFixedT(getActiveLocale());
  const branches: PresentationBranch[] = [];
  if (bestCoords.length > 0) {
    const firstBestCaption =
      opts.bestFirstCaptionZh ??
      (ptLoss && ptLoss >= VARIATION_THRESHOLDS.FACT_LOSS_DISPLAY_MIN
        ? t('presentation.drillBestCaption', { loss: ptLoss.toFixed(1) })
        : undefined);
    const bestFrames = simulateVariationFrames19({
      baseBoard,
      coords: bestCoords,
      tone: 'good',
      stepOverrides: {
        1: {
          badgeZh: t('presentation.badgeSolution'),
          ...(firstBestCaption ? { captionZh: firstBestCaption } : {}),
        },
      },
      maxSteps,
    });
    if (bestFrames.length > 0) {
      branches.push({
        key: 'best',
        labelZh: t('presentation.labelSolutionVar'),
        tone: 'good',
        baseBoard,
        ...(hasDivergence && playedCoord && playedPt !== null && playedPt !== PASS
          ? {
              compareMarker: {
                pt: playedPt,
                coord: playedCoord,
                labelZh: t('presentation.labelActual'),
                tone: 'bad',
              },
            }
          : {}),
        frames: bestFrames,
      });
    }
  }

  if (playedCoord && playedCoord !== 'PASS') {
    const actualFrames = simulateVariationFrames19({
      baseBoard,
      coords: [playedCoord, ...playedPv.slice(0, Math.max(0, maxSteps - 1))],
      tone: 'bad',
      stepOverrides: {
        1: {
          badgeZh: t('presentation.badgeActual'),
          ...(noteZh ? { captionZh: noteZh } : {}),
        },
      },
      maxSteps,
    });
    if (actualFrames.length > 0) {
      branches.push({
        key: 'actual',
        labelZh: t('presentation.labelActualLoss'),
        tone: 'bad',
        baseBoard,
        ...(hasDivergence && bestPt !== null && bestPt !== PASS
          ? {
              compareMarker: {
                pt: bestPt,
                coord: expectedCoord,
                labelZh: t('presentation.labelSolution'),
                tone: 'good',
              },
            }
          : {}),
        frames: actualFrames,
      });
    }
  }

  if (branches.length === 0) return null;

  return {
    id: `drill_sol_${mistakeGameId}_${mistakeMoveNum}`,
    moveNum: mistakeMoveNum,
    titleZh: t('presentation.drillTitle', { n: mistakeMoveNum }),
    ...(ptLoss && ptLoss >= VARIATION_THRESHOLDS.FACT_LOSS_DISPLAY_MIN
      ? { lossLabelZh: t('presentation.lossLabel', { loss: ptLoss.toFixed(1) }) }
      : {}),
    branches,
    defaultBranchKey: branches[0]!.key,
  };
}
