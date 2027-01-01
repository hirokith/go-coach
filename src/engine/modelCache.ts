/**
 * KataGo 模型权重三层持久化缓存、版本清单、完整性校验与离线自愈
 *
 * 1. 存储压缩态 `.bin.gz` / `.f16.bin.gz`（~47-92 MB，比解压后的权重节省一半以上配额与写入耗时）；
 * 2. 第一层 OPFS：在 Web Worker 中优先使用 `createSyncAccessHandle()`（兼容 Safari / iPadOS Safari），主线程回退 `createWritable()`；
 * 3. 第二层 Cache Storage API (`caches.open`)：零结构化克隆开销，原生支持大体积二进制流持久化，清单随响应头 `X-Model-Manifest` 原子保存；
 * 4. 第三层 分片 IndexedDB（8 MB/片 + 监听 `onabort`）：彻底规避 WebKit 单条超大 ArrayBuffer 事务静默中断，清单随 `:meta` 原子保存；
 * 5. 兼容既有无 manifest 的离线 `.bin.gz` 与旧未压缩 `.bin` 缓存，热启动仅做轻量元信息 + 真实 KataGo 头校验，不重复全量哈希或无故重下；
 * 6. 单层损坏（例如 OPFS 4096 字节零数据）优先从完好副本离线自愈并修复损坏层，仅当同一模型各层全坏时单独重下该模型，绝不清空全部缓存。
 */
import pako from 'pako';
import { inspectKataGoModelHeader } from './katagoParser';

export const MAIN_B18_CACHE_KEY = 'kata1-b18c384nbt-v1';
export const HUMAN_B18_CACHE_KEY = 'b18c384nbt-humanv0-v1';
export const MODEL_CACHE_SCHEMA_VERSION = 1;

export type ModelIntegrityAlg = 'sha256' | 'fnv1a64';

export interface ModelIntegritySpec {
  modelVersion: string;
  expectedStoredBytes?: number;
  expectedSha256?: string;
  minUnpackedBytes?: number;
  requireKataGoHeader?: boolean;
}

export interface ModelCacheManifestEntry {
  schemaVersion: number;
  key: string;
  modelVersion: string;
  storedBytes: number;
  unpackedBytes?: number;
  storedFormat?: 'gzip' | 'raw';
  integrityAlg: ModelIntegrityAlg;
  integrityDigest: string;
  source: 'download' | 'custom' | 'legacy_migrated';
  sourceUrl?: string;
  etag?: string;
  verifiedAt: number;
  updatedAt: number;
}

export interface ModelLoadOptions {
  spec?: Partial<ModelIntegritySpec>;
  forceFullVerify?: boolean;
  validateUnpacked?: (unpacked: Uint8Array) => void;
}

export const DEFAULT_MODEL_SPECS: Readonly<Record<string, ModelIntegritySpec>> = {
  [MAIN_B18_CACHE_KEY]: {
    modelVersion: 'kata1-b18c384nbt-f16-v1',
    minUnpackedBytes: 4096,
    requireKataGoHeader: true,
  },
  [HUMAN_B18_CACHE_KEY]: {
    modelVersion: 'b18c384nbt-humanv0-f16-v1',
    minUnpackedBytes: 4096,
    requireKataGoHeader: true,
  },
};

function resolveModelSpec(key: string, override?: Partial<ModelIntegritySpec>): {
  spec: ModelIntegritySpec;
  hasExplicitModelVersion: boolean;
} {
  const base = DEFAULT_MODEL_SPECS[key] ?? {
    modelVersion: `${key}:v1`,
    minUnpackedBytes: 4096,
    requireKataGoHeader: true,
  };
  return {
    spec: {
      ...base,
      ...override,
      minUnpackedBytes: override?.minUnpackedBytes ?? base.minUnpackedBytes ?? 4096,
      requireKataGoHeader: override?.requireKataGoHeader ?? base.requireKataGoHeader ?? true,
    },
    hasExplicitModelVersion: override?.modelVersion !== undefined,
  };
}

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
const CACHE_MANIFEST_HEADER = 'X-Model-Manifest';
const IDB_NAME = 'go-coach-models-db-v2';
const IDB_STORE = 'weight_chunks';
const IDB_CHUNK_BYTES = 8 * 1024 * 1024; // 8 MB 分片，防止 Safari 单键值超限 abort
const MIN_STORED_WEIGHT_BYTES = 4096;
const OPFS_PREFIX_PEEK_BYTES = 512;

type StorageLayer = 'opfs' | 'cache' | 'idb';

interface LayerReadCandidate {
  layer: StorageLayer;
  filename?: string; // OPFS only: `${key}.bin.gz` or `${key}.bin`
  bytes: Uint8Array;
  manifest: ModelCacheManifestEntry | null;
}

interface IdbMetaRecord {
  totalBytes: number;
  chunks: number;
  manifest?: ModelCacheManifestEntry;
}

const isGzipBytes = (bytes: Uint8Array): boolean =>
  bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;

function toArrayBufferSlice(data: Uint8Array): ArrayBuffer {
  if (
    data.buffer instanceof ArrayBuffer &&
    data.byteOffset === 0 &&
    data.byteLength === data.buffer.byteLength
  ) {
    return data.buffer;
  }
  return data.slice().buffer as ArrayBuffer;
}

