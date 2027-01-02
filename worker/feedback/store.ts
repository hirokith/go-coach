/**
 * 问题反馈 D1 持久化、幂等去重、滑窗限速与管理端查询
 */
import {
  type AdminFeedbackDetail,
  type AdminFeedbackListItem,
  type FeedbackAppMode,
  type FeedbackCaptureMode,
  type FeedbackContext,
  type FeedbackDevice,
  type FeedbackImageMime,
  type FeedbackLocale,
  type FeedbackStatus,
  type FeedbackStatusCounts,
  type FeedbackSubmode,
  type FeedbackView,
  isAllowedFeedbackMime,
  validateFeedbackContext,
} from '../../shared/feedback';
import { generateId } from '../auth/crypto';
import type { SanitizedFeedbackImage } from './image';

export const FEEDBACK_SHORT_WINDOW_MS = 10 * 60 * 1000;
export const FEEDBACK_SHORT_LIMIT = 5;
export const FEEDBACK_DAILY_WINDOW_MS = 24 * 60 * 60 * 1000;
export const FEEDBACK_DAILY_LIMIT = 20;

const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

export function generateFeedbackCode(now = Date.now()): string {
  const date = new Date(now);
  const yy = String(date.getUTCFullYear()).slice(-2);
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(date.getUTCDate()).padStart(2, '0');
  const randomBytes = new Uint8Array(6);
  crypto.getRandomValues(randomBytes);
  let suffix = '';
  for (let i = 0; i < randomBytes.length; i++) {
    suffix += CODE_ALPHABET[randomBytes[i]! % CODE_ALPHABET.length];
  }
  return `FB-${yy}${mm}${dd}-${suffix}`;
}

export function toUint8Array(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (Array.isArray(value) && value.every((n) => typeof n === 'number' && n >= 0 && n <= 255)) {
    return new Uint8Array(value);
  }
  return null;
}

interface ExistingReportRow {
  id: string;
  report_code: string;
  status: FeedbackStatus;
  created_at: number;
}

interface ListReportRow {
  id: string;
  report_code: string;
  status: FeedbackStatus;
  description: string;
  view: string;
  submode: string;
  move_num: number;
  locale: string;
  device: string;
  app_mode: string;
  build_version: string;
  capture_mode: string;
  has_screenshot: number;
  screenshot_bytes: number;
  created_at: number;
  updated_at: number;
}

interface DetailReportRow extends ListReportRow {
  context_json: string;
  screenshot_mime: string | null;
  screenshot_width: number;
  screenshot_height: number;
}

export async function findFeedbackByClientRequestId(
  db: D1Database,
  clientRequestId: string,
): Promise<{ id: string; reportCode: string; status: FeedbackStatus; createdAt: number } | null> {
  const row = await db
    .prepare(
      'SELECT id, report_code, status, created_at FROM feedback_reports WHERE client_request_id = ? LIMIT 1',
    )
    .bind(clientRequestId)
    .first<ExistingReportRow>();
  if (!row) return null;
  return {
    id: row.id,
    reportCode: row.report_code,
    status: row.status,
    createdAt: row.created_at,
  };
}

export async function checkFeedbackRateLimit(
  db: D1Database,
  scopeKey: string,
  now = Date.now(),
): Promise<{ allowed: true } | { allowed: false; retryAfterSec: number }> {
  const row = await db
    .prepare(
      `SELECT
         SUM(CASE WHEN created_at > ? THEN 1 ELSE 0 END) AS short_count,
         COUNT(*) AS daily_count,
         MIN(CASE WHEN created_at > ? THEN created_at ELSE NULL END) AS oldest_short,
         MIN(created_at) AS oldest_daily
       FROM feedback_rate_events
       WHERE scope_key = ? AND created_at > ?`,
    )
    .bind(
      now - FEEDBACK_SHORT_WINDOW_MS,
      now - FEEDBACK_SHORT_WINDOW_MS,
      scopeKey,
      now - FEEDBACK_DAILY_WINDOW_MS,
    )
    .first<{
      short_count: number | null;
      daily_count: number | null;
      oldest_short: number | null;
      oldest_daily: number | null;
    }>();

  const shortCount = Number(row?.short_count ?? 0);
  if (shortCount >= FEEDBACK_SHORT_LIMIT) {
    const oldest = Number(row?.oldest_short ?? now);
    const retryAfterSec = Math.max(
      1,
      Math.ceil((oldest + FEEDBACK_SHORT_WINDOW_MS - now) / 1000),
    );
    return { allowed: false, retryAfterSec };
  }

  const dailyCount = Number(row?.daily_count ?? 0);
  if (dailyCount >= FEEDBACK_DAILY_LIMIT) {
    const oldest = Number(row?.oldest_daily ?? now);
    const retryAfterSec = Math.max(
      1,
      Math.ceil((oldest + FEEDBACK_DAILY_WINDOW_MS - now) / 1000),
    );
    return { allowed: false, retryAfterSec };
  }

  return { allowed: true };
}

