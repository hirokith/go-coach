import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(rootDir, 'public', 'tfjs');
fs.mkdirSync(outDir, { recursive: true });

try {
  const req = createRequire(path.join(rootDir, 'package.json'));
  const pkgJsonPath = req.resolve('@tensorflow/tfjs-backend-wasm/package.json');
  const distDir = path.join(path.dirname(pkgJsonPath), 'dist');
  if (fs.existsSync(distDir)) {
    for (const name of fs.readdirSync(distDir)) {
      if (name.endsWith('.wasm')) {
        fs.copyFileSync(path.join(distDir, name), path.join(outDir, name));
      }
    }
  }
} catch {
  // ignore before dependencies are installed
}
