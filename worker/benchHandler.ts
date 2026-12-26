/**
 * Cloudflare Worker 引擎基准上报与查询处理器 (`/api/bench`)
 *
 * 复用现有 `FAMILY_PASSCODE` 鉴权与 `MODEL_BUCKET`（写入独立 `benchmarks/` 前缀），
 * 零新增绑定；使用最小 R2 接口以便 Vitest 直接单测。
 */
import {
  BENCHMARK_MAX_BODY_BYTES,
  BENCHMARK_R2_PREFIX,
  type BenchmarkListResponse,
  type BenchmarkReportV1,
  type BenchmarkStoredItemSummary,
  type BenchmarkUploadResponse,
  isValidBenchmarkReportV1,
  sanitizeBenchSlug,
} from '../shared/benchmark';

export interface BenchR2ObjectMeta {
  key: string;
  size: number;
  uploaded: Date;
}

export interface BenchR2ObjectBody {
  text(): Promise<string>;
}

export interface BenchR2ListResult {
  objects: BenchR2ObjectMeta[];
  truncated: boolean;
  cursor?: string;
}

export interface BenchR2BucketLike {
  put(
    key: string,
    value: string,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<unknown>;
  get(key: string): Promise<BenchR2ObjectBody | null>;
  list(options?: { prefix?: string; cursor?: string }): Promise<BenchR2ListResult>;
}

export interface HandleBenchApiOptions {
  bucket?: BenchR2BucketLike;
  isAuthorized: boolean;
  now?: () => Date;
  randomId?: () => string;
}

const MAX_LIST_PAGES = 5;
const DEFAULT_LIST_LIMIT = 10;
const MAX_LIST_LIMIT = 50;

function buildCorsHeaders(request: Request): Headers {
  const headers = new Headers();
  headers.set('Access-Control-Allow-Origin', request.headers.get('Origin') || '*');
  headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  headers.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  headers.set('Cross-Origin-Resource-Policy', 'cross-origin');
  headers.set('Cache-Control', 'no-store');
  return headers;
}

function jsonResponse(request: Request, body: unknown, status = 200): Response {
  const headers = buildCorsHeaders(request);
  headers.set('Content-Type', 'application/json; charset=utf-8');
  return new Response(JSON.stringify(body), { status, headers });
}

function isSafeBenchmarkKey(key: string): boolean {
  if (!key.startsWith(BENCHMARK_R2_PREFIX) || !key.endsWith('.json')) return false;
  if (key.includes('..') || key.includes('\\') || key.includes('//')) return false;
  const suffix = key.slice(BENCHMARK_R2_PREFIX.length);
  return suffix.length > 5 && /^[a-zA-Z0-9._-]+$/.test(suffix);
}

function formatIsoKeyStamp(date: Date): string {
  return date.toISOString().replace(/[:.]/g, '-');
}

function defaultShortId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '').slice(0, 8);
  }
  return Math.random().toString(36).slice(2, 10).padEnd(8, '0');
}

