import type { MoveFactSheet, OpponentMode, PlayerColor } from '../../shared/types';
import { formatGameResultForLocale, formatGameRuleSummaryForLocale } from '../../shared/i18n';
import type { SettlementGrowthFeedback } from '../../shared/practiceGrowth';
import type { GoRuleset } from '../../shared/rules';
import { getActiveLocale, i18n } from '../i18n';
import type { ScoringBreakdown } from './scoringTypes';
import type { EngineReadyStatus } from '../engine/client';
import type { ModelLoadProgress } from '../engine/modelCache';
import { BLACK, coordToPt, EMPTY, PASS, type StoneNumColor, WHITE } from './board19';
import { loadLocalGameSnapshot, loadRecentGames } from './gameRouter';
import type { MistakeDrillItem } from './mistakeBook';
import { GameTree19 } from './sgf';

export function buildSnapshotSignature(args: {
  sgf: string;
  playerColor: PlayerColor;
  opponentMode: OpponentMode;
  cursorDepth: number;
}): string {
  return `${args.opponentMode}:${args.playerColor}:${args.cursorDepth}:${args.sgf}`;
}

export interface ActiveScoringState {
  mode: 'confirming' | 'finished';
  overlayVisible: boolean;
  headlineZh: string;
  sublineZh?: string;
  winner?: StoneNumColor | 0;
  resultCode?: string;
  resultMarginAbs?: number | null;
  deadStones: Set<number>;
  score: (ScoringBreakdown & { owner: Int8Array }) | null;
  growthFeedback?: SettlementGrowthFeedback | null;
}

export interface FactCacheEntry {
  fact: MoveFactSheet;
  bestPrior: number;
  isDeep: boolean;
}

export interface EngineBootStatus {
  shortLabel: string;
  detail: string;
  isError: boolean;
  isDownloading: boolean;
}

export interface SidebarEngineState {
  status: 'ready' | 'loading' | 'error';
  headline: string;
  subline: string;
}

export function deriveFinishedScoringFromTree(
  tree: GameTree19,
  deadStoneCoords?: readonly string[],
): ActiveScoringState | null {
  const re = (tree.info.RE ?? '').trim();
  if (!re && !tree.isOver()) return null;

  const locale = getActiveLocale();
  if (/^([BW])\+R(?:esign)?$/i.test(re)) {
    const isBlack = re.toUpperCase().startsWith('B');
    const resultCode = isBlack ? 'B+R' : 'W+R';
    return {
      mode: 'finished',
      overlayVisible: false,
      headlineZh: formatGameResultForLocale({ resultCode }, locale),
      winner: isBlack ? BLACK : WHITE,
      resultCode,
      resultMarginAbs: null,
      deadStones: new Set<number>(),
      score: null,
    };
  }

  const scoreNode = tree.mainLine(tree.root).at(-1) ?? tree.current;
  const deadSet = new Set<number>();
  if (deadStoneCoords && deadStoneCoords.length > 0) {
    for (const coord of deadStoneCoords) {
      const p = coordToPt(coord);
      if (p !== null && p !== PASS && scoreNode.board.color[p] !== EMPTY) {
        deadSet.add(p);
      }
    }
  }
  const sc = tree.scoreByRuleset(deadSet, scoreNode, locale);

  let parsedWinner: StoneNumColor | 0 | null = null;
  let parsedMarginAbs: number | null = null;
  let parsedResultCode: string | null = null;
  if (re === '0' || /^draw$/i.test(re)) {
    parsedWinner = 0;
    parsedMarginAbs = 0;
    parsedResultCode = '0';
  } else {
    const m = /^([BW])\+([0-9]+(?:\.[0-9]+)?)$/i.exec(re);
    if (m) {
      const isBlack = m[1]!.toUpperCase() === 'B';
      parsedWinner = isBlack ? BLACK : WHITE;
      parsedMarginAbs = Number(m[2]);
      parsedResultCode = `${isBlack ? 'B' : 'W'}+${m[2]}`;
    }
  }

  if (parsedResultCode !== null && parsedWinner !== null && parsedMarginAbs !== null) {
    const headlineZh = formatGameResultForLocale({ resultCode: parsedResultCode }, locale);
    const reSignedMargin =
      parsedWinner === 0 ? 0 : parsedWinner === BLACK ? parsedMarginAbs : -parsedMarginAbs;
    const matchesRe = Math.abs(sc.margin - reSignedMargin) < 0.05;
    if (matchesRe) {
      return {
        mode: 'finished',
        overlayVisible: false,
        headlineZh,
        winner: parsedWinner,
        resultCode: parsedResultCode,
        resultMarginAbs: parsedMarginAbs,
        deadStones: deadSet,
        score: { ...sc, winner: parsedWinner, deadCount: deadSet.size },
      };
    }
    return {
      mode: 'finished',
      overlayVisible: false,
      headlineZh,
      winner: parsedWinner,
      resultCode: parsedResultCode,
      resultMarginAbs: parsedMarginAbs,
      deadStones: new Set<number>(),
      score: null,
    };
  }

  return {
    mode: 'finished',
    overlayVisible: false,
    headlineZh: sc.resultZh,
    winner: sc.winner,
    resultCode: sc.resultCode,
    resultMarginAbs: Math.abs(sc.margin),
    deadStones: deadSet,
    score: { ...sc, deadCount: deadSet.size },
  };
}

