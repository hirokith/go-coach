import { afterEach, describe, expect, it, vi } from 'vitest';
import { AREA, BLACK, pt } from '../src/core/board19';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  vi.restoreAllMocks();
});

describe('katagoWorker.ts message protocol coverage', () => {
  it('handles init, bot_move, analyze, fast/deep analyze_four_way, scan_game_crux, upload_model, and cancel', async () => {
    const posted: Array<Record<string, unknown>> = [];
    const fakeSelf = {
      postMessage: (msg: Record<string, unknown>) => posted.push(msg),
      onmessage: null as ((ev: MessageEvent) => void) | null,
      location: { protocol: 'http:', hostname: 'localhost', port: '4173', origin: 'http://localhost:4173' },
    };
    vi.stubGlobal('self', fakeSelf);

    vi.doMock('@tensorflow/tfjs', () => ({
      setBackend: vi.fn(async () => true),
      ready: vi.fn(async () => {}),
      getBackend: vi.fn(() => 'cpu'),
      env: vi.fn(() => ({ set: vi.fn() })),
      dispose: vi.fn(),
    }));
    vi.doMock('@tensorflow/tfjs-backend-wasm', () => ({
      setWasmPaths: vi.fn(),
    }));
    vi.doMock('@tensorflow/tfjs-backend-webgpu', () => ({}));
    vi.doMock('../src/engine/modelCache', () => ({
      DEFAULT_MAIN_MODEL_URLS: ['https://example.test/main.bin.gz'],
      DEFAULT_HUMAN_MODEL_URLS: ['https://example.test/human.bin.gz'],
      MAIN_B18_CACHE_KEY: 'main-key',
      HUMAN_B18_CACHE_KEY: 'human-key',
      hasCachedModel: vi.fn(async () => true),
      loadOrDownloadModelBytes: vi.fn(async () => new Uint8Array(4096)),
      maybeGunzipWeights: vi.fn((b: Uint8Array) => b),
      saveCustomModelToCache: vi.fn(async (_k: string, b: Uint8Array) => b),
      shouldEnableDualNetByDefault: vi.fn(() => true),
    }));
    vi.doMock('../src/engine/katagoParser', () => ({
      NUM_INPUT_META_CHANNELS_V1: 192,
      parseKataGoModel: vi.fn(() => ({
        modelName: 'mock-b18',
        modelVersion: 15,
        metaEncoderVersion: 1,
        metaEncoder: { numInputMetaChannels: 192 },
      })),
    }));
    vi.doMock('../src/engine/katagoTfNet', () => ({
      DEFAULT_GPU_BATCH_BUCKETS: [1, 2, 4],
      maskedPolicySoftmax: vi.fn(() => new Float32Array(AREA + 1)),
      KataGoTfNet19: class {
        hasMetaEncoder = true;
        async evaluateBatch(_s: Float32Array, _g: Float32Array, toPlays: Array<1 | 2>) {
          return toPlays.map(() => {
            const policyLogits = new Float32Array(AREA + 1).fill(-3);
            policyLogits[3 * 19 + 3] = 2.0;
            policyLogits[3 * 19 + 15] = 1.5;
            return {
              policyLogits,
              blackWinProb: 0.52,
              blackLossProb: 0.48,
              noResultProb: 0,
              blackScoreLead: 1.2,
              blackOwnership: new Float32Array(AREA).fill(0.1),
            };
          });
        }
        dispose() {}
      },
    }));

    await import('../src/engine/katagoWorker');

    const send = (data: Record<string, unknown>) =>
      fakeSelf.onmessage?.({ data } as MessageEvent);
    const waitFor = async (predicate: () => boolean) => {
      for (let i = 0; i < 60; i++) {
        if (predicate()) return;
        await new Promise((r) => setTimeout(r, 10));
      }
      throw new Error(`Timed out waiting for worker response. Got: ${JSON.stringify(posted)}`);
    };

    const recipe = {
      setup: [],
      whiteFirst: false,
      moves: [[pt(3, 3), BLACK] as [number, 1 | 2]],
      komi: 7.5,
      resetPasses: false,
    };

    send({ type: 'init', id: 'w_init', enableDualNet: true });
    await waitFor(() => posted.some((p) => p.type === 'ready' && p.id === 'w_init'));

    send({ type: 'analyze', id: 'w_an', recipe, visits: 4 });
    await waitFor(() => posted.some((p) => p.type === 'analyze_done' && p.id === 'w_an'));

    send({ type: 'bot_move', id: 'w_bot', recipe, kyu: 15 });
    await waitFor(() => posted.some((p) => p.type === 'bot_move_done' && p.id === 'w_bot'));

    send({ type: 'analyze_four_way', id: 'w_fw_fast', beforeRecipe: recipe, move: pt(15, 3), visits: 4, kyu: 15, fast: true });
    await waitFor(() => posted.some((p) => p.type === 'four_way_done' && p.id === 'w_fw_fast'));

    send({ type: 'analyze_four_way', id: 'w_fw_deep', beforeRecipe: recipe, move: pt(15, 3), visits: 6, kyu: 15, fast: false, withBestBranch: true });
    await waitFor(() => posted.some((p) => p.type === 'four_way_done' && p.id === 'w_fw_deep'));

    send({ type: 'scan_game_crux', id: 'w_scan', recipe, targetColor: 'both' });
    await waitFor(() => posted.some((p) => p.type === 'scan_game_crux_done' && p.id === 'w_scan'));

    send({ type: 'upload_model', id: 'w_up', slot: 'main', bytes: new Uint8Array(4096) });
    await waitFor(() => posted.some((p) => p.type === 'ready' && p.id === 'w_up'));

    send({ type: 'cancel', targetId: 'w_nonexistent' });
    expect(posted.some((p) => p.type === 'ready' && p.id === 'w_up')).toBe(true);
  });
});

