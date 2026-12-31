/**
 * Credit 不可变账本与单向状态机两阶段 AI 扣费（reserved -> settled | refunded）
 *
 * 安全不变式：
 * 1. 所有余额变更必写入 credit_ledger（带 UNIQUE idempotency_key 防重）；
 * 2. AI 预扣原子检查 (grant_balance + paid_balance - reserved_balance) >= amount；
 * 3. settle / refund 均先执行 `UPDATE credit_reservations SET status = ? WHERE id = ? AND status = 'reserved'`，
 *    仅在 changes === 1 时继续改动余额，彻底杜绝超时退款后迟到结算双扣；
 * 4. 扣费优先消耗最快过期的 grant 批次，再消耗永久 grant，最后消耗 paid。
 */
import {
  AI_CREDIT_COST,
  type CreditLedgerItem,
  type CreditWalletSummary,
  type LlmTokenUsage,
} from '../../shared/credits';
import type { CoachTriggerMode } from '../../shared/protocol';
import { generateId } from '../auth/crypto';

export const STALE_RESERVATION_MS = 10 * 60 * 1000;

interface WalletRow {
  user_id: string;
  grant_balance: number;
  paid_balance: number;
  reserved_balance: number;
  updated_at: number;
}

interface GrantRow {
  id: string;
  bucket: string;
  remaining_amount: number;
  expires_at: number | null;
}

export async function ensureWalletRow(
  db: D1Database,
  userId: string,
  now = Date.now(),
): Promise<WalletRow> {
  await db
    .prepare(
      `INSERT OR IGNORE INTO credit_wallets (user_id, grant_balance, paid_balance, reserved_balance, updated_at)
       VALUES (?, 0, 0, 0, ?)`,
    )
    .bind(userId, now)
    .run();

  const row = await db
    .prepare(
      `SELECT user_id, grant_balance, paid_balance, reserved_balance, updated_at
       FROM credit_wallets WHERE user_id = ?`,
    )
    .bind(userId)
    .first<WalletRow>();

  return (
    row ?? {
      user_id: userId,
      grant_balance: 0,
      paid_balance: 0,
      reserved_balance: 0,
      updated_at: now,
    }
  );
}

/** 退还超过 10 分钟仍停留在 reserved 的僵尸预扣 */
export async function refundStaleReservations(
  db: D1Database,
  userId: string,
  now = Date.now(),
): Promise<number> {
  const cutoff = now - STALE_RESERVATION_MS;
  const stale = await db
    .prepare(
      `SELECT id FROM credit_reservations
       WHERE user_id = ? AND status = 'reserved' AND created_at < ?
       LIMIT 20`,
    )
    .bind(userId, cutoff)
    .all<{ id: string }>();

  let refunded = 0;
  for (const row of stale.results ?? []) {
    const res = await refundAiCredits(db, {
      messageId: row.id,
      reason: 'stale_reservation_auto_refund',
      now,
    });
    if (res.refunded) refunded++;
  }
  return refunded;
}

/** 清理已到期的 grant 批次并同步扣减 grant_balance */
export async function expireDueGrants(
  db: D1Database,
  userId: string,
  now = Date.now(),
): Promise<number> {
  const due = await db
    .prepare(
      `SELECT id, bucket, remaining_amount, expires_at
       FROM credit_grants
       WHERE user_id = ? AND remaining_amount > 0 AND expires_at IS NOT NULL AND expires_at <= ?
       LIMIT 50`,
    )
    .bind(userId, now)
    .all<GrantRow>();

  let totalExpired = 0;
  for (const g of due.results ?? []) {
    const upd = await db
      .prepare('UPDATE credit_grants SET remaining_amount = 0 WHERE id = ? AND remaining_amount = ?')
      .bind(g.id, g.remaining_amount)
      .run();
    if ((upd.meta?.changes ?? 0) !== 1) continue;

    if (g.bucket === 'grant') {
      await db
        .prepare(
          `UPDATE credit_wallets
           SET grant_balance = MAX(0, grant_balance - ?), updated_at = ?
           WHERE user_id = ?`,
        )
        .bind(g.remaining_amount, now, userId)
        .run();
    } else {
      await db
        .prepare(
          `UPDATE credit_wallets
           SET paid_balance = MAX(0, paid_balance - ?), updated_at = ?
           WHERE user_id = ?`,
        )
        .bind(g.remaining_amount, now, userId)
        .run();
    }

    const w = await ensureWalletRow(db, userId, now);
    const avail = Math.max(0, w.grant_balance + w.paid_balance - w.reserved_balance);
    await db
      .prepare(
        `INSERT OR IGNORE INTO credit_ledger (
           id, user_id, idempotency_key, kind, delta_grant, delta_paid, delta_reserved,
           balance_after_available, ref_type, ref_id, meta_json, created_at
         ) VALUES (?, ?, ?, 'expire', ?, ?, 0, ?, 'credit_grant', ?, '{}', ?)`,
      )
      .bind(
        generateId('led'),
        userId,
        `expire:${g.id}`,
        g.bucket === 'grant' ? -g.remaining_amount : 0,
        g.bucket === 'paid' ? -g.remaining_amount : 0,
        avail,
        g.id,
        now,
      )
      .run();

    totalExpired += g.remaining_amount;
  }
  return totalExpired;
}

