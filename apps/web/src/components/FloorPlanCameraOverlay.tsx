import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type JSX,
} from 'react';
import {
  captureFrameFromVideo,
  openLiveCameraStream,
  resizeImageFileToDataUrl,
  stopMediaStream,
  type CapturedPhoto,
} from '../platform/cameraBridge';

const FLOOR_PLAN_MAX_EDGE_PX = 1600;
const FLOOR_PLAN_JPEG_QUALITY = 0.88;
const VIDEO_READY_WAIT_MS = 2500;

type CameraState = 'starting' | 'live' | 'unavailable';

export interface FloorPlanCameraApi {
  captureFrame(): Promise<CapturedPhoto>;
}

export interface FloorPlanCameraOverlayProps {
  readonly open: boolean;
  readonly busy?: boolean;
  readonly statusText?: string;
  readonly onCaptured: (photo: CapturedPhoto) => void;
  readonly onClose: () => void;
  readonly onCaptureApiReady?: (api: FloorPlanCameraApi | null) => void;
}

async function waitForVideoReady(videoEl: HTMLVideoElement, timeoutMs: number): Promise<void> {
  if (videoEl.readyState >= 2 && videoEl.videoWidth > 15 && videoEl.videoHeight > 15) {
    return;
  }
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      videoEl.removeEventListener('loadeddata', onReady);
      videoEl.removeEventListener('canplay', onReady);
      if (err) {
        reject(err);
      } else {
        resolve();
      }
    };
    const onReady = () => {
      if (videoEl.readyState >= 2 && videoEl.videoWidth > 15 && videoEl.videoHeight > 15) {
        finish();
      }
    };
    const timer = window.setTimeout(() => {
      finish(new Error('Camera preview is not ready yet. Wait a moment and try again.'));
    }, timeoutMs);
    videoEl.addEventListener('loadeddata', onReady);
    videoEl.addEventListener('canplay', onReady);
    onReady();
  });
}

function resolveBottomStatus(
  statusText: string | undefined,
  errorText: string | null,
  busy: boolean,
  cameraState: CameraState
): string {
  if (statusText && statusText.trim().length > 0) {
    return statusText;
  }
  if (errorText) {
    return errorText;
  }
  if (busy) {
    return 'Reading floor plan';
  }
  if (cameraState === 'starting') {
    return 'Starting camera';
  }
  if (cameraState === 'unavailable') {
    return 'Camera unavailable — choose a photo';
  }
  return 'Point at floor plan — say capture or tap';
}

