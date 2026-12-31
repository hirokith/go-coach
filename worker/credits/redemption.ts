/**
 * 兑换码并发安全核销与管理员发码逻辑
 *
 * 严格防并发超发：
 * 1. 先单条原子 UPDATE 占用名额（同时校验 status、expires_at、redeemed_count < max_redemptions 及 NOT EXISTS claim）；
 * 2. 插入 redemption_claims 时若同用户并发命中 UNIQUE(code_id, user_id)，立刻补偿 redeemed_count - 1；
 * 3. 只有占坑与记录 claim 都成功后，才调用 grantCredits 写入批次与账本。
 */
import {
  type AdminRedemptionCodeRow,
  type CreateRedemptionCodeRequest,
  MAX_REDEMPTION_CREDIT_AMOUNT,
  normalizeRedemptionCode,
} from '../../shared/credits';
import { generateId, sha256Hex } from '../auth/crypto';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const DAY_MS = 24 * 60 * 60 * 1000;

interface CodeRow {
  id: string;
  code_hash: string;
  code_prefix: string;
  batch_name: string;
  credit_amount: number;
  grant_ttl_days: number | null;
  max_redemptions: number;
  redeemed_count: number;
  starts_at: number | null;
  expires_at: number | null;
  status: string;
  created_at: number;
}

