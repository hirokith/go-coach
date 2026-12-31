import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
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
 * 详细的“正解推演 / 实战吃亏”变化推演与步骤说明已统一在棋盘侧翼战术卡（`BoardTacticalCard`）呈现，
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
  const { t } = useTranslation();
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
    <div className="shrink-0 border-b border-[var(--go-line)] bg-[var(--go-surface-2)]/55 px-4 py-2.5">
      {chartData && (
        <div ref={chartWrapRef}>
          <div className="mb-1 flex items-center justify-between text-xs text-[var(--go-text-2)]">
            <span>{t('reviewDeck.winrateTitle', { side: playerColor === 'black' ? t('common.black') : t('common.white') })}</span>
            {inspectedPoint && (!presentationOpen || hoverMove !== null) && (
              <span className="font-mono tabular-nums text-[var(--go-accent-text)]">
                {t('reviewDeck.pointTooltip', {
                  n: inspectedPoint.moveNum,
                  wr: inspectedPoint.wr.toFixed(0),
                  lead: inspectedPoint.lead >= 0 ? `+${inspectedPoint.lead}` : inspectedPoint.lead,
                })}
              </span>
            )}
          </div>

          <svg
            ref={svgRef}
            viewBox={`0 0 ${chartData.W} ${chartData.H}`}
            className="block h-[88px] w-full cursor-crosshair overflow-visible rounded-lg border border-[var(--go-line)] bg-[var(--go-chart-bg)] select-none"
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
            aria-label={t('reviewDeck.chartAria')}
          >
            <defs>
              <linearGradient id="wrAreaFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#ffb454" stopOpacity="0.24" />
                <stop offset="100%" stopColor="#ffb454" stopOpacity="0.01" />
              </linearGradient>
            </defs>

            <line
              x1={chartData.padX}
              y1={chartData.q1Y}
              x2={chartData.W - chartData.padX}
              y2={chartData.q1Y}
              stroke="var(--go-chart-grid)"
              strokeWidth="1"
            />
            <line
              x1={chartData.padX}
              y1={chartData.midY}
              x2={chartData.W - chartData.padX}
              y2={chartData.midY}
              stroke="var(--go-line-strong)"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
            <line
              x1={chartData.padX}
              y1={chartData.q3Y}
              x2={chartData.W - chartData.padX}
              y2={chartData.q3Y}
              stroke="var(--go-chart-grid)"
              strokeWidth="1"
            />

            <path d={chartData.areaPath} fill="url(#wrAreaFill)" />
            <path
              d={chartData.linePath}
              fill="none"
              stroke="var(--go-accent)"
              strokeWidth="1.95"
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
                  stroke="var(--go-text-3)"
                  strokeWidth="1.1"
                  strokeDasharray="2.5 2"
                />
                <circle
                  cx={inspectedPoint.x}
                  cy={inspectedPoint.y}
                  r="3.4"
                  fill="var(--go-accent)"
                  stroke="#0f1219"
                  strokeWidth="1.3"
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

      {keyMoments.length > 0 && !presentationOpen && (
        <div className={`${chartData ? 'mt-2' : ''} flex items-center justify-between gap-2 text-sm`}>
          <div className="flex min-w-0 items-center gap-2.5 overflow-x-auto">
            {keyMoments.map((km, idx) => (
              <button
                key={km.nodeId}
                type="button"
                onClick={() => onOpenMomentSlide(idx)}
                className="relative inline-flex min-h-8 shrink-0 items-center border-b-2 border-transparent text-[var(--go-text-2)] transition hover:text-[var(--go-accent-text)]"
              >
                <TouchTarget axis="vertical" />
                {t('reviewDeck.momentLabel', { n: km.moveNum })}
                {km.isTurningPoint ? t('reviewDeck.turningPointSuffix') : ''}
              </button>
            ))}
          </div>

          <Button
            variant="primary"
            size="sm"
            onClick={() => onOpenMomentSlide(defaultMomentIdx)}
            className="px-2.5 text-xs"
          >
            <Play className="h-2.5 w-2.5 fill-current" />
            <span>{t('reviewDeck.slideshow')}</span>
          </Button>
        </div>
      )}
    </div>
  );
};
