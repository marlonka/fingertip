import {
  Capacitor,
  WebPlugin,
  registerPlugin,
  type PluginListenerHandle,
} from '@capacitor/core';

/**
 * Mobile audio session & external-mirror routing bridge:
 *
 * 1. Safari-only Audio Session API guard (`navigator.audioSession`; absent in Chromium/Android WebView):
 *    WebKit rejects `getUserMedia({ audio })` with `InvalidStateError` while session type is
 *    'playback', so 'playback' is only applied while no microphone capture is held.
 * 2. Android USB-C / REMOTE_SUBMIX stage audio mirror bridge (`StageAudioBridge` Capacitor plugin):
 *    Detects when `scrcpy` (or another REMOTE_SUBMIX mirror) is capturing device audio so WebView
 *    stays in `MODE_NORMAL` (skipping `VOICE_COMMUNICATION` speaker-pinning) and uses `playback`
 *    latency hint (avoiding speaker-pinned AAudio MMAP streams).
 */
type AudioSessionType = 'auto' | 'playback' | 'play-and-record';

interface AudioSessionNavigator {
  audioSession?: { type: string };
}

interface StageAudioMirrorState {
  readonly externalAudioMirror: boolean;
}

interface StageAudioBridgePluginInterface {
  getState(): Promise<StageAudioMirrorState>;
  addListener(
    eventName: 'mirrorStateChange',
    listenerFunc: (event: StageAudioMirrorState) => void,
  ): Promise<PluginListenerHandle>;
}

class StageAudioBridgeWeb extends WebPlugin {
  async getState(): Promise<StageAudioMirrorState> {
    return { externalAudioMirror: false };
  }
}

const StageAudioBridge = registerPlugin<StageAudioBridgePluginInterface>(
  'StageAudioBridge',
  {
    web: () => new StageAudioBridgeWeb(),
  },
);

type ExternalAudioMirrorListener = (active: boolean) => void;

let captureHolds = 0;
let externalAudioMirrorActive = false;
const mirrorListeners = new Set<ExternalAudioMirrorListener>();
let mirrorNativeHandle: PluginListenerHandle | null = null;
let mirrorNativeAttaching = false;
let mirrorAttachEpoch = 0;

function isAndroidStageAudioBridgeAvailable(): boolean {
  try {
    return (
      Capacitor.isNativePlatform() &&
      Capacitor.getPlatform() === 'android' &&
      Capacitor.isPluginAvailable('StageAudioBridge')
    );
  } catch {
    return false;
  }
}

function parseExternalAudioMirrorFlag(raw: unknown): boolean | null {
  if (typeof raw !== 'object' || raw === null) {
    return null;
  }
  const value = (raw as Record<string, unknown>)['externalAudioMirror'];
  return typeof value === 'boolean' ? value : null;
}

export function setExternalAudioMirrorState(active: boolean): void {
  const next = Boolean(active);
  if (externalAudioMirrorActive === next) {
    return;
  }
  externalAudioMirrorActive = next;
  for (const listener of [...mirrorListeners]) {
    try {
      listener(next);
    } catch {
      // Isolate subscriber errors so other audio engines still recycle cleanly.
    }
  }
}

export function isExternalAudioMirrorActive(): boolean {
  return externalAudioMirrorActive;
}

/**
 * Returns `'playback'` while Android REMOTE_SUBMIX audio mirroring is active so Chromium WebView
 * opens a standard mixer track (routable to REMOTE_SUBMIX / HDMI) instead of speaker-pinned AAudio MMAP.
 */
export function getPreferredAudioLatencyHint(): AudioContextLatencyCategory {
  return externalAudioMirrorActive ? 'playback' : 'interactive';
}

export async function refreshExternalAudioMirrorState(): Promise<boolean> {
  if (!isAndroidStageAudioBridgeAvailable()) {
    return externalAudioMirrorActive;
  }
  try {
    const raw = await StageAudioBridge.getState();
    const parsed = parseExternalAudioMirrorFlag(raw);
    if (parsed !== null) {
      setExternalAudioMirrorState(parsed);
    }
  } catch {
    // Keep last known state if native bridge query fails.
  }
  return externalAudioMirrorActive;
}

function ensureMirrorNativeListener(): void {
  if (mirrorNativeHandle !== null || mirrorNativeAttaching || !isAndroidStageAudioBridgeAvailable()) {
    return;
  }
  mirrorNativeAttaching = true;
  const epoch = mirrorAttachEpoch;

  try {
    void StageAudioBridge.addListener('mirrorStateChange', (rawEvent) => {
      if (epoch !== mirrorAttachEpoch || mirrorListeners.size === 0) {
        return;
      }
      const parsed = parseExternalAudioMirrorFlag(rawEvent);
      if (parsed !== null) {
        setExternalAudioMirrorState(parsed);
      }
    })
      .then((handle) => {
        if (epoch !== mirrorAttachEpoch || mirrorListeners.size === 0) {
          void handle.remove().catch(() => undefined);
          return;
        }
        mirrorNativeAttaching = false;
        mirrorNativeHandle = handle;
      })
      .catch(() => {
        if (epoch === mirrorAttachEpoch) {
          mirrorNativeAttaching = false;
        }
      });
  } catch {
    if (epoch === mirrorAttachEpoch) {
      mirrorNativeAttaching = false;
    }
  }
}

function detachMirrorNativeListener(): void {
  mirrorAttachEpoch += 1;
  mirrorNativeAttaching = false;
  const handle = mirrorNativeHandle;
  mirrorNativeHandle = null;
  if (handle !== null) {
    void handle.remove().catch(() => undefined);
  }
}

export function subscribeExternalAudioMirror(
  listener: ExternalAudioMirrorListener,
): () => void {
  let disposed = false;
  mirrorListeners.add(listener);
  ensureMirrorNativeListener();
  if (isAndroidStageAudioBridgeAvailable()) {
    void refreshExternalAudioMirrorState();
  }

  return () => {
    if (disposed) {
      return;
    }
    disposed = true;
    mirrorListeners.delete(listener);
    if (mirrorListeners.size === 0) {
      detachMirrorNativeListener();
    }
  };
}

// Prime mirror state immediately on Android native boot so the very first AudioContext
// created on touch already chooses the right latencyHint when scrcpy is pre-connected.
if (isAndroidStageAudioBridgeAvailable()) {
  void refreshExternalAudioMirrorState();
}

function setAudioSessionType(type: AudioSessionType): void {
  if (typeof navigator === 'undefined') {
    return;
  }
  const session = (navigator as AudioSessionNavigator).audioSession;
  if (!session || session.type === type) {
    return;
  }
  try {
    session.type = type;
  } catch {
    // Ignore unsupported audioSession transitions.
  }
}

/** Requests loudspeaker 'playback' routing; ignored while a microphone capture hold is active. */
export function requestPlaybackAudioSession(): void {
  if (captureHolds > 0) {
    return;
  }
  setAudioSessionType('playback');
}

/**
 * Switches to 'play-and-record' so microphone capture is permitted and keeps touch-driven
 * playback requests from reverting it. Call the returned function once capture has stopped.
 */
export function acquireCaptureAudioSession(): () => void {
  captureHolds += 1;
  setAudioSessionType('play-and-record');
  let released = false;
  return () => {
    if (released) {
      return;
    }
    released = true;
    captureHolds = Math.max(0, captureHolds - 1);
  };
}
