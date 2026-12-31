import 'i18next';
import type { AppMessages } from '../../shared/locales/zh-CN';

declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'translation';
    resources: {
      translation: AppMessages;
    };
  }
}
