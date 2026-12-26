import fs from 'node:fs';
import path from 'node:path';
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

export default defineConfig({
  plugins: [pwaServiceWorkerPlugin()],
  preview: {
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
  },
});
