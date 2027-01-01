// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthUserProfile } from '../shared/account';
import { AI_CREDIT_COST, type CreditWalletSummary } from '../shared/credits';
import type { CloudSyncSnapshot } from '../shared/sync';
import { AccountModal } from '../src/components/AccountModal';
import { BoardScoringOverlay } from '../src/components/BoardScoringOverlay';
import { GoBowlBadge } from '../src/components/GoBowlBadge';
import { GuestImportModal } from '../src/components/GuestImportModal';
import { setUserLocale } from '../src/i18n';
import {
  clearLocalAccountScopedData,
  shouldAutoSyncBoardToSession,
  useCloudSync,
} from '../src/hooks/useCloudSync';
import { useAuth } from '../src/hooks/useAuth';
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

  it('pushes only dirty field groups and preserves modification timestamps across retries', async () => {
    const pushBodies: Array<Record<string, unknown>> = [];
    let pushCall = 0;

    const initialCloud: CloudSyncSnapshot = {
      hasCloudData: true,
      serverTime: 1000,
      profile: {
        profile: { currentKyu: 15, wins: 2, losses: 1, streak: 1, bestKyu: 14, mistakeTagCounts: {} },
        updatedAt: 1000,
      },
      prefs: {
        themeMode: 'night',
        soundEnabled: true,
        boardPerspective: 'tilt',
        showMoveNumbers: false,
        updatedAt: 1000,
      },
      games: [],
      deletedGameIds: [],
      mistakes: [],
      deletedMistakeIds: [],
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/me/sync/state')) return Response.json(initialCloud);
        if (url.endsWith('/api/me/sync/push')) {
          pushCall += 1;
          pushBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
          if (pushCall === 1) {
            return Response.json({ error: 'temporary outage' }, { status: 500 });
          }
          return Response.json({ ...initialCloud, serverTime: 5000 });
        }
        return Response.json({}, { status: 404 });
      }),
    );

    const baseProfile = {
      currentKyu: 15,
      wins: 2,
      losses: 1,
      streak: 1,
      bestKyu: 14,
      mistakeTagCounts: {},
    };
    const { result, rerender } = renderHook(
      ({ soundEnabled }: { soundEnabled: boolean }) =>
        useCloudSync({
          userId: 'u_prefs_only',
          authEnabled: true,
          profile: baseProfile,
          recentGames: [],
          mistakes: [],
          prefs: {
            themeMode: 'night',
            soundEnabled,
            boardPerspective: 'tilt',
            showMoveNumbers: false,
          },
          onApplyCloudSnapshot: () => {},
        }),
      { initialProps: { soundEnabled: true } },
    );

    await waitFor(() => expect(result.current.status).toBe('synced'));

    // 仅修改音效偏好：首次推送失败，检查未携带 profile/games/mistakes
    rerender({ soundEnabled: false });
    await act(async () => {
      await result.current.pushNow();
    });
    expect(result.current.status).toBe('error');
    expect(pushBodies).toHaveLength(1);
    expect(pushBodies[0]?.profile).toBeUndefined();
    expect(pushBodies[0]?.games).toBeUndefined();
    expect(pushBodies[0]?.mistakes).toBeUndefined();
    const firstTs = (pushBodies[0]?.prefs as { updatedAt: number } | undefined)?.updatedAt ?? 0;
    expect(firstTs).toBeGreaterThan(0);

    // 延迟后重试：updatedAt 必须保持首次修改时间不变，仍不上传未变更的 profile
    await new Promise((r) => setTimeout(r, 25));
    await act(async () => {
      await result.current.pushNow();
    });
    expect(result.current.status).toBe('synced');
    expect(pushBodies).toHaveLength(2);
    expect(pushBodies[1]?.profile).toBeUndefined();
    expect((pushBodies[1]?.prefs as { updatedAt: number } | undefined)?.updatedAt).toBe(firstTs);
  });

  it('isolates foreign account local cache and resets memory state instead of prompting guest import', async () => {
    window.localStorage.setItem(STORAGE_KEYS.localDataOwner, 'u_alice');
    writeStorageJson(STORAGE_KEYS.recentGames, [
      {
        gameId: 'alice_g1',
        title: 'Alice 对局',
        kyu: 5,
        playerColor: 'black',
        opponentMode: 'ai',
        moveCount: 30,
        updatedAt: 9000,
      },
    ]);
    saveLocalGameSnapshot('alice_g1', {
      sgf: '(;GM[1]FF[4]SZ[19];B[pd];W[dd])',
      playerColor: 'black',
      opponentMode: 'ai',
      studyMode: false,
      updatedAt: 9000,
    });
    writeStorageJson(STORAGE_KEYS.playerProfile, {
      currentKyu: 5,
      wins: 20,
      losses: 3,
      streak: 5,
      bestKyu: 5,
      mistakeTagCounts: {},
    });

    const pushSpy = vi.fn();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/me/sync/state')) {
          return Response.json({
            hasCloudData: false,
            serverTime: 10000,
            profile: null,
            prefs: null,
            games: [],
            deletedGameIds: [],
            mistakes: [],
            deletedMistakeIds: [],
          } satisfies CloudSyncSnapshot);
        }
        if (url.endsWith('/api/me/sync/push')) {
          pushSpy();
          return Response.json({});
        }
        return Response.json({}, { status: 404 });
      }),
    );

    const onApply = vi.fn();
    const { result } = renderHook(() =>
      useCloudSync({
        userId: 'u_bob',
        authEnabled: true,
        profile: { currentKyu: 5, wins: 20, losses: 3, streak: 5, bestKyu: 5, mistakeTagCounts: {} },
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
    );

    await waitFor(() => expect(result.current.status).toBe('synced'));
    expect(result.current.pendingGuestImport).toBeNull();
    expect(pushSpy).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(`${STORAGE_KEYS.gameSgfPrefix}alice_g1`)).toBeNull();
    expect(window.localStorage.getItem(STORAGE_KEYS.recentGames)).toBeNull();
    expect(readStorageString(STORAGE_KEYS.localDataOwner, '')).toBe('u_bob');
    expect(onApply).toHaveBeenCalledWith({
      profile: expect.objectContaining({ currentKyu: 15, wins: 0, losses: 0 }),
      recentGames: [],
      mistakes: [],
      resetBoardContext: true,
    });
  });

  it('resets missing profile and board context when switching to account with cloud prefs only', async () => {
    window.localStorage.setItem(STORAGE_KEYS.localDataOwner, 'u_alice');
    writeStorageJson(STORAGE_KEYS.playerProfile, {
      currentKyu: 5,
      wins: 20,
      losses: 3,
      streak: 5,
      bestKyu: 5,
      mistakeTagCounts: {},
    });
    writeStorageJson(STORAGE_KEYS.recentGames, [
      {
        gameId: 'alice_g2',
        title: 'Alice 棋局',
        kyu: 5,
        playerColor: 'black',
        opponentMode: 'ai',
        moveCount: 15,
        updatedAt: 9000,
      },
    ]);

    const pushBodies: Array<Record<string, unknown>> = [];
    const bobCloudPrefsOnly: CloudSyncSnapshot = {
      hasCloudData: true,
      serverTime: 12000,
      profile: null,
      prefs: {
        themeMode: 'day',
        soundEnabled: false,
        boardPerspective: 'pedestal',
        showMoveNumbers: true,
        updatedAt: 11000,
      },
      games: [],
      deletedGameIds: [],
      mistakes: [],
      deletedMistakeIds: [],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/me/sync/state')) return Response.json(bobCloudPrefsOnly);
        if (url.endsWith('/api/me/sync/push')) {
          pushBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
          return Response.json(bobCloudPrefsOnly);
        }
        return Response.json({}, { status: 404 });
      }),
    );

    const onApply = vi.fn();
    const { result, rerender } = renderHook(
      ({
        profile,
        prefs,
      }: {
        profile: {
          currentKyu: number;
          wins: number;
          losses: number;
          streak: number;
          bestKyu: number | null;
          mistakeTagCounts: Record<string, number>;
        };
        prefs: {
          themeMode: 'night' | 'day';
          soundEnabled: boolean;
          boardPerspective: 'pedestal' | 'tilt';
          showMoveNumbers: boolean;
        };
      }) =>
        useCloudSync({
          userId: 'u_bob',
          authEnabled: true,
          profile,
          recentGames: [],
          mistakes: [],
          prefs,
          onApplyCloudSnapshot: onApply,
        }),
      {
        initialProps: {
          profile: {
            currentKyu: 5,
            wins: 20,
            losses: 3,
            streak: 5,
            bestKyu: 5 as number | null,
            mistakeTagCounts: {} as Record<string, number>,
          },
          prefs: {
            themeMode: 'night',
            soundEnabled: true,
            boardPerspective: 'tilt',
            showMoveNumbers: false,
          },
        },
      },
    );

    await waitFor(() => expect(result.current.syncedUserId).toBe('u_bob'));
    expect(result.current.pendingGuestImport).toBeNull();
    expect(onApply).toHaveBeenCalledWith({
      profile: expect.objectContaining({ currentKyu: 15, wins: 0, losses: 0 }),
      recentGames: [],
      mistakes: [],
      prefs: bobCloudPrefsOnly.prefs,
      resetBoardContext: true,
    });
    expect(window.localStorage.getItem(STORAGE_KEYS.localDataOwner)).toBe('u_bob');

    // 应用重置后的默认档案与云端偏好后，pushNow 不应认为任何字段为脏，更不会回写 Alice 的旧战绩
    rerender({
      profile: { currentKyu: 15, wins: 0, losses: 0, streak: 0, bestKyu: null, mistakeTagCounts: {} },
      prefs: {
        themeMode: 'day',
        soundEnabled: false,
        boardPerspective: 'pedestal',
        showMoveNumbers: true,
      },
    });
    await act(async () => {
      await result.current.pushNow();
    });
    expect(pushBodies).toHaveLength(0);
  });

  it('gates auto-syncing board to session until auth loading and ownership are confirmed and resets board on skip', async () => {
    expect(
      shouldAutoSyncBoardToSession({
        authLoading: true,
        authEnabled: false,
        userId: null,
        syncedUserId: null,
        localDataOwner: '',
      }),
    ).toBe(false);
    expect(
      shouldAutoSyncBoardToSession({
        authLoading: true,
        authEnabled: true,
        userId: 'u_bob',
        syncedUserId: 'u_bob',
        localDataOwner: 'u_bob',
      }),
    ).toBe(false);
    expect(
      shouldAutoSyncBoardToSession({
        authLoading: false,
        authEnabled: true,
        userId: 'u_bob',
        syncedUserId: null,
        localDataOwner: '',
      }),
    ).toBe(false);
    expect(
      shouldAutoSyncBoardToSession({
        authLoading: false,
        authEnabled: true,
        userId: 'u_bob',
        syncedUserId: 'u_bob',
        localDataOwner: 'u_alice',
      }),
    ).toBe(false);
    expect(
      shouldAutoSyncBoardToSession({
        authLoading: false,
        authEnabled: true,
        userId: 'u_bob',
        syncedUserId: 'u_bob',
        localDataOwner: 'u_bob',
      }),
    ).toBe(true);
    expect(
      shouldAutoSyncBoardToSession({
        authLoading: false,
        authEnabled: true,
        userId: null,
        syncedUserId: null,
        localDataOwner: '',
      }),
    ).toBe(true);

    writeStorageJson(STORAGE_KEYS.recentGames, [
      {
        gameId: 'guest_g9',
        title: '游客待确认局',
        kyu: 15,
        playerColor: 'black',
        opponentMode: 'ai',
        moveCount: 3,
        updatedAt: 1000,
      },
    ]);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          hasCloudData: false,
          serverTime: 2000,
          profile: null,
          prefs: null,
          games: [],
          deletedGameIds: [],
          mistakes: [],
          deletedMistakeIds: [],
        } satisfies CloudSyncSnapshot),
      ),
    );
    const onApply = vi.fn();
    const { result } = renderHook(() =>
      useCloudSync({
        userId: 'u_new',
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
    );

    await waitFor(() => expect(result.current.pendingGuestImport?.gameCount).toBe(1));
    expect(result.current.syncedUserId).toBeNull();
    act(() => {
      result.current.skipGuestImport();
    });
    expect(result.current.syncedUserId).toBe('u_new');
    expect(onApply).toHaveBeenCalledWith(
      expect.objectContaining({
        profile: expect.objectContaining({ currentKyu: 15, wins: 0, losses: 0 }),
        recentGames: [],
        mistakes: [],
        resetBoardContext: true,
      }),
    );
  });

  it('suspends cloud sync during slow logout so resetting local state never wipes server rank', async () => {
    const pushSpy = vi.fn();
    const aliceProfile = {
      currentKyu: 5,
      wins: 20,
      losses: 3,
      streak: 5,
      bestKyu: 5 as number | null,
      mistakeTagCounts: {} as Record<string, number>,
    };
    const resetProfile = {
      currentKyu: 15,
      wins: 0,
      losses: 0,
      streak: 0,
      bestKyu: null as number | null,
      mistakeTagCounts: {} as Record<string, number>,
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/me/sync/state')) {
          return Response.json({
            hasCloudData: true,
            serverTime: 1000,
            profile: { profile: aliceProfile, updatedAt: 1000 },
            prefs: null,
            games: [],
            deletedGameIds: [],
            mistakes: [],
            deletedMistakeIds: [],
          } satisfies CloudSyncSnapshot);
        }
        if (url.endsWith('/api/me/sync/push')) {
          pushSpy();
          return Response.json({});
        }
        return Response.json({}, { status: 404 });
      }),
    );

    const { result, rerender } = renderHook(
      ({ userId, profile }: { userId: string | null; profile: typeof aliceProfile }) =>
        useCloudSync({
          userId,
          authEnabled: true,
          profile,
          recentGames: [],
          mistakes: [],
          prefs: {
            themeMode: 'night',
            soundEnabled: true,
            boardPerspective: 'tilt',
            showMoveNumbers: false,
          },
          onApplyCloudSnapshot: () => {},
        }),
      { initialProps: { userId: 'u_alice' as string | null, profile: aliceProfile } },
    );

    await waitFor(() => expect(result.current.syncedUserId).toBe('u_alice'));

    // 模拟慢登出：先挂起同步，再在 userId 仍为 Alice 时重置本地状态并等待超过 1200ms 防抖窗口
    act(() => {
      result.current.suspendSyncForLogout();
    });
    expect(result.current.syncedUserId).toBeNull();

    rerender({ userId: 'u_alice', profile: resetProfile });
    await act(async () => {
      await result.current.pushNow();
    });
    await new Promise((r) => setTimeout(r, 1350));
    expect(pushSpy).not.toHaveBeenCalled();

    // 登出完成并切换至 Bob 后恢复正常同步
    rerender({ userId: null, profile: resetProfile });
    rerender({ userId: 'u_bob', profile: resetProfile });
    await waitFor(() => expect(result.current.syncedUserId).toBe('u_bob'));
    expect(pushSpy).not.toHaveBeenCalled();
  });

  it('triggers debounced sync push when only locale or defaultRuleset changes (P1 #5)', async () => {
    const pushedBodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/me/sync/state')) {
          return Response.json({
            hasCloudData: true,
            serverTime: 1000,
            profile: {
              profile: {
                currentKyu: 15,
                wins: 1,
                losses: 0,
                streak: 1,
                bestKyu: 15,
                mistakeTagCounts: {},
              },
              updatedAt: 1000,
            },
            prefs: {
              themeMode: 'night',
              soundEnabled: true,
              boardPerspective: 'tilt',
              showMoveNumbers: false,
              locale: 'zh-CN',
              defaultRuleset: 'chinese',
              updatedAt: 1000,
            },
            games: [],
            deletedGameIds: [],
            mistakes: [],
            deletedMistakeIds: [],
          } satisfies CloudSyncSnapshot);
        }
        if (url.endsWith('/api/me/sync/push')) {
          pushedBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
          return Response.json({
            hasCloudData: true,
            serverTime: 2000,
            profile: null,
            prefs: null,
            games: [],
            deletedGameIds: [],
            mistakes: [],
            deletedMistakeIds: [],
          } satisfies CloudSyncSnapshot);
        }
        return Response.json({}, { status: 404 });
      }),
    );

    const profile = {
      currentKyu: 15,
      wins: 1,
      losses: 0,
      streak: 1,
      bestKyu: 15,
      mistakeTagCounts: {},
    };

    const { result, rerender } = renderHook(
      ({
        locale,
        defaultRuleset,
      }: {
        locale: 'zh-CN' | 'ja' | 'ko' | 'en';
        defaultRuleset: 'chinese' | 'japanese' | 'korean';
      }) =>
        useCloudSync({
          userId: 'u_pref_sync',
          authEnabled: true,
          profile,
          recentGames: [],
          mistakes: [],
          prefs: {
            themeMode: 'night',
            soundEnabled: true,
            boardPerspective: 'tilt',
            showMoveNumbers: false,
            locale,
            defaultRuleset,
          },
          onApplyCloudSnapshot: () => {},
        }),
      {
        initialProps: {
          locale: 'zh-CN' as 'zh-CN' | 'ja' | 'ko' | 'en',
          defaultRuleset: 'chinese' as 'chinese' | 'japanese' | 'korean',
        },
      },
    );

    await waitFor(() => expect(result.current.syncedUserId).toBe('u_pref_sync'));
    expect(pushedBodies.length).toBe(0);

    // 仅修改语言，等待超过 1200ms 防抖窗口
    rerender({ locale: 'ja', defaultRuleset: 'chinese' });
    await waitFor(() => expect(pushedBodies.length).toBe(1), { timeout: 2500 });
    expect((pushedBodies[0]!.prefs as Record<string, unknown>).locale).toBe('ja');

    // 仅修改默认规则，等待超过 1200ms 防抖窗口
    rerender({ locale: 'ja', defaultRuleset: 'japanese' });
    await waitFor(() => expect(pushedBodies.length).toBe(2), { timeout: 2500 });
    expect((pushedBodies[1]!.prefs as Record<string, unknown>).defaultRuleset).toBe('japanese');
  });

  it('renders GoBowlBadge captures label across all 4 locales (P1 #6)', () => {
    const cases = [
      { locale: 'zh-CN' as const, zero: '提 0', plus: '提 +2' },
      { locale: 'en' as const, zero: 'Cap 0', plus: 'Cap +2' },
      { locale: 'ja' as const, zero: '取 0', plus: '取 +2' },
      { locale: 'ko' as const, zero: '사석 0', plus: '사석 +2' },
    ];
    for (const c of cases) {
      act(() => {
        setUserLocale(c.locale, { persist: false });
      });
      const { unmount } = render(
        <GoBowlBadge color={1} label="P1" captures={0} active={false} />,
      );
      expect(screen.getByText(c.zero)).toBeTruthy();
      unmount();

      const { unmount: unmount2 } = render(
        <GoBowlBadge color={2} label="P2" captures={2} active />,
      );
      expect(screen.getByText(c.plus)).toBeTruthy();
      unmount2();
    }
    act(() => {
      setUserLocale('zh-CN', { persist: false });
    });
  });

  it('renders exact RE margin on BoardScoringOverlay when legacy score breakdown is omitted', () => {
    act(() => {
      setUserLocale('en', { persist: false });
    });
    render(
      <BoardScoringOverlay
        mode="finished"
        opponentMode="human"
        playerNumColor={1}
        headlineZh="B+3.5"
        winner={1}
        resultCode="B+3.5"
        resultMarginAbs={3.5}
        score={null}
        onClose={() => {}}
      />,
    );
    expect(screen.getByText('Black wins by 3.5 pts')).toBeTruthy();
    expect(screen.queryByText(/6\.5/)).toBeNull();
    expect(screen.queryByText(/resignation/i)).toBeNull();
    expect(screen.queryByText('Territory')).toBeNull();
    act(() => {
      setUserLocale('zh-CN', { persist: false });
    });
  });

  it('returns localized default player name in useAuth for guests and default-named users', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({ authenticated: false, authEnabled: true, user: null }),
      ),
    );
    const { result, rerender } = renderHook(() => useAuth());
    await waitFor(() => expect(result.current.loading).toBe(false));

    for (const [loc, expected] of [
      ['ja', 'ヒカル'],
      ['ko', '히카루'],
      ['en', 'Hikaru'],
      ['zh-CN', '小光'],
    ] as const) {
      act(() => {
        setUserLocale(loc, { persist: false });
      });
      rerender();
      expect(result.current.displayName).toBe(expected);
    }

    // Logged-in user with empty custom displayName (server default effectiveDisplayName: '小光')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          authenticated: true,
          authEnabled: true,
          user: { ...NORMAL_USER, displayName: '', effectiveDisplayName: '小光' },
        }),
      ),
    );
    act(() => {
      setUserLocale('ja', { persist: false });
    });
    const { result: loggedInDefault } = renderHook(() => useAuth());
    await waitFor(() => expect(loggedInDefault.current.loading).toBe(false));
    expect(loggedInDefault.current.displayName).toBe('ヒカル');

    // Logged-in user with custom nickname keeps custom name
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          authenticated: true,
          authEnabled: true,
          user: { ...NORMAL_USER, displayName: 'Alice', effectiveDisplayName: 'Alice' },
        }),
      ),
    );
    const { result: loggedInCustom } = renderHook(() => useAuth());
    await waitFor(() => expect(loggedInCustom.current.loading).toBe(false));
    expect(loggedInCustom.current.displayName).toBe('Alice');

    act(() => {
      setUserLocale('zh-CN', { persist: false });
    });
  });

  it('shows localized default player name in AccountModal profile tab while preserving custom nicknames', () => {
    act(() => {
      setUserLocale('ja', { persist: false });
    });
    const baseProps = {
      open: true,
      initialTab: 'profile' as const,
      authEnabled: true,
      turnstileSiteKey: null,
      onClose: () => {},
      onSendOtp: async () => ({
        ok: true as const,
        email: NORMAL_USER.email ?? '',
        expiresInSec: 600,
        cooldownSec: 60,
        provider: 'resend' as const,
      }),
      onVerifyOtp: async () => ({ ok: true as const, isNewUser: false, user: NORMAL_USER }),
      onLogout: async () => {},
      onUpdateDisplayName: async () => NORMAL_USER,
      onUploadAvatar: async () => NORMAL_USER,
      onResetAvatar: async () => NORMAL_USER,
      wallet: SAMPLE_WALLET,
      onRefreshWallet: async () => {},
      onRedeemCode: async () => ({
        ok: true as const,
        creditAmount: 50,
        expiresAt: null,
        wallet: SAMPLE_WALLET,
        code: 'GO-TEST-1234',
      }),
    };

    const { rerender } = render(
      <AccountModal
        {...baseProps}
        user={{ ...NORMAL_USER, displayName: '', effectiveDisplayName: '小光' }}
      />,
    );
    expect(screen.getByText('ヒカル')).toBeTruthy();
    expect(screen.getByAltText('ヒカル')).toBeTruthy();
    expect(screen.queryByText('小光')).toBeNull();

    rerender(
      <AccountModal
        {...baseProps}
        user={{ ...NORMAL_USER, displayName: 'Alice', effectiveDisplayName: 'Alice' }}
      />,
    );
    expect(screen.getByText('Alice')).toBeTruthy();
    expect(screen.getByAltText('Alice')).toBeTruthy();

    act(() => {
      setUserLocale('zh-CN', { persist: false });
    });
  });

  it('syncs offline local games on reconnect without leaking internal v field and handles tombstones & rollback format', async () => {
    // 准备一条本地旧版 v0 对局与一条孤儿快照（离线阶段写入）
    window.localStorage.setItem(
      STORAGE_KEYS.recentGames,
      JSON.stringify([
        {
          gameId: 'offline_g1',
          title: '离线对局',
          kyu: 12,
          playerColor: 'black',
          opponentMode: 'ai',
          moveCount: 18,
          updatedAt: 3000,
        },
      ]),
    );
    window.localStorage.setItem(
      `${STORAGE_KEYS.gameSgfPrefix}offline_g1`,
      JSON.stringify({
        sgf: '(;GM[1]FF[4]SZ[19];B[pd];W[dd])',
        playerColor: 'black',
        opponentMode: 'ai',
        studyMode: false,
        cursorDepth: 2,
        updatedAt: 3000,
      }),
    );
    window.localStorage.setItem(
      `${STORAGE_KEYS.gameSgfPrefix}stale_orphan`,
      JSON.stringify({
        sgf: '(;GM[1]FF[4]SZ[19];B[qq])',
        playerColor: 'black',
        studyMode: false,
        updatedAt: 1000,
      }),
    );

    const pushBodies: Array<Record<string, unknown>> = [];
    const cloudSnap: CloudSyncSnapshot = {
      hasCloudData: true,
      serverTime: 5000,
      profile: {
        profile: { currentKyu: 12, wins: 1, losses: 0, streak: 1, bestKyu: 12, mistakeTagCounts: {} },
        updatedAt: 4000,
      },
      prefs: null,
      games: [
        {
          gameId: 'offline_g1',
          entry: {
            gameId: 'offline_g1',
            title: '离线对局',
            kyu: 12,
            playerColor: 'black',
            opponentMode: 'ai',
            studyMode: false,
            moveCount: 18,
            updatedAt: 3000,
          },
          snapshot: {
            sgf: '(;GM[1]FF[4]SZ[19];B[pd];W[dd])',
            playerColor: 'black',
            opponentMode: 'ai',
            studyMode: false,
            cursorDepth: 2,
            updatedAt: 3000,
          },
          updatedAt: 3000,
        },
        {
          gameId: 'deleted_cloud_g',
          entry: {
            gameId: 'deleted_cloud_g',
            title: '已删局',
            kyu: 12,
            playerColor: 'white',
            studyMode: false,
            moveCount: 5,
            updatedAt: 2000,
          },
          snapshot: {
            sgf: '(;GM[1]FF[4]SZ[19];B[dp])',
            playerColor: 'white',
            studyMode: false,
            updatedAt: 2000,
          },
          updatedAt: 2000,
        },
      ],
      deletedGameIds: [{ gameId: 'deleted_cloud_g', deletedAt: 4500 }],
      mistakes: [],
      deletedMistakeIds: [],
    };

    let pushCount = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/me/sync/state')) return Response.json(cloudSnap);
        if (url.endsWith('/api/me/sync/push')) {
          pushCount += 1;
          pushBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
          if (pushCount === 1) {
            throw new Error('offline');
          }
          return Response.json(cloudSnap);
        }
        return Response.json({}, { status: 404 });
      }),
    );

    const onApply = vi.fn();
    const { result } = renderHook(() =>
      useCloudSync({
        userId: 'u_offline',
        authEnabled: true,
        profile: { currentKyu: 12, wins: 1, losses: 0, streak: 1, bestKyu: 12, mistakeTagCounts: {} },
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
    );

    // 游客旧版 v0 存档进入确认流
    await waitFor(() => expect(result.current.pendingGuestImport?.gameCount).toBe(1));

    // 首次离线导入失败，不丢失本地数据
    await act(async () => {
      await result.current.confirmGuestImport();
    });
    expect(result.current.status).toBe('error');
    expect(window.localStorage.getItem(`${STORAGE_KEYS.gameSgfPrefix}offline_g1`)).toContain('B[pd]');

    // 网络恢复后重试成功：推送 payload 不泄露内部 v 字段，墓碑与孤儿已清理，存储保持旧版回退格式
    await act(async () => {
      await result.current.confirmGuestImport();
    });
    expect(result.current.status).toBe('synced');
    const pushedGames = pushBodies[1]?.games as Array<{
      gameId: string;
      snapshot?: Record<string, unknown> | null;
    }>;
    expect(pushedGames).toHaveLength(1);
    expect(pushedGames[0]?.gameId).toBe('offline_g1');
    expect('v' in (pushedGames[0]?.snapshot ?? {})).toBe(false);

    const rawRecent = JSON.parse(window.localStorage.getItem(STORAGE_KEYS.recentGames) ?? 'null');
    expect(Array.isArray(rawRecent)).toBe(true);
    expect(rawRecent.map((g: { gameId: string }) => g.gameId)).toEqual(['offline_g1']);
    expect(window.localStorage.getItem(`${STORAGE_KEYS.gameSgfPrefix}deleted_cloud_g`)).toBeNull();
    // 未在云端墓碑中的本地快照不被自动无差别删除（保障多设备/断网未上传局安全）
    expect(window.localStorage.getItem(`${STORAGE_KEYS.gameSgfPrefix}stale_orphan`)).toContain(
      'B[qq]',
    );
  });

  it('survives quota exceeded when applying cloud snapshot without wiping existing local games', async () => {
    window.localStorage.setItem(STORAGE_KEYS.localDataOwner, 'u_quota');
    saveLocalGameSnapshot('existing_g1', {
      sgf: '(;GM[1]FF[4]SZ[19];B[pd])',
      playerColor: 'black',
      opponentMode: 'ai',
      studyMode: false,
      updatedAt: 1000,
    });
    writeStorageJson(STORAGE_KEYS.recentGames, [
      {
        gameId: 'existing_g1',
        title: '已有棋局',
        kyu: 15,
        playerColor: 'black',
        opponentMode: 'ai',
        studyMode: false,
        moveCount: 1,
        updatedAt: 1000,
      },
    ]);

    const origSetItem = window.localStorage.setItem.bind(window.localStorage);
    const setItemSpy = vi
      .spyOn(window.localStorage, 'setItem')
      .mockImplementation((key: string, value: string) => {
        if (key.startsWith(STORAGE_KEYS.gameSgfPrefix) || key === STORAGE_KEYS.recentGames) {
          const err = new Error('quota exceeded');
          err.name = 'QuotaExceededError';
          throw err;
        }
        origSetItem(key, value);
      });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/me/sync/state')) {
          return Response.json({
            hasCloudData: true,
            serverTime: 2000,
            profile: null,
            prefs: null,
            games: [
              {
                gameId: 'cloud_big_g',
                entry: {
                  gameId: 'cloud_big_g',
                  title: '云端大棋谱',
                  kyu: 10,
                  playerColor: 'black',
                  studyMode: false,
                  moveCount: 200,
                  updatedAt: 2000,
                },
                snapshot: {
                  sgf: '(;GM[1]FF[4]SZ[19];B[dd])',
                  playerColor: 'black',
                  studyMode: false,
                  updatedAt: 2000,
                },
                updatedAt: 2000,
              },
            ],
            deletedGameIds: [],
            mistakes: [],
            deletedMistakeIds: [],
          } satisfies CloudSyncSnapshot);
        }
        return Response.json({}, { status: 404 });
      }),
    );

    const onApply = vi.fn();
    try {
      const { result } = renderHook(() =>
        useCloudSync({
          userId: 'u_quota',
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
      );

      await waitFor(() => expect(result.current.status).toBe('error'));
      expect(onApply).not.toHaveBeenCalled();
      expect(result.current.syncedUserId).toBeNull();
      // 写入云端失败时既有本地棋局与快照不得被误删或清空
      expect(window.localStorage.getItem(`${STORAGE_KEYS.gameSgfPrefix}existing_g1`)).toContain(
        'B[pd]',
      );
      expect(window.localStorage.getItem(STORAGE_KEYS.recentGames)).toContain('existing_g1');
    } finally {
      setItemSpy.mockRestore();
    }
  });

  it('reports error and preserves existing good snapshot when cloud returns malformed or empty snapshot', async () => {
    window.localStorage.setItem(STORAGE_KEYS.localDataOwner, 'u_bad_snap');
    saveLocalGameSnapshot('existing_g2', {
      sgf: '(;GM[1]FF[4]SZ[19];B[dd])',
      playerColor: 'black',
      opponentMode: 'ai',
      studyMode: false,
      updatedAt: 1000,
    });
    writeStorageJson(STORAGE_KEYS.recentGames, [
      {
        gameId: 'existing_g2',
        title: '良好棋局',
        kyu: 15,
        playerColor: 'black',
        opponentMode: 'ai',
        studyMode: false,
        moveCount: 1,
        updatedAt: 1000,
      },
    ]);

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/me/sync/state')) {
          return Response.json({
            hasCloudData: true,
            serverTime: 2000,
            profile: null,
            prefs: null,
            games: [
              {
                gameId: 'existing_g2',
                entry: {
                  gameId: 'existing_g2',
                  title: '良好棋局',
                  kyu: 15,
                  playerColor: 'black',
                  studyMode: false,
                  moveCount: 2,
                  updatedAt: 2000,
                },
                snapshot: {
                  sgf: '   ',
                  playerColor: 'black',
                  studyMode: false,
                  updatedAt: 2000,
                },
                updatedAt: 2000,
              },
            ],
            deletedGameIds: [],
            mistakes: [],
            deletedMistakeIds: [],
          } satisfies CloudSyncSnapshot);
        }
        return Response.json({}, { status: 404 });
      }),
    );

    const onApply = vi.fn();
    const { result } = renderHook(() =>
      useCloudSync({
        userId: 'u_bad_snap',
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
    );

    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(onApply).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(`${STORAGE_KEYS.gameSgfPrefix}existing_g2`)).toContain(
      'B[dd]',
    );
  });

  it('rejects mixed malformed cloud entries without deleting local games or reporting synced', async () => {
    window.localStorage.setItem(STORAGE_KEYS.localDataOwner, 'u_mixed_bad');
    saveLocalGameSnapshot('gid_1', {
      sgf: '(;GM[1]FF[4]SZ[19];B[qd])',
      playerColor: 'black',
      opponentMode: 'ai',
      studyMode: false,
      updatedAt: 1000,
    });
    writeStorageJson(STORAGE_KEYS.recentGames, [
      {
        gameId: 'gid_1',
        title: '本地有效局',
        kyu: 15,
        playerColor: 'black',
        opponentMode: 'ai',
        studyMode: false,
        moveCount: 1,
        updatedAt: 1000,
      },
    ]);

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/me/sync/state')) {
          return Response.json({
            hasCloudData: true,
            serverTime: 2000,
            profile: null,
            prefs: null,
            games: [0, 1, 2, 3].map((i) => ({
              gameId: `gid_${i}`,
              entry: {
                gameId: `gid_${i}`,
                title: `G${i}`,
                kyu: 15,
                playerColor: 'black',
                studyMode: false,
                moveCount: 2,
                updatedAt: i === 1 ? 'not-valid' : i + 1,
              },
              snapshot: {
                sgf: '(;GM[1]FF[4]SZ[19];B[dd])',
                playerColor: 'black',
                studyMode: false,
                updatedAt: 2000,
              },
              updatedAt: 2000,
            })),
            deletedGameIds: [],
            mistakes: [],
            deletedMistakeIds: [],
          });
        }
        return Response.json({}, { status: 404 });
      }),
    );

    const onApply = vi.fn();
    const { result } = renderHook(() =>
      useCloudSync({
        userId: 'u_mixed_bad',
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
    );

    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(onApply).not.toHaveBeenCalled();
    expect(result.current.syncedUserId).toBeNull();
    expect(window.localStorage.getItem(`${STORAGE_KEYS.gameSgfPrefix}gid_1`)).toContain('B[qd]');
  });

  it('recovers binding and auto-upload after manual pushNow retry following initial cloud snapshot failure', async () => {
    window.localStorage.setItem(STORAGE_KEYS.localDataOwner, 'u_retry_recover');
    saveLocalGameSnapshot('existing_g1', {
      sgf: '(;GM[1]FF[4]SZ[19];B[pd])',
      playerColor: 'black',
      opponentMode: 'ai',
      studyMode: false,
      updatedAt: 1000,
    });
    writeStorageJson(STORAGE_KEYS.recentGames, [
      {
        gameId: 'existing_g1',
        title: '旧局',
        kyu: 15,
        playerColor: 'black',
        opponentMode: 'ai',
        studyMode: false,
        moveCount: 1,
        updatedAt: 1000,
      },
    ]);

    let failQuota = true;
    const origSetItem = window.localStorage.setItem.bind(window.localStorage);
    const setItemSpy = vi
      .spyOn(window.localStorage, 'setItem')
      .mockImplementation((key: string, value: string) => {
        if (
          failQuota &&
          (key.startsWith(STORAGE_KEYS.gameSgfPrefix) || key === STORAGE_KEYS.recentGames)
        ) {
          const err = new Error('quota exceeded');
          err.name = 'QuotaExceededError';
          throw err;
        }
        origSetItem(key, value);
      });

    const cloudSnap: CloudSyncSnapshot = {
      hasCloudData: true,
      serverTime: 3000,
      profile: {
        profile: { currentKyu: 12, wins: 3, losses: 1, streak: 2, bestKyu: 12, mistakeTagCounts: {} },
        updatedAt: 2500,
      },
      prefs: {
        themeMode: 'night',
        soundEnabled: true,
        boardPerspective: 'tilt',
        showMoveNumbers: false,
        updatedAt: 2500,
      },
      games: [
        {
          gameId: 'cloud_recover_g1',
          entry: {
            gameId: 'cloud_recover_g1',
            title: '云端恢复局',
            kyu: 12,
            playerColor: 'black',
            studyMode: false,
            moveCount: 10,
            updatedAt: 2500,
          },
          snapshot: {
            sgf: '(;GM[1]FF[4]SZ[19];B[dd])',
            playerColor: 'black',
            studyMode: false,
            updatedAt: 2500,
          },
          updatedAt: 2500,
        },
      ],
      deletedGameIds: [],
      mistakes: [],
      deletedMistakeIds: [],
    };

    const pushBodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/me/sync/state')) return Response.json(cloudSnap);
        if (url.endsWith('/api/me/sync/push')) {
          pushBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
          return Response.json({ ...cloudSnap, serverTime: 4000 });
        }
        return Response.json({}, { status: 404 });
      }),
    );

    const onApply = vi.fn();
    try {
      const { result, rerender } = renderHook(
        ({
          soundEnabled,
          recentGames,
        }: {
          soundEnabled: boolean;
          recentGames: typeof cloudSnap.games extends Array<{ entry: infer E }> ? E[] : never;
        }) =>
          useCloudSync({
            userId: 'u_retry_recover',
            authEnabled: true,
            profile: { currentKyu: 12, wins: 3, losses: 1, streak: 2, bestKyu: 12, mistakeTagCounts: {} },
            recentGames,
            mistakes: [],
            prefs: {
              themeMode: 'night',
              soundEnabled,
              boardPerspective: 'tilt',
              showMoveNumbers: false,
            },
            onApplyCloudSnapshot: onApply,
          }),
        { initialProps: { soundEnabled: true, recentGames: [] as Array<(typeof cloudSnap.games)[number]['entry']> } },
      );

      // 首次初始化因配额失败
      await waitFor(() => expect(result.current.status).toBe('error'));
      expect(result.current.syncedUserId).toBeNull();
      expect(onApply).not.toHaveBeenCalled();
      expect(window.localStorage.getItem(`${STORAGE_KEYS.gameSgfPrefix}existing_g1`)).toContain(
        'B[pd]',
      );

      // 释放存储后手动 pushNow()（无本地脏字段 GET 路径）应完成绑定与数据归属写入
      failQuota = false;
      await act(async () => {
        await result.current.pushNow();
      });
      expect(result.current.status).toBe('synced');
      expect(result.current.syncedUserId).toBe('u_retry_recover');
      expect(window.localStorage.getItem(STORAGE_KEYS.localDataOwner)).toBe('u_retry_recover');
      expect(onApply).toHaveBeenCalledTimes(1);
      expect(window.localStorage.getItem(`${STORAGE_KEYS.gameSgfPrefix}cloud_recover_g1`)).toContain(
        'B[dd]',
      );

      // 同步上层 state 回填云端对局后，仅修改偏好应自动防抖上传且仅携带 prefs
      rerender({ soundEnabled: false, recentGames: cloudSnap.games.map((g) => g.entry) });
      await waitFor(
        () => {
          expect(pushBodies).toHaveLength(1);
        },
        { timeout: 2500 },
      );
      expect((pushBodies[0]?.prefs as { soundEnabled?: boolean } | undefined)?.soundEnabled).toBe(
        false,
      );
      expect(pushBodies[0]?.profile).toBeUndefined();
      expect(pushBodies[0]?.games).toBeUndefined();
    } finally {
      setItemSpy.mockRestore();
    }
  });

  it('prevents reverse dirty writes on failed account switch and recovers cleanly on retry', async () => {
    window.localStorage.setItem(STORAGE_KEYS.localDataOwner, 'u_alice');
    saveLocalGameSnapshot('alice_g1', {
      sgf: '(;GM[1]FF[4]SZ[19];B[pd])',
      playerColor: 'black',
      opponentMode: 'ai',
      studyMode: false,
      updatedAt: 1000,
    });
    writeStorageJson(STORAGE_KEYS.recentGames, [
      {
        gameId: 'alice_g1',
        title: 'Alice 棋局',
        kyu: 5,
        playerColor: 'black',
        opponentMode: 'ai',
        studyMode: false,
        moveCount: 10,
        updatedAt: 1000,
      },
    ]);
    writeStorageJson(STORAGE_KEYS.playerProfile, {
      currentKyu: 5,
      wins: 10,
      losses: 2,
      streak: 3,
      bestKyu: 5,
      mistakeTagCounts: {},
    });

    let failQuota = true;
    const origSetItem = window.localStorage.setItem.bind(window.localStorage);
    const setItemSpy = vi
      .spyOn(window.localStorage, 'setItem')
      .mockImplementation((key: string, value: string) => {
        if (
          failQuota &&
          (key.startsWith(STORAGE_KEYS.gameSgfPrefix) ||
            key === STORAGE_KEYS.recentGames ||
            key === STORAGE_KEYS.playerProfile ||
            key === STORAGE_KEYS.mistakeBook)
        ) {
          const err = new Error('quota exceeded');
          err.name = 'QuotaExceededError';
          throw err;
        }
        origSetItem(key, value);
      });

    const bobCloud: CloudSyncSnapshot = {
      hasCloudData: true,
      serverTime: 5000,
      profile: {
        profile: { currentKyu: 10, wins: 2, losses: 1, streak: 1, bestKyu: 10, mistakeTagCounts: {} },
        updatedAt: 4500,
      },
      prefs: {
        themeMode: 'day',
        soundEnabled: false,
        boardPerspective: 'pedestal',
        showMoveNumbers: true,
        updatedAt: 4500,
      },
      games: [
        {
          gameId: 'bob_g1',
          entry: {
            gameId: 'bob_g1',
            title: 'Bob 棋局',
            kyu: 10,
            playerColor: 'white',
            studyMode: false,
            moveCount: 8,
            updatedAt: 4500,
          },
          snapshot: {
            sgf: '(;GM[1]FF[4]SZ[19];B[qq])',
            playerColor: 'white',
            studyMode: false,
            updatedAt: 4500,
          },
          updatedAt: 4500,
        },
      ],
      deletedGameIds: [],
      mistakes: [],
      deletedMistakeIds: [],
    };

    const pushBodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/me/sync/state')) return Response.json(bobCloud);
        if (url.endsWith('/api/me/sync/push')) {
          pushBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
          return Response.json({ ...bobCloud, serverTime: 6000 });
        }
        return Response.json({}, { status: 404 });
      }),
    );

    const onApply = vi.fn();
    try {
      const { result, rerender } = renderHook(
        ({
          themeMode,
          soundEnabled,
          profile,
          recentGames,
        }: {
          themeMode: 'night' | 'day';
          soundEnabled: boolean;
          profile: NonNullable<typeof bobCloud.profile>['profile'];
          recentGames: Array<(typeof bobCloud.games)[number]['entry']>;
        }) =>
          useCloudSync({
            userId: 'u_bob',
            authEnabled: true,
            profile,
            recentGames,
            mistakes: [],
            prefs: {
              themeMode,
              soundEnabled,
              boardPerspective: 'pedestal',
              showMoveNumbers: true,
            },
            onApplyCloudSnapshot: onApply,
          }),
        {
          initialProps: {
            themeMode: 'night' as 'night' | 'day',
            soundEnabled: false,
            profile: { currentKyu: 15, wins: 0, losses: 0, streak: 0, bestKyu: null as number | null, mistakeTagCounts: {} },
            recentGames: [] as Array<(typeof bobCloud.games)[number]['entry']>,
          },
        },
      );

      // 切换账号落盘失败：Alice 数据已隔离清除、状态 error、未绑定 syncedUserId、prefs 为 null
      await waitFor(() => expect(result.current.status).toBe('error'));
      expect(result.current.syncedUserId).toBeNull();
      expect(window.localStorage.getItem(`${STORAGE_KEYS.gameSgfPrefix}alice_g1`)).toBeNull();
      expect(onApply).toHaveBeenCalledWith(
        expect.objectContaining({
          recentGames: [],
          mistakes: [],
          prefs: null,
          resetBoardContext: true,
        }),
      );

      // 保持 Alice 留下的 themeMode: 'night' 超过防抖窗口，绝不能反向把 'night' 覆写 Bob 云端的 'day'
      await new Promise((r) => setTimeout(r, 1400));
      expect(pushBodies).toHaveLength(0);

      // 释放存储后手动 pushNow() 应拉取并应用 Bob 完整云端快照并完成绑定
      failQuota = false;
      await act(async () => {
        await result.current.pushNow();
      });
      expect(result.current.status).toBe('synced');
      expect(result.current.syncedUserId).toBe('u_bob');
      expect(window.localStorage.getItem(STORAGE_KEYS.localDataOwner)).toBe('u_bob');
      expect(onApply).toHaveBeenLastCalledWith(
        expect.objectContaining({
          profile: expect.objectContaining({ currentKyu: 10 }),
          prefs: bobCloud.prefs,
          resetBoardContext: true,
        }),
      );

      // 应用 Bob 的档案、棋局与 'day' 偏好后再次 pushNow() 不产生脏推送
      rerender({
        themeMode: 'day',
        soundEnabled: false,
        profile: bobCloud.profile!.profile,
        recentGames: bobCloud.games.map((g) => g.entry),
      });
      await act(async () => {
        await result.current.pushNow();
      });
      expect(pushBodies).toHaveLength(0);

      // 此后 Bob 主动修改偏好应正常推送
      rerender({
        themeMode: 'day',
        soundEnabled: true,
        profile: bobCloud.profile!.profile,
        recentGames: bobCloud.games.map((g) => g.entry),
      });
      await act(async () => {
        await result.current.pushNow();
      });
      expect(pushBodies).toHaveLength(1);
      expect((pushBodies[0]?.prefs as { soundEnabled?: boolean } | undefined)?.soundEnabled).toBe(
        true,
      );
      expect((pushBodies[0]?.prefs as { themeMode?: string } | undefined)?.themeMode).toBe('day');
    } finally {
      setItemSpy.mockRestore();
    }
  });

  it('preserves local pref and continued game edits made after a bound same-owner GET persistence failure', async () => {
    window.localStorage.setItem(STORAGE_KEYS.localDataOwner, 'u_bound_preserve');
    const initialCloud: CloudSyncSnapshot = {
      hasCloudData: true,
      serverTime: 1000,
      profile: {
        profile: { currentKyu: 12, wins: 3, losses: 1, streak: 2, bestKyu: 12, mistakeTagCounts: {} },
        updatedAt: 1000,
      },
      prefs: {
        themeMode: 'night',
        soundEnabled: true,
        boardPerspective: 'tilt',
        showMoveNumbers: false,
        updatedAt: 1000,
      },
      games: [],
      deletedGameIds: [],
      mistakes: [],
      deletedMistakeIds: [],
    };
    const newerCloud: CloudSyncSnapshot = {
      ...initialCloud,
      serverTime: 2000,
      games: [
        {
          gameId: 'cloud_new_g',
          entry: {
            gameId: 'cloud_new_g',
            title: '云端新局',
            kyu: 12,
            playerColor: 'black',
            studyMode: false,
            moveCount: 4,
            updatedAt: 1800,
          },
          snapshot: {
            sgf: '(;GM[1]FF[4]SZ[19];B[dd])',
            playerColor: 'black',
            studyMode: false,
            updatedAt: 1800,
          },
          updatedAt: 1800,
        },
      ],
    };

    let getCount = 0;
    let failQuota = false;
    const pushBodies: Array<Record<string, unknown>> = [];
    const origSetItem = window.localStorage.setItem.bind(window.localStorage);
    const setItemSpy = vi
      .spyOn(window.localStorage, 'setItem')
      .mockImplementation((key: string, value: string) => {
        if (
          failQuota &&
          (key.startsWith(STORAGE_KEYS.gameSgfPrefix) || key === STORAGE_KEYS.recentGames)
        ) {
          const err = new Error('quota exceeded');
          err.name = 'QuotaExceededError';
          throw err;
        }
        origSetItem(key, value);
      });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/me/sync/state')) {
          getCount += 1;
          return Response.json(getCount === 1 ? initialCloud : newerCloud);
        }
        if (url.endsWith('/api/me/sync/push')) {
          pushBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
          return Response.json({ ...newerCloud, serverTime: 3000 });
        }
        return Response.json({}, { status: 404 });
      }),
    );

    const baseProfile = initialCloud.profile!.profile;
    try {
      const { result, rerender } = renderHook(
        ({
          soundEnabled,
          recentGames,
        }: {
          soundEnabled: boolean;
          recentGames: Array<(typeof newerCloud.games)[number]['entry']>;
        }) =>
          useCloudSync({
            userId: 'u_bound_preserve',
            authEnabled: true,
            profile: baseProfile,
            recentGames,
            mistakes: [],
            prefs: {
              themeMode: 'night',
              soundEnabled,
              boardPerspective: 'tilt',
              showMoveNumbers: false,
            },
            onApplyCloudSnapshot: () => {},
          }),
        {
          initialProps: {
            soundEnabled: true,
            recentGames: [] as Array<(typeof newerCloud.games)[number]['entry']>,
          },
        },
      );

      // 已绑定完成同步
      await waitFor(() => expect(result.current.status).toBe('synced'));
      expect(result.current.syncedUserId).toBe('u_bound_preserve');

      // 配额满时手动无脏数据 GET 落盘失败
      failQuota = true;
      await act(async () => {
        await result.current.pushNow();
      });
      expect(result.current.status).toBe('error');
      expect(result.current.syncedUserId).toBeNull();

      // 释放存储后用户在本地修改偏好并续下对局
      failQuota = false;
      const continuedEntry: (typeof newerCloud.games)[number]['entry'] = {
        gameId: 'local_continued_g1',
        title: '本地续下局',
        kyu: 12,
        playerColor: 'black',
        opponentMode: 'ai',
        studyMode: false,
        moveCount: 16,
        updatedAt: 2500,
      };
      saveLocalGameSnapshot('local_continued_g1', {
        sgf: '(;GM[1]FF[4]SZ[19];B[pd];W[dd])',
        playerColor: 'black',
        opponentMode: 'ai',
        studyMode: false,
        updatedAt: 2500,
      });
      writeStorageJson(STORAGE_KEYS.recentGames, [continuedEntry]);
      rerender({ soundEnabled: false, recentGames: [continuedEntry] });

      // 重试 pushNow() 必须走 POST 保住本地偏好与续下对局，不被 GET 覆盖，且不误推未改字段
      await act(async () => {
        await result.current.pushNow();
      });
      expect(result.current.status).toBe('synced');
      expect(result.current.syncedUserId).toBe('u_bound_preserve');
      expect(pushBodies).toHaveLength(1);
      expect((pushBodies[0]?.prefs as { soundEnabled?: boolean } | undefined)?.soundEnabled).toBe(
        false,
      );
      expect(
        (pushBodies[0]?.games as Array<{ gameId: string }> | undefined)?.map((g) => g.gameId),
      ).toEqual(['local_continued_g1']);
      expect(pushBodies[0]?.profile).toBeUndefined();
      expect(pushBodies[0]?.mistakes).toBeUndefined();
      expect(
        window.localStorage.getItem(`${STORAGE_KEYS.gameSgfPrefix}local_continued_g1`),
      ).toContain('B[pd]');
    } finally {
      setItemSpy.mockRestore();
    }
  });

  it('pushes only post-failure edits on retry after initial same-owner GET persistence failure', async () => {
    window.localStorage.setItem(STORAGE_KEYS.localDataOwner, 'u_init_preserve');
    const cloudSnap: CloudSyncSnapshot = {
      hasCloudData: true,
      serverTime: 2000,
      profile: {
        profile: { currentKyu: 10, wins: 5, losses: 2, streak: 1, bestKyu: 10, mistakeTagCounts: {} },
        updatedAt: 1500,
      },
      prefs: {
        themeMode: 'day',
        soundEnabled: true,
        boardPerspective: 'tilt',
        showMoveNumbers: false,
        updatedAt: 1500,
      },
      games: [
        {
          gameId: 'cloud_init_g1',
          entry: {
            gameId: 'cloud_init_g1',
            title: '云端初始局',
            kyu: 10,
            playerColor: 'black',
            studyMode: false,
            moveCount: 6,
            updatedAt: 1500,
          },
          snapshot: {
            sgf: '(;GM[1]FF[4]SZ[19];B[dp])',
            playerColor: 'black',
            studyMode: false,
            updatedAt: 1500,
          },
          updatedAt: 1500,
        },
      ],
      deletedGameIds: [],
      mistakes: [],
      deletedMistakeIds: [],
    };

    let failQuota = true;
    const pushBodies: Array<Record<string, unknown>> = [];
    const origSetItem = window.localStorage.setItem.bind(window.localStorage);
    const setItemSpy = vi
      .spyOn(window.localStorage, 'setItem')
      .mockImplementation((key: string, value: string) => {
        if (
          failQuota &&
          (key.startsWith(STORAGE_KEYS.gameSgfPrefix) || key === STORAGE_KEYS.recentGames)
        ) {
          const err = new Error('quota exceeded');
          err.name = 'QuotaExceededError';
          throw err;
        }
        origSetItem(key, value);
      });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/me/sync/state')) return Response.json(cloudSnap);
        if (url.endsWith('/api/me/sync/push')) {
          pushBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
          return Response.json({ ...cloudSnap, serverTime: 3000 });
        }
        return Response.json({}, { status: 404 });
      }),
    );

    const localProfile = {
      currentKyu: 15,
      wins: 0,
      losses: 0,
      streak: 0,
      bestKyu: null,
      mistakeTagCounts: {},
    };
    try {
      const { result, rerender } = renderHook(
        ({ soundEnabled }: { soundEnabled: boolean }) =>
          useCloudSync({
            userId: 'u_init_preserve',
            authEnabled: true,
            profile: localProfile,
            recentGames: [],
            mistakes: [],
            prefs: {
              themeMode: 'night',
              soundEnabled,
              boardPerspective: 'tilt',
              showMoveNumbers: false,
            },
            onApplyCloudSnapshot: () => {},
          }),
        { initialProps: { soundEnabled: true } },
      );

      // 同 owner 初始拉取落盘失败
      await waitFor(() => expect(result.current.status).toBe('error'));
      expect(result.current.syncedUserId).toBeNull();

      // 仅修改 soundEnabled，未改 profile / games / mistakes / themeMode
      failQuota = false;
      rerender({ soundEnabled: false });
      await act(async () => {
        await result.current.pushNow();
      });

      expect(result.current.status).toBe('synced');
      expect(result.current.syncedUserId).toBe('u_init_preserve');
      expect(pushBodies).toHaveLength(1);
      expect((pushBodies[0]?.prefs as { soundEnabled?: boolean } | undefined)?.soundEnabled).toBe(
        false,
      );
      expect(pushBodies[0]?.profile).toBeUndefined();
      expect(pushBodies[0]?.games).toBeUndefined();
      expect(pushBodies[0]?.mistakes).toBeUndefined();
    } finally {
      setItemSpy.mockRestore();
    }
  });
});
