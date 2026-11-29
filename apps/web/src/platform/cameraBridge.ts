import { Capacitor } from '@capacitor/core';
import { Camera, CameraResultType, CameraSource } from '@capacitor/camera';
import {
  ESPRESSO_LIMITS,
  decodeBase64ToBytes,
  detectImageMagicBytes,
  type DetectedImageMime,
} from '@fingertip/shared';

export type CameraFacingMode = 'environment' | 'user';

export interface CapturedPhoto {
  readonly imageBase64: string;
  readonly width: number;
  readonly height: number;
  readonly mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  readonly source: 'capacitor' | 'webcam' | 'file';
}

const DEFAULT_MAX_EDGE_PX = 1024;
const DEFAULT_JPEG_QUALITY = 0.8;
const MAX_RAW_FILE_BYTES = ESPRESSO_LIMITS.MAX_REF_IMAGE_BYTES * 5;

class CameraBridgeError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'CameraBridgeError';
  }
}

interface DrawableEncodingParams {
  readonly naturalWidth: number;
  readonly naturalHeight: number;
  readonly draw: (ctx: CanvasRenderingContext2D, width: number, height: number) => void;
  readonly preferredMime: DetectedImageMime;
  readonly maxEdgePx: number;
  readonly quality: number;
  readonly source: CapturedPhoto['source'];
}

export function isNativeCapacitor(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

function clampEdge(value: number): number {
  if (!Number.isFinite(value) || value < 64) {
    return DEFAULT_MAX_EDGE_PX;
  }
  return Math.min(2048, Math.round(value));
}

function clampQuality(value: number): number {
  if (!Number.isFinite(value)) {
    return DEFAULT_JPEG_QUALITY;
  }
  return Math.min(0.95, Math.max(0.3, value));
}

function computeScaledSize(width: number, height: number, maxEdgePx: number): { width: number; height: number } {
  const safeW = Math.max(1, Math.round(width));
  const safeH = Math.max(1, Math.round(height));
  const longest = Math.max(safeW, safeH);
  if (longest <= maxEdgePx) {
    return { width: safeW, height: safeH };
  }
  const scale = maxEdgePx / longest;
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
  };
}

function encodeCanvasWithinLimit(
  canvas: HTMLCanvasElement,
  preferredMime: DetectedImageMime,
  initialQuality: number
): { dataUrl: string; mimeType: DetectedImageMime } {
  const targetMime: DetectedImageMime = preferredMime === 'image/png' ? 'image/jpeg' : preferredMime;
  const qualitySteps = [initialQuality, Math.min(initialQuality, 0.7), 0.55, 0.42];

  for (const quality of qualitySteps) {
    const dataUrl = canvas.toDataURL(targetMime, quality);
    const bytes = decodeBase64ToBytes(dataUrl);
    if (bytes !== null) {
      const detected = detectImageMagicBytes(bytes);
      if (detected !== null && bytes.byteLength <= ESPRESSO_LIMITS.MAX_REF_IMAGE_BYTES) {
        return { dataUrl, mimeType: detected };
      }
    }
  }

  const fallbackUrl = canvas.toDataURL('image/jpeg', 0.4);
  const fallbackBytes = decodeBase64ToBytes(fallbackUrl);
  const fallbackDetected = fallbackBytes !== null ? detectImageMagicBytes(fallbackBytes) : null;
  if (
    fallbackBytes === null ||
    fallbackDetected === null ||
    fallbackBytes.byteLength > ESPRESSO_LIMITS.MAX_REF_IMAGE_BYTES
  ) {
    throw new CameraBridgeError(
      'Could not encode captured image within the 5 MB limit. Capture a closer frame and try again.'
    );
  }
  return { dataUrl: fallbackUrl, mimeType: fallbackDetected };
}

