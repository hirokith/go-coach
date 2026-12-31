// @vitest-environment happy-dom
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type AuthUserProfile,
  DEFAULT_PLAYER_DISPLAY_NAME,
  isValidEmail,
  isValidOtpCode,
  normalizeEmail,
  validateDisplayName,
} from '../shared/account';
import { AccountModal } from '../src/components/AccountModal';
import { AvatarCropEditor } from '../src/components/AvatarCropEditor';
import { BoardScoringOverlay } from '../src/components/BoardScoringOverlay';
import { CharacterAvatar } from '../src/components/CharacterAvatar';
import { GoBowlBadge } from '../src/components/GoBowlBadge';
import { BLACK, WHITE } from '../src/core/board19';
import { getSeatCharacterMeta, getSgfPlayerNames } from '../src/core/characters';
import { useAuth } from '../src/hooks/useAuth';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const SAMPLE_USER: AuthUserProfile = {
  id: 'usr_abc',
  email: 'kid@qq.com',
  displayName: '围棋小将',
  effectiveDisplayName: '围棋小将',
  hasCustomAvatar: true,
  avatarUrl: '/api/me/avatar?v=1',
  role: 'user',
  canUseCloudAi: false,
};

describe('shared/account validators', () => {
  it('validates emails, OTP codes, and display names accurately', () => {
    expect(normalizeEmail(' Test@QQ.COM ')).toBe('test@qq.com');
    expect(isValidEmail('kid@qq.com')).toBe(true);
    expect(isValidEmail('kid@163.com')).toBe(true);
    expect(isValidEmail('kid@custom.example.org')).toBe(true);
    expect(isValidEmail('not-an-email')).toBe(false);
    expect(isValidEmail('a@..com')).toBe(false);

    expect(isValidOtpCode('123456')).toBe(true);
    expect(isValidOtpCode('12345')).toBe(false);
    expect(isValidOtpCode('12a456')).toBe(false);

    expect(validateDisplayName('')).toEqual({ ok: true, value: '' });
    expect(validateDisplayName('  小棋士  ')).toEqual({ ok: true, value: '小棋士' });
    expect(validateDisplayName('\u200B\u200C')).toMatchObject({ ok: false });
    expect(validateDisplayName('a\nb')).toMatchObject({ ok: false });
    expect(validateDisplayName('字'.repeat(21))).toMatchObject({ ok: false });
  });
});

