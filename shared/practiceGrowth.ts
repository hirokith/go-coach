/**
 * 弈境持续对弈激励与成就纯函数内核（前后端共享）
 *
 * 设计约束：
 * - 仅将 ≥10 手的 AI 正式终局计入有效修行记录（`practiceHistory`）；
 * - 按 `gameId` 幂等，结算时间 `settledAt` 首次落盘后固定不变；
 * - 最多保留最近 100 条精简记录，长期坚持纪录通过 `bestPracticeStreakDays` 保留最高值；
 * - 长线成就（对局数/胜场/最高战胜级别/连胜）直接兼容老玩家既有 `wins`/`losses`/`bestKyu`/`streak`；
 * - 不修改原 `rankLadder` 升降级逻辑；不含 XP、复盘或错题计分。
 */
import type { ProfileLevelStep } from './rankLadder';
import {
  clampKyu,
  type PlayerProfileState,
  type PracticeGameRecord,
  WEAKEST_KYU,
} from './types';

export const MIN_PRACTICE_MOVES = 10;
export const MAX_PRACTICE_HISTORY = 100;
export const MAX_PRACTICE_DAILY_DAYS = 1500;
export const DAILY_PRACTICE_GOAL = 1;
export const HEATMAP_WINDOW_DAYS = 28;
export const OPPONENT_TREND_MAX_POINTS = 20;

const GAME_ID_RE = /^[a-zA-Z0-9_-]{3,48}$/;
const DAY_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MIN_VALID_TIMESTAMP = 946_684_800_000; // 2000-01-01T00:00:00Z
const MAX_FUTURE_DRIFT_MS = 365 * 24 * 60 * 60 * 1000;
const MAX_TIMEZONE_DAY_DRIFT_MS = 38 * 60 * 60 * 1000; // 涵盖全球 UTC-12 ~ UTC+14 时区偏移
const MAX_DAILY_GAME_COUNT = 1000;

export type AchievementCategory = 'games' | 'wins' | 'consistency' | 'milestone';

export type AchievementId =
  | 'first_game'
  | 'games_10'
  | 'games_30'
  | 'first_win'
  | 'wins_10'
  | 'win_streak_3'
  | 'practice_day_1'
  | 'streak_days_3'
  | 'streak_days_7'
  | 'streak_days_14'
  | 'rank_sdk'
  | 'rank_dan';

export interface AchievementDefinition {
  id: AchievementId;
  category: AchievementCategory;
  target: number;
  /** 新手/常规引导优先级（数值越小越优先在进度持平时展示） */
  priority: number;
}

export interface AchievementProgress {
  id: AchievementId;
  category: AchievementCategory;
  current: number;
  target: number;
  progressPct: number;
  unlocked: boolean;
  unit: 'games' | 'wins' | 'streakWins' | 'days' | 'rank';
}

export interface PracticeStreakSummary {
  currentStreakDays: number;
  bestStreakDays: number;
  activeDaysInWindow: number;
  todayCount: number;
  dailyGoalDone: boolean;
  dailyGoalTarget: number;
  todayKey: string;
}

export interface HeatmapDayCell {
  dayKey: string;
  count: number;
  level: 0 | 1 | 2 | 3;
  isToday: boolean;
  monthDayLabel: string;
}

export interface OpponentRankTrendPoint {
  gameId: string;
  settledAt: number;
  dayKey: string;
  opponentKyu: number;
  outcome: 'win' | 'loss' | 'draw';
  moveCount: number;
  index: number;
}

export interface SettlementGrowthFeedback {
  qualifiedPractice: boolean;
  minMovesRequired: number;
  moveCount: number;
  dailyGoalCompletedNow: boolean;
  dailyGoalDone: boolean;
  todayPracticeCount: number;
  dailyGoalTarget: number;
  currentStreakDays: number;
  bestStreakDays: number;
  rankStep: ProfileLevelStep;
  opponentKyu: number;
  nextKyu: number;
  outcome: 'win' | 'loss' | 'draw';
  newlyUnlockedIds: AchievementId[];
  nextAchievement: AchievementProgress | null;
}

