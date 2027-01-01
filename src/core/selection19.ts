/**
 * 19×19 棋盘手指套索圈选 / 涂抹 / 点选几何解析与局部棋理上下文构建器
 *
 * 专为 iPad 触屏与桌面端设计：
 * 1. 自动识别单指轻点（选单点/多点）、闭合/半闭合画圈套索（Ray-Casting 多边形包含）与手指涂抹扫过；
 * 2. 提取圈选区域内的完整连通棋串（气数、打吃状态、KataGo b18 归属死活判定）与候选空点，
 *    免去手敲坐标的繁琐，同时给云端教练提供 100% 精确的局部几何事实。
 */
import type { AppLocale } from '../../shared/i18n';
import type {
  BoardRegion19,
  BoardSelectionChainFact,
  BoardSelectionContext,
  MoveFactSheet,
} from '../../shared/types';
import { getActiveLocale, i18n } from '../i18n';
import {
  AREA,
  BLACK,
  type Board19,
  COLS_19,
  EMPTY,
  N,
  PASS,
  POINTS,
  pt,
  ptToCoord,
  ptX,
  ptY,
  type StoneNumColor,
  toFlatIndex,
  WHITE,
} from './board19';
import { type PositionAnalysis19, regionOf19 } from './explain19';

export interface GridFloatPoint {
  gx: number;
  gy: number;
}

const SELECTION_LABELS = ['A', 'B', 'C', 'D'] as const;

function distToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-9) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function minDistanceToPolyline(px: number, py: number, poly: readonly GridFloatPoint[]): number {
  if (poly.length === 0) return Infinity;
  if (poly.length === 1) return Math.hypot(px - poly[0]!.gx, py - poly[0]!.gy);
  let best = Infinity;
  for (let i = 0; i < poly.length - 1; i++) {
    const a = poly[i]!;
    const b = poly[i + 1]!;
    const d = distToSegment(px, py, a.gx, a.gy, b.gx, b.gy);
    if (d < best) best = d;
  }
  return best;
}

/** 射线法判断网格点 (px, py) 是否位于闭合套索多边形内部 */
function isPointInPolygon(px: number, py: number, poly: readonly GridFloatPoint[]): boolean {
  if (poly.length < 3) return false;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i]!.gx;
    const yi = poly[i]!.gy;
    const xj = poly[j]!.gx;
    const yj = poly[j]!.gy;
    const intersect =
      yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * 将手指/鼠标在棋盘网格坐标系（0..18）划出的轨迹解析为命中的交叉点集合
 */
export function resolveStrokeToPoints19(
  stroke: readonly GridFloatPoint[],
  board: Board19,
): { mode: 'tap' | 'lasso' | 'brush'; points: number[] } {
  if (stroke.length === 0) return { mode: 'tap', points: [] };

  let totalLen = 0;
  for (let i = 1; i < stroke.length; i++) {
    totalLen += Math.hypot(
      stroke[i]!.gx - stroke[i - 1]!.gx,
      stroke[i]!.gy - stroke[i - 1]!.gy,
    );
  }

  const first = stroke[0]!;
  const last = stroke[stroke.length - 1]!;
  const endGap = Math.hypot(last.gx - first.gx, last.gy - first.gy);

  // 1. 轻点选点（移动幅度小于半格）
  if (totalLen < 0.45) {
    const rx = Math.round(first.gx);
    const ry = Math.round(first.gy);
    if (rx >= 0 && rx < N && ry >= 0 && ry < N) {
      if (Math.hypot(first.gx - rx, first.gy - ry) <= 0.65) {
        return { mode: 'tap', points: [pt(rx, ry)] };
      }
    }
    return { mode: 'tap', points: [] };
  }

  // 2. 闭合/半闭合画圈套索：轨迹长度足够且首尾收拢
  const isClosedLasso =
    stroke.length >= 6 &&
    totalLen >= 3.0 &&
    (endGap <= 3.5 || endGap <= totalLen * 0.36);

  if (isClosedLasso) {
    const matched: number[] = [];
    for (const p of POINTS) {
      const x = ptX(p);
      const y = ptY(p);
      const inside = isPointInPolygon(x, y, stroke);
      if (inside) {
        matched.push(p);
        continue;
      }
      // 手指画圈常会擦过边缘棋子中心，将紧贴圈线上的棋子一并纳入，防止漏掉边角子
      if (board.color[p] !== EMPTY && minDistanceToPolyline(x, y, stroke) <= 0.52) {
        matched.push(p);
      }
    }
    if (matched.length > 0) {
      return { mode: 'lasso', points: matched.slice(0, 64) };
    }
  }

  // 3. 开放涂抹轨迹：选中手指扫过路径半径 0.62 格内的所有交叉点
  const brushed: number[] = [];
  for (const p of POINTS) {
    const x = ptX(p);
    const y = ptY(p);
    if (minDistanceToPolyline(x, y, stroke) <= 0.62) {
      brushed.push(p);
    }
  }
  return { mode: 'brush', points: brushed.slice(0, 48) };
}

