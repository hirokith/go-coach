import { afterEach, describe, expect, it } from 'vitest';
import { APP_LOCALES } from '../shared/i18n';
import type { MoveFactSheet } from '../shared/types';
import {
  AREA,
  BLACK,
  Board19,
  coordToPt,
  PASS,
  pt,
  toFlatIndex,
  WHITE,
} from '../src/core/board19';
import {
  formatEngineBootStatus,
  formatSidebarEngineState,
} from '../src/core/engineStatusFormat';
import {
  analyzeGameReviewOverview19,
  analyzeImmediateTactic19,
  analyzeMoveFacts19,
  buildMoveFactSheet19,
  classifyCruxSeverity19,
  classifyMoveGrade19,
  describeImmediateTacticZh,
  getGamePhase19,
  GRADE_ZH,
  type ImmediateTacticFact,
  type PositionAnalysis19,
  renderMoveFactSheet19,
} from '../src/core/explain19';
import {
  buildSnapshotSignature,
  deriveFinishedScoringFromTree,
  formatCompactResultZh,
  formatGameRuleSummary,
  goToMainLineMove,
} from '../src/core/gameSessionHelpers';
import {
  buildDrillSolutionSlide19,
  buildSlideFromFactSheet19,
  type PresentationSlide,
  simulateVariationFrames19,
  splitProseSectionForMove,
} from '../src/core/presentation19';
import {
  buildTacticalOverlayFromDrill19,
  buildTacticalOverlayFromFact19,
  buildTacticalOverlayFromSlide19,
  mapSlideToTacticalOverlay19,
} from '../src/core/tacticalOverlay19';
import { renderImmediateTacticFact } from '../src/core/tactics/copy';
import { hasFatalTacticalTag } from '../src/core/tactics/tags';
import { OVERVIEW_THRESHOLDS } from '../src/core/tactics/thresholds';
import * as workbenchHelpers from '../src/core/workbenchHelpers';
import { downloadSgfString, hydrateTreeFromLocal } from '../src/core/workbenchIo';
import { setUserLocale } from '../src/i18n';

function makeAn(args: {
  toPlay: typeof BLACK | typeof WHITE;
  blackWinrate: number;
  blackScoreLead: number;
  bestMove: number;
  bestPv?: number[];
  blackOwnership?: Float32Array;
  visits?: number;
}): PositionAnalysis19 {
  const ownership = args.blackOwnership ?? new Float32Array(AREA);
  const policy = new Float32Array(AREA + 1);
  if (args.bestMove !== PASS) {
    policy[toFlatIndex(args.bestMove)] = 0.45;
  }
  const sideWr = args.toPlay === BLACK ? args.blackWinrate : 1 - args.blackWinrate;
  return {
    toPlay: args.toPlay,
    visits: args.visits ?? 32,
    blackWinrate: args.blackWinrate,
    blackScoreLead: args.blackScoreLead,
    blackOwnership: ownership,
    policy,
    moves: [
      {
        move: args.bestMove,
        visits: Math.max(1, Math.round((args.visits ?? 32) * 0.65)),
        winrate: sideWr,
        blackWinrate: args.blackWinrate,
        blackScoreLead: args.blackScoreLead,
        prior: 0.45,
        pv: args.bestPv ?? [],
      },
    ],
  };
}

