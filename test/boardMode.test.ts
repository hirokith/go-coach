import { describe, expect, it } from 'vitest';
import { BLACK, WHITE } from '../src/core/board19';
import { deriveBoardMode } from '../src/core/boardMode';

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

describe('deriveBoardMode 统一棋盘交互模式推导 (P4 / D10)', () => {
  it('覆盖摆子、点目确认、试改、复盘、终局、轮到玩家与等待 AI 各状态', () => {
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

  it('D10：试改与点目确认同时存在时，点目确认优先锁定落子', () => {
    expect(
      deriveBoardMode({
        ...base,
        drillStatus: 'trying',
        scoringMode: 'confirming',
      }),
    ).toMatchObject({
      mode: 'scoring_confirm',
      canHumanPlay: false,
      canPass: false,
      isCountingConfirm: true,
    });
  });
});
