import {
  Capacitor,
  WebPlugin,
  registerPlugin,
  type PluginListenerHandle,
} from '@capacitor/core';

export interface DirectHoverEvent {
  readonly phase: 'start' | 'move' | 'end';
  readonly xFrac: number;
  readonly yFrac: number;
  readonly timestampMs: number;
}

export interface CanvasRegionBounds {
  readonly active: boolean;
  readonly leftFrac: number;
  readonly topFrac: number;
  readonly rightFrac: number;
  readonly bottomFrac: number;
}

export interface TalkBackState {
  readonly touchExplorationEnabled: boolean;
  readonly screenReaderEnabled: boolean;
  readonly platform: 'android' | 'ios' | 'web';
}

interface TalkBackBridgePluginInterface {
  getState(): Promise<TalkBackState>;
  setCanvasRegion(options: CanvasRegionBounds): Promise<void>;
  addListener(
    eventName: 'directHover',
    listenerFunc: (event: DirectHoverEvent) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'stateChange',
    listenerFunc: (state: TalkBackState) => void,
  ): Promise<PluginListenerHandle>;
}

const FALLBACK_TALKBACK_STATE: TalkBackState = {
  touchExplorationEnabled: false,
  screenReaderEnabled: false,
  platform: 'web',
};

const INACTIVE_CANVAS_REGION: CanvasRegionBounds = {
  active: false,
  leftFrac: 0,
  topFrac: 0,
  rightFrac: 0,
  bottomFrac: 0,
};

class TalkBackBridgeWeb extends WebPlugin {
  async getState(): Promise<TalkBackState> {
    return FALLBACK_TALKBACK_STATE;
  }

  async setCanvasRegion(_options: CanvasRegionBounds): Promise<void> {
    // No-op on web; Android native TalkBackBridgePlugin handles Explore-by-Touch hover interception.
  }
}

const TalkBackBridge = registerPlugin<TalkBackBridgePluginInterface>(
  'TalkBackBridge',
  {
    web: () => new TalkBackBridgeWeb(),
  },
);

type HoverListener = (event: DirectHoverEvent) => void;
type StateChangeListener = (state: TalkBackState) => void;

const hoverListeners = new Set<HoverListener>();
let hoverNativeHandle: PluginListenerHandle | null = null;
let hoverNativeAttaching = false;
let hoverAttachEpoch = 0;

const stateListeners = new Set<StateChangeListener>();
let stateNativeHandle: PluginListenerHandle | null = null;
let stateNativeAttaching = false;
let stateAttachEpoch = 0;

function isAndroidBridgeAvailable(): boolean {
  try {
    return (
      Capacitor.isNativePlatform() &&
      Capacitor.getPlatform() === 'android' &&
      Capacitor.isPluginAvailable('TalkBackBridge')
    );
  } catch {
    return false;
  }
}

