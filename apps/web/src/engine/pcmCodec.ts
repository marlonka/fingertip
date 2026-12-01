import { getPreferredAudioLatencyHint } from '../platform/audioSession';

export function base64ToUint8Array(base64: string): Uint8Array {
  try {
    const binary = globalThis.atob(base64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
    return out;
  } catch {
    return new Uint8Array(0);
  }
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x4000) {
    const sub = bytes.subarray(i, Math.min(bytes.length, i + 0x4000));
    let piece = '';
    for (let j = 0; j < sub.length; j += 1) piece += String.fromCharCode(sub[j] ?? 0);
    binary += piece;
  }
  return globalThis.btoa(binary);
}

export function decodePcm16OrWavToFloat32(
  bytes: Uint8Array,
  defaultSampleRate: number,
  parseWavHeader = true
): { samples: Float32Array<ArrayBuffer>; sampleRate: number } {
  let offset = 0;
  let sampleRate = defaultSampleRate;
  let end = bytes.byteLength;

  if (
    parseWavHeader &&
    bytes.byteLength > 44 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
  ) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const rate = view.getUint32(24, true);
    if (rate >= 8_000 && rate <= 96_000) sampleRate = rate;
    offset = 44;
    for (let cur = 12; cur + 8 <= bytes.byteLength; ) {
      const size = view.getUint32(cur + 4, true);
      if (bytes[cur] === 0x64 && bytes[cur + 1] === 0x61 && bytes[cur + 2] === 0x74 && bytes[cur + 3] === 0x61) {
        offset = cur + 8;
        if (size > 0 && offset + size <= bytes.byteLength) end = offset + size;
        break;
      }
      cur += 8 + size + (size % 2);
    }
  }

  const count = Math.floor(Math.max(0, end - offset) / 2);
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, count * 2);
  const samples = new Float32Array(new ArrayBuffer(count * 4));
  for (let i = 0; i < count; i += 1) samples[i] = view.getInt16(i * 2, true) / 32768;
  return { samples, sampleRate };
}

export function createBrowserAudioContext(preferredSampleRate?: number): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  const latencyHint = getPreferredAudioLatencyHint();
  if (typeof preferredSampleRate === 'number' && Number.isFinite(preferredSampleRate) && preferredSampleRate >= 8_000) {
    try {
      return new Ctor({ sampleRate: preferredSampleRate, latencyHint });
    } catch {
      // Fall back to hardware sample rate.
    }
  }
  try {
    return new Ctor({ latencyHint });
  } catch {
    return null;
  }
}
