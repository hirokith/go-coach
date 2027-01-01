/**
 * 19×19 错手渐进式思考试改核心纯函数
 *
 * 规则：
 * - 0–2 遍有效错试：自主思考，返回严格无剧透的即时反馈
 * - 满 3 遍（3–6 遍）：解锁方向提示（九宫大区柔和引导框 + 无坐标棋理意图）
 * - 满 7 遍：揭晓正解答案与三段式完整原因说明
 * - 判定通过不限于一选：允许符合对应级段位标准的好手通过
 */
import type { AppLocale } from '../../shared/i18n';
import type { BoardRegion19, MoveFactSheet } from '../../shared/types';
import { kyuToCoachTier } from '../../shared/types';
import { getActiveLocale, i18n } from '../i18n';
import { type Board19, coordToPt, PASS } from './board19';
import {
  describeImmediateTacticZh,
  formatLocalizedRefutationClause,
  REGION_ZH,
  regionOf19,
} from './explain19';

export const DIRECTION_HINT_THRESHOLD = 3;
export const REVEAL_ANSWER_THRESHOLD = 7;

export interface RegionZoneBounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface DirectionHintInfo {
  region: BoardRegion19;
  regionZh: string;
  zoneBounds: RegionZoneBounds;
  headlineZh: string;
  detailZh: string;
}

export interface FullMistakeExplanation {
  summaryZh: string;
  whyPlayedBadZh: string[];
  whyBestGoodZh: string[];
  takeawayZh: string;
}

export type AttemptQuality = 'best' | 'good' | 'wrong';

export interface RetryAttemptEvaluation {
  accepted: boolean;
  quality: AttemptQuality;
  ptLoss?: number;
  wrLossPct?: number;
  feedbackZh: string;
}

export const GO_COORD_REGEX = /\b[A-HJ-T](?:1[0-9]|[1-9])\b/gi;
const MOVE_NUM_MENTION_REGEX =
  /第\s*\d{1,3}\s*手|\d{1,3}\s*手目|\d{1,3}\s*수|\b[Mm]ove\s+\d{1,3}\b/g;

/**
 * 清除文本中可能泄露答案的具体 GTP 坐标与手数引用（可保留白名单坐标如用户刚试下的位置）
 */
export function sanitizeNoCoords(
  text: string,
  allowedCoords?: readonly string[],
  opts?: { stripMoveNumbers?: boolean },
): string {
  if (!text) return '';
  const allowSet = new Set(
    (allowedCoords ?? []).filter((c): c is string => typeof c === 'string').map((c) => c.toUpperCase()),
  );
  let replaced = text.replace(GO_COORD_REGEX, (matched) =>
    allowSet.has(matched.toUpperCase()) ? matched : '__COORD__',
  );
  if (opts?.stripMoveNumbers) {
    replaced = replaced.replace(MOVE_NUM_MENTION_REGEX, '');
  }
  const tSan = i18n.getFixedT(getActiveLocale());
  return replaced
    .replace(/在\s*__COORD__\s*一带/g, '在该区域')
    .replace(/__COORD__\s*一带/g, '该区域')
    .replace(/要点\s*__COORD__/g, '要点')
    .replace(/在\s*__COORD__\s*(?=抢占|反击|补棋|连接|打吃|提子|落子)/g, '')
    .replace(/改走\s*__COORD__/g, '换到另一处')
    .replace(/抢占\s*__COORD__/g, '抢占要点')
    .replace(/__COORD__/g, tSan('hints.thatSpot'))
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([，。；！])/g, '$1')
    .trim();
}

/**
 * 将九大语义区域严格映射为 19 路棋盘的宽范围坐标框（与 regionIndex19 对齐，36~49 格）
 */
