/**
 * 棋境机关匣（SettingsDialog）
 *
 * 全部原生 `<input type="checkbox">` 替换为立体 `<GameSwitch>` 拨杆开关，
 * 外壳统一使用 `<GameModalShell>` 双层描金乌木漆匣。
 */
import React, { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Download,
  DownloadCloud,
  Globe,
  MessageSquareWarning,
  Moon,
  RefreshCw,
  Settings,
  Square,
  Sun,
  Trash2,
  Upload,
  Volume2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  APP_LOCALES,
  type AppLocale,
  LOCALE_NATIVE_LABELS,
} from '../../shared/i18n';
import { KOKORO_VOICE_OPTIONS, type KokoroVoiceId } from '../../shared/kokoroModelKeys';
import { GO_RULESETS, type GoRuleset } from '../../shared/rules';
import type { PlayGuidanceMode } from '../../shared/types';
import type { BoardPerspective, GoThemeMode } from '../core/theme';
import { diagnosticsEnabled, setDiagnosticsEnabled } from '../platform/diagnostics';
import { useAppLocale } from '../i18n';
import { GameModalShell, GameSwitch, GameTokenPicker } from './ui/GameModalShell';
import { BoardPerspectiveIcon } from './ui/GoIcons';
import { Button } from './ui/TouchControls';

