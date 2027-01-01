import { describe, expect, it } from 'vitest';
import type { MoveFactSheet } from '../shared/types';
import {
  buildAppUrl,
  buildGamePath,
  buildReviewPath,
  createGameId,
  deleteLocalGame,
  loadLocalGameSnapshot,
  loadLocalPlayerProfile,
  loadRecentGames,
  parseAppRoute,
  parseGameIdFromPathname,
  parseMoveNumFromSearch,
  pruneOrphanGameSnapshots,
  resolveInitialGameRoute,
  saveLocalGameSnapshot,
  saveLocalPlayerProfile,
  upsertRecentGame,
} from '../src/core/gameRouter';
import {
  buildMistakeId,
  formatTacticalTagZh,
  recordMistakeFromFact,
} from '../src/core/mistakeBook';

describe('前端全路由解析与生成 (/, /g/:id, /review/:id?m=, /games, /drills, /stats)', () => {
  it('正确解析与生成 /g/:gameId 对弈路由及 ?m=手数 参数', () => {
    const id = createGameId();
    const path = buildGamePath(id);
    expect(path.startsWith('/g/g_')).toBe(true);
    expect(parseGameIdFromPathname(path)).toBe(id);

    const parsed = parseAppRoute(`${path}/`, '?m=42');
    expect(parsed).toEqual({
      view: 'play',
      gameId: id,
      moveNum: 42,
      drill: false,
    });
  });

  it('正确解析与生成 /review/:gameId 复盘路由及 ?m=手数&drill=1 参数', () => {
    const id = 'g_review_demo1';
    const reviewUrl = buildReviewPath(id, 33, true);
    expect(reviewUrl).toBe('/review/g_review_demo1?m=33&drill=1');

    const [pathname, search] = reviewUrl.split('?');
    const parsed = parseAppRoute(pathname!, `?${search}`);
    expect(parsed).toEqual({
      view: 'review',
      gameId: id,
      moveNum: 33,
      drill: true,
    });
    expect(parseGameIdFromPathname(pathname!)).toBe(id);
  });

  it('正确解析与生成 / 首页、/games 棋谱复盘、/drills 错题训练与 /stats 棋力分析路由', () => {
    expect(buildAppUrl({ view: 'home' })).toBe('/');
    expect(buildAppUrl({ view: 'games' })).toBe('/games');
    expect(buildAppUrl({ view: 'drills' })).toBe('/drills');
    expect(buildAppUrl({ view: 'stats' })).toBe('/stats');

    expect(parseAppRoute('/')).toEqual({
      view: 'home',
      gameId: null,
      moveNum: null,
      drill: false,
    });
    expect(parseAppRoute('/games')).toEqual({
      view: 'games',
      gameId: null,
      moveNum: null,
      drill: false,
    });
    expect(parseAppRoute('/drills/')).toEqual({
      view: 'drills',
      gameId: null,
      moveNum: null,
      drill: false,
    });
    expect(parseAppRoute('/stats')).toEqual({
      view: 'stats',
      gameId: null,
      moveNum: null,
      drill: false,
    });

    expect(parseMoveNumFromSearch('?m=-5')).toEqual({ moveNum: null, drill: false });
    expect(parseMoveNumFromSearch('?m=999')).toEqual({ moveNum: null, drill: false });
    expect(parseMoveNumFromSearch('?m=abc&drill=1')).toEqual({ moveNum: null, drill: true });

    expect(parseAppRoute('/g/ab')).toBeNull();
    expect(parseAppRoute('/review/x')).toBeNull();
    expect(parseAppRoute('/unknown')).toBeNull();
  });

  it('错题本仅收录达标的高价值失误手并映射中文棋理标签', () => {
    expect(formatTacticalTagZh('self_atari')).toBe('自撞一气');
    expect(formatTacticalTagZh('empty_triangle')).toBe('空三角愚形');

    const baseFact: MoveFactSheet = {
      moveNum: 33,
      mover: 'black',
      playerRankLabel: '15级',
      coachTier: 'beginner',
      phase: 'opening',
      playedCoord: 'S4',
      bestCoord: 'R4',
      grade: 'mistake',
      gradeLabelZh: '失误',
      ptLoss: 5.5,
      wrLossPct: 14,
      blackWinrateAfter: 38.2,
      blackScoreLeadAfter: -4.1,
      playedPv: ['P4', 'Q3'],
      bestPv: ['R4', 'S3'],
      tacticalTags: ['empty_triangle'],
      tacticalNotesZh: ['走出了空三角愚形'],
    };

    const recorded = recordMistakeFromFact({
      gameId: 'g_test_1',
      gameTitle: '人机对弈 (15级)',
      fact: baseFact,
    });
    expect(recorded).not.toBeNull();
    expect(recorded![0]?.id).toBe(buildMistakeId('g_test_1', 33));
    expect(recorded![0]?.bestCoord).toBe('R4');

    const ignoredGoodMove = recordMistakeFromFact({
      gameId: 'g_test_1',
      gameTitle: '人机对弈 (15级)',
      fact: { ...baseFact, moveNum: 35, grade: 'good', ptLoss: 0.6 },
    });
    expect(ignoredGoodMove).toBeNull();
  });

  it('pruneOrphanGameSnapshots 清理未登记的孤儿 sgf-v1:* 键并保留最近对局与活跃局', () => {
    const store = new Map<string, string>();
    const prevWindow = (globalThis as { window?: unknown }).window;
    const prevLocalStorage = (globalThis as { localStorage?: unknown }).localStorage;
    const mockStorage = {
      get length() {
        return store.size;
      },
      key(index: number) {
        return [...store.keys()][index] ?? null;
      },
      getItem(key: string) {
        return store.get(key) ?? null;
      },
      setItem(key: string, value: string) {
        store.set(key, value);
      },
      removeItem(key: string) {
        store.delete(key);
      },
    };
    (globalThis as { window?: unknown }).window = {};
    (globalThis as { localStorage?: unknown }).localStorage = mockStorage;
    try {
      store.set(
        'go-coach:recent-games-v1',
        JSON.stringify([
          { gameId: 'g_recent_1', title: 'R1', moveCount: 10, kyu: 15, playerColor: 'black', updatedAt: 100 },
        ]),
      );
      store.set('go-coach:sgf-v1:g_recent_1', '{"sgf":"(;GM[1])"}');
      store.set('go-coach:sgf-v1:g_active_1', '{"sgf":"(;GM[1])"}');
      store.set('go-coach:sgf-v1:g_orphan_1', '{"sgf":"(;GM[1])"}');
      store.set('go-coach:other-key', 'keep');

      const removed = pruneOrphanGameSnapshots(new Set(['g_active_1']));
      expect(removed).toBe(1);
      expect(store.has('go-coach:sgf-v1:g_recent_1')).toBe(true);
      expect(store.has('go-coach:sgf-v1:g_active_1')).toBe(true);
      expect(store.has('go-coach:sgf-v1:g_orphan_1')).toBe(false);
      expect(store.has('go-coach:other-key')).toBe(true);
    } finally {
      (globalThis as { window?: unknown }).window = prevWindow;
      (globalThis as { localStorage?: unknown }).localStorage = prevLocalStorage;
    }
  });

  it('gameRouter re-export 保持原存储外部 API 兼容并支撑活跃局路由回退', () => {
    const store = new Map<string, string>();
    const prevWindow = (globalThis as { window?: unknown }).window;
    const prevLocalStorage = (globalThis as { localStorage?: unknown }).localStorage;
    const mockStorage = {
      get length() {
        return store.size;
      },
      key(index: number) {
        return [...store.keys()][index] ?? null;
      },
      getItem(key: string) {
        return store.get(key) ?? null;
      },
      setItem(key: string, value: string) {
        store.set(key, value);
      },
      removeItem(key: string) {
        store.delete(key);
      },
    };
    (globalThis as { window?: unknown }).window = {
      location: { pathname: '/', search: '', hash: '' },
      history: { replaceState: () => {}, pushState: () => {} },
    };
    (globalThis as { localStorage?: unknown }).localStorage = mockStorage;
    try {
      saveLocalGameSnapshot('g_router_1', {
        sgf: '(;GM[1]FF[4]SZ[19];B[pd])',
        playerColor: 'black',
        opponentMode: 'ai',
        studyMode: false,
        updatedAt: 1000,
      });
      upsertRecentGame({
        gameId: 'g_router_1',
        title: 'Compat',
        moveCount: 1,
        kyu: 15,
        playerColor: 'black',
        opponentMode: 'ai',
        studyMode: false,
        updatedAt: 1000,
      });
      expect(loadRecentGames().map((g) => g.gameId)).toEqual(['g_router_1']);
      expect(loadLocalGameSnapshot('g_router_1')?.sgf).toContain('B[pd]');
      expect(resolveInitialGameRoute().gameId).toBe('g_router_1');

      saveLocalPlayerProfile({
        currentKyu: 12,
        wins: 1,
        losses: 0,
        streak: 1,
        bestKyu: 12,
        mistakeTagCounts: {},
      });
      expect(loadLocalPlayerProfile(15).currentKyu).toBe(12);
      expect(deleteLocalGame('g_router_1')).toEqual([]);
    } finally {
      (globalThis as { window?: unknown }).window = prevWindow;
      (globalThis as { localStorage?: unknown }).localStorage = prevLocalStorage;
    }
  });
});
