/**
 * 新开一局弹窗（NewGameDialog）
 *
 * 全面器物化改造，零原生 `<select>` / `<checkbox>`：
 * - 双层描金乌木漆匣 `<GameModalShell>` + 朱砂「弈局」方印 + 宋刻标题；
 * - 立体段位步进坛 + 五阶境界直达令牌；
 * - 九枚让子令牌阵 `<GameTokenPicker>` + 黑白云子先后手棋牌。
 */
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Minus, Plus, Shuffle, Swords } from 'lucide-react';
import {
  describeRankStageForLocale,
  formatStandardRankForLocale,
} from '../../shared/i18n';
import {
  getDefaultKomiForRuleset,
  GO_RULESETS,
  type GoRuleset,
  isTerritoryRuleset,
} from '../../shared/rules';
import {
  clampKyu,
  type OpponentMode,
  type PlayerColor,
  type PlayGuidanceMode,
  STRONGEST_KYU,
  WEAKEST_KYU,
} from '../../shared/types';
import { playUiTick } from '../core/gameSound';
import { useAppLocale } from '../i18n';
import { GameModalShell, GameTokenPicker } from './ui/GameModalShell';
import { Button, IconButton, TouchTarget } from './ui/TouchControls';

export interface NewGameDialogProps {
  open: boolean;
  currentKyu: number;
  playerColor: PlayerColor;
  handicap: number;
  defaultRuleset?: GoRuleset;
  playGuidanceMode?: PlayGuidanceMode;
  onClose: () => void;
  onStartNewGame: (opts: {
    opponentMode?: OpponentMode;
    guidanceMode?: PlayGuidanceMode;
    kyu: number;
    playerColor: PlayerColor;
    handicap: number;
    ruleset?: GoRuleset;
    komi?: number;
  }) => void;
}

type ColorChoice = PlayerColor | 'random';

