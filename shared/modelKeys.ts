/**
 * 模型权重 R2 键名映射纯函数（前后端与 Node 单测共用，零虚拟模块依赖）
 */

export function resolveUpstreamModelStoreKey(requestedKey: string): string {
  return requestedKey.endsWith('.f16.bin.gz')
    ? requestedKey.replace(/\.f16\.bin\.gz$/, '.bin.gz')
    : requestedKey;
}