export type CreateFeedbackResult =
  | {
      ok: true;
      id: string;
      reportCode: string;
      status: FeedbackStatus;
      createdAt: number;
      deduplicated: boolean;
    }
  | { ok: false; rateLimited: true; retryAfterSec: number };

function isUniqueConstraintError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /UNIQUE constraint failed/i.test(msg);
}

export async function createFeedbackReport(
  db: D1Database,
  args: {
    clientRequestId: string;
    description: string;
    context: FeedbackContext;
    screenshot: SanitizedFeedbackImage | null;
    rateScopeKey: string;
    now?: number;
  },
): Promise<CreateFeedbackResult> {
  const now = args.now ?? Date.now();
  const shortCutoff = now - FEEDBACK_SHORT_WINDOW_MS;
  const dailyCutoff = now - FEEDBACK_DAILY_WINDOW_MS;

  const contextJson = JSON.stringify(args.context);
  const shot = args.screenshot;
  const hasShot = shot ? 1 : 0;

  for (let attempt = 0; attempt < 3; attempt++) {
    const id = generateId('fb');
    const reportCode = generateFeedbackCode(now);
    const rateEventId = generateId('fbr');

    // 单次原子 D1 batch：仅在幂等键不存在且短窗/日窗均未超限时写入工单，并联动写入限速事件与截图，彻底消除并发窗口与孤儿数据
    const stmts: D1PreparedStatement[] = [
      db.prepare('DELETE FROM feedback_rate_events WHERE created_at <= ?').bind(dailyCutoff),
      db
        .prepare(
          `INSERT INTO feedback_reports (
             id, report_code, client_request_id, status, description, context_json,
             view, submode, move_num, locale, device, app_mode, build_version, capture_mode,
             has_screenshot, screenshot_mime, screenshot_bytes, screenshot_width, screenshot_height,
             created_at, updated_at
           )
           SELECT ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
           WHERE NOT EXISTS (SELECT 1 FROM feedback_reports WHERE client_request_id = ?)
             AND (SELECT COUNT(*) FROM feedback_rate_events WHERE scope_key = ? AND created_at > ?) < ?
             AND (SELECT COUNT(*) FROM feedback_rate_events WHERE scope_key = ? AND created_at > ?) < ?`,
        )
        .bind(
          id,
          reportCode,
          args.clientRequestId,
          args.description,
          contextJson,
          args.context.view,
          args.context.submode,
          args.context.move,
          args.context.locale,
          args.context.device,
          args.context.appMode,
          args.context.build,
          args.context.captureMode,
          hasShot,
          shot?.contentType ?? null,
          shot?.bytes.byteLength ?? 0,
          shot?.width ?? 0,
          shot?.height ?? 0,
          now,
          now,
          args.clientRequestId,
          args.rateScopeKey,
          shortCutoff,
          FEEDBACK_SHORT_LIMIT,
          args.rateScopeKey,
          dailyCutoff,
          FEEDBACK_DAILY_LIMIT,
        ),
      db
        .prepare(
          `INSERT INTO feedback_rate_events (id, scope_key, created_at)
           SELECT ?, ?, ?
           WHERE EXISTS (SELECT 1 FROM feedback_reports WHERE id = ?)`,
        )
        .bind(rateEventId, args.rateScopeKey, now, id),
    ];

    if (shot) {
      stmts.push(
        db
          .prepare(
            `INSERT INTO feedback_screenshots (report_id, content_type, width, height, byte_length, data, created_at)
             SELECT ?, ?, ?, ?, ?, ?, ?
             WHERE EXISTS (SELECT 1 FROM feedback_reports WHERE id = ?)`,
          )
          .bind(
            id,
            shot.contentType,
            shot.width,
            shot.height,
            shot.bytes.byteLength,
            shot.bytes,
            now,
            id,
          ),
      );
    }

    try {
      const results = await db.batch(stmts);
      const inserted = Number(results[1]?.meta?.changes ?? 0) > 0;
      if (inserted) {
        return {
          ok: true,
          id,
          reportCode,
          status: 'open',
          createdAt: now,
          deduplicated: false,
        };
      }

      // 优先检查是否命中幂等重试（即使该 IP 已达 5/5 限速上限，同单重试仍应成功去重）
      const existing = await findFeedbackByClientRequestId(db, args.clientRequestId);
      if (existing) {
        return { ok: true, ...existing, deduplicated: true };
      }

      const rate = await checkFeedbackRateLimit(db, args.rateScopeKey, now);
      return {
        ok: false,
        rateLimited: true,
        retryAfterSec: rate.allowed ? 60 : rate.retryAfterSec,
      };
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        const raceExisting = await findFeedbackByClientRequestId(db, args.clientRequestId);
        if (raceExisting) {
          return { ok: true, ...raceExisting, deduplicated: true };
        }
        if (attempt < 2) continue;
      }
      throw err;
    }
  }

  throw new Error('Failed to generate unique feedback report code');
}

