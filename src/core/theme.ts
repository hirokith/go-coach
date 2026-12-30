export type GoThemeMode = 'night' | 'day';
export type BoardPerspective = 'pedestal' | 'tilt';

const THEME_STORAGE_KEY = 'go-coach:theme';
const PERSPECTIVE_STORAGE_KEY = 'go-coach:board-perspective';
const MOVE_NUMBERS_STORAGE_KEY = 'go-coach:show-move-numbers';

const THEME_COLOR_META: Record<GoThemeMode, string> = {
  night: '#07080b',
  day: '#f3efe8',
};

export function loadThemeMode(): GoThemeMode {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    return raw === 'day' ? 'day' : 'night';
  } catch {
    return 'night';
  }
}

export function saveThemeMode(mode: GoThemeMode): void {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, mode);
  } catch {
    // ignore storage errors
  }
}

export function applyThemeToDocument(mode: GoThemeMode): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = mode;
  document.documentElement.style.colorScheme = mode === 'night' ? 'dark' : 'light';
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta) {
    meta.content = THEME_COLOR_META[mode];
  }
}

export function loadBoardPerspective(): BoardPerspective {
  try {
    const raw = localStorage.getItem(PERSPECTIVE_STORAGE_KEY);
    return raw === 'tilt' ? 'tilt' : 'pedestal';
  } catch {
    return 'pedestal';
  }
}

export function saveBoardPerspective(perspective: BoardPerspective): void {
  try {
    localStorage.setItem(PERSPECTIVE_STORAGE_KEY, perspective);
  } catch {
    // ignore storage errors
  }
}

export function loadShowMoveNumbers(): boolean {
  try {
    return localStorage.getItem(MOVE_NUMBERS_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveShowMoveNumbers(show: boolean): void {
  try {
    localStorage.setItem(MOVE_NUMBERS_STORAGE_KEY, show ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}
