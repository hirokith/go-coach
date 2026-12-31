/**
 * 拍照识谱转 SGF 校准台弹窗（支持实体棋盘静态局面 & 印刷带手数棋谱双模式）
 */
import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Camera, Check, Eraser, Image as ImageIcon, Wand2 } from 'lucide-react';
import type { PlayerColor } from '../../shared/types';
import { COLS_19, N, STAR_POINTS_19 } from '../core/board19';
import {
  defaultCornersForImage,
  extractRectifiedPatches19,
  isConvexQuad,
  type QuadCorners,
} from '../kifu-ocr/homography';
import {
  buildStaticPositionSgf19,
  type KifuValidationIssue,
  parseSamePointAnnotations,
  recognizeStoneNumbersWithPaddleOcr,
  validateAndBuildNumberedKifuSgf19,
} from '../kifu-ocr/ocrPipeline';
import { classifyGridPatches19, type DetectedStoneKind } from '../kifu-ocr/stoneClassifier';
import { GameModalShell, GameTokenPicker } from './ui/GameModalShell';
import { Button, TouchTarget } from './ui/TouchControls';

export interface PhotoImportModalProps {
  open: boolean;
  onClose: () => void;
  onImportSgf: (sgf: string, mode: 'position' | 'numbered') => void;
}

type ImportMode = 'position' | 'numbered';
type EditTool = 'black' | 'white' | 'erase' | 'number';

const previewTracks = `repeat(${N}, minmax(0, 1fr))`;

// 棋盘线与按钮共用同一块网格。四周各留半格，让整数坐标落在按钮中心。
const previewGrid = (
  <svg
    aria-hidden="true"
    className="pointer-events-none col-span-full row-span-full h-full w-full"
    viewBox={`-0.5 -0.5 ${N} ${N}`}
  >
    <g stroke="#573812" strokeWidth={0.05} strokeLinecap="square">
      {Array.from({ length: N }, (_, i) => (
        <g key={i}>
          <line x1={0} y1={i} x2={N - 1} y2={i} />
          <line x1={i} y1={0} x2={i} y2={N - 1} />
        </g>
      ))}
    </g>
    {STAR_POINTS_19.map(([x, y]) => (
      <circle key={`${x}-${y}`} cx={x} cy={y} r={0.12} fill="#35220d" />
    ))}
  </svg>
);