export function getRegionZoneBounds19(region: BoardRegion19): RegionZoneBounds {
  switch (region) {
    case 'top_left':
      return { x0: 0, y0: 0, x1: 5, y1: 5 };
    case 'top_side':
      return { x0: 6, y0: 0, x1: 12, y1: 5 };
    case 'top_right':
      return { x0: 13, y0: 0, x1: 18, y1: 5 };
    case 'left_side':
      return { x0: 0, y0: 6, x1: 5, y1: 12 };
    case 'center':
      return { x0: 6, y0: 6, x1: 12, y1: 12 };
    case 'right_side':
      return { x0: 13, y0: 6, x1: 18, y1: 12 };
    case 'bottom_left':
      return { x0: 0, y0: 13, x1: 5, y1: 18 };
    case 'bottom_side':
      return { x0: 6, y0: 13, x1: 12, y1: 18 };
    case 'bottom_right':
      return { x0: 13, y0: 13, x1: 18, y1: 18 };
  }
}

/**
 * 评估用户试改着法是否达标（不一定需要下到一选），并保证未通过时反馈严格无剧透
 */
export function evaluateRetryAttempt19(args: {
  triedCoord: string;
  expectedCoord: string;
  acceptableCoords?: readonly string[];
  originalPtLoss?: number;
  kyu: number;
  tryFact?: MoveFactSheet | null;
  playerDisplayName?: string;
}): RetryAttemptEvaluation {
  const { triedCoord, expectedCoord, acceptableCoords, originalPtLoss, kyu, tryFact } = args;
  const t = i18n.getFixedT(getActiveLocale());
  const playerName =
    (args.playerDisplayName ?? '').trim() || t('common.characters.hikaruShort');
  const normalizedTried = triedCoord.toUpperCase();
  const normalizedExpected = expectedCoord.toUpperCase();

  if (normalizedTried === normalizedExpected) {
    return {
      accepted: true,
      quality: 'best',
      ptLoss: 0,
      wrLossPct: 0,
      feedbackZh: t('hints.attemptBest', { name: playerName, coord: normalizedTried }),
    };
  }

  if (tryFact) {
    const tier = kyuToCoachTier(kyu);
    const fatalTags = new Set(tryFact.tacticalTags);
    const hasFatalTag =
      fatalTags.has('self_atari') ||
      fatalTags.has('ladder_escape_fails') ||
      fatalTags.has('fills_own_eye');
    const isStandardGood =
      tryFact.grade === 'best' || (tryFact.grade === 'good' && !hasFatalTag);
    const isCloseAlternative =
      !hasFatalTag &&
      tryFact.ptLoss <= (tier === 'strong' ? 1.2 : 1.5) &&
      (originalPtLoss === undefined || tryFact.ptLoss <= originalPtLoss * 0.6);
    const improvedEnough =
      originalPtLoss === undefined || tryFact.ptLoss <= originalPtLoss * 0.45;
    const isTierRelaxedGood =
      !hasFatalTag &&
      ((tier === 'beginner' &&
        tryFact.ptLoss <= 2.5 &&
        tryFact.wrLossPct <= 14 &&
        improvedEnough) ||
        (tier === 'improving' &&
          tryFact.ptLoss <= 2.0 &&
          tryFact.wrLossPct <= 10 &&
          improvedEnough));

    if (isStandardGood || isCloseAlternative || isTierRelaxedGood) {
      const gapText =
        tryFact.ptLoss >= 0.3
          ? t('hints.attemptGoodGap', { loss: tryFact.ptLoss.toFixed(1) })
          : t('hints.attemptGoodEven');
      return {
        accepted: true,
        quality: 'good',
        ptLoss: tryFact.ptLoss,
        wrLossPct: tryFact.wrLossPct,
        feedbackZh: t('hints.attemptGood', {
          name: playerName,
          coord: normalizedTried,
          gap: gapText,
        }),
      };
    }

    const ptText = tryFact.ptLoss.toFixed(1);
    const tags = new Set(tryFact.tacticalTags);
    let rawFeedback: string;
    if (tags.has('self_atari')) {
      rawFeedback = t('hints.attemptSelfAtari', { coord: normalizedTried });
    } else if (tags.has('ladder_escape_fails')) {
      rawFeedback = t('hints.attemptLadder', { coord: normalizedTried });
    } else if (tags.has('fills_own_eye')) {
      rawFeedback = t('hints.attemptFillsEye', { coord: normalizedTried });
    } else if (tags.has('empty_triangle')) {
      rawFeedback = t('hints.attemptEmptyTriangle', { coord: normalizedTried, loss: ptText });
    } else if (tags.has('redundant_connect')) {
      rawFeedback = t('hints.attemptRedundantConnect', { coord: normalizedTried, loss: ptText });
    } else if (tags.has('dead_target')) {
      rawFeedback = t('hints.attemptDeadTarget', { coord: normalizedTried });
    } else if (tags.has('early_first_line')) {
      rawFeedback = t('hints.attemptEarlyFirstLine', { coord: normalizedTried, loss: ptText });
    } else if (tags.has('low_liberties')) {
      rawFeedback = t('hints.attemptLowLiberties', { coord: normalizedTried, loss: ptText });
    } else if (tags.has('loses_stones') || tags.has('stone_lost')) {
      rawFeedback = t('hints.attemptLosesStones', { coord: normalizedTried, loss: ptText });
    } else if (originalPtLoss !== undefined && tryFact.ptLoss < originalPtLoss - 1.5) {
      rawFeedback = t('hints.attemptSlow', { coord: normalizedTried, loss: ptText });
    } else {
      rawFeedback = t('hints.attemptGeneric', { coord: normalizedTried, loss: ptText });
    }

    return {
      accepted: false,
      quality: 'wrong',
      ptLoss: tryFact.ptLoss,
      wrLossPct: tryFact.wrLossPct,
      feedbackZh: sanitizeNoCoords(rawFeedback, [normalizedTried]),
    };
  }

  // 引擎未就绪时的离线降级判断
  const normalizedAcceptable = (acceptableCoords ?? []).map((c) => c.toUpperCase());
  if (normalizedAcceptable.includes(normalizedTried)) {
    return {
      accepted: true,
      quality: 'good',
      feedbackZh: t('hints.attemptGoodFallback', { name: playerName, coord: normalizedTried }),
    };
  }

  return {
    accepted: false,
    quality: 'wrong',
    feedbackZh: t('hints.attemptGenericFallback', { coord: normalizedTried }),
  };
}

