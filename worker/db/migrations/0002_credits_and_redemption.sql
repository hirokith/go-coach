-- 弈境（go-coach）Credit 积分账本、预扣状态机与兑换码系统 D1 Migration (SQLite)

-- 1. Credit 钱包快照（单用户一行，原子条件扣减防超扣）
CREATE TABLE IF NOT EXISTS credit_wallets (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  grant_balance INTEGER NOT NULL DEFAULT 0 CHECK (grant_balance >= 0),
  paid_balance INTEGER NOT NULL DEFAULT 0 CHECK (paid_balance >= 0),
  reserved_balance INTEGER NOT NULL DEFAULT 0 CHECK (reserved_balance >= 0),
  updated_at INTEGER NOT NULL
);

-- 2. Credit 额度批次（支持到期时间与来源追踪，扣费优先消耗最快过期批次）
CREATE TABLE IF NOT EXISTS credit_grants (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_type TEXT NOT NULL,                -- 'signup_bonus' | 'redeem_code' | 'purchase' | 'subscription' | 'admin_adjust'
  source_ref TEXT NOT NULL,
  bucket TEXT NOT NULL,                     -- 'grant' | 'paid'
  initial_amount INTEGER NOT NULL CHECK (initial_amount > 0),
  remaining_amount INTEGER NOT NULL CHECK (remaining_amount >= 0),
  expires_at INTEGER,                       -- NULL 表示永久有效
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_credit_grants_available
  ON credit_grants(user_id, remaining_amount, expires_at);

-- 3. AI 调用预扣单向状态机（reserved -> settled | refunded，杜绝超时退款后迟到结算双扣）
CREATE TABLE IF NOT EXISTS credit_reservations (
  id TEXT PRIMARY KEY,                      -- 对应 messageId
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mode TEXT NOT NULL,                       -- 'move_review' | 'free_question' | 'game_summary'
  reserved_amount INTEGER NOT NULL CHECK (reserved_amount > 0),
  actual_amount INTEGER,
  status TEXT NOT NULL DEFAULT 'reserved',  -- 'reserved' | 'settled' | 'refunded'
  meta_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  settled_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_credit_reservations_user_status
  ON credit_reservations(user_id, status, created_at);

-- 4. Credit 不可变流水账本（所有变动只追加不改删，idempotency_key 防重）
CREATE TABLE IF NOT EXISTS credit_ledger (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,                       -- 'grant' | 'redeem' | 'purchase' | 'ai_reserve' | 'ai_settle' | 'ai_refund' | 'ai_usage_unlimited' | 'expire' | 'admin_adjust'
  delta_grant INTEGER NOT NULL DEFAULT 0,
  delta_paid INTEGER NOT NULL DEFAULT 0,
  delta_reserved INTEGER NOT NULL DEFAULT 0,
  balance_after_available INTEGER NOT NULL,
  ref_type TEXT,
  ref_id TEXT,
  meta_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_credit_ledger_user_created
  ON credit_ledger(user_id, created_at DESC);

-- 5. 兑换码表（支持单次专属卡密 & 限次公开活动码，库内不存明文）
CREATE TABLE IF NOT EXISTS redemption_codes (
  id TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL UNIQUE,
  code_prefix TEXT NOT NULL,
  batch_name TEXT NOT NULL,
  credit_amount INTEGER NOT NULL CHECK (credit_amount > 0),
  grant_ttl_days INTEGER,
  max_redemptions INTEGER NOT NULL DEFAULT 1,
  redeemed_count INTEGER NOT NULL DEFAULT 0 CHECK (redeemed_count <= max_redemptions),
  per_user_limit INTEGER NOT NULL DEFAULT 1,
  starts_at INTEGER,
  expires_at INTEGER,
  status TEXT NOT NULL DEFAULT 'active',    -- 'active' | 'disabled'
  created_at INTEGER NOT NULL
);

-- 6. 兑换核销记录（防同用户重复刷通用码）
CREATE TABLE IF NOT EXISTS redemption_claims (
  id TEXT PRIMARY KEY,
  code_id TEXT NOT NULL REFERENCES redemption_codes(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  grant_id TEXT NOT NULL REFERENCES credit_grants(id),
  created_at INTEGER NOT NULL,
  UNIQUE(code_id, user_id)
);

-- 7. 商业订单表（预留 Stripe / LemonSqueezy / 微信支付宝扩展）
CREATE TABLE IF NOT EXISTS billing_orders (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  provider TEXT NOT NULL,
  provider_order_id TEXT NOT NULL,
  sku_id TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL,
  credit_amount INTEGER NOT NULL,
  status TEXT NOT NULL,
  raw_webhook_json TEXT,
  created_at INTEGER NOT NULL,
  paid_at INTEGER,
  UNIQUE(provider, provider_order_id)
);