export const ACHIEVEMENT_DEFINITIONS: readonly AchievementDefinition[] = [
  { id: 'first_game', category: 'games', target: 1, priority: 1 },
  { id: 'practice_day_1', category: 'consistency', target: 1, priority: 2 },
  { id: 'first_win', category: 'wins', target: 1, priority: 3 },
  { id: 'streak_days_3', category: 'consistency', target: 3, priority: 4 },
  { id: 'win_streak_3', category: 'wins', target: 3, priority: 5 },
  { id: 'games_10', category: 'games', target: 10, priority: 6 },
  { id: 'streak_days_7', category: 'consistency', target: 7, priority: 7 },
  { id: 'wins_10', category: 'wins', target: 10, priority: 8 },
  { id: 'rank_sdk', category: 'milestone', target: 9, priority: 9 },
  { id: 'streak_days_14', category: 'consistency', target: 14, priority: 10 },
  { id: 'games_30', category: 'games', target: 30, priority: 11 },
  { id: 'rank_dan', category: 'milestone', target: 0, priority: 12 },
];

/** 将毫秒时间戳格式化为本地日历日 `YYYY-MM-DD` */
export function toLocalDayKey(ms: number): string {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** 将 `YYYY-MM-DD` 偏移指定天数，纯公历运算避免夏令时与跨时区漂移 */
export function shiftLocalDayKey(dayKey: string, deltaDays: number): string {
  const [yStr, mStr, dStr] = dayKey.split('-');
  const d = new Date(Date.UTC(Number(yStr), Number(mStr) - 1, Number(dStr) + deltaDays));
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** 将本地日历日 `YYYY-MM-DD` 转为当日本地中午时间戳（避免夏令时边界偏移） */
export function localDayKeyToNoonMs(dayKey: string): number {
  const [yStr, mStr, dStr] = dayKey.split('-');
  return new Date(Number(yStr), Number(mStr) - 1, Number(dStr), 12, 0, 0, 0).getTime();
}

/** 距离下一个本地午夜的毫秒数（附带缓冲，用于日目标跨日自动刷新） */
export function msUntilNextLocalMidnight(nowMs: number = Date.now(), bufferMs = 300): number {
  const now = new Date(nowMs);
  const nextMidnight = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
    0,
    0,
    0,
    0,
  ).getTime();
  return Math.max(1000, nextMidnight - nowMs + bufferMs);
}

function parseValidCalendarDayKey(raw: unknown, nowMs: number): { dayKey: string; utcNoon: number } | null {
  if (typeof raw !== 'string') return null;
  const m = DAY_KEY_RE.exec(raw);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const utcNoon = Date.UTC(y, mo - 1, d, 12, 0, 0, 0);
  const check = new Date(utcNoon);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() + 1 !== mo || check.getUTCDate() !== d) {
    return null;
  }
  if (utcNoon < MIN_VALID_TIMESTAMP || utcNoon > nowMs + MAX_FUTURE_DRIFT_MS) {
    return null;
  }
  return { dayKey: raw, utcNoon };
}

function sanitizeDayKey(raw: unknown, settledAt: number, nowMs: number): string | undefined {
  const parsed = parseValidCalendarDayKey(raw, nowMs);
  if (!parsed) return undefined;
  if (Math.abs(parsed.utcNoon - settledAt) > MAX_TIMEZONE_DAY_DRIFT_MS) {
    return undefined;
  }
  return parsed.dayKey;
}

export function getRecordDayKey(rec: Pick<PracticeGameRecord, 'settledAt' | 'dayKey'>): string {
  return rec.dayKey ?? toLocalDayKey(rec.settledAt);
}

/** 校验并裁剪精简按日计数表（最多保留最近 MAX_PRACTICE_DAILY_DAYS 个活跃日，按日期升序输出以保持序列化稳定） */
export function sanitizePracticeDailyCounts(
  raw: unknown,
  nowMs: number = Date.now(),
): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const entries: Array<[string, number]> = [];
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const parsed = parseValidCalendarDayKey(k, nowMs);
    if (!parsed) continue;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 1) continue;
    entries.push([parsed.dayKey, Math.min(MAX_DAILY_GAME_COUNT, Math.floor(v))]);
  }
  if (entries.length === 0) return {};
  entries.sort((a, b) => b[0].localeCompare(a[0]));
  const kept = entries.slice(0, MAX_PRACTICE_DAILY_DAYS).reverse();
  const out: Record<string, number> = {};
  for (const [k, cnt] of kept) {
    out[k] = cnt;
  }
  return out;
}

