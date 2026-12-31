/**
 * 模型权重 R2 键名映射纯函数（前后端与 Node 单测共用，零虚拟模块依赖）
 */

export const ALLOWED_KATAGO_MODEL_KEYS: ReadonlySet<string> = new Set([
  'kata1-b18c384nbt.f16.bin.gz',
  'kata1-b18c384nbt.bin.gz',
  'b18c384nbt-humanv0.f16.bin.gz',
  'b18c384nbt-humanv0.bin.gz',
]);

export function isAllowedKataGoModelKey(key: string): boolean {
  return ALLOWED_KATAGO_MODEL_KEYS.has(key);
}

export function resolveUpstreamModelStoreKey(requestedKey: string): string {
  return requestedKey.endsWith('.f16.bin.gz')
    ? requestedKey.replace(/\.f16\.bin\.gz$/, '.bin.gz')
    : requestedKey;
}
