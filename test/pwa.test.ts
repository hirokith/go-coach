import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import {
  collectPrecacheUrls,
  computePrecacheVersion,
  renderServiceWorkerTemplate,
} from '../scripts/pwaSwBuild.mjs';
import {
  isRunningStandalone,
  type NavigatorWithPwa,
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

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function readPngDimensions(filePath: string): { width: number; height: number } {
  const buf = fs.readFileSync(filePath);
  expect(buf.byteLength, `${filePath} 过短，不是合法 PNG`).toBeGreaterThanOrEqual(24);
  expect(buf.subarray(0, 8).equals(PNG_SIGNATURE), `${filePath} PNG 魔数签名无效`).toBe(true);
  expect(buf.subarray(12, 16).toString('ascii'), `${filePath} 缺少 IHDR 块`).toBe('IHDR');
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

class MockHeaders {
  private readonly map = new Map<string, string>();

  constructor(init?: Record<string, string> | MockHeaders) {
    if (init instanceof MockHeaders) {
      init.map.forEach((v, k) => this.map.set(k, v));
    } else if (init) {
      for (const [k, v] of Object.entries(init)) {
        this.map.set(k.toLowerCase(), v);
      }
    }
  }

  get(name: string): string | null {
    return this.map.get(name.toLowerCase()) ?? null;
  }

  set(name: string, value: string): void {
    this.map.set(name.toLowerCase(), value);
  }
}

class MockResponse {
  readonly body: string;
  readonly status: number;
  readonly statusText: string;
  readonly ok: boolean;
  readonly type: string;
  readonly headers: MockHeaders;

  constructor(
    body: string,
    init?: {
      status?: number;
      statusText?: string;
      type?: string;
      headers?: Record<string, string> | MockHeaders;
    },
  ) {
    this.body = body;
    this.status = init?.status ?? 200;
    this.statusText = init?.statusText ?? (this.status === 200 ? 'OK' : 'Error');
    this.ok = this.status >= 200 && this.status < 300;
    this.type = init?.type ?? 'basic';
    this.headers = new MockHeaders(init?.headers);
  }

  clone(): MockResponse {
    return new MockResponse(this.body, {
      status: this.status,
      statusText: this.statusText,
      type: this.type,
      headers: this.headers,
    });
  }
}

interface MockRequestInit {
  method?: string;
  mode?: RequestMode;
  cache?: RequestCache;
}

function createSwHarness(options: {
  origin?: string;
  version?: string;
  precacheUrls?: string[];
  initialCaches?: Record<string, Record<string, MockResponse>>;
  fetchHandler?: (url: string, init?: MockRequestInit) => Promise<MockResponse>;
  putError?: Error;
}) {
  const origin = options.origin ?? 'https://go-coach.example';
  const version = options.version ?? '111122223333';
  const precacheUrls = options.precacheUrls ?? ['/', '/index.html', '/assets/app.js'];

  const cacheStore = new Map<string, Map<string, MockResponse>>();
  if (options.initialCaches) {
    for (const [name, entries] of Object.entries(options.initialCaches)) {
      const m = new Map<string, MockResponse>();
      for (const [k, v] of Object.entries(entries)) {
        m.set(new URL(k, origin).href, v.clone());
      }
      cacheStore.set(name, m);
    }
  }

  const normalizeKey = (input: string | { url: string }): string =>
    new URL(typeof input === 'string' ? input : input.url, origin).href;

  class MockRequest {
    readonly url: string;
    readonly method: string;
    readonly mode: RequestMode;

    constructor(input: string, init?: MockRequestInit) {
      this.url = new URL(input, origin).href;
      this.method = init?.method ?? 'GET';
      this.mode = init?.mode ?? 'cors';
    }
  }

  let skipWaitingCalled = 0;
  let clientsClaimCalled = 0;
  const listeners = new Map<string, Array<(event: unknown) => void>>();

  const caches = {
    async open(name: string) {
      let bucket = cacheStore.get(name);
      if (!bucket) {
        bucket = new Map<string, MockResponse>();
        cacheStore.set(name, bucket);
      }
      return {
        async put(req: string | { url: string }, res: MockResponse) {
          if (options.putError) throw options.putError;
          bucket.set(normalizeKey(req), res.clone());
        },
        async match(req: string | { url: string }) {
          return bucket.get(normalizeKey(req))?.clone();
        },
      };
    },
    async keys() {
      return Array.from(cacheStore.keys());
    },
    async delete(name: string) {
      return cacheStore.delete(name);
    },
  };

  const selfObj = {
    location: { origin },
    clients: {
      async claim() {
        clientsClaimCalled += 1;
      },
    },
    async skipWaiting() {
      skipWaitingCalled += 1;
    },
    addEventListener(type: string, handler: (event: unknown) => void) {
      const list = listeners.get(type) ?? [];
      list.push(handler);
      listeners.set(type, list);
    },
  };

  const swTemplate = fs.readFileSync(path.resolve(process.cwd(), 'public', 'sw.js'), 'utf8');
  const swSource = renderServiceWorkerTemplate(swTemplate, { version, precacheUrls });

  const sandbox = {
    self: selfObj,
    caches,
    Headers: MockHeaders,
    Response: MockResponse,
    Request: MockRequest,
    URL,
    fetch: (input: string | { url: string }, init?: MockRequestInit) => {
      const url = typeof input === 'string' ? new URL(input, origin).href : input.url;
      if (options.fetchHandler) return options.fetchHandler(url, init);
      return Promise.resolve(new MockResponse('ok', { status: 200 }));
    },
  };

  vm.runInNewContext(swSource, sandbox, { filename: 'sw.js' });

  const dispatchExtendable = async (type: 'install' | 'activate') => {
    const waits: Array<Promise<unknown>> = [];
    const handlers = listeners.get(type) ?? [];
    for (const h of handlers) {
      h({
        waitUntil(p: Promise<unknown>) {
          waits.push(p);
        },
      });
    }
    await Promise.all(waits);
  };

  const dispatchMessage = (data: unknown) => {
    for (const h of listeners.get('message') ?? []) {
      h({ data });
    }
  };

  const dispatchFetch = async (urlPath: string, init?: MockRequestInit) => {
    const req = new MockRequest(urlPath, init);
    let responded = false;
    const captured: { promise: Promise<MockResponse> | null } = { promise: null };
    const backgroundWaits: Array<Promise<unknown>> = [];

    for (const h of listeners.get('fetch') ?? []) {
      h({
        request: req,
        respondWith(p: Promise<MockResponse>) {
          responded = true;
          captured.promise = p;
        },
        waitUntil(p: Promise<unknown>) {
          backgroundWaits.push(p);
        },
      });
    }

    const response: MockResponse | null = captured.promise ? await captured.promise : null;
    if (backgroundWaits.length > 0) {
      await Promise.all(backgroundWaits);
    }
    return { responded, response };
  };

  return {
    origin,
    cacheName: `go-coach-shell-${version}`,
    cacheStore,
    dispatchExtendable,
    dispatchMessage,
    dispatchFetch,
    getSkipWaitingCalled: () => skipWaitingCalled,
    getClientsClaimCalled: () => clientsClaimCalled,
  };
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
      writeFileRecursive(tmpDir, 'assets/kokoroTtsWorker-xyz.js', 'console.log(2)');
      writeFileRecursive(
        tmpDir,
        'assets/ort-wasm-simd-threaded.asyncify-abc.wasm',
        new Uint8Array([0, 97, 115, 109]),
      );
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
  it('包含稳定 id、standalone 显示模式，且所有 PNG 具备合法签名与匹配尺寸', () => {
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

      if (icon.type === 'image/png') {
        const match = /^(\d+)x(\d+)$/.exec(icon.sizes);
        expect(match, `非法 PNG 尺寸声明: ${icon.sizes}`).not.toBeNull();
        const dims = readPngDimensions(iconFile);
        expect(dims).toEqual({
          width: Number(match![1]),
          height: Number(match![2]),
        });
      }
    }

    const appleTouchIcon = path.join(publicDir, 'icons', 'apple-touch-icon-180.png');
    expect(fs.existsSync(appleTouchIcon)).toBe(true);
    expect(readPngDimensions(appleTouchIcon)).toEqual({ width: 180, height: 180 });
  });
});

