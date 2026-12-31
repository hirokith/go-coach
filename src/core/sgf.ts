/**
 * 19×19 棋谱分支树与标准 SGF FF[4] 解析/序列化器
 */
import {
  formatSgfRuleTag,
  getDefaultKomiForRuleset,
  getHandicapBonusForRuleset,
  type GoRuleset,
  normalizeRuleset,
  usesPositionalSuperko,
} from '../../shared/rules';
import type { AppLocale } from '../../shared/i18n';
import { getActiveLocale, i18n } from '../i18n';
import {
  BLACK,
  Board19,
  EMPTY,
  HANDICAP_19,
  N,
  PASS,
  POINTS,
  pt,
  ptToCoord,
  ptX,
  ptY,
  type StoneNumColor,
  WHITE,
} from './board19';
import { scorePositionByRuleset, type RulesetScoreResult } from './scoring';

export type IllegalMoveReason = 'occupied' | 'ko' | 'suicide' | 'superko';

export const ILLEGAL_REASON_ZH: Record<IllegalMoveReason, string> = {
  occupied: '这里已经有棋子了。',
  ko: '打劫禁入！不能马上回提，请先在别处找劫材走一手。',
  suicide: '禁入点！走在这里一气都没有，也没能吃掉对方的棋。',
  superko: '全局同形禁着！不能走出跟之前完全重复的棋盘局面。',
};

export function formatIllegalReason(
  reason: IllegalMoveReason,
  locale?: AppLocale,
): string {
  const t = i18n.getFixedT(locale ?? getActiveLocale());
  return t(`game.illegal.${reason}`);
}

let nextNodeSeq = 1;

export class GameNode19 {
  readonly id: string;
  readonly parent: GameNode19 | null;
  readonly move: number;
  readonly color: StoneNumColor | 0;
  readonly board: Board19;
  readonly depth: number;
  children: GameNode19[] = [];
  lastChild: GameNode19 | null = null;
  captured: number[] = [];
  comment = '';

  constructor(
    parent: GameNode19 | null,
    move: number,
    color: StoneNumColor | 0,
    board: Board19,
    customId?: string,
  ) {
    this.id = customId ?? `n_${nextNodeSeq++}`;
    this.parent = parent;
    this.move = move;
    this.color = color;
    this.board = board;
    this.depth = parent ? parent.depth + 1 : 0;
  }

  get isPass(): boolean {
    return this.parent !== null && this.move === PASS;
  }
}

/** 当前盘面上每颗仍在的棋子对应的手数：同点提后复落取最新一手，让子与摆子不编号 */
export function buildMoveNumberMap19(node: GameNode19): Map<number, number> {
  const numbers = new Map<number, number>();
  const seen = new Set<number>();
  const color = node.board.color;
  for (let n: GameNode19 | null = node; n?.parent; n = n.parent) {
    if (n.move === PASS || seen.has(n.move)) continue;
    seen.add(n.move);
    if (color[n.move] === n.color) numbers.set(n.move, n.depth);
  }
  return numbers;
}

/** 当前分支里某一方是否已经停过一手 */
export function hasPassedInLine19(node: GameNode19, color: StoneNumColor): boolean {
  for (let n: GameNode19 | null = node; n?.parent; n = n.parent) {
    if (n.move === PASS && n.color === color) return true;
  }
  return false;
}

const SGF_RECORD_INFO = ['BR', 'WR', 'EV', 'GN', 'DT', 'PC', 'RO', 'GC', 'SO', 'US', 'AN', 'CP'] as const;

/**
 * 归一化贴目：野狐等国内平台会把贴目写成百倍整数（如 `KM[375]`），
 * 中国规则下单位还是“子”（3.75 子 = 7.5 目）。正常贴目不可能达到 100，据此识别。
 */
export function normalizeSgfKomi(raw: number, rule?: string): number {
  if (Math.abs(raw) < 100) return raw;
  const perHundred = raw / 100;
  return rule && /chinese|^cn$/i.test(rule.trim()) ? perHundred * 2 : perHundred;
}

export interface PositionRecipe19 {
  ruleset?: GoRuleset;
  setup: Array<[number, StoneNumColor]>;
  whiteFirst: boolean;
  moves: Array<[number, StoneNumColor]>;
  komi: number;
  resetPasses: boolean;
}

