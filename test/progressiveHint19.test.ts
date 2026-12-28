import { describe, expect, it } from 'vitest';
import type { MoveFactSheet } from '../shared/types';
import { BLACK, Board19, coordToPt, WHITE } from '../src/core/board19';
import {
  buildDirectionHint19,
  buildFullExplanation19,
  DIRECTION_HINT_THRESHOLD,
  evaluateRetryAttempt19,
  getRegionZoneBounds19,
  GO_COORD_REGEX,
  REVEAL_ANSWER_THRESHOLD,
  sanitizeNoCoords,
} from '../src/core/progressiveHint19';

function createFact(overrides: Partial<MoveFactSheet>): MoveFactSheet {
  return {
    moveNum: 12,
    mover: 'black',
    playerRankLabel: '15级',
    coachTier: 'beginner',
    phase: 'opening',
    playedCoord: 'D4',
    bestCoord: 'Q16',
    grade: 'mistake',
    gradeLabelZh: '失误',
    ptLoss: 6.0,
    wrLossPct: 16,
    blackWinrateAfter: 34,
    blackScoreLeadAfter: -6.0,
    playedPv: ['Q16', 'D16', 'Q4'],
    bestPv: ['Q16', 'D16', 'Q4', 'D4'],
    tacticalTags: [],
    tacticalNotesZh: [],
    ...overrides,
  };
}

