import { describe, expect, it } from 'vitest';
import { isAllowedKataGoModelKey, resolveUpstreamModelStoreKey } from '../shared/modelKeys';
import {
  EngineRequestCancelledError,
  isEngineCancelledError,
  KataGoClient19,
} from '../src/engine/client';
import { DEFAULT_GPU_BATCH_BUCKETS, resolveEvalBatchRows } from '../src/engine/katagoTfNet';

describe('引擎 Batch 分桶与 R2 模型键名保护', () => {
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

  it('isAllowedKataGoModelKey 仅放行 4 个官方 KataGo 模型键', () => {
    expect(isAllowedKataGoModelKey('kata1-b18c384nbt.f16.bin.gz')).toBe(true);
    expect(isAllowedKataGoModelKey('kata1-b18c384nbt.bin.gz')).toBe(true);
    expect(isAllowedKataGoModelKey('b18c384nbt-humanv0.f16.bin.gz')).toBe(true);
    expect(isAllowedKataGoModelKey('b18c384nbt-humanv0.bin.gz')).toBe(true);
    expect(isAllowedKataGoModelKey('yike/123.sgf')).toBe(false);
    expect(isAllowedKataGoModelKey('../secret.bin')).toBe(false);
    expect(isAllowedKataGoModelKey('arbitrary.bin')).toBe(false);
    expect(isAllowedKataGoModelKey('')).toBe(false);
  });

  it('KataGoClient19 完整支持取消语义、保留 init 与 worker.onerror 自动回收', async () => {
    const err = new EngineRequestCancelledError('req_9');
    expect(isEngineCancelledError(err)).toBe(true);
    expect(isEngineCancelledError(new Error('other'))).toBe(false);

    const posted: unknown[] = [];
    let terminated = false;
    let workerInstance: FakeWorker | null = null;
    class FakeWorker {
      onmessage: ((ev: MessageEvent) => void) | null = null;
      onerror: ((ev: Event) => void) | null = null;
      onmessageerror: ((ev: MessageEvent) => void) | null = null;
      constructor() {
        workerInstance = this;
      }
      postMessage(msg: unknown) {
        posted.push(msg);
      }
      terminate() {
        terminated = true;
      }
    }

    const prevWorker = (globalThis as { Worker?: unknown }).Worker;
    (globalThis as { Worker?: unknown }).Worker = FakeWorker;
    try {
      const client = new KataGoClient19();
      const emptyRecipe = { setup: [], whiteFirst: false, moves: [], komi: 7.5, resetPasses: false };
      const initPromise = client.init();
      const analyzeReq = client.analyzePosition(emptyRecipe, 16);

      client.cancelActiveAnalyses();
      await expect(analyzeReq.promise).rejects.toSatisfy(isEngineCancelledError);
      expect(posted.some((m) => (m as { type?: string }).type === 'cancel')).toBe(true);

      // init 未被取消，worker.onerror 会拒绝所有挂起请求并重置 Worker
      workerInstance!.onerror?.(new Event('error'));
      await expect(initPromise).rejects.toThrow(/Worker 异常退出/);
      expect(terminated).toBe(true);
    } finally {
      (globalThis as { Worker?: unknown }).Worker = prevWorker;
    }
  });
});
