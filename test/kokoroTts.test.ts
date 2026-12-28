import { describe, expect, it } from 'vitest';
import {
  KOKORO_MODEL_ID,
  ORT_WEB_VERSION,
  resolveAllowedKokoroHfPath,
  resolveAllowedOrtPath,
} from '../shared/kokoroModelKeys';
import {
  createKokoroProgressAggregator,
  type KokoroProgressSnapshot,
} from '../src/tts/kokoroProgress';
import {
  normalizeGoSpeechText,
  splitGoSpeechClauses,
} from '../src/tts/normalizeGoSpeechText';

describe('Kokoro-82M v1.1 中文同源白名单校验', () => {
  it('放行合法配置文件、ONNX 权重与中文音色包并映射到 R2 存储键', () => {
    expect(
      resolveAllowedKokoroHfPath(`hf/${KOKORO_MODEL_ID}/resolve/main/config.json`),
    ).toEqual({
      upstreamPath: `${KOKORO_MODEL_ID}/resolve/main/config.json`,
      storeKey: 'kokoro-v1.1-zh/config.json',
      contentType: 'application/json; charset=utf-8',
      allowBufferCacheWhenChunked: true,
    });

    expect(
      resolveAllowedKokoroHfPath(`hf/${KOKORO_MODEL_ID}/resolve/main/onnx/model_fp16.onnx`),
    ).toEqual({
      upstreamPath: `${KOKORO_MODEL_ID}/resolve/main/onnx/model_fp16.onnx`,
      storeKey: 'kokoro-v1.1-zh/onnx/model_fp16.onnx',
      contentType: 'application/octet-stream',
      allowBufferCacheWhenChunked: false,
    });

    expect(
      resolveAllowedKokoroHfPath(`hf/${KOKORO_MODEL_ID}/resolve/main/voices/zf_001.bin`),
    ).toEqual({
      upstreamPath: `${KOKORO_MODEL_ID}/resolve/main/voices/zf_001.bin`,
      storeKey: 'kokoro-v1.1-zh/voices/zf_001.bin',
      contentType: 'application/octet-stream',
      allowBufferCacheWhenChunked: true,
    });

    expect(
      resolveAllowedKokoroHfPath(`hf/${KOKORO_MODEL_ID}/resolve/main/voices/zm_009.bin`),
    ).toEqual({
      upstreamPath: `${KOKORO_MODEL_ID}/resolve/main/voices/zm_009.bin`,
      storeKey: 'kokoro-v1.1-zh/voices/zm_009.bin',
      contentType: 'application/octet-stream',
      allowBufferCacheWhenChunked: true,
    });
  });

  it('严格拦截路径穿越、非白名单仓库与未允许文件', () => {
    expect(
      resolveAllowedKokoroHfPath(`hf/${KOKORO_MODEL_ID}/resolve/main/../config.json`),
    ).toBeNull();
    expect(
      resolveAllowedKokoroHfPath(`hf/${KOKORO_MODEL_ID}/resolve/main/onnx\\model_fp16.onnx`),
    ).toBeNull();
    expect(
      resolveAllowedKokoroHfPath('hf/other-org/other-model/resolve/main/config.json'),
    ).toBeNull();
    expect(
      resolveAllowedKokoroHfPath(`hf/${KOKORO_MODEL_ID}/resolve/main/onnx/model.onnx`),
    ).toBeNull();
    expect(
      resolveAllowedKokoroHfPath(`hf/${KOKORO_MODEL_ID}/resolve/main/voices/af_heart.bin`),
    ).toBeNull();
    // 不在 KOKORO_VOICE_IDS 白名单中的中文编号音色也应拦截
    expect(
      resolveAllowedKokoroHfPath(`hf/${KOKORO_MODEL_ID}/resolve/main/voices/zf_002.bin`),
    ).toBeNull();
    expect(
      resolveAllowedKokoroHfPath(`hf/${KOKORO_MODEL_ID}/resolve/main/README.md`),
    ).toBeNull();
  });

  it('放行合法 ORT WASM/MJS 白名单并拦截路径穿越与子目录', () => {
    expect(resolveAllowedOrtPath('ort/ort-wasm-simd-threaded.asyncify.mjs')).toEqual({
      upstreamPath: `npm/onnxruntime-web@${ORT_WEB_VERSION}/dist/ort-wasm-simd-threaded.asyncify.mjs`,
      storeKey: `ort-${ORT_WEB_VERSION}/ort-wasm-simd-threaded.asyncify.mjs`,
      contentType: 'text/javascript; charset=utf-8',
      allowBufferCacheWhenChunked: true,
    });

    expect(resolveAllowedOrtPath('ort/ort-wasm-simd-threaded.asyncify.wasm')).toEqual({
      upstreamPath: `npm/onnxruntime-web@${ORT_WEB_VERSION}/dist/ort-wasm-simd-threaded.asyncify.wasm`,
      storeKey: `ort-${ORT_WEB_VERSION}/ort-wasm-simd-threaded.asyncify.wasm`,
      contentType: 'application/wasm',
      allowBufferCacheWhenChunked: true,
    });

    expect(resolveAllowedOrtPath('ort/ort-wasm-simd-threaded.wasm')).toEqual({
      upstreamPath: `npm/onnxruntime-web@${ORT_WEB_VERSION}/dist/ort-wasm-simd-threaded.wasm`,
      storeKey: `ort-${ORT_WEB_VERSION}/ort-wasm-simd-threaded.wasm`,
      contentType: 'application/wasm',
      allowBufferCacheWhenChunked: true,
    });

    expect(resolveAllowedOrtPath('ort/../secret')).toBeNull();
    expect(resolveAllowedOrtPath('ort/evil.js')).toBeNull();
    expect(resolveAllowedOrtPath('ort/sub/ort-wasm-simd-threaded.wasm')).toBeNull();
  });
});

