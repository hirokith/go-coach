/**
 * 拍照识谱转 SGF 校准台弹窗（支持实体棋盘静态局面 & 印刷带手数棋谱双模式）
 */
import React, { useRef, useState } from 'react';
import { Camera, Check, Eraser, Image as ImageIcon, Wand2, X } from 'lucide-react';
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
import { Button, IconButton, TouchTarget } from './ui/TouchControls';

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

  if (!open) return null;

  const handleFile = (file: File | undefined) => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    setImageUrl(url);
    setStatusText('请将四个蓝点拖到棋盘最外圈四个角点，再点击“自动识别”');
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
    setStatusText('正在进行透视矫正与 361 交叉点分析...');
    try {
      const canvas = document.createElement('canvas');
      canvas.width = naturalSize.w;
      canvas.height = naturalSize.h;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('浏览器不支持 Canvas 图像读取');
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
            ? `已识别 ${countStones} 颗棋子、${ocrRes.moveNumbers.size} 个手数，请核对右侧预览后导入`
            : `已识别 ${countStones} 颗黑白棋子；可切到“标手数”工具顺次点选棋子标注手数后导入`,
        );
      } else {
        const total = nextStones.filter(Boolean).length;
        setStatusText(`已自动识别 ${total} 颗棋子，点击右侧小棋盘可随时增删修正`);
      }
    } catch (err) {
      setStatusText(err instanceof Error ? err.message : '识别失败');
    } finally {
      setRecognizing(false);
    }
  };

  const handleCellClick = (idx: number) => {
    if (tool === 'number') {
      setMoveNumbers((prev) => {
        const next = new Map(prev);
        if (next.get(idx) === nextNumberToAssign - 1) {
          next.delete(idx);
          setNextNumberToAssign((n) => Math.max(1, n - 1));
        } else {
          next.set(idx, nextNumberToAssign);
          setStones((sPrev) => {
            const copy = [...sPrev];
            if (!copy[idx]) copy[idx] = nextNumberToAssign % 2 === 1 ? 'black' : 'white';
            return copy;
          });
          setNextNumberToAssign((n) => n + 1);
        }
        return next;
      });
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
        title: '实拍导入局面',
      });
      onImportSgf(sgf, 'position');
      onClose();
      return;
    }

    const res = validateAndBuildNumberedKifuSgf19({
      stones,
      moveNumbers,
      samePointNotes: parseSamePointAnnotations(captionNotes),
      title: '书本拍谱复盘',
    });
    onImportSgf(res.sgf, 'numbered');
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 backdrop-blur-xs">
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        {/* 头部 */}
        <div className="flex items-center justify-between border-b border-stone-100 px-5 py-3">
          <div className="flex items-center gap-3">
            <h3 className="text-base font-semibold text-stone-900">拍照导入棋谱</h3>
            <div className="inline-flex min-h-9 items-center rounded-xl bg-stone-100 p-0.5 text-xs font-medium">
              <button
                type="button"
                onClick={() => setMode('position')}
                className={[
                  'relative inline-flex min-h-8 items-center rounded-lg px-2.5 transition',
                  mode === 'position' ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-500',
                ].join(' ')}
              >
                <TouchTarget axis="vertical" />
                棋盘摆子局面
              </button>
              <button
                type="button"
                onClick={() => setMode('numbered')}
                className={[
                  'relative inline-flex min-h-8 items-center rounded-lg px-2.5 transition',
                  mode === 'numbered' ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-500',
                ].join(' ')}
              >
                <TouchTarget axis="vertical" />
                书本带手数棋谱
              </button>
            </div>
          </div>

          <IconButton size="md" onClick={onClose} aria-label="关闭弹窗">
            <X className="h-5 w-5" />
          </IconButton>
        </div>

        {/* 主体双栏 */}
        <div className="grid flex-1 grid-cols-1 gap-4 overflow-y-auto p-5 lg:grid-cols-2">
          {/* 左：照片与四角对齐 */}
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => cameraInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3.5 py-2 text-xs font-semibold text-stone-800 hover:bg-stone-50"
              >
                <Camera className="h-4 w-4" /> 拍照
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3.5 py-2 text-xs font-semibold text-stone-800 hover:bg-stone-50"
              >
                <ImageIcon className="h-4 w-4" /> 选择相册图片
              </button>
              <button
                type="button"
                disabled={!imageUrl || recognizing}
                onClick={() => void runRecognition()}
                className="ml-auto inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-4 py-2 text-xs font-semibold text-white hover:bg-stone-800 disabled:opacity-40"
              >
                <Wand2 className="h-4 w-4" />
                {recognizing ? '识别中...' : '自动识别'}
              </button>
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

            <div className="relative flex min-h-[280px] items-center justify-center overflow-hidden rounded-xl border border-stone-200 bg-stone-950/5">
              {imageUrl ? (
                <div
                  className="relative inline-block"
                  onPointerMove={(e) => {
                    if (draggingCorner !== null) handleCornerDrag(draggingCorner, e.clientX, e.clientY);
                  }}
                  onPointerUp={() => setDraggingCorner(null)}
                >
                  <img
                    ref={imgRef}
                    src={imageUrl}
                    alt="待识别棋谱"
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
                          setDraggingCorner(idx);
                        }}
                        style={{
                          left: `${(c.x / naturalSize.w) * 100}%`,
                          top: `${(c.y / naturalSize.h) * 100}%`,
                          touchAction: 'none',
                        }}
                        className="absolute grid h-9 w-9 -translate-x-1/2 -translate-y-1/2 place-items-center"
                        aria-label={`棋盘角点 ${idx + 1}`}
                      >
                        <span className="h-4 w-4 rounded-full border-2 border-white bg-sky-500 shadow-md" />
                      </button>
                    ))}
                </div>
              ) : (
                <p className="text-xs text-stone-400">上传棋盘或棋书照片后在此对齐四个边角</p>
              )}
            </div>

            {mode === 'numbered' && (
              <div className="space-y-1">
                <label className="text-xs font-medium text-stone-600">
                  谱底同位附注（选填，如：112同45，153粘于87）
                </label>
                <input
                  type="text"
                  value={captionNotes}
                  onChange={(e) => setCaptionNotes(e.target.value)}
                  placeholder="例如：112同45 153同87"
                  className="w-full rounded-lg border border-stone-200 px-3 py-1.5 text-xs text-stone-800"
                />
              </div>
            )}

            {statusText && <p className="text-xs text-stone-600">{statusText}</p>}
          </div>

          {/* 右：19×19 校对棋盘 */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                variant={tool === 'black' ? 'primary' : 'subtle'}
                size="sm"
                onClick={() => setTool('black')}
              >
                <span className="h-3 w-3 rounded-full bg-black ring-1 ring-white/40" /> 补黑子
              </Button>
              <Button
                variant={tool === 'white' ? 'primary' : 'subtle'}
                size="sm"
                onClick={() => setTool('white')}
              >
                <span className="h-3 w-3 rounded-full bg-white ring-1 ring-stone-400" /> 补白子
              </Button>
              <Button
                variant={tool === 'erase' ? 'primary' : 'subtle'}
                size="sm"
                onClick={() => setTool('erase')}
              >
                <Eraser className="h-3.5 w-3.5" /> 擦除
              </Button>
              {mode === 'numbered' ? (
                <div className="ml-auto flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setTool('number')}
                    className={[
                      'inline-flex min-h-9 items-center rounded-lg px-2.5 text-xs font-medium',
                      tool === 'number' ? 'bg-sky-600 text-white' : 'bg-stone-100 text-stone-700',
                    ].join(' ')}
                  >
                    标手数 (#{nextNumberToAssign})
                  </button>
                  <input
                    type="number"
                    min={1}
                    max={361}
                    value={nextNumberToAssign}
                    onChange={(e) => setNextNumberToAssign(Math.max(1, Number(e.target.value) || 1))}
                    className="h-9 w-14 rounded-lg border border-stone-200 px-2 text-xs"
                  />
                </div>
              ) : (
                <div className="ml-auto inline-flex min-h-9 items-center rounded-xl bg-stone-100 p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setNextPlayer('black')}
                    className={`relative inline-flex min-h-8 items-center rounded-lg px-2.5 ${nextPlayer === 'black' ? 'bg-white font-semibold shadow-2xs' : 'text-stone-500'}`}
                  >
                    <TouchTarget axis="vertical" />
                    轮黑下
                  </button>
                  <button
                    type="button"
                    onClick={() => setNextPlayer('white')}
                    className={`relative inline-flex min-h-8 items-center rounded-lg px-2.5 ${nextPlayer === 'white' ? 'bg-white font-semibold shadow-2xs' : 'text-stone-500'}`}
                  >
                    <TouchTarget axis="vertical" />
                    轮白下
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
        <div className="flex items-center justify-end gap-2 border-t border-stone-100 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-stone-200 px-4 py-2 text-xs font-semibold text-stone-700 hover:bg-stone-50"
          >
            取消
          </button>
          <button
            type="button"
            onClick={handleConfirmImport}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
          >
            <Check className="h-4 w-4" /> 导入棋盘并开始分析
          </button>
        </div>
      </div>
    </div>
  );
};
