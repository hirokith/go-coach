/**
 * 棋境机关匣（SettingsDialog）
 *
 * 全部原生 `<input type="checkbox">` 替换为立体 `<GameSwitch>` 拨杆开关，
 * 外壳统一使用 `<GameModalShell>` 双层描金乌木漆匣。
 */
import React, { useRef } from 'react';
import {
  Download,
  DownloadCloud,
  Moon,
  RefreshCw,
  Settings,
  Sun,
  Trash2,
  Upload,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { BoardPerspective, GoThemeMode } from '../core/theme';
import { GameModalShell, GameSwitch, GameTokenPicker } from './ui/GameModalShell';
import { BoardPerspectiveIcon } from './ui/GoIcons';
import { Button } from './ui/TouchControls';

export interface SettingsDialogProps {
  open: boolean;
  passcode: string;
  confirmTap: boolean;
  showLiberties: boolean;
  themeMode: GoThemeMode;
  boardPerspective: BoardPerspective;
  soundEnabled: boolean;
  onChangeTheme: (mode: GoThemeMode) => void;
  onChangePerspective: (perspective: BoardPerspective) => void;
  onToggleSound: () => void;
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
  themeMode,
  boardPerspective,
  soundEnabled,
  onChangeTheme,
  onChangePerspective,
  onToggleSound,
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

  return (
    <GameModalShell
      open={open}
      onClose={onClose}
      badgeZh="机关"
      title="棋境与引擎设置"
      icon={<Settings className="h-4 w-4" />}
      ariaLabel="棋境与引擎设置"
    >
      <div className="space-y-4 overflow-y-auto px-6 py-4 text-sm">
        {/* 意境与视角令牌 */}
        <div className="space-y-3">
          <div className="space-y-1.5">
            <span className="go-font-display flex items-center gap-1.5 text-xs font-semibold text-[var(--go-text-2)]">
              {themeMode === 'night' ? (
                <Moon className="h-3.5 w-3.5 text-[var(--go-accent)]" />
              ) : (
                <Sun className="h-3.5 w-3.5 text-[var(--go-accent)]" />
              )}
              棋室意境
            </span>
            <GameTokenPicker
              ariaLabel="选择棋室意境"
              columnsClass="grid-cols-2"
              value={themeMode}
              onChange={onChangeTheme}
              options={[
                { value: 'night', label: '夜弈暖灯', sublabel: '花窗幽室 · 鎏金' },
                { value: 'day', label: '昼弈茶室', sublabel: '宣纸轩窗 · 竹影' },
              ]}
            />
          </div>

          <div className="space-y-1.5">
            <span className="go-font-display flex items-center gap-1.5 text-xs font-semibold text-[var(--go-text-2)]">
              <BoardPerspectiveIcon tilted={boardPerspective === 'tilt'} className="h-3.5 w-3.5 text-[var(--go-accent)]" />
              棋案视角
            </span>
            <GameTokenPicker
              ariaLabel="选择棋盘视角"
              columnsClass="grid-cols-2"
              value={boardPerspective}
              onChange={onChangePerspective}
              options={[
                { value: 'pedestal', label: '厚木正俯视', sublabel: '精确制图视角' },
                { value: 'tilt', label: '微倾立体棋桌', sublabel: '沉浸临场视角' },
              ]}
            />
          </div>
        </div>

        {/* 立体拨杆开关组 */}
        <div className="space-y-2 border-t border-[var(--go-line)] pt-3.5">
          <GameSwitch
            checked={soundEnabled}
            onChange={() => onToggleSound()}
            label="木石落子 / 器物声效"
            description="那智黑石、蛤碁石叩击榧木与竹木玉牌声"
          />
          <GameSwitch
            checked={confirmTap}
            onChange={onToggleConfirmTap}
            label="防误触二段落子确认"
            description="平板/触屏落子时弹出十字准星与确认浮标"
          />
          <GameSwitch
            checked={showLiberties}
            onChange={onToggleShowLiberties}
            label="紧气预警数字提示"
            description="当棋块仅剩 1–3 口气时在棋子中央提示"
          />
        </div>

        {/* 家庭口令 */}
        <div className="space-y-1.5 border-t border-[var(--go-line)] pt-3.5">
          <label className="go-font-display text-xs font-semibold text-[var(--go-text-2)]">
            云端密令（连接 AI 老师）
          </label>
          <input
            type="password"
            value={passcode}
            onChange={(e) => onChangePasscode(e.target.value)}
            placeholder="若服务端设置了 FAMILY_PASSCODE 请在此填写"
            className="go-input w-full rounded-xl px-3 py-2 text-xs"
          />
        </div>

        {/* 本地 KataGo 引擎与权重缓存 */}
        <div className="space-y-2.5 border-t border-[var(--go-line)] pt-3.5">
          <div className="flex items-center justify-between text-xs">
            <span className="go-font-display font-semibold text-[var(--go-text-2)]">
              本地 KataGo 引擎
            </span>
            <span className="go-seal-gold go-font-display rounded px-2 py-0.5 text-[10.5px]">
              {engineSummary}
            </span>
          </div>

          {!hasHumanNet && onEnableHumanNet && (
            <Button
              variant="warm"
              size="sm"
              disabled={loadingHumanNet}
              onClick={onEnableHumanNet}
              className="w-full justify-center"
            >
              <DownloadCloud className="h-3.5 w-3.5" />
              <span>
                {loadingHumanNet
                  ? '正在下载并缓存 humanv0 真人棋风网...'
                  : '下载启用 humanv0 真人棋风网 (~94MB)'}
              </span>
            </Button>
          )}

          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" onClick={() => mainFileRef.current?.click()}>
              <Upload className="h-3.5 w-3.5" /> 导入 b18 权重
            </Button>
            <Button variant="secondary" size="sm" onClick={() => humanFileRef.current?.click()}>
              <Upload className="h-3.5 w-3.5" /> 导入 humanv0
            </Button>
            <Button variant="danger" size="sm" onClick={onClearModelCache} className="ml-auto">
              <Trash2 className="h-3.5 w-3.5" /> 清理缓存
            </Button>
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
        <div className="space-y-2.5 border-t border-[var(--go-line)] pt-3.5">
          <div className="flex items-center justify-between text-xs">
            <span className="go-font-display font-semibold text-[var(--go-text-2)]">
              应用与连接状态
            </span>
            <span className="inline-flex items-center gap-1.5 text-[var(--go-text-1)]">
              <span>{isStandalone ? '独立应用 (PWA)' : '浏览器窗口'}</span>
              <span className="text-[var(--go-text-3)]">·</span>
              <span
                className={[
                  'inline-flex items-center gap-1 font-medium',
                  isOffline
                    ? 'text-[var(--go-accent-text)]'
                    : 'text-[var(--go-badge-emerald-text)]',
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
                <Button
                  variant="warm"
                  size="sm"
                  aria-disabled={installingPwa}
                  onClick={() => {
                    if (!installingPwa) onInstallPwa();
                  }}
                  className="px-3 aria-disabled:opacity-60"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>{installingPwa ? '正在安装…' : '安装应用'}</span>
                </Button>
              )}
              {updateAvailable && onApplyPwaUpdate && (
                <Button variant="primary" size="sm" onClick={onApplyPwaUpdate} className="px-3">
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>立即更新</span>
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
    </GameModalShell>
  );
};
