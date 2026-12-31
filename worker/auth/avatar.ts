/**
 * 头像二进制魔数校验、宽高限制、动画拒绝与元数据剥离（纯 TS，零外部重依赖）
 *
 * 支持：WebP / PNG / JPEG；
 * 拒绝：SVG / GIF / HTML / 动画 WebP / 非法宽高（须 32..512px）/ 超 512 KiB；
 * 剥离：PNG tEXt/iTXt/zTXt/eXIf、JPEG APP1–APP15/COM、WebP EXIF/XMP。
 */
import { MAX_AVATAR_BYTES, MAX_AVATAR_DIM, MIN_AVATAR_DIM } from '../../shared/account';

export interface SanitizedAvatar {
  bytes: Uint8Array;
  contentType: 'image/webp' | 'image/png' | 'image/jpeg';
  ext: 'webp' | 'png' | 'jpg';
  width: number;
  height: number;
}

const textDecoder = new TextDecoder('ascii');
const textEncoder = new TextEncoder();

function readU16BE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset]! << 8) | bytes[offset + 1]!;
}

function readU24LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset]! | (bytes[offset + 1]! << 8) | (bytes[offset + 2]! << 16);
}

function readU32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset]! << 24) |
      (bytes[offset + 1]! << 16) |
      (bytes[offset + 2]! << 8) |
      bytes[offset + 3]!) >>>
    0
  );
}

function readU32LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset]! |
      (bytes[offset + 1]! << 8) |
      (bytes[offset + 2]! << 16) |
      (bytes[offset + 3]! << 24)) >>>
    0
  );
}

function writeU32LE(bytes: Uint8Array, offset: number, val: number): void {
  bytes[offset] = val & 0xff;
  bytes[offset + 1] = (val >>> 8) & 0xff;
  bytes[offset + 2] = (val >>> 16) & 0xff;
  bytes[offset + 3] = (val >>> 24) & 0xff;
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.byteLength;
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}

function validateDims(width: number, height: number): string | null {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    return '无法读取图片尺寸，请换一张图片';
  }
  if (width < MIN_AVATAR_DIM || height < MIN_AVATAR_DIM) {
    return `头像尺寸过小（最小 ${MIN_AVATAR_DIM}×${MIN_AVATAR_DIM}）`;
  }
  if (width > MAX_AVATAR_DIM || height > MAX_AVATAR_DIM) {
    return `头像尺寸超出限制（最大 ${MAX_AVATAR_DIM}×${MAX_AVATAR_DIM}）`;
  }
  return null;
}

function isPng(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 33 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  );
}

function parseAndStripPng(
  bytes: Uint8Array,
): { ok: true; value: SanitizedAvatar } | { ok: false; error: string } {
  const sig = bytes.subarray(0, 8);
  const kept: Uint8Array[] = [sig];
  let offset = 8;
  let width = 0;
  let height = 0;
  let sawIhdr = false;
  let sawIend = false;
  const stripTypes = new Set(['tEXt', 'iTXt', 'zTXt', 'eXIf', 'tIME']);

  while (offset + 8 <= bytes.byteLength) {
    const len = readU32BE(bytes, offset);
    const type = textDecoder.decode(bytes.subarray(offset + 4, offset + 8));
    const end = offset + 12 + len;
    if (end > bytes.byteLength) {
      return { ok: false, error: 'PNG 图片数据不完整' };
    }
    if (type === 'IHDR') {
      if (len < 13) return { ok: false, error: 'PNG 文件头损坏' };
      width = readU32BE(bytes, offset + 8);
      height = readU32BE(bytes, offset + 12);
      sawIhdr = true;
    }
    if (type === 'acTL') {
      return { ok: false, error: '暂不支持动态 APNG 头像' };
    }
    if (!stripTypes.has(type)) {
      kept.push(bytes.subarray(offset, end));
    }
    offset = end;
    if (type === 'IEND') {
      sawIend = true;
      break;
    }
  }

  if (!sawIhdr || !sawIend) {
    return { ok: false, error: '无效的 PNG 图片' };
  }
  const dimErr = validateDims(width, height);
  if (dimErr) return { ok: false, error: dimErr };

  return {
    ok: true,
    value: {
      bytes: concatBytes(kept),
      contentType: 'image/png',
      ext: 'png',
      width,
      height,
    },
  };
}

