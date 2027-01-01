import { describe, expect, it } from 'vitest';
import { BLACK, WHITE } from '../src/core/board19';
import { deriveBoardMode, deriveBoardRenderMode } from '../src/core/boardMode';

const base = {
  setupActive: false,
  studyMode: false,
  opponentMode: 'ai' as const,
  scoringMode: null as 'confirming' | 'finished' | null,
  drillStatus: null as 'trying' | 'solved' | 'revealed' | null,
  toPlay: BLACK,
  playerNumColor: BLACK,
  aiBusy: false,
};

const renderBase = {
  setupActive: false,
  annotateMode: false,
  studyMode: false,
  isPlayMatchActive: false,
  isCountingConfirm: false,
  hasTactical: false,
  tacticalSource: null as 'hint' | 'demo' | 'mistake_alert' | 'review_fact' | 'drill_solution' | null,
  hasPresentation: false,
  hasScoringOverlay: false,
  hasScoringScore: false,
  hasTerritory: false,
  hasDemo: false,
  hasLegacyDemoBoard: false,
  hasDrill: false,
  drillMode: null as 'live_mistake' | 'book_drill' | null,
  hasLiveSolvedBrief: false,
  showLiberties: false,
};

describe('deriveBoardMode 统一棋盘交互模式推导 (P4 / D10)', () => {
  it('覆盖摆子、点目确认、圈选、试改、复盘、终局、轮到玩家与等待 AI 各状态', () => {
    expect(deriveBoardMode({ ...base, setupActive: true })).toMatchObject({
      mode: 'setup',
      canHumanPlay: true,
      canPass: false,
    });
    expect(deriveBoardMode({ ...base, scoringMode: 'confirming' })).toMatchObject({
      mode: 'scoring_confirm',
      canHumanPlay: false,
      canPass: false,
      isCountingConfirm: true,
    });
    expect(deriveBoardMode({ ...base, annotateMode: true })).toMatchObject({
      mode: 'annotate',
      canHumanPlay: false,
      canPass: false,
    });
    expect(deriveBoardMode({ ...base, drillStatus: 'trying' })).toMatchObject({
      mode: 'drill_trying',
      canHumanPlay: true,
      canPass: false,
    });
    expect(deriveBoardMode({ ...base, drillStatus: 'solved' })).toMatchObject({
      mode: 'drill_locked',
      canHumanPlay: false,
      canPass: false,
    });
    expect(deriveBoardMode({ ...base, studyMode: true, toPlay: WHITE })).toMatchObject({
      mode: 'review',
      canHumanPlay: true,
      canPass: true,
    });
    expect(deriveBoardMode({ ...base, scoringMode: 'finished' })).toMatchObject({
      mode: 'finished',
      canHumanPlay: false,
      canPass: false,
      isPlayFinished: true,
    });
    expect(deriveBoardMode(base)).toMatchObject({
      mode: 'play_turn',
      canHumanPlay: true,
      canPass: true,
      isPlayMatchActive: false,
    });
    expect(deriveBoardMode({ ...base, toPlay: WHITE })).toMatchObject({
      mode: 'play_waiting_ai',
      canHumanPlay: false,
      canPass: false,
    });
    expect(deriveBoardMode({ ...base, aiBusy: true })).toMatchObject({
      mode: 'play_turn',
      canHumanPlay: false,
      canPass: false,
    });
    expect(deriveBoardMode({ ...base, opponentMode: 'human', toPlay: WHITE })).toMatchObject({
      mode: 'play_turn',
      canHumanPlay: true,
      canPass: true,
    });
  });

  it('D10：试改、圈选与点目确认同时存在时，点目确认优先锁定落子；摆子优先于点目确认', () => {
    expect(
      deriveBoardMode({
        ...base,
        drillStatus: 'trying',
        annotateMode: true,
        scoringMode: 'confirming',
      }),
    ).toMatchObject({
      mode: 'scoring_confirm',
      canHumanPlay: false,
      canPass: false,
      isCountingConfirm: true,
    });
    expect(
      deriveBoardMode({
        ...base,
        setupActive: true,
        annotateMode: true,
        scoringMode: 'confirming',
      }),
    ).toMatchObject({
      mode: 'setup',
      canHumanPlay: true,
      canPass: false,
    });
  });

  it('#14：isPlayMatchActive 仅在非复盘、非终局且 match 模式下为 true', () => {
    expect(deriveBoardMode({ ...base, playGuidanceMode: 'match' }).isPlayMatchActive).toBe(true);
    expect(
      deriveBoardMode({ ...base, playGuidanceMode: 'match', studyMode: true }).isPlayMatchActive,
    ).toBe(false);
    expect(
      deriveBoardMode({ ...base, playGuidanceMode: 'match', scoringMode: 'finished' })
        .isPlayMatchActive,
    ).toBe(false);
    expect(deriveBoardMode({ ...base, playGuidanceMode: 'guided' }).isPlayMatchActive).toBe(false);
  });
});

