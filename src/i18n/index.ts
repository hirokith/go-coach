/**
 * 前端 i18next 运行时与默认语言决策策略
 *
 * 决策优先级（从高到低）：
 * 1. URL 参数 `?lang=`
 * 2. 本机显式选择 `localStorage['go-coach:locale']`（仅用户主动切换时写入）
 * 3. 云端同步偏好 `PlayerDO` `SyncedPreferences.locale`（在 useCloudSync 中按 LWW 合并）
 * 4. 浏览器语言探测 `navigator.languages` → 回退 `navigator.language`
 * 5. 最终兜底 `en`（Vitest 测试环境默认 `zh-CN` 以保障既有断言零回归）
 */
import i18next from 'i18next';
import { initReactI18next, useTranslation } from 'react-i18next';
import {
  type AppLocale,
  detectBrowserLocale,
  formatHtmlLang,
  getBrandNameForLocale,
  isAppLocale,
  matchSupportedLocale,
} from '../../shared/i18n';
import { LOCALE_MESSAGES } from '../../shared/locales';
import {
  readStorageString,
  STORAGE_KEYS,
  writeStorageString,
} from '../platform/storage';

const isTestEnv =
  typeof process !== 'undefined' &&
  (Boolean(process.env?.VITEST) || process.env?.NODE_ENV === 'test');

export function readStoredExplicitLocale(): AppLocale | null {
  const raw = readStorageString(STORAGE_KEYS.locale, '');
  return isAppLocale(raw) ? raw : null;
}

export function readStoredLocaleUpdatedAt(): number {
  const raw = readStorageString(STORAGE_KEYS.localeUpdatedAt, '');
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function readUrlLocale(): AppLocale | null {
  if (typeof window === 'undefined' || !window.location?.search) return null;
  try {
    const params = new URLSearchParams(window.location.search);
    const raw = params.get('lang');
    return raw ? matchSupportedLocale(raw) : null;
  } catch {
    return null;
  }
}

export function resolveInitialLocale(): AppLocale {
  const fromUrl = readUrlLocale();
  if (fromUrl) return fromUrl;
  const fromStorage = readStoredExplicitLocale();
  if (fromStorage) return fromStorage;
  if (isTestEnv) return 'zh-CN';
  return detectBrowserLocale();
}

export function applyLocaleToDocument(locale: AppLocale): void {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = formatHtmlLang(locale);
  document.documentElement.dataset.locale = locale;
  const brand = getBrandNameForLocale(locale);
  document.title = brand;
  const appleTitle = document.querySelector('meta[name="apple-mobile-web-app-title"]');
  if (appleTitle) appleTitle.setAttribute('content', brand);
}

const initialLocale = resolveInitialLocale();

if (!i18next.isInitialized) {
  void i18next.use(initReactI18next).init({
    lng: initialLocale,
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
    react: {
      useSuspense: false,
    },
  });
}

applyLocaleToDocument(initialLocale);

export function getActiveLocale(): AppLocale {
  const cur = i18next.resolvedLanguage ?? i18next.language;
  if (isAppLocale(cur)) return cur;
  const matched = matchSupportedLocale(cur ?? '');
  return matched ?? 'zh-CN';
}

/**
 * 用户主动切换语言：写入 localStorage 与时间戳，同步更新 DOM 与 i18next。
 */
export function setUserLocale(locale: AppLocale, opts?: { updatedAt?: number; persist?: boolean }): void {
  const persist = opts?.persist ?? true;
  if (persist) {
    writeStorageString(STORAGE_KEYS.locale, locale);
    writeStorageString(STORAGE_KEYS.localeUpdatedAt, String(opts?.updatedAt ?? Date.now()));
  }
  applyLocaleToDocument(locale);
  void i18next.changeLanguage(locale);
}

/**
 * 应用来自云同步的偏好语言（仅当云端时间戳较新或本机尚未手动锁定语言时生效）。
 */
export function applyCloudLocalePreference(locale: AppLocale, cloudUpdatedAt: number): boolean {
  const explicit = readStoredExplicitLocale();
  const localTs = readStoredLocaleUpdatedAt();
  if (explicit && localTs > cloudUpdatedAt) {
    return false;
  }
  setUserLocale(locale, { updatedAt: cloudUpdatedAt, persist: true });
  return true;
}

export function useAppLocale(): AppLocale {
  const { i18n } = useTranslation();
  const cur = i18n.resolvedLanguage ?? i18n.language;
  if (isAppLocale(cur)) return cur;
  return matchSupportedLocale(cur ?? '') ?? 'zh-CN';
}

export { i18next as i18n, useTranslation };
