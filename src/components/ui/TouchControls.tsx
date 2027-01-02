import React from 'react';
import { playUiTick } from '../../core/gameSound';

/**
 * Catalyst 风格触屏隐形热区扩展层：
 * 视觉与布局流零占用；在具备粗糙指针（平板/手机触屏，含外接键盘的 iPad）的设备上，
 * 自动将点击命中区域扩展至至少 36×36px (2.25rem)。
 *
 * - `axis="both"`（默认）：双向居中扩展至 36×36px，适用于独立图标或窄小按钮；
 * - `axis="vertical"`：仅纵向扩展至 36px、横向保持 100%，适用于紧挨并排的分段切换或紧凑按钮，杜绝相邻横向热区重叠。
 */
export const TouchTarget: React.FC<{ axis?: 'both' | 'vertical' }> = ({ axis = 'both' }) => (
  <span
    aria-hidden="true"
    data-touch-target={axis}
    className={
      axis === 'vertical'
        ? 'pointer-events-auto absolute top-1/2 left-0 hidden h-[max(100%,2.25rem)] w-full -translate-y-1/2 any-pointer-coarse:block'
        : 'pointer-events-auto absolute top-1/2 left-1/2 hidden size-[max(100%,2.25rem)] -translate-x-1/2 -translate-y-1/2 any-pointer-coarse:block'
    }
  />
);

export type ButtonVariant =
  | 'primary'
  | 'secondary'
  | 'warm'
  | 'subtle'
  | 'ghost'
  | 'dark'
  | 'emerald'
  | 'amber'
  | 'danger';

export type ButtonSize = 'xs' | 'sm' | 'md';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  /**
   * 桌面紧凑 / 触屏舒展双密度尺寸：
   * - `xs`：紧凑浮层/Toast 专用，视觉固定 28px，触屏通过隐形 `TouchTarget` 纵向扩至 36px
   * - `sm`（默认）：桌面 32px，触屏自动舒展至 36px
   * - `md`：桌面 36px，触屏自动舒展至 40px
   */
  size?: ButtonSize;
  ref?: React.Ref<HTMLButtonElement>;
}

const BUTTON_VARIANT_CLASS: Record<ButtonVariant, string> = {
  primary: 'go-btn-primary go-font-display font-bold',
  secondary: 'go-btn-secondary go-font-display font-semibold',
  warm: 'go-btn-warm go-font-display font-bold',
  subtle:
    'go-font-display border border-[var(--go-line)] bg-[var(--go-surface-2)] font-medium text-[var(--go-text-2)] hover:border-[var(--go-accent-border)] hover:bg-[var(--go-surface-3)] hover:text-[var(--go-text-1)]',
  ghost:
    'go-font-display font-medium text-[var(--go-text-2)] hover:bg-[var(--go-surface-2)]/80 hover:text-[var(--go-accent-text)]',
  dark:
    'go-font-display border border-white/15 bg-white/10 font-medium text-stone-100 shadow-[0_2px_0_rgba(0,0,0,0.45)] hover:bg-white/18 active:translate-y-[1px]',
  emerald: 'go-btn-emerald go-font-display font-bold',
  amber: 'go-btn-primary go-font-display font-bold',
  danger: 'go-btn-danger go-font-display font-semibold',
};

const TICK_VARIANTS = new Set<ButtonVariant>(['primary', 'warm', 'emerald', 'amber']);

const BUTTON_SIZE_BASE: Record<
  ButtonSize,
  { minH: string; px: string; gap: string; radius: string; touchAxis?: 'vertical' }
> = {
  xs: {
    minH: 'relative min-h-7',
    px: 'px-2.5',
    gap: 'gap-1',
    radius: 'rounded-lg',
    touchAxis: 'vertical',
  },
  sm: {
    minH: 'relative min-h-8 any-pointer-coarse:min-h-9',
    px: 'px-2.5',
    gap: 'gap-1.5',
    radius: 'rounded-lg',
    touchAxis: 'vertical',
  },
  md: {
    minH: 'min-h-9 any-pointer-coarse:min-h-10',
    px: 'px-3.5',
    gap: 'gap-1.5',
    radius: 'rounded-xl',
  },
};

const CUSTOM_DISPLAY_RE =
  /(?:^|\s)(?:hidden|block|inline-block|flex|inline-flex|grid|inline-grid)(?=$|\s)/;
const CUSTOM_PX_RE = /(?:^|\s)p[x]?-\S+/;
const CUSTOM_GAP_RE = /(?:^|\s)gap-\S+/;
const CUSTOM_RADIUS_RE = /(?:^|\s)rounded(?:-\S+)?(?=$|\s)/;
const CUSTOM_FONT_SIZE_RE = /(?:^|\s)text-(?:xs|sm|base|lg|xl|\[\d+(?:\.\d+)?(?:px|rem)\])(?=$|\s)/;

