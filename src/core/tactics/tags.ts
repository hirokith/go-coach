/**
 * 战术与棋理标签多语映射单一事实源
 */
import type { AppLocale } from '../../../shared/i18n';
import { LOCALE_MESSAGES } from '../../../shared/locales';
import { getActiveLocale } from '../../i18n';

export type TacticalTag = keyof (typeof LOCALE_MESSAGES)['zh-CN']['tags'];

/** 致命安全拦截标签（试改达标判定中强制阻断） */
export const FATAL_TACTICAL_TAGS = [
  'self_atari',
  'ladder_escape_fails',
  'fills_own_eye',
] as const;

const FATAL_TACTICAL_TAG_SET = new Set<string>(FATAL_TACTICAL_TAGS);

export function hasFatalTacticalTag(tags: readonly string[]): boolean {
  return tags.some((tag) => FATAL_TACTICAL_TAG_SET.has(tag));
}

export const TACTICAL_TAG_ZH: Record<string, string> = LOCALE_MESSAGES['zh-CN'].tags;

export function formatTacticalTag(tag: string, locale?: AppLocale): string {
  const loc = locale ?? getActiveLocale();
  const dict = LOCALE_MESSAGES[loc].tags as Record<string, string>;
  return dict[tag] ?? TACTICAL_TAG_ZH[tag] ?? tag;
}

export function formatTacticalTagZh(tag: string): string {
  return formatTacticalTag(tag, getActiveLocale());
}
