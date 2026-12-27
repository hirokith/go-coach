import { describe, expect, it } from 'vitest';
import { resolveAllowedFontPath } from '../shared/fontAssetKeys';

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
