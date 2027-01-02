/**
 * Cloudflare Worker 边缘入口
 *
 * 1. `/r2-models/:name`：同源流式下发 R2 中的 `b18` / `humanv0` 权重；
 *    若本地开发（`.wrangler/state/v3/r2`）或云端 R2 尚未写入该权重，Worker 在服务端流式回源官方镜像，
 *    同时通过 `tee()` + `FixedLengthStream` 异步落盘写入 `MODEL_BUCKET`，后续任意浏览器请求直接走本地磁盘秒读；
 * 2. `/api/session/:gameId/*`：家庭访问口令（FAMILY_PASSCODE）鉴权后路由至对应 `GameCoachDO`；
 * 3. 静态 PWA 资源转发并注入 `COOP/COEP` 隔离头，确保 WASM 多线程加速可用。
 */
import { isDiagnostic } from '../shared/diagnostics';
import { resolveAllowedFontPath } from '../shared/fontAssetKeys';
import {
  type AllowedKokoroHfTarget,
  resolveAllowedKokoroHfPath,
  resolveAllowedOrtPath,
} from '../shared/kokoroModelKeys';
import { isAllowedKataGoModelKey, resolveUpstreamModelStoreKey } from '../shared/modelKeys';
import { checkFamilyPasscode } from './auth';
import { handleAuthAndProfileRequest } from './auth/routes';
import { isAllowedMutationOrigin, resolveSessionFromRequest } from './auth/session';
import { handleCreditsAndAdminRequest } from './credits/routes';
import { handleFeedbackRequest } from './feedback/routes';
import { formatHtmlLang } from '../shared/i18n';
import { GameCoachDO, type WorkerEnv } from './gameCoachDO';
import { buildLocalizedErrorJson, getWorkerT, resolveRequestLocale } from './i18n';
import { PlayerDO } from './playerDO';
import { handleYikeSgfRequest } from './yikeHandler';

export { GameCoachDO, PlayerDO, resolveUpstreamModelStoreKey };

// 仅对 ≤ 64 MiB 的资产在回源时通过 tee() 落盘 R2，避免超大权重双流缓冲突破 Worker 128 MB 内存限制
const MAX_R2_TEE_CACHE_BYTES = 64 * 1024 * 1024;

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

function buildModelStreamHeaders(
  size?: number | null,
  contentType = 'application/octet-stream',
): Headers {
  const headers = new Headers();
  headers.set('Content-Type', contentType);
  headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  headers.set('Cross-Origin-Resource-Policy', 'cross-origin');
  headers.set('Access-Control-Allow-Origin', '*');
  if (size && size > 0) {
    headers.set('Content-Length', String(size));
  }
  return headers;
}

function buildProxyErrorHeaders(): Headers {
  const headers = new Headers();
  headers.set('Content-Type', 'text/plain; charset=utf-8');
  headers.set('Cache-Control', 'no-store');
  headers.set('Cross-Origin-Resource-Policy', 'cross-origin');
  headers.set('Access-Control-Allow-Origin', '*');
  return headers;
}

function safeDecodePath(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

async function readStreamWithLimit(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
): Promise<Uint8Array | null> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } catch {
    await reader.cancel().catch(() => {});
    return null;
  }
  if (total === 0) return null;
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

