/**
 * Cloudflare Workers 隔离式 i18next 运行时
 *
 * 每个请求通过 `workerI18n.getFixedT(locale)` 取得独立翻译器，
 * 严禁修改全局/共享实例语言，确保并发请求间 100% 零串语言。
 */
import i18next, { type TFunction } from 'i18next';
import {
  type AppLocale,
  isAppLocale,
  matchSupportedLocale,
  parseAcceptLanguageHeader,
} from '../shared/i18n';
import { LOCALE_MESSAGES } from '../shared/locales';

const workerI18n = i18next.createInstance();

void workerI18n.init({
  lng: 'en',
  fallbackLng: 'en',
  supportedLngs: ['zh-CN', 'ja', 'ko', 'en'],
  resources: {
    'zh-CN': { translation: LOCALE_MESSAGES['zh-CN'] },
    ja: { translation: LOCALE_MESSAGES.ja },
    ko: { translation: LOCALE_MESSAGES.ko },
    en: { translation: LOCALE_MESSAGES.en },
  },
  interpolation: {
    escapeValue: false,
  },
});

export function getWorkerT(locale: AppLocale): TFunction<'translation', undefined> {
  return workerI18n.getFixedT(locale);
}

/**
 * 解析 Worker 请求的目标语言：
 * 显式参数 → `X-Go-Coach-Locale` 请求头 → URL `?lang=` → `Accept-Language` → fallback
 */
export function resolveRequestLocale(
  request: Request,
  explicitLocale?: unknown,
  fallback: AppLocale = 'zh-CN',
): AppLocale {
  if (typeof explicitLocale === 'string' && explicitLocale.trim()) {
    const matched = isAppLocale(explicitLocale)
      ? explicitLocale
      : matchSupportedLocale(explicitLocale);
    if (matched) return matched;
  }

  const headerLocale = request.headers.get('X-Go-Coach-Locale')?.trim();
  if (headerLocale) {
    const matched = isAppLocale(headerLocale)
      ? headerLocale
      : matchSupportedLocale(headerLocale);
    if (matched) return matched;
  }

  try {
    const url = new URL(request.url);
    const queryLang = url.searchParams.get('lang');
    if (queryLang && queryLang.trim()) {
      const matched = matchSupportedLocale(queryLang.trim());
      if (matched) return matched;
    }
  } catch {
    // ignore malformed URL
  }

  const acceptLang = request.headers.get('Accept-Language');
  if (acceptLang && acceptLang.trim()) {
    const parsed = parseAcceptLanguageHeader(acceptLang);
    if (parsed) return parsed;
  }

  return fallback;
}

export function buildLocalizedErrorJson(
  locale: AppLocale,
  code: string,
  params?: Record<string, string | number>,
  fallbackMessage?: string,
): { code: string; params?: Record<string, string | number>; error: string } {
  const t = getWorkerT(locale);
  const translated = t(`errors.${code}` as never, {
    ...(params ?? {}),
    defaultValue: fallbackMessage ?? code,
  });
  return {
    code,
    ...(params ? { params } : {}),
    error: String(translated),
  };
}
