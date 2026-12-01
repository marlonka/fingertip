import { TACTILE_CONSTANTS, type HapticTelemetryKind } from '@fingertip/shared';
import { isNativeCapacitor } from '../platform/capacitorEnv';
import { nativeHaptics } from './nativeHaptics';
import {
  clampBpm, clampDurationMs, clampUnit,
  type EdgeTickOptions, type TactileEdgeTier, type TactileHapticsPluginInterface,
} from './nativeHapticsTypes';

const OUTER_PREEMPT_MIN_MS = 28;
const OUTER_PREEMPT_LOW_INTENSITY = 0.85;
const DEFAULT_PX_PER_MM = 5.5;
const RIDGE_MIN_PROXIMITY = 0.08;
const RIDGE_CURVE_EXPONENT = 1.65;
const INNER_EDGE_COOLDOWN_MS = 75;

export interface RidgeHapticProfile {
  readonly tier: TactileEdgeTier;
  readonly proximity: number;
  readonly intensity: number;
  readonly sharpness: number;
  readonly durationMs: number;
  readonly spacingPx: number;
}
export interface HapticEventListener { (kind: HapticTelemetryKind, intensity: number): void; }
interface PointTracker { x: number; y: number; }

/** Weber-Fechner steep power-curve (`proximity^1.65`) haptic profile across a tactile ridge. */
export function computeRidgeHapticProfile(
  proximity: number, tier: TactileEdgeTier, pxPerMm: number
): RidgeHapticProfile | null {
  if (!Number.isFinite(proximity) || proximity < RIDGE_MIN_PROXIMITY) return null;
  const clamped = Math.min(1, Math.max(0, proximity));
  const shaped = Math.pow(clamped, RIDGE_CURVE_EXPONENT);
  const safePxPerMm = Number.isFinite(pxPerMm) && pxPerMm > 0 ? pxPerMm : DEFAULT_PX_PER_MM;
  if (tier === 'outer') {
    return {
      tier, proximity: clamped,
      intensity: clampUnit(0.17 + 0.79 * shaped, 0.2),
      durationMs: Math.round(9 + 39 * shaped),
      sharpness: clampUnit(0.55 + 0.43 * shaped, 0.7),
      spacingPx: Math.max(10, (6.8 - 3.8 * shaped) * safePxPerMm),
    };
  }
  return {
    tier, proximity: clamped,
    intensity: clampUnit(0.12 + 0.66 * shaped, 0.15),
    durationMs: Math.round(8 + 22 * shaped),
    sharpness: clampUnit(0.5 + 0.38 * shaped, 0.65),
    spacingPx: Math.max(11, (7.4 - 3.8 * shaped) * safePxPerMm),
  };
}

const isWebVibrateBlocked = (): boolean =>
  typeof navigator !== 'undefined' && !isNativeCapacitor() && 'userActivation' in navigator && !navigator.userActivation.hasBeenActive;

const setTracker = (t: PointTracker, x?: number, y?: number): void => {
  const ok = typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y);
  t.x = ok ? x : Number.NaN;
  t.y = ok ? y : Number.NaN;
};

const movedEnough = (t: PointTracker, x: number, y: number, spacingPx: number): boolean =>
  !Number.isFinite(t.x) || !Number.isFinite(t.y) || Math.hypot(x - t.x, y - t.y) >= spacingPx;

/** Spatial-displacement & temporal-lockout haptic scheduler (<= 15 Hz, >= 65 ms lockout). */
export class HapticScheduler {
  private readonly plugin: TactileHapticsPluginInterface;
  private readonly onEvent?: HapticEventListener;
  private readonly minGlobalIntervalMs: number;
  private lastFireMs = 0;
  private lastFireTier: EdgeTickOptions['tier'] | null = null;
  private lastFireIntensity = 0;
  private lastInnerTickMs = 0;
  private lastHazardMs = 0;
  private readonly outerRidge: PointTracker = { x: Number.NaN, y: Number.NaN };
  private readonly stitch: PointTracker = { x: Number.NaN, y: Number.NaN };

  constructor(plugin?: TactileHapticsPluginInterface, onEvent?: HapticEventListener) {
    this.plugin = plugin ?? nativeHaptics;
    this.onEvent = onEvent;
    this.minGlobalIntervalMs = Math.max(TACTILE_CONSTANTS.HAPTIC_MIN_LOCKOUT_MS, Math.ceil(1_000 / TACTILE_CONSTANTS.HAPTIC_MAX_HZ));
  }

  private canFireGlobal(nowMs: number, minInterval = this.minGlobalIntervalMs): boolean {
    return !isWebVibrateBlocked() && nowMs - this.lastFireMs >= minInterval;
  }

  private dispatchEdge(opts: EdgeTickOptions, nowMs: number): true {
    this.lastFireMs = nowMs;
    this.lastFireTier = opts.tier ?? null;
    this.lastFireIntensity = opts.intensity;
    void this.plugin.edgeTick(opts).catch(() => undefined);
    this.onEvent?.('edge', opts.intensity);
    return true;
  }