export function FloorPlanCameraOverlay({
  open,
  busy = false,
  statusText,
  onCaptured,
  onClose,
  onCaptureApiReady,
}: FloorPlanCameraOverlayProps): JSX.Element | null {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const liveStreamRef = useRef<MediaStream | null>(null);
  const streamStartPromiseRef = useRef<Promise<void> | null>(null);
  const streamEpochRef = useRef<number>(0);
  const mountedRef = useRef<boolean>(false);
  const capturingRef = useRef<boolean>(false);
  const busyRef = useRef<boolean>(busy);
  busyRef.current = busy;

  const [cameraState, setCameraState] = useState<CameraState>('starting');
  const [errorText, setErrorText] = useState<string | null>(null);

  const stopLiveCamera = useCallback(() => {
    streamEpochRef.current += 1;
    streamStartPromiseRef.current = null;
    const activeStream = liveStreamRef.current;
    liveStreamRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    stopMediaStream(activeStream);
  }, []);

  const startLiveCamera = useCallback((): Promise<void> => {
    stopLiveCamera();
    const epoch = streamEpochRef.current;

    if (
      !mountedRef.current ||
      (typeof document !== 'undefined' && document.visibilityState === 'hidden')
    ) {
      return Promise.resolve();
    }

    setCameraState('starting');
    setErrorText(null);
    const run = (async () => {
      try {
        const stream = await openLiveCameraStream('environment');
        if (
          !mountedRef.current ||
          streamEpochRef.current !== epoch ||
          (typeof document !== 'undefined' && document.visibilityState === 'hidden')
        ) {
          stopMediaStream(stream);
          return;
        }

        const videoEl = videoRef.current;
        if (!videoEl) {
          stopMediaStream(stream);
          setCameraState('unavailable');
          return;
        }

        liveStreamRef.current = stream;
        videoEl.srcObject = stream;
        await videoEl.play().catch(() => undefined);

        if (!mountedRef.current || streamEpochRef.current !== epoch) {
          stopMediaStream(stream);
          if (liveStreamRef.current === stream) {
            liveStreamRef.current = null;
          }
          return;
        }

        setCameraState('live');
      } catch {
        if (mountedRef.current && streamEpochRef.current === epoch) {
          setCameraState('unavailable');
        }
      } finally {
        if (streamEpochRef.current === epoch) {
          streamStartPromiseRef.current = null;
        }
      }
    })();

    streamStartPromiseRef.current = run;
    return run;
  }, [stopLiveCamera]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopLiveCamera();
    };
  }, [stopLiveCamera]);

  useEffect(() => {
    if (!open) {
      stopLiveCamera();
      setErrorText(null);
      setCameraState('starting');
      return;
    }

    void startLiveCamera();

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        stopLiveCamera();
      } else {
        void startLiveCamera();
      }
    };
    const handlePageHide = () => {
      stopLiveCamera();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    const handleNativeBack = (event: Event) => {
      event.preventDefault();
      onClose();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('fingertip:back', handleNativeBack);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('fingertip:back', handleNativeBack);
      stopLiveCamera();
    };
  }, [open, onClose, startLiveCamera, stopLiveCamera]);

  const captureFrameInternal = useCallback(async (): Promise<CapturedPhoto> => {
    if (busyRef.current || capturingRef.current) {
      throw new Error('Floor plan capture is already in progress.');
    }
    capturingRef.current = true;
    try {
      if (streamStartPromiseRef.current) {
        await streamStartPromiseRef.current;
      }
      const videoEl = videoRef.current;
      if (!videoEl || !liveStreamRef.current) {
        throw new Error('Camera is unavailable. Choose a floor plan photo instead.');
      }
      await waitForVideoReady(videoEl, VIDEO_READY_WAIT_MS);
      return captureFrameFromVideo(videoEl, FLOOR_PLAN_MAX_EDGE_PX, FLOOR_PLAN_JPEG_QUALITY);
    } finally {
      capturingRef.current = false;
    }
  }, []);

  const captureFrameRef = useRef(captureFrameInternal);
  captureFrameRef.current = captureFrameInternal;

  const cameraApi = useMemo<FloorPlanCameraApi>(
    () => ({
      captureFrame: () => captureFrameRef.current(),
    }),
    []
  );

  useEffect(() => {
    if (!open) {
      onCaptureApiReady?.(null);
      return;
    }
    onCaptureApiReady?.(cameraApi);
    return () => {
      onCaptureApiReady?.(null);
    };
  }, [open, onCaptureApiReady, cameraApi]);

  const handleViewfinderTap = useCallback(async () => {
    if (busyRef.current || capturingRef.current || cameraState !== 'live') {
      return;
    }
    setErrorText(null);
    try {
      const photo = await captureFrameInternal();
      if (!mountedRef.current) return;
      onCaptured(photo);
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Could not capture frame. Try again or choose a photo.';
      setErrorText(msg);
    }
  }, [cameraState, captureFrameInternal, onCaptured]);

  const handleFileChange = useCallback(
    async (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = '';
      if (!file || busyRef.current || capturingRef.current) {
        return;
      }
      if (file.type === 'image/svg+xml') {
        setErrorText('Use a PNG, JPEG, or WebP floor plan photo.');
        return;
      }
      capturingRef.current = true;
      setErrorText(null);
      try {
        const photo = await resizeImageFileToDataUrl(
          file,
          FLOOR_PLAN_MAX_EDGE_PX,
          FLOOR_PLAN_JPEG_QUALITY
        );
        if (!mountedRef.current) return;
        onCaptured(photo);
      } catch (err: unknown) {
        if (!mountedRef.current) return;
        const msg =
          err instanceof Error && err.message
            ? err.message
            : 'Unsupported photo format. Use a PNG, JPEG, or WebP file.';
        setErrorText(msg);
      } finally {
        capturingRef.current = false;
      }
    },
    [onCaptured]
  );

  if (!open) {
    return null;
  }

  const bottomStatus = resolveBottomStatus(statusText, errorText, busy, cameraState);

  const cornerBorderClass = busy
    ? 'border-[#FFCF22]'
    : 'border-[#FFFFFF]';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Floor plan camera"
      data-ft-modal-overlay="true"
      data-ft-floorplan-camera="true"
      lang="en"
      className="fixed inset-0 z-40 flex h-[100dvh] w-screen flex-col bg-[#111111] text-[#FFFFFF]"
    >
      {/* Slim 40px top bar */}
      <div className="f13-safe-top shrink-0 border-b-[0.5px] border-[#595959] bg-[#111111]">
        <div className="flex h-[40px] w-full items-center justify-between px-3">
          <span className="text-[0.875rem] font-medium leading-none tracking-[0.24px] text-[#FFFFFF]">
            Floor plan camera
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close camera"
            className="flex h-[40px] items-center border-l-[0.5px] border-[#595959] pl-3 text-[0.8125rem] font-normal leading-none tracking-[0.24px] text-[#FFFFFF] transition-colors duration-150 hover:text-[#FFCF22]"
          >
            Close
          </button>
        </div>
      </div>

      {/* Edge-to-edge viewfinder stage */}
      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-[#111111]">
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          aria-hidden="true"
          className={`pointer-events-none h-full w-full object-cover ${
            cameraState === 'live' ? 'opacity-100' : 'opacity-0'
          }`}
        />

        {/* Subtle 0.5px F13 corner framing hairlines */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-6 sm:inset-10"
        >
          <span
            className={`absolute left-0 top-0 h-6 w-6 border-l-[0.5px] border-t-[0.5px] ${cornerBorderClass}`}
          />
          <span
            className={`absolute right-0 top-0 h-6 w-6 border-r-[0.5px] border-t-[0.5px] ${cornerBorderClass}`}
          />
          <span
            className={`absolute bottom-0 left-0 h-6 w-6 border-b-[0.5px] border-l-[0.5px] ${cornerBorderClass}`}
          />
          <span
            className={`absolute bottom-0 right-0 h-6 w-6 border-b-[0.5px] border-r-[0.5px] ${cornerBorderClass}`}
          />
        </div>

        {/* Full-area tap-to-capture hit target when camera is live */}
        {cameraState !== 'unavailable' ? (
          <button
            type="button"
            disabled={busy || cameraState !== 'live'}
            onClick={() => void handleViewfinderTap()}
            aria-label={busy ? 'Reading floor plan' : 'Capture floor plan'}
            className="absolute inset-0 z-10 h-full w-full cursor-pointer border-0 bg-transparent p-0 focus-visible:outline-2 focus-visible:outline-offset-[-4px] focus-visible:outline-[#FFCF22] disabled:cursor-default"
          />
        ) : (
          <div className="relative z-10 flex flex-col items-center gap-4 px-6 text-center">
            <p className="m-0 text-[0.875rem] font-normal leading-[1.35] tracking-[0.24px] text-[#BFBFBF]">
              Camera unavailable on this device.
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[48px] rounded-none border-[0.5px] border-[#8C8C8C] bg-[#FFCF22] px-5 text-[0.875rem] font-medium leading-[1.35] tracking-[0.24px] text-[#111111] hover:bg-[#FFDC5E] disabled:bg-[#595959] disabled:text-[#BFBFBF]"
            >
              Choose photo
            </button>
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          onChange={(e) => void handleFileChange(e)}
          aria-label="Choose floor plan photo"
          className="sr-only"
        />
      </div>

      {/* Bottom hairline status bar */}
      <div
        role={errorText ? 'alert' : 'status'}
        aria-live="polite"
        className={`f13-safe-bottom shrink-0 border-t-[0.5px] px-4 py-3 text-center text-[0.875rem] font-normal leading-[1.35] tracking-[0.24px] ${
          busy
            ? 'border-[#FFCF22] bg-[#111111] text-[#FFCF22]'
            : 'border-[#595959] bg-[#111111] text-[#FFFFFF]'
        }`}
      >
        {bottomStatus}
      </div>
    </div>
  );
}

export default FloorPlanCameraOverlay;
