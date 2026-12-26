import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = path.join(rootDir, 'public');
const iconsDir = path.join(publicDir, 'icons');
const faviconSvgPath = path.join(publicDir, 'favicon.svg');

/**
 * 构造满幅无透明边的平安夜色棋盘 SVG（沿用 public/favicon.svg B1 配色与视觉要素）。
 * 网格线延展至画布边缘，背景紫晕、棋子与鎏金藤紫大四角星芒按 scale 居中缩放以适配安全区。
 */
function buildFullBleedSvg(scale) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">
  <defs>
    <linearGradient id="nightBg" x1="64" y1="0" x2="0" y2="64" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#281E4E" />
      <stop offset="52%" stop-color="#1B1534" />
      <stop offset="100%" stop-color="#110D22" />
    </linearGradient>
    <radialGradient id="starBgGlow" cx="44.5" cy="19.5" r="31" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#6D28D9" stop-opacity="0.52" />
      <stop offset="50%" stop-color="#312164" stop-opacity="0.22" />
      <stop offset="100%" stop-color="#18132B" stop-opacity="0" />
    </radialGradient>
    <linearGradient id="goldGrid" x1="-16" y1="-16" x2="80" y2="80" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#E7D4AC" />
      <stop offset="100%" stop-color="#BFA372" />
    </linearGradient>
    <radialGradient id="blackStone" cx="34%" cy="28%" r="72%">
      <stop offset="0%" stop-color="#5A586A" />
      <stop offset="40%" stop-color="#252430" />
      <stop offset="100%" stop-color="#0D0C14" />
    </radialGradient>
    <radialGradient id="whiteStone" cx="34%" cy="28%" r="76%">
      <stop offset="0%" stop-color="#FFFFFF" />
      <stop offset="58%" stop-color="#F5F2E9" />
      <stop offset="100%" stop-color="#CEC6B6" />
    </radialGradient>
    <radialGradient id="starHalo" cx="44.5" cy="19.5" r="16.5" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#C084FC" stop-opacity="0.56" />
      <stop offset="52%" stop-color="#A855F7" stop-opacity="0.2" />
      <stop offset="100%" stop-color="#A855F7" stop-opacity="0" />
    </radialGradient>
    <linearGradient id="wisteriaRim" x1="33" y1="8" x2="56" y2="31" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#E9D5FF" />
      <stop offset="46%" stop-color="#C084FC" />
      <stop offset="100%" stop-color="#9333EA" />
    </linearGradient>
    <radialGradient id="goldMid" cx="50%" cy="50%" r="56%">
      <stop offset="0%" stop-color="#FFFFFF" />
      <stop offset="48%" stop-color="#FEF08A" />
      <stop offset="100%" stop-color="#FACC15" />
    </radialGradient>
    <radialGradient id="whiteCore" cx="50%" cy="50%" r="52%">
      <stop offset="0%" stop-color="#FFFFFF" />
      <stop offset="65%" stop-color="#FEFCE8" />
      <stop offset="100%" stop-color="#FEF08A" stop-opacity="0.92" />
    </radialGradient>
  </defs>

  <!-- 满幅平安夜色底板（无透明留白） -->
  <rect x="0" y="0" width="64" height="64" fill="url(#nightBg)" />

  <g transform="translate(32 32) scale(${scale}) translate(-32 -32)">
    <!-- 与星芒同心的背景紫晕 -->
    <rect x="-24" y="-24" width="112" height="112" fill="url(#starBgGlow)" />

    <!-- 外扩香槟金 2x2 棋盘交叉细线 (19.5 / 44.5)，延展至画布边缘 -->
    <g stroke="url(#goldGrid)" stroke-opacity="0.88" stroke-width="1.35">
      <line x1="19.5" y1="-24" x2="19.5" y2="88" />
      <line x1="44.5" y1="-24" x2="44.5" y2="88" />
      <line x1="-24" y1="19.5" x2="88" y2="19.5" />
      <line x1="-24" y1="44.5" x2="88" y2="44.5" />
    </g>

    <!-- 左上交点 (19.5, 19.5)：饱满哑光那智黑石 (r=10.4) -->
    <circle cx="20.3" cy="21.3" r="10.4" fill="#080612" fill-opacity="0.58" />
    <circle cx="19.5" cy="19.5" r="10.4" fill="url(#blackStone)" />
    <circle cx="19.5" cy="19.5" r="10.1" stroke="#B4B2C8" stroke-opacity="0.24" stroke-width="0.55" />
    <path
      d="M 11.4 16.55 A 8.6 8.6 0 0 1 21.3 11.1"
      stroke="#F5F3FF"
      stroke-opacity="0.5"
      stroke-width="1.1"
      stroke-linecap="round"
    />
    <path
      d="M 27.2 23.1 A 8.5 8.5 0 0 1 21.3 27.8"
      stroke="#C4B5FD"
      stroke-opacity="0.17"
      stroke-width="0.8"
      stroke-linecap="round"
    />

    <!-- 右下交点 (44.5, 44.5)：饱满温润蛤贝白云子 (r=10.4) -->
    <circle cx="45.3" cy="46.3" r="10.4" fill="#080612" fill-opacity="0.52" />
    <circle cx="44.5" cy="44.5" r="10.4" fill="url(#whiteStone)" />
    <circle cx="44.5" cy="44.5" r="10.1" stroke="#FFFFFF" stroke-opacity="0.65" stroke-width="0.55" />
    <path
      d="M 36.4 41.55 A 8.6 8.6 0 0 1 46.3 36.1"
      stroke="#FFFFFF"
      stroke-opacity="0.92"
      stroke-width="1.2"
      stroke-linecap="round"
    />

    <!-- 右上交点 (44.5, 19.5)：饱满放大版鎏金藤紫大四角星芒 -->
    <circle cx="44.5" cy="19.5" r="16.5" fill="url(#starHalo)" />
    <path
      d="M 44.5 6.1 Q 46.65 17.35 57.9 19.5 Q 46.65 21.65 44.5 32.9 Q 42.35 21.65 31.1 19.5 Q 42.35 17.35 44.5 6.1 Z"
      fill="url(#wisteriaRim)"
      stroke="#E9D5FF"
      stroke-opacity="0.62"
      stroke-width="0.42"
      stroke-linejoin="round"
    />
    <path
      d="M 44.5 8.8 Q 46.18 17.82 55.2 19.5 Q 46.18 21.18 44.5 30.2 Q 42.82 21.18 33.8 19.5 Q 42.82 17.82 44.5 8.8 Z"
      fill="url(#goldMid)"
    />
    <path
      d="M 44.5 11.9 Q 45.68 18.32 52.1 19.5 Q 45.68 20.68 44.5 27.1 Q 43.32 20.68 36.9 19.5 Q 43.32 18.32 44.5 11.9 Z"
      fill="url(#whiteCore)"
    />

    <!-- 伴生微星 -->
    <circle cx="37.2" cy="12.6" r="0.95" fill="#FEF08A" />
    <path
      d="M 51.8 24.6 Q 52.15 26.45 54.0 26.8 Q 52.15 27.15 51.8 29.0 Q 51.45 27.15 49.6 26.8 Q 51.45 26.45 51.8 24.6 Z"
      fill="#FDE68A"
      fill-opacity="0.95"
    />
  </g>
