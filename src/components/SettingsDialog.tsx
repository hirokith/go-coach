import React, { useRef } from 'react';
import { Download, DownloadCloud, RefreshCw, Trash2, Upload, Wifi, WifiOff, X } from 'lucide-react';

export interface SettingsDialogProps {
  open: boolean;
  passcode: string;
  confirmTap: boolean;
  showLiberties: boolean;
  engineSummary: string;
  hasHumanNet?: boolean;
  loadingHumanNet?: boolean;
  isStandalone?: boolean;
  isOffline?: boolean;
  canInstallPwa?: boolean;
  installingPwa?: boolean;
  updateAvailable?: boolean;
  onClose: () => void;
  onChangePasscode: (val: string) => void;
  onToggleConfirmTap: (val: boolean) => void;
  onToggleShowLiberties: (val: boolean) => void;
  onEnableHumanNet?: () => void;
  onInstallPwa?: () => void;
  onApplyPwaUpdate?: () => void;
  onUploadModelFile: (slot: 'main' | 'human', file: File) => void;
  onClearModelCache: () => void;
}

export const SettingsDialog: React.FC<SettingsDialogProps> = ({
  open,
  passcode,
  confirmTap,
  showLiberties,
  engineSummary,
  hasHumanNet = false,
  loadingHumanNet = false,
  isStandalone = false,
  isOffline = false,
  canInstallPwa = false,
  installingPwa = false,
  updateAvailable = false,
  onClose,
  onChangePasscode,
  onToggleConfirmTap,
  onToggleShowLiberties,
  onEnableHumanNet,
  onInstallPwa,
  onApplyPwaUpdate,
  onUploadModelFile,
  onClearModelCache,
}) => {
  const mainFileRef = useRef<HTMLInputElement>(null);
  const humanFileRef = useRef<HTMLInputElement>(null);

  if (!open) return null;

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
