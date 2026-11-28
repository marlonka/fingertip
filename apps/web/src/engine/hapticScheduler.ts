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
  type EdgeTickOptions,
  type HapticCapabilities,
  type TactileEdgeTier,
  type TactileHapticsPluginInterface,
} from './nativeHapticsTypes';

// High-Power 2-Tier Raised-Wire Tactile Calibration (Pixel 11 Pro LRA + Web vibrate fallback)
const OUTER_EDGE_HIT_INTENSITY = 1.0;
const OUTER_EDGE_HIT_SHARPNESS = 1.0;
const OUTER_EDGE_HIT_DURATION_MS = 65;
const OUTER_PREEMPT_INNER_MIN_MS = 28;
const OUTER_PREEMPT_LOW_INTENSITY_THRESHOLD = 0.85;

const DEFAULT_PX_PER_MM = 5.5;
const RIDGE_HAPTIC_MIN_PROXIMITY = 0.08;
const RIDGE_HAPTIC_CURVE_EXPONENT = 1.65;

const INNER_EDGE_TICK_MIN_INTENSITY = 0.44;
const INNER_EDGE_TICK_MAX_INTENSITY = 0.78;
const INNER_EDGE_TICK_MIN_SHARPNESS = 0.62;
const INNER_EDGE_TICK_MAX_SHARPNESS = 0.88;
const INNER_EDGE_TICK_MIN_DURATION_MS = 22;
const INNER_EDGE_TICK_MAX_DURATION_MS = 30;
const INNER_EDGE_COOLDOWN_MS = 75;
const DOCK_GLIDE_SPACING_MM = 12;
const DOCK_GLIDE_INTENSITY = 0.38;
const DOCK_GLIDE_SHARPNESS = 0.62;
const DOCK_GLIDE_DURATION_MS = 10;
const DOCK_PRESS_INTENSITY = 0.88;
const DOCK_PRESS_SHARPNESS = 0.9;
const DOCK_PRESS_DURATION_MS = 24;

export interface RidgeHapticProfile {
  readonly tier: TactileEdgeTier;
  readonly proximity: number;
  readonly intensity: number;
  readonly sharpness: number;
  readonly durationMs: number;
  readonly spacingPx: number;
}

/**
 * Computes a Weber-Fechner steep power-curve (`proximity^1.65`) haptic profile
 * across a tactile line ridge:
 * - Dead center (`1.0`): full-power sustained crest (`0.96 / 48ms` outer, `0.78 / 30ms` inner)
 *   tuned just below the `>= 0.98 && >= 58ms` double-impact crossing trigger.
 * - Edge (`~0.55`): clear mid-strength step down (`~0.46 / 24ms` outer, `~0.37 / 16ms` inner).
 * - Far shoulder (`0.08..0.45`): light, sparser tactile whisper (`0.18..0.21 / 10..11ms` outer).
 * - Blank paper (`< 0.08` or non-finite): `null` (100% silent).
 */
