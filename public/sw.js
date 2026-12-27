/* 弈灵 App Shell Service Worker — 保留 COOP/COEP 隔离头且绝不触碰 KataGo 模型缓存 */
const CACHE_PREFIX = 'go-coach-shell-';
const CACHE_VERSION = '__SW_CACHE_VERSION__';
const CACHE_NAME = CACHE_PREFIX + CACHE_VERSION;
const PRECACHE_URLS = /*__SW_PRECACHE_URLS__*/ ['/'];

function ensureIsolationHeaders(response) {
  if (!response || !response.ok || response.status !== 200 || response.type !== 'basic') {
    return response;
  }
  const hasCoop = response.headers.get('Cross-Origin-Opener-Policy');
  const hasCoep = response.headers.get('Cross-Origin-Embedder-Policy');
  const hasCorp = response.headers.get('Cross-Origin-Resource-Policy');
  if (hasCoop && hasCoep && hasCorp) {
    return response;
  }
  const headers = new Headers(response.headers);
  if (!hasCoop) headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  if (!hasCoep) headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
  if (!hasCorp) headers.set('Cross-Origin-Resource-Policy', 'same-origin');
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function openShellCache() {
  try {
    return await caches.open(CACHE_NAME);
  } catch {
    return null;
  }
}

async function safeCachePut(cache, key, response) {
  if (!cache) return;
  try {
    await cache.put(key, response);
  } catch {
    // 存储配额满等写入异常时静默降级，确保网络响应照常返回
  }
}

function classifyRequest(request) {
  if (request.method !== 'GET') return 'bypass';
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return 'bypass';

  const pathname = url.pathname;
  if (
    pathname.startsWith('/api/') ||
    pathname.startsWith('/r2-models/') ||
    pathname === '/sw.js'
  ) {
    return 'bypass';
  }
  if (request.mode === 'navigate') return 'navigate';
  if (
    pathname.startsWith('/assets/') ||
    pathname.startsWith('/r2-fonts/') ||
    pathname.startsWith('/tfjs/') ||
    pathname.startsWith('/icons/')
  ) {
    return 'cache-first';
  }
  return 'stale-while-revalidate';
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      for (const url of PRECACHE_URLS) {
        const res = await fetch(new Request(url, { cache: 'reload' }));
        if (!res.ok || res.status !== 200) {
          throw new Error(`Failed to precache ${url}: HTTP ${res.status}`);
        }
        const normalized = ensureIsolationHeaders(res);
        await cache.put(url, normalized);
      }
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      // 仅清理本 SW 的旧版本外壳缓存，严禁触碰 go-coach-models-cache-v1 等模型缓存
      await Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
          .map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    void self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const action = classifyRequest(event.request);
  if (action === 'bypass') return;

  if (action === 'navigate') {
    event.respondWith(
      (async () => {
        const cache = await openShellCache();
        try {
          const networkRes = await fetch(event.request);
          if (networkRes.ok && networkRes.status === 200) {
            const normalized = ensureIsolationHeaders(networkRes);
            await safeCachePut(cache, '/index.html', normalized.clone());
            return normalized;
          }
          return ensureIsolationHeaders(networkRes);
        } catch {
          if (cache) {
            const cached =
              (await cache.match('/index.html')) || (await cache.match('/'));
            if (cached) return ensureIsolationHeaders(cached);
          }
          throw new Error('Offline and no cached app shell available');
        }
      })(),
    );
    return;
  }

  if (action === 'cache-first') {
    event.respondWith(
      (async () => {
        const cache = await openShellCache();
        if (cache) {
          const cached = await cache.match(event.request);
          if (cached) return ensureIsolationHeaders(cached);
        }

        const networkRes = await fetch(event.request);
        if (networkRes.ok && networkRes.status === 200) {
          const normalized = ensureIsolationHeaders(networkRes);
          await safeCachePut(cache, event.request, normalized.clone());
          return normalized;
        }
        return ensureIsolationHeaders(networkRes);
      })(),
    );
    return;
  }

  // stale-while-revalidate：其余同源静态资源（如 /manifest.json、/favicon.svg）
  event.respondWith(
    (async () => {
      const cache = await openShellCache();
      const cached = cache ? await cache.match(event.request) : undefined;
      const networkPromise = fetch(event.request)
        .then(async (networkRes) => {
          if (networkRes.ok && networkRes.status === 200) {
            const normalized = ensureIsolationHeaders(networkRes);
            await safeCachePut(cache, event.request, normalized.clone());
            return normalized;
          }
          return ensureIsolationHeaders(networkRes);
        })
        .catch(() => null);

      if (cached) {
        event.waitUntil(networkPromise);
        return ensureIsolationHeaders(cached);
      }

      const fresh = await networkPromise;
      if (fresh) return fresh;
      throw new Error(`Offline and uncached resource: ${event.request.url}`);
    })(),
  );
});
