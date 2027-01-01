/**
 * 统一的浏览器 localStorage 底座：键名登记、安全读写、版本化信封/内联迁移、配额错误分类与订阅
 */
export const STORAGE_KEYS = {
  lastGameId: 'go-coach:game-id',
  recentGames: 'go-coach:recent-games-v1',
  gameSgfPrefix: 'go-coach:sgf-v1:',
  gameRepoMeta: 'go-coach:game-repo-meta-v1',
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

export type StorageWriteErrorKind = 'unavailable' | 'quota_exceeded' | 'serialization' | 'unknown';

export interface StorageWriteResult {
  ok: boolean;
  errorKind?: StorageWriteErrorKind;
}

export interface StorageChangeEvent {
  key: string | null;
  newValue: string | null;
  source: 'storage' | 'local';
}

export interface StorageSubscribeOptions {
  includeLocal?: boolean;
}

export type VersionedReadSource = 'missing' | 'current' | 'migrated' | 'fallback';

export interface VersionedReadMeta<T> {
  value: T;
  source: VersionedReadSource;
  fromVersion: number | null;
  rawValid: boolean;
}

const localListeners = new Set<(event: StorageChangeEvent) => void>();

function getStorage(): Storage | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage;
  } catch {
    return null;
  }
}

export function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as { name?: unknown; code?: unknown; message?: unknown };
  if (candidate.name === 'QuotaExceededError' || candidate.name === 'NS_ERROR_DOM_QUOTA_REACHED') {
    return true;
  }
  if (candidate.code === 22 || candidate.code === 1014) {
    return true;
  }
  if (typeof candidate.message === 'string' && /quota/i.test(candidate.message)) {
    return true;
  }
  return false;
}

function emitLocalStorageChange(key: string | null, newValue: string | null): void {
  if (localListeners.size === 0) return;
  const event: StorageChangeEvent = { key, newValue, source: 'local' };
  for (const listener of [...localListeners]) {
    try {
      listener(event);
    } catch {
      // isolate subscriber errors
    }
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

export function writeStorageStringResult(key: string, value: string): StorageWriteResult {
  const store = getStorage();
  if (!store) return { ok: false, errorKind: 'unavailable' };
  try {
    store.setItem(key, value);
    emitLocalStorageChange(key, value);
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      errorKind: isQuotaExceededError(err) ? 'quota_exceeded' : 'unknown',
    };
  }
}

export function writeStorageString(key: string, value: string): boolean {
  return writeStorageStringResult(key, value).ok;
}

export function removeStorageKey(key: string): void {
  const store = getStorage();
  if (!store) return;
  try {
    store.removeItem(key);
    emitLocalStorageChange(key, null);
  } catch {
    // ignore
  }
}

export function listStorageKeys(prefix?: string): string[] {
  const store = getStorage();
  if (!store || typeof store.length !== 'number' || typeof store.key !== 'function') {
    return [];
  }
  try {
    const keys: string[] = [];
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i);
      if (typeof key !== 'string') continue;
      if (prefix && !key.startsWith(prefix)) continue;
      keys.push(key);
    }
    return keys;
  } catch {
    return [];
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

export function writeStorageJsonResult(key: string, value: unknown): StorageWriteResult {
  let serialized: string;
  try {
    const encoded = JSON.stringify(value);
    if (typeof encoded !== 'string') {
      return { ok: false, errorKind: 'serialization' };
    }
    serialized = encoded;
  } catch {
    return { ok: false, errorKind: 'serialization' };
  }
  return writeStorageStringResult(key, serialized);
}

export function writeStorageJson(key: string, value: unknown): boolean {
  return writeStorageJsonResult(key, value).ok;
}

export interface VersionedEnvelope<T> {
  v: number;
  data: T;
}

/**
 * 读取并校验版本化存储，同时兼容：
 * - `{ v, data }` 信封格式（v 为正整数）
 * - `{ v, ...fields }` 内联版本格式（用于需要回退兼容旧版的键）
 * - 无版本旧数据（`fromVersion = 0`）
 * 解析失败或迁移返回 null/抛错时安全回退，绝不删除或覆写原始键。
 */
export function readVersionedStorageWithMeta<T>(
  key: string,
  version: number,
  migrate: (raw: unknown, fromVersion: number) => T | null,
  fallback: T,
): VersionedReadMeta<T> {
  const store = getStorage();
  if (!store) {
    return { value: fallback, source: 'missing', fromVersion: null, rawValid: false };
  }
  let raw: string | null;
  try {
    raw = store.getItem(key);
  } catch {
    return { value: fallback, source: 'fallback', fromVersion: null, rawValid: false };
  }
  if (raw === null || raw === '') {
    return { value: fallback, source: 'missing', fromVersion: null, rawValid: true };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed) &&
      'v' in parsed &&
      typeof (parsed as { v: unknown }).v === 'number' &&
      Number.isInteger((parsed as { v: number }).v) &&
      (parsed as { v: number }).v >= 1
    ) {
      const obj = parsed as Record<string, unknown>;
      const fromVersion = obj.v as number;
      const payload = Object.prototype.hasOwnProperty.call(obj, 'data') ? obj.data : obj;
      const migrated = migrate(payload, fromVersion);
      if (migrated !== null) {
        return {
          value: migrated,
          source: fromVersion === version ? 'current' : 'migrated',
          fromVersion,
          rawValid: true,
        };
      }
      return { value: fallback, source: 'fallback', fromVersion, rawValid: false };
    }
    const migrated = migrate(parsed, 0);
    if (migrated !== null) {
      return { value: migrated, source: 'migrated', fromVersion: 0, rawValid: true };
    }
    return { value: fallback, source: 'fallback', fromVersion: 0, rawValid: false };
  } catch {
    return { value: fallback, source: 'fallback', fromVersion: null, rawValid: false };
  }
}

