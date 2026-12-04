/**
 * OPFS (Origin Private File System) 优先 + IndexedDB 兜底的 KataGo 模型权重持久化缓存
 *
 * - 默认优先请求同源 Cloudflare R2 (`/r2-models/*.f16.bin.gz`)，零跨域烦恼且体积减半；
 * - 若本地开发尚未上传 R2，主网络可自动回退至 katagotraining.org 官方镜像，也支持本地手动导入 `.bin` / `.bin.gz` 写入缓存；
 * - 下载完成后永久保存在浏览器本地，二次打开毫秒级直读。
 */
import pako from 'pako';

export const MAIN_B18_CACHE_KEY = 'kata1-b18c384nbt-v1';
export const HUMAN_B18_CACHE_KEY = 'b18c384nbt-humanv0-v1';

export const DEFAULT_MAIN_MODEL_URLS = [
  '/r2-models/kata1-b18c384nbt.f16.bin.gz',
  'https://media.katagotraining.org/uploaded/networks/models/kata1/kata1-b18c384nbt-s9996604416-d4316597426.bin.gz',
];

export const DEFAULT_HUMAN_MODEL_URLS = [
  '/r2-models/b18c384nbt-humanv0.f16.bin.gz',
];

export interface ModelLoadProgress {
  modelKey: string;
  phase: 'checking_cache' | 'downloading' | 'decompressing' | 'compiling_gpu' | 'ready';
  loadedBytes?: number;
  totalBytes?: number;
  fromCache?: boolean;
}

const IDB_NAME = 'go-coach-models-db';
const IDB_STORE = 'weights';

async function readFromOpfs(key: string): Promise<Uint8Array | null> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) return null;
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('katago-models', { create: false });
    const fileHandle = await dir.getFileHandle(`${key}.bin`, { create: false });
    const file = await fileHandle.getFile();
    if (file.size < 1024) return null;
    return new Uint8Array(await file.arrayBuffer());
  } catch {
    return null;
  }
}

async function writeToOpfs(key: string, data: Uint8Array): Promise<boolean> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) return false;
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('katago-models', { create: true });
    const fileHandle = await dir.getFileHandle(`${key}.bin`, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer);
    await writable.close();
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

async function readFromIdb(key: string): Promise<Uint8Array | null> {
  try {
    const db = await openModelsIdb();
    return await new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => {
        const res = req.result;
        if (res instanceof Uint8Array && res.byteLength >= 1024) resolve(res);
        else if (res instanceof ArrayBuffer && res.byteLength >= 1024) resolve(new Uint8Array(res));
        else resolve(null);
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function writeToIdb(key: string, data: Uint8Array): Promise<void> {
  try {
    const db = await openModelsIdb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(data, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // 忽略隐私模式配额限制，当次会话依然可在内存中运行
  }
}

export function maybeGunzipWeights(bytes: Uint8Array): Uint8Array {
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    return pako.ungzip(bytes);
  }
  return bytes;
}

export async function saveCustomModelToCache(key: string, rawBytes: Uint8Array): Promise<Uint8Array> {
  const unpacked = maybeGunzipWeights(rawBytes);
  const savedOpfs = await writeToOpfs(key, unpacked);
  if (!savedOpfs) await writeToIdb(key, unpacked);
  return unpacked;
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
    const db = await openModelsIdb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore
  }
}

async function fetchStreamWithProgress(
  url: string,
  onBytes: (loaded: number, total: number) => void,
): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} (${url})`);
  }
  const contentType = res.headers.get('content-type') ?? '';
  // 防止 SPA fallback 把 HTML 当模型返回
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
  const cached = (await readFromOpfs(key)) ?? (await readFromIdb(key));
  if (cached) {
    onProgress?.({
      modelKey: key,
      phase: 'ready',
      loadedBytes: cached.byteLength,
      totalBytes: cached.byteLength,
      fromCache: true,
    });
    return cached;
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
      // 校验头部并非 HTML
      if (unpacked.byteLength < 4096 || unpacked[0] === 0x3c) {
        throw new Error(`下载的文件不是有效的 KataGo 权重 (${url})`);
      }
      const savedOpfs = await writeToOpfs(key, unpacked);
      if (!savedOpfs) await writeToIdb(key, unpacked);
      return unpacked;
    } catch (err) {
      lastErr = err;
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error(`无法加载模型 ${key}`);
}

/**
 * 显存自适应判定：
 * Mac / 桌面端或 6GB+ 内存的 M 系列 iPad 默认允许同时挂载 `b18 + humanv0` 双网；
 * 低内存移动设备默认仅单载 `b18` 主力网，防止 Safari 标签页因显存压力被回收。
 */
export function shouldEnableDualNetByDefault(): boolean {
  if (typeof navigator === 'undefined') return false;
  const navWithMem = navigator as Navigator & { deviceMemory?: number };
  if (typeof navWithMem.deviceMemory === 'number') {
    return navWithMem.deviceMemory >= 6;
  }
  const ua = navigator.userAgent || '';
  const isOldMobile = /iPhone|Android/i.test(ua);
  return !isOldMobile;
}
