/**
 * 弈境（go-coach）账号与资料共享常量、校验纯函数与协议类型
 */

export const DEFAULT_PLAYER_DISPLAY_NAME = '小光';
export const MAX_DISPLAY_NAME_LENGTH = 20;
export const MAX_AVATAR_BYTES = 512 * 1024;
export const MIN_AVATAR_DIM = 32;
export const MAX_AVATAR_DIM = 512;

export type UserRole = 'user' | 'vip_unlimited' | 'admin';

export interface AuthUserProfile {
  id: string;
  email: string | null;
  /** 用户自定义昵称（空串表示沿用默认「小光」） */
  displayName: string;
  /** 实际展示昵称（自定义非空值或默认「小光」） */
  effectiveDisplayName: string;
  hasCustomAvatar: boolean;
  /** 自定义头像地址（带版本号防旧缓存）；null 表示使用前端默认近藤光头像 */
  avatarUrl: string | null;
  role: UserRole;
  canUseCloudAi: boolean;
  isUnlimitedAi?: boolean;
}

export interface AuthSessionResponse {
  authenticated: boolean;
  authEnabled: boolean;
  turnstileSiteKey: string | null;
  user: AuthUserProfile | null;
}

export interface SendEmailOtpResponse {
  ok: true;
  email: string;
  expiresInSec: number;
  cooldownSec: number;
  provider: 'resend' | 'brevo' | 'dev';
  /** 仅本地回环且显式开启 ALLOW_DEV_OTP_RESPONSE=true 时返回，严禁生产输出 */
  devOtp?: string;
}

export interface VerifyEmailOtpResponse {
  ok: true;
  isNewUser: boolean;
  user: AuthUserProfile;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: reject ASCII control characters in display names
const CONTROL_CHAR_PATTERN = /[\u0000-\u001F\u007F]/;
const ZERO_WIDTH_PATTERN = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isValidEmail(raw: string): boolean {
  const email = normalizeEmail(raw);
  if (email.length < 5 || email.length > 254) return false;
  if (!EMAIL_PATTERN.test(email)) return false;
  const at = email.indexOf('@');
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  if (!local || local.length > 64) return false;
  if (domain.startsWith('.') || domain.endsWith('.') || domain.includes('..')) return false;
  return true;
}

export function isValidOtpCode(raw: string): boolean {
  return /^\d{6}$/.test(raw.trim());
}

export function validateDisplayName(
  raw: string,
): { ok: true; value: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (trimmed === '') {
    // 空字符串表示恢复默认昵称「小光」
    return { ok: true, value: '' };
  }
  if (CONTROL_CHAR_PATTERN.test(trimmed)) {
    return { ok: false, error: '昵称不能包含换行或控制字符' };
  }
  const visible = trimmed.replace(ZERO_WIDTH_PATTERN, '').trim();
  if (!visible) {
    return { ok: false, error: '昵称需包含至少 1 个可见字符' };
  }
  const codePointLen = Array.from(visible).length;
  if (codePointLen > MAX_DISPLAY_NAME_LENGTH) {
    return { ok: false, error: `昵称最多 ${MAX_DISPLAY_NAME_LENGTH} 个字符` };
  }
  return { ok: true, value: visible };
}

export function resolveEffectiveDisplayName(displayName?: string | null): string {
  const trimmed = (displayName ?? '').trim();
  return trimmed || DEFAULT_PLAYER_DISPLAY_NAME;
}