describe('deriveBoardRenderMode 统一棋盘表面与侧栏仲裁 (P4)', () => {
  it('按固定优先级仲裁表面：setup > annotate > tactical > presentation > scoring > territory > legacy_demo > live', () => {
    expect(
      deriveBoardRenderMode({
        ...renderBase,
        setupActive: true,
        annotateMode: true,
        hasTactical: true,
        hasPresentation: true,
        hasScoringOverlay: true,
        hasScoringScore: true,
        hasTerritory: true,
        hasLegacyDemoBoard: true,
      }),
    ).toMatchObject({
      surface: 'setup',
      sidePanel: 'none',
      isPreviewLocked: false,
      hideMoveNumbers: true,
      suppressFx: true,
    });

    expect(
      deriveBoardRenderMode({
        ...renderBase,
        annotateMode: true,
        hasTactical: true,
        hasScoringOverlay: true,
        hasScoringScore: true,
      }),
    ).toMatchObject({
      surface: 'annotate',
      sidePanel: 'none',
      showTactical: false,
      showScoringView: false,
    });

    expect(
      deriveBoardRenderMode({
        ...renderBase,
        hasTactical: true,
        tacticalSource: 'hint',
        hasPresentation: true,
        hasScoringOverlay: true,
        hasScoringScore: true,
      }),
    ).toMatchObject({
      surface: 'tactical',
      sidePanel: 'tactical',
      showTactical: true,
      showPresentation: false,
      isPreviewLocked: false,
      hideLastMove: true,
    });

    expect(
      deriveBoardRenderMode({
        ...renderBase,
        hasTactical: true,
        tacticalSource: 'mistake_alert',
      }),
    ).toMatchObject({
      surface: 'tactical',
      isPreviewLocked: true,
    });

    expect(
      deriveBoardRenderMode({
        ...renderBase,
        hasPresentation: true,
        hasScoringOverlay: true,
        hasScoringScore: true,
      }),
    ).toMatchObject({
      surface: 'presentation',
      showPresentation: true,
      showScoringView: false,
      isPreviewLocked: true,
    });

    expect(
      deriveBoardRenderMode({
        ...renderBase,
        hasScoringOverlay: true,
        hasScoringScore: true,
        hasTerritory: true,
        hasDemo: true,
      }),
    ).toMatchObject({
      surface: 'scoring',
      sidePanel: 'scoring',
      showScoringView: true,
      showTerritoryView: false,
      isPreviewLocked: true,
    });

    // 认输终局无 score：侧栏展示结算卡，盘面不渲染点目格
    expect(
      deriveBoardRenderMode({
        ...renderBase,
        hasScoringOverlay: true,
        hasScoringScore: false,
        hasTerritory: true,
      }),
    ).toMatchObject({
      surface: 'scoring',
      sidePanel: 'scoring',
      showScoringView: false,
      showTerritoryView: false,
    });

    expect(
      deriveBoardRenderMode({
        ...renderBase,
        hasTerritory: true,
        hasLegacyDemoBoard: true,
      }),
    ).toMatchObject({
      surface: 'territory',
      sidePanel: 'judgment',
      showTerritoryView: true,
    });

    expect(
      deriveBoardRenderMode({
        ...renderBase,
        hasLegacyDemoBoard: true,
      }),
    ).toMatchObject({
      surface: 'legacy_demo',
      isLegacyHistoricalPreview: true,
      isPreviewLocked: true,
      suppressFx: true,
    });

    expect(deriveBoardRenderMode(renderBase)).toMatchObject({
      surface: 'live',
      sidePanel: 'none',
      isPreviewLocked: false,
      hideLastMove: false,
      hideMoveNumbers: false,
      suppressFx: false,
    });
  });

  it('仲裁侧栏优先级：tactical > drill > scoring > judgment > solved_brief', () => {
    expect(
      deriveBoardRenderMode({
        ...renderBase,
        hasTactical: true,
        hasDrill: true,
        hasScoringOverlay: true,
        hasTerritory: true,
        hasLiveSolvedBrief: true,
      }).sidePanel,
    ).toBe('tactical');

    expect(
      deriveBoardRenderMode({
        ...renderBase,
        hasDrill: true,
        drillMode: 'book_drill',
        hasScoringOverlay: true,
        hasTerritory: true,
        hasLiveSolvedBrief: true,
      }).sidePanel,
    ).toBe('drill');

    expect(
      deriveBoardRenderMode({
        ...renderBase,
        hasScoringOverlay: true,
        hasTerritory: true,
        hasLiveSolvedBrief: true,
      }).sidePanel,
    ).toBe('scoring');

    expect(
      deriveBoardRenderMode({
        ...renderBase,
        hasTerritory: true,
        hasLiveSolvedBrief: true,
      }).sidePanel,
    ).toBe('judgment');

    expect(
      deriveBoardRenderMode({
        ...renderBase,
        hasLiveSolvedBrief: true,
      }).sidePanel,
    ).toBe('solved_brief');
  });

  it('#14：isPlayMatchActive 抑制战术/推演/形势/破题卡与实时错手试改，但保留结算浮层与错题本闯关', () => {
    expect(
      deriveBoardRenderMode({
        ...renderBase,
        isPlayMatchActive: true,
        hasTactical: true,
        hasPresentation: true,
        hasTerritory: true,
        hasLiveSolvedBrief: true,
        hasDrill: true,
        drillMode: 'live_mistake',
      }),
    ).toMatchObject({
      surface: 'live',
      sidePanel: 'none',
      showTactical: false,
      showPresentation: false,
      showTerritoryView: false,
    });

    expect(
      deriveBoardRenderMode({
        ...renderBase,
        isPlayMatchActive: true,
        hasScoringOverlay: true,
        hasScoringScore: true,
      }),
    ).toMatchObject({
      surface: 'scoring',
      sidePanel: 'scoring',
      showScoringView: true,
    });

    expect(
      deriveBoardRenderMode({
        ...renderBase,
        isPlayMatchActive: true,
        hasDrill: true,
        drillMode: 'book_drill',
      }).sidePanel,
    ).toBe('drill');
  });
});
