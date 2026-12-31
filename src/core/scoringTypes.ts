/**
 * 终局数子结算明细数据结构（领域核心共享类型，避免 core 层反向依赖 UI 组件）
 */
import type { StoneNumColor } from './board19';

export interface ScoringBreakdown {
  black: number;
  white: number;
  komi: number;
  bonus: number;
  margin: number;
  winner: StoneNumColor | 0;
  resultCode: string;
  resultZh: string;
  deadCount: number;
}
