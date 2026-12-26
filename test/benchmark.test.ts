import { describe, expect, it, vi } from 'vitest';
import {
  BENCHMARK_MAX_BODY_BYTES,
  BENCHMARK_SCHEMA_VERSION,
  type BenchmarkListResponse,
  type BenchmarkReportV1,
  type BenchmarkUploadResponse,
  computeLatencyStats,
  deriveDeviceTag,
  isValidBenchmarkReportV1,
  sanitizeBenchSlug,
} from '../shared/benchmark';
import { resolveUpstreamModelStoreKey } from '../shared/modelKeys';
import { AREA, type StoneNumColor } from '../src/core/board19';
import { buildBenchmarkRecipe19 } from '../src/engine/benchmark19';
import {
  DEFAULT_GPU_BATCH_BUCKETS,
  type KataGoTfNet19,
  type NetEvalOutput19,
  resolveEvalBatchRows,
} from '../src/engine/katagoTfNet';
import {
  BatchedNetEvaluator19,
  buildPositionFromRecipe19,
  createMctsTimingAccumulator,
  MctsSearch19,
} from '../src/engine/mcts19';
import {
  type BenchR2BucketLike,
  type BenchR2ObjectMeta,
  handleBenchmarkApiRequest,
} from '../worker/benchHandler';

function createSampleReport(overrides: Partial<BenchmarkReportV1> = {}): BenchmarkReportV1 {
  return {
    schemaVersion: BENCHMARK_SCHEMA_VERSION,
    reportId: 'rep-test-001',
    createdAt: '2026-12-26T02:00:00.000Z',
    pageOrigin: 'https://go-coach.dickeylth.workers.dev',
    pagePath: '/',
    device: {
      userAgent: 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)',
      platform: 'iPad',
      deviceTag: 'ipad',
      screenWidth: 1024,
      screenHeight: 768,
      devicePixelRatio: 2,
      hardwareConcurrency: 6,
      deviceMemoryGb: null,
      maxTouchPoints: 5,
      crossOriginIsolated: true,
      hasSharedArrayBuffer: true,
      isStandalone: true,
      isOffline: false,
    },
    engine: {
      backend: 'webgpu',
      gpuAccelerated: true,
      mainModelName: 'kata1-b18c384nbt',
      humanModelName: null,
      defaultFixedBatch: 8,
      hasMetaEncoder: false,
    },
    webgpu: {
      available: true,
      adapterInfo: { vendor: 'apple', architecture: 'metal-3' },
      hasShaderF16: true,
      hasSubgroups: false,
      limits: { maxBufferSize: 268435456 },
    },
    initTimings: {
      main: {
        modelKey: 'kata1-b18c384nbt-v1',
        modelName: 'kata1-b18c384nbt',
        fromCache: true,
        unpackedBytes: 57_000_000,
        loadBytesMs: 120,
        parseModelMs: 45,
        buildTensorsMs: 80,
        warmUpMs: 650,
        totalInitMs: 895,
      },
      human: null,
    },
    memory: {
      before: { numTensors: 120, numDataBuffers: 120, numBytes: 110_000_000, numBytesInGPU: null, unreliable: false },
      after: { numTensors: 120, numDataBuffers: 120, numBytes: 110_000_000, numBytesInGPU: null, unreliable: false },
      leakedTensors: 0,
    },
    batchSweep: {
      items: [
        {
          batchSize: 1,
          compileAndWarmupMs: 400,
          samplesMs: [50, 52, 51],
          stats: computeLatencyStats([50, 52, 51]),
          msPerPositionP50: 51,
        },
        {
          batchSize: 8,
          compileAndWarmupMs: 520,
          samplesMs: [78, 82, 80],
          stats: computeLatencyStats([78, 82, 80]),
          msPerPositionP50: 10,
        },
      ],
      batch1ToBatch8Ratio: 0.638,
      batch1SavedMsVsBatch8: 29,
    },
    mctsProfile: {
      targetVisits: 96,
      completedVisits: 96,
      configuredBatchSize: 8,
      totalSearchMs: 1200,
      selectLeafMs: 140,
      legalAndBannedMs: 110,
      backupMs: 12,
      featureEncodeMs: 25,
      gpuEvalMs: 980,
      otherOverheadMs: 43,
      gpuSharePct: 81.7,
      cpuSharePct: 18.3,
      gpuBatches: 13,
      totalEvaluatedPositions: 96,
      batchSizeHistogram: { '1': 1, '8': 11, '7': 1 },
      cacheHits: 0,
    },
    totalWorkerBenchMs: 2600,
    totalBenchMs: 2610,
    ...overrides,
  };
}

