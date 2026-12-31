/**
 * 邮箱 6 位 OTP 发送、重发同码、限频、原子单次消费与并发安全建号
 */
import {
  isValidEmail,
  isValidOtpCode,
  normalizeEmail,
  type SendEmailOtpResponse,
  type VerifyEmailOtpResponse,
} from '../../shared/account';
import type { AppLocale } from '../../shared/i18n';
import { isLoopbackHostname } from '../auth';
import {
  decryptOtp,
  encryptOtp,
  generateId,
  generateSixDigitOtp,
  hmacSha256Hex,
  sha256Hex,
  timingSafeEqualHex,
} from './crypto';
import { sendOtpEmailWithFailover } from './emailProvider';
import {
  type AuthEnv,
  buildAuthUserProfile,
  createSession,
  type DbUserRow,
  isAdminEmail,
} from './session';
import { verifyTurnstileToken } from './turnstile';

export const OTP_TTL_MS = 10 * 60 * 1000;
export const OTP_RESEND_COOLDOWN_MS = 60 * 1000;
export const OTP_MAX_ATTEMPTS = 5;
const EMAIL_HOURLY_LIMIT = 6;
const EMAIL_DAILY_LIMIT = 15;
const IP_HOURLY_LIMIT = 20;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

function resolveOtpPepper(env: AuthEnv, url: URL): string | null {
  const configured = env.OTP_PEPPER?.trim();
  if (configured) return configured;
  if (isLoopbackHostname(url.hostname)) {
    return 'go-coach-local-dev-otp-pepper';
  }
  return null;
}

interface OtpChallengeRow {
  id: string;
  code_hash: string;
  code_ciphertext: string | null;
  code_iv: string | null;
  attempts: number;
  max_attempts: number;
  last_sent_at: number;
  send_count: number;
  last_provider: string | null;
  last_request_id: string | null;
  expires_at: number;
  consumed_at: number | null;
}

export type RequestOtpResult =
  | { ok: true; payload: SendEmailOtpResponse }
  | { ok: false; status: number; error: string; retryAfterSec?: number };

