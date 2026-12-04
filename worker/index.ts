/**
 * Cloudflare Worker 边缘入口
 *
 * 1. `/r2-models/:name`：同源流式下发 R2 中的 `@F16@` 压缩 `b18` / `humanv0` 权重（免 CORS，支持长效缓存）；
 * 2. `/api/session/:gameId/*`：家庭访问口令（FAMILY_PASSCODE）鉴权后路由至对应 `GameCoachDO`；
 * 3. 静态 PWA 资源转发并注入 `COOP/COEP` 隔离头，确保 WASM 多线程加速可用。
 */
import { GameCoachDO, type WorkerEnv } from './gameCoachDO';

export { GameCoachDO };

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

function checkFamilyPasscode(request: Request, url: URL, env: WorkerEnv): boolean {
  const expected = env.FAMILY_PASSCODE?.trim();
  if (!expected) return true; // 未设置口令时默认放行（方便本地开发）

  const authHeader = request.headers.get('Authorization');
  if (authHeader === `Bearer ${expected}`) return true;
  const queryCode = url.searchParams.get('passcode');
  return queryCode === expected;
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);

    // CORS 预检（支持本地 Vite 5173 直连 Wrangler 8787 调试）
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': request.headers.get('Origin') || '*',
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        },
      });
    }

    // 1. 同源 R2 模型权重下发
    if (url.pathname.startsWith('/r2-models/')) {
      const key = url.pathname.slice('/r2-models/'.length);
      if (!key || !env.MODEL_BUCKET) {
        return new Response('R2 model bucket not configured', { status: 404 });
      }
      const obj = await env.MODEL_BUCKET.get(key);
      if (!obj) {
        return new Response(`Model ${key} not found in R2`, { status: 404 });
      }
      const headers = new Headers();
      obj.writeHttpMetadata(headers);
      headers.set('Content-Type', 'application/octet-stream');
      headers.set('Cache-Control', 'public, max-age=31536000, immutable');
      headers.set('Cross-Origin-Resource-Policy', 'cross-origin');
      headers.set('Access-Control-Allow-Origin', '*');
      if (obj.size) headers.set('Content-Length', String(obj.size));
      return new Response(obj.body, { status: 200, headers });
    }

    // 2. Durable Object 会话路由 (/api/session/:gameId/ws | /api/session/:gameId/state)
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
      return withIsolationHeaders(assetRes);
    }

    return new Response('Go Coach Worker Ready', { status: 200 });
  },
};