export async function getWalletSummary(
  db: D1Database,
  userId: string,
  isUnlimited: boolean,
  now = Date.now(),
): Promise<CreditWalletSummary> {
  await ensureWalletRow(db, userId, now);
  await refundStaleReservations(db, userId, now);
  await expireDueGrants(db, userId, now);

  const wallet = await ensureWalletRow(db, userId, now);
  const ledgerRows = await db
    .prepare(
      `SELECT id, kind, delta_grant, delta_paid, delta_reserved, balance_after_available,
              ref_type, ref_id, meta_json, created_at
       FROM credit_ledger
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT 30`,
    )
    .bind(userId)
    .all<{
      id: string;
      kind: string;
      delta_grant: number;
      delta_paid: number;
      delta_reserved: number;
      balance_after_available: number;
      ref_type: string | null;
      ref_id: string | null;
      meta_json: string;
      created_at: number;
    }>();

  const recentLedger: CreditLedgerItem[] = (ledgerRows.results ?? []).map((r) => {
    let meta: Record<string, unknown> = {};
    try {
      const parsed: unknown = JSON.parse(r.meta_json || '{}');
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        meta = parsed as Record<string, unknown>;
      }
    } catch {
      meta = {};
    }
    return {
      id: r.id,
      kind: r.kind,
      deltaGrant: r.delta_grant,
      deltaPaid: r.delta_paid,
      deltaReserved: r.delta_reserved,
      balanceAfterAvailable: r.balance_after_available,
      refType: r.ref_type,
      refId: r.ref_id,
      meta,
      createdAt: r.created_at,
    };
  });

  return {
    grantBalance: wallet.grant_balance,
    paidBalance: wallet.paid_balance,
    reservedBalance: wallet.reserved_balance,
    availableBalance: Math.max(
      0,
      wallet.grant_balance + wallet.paid_balance - wallet.reserved_balance,
    ),
    isUnlimited,
    pricing: { ...AI_CREDIT_COST },
    recentLedger,
  };
}

