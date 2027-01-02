/**
 * 问题反馈草稿、按需截屏、手动选图替换、幂等提交、并发防串单与断网保留重试 Hook
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  type FeedbackAppMode,
  type FeedbackCaptureMode,
  type FeedbackContext,
  type FeedbackDevice,
  type FeedbackLocale,
  type FeedbackSubmode,
  type FeedbackTheme,
  type FeedbackView,
  type FeedbackViewport,
  MAX_FEEDBACK_DESCRIPTION_CHARS,
  type SubmitFeedbackResponse,
} from '../../shared/feedback';
import { getActiveLocale, i18n } from '../i18n';
import type { CapturedScreenshot } from '../platform/feedbackCapture';
import { resolveApiUrl } from './useAuth';

export type FeedbackCaptureStatus = 'idle' | 'ready' | 'failed' | 'skipped_sensitive';

export interface SubmittedFeedbackSummary {
  id: string;
  reportCode: string;
}

export interface ResolveFeedbackContextInput {
  source?: 'settings' | 'settlement';
  activeView: 'home' | 'play' | 'review' | 'games' | 'drills' | 'stats';
  moveDepth: number;
  scoringMode: 'confirming' | 'finished' | null;
  scoringOverlayVisible: boolean;
  judgmentOpen: boolean;
  setupActive: boolean;
  drillMode: 'book_drill' | 'live_mistake' | null;
  opponentMode: 'ai' | 'human';
  playGuidanceMode: 'guided' | 'match';
  locale: FeedbackLocale;
  theme: FeedbackTheme;
  appMode: FeedbackAppMode;
  device: FeedbackDevice;
  viewport: FeedbackViewport;
  build: string;
}

/**
 * 纯函数：生成严格闭集的反馈上下文。
 * - 非棋桌页面（大厅、战谱馆、错题集、战绩、设置）手数恒为 0、子模式为 none；
 * - 确认点目态不会误标为已终局结算（settlement / scoring_finished）；
 * - 复盘已完赛棋局仍保持 view='review'，不会误标为 scoring_finished。
 */
export function resolveFeedbackContext(input: ResolveFeedbackContextInput): FeedbackContext {
  const {
    source,
    activeView,
    moveDepth,
    scoringMode,
    scoringOverlayVisible,
    judgmentOpen,
    setupActive,
    drillMode,
    opponentMode,
    playGuidanceMode,
  } = input;

  let view: FeedbackView = activeView;
  let submode: FeedbackSubmode = 'none';
  let move = 0;

  if (source === 'settings') {
    view = 'settings';
    submode = 'none';
    move = 0;
  } else if (source === 'settlement') {
    view = 'settlement';
    submode = 'scoring_finished';
    move = Math.max(0, Math.min(10000, moveDepth));
  } else if (activeView === 'play' || activeView === 'review') {
    move = Math.max(0, Math.min(10000, moveDepth));
    if (activeView === 'review') {
      if (setupActive) submode = 'setup';
      else if (drillMode) submode = drillMode === 'live_mistake' ? 'live_mistake' : 'book_drill';
      else if (judgmentOpen) submode = 'judgment';
      else submode = 'none';
    } else if (scoringMode === 'confirming') {
      submode = 'scoring_confirm';
    } else if (scoringMode === 'finished' && scoringOverlayVisible) {
      submode = 'scoring_finished';
    } else if (judgmentOpen) {
      submode = 'judgment';
    } else if (setupActive) {
      submode = 'setup';
    } else if (drillMode) {
      submode = drillMode === 'live_mistake' ? 'live_mistake' : 'book_drill';
    } else {
      submode =
        opponentMode === 'human'
          ? 'human'
          : playGuidanceMode === 'match'
            ? 'ai_match'
            : 'ai_guided';
    }
  }

  return {
    view,
    submode,
    move,
    locale: input.locale,
    theme: input.theme,
    appMode: input.appMode,
    device: input.device,
    viewport: input.viewport,
    captureMode: 'none',
    build: input.build.slice(0, 24),
  };
}

