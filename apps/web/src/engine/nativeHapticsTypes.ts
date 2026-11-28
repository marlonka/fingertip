import type { SurfaceMaterial } from '@fingertip/shared';

export const HAPTIC_MATERIALS: readonly SurfaceMaterial[] = [
  'smooth',
  'paper',
  'metal',
  'organic',
  'water',
  'wood',
  'stone',
  'hazard',
  'string',
] as const;

export type TactileEdgeTier = 'outer' | 'inner';

export interface EdgeTickOptions {
  /** Normalized intensity clamped to [0, 1]. */
  intensity: number;
  /** Normalized sharpness clamped to [0, 1]. */
  sharpness?: number;
  /** Optional pulse duration clamped to [1, 250] ms. */
  durationMs?: number;
  /** Optional contour/control classification ('outer' primary silhouette, 'inner' structural line, or 'dock' boundary seam). */
  tier?: TactileEdgeTier | 'dock';
}

export interface SurfaceTextureOptions {
  /** Normalized intensity clamped to [0, 1]. */
  intensity: number;
  /** Normalized sharpness clamped to [0, 1]. */
  sharpness: number;
  /** Allowlisted surface material. */
  material: SurfaceMaterial;
  /** Normalized finger velocity clamped to [0, 1]. */
  velocityNorm?: number;
  /** Optional pulse duration clamped to [1, 250] ms. */
  durationMs?: number;
}

export interface HeartbeatOptions {
  /** Beats per minute clamped to [40, 220]. */
  bpm: number;
  /** Normalized intensity clamped to [0, 1]. */
  intensity?: number;
}

export interface HazardPulseOptions {
  /** Normalized intensity clamped to [0, 1]. */
  intensity: number;
  /** Caution or hot-surface double pulse. */
  severity?: 'caution' | 'hot';
}

export interface HapticCapabilities {
  platform: 'android' | 'ios' | 'web';
  supported: boolean;
  hasLraComposition: boolean;
  hasCoreHaptics: boolean;
  hasWebVibrate: boolean;
}

export interface TactileHapticsPluginInterface {
  edgeTick(options: EdgeTickOptions): Promise<void>;
  surfaceTexture(options: SurfaceTextureOptions): Promise<void>;
  heartbeat(options: HeartbeatOptions): Promise<void>;
  hazardPulse(options: HazardPulseOptions): Promise<void>;
  stop(): Promise<void>;
  getCapabilities(): Promise<HapticCapabilities>;
}

export function clampUnit(value: number, fallback = 0.5): number {
  if (!Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(1, Math.max(0, value));
}

export function clampDurationMs(value: number | undefined, fallback = 24): number {
  if (value === undefined || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.round(Math.min(250, Math.max(1, value)));
}

export function clampBpm(value: number, fallback = 72): number {
  if (!Number.isFinite(value)) {
    return fallback;
  }
  return Math.round(Math.min(220, Math.max(40, value)));
}

export function sanitizeHapticMaterial(value: string): SurfaceMaterial {
  for (const allowed of HAPTIC_MATERIALS) {
    if (allowed === value) {
      return allowed;
    }
  }
  return 'smooth';
}
