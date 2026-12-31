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
import { formatRefutationClauseZh, kyuToCoachTier } from '../../shared/types';
import { getActiveLocale, i18n } from '../i18n';
import { type Board19, coordToPt, PASS } from './board19';
import { describeImmediateTacticZh, REGION_ZH, regionOf19 } from './explain19';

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
  return replaced
    .replace(/在\s*__COORD__\s*一带/g, '在该区域')
    .replace(/__COORD__\s*一带/g, '该区域')
    .replace(/要点\s*__COORD__/g, '要点')
    .replace(/在\s*__COORD__\s*(?=抢占|反击|补棋|连接|打吃|提子|落子)/g, '')
    .replace(/改走\s*__COORD__/g, '换到另一处')
    .replace(/抢占\s*__COORD__/g, '抢占要点')
    .replace(/__COORD__/g, '该处')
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
  const playerName = (args.playerDisplayName ?? '').trim() || '小光';
  const normalizedTried = triedCoord.toUpperCase();
  const normalizedExpected = expectedCoord.toUpperCase();

  if (normalizedTried === normalizedExpected) {
    return {
      accepted: true,
      quality: 'best',
      ptLoss: 0,
      wrLossPct: 0,
      feedbackZh: `漂亮，${playerName}！${normalizedTried} 正是全局最佳一选`,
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
    // 在 50% 胜率陡峭区或 1-visit 快评下，1.2~1.5 目常伴随 8%~10% 胜率波动；以目数为主避免误杀好手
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
          ? `（与 AI 一选仅差约 ${tryFact.ptLoss.toFixed(1)} 目）`
          : '（与一选基本相当）';
      return {
        accepted: true,
        quality: 'good',
        ptLoss: tryFact.ptLoss,
        wrLossPct: tryFact.wrLossPct,
        feedbackZh: `好手，${playerName}！${normalizedTried} 已明显改善局面${gapText}`,
      };
    }

    const ptText = tryFact.ptLoss.toFixed(1);
    const tags = new Set(tryFact.tacticalTags);
    let rawFeedback: string;
    if (tags.has('self_atari')) {
      rawFeedback = `${normalizedTried} 自撞一气，对方可直接提吃，换个位置再想想`;
    } else if (tags.has('ladder_escape_fails')) {
      rawFeedback = `${normalizedTried} 强行逃跑会被征吃，换个思路`;
    } else if (tags.has('fills_own_eye')) {
      rawFeedback = `${normalizedTried} 填掉了己方眼位，再观察一下`;
    } else if (tags.has('empty_triangle')) {
      rawFeedback = `${normalizedTried} 挤成空三角愚形，效率偏低（约亏 ${ptText} 目）`;
    } else if (tags.has('redundant_connect')) {
      rawFeedback = `${normalizedTried} 局部原本已连无需实粘（约亏 ${ptText} 目）`;
    } else if (tags.has('dead_target')) {
      rawFeedback = `${normalizedTried} 盯着的对方棋子已是废子，把目光放远些`;
    } else if (tags.has('early_first_line')) {
      rawFeedback = `${normalizedTried} 过早走在一线效率偏低（约亏 ${ptText} 目）`;
    } else if (tags.has('low_liberties')) {
      rawFeedback = `${normalizedTried} 落子后自身气偏紧（约亏 ${ptText} 目）`;
    } else if (tags.has('loses_stones') || tags.has('stone_lost')) {
      rawFeedback = `${normalizedTried} 仍未解决薄棋危机（约亏 ${ptText} 目）`;
    } else if (originalPtLoss !== undefined && tryFact.ptLoss < originalPtLoss - 1.5) {
      rawFeedback = `${normalizedTried} 比实战略好，但仍偏缓（约亏 ${ptText} 目），还能找到更有力的着法`;
    } else {
      rawFeedback = `${normalizedTried} 还不够理想（约亏 ${ptText} 目），再仔细观察局面`;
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
      feedbackZh: `好手，${playerName}！${normalizedTried} 也是不错的思路`,
    };
  }

  return {
    accepted: false,
    quality: 'wrong',
    feedbackZh: `${normalizedTried} 还不够理想，再观察一下局面`,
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
    activeLocale === 'zh-CN'
      ? playedRegion !== null && playedRegion !== region
        ? `大方向在【${regionZh}】一带，不必局限在原局部`
        : `大方向就在【${regionZh}】附近，但具体着法可以更有力`
      : activeLocale === 'ja'
        ? playedRegion !== null && playedRegion !== region
          ? `大局の方向は【${regionZh}】方面です。局所にとらわれず見てみましょう`
          : `方向は【${regionZh}】付近ですが、より有力な着手があります`
        : activeLocale === 'ko'
          ? playedRegion !== null && playedRegion !== region
            ? `큰 방향은 [${regionZh}] 방면입니다. 기존 국지전에 얽매이지 마세요`
            : `방향은 [${regionZh}] 근처이지만 더 강력한 수가 있습니다`
          : playedRegion !== null && playedRegion !== region
            ? `Look toward the ${regionZh} rather than staying local.`
            : `The right idea is around the ${regionZh}, with a stronger move available.`;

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
      detailZh = `优先照看${primaryLoss.regionZh}己方薄棋的出头与生死，别贪小利`;
    } else if (
      primaryLoss.kind === 'enemy_group_lived' ||
      primaryLoss.kind === 'enemy_group_strengthened'
    ) {
      detailZh = `向${primaryLoss.regionZh}对方未安定的棋块施压，别放它轻松做活`;
    } else if (primaryLoss.kind === 'territory_lost' && ledger?.isGote) {
      detailZh = `刚才容易落入后手，眼下应去${primaryLoss.regionZh}抢占先手要点`;
    } else if (primaryLoss.kind === 'territory_lost') {
      detailZh = `重点关注${primaryLoss.regionZh}一带的实地与边界归属`;
    }
  }

  // 优先级 2：对落子前盘面模拟正解的即时正面战术特征
  if (!detailZh && bestPt !== null && bestPt !== PASS && beforeBoard.isLegal(bestPt)) {
    const afterBoard = beforeBoard.clone();
    afterBoard.play(bestPt);
    const bestTactic = describeImmediateTacticZh(beforeBoard, afterBoard, bestPt);
    const bestTags = new Set(bestTactic.positiveTags);

    if (bestTags.has('double_atari')) {
      detailZh = '局部藏着双打吃机会，留意对方气紧的两块棋';
    } else if (bestTags.has('rescue')) {
      detailZh = '先检查己方是否有被打吃或气紧的要子需要及时救出';
    } else if (bestTactic.cutTargets.length >= 2) {
      detailZh = `留意${regionZh}对方棋形的断点，考虑直接分断作战`;
    } else if (bestTags.has('atari') || bestTags.has('ladder_works')) {
      detailZh = '可以借打吃向对方施压，掌握局部主动权';
    } else if (bestTags.has('connect')) {
      detailZh = '优先把己方分散的棋块稳妥联络，消除断点隐患';
    }
  }

  // 优先级 3：原错手战术标签或区域目的
  if (!detailZh) {
    const playedTags = new Set(fact?.tacticalTags ?? tacticalTags ?? []);
    if (playedTags.has('dead_target')) {
      detailZh = `原处对方棋子已是废子，脱先去${regionZh}找更大价值`;
    } else if (playedTags.has('redundant_connect')) {
      detailZh = `原处棋形已经自然连通，不必重复实粘，转向${regionZh}`;
    } else if (playedTags.has('empty_triangle')) {
      detailZh = '避开挤在一起的空三角愚形，在附近找更有弹性、气更宽敞的棋形';
    } else if (playedTags.has('self_atari') || playedTags.has('low_liberties')) {
      detailZh = '落子前先数清气数，找能让己方棋块舒展长气的位置';
    } else if (playedTags.has('fills_own_eye')) {
      detailZh = '注意别填掉己方眼位，看看如何扩大做活空间或抢占急所';
    } else if (playedTags.has('early_first_line')) {
      detailZh = `不必过早在一线爬行，把视线抬高到三、四线或${regionZh}大场`;
    } else if (fact?.areaPurpose) {
      detailZh = `关注${fact.areaPurpose.regionZh}的${fact.areaPurpose.kindZh}要点，不要错过关键时机`;
    }
  }

  if (!detailZh) {
    detailZh =
      activeLocale === 'zh-CN'
        ? `围绕${regionZh}比较局部急所与大场价值，重点留意双方气紧与薄弱之处`
        : activeLocale === 'ja'
          ? `${regionZh}周辺の急所と大場を比較し、ダメ詰まりや薄みに注意しましょう`
          : activeLocale === 'ko'
            ? `${regionZh} 부근의 급소와 큰 자리를 비교하며 활로와 얇은 곳을 살펴보세요`
            : `Compare local vital points and big points around the ${regionZh}, checking liberties and weak shapes.`;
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

  const lossVal = fact?.ptLoss ?? ptLoss;
  const label = fact?.gradeLabelZh ?? gradeLabelZh ?? '失误';
  const playedPart = playedCoord && playedCoord !== 'PASS' ? ` ${playedCoord}` : '';
  const lossPart = lossVal !== undefined && lossVal >= 0.8 ? `（约亏 ${lossVal.toFixed(1)} 目）` : '';
  const summaryZh = `第 ${moveNum} 手${playedPart} 属于${label}${lossPart}，推荐改下 ${expectedCoord}`;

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
    pushBad(formatRefutationClauseZh(fact.refutation, '对手可紧接着'));
  }
  if (whyPlayedBadZh.length === 0) {
    pushBad(fact?.tacticalNotesZh[0]);
    pushBad(noteZh);
  }
  if (whyPlayedBadZh.length === 0) {
    pushBad('实战着法效率偏低，错失局部或全局要点');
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
      `改下 ${expectedCoord} 可在${fact.areaPurpose.regionZh}有效${fact.areaPurpose.kindZh}`,
    );
  }
  if (whyBestGoodZh.length === 0) {
    pushGood(
      `改下 ${expectedCoord} 可占据关键急所${lossVal !== undefined && lossVal >= 0.8 ? `，较实战挽回约 ${lossVal.toFixed(1)} 目` : ''}`,
    );
  }

  const allTags = new Set(fact?.tacticalTags ?? tacticalTags ?? []);
  let takeawayZh = '落子前先扫描全盘薄棋与急所，再决定是否局部应对';
  if (allTags.has('self_atari') || allTags.has('ladder_escape_fails')) {
    takeawayZh = '逃子或接子前先数清气数与征子退路，避免送吃';
  } else if (allTags.has('dead_target')) {
    takeawayZh = '区分活子与废子，别在已成死棋的地方浪费先手';
  } else if (allTags.has('redundant_connect')) {
    takeawayZh = '补棋前先看是否已有虎口或双的自然连接，减少重复实粘';
  } else if (allTags.has('empty_triangle')) {
    takeawayZh = '尽量避开空三角愚形，优先寻找有弹性、气数宽敞的好形';
  } else if (allTags.has('fills_own_eye')) {
    takeawayZh = '对杀与做活时留意保护己方眼位，切勿轻易自填';
  } else if (allTags.has('early_first_line')) {
    takeawayZh = '布局与中盘少在一线爬行，优先抢占三、四线大场与外势';
  } else if (allTags.has('loses_stones') || allTags.has('hopeless_rescue')) {
    takeawayZh = '战斗中先盯紧己方薄棋生死，切忌贪图小利忽略防线';
  } else if (fact?.ownershipLedger?.isGote) {
    takeawayZh = '分清先手与后手，敌之要点往往就是我之必争急所';
  }

  return {
    summaryZh,
    whyPlayedBadZh: whyPlayedBadZh.slice(0, 3),
    whyBestGoodZh: whyBestGoodZh.slice(0, 2),
    takeawayZh,
  };
}
