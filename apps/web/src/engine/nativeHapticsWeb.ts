import { WebPlugin } from '@capacitor/core';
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

function isVibrateSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.vibrate === 'function'
  );
}

function clampPauseMs(value: number): number {
  if (!Number.isFinite(value)) {
    return 16;
  }
  return Math.round(Math.min(250, Math.max(0, value)));
}

function safeVibrate(pattern: number | readonly number[]): void {
  if (!isVibrateSupported()) {
    return;
  }
  try {
    if (typeof pattern === 'number') {
      const ms = pattern <= 0 ? 0 : clampDurationMs(pattern, 16);
      navigator.vibrate(ms);
      return;
    }
    const clamped: number[] = [];
    for (let i = 0; i < pattern.length; i += 1) {
      const segment = pattern.at(i) ?? 0;
      // Even indices are vibration bursts; odd indices are silent pauses.
      if (i % 2 === 0) {
        clamped.push(clampDurationMs(segment, 14));
      } else {
        clamped.push(clampPauseMs(segment));
      }
    }
    if (clamped.length > 0) {
      navigator.vibrate(clamped);
    }
  } catch {
    // Web Vibration API may be blocked by user-gesture or OS policy (e.g. iOS Safari).
  }
}

export class TactileHapticsWeb
  extends WebPlugin
  implements TactileHapticsPluginInterface
{
  async edgeTick(options: EdgeTickOptions): Promise<void> {
    const intensity = clampUnit(options.intensity, 0.7);
    if (intensity <= 0.01) {
      return;
    }
    const sharpness = clampUnit(options.sharpness ?? 0.85, 0.85);
    const requestedMs =
      options.durationMs !== undefined && Number.isFinite(options.durationMs)
        ? Math.round(options.durationMs)
        : undefined;
    if (options.tier === 'dock') {
      safeVibrate([18, 24, 18, 24, 28]);
      return;
    }
    if (options.tier === 'outer') {
      if (intensity >= 0.98 && (requestedMs ?? 0) >= 58) {
        // Initial heavy outer-silhouette crossing hit (matches Android double-impact wall hit)
        safeVibrate([65, 16, 48]);
        return;
      }
      // Proportional outer ridge crest (48ms) -> edge (25ms) -> shoulder whisper (8..10ms)
      const rawOuterMs = requestedMs ?? Math.round(8 + intensity * 42);
      safeVibrate(Math.min(54, Math.max(6, rawOuterMs)));
      return;
    }
    if (options.tier === 'inner') {
      // Proportional inner structural ridge center (30ms) -> edge (17ms) -> shoulder (8..9ms)
      const rawInnerMs = requestedMs ?? Math.round(6 + intensity * 28);
      safeVibrate(Math.min(34, Math.max(5, rawInnerMs)));
      return;
    }
    const defaultMs = Math.round(14 + intensity * 24 + (1 - sharpness) * 10);
    const duration = clampDurationMs(options.durationMs, defaultMs);
    safeVibrate(duration);
  }

  async surfaceTexture(options: SurfaceTextureOptions): Promise<void> {
    const intensity = clampUnit(options.intensity, 0.45);
    const velocity = clampUnit(options.velocityNorm ?? 0.5, 0.5);
    if (intensity <= 0.01 || velocity <= 0.02) {
      return;
    }
    const sharpness = clampUnit(options.sharpness, 0.5);
    const material = sanitizeHapticMaterial(options.material);
    const baseDuration = clampDurationMs(options.durationMs, 24);
    const scale = 0.5 + 0.5 * intensity * (0.4 + 0.6 * velocity);

    switch (material) {
      case 'smooth':
        safeVibrate(clampDurationMs(Math.round(baseDuration * 0.45 * scale), 10));
        return;
      case 'paper':
        safeVibrate([
          clampDurationMs(Math.round(8 * scale), 8),
          14,
          clampDurationMs(Math.round((8 + sharpness * 10) * scale), 10),
        ]);
        return;
      case 'metal':
        safeVibrate(clampDurationMs(Math.round((10 + sharpness * 14) * scale), 14));
        return;
      case 'organic':
        safeVibrate(clampDurationMs(Math.round(baseDuration * 0.85 * scale), 18));
        return;
      case 'water':
        safeVibrate([
          clampDurationMs(Math.round(10 * scale), 10),
          22,
          clampDurationMs(Math.round(12 * scale), 12),
        ]);
        return;
      case 'wood':
        safeVibrate([
          clampDurationMs(Math.round(12 * scale), 12),
          18,
          clampDurationMs(Math.round(10 * scale), 10),
        ]);
        return;
      case 'stone':
        safeVibrate([
          clampDurationMs(Math.round((12 + sharpness * 8) * scale), 14),
          14,
          clampDurationMs(Math.round((14 + sharpness * 8) * scale), 16),
        ]);
        return;
      case 'hazard':
        safeVibrate([
          clampDurationMs(Math.round(28 * scale), 26),
          24,
          clampDurationMs(Math.round(28 * scale), 26),
        ]);
        return;
      case 'string':
        safeVibrate([
          clampDurationMs(Math.round(16 * scale), 14),
          12,
          clampDurationMs(Math.round(10 * scale), 10),
          10,
          clampDurationMs(Math.round(6 * scale), 6),
        ]);
        return;
    }
  }

  async heartbeat(options: HeartbeatOptions): Promise<void> {
    const bpm = clampBpm(options.bpm, 72);
    const intensity = clampUnit(options.intensity ?? 0.7, 0.7);
    if (intensity <= 0.01) {
      return;
    }
    const beatPeriodMs = 60_000 / bpm;
    const lubMs = clampDurationMs(Math.round(18 + intensity * 18), 26);
    const gapMs = clampPauseMs(Math.min(180, Math.max(65, beatPeriodMs * 0.22)));
    const dubMs = clampDurationMs(Math.round(12 + intensity * 14), 18);
    safeVibrate([lubMs, gapMs, dubMs]);
  }

  async hazardPulse(options: HazardPulseOptions): Promise<void> {
    const intensity = clampUnit(options.intensity, 0.85);
    if (intensity <= 0.01) {
      return;
    }
    const severity = options.severity === 'hot' ? 'hot' : 'caution';
    if (severity === 'hot') {
      const strong = clampDurationMs(Math.round(35 + intensity * 35), 56);
      const tail = clampDurationMs(Math.round(25 + intensity * 25), 40);
      safeVibrate([strong, 35, strong, 35, tail]);
      return;
    }
    const primary = clampDurationMs(Math.round(26 + intensity * 24), 40);
    const secondary = clampDurationMs(Math.round(20 + intensity * 20), 32);
    safeVibrate([primary, 45, secondary]);
  }

  async stop(): Promise<void> {
    safeVibrate(0);
  }

  async getCapabilities(): Promise<HapticCapabilities> {
    const hasWebVibrate = isVibrateSupported();
    return {
      platform: 'web',
      supported: hasWebVibrate,
      hasLraComposition: false,
      hasCoreHaptics: false,
      hasWebVibrate,
    };
  }
}