function computeFnv1a64Hex(data: Uint8Array): string {
  // 双 32 位车道实现无 BigInt 快速确定性 64 位 FNV-1a（兼容无 crypto.subtle 的局域网 HTTP）
  let h1 = 0x811c9dc5;
  let h2 = 0x050c5d1f;
  for (let i = 0; i < data.length; i++) {
    const b = data[i]!;
    h1 = Math.imul(h1 ^ b, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ ((b + i) & 0xff), 0x85ebca6b) >>> 0;
  }
  h1 = (h1 ^ (h2 >>> 16)) >>> 0;
  h2 = (h2 ^ (h1 >>> 16)) >>> 0;
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i]!.toString(16).padStart(2, '0');
  }
  return out;
}

export async function computeIntegrityDigest(
  data: Uint8Array,
  preferredAlg?: ModelIntegrityAlg,
): Promise<{ alg: ModelIntegrityAlg; digest: string }> {
  const subtle = typeof globalThis !== 'undefined' ? globalThis.crypto?.subtle : undefined;
  if (preferredAlg !== 'fnv1a64' && subtle && typeof subtle.digest === 'function') {
    try {
      const digestBuf = await subtle.digest('SHA-256', toArrayBufferSlice(data));
      return { alg: 'sha256', digest: bytesToHex(new Uint8Array(digestBuf)) };
    } catch {
      // fall through to fnv1a64
    }
  }
  return { alg: 'fnv1a64', digest: computeFnv1a64Hex(data) };
}

function isValidManifestObject(val: unknown): val is ModelCacheManifestEntry {
  if (!val || typeof val !== 'object') return false;
  const m = val as Record<string, unknown>;
  return (
    typeof m.schemaVersion === 'number' &&
    typeof m.key === 'string' &&
    typeof m.modelVersion === 'string' &&
    typeof m.storedBytes === 'number' &&
    Number.isFinite(m.storedBytes) &&
    (m.integrityAlg === 'sha256' || m.integrityAlg === 'fnv1a64') &&
    typeof m.integrityDigest === 'string' &&
    m.integrityDigest.length > 0 &&
    (m.source === 'download' || m.source === 'custom' || m.source === 'legacy_migrated') &&
    typeof m.verifiedAt === 'number' &&
    typeof m.updatedAt === 'number'
  );
}

function parseManifestJson(raw: string | null | undefined): ModelCacheManifestEntry | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return isValidManifestObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function manifestMatchesSpec(
  manifest: ModelCacheManifestEntry,
  key: string,
  spec: ModelIntegritySpec,
  hasExplicitModelVersion: boolean,
): boolean {
  if (manifest.schemaVersion !== MODEL_CACHE_SCHEMA_VERSION) return false;
  if (manifest.key !== key) return false;
  if (hasExplicitModelVersion || manifest.source !== 'custom') {
    if (manifest.modelVersion !== spec.modelVersion) return false;
  }
  return true;
}

function buildManifest(args: {
  key: string;
  modelVersion: string;
  storedBytes: number;
  unpackedBytes: number;
  storedFormat: 'gzip' | 'raw';
  integrityAlg: ModelIntegrityAlg;
  integrityDigest: string;
  source: ModelCacheManifestEntry['source'];
  sourceUrl?: string;
  etag?: string;
}): ModelCacheManifestEntry {
  const now = Date.now();
  return {
    schemaVersion: MODEL_CACHE_SCHEMA_VERSION,
    key: args.key,
    modelVersion: args.modelVersion,
    storedBytes: args.storedBytes,
    unpackedBytes: args.unpackedBytes,
    storedFormat: args.storedFormat,
    integrityAlg: args.integrityAlg,
    integrityDigest: args.integrityDigest,
    source: args.source,
    ...(args.sourceUrl ? { sourceUrl: args.sourceUrl } : {}),
    ...(args.etag ? { etag: args.etag } : {}),
    verifiedAt: now,
    updatedAt: now,
  };
}

function manifestFilename(key: string): string {
  return `${key}.manifest.json`;
}

