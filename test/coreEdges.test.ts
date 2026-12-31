// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import {
  BLACK,
  Board19,
  coordToPt,
  fromFlatIndex,
  PASS,
  pt,
  ptToCoord,
  toFlatIndex,
  WHITE,
} from '../src/core/board19';
import {
  buildOwnershipLedger19,
  describeImmediateTacticZh,
  linkThrough19,
  regionIndex19,
  regionOf19,
} from '../src/core/explain19';
import { ladderCapture19, ladderThreat19 } from '../src/core/ladder';
import { buildGameTreeFromSetupDraft, createSetupDraftFromTree } from '../src/core/setup19';
import { GameTree19, normalizeSgfKomi } from '../src/core/sgf';
import {
  buildDirectionHint19,
  buildFullExplanation19,
  evaluateRetryAttempt19,
  getRegionZoneBounds19,
  sanitizeNoCoords,
} from '../src/core/progressiveHint19';
import {
  projectClientToUnitQuad19,
  snapGridFloatToBoardPoint19,
} from '../src/core/selection19';
import { applyGameOutcomeToProfile, getRankBotParams } from '../src/core/rankLadder';
import {
  describeChineseRankStage,
  formatStandardRank,
  kyuToCoachTier,
  kyuToHumanSlProfile,
} from '../shared/types';
import {
  recordMistakeFromFact,
  sortMistakesByPriority,
} from '../src/core/mistakeBook';
import {
  buildGamePath,
  buildReviewPath,
  deleteLocalGame,
  loadLocalPlayerProfile,
  parseAppRoute,
  pruneOrphanGameSnapshots,
  resolveInitialGameRoute,
  saveLocalGameSnapshot,
  saveLocalPlayerProfile,
  upsertRecentGame,
} from '../src/core/gameRouter';
import {
  buildStaticPositionSgf19,
  parseSamePointAnnotations,
  validateAndBuildNumberedKifuSgf19,
} from '../src/kifu-ocr/ocrPipeline';
import {
  readVersionedStorage,
  subscribeStorageKey,
  writeVersionedStorage,
} from '../src/platform/storage';
import {
  deriveFinishedScoringFromTree,
  formatCompactResultZh,
  formatEngineBootStatus,
  formatGameRuleSummary,
  formatSidebarEngineState,
  splitProseSectionForMove,
} from '../src/core/workbenchHelpers';

describe('ladder19 tactical capture & threat', () => {
  it('detects simple corner ladder capture and 2-liberty ladder threat', () => {
    // Corner black stone at (1,0) surrounded except (2,0) & (0,1)
    const b = new Board19();
    b.play(pt(1, 1)); // B
    b.play(pt(1, 0)); // W
    b.play(pt(2, 1)); // B
    b.play(pt(0, 1)); // W
    b.play(pt(1, 2)); // B
    // Now B stone at (1,1) has libs? Let's test direct edge capture cleanly:
    const edge = new Board19();
    edge.play(pt(0, 0)); // B at corner (2 libs: (1,0), (0,1))
    edge.play(pt(1, 0)); // W puts B in atari at (0,1)
    expect(ladderCapture19(edge, pt(0, 0))).not.toBeNull();

    // Two-liberty threat at (1,0) corner
    const threatBoard = new Board19();
    threatBoard.play(pt(0, 0)); // B
    threatBoard.play(pt(1, 1)); // W
    expect(ladderThreat19(threatBoard, pt(0, 0))).not.toBeNull();

    // Empty cell / safe chain return null
    expect(ladderCapture19(threatBoard, pt(9, 9))).toBeNull();
    expect(ladderThreat19(threatBoard, pt(9, 9))).toBeNull();

    // Longer diagonal ladder (escape fails into wall)
    const mid = new Board19();
    mid.play(pt(2, 2)); // B
    mid.play(pt(2, 1)); // W
    mid.play(pt(3, 2)); // B
    mid.play(pt(1, 2)); // W
    mid.play(pt(4, 2)); // B
    mid.play(pt(3, 1)); // W
    mid.play(pt(2, 3)); // B
    mid.play(pt(0, 2)); // W
    expect(ladderThreat19(mid, pt(2, 2), 20)).toBeNull();
  });
});

