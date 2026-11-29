import { ESPRESSO_LIMITS } from './constants.js';

// ~6.9M base64 chars covers <= 5 MiB binary plus small data-URL header.
export const MAX_BASE64_IMAGE_STRING_LEN =
  Math.ceil((ESPRESSO_LIMITS.MAX_REF_IMAGE_BYTES * 4) / 3) + 128;
const DATA_URL_PREFIX_RE = /^data:image\/(png|jpeg|jpg|webp);base64,/i;
const BASE64_BODY_RE = /^[A-Za-z0-9+/=\s]+$/;

export type DetectedImageMime = 'image/png' | 'image/jpeg' | 'image/webp';

/**
 * Inspects decoded leading magic bytes to strictly allow PNG, JPEG, or WebP.
 * Explicitly rejects SVG, XML, HTML, GIF, or arbitrary binary payloads.
 */
export function detectImageMagicBytes(bytes: Uint8Array): DetectedImageMime | null {
  if (bytes.byteLength < 12 || bytes.byteLength > ESPRESSO_LIMITS.MAX_REF_IMAGE_BYTES) {
    return null;
  }

  const b0 = bytes.at(0);
  const b1 = bytes.at(1);
  const b2 = bytes.at(2);
  const b3 = bytes.at(3);
  const b4 = bytes.at(4);
  const b5 = bytes.at(5);
  const b6 = bytes.at(6);
  const b7 = bytes.at(7);

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    b0 === 0x89 &&
    b1 === 0x50 &&
    b2 === 0x4e &&
    b3 === 0x47 &&
    b4 === 0x0d &&
    b5 === 0x0a &&
    b6 === 0x1a &&
    b7 === 0x0a
  ) {
    return 'image/png';
  }

  // JPEG: FF D8 FF
  if (b0 === 0xff && b1 === 0xd8 && b2 === 0xff) {
    return 'image/jpeg';
  }

  // WebP: "RIFF" .... "WEBP"
  const b8 = bytes.at(8);
  const b9 = bytes.at(9);
  const b10 = bytes.at(10);
  const b11 = bytes.at(11);
  if (
    b0 === 0x52 &&
    b1 === 0x49 &&
    b2 === 0x46 &&
    b3 === 0x46 &&
    b8 === 0x57 &&
    b9 === 0x45 &&
    b10 === 0x42 &&
    b11 === 0x50
  ) {
    return 'image/webp';
  }

  return null;
}

export function stripImageDataUrlPrefix(input: string): string {
  return input.trim().replace(DATA_URL_PREFIX_RE, '');
}

export function decodeBase64ToBytes(rawInput: string): Uint8Array | null {
  const clean = stripImageDataUrlPrefix(rawInput).replace(/\s+/g, '');
  if (clean.length === 0 || clean.length > MAX_BASE64_IMAGE_STRING_LEN || !BASE64_BODY_RE.test(clean)) {
    return null;
  }
  try {
    if (typeof Buffer !== 'undefined') {
      const buf = Buffer.from(clean, 'base64');
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    }
    const binary = globalThis.atob(clean);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      out.fill(binary.charCodeAt(i), i, i + 1);
    }
    return out;
  } catch {
    return null;
  }
}