export async function handleBenchmarkApiRequest(
  request: Request,
  url: URL,
  options: HandleBenchApiOptions,
): Promise<Response> {
  if (!options.isAuthorized) {
    return jsonResponse(
      request,
      { error: '家庭访问口令不正确，请在设置中输入正确口令' },
      401,
    );
  }

  if (request.method === 'POST') {
    const contentLengthHeader = request.headers.get('Content-Length');
    if (contentLengthHeader) {
      const parsedLen = Number.parseInt(contentLengthHeader, 10);
      if (Number.isFinite(parsedLen) && parsedLen > BENCHMARK_MAX_BODY_BYTES) {
        return jsonResponse(request, { error: '基准报告体积超过 32KB 上限' }, 413);
      }
    }

    const rawText = await request.text();
    const byteLen = new TextEncoder().encode(rawText).byteLength;
    if (byteLen > BENCHMARK_MAX_BODY_BYTES) {
      return jsonResponse(request, { error: '基准报告体积超过 32KB 上限' }, 413);
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      return jsonResponse(request, { error: '请求体不是合法的 JSON' }, 400);
    }

    if (!isValidBenchmarkReportV1(parsed)) {
      return jsonResponse(request, { error: '基准报告数据结构不合法或缺少必要字段' }, 400);
    }

    const now = options.now ? options.now() : new Date();
    const safeDevice = sanitizeBenchSlug(parsed.device.deviceTag, 'device');
    const safeBackend = sanitizeBenchSlug(parsed.engine.backend, 'backend');
    const shortId = sanitizeBenchSlug((options.randomId ?? defaultShortId)(), '00000000').slice(0, 12);
    const key = `${BENCHMARK_R2_PREFIX}${formatIsoKeyStamp(now)}-${safeDevice}-${safeBackend}-${shortId}.json`;

    const serialized = JSON.stringify(parsed, null, 2);
    const storedBytes = new TextEncoder().encode(serialized).byteLength;

    console.log(
      JSON.stringify({
        event: 'engine_benchmark',
        key,
        reportId: parsed.reportId,
        deviceTag: parsed.device.deviceTag,
        backend: parsed.engine.backend,
        hasShaderF16: parsed.webgpu.hasShaderF16,
        mainModel: parsed.engine.mainModelName,
        batch1ToBatch8Ratio: parsed.batchSweep.batch1ToBatch8Ratio,
        totalSearchMs: parsed.mctsProfile.totalSearchMs,
        gpuSharePct: parsed.mctsProfile.gpuSharePct,
        sizeBytes: storedBytes,
      }),
    );

    let storedInR2 = false;
    if (options.bucket) {
      await options.bucket.put(key, serialized, {
        httpMetadata: { contentType: 'application/json; charset=utf-8' },
      });
      storedInR2 = true;
    }

    const resBody: BenchmarkUploadResponse = {
      ok: true,
      key,
      reportId: parsed.reportId,
      storedInR2,
      sizeBytes: storedBytes,
    };
    return jsonResponse(request, resBody, 200);
  }

  if (request.method === 'GET') {
    if (!options.bucket) {
      return jsonResponse(request, { error: '当前环境未绑定 R2 存储桶 MODEL_BUCKET' }, 503);
    }

    const targetKey = url.searchParams.get('key');
    if (targetKey !== null) {
      if (!isSafeBenchmarkKey(targetKey)) {
        return jsonResponse(request, { error: '非法的基准报告 key 参数' }, 400);
      }
      const obj = await options.bucket.get(targetKey);
      if (!obj) {
        return jsonResponse(request, { error: `未找到基准报告: ${targetKey}` }, 404);
      }
      const headers = buildCorsHeaders(request);
      headers.set('Content-Type', 'application/json; charset=utf-8');
      return new Response(await obj.text(), { status: 200, headers });
    }

    const rawLimit = url.searchParams.get('limit');
    const parsedLimit = rawLimit ? Number.parseInt(rawLimit, 10) : DEFAULT_LIST_LIMIT;
    const limit = Number.isFinite(parsedLimit)
      ? Math.min(MAX_LIST_LIMIT, Math.max(1, parsedLimit))
      : DEFAULT_LIST_LIMIT;

    const collected: BenchR2ObjectMeta[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_LIST_PAGES; page++) {
      const listing = await options.bucket.list({
        prefix: BENCHMARK_R2_PREFIX,
        ...(cursor ? { cursor } : {}),
      });
      collected.push(...listing.objects);
      if (!listing.truncated || !listing.cursor) break;
      cursor = listing.cursor;
    }

    collected.sort((a, b) => (a.key < b.key ? 1 : a.key > b.key ? -1 : 0));
    const sliced = collected.slice(0, limit);
    const items: BenchmarkStoredItemSummary[] = sliced.map((obj) => ({
      key: obj.key,
      size: obj.size,
      uploadedAt: obj.uploaded.toISOString(),
    }));

    let latest: BenchmarkReportV1 | null = null;
    const firstItem = items[0];
    if (firstItem) {
      const obj = await options.bucket.get(firstItem.key);
      if (obj) {
        try {
          const parsedLatest: unknown = JSON.parse(await obj.text());
          if (isValidBenchmarkReportV1(parsedLatest)) {
            latest = parsedLatest;
          }
        } catch {
          latest = null;
        }
      }
    }

    const listBody: BenchmarkListResponse = {
      ok: true,
      count: items.length,
      items,
      latest,
    };
    return jsonResponse(request, listBody, 200);
  }

  return jsonResponse(request, { error: '不支持的请求方法' }, 405);
}
