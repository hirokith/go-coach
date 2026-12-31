/**
 * 终局结算明细数据结构（支持中国数子法与日韩数目法）
 */
import type { GoRuleset } from '../../shared/rules';
import type { StoneNumColor } from './board19';

export interface ScoringBreakdown {
  ruleset?: GoRuleset;
  black: number;
  white: number;
  komi: number;
  bonus: number;
  margin: number;
  winner: StoneNumColor | 0;
  resultCode: string;
  resultZh: string;
  deadCount: number;
  blackTerritory?: number;
  whiteTerritory?: number;
  blackCaptures?: number;
  whiteCaptures?: number;
  deadWhite?: number;
  deadBlack?: number;
  captureHistoryIncomplete?: boolean;
}
