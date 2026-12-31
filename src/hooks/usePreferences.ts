/**
 * 用户界面与对弈偏好状态 Hook（主题、音效、棋盘视角、手数、二次确认、气数、访问口令）
 */
import { useCallback, useEffect, useState } from 'react';
import { isSoundEnabled, setSoundEnabled } from '../core/gameSound';
import {
  applyThemeToDocument,
  type BoardPerspective,
  type GoThemeMode,
  loadBoardPerspective,
  loadShowMoveNumbers,
  loadThemeMode,
  saveBoardPerspective,
  saveShowMoveNumbers,
  saveThemeMode,
} from '../core/theme';
import { readStorageString, STORAGE_KEYS, writeStorageString } from '../platform/storage';

export function usePreferences() {
  const [themeMode, setThemeMode] = useState<GoThemeMode>(() => loadThemeMode());
  const [soundEnabled, setSoundEnabledState] = useState<boolean>(() => isSoundEnabled());
  const [boardPerspective, setBoardPerspective] = useState<BoardPerspective>(() =>
    loadBoardPerspective(),
  );
  const [showMoveNumbers, setShowMoveNumbers] = useState<boolean>(() => loadShowMoveNumbers());
  const [confirmTap, setConfirmTap] = useState<boolean>(() => {
    if (typeof navigator === 'undefined') return false;
    return /iPad|Tablet|Touch/i.test(navigator.userAgent) || navigator.maxTouchPoints > 1;
  });
  const [showLiberties, setShowLiberties] = useState(false);
  const [passcode, setPasscode] = useState<string>(() =>
    readStorageString(STORAGE_KEYS.passcode, ''),
  );

  useEffect(() => {
    applyThemeToDocument(themeMode);
  }, [themeMode]);

  const handleToggleTheme = useCallback(() => {
    setThemeMode((prev) => {
      const next: GoThemeMode = prev === 'night' ? 'day' : 'night';
      saveThemeMode(next);
      return next;
    });
  }, []);

  const handleChangeTheme = useCallback((next: GoThemeMode) => {
    saveThemeMode(next);
    setThemeMode(next);
  }, []);

  const handleToggleSound = useCallback(() => {
    setSoundEnabledState((prev) => {
      const next = !prev;
      setSoundEnabled(next);
      return next;
    });
  }, []);

  const handleChangeSound = useCallback((next: boolean) => {
    setSoundEnabled(next);
    setSoundEnabledState(next);
  }, []);

  const handleTogglePerspective = useCallback(() => {
    setBoardPerspective((prev) => {
      const next: BoardPerspective = prev === 'pedestal' ? 'tilt' : 'pedestal';
      saveBoardPerspective(next);
      return next;
    });
  }, []);

  const handleChangePerspective = useCallback((next: BoardPerspective) => {
    saveBoardPerspective(next);
    setBoardPerspective(next);
  }, []);

  const handleToggleMoveNumbers = useCallback(() => {
    setShowMoveNumbers((prev) => {
      saveShowMoveNumbers(!prev);
      return !prev;
    });
  }, []);

  const handleChangeShowMoveNumbers = useCallback((next: boolean) => {
    saveShowMoveNumbers(next);
    setShowMoveNumbers(next);
  }, []);

  const handleChangePasscode = useCallback((val: string) => {
    setPasscode(val);
    writeStorageString(STORAGE_KEYS.passcode, val);
  }, []);

  return {
    themeMode,
    handleToggleTheme,
    handleChangeTheme,
    soundEnabled,
    handleToggleSound,
    handleChangeSound,
    boardPerspective,
    handleTogglePerspective,
    handleChangePerspective,
    showMoveNumbers,
    handleToggleMoveNumbers,
    handleChangeShowMoveNumbers,
    confirmTap,
    setConfirmTap,
    showLiberties,
    setShowLiberties,
    passcode,
    handleChangePasscode,
  };
}