export class GameTree19 {
  ruleset: GoRuleset;
  komi: number;
  handicap: number;
  handicapBonus: number;
  setup: Array<[number, StoneNumColor]>;
  info: Record<string, string> = {};
  root: GameNode19;
  current: GameNode19;

  constructor(
    opts: {
      ruleset?: GoRuleset;
      komi?: number;
      handicap?: number;
      setup?: Array<[number, StoneNumColor]>;
    } = {},
  ) {
    this.ruleset = opts.ruleset ?? 'chinese';
    this.handicap = opts.handicap ?? 0;
    this.komi = opts.komi ?? getDefaultKomiForRuleset(this.ruleset, this.handicap);
    const board = new Board19();
    const stones: Array<[number, StoneNumColor]> = opts.setup
      ? [...opts.setup]
      : (HANDICAP_19[this.handicap] ?? []).map(([x, y]) => [pt(x, y), BLACK]);
    this.handicapBonus = opts.setup
      ? 0
      : getHandicapBonusForRuleset(this.ruleset, stones.length);

    for (const [p, c] of stones) {
      board.toPlay = c;
      board.play(p);
    }
    board.toPlay = stones.length > 0 && !opts.setup ? WHITE : BLACK;
    board.ko = 0;
    board.lastMove = PASS;
    board.lastMove2 = PASS;
    board.passes = 0;
    board.moveCount = 0;
    board.captures = [0, 0, 0];

    this.setup = stones;
    this.root = new GameNode19(null, PASS, 0, board, 'root');
    this.current = this.root;
  }

  get board(): Board19 {
    return this.current.board;
  }

  get toPlay(): StoneNumColor {
    return this.current.board.toPlay;
  }

  hashesTo(node: GameNode19 = this.current): Set<number> {
    const set = new Set<number>();
    for (let n: GameNode19 | null = node; n; n = n.parent) {
      set.add(n.board.hash);
    }
    return set;
  }

  checkMove(p: number, node: GameNode19 = this.current): { ok: true } | { ok: false; reason: IllegalMoveReason } {
    if (p === PASS) return { ok: true };
    const b = node.board;
    if (b.color[p] !== EMPTY) return { ok: false, reason: 'occupied' };
    if (p === b.ko) return { ok: false, reason: 'ko' };
    if (!b.isLegal(p)) return { ok: false, reason: 'suicide' };
    if (usesPositionalSuperko(this.ruleset)) {
      const t = b.clone();
      t.play(p);
      if (this.hashesTo(node).has(t.hash)) return { ok: false, reason: 'superko' };
    }
    return { ok: true };
  }

  play(p: number): GameNode19 | null {
    const node = this.current;
    const existing = node.children.find((ch) => ch.move === p);
    if (existing) {
      node.lastChild = existing;
      this.current = existing;
      return existing;
    }
    const r = this.checkMove(p, node);
    if (!r.ok) return null;

    const b = node.board.clone();
    const color = b.toPlay;
    const before = b.color.slice();
    b.play(p);
    const child = new GameNode19(node, p, color, b);
    if (p !== PASS) {
      const opp = color === BLACK ? WHITE : BLACK;
      for (const q of POINTS) {
        if (before[q] === opp && b.color[q] === EMPTY) child.captured.push(q);
      }
    }
    node.children.push(child);
    node.lastChild = child;
    this.current = child;
    return child;
  }

  pass(): GameNode19 | null {
    return this.play(PASS);
  }

  undo(): GameNode19 {
    if (this.current.parent) this.current = this.current.parent;
    return this.current;
  }

  redo(): GameNode19 {
    const n = this.current.lastChild ?? this.current.children[0];
    if (n) this.current = n;
    return this.current;
  }

