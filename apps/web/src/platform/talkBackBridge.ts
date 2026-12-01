import { Capacitor, WebPlugin, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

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

interface TalkBackBridgePlugin {
  setCanvasRegion(options: CanvasRegionBounds): Promise<void>;
  addListener(
    eventName: 'directHover',
    listener: (event: DirectHoverEvent) => void
  ): Promise<PluginListenerHandle>;
}

const INACTIVE_REGION: CanvasRegionBounds = {
  active: false,
  leftFrac: 0,
  topFrac: 0,
  rightFrac: 0,
  bottomFrac: 0,
};

class TalkBackBridgeWeb extends WebPlugin {
  async setCanvasRegion(_options: CanvasRegionBounds): Promise<void> {}
}

const TalkBackBridge = registerPlugin<TalkBackBridgePlugin>('TalkBackBridge', {
  web: () => new TalkBackBridgeWeb(),
});

const hoverListeners = new Set<(event: DirectHoverEvent) => void>();
let hoverHandle: PluginListenerHandle | null = null;
let hoverAttaching = false;
let hoverEpoch = 0;

function hasAndroidBridge(): boolean {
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

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

function sanitizeBounds(b: CanvasRegionBounds): CanvasRegionBounds {
  if (!b.active || ![b.leftFrac, b.topFrac, b.rightFrac, b.bottomFrac].every(Number.isFinite)) {
    return INACTIVE_REGION;
  }
  const [leftFrac, topFrac, rightFrac, bottomFrac] = [b.leftFrac, b.topFrac, b.rightFrac, b.bottomFrac].map(clamp01);
  return leftFrac! < rightFrac! && topFrac! < bottomFrac!
    ? { active: true, leftFrac: leftFrac!, topFrac: topFrac!, rightFrac: rightFrac!, bottomFrac: bottomFrac! }
    : INACTIVE_REGION;
}

function sanitizeHoverEvent(raw: unknown): DirectHoverEvent | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const c = raw as Record<string, unknown>;
  const phase = c['phase'];
  const x = c['xFrac'];
  const y = c['yFrac'];
  if (
    (phase !== 'start' && phase !== 'move' && phase !== 'end') ||
    typeof x !== 'number' || !Number.isFinite(x) ||
    typeof y !== 'number' || !Number.isFinite(y)
  ) {
    return null;
  }
  const ts = c['timestampMs'];
  return {
    phase,
    xFrac: clamp01(x),
    yFrac: clamp01(y),
    timestampMs: typeof ts === 'number' && Number.isFinite(ts)
      ? ts
      : typeof performance !== 'undefined' ? performance.now() : Date.now(),
  };
}

export async function setTalkBackCanvasRegion(bounds: CanvasRegionBounds): Promise<void> {
  if (!hasAndroidBridge()) return;
  try {
    await TalkBackBridge.setCanvasRegion(sanitizeBounds(bounds));
  } catch {
    // Ignore native bridge failure.
  }
}

export function subscribeTalkBackDirectHover(listener: (event: DirectHoverEvent) => void): () => void {
  if (!hasAndroidBridge()) return () => {};
  let disposed = false;
  hoverListeners.add(listener);

  if (hoverHandle === null && !hoverAttaching) {
    hoverAttaching = true;
    const epoch = hoverEpoch;
    try {
      void TalkBackBridge.addListener('directHover', (raw) => {
        if (epoch !== hoverEpoch || hoverListeners.size === 0) return;
        const event = sanitizeHoverEvent(raw);
        if (!event) return;
        for (const fn of [...hoverListeners]) fn(event);
      })
        .then((handle) => {
          if (epoch !== hoverEpoch || hoverListeners.size === 0) {
            void handle.remove().catch(() => {});
            return;
          }
          hoverAttaching = false;
          hoverHandle = handle;
        })
        .catch(() => {
          if (epoch === hoverEpoch) hoverAttaching = false;
        });
    } catch {
      if (epoch === hoverEpoch) hoverAttaching = false;
    }
  }

  return () => {
    if (disposed) return;
    disposed = true;
    hoverListeners.delete(listener);
    if (hoverListeners.size === 0) {
      hoverEpoch += 1;
      hoverAttaching = false;
      const handle = hoverHandle;
      hoverHandle = null;
      if (handle) void handle.remove().catch(() => {});
    }
  };
}
