/**
 * 四语国际化共享基础类型、浏览器语言探测、棋果结构化解析与级段位格式化（前后端单一真源）
 */
import { type GoRuleset, normalizeRuleset } from './rules';
import { clampKyu } from './types';

export const APP_LOCALES = ['zh-CN', 'ja', 'ko', 'en'] as const;
export type AppLocale = (typeof APP_LOCALES)[number];

export const DEFAULT_FALLBACK_LOCALE: AppLocale = 'en';

export type GameResultReason = 'count' | 'ai_resign' | 'player_resign' | 'manual_resign';

export const LOCALE_NATIVE_LABELS: Record<AppLocale, string> = {
  'zh-CN': '中文',
  ja: '日本語',
  ko: '한국어',
  en: 'English',
};

export const LOCALE_SHORT_LABELS: Record<AppLocale, string> = {
  'zh-CN': '中',
  ja: '日',
  ko: '한',
  en: 'EN',
};

export function isAppLocale(raw: unknown): raw is AppLocale {
  return raw === 'zh-CN' || raw === 'ja' || raw === 'ko' || raw === 'en';
}

/**
 * 将 BCP-47 或带下划线的语言标签归一化映射到支持的 4 种语言；无法识别返回 null。
 */
export function matchSupportedLocale(raw: string): AppLocale | null {
  const tag = raw.trim().toLowerCase().replace(/_/g, '-');
  if (!tag) return null;
  if (tag === 'zh' || tag.startsWith('zh-')) return 'zh-CN';
  if (tag === 'ja' || tag.startsWith('ja-')) return 'ja';
  if (tag === 'ko' || tag.startsWith('ko-')) return 'ko';
  if (tag === 'en' || tag.startsWith('en-')) return 'en';
  return null;
}

/**
 * 优先按有序数组 navigator.languages 匹配，其次回退单值 navigator.language，最终兜底 en。
 */
export function detectBrowserLocale(nav?: {
  languages?: readonly string[];
  language?: string;
}): AppLocale {
  const target = nav ?? (typeof navigator !== 'undefined' ? navigator : undefined);
  if (!target) return DEFAULT_FALLBACK_LOCALE;
  const candidates =
    Array.isArray(target.languages) && target.languages.length > 0
      ? target.languages
      : target.language
        ? [target.language]
        : [];
  for (const raw of candidates) {
    if (typeof raw !== 'string') continue;
    const matched = matchSupportedLocale(raw);
    if (matched) return matched;
  }
  return DEFAULT_FALLBACK_LOCALE;
}

export function getDefaultRulesetForLocale(locale: AppLocale): GoRuleset {
  if (locale === 'ja') return 'japanese';
  if (locale === 'ko') return 'korean';
  if (locale === 'en') return 'japanese';
  return 'chinese';
}

/**
 * 唯一终局判定函数：优先使用结构化 resultCode，旧存档回退 resultZh。
 */
export function isGameFinished(entry: {
  resultCode?: string | null;
  resultZh?: string | null;
}): boolean {
  return Boolean(entry.resultCode?.trim() || entry.resultZh?.trim());
}

export interface ParsedGameResult {
  winner: 'black' | 'white' | 'draw';
  byResign: boolean;
  margin: number | null;
  code: string;
}

/**
 * 解析 SGF 标准棋果码（如 `B+R`、`W+3.5`、`0`、`Draw`）或兼容旧中文 `resultZh`。
 */
