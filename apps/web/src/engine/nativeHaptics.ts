import { registerPlugin } from '@capacitor/core';
import {
  clampBpm,
  clampDurationMs,
  clampUnit,
  sanitizeHapticMaterial,
  type EdgeTickOptions,
  type HapticCapabilities,
  type HazardPulseOptions,
  type HeartbeatOptions,
  type SurfaceTextureOptions,
  type TactileHapticsPluginInterface,
} from './nativeHapticsTypes.js';
import { TactileHapticsWeb } from './nativeHapticsWeb.js';

const TactileHaptics = registerPlugin<TactileHapticsPluginInterface>(
  'TactileHaptics',
  {
    web: () => new TactileHapticsWeb(),
  },
);

const FALLBACK_CAPABILITIES: HapticCapabilities = {
  platform: 'web',
  supported: false,
  hasLraComposition: false,
  hasCoreHaptics: false,
  hasWebVibrate: false,
};

export const nativeHaptics: TactileHapticsPluginInterface = {
  async edgeTick(options: EdgeTickOptions): Promise<void> {
    try {
      const tier: EdgeTickOptions['tier'] =
        options.tier === 'outer' || options.tier === 'inner' || options.tier === 'dock'
          ? options.tier
          : undefined;
      const sanitized: EdgeTickOptions = {
        intensity: clampUnit(options.intensity, 0.7),
        sharpness: clampUnit(options.sharpness ?? 0.85, 0.85),
        ...(options.durationMs !== undefined
          ? { durationMs: clampDurationMs(options.durationMs, 18) }
          : {}),
        ...(tier !== undefined ? { tier } : {}),
      };
      await TactileHaptics.edgeTick(sanitized);
    } catch {
      // Never throw into 120Hz touch loops if native haptics are unavailable.
    }
  },

  async surfaceTexture(options: SurfaceTextureOptions): Promise<void> {
    try {
      const sanitized: SurfaceTextureOptions = {
        intensity: clampUnit(options.intensity, 0.45),
        sharpness: clampUnit(options.sharpness, 0.5),
        material: sanitizeHapticMaterial(options.material),
        velocityNorm: clampUnit(options.velocityNorm ?? 0.5, 0.5),
        durationMs: clampDurationMs(options.durationMs, 24),
      };
      await TactileHaptics.surfaceTexture(sanitized);
    } catch {
      // Never throw into 120Hz touch loops if native haptics are unavailable.
    }
  },

  async heartbeat(options: HeartbeatOptions): Promise<void> {
    try {
      const sanitized: HeartbeatOptions = {
        bpm: clampBpm(options.bpm, 72),
        intensity: clampUnit(options.intensity ?? 0.7, 0.7),
      };
      await TactileHaptics.heartbeat(sanitized);
    } catch {
      // Never throw into 120Hz touch loops if native haptics are unavailable.
    }
  },

  async hazardPulse(options: HazardPulseOptions): Promise<void> {
    try {
      const sanitized: HazardPulseOptions = {
        intensity: clampUnit(options.intensity, 0.85),
        severity: options.severity === 'hot' ? 'hot' : 'caution',
      };
      await TactileHaptics.hazardPulse(sanitized);
    } catch {
      // Never throw into 120Hz touch loops if native haptics are unavailable.
    }
  },

  async stop(): Promise<void> {
    try {
      await TactileHaptics.stop();
    } catch {
      // Swallow bridge errors on shutdown/pointercancel.
    }
  },

  async getCapabilities(): Promise<HapticCapabilities> {
    try {
      return await TactileHaptics.getCapabilities();
    } catch {
      return FALLBACK_CAPABILITIES;
    }
  },
};

export { TactileHaptics };
export type {
  EdgeTickOptions,
  HapticCapabilities,
  HazardPulseOptions,
  HeartbeatOptions,
  SurfaceTextureOptions,
  TactileEdgeTier,
  TactileHapticsPluginInterface,
} from './nativeHapticsTypes.js';
