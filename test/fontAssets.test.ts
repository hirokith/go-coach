import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveAllowedFontPath } from '../shared/fontAssetKeys';
import { ALLOWED_FONT_SUBKEYS } from '../shared/fontAssetManifest';

describe('全站字体同源白名单校验 (/r2-fonts/...)', () => {
  it('放行 LXGW WenKai 与 Ma Shan Zheng 合法 woff2 分片', () => {
    expect(resolveAllowedFontPath('lxgw/lxgwwenkai-regular-subset-117.woff2')).toEqual({
      upstreamOrigin: 'jsdelivr',
      upstreamPath: 'npm/lxgw-wenkai-webfont@1.7.0/files/lxgwwenkai-regular-subset-117.woff2',
      storeKey: 'fonts/lxgw-1.7.0/lxgwwenkai-regular-subset-117.woff2',
      contentType: 'font/woff2',
      allowBufferCacheWhenChunked: true,
    });

    expect(resolveAllowedFontPath('lxgw/lxgwwenkai-bold-subset-4.woff2')).toEqual({
      upstreamOrigin: 'jsdelivr',
      upstreamPath: 'npm/lxgw-wenkai-webfont@1.7.0/files/lxgwwenkai-bold-subset-4.woff2',
      storeKey: 'fonts/lxgw-1.7.0/lxgwwenkai-bold-subset-4.woff2',
      contentType: 'font/woff2',
      allowBufferCacheWhenChunked: true,
    });

    expect(
      resolveAllowedFontPath(
        'mashanzheng/v18/NaPecZTRCLxvwo41b4gvzkXaRMHsCoRTJKKTqxFXqIji1hn3wSpSEA3eSpJy0awdsFt2Zfc6SSE.117.woff2',
      ),
    ).toEqual({
      upstreamOrigin: 'gstatic',
      upstreamPath:
        's/mashanzheng/v18/NaPecZTRCLxvwo41b4gvzkXaRMHsCoRTJKKTqxFXqIji1hn3wSpSEA3eSpJy0awdsFt2Zfc6SSE.117.woff2',
      storeKey:
        'fonts/mashanzheng/v18/NaPecZTRCLxvwo41b4gvzkXaRMHsCoRTJKKTqxFXqIji1hn3wSpSEA3eSpJy0awdsFt2Zfc6SSE.117.woff2',
      contentType: 'font/woff2',
      allowBufferCacheWhenChunked: true,
    });
  });

  it('精确清单与 src/fonts.css 引用完全一致，并拦截越界分片号与未登记版本号', () => {
    const fontsCss = fs.readFileSync(path.resolve(process.cwd(), 'src', 'fonts.css'), 'utf8');
    const cssSubkeys = new Set(
      Array.from(fontsCss.matchAll(/url\(\s*['"]?\/r2-fonts\/([^'")\s]+)['"]?\s*\)/g), (m) => m[1]),
    );
    expect(cssSubkeys.size).toBe(ALLOWED_FONT_SUBKEYS.size);
    for (const key of cssSubkeys) {
      expect(ALLOWED_FONT_SUBKEYS.has(key)).toBe(true);
      expect(resolveAllowedFontPath(key)).not.toBeNull();
    }

    // 越界分片号与非白名单版本号即便符合旧正则格式也必须被拦截
    expect(resolveAllowedFontPath('lxgw/lxgwwenkai-regular-subset-999.woff2')).toBeNull();
    expect(
      resolveAllowedFontPath(
        'mashanzheng/v99/NaPecZTRCLxvwo41b4gvzkXaRMHsCoRTJKKTqxFXqIji1hn3wSpSEA3eSpJy0awdsFt2Zfc6SSE.117.woff2',
      ),
    ).toBeNull();
  });

  it('拦截路径穿越、非法后缀、其它字体与异常路径', () => {
    expect(resolveAllowedFontPath('')).toBeNull();
    expect(resolveAllowedFontPath('lxgw/../secret.woff2')).toBeNull();
    expect(resolveAllowedFontPath('lxgw/lxgwwenkai-regular-subset-1.css')).toBeNull();
    expect(resolveAllowedFontPath('lxgw/lxgwwenkai-thin-subset-1.woff2')).toBeNull();
    expect(resolveAllowedFontPath('mashanzheng/v18/../../evil.woff2')).toBeNull();
    expect(resolveAllowedFontPath('mashanzheng/v18/font.ttf')).toBeNull();
    expect(resolveAllowedFontPath('notoserif/v1/a.woff2')).toBeNull();
    expect(resolveAllowedFontPath('lxgw\\lxgwwenkai-regular-subset-1.woff2')).toBeNull();
  });
});