  private fireTrackedRidge(
    tracker: PointTracker, x: number, y: number, tier: TactileEdgeTier, pxPerMm: number, nowMs: number, proximity: number
  ): boolean {
    if (!this.canFireGlobal(nowMs) || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    const p = computeRidgeHapticProfile(proximity, tier, pxPerMm);
    if (!p || !movedEnough(tracker, x, y, p.spacingPx)) return false;
    setTracker(tracker, x, y);
    return this.dispatchEdge({ intensity: p.intensity, sharpness: p.sharpness, durationMs: p.durationMs, tier }, nowMs);
  }

  fireEdgeTick(intensity = 0.85, sharpness = 0.85, durationMs = 16, nowMs = performance.now(), tier?: TactileEdgeTier): boolean {
    if (!this.canFireGlobal(nowMs)) return false;
    return this.dispatchEdge({
      intensity: clampUnit(intensity, 0.85),
      sharpness: clampUnit(sharpness, 0.85),
      durationMs: clampDurationMs(durationMs, 16),
      ...(tier !== undefined ? { tier } : {}),
    }, nowMs);
  }

  fireOuterEdgeHit(nowMs = performance.now()): boolean {
    const preempt = this.lastFireTier === 'inner' || this.lastFireIntensity < OUTER_PREEMPT_LOW_INTENSITY;
    if (!this.canFireGlobal(nowMs, preempt ? Math.min(this.minGlobalIntervalMs, OUTER_PREEMPT_MIN_MS) : this.minGlobalIntervalMs)) return false;
    return this.dispatchEdge({ intensity: 1.0, sharpness: 1.0, durationMs: 65, tier: 'outer' }, nowMs);
  }

  fireOuterRidgePulse(clientX: number, clientY: number, pxPerMm: number, nowMs = performance.now(), proximity = 1): boolean {
    return this.fireTrackedRidge(this.outerRidge, clientX, clientY, 'outer', pxPerMm, nowMs, proximity);
  }

  fireInnerEdgeTick(nowMs = performance.now(), proximity = 0.85): boolean {
    if (!this.canFireGlobal(nowMs) || nowMs - this.lastInnerTickMs < INNER_EDGE_COOLDOWN_MS) return false;
    const shaped = Math.pow(clampUnit(proximity, 0.85), RIDGE_CURVE_EXPONENT);
    this.lastInnerTickMs = nowMs;
    return this.dispatchEdge({
      intensity: clampUnit(0.44 + 0.34 * shaped, 0.44),
      sharpness: clampUnit(0.62 + 0.26 * shaped, 0.62),
      durationMs: Math.round(22 + 8 * shaped),
      tier: 'inner',
    }, nowMs);
  }

  resetOuterRidgeTracking(clientX?: number, clientY?: number): void { setTracker(this.outerRidge, clientX, clientY); }

  fireRidgeStitch(clientX: number, clientY: number, isMajorWall: boolean, nowMs = performance.now(), proximity = 1, pxPerMm = DEFAULT_PX_PER_MM): boolean {
    return this.fireTrackedRidge(this.stitch, clientX, clientY, isMajorWall ? 'outer' : 'inner', pxPerMm, nowMs, proximity);
  }

  resetRidgeStitch(clientX?: number, clientY?: number): void { setTracker(this.stitch, clientX, clientY); }

  fireHeartbeat(bpm: number, intensity = 0.72, nowMs = performance.now()): boolean {
    if (!this.canFireGlobal(nowMs)) return false;
    const safeIntensity = clampUnit(intensity, 0.72);
    this.lastFireMs = nowMs;
    this.lastFireTier = null;
    this.lastFireIntensity = safeIntensity;
    void this.plugin.heartbeat({ bpm: clampBpm(bpm, TACTILE_CONSTANTS.RESTING_BPM), intensity: safeIntensity }).catch(() => undefined);
    this.onEvent?.('heartbeat', safeIntensity);
    return true;
  }

  fireHazardPulse(severity: 'caution' | 'hot' = 'hot', intensity = 0.92, nowMs = performance.now()): boolean {
    if (!this.canFireGlobal(nowMs) || nowMs - this.lastHazardMs < TACTILE_CONSTANTS.TEXTURE_REPEAT_COOLDOWN_MS) return false;
    const safeIntensity = clampUnit(intensity, 0.92);
    this.lastFireMs = nowMs;
    this.lastFireTier = null;
    this.lastFireIntensity = safeIntensity;
    this.lastHazardMs = nowMs;
    void this.plugin.hazardPulse({ severity, intensity: safeIntensity }).catch(() => undefined);
    this.onEvent?.('hazard', safeIntensity);
    return true;
  }

  resetPointerTracking(): void {
    this.lastFireTier = null;
    this.lastFireIntensity = 0;
    setTracker(this.outerRidge);
    setTracker(this.stitch);
  }

  stop(): void {
    this.resetPointerTracking();
    if (!isWebVibrateBlocked()) void this.plugin.stop().catch(() => undefined);
  }
}