export interface UseFeedbackResult {
  capturing: boolean;
  replacingImage: boolean;
  captureStatus: FeedbackCaptureStatus;
  screenshot: CapturedScreenshot | null;
  previewUrl: string | null;
  captureMode: FeedbackCaptureMode;
  description: string;
  imageError: string | null;
  context: FeedbackContext | null;
  clientRequestId: string;
  submitting: boolean;
  submitError: string | null;
  submittedReport: SubmittedFeedbackSummary | null;
  openFeedback: (opts: {
    context: FeedbackContext;
    sensitive: boolean;
    isSensitiveNow?: () => boolean;
    isContextStillValid?: () => boolean;
  }) => Promise<boolean>;
  closeFeedback: () => void;
  setDescription: (next: string) => void;
  removeScreenshot: () => void;
  replaceScreenshot: (file: File) => Promise<void>;
  submit: () => Promise<boolean>;
}

function makeUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return '00000000-0000-4000-8000-000000000000'.replace(/[0]/g, () =>
    Math.floor(Math.random() * 16).toString(16),
  );
}

async function readServerError(res: Response, fallback: string): Promise<string> {
  try {
    const data = (await res.json()) as { error?: string };
    if (data?.error) return data.error;
  } catch {
    // ignore malformed error body
  }
  return fallback;
}