export function readVersionedStorage<T>(
  key: string,
  version: number,
  migrate: (raw: unknown, fromVersion: number) => T | null,
  fallback: T,
): T {
  return readVersionedStorageWithMeta(key, version, migrate, fallback).value;
}

export function writeVersionedStorageResult<T>(
  key: string,
  version: number,
  data: T,
): StorageWriteResult {
  const envelope: VersionedEnvelope<T> = { v: version, data };
  return writeStorageJsonResult(key, envelope);
}

export function writeVersionedStorage<T>(key: string, version: number, data: T): boolean {
  return writeVersionedStorageResult(key, version, data).ok;
}

/**
 * 写入内联版本对象 `{ ...data, v: version }`，保持顶层字段可直接被旧版本读取（回退兼容且节省配额）。
 */
export function writeInlineVersionedStorage<T extends object>(
  key: string,
  version: number,
  data: T,
): StorageWriteResult {
  return writeStorageJsonResult(key, { ...data, v: version });
}

export function subscribeStorageChanges(
  onChange: (event: StorageChangeEvent) => void,
  options?: StorageSubscribeOptions,
): () => void {
  const includeLocal = Boolean(options?.includeLocal);
  const hasWindowStorage =
    typeof window !== 'undefined' && typeof window.addEventListener === 'function';

  const windowHandler = (ev: StorageEvent) => {
    try {
      onChange({
        key: ev.key,
        newValue: ev.newValue,
        source: 'storage',
      });
    } catch {
      // isolate subscriber errors
    }
  };
  if (hasWindowStorage) {
    window.addEventListener('storage', windowHandler);
  }
  if (includeLocal) {
    localListeners.add(onChange);
  }

  return () => {
    if (hasWindowStorage && typeof window.removeEventListener === 'function') {
      window.removeEventListener('storage', windowHandler);
    }
    if (includeLocal) {
      localListeners.delete(onChange);
    }
  };
}

export function subscribeStoragePrefix(
  prefix: string,
  onChange: (event: StorageChangeEvent) => void,
  options?: StorageSubscribeOptions,
): () => void {
  return subscribeStorageChanges((event) => {
    if (event.key === null || event.key.startsWith(prefix)) {
      onChange(event);
    }
  }, options);
}

export function subscribeStorageKey(
  key: string,
  onChange: (newValue: string | null) => void,
  options?: StorageSubscribeOptions,
): () => void {
  return subscribeStorageChanges((event) => {
    if (event.key === key || event.key === null) {
      onChange(event.key === null ? readStorageString(key, '') || null : event.newValue);
    }
  }, options);
}