/**
 * 基于选中的交叉点提取局部棋块气数、区域范围及（可选）KataGo b18 归属死活与推荐选点
 */
export function buildBoardSelectionContext19(
  board: Board19,
  rawPoints: readonly number[],
  opts?: {
    analysis?: PositionAnalysis19 | null;
    candidateFact?: MoveFactSheet | null;
    locale?: AppLocale;
  },
): BoardSelectionContext | null {
  const uniquePts: number[] = [];
  const seenPt = new Set<number>();
  for (const p of rawPoints) {
    if (p === PASS || seenPt.has(p)) continue;
    const x = ptX(p);
    const y = ptY(p);
    if (x < 0 || x >= N || y < 0 || y >= N) continue;
    seenPt.add(p);
    uniquePts.push(p);
  }
  if (uniquePts.length === 0) return null;

  let minX = N - 1;
  let maxX = 0;
  let minY = N - 1;
  let maxY = 0;
  let sumX = 0;
  let sumY = 0;

  const emptyCoords: string[] = [];
  let blackInSel = 0;
  let whiteInSel = 0;
  const chainHeads = new Set<number>();

  for (const p of uniquePts) {
    const x = ptX(p);
    const y = ptY(p);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    sumX += x;
    sumY += y;

    const c = board.color[p];
    if (c === BLACK) {
      blackInSel++;
      chainHeads.add(board.head[p]!);
    } else if (c === WHITE) {
      whiteInSel++;
      chainHeads.add(board.head[p]!);
    } else {
      emptyCoords.push(ptToCoord(p));
    }
  }

  const activeLocale = opts?.locale ?? getActiveLocale();
  const tSel = i18n.getFixedT(activeLocale);
  const centerPt = pt(
    Math.round(sumX / uniquePts.length),
    Math.round(sumY / uniquePts.length),
  );
  const regionZh = getLocalizedRegionName(regionOf19(centerPt), activeLocale);

  const topLeftCoord = `${COLS_19[minX]}${N - minY}`;
  const bottomRightCoord = `${COLS_19[maxX]}${N - maxY}`;
  const bboxCoordRange =
    uniquePts.length === 1 || topLeftCoord === bottomRightCoord
      ? ptToCoord(uniquePts[0]!)
      : `${topLeftCoord}–${bottomRightCoord}`;

  const analysis = opts?.analysis ?? null;

  const chains: BoardSelectionChainFact[] = [...chainHeads].map((h) => {
    const stones = board.chainStones(h);
    const numColor = board.color[h] as StoneNumColor;
    const colorSign = numColor === BLACK ? 1 : -1;
    let survivalScore: number | undefined;
    let survivalZh: BoardSelectionChainFact['survivalZh'];

    if (analysis && analysis.blackOwnership.length >= AREA) {
      const avgOwn =
        stones.reduce((acc, s) => {
          const idx = toFlatIndex(s);
          return acc + (analysis.blackOwnership[idx] ?? 0) * colorSign;
        }, 0) / stones.length;
      survivalScore = +avgOwn.toFixed(2);
      survivalZh =
        avgOwn >= 0.45
          ? tSel('selection.alive')
          : avgOwn <= -0.45
            ? tSel('selection.dead')
            : tSel('selection.unsettled');
    }

    return {
      color: numColor === BLACK ? 'black' : 'white',
      repCoord: ptToCoord(stones[0]!),
      stoneCount: stones.length,
      coords: stones.slice(0, 12).map(ptToCoord),
      liberties: board.libCount(h),
      inAtari: board.inAtari(h),
      ...(survivalScore !== undefined ? { survivalScore, survivalZh } : {}),
    };
  });

  const totalStonesInSel = blackInSel + whiteInSel;
  const kind: BoardSelectionContext['kind'] =
    uniquePts.length === 1 && totalStonesInSel === 0
      ? 'single_empty'
      : uniquePts.length <= 4 && totalStonesInSel === 0
        ? 'multi_empty'
        : 'stone_region';

  const labeledPoints =
    uniquePts.length <= 4
      ? uniquePts.map((p, idx) => ({
          label: SELECTION_LABELS[idx] ?? String(idx + 1),
          coord: ptToCoord(p),
          cellState: (board.color[p] === BLACK
            ? 'black'
            : board.color[p] === WHITE
              ? 'white'
              : 'empty') as 'empty' | 'black' | 'white',
        }))
      : undefined;

  const listSep = activeLocale === 'en' ? ', ' : '、';
  let summaryZh: string;
  if (kind === 'single_empty') {
    summaryZh = tSel('selection.summaryPoint', { region: regionZh, coord: ptToCoord(uniquePts[0]!) });
  } else if (kind === 'multi_empty' && labeledPoints) {
    summaryZh = tSel('selection.summaryCandidates', {
      items: labeledPoints.map((l) => `${l.label}(${l.coord})`).join(listSep),
    });
  } else if (uniquePts.length === 1 && chains[0]) {
    const ch = chains[0];
    summaryZh = tSel('selection.summarySingleChain', {
      region: regionZh,
      color: ch.color === 'black' ? tSel('common.blackStone') : tSel('common.whiteStone'),
      coord: ch.repCoord,
      count: ch.stoneCount,
      libs: ch.liberties,
    });
  } else if (totalStonesInSel > 0) {
    const stoneParts: string[] = [];
    if (blackInSel > 0) stoneParts.push(tSel('selection.blackStones', { count: blackInSel }));
    if (whiteInSel > 0) stoneParts.push(tSel('selection.whiteStones', { count: whiteInSel }));
    summaryZh = tSel('selection.summaryMixed', {
      region: regionZh,
      range: bboxCoordRange,
      stones: stoneParts.join(' · '),
    });
  } else {
    summaryZh = tSel('selection.summaryEmpty', {
      region: regionZh,
      range: bboxCoordRange,
      count: uniquePts.length,
    });
  }

  let localBestMoves: BoardSelectionContext['localBestMoves'];
  if (analysis) {
    localBestMoves = analysis.moves
      .filter((m) => m.move !== PASS)
      .slice(0, 5)
      .map((m) => {
        const mx = ptX(m.move);
        const my = ptY(m.move);
        const inBbox =
          seenPt.has(m.move) ||
          (mx >= minX - 2 && mx <= maxX + 2 && my >= minY - 2 && my <= maxY + 2);
        return {
          coord: ptToCoord(m.move),
          inSelection: inBbox,
          blackWinratePct: +(m.blackWinrate * 100).toFixed(1),
          blackScoreLead: +m.blackScoreLead.toFixed(1),
          pv: m.pv.slice(0, 4).map(ptToCoord),
        };
      });
  }

  return {
    kind,
    summaryZh,
    regionZh,
    bboxCoordRange,
    selectedCoords: uniquePts.slice(0, 36).map(ptToCoord),
    ...(labeledPoints ? { labeledPoints } : {}),
    chains,
    emptyCoords: emptyCoords.slice(0, 24),
    ...(opts?.candidateFact ? { candidateMoveFact: opts.candidateFact } : {}),
    ...(localBestMoves ? { localBestMoves } : {}),
  };
}

