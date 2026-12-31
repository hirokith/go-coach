// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthUserProfile } from '../shared/account';
import { AI_CREDIT_COST, type CreditWalletSummary } from '../shared/credits';
import type { CloudSyncSnapshot } from '../shared/sync';
import { AccountModal } from '../src/components/AccountModal';
import { GuestImportModal } from '../src/components/GuestImportModal';
import {
  clearLocalAccountScopedData,
  useCloudSync,
} from '../src/hooks/useCloudSync';
import { useCredits } from '../src/hooks/useCredits';
import { saveLocalGameSnapshot } from '../src/core/gameRouter';
import { readStorageString, STORAGE_KEYS, writeStorageJson } from '../src/platform/storage';

const ADMIN_USER: AuthUserProfile = {
  id: 'u_admin',
  email: 'dickeylth@gmail.com',
  displayName: '站长',
  effectiveDisplayName: '站长',
  role: 'admin',
  canUseCloudAi: true,
  isUnlimitedAi: true,
  hasCustomAvatar: false,
  avatarUrl: null,
};

const NORMAL_USER: AuthUserProfile = {
  id: 'u_norm',
  email: 'player@qq.com',
  displayName: '小光',
  effectiveDisplayName: '小光',
  role: 'user',
  canUseCloudAi: true,
  isUnlimitedAi: false,
  hasCustomAvatar: false,
  avatarUrl: null,
};

const SAMPLE_WALLET: CreditWalletSummary = {
  grantBalance: 25,
  paidBalance: 10,
  reservedBalance: 2,
  availableBalance: 33,
  isUnlimited: false,
  pricing: { ...AI_CREDIT_COST },
  recentLedger: [
    {
      id: 'l_1',
      kind: 'redeem',
      deltaGrant: 30,
      deltaPaid: 0,
      deltaReserved: 0,
      balanceAfterAvailable: 35,
      refType: 'redeem_code',
      refId: 'rcd_1',
      meta: {},
      createdAt: Date.now(),
    },
    {
      id: 'l_2',
      kind: 'ai_settle',
      deltaGrant: -2,
      deltaPaid: 0,
      deltaReserved: -2,
      balanceAfterAvailable: 33,
      refType: 'coach_message',
      refId: 'msg_1',
      meta: {},
      createdAt: Date.now() - 1000,
    },
  ],
};

