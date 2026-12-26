import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Download,
  Link2,
  MoreHorizontal,
  Plus,
  Swords,
} from 'lucide-react';
import type { AppRouteView } from '../core/gameRouter';
import { Button, IconButton, TouchTarget } from './ui/TouchControls';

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

function compactPlayHeaderTitle(title: string, activeView: AppRouteView): string {
  if (activeView !== 'play') return title;
  const match = /^人机对弈\s*[（(](.+)[)）]$/.exec(title.trim());
  return match?.[1]?.trim() || title;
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
  const [moreOpen, setMoreOpen] = useState(false);
  const moreContainerRef = useRef<HTMLDivElement>(null);
  const moreTriggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const focusFirstOnOpenRef = useRef(false);

  useEffect(() => {
    if (!moreOpen) return;
    if (focusFirstOnOpenRef.current) {
      focusFirstOnOpenRef.current = false;
      const firstItem = menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)');
      firstItem?.focus();
    }

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (moreContainerRef.current && !moreContainerRef.current.contains(target)) {
        setMoreOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setMoreOpen(false);
        moreTriggerRef.current?.focus();
        return;
      }
      if (!menuRef.current) return;
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
      const items = Array.from(
        menuRef.current.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)'),
      );
      if (items.length === 0) return;
      e.preventDefault();
      const idx = items.indexOf(document.activeElement as HTMLButtonElement);
      let nextIdx = 0;
      if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = items.length - 1;
      else if (e.key === 'ArrowDown') nextIdx = idx < 0 ? 0 : (idx + 1) % items.length;
      else nextIdx = idx <= 0 ? items.length - 1 : idx - 1;
      items[nextIdx]?.focus();
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [moreOpen]);

  const handleTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!moreOpen) {
        focusFirstOnOpenRef.current = true;
        setMoreOpen(true);
      } else {
        const firstItem = menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)');
        firstItem?.focus();
      }
    }
  };

  const displayTitle = compactPlayHeaderTitle(gameTitle, activeView);

  return (
    <div className="w-full shrink-0 rounded-t-2xl border-b border-stone-100 bg-[#fcfbf9]">
      <div className="flex min-h-12 w-full items-center justify-between gap-2 px-3 py-1.5">
        {drill ? (
          <>
            <div className="flex min-w-0 items-center gap-1.5">
              <Button
                variant="secondary"
                size="sm"
                onClick={drill.onBackToDrillsBook}
                className="px-2.5"
              >
                <ArrowLeft className="h-3.5 w-3.5 text-stone-500" />
                <span>错题本</span>
              </Button>
              <h2
                className="truncate text-xs font-bold text-stone-900"
                title={`${drill.gameTitle} · 第 ${drill.mistakeMoveNum} 手`}
              >
                第 {drill.mistakeMoveNum} 手
              </h2>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <IconButton
                tone="outlined"
                size="md"
                disabled={!drill.hasPrev}
                onClick={drill.onPrev}
                title="上一题"
                aria-label="上一题"
              >
                <ChevronLeft className="h-4 w-4 text-stone-500" />
              </IconButton>
              <IconButton
                tone="outlined"
                size="md"
                disabled={!drill.hasNext}
                onClick={drill.onNext}
                title="下一题"
                aria-label="下一题"
              >
                <ChevronRight className="h-4 w-4 text-stone-500" />
              </IconButton>
              <Button
                variant="secondary"
                size="sm"
                onClick={drill.onViewOriginalReview}
                title="查看原局复盘"
                className="px-2.5"
              >
                <BookOpen className="h-3.5 w-3.5 text-stone-500" />
                <span>原局</span>
              </Button>
            </div>
          </>
        ) : (
          <>
            <div className="flex min-w-0 items-center gap-2">
              <div
                role="tablist"
                aria-label="当前棋局模式切换"
                className="inline-flex min-h-8 shrink-0 items-center rounded-xl border border-[#e5dfd4] bg-[#f2eee6] p-0.5 text-xs any-pointer-coarse:min-h-9"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeView === 'play'}
                  onClick={onSwitchPlay}
                  className={[
                    'relative inline-flex min-h-7 items-center gap-1 rounded-lg px-2.5 font-semibold transition any-pointer-coarse:min-h-8',
                    activeView === 'play'
                      ? 'bg-white text-[#c86d1f] shadow-2xs'
                      : 'text-stone-600 hover:text-stone-900',
                  ].join(' ')}
                >
                  <TouchTarget axis="vertical" />
                  <Swords className="h-3.5 w-3.5" /> 对弈
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeView === 'review'}
                  onClick={onSwitchReview}
                  className={[
                    'relative inline-flex min-h-7 items-center gap-1 rounded-lg px-2.5 font-semibold transition any-pointer-coarse:min-h-8',
                    activeView === 'review'
                      ? 'bg-white text-[#c86d1f] shadow-2xs'
                      : 'text-stone-600 hover:text-stone-900',
                  ].join(' ')}
                >
                  <TouchTarget axis="vertical" />
                  <BookOpen className="h-3.5 w-3.5" /> 复盘
                </button>
              </div>

              <h2
                className="truncate text-xs font-semibold text-stone-700"
                title={gameTitle}
              >
                {displayTitle}
              </h2>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <Button
                variant="primary"
                size="sm"
                onClick={onOpenNewGame}
                className="hidden px-2.5 lg:inline-flex"
              >
                <Plus className="h-3.5 w-3.5" /> 新对局
              </Button>

              <div ref={moreContainerRef} className="relative">
                <IconButton
                  ref={moreTriggerRef}
                  tone="outlined"
                  size="md"
                  onClick={() => setMoreOpen((v) => !v)}
                  onKeyDown={handleTriggerKeyDown}
                  aria-haspopup="menu"
                  aria-expanded={moreOpen}
                  aria-label="更多对局操作"
                  title="更多操作（导出 / 分享）"
                  className={moreOpen ? 'border-stone-300 bg-stone-100 text-stone-900' : ''}
                >
                  <MoreHorizontal className="h-4 w-4" />
                </IconButton>

                {moreOpen && (
                  <div
                    ref={menuRef}
                    role="menu"
                    aria-label="更多对局操作"
                    className="absolute top-full right-0 z-40 mt-1.5 w-44 rounded-xl border border-stone-200/90 bg-white py-1 text-xs shadow-lg"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMoreOpen(false);
                        moreTriggerRef.current?.focus();
                        onExportSgf();
                      }}
                      className="flex min-h-9 w-full items-center gap-2 px-3 py-2 text-left text-stone-700 transition hover:bg-stone-50 focus:bg-stone-50 focus:outline-none"
                    >
                      <Download className="h-3.5 w-3.5 text-stone-500" />
                      <span>导出 SGF 棋谱</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMoreOpen(false);
                        moreTriggerRef.current?.focus();
                        onShareLink();
                      }}
                      className="flex min-h-9 w-full items-center gap-2 px-3 py-2 text-left text-stone-700 transition hover:bg-stone-50 focus:bg-stone-50 focus:outline-none"
                    >
                      <Link2 className="h-3.5 w-3.5 text-stone-500" />
                      <span>复制分享链接</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
