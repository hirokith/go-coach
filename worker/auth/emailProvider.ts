/**
 * 双通道验证码发信服务（Resend 主发 + Brevo 备用）
 *
 * 切换策略：
 * 1. 发信前先查共享禁发名单（email_suppressions），命中直接停止，不切换通道；
 * 2. Resend 处于额度耗尽冷却期时直走 Brevo，到期后自动切回 Resend；
 * 3. 调用 Resend 携带 Idempotency-Key：
 *    - 日/月额度耗尽 -> 记录恢复时间并立即改走 Brevo；
 *    - 短时限流 (429 rate_limit_exceeded) -> 立即改走 Brevo；
 *    - 超时 / 5xx（结果不明）-> 用同一 Idempotency-Key 重试 Resend 一次，仍不明则返回 uncertain，不自动双发 Brevo；
 *    - 永久退信 / 地址无效 / 投诉 -> 写入共享禁发名单并停止，不切换；
 * 4. 仅在本地回环且未配置任何 API Key 时允许 dev 日志模式。
 */
import { normalizeEmail } from '../../shared/account';
import { type AppLocale, formatHtmlLang } from '../../shared/i18n';
import { isLoopbackHostname } from '../auth';
import { getWorkerT } from '../i18n';
import type { AuthEnv } from './session';

export type EmailSendResult =
  | { ok: true; provider: 'resend' | 'brevo' | 'dev'; requestId: string }
  | {
      ok: false;
      kind: 'suppressed' | 'invalid_recipient' | 'uncertain' | 'unavailable';
      error: string;
      provider?: 'resend' | 'brevo';
    };

const RESEND_ENDPOINT = 'https://api.resend.com/emails';
const BREVO_ENDPOINT = 'https://api.brevo.com/v3/smtp/email';
const DEFAULT_FROM = 'login@mail.tensio.cc';
const DAILY_QUOTA_COOLDOWN_MS = 60 * 60 * 1000;
const MONTHLY_QUOTA_COOLDOWN_MS = 6 * 60 * 60 * 1000;

function resolveReplyTo(env: AuthEnv): string | undefined {
  const explicit = env.EMAIL_REPLY_TO?.trim();
  if (explicit) return explicit;
  const firstAdmin = env.ADMIN_EMAILS?.split(',').map((s) => s.trim()).find(Boolean);
  return firstAdmin || undefined;
}

export function buildOtpEmailContent(
  otp: string,
  expiresMinutes = 10,
  locale: AppLocale = 'zh-CN',
): {
  subject: string;
  text: string;
  html: string;
} {
  const t = getWorkerT(locale);
  const htmlLang = formatHtmlLang(locale);
  const subject = t('email.otpSubject', { otp });
  const greeting = t('email.otpGreeting');
  const intro = t('email.otpIntro');
  const expiry = t('email.otpExpiry', { minutes: expiresMinutes });
  const footer = t('email.otpFooter');
  const text = [greeting, '', `${intro} ${otp}`, '', expiry].join('\n');
  const html = `<!doctype html>
<html lang="${htmlLang}">
<body style="margin:0;padding:24px 16px;background:#ffffff;color:#1f2937;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Hiragino Sans','Apple SD Gothic Neo',sans-serif;">
  <div style="max-width:440px;margin:0 auto;font-size:14px;line-height:1.7;">
    <p style="margin:0 0 12px;">${greeting}</p>
    <p style="margin:0 0 16px;">${intro}</p>
    <p style="margin:0 0 16px;font-size:28px;font-weight:700;letter-spacing:6px;color:#111827;">${otp}</p>
    <p style="margin:0 0 20px;font-size:13px;color:#6b7280;">${expiry}</p>
    <p style="margin:0;font-size:12px;color:#9ca3af;border-top:1px solid #e5e7eb;padding-top:12px;">${footer}</p>
  </div>
</body>
</html>`;
  return { subject, text, html };
}

function classifyResendError(status: number, rawBody: string):
  | 'daily_quota'
  | 'monthly_quota'
  | 'rate_limit'
  | 'invalid_or_suppressed'
  | 'uncertain'
  | 'fatal' {
  let name = '';
  let message = rawBody;
  try {
    const parsed = JSON.parse(rawBody) as { name?: string; message?: string };
    name = String(parsed.name ?? '').toLowerCase();
    message = String(parsed.message ?? rawBody).toLowerCase();
  } catch {
    message = rawBody.toLowerCase();
  }

  if (name === 'daily_quota_exceeded' || /daily.*quota/i.test(message)) {
    return 'daily_quota';
  }
  if (name === 'monthly_quota_exceeded' || /monthly.*quota/i.test(message)) {
    return 'monthly_quota';
  }
  if (
    status === 429 &&
    (name === 'rate_limit_exceeded' || /rate limit|too many requests/i.test(message))
  ) {
    return 'rate_limit';
  }
  if (
    status === 422 &&
    /invalid.*email|suppressed|bounce|complaint|recipient/i.test(message)
  ) {
    return 'invalid_or_suppressed';
  }
  if (status >= 500 || status === 408) {
    return 'uncertain';
  }
  return 'fatal';
}

