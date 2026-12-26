import React from 'react';
import {
  ArrowLeft,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Download,
  Link2,
  Plus,
  Swords,
} from 'lucide-react';
import type { AppRouteView } from '../core/gameRouter';

export interface WorkbenchHeaderProps {
  activeView: AppRouteView;
  gameTitle: string;
  drill: {
    mistakeMoveNum: number;
    gameTitle: string;
    hasPrev: boolean;
    hasNext: boolean;
    onBackToDrillsBook: () => void;
    onPrev: () => void;
    onNext: () => void;
    onViewOriginalReview: () => void;
  } | null;
  onSwitchPlay: () => void;
  onSwitchReview: () => void;
  onExportSgf: () => void;
  onShareLink: () => void;
  onOpenNewGame: () => void;
}

export const WorkbenchHeader: React.FC<WorkbenchHeaderProps> = ({
  activeView,
  gameTitle,
  drill,
  onSwitchPlay,
  onSwitchReview,
  onExportSgf,
  onShareLink,
  onOpenNewGame,
}) => {
  return (
    <div className="w-full shrink-0 border-b border-[#eae5dc] bg-[#fcfbf9] lg:pt-[var(--app-safe-top)]">
      <div className="flex h-12 w-full items-center justify-between gap-3 px-4 sm:px-6">
        {drill ? (
          <>
            <div className="flex min-w-0 items-center gap-2.5">
              <button
                type="button"
                onClick={drill.onBackToDrillsBook}
                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-xl border border-[#e5dfd4] bg-white px-2.5 text-xs font-medium text-stone-700 transition hover:bg-stone-50 hover:text-stone-900"
              >
                <ArrowLeft className="h-3.5 w-3.5 text-stone-500" />
                <span>错题本</span>
              </button>
              <span className="h-4 w-px shrink-0 bg-[#e5dfd4]" aria-hidden="true" />
              <h2 className="truncate text-sm font-bold text-stone-900">
                错题闯关 · 第 {drill.mistakeMoveNum} 手
              </h2>
              <span className="hidden truncate text-xs text-stone-400 md:inline">
                {drill.gameTitle}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                disabled={!drill.hasPrev}
                onClick={drill.onPrev}
                className="inline-flex h-8 items-center gap-1 rounded-xl border border-[#e5dfd4] bg-white px-2.5 text-xs font-medium text-stone-700 transition hover:bg-stone-50 disabled:opacity-35"
              >
                <ChevronLeft className="h-3.5 w-3.5 text-stone-500" />
                <span className="hidden sm:inline">上一题</span>
              </button>
              <button
                type="button"
                disabled={!drill.hasNext}
                onClick={drill.onNext}
                className="inline-flex h-8 items-center gap-1 rounded-xl border border-[#e5dfd4] bg-white px-2.5 text-xs font-medium text-stone-700 transition hover:bg-stone-50 disabled:opacity-35"
              >
                <span className="hidden sm:inline">下一题</span>
                <ChevronRight className="h-3.5 w-3.5 text-stone-500" />
              </button>
              <button
                type="button"
                onClick={drill.onViewOriginalReview}
                className="inline-flex h-8 items-center gap-1 rounded-xl border border-[#e5dfd4] bg-white px-2.5 text-xs font-medium text-stone-700 transition hover:bg-stone-50 hover:text-stone-900"
              >
                <BookOpen className="h-3.5 w-3.5 text-stone-500" />
                <span className="hidden sm:inline">查看原局</span>
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="flex min-w-0 items-center gap-3">
              <h2 className="truncate text-sm font-bold text-stone-900">{gameTitle}</h2>

              <div
                role="tablist"
                aria-label="当前棋局模式切换"
                className="inline-flex shrink-0 items-center rounded-xl border border-[#e5dfd4] bg-[#f2eee6] p-0.5 text-xs"
              >
                <button
                  type="button"
                  onClick={onSwitchPlay}
                  className={[
                    'inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold transition',
                    activeView === 'play'
                      ? 'bg-white text-[#c86d1f] shadow-2xs'
                      : 'text-stone-600 hover:text-stone-900',
                  ].join(' ')}
                >
                  <Swords className="h-3.5 w-3.5" /> 对弈
                </button>
                <button
                  type="button"
                  onClick={onSwitchReview}
                  className={[
                    'inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold transition',
                    activeView === 'review'
                      ? 'bg-white text-[#c86d1f] shadow-2xs'
                      : 'text-stone-600 hover:text-stone-900',
                  ].join(' ')}
                >
                  <BookOpen className="h-3.5 w-3.5" /> 复盘
                </button>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={onExportSgf}
                className="inline-flex h-8 items-center gap-1 rounded-xl border border-[#e5dfd4] bg-white px-2.5 text-xs font-medium text-stone-700 transition hover:bg-stone-50"
                title="导出本局标准 SGF 棋谱"
              >
                <Download className="h-3.5 w-3.5 text-stone-500" />
                <span className="hidden sm:inline">导出 SGF</span>
              </button>
              <button
                type="button"
                onClick={onShareLink}
                className="inline-flex h-8 items-center gap-1 rounded-xl border border-[#e5dfd4] bg-white px-2.5 text-xs font-medium text-stone-700 transition hover:bg-stone-50"
                title="复制当前局面链接"
              >
                <Link2 className="h-3.5 w-3.5 text-stone-500" />
                <span className="hidden sm:inline">分享链接</span>
              </button>
              <button
                type="button"
                onClick={onOpenNewGame}
                className="hidden h-8 items-center gap-1 rounded-xl bg-[#1c1b1a] px-3 text-xs font-semibold text-white transition hover:bg-stone-800 lg:inline-flex"
              >
                <Plus className="h-3.5 w-3.5" /> 新对局
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