function parseCursor(raw: string | null): { createdAt: number; id: string } | null {
  if (!raw) return null;
  const idx = raw.indexOf('_');
  if (idx <= 0 || idx >= raw.length - 1) return null;
  const ts = Number(raw.slice(0, idx));
  const id = raw.slice(idx + 1);
  if (!Number.isSafeInteger(ts) || ts < 0 || !/^[a-zA-Z0-9_-]{6,64}$/.test(id)) {
    return null;
  }
  return { createdAt: ts, id };
}

function formatPreview(description: string): string {
  const collapsed = description.replace(/\s+/g, ' ').trim();
  const chars = Array.from(collapsed);
  if (chars.length <= 140) return collapsed;
  return `${chars.slice(0, 140).join('')}…`;
}

export async function listFeedbackReports(
  db: D1Database,
  opts: { status: 'all' | FeedbackStatus; limit: number; cursor?: string | null },
): Promise<{
  items: AdminFeedbackListItem[];
  hasMore: boolean;
  nextCursor: string | null;
  counts: FeedbackStatusCounts;
}> {
  const limit = Math.max(1, Math.min(50, Math.floor(opts.limit || 20)));
  const parsedCursor = parseCursor(opts.cursor ?? null);

  const conditions: string[] = [];
  const params: Array<string | number> = [];

  if (opts.status !== 'all') {
    conditions.push('status = ?');
    params.push(opts.status);
  }
  if (parsedCursor) {
    conditions.push('(created_at < ? OR (created_at = ? AND id < ?))');
    params.push(parsedCursor.createdAt, parsedCursor.createdAt, parsedCursor.id);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const sql = `
    SELECT id, report_code, status, description, view, submode, move_num,
           locale, device, app_mode, build_version, capture_mode,
           has_screenshot, screenshot_bytes, created_at, updated_at
    FROM feedback_reports
    ${whereClause}
    ORDER BY created_at DESC, id DESC
    LIMIT ?
  `;

  const [listRes, countsRes] = await Promise.all([
    db
      .prepare(sql)
      .bind(...params, limit + 1)
      .all<ListReportRow>(),
    db
      .prepare('SELECT status, COUNT(*) AS cnt FROM feedback_reports GROUP BY status')
      .all<{ status: string; cnt: number }>(),
  ]);

  const counts: FeedbackStatusCounts = { all: 0, open: 0, in_progress: 0, resolved: 0 };
  for (const row of countsRes.results) {
    const cnt = Number(row.cnt ?? 0);
    if (row.status === 'open' || row.status === 'in_progress' || row.status === 'resolved') {
      counts[row.status] = cnt;
      counts.all += cnt;
    }
  }

  const rows = listRes.results;
  const hasMore = rows.length > limit;
  const sliced = hasMore ? rows.slice(0, limit) : rows;

  const items: AdminFeedbackListItem[] = sliced.map((r) => ({
    id: r.id,
    reportCode: r.report_code,
    status: r.status,
    descriptionPreview: formatPreview(r.description),
    view: r.view as FeedbackView,
    submode: r.submode as FeedbackSubmode,
    moveNum: r.move_num,
    locale: r.locale as FeedbackLocale,
    device: r.device as FeedbackDevice,
    appMode: r.app_mode as FeedbackAppMode,
    buildVersion: r.build_version,
    captureMode: r.capture_mode as FeedbackCaptureMode,
    hasScreenshot: r.has_screenshot === 1,
    screenshotBytes: r.screenshot_bytes,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));

  const last = sliced[sliced.length - 1];
  const nextCursor = hasMore && last ? `${last.created_at}_${last.id}` : null;

  return { items, hasMore, nextCursor, counts };
}

export async function getFeedbackReportDetail(
  db: D1Database,
  id: string,
): Promise<AdminFeedbackDetail | null> {
  const row = await db
    .prepare(
      `SELECT id, report_code, status, description, context_json, view, submode, move_num,
              locale, device, app_mode, build_version, capture_mode,
              has_screenshot, screenshot_mime, screenshot_bytes, screenshot_width, screenshot_height,
              created_at, updated_at
       FROM feedback_reports
       WHERE id = ?
       LIMIT 1`,
    )
    .bind(id)
    .first<DetailReportRow>();
  if (!row) return null;

  let shotMeta: { content_type: string; width: number; height: number; byte_length: number } | null =
    null;
  if (row.has_screenshot === 1) {
    shotMeta = await db
      .prepare(
        'SELECT content_type, width, height, byte_length FROM feedback_screenshots WHERE report_id = ? LIMIT 1',
      )
      .bind(id)
      .first<{ content_type: string; width: number; height: number; byte_length: number }>();
  }

  let parsedContext: FeedbackContext | null = null;
  try {
    const raw: unknown = JSON.parse(row.context_json);
    const validated = validateFeedbackContext(raw);
    if (validated.ok) parsedContext = validated.value;
  } catch {
    parsedContext = null;
  }

  const fallbackContext: FeedbackContext = {
    view: row.view as FeedbackView,
    submode: row.submode as FeedbackSubmode,
    move: row.move_num,
    locale: row.locale as FeedbackLocale,
    theme: 'night',
    appMode: row.app_mode as FeedbackAppMode,
    device: row.device as FeedbackDevice,
    viewport: 'desktop',
    captureMode: row.capture_mode as FeedbackCaptureMode,
    build: row.build_version,
  };

  const hasLiveScreenshot = Boolean(shotMeta);
  const screenshotCleaned = row.has_screenshot === 1 && !hasLiveScreenshot;
  const rawMime = shotMeta?.content_type ?? row.screenshot_mime;

  return {
    id: row.id,
    reportCode: row.report_code,
    status: row.status,
    description: row.description,
    context: parsedContext ?? fallbackContext,
    hasScreenshot: hasLiveScreenshot,
    screenshotMime: isAllowedFeedbackMime(rawMime) ? (rawMime as FeedbackImageMime) : null,
    screenshotBytes: shotMeta?.byte_length ?? row.screenshot_bytes,
    screenshotWidth: shotMeta?.width ?? row.screenshot_width,
    screenshotHeight: shotMeta?.height ?? row.screenshot_height,
    screenshotCleaned,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function getFeedbackScreenshot(
  db: D1Database,
  id: string,
): Promise<{ contentType: FeedbackImageMime; ext: 'webp' | 'png' | 'jpg'; bytes: Uint8Array } | null> {
  const row = await db
    .prepare('SELECT content_type, data FROM feedback_screenshots WHERE report_id = ? LIMIT 1')
    .bind(id)
    .first<{ content_type: string; data: unknown }>();
  if (!row || !isAllowedFeedbackMime(row.content_type)) return null;
  const bytes = toUint8Array(row.data);
  if (!bytes || bytes.byteLength === 0) return null;
  const ext =
    row.content_type === 'image/png'
      ? 'png'
      : row.content_type === 'image/jpeg'
        ? 'jpg'
        : 'webp';
  return { contentType: row.content_type, ext, bytes };
}

export async function updateFeedbackStatus(
  db: D1Database,
  id: string,
  status: FeedbackStatus,
  now = Date.now(),
): Promise<{ id: string; status: FeedbackStatus; updatedAt: number } | null> {
  const res = await db
    .prepare('UPDATE feedback_reports SET status = ?, updated_at = ? WHERE id = ?')
    .bind(status, now, id)
    .run();
  if (!res.meta?.changes) return null;
  return { id, status, updatedAt: now };
}