export function parseResultCode(
  resultCode?: string | null,
  legacyResultZh?: string | null,
): ParsedGameResult | null {
  const rawCode = (resultCode ?? '').trim();
  if (rawCode) {
    const upper = rawCode.toUpperCase();
    if (upper === '0' || upper === 'DRAW' || upper === 'JIGO') {
      return { winner: 'draw', byResign: false, margin: 0, code: '0' };
    }
    const m = /^([BW])\+(R|RESIGN|TIME|T|F|FORFEIT|\d+(?:\.\d+)?)$/.exec(upper);
    if (m) {
      const winner = m[1] === 'B' ? 'black' : 'white';
      const val = m[2]!;
      if (val === 'R' || val === 'RESIGN' || val === 'T' || val === 'TIME' || val === 'F' || val === 'FORFEIT') {
        return { winner, byResign: true, margin: null, code: `${m[1]}+R` };
      }
      const num = Number.parseFloat(val);
      if (Number.isFinite(num)) {
        return { winner, byResign: false, margin: num, code: `${m[1]}+${num}` };
      }
    }
  }

  const zh = (legacyResultZh ?? '').trim();
  if (!zh) return null;
  if (/和棋|平局|持平|Draw/i.test(zh)) {
    return { winner: 'draw', byResign: false, margin: 0, code: '0' };
  }
  const resignM = /(黑|白).*?(?:中盘胜|认输|投子|认负)/.exec(zh);
  if (resignM) {
    const winner = resignM[1] === '黑' ? 'black' : 'white';
    return { winner, byResign: true, margin: null, code: winner === 'black' ? 'B+R' : 'W+R' };
  }
  const numM = /(黑|白)(?:胜|领先)\s*(\d+(?:\.\d+)?)\s*目/.exec(zh);
  if (numM) {
    const winner = numM[1] === '黑' ? 'black' : 'white';
    const margin = Number.parseFloat(numM[2]!);
    if (Number.isFinite(margin)) {
      return { winner, byResign: false, margin, code: `${winner === 'black' ? 'B' : 'W'}+${margin}` };
    }
  }
  return null;
}

export function formatStandardRankForLocale(kyu: number, locale: AppLocale): string {
  const c = clampKyu(kyu);
  if (c >= 1) {
    if (locale === 'ja') return `${c}級`;
    if (locale === 'ko') return `${c}급`;
    if (locale === 'en') return `${c}k`;
    return `${c}级`;
  }
  const dan = 1 - c;
  if (locale === 'ja') return dan === 1 ? '初段' : `${dan}段`;
  if (locale === 'ko') return `${dan}단`;
  if (locale === 'en') return `${dan}d`;
  return `${dan}段`;
}

export function describeRankStageForLocale(kyu: number, locale: AppLocale): string {
  const c = clampKyu(kyu);
  if (c >= 21) {
    return {
      'zh-CN': '零基础启蒙',
      ja: '入門・ゼロから',
      ko: '왕초보 입문',
      en: 'Beginner',
    }[locale];
  }
  if (c >= 15) {
    return {
      'zh-CN': '刚入门·练吃子',
      ja: '入門・石取り練習',
      ko: '입문 · 따내기 연습',
      en: 'Novice · Capturing',
    }[locale];
  }
  if (c >= 10) {
    return {
      'zh-CN': '初学围空',
      ja: '初級・地囲い',
      ko: '초급 · 집 짓기',
      en: 'Early Territory',
    }[locale];
  }
  if (c >= 5) {
    return {
      'zh-CN': '19路进阶',
      ja: '19路中級',
      ko: '19줄 중급',
      en: '19×19 Intermediate',
    }[locale];
  }
  if (c >= 1) {
    return {
      'zh-CN': '冲段预备',
      ja: '有段準備',
      ko: '유단 준비',
      en: 'Pre-Dan',
    }[locale];
  }
  if (c >= -1) {
    return {
      'zh-CN': '业余初低段',
      ja: 'アマ初・二段',
      ko: '아마 초·중단',
      en: 'Low Amateur Dan',
    }[locale];
  }
  return {
    'zh-CN': '业余高段',
    ja: 'アマ高段',
    ko: '아마 고단',
    en: 'High Amateur Dan',
  }[locale];
}

