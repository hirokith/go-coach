import React, { useRef } from 'react';
import {
  Activity,
  CheckCircle2,
  Copy,
  Download,
  DownloadCloud,
  RefreshCw,
  Trash2,
  Upload,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import type { BenchmarkReportV1 } from '../../shared/benchmark';

export type BenchmarkUploadStatus = 'idle' | 'uploading' | 'uploaded' | 'error';

export interface SettingsDialogProps {
  open: boolean;
  passcode: string;
  confirmTap: boolean;
  showLiberties: boolean;
  engineSummary: string;
  engineReady?: boolean;
  hasHumanNet?: boolean;
  loadingHumanNet?: boolean;
  isStandalone?: boolean;
  isOffline?: boolean;
  canInstallPwa?: boolean;
  installingPwa?: boolean;
  updateAvailable?: boolean;
  benchRunning?: boolean;
  benchProgressText?: string | null;
  benchReport?: BenchmarkReportV1 | null;
  benchError?: string | null;
  benchUploadStatus?: BenchmarkUploadStatus;
  benchUploadKey?: string | null;
  benchUploadError?: string | null;
  onClose: () => void;
  onChangePasscode: (val: string) => void;
  onToggleConfirmTap: (val: boolean) => void;
  onToggleShowLiberties: (val: boolean) => void;
  onEnableHumanNet?: () => void;
  onInstallPwa?: () => void;
  onApplyPwaUpdate?: () => void;
  onUploadModelFile: (slot: 'main' | 'human', file: File) => void;
  onClearModelCache: () => void;
  onRunBenchmark?: () => void;
  onRetryUploadBenchmark?: () => void;
  onCopyBenchmarkJson?: () => void;
}

function formatBytesMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const SettingsDialog: React.FC<SettingsDialogProps> = ({
  open,
  passcode,
  confirmTap,
  showLiberties,
  engineSummary,
  engineReady = false,
  hasHumanNet = false,
  loadingHumanNet = false,
  isStandalone = false,
  isOffline = false,
  canInstallPwa = false,
  installingPwa = false,
  updateAvailable = false,
  benchRunning = false,
  benchProgressText = null,
  benchReport = null,
  benchError = null,
  benchUploadStatus = 'idle',
  benchUploadKey = null,
  benchUploadError = null,
  onClose,
  onChangePasscode,
  onToggleConfirmTap,
  onToggleShowLiberties,
  onEnableHumanNet,
  onInstallPwa,
  onApplyPwaUpdate,
  onUploadModelFile,
  onClearModelCache,
  onRunBenchmark,
  onRetryUploadBenchmark,
  onCopyBenchmarkJson,
}) => {
  const mainFileRef = useRef<HTMLInputElement>(null);
  const humanFileRef = useRef<HTMLInputElement>(null);

  if (!open) return null;

  const avgActualBatch =
    benchReport && benchReport.mctsProfile.gpuBatches > 0
      ? (benchReport.mctsProfile.totalEvaluatedPositions / benchReport.mctsProfile.gpuBatches).toFixed(1)
      : '0';
  const benchJsonText = benchReport ? JSON.stringify(benchReport, null, 2) : '';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[calc(100dvh-2rem)] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
      >
        <div className="flex shrink-0 items-center justify-between border-b border-stone-100 px-5 py-3.5">
          <h3 className="text-base font-semibold text-stone-900">交互与引擎设置</h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
            aria-label="关闭设置"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 overflow-y-auto p-5 text-sm">
          {/* 交互辅助开关 */}
          <div className="space-y-2.5">
            <label className="flex cursor-pointer items-center justify-between">
              <span className="text-xs font-medium text-stone-700">平板二次点按防误触准星</span>
              <input
                type="checkbox"
                checked={confirmTap}
                onChange={(e) => onToggleConfirmTap(e.target.checked)}
                className="h-4 w-4 accent-stone-900"
              />
            </label>
            <label className="flex cursor-pointer items-center justify-between">
              <span className="text-xs font-medium text-stone-700">棋子显示气数紧气提醒 (1~3气)</span>
              <input
                type="checkbox"
                checked={showLiberties}
                onChange={(e) => onToggleShowLiberties(e.target.checked)}
                className="h-4 w-4 accent-stone-900"
              />
            </label>
          </div>

          {/* 家庭口令 */}
          <div className="space-y-1 border-t border-stone-100 pt-3.5">
            <label className="text-xs font-medium text-stone-500">家庭访问口令（连接云端 AI 老师）</label>
            <input
              type="password"
              value={passcode}
              onChange={(e) => onChangePasscode(e.target.value)}
              placeholder="若服务端设置了 FAMILY_PASSCODE 请在此填写"
              className="w-full rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-xs text-stone-800 focus:border-stone-400 focus:bg-white focus:outline-none"
            />
          </div>

          {/* KataGo b18 引擎与真人棋风双网管理 */}
          <div className="space-y-2.5 border-t border-stone-100 pt-3.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-stone-500">本地引擎状态</span>
              <span className="font-mono text-stone-700">{engineSummary}</span>
            </div>

            {!hasHumanNet && onEnableHumanNet && (
              <button
                type="button"
                disabled={loadingHumanNet}
                onClick={onEnableHumanNet}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-sky-200 bg-sky-50 py-2 text-xs font-semibold text-sky-800 transition hover:bg-sky-100 disabled:opacity-50"
              >
                <DownloadCloud className="h-3.5 w-3.5" />
                <span>
                  {loadingHumanNet
                    ? '正在下载并缓存 humanv0 真人棋风网...'
                    : '下载并启用 humanv0 真人级段位棋风网 (~94MB)'}
                </span>
              </button>
            )}

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => mainFileRef.current?.click()}
                className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2.5 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50"
              >
                <Upload className="h-3.5 w-3.5" /> 导入 b18 主权重
              </button>
              <button
                type="button"
                onClick={() => humanFileRef.current?.click()}
                className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2.5 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50"
              >
                <Upload className="h-3.5 w-3.5" /> 导入 humanv0 权重
              </button>
              <button
                type="button"
                onClick={onClearModelCache}
                className="ml-auto inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50"
              >
                <Trash2 className="h-3.5 w-3.5" /> 清理缓存
              </button>
              <input
                ref={mainFileRef}
                type="file"
                accept=".bin,.gz"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) onUploadModelFile('main', f);
                }}
              />
              <input
                ref={humanFileRef}
                type="file"
                accept=".bin,.gz"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) onUploadModelFile('human', f);
                }}
              />
            </div>
          </div>

          {/* 性能基准与诊断上报 */}
          {onRunBenchmark && (
            <div className="space-y-2.5 border-t border-stone-100 pt-3.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-stone-500">性能基准与诊断上报</span>
                <span className="text-[11px] text-stone-400">实测后自动上报 R2</span>
              </div>

              <button
                type="button"
                disabled={!engineReady || benchRunning}
                onClick={onRunBenchmark}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-stone-300 bg-stone-50 py-2 text-xs font-semibold text-stone-800 transition hover:bg-stone-100 disabled:opacity-50"
              >
                <Activity className="h-3.5 w-3.5" />
                <span>
                  {benchRunning
                    ? benchProgressText || '正在运行基准测量...'
                    : engineReady
                      ? '运行引擎基准并上报'
                      : '等待本地引擎就绪后可测'}
                </span>
              </button>

              {benchError && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700">
                  基准测量失败：{benchError}
                </div>
              )}

              {benchReport && (
                <div className="space-y-2 rounded-xl border border-stone-200 bg-stone-50/70 p-3 text-[11px] text-stone-700">
                  {/* 能力与张量内存 */}
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="font-semibold text-stone-900">
                      {benchReport.engine.backend.toUpperCase()} · shader-f16:{' '}
                      {benchReport.webgpu.hasShaderF16 ? '支持' : '不支持'}
                    </span>
                    <span className="font-mono text-stone-600">
                      TF {formatBytesMb(benchReport.memory.after.numBytes)}
                      {benchReport.memory.after.numBytesInGPU !== null
                        ? ` (GPU ${formatBytesMb(benchReport.memory.after.numBytesInGPU)})`
                        : ''}
                    </span>
                  </div>
                  {benchReport.memory.leakedTensors !== 0 && (
                    <div className="font-medium text-rose-600">
                      检测到张量差值：{benchReport.memory.leakedTensors > 0 ? '+' : ''}
                      {benchReport.memory.leakedTensors} tensors
                    </div>
                  )}

                  {/* Batch 1 / 4 / 8 对比 */}
                  <div className="space-y-1 border-t border-stone-200/80 pt-2">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-stone-500">Batch 稳态 P50（含首次预热）</span>
                      {benchReport.batchSweep.batch1ToBatch8Ratio !== null && (
                        <span className="font-mono font-semibold text-stone-900">
                          B1/B8 = {benchReport.batchSweep.batch1ToBatch8Ratio}x
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {benchReport.batchSweep.items.map((item) => (
                        <div
                          key={item.batchSize}
                          className="rounded-lg border border-stone-200 bg-white px-2 py-1.5 text-center"
                        >
                          <div className="text-[10px] text-stone-400">B={item.batchSize}</div>
                          <div className="font-mono text-xs font-semibold text-stone-900">
                            {item.stats.p50Ms}ms
                          </div>
                          <div className="font-mono text-[10px] text-stone-400">
                            热 {item.compileAndWarmupMs}ms
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* MCTS 搜索剖析 */}
                  <div className="space-y-0.5 border-t border-stone-200/80 pt-2">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-stone-500">
                        MCTS ({benchReport.mctsProfile.completedVisits}/
                        {benchReport.mctsProfile.targetVisits} visits)
                      </span>
                      <span className="font-mono font-semibold text-stone-900">
                        {benchReport.mctsProfile.totalSearchMs}ms
                      </span>
                    </div>
                    <div className="flex flex-wrap justify-between gap-x-2 font-mono text-[10px] text-stone-600">
                      <span>GPU {benchReport.mctsProfile.gpuSharePct}%</span>
                      <span>CPU {benchReport.mctsProfile.cpuSharePct}%</span>
                      <span>legal {benchReport.mctsProfile.legalAndBannedMs}ms</span>
                      <span>
                        {benchReport.mctsProfile.gpuBatches}批 / 均{avgActualBatch}
                      </span>
                    </div>
                  </div>

                  {/* 主网初始化分阶段 */}
                  {benchReport.initTimings.main && (
                    <div className="space-y-0.5 border-t border-stone-200/80 pt-2">
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-stone-500">
                          主网初始化（{benchReport.initTimings.main.fromCache ? '命中缓存' : '网络下载'}）
                        </span>
                        <span className="font-mono text-stone-800">
                          {benchReport.initTimings.main.totalInitMs}ms
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-x-2 font-mono text-[10px] text-stone-500">
                        <span>载入 {benchReport.initTimings.main.loadBytesMs}ms</span>
                        <span>解析 {benchReport.initTimings.main.parseModelMs}ms</span>
                        <span>建图 {benchReport.initTimings.main.buildTensorsMs}ms</span>
                        <span>预热 {benchReport.initTimings.main.warmUpMs}ms</span>
                      </div>
                    </div>
                  )}

                  {/* 上报状态与操作 */}
                  <div className="space-y-2 border-t border-stone-200/80 pt-2">
                    {benchUploadStatus === 'uploading' && (
                      <div className="text-[11px] text-stone-500">正在上报至 Cloudflare R2...</div>
                    )}
                    {benchUploadStatus === 'uploaded' && (
                      <div className="flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate font-mono" title={benchUploadKey ?? ''}>
                          已上报：{benchUploadKey || 'R2'}
                        </span>
                      </div>
                    )}
                    {benchUploadStatus === 'error' && (
                      <div className="flex items-center justify-between gap-2 text-[11px] text-amber-700">
                        <span className="truncate">上报失败：{benchUploadError || '未知错误'}</span>
                        {onRetryUploadBenchmark && (
                          <button
                            type="button"
                            onClick={onRetryUploadBenchmark}
                            className="shrink-0 rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 hover:bg-amber-100"
                          >
                            重试上报
                          </button>
                        )}
                      </div>
                    )}

                    <div className="flex items-center gap-2">
                      {onCopyBenchmarkJson && (
                        <button
                          type="button"
                          onClick={onCopyBenchmarkJson}
                          className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-[11px] font-medium text-stone-700 hover:bg-stone-100"
                        >
                          <Copy className="h-3 w-3" /> 复制 JSON
                        </button>
                      )}
                      <span className="ml-auto font-mono text-[10px] text-stone-400">
                        总耗时 {benchReport.totalBenchMs}ms
                      </span>
                    </div>

                    <details className="group">
                      <summary className="cursor-pointer text-[10px] font-medium text-stone-500 hover:text-stone-800">
                        查看原始 JSON
                      </summary>
                      <textarea
                        readOnly
                        value={benchJsonText}
                        rows={6}
                        className="mt-1.5 w-full rounded-lg border border-stone-200 bg-white p-2 font-mono text-[10px] leading-relaxed text-stone-700 focus:outline-none"
                      />
                    </details>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 应用与离线状态 */}
          <div className="space-y-2.5 border-t border-stone-100 pt-3.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-stone-500">应用与离线状态</span>
              <span className="inline-flex items-center gap-1.5 text-stone-700">
                <span>{isStandalone ? '独立应用 (PWA)' : '浏览器标签页'}</span>
                <span className="text-stone-300">/</span>
                <span
                  className={[
                    'inline-flex items-center gap-1 font-medium',
                    isOffline ? 'text-amber-700' : 'text-emerald-700',
                  ].join(' ')}
                >
                  {isOffline ? (
                    <>
                      <WifiOff className="h-3 w-3" /> 离线
                    </>
                  ) : (
                    <>
                      <Wifi className="h-3 w-3" /> 在线
                    </>
                  )}
                </span>
              </span>
            </div>

            {((canInstallPwa && onInstallPwa) || (updateAvailable && onApplyPwaUpdate)) && (
              <div className="flex flex-wrap gap-2">
                {canInstallPwa && onInstallPwa && (
                  <button
                    type="button"
                    aria-disabled={installingPwa}
                    onClick={() => {
                      if (!installingPwa) onInstallPwa();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#e6dccb] bg-[#f8f3ea] px-3 py-1.5 text-xs font-medium text-[#9a5519] transition hover:bg-[#f2e9da] aria-disabled:opacity-60"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>{installingPwa ? '正在安装…' : '安装应用'}</span>
                  </button>
                )}
                {updateAvailable && onApplyPwaUpdate && (
                  <button
                    type="button"
                    onClick={onApplyPwaUpdate}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-stone-900 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-stone-800"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>立即更新</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
