/**
 * 离线打包脚本：将官方 `.bin.gz` (FP32) KataGo 模型转换为 `@F16@` 半精度 `.f16.bin.gz`，
 * 单模型体积从 ~96MB 压缩至 ~48MB，可直接通过 `wrangler r2 object put` 上传至 Cloudflare R2 同源桶。
 *
 * 用法：
 *   npm run pack:f16 -- <input.bin.gz> <output.f16.bin.gz>
 */
import fs from 'node:fs';
import zlib from 'node:zlib';
import { parseKataGoModel } from '../src/engine/katagoParser.ts';

const [inputPath, outputPath] = process.argv.slice(2);
if (!inputPath || !outputPath) {
  console.error('用法: npm run pack:f16 -- <input.bin.gz> <output.f16.bin.gz>');
  process.exit(1);
}

const raw = fs.readFileSync(inputPath);
const unpacked =
  raw.length >= 2 && raw[0] === 0x1f && raw[1] === 0x8b
    ? new Uint8Array(zlib.gunzipSync(raw))
    : new Uint8Array(raw);

const parsed = parseKataGoModel(unpacked, true);
if (!parsed.fp16EncodedBytes) {
  throw new Error('未能生成 @F16@ 编码数据');
}

const compressed = zlib.gzipSync(parsed.fp16EncodedBytes, { level: 9 });
fs.writeFileSync(outputPath, compressed);
console.log(
  `已打包 ${parsed.modelName} (v${parsed.modelVersion}): ${(raw.byteLength / 1048576).toFixed(1)} MB -> ${(compressed.byteLength / 1048576).toFixed(1)} MB (${outputPath})`,
);
