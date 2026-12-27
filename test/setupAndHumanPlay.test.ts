import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BLACK, coordToPt, EMPTY, PASS, WHITE } from '../src/core/board19';
import { saveLocalGameSnapshot, upsertRecentGame } from '../src/core/gameRouter';
import {
  applySetupToolAtPoint,
  buildGameTreeFromSetupDraft,
  buildSetupPreviewBoard19,
  clearSetupDraftStones,
  countSetupDraftStones,
  createSetupDraftFromTree,
  findZeroLibertySetupStones,
} from '../src/core/setup19';
import { GameTree19 } from '../src/core/sgf';
import { buildSnapshotSignature, hydrateTreeFromLocal } from '../src/core/workbenchHelpers';

describe('轻量自由摆子纯函数 (setup19)', () => {
  it('支持摆黑子、白子、同色再点移除、擦除与清空', () => {
    const emptyTree = new GameTree19({ komi: 7.5 });
    let draft = createSetupDraftFromTree(emptyTree);
    expect(draft.stones.size).toBe(0);
    expect(draft.toPlay).toBe('black');

    const d4 = coordToPt('D4')!;
    const q16 = coordToPt('Q16')!;

    draft = applySetupToolAtPoint(draft, d4);
    expect(draft.stones.get(d4)).toBe(BLACK);

    // 同色再点一次移除
    draft = applySetupToolAtPoint(draft, d4);
    expect(draft.stones.has(d4)).toBe(false);

    // 重新放置黑子与白子
    draft = applySetupToolAtPoint(draft, d4);
    draft = applySetupToolAtPoint({ ...draft, tool: 'white' }, q16);
    expect(countSetupDraftStones(draft.stones)).toEqual({ black: 1, white: 1 });

    // 擦除工具移除指定子
    draft = applySetupToolAtPoint({ ...draft, tool: 'erase' }, d4);
    expect(draft.stones.has(d4)).toBe(false);
    expect(draft.stones.get(q16)).toBe(WHITE);

    // 清空恢复空盘与黑先
    draft = clearSetupDraftStones({ ...draft, toPlay: 'white' });
    expect(draft.stones.size).toBe(0);
    expect(draft.toPlay).toBe('black');
  });

  it('正确生成 AB/AW/PL 静态局面并在试下中途回到初形编辑', () => {
    const emptyTree = new GameTree19({ komi: 7.5 });
    let draft = createSetupDraftFromTree(emptyTree);
    const c3 = coordToPt('C3')!;
    const d3 = coordToPt('D3')!;
    const c4 = coordToPt('C4')!;
    const e3 = coordToPt('E3')!;

    draft = applySetupToolAtPoint({ ...draft, tool: 'black' }, c3);
    draft = applySetupToolAtPoint({ ...draft, tool: 'black' }, d3);
    draft = applySetupToolAtPoint({ ...draft, tool: 'white' }, c4);
    draft = { ...draft, toPlay: 'white' };

    const built = buildGameTreeFromSetupDraft(draft, 7.5);
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    const sgf = built.tree.toSGF();
    expect(sgf).toContain('AB[');
    expect(sgf).toContain('AW[');
    expect(sgf).toContain('PL[W]');
    expect(built.tree.current.depth).toBe(0);
    expect(built.tree.toPlay).toBe(WHITE);

    // 试下两手后再进入自由摆子，应提取干净初形（不含试下手 e3）
    built.tree.play(e3);
    built.tree.play(coordToPt('D4')!);
    expect(built.tree.current.depth).toBe(2);

    const reEdit = createSetupDraftFromTree(built.tree);
    expect(reEdit.stones.has(c3)).toBe(true);
    expect(reEdit.stones.has(d3)).toBe(true);
    expect(reEdit.stones.has(c4)).toBe(true);
    expect(reEdit.stones.has(e3)).toBe(false);
    expect(reEdit.toPlay).toBe('white');
  });

  it('拦截 0 气死子但允许草稿预览如实渲染不消失', () => {
    const emptyTree = new GameTree19({ komi: 7.5 });
    let draft = createSetupDraftFromTree(emptyTree);
    const a1 = coordToPt('A1')!;
    const a2 = coordToPt('A2')!;
    const b1 = coordToPt('B1')!;

    // 角落黑 A1 被白 A2、B1 包围为 0 气
    draft = applySetupToolAtPoint({ ...draft, tool: 'black' }, a1);
    draft = applySetupToolAtPoint({ ...draft, tool: 'white' }, a2);
    draft = applySetupToolAtPoint({ ...draft, tool: 'white' }, b1);

    const zeroLibs = findZeroLibertySetupStones(draft.stones);
    expect(zeroLibs).toEqual([a1]);

    const preview = buildSetupPreviewBoard19(draft);
    expect(preview.color[a1]).toBe(BLACK);
    expect(preview.color[a2]).toBe(WHITE);
    expect(preview.color[b1]).toBe(WHITE);
    expect(preview.lastMove).toBe(PASS);

    const built = buildGameTreeFromSetupDraft(draft, 7.5);
    expect(built.ok).toBe(false);
    if (!built.ok) {
      expect(built.zeroLibertyPoints).toEqual([a1]);
    }

    // 擦除白 B1 后黑 A1 恢复 1 气，可正常提交
    draft = applySetupToolAtPoint({ ...draft, tool: 'erase' }, b1);
    expect(findZeroLibertySetupStones(draft.stones)).toEqual([]);
    const okBuilt = buildGameTreeFromSetupDraft(draft, 7.5);
    expect(okBuilt.ok).toBe(true);
    if (okBuilt.ok) {
      expect(okBuilt.tree.board.color[a1]).toBe(BLACK);
      expect(okBuilt.tree.board.color[b1]).toBe(EMPTY);
    }
  });
});