describe('围棋语音文本规范化与流式分句', () => {
  it('规范化棋盘 GTP 坐标、目数得失、变化箭头、手数范围与统计斜杠，同时保留紧凑分数', () => {
    const raw = [
      '【全局形势脉络】',
      '• **布局（1–50手）**：结果黑胜50又1/4子。',
      '失误分布：黑方 缓手 32 / 失误 19 / 恶手 12。',
      '第 32 手实战 R2 (-20.4目)，推荐 Q16 → R14 → P17，或 D4 (+3.5目)。',
    ].join('\n');

    const cleaned = normalizeGoSpeechText(raw);
    expect(cleaned).toContain('全局形势脉络。');
    expect(cleaned).toContain('1至50手');
    expect(cleaned).toContain('1/4子');
    expect(cleaned).toContain('缓手 32，失误 19，恶手 12');
    expect(cleaned).not.toContain('→');
    expect(cleaned).toContain('R 二');
    expect(cleaned).toContain('亏20.4目');
    expect(cleaned).toContain('Q 十六，R 十四，P 十七');
    expect(cleaned).toContain('D 四');
    expect(cleaned).toContain('领先3.5目');
    expect(cleaned).not.toMatch(/[*#•【】]/);
  });

  it('剥离 Markdown 链接与图片 URL 且不误伤围棋记谱括号注释', () => {
    const raw =
      '参考 [野狐原谱](https://example.com/sgf?id=1) 与 ![棋形图](https://cdn.example.com/a.png)，对比 [黑32](-20.4目) 吃亏原因。';
    const cleaned = normalizeGoSpeechText(raw);
    expect(cleaned).toContain('野狐原谱');
    expect(cleaned).toContain('棋形图');
    expect(cleaned).not.toContain('https');
    expect(cleaned).not.toContain('example.com');
    expect(cleaned).toContain('黑32');
    expect(cleaned).toContain('亏20.4目');
  });

  it('将长段落按句号与逗号合理切分为流式短句且严格不超出上限长度', () => {
    const longClause =
      '这步棋在中盘战斗中非常关键，如果不先补强下边的断点，对手就会趁机反击吃掉两颗要子，导致整块黑棋陷入被动局面';
    const clauses = splitGoSpeechClauses(`先看全局。${longClause}。`, 40);
    expect(clauses[0]).toBe('先看全局。');
    expect(clauses.length).toBeGreaterThanOrEqual(3);
    for (const c of clauses) {
      expect(c.length).toBeLessThanOrEqual(40);
    }

    // 无任何标点的超长文本也必须严格按 maxChars 切分不产生 off-by-one
    const noPunct = '围棋布局讲究金角银边草肚皮每一手棋都要兼顾实地与外势均衡推进并且时刻留意双方厚薄与断点保护避免落入后手';
    const hardChunks = splitGoSpeechClauses(noPunct, 20);
    expect(hardChunks.length).toBeGreaterThanOrEqual(3);
    for (const c of hardChunks) {
      expect(c.length).toBeLessThanOrEqual(20);
    }
  });
});

describe('Kokoro 首次加载进度聚合器', () => {
  it('小 JSON 先完成时不触发假 99%，并单调上报主权重下载与编译态', () => {
    let now = 0;
    const emitted: KokoroProgressSnapshot[] = [];
    const onProgress = createKokoroProgressAggregator((snap) => emitted.push(snap), () => now);

    // 元数据与分词器率先完成
    onProgress({ status: 'download', file: 'config.json', loaded: 44, total: 44 });
    now += 200;
    onProgress({ status: 'done', file: 'config.json', loaded: 44, total: 44 });
    now += 200;
    onProgress({ status: 'progress', file: 'tokenizer_config.json', loaded: 2048, total: 2048 });
    now += 200;
    onProgress({ status: 'done', file: 'tokenizer_config.json', loaded: 2048, total: 2048 });
    now += 200;
    onProgress({ status: 'progress', file: 'tokenizer.json', loaded: 700_000, total: 700_000 });
    now += 200;
    onProgress({ status: 'done', file: 'tokenizer.json', loaded: 700_000, total: 700_000 });

    expect(emitted).toEqual([{ percent: 0, label: '准备语音引擎…' }]);

    // 随后主权重 onnx/model_fp16.onnx 开始下载
    const onnxTotal = 163_630_554;
    now += 200;
    onProgress({
      status: 'progress',
      file: 'onnx/model_fp16.onnx',
      loaded: Math.round(onnxTotal * 0.1),
      total: onnxTotal,
    });
    now += 200;
    onProgress({
      status: 'progress',
      file: 'onnx/model_fp16.onnx',
      loaded: Math.round(onnxTotal * 0.45),
      total: onnxTotal,
    });
    now += 200;
    onProgress({
      status: 'progress',
      file: 'onnx/model_fp16.onnx',
      loaded: Math.round(onnxTotal * 0.9),
      total: onnxTotal,
    });
    now += 50; // 即便在节流窗口内，done 也必须立即发出编译态提示
    onProgress({
      status: 'done',
      file: 'onnx/model_fp16.onnx',
      loaded: onnxTotal,
      total: onnxTotal,
    });

    expect(emitted).toEqual([
      { percent: 0, label: '准备语音引擎…' },
      { percent: 10, label: '加载语音 10%' },
      { percent: 45, label: '加载语音 45%' },
      { percent: 90, label: '加载语音 90%' },
      { percent: 99, label: '编译语音引擎…' },
    ]);
  });
});