export async function requestEmailOtp(args: {
  db: D1Database;
  env: AuthEnv;
  url: URL;
  email: string;
  turnstileToken?: string | null;
  remoteIp?: string | null;
  locale?: AppLocale;
  now?: number;
}): Promise<RequestOtpResult> {
  const now = args.now ?? Date.now();
  const pepper = resolveOtpPepper(args.env, args.url);
  if (!pepper) {
    return { ok: false, status: 503, error: '服务端未配置 OTP_PEPPER，暂无法发送验证码' };
  }

  const email = normalizeEmail(args.email);
  if (!isValidEmail(email)) {
    return { ok: false, status: 400, error: '请输入有效的邮箱地址' };
  }

  const turnstile = await verifyTurnstileToken({
    token: args.turnstileToken,
    remoteIp: args.remoteIp,
    secretKey: args.env.TURNSTILE_SECRET_KEY,
  });
  if (!turnstile.ok) {
    return { ok: false, status: 403, error: turnstile.error ?? '人机验证失败' };
  }

  const emailScope = `email:${await sha256Hex(email)}`;
  const ipScope = args.remoteIp?.trim() ? `ip:${await sha256Hex(args.remoteIp.trim())}` : null;

  // 1. 查当前未消费且未过期的挑战
  const existing = await args.db
    .prepare(
      `SELECT id, code_hash, code_ciphertext, code_iv, attempts, max_attempts,
              last_sent_at, send_count, last_provider, last_request_id, expires_at, consumed_at
       FROM otp_challenges
       WHERE channel = 'email' AND target = ? AND purpose = 'login'
         AND consumed_at IS NULL AND expires_at > ? AND attempts < max_attempts
       ORDER BY created_at DESC
       LIMIT 1`,
    )
    .bind(email, now)
    .first<OtpChallengeRow>();

  if (existing && now - existing.last_sent_at < OTP_RESEND_COOLDOWN_MS) {
    const retryAfterSec = Math.max(
      1,
      Math.ceil((OTP_RESEND_COOLDOWN_MS - (now - existing.last_sent_at)) / 1000),
    );
    return {
      ok: false,
      status: 429,
      error: `发送太频繁，请在 ${retryAfterSec} 秒后重试`,
      retryAfterSec,
    };
  }

  // 2. 滑窗限频（邮箱每小时/每天 + IP 每小时）
  const emailHourCount = await args.db
    .prepare('SELECT COUNT(*) AS cnt FROM otp_rate_events WHERE scope_key = ? AND created_at > ?')
    .bind(emailScope, now - HOUR_MS)
    .first<{ cnt: number }>();
  if ((emailHourCount?.cnt ?? 0) >= EMAIL_HOURLY_LIMIT) {
    return { ok: false, status: 429, error: '该邮箱本小时发送次数已达上限，请稍后再试' };
  }

  const emailDayCount = await args.db
    .prepare('SELECT COUNT(*) AS cnt FROM otp_rate_events WHERE scope_key = ? AND created_at > ?')
    .bind(emailScope, now - DAY_MS)
    .first<{ cnt: number }>();
  if ((emailDayCount?.cnt ?? 0) >= EMAIL_DAILY_LIMIT) {
    return { ok: false, status: 429, error: '该邮箱今日发送次数已达上限，请明天再试' };
  }

  if (ipScope) {
    const ipHourCount = await args.db
      .prepare('SELECT COUNT(*) AS cnt FROM otp_rate_events WHERE scope_key = ? AND created_at > ?')
      .bind(ipScope, now - HOUR_MS)
      .first<{ cnt: number }>();
    if ((ipHourCount?.cnt ?? 0) >= IP_HOURLY_LIMIT) {
      return { ok: false, status: 429, error: '当前网络请求过于频繁，请稍后再试' };
    }
  }

  // 3. 有效期内重发同一验证码（不延长有效期、不重置错误次数）
  let challengeId: string;
  let otp: string;
  let expiresAt: number;
  let preferBackup = false;
  let isResend = false;

  const decryptedExisting =
    existing?.code_ciphertext && existing.code_iv
      ? await decryptOtp(existing.code_ciphertext, existing.code_iv, pepper)
      : null;

  if (existing && decryptedExisting) {
    challengeId = existing.id;
    otp = decryptedExisting;
    expiresAt = existing.expires_at;
    preferBackup = existing.last_provider === 'resend';
    isResend = true;
  } else {
    challengeId = generateId('otp');
    otp = generateSixDigitOtp();
    expiresAt = now + OTP_TTL_MS;
  }

  const requestId = generateId('mail');
  const sendRes = await sendOtpEmailWithFailover({
    db: args.db,
    env: args.env,
    url: args.url,
    to: email,
    otp,
    requestId,
    preferBackup,
    locale: args.locale ?? 'zh-CN',
    now,
  });

  if (!sendRes.ok) {
    // 结果不明时同样记录冷却与限频，引导用户等待 60 秒后再点重发
    if (sendRes.kind === 'uncertain' && existing && isResend) {
      await args.db
        .prepare('UPDATE otp_challenges SET last_sent_at = ?, last_request_id = ? WHERE id = ?')
        .bind(now, requestId, challengeId)
        .run();
    }
    const status =
      sendRes.kind === 'invalid_recipient' || sendRes.kind === 'suppressed' ? 400 : 502;
    return { ok: false, status, error: sendRes.error };
  }

  if (isResend) {
    await args.db
      .prepare(
        `UPDATE otp_challenges
         SET last_sent_at = ?, send_count = send_count + 1, last_provider = ?, last_request_id = ?
         WHERE id = ?`,
      )
      .bind(now, sendRes.provider, requestId, challengeId)
      .run();
  } else {
    const codeHash = await hmacSha256Hex(pepper, `${email}:${otp}`);
    const enc = await encryptOtp(otp, pepper);
    await args.db
      .prepare(
        `INSERT INTO otp_challenges (
           id, channel, target, purpose, code_hash, code_ciphertext, code_iv,
           attempts, max_attempts, last_sent_at, send_count, last_provider, last_request_id,
           ip_hash, expires_at, consumed_at, created_at
         ) VALUES (?, 'email', ?, 'login', ?, ?, ?, 0, ?, ?, 1, ?, ?, ?, ?, NULL, ?)`,
      )
      .bind(
        challengeId,
        email,
        codeHash,
        enc.ciphertext,
        enc.iv,
        OTP_MAX_ATTEMPTS,
        now,
        sendRes.provider,
        requestId,
        ipScope,
        expiresAt,
        now,
      )
      .run();
  }

  // 记录限频事件
  await args.db
    .prepare('INSERT INTO otp_rate_events (id, scope_key, created_at) VALUES (?, ?, ?)')
    .bind(generateId('rate'), emailScope, now)
    .run();
  if (ipScope) {
    await args.db
      .prepare('INSERT INTO otp_rate_events (id, scope_key, created_at) VALUES (?, ?, ?)')
      .bind(generateId('rate'), ipScope, now)
      .run();
  }

  const allowDevEcho =
    sendRes.provider === 'dev' &&
    isLoopbackHostname(args.url.hostname) &&
    args.env.ALLOW_DEV_OTP_RESPONSE?.trim().toLowerCase() === 'true';

  return {
    ok: true,
    payload: {
      ok: true,
      email,
      expiresInSec: Math.max(1, Math.floor((expiresAt - now) / 1000)),
      cooldownSec: Math.floor(OTP_RESEND_COOLDOWN_MS / 1000),
      provider: sendRes.provider,
      ...(allowDevEcho ? { devOtp: otp } : {}),
    },
  };
}

