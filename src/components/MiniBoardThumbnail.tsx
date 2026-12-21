import { useId, useMemo } from 'react';
import { BLACK, coordToPt, N, PASS, POINTS, ptX, ptY, WHITE } from '../core/board19';
import { loadLocalGameSnapshot } from '../core/gameRouter';
import { GameTree19 } from '../core/sgf';

export interface MiniBoardThumbnailProps {
  gameId?: string;
  size?: number;
  /** 指定复原到第几手（用于错题缩略图精准定格在失误当手） */
  upToMoveNum?: number;
  /** 若提供焦点坐标（如失误点 `O12`），自动裁剪出 10×10 局部放大特写棋盘 */
  cropAroundCoord?: string;
  className?: string;
}

const STAR_PTS: ReadonlyArray<[number, number]> = [
  [3, 3],
  [9, 3],
  [15, 3],
  [3, 9],
  [9, 9],
  [15, 9],
  [3, 15],
  [9, 15],
  [15, 15],
];

const DECORATIVE_FULL_STONES = [
  { x: 15, y: 3, color: BLACK, isFocus: false },
  { x: 3, y: 15, color: WHITE, isFocus: false },
  { x: 15, y: 15, color: BLACK, isFocus: false },
  { x: 3, y: 3, color: WHITE, isFocus: false },
  { x: 16, y: 5, color: WHITE, isFocus: false },
  { x: 14, y: 5, color: BLACK, isFocus: false },
  { x: 16, y: 13, color: WHITE, isFocus: false },
  { x: 13, y: 16, color: BLACK, isFocus: true },
];

const DECORATIVE_CROP_STONES = [
  { x: 15, y: 3, color: BLACK, isFocus: false },
  { x: 16, y: 5, color: WHITE, isFocus: false },
  { x: 14, y: 5, color: BLACK, isFocus: false },
  { x: 15, y: 5, color: WHITE, isFocus: false },
  { x: 14, y: 4, color: BLACK, isFocus: false },
  { x: 16, y: 4, color: WHITE, isFocus: false },
  { x: 15, y: 6, color: WHITE, isFocus: true },
];

/**
 * 立体云子榧木缩略棋盘（支持 19×19 全局缩略与 10×10 错题局部战斗特写裁剪）
 */