export async function grantCredits(
  db: D1Database,
  args: {
    userId: string;
    bucket: 'grant' | 'paid';
    amount: number;
    sourceType: 'signup_bonus' | 'redeem_code' | 'purchase' | 'subscription' | 'admin_adjust';
    sourceRef: string;
    expiresAt?: number | null;
    idempotencyKey: string;
    kind?: 'grant' | 'redeem' | 'purchase' | 'admin_adjust';
    meta?: Record<string, unknown>;
    now?: number;
  },
): Promise<{ grantId: string; wallet: WalletRow; duplicate: boolean }> {
  const now = args.now ?? Date.now();
  const grantId = generateId('grt');
  const ledgerId = generateId('led');
  const deltaGrant = args.bucket === 'grant' ? args.amount : 0;
  const deltaPaid = args.bucket === 'paid' ? args.amount : 0;
  const metaJson = JSON.stringify(args.meta ?? {});

  // 单一 D1 原子批次：幂等校验、发放批次、钱包更新与流水入账同事务执行，杜绝重复加余额
  let results: D1Result[];
  try {
    results = await db.batch([
      db
        .prepare(
          `INSERT OR IGNORE INTO credit_wallets (user_id, grant_balance, paid_balance, reserved_balance, updated_at)
           VALUES (?, 0, 0, 0, ?)`,
        )
        .bind(args.userId, now),
      db
        .prepare(
          `INSERT INTO credit_grants (id, user_id, source_type, source_ref, bucket, initial_amount, remaining_amount, expires_at, created_at)
           SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
           WHERE NOT EXISTS (SELECT 1 FROM credit_ledger WHERE idempotency_key = ?)`,
        )
        .bind(
          grantId,
          args.userId,
          args.sourceType,
          args.sourceRef,
          args.bucket,
          args.amount,
          args.amount,
          args.expiresAt ?? null,
          now,
          args.idempotencyKey,
        ),
      db
        .prepare(
          `UPDATE credit_wallets
           SET grant_balance = grant_balance + ?,
               paid_balance = paid_balance + ?,
               updated_at = ?
           WHERE user_id = ?
             AND EXISTS (SELECT 1 FROM credit_grants WHERE id = ?)`,
        )
        .bind(deltaGrant, deltaPaid, now, args.userId, grantId),
      db
        .prepare(
          `INSERT INTO credit_ledger (
             id, user_id, idempotency_key, kind, delta_grant, delta_paid, delta_reserved,
             balance_after_available, ref_type, ref_id, meta_json, created_at
           )
           SELECT ?, ?, ?, ?, ?, ?, 0,
                  MAX(0, grant_balance + paid_balance - reserved_balance),
                  ?, ?, ?, ?
           FROM credit_wallets
           WHERE user_id = ?
             AND EXISTS (SELECT 1 FROM credit_grants WHERE id = ?)`,
        )
        .bind(
          ledgerId,
          args.userId,
          args.idempotencyKey,
          args.kind ?? 'grant',
          deltaGrant,
          deltaPaid,
          args.sourceType,
          args.sourceRef,
          metaJson,
          now,
          args.userId,
          grantId,
        ),
    ]);
  } catch {
    return {
      grantId: args.sourceRef,
      wallet: await ensureWalletRow(db, args.userId, now),
      duplicate: true,
    };
  }

  const inserted = (results[3]?.meta?.changes ?? 0) === 1;
  const wallet = await ensureWalletRow(db, args.userId, now);
  if (!inserted) {
    return { grantId: args.sourceRef, wallet, duplicate: true };
  }

  return { grantId, wallet, duplicate: false };
}

export async function reserveAiCredits(
  db: D1Database,
  args: {
    messageId: string;
    userId: string;
    mode: CoachTriggerMode;
    amount: number;
    now?: number;
  },
): Promise<
  | { ok: true; available: number }
  | { ok: false; insufficient: true; available: number }
> {
  const now = args.now ?? Date.now();
  await ensureWalletRow(db, args.userId, now);
  await expireDueGrants(db, args.userId, now);

  if (args.amount <= 0) {
    const w = await ensureWalletRow(db, args.userId, now);
    return { ok: true, available: Math.max(0, w.grant_balance + w.paid_balance - w.reserved_balance) };
  }

  // 先原子校验并冻结余额
  const upd = await db
    .prepare(
      `UPDATE credit_wallets
       SET reserved_balance = reserved_balance + ?, updated_at = ?
       WHERE user_id = ? AND (grant_balance + paid_balance - reserved_balance) >= ?`,
    )
    .bind(args.amount, now, args.userId, args.amount)
    .run();

  if ((upd.meta?.changes ?? 0) !== 1) {
    const w = await ensureWalletRow(db, args.userId, now);
    return {
      ok: false,
      insufficient: true,
      available: Math.max(0, w.grant_balance + w.paid_balance - w.reserved_balance),
    };
  }

  try {
    await db
      .prepare(
        `INSERT INTO credit_reservations (id, user_id, mode, reserved_amount, actual_amount, status, meta_json, created_at, settled_at)
         VALUES (?, ?, ?, ?, NULL, 'reserved', '{}', ?, NULL)`,
      )
      .bind(args.messageId, args.userId, args.mode, args.amount, now)
      .run();
  } catch {
    // 若同一 messageId 重复预扣，立刻回滚刚才增加的冻结额
    await db
      .prepare(
        `UPDATE credit_wallets
         SET reserved_balance = MAX(0, reserved_balance - ?), updated_at = ?
         WHERE user_id = ?`,
      )
      .bind(args.amount, now, args.userId)
      .run();
    const w = await ensureWalletRow(db, args.userId, now);
    return {
      ok: true,
      available: Math.max(0, w.grant_balance + w.paid_balance - w.reserved_balance),
    };
  }

  const w = await ensureWalletRow(db, args.userId, now);
  const avail = Math.max(0, w.grant_balance + w.paid_balance - w.reserved_balance);

  await db
    .prepare(
      `INSERT OR IGNORE INTO credit_ledger (
         id, user_id, idempotency_key, kind, delta_grant, delta_paid, delta_reserved,
         balance_after_available, ref_type, ref_id, meta_json, created_at
       ) VALUES (?, ?, ?, 'ai_reserve', 0, 0, ?, ?, 'coach_message', ?, ?, ?)`,
    )
    .bind(
      generateId('led'),
      args.userId,
      `reserve:${args.messageId}`,
      args.amount,
      avail,
      args.messageId,
      JSON.stringify({ mode: args.mode }),
      now,
    )
    .run();

  return { ok: true, available: avail };
}

