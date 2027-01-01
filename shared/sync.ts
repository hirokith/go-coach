/**
 * PlayerDO 云同步共享数据结构（段位档案 / 偏好 / 对局列表与 SGF / 错题本）
 */
import type { AppLocale, GameResultReason } from './i18n';
import type { GoRuleset } from './rules';
import type { OpponentMode, PlayerColor, PlayerProfileState, PlayGuidanceMode } from './types';

export interface SyncedPreferences {
  themeMode?: 'night' | 'day';
  soundEnabled?: boolean;
  boardPerspective?: 'pedestal' | 'tilt';
  showMoveNumbers?: boolean;
  locale?: AppLocale;
  defaultRuleset?: GoRuleset;
  playGuidanceMode?: PlayGuidanceMode;
  updatedAt: number;
}

export interface SyncedGameEntry {
  gameId: string;
  title: string;
  moveCount: number;
  kyu: number;
  playerColor: PlayerColor;
  opponentMode?: OpponentMode;
  studyMode: boolean;
  ruleset?: GoRuleset;
  handicap?: number;
  komi?: number;
  resultCode?: string;
  resultReason?: GameResultReason;
  resultZh?: string;
  updatedAt: number;
}

export interface SyncedGameSnapshot {
  sgf: string;
  playerColor: PlayerColor;
  opponentMode?: OpponentMode;
  studyMode: boolean;
  cursorDepth?: number;
  deadStoneCoords?: string[];
  updatedAt: number;
}

export interface SyncedGameRecord {
  gameId: string;
  entry: SyncedGameEntry;
  snapshot?: SyncedGameSnapshot | null;
  updatedAt: number;
}

export interface SyncedMistakeRecord {
  id: string;
  gameId: string;
  gameTitle: string;
  moveNum: number;
  mover: PlayerColor;
  playerRankLabel: string;
  grade: string;
  gradeLabelZh: string;
  ptLoss: number;
  wrLossPct?: number;
  phase?: 'opening' | 'middlegame' | 'endgame';
  playedCoord: string;
  bestCoord: string;
  bestPv: string[];
  playedPv: string[];
  tacticalTags: string[];
  noteZh: string;
  solvedCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface SyncedProfileEnvelope {
  profile: PlayerProfileState;
  updatedAt: number;
}

export interface CloudSyncSnapshot {
  hasCloudData: boolean;
  serverTime: number;
  profile: SyncedProfileEnvelope | null;
  prefs: SyncedPreferences | null;
  games: SyncedGameRecord[];
  deletedGameIds: Array<{ gameId: string; deletedAt: number }>;
  mistakes: SyncedMistakeRecord[];
  deletedMistakeIds: Array<{ id: string; deletedAt: number }>;
}

export interface CloudSyncPushPayload {
  profile?: SyncedProfileEnvelope | null;
  prefs?: SyncedPreferences | null;
  games?: SyncedGameRecord[];
  deletedGameIds?: Array<{ gameId: string; deletedAt: number }>;
  mistakes?: SyncedMistakeRecord[];
  deletedMistakeIds?: Array<{ id: string; deletedAt: number }>;
}

export interface GuestLocalSummary {
  gameCount: number;
  mistakeCount: number;
  playedCount: number;
  hasData: boolean;
}
