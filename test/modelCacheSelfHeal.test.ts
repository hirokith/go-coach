import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import pako from 'pako';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { inspectKataGoModelHeader } from '../src/engine/katagoParser';
import {
  computeIntegrityDigest,
  HUMAN_B18_CACHE_KEY,
  hasCachedModel,
  loadOrDownloadModelBytes,
  loadOrDownloadParsedModel,
  MAIN_B18_CACHE_KEY,
  MODEL_CACHE_SCHEMA_VERSION,
  type ModelCacheManifestEntry,
  readModelCacheManifest,
  saveCustomModelToCache,
} from '../src/engine/modelCache';

const REAL_MODEL_DIR = process.env.GOCOACH_MODEL_DIR?.trim() ?? '';
const REAL_MAIN_FILENAME = 'kata1-b18c384nbt.f16.bin.gz';
const REAL_HUMAN_FILENAME = 'b18c384nbt-humanv0.f16.bin.gz';
const REAL_MODEL_TEST_TIMEOUT_MS = 30_000;

function resolveRealModelPaths(): { mainPath: string; humanPath: string } {
  const mainPath = join(REAL_MODEL_DIR, REAL_MAIN_FILENAME);
  const humanPath = join(REAL_MODEL_DIR, REAL_HUMAN_FILENAME);
  const missing: string[] = [];
  if (!existsSync(mainPath)) missing.push(mainPath);
  if (!existsSync(humanPath)) missing.push(humanPath);
  if (missing.length > 0) {
    throw new Error(
      `GOCOACH_MODEL_DIR (${REAL_MODEL_DIR}) 缺少必需的模型权重文件: ${missing.join(', ')}`,
    );
  }
  return { mainPath, humanPath };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function buildSyntheticKataPayload(modelName: string, version: 14 | 15, size = 8192): Uint8Array {
  const headerLines =
    version === 15
      ? [
          modelName,
          '15',
          '22',
          '19',
          '20',
          '20',
          '20',
          '20',
          '40',
          '0.25',
          '30',
          '1',
          '0',
          '0',
          '0',
          '0',
          '0',
          '0',
          '0',
          'trunk',
          '1',
          '2',
          '2',
          '2',
          '0',
          '0',
          '0',
          '0',
          '0',
          '0',
          '0',
          '0',
          'model.conv_spatial',
          '3',
          '3',
          '22',
          '2',
          '1',
          '1',
          '@F16@',
        ]
      : [
          modelName,
          '14',
          '22',
          '19',
          '20',
          '20',
          '20',
          '20',
          '40',
          '0.25',
          '30',
          'trunk',
          '1',
          '2',
          '2',
          '2',
          '0',
          '0',
          'model.conv_spatial',
          '3',
          '3',
          '22',
          '2',
          '1',
          '1',
          '@F16@',
        ];
  const header = new TextEncoder().encode(headerLines.join('\n'));
  const out = new Uint8Array(Math.max(size, header.byteLength + 1024));
  out.set(header, 0);
  // Fill remaining bytes with deterministic pseudo-random data so gzipped size stays > 4096 bytes
  let seed = (version * 0x9e3779b1 + modelName.length * 131) >>> 0;
  for (let i = header.byteLength; i < out.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    out[i] = (seed >>> 24) & 0xff;
  }
  return out;
}

function createOpfsMock(initialFiles?: Map<string, Uint8Array>) {
  const files = initialFiles ?? new Map<string, Uint8Array>();
  const removeSpy = vi.fn(async (name: string) => {
    files.delete(name);
  });
  const dirHandle = {
    getFileHandle: vi.fn(async (name: string, opts?: { create?: boolean }) => {
      if (!files.has(name) && !opts?.create) throw new Error(`OPFS missing: ${name}`);
      if (!files.has(name)) files.set(name, new Uint8Array(0));
      return {
        getFile: async () => {
          const buf = files.get(name) ?? new Uint8Array(0);
          return {
            size: buf.byteLength,
            slice: (start?: number, end?: number) => ({
              arrayBuffer: async () => buf.slice(start, end).buffer,
            }),
            arrayBuffer: async () => buf.slice().buffer,
          };
        },
        createWritable: async () => {
          let pending = new Uint8Array(0);
          return {
            write: async (buf: ArrayBuffer) => {
              pending = new Uint8Array(buf);
            },
            close: async () => {
              files.set(name, pending);
            },
          };
        },
      };
    }),
    removeEntry: removeSpy,
  };
  const rootRemoveSpy = vi.fn(async () => {
    files.clear();
  });
  vi.stubGlobal('navigator', {
    storage: {
      getDirectory: async () => ({
        getDirectoryHandle: async () => dirHandle,
        removeEntry: rootRemoveSpy,
      }),
      persist: async () => true,
    },
  });
  return { files, removeSpy, rootRemoveSpy };
}

function createCacheApiMock(
  initialEntries?: Map<string, { bytes: Uint8Array; headers?: Record<string, string> }>,
) {
  const entries =
    initialEntries ?? new Map<string, { bytes: Uint8Array; headers?: Record<string, string> }>();
  const deleteSpy = vi.fn(async (reqUrl: string) => entries.delete(reqUrl));
  const putSpy = vi.fn(async (reqUrl: string, res: Response) => {
    const hdrs: Record<string, string> = {};
    res.headers.forEach((v, k) => {
      hdrs[k] = v;
    });
    entries.set(reqUrl, { bytes: new Uint8Array(await res.arrayBuffer()), headers: hdrs });
  });
  const cacheDeleteSpy = vi.fn(async () => {
    entries.clear();
    return true;
  });
  const fakeCache = {
    match: async (reqUrl: string) => {
      const hit = entries.get(reqUrl);
      if (!hit) return undefined;
      return new Response(hit.bytes.slice(), { headers: hit.headers });
    },
    delete: deleteSpy,
    put: putSpy,
  };
  vi.stubGlobal('caches', {
    open: async () => fakeCache,
    delete: cacheDeleteSpy,
  });
  return { entries, deleteSpy, putSpy, cacheDeleteSpy };
}

function createIdbMock(initialStore?: Map<string, unknown>) {
  const dbStore = initialStore ?? new Map<string, unknown>();
  const makeTx = () => {
    const tx = {
      oncomplete: null as (() => void) | null,
      onerror: null as (() => void) | null,
      onabort: null as (() => void) | null,
      objectStore: () => ({
        get: (k: string) => {
          const req = {
            result: dbStore.get(k),
            onsuccess: null as (() => void) | null,
            onerror: null as (() => void) | null,
          };
          queueMicrotask(() => req.onsuccess?.());
          return req;
        },
        put: (v: unknown, k: string) => {
          dbStore.set(k, v);
          queueMicrotask(() => tx.oncomplete?.());
        },
        delete: (k: string) => {
          dbStore.delete(k);
          queueMicrotask(() => tx.oncomplete?.());
        },
      }),
    };
    return tx;
  };

  vi.stubGlobal('indexedDB', {
    open: () => {
      const req = {
        result: {
          objectStoreNames: { contains: () => true },
          createObjectStore: () => {},
          transaction: () => makeTx(),
        },
        onupgradeneeded: null as (() => void) | null,
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null,
      };
      queueMicrotask(() => {
        req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
    deleteDatabase: () => {
      const req = {
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null,
        onblocked: null as (() => void) | null,
      };
      dbStore.clear();
      queueMicrotask(() => req.onsuccess?.());
      return req;
    },
  });
  return { dbStore };
}

function cacheUrl(key: string): string {
  return `https://go-coach.local/__model_cache__/${encodeURIComponent(key)}.bin.gz`;
}

describe('modelCache self-healing (D11)', () => {
  it('evicts corrupted cached gzip bytes and transparently re-downloads valid weights', async () => {
    const cacheKey = 'kata-self-heal-test';
    const corrupt = new Uint8Array(2048);
    corrupt[0] = 0x1f;
    corrupt[1] = 0x8b;
    corrupt.fill(0xff, 2);

    const validPayload = buildSyntheticKataPayload('self-heal-v14', 14, 8192);
    const validGzipped = pako.gzip(validPayload);

    const store = new Map<string, Uint8Array>([[cacheUrl(cacheKey), corrupt]]);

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

describe('inspectKataGoModelHeader real format validation', () => {
  it('rejects 4096 zero bytes, HTML, garbage, bad version, and truncated @F16@ weights', () => {
    expect(() => inspectKataGoModelHeader(new Uint8Array(4096))).toThrow();
    expect(() =>
      inspectKataGoModelHeader(new TextEncoder().encode('<html><body>502</body></html>')),
    ).toThrow(/HTML/i);
    expect(() => inspectKataGoModelHeader(new Uint8Array([0xde, 0xad, 0xbe, 0xef]))).toThrow();
    expect(() =>
      inspectKataGoModelHeader(new TextEncoder().encode('bad\n99\n22\n19\ntrunk\n1 2 2 2 0 0')),
    ).toThrow(/version/i);
    expect(() =>
      inspectKataGoModelHeader(
        new TextEncoder().encode(
          'trunc\n14\n22\n19\n20 20 20 20 40 0.25 30\ntrunk\n1 2 2 2 0 0\nconv1\n3 3 22 2 1 1\n@F16@1234',
        ),
      ),
    ).toThrow(/Truncated/i);

    const v14 = buildSyntheticKataPayload('synth-v14', 14, 8192);
    const v15 = buildSyntheticKataPayload('synth-v15', 15, 8192);
    expect(inspectKataGoModelHeader(v14).modelVersion).toBe(14);
    expect(inspectKataGoModelHeader(v15).metaEncoderVersion).toBe(1);
  });

  it.skipIf(!REAL_MODEL_DIR)(
    'accepts real read-only KataGo models in GOCOACH_MODEL_DIR',
    () => {
      const { mainPath, humanPath } = resolveRealModelPaths();
      const mainRaw = pako.ungzip(new Uint8Array(readFileSync(mainPath)));
      const humanRaw = pako.ungzip(new Uint8Array(readFileSync(humanPath)));
      const mainInfo = inspectKataGoModelHeader(mainRaw);
      const humanInfo = inspectKataGoModelHeader(humanRaw);
      expect(mainInfo.modelVersion).toBe(14);
      expect(mainInfo.numInputChannels).toBe(22);
      expect(mainInfo.trunkNumChannels).toBe(384);
      expect(humanInfo.modelVersion).toBe(15);
      expect(humanInfo.metaEncoderVersion).toBe(1);
      expect(humanInfo.trunkNumChannels).toBe(384);
    },
    REAL_MODEL_TEST_TIMEOUT_MS,
  );
});

describe('multi-layer offline self-healing & WebKit 4096-zero repro', () => {
  it('recovers offline from intact Cache Storage when OPFS humanv0.bin.gz is 4096 zero bytes (0 fetch, no clearAll)', async () => {
    const mainRaw = buildSyntheticKataPayload('kata1-b18', 14, 8192);
    const humanRaw = buildSyntheticKataPayload('humanv0-b18', 15, 8192);
    const mainGz = pako.gzip(mainRaw);
    const humanGz = pako.gzip(humanRaw);
    const zero4096 = new Uint8Array(4096);

    const opfs = createOpfsMock(
      new Map([
        [`${MAIN_B18_CACHE_KEY}.bin.gz`, mainGz],
        [`${HUMAN_B18_CACHE_KEY}.bin.gz`, zero4096],
      ]),
    );
    const cache = createCacheApiMock(
      new Map([
        [cacheUrl(MAIN_B18_CACHE_KEY), { bytes: mainGz }],
        [cacheUrl(HUMAN_B18_CACHE_KEY), { bytes: humanGz }],
      ]),
    );
    const fetchSpy = vi.fn(async () => {
      throw new Error('network should not be called');
    });
    vi.stubGlobal('fetch', fetchSpy);

    expect(await hasCachedModel(MAIN_B18_CACHE_KEY)).toBe(true);
    expect(await hasCachedModel(HUMAN_B18_CACHE_KEY)).toBe(true);

    const loadedMain = await loadOrDownloadModelBytes(MAIN_B18_CACHE_KEY, ['https://example.test/main']);
    const loadedHuman = await loadOrDownloadModelBytes(HUMAN_B18_CACHE_KEY, ['https://example.test/human']);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(cache.cacheDeleteSpy).not.toHaveBeenCalled();
    expect(opfs.rootRemoveSpy).not.toHaveBeenCalled();
    expect(loadedMain).toEqual(mainRaw);
    expect(loadedHuman).toEqual(humanRaw);
    // Damaged OPFS human file must be repaired from Cache Storage copy
    expect(opfs.files.get(`${HUMAN_B18_CACHE_KEY}.bin.gz`)).toEqual(humanGz);
    // Main OPFS file remains untouched
    expect(opfs.files.get(`${MAIN_B18_CACHE_KEY}.bin.gz`)).toEqual(mainGz);
    // Main legacy Cache API blob must not be rewritten
    expect(cache.putSpy).not.toHaveBeenCalled();
  });

  it.skipIf(!REAL_MODEL_DIR)(
    'reproduces Mac WebKit dual real-model config with 4096-zero OPFS humanv0 and heals offline',
    async () => {
      const { mainPath, humanPath } = resolveRealModelPaths();
      const mainGz = new Uint8Array(readFileSync(mainPath));
      const humanGz = new Uint8Array(readFileSync(humanPath));
      const zero4096 = new Uint8Array(4096);

      const opfs = createOpfsMock(
        new Map([
          [`${MAIN_B18_CACHE_KEY}.bin.gz`, mainGz],
          [`${HUMAN_B18_CACHE_KEY}.bin.gz`, zero4096],
        ]),
      );
      const cache = createCacheApiMock(
        new Map([
          [cacheUrl(MAIN_B18_CACHE_KEY), { bytes: mainGz }],
          [cacheUrl(HUMAN_B18_CACHE_KEY), { bytes: humanGz }],
        ]),
      );
      const fetchSpy = vi.fn(async () => {
        throw new Error('must recover offline with 0 fetches');
      });
      vi.stubGlobal('fetch', fetchSpy);

      const mainHeader = await loadOrDownloadParsedModel(
        MAIN_B18_CACHE_KEY,
        ['https://example.test/main'],
        (u) => inspectKataGoModelHeader(u),
      );
      const humanHeader = await loadOrDownloadParsedModel(
        HUMAN_B18_CACHE_KEY,
        ['https://example.test/human'],
        (u) => inspectKataGoModelHeader(u),
      );

      expect(mainHeader.modelVersion).toBe(14);
      expect(humanHeader.modelVersion).toBe(15);
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(cache.cacheDeleteSpy).not.toHaveBeenCalled();
      expect(opfs.rootRemoveSpy).not.toHaveBeenCalled();
      expect(opfs.files.get(`${HUMAN_B18_CACHE_KEY}.bin.gz`)?.byteLength).toBe(humanGz.byteLength);
    },
    REAL_MODEL_TEST_TIMEOUT_MS,
  );

  it('re-downloads ONLY the broken model when all its layers are corrupt, preserving the other model', async () => {
    const mainRaw = buildSyntheticKataPayload('main-ok', 14, 8192);
    const humanRaw = buildSyntheticKataPayload('human-fresh', 15, 8192);
    const mainGz = pako.gzip(mainRaw);
    const humanGz = pako.gzip(humanRaw);
    const zero4096 = new Uint8Array(4096);

    const opfs = createOpfsMock(
      new Map([
        [`${MAIN_B18_CACHE_KEY}.bin.gz`, mainGz],
        [`${HUMAN_B18_CACHE_KEY}.bin.gz`, zero4096],
      ]),
    );
    const cache = createCacheApiMock(
      new Map([
        [cacheUrl(MAIN_B18_CACHE_KEY), { bytes: mainGz }],
        [cacheUrl(HUMAN_B18_CACHE_KEY), { bytes: zero4096 }],
      ]),
    );
    const fetchSpy = vi.fn(async () =>
      new Response(humanGz.slice(), {
        status: 200,
        headers: {
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(humanGz.byteLength),
        },
      }),
    );
    vi.stubGlobal('fetch', fetchSpy);

    const loadedMain = await loadOrDownloadModelBytes(MAIN_B18_CACHE_KEY, ['https://example.test/main']);
    const loadedHuman = await loadOrDownloadModelBytes(HUMAN_B18_CACHE_KEY, ['https://example.test/human']);

    expect(loadedMain).toEqual(mainRaw);
    expect(loadedHuman).toEqual(humanRaw);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(cache.cacheDeleteSpy).not.toHaveBeenCalled();
    expect(opfs.rootRemoveSpy).not.toHaveBeenCalled();
    expect(opfs.files.get(`${MAIN_B18_CACHE_KEY}.bin.gz`)).toEqual(mainGz);
    expect(opfs.files.get(`${HUMAN_B18_CACHE_KEY}.bin.gz`)).toEqual(humanGz);
  });

  it('supports legacy uncompressed .bin caches and heals corrupted .bin to .bin.gz offline', async () => {
    const raw = buildSyntheticKataPayload('legacy-raw', 14, 8192);
    const opfs = createOpfsMock(new Map([['legacy-key.bin', raw]]));
    createCacheApiMock();
    const fetchSpy = vi.fn(async () => {
      throw new Error('should not fetch');
    });
    vi.stubGlobal('fetch', fetchSpy);

    expect(await hasCachedModel('legacy-key')).toBe(true);
    const loaded = await loadOrDownloadModelBytes('legacy-key', ['https://example.test/m']);
    expect(loaded).toEqual(raw);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect((await readModelCacheManifest('legacy-key'))?.source).toBe('legacy_migrated');

    // Now corrupt legacy OPFS .bin while Cache Storage has valid gzip copy
    const gz = pako.gzip(raw);
    opfs.files.set('legacy-key.bin', new Uint8Array(4096));
    createCacheApiMock(new Map([[cacheUrl('legacy-key'), { bytes: gz }]]));
    const healed = await loadOrDownloadModelBytes('legacy-key', ['https://example.test/m']);
    expect(healed).toEqual(raw);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(opfs.files.has('legacy-key.bin')).toBe(false);
    expect(opfs.files.get('legacy-key.bin.gz')).toEqual(gz);
  });

  it('migrates legacy IDB cache without manifest and avoids redundant full re-hash on warm boot', async () => {
    const raw = buildSyntheticKataPayload('warm-key', 14, 8192);
    const gz = pako.gzip(raw);
    createOpfsMock();
    createCacheApiMock();
    const { dbStore } = createIdbMock(
      new Map<string, unknown>([
        ['warm-idb:meta', { totalBytes: gz.byteLength, chunks: 1 }],
        ['warm-idb:part:0', gz],
      ]),
    );
    const fetchSpy = vi.fn(async () => {
      throw new Error('must stay offline');
    });
    vi.stubGlobal('fetch', fetchSpy);

    expect(await hasCachedModel('warm-idb')).toBe(true);
    expect(await loadOrDownloadModelBytes('warm-idb', ['https://example.test/m'])).toEqual(raw);
    expect(fetchSpy).not.toHaveBeenCalled();
    const migratedMeta = dbStore.get('warm-idb:meta') as { manifest?: ModelCacheManifestEntry };
    expect(migratedMeta.manifest?.source).toBe('legacy_migrated');

    // Warm boot with manifest must NOT call crypto.subtle.digest again
    if (globalThis.crypto?.subtle) {
      const digestSpy = vi.spyOn(globalThis.crypto.subtle, 'digest');
      const warmAgain = await loadOrDownloadModelBytes('warm-idb', ['https://example.test/m']);
      expect(warmAgain).toEqual(raw);
      expect(digestSpy).not.toHaveBeenCalled();

      // Flip 1 byte in stored gzip payload (same length) -> forceFullVerify detects & re-downloads
      const tampered = gz.slice();
      tampered[tampered.length - 2] ^= 0xff;
      dbStore.set('warm-idb:part:0', tampered);
      vi.stubGlobal(
        'fetch',
        vi.fn(async () =>
          new Response(gz.slice(), {
            status: 200,
            headers: {
              'Content-Type': 'application/octet-stream',
              'Content-Length': String(gz.byteLength),
            },
          }),
        ),
      );
      const healed = await loadOrDownloadModelBytes('warm-idb', ['https://example.test/m'], undefined, {
        forceFullVerify: true,
      });
      expect(healed).toEqual(raw);
      expect(digestSpy).toHaveBeenCalled();
    }
  });

  it('invalidates mismatched modelVersion/schemaVersion, preserves custom models, guards truncated downloads & supports fnv1a64', async () => {
    const raw = buildSyntheticKataPayload('ver-key', 14, 8192);
    const gz = pako.gzip(raw);
    const staleManifest: ModelCacheManifestEntry = {
      schemaVersion: MODEL_CACHE_SCHEMA_VERSION,
      key: 'ver-key',
      modelVersion: 'old-v0',
      storedBytes: gz.byteLength,
      unpackedBytes: raw.byteLength,
      storedFormat: 'gzip',
      integrityAlg: 'fnv1a64',
      integrityDigest: '0123456789abcdef',
      source: 'download',
      verifiedAt: 1,
      updatedAt: 1,
    };

    createOpfsMock(
      new Map([
        ['ver-key.bin.gz', gz],
        ['ver-key.manifest.json', new TextEncoder().encode(JSON.stringify(staleManifest))],
      ]),
    );
    createCacheApiMock();

    expect(await hasCachedModel('ver-key', { spec: { modelVersion: 'new-v2' } })).toBe(false);

    // First URL returns truncated body (content-length mismatch), second URL succeeds
    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(gz.subarray(0, 1000).slice(), {
          status: 200,
          headers: {
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(gz.byteLength),
          },
        }),
      )
      .mockResolvedValueOnce(
        new Response(gz.slice(), {
          status: 200,
          headers: {
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(gz.byteLength),
          },
        }),
      );
    vi.stubGlobal('fetch', fetchSpy);

    const downloaded = await loadOrDownloadModelBytes(
      'ver-key',
      ['https://bad.test/truncated', 'https://good.test/ok'],
      undefined,
      { spec: { modelVersion: 'new-v2' } },
    );
    expect(downloaded).toEqual(raw);
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    // storedBytes mismatch detected in O(1)
    expect(
      await hasCachedModel('ver-key', { spec: { modelVersion: 'new-v2', expectedStoredBytes: gz.byteLength + 10 } }),
    ).toBe(false);

    // Custom model is preserved on default load (without explicit modelVersion override)
    await saveCustomModelToCache('custom-keep', raw);
    const offlineFetch = vi.fn(async () => {
      throw new Error('custom must stay offline');
    });
    vi.stubGlobal('fetch', offlineFetch);
    expect(await loadOrDownloadModelBytes('custom-keep', ['https://example.test/c'])).toEqual(raw);
    expect(offlineFetch).not.toHaveBeenCalled();

    // Parse-failure fallback inside loadOrDownloadParsedModel triggers re-download
    const goodRaw = buildSyntheticKataPayload('parse-retry', 14, 8192);
    const goodGz = pako.gzip(goodRaw);
    createOpfsMock(new Map([['parse-retry.bin.gz', goodGz]]));
    createCacheApiMock();
    let parseCalls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(goodGz.slice(), {
          status: 200,
          headers: {
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(goodGz.byteLength),
          },
        }),
      ),
    );
    const parsedOut = await loadOrDownloadParsedModel(
      'parse-retry',
      ['https://example.test/pr'],
      () => {
        parseCalls++;
        if (parseCalls === 1) throw new Error('simulated tail corruption');
        return 'ok';
      },
    );
    expect(parsedOut).toBe('ok');
    expect(parseCalls).toBe(2);

    // Fallback to fnv1a64 when crypto.subtle is unavailable
    vi.stubGlobal('crypto', {});
    createOpfsMock();
    createCacheApiMock();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(gz.slice(), {
          status: 200,
          headers: {
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(gz.byteLength),
          },
        }),
      ),
    );
    await loadOrDownloadModelBytes('fnv-key', ['https://example.test/fnv']);
    expect((await readModelCacheManifest('fnv-key'))?.integrityAlg).toBe('fnv1a64');
  });

  it('rejects cached model failing expectedSha256 and re-downloads matching bytes', async () => {
    const raw = buildSyntheticKataPayload('sha-key', 14, 8192);
    const gz = pako.gzip(raw);
    const wrongSha = '0'.repeat(64);
    const realDigestBuf = await globalThis.crypto.subtle.digest('SHA-256', gz.slice().buffer);
    const realSha = [...new Uint8Array(realDigestBuf)]
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');

    createOpfsMock(new Map([['sha-key.bin.gz', gz]]));
    createCacheApiMock();
    const fetchSpy = vi.fn(async () =>
      new Response(gz.slice(), {
        status: 200,
        headers: {
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(gz.byteLength),
        },
      }),
    );
    vi.stubGlobal('fetch', fetchSpy);

    const out = await loadOrDownloadModelBytes('sha-key', ['https://example.test/sha'], undefined, {
      spec: { expectedSha256: realSha },
    });
    expect(out).toEqual(raw);
    expect(fetchSpy).not.toHaveBeenCalled();

    // Wrong expectedSha256 fails both cache and download verification
    await expect(
      loadOrDownloadModelBytes('sha-key', ['https://example.test/sha'], undefined, {
        spec: { expectedSha256: wrongSha },
      }),
    ).rejects.toThrow();
  });

  it('rebuilds gzip manifest when repairing OPFS from a raw Cache Storage or IDB source with existing raw manifest (source untouched)', async () => {
    const key = 'raw-manifest-repair';
    const raw = buildSyntheticKataPayload('raw-src-v14', 14, 8192);
    const { alg: rawAlg, digest: rawDigest } = await computeIntegrityDigest(raw);
    const rawManifest: ModelCacheManifestEntry = {
      schemaVersion: MODEL_CACHE_SCHEMA_VERSION,
      key,
      modelVersion: `${key}:v1`,
      storedBytes: raw.byteLength,
      unpackedBytes: raw.byteLength,
      storedFormat: 'raw',
      integrityAlg: rawAlg,
      integrityDigest: rawDigest,
      source: 'legacy_migrated',
      verifiedAt: 100,
      updatedAt: 100,
    };
    const zero4096 = new Uint8Array(4096);

    // 1. Raw source with raw manifest in Cache Storage
    const opfs1 = createOpfsMock(new Map([[`${key}.bin.gz`, zero4096]]));
    const cache1 = createCacheApiMock(
      new Map([
        [
          cacheUrl(key),
          {
            bytes: raw,
            headers: {
              'Content-Type': 'application/octet-stream',
              'Content-Length': String(raw.byteLength),
              'X-Model-Manifest': JSON.stringify(rawManifest),
            },
          },
        ],
      ]),
    );
    const fetchSpy = vi.fn(async () => {
      throw new Error('must recover offline with 0 fetches');
    });
    vi.stubGlobal('fetch', fetchSpy);

    const loaded1 = await loadOrDownloadModelBytes(key, ['https://example.test/raw']);
    expect(loaded1).toEqual(raw);
    expect(fetchSpy).not.toHaveBeenCalled();

    const repairedOpfsGz = opfs1.files.get(`${key}.bin.gz`)!;
    expect(repairedOpfsGz[0]).toBe(0x1f);
    expect(repairedOpfsGz[1]).toBe(0x8b);
    const { digest: gzDigest } = await computeIntegrityDigest(repairedOpfsGz);
    const opfsManifest = JSON.parse(
      new TextDecoder().decode(opfs1.files.get(`${key}.manifest.json`)!),
    ) as ModelCacheManifestEntry;
    expect(opfsManifest.storedFormat).toBe('gzip');
    expect(opfsManifest.storedBytes).toBe(repairedOpfsGz.byteLength);
    expect(opfsManifest.unpackedBytes).toBe(raw.byteLength);
    expect(opfsManifest.integrityDigest).toBe(gzDigest);
    expect(opfsManifest.integrityDigest).not.toBe(rawDigest);

    // Undamaged Cache Storage source layer remains untouched (raw bytes + raw manifest)
    expect(cache1.putSpy).not.toHaveBeenCalled();
    expect(cache1.entries.get(cacheUrl(key))?.bytes).toEqual(raw);
    const cacheManifestAfter = JSON.parse(
      cache1.entries.get(cacheUrl(key))?.headers?.['x-model-manifest'] ??
        cache1.entries.get(cacheUrl(key))?.headers?.['X-Model-Manifest'] ??
        '{}',
    ) as ModelCacheManifestEntry;
    expect(cacheManifestAfter.storedFormat).toBe('raw');
    expect(cacheManifestAfter.integrityDigest).toBe(rawDigest);

    // Subsequent startup with forceFullVerify succeeds from repaired OPFS (0 fetch)
    const warmOpfs = await loadOrDownloadModelBytes(key, ['https://example.test/raw'], undefined, {
      forceFullVerify: true,
    });
    expect(warmOpfs).toEqual(raw);
    expect(fetchSpy).not.toHaveBeenCalled();

    // Removing OPFS -> raw Cache Storage source also passes forceFullVerify (0 fetch)
    opfs1.files.clear();
    const fromCacheSource = await loadOrDownloadModelBytes(
      key,
      ['https://example.test/raw'],
      undefined,
      { forceFullVerify: true },
    );
    expect(fromCacheSource).toEqual(raw);
    expect(fetchSpy).not.toHaveBeenCalled();

    // 2. Raw source with raw manifest in IDB
    const opfs2 = createOpfsMock(new Map([[`${key}.bin.gz`, zero4096]]));
    createCacheApiMock();
    const { dbStore } = createIdbMock(
      new Map<string, unknown>([
        [`${key}:meta`, { totalBytes: raw.byteLength, chunks: 1, manifest: rawManifest }],
        [`${key}:part:0`, raw],
      ]),
    );
    const loaded2 = await loadOrDownloadModelBytes(key, ['https://example.test/raw']);
    expect(loaded2).toEqual(raw);
    expect(fetchSpy).not.toHaveBeenCalled();

    const repairedOpfsGz2 = opfs2.files.get(`${key}.bin.gz`)!;
    const opfsManifest2 = JSON.parse(
      new TextDecoder().decode(opfs2.files.get(`${key}.manifest.json`)!),
    ) as ModelCacheManifestEntry;
    expect(opfsManifest2.storedFormat).toBe('gzip');
    expect(opfsManifest2.storedBytes).toBe(repairedOpfsGz2.byteLength);
    expect(opfsManifest2.integrityDigest).not.toBe(rawDigest);

    const idbMetaAfter = dbStore.get(`${key}:meta`) as { manifest: ModelCacheManifestEntry };
    expect(idbMetaAfter.manifest.storedFormat).toBe('raw');
    expect(idbMetaAfter.manifest.integrityDigest).toBe(rawDigest);
    expect(dbStore.get(`${key}:part:0`)).toEqual(raw);

    expect(
      await loadOrDownloadModelBytes(key, ['https://example.test/raw'], undefined, {
        forceFullVerify: true,
      }),
    ).toEqual(raw);
    opfs2.files.clear();
    expect(
      await loadOrDownloadModelBytes(key, ['https://example.test/raw'], undefined, {
        forceFullVerify: true,
      }),
    ).toEqual(raw);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('repairs OPFS with gzip manifest and backfills IDB with raw manifest when raw IDB source lacks manifest', async () => {
    const key = 'raw-idb-nomf';
    const raw = buildSyntheticKataPayload('raw-idb-v14', 14, 8192);
    const opfs = createOpfsMock(new Map([[`${key}.bin.gz`, new Uint8Array(4096)]]));
    createCacheApiMock();
    const { dbStore } = createIdbMock(
      new Map<string, unknown>([
        [`${key}:meta`, { totalBytes: raw.byteLength, chunks: 1 }],
        [`${key}:part:0`, raw],
      ]),
    );
    const fetchSpy = vi.fn(async () => {
      throw new Error('must recover offline with 0 fetches');
    });
    vi.stubGlobal('fetch', fetchSpy);

    expect(await loadOrDownloadModelBytes(key, ['https://example.test/m'])).toEqual(raw);
    expect(fetchSpy).not.toHaveBeenCalled();

    const opfsGz = opfs.files.get(`${key}.bin.gz`)!;
    const opfsManifest = JSON.parse(
      new TextDecoder().decode(opfs.files.get(`${key}.manifest.json`)!),
    ) as ModelCacheManifestEntry;
    expect(opfsManifest.storedFormat).toBe('gzip');
    expect(opfsManifest.storedBytes).toBe(opfsGz.byteLength);

    const idbMeta = dbStore.get(`${key}:meta`) as { manifest: ModelCacheManifestEntry };
    expect(idbMeta.manifest.storedFormat).toBe('raw');
    expect(idbMeta.manifest.storedBytes).toBe(raw.byteLength);

    expect(
      await loadOrDownloadModelBytes(key, ['https://example.test/m'], undefined, {
        forceFullVerify: true,
      }),
    ).toEqual(raw);
    opfs.files.clear();
    expect(
      await loadOrDownloadModelBytes(key, ['https://example.test/m'], undefined, {
        forceFullVerify: true,
      }),
    ).toEqual(raw);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('keeps legacy raw .bin readable when coexisting with corrupt .bin.gz and gzip manifest in OPFS', async () => {
    const key = 'coexist-bin-gz';
    const raw = buildSyntheticKataPayload('coexist-v14', 14, 8192);
    const validGz = pako.gzip(raw);
    const { alg: gzAlg, digest: gzDigest } = await computeIntegrityDigest(validGz);
    const gzipManifest: ModelCacheManifestEntry = {
      schemaVersion: MODEL_CACHE_SCHEMA_VERSION,
      key,
      modelVersion: `${key}:v1`,
      storedBytes: validGz.byteLength,
      unpackedBytes: raw.byteLength,
      storedFormat: 'gzip',
      integrityAlg: gzAlg,
      integrityDigest: gzDigest,
      source: 'download',
      verifiedAt: 100,
      updatedAt: 100,
    };

    const opfs = createOpfsMock(
      new Map([
        [`${key}.bin.gz`, new Uint8Array(4096)],
        [`${key}.bin`, raw],
        [`${key}.manifest.json`, new TextEncoder().encode(JSON.stringify(gzipManifest))],
      ]),
    );
    createCacheApiMock();
    const fetchSpy = vi.fn(async () => {
      throw new Error('must recover offline from legacy .bin');
    });
    vi.stubGlobal('fetch', fetchSpy);

    expect(await hasCachedModel(key)).toBe(true);
    const loaded = await loadOrDownloadModelBytes(key, ['https://example.test/m']);
    expect(loaded).toEqual(raw);
    expect(fetchSpy).not.toHaveBeenCalled();

    expect(opfs.files.has(`${key}.bin`)).toBe(false);
    const healedGz = opfs.files.get(`${key}.bin.gz`)!;
    expect(healedGz[0]).toBe(0x1f);
    expect(healedGz[1]).toBe(0x8b);
    const healedManifest = JSON.parse(
      new TextDecoder().decode(opfs.files.get(`${key}.manifest.json`)!),
    ) as ModelCacheManifestEntry;
    expect(healedManifest.storedFormat).toBe('gzip');
    expect(healedManifest.storedBytes).toBe(healedGz.byteLength);

    expect(
      await loadOrDownloadModelBytes(key, ['https://example.test/m'], undefined, {
        forceFullVerify: true,
      }),
    ).toEqual(raw);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