export interface QuickSelectionChip {
  label: string;
  question: string;
}

/** 根据用户圈选内容自动生成零打字一键提问气泡 */
export function getQuickQuestionsForSelection(
  ctx: BoardSelectionContext,
  locale?: AppLocale,
): QuickSelectionChip[] {
  const activeLocale = locale ?? getActiveLocale();
  if (ctx.kind === 'single_empty') {
    const c = ctx.selectedCoords[0]!;
    if (activeLocale === 'en') {
      return [
        { label: 'Is this good?', question: `Is ${c} a good next move, and what is the expected reply?` },
        { label: 'Can I cut here?', question: `Can I cut or attack severely around ${c}?` },
        { label: 'If opponent plays here?', question: `How big is it if the opponent takes ${c} first?` },
      ];
    }
    if (activeLocale === 'ja') {
      return [
        { label: 'この手は良い？', question: `次に ${c} と打つのは良い手ですか？想定される応手も教えてください。` },
        { label: '切れますか？', question: `${c} で切断や厳しい反撃は可能ですか？` },
        { label: '相手に打たれたら？', question: `相手に先に ${c} へ打たれるとどれほど大きいですか？` },
      ];
    }
    if (activeLocale === 'ko') {
      return [
        { label: '여기 어때요?', question: `다음 수로 ${c}에 두면 좋은가요? 예상 응수도 알려주세요.` },
        { label: '끊을 수 있나요?', question: `${c}에서 끊거나 강하게 공격할 수 있나요?` },
        { label: '상대가 먼저 두면?', question: `상대가 먼저 ${c}를 차지하면 영향이 큰가요?` },
      ];
    }
    return [
      { label: '走这里好吗？', question: `我下一步如果走 ${c} 好不好？后续该怎么应对？` },
      { label: '能冲断/出击吗？', question: `在 ${c} 这里能冲断或严厉出击吗？有没有破绽？` },
      { label: '对手抢这里怕吗？', question: `如果被对手先走到 ${c}，对我影响大不大？` },
    ];
  }
  if (ctx.kind === 'multi_empty' && ctx.labeledPoints) {
    const desc = ctx.labeledPoints.map((l) => `${l.label}(${l.coord})`).join(', ');
    if (activeLocale === 'en') {
      return [
        { label: 'Which is best?', question: `Between ${desc}, which move is best right now and why?` },
        { label: 'Move order?', question: `What is the right move order among ${desc}?` },
      ];
    }
    if (activeLocale === 'ja') {
      return [
        { label: 'どれが最善？', question: `${desc} のうち今どこが最善ですか？理由も教えてください。` },
        { label: '手順は？', question: `${desc} の正しい手順と先後手を教えてください。` },
      ];
    }
    if (activeLocale === 'ko') {
      return [
        { label: '어느 곳이 최선?', question: `${desc} 중 지금 어디가 최선이고 이유는 무엇인가요?` },
        { label: '수순은?', question: `${desc}의 올바른 수순과 선수 관계가 궁금합니다.` },
      ];
    }
    return [
      { label: '选哪个更好？', question: `我标出的 ${ctx.labeledPoints.map((l) => `${l.label}(${l.coord})`).join('、')} 这几个点，现在走哪个最好？为什么？` },
      { label: '先后手次序？', question: `关于 ${ctx.labeledPoints.map((l) => `${l.label}(${l.coord})`).join('、')} 这几个位置，正确的行棋先后次序是什么？` },
    ];
  }
  if (ctx.chains.length > 0) {
    if (activeLocale === 'en') {
      return [
        { label: 'Is this group safe?', question: 'Is this selected group alive and safe, or does it need a defensive move?' },
        { label: 'How to play here?', question: 'What is the best next move in this selected region?' },
        { label: 'Liberties / cuts?', question: 'Which stones are short on liberties or have cutting points here?' },
      ];
    }
    if (activeLocale === 'ja') {
      return [
        { label: 'この石は安全？', question: '囲んだ石は生きていますか？守りが必要でしょうか？' },
        { label: 'どう打つべき？', question: 'この局所の次の一手はどう処理するのが最善ですか？' },
        { label: 'ダメや弱点は？', question: 'どこがダメ詰まりや切りの弱点になっていますか？' },
      ];
    }
    if (activeLocale === 'ko') {
      return [
        { label: '이 돌은 안전한가요?', question: '선택한 돌들의 사활이 안전한가요? 보강이 필요한가요?' },
        { label: '여기 어떻게 두죠?', question: '이 국소 영역은 지금 어떻게 처리하는 것이 좋을까요?' },
        { label: '활로/약점은?', question: '어느 돌이 활로가 부족하거나 끊기는 약점이 있나요?' },
      ];
    }
    return [
      { label: '这块棋安全吗？', question: '请帮我看看圈出来的这片棋死活安全吗？需不需要补棋？' },
      { label: '这里该怎么走？', question: '我圈选的这片局部区域，现在下一步怎么处理最好？' },
      { label: '哪里气紧/有断点？', question: '这片区域里哪块棋气最紧，有什么断点或弱点要注意？' },
    ];
  }
  if (activeLocale === 'en') {
    return [
      { label: 'How to build/invade?', question: 'Should I build territory or reduce/invade this selected area?' },
      { label: 'Is this urgent?', question: 'Is this area urgent now, or is a big point elsewhere better?' },
    ];
  }
  if (activeLocale === 'ja') {
    return [
      { label: '囲う？荒らす？', question: 'このエリアは囲うべきですか、それとも打ち込み・消しに行くべきですか？' },
      { label: '急ぎますか？', question: '今ここを打つべきですか、それとも他の大場が優先ですか？' },
    ];
  }
  if (activeLocale === 'ko') {
    return [
      { label: '집 짓기/삭감?', question: '선택한 영역을 집으로 굳혀야 할까요, 침입·삭감해야 할까요?' },
      { label: '급한 곳인가요?', question: '지금 이 영역을 먼저 둬야 할까요, 다른 큰 자리가 우선일까요?' },
    ];
  }
  return [
    { label: '这片空怎么围/破？', question: '请帮我看看圈出来的这片区域，现在该怎么围空或打入破空？' },
    { label: '这里急不急？', question: '现在应该先走我圈出来的这片区域，还是去别的大场？' },
  ];
}

