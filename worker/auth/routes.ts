/**
 * /api/auth/* 与 /api/me/* 边缘路由聚合
 */
import { type AuthSessionResponse, validateDisplayName } from '../../shared/account';
import { buildLocalizedErrorJson, resolveRequestLocale } from '../i18n';
import { validateAndSanitizeAvatar } from './avatar';
import { generateId } from './crypto';
import { requestEmailOtp, verifyEmailOtp } from './emailOtp';
import {
  type AuthEnv,
  buildAuthUserProfile,
  buildClearSessionCookie,
  buildSessionCookie,
  type DbUserRow,
  isAllowedMutationOrigin,
  resolveSessionFromRequest,
  revokeSession,
} from './session';

function jsonNoStore(data: unknown, status = 200, extraHeaders?: HeadersInit): Response {
  const headers = new Headers(extraHeaders);
  headers.set('Cache-Control', 'no-store');
  return Response.json(data, { status, headers });
}

async function readJsonBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const parsed: unknown = await request.json();
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

export async function handleAuthAndProfileRequest(
  request: Request,
  url: URL,
  env: AuthEnv & { MODEL_BUCKET?: R2Bucket },
): Promise<Response> {
  const method = request.method.toUpperCase();
  const path = url.pathname;
  const locale = resolveRequestLocale(request, undefined, 'zh-CN');

  // CSRF Origin 检查（所有写操作）
  if (method !== 'GET' && method !== 'HEAD' && !isAllowedMutationOrigin(request, url)) {
    return jsonNoStore(buildLocalizedErrorJson(locale, 'invalid_origin'), 403);
  }

  // 1. 获取当前会话状态
  if (path === '/api/auth/me' && method === 'GET') {
    if (!env.DB) {
      const payload: AuthSessionResponse = {
        authenticated: false,
        authEnabled: false,
        turnstileSiteKey: null,
        user: null,
      };
      return jsonNoStore(payload);
    }
    const session = await resolveSessionFromRequest(request, env);
    const payload: AuthSessionResponse = {
      authenticated: Boolean(session),
      authEnabled: true,
      turnstileSiteKey: env.TURNSTILE_SITE_KEY?.trim() || null,
      user: session?.profile ?? null,
    };
    return jsonNoStore(payload);
  }

  if (!env.DB) {
    return jsonNoStore(buildLocalizedErrorJson(locale, 'db_unconfigured'), 503);
  }

  // 2. 发送邮箱验证码
  if (path === '/api/auth/email/send-otp' && method === 'POST') {
    const body = await readJsonBody(request);
    const email = typeof body?.email === 'string' ? body.email : '';
    const turnstileToken =
      typeof body?.turnstileToken === 'string' ? body.turnstileToken : undefined;
    const reqLocale = resolveRequestLocale(request, body?.locale, locale);
    const remoteIp = request.headers.get('CF-Connecting-IP');

    const res = await requestEmailOtp({
      db: env.DB,
      env,
      url,
      email,
      turnstileToken,
      remoteIp,
      locale: reqLocale,
    });
    if (!res.ok) {
      const headers = new Headers();
      if (res.retryAfterSec) headers.set('Retry-After', String(res.retryAfterSec));
      return jsonNoStore(
        { error: res.error, ...(res.retryAfterSec ? { retryAfterSec: res.retryAfterSec } : {}) },
        res.status,
        headers,
      );
    }
    return jsonNoStore(res.payload);
  }

  // 3. 校验邮箱验证码并签发 HttpOnly Session Cookie
  if (path === '/api/auth/email/verify-otp' && method === 'POST') {
    const body = await readJsonBody(request);
    const email = typeof body?.email === 'string' ? body.email : '';
    const code = typeof body?.code === 'string' ? body.code : '';
    const res = await verifyEmailOtp({
      db: env.DB,
      env,
      url,
      request,
      email,
      code,
    });
    if (!res.ok) {
      return jsonNoStore({ error: res.error }, res.status);
    }
    return jsonNoStore(res.payload, 200, {
      'Set-Cookie': buildSessionCookie(res.sessionToken, url),
    });
  }

  // 4. 退出登录
  if (path === '/api/auth/logout' && method === 'POST') {
    await revokeSession(request, env);
    return jsonNoStore({ ok: true }, 200, {
      'Set-Cookie': buildClearSessionCookie(url),
    });
  }

  // 以下接口均要求已登录
  const session = await resolveSessionFromRequest(request, env);
  if (!session) {
    return jsonNoStore(buildLocalizedErrorJson(locale, 'auth_required'), 401);
  }

  // 5. 获取本人资料
  if (path === '/api/me/profile' && method === 'GET') {
    return jsonNoStore({ ok: true, user: session.profile });
  }

  // 6. 修改本人昵称（传空串表示恢复默认「小光」）
  if (path === '/api/me/profile' && method === 'PATCH') {
    const body = await readJsonBody(request);
    if (typeof body?.displayName !== 'string') {
      return jsonNoStore({ error: '缺少 displayName 字段' }, 400);
    }
    const validated = validateDisplayName(body.displayName);
    if (!validated.ok) {
      return jsonNoStore({ error: validated.error }, 400);
    }
    const now = Date.now();
    await env.DB.prepare('UPDATE users SET display_name = ?, updated_at = ? WHERE id = ?')
      .bind(validated.value, now, session.userId)
      .run();

    const updatedRow = await env.DB.prepare(
      `SELECT id, primary_email, primary_email_verified, display_name, avatar_key, role, ai_access, status, updated_at
       FROM users WHERE id = ?`,
    )
      .bind(session.userId)
      .first<DbUserRow>();

    if (!updatedRow) {
      return jsonNoStore({ error: '账号不存在' }, 404);
    }
    return jsonNoStore({ ok: true, user: buildAuthUserProfile(updatedRow, env) });
  }

  // 7. 读取本人自定义头像
  if (path === '/api/me/avatar' && method === 'GET') {
    const key = session.userRow.avatar_key;
    if (!key) {
      return jsonNoStore({ error: '尚未设置自定义头像' }, 404);
    }
    if (!env.MODEL_BUCKET) {
      return jsonNoStore({ error: '头像存储暂不可用' }, 503);
    }
    const obj = await env.MODEL_BUCKET.get(key);
    if (!obj) {
      return jsonNoStore({ error: '头像文件不存在' }, 404);
    }
    const headers = new Headers();
    const contentType = key.endsWith('.png')
      ? 'image/png'
      : key.endsWith('.jpg')
        ? 'image/jpeg'
        : 'image/webp';
    headers.set('Content-Type', contentType);
    headers.set('Cache-Control', 'private, max-age=3600');
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Content-Security-Policy', "default-src 'none'");
    return new Response(obj.body, { status: 200, headers });
  }

  // 8. 上传 / 替换本人头像（先写 R2 -> 再更新 DB -> 成功才删旧图，DB 失败回滚删新图）
  if (path === '/api/me/avatar' && method === 'PUT') {
    if (!env.MODEL_BUCKET) {
      return jsonNoStore({ error: '头像存储（R2）尚未配置' }, 503);
    }
    let rawBytes: Uint8Array;
    const reqCt = (request.headers.get('Content-Type') ?? '').toLowerCase();
    if (reqCt.includes('multipart/form-data')) {
      const form = await request.formData().catch(() => null);
      const file = form?.get('avatar');
      if (!(file instanceof File)) {
        return jsonNoStore({ error: '缺少头像文件字段 avatar' }, 400);
      }
      rawBytes = new Uint8Array(await file.arrayBuffer());
    } else {
      rawBytes = new Uint8Array(await request.arrayBuffer());
    }

    const sanitized = validateAndSanitizeAvatar(rawBytes);
    if (!sanitized.ok) {
      return jsonNoStore({ error: sanitized.error }, 400);
    }

    const oldKey = session.userRow.avatar_key;
    const newKey = `avatars/${session.userId}/${generateId('av')}.${sanitized.value.ext}`;

    await env.MODEL_BUCKET.put(newKey, sanitized.value.bytes, {
      httpMetadata: { contentType: sanitized.value.contentType },
    });

    const now = Date.now();
    try {
      await env.DB.prepare('UPDATE users SET avatar_key = ?, updated_at = ? WHERE id = ?')
        .bind(newKey, now, session.userId)
        .run();
    } catch {
      await env.MODEL_BUCKET.delete(newKey).catch(() => {});
      return jsonNoStore({ error: '头像保存失败，已保留原头像' }, 500);
    }

    if (oldKey && oldKey !== newKey) {
      await env.MODEL_BUCKET.delete(oldKey).catch(() => {});
    }

    const updatedRow: DbUserRow = {
      ...session.userRow,
      avatar_key: newKey,
      updated_at: now,
    };
    return jsonNoStore({ ok: true, user: buildAuthUserProfile(updatedRow, env) });
  }

  // 9. 恢复默认头像
  if (path === '/api/me/avatar' && method === 'DELETE') {
    const oldKey = session.userRow.avatar_key;
    const now = Date.now();
    await env.DB.prepare('UPDATE users SET avatar_key = NULL, updated_at = ? WHERE id = ?')
      .bind(now, session.userId)
      .run();
    if (oldKey && env.MODEL_BUCKET) {
      await env.MODEL_BUCKET.delete(oldKey).catch(() => {});
    }
    const updatedRow: DbUserRow = {
      ...session.userRow,
      avatar_key: null,
      updated_at: now,
    };
    return jsonNoStore({ ok: true, user: buildAuthUserProfile(updatedRow, env) });
  }

  return jsonNoStore({ error: 'Not Found' }, 404);
}
