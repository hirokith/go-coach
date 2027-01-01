// Run against local production assets and cached .f16.bin.gz files only.
// Usage: node scripts/profileKataGo.mjs <model-directory> [dist-directory]
import { webkit } from '@playwright/test';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const [models, dist = 'dist'] = process.argv.slice(2);
if (!models) throw new Error('Provide the directory containing the two compressed FP16 models');
const assets = path.resolve(dist, 'assets');
const script = readdirSync(assets).find((name) => /^katagoWorker-.*\.js$/.test(name));
if (!script) throw new Error('Build the app first');
const browser = await webkit.launch();
try {
  const page = await browser.newPage();
  await page.route('**/*', async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/')
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html>' });
    if (pathname === '/engine.js')
      return route.fulfill({ path: path.join(assets, script), contentType: 'text/javascript' });
    if (pathname.startsWith('/r2-models/'))
      return route.fulfill({
        path: path.join(models, path.basename(pathname)),
        contentType: 'application/octet-stream',
      });
    return route.abort();
  });
  await page.goto('http://localhost/');
  const result = await page.evaluate(async () => {
    const worker = new Worker('/engine.js', { type: 'module' });
    const recipe = { moves: [], setup: [], whiteFirst: false, komi: 7.5, resetPasses: false };
    const work = [
      { type: 'init', enableDualNet: true },
      { type: 'analyze_four_way', beforeRecipe: recipe, move: 88, visits: 1, fast: true, kyu: 15 },
      { type: 'analyze', recipe: { ...recipe, moves: [[88, 1]] }, visits: 26, kyu: 15 },
    ];
    const samples = [];
    let reads;
    let backend;
    let ready = false;
    for (const [id, msg] of work.entries()) {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Worker timed out')), 90000);
        worker.onerror = (event) => reject(new Error(event.message));
        worker.onmessage = ({ data }) => {
          if (data.type === 'error') reject(new Error(data.message));
          if (data.type === 'ready') ready = true;
          if (data.type === 'backend') backend = data.backend;
          if (data.type === 'four_way_done') reads = JSON.stringify(data.reads);
          if (data.type === 'memory') {
            samples.push({ step: msg.type, ...data });
            // The main model also produces a sample before the human model is ready.
            if (!ready) return;
            clearTimeout(timer);
            resolve();
          }
        };
        worker.postMessage({ ...msg, id: String(id) });
      });
    }
    worker.terminate();
    return { samples, backend, reads };
  });
  console.log(
    script,
    result.backend,
    result.samples,
    createHash('sha256').update(result.reads).digest('hex'),
  );
} finally {
  await browser.close();
}
