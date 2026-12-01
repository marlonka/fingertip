import { registerPlugin } from '@capacitor/core';
import {
  clampBpm, clampDurationMs, clampUnit, sanitizeHapticMaterial,
  type HapticCapabilities, type TactileHapticsPluginInterface,
} from './nativeHapticsTypes.js';
import { TactileHapticsWeb } from './nativeHapticsWeb.js';

const TactileHaptics = registerPlugin<TactileHapticsPluginInterface>('TactileHaptics', {
  web: () => new TactileHapticsWeb(),
});

const FALLBACK_CAPS: HapticCapabilities = {
  platform: 'web', supported: false, hasLraComposition: false, hasCoreHaptics: false, hasWebVibrate: false,
};

const safe = async (fn: () => Promise<void>): Promise<void> => {
  try { await fn(); } catch { /* Never throw into 120Hz touch loops. */ }
};

export const nativeHaptics: TactileHapticsPluginInterface = {
  edgeTick: (o) => safe(() => {
    const tier = o.tier === 'outer' || o.tier === 'inner' || o.tier === 'dock' ? o.tier : undefined;
    return TactileHaptics.edgeTick({
      intensity: clampUnit(o.intensity, 0.7),
      sharpness: clampUnit(o.sharpness ?? 0.85, 0.85),
      ...(o.durationMs !== undefined ? { durationMs: clampDurationMs(o.durationMs, 18) } : {}),
      ...(tier !== undefined ? { tier } : {}),
    });
  }),
  surfaceTexture: (o) => safe(() => TactileHaptics.surfaceTexture({
    intensity: clampUnit(o.intensity, 0.45),
    sharpness: clampUnit(o.sharpness, 0.5),
    material: sanitizeHapticMaterial(o.material),
    velocityNorm: clampUnit(o.velocityNorm ?? 0.5, 0.5),
    durationMs: clampDurationMs(o.durationMs, 24),
  })),
  heartbeat: (o) => safe(() => TactileHaptics.heartbeat({
    bpm: clampBpm(o.bpm, 72),
    intensity: clampUnit(o.intensity ?? 0.7, 0.7),
  })),
  hazardPulse: (o) => safe(() => TactileHaptics.hazardPulse({
    intensity: clampUnit(o.intensity, 0.85),
    severity: o.severity === 'hot' ? 'hot' : 'caution',
  })),
  stop: () => safe(() => TactileHaptics.stop()),
  getCapabilities: async () => {
    try { return await TactileHaptics.getCapabilities(); } catch { return FALLBACK_CAPS; }
  },
};

export { TactileHaptics };
export type {
  EdgeTickOptions, HapticCapabilities, HazardPulseOptions, HeartbeatOptions,
  SurfaceTextureOptions, TactileEdgeTier, TactileHapticsPluginInterface,
} from './nativeHapticsTypes.js';
