import {
  extractContourHarmonics,
  type ContourHarmonicsResult,
  type SvgPoint,
} from '@fingertip/shared';

export interface ContourTimbreProfile {
  readonly harmonics: ContourHarmonicsResult;
  readonly fundamentalHz: number;
  readonly real: Float32Array;
  readonly imag: Float32Array;
  readonly filterCutoffHz: number;
}

const DEFAULT_SAMPLE_COUNT = 64;
const DEFAULT_HARMONIC_COUNT = 12;

export function sampleElementContourPoints(
  element: SVGGeometryElement,
  sampleCount = DEFAULT_SAMPLE_COUNT
): SvgPoint[] {
  const count = Math.max(8, sampleCount);
  let totalLength = 0;
  try {
    totalLength = element.getTotalLength();
  } catch {
    return [];
  }
  if (!Number.isFinite(totalLength) || totalLength <= 0.001) {
    return [];
  }

  const points: SvgPoint[] = [];
  for (let i = 0; i < count; i += 1) {
    const dist = (i / count) * totalLength;
    const pt = element.getPointAtLength(dist);
    points.push({ x: pt.x, y: pt.y });
  }
  return points;
}

/**
 * Extracts sub-15ms Fourier contour harmonics and maps shape geometry
 * (circularity vs. roughness + spectral centroid) to a Web Audio PeriodicWave profile.
 */
export function buildContourTimbreProfile(
  points: readonly SvgPoint[],
  baseHz = 220,
  sampleCount = DEFAULT_SAMPLE_COUNT
): ContourTimbreProfile {
  const harmonics = extractContourHarmonics(points, sampleCount, DEFAULT_HARMONIC_COUNT);
  const count = harmonics.harmonicAmplitudes.length;

  // PeriodicWave coefficients: index 0 is DC (0), indices 1..N are harmonic weights.
  const real = new Float32Array(count + 1);
  const imag = new Float32Array(count + 1);

  for (let k = 1; k <= count; k += 1) {
    const amp = harmonics.harmonicAmplitudes.at(k - 1) ?? 0;
    // Attenuate higher harmonics gently for warm studio timbre, scaled by contour roughness.
    const rolloff = 1 / Math.pow(k, 0.75 + (1 - harmonics.roughness) * 0.65);
    const weighted = amp * rolloff;
    real.fill(0, k, k + 1);
    imag.fill(k === 1 ? Math.max(0.35, weighted) : weighted, k, k + 1);
  }

  // Smooth circular contours sit slightly lower & warmer; jagged contours shift brighter.
  const clampedBase = Number.isFinite(baseHz) ? Math.min(880, Math.max(82, baseHz)) : 220;
  const centroidShift = Math.min(1.45, Math.max(0.85, 0.92 + (harmonics.spectralCentroid - 1) * 0.08));
  const fundamentalHz = clampedBase * centroidShift;
  const filterCutoffHz = Math.min(4_200, Math.max(480, 680 + harmonics.roughness * 2_600));

  return {
    harmonics,
    fundamentalHz,
    real,
    imag,
    filterCutoffHz,
  };
}

export function createPeriodicWaveFromProfile(
  ctx: BaseAudioContext,
  profile: ContourTimbreProfile
): PeriodicWave {
  return ctx.createPeriodicWave(profile.real, profile.imag, { disableNormalization: false });
}

/**
 * Lightweight imperative Fourier contour synthesizer.
 * Renders continuous shape timbre with zero React involvement and smooth envelopes.
 */
export class FourierTimbreSynth {
  private readonly ctx: AudioContext;
  private readonly output: AudioNode;
  private readonly waveCache = new Map<string, { profile: ContourTimbreProfile; wave: PeriodicWave }>();
  private osc: OscillatorNode | null = null;
  private filter: BiquadFilterNode | null = null;
  private gain: GainNode | null = null;
  private panner: StereoPannerNode | null = null;
  private currentKey: string | null = null;

  constructor(ctx: AudioContext, output: AudioNode) {
    this.ctx = ctx;
    this.output = output;
  }

