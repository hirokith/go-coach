import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const SW_VERSION_PLACEHOLDER = '__SW_CACHE_VERSION__';
export const SW_PRECACHE_PLACEHOLDER = "/*__SW_PRECACHE_URLS__*/ ['/']";

function walkFiles(dir, baseDir, out) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(fullPath, baseDir, out);
    } else if (entry.isFile()) {
      const rel = path.relative(baseDir, fullPath).split(path.sep).join('/');
      out.push(`/${rel}`);
    }
  }
}

function shouldPrecacheUrl(urlPath) {
  if (urlPath === '/sw.js' || urlPath === '/_headers') return false;
  if (urlPath.startsWith('/models/')) return false;
  if (urlPath.endsWith('.map') || urlPath.endsWith('.bin') || urlPath.endsWith('.gz')) {
    return false;
  }
  const segments = urlPath.split('/').filter(Boolean);
  if (segments.some((seg) => seg.startsWith('.'))) return false;

  if (urlPath === '/index.html' || urlPath === '/manifest.json' || urlPath === '/favicon.svg') {
    return true;
  }
  if (urlPath.startsWith('/icons/') && urlPath.endsWith('.png')) return true;
  if (
    urlPath.startsWith('/assets/kokoroTtsWorker-') ||
    urlPath.startsWith('/assets/ort-wasm-')
  ) {
    return false;
  }
  if (urlPath.startsWith('/assets/')) return true;
  if (urlPath.startsWith('/tfjs/') && urlPath.endsWith('.wasm')) return true;
  return false;
}

/**
 * 扫描构建输出目录 dist/，生成规范排序的 App Shell 与 WASM 预缓存路径清单。
 */
export function collectPrecacheUrls(distDir) {
  const allFiles = [];
  walkFiles(distDir, distDir, allFiles);
  const selected = new Set();

  for (const urlPath of allFiles) {
    if (shouldPrecacheUrl(urlPath)) {
      selected.add(urlPath);
    }
  }

  if (selected.has('/index.html')) {
    selected.add('/');
  }

  return Array.from(selected).sort((a, b) => a.localeCompare(b));
}

/**
 * 对预缓存文件的相对路径与二进制内容计算 SHA-256，返回前 12 位十六进制版本号。
 */
export function computePrecacheVersion(distDir, urls) {
  const hash = crypto.createHash('sha256');
  const sorted = Array.from(new Set(urls)).sort((a, b) => a.localeCompare(b));
  for (const urlPath of sorted) {
    if (urlPath === '/') continue;
    const filePath = path.join(distDir, urlPath.slice(1));
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) continue;
    hash.update(urlPath);
    hash.update('\0');
    hash.update(fs.readFileSync(filePath));
    hash.update('\0');
  }
  return hash.digest('hex').slice(0, 12);
}

/**
 * 将版本号与预缓存清单注入 public/sw.js 模板，若占位符缺失则直接抛错。
 */
export function renderServiceWorkerTemplate(template, opts) {
  if (!template.includes(SW_VERSION_PLACEHOLDER)) {
    throw new Error(`Service Worker 模板缺少版本占位符: ${SW_VERSION_PLACEHOLDER}`);
  }
  if (!template.includes(SW_PRECACHE_PLACEHOLDER)) {
    throw new Error(`Service Worker 模板缺少预缓存占位符: ${SW_PRECACHE_PLACEHOLDER}`);
  }

  return template
    .replace(SW_VERSION_PLACEHOLDER, opts.version)
    .replace(SW_PRECACHE_PLACEHOLDER, JSON.stringify(opts.precacheUrls));
}
