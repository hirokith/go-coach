/**
 * 弈境账号与个人资料弹窗（AccountModal）
 *
 * - 未登录态：统一邮箱 6 位验证码登录/注册入口（Turnstile、60s 倒计时、游客入口）；
 * - 已登录态：三页签管理——
 *   1. 「资料与同步」：昵称/头像裁剪编辑、恢复默认、云同步状态与手动同步、退出登录；
 *   2. 「积分与兑换」：可用余额/无限徽章、兑换码核销、计费标准与最近流水；
 *   3. 「发码管理」（仅管理员）：生成单次卡密或自定义活动码、复制与停用。
 */
import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Check,
  Cloud,
  Coins,
  Copy,
  Gift,
  KeyRound,
  LogOut,
  Mail,
  MessageSquareWarning,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  User,
} from 'lucide-react';
import {
  type AuthUserProfile,
  isValidEmail,
  isValidOtpCode,
  MAX_DISPLAY_NAME_LENGTH,
  type SendEmailOtpResponse,
  type VerifyEmailOtpResponse,
} from '../../shared/account';
import {
  ADMIN_CREDIT_AMOUNT_PRESETS,
  AI_CREDIT_COST,
  type AdminRedemptionCodeRow,
  type CreateRedemptionCodeRequest,
  type CreateRedemptionCodeResponse,
  type CreditWalletSummary,
  DEFAULT_REDEMPTION_CREDIT_AMOUNT,
  MAX_REDEMPTION_CREDIT_AMOUNT,
  type RedeemCodeResponse,
} from '../../shared/credits';
import { HIKARU_CHARACTER } from '../core/characters';
import { resolveLocalizedDisplayName } from '../hooks/useAuth';
import type { UseAdminFeedbackResult } from '../hooks/useAdminFeedback';
import type { CloudSyncStatus } from '../hooks/useCloudSync';
import { useAppLocale } from '../i18n';
import { AdminFeedbackPanel } from './AdminFeedbackPanel';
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

export type AccountModalTab = 'profile' | 'credits' | 'admin' | 'feedback';

export interface AccountModalProps {
  open: boolean;
  initialTab?: AccountModalTab;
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
  // 云同步
  syncStatus?: CloudSyncStatus;
  lastSyncedAt?: number | null;
  onTriggerSync?: () => Promise<unknown>;
  // 积分与兑换码
  wallet?: CreditWalletSummary | null;
  onRefreshWallet?: () => Promise<void>;
  onRedeemCode?: (code: string) => Promise<RedeemCodeResponse>;
  // 管理员发码
  adminCodes?: AdminRedemptionCodeRow[];
  onLoadAdminCodes?: () => Promise<void>;
  onCreateAdminCodes?: (req: CreateRedemptionCodeRequest) => Promise<CreateRedemptionCodeResponse>;
  onToggleAdminCodeStatus?: (id: string, status: 'active' | 'disabled') => Promise<void>;
  // 管理员问题反馈
  adminFeedback?: UseAdminFeedbackResult;
}

