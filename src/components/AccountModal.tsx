/**
 * 弈境账号与个人资料弹窗（AccountModal）
 *
 * - 未登录态：统一邮箱 6 位验证码登录/注册入口（支持 Turnstile、60s 重发倒计时、不限制邮箱后缀）；
 * - 已登录态：账号信息、云端 AI 权限状态、编辑昵称（1–20 字 / 恢复默认「小光」）、
 *   头像裁剪上传 / 恢复默认近藤光头像、退出登录。
 */
import React, { useEffect, useRef, useState } from 'react';
import { Check, LogOut, Mail, RotateCcw, ShieldCheck, Sparkles, User } from 'lucide-react';
import {
  type AuthUserProfile,
  DEFAULT_PLAYER_DISPLAY_NAME,
  isValidEmail,
  isValidOtpCode,
  MAX_DISPLAY_NAME_LENGTH,
  type SendEmailOtpResponse,
  type VerifyEmailOtpResponse,
} from '../../shared/account';
import { HIKARU_CHARACTER } from '../core/characters';
import { AvatarCropEditor } from './AvatarCropEditor';
import { GameModalShell } from './ui/GameModalShell';
import { Button } from './ui/TouchControls';

declare global {
  interface Window {
    turnstile?: {
      render: (
        el: HTMLElement,
        options: {
          sitekey: string;
          callback: (token: string) => void;
          'expired-callback'?: () => void;
          'error-callback'?: () => void;
        },
      ) => string;
      reset: (widgetId?: string) => void;
      remove: (widgetId?: string) => void;
    };
  }
}

export interface AccountModalProps {
  open: boolean;
  user: AuthUserProfile | null;
  authEnabled: boolean;
  turnstileSiteKey: string | null;
  onClose: () => void;
  onSendOtp: (args: { email: string; turnstileToken?: string }) => Promise<SendEmailOtpResponse>;
  onVerifyOtp: (args: { email: string; code: string }) => Promise<VerifyEmailOtpResponse>;
  onLogout: () => Promise<void>;
  onUpdateDisplayName: (displayName: string) => Promise<AuthUserProfile>;
  onUploadAvatar: (blob: Blob) => Promise<AuthUserProfile>;
  onResetAvatar: () => Promise<AuthUserProfile>;
}