async function readFileHandleBytes(
  fileHandle: FileHandleWithSync,
  minSize = 1024,
): Promise<Uint8Array | null> {
  try {
    const file = await fileHandle.getFile();
    if (file.size >= minSize) {
      return new Uint8Array(await file.arrayBuffer());
    }
    if (file.size < minSize) return null;
  } catch {
    // fallback to sync handle below
  }

  if (typeof fileHandle.createSyncAccessHandle === 'function') {
    let syncHandle: SyncAccessHandleLike | null = null;
    try {
      syncHandle = await fileHandle.createSyncAccessHandle();
      const size = syncHandle.getSize();
      if (size < minSize) return null;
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

async function peekFileHandlePrefix(
  fileHandle: FileHandleWithSync,
  maxBytes: number,
): Promise<{ size: number; prefix: Uint8Array } | null> {
  try {
    const file = await fileHandle.getFile();
    if (file.size <= 0) return null;
    const len = Math.min(file.size, maxBytes);
    const slice = typeof file.slice === 'function' ? file.slice(0, len) : file;
    const full = new Uint8Array(await slice.arrayBuffer());
    return { size: file.size, prefix: full.subarray(0, len) };
  } catch {
    // fallback to sync handle below
  }

  if (typeof fileHandle.createSyncAccessHandle === 'function') {
    let syncHandle: SyncAccessHandleLike | null = null;
    try {
      syncHandle = await fileHandle.createSyncAccessHandle();
      const size = syncHandle.getSize();
      if (size <= 0) return null;
      const len = Math.min(size, maxBytes);
      const prefix = new Uint8Array(len);
      syncHandle.read(prefix, { at: 0 });
      return { size, prefix };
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

async function writeBytesToFileHandle(
  dir: FileSystemDirectoryHandle,
  filename: string,
  data: Uint8Array,
): Promise<boolean> {
  const fh = (await dir.getFileHandle(filename, { create: true })) as FileHandleWithSync;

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
        await dir.removeEntry(filename).catch(() => {});
      }
    }
  }

  if (typeof fh.createWritable === 'function') {
    let complete = false;
    try {
      const writable = await fh.createWritable();
      await writable.write(toArrayBufferSlice(data));
      await writable.close();
      complete = true;
      return true;
    } finally {
      if (!complete) {
        await dir.removeEntry(filename).catch(() => {});
      }
    }
  }

  return false;
}

async function readOpfsManifest(
  dir: FileSystemDirectoryHandle,
  key: string,
): Promise<ModelCacheManifestEntry | null> {
  try {
    const fh = (await dir.getFileHandle(manifestFilename(key), {
      create: false,
    })) as FileHandleWithSync;
    const bytes = await readFileHandleBytes(fh, 1);
    if (!bytes) return null;
    return parseManifestJson(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

async function writeOpfsManifest(
  key: string,
  manifest: ModelCacheManifestEntry,
): Promise<boolean> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) return false;
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('katago-models', { create: true });
    const payload = new TextEncoder().encode(JSON.stringify(manifest));
    return await writeBytesToFileHandle(dir, manifestFilename(key), payload);
  } catch {
    return false;
  }
}

async function readOpfsCandidates(key: string): Promise<{
  candidates: LayerReadCandidate[];
  hadInvalidEntry: boolean;
}> {
  const candidates: LayerReadCandidate[] = [];
  let hadInvalidEntry = false;
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) {
      return { candidates, hadInvalidEntry };
    }
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('katago-models', { create: false });
    const manifest = await readOpfsManifest(dir, key);

    // 优先读取压缩态 .bin.gz，同时兼容旧版未压缩 .bin
    for (const filename of [`${key}.bin.gz`, `${key}.bin`]) {
      try {
        const fh = (await dir.getFileHandle(filename, { create: false })) as FileHandleWithSync;
        const bytes = await readFileHandleBytes(fh, 1024);
        if (bytes && bytes.byteLength >= 1024) {
          candidates.push({ layer: 'opfs', filename, bytes, manifest });
        } else {
          hadInvalidEntry = true;
        }
      } catch {
        // try next filename
      }
    }
  } catch {
    // OPFS unavailable or directory does not exist
  }
  return { candidates, hadInvalidEntry };
}

function manifestAppliesToOpfsFile(
  manifest: ModelCacheManifestEntry | null,
  filename: string,
): ModelCacheManifestEntry | null {
  if (!manifest) return null;
  const isGzFile = filename.endsWith('.bin.gz');
  if (manifest.storedFormat === 'gzip') return isGzFile ? manifest : null;
  if (manifest.storedFormat === 'raw') return !isGzFile ? manifest : null;
  // 缺少 storedFormat 的旧 manifest 仅约束 .bin.gz，不阻断回退读取旧版未压缩 .bin
  return isGzFile ? manifest : null;
}

async function inspectOpfsHealth(
  key: string,
  spec: ModelIntegritySpec,
  hasExplicitModelVersion: boolean,
): Promise<boolean> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) return false;
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('katago-models', { create: false });
    const manifest = await readOpfsManifest(dir, key);
    if (manifest && !manifestMatchesSpec(manifest, key, spec, hasExplicitModelVersion)) {
      return false;
    }
    for (const filename of [`${key}.bin.gz`, `${key}.bin`]) {
      try {
        const fh = (await dir.getFileHandle(filename, { create: false })) as FileHandleWithSync;
        const peek = await peekFileHandlePrefix(fh, OPFS_PREFIX_PEEK_BYTES);
        if (!peek || peek.size < MIN_STORED_WEIGHT_BYTES) continue;
        const fileManifest = manifestAppliesToOpfsFile(manifest, filename);
        if (fileManifest && peek.size !== fileManifest.storedBytes) continue;
        if (spec.expectedStoredBytes !== undefined && peek.size !== spec.expectedStoredBytes) continue;
        if (filename.endsWith('.bin.gz')) {
          if (!isGzipBytes(peek.prefix)) continue;
          return true;
        }
        // 旧版未压缩 .bin：O(1) 校验头部格式
        if (spec.requireKataGoHeader !== false) {
          try {
            inspectKataGoModelHeader(peek.prefix, { totalByteLength: peek.size });
          } catch {
            continue;
          }
        }
        return true;
      } catch {
        // try next filename
      }
    }
    return false;
  } catch {
    return false;
  }
}