export const AccountModal: React.FC<AccountModalProps> = ({
  open,
  initialTab = 'profile',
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
  syncStatus = 'idle',
  lastSyncedAt = null,
  onTriggerSync,
  wallet = null,
  onRefreshWallet,
  onRedeemCode,
  adminCodes = [],
  onLoadAdminCodes,
  onCreateAdminCodes,
  onToggleAdminCodeStatus,
  adminFeedback,
}) => {
  const { t } = useTranslation();
  const locale = useAppLocale();
  const defaultPlayerName = t('common.characters.hikaruShort');
  const localizedDisplayName = resolveLocalizedDisplayName(user, defaultPlayerName);
  const [activeTab, setActiveTab] = useState<AccountModalTab>(initialTab);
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

  // 兑换码表单
  const [redeemInput, setRedeemInput] = useState('');
  const [redeemBusy, setRedeemBusy] = useState(false);
  const [redeemError, setRedeemError] = useState<string | null>(null);
  const [redeemNotice, setRedeemNotice] = useState<string | null>(null);

  // 管理员发码表单
  const [adminMode, setAdminMode] = useState<'batch' | 'custom'>('batch');
  const [adminCustomCode, setAdminCustomCode] = useState('');
  const [adminCount, setAdminCount] = useState(5);
  const [adminAmount, setAdminAmount] = useState(DEFAULT_REDEMPTION_CREDIT_AMOUNT);
  const [adminMaxUse, setAdminMaxUse] = useState(10);
  const [adminBatchName, setAdminBatchName] = useState(() => t('account.adminDefaultBatch'));
  const [adminTtlDays, setAdminTtlDays] = useState('');
  const [adminBusy, setAdminBusy] = useState(false);
  const [adminError, setAdminError] = useState<string | null>(null);
  const [generatedCodes, setGeneratedCodes] = useState<string[]>([]);
  const [copiedFlag, setCopiedFlag] = useState(false);

  const turnstileContainerRef = useRef<HTMLDivElement>(null);
  const turnstileWidgetIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
    }
  }, [open, initialTab]);

  const adminFeedbackLoadListRef = useRef(adminFeedback?.loadList);
  adminFeedbackLoadListRef.current = adminFeedback?.loadList;
  const adminFeedbackStatusFilterRef = useRef(adminFeedback?.statusFilter ?? 'all');
  adminFeedbackStatusFilterRef.current = adminFeedback?.statusFilter ?? 'all';

  useEffect(() => {
    if (!open || !user) return;
    if (activeTab === 'credits') {
      void onRefreshWallet?.();
    } else if (activeTab === 'admin' && user.role === 'admin') {
      void onLoadAdminCodes?.();
    } else if (activeTab === 'feedback' && user.role === 'admin') {
      void adminFeedbackLoadListRef.current?.({
        status: adminFeedbackStatusFilterRef.current,
        reset: true,
      });
    }
  }, [open, activeTab, user, onRefreshWallet, onLoadAdminCodes]);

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
      setAuthError(t('account.errInvalidEmail'));
      return;
    }
    if (turnstileSiteKey && !turnstileToken) {
      setAuthError(t('account.errTurnstile'));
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
          ? t('account.noticeDevOtp', { otp: res.devOtp })
          : t('account.noticeOtpSent'),
      );
      if (res.devOtp) setCode(res.devOtp);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : t('account.errSendFail'));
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
      setAuthError(t('account.errInvalidEmail'));
      return;
    }
    if (!isValidOtpCode(code)) {
      setAuthError(t('account.errInvalidOtp'));
      return;
    }
    setAuthBusy(true);
    try {
      const res = await onVerifyOtp({ email, code });
      setCode('');
      setCodeSent(false);
      setAuthNotice(res.isNewUser ? t('account.noticeCreated') : t('account.noticeLoggedIn'));
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : t('account.errLoginFail'));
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
      setProfileNotice(
        t('account.noticeNicknameSaved', {
          name: resolveLocalizedDisplayName(updated, defaultPlayerName),
        }),
      );
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : t('account.errNicknameSave'));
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
      setProfileNotice(t('account.noticeNicknameSaved', { name: defaultPlayerName }));
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : t('account.errNicknameSave'));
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
      setGeneratedCodes([]);
    } finally {
      setProfileBusy(false);
    }
  };

  const handleRedeem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onRedeemCode) return;
    setRedeemError(null);
    setRedeemNotice(null);
    const trimmed = redeemInput.trim();
    if (!trimmed) {
      setRedeemError(t('account.redeemEmpty'));
      return;
    }
    setRedeemBusy(true);
    try {
      const res = await onRedeemCode(trimmed);
      setRedeemInput('');
      setRedeemNotice(
        t('account.redeemSuccess', {
          amount: res.creditAmount.toLocaleString(locale),
          balance: res.wallet.availableBalance.toLocaleString(locale),
        }),
      );
    } catch (err) {
      setRedeemError(err instanceof Error ? err.message : t('account.redeemFail'));
    } finally {
      setRedeemBusy(false);
    }
  };

  const handleGenerateCodes = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onCreateAdminCodes) return;
    setAdminError(null);
    setAdminBusy(true);
    try {
      const ttl = adminTtlDays.trim() ? Number.parseInt(adminTtlDays.trim(), 10) : null;
      const res = await onCreateAdminCodes({
        mode: adminMode,
        batchName: adminBatchName.trim() || 'manual',
        creditAmount: adminAmount,
        ...(adminMode === 'custom'
          ? { customCode: adminCustomCode, maxRedemptions: adminMaxUse }
          : { count: adminCount }),
        grantTtlDays: ttl && Number.isFinite(ttl) && ttl > 0 ? ttl : null,
      });
      setGeneratedCodes(res.codes);
      setCopiedFlag(false);
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : t('account.adminFail'));
    } finally {
      setAdminBusy(false);
    }
  };

  const handleCopyGenerated = async () => {
    if (generatedCodes.length === 0) return;
    try {
      await navigator.clipboard.writeText(generatedCodes.join('\n'));
      setCopiedFlag(true);
      window.setTimeout(() => setCopiedFlag(false), 2000);
    } catch {
      // ignore
    }
  };

  const syncLabel =
    syncStatus === 'syncing'
      ? t('account.syncSyncing')
      : syncStatus === 'synced'
        ? lastSyncedAt
          ? t('account.syncWithTime', {
              time: new Date(lastSyncedAt).toLocaleTimeString(locale, {
                hour: '2-digit',
                minute: '2-digit',
              }),
            })
          : t('account.syncSynced')
        : syncStatus === 'error'
          ? t('account.syncError')
          : t('account.syncIdle');

  const isUnlimited = Boolean(wallet?.isUnlimited || user?.isUnlimitedAi);

  return (
    <GameModalShell
      open={open}
      onClose={onClose}
      badgeZh={t('account.badge')}
      title={user ? t('account.titleUser') : t('account.titleGuest')}
      icon={<User className="h-4 w-4" />}
      maxWidthClass={activeTab === 'feedback' && user?.role === 'admin' ? 'max-w-2xl' : 'max-w-md'}
      ariaLabel={user ? t('account.titleUser') : t('account.titleGuest')}
    >
      <div
        data-feedback-redact="true"
        data-feedback-sensitive-surface="true"
        className="space-y-4 overflow-y-auto px-6 py-4 text-sm"
      >
        {!user ? (
          <form onSubmit={(e) => void handleVerifyOtp(e)} className="space-y-4">
            <div className="flex items-center gap-3 rounded-lg border border-[var(--go-line)] bg-[var(--go-surface-2)]/70 p-3">
              <img
                src={HIKARU_CHARACTER.avatarUrl}
                alt={t('common.characters.hikaruShort')}
                className="h-11 w-11 shrink-0 rounded-full object-cover object-top ring-1 ring-[var(--go-accent-border)]/60"
              />
              <div className="min-w-0 text-xs leading-relaxed text-[var(--go-text-2)]">
                <p className="go-font-display font-semibold text-[var(--go-text-1)]">
                  {t('account.guestDescTitle')}
                </p>
                <p>{t('account.guestDescBody')}</p>
              </div>
            </div>

            {!authEnabled && (
              <div className="rounded-md border border-[var(--go-accent-border)]/50 bg-[var(--go-accent-soft)] px-3 py-2 text-xs text-[var(--go-accent-text)]">
                {t('account.authDisabled')}
              </div>
            )}

            <div className="space-y-1.5">
              <label
                htmlFor="go-auth-email"
                className="go-font-display flex items-center gap-1.5 text-xs font-semibold text-[var(--go-text-2)]"
              >
                <Mail className="h-3.5 w-3.5 text-[var(--go-accent)]" />
                {t('account.emailLabel')}
              </label>
              <div className="flex gap-2">
                <input
                  id="go-auth-email"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={t('account.emailPlaceholder')}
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
                  {cooldown > 0
                    ? t('account.resendOtp', { sec: cooldown })
                    : codeSent
                      ? t('account.sendOtp')
                      : t('account.sendOtp')}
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
                {t('account.otpLabel')}
              </label>
              <input
                id="go-auth-code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder={t('account.otpPlaceholder')}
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
              {authBusy ? t('account.verifying') : t('account.loginBtn')}
            </Button>

            <div className="flex justify-center pt-0.5">
              <button
                type="button"
                onClick={onClose}
                className="text-xs text-[var(--go-text-3)] transition hover:text-[var(--go-text-1)]"
              >
                {t('account.guestContinue')}
              </button>
            </div>
          </form>
        ) : (
          <div className="space-y-4">
            {/* 顶部账号概览 */}
            <div className="flex items-center justify-between gap-3 rounded-lg border border-[var(--go-line)] bg-[var(--go-surface-2)]/75 p-3">
              <div className="flex min-w-0 items-center gap-3">
                <img
                  src={user.avatarUrl || HIKARU_CHARACTER.avatarUrl}
                  alt={localizedDisplayName}
                  className="h-11 w-11 shrink-0 rounded-full object-cover object-top ring-2 ring-[var(--go-accent-border)]/70"
                />
                <div className="min-w-0">
                  <div className="go-font-display truncate text-base font-bold text-[var(--go-text-1)]">
                    {localizedDisplayName}
                  </div>
                  <div className="truncate text-xs text-[var(--go-text-3)]">
                    {user.email ?? t('account.emailUnbound')}
                  </div>
                </div>
              </div>
              <span
                className={[
                  'inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold tabular-nums',
                  isUnlimited
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-[var(--go-badge-emerald-text)]'
                    : 'border-[var(--go-accent-border)]/60 bg-[var(--go-accent-soft)] text-[var(--go-accent-text)]',
                ].join(' ')}
              >
                {isUnlimited ? <Sparkles className="h-3 w-3" /> : <Coins className="h-3 w-3" />}
                {isUnlimited
                  ? t('account.creditsUnlimited')
                  : t('account.creditsBadge', { n: wallet?.availableBalance ?? 0 })}
              </span>
            </div>

            {/* 三页签导航 */}
            <div role="tablist" aria-label={t('account.tabAria')} className="go-segmented flex rounded-md p-0.5 text-xs">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'profile'}
                onClick={() => setActiveTab('profile')}
                className={[
                  'go-font-display flex flex-1 items-center justify-center gap-1 rounded px-2 py-1.5 font-semibold transition',
                  activeTab === 'profile' ? 'go-segmented-active' : 'text-[var(--go-text-2)]',
                ].join(' ')}
              >
                <User className="h-3.5 w-3.5" />
                {t('account.tabProfile')}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'credits'}
                onClick={() => setActiveTab('credits')}
                className={[
                  'go-font-display flex flex-1 items-center justify-center gap-1 rounded px-2 py-1.5 font-semibold transition',
                  activeTab === 'credits' ? 'go-segmented-active' : 'text-[var(--go-text-2)]',
                ].join(' ')}
              >
                <Gift className="h-3.5 w-3.5" />
                {t('account.tabCredits')}
              </button>
              {user.role === 'admin' && (
                <>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'admin'}
                    onClick={() => setActiveTab('admin')}
                    className={[
                      'go-font-display flex flex-1 items-center justify-center gap-1 rounded px-2 py-1.5 font-semibold transition',
                      activeTab === 'admin' ? 'go-segmented-active' : 'text-[var(--go-text-2)]',
                    ].join(' ')}
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    {t('account.tabAdmin')}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'feedback'}
                    onClick={() => setActiveTab('feedback')}
                    className={[
                      'go-font-display flex flex-1 items-center justify-center gap-1 rounded px-2 py-1.5 font-semibold transition',
                      activeTab === 'feedback' ? 'go-segmented-active' : 'text-[var(--go-text-2)]',
                    ].join(' ')}
                  >
                    <MessageSquareWarning className="h-3.5 w-3.5" />
                    {t('account.tabFeedback')}
                  </button>
                </>
              )}
            </div>

            {/* Tab 1: 资料与云同步 */}
            {activeTab === 'profile' && (
              <div className="space-y-4">
                <form
                  onSubmit={(e) => void handleSaveNickname(e)}
                  className="space-y-2 border-t border-[var(--go-line)] pt-3.5"
                >
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="go-profile-nickname"
                      className="go-font-display text-xs font-semibold text-[var(--go-text-2)]"
                    >
                      {t('account.nicknameLimitLabel', { max: MAX_DISPLAY_NAME_LENGTH })}
                    </label>
                    {user.displayName && (
                      <button
                        type="button"
                        disabled={profileBusy}
                        onClick={() => void handleResetNickname()}
                        className="inline-flex items-center gap-1 text-xs text-[var(--go-text-3)] transition hover:text-[var(--go-accent-text)]"
                      >
                        <RotateCcw className="h-3 w-3" />
                        {t('account.resetNicknameNamed', { name: defaultPlayerName })}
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
                      placeholder={t('account.nicknamePlaceholder', { name: defaultPlayerName })}
                      className="go-input min-w-0 flex-1 rounded-md px-3 py-2 text-sm"
                    />
                    <Button type="submit" variant="warm" size="sm" disabled={profileBusy}>
                      <Check className="h-3.5 w-3.5" />
                      <span>{t('common.save')}</span>
                    </Button>
                  </div>
                  <p className="text-[11px] text-[var(--go-text-3)]">
                    {t('account.nicknameHint')}
                  </p>
                </form>

                <div className="space-y-2 border-t border-[var(--go-line)] pt-3.5">
                  <div className="go-font-display text-xs font-semibold text-[var(--go-text-2)]">
                    {t('account.avatarTitle')}
                  </div>
                  <AvatarCropEditor
                    currentAvatarUrl={user.avatarUrl}
                    hasCustomAvatar={user.hasCustomAvatar}
                    disabled={profileBusy}
                    onUpload={async (blob) => {
                      setProfileError(null);
                      setProfileNotice(null);
                      await onUploadAvatar(blob);
                      setProfileNotice(t('account.avatarUpdated'));
                    }}
                    onReset={async () => {
                      setProfileError(null);
                      setProfileNotice(null);
                      await onResetAvatar();
                      setProfileNotice(t('account.avatarReset'));
                    }}
                  />
                </div>

                <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--go-line)] bg-[var(--go-surface-2)]/60 px-3 py-2.5 text-xs">
                  <span className="inline-flex items-center gap-1.5 text-[var(--go-text-2)]">
                    <Cloud className="h-3.5 w-3.5 text-[var(--go-accent)]" />
                    <span>{t('account.syncStatusLabel', { status: syncLabel })}</span>
                  </span>
                  {onTriggerSync && (
                    <Button
                      variant="secondary"
                      size="xs"
                      disabled={syncStatus === 'syncing'}
                      onClick={() => void onTriggerSync()}
                    >
                      <RefreshCw className={`h-3 w-3 ${syncStatus === 'syncing' ? 'animate-spin' : ''}`} />
                      <span>{t('account.syncBtn')}</span>
                    </Button>
                  )}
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

                <div className="flex justify-end border-t border-[var(--go-line)] pt-3">
                  <Button
                    variant="danger"
                    size="sm"
                    disabled={profileBusy}
                    onClick={() => void handleLogout()}
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    <span>{t('account.logout')}</span>
                  </Button>
                </div>
              </div>
            )}

            {/* Tab 2: 积分与兑换码 */}
            {activeTab === 'credits' && (
              <div className="space-y-4">
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-lg border border-[var(--go-line)] bg-[var(--go-surface-2)]/70 p-2.5">
                    <div className="go-font-display text-lg font-bold text-[var(--go-accent-text)] tabular-nums">
                      {isUnlimited ? '∞' : (wallet?.availableBalance ?? 0).toLocaleString(locale)}
                    </div>
                    <div className="text-[11px] text-[var(--go-text-3)]">{t('account.creditsBalance')}</div>
                  </div>
                  <div className="rounded-lg border border-[var(--go-line)] bg-[var(--go-surface-2)]/70 p-2.5">
                    <div className="go-font-display text-lg font-bold text-[var(--go-text-1)] tabular-nums">
                      {(wallet?.grantBalance ?? 0).toLocaleString(locale)}
                    </div>
                    <div className="text-[11px] text-[var(--go-text-3)]">{t('account.grantBalance')}</div>
                  </div>
                  <div className="rounded-lg border border-[var(--go-line)] bg-[var(--go-surface-2)]/70 p-2.5">
                    <div className="go-font-display text-lg font-bold text-[var(--go-text-1)] tabular-nums">
                      {(wallet?.reservedBalance ?? 0).toLocaleString(locale)}
                    </div>
                    <div className="text-[11px] text-[var(--go-text-3)]">{t('account.reservedBalance')}</div>
                  </div>
                </div>

                <form onSubmit={(e) => void handleRedeem(e)} className="space-y-2">
                  <label
                    htmlFor="go-redeem-code"
                    className="go-font-display flex items-center gap-1.5 text-xs font-semibold text-[var(--go-text-2)]"
                  >
                    <Gift className="h-3.5 w-3.5 text-[var(--go-accent)]" />
                    {t('account.redeemTitle')}
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="go-redeem-code"
                      type="text"
                      value={redeemInput}
                      onChange={(e) => setRedeemInput(e.target.value)}
                      placeholder={t('account.redeemPlaceholder')}
                      className="go-input min-w-0 flex-1 rounded-md px-3 py-2 font-mono text-sm uppercase placeholder:font-sans"
                    />
                    <Button
                      type="submit"
                      variant="primary"
                      size="sm"
                      disabled={redeemBusy || !redeemInput.trim()}
                    >
                      {redeemBusy ? t('account.redeeming') : t('account.redeemBtn')}
                    </Button>
                  </div>
                  {redeemError && (
                    <p role="alert" className="text-xs text-[var(--go-badge-rose-text)]">
                      {redeemError}
                    </p>
                  )}
                  {redeemNotice && (
                    <p role="status" className="text-xs text-[var(--go-badge-emerald-text)]">
                      {redeemNotice}
                    </p>
                  )}
                </form>

                <div className="rounded-lg border border-[var(--go-line)] bg-[var(--go-surface-2)]/50 px-3 py-2 text-[11px] leading-relaxed text-[var(--go-text-2)]">
                  {t('account.redeemHint', {
                    move: AI_CREDIT_COST.move_review,
                    free: AI_CREDIT_COST.free_question,
                    summary: AI_CREDIT_COST.game_summary,
                  })}
                </div>

                <div className="space-y-1.5">
                  <div className="go-font-display text-xs font-semibold text-[var(--go-text-2)]">
                    {t('account.recentLedger')}
                  </div>
                  {wallet && wallet.recentLedger.length > 0 ? (
                    <ul className="max-h-40 space-y-1 overflow-y-auto pr-1 text-xs">
                      {wallet.recentLedger.map((item) => {
                        const net = item.deltaGrant + item.deltaPaid;
                        const label = t(`account.ledgerKinds.${item.kind}` as never, {
                          defaultValue: item.kind,
                        });
                        return (
                          <li
                            key={item.id}
                            className="flex items-center justify-between rounded border border-[var(--go-line)] bg-[var(--go-surface-2)]/60 px-2.5 py-1.5"
                          >
                            <span className="text-[var(--go-text-2)]">
                              {label} ·{' '}
                              <span className="text-[var(--go-text-3)]">
                                {new Date(item.createdAt).toLocaleDateString(locale)}
                              </span>
                            </span>
                            <span
                              className={[
                                'font-mono font-semibold tabular-nums',
                                net > 0
                                  ? 'text-[var(--go-badge-emerald-text)]'
                                  : net < 0
                                    ? 'text-[var(--go-badge-rose-text)]'
                                    : 'text-[var(--go-text-3)]',
                              ].join(' ')}
                            >
                              {net > 0 ? `+${net.toLocaleString(locale)}` : net.toLocaleString(locale)}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className="text-xs text-[var(--go-text-3)]">{t('account.noLedger')}</p>
                  )}
                </div>
              </div>
            )}

            {/* Tab 3: 管理员发码管理 */}
            {activeTab === 'admin' && user.role === 'admin' && (
              <div className="space-y-4">
                <form onSubmit={(e) => void handleGenerateCodes(e)} className="space-y-2.5 rounded-lg border border-[var(--go-line)] bg-[var(--go-surface-2)]/60 p-3">
                  <div className="flex gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => setAdminMode('batch')}
                      className={[
                        'rounded px-2.5 py-1 font-semibold',
                        adminMode === 'batch'
                          ? 'bg-[var(--go-accent)] text-[var(--go-accent-ink)]'
                          : 'bg-[var(--go-surface-1)] text-[var(--go-text-2)]',
                      ].join(' ')}
                    >
                      {t('account.adminBatch')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setAdminMode('custom')}
                      className={[
                        'rounded px-2.5 py-1 font-semibold',
                        adminMode === 'custom'
                          ? 'bg-[var(--go-accent)] text-[var(--go-accent-ink)]'
                          : 'bg-[var(--go-surface-1)] text-[var(--go-text-2)]',
                      ].join(' ')}
                    >
                      {t('account.adminCustom')}
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <label className="space-y-1">
                      <span className="text-[var(--go-text-3)]">{t('account.adminBatchName')}</span>
                      <input
                        type="text"
                        value={adminBatchName}
                        onChange={(e) => setAdminBatchName(e.target.value)}
                        className="go-input w-full rounded px-2 py-1.5"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[var(--go-text-3)]">{t('account.adminAmount')}</span>
                      <input
                        type="number"
                        min={1}
                        max={MAX_REDEMPTION_CREDIT_AMOUNT}
                        step={10}
                        value={adminAmount}
                        onChange={(e) => setAdminAmount(Number(e.target.value))}
                        className="go-input w-full rounded px-2 py-1.5"
                      />
                    </label>
                    <div className="col-span-2 flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] text-[var(--go-text-3)]">{t('account.adminPresets')}</span>
                      {ADMIN_CREDIT_AMOUNT_PRESETS.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setAdminAmount(preset)}
                          className={[
                            'rounded border px-2 py-0.5 text-[11px] font-medium tabular-nums transition',
                            adminAmount === preset
                              ? 'border-[var(--go-accent-border)] bg-[var(--go-accent-soft)] text-[var(--go-accent-text)]'
                              : 'border-[var(--go-line)] bg-[var(--go-surface-1)] text-[var(--go-text-2)] hover:border-[var(--go-accent-border)]',
                          ].join(' ')}
                        >
                          {preset.toLocaleString(locale)}
                        </button>
                      ))}
                    </div>
                    {adminMode === 'batch' ? (
                      <label className="space-y-1">
                        <span className="text-[var(--go-text-3)]">{t('account.adminCount')}</span>
                        <input
                          type="number"
                          min={1}
                          max={50}
                          value={adminCount}
                          onChange={(e) => setAdminCount(Number(e.target.value))}
                          className="go-input w-full rounded px-2 py-1.5"
                        />
                      </label>
                    ) : (
                      <>
                        <label className="space-y-1">
                          <span className="text-[var(--go-text-3)]">{t('account.adminCustomCode')}</span>
                          <input
                            type="text"
                            value={adminCustomCode}
                            onChange={(e) => setAdminCustomCode(e.target.value)}
                            placeholder={t('account.adminCustomPlaceholder')}
                            className="go-input w-full rounded px-2 py-1.5 font-mono uppercase"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-[var(--go-text-3)]">{t('account.adminMaxUse')}</span>
                          <input
                            type="number"
                            min={1}
                            max={100000}
                            value={adminMaxUse}
                            onChange={(e) => setAdminMaxUse(Number(e.target.value))}
                            className="go-input w-full rounded px-2 py-1.5"
                          />
                        </label>
                      </>
                    )}
                    <label className="space-y-1">
                      <span className="text-[var(--go-text-3)]">{t('account.adminTtlDays')}</span>
                      <input
                        type="number"
                        min={1}
                        value={adminTtlDays}
                        onChange={(e) => setAdminTtlDays(e.target.value)}
                        placeholder={t('account.adminForever')}
                        className="go-input w-full rounded px-2 py-1.5"
                      />
                    </label>
                  </div>

                  {adminError && (
                    <p role="alert" className="text-xs text-[var(--go-badge-rose-text)]">
                      {adminError}
                    </p>
                  )}

                  <Button type="submit" variant="primary" size="sm" disabled={adminBusy} className="w-full justify-center">
                    {adminBusy ? t('account.adminGenerating') : t('account.adminGenerate')}
                  </Button>
                </form>

                {generatedCodes.length > 0 && (
                  <div className="space-y-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 p-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[var(--go-badge-emerald-text)]">
                        {t('account.adminGeneratedHint')}
                      </span>
                      <Button variant="secondary" size="xs" onClick={() => void handleCopyGenerated()}>
                        <Copy className="h-3 w-3" />
                        <span>{copiedFlag ? t('account.adminCopied') : t('account.adminCopyAll')}</span>
                      </Button>
                    </div>
                    <pre className="max-h-28 overflow-y-auto rounded bg-black/25 p-2 font-mono text-[11px] text-[var(--go-text-1)] select-all">
                      {generatedCodes.join('\n')}
                    </pre>
                  </div>
                )}

                <div className="space-y-1.5">
                  <div className="go-font-display text-xs font-semibold text-[var(--go-text-2)]">
                    {t('account.adminList')}
                  </div>
                  <ul className="max-h-40 space-y-1 overflow-y-auto pr-1 text-xs">
                    {adminCodes.map((row) => (
                      <li
                        key={row.id}
                        className="flex items-center justify-between gap-2 rounded border border-[var(--go-line)] bg-[var(--go-surface-2)]/60 px-2.5 py-1.5"
                      >
                        <div className="min-w-0">
                          <span className="font-mono font-semibold text-[var(--go-text-1)]">
                            {row.codePrefix}…
                          </span>{' '}
                          <span className="text-[var(--go-text-3)]">
                            {t('account.adminRowMeta', {
                              batch: row.batchName,
                              amount: row.creditAmount.toLocaleString(locale),
                              used: row.redeemedCount,
                              max: row.maxRedemptions,
                            })}
                          </span>
                        </div>
                        {onToggleAdminCodeStatus && (
                          <button
                            type="button"
                            onClick={() =>
                              void onToggleAdminCodeStatus(
                                row.id,
                                row.status === 'active' ? 'disabled' : 'active',
                              )
                            }
                            className={[
                              'shrink-0 rounded px-2 py-0.5 text-[11px] font-semibold',
                              row.status === 'active'
                                ? 'bg-rose-500/15 text-[var(--go-badge-rose-text)]'
                                : 'bg-emerald-500/15 text-[var(--go-badge-emerald-text)]',
                            ].join(' ')}
                          >
                            {row.status === 'active' ? t('account.adminDisable') : t('account.adminEnable')}
                          </button>
                        )}
                      </li>
                    ))}
                    {adminCodes.length === 0 && (
                      <li className="text-[var(--go-text-3)]">{t('account.adminEmpty')}</li>
                    )}
                  </ul>
                </div>
              </div>
            )}

            {/* Tab 4: 管理员问题反馈处理清单 */}
            {activeTab === 'feedback' && user.role === 'admin' && adminFeedback && (
              <AdminFeedbackPanel feedback={adminFeedback} />
            )}
          </div>
        )}
      </div>
    </GameModalShell>
  );
};
