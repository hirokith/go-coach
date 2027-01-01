/**
 * KataGo 双核推理引擎生命周期管理 Hook（初始化、进度订阅、自定义模型导入与缓存清理）
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  applyModelProgressToBootState,
  type BootModelSlot,
  createInitialEngineBootProgress,
  type EngineBootProgressState,
  isDualEngineBootReady,
} from '../components/EngineBootGate';
import { type EngineReadyStatus, KataGoClient19 } from '../engine/client';
import { clearCachedModels } from '../engine/modelCache';
import { getActiveLocale, i18n } from '../i18n';

export interface UseEngineBootOptions {
  showToast: (msg: string) => void;
}

export function useEngineBoot({ showToast }: UseEngineBootOptions) {
  const [engineReady, setEngineReady] = useState<EngineReadyStatus | null>(null);
  const [engineError, setEngineError] = useState<string | null>(null);
  const [bootProgress, setBootProgress] = useState<EngineBootProgressState>(() =>
    createInitialEngineBootProgress(),
  );
  const [bootRetrying, setBootRetrying] = useState(false);

  const engineRef = useRef<KataGoClient19 | null>(null);
  if (!engineRef.current && typeof Worker !== 'undefined') {
    engineRef.current = new KataGoClient19();
  }

  const dualEngineReady = isDualEngineBootReady(engineReady);

  const startDualEngineBoot = useCallback(async (resetWorker = false) => {
    const engine = engineRef.current;
    if (!engine) return;
    setBootRetrying(true);
    setEngineError(null);
    if (resetWorker) {
      engine.dispose();
      setEngineReady(null);
      setBootProgress(createInitialEngineBootProgress());
    }
    try {
      const status = await engine.init({ enableDualNet: true });
      if (!isDualEngineBootReady(status)) {
        setEngineReady(null);
        setEngineError(i18n.getFixedT(getActiveLocale())('hookErrors.engineBootHumanNotReady'));
        return;
      }
      setEngineReady(status);
      setEngineError(null);
    } catch (err) {
      setEngineError(err instanceof Error ? err.message : String(err));
    } finally {
      setBootRetrying(false);
    }
  }, []);

  const handleUploadModelFile = useCallback(
    async (slot: BootModelSlot, file: File) => {
      const engine = engineRef.current;
      if (!engine) return;
      const t = i18n.getFixedT(getActiveLocale());
      try {
        showToast(t('hookErrors.toastParsingModel', { name: file.name }));
        const bytes = new Uint8Array(await file.arrayBuffer());
        const status = await engine.uploadCustomModel(slot, bytes);
        if (isDualEngineBootReady(status)) {
          setEngineReady(status);
          setEngineError(null);
          showToast(t('hookErrors.toastModelImported'));
        } else {
          setEngineError(null);
          void startDualEngineBoot(false);
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : t('hookErrors.toastModelParseFail');
        setEngineError(message);
        showToast(message);
      }
    },
    [showToast, startDualEngineBoot],
  );

  const handleEnableHumanNet = useCallback(async () => {
    const engine = engineRef.current;
    if (!engine) return;
    const t = i18n.getFixedT(getActiveLocale());
    try {
      showToast(t('hookErrors.toastDownloadingHuman'));
      const status = await engine.init({ enableDualNet: true });
      setEngineReady(status);
      showToast(
        status.humanModelName
          ? t('hookErrors.toastHumanEnabled')
          : t('hookErrors.toastHumanFallback'),
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('hookErrors.toastModelLoadFail'));
    }
  }, [showToast]);

  const handleClearModelCache = useCallback(
    async (onBeforeReboot?: () => void) => {
      await clearCachedModels();
      onBeforeReboot?.();
      showToast(i18n.getFixedT(getActiveLocale())('hookErrors.toastCacheCleared'));
      void startDualEngineBoot(true);
    },
    [showToast, startDualEngineBoot],
  );

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) {
      setEngineError(i18n.getFixedT(getActiveLocale())('hookErrors.browserUnsupported'));
      return;
    }
    const unsubscribe = engine.onProgress((p) => {
      setBootProgress((prev) => applyModelProgressToBootState(prev, p));
    });
    void startDualEngineBoot(false);
    return () => {
      unsubscribe();
    };
  }, [startDualEngineBoot]);

  return {
    engineRef,
    engineReady,
    engineError,
    bootProgress,
    bootRetrying,
    dualEngineReady,
    startDualEngineBoot,
    handleUploadModelFile,
    handleEnableHumanNet,
    handleClearModelCache,
  };
}
