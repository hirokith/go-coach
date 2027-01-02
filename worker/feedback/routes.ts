/**
 * 问题反馈公开提交接口（POST /api/feedback）与管理员私有后台接口（/api/admin/feedback*）
 */
import {
  type AdminFeedbackDetailResponse,
  type AdminFeedbackListResponse,
  isFeedbackStatus,
  isValidClientRequestId,
  isValidFeedbackId,
  MAX_FEEDBACK_REQUEST_BYTES,
  normalizeFeedbackDescription,
  type SubmitFeedbackResponse,
  type UpdateFeedbackStatusResponse,
  validateFeedbackContext,
} from '../../shared/feedback';
import { isLoopbackHostname } from '../auth';
import { sha256Hex } from '../auth/crypto';
import {
  type AuthEnv,
  isAllowedMutationOrigin,
  resolveSessionFromRequest,
} from '../auth/session';
import { buildLocalizedErrorJson, resolveRequestLocale } from '../i18n';
import { type SanitizedFeedbackImage, validateAndSanitizeFeedbackImage } from './image';
import {
  createFeedbackReport,
  getFeedbackReportDetail,
  getFeedbackScreenshot,
  listFeedbackReports,
  updateFeedbackStatus,
} from './store';

export interface FeedbackRouteEnv extends AuthEnv {
  FEEDBACK_LIMIT?: RateLimit;
}

const ALLOWED_MULTIPART_FIELDS = new Set(['clientRequestId', 'description', 'context', 'screenshot']);
const ALLOWED_JSON_FIELDS = new Set(['clientRequestId', 'description', 'context']);

function jsonPrivateNoStore(data: unknown, status = 200, extraHeaders?: HeadersInit): Response {
  const headers = new Headers(extraHeaders);
  headers.set('Cache-Control', 'private, no-store');
  headers.set('X-Content-Type-Options', 'nosniff');
  return Response.json(data, { status, headers });
}