export function goToMainLineMove(tree: GameTree19, moveNum: number | null | undefined): void {
  const line = tree.mainLine(tree.root);
  if (line.length === 0) return;
  if (typeof moveNum === 'number' && Number.isFinite(moveNum)) {
    const idx = Math.max(0, Math.min(line.length - 1, Math.floor(moveNum)));
    tree.goTo(line[idx]!);
  } else {
    tree.goTo(line[line.length - 1]!);
  }
}

export function hydrateTreeFromLocal(
  gameId: string,
  moveNum: number | null,
  drillMistake: MistakeDrillItem | null,
): {
  tree: GameTree19;
  playerColor: PlayerColor;
  opponentMode: OpponentMode;
  hydrated: boolean;
  sgf?: string;
  cursorDepth?: number;
  deadStoneCoords?: string[];
} {
  const snap = loadLocalGameSnapshot(gameId);
  if (snap?.sgf) {
    try {
      const loaded = GameTree19.fromSGF(snap.sgf);
      if (drillMistake) {
        goToMainLineMove(loaded, Math.max(0, drillMistake.moveNum - 1));
      } else if (moveNum !== null) {
        goToMainLineMove(loaded, moveNum);
      } else if (!snap.studyMode && typeof snap.cursorDepth === 'number') {
        goToMainLineMove(loaded, snap.cursorDepth);
      } else {
        goToMainLineMove(loaded, null);
      }
      const opponentMode: OpponentMode = snap.opponentMode === 'human' ? 'human' : 'ai';
      return {
        tree: loaded,
        playerColor: snap.playerColor,
        opponentMode,
        hydrated: true,
        sgf: snap.sgf,
        cursorDepth: loaded.current.depth,
        ...(snap.deadStoneCoords !== undefined ? { deadStoneCoords: snap.deadStoneCoords } : {}),
      };
    } catch {
      // ignore corrupted local snapshot
    }
  }
  const fallbackMode: OpponentMode =
    loadRecentGames().find((g) => g.gameId === gameId)?.opponentMode === 'human' ? 'human' : 'ai';
  return {
    tree: new GameTree19({ komi: 7.5 }),
    playerColor: 'black',
    opponentMode: fallbackMode,
    hydrated: false,
  };
}

export function splitProseSectionForMove(fullText: string, moveNum: number): string {
  const targetRe = new RegExp(`第\\s*${moveNum}\\s*手`);
  const startMatch = targetRe.exec(fullText);
  if (!startMatch) return fullText;
  const tail = fullText.slice(startMatch.index);
  const nextMoveRe = /第\s*(\d{1,3})\s*手/g;
  let m: RegExpExecArray | null;
  while ((m = nextMoveRe.exec(tail)) !== null) {
    if (m.index > 0 && Number(m[1]) !== moveNum) {
      return tail.slice(0, m.index);
    }
  }
  return tail;
}