function encodeDrawableToCapturedPhoto(params: DrawableEncodingParams): CapturedPhoto {
  const maxEdge = clampEdge(params.maxEdgePx);
  const clampedQuality = clampQuality(params.quality);
  const scaled = computeScaledSize(params.naturalWidth, params.naturalHeight, maxEdge);

  const canvas = document.createElement('canvas');
  canvas.width = scaled.width;
  canvas.height = scaled.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new CameraBridgeError('Canvas 2D context is unavailable on this device.');
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, scaled.width, scaled.height);
  params.draw(ctx, scaled.width, scaled.height);

  const encoded = encodeCanvasWithinLimit(canvas, params.preferredMime, clampedQuality);
  return {
    imageBase64: encoded.dataUrl,
    width: scaled.width,
    height: scaled.height,
    mimeType: encoded.mimeType,
    source: params.source,
  };
}

async function decodeFileToImageSource(
  file: File
): Promise<{ width: number; height: number; draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void; close: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        width: bitmap.width,
        height: bitmap.height,
        draw: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
        close: () => bitmap.close(),
      };
    } catch {
      // Fall back to HTMLImageElement for Safari/WebView edge cases.
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Unsupported file or corrupted image. Use a PNG, JPEG or WebP photo.'));
      el.src = objectUrl;
    });
    return {
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
      close: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

export async function resizeImageFileToDataUrl(
  file: File,
  maxEdgePx = DEFAULT_MAX_EDGE_PX,
  quality = DEFAULT_JPEG_QUALITY
): Promise<CapturedPhoto> {
  if (file.size === 0 || file.size > MAX_RAW_FILE_BYTES) {
    throw new Error('File exceeds the 5 MB image limit. Choose a smaller PNG, JPEG or WebP photo.');
  }

  // Strictly validate magic bytes before decoding — rejects SVG/XML/HTML disguised as images.
  const headerSlice = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const detectedMime = detectImageMagicBytes(headerSlice);
  if (detectedMime === null) {
    throw new Error('Unsupported file format. Use a PNG, JPEG or WebP photo up to 5 MB.');
  }

  const source = await decodeFileToImageSource(file);

  try {
    return encodeDrawableToCapturedPhoto({
      naturalWidth: source.width,
      naturalHeight: source.height,
      draw: source.draw,
      preferredMime: detectedMime,
      maxEdgePx,
      quality,
      source: 'file',
    });
  } finally {
    source.close();
  }
}

async function captureViaNativeCapacitor(): Promise<CapturedPhoto> {
  const photo = await Camera.getPhoto({
    quality: 80,
    width: DEFAULT_MAX_EDGE_PX,
    height: DEFAULT_MAX_EDGE_PX,
    allowEditing: false,
    correctOrientation: true,
    resultType: CameraResultType.Base64,
    source: CameraSource.Camera,
  });

  if (!photo.base64String) {
    throw new Error('No photo returned from device camera. Capture again or select a file.');
  }

  const bytes = decodeBase64ToBytes(photo.base64String);
  if (bytes === null) {
    throw new Error('Captured photo could not be decoded. Capture again.');
  }
  const detected = detectImageMagicBytes(bytes);
  if (detected === null) {
    throw new Error('Unsupported camera image format. Capture again in JPEG, PNG or WebP.');
  }

  const dataUrl = `data:${detected};base64,${photo.base64String}`;

  // Measure actual dimensions without keeping unrevoked URLs.
  let width = DEFAULT_MAX_EDGE_PX;
  let height = DEFAULT_MAX_EDGE_PX;
  try {
    const blob = new Blob([bytes.slice()], { type: detected });
    const probe = await decodeFileToImageSource(new File([blob], 'capture.jpg', { type: detected }));
    width = probe.width;
    height = probe.height;
    probe.close();
  } catch {
    // Keep nominal 1024x1024 dimensions if probing fails.
  }

  return {
    imageBase64: dataUrl,
    width,
    height,
    mimeType: detected,
    source: 'capacitor',
  };
}

export function stopMediaStream(stream: MediaStream | null | undefined): void {
  if (!stream) {
    return;
  }
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // Ignore already-stopped media tracks.
    }
  }
}

