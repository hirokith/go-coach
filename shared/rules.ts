/**
 * 中日韩围棋规则与贴目规范（前后端单一真源）
 *
 * - `chinese`: 中国规则（数子法，分先贴 7.5 目，让子贴 0.5 目且还子，全局同形禁着）
 * - `japanese`: 日本规则（数目法，分先贴 6.5 目，让子贴 0.5 目不还子，简单劫，双活眼位不计目）
 * - `korean`: 韩国规则（数目法，分先贴 6.5 目，让子贴 0.5 目不还子，简单劫，双活眼位不计目）
 */

export const GO_RULESETS = ['chinese', 'japanese', 'korean'] as const;
export type GoRuleset = (typeof GO_RULESETS)[number];

export function isGoRuleset(raw: unknown): raw is GoRuleset {
  return raw === 'chinese' || raw === 'japanese' || raw === 'korean';
}

export function isTerritoryRuleset(ruleset?: GoRuleset | null): boolean {
  return ruleset === 'japanese' || ruleset === 'korean';
}

/** 中国规则采用全局同形禁着（Positional Superko）；日/韩规则采用简单劫（Simple Ko） */
export function usesPositionalSuperko(ruleset?: GoRuleset | null): boolean {
  return !isTerritoryRuleset(ruleset);
}

export function normalizeRuleset(raw?: string | null): GoRuleset {
  const s = (raw ?? '').trim().toLowerCase();
  if (!s) return 'chinese';
  if (
    s === 'japanese' ||
    s === 'jp' ||
    s === 'jpn' ||
    s === 'ja' ||
    s.includes('japan') ||
    s.includes('nihon') ||
    s.includes('日本')
  ) {
    return 'japanese';
  }
  if (
    s === 'korean' ||
    s === 'kr' ||
    s === 'kor' ||
    s === 'ko' ||
    s.includes('korea') ||
    s.includes('한국') ||
    s.includes('韓国') ||
    s.includes('韩国')
  ) {
    return 'korean';
  }
  return 'chinese';
}

export function getDefaultKomiForRuleset(ruleset: GoRuleset, handicap = 0): number {
  if (handicap >= 2) return 0.5;
  return ruleset === 'chinese' ? 7.5 : 6.5;
}

export function getHandicapBonusForRuleset(ruleset: GoRuleset, handicap: number): number {
  if (handicap < 2) return 0;
  return ruleset === 'chinese' ? handicap : 0;
}

export function formatSgfRuleTag(ruleset: GoRuleset): 'Chinese' | 'Japanese' | 'Korean' {
  if (ruleset === 'japanese') return 'Japanese';
  if (ruleset === 'korean') return 'Korean';
  return 'Chinese';
}
