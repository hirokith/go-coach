import React from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { CharacterAvatar } from '../CharacterAvatar';
import type { SpiritOrbMood } from '../SpiritOrb';
import { IconButton, TouchTarget } from '../ui/TouchControls';
import { GO_COORD_SPLIT_RE, GO_COORD_TOKEN_RE, type TableWhisperModel } from './whisperLogic';

function renderWhisperText(text: string) {
  return text.split(GO_COORD_SPLIT_RE).map((part, i) =>
    GO_COORD_TOKEN_RE.test(part) ? (
      <span
        key={i}
        className="mx-0.5 rounded bg-[var(--go-accent-soft)] px-1 py-0.5 font-bold text-[var(--go-accent-text)]"
      >
        {part}
      </span>
    ) : (
      <React.Fragment key={i}>{part}</React.Fragment>
    ),
  );
}

export interface WhisperBarProps {
  spiritMood: SpiritOrbMood;
  whisper: TableWhisperModel | null;
  showWhisper: boolean;
  aiThinking: boolean;
  studyMode: boolean;
  onHoverChange: (hovered: boolean) => void;
  onOpenDrawer: () => void;
  onDismiss: (id: string) => void;
}

export function DesktopWhisperBar({
  spiritMood,
  whisper,
  showWhisper,
  aiThinking,
  studyMode,
  onHoverChange,
  onOpenDrawer,
  onDismiss,
}: WhisperBarProps) {
  const { t } = useTranslation();
  return (
    <div
      data-feedback-redact="true"
      onMouseEnter={() => onHoverChange(true)}
      onMouseLeave={() => onHoverChange(false)}
      className={[
        'go-lacquer-frame go-font-display relative z-10 hidden items-center gap-2.5 rounded-lg px-3.5 py-2.5 text-sm lg:flex',
        showWhisper && whisper?.tone === 'warn'
          ? 'border-rose-400/45 text-[var(--go-badge-rose-text)]'
          : 'text-[var(--go-text-1)]',
      ].join(' ')}
    >
      <CharacterAvatar character="sai" mood={spiritMood} size="sm" decorative />
      <button
        type="button"
        onClick={onOpenDrawer}
        className="relative min-h-7 min-w-0 flex-1 text-left leading-snug hover:underline"
      >
        <TouchTarget axis="vertical" />
        {showWhisper && whisper ? (
          renderWhisperText(whisper.text)
        ) : (
          <span className="text-[var(--go-text-2)]">
            {aiThinking
              ? t('game.whisperThinking')
              : studyMode
                ? t('game.whisperReview')
                : t('game.whisperPlay')}
          </span>
        )}
      </button>
      {showWhisper && whisper && (
        <IconButton
          size="sm"
          onClick={() => onDismiss(whisper.id)}
          aria-label={t('game.whisperDismiss')}
        >
          <X className="h-3 w-3" />
        </IconButton>
      )}
    </div>
  );
}

export type MobileWhisperFabProps = Omit<WhisperBarProps, 'aiThinking' | 'studyMode'>;

export function MobileWhisperFab({
  spiritMood,
  whisper,
  showWhisper,
  onHoverChange,
  onOpenDrawer,
  onDismiss,
}: MobileWhisperFabProps) {
  const { t } = useTranslation();
  return (
    <div className="fixed right-[calc(0.875rem+env(safe-area-inset-right))] bottom-[calc(4.75rem+var(--app-safe-bottom))] z-30 flex items-end gap-2 sm:bottom-[calc(1rem+var(--app-safe-bottom))] lg:hidden">
      {showWhisper && whisper && (
        <div
          data-feedback-redact="true"
          onMouseEnter={() => onHoverChange(true)}
          onMouseLeave={() => onHoverChange(false)}
          className={[
            'go-lacquer-frame go-font-display relative hidden max-w-[320px] items-center gap-2 rounded-lg px-3.5 py-2.5 text-sm shadow-lg sm:flex',
            whisper.tone === 'warn'
              ? 'border-rose-400/45 text-[var(--go-badge-rose-text)]'
              : 'text-[var(--go-text-1)]',
          ].join(' ')}
        >
          <button
            type="button"
            onClick={onOpenDrawer}
            className="relative min-h-7 min-w-0 flex-1 text-left leading-snug hover:underline"
          >
            <TouchTarget axis="vertical" />
            {renderWhisperText(whisper.text)}
          </button>
          <IconButton
            size="sm"
            onClick={() => onDismiss(whisper.id)}
            aria-label={t('game.whisperDismiss')}
          >
            <X className="h-3 w-3" />
          </IconButton>
        </div>
      )}

      <button
        type="button"
        onClick={onOpenDrawer}
        aria-label={t('game.openCoachDrawer')}
        title={t('game.openCoachDrawerTitle')}
        className="go-glass-panel relative grid h-12 w-12 place-items-center rounded-full border-[var(--go-accent-border)] transition hover:scale-105 active:scale-95"
      >
        <CharacterAvatar character="sai" mood={spiritMood} size="md" decorative />
      </button>
    </div>
  );
}