function streamAndCacheTarget(
  upstreamRes: Response,
  target: AllowedKokoroHfTarget,
  bucket: R2Bucket | undefined,
  ctx: ExecutionContext,
): Response {
  const body = upstreamRes.body!;
  const hasContentEncoding = Boolean(upstreamRes.headers.get('content-encoding'));
  const rawLen = !hasContentEncoding ? Number(upstreamRes.headers.get('content-length') ?? 0) : 0;
  const headers = buildModelStreamHeaders(rawLen, target.contentType);

  if (
    bucket &&
    rawLen > 0 &&
    rawLen <= MAX_R2_TEE_CACHE_BYTES &&
    typeof FixedLengthStream !== 'undefined'
  ) {
    const [clientStream, storeStream] = body.tee();
    const fixed = new FixedLengthStream(rawLen);
    const pipePromise = storeStream.pipeTo(fixed.writable);
    const putPromise = bucket.put(target.storeKey, fixed.readable, {
      httpMetadata: { contentType: target.contentType },
    });
    ctx.waitUntil(Promise.all([pipePromise, putPromise]).catch(() => {}));
    return new Response(clientStream, { status: 200, headers });
  }

  // 上游经透明解压或 chunked 传输未附带 Content-Length 时，仅对允许缓冲且未超 64 MiB 的中小资产流式限流回写 R2
  if (bucket && target.allowBufferCacheWhenChunked && rawLen <= MAX_R2_TEE_CACHE_BYTES) {
    const [clientStream, storeStream] = body.tee();
    ctx.waitUntil(
      (async () => {
        const bytes = await readStreamWithLimit(storeStream, MAX_R2_TEE_CACHE_BYTES);
        if (bytes && bytes.byteLength > 0) {
          await bucket.put(target.storeKey, bytes, {
            httpMetadata: { contentType: target.contentType },
          });
        }
      })().catch(() => {}),
    );
    return new Response(clientStream, { status: 200, headers });
  }

  return new Response(body, { status: 200, headers });
}

