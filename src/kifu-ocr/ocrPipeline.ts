/**
 * 拍照识谱双模式转 SGF 流水线：
 * - 模式 A：静态摆子局面 -> 标准 19×19 `AB`/`AW` 局面 SGF
 * - 模式 B：印刷手数棋谱 -> 结合 `@paddleocr/paddleocr-js` 手数/附注识别 + 19 路规则闭合校验 -> 逐手对局 SGF
 */
import type { PlayerColor } from '../../shared/types';
import { BLACK, N, pt, ptToCoord, WHITE } from '../core/board19';
import { GameTree19 } from '../core/sgf';
import type { GridIntersectionPatch } from './homography';
import {
  type ClassifiedIntersection,
  type DetectedStoneKind,
  prepareStoneDigitPatchForOcr,
} from './stoneClassifier';

export interface NumberedIntersectionEntry {
  index: number; // 0..360
  stone: PlayerColor;
  moveNum: number; // 1..400
}

export interface KifuValidationIssue {
  moveNum: number;
  kind: 'missing' | 'duplicate' | 'color_mismatch' | 'illegal_move';
  messageZh: string;
}

export interface ValidatedKifuResult {
  sgf: string;
  validMoveCount: number;
  maxMoveNum: number;
  issues: KifuValidationIssue[];
}

/** 解析印刷棋谱底部常见的同处落子附注，如 "112同45"、"153粘于87"、"108=42" */
export function parseSamePointAnnotations(captionText: string): Array<{ moveNum: number; refMoveNum: number }> {
  const results: Array<{ moveNum: number; refMoveNum: number }> = [];
  const regex = /(\d{1,3})\s*(?:同|粘于|提于|扑于|=)\s*(\d{1,3})/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(captionText)) !== null) {
    const moveNum = Number.parseInt(m[1]!, 10);
    const refMoveNum = Number.parseInt(m[2]!, 10);
    if (moveNum > refMoveNum && refMoveNum >= 1 && moveNum <= 400) {
      results.push({ moveNum, refMoveNum });
    }
  }
  return results;
}

/** 模式 A：由 361 格黑白空分布直接生成静态局面 SGF */
export function buildStaticPositionSgf19(opts: {
  stones: DetectedStoneKind[];
  komi?: number;
  nextPlayer?: PlayerColor;
  title?: string;
}): string {
  const setup: Array<[number, 1 | 2]> = [];
  for (let i = 0; i < Math.min(361, opts.stones.length); i++) {
    const s = opts.stones[i];
    if (!s) continue;
    const x = i % N;
    const y = Math.floor(i / N);
    setup.push([pt(x, y), s === 'black' ? BLACK : WHITE]);
  }
  const tree = new GameTree19({ komi: opts.komi ?? 7.5, setup });
  tree.root.board.toPlay = opts.nextPlayer === 'white' ? WHITE : BLACK;
  if (opts.title?.trim()) tree.info.GN = opts.title.trim();
  return tree.toSGF();
}

/**
 * 模式 B：将识别出的手数网格 + 无编号底子（如定式/让子基石）+ “同某手”附注
 * 放入 19×19 围棋规则引擎按 1 -> maxMove 顺序推演校验并输出完整对局 SGF。
 */