// Keep unused i18n reference explicit via helper if needed
export function getLocalizedRegionName(region: BoardRegion19, locale?: AppLocale): string {
  return i18n.getFixedT(locale ?? getActiveLocale())(`regions.${region}`);
}

export interface ScreenPoint2D {
  x: number;
  y: number;
}

/**
 * 通过棋盘四角锚点的真实屏幕投影坐标，求解闭式 3×3 平面单应性逆矩阵（Planar Homography H^-1），
 * 将屏幕指针 `(clientX, clientY)` 精确反投影至棋盘归一化平面 `(u, v) ∈ [0, 1]^2`
 * （p00=A19 左上, p10=T19 右上, p11=T1 右下, p01=A1 左下）。
 */
export function projectClientToUnitQuad19(
  clientX: number,
  clientY: number,
  p00: ScreenPoint2D,
  p10: ScreenPoint2D,
  p11: ScreenPoint2D,
  p01: ScreenPoint2D,
): { u: number; v: number } | null {
  const dx1 = p10.x - p11.x;
  const dy1 = p10.y - p11.y;
  const dx2 = p01.x - p11.x;
  const dy2 = p01.y - p11.y;
  const det = dx1 * dy2 - dx2 * dy1;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-4) return null;

  const sx = p00.x - p10.x + p11.x - p01.x;
  const sy = p00.y - p10.y + p11.y - p01.y;
  const g = (sx * dy2 - sy * dx2) / det;
  const h = (dx1 * sy - dy1 * sx) / det;

  const a = p10.x - p00.x + g * p10.x;
  const b = p01.x - p00.x + h * p01.x;
  const c = p00.x;
  const d = p10.y - p00.y + g * p10.y;
  const e = p01.y - p00.y + h * p01.y;
  const f = p00.y;

  const A = e - f * h;
  const B = c * h - b;
  const C = b * f - c * e;
  const D = f * g - d;
  const E = a - c * g;
  const F = c * d - a * f;
  const G = d * h - e * g;
  const H2 = b * g - a * h;
  const I = a * e - b * d;

  const w = G * clientX + H2 * clientY + I;
  if (!Number.isFinite(w) || Math.abs(w) < 1e-7) return null;

  const u = (A * clientX + B * clientY + C) / w;
  const v = (D * clientX + E * clientY + F) / w;
  if (!Number.isFinite(u) || !Number.isFinite(v)) return null;
  return { u, v };
}

/**
 * 将连续网格浮点坐标 `(fx, fy)`（0..18）吸附至最近交叉点。
 * 先钳制 `[0, 18]` 再校验欧氏距离 `<= maxDist`，既保证内部交叉点严格按 0.5 中垂线分界不串格，
 * 又保留四条边线（1 线 / 19 线 / A 列 / T 列）外侧半颗棋子边缘的自然点选热区。
 */
export function snapGridFloatToBoardPoint19(
  fx: number,
  fy: number,
  maxDist = 0.62,
): number | null {
  if (!Number.isFinite(fx) || !Number.isFinite(fy)) return null;
  const gx = Math.max(0, Math.min(N - 1, Math.round(fx)));
  const gy = Math.max(0, Math.min(N - 1, Math.round(fy)));
  if (Math.hypot(fx - gx, fy - gy) > maxDist) return null;
  return pt(gx, gy);
}
