import { describe, expect, it } from 'vitest';
import {
  APP_LOCALES,
  detectBrowserLocale,
  formatGameResultForLocale,
  isGameFinished,
  matchSupportedLocale,
  parseAcceptLanguageHeader,
} from '../shared/i18n';
import { LOCALE_MESSAGES } from '../shared/locales';
import { normalizeGoSpeechText, splitGoSpeechClauses } from '../src/tts/normalizeGoSpeechText';
import { getWorkerT } from '../worker/i18n';
import { getStaticCoachInstructions } from '../worker/prompt';

function collectLeafKeys(obj: Record<string, unknown>, prefix = ''): Map<string, string> {
  const out = new Map<string, string>();
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'string') {
      out.set(key, v);
    } else if (v && typeof v === 'object' && !Array.isArray(v)) {
      for (const [subK, subV] of collectLeafKeys(v as Record<string, unknown>, key)) {
        out.set(subK, subV);
      }
    }
  }
  return out;
}

function extractPlaceholders(str: string): string[] {
  return [...str.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]!).sort();
}

describe('i18n dictionary parity', () => {
  it('shares identical nested keys and {{param}} placeholders across all 4 locales', () => {
    const base = collectLeafKeys(LOCALE_MESSAGES['zh-CN'] as unknown as Record<string, unknown>);
    expect(base.size).toBeGreaterThan(250);

    for (const loc of APP_LOCALES) {
      if (loc === 'zh-CN') continue;
      const target = collectLeafKeys(LOCALE_MESSAGES[loc] as unknown as Record<string, unknown>);
      const missing = [...base.keys()].filter((k) => !target.has(k));
      const extra = [...target.keys()].filter((k) => !base.has(k));
      expect(missing, `${loc} missing keys`).toEqual([]);
      expect(extra, `${loc} extra keys`).toEqual([]);

      for (const [key, baseVal] of base) {
        const targetVal = target.get(key)!;
        expect(
          extractPlaceholders(targetVal),
          `${loc} placeholder mismatch for ${key}`,
        ).toEqual(extractPlaceholders(baseVal));
      }
    }
  });
});

describe('locale detection and Accept-Language parsing', () => {
  it('maps BCP-47 tags correctly and falls back to en', () => {
    expect(matchSupportedLocale('zh-CN')).toBe('zh-CN');
    expect(matchSupportedLocale('zh-TW')).toBe('zh-CN');
    expect(matchSupportedLocale('zh_HK')).toBe('zh-CN');
    expect(matchSupportedLocale('ja-JP')).toBe('ja');
    expect(matchSupportedLocale('ko-KR')).toBe('ko');
    expect(matchSupportedLocale('en-GB')).toBe('en');
    expect(matchSupportedLocale('fr-FR')).toBeNull();

    expect(detectBrowserLocale({ languages: ['fr-FR', 'ja-JP', 'en-US'] })).toBe('ja');
    expect(detectBrowserLocale({ languages: ['es-ES', 'ko-KR'] })).toBe('ko');
    expect(detectBrowserLocale({ languages: [], language: 'zh-Hans-CN' })).toBe('zh-CN');
    expect(detectBrowserLocale({ languages: ['de-DE', 'fr-FR'] })).toBe('en');
    expect(detectBrowserLocale({ language: 'pt-BR' })).toBe('en');

    expect(parseAcceptLanguageHeader('fr-FR,fr;q=0.9,ja;q=0.8,en;q=0.7')).toBe('ja');
    expect(parseAcceptLanguageHeader('ko-KR,ko;q=0.9')).toBe('ko');
    expect(parseAcceptLanguageHeader('de-DE')).toBeNull();
  });
});

describe('unified game result state (P1 #1)', () => {
  it('detects finished games from structured resultCode and legacy resultZh', () => {
    expect(isGameFinished({ resultCode: 'B+R' })).toBe(true);
    expect(isGameFinished({ resultCode: 'W+2.5' })).toBe(true);
    expect(isGameFinished({ resultCode: '0' })).toBe(true);
    expect(isGameFinished({ resultZh: '黑中盘胜' })).toBe(true);
    expect(isGameFinished({ resultZh: '白胜 3.5 目' })).toBe(true);
    expect(isGameFinished({ resultCode: '', resultZh: '' })).toBe(false);
    expect(isGameFinished({})).toBe(false);

    expect(formatGameResultForLocale({ resultCode: 'B+R' }, 'en')).toBe('B+R');
    expect(formatGameResultForLocale({ resultCode: 'W+2.5' }, 'ja')).toContain('2.5');
    expect(formatGameResultForLocale({ resultCode: 'B+1.5' }, 'ko')).toContain('1.5');
    expect(formatGameResultForLocale({ resultCode: '0' }, 'zh-CN')).toBeTruthy();
  });
});

describe('Worker i18n isolation, prompts, and OTP emails', () => {
  it('isolates getWorkerT across concurrent locales without mutating global state', () => {
    const tZh = getWorkerT('zh-CN');
    const tJa = getWorkerT('ja');
    const tKo = getWorkerT('ko');
    const tEn = getWorkerT('en');

    expect(tZh('common.brand')).toBe('弈境');
    expect(tJa('common.brand')).toBe('弈境');
    expect(tKo('common.brand')).toBe('이경');
    expect(tEn('common.brand')).toBe('Yijing Go');
    expect(tZh('errors.auth_required')).not.toBe(tEn('errors.auth_required'));
  });

  it('provides distinct 4-locale static coach prompts without hardcoded Chinese 7.5 assumptions', () => {
    const prompts = APP_LOCALES.map((loc) => getStaticCoachInstructions(loc));
    expect(new Set(prompts).size).toBe(4);
    expect(getStaticCoachInstructions('ja')).toContain('コミ 7.5 目を固定で仮定しないでください');
    expect(getStaticCoachInstructions('ko')).toContain('7.5집을 고정 가정하지 마세요');
    expect(getStaticCoachInstructions('en')).toContain('Never hardcode Chinese area scoring or 7.5 komi');
  });
});

describe('TTS text normalization and segmentation', () => {
  it('normalizes and splits clauses cleanly across locales', () => {
    expect(normalizeGoSpeechText('请看 Q16 → D4（-3.5目）', 'zh-CN')).toContain('Q 十六');
    expect(normalizeGoSpeechText('Look at Q16 → D4 **now**', 'en')).toBe('Look at Q16, D4 now');
    const enClauses = splitGoSpeechClauses('First sentence. Second sentence! Third one?', 110, 'en');
    expect(enClauses.length).toBe(3);
    const jaClauses = splitGoSpeechClauses('まずは右上を見ましょう。次に下辺です。', 110, 'ja');
    expect(jaClauses.length).toBe(2);
  });
});
