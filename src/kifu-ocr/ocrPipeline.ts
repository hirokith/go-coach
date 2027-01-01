/**
 * 拍照识谱双模式转 SGF 流水线：
 * - 模式 A：静态摆子局面 -> 标准 19×19 `AB`/`AW` 局面 SGF
 * - 模式 B：印刷手数棋谱 -> 结合 `@paddleocr/paddleocr-js` 手数/附注识别 + 19 路规则闭合校验 -> 逐手对局 SGF
 */
import type { PlayerColor } from '../../shared/types';
import { getActiveLocale, i18n } from '../i18n';
import { BLACK, N, pt, ptToCoord, WHITE } from '../core/board19';
import { GameTree19 } from '../core/sgf';
import type { GridIntersectionPatch } from './homography';
import type {
  ClassifiedIntersection,
  DetectedStoneKind,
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

    const t = i18n.getFixedT(getActiveLocale());
    if (!entries || entries.length === 0) {
      issues.push({
        moveNum: num,
        kind: 'missing',
        messageZh: t('ocr.missing', {
          num,
          color: expectedColor === BLACK ? t('ocr.black') : t('ocr.white'),
        }),
      });
      // 插入虚着保持后续奇偶手黑白颜色不乱
      tree.pass();
      continue;
    }

    if (entries.length > 1) {
      issues.push({
        moveNum: num,
        kind: 'duplicate',
        messageZh: t('ocr.duplicate', { num }),
      });
    }

    const picked = entries[0]!;
    if (picked.stone) {
      const detectedNum = picked.stone === 'black' ? BLACK : WHITE;
      if (detectedNum !== expectedColor) {
        issues.push({
          moveNum: num,
          kind: 'color_mismatch',
          messageZh: t('ocr.colorMismatch', {
            num,
            expected: expectedColor === BLACK ? t('ocr.black') : t('ocr.white'),
            detected: picked.stone === 'black' ? t('ocr.black') : t('ocr.white'),
          }),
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
        messageZh: t('ocr.illegalMove', { num, coord: ptToCoord(p) }),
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

/**
 * 浏览器端手数识别占位入口：
 * `@paddleocr/paddleocr-js` 未纳入本仓库依赖，直接返回 `interactive-fallback`
 * 引导用户在交互式校准台点选补标手数（已移除死代码的 `new Function` 动态导入与 `any`）。
 */
export async function recognizeStoneNumbersWithPaddleOcr(
  _patches: GridIntersectionPatch[],
  classified: ClassifiedIntersection[],
  _onStatus?: (msg: string) => void,
): Promise<{ moveNumbers: Map<number, number>; engineUsed: string }> {
  const candidates = classified.filter((c) => c.stone !== null && c.hasInnerGlyphCandidate);
  return {
    moveNumbers: new Map<number, number>(),
    engineUsed: candidates.length === 0 ? 'none' : 'interactive-fallback',
  };
}
