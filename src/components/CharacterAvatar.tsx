/**
 * 《棋魂》圆形角色头像组件（CharacterAvatar）
 *
 * - 契合 DESIGN.md「天圆地方」原则，采用正圆裁剪与顶部居中取景；
 * - 传入 mood 时叠加复刻 SpiritOrb 的 5 态呼吸灵环（仅 transform/opacity 合成层动画）；
 * - 传入 stoneColor 时在右下角展示迷你立体黑白云子角标。
 */
import React from 'react';
import { BLACK, type StoneNumColor } from '../core/board19';
import { CHARACTER_MAP, type CharacterId } from '../core/characters';
import type { SpiritOrbMood } from './SpiritOrb';

export interface CharacterAvatarProps {
  character: CharacterId;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  stoneColor?: StoneNumColor;
  mood?: SpiritOrbMood;
  active?: boolean;
  decorative?: boolean;
  customAvatarUrl?: string | null;
  customAlt?: string;
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<CharacterAvatarProps['size']>, {
  wrap: string;
  stone: string;
  ringOffset: string;
}> = {
  xs: { wrap: 'h-5 w-5', stone: 'h-2 w-2 -right-0.5 -bottom-0.5', ringOffset: 'ring-1' },
  sm: { wrap: 'h-8 w-8', stone: 'h-2.5 w-2.5 -right-0.5 -bottom-0.5', ringOffset: 'ring-[1.5px]' },
  md: { wrap: 'h-10 w-10', stone: 'h-3 w-3 -right-0.5 -bottom-0.5', ringOffset: 'ring-2' },
  lg: { wrap: 'h-11 w-11', stone: 'h-3.5 w-3.5 -right-0.5 -bottom-0.5', ringOffset: 'ring-2' },
};

const MOOD_ORBIT_COLOR: Record<SpiritOrbMood, string> = {
  calm: 'rgba(255, 180, 84, 0.58)',
  thinking: 'rgba(122, 162, 247, 0.78)',
  brilliant: 'rgba(52, 211, 153, 0.72)',
  warning: 'rgba(251, 113, 133, 0.78)',
  speaking: 'rgba(255, 200, 108, 0.88)',
};

const MOOD_GLOW_SHADOW: Record<SpiritOrbMood, string> = {
  calm: '0 0 12px -2px rgba(255, 180, 84, 0.38)',
  thinking: '0 0 14px -1px rgba(122, 162, 247, 0.52)',
  brilliant: '0 0 14px -1px rgba(52, 211, 153, 0.48)',
  warning: '0 0 14px -1px rgba(251, 113, 133, 0.52)',
  speaking: '0 0 16px -1px rgba(255, 180, 84, 0.62)',
};

export const CharacterAvatar: React.FC<CharacterAvatarProps> = ({
  character,
  size = 'md',
  stoneColor,
  mood,
  active = false,
  decorative = false,
  customAvatarUrl,
  customAlt,
  className = '',
}) => {
  const meta = CHARACTER_MAP[character];
  const dim = SIZE_CLASSES[size];
  const isBlackStone = stoneColor === BLACK;
  const resolvedSrc = character === 'hikaru' && customAvatarUrl ? customAvatarUrl : meta.avatarUrl;
  const resolvedAlt = decorative ? '' : (character === 'hikaru' && customAlt ? customAlt : meta.nameZh);

  const ringClass = active
    ? 'ring-[var(--go-accent-border)] shadow-[0_0_14px_-2px_rgba(255,168,72,0.5)]'
    : mood
      ? 'ring-[var(--go-accent-border)]/70'
      : 'ring-[var(--go-line-strong)]';

  return (
    <span
      data-character-avatar={character}
      data-feedback-redact={character === 'hikaru' && Boolean(customAvatarUrl) ? 'true' : undefined}
      aria-hidden={decorative ? 'true' : undefined}
      className={`relative inline-flex shrink-0 items-center justify-center rounded-full ${dim.wrap} ${className}`}
    >
      {mood && (
        <span
          aria-hidden="true"
          data-mood={mood}
          className={[
            'pointer-events-none absolute -inset-[2px] rounded-full border-[1.5px] border-transparent',
            mood === 'thinking' ? 'go-orb-orbit' : 'go-sai-ring-pulse',
          ].join(' ')}
          style={{
            borderTopColor: MOOD_ORBIT_COLOR[mood],
            borderRightColor: MOOD_ORBIT_COLOR[mood],
            boxShadow: MOOD_GLOW_SHADOW[mood],
          }}
        />
      )}

      <span
        className={`relative h-full w-full overflow-hidden rounded-full bg-[var(--go-surface-2)] ${dim.ringOffset} ${ringClass}`}
      >
        <img
          src={resolvedSrc}
          alt={resolvedAlt}
          draggable={false}
          className="h-full w-full object-cover object-top select-none"
        />
      </span>

      {stoneColor !== undefined && (
        <span
          aria-hidden="true"
          className={[
            'pointer-events-none absolute rounded-full shadow-[0_1px_3px_rgba(0,0,0,0.65)]',
            dim.stone,
            isBlackStone
              ? 'bg-[radial-gradient(circle_at_35%_30%,#6b7280,#18181b_55%,#050507)] ring-1 ring-white/40'
              : 'bg-[radial-gradient(circle_at_35%_30%,#ffffff,#f3efe6_62%,#beb6a6)] ring-1 ring-stone-500/60',
          ].join(' ')}
        />
      )}
    </span>
  );
};
