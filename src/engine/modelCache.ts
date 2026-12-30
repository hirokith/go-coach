/**
 * KataGo 模型权重三层持久化缓存（专为 Safari / iPad WebKit 与 Chromium 调优）
 *
 * 1. 存储压缩态 `.bin.gz` / `.f16.bin.gz`（~48-92 MB，比解压后的 ~220 MB 节省一半以上配额与写入耗时）；
 * 2. 第一层 OPFS：在 Web Worker 中优先使用 `createSyncAccessHandle()`（兼容 Safari / iPadOS Safari），主线程回退 `createWritable()`；
 * 3. 第二层 Cache Storage API (`caches.open`)：零结构化克隆开销，原生支持大体积二进制流持久化；
 * 4. 第三层 分片 IndexedDB（8 MB/片 + 监听 `onabort`）：彻底规避 WebKit 单条超大 ArrayBuffer 事务静默中断。
 */
import pako from 'pako';

export const MAIN_B18_CACHE_KEY = 'kata1-b18c384nbt-v1';
export const HUMAN_B18_CACHE_KEY = 'b18c384nbt-humanv0-v1';

function resolveModelBaseOrigin(): string {
  const explicitBase = (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    ?.VITE_WORKER_ORIGIN;
  if (explicitBase) return explicitBase.replace(/\/+$/, '');
  if (typeof self !== 'undefined' && 'location' in self && self.location.port === '5173') {
    return `${self.location.protocol}//${self.location.hostname}:8787`;
  }
  return '';
}

const MODEL_ORIGIN = resolveModelBaseOrigin();

export const DEFAULT_MAIN_MODEL_URLS = [
  `${MODEL_ORIGIN}/r2-models/kata1-b18c384nbt.f16.bin.gz`,
];

export const DEFAULT_HUMAN_MODEL_URLS = [
  `${MODEL_ORIGIN}/r2-models/b18c384nbt-humanv0.f16.bin.gz`,
];

export interface ModelLoadProgress {
  modelKey: string;
  phase: 'checking_cache' | 'downloading' | 'decompressing' | 'compiling_gpu' | 'ready';
  loadedBytes?: number;
  totalBytes?: number;
  fromCache?: boolean;
}

interface SyncAccessHandleLike {
  getSize(): number;
  read(buffer: Uint8Array, options?: { at?: number }): number;
  write(buffer: Uint8Array, options?: { at?: number }): number;
  truncate(newSize: number): void;
  flush(): void;
  close(): void;
}

type FileHandleWithSync = FileSystemFileHandle & {
  createSyncAccessHandle?: () => Promise<SyncAccessHandleLike>;
  createWritable?: () => Promise<FileSystemWritableFileStream>;
};

const CACHE_API_NAME = 'go-coach-models-cache-v1';
const IDB_NAME = 'go-coach-models-db-v2';
const IDB_STORE = 'weight_chunks';
const IDB_CHUNK_BYTES = 8 * 1024 * 1024; // 8 MB 分片，防止 Safari 单键值超限 abort

async function readFileHandleBytes(fileHandle: FileHandleWithSync): Promise<Uint8Array | null> {
  try {
    const file = await fileHandle.getFile();
    if (file.size >= 1024) {
      return new Uint8Array(await file.arrayBuffer());
    }
  } catch {
    // fallback to sync handle below
  }

  if (typeof fileHandle.createSyncAccessHandle === 'function') {
    let syncHandle: SyncAccessHandleLike | null = null;
    try {
      syncHandle = await fileHandle.createSyncAccessHandle();
      const size = syncHandle.getSize();
      if (size < 1024) return null;
      const out = new Uint8Array(size);
      syncHandle.read(out, { at: 0 });
      return out;
    } catch {
      return null;
    } finally {
      try {
        syncHandle?.close();
      } catch {
        // ignore
      }
    }
  }
  return null;
}

async function readFromOpfs(key: string): Promise<Uint8Array | null> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) return null;
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('katago-models', { create: false });
    // 优先读取压缩态 .bin.gz，同时兼容旧版 .bin
    for (const filename of [`${key}.bin.gz`, `${key}.bin`]) {
      try {
        const fh = (await dir.getFileHandle(filename, { create: false })) as FileHandleWithSync;
        const bytes = await readFileHandleBytes(fh);
        if (bytes && bytes.byteLength >= 1024) return bytes;
      } catch {
        // try next filename
      }
    }
    return null;
  } catch {
    return null;
  }
}

