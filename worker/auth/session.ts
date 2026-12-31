/**
 * 服务端 Session Cookie 管理、CSRF Origin 校验与云端 AI 权限判定
 */
import {
  type AuthUserProfile,
  normalizeEmail,
  resolveEffectiveDisplayName,
  type UserRole,
} from '../../shared/account';
import { isLoopbackHostname } from '../auth';
import { generateSessionToken, sha256Hex } from './crypto';

export const SESSION_COOKIE_NAME = 'go_coach_session';
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const SESSION_SLIDE_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface AuthEnv {
  DB?: D1Database;
  OTP_PEPPER?: string;
  RESEND_API_KEY?: string;
  BREVO_API_KEY?: string;
  EMAIL_FROM?: string;
  EMAIL_FROM_NAME?: string;
  EMAIL_REPLY_TO?: string;
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  ADMIN_EMAILS?: string;
  AI_ALLOWLIST_EMAILS?: string;
  ALLOW_DEV_OTP_RESPONSE?: string;
}

export interface DbUserRow {
  id: string;
  primary_email: string | null;
  primary_email_verified: number;
  display_name: string;
  avatar_key: string | null;
  role: string;
  ai_access: number;
  status: string;
  updated_at: number;
}

export interface ResolvedSession {
  sessionId: string;
  userId: string;
  userRow: DbUserRow;
  profile: AuthUserProfile;
}

function parseEmailList(raw?: string): Set<string> {
  const out = new Set<string>();
  if (!raw) return out;
  for (const part of raw.split(',')) {
    const email = normalizeEmail(part);
    if (email) out.add(email);
  }
  return out;
}

export function normalizeUserRole(raw: string | null | undefined): UserRole {
  if (raw === 'admin' || raw === 'vip_unlimited') return raw;
  return 'user';
}

export function isAdminEmail(email: string | null, env: AuthEnv): boolean {
  if (!email) return false;
  return parseEmailList(env.ADMIN_EMAILS).has(normalizeEmail(email));
}

export function resolveUserAiAccess(row: DbUserRow, env: AuthEnv): boolean {
  const role = normalizeUserRole(row.role);
  if (role === 'admin' || role === 'vip_unlimited') return true;
  if (row.ai_access === 1) return true;
  if (row.primary_email) {
    const normalized = normalizeEmail(row.primary_email);
    if (
      parseEmailList(env.ADMIN_EMAILS).has(normalized) ||
      parseEmailList(env.AI_ALLOWLIST_EMAILS).has(normalized)
    ) {
      return true;
    }
  }
  return false;
}

export function buildAvatarVersionToken(avatarKey: string, updatedAt: number): string {
  const suffix = avatarKey.split('/').pop()?.split('.')[0]?.slice(0, 8) ?? '';
  return `${updatedAt.toString(36)}${suffix}`;
}

export function buildAuthUserProfile(row: DbUserRow, env: AuthEnv): AuthUserProfile {
  const role: UserRole =
    isAdminEmail(row.primary_email, env) ? 'admin' : normalizeUserRole(row.role);
  const isUnlimitedAi = role === 'admin' || role === 'vip_unlimited';
  const effectiveDisplayName = resolveEffectiveDisplayName(row.display_name);
  const avatarUrl = row.avatar_key
    ? `/api/me/avatar?v=${encodeURIComponent(buildAvatarVersionToken(row.avatar_key, row.updated_at))}`
    : null;
  return {
    id: row.id,
    email: row.primary_email,
    displayName: row.display_name ?? '',
    effectiveDisplayName,
    hasCustomAvatar: Boolean(row.avatar_key),
    avatarUrl,
    role,
    canUseCloudAi: resolveUserAiAccess(row, env),
    isUnlimitedAi,
  };
}

export function parseCookieHeader(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) {
      const v = part.slice(idx + 1).trim();
      try {
        return decodeURIComponent(v);
      } catch {
        return v;
      }
    }
  }
  return null;
}

