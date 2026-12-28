/**
 * 生成同源 `src/fonts.css`（消除 index.html 全部第三方字体 CDN 外链）
 *
 * 运行方式：
 *   HTTPS_PROXY=http://127.0.0.1:10808 pnpm run generate:fonts-css
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const outPath = path.join(projectRoot, 'src', 'fonts.css');
const manifestPath = path.join(projectRoot, 'shared', 'fontAssetManifest.ts');

const SAFARI_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';

function fetchTextViaCurl(url, userAgent) {
  const args = ['-sSL', '--fail', '--max-time', '30'];
  if (userAgent) {
    args.push('-A', userAgent);
  }
  args.push(url);
  return execFileSync('curl', args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
}

function main() {
  console.info('[fonts] 拉取 LXGW WenKai Regular/Bold 与 Ma Shan Zheng 样式表…');
  const lxgwReg = fetchTextViaCurl(
    'https://cdn.jsdelivr.net/npm/lxgw-wenkai-webfont@1.7.0/lxgwwenkai-regular.css',
  ).replaceAll('./files/', '/r2-fonts/lxgw/');

  const lxgwBold = fetchTextViaCurl(
    'https://cdn.jsdelivr.net/npm/lxgw-wenkai-webfont@1.7.0/lxgwwenkai-bold.css',
  ).replaceAll('./files/', '/r2-fonts/lxgw/');

  const msz = fetchTextViaCurl(
    'https://fonts.googleapis.com/css2?family=Ma+Shan+Zheng&display=swap',
    SAFARI_UA,
  ).replaceAll('https://fonts.gstatic.com/s/mashanzheng/', '/r2-fonts/mashanzheng/');

  const banner = [
    '/* 本文件由 scripts/generateChineseFontsCss.mjs 自动生成，请勿手工修改 */',
    '/* 所有字体分片统一经由同源 /r2-fonts/... 回源并落盘 Cloudflare R2，零第三方外链 */',
    '',
  ].join('\n');

  const combined = `${banner}${lxgwReg.trim()}\n\n${lxgwBold.trim()}\n\n${msz.trim()}\n`;

  for (const forbidden of ['http://', 'https://', './files/', '100vh']) {
    if (combined.includes(forbidden)) {
      throw new Error(`生成的 fonts.css 仍包含禁用片段: ${forbidden}`);
    }
  }

  fs.writeFileSync(outPath, combined, 'utf8');
  const subkeys = Array.from(
    new Set(
      Array.from(
        combined.matchAll(/url\(\s*(?:'|")?\/r2-fonts\/([^'")\s]+)(?:'|")?\s*\)/g),
        (m) => m[1],
      ),
    ),
  ).sort();
  const manifestContent = [
    '/**',
    ' * 本文件由 scripts/generateChineseFontsCss.mjs 自动生成，请勿手工修改。',
    ' * 严格枚举 src/fonts.css 中实际声明的全部同源 .woff2 字体分片子键。',
    ' */',
    `export const ALLOWED_FONT_SUBKEYS: ReadonlySet<string> = new Set([`,
    ...subkeys.map((k) => `  '${k}',`),
    ']);',
    '',
  ].join('\n');
  fs.writeFileSync(manifestPath, manifestContent, 'utf8');
  console.info(
    `[fonts] 已写入 ${path.relative(projectRoot, outPath)} 与 ${path.relative(projectRoot, manifestPath)}（共 ${subkeys.length} 个唯一 .woff2 分片声明）`,
  );
}

main();