async function writeToOpfs(key: string, data: Uint8Array): Promise<boolean> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) return false;
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('katago-models', { create: true });
    const fh = (await dir.getFileHandle(`${key}.bin.gz`, { create: true })) as FileHandleWithSync;

    // Web Worker 环境优先走 createSyncAccessHandle（Safari / iPadOS 原生支持且速度最快）
    if (typeof fh.createSyncAccessHandle === 'function') {
      let syncHandle: SyncAccessHandleLike | null = null;
      let complete = false;
      try {
        syncHandle = await fh.createSyncAccessHandle();
        syncHandle.truncate(0);
        let offset = 0;
        while (offset < data.byteLength) {
          const slice = data.subarray(offset, Math.min(data.byteLength, offset + IDB_CHUNK_BYTES));
          const written = syncHandle.write(slice, { at: offset });
          if (written <= 0) break;
          offset += written;
        }
        syncHandle.flush();
        complete = offset === data.byteLength;
        return complete;
      } finally {
        try {
          syncHandle?.close();
        } catch {
          // ignore
        }
        if (!complete) {
          await dir.removeEntry(`${key}.bin.gz`).catch(() => {});
        }
      }
    }

    if (typeof fh.createWritable === 'function') {
      let complete = false;
      try {
        const writable = await fh.createWritable();
        await writable.write(
          data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer,
        );
        await writable.close();
        complete = true;
        return true;
      } finally {
        if (!complete) {
          await dir.removeEntry(`${key}.bin.gz`).catch(() => {});
        }
      }
    }

    return false;
  } catch {
    return false;
  }
}

function cacheRequestUrl(key: string): string {
  return `https://go-coach.local/__model_cache__/${encodeURIComponent(key)}.bin.gz`;
}

async function readFromCacheApi(key: string): Promise<Uint8Array | null> {
  try {
    if (typeof caches === 'undefined') return null;
    const cache = await caches.open(CACHE_API_NAME);
    const hit = await cache.match(cacheRequestUrl(key));
    if (!hit) return null;
    const buf = new Uint8Array(await hit.arrayBuffer());
    return buf.byteLength >= 1024 ? buf : null;
  } catch {
    return null;
  }
}

async function writeToCacheApi(key: string, data: Uint8Array): Promise<boolean> {
  try {
    if (typeof caches === 'undefined') return false;
    const cache = await caches.open(CACHE_API_NAME);
    const copy = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
    await cache.put(
      cacheRequestUrl(key),
      new Response(copy, {
        headers: {
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(data.byteLength),
        },
      }),
    );
    return true;
  } catch {
    return false;
  }
}

function openModelsIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB 打开失败'));
  });
}

async function readFromChunkedIdb(key: string): Promise<Uint8Array | null> {
  try {
    const db = await openModelsIdb();
    const meta = await new Promise<{ totalBytes: number; chunks: number } | null>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(`${key}:meta`);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => resolve(null);
    });
    if (!meta || meta.totalBytes < 1024 || meta.chunks < 1) return null;

    const merged = new Uint8Array(meta.totalBytes);
    let offset = 0;
    for (let i = 0; i < meta.chunks; i++) {
      const chunk = await new Promise<Uint8Array | null>((resolve) => {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).get(`${key}:part:${i}`);
        req.onsuccess = () => {
          const r = req.result;
          if (r instanceof Uint8Array) resolve(r);
          else if (r instanceof ArrayBuffer) resolve(new Uint8Array(r));
          else resolve(null);
        };
        req.onerror = () => resolve(null);
      });
      if (!chunk) return null;
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return offset === meta.totalBytes ? merged : null;
  } catch {
    return null;
  }
}