function mergeDailyCountsWithHistory(
  sources: ReadonlyArray<Record<string, number> | undefined>,
  history: readonly PracticeGameRecord[],
  nowMs: number = Date.now(),
): Record<string, number> {
  const merged = new Map<string, number>();
  for (const src of sources) {
    if (!src) continue;
    const clean = sanitizePracticeDailyCounts(src, nowMs);
    for (const [dayKey, cnt] of Object.entries(clean)) {
      merged.set(dayKey, Math.max(merged.get(dayKey) ?? 0, cnt));
    }
  }
  const histCounts = new Map<string, number>();
  for (const rec of history) {
    const key = getRecordDayKey(rec);
    histCounts.set(key, (histCounts.get(key) ?? 0) + 1);
  }
  for (const [dayKey, cnt] of histCounts) {
    merged.set(dayKey, Math.max(merged.get(dayKey) ?? 0, cnt));
  }
  if (merged.size === 0) return {};
  const kept = [...merged.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .slice(0, MAX_PRACTICE_DAILY_DAYS)
    .reverse();
  const out: Record<string, number> = {};
  for (const [k, cnt] of kept) {
    out[k] = Math.min(MAX_DAILY_GAME_COUNT, cnt);
  }
  return out;
}

/** 纯只读聚合档案的有效按日计数（无副作用，兼容仅有 practiceHistory 的旧档案） */
function collectProfileDayCounts(
  profile: PlayerProfileState,
  nowMs: number = Date.now(),
): Map<string, number> {
  const merged = mergeDailyCountsWithHistory(
    [profile.practiceDailyCounts],
    profile.practiceHistory ?? [],
    nowMs,
  );
  return new Map(Object.entries(merged));
}

export function sanitizePracticeRecord(
  raw: unknown,
  nowMs: number = Date.now(),
): PracticeGameRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.gameId !== 'string' || !GAME_ID_RE.test(r.gameId)) return null;

  const settledAt =
    typeof r.settledAt === 'number' && Number.isFinite(r.settledAt)
      ? Math.floor(r.settledAt)
      : NaN;
  if (
    !Number.isFinite(settledAt) ||
    settledAt < MIN_VALID_TIMESTAMP ||
    settledAt > nowMs + MAX_FUTURE_DRIFT_MS
  ) {
    return null;
  }

  const outcome =
    r.outcome === 'win' || r.outcome === 'loss' || r.outcome === 'draw' ? r.outcome : null;
  if (!outcome) return null;

  const moveCount =
    typeof r.moveCount === 'number' && Number.isFinite(r.moveCount)
      ? Math.floor(r.moveCount)
      : NaN;
  if (!Number.isFinite(moveCount) || moveCount < MIN_PRACTICE_MOVES || moveCount > 1000) {
    return null;
  }

  const opponentKyu =
    typeof r.opponentKyu === 'number' && Number.isFinite(r.opponentKyu)
      ? clampKyu(r.opponentKyu)
      : null;
  if (opponentKyu === null) return null;

  const dayKey = sanitizeDayKey(r.dayKey, settledAt, nowMs);

  return {
    gameId: r.gameId,
    settledAt,
    ...(dayKey ? { dayKey } : {}),
    opponentKyu,
    outcome,
    moveCount,
  };
}

/**
 * 清洗、按 `gameId` 去重（保留最早固定 `settledAt`）、按时间倒序排序并裁剪至最多 100 条。
 */
export function sanitizePracticeHistory(
  raw: unknown,
  nowMs: number = Date.now(),
): PracticeGameRecord[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map<string, PracticeGameRecord>();
  for (const item of raw) {
    const clean = sanitizePracticeRecord(item, nowMs);
    if (!clean) continue;
    const prev = byId.get(clean.gameId);
    if (!prev || clean.settledAt < prev.settledAt || (clean.settledAt === prev.settledAt && !prev.dayKey && clean.dayKey)) {
      byId.set(clean.gameId, clean);
    }
  }
  return [...byId.values()]
    .sort((a, b) => (b.settledAt !== a.settledAt ? b.settledAt - a.settledAt : a.gameId.localeCompare(b.gameId)))
    .slice(0, MAX_PRACTICE_HISTORY);
}

