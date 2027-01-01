/**
 * Credit 积分钱包、兑换码核销与管理员发码 Hook
 */
import { useCallback, useEffect, useState } from 'react';
import {
  AI_CREDIT_COST,
  type AdminRedemptionCodeRow,
  type CreateRedemptionCodeRequest,
  type CreateRedemptionCodeResponse,
  type CreditWalletSummary,
  type RedeemCodeResponse,
} from '../../shared/credits';
import { resolveApiUrl } from './useAuth';
import { getActiveLocale, i18n } from '../i18n';

async function readApiError(res: Response, fallback: string): Promise<string> {
  try {
    const data = (await res.json()) as { error?: string };
    if (data?.error) return data.error;
  } catch {
    // ignore
  }
  return fallback;
}

export interface UseCreditsResult {
  wallet: CreditWalletSummary | null;
  loading: boolean;
  adminCodes: AdminRedemptionCodeRow[];
  refreshWallet: () => Promise<void>;
  redeemCode: (code: string) => Promise<RedeemCodeResponse>;
  applyRealtimeBalance: (available: number, isUnlimited: boolean) => void;
  loadAdminCodes: () => Promise<void>;
  createAdminCodes: (req: CreateRedemptionCodeRequest) => Promise<CreateRedemptionCodeResponse>;
  toggleAdminCodeStatus: (id: string, status: 'active' | 'disabled') => Promise<void>;
}

export function useCredits(userId: string | null, isAdmin: boolean): UseCreditsResult {
  const [wallet, setWallet] = useState<CreditWalletSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [adminCodes, setAdminCodes] = useState<AdminRedemptionCodeRow[]>([]);

  const refreshWallet = useCallback(async () => {
    if (!userId) {
      setWallet(null);
      return;
    }
    setLoading(true);
    try {
      const res = await fetch(resolveApiUrl('/api/credits/wallet'), {
        method: 'GET',
        credentials: 'include',
        headers: { 'X-Go-Coach-Locale': getActiveLocale() },
      });
      if (!res.ok) return;
      const data = (await res.json()) as { ok: true; wallet: CreditWalletSummary };
      setWallet(data.wallet);
    } catch {
      // ignore offline
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    if (!userId) {
      setWallet(null);
      setAdminCodes([]);
      return;
    }
    void refreshWallet();
  }, [userId, refreshWallet]);

  const applyRealtimeBalance = useCallback((available: number, isUnlimited: boolean) => {
    setWallet((prev) =>
      prev
        ? { ...prev, availableBalance: available, isUnlimited }
        : {
            grantBalance: available,
            paidBalance: 0,
            reservedBalance: 0,
            availableBalance: available,
            isUnlimited,
            pricing: { ...AI_CREDIT_COST },
            recentLedger: [],
          },
    );
  }, []);

  const redeemCode = useCallback(async (code: string): Promise<RedeemCodeResponse> => {
    const res = await fetch(resolveApiUrl('/api/credits/redeem'), {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Go-Coach-Locale': getActiveLocale(),
      },
      body: JSON.stringify({ code }),
    });
    if (!res.ok) {
      throw new Error(
        await readApiError(res, i18n.getFixedT(getActiveLocale())('hookErrors.redeemFail')),
      );
    }
    const data = (await res.json()) as RedeemCodeResponse;
    setWallet(data.wallet);
    return data;
  }, []);

  const loadAdminCodes = useCallback(async () => {
    if (!userId || !isAdmin) return;
    const res = await fetch(resolveApiUrl('/api/admin/redemption-codes'), {
      method: 'GET',
      credentials: 'include',
      headers: { 'X-Go-Coach-Locale': getActiveLocale() },
    });
    if (!res.ok) return;
    const data = (await res.json()) as { ok: true; rows: AdminRedemptionCodeRow[] };
    setAdminCodes(data.rows);
  }, [userId, isAdmin]);

  const createAdminCodes = useCallback(
    async (req: CreateRedemptionCodeRequest): Promise<CreateRedemptionCodeResponse> => {
      const res = await fetch(resolveApiUrl('/api/admin/redemption-codes'), {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Go-Coach-Locale': getActiveLocale(),
        },
        body: JSON.stringify(req),
      });
      if (!res.ok) {
        throw new Error(
          await readApiError(res, i18n.getFixedT(getActiveLocale())('hookErrors.generateCodeFail')),
        );
      }
      const data = (await res.json()) as CreateRedemptionCodeResponse;
      setAdminCodes((prev) => [...data.rows, ...prev]);
      return data;
    },
    [],
  );

  const toggleAdminCodeStatus = useCallback(
    async (id: string, status: 'active' | 'disabled') => {
      const res = await fetch(resolveApiUrl(`/api/admin/redemption-codes/${encodeURIComponent(id)}`), {
        method: 'PATCH',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Go-Coach-Locale': getActiveLocale(),
        },
        body: JSON.stringify({ status }),
      });
      if (!res.ok) {
        throw new Error(
          await readApiError(res, i18n.getFixedT(getActiveLocale())('hookErrors.updateCodeFail')),
        );
      }
      setAdminCodes((prev) => prev.map((r) => (r.id === id ? { ...r, status } : r)));
    },
    [],
  );

  return {
    wallet,
    loading,
    adminCodes,
    refreshWallet,
    redeemCode,
    applyRealtimeBalance,
    loadAdminCodes,
    createAdminCodes,
    toggleAdminCodeStatus,
  };
}