describe('kokoroTtsWorker.ts message protocol coverage', () => {
  it('handles init, synthesize, chunk emission, done, and cancel', async () => {
    const posted: Array<Record<string, unknown>> = [];
    const listeners = new Map<string, Array<(ev: MessageEvent) => void>>();
    const fakeSelf = {
      postMessage: (msg: Record<string, unknown>) => posted.push(msg),
      addEventListener: (type: string, cb: (ev: MessageEvent) => void) => {
        const arr = listeners.get(type) ?? [];
        arr.push(cb);
        listeners.set(type, arr);
      },
      location: { origin: 'http://localhost:4173' },
    };
    vi.stubGlobal('self', fakeSelf);

    vi.doMock('@huggingface/transformers', () => ({
      env: {
        allowLocalModels: false,
        allowRemoteModels: false,
        remoteHost: '',
        remotePathTemplate: '',
        useBrowserCache: false,
        backends: { onnx: { wasm: { wasmPaths: '' } } },
      },
    }));
    vi.doMock('@uzen/kokoro-js', () => ({
      env: { wasmPaths: null },
      KokoroTTS: {
        from_pretrained: vi.fn(async (_id: string, opts: { progress_callback?: (e: unknown) => void }) => {
          opts.progress_callback?.({ status: 'progress', file: 'model.onnx', loaded: 50, total: 100 });
          opts.progress_callback?.({ status: 'done', file: 'model.onnx' });
          return {
            generate: vi.fn(async () => ({
              audio: new Float32Array([0.1, -0.1, 0.2]),
              sampling_rate: 24000,
            })),
          };
        }),
      },
    }));

    await import('../src/tts/kokoroTtsWorker');

    const emit = (data: Record<string, unknown>) => {
      for (const cb of listeners.get('message') ?? []) {
        cb({ data } as MessageEvent);
      }
    };
    const waitFor = async (predicate: () => boolean) => {
      for (let i = 0; i < 60; i++) {
        if (predicate()) return;
        await new Promise((r) => setTimeout(r, 10));
      }
      throw new Error(`Timed out waiting for TTS worker. Got: ${JSON.stringify(posted)}`);
    };

    emit({ type: 'init', baseOrigin: 'http://localhost:4173' });
    await waitFor(() => posted.some((p) => p.type === 'ready'));

    emit({
      type: 'synthesize',
      requestId: 7,
      baseOrigin: 'http://localhost:4173',
      clauses: ['黑棋落子星位。'],
      voice: 'zf_001',
      speed: 1.0,
    });
    await waitFor(() => posted.some((p) => p.type === 'done' && p.requestId === 7));

    expect(posted.some((p) => p.type === 'chunk' && p.requestId === 7)).toBe(true);
    emit({ type: 'cancel', requestId: 7 });
  });
});