/** 从按日计数表计算当前连续天数与全表最长连续天数 */
export function computeStreaksFromDayCounts(
  dayCounts: ReadonlyMap<string, number>,
  nowMs: number = Date.now(),
): { currentStreakDays: number; historyBestStreakDays: number } {
  if (dayCounts.size === 0) {
    return { currentStreakDays: 0, historyBestStreakDays: 0 };
  }

  const sortedDays = [...dayCounts.keys()].sort();
  let historyBestStreakDays = 0;
  let run = 0;
  let prevKey: string | null = null;
  for (const key of sortedDays) {
    if ((dayCounts.get(key) ?? 0) <= 0) continue;
    if (prevKey !== null && shiftLocalDayKey(prevKey, 1) === key) {
      run += 1;
    } else {
      run = 1;
    }
    if (run > historyBestStreakDays) historyBestStreakDays = run;
    prevKey = key;
  }

  // 当前连续天数：若今日有记录则从今日往前数；若今日尚未下棋但昨日有记录，保留至昨日的连续天数（跨过一天未下才归零）
  const todayKey = toLocalDayKey(nowMs);
  const yesterdayKey = shiftLocalDayKey(todayKey, -1);
  let anchor: string | null = null;
  if ((dayCounts.get(todayKey) ?? 0) > 0) anchor = todayKey;
  else if ((dayCounts.get(yesterdayKey) ?? 0) > 0) anchor = yesterdayKey;

  let currentStreakDays = 0;
  if (anchor) {
    let cursor = anchor;
    while ((dayCounts.get(cursor) ?? 0) > 0) {
      currentStreakDays += 1;
      cursor = shiftLocalDayKey(cursor, -1);
    }
  }

  return { currentStreakDays, historyBestStreakDays };
}

/** 从逐局记录计算当前连续天数与窗口内最长连续天数（兼容既有调用） */
export function computeStreaksFromHistory(
  history: readonly PracticeGameRecord[],
  nowMs: number = Date.now(),
): { currentStreakDays: number; historyBestStreakDays: number; dayCounts: Map<string, number> } {
  const dayCounts = new Map<string, number>();
  for (const rec of history) {
    const key = getRecordDayKey(rec);
    dayCounts.set(key, (dayCounts.get(key) ?? 0) + 1);
  }
  const { currentStreakDays, historyBestStreakDays } = computeStreaksFromDayCounts(dayCounts, nowMs);
  return { currentStreakDays, historyBestStreakDays, dayCounts };
}

/**
 * 统一校验并规范化玩家档案（供本地加载、云同步客户端接收、PlayerDO 服务端过滤共用）。
 */
export function sanitizeProfileState(
  raw: unknown,
  defaultKyu = 15,
  nowMs: number = Date.now(),
): PlayerProfileState {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const currentKyu = clampKyu(typeof src.currentKyu === 'number' ? src.currentKyu : defaultKyu);
  const wins =
    typeof src.wins === 'number' && Number.isFinite(src.wins) && src.wins > 0
      ? Math.floor(src.wins)
      : 0;
  const losses =
    typeof src.losses === 'number' && Number.isFinite(src.losses) && src.losses > 0
      ? Math.floor(src.losses)
      : 0;
  const streak =
    typeof src.streak === 'number' && Number.isFinite(src.streak)
      ? Math.trunc(src.streak)
      : 0;
  const bestKyu =
    typeof src.bestKyu === 'number' && Number.isFinite(src.bestKyu)
      ? clampKyu(src.bestKyu)
      : null;

  const mistakeTagCounts: Record<string, number> = {};
  if (src.mistakeTagCounts && typeof src.mistakeTagCounts === 'object' && !Array.isArray(src.mistakeTagCounts)) {
    for (const [tag, cnt] of Object.entries(src.mistakeTagCounts as Record<string, unknown>)) {
      if (typeof tag === 'string' && tag.length > 0 && tag.length <= 64 && typeof cnt === 'number' && Number.isFinite(cnt) && cnt > 0) {
        mistakeTagCounts[tag] = Math.floor(cnt);
      }
    }
  }

  const practiceHistory = sanitizePracticeHistory(src.practiceHistory, nowMs);
  const rawDailyCounts = sanitizePracticeDailyCounts(src.practiceDailyCounts, nowMs);
  const hasDailyCounts = Object.keys(rawDailyCounts).length > 0;
  const practiceDailyCounts =
    hasDailyCounts || practiceHistory.length > 0
      ? mergeDailyCountsWithHistory([rawDailyCounts], practiceHistory, nowMs)
      : {};
  const computed = computeStreaksFromDayCounts(new Map(Object.entries(practiceDailyCounts)), nowMs);

  const rawBestPracticeStreak =
    typeof src.bestPracticeStreakDays === 'number' &&
    Number.isFinite(src.bestPracticeStreakDays) &&
    src.bestPracticeStreakDays > 0
      ? Math.min(3650, Math.floor(src.bestPracticeStreakDays))
      : 0;
  const bestPracticeStreakDays = Math.max(rawBestPracticeStreak, computed.historyBestStreakDays);

  const rawBestWinStreak =
    typeof src.bestWinStreak === 'number' &&
    Number.isFinite(src.bestWinStreak) &&
    src.bestWinStreak > 0
      ? Math.min(10000, Math.floor(src.bestWinStreak))
      : 0;
  const bestWinStreak = rawBestWinStreak > 0 ? Math.max(rawBestWinStreak, Math.max(0, streak)) : 0;

  return {
    currentKyu,
    wins,
    losses,
    streak,
    bestKyu,
    mistakeTagCounts,
    ...(practiceHistory.length > 0 ? { practiceHistory } : {}),
    ...(Object.keys(practiceDailyCounts).length > 0 ? { practiceDailyCounts } : {}),
    ...(bestPracticeStreakDays > 0 ? { bestPracticeStreakDays } : {}),
    ...(bestWinStreak > 0 ? { bestWinStreak } : {}),
  };
}

