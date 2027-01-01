import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isQuotaExceededError,
  listStorageKeys,
  readStorageJson,
  readStorageString,
  readVersionedStorage,
  readVersionedStorageWithMeta,
  removeStorageKey,
  STORAGE_KEYS,
  subscribeStorageChanges,
  subscribeStorageKey,
  subscribeStoragePrefix,
  writeInlineVersionedStorage,
  writeStorageJson,
  writeStorageJsonResult,
  writeStorageString,
  writeStorageStringResult,
  writeVersionedStorage,
  writeVersionedStorageResult,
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

  it('支持 { v, data } 信封、内联版本与旧版无版本迁移且损坏不删原键', () => {
    const migrate = (raw: unknown, fromVersion: number) => {
      if (fromVersion === 0 && Array.isArray(raw)) {
        return { items: raw.map(String) };
      }
      if (raw && typeof raw === 'object' && Array.isArray((raw as { items?: unknown }).items)) {
        return { items: (raw as { items: unknown[] }).items.map(String) };
      }
      return null;
    };

    // 缺失键
    expect(readVersionedStorageWithMeta('k:missing', 2, migrate, { items: [] })).toEqual({
      value: { items: [] },
      source: 'missing',
      fromVersion: null,
      rawValid: true,
    });

    // 旧版无信封数据
    backing.set('k:ver', JSON.stringify(['a', 'b']));
    expect(readVersionedStorageWithMeta('k:ver', 2, migrate, { items: [] })).toEqual({
      value: { items: ['a', 'b'] },
      source: 'migrated',
      fromVersion: 0,
      rawValid: true,
    });

    // 写入新版信封
    expect(writeVersionedStorage('k:ver', 2, { items: ['x'] })).toBe(true);
    expect(JSON.parse(backing.get('k:ver')!)).toEqual({ v: 2, data: { items: ['x'] } });
    expect(readVersionedStorageWithMeta('k:ver', 2, migrate, { items: [] })).toEqual({
      value: { items: ['x'] },
      source: 'current',
      fromVersion: 2,
      rawValid: true,
    });

    // 内联版本读写
    expect(writeInlineVersionedStorage('k:inline', 1, { items: ['i1'] })).toEqual({ ok: true });
    expect(JSON.parse(backing.get('k:inline')!)).toEqual({ items: ['i1'], v: 1 });
    expect(readVersionedStorageWithMeta('k:inline', 2, migrate, { items: [] })).toEqual({
      value: { items: ['i1'] },
      source: 'migrated',
      fromVersion: 1,
      rawValid: true,
    });

    // 未来版本兼容读取（由 migrate 决定）
    backing.set('k:future', JSON.stringify({ v: 99, data: { items: ['f1'] } }));
    expect(readVersionedStorageWithMeta('k:future', 2, migrate, { items: [] })).toEqual({
      value: { items: ['f1'] },
      source: 'migrated',
      fromVersion: 99,
      rawValid: true,
    });

    // 非法 v 字段按 v0 处理
    backing.set('k:badv', JSON.stringify({ v: 'not-a-number', items: ['b1'] }));
    expect(readVersionedStorageWithMeta('k:badv', 2, migrate, { items: [] })).toEqual({
      value: { items: ['b1'] },
      source: 'migrated',
      fromVersion: 0,
      rawValid: true,
    });

    // 损坏 JSON 回退且保留原键
    backing.set('k:broken', '{not-json');
    expect(readVersionedStorageWithMeta('k:broken', 2, migrate, { items: ['fb'] })).toEqual({
      value: { items: ['fb'] },
      source: 'fallback',
      fromVersion: null,
      rawValid: false,
    });
    expect(backing.get('k:broken')).toBe('{not-json');

    // 迁移函数抛错时安全回退且保留原键
    backing.set('k:throw', JSON.stringify({ v: 2, data: { items: ['t'] } }));
    expect(
      readVersionedStorage(
        'k:throw',
        2,
        () => {
          throw new Error('migrate boom');
        },
        { items: ['safe'] },
      ),
    ).toEqual({ items: ['safe'] });
    expect(backing.get('k:throw')).toBe(JSON.stringify({ v: 2, data: { items: ['t'] } }));
  });

  it('正确分类配额不足、不可用与序列化失败等写入错误', () => {
    expect(isQuotaExceededError({ name: 'QuotaExceededError' })).toBe(true);
    expect(isQuotaExceededError({ name: 'NS_ERROR_DOM_QUOTA_REACHED' })).toBe(true);
    expect(isQuotaExceededError({ code: 22 })).toBe(true);
    expect(isQuotaExceededError({ code: 1014 })).toBe(true);
    expect(isQuotaExceededError(new Error('Storage quota reached'))).toBe(true);
    expect(isQuotaExceededError(new Error('network error'))).toBe(false);
    expect(isQuotaExceededError(null)).toBe(false);

    // 循环引用序列化失败
    const cyclic: { self?: unknown } = {};
    cyclic.self = cyclic;
    expect(writeStorageJsonResult('k:cyclic', cyclic)).toEqual({
      ok: false,
      errorKind: 'serialization',
    });
    expect(writeStorageJsonResult('k:undef', undefined)).toEqual({
      ok: false,
      errorKind: 'serialization',
    });

    // 配额不足
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: () => null,
      setItem: () => {
        const err = new Error('quota exceeded');
        err.name = 'QuotaExceededError';
        throw err;
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    };
    expect(writeStorageStringResult('k', 'v')).toEqual({ ok: false, errorKind: 'quota_exceeded' });
    expect(writeVersionedStorageResult('k', 1, { a: 1 })).toEqual({
      ok: false,
      errorKind: 'quota_exceeded',
    });
    expect(writeStorageString('k', 'v')).toBe(false);
    expect(writeStorageJson('k', { a: 1 })).toBe(false);
    expect(() => removeStorageKey('k')).not.toThrow();

    // localStorage 不可用
    (globalThis as { localStorage?: unknown }).localStorage = undefined;
    expect(writeStorageStringResult('k', 'v')).toEqual({ ok: false, errorKind: 'unavailable' });
    expect(readStorageString('k', 'safe')).toBe('safe');
    expect(listStorageKeys()).toEqual([]);
  });

  it('listStorageKeys 安全枚举前缀键并兼容精简 mock 与抛错保护', () => {
    backing.set('go-coach:sgf-v1:g_1', '{}');
    backing.set('go-coach:sgf-v1:g_2', '{}');
    backing.set('go-coach:other', '1');
    expect(listStorageKeys('go-coach:sgf-v1:').sort()).toEqual([
      'go-coach:sgf-v1:g_1',
      'go-coach:sgf-v1:g_2',
    ]);
    expect(listStorageKeys()).toHaveLength(3);

    // 精简 mock（无 length / key）
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    };
    expect(listStorageKeys('go-coach:sgf-v1:')).toEqual([]);

    // key() 抛错时返回空数组
    (globalThis as { localStorage?: unknown }).localStorage = {
      length: 2,
      key: () => {
        throw new Error('access denied');
      },
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    };
    expect(listStorageKeys('go-coach:sgf-v1:')).toEqual([]);
  });

  it('订阅机制支持跨标签页 storage 事件、includeLocal 同标签通知、前缀与 clear', () => {
    const emit = (ev: Partial<StorageEvent>) => {
      for (const cb of listeners.get('storage') ?? []) cb(ev as StorageEvent);
    };

    const keySeen: Array<string | null> = [];
    const unsubKey = subscribeStorageKey(STORAGE_KEYS.theme, (val) => keySeen.push(val));

    // 默认不接收同标签写入
    writeStorageString(STORAGE_KEYS.theme, 'day');
    expect(keySeen).toEqual([]);

    emit({ key: 'other', newValue: '1' });
    emit({ key: STORAGE_KEYS.theme, newValue: 'day' });
    emit({ key: null, newValue: null }); // clear
    unsubKey();
    emit({ key: STORAGE_KEYS.theme, newValue: 'night' });
    expect(keySeen).toEqual(['day', 'day']);

    // includeLocal + 订阅异常隔离
    const localEvents: Array<{ key: string | null; newValue: string | null; source: string }> = [];
    const unsubThrow = subscribeStorageChanges(
      () => {
        throw new Error('subscriber crash');
      },
      { includeLocal: true },
    );
    const unsubPrefix = subscribeStoragePrefix(
      STORAGE_KEYS.gameSgfPrefix,
      (ev) => localEvents.push(ev),
      { includeLocal: true },
    );
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    writeStorageString(`${STORAGE_KEYS.gameSgfPrefix}g_1`, '{"sgf":"(;GM[1])"}');
    writeStorageString('other:key', 'skip');
    removeStorageKey(`${STORAGE_KEYS.gameSgfPrefix}g_1`);
    emit({ key: `${STORAGE_KEYS.gameSgfPrefix}g_2`, newValue: '{}' });
    emit({ key: null, newValue: null });
    unsubThrow();
    unsubPrefix();
    writeStorageString(`${STORAGE_KEYS.gameSgfPrefix}g_3`, '{}');
    warnSpy.mockRestore();

    expect(localEvents).toEqual([
      { key: `${STORAGE_KEYS.gameSgfPrefix}g_1`, newValue: '{"sgf":"(;GM[1])"}', source: 'local' },
      { key: `${STORAGE_KEYS.gameSgfPrefix}g_1`, newValue: null, source: 'local' },
      { key: `${STORAGE_KEYS.gameSgfPrefix}g_2`, newValue: '{}', source: 'storage' },
      { key: null, newValue: null, source: 'storage' },
    ]);
  });
});
