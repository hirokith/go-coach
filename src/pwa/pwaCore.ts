/**
 * PWA 纯逻辑与类型定义（供 usePwa 与单元测试复用）
 */
export const SHELL_CACHE_PREFIX = 'go-coach-shell-';

export type SwRouteAction =
  | 'bypass'
  | 'navigate'
  | 'cache-first'
  | 'stale-while-revalidate';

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

export function classifySwRequest(
  method: string,
  reqUrl: URL,
  origin: string,
  mode: RequestMode,
): SwRouteAction {
  if (method !== 'GET') return 'bypass';
  if (reqUrl.origin !== origin) return 'bypass';

  const { pathname } = reqUrl;
  if (
    pathname.startsWith('/api/') ||
    pathname.startsWith('/r2-models/') ||
    pathname === '/sw.js'
  ) {
    return 'bypass';
  }
  if (mode === 'navigate') return 'navigate';
  if (
    pathname.startsWith('/assets/') ||
    pathname.startsWith('/tfjs/') ||
    pathname.startsWith('/icons/')
  ) {
    return 'cache-first';
  }
  return 'stale-while-revalidate';
}

export function shouldDeleteCacheKey(
  key: string,
  activeCacheName: string,
  prefix = SHELL_CACHE_PREFIX,
): boolean {
  return key.startsWith(prefix) && key !== activeCacheName;
}