async function writeToOpfs(
  key: string,
  data: Uint8Array,
  manifest?: ModelCacheManifestEntry,
  opts?: { removeLegacyBin?: boolean },
): Promise<boolean> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) return false;
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('katago-models', { create: true });
    const ok = await writeBytesToFileHandle(dir, `${key}.bin.gz`, data);
    if (!ok) return false;
    if (manifest) {
      await writeBytesToFileHandle(
        dir,
        manifestFilename(key),
        new TextEncoder().encode(JSON.stringify(manifest)),
      ).catch(() => false);
    }
    if (opts?.removeLegacyBin) {
      await dir.removeEntry(`${key}.bin`).catch(() => {});
    }
    return true;
  } catch {
    return false;
  }
}

function cacheRequestUrl(key: string): string {
  return `https://go-coach.local/__model_cache__/${encodeURIComponent(key)}.bin.gz`;
}

async function readFromCacheApi(key: string): Promise<{
  candidate: LayerReadCandidate | null;
  hadInvalidEntry: boolean;
}> {
  try {
    if (typeof caches === 'undefined') return { candidate: null, hadInvalidEntry: false };
    const cache = await caches.open(CACHE_API_NAME);
    const hit = await cache.match(cacheRequestUrl(key));
    if (!hit) return { candidate: null, hadInvalidEntry: false };
    const manifest = parseManifestJson(hit.headers?.get?.(CACHE_MANIFEST_HEADER));
    const buf = new Uint8Array(await hit.arrayBuffer());
    if (buf.byteLength < 1024) {
      return { candidate: null, hadInvalidEntry: true };
    }
    return {
      candidate: { layer: 'cache', bytes: buf, manifest },
      hadInvalidEntry: false,
    };
  } catch {
    return { candidate: null, hadInvalidEntry: false };
  }
}

async function inspectCacheApiHealth(
  key: string,
  spec: ModelIntegritySpec,
  hasExplicitModelVersion: boolean,
): Promise<boolean> {
  try {
    if (typeof caches === 'undefined') return false;
    const cache = await caches.open(CACHE_API_NAME);
    const hit = await cache.match(cacheRequestUrl(key));
    if (!hit) return false;
    const manifest = parseManifestJson(hit.headers?.get?.(CACHE_MANIFEST_HEADER));
    if (manifest && !manifestMatchesSpec(manifest, key, spec, hasExplicitModelVersion)) {
      return false;
    }
    const contentLenHeader = hit.headers?.get?.('content-length');
    const headerLen = contentLenHeader ? Number(contentLenHeader) : Number.NaN;
    let size: number;
    if (Number.isFinite(headerLen) && headerLen > 0) {
      size = headerLen;
    } else {
      const buf = new Uint8Array(await hit.arrayBuffer());
      size = buf.byteLength;
      if (size < MIN_STORED_WEIGHT_BYTES) return false;
      if (manifest && size !== manifest.storedBytes) return false;
      if (spec.expectedStoredBytes !== undefined && size !== spec.expectedStoredBytes) return false;
      if (!isGzipBytes(buf) && spec.requireKataGoHeader !== false) {
        try {
          inspectKataGoModelHeader(buf, { totalByteLength: size });
        } catch {
          return false;
        }
      }
      return true;
    }
    if (size < MIN_STORED_WEIGHT_BYTES) return false;
    if (manifest && size !== manifest.storedBytes) return false;
    if (spec.expectedStoredBytes !== undefined && size !== spec.expectedStoredBytes) return false;
    return true;
  } catch {
    return false;
  }
}

