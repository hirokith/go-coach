/**
 * 管理员问题反馈列表、详情、按需私有截图加载与状态流转 Hook
 *
 * 并发与身份安全保障：
 * - 列表请求（含筛选切换与加载更多）均携带递增序号与 AbortController，旧响应/旧错误/旧加载态绝不覆盖新状态；
 * - 切换筛选或刷新时立即重置分页游标，避免加载更多误拼旧筛选游标；
 * - 账号退出或失去管理员权限时，递增 authEpoch 并立即取消在途清单、详情及截图请求。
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

  const shotUrlRef = useRef<string | null>(null);
  const authEpochRef = useRef(0);
  const listReqSeqRef = useRef(0);
  const listAbortRef = useRef<AbortController | null>(null);
  const detailReqSeqRef = useRef(0);
  const detailAbortRef = useRef<AbortController | null>(null);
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
      listAbortRef.current?.abort();
      listAbortRef.current = null;
      detailAbortRef.current?.abort();
      detailAbortRef.current = null;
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
    listAbortRef.current?.abort();
    listAbortRef.current = null;
    detailAbortRef.current?.abort();
    detailAbortRef.current = null;

    if (!userId || !isAdmin) {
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
    }
  }, [userId, isAdmin, setManagedScreenshotUrl]);

  const loadList = useCallback(
    async (opts?: { status?: FeedbackFilterStatus; reset?: boolean }) => {
      if (!userId || !isAdmin) return;
      const targetStatus = opts?.status ?? statusFilter;
      const reset = opts?.reset ?? true;
      const authEpoch = authEpochRef.current;
      const reqSeq = ++listReqSeqRef.current;

      listAbortRef.current?.abort();
      const abortController = new AbortController();
      listAbortRef.current = abortController;

      if (opts?.status) setStatusFilter(targetStatus);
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
    [isAdmin, nextCursor, statusFilter, userId],
  );

  const loadMore = useCallback(async () => {
    if (!hasMore || !nextCursor || listLoading) return;
    await loadList({ status: statusFilter, reset: false });
  }, [hasMore, listLoading, loadList, nextCursor, statusFilter]);

  const openDetail = useCallback(
    async (id: string) => {
      if (!userId || !isAdmin) return;
      const authEpoch = authEpochRef.current;
      const reqSeq = ++detailReqSeqRef.current;
      detailAbortRef.current?.abort();
      const abortController = new AbortController();
      detailAbortRef.current = abortController;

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
        setDetail(data.report);
        setDetailLoading(false);

        if (data.report.hasScreenshot) {
          setScreenshotState('loading');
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
    setSelectedId(null);
    setDetail(null);
    setDetailError(null);
    setDetailLoading(false);
    setManagedScreenshotUrl(null);
    setScreenshotState('idle');
  }, [setManagedScreenshotUrl]);

  const updateStatus = useCallback(
    async (id: string, status: FeedbackStatus) => {
      if (!userId || !isAdmin || updatingStatus) return;
      const authEpoch = authEpochRef.current;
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
        });
        if (authEpoch !== authEpochRef.current) return;
        if (!res.ok) {
          throw new Error(
            await readApiError(
              res,
              i18n.getFixedT(getActiveLocale())('adminFeedback.statusUpdateFail'),
            ),
          );
        }
        const data = (await res.json()) as UpdateFeedbackStatusResponse;
        if (authEpoch !== authEpochRef.current) return;
        setDetail((prev) =>
          prev && prev.id === id ? { ...prev, status: data.status, updatedAt: data.updatedAt } : prev,
        );
        setItems((prev) => {
          const matched = prev.find((item) => item.id === id);
          if (matched && matched.status !== data.status) {
            setCounts((cur) => ({
              ...cur,
              [matched.status]: Math.max(0, cur[matched.status] - 1),
              [data.status]: cur[data.status] + 1,
            }));
          }
          const updated = prev.map((item) =>
            item.id === id ? { ...item, status: data.status, updatedAt: data.updatedAt } : item,
          );
          return statusFilter === 'all'
            ? updated
            : updated.filter((item) => item.status === statusFilter);
        });
      } catch (err) {
        if (authEpoch !== authEpochRef.current) return;
        setDetailError(
          err instanceof Error
            ? err.message
            : i18n.getFixedT(getActiveLocale())('adminFeedback.statusUpdateFail'),
        );
      } finally {
        if (authEpoch === authEpochRef.current) {
          setUpdatingStatus(false);
        }
      }
    },
    [isAdmin, statusFilter, updatingStatus, userId],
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
