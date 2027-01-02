/**
 * 黑白碁笥（木质棋盒）对峙席位组件
 *
 * - 黑方：紫檀木盒盛那智黑石；白方：榧木盒盛蛤碁石；
 * - 当前轮走方点亮琥珀光环；提子数量增长时触发 300ms 弹簧跳动反馈。
 */
import React, { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BLACK, type StoneNumColor } from '../core/board19';
import type { CharacterId } from '../core/characters';
import { CharacterAvatar } from './CharacterAvatar';
import type { SpiritOrbMood } from './SpiritOrb';

export interface GoBowlBadgeProps {
  color: StoneNumColor;
  label: string;
  subtitle?: string;
  captures: number;
  active: boolean;
  thinking?: boolean;
  passed?: boolean;
  avatarCharacter?: CharacterId;
  avatarMood?: SpiritOrbMood;
  customAvatarUrl?: string | null;
}

export const GoBowlBadge: React.FC<GoBowlBadgeProps> = ({
  color,
  label,
  subtitle,
  captures,
  active,
  thinking = false,
  passed = false,
  avatarCharacter,
  avatarMood,
  customAvatarUrl,
}) => {
  const { t } = useTranslation();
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
    setBumping(false);
    prevCapturesRef.current = captures;
  }, [captures]);

  return (
    <div
      aria-current={active ? 'true' : undefined}
      className={[
        'relative flex min-h-8 min-w-0 flex-1 items-center justify-between gap-1.5 overflow-hidden rounded-md border px-2 py-1 transition-all duration-300 sm:gap-2 sm:px-2.5',
        active
          ? 'border-[var(--go-accent-border)] bg-[var(--go-accent-soft)] shadow-[0_0_20px_-10px_rgba(255,168,72,0.55),inset_0_1px_0_rgba(255,232,186,0.16)]'
          : 'border-[var(--go-line)] bg-[var(--go-surface-2)]/85',
      ].join(' ')}
    >
      <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2">
        {avatarCharacter === 'hikaru' ? (
          <span
            data-feedback-redact="true"
            className="flex min-w-0 items-center gap-1.5 sm:gap-2"
          >
            <CharacterAvatar
              character={avatarCharacter}
              size="sm"
              stoneColor={color}
              active={active}
              mood={thinking ? 'thinking' : avatarMood}
              customAvatarUrl={customAvatarUrl}
              customAlt={label}
              decorative
            />
            <span
              className={[
                'go-font-display truncate text-xs font-bold tracking-wider sm:text-sm',
                active ? 'text-[var(--go-accent-text)]' : 'text-[var(--go-text-1)]',
              ].join(' ')}
            >
              {label}
            </span>
          </span>
        ) : (
          <>
            {avatarCharacter ? (
              <CharacterAvatar
                character={avatarCharacter}
                size="sm"
                stoneColor={color}
                active={active}
                mood={thinking ? 'thinking' : avatarMood}
                decorative
              />
            ) : (
              /* 立体木质碁笥棋盒 SVG */
              <svg
                viewBox="0 0 36 36"
                className="h-5.5 w-5.5 shrink-0 drop-shadow-[0_3px_6px_rgba(0,0,0,0.3)]"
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
            )}

            {!avatarCharacter && (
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
            )}
            <span
              className={[
                'go-font-display truncate text-xs font-bold tracking-wider sm:text-sm',
                active ? 'text-[var(--go-accent-text)]' : 'text-[var(--go-text-1)]',
              ].join(' ')}
            >
              {label}
            </span>
          </>
        )}

        {passed ? (
          <span className="go-seal shrink-0 px-1 py-0.5 text-[10px] font-bold sm:px-1.5 sm:text-xs">
            {t('game.passedSeal')}
          </span>
        ) : thinking ? (
          <span className="go-font-display shrink-0 text-[11px] text-[var(--go-badge-sky-text)] sm:text-xs">
            {t('game.thinkingLabel')}
          </span>
        ) : subtitle ? (
          <span className="go-font-display truncate text-[11px] text-[var(--go-text-3)] sm:text-xs">
            {subtitle}
          </span>
        ) : null}
        {active && !passed && <span className="sr-only">{t('game.currentTurnSr')}</span>}
      </div>

      <span
        className={[
          'go-font-display shrink-0 rounded-md border px-1.5 py-0.5 text-[11px] leading-none font-bold tabular-nums sm:px-2 sm:text-xs',
          bumping
            ? 'go-cap-bump border-[var(--go-accent-border)] bg-[var(--go-accent-soft)] text-[var(--go-accent)]'
            : captures > 0
              ? 'border-[var(--go-accent-border)]/50 bg-[var(--go-accent-soft)] text-[var(--go-accent-text)]'
              : 'border-[var(--go-line)] bg-[var(--go-surface-1)]/65 text-[var(--go-text-3)]',
        ].join(' ')}
        title={t('game.capturesTitle', { count: captures })}
      >
        {captures > 0
          ? t('game.capturesPlus', { count: captures })
          : t('game.capturesZero')}
      </span>
    </div>
  );
};