export function computeRidgeHapticProfile(
  proximity: number,
  tier: TactileEdgeTier,
  pxPerMm: number
): RidgeHapticProfile | null {
  if (!Number.isFinite(proximity) || proximity < RIDGE_HAPTIC_MIN_PROXIMITY) {
    return null;
  }
  const clamped = Math.min(1, Math.max(0, proximity));
  const shaped = Math.pow(clamped, RIDGE_HAPTIC_CURVE_EXPONENT);
  const safePxPerMm = Number.isFinite(pxPerMm) && pxPerMm > 0 ? pxPerMm : DEFAULT_PX_PER_MM;

  if (tier === 'outer') {
    return {
      tier,
      proximity: clamped,
      intensity: clampUnit(0.17 + 0.79 * shaped, 0.2),
      durationMs: Math.round(9 + 39 * shaped),
      sharpness: clampUnit(0.55 + 0.43 * shaped, 0.7),
      spacingPx: Math.max(10, (6.8 - 3.8 * shaped) * safePxPerMm),
    };
  }

  return {
    tier,
    proximity: clamped,
    intensity: clampUnit(0.12 + 0.66 * shaped, 0.15),
    durationMs: Math.round(8 + 22 * shaped),
    sharpness: clampUnit(0.5 + 0.38 * shaped, 0.65),
    spacingPx: Math.max(11, (7.4 - 3.8 * shaped) * safePxPerMm),
  };
}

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
  private lastFireTier: EdgeTickOptions['tier'] | null = null;
  private lastFireIntensity = 0;
  private lastInnerTickMs = 0;
  private lastOuterRidgeX = Number.NaN;
  private lastOuterRidgeY = Number.NaN;
  private lastStitchX = Number.NaN;
  private lastStitchY = Number.NaN;
  private lastDockGlideX = Number.NaN;
  private lastDockGlideY = Number.NaN;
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
    const safeIntensity = clampUnit(intensity, 0.85);
    const safeSharpness = clampUnit(sharpness, 0.85);
    const safeDuration = clampDurationMs(durationMs, 16);
    this.lastFireMs = nowMs;
    this.lastFireTier = tier ?? null;
    this.lastFireIntensity = safeIntensity;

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
   * Preempts a recent gentle inner tick or low-intensity shoulder whisper (`< 0.85`) after 28ms
   * so sweeping from blank space across the shoulder into an outer wall never drops the crossing hit.
   */
  fireOuterEdgeHit(nowMs = performance.now()): boolean {
    if (isWebVibrateBlockedByActivation()) {
      return false;
    }
    const elapsed = nowMs - this.lastFireMs;
    const minInterval =
      this.lastFireTier === 'inner' ||
      this.lastFireIntensity < OUTER_PREEMPT_LOW_INTENSITY_THRESHOLD
        ? Math.min(this.minGlobalIntervalMs, OUTER_PREEMPT_INNER_MIN_MS)
        : this.minGlobalIntervalMs;
    if (elapsed < minInterval) {
      return false;
    }

    this.lastFireMs = nowMs;
    this.lastFireTier = 'outer';
    this.lastFireIntensity = OUTER_EDGE_HIT_INTENSITY;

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
   * Center-weighted raised-wire glide pulse along the outer silhouette.
   * Scales intensity (`0.18..0.96`), duration (`10..48 ms`), sharpness, and spatial spacing
   * (`6.8..3.0 mm`) via `computeRidgeHapticProfile(proximity, 'outer', pxPerMm)`.
   * Strictly capped <= 15 Hz and silent when `proximity < 0.08` or finger stops moving.
   */
  fireOuterRidgePulse(
    clientX: number,
    clientY: number,
    pxPerMm: number,
    nowMs = performance.now(),
    proximity = 1
  ): boolean {
    if (!this.canFireGlobal(nowMs)) {
      return false;
    }
    if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) {
      return false;
    }
    const profile = computeRidgeHapticProfile(proximity, 'outer', pxPerMm);
    if (!profile) {
      return false;
    }

    if (Number.isFinite(this.lastOuterRidgeX) && Number.isFinite(this.lastOuterRidgeY)) {
      const displacement = Math.hypot(clientX - this.lastOuterRidgeX, clientY - this.lastOuterRidgeY);
      if (displacement < profile.spacingPx) {
        return false;
      }
    }

    this.lastFireMs = nowMs;
    this.lastFireTier = 'outer';
    this.lastFireIntensity = profile.intensity;
    this.lastOuterRidgeX = clientX;
    this.lastOuterRidgeY = clientY;

    void this.plugin
      .edgeTick({
        intensity: profile.intensity,
        sharpness: profile.sharpness,
        durationMs: profile.durationMs,
        tier: 'outer',
      })
      .catch(() => undefined);

    this.onEvent?.('edge', profile.intensity);
    return true;
  }

  /**
   * Crisp inner structural line crossing tap scaled by center proximity
   * (`intensity: 0.44..0.78`, `durationMs: 22..30`) while remaining clearly
   * lighter than the full-power `1.0 / 65ms` outer double-impact wall hit.
   */
  fireInnerEdgeTick(nowMs = performance.now(), proximity = 0.85): boolean {
    if (!this.canFireGlobal(nowMs)) {
      return false;
    }
    if (nowMs - this.lastInnerTickMs < INNER_EDGE_COOLDOWN_MS) {
      return false;
    }

    const safeProximity = clampUnit(proximity, 0.85);
    const shaped = Math.pow(safeProximity, RIDGE_HAPTIC_CURVE_EXPONENT);
    const intensity = clampUnit(
      INNER_EDGE_TICK_MIN_INTENSITY +
        (INNER_EDGE_TICK_MAX_INTENSITY - INNER_EDGE_TICK_MIN_INTENSITY) * shaped,
      INNER_EDGE_TICK_MIN_INTENSITY
    );
    const sharpness = clampUnit(
      INNER_EDGE_TICK_MIN_SHARPNESS +
        (INNER_EDGE_TICK_MAX_SHARPNESS - INNER_EDGE_TICK_MIN_SHARPNESS) * shaped,
      INNER_EDGE_TICK_MIN_SHARPNESS
    );
    const durationMs = Math.round(
      INNER_EDGE_TICK_MIN_DURATION_MS +
        (INNER_EDGE_TICK_MAX_DURATION_MS - INNER_EDGE_TICK_MIN_DURATION_MS) * shaped
    );

    this.lastFireMs = nowMs;
    this.lastInnerTickMs = nowMs;
    this.lastFireTier = 'inner';
    this.lastFireIntensity = intensity;

    void this.plugin
      .edgeTick({
        intensity,
        sharpness,
        durationMs,
        tier: 'inner',
      })
      .catch(() => undefined);

    this.onEvent?.('edge', intensity);
    return true;
  }

  /**
   * Raised Braille dome impact / cue pulse (strictly respects <= 15 Hz bridge safety).
   * Full-power dot contacts (`intensity >= 0.92`) delegate to `fireOuterEdgeHit` so raised
   * Blindenschrift dots deliver the unmistakable double-impact LRA thump with 28 ms
   * inner/shoulder preemption; lighter cue levels scale down cleanly without competing.
   */
  fireBrailleDotPulse(intensity = 1.0, nowMs = performance.now()): boolean {
    const safeIntensity = clampUnit(intensity, 1.0);
    if (safeIntensity >= 0.92) {
      return this.fireOuterEdgeHit(nowMs);
    }
    if (!this.canFireGlobal(nowMs)) {
      return false;
    }

    const tier: TactileEdgeTier = safeIntensity >= 0.65 ? 'outer' : 'inner';
    const sharpness = clampUnit(0.68 + 0.3 * safeIntensity, 0.85);
    const durationMs = clampDurationMs(Math.round(14 + 34 * safeIntensity), 28);

    this.lastFireMs = nowMs;
    this.lastFireTier = tier;
    this.lastFireIntensity = safeIntensity;

    void this.plugin
      .edgeTick({
        intensity: safeIntensity,
        sharpness,
        durationMs,
        tier,
      })
      .catch(() => undefined);

    this.onEvent?.('edge', safeIntensity);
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
   * Proximity-modulated spatial-displacement ridge glide & shoulder drop-off pulses
   * (governed by `canFireGlobal` without the 250 ms surface texture cooldown,
   * routed through 2-tier `'outer' | 'inner'` LRA primitives via `computeRidgeHapticProfile`).
   */
  fireRidgeStitch(
    clientX: number,
    clientY: number,
    isMajorWall: boolean,
    nowMs = performance.now(),
    proximity = 1,
    pxPerMm = DEFAULT_PX_PER_MM
  ): boolean {
    if (!this.canFireGlobal(nowMs)) {
      return false;
    }
    if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) {
      return false;
    }

    const tier: TactileEdgeTier = isMajorWall ? 'outer' : 'inner';
    const profile = computeRidgeHapticProfile(proximity, tier, pxPerMm);
    if (!profile) {
      return false;
    }

    if (Number.isFinite(this.lastStitchX) && Number.isFinite(this.lastStitchY)) {
      const displacement = Math.hypot(clientX - this.lastStitchX, clientY - this.lastStitchY);
      if (displacement < profile.spacingPx) {
        return false;
      }
    }

    this.lastFireMs = nowMs;
    this.lastFireTier = tier;
    this.lastFireIntensity = profile.intensity;
    this.lastStitchX = clientX;
    this.lastStitchY = clientY;

    void this.plugin
      .edgeTick({
        intensity: profile.intensity,
        sharpness: profile.sharpness,
        durationMs: profile.durationMs,
        tier,
      })
      .catch(() => undefined);

    this.onEvent?.('edge', profile.intensity);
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

  /**
   * Unmistakable triple-beat dock boundary seam felt when sliding from the tactile canvas
   * onto the bottom Talk button (`tier: 'dock'`). Preempts non-dock drawing ticks after 28ms
   * so crossing off a bottom contour onto the Talk bar never drops the boundary cue.
   */
  fireDockSeam(nowMs = performance.now()): boolean {
    if (isWebVibrateBlockedByActivation()) {
      return false;
    }
    const elapsed = nowMs - this.lastFireMs;
    const minInterval =
      this.lastFireTier === 'dock'
        ? this.minGlobalIntervalMs
        : Math.min(this.minGlobalIntervalMs, OUTER_PREEMPT_INNER_MIN_MS);
    if (elapsed < minInterval) {
      return false;
    }

    this.lastFireMs = nowMs;
    this.lastFireTier = 'dock';
    this.lastFireIntensity = 0.95;

    void this.plugin
      .edgeTick({
        intensity: 0.95,
        sharpness: 0.95,
        durationMs: 28,
        tier: 'dock',
      })
      .catch(() => undefined);

    this.onEvent?.('edge', 0.95);
    return true;
  }

  /**
   * Subtle 12mm-spaced tactile confirmation ticks while sliding horizontally across the bottom Talk button.
   */
  fireDockGlideTick(
    clientX: number,
    clientY: number,
    pxPerMm: number,
    nowMs = performance.now()
  ): boolean {
    if (!this.canFireGlobal(nowMs)) {
      return false;
    }
    if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) {
      return false;
    }
    const safePxPerMm = Number.isFinite(pxPerMm) && pxPerMm > 0 ? pxPerMm : DEFAULT_PX_PER_MM;
    const spacingPx = Math.max(18, DOCK_GLIDE_SPACING_MM * safePxPerMm);

    if (Number.isFinite(this.lastDockGlideX) && Number.isFinite(this.lastDockGlideY)) {
      const displacement = Math.hypot(clientX - this.lastDockGlideX, clientY - this.lastDockGlideY);
      if (displacement < spacingPx) {
        return false;
      }
    }

    this.lastFireMs = nowMs;
    this.lastFireTier = 'inner';
    this.lastFireIntensity = DOCK_GLIDE_INTENSITY;
    this.lastDockGlideX = clientX;
    this.lastDockGlideY = clientY;

    void this.plugin
      .edgeTick({
        intensity: DOCK_GLIDE_INTENSITY,
        sharpness: DOCK_GLIDE_SHARPNESS,
        durationMs: DOCK_GLIDE_DURATION_MS,
        tier: 'inner',
      })
      .catch(() => undefined);

    this.onEvent?.('edge', DOCK_GLIDE_INTENSITY);
    return true;
  }

  /**
   * Crisp mechanical press feedback (`0.88 / 24ms`) when engaging the bottom Talk button.
   */
  fireDockPress(nowMs = performance.now()): boolean {
    if (isWebVibrateBlockedByActivation()) {
      return false;
    }
    const elapsed = nowMs - this.lastFireMs;
    const minInterval =
      this.lastFireIntensity < OUTER_PREEMPT_LOW_INTENSITY_THRESHOLD
        ? Math.min(this.minGlobalIntervalMs, OUTER_PREEMPT_INNER_MIN_MS)
        : this.minGlobalIntervalMs;
    if (elapsed < minInterval) {
      return false;
    }

    this.lastFireMs = nowMs;
    this.lastFireTier = null;
    this.lastFireIntensity = DOCK_PRESS_INTENSITY;

    void this.plugin
      .edgeTick({
        intensity: DOCK_PRESS_INTENSITY,
        sharpness: DOCK_PRESS_SHARPNESS,
        durationMs: DOCK_PRESS_DURATION_MS,
      })
      .catch(() => undefined);

    this.onEvent?.('edge', DOCK_PRESS_INTENSITY);
    return true;
  }

  resetDockGlideTracking(clientX?: number, clientY?: number): void {
    if (
      typeof clientX === 'number' &&
      typeof clientY === 'number' &&
      Number.isFinite(clientX) &&
      Number.isFinite(clientY)
    ) {
      this.lastDockGlideX = clientX;
      this.lastDockGlideY = clientY;
      return;
    }
    this.lastDockGlideX = Number.NaN;
    this.lastDockGlideY = Number.NaN;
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
    this.lastFireTier = null;
    this.lastFireIntensity = intensity;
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
    const safeBpm = clampBpm(bpm, TACTILE_CONSTANTS.RESTING_BPM);
    const safeIntensity = clampUnit(intensity, 0.72);
    this.lastFireMs = nowMs;
    this.lastFireTier = null;
    this.lastFireIntensity = safeIntensity;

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
    const safeIntensity = clampUnit(intensity, 0.92);
    this.lastFireMs = nowMs;
    this.lastFireTier = null;
    this.lastFireIntensity = safeIntensity;
    this.lastHazardMs = nowMs;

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
    this.lastFireIntensity = 0;
    this.lastOuterRidgeX = Number.NaN;
    this.lastOuterRidgeY = Number.NaN;
    this.lastStitchX = Number.NaN;
    this.lastStitchY = Number.NaN;
    this.lastDockGlideX = Number.NaN;
    this.lastDockGlideY = Number.NaN;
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
