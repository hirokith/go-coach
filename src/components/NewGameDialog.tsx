/**
 * 设局开战匣（NewGameDialog）
 *
 * 全面器物化改造，零原生 `<select>` / `<checkbox>`：
 * - 双层描金乌木漆匣 `<GameModalShell>` + 朱砂「弈局」方印 + 宋刻标题；
 * - 立体段位步进坛 + 五阶境界直达令牌；
 * - 九枚让子令牌阵 `<GameTokenPicker>` + 黑白云子先后手棋牌。
 */
import React, { useEffect, useState } from 'react';
import { Minus, Plus, Shuffle, Swords } from 'lucide-react';
import {
  clampKyu,
  describeChineseRankStage,
  formatStandardRank,
  type OpponentMode,
  type PlayerColor,
  STRONGEST_KYU,
  WEAKEST_KYU,
} from '../../shared/types';
import { playUiTick } from '../core/gameSound';
import { GameModalShell, GameTokenPicker } from './ui/GameModalShell';
import { Button, IconButton, TouchTarget } from './ui/TouchControls';

export interface NewGameDialogProps {
  open: boolean;
  currentKyu: number;
  playerColor: PlayerColor;
  handicap: number;
  onClose: () => void;
  onStartNewGame: (opts: {
    opponentMode?: OpponentMode;
    kyu: number;
    playerColor: PlayerColor;
    handicap: number;
  }) => void;
}

const QUICK_RANK_PRESETS: ReadonlyArray<{ value: number; label: string; sublabel: string }> = [
  { value: 22, label: '22级', sublabel: '启蒙' },
  { value: 15, label: '15级', sublabel: '入门' },
  { value: 10, label: '10级', sublabel: '围空' },
  { value: 5, label: '5级', sublabel: '进阶' },
  { value: 0, label: '1段', sublabel: '初段' },
];

const HANDICAP_TOKENS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 0, label: '分先' },
  { value: 2, label: '让2' },
  { value: 3, label: '让3' },
  { value: 4, label: '让4' },
  { value: 5, label: '让5' },
  { value: 6, label: '让6' },
  { value: 7, label: '让7' },
  { value: 8, label: '让8' },
  { value: 9, label: '让9' },
];

type ColorChoice = PlayerColor | 'random';

