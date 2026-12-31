import type { AppLocale } from '../i18n';
import en from './en';
import ja from './ja';
import ko from './ko';
import zhCN, { type AppMessages } from './zh-CN';

export type { AppMessages };

export const LOCALE_MESSAGES: Record<AppLocale, AppMessages> = {
  'zh-CN': zhCN,
  ja,
  ko,
  en,
};