/**
 * 合并云端与客户端档案：
 * - 核心升降级字段沿用 LWW（`incomingIsNewer` 决定以哪一端为主），不破坏既有同步语义；
 * - `practiceHistory` 始终按 `gameId` 合并去重（保留最早 `settledAt`）并裁剪至 100 条；
 * - `practiceDailyCounts` 按天取 max 且至少覆盖合并后的去重记录，裁剪至最近 1500 个活跃日；
 * - `bestPracticeStreakDays` / `bestWinStreak` 始终单调取最大，旧客户端推送更新不会抹掉新字段。
 */
export function mergeProfilesForSync(
  existing: PlayerProfileState,
  incoming: PlayerProfileState,
  incomingIsNewer: boolean,
  nowMs: number = Date.now(),
): PlayerProfileState {
  const cleanExisting = sanitizeProfileState(existing, 15, nowMs);
  const cleanIncoming = sanitizeProfileState(incoming, 15, nowMs);
  const base = incomingIsNewer ? cleanIncoming : cleanExisting;

  const mergedHistory = sanitizePracticeHistory(
    [...(cleanExisting.practiceHistory ?? []), ...(cleanIncoming.practiceHistory ?? [])],
    nowMs,
  );
  const mergedDailyCounts = mergeDailyCountsWithHistory(
    [cleanExisting.practiceDailyCounts, cleanIncoming.practiceDailyCounts],
    mergedHistory,
    nowMs,
  );
  const computed = computeStreaksFromDayCounts(new Map(Object.entries(mergedDailyCounts)), nowMs);
  const bestPracticeStreakDays = Math.max(
    cleanExisting.bestPracticeStreakDays ?? 0,
    cleanIncoming.bestPracticeStreakDays ?? 0,
    computed.historyBestStreakDays,
  );
  const bestWinStreak = Math.max(
    cleanExisting.bestWinStreak ?? 0,
    cleanIncoming.bestWinStreak ?? 0,
    Math.max(0, cleanExisting.streak),
    Math.max(0, cleanIncoming.streak),
  );

  return {
    currentKyu: base.currentKyu,
    wins: base.wins,
    losses: base.losses,
    streak: base.streak,
    bestKyu: base.bestKyu,
    mistakeTagCounts: base.mistakeTagCounts,
    ...(mergedHistory.length > 0 ? { practiceHistory: mergedHistory } : {}),
    ...(Object.keys(mergedDailyCounts).length > 0 ? { practiceDailyCounts: mergedDailyCounts } : {}),
    ...(bestPracticeStreakDays > 0 ? { bestPracticeStreakDays } : {}),
    ...(bestWinStreak > 0 ? { bestWinStreak } : {}),
  };
}

