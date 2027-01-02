/**
 * 管理员问题反馈列表、详情、按需私有截图加载与状态流转 Hook
 *
 * 并发与身份安全保障：
 * - 列表请求（含筛选切换与加载更多）均携带递增序号与 AbortController，旧响应/旧错误/旧加载态绝不覆盖新状态；
 * - 切换筛选或刷新时立即重置分页游标，避免加载更多误拼旧筛选游标；
 * - 任何身份键（userId:isAdmin，含管理员 A → 管理员 B 切换或登出）变化时，递增 authEpoch 并立即取消在途清单、详情、状态变更与截图请求，清空前账号数据；
 * - 状态变更使用独立顶层更新（杜绝 StrictMode 嵌套 setCounts 双重增减），并在离开详情或切换筛选后防迟到回写；
 * - 截图加载网络失败独立捕获并退出 loading 状态，保留已读取的工单元数据。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AdminFeedbackDetail,
  AdminFeedbackDetailResponse,
  AdminFeedbackListItem,
  AdminFeedbackListResponse,
  FeedbackStatus,
  FeedbackStatusCounts,
  UpdateFeedbackStatusResponse,
} from '../../shared/feedback';
import { getActiveLocale, i18n } from '../i18n';
import { resolveApiUrl } from './useAuth';

export type FeedbackFilterStatus = 'all' | FeedbackStatus;
export type FeedbackScreenshotLoadState = 'idle' | 'loading' | 'ready' | 'missing' | 'error';

export interface UseAdminFeedbackResult {
  items: AdminFeedbackListItem[];
  counts: FeedbackStatusCounts;
  statusFilter: FeedbackFilterStatus;
  hasMore: boolean;
  listLoading: boolean;
  listError: string | null;
  selectedId: string | null;
  detail: AdminFeedbackDetail | null;
  detailLoading: boolean;
  detailError: string | null;
  screenshotUrl: string | null;
  screenshotState: FeedbackScreenshotLoadState;
  updatingStatus: boolean;
  loadList: (opts?: { status?: FeedbackFilterStatus; reset?: boolean }) => Promise<void>;
  loadMore: () => Promise<void>;
  openDetail: (id: string) => Promise<void>;
  closeDetail: () => void;
  updateStatus: (id: string, status: FeedbackStatus) => Promise<void>;
}

const EMPTY_COUNTS: FeedbackStatusCounts = { all: 0, open: 0, in_progress: 0, resolved: 0 };

function formatPreview(description: string): string {
  const collapsed = description.replace(/\s+/g, ' ').trim();
  const chars = Array.from(collapsed);
  if (chars.length <= 140) return collapsed;
  return `${chars.slice(0, 140).join('')}…`;
}

function detailToListItem(report: AdminFeedbackDetail): AdminFeedbackListItem {
  return {
    id: report.id,
    reportCode: report.reportCode,
    status: report.status,
    descriptionPreview: formatPreview(report.description),
    view: report.context.view,
    submode: report.context.submode,
    moveNum: report.context.move,
    locale: report.context.locale,
    device: report.context.device,
    appMode: report.context.appMode,
    buildVersion: report.context.build,
    captureMode: report.context.captureMode,
    hasScreenshot: report.hasScreenshot,
    screenshotBytes: report.screenshotBytes,
    createdAt: report.createdAt,
    updatedAt: report.updatedAt,
  };
}

async function readApiError(res: Response, fallback: string): Promise<string> {
  try {
    const data = (await res.json()) as { error?: string };
    if (data?.error) return data.error;
  } catch {
    // ignore
  }
  return fallback;
}

export function useAdminFeedback(userId: string | null, isAdmin: boolean): UseAdminFeedbackResult {
  const [items, setItems] = useState<AdminFeedbackListItem[]>([]);
  const [counts, setCounts] = useState<FeedbackStatusCounts>(EMPTY_COUNTS);
  const [statusFilter, setStatusFilter] = useState<FeedbackFilterStatus>('all');
  const [hasMore, setHasMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<AdminFeedbackDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [screenshotUrl, setScreenshotUrl] = useState<string | null>(null);
  const [screenshotState, setScreenshotState] = useState<FeedbackScreenshotLoadState>('idle');
  const [updatingStatus, setUpdatingStatus] = useState(false);

  const itemsRef = useRef(items);
  itemsRef.current = items;
  const detailRef = useRef(detail);
  detailRef.current = detail;
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;
  const statusFilterRef = useRef(statusFilter);
  statusFilterRef.current = statusFilter;
  const updatingStatusRef = useRef(false);

  const shotUrlRef = useRef<string | null>(null);
  const authEpochRef = useRef(0);
  const listReqSeqRef = useRef(0);
  const listAbortRef = useRef<AbortController | null>(null);
  const detailReqSeqRef = useRef(0);
  const detailAbortRef = useRef<AbortController | null>(null);
  const statusUpdateSeqRef = useRef(0);
  const statusAbortRef = useRef<AbortController | null>(null);
  const prevIdentityRef = useRef<string>(`${userId ?? ''}:${isAdmin ? '1' : '0'}`);

  const setManagedScreenshotUrl = useCallback((next: string | null) => {
    if (shotUrlRef.current) {
      URL.revokeObjectURL(shotUrlRef.current);
    }
    shotUrlRef.current = next;
    setScreenshotUrl(next);
  }, []);

  useEffect(() => {
    return () => {
      authEpochRef.current += 1;
      listReqSeqRef.current += 1;
      detailReqSeqRef.current += 1;
      statusUpdateSeqRef.current += 1;
      listAbortRef.current?.abort();
      listAbortRef.current = null;
      detailAbortRef.current?.abort();
      detailAbortRef.current = null;
      statusAbortRef.current?.abort();
      statusAbortRef.current = null;
      updatingStatusRef.current = false;
      if (shotUrlRef.current) {
        URL.revokeObjectURL(shotUrlRef.current);
        shotUrlRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const identityKey = `${userId ?? ''}:${isAdmin ? '1' : '0'}`;
    if (prevIdentityRef.current === identityKey) return;
    prevIdentityRef.current = identityKey;

    authEpochRef.current += 1;
    listReqSeqRef.current += 1;
    detailReqSeqRef.current += 1;
    statusUpdateSeqRef.current += 1;
    listAbortRef.current?.abort();
    listAbortRef.current = null;
    detailAbortRef.current?.abort();
    detailAbortRef.current = null;
    statusAbortRef.current?.abort();
    statusAbortRef.current = null;
    updatingStatusRef.current = false;

    // 无论登出、降权还是从管理员 A 切换至管理员 B，都必须立即清空前一身份的清单/详情/图片/状态
    setItems([]);
    setCounts(EMPTY_COUNTS);
    setStatusFilter('all');
    setHasMore(false);
    setNextCursor(null);
    setListLoading(false);
    setListError(null);
    setSelectedId(null);
    setDetail(null);
    setDetailLoading(false);
    setDetailError(null);
    setManagedScreenshotUrl(null);
    setScreenshotState('idle');
    setUpdatingStatus(false);
  }, [userId, isAdmin, setManagedScreenshotUrl]);

  const loadList = useCallback(
    async (opts?: { status?: FeedbackFilterStatus; reset?: boolean }) => {
      if (!userId || !isAdmin) return;
      const targetStatus = opts?.status ?? statusFilterRef.current;
      const reset = opts?.reset ?? true;
      const authEpoch = authEpochRef.current;
      const reqSeq = ++listReqSeqRef.current;

      listAbortRef.current?.abort();
      const abortController = new AbortController();
      listAbortRef.current = abortController;

      if (opts?.status) {
        statusFilterRef.current = targetStatus;
        setStatusFilter(targetStatus);
      }
      if (reset) {
        setHasMore(false);
        setNextCursor(null);
      }
      setListLoading(true);
      setListError(null);

      try {
        const params = new URLSearchParams({ status: targetStatus, limit: '20' });
        if (!reset && nextCursor) params.set('cursor', nextCursor);
        const res = await fetch(resolveApiUrl(`/api/admin/feedback?${params.toString()}`), {
          method: 'GET',
          credentials: 'include',
          headers: { 'X-Go-Coach-Locale': getActiveLocale() },
          signal: abortController.signal,
        });
        if (reqSeq !== listReqSeqRef.current || authEpoch !== authEpochRef.current) return;
        if (!res.ok) {
          throw new Error(
            await readApiError(res, i18n.getFixedT(getActiveLocale())('adminFeedback.loadFail')),
          );
        }
        const data = (await res.json()) as AdminFeedbackListResponse;
        if (reqSeq !== listReqSeqRef.current || authEpoch !== authEpochRef.current) return;
        setItems((prev) => {
          if (reset) return data.items;
          const seen = new Set(prev.map((item) => item.id));
          return [...prev, ...data.items.filter((item) => !seen.has(item.id))];
        });
        setHasMore(data.hasMore);
        setNextCursor(data.nextCursor);
        setCounts(data.counts);
      } catch (err) {
        if (
          reqSeq !== listReqSeqRef.current ||
          authEpoch !== authEpochRef.current ||
          abortController.signal.aborted
        ) {
          return;
        }
        setListError(
          err instanceof Error
            ? err.message
            : i18n.getFixedT(getActiveLocale())('adminFeedback.loadFail'),
        );
      } finally {
        if (reqSeq === listReqSeqRef.current && authEpoch === authEpochRef.current) {
          if (listAbortRef.current === abortController) {
            listAbortRef.current = null;
          }
          setListLoading(false);
        }
      }
    },
    [isAdmin, nextCursor, userId],
  );

  const loadMore = useCallback(async () => {
    if (!hasMore || !nextCursor || listLoading) return;
    await loadList({ status: statusFilterRef.current, reset: false });
  }, [hasMore, listLoading, loadList, nextCursor]);

  const openDetail = useCallback(
    async (id: string) => {
      if (!userId || !isAdmin) return;
      const authEpoch = authEpochRef.current;
      const reqSeq = ++detailReqSeqRef.current;
      detailAbortRef.current?.abort();
      const abortController = new AbortController();
      detailAbortRef.current = abortController;

      selectedIdRef.current = id;
      detailRef.current = null;
      setSelectedId(id);
      setDetail(null);
      setDetailError(null);
      setDetailLoading(true);
      setManagedScreenshotUrl(null);
      setScreenshotState('idle');

      try {
        const res = await fetch(resolveApiUrl(`/api/admin/feedback/${encodeURIComponent(id)}`), {
          method: 'GET',
          credentials: 'include',
          headers: { 'X-Go-Coach-Locale': getActiveLocale() },
          signal: abortController.signal,
        });
        if (reqSeq !== detailReqSeqRef.current || authEpoch !== authEpochRef.current) return;
        if (!res.ok) {
          throw new Error(
            await readApiError(res, i18n.getFixedT(getActiveLocale())('adminFeedback.loadFail')),
          );
        }
        const data = (await res.json()) as AdminFeedbackDetailResponse;
        if (reqSeq !== detailReqSeqRef.current || authEpoch !== authEpochRef.current) return;
        detailRef.current = data.report;
        setDetail(data.report);
        setDetailLoading(false);

        if (data.report.hasScreenshot) {
          setScreenshotState('loading');
          try {
            const imgRes = await fetch(
              resolveApiUrl(`/api/admin/feedback/${encodeURIComponent(id)}/screenshot`),
              {
                method: 'GET',
                credentials: 'include',
                headers: { 'X-Go-Coach-Locale': getActiveLocale() },
                signal: abortController.signal,
              },
            );
            if (reqSeq !== detailReqSeqRef.current || authEpoch !== authEpochRef.current) return;
            if (imgRes.status === 404) {
              setScreenshotState('missing');
              return;
            }
            if (!imgRes.ok) {
              setScreenshotState('error');
              return;
            }
            const blob = await imgRes.blob();
            if (reqSeq !== detailReqSeqRef.current || authEpoch !== authEpochRef.current) return;
            setManagedScreenshotUrl(URL.createObjectURL(blob));
            setScreenshotState('ready');
          } catch {
            if (
              reqSeq !== detailReqSeqRef.current ||
              authEpoch !== authEpochRef.current ||
              abortController.signal.aborted
            ) {
              return;
            }
            // 图片请求网络失败时必须退出 loading 状态，保留已读取的工单详情
            setScreenshotState('error');
          }
        } else if (data.report.screenshotCleaned) {
          setScreenshotState('missing');
        }
      } catch (err) {
        if (
          reqSeq !== detailReqSeqRef.current ||
          authEpoch !== authEpochRef.current ||
          abortController.signal.aborted
        ) {
          return;
        }
        setDetailError(
          err instanceof Error
            ? err.message
            : i18n.getFixedT(getActiveLocale())('adminFeedback.loadFail'),
        );
        setDetailLoading(false);
      } finally {
        if (
          reqSeq === detailReqSeqRef.current &&
          authEpoch === authEpochRef.current &&
          detailAbortRef.current === abortController
        ) {
          detailAbortRef.current = null;
        }
      }
    },
    [isAdmin, setManagedScreenshotUrl, userId],
  );

  const closeDetail = useCallback(() => {
    detailReqSeqRef.current += 1;
    detailAbortRef.current?.abort();
    detailAbortRef.current = null;
    selectedIdRef.current = null;
    detailRef.current = null;
    setSelectedId(null);
    setDetail(null);
    setDetailError(null);
    setDetailLoading(false);
    setManagedScreenshotUrl(null);
    setScreenshotState('idle');
  }, [setManagedScreenshotUrl]);

  const updateStatus = useCallback(
    async (id: string, status: FeedbackStatus) => {
      if (!userId || !isAdmin || updatingStatusRef.current) return;
      const authEpoch = authEpochRef.current;
      const updateSeq = ++statusUpdateSeqRef.current;
      const capturedListSeq = listReqSeqRef.current;
      const capturedDetailSeq = detailReqSeqRef.current;

      const abortController = new AbortController();
      statusAbortRef.current?.abort();
      statusAbortRef.current = abortController;
      updatingStatusRef.current = true;
      setUpdatingStatus(true);
      setDetailError(null);

      try {
        const res = await fetch(resolveApiUrl(`/api/admin/feedback/${encodeURIComponent(id)}`), {
          method: 'PATCH',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Go-Coach-Locale': getActiveLocale(),
          },
          body: JSON.stringify({ status }),
          signal: abortController.signal,
        });
        if (authEpoch !== authEpochRef.current || updateSeq !== statusUpdateSeqRef.current) return;
        if (!res.ok) {
          throw new Error(
            await readApiError(
              res,
              i18n.getFixedT(getActiveLocale())('adminFeedback.statusUpdateFail'),
            ),
          );
        }
        const data = (await res.json()) as UpdateFeedbackStatusResponse;
        if (authEpoch !== authEpochRef.current || updateSeq !== statusUpdateSeqRef.current) return;

        // 优先从详情读取真实原状态（即使该条已因前次状态流转从当前筛选列表中移除）
        const activeDetail = detailRef.current?.id === id ? detailRef.current : null;
        const prevStatus =
          activeDetail?.status ?? itemsRef.current.find((item) => item.id === id)?.status;

        const isSameDetailView =
          detailReqSeqRef.current === capturedDetailSeq && selectedIdRef.current === id;
        const isSameListView = listReqSeqRef.current === capturedListSeq;

        if (isSameDetailView) {
          const nextDetail = activeDetail
            ? { ...activeDetail, status: data.status, updatedAt: data.updatedAt }
            : null;
          if (nextDetail) {
            detailRef.current = nextDetail;
          }
          setDetail((prev) =>
            prev && prev.id === id ? { ...prev, status: data.status, updatedAt: data.updatedAt } : prev,
          );
        }

        if (isSameListView && prevStatus && prevStatus !== data.status) {
          setCounts((cur) => ({
            ...cur,
            [prevStatus]: Math.max(0, cur[prevStatus] - 1),
            [data.status]: cur[data.status] + 1,
          }));
        }

        if (isSameListView) {
          const currentFilter = statusFilterRef.current;
          setItems((prev) => {
            if (currentFilter !== 'all' && data.status !== currentFilter) {
              return prev.filter((item) => item.id !== id);
            }
            if (prev.some((item) => item.id === id)) {
              return prev.map((item) =>
                item.id === id ? { ...item, status: data.status, updatedAt: data.updatedAt } : item,
              );
            }
            if (activeDetail) {
              const restored = detailToListItem({
                ...activeDetail,
                status: data.status,
                updatedAt: data.updatedAt,
              });
              return [...prev, restored].sort(
                (a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id),
              );
            }
            return prev;
          });
        }
      } catch (err) {
        if (
          authEpoch !== authEpochRef.current ||
          updateSeq !== statusUpdateSeqRef.current ||
          abortController.signal.aborted
        ) {
          return;
        }
        if (detailReqSeqRef.current === capturedDetailSeq && selectedIdRef.current === id) {
          setDetailError(
            err instanceof Error
              ? err.message
              : i18n.getFixedT(getActiveLocale())('adminFeedback.statusUpdateFail'),
          );
        }
      } finally {
        if (authEpoch === authEpochRef.current && updateSeq === statusUpdateSeqRef.current) {
          if (statusAbortRef.current === abortController) {
            statusAbortRef.current = null;
          }
          updatingStatusRef.current = false;
          setUpdatingStatus(false);
        }
      }
    },
    [isAdmin, userId],
  );

  return {
    items,
    counts,
    statusFilter,
    hasMore,
    listLoading,
    listError,
    selectedId,
    detail,
    detailLoading,
    detailError,
    screenshotUrl,
    screenshotState,
    updatingStatus,
    loadList,
    loadMore,
    openDetail,
    closeDetail,
    updateStatus,
  };
}