export function buildSessionCookie(token: string, url: URL, maxAgeSec = SESSION_TTL_MS / 1000): string {
  const secure = url.protocol === 'https:' || !isLoopbackHostname(url.hostname);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSec))}`,
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

export function buildClearSessionCookie(url: URL): string {
  return buildSessionCookie('', url, 0);
}

export function detectDeviceHint(userAgent: string | null): string {
  const ua = userAgent ?? '';
  if (/iPad/i.test(ua)) return 'ipados';
  if (/iPhone|iPod/i.test(ua)) return 'ios';
  if (/Macintosh/i.test(ua)) return 'macos';
  if (/Android/i.test(ua)) return 'android';
  if (/Windows/i.test(ua)) return 'windows';
  return 'other';
}

export async function createSession(
  db: D1Database,
  userId: string,
  request: Request,
  now = Date.now(),
): Promise<{ token: string; sessionId: string; expiresAt: number }> {
  const token = generateSessionToken();
  const sessionId = await sha256Hex(token);
  const ua = request.headers.get('User-Agent')?.slice(0, 256) ?? null;
  const deviceHint = detectDeviceHint(ua);
  const expiresAt = now + SESSION_TTL_MS;

  await db
    .prepare(
      `INSERT INTO sessions (id, user_id, user_agent, device_hint, expires_at, last_seen_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(sessionId, userId, ua, deviceHint, expiresAt, now, now)
    .run();

  return { token, sessionId, expiresAt };
}

export async function resolveSessionFromRequest(
  request: Request,
  env: AuthEnv,
  now = Date.now(),
): Promise<ResolvedSession | null> {
  if (!env.DB) return null;
  const token = parseCookieHeader(request.headers.get('Cookie'), SESSION_COOKIE_NAME);
  if (!token || token.length < 20) return null;
  const sessionId = await sha256Hex(token);

  const row = await env.DB.prepare(
    `SELECT
       s.id AS session_id,
       s.expires_at AS session_expires_at,
       s.last_seen_at AS session_last_seen_at,
       u.id,
       u.primary_email,
       u.primary_email_verified,
       u.display_name,
       u.avatar_key,
       u.role,
       u.ai_access,
       u.status,
       u.updated_at
     FROM sessions s
     INNER JOIN users u ON u.id = s.user_id
     WHERE s.id = ? AND s.expires_at > ? AND u.status = 'active'`,
  )
    .bind(sessionId, now)
    .first<DbUserRow & { session_id: string; session_expires_at: number; session_last_seen_at: number }>();

  if (!row) return null;

  // 滑动续期（距上次更新超过 24 小时才写一次 D1，降低写放大）
  if (now - row.session_last_seen_at > SESSION_SLIDE_WINDOW_MS) {
    const newExpires = now + SESSION_TTL_MS;
    await env.DB.prepare(
      'UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE id = ?',
    )
      .bind(now, newExpires, sessionId)
      .run()
      .catch(() => {});
  }

  return {
    sessionId,
    userId: row.id,
    userRow: row,
    profile: buildAuthUserProfile(row, env),
  };
}

export async function revokeSession(request: Request, env: AuthEnv): Promise<void> {
  if (!env.DB) return;
  const token = parseCookieHeader(request.headers.get('Cookie'), SESSION_COOKIE_NAME);
  if (!token) return;
  const sessionId = await sha256Hex(token);
  await env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(sessionId).run();
}

export function isAllowedMutationOrigin(request: Request, url: URL): boolean {
  const secFetchSite = request.headers.get('Sec-Fetch-Site');
  if (secFetchSite === 'cross-site') return false;

  const origin = request.headers.get('Origin');
  if (!origin) {
    // 非浏览器调用或同源请求未附带 Origin 时仅放行非 cross-site
    return true;
  }
  try {
    const originUrl = new URL(origin);
    if (originUrl.origin === url.origin) return true;
    // 本地 Vite 开发服务器（5173）直连 Wrangler（8787）调试
    if (isLoopbackHostname(url.hostname) && isLoopbackHostname(originUrl.hostname)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}
