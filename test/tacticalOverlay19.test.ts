import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { MoveFactSheet } from '../shared/types';
import {
  Board19Svg,
  resolveTacticalBoardClickAction,
  shouldUpdateBoardHover,
} from '../src/components/Board19Svg';
import { BoardTacticalCard } from '../src/components/BoardTacticalCard';
import { BLACK, Board19, coordToPt, PASS, WHITE } from '../src/core/board19';
import type { PositionAnalysis19 } from '../src/core/explain19';
import { buildSlideFromBoardDemo19, buildSlideFromFactSheet19 } from '../src/core/presentation19';
import {
  buildDirectionHint19,
  buildFullExplanation19,
} from '../src/core/progressiveHint19';
import {
  buildTacticalOverlayFromAnalysis19,
  buildTacticalOverlayFromDrill19,
  buildTacticalOverlayFromFact19,
  buildTacticalOverlayFromSlide19,
} from '../src/core/tacticalOverlay19';

function createEmptyAnalysis(coords: Array<{ c: string; pv: string[]; wr: number; lead: number; visits: number; prior: number }>): PositionAnalysis19 {
  return {
    toPlay: BLACK,
    visits: 100,
    blackWinrate: coords[0]?.wr ?? 0.5,
    blackScoreLead: coords[0]?.lead ?? 0,
    blackOwnership: new Float32Array(361),
    policy: new Float32Array(362),
    moves: coords.map((item) => ({
      move: coordToPt(item.c)!,
      visits: item.visits,
      winrate: item.wr,
      blackWinrate: item.wr,
      blackScoreLead: item.lead,
      prior: item.prior,
      pv: item.pv.map((p) => coordToPt(p)!),
    })),
  };
}