  getOrBuildProfile(
    cacheKey: string,
    points: readonly SvgPoint[],
    baseHz = 220
  ): { profile: ContourTimbreProfile; wave: PeriodicWave } {
    const existing = this.waveCache.get(cacheKey);
    if (existing) {
      return existing;
    }

    const profile = buildContourTimbreProfile(points, baseHz);
    const wave = createPeriodicWaveFromProfile(this.ctx, profile);

    if (this.waveCache.size >= 64) {
      const oldestKey = this.waveCache.keys().next().value;
      if (oldestKey !== undefined) {
        this.waveCache.delete(oldestKey);
      }
    }

    const entry = { profile, wave };
    this.waveCache.set(cacheKey, entry);
    return entry;
  }

  private ensureVoice(): void {
    if (this.osc && this.filter && this.gain) {
      return;
    }
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    filter.type = 'lowpass';
    filter.frequency.value = 1200;
    filter.Q.value = 1.2;
    gain.gain.value = 0.0001;

    osc.connect(filter);
    filter.connect(gain);

    if (typeof this.ctx.createStereoPanner === 'function') {
      const panner = this.ctx.createStereoPanner();
      panner.pan.value = 0;
      gain.connect(panner);
      panner.connect(this.output);
      this.panner = panner;
    } else {
      gain.connect(this.output);
      this.panner = null;
    }

    osc.start();
    this.osc = osc;
    this.filter = filter;
    this.gain = gain;
  }

  /**
   * Updates continuous Fourier contour timbre during active touch tracing.
   */
  update(
    cacheKey: string,
    points: readonly SvgPoint[],
    velocityNorm: number,
    pan = 0,
    baseHz = 220
  ): ContourTimbreProfile {
    this.ensureVoice();
    const { profile, wave } = this.getOrBuildProfile(cacheKey, points, baseHz);
    const now = this.ctx.currentTime;

    if (this.osc && this.filter && this.gain) {
      if (this.currentKey !== cacheKey) {
        this.osc.setPeriodicWave(wave);
        this.currentKey = cacheKey;
      }
      const clampedVel = Math.min(1, Math.max(0, velocityNorm));
      this.osc.frequency.setTargetAtTime(profile.fundamentalHz, now, 0.025);
      this.filter.frequency.setTargetAtTime(
        profile.filterCutoffHz * (0.7 + 0.55 * clampedVel),
        now,
        0.03
      );
      const targetGain = clampedVel > 0.02 ? 0.035 + clampedVel * 0.085 : 0.0001;
      this.gain.gain.setTargetAtTime(targetGain, now, 0.025);
      if (this.panner) {
        this.panner.pan.setTargetAtTime(Math.min(0.85, Math.max(-0.85, pan)), now, 0.02);
      }
    }

    return profile;
  }

  /**
   * Fires a concise resonant contour accent when crossing into a new shape.
   */
  triggerAccent(cacheKey: string, points: readonly SvgPoint[], pan = 0, baseHz = 240): void {
    const { profile, wave } = this.getOrBuildProfile(cacheKey, points, baseHz);
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc.setPeriodicWave(wave);
    osc.frequency.setValueAtTime(profile.fundamentalHz, now);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(profile.filterCutoffHz, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.11, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);

    osc.connect(filter);
    filter.connect(gain);

    if (typeof this.ctx.createStereoPanner === 'function') {
      const panner = this.ctx.createStereoPanner();
      panner.pan.setValueAtTime(Math.min(0.85, Math.max(-0.85, pan)), now);
      gain.connect(panner);
      panner.connect(this.output);
      osc.onended = () => {
        osc.disconnect();
        filter.disconnect();
        gain.disconnect();
        panner.disconnect();
      };
    } else {
      gain.connect(this.output);
      osc.onended = () => {
        osc.disconnect();
        filter.disconnect();
        gain.disconnect();
      };
    }

    osc.start(now);
    osc.stop(now + 0.16);
  }

  silence(): void {
    if (this.gain) {
      this.gain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.02);
    }
  }

  dispose(): void {
    if (this.osc) {
      try {
        this.osc.stop();
        this.osc.disconnect();
      } catch {
        // Ignore already-stopped oscillator.
      }
      this.osc = null;
    }
    this.filter?.disconnect();
    this.gain?.disconnect();
    this.panner?.disconnect();
    this.filter = null;
    this.gain = null;
    this.panner = null;
    this.waveCache.clear();
    this.currentKey = null;
  }
}
