/**
 * 前端引擎基准报告采集与 Worker `/api/bench` 上报客户端
 */
import {
  BENCHMARK_SCHEMA_VERSION,
  type BenchmarkReportV1,
  type BenchmarkUploadResponse,
  deriveDeviceTag,
  type DeviceEnvironmentInfo,
  type WorkerBenchmarkPayload,
} from '../../shared/benchmark';

export function resolveWorkerApiOrigin(): string {
  const explicitBase = (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    ?.VITE_WORKER_ORIGIN;
  if (explicitBase) return explicitBase.replace(/\/+$/, '');
  if (typeof window !== 'undefined' && window.location.port === '5173') {
    return `${window.location.protocol}//${window.location.hostname}:8787`;
  }
  if (typeof window !== 'undefined') {
    return window.location.origin;
  }
  return '';
}

function readDeviceMemoryGb(): number | null {
  if (typeof navigator === 'undefined') return null;
  const raw: unknown = (navigator as Navigator & { deviceMemory?: unknown }).deviceMemory;
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
}

export function collectDeviceEnvironmentInfo(opts: {
  isStandalone: boolean;
  isOffline: boolean;
}): DeviceEnvironmentInfo {
  const nav = typeof navigator !== 'undefined' ? navigator : null;
  const scr = typeof window !== 'undefined' ? window.screen : null;
  const userAgent = nav?.userAgent ?? '';
  const platform = nav?.platform ?? '';

  return {
    userAgent,
    platform,
    deviceTag: deriveDeviceTag(userAgent, platform),
    screenWidth: scr?.width ?? 0,
    screenHeight: scr?.height ?? 0,
    devicePixelRatio: typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1,
    hardwareConcurrency:
      nav && typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : null,
    deviceMemoryGb: readDeviceMemoryGb(),
    maxTouchPoints: nav && typeof nav.maxTouchPoints === 'number' ? nav.maxTouchPoints : 0,
    crossOriginIsolated:
      typeof globalThis !== 'undefined' && Boolean(globalThis.crossOriginIsolated),
    hasSharedArrayBuffer: typeof SharedArrayBuffer !== 'undefined',
    isStandalone: opts.isStandalone,
    isOffline: opts.isOffline,
  };
}

function createReportId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `bench_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function assembleBenchmarkReport(opts: {
  payload: WorkerBenchmarkPayload;
  device: DeviceEnvironmentInfo;
  totalBenchMs: number;
}): BenchmarkReportV1 {
  const pageOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  // 严禁写入 location.search，避免将口令参数等查询串落入报告
  const pagePath = typeof window !== 'undefined' ? window.location.pathname : '/';
  return {
    schemaVersion: BENCHMARK_SCHEMA_VERSION,
    reportId: createReportId(),
    createdAt: new Date().toISOString(),
    pageOrigin,
    pagePath,
    device: opts.device,
    ...opts.payload,
    totalBenchMs: Math.round(opts.totalBenchMs * 100) / 100,
  };
}

export type BenchmarkUploadResult =
  | { ok: true; response: BenchmarkUploadResponse }
  | { ok: false; error: string };

export async function uploadBenchmarkReport(
  report: BenchmarkReportV1,
  passcode: string,
): Promise<BenchmarkUploadResult> {
  const endpoint = `${resolveWorkerApiOrigin()}/api/bench`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const trimmedCode = passcode.trim();
  if (trimmedCode) {
    headers.Authorization = `Bearer ${trimmedCode}`;
  }

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(report),
    });

    const rawText = await res.text();
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = null;
    }

    if (!res.ok) {
      const serverMsg =
        typeof parsed === 'object' &&
        parsed !== null &&
        'error' in parsed &&
        typeof (parsed as { error: unknown }).error === 'string'
          ? (parsed as { error: string }).error
          : `HTTP ${res.status}`;
      return { ok: false, error: serverMsg };
    }

    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'ok' in parsed &&
      (parsed as { ok: unknown }).ok === true &&
      'key' in parsed &&
      typeof (parsed as { key: unknown }).key === 'string'
    ) {
      return { ok: true, response: parsed as BenchmarkUploadResponse };
    }

    return { ok: false, error: '服务端响应格式异常' };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : '网络请求失败',
    };
  }
}