function nextUtcMidnightMs(now: number): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 5, 0);
}

async function callResend(args: {
  apiKey: string;
  from: string;
  fromName: string;
  replyTo?: string;
  to: string;
  subject: string;
  text: string;
  html: string;
  idempotencyKey: string;
}): Promise<{ ok: true } | { ok: false; kind: ReturnType<typeof classifyResendError>; detail: string }> {
  try {
    const res = await fetch(RESEND_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${args.apiKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': args.idempotencyKey,
      },
      body: JSON.stringify({
        from: `${args.fromName} <${args.from}>`,
        ...(args.replyTo ? { reply_to: args.replyTo } : {}),
        to: [args.to],
        subject: args.subject,
        text: args.text,
        html: args.html,
        headers: {
          'X-Entity-Ref-ID': args.idempotencyKey,
        },
      }),
    });
    if (res.ok) return { ok: true };
    const raw = await res.text().catch(() => '');
    return {
      ok: false,
      kind: classifyResendError(res.status, raw),
      detail: `Resend HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      ok: false,
      kind: 'uncertain',
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}

async function callBrevo(args: {
  apiKey: string;
  from: string;
  fromName: string;
  replyTo?: string;
  to: string;
  subject: string;
  text: string;
  html: string;
}): Promise<{ ok: true } | { ok: false; invalidRecipient: boolean; detail: string }> {
  try {
    const res = await fetch(BREVO_ENDPOINT, {
      method: 'POST',
      headers: {
        'api-key': args.apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        sender: { name: args.fromName, email: args.from },
        ...(args.replyTo ? { replyTo: { email: args.replyTo } } : {}),
        to: [{ email: args.to }],
        subject: args.subject,
        textContent: args.text,
        htmlContent: args.html,
      }),
    });
    if (res.ok) return { ok: true };
    const raw = await res.text().catch(() => '');
    const invalidRecipient =
      res.status === 400 && /invalid.*email|recipient|blacklisted|unsubscribed/i.test(raw);
    return {
      ok: false,
      invalidRecipient,
      detail: `Brevo HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      ok: false,
      invalidRecipient: false,
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}

async function recordSuppression(
  db: D1Database,
  email: string,
  reason: string,
  provider: string,
  now: number,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO email_suppressions (email, reason, provider, created_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(email) DO UPDATE SET reason = excluded.reason, provider = excluded.provider`,
    )
    .bind(normalizeEmail(email), reason, provider, now)
    .run()
    .catch(() => {});
}

async function getResendQuotaExhaustedUntil(db: D1Database, now: number): Promise<number> {
  const row = await db
    .prepare('SELECT quota_exhausted_until FROM email_provider_state WHERE provider = ?')
    .bind('resend')
    .first<{ quota_exhausted_until: number }>();
  if (!row || row.quota_exhausted_until <= now) return 0;
  return row.quota_exhausted_until;
}

async function markResendQuotaExhausted(
  db: D1Database,
  untilMs: number,
  now: number,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO email_provider_state (provider, quota_exhausted_until, updated_at)
       VALUES ('resend', ?, ?)
       ON CONFLICT(provider) DO UPDATE SET quota_exhausted_until = excluded.quota_exhausted_until, updated_at = excluded.updated_at`,
    )
    .bind(untilMs, now)
    .run()
    .catch(() => {});
}

export async function sendOtpEmailWithFailover(args: {
  db: D1Database;
  env: AuthEnv;
  url: URL;
  to: string;
  otp: string;
  requestId: string;
  preferBackup?: boolean;
  locale?: AppLocale;
  now?: number;
}): Promise<EmailSendResult> {
  const now = args.now ?? Date.now();
  const locale = args.locale ?? 'zh-CN';
  const to = normalizeEmail(args.to);
  const from = args.env.EMAIL_FROM?.trim() || DEFAULT_FROM;
  const fromName = args.env.EMAIL_FROM_NAME?.trim() || getWorkerT(locale)('email.fromName');
  const replyTo = resolveReplyTo(args.env);
  const resendKey = args.env.RESEND_API_KEY?.trim() || '';
  const brevoKey = args.env.BREVO_API_KEY?.trim() || '';

  // 1. 共享禁发名单检查
  const suppressed = await args.db
    .prepare('SELECT email FROM email_suppressions WHERE email = ?')
    .bind(to)
    .first<{ email: string }>();
  if (suppressed) {
    return {
      ok: false,
      kind: 'suppressed',
      error: '该邮箱无法接收验证码（历史退信或已退订），请更换其他邮箱',
    };
  }

  // 2. 本地无密钥开发模式
  if (!resendKey && !brevoKey) {
    if (isLoopbackHostname(args.url.hostname)) {
      console.info(`[go-coach dev-otp] ${to} -> ${args.otp}`);
      return { ok: true, provider: 'dev', requestId: args.requestId };
    }
    return {
      ok: false,
      kind: 'unavailable',
      error: '验证码发信服务尚未配置，请联系管理员',
    };
  }

  const content = buildOtpEmailContent(args.otp, 10, locale);
  const resendCooldownUntil = await getResendQuotaExhaustedUntil(args.db, now);
  const shouldUseBrevoFirst =
    Boolean(brevoKey) && (!resendKey || resendCooldownUntil > now || Boolean(args.preferBackup));

  const tryBrevo = async (): Promise<EmailSendResult> => {
    const res = await callBrevo({
      apiKey: brevoKey,
      from,
      fromName,
      replyTo,
      to,
      ...content,
    });
    if (res.ok) {
      return { ok: true, provider: 'brevo', requestId: args.requestId };
    }
    if (res.invalidRecipient) {
      await recordSuppression(args.db, to, 'invalid_recipient', 'brevo', now);
      return {
        ok: false,
        kind: 'invalid_recipient',
        provider: 'brevo',
        error: '邮箱地址无效或拒收，请检查后重试',
      };
    }
    return {
      ok: false,
      kind: 'unavailable',
      provider: 'brevo',
      error: '备用发信通道暂时不可用，请稍后重试',
    };
  };

  if (shouldUseBrevoFirst) {
    return tryBrevo();
  }

  // 3. 主通道 Resend
  const first = await callResend({
    apiKey: resendKey,
    from,
    fromName,
    replyTo,
    to,
    ...content,
    idempotencyKey: args.requestId,
  });

  if (first.ok) {
    return { ok: true, provider: 'resend', requestId: args.requestId };
  }

  if (first.kind === 'invalid_or_suppressed') {
    await recordSuppression(args.db, to, first.detail, 'resend', now);
    return {
      ok: false,
      kind: 'invalid_recipient',
      provider: 'resend',
      error: '邮箱地址无效或已被退信拦截，请检查或更换邮箱',
    };
  }

  if (first.kind === 'daily_quota' || first.kind === 'monthly_quota') {
    const until =
      first.kind === 'daily_quota'
        ? Math.max(now + DAILY_QUOTA_COOLDOWN_MS, nextUtcMidnightMs(now))
        : now + MONTHLY_QUOTA_COOLDOWN_MS;
    await markResendQuotaExhausted(args.db, until, now);
    if (brevoKey) return tryBrevo();
    return {
      ok: false,
      kind: 'unavailable',
      provider: 'resend',
      error: '今日验证码发送额度已达上限，请稍后重试',
    };
  }

  if (first.kind === 'rate_limit') {
    if (brevoKey) return tryBrevo();
    return {
      ok: false,
      kind: 'unavailable',
      provider: 'resend',
      error: '验证码发送过于频繁，请稍后重试',
    };
  }

  if (first.kind === 'uncertain') {
    // 严格遵守同一 Idempotency-Key 原通道重试一次；仍不明则不跨平台双发 Brevo
    const retry = await callResend({
      apiKey: resendKey,
      from,
      fromName,
      replyTo,
      to,
      ...content,
      idempotencyKey: args.requestId,
    });
    if (retry.ok) {
      return { ok: true, provider: 'resend', requestId: args.requestId };
    }
    return {
      ok: false,
      kind: 'uncertain',
      provider: 'resend',
      error: '邮件通道响应超时，可能已发出，请先查收邮箱或 60 秒后点击重新发送',
    };
  }

  // 其余确定性错误若有备用通道尝试切 Brevo
  if (brevoKey) return tryBrevo();
  return {
    ok: false,
    kind: 'unavailable',
    provider: 'resend',
    error: '验证码发送失败，请稍后重试',
  };
}
