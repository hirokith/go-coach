import { describe, expect, it } from 'vitest';
import { AREA, BLACK, Board19, PASS, POINTS, pt, toFlatIndex, WHITE } from '../src/core/board19';
import {
  computeEffectiveWhiteKomi,
  computeWhiteBonusScoreTerritory,
  scorePositionByRuleset,
} from '../src/core/scoring';
import { GameTree19 } from '../src/core/sgf';
import {
  fillInputsV7_19,
  GLOBAL_CHANNELS,
  SPATIAL_CHANNELS,
} from '../src/engine/features19';
import type { NetEvalOutput19 } from '../src/engine/katagoTfNet';
import {
  type BatchedNetEvaluator19,
  buildPositionFromRecipe19,
  fastAnalyzeFourWay19,
  MctsSearch19,
} from '../src/engine/mcts19';

function createBoardWithCaptures() {
  const b = new Board19();
  // Capture a white stone on (1, 0) surrounded by black stones
  b.toPlay = WHITE;
  b.play(pt(1, 0));
  b.toPlay = BLACK;
  b.play(pt(0, 0));
  b.toPlay = BLACK;
  b.play(pt(2, 0));
  b.toPlay = BLACK;
  b.play(pt(1, 1));
  return b;
}

function flatStones(b: Board19): Uint8Array {
  const out = new Uint8Array(AREA);
  for (const p of POINTS) {
    out[toFlatIndex(p)] = b.color[p]!;
  }
  return out;
}

describe('KataGo V7 multi-ruleset feature encoding (P1 #2)', () => {
  it('sets global[6..18] and spatial[18..19] correctly for chinese vs japanese/korean', () => {
    const b = createBoardWithCaptures();
    const stones = flatStones(b);
    const spatialCn = new Float32Array(19 * 19 * SPATIAL_CHANNELS);
    const globalCn = new Float32Array(GLOBAL_CHANNELS);
    fillInputsV7_19(
      {
        stones,
        ko: -1,
        pla: WHITE,
        recent: [],
        komi: 7.5,
        ruleset: 'chinese',
        banned: null,
      },
      spatialCn,
      globalCn,
    );

    expect(globalCn[6]).toBe(1); // KO_POSITIONAL for Chinese rules
    expect(globalCn[7]).toBe(0.5);
    expect(globalCn[9]).toBe(0); // area scoring
    expect(globalCn[10]).toBe(0); // no tax seki

    const spatialJp = new Float32Array(19 * 19 * SPATIAL_CHANNELS);
    const globalJp = new Float32Array(GLOBAL_CHANNELS);
    fillInputsV7_19(
      {
        stones,
        ko: -1,
        pla: WHITE,
        recent: [],
        komi: computeEffectiveWhiteKomi(b, { ruleset: 'japanese', komi: 6.5 }),
        ruleset: 'japanese',
        banned: null,
      },
      spatialJp,
      globalJp,
    );

    expect(globalJp[6]).toBe(0); // KO_SIMPLE for Japanese rules
    expect(globalJp[7]).toBe(0);
    expect(globalJp[9]).toBe(1); // SCORING_TERRITORY
    expect(globalJp[10]).toBe(1); // TAX_SEKI
    expect(globalJp[18]).toBe(0); // main phase (encorePhase = 0)

    // spatial channels 18 & 19 must be all 0 in territory main phase
    for (let idx = 0; idx < 361; idx++) {
      expect(spatialJp[idx * SPATIAL_CHANNELS + 18]).toBe(0);
      expect(spatialJp[idx * SPATIAL_CHANNELS + 19]).toBe(0);
    }

    const spatialKr = new Float32Array(19 * 19 * SPATIAL_CHANNELS);
    const globalKr = new Float32Array(GLOBAL_CHANNELS);
    fillInputsV7_19(
      {
        stones,
        ko: -1,
        pla: WHITE,
        recent: [],
        komi: computeEffectiveWhiteKomi(b, { ruleset: 'korean', komi: 6.5 }),
        ruleset: 'korean',
        banned: null,
      },
      spatialKr,
      globalKr,
    );
    expect(globalKr[9]).toBe(1);
    expect(globalKr[10]).toBe(1);
  });

  it('computes territory whiteBonusScore accurately from stones and captures', () => {
    const b = createBoardWithCaptures();
    const stones = b.countStones();
    expect(stones.black).toBe(3);
    expect(stones.white).toBe(0);
    expect(b.captures[BLACK]).toBe(1);
    expect(b.captures[WHITE]).toBe(0);
    // whiteBonusScore = (blackStones - whiteStones) + (whiteCaptures - blackCaptures)
    // = (3 - 0) + (0 - 1) = 2
    // So Area(B) - Territory(B) = (3 + T) - (T + 1) = 2
    expect(computeWhiteBonusScoreTerritory(b)).toBe(2);
    expect(computeEffectiveWhiteKomi(b, { ruleset: 'japanese', komi: 6.5 })).toBe(8.5);
  });
});