describe('progressiveHint19 渐进式思考试改核心逻辑', () => {
  it('阈值与九宫区域范围符合约定', () => {
    expect(DIRECTION_HINT_THRESHOLD).toBe(3);
    expect(REVEAL_ANSWER_THRESHOLD).toBe(7);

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
      expect(b.x1 - b.x0 + 1).toBeGreaterThanOrEqual(6);
      expect(b.y1 - b.y0 + 1).toBeGreaterThanOrEqual(6);
    }
  });

  it('evaluateRetryAttempt19 支持一选直通、非一选好手放宽以及无剧透错误反馈', () => {
    // 1. 一选直通
    const bestRes = evaluateRetryAttempt19({
      triedCoord: 'Q16',
      expectedCoord: 'Q16',
      originalPtLoss: 6.0,
      kyu: 15,
    });
    expect(bestRes.accepted).toBe(true);
    expect(bestRes.quality).toBe('best');

    // 2. 标准好手（非一选）
    const goodRes = evaluateRetryAttempt19({
      triedCoord: 'R16',
      expectedCoord: 'Q16',
      originalPtLoss: 6.0,
      kyu: 0,
      tryFact: createFact({
        playedCoord: 'R16',
        bestCoord: 'Q16',
        grade: 'good',
        gradeLabelZh: '好手',
        ptLoss: 1.1,
        wrLossPct: 3,
      }),
    });
    expect(goodRes.accepted).toBe(true);
    expect(goodRes.quality).toBe('good');

    // 3. 启蒙/进阶段位放宽区间内且显著优于原错手（ptLoss 2.2 <= 2.5 且 <= 6.0 * 0.45）
    const relaxedRes = evaluateRetryAttempt19({
      triedCoord: 'P16',
      expectedCoord: 'Q16',
      originalPtLoss: 6.0,
      kyu: 15,
      tryFact: createFact({
        playedCoord: 'P16',
        bestCoord: 'Q16',
        grade: 'inaccuracy',
        gradeLabelZh: '缓手',
        ptLoss: 2.2,
        wrLossPct: 7,
      }),
    });
    expect(relaxedRes.accepted).toBe(true);
    expect(relaxedRes.quality).toBe('good');

    // 3b. 胜率陡峭区 1-visit 波动导致 wrLossPct 偏高（10%），但 ptLoss 仅 1.2 目：应判为好手而非误杀
    const closeAltRes = evaluateRetryAttempt19({
      triedCoord: 'D16',
      expectedCoord: 'R17',
      originalPtLoss: 13.7,
      kyu: 15,
      tryFact: createFact({
        playedCoord: 'D16',
        bestCoord: 'R17',
        grade: 'inaccuracy',
        gradeLabelZh: '缓手',
        ptLoss: 1.2,
        wrLossPct: 10,
      }),
    });
    expect(closeAltRes.accepted).toBe(true);
    expect(closeAltRes.quality).toBe('good');

    // 3c. grade 为 good 但存在致命战术标签（self_atari）时仍应拦截
    const fatalGoodRes = evaluateRetryAttempt19({
      triedCoord: 'A2',
      expectedCoord: 'R17',
      originalPtLoss: 13.7,
      kyu: 15,
      tryFact: createFact({
        playedCoord: 'A2',
        bestCoord: 'R17',
        grade: 'good',
        gradeLabelZh: '好手',
        ptLoss: 1.0,
        wrLossPct: 2,
        tacticalTags: ['self_atari'],
      }),
    });
    expect(fatalGoodRes.accepted).toBe(false);
    expect(fatalGoodRes.quality).toBe('wrong');

    // 高段位（1段，kyu=0）不放宽至 2.2 目
    const strictWrong = evaluateRetryAttempt19({
      triedCoord: 'P16',
      expectedCoord: 'Q16',
      originalPtLoss: 6.0,
      kyu: 0,
      tryFact: createFact({
        playedCoord: 'P16',
        bestCoord: 'Q16',
        grade: 'inaccuracy',
        gradeLabelZh: '缓手',
        ptLoss: 2.2,
        wrLossPct: 7,
      }),
    });
    expect(strictWrong.accepted).toBe(false);
    expect(strictWrong.quality).toBe('wrong');

    // 4. 错试反馈严格不泄露预期答案 Q16 或其他无关坐标
    const wrongRes = evaluateRetryAttempt19({
      triedCoord: 'C3',
      expectedCoord: 'Q16',
      originalPtLoss: 6.0,
      kyu: 15,
      tryFact: createFact({
        playedCoord: 'C3',
        bestCoord: 'Q16',
        grade: 'mistake',
        gradeLabelZh: '失误',
        ptLoss: 5.2,
        wrLossPct: 14,
        tacticalTags: ['empty_triangle'],
        rootCauseZh: '应该改走 Q16 抢占右上角',
      }),
    });
    expect(wrongRes.accepted).toBe(false);
    expect(wrongRes.feedbackZh).toContain('C3');
    expect(wrongRes.feedbackZh).not.toContain('Q16');
    expect(wrongRes.feedbackZh).toContain('空三角');
  });

  it('buildDirectionHint19 严格不泄露任何具体坐标并正确区分跨区/同区', () => {
    const board = new Board19();

    // 跨区 + 高置信账本（己方薄棋）
    const crossHint = buildDirectionHint19({
      beforeBoard: board,
      expectedCoord: 'Q16',
      playedCoord: 'D4',
      fact: createFact({
        playedCoord: 'D4',
        bestCoord: 'Q16',
        ownershipLedger: {
          totalDeltaPts: 6.5,
          ptLoss: 6.0,
          confidence: 'high',
          isGote: false,
          residualPts: 0,
          items: [
            {
              kind: 'own_group_died',
              region: 'top_right',
              regionZh: '右上角',
              repCoord: 'R15',
              stoneCount: 3,
              pts: 6.5,
              aliveBestPct: 80,
              alivePlayedPct: 20,
              summaryZh: '右上角 R15 一带 3 子被吃',
            },
          ],
        },
      }),
    });
    expect(crossHint.region).toBe('top_right');
    expect(crossHint.headlineZh).toContain('右上角');
    expect(crossHint.headlineZh).toContain('不必局限');
    expect(crossHint.headlineZh.match(GO_COORD_REGEX)).toBeNull();
    expect(crossHint.detailZh.match(GO_COORD_REGEX)).toBeNull();
    expect(crossHint.zoneBounds).toEqual({ x0: 13, y0: 0, x1: 18, y1: 5 });

    // 同区 + 正解打吃战术（Q16 白棋剩 2 口气，黑在 Q15 落子打吃白棋）
    const b2 = new Board19();
    b2.toPlay = WHITE;
    b2.play(coordToPt('Q16')!);
    b2.toPlay = BLACK;
    b2.play(coordToPt('Q17')!);
    b2.toPlay = BLACK;
    b2.play(coordToPt('P16')!);
    b2.toPlay = BLACK;
    // 现在 Q15 为打吃点（白 Q16 从 2 气变成 1 气，且与 R15 同在右上角）
    const sameHint = buildDirectionHint19({
      beforeBoard: b2,
      expectedCoord: 'Q15',
      playedCoord: 'R15',
      tacticalTags: ['dead_target'],
    });
    expect(sameHint.region).toBe('top_right');
    expect(sameHint.headlineZh).toContain('附近');
    expect(sameHint.detailZh).toContain('打吃');
    expect(sameHint.headlineZh.match(GO_COORD_REGEX)).toBeNull();
    expect(sameHint.detailZh.match(GO_COORD_REGEX)).toBeNull();

    // sanitizeNoCoords 白名单保留与自然消融测试
    expect(sanitizeNoCoords('刚才 C3 太缓，应走 Q16 一带', ['C3'])).toContain('C3');
    expect(sanitizeNoCoords('刚才 C3 太缓，应走 Q16 一带', ['C3'])).not.toContain('Q16');
    expect(sanitizeNoCoords('实战走 T1 后，对方可脱先抢占右下角要点 Q4', ['T1'])).toBe(
      '实战走 T1 后，对方可脱先抢占右下角要点',
    );
    expect(sanitizeNoCoords('实战走 A1 后，对方可在 C4 抢占要点反击', ['A1'])).toBe(
      '实战走 A1 后，对方可抢占要点反击',
    );
  });

  it('buildFullExplanation19 输出结构化三段式完整原因说明且不重复拼接反击句式', () => {
    const exp = buildFullExplanation19({
      moveNum: 12,
      playedCoord: 'D4',
      expectedCoord: 'Q16',
      fact: createFact({
        rootCauseZh: '落子后未照看右上角薄棋，导致损失惨重',
        refutation: {
          replyCoord: 'R16',
          consequenceZh: '抢占右上角大场并封锁',
          pv: ['R16', 'Q17'],
        },
        bestMoveNotesZh: ['可抢占右上角急所并保持全局主动'],
        ownershipLedger: {
          totalDeltaPts: 6.0,
          ptLoss: 6.0,
          confidence: 'high',
          isGote: true,
          residualPts: 0,
          items: [
            {
              kind: 'territory_lost',
              region: 'top_right',
              regionZh: '右上角',
              repCoord: 'Q16',
              pts: 6.0,
              summaryZh: '右上角 Q16 一带实地易手（约亏 6 目）',
            },
          ],
        },
      }),
    });

    expect(exp.summaryZh).toContain('第 12 手 D4');
    expect(exp.summaryZh).toContain('Q16');
    expect(exp.whyPlayedBadZh).toHaveLength(3);
    expect(exp.whyPlayedBadZh.some((s) => s.includes('R16'))).toBe(true);
    expect(exp.whyBestGoodZh[0]).toContain('右上角');
    expect(exp.takeawayZh).toContain('先手');

    const dedupRefute = buildFullExplanation19({
      moveNum: 3,
      playedCoord: 'A1',
      expectedCoord: 'C4',
      fact: createFact({
        playedCoord: 'A1',
        bestCoord: 'C4',
        refutation: {
          replyCoord: 'D4',
          consequenceZh: '在 D4 抢占要点反击',
          pv: ['D4'],
        },
      }),
    });
    expect(dedupRefute.whyPlayedBadZh.some((s) => s.includes('反击，在 D4'))).toBe(false);
    expect(dedupRefute.whyPlayedBadZh.some((s) => s.includes('对手可紧接着在 D4 抢占要点反击'))).toBe(
      true,
    );
  });
});