export type VerifyOtpResult =
  | { ok: true; payload: VerifyEmailOtpResponse; sessionToken: string }
  | { ok: false; status: number; error: string };

export async function verifyEmailOtp(args: {
  db: D1Database;
  env: AuthEnv;
  url: URL;
  request: Request;
  email: string;
  code: string;
  now?: number;
}): Promise<VerifyOtpResult> {
  const now = args.now ?? Date.now();
  const pepper = resolveOtpPepper(args.env, args.url);
  if (!pepper) {
    return { ok: false, status: 503, error: '服务端未配置 OTP_PEPPER' };
  }

  const email = normalizeEmail(args.email);
  const code = args.code.trim();
  if (!isValidEmail(email)) {
    return { ok: false, status: 400, error: '请输入有效的邮箱地址' };
  }
  if (!isValidOtpCode(code)) {
    return { ok: false, status: 400, error: '请输入 6 位数字验证码' };
  }

  const challenge = await args.db
    .prepare(
      `SELECT id, code_hash, attempts, max_attempts, expires_at, consumed_at
       FROM otp_challenges
       WHERE channel = 'email' AND target = ? AND purpose = 'login'
         AND consumed_at IS NULL AND expires_at > ?
       ORDER BY created_at DESC
       LIMIT 1`,
    )
    .bind(email, now)
    .first<Pick<OtpChallengeRow, 'id' | 'code_hash' | 'attempts' | 'max_attempts' | 'expires_at' | 'consumed_at'>>();

  if (!challenge) {
    return { ok: false, status: 400, error: '验证码已过期或不存在，请重新获取' };
  }
  if (challenge.attempts >= challenge.max_attempts) {
    return { ok: false, status: 429, error: '验证码错误次数过多，请重新获取' };
  }

  const expectedHash = await hmacSha256Hex(pepper, `${email}:${code}`);
  if (!timingSafeEqualHex(expectedHash, challenge.code_hash)) {
    const nextAttempts = challenge.attempts + 1;
    await args.db
      .prepare(
        `UPDATE otp_challenges
         SET attempts = attempts + 1,
             code_ciphertext = CASE WHEN attempts + 1 >= max_attempts THEN NULL ELSE code_ciphertext END,
             code_iv = CASE WHEN attempts + 1 >= max_attempts THEN NULL ELSE code_iv END
         WHERE id = ? AND consumed_at IS NULL`,
      )
      .bind(challenge.id)
      .run();
    const remain = Math.max(0, challenge.max_attempts - nextAttempts);
    return {
      ok: false,
      status: remain === 0 ? 429 : 400,
      error: remain === 0 ? '验证码错误次数过多，请重新获取' : `验证码不正确，还可尝试 ${remain} 次`,
    };
  }

  // 原子单次消费：并发重复提交只能成功一次
  const consumeRes = await args.db
    .prepare(
      `UPDATE otp_challenges
       SET consumed_at = ?, code_ciphertext = NULL, code_iv = NULL
       WHERE id = ? AND consumed_at IS NULL AND expires_at > ? AND attempts < max_attempts`,
    )
    .bind(now, challenge.id, now)
    .run();

  if ((consumeRes.meta?.changes ?? 0) !== 1) {
    return { ok: false, status: 400, error: '验证码已被使用或已过期，请重新获取' };
  }

  // 查找或并发安全创建账号（新注册默认 ai_access = 0）
  let isNewUser = false;
  let userId: string;

  const existingIdentity = await args.db
    .prepare(
      `SELECT user_id FROM auth_identities WHERE provider = 'email_otp' AND provider_subject = ?`,
    )
    .bind(email)
    .first<{ user_id: string }>();

  if (existingIdentity) {
    userId = existingIdentity.user_id;
    await args.db
      .prepare(
        `UPDATE auth_identities SET last_used_at = ? WHERE provider = 'email_otp' AND provider_subject = ?`,
      )
      .bind(now, email)
      .run();
  } else {
    const candidateUserId = generateId('usr');
    const identityId = generateId('idn');
    const role = isAdminEmail(email, args.env) ? 'admin' : 'user';
    const aiAccess = role === 'admin' ? 1 : 0;

    await args.db
      .prepare(
        `INSERT INTO users (id, primary_email, primary_email_verified, display_name, avatar_key, role, ai_access, status, created_at, updated_at)
         VALUES (?, ?, 1, '', NULL, ?, ?, 'active', ?, ?)`,
      )
      .bind(candidateUserId, email, role, aiAccess, now, now)
      .run();

    try {
      await args.db
        .prepare(
          `INSERT INTO auth_identities (id, user_id, provider, provider_subject, email, email_verified, is_private_relay, metadata_json, created_at, last_used_at)
           VALUES (?, ?, 'email_otp', ?, ?, 1, 0, '{}', ?, ?)`,
        )
        .bind(identityId, candidateUserId, email, email, now, now)
        .run();
      userId = candidateUserId;
      isNewUser = true;
    } catch {
      // 并发首次验证命中 UNIQUE(provider, provider_subject)：删除孤儿用户行并回查获胜 user_id
      await args.db.prepare('DELETE FROM users WHERE id = ?').bind(candidateUserId).run();
      const winner = await args.db
        .prepare(
          `SELECT user_id FROM auth_identities WHERE provider = 'email_otp' AND provider_subject = ?`,
        )
        .bind(email)
        .first<{ user_id: string }>();
      if (!winner) {
        return { ok: false, status: 500, error: '创建账号失败，请稍后重试' };
      }
      userId = winner.user_id;
    }
  }

  const userRow = await args.db
    .prepare(
      `SELECT id, primary_email, primary_email_verified, display_name, avatar_key, role, ai_access, status, updated_at
       FROM users WHERE id = ?`,
    )
    .bind(userId)
    .first<DbUserRow>();

  if (!userRow || userRow.status !== 'active') {
    return { ok: false, status: 403, error: '账号不可用，请联系管理员' };
  }

  const session = await createSession(args.db, userId, args.request, now);
  return {
    ok: true,
    sessionToken: session.token,
    payload: {
      ok: true,
      isNewUser,
      user: buildAuthUserProfile(userRow, args.env),
    },
  };
}