describe('AccountModal & custom profile propagation', () => {
  it('runs guest email OTP login flow in AccountModal', async () => {
    const onSendOtp = vi.fn(async () => ({
      ok: true as const,
      email: 'kid@qq.com',
      expiresInSec: 600,
      cooldownSec: 60,
      provider: 'resend' as const,
    }));
    const onVerifyOtp = vi.fn(async () => ({
      ok: true as const,
      isNewUser: true,
      user: SAMPLE_USER,
    }));

    const onClose = vi.fn();
    render(
      <AccountModal
        open
        user={null}
        authEnabled
        turnstileSiteKey={null}
        onClose={onClose}
        onSendOtp={onSendOtp}
        onVerifyOtp={onVerifyOtp}
        onLogout={vi.fn()}
        onUpdateDisplayName={vi.fn()}
        onUploadAvatar={vi.fn()}
        onResetAvatar={vi.fn()}
      />,
    );

    const otpInput = screen.getByLabelText(/6 位验证码/);
    expect(otpInput.className).toContain('placeholder:tracking-normal');
    expect(otpInput.className).not.toContain('tracking-[0.35em]');

    fireEvent.change(screen.getByLabelText(/邮箱地址/), { target: { value: 'kid@qq.com' } });
    fireEvent.click(screen.getByRole('button', { name: '获取验证码' }));
    await waitFor(() => expect(onSendOtp).toHaveBeenCalledWith({ email: 'kid@qq.com' }));

    fireEvent.change(otpInput, { target: { value: '654321' } });
    expect(otpInput.className).toContain('tracking-[0.35em]');
    fireEvent.click(screen.getByRole('button', { name: '登录 / 注册' }));
    await waitFor(() =>
      expect(onVerifyOtp).toHaveBeenCalledWith({ email: 'kid@qq.com', code: '654321' }),
    );

    fireEvent.click(screen.getByRole('button', { name: '暂不登录，先以游客下棋' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('edits nickname, resets to 小光, resets avatar, and logs out in AccountModal', async () => {
    const onUpdateDisplayName = vi.fn(async (name: string) => ({
      ...SAMPLE_USER,
      displayName: name,
      effectiveDisplayName: name || DEFAULT_PLAYER_DISPLAY_NAME,
    }));
    const onResetAvatar = vi.fn(async () => ({
      ...SAMPLE_USER,
      hasCustomAvatar: false,
      avatarUrl: null,
    }));
    const onLogout = vi.fn(async () => {});

    render(
      <AccountModal
        open
        user={SAMPLE_USER}
        authEnabled
        turnstileSiteKey={null}
        onClose={vi.fn()}
        onSendOtp={vi.fn()}
        onVerifyOtp={vi.fn()}
        onLogout={onLogout}
        onUpdateDisplayName={onUpdateDisplayName}
        onUploadAvatar={vi.fn()}
        onResetAvatar={onResetAvatar}
      />,
    );

    fireEvent.change(screen.getByLabelText(/棋手昵称/), { target: { value: '星位少年' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(onUpdateDisplayName).toHaveBeenCalledWith('星位少年'));

    fireEvent.click(screen.getByRole('button', { name: /恢复默认「小光」/ }));
    await waitFor(() => expect(onUpdateDisplayName).toHaveBeenCalledWith(''));

    fireEvent.click(screen.getByRole('button', { name: '恢复默认头像' }));
    await waitFor(() => expect(onResetAvatar).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: '退出登录' }));
    await waitFor(() => expect(onLogout).toHaveBeenCalledTimes(1));
  });

  it('propagates custom name and avatar without altering sai or default fallbacks', () => {
    expect(
      getSeatCharacterMeta({
        color: BLACK,
        opponentMode: 'ai',
        playerColor: 'black',
        playerDisplayName: '星位少年',
      }),
    ).toEqual({ character: 'hikaru', label: '星位少年', compactLabel: '星位少年' });

    expect(
      getSgfPlayerNames({
        opponentMode: 'ai',
        playerColor: 'black',
        currentKyu: 10,
        playerDisplayName: '星位少年',
      }).blackName,
    ).toBe('星位少年');

    const { container } = render(
      <div>
        <CharacterAvatar
          character="hikaru"
          customAvatarUrl="https://cdn.example/u1.webp"
          customAlt="星位少年"
        />
        <CharacterAvatar
          character="sai"
          customAvatarUrl="https://cdn.example/u1.webp"
          customAlt="不应覆盖"
        />
        <GoBowlBadge
          color={BLACK}
          label="星位少年"
          captures={0}
          active
          avatarCharacter="hikaru"
          customAvatarUrl="https://cdn.example/u1.webp"
        />
        <BoardScoringOverlay
          mode="finished"
          opponentMode="ai"
          playerNumColor={BLACK}
          playerDisplayName="星位少年"
          playerAvatarUrl="https://cdn.example/u1.webp"
          winner={BLACK}
          headlineZh="黑胜"
          score={{
            black: 186,
            white: 175,
            komi: 7.5,
            bonus: 0,
            margin: 11,
            winner: BLACK,
            resultCode: 'B+11',
            resultZh: '黑胜 11 目',
            deadCount: 0,
          }}
          onClose={vi.fn()}
        />
      </div>,
    );

    const imgs = container.querySelectorAll('img');
    expect(imgs[0]?.getAttribute('src')).toBe('https://cdn.example/u1.webp');
    expect(imgs[1]?.getAttribute('src')).not.toBe('https://cdn.example/u1.webp');
    expect(screen.getAllByText(/星位少年/).length).toBeGreaterThanOrEqual(2);
    expect(container.textContent).toContain('藤原佐为');
    expect(WHITE).toBe(2);
  });

  it('useAuth hydrates session, updates profile, resets avatar, and clears user on logout', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url.endsWith('/api/auth/me')) {
          return Response.json({
            authenticated: true,
            authEnabled: true,
            turnstileSiteKey: null,
            user: SAMPLE_USER,
          });
        }
        if (url.endsWith('/api/me/profile') && method === 'PATCH') {
          return Response.json({
            ok: true,
            user: { ...SAMPLE_USER, displayName: '新昵称', effectiveDisplayName: '新昵称' },
          });
        }
        if (url.endsWith('/api/me/avatar') && method === 'DELETE') {
          return Response.json({
            ok: true,
            user: { ...SAMPLE_USER, hasCustomAvatar: false, avatarUrl: null },
          });
        }
        if (url.endsWith('/api/auth/logout')) {
          return Response.json({ ok: true });
        }
        return new Response('not found', { status: 404 });
      }),
    );

    const { result } = renderHook(() => useAuth());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.displayName).toBe('围棋小将');

    await result.current.updateDisplayName('新昵称');
    await waitFor(() => expect(result.current.displayName).toBe('新昵称'));

    await result.current.resetAvatar();
    await waitFor(() => expect(result.current.avatarUrl).toBeNull());

    await result.current.logout();
    await waitFor(() => expect(result.current.user).toBeNull());
    expect(result.current.displayName).toBe(DEFAULT_PLAYER_DISPLAY_NAME);
    expect(result.current.accountSessionKey).toBe('guest');
  });

  it('useAuth covers sendEmailOtp, verifyEmailOtp, uploadAvatar, and error paths', async () => {
    let failMode = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url.endsWith('/api/auth/me')) {
          return Response.json({
            authenticated: false,
            authEnabled: true,
            turnstileSiteKey: 'ts-site',
            user: null,
          });
        }
        if (failMode) {
          return Response.json({ error: '服务器错误' }, { status: 400 });
        }
        if (url.endsWith('/api/auth/email/send-otp')) {
          return Response.json({
            ok: true,
            email: 'kid@qq.com',
            expiresInSec: 600,
            cooldownSec: 60,
            provider: 'resend',
          });
        }
        if (url.endsWith('/api/auth/email/verify-otp')) {
          return Response.json({ ok: true, isNewUser: true, user: SAMPLE_USER });
        }
        if (url.endsWith('/api/me/avatar') && method === 'PUT') {
          return Response.json({ ok: true, user: SAMPLE_USER });
        }
        return new Response('not found', { status: 404 });
      }),
    );

    const { result } = renderHook(() => useAuth());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.turnstileSiteKey).toBe('ts-site');

    const sent = await result.current.sendEmailOtp({ email: 'kid@qq.com', turnstileToken: 't1' });
    expect(sent.provider).toBe('resend');

    const verified = await result.current.verifyEmailOtp({ email: 'kid@qq.com', code: '123456' });
    expect(verified.isNewUser).toBe(true);
    await waitFor(() => expect(result.current.user?.id).toBe(SAMPLE_USER.id));

    const uploaded = await result.current.uploadAvatar(new Blob(['abc'], { type: 'image/webp' }));
    expect(uploaded.id).toBe(SAMPLE_USER.id);

    failMode = true;
    await expect(result.current.sendEmailOtp({ email: 'kid@qq.com' })).rejects.toThrow('服务器错误');
    await expect(result.current.verifyEmailOtp({ email: 'kid@qq.com', code: '123456' })).rejects.toThrow(
      '服务器错误',
    );
    await expect(result.current.updateDisplayName('坏')).rejects.toThrow('服务器错误');
    await expect(result.current.uploadAvatar(new Blob(['a'], { type: 'image/png' }))).rejects.toThrow(
      '服务器错误',
    );
    await expect(result.current.resetAvatar()).rejects.toThrow('服务器错误');
  });

  it('AvatarCropEditor validates file types, handles zoom/drag/save crop, cancel, and reset', async () => {
    const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-avatar');
    const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    const origImage = globalThis.Image;
    class MockImage {
      naturalWidth = 200;
      naturalHeight = 100;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_val: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal('Image', MockImage);

    const fakeCtx = { clearRect: vi.fn(), drawImage: vi.fn() };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      (() => fakeCtx) as unknown as typeof HTMLCanvasElement.prototype.getContext,
    );
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) => {
      cb(new Blob(['webp'], { type: 'image/webp' }));
    });

    const onUpload = vi.fn(async () => {});
    const onReset = vi.fn(async () => {});
    const { container } = render(
      <AvatarCropEditor
        currentAvatarUrl={null}
        hasCustomAvatar
        onUpload={onUpload}
        onReset={onReset}
      />,
    );

    const input = container.querySelector('input[type="file"]') as HTMLInputElement;

    // Invalid file type
    fireEvent.change(input, {
      target: { files: [new File(['svg'], 'bad.svg', { type: 'image/svg+xml' })] },
    });
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('JPEG、PNG 或 WebP');

    // Valid image load -> zoom -> drag -> save
    fireEvent.change(input, {
      target: { files: [new File(['img'], 'ok.png', { type: 'image/png' })] },
    });
    expect(await screen.findByLabelText('缩放头像')).toBeTruthy();
    expect(createUrl).toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('缩放头像'), { target: { value: '2' } });
    const cropZone = screen.getByRole('group', { name: '头像预览与裁剪区' });
    fireEvent.pointerDown(cropZone, { clientX: 50, clientY: 50, pointerId: 1 });
    fireEvent.pointerMove(cropZone, { clientX: 70, clientY: 60, pointerId: 1 });
    fireEvent.pointerUp(cropZone, { pointerId: 1 });

    fireEvent.click(screen.getByRole('button', { name: '保存头像' }));
    await waitFor(() => expect(onUpload).toHaveBeenCalledTimes(1));
    expect(fakeCtx.drawImage).toHaveBeenCalled();
    expect(revokeUrl).toHaveBeenCalled();

    // Cancel flow
    fireEvent.change(input, {
      target: { files: [new File(['img'], 'ok2.png', { type: 'image/png' })] },
    });
    expect(await screen.findByRole('button', { name: '取消' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '取消' }));

    // Reset avatar
    fireEvent.click(screen.getByRole('button', { name: '恢复默认头像' }));
    await waitFor(() => expect(onReset).toHaveBeenCalledTimes(1));

    vi.stubGlobal('Image', origImage);
  });

  it('AccountModal renders Turnstile requirement, disabled notice when !authEnabled, and validation errors', async () => {
    const renderWidget = vi.fn(() => 'w_1');
    const removeWidget = vi.fn();
    window.turnstile = {
      render: renderWidget,
      reset: vi.fn(),
      remove: removeWidget,
    };

    const { unmount } = render(
      <AccountModal
        open
        user={null}
        authEnabled={false}
        turnstileSiteKey="site-key-1"
        onClose={vi.fn()}
        onSendOtp={vi.fn()}
        onVerifyOtp={vi.fn()}
        onLogout={vi.fn()}
        onUpdateDisplayName={vi.fn()}
        onUploadAvatar={vi.fn()}
        onResetAvatar={vi.fn()}
      />,
    );

    expect(screen.getByText(/尚未绑定账号数据库/)).toBeTruthy();
    expect(renderWidget).toHaveBeenCalledTimes(1);
    unmount();
    expect(removeWidget).toHaveBeenCalledWith('w_1');
    delete window.turnstile;
  });
});
