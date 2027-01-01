import { notePwaUpdate } from '../platform/diagnostics';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  type BeforeInstallPromptEvent,
  isRunningStandalone,
  type NavigatorWithPwa,
  supportsWebInstallApi,
} from '../pwa/pwaCore';

export type InstallOutcome = 'installed' | 'canceled' | 'unsupported' | 'error';

export interface PwaState {
  isStandalone: boolean;
  isOffline: boolean;
  canInstall: boolean;
  installing: boolean;
  updateAvailable: boolean;
  updateDismissed: boolean;
  installApp: () => Promise<InstallOutcome>;
  applyUpdate: () => void;
  dismissUpdate: () => void;
}

const UPDATE_CHECK_INTERVAL_MS = 10 * 60 * 1000;

export function usePwa(): PwaState {
  const [isStandalone, setIsStandalone] = useState<boolean>(() => isRunningStandalone());
  const [isOffline, setIsOffline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? !navigator.onLine : false,
  );
  const [hasDeferredPrompt, setHasDeferredPrompt] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [updateDismissed, setUpdateDismissed] = useState(false);

  const supportsWebInstall = useRef<boolean>(supportsWebInstallApi()).current;
  const deferredPromptRef = useRef<BeforeInstallPromptEvent | null>(null);
  const installingRef = useRef(false);
  const waitingWorkerRef = useRef<ServiceWorker | null>(null);
  const reloadingRef = useRef(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    const handleBeforeInstall = (event: Event) => {
      event.preventDefault();
      deferredPromptRef.current = event as BeforeInstallPromptEvent;
      setHasDeferredPrompt(true);
    };

    const handleAppInstalled = () => {
      deferredPromptRef.current = null;
      setHasDeferredPrompt(false);
      setIsStandalone(true);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleAppInstalled);

    const mqStandalone = window.matchMedia('(display-mode: standalone)');
    const mqWco = window.matchMedia('(display-mode: window-controls-overlay)');
    const syncStandalone = () => setIsStandalone(isRunningStandalone(window));
    mqStandalone.addEventListener('change', syncStandalone);
    mqWco.addEventListener('change', syncStandalone);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleAppInstalled);
      mqStandalone.removeEventListener('change', syncStandalone);
      mqWco.removeEventListener('change', syncStandalone);
    };
  }, []);

  useEffect(() => {
    if (!import.meta.env.PROD || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
      return;
    }

    let disposed = false;
    let hadController = Boolean(navigator.serviceWorker.controller);
    let lastCheckedAt = Date.now();
    let registrationRef: ServiceWorkerRegistration | null = null;
    let activeInstallingWorker: ServiceWorker | null = null;
    let onInstallingStateChange: (() => void) | null = null;

    const triggerReload = () => {
      if (reloadingRef.current) return;
      reloadingRef.current = true;
      notePwaUpdate();
      window.location.reload();
    };

    const handleControllerChange = () => {
      // 首次安装时由无 controller 变为有 controller，不打断用户当前会话
      if (!hadController) {
        hadController = true;
        return;
      }
      waitingWorkerRef.current = null;
      triggerReload();
    };

    navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange);

    const notifyWaiting = (worker: ServiceWorker | null) => {
      if (!worker || disposed) return;
      waitingWorkerRef.current = worker;
      setUpdateAvailable(true);
      setUpdateDismissed(false);
    };

    const handleUpdateFound = () => {
      const installingWorker = registrationRef?.installing ?? null;
      if (!installingWorker) return;
      if (activeInstallingWorker && onInstallingStateChange) {
        activeInstallingWorker.removeEventListener('statechange', onInstallingStateChange);
      }
      activeInstallingWorker = installingWorker;
      if (installingWorker.state === 'installed' && navigator.serviceWorker.controller) {
        notifyWaiting(installingWorker);
        return;
      }
      onInstallingStateChange = () => {
        if (installingWorker.state === 'installed' && navigator.serviceWorker.controller) {
          notifyWaiting(installingWorker);
        }
      };
      installingWorker.addEventListener('statechange', onInstallingStateChange);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible' || !registrationRef) return;
      const now = Date.now();
      if (now - lastCheckedAt < UPDATE_CHECK_INTERVAL_MS) return;
      lastCheckedAt = now;
      void registrationRef.update().catch(() => {
        // 离线或弱网时静默忽略更新检查错误
      });
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);

    void navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((registration) => {
        if (disposed) return;
        registrationRef = registration;
        registration.addEventListener('updatefound', handleUpdateFound);
        if (registration.waiting) {
          notifyWaiting(registration.waiting);
        } else if (registration.installing) {
          handleUpdateFound();
        }
      })
      .catch((err: unknown) => {
        console.warn('[pwa] Service Worker 注册失败:', err);
      });

    return () => {
      disposed = true;
      navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (registrationRef) {
        registrationRef.removeEventListener('updatefound', handleUpdateFound);
      }
      if (activeInstallingWorker && onInstallingStateChange) {
        activeInstallingWorker.removeEventListener('statechange', onInstallingStateChange);
      }
    };
  }, []);

  const installApp = useCallback(async (): Promise<InstallOutcome> => {
    if (installingRef.current) return 'canceled';
    installingRef.current = true;
    setInstalling(true);

    try {
      const nav = navigator as NavigatorWithPwa;
      if (supportsWebInstall && typeof nav.install === 'function') {
        // 必须在点击事件内直接同步调用以保留用户激活上下文
        await nav.install();
        setIsStandalone(true);
        return 'installed';
      }

      const promptEvent = deferredPromptRef.current;
      if (!promptEvent) return 'unsupported';

      // beforeinstallprompt 为一次性事件，await 前立即清空引用
      deferredPromptRef.current = null;
      setHasDeferredPrompt(false);
      await promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      if (outcome === 'accepted') {
        setIsStandalone(true);
        return 'installed';
      }
      return 'canceled';
    } catch (error: unknown) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return 'canceled';
      }
      console.error('[pwa] 安装失败:', error);
      return 'error';
    } finally {
      installingRef.current = false;
      setInstalling(false);
    }
  }, [supportsWebInstall]);

  const applyUpdate = useCallback(() => {
    const waiting = waitingWorkerRef.current;
    if (waiting && waiting.state !== 'activated' && waiting.state !== 'redundant') {
      waiting.postMessage({ type: 'SKIP_WAITING' });
      return;
    }
    if (!reloadingRef.current) {
      reloadingRef.current = true;
      notePwaUpdate();
      window.location.reload();
    }
  }, []);

  const dismissUpdate = useCallback(() => {
    setUpdateDismissed(true);
  }, []);

  const canInstall = !isStandalone && (supportsWebInstall || hasDeferredPrompt);

  return {
    isStandalone,
    isOffline,
    canInstall,
    installing,
    updateAvailable,
    updateDismissed,
    installApp,
    applyUpdate,
    dismissUpdate,
  };
}
