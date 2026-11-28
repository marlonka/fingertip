import {
  TACTILE_CONSTANTS,
  type HapticTelemetryKind,
  type SurfaceMaterial,
} from '@fingertip/shared';
import { nativeHaptics } from './nativeHaptics';
import {
  clampBpm,
  clampDurationMs,
  clampUnit,
  sanitizeHapticMaterial,
  type HapticCapabilities,
  type TactileHapticsPluginInterface,
} from './nativeHapticsTypes';

const MATERIAL_SHARPNESS: Record<SurfaceMaterial, number> = {
  smooth: 0.18,
  paper: 0.62,
  metal: 0.92,
  organic: 0.34,
  water: 0.28,
  wood: 0.56,
  stone: 0.84,
  hazard: 0.98,
  string: 0.88,
};

export interface HapticEventListener {
  (kind: HapticTelemetryKind, intensity: number): void;
}

function isWebVibrateBlockedByActivation(): boolean {
  if (typeof navigator === 'undefined') {
    return false;
  }
  if (typeof window !== 'undefined') {
    const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
    try {
      if (typeof cap?.isNativePlatform === 'function' && cap.isNativePlatform()) {
        return false;
      }
    } catch {
      // Fall through to browser userActivation guard.
    }
  }
  if ('userActivation' in navigator && !navigator.userActivation.hasBeenActive) {
    return true;
  }
  return false;
}

/**
 * Spatial-displacement & temporal-lockout haptic scheduler.
 * Enforces <= 15 Hz native bridge rate, >= 65 ms temporal lockout,
 * >= 28 px spatial lockout inside filled regions, and 250 ms texture cooldown.
 */
export class HapticScheduler {
  private readonly plugin: TactileHapticsPluginInterface;
  private readonly onEvent?: HapticEventListener;
  private readonly minGlobalIntervalMs: number;
  private lastFireMs = 0;
  private lastTextureMs = 0;
  private lastTextureX = Number.NaN;
  private lastTextureY = Number.NaN;
  private lastHazardMs = 0;
  private enabled = true;

  constructor(plugin?: TactileHapticsPluginInterface, onEvent?: HapticEventListener) {
    this.plugin = plugin ?? nativeHaptics;
    this.onEvent = onEvent;
    const hzInterval = Math.ceil(1_000 / TACTILE_CONSTANTS.HAPTIC_MAX_HZ);
    this.minGlobalIntervalMs = Math.max(TACTILE_CONSTANTS.HAPTIC_MIN_LOCKOUT_MS, hzInterval);
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.stop();
    }
  }

  getCapabilities(): Promise<HapticCapabilities> {
    return this.plugin.getCapabilities();
  }

  private canFireGlobal(nowMs: number): boolean {
    if (isWebVibrateBlockedByActivation()) {
      return false;
    }
    return this.enabled && nowMs - this.lastFireMs >= this.minGlobalIntervalMs;
  }

  fireEdgeTick(intensity = 0.85, sharpness = 0.85, durationMs = 16, nowMs = performance.now()): boolean {
    if (!this.canFireGlobal(nowMs)) {
      return false;
    }
    this.lastFireMs = nowMs;
    const safeIntensity = clampUnit(intensity, 0.85);
    const safeSharpness = clampUnit(sharpness, 0.85);
    const safeDuration = clampDurationMs(durationMs, 16);

    void this.plugin
      .edgeTick({
        intensity: safeIntensity,
        sharpness: safeSharpness,
        durationMs: safeDuration,
      })
      .catch(() => undefined);

    this.onEvent?.('edge', safeIntensity);
    return true;
  }

  fireRegionTexture(
    material: SurfaceMaterial,
    clientX: number,
    clientY: number,
    velocityNorm: number,
    nowMs = performance.now()
  ): boolean {
    if (!this.canFireGlobal(nowMs)) {
      return false;
    }
    if (nowMs - this.lastTextureMs < TACTILE_CONSTANTS.TEXTURE_REPEAT_COOLDOWN_MS) {
      return false;
    }

    if (Number.isFinite(this.lastTextureX) && Number.isFinite(this.lastTextureY)) {
      const displacement = Math.hypot(clientX - this.lastTextureX, clientY - this.lastTextureY);
      if (displacement < TACTILE_CONSTANTS.HAPTIC_MIN_DISPLACEMENT_PX) {
        return false;
      }
    }

    const safeMaterial = sanitizeHapticMaterial(material);
    const safeVel = clampUnit(velocityNorm, 0.35);
    const intensity = clampUnit(0.26 + safeVel * 0.44, 0.4);
    const sharpness = MATERIAL_SHARPNESS[safeMaterial];

    this.lastFireMs = nowMs;
    this.lastTextureMs = nowMs;
    this.lastTextureX = clientX;
    this.lastTextureY = clientY;

    void this.plugin
      .surfaceTexture({
        material: safeMaterial,
        intensity,
        sharpness,
        velocityNorm: safeVel,
        durationMs: 12,
      })
      .catch(() => undefined);

    this.onEvent?.('region', intensity);
    return true;
  }

  fireHeartbeat(bpm: number, intensity = 0.72, nowMs = performance.now()): boolean {
    if (!this.canFireGlobal(nowMs)) {
      return false;
    }
    this.lastFireMs = nowMs;
    const safeBpm = clampBpm(bpm, TACTILE_CONSTANTS.RESTING_BPM);
    const safeIntensity = clampUnit(intensity, 0.72);

    void this.plugin
      .heartbeat({
        bpm: safeBpm,
        intensity: safeIntensity,
      })
      .catch(() => undefined);

    this.onEvent?.('heartbeat', safeIntensity);
    return true;
  }

  fireHazardPulse(
    severity: 'caution' | 'hot' = 'hot',
    intensity = 0.92,
    nowMs = performance.now()
  ): boolean {
    if (!this.canFireGlobal(nowMs)) {
      return false;
    }
    if (nowMs - this.lastHazardMs < TACTILE_CONSTANTS.TEXTURE_REPEAT_COOLDOWN_MS) {
      return false;
    }
    this.lastFireMs = nowMs;
    this.lastHazardMs = nowMs;
    const safeIntensity = clampUnit(intensity, 0.92);

    void this.plugin
      .hazardPulse({
        severity,
        intensity: safeIntensity,
      })
      .catch(() => undefined);

    this.onEvent?.('hazard', safeIntensity);
    return true;
  }

  resetPointerTracking(): void {
    this.lastTextureX = Number.NaN;
    this.lastTextureY = Number.NaN;
  }

  stop(): void {
    this.resetPointerTracking();
    if (isWebVibrateBlockedByActivation()) {
      return;
    }
    void this.plugin.stop().catch(() => undefined);
  }
}
