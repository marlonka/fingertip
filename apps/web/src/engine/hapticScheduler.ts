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
  type TactileEdgeTier,
  type TactileHapticsPluginInterface,
} from './nativeHapticsTypes';

// High-Power 2-Tier Raised-Wire Tactile Calibration (Pixel 11 Pro LRA + Web vibrate fallback)
const OUTER_EDGE_HIT_INTENSITY = 1.0;
const OUTER_EDGE_HIT_SHARPNESS = 1.0;
const OUTER_EDGE_HIT_DURATION_MS = 65;
const OUTER_PREEMPT_INNER_MIN_MS = 28;

const OUTER_RIDGE_SPACING_MM = 3.6;
const OUTER_RIDGE_MIN_SPACING_PX = 11;
const OUTER_RIDGE_PULSE_INTENSITY = 0.82;
const OUTER_RIDGE_PULSE_SHARPNESS = 0.95;
const OUTER_RIDGE_PULSE_DURATION_MS = 36;

const INNER_EDGE_TICK_INTENSITY = 0.44;
const INNER_EDGE_TICK_SHARPNESS = 0.62;
const INNER_EDGE_TICK_DURATION_MS = 26;
const INNER_EDGE_COOLDOWN_MS = 75;
const RIDGE_STITCH_DISPLACEMENT_PX = 16;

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
  private lastFireTier: TactileEdgeTier | null = null;
  private lastInnerTickMs = 0;
  private lastOuterRidgeX = Number.NaN;
  private lastOuterRidgeY = Number.NaN;
  private lastStitchX = Number.NaN;
  private lastStitchY = Number.NaN;
  private lastTextureMs = 0;
  private lastTextureX = Number.NaN;
  private lastTextureY = Number.NaN;
  private lastHazardMs = 0;

  constructor(plugin?: TactileHapticsPluginInterface, onEvent?: HapticEventListener) {
    this.plugin = plugin ?? nativeHaptics;
    this.onEvent = onEvent;
    const hzInterval = Math.ceil(1_000 / TACTILE_CONSTANTS.HAPTIC_MAX_HZ);
    this.minGlobalIntervalMs = Math.max(TACTILE_CONSTANTS.HAPTIC_MIN_LOCKOUT_MS, hzInterval);
  }

  getCapabilities(): Promise<HapticCapabilities> {
    return this.plugin.getCapabilities();
  }

  private canFireGlobal(nowMs: number): boolean {
    if (isWebVibrateBlockedByActivation()) {
      return false;
    }
    return nowMs - this.lastFireMs >= this.minGlobalIntervalMs;
  }

  fireEdgeTick(
    intensity = 0.85,
    sharpness = 0.85,
    durationMs = 16,
    nowMs = performance.now(),
    tier?: TactileEdgeTier
  ): boolean {
    if (!this.canFireGlobal(nowMs)) {
      return false;
    }
    this.lastFireMs = nowMs;
    this.lastFireTier = tier ?? null;
    const safeIntensity = clampUnit(intensity, 0.85);
    const safeSharpness = clampUnit(sharpness, 0.85);
    const safeDuration = clampDurationMs(durationMs, 16);

    void this.plugin
      .edgeTick({
        intensity: safeIntensity,
        sharpness: safeSharpness,
        durationMs: safeDuration,
        ...(tier !== undefined ? { tier } : {}),
      })
      .catch(() => undefined);

    this.onEvent?.('edge', safeIntensity);
    return true;
  }

  /**
   * Heavy, unmistakable primary outer-silhouette crossing thump (intensity 1.0, 65ms / double-impact).
   * Preempts a recent gentle inner tick so outer boundaries are never missed during fast sweeps.
   */
  fireOuterEdgeHit(nowMs = performance.now()): boolean {
    if (isWebVibrateBlockedByActivation()) {
      return false;
    }
    const elapsed = nowMs - this.lastFireMs;
    const minInterval =
      this.lastFireTier === 'inner'
        ? Math.min(this.minGlobalIntervalMs, OUTER_PREEMPT_INNER_MIN_MS)
        : this.minGlobalIntervalMs;
    if (elapsed < minInterval) {
      return false;
    }

    this.lastFireMs = nowMs;
    this.lastFireTier = 'outer';

    void this.plugin
      .edgeTick({
        intensity: OUTER_EDGE_HIT_INTENSITY,
        sharpness: OUTER_EDGE_HIT_SHARPNESS,
        durationMs: OUTER_EDGE_HIT_DURATION_MS,
        tier: 'outer',
      })
      .catch(() => undefined);

    this.onEvent?.('edge', OUTER_EDGE_HIT_INTENSITY);
    return true;
  }

  /**
   * Rhythmic raised-wire micro-pulse every ~3.6 mm while actively gliding along the outer silhouette.
   * Strictly capped <= 15 Hz and silent whenever displacement < 3.6 mm or finger stops moving.
   */
  fireOuterRidgePulse(
    clientX: number,
    clientY: number,
    pxPerMm: number,
    nowMs = performance.now()
  ): boolean {
    if (!this.canFireGlobal(nowMs)) {
      return false;
    }
    const safePxPerMm = Number.isFinite(pxPerMm) && pxPerMm > 0 ? pxPerMm : 5.5;
    const spacingPx = Math.max(OUTER_RIDGE_MIN_SPACING_PX, OUTER_RIDGE_SPACING_MM * safePxPerMm);

    if (Number.isFinite(this.lastOuterRidgeX) && Number.isFinite(this.lastOuterRidgeY)) {
      const displacement = Math.hypot(clientX - this.lastOuterRidgeX, clientY - this.lastOuterRidgeY);
      if (displacement < spacingPx) {
        return false;
      }
    }

    this.lastFireMs = nowMs;
    this.lastFireTier = 'outer';
    this.lastOuterRidgeX = clientX;
    this.lastOuterRidgeY = clientY;

    void this.plugin
      .edgeTick({
        intensity: OUTER_RIDGE_PULSE_INTENSITY,
        sharpness: OUTER_RIDGE_PULSE_SHARPNESS,
        durationMs: OUTER_RIDGE_PULSE_DURATION_MS,
        tier: 'outer',
      })
      .catch(() => undefined);

    this.onEvent?.('edge', OUTER_RIDGE_PULSE_INTENSITY);
    return true;
  }

  /**
   * Clear, noticeably lighter haptic tap when crossing a key inner structural line
   * (intensity 0.44, 26ms / 165-195 amp — ~2.5x lighter than the full-power outer wall).
   */
  fireInnerEdgeTick(nowMs = performance.now()): boolean {
    if (!this.canFireGlobal(nowMs)) {
      return false;
    }
    if (nowMs - this.lastInnerTickMs < INNER_EDGE_COOLDOWN_MS) {
      return false;
    }

    this.lastFireMs = nowMs;
    this.lastInnerTickMs = nowMs;
    this.lastFireTier = 'inner';

    void this.plugin
      .edgeTick({
        intensity: INNER_EDGE_TICK_INTENSITY,
        sharpness: INNER_EDGE_TICK_SHARPNESS,
        durationMs: INNER_EDGE_TICK_DURATION_MS,
        tier: 'inner',
      })
      .catch(() => undefined);

    this.onEvent?.('edge', INNER_EDGE_TICK_INTENSITY);
    return true;
  }

  resetOuterRidgeTracking(clientX?: number, clientY?: number): void {
    if (
      typeof clientX === 'number' &&
      typeof clientY === 'number' &&
      Number.isFinite(clientX) &&
      Number.isFinite(clientY)
    ) {
      this.lastOuterRidgeX = clientX;
      this.lastOuterRidgeY = clientY;
      return;
    }
    this.lastOuterRidgeX = Number.NaN;
    this.lastOuterRidgeY = Number.NaN;
  }

  /**
   * Spatial-displacement paced crisp micro-ticks every 16 px (~2.5-3 mm) while sliding along
   * a drawn ink ridge (governed by canFireGlobal without the 250 ms surface texture cooldown,
   * routed through 2-tier 'outer' | 'inner' LRA primitives).
   */
  fireRidgeStitch(
    clientX: number,
    clientY: number,
    isMajorWall: boolean,
    nowMs = performance.now()
  ): boolean {
    if (!this.canFireGlobal(nowMs)) {
      return false;
    }
    if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) {
      return false;
    }

    if (Number.isFinite(this.lastStitchX) && Number.isFinite(this.lastStitchY)) {
      const displacement = Math.hypot(clientX - this.lastStitchX, clientY - this.lastStitchY);
      if (displacement < RIDGE_STITCH_DISPLACEMENT_PX) {
        return false;
      }
    }

    const tier: TactileEdgeTier = isMajorWall ? 'outer' : 'inner';
    const intensity = isMajorWall ? 0.72 : 0.48;
    const sharpness = isMajorWall ? 0.85 : 0.92;
    const durationMs = isMajorWall ? 12 : 9;

    this.lastFireMs = nowMs;
    this.lastFireTier = tier;
    this.lastStitchX = clientX;
    this.lastStitchY = clientY;

    void this.plugin
      .edgeTick({
        intensity,
        sharpness,
        durationMs,
        tier,
      })
      .catch(() => undefined);

    this.onEvent?.('edge', intensity);
    return true;
  }

  resetRidgeStitch(clientX?: number, clientY?: number): void {
    if (
      typeof clientX === 'number' &&
      typeof clientY === 'number' &&
      Number.isFinite(clientX) &&
      Number.isFinite(clientY)
    ) {
      this.lastStitchX = clientX;
      this.lastStitchY = clientY;
      return;
    }
    this.lastStitchX = Number.NaN;
    this.lastStitchY = Number.NaN;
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
    this.lastFireTier = null;
    this.lastOuterRidgeX = Number.NaN;
    this.lastOuterRidgeY = Number.NaN;
    this.lastStitchX = Number.NaN;
    this.lastStitchY = Number.NaN;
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
