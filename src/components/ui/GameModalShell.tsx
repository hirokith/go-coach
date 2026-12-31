/**
 * 东方雕花游戏器物原语库（GameModalShell）
 *
 * 确立全站统一的东方棋境视觉母题，彻底取代后台管理式弹窗与原生表单控件：
 * - `<CornerFiligree />`：四角古铜回纹榫卯 SVG 角饰（弹窗、战牌、秘籍卡、战报牌共用）
 * - `<GameModalShell />`：双层描金乌木漆匣弹窗壳（朱砂小印副标 + 宋刻匾额头 + 金丝渐隐纹 + 弹性开匣动效）
 * - `<GameSwitch />`：凹槽深檀立体拨杆开关（取代原生 `<input type="checkbox">`）
 * - `<GameTokenPicker />`：镶金棋牌令牌阵（取代原生 `<select>`）
 */
import React, { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { playUiTick } from '../../core/gameSound';
import { IconButton, TouchTarget } from './TouchControls';

export const CornerFiligree: React.FC<{ className?: string }> = ({ className = '' }) => (
  <div aria-hidden="true" className={`pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit] ${className}`}>
    {(
      [
        'top-1 left-1',
        'top-1 right-1 -scale-x-100',
        'bottom-1 left-1 -scale-y-100',
        'right-1 bottom-1 -scale-100',
      ] as const
    ).map((pos) => (
      <svg
        key={pos}
        viewBox="0 0 14 14"
        className={`absolute h-2.5 w-2.5 text-[var(--go-accent)] opacity-35 ${pos}`}
        fill="none"
      >
        <path d="M1 10V2C1 1.45 1.45 1 2 1H10" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
      </svg>
    ))}
  </div>
);

export interface GameModalShellProps {
  open: boolean;
  onClose: () => void;
  title: string;
  badgeZh?: string;
  icon?: React.ReactNode;
  maxWidthClass?: string;
  asForm?: boolean;
  onSubmit?: (e: React.FormEvent) => void;
  ariaLabel?: string;
  children: React.ReactNode;
}

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export const GameModalShell: React.FC<GameModalShellProps> = ({
  open,
  onClose,
  title,
  badgeZh,
  icon,
  maxWidthClass = 'max-w-md',
  asForm = false,
  onSubmit,
  ariaLabel,
  children,
}) => {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const dialogRef = useRef<HTMLDivElement & HTMLFormElement>(null);

  useEffect(() => {
    if (!open) return;
    playUiTick('open');
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialogEl = dialogRef.current;
    if (dialogEl && !dialogEl.contains(document.activeElement)) {
      const firstFocusable = dialogEl.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
      (firstFocusable ?? dialogEl).focus();
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCloseRef.current();
        return;
      }
      if (e.key === 'Tab' && dialogRef.current) {
        const focusables = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
        ).filter((el) => el.offsetParent !== null || el === document.activeElement);
        if (focusables.length === 0) {
          e.preventDefault();
          dialogRef.current.focus();
          return;
        }
        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        if (e.shiftKey) {
          if (document.activeElement === first || !dialogRef.current.contains(document.activeElement)) {
            e.preventDefault();
            last.focus();
          }
        } else if (
          document.activeElement === last ||
          !dialogRef.current.contains(document.activeElement)
        ) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (previouslyFocused && previouslyFocused.isConnected) {
        previouslyFocused.focus();
      }
    };
  }, [open]);

  const { t, i18n } = useTranslation();
  const isLatinLocale = (i18n.resolvedLanguage ?? i18n.language ?? '').startsWith('en');

  if (!open) return null;

  const headerNode = (
    <div className="relative flex shrink-0 items-center justify-between gap-3 px-6 pt-5 pb-3.5">
      <div className="flex min-w-0 items-center gap-2.5">
        {badgeZh && (
          <span
            className={[
              'go-seal shrink-0 px-2 py-0.5 text-xs font-bold',
              isLatinLocale ? 'tracking-wider uppercase' : '',
            ].join(' ')}
          >
            {badgeZh}
          </span>
        )}
        <div className="flex min-w-0 items-center gap-1.5">
          {icon && <span className="shrink-0 text-[var(--go-accent)]">{icon}</span>}
          <h3 className="go-font-display truncate text-lg font-bold tracking-wider text-[var(--go-text-1)]">
            {title}
          </h3>
        </div>
      </div>

      <IconButton
        size="md"
        onClick={onClose}
        aria-label={t('common.closeDialog')}
        className="-mr-1.5 rounded-md text-[var(--go-text-3)] hover:text-[var(--go-text-1)]"
      >
        <X className="h-4 w-4" />
      </IconButton>

      {/* 底部渐隐金丝分隔纹 */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute right-6 bottom-0 left-6 h-px"
        style={{
          background:
            'linear-gradient(90deg, transparent 0%, var(--go-accent-border) 28%, var(--go-accent-border) 72%, transparent 100%)',
        }}
      />
    </div>
  );

  const panelClass = `go-lacquer-frame go-modal-unfold relative flex max-h-[calc(100dvh-2rem)] w-full ${maxWidthClass} flex-col overflow-hidden rounded-lg`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--go-scrim)] p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      {asForm ? (
        <form
          ref={dialogRef}
          tabIndex={-1}
          onSubmit={onSubmit}
          onClick={(e) => e.stopPropagation()}
          role="dialog"
          aria-modal="true"
          aria-label={ariaLabel ?? title}
          className={panelClass}
        >
          <CornerFiligree />
          {headerNode}
          {children}
        </form>
      ) : (
        <div
          ref={dialogRef}
          tabIndex={-1}
          onClick={(e) => e.stopPropagation()}
          role="dialog"
          aria-modal="true"
          aria-label={ariaLabel ?? title}
          className={panelClass}
        >
          <CornerFiligree />
          {headerNode}
          {children}
        </div>
      )}
    </div>
  );
};