function isJpeg(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

function parseAndStripJpeg(
  bytes: Uint8Array,
): { ok: true; value: SanitizedAvatar } | { ok: false; error: string } {
  const kept: Uint8Array[] = [bytes.subarray(0, 2)]; // SOI
  let offset = 2;
  let width = 0;
  let height = 0;
  let sawSof = false;

  while (offset + 2 <= bytes.byteLength) {
    if (bytes[offset] !== 0xff) {
      return { ok: false, error: '无效的 JPEG 图片结构' };
    }
    while (offset < bytes.byteLength && bytes[offset] === 0xff) offset++;
    if (offset >= bytes.byteLength) break;
    const marker = bytes[offset]!;
    offset++;

    if (marker === 0xd9) {
      // EOI
      kept.push(new Uint8Array([0xff, 0xd9]));
      break;
    }
    if (marker === 0xda) {
      // SOS：保留剩余熵编码图像数据直至结尾
      kept.push(bytes.subarray(offset - 2));
      break;
    }
    if (offset + 2 > bytes.byteLength) {
      return { ok: false, error: 'JPEG 段长度越界' };
    }
    const segLen = readU16BE(bytes, offset);
    if (segLen < 2 || offset + segLen > bytes.byteLength) {
      return { ok: false, error: 'JPEG 图片数据损坏' };
    }

    // SOF0 / SOF1 / SOF2 读取宽高
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (segLen < 7) return { ok: false, error: 'JPEG 帧头损坏' };
      height = readU16BE(bytes, offset + 3);
      width = readU16BE(bytes, offset + 5);
      sawSof = true;
    }

    // 剥离 APP1–APP15 (EXIF / XMP / IPTC / ICC) 与 COM 注释
    const shouldStrip = (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;
    if (!shouldStrip) {
      kept.push(bytes.subarray(offset - 2, offset + segLen));
    }
    offset += segLen;
  }

  if (!sawSof) return { ok: false, error: '无效的 JPEG 图片' };
  const dimErr = validateDims(width, height);
  if (dimErr) return { ok: false, error: dimErr };

  return {
    ok: true,
    value: {
      bytes: concatBytes(kept),
      contentType: 'image/jpeg',
      ext: 'jpg',
      width,
      height,
    },
  };
}

function isWebp(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 16 &&
    textDecoder.decode(bytes.subarray(0, 4)) === 'RIFF' &&
    textDecoder.decode(bytes.subarray(8, 12)) === 'WEBP'
  );
}

function parseAndStripWebp(
  bytes: Uint8Array,
): { ok: true; value: SanitizedAvatar } | { ok: false; error: string } {
  let offset = 12;
  let width = 0;
  let height = 0;
  let sawDims = false;
  const chunks: Uint8Array[] = [];

  while (offset + 8 <= bytes.byteLength) {
    const fourcc = textDecoder.decode(bytes.subarray(offset, offset + 4));
    const size = readU32LE(bytes, offset + 4);
    const padded = size + (size & 1);
    const end = offset + 8 + padded;
    if (offset + 8 + size > bytes.byteLength) {
      return { ok: false, error: 'WebP 图片数据不完整' };
    }
    const safeEnd = Math.min(end, bytes.byteLength);

    if (fourcc === 'ANIM' || fourcc === 'ANMF') {
      return { ok: false, error: '暂不支持动态 WebP 头像' };
    }

    if (fourcc === 'VP8X' && size >= 10) {
      const flags = bytes[offset + 8]!;
      if ((flags & 0x02) !== 0) {
        return { ok: false, error: '暂不支持动态 WebP 头像' };
      }
      width = readU24LE(bytes, offset + 12) + 1;
      height = readU24LE(bytes, offset + 15) + 1;
      sawDims = true;
      // 清除 VP8X 中的 EXIF/XMP/ICCP 标志位
      const clone = bytes.slice(offset, safeEnd);
      clone[8] = flags & ~0x2c;
      chunks.push(clone);
    } else if (fourcc === 'VP8L' && size >= 5 && !sawDims) {
      if (bytes[offset + 8] === 0x2f) {
        const b1 = bytes[offset + 9]!;
        const b2 = bytes[offset + 10]!;
        const b3 = bytes[offset + 11]!;
        const b4 = bytes[offset + 12]!;
        width = 1 + (((b2 & 0x3f) << 8) | b1);
        height = 1 + (((b4 & 0x0f) << 10) | (b3 << 2) | ((b2 & 0xc0) >>> 6));
        sawDims = true;
      }
      chunks.push(bytes.subarray(offset, safeEnd));
    } else if (fourcc === 'VP8 ' && size >= 10 && !sawDims) {
      if (bytes[offset + 11] === 0x9d && bytes[offset + 12] === 0x01 && bytes[offset + 13] === 0x2a) {
        width = (bytes[offset + 14]! | (bytes[offset + 15]! << 8)) & 0x3fff;
        height = (bytes[offset + 16]! | (bytes[offset + 17]! << 8)) & 0x3fff;
        sawDims = true;
      }
      chunks.push(bytes.subarray(offset, safeEnd));
    } else if (fourcc === 'EXIF' || fourcc === 'XMP ' || fourcc === 'ICCP') {
      // 剥离元数据块
    } else {
      chunks.push(bytes.subarray(offset, safeEnd));
    }

    offset = safeEnd;
  }

  if (!sawDims) return { ok: false, error: '无效的 WebP 图片' };
  const dimErr = validateDims(width, height);
  if (dimErr) return { ok: false, error: dimErr };

  const body = concatBytes(chunks);
  const header = new Uint8Array(12);
  header.set(textEncoder.encode('RIFF'), 0);
  writeU32LE(header, 4, body.byteLength + 4);
  header.set(textEncoder.encode('WEBP'), 8);

  return {
    ok: true,
    value: {
      bytes: concatBytes([header, body]),
      contentType: 'image/webp',
      ext: 'webp',
      width,
      height,
    },
  };
}

export function validateAndSanitizeAvatar(
  bytes: Uint8Array,
): { ok: true; value: SanitizedAvatar } | { ok: false; error: string } {
  if (bytes.byteLength === 0) {
    return { ok: false, error: '请选择头像图片' };
  }
  if (bytes.byteLength > MAX_AVATAR_BYTES) {
    return { ok: false, error: `头像文件过大（最大 ${Math.floor(MAX_AVATAR_BYTES / 1024)} KB）` };
  }
  if (isWebp(bytes)) return parseAndStripWebp(bytes);
  if (isPng(bytes)) return parseAndStripPng(bytes);
  if (isJpeg(bytes)) return parseAndStripJpeg(bytes);
  return { ok: false, error: '仅支持 JPEG、PNG 或 WebP 格式的静态图片' };
}