describe('SGF 悔棋分支序列化主线顺序修复', () => {
  it('悔棋改下新点后序列化并重新解析，主线停留在新分支且旧分支仍保留', () => {
    const tree = new GameTree19({ komi: 7.5 });
    const d4 = coordToPt('D4')!;
    const q16 = coordToPt('Q16')!;
    const r14 = coordToPt('R14')!;
    const d16 = coordToPt('D16')!;

    tree.play(d4);
    tree.play(q16);
    tree.play(r14);

    // 悔两手回退到第 1 手（D4）后改下 D16
    tree.undo();
    tree.undo();
    expect(tree.current.depth).toBe(1);
    tree.play(d16);

    const sgf = tree.toSGF();
    const restored = GameTree19.fromSGF(sgf);
    const mainLineMoves = restored
      .mainLine(restored.root)
      .slice(1)
      .map((n) => n.move);

    expect(mainLineMoves).toEqual([d4, d16]);
    expect(restored.root.children[0]?.children.length).toBe(2);
    expect(restored.root.children[0]?.children[1]?.move).toBe(q16);
  });

  it('显式传 opts.main: null 时保持原有分支顺序行为', () => {
    const tree = new GameTree19({ komi: 7.5 });
    const d4 = coordToPt('D4')!;
    const q16 = coordToPt('Q16')!;
    const d16 = coordToPt('D16')!;

    tree.play(d4);
    tree.play(q16);
    tree.undo();
    tree.play(d16);

    const sgf = tree.toSGF({ main: null });
    const restored = GameTree19.fromSGF(sgf);
    const mainLineMoves = restored
      .mainLine(restored.root)
      .slice(1)
      .map((n) => n.move);

    expect(mainLineMoves).toEqual([d4, q16]);
  });
});

describe('opponentMode 与 cursorDepth 快照签名及恢复', () => {
  const store = new Map<string, string>();
  const origWindow = (globalThis as { window?: unknown }).window;
  const origStorage = (globalThis as { localStorage?: unknown }).localStorage;

  beforeEach(() => {
    store.clear();
    const mockStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    };
    (globalThis as { window?: unknown }).window = {};
    (globalThis as { localStorage?: unknown }).localStorage = mockStorage;
  });

  afterEach(() => {
    if (origWindow === undefined) delete (globalThis as { window?: unknown }).window;
    else (globalThis as { window?: unknown }).window = origWindow;
    if (origStorage === undefined) delete (globalThis as { localStorage?: unknown }).localStorage;
    else (globalThis as { localStorage?: unknown }).localStorage = origStorage;
  });

  it('buildSnapshotSignature 能区分 opponentMode、playerColor 与 cursorDepth 变更', () => {
    const sgf = '(;GM[1]FF[4]SZ[19]KM[7.5]RU[Chinese];B[dd];W[pp])';
    const base = buildSnapshotSignature({ sgf, playerColor: 'black', opponentMode: 'ai', cursorDepth: 2 });
    const modeChanged = buildSnapshotSignature({
      sgf,
      playerColor: 'black',
      opponentMode: 'human',
      cursorDepth: 2,
    });
    const depthChanged = buildSnapshotSignature({
      sgf,
      playerColor: 'black',
      opponentMode: 'ai',
      cursorDepth: 1,
    });
    expect(base).not.toBe(modeChanged);
    expect(base).not.toBe(depthChanged);
  });

  it('hydrateTreeFromLocal 正确恢复人人对弈模式与 cursorDepth 定位', () => {
    const tree = new GameTree19({ komi: 7.5 });
    tree.play(coordToPt('D4')!);
    tree.play(coordToPt('Q16')!);
    tree.play(coordToPt('D16')!);
    const sgf = tree.toSGF();

    const gameId = 'g_human_resume_1';
    saveLocalGameSnapshot(gameId, {
      sgf,
      playerColor: 'black',
      opponentMode: 'human',
      studyMode: false,
      cursorDepth: 1,
      updatedAt: Date.now(),
    });
    upsertRecentGame({
      gameId,
      title: '人人对弈',
      moveCount: 3,
      kyu: 15,
      playerColor: 'black',
      opponentMode: 'human',
      studyMode: false,
      updatedAt: Date.now(),
    });

    const hydrated = hydrateTreeFromLocal(gameId, null, null);
    expect(hydrated.hydrated).toBe(true);
    expect(hydrated.opponentMode).toBe('human');
    expect(hydrated.tree.current.depth).toBe(1);

    // 若 URL 显式传 ?m=2，优先按 URL 定位
    const explicit = hydrateTreeFromLocal(gameId, 2, null);
    expect(explicit.tree.current.depth).toBe(2);
    expect(explicit.opponentMode).toBe('human');

    // 无快照时兜底读取最近列表中的 opponentMode
    const onlyRecentId = 'g_human_empty_1';
    upsertRecentGame({
      gameId: onlyRecentId,
      title: '人人对弈',
      moveCount: 0,
      kyu: 15,
      playerColor: 'black',
      opponentMode: 'human',
      studyMode: false,
      updatedAt: Date.now(),
    });
    const fallbackHydrated = hydrateTreeFromLocal(onlyRecentId, null, null);
    expect(fallbackHydrated.hydrated).toBe(false);
    expect(fallbackHydrated.opponentMode).toBe('human');
  });
});