describe('public/sw.js 真实脚本行为验证', () => {
  it('install 对任意预缓存资源返回非 200 时均中止安装，全成功时写入并补齐隔离头', async () => {
    const failing = createSwHarness({
      precacheUrls: ['/', '/index.html', '/assets/app.js'],
      fetchHandler: async (url) => {
        if (url.endsWith('/assets/app.js')) {
          return new MockResponse('error', { status: 503 });
        }
        return new MockResponse('ok', { status: 200 });
      },
    });
    await expect(failing.dispatchExtendable('install')).rejects.toThrow(/\/assets\/app\.js.*503/);

    const ok = createSwHarness({
      precacheUrls: ['/', '/index.html', '/assets/app.js'],
      fetchHandler: async () => new MockResponse('ok', { status: 200 }),
    });
    await ok.dispatchExtendable('install');

    const bucket = ok.cacheStore.get(ok.cacheName);
    expect(bucket?.size).toBe(3);
    const cachedJs = bucket?.get(`${ok.origin}/assets/app.js`);
    expect(cachedJs?.headers.get('Cross-Origin-Opener-Policy')).toBe('same-origin');
    expect(cachedJs?.headers.get('Cross-Origin-Embedder-Policy')).toBe('require-corp');
    expect(cachedJs?.headers.get('Cross-Origin-Resource-Policy')).toBe('same-origin');
  });

  it('activate 仅删除旧版外壳缓存并绝不触碰模型缓存，message 支持 SKIP_WAITING', async () => {
    const harness = createSwHarness({
      version: 'abcdef123456',
      initialCaches: {
        'go-coach-shell-000000000000': { '/index.html': new MockResponse('old') },
        'go-coach-shell-abcdef123456': { '/index.html': new MockResponse('cur') },
        'go-coach-models-cache-v1': { '/model.bin.gz': new MockResponse('weights') },
        'other-app-cache-v1': { '/x': new MockResponse('other') },
      },
    });

    await harness.dispatchExtendable('activate');
    expect(Array.from(harness.cacheStore.keys()).sort()).toEqual([
      'go-coach-models-cache-v1',
      'go-coach-shell-abcdef123456',
      'other-app-cache-v1',
    ]);
    expect(harness.getClientsClaimCalled()).toBe(1);

    harness.dispatchMessage({ type: 'SKIP_WAITING' });
    expect(harness.getSkipWaitingCalled()).toBe(1);
  });

  it('fetch 正确绕过非 GET/跨源/API/模型/sw.js 并执行对应缓存策略', async () => {
    const harness = createSwHarness({
      initialCaches: {
        'go-coach-shell-111122223333': {
          '/index.html': new MockResponse('cached-shell'),
          '/icons/icon-192.png': new MockResponse('cached-icon'),
          '/manifest.json': new MockResponse('cached-manifest'),
        },
      },
      fetchHandler: async (url) => {
        if (url.includes('/g/g_1')) {
          throw new Error('offline');
        }
        return new MockResponse(`net:${new URL(url).pathname}`, { status: 200 });
      },
    });

    expect((await harness.dispatchFetch('/assets/a.js', { method: 'POST' })).responded).toBe(false);
    expect((await harness.dispatchFetch('https://other.example/assets/a.js')).responded).toBe(
      false,
    );
    expect((await harness.dispatchFetch('/api/session/g_1/state')).responded).toBe(false);
    expect((await harness.dispatchFetch('/r2-models/kata1.bin.gz')).responded).toBe(false);
    expect((await harness.dispatchFetch('/sw.js')).responded).toBe(false);

    // 导航离线回退 /index.html
    const navRes = await harness.dispatchFetch('/g/g_1', { mode: 'navigate' });
    expect(navRes.responded).toBe(true);
    expect(navRes.response?.body).toBe('cached-shell');

    // cache-first 命中缓存
    const iconRes = await harness.dispatchFetch('/icons/icon-192.png');
    expect(iconRes.response?.body).toBe('cached-icon');

    // stale-while-revalidate 立即返回缓存并在后台更新
    const swrRes = await harness.dispatchFetch('/manifest.json');
    expect(swrRes.response?.body).toBe('cached-manifest');
    const updatedManifest = harness.cacheStore
      .get(harness.cacheName)
      ?.get(`${harness.origin}/manifest.json`);
    expect(updatedManifest?.body).toBe('net:/manifest.json');
  });

  it('cache.put 抛出存储配额异常时，所有运行时 fetch 策略仍正常返回网络响应', async () => {
    const quotaErr = new Error('QuotaExceededError');
    const harness = createSwHarness({
      putError: quotaErr,
      fetchHandler: async (url) => new MockResponse(`fresh:${new URL(url).pathname}`, { status: 200 }),
    });

    const nav = await harness.dispatchFetch('/games', { mode: 'navigate' });
    expect(nav.response?.status).toBe(200);
    expect(nav.response?.body).toBe('fresh:/games');
    expect(nav.response?.headers.get('Cross-Origin-Embedder-Policy')).toBe('require-corp');

    const wasm = await harness.dispatchFetch('/tfjs/tfjs-backend-wasm.wasm');
    expect(wasm.response?.status).toBe(200);
    expect(wasm.response?.body).toBe('fresh:/tfjs/tfjs-backend-wasm.wasm');
    expect(wasm.response?.headers.get('Cross-Origin-Opener-Policy')).toBe('same-origin');

    const manifest = await harness.dispatchFetch('/manifest.json');
    expect(manifest.response?.status).toBe(200);
    expect(manifest.response?.body).toBe('fresh:/manifest.json');
    expect(manifest.response?.headers.get('Cross-Origin-Resource-Policy')).toBe('same-origin');
  });
});