export interface GameSwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  description?: string;
}

export const GameSwitch: React.FC<GameSwitchProps> = ({
  checked,
  onChange,
  label,
  description,
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    onClick={() => {
      playUiTick('switch');
      onChange(!checked);
    }}
    className="relative flex min-h-10 w-full items-center justify-between gap-3 rounded-md border border-[var(--go-line)] bg-[var(--go-surface-2)]/65 px-3 py-2 text-left transition hover:border-[var(--go-accent-border)]"
  >
    <TouchTarget axis="vertical" />
    <div className="min-w-0 flex-1">
      <div className="go-font-display text-sm font-semibold text-[var(--go-text-1)]">{label}</div>
      {description && (
        <div className="mt-0.5 truncate text-xs text-[var(--go-text-3)]">{description}</div>
      )}
    </div>
    <span
      aria-hidden="true"
      className={[
        'relative flex h-6 w-11 shrink-0 items-center rounded-full border p-0.5 transition-all duration-200',
        checked
          ? 'border-[var(--go-accent-border)] bg-[linear-gradient(180deg,rgba(255,176,72,0.42),rgba(180,92,16,0.48))] shadow-[inset_0_1px_4px_rgba(0,0,0,0.45),0_0_12px_-3px_rgba(255,168,72,0.6)]'
          : 'border-[var(--go-line-strong)] bg-black/35 shadow-[inset_0_2px_4px_rgba(0,0,0,0.55)]',
      ].join(' ')}
    >
      <span
        className={[
          'grid h-4.5 w-4.5 place-items-center rounded-full shadow-[0_2px_4px_rgba(0,0,0,0.55)] transition-transform duration-200',
          checked
            ? 'translate-x-5 bg-[linear-gradient(180deg,#ffe0a3_0%,#ff9e36_100%)]'
            : 'translate-x-0 bg-[linear-gradient(180deg,#a8a29e_0%,#57534e_100%)]',
        ].join(' ')}
      >
        <span
          className={[
            'h-1.5 w-1.5 rounded-full',
            checked ? 'bg-amber-950/70' : 'bg-stone-900/50',
          ].join(' ')}
        />
      </span>
    </span>
  </button>
);

export interface GameTokenOption<T extends string | number> {
  value: T;
  label: string;
  sublabel?: string;
}

export interface GameTokenPickerProps<T extends string | number> {
  options: ReadonlyArray<GameTokenOption<T>>;
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  columnsClass?: string;
}

export function GameTokenPicker<T extends string | number>({
  options,
  value,
  onChange,
  ariaLabel,
  columnsClass = 'grid-cols-5',
}: GameTokenPickerProps<T>) {
  return (
    <div role="radiogroup" aria-label={ariaLabel} className={`grid gap-1.5 ${columnsClass}`}>
      {options.map((opt) => {
        const selected = opt.value === value;
        return (
          <button
            key={String(opt.value)}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => {
              playUiTick('switch');
              onChange(opt.value);
            }}
            className={[
              'go-font-display relative flex min-h-8 flex-col items-center justify-center rounded-lg border px-1.5 py-1 text-center transition-all duration-150',
              selected
                ? 'border-[var(--go-accent-border)] bg-[linear-gradient(180deg,rgba(255,190,94,0.3),rgba(180,92,16,0.22))] font-bold text-[var(--go-accent-text)] shadow-[0_2px_0_rgba(120,56,10,0.65),0_0_12px_-4px_rgba(255,168,72,0.5)]'
                : 'border-[var(--go-line)] bg-[var(--go-surface-2)]/70 font-medium text-[var(--go-text-2)] shadow-[0_2px_0_rgba(0,0,0,0.3)] hover:border-[var(--go-accent-border)] hover:text-[var(--go-text-1)] active:translate-y-[1px]',
            ].join(' ')}
          >
            <TouchTarget axis="vertical" />
            <span className="text-xs leading-tight whitespace-nowrap">{opt.label}</span>
            {opt.sublabel && (
              <span className="mt-0.5 text-xs leading-tight opacity-80">{opt.sublabel}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