function clampUnit(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function sanitizeCanvasRegionBounds(bounds: CanvasRegionBounds): CanvasRegionBounds {
  if (
    !bounds.active ||
    !Number.isFinite(bounds.leftFrac) ||
    !Number.isFinite(bounds.topFrac) ||
    !Number.isFinite(bounds.rightFrac) ||
    !Number.isFinite(bounds.bottomFrac)
  ) {
    return INACTIVE_CANVAS_REGION;
  }

  const leftFrac = clampUnit(bounds.leftFrac);
  const topFrac = clampUnit(bounds.topFrac);
  const rightFrac = clampUnit(bounds.rightFrac);
  const bottomFrac = clampUnit(bounds.bottomFrac);

  if (leftFrac >= rightFrac || topFrac >= bottomFrac) {
    return INACTIVE_CANVAS_REGION;
  }

  return {
    active: true,
    leftFrac,
    topFrac,
    rightFrac,
    bottomFrac,
  };
}

function sanitizeDirectHoverEvent(raw: unknown): DirectHoverEvent | null {
  if (typeof raw !== 'object' || raw === null) {
    return null;
  }
  const candidate = raw as Record<string, unknown>;
  const phase = candidate['phase'];
  if (phase !== 'start' && phase !== 'move' && phase !== 'end') {
    return null;
  }

  const rawX = candidate['xFrac'];
  const rawY = candidate['yFrac'];
  if (
    typeof rawX !== 'number' ||
    !Number.isFinite(rawX) ||
    typeof rawY !== 'number' ||
    !Number.isFinite(rawY)
  ) {
    return null;
  }

  const rawTs = candidate['timestampMs'];
  const timestampMs =
    typeof rawTs === 'number' && Number.isFinite(rawTs)
      ? rawTs
      : typeof performance !== 'undefined'
        ? performance.now()
        : Date.now();

  return {
    phase,
    xFrac: clampUnit(rawX),
    yFrac: clampUnit(rawY),
    timestampMs,
  };
}

function sanitizeTalkBackState(raw: unknown): TalkBackState {
  if (typeof raw !== 'object' || raw === null) {
    return FALLBACK_TALKBACK_STATE;
  }
  const candidate = raw as Record<string, unknown>;
  const touchExplorationEnabled = Boolean(candidate['touchExplorationEnabled']);
  const screenReaderEnabled = Boolean(candidate['screenReaderEnabled']) || touchExplorationEnabled;
  const rawPlatform = candidate['platform'];
  const platform: TalkBackState['platform'] =
    rawPlatform === 'android' || rawPlatform === 'ios' || rawPlatform === 'web'
      ? rawPlatform
      : 'web';

  return {
    touchExplorationEnabled,
    screenReaderEnabled,
    platform,
  };
}

function ensureHoverNativeListener(): void {
  if (hoverNativeHandle !== null || hoverNativeAttaching || !isAndroidBridgeAvailable()) {
    return;
  }
  hoverNativeAttaching = true;
  const epoch = hoverAttachEpoch;

  try {
    void TalkBackBridge.addListener('directHover', (rawEvent) => {
      if (epoch !== hoverAttachEpoch || hoverListeners.size === 0) {
        return;
      }
      const event = sanitizeDirectHoverEvent(rawEvent);
      if (!event) {
        return;
      }
      for (const listener of [...hoverListeners]) {
        listener(event);
      }
    })
      .then((handle) => {
        if (epoch !== hoverAttachEpoch || hoverListeners.size === 0) {
          void handle.remove().catch(() => {});
          return;
        }
        hoverNativeAttaching = false;
        hoverNativeHandle = handle;
      })
      .catch(() => {
        if (epoch === hoverAttachEpoch) {
          hoverNativeAttaching = false;
        }
      });
  } catch {
    if (epoch === hoverAttachEpoch) {
      hoverNativeAttaching = false;
    }
  }
}

function detachHoverNativeListener(): void {
  hoverAttachEpoch += 1;
  hoverNativeAttaching = false;
  const handle = hoverNativeHandle;
  hoverNativeHandle = null;
  if (handle !== null) {
    void handle.remove().catch(() => {});
  }
}

function ensureStateNativeListener(): void {
  if (stateNativeHandle !== null || stateNativeAttaching || !isAndroidBridgeAvailable()) {
    return;
  }
  stateNativeAttaching = true;
  const epoch = stateAttachEpoch;

  try {
    void TalkBackBridge.addListener('stateChange', (rawState) => {
      if (epoch !== stateAttachEpoch || stateListeners.size === 0) {
        return;
      }
      const state = sanitizeTalkBackState(rawState);
      for (const listener of [...stateListeners]) {
        listener(state);
      }
    })
      .then((handle) => {
        if (epoch !== stateAttachEpoch || stateListeners.size === 0) {
          void handle.remove().catch(() => {});
          return;
        }
        stateNativeAttaching = false;
        stateNativeHandle = handle;
      })
      .catch(() => {
        if (epoch === stateAttachEpoch) {
          stateNativeAttaching = false;
        }
      });
  } catch {
    if (epoch === stateAttachEpoch) {
      stateNativeAttaching = false;
    }
  }
}

function detachStateNativeListener(): void {
  stateAttachEpoch += 1;
  stateNativeAttaching = false;
  const handle = stateNativeHandle;
  stateNativeHandle = null;
  if (handle !== null) {
    void handle.remove().catch(() => {});
  }
}

export async function getTalkBackState(): Promise<TalkBackState> {
  if (!isAndroidBridgeAvailable()) {
    return FALLBACK_TALKBACK_STATE;
  }
  try {
    const raw = await TalkBackBridge.getState();
    return sanitizeTalkBackState(raw);
  } catch {
    return FALLBACK_TALKBACK_STATE;
  }
}

export async function setTalkBackCanvasRegion(bounds: CanvasRegionBounds): Promise<void> {
  if (!isAndroidBridgeAvailable()) {
    return;
  }
  try {
    const sanitized = sanitizeCanvasRegionBounds(bounds);
    await TalkBackBridge.setCanvasRegion(sanitized);
  } catch {
    // Never throw from layout/dialog effects if native bridge is unavailable.
  }
}

export function subscribeTalkBackDirectHover(
  listener: (event: DirectHoverEvent) => void,
): () => void {
  if (!isAndroidBridgeAvailable()) {
    return () => {};
  }

  let disposed = false;
  hoverListeners.add(listener);
  ensureHoverNativeListener();

  return () => {
    if (disposed) {
      return;
    }
    disposed = true;
    hoverListeners.delete(listener);
    if (hoverListeners.size === 0) {
      detachHoverNativeListener();
    }
  };
}

export function subscribeTalkBackStateChange(
  listener: (state: TalkBackState) => void,
): () => void {
  if (!isAndroidBridgeAvailable()) {
    return () => {};
  }

  let disposed = false;
  stateListeners.add(listener);
  ensureStateNativeListener();

  return () => {
    if (disposed) {
      return;
    }
    disposed = true;
    stateListeners.delete(listener);
    if (stateListeners.size === 0) {
      detachStateNativeListener();
    }
  };
}
