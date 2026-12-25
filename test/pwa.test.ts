import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  collectPrecacheUrls,
  computePrecacheVersion,
  renderServiceWorkerTemplate,
} from '../scripts/pwaSwBuild.mjs';
import {
  classifySwRequest,
  isRunningStandalone,
  type NavigatorWithPwa,
  SHELL_CACHE_PREFIX,
  shouldDeleteCacheKey,
  supportsWebInstallApi,
} from '../src/pwa/pwaCore';

interface ManifestIconEntry {
  src: string;
  sizes: string;
  type: string;
  purpose?: string;
}

interface WebAppManifest {
  id?: string;
  name?: string;
  short_name?: string;
  start_url?: string;
  scope?: string;
  display?: string;
  icons?: ManifestIconEntry[];
}

function writeFileRecursive(root: string, relPath: string, content: string | Uint8Array): void {
  const full = path.join(root, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

describe('PWA Service Worker 构建注入 (scripts/pwaSwBuild.mjs)', () => {
  it('收集 App Shell 与 WASM 资源并严格排除敏感或超大文件', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'go-coach-sw-test-'));
    try {
      writeFileRecursive(tmpDir, 'index.html', '<html></html>');
      writeFileRecursive(tmpDir, 'manifest.json', '{}');
      writeFileRecursive(tmpDir, 'favicon.svg', '<svg></svg>');
      writeFileRecursive(tmpDir, 'sw.js', '// sw');
      writeFileRecursive(tmpDir, '_headers', '/*');
      writeFileRecursive(tmpDir, '.DS_Store', 'hidden');
      writeFileRecursive(tmpDir, 'assets/index-abc123.js', 'console.log(1)');
      writeFileRecursive(tmpDir, 'assets/index-abc123.js.map', '{}');
      writeFileRecursive(tmpDir, 'assets/style-def456.css', 'body{}');
      writeFileRecursive(tmpDir, 'icons/icon-192.png', new Uint8Array([1, 2, 3]));
      writeFileRecursive(tmpDir, 'icons/icon-512.png', new Uint8Array([4, 5, 6]));
      writeFileRecursive(tmpDir, 'tfjs/tfjs-backend-wasm.wasm', new Uint8Array([7, 8, 9]));
      writeFileRecursive(tmpDir, 'tfjs/readme.txt', 'ignore me');
      writeFileRecursive(tmpDir, 'models/kata1.bin', new Uint8Array([10]));
      writeFileRecursive(tmpDir, 'models/kata1.bin.gz', new Uint8Array([11]));
      writeFileRecursive(tmpDir, 'assets/extra.bin.gz', new Uint8Array([12]));

      const urls = collectPrecacheUrls(tmpDir);
      expect(urls).toEqual([
        '/',
        '/assets/index-abc123.js',
        '/assets/style-def456.css',
        '/favicon.svg',
        '/icons/icon-192.png',
        '/icons/icon-512.png',
        '/index.html',
        '/manifest.json',
        '/tfjs/tfjs-backend-wasm.wasm',
      ]);

      const v1 = computePrecacheVersion(tmpDir, urls);
      expect(v1).toMatch(/^[0-9a-f]{12}$/);

      writeFileRecursive(tmpDir, 'assets/index-abc123.js', 'console.log(2)');
      const v2 = computePrecacheVersion(tmpDir, urls);
      expect(v2).toMatch(/^[0-9a-f]{12}$/);
      expect(v2).not.toBe(v1);

      const template = [
        "const CACHE_VERSION = '__SW_CACHE_VERSION__';",
        "const PRECACHE_URLS = /*__SW_PRECACHE_URLS__*/ ['/'];",
      ].join('\n');
      const rendered = renderServiceWorkerTemplate(template, { version: v2, precacheUrls: urls });
      expect(rendered).toContain(`const CACHE_VERSION = '${v2}';`);
      expect(rendered).toContain(`const PRECACHE_URLS = ${JSON.stringify(urls)};`);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('模板缺少占位符时显式抛错', () => {
    expect(() =>
      renderServiceWorkerTemplate('const x = 1;', { version: 'abcdef123456', precacheUrls: ['/'] }),
    ).toThrow(/版本占位符/);
    expect(() =>
      renderServiceWorkerTemplate("const CACHE_VERSION = '__SW_CACHE_VERSION__';", {
        version: 'abcdef123456',
        precacheUrls: ['/'],
      }),
    ).toThrow(/预缓存占位符/);
  });
});

describe('public/manifest.json 与全平台图标文件校验', () => {
  it('包含稳定 id、standalone 显示模式及完整 any/maskable PNG 与 iOS 图标文件', () => {
    const publicDir = path.resolve(process.cwd(), 'public');
    const manifestPath = path.join(publicDir, 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as WebAppManifest;

    expect(manifest.id).toBe('/');
    expect(manifest.start_url).toBe('/');
    expect(manifest.scope).toBe('/');
    expect(manifest.display).toBe('standalone');
    expect(Array.isArray(manifest.icons)).toBe(true);

    const icons = manifest.icons ?? [];
    expect(
      icons.some((i) => i.sizes === '192x192' && i.type === 'image/png' && i.purpose === 'any'),
    ).toBe(true);
    expect(
      icons.some((i) => i.sizes === '512x512' && i.type === 'image/png' && i.purpose === 'any'),
    ).toBe(true);
    expect(
      icons.some(
        (i) => i.sizes === '192x192' && i.type === 'image/png' && i.purpose === 'maskable',
      ),
    ).toBe(true);
    expect(
      icons.some(
        (i) => i.sizes === '512x512' && i.type === 'image/png' && i.purpose === 'maskable',
      ),
    ).toBe(true);

    for (const icon of icons) {
      expect(icon.purpose).not.toBe('any maskable');
      const iconFile = path.join(publicDir, icon.src.replace(/^\/+/, ''));
      expect(fs.existsSync(iconFile), `缺失图标文件: ${iconFile}`).toBe(true);
      expect(fs.statSync(iconFile).size).toBeGreaterThan(0);
    }

    const appleTouchIcon = path.join(publicDir, 'icons', 'apple-touch-icon-180.png');
    expect(fs.existsSync(appleTouchIcon)).toBe(true);
    expect(fs.statSync(appleTouchIcon).size).toBeGreaterThan(0);
  });
});

describe('PWA 核心路由分流与缓存安全逻辑 (src/pwa/pwaCore.ts)', () => {
  const origin = 'https://go-coach.example';

  it('正确分类 bypass / navigate / cache-first / stale-while-revalidate 请求', () => {
    expect(classifySwRequest('POST', new URL(`${origin}/assets/a.js`), origin, 'cors')).toBe(
      'bypass',
    );
    expect(
      classifySwRequest('GET', new URL('https://other.example/assets/a.js'), origin, 'cors'),
    ).toBe('bypass');
    expect(
      classifySwRequest('GET', new URL(`${origin}/api/session/g_1/state`), origin, 'cors'),
    ).toBe('bypass');
    expect(
      classifySwRequest('GET', new URL(`${origin}/r2-models/kata1.bin.gz`), origin, 'cors'),
    ).toBe('bypass');
    expect(classifySwRequest('GET', new URL(`${origin}/sw.js`), origin, 'same-origin')).toBe(
      'bypass',
    );

    expect(classifySwRequest('GET', new URL(`${origin}/`), origin, 'navigate')).toBe('navigate');
    expect(classifySwRequest('GET', new URL(`${origin}/g/g_123`), origin, 'navigate')).toBe(
      'navigate',
    );
    expect(
      classifySwRequest('GET', new URL(`${origin}/review/g_123?m=10`), origin, 'navigate'),
    ).toBe('navigate');

    expect(classifySwRequest('GET', new URL(`${origin}/assets/app-123.js`), origin, 'cors')).toBe(
      'cache-first',
    );
    expect(
      classifySwRequest('GET', new URL(`${origin}/tfjs/tfjs-backend-wasm.wasm`), origin, 'cors'),
    ).toBe('cache-first');
    expect(classifySwRequest('GET', new URL(`${origin}/icons/icon-192.png`), origin, 'no-cors')).toBe(
      'cache-first',
    );

    expect(
      classifySwRequest('GET', new URL(`${origin}/manifest.json`), origin, 'same-origin'),
    ).toBe('stale-while-revalidate');
    expect(classifySwRequest('GET', new URL(`${origin}/favicon.svg`), origin, 'no-cors')).toBe(
      'stale-while-revalidate',
    );
  });

  it('仅删除旧版 App Shell 缓存，绝不删除 KataGo 模型缓存', () => {
    const active = `${SHELL_CACHE_PREFIX}abcdef123456`;
    expect(shouldDeleteCacheKey(`${SHELL_CACHE_PREFIX}000000000000`, active)).toBe(true);
    expect(shouldDeleteCacheKey(active, active)).toBe(false);
    expect(shouldDeleteCacheKey('go-coach-models-cache-v1', active)).toBe(false);
    expect(shouldDeleteCacheKey('other-app-cache-v1', active)).toBe(false);
  });

  it('正确识别 standalone 运行态与 Web Install API 支持情况', () => {
    const makeWindow = (opts: {
      iosStandalone?: boolean;
      displayStandalone?: boolean;
      wco?: boolean;
    }): Window =>
      ({
        navigator: { standalone: opts.iosStandalone } as NavigatorWithPwa,
        matchMedia: (query: string) =>
          ({
            matches:
              (query === '(display-mode: standalone)' && Boolean(opts.displayStandalone)) ||
              (query === '(display-mode: window-controls-overlay)' && Boolean(opts.wco)),
          }) as MediaQueryList,
      }) as unknown as Window;

    expect(isRunningStandalone(makeWindow({}))).toBe(false);
    expect(isRunningStandalone(makeWindow({ iosStandalone: true }))).toBe(true);
    expect(isRunningStandalone(makeWindow({ displayStandalone: true }))).toBe(true);
    expect(isRunningStandalone(makeWindow({ wco: true }))).toBe(true);

    class FakeNavWithoutInstall {}
    class FakeNavWithInstall {
      install(): Promise<void> {
        return Promise.resolve();
      }
    }
    expect(supportsWebInstallApi(FakeNavWithoutInstall as unknown as typeof Navigator)).toBe(false);
    expect(supportsWebInstallApi(FakeNavWithInstall as unknown as typeof Navigator)).toBe(true);
  });
});