/**
 * 构建第 3 遍解锁的「方向提示」：指出九大区域与无坐标棋理意图，严格不泄露任何具体坐标
 */
export function buildDirectionHint19(args: {
  beforeBoard: Board19;
  expectedCoord: string;
  playedCoord?: string;
  fact?: MoveFactSheet | null;
  tacticalTags?: readonly string[];
  locale?: AppLocale;
}): DirectionHintInfo {
  const { beforeBoard, expectedCoord, playedCoord, fact, tacticalTags } = args;
  const activeLocale = args.locale ?? getActiveLocale();
  const t = i18n.getFixedT(activeLocale);
  const bestPt = coordToPt(expectedCoord);
  const playedPt = playedCoord ? coordToPt(playedCoord) : null;

  const region: BoardRegion19 =
    bestPt !== null && bestPt !== PASS ? regionOf19(bestPt) : 'center';
  const regionZh =
    activeLocale === 'zh-CN' ? REGION_ZH[region] : t(`regions.${region}`);
  const zoneBounds = getRegionZoneBounds19(region);
  const playedRegion =
    playedPt !== null && playedPt !== PASS ? regionOf19(playedPt) : null;

  const headlineZh =
    playedRegion !== null && playedRegion !== region
      ? t('hints.dirTenuki', { region: regionZh })
      : t('hints.dirLocal', { region: regionZh });

  const ledger = fact?.ownershipLedger;
  const primaryLoss =
    ledger && ledger.confidence === 'high'
      ? ledger.items.find((it) => it.pts > 0)
      : undefined;

  let detailZh = '';

  // 优先级 1：高置信双分支归属权账本主亏损项
  if (primaryLoss) {
    if (
      primaryLoss.kind === 'own_group_died' ||
      primaryLoss.kind === 'own_group_weakened'
    ) {
      detailZh = t('hints.detailOwnGroup', { region: primaryLoss.regionZh });
    } else if (
      primaryLoss.kind === 'enemy_group_lived' ||
      primaryLoss.kind === 'enemy_group_strengthened'
    ) {
      detailZh = t('hints.detailEnemyGroup', { region: primaryLoss.regionZh });
    } else if (primaryLoss.kind === 'territory_lost' && ledger?.isGote) {
      detailZh = t('hints.detailGote', { region: primaryLoss.regionZh });
    } else if (primaryLoss.kind === 'territory_lost') {
      detailZh = t('hints.detailTerritory', { region: primaryLoss.regionZh });
    }
  }

  // 优先级 2：对落子前盘面模拟正解的即时正面战术特征
  if (!detailZh && bestPt !== null && bestPt !== PASS && beforeBoard.isLegal(bestPt)) {
    const afterBoard = beforeBoard.clone();
    afterBoard.play(bestPt);
    const bestTactic = describeImmediateTacticZh(beforeBoard, afterBoard, bestPt);
    const bestTags = new Set(bestTactic.positiveTags);

    if (bestTags.has('double_atari')) {
      detailZh = t('hints.detailDoubleAtari');
    } else if (bestTags.has('rescue')) {
      detailZh = t('hints.detailRescue');
    } else if (bestTactic.cutTargets.length >= 2) {
      detailZh = t('hints.detailCut', { region: regionZh });
    } else if (bestTags.has('atari') || bestTags.has('ladder_works')) {
      detailZh = t('hints.detailAtari');
    } else if (bestTags.has('connect')) {
      detailZh = t('hints.detailConnect');
    }
  }

  // 优先级 3：原错手战术标签或区域目的
  if (!detailZh) {
    const playedTags = new Set(fact?.tacticalTags ?? tacticalTags ?? []);
    if (playedTags.has('dead_target')) {
      detailZh = t('hints.detailDeadTarget', { region: regionZh });
    } else if (playedTags.has('redundant_connect')) {
      detailZh = t('hints.detailRedundantConnect', { region: regionZh });
    } else if (playedTags.has('empty_triangle')) {
      detailZh = t('hints.detailEmptyTriangle');
    } else if (playedTags.has('self_atari') || playedTags.has('low_liberties')) {
      detailZh = t('hints.detailLowLibs');
    } else if (playedTags.has('fills_own_eye')) {
      detailZh = t('hints.detailFillsEye');
    } else if (playedTags.has('early_first_line')) {
      detailZh = t('hints.detailEarlyFirstLine', { region: regionZh });
    } else if (fact?.areaPurpose) {
      detailZh = t('hints.detailAreaPurpose', {
        region: fact.areaPurpose.regionZh,
        kind: fact.areaPurpose.kindZh,
      });
    }
  }

  if (!detailZh) {
    detailZh = t('hints.detailDefault', { region: regionZh });
  }

  return {
    region,
    regionZh,
    zoneBounds,
    headlineZh: sanitizeNoCoords(headlineZh, undefined, { stripMoveNumbers: true }),
    detailZh: sanitizeNoCoords(detailZh, undefined, { stripMoveNumbers: true }),
  };
}

