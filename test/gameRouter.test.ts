import { describe, expect, it } from 'vitest';
import type { MoveFactSheet } from '../shared/types';
import {
  buildAppUrl,
  buildGamePath,
  buildReviewPath,
  createGameId,
  parseAppRoute,
  parseGameIdFromPathname,
  parseMoveNumFromSearch,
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

  it('错题本仅收录亏损 ≥ 2.0 目的失误手并映射中文棋理标签', () => {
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
});
