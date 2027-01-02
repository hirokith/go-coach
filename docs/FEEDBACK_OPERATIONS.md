# 问题反馈闭环：D1 迁移与旧截图清理指引

## 1. 表结构与存储策略

新增迁移文件：`worker/db/migrations/0004_feedback_reports.sql`（未修改已有 `0001`–`0003` 迁移）。

- `feedback_reports`：仅保存工单编号（`report_code`）、幂等键（`client_request_id`）、状态（`open` / `in_progress` / `resolved`）、纯文本描述（≤ 1000 字符）、闭集上下文 JSON（≤ 512 字节）、截图元数据（MIME、宽高、字节数）及时间戳。**不关联用户账号**，支持未登录提交。
- `feedback_screenshots`：独立存放压缩后的静态图片 BLOB（WebP / PNG / JPEG，服务端硬上限 `512 KiB`，客户端目标 `≤ 360 KiB`）。与列表表物理分离，确保管理端列表查询**零图片 IO**；详情页按需通过鉴权接口私有读取（`Cache-Control: private, no-store`）。**不存入公开模型桶 `MODEL_BUCKET`**。
- `feedback_rate_events`：仅存 IP 的 SHA-256 哈希作用域与时间戳，用于 D1 滑窗限速（10 分钟 5 次 / 24 小时 20 次），写入时自动清理过期事件。

## 2. 应用迁移步骤

### 本地开发 D1

```bash
corepack pnpm exec wrangler d1 migrations apply go-coach-auth --local
```

### 生产环境 D1（需人工确认后执行）

```bash
# 先查看待执行迁移
corepack pnpm exec wrangler d1 migrations list go-coach-auth --remote

# 确认仅包含 0004_feedback_reports.sql 后执行
corepack pnpm exec wrangler d1 migrations apply go-coach-auth --remote
```

### 验证表与索引

```bash
corepack pnpm exec wrangler d1 execute go-coach-auth --local --command \
  "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'feedback_%' ORDER BY name;"
```

预期返回：`feedback_rate_events`、`feedback_reports`、`feedback_screenshots`。

## 3. 查看截图占用与清理旧截图

清理操作只删除 `feedback_screenshots` 中的二进制图片数据，**保留 `feedback_reports` 元数据**。后台打开对应工单时，界面会自动显示「旧截图已按策略清理，仅保留工单元数据」。

### 统计当前截图数量与总容量

```sql
SELECT
  COUNT(*) AS screenshot_count,
  ROUND(COALESCE(SUM(byte_length), 0) / 1024.0 / 1024.0, 2) AS total_mib,
  MIN(datetime(created_at / 1000, 'unixepoch')) AS oldest_utc,
  MAX(datetime(created_at / 1000, 'unixepoch')) AS newest_utc
FROM feedback_screenshots;
```

### 清理已解决超过 30 天的截图

```sql
DELETE FROM feedback_screenshots
WHERE report_id IN (
  SELECT id FROM feedback_reports
  WHERE status = 'resolved'
    AND updated_at < (unixepoch() - 30 * 86400) * 1000
);
```

### 清理所有超过 90 天的历史截图

```sql
DELETE FROM feedback_screenshots
WHERE created_at < (unixepoch() - 90 * 86400) * 1000;
```

### 清理过期 D1 限速事件（平时提交时也会自动修剪）

```sql
DELETE FROM feedback_rate_events
WHERE created_at < (unixepoch() - 86400) * 1000;
```

线上执行示例（将 `--local` 替换为 `--remote` 即可）：

```bash
corepack pnpm exec wrangler d1 execute go-coach-auth --local --command \
  "DELETE FROM feedback_screenshots WHERE report_id IN (SELECT id FROM feedback_reports WHERE status = 'resolved' AND updated_at < (unixepoch() - 30 * 86400) * 1000);"
```

## 4. 限速配置说明

`wrangler.jsonc` 新增 `FEEDBACK_LIMIT` Rate Limiting binding（`namespace_id: "71004"`，60 秒 8 次），与 D1 滑窗限速（10 分钟 5 次 / 24 小时 20 次）共同构成双层防刷。如在部署前需要调整频率，可同步修改 `wrangler.jsonc` 与 `worker/feedback/store.ts` 中常量。
