/**
 * 多规则终局计分与 KataGo V7 等效贴目单一真源（供 MCTS 终局、形势判断、战报共用）
 *
 * 与 KataGo 上游 `cpp/game/boardhistory.cpp` (`currentSelfKomi`) 严格等价：
 * - 中国规则（`chinese`）：数子法，`whiteKomiAdjusted = komi + handicapBonus`
 * - 日/韩规则（`japanese` / `korean`）：数目法，
 *   `whiteBonusScore = (blackStones - whiteStones) - (blackCaptures - whiteCaptures)`
 *   等价于主阶段每落一黑子 whiteBonusScore+1、每落一白子 whiteBonusScore-1。
 */
import { type AppLocale, formatGameResultForLocale } from '../../shared/i18n';
import { type GoRuleset, isTerritoryRuleset } from '../../shared/rules';
import { BLACK, type Board19, type StoneNumColor, WHITE } from './board19';

export function computeWhiteBonusScoreTerritory(board: Board19): number {
  const stones = board.countStones();
  const netBlackStones = stones.black - stones.white;
  const netWhiteCaptures = board.captures[WHITE] - board.captures[BLACK];
  return netBlackStones + netWhiteCaptures;
}

export function computeEffectiveWhiteKomi(
  board: Board19,
  opts: {
    ruleset?: GoRuleset;
    komi: number;
    handicapBonus?: number;
  },
): number {
  const ruleset = opts.ruleset ?? 'chinese';
  if (isTerritoryRuleset(ruleset)) {
    return opts.komi + computeWhiteBonusScoreTerritory(board);
  }
  return opts.komi + (opts.handicapBonus ?? 0);
}

export interface RulesetScoreResult {
  ruleset: GoRuleset;
  black: number;
  white: number;
  komi: number;
  bonus: number;
  margin: number;
  owner: Int8Array;
  winner: StoneNumColor | 0;
  resultCode: string;
  resultZh: string;
  blackTerritory?: number;
  whiteTerritory?: number;
  blackCaptures?: number;
  whiteCaptures?: number;
  deadWhite?: number;
  deadBlack?: number;
  captureHistoryIncomplete?: boolean;
}

export function scorePositionByRuleset(
  board: Board19,
  dead: ReadonlySet<number> = new Set(),
  opts: {
    ruleset?: GoRuleset;
    komi: number;
    handicapBonus?: number;
    locale?: AppLocale;
    hasSetupStones?: boolean;
    handicap?: number;
  },
): RulesetScoreResult {
  const ruleset = opts.ruleset ?? 'chinese';
  const locale = opts.locale ?? 'zh-CN';

  if (isTerritoryRuleset(ruleset)) {
    const t = board.territoryScore(dead);
    const margin = +(t.black - t.white - opts.komi).toFixed(1);
    const winner: StoneNumColor | 0 = margin > 0 ? BLACK : margin < 0 ? WHITE : 0;
    const absMargin = Math.abs(margin);
    const resultCode = margin === 0 ? '0' : `${margin > 0 ? 'B' : 'W'}+${absMargin}`;
    const resultZh = formatGameResultForLocale({ resultCode }, locale);
    const captureHistoryIncomplete = Boolean(
      opts.hasSetupStones && (opts.handicap ?? 0) < 2,
    );
    return {
      ruleset,
      black: t.black,
      white: t.white,
      komi: opts.komi,
      bonus: 0,
      margin,
      owner: t.owner,
      winner,
      resultCode,
      resultZh,
      blackTerritory: t.blackTerritory,
      whiteTerritory: t.whiteTerritory,
      blackCaptures: t.blackCaptures,
      whiteCaptures: t.whiteCaptures,
      deadWhite: t.deadWhite,
      deadBlack: t.deadBlack,
      ...(captureHistoryIncomplete ? { captureHistoryIncomplete: true } : {}),
    };
  }

  const bonus = opts.handicapBonus ?? 0;
  const { black, white, owner } = board.areaScore(dead);
  const margin = +(black - white - opts.komi - bonus).toFixed(1);
  const winner: StoneNumColor | 0 = margin > 0 ? BLACK : margin < 0 ? WHITE : 0;
  const absMargin = Math.abs(margin);
  const resultCode = margin === 0 ? '0' : `${margin > 0 ? 'B' : 'W'}+${absMargin}`;
  const resultZh = formatGameResultForLocale({ resultCode }, locale);
  return {
    ruleset,
    black,
    white,
    komi: opts.komi,
    bonus,
    margin,
    owner,
    winner,
    resultCode,
    resultZh,
  };
}
