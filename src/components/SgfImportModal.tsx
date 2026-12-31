/**
 * 导入棋谱弹窗：粘贴野狐 / 弈客分享链接、SGF 文本，或选择本地 .sgf 文件
 */
import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FileUp, Loader2 } from 'lucide-react';
import { classifyImportInput, fetchFoxSgf, fetchYikeSgf } from '../core/foxwq';
import { GameTree19 } from '../core/sgf';
import { GameModalShell } from './ui/GameModalShell';
import { Button } from './ui/TouchControls';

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
  const { t } = useTranslation();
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

  if (!open) return null;

  /** 先在弹窗内校验，解析失败时把具体原因留在弹窗里，而不是关窗后再弹 toast */
  const importSgf = (sgf: string) => {
    try {
      GameTree19.fromSGF(sgf);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('importSgf.errParse'));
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
      setError(t('importSgf.errUnknown'));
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
              ? t('importSgf.errFox')
              : t('importSgf.errYike'),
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
    <GameModalShell
      open={open}
      onClose={onClose}
      badgeZh={t('importSgf.badge')}
      title={t('importSgf.title')}
      icon={<FileUp className="h-4 w-4" />}
      asForm
      onSubmit={(e) => void handleSubmit(e)}
      ariaLabel={t('importSgf.title')}
    >
      <div className="space-y-3 overflow-y-auto px-6 py-4">
        <label className="block space-y-1.5">
          <span className="go-font-display text-xs font-semibold text-[var(--go-text-2)]">
            {t('importSgf.label')}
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
              placeholder={t('importSgf.placeholder')}
              className="go-input w-full resize-none rounded-xl px-3 py-2 text-sm"
            />
          </label>
          <p className="text-xs text-[var(--go-text-3)]">
            {t('importSgf.hint')}
          </p>

          {error && (
            <div role="alert" className="rounded-lg bg-[var(--go-badge-rose-bg)] px-3 py-2 text-xs text-[var(--go-badge-rose-text)]">
              <p>{error}</p>
              {failedYikeUrl && (
                <a
                  href={failedYikeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-1 inline-block font-medium underline"
                >
                  {t('importSgf.openYikeFallback')}
                </a>
              )}
            </div>
          )}

          <div className="flex items-center justify-between gap-2 border-t border-[var(--go-line)] pt-3.5">
            <Button variant="secondary" size="md" onClick={() => fileInputRef.current?.click()}>
              <FileUp className="h-3.5 w-3.5" />
              {t('importSgf.chooseFile')}
            </Button>
            <Button type="submit" variant="primary" size="md" disabled={!text.trim() || loading}>
              {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {loadingSource === 'yike'
                ? t('importSgf.loadingYike')
                : loadingSource === 'fox'
                  ? t('importSgf.loadingFox')
                  : t('importSgf.submit')}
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
    </GameModalShell>
  );
};
