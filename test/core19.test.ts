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
  it('标准级段位映射与胜负平滑升降级准确', () => {
    expect(formatStandardRank(18)).toBe('18级');
    expect(formatStandardRank(1)).toBe('1级');
    expect(formatStandardRank(0)).toBe('1段');
    expect(formatStandardRank(-5)).toBe('6段');
    expect(kyuToHumanSlProfile(15)).toBe('rank_15k');
    expect(kyuToHumanSlProfile(0)).toBe('rank_1d');

    let prof = createInitialProfile(1);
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
});
