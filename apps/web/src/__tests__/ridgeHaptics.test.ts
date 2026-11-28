import { describe, expect, it } from 'vitest';
import { computeRidgeHapticProfile, HapticScheduler } from '../engine/hapticScheduler';
import type {
  EdgeTickOptions,
  HapticCapabilities,
  TactileEdgeTier,
  TactileHapticsPluginInterface,
} from '../engine/nativeHapticsTypes';

function createRecordingPlugin(): {
  plugin: TactileHapticsPluginInterface;
  ticks: EdgeTickOptions[];
} {
  const ticks: EdgeTickOptions[] = [];
  const caps: HapticCapabilities = {
    platform: 'android',
    supported: true,
    hasLraComposition: true,
    hasCoreHaptics: false,
    hasWebVibrate: false,
  };
  const plugin: TactileHapticsPluginInterface = {
    edgeTick: async (options) => {
      ticks.push(options);
    },
    surfaceTexture: async () => undefined,
    heartbeat: async () => undefined,
    hazardPulse: async () => undefined,
    stop: async () => undefined,
    getCapabilities: async () => caps,
  };
  return { plugin, ticks };
}

describe('Center-weighted tactile ridge haptics', () => {
  it.each(['outer', 'inner'] as const)(
    'computeRidgeHapticProfile (%s) drops off steeply and monotonically from center -> edge -> shoulder -> null',
    (tier: TactileEdgeTier) => {
      const pxPerMm = 5.5;
      const center = computeRidgeHapticProfile(1.0, tier, pxPerMm);
      const edge = computeRidgeHapticProfile(0.55, tier, pxPerMm);
      const shoulder = computeRidgeHapticProfile(0.15, tier, pxPerMm);

      expect(center).not.toBeNull();
      expect(edge).not.toBeNull();
      expect(shoulder).not.toBeNull();

      // Strictly monotonic power-curve drop-off in intensity, duration, sharpness, and pulse density
      expect(center!.intensity).toBeGreaterThan(edge!.intensity);
      expect(edge!.intensity).toBeGreaterThan(shoulder!.intensity);

      expect(center!.durationMs).toBeGreaterThan(edge!.durationMs);
      expect(edge!.durationMs).toBeGreaterThan(shoulder!.durationMs);

      expect(center!.sharpness).toBeGreaterThan(edge!.sharpness);
      expect(edge!.sharpness).toBeGreaterThan(shoulder!.sharpness);

      // Denser pulses at centerline, sparser pulses as finger drifts toward shoulder
      expect(center!.spacingPx).toBeLessThan(edge!.spacingPx);
      expect(edge!.spacingPx).toBeLessThan(shoulder!.spacingPx);

      // Steep Weber-Fechner curvature (proximity^1.65): midpoint drops noticeably below linear interpolation
      const linearMidIntensity = shoulder!.intensity + ((0.55 - 0.15) / (1.0 - 0.15)) * (center!.intensity - shoulder!.intensity);
      expect(edge!.intensity).toBeLessThan(linearMidIntensity - 0.05);

      // Blank paper (< 0.08 or invalid) returns null
      expect(computeRidgeHapticProfile(0.079, tier, pxPerMm)).toBeNull();
      expect(computeRidgeHapticProfile(0, tier, pxPerMm)).toBeNull();
      expect(computeRidgeHapticProfile(-0.5, tier, pxPerMm)).toBeNull();
      expect(computeRidgeHapticProfile(Number.NaN, tier, pxPerMm)).toBeNull();
    }
  );

  it('keeps outer dead-center crest maximally strong yet below the double-impact crossing gate while far shoulder whispers', () => {
    const pxPerMm = 5.5;
    const outerCenter = computeRidgeHapticProfile(1.0, 'outer', pxPerMm)!;
    const outerShoulder = computeRidgeHapticProfile(0.15, 'outer', pxPerMm)!;
    const innerCenter = computeRidgeHapticProfile(1.0, 'inner', pxPerMm)!;

    // Dead-center outer glide triggers max 255 sustained crest without tripping >=0.98 && >=58ms crossing double-impact
    expect(outerCenter.intensity).toBeGreaterThanOrEqual(0.94);
    expect(outerCenter.intensity).toBeLessThan(0.98);
    expect(outerCenter.durationMs).toBeGreaterThanOrEqual(46);
    expect(outerCenter.durationMs).toBeLessThan(58);

    // Far outer shoulder drops dramatically to a whisper
    expect(outerShoulder.intensity).toBeLessThanOrEqual(0.22);
    expect(outerShoulder.durationMs).toBeLessThanOrEqual(12);

    // Outer crest remains unmistakably stronger and longer than inner crest
    expect(outerCenter.intensity).toBeGreaterThan(innerCenter.intensity + 0.12);
    expect(outerCenter.durationMs).toBeGreaterThan(innerCenter.durationMs + 12);
  });

  it('HapticScheduler enforces <= 15 Hz lockout, full crossing hit, proximity-scaled pulses/spacing, and < 0.08 silence', () => {
    const { plugin, ticks } = createRecordingPlugin();
    const scheduler = new HapticScheduler(plugin);
    const pxPerMm = 5.5;

    // 1. Initial outer crossing fires full-power [1.0, 65ms] double-impact contract
    expect(scheduler.fireOuterEdgeHit(1000)).toBe(true);
    expect(ticks.at(-1)).toMatchObject({
      intensity: 1.0,
      sharpness: 1.0,
      durationMs: 65,
      tier: 'outer',
    });

    // 2. Global <= 15 Hz lockout (>= 67 ms) rejects rapid follow-up
    expect(scheduler.fireOuterRidgePulse(0, 0, pxPerMm, 1030, 1.0)).toBe(false);
    expect(ticks).toHaveLength(1);

    // 3. Progressive outer glide from center (1.0) -> edge (0.5) -> far shoulder (0.15)
    expect(scheduler.fireOuterRidgePulse(0, 0, pxPerMm, 1100, 1.0)).toBe(true);
    // Center spacing is ~16.5px: moving 20px fires again at center
    expect(scheduler.fireOuterRidgePulse(20, 0, pxPerMm, 1200, 1.0)).toBe(true);
    // Edge (0.5) needs ~29.6px: moving 40px fires at reduced strength
    expect(scheduler.fireOuterRidgePulse(60, 0, pxPerMm, 1300, 0.5)).toBe(true);
    // Far shoulder (0.15) needs ~36.5px: a 20px slide is suppressed until spacing is reached
    expect(scheduler.fireOuterRidgePulse(80, 0, pxPerMm, 1400, 0.15)).toBe(false);
    expect(scheduler.fireOuterRidgePulse(100, 0, pxPerMm, 1500, 0.15)).toBe(true);

    const centerPulse = ticks.at(1)!;
    const edgePulse = ticks.at(3)!;
    const shoulderPulse = ticks.at(4)!;
    expect(centerPulse.intensity).toBeGreaterThan(edgePulse.intensity);
    expect(edgePulse.intensity).toBeGreaterThan(shoulderPulse.intensity);
    expect(centerPulse.durationMs!).toBeGreaterThan(edgePulse.durationMs!);
    expect(edgePulse.durationMs!).toBeGreaterThan(shoulderPulse.durationMs!);

    // 4. Below 0.08 proximity emits zero pulses for both outer glide and ridge stitch
    const countBeforeBlank = ticks.length;
    expect(scheduler.fireOuterRidgePulse(200, 0, pxPerMm, 1600, 0.05)).toBe(false);
    expect(scheduler.fireRidgeStitch(200, 0, true, 1700, 0.05, pxPerMm)).toBe(false);
    expect(scheduler.fireRidgeStitch(200, 0, false, 1800, 0.0, pxPerMm)).toBe(false);
    expect(ticks).toHaveLength(countBeforeBlank);
  });

  it('scales inner edge ticks and ridge stitch shoulder tiers cleanly while allowing outer preemption', () => {
    const { plugin, ticks } = createRecordingPlugin();
    const scheduler = new HapticScheduler(plugin);
    const pxPerMm = 5.5;

    // Inner edge tick scales smoothly from edge/fast-cross up to center without approaching outer crossing
    expect(scheduler.fireInnerEdgeTick(1000, 0.1)).toBe(true);
    expect(scheduler.fireInnerEdgeTick(1100, 1.0)).toBe(true);
    const lowInner = ticks.at(0)!;
    const highInner = ticks.at(1)!;
    expect(lowInner.tier).toBe('inner');
    expect(highInner.tier).toBe('inner');
    expect(lowInner.intensity).toBeGreaterThanOrEqual(0.44);
    expect(highInner.intensity).toBeCloseTo(0.78, 2);
    expect(highInner.durationMs).toBe(30);
    expect(lowInner.durationMs!).toBeGreaterThanOrEqual(22);
    expect(highInner.intensity).toBeGreaterThan(lowInner.intensity);

    // Outer crossing preempts a recent inner tick after >= 28ms (under 67ms global lockout)
    expect(scheduler.fireOuterEdgeHit(1135)).toBe(true);
    expect(ticks.at(2)).toMatchObject({ intensity: 1.0, durationMs: 65, tier: 'outer' });

    // Ridge stitch routes outer vs inner shoulder whispers cleanly with monotonic drop-off
    expect(scheduler.fireRidgeStitch(0, 0, false, 1250, 1.0, pxPerMm)).toBe(true);
    expect(scheduler.fireRidgeStitch(50, 0, false, 1350, 0.2, pxPerMm)).toBe(true);
    expect(scheduler.fireRidgeStitch(100, 0, true, 1450, 0.2, pxPerMm)).toBe(true);

    const innerCenterStitch = ticks.at(3)!;
    const innerShoulderStitch = ticks.at(4)!;
    const outerShoulderStitch = ticks.at(5)!;
    expect(innerCenterStitch).toMatchObject({ tier: 'inner', durationMs: 30 });
    expect(innerShoulderStitch.tier).toBe('inner');
    expect(innerCenterStitch.intensity).toBeGreaterThan(innerShoulderStitch.intensity);
    expect(outerShoulderStitch.tier).toBe('outer');
    expect(outerShoulderStitch.intensity).toBeGreaterThan(innerShoulderStitch.intensity);

    // Outer wall crossing preempts a recent low-intensity outer shoulder whisper after >= 28ms
    // so sweeping blank paper -> shoulder -> outer wall never drops the double-impact wall hit.
    expect(scheduler.fireOuterEdgeHit(1485)).toBe(true);
    expect(ticks.at(6)).toMatchObject({ intensity: 1.0, durationMs: 65, tier: 'outer' });

    // By contrast, a full-power outer crest pulse (>= 0.85) keeps the full 67ms global lockout.
    expect(scheduler.fireOuterRidgePulse(150, 0, pxPerMm, 1600, 1.0)).toBe(true);
    expect(scheduler.fireOuterEdgeHit(1635)).toBe(false);
  });
});