export async function settleAiCredits(
  db: D1Database,
  args: {
    messageId: string;
    actualAmount?: number;
    usage?: LlmTokenUsage;
    now?: number;
  },
): Promise<{ settled: boolean; available: number | null }> {
  const now = args.now ?? Date.now();
  const resv = await db
    .prepare(
      `SELECT id, user_id, mode, reserved_amount, status
       FROM credit_reservations WHERE id = ?`,
    )
    .bind(args.messageId)
    .first<{ id: string; user_id: string; mode: string; reserved_amount: number; status: string }>();

  if (!resv || resv.status !== 'reserved') {
    return { settled: false, available: null };
  }

  const charge = Math.max(0, Math.min(resv.reserved_amount, args.actualAmount ?? resv.reserved_amount));
  const metaJson = JSON.stringify({
    mode: resv.mode,
    ...(args.usage ? { usage: args.usage } : {}),
  });

  // 单向状态迁移：reserved -> settled，防超时退款后迟到响应再扣一次
  const transition = await db
    .prepare(
      `UPDATE credit_reservations
       SET status = 'settled', actual_amount = ?, settled_at = ?, meta_json = ?
       WHERE id = ? AND status = 'reserved'`,
    )
    .bind(charge, now, metaJson, args.messageId)
    .run();

  if ((transition.meta?.changes ?? 0) !== 1) {
    return { settled: false, available: null };
  }

  // 按快过期 grant -> 永久 grant -> paid 顺序扣减批次
  let remaining = charge;
  let deltaGrant = 0;
  let deltaPaid = 0;

  if (remaining > 0) {
    const grantRows = await db
      .prepare(
        `SELECT id, bucket, remaining_amount, expires_at
         FROM credit_grants
         WHERE user_id = ? AND remaining_amount > 0 AND (expires_at IS NULL OR expires_at > ?)
         ORDER BY
           CASE WHEN bucket = 'grant' AND expires_at IS NOT NULL THEN 0
                WHEN bucket = 'grant' THEN 1
                ELSE 2 END,
           expires_at ASC,
           created_at ASC`,
      )
      .bind(resv.user_id, now)
      .all<GrantRow>();

    for (const g of grantRows.results ?? []) {
      if (remaining <= 0) break;
      const take = Math.min(remaining, g.remaining_amount);
      await db
        .prepare('UPDATE credit_grants SET remaining_amount = remaining_amount - ? WHERE id = ?')
        .bind(take, g.id)
        .run();
      if (g.bucket === 'grant') deltaGrant -= take;
      else deltaPaid -= take;
      remaining -= take;
    }

    // 兜底：若存在账本与批次微小差异，继续从 grant_balance / paid_balance 扣足
    if (remaining > 0) {
      const wBefore = await ensureWalletRow(db, resv.user_id, now);
      const fromGrant = Math.min(remaining, Math.max(0, wBefore.grant_balance + deltaGrant));
      deltaGrant -= fromGrant;
      remaining -= fromGrant;
      if (remaining > 0) {
        deltaPaid -= Math.min(remaining, Math.max(0, wBefore.paid_balance + deltaPaid));
      }
    }
  }

  await db
    .prepare(
      `UPDATE credit_wallets
       SET grant_balance = MAX(0, grant_balance + ?),
           paid_balance = MAX(0, paid_balance + ?),
           reserved_balance = MAX(0, reserved_balance - ?),
           updated_at = ?
       WHERE user_id = ?`,
    )
    .bind(deltaGrant, deltaPaid, resv.reserved_amount, now, resv.user_id)
    .run();

  const w = await ensureWalletRow(db, resv.user_id, now);
  const avail = Math.max(0, w.grant_balance + w.paid_balance - w.reserved_balance);

  await db
    .prepare(
      `INSERT OR IGNORE INTO credit_ledger (
         id, user_id, idempotency_key, kind, delta_grant, delta_paid, delta_reserved,
         balance_after_available, ref_type, ref_id, meta_json, created_at
       ) VALUES (?, ?, ?, 'ai_settle', ?, ?, ?, ?, 'coach_message', ?, ?, ?)`,
    )
    .bind(
      generateId('led'),
      resv.user_id,
      `settle:${args.messageId}`,
      deltaGrant,
      deltaPaid,
      -resv.reserved_amount,
      avail,
      args.messageId,
      metaJson,
      now,
    )
    .run();

  return { settled: true, available: avail };
}

