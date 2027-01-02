/**
 * 弈境（go-coach）问题反馈闭环共享常量、闭集上下文协议与纯校验函数
 *
 * 安全原则：
 * - 上下文仅接受严格闭集枚举与有界数值/构建标识，拒绝任何 URL、SGF、对话、账号或日志；
 * - 描述仅允许纯文本（最多 1000 字符，过滤控制字符）；
 * - 图片严格限制为静态 WebP / PNG / JPEG，服务端 512 KiB 硬上限，客户端默认压缩至 360 KiB 以内。
 */

export const MAX_FEEDBACK_DESCRIPTION_CHARS = 1000;
export const MAX_FEEDBACK_IMAGE_BYTES = 512 * 1024;
export const TARGET_FEEDBACK_IMAGE_BYTES = 360 * 1024;
export const MAX_FEEDBACK_REQUEST_BYTES = 640 * 1024;
export const MAX_FEEDBACK_MANUAL_FILE_BYTES = 15 * 1024 * 1024;
export const MIN_FEEDBACK_IMAGE_DIM = 32;
export const MAX_FEEDBACK_IMAGE_DIM = 2048;

export const FEEDBACK_STATUSES = ['open', 'in_progress', 'resolved'] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];

export const FEEDBACK_VIEWS = [
  'home',
  'play',
  'review',
  'games',
  'drills',
  'stats',
  'settings',
  'settlement',
] as const;
export type FeedbackView = (typeof FEEDBACK_VIEWS)[number];

export const FEEDBACK_SUBMODES = [
  'none',
  'ai_guided',
  'ai_match',
  'human',
  'setup',
  'book_drill',
  'live_mistake',
  'scoring_confirm',
  'scoring_finished',
  'judgment',
] as const;
export type FeedbackSubmode = (typeof FEEDBACK_SUBMODES)[number];

export const FEEDBACK_LOCALES = ['zh-CN', 'ja', 'ko', 'en'] as const;
export type FeedbackLocale = (typeof FEEDBACK_LOCALES)[number];

export const FEEDBACK_THEMES = ['night', 'day'] as const;
export type FeedbackTheme = (typeof FEEDBACK_THEMES)[number];

export const FEEDBACK_APP_MODES = ['tab', 'standalone'] as const;
export type FeedbackAppMode = (typeof FEEDBACK_APP_MODES)[number];

export const FEEDBACK_DEVICES = ['ipad', 'iphone', 'android', 'desktop', 'other'] as const;
export type FeedbackDevice = (typeof FEEDBACK_DEVICES)[number];

export const FEEDBACK_VIEWPORTS = ['narrow', 'tablet', 'desktop'] as const;
export type FeedbackViewport = (typeof FEEDBACK_VIEWPORTS)[number];

export const FEEDBACK_CAPTURE_MODES = ['none', 'auto', 'manual'] as const;
export type FeedbackCaptureMode = (typeof FEEDBACK_CAPTURE_MODES)[number];

export const FEEDBACK_ALLOWED_MIME_TYPES = ['image/webp', 'image/png', 'image/jpeg'] as const;
export type FeedbackImageMime = (typeof FEEDBACK_ALLOWED_MIME_TYPES)[number];

export interface FeedbackContext {
  view: FeedbackView;
  submode: FeedbackSubmode;
  move: number;
  locale: FeedbackLocale;
  theme: FeedbackTheme;
  appMode: FeedbackAppMode;
  device: FeedbackDevice;
  viewport: FeedbackViewport;
  captureMode: FeedbackCaptureMode;
  build: string;
}

export interface SubmitFeedbackResponse {
  ok: true;
  id: string;
  reportCode: string;
  status: FeedbackStatus;
  createdAt: number;
  deduplicated?: boolean;
}

export interface FeedbackStatusCounts {
  all: number;
  open: number;
  in_progress: number;
  resolved: number;
}

export interface AdminFeedbackListItem {
  id: string;
  reportCode: string;
  status: FeedbackStatus;
  descriptionPreview: string;
  view: FeedbackView;
  submode: FeedbackSubmode;
  moveNum: number;
  locale: FeedbackLocale;
  device: FeedbackDevice;
  appMode: FeedbackAppMode;
  buildVersion: string;
  captureMode: FeedbackCaptureMode;
  hasScreenshot: boolean;
  screenshotBytes: number;
  createdAt: number;
  updatedAt: number;
}

export interface AdminFeedbackListResponse {
  ok: true;
  items: AdminFeedbackListItem[];
  hasMore: boolean;
  nextCursor: string | null;
  counts: FeedbackStatusCounts;
}

