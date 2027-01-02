-- 弈境（go-coach）一键截图问题反馈与后台处理清单 D1 Migration (SQLite)
-- 1. 元数据表与截图 BLOB 表物理分离，确保管理端列表查询轻量不带图；
-- 2. 所有字段有严格约束，不关联用户账号（支持未登录反馈），不存放公开模型桶；
-- 3. 独立限速事件表用于同源 IP 滑窗限频，并可安全按时间清理旧截图而不丢失工单元数据。

CREATE TABLE IF NOT EXISTS feedback_reports (
  id TEXT PRIMARY KEY,
  report_code TEXT NOT NULL UNIQUE,
  client_request_id TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'resolved')),
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 1000),
  context_json TEXT NOT NULL CHECK (length(context_json) <= 512),
  view TEXT NOT NULL,
  submode TEXT NOT NULL DEFAULT 'none',
  move_num INTEGER NOT NULL DEFAULT 0 CHECK (move_num >= 0 AND move_num <= 10000),
  locale TEXT NOT NULL DEFAULT 'zh-CN',
  device TEXT NOT NULL DEFAULT 'other',
  app_mode TEXT NOT NULL DEFAULT 'tab',
  build_version TEXT NOT NULL DEFAULT 'dev',
  capture_mode TEXT NOT NULL DEFAULT 'none' CHECK (capture_mode IN ('none', 'auto', 'manual')),
  has_screenshot INTEGER NOT NULL DEFAULT 0 CHECK (has_screenshot IN (0, 1)),
  screenshot_mime TEXT,
  screenshot_bytes INTEGER NOT NULL DEFAULT 0 CHECK (screenshot_bytes >= 0 AND screenshot_bytes <= 524288),
  screenshot_width INTEGER NOT NULL DEFAULT 0 CHECK (screenshot_width >= 0 AND screenshot_width <= 2048),
  screenshot_height INTEGER NOT NULL DEFAULT 0 CHECK (screenshot_height >= 0 AND screenshot_height <= 2048),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_feedback_reports_created
  ON feedback_reports(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_feedback_reports_status_created
  ON feedback_reports(status, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS feedback_screenshots (
  report_id TEXT PRIMARY KEY REFERENCES feedback_reports(id) ON DELETE CASCADE,
  content_type TEXT NOT NULL CHECK (content_type IN ('image/webp', 'image/png', 'image/jpeg')),
  width INTEGER NOT NULL CHECK (width > 0 AND width <= 2048),
  height INTEGER NOT NULL CHECK (height > 0 AND height <= 2048),
  byte_length INTEGER NOT NULL CHECK (byte_length > 0 AND byte_length <= 524288),
  data BLOB NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_feedback_screenshots_created
  ON feedback_screenshots(created_at);

CREATE TABLE IF NOT EXISTS feedback_rate_events (
  id TEXT PRIMARY KEY,
  scope_key TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_feedback_rate_scope_created
  ON feedback_rate_events(scope_key, created_at);
