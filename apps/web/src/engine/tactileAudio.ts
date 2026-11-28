import {
  TACTILE_CONSTANTS,
  type SurfaceMaterial,
  type SvgPoint,
} from '@fingertip/shared';
import { FourierTimbreSynth } from './fourierTimbre';
import type { FrameEdge } from './orientationAids';

export type VoiceChimeKind = 'mic_open' | 'confirm' | 'arrival';

interface MaterialFrictionPreset {
  readonly id: number;
  readonly brightness: number;
  readonly resonance: number;
  readonly grainHz: number;
  readonly grainDepth: number;
  readonly gain: number;
}

const MATERIAL_PRESETS: Record<SurfaceMaterial, MaterialFrictionPreset> = {
  smooth: { id: 0, brightness: 1050, resonance: 0.9, grainHz: 24, grainDepth: 0.12, gain: 0.34 },
  paper: { id: 1, brightness: 2650, resonance: 1.6, grainHz: 78, grainDepth: 0.38, gain: 0.42 },
  metal: { id: 2, brightness: 4100, resonance: 5.5, grainHz: 112, grainDepth: 0.32, gain: 0.36 },
  organic: { id: 3, brightness: 920, resonance: 1.3, grainHz: 32, grainDepth: 0.24, gain: 0.44 },
  water: { id: 4, brightness: 1650, resonance: 3.4, grainHz: 46, grainDepth: 0.36, gain: 0.40 },
  wood: { id: 5, brightness: 1380, resonance: 2.2, grainHz: 58, grainDepth: 0.48, gain: 0.46 },
  stone: { id: 6, brightness: 2950, resonance: 1.9, grainHz: 96, grainDepth: 0.56, gain: 0.42 },
  hazard: { id: 7, brightness: 2200, resonance: 3.8, grainHz: 145, grainDepth: 0.65, gain: 0.46 },
  string: { id: 8, brightness: 3400, resonance: 4.8, grainHz: 120, grainDepth: 0.28, gain: 0.32 },
};

// -14 dB ducking gain while Gradium TTS speaks
const VOICE_DUCK_GAIN = Math.pow(10, -14 / 20);
const WORKLET_URL = '/worklets/tactile-friction.js';
const MAX_PLUCK_BUFFER_CACHE = 32;
// D major pentatonic spanning ~293 Hz (bottom, yNorm = 1) to 880 Hz (top, yNorm = 0)
const SPATIAL_BEACON_PENTATONIC_HZ: readonly number[] = [
  293.66,
  329.63,
  369.99,
  440.0,
  493.88,
  587.33,
  659.25,
  739.99,
  880.0,
];
const PROGRESS_PULSE_CYCLE_HZ: readonly number[] = [392, 440, 494];

interface AudioSessionNavigator extends Navigator {
  audioSession?: {
    type: 'auto' | 'playback' | 'transient' | 'transient-solo' | 'ambient' | 'play-and-record';
  };
}

function setSafariAudioSessionType(type: 'playback' | 'play-and-record'): void {
  if (typeof navigator === 'undefined') {
    return;
  }
  const nav = navigator as AudioSessionNavigator;
  if (nav.audioSession && nav.audioSession.type !== type) {
    try {
      nav.audioSession.type = type;
    } catch {
      // Ignore unsupported audioSession transitions.
    }
  }
}

/**
 * Sub-10ms Web Audio tactile synthesizer:
 * - Static AudioWorklet velocity-coupled surface friction
 * - 18ms woodblock ridge tick + 80Hz chassis thump
 * - Karplus-Strong plucked acoustic strings
 * - <15ms Fourier contour harmonic synth
 * - Continuous chart x-pitch glide
 * - 72-150 BPM cardiac lub-dub pulse
 * - Sonoice sonar & 90Hz bezel frame knock
 * - -14 dB synth ducking while Gradium speaks
 * - iOS Safari navigator.audioSession loudspeaker guard
 */
