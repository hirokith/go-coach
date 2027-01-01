/**
 * 统一的浏览器 localStorage 底座：键名登记、安全读写、版本化信封迁移与跨标签页订阅
 */
export const STORAGE_KEYS = {
  lastGameId: 'go-coach:game-id',
  recentGames: 'go-coach:recent-games-v1',
  gameSgfPrefix: 'go-coach:sgf-v1:',
  playerProfile: 'go-coach:player-profile-v1',
  mistakeBook: 'go-coach:mistake-book-v1',
  mistakeBookPurgedV2: 'go-coach:mistake-book-purged-v2',
  passcode: 'go-coach:passcode',
  theme: 'go-coach:theme',
  sound: 'go-coach:sound-fx',
  perspective: 'go-coach:board-perspective',
  moveNumbers: 'go-coach:show-move-numbers',
  locale: 'go-coach:locale',
  localeUpdatedAt: 'go-coach:locale-updated-at',
  defaultRuleset: 'go-coach:default-ruleset',
  playGuidanceMode: 'go-coach:play-guidance-mode',
  authPromptDismissed: 'go-coach:auth-prompt-dismissed-v1',
  localDataOwner: 'go-coach:local-data-owner-v1',
} as const;

export type StorageKey = (typeof STORAGE_KEYS)[keyof typeof STORAGE_KEYS];

function getStorage(): Storage | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage;
  } catch {
    return null;
  }
}

export function readStorageString(key: string, fallback = ''): string {
  const store = getStorage();
  if (!store) return fallback;
  try {
    return store.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

export function writeStorageString(key: string, value: string): boolean {
  const store = getStorage();
  if (!store) return false;
  try {
    store.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function removeStorageKey(key: string): void {
  const store = getStorage();
  if (!store) return;
  try {
    store.removeItem(key);
  } catch {
    // ignore
  }
}

export function readStorageJson<T>(
  key: string,
  isValid: (value: unknown) => value is T,
  fallback: T,
): T {
  const raw = readStorageString(key, '');
  if (!raw) return fallback;
  try {
    const parsed: unknown = JSON.parse(raw);
    return isValid(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

export function writeStorageJson(key: string, value: unknown): boolean {
  try {
    return writeStorageString(key, JSON.stringify(value));
  } catch {
    return false;
  }
}

export interface VersionedEnvelope<T> {
  v: number;
  data: T;
}

export function readVersionedStorage<T>(
  key: string,
  version: number,
  migrate: (raw: unknown, fromVersion: number) => T | null,
  fallback: T,
): T {
  const raw = readStorageString(key, '');
  if (!raw) return fallback;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed) &&
      'v' in parsed &&
      'data' in parsed &&
      typeof (parsed as { v: unknown }).v === 'number'
    ) {
      const env = parsed as VersionedEnvelope<unknown>;
      if (env.v === version) {
        const current = migrate(env.data, version);
        return current !== null ? current : fallback;
      }
      const upgraded = migrate(env.data, env.v);
      return upgraded !== null ? upgraded : fallback;
    }
    const migrated = migrate(parsed, 0);
    return migrated !== null ? migrated : fallback;
  } catch {
    return fallback;
  }
}

export function writeVersionedStorage<T>(key: string, version: number, data: T): boolean {
  const envelope: VersionedEnvelope<T> = { v: version, data };
  return writeStorageJson(key, envelope);
}

export function subscribeStorageKey(
  key: string,
  onChange: (newValue: string | null) => void,
): () => void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
    return () => {};
  }
  const handler = (ev: StorageEvent) => {
    if (ev.key === key || ev.key === null) {
      onChange(ev.key === null ? readStorageString(key, '') || null : ev.newValue);
    }
  };
  window.addEventListener('storage', handler);
  return () => {
    window.removeEventListener('storage', handler);
  };
}
