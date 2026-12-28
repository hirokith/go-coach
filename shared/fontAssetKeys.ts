/**
 * 全站中文字体同源白名单映射（`/r2-fonts/...`）
 *
 * 严格限定仅允许回源与 R2 缓存本应用实际使用的两款开源字体分片：
 * - `LXGW WenKai` 1.7.0（Regular / Bold）-> `cdn.jsdelivr.net`
 * - `Ma Shan Zheng` -> `fonts.gstatic.com`
 */
import { ALLOWED_FONT_SUBKEYS } from './fontAssetManifest';
import type { AllowedKokoroHfTarget } from './kokoroModelKeys';

export interface AllowedFontTarget extends AllowedKokoroHfTarget {
  upstreamOrigin: 'jsdelivr' | 'gstatic';
}

const LXGW_RE = /^lxgw\/(lxgwwenkai-(?:regular|bold)-subset-\d+\.woff2)$/;
const MASHANZHENG_RE = /^mashanzheng\/(v\d+\/[A-Za-z0-9._-]+\.woff2)$/;

export function resolveAllowedFontPath(r2SubKey: string): AllowedFontTarget | null {
  if (
    !r2SubKey ||
    r2SubKey.includes('..') ||
    r2SubKey.includes('\\') ||
    r2SubKey.includes('\0') ||
    !ALLOWED_FONT_SUBKEYS.has(r2SubKey)
  ) {
    return null;
  }

  const lxgwMatch = LXGW_RE.exec(r2SubKey);
  if (lxgwMatch) {
    const filename = lxgwMatch[1]!;
    return {
      upstreamOrigin: 'jsdelivr',
      upstreamPath: `npm/lxgw-wenkai-webfont@1.7.0/files/${filename}`,
      storeKey: `fonts/lxgw-1.7.0/${filename}`,
      contentType: 'font/woff2',
      allowBufferCacheWhenChunked: true,
    };
  }

  const mszMatch = MASHANZHENG_RE.exec(r2SubKey);
  if (mszMatch) {
    const rest = mszMatch[1]!;
    return {
      upstreamOrigin: 'gstatic',
      upstreamPath: `s/mashanzheng/${rest}`,
      storeKey: `fonts/mashanzheng/${rest}`,
      contentType: 'font/woff2',
      allowBufferCacheWhenChunked: true,
    };
  }

  return null;
}