async function writeToCacheApi(
  key: string,
  data: Uint8Array,
  manifest?: ModelCacheManifestEntry,
): Promise<boolean> {
  try {
    if (typeof caches === 'undefined') return false;
    const cache = await caches.open(CACHE_API_NAME);
    const headers: Record<string, string> = {
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(data.byteLength),
    };
    if (manifest) {
      headers[CACHE_MANIFEST_HEADER] = JSON.stringify(manifest);
    }
    await cache.put(
      cacheRequestUrl(key),
      new Response(toArrayBufferSlice(data), { headers }),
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

async function readIdbMeta(key: string): Promise<IdbMetaRecord | null> {
  try {
    if (typeof indexedDB === 'undefined') return null;
    const db = await openModelsIdb();
    return await new Promise<IdbMetaRecord | null>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(`${key}:meta`);
      req.onsuccess = () => resolve((req.result as IdbMetaRecord | undefined) ?? null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function writeIdbMeta(key: string, meta: IdbMetaRecord): Promise<boolean> {
  try {
    if (typeof indexedDB === 'undefined') return false;
    const db = await openModelsIdb();
    return await new Promise<boolean>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(meta, `${key}:meta`);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    });
  } catch {
    return false;
  }
}

async function readFromChunkedIdb(key: string): Promise<{
  candidate: LayerReadCandidate | null;
  hadInvalidEntry: boolean;
}> {
  try {
    if (typeof indexedDB === 'undefined') return { candidate: null, hadInvalidEntry: false };
    const db = await openModelsIdb();
    const meta = await new Promise<IdbMetaRecord | null>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(`${key}:meta`);
      req.onsuccess = () => resolve((req.result as IdbMetaRecord | undefined) ?? null);
      req.onerror = () => resolve(null);
    });
    if (!meta) return { candidate: null, hadInvalidEntry: false };
    if (meta.totalBytes < 1024 || meta.chunks < 1) {
      return { candidate: null, hadInvalidEntry: true };
    }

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
      if (!chunk || offset + chunk.byteLength > merged.byteLength) {
        return { candidate: null, hadInvalidEntry: true };
      }
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    if (offset !== meta.totalBytes) {
      return { candidate: null, hadInvalidEntry: true };
    }
    const manifest = isValidManifestObject(meta.manifest) ? meta.manifest : null;
    return {
      candidate: { layer: 'idb', bytes: merged, manifest },
      hadInvalidEntry: false,
    };
  } catch {
    return { candidate: null, hadInvalidEntry: false };
  }
}

async function inspectIdbHealth(
  key: string,
  spec: ModelIntegritySpec,
  hasExplicitModelVersion: boolean,
): Promise<boolean> {
  const meta = await readIdbMeta(key);
  if (!meta || meta.totalBytes < MIN_STORED_WEIGHT_BYTES || meta.chunks < 1) return false;
  const manifest = isValidManifestObject(meta.manifest) ? meta.manifest : null;
  if (manifest) {
    if (!manifestMatchesSpec(manifest, key, spec, hasExplicitModelVersion)) return false;
    if (meta.totalBytes !== manifest.storedBytes) return false;
  }
  if (spec.expectedStoredBytes !== undefined && meta.totalBytes !== spec.expectedStoredBytes) {
    return false;
  }
  return true;
}

async function writeToChunkedIdb(
  key: string,
  data: Uint8Array,
  manifest?: ModelCacheManifestEntry,
): Promise<boolean> {
  try {
    if (typeof indexedDB === 'undefined') return false;
    const db = await openModelsIdb();
    const chunks = Math.ceil(data.byteLength / IDB_CHUNK_BYTES);
    for (let i = 0; i < chunks; i++) {
      const slice = data.slice(
        i * IDB_CHUNK_BYTES,
        Math.min(data.byteLength, (i + 1) * IDB_CHUNK_BYTES),
      );
      const ok = await new Promise<boolean>((resolve) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(slice, `${key}:part:${i}`);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      });
      if (!ok) return false;
    }

    const metaRecord: IdbMetaRecord = {
      totalBytes: data.byteLength,
      chunks,
      ...(manifest ? { manifest } : {}),
    };
    return await new Promise<boolean>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(metaRecord, `${key}:meta`);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    });
  } catch {
    return false;
  }
}

export function maybeGunzipWeights(bytes: Uint8Array): Uint8Array {
  if (isGzipBytes(bytes)) {
    return pako.ungzip(bytes);
  }
  return bytes;
}

async function persistModelRawBytes(
  key: string,
  rawBytes: Uint8Array,
  manifest?: ModelCacheManifestEntry,
): Promise<void> {
  // 请求浏览器授予持久化存储豁免，避免空间紧张时自动清理
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      void navigator.storage.persist();
    }
  } catch {
    // ignore
  }

  const savedOpfs = await writeToOpfs(key, rawBytes, manifest, { removeLegacyBin: true });
  const savedCache = await writeToCacheApi(key, rawBytes, manifest);
  if (!savedOpfs && !savedCache) {
    await writeToChunkedIdb(key, rawBytes, manifest);
  }
}

export async function readModelCacheManifest(key: string): Promise<ModelCacheManifestEntry | null> {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.getDirectory) {
      const root = await navigator.storage.getDirectory();
      const dir = await root.getDirectoryHandle('katago-models', { create: false });
      const opfsManifest = await readOpfsManifest(dir, key);
      if (opfsManifest) return opfsManifest;
    }
  } catch {
    // try next layer
  }
  try {
    if (typeof caches !== 'undefined') {
      const cache = await caches.open(CACHE_API_NAME);
      const hit = await cache.match(cacheRequestUrl(key));
      const cacheManifest = parseManifestJson(hit?.headers?.get?.(CACHE_MANIFEST_HEADER));
      if (cacheManifest) return cacheManifest;
    }
  } catch {
    // try next layer
  }
  const meta = await readIdbMeta(key);
  return meta && isValidManifestObject(meta.manifest) ? meta.manifest : null;
}

export async function hasCachedModel(key: string, options?: ModelLoadOptions): Promise<boolean> {
  const { spec, hasExplicitModelVersion } = resolveModelSpec(key, options?.spec);
  if (await inspectOpfsHealth(key, spec, hasExplicitModelVersion)) return true;
  if (await inspectCacheApiHealth(key, spec, hasExplicitModelVersion)) return true;
  if (await inspectIdbHealth(key, spec, hasExplicitModelVersion)) return true;
  return false;
}

