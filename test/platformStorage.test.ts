import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  readStorageJson,
  readStorageString,
  readVersionedStorage,
  removeStorageKey,
  STORAGE_KEYS,
  subscribeStorageKey,
  writeStorageJson,
  writeStorageString,
  writeVersionedStorage,
} from '../src/platform/storage';

describe('platform/storage 存储底座 (P6)', () => {
  let backing: Map<string, string>;
  let prevLocalStorage: unknown;
  let prevWindow: unknown;
  let listeners: Map<string, Set<(ev: StorageEvent) => void>>;

  beforeEach(() => {
    backing = new Map();
    listeners = new Map();
    prevLocalStorage = (globalThis as { localStorage?: unknown }).localStorage;
    prevWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => backing.get(k) ?? null,
      setItem: (k: string, v: string) => {
        backing.set(k, v);
      },
      removeItem: (k: string) => {
        backing.delete(k);
      },
      key: (i: number) => [...backing.keys()][i] ?? null,
      get length() {
        return backing.size;
      },
    };
    (globalThis as { window?: unknown }).window = {
      addEventListener: (type: string, cb: (ev: StorageEvent) => void) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(cb);
      },
      removeEventListener: (type: string, cb: (ev: StorageEvent) => void) => {
        listeners.get(type)?.delete(cb);
      },
    };
  });

  afterEach(() => {
    (globalThis as { localStorage?: unknown }).localStorage = prevLocalStorage;
    (globalThis as { window?: unknown }).window = prevWindow;
  });

  it('支持字符串与校验型 JSON 读写，遇到损坏 JSON 自动回退', () => {
    expect(readStorageString(STORAGE_KEYS.passcode, 'fallback')).toBe('fallback');
    expect(writeStorageString(STORAGE_KEYS.passcode, 'abc')).toBe(true);
    expect(readStorageString(STORAGE_KEYS.passcode, '')).toBe('abc');
    removeStorageKey(STORAGE_KEYS.passcode);
    expect(readStorageString(STORAGE_KEYS.passcode, '')).toBe('');

    expect(writeStorageJson('k:json', { count: 3 })).toBe(true);
    const isCountObj = (v: unknown): v is { count: number } =>
      Boolean(v && typeof v === 'object' && typeof (v as { count?: unknown }).count === 'number');
    expect(readStorageJson('k:json', isCountObj, { count: 0 })).toEqual({ count: 3 });

    backing.set('k:json', '{broken');
    expect(readStorageJson('k:json', isCountObj, { count: 0 })).toEqual({ count: 0 });
    backing.set('k:json', '{"count":"bad"}');
    expect(readStorageJson('k:json', isCountObj, { count: 0 })).toEqual({ count: 0 });
  });

  it('支持 { v, data } 版本信封读写并平滑迁移旧版无信封数据', () => {
    const migrate = (raw: unknown, fromVersion: number) => {
      if (fromVersion === 0 && Array.isArray(raw)) {
        return { items: raw.map(String) };
      }
      if (raw && typeof raw === 'object' && Array.isArray((raw as { items?: unknown }).items)) {
        return { items: (raw as { items: unknown[] }).items.map(String) };
      }
      return null;
    };

    // 旧版无信封数据
    backing.set('k:ver', JSON.stringify(['a', 'b']));
    expect(readVersionedStorage('k:ver', 2, migrate, { items: [] })).toEqual({
      items: ['a', 'b'],
    });

    // 写入新版信封
    expect(writeVersionedStorage('k:ver', 2, { items: ['x'] })).toBe(true);
    expect(JSON.parse(backing.get('k:ver')!)).toEqual({ v: 2, data: { items: ['x'] } });
    expect(readVersionedStorage('k:ver', 2, migrate, { items: [] })).toEqual({ items: ['x'] });
  });

  it('在 localStorage 抛错（配额满/隐私模式）时安全返回 false/fallback', () => {
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('quota exceeded');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    };
    expect(readStorageString('k', 'safe')).toBe('safe');
    expect(writeStorageString('k', 'v')).toBe(false);
    expect(writeStorageJson('k', { a: 1 })).toBe(false);
    expect(() => removeStorageKey('k')).not.toThrow();
  });

  it('subscribeStorageKey 正确派发匹配键的跨标签页变更并支持退订', () => {
    const seen: Array<string | null> = [];
    const unsubscribe = subscribeStorageKey(STORAGE_KEYS.theme, (val) => seen.push(val));

    const emit = (ev: Partial<StorageEvent>) => {
      for (const cb of listeners.get('storage') ?? []) cb(ev as StorageEvent);
    };
    emit({ key: 'other', newValue: '1' });
    emit({ key: STORAGE_KEYS.theme, newValue: 'day' });
    unsubscribe();
    emit({ key: STORAGE_KEYS.theme, newValue: 'night' });

    expect(seen).toEqual(['day']);
  });
});