async function writeToChunkedIdb(key: string, data: Uint8Array): Promise<boolean> {
  try {
    const db = await openModelsIdb();
    const chunks = Math.ceil(data.byteLength / IDB_CHUNK_BYTES);
    for (let i = 0; i < chunks; i++) {
      const slice = data.slice(i * IDB_CHUNK_BYTES, Math.min(data.byteLength, (i + 1) * IDB_CHUNK_BYTES));
      const ok = await new Promise<boolean>((resolve) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(slice, `${key}:part:${i}`);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      });
      if (!ok) return false;
    }

    return await new Promise<boolean>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put({ totalBytes: data.byteLength, chunks }, `${key}:meta`);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    });
  } catch {
    return false;
  }
}

export function maybeGunzipWeights(bytes: Uint8Array): Uint8Array {
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    return pako.ungzip(bytes);
  }
  return bytes;
}

async function persistModelRawBytes(key: string, rawBytes: Uint8Array): Promise<void> {
  // 请求浏览器授予持久化存储豁免，避免空间紧张时自动清理
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      void navigator.storage.persist();
    }
  } catch {
    // ignore
  }

  const savedOpfs = await writeToOpfs(key, rawBytes);
  const savedCache = await writeToCacheApi(key, rawBytes);
  if (!savedOpfs && !savedCache) {
    await writeToChunkedIdb(key, rawBytes);
  }
}

async function readPersistedModelRawBytes(key: string): Promise<Uint8Array | null> {
  return (
    (await readFromOpfs(key)) ??
    (await readFromCacheApi(key)) ??
    (await readFromChunkedIdb(key))
  );
}

export async function hasCachedModel(key: string): Promise<boolean> {
  const hit = await readPersistedModelRawBytes(key);
  return hit !== null && hit.byteLength >= 4096;
}

export async function saveCustomModelToCache(key: string, rawBytes: Uint8Array): Promise<Uint8Array> {
  const unpacked = maybeGunzipWeights(rawBytes);
  // 若传入未压缩 .bin，压缩后再持久化以节省超过 50% 本地配额
  const toStore =
    rawBytes.length >= 2 && rawBytes[0] === 0x1f && rawBytes[1] === 0x8b
      ? rawBytes
      : pako.gzip(unpacked);
  await persistModelRawBytes(key, toStore);
  return unpacked;
}

export async function evictPersistedModel(key: string): Promise<void> {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.getDirectory) {
      const root = await navigator.storage.getDirectory();
      const dir = await root.getDirectoryHandle('katago-models', { create: false });
      await dir.removeEntry(`${key}.bin.gz`).catch(() => {});
      await dir.removeEntry(`${key}.bin`).catch(() => {});
    }
  } catch {
    // ignore
  }
  try {
    if (typeof caches !== 'undefined') {
      const cache = await caches.open(CACHE_API_NAME);
      await cache.delete(cacheRequestUrl(key)).catch(() => {});
    }
  } catch {
    // ignore
  }
  try {
    const db = await openModelsIdb();
    const meta = await new Promise<{ totalBytes: number; chunks: number } | null>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(`${key}:meta`);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => resolve(null);
    });
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.delete(`${key}:meta`);
      const chunks = meta?.chunks ?? 0;
      for (let i = 0; i < chunks; i++) {
        store.delete(`${key}:part:${i}`);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
  } catch {
    // ignore
  }
}

