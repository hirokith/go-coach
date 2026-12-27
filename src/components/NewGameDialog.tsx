import React, { useEffect, useState } from 'react';
import { ChevronDown, Shuffle, Swords, X } from 'lucide-react';
import {
  clampKyu,
  describeChineseRankStage,
  formatStandardRank,
  type OpponentMode,
  type PlayerColor,
  STRONGEST_KYU,
  WEAKEST_KYU,
} from '../../shared/types';
import { IconButton, TouchTarget } from './ui/TouchControls';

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

const ALL_KYUS: number[] = [];
for (let k = WEAKEST_KYU; k >= STRONGEST_KYU; k--) ALL_KYUS.push(k);

const QUICK_RANK_PRESETS: ReadonlyArray<{ kyu: number; tag: string }> = [
  { kyu: 22, tag: '启蒙' },
  { kyu: 15, tag: '入门' },
  { kyu: 10, tag: '围空' },
  { kyu: 5, tag: '进阶' },
  { kyu: 0, tag: '初段' },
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

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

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
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-stone-100 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Swords className="h-4 w-4 text-stone-800" />
            <h3 className="text-base font-semibold text-stone-900">开启新对局</h3>
          </div>
          <IconButton size="md" onClick={onClose} aria-label="关闭弹窗">
            <X className="h-5 w-5" />
          </IconButton>
        </div>

        <div className="space-y-4 p-5 text-sm">
          {/* 0. 对弈模式切换 */}
          <div
            role="tablist"
            aria-label="对弈模式"
            className="grid grid-cols-2 rounded-xl border border-[#e8e2d7] bg-[#f3efe7] p-1 text-xs"
          >
            {(
              [
                { value: 'ai', label: '人机对弈' },
                { value: 'human', label: '人人对弈' },
              ] as const
            ).map((item) => {
              const selected = draftMode === item.value;
              return (
                <button
                  key={item.value}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setDraftMode(item.value)}
                  className={[
                    'relative inline-flex min-h-8 items-center justify-center rounded-lg transition',
                    selected
                      ? 'bg-white font-semibold text-stone-900 shadow-2xs'
                      : 'font-medium text-stone-600 hover:text-stone-900',
                  ].join(' ')}
                >
                  <TouchTarget axis="vertical" />
                  {item.label}
                </button>
              );
            })}
          </div>

          {draftMode === 'human' ? (
            <div className="space-y-3">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-stone-500">让子设置 (19路)</span>
                <div className="relative">
                  <select
                    value={draftHandicap}
                    onChange={(e) => setDraftHandicap(Number(e.target.value))}
                    className="w-full appearance-none rounded-xl border border-stone-200 bg-stone-50 py-2 pr-8 pl-3 text-sm font-medium text-stone-800 focus:border-stone-400 focus:bg-white focus:outline-none"
                  >
                    <option value={0}>分先 (贴 7.5 目)</option>
                    {[2, 3, 4, 5, 6, 7, 8, 9].map((h) => (
                      <option key={h} value={h}>
                        让 {h} 子
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    className="pointer-events-none absolute top-1/2 right-2.5 h-3.5 w-3.5 -translate-y-1/2 text-stone-400"
                    aria-hidden="true"
                  />
                </div>
              </label>
              <p className="rounded-xl bg-[#faf8f4] px-3 py-2 text-xs leading-relaxed text-stone-500">
                双人面对面轮流落子，也可在开局后点击「自由摆子」摆死活题试下。本局不计入个人排位与错题本。
              </p>
            </div>
          ) : (
            <>
              {/* 1. 国内陪练级段位 + 快捷档位 */}
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-3">
                  <label className="space-y-1">
                    <span className="text-xs font-medium text-stone-500">国内陪练级段位 (25级~6段)</span>
                    <div className="relative">
                      <select
                        value={draftKyu}
                        onChange={(e) => setDraftKyu(clampKyu(Number(e.target.value)))}
                        className="w-full appearance-none rounded-xl border border-stone-200 bg-stone-50 py-2 pr-8 pl-3 text-sm font-medium text-stone-800 focus:border-stone-400 focus:bg-white focus:outline-none"
                      >
                        {ALL_KYUS.map((k) => (
                          <option key={k} value={k}>
                            {formatStandardRank(k)} · {describeChineseRankStage(k)}
                          </option>
                        ))}
                      </select>
                      <ChevronDown
                        className="pointer-events-none absolute top-1/2 right-2.5 h-3.5 w-3.5 -translate-y-1/2 text-stone-400"
                        aria-hidden="true"
                      />
                    </div>
                  </label>

                  <label className="space-y-1">
                    <span className="text-xs font-medium text-stone-500">让子设置 (19路)</span>
                    <div className="relative">
                      <select
                        value={draftHandicap}
                        onChange={(e) => setDraftHandicap(Number(e.target.value))}
                        className="w-full appearance-none rounded-xl border border-stone-200 bg-stone-50 py-2 pr-8 pl-3 text-sm font-medium text-stone-800 focus:border-stone-400 focus:bg-white focus:outline-none"
                      >
                        <option value={0}>分先 (贴 7.5 目)</option>
                        {[2, 3, 4, 5, 6, 7, 8, 9].map((h) => (
                          <option key={h} value={h}>
                            让 {h} 子
                          </option>
                        ))}
                      </select>
                      <ChevronDown
                        className="pointer-events-none absolute top-1/2 right-2.5 h-3.5 w-3.5 -translate-y-1/2 text-stone-400"
                        aria-hidden="true"
                      />
                    </div>
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-stone-400">常用档位：</span>
                  {QUICK_RANK_PRESETS.map((p) => {
                    const active = draftKyu === p.kyu;
                    return (
                      <button
                        key={p.kyu}
                        type="button"
                        onClick={() => setDraftKyu(p.kyu)}
                        className={[
                          'relative inline-flex min-h-8 items-center rounded-full px-3 text-[11px] font-medium transition',
                          active
                            ? 'bg-[#1c1b1a] text-white'
                            : 'bg-stone-100 text-stone-600 hover:bg-stone-200',
                        ].join(' ')}
                      >
                        <TouchTarget axis="vertical" />
                        {formatStandardRank(p.kyu)}·{p.tag}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 2. 执子选择 */}
              <div className="space-y-1.5">
                <span className="text-xs font-medium text-stone-500">执子先后</span>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setDraftColor('black')}
                    className={[
                      'inline-flex items-center justify-center gap-1.5 rounded-xl border py-2.5 text-xs font-semibold transition',
                      draftColor === 'black'
                        ? 'border-stone-900 bg-stone-900 text-white'
                        : 'border-stone-200 bg-white text-stone-700 hover:bg-stone-50',
                    ].join(' ')}
                  >
                    <span className="h-3 w-3 rounded-full bg-stone-950 ring-1 ring-white/40" />
                    <span>{draftHandicap >= 2 ? '我执黑受让' : '我执黑先行'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setDraftColor('white')}
                    className={[
                      'inline-flex items-center justify-center gap-1.5 rounded-xl border py-2.5 text-xs font-semibold transition',
                      draftColor === 'white'
                        ? 'border-stone-900 bg-stone-900 text-white'
                        : 'border-stone-200 bg-white text-stone-700 hover:bg-stone-50',
                    ].join(' ')}
                  >
                    <span className="h-3 w-3 rounded-full bg-white ring-1 ring-stone-400" />
                    <span>{draftHandicap >= 2 ? '我执白让子' : '我执白后行'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setDraftColor('random')}
                    className={[
                      'inline-flex items-center justify-center gap-1.5 rounded-xl border py-2.5 text-xs font-semibold transition',
                      draftColor === 'random'
                        ? 'border-stone-900 bg-stone-900 text-white'
                        : 'border-stone-200 bg-white text-stone-700 hover:bg-stone-50',
                    ].join(' ')}
                  >
                    <Shuffle className="h-3.5 w-3.5" />
                    <span>随机猜先</span>
                  </button>
                </div>
                {draftHandicap >= 2 && (
                  <p className="text-[11px] text-stone-400">
                    让 {draftHandicap} 子对局将在星位预设黑子（黑贴 0.5 目），开局由白棋落第 1 手。
                  </p>
                )}
              </div>
            </>
          )}

          {/* 3. 底部确认栏 */}
          <div className="flex items-center justify-end gap-2 border-t border-stone-100 pt-3.5">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-stone-200 bg-white px-4 py-2 text-xs font-semibold text-stone-600 transition hover:bg-stone-50"
            >
              取消
            </button>
            <button
              type="submit"
              className="rounded-xl bg-[#1c1b1a] px-5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-stone-800"
            >
              开始对弈
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
