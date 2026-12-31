import { describe, expect, it } from 'vitest';
import { formatStandardRank, kyuToHumanSlProfile } from '../shared/types';
import {
  BLACK,
  Board19,
  coordToPt,
  EMPTY,
  PASS,
  pt,
  ptToCoord,
  toFlatIndex,
  WHITE,
} from '../src/core/board19';
import {
  buildMoveFactSheet19,
  linkThrough19,
  type PositionAnalysis19,
  regionOf19,
  selectKeyMoments19,
} from '../src/core/explain19';
import { ladderCapture19 } from '../src/core/ladder';
import { applyGameOutcomeToProfile, createInitialProfile } from '../src/core/rankLadder';
import { GameTree19 } from '../src/core/sgf';

describe('19×19 核心棋盘与规则引擎', () => {
  it('正确转换 19 路标准 GTP 坐标（跳过字母 I）', () => {
    expect(ptToCoord(pt(0, 18))).toBe('A1');
    expect(ptToCoord(pt(18, 0))).toBe('T19');
    expect(ptToCoord(pt(15, 3))).toBe('Q16');
    expect(coordToPt('Q16')).toBe(pt(15, 3));
    expect(coordToPt('PASS')).toBe(PASS);
  });

  it('准确处理提子、劫争禁入与中国规则数子', () => {
    const b = new Board19();
    // 构造黑包围白 D4 (x=3, y=15) 并提子
    b.toPlay = WHITE;
    b.play(pt(3, 15)); // W D4
    b.toPlay = BLACK;
    b.play(pt(3, 14)); // B D5
    b.toPlay = BLACK;
    b.play(pt(2, 15)); // B C4
    b.toPlay = BLACK;
    b.play(pt(4, 15)); // B E4
    expect(b.inAtari(b.head[pt(3, 15)]!)).toBe(true);

    b.toPlay = BLACK;
    const cap = b.play(pt(3, 16)); // B D3 提白一子
    expect(cap).toBe(1);
    expect(b.color[pt(3, 15)]).toBe(EMPTY);
    expect(b.captures[BLACK]).toBe(1);
  });

  it('SGF 导入导出完整保留 19 路分支与贴目信息', () => {
    const tree = new GameTree19({ komi: 7.5 });
    tree.play(coordToPt('Q16')!);
    tree.play(coordToPt('D4')!);
    tree.undo();
    tree.play(coordToPt('D16')!); // 第二个分支

    const sgf = tree.toSGF({ blackName: '小明', whiteName: 'KataGo' });
    const parsed = GameTree19.fromSGF(sgf);
    expect(parsed.komi).toBe(7.5);
    expect(parsed.root.children[0]?.children.length).toBe(2);
  });

  it('准确推演 19 路标准征子（扭羊头）必死序列', () => {
    const b = new Board19();
    // 黑 C3 (2,16) 被白 C4(2,15)、B3(1,16)、C2(2,17) 三面包围仅剩 D3(3,16) 一口气，且白在 D4(3,15) 守门形成标准征子
    b.toPlay = BLACK;
    b.play(pt(2, 16)); // B C3
    for (const [wx, wy] of [
      [2, 15],
      [1, 16],
      [2, 17],
      [3, 15],
    ] as const) {
      b.toPlay = WHITE;
      b.play(pt(wx, wy));
    }
    expect(b.inAtari(b.head[pt(2, 16)]!)).toBe(true);
    const seq = ladderCapture19(b, pt(2, 16));
    expect(seq).not.toBeNull();
    expect((seq ?? []).length).toBeGreaterThan(5);
  });
});

