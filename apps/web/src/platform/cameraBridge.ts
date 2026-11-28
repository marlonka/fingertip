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
    throw new Error('Could not encode captured image within the 5 MB limit. Capture a closer frame and try again.');
  }
  return { dataUrl: fallbackUrl, mimeType: fallbackDetected };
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

  const maxEdge = clampEdge(maxEdgePx);
  const clampedQuality = clampQuality(quality);
  const source = await decodeFileToImageSource(file);

  try {
    const scaled = computeScaledSize(source.width, source.height, maxEdge);
    const canvas = document.createElement('canvas');
    canvas.width = scaled.width;
    canvas.height = scaled.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context is unavailable on this device.');
    }
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, scaled.width, scaled.height);
    source.draw(ctx, scaled.width, scaled.height);

    const encoded = encodeCanvasWithinLimit(canvas, detectedMime, clampedQuality);
    return {
      imageBase64: encoded.dataUrl,
      width: scaled.width,
      height: scaled.height,
      mimeType: encoded.mimeType,
      source: 'file',
    };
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
    throw new Error('Camera capture is unavailable in this browser. Choose an image file instead.');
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
      throw new Error('Camera stream returned no video track. Choose an image file instead.');
    }

    return stream;
  } catch (err: unknown) {
    stopMediaStream(stream);
    if (err instanceof Error && err.message.includes('Choose an image file')) {
      throw err;
    }
    throw new Error('Camera access was not granted. Choose a PNG, JPEG or WebP file instead.', {
      cause: err,
    });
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
    throw new Error('Camera preview is not ready yet. Wait a moment and capture again.');
  }

  const maxEdge = clampEdge(maxEdgePx);
  const clampedQuality = clampQuality(quality);
  const scaled = computeScaledSize(naturalW, naturalH, maxEdge);

  const canvas = document.createElement('canvas');
  canvas.width = scaled.width;
  canvas.height = scaled.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context is unavailable on this device.');
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, scaled.width, scaled.height);
  ctx.drawImage(videoEl, 0, 0, scaled.width, scaled.height);

  const encoded = encodeCanvasWithinLimit(canvas, 'image/jpeg', clampedQuality);
  return {
    imageBase64: encoded.dataUrl,
    width: scaled.width,
    height: scaled.height,
    mimeType: encoded.mimeType,
    source: 'webcam',
  };
}

async function captureViaWebcam(): Promise<CapturedPhoto> {
  let stream: MediaStream | null = null;
  let video: HTMLVideoElement | null = null;
  try {
    stream = await openLiveCameraStream('environment');

    video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;

    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        reject(new Error('Camera preview timed out. Choose an image file instead.'));
      }, 6_000);
      if (!video) {
        window.clearTimeout(timer);
        reject(new Error('Camera stream failed to initialize. Choose an image file instead.'));
        return;
      }
      video.onloadedmetadata = () => {
        window.clearTimeout(timer);
        resolve();
      };
      video.onerror = () => {
        window.clearTimeout(timer);
        reject(new Error('Camera stream failed to initialize. Choose an image file instead.'));
      };
    });

    await video.play();
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });

    return captureFrameFromVideo(video, DEFAULT_MAX_EDGE_PX, DEFAULT_JPEG_QUALITY);
  } catch (err) {
    if (err instanceof Error && err.message.includes('Choose an image file')) {
      throw err;
    }
    throw new Error('Camera access was not granted. Choose a PNG, JPEG or WebP file instead.', {
      cause: err,
    });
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
