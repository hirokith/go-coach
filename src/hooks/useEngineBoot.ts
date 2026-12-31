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
        setEngineError('分级陪练资源尚未就绪，请重新加载');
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
      try {
        showToast(`正在解析并缓存 ${file.name}...`);
        const bytes = new Uint8Array(await file.arrayBuffer());
        const status = await engine.uploadCustomModel(slot, bytes);
        if (isDualEngineBootReady(status)) {
          setEngineReady(status);
          setEngineError(null);
          showToast('模型导入并缓存成功！');
        } else {
          setEngineError(null);
          void startDualEngineBoot(false);
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : '模型解析失败';
        setEngineError(message);
        showToast(message);
      }
    },
    [showToast, startDualEngineBoot],
  );

  const handleEnableHumanNet = useCallback(async () => {
    const engine = engineRef.current;
    if (!engine) return;
    try {
      showToast('正在下载拟真棋风模型…');
      const status = await engine.init({ enableDualNet: true });
      setEngineReady(status);
      showToast(
        status.humanModelName
          ? '拟真棋风模型已启用'
          : '未能加载拟真棋风模型，继续使用标准模式',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : '模型加载失败');
    }
  }, [showToast]);

  const handleClearModelCache = useCallback(
    async (onBeforeReboot?: () => void) => {
      await clearCachedModels();
      onBeforeReboot?.();
      showToast('本地模型缓存已清空，正在重新准备双核引擎');
      void startDualEngineBoot(true);
    },
    [showToast, startDualEngineBoot],
  );

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) {
      setEngineError('当前浏览器暂不支持本地对弈引擎，请更换新版浏览器打开');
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
