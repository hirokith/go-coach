import * as tf from '@tensorflow/tfjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AREA, BLACK, Board19, PASS, pt, WHITE } from '../src/core/board19';
import {
  fillHumanSlMeta19,
  fillInputsV7_19,
  GLOBAL_CHANNELS,
  SPATIAL_CHANNELS,
} from '../src/engine/features19';
import { floatToHalf, parseKataGoModel } from '../src/engine/katagoParser';
import { KataGoTfNet19, type NetEvalOutput19 } from '../src/engine/katagoTfNet';
import {
  BatchedNetEvaluator19,
  buildPositionFromRecipe19,
  fastAnalyzeFourWay19,
  isTerritorySettledForPass19,
  MctsSearch19,
  scanGameCrux19,
  selectBotMoveForKyu19,
} from '../src/engine/mcts19';
import {
  clearCachedModels,
  evictPersistedModel,
  hasCachedModel,
  loadOrDownloadModelBytes,
  saveCustomModelToCache,
} from '../src/engine/modelCache';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function buildTinyV15ModelBytes(): Uint8Array {
  const chunks: Uint8Array[] = [];
  const enc = new TextEncoder();
  const tok = (s: string) => chunks.push(enc.encode(`${s}\n`));
  const floats = (count: number) => {
    const buf = new Uint8Array(5 + count * 2 + 1);
    buf.set([0x40, 0x46, 0x31, 0x36, 0x40]); // @F16@
    const dv = new DataView(buf.buffer, 5, count * 2);
    for (let i = 0; i < count; i++) dv.setUint16(i * 2, floatToHalf(0.05), true);
    buf[buf.length - 1] = 0x0a;
    chunks.push(buf);
  };
  const bn = (ch: number) => {
    tok(`bn_${ch}`);
    tok(`${ch}`);
    tok('0.0001');
    tok('1');
    tok('1');
    floats(ch);
    floats(ch);
    floats(ch);
    floats(ch);
  };
  const act = (kind = 'ACTIVATION_MISH') => {
    tok('act');
    tok(kind);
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

  tok('tiny-v15-cpu');
  tok('15');
  tok('22 19');
  tok('20 20 20 20 40 0.25 30');
  tok('1'); // metaEncoderVersion=1
  tok('0 0 0 0 0 0 0');
  tok('trunk');
  tok('3 2 2 2 0 1');
  tok('0 0 0 0 0 0');
  conv('conv1', 3, 3, 22, 2);
  matmul('ginput', 19, 2);

  tok('metaEncoder');
  tok('192');
  matmul('mm1', 192, 4);
  matbias('mb1', 4);
  act('ACTIVATION_RELU');
  matmul('mm2', 4, 4);
  matbias('mb2', 4);
  act('ACTIVATION_IDENTITY');
  matmul('mm3', 4, 2);

  tok('ordinary_block');
  tok('b1');
  bn(2);
  act('ACTIVATION_RELU');
  conv('b1_w1', 3, 3, 2, 2);
  bn(2);
  act('ACTIVATION_MISH');
  conv('b1_w2', 3, 3, 2, 2);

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

  bn(2);
  act('ACTIVATION_MISH');

  tok('policyhead');
  conv('p1', 1, 1, 2, 2);
  conv('g1', 1, 1, 2, 1);
  bn(1);
  act('ACTIVATION_RELU');
  matmul('gpoolToBias', 3, 2);
  bn(2);
  act('ACTIVATION_RELU');
  conv('p2', 1, 1, 2, 2);
  matmul('passMul', 3, 2);
  matbias('passBias', 2);
  act('ACTIVATION_MISH');
  matmul('passMul2', 2, 1);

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

function makeFakeNet(): KataGoTfNet19 {
  return {
    evaluateBatch: vi.fn(
      async (
        _s: Float32Array,
        _g: Float32Array,
        toPlays: Array<1 | 2>,
      ): Promise<NetEvalOutput19[]> =>
        toPlays.map((pla, idx) => {
          const policyLogits = new Float32Array(AREA + 1).fill(-4);
          policyLogits[3 * 19 + 3] = 2.0; // D16
          policyLogits[3 * 19 + 15] = 1.6; // Q16
          policyLogits[15 * 19 + 15] = 1.2; // Q4
          policyLogits[15 * 19 + 3] = 1.0; // D4
          policyLogits[AREA] = -2.0;
          const own = new Float32Array(AREA).fill(pla === BLACK ? 0.3 : -0.3);
          return {
            policyLogits,
            blackWinProb: 0.52 + idx * 0.01,
            blackLossProb: 0.48 - idx * 0.01,
            noResultProb: 0,
            blackScoreLead: 1.5,
            blackOwnership: own,
          };
        }),
    ),
    dispose: vi.fn(),
  } as unknown as KataGoTfNet19;
}

describe('KataGoTfNet19 real CPU forward pass', () => {
  it('runs ordinary, gpool, nested_bottleneck, and metaEncoder blocks on TFJS cpu backend', async () => {
    await tf.setBackend('cpu');
    await tf.ready();
    const parsed = parseKataGoModel(buildTinyV15ModelBytes());
    const net = new KataGoTfNet19(parsed);

    const spatial = new Float32Array(AREA * SPATIAL_CHANNELS);
    const global = new Float32Array(GLOBAL_CHANNELS);
    const meta = new Float32Array(192);
    fillHumanSlMeta19('rank_15k', 'black', meta);
    const before = tf.memory().numTensors;
    const outputs = await net.evaluateBatch(spatial, global, [BLACK], meta);
    expect(outputs).toHaveLength(1);
    expect(outputs[0]!.policyLogits.length).toBe(AREA + 1);
    expect(outputs[0]!.blackOwnership.length).toBe(AREA);
    expect(Number.isFinite(outputs[0]!.blackWinProb)).toBe(true);
    const repeated = await net.evaluateBatch(spatial, global, [BLACK], meta);
    expect(repeated).toEqual(outputs);
    expect(tf.memory().numTensors).toBe(before);
    net.dispose();
  });
});

describe('features19 & mcts19 comprehensive coverage', () => {
  it('fills spatial/global features for complex board with ko, captures, and pass history', () => {
    const b = new Board19();
    // Create a simple black chain in atari and white surround
    b.play(pt(3, 3)); // B
    b.play(pt(3, 2)); // W
    b.play(pt(15, 15)); // B
    b.play(pt(3, 4)); // W
    b.play(pt(15, 14)); // B
    b.play(pt(2, 3)); // W
    b.play(PASS); // B pass

    const spatial = new Float32Array(AREA * SPATIAL_CHANNELS);
    const global = new Float32Array(GLOBAL_CHANNELS);
    fillInputsV7_19(
      {
        stones: b.toFlatStones(),
        ko: -1,
        pla: WHITE,
        recent: [
          { move: pt(2, 3), color: WHITE },
          { move: PASS, color: BLACK },
        ],
        komi: 7.5,
        banned: null,
      },
      spatial,
      global,
    );
    expect(spatial.some((v) => v !== 0)).toBe(true);
    expect(global.some((v) => v !== 0)).toBe(true);

    const meta = new Float32Array(192);
    fillHumanSlMeta19('rank_15k', 'black', meta);
    expect(meta.length).toBe(192);
  });

  it('runs MctsSearch19, selectBotMoveForKyu19, fastAnalyzeFourWay19, scanGameCrux19', async () => {
    const recipe = {
      setup: [[pt(3, 3), BLACK] as [number, 1 | 2]],
      whiteFirst: true,
      moves: [
        [pt(15, 3), WHITE] as [number, 1 | 2],
        [pt(3, 15), BLACK] as [number, 1 | 2],
        [pt(15, 15), WHITE] as [number, 1 | 2],
        [pt(5, 3), BLACK] as [number, 1 | 2],
      ],
      komi: 7.5,
      resetPasses: false,
    };
    const built = buildPositionFromRecipe19(recipe);
    expect(built.board.color[pt(3, 3)]).toBe(BLACK);

    const mainNet = makeFakeNet();
    const evaluator = new BatchedNetEvaluator19(mainNet, 4);
    const search = new MctsSearch19(built, { komi: 7.5, evaluator, batchSize: 4 });

    await search.runPlayouts(12);
    const an = search.toAnalysis(12);
    expect(an.moves.length).toBeGreaterThan(0);

    const bot = selectBotMoveForKyu19({
      board: built.board,
      komi: 7.5,
      kyu: 15,
      analysis: an,
    });
    expect(typeof bot).toBe('number');

    const fourWay = await fastAnalyzeFourWay19({
      beforeRecipe: recipe,
      move: pt(10, 10),
      evaluator,
    });
    expect(fourWay.before.moves.length).toBeGreaterThan(0);
    expect(fourWay.after.moves.length).toBeGreaterThan(0);

    const scanProgress: Array<[number, number]> = [];
    const scanRes = await scanGameCrux19({
      evaluator,
      recipe,
      targetColor: 'both',
      onProgress: (c, t) => scanProgress.push([c, t]),
    });
    expect(scanRes.curve.length).toBeGreaterThan(0);
    expect(scanProgress.length).toBeGreaterThan(0);

    expect(
      typeof isTerritorySettledForPass19(
        built.board,
        new Float32Array(AREA).fill(0.95),
        'proactive',
      ),
    ).toBe('boolean');
  });
});

describe('modelCache IndexedDB & OPFS createWritable fallback', () => {
  it('reads/writes/evicts chunked IDB when OPFS and Cache API are unavailable', async () => {
    const dbStore = new Map<string, unknown>();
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
    vi.stubGlobal('caches', undefined);
    vi.stubGlobal('navigator', {});

    const big = new Uint8Array(6000);
    let seed = 0xabcdef12;
    for (let i = 0; i < big.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      big[i] = (seed >>> 24) & 0xff;
    }

    await saveCustomModelToCache('idb-test', big);
    expect(await hasCachedModel('idb-test')).toBe(true);
    await evictPersistedModel('idb-test');
    expect(await hasCachedModel('idb-test')).toBe(false);
    await clearCachedModels();
  });

  it('writes via OPFS createWritable when createSyncAccessHandle is absent', async () => {
    const files = new Map<string, Uint8Array>();
    const dirHandle = {
      getFileHandle: async (name: string) => ({
        getFile: async () => {
          const buf = files.get(name) ?? new Uint8Array(0);
          return { size: buf.byteLength, arrayBuffer: async () => buf.slice().buffer };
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
      }),
      removeEntry: async (name: string) => {
        files.delete(name);
      },
    };
    vi.stubGlobal('navigator', {
      storage: {
        getDirectory: async () => ({
          getDirectoryHandle: async () => dirHandle,
          removeEntry: async () => files.clear(),
        }),
      },
    });
    vi.stubGlobal('caches', undefined);

    const data = new Uint8Array(5000);
    let seed = 0x99887766;
    for (let i = 0; i < data.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      data[i] = (seed >>> 24) & 0xff;
    }
    await saveCustomModelToCache('writable-test', data);
    expect(await hasCachedModel('writable-test')).toBe(true);

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('not found', { status: 404 })),
    );
    await expect(
      loadOrDownloadModelBytes('missing-key', ['https://example.test/404']),
    ).rejects.toThrow('404');
  });
});