export function formatEngineBootStatus(
  engineReady: EngineReadyStatus | null,
  engineError: string | null,
  engineProgress: ModelLoadProgress | null,
): EngineBootStatus | null {
  if (engineReady) return null;
  const t = i18n.getFixedT(getActiveLocale());
  if (engineError) {
    return {
      shortLabel: t('engineStatus.blockedShort'),
      detail: t('engineStatus.blockedDetail', { error: engineError }),
      isError: true,
      isDownloading: false,
    };
  }
  if (!engineProgress) {
    return {
      shortLabel: t('engineStatus.preparingShort'),
      detail: t('engineStatus.preparingDetail'),
      isError: false,
      isDownloading: false,
    };
  }
  const isHuman = engineProgress.modelKey.includes('human');
  const shortNet = t(isHuman ? 'engineStatus.netHumanShort' : 'engineStatus.netMainShort');
  const netLabel = t(isHuman ? 'engineStatus.netHumanFull' : 'engineStatus.netMainFull');
  if (engineProgress.phase === 'downloading') {
    const mb = ((engineProgress.loadedBytes ?? 0) / 1048576).toFixed(1);
    const pct = engineProgress.totalBytes
      ? Math.min(
          100,
          Math.round(((engineProgress.loadedBytes ?? 0) / engineProgress.totalBytes) * 100),
        )
      : null;
    const totalMb = engineProgress.totalBytes
      ? ` / ${(engineProgress.totalBytes / 1048576).toFixed(1)} MB`
      : '';
    return {
      shortLabel:
        pct !== null
          ? t('engineStatus.downloadPct', { net: shortNet, pct })
          : t('engineStatus.downloadMb', { net: shortNet, mb }),
      detail: t('engineStatus.downloadDetail', { net: netLabel, mb, total: totalMb }),
      isError: false,
      isDownloading: true,
    };
  }
  if (engineProgress.phase === 'decompressing') {
    return {
      shortLabel: t(
        engineProgress.fromCache
          ? 'engineStatus.loadingCacheShort'
          : 'engineStatus.cachingShort',
        { net: shortNet },
      ),
      detail: t(
        engineProgress.fromCache
          ? 'engineStatus.loadingCacheDetail'
          : 'engineStatus.unpackingDetail',
        { net: netLabel },
      ),
      isError: false,
      isDownloading: false,
    };
  }
  if (engineProgress.phase === 'compiling_gpu') {
    return {
      shortLabel: t('engineStatus.compilingShort'),
      detail: t('engineStatus.compilingDetail'),
      isError: false,
      isDownloading: false,
    };
  }
  return {
    shortLabel: t('engineStatus.preparingShort'),
    detail: t('engineStatus.checkCacheDetail'),
    isError: false,
    isDownloading: false,
  };
}

export function formatSidebarEngineState(
  engineReady: EngineReadyStatus | null,
  engineError: string | null,
  bootStatus: EngineBootStatus | null,
): SidebarEngineState {
  const t = i18n.getFixedT(getActiveLocale());
  if (engineReady) {
    return {
      status: 'ready',
      headline: t('engineStatus.sidebarReadyHeadline'),
      subline: t(
        engineReady.humanModelName
          ? 'engineStatus.sidebarReadyHumanSub'
          : 'engineStatus.sidebarReadyStdSub',
      ),
    };
  }
  if (engineError) {
    return {
      status: 'error',
      headline: t('engineStatus.sidebarBlockedHeadline'),
      subline: t('engineStatus.sidebarBlockedSub'),
    };
  }
  return {
    status: 'loading',
    headline: bootStatus?.shortLabel ?? t('engineStatus.sidebarLoadingHeadline'),
    subline: t('engineStatus.sidebarLoadingSub'),
  };
}

export function downloadSgfString(sgf: string, filenameSuffix: string): void {
  const blob = new Blob([sgf], { type: 'application/x-go-sgf;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `go-coach-${filenameSuffix}.sgf`;
  a.click();
  URL.revokeObjectURL(url);
}

export function formatGameRuleSummary(
  handicap?: number,
  komi?: number,
  ruleset?: GoRuleset,
): string {
  return formatGameRuleSummaryForLocale({ handicap, komi, ruleset }, getActiveLocale());
}

/** 去除旧版缓存结果文案中冗余的「（中国规则贴 X 目）」后缀，避免与旁边的贴目规则重复展示 */
export function formatCompactResultZh(resultZh: string): string {
  return resultZh.replace(/\s*[（(]中国规则贴\s*[-+]?(?:\d+(?:\.\d*)?|\.\d+)\s*目[）)]\s*$/, '').trim();
}
