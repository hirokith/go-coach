/**
 * 工作台浏览器 I/O 与本地棋谱快照读取辅助
 *
 * 将带 DOM / 存储读取副作用的函数从纯领域模块中隔离。
 */
import type { OpponentMode, PlayerColor } from '../../shared/types';
import { loadLocalGameSnapshot, loadRecentGames } from './gameRouter';
import { goToMainLineMove } from './gameSessionHelpers';
import type { MistakeDrillItem } from './mistakeBook';
import { GameTree19 } from './sgf';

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

export function downloadSgfString(sgf: string, filenameSuffix: string): void {
  const blob = new Blob([sgf], { type: 'application/x-go-sgf;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `go-coach-${filenameSuffix}.sgf`;
  a.click();
  URL.revokeObjectURL(url);
}
