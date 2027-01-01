import pako from 'pako';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BLACK, Board19, pt } from '../src/core/board19';
import { EngineRequestCancelledError, isEngineCancelledError, KataGoClient19 } from '../src/engine/client';
import { floatToHalf, parseKataGoModel } from '../src/engine/katagoParser';
import {
  clearCachedModels,
  hasCachedModel,
  loadOrDownloadModelBytes,
  saveCustomModelToCache,
} from '../src/engine/modelCache';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function buildSyntheticKataGoModel(opts: {
  version: number;
  withMeta?: boolean;
  encoding?: 'bin' | 'f16' | 'ascii';
}): Uint8Array {
  const chunks: Uint8Array[] = [];
  const enc = new TextEncoder();
  const tok = (s: string) => chunks.push(enc.encode(`${s}\n`));
  const floats = (count: number) => {
    const mode = opts.encoding ?? 'bin';
    if (mode === 'ascii') {
      tok(new Array(count).fill('0.125').join(' '));
      return;
    }
    if (mode === 'f16') {
      const buf = new Uint8Array(5 + count * 2 + 1);
      buf.set([0x40, 0x46, 0x31, 0x36, 0x40]);
      const dv = new DataView(buf.buffer, 5, count * 2);
      for (let i = 0; i < count; i++) dv.setUint16(i * 2, floatToHalf(0.25), true);
      buf[buf.length - 1] = 0x0a;
      chunks.push(buf);
      return;
    }
    const buf = new Uint8Array(5 + count * 4 + 1);
    buf.set([0x40, 0x42, 0x49, 0x4e, 0x40]);
    const dv = new DataView(buf.buffer, 5, count * 4);
    for (let i = 0; i < count; i++) dv.setFloat32(i * 4, 0.25, true);
    buf[buf.length - 1] = 0x0a;
    chunks.push(buf);
  };
  const bn = (ch: number) => {
    tok(`bn_${ch}`);
    tok(`${ch}`);
    tok('0.0001');
    tok('1'); // hasScale
    tok('1'); // hasBias
    floats(ch); // mean
    floats(ch); // variance
    floats(ch); // scale
    floats(ch); // bias
  };
  const act = (kind = 'ACTIVATION_MISH') => {
    tok('act');
    if (opts.version >= 11) tok(kind);
  };
  const conv = (name: string, ky: number, kx: number, ic: number, oc: number) => {
    tok(name);
    tok(`${ky} ${kx} ${ic} ${oc} 1 1`);
    floats(ky * kx * ic * oc);
  };
  const matmul = (name: string, ic: number, oc: number) => {
    tok(name);
    tok(`${ic} ${oc}`);
    floats(ic * oc);
  };
  const matbias = (name: string, ch: number) => {
    tok(name);
    tok(`${ch}`);
    floats(ch);
  };

  tok('synth-model');
  tok(`${opts.version}`);
  tok('22 19'); // input channels, global channels
  if (opts.version >= 13) {
    tok('20 20 20 20 40 0.25 30');
  }
  if (opts.version >= 15) {
    tok(opts.withMeta ? '1' : '0');
    tok('0 0 0 0 0 0 0');
  }

  tok('trunk');
  tok('3 2 2 2 0 1'); // 3 blocks, C=2
  if (opts.version >= 15) {
    tok('0 0 0 0 0 0'); // trunkNormKind=0 + 5 reserved
  }
  conv('conv1', 3, 3, 22, 2);
  matmul('ginput', 19, 2);

  if (opts.withMeta && opts.version >= 15) {
    tok('metaEncoder');
    tok('192');
    matmul('mm1', 192, 4);
    matbias('mb1', 4);
    act('ACTIVATION_RELU');
    matmul('mm2', 4, 4);
    matbias('mb2', 4);
    act('ACTIVATION_IDENTITY');
    matmul('mm3', 4, 2);
  }

  // Block 1: ordinary
  tok('ordinary_block');
  tok('b1');
  bn(2);
  act('ACTIVATION_RELU');
  conv('b1_w1', 3, 3, 2, 2);
  bn(2);
  act('ACTIVATION_MISH');
  conv('b1_w2', 3, 3, 2, 2);

  // Block 2: gpool
  tok('gpool_block');
  tok('b2');
  bn(2);
  act('ACTIVATION_RELU');
  conv('b2_w1a', 3, 3, 2, 1);
  conv('b2_w1b', 3, 3, 2, 1);
  bn(1);
  act('ACTIVATION_RELU');
  matmul('b2_w1r', 3, 1);
  bn(1);
  act('ACTIVATION_RELU');
  conv('b2_w2', 3, 3, 1, 2);

  // Block 3: nested_bottleneck with 1 inner ordinary block
  tok('nested_bottleneck_block');
  tok('b3');
  tok('1');
  bn(2);
  act('ACTIVATION_MISH');
  conv('b3_pre', 1, 1, 2, 2);
  tok('ordinary_block');
  tok('b3_i0');
  bn(2);
  act('ACTIVATION_MISH');
  conv('b3_i0_w1', 3, 3, 2, 2);
  bn(2);
  act('ACTIVATION_MISH');
  conv('b3_i0_w2', 3, 3, 2, 2);
  bn(2);
  act('ACTIVATION_MISH');
  conv('b3_post', 1, 1, 2, 2);

  // tip
  bn(2);
  act('ACTIVATION_MISH');

  // policy head
  tok('policyhead');
  conv('p1', 1, 1, 2, 2);
  conv('g1', 1, 1, 2, 1);
  bn(1);
  act('ACTIVATION_RELU');
  matmul('gpoolToBias', 3, 2);
  bn(2);
  act('ACTIVATION_RELU');
  conv('p2', 1, 1, 2, 2);
  matmul('passMul', 3, opts.version >= 15 ? 2 : 1);
  if (opts.version >= 15) {
    matbias('passBias', 2);
    act('ACTIVATION_MISH');
    matmul('passMul2', 2, 1);
  }

  // value head
  tok('valuehead');
  conv('v1', 1, 1, 2, 1);
  bn(1);
  act('ACTIVATION_RELU');
  matmul('v2', 3, 2);
  matbias('v2b', 2);
  act('ACTIVATION_RELU');
  matmul('v3', 2, 3);
  matbias('v3b', 3);
  matmul('sv3', 2, 4);
  matbias('sv3b', 4);
  conv('ownership', 1, 1, 1, 1);

  const total = chunks.reduce((s, c) => s + c.byteLength, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

describe('katagoParser full coverage', () => {
  it('parses v15 model with metaEncoder, @BIN@, and re-encodes @F16@', () => {
    const raw = buildSyntheticKataGoModel({ version: 15, withMeta: true, encoding: 'bin' });
    const parsed = parseKataGoModel(raw, true);
    expect(parsed.modelName).toBe('synth-model');
    expect(parsed.modelVersion).toBe(15);
    expect(parsed.metaEncoder?.numInputMetaChannels).toBe(192);
    expect(parsed.trunk.blocks.map((b) => b.kind)).toEqual([
      'ordinary',
      'gpool',
      'nested_bottleneck',
    ]);
    expect(parsed.fp16EncodedBytes?.byteLength).toBeGreaterThan(0);

    // Round-trip the re-encoded @F16@ bytes
    const reparsed = parseKataGoModel(parsed.fp16EncodedBytes!);
    expect(reparsed.modelVersion).toBe(15);
    expect(reparsed.policyOutChannels).toBe(2);
  });

  it('parses v10 ASCII model and rejects unsupported versions/blocks', () => {
    const raw = buildSyntheticKataGoModel({ version: 10, encoding: 'ascii' });
    const parsed = parseKataGoModel(raw);
    expect(parsed.modelVersion).toBe(10);
    expect(parsed.metaEncoder).toBeUndefined();

    expect(() => parseKataGoModel(new TextEncoder().encode('bad 99 22 19'))).toThrow(
      'Unsupported KataGo model version',
    );
    expect(() => parseKataGoModel(new TextEncoder().encode(''))).toThrow('Unexpected EOF');
  });
});

describe('KataGoClient19 full protocol coverage', () => {
  it('handles all RPC methods, progress, scan_progress, cancel, error, and worker crash recovery', async () => {
    const instances: FakeWorker[] = [];
    class FakeWorker {
      onmessage: ((ev: MessageEvent) => void) | null = null;
      onerror: ((ev: ErrorEvent) => void) | null = null;
      onmessageerror: ((ev: MessageEvent) => void) | null = null;
      posted: Array<Record<string, unknown>> = [];
      terminated = false;
      constructor() {
        instances.push(this);
      }
      postMessage(msg: Record<string, unknown>) {
        this.posted.push(msg);
      }
      terminate() {
        this.terminated = true;
      }
      emit(data: unknown) {
        this.onmessage?.({ data } as MessageEvent);
      }
    }
    vi.stubGlobal('Worker', FakeWorker);

    const client = new KataGoClient19();
    const progressEvents: unknown[] = [];
    const unsub = client.onProgress((p) => progressEvents.push(p));

    const initP = client.init({ enableDualNet: true });
    const w = instances[0]!;
    w.emit({ type: 'progress', progress: { modelKey: 'm', phase: 'downloading', loadedBytes: 10 } });
    expect(progressEvents).toHaveLength(1);
    w.emit({ type: 'ready', id: 'req_1', backend: 'webgpu', mainModelName: 'b18', humanModelName: 'h0' });
    expect(await initP).toEqual({ backend: 'webgpu', mainModelName: 'b18', humanModelName: 'h0' });
    unsub();

    const recipe = { setup: [], whiteFirst: false, moves: [], komi: 7.5, resetPasses: false };
    const uploadP = client.uploadCustomModel('human', new Uint8Array([1, 2]));
    w.emit({ type: 'ready', id: 'req_2', backend: 'webgpu', mainModelName: 'b18', humanModelName: 'custom' });
    expect((await uploadP).humanModelName).toBe('custom');

    const botP = client.selectBotMove(recipe, 10);
    w.emit({ type: 'bot_move_done', id: 'req_3', move: pt(3, 3), analysis: { visits: 8 } });
    expect((await botP).move).toBe(pt(3, 3));

    const an = client.analyzePosition(recipe, 20);
    w.emit({ type: 'analyze_done', id: an.id, analysis: { visits: 20 } });
    expect((await an.promise).visits).toBe(20);

    const fw = client.analyzeFourWay(recipe, pt(3, 3), 16, 12, true);
    w.emit({ type: 'four_way_done', id: fw.id, reads: { before: {}, after: {} } });
    expect(await fw.promise).toEqual({ before: {}, after: {} });

    const progressCalls: Array<[number, number]> = [];
    const scan = client.scanGameCrux(recipe, BLACK, (c, t) => progressCalls.push([c, t]));
    w.emit({ type: 'scan_progress', id: scan.id, completed: 2, total: 10 });
    w.emit({ type: 'scan_game_crux_done', id: scan.id, candidates: [], curve: [] });
    expect(progressCalls).toEqual([[2, 10]]);
    expect(await scan.promise).toEqual({ candidates: [], curve: [] });

    // Cancel active analysis
    const toCancel = client.analyzePosition(recipe, 40);
    client.cancelActiveAnalyses();
    await expect(toCancel.promise).rejects.toBeInstanceOf(EngineRequestCancelledError);
    expect(isEngineCancelledError(new EngineRequestCancelledError('x'))).toBe(true);

    // Server-side cancelled message
    const serverCancel = client.analyzePosition(recipe, 40);
    w.emit({ type: 'cancelled', id: serverCancel.id });
    await expect(serverCancel.promise).rejects.toBeInstanceOf(EngineRequestCancelledError);

    // Worker error response
    const errReq = client.analyzePosition(recipe, 40);
    w.emit({ type: 'error', id: errReq.id, message: 'boom' });
    await expect(errReq.promise).rejects.toThrow('boom');

    // Crash via onerror & onmessageerror
    const crashReq = client.analyzePosition(recipe, 40);
    w.onerror?.({} as ErrorEvent);
    await expect(crashReq.promise).rejects.toThrow('异常退出');

    const msgErrReq = client.analyzePosition(recipe, 40);
    instances[1]!.onmessageerror?.({} as MessageEvent);
    await expect(msgErrReq.promise).rejects.toThrow('通信异常');

    client.dispose();
  });
});

describe('modelCache OPFS, Cache API, IDB & download fallback', () => {
  it('saves/reads/evicts via OPFS createSyncAccessHandle and clears caches', async () => {
    const files = new Map<string, Uint8Array>();
    const dirHandle = {
      getFileHandle: vi.fn(async (name: string, opts?: { create?: boolean }) => {
        if (!files.has(name) && !opts?.create) throw new Error('not found');
        if (!files.has(name)) files.set(name, new Uint8Array(0));
        return {
          getFile: async () => {
            throw new Error('force sync handle');
          },
          createSyncAccessHandle: async () => {
            let buf = files.get(name) ?? new Uint8Array(0);
            return {
              getSize: () => buf.byteLength,
              read: (out: Uint8Array, opts?: { at?: number }) => {
                const slice = buf.subarray(opts?.at ?? 0, (opts?.at ?? 0) + out.byteLength);
                out.set(slice);
                return slice.byteLength;
              },
              write: (chunk: Uint8Array, opts?: { at?: number }) => {
                const at = opts?.at ?? 0;
                const next = new Uint8Array(Math.max(buf.byteLength, at + chunk.byteLength));
                next.set(buf);
                next.set(chunk, at);
                buf = next;
                files.set(name, buf);
                return chunk.byteLength;
              },
              truncate: (size: number) => {
                buf = buf.slice(0, size);
                files.set(name, buf);
              },
              flush: () => {},
              close: () => {},
            };
          },
        };
      }),
      removeEntry: vi.fn(async (name: string) => {
        files.delete(name);
      }),
    };
    const root = {
      getDirectoryHandle: vi.fn(async () => dirHandle),
      removeEntry: vi.fn(async () => {
        files.clear();
      }),
    };
    vi.stubGlobal('navigator', {
      storage: {
        getDirectory: vi.fn(async () => root),
        persist: vi.fn(async () => true),
      },
    });
    const cacheDelete = vi.fn(async () => true);
    vi.stubGlobal('caches', {
      open: async () => ({
        match: async () => undefined,
        put: async () => {},
        delete: async () => true,
      }),
      delete: cacheDelete,
    });

    const payload = new Uint8Array(6000).fill(42);
    const unpacked = await saveCustomModelToCache('custom-opfs', pako.gzip(payload));
    expect(unpacked.byteLength).toBe(6000);
    expect(await hasCachedModel('custom-opfs')).toBe(false); // gzipped 6000 zeros/42s compresses < 4096

    // Incompressible pseudo-random bytes with valid KataGo v14 header stay > 4096 bytes even gzipped
    const headerBytes = new TextEncoder().encode(
      'synth-opfs-v14\n14\n22\n19\n20 20 20 20 40 0.25 30\ntrunk\n1 2 2 2 0 0\nconv1\n3 3 22 2 1 1\n@F16@',
    );
    const big = new Uint8Array(8192);
    big.set(headerBytes, 0);
    let seed = 0x12345678;
    for (let i = headerBytes.length; i < big.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      big[i] = (seed >>> 24) & 0xff;
    }
    await saveCustomModelToCache('big-opfs', big);
    expect(await hasCachedModel('big-opfs')).toBe(true);

    // Download fallback: first returns HTML, second returns valid gzip stream
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response('<html>err</html>', { status: 200, headers: { 'Content-Type': 'text/html' } }),
        )
        .mockResolvedValueOnce(
          new Response(pako.gzip(big).slice(), {
            status: 200,
            headers: {
              'Content-Type': 'application/octet-stream',
              'Content-Length': String(pako.gzip(big).byteLength),
            },
          }),
        ),
    );
    const downloaded = await loadOrDownloadModelBytes('dl-fallback', [
      'https://bad.test/html',
      'https://good.test/model.bin.gz',
    ]);
    expect(downloaded.byteLength).toBe(big.byteLength);

    await clearCachedModels();
    expect(root.removeEntry).toHaveBeenCalledWith('katago-models', { recursive: true });
    expect(cacheDelete).toHaveBeenCalled();
  });

  it('sanity check Board19 helper import used by engine tests', () => {
    const b = new Board19();
    expect(b.play(pt(3, 3))).toBe(0);
    expect(b.color[pt(3, 3)]).toBe(BLACK);
  });
});
