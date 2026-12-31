-- 弈境（go-coach）一期账号与资料系统 D1 Migration (SQLite)

-- 1. 用户主表
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  primary_email TEXT,
  primary_email_verified INTEGER NOT NULL DEFAULT 0,
  primary_phone TEXT,
  display_name TEXT NOT NULL DEFAULT '',
  avatar_key TEXT,
  role TEXT NOT NULL DEFAULT 'user',        -- 'user' | 'vip_unlimited' | 'admin'
  ai_access INTEGER NOT NULL DEFAULT 0,     -- 注册默认不授予云端 AI 权限，仅白名单/受邀/后续计费放行
  status TEXT NOT NULL DEFAULT 'active',    -- 'active' | 'suspended' | 'deleted'
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- 2. 多登录方式身份映射表（users 1 : N auth_identities）
CREATE TABLE IF NOT EXISTS auth_identities (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,                   -- 'email_otp' | 'apple' | 'google' | 'microsoft' | 'phone'
  provider_subject TEXT NOT NULL,
  email TEXT,
  email_verified INTEGER NOT NULL DEFAULT 0,
  is_private_relay INTEGER NOT NULL DEFAULT 0,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  last_used_at INTEGER NOT NULL,
  UNIQUE(provider, provider_subject)
);
CREATE INDEX IF NOT EXISTS idx_auth_identities_user ON auth_identities(user_id);
CREATE INDEX IF NOT EXISTS idx_auth_identities_email ON auth_identities(email) WHERE email IS NOT NULL;

-- 3. 服务端 Session（Cookie 仅存随机 Token 的 SHA-256 哈希）
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,                      -- token_hash (SHA-256 hex)
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_agent TEXT,
  device_hint TEXT,
  expires_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

-- 4. 邮箱 / 手机 OTP 挑战表（不存明文 OTP；code_ciphertext 仅用于有效期内重发同码）
CREATE TABLE IF NOT EXISTS otp_challenges (
  id TEXT PRIMARY KEY,
  channel TEXT NOT NULL,                    -- 'email' | 'phone'
  target TEXT NOT NULL,
  purpose TEXT NOT NULL,                    -- 'login' | 'bind'
  code_hash TEXT NOT NULL,                  -- HMAC-SHA256(code, OTP_PEPPER)
  code_ciphertext TEXT,                     -- AES-256-GCM 密文（消费/锁定后立即清空）
  code_iv TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  last_sent_at INTEGER NOT NULL,
  send_count INTEGER NOT NULL DEFAULT 1,
  last_provider TEXT,                       -- 'resend' | 'brevo' | 'dev'
  last_request_id TEXT,
  ip_hash TEXT,
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_otp_target_created ON otp_challenges(channel, target, created_at DESC);

-- 5. 共享禁发名单（永久退信 / 投诉后双通道同步拦截）
CREATE TABLE IF NOT EXISTS email_suppressions (
  email TEXT PRIMARY KEY,
  reason TEXT NOT NULL,
  provider TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- 6. 发信通道额度状态（Resend 耗尽时记录恢复时间，自动切 Brevo 并到期切回）
CREATE TABLE IF NOT EXISTS email_provider_state (
  provider TEXT PRIMARY KEY,
  quota_exhausted_until INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

-- 7. 发送限频事件日志（按邮箱 / IP 维度滑窗计数）
CREATE TABLE IF NOT EXISTS otp_rate_events (
  id TEXT PRIMARY KEY,
  scope_key TEXT NOT NULL,                  -- 'email:<hash>' | 'ip:<hash>'
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_otp_rate_scope_created ON otp_rate_events(scope_key, created_at);
