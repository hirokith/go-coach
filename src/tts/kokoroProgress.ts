/**
 * Kokoro-82M v1.1-zh 首次加载进度聚合器
 *
 * 背景：`KokoroTTS.from_pretrained` 会先拉取 `config.json` / `tokenizer_config.json` / `tokenizer.json`
 * 三个小文件，之后才拉取 `onnx/model_fp16.onnx`（~156 MiB）。若直接对已见文件求比例并锁定最大值，
 * 小文件率先完成时会瞬时算出 99% 并吞掉后续权重下载的真实进度。
 *
 * 分阶段策略：
 * 1. 元数据阶段（尚未收到 `.onnx` 事件）：保持 `0% / 准备语音引擎…`；
 * 2. 权重下载阶段（至少一个 `.onnx` 尚未 `done`）：按字节汇总并钳制在 `1%..98%` 单调递增；
 * 3. 编译阶段（所有已见 `.onnx` 均已 `done`）：立即发出一次 `99% / 编译语音引擎…`。
 */

export interface KokoroProgressEventInfo {
  status?: string;
  file?: string;
  loaded?: number;
  total?: number;
  progress?: number;
}

export interface KokoroProgressSnapshot {
  percent: number;
  label: string;
}

interface TrackedFileProgress {
  loaded: number;
  total: number;
  done: boolean;
}

export const ESTIMATED_FP16_ONNX_BYTES = 163_630_554;
export const ESTIMATED_Q8_ONNX_BYTES = 127_356_597;
const EMIT_THROTTLE_MS = 120;

function isOnnxFile(file: string): boolean {
  return file.endsWith('.onnx');
}

export function createKokoroProgressAggregator(
  onEmit: (snap: KokoroProgressSnapshot) => void,
  nowFn: () => number = () =>
    typeof performance !== 'undefined' ? performance.now() : Date.now(),
  estimatedOnnxBytes = ESTIMATED_FP16_ONNX_BYTES,
): (info: KokoroProgressEventInfo) => void {
  const files = new Map<string, TrackedFileProgress>();
  let emittedMeta = false;
  let enteredOnnxPhase = false;
  let emittedCompiling = false;
  let maxSeenPct = 0;
  let lastEmitAt = 0;

  return (info: KokoroProgressEventInfo) => {
    const file = info.file ?? 'model';
    const prev = files.get(file);
    const onnx = isOnnxFile(file);
    const incomingTotal =
      typeof info.total === 'number' && info.total > 0 ? info.total : 0;
    const incomingLoaded =
      typeof info.loaded === 'number' && info.loaded >= 0 ? info.loaded : 0;

    if (info.status === 'initiate') {
      if (!prev) {
        files.set(file, {
          loaded: 0,
          total: incomingTotal > 0 ? incomingTotal : onnx ? estimatedOnnxBytes : 0,
          done: false,
        });
      }
    } else if (info.status === 'download' || info.status === 'progress') {
      const nextLoaded = Math.max(prev?.loaded ?? 0, incomingLoaded);
      const nextTotal =
        incomingTotal > 0
          ? incomingTotal
          : prev && prev.total > 0
            ? prev.total
            : onnx
              ? Math.max(nextLoaded + 1, estimatedOnnxBytes)
              : 0;
      files.set(file, {
        loaded: nextLoaded,
        total: nextTotal,
        done: prev?.done ?? false,
      });
    } else if (info.status === 'done') {
      const actualLoaded = Math.max(prev?.loaded ?? 0, incomingLoaded);
      const resolvedTotal =
        incomingTotal > 0
          ? incomingTotal
          : prev && prev.total > 0 && prev.total !== estimatedOnnxBytes
            ? Math.max(prev.total, actualLoaded)
            : actualLoaded;
      files.set(file, {
        loaded: resolvedTotal,
        total: resolvedTotal,
        done: true,
      });
    } else if (!prev && onnx) {
      files.set(file, {
        loaded: 0,
        total: incomingTotal > 0 ? incomingTotal : estimatedOnnxBytes,
        done: false,
      });
    }

    let seenOnnx = false;
    let allOnnxDone = true;
    let sumLoaded = 0;
    let sumTotal = 0;

    for (const [name, entry] of files.entries()) {
      sumLoaded += entry.loaded;
      sumTotal += entry.total;
      if (isOnnxFile(name)) {
        seenOnnx = true;
        if (!entry.done) {
          allOnnxDone = false;
        }
      }
    }

    // 阶段 1：尚未见到主权重 `.onnx` 文件，保持 0% 避免小 JSON 触发假 99%
    if (!seenOnnx) {
      if (!emittedMeta) {
        emittedMeta = true;
        lastEmitAt = nowFn();
        onEmit({ percent: 0, label: '准备语音引擎…' });
      }
      return;
    }

    // 阶段 3：所有已见 `.onnx` 文件均已完成，立即发出一次编译态提示
    if (allOnnxDone) {
      if (!emittedCompiling) {
        emittedCompiling = true;
        maxSeenPct = 99;
        lastEmitAt = nowFn();
        onEmit({ percent: 99, label: '编译语音引擎…' });
      }
      return;
    }

    // 阶段 2：`.onnx` 下载进行中，钳制在 1..98 且单调递增
    let rawPct = 0;
    if (sumTotal > 0) {
      rawPct = Math.round((sumLoaded / sumTotal) * 100);
    } else if (typeof info.progress === 'number') {
      rawPct = Math.round(info.progress);
    }
    const clampedPct = Math.max(1, Math.min(98, rawPct));
    const isFirstOnnxEmit = !enteredOnnxPhase;
    const isNewPeak = clampedPct > maxSeenPct;
    const now = nowFn();

    if (
      isFirstOnnxEmit ||
      (isNewPeak && (now - lastEmitAt >= EMIT_THROTTLE_MS || clampedPct === 98))
    ) {
      enteredOnnxPhase = true;
      maxSeenPct = Math.max(maxSeenPct, clampedPct);
      lastEmitAt = now;
      onEmit({
        percent: maxSeenPct,
        label: `加载语音 ${maxSeenPct}%`,
      });
    }
  };
}
