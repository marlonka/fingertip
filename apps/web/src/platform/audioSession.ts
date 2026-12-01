import { Capacitor, WebPlugin, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

type AudioSessionType = 'auto' | 'playback' | 'play-and-record';
interface StageAudioMirrorState {
  readonly externalAudioMirror: boolean;
}
interface StageAudioBridgePlugin {
  getState(): Promise<StageAudioMirrorState>;
  addListener(
    eventName: 'mirrorStateChange',
    listener: (event: StageAudioMirrorState) => void
  ): Promise<PluginListenerHandle>;
}

class StageAudioBridgeWeb extends WebPlugin {
  async getState(): Promise<StageAudioMirrorState> {
    return { externalAudioMirror: false };
  }
}

const StageAudioBridge = registerPlugin<StageAudioBridgePlugin>('StageAudioBridge', {
  web: () => new StageAudioBridgeWeb(),
});

type ExternalAudioMirrorListener = (active: boolean) => void;

let captureHolds = 0;
let externalAudioMirrorActive = false;
const mirrorListeners = new Set<ExternalAudioMirrorListener>();
let mirrorHandle: PluginListenerHandle | null = null;
let mirrorAttaching = false;
let mirrorEpoch = 0;

function hasAndroidBridge(): boolean {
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

const parseMirrorFlag = (raw: unknown): boolean | null => {
  const val = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>)['externalAudioMirror'] : null;
  return typeof val === 'boolean' ? val : null;
};

export function setExternalAudioMirrorState(active: boolean): void {
  const next = Boolean(active);
  if (externalAudioMirrorActive === next) return;
  externalAudioMirrorActive = next;
  for (const listener of [...mirrorListeners]) {
    try {
      listener(next);
    } catch {
      // Isolate subscriber errors.
    }
  }
}

export const isExternalAudioMirrorActive = (): boolean => externalAudioMirrorActive;

export const getPreferredAudioLatencyHint = (): AudioContextLatencyCategory =>
  externalAudioMirrorActive ? 'playback' : 'interactive';

export async function refreshExternalAudioMirrorState(): Promise<boolean> {
  if (!hasAndroidBridge()) return externalAudioMirrorActive;
  try {
    const parsed = parseMirrorFlag(await StageAudioBridge.getState());
    if (parsed !== null) setExternalAudioMirrorState(parsed);
  } catch {
    // Keep last known state.
  }
  return externalAudioMirrorActive;
}

export function subscribeExternalAudioMirror(listener: ExternalAudioMirrorListener): () => void {
  let disposed = false;
  mirrorListeners.add(listener);

  if (mirrorHandle === null && !mirrorAttaching && hasAndroidBridge()) {
    mirrorAttaching = true;
    const epoch = mirrorEpoch;
    try {
      void StageAudioBridge.addListener('mirrorStateChange', (raw) => {
        if (epoch !== mirrorEpoch || mirrorListeners.size === 0) return;
        const parsed = parseMirrorFlag(raw);
        if (parsed !== null) setExternalAudioMirrorState(parsed);
      })
        .then((handle) => {
          if (epoch !== mirrorEpoch || mirrorListeners.size === 0) {
            void handle.remove().catch(() => undefined);
            return;
          }
          mirrorAttaching = false;
          mirrorHandle = handle;
        })
        .catch(() => {
          if (epoch === mirrorEpoch) mirrorAttaching = false;
        });
    } catch {
      if (epoch === mirrorEpoch) mirrorAttaching = false;
    }
  }
  if (hasAndroidBridge()) void refreshExternalAudioMirrorState();

  return () => {
    if (disposed) return;
    disposed = true;
    mirrorListeners.delete(listener);
    if (mirrorListeners.size === 0) {
      mirrorEpoch += 1;
      mirrorAttaching = false;
      const handle = mirrorHandle;
      mirrorHandle = null;
      if (handle) void handle.remove().catch(() => undefined);
    }
  };
}

if (hasAndroidBridge()) void refreshExternalAudioMirrorState();

function setAudioSessionType(type: AudioSessionType): void {
  if (typeof navigator === 'undefined') return;
  const session = (navigator as { audioSession?: { type: string } }).audioSession;
  if (!session || session.type === type) return;
  try {
    session.type = type;
  } catch {
    // Ignore unsupported audioSession transitions.
  }
}

export function requestPlaybackAudioSession(): void {
  if (captureHolds === 0) setAudioSessionType('playback');
}

export function acquireCaptureAudioSession(): () => void {
  captureHolds += 1;
  setAudioSessionType('play-and-record');
  let released = false;
  return () => {
    if (released) return;
    released = true;
    captureHolds = Math.max(0, captureHolds - 1);
  };
}
