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
 * 构造满幅无透明边的榧木棋盘 SVG（沿用 public/favicon.svg 配色与视觉要素）。
 * 网格线延展至画布边缘，棋子与翡翠金芒星标按 scale 居中缩放以适配安全区。
 */
function buildFullBleedSvg(scale) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">
  <defs>
    <linearGradient id="kayaBg" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#E7C37D" />
      <stop offset="52%" stop-color="#D7AA60" />
      <stop offset="100%" stop-color="#BF8B40" />
    </linearGradient>
    <radialGradient id="blackStone" cx="34%" cy="30%" r="72%">
      <stop offset="0%" stop-color="#6E6E6E" />
      <stop offset="34%" stop-color="#2A2A2A" />
      <stop offset="100%" stop-color="#0A0A0A" />
    </radialGradient>
    <radialGradient id="whiteStone" cx="34%" cy="28%" r="76%">
      <stop offset="0%" stop-color="#FFFFFF" />
      <stop offset="58%" stop-color="#F4F1EA" />
      <stop offset="100%" stop-color="#CCC4B5" />
    </radialGradient>
    <radialGradient id="sparkHalo" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#FEF08A" stop-opacity="0.72" />
      <stop offset="55%" stop-color="#FACC15" stop-opacity="0.24" />
      <stop offset="100%" stop-color="#FACC15" stop-opacity="0" />
    </radialGradient>
    <linearGradient id="goldStar" x1="34" y1="12" x2="52" y2="30" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#FEF08A" />
      <stop offset="48%" stop-color="#FACC15" />
      <stop offset="100%" stop-color="#EA580C" />
    </linearGradient>
    <linearGradient id="jadeCore" x1="38" y1="16" x2="48" y2="26" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#34D399" />
      <stop offset="100%" stop-color="#059669" />
    </linearGradient>
  </defs>

  <!-- 满幅榧木底板（无透明留白） -->
  <rect x="0" y="0" width="64" height="64" fill="url(#kayaBg)" />

  <g transform="translate(32 32) scale(${scale}) translate(-32 -32)">
    <!-- 2x2 棋盘交叉网格线，延展至画布边缘 -->
    <g stroke="#33200D" stroke-width="2.5">
      <line x1="21" y1="-24" x2="21" y2="88" />
      <line x1="43" y1="-24" x2="43" y2="88" />
      <line x1="-24" y1="21" x2="88" y2="21" />
      <line x1="-24" y1="43" x2="88" y2="43" />
    </g>

    <!-- 左上交点：立体黑云子 -->
    <circle cx="21.9" cy="22.8" r="11.2" fill="#281604" fill-opacity="0.32" />
    <circle cx="21" cy="21" r="11.3" fill="url(#blackStone)" />
    <path
      d="M 14.5 17.5 A 8.1 8.1 0 0 1 22.4 13.1"
      stroke="#FFFFFF"
      stroke-opacity="0.36"
      stroke-width="1.8"
      stroke-linecap="round"
    />

    <!-- 右下交点：温润白云子 -->
    <circle cx="43.9" cy="44.8" r="11.2" fill="#281604" fill-opacity="0.26" />
    <circle cx="43" cy="43" r="11.3" fill="url(#whiteStone)" />
    <circle cx="43" cy="43" r="11.0" stroke="#FFFFFF" stroke-opacity="0.65" stroke-width="0.6" />
    <path
      d="M 36.6 39.6 A 8.0 8.0 0 0 1 44.3 35.1"
      stroke="#FFFFFF"
      stroke-opacity="0.88"
      stroke-width="1.8"
      stroke-linecap="round"
    />

    <!-- 右上交点：AI 教练“好点支招”翡翠金芒星标 -->
    <circle cx="43" cy="21" r="10.5" fill="url(#sparkHalo)" />
    <path
      d="M 43 15.2 L 44.1 19.9 L 48.8 21 L 44.1 22.1 L 43 26.8 L 41.9 22.1 L 37.2 21 L 41.9 19.9 Z"
      transform="rotate(45 43 21)"
      fill="#FEF08A"
      fill-opacity="0.85"
    />
    <path
      d="M 43 10.6 Q 44.3 19.7 53.4 21 Q 44.3 22.3 43 31.4 Q 41.7 22.3 32.6 21 Q 41.7 19.7 43 10.6 Z"
      fill="url(#goldStar)"
    />
    <path
      d="M 43 14.6 Q 43.85 20.15 49.4 21 Q 43.85 21.85 43 27.4 Q 42.15 21.85 36.6 21 Q 42.15 20.15 43 14.6 Z"
      fill="url(#jadeCore)"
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

  fs.writeFileSync(maskableSvgPath, buildFullBleedSvg(0.8), 'utf8');
  fs.writeFileSync(appleTouchSvgPath, buildFullBleedSvg(0.92), 'utf8');

  renderSvgToPng(faviconSvgPath, path.join(iconsDir, 'icon-192.png'), 192);
  renderSvgToPng(faviconSvgPath, path.join(iconsDir, 'icon-512.png'), 512);
  renderSvgToPng(maskableSvgPath, path.join(iconsDir, 'icon-maskable-192.png'), 192);
  renderSvgToPng(maskableSvgPath, path.join(iconsDir, 'icon-maskable-512.png'), 512);
  renderSvgToPng(appleTouchSvgPath, path.join(iconsDir, 'apple-touch-icon-180.png'), 180);

  console.log('Generated 5 PWA PNG icons in public/icons/.');
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true });
}
