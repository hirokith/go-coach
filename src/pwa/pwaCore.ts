/**
 * PWA 运行时探测与安装能力类型定义
 */
export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt(): Promise<void>;
}

export interface NavigatorWithPwa extends Navigator {
  standalone?: boolean;
  install?: (options?: { manifest?: string; manifestId?: string }) => Promise<void>;
}

export function isRunningStandalone(win?: Window): boolean {
  const target = win ?? (typeof window !== 'undefined' ? window : undefined);
  if (!target) return false;

  const nav = target.navigator as NavigatorWithPwa;
  if (nav.standalone === true) return true;

  if (typeof target.matchMedia === 'function') {
    return (
      target.matchMedia('(display-mode: standalone)').matches ||
      target.matchMedia('(display-mode: window-controls-overlay)').matches
    );
  }
  return false;
}

export function supportsWebInstallApi(navCtor?: typeof Navigator): boolean {
  const targetCtor = navCtor ?? (typeof Navigator !== 'undefined' ? Navigator : undefined);
  if (!targetCtor?.prototype) return false;
  return typeof (targetCtor.prototype as NavigatorWithPwa).install === 'function';
}