class MemoryMockR2Bucket implements BenchR2BucketLike {
  readonly store = new Map<string, { value: string; uploaded: Date }>();

  async put(key: string, value: string): Promise<void> {
    this.store.set(key, { value, uploaded: new Date('2026-12-26T02:00:00.000Z') });
  }

  async get(key: string): Promise<{ text(): Promise<string> } | null> {
    const hit = this.store.get(key);
    if (!hit) return null;
    return {
      async text() {
        return hit.value;
      },
    };
  }

  async list(options?: { prefix?: string; cursor?: string }) {
    const prefix = options?.prefix ?? '';
    const objects: BenchR2ObjectMeta[] = [];
    for (const [key, item] of this.store.entries()) {
      if (key.startsWith(prefix)) {
        objects.push({
          key,
          size: new TextEncoder().encode(item.value).byteLength,
          uploaded: item.uploaded,
        });
      }
    }
    return { objects, truncated: false };
  }
}

describe('shared/benchmark 纯函数与守卫', () => {
  it('computeLatencyStats 正确处理空数组与排序分位数', () => {
    expect(computeLatencyStats([])).toEqual({
      minMs: 0,
      p50Ms: 0,
      p95Ms: 0,
      maxMs: 0,
      meanMs: 0,
    });
    const stats = computeLatencyStats([80, 10, 40, 20, 100]);
    expect(stats.minMs).toBe(10);
    expect(stats.p50Ms).toBe(40);
    expect(stats.p95Ms).toBe(100);
    expect(stats.maxMs).toBe(100);
    expect(stats.meanMs).toBe(50);
  });

  it('deriveDeviceTag 准确区分常见平板与桌面 UA', () => {
    expect(deriveDeviceTag('Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)', 'iPad')).toBe('ipad');
    expect(
      deriveDeviceTag(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1',
        'MacIntel',
      ),
    ).toBe('ipad');
    expect(deriveDeviceTag('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 'iPhone')).toBe('iphone');
    expect(deriveDeviceTag('Mozilla/5.0 (Linux; Android 14; SM-X910) AppleWebKit/537.36', 'Linux armv8l')).toBe(
      'android-pad',
    );
    expect(deriveDeviceTag('Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari/537.36', 'Linux armv8l')).toBe(
      'android',
    );
    expect(deriveDeviceTag('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)', 'MacIntel')).toBe('mac');
    expect(deriveDeviceTag('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Win32')).toBe('win');
    expect(deriveDeviceTag('CustomBot/1.0', 'Other')).toBe('unknown');
  });

  it('sanitizeBenchSlug 过滤非法字符并截断长度', () => {
    expect(sanitizeBenchSlug('../ipad pro!! @#$')).toBe('ipadpro');
    expect(sanitizeBenchSlug('***', 'fb')).toBe('fb');
    expect(sanitizeBenchSlug('a'.repeat(40)).length).toBe(24);
  });

  it('isValidBenchmarkReportV1 接受合法报告并拒绝缺字段或错误版本', () => {
    const valid = createSampleReport();
    expect(isValidBenchmarkReportV1(valid)).toBe(true);
    expect(isValidBenchmarkReportV1(null)).toBe(false);
    expect(isValidBenchmarkReportV1({ ...valid, schemaVersion: 2 })).toBe(false);
    expect(isValidBenchmarkReportV1({ ...valid, reportId: '' })).toBe(false);
    expect(
      isValidBenchmarkReportV1({
        ...valid,
        batchSweep: { ...valid.batchSweep, items: [] },
      }),
    ).toBe(false);
    expect(
      isValidBenchmarkReportV1({
        ...valid,
        engine: { ...valid.engine, batchBuckets: [1, 2, 4, 8] },
      }),
    ).toBe(true);
    expect(
      isValidBenchmarkReportV1({
        ...valid,
        engine: { ...valid.engine, batchBuckets: null },
      }),
    ).toBe(true);
    expect(
      isValidBenchmarkReportV1({
        ...valid,
        engine: { ...valid.engine, batchBuckets: undefined },
      }),
    ).toBe(true);
    expect(
      isValidBenchmarkReportV1({
        ...valid,
        engine: {
          ...valid.engine,
          batchBuckets: ['1', 2] as unknown as number[],
        },
      }),
    ).toBe(false);
  });

  it('resolveEvalBatchRows 正确处理 fixedBatch、动态分桶与缓冲区上限', () => {
    expect(resolveEvalBatchRows(0, 8, 0, DEFAULT_GPU_BATCH_BUCKETS)).toBe(0);
    expect(resolveEvalBatchRows(1, 8, 8, DEFAULT_GPU_BATCH_BUCKETS)).toBe(8);
    expect(resolveEvalBatchRows(1, 8, 1, null)).toBe(1);
    expect(resolveEvalBatchRows(1, 8, 0, DEFAULT_GPU_BATCH_BUCKETS)).toBe(1);
    expect(resolveEvalBatchRows(2, 8, 0, DEFAULT_GPU_BATCH_BUCKETS)).toBe(2);
    expect(resolveEvalBatchRows(3, 8, 0, DEFAULT_GPU_BATCH_BUCKETS)).toBe(4);
    expect(resolveEvalBatchRows(4, 8, 0, DEFAULT_GPU_BATCH_BUCKETS)).toBe(4);
    expect(resolveEvalBatchRows(5, 8, 0, DEFAULT_GPU_BATCH_BUCKETS)).toBe(8);
    expect(resolveEvalBatchRows(8, 8, 0, DEFAULT_GPU_BATCH_BUCKETS)).toBe(8);
    expect(resolveEvalBatchRows(3, 3, 0, DEFAULT_GPU_BATCH_BUCKETS)).toBe(3);
    expect(resolveEvalBatchRows(3, 8, 0, null)).toBe(3);
  });

  it('resolveUpstreamModelStoreKey 将 .f16.bin.gz 回源落盘映射为 .bin.gz', () => {
    expect(resolveUpstreamModelStoreKey('kata1-b18c384nbt.f16.bin.gz')).toBe(
      'kata1-b18c384nbt.bin.gz',
    );
    expect(resolveUpstreamModelStoreKey('b18c384nbt-humanv0.f16.bin.gz')).toBe(
      'b18c384nbt-humanv0.bin.gz',
    );
    expect(resolveUpstreamModelStoreKey('kata1-b18c384nbt.bin.gz')).toBe(
      'kata1-b18c384nbt.bin.gz',
    );
  });
});

describe('MCTS 计时剖析器与固定基准棋谱', () => {
  it('buildBenchmarkRecipe19 生成 24 手全合法棋局', () => {
    const recipe = buildBenchmarkRecipe19();
    expect(recipe.moves.length).toBe(24);
    const built = buildPositionFromRecipe19(recipe);
    expect(built.board.moveCount).toBe(24);
  });

  it('BatchedNetEvaluator19 与 MctsSearch19 准确累加剖析指标', async () => {
    const recipe = buildBenchmarkRecipe19();
    const built = buildPositionFromRecipe19(recipe);

    const mockNet = {
      modelName: 'mock-b18',
      modelVersion: 14,
      hasMetaEncoder: false,
      fixedBatch: 0,
      async evaluateBatch(
        _spatial: Float32Array,
        _global: Float32Array,
        toPlays: StoneNumColor[],
      ): Promise<NetEvalOutput19[]> {
        return toPlays.map(() => {
          const logits = new Float32Array(AREA + 1);
          logits[0] = 2;
          logits[1] = 1.5;
          logits[AREA] = -3;
          return {
            policyLogits: logits,
            blackWinProb: 0.52,
            blackLossProb: 0.46,
            noResultProb: 0.02,
            blackScoreLead: 0.6,
            blackOwnership: new Float32Array(AREA),
          };
        });
      },
      dispose() {},
    } as unknown as KataGoTfNet19;

    const profiler = createMctsTimingAccumulator();
    const evaluator = new BatchedNetEvaluator19(mockNet, 4, 100, profiler);
    const search = new MctsSearch19(built, {
      komi: recipe.komi,
      evaluator,
      batchSize: 4,
      profiler,
    });

    await search.runPlayouts(9);
    expect(search.visits).toBe(9);
    expect(profiler.gpuBatches).toBeGreaterThanOrEqual(2);
    expect(profiler.batchSizes[0]).toBe(1);
    expect(profiler.totalEvaluatedPositions).toBe(9);
    expect(profiler.selectLeafMs).toBeGreaterThanOrEqual(0);
    expect(profiler.legalAndBannedMs).toBeGreaterThanOrEqual(0);
    expect(profiler.backupMs).toBeGreaterThanOrEqual(0);
    expect(profiler.featureEncodeMs).toBeGreaterThanOrEqual(0);
    expect(profiler.gpuEvalMs).toBeGreaterThanOrEqual(0);

    // 重复查询同一批节点应触发缓存命中
    await evaluator.evaluatePositions([
      {
        pos: {
          stones: built.board.toFlatStones(),
          ko: -1,
          pla: built.board.toPlay,
          recent: [],
          komi: 7.5,
          banned: null,
        },
        key: 'dup_key',
      },
    ]);
    await evaluator.evaluatePositions([
      {
        pos: {
          stones: built.board.toFlatStones(),
          ko: -1,
          pla: built.board.toPlay,
          recent: [],
          komi: 7.5,
          banned: null,
        },
        key: 'dup_key',
      },
    ]);
    expect(profiler.cacheHits).toBe(1);
  });
});

describe('worker/benchHandler /api/bench', () => {
  it('拦截未授权请求并保留 CORS 响应头', async () => {
    const req = new Request('https://example.com/api/bench', {
      method: 'POST',
      headers: { Origin: 'http://localhost:5173', 'Content-Type': 'application/json' },
      body: JSON.stringify(createSampleReport()),
    });
    const res = await handleBenchmarkApiRequest(req, new URL(req.url), { isAuthorized: false });
    expect(res.status).toBe(401);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5173');
  });

  it('拒绝超过 32KB 的请求体', async () => {
    const oversizedByHeader = new Request('https://example.com/api/bench', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': String(BENCHMARK_MAX_BODY_BYTES + 1),
      },
      body: '{}',
    });
    const res1 = await handleBenchmarkApiRequest(oversizedByHeader, new URL(oversizedByHeader.url), {
      isAuthorized: true,
    });
    expect(res1.status).toBe(413);

    const oversizedBody = new Request('https://example.com/api/bench', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pad: 'x'.repeat(BENCHMARK_MAX_BODY_BYTES + 100) }),
    });
    const res2 = await handleBenchmarkApiRequest(oversizedBody, new URL(oversizedBody.url), {
      isAuthorized: true,
    });
    expect(res2.status).toBe(413);
  });

  it('拒绝非法 JSON 与结构不合法报告', async () => {
    const badJson = new Request('https://example.com/api/bench', {
      method: 'POST',
      body: '{invalid',
    });
    const res1 = await handleBenchmarkApiRequest(badJson, new URL(badJson.url), {
      isAuthorized: true,
    });
    expect(res1.status).toBe(400);

    const badSchema = new Request('https://example.com/api/bench', {
      method: 'POST',
      body: JSON.stringify({ schemaVersion: 999 }),
    });
    const res2 = await handleBenchmarkApiRequest(badSchema, new URL(badSchema.url), {
      isAuthorized: true,
    });
    expect(res2.status).toBe(400);
  });

  it('完成 POST 落盘、无桶降级、GET 倒序列表、latest 与单条安全读取', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const bucket = new MemoryMockR2Bucket();
      const rep1 = createSampleReport({ reportId: 'rep-1' });
      const rep2 = createSampleReport({ reportId: 'rep-2' });

      // 无 bucket 降级
      const postNoBucket = new Request('https://example.com/api/bench', {
        method: 'POST',
        body: JSON.stringify(rep1),
      });
      const resNoBucket = await handleBenchmarkApiRequest(postNoBucket, new URL(postNoBucket.url), {
        isAuthorized: true,
      });
      expect(resNoBucket.status).toBe(200);
      const bodyNoBucket = (await resNoBucket.json()) as BenchmarkUploadResponse;
      expect(bodyNoBucket.storedInR2).toBe(false);

      const getNoBucket = new Request('https://example.com/api/bench', { method: 'GET' });
      const resGetNoBucket = await handleBenchmarkApiRequest(getNoBucket, new URL(getNoBucket.url), {
        isAuthorized: true,
      });
      expect(resGetNoBucket.status).toBe(503);

      // 连续写入两条报告
      const post1 = new Request('https://example.com/api/bench', {
        method: 'POST',
        body: JSON.stringify(rep1),
      });
      const res1 = await handleBenchmarkApiRequest(post1, new URL(post1.url), {
        bucket,
        isAuthorized: true,
        now: () => new Date('2026-12-26T02:00:00.000Z'),
        randomId: () => 'aaaa1111',
      });
      expect(res1.status).toBe(200);
      const up1 = (await res1.json()) as BenchmarkUploadResponse;
      expect(up1.storedInR2).toBe(true);
      expect(up1.key).toBe('benchmarks/2026-12-26T02-00-00-000Z-ipad-webgpu-aaaa1111.json');

      const post2 = new Request('https://example.com/api/bench', {
        method: 'POST',
        body: JSON.stringify(rep2),
      });
      const res2 = await handleBenchmarkApiRequest(post2, new URL(post2.url), {
        bucket,
        isAuthorized: true,
        now: () => new Date('2026-12-26T02:05:00.000Z'),
        randomId: () => 'bbbb2222',
      });
      const up2 = (await res2.json()) as BenchmarkUploadResponse;
      expect(up2.storedInR2).toBe(true);

      // 列表应按 key 倒序返回且 latest 为 rep-2
      const listReq = new Request('https://example.com/api/bench?limit=10', { method: 'GET' });
      const listRes = await handleBenchmarkApiRequest(listReq, new URL(listReq.url), {
        bucket,
        isAuthorized: true,
      });
      expect(listRes.status).toBe(200);
      const listBody = (await listRes.json()) as BenchmarkListResponse;
      expect(listBody.count).toBe(2);
      expect(listBody.items[0]?.key).toBe(up2.key);
      expect(listBody.items[1]?.key).toBe(up1.key);
      expect(listBody.latest?.reportId).toBe('rep-2');

      // 单条读取
      const getOneReq = new Request(
        `https://example.com/api/bench?key=${encodeURIComponent(up1.key)}`,
        { method: 'GET' },
      );
      const getOneRes = await handleBenchmarkApiRequest(getOneReq, new URL(getOneReq.url), {
        bucket,
        isAuthorized: true,
      });
      expect(getOneRes.status).toBe(200);
      const oneBody = (await getOneRes.json()) as BenchmarkReportV1;
      expect(oneBody.reportId).toBe('rep-1');

      // 非法路径穿越与不存在 key
      for (const badKey of ['../secret.json', 'benchmarks/a/../b.json', 'models/foo.json', 'benchmarks/a\\b.json']) {
        const badReq = new Request(
          `https://example.com/api/bench?key=${encodeURIComponent(badKey)}`,
          { method: 'GET' },
        );
        const badRes = await handleBenchmarkApiRequest(badReq, new URL(badReq.url), {
          bucket,
          isAuthorized: true,
        });
        expect(badRes.status).toBe(400);
      }

      const missingReq = new Request('https://example.com/api/bench?key=benchmarks/none.json', {
        method: 'GET',
      });
      const missingRes = await handleBenchmarkApiRequest(missingReq, new URL(missingReq.url), {
        bucket,
        isAuthorized: true,
      });
      expect(missingRes.status).toBe(404);

      const delReq = new Request('https://example.com/api/bench', { method: 'DELETE' });
      const delRes = await handleBenchmarkApiRequest(delReq, new URL(delReq.url), {
        bucket,
        isAuthorized: true,
      });
      expect(delRes.status).toBe(405);
      expect(logSpy).toHaveBeenCalled();
    } finally {
      logSpy.mockRestore();
    }
  });
});
