/**
 * 触屏/桌面友好的 256×256 正圆头像裁剪与上传编辑器
 *
 * - 支持选择 JPEG / PNG / WebP 本地图片；
 * - 使用 pointer capture 支持 iPad / 手机手指拖拽平移 + 缩放滑杆；
 * - Canvas 导出 256×256 WebP（不支持时回退 PNG），天然去除 EXIF 元数据并控制在 512KB 以内；
 * - 支持一键恢复默认近藤光头像，上传失败保留原头像。
 */
import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RotateCcw, Upload, ZoomIn } from 'lucide-react';
import { HIKARU_CHARACTER } from '../core/characters';
import { Button } from './ui/TouchControls';

export interface AvatarCropEditorProps {
  currentAvatarUrl: string | null;
  hasCustomAvatar: boolean;
  onUpload: (blob: Blob) => Promise<void>;
  onReset: () => Promise<void>;
  disabled?: boolean;
}

const PREVIEW_SIZE = 160;
const EXPORT_SIZE = 256;

export const AvatarCropEditor: React.FC<AvatarCropEditorProps> = ({
  currentAvatarUrl,
  hasCustomAvatar,
  onUpload,
  onReset,
  disabled = false,
}) => {
  const { t } = useTranslation();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(
    null,
  );
  const objectUrlRef = useRef<string | null>(null);

  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const revokeSourceUrl = useCallback(() => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      revokeSourceUrl();
    };
  }, [revokeSourceUrl]);

  const clearDraft = useCallback(() => {
    revokeSourceUrl();
    setSourceUrl(null);
    setNaturalSize(null);
    setZoom(1);
    setOffset({ x: 0, y: 0 });
    imgRef.current = null;
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  }, [revokeSourceUrl]);

  const clampOffset = useCallback(
    (nextX: number, nextY: number, z: number, dims: { w: number; h: number } | null) => {
      if (!dims || dims.w <= 0 || dims.h <= 0) return { x: 0, y: 0 };
      const baseScale = Math.max(PREVIEW_SIZE / dims.w, PREVIEW_SIZE / dims.h);
      const drawW = dims.w * baseScale * z;
      const drawH = dims.h * baseScale * z;
      const maxX = Math.max(0, (drawW - PREVIEW_SIZE) / 2);
      const maxY = Math.max(0, (drawH - PREVIEW_SIZE) / 2);
      return {
        x: Math.max(-maxX, Math.min(maxX, nextX)),
        y: Math.max(-maxY, Math.min(maxY, nextY)),
      };
    },
    [],
  );

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setError(t('avatar.errFormat'));
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError(t('avatar.errTooLarge'));
      return;
    }
    revokeSourceUrl();
    const url = URL.createObjectURL(file);
    objectUrlRef.current = url;
    const img = new Image();
    img.onload = () => {
      imgRef.current = img;
      setNaturalSize({ w: img.naturalWidth, h: img.naturalHeight });
      setZoom(1);
      setOffset({ x: 0, y: 0 });
      setSourceUrl(url);
    };
    img.onerror = () => {
      revokeSourceUrl();
      setError(t('avatar.errReadFail'));
    };
    img.src = url;
  };

  const handleZoomChange = (nextZoom: number) => {
    setZoom(nextZoom);
    setOffset((prev) => clampOffset(prev.x, prev.y, nextZoom, naturalSize));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!sourceUrl || !naturalSize) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: offset.x,
      origY: offset.y,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || !naturalSize) return;
    const next = clampOffset(
      drag.origX + (e.clientX - drag.startX),
      drag.origY + (e.clientY - drag.startY),
      zoom,
      naturalSize,
    );
    setOffset(next);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current) {
      e.currentTarget.releasePointerCapture?.(e.pointerId);
      dragRef.current = null;
    }
  };

  const handleSaveCrop = async () => {
    const img = imgRef.current;
    if (!img || !naturalSize) return;
    setError(null);
    setBusy(true);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = EXPORT_SIZE;
      canvas.height = EXPORT_SIZE;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error(t('avatar.errNoCanvas'));

      const baseScale = Math.max(EXPORT_SIZE / naturalSize.w, EXPORT_SIZE / naturalSize.h);
      const drawW = naturalSize.w * baseScale * zoom;
      const drawH = naturalSize.h * baseScale * zoom;
      const ratio = EXPORT_SIZE / PREVIEW_SIZE;
      const dx = (EXPORT_SIZE - drawW) / 2 + offset.x * ratio;
      const dy = (EXPORT_SIZE - drawH) / 2 + offset.y * ratio;

      ctx.clearRect(0, 0, EXPORT_SIZE, EXPORT_SIZE);
      ctx.drawImage(img, dx, dy, drawW, drawH);

      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => {
            if (b) {
              resolve(b);
              return;
            }
            canvas.toBlob(
              (fallback) => {
                if (fallback) resolve(fallback);
                else reject(new Error(t('avatar.errExportFail')));
              },
              'image/png',
            );
          },
          'image/webp',
          0.9,
        );
      });

      await onUpload(blob);
      clearDraft();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('avatar.errSaveFail'));
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async () => {
    setError(null);
    setBusy(true);
    try {
      await onReset();
      clearDraft();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('avatar.errResetFail'));
    } finally {
      setBusy(false);
    }
  };

  const baseScale = naturalSize
    ? Math.max(PREVIEW_SIZE / naturalSize.w, PREVIEW_SIZE / naturalSize.h)
    : 1;
  const previewDrawW = naturalSize ? naturalSize.w * baseScale * zoom : PREVIEW_SIZE;
  const previewDrawH = naturalSize ? naturalSize.h * baseScale * zoom : PREVIEW_SIZE;

  const displayedFallback = currentAvatarUrl || HIKARU_CHARACTER.avatarUrl;

  return (
    <div className="space-y-3">
      <div className="flex flex-col items-center gap-3 sm:flex-row sm:items-start">
        <div
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          className={[
            'relative h-40 w-40 shrink-0 overflow-hidden rounded-full border-2 border-[var(--go-accent-border)]/70 bg-[var(--go-surface-2)] shadow-[0_6px_18px_-8px_rgba(0,0,0,0.55)]',
            sourceUrl ? 'cursor-grab touch-none active:cursor-grabbing' : '',
          ].join(' ')}
          role="group"
          aria-label={t('avatar.cropAria')}
        >
          {sourceUrl && naturalSize ? (
            <img
              src={sourceUrl}
              alt={t('avatar.previewAlt')}
              draggable={false}
              className="pointer-events-none absolute top-1/2 left-1/2 max-w-none select-none"
              style={{
                width: `${previewDrawW}px`,
                height: `${previewDrawH}px`,
                transform: `translate(calc(-50% + ${offset.x}px), calc(-50% + ${offset.y}px))`,
              }}
            />
          ) : (
            <img
              src={displayedFallback}
              alt={t('avatar.currentAlt')}
              draggable={false}
              className="h-full w-full object-cover object-top select-none"
            />
          )}
        </div>

        <div className="flex w-full flex-1 flex-col gap-2.5">
          <div className="text-xs text-[var(--go-text-2)]">
            {sourceUrl ? t('avatar.dragHint') : t('avatar.uploadHint')}
          </div>

          {sourceUrl && (
            <label className="flex items-center gap-2 text-xs text-[var(--go-text-2)]">
              <ZoomIn className="h-3.5 w-3.5 text-[var(--go-accent)]" />
              <span>{t('avatar.zoomLabel')}</span>
              <input
                type="range"
                min={1}
                max={3}
                step={0.05}
                value={zoom}
                onChange={(e) => handleZoomChange(Number(e.target.value))}
                aria-label={t('avatar.zoomAria')}
                className="flex-1 accent-[var(--go-accent)]"
              />
              <span className="w-10 text-right tabular-nums">{zoom.toFixed(1)}x</span>
            </label>
          )}

          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={disabled || busy}
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload className="h-3.5 w-3.5" />
              <span>{sourceUrl ? t('avatar.changeBtn') : t('avatar.uploadBtn')}</span>
            </Button>

            {sourceUrl && (
              <>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={disabled || busy}
                  onClick={() => void handleSaveCrop()}
                >
                  <span>{busy ? t('avatar.savingBtn') : t('avatar.saveBtn')}</span>
                </Button>
                <Button variant="ghost" size="sm" disabled={busy} onClick={clearDraft}>
                  <span>{t('avatar.cancelBtn')}</span>
                </Button>
              </>
            )}

            {hasCustomAvatar && !sourceUrl && (
              <Button
                variant="ghost"
                size="sm"
                disabled={disabled || busy}
                onClick={() => void handleReset()}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>{t('avatar.resetBtn')}</span>
              </Button>
            )}
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={handleFileChange}
          />

          {error && (
            <p role="alert" className="text-xs text-[var(--go-badge-rose-text)]">
              {error}
            </p>
          )}
        </div>
      </div>
    </div>
  );
};