export async function refundAiCredits(
  db: D1Database,
  args: {
    messageId: string;
    reason: string;
    now?: number;
  },
): Promise<{ refunded: boolean; available: number | null }> {
  const now = args.now ?? Date.now();
  const resv = await db
    .prepare(
      `SELECT id, user_id, mode, reserved_amount, status
       FROM credit_reservations WHERE id = ?`,
    )
    .bind(args.messageId)
    .first<{ id: string; user_id: string; mode: string; reserved_amount: number; status: string }>();

  if (!resv || resv.status !== 'reserved') {
    return { refunded: false, available: null };
  }

  const metaJson = JSON.stringify({ mode: resv.mode, reason: args.reason });

  // 单向状态迁移：reserved -> refunded
  const transition = await db
    .prepare(
      `UPDATE credit_reservations
       SET status = 'refunded', actual_amount = 0, settled_at = ?, meta_json = ?
       WHERE id = ? AND status = 'reserved'`,
    )
    .bind(now, metaJson, args.messageId)
    .run();

  if ((transition.meta?.changes ?? 0) !== 1) {
    return { refunded: false, available: null };
  }

  await db
    .prepare(
      `UPDATE credit_wallets
       SET reserved_balance = MAX(0, reserved_balance - ?), updated_at = ?
       WHERE user_id = ?`,
    )
    .bind(resv.reserved_amount, now, resv.user_id)
    .run();

  const w = await ensureWalletRow(db, resv.user_id, now);
  const avail = Math.max(0, w.grant_balance + w.paid_balance - w.reserved_balance);

  await db
    .prepare(
      `INSERT OR IGNORE INTO credit_ledger (
         id, user_id, idempotency_key, kind, delta_grant, delta_paid, delta_reserved,
         balance_after_available, ref_type, ref_id, meta_json, created_at
       ) VALUES (?, ?, ?, 'ai_refund', 0, 0, ?, ?, 'coach_message', ?, ?, ?)`,
    )
    .bind(
      generateId('led'),
      resv.user_id,
      `refund:${args.messageId}`,
      -resv.reserved_amount,
      avail,
      args.messageId,
      metaJson,
      now,
    )
    .run();

  return { refunded: true, available: avail };
}

/** 管理员/无限账号免扣点调用，仍记真实 token 成本用于毛利核算 */
export async function recordUnlimitedAiUsage(
  db: D1Database,
  args: {
    userId: string;
    messageId: string;
    mode: CoachTriggerMode;
    usage?: LlmTokenUsage;
    now?: number;
  },
): Promise<void> {
  const now = args.now ?? Date.now();
  const w = await ensureWalletRow(db, args.userId, now);
  const avail = Math.max(0, w.grant_balance + w.paid_balance - w.reserved_balance);
  await db
    .prepare(
      `INSERT OR IGNORE INTO credit_ledger (
         id, user_id, idempotency_key, kind, delta_grant, delta_paid, delta_reserved,
         balance_after_available, ref_type, ref_id, meta_json, created_at
       ) VALUES (?, ?, ?, 'ai_usage_unlimited', 0, 0, 0, ?, 'coach_message', ?, ?, ?)`,
    )
    .bind(
      generateId('led'),
      args.userId,
      `unlimited:${args.messageId}`,
      avail,
      args.messageId,
      JSON.stringify({ mode: args.mode, ...(args.usage ? { usage: args.usage } : {}) }),
      now,
    )
    .run()
    .catch(() => {});
}