export default {
  async fetch(request: Request, env: WorkerEnv, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api/diagnostics') {
      if (request.method !== 'POST') return new Response(null, { status: 405 });
      if (request.headers.get('Origin') !== url.origin ||
          request.headers.get('Content-Type') !== 'application/json') {
        return new Response(null, { status: 403 });
      }
      if (!env.DB || !env.DIAGNOSTIC_LIMIT) return new Response(null, { status: 503 });
      const limit = await env.DIAGNOSTIC_LIMIT.limit({ key: request.headers.get('CF-Connecting-IP') || 'local' });
      if (!limit.success) return new Response(null, { status: 429 });
      const body = request.body && await readStreamWithLimit(request.body, 1024);
      if (!body) return new Response(null, { status: 413 });
      let event: unknown;
      try {
        event = JSON.parse(new TextDecoder().decode(body));
      } catch {
        return new Response(null, { status: 400 });
      }
      if (!isDiagnostic(event) || Math.abs(event.at - Date.now()) > 86400000) {
        return new Response(null, { status: 400 });
      }
      await env.DB.prepare('INSERT INTO client_diagnostics (id, event) VALUES (?, ?) ON CONFLICT(id) DO NOTHING')
        .bind(event.id, JSON.stringify(event)).run();
      return new Response(null, { status: 204 });
    }

    // CORS 预检（支持本地 Vite 5173 直连 Wrangler 8787 调试）
    if (request.method === 'OPTIONS') {
      const origin = request.headers.get('Origin');
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': origin || '*',
          ...(origin ? { 'Access-Control-Allow-Credentials': 'true', Vary: 'Origin' } : {}),
          'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Go-Coach-Locale',
          'Cross-Origin-Resource-Policy': 'cross-origin',
        },
      });
    }

    const withApiCors = (res: Response): Response => {
      const originHeader = request.headers.get('Origin');
      if (!originHeader) return res;
      const headers = new Headers(res.headers);
      headers.set('Access-Control-Allow-Origin', originHeader);
      headers.set('Access-Control-Allow-Credentials', 'true');
      headers.set('Vary', 'Origin');
      return new Response(res.body, {
        status: res.status,
        statusText: res.statusText,
        headers,
      });
    };

    // 0a. 账号认证与个人资料接口 (/api/auth/* | /api/me/profile | /api/me/avatar)
    if (url.pathname.startsWith('/api/me/sync/')) {
      const reqLocale = resolveRequestLocale(request, undefined, 'zh-CN');
      const method = request.method.toUpperCase();
      if (method !== 'GET' && method !== 'HEAD' && !isAllowedMutationOrigin(request, url)) {
        return withApiCors(
          Response.json(buildLocalizedErrorJson(reqLocale, 'invalid_origin'), {
            status: 403,
            headers: { 'Cache-Control': 'no-store' },
          }),
        );
      }
      if (!env.DB || !env.PLAYER_DO) {
        return withApiCors(
          Response.json(buildLocalizedErrorJson(reqLocale, 'sync_unconfigured'), {
            status: 503,
            headers: { 'Cache-Control': 'no-store' },
          }),
        );
      }
      const session = await resolveSessionFromRequest(request, env);
      if (!session) {
        return withApiCors(
          Response.json(buildLocalizedErrorJson(reqLocale, 'auth_required'), {
            status: 401,
            headers: { 'Cache-Control': 'no-store' },
          }),
        );
      }
      const doId = env.PLAYER_DO.idFromName(session.userId);
      const stub = env.PLAYER_DO.get(doId);
      const res = await stub.fetch(request);
      return withApiCors(res);
    }

    if (url.pathname === '/api/feedback' || url.pathname.startsWith('/api/admin/feedback')) {
      const res = await handleFeedbackRequest(request, url, env);
      const originHeader = request.headers.get('Origin');
      if (originHeader && isAllowedMutationOrigin(request, url)) {
        return withApiCors(res);
      }
      return res;
    }

    if (url.pathname.startsWith('/api/credits/') || url.pathname.startsWith('/api/admin/')) {
      const res = await handleCreditsAndAdminRequest(request, url, env);
      return withApiCors(res);
    }

    if (url.pathname.startsWith('/api/auth/') || url.pathname.startsWith('/api/me/')) {
      const res = await handleAuthAndProfileRequest(request, url, env);
      return withApiCors(res);
    }

    // 1. 同源 R2 字体分片白名单代理回源与边缘永久缓存（彻底消除首屏海外外链依赖）
    if (url.pathname.startsWith('/r2-fonts/')) {
      const subKey = safeDecodePath(url.pathname.slice('/r2-fonts/'.length));
      const fontTarget = subKey ? resolveAllowedFontPath(subKey) : null;
      if (!fontTarget) {
        return new Response('Forbidden font path', {
          status: 403,
          headers: buildProxyErrorHeaders(),
        });
      }

      if (env.MODEL_BUCKET) {
        const obj = await env.MODEL_BUCKET.get(fontTarget.storeKey);
        if (obj) {
          return new Response(obj.body, {
            status: 200,
            headers: buildModelStreamHeaders(obj.size, fontTarget.contentType),
          });
        }
      }

      const origin =
        fontTarget.upstreamOrigin === 'jsdelivr'
          ? env.JSDELIVR_LOCAL_PROXY_PORT?.trim()
            ? `http://127.0.0.1:${env.JSDELIVR_LOCAL_PROXY_PORT.trim()}`
            : 'https://cdn.jsdelivr.net'
          : env.GSTATIC_LOCAL_PROXY_PORT?.trim()
            ? `http://127.0.0.1:${env.GSTATIC_LOCAL_PROXY_PORT.trim()}`
            : 'https://fonts.gstatic.com';
      const upstreamRes = await fetch(`${origin}/${fontTarget.upstreamPath}`, {
        headers: {
          'Accept-Encoding': 'identity',
          'User-Agent': 'go-coach-worker/0.1',
        },
        redirect: 'follow',
      });
      if (!upstreamRes.ok || !upstreamRes.body) {
        return new Response(
          `Upstream font asset returned HTTP ${upstreamRes.status}`,
          { status: upstreamRes.status === 404 ? 404 : 502, headers: buildProxyErrorHeaders() },
        );
      }

      return streamAndCacheTarget(upstreamRes, fontTarget, env.MODEL_BUCKET, ctx);
    }

    // 2. 同源 R2 模型权重下发（支持 KataGo 与白名单 Kokoro v1.1-zh 语音模型免翻墙回源及 R2 自动落盘缓存）
    if (url.pathname.startsWith('/r2-models/')) {
      const key = safeDecodePath(url.pathname.slice('/r2-models/'.length));
      if (!key) {
        return new Response('Invalid or missing model key', {
          status: 400,
          headers: buildProxyErrorHeaders(),
        });
      }

      // 1a. Kokoro-82M v1.1-zh 白名单代理回源与 R2 自动落盘
      if (key.startsWith('hf/')) {
        const kokoroTarget = resolveAllowedKokoroHfPath(key);
        if (!kokoroTarget) {
          return new Response('Forbidden model path', {
            status: 403,
            headers: buildProxyErrorHeaders(),
          });
        }

        if (env.MODEL_BUCKET) {
          const obj = await env.MODEL_BUCKET.get(kokoroTarget.storeKey);
          if (obj) {
            return new Response(obj.body, {
              status: 200,
              headers: buildModelStreamHeaders(obj.size, kokoroTarget.contentType),
            });
          }
        }

        const hfOrigin = env.HF_LOCAL_PROXY_PORT?.trim()
          ? `http://127.0.0.1:${env.HF_LOCAL_PROXY_PORT.trim()}`
          : 'https://huggingface.co';
        const upstreamUrl = `${hfOrigin}/${kokoroTarget.upstreamPath}`;
        const upstreamRes = await fetch(upstreamUrl, {
          headers: {
            'Accept-Encoding': 'identity',
            'User-Agent': 'go-coach-worker/0.1',
          },
          redirect: 'follow',
        });
        if (!upstreamRes.ok || !upstreamRes.body) {
          return new Response(
            `Upstream Kokoro asset returned HTTP ${upstreamRes.status}`,
            { status: upstreamRes.status === 404 ? 404 : 502, headers: buildProxyErrorHeaders() },
          );
        }

        return streamAndCacheTarget(upstreamRes, kokoroTarget, env.MODEL_BUCKET, ctx);
      }

      // 1b. ONNX Runtime Web WASM/MJS 白名单代理回源与 R2 自动落盘（规避 Static Assets 25 MiB 上限）
      if (key.startsWith('ort/')) {
        const ortTarget = resolveAllowedOrtPath(key);
        if (!ortTarget) {
          return new Response('Forbidden ort path', {
            status: 403,
            headers: buildProxyErrorHeaders(),
          });
        }

        if (env.MODEL_BUCKET) {
          const obj = await env.MODEL_BUCKET.get(ortTarget.storeKey);
          if (obj) {
            return new Response(obj.body, {
              status: 200,
              headers: buildModelStreamHeaders(obj.size, ortTarget.contentType),
            });
          }
        }

        const jsdelivrOrigin = env.JSDELIVR_LOCAL_PROXY_PORT?.trim()
          ? `http://127.0.0.1:${env.JSDELIVR_LOCAL_PROXY_PORT.trim()}`
          : 'https://cdn.jsdelivr.net';
        const upstreamUrl = `${jsdelivrOrigin}/${ortTarget.upstreamPath}`;
        const upstreamRes = await fetch(upstreamUrl, {
          headers: {
            'Accept-Encoding': 'identity',
            'User-Agent': 'go-coach-worker/0.1',
          },
          redirect: 'follow',
        });
        if (!upstreamRes.ok || !upstreamRes.body) {
          return new Response(
            `Upstream ORT asset returned HTTP ${upstreamRes.status}`,
            { status: upstreamRes.status === 404 ? 404 : 502, headers: buildProxyErrorHeaders() },
          );
        }

        return streamAndCacheTarget(upstreamRes, ortTarget, env.MODEL_BUCKET, ctx);
      }

      if (!isAllowedKataGoModelKey(key)) {
        return new Response('Forbidden model key', {
          status: 403,
          headers: buildProxyErrorHeaders(),
        });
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
            { status: 502, headers: buildProxyErrorHeaders() },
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
        headers: buildProxyErrorHeaders(),
      });
    }

    // 2. 弈客公开棋谱分享链接提取 (/api/yike-sgf)
    if (url.pathname === '/api/yike-sgf') {
      const session = env.DB ? await resolveSessionFromRequest(request, env) : null;
      const isAuthorized = Boolean(session?.profile.canUseCloudAi) || checkFamilyPasscode(request, url, env);
      return handleYikeSgfRequest(request, url, {
        browser: env.BROWSER,
        bucket: env.MODEL_BUCKET,
        isAuthorized,
        waitUntil: (p) => ctx.waitUntil(p),
      });
    }

    // 3. Durable Object 会话路由 (/api/session/:gameId/ws | /api/session/:gameId/state)
    const sessionMatch = /^\/api\/session\/([a-zA-Z0-9_-]+)\/(ws|state)$/.exec(url.pathname);
    if (sessionMatch) {
      const withSessionCors = (res: Response): Response => {
        const out = withApiCors(res);
        out.headers.set('Cache-Control', 'no-store');
        return out;
      };

      const gameId = sessionMatch[1]!;
      const endpoint = sessionMatch[2]!;
      const session = env.DB ? await resolveSessionFromRequest(request, env) : null;
      const passcodeOk = !session && checkFamilyPasscode(request, url, env);

      const reqLocale = resolveRequestLocale(request, undefined, 'zh-CN');
      if (!session && !passcodeOk) {
        return withSessionCors(
          Response.json(
            buildLocalizedErrorJson(reqLocale, 'auth_or_passcode_required'),
            { status: 401, headers: { 'Cache-Control': 'no-store' } },
          ),
        );
      }

      // 剥离任何客户端伪造的 X-Go-Coach-* 头，按已认证 user_id 强隔离 DO 实例
      const forwardedHeaders = new Headers(request.headers);
      forwardedHeaders.delete('X-Go-Coach-User-Id');
      forwardedHeaders.delete('X-Go-Coach-Can-Use-Ai');
      forwardedHeaders.delete('X-Go-Coach-Is-Unlimited');
      forwardedHeaders.delete('X-Go-Coach-Display-Name');
      forwardedHeaders.set('X-Go-Coach-Locale', reqLocale);

      let doName = gameId;
      if (session) {
        doName = `u:${session.userId}:g:${gameId}`;
        forwardedHeaders.set('X-Go-Coach-User-Id', session.userId);
        // 有登录态的普通用户允许进入 DO，由 GameCoachDO 按 Credit 账本两阶段扣费门控
        forwardedHeaders.set('X-Go-Coach-Can-Use-Ai', '1');
        forwardedHeaders.set('X-Go-Coach-Is-Unlimited', session.profile.isUnlimitedAi ? '1' : '0');
        forwardedHeaders.set(
          'X-Go-Coach-Display-Name',
          encodeURIComponent(session.profile.effectiveDisplayName),
        );
      } else {
        forwardedHeaders.set('X-Go-Coach-Can-Use-Ai', '1');
        forwardedHeaders.set('X-Go-Coach-Is-Unlimited', '1');
      }

      const forwardedReq = new Request(request.url, {
        method: request.method,
        headers: forwardedHeaders,
        body: request.body,
      });

      const doId = env.GAME_COACH_DO.idFromName(doName);
      const stub = env.GAME_COACH_DO.get(doId);
      const res = await stub.fetch(forwardedReq);
      return endpoint === 'state' ? withSessionCors(res) : res;
    }

    // 3. 静态前端资源 + COOP/COEP 头
    if (env.ASSETS) {
      const assetRes = await env.ASSETS.fetch(request);
      const isolated = withIsolationHeaders(assetRes);
      if (url.pathname === '/sw.js') {
        isolated.headers.set('Cache-Control', 'no-cache, no-store, must-revalidate');
        isolated.headers.set('Service-Worker-Allowed', '/');
      } else if (url.pathname === '/manifest.json') {
        const reqLocale = resolveRequestLocale(request, undefined, 'zh-CN');
        const t = getWorkerT(reqLocale);
        if (isolated.ok) {
          try {
            const manifest = (await isolated.json()) as Record<string, unknown>;
            manifest.name = t('common.appTitle');
            manifest.short_name = t('common.brandShort');
            manifest.description = t('common.appDescription');
            manifest.lang = formatHtmlLang(reqLocale);
            const headers = new Headers(isolated.headers);
            headers.set('Content-Type', 'application/manifest+json; charset=utf-8');
            headers.set('Cache-Control', 'no-cache');
            headers.delete('Content-Length');
            headers.set('Vary', 'Accept-Language');
            return new Response(JSON.stringify(manifest), { status: 200, headers });
          } catch {
            // fall through to raw asset response
          }
        }
        isolated.headers.set('Content-Type', 'application/manifest+json; charset=utf-8');
        isolated.headers.set('Cache-Control', 'no-cache');
      }
      return isolated;
    }

    return new Response('Go Coach Worker Ready', { status: 200 });
  },
};