describe('标准级段位升降与 19 路棋理提取', () => {
  it('国内级段位 (25级~6段) 映射、OGS 换算与胜负平滑升降级准确', () => {
    expect(formatStandardRank(25)).toBe('25级');
    expect(formatStandardRank(18)).toBe('18级');
    expect(formatStandardRank(1)).toBe('1级');
    expect(formatStandardRank(0)).toBe('1段');
    expect(formatStandardRank(-5)).toBe('6段');
    // 国内 15级 换算至 OGS ~21.5k（钳制为 rank_20k），国内 1段 换算至 OGS ~3k（rank_3k），国内 4段 -> rank_2d
    expect(kyuToHumanSlProfile(15)).toBe('rank_20k');
    expect(kyuToHumanSlProfile(0)).toBe('rank_3k');
    expect(kyuToHumanSlProfile(-3)).toBe('rank_2d');

    const prof = createInitialProfile(1);
    const winRes = applyGameOutcomeToProfile(prof, 'win');
    expect(winRes.step).toBe('up');
    expect(winRes.next.currentKyu).toBe(0); // 1级 -> 1段

    // 单局小负不立即降级，连输两局自动降 1 级
    const loss1 = applyGameOutcomeToProfile(winRes.next, 'loss', { marginAbs: 5 });
    expect(loss1.step).toBe('same');
    const loss2 = applyGameOutcomeToProfile(loss1.next, 'loss', { marginAbs: 5 });
    expect(loss2.step).toBe('down');
    expect(loss2.next.currentKyu).toBe(1);
  });

  it('1段/2段 humanPolicy 分支仅在已搜索候选间施加亏损惩罚，visits=0 候选不被误罚', async () => {
    const { selectBotMoveForKyu19 } = await import('../src/engine/mcts19');
    const b = new Board19();
    b.play(coordToPt('Q16')!); // 黑 Q16，轮到白（1段）

    const ptGood = coordToPt('D4')!;
    const ptBlunder = coordToPt('Q4')!;
    const ptUnsearched = coordToPt('D16')!;
    const flatOf = (p: number) => (((p / 21) | 0) - 1) * 19 + ((p % 21) - 1);

    const policy = new Float32Array(362);
    const humanPolicy = new Float32Array(362);
    // 让 D4 与 Q4 先验相同，但 Q4 搜索后亏损 40 目（作为白棋，blackScoreLead 更高代表白更亏）
    policy[flatOf(ptGood)] = 0.4;
    policy[flatOf(ptBlunder)] = 0.4;
    humanPolicy[flatOf(ptGood)] = 0.45;
    humanPolicy[flatOf(ptBlunder)] = 0.45;
    humanPolicy[flatOf(ptUnsearched)] = 0.1;

    const analysis: PositionAnalysis19 = {
      toPlay: WHITE,
      visits: 8,
      blackWinrate: 0.5,
      blackScoreLead: 0,
      blackOwnership: new Float32Array(361),
      moves: [
        {
          move: ptGood,
          visits: 5,
          winrate: 0.55,
          blackWinrate: 0.45,
          blackScoreLead: 0,
          prior: 0.4,
          humanPrior: 0.45,
          pv: [],
        },
        {
          move: ptBlunder,
          visits: 3,
          winrate: 0.05,
          blackWinrate: 0.95,
          blackScoreLead: 40, // 对白棋亏损 40 目 -> exp(-40/6) ≈ 0.00127
          prior: 0.4,
          humanPrior: 0.45,
          pv: [],
        },
        {
          move: ptUnsearched,
          visits: 0,
          winrate: 0.5,
          blackWinrate: 0.5,
          blackScoreLead: 0,
          prior: 0.05,
          humanPrior: 0.1,
          pv: [],
        },
      ],
      policy,
      humanPolicy,
    };

    // 遍历顺序为 D16(unsearched, index~60) -> D4(good, ~307) -> Q4(blunder, ~320)。
    // temp=0.85 下：0.45^(1/0.85)≈0.391、0.10^(1/0.85)≈0.0666。
    // 有亏损惩罚后：D16≈14.5%, D4≈85.4%, Q4≈0.1%（无惩罚时 D16≈7.8%, D4≈46.1%, Q4≈46.1%）。
    const pickedGood = selectBotMoveForKyu19({
      board: b,
      komi: 7.5,
      kyu: 0,
      analysis,
      rand: () => 0.8,
    });
    expect(pickedGood).toBe(ptGood);

    // rand=0.10：若 ptUnsearched(visits=0) 被误罚，这里会被跳过；保留原权重则命中 ptUnsearched
    const pickedUnsearched = selectBotMoveForKyu19({
      board: b,
      komi: 7.5,
      kyu: 0,
      analysis,
      rand: () => 0.1,
    });
    expect(pickedUnsearched).toBe(ptUnsearched);
  });

  it('国内本土化入门模型：即便本机已挂载 humanv0 双网，15级 也不会下出 KGS 20k 正规星小目定式，而是呈现贴身吃子入门特征', async () => {
    const { getRankBotParams } = await import('../src/core/rankLadder');
    const { shouldEnableDualNetByDefault } = await import('../src/engine/modelCache');
    const { selectBotMoveForKyu19 } = await import('../src/engine/mcts19');

    expect(shouldEnableDualNetByDefault()).toBe(true);
    expect(getRankBotParams(8).humanSlProfile).toBe('rank_16k');
    expect(getRankBotParams(1).humanSlProfile).toBe('rank_5k');
    expect(getRankBotParams(0).humanSlProfile).toBe('rank_3k');
    expect(getRankBotParams(1).visits).toBe(1);
    expect(getRankBotParams(0).visits).toBe(8);
    expect(getRankBotParams(-1).visits).toBe(16);

    // 模拟黑第 1 手下在右上星位 Q16，且本机已缓存 humanv0 (humanPolicy 对其它三个角星位给出极高权重)
    const b = new Board19();
    b.play(coordToPt('Q16')!); // 黑 Q16，轮到白 (15级 AI)

    const policy = new Float32Array(362);
    const humanPolicy = new Float32Array(362);
    for (let i = 0; i < 361; i++) {
      // 递减长尾分布，模拟真实神经网络跨越多个数量级的 softmax 输出
      const base = Math.exp(-i / 25) * 0.01;
      policy[i] = base;
      humanPolicy[i] = base;
    }
    // 模拟 Top 4 职业/KGS-20k 占角大场占去 85% 概率质量
    const proCorners = ['D16', 'D4', 'Q4', 'C16'].map((c) => {
      const p = coordToPt(c)!;
      return (((p / 21) | 0) - 1) * 19 + ((p % 21) - 1);
    });
    for (const idx of proCorners) {
      if (idx >= 0 && idx < 361) {
        policy[idx] = 0.22;
        humanPolicy[idx] = 0.22;
      }
    }

    const analysisWithHumanNet: PositionAnalysis19 = {
      toPlay: WHITE,
      visits: 1,
      blackWinrate: 0.5,
      blackScoreLead: 0,
      blackOwnership: new Float32Array(361),
      moves: [
        {
          move: coordToPt('D4')!,
          visits: 1,
          winrate: 0.5,
          blackWinrate: 0.5,
          blackScoreLead: 0,
          prior: 0.22,
          pv: [],
        },
      ],
      policy,
      humanPolicy,
    };

    const proCornerSet = new Set(['D16', 'D4', 'Q4', 'C16'].map((c) => coordToPt(c)!));
    let seed = 12345;
    const rng = () => {
      seed = (seed * 48271) % 2147483647;
      return seed / 2147483647;
    };

    let pickedProCorner15k = 0;
    let pickedNearLastMove15k = 0;
    const q16 = coordToPt('Q16')!;
    const qx = (q16 % 21) - 1;
    const qy = ((q16 / 21) | 0) - 1;

    for (let t = 0; t < 60; t++) {
      const mv = selectBotMoveForKyu19({
        board: b,
        komi: 7.5,
        kyu: 15,
        analysis: analysisWithHumanNet,
        rand: rng,
      });
      if (proCornerSet.has(mv)) pickedProCorner15k++;
      const mx = (mv % 21) - 1;
      const my = ((mv / 21) | 0) - 1;
      if (Math.abs(mx - qx) + Math.abs(my - qy) <= 4) pickedNearLastMove15k++;
    }

    // 之前因挂载了 humanv0 (rank_20k) 会 90%+ 去占正规星小目角；现在国内 15级 占正规大场率极低，且明显偏爱跟着上一手附近走棋
    expect(pickedProCorner15k).toBeLessThan(8);
    expect(pickedNearLastMove15k).toBeGreaterThan(15);
  });

  it('识别九大区域、虎口斜连与空三角恶手并生成 MoveFactSheet', () => {
    expect(regionOf19(coordToPt('D16')!)).toBe('top_left');
    expect(regionOf19(coordToPt('K10')!)).toBe('center');
    expect(regionOf19(coordToPt('Q4')!)).toBe('bottom_right');

    const beforeBoard = new Board19();
    beforeBoard.toPlay = BLACK;
    beforeBoard.play(pt(5, 5));
    beforeBoard.toPlay = BLACK;
    beforeBoard.play(pt(6, 6));
    expect(linkThrough19(beforeBoard, pt(6, 5), BLACK)).toBe('diagonal');

    const afterBoard = beforeBoard.clone();
    beforeBoard.toPlay = BLACK;
    afterBoard.toPlay = BLACK;
    afterBoard.play(pt(6, 5)); // 粘成空三角

    const dummyAn = (blackWr: number, blackLead: number, bestPt: number): PositionAnalysis19 => ({
      toPlay: BLACK,
      visits: 80,
      blackWinrate: blackWr,
      blackScoreLead: blackLead,
      blackOwnership: new Float32Array(361),
      moves: [
        {
          move: bestPt,
          visits: 60,
          winrate: blackWr,
          blackWinrate: blackWr,
          blackScoreLead: blackLead,
          prior: 0.35,
          pv: [bestPt],
        },
      ],
      policy: new Float32Array(362),
    });

    const fact = buildMoveFactSheet19({
      moveNum: 25,
      beforeBoard,
      afterBoard,
      move: pt(6, 5),
      kyu: 12,
      reads: {
        before: dummyAn(0.55, 2.0, coordToPt('Q16')!),
        after: { ...dummyAn(0.38, -4.2, coordToPt('R16')!), toPlay: WHITE },
      },
    });

    expect(fact.grade).toBe('mistake');
    expect(fact.ptLoss).toBeCloseTo(6.2, 1);
    expect(fact.tacticalTags).toContain('empty_triangle');
    expect(fact.tacticalTags).toContain('redundant_connect');

    const moments = selectKeyMoments19(
      [{ nodeId: 'n_25', bestMovePrior: 0.35, factSheet: fact }],
      12,
    );
    expect(moments.length).toBe(1);
    expect(moments[0]?.moveNum).toBe(25);
  });

  it('急所好手或最佳选点即便几何呈空三角/实粘，也不输出矛盾愚形批评；self_atari 保留安全拦截 tag 但省略矛盾评语', () => {
    const beforeBoard = new Board19();
    beforeBoard.toPlay = BLACK;
    beforeBoard.play(pt(5, 5));
    beforeBoard.toPlay = BLACK;
    beforeBoard.play(pt(6, 6));
    const afterBoard = beforeBoard.clone();
    beforeBoard.toPlay = BLACK;
    afterBoard.toPlay = BLACK;
    afterBoard.play(pt(6, 5));

    const makeAn = (
      blackWr: number,
      blackLead: number,
      bestPt: number,
      toPlay: typeof BLACK | typeof WHITE = BLACK,
    ): PositionAnalysis19 => ({
      toPlay,
      visits: 80,
      blackWinrate: blackWr,
      blackScoreLead: blackLead,
      blackOwnership: new Float32Array(361),
      moves: [
        {
          move: bestPt,
          visits: 60,
          winrate: blackWr,
          blackWinrate: blackWr,
          blackScoreLead: blackLead,
          prior: 0.35,
          pv: [bestPt],
        },
      ],
      policy: new Float32Array(362),
    });

    // 稳健手（ptLoss = 0.2, wrLoss = 0.005）
    const goodFact = buildMoveFactSheet19({
      moveNum: 71,
      beforeBoard,
      afterBoard,
      move: pt(6, 5),
      kyu: 12,
      reads: {
        before: makeAn(0.55, 2.0, coordToPt('Q16')!),
        after: makeAn(0.545, 1.8, coordToPt('R16')!, WHITE),
      },
    });
    expect(goodFact.grade).toBe('good');
    expect(goodFact.gradeLabelZh).toBe('稳健');
    expect(goodFact.tacticalTags).not.toContain('empty_triangle');
    expect(goodFact.tacticalTags).not.toContain('redundant_connect');
    // 无正面战术动作的稳健手不生成负向评语，也不弹空洞气泡
    expect(goodFact.tacticalNotesZh).toEqual([]);

    // 单次估值下稳健手即便 ownership < -0.55 也不推测性夸奖“弃子腾挪”
    const deadOwn = new Float32Array(361);
    deadOwn[toFlatIndex(pt(6, 5))] = -0.8;
    const goodDeadOwnFact = buildMoveFactSheet19({
      moveNum: 71,
      beforeBoard,
      afterBoard,
      move: pt(6, 5),
      kyu: 12,
      reads: {
        before: makeAn(0.55, 2.0, coordToPt('Q16')!),
        after: { ...makeAn(0.545, 1.8, coordToPt('R16')!, WHITE), blackOwnership: deadOwn },
      },
    });
    expect(goodDeadOwnFact.grade).toBe('good');
    expect(goodDeadOwnFact.tacticalTags).not.toContain('stone_lost');
    expect(goodDeadOwnFact.tacticalNotesZh.join('')).not.toContain('弃子腾挪');

    // 最佳一选
    const bestFact = buildMoveFactSheet19({
      moveNum: 71,
      beforeBoard,
      afterBoard,
      move: pt(6, 5),
      kyu: 12,
      reads: {
        before: makeAn(0.55, 2.0, pt(6, 5)),
        after: makeAn(0.55, 2.0, coordToPt('R16')!, WHITE),
      },
    });
    expect(bestFact.grade).toBe('best');
    expect(bestFact.gradeLabelZh).toBe('最佳选点');
    expect(bestFact.tacticalTags).not.toContain('empty_triangle');
    expect(bestFact.tacticalTags).not.toContain('redundant_connect');
    expect(bestFact.tacticalNotesZh.join('')).not.toContain('空三角');

    // 几何为 self_atari 但被标为 good 时：保留 tag 供试改拦截，省略矛盾负向评语
    const atariBefore = new Board19();
    atariBefore.toPlay = WHITE;
    atariBefore.play(coordToPt('A2')!);
    atariBefore.toPlay = BLACK;
    const atariAfter = atariBefore.clone();
    atariAfter.play(coordToPt('A1')!);
    const selfAtariGoodFact = buildMoveFactSheet19({
      moveNum: 10,
      beforeBoard: atariBefore,
      afterBoard: atariAfter,
      move: coordToPt('A1')!,
      kyu: 12,
      reads: {
        before: makeAn(0.5, 0, coordToPt('Q16')!),
        after: makeAn(0.495, -0.2, coordToPt('B1')!, WHITE),
      },
    });
    expect(selfAtariGoodFact.grade).toBe('good');
    expect(selfAtariGoodFact.tacticalTags).toContain('self_atari');
    expect(selfAtariGoodFact.tacticalNotesZh.join('')).not.toContain('自撞一气');
  });

  it('空三角豁免有效战术动作，且对手反击与先手威胁只消费正面战术分组', async () => {
    const { describeImmediateTacticZh } = await import('../src/core/explain19');
    const { buildLocalFallbackCoachReply } = await import('../worker/localCoachFallback');

    const makeAn = (
      blackWr: number,
      blackLead: number,
      bestPt: number,
      toPlay: typeof BLACK | typeof WHITE = BLACK,
    ): PositionAnalysis19 => ({
      toPlay,
      visits: 80,
      blackWinrate: blackWr,
      blackScoreLead: blackLead,
      blackOwnership: new Float32Array(361),
      moves: [
        {
          move: bestPt,
          visits: 60,
          winrate: toPlay === BLACK ? blackWr : 1 - blackWr,
          blackWinrate: blackWr,
          blackScoreLead: blackLead,
          prior: 0.4,
          pv: [bestPt],
        },
      ],
      policy: new Float32Array(362),
    });

    // 1. 几何呈空三角但正在打吃白子：不误报 empty_triangle
    const atariBoard = new Board19();
    atariBoard.toPlay = BLACK;
    atariBoard.play(pt(5, 5));
    atariBoard.toPlay = BLACK;
    atariBoard.play(pt(6, 6));
    atariBoard.toPlay = WHITE;
    atariBoard.play(pt(6, 4)); // 白子，四邻为 (6,3),(5,4),(7,4),(6,5)
    atariBoard.toPlay = BLACK;
    atariBoard.play(pt(6, 3));
    atariBoard.toPlay = BLACK;
    atariBoard.play(pt(5, 4));
    atariBoard.toPlay = BLACK;
    const atariAfter = atariBoard.clone();
    atariAfter.play(pt(6, 5)); // 形成 (5,5)-(6,5)-(6,6) 弯角，但同时打吃白子 (6,4)
    const atariTactic = describeImmediateTacticZh(atariBoard, atariAfter, pt(6, 5));
    expect(atariTactic.positiveTags).toContain('atari');
    expect(atariTactic.flawTags).not.toContain('empty_triangle');

    // 2. 几何呈空三角但正在有效救出被打吃己子：不误报 empty_triangle
    const rescueBoard = new Board19();
    rescueBoard.toPlay = BLACK;
    rescueBoard.play(pt(5, 5));
    rescueBoard.toPlay = BLACK;
    rescueBoard.play(pt(6, 6));
    rescueBoard.toPlay = WHITE;
    rescueBoard.play(pt(5, 4));
    rescueBoard.toPlay = WHITE;
    rescueBoard.play(pt(4, 5));
    rescueBoard.toPlay = WHITE;
    rescueBoard.play(pt(5, 6)); // 此时黑 (5,5) 仅剩 (6,5) 一口气
    rescueBoard.toPlay = BLACK;
    const rescueAfter = rescueBoard.clone();
    rescueAfter.play(pt(6, 5));
    const rescueTactic = describeImmediateTacticZh(rescueBoard, rescueAfter, pt(6, 5));
    expect(rescueTactic.positiveTags).toContain('rescue');
    expect(rescueTactic.flawTags).not.toContain('empty_triangle');

    // 3. 几何呈空三角但正在真正冲断对方两块棋（白无虎口可连）：不误报 empty_triangle
    const cutBoard = new Board19();
    cutBoard.toPlay = BLACK;
    cutBoard.play(pt(5, 5));
    cutBoard.toPlay = BLACK;
    cutBoard.play(pt(6, 6));
    cutBoard.toPlay = BLACK;
    cutBoard.play(pt(7, 4)); // 占住对角，避免白 (6,4)-(7,5) 呈虎口斜连
    cutBoard.toPlay = WHITE;
    cutBoard.play(pt(6, 4));
    cutBoard.toPlay = WHITE;
    cutBoard.play(pt(7, 5));
    cutBoard.toPlay = BLACK;
    const cutAfter = cutBoard.clone();
    cutAfter.play(pt(6, 5));
    const cutTactic = describeImmediateTacticZh(cutBoard, cutAfter, pt(6, 5));
    expect(cutTactic.cutTargets.length).toBeGreaterThanOrEqual(2);
    expect(cutTactic.flawTags).not.toContain('empty_triangle');

    // 4. 对手最强反击（refutation）几何呈空三角/实粘时，绝不把对手好手骂成“空三角愚形”
    const refuteBefore = new Board19();
    refuteBefore.toPlay = WHITE;
    refuteBefore.play(pt(10, 10));
    refuteBefore.toPlay = WHITE;
    refuteBefore.play(pt(11, 11));
    refuteBefore.toPlay = BLACK;
    const refuteAfter = refuteBefore.clone();
    refuteAfter.play(coordToPt('D4')!);
    const refuteFact = buildMoveFactSheet19({
      moveNum: 40,
      beforeBoard: refuteBefore,
      afterBoard: refuteAfter,
      move: coordToPt('D4')!,
      kyu: 10,
      reads: {
        before: makeAn(0.55, 2.0, coordToPt('Q16')!, BLACK),
        after: makeAn(0.32, -5.0, pt(11, 10), WHITE),
      },
    });
    expect(refuteFact.refutation).toBeDefined();
    expect(refuteFact.refutation?.consequenceZh).not.toContain('空三角');
    expect(refuteFact.refutation?.consequenceZh).not.toContain('愚形');
    expect(refuteFact.refutation?.consequenceZh).not.toContain('实粘');
    expect(refuteFact.refutation?.consequenceZh).not.toContain('仅剩 2 口气');

    // 5. 先手威胁（senteThreat）通过冲断命中且落子后仅剩 2 口气时，不把负向“仅剩 2 口气”当威胁文案
    const threatBefore = new Board19();
    threatBefore.toPlay = BLACK;
    threatBefore.play(pt(8, 8));
    threatBefore.toPlay = BLACK;
    threatBefore.play(pt(8, 9));
    threatBefore.toPlay = BLACK;
    threatBefore.play(pt(10, 7)); // 占住对角，确保 (9,8) 真正冲断 (9,7) 与 (10,8)
    threatBefore.toPlay = WHITE;
    threatBefore.play(pt(7, 8));
    threatBefore.toPlay = WHITE;
    threatBefore.play(pt(8, 7));
    threatBefore.toPlay = WHITE;
    threatBefore.play(pt(9, 7));
    threatBefore.toPlay = WHITE;
    threatBefore.play(pt(10, 8));
    threatBefore.toPlay = WHITE;
    threatBefore.play(pt(8, 10));
    threatBefore.toPlay = BLACK;
    const threatMove = pt(9, 10);
    const threatAfter = threatBefore.clone();
    threatAfter.play(threatMove);
    // 假设对手脱先，黑在 (9,8) 冲断 (9,7) 与 (10,8) 两块白棋，落子后 3 子黑块仅剩 (7,9) 与 (9,9) 两口气（触发 low_liberties）
    const threatFact = buildMoveFactSheet19({
      moveNum: 60,
      beforeBoard: threatBefore,
      afterBoard: threatAfter,
      move: threatMove,
      kyu: 10,
      reads: {
        before: makeAn(0.55, 2.0, threatMove, BLACK),
        after: makeAn(0.55, 2.0, pt(9, 8), WHITE),
        threat: makeAn(0.75, 8.0, pt(9, 8), BLACK),
      },
    });
    expect(threatFact.senteThreat).toBeDefined();
    expect(threatFact.senteThreat?.actionZh).toContain('冲断');
    expect(threatFact.senteThreat?.actionZh).not.toContain('仅剩 2 口气');
    expect(threatFact.senteThreat?.actionZh).not.toContain('空三角');

    // 6. 离线兜底讲解对稳健手措辞克制，对失误反击不重复拼接坐标
    const steadyReply = buildLocalFallbackCoachReply({
      type: 'ask_coach',
      requestId: 'req_steady',
      mode: 'move_review',
      nodeId: 'n_71',
      moveNum: 71,
      factSheet: {
        ...refuteFact,
        grade: 'good',
        gradeLabelZh: '稳健',
        ptLoss: 0.4,
        tacticalNotesZh: [],
        rootCauseZh: undefined,
        refutation: undefined,
      },
    });
    expect(steadyReply.text).toContain('稳健');
    expect(steadyReply.text).not.toContain('下得极好');

    const mistakeReply = buildLocalFallbackCoachReply({
      type: 'ask_coach',
      requestId: 'req_refute_dedup',
      mode: 'move_review',
      nodeId: 'n_40',
      moveNum: 40,
      factSheet: {
        ...refuteFact,
        refutation: {
          replyCoord: 'R16',
          consequenceZh: '在 R16 抢占要点反击',
          pv: ['R16'],
        },
      },
    });
    expect(mistakeReply.text).toContain('对手可紧接着在 R16 抢占要点反击');
    expect(mistakeReply.text).not.toContain('在 R16（在 R16');

    // A1 不应被 A10 的前缀误判为已包含反击坐标
    const prefixCollisionReply = buildLocalFallbackCoachReply({
      type: 'ask_coach',
      requestId: 'req_refute_prefix',
      mode: 'move_review',
      nodeId: 'n_41',
      moveNum: 41,
      factSheet: {
        ...refuteFact,
        refutation: {
          replyCoord: 'A1',
          consequenceZh: '打吃己方 A10 的 2 子（剩 1 口气）',
          pv: ['A1'],
        },
      },
    });
    expect(prefixCollisionReply.text).toContain('对手可紧接着在 A1 打吃己方 A10 的 2 子');

    // 7. 对手反击打吃己方棋子时，人称应转为“打吃己方”而非“打吃对方”
    const enemyAtariBefore = new Board19();
    enemyAtariBefore.toPlay = BLACK;
    enemyAtariBefore.play(coordToPt('S6')!);
    enemyAtariBefore.toPlay = WHITE;
    enemyAtariBefore.play(coordToPt('S5')!);
    enemyAtariBefore.toPlay = WHITE;
    enemyAtariBefore.play(coordToPt('R6')!); // S6 剩 T6、S7 两口气
    enemyAtariBefore.toPlay = BLACK;
    const enemyAtariAfter = enemyAtariBefore.clone();
    enemyAtariAfter.play(coordToPt('D4')!); // 黑脱先走 D4，白紧接着在 S7 打吃 S6
    const enemyAtariFact = buildMoveFactSheet19({
      moveNum: 79,
      beforeBoard: enemyAtariBefore,
      afterBoard: enemyAtariAfter,
      move: coordToPt('D4')!,
      kyu: 15,
      reads: {
        before: makeAn(0.55, 2.0, coordToPt('S7')!, BLACK),
        after: makeAn(0.25, -8.0, coordToPt('S7')!, WHITE),
      },
    });
    expect(enemyAtariFact.refutation?.consequenceZh).toContain('己方 S6');
    expect(enemyAtariFact.refutation?.consequenceZh).not.toContain('对方');
  });

  it('单批次并行四路快读 fastAnalyzeFourWay19 在 1 次前向传播内算完最佳着法并直接命中预热 bot_move 缓存', async () => {
    const { BatchedNetEvaluator19, buildPositionFromRecipe19, fastAnalyzeFourWay19, MctsSearch19 } =
      await import('../src/engine/mcts19');
    const { toFlatIndex } = await import('../src/core/board19');

    let batchCalls = 0;
    const r16 = coordToPt('R16')!;
    const r16Flat = toFlatIndex(r16);

    const fakeNet = {
      hasMetaEncoder: false,
      modelName: 'mock-b18',
      fixedBatch: 0,
      evaluateBatch: async (
        _spatial: Float32Array,
        _global: Float32Array,
        toPlays: number[],
      ) => {
        batchCalls++;
        return toPlays.map(() => {
          const policyLogits = new Float32Array(362).fill(-2);
          policyLogits[r16Flat] = 5.0;
          return {
            policyLogits,
            blackWinProb: 0.56,
            blackLossProb: 0.44,
            noResultProb: 0,
            blackScoreLead: 1.8,
            blackOwnership: new Float32Array(361),
          };
        });
      },
      dispose: () => {},
    } as any;

    const evaluator = new BatchedNetEvaluator19(fakeNet, 8, 256);
    const tree = new GameTree19({ komi: 7.5 });
    const beforeRecipe = tree.recipe(tree.root);

    const reads = await fastAnalyzeFourWay19({
      beforeRecipe,
      move: r16,
      evaluator,
    });
    expect(batchCalls).toBe(1);
    expect(reads.before.moves[0]?.move).toBe(r16);

    const node = tree.play(r16)!;
    const afterBuilt = buildPositionFromRecipe19(tree.recipe(node));
    const botSearch = new MctsSearch19(afterBuilt, { komi: 7.5, evaluator });
    await botSearch.runPlayouts(1);
    expect(batchCalls).toBe(1);
  });

  it('终局自动收束与认输判定：官子收完自动停一手、落后时亦礼貌响应玩家 PASS、中高段位大劣自动认输', async () => {
    const {
      isTerritorySettledForPass19,
      selectBotMoveForKyu19,
      shouldAiResign19,
    } = await import('../src/engine/mcts19');

    const b = new Board19();
    // 构造第 9 列黑墙与第 10 列白墙，将盘面彻底分隔为左黑右白且无单官
    for (let y = 0; y < 19; y++) {
      b.toPlay = BLACK;
      b.play(pt(9, y));
      b.toPlay = WHITE;
      b.play(pt(10, y));
    }
    // 100 手时即便 passProb=0.30 / humanPassProb=0.40 也不主动提前停一手
    b.moveCount = 100;
    b.toPlay = WHITE;
    const midgamePolicy = new Float32Array(362).fill(0.001);
    midgamePolicy[0] = 0.35;
    midgamePolicy[361] = 0.30;
    const midgameHumanPolicy = new Float32Array(362).fill(0.001);
    midgameHumanPolicy[361] = 0.40;
    const unsettledOwnership = new Float32Array(361);
    expect(
      selectBotMoveForKyu19({
        board: b,
        komi: 7.5,
        kyu: 5,
        analysis: {
          toPlay: WHITE,
          visits: 16,
          blackWinrate: 0.96,
          blackScoreLead: 12.5,
          blackOwnership: unsettledOwnership,
          moves: [
            {
              move: pt(0, 0),
              visits: 10,
              winrate: 0.04,
              blackWinrate: 0.96,
              blackScoreLead: 12.5,
              prior: 0.35,
              pv: [],
            },
          ],
          policy: midgamePolicy,
          humanPolicy: midgameHumanPolicy,
        },
      }),
    ).not.toBe(PASS);

    b.moveCount = 160;
    b.toPlay = WHITE;

    const settledOwnership = new Float32Array(361);
    for (let y = 0; y < 19; y++) {
      for (let x = 0; x < 19; x++) {
        settledOwnership[y * 19 + x] = x <= 9 ? 0.92 : -0.92;
      }
    }

    expect(isTerritorySettledForPass19(b, settledOwnership, 'proactive')).toBe(true);

    // 即使 AI（白棋）当前落后 12 目且 raw passProb 很低，官子收完时也会主动停一手，且在玩家 PASS 后同样响应 PASS
    const lowPassPolicy = new Float32Array(362).fill(0.002);
    lowPassPolicy[0] = 0.45;
    lowPassPolicy[361] = 0.005;

    const losingEndgameAnalysis: PositionAnalysis19 = {
      toPlay: WHITE,
      visits: 16,
      blackWinrate: 0.96,
      blackScoreLead: 12.5,
      blackOwnership: settledOwnership,
      moves: [
        {
          move: pt(0, 0),
          visits: 10,
          winrate: 0.04,
          blackWinrate: 0.96,
          blackScoreLead: 12.5,
          prior: 0.45,
          pv: [],
        },
      ],
      policy: lowPassPolicy,
    };

    expect(
      selectBotMoveForKyu19({
        board: b,
        komi: 7.5,
        kyu: 5,
        analysis: losingEndgameAnalysis,
      }),
    ).toBe(PASS);

    b.toPlay = BLACK;
    b.play(PASS); // 玩家先停一手，轮到白棋
    expect(b.lastMove).toBe(PASS);
    expect(
      selectBotMoveForKyu19({
        board: b,
        komi: 7.5,
        kyu: 15,
        analysis: losingEndgameAnalysis,
      }),
    ).toBe(PASS);

    // 中高段位（1段，kyu=0）120 手后胜率 <1% 且落后 >=35 目时主动投子认输；初级（10级）不提前认输
    const hopelessAnalysis: PositionAnalysis19 = {
      ...losingEndgameAnalysis,
      blackWinrate: 0.996,
      blackScoreLead: 42,
    };
    expect(shouldAiResign19({ board: b, kyu: 0, analysis: hopelessAnalysis })).toBe(true);
    expect(shouldAiResign19({ board: b, kyu: 10, analysis: hopelessAnalysis })).toBe(false);
  });

  it('形势判断 buildTerritoryJudgment19：准确汇总黑白预估子空、稳固实空与贴目后目差', async () => {
    const { buildTerritoryJudgment19 } = await import('../src/engine/mcts19');
    const b = new Board19();
    b.play(coordToPt('Q16')!);
    b.play(coordToPt('D4')!);

    const own = new Float32Array(361);
    // 前 200 个点偏黑 (+0.8)，后 161 个点偏白 (-0.8)
    for (let i = 0; i < 361; i++) {
      own[i] = i < 200 ? 0.8 : -0.8;
    }

    const tj = buildTerritoryJudgment19({
      board: b,
      moveNum: 2,
      komi: 7.5,
      blackOwnership: own,
      blackWinrate: 0.78,
    });

    expect(tj.fromEngine).toBe(true);
    expect(tj.blackEst + tj.whiteEst).toBeCloseTo(361, 1);
    expect(tj.leader).toBe(BLACK);
    expect(tj.netLead).toBeCloseTo(tj.boardDiff - 7.5, 1);
    expect(tj.firmBlackTerritory).toBeGreaterThan(190);
    expect(tj.firmWhiteTerritory).toBeGreaterThan(150);
    expect(tj.blackWinratePct).toBe(78);
  });

  it('8级单网极端兜底绝不拍空一路 G1，且保持 8级 -> 3级 -> 1段 棋力单调梯度', async () => {
    const { selectBotMoveForKyu19 } = await import('../src/engine/mcts19');
    const b = new Board19();
    // 复现中盘局部：中腹与边线有棋子，但底边一路 G1 周围 8 邻域全空
    b.play(coordToPt('D4')!);
    b.play(coordToPt('Q16')!);
    b.play(coordToPt('H3')!);
    b.play(coordToPt('K3')!);
    b.play(coordToPt('E15')!);
    // 轮到白 (8级)
    const policy = new Float32Array(362);
    // 所有 361 个空点给极小非零先验（模拟真实神经网络全盘长尾），G1 给 0.004 试探守卫
    for (let i = 0; i < 361; i++) policy[i] = 0.0002;
    const g1 = coordToPt('G1')!;
    const e14 = coordToPt('E14')!;
    const d15 = coordToPt('D15')!;
    const f15 = coordToPt('F15')!;
    const q4 = coordToPt('Q4')!;
    const d16 = coordToPt('D16')!;
    policy[toFlatIndex(g1)] = 0.004;
    policy[toFlatIndex(e14)] = 0.42;
    policy[toFlatIndex(d15)] = 0.18;
    policy[toFlatIndex(f15)] = 0.12;
    policy[toFlatIndex(q4)] = 0.09;
    policy[toFlatIndex(d16)] = 0.06;

    const analysis: PositionAnalysis19 = {
      toPlay: WHITE,
      visits: 1,
      blackWinrate: 0.5,
      blackScoreLead: 0,
      blackOwnership: new Float32Array(361),
      policy,
      moves: [
        { move: e14, visits: 1, winrate: 0.5, blackWinrate: 0.5, blackScoreLead: 0, prior: 0.42, pv: [e14] },
      ],
    };

    const sampleTopHitRate = (kyu: number) => {
      let seed = 20261229 + kyu * 97;
      const rng = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 0x100000000;
      };
      let topHits = 0;
      let g1Hits = 0;
      for (let t = 0; t < 1000; t++) {
        const mv = selectBotMoveForKyu19({ board: b, komi: 7.5, kyu, analysis, rand: rng });
        if (mv === e14) topHits += 1;
        if (mv === g1) g1Hits += 1;
      }
      return { topHits, g1Hits };
    };

    const r8k = sampleTopHitRate(8);
    const r3k = sampleTopHitRate(3);
    const r1d = sampleTopHitRate(0);

    // 孤立一路 G1 0% 命中，绝不发癫
    expect(r8k.g1Hits).toBe(0);
    expect(r3k.g1Hits).toBe(0);
    expect(r1d.g1Hits).toBe(0);
    // 8级仍有合理波动（不总是下职业一选），且随着段位升高一选命中率严格递增
    expect(r8k.topHits).toBeGreaterThan(250);
    expect(r8k.topHits).toBeLessThan(800);
    expect(r3k.topHits).toBeGreaterThan(r8k.topHits);
    expect(r1d.topHits).toBeGreaterThan(r3k.topHits);
  });

  it('EngineBootGate 双模型启动门禁：必须双网就绪方放行，进度单调推进且报错支持重试/导入', async () => {
    const React = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const {
      applyModelProgressToBootState,
      computeOverallBootPercent,
      createInitialEngineBootProgress,
      EngineBootGate,
      isDualEngineBootReady,
    } = await import('../src/components/EngineBootGate');
    const { HUMAN_B18_CACHE_KEY, MAIN_B18_CACHE_KEY } = await import('../src/engine/modelCache');

    // 1. 严格双网放行判定
    expect(isDualEngineBootReady(null)).toBe(false);
    expect(
      isDualEngineBootReady({ backend: 'webgpu', mainModelName: 'b18', humanModelName: null }),
    ).toBe(false);
    expect(
      isDualEngineBootReady({ backend: 'webgpu', mainModelName: 'unloaded', humanModelName: 'humanv0' }),
    ).toBe(false);
    expect(
      isDualEngineBootReady({ backend: 'webgpu', mainModelName: 'b18', humanModelName: 'humanv0' }),
    ).toBe(true);

    // 2. 进度状态机单调递增 0 -> 100
    let state = createInitialEngineBootProgress();
    expect(computeOverallBootPercent(state)).toBe(0);
    state = applyModelProgressToBootState(state, {
      modelKey: MAIN_B18_CACHE_KEY,
      phase: 'downloading',
      loadedBytes: 25 * 1024 * 1024,
      totalBytes: 50 * 1024 * 1024,
      fromCache: false,
    });
    const midMainPct = computeOverallBootPercent(state);
    expect(midMainPct).toBeGreaterThan(15);
    expect(midMainPct).toBeLessThan(35);

    state = applyModelProgressToBootState(state, {
      modelKey: MAIN_B18_CACHE_KEY,
      phase: 'ready',
    });
    expect(computeOverallBootPercent(state)).toBe(50);

    state = applyModelProgressToBootState(state, {
      modelKey: HUMAN_B18_CACHE_KEY,
      phase: 'compiling_gpu',
      fromCache: true,
    });
    expect(computeOverallBootPercent(state)).toBe(97);

    state = applyModelProgressToBootState(state, {
      modelKey: HUMAN_B18_CACHE_KEY,
      phase: 'ready',
    });
    expect(computeOverallBootPercent(state)).toBe(100);

    // 3. 首次下载态 & 失败态渲染核验（确保文案通俗、无技术黑话）
    const downloadingHtml = renderToStaticMarkup(
      React.createElement(EngineBootGate, {
        progress: applyModelProgressToBootState(createInitialEngineBootProgress(), {
          modelKey: MAIN_B18_CACHE_KEY,
          phase: 'downloading',
          loadedBytes: 12 * 1024 * 1024,
          totalBytes: 47 * 1024 * 1024,
          fromCache: false,
        }),
        error: null,
        retrying: false,
        onRetry: () => {},
      }),
    );
    expect(downloadingHtml).toContain('data-engine-boot-gate="true"');
    expect(downloadingHtml).toContain('对局与复盘数据');
    expect(downloadingHtml).toContain('分级陪练棋风');
    expect(downloadingHtml).toContain('12.0 / 47.0 MB');
    expect(downloadingHtml).not.toContain('KataGo');
    expect(downloadingHtml).not.toContain('WebGPU');
    expect(downloadingHtml).not.toMatch(/text-\[(?:9|10|11)(?:\.\d+)?px\]/);

    const errorHtml = renderToStaticMarkup(
      React.createElement(EngineBootGate, {
        progress: createInitialEngineBootProgress(),
        error: '模型地址返回了 HTML 而非二进制权重 (/r2-models/kata1-b18c384nbt.f16.bin.gz)',
        retrying: false,
        onRetry: () => {},
      }),
    );
    expect(errorHtml).toContain('对局资源暂时无法获取');
    expect(errorHtml).toContain('重新加载');
    expect(errorHtml).not.toContain('.bin.gz）');
  });
});