</svg>
`;
}

function ensureRsvgConvert() {
  try {
    execFileSync('rsvg-convert', ['--version'], { stdio: 'ignore' });
  } catch {
    console.error(
      '未检测到 rsvg-convert。重新生成 PWA PNG 图标需先安装 librsvg：\n' +
        '  macOS: brew install librsvg\n' +
        '  Debian/Ubuntu: sudo apt install librsvg2-bin',
    );
    process.exit(1);
  }
}

function renderSvgToPng(svgPath, outPath, size) {
  execFileSync('rsvg-convert', ['-w', String(size), '-h', String(size), '-o', outPath, svgPath], {
    stdio: 'inherit',
  });
}

ensureRsvgConvert();
fs.mkdirSync(iconsDir, { recursive: true });
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'go-coach-pwa-icons-'));

try {
  const maskableSvgPath = path.join(tempDir, 'maskable.svg');
  const appleTouchSvgPath = path.join(tempDir, 'apple-touch.svg');

  fs.writeFileSync(maskableSvgPath, buildFullBleedSvg(0.86), 'utf8');
  fs.writeFileSync(appleTouchSvgPath, buildFullBleedSvg(1.06), 'utf8');

  renderSvgToPng(faviconSvgPath, path.join(iconsDir, 'icon-192.png'), 192);
  renderSvgToPng(faviconSvgPath, path.join(iconsDir, 'icon-512.png'), 512);
  renderSvgToPng(maskableSvgPath, path.join(iconsDir, 'icon-maskable-192.png'), 192);
  renderSvgToPng(maskableSvgPath, path.join(iconsDir, 'icon-maskable-512.png'), 512);
  renderSvgToPng(appleTouchSvgPath, path.join(iconsDir, 'apple-touch-icon-180.png'), 180);

  console.log('Generated 5 PWA PNG icons in public/icons/.');
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true });
}