export async function openLiveCameraStream(
  facingMode: CameraFacingMode = 'environment'
): Promise<MediaStream> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.getUserMedia !== 'function'
  ) {
    throw new CameraBridgeError(
      'Camera capture is unavailable in this browser. Choose an image file instead.'
    );
  }

  let stream: MediaStream | null = null;
  try {
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: facingMode },
          width: { ideal: 1280 },
          height: { ideal: 960 },
        },
        audio: false,
      });
    } catch (primaryErr: unknown) {
      const errName = primaryErr instanceof DOMException ? primaryErr.name : '';
      if (errName === 'OverconstrainedError' || errName === 'ConstraintNotSatisfiedError') {
        stream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: false,
        });
      } else {
        throw primaryErr;
      }
    }

    if (stream.getVideoTracks().length === 0) {
      stopMediaStream(stream);
      throw new CameraBridgeError(
        'Camera stream returned no video track. Choose an image file instead.'
      );
    }

    return stream;
  } catch (err: unknown) {
    stopMediaStream(stream);
    if (err instanceof CameraBridgeError) {
      throw err;
    }
    throw new CameraBridgeError(
      'Camera access was not granted. Choose a PNG, JPEG or WebP file instead.',
      { cause: err }
    );
  }
}

export function captureFrameFromVideo(
  videoEl: HTMLVideoElement,
  maxEdgePx = DEFAULT_MAX_EDGE_PX,
  quality = DEFAULT_JPEG_QUALITY
): CapturedPhoto {
  const naturalW = videoEl.videoWidth;
  const naturalH = videoEl.videoHeight;
  if (
    !Number.isFinite(naturalW) ||
    !Number.isFinite(naturalH) ||
    naturalW < 16 ||
    naturalH < 16 ||
    videoEl.readyState < 2
  ) {
    throw new CameraBridgeError(
      'Camera preview is not ready yet. Wait a moment and capture again.'
    );
  }

  return encodeDrawableToCapturedPhoto({
    naturalWidth: naturalW,
    naturalHeight: naturalH,
    draw: (ctx, width, height) => ctx.drawImage(videoEl, 0, 0, width, height),
    preferredMime: 'image/jpeg',
    maxEdgePx,
    quality,
    source: 'webcam',
  });
}

async function captureViaWebcam(): Promise<CapturedPhoto> {
  let stream: MediaStream | null = null;
  let video: HTMLVideoElement | null = null;
  try {
    stream = await openLiveCameraStream('environment');

    const videoEl = document.createElement('video');
    video = videoEl;
    videoEl.muted = true;
    videoEl.playsInline = true;
    videoEl.srcObject = stream;

    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        reject(new CameraBridgeError('Camera preview timed out. Choose an image file instead.'));
      }, 6_000);
      videoEl.onloadedmetadata = () => {
        window.clearTimeout(timer);
        resolve();
      };
      videoEl.onerror = () => {
        window.clearTimeout(timer);
        reject(
          new CameraBridgeError('Camera stream failed to initialize. Choose an image file instead.')
        );
      };
    });

    await videoEl.play();
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });

    return captureFrameFromVideo(videoEl, DEFAULT_MAX_EDGE_PX, DEFAULT_JPEG_QUALITY);
  } catch (err: unknown) {
    if (err instanceof CameraBridgeError) {
      throw err;
    }
    throw new CameraBridgeError(
      'Camera access was not granted. Choose a PNG, JPEG or WebP file instead.',
      { cause: err }
    );
  } finally {
    if (video) {
      video.srcObject = null;
    }
    stopMediaStream(stream);
  }
}

export async function captureFromCameraOrFile(file?: File): Promise<CapturedPhoto> {
  if (file) {
    return resizeImageFileToDataUrl(file);
  }
  if (isNativeCapacitor()) {
    return captureViaNativeCapacitor();
  }
  return captureViaWebcam();
}
