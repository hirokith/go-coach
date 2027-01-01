/**
 * 19×19 死子判定、形势判断与终局认输/点目策略（不依赖 @tensorflow/tfjs，可安全被主线程导入）
 */
import { type GoRuleset, isTerritoryRuleset } from '../../shared/rules';
import { type AppLocale } from '../../shared/i18n';
import { LOCALE_MESSAGES } from '../../shared/locales';
import {
  AREA,
  BLACK,
  type Board19,
  EMPTY,
  POINTS,
  type StoneNumColor,
  toFlatIndex,
  WHITE,
} from '../core/board19';
import { scorePositionByRuleset } from '../core/scoring';
import { TERRITORY_TUNING } from './aiTuning';
import {
  computeSettledOwnershipRatio19,
  shouldAiRequestCounting19,
  shouldAiResign19,
} from './endgamePolicy19';

export { computeSettledOwnershipRatio19, shouldAiRequestCounting19, shouldAiResign19 };

const sign = (c: StoneNumColor): number => (c === BLACK ? 1 : -1);

export interface WinratePoint19 {
  moveNum: number; // 0..totalMoves
  blackWinratePct: number; // 0..100
  blackScoreLead: number;
}

export function estimateDeadStones19(
  board: Board19,
  blackOwnership: Float32Array | number[],
  threshold: number = TERRITORY_TUNING.deadStoneOwnershipThreshold,
): Set<number> {
  const dead = new Set<number>();
  const seen = new Set<number>();
  for (let i = 0; i < AREA; i++) {
    const p = POINTS[i]!;
    const c = board.color[p]!;
    if ((c !== BLACK && c !== WHITE) || seen.has(p)) continue;
    const stones = board.chainStones(p);
    let sum = 0;
    for (const sPt of stones) {
      seen.add(sPt);
      sum += blackOwnership[toFlatIndex(sPt)] ?? 0;
    }
    const avgForSide = (sum / stones.length) * sign(c);
    if (avgForSide < -threshold) {
      for (const sPt of stones) dead.add(sPt);
    }
  }
  return dead;
}

export interface TerritoryJudgment19 {
  ruleset?: GoRuleset;
  moveNum: number;
  blackOwnership: Float32Array;
  deadStones: Set<number>;
  blackEst: number;
  whiteEst: number;
  firmBlackTerritory: number;
  firmWhiteTerritory: number;
  komi: number;
  bonus: number;
  boardDiff: number;
  netLead: number;
  blackWinratePct: number;
  leader: StoneNumColor | 0;
  headlineZh: string;
  fromEngine: boolean;
}

function fmtJudgmentHeadline(
  locale: AppLocale,
  leader: StoneNumColor | 0,
  netLead: number,
  boardDiff: number,
  fromEngine: boolean,
): string {
  const s = LOCALE_MESSAGES[locale].scoring;
  const absLead = Math.abs(netLead);
  const absDiff = Math.abs(boardDiff);
  const sideLabel = leader === BLACK ? LOCALE_MESSAGES[locale].common.black : LOCALE_MESSAGES[locale].common.white;
  if (!fromEngine) {
    return leader === 0
      ? s.fallbackEven
      : s.fallbackLead.replace('{{side}}', sideLabel).replace('{{n}}', String(absLead));
  }
  const boardDiffText =
    absDiff < 0.5
      ? s.boardDiffEven
      : (boardDiff > 0 ? s.boardDiffBlack : s.boardDiffWhite).replace('{{n}}', String(absDiff));
  if (leader === 0) {
    const edgeSide = netLead > 0 ? LOCALE_MESSAGES[locale].common.black : LOCALE_MESSAGES[locale].common.white;
    const detail =
      netLead === 0
        ? s.judgmentEvenTie
        : s.judgmentEvenEdge.replace('{{side}}', edgeSide).replace('{{n}}', String(absLead));
    return s.judgmentEven.replace('{{detail}}', detail);
  }
  return s.judgmentLead
    .replace('{{side}}', sideLabel)
    .replace('{{n}}', String(absLead))
    .replace('{{detail}}', boardDiffText);
}

/**
 * 基于 KataGo 逐点归属度（`blackOwnership`）生成对局中/复盘中的实时形势判断数据；
 * 数目规则（日/韩）优先采用引擎 `blackScoreLead`，避免用数子公式算出的目差与胜率打架。
 */
