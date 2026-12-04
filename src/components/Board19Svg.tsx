/**
 * 19×19 木纹交互 SVG 棋盘组件
 *
 * 特性：
 * - 真实柔和榧木纹理与立体黑白云子光影；
 * - iPad 触屏二段防误触准星确认（点击交叉点先出十字准星与落子预览，再点确认落子）；
 * - 可选显示气数预警（1气红字闪烁预警、2气橙字提醒）；
 * - 教练动态摆图演示（顺序编号棋子 + 好点绿圈 / 错点红圈 / 焦点蓝圈高亮）。
 */
import React, { useMemo, useState } from 'react';
import type { BoardDemoInstruction } from '../../shared/types';
import {
  BLACK,
  type Board19,
  COLS_19,
  coordToPt,
  EMPTY,
  N,
  PASS,
  POINTS,
  pt,
  ptX,
  ptY,
  STAR_POINTS_19,
  type StoneNumColor,
  WHITE,
} from '../core/board19';

const CELL = 52;
const MARGIN = 44;
const VIEW_SIZE = MARGIN * 2 + CELL * (N - 1); // 1024
const STONE_R = 24.4;

const posX = (x: number): number => MARGIN + x * CELL;
const posY = (y: number): number => MARGIN + y * CELL;

export interface Board19SvgProps {
  board: Board19;
  lastMove: number;
  interactive: boolean;
  confirmTap: boolean;
  showLiberties: boolean;
  hintCoord?: string | null;
  demo?: BoardDemoInstruction | null;
  drillPromptMove?: boolean;
  onPlayPoint: (p: number) => void;
}

