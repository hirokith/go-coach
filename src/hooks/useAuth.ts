/**
 * 前端账号会话与个人资料状态 Hook
 *
 * - 挂载时静默拉取 `/api/auth/me`（离线或未配 D1 时保持游客态，不阻塞本地对弈）；
 * - 提供邮箱 6 位 OTP 发码 / 校验登录 / 退出登录；
 * - 提供昵称修改 / 恢复默认与头像上传 / 恢复默认；
 * - 退出登录或切号时立即清空内存资料缓存并更新 `accountSessionKey`。
 */
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  type AuthSessionResponse,
  type AuthUserProfile,
  DEFAULT_PLAYER_DISPLAY_NAME,
  type SendEmailOtpResponse,
  type VerifyEmailOtpResponse,
} from '../../shared/account';
import { getActiveLocale, i18n } from '../i18n';

function resolveApiBase(): string {
  const explicitBase = (import.meta as { env?: { VITE_WORKER_ORIGIN?: string } }).env
    ?.VITE_WORKER_ORIGIN;
  if (explicitBase) return explicitBase.replace(/\/+$/, '');
  if (typeof window !== 'undefined' && window.location.port === '5173') {
    return `http://${window.location.hostname}:8787`;
  }
  return '';
}

export function resolveApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const base = resolveApiBase();
  return `${base}${path}`;
}

export interface UseAuthResult {
  user: AuthUserProfile | null;
  loading: boolean;
  authEnabled: boolean;
  turnstileSiteKey: string | null;
  displayName: string;
  avatarUrl: string | null;
  accountSessionKey: string;
  refreshSession: () => Promise<void>;
  sendEmailOtp: (args: { email: string; turnstileToken?: string }) => Promise<SendEmailOtpResponse>;
  verifyEmailOtp: (args: { email: string; code: string }) => Promise<VerifyEmailOtpResponse>;
  logout: () => Promise<void>;
  updateDisplayName: (displayName: string) => Promise<AuthUserProfile>;
  uploadAvatar: (blob: Blob) => Promise<AuthUserProfile>;
  resetAvatar: () => Promise<AuthUserProfile>;
}

async function readErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const data = (await res.json()) as { error?: string };
    if (data?.error) return data.error;
  } catch {
    // ignore
  }
  return fallback;
}

export function resolveLocalizedDisplayName(
  user: Pick<AuthUserProfile, 'displayName' | 'effectiveDisplayName'> | null | undefined,
  defaultName: string,
): string {
  const customName = (user?.displayName ?? '').trim();
  if (customName) return customName;
  if (
    user?.effectiveDisplayName &&
    user.effectiveDisplayName !== DEFAULT_PLAYER_DISPLAY_NAME
  ) {
    return user.effectiveDisplayName;
  }
  return defaultName;
}