export function useFeedback(): UseFeedbackResult {
  const previewUrlRef = useRef<string | null>(null);
  const capturingRef = useRef(false);
  const submittingRef = useRef(false);
  const replacingImageRef = useRef(false);
  const sessionEpochRef = useRef(0);
  const replaceEpochRef = useRef(0);
  const submitAbortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  const [capturing, setCapturing] = useState(false);
  const [replacingImage, setReplacingImage] = useState(false);
  const [captureStatus, setCaptureStatus] = useState<FeedbackCaptureStatus>('idle');
  const [screenshot, setScreenshot] = useState<CapturedScreenshot | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [captureMode, setCaptureMode] = useState<FeedbackCaptureMode>('none');
  const [description, setDescriptionState] = useState('');
  const [imageError, setImageError] = useState<string | null>(null);
  const [context, setContext] = useState<FeedbackContext | null>(null);
  const [clientRequestId, setClientRequestId] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submittedReport, setSubmittedReport] = useState<SubmittedFeedbackSummary | null>(null);

  const replacePreviewUrl = useCallback((next: string | null) => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
    }
    previewUrlRef.current = next;
    setPreviewUrl(next);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      sessionEpochRef.current += 1;
      replaceEpochRef.current += 1;
      capturingRef.current = false;
      submittingRef.current = false;
      replacingImageRef.current = false;
      submitAbortRef.current?.abort();
      submitAbortRef.current = null;
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
    };
  }, []);

  const resetDraft = useCallback(() => {
    submitAbortRef.current?.abort();
    submitAbortRef.current = null;
    submittingRef.current = false;
    replacingImageRef.current = false;
    replaceEpochRef.current += 1;
    replacePreviewUrl(null);
    setScreenshot(null);
    setCaptureMode('none');
    setCaptureStatus('idle');
    setDescriptionState('');
    setImageError(null);
    setContext(null);
    setClientRequestId('');
    setSubmitting(false);
    setReplacingImage(false);
    setSubmitError(null);
    setSubmittedReport(null);
  }, [replacePreviewUrl]);

  const openFeedback = useCallback(
    async (opts: {
      context: FeedbackContext;
      sensitive: boolean;
      isSensitiveNow?: () => boolean;
      isContextStillValid?: () => boolean;
    }): Promise<boolean> => {
      if (capturingRef.current) return false;
      const mySessionEpoch = ++sessionEpochRef.current;
      capturingRef.current = true;
      resetDraft();
      setContext({ ...opts.context, captureMode: 'none' });
      setClientRequestId(makeUuid());

      const isActive = () =>
        mountedRef.current &&
        mySessionEpoch === sessionEpochRef.current &&
        (!opts.isContextStillValid || opts.isContextStillValid());

      if (opts.sensitive || opts.isSensitiveNow?.()) {
        setCaptureStatus('skipped_sensitive');
        capturingRef.current = false;
        return isActive();
      }

      setCapturing(true);
      try {
        const mod = await import('../platform/feedbackCapture');
        if (!isActive()) return false;
        if (opts.isSensitiveNow?.()) {
          setCaptureStatus('skipped_sensitive');
          setContext({ ...opts.context, captureMode: 'none' });
          return true;
        }

        const shot = await mod.captureAppScreenshot();
        if (!isActive()) return false;
        if (opts.isSensitiveNow?.()) {
          // 截屏期间有敏感页打开：丢弃截图，不展示给用户也不上传
          setCaptureStatus('skipped_sensitive');
          setContext({ ...opts.context, captureMode: 'none' });
          return true;
        }

        const url = URL.createObjectURL(shot.blob);
        replacePreviewUrl(url);
        setScreenshot(shot);
        setCaptureMode('auto');
        setCaptureStatus('ready');
        setContext({ ...opts.context, captureMode: 'auto' });
        return true;
      } catch {
        if (!isActive()) return false;
        setCaptureStatus('failed');
        setContext({ ...opts.context, captureMode: 'none' });
        return true;
      } finally {
        if (mountedRef.current && mySessionEpoch === sessionEpochRef.current) {
          setCapturing(false);
          capturingRef.current = false;
        }
      }
    },
    [replacePreviewUrl, resetDraft],
  );

  const closeFeedback = useCallback(() => {
    sessionEpochRef.current += 1;
    capturingRef.current = false;
    setCapturing(false);
    resetDraft();
  }, [resetDraft]);

  const setDescription = useCallback((next: string) => {
    const trimmed =
      Array.from(next).length > MAX_FEEDBACK_DESCRIPTION_CHARS
        ? Array.from(next).slice(0, MAX_FEEDBACK_DESCRIPTION_CHARS).join('')
        : next;
    setDescriptionState(trimmed);
    setSubmitError(null);
  }, []);

  const removeScreenshot = useCallback(() => {
    replaceEpochRef.current += 1;
    replacingImageRef.current = false;
    setReplacingImage(false);
    replacePreviewUrl(null);
    setScreenshot(null);
    setCaptureMode('none');
    setImageError(null);
    setContext((prev) => (prev ? { ...prev, captureMode: 'none' } : prev));
  }, [replacePreviewUrl]);

  const replaceScreenshot = useCallback(
    async (file: File) => {
      const t = i18n.getFixedT(getActiveLocale());
      const mySessionEpoch = sessionEpochRef.current;
      const myReplaceEpoch = ++replaceEpochRef.current;
      replacingImageRef.current = true;
      setReplacingImage(true);
      setImageError(null);
      setSubmitError(null);
      try {
        const mod = await import('../platform/feedbackCapture');
        const compressed = await mod.compressFeedbackImageFile(file);
        if (
          mySessionEpoch !== sessionEpochRef.current ||
          myReplaceEpoch !== replaceEpochRef.current
        ) {
          return;
        }
        const url = URL.createObjectURL(compressed.blob);
        replacePreviewUrl(url);
        setScreenshot(compressed);
        setCaptureMode('manual');
        setCaptureStatus('ready');
        setContext((prev) => (prev ? { ...prev, captureMode: 'manual' } : prev));
      } catch (err) {
        if (
          mySessionEpoch !== sessionEpochRef.current ||
          myReplaceEpoch !== replaceEpochRef.current
        ) {
          return;
        }
        const code = err instanceof Error ? err.message : '';
        if (code === 'feedback_image_format') {
          setImageError(t('feedback.imageErrorFormat'));
        } else if (code === 'feedback_image_file_too_large') {
          setImageError(t('feedback.imageErrorTooLarge'));
        } else {
          setImageError(t('feedback.imageErrorProcess'));
        }
      } finally {
        if (
          mySessionEpoch === sessionEpochRef.current &&
          myReplaceEpoch === replaceEpochRef.current
        ) {
          replacingImageRef.current = false;
          setReplacingImage(false);
        }
      }
    },
    [replacePreviewUrl],
  );

  const submit = useCallback(async (): Promise<boolean> => {
    if (submittingRef.current || replacingImageRef.current || !context || !clientRequestId) {
      return false;
    }
    const t = i18n.getFixedT(getActiveLocale());
    const trimmedDesc = description.trim();
    if (!trimmedDesc && !screenshot) {
      setSubmitError(t('feedback.emptyHint'));
      return false;
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setSubmitError(t('feedback.offlineError'));
      return false;
    }

    const mySessionEpoch = sessionEpochRef.current;
    const abortController = new AbortController();
    submitAbortRef.current?.abort();
    submitAbortRef.current = abortController;
    submittingRef.current = true;
    setSubmitting(true);
    setSubmitError(null);

    try {
      const locale = getActiveLocale();
      const payloadContext: FeedbackContext = {
        ...context,
        captureMode: screenshot ? (captureMode === 'none' ? 'manual' : captureMode) : 'none',
      };

      let res: Response;
      if (screenshot) {
        const form = new FormData();
        form.append('clientRequestId', clientRequestId);
        form.append('description', trimmedDesc);
        form.append('context', JSON.stringify(payloadContext));
        const ext =
          screenshot.contentType === 'image/png'
            ? 'png'
            : screenshot.contentType === 'image/jpeg'
              ? 'jpg'
              : 'webp';
        form.append('screenshot', screenshot.blob, `screenshot.${ext}`);
        res = await fetch(resolveApiUrl('/api/feedback'), {
          method: 'POST',
          credentials: 'omit',
          headers: { 'X-Go-Coach-Locale': locale },
          body: form,
          signal: abortController.signal,
        });
      } else {
        res = await fetch(resolveApiUrl('/api/feedback'), {
          method: 'POST',
          credentials: 'omit',
          headers: {
            'Content-Type': 'application/json',
            'X-Go-Coach-Locale': locale,
          },
          body: JSON.stringify({
            clientRequestId,
            description: trimmedDesc,
            context: payloadContext,
          }),
          signal: abortController.signal,
        });
      }

      if (mySessionEpoch !== sessionEpochRef.current) return false;

      if (!res.ok) {
        const errMsg = await readServerError(res, t('feedback.submitFail'));
        if (mySessionEpoch !== sessionEpochRef.current) return false;
        setSubmitError(errMsg);
        return false;
      }

      const data = (await res.json()) as SubmitFeedbackResponse;
      if (mySessionEpoch !== sessionEpochRef.current) return false;
      setSubmittedReport({ id: data.id, reportCode: data.reportCode });
      return true;
    } catch {
      if (mySessionEpoch !== sessionEpochRef.current || abortController.signal.aborted) {
        return false;
      }
      // 网络中断或异常：保留全部草稿与同一个 clientRequestId，便于安全重试防重复
      setSubmitError(
        typeof navigator !== 'undefined' && navigator.onLine === false
          ? t('feedback.offlineError')
          : t('feedback.submitFail'),
      );
      return false;
    } finally {
      if (mySessionEpoch === sessionEpochRef.current) {
        if (submitAbortRef.current === abortController) {
          submitAbortRef.current = null;
        }
        submittingRef.current = false;
        setSubmitting(false);
      }
    }
  }, [captureMode, clientRequestId, context, description, screenshot]);

  return {
    capturing,
    replacingImage,
    captureStatus,
    screenshot,
    previewUrl,
    captureMode,
    description,
    imageError,
    context,
    clientRequestId,
    submitting,
    submitError,
    submittedReport,
    openFeedback,
    closeFeedback,
    setDescription,
    removeScreenshot,
    replaceScreenshot,
    submit,
  };
}
