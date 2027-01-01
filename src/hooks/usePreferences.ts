/**
 * 用户界面与对弈偏好状态 Hook（主题、音效、棋盘视角、手数、二次确认、气数、访问口令）
 */
import { useCallback, useEffect, useState } from 'react';
import { type AppLocale, getDefaultRulesetForLocale } from '../../shared/i18n';
import { type GoRuleset, isGoRuleset } from '../../shared/rules';
import { isPlayGuidanceMode, type PlayGuidanceMode } from '../../shared/types';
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
import { getActiveLocale, readStoredExplicitLocale, setUserLocale, useAppLocale } from '../i18n';
import { readStorageString, STORAGE_KEYS, writeStorageString } from '../platform/storage';

export function usePreferences() {
  const locale = useAppLocale();
  const [defaultRuleset, setDefaultRulesetState] = useState<GoRuleset>(() => {
    const saved = readStorageString(STORAGE_KEYS.defaultRuleset, '');
    if (isGoRuleset(saved)) return saved;
    return getDefaultRulesetForLocale(getActiveLocale());
  });
  const [playGuidanceMode, setPlayGuidanceModeState] = useState<PlayGuidanceMode>(() => {
    const saved = readStorageString(STORAGE_KEYS.playGuidanceMode, '');
    return isPlayGuidanceMode(saved) ? saved : 'guided';
  });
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

  const handleChangeLocale = useCallback((next: AppLocale) => {
    setUserLocale(next, { persist: true });
    // 若用户从未显式选过默认规则，随界面语言联动默认规则
    const savedRule = readStorageString(STORAGE_KEYS.defaultRuleset, '');
    if (!isGoRuleset(savedRule)) {
      setDefaultRulesetState(getDefaultRulesetForLocale(next));
    }
  }, []);

  const handleChangeDefaultRuleset = useCallback((next: GoRuleset) => {
    writeStorageString(STORAGE_KEYS.defaultRuleset, next);
    setDefaultRulesetState(next);
  }, []);

  const handleChangePlayGuidanceMode = useCallback((next: PlayGuidanceMode) => {
    writeStorageString(STORAGE_KEYS.playGuidanceMode, next);
    setPlayGuidanceModeState(next);
  }, []);

  const hasExplicitLocale = readStoredExplicitLocale() !== null;

  return {
    locale,
    hasExplicitLocale,
    handleChangeLocale,
    defaultRuleset,
    handleChangeDefaultRuleset,
    playGuidanceMode,
    handleChangePlayGuidanceMode,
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
