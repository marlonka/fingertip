import type { SurfaceMaterial } from '@fingertip/shared';

export const HAPTIC_MATERIALS: readonly SurfaceMaterial[] = [
  'smooth', 'paper', 'metal', 'organic', 'water', 'wood', 'stone', 'hazard', 'string',
] as const;

export type TactileEdgeTier = 'outer' | 'inner';

export interface EdgeTickOptions { intensity: number; sharpness?: number; durationMs?: number; tier?: TactileEdgeTier | 'dock'; }
export interface SurfaceTextureOptions { intensity: number; sharpness: number; material: SurfaceMaterial; velocityNorm?: number; durationMs?: number; }
export interface HeartbeatOptions { bpm: number; intensity?: number; }
export interface HazardPulseOptions { intensity: number; severity?: 'caution' | 'hot'; }
export interface HapticCapabilities { platform: 'android' | 'ios' | 'web'; supported: boolean; hasLraComposition: boolean; hasCoreHaptics: boolean; hasWebVibrate: boolean; }

export interface TactileHapticsPluginInterface {
  edgeTick(options: EdgeTickOptions): Promise<void>;
  surfaceTexture(options: SurfaceTextureOptions): Promise<void>;
  heartbeat(options: HeartbeatOptions): Promise<void>;
  hazardPulse(options: HazardPulseOptions): Promise<void>;
  stop(): Promise<void>;
  getCapabilities(): Promise<HapticCapabilities>;
}

export const clampUnit = (v: number, fb = 0.5): number => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : fb);
export const clampDurationMs = (v: number | undefined, fb = 24): number =>
  v !== undefined && Number.isFinite(v) ? Math.round(Math.min(250, Math.max(1, v))) : fb;
export const clampBpm = (v: number, fb = 72): number => (Number.isFinite(v) ? Math.round(Math.min(220, Math.max(40, v))) : fb);
export const sanitizeHapticMaterial = (v: string): SurfaceMaterial =>
  HAPTIC_MATERIALS.includes(v as SurfaceMaterial) ? (v as SurfaceMaterial) : 'smooth';
