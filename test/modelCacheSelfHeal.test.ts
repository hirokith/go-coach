import pako from 'pako';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadOrDownloadModelBytes } from '../src/engine/modelCache';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('modelCache self-healing (D11)', () => {
  it('evicts corrupted cached gzip bytes and transparently re-downloads valid weights', async () => {
    const cacheKey = 'kata-self-heal-test';
    const corrupt = new Uint8Array(2048);
    corrupt[0] = 0x1f;
    corrupt[1] = 0x8b;
    corrupt.fill(0xff, 2);

    const validPayload = new Uint8Array(8192);
    for (let i = 0; i < validPayload.length; i++) {
      validPayload[i] = (i * 31 + 7) & 0xff;
    }
    const validGzipped = pako.gzip(validPayload);

    const store = new Map<string, Uint8Array>([
      [`https://go-coach.local/__model_cache__/${encodeURIComponent(cacheKey)}.bin.gz`, corrupt],
    ]);

    const deleteSpy = vi.fn(async (reqUrl: string) => store.delete(reqUrl));
    const putSpy = vi.fn(async (reqUrl: string, res: Response) => {
      store.set(reqUrl, new Uint8Array(await res.arrayBuffer()));
    });
    const fakeCache = {
      match: async (reqUrl: string) => {
        const hit = store.get(reqUrl);
        return hit ? new Response(hit.slice()) : undefined;
      },
      delete: deleteSpy,
      put: putSpy,
    };

    vi.stubGlobal('caches', {
      open: async () => fakeCache,
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(validGzipped.slice(), {
          status: 200,
          headers: {
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(validGzipped.byteLength),
          },
        }),
      ),
    );

    const loaded = await loadOrDownloadModelBytes(cacheKey, ['https://example.test/model.f16.bin.gz']);

    expect(deleteSpy).toHaveBeenCalledTimes(1);
    expect(putSpy).toHaveBeenCalledTimes(1);
    expect(loaded.byteLength).toBe(validPayload.byteLength);
    expect(loaded[0]).toBe(validPayload[0]);
    expect(loaded[8191]).toBe(validPayload[8191]);
  });
});
