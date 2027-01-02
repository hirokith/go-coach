/**
 * 反馈截图二进制魔数校验、尺寸限制、动画拒绝与元数据剥离（纯 TS，零重依赖）
 *
 * 支持：静态 WebP / PNG / JPEG；
 * 拒绝：SVG / HTML / GIF / PDF / 未知格式 / 动画 APNG / 动态 WebP /
 *       非法宽高（32..2048px）/ 超 512 KiB / 声明 MIME 与魔数不符；
 * 剥离：PNG tEXt/iTXt/zTXt/eXIf/tIME、JPEG APP1–APP15/COM、WebP EXIF/XMP/ICCP。
 */
import {
  type FeedbackImageMime,
  isAllowedFeedbackMime,
  MAX_FEEDBACK_IMAGE_BYTES,
  MAX_FEEDBACK_IMAGE_DIM,
  MIN_FEEDBACK_IMAGE_DIM,
} from '../../shared/feedback';

export interface SanitizedFeedbackImage {
  bytes: Uint8Array;
  contentType: FeedbackImageMime;
  ext: 'webp' | 'png' | 'jpg';
  width: number;
  height: number;
}

export type ValidateFeedbackImageResult =
  | { ok: true; value: SanitizedFeedbackImage }
  | { ok: false; status: 400 | 413; code: 'feedback_invalid_image' | 'feedback_image_too_large' };

const asciiDecoder = new TextDecoder('ascii');
const asciiEncoder = new TextEncoder();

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

function invalidImage(): ValidateFeedbackImageResult {
  return { ok: false, status: 400, code: 'feedback_invalid_image' };
}

