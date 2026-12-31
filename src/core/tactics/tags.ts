/**
 * 战术与棋理标签多语映射单一事实源
 */
import type { AppLocale } from '../../../shared/i18n';
import { LOCALE_MESSAGES } from '../../../shared/locales';
import { getActiveLocale } from '../../i18n';

export const TACTICAL_TAG_ZH: Record<string, string> = LOCALE_MESSAGES['zh-CN'].tags;

export function formatTacticalTag(tag: string, locale?: AppLocale): string {
  const loc = locale ?? getActiveLocale();
  const dict = LOCALE_MESSAGES[loc].tags as Record<string, string>;
  return dict[tag] ?? TACTICAL_TAG_ZH[tag] ?? tag;
}

export function formatTacticalTagZh(tag: string): string {
  return formatTacticalTag(tag, getActiveLocale());
}