export const PhotoImportModal: React.FC<PhotoImportModalProps> = ({
  open,
  onClose,
  onImportSgf,
}) => {
  const { t } = useTranslation();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);

  const [mode, setMode] = useState<ImportMode>('position');
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null);
  const [corners, setCorners] = useState<QuadCorners | null>(null);
  const [draggingCorner, setDraggingCorner] = useState<number | null>(null);

  const [stones, setStones] = useState<DetectedStoneKind[]>(() => new Array(361).fill(null));
  const [moveNumbers, setMoveNumbers] = useState<Map<number, number>>(() => new Map());
  const [captionNotes, setCaptionNotes] = useState('');
  const [nextNumberToAssign, setNextNumberToAssign] = useState(1);
  const [tool, setTool] = useState<EditTool>('black');
  const [nextPlayer, setNextPlayer] = useState<PlayerColor>('black');
  const [statusText, setStatusText] = useState<string | null>(null);
  const [issues, setIssues] = useState<KifuValidationIssue[]>([]);
  const [recognizing, setRecognizing] = useState(false);

  const imageUrlRef = useRef<string | null>(null);
  imageUrlRef.current = imageUrl;
  useEffect(() => {
    return () => {
      if (imageUrlRef.current) {
        URL.revokeObjectURL(imageUrlRef.current);
        imageUrlRef.current = null;
      }
    };
  }, []);

  if (!open) return null;

  const handleFile = (file: File | undefined) => {
    if (!file) return;
    if (imageUrlRef.current) {
      URL.revokeObjectURL(imageUrlRef.current);
    }
    const url = URL.createObjectURL(file);
    imageUrlRef.current = url;
    setImageUrl(url);
    setStatusText(t('photoImport.statusAlign'));
    setIssues([]);
  };

  const handleImageLoaded = (e: React.SyntheticEvent<HTMLImageElement>) => {
    const w = e.currentTarget.naturalWidth;
    const h = e.currentTarget.naturalHeight;
    setNaturalSize({ w, h });
    setCorners(defaultCornersForImage(w, h, 0.08));
  };

  const handleCornerDrag = (idx: number, clientX: number, clientY: number) => {
    const img = imgRef.current;
    if (!img || !naturalSize || !corners) return;
    const rect = img.getBoundingClientRect();
    const nx = Math.max(0, Math.min(naturalSize.w, ((clientX - rect.left) / rect.width) * naturalSize.w));
    const ny = Math.max(0, Math.min(naturalSize.h, ((clientY - rect.top) / rect.height) * naturalSize.h));
    const updated = corners.map((c, i) => (i === idx ? { x: nx, y: ny } : c)) as unknown as QuadCorners;
    if (isConvexQuad(updated)) setCorners(updated);
  };

  const runRecognition = async () => {
    const img = imgRef.current;
    if (!img || !naturalSize || !corners) return;
    setRecognizing(true);
    setStatusText(t('photoImport.statusProcessing'));
    try {
      const canvas = document.createElement('canvas');
      canvas.width = naturalSize.w;
      canvas.height = naturalSize.h;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error(t('photoImport.statusNoCanvas'));
      ctx.drawImage(img, 0, 0);
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);

      const patches = extractRectifiedPatches19(imgData, corners, 40);
      const classified = classifyGridPatches19(patches, 50);
      const nextStones = classified.map((c) => c.stone);
      setStones(nextStones);

      if (mode === 'numbered') {
        const ocrRes = await recognizeStoneNumbersWithPaddleOcr(patches, classified, setStatusText);
        setMoveNumbers(ocrRes.moveNumbers);
        const validation = validateAndBuildNumberedKifuSgf19({
          stones: nextStones,
          moveNumbers: ocrRes.moveNumbers,
          samePointNotes: parseSamePointAnnotations(captionNotes),
        });
        setIssues(validation.issues);
        const countStones = nextStones.filter(Boolean).length;
        setStatusText(
          ocrRes.moveNumbers.size > 0
            ? t('photoImport.statusNumberedOk', {
                stones: countStones,
                nums: ocrRes.moveNumbers.size,
              })
            : t('photoImport.statusNumberedFallback', { stones: countStones }),
        );
      } else {
        const total = nextStones.filter(Boolean).length;
        setStatusText(t('photoImport.statusPositionOk', { stones: total }));
      }
    } catch (err) {
      setStatusText(err instanceof Error ? err.message : t('photoImport.statusFail'));
    } finally {
      setRecognizing(false);
    }
  };

  const handleCellClick = (idx: number) => {
    if (tool === 'number') {
      const prevAssigned = moveNumbers.get(idx);
      const next = new Map(moveNumbers);
      if (prevAssigned === nextNumberToAssign - 1) {
        next.delete(idx);
        setMoveNumbers(next);
        setNextNumberToAssign((n) => Math.max(1, n - 1));
      } else {
        const assigned = nextNumberToAssign;
        next.set(idx, assigned);
        setMoveNumbers(next);
        setStones((sPrev) => {
          const copy = [...sPrev];
          if (!copy[idx]) copy[idx] = assigned % 2 === 1 ? 'black' : 'white';
          return copy;
        });
        setNextNumberToAssign(assigned + 1);
      }
      return;
    }

    setStones((prev) => {
      const copy = [...prev];
      if (tool === 'erase') {
        copy[idx] = null;
      } else {
        copy[idx] = copy[idx] === tool ? null : tool;
      }
      return copy;
    });
  };

  const handleConfirmImport = () => {
    if (mode === 'position') {
      const sgf = buildStaticPositionSgf19({
        stones,
        nextPlayer,
        title: t('photoImport.staticTitle'),
      });
      onImportSgf(sgf, 'position');
      onClose();
      return;
    }

    const res = validateAndBuildNumberedKifuSgf19({
      stones,
      moveNumbers,
      samePointNotes: parseSamePointAnnotations(captionNotes),
      title: t('photoImport.numberedTitle'),
    });
    onImportSgf(res.sgf, 'numbered');
    onClose();
  };

  return (
    <GameModalShell
      open={open}
      onClose={onClose}
      badgeZh={t('photoImport.badge')}
      title={t('photoImport.title')}
      icon={<Camera className="h-4 w-4" />}
      maxWidthClass="max-w-5xl"
      ariaLabel={t('photoImport.title')}
    >
      {/* 模式切换 */}
      <div className="shrink-0 px-6 pt-3">
        <div className="max-w-xs">
          <GameTokenPicker
            ariaLabel={t('photoImport.modeAria')}
            columnsClass="grid-cols-2"
            value={mode}
            onChange={setMode}
            options={[
              { value: 'position', label: t('photoImport.modePosition') },
              { value: 'numbered', label: t('photoImport.modeNumbered') },
            ]}
          />
        </div>
      </div>

      {/* 主体双栏 */}
      <div className="grid flex-1 grid-cols-1 gap-4 overflow-y-auto px-6 py-4 lg:grid-cols-2">
          {/* 左：照片与四角对齐 */}
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <Button variant="secondary" size="md" onClick={() => cameraInputRef.current?.click()}>
                <Camera className="h-4 w-4" /> {t('photoImport.takePhoto')}
              </Button>
              <Button variant="secondary" size="md" onClick={() => fileInputRef.current?.click()}>
                <ImageIcon className="h-4 w-4" /> {t('photoImport.pickImage')}
              </Button>
              <Button
                variant="primary"
                size="md"
                disabled={!imageUrl || recognizing}
                onClick={() => void runRecognition()}
                className="ml-auto"
              >
                <Wand2 className="h-4 w-4" />
                {recognizing ? t('photoImport.recognizing') : t('photoImport.autoRecognize')}
              </Button>
              <input
                ref={cameraInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => handleFile(e.target.files?.[0])}
              />
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => handleFile(e.target.files?.[0])}
              />
            </div>

            <div className="go-subcard relative flex min-h-[280px] items-center justify-center overflow-hidden rounded-xl">
              {imageUrl ? (
                <div
                  className="relative inline-block"
                  onPointerMove={(e) => {
                    if (draggingCorner !== null) handleCornerDrag(draggingCorner, e.clientX, e.clientY);
                  }}
                  onPointerUp={(e) => {
                    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
                      e.currentTarget.releasePointerCapture(e.pointerId);
                    }
                    setDraggingCorner(null);
                  }}
                  onPointerCancel={() => setDraggingCorner(null)}
                >
                  <img
                    ref={imgRef}
                    src={imageUrl}
                    alt={t('photoImport.imgAlt')}
                    onLoad={handleImageLoaded}
                    className="max-h-[46vh] w-auto object-contain select-none"
                  />
                  {corners && naturalSize && (
                    <svg
                      viewBox={`0 0 ${naturalSize.w} ${naturalSize.h}`}
                      className="pointer-events-none absolute inset-0 h-full w-full"
                    >
                      <polygon
                        points={corners.map((c) => `${c.x},${c.y}`).join(' ')}
                        fill="rgba(14,165,233,0.14)"
                        stroke="#0284c7"
                        strokeWidth={Math.max(2, naturalSize.w * 0.004)}
                      />
                    </svg>
                  )}
                  {corners &&
                    naturalSize &&
                    corners.map((c, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onPointerDown={(e) => {
                          e.preventDefault();
                          e.currentTarget.setPointerCapture?.(e.pointerId);
                          setDraggingCorner(idx);
                        }}
                        onPointerUp={(e) => {
                          if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
                            e.currentTarget.releasePointerCapture(e.pointerId);
                          }
                          setDraggingCorner(null);
                        }}
                        style={{
                          left: `${(c.x / naturalSize.w) * 100}%`,
                          top: `${(c.y / naturalSize.h) * 100}%`,
                          touchAction: 'none',
                        }}
                        className="absolute grid h-9 w-9 -translate-x-1/2 -translate-y-1/2 place-items-center"
                        aria-label={t('photoImport.cornerAria', { n: idx + 1 })}
                      >
                        <span className="h-4 w-4 rounded-full border-2 border-white bg-sky-500 shadow-md" />
                      </button>
                    ))}
                </div>
              ) : (
                <p className="text-xs text-[var(--go-text-3)]">{t('photoImport.uploadHint')}</p>
              )}
            </div>

            {mode === 'numbered' && (
              <div className="space-y-1">
                <label className="text-xs font-medium text-[var(--go-text-2)]">
                  {t('photoImport.captionLabel')}
                </label>
                <input
                  type="text"
                  value={captionNotes}
                  onChange={(e) => setCaptionNotes(e.target.value)}
                  placeholder={t('photoImport.captionPlaceholder')}
                  className="go-input w-full rounded-lg px-3 py-1.5 text-xs"
                />
              </div>
            )}

            {statusText && <p className="text-xs text-[var(--go-text-2)]">{statusText}</p>}
          </div>

          {/* 右：19×19 校对棋盘 */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                variant={tool === 'black' ? 'primary' : 'subtle'}
                size="sm"
                onClick={() => setTool('black')}
              >
                <span className="h-3 w-3 rounded-full bg-black ring-1 ring-white/40" /> {t('photoImport.addBlack')}
              </Button>
              <Button
                variant={tool === 'white' ? 'primary' : 'subtle'}
                size="sm"
                onClick={() => setTool('white')}
              >
                <span className="h-3 w-3 rounded-full bg-white ring-1 ring-stone-400" /> {t('photoImport.addWhite')}
              </Button>
              <Button
                variant={tool === 'erase' ? 'primary' : 'subtle'}
                size="sm"
                onClick={() => setTool('erase')}
              >
                <Eraser className="h-3.5 w-3.5" /> {t('photoImport.erase')}
              </Button>
              {mode === 'numbered' ? (
                <div className="ml-auto flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setTool('number')}
                    className={[
                      'inline-flex min-h-9 items-center rounded-lg px-2.5 text-xs font-medium transition',
                      tool === 'number'
                        ? 'bg-sky-500 text-white'
                        : 'bg-[var(--go-surface-2)] text-[var(--go-text-2)] hover:text-[var(--go-text-1)]',
                    ].join(' ')}
                  >
                    {t('photoImport.markNumber', { n: nextNumberToAssign })}
                  </button>
                  <input
                    type="number"
                    min={1}
                    max={361}
                    value={nextNumberToAssign}
                    onChange={(e) => setNextNumberToAssign(Math.max(1, Number(e.target.value) || 1))}
                    className="go-input h-9 w-14 rounded-lg px-2 text-xs"
                  />
                </div>
              ) : (
                <div className="go-segmented ml-auto inline-flex min-h-9 items-center rounded-xl p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setNextPlayer('black')}
                    className={`relative inline-flex min-h-8 items-center rounded-lg px-2.5 ${nextPlayer === 'black' ? 'go-segmented-active font-semibold' : 'text-[var(--go-text-2)]'}`}
                  >
                    <TouchTarget axis="vertical" />
                    {t('photoImport.blackToPlay')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setNextPlayer('white')}
                    className={`relative inline-flex min-h-8 items-center rounded-lg px-2.5 ${nextPlayer === 'white' ? 'go-segmented-active font-semibold' : 'text-[var(--go-text-2)]'}`}
                  >
                    <TouchTarget axis="vertical" />
                    {t('photoImport.whiteToPlay')}
                  </button>
                </div>
              )}
            </div>

            <div
              className="grid aspect-square w-full max-w-[420px] rounded-xl border border-amber-900/25 bg-[#dcb36c] p-1.5"
              style={{ gridTemplateColumns: previewTracks, gridTemplateRows: previewTracks }}
            >
              {previewGrid}
              {stones.map((st, idx) => {
                const mvNum = moveNumbers.get(idx);
                const gx = idx % N;
                const gy = Math.floor(idx / N);
                return (
                  <button
                    key={idx}
                    type="button"
                    data-board-cell="true"
                    onClick={() => handleCellClick(idx)}
                    title={`${COLS_19[gx]}${N - gy}`}
                    style={{ gridColumn: gx + 1, gridRow: gy + 1 }}
                    className="relative hover:bg-amber-200/40"
                  >
                    {st && (
                      <span
                        className={[
                          'absolute inset-[6%] grid place-items-center rounded-full text-[9px] font-bold shadow-2xs',
                          st === 'black'
                            ? 'bg-stone-900 text-white'
                            : 'bg-white text-stone-900 ring-1 ring-stone-400',
                        ].join(' ')}
                      >
                        {mvNum ?? ''}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {issues.length > 0 && (
              <div className="max-h-24 space-y-1 overflow-y-auto rounded-lg bg-amber-50 p-2.5 text-xs text-amber-800">
                {issues.slice(0, 4).map((iss, i) => (
                  <div key={i}>• {iss.messageZh}</div>
                ))}
              </div>
            )}
          </div>
        </div>

      {/* 底部确认栏 */}
      <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--go-line)] px-6 py-3.5">
        <Button variant="secondary" size="md" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button variant="emerald" size="md" onClick={handleConfirmImport}>
          <Check className="h-4 w-4" /> {t('photoImport.confirmImport')}
        </Button>
      </div>
    </GameModalShell>
  );
};
