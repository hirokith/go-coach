import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Play } from 'lucide-react';
import type { KeyMomentItem, PlayerColor } from '../../shared/types';
import type { WinratePoint19 } from '../engine/mcts19';
import { Button, TouchTarget } from './ui/TouchControls';

export interface ReviewDeckProps {
  curve: WinratePoint19[];
  keyMoments: KeyMomentItem[];
  currentMoveNum: number;
  playerColor: PlayerColor;
  activeSlideMoveNum: number | null;
  presentationOpen: boolean;
  onJumpToMove: (moveNum: number) => void;
  onOpenMomentSlide: (momentIdx: number) => void;
}

/**
 * 右侧面板顶部极简胜率走势与关键手索引条：
 * 详细的“正解推演 / 实战吃亏”逐帧播放控件与字幕已直接叠加在左侧 19×19 棋盘上（`BoardPresentationOverlay`），
 * 此处仅保留全谱胜率折线与一键呼出棋盘幻灯的关键手标签，避免左右两侧控件重复。
 */
export const ReviewDeck: React.FC<ReviewDeckProps> = ({
  curve,
  keyMoments,
  currentMoveNum,
  playerColor,
  activeSlideMoveNum,
  presentationOpen,
  onJumpToMove,
  onOpenMomentSlide,
}) => {
  const [hoverMove, setHoverMove] = useState<number | null>(null);
  const [chartWidth, setChartWidth] = useState<number>(440);

  const chartWrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    const el = chartWrapRef.current;
    if (!el) return;
    const syncWidth = () => {
      const w = Math.round(el.clientWidth);
      if (w > 80) setChartWidth(w);
    };
    syncWidth();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(syncWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, [curve.length]);

  const chartData = useMemo(() => {
    if (curve.length < 2) return null;
    const W = Math.max(200, chartWidth);
    const H = 88;
    const padX = 10;
    const padY = 8;
    const total = Math.max(1, curve[curve.length - 1]!.moveNum);

    const toPlayerWr = (p: WinratePoint19) =>
      playerColor === 'black' ? p.blackWinratePct : +(100 - p.blackWinratePct).toFixed(1);
    const toPlayerLead = (p: WinratePoint19) =>
      playerColor === 'black' ? p.blackScoreLead : +(-p.blackScoreLead).toFixed(1);

    const xOf = (m: number) => padX + (Math.min(total, Math.max(0, m)) / total) * (W - padX * 2);
    const yOf = (wr: number) => padY + ((100 - Math.min(100, Math.max(0, wr))) / 100) * (H - padY * 2);

    const pts = curve.map((p) => {
      const wr = toPlayerWr(p);
      return {
        moveNum: p.moveNum,
        wr,
        lead: toPlayerLead(p),
        x: xOf(p.moveNum),
        y: yOf(wr),
      };
    });

    const linePath = pts
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
      .join(' ');
    const q1Y = yOf(75);
    const midY = yOf(50);
    const q3Y = yOf(25);
    const areaPath = `${linePath} L ${pts[pts.length - 1]!.x.toFixed(1)} ${H - padY} L ${pts[0]!.x.toFixed(1)} ${H - padY} Z`;

    return { W, H, padX, padY, total, pts, linePath, areaPath, q1Y, midY, q3Y };
  }, [chartWidth, curve, playerColor]);

  const resolveMoveFromClientX = useCallback(
    (clientX: number): number | null => {
      if (!chartData) return null;
      const svg = svgRef.current;
      let svgX: number;
      if (svg && typeof svg.getScreenCTM === 'function') {
        const ctm = svg.getScreenCTM();
        if (ctm && ctm.a !== 0) {
          svgX = (clientX - ctm.e) / ctm.a;
        } else {
          const rect = svg.getBoundingClientRect();
          svgX = ((clientX - rect.left) / Math.max(1, rect.width)) * chartData.W;
        }
      } else if (svg) {
        const rect = svg.getBoundingClientRect();
        svgX = ((clientX - rect.left) / Math.max(1, rect.width)) * chartData.W;
      } else {
        return null;
      }

      const innerSpan = Math.max(1, chartData.W - chartData.padX * 2);
      const ratio = (svgX - chartData.padX) / innerSpan;
      return Math.round(Math.max(0, Math.min(1, ratio)) * chartData.total);
    },
    [chartData],
  );

  const inspectedMove = hoverMove ?? activeSlideMoveNum ?? currentMoveNum;
  const inspectedPoint = useMemo(() => {
    if (!chartData) return null;
    return (
      chartData.pts.find((p) => p.moveNum === inspectedMove) ??
      chartData.pts[Math.min(chartData.pts.length - 1, Math.max(0, inspectedMove))] ??
      null
    );
  }, [chartData, inspectedMove]);

  if (!chartData && keyMoments.length === 0) return null;

  const defaultMomentIdx = Math.max(
    0,
    keyMoments.findIndex((m) => m.isTurningPoint),
  );

  return (
    <div className="shrink-0 border-b border-stone-100 bg-stone-50/55 px-4 py-2.5">
      {chartData && (
        <div ref={chartWrapRef}>
          <div className="mb-1 flex items-center justify-between text-[11px] text-stone-500">
            <span>{playerColor === 'black' ? '黑方' : '白方'}胜率走势</span>
            {inspectedPoint && (
              <span className="font-mono tabular-nums">
                第 {inspectedPoint.moveNum} 手 · {inspectedPoint.wr.toFixed(0)}% (
                {inspectedPoint.lead >= 0 ? `+${inspectedPoint.lead}` : inspectedPoint.lead}目)
              </span>
            )}
          </div>

          <svg
            ref={svgRef}
            viewBox={`0 0 ${chartData.W} ${chartData.H}`}
            className="block h-[88px] w-full cursor-crosshair overflow-visible rounded-lg bg-white ring-1 ring-stone-200/70 select-none"
            onPointerMove={(e) => {
              const m = resolveMoveFromClientX(e.clientX);
              if (m !== null) {
                setHoverMove(m);
                if (e.buttons === 1) {
                  onJumpToMove(m);
                }
              }
            }}
            onPointerLeave={() => setHoverMove(null)}
            onClick={(e) => {
              const m = resolveMoveFromClientX(e.clientX);
              if (m === null) return;
              const hitIdx = keyMoments.findIndex((km) => Math.abs(km.moveNum - m) <= 2);
              if (hitIdx >= 0) {
                onOpenMomentSlide(hitIdx);
              } else {
                onJumpToMove(m);
              }
            }}
            aria-label="全谱胜率走势图"
          >
            <defs>
              <linearGradient id="wrAreaFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#10b981" stopOpacity="0.18" />
                <stop offset="100%" stopColor="#10b981" stopOpacity="0.01" />
              </linearGradient>
            </defs>

            <line
              x1={chartData.padX}
              y1={chartData.q1Y}
              x2={chartData.W - chartData.padX}
              y2={chartData.q1Y}
              stroke="#f5f5f4"
              strokeWidth="1"
            />
            <line
              x1={chartData.padX}
              y1={chartData.midY}
              x2={chartData.W - chartData.padX}
              y2={chartData.midY}
              stroke="#e7e5e4"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
            <line
              x1={chartData.padX}
              y1={chartData.q3Y}
              x2={chartData.W - chartData.padX}
              y2={chartData.q3Y}
              stroke="#f5f5f4"
              strokeWidth="1"
            />

            <path d={chartData.areaPath} fill="url(#wrAreaFill)" />
            <path
              d={chartData.linePath}
              fill="none"
              stroke="#059669"
              strokeWidth="1.85"
              strokeLinejoin="round"
              strokeLinecap="round"
            />

            {inspectedPoint && (
              <g pointerEvents="none">
                <line
                  x1={inspectedPoint.x}
                  y1={4}
                  x2={inspectedPoint.x}
                  y2={chartData.H - 4}
                  stroke="#78716c"
                  strokeWidth="1.1"
                  strokeDasharray="2.5 2"
                />
                <circle
                  cx={inspectedPoint.x}
                  cy={inspectedPoint.y}
                  r="3.2"
                  fill="#059669"
                  stroke="#ffffff"
                  strokeWidth="1.2"
                />
              </g>
            )}

            {keyMoments.map((km, idx) => {
              const ptOnCurve =
                chartData.pts.find((p) => p.moveNum === km.moveNum) ??
                chartData.pts[Math.min(chartData.pts.length - 1, km.moveNum)];
              if (!ptOnCurve) return null;
              const isSelected = presentationOpen && activeSlideMoveNum === km.moveNum;
              return (
                <g
                  key={km.nodeId}
                  className="cursor-pointer"
                  onClick={(ev) => {
                    ev.stopPropagation();
                    onOpenMomentSlide(idx);
                  }}
                >
                  {isSelected && (
                    <circle
                      cx={ptOnCurve.x}
                      cy={ptOnCurve.y}
                      r="7.2"
                      fill="#f43f5e"
                      fillOpacity="0.22"
                    />
                  )}
                  <circle
                    cx={ptOnCurve.x}
                    cy={ptOnCurve.y}
                    r={isSelected ? '4.8' : '3.6'}
                    fill={km.isTurningPoint ? '#e11d48' : '#f97316'}
                    stroke="#ffffff"
                    strokeWidth="1.3"
                  />
                </g>
              );
            })}
          </svg>
        </div>
      )}

      {keyMoments.length > 0 && (
        <div className={`${chartData ? 'mt-2' : ''} flex items-center justify-between gap-2 text-xs`}>
          <div className="flex min-w-0 items-center gap-2.5 overflow-x-auto">
            {keyMoments.map((km, idx) => {
              const selected = presentationOpen && activeSlideMoveNum === km.moveNum;
              return (
                <button
                  key={km.nodeId}
                  type="button"
                  onClick={() => onOpenMomentSlide(idx)}
                  className={[
                    'relative inline-flex min-h-8 shrink-0 items-center border-b-2 transition',
                    selected
                      ? 'border-stone-900 font-semibold text-stone-900'
                      : 'border-transparent text-stone-500 hover:text-stone-800',
                  ].join(' ')}
                >
                  <TouchTarget axis="vertical" />
                  第{km.moveNum}手{km.isTurningPoint ? '·胜负处' : ''}
                </button>
              );
            })}
          </div>

          {!presentationOpen && (
            <Button
              variant="primary"
              size="sm"
              onClick={() => onOpenMomentSlide(defaultMomentIdx)}
              className="px-2.5 text-[11px]"
            >
              <Play className="h-2.5 w-2.5 fill-current" />
              <span>棋盘幻灯</span>
            </Button>
          )}
        </div>
      )}
    </div>
  );
};