/**
 * 东方器物立体游戏按键原语（保留桌面紧凑密度与触屏 >=36px 热区护栏）
 */
export const Button: React.FC<ButtonProps> = ({
  variant = 'secondary',
  size = 'sm',
  type = 'button',
  className = '',
  onClick,
  children,
  ref,
  ...rest
}) => {
  const sizeSpec = BUTTON_SIZE_BASE[size];
  const handleClick: React.MouseEventHandler<HTMLButtonElement> = (e) => {
    const isAriaDisabled = rest['aria-disabled'] === true || rest['aria-disabled'] === 'true';
    if (!rest.disabled && !isAriaDisabled && TICK_VARIANTS.has(variant)) {
      playUiTick('tap');
    }
    onClick?.(e);
  };
  return (
    <button
      ref={ref}
      type={type}
      onClick={handleClick}
      className={[
        CUSTOM_DISPLAY_RE.test(className) ? '' : 'inline-flex',
        'shrink-0 items-center justify-center whitespace-nowrap touch-manipulation select-none transition-all duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--go-accent-border)] disabled:pointer-events-none disabled:opacity-35',
        sizeSpec.minH,
        CUSTOM_GAP_RE.test(className) ? '' : sizeSpec.gap,
        CUSTOM_PX_RE.test(className) ? '' : sizeSpec.px,
        CUSTOM_RADIUS_RE.test(className) ? '' : sizeSpec.radius,
        CUSTOM_FONT_SIZE_RE.test(className) ? '' : size === 'xs' ? 'text-xs' : 'text-sm',
        BUTTON_VARIANT_CLASS[variant],
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      {...rest}
    >
      {sizeSpec.touchAxis && <TouchTarget axis={sizeSpec.touchAxis} />}
      {children}
    </button>
  );
};

export type IconButtonTone = 'light' | 'outlined' | 'dark' | 'danger' | 'sky' | 'rose';
export type IconButtonSize = 'sm' | 'md' | 'lg';

export interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  tone?: IconButtonTone;
  /**
   * 桌面紧凑 / 触屏舒展双密度图标按钮（与 `Button` 的 `xs` / `sm` / `md` 高度一一对齐）：
   * - `sm`：视觉紧凑 28×28px，内置 `TouchTarget` 在触屏下自动扩至 36×36px
   * - `md`（默认）：桌面 32×32px，触屏自动舒展至 36×36px
   * - `lg`：桌面 36×36px，触屏自动舒展至 40×40px
   */
  size?: IconButtonSize;
  ref?: React.Ref<HTMLButtonElement>;
}

const ICON_TONE_CLASS: Record<IconButtonTone, string> = {
  light:
    'border border-transparent text-[var(--go-text-2)] hover:border-[var(--go-accent-border)] hover:bg-[var(--go-surface-2)]/90 hover:text-[var(--go-accent-text)] active:translate-y-[1px]',
  outlined: 'go-btn-secondary',
  dark: 'border border-white/15 bg-white/8 text-stone-200 hover:bg-white/16 active:translate-y-[1px]',
  danger: 'text-[var(--go-text-3)] hover:bg-rose-500/16 hover:text-rose-400 active:translate-y-[1px]',
  sky: 'text-[var(--go-badge-sky-text)] hover:bg-[var(--go-badge-sky-bg)] active:translate-y-[1px]',
  rose: 'text-rose-400 hover:bg-rose-500/16 active:translate-y-[1px]',
};

const ICON_SIZE_BASE: Record<
  IconButtonSize,
  { box: string; radius: string; withTouchTarget?: boolean }
> = {
  sm: { box: 'relative h-7 w-7', radius: 'rounded-lg', withTouchTarget: true },
  md: {
    box: 'relative h-8 w-8 any-pointer-coarse:h-9 any-pointer-coarse:w-9',
    radius: 'rounded-lg',
    withTouchTarget: true,
  },
  lg: {
    box: 'h-9 w-9 any-pointer-coarse:h-10 any-pointer-coarse:w-10',
    radius: 'rounded-xl',
  },
};

export const IconButton: React.FC<IconButtonProps> = ({
  tone = 'light',
  size = 'md',
  type = 'button',
  className = '',
  children,
  ref,
  ...rest
}) => {
  const sizeSpec = ICON_SIZE_BASE[size];
  return (
    <button
      ref={ref}
      type={type}
      className={[
        CUSTOM_DISPLAY_RE.test(className) ? '' : 'inline-flex',
        'shrink-0 items-center justify-center touch-manipulation select-none transition-all duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--go-accent-border)] disabled:pointer-events-none disabled:opacity-35',
        sizeSpec.box,
        CUSTOM_RADIUS_RE.test(className) ? '' : sizeSpec.radius,
        ICON_TONE_CLASS[tone],
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      {...rest}
    >
      {sizeSpec.withTouchTarget && <TouchTarget />}
      {children}
    </button>
  );
};
