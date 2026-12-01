import { WebPlugin } from '@capacitor/core';
import {
  clampBpm, clampDurationMs, clampUnit, sanitizeHapticMaterial,
  type EdgeTickOptions, type HapticCapabilities, type HazardPulseOptions,
  type HeartbeatOptions, type SurfaceTextureOptions, type TactileHapticsPluginInterface,
} from './nativeHapticsTypes.js';

const hasVibrate = (): boolean => typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
const clampPause = (v: number): number => (Number.isFinite(v) ? Math.round(Math.min(250, Math.max(0, v))) : 16);

function safeVibrate(pattern: number | readonly number[]): void {
  if (!hasVibrate()) return;
  try {
    if (typeof pattern === 'number') { navigator.vibrate(pattern <= 0 ? 0 : clampDurationMs(pattern, 16)); return; }
    const clamped = pattern.map((seg, i) => (i % 2 === 0 ? clampDurationMs(seg, 14) : clampPause(seg)));
    if (clamped.length > 0) navigator.vibrate(clamped);
  } catch { /* Web Vibration API may be blocked by gesture or OS policy. */ }
}

export class TactileHapticsWeb extends WebPlugin implements TactileHapticsPluginInterface {
  async edgeTick(o: EdgeTickOptions): Promise<void> {
    const intensity = clampUnit(o.intensity, 0.7);
    if (intensity <= 0.01) return;
    const sharpness = clampUnit(o.sharpness ?? 0.85, 0.85);
    const reqMs = o.durationMs !== undefined && Number.isFinite(o.durationMs) ? Math.round(o.durationMs) : undefined;
    if (o.tier === 'dock') return safeVibrate([18, 24, 18, 24, 28]);
    if (o.tier === 'outer') {
      if (intensity >= 0.98 && (reqMs ?? 0) >= 58) return safeVibrate([65, 16, 48]);
      return safeVibrate(Math.min(54, Math.max(6, reqMs ?? Math.round(8 + intensity * 42))));
    }
    if (o.tier === 'inner') return safeVibrate(Math.min(34, Math.max(5, reqMs ?? Math.round(6 + intensity * 28))));
    safeVibrate(clampDurationMs(o.durationMs, Math.round(14 + intensity * 24 + (1 - sharpness) * 10)));
  }

  async surfaceTexture(o: SurfaceTextureOptions): Promise<void> {
    const intensity = clampUnit(o.intensity, 0.45);
    const velocity = clampUnit(o.velocityNorm ?? 0.5, 0.5);
    if (intensity <= 0.01 || velocity <= 0.02) return;
    const sharp = clampUnit(o.sharpness, 0.5);
    const base = clampDurationMs(o.durationMs, 24);
    const s = 0.5 + 0.5 * intensity * (0.4 + 0.6 * velocity);
    const b = (ms: number, fb: number): number => clampDurationMs(Math.round(ms * s), fb);
    switch (sanitizeHapticMaterial(o.material)) {
      case 'smooth': return safeVibrate(b(base * 0.45, 10));
      case 'paper': return safeVibrate([b(8, 8), 14, b(8 + sharp * 10, 10)]);
      case 'metal': return safeVibrate(b(10 + sharp * 14, 14));
      case 'organic': return safeVibrate(b(base * 0.85, 18));
      case 'water': return safeVibrate([b(10, 10), 22, b(12, 12)]);
      case 'wood': return safeVibrate([b(12, 12), 18, b(10, 10)]);
      case 'stone': return safeVibrate([b(12 + sharp * 8, 14), 14, b(14 + sharp * 8, 16)]);
      case 'hazard': return safeVibrate([b(28, 26), 24, b(28, 26)]);
      case 'string': return safeVibrate([b(16, 14), 12, b(10, 10), 10, b(6, 6)]);
    }
  }

  async heartbeat(o: HeartbeatOptions): Promise<void> {
    const i = clampUnit(o.intensity ?? 0.7, 0.7);
    if (i <= 0.01) return;
    const gap = clampPause(Math.min(180, Math.max(65, (60_000 / clampBpm(o.bpm, 72)) * 0.22)));
    safeVibrate([clampDurationMs(Math.round(18 + i * 18), 26), gap, clampDurationMs(Math.round(12 + i * 14), 18)]);
  }

  async hazardPulse(o: HazardPulseOptions): Promise<void> {
    const i = clampUnit(o.intensity, 0.85);
    if (i <= 0.01) return;
    if (o.severity === 'hot') {
      const strong = clampDurationMs(Math.round(35 + i * 35), 56);
      return safeVibrate([strong, 35, strong, 35, clampDurationMs(Math.round(25 + i * 25), 40)]);
    }
    safeVibrate([clampDurationMs(Math.round(26 + i * 24), 40), 45, clampDurationMs(Math.round(20 + i * 20), 32)]);
  }

  async stop(): Promise<void> { safeVibrate(0); }

  async getCapabilities(): Promise<HapticCapabilities> {
    const hasWebVibrate = hasVibrate();
    return { platform: 'web', supported: hasWebVibrate, hasLraComposition: false, hasCoreHaptics: false, hasWebVibrate };
  }
}