export class TactileAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private synthBus: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private frictionNode: AudioWorkletNode | null = null;
  private frictionPanner: StereoPannerNode | null = null;
  private fourierSynth: FourierTimbreSynth | null = null;

  private chartOsc: OscillatorNode | null = null;
  private chartHarmOsc: OscillatorNode | null = null;
  private chartGain: GainNode | null = null;
  private chartPanner: StereoPannerNode | null = null;

  private ridgeOsc: OscillatorNode | null = null;
  private ridgeHarmOsc: OscillatorNode | null = null;
  private ridgeSubOsc: OscillatorNode | null = null;
  private ridgeHarmGain: GainNode | null = null;
  private ridgeSubGain: GainNode | null = null;
  private ridgeFilter: BiquadFilterNode | null = null;
  private ridgeGain: GainNode | null = null;
  private ridgePanner: StereoPannerNode | null = null;

  private workletLoaded = false;
  private workletLoadingPromise: Promise<boolean> | null = null;
  private readonly pluckBufferCache = new Map<string, AudioBuffer>();
  private shutterNoiseBuffer: AudioBuffer | null = null;
  private muted = false;
  private ducked = false;
  private disposed = false;

  getContext(): AudioContext | null {
    return this.ctx;
  }

  getMasterOutput(): AudioNode | null {
    return this.masterGain;
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) {
      return this.ctx;
    }
    if (this.disposed || typeof window === 'undefined') {
      return null;
    }
    const AudioCtxCtor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtxCtor) {
      return null;
    }
    try {
      const ctx = new AudioCtxCtor({ latencyHint: 'interactive' });

      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -10;
      compressor.knee.value = 12;
      compressor.ratio.value = 6;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.12;

      const masterGain = ctx.createGain();
      masterGain.gain.value = this.muted ? 0 : 0.92;

      const synthBus = ctx.createGain();
      synthBus.gain.value = this.ducked ? VOICE_DUCK_GAIN : 1;

      synthBus.connect(masterGain);
      masterGain.connect(compressor);
      compressor.connect(ctx.destination);

      this.ctx = ctx;
      this.compressor = compressor;
      this.masterGain = masterGain;
      this.synthBus = synthBus;
      this.fourierSynth = new FourierTimbreSynth(ctx, synthBus);
      return ctx;
    } catch {
      return null;
    }
  }

  private createPannedDest(
    ctx: AudioContext,
    synthBus: GainNode,
    pan: number,
    atTime?: number
  ): AudioNode {
    if (typeof ctx.createStereoPanner !== 'function') {
      return synthBus;
    }
    const panner = ctx.createStereoPanner();
    const clampedPan = Number.isFinite(pan) ? Math.min(0.85, Math.max(-0.85, pan)) : 0;
    if (atTime !== undefined) {
      panner.pan.setValueAtTime(clampedPan, atTime);
    } else {
      panner.pan.value = clampedPan;
    }
    panner.connect(synthBus);
    return panner;
  }

  async unlock(): Promise<AudioContext | null> {
    if (this.disposed || typeof window === 'undefined') {
      return null;
    }

    // iOS Safari loudspeaker guard: default to 'playback' on first user tap.
    setSafariAudioSessionType('playback');

    const ctx = this.ensureContext();
    if (!ctx) {
      return null;
    }

    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        // Resume may still require a direct user gesture.
      }
    }

    await this.ensureWorkletLoaded();
    return this.ctx;
  }

  async ensureWorkletLoaded(): Promise<boolean> {
    if (this.workletLoaded) {
      return true;
    }
    if (!this.ctx || !this.ctx.audioWorklet || !this.synthBus) {
      return false;
    }
    if (this.workletLoadingPromise) {
      return this.workletLoadingPromise;
    }

    this.workletLoadingPromise = (async () => {
      try {
        await this.ctx!.audioWorklet.addModule(WORKLET_URL);
        if (this.disposed || !this.ctx || !this.synthBus) {
          return false;
        }
        const node = new AudioWorkletNode(this.ctx, 'tactile-friction-processor', {
          numberOfInputs: 0,
          numberOfOutputs: 1,
          outputChannelCount: [2],
        });

        const dest = this.createPannedDest(this.ctx, this.synthBus, 0);
        node.connect(dest);
        this.frictionPanner = dest !== this.synthBus ? (dest as StereoPannerNode) : null;

        this.frictionNode = node;
        this.workletLoaded = true;
        return true;
      } catch {
        this.workletLoaded = false;
        return false;
      } finally {
        this.workletLoadingPromise = null;
      }
    })();

    return this.workletLoadingPromise;
  }

  enterMicCaptureMode(): void {
    setSafariAudioSessionType('play-and-record');
  }

  exitMicCaptureMode(): void {
    setSafariAudioSessionType('playback');
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.92, this.ctx.currentTime, 0.015);
    }
    if (muted) {
      this.silenceContinuous();
    }
  }

  setVoiceDucking(speaking: boolean): void {
    this.ducked = speaking;
    const target = speaking ? VOICE_DUCK_GAIN : 1;
    if (this.ctx && this.synthBus) {
      this.synthBus.gain.setTargetAtTime(target, this.ctx.currentTime, speaking ? 0.02 : 0.08);
    }
    if (this.ctx && this.frictionNode) {
      const duckParam = this.frictionNode.parameters.get('ducking');
      duckParam?.setTargetAtTime(target, this.ctx.currentTime, 0.025);
    }
  }

  updateFriction(
    material: SurfaceMaterial,
    velocityPxPerSec: number,
    pan = 0,
    active = true
  ): void {
    if (!this.ctx || !this.frictionNode || this.muted) {
      return;
    }
    const now = this.ctx.currentTime;
    const preset = MATERIAL_PRESETS[material];
    const moving = active && velocityPxPerSec >= TACTILE_CONSTANTS.MOTION_ACTIVE_MIN_PX_PER_SEC;
    const velNorm = moving ? Math.min(1, velocityPxPerSec / 360) : 0;

    const params = this.frictionNode.parameters;
    params.get('velocity')?.setTargetAtTime(velNorm, now, 0.012);
    params.get('gain')?.setTargetAtTime(moving ? preset.gain : 0, now, 0.015);
    params.get('brightness')?.setTargetAtTime(preset.brightness, now, 0.02);
    params.get('resonance')?.setTargetAtTime(preset.resonance, now, 0.02);
    params.get('grainHz')?.setTargetAtTime(preset.grainHz, now, 0.02);
    params.get('grainDepth')?.setTargetAtTime(preset.grainDepth, now, 0.02);
    params.get('materialId')?.setValueAtTime(preset.id, now);

    if (this.frictionPanner) {
      this.frictionPanner.pan.setTargetAtTime(Math.min(0.85, Math.max(-0.85, pan)), now, 0.02);
    }
  }

  /**
   * 18ms woodblock ridge notch + 80Hz chassis thump (works on iOS Safari without vibrate API).
   */
  playEdgeTick(intensity = 0.85, pan = 0): void {
    if (!this.ctx || !this.synthBus || this.muted) {
      return;
    }
    const now = this.ctx.currentTime;
    const clamped = Math.min(1, Math.max(0.15, intensity));

    // 1. 18ms crisp woodblock ridge tick (~1380 Hz)
    const tickOsc = this.ctx.createOscillator();
    const tickFilter = this.ctx.createBiquadFilter();
    const tickGain = this.ctx.createGain();
    tickOsc.type = 'triangle';
    tickOsc.frequency.setValueAtTime(1420, now);
    tickOsc.frequency.exponentialRampToValueAtTime(920, now + 0.018);
    tickFilter.type = 'bandpass';
    tickFilter.frequency.setValueAtTime(1350, now);
    tickFilter.Q.setValueAtTime(3.2, now);
    tickGain.gain.setValueAtTime(0.0001, now);
    tickGain.gain.linearRampToValueAtTime(0.28 * clamped, now + 0.002);
    tickGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.018);

    // 2. 80Hz chassis tactile thump
    const thumpOsc = this.ctx.createOscillator();
    const thumpGain = this.ctx.createGain();
    thumpOsc.type = 'sine';
    thumpOsc.frequency.setValueAtTime(92, now);
    thumpOsc.frequency.exponentialRampToValueAtTime(64, now + 0.042);
    thumpGain.gain.setValueAtTime(0.0001, now);
    thumpGain.gain.linearRampToValueAtTime(0.32 * clamped, now + 0.003);
    thumpGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);

    const synthBus = this.synthBus;
    const dest = this.createPannedDest(this.ctx, synthBus, pan, now);

    tickOsc.connect(tickFilter);
    tickFilter.connect(tickGain);
    tickGain.connect(dest);
    thumpOsc.connect(thumpGain);
    thumpGain.connect(dest);

    thumpOsc.onended = () => {
      tickOsc.disconnect();
      tickFilter.disconnect();
      tickGain.disconnect();
      thumpOsc.disconnect();
      thumpGain.disconnect();
      if (dest !== synthBus) {
        dest.disconnect();
      }
    };

    tickOsc.start(now);
    tickOsc.stop(now + 0.022);
    thumpOsc.start(now);
    thumpOsc.stop(now + 0.05);
  }

  /**
   * Bold, unmistakable primary OUTER silhouette boundary contact sound:
   * warm low-mid wood/cello knock (~196–228 Hz) + resonant harmonic + deep tactile chest thump,
   * stereo-panned to finger X. Designed to pop cleanly out of dead-silent open space.
   */
  playOuterEdgeContact(intensity = 1.0, pan = 0): void {
    if (this.disposed || !this.ctx || !this.synthBus || this.muted || this.ctx.state === 'closed') {
      return;
    }
    try {
      const ctx = this.ctx;
      const synthBus = this.synthBus;
      const now = ctx.currentTime;
      const clamped = Math.min(1, Math.max(0.35, intensity));
      const dest = this.createPannedDest(ctx, synthBus, pan, now);

      // 1. Warm cello/wood fundamental body resonance (228 Hz -> 196 Hz)
      const fundOsc = ctx.createOscillator();
      const fundFilter = ctx.createBiquadFilter();
      const fundGain = ctx.createGain();
      fundOsc.type = 'triangle';
      fundOsc.frequency.setValueAtTime(228, now);
      fundOsc.frequency.exponentialRampToValueAtTime(196, now + 0.11);
      fundFilter.type = 'lowpass';
      fundFilter.frequency.setValueAtTime(920, now);
      fundFilter.Q.setValueAtTime(1.6, now);
      fundGain.gain.setValueAtTime(0.0001, now);
      fundGain.gain.linearRampToValueAtTime(0.52 * clamped, now + 0.003);
      fundGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.13);

      // 2. Warm resonant 2nd harmonic shimmer (~432 Hz -> 392 Hz)
      const harmOsc = ctx.createOscillator();
      const harmGain = ctx.createGain();
      harmOsc.type = 'sine';
      harmOsc.frequency.setValueAtTime(432, now);
      harmOsc.frequency.exponentialRampToValueAtTime(392, now + 0.095);
      harmGain.gain.setValueAtTime(0.0001, now);
      harmGain.gain.linearRampToValueAtTime(0.2 * clamped, now + 0.003);
      harmGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.098);

      // 3. Tactile low-end chassis thump (112 Hz -> 78 Hz)
      const thumpOsc = ctx.createOscillator();
      const thumpGain = ctx.createGain();
      thumpOsc.type = 'sine';
      thumpOsc.frequency.setValueAtTime(112, now);
      thumpOsc.frequency.exponentialRampToValueAtTime(78, now + 0.068);
      thumpGain.gain.setValueAtTime(0.0001, now);
      thumpGain.gain.linearRampToValueAtTime(0.48 * clamped, now + 0.003);
      thumpGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.072);

      // 4. Crisp 14ms wooden boundary knock attack transient
      const knockOsc = ctx.createOscillator();
      const knockFilter = ctx.createBiquadFilter();
      const knockGain = ctx.createGain();
      knockOsc.type = 'triangle';
      knockOsc.frequency.setValueAtTime(1260, now);
      knockOsc.frequency.exponentialRampToValueAtTime(840, now + 0.014);
      knockFilter.type = 'bandpass';
      knockFilter.frequency.setValueAtTime(1140, now);
      knockFilter.Q.setValueAtTime(2.4, now);
      knockGain.gain.setValueAtTime(0.0001, now);
      knockGain.gain.linearRampToValueAtTime(0.28 * clamped, now + 0.0015);
      knockGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.016);

      fundOsc.connect(fundFilter);
      fundFilter.connect(fundGain);
      fundGain.connect(dest);
      harmOsc.connect(harmGain);
      harmGain.connect(dest);
      thumpOsc.connect(thumpGain);
      thumpGain.connect(dest);
      knockOsc.connect(knockFilter);
      knockFilter.connect(knockGain);
      knockGain.connect(dest);

      fundOsc.onended = () => {
        fundOsc.disconnect();
        fundFilter.disconnect();
        fundGain.disconnect();
        harmOsc.disconnect();
        harmGain.disconnect();
        thumpOsc.disconnect();
        thumpGain.disconnect();
        knockOsc.disconnect();
        knockFilter.disconnect();
        knockGain.disconnect();
        if (dest !== synthBus) {
          dest.disconnect();
        }
      };

      knockOsc.start(now);
      knockOsc.stop(now + 0.018);
      thumpOsc.start(now);
      thumpOsc.stop(now + 0.068);
      harmOsc.start(now);
      harmOsc.stop(now + 0.095);
      fundOsc.start(now);
      fundOsc.stop(now + 0.125);
    } catch {
      // Ignore unavailable or interrupted Web Audio context.
    }
  }

  /**
   * Short, crisp raised-wire ridge micro-pulse fired every ~5 mm while gliding actively
   * along the outer silhouette (~220 -> 190 Hz warm wood bead, 32ms, stereo-panned).
   */
  playOuterRidgePulse(velocityNorm = 0.5, pan = 0): void {
    if (this.disposed || !this.ctx || !this.synthBus || this.muted || this.ctx.state === 'closed') {
      return;
    }
    try {
      const ctx = this.ctx;
      const synthBus = this.synthBus;
      const now = ctx.currentTime;
      const vel = Math.min(1, Math.max(0.1, velocityNorm));
      const dest = this.createPannedDest(ctx, synthBus, pan, now);

      const ridgeOsc = ctx.createOscillator();
      const ridgeFilter = ctx.createBiquadFilter();
      const ridgeGain = ctx.createGain();
      ridgeOsc.type = 'triangle';
      ridgeOsc.frequency.setValueAtTime(226, now);
      ridgeOsc.frequency.exponentialRampToValueAtTime(192, now + 0.03);
      ridgeFilter.type = 'lowpass';
      ridgeFilter.frequency.setValueAtTime(840, now);
      ridgeFilter.Q.setValueAtTime(1.4, now);
      ridgeGain.gain.setValueAtTime(0.0001, now);
      ridgeGain.gain.linearRampToValueAtTime(0.16 + 0.1 * vel, now + 0.0025);
      ridgeGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.032);

      const overOsc = ctx.createOscillator();
      const overGain = ctx.createGain();
      overOsc.type = 'sine';
      overOsc.frequency.setValueAtTime(440, now);
      overOsc.frequency.exponentialRampToValueAtTime(384, now + 0.024);
      overGain.gain.setValueAtTime(0.0001, now);
      overGain.gain.linearRampToValueAtTime(0.06 + 0.04 * vel, now + 0.002);
      overGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.026);

      ridgeOsc.connect(ridgeFilter);
      ridgeFilter.connect(ridgeGain);
      ridgeGain.connect(dest);
      overOsc.connect(overGain);
      overGain.connect(dest);

      ridgeOsc.onended = () => {
        ridgeOsc.disconnect();
        ridgeFilter.disconnect();
        ridgeGain.disconnect();
        overOsc.disconnect();
        overGain.disconnect();
        if (dest !== synthBus) {
          dest.disconnect();
        }
      };

      overOsc.start(now);
      overOsc.stop(now + 0.03);
      ridgeOsc.start(now);
      ridgeOsc.stop(now + 0.038);
    } catch {
      // Ignore unavailable or interrupted Web Audio context.
    }
  }

  /**
   * Subtle, lighter, higher-pitched soft tap (~600–680 Hz) for rare key INNER structural lines.
   * Deliberately much quieter and brighter than the bold low-mid outer boundary knock.
   */
  playInnerEdgeTap(intensity = 0.3, pan = 0): void {
    if (this.disposed || !this.ctx || !this.synthBus || this.muted || this.ctx.state === 'closed') {
      return;
    }
    try {
      const ctx = this.ctx;
      const synthBus = this.synthBus;
      const now = ctx.currentTime;
      const scale = Math.min(1.25, Math.max(0.5, intensity / 0.3));
      const dest = this.createPannedDest(ctx, synthBus, pan, now);

      const tapOsc = ctx.createOscillator();
      const tapGain = ctx.createGain();
      tapOsc.type = 'sine';
      tapOsc.frequency.setValueAtTime(680, now);
      tapOsc.frequency.exponentialRampToValueAtTime(595, now + 0.032);
      tapGain.gain.setValueAtTime(0.0001, now);
      tapGain.gain.linearRampToValueAtTime(0.11 * scale, now + 0.002);
      tapGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.034);

      const clickOsc = ctx.createOscillator();
      const clickFilter = ctx.createBiquadFilter();
      const clickGain = ctx.createGain();
      clickOsc.type = 'triangle';
      clickOsc.frequency.setValueAtTime(1360, now);
      clickOsc.frequency.exponentialRampToValueAtTime(1040, now + 0.01);
      clickFilter.type = 'bandpass';
      clickFilter.frequency.setValueAtTime(1280, now);
      clickFilter.Q.setValueAtTime(2.5, now);
      clickGain.gain.setValueAtTime(0.0001, now);
      clickGain.gain.linearRampToValueAtTime(0.028 * scale, now + 0.0015);
      clickGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.012);

      tapOsc.connect(tapGain);
      tapGain.connect(dest);
      clickOsc.connect(clickFilter);
      clickFilter.connect(clickGain);
      clickGain.connect(dest);

      tapOsc.onended = () => {
        tapOsc.disconnect();
        tapGain.disconnect();
        clickOsc.disconnect();
        clickFilter.disconnect();
        clickGain.disconnect();
        if (dest !== synthBus) {
          dest.disconnect();
        }
      };

      clickOsc.start(now);
      clickOsc.stop(now + 0.015);
      tapOsc.start(now);
      tapOsc.stop(now + 0.04);
    } catch {
      // Ignore unavailable or interrupted Web Audio context.
    }
  }

  /**
   * Raised-Ink ridge crossing: crisp dry tactile woodblock tap whose pitch maps subtly to yNorm
   * (top yNorm=0 -> ~1550 Hz, bottom yNorm=1 -> ~920 Hz), stereo-panned by pan.
   * Major structural walls layer a solid 78 Hz -> 52 Hz low chassis thump.
   */
  playRidgeCrossing(yNorm: number, pan: number, isMajorWall: boolean, intensity = 0.85): void {
    if (this.disposed || !this.ctx || !this.synthBus || this.muted || this.ctx.state === 'closed') {
      return;
    }
    try {
      const ctx = this.ctx;
      const synthBus = this.synthBus;
      const now = ctx.currentTime;
      const clampedY = Number.isFinite(yNorm) ? Math.min(1, Math.max(0, yNorm)) : 0.5;
      const clampedIntensity = Number.isFinite(intensity)
        ? Math.min(1, Math.max(0.15, intensity))
        : 0.85;
      const startHz = 920 * Math.pow(1550 / 920, 1 - clampedY);

      const dest = this.createPannedDest(ctx, synthBus, pan, now);

      const tickOsc = ctx.createOscillator();
      const tickFilter = ctx.createBiquadFilter();
      const tickGain = ctx.createGain();
      tickOsc.type = 'triangle';
      tickOsc.frequency.setValueAtTime(startHz, now);
      tickOsc.frequency.exponentialRampToValueAtTime(startHz * 0.68, now + 0.016);
      tickFilter.type = 'bandpass';
      tickFilter.frequency.setValueAtTime(startHz * 0.96, now);
      tickFilter.Q.setValueAtTime(3.4, now);
      tickGain.gain.setValueAtTime(0.0001, now);
      tickGain.gain.linearRampToValueAtTime(0.26 * clampedIntensity, now + 0.0018);
      tickGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.017);

      tickOsc.connect(tickFilter);
      tickFilter.connect(tickGain);
      tickGain.connect(dest);

      if (isMajorWall) {
        const thumpOsc = ctx.createOscillator();
        const thumpGain = ctx.createGain();
        thumpOsc.type = 'sine';
        thumpOsc.frequency.setValueAtTime(78, now);
        thumpOsc.frequency.exponentialRampToValueAtTime(52, now + 0.044);
        thumpGain.gain.setValueAtTime(0.0001, now);
        thumpGain.gain.linearRampToValueAtTime(0.34 * clampedIntensity, now + 0.003);
        thumpGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.048);

        thumpOsc.connect(thumpGain);
        thumpGain.connect(dest);

        thumpOsc.onended = () => {
          tickOsc.disconnect();
          tickFilter.disconnect();
          tickGain.disconnect();
          thumpOsc.disconnect();
          thumpGain.disconnect();
          if (dest !== synthBus) {
            dest.disconnect();
          }
        };

        tickOsc.start(now);
        tickOsc.stop(now + 0.022);
        thumpOsc.start(now);
        thumpOsc.stop(now + 0.054);
        return;
      }

      tickOsc.onended = () => {
        tickOsc.disconnect();
        tickFilter.disconnect();
        tickGain.disconnect();
        if (dest !== synthBus) {
          dest.disconnect();
        }
      };

      tickOsc.start(now);
      tickOsc.stop(now + 0.022);
    } catch {
      // Ignore unavailable or interrupted Web Audio context.
    }
  }

  /**
   * Raised-Wire spatial tone: pure warm sine + gentle soft 2nd harmonic (zero pink-noise static).
   * yNorm maps smoothly from 220 Hz (A3, bottom yNorm=1) to 660 Hz (E5, top yNorm=0).
   * ridgeProximity scales gain & filter brightness smoothly across the ridge and shoulder;
   * major walls blend a subtle warm octave-down undertone. Silent when !active || ridgeProximity <= 0.01.
   */
  updateRidgeTrace(
    ridgeProximity: number,
    yNorm: number,
    pan: number,
    velocityNorm: number,
    isMajorWall: boolean,
    active: boolean
  ): void {
    if (this.disposed || !this.ctx || !this.synthBus || this.muted || this.ctx.state === 'closed') {
      return;
    }
    const prox = Number.isFinite(ridgeProximity) ? Math.min(1, Math.max(0, ridgeProximity)) : 0;
    if (!active || prox <= 0.01) {
      this.silenceRidgeTrace();
      return;
    }

    try {
      const ctx = this.ctx;
      const now = ctx.currentTime;

      if (
        !this.ridgeOsc ||
        !this.ridgeHarmOsc ||
        !this.ridgeSubOsc ||
        !this.ridgeHarmGain ||
        !this.ridgeSubGain ||
        !this.ridgeFilter ||
        !this.ridgeGain
      ) {
        const osc = ctx.createOscillator();
        const harmOsc = ctx.createOscillator();
        const subOsc = ctx.createOscillator();
        const harmGain = ctx.createGain();
        const subGain = ctx.createGain();
        const filter = ctx.createBiquadFilter();
        const gain = ctx.createGain();

        osc.type = 'sine';
        harmOsc.type = 'sine';
        subOsc.type = 'sine';

        harmGain.gain.value = 0.16;
        subGain.gain.value = 0.0001;

        filter.type = 'lowpass';
        filter.frequency.value = 1200;
        filter.Q.value = 0.7;

        gain.gain.value = 0.0001;

        osc.connect(filter);
        harmOsc.connect(harmGain);
        harmGain.connect(filter);
        subOsc.connect(subGain);
        subGain.connect(filter);
        filter.connect(gain);

        const dest = this.createPannedDest(ctx, this.synthBus, 0);
        gain.connect(dest);
        this.ridgePanner = dest !== this.synthBus ? (dest as StereoPannerNode) : null;

        osc.start();
        harmOsc.start();
        subOsc.start();

        this.ridgeOsc = osc;
        this.ridgeHarmOsc = harmOsc;
        this.ridgeSubOsc = subOsc;
        this.ridgeHarmGain = harmGain;
        this.ridgeSubGain = subGain;
        this.ridgeFilter = filter;
        this.ridgeGain = gain;
      }

      const clampedY = Number.isFinite(yNorm) ? Math.min(1, Math.max(0, yNorm)) : 0.5;
      const safeVel = Number.isFinite(velocityNorm) ? Math.min(1, Math.max(0, velocityNorm)) : 0.28;
      const clampedPan = Number.isFinite(pan) ? Math.min(0.85, Math.max(-0.85, pan)) : 0;

      // 1.5-octave musical vertical scale: A3 (220 Hz, bottom) -> E5 (660 Hz, top)
      const freqHz = 220 * Math.pow(3, 1 - clampedY);
      const shapedProx = Math.pow(prox, 1.35);
      const velPresence = 0.68 + safeVel * 0.32;
      const targetGain = Math.max(0.0001, (isMajorWall ? 0.13 : 0.105) * shapedProx * velPresence);
      const targetHarmGain = 0.04 + 0.16 * prox;
      const targetSubGain = isMajorWall ? Math.max(0.0001, 0.24 * shapedProx) : 0.0001;
      const targetCutoff = Math.min(4200, Math.max(360, freqHz * (1.25 + 2.6 * prox)));

      this.ridgeOsc.frequency.setTargetAtTime(freqHz, now, 0.015);
      this.ridgeHarmOsc.frequency.setTargetAtTime(freqHz * 2, now, 0.015);
      this.ridgeSubOsc.frequency.setTargetAtTime(freqHz * 0.5, now, 0.015);
      this.ridgeHarmGain.gain.setTargetAtTime(targetHarmGain, now, 0.018);
      this.ridgeSubGain.gain.setTargetAtTime(targetSubGain, now, 0.018);
      this.ridgeFilter.frequency.setTargetAtTime(targetCutoff, now, 0.018);
      this.ridgeGain.gain.setTargetAtTime(targetGain, now, 0.016);

      if (this.ridgePanner) {
        this.ridgePanner.pan.setTargetAtTime(clampedPan, now, 0.018);
      }
    } catch {
      // Ignore unavailable or interrupted Web Audio context.
    }
  }

  /**
   * Subtle raised-cutout figure step transition:
   * - 'enter': short crisp rising micro-tick (280 -> 420 Hz, 26 ms) onto drawn figure
   * - 'exit': soft muted falling thud (220 -> 130 Hz, 32 ms) off figure onto blank paper
   */
  playStepTransition(direction: 'enter' | 'exit', pan: number): void {
    if (this.disposed || !this.ctx || !this.synthBus || this.muted || this.ctx.state === 'closed') {
      return;
    }
    try {
      const ctx = this.ctx;
      const synthBus = this.synthBus;
      const now = ctx.currentTime;
      const isEnter = direction === 'enter';
      const dur = isEnter ? 0.026 : 0.032;

      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();

      osc.type = isEnter ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(isEnter ? 280 : 220, now);
      osc.frequency.exponentialRampToValueAtTime(isEnter ? 420 : 130, now + dur);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(isEnter ? 1200 : 520, now);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(isEnter ? 0.11 : 0.1, now + 0.003);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      const dest = this.createPannedDest(ctx, synthBus, pan, now);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(dest);

      osc.onended = () => {
        osc.disconnect();
        filter.disconnect();
        gain.disconnect();
        if (dest !== synthBus) {
          dest.disconnect();
        }
      };

      osc.start(now);
      osc.stop(now + dur + 0.006);
    } catch {
      // Ignore unavailable or interrupted Web Audio context.
    }
  }

  /**
   * Distinct Braille navigation earcons (stereo-panned):
   * - 'next': gentle crisp advancing-cell chime (523 -> 659 Hz, ~48 ms)
   * - 'space': soft low hollow pocket thud (148 -> 94 Hz, ~65 ms)
   * - 'newline': crisp 2-note carriage return chime (880 Hz -> 587 Hz)
   */
  playBrailleCue(kind: 'next' | 'space' | 'newline', pan = 0): void {
    if (this.disposed || !this.ctx || !this.synthBus || this.muted || this.ctx.state === 'closed') {
      return;
    }
    try {
      const ctx = this.ctx;
      const synthBus = this.synthBus;
      const now = ctx.currentTime;
      const dest = this.createPannedDest(ctx, synthBus, pan, now);

      if (kind === 'space') {
        const osc = ctx.createOscillator();
        const filter = ctx.createBiquadFilter();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(148, now);
        osc.frequency.exponentialRampToValueAtTime(94, now + 0.064);
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(280, now);
        filter.Q.setValueAtTime(1.2, now);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.linearRampToValueAtTime(0.16, now + 0.006);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.066);

        osc.connect(filter);
        filter.connect(gain);
        gain.connect(dest);
        osc.onended = () => {
          osc.disconnect();
          filter.disconnect();
          gain.disconnect();
          if (dest !== synthBus) {
            dest.disconnect();
          }
        };
        osc.start(now);
        osc.stop(now + 0.072);
        return;
      }

      const notes: ReadonlyArray<{ hz: number; offset: number; dur: number; peak: number }> =
        kind === 'newline'
          ? [
              { hz: 880, offset: 0, dur: 0.048, peak: 0.12 },
              { hz: 587.33, offset: 0.056, dur: 0.088, peak: 0.13 },
            ]
          : [
              { hz: 523.25, offset: 0, dur: 0.026, peak: 0.1 },
              { hz: 659.25, offset: 0.022, dur: 0.032, peak: 0.11 },
            ];

      let remaining = notes.length;
      for (const note of notes) {
        const start = now + note.offset;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(note.hz, start);
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.linearRampToValueAtTime(note.peak, start + 0.003);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + note.dur);

        osc.connect(gain);
        gain.connect(dest);
        osc.onended = () => {
          osc.disconnect();
          gain.disconnect();
          remaining -= 1;
          if (remaining === 0 && dest !== synthBus) {
            dest.disconnect();
          }
        };
        osc.start(start);
        osc.stop(start + note.dur + 0.008);
      }
    } catch {
      // Ignore unavailable or interrupted Web Audio context.
    }
  }

  private getOrSynthesizePluckBuffer(
    safeHz: number,
    sr: number,
    durationSec: number
  ): AudioBuffer {
    const key = `${Math.round(safeHz * 10)}:${sr}`;
    const cached = this.pluckBufferCache.get(key);
    if (cached) {
      this.pluckBufferCache.delete(key);
      this.pluckBufferCache.set(key, cached);
      return cached;
    }

    const totalSamples = Math.floor(sr * durationSec);
    const delayLen = Math.max(8, Math.round(sr / safeHz));
    const buffer = this.ctx!.createBuffer(1, totalSamples, sr);
    const channel = buffer.getChannelData(0);

    // Deterministic burst excitation (xorshift) smoothed for warm nylon/steel acoustic attack
    let seed = Math.round(safeHz * 1000) ^ 0x9e3779b9;
    const ring = new Float32Array(delayLen);
    let prevNoise = 0;
    for (let i = 0; i < delayLen; i += 1) {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      const white = ((seed >>> 0) / 0xffffffff) * 2 - 1;
      prevNoise = 0.65 * prevNoise + 0.35 * white;
      ring[i] = prevNoise;
    }

    const damping = 0.994 - Math.min(0.012, (safeHz - 80) * 0.000018);
    let idx = 0;
    for (let i = 0; i < totalSamples; i += 1) {
      const nextIdx = idx + 1 < delayLen ? idx + 1 : 0;
      const sample = ring[idx] ?? 0;
      const nextSample = ring[nextIdx] ?? 0;
      channel[i] = sample;
      ring[idx] = 0.5 * (sample + nextSample) * damping;
      idx = nextIdx;
    }

    if (this.pluckBufferCache.size >= MAX_PLUCK_BUFFER_CACHE) {
      const oldestKey = this.pluckBufferCache.keys().next().value;
      if (oldestKey !== undefined) {
        this.pluckBufferCache.delete(oldestKey);
      }
    }
    this.pluckBufferCache.set(key, buffer);
    return buffer;
  }

  /**
   * Karplus-Strong physical-modeling plucked acoustic string.
   */
  pluckString(noteHz: number, velocityNorm = 0.75, pan = 0): void {
    if (!this.ctx || !this.synthBus || this.muted) {
      return;
    }
    const safeHz = Number.isFinite(noteHz) ? Math.min(2000, Math.max(55, noteHz)) : 220;
    const sr = this.ctx.sampleRate;
    const durationSec = 2.0;
    const buffer = this.getOrSynthesizePluckBuffer(safeHz, sr, durationSec);

    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;

    const bodyFilter = this.ctx.createBiquadFilter();
    bodyFilter.type = 'peaking';
    bodyFilter.frequency.setValueAtTime(210, now);
    bodyFilter.Q.setValueAtTime(1.4, now);
    bodyFilter.gain.setValueAtTime(4.5, now);

    const gain = this.ctx.createGain();
    const level = 0.24 + Math.min(1, Math.max(0.15, velocityNorm)) * 0.24;
    gain.gain.setValueAtTime(level, now);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + durationSec);

    const synthBus = this.synthBus;
    const dest = this.createPannedDest(this.ctx, synthBus, pan, now);
    src.connect(bodyFilter);
    bodyFilter.connect(gain);
    gain.connect(dest);
    src.onended = () => {
      src.disconnect();
      bodyFilter.disconnect();
      gain.disconnect();
      if (dest !== synthBus) {
        dest.disconnect();
      }
    };

    src.start(now);
  }

  updateContourTimbre(
    contourKey: string,
    points: readonly SvgPoint[],
    velocityNorm: number,
    pan = 0,
    baseHz = 220
  ): void {
    if (!this.fourierSynth || this.muted) {
      return;
    }
    this.fourierSynth.update(contourKey, points, velocityNorm, pan, baseHz);
  }

  triggerContourAccent(
    contourKey: string,
    points: readonly SvgPoint[],
    pan = 0,
    baseHz = 240
  ): void {
    if (!this.fourierSynth || this.muted) {
      return;
    }
    this.fourierSynth.triggerAccent(contourKey, points, pan, baseHz);
  }

  /**
   * Continuous x-to-pitch sonification for line charts driven by sampleChartLutY().
   * yNorm = 0 at bottom (low pitch ~196 Hz G3), yNorm = 1 at top (high pitch ~1174 Hz D6).
   */
  updateChartPitch(yNorm: number, pan = 0, active = true): void {
    if (!this.ctx || !this.synthBus || this.muted) {
      return;
    }
    const now = this.ctx.currentTime;

    if (!active) {
      if (this.chartGain) {
        this.chartGain.gain.setTargetAtTime(0.0001, now, 0.025);
      }
      return;
    }

    if (!this.chartOsc || !this.chartHarmOsc || !this.chartGain) {
      const osc = this.ctx.createOscillator();
      const harmOsc = this.ctx.createOscillator();
      const harmGain = this.ctx.createGain();
      const gain = this.ctx.createGain();

      osc.type = 'sine';
      harmOsc.type = 'triangle';
      harmGain.gain.value = 0.22;
      gain.gain.value = 0.0001;

      osc.connect(gain);
      harmOsc.connect(harmGain);
      harmGain.connect(gain);

      const dest = this.createPannedDest(this.ctx, this.synthBus, 0);
      gain.connect(dest);
      this.chartPanner = dest !== this.synthBus ? (dest as StereoPannerNode) : null;

      osc.start();
      harmOsc.start();
      this.chartOsc = osc;
      this.chartHarmOsc = harmOsc;
      this.chartGain = gain;
    }

    const clampedY = Math.min(1, Math.max(0, yNorm));
    // Musical 2.5-octave exponential climb (G3 196 Hz -> D6 1174 Hz)
    const freqHz = 196 * Math.pow(6, clampedY);
    this.chartOsc.frequency.setTargetAtTime(freqHz, now, 0.018);
    this.chartHarmOsc.frequency.setTargetAtTime(freqHz * 2, now, 0.018);
    this.chartGain.gain.setTargetAtTime(0.14, now, 0.02);
    if (this.chartPanner) {
      this.chartPanner.pan.setTargetAtTime(Math.min(0.85, Math.max(-0.85, pan)), now, 0.02);
    }
  }

  /**
   * 72-150 BPM physiological lub-dub cardiac acoustic pulse.
   */
  playHeartbeat(bpm: number, intensity = 0.72): void {
    if (!this.ctx || !this.synthBus || this.muted) {
      return;
    }
    const safeBpm = Number.isFinite(bpm) ? Math.min(220, Math.max(40, bpm)) : 72;
    const beatPeriodSec = 60 / safeBpm;
    const dubOffsetSec = Math.min(0.24, Math.max(0.11, beatPeriodSec * 0.26));
    const level = Math.min(1, Math.max(0.15, intensity));
    const now = this.ctx.currentTime;

    const triggerBeat = (offset: number, startHz: number, endHz: number, amp: number, dur: number): void => {
      if (!this.ctx || !this.synthBus) {
        return;
      }
      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(startHz, now + offset);
      osc.frequency.exponentialRampToValueAtTime(endHz, now + offset + dur);
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(140, now + offset);
      gain.gain.setValueAtTime(0.0001, now + offset);
      gain.gain.linearRampToValueAtTime(amp * level, now + offset + 0.014);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + dur);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.synthBus);
      osc.onended = () => {
        osc.disconnect();
        filter.disconnect();
        gain.disconnect();
      };
      osc.start(now + offset);
      osc.stop(now + offset + dur + 0.01);
    };

    // S1 "lub" + S2 "dub"
    triggerBeat(0, 68, 42, 0.34, 0.11);
    triggerBeat(dubOffsetSec, 86, 52, 0.24, 0.085);
  }

  /**
   * Sonoice parking-sensor acoustic compass ping (1.5 Hz -> 12 Hz).
   */
  playSonarPing(proximity: number, pan = 0): void {
    if (!this.ctx || !this.synthBus || this.muted) {
      return;
    }
    const now = this.ctx.currentTime;
    const prox = Math.min(1, Math.max(0, proximity));
    const freqHz = 520 + prox * 580;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freqHz, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.11 + prox * 0.07, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);

    const synthBus = this.synthBus;
    const dest = this.createPannedDest(this.ctx, synthBus, pan, now);
    osc.connect(gain);
    gain.connect(dest);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
      if (dest !== synthBus) {
        dest.disconnect();
      }
    };
    osc.start(now);
    osc.stop(now + 0.075);
  }

  /**
   * 90Hz bezel perimeter wooden frame knock.
   */
  playFrameBump(edge: FrameEdge): void {
    if (!this.ctx || !this.synthBus || this.muted) {
      return;
    }
    const now = this.ctx.currentTime;
    const pan = edge === 'left' ? -0.85 : edge === 'right' ? 0.85 : 0;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(edge === 'top' ? 104 : 90, now);
    osc.frequency.exponentialRampToValueAtTime(54, now + 0.065);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.28, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.07);

    const synthBus = this.synthBus;
    const dest = this.createPannedDest(this.ctx, synthBus, pan, now);
    osc.connect(gain);
    gain.connect(dest);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
      if (dest !== synthBus) {
        dest.disconnect();
      }
    };
    osc.start(now);
    osc.stop(now + 0.075);
  }

  playHazardCue(severity: 'caution' | 'hot' = 'hot', pan = 0): void {
    if (!this.ctx || !this.synthBus || this.muted) {
      return;
    }
    const synthBus = this.synthBus;
    const now = this.ctx.currentTime;
    const pulses = severity === 'hot' ? [0, 0.09] : [0];
    for (const offset of pulses) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(severity === 'hot' ? 440 : 330, now + offset);
      gain.gain.setValueAtTime(0.0001, now + offset);
      gain.gain.linearRampToValueAtTime(0.14, now + offset + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.065);

      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(1100, now + offset);

      const dest = this.createPannedDest(this.ctx, synthBus, pan, now + offset);
      osc.connect(lp);
      lp.connect(gain);
      gain.connect(dest);
      osc.onended = () => {
        osc.disconnect();
        lp.disconnect();
        gain.disconnect();
        if (dest !== synthBus) {
          dest.disconnect();
        }
      };
      osc.start(now + offset);
      osc.stop(now + offset + 0.07);
    }
  }

  /**
   * Agent-initiated earcon: crisp two-note ascending marimba interval (523 Hz -> 659 Hz, 70 ms)
   * confirming a locked Select -> Confirm -> Ask -> Verify spatial pin.
   */
  playPinConfirmChime(pan = 0): void {
    if (!this.ctx || !this.synthBus || this.muted) {
      return;
    }
    const ctx = this.ctx;
    const synthBus = this.synthBus;
    const now = ctx.currentTime;
    const notes: ReadonlyArray<{ hz: number; offset: number; dur: number }> = [
      { hz: 523.25, offset: 0, dur: 0.07 },
      { hz: 659.25, offset: 0.07, dur: 0.095 },
    ];

    for (const note of notes) {
      const start = now + note.offset;
      const bodyOsc = ctx.createOscillator();
      const bodyGain = ctx.createGain();
      const malletOsc = ctx.createOscillator();
      const malletGain = ctx.createGain();

      bodyOsc.type = 'sine';
      bodyOsc.frequency.setValueAtTime(note.hz, start);
      bodyGain.gain.setValueAtTime(0.0001, start);
      bodyGain.gain.linearRampToValueAtTime(0.16, start + 0.004);
      bodyGain.gain.exponentialRampToValueAtTime(0.0001, start + note.dur);

      // Marimba 4th-harmonic wooden mallet transient (strictly harmonic, distinct from dry woodblock tick)
      malletOsc.type = 'triangle';
      malletOsc.frequency.setValueAtTime(note.hz * 4, start);
      malletGain.gain.setValueAtTime(0.0001, start);
      malletGain.gain.linearRampToValueAtTime(0.032, start + 0.002);
      malletGain.gain.exponentialRampToValueAtTime(0.0001, start + 0.018);

      const dest = this.createPannedDest(ctx, synthBus, pan, start);

      bodyOsc.connect(bodyGain);
      bodyGain.connect(dest);
      malletOsc.connect(malletGain);
      malletGain.connect(dest);

      bodyOsc.onended = () => {
        bodyOsc.disconnect();
        bodyGain.disconnect();
        malletOsc.disconnect();
        malletGain.disconnect();
        if (dest !== synthBus) {
          dest.disconnect();
        }
      };

      malletOsc.start(start);
      malletOsc.stop(start + 0.022);
      bodyOsc.start(start);
      bodyOsc.stop(start + note.dur + 0.012);
    }
  }

  /**
   * Agent-initiated earcon: warm resonant harmonic bell ping (440 Hz + 880 Hz, 120 ms)
   * guiding the blind user to verify an AI-highlighted region.
   */
  playVerifyBeacon(pan = 0): void {
    if (!this.ctx || !this.synthBus || this.muted) {
      return;
    }
    const ctx = this.ctx;
    const synthBus = this.synthBus;
    const now = ctx.currentTime;

    const fundOsc = ctx.createOscillator();
    const fundGain = ctx.createGain();
    const octOsc = ctx.createOscillator();
    const octGain = ctx.createGain();

    fundOsc.type = 'sine';
    fundOsc.frequency.setValueAtTime(440, now);
    fundGain.gain.setValueAtTime(0.0001, now);
    fundGain.gain.linearRampToValueAtTime(0.16, now + 0.007);
    fundGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);

    octOsc.type = 'sine';
    octOsc.frequency.setValueAtTime(880, now);
    octGain.gain.setValueAtTime(0.0001, now);
    octGain.gain.linearRampToValueAtTime(0.08, now + 0.005);
    octGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.105);

    const dest = this.createPannedDest(ctx, synthBus, pan, now);

    fundOsc.connect(fundGain);
    fundGain.connect(dest);
    octOsc.connect(octGain);
    octGain.connect(dest);

    fundOsc.onended = () => {
      fundOsc.disconnect();
      fundGain.disconnect();
      octOsc.disconnect();
      octGain.disconnect();
      if (dest !== synthBus) {
        dest.disconnect();
      }
    };

    octOsc.start(now);
    octOsc.stop(now + 0.115);
    fundOsc.start(now);
    fundOsc.stop(now + 0.132);
  }

  /**
   * Tactile chart ruler detent on 0% (origin), 25%/50%/75% (quarter), and 100% (peak)
   * horizontal axis divisions (IEEE TVCG 2026 relative measurement landmarks).
   */
  playChartRulerTick(kind: 'quarter' | 'origin' | 'peak', pan = 0): void {
    if (!this.ctx || !this.synthBus || this.muted) {
      return;
    }
    const ctx = this.ctx;
    const synthBus = this.synthBus;
    const now = ctx.currentTime;

    const dest = this.createPannedDest(ctx, synthBus, pan, now);

    if (kind === 'quarter') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(784, now);
      osc.frequency.exponentialRampToValueAtTime(620, now + 0.024);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.1, now + 0.002);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.026);
      osc.connect(gain);
      gain.connect(dest);
      osc.onended = () => {
        osc.disconnect();
        gain.disconnect();
        if (dest !== synthBus) {
          dest.disconnect();
        }
      };
      osc.start(now);
      osc.stop(now + 0.032);
      return;
    }

    const baseHz = kind === 'peak' ? 1046.5 : 329.63;
    const harmonicHz = kind === 'peak' ? 1567.98 : 659.25;
    const dur = kind === 'peak' ? 0.068 : 0.055;

    const fundOsc = ctx.createOscillator();
    const fundGain = ctx.createGain();
    const overOsc = ctx.createOscillator();
    const overGain = ctx.createGain();

    fundOsc.type = 'sine';
    fundOsc.frequency.setValueAtTime(baseHz, now);
    fundGain.gain.setValueAtTime(0.0001, now);
    fundGain.gain.linearRampToValueAtTime(0.13, now + 0.003);
    fundGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    overOsc.type = 'sine';
    overOsc.frequency.setValueAtTime(harmonicHz, now);
    overGain.gain.setValueAtTime(0.0001, now);
    overGain.gain.linearRampToValueAtTime(0.05, now + 0.003);
    overGain.gain.exponentialRampToValueAtTime(0.0001, now + dur * 0.8);

    fundOsc.connect(fundGain);
    fundGain.connect(dest);
    overOsc.connect(overGain);
    overGain.connect(dest);

    fundOsc.onended = () => {
      fundOsc.disconnect();
      fundGain.disconnect();
      overOsc.disconnect();
      overGain.disconnect();
      if (dest !== synthBus) {
        dest.disconnect();
      }
    };

    overOsc.start(now);
    overOsc.stop(now + dur * 0.85);
    fundOsc.start(now);
    fundOsc.stop(now + dur + 0.01);
  }

  /**
   * Desmos + VoiceVista spatial X/Y auditory landmark:
   * stereo-panned warm marimba/sine ping with Y-mapped pentatonic pitch
   * (yNorm = 0 top -> 880 Hz, yNorm = 1 bottom -> 293.66 Hz).
   */
  playSpatialBeaconPing(pan: number, yNorm: number, isAccent = false): void {
    if (this.disposed || !this.ctx || !this.synthBus || this.muted || this.ctx.state === 'closed') {
      return;
    }
    try {
      const ctx = this.ctx;
      const synthBus = this.synthBus;
      const now = ctx.currentTime;
      const clampedY = Number.isFinite(yNorm) ? Math.min(1, Math.max(0, yNorm)) : 0.5;
      const noteIndex = Math.round((1 - clampedY) * (SPATIAL_BEACON_PENTATONIC_HZ.length - 1));
      const freqHz = SPATIAL_BEACON_PENTATONIC_HZ[noteIndex] ?? 440;

      const dest = this.createPannedDest(ctx, synthBus, pan, now);

      const bodyOsc = ctx.createOscillator();
      const bodyGain = ctx.createGain();
      bodyOsc.type = 'sine';
      bodyOsc.frequency.setValueAtTime(freqHz, now);
      bodyGain.gain.setValueAtTime(0.0001, now);
      bodyGain.gain.linearRampToValueAtTime(0.16, now + 0.004);
      bodyGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);

      const malletOsc = ctx.createOscillator();
      const malletGain = ctx.createGain();
      malletOsc.type = 'triangle';
      malletOsc.frequency.setValueAtTime(freqHz * 4, now);
      malletGain.gain.setValueAtTime(0.0001, now);
      malletGain.gain.linearRampToValueAtTime(0.024, now + 0.002);
      malletGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.016);

      bodyOsc.connect(bodyGain);
      bodyGain.connect(dest);
      malletOsc.connect(malletGain);
      malletGain.connect(dest);

      let octOsc: OscillatorNode | null = null;
      let octGain: GainNode | null = null;
      if (isAccent) {
        octOsc = ctx.createOscillator();
        octGain = ctx.createGain();
        octOsc.type = 'sine';
        octOsc.frequency.setValueAtTime(freqHz * 2, now);
        octGain.gain.setValueAtTime(0.0001, now);
        octGain.gain.linearRampToValueAtTime(0.055, now + 0.004);
        octGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.08);
        octOsc.connect(octGain);
        octGain.connect(dest);
      }

      bodyOsc.onended = () => {
        bodyOsc.disconnect();
        bodyGain.disconnect();
        malletOsc.disconnect();
        malletGain.disconnect();
        octOsc?.disconnect();
        octGain?.disconnect();
        if (dest !== synthBus) {
          dest.disconnect();
        }
      };

      malletOsc.start(now);
      malletOsc.stop(now + 0.02);
      if (octOsc) {
        octOsc.start(now);
        octOsc.stop(now + 0.09);
      }
      bodyOsc.start(now);
      bodyOsc.stop(now + 0.1);
    } catch {
      // Ignore unavailable or interrupted Web Audio context.
    }
  }

  /**
   * Ultra-short 28ms muted down-chirp confirming VoiceOver 2-finger instant silence.
   */
  playSilenceAck(): void {
    if (this.disposed || !this.ctx || !this.synthBus || this.muted || this.ctx.state === 'closed') {
      return;
    }
    try {
      const ctx = this.ctx;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(260, now);
      osc.frequency.exponentialRampToValueAtTime(140, now + 0.028);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.07, now + 0.003);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.028);

      osc.connect(gain);
      gain.connect(this.synthBus);
      osc.onended = () => {
        osc.disconnect();
        gain.disconnect();
      };

      osc.start(now);
      osc.stop(now + 0.034);
    } catch {
      // Ignore unavailable or interrupted Web Audio context.
    }
  }

  private getOrSynthesizeShutterNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const sr = ctx.sampleRate;
    if (this.shutterNoiseBuffer && this.shutterNoiseBuffer.sampleRate === sr) {
      return this.shutterNoiseBuffer;
    }
    const sampleCount = Math.max(64, Math.round(sr * 0.014));
    const buffer = ctx.createBuffer(1, sampleCount, sr);
    const channel = buffer.getChannelData(0);
    // Deterministic xorshift burst shaped with fast mechanical decay
    let seed = 0x51a77e01;
    for (let i = 0; i < sampleCount; i += 1) {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      const white = ((seed >>> 0) / 0xffffffff) * 2 - 1;
      const env = Math.pow(1 - i / sampleCount, 1.4);
      channel[i] = white * env;
    }
    this.shutterNoiseBuffer = buffer;
    return buffer;
  }

  /**
   * Seeing AI mechanical two-stage camera shutter earcon:
   * 14ms filtered noise burst + 8ms subtle curtain click at +24ms.
   */
  playShutterClick(): void {
    if (this.disposed || !this.ctx || !this.synthBus || this.muted || this.ctx.state === 'closed') {
      return;
    }
    try {
      const ctx = this.ctx;
      const synthBus = this.synthBus;
      const now = ctx.currentTime;

      // Stage 1: 14ms bandpass-filtered mechanical shutter release burst
      const noiseSrc = ctx.createBufferSource();
      noiseSrc.buffer = this.getOrSynthesizeShutterNoiseBuffer(ctx);
      const noiseFilter = ctx.createBiquadFilter();
      noiseFilter.type = 'bandpass';
      noiseFilter.frequency.setValueAtTime(2200, now);
      noiseFilter.Q.setValueAtTime(1.6, now);
      const noiseGain = ctx.createGain();
      noiseGain.gain.setValueAtTime(0.0001, now);
      noiseGain.gain.linearRampToValueAtTime(0.22, now + 0.0015);
      noiseGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.014);

      noiseSrc.connect(noiseFilter);
      noiseFilter.connect(noiseGain);
      noiseGain.connect(synthBus);
      noiseSrc.onended = () => {
        noiseSrc.disconnect();
        noiseFilter.disconnect();
        noiseGain.disconnect();
      };
      noiseSrc.start(now);

      // Stage 2: 8ms crisp return click at +24ms
      const clickStart = now + 0.024;
      const clickOsc = ctx.createOscillator();
      const clickFilter = ctx.createBiquadFilter();
      const clickGain = ctx.createGain();
      clickOsc.type = 'triangle';
      clickOsc.frequency.setValueAtTime(1680, clickStart);
      clickOsc.frequency.exponentialRampToValueAtTime(920, clickStart + 0.008);
      clickFilter.type = 'highpass';
      clickFilter.frequency.setValueAtTime(900, clickStart);
      clickGain.gain.setValueAtTime(0.0001, clickStart);
      clickGain.gain.linearRampToValueAtTime(0.14, clickStart + 0.001);
      clickGain.gain.exponentialRampToValueAtTime(0.0001, clickStart + 0.008);

      clickOsc.connect(clickFilter);
      clickFilter.connect(clickGain);
      clickGain.connect(synthBus);
      clickOsc.onended = () => {
        clickOsc.disconnect();
        clickFilter.disconnect();
        clickGain.disconnect();
      };
      clickOsc.start(clickStart);
      clickOsc.stop(clickStart + 0.012);
    } catch {
      // Ignore unavailable or interrupted Web Audio context.
    }
  }

  /**
   * Quiet, non-startling 70ms sonar heartbeat (392 / 440 / 494 Hz cycle, gain 0.055)
   * confirming ongoing Espresso compilation without silence anxiety.
   */
  playProgressPulse(stepIndex = 0): void {
    if (this.disposed || !this.ctx || !this.synthBus || this.muted || this.ctx.state === 'closed') {
      return;
    }
    try {
      const ctx = this.ctx;
      const now = ctx.currentTime;
      const safeIndex = Number.isFinite(stepIndex) ? Math.abs(Math.trunc(stepIndex)) : 0;
      const freqHz = PROGRESS_PULSE_CYCLE_HZ[safeIndex % PROGRESS_PULSE_CYCLE_HZ.length] ?? 392;

      const osc = ctx.createOscillator();
      const lp = ctx.createBiquadFilter();
      const gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(freqHz, now);
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(900, now);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.055, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.07);

      osc.connect(lp);
      lp.connect(gain);
      gain.connect(this.synthBus);
      osc.onended = () => {
        osc.disconnect();
        lp.disconnect();
        gain.disconnect();
      };

      osc.start(now);
      osc.stop(now + 0.08);
    } catch {
      // Ignore unavailable or interrupted Web Audio context.
    }
  }

  /**
   * Tactile Talk-button dock seam audio cue:
   * - 'enter': warm double step-down wooden detent (520 Hz -> 392 Hz) onto the voice bar
   * - 'exit': soft rising lift (340 Hz -> 480 Hz) returning onto the tactile drawing surface
   */
  playDockTransition(direction: 'enter' | 'exit', pan = 0): void {
    if (this.disposed || !this.ctx || !this.synthBus || this.muted || this.ctx.state === 'closed') {
      return;
    }
    try {
      const ctx = this.ctx;
      const synthBus = this.synthBus;
      const now = ctx.currentTime;

      if (direction === 'enter') {
        const notes: ReadonlyArray<{ hz: number; offset: number; dur: number }> = [
          { hz: 520, offset: 0, dur: 0.026 },
          { hz: 392, offset: 0.034, dur: 0.036 },
        ];
        for (const note of notes) {
          const start = now + note.offset;
          const osc = ctx.createOscillator();
          const filter = ctx.createBiquadFilter();
          const gain = ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(note.hz, start);
          osc.frequency.exponentialRampToValueAtTime(note.hz * 0.88, start + note.dur);
          filter.type = 'lowpass';
          filter.frequency.setValueAtTime(1400, start);
          gain.gain.setValueAtTime(0.0001, start);
          gain.gain.linearRampToValueAtTime(0.13, start + 0.0025);
          gain.gain.exponentialRampToValueAtTime(0.0001, start + note.dur);

          const dest = this.createPannedDest(ctx, synthBus, pan, start);
          osc.connect(filter);
          filter.connect(gain);
          gain.connect(dest);
          osc.onended = () => {
            osc.disconnect();
            filter.disconnect();
            gain.disconnect();
            if (dest !== synthBus) {
              dest.disconnect();
            }
          };
          osc.start(start);
          osc.stop(start + note.dur + 0.006);
        }
        return;
      }

      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(340, now);
      osc.frequency.exponentialRampToValueAtTime(480, now + 0.032);
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1200, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.1, now + 0.003);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.032);

      const dest = this.createPannedDest(ctx, synthBus, pan, now);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(dest);
      osc.onended = () => {
        osc.disconnect();
        filter.disconnect();
        gain.disconnect();
        if (dest !== synthBus) {
          dest.disconnect();
        }
      };
      osc.start(now);
      osc.stop(now + 0.038);
    } catch {
      // Ignore unavailable or interrupted Web Audio context.
    }
  }

  /**
   * Whisper-quiet 14ms micro-click while sliding horizontally across the bottom Talk button
   * so iOS Web users (without navigator.vibrate) feel continuous spatial confirmation.
   */
  playDockGlideTick(pan = 0): void {
    if (this.disposed || !this.ctx || !this.synthBus || this.muted || this.ctx.state === 'closed') {
      return;
    }
    try {
      const ctx = this.ctx;
      const synthBus = this.synthBus;
      const now = ctx.currentTime;

      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(1180, now);
      osc.frequency.exponentialRampToValueAtTime(860, now + 0.014);
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1040, now);
      filter.Q.setValueAtTime(2.6, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.055, now + 0.0015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.014);

      const dest = this.createPannedDest(ctx, synthBus, pan, now);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(dest);
      osc.onended = () => {
        osc.disconnect();
        filter.disconnect();
        gain.disconnect();
        if (dest !== synthBus) {
          dest.disconnect();
        }
      };
      osc.start(now);
      osc.stop(now + 0.018);
    } catch {
      // Ignore unavailable or interrupted Web Audio context.
    }
  }

  /**
   * Shared short non-startling earcons on the single unlocked master AudioContext:
   * - 'mic_open': crisp ascending D5 -> A5 chime (~125ms)
   * - 'confirm': gentle settling E5 -> C5 chime (~140ms)
   * - 'arrival': warm ascending C5 -> E5 -> G5 triad confirming a new plate (~240ms)
   */
  playVoiceChime(kind: VoiceChimeKind): void {
    if (this.disposed || !this.ctx || !this.synthBus || this.muted || this.ctx.state === 'closed') {
      return;
    }
    try {
      const ctx = this.ctx;
      const synthBus = this.synthBus;
      const now = ctx.currentTime;

      const notes: ReadonlyArray<{ hz: number; offset: number; dur: number; peak: number }> =
        kind === 'mic_open'
          ? [
              { hz: 587.33, offset: 0, dur: 0.055, peak: 0.14 },
              { hz: 880, offset: 0.055, dur: 0.07, peak: 0.14 },
            ]
          : kind === 'confirm'
            ? [
                { hz: 659.25, offset: 0, dur: 0.055, peak: 0.12 },
                { hz: 523.25, offset: 0.055, dur: 0.085, peak: 0.12 },
              ]
            : [
                { hz: 523.25, offset: 0, dur: 0.065, peak: 0.13 },
                { hz: 659.25, offset: 0.06, dur: 0.065, peak: 0.13 },
                { hz: 783.99, offset: 0.12, dur: 0.12, peak: 0.14 },
              ];

      for (const note of notes) {
        const start = now + note.offset;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(note.hz, start);
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.linearRampToValueAtTime(note.peak, start + 0.004);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + note.dur);

        osc.connect(gain);
        gain.connect(synthBus);
        osc.onended = () => {
          osc.disconnect();
          gain.disconnect();
        };
        osc.start(start);
        osc.stop(start + note.dur + 0.01);
      }
    } catch {
      // Ignore unavailable or interrupted Web Audio context.
    }
  }

  /**
   * Android 17 background audio hardening: silence continuous synths and suspend
   * AudioContext immediately when the tab/app is hidden or backgrounded.
   */
  suspendForBackground(): void {
    this.silenceContinuous();
    if (this.ctx && this.ctx.state === 'running') {
      void this.ctx.suspend().catch(() => undefined);
    }
  }

  silenceRidgeTrace(): void {
    if (!this.ctx || this.ctx.state === 'closed') {
      return;
    }
    const now = this.ctx.currentTime;
    if (this.ridgeGain) {
      this.ridgeGain.gain.setTargetAtTime(0.0001, now, 0.014);
    }
    if (this.ridgeSubGain) {
      this.ridgeSubGain.gain.setTargetAtTime(0.0001, now, 0.014);
    }
  }

  silenceContourTimbre(): void {
    this.fourierSynth?.silence();
  }

  silenceSurfaceContinuous(): void {
    this.silenceRidgeTrace();
    if (this.ctx && this.frictionNode) {
      const now = this.ctx.currentTime;
      this.frictionNode.parameters.get('velocity')?.setTargetAtTime(0, now, 0.015);
      this.frictionNode.parameters.get('gain')?.setTargetAtTime(0, now, 0.015);
    }
    this.fourierSynth?.silence();
  }

  silenceContinuous(): void {
    this.silenceSurfaceContinuous();
    if (this.ctx && this.chartGain) {
      this.chartGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.02);
    }
  }

  dispose(): void {
    this.disposed = true;
    this.silenceContinuous();
    this.fourierSynth?.dispose();
    this.fourierSynth = null;

    if (this.frictionNode) {
      try {
        this.frictionNode.port.postMessage({ type: 'dispose' });
        this.frictionNode.disconnect();
      } catch {
        // Ignore worklet teardown error.
      }
      this.frictionNode = null;
    }
    this.frictionPanner?.disconnect();
    this.frictionPanner = null;

    if (this.ridgeOsc) {
      try {
        this.ridgeOsc.stop();
        this.ridgeOsc.disconnect();
      } catch {
        // Ignore already-stopped oscillator.
      }
      this.ridgeOsc = null;
    }
    if (this.ridgeHarmOsc) {
      try {
        this.ridgeHarmOsc.stop();
        this.ridgeHarmOsc.disconnect();
      } catch {
        // Ignore already-stopped oscillator.
      }
      this.ridgeHarmOsc = null;
    }
    if (this.ridgeSubOsc) {
      try {
        this.ridgeSubOsc.stop();
        this.ridgeSubOsc.disconnect();
      } catch {
        // Ignore already-stopped oscillator.
      }
      this.ridgeSubOsc = null;
    }
    this.ridgeHarmGain?.disconnect();
    this.ridgeSubGain?.disconnect();
    this.ridgeFilter?.disconnect();
    this.ridgeGain?.disconnect();
    this.ridgePanner?.disconnect();
    this.ridgeHarmGain = null;
    this.ridgeSubGain = null;
    this.ridgeFilter = null;
    this.ridgeGain = null;
    this.ridgePanner = null;

    if (this.chartOsc) {
      try {
        this.chartOsc.stop();
        this.chartOsc.disconnect();
      } catch {
        // Ignore already-stopped oscillator.
      }
      this.chartOsc = null;
    }
    if (this.chartHarmOsc) {
      try {
        this.chartHarmOsc.stop();
        this.chartHarmOsc.disconnect();
      } catch {
        // Ignore already-stopped oscillator.
      }
      this.chartHarmOsc = null;
    }
    this.chartGain?.disconnect();
    this.chartPanner?.disconnect();
    this.chartGain = null;
    this.chartPanner = null;

    this.synthBus?.disconnect();
    this.masterGain?.disconnect();
    this.compressor?.disconnect();
    this.synthBus = null;
    this.masterGain = null;
    this.compressor = null;

    if (this.ctx) {
      void this.ctx.close().catch(() => undefined);
      this.ctx = null;
    }
    this.pluckBufferCache.clear();
    this.shutterNoiseBuffer = null;
    this.workletLoaded = false;
  }
}