describe('PWA 运行时探测 helper (src/pwa/pwaCore.ts)', () => {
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

describe('iPadOS PWA 顶部安全区与防玻璃模糊结构校验', () => {
  it('index.html 与 src/styles.css 包含 standalone 全屏贯通安全区变量、工作台锁屏与 top-edge-guard', () => {
    const html = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
    const css = fs.readFileSync(path.resolve(process.cwd(), 'src', 'styles.css'), 'utf8');

    expect(html).toContain('class="pwa-safe-top-bar"');
    expect(html).toContain('class="pwa-top-edge-guard"');
    expect(html).toContain('name="apple-mobile-web-app-status-bar-style" content="default"');
    expect(html).not.toContain('black-translucent');
    expect(css).toContain('--app-safe-top: env(safe-area-inset-top, 0px);');
    expect(css).toContain('--app-safe-bottom: env(safe-area-inset-bottom, 0px);');
    expect(css).not.toContain('100vh');
    expect(css).toContain('html.workbench-locked');
    expect(css).toContain('html.workbench-locked .pwa-safe-top-bar');
    expect(css).toContain('overflow: hidden;');
    expect(css).not.toContain('padding-bottom: env(safe-area-inset-bottom);');
    expect(css).toContain('background-clip: text;');
    expect(css).toContain('height: max(12px, env(safe-area-inset-top, 0px));');
  });

  it('index.html 与 src/fonts.css 不含任何第三方海外字体或外部域名外链', () => {
    const html = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
    const fontsCss = fs.readFileSync(path.resolve(process.cwd(), 'src', 'fonts.css'), 'utf8');

    for (const host of ['fonts.googleapis.com', 'fonts.gstatic.com', 'cdn.jsdelivr.net']) {
      expect(html).not.toContain(host);
      expect(fontsCss).not.toContain(host);
    }
    expect(html).not.toMatch(/(?:https?:)?\/\//i);
    expect(fontsCss).not.toMatch(/(?:https?:)?\/\//i);
    const cssUrls = Array.from(fontsCss.matchAll(/url\(\s*['"]?([^'")\s]+)['"]?\s*\)/g), (m) => m[1]);
    expect(cssUrls.length).toBeGreaterThan(0);
    for (const u of cssUrls) {
      expect(u.startsWith('/r2-fonts/')).toBe(true);
    }
    expect(fontsCss).toContain('/r2-fonts/lxgw/');
    expect(fontsCss).toContain('/r2-fonts/mashanzheng/');
  });
});