export function isStrictFeedbackOrigin(request: Request, url: URL): boolean {
  const secFetchSite = request.headers.get('Sec-Fetch-Site');
  if (secFetchSite === 'cross-site') return false;

  const origin = request.headers.get('Origin');
  if (!origin) return false;
  try {
    const originUrl = new URL(origin);
    if (originUrl.origin === url.origin) return true;
    if (isLoopbackHostname(url.hostname) && isLoopbackHostname(originUrl.hostname)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

async function readBodyWithLimit(request: Request, maxBytes: number): Promise<Uint8Array | null> {
  const rawLen = request.headers.get('Content-Length');
  if (rawLen) {
    const declared = Number(rawLen);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return null;
    }
  }
  if (!request.body) return new Uint8Array(0);

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } catch {
    await reader.cancel().catch(() => {});
    return null;
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export async function handleFeedbackRequest(
  request: Request,
  url: URL,
  env: FeedbackRouteEnv,
): Promise<Response> {
  const method = request.method.toUpperCase();
  const path = url.pathname;
  const locale = resolveRequestLocale(request, undefined, 'zh-CN');

  // 1. 公开匿名反馈提交（无需登录，严格同源 + 限速 + 字节上限 + 魔数校验 + 幂等）
  if (path === '/api/feedback') {
    if (method !== 'POST') {
      return jsonPrivateNoStore({ error: 'Method Not Allowed' }, 405, { Allow: 'POST' });
    }
    if (!isStrictFeedbackOrigin(request, url)) {
      return jsonPrivateNoStore(buildLocalizedErrorJson(locale, 'invalid_origin'), 403);
    }
    if (!env.DB) {
      return jsonPrivateNoStore(buildLocalizedErrorJson(locale, 'db_unconfigured'), 503);
    }

    const rawIp = request.headers.get('CF-Connecting-IP')?.trim() || 'local';
    const ipHash = await sha256Hex(rawIp);

    if (env.FEEDBACK_LIMIT) {
      const edgeLimit = await env.FEEDBACK_LIMIT.limit({ key: `fb:${ipHash}` });
      if (!edgeLimit.success) {
        return jsonPrivateNoStore(buildLocalizedErrorJson(locale, 'rate_limited'), 429, {
          'Retry-After': '60',
        });
      }
    }

    const contentTypeHeader = request.headers.get('Content-Type') ?? '';
    const contentTypeLower = contentTypeHeader.toLowerCase();
    const isMultipart = contentTypeLower.startsWith('multipart/form-data');
    const isJson = contentTypeLower.startsWith('application/json');
    if (!isMultipart && !isJson) {
      return jsonPrivateNoStore(
        buildLocalizedErrorJson(locale, 'feedback_unsupported_media'),
        415,
      );
    }

    const bodyBytes = await readBodyWithLimit(request, MAX_FEEDBACK_REQUEST_BYTES);
    if (bodyBytes === null) {
      return jsonPrivateNoStore(
        buildLocalizedErrorJson(locale, 'feedback_payload_too_large'),
        413,
      );
    }

    let rawClientRequestId: unknown;
    let rawDescription: unknown;
    let rawContext: unknown;
    let screenshot: SanitizedFeedbackImage | null = null;

    if (isMultipart) {
      let form: FormData;
      try {
        const boundedReq = new Request(url.toString(), {
          method: 'POST',
          headers: { 'Content-Type': contentTypeHeader },
          body: bodyBytes,
        });
        form = await boundedReq.formData();
      } catch {
        return jsonPrivateNoStore(buildLocalizedErrorJson(locale, 'invalid_body'), 400);
      }

      for (const key of form.keys()) {
        if (!ALLOWED_MULTIPART_FIELDS.has(key)) {
          return jsonPrivateNoStore(buildLocalizedErrorJson(locale, 'feedback_invalid_context'), 400);
        }
      }

      const idField = form.get('clientRequestId');
      const descField = form.get('description');
      const ctxField = form.get('context');
      const fileField = form.get('screenshot');

      rawClientRequestId = typeof idField === 'string' ? idField : undefined;
      rawDescription = descField === null ? '' : typeof descField === 'string' ? descField : null;
      if (typeof ctxField !== 'string') {
        return jsonPrivateNoStore(buildLocalizedErrorJson(locale, 'feedback_invalid_context'), 400);
      }
      try {
        rawContext = JSON.parse(ctxField);
      } catch {
        return jsonPrivateNoStore(buildLocalizedErrorJson(locale, 'feedback_invalid_context'), 400);
      }

      if (fileField !== null) {
        if (!(fileField instanceof File)) {
          return jsonPrivateNoStore(buildLocalizedErrorJson(locale, 'feedback_invalid_image'), 400);
        }
        const imgBytes = new Uint8Array(await fileField.arrayBuffer());
        const validatedImg = validateAndSanitizeFeedbackImage(imgBytes, fileField.type);
        if (!validatedImg.ok) {
          return jsonPrivateNoStore(
            buildLocalizedErrorJson(locale, validatedImg.code),
            validatedImg.status,
          );
        }
        screenshot = validatedImg.value;
      }
    } else {
      let parsed: unknown;
      try {
        parsed = JSON.parse(new TextDecoder().decode(bodyBytes));
      } catch {
        return jsonPrivateNoStore(buildLocalizedErrorJson(locale, 'invalid_body'), 400);
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return jsonPrivateNoStore(buildLocalizedErrorJson(locale, 'invalid_body'), 400);
      }
      const obj = parsed as Record<string, unknown>;
      if (!Object.keys(obj).every((k) => ALLOWED_JSON_FIELDS.has(k))) {
        return jsonPrivateNoStore(buildLocalizedErrorJson(locale, 'feedback_invalid_context'), 400);
      }
      rawClientRequestId = obj.clientRequestId;
      rawDescription = obj.description;
      rawContext = obj.context;
    }

    if (!isValidClientRequestId(rawClientRequestId)) {
      return jsonPrivateNoStore(
        buildLocalizedErrorJson(locale, 'feedback_invalid_request_id'),
        400,
      );
    }

    const descRes = normalizeFeedbackDescription(rawDescription);
    if (!descRes.ok) {
      const code =
        descRes.code === 'description_too_long'
          ? 'feedback_description_too_long'
          : 'invalid_body';
      return jsonPrivateNoStore(buildLocalizedErrorJson(locale, code), 400);
    }

    const ctxRes = validateFeedbackContext(rawContext);
    if (!ctxRes.ok) {
      return jsonPrivateNoStore(buildLocalizedErrorJson(locale, 'feedback_invalid_context'), 400);
    }

    if (!descRes.value && !screenshot) {
      return jsonPrivateNoStore(buildLocalizedErrorJson(locale, 'feedback_empty'), 400);
    }

    // 服务端以实际是否带有效图片校准 captureMode，防客户端伪造不一致状态
    const finalCaptureMode: 'none' | 'auto' | 'manual' = screenshot
      ? ctxRes.value.captureMode === 'none'
        ? 'manual'
        : ctxRes.value.captureMode
      : 'none';
    const finalContext = {
      ...ctxRes.value,
      captureMode: finalCaptureMode,
    };

    const created = await createFeedbackReport(env.DB, {
      clientRequestId: rawClientRequestId.trim(),
      description: descRes.value,
      context: finalContext,
      screenshot,
      rateScopeKey: `ip:${ipHash}`,
    });

    if (!created.ok) {
      return jsonPrivateNoStore(buildLocalizedErrorJson(locale, 'rate_limited'), 429, {
        'Retry-After': String(created.retryAfterSec),
      });
    }

    const payload: SubmitFeedbackResponse = {
      ok: true,
      id: created.id,
      reportCode: created.reportCode,
      status: created.status,
      createdAt: created.createdAt,
      ...(created.deduplicated ? { deduplicated: true } : {}),
    };
    return jsonPrivateNoStore(payload, created.deduplicated ? 200 : 201);
  }

  // 2. 管理员私有接口：严格 session.profile.role === 'admin' 与 private, no-store
  if (path.startsWith('/api/admin/feedback')) {
    if (method !== 'GET' && method !== 'HEAD' && !isAllowedMutationOrigin(request, url)) {
      return jsonPrivateNoStore(buildLocalizedErrorJson(locale, 'invalid_origin'), 403);
    }
    if (!env.DB) {
      return jsonPrivateNoStore(buildLocalizedErrorJson(locale, 'db_unconfigured'), 503);
    }

    const session = await resolveSessionFromRequest(request, env);
    if (!session) {
      return jsonPrivateNoStore(buildLocalizedErrorJson(locale, 'auth_required'), 401);
    }
    if (session.profile.role !== 'admin') {
      return jsonPrivateNoStore(buildLocalizedErrorJson(locale, 'admin_only'), 403);
    }

    if (path === '/api/admin/feedback' && method === 'GET') {
      const rawStatus = url.searchParams.get('status') ?? 'all';
      const status =
        rawStatus === 'all' ? 'all' : isFeedbackStatus(rawStatus) ? rawStatus : null;
      if (!status) {
        return jsonPrivateNoStore(buildLocalizedErrorJson(locale, 'feedback_invalid_status'), 400);
      }
      const rawLimit = Number(url.searchParams.get('limit') ?? '20');
      const limit = Number.isFinite(rawLimit) ? rawLimit : 20;
      const cursor = url.searchParams.get('cursor');

      const result = await listFeedbackReports(env.DB, { status, limit, cursor });
      const payload: AdminFeedbackListResponse = {
        ok: true,
        items: result.items,
        hasMore: result.hasMore,
        nextCursor: result.nextCursor,
        counts: result.counts,
      };
      return jsonPrivateNoStore(payload);
    }

    const shotMatch = /^\/api\/admin\/feedback\/([^/]+)\/screenshot$/.exec(path);
    if (shotMatch && method === 'GET') {
      const id = shotMatch[1]!;
      if (!isValidFeedbackId(id)) {
        return jsonPrivateNoStore(buildLocalizedErrorJson(locale, 'feedback_not_found'), 404);
      }
      const shot = await getFeedbackScreenshot(env.DB, id);
      if (!shot) {
        return jsonPrivateNoStore(
          buildLocalizedErrorJson(locale, 'feedback_screenshot_missing'),
          404,
        );
      }
      return new Response(shot.bytes, {
        status: 200,
        headers: {
          'Content-Type': shot.contentType,
          'Content-Length': String(shot.bytes.byteLength),
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'",
          'Cross-Origin-Resource-Policy': 'same-origin',
          'Content-Disposition': `inline; filename="feedback-${id}.${shot.ext}"`,
        },
      });
    }

    const itemMatch = /^\/api\/admin\/feedback\/([^/]+)$/.exec(path);
    if (itemMatch) {
      const id = itemMatch[1]!;
      if (!isValidFeedbackId(id)) {
        return jsonPrivateNoStore(buildLocalizedErrorJson(locale, 'feedback_not_found'), 404);
      }

      if (method === 'GET') {
        const report = await getFeedbackReportDetail(env.DB, id);
        if (!report) {
          return jsonPrivateNoStore(buildLocalizedErrorJson(locale, 'feedback_not_found'), 404);
        }
        const payload: AdminFeedbackDetailResponse = { ok: true, report };
        return jsonPrivateNoStore(payload);
      }

      if (method === 'PATCH') {
        const bodyBytes = await readBodyWithLimit(request, 2048);
        if (!bodyBytes) {
          return jsonPrivateNoStore(buildLocalizedErrorJson(locale, 'invalid_body'), 400);
        }
        let body: unknown;
        try {
          body = JSON.parse(new TextDecoder().decode(bodyBytes));
        } catch {
          return jsonPrivateNoStore(buildLocalizedErrorJson(locale, 'invalid_body'), 400);
        }
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          return jsonPrivateNoStore(buildLocalizedErrorJson(locale, 'invalid_body'), 400);
        }
        const nextStatus = (body as Record<string, unknown>).status;
        if (!isFeedbackStatus(nextStatus)) {
          return jsonPrivateNoStore(
            buildLocalizedErrorJson(locale, 'feedback_invalid_status'),
            400,
          );
        }
        const updated = await updateFeedbackStatus(env.DB, id, nextStatus);
        if (!updated) {
          return jsonPrivateNoStore(buildLocalizedErrorJson(locale, 'feedback_not_found'), 404);
        }
        const payload: UpdateFeedbackStatusResponse = {
          ok: true,
          id: updated.id,
          status: updated.status,
          updatedAt: updated.updatedAt,
        };
        return jsonPrivateNoStore(payload);
      }
    }
  }

  return jsonPrivateNoStore(buildLocalizedErrorJson(locale, 'not_found'), 404);
}