export interface AdminFeedbackDetail {
  id: string;
  reportCode: string;
  status: FeedbackStatus;
  description: string;
  context: FeedbackContext;
  hasScreenshot: boolean;
  screenshotMime: FeedbackImageMime | null;
  screenshotBytes: number;
  screenshotWidth: number;
  screenshotHeight: number;
  screenshotCleaned: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface AdminFeedbackDetailResponse {
  ok: true;
  report: AdminFeedbackDetail;
}

export interface UpdateFeedbackStatusResponse {
  ok: true;
  id: string;
  status: FeedbackStatus;
  updatedAt: number;
}

const UUID_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const FEEDBACK_ID_PATTERN = /^[a-zA-Z0-9_-]{6,64}$/;
const BUILD_VERSION_PATTERN = /^[A-Za-z0-9._-]{1,24}$/;
// 允许换行 (\n) 与制表符 (\t)，拒绝其余 ASCII 控制字符
// biome-ignore lint/suspicious/noControlCharactersInRegex: reject disallowed control characters in feedback description
const DISALLOWED_CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

const ALLOWED_CONTEXT_KEYS = new Set<string>([
  'view',
  'submode',
  'move',
  'locale',
  'theme',
  'appMode',
  'device',
  'viewport',
  'captureMode',
  'build',
]);

function includesEnum<T extends readonly string[]>(list: T, value: unknown): value is T[number] {
  return typeof value === 'string' && (list as readonly string[]).includes(value);
}

export function isFeedbackStatus(value: unknown): value is FeedbackStatus {
  return includesEnum(FEEDBACK_STATUSES, value);
}

export function isValidClientRequestId(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value.trim());
}

export function isValidFeedbackId(value: unknown): value is string {
  return typeof value === 'string' && FEEDBACK_ID_PATTERN.test(value);
}

export function isAllowedFeedbackMime(value: unknown): value is FeedbackImageMime {
  return includesEnum(FEEDBACK_ALLOWED_MIME_TYPES, value);
}

export function normalizeFeedbackDescription(
  raw: unknown,
): { ok: true; value: string } | { ok: false; code: 'invalid_description' | 'description_too_long' } {
  if (raw === undefined || raw === null) {
    return { ok: true, value: '' };
  }
  if (typeof raw !== 'string') {
    return { ok: false, code: 'invalid_description' };
  }
  const normalized = raw.replace(/\r\n?/g, '\n');
  if (DISALLOWED_CONTROL_CHARS.test(normalized)) {
    return { ok: false, code: 'invalid_description' };
  }
  const trimmed = normalized.trim();
  if (Array.from(trimmed).length > MAX_FEEDBACK_DESCRIPTION_CHARS) {
    return { ok: false, code: 'description_too_long' };
  }
  return { ok: true, value: trimmed };
}

export function validateFeedbackContext(
  raw: unknown,
): { ok: true; value: FeedbackContext } | { ok: false } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false };
  }
  const data = raw as Record<string, unknown>;
  const keys = Object.keys(data);
  if (keys.length !== ALLOWED_CONTEXT_KEYS.size || !keys.every((k) => ALLOWED_CONTEXT_KEYS.has(k))) {
    return { ok: false };
  }

  if (
    !includesEnum(FEEDBACK_VIEWS, data.view) ||
    !includesEnum(FEEDBACK_SUBMODES, data.submode) ||
    !includesEnum(FEEDBACK_LOCALES, data.locale) ||
    !includesEnum(FEEDBACK_THEMES, data.theme) ||
    !includesEnum(FEEDBACK_APP_MODES, data.appMode) ||
    !includesEnum(FEEDBACK_DEVICES, data.device) ||
    !includesEnum(FEEDBACK_VIEWPORTS, data.viewport) ||
    !includesEnum(FEEDBACK_CAPTURE_MODES, data.captureMode)
  ) {
    return { ok: false };
  }

  if (
    typeof data.move !== 'number' ||
    !Number.isSafeInteger(data.move) ||
    data.move < 0 ||
    data.move > 10000
  ) {
    return { ok: false };
  }

  if (typeof data.build !== 'string' || !BUILD_VERSION_PATTERN.test(data.build)) {
    return { ok: false };
  }

  return {
    ok: true,
    value: {
      view: data.view,
      submode: data.submode,
      move: data.move,
      locale: data.locale,
      theme: data.theme,
      appMode: data.appMode,
      device: data.device,
      viewport: data.viewport,
      captureMode: data.captureMode,
      build: data.build,
    },
  };
}
