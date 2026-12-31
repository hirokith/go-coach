/**
 * 围棋领域语音文本规范化与流式分句器
 *
 * 针对 Kokoro-82M v1.1 中文音素化前端优化：
 * 1. 剥离 Markdown、代码块与装饰符号，章节标题【...】转为自然停顿；
 * 2. 棋盘 GTP 坐标（如 `Q16`、`D4`）拆解为 `Q 十六`、`D 四`，避免混读生硬；
 * 3. 目数得失（`-31.6目` / `+12.5目`）、手数区间（`1–50手`）与变化箭头（`→`）转写为自然口语；
 * 4. 隔离带空格统计斜杠（` / `）防止误触发分数正则，同时保留紧凑分数如 `1/4子`。
 */

import type { AppLocale } from '../../shared/i18n';

const CN_DIGITS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'] as const;

function boardRowToChinese(rowNum: number): string {
  if (rowNum <= 0 || rowNum >= 20) return String(rowNum);
  if (rowNum < 10) return CN_DIGITS[rowNum]!;
  if (rowNum === 10) return '十';
  return `十${CN_DIGITS[rowNum - 10]!}`;
}

export function normalizeGoSpeechText(
  markdown: string,
  locale: AppLocale = 'zh-CN',
): string {
  let s = markdown
    // 剔除代码块与内联反引号
    .replace(/```[\s\S]*?```/g, '')
    .replace(/`([^`]*)`/g, '$1')
    // 剥离标准 Markdown 图片与链接的 URL，保留可读标签（限定常见协议/路径/锚点，避免误伤 [黑32](-20.4目) 等围棋注释）
    .replace(
      /!\[([^\]]*)\]\((?:https?:\/\/|\/|data:)[^)\s]+(?:\s+"[^"]*")?\)/g,
      '$1',
    )
    .replace(
      /\[([^\]]+)\]\((?:https?:\/\/|mailto:|\/|#)[^)\s]+(?:\s+"[^"]*")?\)/g,
      '$1',
    )
    // 去除 Markdown 标题、加粗、引用符及项目圆点符号
    .replace(/^\s{0,3}#{1,6}\s*/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/\*\*/g, '')
    .replace(/[•●○✓✔■□★☆]/g, '');

  if (locale !== 'zh-CN') {
    return s
      .replace(/【([^】]+)】/g, '$1. ')
      .replace(/\s*→\s*/g, ', ')
      .replace(/\s+\/\s+/g, ', ')
      .replace(/[*_~]/g, '')
      .replace(/\n+/g, locale === 'en' ? '. ' : '。')
      .replace(/[ \t]{2,}/g, ' ')
      .trim();
  }

  s = s
    // 章节方括号转为自然停顿句末
    .replace(/【([^】]+)】/g, '$1。')
    // 变化图箭头转为自然停顿逗号
    .replace(/\s*→\s*/g, '，')
    // 手数范围（含 Unicode en-dash / em-dash / 波浪号 / 连字符）
    .replace(/(\d+)\s*[–—~-]\s*(\d+)\s*手/g, '$1至$2手')
    // 带空格的统计斜杠替换为逗号，避免干扰“1/4子”等紧凑分数
    .replace(/\s+\/\s+/g, '，')
    // 负/正目数得失口语化
    .replace(/\(\s*-\s*(\d+(?:\.\d+)?)\s*目\s*\)/g, '，亏$1目')
    .replace(/\(\s*\+\s*(\d+(?:\.\d+)?)\s*目\s*\)/g, '，领先$1目')
    .replace(/(?<![A-Za-z0-9])-\s*(\d+(?:\.\d+)?)\s*目/g, '亏$1目')
    .replace(/(?<![A-Za-z0-9])\+\s*(\d+(?:\.\d+)?)\s*目/g, '领先$1目')
    // 19 路标准 GTP 坐标：Q16 -> Q 十六，避免整串落入英文 TTS
    .replace(/(?<![A-Za-z0-9])([A-HJ-T])(1[0-9]|[1-9])(?![A-Za-z0-9])/g, (_, col: string, row: string) => {
      return `${col} ${boardRowToChinese(Number(row))}`;
    })
    // 清理残留 Markdown 强调与多余空白
    .replace(/[*_~]/g, '')
    .replace(/。{2,}/g, '。')
    .replace(/，\s*。/g, '。')
    .replace(/。\s*，/g, '。')
    .replace(/\s*([，。！？；：、])\s*/g, '$1')
    .replace(/\n+/g, '。')
    .replace(/。{2,}/g, '。')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();

  // 去掉开头意外产生的标点
  s = s.replace(/^[，。；、\s]+/, '');
  return s;
}

/**
 * 将规范化后的围棋讲解文本切分为适合流式首句快响的短句序列。
 * 优先按句末标点切分；若单句超过 `maxLen`，再按逗号/顿号切分。
 */
export function splitGoSpeechClauses(
  text: string,
  maxLen = 110,
  locale: AppLocale = 'zh-CN',
): string[] {
  const normalized = text.trim();
  if (!normalized) return [];

  const limit = Math.max(20, maxLen);
  let sentenceTokens: string[];
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    const segmenter = new Intl.Segmenter(locale, { granularity: 'sentence' });
    sentenceTokens = [...segmenter.segment(normalized)]
      .map((s) => s.segment.trim())
      .filter(Boolean);
    if (sentenceTokens.length === 0) sentenceTokens = [normalized];
  } else {
    sentenceTokens =
      locale === 'en'
        ? (normalized.match(/[^.!?;。\n]+[.!?;。]?/g) ?? [normalized])
        : (normalized.match(/[^。！？；\n]+[。！？；]?/g) ?? [normalized]);
  }
  const clauses: string[] = [];

  for (const raw of sentenceTokens) {
    const s = raw.trim();
    if (!s) continue;
    if (s.length <= limit) {
      clauses.push(s);
      continue;
    }

    let rest = s;
    while (rest.length > limit) {
      const windowSlice = rest.slice(0, limit);
      let cut = Math.max(
        windowSlice.lastIndexOf('，'),
        windowSlice.lastIndexOf('、'),
        windowSlice.lastIndexOf(','),
      );
      if (cut < Math.floor(limit * 0.35)) {
        cut = limit - 1;
      }
      const part = rest.slice(0, cut + 1).trim();
      if (part) clauses.push(part);
      rest = rest.slice(cut + 1).trim();
    }
    if (rest) clauses.push(rest);
  }

  return clauses;
}