export function validateAndBuildNumberedKifuSgf19(opts: {
  stones: DetectedStoneKind[];
  moveNumbers: Map<number, number>; // gridIndex (0..360) -> moveNum
  samePointNotes?: Array<{ moveNum: number; refMoveNum: number }>;
  komi?: number;
  firstMoveColor?: PlayerColor;
  title?: string;
}): ValidatedKifuResult {
  const issues: KifuValidationIssue[] = [];
  const setup: Array<[number, 1 | 2]> = [];

  // 有棋子但无手数的交叉点视为初始摆子（如让子或残局起始盘面）
  for (let idx = 0; idx < 361; idx++) {
    const s = opts.stones[idx];
    if (s && !opts.moveNumbers.has(idx)) {
      setup.push([pt(idx % N, Math.floor(idx / N)), s === 'black' ? BLACK : WHITE]);
    }
  }

  const byMove = new Map<number, { index: number; stone: PlayerColor | null }[]>();
  let maxMoveNum = 0;

  for (const [idx, num] of opts.moveNumbers.entries()) {
    if (!Number.isInteger(num) || num < 1 || num > 400) continue;
    if (num > maxMoveNum) maxMoveNum = num;
    const list = byMove.get(num) ?? [];
    list.push({ index: idx, stone: opts.stones[idx] ?? null });
    byMove.set(num, list);
  }

  // 回填“112同45”类重合手数
  for (const note of opts.samePointNotes ?? []) {
    if (note.moveNum > maxMoveNum) maxMoveNum = note.moveNum;
    const ref = byMove.get(note.refMoveNum)?.[0];
    if (ref && !byMove.has(note.moveNum)) {
      byMove.set(note.moveNum, [{ index: ref.index, stone: null }]);
    }
  }

  const tree = new GameTree19({ komi: opts.komi ?? 7.5, setup: setup.length > 0 ? setup : undefined });
  const startColor = opts.firstMoveColor === 'white' ? WHITE : BLACK;
  tree.root.board.toPlay = startColor;
  if (opts.title?.trim()) tree.info.GN = opts.title.trim();

  let validMoveCount = 0;
  for (let num = 1; num <= maxMoveNum; num++) {
    const entries = byMove.get(num);
    const expectedColor: 1 | 2 =
      (num % 2 === 1) ? startColor : (startColor === BLACK ? WHITE : BLACK);

    if (!entries || entries.length === 0) {
      issues.push({
        moveNum: num,
        kind: 'missing',
        messageZh: `未识别到第 ${num} 手（应为${expectedColor === BLACK ? '黑' : '白'}棋），可在右侧棋盘点选补标`,
      });
      // 插入虚着保持后续奇偶手黑白颜色不乱
      tree.pass();
      continue;
    }

    if (entries.length > 1) {
      issues.push({
        moveNum: num,
        kind: 'duplicate',
        messageZh: `第 ${num} 手在多个位置重复出现，已取第一处`,
      });
    }

    const picked = entries[0]!;
    if (picked.stone) {
      const detectedNum = picked.stone === 'black' ? BLACK : WHITE;
      if (detectedNum !== expectedColor) {
        issues.push({
          moveNum: num,
          kind: 'color_mismatch',
          messageZh: `第 ${num} 手按顺序应为${expectedColor === BLACK ? '黑' : '白'}子，但图像颜色偏${picked.stone === 'black' ? '黑' : '白'}`,
        });
      }
    }

    const p = pt(picked.index % N, Math.floor(picked.index / N));
    tree.current.board.toPlay = expectedColor;
    const played = tree.play(p);
    if (!played) {
      issues.push({
        moveNum: num,
        kind: 'illegal_move',
        messageZh: `第 ${num} 手落在 ${ptToCoord(p)} 当前不合法（可能漏记了前置提子手）`,
      });
    } else {
      validMoveCount++;
    }
  }

  return {
    sgf: tree.toSGF(),
    validMoveCount,
    maxMoveNum,
    issues,
  };
}

let cachedPaddleOcrInstance: any = null;

/**
 * 尝试在浏览器端按需动态加载 `@paddleocr/paddleocr-js` 对反色增强后的棋子切片执行数字识别。
 * 若运行环境尚未安装或离线未缓存 OCR 模型，优雅返回空映射由用户点选或修正。
 */
export async function recognizeStoneNumbersWithPaddleOcr(
  patches: GridIntersectionPatch[],
  classified: ClassifiedIntersection[],
  onStatus?: (msg: string) => void,
): Promise<{ moveNumbers: Map<number, number>; engineUsed: string }> {
  const moveNumbers = new Map<number, number>();
  const candidates = classified.filter((c) => c.stone !== null && c.hasInnerGlyphCandidate);
  if (candidates.length === 0) {
    return { moveNumbers, engineUsed: 'none' };
  }

  try {
    onStatus?.('正在加载浏览器端 PaddleOCR 轻量识别引擎...');
    const dynamicImport = new Function('specifier', 'return import(specifier)') as (
      s: string,
    ) => Promise<any>;
    const mod = await dynamicImport('@paddleocr/paddleocr-js');
    if (!cachedPaddleOcrInstance && mod?.PaddleOCR?.create) {
      cachedPaddleOcrInstance = await mod.PaddleOCR.create({ worker: true });
      await cachedPaddleOcrInstance.initialize();
    }

    if (cachedPaddleOcrInstance && typeof document !== 'undefined') {
      onStatus?.(`正在识别 ${candidates.length} 颗带手数棋子...`);
      for (const item of candidates) {
        const patch = patches[item.index]!;
        const norm = prepareStoneDigitPatchForOcr(patch, item.stone!);
        const canvas = document.createElement('canvas');
        canvas.width = norm.width;
        canvas.height = norm.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) continue;
        const imgData = new ImageData(new Uint8ClampedArray(norm.rgba), norm.width, norm.height);
        ctx.putImageData(imgData, 0, 0);
        const bitmap = await createImageBitmap(canvas);
        const preds = await cachedPaddleOcrInstance.predict(bitmap);
        bitmap.close();
        const rawText = JSON.stringify(preds ?? '');
        const digitMatch = /\b([1-9]\d{0,2})\b/.exec(rawText);
        if (digitMatch) {
          const num = Number.parseInt(digitMatch[1]!, 10);
          if (num >= 1 && num <= 361) {
            moveNumbers.set(item.index, num);
          }
        }
      }
      return { moveNumbers, engineUsed: 'paddleocr-js' };
    }
  } catch {
    // 浏览器未安装或网络受限时静默回退至交互式手数标注台
  }

  return { moveNumbers, engineUsed: 'interactive-fallback' };
}