export function getPracticeStreakSummary(
  profile: PlayerProfileState,
  nowMs: number = Date.now(),
): PracticeStreakSummary {
  const dayCounts = collectProfileDayCounts(profile, nowMs);
  const { currentStreakDays, historyBestStreakDays } = computeStreaksFromDayCounts(
    dayCounts,
    nowMs,
  );
  const todayKey = toLocalDayKey(nowMs);
  const todayCount = dayCounts.get(todayKey) ?? 0;

  let activeDaysInWindow = 0;
  for (let i = 0; i < HEATMAP_WINDOW_DAYS; i++) {
    const key = shiftLocalDayKey(todayKey, -i);
    if ((dayCounts.get(key) ?? 0) > 0) activeDaysInWindow += 1;
  }

  return {
    currentStreakDays,
    bestStreakDays: Math.max(profile.bestPracticeStreakDays ?? 0, historyBestStreakDays, currentStreakDays),
    activeDaysInWindow,
    todayCount,
    dailyGoalDone: todayCount >= DAILY_PRACTICE_GOAL,
    dailyGoalTarget: DAILY_PRACTICE_GOAL,
    todayKey,
  };
}

/** 构建近 28 天（含今日，按时间从旧到新排列）修行热力格 */
export function buildPracticeHeatmap28Days(
  profile: PlayerProfileState,
  nowMs: number = Date.now(),
): HeatmapDayCell[] {
  const dayCounts = collectProfileDayCounts(profile, nowMs);

  const todayKey = toLocalDayKey(nowMs);
  const cells: HeatmapDayCell[] = [];
  for (let offset = HEATMAP_WINDOW_DAYS - 1; offset >= 0; offset--) {
    const dayKey = shiftLocalDayKey(todayKey, -offset);
    const count = dayCounts.get(dayKey) ?? 0;
    const level: 0 | 1 | 2 | 3 = count <= 0 ? 0 : count === 1 ? 1 : count === 2 ? 2 : 3;
    const [, m, d] = dayKey.split('-');
    cells.push({
      dayKey,
      count,
      level,
      isToday: offset === 0,
      monthDayLabel: `${Number(m)}/${Number(d)}`,
    });
  }
  return cells;
}

/** 构建近局对手级别走势（按时间从旧到新，最多 20 局；仅反映对阵的 AI 难度与胜负，非真实棋力） */
export function buildOpponentRankTrend(
  profile: PlayerProfileState,
  maxPoints: number = OPPONENT_TREND_MAX_POINTS,
): OpponentRankTrendPoint[] {
  const history = profile.practiceHistory ?? [];
  if (history.length === 0) return [];
  const recent = [...history]
    .sort((a, b) => (b.settledAt !== a.settledAt ? b.settledAt - a.settledAt : a.gameId.localeCompare(b.gameId)))
    .slice(0, maxPoints)
    .reverse();

  return recent.map((rec, idx) => ({
    gameId: rec.gameId,
    settledAt: rec.settledAt,
    dayKey: getRecordDayKey(rec),
    opponentKyu: clampKyu(rec.opponentKyu),
    outcome: rec.outcome,
    moveCount: rec.moveCount,
    index: idx + 1,
  }));
}

