/**
 * Credit 积分计费常量、兑换码规范化工具与前后端共享类型
 */
import type { CoachTriggerMode } from './protocol';

export const AI_CREDIT_COST: Record<CoachTriggerMode, number> = {
  move_review: 10,
  free_question: 30,
  game_summary: 100,
};

export const DEFAULT_REDEMPTION_CREDIT_AMOUNT = 1000;
export const MAX_REDEMPTION_CREDIT_AMOUNT = 1_000_000;
export const ADMIN_CREDIT_AMOUNT_PRESETS = [500, 1000, 3000, 10000] as const;

export function getCoachCreditCost(mode: CoachTriggerMode): number {
  return AI_CREDIT_COST[mode] ?? 30;
}

export function formatCompactCreditsBadge(available: number): string {
  if (available >= 10_000) {
    return `${(available / 10_000).toFixed(available % 10_000 === 0 ? 0 : 1)}万点`;
  }
  return `${available.toLocaleString('en-US')}点`;
}

export function normalizeRedemptionCode(raw: string): string {
  return raw.trim().replace(/[\s-]+/g, '').toUpperCase();
}

export interface LlmTokenUsage {
  provider: 'gemini' | 'openai';
  model: string;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  thoughtTokens?: number;
}

export interface CreditLedgerItem {
  id: string;
  kind: string;
  deltaGrant: number;
  deltaPaid: number;
  deltaReserved: number;
  balanceAfterAvailable: number;
  refType: string | null;
  refId: string | null;
  meta: Record<string, unknown>;
  createdAt: number;
}

export interface CreditWalletSummary {
  grantBalance: number;
  paidBalance: number;
  reservedBalance: number;
  availableBalance: number;
  isUnlimited: boolean;
  pricing: Record<CoachTriggerMode, number>;
  recentLedger: CreditLedgerItem[];
}

export interface RedeemCodeResponse {
  ok: true;
  creditAmount: number;
  expiresAt: number | null;
  wallet: CreditWalletSummary;
}

export interface AdminRedemptionCodeRow {
  id: string;
  codePrefix: string;
  batchName: string;
  creditAmount: number;
  grantTtlDays: number | null;
  maxRedemptions: number;
  redeemedCount: number;
  startsAt: number | null;
  expiresAt: number | null;
  status: 'active' | 'disabled';
  createdAt: number;
}

export interface CreateRedemptionCodeRequest {
  mode: 'batch' | 'custom';
  customCode?: string;
  count?: number;
  batchName: string;
  creditAmount: number;
  maxRedemptions?: number;
  grantTtlDays?: number | null;
  expiresAt?: number | null;
}

export interface CreateRedemptionCodeResponse {
  ok: true;
  codes: string[];
  rows: AdminRedemptionCodeRow[];
}
