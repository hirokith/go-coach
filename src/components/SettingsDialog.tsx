import React, { useRef } from 'react';
import { Trash2, Upload, X } from 'lucide-react';
import {
  clampKyu,
  formatStandardRank,
  type PlayerColor,
  STRONGEST_KYU,
  WEAKEST_KYU,
} from '../../shared/types';

export interface SettingsDialogProps {
  open: boolean;
  passcode: string;
  currentKyu: number;
  playerColor: PlayerColor;
  handicap: number;
  confirmTap: boolean;
  showLiberties: boolean;
  engineSummary: string;
  onClose: () => void;
  onChangePasscode: (val: string) => void;
  onStartNewGame: (opts: { kyu: number; playerColor: PlayerColor; handicap: number }) => void;
  onToggleConfirmTap: (val: boolean) => void;
  onToggleShowLiberties: (val: boolean) => void;
  onUploadModelFile: (slot: 'main' | 'human', file: File) => void;
  onClearModelCache: () => void;
}

const ALL_KYUS: number[] = [];
for (let k = WEAKEST_KYU; k >= STRONGEST_KYU; k--) ALL_KYUS.push(k);

export const SettingsDialog: React.FC<SettingsDialogProps> = ({
  open,
  passcode,
  currentKyu,
  playerColor,
  handicap,
  confirmTap,
  showLiberties,
  engineSummary,
  onClose,
  onChangePasscode,
  onStartNewGame,
  onToggleConfirmTap,
  onToggleShowLiberties,
  onUploadModelFile,
  onClearModelCache,
}) => {
  const mainFileRef = useRef<HTMLInputElement>(null);
  const humanFileRef = useRef<HTMLInputElement>(null);
  const [draftKyu, setDraftKyu] = React.useState(currentKyu);
  const [draftColor, setDraftColor] = React.useState<PlayerColor>(playerColor);
  const [draftHandicap, setDraftHandicap] = React.useState(handicap);

  React.useEffect(() => {
    if (open) {
      setDraftKyu(currentKyu);
      setDraftColor(playerColor);
      setDraftHandicap(handicap);
    }
  }, [open, currentKyu, playerColor, handicap]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs">
      <div className="w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-stone-100 px-5 py-3.5">
          <h3 className="text-base font-semibold text-stone-900">对局与引擎设置</h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 p-5 text-sm">
          {/* 新局参数 */}
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-xs font-medium text-stone-500">当前陪练级段位</span>
              <select
                value={draftKyu}
                onChange={(e) => setDraftKyu(clampKyu(Number(e.target.value)))}
                className="w-full rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-sm font-medium text-stone-800"
              >
                {ALL_KYUS.map((k) => (
                  <option key={k} value={k}>
                    {formatStandardRank(k)}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-xs font-medium text-stone-500">让子设置 (19路)</span>
              <select
                value={draftHandicap}
                onChange={(e) => setDraftHandicap(Number(e.target.value))}
                className="w-full rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-sm font-medium text-stone-800"
              >
                <option value={0}>分先 (贴 7.5 目)</option>
                {[2, 3, 4, 5, 6, 7, 8, 9].map((h) => (
                  <option key={h} value={h}>
                    让 {h} 子
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-2 gap-2">
            {(['black', 'white'] as PlayerColor[]).map((col) => (
              <button
                key={col}
                type="button"
                onClick={() => setDraftColor(col)}
                className={[
                  'rounded-xl border py-2 text-xs font-semibold transition',
                  draftColor === col
                    ? 'border-stone-900 bg-stone-900 text-white'
                    : 'border-stone-200 bg-white text-stone-700 hover:bg-stone-50',
                ].join(' ')}
              >
                {col === 'black' ? '我执黑先行' : '我执白后行'}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => {
              onStartNewGame({ kyu: draftKyu, playerColor: draftColor, handicap: draftHandicap });
              onClose();
            }}
            className="w-full rounded-xl bg-emerald-600 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-700"
          >
            按此配置开始新对局
          </button>

          {/* 交互辅助开关 */}
          <div className="space-y-2.5 border-t border-stone-100 pt-3">
            <label className="flex items-center justify-between">
              <span className="text-xs font-medium text-stone-700">平板二次点按防误触准星</span>
              <input
                type="checkbox"
                checked={confirmTap}
                onChange={(e) => onToggleConfirmTap(e.target.checked)}
                className="h-4 w-4 accent-stone-900"
              />
            </label>
            <label className="flex items-center justify-between">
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
          <div className="space-y-1 border-t border-stone-100 pt-3">
            <label className="text-xs font-medium text-stone-500">家庭访问口令（连接云端 AI 老师）</label>
            <input
              type="password"
              value={passcode}
              onChange={(e) => onChangePasscode(e.target.value)}
              placeholder="若服务端设置了 FAMILY_PASSCODE 请在此填写"
              className="w-full rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-xs text-stone-800"
            />
          </div>

          {/* KataGo b18 引擎缓存管理 */}
          <div className="space-y-2 border-t border-stone-100 pt-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-stone-500">本地引擎状态</span>
              <span className="font-mono text-stone-700">{engineSummary}</span>
            </div>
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
        </div>
      </div>
    </div>
  );
};
