import React from 'react';

/**
 * Catalyst 风格触屏隐形热区扩展层：
 * 视觉与布局流零占用；在具备粗糙指针（平板/手机触屏，含外接键盘的 iPad）的设备上，
 * 自动将点击命中区域扩展至至少 36×36px (2.25rem)。
 *
 * - `axis="both"`（默认）：双向居中扩展至 36×36px，适用于独立图标或窄小按钮；
 * - `axis="vertical"`：仅纵向扩展至 36px、横向保持 100%，适用于紧挨并排的分段切换或进度条，杜绝相邻横向热区重叠。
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

export type ButtonSize = 'sm' | 'md';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  ref?: React.Ref<HTMLButtonElement>;
}

const BUTTON_VARIANT_CLASS: Record<ButtonVariant, string> = {
  primary: 'bg-[#1c1b1a] font-semibold text-white hover:bg-stone-800 active:bg-stone-950',
  secondary:
    'border border-[#e5dfd4] bg-white font-medium text-stone-700 hover:bg-stone-50 hover:text-stone-900 active:bg-stone-100',
  warm:
    'border border-[#dcd5c9] bg-[#f7f4ee] font-semibold text-stone-900 hover:bg-[#efeae0] active:bg-[#e7e0d3]',
  subtle:
    'bg-stone-100 font-medium text-stone-700 hover:bg-stone-200/80 hover:text-stone-900 active:bg-stone-200',
  ghost:
    'font-medium text-stone-600 hover:bg-stone-100 hover:text-stone-900 active:bg-stone-200/60',
  dark:
    'bg-white/12 font-medium text-stone-100 hover:bg-white/20 active:bg-white/25',
  emerald:
    'bg-emerald-500 font-semibold text-white shadow-xs hover:bg-emerald-400 active:bg-emerald-600',
  amber:
    'bg-amber-500 font-semibold text-stone-950 shadow-xs hover:bg-amber-400 active:bg-amber-500/90',
  danger:
    'border border-rose-200 bg-white font-medium text-rose-600 hover:bg-rose-50 active:bg-rose-100/70',
};

const BUTTON_SIZE_BASE: Record<ButtonSize, { minH: string; px: string; radius: string }> = {
  sm: { minH: 'min-h-9', px: 'px-2.5', radius: 'rounded-lg' },
  md: { minH: 'min-h-10', px: 'px-3.5', radius: 'rounded-xl' },
};

const CUSTOM_PX_RE = /(?:^|\s)p[x]?-\S+/;
const CUSTOM_GAP_RE = /(?:^|\s)gap-\S+/;
const CUSTOM_RADIUS_RE = /(?:^|\s)rounded(?:-\S+)?(?=$|\s)/;
const CUSTOM_FONT_SIZE_RE = /(?:^|\s)text-(?:xs|sm|base|lg|xl|\[\d+(?:\.\d+)?(?:px|rem)\])(?=$|\s)/;

/**
 * 触屏优先通用按钮原语：
 * 全端统一采用不低于 36px (`sm`) / 40px (`md`) 的物理触控高度，不做桌面/触屏双密度切换。
 */
export const Button: React.FC<ButtonProps> = ({
  variant = 'secondary',
  size = 'sm',
  type = 'button',
  className = '',
  children,
  ref,
  ...rest
}) => {
  const sizeSpec = BUTTON_SIZE_BASE[size];
  return (
    <button
      ref={ref}
      type={type}
      className={[
        'inline-flex shrink-0 items-center justify-center whitespace-nowrap touch-manipulation select-none transition active:scale-[0.98] disabled:pointer-events-none disabled:opacity-35',
        sizeSpec.minH,
        CUSTOM_GAP_RE.test(className) ? '' : 'gap-1.5',
        CUSTOM_PX_RE.test(className) ? '' : sizeSpec.px,
        CUSTOM_RADIUS_RE.test(className) ? '' : sizeSpec.radius,
        CUSTOM_FONT_SIZE_RE.test(className) ? '' : 'text-xs',
        BUTTON_VARIANT_CLASS[variant],
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      {...rest}
    >
      {children}
    </button>
  );
};

export type IconButtonTone = 'light' | 'outlined' | 'dark' | 'danger' | 'sky' | 'rose';
export type IconButtonSize = 'sm' | 'md' | 'lg';

export interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  tone?: IconButtonTone;
  /**
   * - `md`（默认）：物理尺寸 36×36px
   * - `lg`：物理尺寸 40×40px
   * - `sm`：视觉紧凑 28×28px，内置 `TouchTarget` 在触屏下自动扩至 36×36px
   */
  size?: IconButtonSize;
  ref?: React.Ref<HTMLButtonElement>;
}

const ICON_TONE_CLASS: Record<IconButtonTone, string> = {
  light: 'text-stone-500 hover:bg-stone-100 hover:text-stone-900 active:bg-stone-200/70',
  outlined:
    'border border-[#e5dfd4] bg-white text-stone-600 hover:bg-stone-50 hover:text-stone-900 active:bg-stone-100',
  dark: 'text-stone-300 hover:bg-white/12 hover:text-white active:bg-white/20',
  danger: 'text-stone-400 hover:bg-rose-50 hover:text-rose-600 active:bg-rose-100/80',
  sky: 'text-sky-700 hover:bg-sky-100 active:bg-sky-200/70',
  rose: 'text-rose-600 hover:bg-rose-100 active:bg-rose-200/70',
};

const ICON_SIZE_BASE: Record<IconButtonSize, { box: string; radius: string }> = {
  sm: { box: 'relative h-7 w-7', radius: 'rounded-lg' },
  md: { box: 'h-9 w-9', radius: 'rounded-lg' },
  lg: { box: 'h-10 w-10', radius: 'rounded-xl' },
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
        'grid shrink-0 place-items-center touch-manipulation select-none transition active:scale-[0.96] disabled:pointer-events-none disabled:opacity-35',
        sizeSpec.box,
        CUSTOM_RADIUS_RE.test(className) ? '' : sizeSpec.radius,
        ICON_TONE_CLASS[tone],
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      {...rest}
    >
      {size === 'sm' && <TouchTarget />}
      {children}
    </button>
  );
};