function validDims(width: number, height: number): boolean {
  return (
    Number.isInteger(width) &&
    Number.isInteger(height) &&
    width >= MIN_FEEDBACK_IMAGE_DIM &&
    height >= MIN_FEEDBACK_IMAGE_DIM &&
    width <= MAX_FEEDBACK_IMAGE_DIM &&
    height <= MAX_FEEDBACK_IMAGE_DIM
  );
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

function parseAndStripPng(bytes: Uint8Array): ValidateFeedbackImageResult {
  const sig = bytes.subarray(0, 8);
  const kept: Uint8Array[] = [sig];
  let offset = 8;
  let width = 0;
  let height = 0;
  let sawIhdr = false;
  let sawIdat = false;
  let idatBytes = 0;
  let sawIend = false;
  const stripTypes = new Set(['tEXt', 'iTXt', 'zTXt', 'eXIf', 'tIME']);

  while (offset + 8 <= bytes.byteLength) {
    const len = readU32BE(bytes, offset);
    const type = asciiDecoder.decode(bytes.subarray(offset + 4, offset + 8));
    const end = offset + 12 + len;
    if (end > bytes.byteLength) return invalidImage();
    if (type === 'IHDR') {
      if (len < 13) return invalidImage();
      width = readU32BE(bytes, offset + 8);
      height = readU32BE(bytes, offset + 12);
      sawIhdr = true;
    }
    if (type === 'IDAT') {
      sawIdat = true;
      idatBytes += len;
    }
    if (type === 'acTL') return invalidImage();
    if (!stripTypes.has(type)) {
      kept.push(bytes.subarray(offset, end));
    }
    offset = end;
    if (type === 'IEND') {
      sawIend = true;
      break;
    }
  }

  if (!sawIhdr || !sawIdat || idatBytes <= 0 || !sawIend || !validDims(width, height)) {
    return invalidImage();
  }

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

function parseAndStripJpeg(bytes: Uint8Array): ValidateFeedbackImageResult {
  const kept: Uint8Array[] = [bytes.subarray(0, 2)]; // SOI
  let offset = 2;
  let width = 0;
  let height = 0;
  let sawSof = false;
  let sawSos = false;
  let sawEoi = false;

  while (offset + 2 <= bytes.byteLength) {
    if (bytes[offset] !== 0xff) return invalidImage();
    while (offset < bytes.byteLength && bytes[offset] === 0xff) offset++;
    if (offset >= bytes.byteLength) break;
    const marker = bytes[offset]!;
    offset++;

    if (marker === 0xd9) {
      kept.push(new Uint8Array([0xff, 0xd9]));
      sawEoi = true;
      break;
    }
    if (marker === 0xda) {
      if (offset + 2 > bytes.byteLength) return invalidImage();
      const sosLen = readU16BE(bytes, offset);
      if (sosLen < 6 || offset + sosLen > bytes.byteLength) return invalidImage();
      const entropyStart = offset + sosLen;
      let end = bytes.byteLength;
      while (end > entropyStart + 2 && bytes[end - 1] === 0x00) {
        end--;
      }
      if (end < entropyStart + 3 || bytes[end - 2] !== 0xff || bytes[end - 1] !== 0xd9) {
        return invalidImage();
      }
      kept.push(bytes.subarray(offset - 2, end));
      sawSos = true;
      sawEoi = true;
      break;
    }
    if (offset + 2 > bytes.byteLength) return invalidImage();
    const segLen = readU16BE(bytes, offset);
    if (segLen < 2 || offset + segLen > bytes.byteLength) return invalidImage();

    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (segLen < 7) return invalidImage();
      height = readU16BE(bytes, offset + 3);
      width = readU16BE(bytes, offset + 5);
      sawSof = true;
    }

    const shouldStrip = (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;
    if (!shouldStrip) {
      kept.push(bytes.subarray(offset - 2, offset + segLen));
    }
    offset += segLen;
  }

  if (!sawSof || !sawSos || !sawEoi || !validDims(width, height)) return invalidImage();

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
    asciiDecoder.decode(bytes.subarray(0, 4)) === 'RIFF' &&
    asciiDecoder.decode(bytes.subarray(8, 12)) === 'WEBP'
  );
}

function parseAndStripWebp(bytes: Uint8Array): ValidateFeedbackImageResult {
  const riffSize = readU32LE(bytes, 4);
  if (riffSize < 12 || riffSize + 8 > bytes.byteLength) return invalidImage();

  let offset = 12;
  let width = 0;
  let height = 0;
  let sawDims = false;
  let sawBitstream = false;
  const chunks: Uint8Array[] = [];

  while (offset + 8 <= bytes.byteLength) {
    const fourcc = asciiDecoder.decode(bytes.subarray(offset, offset + 4));
    const size = readU32LE(bytes, offset + 4);
    const padded = size + (size & 1);
    const end = offset + 8 + padded;
    if (offset + 8 + size > bytes.byteLength) return invalidImage();
    const safeEnd = Math.min(end, bytes.byteLength);

    if (fourcc === 'ANIM' || fourcc === 'ANMF') return invalidImage();

    if (fourcc === 'VP8X' && size >= 10) {
      const flags = bytes[offset + 8]!;
      if ((flags & 0x02) !== 0) return invalidImage();
      width = readU24LE(bytes, offset + 12) + 1;
      height = readU24LE(bytes, offset + 15) + 1;
      sawDims = true;
      const clone = bytes.slice(offset, safeEnd);
      clone[8] = flags & ~0x2c;
      chunks.push(clone);
    } else if (fourcc === 'VP8L' && size >= 5) {
      sawBitstream = true;
      if (!sawDims && bytes[offset + 8] === 0x2f) {
        const b1 = bytes[offset + 9]!;
        const b2 = bytes[offset + 10]!;
        const b3 = bytes[offset + 11]!;
        const b4 = bytes[offset + 12]!;
        width = 1 + (((b2 & 0x3f) << 8) | b1);
        height = 1 + (((b4 & 0x0f) << 10) | (b3 << 2) | ((b2 & 0xc0) >>> 6));
        sawDims = true;
      }
      chunks.push(bytes.subarray(offset, safeEnd));
    } else if (fourcc === 'VP8 ' && size >= 10) {
      sawBitstream = true;
      if (
        !sawDims &&
        bytes[offset + 11] === 0x9d &&
        bytes[offset + 12] === 0x01 &&
        bytes[offset + 13] === 0x2a
      ) {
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

  if (!sawDims || !sawBitstream || !validDims(width, height)) return invalidImage();

  const body = concatBytes(chunks);
  const header = new Uint8Array(12);
  header.set(asciiEncoder.encode('RIFF'), 0);
  writeU32LE(header, 4, body.byteLength + 4);
  header.set(asciiEncoder.encode('WEBP'), 8);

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

export function validateAndSanitizeFeedbackImage(
  bytes: Uint8Array,
  declaredMime?: string | null,
): ValidateFeedbackImageResult {
  if (bytes.byteLength === 0) return invalidImage();
  if (bytes.byteLength > MAX_FEEDBACK_IMAGE_BYTES) {
    return { ok: false, status: 413, code: 'feedback_image_too_large' };
  }

  const normalizedMime = (declaredMime ?? '').trim().toLowerCase().split(';')[0] ?? '';
  if (normalizedMime && !isAllowedFeedbackMime(normalizedMime)) {
    return invalidImage();
  }

  const result = isWebp(bytes)
    ? parseAndStripWebp(bytes)
    : isPng(bytes)
      ? parseAndStripPng(bytes)
      : isJpeg(bytes)
        ? parseAndStripJpeg(bytes)
        : invalidImage();

  if (!result.ok) return result;
  if (normalizedMime && result.value.contentType !== normalizedMime) {
    return invalidImage();
  }
  if (result.value.bytes.byteLength > MAX_FEEDBACK_IMAGE_BYTES) {
    return { ok: false, status: 413, code: 'feedback_image_too_large' };
  }
  return result;
}