/** 计算全部 12 枚印章的实时进度（长线成就直接兼容老玩家 wins/losses/bestKyu/streak） */
export function evaluateAchievements(
  profile: PlayerProfileState,
  nowMs: number = Date.now(),
): AchievementProgress[] {
  const history = profile.practiceHistory ?? [];
  const dayCounts = collectProfileDayCounts(profile, nowMs);
  let totalDailyGames = 0;
  for (const cnt of dayCounts.values()) totalDailyGames += cnt;
  const totalGames = Math.max(profile.wins + profile.losses, history.length, totalDailyGames);
  const wins = Math.max(0, profile.wins);
  const maxWinStreak = Math.max(profile.bestWinStreak ?? 0, Math.max(0, profile.streak));
  const streakSummary = getPracticeStreakSummary(profile, nowMs);
  const bestDays = streakSummary.bestStreakDays;
  const bestKyu = profile.bestKyu;

  return ACHIEVEMENT_DEFINITIONS.map((def) => {
    switch (def.id) {
      case 'first_game':
      case 'games_10':
      case 'games_30': {
        const current = Math.min(totalGames, def.target);
        return {
          id: def.id,
          category: def.category,
          current,
          target: def.target,
          progressPct: Math.min(100, Math.round((current / def.target) * 100)),
          unlocked: totalGames >= def.target,
          unit: 'games',
        };
      }
      case 'first_win':
      case 'wins_10': {
        const current = Math.min(wins, def.target);
        return {
          id: def.id,
          category: def.category,
          current,
          target: def.target,
          progressPct: Math.min(100, Math.round((current / def.target) * 100)),
          unlocked: wins >= def.target,
          unit: 'wins',
        };
      }
      case 'win_streak_3': {
        const current = Math.min(maxWinStreak, def.target);
        return {
          id: def.id,
          category: def.category,
          current,
          target: def.target,
          progressPct: Math.min(100, Math.round((current / def.target) * 100)),
          unlocked: maxWinStreak >= def.target,
          unit: 'streakWins',
        };
      }
      case 'practice_day_1':
      case 'streak_days_3':
      case 'streak_days_7':
      case 'streak_days_14': {
        const current = Math.min(bestDays, def.target);
        return {
          id: def.id,
          category: def.category,
          current,
          target: def.target,
          progressPct: Math.min(100, Math.round((current / def.target) * 100)),
          unlocked: bestDays >= def.target,
          unit: 'days',
        };
      }
      case 'rank_sdk': {
        // 战胜 9级（bestKyu <= 9）解锁；进度按从 25级 迈向 9级 线性换算（需至少有一胜）
        const unlocked = bestKyu !== null && bestKyu <= 9;
        const stepsTotal = WEAKEST_KYU - 9; // 16
        const stepsDone =
          bestKyu === null ? 0 : unlocked ? stepsTotal : Math.max(0, WEAKEST_KYU - bestKyu);
        return {
          id: def.id,
          category: def.category,
          current: unlocked ? 1 : 0,
          target: 1,
          progressPct: unlocked ? 100 : Math.min(95, Math.round((stepsDone / stepsTotal) * 100)),
          unlocked,
          unit: 'rank',
        };
      }
      default: {
        // rank_dan：战胜 1段（bestKyu <= 0）解锁
        const unlocked = bestKyu !== null && bestKyu <= 0;
        const stepsTotal = WEAKEST_KYU - 0; // 25
        const stepsDone =
          bestKyu === null ? 0 : unlocked ? stepsTotal : Math.max(0, WEAKEST_KYU - bestKyu);
        return {
          id: def.id,
          category: def.category,
          current: unlocked ? 1 : 0,
          target: 1,
          progressPct: unlocked ? 100 : Math.min(95, Math.round((stepsDone / stepsTotal) * 100)),
          unlocked,
          unit: 'rank',
        };
      }
    }
  });
}

/** 选择当前最接近解锁的「下一枚印章」；全部集齐返回 null */
export function pickNextAchievement(
  achievements: readonly AchievementProgress[],
): AchievementProgress | null {
  const locked = achievements.filter((a) => !a.unlocked);
  if (locked.length === 0) return null;

  const priorityMap = new Map(ACHIEVEMENT_DEFINITIONS.map((d) => [d.id, d.priority]));
  return (
    [...locked].sort((a, b) => {
      if (b.progressPct !== a.progressPct) return b.progressPct - a.progressPct;
      return (priorityMap.get(a.id) ?? 99) - (priorityMap.get(b.id) ?? 99);
    })[0] ?? null
  );
}

/**
 * 在原 `applyGameOutcomeToProfile` 完成段位结算后，追加有效修行记录并生成终局正反馈：
 * - 仅 `moveCount >= 10` 才写入 `practiceHistory`；
 * - 相同 `gameId` 幂等跳过，保留原固定 `settledAt`；
 * - 无论输赢和，均返回即时正反馈与本次新解锁成就列表。
 */
