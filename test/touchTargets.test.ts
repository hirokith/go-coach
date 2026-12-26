import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

function collectTsxFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTsxFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.tsx')) {
      results.push(full);
    }
  }
  return results.sort();
}

/**
 * 提取文件中每一个 `<button ...>` 开标签（不含子元素文本与图标自身的 className）
 */
function extractButtonOpeningTags(source: string): Array<{ line: number; tag: string; afterSlice: string }> {
  const items: Array<{ line: number; tag: string; afterSlice: string }> = [];
  const tagRe = /<button\b/g;
  let match: RegExpExecArray | null;

  while ((match = tagRe.exec(source)) !== null) {
    const start = match.index;
    const line = source.slice(0, start).split('\n').length;
    let braceDepth = 0;
    let inQuote: '"' | "'" | '`' | null = null;
    let end = start + '<button'.length;

    while (end < source.length) {
      const ch = source[end]!;
      const prev = source[end - 1];
      if (inQuote) {
        if (ch === inQuote && prev !== '\\') inQuote = null;
      } else if (ch === '"' || ch === "'" || ch === '`') {
        inQuote = ch;
      } else if (ch === '{') {
        braceDepth += 1;
      } else if (ch === '}') {
        braceDepth = Math.max(0, braceDepth - 1);
      } else if (ch === '>' && braceDepth === 0) {
        end += 1;
        break;
      }
      end += 1;
    }

    items.push({
      line,
      tag: source.slice(start, end),
      afterSlice: source.slice(end, Math.min(source.length, end + 180)),
    });
  }

  return items;
}

describe('触屏优先热区契约 (Touch Targets Guardrail)', () => {
  it('TouchControls 基础原语保持桌面紧凑密度、触屏 >=36px 舒展尺寸与 any-pointer-coarse 隐形热区', () => {
    const controlsPath = path.join(ROOT_DIR, 'src/components/ui/TouchControls.tsx');
    const content = fs.readFileSync(controlsPath, 'utf8');

    expect(content).toContain('any-pointer-coarse:block');
    expect(content).toContain('2.25rem'); // 36px 最小隐形热区
    expect(content).toContain('relative min-h-7'); // Button xs 紧凑视觉 28px + 隐形 36px 热区
    expect(content).toContain('min-h-8 any-pointer-coarse:min-h-9'); // Button sm 桌面 32px / 触屏 36px
    expect(content).toContain('min-h-9 any-pointer-coarse:min-h-10'); // Button md 桌面 36px / 触屏 40px
    expect(content).toContain('h-8 w-8 any-pointer-coarse:h-9 any-pointer-coarse:w-9'); // IconButton md 桌面 32 / 触屏 36
  });

  it('业务组件禁止在裸 <button> 上使用 h-4~h-7 / w-4~w-7 微型热区（除非内置 TouchTarget 或显式豁免）', () => {
    const files = [
      path.join(ROOT_DIR, 'src/App.tsx'),
      ...collectTsxFiles(path.join(ROOT_DIR, 'src/components')),
    ].filter((f) => !f.endsWith('TouchControls.tsx'));

    // 匹配 button 自身的过小宽高类：h-4~h-7.5 / w-4~w-7.5，以及无 TouchTarget 的 32x32 小方钮 (h-8 + w-8 / size-8)
    const undersizedClassRe = /(?:^|[\s"'`])(?:(?:h|w)-(?:[456]|7(?:\.5)?)|size-(?:[4567]|8))(?=$|[\s"'`])/;
    const square32ReH = /(?:^|[\s"'`])h-8(?=$|[\s"'`])/;
    const square32ReW = /(?:^|[\s"'`])w-8(?=$|[\s"'`])/;
    const violations: string[] = [];

    for (const file of files) {
      const rel = path.relative(ROOT_DIR, file);
      const src = fs.readFileSync(file, 'utf8');
      for (const { line, tag, afterSlice } of extractButtonOpeningTags(src)) {
        if (tag.includes('data-board-cell') || tag.includes('data-inline-token')) {
          continue;
        }
        const hasTouchTargetChild = afterSlice.includes('<TouchTarget');
        const hasMicroClass = /(?:^|[\s"'`])(?:(?:h|w)-[456]|size-[456])(?=$|[\s"'`])/.test(tag);
        const isSquare32 = square32ReH.test(tag) && square32ReW.test(tag);
        if (
          hasMicroClass ||
          ((undersizedClassRe.test(tag) || isSquare32) && !hasTouchTargetChild)
        ) {
          violations.push(`${rel}:${line} -> ${tag.replace(/\s+/g, ' ').slice(0, 140)}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
