import { describe, expect, it } from 'vitest';
import { APP_LOCALES } from '../shared/i18n';
import { buildOtpEmailContent } from '../worker/auth/emailProvider';
import { buildLocalizedErrorJson, getWorkerT, resolveRequestLocale } from '../worker/i18n';

describe('Worker i18n email & request locale resolution', () => {
  it('builds localized OTP emails for all 4 locales', () => {
    const expectedLangs = {
      'zh-CN': 'zh-CN',
      ja: 'ja',
      ko: 'ko',
      en: 'en',
    } as const;

    for (const loc of APP_LOCALES) {
      const mail = buildOtpEmailContent('123456', 10, loc);
      expect(mail.subject).toContain('123456');
      expect(mail.text).toContain('123456');
      expect(mail.html).toContain(`<html lang="${expectedLangs[loc]}">`);
    }
  });

  it('resolves request locale from explicit -> header -> query -> Accept-Language -> fallback', () => {
    const reqHeader = new Request('https://sai.tensio.cc/api/auth/me', {
      headers: {
        'X-Go-Coach-Locale': 'ja',
        'Accept-Language': 'ko-KR,ko;q=0.9',
      },
    });
    expect(resolveRequestLocale(reqHeader)).toBe('ja');
    expect(resolveRequestLocale(reqHeader, 'en')).toBe('en');

    const reqQuery = new Request('https://sai.tensio.cc/manifest.json?lang=ko', {
      headers: { 'Accept-Language': 'ja-JP' },
    });
    expect(resolveRequestLocale(reqQuery)).toBe('ko');

    const reqAccept = new Request('https://sai.tensio.cc/manifest.json', {
      headers: { 'Accept-Language': 'fr-FR,ja;q=0.8' },
    });
    expect(resolveRequestLocale(reqAccept)).toBe('ja');

    const err = buildLocalizedErrorJson('en', 'insufficient_credits', { cost: 2, available: 1 });
    expect(err.code).toBe('insufficient_credits');
    expect(err.error).toContain('2');
    expect(err.error).toContain('1');
    expect(getWorkerT('ko')('common.brand')).toBe('이경');
  });
});