export function applyPracticeSettlement(
  prevProfile: PlayerProfileState,
  rankedProfile: PlayerProfileState,
  args: {
    gameId: string;
    settledAt: number;
    opponentKyu: number;
    outcome: 'win' | 'loss' | 'draw';
    moveCount: number;
    rankStep: ProfileLevelStep;
  },
): { nextProfile: PlayerProfileState; feedback: SettlementGrowthFeedback } {
  const nowMs = args.settledAt;
  const prevClean = sanitizeProfileState(prevProfile, prevProfile.currentKyu, nowMs);
  const prevSummary = getPracticeStreakSummary(prevClean, nowMs);
  const prevUnlocked = new Set(
    evaluateAchievements(prevClean, nowMs)
      .filter((a) => a.unlocked)
      .map((a) => a.id),
  );

  const prevHistory = prevClean.practiceHistory ?? [];
  const alreadyRecorded = prevHistory.some((r) => r.gameId === args.gameId);
  const qualifiedPractice = args.moveCount >= MIN_PRACTICE_MOVES && GAME_ID_RE.test(args.gameId);
  const entryDayKey = toLocalDayKey(nowMs);

  let nextHistory = prevHistory;
  const baseDailyCounts = mergeDailyCountsWithHistory(
    [prevClean.practiceDailyCounts, rankedProfile.practiceDailyCounts],
    prevHistory,
    nowMs,
  );
  let nextDailyCounts = baseDailyCounts;

  if (qualifiedPractice && !alreadyRecorded) {
    const entry: PracticeGameRecord = {
      gameId: args.gameId,
      settledAt: Math.floor(nowMs),
      dayKey: entryDayKey,
      opponentKyu: clampKyu(args.opponentKyu),
      outcome: args.outcome,
      moveCount: Math.floor(args.moveCount),
    };
    nextHistory = sanitizePracticeHistory([entry, ...prevHistory], nowMs);
    const incrementedDaily: Record<string, number> = {
      ...baseDailyCounts,
      [entryDayKey]: Math.min(MAX_DAILY_GAME_COUNT, (baseDailyCounts[entryDayKey] ?? 0) + 1),
    };
    nextDailyCounts = mergeDailyCountsWithHistory([incrementedDaily], nextHistory, nowMs);
  }

  const computed = computeStreaksFromDayCounts(new Map(Object.entries(nextDailyCounts)), nowMs);
  const bestPracticeStreakDays = Math.max(
    prevClean.bestPracticeStreakDays ?? 0,
    rankedProfile.bestPracticeStreakDays ?? 0,
    computed.historyBestStreakDays,
  );
  const bestWinStreak = Math.max(
    prevClean.bestWinStreak ?? 0,
    rankedProfile.bestWinStreak ?? 0,
    Math.max(0, prevClean.streak),
    Math.max(0, rankedProfile.streak),
  );

  const nextProfile: PlayerProfileState = {
    ...rankedProfile,
    ...(nextHistory.length > 0 ? { practiceHistory: nextHistory } : {}),
    ...(Object.keys(nextDailyCounts).length > 0 ? { practiceDailyCounts: nextDailyCounts } : {}),
    ...(bestPracticeStreakDays > 0 ? { bestPracticeStreakDays } : {}),
    ...(bestWinStreak > 0 ? { bestWinStreak } : {}),
  };

  const nextSummary = getPracticeStreakSummary(nextProfile, nowMs);
  const nextAchievements = evaluateAchievements(nextProfile, nowMs);
  const newlyUnlockedIds = nextAchievements
    .filter((a) => a.unlocked && !prevUnlocked.has(a.id))
    .map((a) => a.id);

  return {
    nextProfile,
    feedback: {
      qualifiedPractice,
      minMovesRequired: MIN_PRACTICE_MOVES,
      moveCount: Math.max(0, Math.floor(args.moveCount)),
      dailyGoalCompletedNow: !prevSummary.dailyGoalDone && nextSummary.dailyGoalDone,
      dailyGoalDone: nextSummary.dailyGoalDone,
      todayPracticeCount: nextSummary.todayCount,
      dailyGoalTarget: nextSummary.dailyGoalTarget,
      currentStreakDays: nextSummary.currentStreakDays,
      bestStreakDays: nextSummary.bestStreakDays,
      rankStep: args.rankStep,
      opponentKyu: clampKyu(args.opponentKyu),
      nextKyu: nextProfile.currentKyu,
      outcome: args.outcome,
      newlyUnlockedIds,
      nextAchievement: pickNextAchievement(nextAchievements),
    },
  };
}

/** 是否存在尚未被 `practiceHistory`/`practiceDailyCounts` 覆盖的历史战绩（用于战绩页明确提示旧数据起点） */
export function hasLegacyStatsBeforePracticeLog(profile: PlayerProfileState): boolean {
  const legacyTotal = profile.wins + profile.losses;
  if (legacyTotal <= 0) return false;
  const dayCounts = collectProfileDayCounts(profile);
  let totalDailyGames = 0;
  for (const cnt of dayCounts.values()) totalDailyGames += cnt;
  const loggedTotal = Math.max(profile.practiceHistory?.length ?? 0, totalDailyGames);
  return loggedTotal < legacyTotal;
}