export async function saveCustomModelToCache(
  key: string,
  rawBytes: Uint8Array,
): Promise<Uint8Array> {
  const unpacked = maybeGunzipWeights(rawBytes);
  // 若传入未压缩 .bin，压缩后再持久化以节省超过 50% 本地配额
  const toStore = isGzipBytes(rawBytes) ? rawBytes : pako.gzip(unpacked);
  const { spec } = resolveModelSpec(key);
  const { alg, digest } = await computeIntegrityDigest(toStore);
  const manifest = buildManifest({
    key,
    modelVersion: spec.modelVersion,
    storedBytes: toStore.byteLength,
    unpackedBytes: unpacked.byteLength,
    storedFormat: 'gzip',
    integrityAlg: alg,
    integrityDigest: digest,
    source: 'custom',
  });
  await persistModelRawBytes(key, toStore, manifest);
  return unpacked;
}

export async function evictPersistedModel(key: string): Promise<void> {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.getDirectory) {
      const root = await navigator.storage.getDirectory();
      const dir = await root.getDirectoryHandle('katago-models', { create: false });
      await dir.removeEntry(`${key}.bin.gz`).catch(() => {});
      await dir.removeEntry(`${key}.bin`).catch(() => {});
      await dir.removeEntry(manifestFilename(key)).catch(() => {});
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
    if (typeof indexedDB !== 'undefined') {
      const db = await openModelsIdb();
      const meta = await new Promise<IdbMetaRecord | null>((resolve) => {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).get(`${key}:meta`);
        req.onsuccess = () => resolve((req.result as IdbMetaRecord | undefined) ?? null);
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
    }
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
): Promise<{ bytes: Uint8Array; etag?: string }> {
  const res = await fetch(url, { cache: 'force-cache' });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} (${url})`);
  }
  const contentType = res.headers.get('content-type') ?? '';
  if (contentType.includes('text/html')) {
    throw new Error(`模型地址返回了 HTML 而非二进制权重 (${url})`);
  }
  const contentEncoding = res.headers.get('content-encoding') ?? '';
  const total = Number(res.headers.get('content-length') ?? 0);
  const etag = res.headers.get('etag') ?? undefined;

  let merged: Uint8Array;
  if (!res.body) {
    merged = new Uint8Array(await res.arrayBuffer());
    onBytes(merged.byteLength, merged.byteLength);
  } else {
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
    merged = new Uint8Array(loaded);
    let at = 0;
    for (const c of chunks) {
      merged.set(c, at);
      at += c.byteLength;
    }
  }

  if (!contentEncoding && Number.isFinite(total) && total > 0 && merged.byteLength !== total) {
    throw new Error(`模型下载不完整 (${merged.byteLength}/${total} bytes, ${url})`);
  }
  return { bytes: merged, etag };
}

async function validateCachedCandidate<T>(
  candidate: LayerReadCandidate,
  key: string,
  spec: ModelIntegritySpec,
  hasExplicitModelVersion: boolean,
  options: ModelLoadOptions | undefined,
  parse: (unpacked: Uint8Array) => T,
): Promise<{
  parsed: T;
  unpacked: Uint8Array;
  effectiveManifest: ModelCacheManifestEntry | null;
} | null> {
  const { bytes, manifest, filename } = candidate;

  // OPFS 中的 .bin.gz 必须具备 gzip 魔数，避免 4096 字节全零文件绕过大小检查
  if (filename?.endsWith('.bin.gz') && !isGzipBytes(bytes)) {
    return null;
  }

  if (manifest && !manifestMatchesSpec(manifest, key, spec, hasExplicitModelVersion)) {
    return null;
  }

  const effectiveManifest = filename ? manifestAppliesToOpfsFile(manifest, filename) : manifest;

  if (effectiveManifest && bytes.byteLength !== effectiveManifest.storedBytes) {
    return null;
  }

  if (spec.expectedStoredBytes !== undefined && bytes.byteLength !== spec.expectedStoredBytes) {
    return null;
  }

  if (spec.expectedSha256) {
    const expected = spec.expectedSha256.toLowerCase();
    if (
      effectiveManifest &&
      effectiveManifest.integrityAlg === 'sha256' &&
      !options?.forceFullVerify
    ) {
      if (effectiveManifest.integrityDigest.toLowerCase() !== expected) return null;
    } else {
      const computed = await computeIntegrityDigest(bytes, 'sha256');
      if (computed.alg !== 'sha256' || computed.digest.toLowerCase() !== expected) return null;
    }
  }

  // 热启动默认不做全量重哈希；仅显式要求 forceFullVerify 时复核整包摘要
  if (options?.forceFullVerify && effectiveManifest) {
    const computed = await computeIntegrityDigest(bytes, effectiveManifest.integrityAlg);
    if (
      computed.alg !== effectiveManifest.integrityAlg ||
      computed.digest.toLowerCase() !== effectiveManifest.integrityDigest.toLowerCase()
    ) {
      return null;
    }
  }

  let unpacked: Uint8Array;
  try {
    unpacked = maybeGunzipWeights(bytes);
  } catch {
    return null;
  }

  const minUnpacked = spec.minUnpackedBytes ?? MIN_STORED_WEIGHT_BYTES;
  if (unpacked.byteLength < minUnpacked || unpacked[0] === 0x3c) {
    return null;
  }
  if (
    effectiveManifest?.unpackedBytes !== undefined &&
    unpacked.byteLength !== effectiveManifest.unpackedBytes
  ) {
    return null;
  }

  if (spec.requireKataGoHeader !== false) {
    try {
      inspectKataGoModelHeader(unpacked);
    } catch {
      return null;
    }
  }

  let parsed: T;
  try {
    options?.validateUnpacked?.(unpacked);
    parsed = parse(unpacked);
  } catch {
    return null;
  }

  return { parsed, unpacked, effectiveManifest };
}

async function buildManifestForStoredBytes(args: {
  key: string;
  spec: ModelIntegritySpec;
  bytes: Uint8Array;
  unpackedBytes: number;
  baseManifest: ModelCacheManifestEntry | null;
  allowReuseBase: boolean;
}): Promise<ModelCacheManifestEntry> {
  const { key, spec, bytes, unpackedBytes, baseManifest, allowReuseBase } = args;
  const format: 'gzip' | 'raw' = isGzipBytes(bytes) ? 'gzip' : 'raw';
  if (
    allowReuseBase &&
    baseManifest &&
    baseManifest.storedBytes === bytes.byteLength &&
    (baseManifest.storedFormat === undefined || baseManifest.storedFormat === format) &&
    (baseManifest.unpackedBytes === undefined || baseManifest.unpackedBytes === unpackedBytes)
  ) {
    return baseManifest;
  }
  const { alg, digest } = await computeIntegrityDigest(bytes);
  return buildManifest({
    key,
    modelVersion: spec.modelVersion,
    storedBytes: bytes.byteLength,
    unpackedBytes,
    storedFormat: format,
    integrityAlg: alg,
    integrityDigest: digest,
    source: baseManifest?.source ?? 'legacy_migrated',
    sourceUrl: baseManifest?.sourceUrl,
    etag: baseManifest?.etag,
  });
}

/**
 * 统一加载并校验模型权重：
 * - 按 OPFS -> Cache API -> 分片 IDB 顺序验证真实格式与清单；
 * - 若上层损坏而下层完好，则零流量离线恢复并就地修复损坏层；
 * - 仅当同一模型的各层全部缺失或损坏时，才单独淘汰该模型并从网络重新下载。
 */
export async function loadOrDownloadParsedModel<T>(
  key: string,
  candidateUrls: string[],
  parse: (unpacked: Uint8Array) => T,
  onProgress?: (p: ModelLoadProgress) => void,
  options?: ModelLoadOptions,
): Promise<T> {
  const { spec, hasExplicitModelVersion } = resolveModelSpec(key, options?.spec);
  onProgress?.({ modelKey: key, phase: 'checking_cache' });

  const damagedLayers = new Set<StorageLayer>();
  let hadAnyInvalid = false;

  const tryRepairLayers = async (
    source: LayerReadCandidate,
    unpacked: Uint8Array,
    effectiveManifest: ModelCacheManifestEntry | null,
  ): Promise<void> => {
    const needRepair = damagedLayers.size > 0;
    const needSourceBackfill =
      !effectiveManifest &&
      !damagedLayers.has(source.layer) &&
      (source.layer === 'opfs' || source.layer === 'idb');
    if (!needRepair && !needSourceBackfill) return;

    const bytesChanged = !isGzipBytes(source.bytes);
    let repairedBytes: Uint8Array | null = null;
    let repairedManifest: ModelCacheManifestEntry | null = null;

    if (needRepair) {
      repairedBytes = bytesChanged ? pako.gzip(unpacked) : source.bytes;
      repairedManifest = await buildManifestForStoredBytes({
        key,
        spec,
        bytes: repairedBytes,
        unpackedBytes: unpacked.byteLength,
        baseManifest: effectiveManifest,
        allowReuseBase: !bytesChanged,
      });

      if (damagedLayers.has('opfs')) {
        await writeToOpfs(key, repairedBytes, repairedManifest, { removeLegacyBin: true });
      }
      if (damagedLayers.has('cache')) {
        await writeToCacheApi(key, repairedBytes, repairedManifest);
      }
      if (damagedLayers.has('idb')) {
        await writeToChunkedIdb(key, repairedBytes, repairedManifest);
      }
    }

    if (needSourceBackfill) {
      const sourceManifest =
        repairedManifest && !bytesChanged
          ? repairedManifest
          : await buildManifestForStoredBytes({
              key,
              spec,
              bytes: source.bytes,
              unpackedBytes: unpacked.byteLength,
              baseManifest: null,
              allowReuseBase: false,
            });
      if (source.layer === 'opfs') {
        await writeOpfsManifest(key, sourceManifest);
      } else if (source.layer === 'idb') {
        const meta = await readIdbMeta(key);
        if (meta) {
          await writeIdbMeta(key, { ...meta, manifest: sourceManifest });
        }
      }
    }
  };

  // Layer 1: OPFS (.bin.gz -> legacy .bin)
  const opfsRead = await readOpfsCandidates(key);
  if (opfsRead.hadInvalidEntry) {
    hadAnyInvalid = true;
    damagedLayers.add('opfs');
  }
  for (const cand of opfsRead.candidates) {
    onProgress?.({
      modelKey: key,
      phase: 'decompressing',
      loadedBytes: cand.bytes.byteLength,
      totalBytes: cand.bytes.byteLength,
      fromCache: true,
    });
    const ok = await validateCachedCandidate(
      cand,
      key,
      spec,
      hasExplicitModelVersion,
      options,
      parse,
    );
    if (ok) {
      await tryRepairLayers(cand, ok.unpacked, ok.effectiveManifest);
      return ok.parsed;
    }
    hadAnyInvalid = true;
    damagedLayers.add('opfs');
  }

  // Layer 2: Cache Storage API
  const cacheRead = await readFromCacheApi(key);
  if (cacheRead.hadInvalidEntry) {
    hadAnyInvalid = true;
    damagedLayers.add('cache');
  }
  if (cacheRead.candidate) {
    onProgress?.({
      modelKey: key,
      phase: 'decompressing',
      loadedBytes: cacheRead.candidate.bytes.byteLength,
      totalBytes: cacheRead.candidate.bytes.byteLength,
      fromCache: true,
    });
    const ok = await validateCachedCandidate(
      cacheRead.candidate,
      key,
      spec,
      hasExplicitModelVersion,
      options,
      parse,
    );
    if (ok) {
      await tryRepairLayers(cacheRead.candidate, ok.unpacked, ok.effectiveManifest);
      return ok.parsed;
    }
    hadAnyInvalid = true;
    damagedLayers.add('cache');
  }

  // Layer 3: Chunked IndexedDB
  const idbRead = await readFromChunkedIdb(key);
  if (idbRead.hadInvalidEntry) {
    hadAnyInvalid = true;
    damagedLayers.add('idb');
  }
  if (idbRead.candidate) {
    onProgress?.({
      modelKey: key,
      phase: 'decompressing',
      loadedBytes: idbRead.candidate.bytes.byteLength,
      totalBytes: idbRead.candidate.bytes.byteLength,
      fromCache: true,
    });
    const ok = await validateCachedCandidate(
      idbRead.candidate,
      key,
      spec,
      hasExplicitModelVersion,
      options,
      parse,
    );
    if (ok) {
      await tryRepairLayers(idbRead.candidate, ok.unpacked, ok.effectiveManifest);
      return ok.parsed;
    }
    hadAnyInvalid = true;
    damagedLayers.add('idb');
  }

  // 所有缓存层均缺失或已损坏：仅单独淘汰当前模型 key，绝不清空其它模型缓存
  if (hadAnyInvalid) {
    await evictPersistedModel(key);
  }

  let lastErr: unknown = null;
  for (const url of candidateUrls) {
    try {
      const { bytes: raw, etag } = await fetchStreamWithProgress(url, (loaded, total) => {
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
      const minUnpacked = spec.minUnpackedBytes ?? MIN_STORED_WEIGHT_BYTES;
      if (unpacked.byteLength < minUnpacked || unpacked[0] === 0x3c) {
        throw new Error(`下载的文件不是有效的 KataGo 权重 (${url})`);
      }
      if (spec.requireKataGoHeader !== false) {
        inspectKataGoModelHeader(unpacked);
      }
      options?.validateUnpacked?.(unpacked);
      const parsed = parse(unpacked);

      // 优先保存原始压缩流（~47-92 MB），避免 Safari 写入未压缩大文件失败
      const compressedToSave = isGzipBytes(raw) ? raw : pako.gzip(unpacked);
      if (
        spec.expectedStoredBytes !== undefined &&
        compressedToSave.byteLength !== spec.expectedStoredBytes
      ) {
        throw new Error(
          `下载的模型体积不匹配 (${compressedToSave.byteLength}/${spec.expectedStoredBytes}, ${url})`,
        );
      }
      const { alg, digest } = await computeIntegrityDigest(
        compressedToSave,
        spec.expectedSha256 ? 'sha256' : undefined,
      );
      if (spec.expectedSha256) {
        if (alg !== 'sha256' || digest.toLowerCase() !== spec.expectedSha256.toLowerCase()) {
          throw new Error(`下载的模型校验摘要不匹配 (${url})`);
        }
      }
      const manifest = buildManifest({
        key,
        modelVersion: spec.modelVersion,
        storedBytes: compressedToSave.byteLength,
        unpackedBytes: unpacked.byteLength,
        storedFormat: 'gzip',
        integrityAlg: alg,
        integrityDigest: digest,
        source: 'download',
        sourceUrl: url,
        etag,
      });
      await persistModelRawBytes(key, compressedToSave, manifest);
      return parsed;
    } catch (err) {
      lastErr = err;
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error(`无法加载模型 ${key}`);
}

export async function loadOrDownloadModelBytes(
  key: string,
  candidateUrls: string[],
  onProgress?: (p: ModelLoadProgress) => void,
  options?: ModelLoadOptions,
): Promise<Uint8Array> {
  return await loadOrDownloadParsedModel(
    key,
    candidateUrls,
    (unpacked) => unpacked,
    onProgress,
    options,
  );
}

/**
 * 默认强制启用双网（`kata1-b18c384nbt` 主力推理网 + `b18c384nbt-humanv0` 拟真棋风网），
 * 首次打开由启动门禁完成下载并持久化至本地 OPFS/Cache/IDB 后进入对局。
 */
export function shouldEnableDualNetByDefault(): boolean {
  return true;
}
