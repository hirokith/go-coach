/**
 * 黑白碁笥（木质棋盒）对峙席位组件
 *
 * - 黑方：紫檀木盒盛那智黑石；白方：榧木盒盛蛤碁石；
 * - 当前轮走方点亮琥珀光环；提子数量增长时触发 300ms 弹簧跳动反馈。
 */
import React, { useEffect, useId, useRef, useState } from 'react';
import { BLACK, type StoneNumColor } from '../core/board19';

export interface GoBowlBadgeProps {
  color: StoneNumColor;
  label: string;
  subtitle?: string;
  captures: number;
  active: boolean;
  thinking?: boolean;
  passed?: boolean;
}

export const GoBowlBadge: React.FC<GoBowlBadgeProps> = ({
  color,
  label,
  subtitle,
  captures,
  active,
  thinking = false,
  passed = false,
}) => {
  const uid = useId().replace(/:/g, '');
  const isBlack = color === BLACK;
  const prevCapturesRef = useRef(captures);
  const [bumping, setBumping] = useState(false);

  useEffect(() => {
    if (captures > prevCapturesRef.current) {
      setBumping(true);
      const timer = window.setTimeout(() => setBumping(false), 320);
      prevCapturesRef.current = captures;
      return () => window.clearTimeout(timer);
    }
    prevCapturesRef.current = captures;
  }, [captures]);

  return (
    <div
      className={[
        'relative flex min-w-0 flex-1 items-center gap-2 rounded-xl border px-2.5 py-2 transition-all duration-300',
        active
          ? 'border-[var(--go-accent-border)] bg-[var(--go-accent-soft)] shadow-[0_0_22px_-12px_rgba(255,168,72,0.55)]'
          : 'border-[var(--go-line)] bg-[var(--go-surface-2)]',
      ].join(' ')}
    >
      {/* 立体木质碁笥棋盒 SVG */}
      <svg
        viewBox="0 0 36 36"
        className="h-8 w-8 shrink-0 drop-shadow-[0_4px_8px_rgba(0,0,0,0.28)]"
        aria-hidden="true"
      >
        <defs>
          <radialGradient id={`bowl-${uid}`} cx="34%" cy="28%" r="74%">
            {isBlack ? (
              <>
                <stop offset="0%" stopColor="#7a4c2d" />
                <stop offset="62%" stopColor="#462614" />
                <stop offset="100%" stopColor="#261207" />
              </>
            ) : (
              <>
                <stop offset="0%" stopColor="#d1a05f" />
                <stop offset="62%" stopColor="#94622b" />
                <stop offset="100%" stopColor="#593611" />
              </>
            )}
          </radialGradient>
          <radialGradient id={`st-${uid}`} cx="32%" cy="28%" r="72%">
            {isBlack ? (
              <>
                <stop offset="0%" stopColor="#6b6f78" />
                <stop offset="38%" stopColor="#222328" />
                <stop offset="100%" stopColor="#050507" />
              </>
            ) : (
              <>
                <stop offset="0%" stopColor="#ffffff" />
                <stop offset="60%" stopColor="#f3efe6" />
                <stop offset="100%" stopColor="#bfb8aa" />
              </>
            )}
          </radialGradient>
        </defs>
        <circle cx="18" cy="18" r="16.5" fill={`url(#bowl-${uid})`} stroke="rgba(255,228,180,0.22)" strokeWidth="1" />
        <circle cx="18" cy="18" r="12.6" fill="rgba(14,8,4,0.34)" />
        {/* 盒内错落云子 */}
        <circle cx="14.2" cy="16.8" r="6.3" fill={`url(#st-${uid})`} opacity="0.88" />
        <circle cx="21.5" cy="19.6" r="6.4" fill={`url(#st-${uid})`} opacity="0.94" />
        <circle cx="18" cy="17.6" r="7.2" fill={`url(#st-${uid})`} />
        {isBlack && (
          <ellipse cx="15.8" cy="15" rx="2.1" ry="1.1" fill="#ffebc4" opacity="0.22" />
        )}
      </svg>

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span
            className={[
              'h-1.5 w-1.5 shrink-0 rounded-full',
              active
                ? thinking
                  ? 'animate-pulse bg-sky-400 shadow-[0_0_8px_#7aa2f7]'
                  : 'bg-[var(--go-accent)] shadow-[0_0_8px_var(--go-accent)]'
                : 'bg-[var(--go-text-3)]/50',
            ].join(' ')}
          />
          <span className="truncate text-[11.5px] font-semibold text-[var(--go-text-1)]">
            {label}
          </span>
        </div>

        <div className="mt-0.5 flex items-center justify-between gap-1 text-[10.5px] text-[var(--go-text-3)]">
          <span className="truncate">
            {passed ? '已停一手' : thinking ? '落子推演中' : (subtitle ?? (isBlack ? '提白' : '提黑'))}
          </span>
          <span
            className={[
              'shrink-0 font-mono text-xs font-bold tabular-nums',
              bumping ? 'go-cap-bump text-[var(--go-accent)]' : 'text-[var(--go-text-1)]',
            ].join(' ')}
            title={`提子 ${captures} 目`}
          >
            +{captures}
          </span>
        </div>
      </div>
    </div>
  );
};