  findNodeById(id: string): GameNode19 | null {
    const stack: GameNode19[] = [this.root];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      if (cur.id === id) return cur;
      for (const ch of cur.children) stack.push(ch);
    }
    return null;
  }

  goTo(node: GameNode19): void {
    this.current = node;
    for (let n: GameNode19 | null = node; n && n.parent; n = n.parent) {
      n.parent.lastChild = n;
    }
  }

  mainLine(node: GameNode19 = this.current): GameNode19[] {
    const path: GameNode19[] = [];
    for (let n: GameNode19 | null = node; n; n = n.parent) path.unshift(n);
    let cur = node;
    while (cur.lastChild || cur.children[0]) {
      cur = (cur.lastChild ?? cur.children[0])!;
      path.push(cur);
    }
    return path;
  }

  isOver(node: GameNode19 = this.current): boolean {
    return node.board.passes >= 2;
  }

  scoreByRuleset(
    dead: ReadonlySet<number> = new Set(),
    node: GameNode19 = this.current,
    locale: AppLocale = 'zh-CN',
  ): RulesetScoreResult {
    return scorePositionByRuleset(node.board, dead, {
      ruleset: this.ruleset,
      komi: this.komi,
      handicapBonus: this.handicapBonus,
      locale,
      hasSetupStones: this.setup.length > 0,
      handicap: this.handicap,
    });
  }

  scoreChinese(dead: ReadonlySet<number> = new Set(), node: GameNode19 = this.current): {
    black: number;
    white: number;
    komi: number;
    bonus: number;
    margin: number;
    owner: Int8Array;
    winner: StoneNumColor | 0;
    resultCode: string;
    resultZh: string;
  } {
    return scorePositionByRuleset(node.board, dead, {
      ruleset: 'chinese',
      komi: this.komi,
      handicapBonus: this.handicapBonus,
      locale: 'zh-CN',
    });
  }

  recipe(node: GameNode19 = this.current): PositionRecipe19 {
    const moves: Array<[number, StoneNumColor]> = [];
    for (let n: GameNode19 | null = node; n && n.parent; n = n.parent) {
      if (n.color !== 0) moves.unshift([n.move, n.color]);
    }
    return {
      ruleset: this.ruleset,
      setup: this.setup,
      whiteFirst: this.root.board.toPlay === WHITE,
      moves,
      komi: this.komi + this.handicapBonus,
      resetPasses: node.board.passes >= 2,
    };
  }

  toSGF(opts: { blackName?: string; whiteName?: string; result?: string; main?: GameNode19 | null } = {}): string {
    const sgfCoord = (p: number): string =>
      p === PASS ? '' : String.fromCharCode(97 + ptX(p)) + String.fromCharCode(97 + ptY(p));
    const esc = (s: string): string => s.replace(/\\/g, '\\\\').replace(/]/g, '\\]');

    const mainTip =
      opts.main !== undefined ? opts.main : (this.mainLine(this.current).at(-1) ?? this.current);
    const onMain = new Set<GameNode19>();
    for (let n: GameNode19 | null = mainTip; n; n = n.parent) onMain.add(n);
    const order = (n: GameNode19): GameNode19[] =>
      n.children.length > 1 && onMain.size > 0
        ? [...n.children].sort((a, b) => Number(onMain.has(b)) - Number(onMain.has(a)))
        : n.children;

    const pb = this.info.PB || opts.blackName || '黑方';
    const pw = this.info.PW || opts.whiteName || '白方';
    let s = `(;GM[1]FF[4]CA[UTF-8]AP[GoCoach:0.1]SZ[${N}]KM[${this.komi}]RU[${formatSgfRuleTag(this.ruleset)}]`;
    if (pb) s += `PB[${esc(pb)}]`;
    if (pw) s += `PW[${esc(pw)}]`;
    for (const k of SGF_RECORD_INFO) {
      if (this.info[k]) s += `${k}[${esc(this.info[k]!)}]`;
    }
    if (this.handicap >= 2) s += `HA[${this.handicap}]`;
    const re = opts.result || this.info.RE || '';
    if (re) s += `RE[${esc(re)}]`;

    const ab = this.setup.filter(([, c]) => c === BLACK);
    const aw = this.setup.filter(([, c]) => c === WHITE);
    if (ab.length > 0) s += 'AB' + ab.map(([p]) => `[${sgfCoord(p)}]`).join('');
    if (aw.length > 0) s += 'AW' + aw.map(([p]) => `[${sgfCoord(p)}]`).join('');
    if (this.setup.length > 0 || this.root.board.toPlay === WHITE) {
      s += `PL[${this.root.board.toPlay === WHITE ? 'W' : 'B'}]`;
    }
    if (this.root.comment) s += `C[${esc(this.root.comment)}]`;

    const walk = (start: GameNode19): string => {
      let out = '';
      let n = start;
      while (n.children.length === 1) {
        n = n.children[0]!;
        out += `;${n.color === BLACK ? 'B' : 'W'}[${sgfCoord(n.move)}]${n.comment ? `C[${esc(n.comment)}]` : ''}`;
      }
      if (n.children.length > 1) {
        for (const ch of order(n)) {
          out += `(;${ch.color === BLACK ? 'B' : 'W'}[${sgfCoord(ch.move)}]${ch.comment ? `C[${esc(ch.comment)}]` : ''}${walk(ch)})`;
        }
      }
      return out;
    };

    return s + walk(this.root) + ')';
  }

  static fromSGF(text: string): GameTree19 {
    let i = 0;
    const ws = () => {
      while (i < text.length && /\s/.test(text[i]!)) i++;
    };
    const parseNode = (): Record<string, string[]> => {
      const props: Record<string, string[]> = {};
      ws();
      while (i < text.length && /[A-Za-z]/.test(text[i]!)) {
        let id = '';
        while (i < text.length && /[A-Za-z]/.test(text[i]!)) {
          const ch = text[i]!;
          if (ch === ch.toUpperCase()) id += ch;
          i++;
        }
        if (!id) throw new Error('SGF 属性标识符无效');
        const vals: string[] = [];
        ws();
        while (text[i] === '[') {
          i++;
          let v = '';
          for (;;) {
            if (i >= text.length) throw new Error('SGF 内容意外中断');
            let ch = text[i++]!;
            if (ch === ']') break;
            if (ch === '\\') {
              if (i >= text.length) throw new Error('SGF 转义符未闭合');
              ch = text[i++]!;
              if (ch === '\n' || ch === '\r') {
                if ((text[i] === '\n' || text[i] === '\r') && text[i] !== ch) i++;
                continue;
              }
            }
            v += ch;
          }
          vals.push(v);
          ws();
        }
        props[id] = vals;
      }
      return props;
    };

    type RawSgfTree = { seq: Array<Record<string, string[]>>; vars: RawSgfTree[] };
    const parseTree = (): RawSgfTree => {
      const open: RawSgfTree[] = [];
      for (;;) {
        ws();
        if (i >= text.length) throw new Error('SGF 括号未闭合');
        if (text[i] === '(') {
          i++;
          ws();
          if (text[i] !== ';') throw new Error('SGF 分支缺少节点分号');
          const t: RawSgfTree = { seq: [], vars: [] };
          while (text[i] === ';') {
            i++;
            t.seq.push(parseNode());
            ws();
          }
          if (open.length > 0) open[open.length - 1]!.vars.push(t);
          open.push(t);
        } else if (text[i] === ')') {
          i++;
          const t = open.pop()!;
          if (open.length === 0) return t;
        } else {
          throw new Error(`SGF 语法错误：意外字符 "${text[i]}"`);
        }
      }
    };

    const start = text.search(/\(\s*;/);
    if (start < 0) throw new Error('未检测到有效的 SGF 棋谱内容');
    i = start;
    const rawTree = parseTree();
    const rootProps = rawTree.seq[0] ?? {};

    const szRaw = rootProps.SZ ? rootProps.SZ[0]! : '19';
    const szMatch = /^\s*(\d+)\s*(?::\s*(\d+)\s*)?$/.exec(szRaw);
    if (!szMatch) throw new Error(`棋盘大小 "${szRaw}" 无效`);
    const cols = Number(szMatch[1]);
    const rows = szMatch[2] ? Number(szMatch[2]) : cols;
    if (cols !== N || rows !== N) {
      throw new Error(`该棋谱是 ${cols}×${rows} 路，当前仅支持 19×19 标准棋谱`);
    }

    const toPt = (v: string): number => {
      if (!v || v === 'tt') return PASS;
      const x = v.charCodeAt(0) - 97;
      const y = v.charCodeAt(1) - 97;
      if (v.length !== 2 || x < 0 || x >= N || y < 0 || y >= N) {
        throw new Error(`SGF 坐标 "${v}" 超出 19×19 棋盘范围`);
      }
      return pt(x, y);
    };

    const setup: Array<[number, StoneNumColor]> = [];
    const seen = new Set<number>();
    const addSetup = (v: string, c: StoneNumColor) => {
      const ends = v.split(':');
      if (ends.length > 2) throw new Error(`摆子坐标 "${v}" 格式错误`);
      const a = toPt(ends[0]!);
      const b = toPt(ends[ends.length - 1]!);
      if (a === PASS || b === PASS) throw new Error(`摆子坐标 "${v}" 不可为虚着`);
      for (let y = Math.min(ptY(a), ptY(b)); y <= Math.max(ptY(a), ptY(b)); y++) {
        for (let x = Math.min(ptX(a), ptX(b)); x <= Math.max(ptX(a), ptX(b)); x++) {
          const p = pt(x, y);
          if (!seen.has(p)) {
            seen.add(p);
            setup.push([p, c]);
          }
        }
      }
    };
    for (const v of rootProps.AB ?? []) addSetup(v, BLACK);
    for (const v of rootProps.AW ?? []) addSetup(v, WHITE);

    const ruleset = normalizeRuleset(rootProps.RU?.[0]);
    const haVal = rootProps.HA?.[0] ? Number.parseInt(rootProps.HA[0], 10) : 0;
    const handicap = Number.isInteger(haVal) && haVal >= 2 && haVal <= 9 ? haVal : 0;
    const defaultKomi = getDefaultKomiForRuleset(ruleset, handicap);
    const rawKm = rootProps.KM?.[0];
    const kmVal = rawKm !== undefined ? Number.parseFloat(rawKm.replace(',', '.')) : defaultKomi;
    const komi = Number.isFinite(kmVal) ? normalizeSgfKomi(kmVal, rootProps.RU?.[0]) : defaultKomi;

    const game = new GameTree19({
      ruleset,
      komi,
      setup: setup.length > 0 ? setup : undefined,
      handicap: setup.length === 0 ? handicap : 0,
    });
    if (handicap >= 2 && setup.length > 0) {
      game.handicap = handicap;
      game.handicapBonus = getHandicapBonusForRuleset(ruleset, handicap);
    }

    const pl = rootProps.PL?.[0]?.toUpperCase();
    if (pl === 'W' || pl === 'B') {
      game.root.board.toPlay = pl === 'W' ? WHITE : BLACK;
    } else if (handicap >= 2 && setup.length > 0) {
      game.root.board.toPlay = WHITE;
    }
    if (rootProps.C?.[0]) game.root.comment = rootProps.C[0];
    for (const k of ['PB', 'PW', 'RE', ...SGF_RECORD_INFO]) {
      if (rootProps[k]?.[0]) game.info[k] = rootProps[k]![0]!;
    }

    const applySeq = (seq: Array<Record<string, string[]>>, from: GameNode19, isFirst: boolean): GameNode19 => {
      let node = from;
      seq.forEach((props, idx) => {
        const col: StoneNumColor | 0 = props.B ? BLACK : props.W ? WHITE : 0;
        if (!col) {
          if (props.C?.[0] && !(isFirst && idx === 0)) {
            node.comment = node.comment ? `${node.comment}\n\n${props.C[0]}` : props.C[0];
          }
          return;
        }
        game.current = node;
        if (col !== node.board.toPlay) {
          if (!node.parent && node.children.length === 0) {
            node.board.toPlay = col;
          } else {
            const passNode = game.play(PASS);
            if (passNode) {
              node = passNode;
              game.current = node;
            }
          }
        }
        const mv = toPt((props.B ?? props.W)![0] ?? '');
        const child = game.play(mv);
        if (!child) {
          throw new Error(`第 ${node.depth + 1} 手 (${ptToCoord(mv)}) 违反围棋规则`);
        }
        if (props.C?.[0]) child.comment = props.C[0];
        node = child;
      });
      return node;
    };

    const todo: Array<[RawSgfTree, GameNode19, boolean]> = [[rawTree, game.root, true]];
    while (todo.length > 0) {
      const [t, from, isFirst] = todo.pop()!;
      const end = applySeq(t.seq, from, isFirst);
      for (let k = t.vars.length - 1; k >= 0; k--) {
        todo.push([t.vars[k]!, end, false]);
      }
    }

    game.current = game.root;
    const stack: GameNode19[] = [game.root];
    while (stack.length > 0) {
      const n = stack.pop()!;
      n.lastChild = n.children[0] ?? null;
      for (const ch of n.children) stack.push(ch);
    }
    return game;
  }
}
