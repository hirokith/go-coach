/**
 * 战术与棋理标签中文映射单一事实源
 */
export const TACTICAL_TAG_ZH: Record<string, string> = {
  self_atari: '自撞一气',
  ladder_escape_fails: '强逃征子',
  hopeless_rescue: '强救死棋',
  loses_stones: '漏补被杀',
  stone_lost: '孤子被吃',
  empty_triangle: '空三角愚形',
  redundant_connect: '愚形实粘',
  fills_own_eye: '自填真眼',
  early_first_line: '过早爬一线',
  dead_target: '贪吃废子',
  low_liberties: '气紧欠补',
  double_atari: '双打吃攻防',
  atari: '打吃应对',
  ladder_works: '征子计算',
  cut: '冲断攻防',
  connect: '联络补强',
  capture: '提子时机',
  rescue: '逃子方向',
  ko: '劫争判断',
  direction: '行棋方向',
  pass: '过早停手',
};

export function formatTacticalTagZh(tag: string): string {
  return TACTICAL_TAG_ZH[tag] ?? tag;
}
