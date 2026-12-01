import {
  getPreferredAudioLatencyHint,
  refreshExternalAudioMirrorState,
  requestPlaybackAudioSession,
  subscribeExternalAudioMirror,
} from '../platform/audioSession';
import type { FrameEdge } from './orientationAids';

export type VoiceChimeKind = 'mic_open' | 'confirm' | 'arrival';

const VOICE_DUCK_GAIN = Math.pow(10, -14 / 20);
const MAX_PLUCK_BUFFER_CACHE = 32;
const RESUME_WAIT_BUDGET_MS = 250;
const PENTATONIC_HZ: readonly number[] = [293.66, 329.63, 369.99, 440.0, 493.88, 587.33, 659.25, 739.99, 880.0];

interface ToneLayer {
  readonly type?: OscillatorType;
  readonly freq: number;
  readonly freqEnd?: number;
  readonly freqDur?: number;
  readonly peak: number;
  readonly attack?: number;
  readonly dur: number;
  readonly stopAfter?: number;
  readonly offset?: number;
  readonly filter?: readonly [BiquadFilterType, number, number?];
}

interface RidgeNodes {
  osc: OscillatorNode;
  harmOsc: OscillatorNode;
  subOsc: OscillatorNode;
  harmGain: GainNode;
  subGain: GainNode;
  filter: BiquadFilterNode;
  gain: GainNode;
  panner: StereoPannerNode | null;
}

interface ChartNodes {
  osc: OscillatorNode;
  harmOsc: OscillatorNode;
  gain: GainNode;
  panner: StereoPannerNode | null;
}

const clamp = (v: number, min: number, max: number, fb: number): number =>
  Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fb;

async function resumeWithinBudget(ctx: AudioContext): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const budget = new Promise<void>((resolve) => { timer = globalThis.setTimeout(resolve, RESUME_WAIT_BUDGET_MS); });
  try { await Promise.race([ctx.resume().catch(() => undefined), budget]); }
  catch { /* Resume may still require a direct user gesture. */ }
  finally { if (timer !== undefined) globalThis.clearTimeout(timer); }
}

function stopOsc(osc: OscillatorNode): void {
  try { osc.stop(); osc.disconnect(); } catch { /* Already stopped. */ }
}

/**
 * Sub-10ms Web Audio tactile synthesizer: 2-tier silhouette/inner knocks, Raised-Ink ridge trace,
 * Karplus-Strong strings, chart pitch glide, cardiac pulse, sonar beacon, and dock/voice earcons.
 */