export async function clearCachedModels(): Promise<void> {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.getDirectory) {
      const root = await navigator.storage.getDirectory();
      await root.removeEntry('katago-models', { recursive: true });
    }
  } catch {
    // ignore
  }
  try {
    if (typeof caches !== 'undefined') {
      await Promise.all([
        caches.delete(CACHE_API_NAME),
        caches.delete('transformers-cache'),
        caches.delete('kokoro-voices'),
      ]);
    }
  } catch {
    // ignore
  }
  for (const dbName of [IDB_NAME, 'go-coach-models-db']) {
    try {
      await new Promise<void>((resolve) => {
        const req = indexedDB.deleteDatabase(dbName);
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
        req.onblocked = () => resolve();
      });
    } catch {
      // ignore
    }
  }
}

async function fetchStreamWithProgress(
  url: string,
  onBytes: (loaded: number, total: number) => void,
): Promise<Uint8Array> {
  const res = await fetch(url, { cache: 'force-cache' });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} (${url})`);
  }
  const contentType = res.headers.get('content-type') ?? '';
  if (contentType.includes('text/html')) {
    throw new Error(`模型地址返回了 HTML 而非二进制权重 (${url})`);
  }
  const total = Number(res.headers.get('content-length') ?? 0);
  if (!res.body) {
    const buf = new Uint8Array(await res.arrayBuffer());
    onBytes(buf.byteLength, buf.byteLength);
    return buf;
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      loaded += value.byteLength;
      onBytes(loaded, total);
    }
  }

  const merged = new Uint8Array(loaded);
  let at = 0;
  for (const c of chunks) {
    merged.set(c, at);
    at += c.byteLength;
  }
  return merged;
}

export async function loadOrDownloadModelBytes(
  key: string,
  candidateUrls: string[],
  onProgress?: (p: ModelLoadProgress) => void,
): Promise<Uint8Array> {
  onProgress?.({ modelKey: key, phase: 'checking_cache' });
  const cachedRaw = await readPersistedModelRawBytes(key);
  if (cachedRaw) {
    onProgress?.({
      modelKey: key,
      phase: 'decompressing',
      loadedBytes: cachedRaw.byteLength,
      totalBytes: cachedRaw.byteLength,
      fromCache: true,
    });
    try {
      const unpackedCached = maybeGunzipWeights(cachedRaw);
      if (unpackedCached.byteLength >= 4096 && unpackedCached[0] !== 0x3c) {
        return unpackedCached;
      }
    } catch {
      // 缓存分片损坏或截断，清除后重新下载自愈
    }
    await evictPersistedModel(key);
  }

  let lastErr: unknown = null;
  for (const url of candidateUrls) {
    try {
      const raw = await fetchStreamWithProgress(url, (loaded, total) => {
        onProgress?.({
          modelKey: key,
          phase: 'downloading',
          loadedBytes: loaded,
          totalBytes: total,
          fromCache: false,
        });
      });
      onProgress?.({ modelKey: key, phase: 'decompressing', loadedBytes: raw.byteLength });
      const unpacked = maybeGunzipWeights(raw);
      if (unpacked.byteLength < 4096 || unpacked[0] === 0x3c) {
        throw new Error(`下载的文件不是有效的 KataGo 权重 (${url})`);
      }
      // 优先保存原始压缩流（~92 MB），避免 Safari 写入 220 MB 未压缩数据失败
      const compressedToSave =
        raw.length >= 2 && raw[0] === 0x1f && raw[1] === 0x8b ? raw : pako.gzip(unpacked);
      await persistModelRawBytes(key, compressedToSave);
      return unpacked;
    } catch (err) {
      lastErr = err;
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error(`无法加载模型 ${key}`);
}

/**
 * 默认强制启用双网（`kata1-b18c384nbt` 主力推理网 + `b18c384nbt-humanv0` 拟真棋风网），
 * 首次打开由启动门禁完成下载并持久化至本地 OPFS/Cache/IDB 后进入对局。
 */
export function shouldEnableDualNetByDefault(): boolean {
  return true;
}