export function formatGameResultForLocale(
  entry: {
    resultCode?: string | null;
    resultZh?: string | null;
    resultReason?: GameResultReason | null;
  },
  locale: AppLocale,
): string {
  const parsed = parseResultCode(entry.resultCode, entry.resultZh);
  if (!parsed) {
    const raw = (entry.resultZh ?? entry.resultCode ?? '').trim();
    return raw.replace(/\s*[（(]中国规则贴\s*[-+]?(?:\d+(?:\.\d*)?|\.\d+)\s*目[）)]\s*$/, '').trim();
  }
  if (parsed.winner === 'draw') {
    return { 'zh-CN': '和棋', ja: '持碁', ko: '무승부', en: 'Draw' }[locale];
  }
  const isBlack = parsed.winner === 'black';
  if (parsed.byResign) {
    if (locale === 'ja') return isBlack ? '黒中押し勝ち' : '白中押し勝ち';
    if (locale === 'ko') return isBlack ? '흑 불계승' : '백 불계승';
    if (locale === 'en') return isBlack ? 'B+R' : 'W+R';
    return isBlack ? '黑中盘胜' : '白中盘胜';
  }
  const m = parsed.margin ?? 0;
  if (locale === 'ja') return isBlack ? `黒${m}目勝ち` : `白${m}目勝ち`;
  if (locale === 'ko') return isBlack ? `흑 ${m}집승` : `백 ${m}집승`;
  if (locale === 'en') return `${isBlack ? 'B' : 'W'}+${m}`;
  return isBlack ? `黑胜 ${m} 目` : `白胜 ${m} 目`;
}

export function formatRulesetNameForLocale(ruleset: GoRuleset, locale: AppLocale): string {
  const table: Record<GoRuleset, Record<AppLocale, string>> = {
    chinese: { 'zh-CN': '中国规则', ja: '中国ルール', ko: '중국 룰', en: 'Chinese rules' },
    japanese: { 'zh-CN': '日本规则', ja: '日本ルール', ko: '일본 룰', en: 'Japanese rules' },
    korean: { 'zh-CN': '韩国规则', ja: '韓国ルール', ko: '한국 룰', en: 'Korean rules' },
  };
  return table[normalizeRuleset(ruleset)][locale];
}

export function formatGameRuleSummaryForLocale(
  args: { ruleset?: GoRuleset; handicap?: number; komi?: number },
  locale: AppLocale,
): string {
  const hasExplicitRuleset = Boolean(args.ruleset);
  const ruleset = args.ruleset ? normalizeRuleset(args.ruleset) : 'chinese';
  const handicap = args.handicap ?? 0;
  const komi = args.komi ?? (handicap >= 2 ? 0.5 : ruleset === 'chinese' ? 7.5 : 6.5);
  const shortRule: Record<GoRuleset, Record<AppLocale, string>> = {
    chinese: { 'zh-CN': '中规', ja: '中国', ko: '중국', en: 'CN' },
    japanese: { 'zh-CN': '日规', ja: '日本', ko: '일본', en: 'JP' },
    korean: { 'zh-CN': '韩规', ja: '韓国', ko: '한국', en: 'KR' },
  };
  const prefix = hasExplicitRuleset ? `${shortRule[ruleset][locale]} · ` : '';
  if (handicap >= 2) {
    if (locale === 'ja') return `${prefix}${handicap}子 · コミ${komi}`;
    if (locale === 'ko') return `${prefix}${handicap}점 · 덤 ${komi}`;
    if (locale === 'en') return `${prefix}H${handicap} · Komi ${komi}`;
    return `${prefix}让 ${handicap} 子 · 黑贴 ${komi} 目`;
  }
  if (locale === 'ja') return `${prefix}コミ${komi}目`;
  if (locale === 'ko') return `${prefix}덤 ${komi}집`;
  if (locale === 'en') return `${prefix}Komi ${komi}`;
  return `${prefix}黑贴 ${komi} 目`;
}

export function parseAcceptLanguageHeader(header: string | null | undefined): AppLocale | null {
  if (!header) return null;
  const items = header
    .split(',')
    .map((part) => {
      const [lang, qPart] = part.trim().split(';');
      let q = 1;
      if (qPart) {
        const m = /q=([\d.]+)/.exec(qPart);
        if (m) q = Number.parseFloat(m[1]!);
      }
      return { lang: (lang ?? '').trim(), q: Number.isFinite(q) ? q : 0 };
    })
    .filter((x) => x.lang && x.q > 0)
    .sort((a, b) => b.q - a.q);

  for (const it of items) {
    const matched = matchSupportedLocale(it.lang);
    if (matched) return matched;
  }
  return null;
}

export function formatHtmlLang(locale: AppLocale): string {
  return locale;
}

export function getBrandNameForLocale(locale: AppLocale): string {
  if (locale === 'en') return 'Yijing Go';
  if (locale === 'ko') return '이경';
  return '弈境';
}
