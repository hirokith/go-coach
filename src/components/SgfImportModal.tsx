/**
 * 导入棋谱弹窗：粘贴野狐 / 弈客分享链接、SGF 文本，或选择本地 .sgf 文件
 */
import React, { useEffect, useRef, useState } from 'react';
import { FileUp, Loader2, X } from 'lucide-react';
import { classifyImportInput, fetchFoxSgf, fetchYikeSgf } from '../core/foxwq';
import { GameTree19 } from '../core/sgf';
import { Button, IconButton } from './ui/TouchControls';

export interface SgfImportModalProps {
  open: boolean;
  passcode?: string;
  onClose: () => void;
  onImportSgf: (sgf: string) => void;
}

export const SgfImportModal: React.FC<SgfImportModalProps> = ({
  open,
  passcode,
  onClose,
  onImportSgf,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  /** 每次开关弹窗或发起新请求都会自增，丢弃过期的异步拉取结果 */
  const requestSeqRef = useRef(0);
  const [text, setText] = useState('');
  const [loadingSource, setLoadingSource] = useState<'fox' | 'yike' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [failedYikeUrl, setFailedYikeUrl] = useState<string | null>(null);

  const loading = loadingSource !== null;

  useEffect(() => {
    requestSeqRef.current += 1;
    if (open) {
      setText('');
      setError(null);
      setFailedYikeUrl(null);
      setLoadingSource(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  /** 先在弹窗内校验，解析失败时把具体原因留在弹窗里，而不是关窗后再弹 toast */
  const importSgf = (sgf: string) => {
    try {
      GameTree19.fromSGF(sgf);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'SGF 棋谱解析失败');
      return;
    }
    onImportSgf(sgf);
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const input = classifyImportInput(text);
    if (input.kind === 'unknown') {
      setFailedYikeUrl(null);
      setError('没有识别到野狐 / 弈客分享链接或 SGF 棋谱内容');
      return;
    }
    if (input.kind === 'sgf') {
      setFailedYikeUrl(null);
      importSgf(input.sgf);
      return;
    }

    const seq = ++requestSeqRef.current;
    setLoadingSource(input.kind);
    setError(null);
    setFailedYikeUrl(null);
    try {
      const sgf =
        input.kind === 'fox'
          ? await fetchFoxSgf(input.chessId)
          : await fetchYikeSgf(input.canonicalUrl, { passcode });
      if (seq === requestSeqRef.current) importSgf(sgf);
    } catch (err) {
      if (seq === requestSeqRef.current) {
        if (input.kind === 'yike') setFailedYikeUrl(input.canonicalUrl);
        setError(
          err instanceof Error
            ? err.message
            : input.kind === 'fox'
              ? '野狐棋谱拉取失败'
              : '弈客棋谱提取失败',
        );
      }
    } finally {
      if (seq === requestSeqRef.current) setLoadingSource(null);
    }
  };

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setFailedYikeUrl(null);
    importSgf(await file.text());
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-label="导入棋谱"
      >
        <div className="flex items-center justify-between border-b border-stone-100 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <FileUp className="h-4 w-4 text-stone-800" />
            <h3 className="text-base font-semibold text-stone-900">导入棋谱</h3>
          </div>
          <IconButton size="md" onClick={onClose} aria-label="关闭弹窗">
            <X className="h-5 w-5" />
          </IconButton>
        </div>

        <div className="space-y-3 p-5">
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-stone-500">
              分享链接（野狐 / 弈客）或 SGF 文本
            </span>
            <textarea
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                if (error) setError(null);
                if (failedYikeUrl) setFailedYikeUrl(null);
              }}
              rows={3}
              autoFocus
              placeholder="粘贴野狐或弈客分享链接，或直接粘贴 SGF 棋谱内容"
              className="w-full resize-none rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-sm text-stone-800 focus:border-stone-400 focus:bg-white focus:outline-none"
            />
          </label>
          <p className="text-[11px] text-stone-400">
            支持野狐 App、弈客少儿围棋分享链接，或本地 .sgf 文件
          </p>

          {error && (
            <div role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">
              <p>{error}</p>
              {failedYikeUrl && (
                <a
                  href={failedYikeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-1 inline-block font-medium underline"
                >
                  打开弈客原网页手动点「下载」↗
                </a>
              )}
            </div>
          )}

          <div className="flex items-center justify-between gap-2 border-t border-stone-100 pt-3.5">
            <Button variant="secondary" size="md" onClick={() => fileInputRef.current?.click()}>
              <FileUp className="h-3.5 w-3.5" />
              选择本地文件
            </Button>
            <Button type="submit" variant="primary" size="md" disabled={!text.trim() || loading}>
              {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {loadingSource === 'yike'
                ? '正在提取弈客棋谱…'
                : loadingSource === 'fox'
                  ? '正在拉取棋谱…'
                  : '导入'}
            </Button>
          </div>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".sgf,application/x-go-sgf,text/plain"
          className="hidden"
          onChange={(e) => {
            void handleFile(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </form>
    </div>
  );
};