export const NewGameDialog: React.FC<NewGameDialogProps> = ({
  open,
  currentKyu,
  playerColor,
  handicap,
  onClose,
  onStartNewGame,
}) => {
  const [draftMode, setDraftMode] = useState<OpponentMode>('ai');
  const [draftKyu, setDraftKyu] = useState(currentKyu);
  const [draftColor, setDraftColor] = useState<ColorChoice>(playerColor);
  const [draftHandicap, setDraftHandicap] = useState(handicap);

  useEffect(() => {
    if (open) {
      setDraftMode('ai');
      setDraftKyu(currentKyu);
      setDraftColor(playerColor);
      setDraftHandicap(handicap);
    }
  }, [open, currentKyu, playerColor, handicap]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (draftMode === 'human') {
      onStartNewGame({
        opponentMode: 'human',
        kyu: draftKyu,
        playerColor: 'black',
        handicap: draftHandicap,
      });
      onClose();
      return;
    }
    const resolvedColor: PlayerColor =
      draftColor === 'random' ? (Math.random() < 0.5 ? 'black' : 'white') : draftColor;
    onStartNewGame({
      opponentMode: 'ai',
      kyu: draftKyu,
      playerColor: resolvedColor,
      handicap: draftHandicap,
    });
    onClose();
  };

  return (
    <GameModalShell
      open={open}
      onClose={onClose}
      badgeZh="弈局"
      title="设局开战"
      icon={<Swords className="h-4.5 w-4.5" />}
      asForm
      onSubmit={handleSubmit}
      ariaLabel="设局开战"
    >
      <div className="space-y-4 overflow-y-auto px-6 py-4 text-sm">
        {/* 模式对决令牌 */}
        <GameTokenPicker
          ariaLabel="对弈模式"
          columnsClass="grid-cols-2"
          value={draftMode}
          onChange={setDraftMode}
          options={[
            { value: 'ai', label: '排位人机试炼', sublabel: '计入段位与错题' },
            { value: 'human', label: '同屏双人博弈', sublabel: '可自由摆题试下' },
          ]}
        />

        {draftMode === 'ai' && (
          <>
            {/* 立体段位步进坛 + 五阶境界直达 */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="go-font-display font-semibold text-[var(--go-text-2)]">对手棋力</span>
                <span className="text-[11px] text-[var(--go-text-3)]">
                  {describeChineseRankStage(draftKyu)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--go-accent-border)] bg-[var(--go-surface-2)]/75 px-3 py-2 shadow-[inset_0_2px_6px_rgba(0,0,0,0.35)]">
                <IconButton
                  tone="outlined"
                  size="md"
                  disabled={draftKyu >= WEAKEST_KYU}
                  onClick={() => {
                    playUiTick('switch');
                    setDraftKyu((k) => clampKyu(k + 1));
                  }}
                  aria-label="降低对手棋力"
                >
                  <Minus className="h-4 w-4" />
                </IconButton>

                <span className="go-font-brush text-3xl leading-none text-[var(--go-accent-text)]">
                  {formatStandardRank(draftKyu)}
                </span>

                <IconButton
                  tone="outlined"
                  size="md"
                  disabled={draftKyu <= STRONGEST_KYU}
                  onClick={() => {
                    playUiTick('switch');
                    setDraftKyu((k) => clampKyu(k - 1));
                  }}
                  aria-label="提高对手棋力"
                >
                  <Plus className="h-4 w-4" />
                </IconButton>
              </div>
              <GameTokenPicker
                ariaLabel="快速选择棋力境界"
                columnsClass="grid-cols-5"
                value={draftKyu}
                onChange={(k) => setDraftKyu(clampKyu(k))}
                options={QUICK_RANK_PRESETS}
              />
            </div>

            {/* 执子棋牌 */}
            <div className="space-y-2">
              <span className="go-font-display text-xs font-semibold text-[var(--go-text-2)]">
                猜先执子
              </span>
              <div role="radiogroup" aria-label="选择执子颜色" className="grid grid-cols-3 gap-2">
                {(
                  [
                    {
                      value: 'black',
                      label: draftHandicap >= 2 ? '执黑受让' : '执黑先行',
                      stone: 'black' as const,
                    },
                    {
                      value: 'white',
                      label: draftHandicap >= 2 ? '执白让子' : '执白后行',
                      stone: 'white' as const,
                    },
                    { value: 'random', label: '猜先随机', stone: null },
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
                        'relative flex min-h-11 flex-col items-center justify-center gap-1 rounded-xl border px-2 py-2 text-[11px] transition-all duration-150',
                        selected
                          ? 'go-font-display border-[var(--go-accent-border)] bg-[linear-gradient(180deg,rgba(255,190,94,0.28),rgba(180,92,16,0.2))] font-bold text-[var(--go-accent-text)] shadow-[0_2px_0_rgba(120,56,10,0.68),0_0_14px_-4px_rgba(255,168,72,0.5)]'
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

        {/* 让子令牌阵 */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="go-font-display font-semibold text-[var(--go-text-2)]">
              让子规制（十九路）
            </span>
            <span className="text-[11px] text-[var(--go-text-3)]">
              {draftHandicap >= 2 ? `让 ${draftHandicap} 子 · 贴 0.5 目` : '分先 · 黑贴 7.5 目'}
            </span>
          </div>
          <GameTokenPicker
            ariaLabel="让子设置"
            columnsClass="grid-cols-5 sm:grid-cols-9"
            value={draftHandicap}
            onChange={setDraftHandicap}
            options={HANDICAP_TOKENS}
          />
        </div>

        {draftMode === 'human' && (
          <p className="rounded-xl border border-[var(--go-line)] bg-[var(--go-surface-2)]/55 px-3 py-2 text-xs leading-relaxed text-[var(--go-text-2)]">
            双人面对面轮流落子，也可在开局后点击底部「摆子」摆设死活题与定式推演。本局不计入排位与错题本。
          </p>
        )}

        {/* 底部主战开局键 */}
        <div className="flex items-center justify-end gap-2.5 pt-2">
          <Button variant="secondary" size="md" onClick={onClose}>
            暂不入局
          </Button>
          <Button type="submit" variant="primary" size="md" className="min-w-[140px] gap-2">
            <Swords className="h-4 w-4" />
            <span>奉子开局</span>
          </Button>
        </div>
      </div>
    </GameModalShell>
  );
};