export interface SettingsDialogProps {
  open: boolean;
  locale?: AppLocale;
  onChangeLocale?: (locale: AppLocale) => void;
  defaultRuleset?: GoRuleset;
  onChangeDefaultRuleset?: (ruleset: GoRuleset) => void;
  playGuidanceMode?: PlayGuidanceMode;
  onChangePlayGuidanceMode?: (mode: PlayGuidanceMode) => void;
  passcode: string;
  confirmTap: boolean;
  showLiberties: boolean;
  themeMode: GoThemeMode;
  boardPerspective: BoardPerspective;
  soundEnabled: boolean;
  voiceId?: KokoroVoiceId;
  ttsStatusLabel?: string | null;
  isPreviewingVoice?: boolean;
  onChangeVoiceId?: (id: KokoroVoiceId) => void;
  onPreviewVoice?: () => void;
  onStopPreviewVoice?: () => void;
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
  onOpenFeedback?: () => void;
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
  locale: propLocale,
  onChangeLocale,
  defaultRuleset = 'chinese',
  onChangeDefaultRuleset,
  playGuidanceMode = 'guided',
  onChangePlayGuidanceMode,
  passcode,
  confirmTap,
  showLiberties,
  themeMode,
  boardPerspective,
  soundEnabled,
  voiceId = 'zf_001',
  ttsStatusLabel = null,
  isPreviewingVoice = false,
  onChangeVoiceId,
  onPreviewVoice,
  onStopPreviewVoice,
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
  onOpenFeedback,
  onChangePasscode,
  onToggleConfirmTap,
  onToggleShowLiberties,
  onEnableHumanNet,
  onInstallPwa,
  onApplyPwaUpdate,
  onUploadModelFile,
  onClearModelCache,
}) => {
  const { t } = useTranslation();
  const [diagnostics, setDiagnostics] = React.useState(diagnosticsEnabled);
  const hookLocale = useAppLocale();
  const activeLocale = propLocale ?? hookLocale;
  const mainFileRef = useRef<HTMLInputElement>(null);
  const humanFileRef = useRef<HTMLInputElement>(null);
  const onStopPreviewVoiceRef = useRef(onStopPreviewVoice);
  onStopPreviewVoiceRef.current = onStopPreviewVoice;

  const handleClose = () => {
    if (isPreviewingVoice) {
      onStopPreviewVoiceRef.current?.();
    }
    onClose();
  };

  useEffect(() => {
    if (!open && isPreviewingVoice) {
      onStopPreviewVoiceRef.current?.();
    }
  }, [isPreviewingVoice, open]);

  return (
    <GameModalShell
      open={open}
      onClose={handleClose}
      badgeZh={t('settings.badge')}
      title={t('settings.title')}
      icon={<Settings className="h-4 w-4" />}
      ariaLabel={t('settings.title')}
    >
      <div
        data-feedback-sensitive-surface="true"
        className="space-y-4 overflow-y-auto px-6 py-4 text-sm"
      >
        {/* 语言与默认围棋规则 */}
        {(onChangeLocale || onChangeDefaultRuleset) && (
          <div className="space-y-3 border-b border-[var(--go-line)] pb-3.5">
            {onChangeLocale && (
              <div className="space-y-1.5">
                <span className="go-font-display flex items-center gap-1.5 text-xs font-semibold text-[var(--go-text-2)]">
                  <Globe className="h-3.5 w-3.5 text-[var(--go-accent)]" />
                  {t('common.language')}
                </span>
                <GameTokenPicker
                  ariaLabel={t('common.selectLanguage')}
                  columnsClass="grid-cols-2 sm:grid-cols-4"
                  value={activeLocale}
                  onChange={onChangeLocale}
                  options={APP_LOCALES.map((loc) => ({
                    value: loc,
                    label: LOCALE_NATIVE_LABELS[loc],
                  }))}
                />
              </div>
            )}
            {onChangeDefaultRuleset && (
              <div className="space-y-1.5">
                <span className="go-font-display text-xs font-semibold text-[var(--go-text-2)]">
                  {t('settings.defaultRulesetLabel')}
                </span>
                <GameTokenPicker
                  ariaLabel={t('settings.defaultRulesetAria')}
                  columnsClass="grid-cols-3"
                  value={defaultRuleset}
                  onChange={onChangeDefaultRuleset}
                  options={GO_RULESETS.map((r) => ({
                    value: r,
                    label: t(`common.rulesets.${r}`),
                    sublabel: r === 'chinese' ? '7.5' : '6.5',
                  }))}
                />
              </div>
            )}
          </div>
        )}

        {/* 下棋模式（局中实时切换并记住选择） */}
        {onChangePlayGuidanceMode && (
          <div className="space-y-1.5 border-b border-[var(--go-line)] pb-3.5">
            <span className="go-font-display text-xs font-semibold text-[var(--go-text-2)]">
              {t('settings.guidanceModeLabel')}
            </span>
            <GameTokenPicker
              ariaLabel={t('settings.guidanceModeAria')}
              columnsClass="grid-cols-2"
              value={playGuidanceMode}
              onChange={onChangePlayGuidanceMode}
              options={[
                {
                  value: 'guided',
                  label: t('newGame.guidedMode'),
                  sublabel: t('newGame.guidedModeDesc'),
                },
                {
                  value: 'match',
                  label: t('newGame.matchMode'),
                  sublabel: t('newGame.matchModeDesc'),
                },
              ]}
            />
          </div>
        )}

        {/* 意境与视角令牌 */}
        <div className="space-y-3">
          <div className="space-y-1.5">
            <span className="go-font-display flex items-center gap-1.5 text-xs font-semibold text-[var(--go-text-2)]">
              {themeMode === 'night' ? (
                <Moon className="h-3.5 w-3.5 text-[var(--go-accent)]" />
              ) : (
                <Sun className="h-3.5 w-3.5 text-[var(--go-accent)]" />
              )}
              {t('settings.themeLabel')}
            </span>
            <GameTokenPicker
              ariaLabel={t('settings.themeAria')}
              columnsClass="grid-cols-2"
              value={themeMode}
              onChange={onChangeTheme}
              options={[
                { value: 'night', label: t('settings.themeNight'), sublabel: t('settings.themeNightSub') },
                { value: 'day', label: t('settings.themeDay'), sublabel: t('settings.themeDaySub') },
              ]}
            />
          </div>

          <div className="space-y-1.5">
            <span className="go-font-display flex items-center gap-1.5 text-xs font-semibold text-[var(--go-text-2)]">
              <BoardPerspectiveIcon tilted={boardPerspective === 'tilt'} className="h-3.5 w-3.5 text-[var(--go-accent)]" />
              {t('settings.perspectiveLabel')}
            </span>
            <GameTokenPicker
              ariaLabel={t('settings.perspectiveAria')}
              columnsClass="grid-cols-2"
              value={boardPerspective}
              onChange={onChangePerspective}
              options={[
                { value: 'pedestal', label: t('settings.perspectivePedestal') },
                { value: 'tilt', label: t('settings.perspectiveTilt') },
              ]}
            />
          </div>
        </div>

        {/* 立体拨杆开关组 */}
        <div className="space-y-2 border-t border-[var(--go-line)] pt-3.5">
          <GameSwitch
            checked={soundEnabled}
            onChange={() => onToggleSound()}
            label={t('settings.soundLabel')}
            description={t('settings.soundDesc')}
          />
          <GameSwitch
            checked={confirmTap}
            onChange={onToggleConfirmTap}
            label={t('settings.confirmTapLabel')}
            description={t('settings.confirmTapDesc')}
          />
          <GameSwitch
            checked={diagnostics}
            onChange={(enabled) => {
              setDiagnosticsEnabled(enabled);
              setDiagnostics(enabled);
            }}
            label={t('settings.diagnostics')}
            description={t('settings.diagnosticsDesc')}
          />
          <GameSwitch
            checked={showLiberties}
            onChange={onToggleShowLiberties}
            label={t('settings.libertiesLabel')}
            description={t('settings.libertiesDesc')}
          />
        </div>

        {/* 弈境语音音色（Kokoro-82M 按需缓存） */}
        {onChangeVoiceId && (
          <div className="space-y-2 border-t border-[var(--go-line)] pt-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="go-font-display flex items-center gap-1.5 text-xs font-semibold text-[var(--go-text-2)]">
                <Volume2 className="h-3.5 w-3.5 text-[var(--go-accent)]" />
                {t('settings.voiceLabel')}
              </span>
              {onPreviewVoice && (
                <Button
                  variant="warm"
                  size="xs"
                  onClick={() => {
                    if (isPreviewingVoice && onStopPreviewVoice) onStopPreviewVoice();
                    else onPreviewVoice();
                  }}
                >
                  {isPreviewingVoice ? (
                    <>
                      <Square className="h-2.5 w-2.5" />
                      <span>{ttsStatusLabel ?? t('settings.stopPreview')}</span>
                    </>
                  ) : (
                    <>
                      <Volume2 className="h-3 w-3" />
                      <span>{t('settings.previewVoice')}</span>
                    </>
                  )}
                </Button>
              )}
            </div>
            <GameTokenPicker
              ariaLabel={t('settings.voiceAria')}
              columnsClass="grid-cols-2"
              value={voiceId}
              onChange={onChangeVoiceId}
              options={KOKORO_VOICE_OPTIONS.filter(
                (opt) => activeLocale === 'zh-CN' || opt.value === 'system',
              ).map((opt) => ({
                value: opt.value,
                label: t(`settings.voices.${opt.value}`),
                sublabel: t(`settings.voices.${opt.value}_sub`),
              }))}
            />
          </div>
        )}

        {/* 家庭口令 */}
        <div
          data-feedback-redact="true"
          className="space-y-1.5 border-t border-[var(--go-line)] pt-3.5"
        >
          <label className="go-font-display text-xs font-semibold text-[var(--go-text-2)]">
            {t('settings.passcodeLabel')}
          </label>
          <input
            type="password"
            value={passcode}
            onChange={(e) => onChangePasscode(e.target.value)}
            placeholder={t('settings.passcodePlaceholder')}
            className="go-input w-full rounded-md px-3 py-2 text-xs"
          />
        </div>

        {/* 本地对弈引擎与模型缓存 */}
        <div className="space-y-2.5 border-t border-[var(--go-line)] pt-3.5">
          <div className="flex items-center justify-between text-sm">
            <span className="go-font-display font-semibold text-[var(--go-text-2)]">
              {t('settings.engineLabel')}
            </span>
            <span className="go-font-display text-xs text-[var(--go-text-3)]">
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
                  ? t('settings.downloadingHumanNet')
                  : t('settings.downloadHumanNet')}
              </span>
            </Button>
          )}

          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" onClick={() => mainFileRef.current?.click()}>
              <Upload className="h-3.5 w-3.5" /> {t('settings.importMainModel')}
            </Button>
            <Button variant="secondary" size="sm" onClick={() => humanFileRef.current?.click()}>
              <Upload className="h-3.5 w-3.5" /> {t('settings.importHumanModel')}
            </Button>
            <Button variant="danger" size="sm" onClick={onClearModelCache} className="ml-auto">
              <Trash2 className="h-3.5 w-3.5" /> {t('settings.clearCache')}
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
              {t('settings.appStatusLabel')}
            </span>
            <span className="inline-flex items-center gap-1.5 text-[var(--go-text-1)]">
              <span>{isStandalone ? t('settings.standaloneMode') : t('settings.browserMode')}</span>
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
                    <WifiOff className="h-3 w-3" /> {t('common.offline')}
                  </>
                ) : (
                  <>
                    <Wifi className="h-3 w-3" /> {t('common.online')}
                  </>
                )}
              </span>
            </span>
          </div>

          {((canInstallPwa && onInstallPwa) || (updateAvailable && onApplyPwaUpdate) || onOpenFeedback) && (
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
                  <span>{installingPwa ? t('nav.installing') : t('nav.installApp')}</span>
                </Button>
              )}
              {updateAvailable && onApplyPwaUpdate && (
                <Button variant="primary" size="sm" onClick={onApplyPwaUpdate} className="px-3">
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>{t('settings.updateNow')}</span>
                </Button>
              )}
              {onOpenFeedback && (
                <Button
                  variant="secondary"
                  size="sm"
                  data-feedback-exclude="true"
                  onClick={onOpenFeedback}
                  className="px-3"
                >
                  <MessageSquareWarning className="h-3.5 w-3.5" />
                  <span>{t('nav.feedback')}</span>
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
    </GameModalShell>
  );
};