export function useAuth(): UseAuthResult {
  const { i18n: reactI18n } = useTranslation();
  const activeLocaleForHook = getActiveLocale() || reactI18n.resolvedLanguage;
  const [user, setUser] = useState<AuthUserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [authEnabled, setAuthEnabled] = useState(false);
  const [turnstileSiteKey, setTurnstileSiteKey] = useState<string | null>(null);

  const normalizeUserAvatar = useCallback((profile: AuthUserProfile | null): AuthUserProfile | null => {
    if (!profile) return null;
    if (!profile.avatarUrl) return profile;
    return {
      ...profile,
      avatarUrl: resolveApiUrl(profile.avatarUrl),
    };
  }, []);

  const refreshSession = useCallback(async () => {
    try {
      const res = await fetch(resolveApiUrl('/api/auth/me'), {
        method: 'GET',
        credentials: 'include',
        headers: {
          Accept: 'application/json',
          'X-Go-Coach-Locale': getActiveLocale(),
        },
      });
      if (!res.ok) {
        setUser(null);
        return;
      }
      const data = (await res.json()) as AuthSessionResponse;
      setAuthEnabled(Boolean(data.authEnabled));
      setTurnstileSiteKey(data.turnstileSiteKey ?? null);
      setUser(data.authenticated ? normalizeUserAvatar(data.user) : null);
    } catch {
      // 离线或无后端时保持游客态，绝不阻断本地 KataGo 棋盘
    } finally {
      setLoading(false);
    }
  }, [normalizeUserAvatar]);

  useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  const sendEmailOtp = useCallback(
    async (args: { email: string; turnstileToken?: string }): Promise<SendEmailOtpResponse> => {
      const locale = getActiveLocale();
      const res = await fetch(resolveApiUrl('/api/auth/email/send-otp'), {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Go-Coach-Locale': locale,
        },
        body: JSON.stringify({ ...args, locale }),
      });
      if (!res.ok) {
        throw new Error(
          await readErrorMessage(res, i18n.getFixedT(getActiveLocale())('hookErrors.otpSendFail')),
        );
      }
      return (await res.json()) as SendEmailOtpResponse;
    },
    [],
  );

  const verifyEmailOtp = useCallback(
    async (args: { email: string; code: string }): Promise<VerifyEmailOtpResponse> => {
      const res = await fetch(resolveApiUrl('/api/auth/email/verify-otp'), {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Go-Coach-Locale': getActiveLocale(),
        },
        body: JSON.stringify(args),
      });
      if (!res.ok) {
        throw new Error(
          await readErrorMessage(res, i18n.getFixedT(getActiveLocale())('hookErrors.otpVerifyFail')),
        );
      }
      const data = (await res.json()) as VerifyEmailOtpResponse;
      const normalized = normalizeUserAvatar(data.user);
      setUser(normalized);
      return {
        ...data,
        user: normalized ?? data.user,
      };
    },
    [normalizeUserAvatar],
  );

  const logout = useCallback(async () => {
    try {
      await fetch(resolveApiUrl('/api/auth/logout'), {
        method: 'POST',
        credentials: 'include',
      });
    } finally {
      // 无论网络是否波动，都先清除当前账号资料缓存
      setUser(null);
    }
  }, []);

  const updateDisplayName = useCallback(
    async (displayName: string): Promise<AuthUserProfile> => {
      const res = await fetch(resolveApiUrl('/api/me/profile'), {
        method: 'PATCH',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Go-Coach-Locale': getActiveLocale(),
        },
        body: JSON.stringify({ displayName }),
      });
      if (!res.ok) {
        throw new Error(
          await readErrorMessage(
            res,
            i18n.getFixedT(getActiveLocale())('hookErrors.nicknameSaveFail'),
          ),
        );
      }
      const data = (await res.json()) as { ok: true; user: AuthUserProfile };
      const normalized = normalizeUserAvatar(data.user) ?? data.user;
      setUser(normalized);
      return normalized;
    },
    [normalizeUserAvatar],
  );

  const uploadAvatar = useCallback(
    async (blob: Blob): Promise<AuthUserProfile> => {
      const form = new FormData();
      const ext = blob.type === 'image/png' ? 'png' : blob.type === 'image/jpeg' ? 'jpg' : 'webp';
      form.append('avatar', blob, `avatar.${ext}`);
      const res = await fetch(resolveApiUrl('/api/me/avatar'), {
        method: 'PUT',
        credentials: 'include',
        body: form,
      });
      if (!res.ok) {
        throw new Error(
          await readErrorMessage(
            res,
            i18n.getFixedT(getActiveLocale())('hookErrors.avatarUploadFail'),
          ),
        );
      }
      const data = (await res.json()) as { ok: true; user: AuthUserProfile };
      const normalized = normalizeUserAvatar(data.user) ?? data.user;
      setUser(normalized);
      return normalized;
    },
    [normalizeUserAvatar],
  );

  const resetAvatar = useCallback(async (): Promise<AuthUserProfile> => {
    const res = await fetch(resolveApiUrl('/api/me/avatar'), {
      method: 'DELETE',
      credentials: 'include',
    });
    if (!res.ok) {
      throw new Error(
        await readErrorMessage(res, i18n.getFixedT(getActiveLocale())('hookErrors.avatarResetFail')),
      );
    }
    const data = (await res.json()) as { ok: true; user: AuthUserProfile };
    const normalized = normalizeUserAvatar(data.user) ?? data.user;
    setUser(normalized);
    return normalized;
  }, [normalizeUserAvatar]);

  const defaultPlayerName = i18n.getFixedT(activeLocaleForHook)('common.characters.hikaruShort');
  const displayName = resolveLocalizedDisplayName(user, defaultPlayerName);

  return {
    user,
    loading,
    authEnabled,
    turnstileSiteKey,
    displayName,
    avatarUrl: user?.avatarUrl ?? null,
    accountSessionKey: user?.id ?? 'guest',
    refreshSession,
    sendEmailOtp,
    verifyEmailOtp,
    logout,
    updateDisplayName,
    uploadAvatar,
    resetAvatar,
  };
}
