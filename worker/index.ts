/**
 * Cloudflare Worker 边缘入口
 *
 * 1. `/r2-models/:name`：同源流式下发 R2 中的 `b18` / `humanv0` 权重；
 *    若本地开发（`.wrangler/state/v3/r2`）或云端 R2 尚未写入该权重，Worker 在服务端流式回源官方镜像，
 *    同时通过 `tee()` + `FixedLengthStream` 异步落盘写入 `MODEL_BUCKET`，后续任意浏览器请求直接走本地磁盘秒读；
 * 2. `/api/session/:gameId/*`：家庭访问口令（FAMILY_PASSCODE）鉴权后路由至对应 `GameCoachDO`；
 * 3. 静态 PWA 资源转发并注入 `COOP/COEP` 隔离头，确保 WASM 多线程加速可用。
 */
import { resolveUpstreamModelStoreKey } from '../shared/modelKeys';
import { handleBenchmarkApiRequest } from './benchHandler';
import { GameCoachDO, type WorkerEnv } from './gameCoachDO';
import { handleYikeSgfRequest } from './yikeHandler';

export { GameCoachDO, resolveUpstreamModelStoreKey };

const UPSTREAM_MODEL_MIRRORS: Record<string, string> = {
  'kata1-b18c384nbt.f16.bin.gz':
    'https://media.katagotraining.org/uploaded/networks/models/kata1/kata1-b18c384nbt-s9996604416-d4316597426.bin.gz',
  'kata1-b18c384nbt.bin.gz':
    'https://media.katagotraining.org/uploaded/networks/models/kata1/kata1-b18c384nbt-s9996604416-d4316597426.bin.gz',
  'b18c384nbt-humanv0.f16.bin.gz':
    'https://github.com/lightvector/KataGo/releases/download/v1.15.0/b18c384nbt-humanv0.bin.gz',
  'b18c384nbt-humanv0.bin.gz':
    'https://github.com/lightvector/KataGo/releases/download/v1.15.0/b18c384nbt-humanv0.bin.gz',
};