export const NewGameDialog: React.FC<NewGameDialogProps> = ({
  open,
  currentKyu,
  playerColor,
  handicap,
  defaultRuleset = 'chinese',
  playGuidanceMode = 'guided',
  onClose,
  onStartNewGame,
}) => {
  const { t } = useTranslation();
  const locale = useAppLocale();
  const [draftMode, setDraftMode] = useState<OpponentMode>('ai');
  const [draftGuidanceMode, setDraftGuidanceMode] = useState<PlayGuidanceMode>(playGuidanceMode);
  const [draftKyu, setDraftKyu] = useState(currentKyu);
  const [draftColor, setDraftColor] = useState<ColorChoice>(playerColor);
  const [draftHandicap, setDraftHandicap] = useState(handicap);
  const [draftRuleset, setDraftRuleset] = useState<GoRuleset>(defaultRuleset);

  useEffect(() => {
    if (open) {
      setDraftMode('ai');
      setDraftGuidanceMode(playGuidanceMode);
      setDraftKyu(currentKyu);
      setDraftColor(playerColor);
      setDraftHandicap(handicap);
      setDraftRuleset(defaultRuleset);
    }
  }, [open, currentKyu, playerColor, handicap, defaultRuleset, playGuidanceMode]);

  const effectiveKomi = getDefaultKomiForRuleset(draftRuleset, draftHandicap);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (draftMode === 'human') {
      onStartNewGame({
        opponentMode: 'human',
        guidanceMode: draftGuidanceMode,
        kyu: draftKyu,
        playerColor: 'black',
        handicap: draftHandicap,
        ruleset: draftRuleset,
        komi: effectiveKomi,
      });
      onClose();
      return;
    }
    const resolvedColor: PlayerColor =
      draftColor === 'random' ? (Math.random() < 0.5 ? 'black' : 'white') : draftColor;
    onStartNewGame({
      opponentMode: 'ai',
      guidanceMode: draftGuidanceMode,
      kyu: draftKyu,
      playerColor: resolvedColor,
      handicap: draftHandicap,
      ruleset: draftRuleset,
      komi: effectiveKomi,
    });
    onClose();
  };

  const quickRankPresets = [
    { value: 22, label: formatStandardRankForLocale(22, locale), sublabel: t('newGame.preset22') },
    { value: 15, label: formatStandardRankForLocale(15, locale), sublabel: t('newGame.preset15') },
    { value: 10, label: formatStandardRankForLocale(10, locale), sublabel: t('newGame.preset10') },
    { value: 5, label: formatStandardRankForLocale(5, locale), sublabel: t('newGame.preset5') },
    { value: 0, label: formatStandardRankForLocale(0, locale), sublabel: t('newGame.preset0') },
  ];

  const handicapTokens = [
    { value: 0, label: t('newGame.evenGame') },
    ...[2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({
      value: n,
      label: t('newGame.handicapToken', { n }),
    })),
  ];

  return (
    <GameModalShell
      open={open}
      onClose={onClose}
      badgeZh={t('newGame.badge')}
      title={t('newGame.title')}
      icon={<Swords className="h-4.5 w-4.5" />}
      asForm
      onSubmit={handleSubmit}
      ariaLabel={t('newGame.title')}
    >
      <div className="space-y-4 overflow-y-auto px-6 py-4 text-sm">
        {/* 模式对决令牌 */}
        <GameTokenPicker
          ariaLabel={t('newGame.modeLabel')}
          columnsClass="grid-cols-2"
          value={draftMode}
          onChange={setDraftMode}
          options={[
            {
              value: 'ai',
              label: draftGuidanceMode === 'match' ? t('newGame.aiModeMatch') : t('newGame.aiMode'),
              sublabel:
                draftGuidanceMode === 'match'
                  ? t('newGame.aiModeMatchDesc')
                  : t('newGame.aiModeDesc'),
            },
            { value: 'human', label: t('newGame.humanMode'), sublabel: t('newGame.humanModeDesc') },
          ]}
        />

        {/* 指导棋 / 对战模式令牌（独立于 AI/双人、等级与规则） */}
        <div className="space-y-1.5">
          <span className="go-font-display text-xs font-semibold text-[var(--go-text-2)]">
            {t('newGame.guidanceModeLabel')}
          </span>
          <GameTokenPicker
            ariaLabel={t('newGame.guidanceModeAria')}
            columnsClass="grid-cols-2"
            value={draftGuidanceMode}
            onChange={setDraftGuidanceMode}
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

        {draftMode === 'ai' && (
          <>
            {/* 立体段位步进坛 + 五阶境界直达 */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-sm">
                <span className="go-font-display font-semibold text-[var(--go-text-2)]">
                  {t('newGame.strengthLabel')}
                </span>
                <span className="text-xs text-[var(--go-text-3)]">
                  {describeRankStageForLocale(draftKyu, locale)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3 rounded-md border border-[var(--go-accent-border)] bg-[var(--go-surface-2)]/75 px-3 py-2 shadow-[inset_0_2px_6px_rgba(0,0,0,0.35)]">
                <IconButton
                  tone="outlined"
                  size="md"
                  disabled={draftKyu >= WEAKEST_KYU}
                  onClick={() => {
                    playUiTick('switch');
                    setDraftKyu((k) => clampKyu(k + 1));
                  }}
                  aria-label={t('home.decreaseStrength')}
                >
                  <Minus className="h-4 w-4" />
                </IconButton>

                <span className="go-font-brush text-3xl leading-none text-[var(--go-accent-text)]">
                  {formatStandardRankForLocale(draftKyu, locale)}
                </span>

                <IconButton
                  tone="outlined"
                  size="md"
                  disabled={draftKyu <= STRONGEST_KYU}
                  onClick={() => {
                    playUiTick('switch');
                    setDraftKyu((k) => clampKyu(k - 1));
                  }}
                  aria-label={t('home.increaseStrength')}
                >
                  <Plus className="h-4 w-4" />
                </IconButton>
              </div>
              <GameTokenPicker
                ariaLabel={t('newGame.quickRankLabel')}
                columnsClass="grid-cols-5"
                value={draftKyu}
                onChange={(k) => setDraftKyu(clampKyu(k))}
                options={quickRankPresets}
              />
            </div>

            {/* 执子棋牌 */}
            <div className="space-y-2">
              <span className="go-font-display text-xs font-semibold text-[var(--go-text-2)]">
                {t('newGame.colorLabel')}
              </span>
              <div role="radiogroup" aria-label={t('newGame.selectColorAria')} className="grid grid-cols-3 gap-2">
                {(
                  [
                    {
                      value: 'black',
                      label: draftHandicap >= 2 ? t('newGame.playBlackHandicap') : t('newGame.playBlack'),
                      stone: 'black' as const,
                    },
                    {
                      value: 'white',
                      label: draftHandicap >= 2 ? t('newGame.playWhiteHandicap') : t('newGame.playWhite'),
                      stone: 'white' as const,
                    },
                    { value: 'random', label: t('newGame.playRandom'), stone: null },
                  ] as const
                ).map((item) => {
                  const selected = draftColor === item.value;
                  return (
                    <button
                      key={item.value}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => {
                        playUiTick('switch');
                        setDraftColor(item.value);
                      }}
                      className={[
                        'go-font-display relative flex min-h-11 flex-col items-center justify-center gap-1 rounded-md border px-2 py-2 text-xs transition-all duration-150',
                        selected
                          ? 'border-[var(--go-accent-border)] bg-[linear-gradient(180deg,rgba(255,190,94,0.28),rgba(180,92,16,0.2))] font-bold text-[var(--go-accent-text)] shadow-[0_2px_0_rgba(120,56,10,0.68),0_0_14px_-4px_rgba(255,168,72,0.5)]'
                          : 'border-[var(--go-line)] bg-[var(--go-surface-2)]/70 font-medium text-[var(--go-text-2)] shadow-[0_2px_0_rgba(0,0,0,0.3)] hover:border-[var(--go-accent-border)]',
                      ].join(' ')}
                    >
                      <TouchTarget axis="vertical" />
                      {item.stone ? (
                        <span
                          className={[
                            'h-4 w-4 rounded-full shadow-[0_2px_4px_rgba(0,0,0,0.5)]',
                            item.stone === 'black'
                              ? 'bg-[radial-gradient(circle_at_35%_30%,#6b7280,#18181b_55%,#050507)] ring-1 ring-white/25'
                              : 'bg-[radial-gradient(circle_at_35%_30%,#ffffff,#f3efe6_62%,#beb6a6)] ring-1 ring-stone-400/50',
                          ].join(' ')}
                        />
                      ) : (
                        <Shuffle className="h-4 w-4 text-[var(--go-accent)]" />
                      )}
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </>
        )}

        {/* 计分规则选择 */}
        <div className="space-y-2">
          <span className="go-font-display text-xs font-semibold text-[var(--go-text-2)]">
            {t('newGame.rulesetLabel')}
          </span>
          <GameTokenPicker
            ariaLabel={t('newGame.rulesetLabel')}
            columnsClass="grid-cols-3"
            value={draftRuleset}
            onChange={setDraftRuleset}
            options={GO_RULESETS.map((r) => ({
              value: r,
              label: t(`common.rulesets.${r}`),
              sublabel: r === 'chinese' ? '7.5' : '6.5',
            }))}
          />
        </div>

        {/* 让子令牌阵 */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-sm">
            <span className="go-font-display font-semibold text-[var(--go-text-2)]">
              {t('newGame.handicapLabel')}
            </span>
            <span className="text-xs text-[var(--go-text-3)]">
              {draftHandicap >= 2
                ? isTerritoryRuleset(draftRuleset)
                  ? t('newGame.ruleHintHandicapTerritory', { n: draftHandicap, komi: effectiveKomi })
                  : t('newGame.ruleHintHandicapChinese', { n: draftHandicap, komi: effectiveKomi })
                : t('newGame.ruleHintEven', { komi: effectiveKomi })}
            </span>
          </div>
          <GameTokenPicker
            ariaLabel={t('newGame.selectHandicapAria')}
            columnsClass="grid-cols-5 sm:grid-cols-9"
            value={draftHandicap}
            onChange={setDraftHandicap}
            options={handicapTokens}
          />
        </div>

        {/* 底部主战开局键 */}
        <div className="flex items-center justify-end gap-2.5 pt-2">
          <Button variant="secondary" size="md" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" variant="primary" size="md" className="min-w-[140px] gap-2">
            <Swords className="h-4 w-4" />
            <span>{t('newGame.start')}</span>
          </Button>
        </div>
      </div>
    </GameModalShell>
  );
};