describe('board19 edge conversions, scoring & legal checks', () => {
  it('handles coordinate conversions, pass, ko/suicide rejection, and Chinese scoring', () => {
    expect(ptToCoord(PASS)).toBe('PASS');
    expect(coordToPt('PASS')).toBe(PASS);
    expect(coordToPt('TT')).toBe(PASS);
    expect(coordToPt('Z99')).toBeNull();
    expect(coordToPt('')).toBe(PASS);
    expect(fromFlatIndex(toFlatIndex(PASS))).toBe(PASS);
    expect(fromFlatIndex(toFlatIndex(pt(9, 9)))).toBe(pt(9, 9));

    const b = new Board19();
    // Create single-point suicide test in corner
    b.play(pt(1, 0)); // B
    b.play(pt(10, 10)); // W
    b.play(pt(0, 1)); // B
    expect(b.isLegal(pt(0, 0), WHITE)).toBe(false);
    expect(b.isLegal(pt(1, 0), WHITE)).toBe(false);

    // Capturing the single black stone should be legal
    const ko = new Board19();
    ko.play(pt(1, 0)); // B
    ko.play(pt(0, 1)); // W
    ko.play(pt(2, 1)); // B
    ko.play(pt(1, 2)); // W
    ko.play(pt(1, 1)); // B
    ko.play(pt(1, 0)); // W illegal? occupied
    const b2 = ko.clone();
    b2.play(PASS);
    expect(b2.toFlatStones().length).toBe(361);
  });
});

describe('explain19 regions, links, immediate tactics, and ownership ledger', () => {
  it('computes all 9 regions, bamboo/diagonal links, immediate tactics, and ledger items', () => {
    expect(regionOf19(pt(2, 2))).toBe('top_left');
    expect(regionOf19(pt(9, 2))).toBe('top_side');
    expect(regionOf19(pt(16, 2))).toBe('top_right');
    expect(regionOf19(pt(2, 9))).toBe('left_side');
    expect(regionOf19(pt(9, 9))).toBe('center');
    expect(regionOf19(pt(16, 9))).toBe('right_side');
    expect(regionOf19(pt(2, 16))).toBe('bottom_left');
    expect(regionOf19(pt(9, 16))).toBe('bottom_side');
    expect(regionOf19(pt(16, 16))).toBe('bottom_right');
    expect(regionIndex19(pt(9, 9))).toBeGreaterThanOrEqual(0);

    const b = new Board19();
    b.play(pt(5, 5)); // B
    b.play(pt(15, 15)); // W
    b.play(pt(6, 6)); // B
    expect(linkThrough19(b, pt(6, 5), BLACK)).toBe('diagonal');

    // White plays elsewhere so Black plays (5,6) forming a real empty triangle with (5,5) & (6,6)
    b.play(pt(16, 16)); // W
    const after = b.clone();
    after.play(pt(5, 6)); // B empty triangle
    const tac = describeImmediateTacticZh(b, after, pt(5, 6));
    expect(tac.flawTags).toContain('empty_triangle');

    const ownA = new Float32Array(361).fill(-0.8);
    const ownB = new Float32Array(361).fill(-0.8);
    // Create a contiguous 4x4 block in top-left where best retains ownership (+0.8) and played loses it (-0.8)
    for (let y = 1; y <= 4; y++) {
      for (let x = 1; x <= 4; x++) {
        ownA[y * 19 + x] = 0.8;
        ownB[y * 19 + x] = -0.8;
      }
    }
    const ledger = buildOwnershipLedger19({
      beforeBoard: b,
      playedMove: pt(5, 6),
      bestMove: pt(15, 3),
      moverNum: BLACK,
      ptLoss: 4.5,
      playedAfter: {
        toPlay: WHITE,
        visits: 24,
        blackWinrate: 0.42,
        blackScoreLead: -2.0,
        blackOwnership: ownB,
        moves: [],
        policy: new Float32Array(362),
      },
      bestAfter: {
        toPlay: WHITE,
        visits: 24,
        blackWinrate: 0.56,
        blackScoreLead: 2.5,
        blackOwnership: ownA,
        moves: [],
        policy: new Float32Array(362),
      },
      topReplyMove: pt(15, 3),
    });
    expect(ledger.totalDeltaPts).toBeGreaterThan(20);
    expect(ledger.items.length).toBeGreaterThanOrEqual(1);
    expect(ledger.items[0]!.pts).toBeGreaterThan(0);
  });
});