describe('GuestImportModal, AccountModal credits/admin tabs, useCredits, useCloudSync', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('renders GuestImportModal summary and handles confirm/skip actions', () => {
    const onConfirm = vi.fn();
    const onSkip = vi.fn();
    render(
      <GuestImportModal
        open
        summary={{ gameCount: 3, mistakeCount: 5, playedCount: 7, hasData: true }}
        accountEmail="player@qq.com"
        onConfirmImport={onConfirm}
        onSkip={onSkip}
      />,
    );
    expect(screen.getByText('发现本机游客记录')).toBeTruthy();
    expect(screen.getByText('player@qq.com')).toBeTruthy();
    expect(screen.getByText('3')).toBeTruthy();
    expect(screen.getByText('5')).toBeTruthy();
    expect(screen.getByText('7')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '导入并合并到当前账号' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '暂不导入，仅加载云端' }));
    expect(onSkip).toHaveBeenCalledTimes(1);
  });

  it('supports redeeming codes and viewing ledger in AccountModal credits tab', async () => {
    const onRedeemCode = vi.fn(async (code: string) => ({
      ok: true as const,
      creditAmount: 50,
      expiresAt: null,
      wallet: { ...SAMPLE_WALLET, availableBalance: 83 },
      code,
    }));
    const onRefreshWallet = vi.fn(async () => {});

    render(
      <AccountModal
        open
        initialTab="credits"
        user={NORMAL_USER}
        authEnabled
        turnstileSiteKey={null}
        onClose={() => {}}
        onSendOtp={async () => ({
          ok: true,
          email: NORMAL_USER.email ?? '',
          expiresInSec: 600,
          cooldownSec: 60,
          provider: 'resend',
        })}
        onVerifyOtp={async () => ({ ok: true, isNewUser: false, user: NORMAL_USER })}
        onLogout={async () => {}}
        onUpdateDisplayName={async () => NORMAL_USER}
        onUploadAvatar={async () => NORMAL_USER}
        onResetAvatar={async () => NORMAL_USER}
        wallet={SAMPLE_WALLET}
        onRefreshWallet={onRefreshWallet}
        onRedeemCode={onRedeemCode}
      />,
    );

    await waitFor(() => expect(onRefreshWallet).toHaveBeenCalledTimes(1));
    expect(screen.getByText('33')).toBeTruthy();
    expect(screen.getByText(/兑换码/)).toBeTruthy();
    expect(screen.getByText(/AI 讲评/)).toBeTruthy();

    const input = screen.getByPlaceholderText(/GO-ABCD-EFGH/);
    fireEvent.change(input, { target: { value: 'GO-TEST-1234' } });
    fireEvent.click(screen.getByRole('button', { name: /兑换/ }));

    await waitFor(() => expect(onRedeemCode).toHaveBeenCalledWith('GO-TEST-1234'));
    await waitFor(() => expect(screen.getByText(/兑换成功/)).toBeTruthy());
  });

  it('supports batch/custom generation and toggling status in AccountModal admin tab', async () => {
    const onLoadAdminCodes = vi.fn(async () => {});
    const onCreateAdminCodes = vi.fn(async () => ({
      ok: true as const,
      codes: ['GO-ABCD-EFGH'],
      rows: [],
    }));
    const onToggleAdminCodeStatus = vi.fn(async () => {});

    render(
      <AccountModal
        open
        initialTab="admin"
        user={ADMIN_USER}
        authEnabled
        turnstileSiteKey={null}
        onClose={() => {}}
        onSendOtp={async () => ({
          ok: true,
          email: ADMIN_USER.email ?? '',
          expiresInSec: 600,
          cooldownSec: 60,
          provider: 'resend',
        })}
        onVerifyOtp={async () => ({ ok: true, isNewUser: false, user: ADMIN_USER })}
        onLogout={async () => {}}
        onUpdateDisplayName={async () => ADMIN_USER}
        onUploadAvatar={async () => ADMIN_USER}
        onResetAvatar={async () => ADMIN_USER}
        adminCodes={[
          {
            id: 'rcd_1',
            codePrefix: 'GOAB',
            batchName: 'beta',
            creditAmount: 50,
            grantTtlDays: 30,
            maxRedemptions: 1,
            redeemedCount: 0,
            startsAt: null,
            expiresAt: null,
            status: 'active',
            createdAt: Date.now(),
          },
        ]}
        onLoadAdminCodes={onLoadAdminCodes}
        onCreateAdminCodes={onCreateAdminCodes}
        onToggleAdminCodeStatus={onToggleAdminCodeStatus}
      />,
    );

    await waitFor(() => expect(onLoadAdminCodes).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: '3,000' }));
    fireEvent.click(screen.getByRole('button', { name: /生成兑换码/ }));
    await waitFor(() => expect(onCreateAdminCodes).toHaveBeenCalledTimes(1));
    expect(onCreateAdminCodes).toHaveBeenCalledWith(
      expect.objectContaining({ creditAmount: 3000 }),
    );
    expect(screen.getByText('GO-ABCD-EFGH')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '停用' }));
    await waitFor(() => expect(onToggleAdminCodeStatus).toHaveBeenCalledWith('rcd_1', 'disabled'));
  });

  it('manages wallet, redeem, realtime updates, and admin CRUD in useCredits', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/credits/wallet')) {
        return Response.json({ ok: true, wallet: SAMPLE_WALLET });
      }
      if (url.endsWith('/api/credits/redeem')) {
        return Response.json({
          ok: true,
          creditAmount: 20,
          expiresAt: null,
          wallet: { ...SAMPLE_WALLET, availableBalance: 53 },
        });
      }
      if (url.endsWith('/api/admin/redemption-codes') && init?.method === 'GET') {
        return Response.json({ ok: true, rows: [] });
      }
      if (url.endsWith('/api/admin/redemption-codes') && init?.method === 'POST') {
        return Response.json({
          ok: true,
          codes: ['PROMO2026'],
          rows: [
            {
              id: 'rcd_new',
              codePrefix: 'PROM',
              batchName: 'promo',
              creditAmount: 20,
              grantTtlDays: null,
              maxRedemptions: 10,
              redeemedCount: 0,
              startsAt: null,
              expiresAt: null,
              status: 'active',
              createdAt: Date.now(),
            },
          ],
        });
      }
      if (url.includes('/api/admin/redemption-codes/rcd_new') && init?.method === 'PATCH') {
        return Response.json({ ok: true, status: 'disabled' });
      }
      return Response.json({ error: 'unexpected' }, { status: 400 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(() => useCredits('u_admin', true));
    await waitFor(() => expect(result.current.wallet?.availableBalance).toBe(33));

    await act(async () => {
      result.current.applyRealtimeBalance(31, false);
    });
    expect(result.current.wallet?.availableBalance).toBe(31);

    await act(async () => {
      await result.current.redeemCode('PROMO2026');
    });
    expect(result.current.wallet?.availableBalance).toBe(53);

    await act(async () => {
      await result.current.createAdminCodes({
        mode: 'custom',
        customCode: 'PROMO2026',
        batchName: 'promo',
        creditAmount: 20,
        maxRedemptions: 10,
      });
    });
    expect(result.current.adminCodes).toHaveLength(1);

    await act(async () => {
      await result.current.toggleAdminCodeStatus('rcd_new', 'disabled');
    });
    expect(result.current.adminCodes[0]?.status).toBe('disabled');
  });

  it('prompts guest import confirmation when local owner differs, supports confirm & skip, and clears local cache', async () => {
    // 准备本机未归属游客对局
    writeStorageJson(STORAGE_KEYS.recentGames, [
      {
        gameId: 'guest_g1',
        title: '游客测试局',
        kyu: 15,
        playerColor: 'black',
        opponentMode: 'ai',
        moveCount: 5,
        updatedAt: 1000,
      },
    ]);
    saveLocalGameSnapshot('guest_g1', {
      sgf: '(;GM[1]FF[4]SZ[19];B[pd])',
      playerColor: 'black',
      opponentMode: 'ai',
      studyMode: false,
      updatedAt: 1000,
    });

    const cloudSnap: CloudSyncSnapshot = {
      hasCloudData: true,
      serverTime: 2000,
      profile: {
        profile: { currentKyu: 10, wins: 5, losses: 2, streak: 1, bestKyu: 10, mistakeTagCounts: {} },
        updatedAt: 2000,
      },
      prefs: null,
      games: [
        {
          gameId: 'cloud_g1',
          entry: {
            gameId: 'cloud_g1',
            title: '云端局',
            kyu: 10,
            playerColor: 'white',
            opponentMode: 'ai',
            studyMode: false,
            moveCount: 12,
            updatedAt: 2000,
          },
          snapshot: {
            sgf: '(;GM[1]FF[4]SZ[19];B[dd];W[pd])',
            playerColor: 'white',
            opponentMode: 'ai',
            studyMode: false,
            cursorDepth: 2,
            updatedAt: 2000,
          },
          updatedAt: 2000,
        },
      ],
      deletedGameIds: [],
      mistakes: [],
      deletedMistakeIds: [],
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/me/sync/state')) return Response.json(cloudSnap);
      if (url.endsWith('/api/me/sync/push')) return Response.json(cloudSnap);
      return Response.json({}, { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const onApply = vi.fn();
    const { result, rerender } = renderHook(
      ({ userId }: { userId: string | null }) =>
        useCloudSync({
          userId,
          authEnabled: true,
          profile: { currentKyu: 15, wins: 0, losses: 0, streak: 0, bestKyu: null, mistakeTagCounts: {} },
          recentGames: [],
          mistakes: [],
          prefs: {
            themeMode: 'night',
            soundEnabled: true,
            boardPerspective: 'tilt',
            showMoveNumbers: false,
          },
          onApplyCloudSnapshot: onApply,
        }),
      { initialProps: { userId: 'u_1' as string | null } },
    );

    await waitFor(() => expect(result.current.pendingGuestImport?.gameCount).toBe(1));
    expect(onApply).not.toHaveBeenCalled();

    // 选择跳过：清空本机游客记录，仅加载云端
    act(() => {
      result.current.skipGuestImport();
    });
    expect(result.current.pendingGuestImport).toBeNull();
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(readStorageString(STORAGE_KEYS.localDataOwner, '')).toBe('u_1');
    expect(window.localStorage.getItem(`${STORAGE_KEYS.gameSgfPrefix}guest_g1`)).toBeNull();
    expect(window.localStorage.getItem(`${STORAGE_KEYS.gameSgfPrefix}cloud_g1`)).toContain('B[dd]');

    // 切到另一账号前，再造一条游客数据并验证 confirmGuestImport
    clearLocalAccountScopedData();
    expect(window.localStorage.getItem(STORAGE_KEYS.recentGames)).toBeNull();

    writeStorageJson(STORAGE_KEYS.recentGames, [
      {
        gameId: 'guest_g2',
        title: '游客二局',
        kyu: 15,
        playerColor: 'black',
        opponentMode: 'ai',
        moveCount: 2,
        updatedAt: 3000,
      },
    ]);
    rerender({ userId: 'u_2' });
    await waitFor(() => expect(result.current.pendingGuestImport?.gameCount).toBe(1));
    await act(async () => {
      await result.current.confirmGuestImport();
    });
    expect(result.current.pendingGuestImport).toBeNull();
    expect(result.current.status).toBe('synced');
    expect(readStorageString(STORAGE_KEYS.localDataOwner, '')).toBe('u_2');
  });
});