export const AccountModal: React.FC<AccountModalProps> = ({
  open,
  user,
  authEnabled,
  turnstileSiteKey,
  onClose,
  onSendOtp,
  onVerifyOtp,
  onLogout,
  onUpdateDisplayName,
  onUploadAvatar,
  onResetAvatar,
}) => {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [turnstileToken, setTurnstileToken] = useState<string>('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [nicknameDraft, setNicknameDraft] = useState(user?.displayName ?? '');
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileNotice, setProfileNotice] = useState<string | null>(null);

  const turnstileContainerRef = useRef<HTMLDivElement>(null);
  const turnstileWidgetIdRef = useRef<string | null>(null);

  useEffect(() => {
    setNicknameDraft(user?.displayName ?? '');
    setProfileError(null);
    setProfileNotice(null);
  }, [user?.id, user?.displayName, open]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = window.setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [cooldown]);

  // 仅当服务端下发了 turnstileSiteKey 且处于未登录态时按需加载 Turnstile
  useEffect(() => {
    if (!open || user || !turnstileSiteKey || !turnstileContainerRef.current) return;
    let disposed = false;

    const mountWidget = () => {
      if (disposed || !turnstileContainerRef.current || !window.turnstile) return;
      if (turnstileWidgetIdRef.current) return;
      turnstileWidgetIdRef.current = window.turnstile.render(turnstileContainerRef.current, {
        sitekey: turnstileSiteKey,
        callback: (token) => setTurnstileToken(token),
        'expired-callback': () => setTurnstileToken(''),
        'error-callback': () => setTurnstileToken(''),
      });
    };

    if (window.turnstile) {
      mountWidget();
    } else {
      const existingScript = document.querySelector<HTMLScriptElement>(
        'script[data-go-coach-turnstile]',
      );
      if (existingScript) {
        existingScript.addEventListener('load', mountWidget, { once: true });
      } else {
        const script = document.createElement('script');
        script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
        script.async = true;
        script.defer = true;
        script.dataset.goCoachTurnstile = '1';
        script.addEventListener('load', mountWidget, { once: true });
        document.head.appendChild(script);
      }
    }

    return () => {
      disposed = true;
      if (turnstileWidgetIdRef.current && window.turnstile) {
        window.turnstile.remove(turnstileWidgetIdRef.current);
        turnstileWidgetIdRef.current = null;
      }
    };
  }, [open, user, turnstileSiteKey]);

  const handleSendOtp = async () => {
    setAuthError(null);
    setAuthNotice(null);
    if (!isValidEmail(email)) {
      setAuthError('请输入有效的邮箱地址');
      return;
    }
    if (turnstileSiteKey && !turnstileToken) {
      setAuthError('请先完成上方人机验证');
      return;
    }
    setAuthBusy(true);
    try {
      const res = await onSendOtp({
        email,
        ...(turnstileToken ? { turnstileToken } : {}),
      });
      setCodeSent(true);
      setCooldown(res.cooldownSec || 60);
      setAuthNotice(
        res.devOtp
          ? `开发模式验证码：${res.devOtp}（10 分钟内有效）`
          : '验证码已发送，请查收邮箱（如未看到请检查垃圾邮件箱）',
      );
      if (res.devOtp) setCode(res.devOtp);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : '发送失败，请稍后重试');
      if (turnstileWidgetIdRef.current && window.turnstile) {
        window.turnstile.reset(turnstileWidgetIdRef.current);
        setTurnstileToken('');
      }
    } finally {
      setAuthBusy(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthNotice(null);
    if (!isValidEmail(email)) {
      setAuthError('请输入有效的邮箱地址');
      return;
    }
    if (!isValidOtpCode(code)) {
      setAuthError('请输入 6 位数字验证码');
      return;
    }
    setAuthBusy(true);
    try {
      const res = await onVerifyOtp({ email, code });
      setCode('');
      setCodeSent(false);
      setAuthNotice(res.isNewUser ? '欢迎加入弈境，已自动为你创建账号' : '登录成功');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : '登录失败，请重试');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSaveNickname = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileError(null);
    setProfileNotice(null);
    setProfileBusy(true);
    try {
      const updated = await onUpdateDisplayName(nicknameDraft);
      setNicknameDraft(updated.displayName);
      setProfileNotice(`已保存昵称「${updated.effectiveDisplayName}」`);
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : '保存昵称失败');
    } finally {
      setProfileBusy(false);
    }
  };

  const handleResetNickname = async () => {
    setProfileError(null);
    setProfileNotice(null);
    setProfileBusy(true);
    try {
      await onUpdateDisplayName('');
      setNicknameDraft('');
      setProfileNotice(`已恢复默认昵称「${DEFAULT_PLAYER_DISPLAY_NAME}」`);
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : '恢复默认昵称失败');
    } finally {
      setProfileBusy(false);
    }
  };

  const handleLogout = async () => {
    setProfileBusy(true);
    try {
      await onLogout();
      setEmail('');
      setCode('');
      setCodeSent(false);
      setCooldown(0);
      setAuthNotice(null);
      setAuthError(null);
    } finally {
      setProfileBusy(false);
    }
  };

  return (
    <GameModalShell
      open={open}
      onClose={onClose}
      badgeZh={user ? '棋士' : '登录'}
      title={user ? '账号与资料' : '邮箱登录 / 注册'}
      icon={<User className="h-4 w-4" />}
      ariaLabel={user ? '账号与资料' : '邮箱登录与注册'}
    >
      <div className="space-y-5 overflow-y-auto px-6 py-4 text-sm">
        {!user ? (
          <form onSubmit={(e) => void handleVerifyOtp(e)} className="space-y-4">
            <div className="flex items-center gap-3 rounded-lg border border-[var(--go-line)] bg-[var(--go-surface-2)]/70 p-3">
              <img
                src={HIKARU_CHARACTER.avatarUrl}
                alt={DEFAULT_PLAYER_DISPLAY_NAME}
                className="h-11 w-11 shrink-0 rounded-full object-cover object-top ring-1 ring-[var(--go-accent-border)]/60"
              />
              <div className="min-w-0 text-xs leading-relaxed text-[var(--go-text-2)]">
                <p className="go-font-display font-semibold text-[var(--go-text-1)]">
                  游客也可直接使用本地 KataGo 下棋
                </p>
                <p>输入任意邮箱获取 6 位验证码；首次验证自动建号，支持 QQ、163、Gmail、Outlook、iCloud 等。</p>
              </div>
            </div>

            {!authEnabled && (
              <div className="rounded-md border border-[var(--go-accent-border)]/50 bg-[var(--go-accent-soft)] px-3 py-2 text-xs text-[var(--go-accent-text)]">
                当前环境尚未绑定账号数据库（D1），登录功能将在配置完成后自动开启。
              </div>
            )}

            <div className="space-y-1.5">
              <label
                htmlFor="go-auth-email"
                className="go-font-display flex items-center gap-1.5 text-xs font-semibold text-[var(--go-text-2)]"
              >
                <Mail className="h-3.5 w-3.5 text-[var(--go-accent)]" />
                邮箱地址
              </label>
              <div className="flex gap-2">
                <input
                  id="go-auth-email"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="例如 name@qq.com 或 name@gmail.com"
                  className="go-input min-w-0 flex-1 rounded-md px-3 py-2 text-sm"
                />
                <Button
                  type="button"
                  variant="warm"
                  size="sm"
                  disabled={authBusy || cooldown > 0 || !authEnabled}
                  onClick={() => void handleSendOtp()}
                  className="shrink-0"
                >
                  {cooldown > 0 ? `${cooldown}s` : codeSent ? '重新发送' : '获取验证码'}
                </Button>
              </div>
            </div>

            {turnstileSiteKey && <div ref={turnstileContainerRef} className="min-h-16" />}

            <div className="space-y-1.5">
              <label
                htmlFor="go-auth-code"
                className="go-font-display flex items-center gap-1.5 text-xs font-semibold text-[var(--go-text-2)]"
              >
                <ShieldCheck className="h-3.5 w-3.5 text-[var(--go-accent)]" />
                6 位验证码
              </label>
              <input
                id="go-auth-code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="输入邮件中的 6 位数字"
                className={[
                  'go-input w-full rounded-md px-3 py-2 placeholder:font-sans placeholder:text-sm placeholder:tracking-normal',
                  code ? 'font-mono text-base tracking-[0.35em]' : 'text-sm tracking-normal',
                ].join(' ')}
              />
            </div>

            {authError && (
              <p role="alert" className="text-xs text-[var(--go-badge-rose-text)]">
                {authError}
              </p>
            )}
            {authNotice && (
              <p role="status" className="text-xs text-[var(--go-badge-emerald-text)]">
                {authNotice}
              </p>
            )}

            <Button
              type="submit"
              variant="primary"
              size="md"
              disabled={authBusy || !authEnabled || code.length !== 6}
              className="w-full justify-center"
            >
              {authBusy ? '验证中…' : '登录 / 注册'}
            </Button>

            <div className="flex justify-center pt-0.5">
              <button
                type="button"
                onClick={onClose}
                className="text-xs text-[var(--go-text-3)] transition hover:text-[var(--go-text-1)]"
              >
                暂不登录，先以游客下棋
              </button>
            </div>
          </form>
        ) : (
          <div className="space-y-5">
            {/* 当前账号概览 */}
            <div className="flex items-center justify-between gap-3 rounded-lg border border-[var(--go-line)] bg-[var(--go-surface-2)]/75 p-3">
              <div className="flex min-w-0 items-center gap-3">
                <img
                  src={user.avatarUrl || HIKARU_CHARACTER.avatarUrl}
                  alt={user.effectiveDisplayName}
                  className="h-12 w-12 shrink-0 rounded-full object-cover object-top ring-2 ring-[var(--go-accent-border)]/70"
                />
                <div className="min-w-0">
                  <div className="go-font-display truncate text-base font-bold text-[var(--go-text-1)]">
                    {user.effectiveDisplayName}
                  </div>
                  <div className="truncate text-xs text-[var(--go-text-3)]">
                    {user.email ?? '邮箱未绑定'}
                  </div>
                </div>
              </div>
              <span
                className={[
                  'inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold',
                  user.canUseCloudAi
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-[var(--go-badge-emerald-text)]'
                    : 'border-[var(--go-line-strong)] bg-[var(--go-surface-1)] text-[var(--go-text-3)]',
                ].join(' ')}
              >
                <Sparkles className="h-3 w-3" />
                {user.canUseCloudAi ? '云端 AI 已开启' : '本地简评模式'}
              </span>
            </div>

            {/* 编辑昵称 */}
            <form
              onSubmit={(e) => void handleSaveNickname(e)}
              className="space-y-2 border-t border-[var(--go-line)] pt-4"
            >
              <div className="flex items-center justify-between">
                <label
                  htmlFor="go-profile-nickname"
                  className="go-font-display text-xs font-semibold text-[var(--go-text-2)]"
                >
                  棋手昵称（1–{MAX_DISPLAY_NAME_LENGTH} 字）
                </label>
                {user.displayName && (
                  <button
                    type="button"
                    disabled={profileBusy}
                    onClick={() => void handleResetNickname()}
                    className="inline-flex items-center gap-1 text-xs text-[var(--go-text-3)] transition hover:text-[var(--go-accent-text)]"
                  >
                    <RotateCcw className="h-3 w-3" />
                    恢复默认「{DEFAULT_PLAYER_DISPLAY_NAME}」
                  </button>
                )}
              </div>
              <div className="flex gap-2">
                <input
                  id="go-profile-nickname"
                  type="text"
                  maxLength={MAX_DISPLAY_NAME_LENGTH}
                  value={nicknameDraft}
                  onChange={(e) => setNicknameDraft(e.target.value)}
                  placeholder={`留空默认显示「${DEFAULT_PLAYER_DISPLAY_NAME}」`}
                  className="go-input min-w-0 flex-1 rounded-md px-3 py-2 text-sm"
                />
                <Button type="submit" variant="warm" size="sm" disabled={profileBusy}>
                  <Check className="h-3.5 w-3.5" />
                  <span>保存</span>
                </Button>
              </div>
              <p className="text-[11px] text-[var(--go-text-3)]">
                改名会更新对局铭牌、练习提示与教练称呼；导入棋谱中的原棋手名保持不变。
              </p>
            </form>

            {/* 编辑头像 */}
            <div className="space-y-2 border-t border-[var(--go-line)] pt-4">
              <div className="go-font-display text-xs font-semibold text-[var(--go-text-2)]">
                棋手头像
              </div>
              <AvatarCropEditor
                currentAvatarUrl={user.avatarUrl}
                hasCustomAvatar={user.hasCustomAvatar}
                disabled={profileBusy}
                onUpload={async (blob) => {
                  setProfileError(null);
                  setProfileNotice(null);
                  await onUploadAvatar(blob);
                  setProfileNotice('头像已更新');
                }}
                onReset={async () => {
                  setProfileError(null);
                  setProfileNotice(null);
                  await onResetAvatar();
                  setProfileNotice('已恢复默认近藤光头像');
                }}
              />
            </div>

            {profileError && (
              <p role="alert" className="text-xs text-[var(--go-badge-rose-text)]">
                {profileError}
              </p>
            )}
            {profileNotice && (
              <p role="status" className="text-xs text-[var(--go-badge-emerald-text)]">
                {profileNotice}
              </p>
            )}

            <div className="flex justify-end border-t border-[var(--go-line)] pt-3.5">
              <Button
                variant="danger"
                size="sm"
                disabled={profileBusy}
                onClick={() => void handleLogout()}
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>退出登录</span>
              </Button>
            </div>
          </div>
        )}
      </div>
    </GameModalShell>
  );
};