describe('P6 tactics structured facts and 4-locale copy parity', () => {
  afterEach(() => {
    setUserLocale('zh-CN', { persist: false });
  });

  it('renders every ImmediateTacticFact kind cleanly across 4 locales and both perspectives', () => {
    const allFacts: ImmediateTacticFact[] = [
      { kind: 'pass', polarity: 'positive', isFatal: false, tags: ['pass'] },
      { kind: 'ko', polarity: 'positive', isFatal: false, tags: ['ko'], coord: 'D4', capturedCoord: 'D5' },
      { kind: 'capture', polarity: 'positive', isFatal: false, tags: ['capture'], count: 2, coord: 'E4' },
      { kind: 'ladder_escape_fails', polarity: 'flaw', isFatal: true, tags: ['ladder_escape_fails'], coord: 'F5' },
      { kind: 'rescue', polarity: 'positive', isFatal: false, tags: ['rescue'], count: 2, libs: 3 },
      { kind: 'still_in_atari', polarity: 'flaw', isFatal: true, tags: ['self_atari'] },
      { kind: 'double_atari', polarity: 'positive', isFatal: false, tags: ['double_atari'] },
      { kind: 'atari_ladder', polarity: 'positive', isFatal: false, tags: ['atari', 'ladder_works'], coord: 'G6', count: 1 },
      { kind: 'atari_capture', polarity: 'positive', isFatal: false, tags: ['atari'], coord: 'H7', count: 1 },
      { kind: 'atari', polarity: 'positive', isFatal: false, tags: ['atari'], coord: 'J8', count: 2 },
      { kind: 'redundant_connect', polarity: 'flaw', isFatal: false, tags: ['redundant_connect'], linkKind: 'diagonal' },
      { kind: 'redundant_connect', polarity: 'flaw', isFatal: false, tags: ['redundant_connect'], linkKind: 'bamboo' },
      { kind: 'connect', polarity: 'positive', isFatal: false, tags: ['connect'], count: 2 },
      { kind: 'self_atari', polarity: 'flaw', isFatal: true, tags: ['self_atari'], count: 1 },
      { kind: 'low_liberties', polarity: 'flaw', isFatal: false, tags: ['low_liberties'], count: 3 },
      { kind: 'fills_own_eye', polarity: 'flaw', isFatal: true, tags: ['fills_own_eye'] },
      { kind: 'empty_triangle', polarity: 'flaw', isFatal: false, tags: ['empty_triangle'] },
      { kind: 'early_first_line', polarity: 'flaw', isFatal: false, tags: ['early_first_line'] },
    ];

    const perspectiveDistinctKinds = new Set<ImmediateTacticFact['kind']>([
      'ko',
      'capture',
      'rescue',
      'ladder_escape_fails',
      'double_atari',
      'atari_ladder',
      'atari_capture',
      'atari',
      'connect',
    ]);

    for (const loc of APP_LOCALES) {
      for (const fact of allFacts) {
        const selfText = renderImmediateTacticFact(fact, 'self', loc);
        const oppText = renderImmediateTacticFact(fact, 'opponent', loc);

        for (const text of [selfText, oppText]) {
          expect(text.trim().length, `${loc} empty text for ${fact.kind}`).toBeGreaterThan(0);
          expect(text, `${loc} unresolved placeholder for ${fact.kind}`).not.toMatch(/\{\{.*\}\}/);
          expect(text, `${loc} leaked key for ${fact.kind}`).not.toContain('explain.tactics.');
          if (loc === 'en') {
            expect(text, `en CJK leak for ${fact.kind}`).not.toMatch(/[\u4e00-\u9fff]/);
          }
        }

        if (perspectiveDistinctKinds.has(fact.kind)) {
          expect(oppText, `${loc} missing opponent phrasing for ${fact.kind}`).not.toBe(selfText);
        }
      }
    }

    expect(hasFatalTacticalTag(['empty_triangle', 'atari'])).toBe(false);
    expect(hasFatalTacticalTag(['empty_triangle', 'self_atari'])).toBe(true);
    expect(hasFatalTacticalTag(['ladder_escape_fails'])).toBe(true);
    expect(hasFatalTacticalTag(['fills_own_eye'])).toBe(true);
  });

  it('keeps analyzeImmediateTactic19 locale-independent and matches describeImmediateTacticZh', () => {
    const before = new Board19();
    before.toPlay = BLACK;
    before.play(pt(5, 5));
    before.toPlay = BLACK;
    before.play(pt(6, 6));
    before.toPlay = BLACK;
    const after = before.clone();
    after.play(pt(6, 5));

    setUserLocale('zh-CN', { persist: false });
    const zhFacts = analyzeImmediateTactic19(before, after, pt(6, 5));
    const zhDesc = describeImmediateTacticZh(before, after, pt(6, 5));

    setUserLocale('en', { persist: false });
    const enFacts = analyzeImmediateTactic19(before, after, pt(6, 5));
    const enDesc = describeImmediateTacticZh(before, after, pt(6, 5));

    expect(enFacts).toEqual(zhFacts);
    expect(enFacts.flawTags).toEqual(['redundant_connect', 'empty_triangle']);
    expect(zhDesc.flawNotes.join(' ')).toContain('空三角');
    expect(enDesc.flawNotes.join(' ')).not.toMatch(/[\u4e00-\u9fff]/);
  });

  it('matches buildMoveFactSheet19 with analyzeMoveFacts19 + renderMoveFactSheet19 across all 4 locales', () => {
    // 1. 高置信落后手 + 局部补偿 + 布局早期爬一线
    const goteBefore = new Board19();
    goteBefore.toPlay = WHITE;
    goteBefore.play(coordToPt('D2')!);
    goteBefore.toPlay = BLACK;
    const gotePlayed = coordToPt('D1')!;
    const goteAfter = goteBefore.clone();
    goteAfter.play(gotePlayed);
    const ownBest = new Float32Array(AREA);
    const ownPlayed = new Float32Array(AREA);
    for (let x = 14; x <= 17; x++) {
      for (let y = 1; y <= 4; y++) {
        ownBest[toFlatIndex(pt(x, y))] = 0.6;
        ownPlayed[toFlatIndex(pt(x, y))] = -0.2;
      }
    }
    for (let x = 1; x <= 2; x++) {
      for (let y = 15; y <= 16; y++) {
        ownBest[toFlatIndex(pt(x, y))] = -0.2;
        ownPlayed[toFlatIndex(pt(x, y))] = 0.6;
      }
    }

    const goteArgs = {
      moveNum: 45,
      beforeNodeId: 'n_44',
      beforeBoard: goteBefore,
      afterBoard: goteAfter,
      move: gotePlayed,
      kyu: 8,
      reads: {
        before: makeAn({
          toPlay: BLACK,
          blackWinrate: 0.62,
          blackScoreLead: 3.2,
          bestMove: coordToPt('Q16')!,
          bestPv: [coordToPt('R14')!],
          blackOwnership: ownBest,
        }),
        after: makeAn({
          toPlay: WHITE,
          blackWinrate: 0.34,
          blackScoreLead: -6.4,
          bestMove: coordToPt('Q16')!,
          bestPv: [coordToPt('R14')!],
          blackOwnership: ownPlayed,
        }),
        bestAfter: makeAn({
          toPlay: WHITE,
          blackWinrate: 0.62,
          blackScoreLead: 3.2,
          bestMove: coordToPt('R14')!,
          blackOwnership: ownBest,
        }),
        baseline: makeAn({
          toPlay: WHITE,
          blackWinrate: 0.4,
          blackScoreLead: -4.0,
          bestMove: coordToPt('Q16')!,
          blackOwnership: ownPlayed,
        }),
      },
    };

    // 2. 低置信分散亏损
    const lowConfBefore = new Board19();
    lowConfBefore.toPlay = BLACK;
    const lowConfPlayed = coordToPt('F3')!;
    const lowConfAfter = lowConfBefore.clone();
    lowConfAfter.play(lowConfPlayed);
    const lowConfArgs = {
      moveNum: 60,
      beforeBoard: lowConfBefore,
      afterBoard: lowConfAfter,
      move: lowConfPlayed,
      kyu: 5,
      reads: {
        before: makeAn({
          toPlay: BLACK,
          blackWinrate: 0.58,
          blackScoreLead: 2.0,
          bestMove: coordToPt('Q16')!,
        }),
        after: makeAn({
          toPlay: WHITE,
          blackWinrate: 0.28,
          blackScoreLead: -8.0,
          bestMove: coordToPt('R16')!,
        }),
        bestAfter: makeAn({
          toPlay: WHITE,
          blackWinrate: 0.58,
          blackScoreLead: 2.0,
          bestMove: coordToPt('R16')!,
        }),
      },
    };

    // 3. 布局稳健三线手
    const openBefore = new Board19();
    const openMove = coordToPt('R14')!;
    const openAfter = openBefore.clone();
    openAfter.play(openMove);
    const openArgs = {
      moveNum: 1,
      beforeBoard: openBefore,
      afterBoard: openAfter,
      move: openMove,
      kyu: 15,
      reads: {
        before: makeAn({
          toPlay: BLACK,
          blackWinrate: 0.52,
          blackScoreLead: 0.4,
          bestMove: openMove,
        }),
        after: makeAn({
          toPlay: WHITE,
          blackWinrate: 0.52,
          blackScoreLead: 0.4,
          bestMove: coordToPt('D4')!,
        }),
      },
    };

    for (const loc of APP_LOCALES) {
      setUserLocale(loc, { persist: false });
      for (const sample of [goteArgs, lowConfArgs, openArgs]) {
        const analysis = analyzeMoveFacts19(sample);
        const viaRender = renderMoveFactSheet19(analysis, loc);
        const viaFacade = buildMoveFactSheet19(sample);
        expect(viaRender).toEqual(viaFacade);
        const allText = [
          ...viaRender.tacticalNotesZh,
          viaRender.rootCauseZh ?? '',
          ...(viaRender.bestMoveNotesZh ?? []),
          viaRender.refutation?.consequenceZh ?? '',
          viaRender.areaPurpose?.kindZh ?? '',
        ].join(' | ');
        expect(allText, `${loc} unresolved placeholder`).not.toMatch(/\{\{.*\}\}/);
        if (loc === 'en') {
          expect(allText, `en CJK leak: ${allText}`).not.toMatch(/[\u4e00-\u9fff]/);
        }
      }
    }

    // 阈值边界检查
    expect(getGamePhase19(50)).toBe('opening');
    expect(getGamePhase19(51)).toBe('middlegame');
    expect(getGamePhase19(160)).toBe('middlegame');
    expect(getGamePhase19(161)).toBe('endgame');

    expect(classifyMoveGrade19(1.4, 0.04, 0.5)).toBe('good');
    expect(classifyMoveGrade19(1.5, 0.04, 0.5)).toBe('inaccuracy');
    expect(classifyMoveGrade19(1.2, 0.08, 0.98)).toBe('good');
    expect(classifyMoveGrade19(4.0, 0.1, 0.5)).toBe('mistake');
    expect(classifyMoveGrade19(9.0, 0.1, 0.5)).toBe('blunder');

    expect(classifyCruxSeverity19(1.7, 0.03)).toBeNull();
    expect(classifyCruxSeverity19(1.8, 0.03)).toBe('inaccuracy');
    expect(classifyCruxSeverity19(4.0, 0.05)).toBe('mistake');
    expect(classifyCruxSeverity19(9.0, 0.05)).toBe('blunder');
  });

  it('unifies slide frames summaryZh and tacticalOverlay mapping across locales and legacy fixtures', () => {
    const board = new Board19();
    const fact: MoveFactSheet = {
      moveNum: 12,
      mover: 'black',
      playerRankLabel: '10级',
      coachTier: 'beginner',
      phase: 'opening',
      playedCoord: 'A1',
      bestCoord: 'Q16',
      grade: 'mistake',
      gradeLabelZh: '失误',
      ptLoss: 5.5,
      wrLossPct: 16,
      blackWinrateAfter: 36,
      blackScoreLeadAfter: -5.5,
      playedPv: ['Q16', 'D4'],
      bestPv: ['Q16', 'D16', 'Q4'],
      tacticalTags: ['early_first_line'],
      tacticalNotesZh: [],
      refutation: {
        replyCoord: 'Q16',
        consequenceZh: '抢占右上角大场',
        pv: ['Q16', 'D4'],
      },
    };

    const frames = simulateVariationFrames19({
      baseBoard: board,
      coords: ['Q16', 'D16'],
      tone: 'good',
    });
    expect(frames).toHaveLength(2);
    for (const f of frames) {
      expect(f.summaryZh).toBeTruthy();
      expect(f.captionZh.endsWith(`：${f.summaryZh}`)).toBe(true);
    }

    for (const loc of ['zh-CN', 'en'] as const) {
      setUserLocale(loc, { persist: false });
      const slide = buildSlideFromFactSheet19({ id: `s_${loc}`, baseBoard: board, fact });
      const overlay = buildTacticalOverlayFromFact19({
        id: `o_${loc}`,
        source: 'review_fact',
        baseBoard: board,
        fact,
      });
      expect(slide).not.toBeNull();
      expect(overlay).not.toBeNull();
      expect(overlay!.options.map((o) => o.id)).toEqual(slide!.branches.map((b) => b.key));
      expect(overlay!.options[0]!.steps[0]!.summaryZh).toBe(slide!.branches[0]!.frames[0]!.summaryZh);
      expect(overlay!.options[0]!.headlineZh).not.toMatch(/\{\{.*\}\}/);

      const drillSlide = buildDrillSolutionSlide19({
        mistakeGameId: 'g1',
        mistakeMoveNum: 12,
        baseBoard: board,
        expectedCoord: 'Q16',
        playedCoord: 'A1',
        bestPv: ['Q16', 'D16'],
        playedPv: ['Q16'],
        ptLoss: 5.5,
      });
      const drillOverlay = buildTacticalOverlayFromDrill19({
        baseBoard: board,
        drill: {
          mistakeGameId: 'g1',
          mistakeMoveNum: 12,
          mover: 'black',
          expectedCoord: 'Q16',
          playedCoord: 'A1',
          bestPv: ['Q16', 'D16'],
          playedPv: ['Q16'],
          ptLoss: 5.5,
        },
      });
      expect(drillOverlay!.options.map((o) => o.id)).toEqual(
        drillSlide!.branches.map((b) => b.key),
      );
    }

    // 兼容无 summaryZh 字段的旧式手工构造 slide 夹具
    setUserLocale('zh-CN', { persist: false });
    const legacySlide: PresentationSlide = {
      id: 'legacy_demo',
      moveNum: 5,
      titleZh: '第 5 手 · 演练',
      branches: [
        {
          key: 'demo',
          labelZh: '走势推演',
          tone: 'good',
          baseBoard: board,
          frames: frames.map(({ summaryZh: _ignored, ...rest }) => rest),
        },
      ],
      defaultBranchKey: 'demo',
    };
    const mapped = mapSlideToTacticalOverlay19(legacySlide, { source: 'demo' });
    const viaLegacy = buildTacticalOverlayFromSlide19(legacySlide);
    expect(mapped).toEqual(viaLegacy);
    expect(mapped!.options[0]!.steps[0]!.summaryZh).toBe(frames[0]!.summaryZh);
  });

  it('preserves exact function reference compatibility across workbenchHelpers split', () => {
    expect(workbenchHelpers.buildSnapshotSignature).toBe(buildSnapshotSignature);
    expect(workbenchHelpers.deriveFinishedScoringFromTree).toBe(deriveFinishedScoringFromTree);
    expect(workbenchHelpers.goToMainLineMove).toBe(goToMainLineMove);
    expect(workbenchHelpers.formatGameRuleSummary).toBe(formatGameRuleSummary);
    expect(workbenchHelpers.formatCompactResultZh).toBe(formatCompactResultZh);
    expect(workbenchHelpers.formatEngineBootStatus).toBe(formatEngineBootStatus);
    expect(workbenchHelpers.formatSidebarEngineState).toBe(formatSidebarEngineState);
    expect(workbenchHelpers.splitProseSectionForMove).toBe(splitProseSectionForMove);
    expect(workbenchHelpers.hydrateTreeFromLocal).toBe(hydrateTreeFromLocal);
    expect(workbenchHelpers.downloadSgfString).toBe(downloadSgfString);

    expect(formatGameRuleSummary(0, 6.5)).toBe('黑贴 6.5 目');
    expect(splitProseSectionForMove('第5手 A；第10手 B。', 5)).toBe('第5手 A；');
  });

  it('localizes gradeLabelZh across all 4 locales for all 5 grades while keeping zh-CN compatible', () => {
    const baseBoard = new Board19();
    const move = coordToPt('R14')!;
    const afterBoard = baseBoard.clone();
    afterBoard.play(move);
    const best = coordToPt('Q16')!;
    const gradeSamples: Array<{
      grade: MoveFactSheet['grade'];
      leadAfter: number;
      wrAfter: number;
      bestMove: number;
    }> = [
      { grade: 'best', leadAfter: 2.0, wrAfter: 0.55, bestMove: move },
      { grade: 'good', leadAfter: 1.0, wrAfter: 0.52, bestMove: best },
      { grade: 'inaccuracy', leadAfter: -0.5, wrAfter: 0.48, bestMove: best },
      { grade: 'mistake', leadAfter: -4.0, wrAfter: 0.35, bestMove: best },
      { grade: 'blunder', leadAfter: -10.0, wrAfter: 0.2, bestMove: best },
    ];
    const expectedLabels = {
      'zh-CN': {
        best: GRADE_ZH.best,
        good: GRADE_ZH.good,
        inaccuracy: GRADE_ZH.inaccuracy,
        mistake: GRADE_ZH.mistake,
        blunder: GRADE_ZH.blunder,
      },
      ja: {
        best: '最善手',
        good: '好手',
        inaccuracy: '緩手',
        mistake: '悪手',
        blunder: '大悪手',
      },
      ko: {
        best: '최선',
        good: '호수',
        inaccuracy: '완착',
        mistake: '실수',
        blunder: '대악수',
      },
      en: {
        best: 'Best',
        good: 'Good',
        inaccuracy: 'Inaccuracy',
        mistake: 'Mistake',
        blunder: 'Blunder',
      },
    } as const;

    for (const sample of gradeSamples) {
      const args = {
        moveNum: 10,
        beforeBoard: baseBoard,
        afterBoard,
        move,
        kyu: 10,
        reads: {
          before: makeAn({
            toPlay: BLACK,
            blackWinrate: 0.55,
            blackScoreLead: 2.0,
            bestMove: sample.bestMove,
          }),
          after: makeAn({
            toPlay: WHITE,
            blackWinrate: sample.wrAfter,
            blackScoreLead: sample.leadAfter,
            bestMove: coordToPt('D4')!,
          }),
        },
      };
      const analysis = analyzeMoveFacts19(args);
      expect(analysis.grade).toBe(sample.grade);

      for (const loc of APP_LOCALES) {
        setUserLocale(loc, { persist: false });
        const rendered = renderMoveFactSheet19(analysis, loc);
        const viaFacade = buildMoveFactSheet19(args);
        expect(rendered.gradeLabelZh).toBe(expectedLabels[loc][sample.grade]);
        expect(viaFacade.gradeLabelZh).toBe(expectedLabels[loc][sample.grade]);
        if (loc === 'en') {
          expect(rendered.gradeLabelZh).not.toMatch(/[\u4e00-\u9fff]/);
        }
      }
    }
  });

  it('aligns analyzeGameReviewOverview19 habit selection with OVERVIEW_THRESHOLDS', () => {
    const baseCurve = [
      { moveNum: 0, blackWinratePct: 50, blackScoreLead: 0 },
      { moveNum: 120, blackWinratePct: 48, blackScoreLead: -0.5 },
    ];
    const makeCrux = (count: number, estimatedPtLoss: number, wrLoss: number) =>
      Array.from({ length: count }, (_, i) => ({
        moveNum: i + 1,
        mover: BLACK,
        estimatedPtLoss,
        wrLoss,
      }));
    const makeTurning = (ptLoss: number) => [
      {
        nodeId: 'n_30',
        moveNum: 30,
        playedCoord: 'D4',
        bestCoord: 'Q16',
        ptLoss,
        isTurningPoint: true,
        factSheet: {
          moveNum: 30,
          mover: 'black',
          playerRankLabel: '10级',
          coachTier: 'beginner',
          phase: 'opening',
          playedCoord: 'D4',
          bestCoord: 'Q16',
          grade: 'mistake',
          gradeLabelZh: '失误',
          ptLoss,
          wrLossPct: 15,
          blackWinrateAfter: 35,
          blackScoreLeadAfter: -ptLoss,
          playedPv: ['Q16'],
          bestPv: ['Q16'],
          tacticalTags: [],
          tacticalNotesZh: [],
        } satisfies MoveFactSheet,
      },
    ];

    const volatileByBlunders = analyzeGameReviewOverview19({
      curve: baseCurve,
      cruxCandidates: makeCrux(OVERVIEW_THRESHOLDS.HABIT_VOLATILE_BLUNDERS, 10, 0.2),
      keyMoments: [],
      totalMoves: 120,
      komi: 7.5,
      reviewTarget: 'both',
    });
    expect(volatileByBlunders.habits).toEqual(['volatile']);

    const volatileByMistakes = analyzeGameReviewOverview19({
      curve: baseCurve,
      cruxCandidates: makeCrux(OVERVIEW_THRESHOLDS.HABIT_VOLATILE_MISTAKES, 4.5, 0.12),
      keyMoments: [],
      totalMoves: 120,
      komi: 7.5,
      reviewTarget: 'both',
    });
    expect(volatileByMistakes.habits).toEqual(['volatile']);

    const closeByTurning = analyzeGameReviewOverview19({
      curve: baseCurve,
      cruxCandidates: makeCrux(OVERVIEW_THRESHOLDS.HABIT_VOLATILE_BLUNDERS - 1, 10, 0.2),
      keyMoments: makeTurning(OVERVIEW_THRESHOLDS.HABIT_CLOSE_TURNING_PT_LOSS),
      totalMoves: 120,
      komi: 7.5,
      reviewTarget: 'both',
    });
    expect(closeByTurning.habits).toEqual(['close']);

    const steady = analyzeGameReviewOverview19({
      curve: baseCurve,
      cruxCandidates: makeCrux(OVERVIEW_THRESHOLDS.HABIT_VOLATILE_MISTAKES - 1, 4.5, 0.12),
      keyMoments: makeTurning(OVERVIEW_THRESHOLDS.HABIT_CLOSE_TURNING_PT_LOSS - 0.5),
      totalMoves: 120,
      komi: 7.5,
      reviewTarget: 'both',
    });
    expect(steady.habits).toEqual(['steady']);
  });
});