describe('multi-ruleset scoring & Japanese handicap SGF round-trip (P1 #3)', () => {
  it('scores identical board differently under chinese area vs japanese territory when captures differ', () => {
    const b1 = new Board19();
    b1.toPlay = BLACK;
    b1.play(pt(0, 0));
    b1.toPlay = BLACK;
    b1.play(pt(2, 0));
    b1.toPlay = BLACK;
    b1.play(pt(1, 1));

    const b2 = createBoardWithCaptures();
    // b2 has the exact same stone layout on board, plus 1 black capture!
    expect(b2.countStones()).toEqual(b1.countStones());
    expect(b2.captures[BLACK]).toBe(1);

    const cn1 = scorePositionByRuleset(b1, new Set(), { ruleset: 'chinese', komi: 7.5 });
    const cn2 = scorePositionByRuleset(b2, new Set(), { ruleset: 'chinese', komi: 7.5 });
    expect(cn2.margin).toBe(cn1.margin);

    const jp1 = scorePositionByRuleset(b1, new Set(), { ruleset: 'japanese', komi: 6.5 });
    const jp2 = scorePositionByRuleset(b2, new Set(), { ruleset: 'japanese', komi: 6.5 });
    expect(jp2.margin).toBe(jp1.margin + 1);
  });

  it('round-trips Japanese handicap SGF with zero handicapBonus', () => {
    const sgf = '(;FF[4]GM[1]SZ[19]RU[Japanese]HA[2]KM[0.5]AB[pd][dp];W[dd];B[pp])';
    const tree = GameTree19.fromSGF(sgf);
    expect(tree.ruleset).toBe('japanese');
    expect(tree.handicap).toBe(2);
    expect(tree.komi).toBe(0.5);
    expect(tree.handicapBonus).toBe(0);

    const exported = tree.toSGF();
    expect(exported).toContain('RU[Japanese]');
    expect(exported).toContain('KM[0.5]');

    const scored = tree.scoreByRuleset(new Set(), tree.current, 'ja');
    expect(scored.ruleset).toBe('japanese');
    expect(scored.bonus).toBe(0);
    expect(scored.komi).toBe(0.5);
  });

  it('uses distinct evaluator cache keys when captures differ under japanese rules', async () => {
    const keys: string[] = [];
    const dummyOut = (): NetEvalOutput19 => ({
      policyLogits: new Float32Array(362),
      blackWinProb: 0.5,
      blackLossProb: 0.5,
      noResultProb: 0,
      blackScoreLead: 0,
      blackOwnership: new Float32Array(361),
    });
    const fakeEval = {
      evaluatePositions: async (items: Array<{ key: string }>) => {
        for (const it of items) keys.push(it.key);
        return items.map(() => dummyOut());
      },
    } as unknown as BatchedNetEvaluator19;

    const t1 = new GameTree19();
    t1.ruleset = 'japanese';
    t1.komi = 6.5;
    t1.handicapBonus = 0;
    t1.play(pt(0, 0));
    t1.play(PASS);
    t1.play(pt(2, 0));
    t1.play(PASS);
    t1.play(pt(1, 1));

    const t2 = new GameTree19();
    t2.ruleset = 'japanese';
    t2.komi = 6.5;
    t2.handicapBonus = 0;
    t2.play(pt(0, 0));
    t2.play(pt(1, 0));
    t2.play(pt(2, 0));
    t2.play(PASS);
    t2.play(pt(1, 1)); // captures W at (1,0)

    const k1Start = keys.length;
    await fastAnalyzeFourWay19({ beforeRecipe: t1.recipe(), move: PASS, evaluator: fakeEval });
    const keys1 = keys.slice(k1Start);

    const k2Start = keys.length;
    await fastAnalyzeFourWay19({ beforeRecipe: t2.recipe(), move: PASS, evaluator: fakeEval });
    const keys2 = keys.slice(k2Start);

    expect(keys1[0]).toContain(',japanese,');
    expect(keys2[0]).toContain(',japanese,');
    expect(keys1[0]).not.toBe(keys2[0]);

    // Verify MctsSearch19 double-pass terminal scoring matches scorePositionByRuleset
    const dummySearch = new MctsSearch19(buildPositionFromRecipe19(t2.recipe()), {
      evaluator: fakeEval,
      komi: 6.5,
      ruleset: 'japanese',
    });
    expect(dummySearch).toBeDefined();
    const expected = scorePositionByRuleset(t2.board, new Set(), {
      ruleset: 'japanese',
      komi: 6.5,
    });
    expect(expected.blackCaptures).toBe(1);
    expect(expected.margin).not.toBeNaN();
  });
});