export class TactileAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private synthBus: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private chart: ChartNodes | null = null;
  private ridge: RidgeNodes | null = null;
  private readonly pluckBufferCache = new Map<string, AudioBuffer>();
  private muted = false;
  private ducked = false;
  private disposed = false;
  private unsubscribeExternalMirror: (() => void) | null = null;

  getContext(): AudioContext | null { return this.ctx; }
  getMasterOutput(): AudioNode | null { return this.masterGain; }

  private canPlay(): boolean {
    return !this.disposed && Boolean(this.ctx && this.synthBus) && !this.muted && this.ctx!.state !== 'closed';
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    if (this.disposed || typeof window === 'undefined') return null;
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    try {
      const ctx = new Ctor({ latencyHint: getPreferredAudioLatencyHint() });
      this.unsubscribeExternalMirror ??= subscribeExternalAudioMirror(() => {
        if (!this.disposed && this.ctx) this.recycleContext();
      });
      void refreshExternalAudioMirrorState();

      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -10;
      comp.knee.value = 12;
      comp.ratio.value = 6;
      comp.attack.value = 0.003;
      comp.release.value = 0.12;

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.92;
      const bus = ctx.createGain();
      bus.gain.value = this.ducked ? VOICE_DUCK_GAIN : 1;
      bus.connect(master);
      master.connect(comp);
      comp.connect(ctx.destination);

      this.ctx = ctx;
      this.compressor = comp;
      this.masterGain = master;
      this.synthBus = bus;
      return ctx;
    } catch { return null; }
  }

  private createPannedDest(ctx: AudioContext, synthBus: GainNode, pan: number, atTime?: number): AudioNode {
    if (typeof ctx.createStereoPanner !== 'function') return synthBus;
    const panner = ctx.createStereoPanner();
    const clamped = clamp(pan, -0.85, 0.85, 0);
    if (atTime !== undefined) panner.pan.setValueAtTime(clamped, atTime);
    else panner.pan.value = clamped;
    panner.connect(synthBus);
    return panner;
  }

  private playLayers(layers: readonly ToneLayer[], pan?: number): void {
    if (!this.canPlay() || layers.length === 0) return;
    try {
      const ctx = this.ctx!;
      const bus = this.synthBus!;
      const now = ctx.currentTime;
      const dest = pan !== undefined ? this.createPannedDest(ctx, bus, pan, now) : bus;
      let remaining = layers.length;

      for (const l of layers) {
        const start = now + (l.offset ?? 0);
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = l.type ?? 'sine';
        osc.frequency.setValueAtTime(l.freq, start);
        if (l.freqEnd !== undefined) osc.frequency.exponentialRampToValueAtTime(l.freqEnd, start + (l.freqDur ?? l.dur));
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.linearRampToValueAtTime(l.peak, start + (l.attack ?? 0.003));
        gain.gain.exponentialRampToValueAtTime(0.0001, start + l.dur);

        let filter: BiquadFilterNode | null = null;
        if (l.filter) {
          filter = ctx.createBiquadFilter();
          filter.type = l.filter[0];
          filter.frequency.setValueAtTime(l.filter[1], start);
          if (l.filter[2] !== undefined) filter.Q.setValueAtTime(l.filter[2], start);
          osc.connect(filter);
          filter.connect(gain);
        } else {
          osc.connect(gain);
        }
        gain.connect(dest);
        osc.onended = () => {
          osc.disconnect();
          filter?.disconnect();
          gain.disconnect();
          remaining -= 1;
          if (remaining === 0 && dest !== bus) dest.disconnect();
        };
        osc.start(start);
        osc.stop(start + (l.stopAfter ?? l.dur + 0.008));
      }
    } catch { /* Ignore unavailable or interrupted Web Audio context. */ }
  }

  async unlock(): Promise<AudioContext | null> {
    if (this.disposed || typeof window === 'undefined') return null;
    requestPlaybackAudioSession();
    const ctx = this.ensureContext();
    if (!ctx) return null;
    if (ctx.state !== 'running' && ctx.state !== 'closed') await resumeWithinBudget(ctx);
    return this.ctx;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.ctx && this.masterGain) this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.92, this.ctx.currentTime, 0.015);
    if (muted) this.silenceContinuous();
  }

  setVoiceDucking(speaking: boolean): void {
    this.ducked = speaking;
    if (this.ctx && this.synthBus) {
      this.synthBus.gain.setTargetAtTime(speaking ? VOICE_DUCK_GAIN : 1, this.ctx.currentTime, speaking ? 0.02 : 0.08);
    }
  }

  playOuterEdgeContact(intensity = 1.0, pan = 0): void {
    const c = Math.min(1, Math.max(0.35, intensity));
    this.playLayers([
      { type: 'triangle', freq: 228, freqEnd: 196, freqDur: 0.11, peak: 0.52 * c, dur: 0.13, stopAfter: 0.125, filter: ['lowpass', 920, 1.6] },
      { freq: 432, freqEnd: 392, freqDur: 0.095, peak: 0.2 * c, dur: 0.098, stopAfter: 0.095 },
      { freq: 112, freqEnd: 78, freqDur: 0.068, peak: 0.48 * c, dur: 0.072, stopAfter: 0.068 },
      { type: 'triangle', freq: 1260, freqEnd: 840, freqDur: 0.014, peak: 0.28 * c, attack: 0.0015, dur: 0.016, stopAfter: 0.018, filter: ['bandpass', 1140, 2.4] },
    ], pan);
  }

  playOuterRidgePulse(velocityNorm = 0.5, pan = 0): void {
    const v = Math.min(1, Math.max(0.1, velocityNorm));
    this.playLayers([
      { type: 'triangle', freq: 226, freqEnd: 192, freqDur: 0.03, peak: 0.16 + 0.1 * v, attack: 0.0025, dur: 0.032, stopAfter: 0.038, filter: ['lowpass', 840, 1.4] },
      { freq: 440, freqEnd: 384, freqDur: 0.024, peak: 0.06 + 0.04 * v, attack: 0.002, dur: 0.026, stopAfter: 0.03 },
    ], pan);
  }

  playInnerEdgeTap(intensity = 0.3, pan = 0): void {
    const s = Math.min(1.25, Math.max(0.5, intensity / 0.3));
    this.playLayers([
      { freq: 680, freqEnd: 595, freqDur: 0.032, peak: 0.11 * s, attack: 0.002, dur: 0.034, stopAfter: 0.04 },
      { type: 'triangle', freq: 1360, freqEnd: 1040, freqDur: 0.01, peak: 0.028 * s, attack: 0.0015, dur: 0.012, stopAfter: 0.015, filter: ['bandpass', 1280, 2.5] },
    ], pan);
  }

  playRidgeCrossing(yNorm: number, pan: number, isMajorWall: boolean, intensity = 0.85): void {
    const c = clamp(intensity, 0.15, 1, 0.85);
    const hz = 920 * Math.pow(1550 / 920, 1 - clamp(yNorm, 0, 1, 0.5));
    const layers: ToneLayer[] = [
      { type: 'triangle', freq: hz, freqEnd: hz * 0.68, freqDur: 0.016, peak: 0.26 * c, attack: 0.0018, dur: 0.017, stopAfter: 0.022, filter: ['bandpass', hz * 0.96, 3.4] },
    ];
    if (isMajorWall) layers.push({ freq: 78, freqEnd: 52, freqDur: 0.044, peak: 0.34 * c, dur: 0.048, stopAfter: 0.054 });
    this.playLayers(layers, pan);
  }

  updateRidgeTrace(ridgeProximity: number, yNorm: number, pan: number, velocityNorm: number, isMajorWall: boolean, active: boolean): void {
    if (!this.canPlay()) return;
    const prox = clamp(ridgeProximity, 0, 1, 0);
    if (!active || prox <= 0.01) { this.silenceRidgeTrace(); return; }
    try {
      const ctx = this.ctx!;
      const now = ctx.currentTime;
      if (!this.ridge) {
        const osc = ctx.createOscillator();
        const harmOsc = ctx.createOscillator();
        const subOsc = ctx.createOscillator();
        const harmGain = ctx.createGain();
        const subGain = ctx.createGain();
        const filter = ctx.createBiquadFilter();
        const gain = ctx.createGain();
        osc.type = harmOsc.type = subOsc.type = 'sine';
        harmGain.gain.value = 0.16;
        subGain.gain.value = gain.gain.value = 0.0001;
        filter.type = 'lowpass';
        filter.frequency.value = 1200;
        filter.Q.value = 0.7;
        osc.connect(filter);
        harmOsc.connect(harmGain); harmGain.connect(filter);
        subOsc.connect(subGain); subGain.connect(filter);
        filter.connect(gain);
        const dest = this.createPannedDest(ctx, this.synthBus!, 0);
        gain.connect(dest);
        osc.start(); harmOsc.start(); subOsc.start();
        this.ridge = { osc, harmOsc, subOsc, harmGain, subGain, filter, gain, panner: dest !== this.synthBus ? (dest as StereoPannerNode) : null };
      }
      const r = this.ridge;
      const hz = 220 * Math.pow(3, 1 - clamp(yNorm, 0, 1, 0.5));
      const shaped = Math.pow(prox, 1.35);
      const velPresence = 0.68 + clamp(velocityNorm, 0, 1, 0.28) * 0.32;
      r.osc.frequency.setTargetAtTime(hz, now, 0.015);
      r.harmOsc.frequency.setTargetAtTime(hz * 2, now, 0.015);
      r.subOsc.frequency.setTargetAtTime(hz * 0.5, now, 0.015);
      r.harmGain.gain.setTargetAtTime(0.04 + 0.16 * prox, now, 0.018);
      r.subGain.gain.setTargetAtTime(isMajorWall ? Math.max(0.0001, 0.24 * shaped) : 0.0001, now, 0.018);
      r.filter.frequency.setTargetAtTime(Math.min(4200, Math.max(360, hz * (1.25 + 2.6 * prox))), now, 0.018);
      r.gain.gain.setTargetAtTime(Math.max(0.0001, (isMajorWall ? 0.13 : 0.105) * shaped * velPresence), now, 0.016);
      r.panner?.pan.setTargetAtTime(clamp(pan, -0.85, 0.85, 0), now, 0.018);
    } catch { /* Ignore unavailable or interrupted Web Audio context. */ }
  }

  playStepTransition(direction: 'enter' | 'exit', pan: number): void {
    const enter = direction === 'enter';
    const dur = enter ? 0.026 : 0.032;
    this.playLayers([{
      type: enter ? 'triangle' : 'sine', freq: enter ? 280 : 220, freqEnd: enter ? 420 : 130,
      peak: enter ? 0.11 : 0.1, dur, stopAfter: dur + 0.006, filter: ['lowpass', enter ? 1200 : 520],
    }], pan);
  }

  private getOrSynthesizePluckBuffer(safeHz: number, sr: number, durationSec: number): AudioBuffer {
    const key = `${Math.round(safeHz * 10)}:${sr}`;
    const cached = this.pluckBufferCache.get(key);
    if (cached) { this.pluckBufferCache.delete(key); this.pluckBufferCache.set(key, cached); return cached; }
    const total = Math.floor(sr * durationSec);
    const delayLen = Math.max(8, Math.round(sr / safeHz));
    const buffer = this.ctx!.createBuffer(1, total, sr);
    const ch = buffer.getChannelData(0);
    let seed = Math.round(safeHz * 1000) ^ 0x9e3779b9;
    const ring = new Float32Array(delayLen);
    let prev = 0;
    for (let i = 0; i < delayLen; i += 1) {
      seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
      prev = 0.65 * prev + 0.35 * (((seed >>> 0) / 0xffffffff) * 2 - 1);
      ring[i] = prev;
    }
    const damp = 0.994 - Math.min(0.012, (safeHz - 80) * 0.000018);
    for (let i = 0, idx = 0; i < total; i += 1) {
      const next = idx + 1 < delayLen ? idx + 1 : 0;
      const sample = ring[idx] ?? 0;
      ch[i] = sample;
      ring[idx] = 0.5 * (sample + (ring[next] ?? 0)) * damp;
      idx = next;
    }
    if (this.pluckBufferCache.size >= MAX_PLUCK_BUFFER_CACHE) {
      const oldest = this.pluckBufferCache.keys().next().value;
      if (oldest !== undefined) this.pluckBufferCache.delete(oldest);
    }
    this.pluckBufferCache.set(key, buffer);
    return buffer;
  }

  pluckString(noteHz: number, velocityNorm = 0.75, pan = 0): void {
    if (!this.canPlay()) return;
    const ctx = this.ctx!;
    const bus = this.synthBus!;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.getOrSynthesizePluckBuffer(clamp(noteHz, 55, 2000, 220), ctx.sampleRate, 2.0);
    const body = ctx.createBiquadFilter();
    body.type = 'peaking'; body.frequency.setValueAtTime(210, now); body.Q.setValueAtTime(1.4, now); body.gain.setValueAtTime(4.5, now);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.24 + Math.min(1, Math.max(0.15, velocityNorm)) * 0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 2.0);
    const dest = this.createPannedDest(ctx, bus, pan, now);
    src.connect(body); body.connect(gain); gain.connect(dest);
    src.onended = () => { src.disconnect(); body.disconnect(); gain.disconnect(); if (dest !== bus) dest.disconnect(); };
    src.start(now);
  }

  updateChartPitch(yNorm: number, pan = 0, active = true): void {
    if (!this.canPlay()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    if (!active) { this.chart?.gain.gain.setTargetAtTime(0.0001, now, 0.025); return; }
    if (!this.chart) {
      const osc = ctx.createOscillator();
      const harmOsc = ctx.createOscillator();
      const harmGain = ctx.createGain();
      const gain = ctx.createGain();
      osc.type = 'sine'; harmOsc.type = 'triangle'; harmGain.gain.value = 0.22; gain.gain.value = 0.0001;
      osc.connect(gain); harmOsc.connect(harmGain); harmGain.connect(gain);
      const dest = this.createPannedDest(ctx, this.synthBus!, 0);
      gain.connect(dest);
      osc.start(); harmOsc.start();
      this.chart = { osc, harmOsc, gain, panner: dest !== this.synthBus ? (dest as StereoPannerNode) : null };
    }
    const hz = 196 * Math.pow(6, Math.min(1, Math.max(0, yNorm)));
    this.chart.osc.frequency.setTargetAtTime(hz, now, 0.018);
    this.chart.harmOsc.frequency.setTargetAtTime(hz * 2, now, 0.018);
    this.chart.gain.gain.setTargetAtTime(0.14, now, 0.02);
    this.chart.panner?.pan.setTargetAtTime(Math.min(0.85, Math.max(-0.85, pan)), now, 0.02);
  }

  playHeartbeat(bpm: number, intensity = 0.72): void {
    const dub = Math.min(0.24, Math.max(0.11, (60 / clamp(bpm, 40, 220, 72)) * 0.26));
    const lvl = Math.min(1, Math.max(0.15, intensity));
    this.playLayers([
      { freq: 68, freqEnd: 42, peak: 0.34 * lvl, attack: 0.014, dur: 0.11, stopAfter: 0.12, filter: ['lowpass', 140] },
      { freq: 86, freqEnd: 52, peak: 0.24 * lvl, attack: 0.014, dur: 0.085, stopAfter: 0.095, offset: dub, filter: ['lowpass', 140] },
    ]);
  }

  playFrameBump(edge: FrameEdge): void {
    const pan = edge === 'left' ? -0.85 : edge === 'right' ? 0.85 : 0;
    this.playLayers([{ type: 'triangle', freq: edge === 'top' ? 104 : 90, freqEnd: 54, freqDur: 0.065, peak: 0.28, attack: 0.004, dur: 0.07, stopAfter: 0.075 }], pan);
  }

  playHazardCue(severity: 'caution' | 'hot' = 'hot', pan = 0): void {
    this.playLayers((severity === 'hot' ? [0, 0.09] : [0]).map((offset): ToneLayer => ({
      type: 'sawtooth', freq: severity === 'hot' ? 440 : 330, peak: 0.14, attack: 0.006, dur: 0.065, stopAfter: 0.07, offset, filter: ['lowpass', 1100],
    })), pan);
  }

  playVerifyBeacon(pan = 0): void {
    this.playLayers([
      { freq: 440, peak: 0.16, attack: 0.007, dur: 0.12, stopAfter: 0.132 },
      { freq: 880, peak: 0.08, attack: 0.005, dur: 0.105, stopAfter: 0.115 },
    ], pan);
  }

  playChartRulerTick(kind: 'quarter' | 'origin' | 'peak', pan = 0): void {
    if (kind === 'quarter') {
      return this.playLayers([{ type: 'triangle', freq: 784, freqEnd: 620, freqDur: 0.024, peak: 0.1, attack: 0.002, dur: 0.026, stopAfter: 0.032 }], pan);
    }
    const dur = kind === 'peak' ? 0.068 : 0.055;
    this.playLayers([
      { freq: kind === 'peak' ? 1046.5 : 329.63, peak: 0.13, dur, stopAfter: dur + 0.01 },
      { freq: kind === 'peak' ? 1567.98 : 659.25, peak: 0.05, dur: dur * 0.8, stopAfter: dur * 0.85 },
    ], pan);
  }

  playSpatialBeaconPing(pan: number, yNorm: number, isAccent = false): void {
    const hz = PENTATONIC_HZ[Math.round((1 - clamp(yNorm, 0, 1, 0.5)) * (PENTATONIC_HZ.length - 1))] ?? 440;
    const layers: ToneLayer[] = [
      { freq: hz, peak: 0.16, attack: 0.004, dur: 0.09, stopAfter: 0.1 },
      { type: 'triangle', freq: hz * 4, peak: 0.024, attack: 0.002, dur: 0.016, stopAfter: 0.02 },
    ];
    if (isAccent) layers.push({ freq: hz * 2, peak: 0.055, attack: 0.004, dur: 0.08, stopAfter: 0.09 });
    this.playLayers(layers, pan);
  }

  playSilenceAck(): void {
    this.playLayers([{ freq: 260, freqEnd: 140, peak: 0.07, dur: 0.028, stopAfter: 0.034 }]);
  }

  playVoiceChime(kind: VoiceChimeKind): void {
    const notes: ToneLayer[] = kind === 'mic_open'
      ? [{ freq: 587.33, offset: 0, dur: 0.055, peak: 0.14 }, { freq: 880, offset: 0.055, dur: 0.07, peak: 0.14 }]
      : kind === 'confirm'
        ? [{ freq: 659.25, offset: 0, dur: 0.055, peak: 0.12 }, { freq: 523.25, offset: 0.055, dur: 0.085, peak: 0.12 }]
        : [{ freq: 523.25, offset: 0, dur: 0.065, peak: 0.13 }, { freq: 659.25, offset: 0.06, dur: 0.065, peak: 0.13 }, { freq: 783.99, offset: 0.12, dur: 0.12, peak: 0.14 }];
    this.playLayers(notes.map((n) => ({ attack: 0.004, stopAfter: n.dur + 0.01, ...n })));
  }

  suspendForBackground(): void {
    this.silenceContinuous();
    if (this.ctx?.state === 'running') void this.ctx.suspend().catch(() => undefined);
  }

  silenceRidgeTrace(): void {
    if (!this.ctx || this.ctx.state === 'closed' || !this.ridge) return;
    const now = this.ctx.currentTime;
    this.ridge.gain.gain.setTargetAtTime(0.0001, now, 0.014);
    this.ridge.subGain.gain.setTargetAtTime(0.0001, now, 0.014);
  }

  silenceSurfaceContinuous(): void { this.silenceRidgeTrace(); }

  silenceContinuous(): void {
    this.silenceSurfaceContinuous();
    if (this.ctx && this.chart) this.chart.gain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.02);
  }

  private recycleContext(): void {
    this.silenceContinuous();
    if (this.ridge) {
      stopOsc(this.ridge.osc); stopOsc(this.ridge.harmOsc); stopOsc(this.ridge.subOsc);
      this.ridge.harmGain.disconnect(); this.ridge.subGain.disconnect(); this.ridge.filter.disconnect();
      this.ridge.gain.disconnect(); this.ridge.panner?.disconnect();
      this.ridge = null;
    }
    if (this.chart) {
      stopOsc(this.chart.osc); stopOsc(this.chart.harmOsc);
      this.chart.gain.disconnect(); this.chart.panner?.disconnect();
      this.chart = null;
    }
    this.synthBus?.disconnect(); this.masterGain?.disconnect(); this.compressor?.disconnect();
    this.synthBus = this.masterGain = null;
    this.compressor = null;
    if (this.ctx) { void this.ctx.close().catch(() => undefined); this.ctx = null; }
    this.pluckBufferCache.clear();
  }

  dispose(): void {
    this.disposed = true;
    this.unsubscribeExternalMirror?.();
    this.unsubscribeExternalMirror = null;
    this.recycleContext();
  }
}