export const Board19Svg: React.FC<Board19SvgProps> = ({
  board,
  lastMove,
  interactive,
  confirmTap,
  showLiberties,
  hintCoord,
  demo,
  drillPromptMove,
  onPlayPoint,
}) => {
  const [hoverPt, setHoverPt] = useState<number | null>(null);
  const [pendingPt, setPendingPt] = useState<number | null>(null);

  const woodGrainPaths = useMemo(() => {
    let seed = 19;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const items: Array<{ d: string; opacity: number; width: number }> = [];
    for (let i = 0; i < 36; i++) {
      const y = rand() * VIEW_SIZE;
      const amp = 4 + rand() * 14;
      const w = 0.8 + rand() * 2.6;
      items.push({
        d: `M -8 ${y.toFixed(0)} C ${(VIEW_SIZE * 0.32).toFixed(0)} ${(y + amp).toFixed(0)}, ${(VIEW_SIZE * 0.68).toFixed(0)} ${(y - amp).toFixed(0)}, ${VIEW_SIZE + 8} ${(y + amp * 0.4).toFixed(0)}`,
        opacity: +(0.028 + rand() * 0.055).toFixed(3),
        width: +w.toFixed(1),
      });
    }
    return items;
  }, []);

  const libertyByHead = useMemo(() => {
    const map = new Map<number, number>();
    if (!showLiberties) return map;
    for (const p of POINTS) {
      const c = board.color[p];
      if (c !== BLACK && c !== WHITE) continue;
      const h = board.head[p]!;
      if (!map.has(h)) map.set(h, board.libCount(p));
    }
    return map;
  }, [board, showLiberties]);

  const demoOverlay = useMemo(() => {
    if (!demo) return { stones: [], highlights: [] };
    const bClone = board.clone();
    const stones: Array<{ p: number; color: StoneNumColor; step: number }> = [];
    const seen = new Set<number>();

    demo.moves.forEach((coord, idx) => {
      const p = coordToPt(coord);
      if (p === null || p === PASS) return;
      const mover = bClone.toPlay;
      if (bClone.color[p] === EMPTY && bClone.isLegal(p, mover)) {
        if (!seen.has(p)) {
          seen.add(p);
          stones.push({ p, color: mover, step: idx + 1 });
        }
        bClone.play(p);
      }
    });

    const highlights = (demo.highlights ?? [])
      .map((h) => {
        const p = coordToPt(h.coord);
        if (p === null || p === PASS) return null;
        return { p, tone: h.tone, label: h.label };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    return { stones, highlights };
  }, [board, demo]);

  const hintPoint = useMemo(() => {
    if (!hintCoord) return null;
    const p = coordToPt(hintCoord);
    return p !== null && p !== PASS ? p : null;
  }, [hintCoord]);

  const eventToBoardPoint = (e: React.MouseEvent<SVGSVGElement>): number | null => {
    const rect = e.currentTarget.getBoundingClientRect();
    const svgX = ((e.clientX - rect.left) / rect.width) * VIEW_SIZE;
    const svgY = ((e.clientY - rect.top) / rect.height) * VIEW_SIZE;
    const gx = Math.round((svgX - MARGIN) / CELL);
    const gy = Math.round((svgY - MARGIN) / CELL);
    if (gx < 0 || gx >= N || gy < 0 || gy >= N) return null;
    if (Math.hypot((svgX - MARGIN) / CELL - gx, (svgY - MARGIN) / CELL - gy) > 0.56) return null;
    return pt(gx, gy);
  };

  const handleBoardClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!interactive) return;
    const p = eventToBoardPoint(e);
    if (p === null) {
      setPendingPt(null);
      return;
    }
    if (board.color[p] !== EMPTY || !board.isLegal(p)) {
      setPendingPt(null);
      return;
    }
    if (confirmTap) {
      if (pendingPt === p) {
        setPendingPt(null);
        onPlayPoint(p);
      } else {
        setPendingPt(p);
      }
      return;
    }
    onPlayPoint(p);
  };

  const activePreviewPt = pendingPt ?? hoverPt;

  return (
    <div className="relative flex w-full items-center justify-center select-none">
      <svg
        viewBox={`0 0 ${VIEW_SIZE} ${VIEW_SIZE}`}
        className={[
          'aspect-square w-full max-w-[min(86vh,760px)] rounded-2xl shadow-[0_12px_36px_rgba(68,45,18,0.16)] ring-1 ring-amber-950/15',
          drillPromptMove ? 'ring-2 ring-emerald-500' : '',
        ].join(' ')}
        onMouseMove={(e) => {
          if (!interactive) return;
          setHoverPt(eventToBoardPoint(e));
        }}
        onMouseLeave={() => setHoverPt(null)}
        onClick={handleBoardClick}
        role="application"
        aria-label="19路围棋棋盘"
      >
        <defs>
          <linearGradient id="kayaWood" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#e7c382" />
            <stop offset="52%" stopColor="#ddb46e" />
            <stop offset="100%" stopColor="#cfa35a" />
          </linearGradient>
          <radialGradient id="blackStoneGrad" cx="34%" cy="30%" r="72%">
            <stop offset="0%" stopColor="#5c5c5c" />
            <stop offset="32%" stopColor="#262626" />
            <stop offset="100%" stopColor="#090909" />
          </radialGradient>
          <radialGradient id="whiteStoneGrad" cx="34%" cy="30%" r="76%">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="58%" stopColor="#f2f0eb" />
            <stop offset="100%" stopColor="#c9c4b8" />
          </radialGradient>
          <filter id="stoneShadow" x="-20%" y="-20%" width="140%" height="140%">
            <feDropShadow dx="1.5" dy="2.8" stdDeviation="2.1" floodColor="#2b1905" floodOpacity="0.34" />
          </filter>
        </defs>

        {/* 榧木底板与木纹 */}
        <rect width={VIEW_SIZE} height={VIEW_SIZE} rx="18" fill="url(#kayaWood)" />
        <g pointerEvents="none">
          {woodGrainPaths.map((g, idx) => (
            <path
              key={idx}
              d={g.d}
              stroke="#6b3f0f"
              strokeOpacity={g.opacity}
              strokeWidth={g.width}
              fill="none"
            />
          ))}
        </g>

        {/* 19×19 网格线与加粗外框 */}
        <g stroke="#3d2912" strokeWidth="1.55" strokeLinecap="square">
          {Array.from({ length: N }, (_, i) => {
            const coord = MARGIN + i * CELL;
            return (
              <React.Fragment key={i}>
                <line x1={MARGIN} y1={coord} x2={VIEW_SIZE - MARGIN} y2={coord} />
                <line x1={coord} y1={MARGIN} x2={coord} y2={VIEW_SIZE - MARGIN} />
              </React.Fragment>
            );
          })}
        </g>
        <rect
          x={MARGIN}
          y={MARGIN}
          width={VIEW_SIZE - 2 * MARGIN}
          height={VIEW_SIZE - 2 * MARGIN}
          fill="none"
          stroke="#35220d"
          strokeWidth="2.8"
        />

        {/* 九星位 */}
        <g fill="#35220d">
          {STAR_POINTS_19.map(([sx, sy]) => (
            <circle key={`${sx}-${sy}`} cx={posX(sx)} cy={posY(sy)} r="4.6" />
          ))}
        </g>

        {/* 四边标准坐标 */}
        <g
          fill="#5c4020"
          fontSize="15.5"
          fontWeight="600"
          fontFamily="ui-sans-serif, system-ui, sans-serif"
          textAnchor="middle"
          dominantBaseline="central"
          pointerEvents="none"
        >
          {Array.from({ length: N }, (_, i) => {
            const c = MARGIN + i * CELL;
            const activeCol = activePreviewPt !== null && ptX(activePreviewPt) === i;
            const activeRow = activePreviewPt !== null && ptY(activePreviewPt) === i;
            return (
              <React.Fragment key={i}>
                <text x={c} y={MARGIN * 0.42} fill={activeCol ? '#b45309' : undefined}>
                  {COLS_19[i]}
                </text>
                <text x={c} y={VIEW_SIZE - MARGIN * 0.42} fill={activeCol ? '#b45309' : undefined}>
                  {COLS_19[i]}
                </text>
                <text x={MARGIN * 0.42} y={c} fill={activeRow ? '#b45309' : undefined}>
                  {N - i}
                </text>
                <text x={VIEW_SIZE - MARGIN * 0.42} y={c} fill={activeRow ? '#b45309' : undefined}>
                  {N - i}
                </text>
              </React.Fragment>
            );
          })}
        </g>

        {/* 落子准星十字引导线（二段确认时清晰防遮挡） */}
        {pendingPt !== null && (
          <g stroke="#0284c7" strokeWidth="1.8" strokeDasharray="5 4" pointerEvents="none">
            <line
              x1={MARGIN}
              y1={posY(ptY(pendingPt))}
              x2={VIEW_SIZE - MARGIN}
              y2={posY(ptY(pendingPt))}
            />
            <line
              x1={posX(ptX(pendingPt))}
              y1={MARGIN}
              x2={posX(ptX(pendingPt))}
              y2={VIEW_SIZE - MARGIN}
            />
          </g>
        )}

        {/* 盘面棋子 */}
        <g filter="url(#stoneShadow)">
          {POINTS.map((p) => {
            const c = board.color[p];
            if (c !== BLACK && c !== WHITE) return null;
            return (
              <circle
                key={p}
                cx={posX(ptX(p))}
                cy={posY(ptY(p))}
                r={STONE_R}
                fill={c === BLACK ? 'url(#blackStoneGrad)' : 'url(#whiteStoneGrad)'}
              />
            );
          })}
        </g>

        {/* 最新落子圆环标记与气数预警 */}
        <g pointerEvents="none">
          {POINTS.map((p) => {
            const c = board.color[p];
            if (c !== BLACK && c !== WHITE) return null;
            const cx = posX(ptX(p));
            const cy = posY(ptY(p));
            const isLast = p === lastMove;
            const libs = showLiberties ? libertyByHead.get(board.head[p]!) : undefined;

            return (
              <React.Fragment key={p}>
                {isLast && !showLiberties && (
                  <circle
                    cx={cx}
                    cy={cy}
                    r="8.5"
                    fill="none"
                    stroke={c === BLACK ? '#f5f5f4' : '#1c1917'}
                    strokeWidth="2.8"
                  />
                )}
                {libs !== undefined && libs <= 3 && (
                  <text
                    x={cx}
                    y={cy + 1}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize="17"
                    fontWeight="700"
                    fill={libs === 1 ? '#ef4444' : libs === 2 ? '#f59e0b' : c === BLACK ? '#e7e5e4' : '#292524'}
                  >
                    {libs}
                  </text>
                )}
                {libs === 1 && (
                  <circle
                    cx={cx}
                    cy={cy}
                    r={STONE_R + 1.5}
                    fill="none"
                    stroke="#ef4444"
                    strokeWidth="2.6"
                    strokeDasharray="6 4"
                  />
                )}
              </React.Fragment>
            );
          })}
        </g>

        {/* 提示选点（绿圈呼吸灯） */}
        {hintPoint !== null && (
          <g pointerEvents="none">
            <circle
              cx={posX(ptX(hintPoint))}
              cy={posY(ptY(hintPoint))}
              r={STONE_R - 1}
              fill="#10b981"
              fillOpacity="0.24"
              stroke="#059669"
              strokeWidth="3.5"
            />
          </g>
        )}

        {/* 老师动态摆图变化与要点高亮 */}
        {(demoOverlay.stones.length > 0 || demoOverlay.highlights.length > 0) && (
          <g pointerEvents="none">
            {demoOverlay.stones.map((st) => (
              <g key={`demo-${st.p}-${st.step}`}>
                <circle
                  cx={posX(ptX(st.p))}
                  cy={posY(ptY(st.p))}
                  r={STONE_R}
                  fill={st.color === BLACK ? 'url(#blackStoneGrad)' : 'url(#whiteStoneGrad)'}
                  opacity="0.84"
                />
                <text
                  x={posX(ptX(st.p))}
                  y={posY(ptY(st.p)) + 1}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fontSize="18"
                  fontWeight="800"
                  fill={st.step === 1 ? '#10b981' : st.color === BLACK ? '#fafaf9' : '#1c1917'}
                >
                  {st.step}
                </text>
              </g>
            ))}
            {demoOverlay.highlights.map((hl, idx) => {
              const stroke =
                hl.tone === 'good' ? '#10b981' : hl.tone === 'bad' ? '#ef4444' : '#0284c7';
              return (
                <g key={`hl-${idx}-${hl.p}`}>
                  <circle
                    cx={posX(ptX(hl.p))}
                    cy={posY(ptY(hl.p))}
                    r={STONE_R + 2.5}
                    fill={stroke}
                    fillOpacity="0.16"
                    stroke={stroke}
                    strokeWidth="3.6"
                  />
                  {hl.label && (
                    <text
                      x={posX(ptX(hl.p))}
                      y={posY(ptY(hl.p)) - STONE_R - 8}
                      textAnchor="middle"
                      fontSize="13.5"
                      fontWeight="700"
                      fill={stroke}
                    >
                      {hl.label}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        )}

        {/* 悬停或待确认半透明预览棋子 */}
        {interactive && activePreviewPt !== null && board.color[activePreviewPt] === EMPTY && board.isLegal(activePreviewPt) && (
          <g pointerEvents="none">
            <circle
              cx={posX(ptX(activePreviewPt))}
              cy={posY(ptY(activePreviewPt))}
              r={STONE_R}
              fill={board.toPlay === BLACK ? 'url(#blackStoneGrad)' : 'url(#whiteStoneGrad)'}
              opacity={pendingPt !== null ? 0.8 : 0.45}
            />
            {pendingPt !== null && (
              <circle
                cx={posX(ptX(pendingPt))}
                cy={posY(ptY(pendingPt))}
                r={STONE_R + 3}
                fill="none"
                stroke="#0284c7"
                strokeWidth="3.2"
              />
            )}
          </g>
        )}
      </svg>

      {pendingPt !== null && (
        <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-stone-900/85 px-3.5 py-1 text-xs font-medium text-white shadow-lg backdrop-blur">
          再次轻点同一位置确认落子
        </div>
      )}
    </div>
  );
};