function withIsolationHeaders(res: Response): Response {
  const headers = new Headers(res.headers);
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
  headers.set('Cross-Origin-Resource-Policy', 'same-origin');
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

function buildModelStreamHeaders(size?: number | null): Headers {
  const headers = new Headers();
  headers.set('Content-Type', 'application/octet-stream');
  headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  headers.set('Cross-Origin-Resource-Policy', 'cross-origin');
  headers.set('Access-Control-Allow-Origin', '*');
  if (size && size > 0) {
    headers.set('Content-Length', String(size));
  }
  return headers;
}

function checkFamilyPasscode(request: Request, url: URL, env: WorkerEnv): boolean {
  const expected = env.FAMILY_PASSCODE?.trim();
  if (!expected) return true; // 未设置口令时默认放行（方便本地开发）

  const authHeader = request.headers.get('Authorization');
  if (authHeader === `Bearer ${expected}`) return true;
  const queryCode = url.searchParams.get('passcode');
  return queryCode === expected;
}

export default {
  async fetch(request: Request, env: WorkerEnv, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    // CORS 预检（支持本地 Vite 5173 直连 Wrangler 8787 调试）
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': request.headers.get('Origin') || '*',
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, Authorization',
          'Cross-Origin-Resource-Policy': 'cross-origin',
        },
      });
    }

    // 1. 同源 R2 模型权重下发（未命中时服务端免跨域流式回源，并自动落盘缓存至本地/云端 R2）
    if (url.pathname.startsWith('/r2-models/')) {
      const key = decodeURIComponent(url.pathname.slice('/r2-models/'.length));
      if (!key) {
        return new Response('Missing model key', { status: 400 });
      }

      if (env.MODEL_BUCKET) {
        const altKey = key.endsWith('.f16.bin.gz') ? resolveUpstreamModelStoreKey(key) : null;
        const obj = (await env.MODEL_BUCKET.get(key)) ?? (altKey ? await env.MODEL_BUCKET.get(altKey) : null);
        if (obj) {
          const headers = buildModelStreamHeaders(obj.size);
          return new Response(obj.body, { status: 200, headers });
        }
      }

      const upstreamUrl = UPSTREAM_MODEL_MIRRORS[key];
      if (upstreamUrl) {
        const upstreamRes = await fetch(upstreamUrl, {
          headers: {
            'Accept-Encoding': 'identity',
            'User-Agent': 'go-coach-worker/0.1',
          },
          redirect: 'follow',
        });
        if (!upstreamRes.ok || !upstreamRes.body) {
          return new Response(
            `Upstream model mirror returned HTTP ${upstreamRes.status}`,
            { status: 502, headers: buildModelStreamHeaders(null) },
          );
        }
        const hasContentEncoding = Boolean(upstreamRes.headers.get('content-encoding'));
        const rawLen = !hasContentEncoding ? Number(upstreamRes.headers.get('content-length') ?? 0) : 0;
        const headers = buildModelStreamHeaders(rawLen);

        // 若绑定了 MODEL_BUCKET（本地开发对应 .wrangler/state/v3/r2/go-coach-models），流式分流写入 R2 落盘；
        // 上游镜像为官方 FP32 .bin.gz，落盘时统一使用 .bin.gz 键名，避免污染 .f16.bin.gz 键名
        if (env.MODEL_BUCKET && rawLen > 0 && typeof FixedLengthStream !== 'undefined') {
          const bucket = env.MODEL_BUCKET;
          const storeKey = resolveUpstreamModelStoreKey(key);
          const [clientStream, storeStream] = upstreamRes.body.tee();
          const fixed = new FixedLengthStream(rawLen);
          const pipePromise = storeStream.pipeTo(fixed.writable);
          const putPromise = bucket.put(storeKey, fixed.readable, {
            httpMetadata: { contentType: 'application/octet-stream' },
          });
          ctx.waitUntil(Promise.all([pipePromise, putPromise]).catch(() => {}));
          return new Response(clientStream, { status: 200, headers });
        }

        return new Response(upstreamRes.body, { status: 200, headers });
      }

      return new Response(`Model ${key} not found in R2`, {
        status: 404,
        headers: buildModelStreamHeaders(null),
      });
    }

    // 2. 引擎真机性能基准上报与查询 (/api/bench)
    if (url.pathname === '/api/bench') {
      return handleBenchmarkApiRequest(request, url, {
        bucket: env.MODEL_BUCKET,
        isAuthorized: checkFamilyPasscode(request, url, env),
      });
    }

    // 2.5 弈客公开棋谱分享链接提取 (/api/yike-sgf)
    if (url.pathname === '/api/yike-sgf') {
      return handleYikeSgfRequest(request, url, {
        browser: env.BROWSER,
        bucket: env.MODEL_BUCKET,
        isAuthorized: checkFamilyPasscode(request, url, env),
        waitUntil: (p) => ctx.waitUntil(p),
      });
    }

    // 3. Durable Object 会话路由 (/api/session/:gameId/ws | /api/session/:gameId/state)
    const sessionMatch = /^\/api\/session\/([a-zA-Z0-9_-]+)\/(ws|state)$/.exec(url.pathname);
    if (sessionMatch) {
      if (!checkFamilyPasscode(request, url, env)) {
        return Response.json({ error: '家庭访问口令不正确，请在设置中输入正确口令' }, { status: 401 });
      }
      const gameId = sessionMatch[1]!;
      const doId = env.GAME_COACH_DO.idFromName(gameId);
      const stub = env.GAME_COACH_DO.get(doId);
      return stub.fetch(request);
    }

    // 3. 静态前端资源 + COOP/COEP 头
    if (env.ASSETS) {
      const assetRes = await env.ASSETS.fetch(request);
      const isolated = withIsolationHeaders(assetRes);
      if (url.pathname === '/sw.js') {
        isolated.headers.set('Cache-Control', 'no-cache, no-store, must-revalidate');
        isolated.headers.set('Service-Worker-Allowed', '/');
      } else if (url.pathname === '/manifest.json') {
        isolated.headers.set('Content-Type', 'application/manifest+json; charset=utf-8');
        isolated.headers.set('Cache-Control', 'no-cache');
      }
      return isolated;
    }

    return new Response('Go Coach Worker Ready', { status: 200 });
  },
};