describe('tacticalOverlay19 静态数字战术透视构建器', () => {
  it('由 PositionAnalysis19 构建 A/B/C 多候选与 1..5 静态数字步骤并自动选择避让侧', () => {
    const board = new Board19();
    const analysis = createEmptyAnalysis([
      { c: 'Q16', pv: ['D4', 'Q4', 'D16', 'R14'], wr: 0.56, lead: 1.4, visits: 60, prior: 0.42 },
      { c: 'D4', pv: ['Q16', 'Q4', 'D16'], wr: 0.54, lead: 0.8, visits: 28, prior: 0.25 },
      { c: 'Q4', pv: ['D16', 'Q16'], wr: 0.52, lead: 0.2, visits: 12, prior: 0.14 },
    ]);

    const model = buildTacticalOverlayFromAnalysis19({
      id: 'hint_0',
      moveNum: 0,
      baseBoard: board,
      analysis,
      canCommitMove: true,
    });

    expect(model).not.toBeNull();
    if (!model) return;
    expect(model.source).toBe('hint');
    expect(model.options).toHaveLength(3);
    expect(model.options.map((o) => o.tag)).toEqual(['A', 'B', 'C']);
    expect(model.options[0]!.metaBadgeZh).toBe('胜率 56%');
    expect(model.options[1]!.metaBadgeZh).toBe('-0.6目');
    expect(model.options[0]!.steps).toHaveLength(5);
    expect(model.options[0]!.steps.map((s) => s.step)).toEqual([1, 2, 3, 4, 5]);
    expect(model.options[0]!.steps[0]!.coord).toBe('Q16');
    expect(model.options[0]!.steps[0]!.color).toBe(BLACK);
    expect(model.options[0]!.steps[1]!.color).toBe(WHITE);
    expect(model.options[0]!.canCommitMove).toBe(true);
    // Q16/Q4/R14 偏右侧，卡片应自动避让至左侧
    expect(model.preferredSide).toBe('left');
  });

  it('能够精确追踪 1..5 步静态变化中的原盘面被提棋子', () => {
    const board = new Board19();
    // 黑子 A2 与 B1 围住白子 A1（仅剩 0? 不，留出 B1 给黑棋最后一手提掉）
    board.toPlay = WHITE;
    board.play(coordToPt('A1')!);
    board.toPlay = BLACK;
    board.play(coordToPt('A2')!);
    board.toPlay = BLACK;

    const b1 = coordToPt('B1')!;
    const analysis = createEmptyAnalysis([
      { c: 'B1', pv: ['D4', 'Q16'], wr: 0.72, lead: 5.0, visits: 80, prior: 0.8 },
    ]);

    const model = buildTacticalOverlayFromAnalysis19({
      id: 'cap_test',
      moveNum: 2,
      baseBoard: board,
      analysis,
      canCommitMove: true,
    });

    expect(model).not.toBeNull();
    if (!model) return;
    expect(model.options[0]!.anchorPt).toBe(b1);
    expect(model.options[0]!.allCapturedPoints).toContain(coordToPt('A1')!);
    expect(model.options[0]!.steps[0]!.badgeZh).toBe('推荐');
    // 左下/左上偏左侧时，卡片应避让到右侧
    expect(model.preferredSide).toBe('right');
  });

  it('由 MoveFactSheet 与 DrillOverlayInput 构建「推荐正解 ⇄ 实战变化」双分支', () => {
    const board = new Board19();
    const fact: MoveFactSheet = {
      moveNum: 1,
      mover: 'black',
      playerRankLabel: '15级',
      coachTier: 'beginner',
      phase: 'opening',
      playedCoord: 'A1',
      bestCoord: 'Q16',
      grade: 'blunder',
      gradeLabelZh: '严重失误',
      ptLoss: 8.5,
      wrLossPct: 24,
      blackWinrateAfter: 28,
      blackScoreLeadAfter: -8.5,
      playedPv: ['Q16', 'D4', 'Q4'],
      bestPv: ['Q16', 'D16', 'Q4', 'D4'],
      tacticalTags: ['early_first_line'],
      tacticalNotesZh: ['过早落在死亡线'],
      refutation: {
        replyCoord: 'Q16',
        consequenceZh: '抢占右上角大场',
        pv: ['Q16', 'D4', 'Q4'],
      },
    };

    const explanation = buildFullExplanation19({
      moveNum: 1,
      playedCoord: 'A1',
      expectedCoord: 'Q16',
      fact,
    });
    const factModel = buildTacticalOverlayFromFact19({
      id: 'alert_1',
      source: 'mistake_alert',
      baseBoard: board,
      fact,
      explanation,
    });

    expect(factModel).not.toBeNull();
    if (!factModel) return;
    expect(factModel.explanation).toEqual(explanation);
    expect(factModel.options.map((o) => o.id)).toEqual(['best', 'actual']);
    expect(factModel.options[0]!.tag).toBe('正');
    expect(factModel.options[0]!.metaBadgeZh).toBe('挽回 +8.5目');
    expect(factModel.options[1]!.tag).toBe('实');
    expect(factModel.options[1]!.metaBadgeZh).toBe('亏 -8.5目');
    expect(factModel.options[1]!.steps[1]!.badgeZh).toBe('反击');
    expect(factModel.options[1]!.headlineZh).toContain('对手可在 Q16 抢占右上角大场');

    // consequenceZh 已含反击坐标时不重复拼接
    const dedupModel = buildTacticalOverlayFromFact19({
      id: 'alert_dedup',
      source: 'mistake_alert',
      baseBoard: board,
      fact: {
        ...fact,
        refutation: {
          replyCoord: 'Q16',
          consequenceZh: '在 Q16 抢占要点反击',
          pv: ['Q16'],
        },
      },
    });
    expect(dedupModel?.options[1]?.headlineZh).toContain('对手可在 Q16 抢占要点反击');
    expect(dedupModel?.options[1]?.headlineZh).not.toMatch(/Q16.*Q16/);

    const hint = buildDirectionHint19({
      beforeBoard: board,
      expectedCoord: 'Q16',
      playedCoord: 'A1',
      fact,
    });
    expect(hint.region).toBe('top_right');

    const drillModel = buildTacticalOverlayFromDrill19({
      baseBoard: board,
      drill: {
        mistakeGameId: 'g1',
        mistakeMoveNum: 1,
        mover: 'black',
        expectedCoord: 'Q16',
        playedCoord: 'A1',
        bestPv: ['Q16', 'D16', 'Q4'],
        playedPv: ['Q16', 'D4'],
        ptLoss: 8.5,
        noteZh: 'A1 效率过低',
        explanation,
      },
    });
    expect(drillModel).not.toBeNull();
    expect(drillModel?.options).toHaveLength(2);
    expect(drillModel?.source).toBe('drill_solution');
    expect(drillModel?.explanation).toEqual(explanation);
  });

  it('前 3 位中的低访问且低先验候选会被真实过滤，不生成伪推荐项', () => {
    const board = new Board19();
    const analysis = createEmptyAnalysis([
      { c: 'Q16', pv: ['D4', 'Q4'], wr: 0.56, lead: 1.4, visits: 60, prior: 0.42 },
      // 放在前 3 位内测试过滤条件（visits < 2 且 prior < 0.04）
      { c: 'A1', pv: [], wr: 0.2, lead: -9.5, visits: 1, prior: 0.002 },
      { c: 'D4', pv: ['Q16', 'Q4'], wr: 0.54, lead: 0.8, visits: 28, prior: 0.25 },
    ]);

    const model = buildTacticalOverlayFromAnalysis19({
      id: 'filter_test',
      moveNum: 0,
      baseBoard: board,
      analysis,
      canCommitMove: true,
    });

    expect(model).not.toBeNull();
    expect(model?.options.map((o) => o.anchorCoord)).toEqual(['Q16', 'D4']);
    expect(model?.options.map((o) => o.tag)).toEqual(['A', 'B']);
  });

  it('推演分支遇到 PASS 时正确推进回合翻转，不导致后续手棋色错乱', () => {
    const board = new Board19();
    const fact: MoveFactSheet = {
      moveNum: 1,
      mover: 'black',
      playerRankLabel: '1段',
      coachTier: 'strong',
      phase: 'endgame',
      playedCoord: 'A1',
      bestCoord: 'Q16',
      grade: 'mistake',
      gradeLabelZh: '失误',
      ptLoss: 3.5,
      wrLossPct: 12,
      blackWinrateAfter: 45,
      blackScoreLeadAfter: -2,
      playedPv: [],
      // 黑 Q16 -> 白 PASS -> 黑 D4 -> 白 Q4
      bestPv: ['Q16', 'PASS', 'D4', 'Q4'],
      tacticalTags: [],
      tacticalNotesZh: [],
    };

    const slide = buildSlideFromFactSheet19({
      id: 'pass_flip_test',
      baseBoard: board,
      fact,
    });
    expect(slide).not.toBeNull();
    const bestBranch = slide?.branches.find((b) => b.key === 'best');
    expect(bestBranch?.frames.map((f) => [f.coord, f.color])).toEqual([
      ['Q16', BLACK],
      ['D4', BLACK],
      ['Q4', WHITE],
    ]);
  });

  it('揭晓正解（mistake_alert）时点击棋盘正解点直接改下正解，点其他空点绝不误保留原错手', () => {
    const board = new Board19();
    const q16 = coordToPt('Q16')!;
    const a1 = coordToPt('A1')!;
    const d4 = coordToPt('D4')!;
    const fact: MoveFactSheet = {
      moveNum: 1,
      mover: 'black',
      playerRankLabel: '15级',
      coachTier: 'beginner',
      phase: 'opening',
      playedCoord: 'A1',
      bestCoord: 'Q16',
      grade: 'blunder',
      gradeLabelZh: '严重失误',
      ptLoss: 8.5,
      wrLossPct: 24,
      blackWinrateAfter: 28,
      blackScoreLeadAfter: -8.5,
      playedPv: ['Q16', 'D4'],
      bestPv: ['Q16', 'D16', 'Q4'],
      tacticalTags: [],
      tacticalNotesZh: [],
    };
    const model = buildTacticalOverlayFromFact19({
      id: 'alert_click',
      source: 'mistake_alert',
      baseBoard: board,
      fact,
    })!;
    const bestOpt = model.options[0]!;
    const actualOpt = model.options[1]!;

    expect(
      resolveTacticalBoardClickAction({
        source: 'mistake_alert',
        activeOption: bestOpt,
        inactiveOptions: [actualOpt],
        clickedPt: q16,
        canAdoptMistakeBest: true,
      }),
    ).toEqual({ type: 'adopt_best', pt: q16 });

    expect(
      resolveTacticalBoardClickAction({
        source: 'mistake_alert',
        activeOption: bestOpt,
        inactiveOptions: [actualOpt],
        clickedPt: a1,
        canAdoptMistakeBest: true,
      }),
    ).toEqual({ type: 'select_option', optionId: 'actual' });

    expect(
      resolveTacticalBoardClickAction({
        source: 'mistake_alert',
        activeOption: bestOpt,
        inactiveOptions: [actualOpt],
        clickedPt: d4,
        canAdoptMistakeBest: true,
      }),
    ).toEqual({ type: 'noop' });

    expect(
      resolveTacticalBoardClickAction({
        source: 'mistake_alert',
        activeOption: bestOpt,
        inactiveOptions: [actualOpt],
        clickedPt: null,
        canAdoptMistakeBest: true,
      }),
    ).toEqual({ type: 'noop' });

    expect(
      resolveTacticalBoardClickAction({
        source: 'mistake_alert',
        activeOption: actualOpt,
        inactiveOptions: [bestOpt],
        clickedPt: a1,
        canAdoptMistakeBest: true,
      }),
    ).toEqual({ type: 'noop' });

    const hintModel = buildTacticalOverlayFromAnalysis19({
      id: 'hint_click',
      moveNum: 0,
      baseBoard: board,
      analysis: createEmptyAnalysis([
        { c: 'Q16', pv: ['D4'], wr: 0.56, lead: 1.4, visits: 60, prior: 0.42 },
      ]),
      canCommitMove: true,
    })!;
    expect(
      resolveTacticalBoardClickAction({
        source: 'hint',
        activeOption: hintModel.options[0]!,
        inactiveOptions: [],
        clickedPt: q16,
        canAdoptMistakeBest: false,
      }),
    ).toEqual({ type: 'commit_hint', pt: q16 });
    expect(
      resolveTacticalBoardClickAction({
        source: 'hint',
        activeOption: hintModel.options[0]!,
        inactiveOptions: [],
        clickedPt: d4,
        canAdoptMistakeBest: false,
      }),
    ).toEqual({ type: 'passthrough' });

    const renderBoardTree = (props: Parameters<typeof Board19Svg>[0]): React.ReactNode => {
      const hookSlots: unknown[] = [];
      let slotCursor = 0;
      const origInternals = (
        React as unknown as {
          __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: {
            H: Record<string, unknown> | null;
          };
        }
      ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
      const prevDispatcher = origInternals.H;
      origInternals.H = {
        useState: <T,>(init: T | (() => T)) => {
          const idx = slotCursor++;
          if (!(idx in hookSlots)) {
            hookSlots[idx] = typeof init === 'function' ? (init as () => T)() : init;
          }
          const setState = (next: T | ((prev: T) => T)) => {
            hookSlots[idx] =
              typeof next === 'function'
                ? (next as (prev: T) => T)(hookSlots[idx] as T)
                : next;
          };
          return [hookSlots[idx] as T, setState];
        },
        useMemo: <T,>(factory: () => T) => {
          slotCursor++;
          return factory();
        },
        useRef: <T,>(init: T) => {
          const idx = slotCursor++;
          if (!(idx in hookSlots)) hookSlots[idx] = { current: init };
          return hookSlots[idx] as { current: T };
        },
        useEffect: () => {
          slotCursor++;
        },
      };
      try {
        const boardRenderFn =
          (Board19Svg as unknown as { type?: (p: typeof props) => React.ReactNode }).type ??
          (Board19Svg as unknown as (p: typeof props) => React.ReactNode);
        return boardRenderFn(props) as React.ReactNode;
      } finally {
        origInternals.H = prevDispatcher;
      }
    };

    type ClickableTarget = {
      onPointerDown?: (ev: { stopPropagation: () => void }) => void;
      onClick?: (ev: { stopPropagation: () => void }) => void;
      'data-tactical-commit-target'?: string;
    };
    const collectCommitTargets = (node: React.ReactNode, out: ClickableTarget[] = []): ClickableTarget[] => {
      if (Array.isArray(node)) {
        for (const child of node) collectCommitTargets(child, out);
        return out;
      }
      if (!React.isValidElement(node)) return out;
      const props = node.props as ClickableTarget & { children?: React.ReactNode };
      if (props['data-tactical-commit-target'] === 'true') {
        out.push(props);
      }
      if (props.children !== undefined) {
        collectCommitTargets(props.children, out);
      }
      return out;
    };

    const adoptedPoints: number[] = [];
    const tree = renderBoardTree({
      board,
      lastMove: PASS,
      interactive: true,
      confirmTap: false,
      showLiberties: false,
      tacticalOverlay: {
        model,
        activeOptionId: bestOpt.id,
        highlightedStep: null,
      },
      onUndoAndPlayBest: (pt) => adoptedPoints.push(pt),
      onPlayPoint: () => {},
    });
    const commitTargets = collectCommitTargets(tree);
    expect(commitTargets.length).toBeGreaterThanOrEqual(2);
    for (const target of commitTargets) {
      target.onPointerDown?.({ stopPropagation: () => {} });
      target.onClick?.({ stopPropagation: () => {} });
    }
    expect(adoptedPoints).toEqual(commitTargets.map(() => q16));

    // 验证 1 气最新手外缘标记环（r=28.8）与打吃虚线环（r=25.9）半径分层不重叠
    const atariBoard = new Board19();
    atariBoard.toPlay = BLACK;
    atariBoard.play(coordToPt('A2')!);
    atariBoard.toPlay = WHITE;
    atariBoard.play(coordToPt('A1')!);
    const atariHtml = renderToStaticMarkup(
      React.createElement(Board19Svg, {
        board: atariBoard,
        lastMove: coordToPt('A1')!,
        interactive: true,
        confirmTap: false,
        showLiberties: true,
        onPlayPoint: () => {},
      }),
    );
    const rMatches = [...atariHtml.matchAll(/r="([0-9.]+)"/g)].map((m) => Number(m[1]));
    expect(rMatches.some((r) => Math.abs(r - 28.8) < 1e-6)).toBe(true);
    expect(rMatches.some((r) => Math.abs(r - 25.9) < 1e-6)).toBe(true);

    // 验证点目与形势判断模式下不渲染扩散波纹
    const scoringHtml = renderToStaticMarkup(
      React.createElement(Board19Svg, {
        board,
        lastMove: PASS,
        interactive: false,
        confirmTap: false,
        showLiberties: false,
        scoringView: {
          deadStones: new Set<number>(),
          owner: new Int8Array(361),
          interactiveDeadToggle: false,
        },
        onPlayPoint: () => {},
      }),
    );
    expect(scoringHtml).not.toContain('go-impact-ripple');

    const territoryHtml = renderToStaticMarkup(
      React.createElement(Board19Svg, {
        board,
        lastMove: PASS,
        interactive: false,
        confirmTap: false,
        showLiberties: false,
        territoryView: {
          blackOwnership: new Float32Array(361),
          deadStones: new Set<number>(),
        },
        onPlayPoint: () => {},
      }),
    );
    expect(territoryHtml).not.toContain('go-impact-ripple');
  });

  it('demo 推演态点击棋盘返回 dismiss 避免锁死，卡片显示“收起推演”且解析区采用 15px 护眼排版', () => {
    const board = new Board19();
    const demoSlide = buildSlideFromBoardDemo19({
      id: 'demo_79',
      moveNum: 79,
      baseBoard: board,
      demo: {
        moves: ['L12', 'L14'],
        highlights: [{ coord: 'L12', tone: 'good', label: '推荐' }],
      },
    });
    expect(demoSlide).not.toBeNull();
    const demoModel = buildTacticalOverlayFromSlide19(demoSlide!);
    expect(demoModel).not.toBeNull();
    expect(demoModel!.source).toBe('demo');
    expect(demoModel!.moveNum).toBe(79);

    const opt = demoModel!.options[0]!;
    // 点击棋盘任意空白交叉点（非分支锚点）应 dismiss 退出推演，而非 noop 死锁
    expect(
      resolveTacticalBoardClickAction({
        source: 'demo',
        activeOption: opt,
        inactiveOptions: [],
        clickedPt: coordToPt('D4')!,
        canAdoptMistakeBest: true,
      }),
    ).toEqual({ type: 'dismiss' });

    const demoCardHtml = renderToStaticMarkup(
      React.createElement(BoardTacticalCard, {
        model: demoModel!,
        activeOptionId: opt.id,
        highlightedStep: null,
        onSelectOption: () => {},
        onHighlightStep: () => {},
        onAskCoachDetail: () => {},
        onClose: () => {},
      }),
    );
    expect(demoCardHtml).toContain('收起推演');
    expect(demoCardHtml).not.toContain('请佐为细讲');

    // 带完整三段式 explanation 的揭晓解析卡：合并冗余顶盒并采用 15px (0.9375rem) 正文与 14px 手顺
    const fact: MoveFactSheet = {
      moveNum: 79,
      mover: 'black',
      playerRankLabel: '15级',
      coachTier: 'beginner',
      phase: 'middlegame',
      playedCoord: 'N6',
      bestCoord: 'L12',
      grade: 'blunder',
      gradeLabelZh: '恶手',
      ptLoss: 12.0,
      wrLossPct: 30,
      blackWinrateAfter: 25,
      blackScoreLeadAfter: -12.0,
      playedPv: ['S7'],
      bestPv: ['L12', 'L14'],
      tacticalTags: [],
      tacticalNotesZh: [],
      refutation: {
        replyCoord: 'S7',
        consequenceZh: '打吃己方 S6 的 1 子（剩 1 口气）',
        pv: ['S7'],
      },
    };
    const explanation = buildFullExplanation19({
      moveNum: 79,
      playedCoord: 'N6',
      expectedCoord: 'L12',
      fact,
    });
    const revealModel = buildTacticalOverlayFromFact19({
      id: 'reveal_79',
      source: 'mistake_alert',
      baseBoard: board,
      fact,
      explanation,
    })!;
    const revealHtml = renderToStaticMarkup(
      React.createElement(BoardTacticalCard, {
        model: revealModel,
        activeOptionId: revealModel.defaultOptionId,
        highlightedStep: null,
        isLiveMistakeReveal: true,
        onSelectOption: () => {},
        onHighlightStep: () => {},
        onAskCoachDetail: () => {},
        onClose: () => {},
      }),
    );
    expect(revealHtml).toContain('打吃己方 S6 的 1 子');
    expect(revealHtml).not.toMatch(/text-\[(?:9|10|11)(?:\.\d+)?px\]/);
    // 精准锁死解析正文 <ul> 为 15px (text-[0.9375rem])，防止退化回 text-xs / text-[12px]
    const ulClasses = [...revealHtml.matchAll(/<ul class="([^"]+)"/g)].map((m) => m[1]!);
    expect(ulClasses.length).toBeGreaterThanOrEqual(2);
    for (const cls of ulClasses) {
      expect(cls).toContain('text-[0.9375rem]');
      expect(cls).not.toMatch(/\btext-(?:xs|\[\d+(?:\.\d+)?px\])\b/);
    }
    // 精准锁死“变化手顺”步骤按钮为 14px (text-sm) 且序号云子为 24px (h-6 w-6)
    const seqIdx = revealHtml.indexOf('变化手顺');
    expect(seqIdx).toBeGreaterThan(-1);
    const seqSlice = revealHtml.slice(seqIdx);
    const stepButtonClasses = [...seqSlice.matchAll(/<button[^>]*class="([^"]*text-left[^"]*)"/g)].map(
      (m) => m[1]!,
    );
    expect(stepButtonClasses.length).toBeGreaterThanOrEqual(1);
    for (const cls of stepButtonClasses) {
      expect(cls).toContain('text-sm');
      expect(cls).not.toMatch(/\btext-(?:xs|\[\d+(?:\.\d+)?px\])\b/);
    }
    expect(seqSlice).toContain('h-6 w-6');
  });

  it('shouldUpdateBoardHover 仅允许桌面鼠标在未锁定交互态下更新悬停预览，阻断触屏与锁定态虚影', () => {
    expect(
      shouldUpdateBoardHover({
        pointerType: 'mouse',
        annotateMode: false,
        interactive: true,
        isPreviewLocked: false,
      }),
    ).toBe(true);
    // 触屏与手写笔不得写入 hoverPt
    expect(
      shouldUpdateBoardHover({
        pointerType: 'touch',
        annotateMode: false,
        interactive: true,
        isPreviewLocked: false,
      }),
    ).toBe(false);
    expect(
      shouldUpdateBoardHover({
        pointerType: 'pen',
        annotateMode: false,
        interactive: true,
        isPreviewLocked: false,
      }),
    ).toBe(false);
    // 正解浮卡锁定、AI 思考或圈选模式期间不写入悬停点
    expect(
      shouldUpdateBoardHover({
        pointerType: 'mouse',
        annotateMode: false,
        interactive: true,
        isPreviewLocked: true,
      }),
    ).toBe(false);
    expect(
      shouldUpdateBoardHover({
        pointerType: 'mouse',
        annotateMode: false,
        interactive: false,
        isPreviewLocked: false,
      }),
    ).toBe(false);
    expect(
      shouldUpdateBoardHover({
        pointerType: 'mouse',
        annotateMode: true,
        interactive: true,
        isPreviewLocked: false,
      }),
    ).toBe(false);
  });
});