function generateReadableCode(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let raw = '';
  for (let i = 0; i < 8; i++) {
    raw += CODE_ALPHABET[bytes[i]! % CODE_ALPHABET.length]!;
  }
  return `GO-${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
}

function mapAdminRow(r: CodeRow): AdminRedemptionCodeRow {
  return {
    id: r.id,
    codePrefix: r.code_prefix,
    batchName: r.batch_name,
    creditAmount: r.credit_amount,
    grantTtlDays: r.grant_ttl_days,
    maxRedemptions: r.max_redemptions,
    redeemedCount: r.redeemed_count,
    startsAt: r.starts_at,
    expiresAt: r.expires_at,
    status: r.status === 'disabled' ? 'disabled' : 'active',
    createdAt: r.created_at,
  };
}

export async function redeemCodeForUser(
  db: D1Database,
  args: { userId: string; rawCode: string; now?: number },
): Promise<
  | { ok: true; codeId: string; creditAmount: number; expiresAt: number | null }
  | { ok: false; status: number; error: string }
> {
  const now = args.now ?? Date.now();
  const normalized = normalizeRedemptionCode(args.rawCode);
  if (normalized.length < 4 || normalized.length > 40) {
    return { ok: false, status: 400, error: '请输入有效的兑换码' };
  }

  const codeHash = await sha256Hex(`redeem:${normalized}`);
  const row = await db
    .prepare(
      `SELECT id, code_hash, code_prefix, batch_name, credit_amount, grant_ttl_days,
              max_redemptions, redeemed_count, starts_at, expires_at, status, created_at
       FROM redemption_codes WHERE code_hash = ?`,
    )
    .bind(codeHash)
    .first<CodeRow>();

  if (!row) {
    return { ok: false, status: 404, error: '兑换码不存在，请检查是否输入正确' };
  }
  if (row.status !== 'active') {
    return { ok: false, status: 400, error: '该兑换码已停用' };
  }
  if (row.starts_at !== null && row.starts_at > now) {
    return { ok: false, status: 400, error: '该兑换码尚未到可用时间' };
  }
  if (row.expires_at !== null && row.expires_at <= now) {
    return { ok: false, status: 400, error: '该兑换码已过期' };
  }

  const grantId = generateId('grt');
  const claimId = generateId('clm');
  const ledgerId = generateId('led');
  const grantExpiresAt =
    row.grant_ttl_days && row.grant_ttl_days > 0 ? now + row.grant_ttl_days * DAY_MS : null;
  const idempotencyKey = `redeem:${row.id}:${args.userId}`;
  const metaJson = JSON.stringify({ batchName: row.batch_name, codePrefix: row.code_prefix });

  // 单一 D1 原子批次（同一 SQLite 事务）：条件占位、领取记录、发放批次、钱包与流水全成或全回滚
  let batchResults: D1Result[];
  try {
    batchResults = await db.batch([
      db
        .prepare(
          `INSERT OR IGNORE INTO credit_wallets (user_id, grant_balance, paid_balance, reserved_balance, updated_at)
           VALUES (?, 0, 0, 0, ?)`,
        )
        .bind(args.userId, now),
      db
        .prepare(
          `INSERT INTO credit_grants (
             id, user_id, source_type, source_ref, bucket, initial_amount, remaining_amount, expires_at, created_at
           )
           SELECT ?, ?, 'redeem_code', id, 'grant', credit_amount, credit_amount, ?, ?
           FROM redemption_codes
           WHERE id = ?
             AND status = 'active'
             AND redeemed_count < max_redemptions
             AND (starts_at IS NULL OR starts_at <= ?)
             AND (expires_at IS NULL OR expires_at > ?)
             AND NOT EXISTS (
               SELECT 1 FROM redemption_claims WHERE code_id = ? AND user_id = ?
             )`,
        )
        .bind(grantId, args.userId, grantExpiresAt, now, row.id, now, now, row.id, args.userId),
      db
        .prepare(
          `INSERT INTO redemption_claims (id, code_id, user_id, grant_id, created_at)
           SELECT ?, ?, ?, ?, ?
           WHERE EXISTS (SELECT 1 FROM credit_grants WHERE id = ?)`,
        )
        .bind(claimId, row.id, args.userId, grantId, now, grantId),
      db
        .prepare(
          `UPDATE redemption_codes
           SET redeemed_count = redeemed_count + 1
           WHERE id = ?
             AND EXISTS (SELECT 1 FROM redemption_claims WHERE id = ?)`,
        )
        .bind(row.id, claimId),
      db
        .prepare(
          `UPDATE credit_wallets
           SET grant_balance = grant_balance + ?, updated_at = ?
           WHERE user_id = ?
             AND EXISTS (SELECT 1 FROM redemption_claims WHERE id = ?)`,
        )
        .bind(row.credit_amount, now, args.userId, claimId),
      db
        .prepare(
          `INSERT INTO credit_ledger (
             id, user_id, idempotency_key, kind, delta_grant, delta_paid, delta_reserved,
             balance_after_available, ref_type, ref_id, meta_json, created_at
           )
           SELECT ?, ?, ?, 'redeem', ?, 0, 0,
                  MAX(0, grant_balance + paid_balance - reserved_balance),
                  'redeem_code', ?, ?, ?
           FROM credit_wallets
           WHERE user_id = ?
             AND EXISTS (SELECT 1 FROM redemption_claims WHERE id = ?)`,
        )
        .bind(ledgerId, args.userId, idempotencyKey, row.credit_amount, row.id, metaJson, now, args.userId, claimId),
    ]);
  } catch {
    const alreadyClaimed = await db
      .prepare('SELECT id FROM redemption_claims WHERE code_id = ? AND user_id = ?')
      .bind(row.id, args.userId)
      .first<{ id: string }>();
    if (alreadyClaimed) {
      return { ok: false, status: 409, error: '你已经兑换过此兑换码' };
    }
    return { ok: false, status: 409, error: '该兑换码已被领完' };
  }

  if ((batchResults[2]?.meta?.changes ?? 0) !== 1) {
    const alreadyClaimed = await db
      .prepare('SELECT id FROM redemption_claims WHERE code_id = ? AND user_id = ?')
      .bind(row.id, args.userId)
      .first<{ id: string }>();
    if (alreadyClaimed) {
      return { ok: false, status: 409, error: '你已经兑换过此兑换码' };
    }
    const latest = await db
      .prepare('SELECT status, starts_at, expires_at FROM redemption_codes WHERE id = ?')
      .bind(row.id)
      .first<{ status: string; starts_at: number | null; expires_at: number | null }>();
    if (latest && latest.status !== 'active') {
      return { ok: false, status: 400, error: '该兑换码已停用' };
    }
    if (latest?.starts_at !== null && latest?.starts_at !== undefined && latest.starts_at > now) {
      return { ok: false, status: 400, error: '该兑换码尚未到可用时间' };
    }
    if (latest?.expires_at !== null && latest?.expires_at !== undefined && latest.expires_at <= now) {
      return { ok: false, status: 400, error: '该兑换码已过期' };
    }
    return { ok: false, status: 409, error: '该兑换码已被领完' };
  }

  return {
    ok: true,
    codeId: row.id,
    creditAmount: row.credit_amount,
    expiresAt: grantExpiresAt,
  };
}

export async function createRedemptionCodes(
  db: D1Database,
  req: CreateRedemptionCodeRequest,
  now = Date.now(),
): Promise<
  | { ok: true; codes: string[]; rows: AdminRedemptionCodeRow[] }
  | { ok: false; status: number; error: string }
> {
  const batchName = (req.batchName ?? '').trim().slice(0, 60) || 'manual';
  const creditAmount = Math.floor(Number(req.creditAmount));
  if (!Number.isFinite(creditAmount) || creditAmount < 1 || creditAmount > MAX_REDEMPTION_CREDIT_AMOUNT) {
    return { ok: false, status: 400, error: '点数需在 1–1000000 之间' };
  }
  const grantTtlDays =
    req.grantTtlDays !== null && req.grantTtlDays !== undefined && req.grantTtlDays > 0
      ? Math.min(3650, Math.floor(req.grantTtlDays))
      : null;
  const expiresAt =
    req.expiresAt !== null && req.expiresAt !== undefined && req.expiresAt > now
      ? Math.floor(req.expiresAt)
      : null;

  const plainCodes: string[] = [];
  let maxRedemptions = 1;

  if (req.mode === 'custom') {
    const normalized = normalizeRedemptionCode(req.customCode ?? '');
    if (normalized.length < 4 || normalized.length > 32 || !/^[A-Z0-9]+$/.test(normalized)) {
      return { ok: false, status: 400, error: '自定义活动码需为 4–32 位字母或数字' };
    }
    maxRedemptions = Math.max(1, Math.min(100_000, Math.floor(Number(req.maxRedemptions ?? 1))));
    plainCodes.push(normalized);
  } else {
    const count = Math.max(1, Math.min(50, Math.floor(Number(req.count ?? 1))));
    maxRedemptions = 1;
    const seen = new Set<string>();
    while (plainCodes.length < count) {
      const c = generateReadableCode();
      const norm = normalizeRedemptionCode(c);
      if (seen.has(norm)) continue;
      seen.add(norm);
      plainCodes.push(c);
    }
  }

  const createdRows: AdminRedemptionCodeRow[] = [];
  for (const plain of plainCodes) {
    const normalized = normalizeRedemptionCode(plain);
    const codeHash = await sha256Hex(`redeem:${normalized}`);
    const prefix = normalized.slice(0, 4);
    const id = generateId('rcd');

    try {
      await db
        .prepare(
          `INSERT INTO redemption_codes (
             id, code_hash, code_prefix, batch_name, credit_amount, grant_ttl_days,
             max_redemptions, redeemed_count, per_user_limit, starts_at, expires_at, status, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1, NULL, ?, 'active', ?)`,
        )
        .bind(id, codeHash, prefix, batchName, creditAmount, grantTtlDays, maxRedemptions, expiresAt, now)
        .run();
    } catch {
      return { ok: false, status: 409, error: `兑换码 ${plain} 已存在，请换一个` };
    }

    createdRows.push({
      id,
      codePrefix: prefix,
      batchName,
      creditAmount,
      grantTtlDays,
      maxRedemptions,
      redeemedCount: 0,
      startsAt: null,
      expiresAt,
      status: 'active',
      createdAt: now,
    });
  }

  return { ok: true, codes: plainCodes, rows: createdRows };
}

export async function listRedemptionCodes(
  db: D1Database,
  limit = 50,
): Promise<AdminRedemptionCodeRow[]> {
  const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
  const res = await db
    .prepare(
      `SELECT id, code_hash, code_prefix, batch_name, credit_amount, grant_ttl_days,
              max_redemptions, redeemed_count, starts_at, expires_at, status, created_at
       FROM redemption_codes
       ORDER BY created_at DESC
       LIMIT ?`,
    )
    .bind(safeLimit)
    .all<CodeRow>();
  return (res.results ?? []).map(mapAdminRow);
}

export async function setRedemptionCodeStatus(
  db: D1Database,
  id: string,
  status: 'active' | 'disabled',
): Promise<boolean> {
  const res = await db
    .prepare('UPDATE redemption_codes SET status = ? WHERE id = ?')
    .bind(status, id)
    .run();
  return (res.meta?.changes ?? 0) === 1;
}