export function MiniBoardThumbnail({
  gameId,
  size = 88,
  upToMoveNum,
  cropAroundCoord,
  className = '',
}: MiniBoardThumbnailProps) {
  const uid = useId().replace(/:/g, '');

  const boardData = useMemo(() => {
    const focusPt = cropAroundCoord ? coordToPt(cropAroundCoord) : null;

    if (gameId) {
      const snap = loadLocalGameSnapshot(gameId);
      if (snap?.sgf) {
        try {
          const tree = GameTree19.fromSGF(snap.sgf);
          const line = tree.mainLine(tree.root);
          const targetIdx =
            typeof upToMoveNum === 'number' && upToMoveNum >= 0
              ? Math.min(line.length - 1, upToMoveNum)
              : line.length - 1;
          const targetNode = line[Math.max(0, targetIdx)] ?? tree.root;
          tree.goTo(targetNode);

          const highlightPt =
            focusPt !== null && focusPt !== PASS
              ? focusPt
              : targetNode.isPass
                ? PASS
                : targetNode.move;

          const stones: Array<{ x: number; y: number; color: number; isFocus: boolean }> = [];
          for (const p of POINTS) {
            const c = tree.board.color[p];
            if (c === BLACK || c === WHITE) {
              stones.push({
                x: ptX(p),
                y: ptY(p),
                color: c,
                isFocus: p === highlightPt,
              });
            }
          }
          if (stones.length > 0) {
            return { stones, focusPt: highlightPt };
          }
        } catch {
          // ignore corrupted SGF
        }
      }
    }

    return {
      stones: cropAroundCoord ? DECORATIVE_CROP_STONES : DECORATIVE_FULL_STONES,
      focusPt: focusPt ?? (cropAroundCoord ? coordToPt('Q14') : null),
    };
  }, [cropAroundCoord, gameId, upToMoveNum]);

  // 计算视口范围（全局 0..18，局部特写以焦点为中心裁剪 10×10 窗口并贴合棋盘边角）
  const viewport = useMemo(() => {
    if (!cropAroundCoord) {
      return { minX: 0, maxX: N - 1, minY: 0, maxY: N - 1, spanCount: N - 1 };
    }
    const win = 9; // 10 条线 (span = 9)
    const fx =
      boardData.focusPt !== null && boardData.focusPt !== PASS ? ptX(boardData.focusPt) : 14;
    const fy =
      boardData.focusPt !== null && boardData.focusPt !== PASS ? ptY(boardData.focusPt) : 5;
    const minX = Math.max(0, Math.min(N - 1 - win, fx - Math.floor(win / 2)));
    const minY = Math.max(0, Math.min(N - 1 - win, fy - Math.floor(win / 2)));
    return {
      minX,
      maxX: minX + win,
      minY,
      maxY: minY + win,
      spanCount: win,
    };
  }, [boardData.focusPt, cropAroundCoord]);

  const pad = 7.5;
  const innerSpan = 100 - pad * 2;
  const cell = innerSpan / viewport.spanCount;
  const stoneR = Math.min(7.2, cell * 0.465);

  const visibleStones = useMemo(
    () =>
      boardData.stones.filter(
        (s) =>
          s.x >= viewport.minX &&
          s.x <= viewport.maxX &&
          s.y >= viewport.minY &&
          s.y <= viewport.maxY,
      ),
    [boardData.stones, viewport],
  );

  const visibleStars = useMemo(
    () =>
      STAR_PTS.filter(
        ([sx, sy]) =>
          sx >= viewport.minX &&
          sx <= viewport.maxX &&
          sy >= viewport.minY &&
          sy <= viewport.maxY,
      ),
    [viewport],
  );

  const mapX = (bx: number) => +(pad + (bx - viewport.minX) * cell).toFixed(2);
  const mapY = (by: number) => +(pad + (by - viewport.minY) * cell).toFixed(2);

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      className={[
        'shrink-0 rounded-2xl border border-[#c69d63]/70 shadow-[0_2px_6px_rgba(120,82,33,0.14)]',
        className,
      ].join(' ')}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`wood-${uid}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#e8c68e" />
          <stop offset="55%" stopColor="#deb678" />
          <stop offset="100%" stopColor="#d2a562" />
        </linearGradient>
        <radialGradient id={`b-${uid}`} cx="34%" cy="30%" r="68%">
          <stop offset="0%" stopColor="#52525b" />
          <stop offset="45%" stopColor="#27272a" />
          <stop offset="100%" stopColor="#09090b" />
        </radialGradient>
        <radialGradient id={`w-${uid}`} cx="34%" cy="28%" r="70%">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="72%" stopColor="#f5f5f4" />
          <stop offset="100%" stopColor="#d6d3d1" />
        </radialGradient>
      </defs>

      <rect width="100" height="100" rx="10" fill={`url(#wood-${uid})`} />

      {/* 经纬棋盘线（棋盘真实边界线自动加粗还原木盘边缘） */}
      {Array.from({ length: viewport.spanCount + 1 }, (_, idx) => {
        const bx = viewport.minX + idx;
        const by = viewport.minY + idx;
        const px = mapX(bx);
        const py = mapY(by);
        const isEdgeX = bx === 0 || bx === N - 1;
        const isEdgeY = by === 0 || by === N - 1;
        return (
          <g key={idx}>
            <line
              x1={pad}
              y1={py}
              x2={100 - pad}
              y2={py}
              stroke="#5b3e1e"
              strokeOpacity={isEdgeY ? 0.68 : 0.34}
              strokeWidth={isEdgeY ? 0.95 : 0.48}
            />
            <line
              x1={px}
              y1={pad}
              x2={px}
              y2={100 - pad}
              stroke="#5b3e1e"
              strokeOpacity={isEdgeX ? 0.68 : 0.34}
              strokeWidth={isEdgeX ? 0.95 : 0.48}
            />
          </g>
        );
      })}

      {/* 星位点 */}
      {visibleStars.map(([sx, sy]) => (
        <circle
          key={`${sx}-${sy}`}
          cx={mapX(sx)}
          cy={mapY(sy)}
          r={cropAroundCoord ? 1.3 : 0.95}
          fill="#4a3116"
          fillOpacity={0.75}
        />
      ))}

      {/* 立体黑白云子 */}
      {visibleStones.map((s, idx) => {
        const cx = mapX(s.x);
        const cy = mapY(s.y);
        return (
          <g key={idx}>
            <circle
              cx={+(cx + 0.35).toFixed(2)}
              cy={+(cy + 0.55).toFixed(2)}
              r={stoneR}
              fill="#291b0c"
              fillOpacity={0.22}
            />
            <circle
              cx={cx}
              cy={cy}
              r={stoneR}
              fill={s.color === BLACK ? `url(#b-${uid})` : `url(#w-${uid})`}
              stroke={s.color === BLACK ? '#09090b' : '#a8a29e'}
              strokeWidth={0.32}
            />
            {s.isFocus && (
              <circle
                cx={cx}
                cy={cy}
                r={+(stoneR * 0.48).toFixed(2)}
                fill="none"
                stroke={cropAroundCoord ? '#ea580c' : s.color === BLACK ? '#fbbf24' : '#dc2626'}
                strokeWidth={cropAroundCoord ? 1.15 : 0.8}
              />
            )}
          </g>
        );
      })}
    </svg>
  );
}
