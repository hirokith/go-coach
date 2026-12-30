import fs from 'node:fs';
import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, type Plugin } from 'vite';
import {
  collectPrecacheUrls,
  computePrecacheVersion,
  renderServiceWorkerTemplate,
} from './scripts/pwaSwBuild.mjs';

function pwaServiceWorkerPlugin(): Plugin {
  let outDir = 'dist';
  let rootDir = process.cwd();

  return {
    name: 'go-coach-pwa-sw',
    apply: 'build',
    configResolved(config) {
      rootDir = config.root;
      outDir = config.build.outDir;
    },
    closeBundle() {
      const distDir = path.resolve(rootDir, outDir);
      const swPath = path.join(distDir, 'sw.js');
      if (!fs.existsSync(swPath)) {
        throw new Error(`未找到构建输出 ${swPath}，请确认 public/sw.js 存在`);
      }
      const precacheUrls = collectPrecacheUrls(distDir);
      const version = computePrecacheVersion(distDir, precacheUrls);
      const template = fs.readFileSync(swPath, 'utf8');
      const rendered = renderServiceWorkerTemplate(template, { version, precacheUrls });
      fs.writeFileSync(swPath, rendered, 'utf8');
      console.log(
        `[pwa-sw] Injected version=${version}, precached=${precacheUrls.length} files into ${path.relative(rootDir, swPath)}`,
      );
    },
  };
}

function externalizeOrtWasmAssetPlugin(): Plugin {
  return {
    name: 'go-coach-externalize-ort-wasm',
    enforce: 'pre',
    transform(code, id) {
      if (!id.includes('onnxruntime-web') || !code.includes('ort-wasm-simd-threaded')) {
        return null;
      }
      const rewritten = code.replace(
        /new\s+URL\(\s*(['"])(ort-wasm-simd-threaded(?:\.[a-z0-9]+)?\.wasm)\1\s*,\s*import\.meta\.url\s*\)/g,
        'new URL("/r2-models/ort/$2", self.location.origin)',
      );
      return rewritten === code ? null : { code: rewritten, map: null };
    },
  };
}

export default defineConfig({
  plugins: [tailwindcss(), externalizeOrtWasmAssetPlugin(), pwaServiceWorkerPlugin()],
  worker: {
    format: 'es',
    plugins: () => [externalizeOrtWasmAssetPlugin()],
  },
  server: {
    proxy: {
      '/r2-fonts': 'http://127.0.0.1:8787',
      '/r2-models': 'http://127.0.0.1:8787',
    },
  },
  preview: {
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
  },
});
