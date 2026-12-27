/**
 * 致敬 Stringers `ai_orb_living` 动效范式的「弈灵 · 活体呼吸光核」
 *
 * - 仅驱动 transform / opacity 合成层动画（60fps 零重排）；
 * - 5 种生命状态：静谧（琥珀钨丝）、推演（靛蓝加速）、妙手（翠玉脉冲）、
 *   警觉（朱砂警示）、朗读（炽金波纹）。
 */
import React from 'react';

export type SpiritOrbMood = 'calm' | 'thinking' | 'brilliant' | 'warning' | 'speaking';

export interface SpiritOrbProps {
  mood?: SpiritOrbMood;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_MAP: Record<NonNullable<SpiritOrbProps['size']>, { wrap: string; core: string }> = {
  sm: { wrap: 'h-7 w-7', core: 'h-5 w-5' },
  md: { wrap: 'h-9 w-9', core: 'h-6.5 w-6.5' },
  lg: { wrap: 'h-12 w-12', core: 'h-9 w-9' },
};

const CORE_STYLE: Record<SpiritOrbMood, React.CSSProperties> = {
  calm: {
    background:
      'radial-gradient(circle at 32% 28%, #ffebc4 0%, #ffb454 40%, #a8480a 84%, #2c1002 100%)',
    boxShadow: '0 0 18px rgba(255, 168, 72, 0.48), inset 0 -4px 8px rgba(0, 0, 0, 0.35)',
  },
  thinking: {
    background:
      'radial-gradient(circle at 32% 28%, #e0f2fe 0%, #7aa2f7 42%, #3b4fb8 84%, #0e173a 100%)',
    boxShadow: '0 0 22px rgba(122, 162, 247, 0.58), inset 0 -4px 8px rgba(0, 0, 0, 0.35)',
  },
  brilliant: {
    background:
      'radial-gradient(circle at 32% 28%, #ecfdf5 0%, #34d399 42%, #047857 84%, #022c22 100%)',
    boxShadow: '0 0 22px rgba(52, 211, 153, 0.6), inset 0 -4px 8px rgba(0, 0, 0, 0.28)',
  },
  warning: {
    background:
      'radial-gradient(circle at 32% 28%, #fff1f2 0%, #fb7185 42%, #be123c 84%, #4c0519 100%)',
    boxShadow: '0 0 20px rgba(251, 113, 133, 0.58), inset 0 -4px 8px rgba(0, 0, 0, 0.32)',
  },
  speaking: {
    background:
      'radial-gradient(circle at 32% 28%, #fff7ed 0%, #ffc26b 40%, #ff7a18 82%, #431407 100%)',
    boxShadow: '0 0 24px rgba(255, 160, 60, 0.68), inset 0 -4px 8px rgba(0, 0, 0, 0.28)',
  },
};

const ORBIT_BORDER_COLOR: Record<SpiritOrbMood, string> = {
  calm: 'rgba(255, 180, 84, 0.45)',
  thinking: 'rgba(122, 162, 247, 0.6)',
  brilliant: 'rgba(52, 211, 153, 0.58)',
  warning: 'rgba(251, 113, 133, 0.58)',
  speaking: 'rgba(255, 200, 108, 0.72)',
};

export const SpiritOrb: React.FC<SpiritOrbProps> = ({
  mood = 'calm',
  size = 'md',
  className = '',
}) => {
  const dim = SIZE_MAP[size];
  return (
    <span
      aria-hidden="true"
      className={`relative grid shrink-0 place-items-center ${dim.wrap} ${className}`}
    >
      <span
        data-mood={mood}
        className="go-orb-orbit absolute inset-0 rounded-full border border-transparent"
        style={{
          borderTopColor: ORBIT_BORDER_COLOR[mood],
          borderRightColor: ORBIT_BORDER_COLOR[mood],
        }}
      />
      <span
        data-mood={mood}
        className={`go-orb-core relative rounded-full ${dim.core}`}
        style={CORE_STYLE[mood]}
      >
        <span
          className="absolute top-[16%] left-[20%] h-[26%] w-[32%] rounded-full bg-white/55 blur-[1px]"
        />
      </span>
    </span>
  );
};