export function buildTerritoryJudgment19(args: {
  board: Board19;
  moveNum: number;
  komi: number;
  ruleset?: GoRuleset;
  locale?: AppLocale;
  handicapBonus?: number;
  blackOwnership?: Float32Array | number[] | null;
  blackWinrate?: number | null;
  blackScoreLead?: number | null;
}): TerritoryJudgment19 {
  const { board, moveNum, komi, handicapBonus = 0 } = args;
  const ruleset: GoRuleset = args.ruleset ?? 'chinese';
  const locale: AppLocale = args.locale ?? 'zh-CN';
  const isTerritory = isTerritoryRuleset(ruleset);

  if (args.blackOwnership && args.blackOwnership.length >= AREA) {
    const ownArr = new Float32Array(AREA);
    for (let i = 0; i < AREA; i++) {
      ownArr[i] = Math.max(-1, Math.min(1, args.blackOwnership[i] ?? 0));
    }
    const deadStones = estimateDeadStones19(
      board,
      ownArr,
      TERRITORY_TUNING.deadStoneOwnershipThreshold,
    );

    let rawBlackArea = 0;
    let firmBlackTerritory = 0;
    let firmWhiteTerritory = 0;

    for (let i = 0; i < AREA; i++) {
      const p = POINTS[i]!;
      const c = board.color[p];
      const own = ownArr[i]!;
      rawBlackArea += (1 + own) * 0.5;
      const isDead = deadStones.has(p);
      if (c === EMPTY || isDead) {
        if (own >= TERRITORY_TUNING.firmTerritoryOwnershipThreshold || (c === WHITE && isDead)) {
          firmBlackTerritory++;
        } else if (
          own <= -TERRITORY_TUNING.firmTerritoryOwnershipThreshold ||
          (c === BLACK && isDead)
        ) {
          firmWhiteTerritory++;
        }
      }
    }

    const blackEst = Math.round(rawBlackArea * 2) / 2;
    const whiteEst = +(AREA - blackEst).toFixed(1);
    const netLead =
      isTerritory && typeof args.blackScoreLead === 'number' && Number.isFinite(args.blackScoreLead)
        ? +args.blackScoreLead.toFixed(1)
        : +((blackEst - whiteEst) - komi - (isTerritory ? 0 : handicapBonus)).toFixed(1);
    const boardDiff = isTerritory
      ? +(netLead + komi).toFixed(1)
      : +(blackEst - whiteEst).toFixed(1);
    const absLead = Math.abs(netLead);
    const leader: StoneNumColor | 0 =
      absLead < TERRITORY_TUNING.evenLeadThreshold ? 0 : netLead > 0 ? BLACK : WHITE;
    const headlineZh = fmtJudgmentHeadline(locale, leader, netLead, boardDiff, true);

    const blackWinratePct =
      typeof args.blackWinrate === 'number' && Number.isFinite(args.blackWinrate)
        ? +Math.max(0, Math.min(100, args.blackWinrate * 100)).toFixed(1)
        : +(
            50 +
            Math.atan(netLead / TERRITORY_TUNING.fallbackWinrateScale) * (100 / Math.PI)
          ).toFixed(1);

    return {
      ruleset,
      moveNum,
      blackOwnership: ownArr,
      deadStones,
      blackEst: isTerritory ? firmBlackTerritory : blackEst,
      whiteEst: isTerritory ? firmWhiteTerritory : whiteEst,
      firmBlackTerritory,
      firmWhiteTerritory,
      komi,
      bonus: isTerritory ? 0 : handicapBonus,
      boardDiff,
      netLead,
      blackWinratePct,
      leader,
      headlineZh,
      fromEngine: true,
    };
  }

  // 引擎未就绪时的几何围空降级统计
  const deadStones = new Set<number>();
  const scored = scorePositionByRuleset(board, deadStones, {
    ruleset,
    komi,
    handicapBonus,
    locale,
  });
  const ownArr = new Float32Array(AREA);
  let firmBlackTerritory = 0;
  let firmWhiteTerritory = 0;
  for (let i = 0; i < AREA; i++) {
    const p = POINTS[i]!;
    const ow = scored.owner[p];
    if (ow === BLACK) {
      ownArr[i] = 1;
      if (board.color[p] === EMPTY) firmBlackTerritory++;
    } else if (ow === WHITE) {
      ownArr[i] = -1;
      if (board.color[p] === EMPTY) firmWhiteTerritory++;
    }
  }
  const boardDiff = +(scored.black - scored.white).toFixed(1);
  const netLead = scored.margin;
  const absLead = Math.abs(netLead);
  const leader: StoneNumColor | 0 =
    absLead < TERRITORY_TUNING.evenLeadThreshold ? 0 : netLead > 0 ? BLACK : WHITE;
  const headlineZh = fmtJudgmentHeadline(locale, leader, netLead, boardDiff, false);

  return {
    ruleset,
    moveNum,
    blackOwnership: ownArr,
    deadStones,
    blackEst: scored.black,
    whiteEst: scored.white,
    firmBlackTerritory,
    firmWhiteTerritory,
    komi,
    bonus: scored.bonus,
    boardDiff,
    netLead,
    blackWinratePct: 50,
    leader,
    headlineZh,
    fromEngine: false,
  };
}