/**
 * 构建第 7 遍揭晓（或答对后展示）的三段式完整原因说明
 */
export function buildFullExplanation19(args: {
  moveNum: number;
  playedCoord?: string;
  expectedCoord: string;
  ptLoss?: number;
  gradeLabelZh?: string;
  fact?: MoveFactSheet | null;
  noteZh?: string;
  tacticalTags?: readonly string[];
}): FullMistakeExplanation {
  const { moveNum, playedCoord, expectedCoord, ptLoss, gradeLabelZh, fact, noteZh, tacticalTags } =
    args;

  const t = i18n.getFixedT(getActiveLocale());
  const lossVal = fact?.ptLoss ?? ptLoss;
  const label = fact?.gradeLabelZh ?? gradeLabelZh ?? t('grades.mistake');
  const playedPart =
    playedCoord && playedCoord !== 'PASS'
      ? t('hints.solPlayedPart', { coord: playedCoord })
      : '';
  const lossPart =
    lossVal !== undefined && lossVal >= 0.8
      ? t('hints.solLossPart', { loss: lossVal.toFixed(1) })
      : '';
  const summaryZh = t('hints.solSummary', {
    n: moveNum,
    played: playedPart,
    grade: label,
    loss: lossPart,
    best: expectedCoord,
  });

  const whyPlayedBadZh: string[] = [];
  const pushBad = (line?: string) => {
    const trimmed = line?.trim();
    if (!trimmed) return;
    if (whyPlayedBadZh.some((existing) => existing === trimmed || existing.includes(trimmed))) {
      return;
    }
    whyPlayedBadZh.push(trimmed);
  };

  pushBad(fact?.rootCauseZh);
  if (fact?.ownershipLedger?.confidence === 'high') {
    for (const item of fact.ownershipLedger.items.filter((it) => it.pts > 0).slice(0, 2)) {
      pushBad(item.summaryZh);
    }
  }
  if (fact?.refutation) {
    pushBad(formatLocalizedRefutationClause(fact.refutation, 'opponentNext'));
  }
  if (whyPlayedBadZh.length === 0) {
    pushBad(fact?.tacticalNotesZh[0]);
    pushBad(noteZh);
  }
  if (whyPlayedBadZh.length === 0) {
    pushBad(t('hints.solBadFallback'));
  }

  const whyBestGoodZh: string[] = [];
  const pushGood = (line?: string) => {
    const trimmed = line?.trim();
    if (!trimmed) return;
    if (whyBestGoodZh.some((existing) => existing === trimmed || existing.includes(trimmed))) {
      return;
    }
    whyBestGoodZh.push(trimmed);
  };

  for (const n of fact?.bestMoveNotesZh ?? []) {
    pushGood(n);
  }
  if (fact?.areaPurpose && whyBestGoodZh.length < 2) {
    pushGood(
      t('hints.solGoodArea', {
        best: expectedCoord,
        region: fact.areaPurpose.regionZh,
        kind: fact.areaPurpose.kindZh,
      }),
    );
  }
  if (whyBestGoodZh.length === 0) {
    pushGood(
      lossVal !== undefined && lossVal >= 0.8
        ? t('hints.solGoodGenericGain', { best: expectedCoord, loss: lossVal.toFixed(1) })
        : t('hints.solGoodGeneric', { best: expectedCoord }),
    );
  }

  const allTags = new Set(fact?.tacticalTags ?? tacticalTags ?? []);
  let takeawayZh = t('hints.takeawayDefault');
  if (allTags.has('self_atari') || allTags.has('ladder_escape_fails')) {
    takeawayZh = t('hints.takeawayLadder');
  } else if (allTags.has('dead_target')) {
    takeawayZh = t('hints.takeawayDead');
  } else if (allTags.has('redundant_connect')) {
    takeawayZh = t('hints.takeawayConnect');
  } else if (allTags.has('empty_triangle')) {
    takeawayZh = t('hints.takeawayTriangle');
  } else if (allTags.has('fills_own_eye')) {
    takeawayZh = t('hints.takeawayEye');
  } else if (allTags.has('early_first_line')) {
    takeawayZh = t('hints.takeawayFirstLine');
  } else if (allTags.has('loses_stones') || allTags.has('hopeless_rescue')) {
    takeawayZh = t('hints.takeawayWeak');
  } else if (fact?.ownershipLedger?.isGote) {
    takeawayZh = t('hints.takeawaySente');
  }

  return {
    summaryZh,
    whyPlayedBadZh: whyPlayedBadZh.slice(0, 3),
    whyBestGoodZh: whyBestGoodZh.slice(0, 2),
    takeawayZh,
  };
}