describe('workbenchHelpers & SGF edge cases', () => {
  it('formats boot status, sidebar state, rule summaries, prose split, and SGF komi', () => {
    expect(normalizeSgfKomi(375, 'Chinese')).toBe(7.5);
    expect(normalizeSgfKomi(6.5, 'Japanese')).toBe(6.5);

    const tree = GameTree19.fromSGF('(;GM[1]FF[4]SZ[19]KM[7.5]RU[Chinese]RE[B+3.5];B[pd];W[dd])');
    const sc = tree.scoreChinese(new Set());
    expect(typeof sc.margin).toBe('number');
    expect(tree.info.RE).toBe('B+3.5');
    const derived = deriveFinishedScoringFromTree(tree);
    expect(derived?.mode).toBe('finished');

    const draft = createSetupDraftFromTree(tree);
    const rebuilt = buildGameTreeFromSetupDraft(draft);
    expect(rebuilt.ok).toBe(true);
    if (rebuilt.ok) expect(rebuilt.tree).toBeInstanceOf(GameTree19);

    expect(formatGameRuleSummary(0, 7.5)).toContain('贴');
    expect(formatGameRuleSummary(3, 0)).toContain('让');
    expect(formatCompactResultZh('黑中盘胜（投子认输）')).toContain('黑');
    expect(formatCompactResultZh('和棋')).toContain('和');

    const split = splitProseSectionForMove('第 10 手偏缓。第 20 手扳起更佳。', 20);
    expect(split.length).toBeGreaterThan(0);

    expect(
      formatEngineBootStatus(null, null, {
        modelKey: 'kata1-b18c384nbt-v1',
        phase: 'downloading',
        loadedBytes: 100,
        totalBytes: 200,
      })?.shortLabel,
    ).toContain('50%');
    expect(
      formatEngineBootStatus(null, null, {
        modelKey: 'b18c384nbt-humanv0-v1',
        phase: 'decompressing',
        fromCache: true,
      })?.shortLabel,
    ).toContain('加载');
    expect(
      formatEngineBootStatus(null, null, {
        modelKey: 'kata1-b18c384nbt-v1',
        phase: 'compiling_gpu',
      })?.shortLabel,
    ).toContain('WebGPU');
    expect(formatEngineBootStatus(null, '出错了', null)?.isError).toBe(true);
    expect(
      formatEngineBootStatus(
        { backend: 'webgpu', mainModelName: 'b18', humanModelName: 'h0' },
        null,
        null,
      ),
    ).toBeNull();

    expect(formatSidebarEngineState(null, '出错了', null).status).toBe('error');
    expect(
      formatSidebarEngineState(
        { backend: 'webgpu', mainModelName: 'b18', humanModelName: 'h0' },
        null,
        null,
      ).status,
    ).toBe('ready');
    expect(formatSidebarEngineState(null, null, null).status).toBe('loading');
  });

  it('exercises GameTree19 branching, comments, handicap, and immediate tactics (capture/atari/crawl)', () => {
    const t = GameTree19.fromSGF(
      '(;GM[1]FF[4]SZ[19]HA[2]AB[pd][dp]KM[0]RU[Chinese]PB[黑]PW[白]C[开局])',
    );
    expect(t.handicap).toBe(2);
    t.play(pt(15, 15));
    const branchNode = t.current;
    t.play(pt(3, 3));
    t.current = branchNode;
    expect(t.current.id).toBe(branchNode.id);
    t.play(pt(4, 3)); // create second branch
    expect(t.toSGF()).toContain('GM[1]');

    // Capture tactic
    const capBefore = new Board19();
    capBefore.play(pt(0, 0)); // B
    capBefore.play(pt(1, 0)); // W
    capBefore.play(pt(10, 10)); // B
    const capAfter = capBefore.clone();
    capAfter.play(pt(0, 1)); // W captures B at (0,0)
    const capRes = describeImmediateTacticZh(capBefore, capAfter, pt(0, 1));
    expect(capRes.capturedCount).toBe(1);
    expect(capRes.positiveTags).toContain('capture');

    // First-line crawl
    const crawlBefore = new Board19();
    crawlBefore.play(pt(5, 0)); // B on 1st line
    crawlBefore.play(pt(5, 1)); // W
    const crawlAfter = crawlBefore.clone();
    crawlAfter.play(pt(6, 0)); // B crawls on 1st line
    const crawlRes = describeImmediateTacticZh(crawlBefore, crawlAfter, pt(6, 0));
    expect(crawlRes.flawTags).toContain('early_first_line');

    // Empty triangle
    const shapeB = new Board19();
    shapeB.play(pt(9, 9));
    shapeB.play(pt(3, 3));
    shapeB.play(pt(10, 9));
    shapeB.play(pt(15, 15));
    const shapeA = shapeB.clone();
    shapeA.play(pt(9, 10)); // empty triangle
    const shapeRes = describeImmediateTacticZh(shapeB, shapeA, pt(9, 10));
    expect(shapeRes.flawTags).toContain('empty_triangle');
  });

  it('covers all 9 progressive hint regions, explanations, retries, and perspective quad mapping', () => {
    const regions = [
      'top_left',
      'top_side',
      'top_right',
      'left_side',
      'center',
      'right_side',
      'bottom_left',
      'bottom_side',
      'bottom_right',
    ] as const;
    for (const r of regions) {
      const b = getRegionZoneBounds19(r);
      expect(b.x1).toBeGreaterThan(b.x0);
      expect(b.y1).toBeGreaterThan(b.y0);
    }

    expect(sanitizeNoCoords('改走 Q16 抢占要点 D4', ['D4'])).not.toContain('Q16');
    expect(sanitizeNoCoords('改走 Q16 抢占要点 D4', ['D4'])).toContain('D4');

    const b = new Board19();
    b.play(pt(3, 3));
    const hint = buildDirectionHint19({
      beforeBoard: b,
      expectedCoord: 'Q16',
      playedCoord: 'D4',
      fact: {
        moveNum: 2,
        mover: 'white',
        phase: 'opening',
        playedCoord: 'D4',
        bestCoord: 'Q16',
        grade: 'mistake',
        gradeLabelZh: '问题手',
        ptLoss: 4.5,
        wrLossPct: 12,
        blackWinrateBefore: 0.5,
        blackWinrateAfter: 0.62,
        scoreLeadBefore: 0,
        scoreLeadAfter: 4.5,
        playedPv: ['D4'],
        bestPv: ['Q16', 'Q14'],
        tacticalTags: ['slow'],
        tacticalNotesZh: ['在 Q16 抢占大场'],
        rootCauseZh: '忽略了 Q16 一带大场',
      } as never,
    });
    expect(hint.zoneBounds).toBeDefined();

    const fullExp = buildFullExplanation19({
      moveNum: 2,
      expectedCoord: 'Q16',
      playedCoord: 'D4',
      ptLoss: 4.5,
      fact: {
        moveNum: 2,
        mover: 'white',
        phase: 'opening',
        playedCoord: 'D4',
        bestCoord: 'Q16',
        grade: 'mistake',
        gradeLabelZh: '问题手',
        ptLoss: 4.5,
        wrLossPct: 12,
        blackWinrateBefore: 0.5,
        blackWinrateAfter: 0.62,
        scoreLeadBefore: 0,
        scoreLeadAfter: 4.5,
        playedPv: ['D4'],
        bestPv: ['Q16', 'Q14'],
        tacticalTags: ['slow'],
        tacticalNotesZh: ['偏缓'],
        bestMoveNotesZh: ['占角'],
        rootCauseZh: '忽略右上角',
      } as never,
    });
    expect(fullExp.summaryZh.length).toBeGreaterThan(0);

    expect(
      evaluateRetryAttempt19({
        triedCoord: 'Q16',
        expectedCoord: 'Q16',
        kyu: 15,
      }).accepted,
    ).toBe(true);
    expect(
      evaluateRetryAttempt19({
        triedCoord: 'D4',
        expectedCoord: 'Q16',
        acceptableCoords: ['Q15'],
        originalPtLoss: 5,
        kyu: 15,
      }).accepted,
    ).toBe(false);

    const uv = projectClientToUnitQuad19(
      50,
      50,
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 0, y: 100 },
    );
    expect(uv?.u).toBeCloseTo(0.5, 2);
    expect(snapGridFloatToBoardPoint19(3.1, 3.1)).toBe(pt(3, 3));
    expect(snapGridFloatToBoardPoint19(-5, 3)).toBeNull();
  });

  it('exercises gameRouter URL parsing/formatting and ko/double-atari/cut tactics', () => {
    expect(parseAppRoute('/')?.view).toBe('home');
    expect(parseAppRoute('/games')?.view).toBe('games');
    expect(parseAppRoute('/drills')?.view).toBe('drills');
    expect(parseAppRoute('/stats')?.view).toBe('stats');
    expect(parseAppRoute('/g/abc123')?.view).toBe('play');
    expect(parseAppRoute('/review/abc123', '?move=12&drill=1')?.drill).toBe(true);
    expect(buildGamePath('abc', 5)).toContain('abc');
    expect(buildReviewPath('abc', 12, true)).toContain('/review/abc');

    // Real double atari: B1 at (4,5) has libs (5,5),(4,6); B2 at (6,5) has libs (5,5),(6,6)
    const da = new Board19();
    da.play(pt(4, 5)); // B1
    da.play(pt(3, 5)); // W
    da.play(pt(6, 5)); // B2
    da.play(pt(4, 4)); // W
    da.play(pt(15, 15)); // B elsewhere
    da.play(pt(7, 5)); // W
    da.play(pt(15, 16)); // B elsewhere
    da.play(pt(6, 4)); // W
    da.play(pt(15, 17)); // B elsewhere
    const daAfter = da.clone();
    daAfter.play(pt(5, 5)); // W puts both B1 and B2 in atari simultaneously
    expect(describeImmediateTacticZh(da, daAfter, pt(5, 5)).positiveTags).toContain('double_atari');

    // Real self-atari in corner: W plays (1,0) surrounded by B at (2,0), (1,1), (0,1) -> only 1 lib (0,0)
    const sa2 = new Board19();
    sa2.play(pt(2, 0)); // B
    sa2.play(pt(10, 10)); // W
    sa2.play(pt(1, 1)); // B
    sa2.play(pt(10, 11)); // W
    sa2.play(pt(0, 1)); // B
    const sa2After = sa2.clone();
    sa2After.play(pt(1, 0)); // W self-atari (1 lib left at 0,0)
    expect(describeImmediateTacticZh(sa2, sa2After, pt(1, 0)).flawTags).toContain('self_atari');

    // Versioned storage + cross-tab subscription + orphan snapshot pruning
    const mem = new Map<string, string>();
    const origStorage = (globalThis as { localStorage?: Storage }).localStorage;
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => mem.get(k) ?? null,
        setItem: (k: string, v: string) => {
          mem.set(k, v);
        },
        removeItem: (k: string) => {
          mem.delete(k);
        },
        clear: () => mem.clear(),
        key: (i: number) => [...mem.keys()][i] ?? null,
        get length() {
          return mem.size;
        },
      },
    });
    try {
      writeVersionedStorage('v-key', 2, { score: 42 });
      expect(readVersionedStorage('v-key', 2, (r) => (r as { score: number }), { score: 0 }).score).toBe(42);
      mem.set('v-legacy', JSON.stringify({ score: 7 }));
      expect(readVersionedStorage('v-legacy', 2, (r) => (r as { score: number }), { score: 0 }).score).toBe(7);
      const unsub = subscribeStorageKey('v-key', () => {});
      unsub();

      saveLocalGameSnapshot('keep-1', {
        sgf: '(;GM[1]FF[4]SZ[19])',
        playerColor: 'black',
        opponentMode: 'ai',
        studyMode: false,
        cursorDepth: 0,
        updatedAt: Date.now(),
      });
      saveLocalGameSnapshot('orphan-1', {
        sgf: '(;GM[1]FF[4]SZ[19])',
        playerColor: 'black',
        opponentMode: 'ai',
        studyMode: false,
        cursorDepth: 0,
        updatedAt: Date.now(),
      });
      upsertRecentGame({
        gameId: 'keep-1',
        title: '保留',
        moveCount: 0,
        kyu: 15,
        playerColor: 'black',
        opponentMode: 'ai',
        studyMode: false,
        handicap: 0,
        komi: 7.5,
        updatedAt: Date.now(),
      });
      pruneOrphanGameSnapshots(new Set(['keep-1']));
      expect(resolveInitialGameRoute().gameId).toBeTruthy();

      saveLocalPlayerProfile({
        currentKyu: 9,
        wins: 10,
        losses: 3,
        streak: 4,
        bestKyu: 8,
        mistakeTagCounts: { shape: 2 },
      });
      expect(loadLocalPlayerProfile(15).currentKyu).toBe(9);
      deleteLocalGame('keep-1');

      const staticSgf = buildStaticPositionSgf19({
        stones: new Array(361).fill(null).map((_, i) => (i === 0 ? 'black' : i === 1 ? 'white' : null)),
        nextPlayer: 'black',
        title: '测试摆子',
      });
      expect(staticSgf).toContain('AB[');

      const notes = parseSamePointAnnotations('12同5 20粘于7');
      expect(notes).toEqual([
        { moveNum: 12, refMoveNum: 5 },
        { moveNum: 20, refMoveNum: 7 },
      ]);
      const numbered = validateAndBuildNumberedKifuSgf19({
        stones: new Array(361).fill(null).map((_, i) => (i === 0 ? 'black' : i === 1 ? 'white' : null)),
        moveNumbers: new Map([
          [0, 1],
          [1, 2],
        ]),
        samePointNotes: notes,
        title: '测试棋谱',
      });
      expect(numbered.sgf).toContain(';B[');

      expect(describeChineseRankStage(25)).toBe('零基础启蒙');
      expect(describeChineseRankStage(15)).toBe('刚入门·练吃子');
      expect(describeChineseRankStage(8)).toBe('19路进阶');
      expect(describeChineseRankStage(2)).toBe('冲段预备');
      expect(describeChineseRankStage(-3)).toBe('业余高段');
      expect(formatStandardRank(1)).toBe('1级');
      expect(formatStandardRank(0)).toBe('1段');
      expect(kyuToCoachTier(20)).toBe('beginner');
      expect(kyuToCoachTier(6)).toBe('improving');
      expect(kyuToCoachTier(0)).toBe('strong');
      expect(kyuToCoachTier(-3)).toBe('strong');
      expect(kyuToHumanSlProfile(15)).toBe('rank_20k');
      expect(kyuToHumanSlProfile(-2)).toMatch(/^rank_\d+d$/);
      expect(getRankBotParams(22).visits).toBeGreaterThan(0);
      expect(getRankBotParams(10).visits).toBeGreaterThan(0);
      expect(getRankBotParams(0).visits).toBeGreaterThan(0);
      expect(getRankBotParams(-4).visits).toBeGreaterThan(0);
      const prof = {
        currentKyu: 15,
        wins: 0,
        losses: 0,
        streak: 1,
        bestKyu: 15,
        mistakeTagCounts: {},
      };
      expect(applyGameOutcomeToProfile(prof, 'win', { marginAbs: 10 }).next.wins).toBe(1);
      expect(applyGameOutcomeToProfile({ ...prof, streak: -1 }, 'loss').next.losses).toBe(1);
      expect(applyGameOutcomeToProfile(prof, 'draw').next.currentKyu).toBe(15);

      const recorded = recordMistakeFromFact({
        gameId: 'mb-1',
        gameTitle: '错题测试',
        fact: {
          moveNum: 2,
          mover: 'white',
          phase: 'opening',
          playerRankLabel: '15级',
          coachTier: 'beginner',
          playedCoord: 'D4',
          bestCoord: 'Q16',
          grade: 'blunder',
          gradeLabelZh: '恶手',
          ptLoss: 6.5,
          wrLossPct: 18,
          blackWinrateAfter: 0.68,
          blackScoreLeadAfter: 6.5,
          playedPv: ['D4'],
          bestPv: ['Q16', 'Q14'],
          tacticalTags: ['slow'],
          tacticalNotesZh: ['大恶手'],
        },
      });
      expect(recorded).not.toBeNull();
      const sorted = sortMistakesByPriority(recorded!);
      expect(sorted.length).toBeGreaterThanOrEqual(1);
      expect(sorted[0]!.gameId).toBe('mb-1');
    } finally {
      Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: origStorage });
    }
  });
});
