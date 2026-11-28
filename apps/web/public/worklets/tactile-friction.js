// Static AudioWorkletProcessor served under CSP worker-src 'self' (zero data-URIs).
// Registers both velocity-coupled tactile surface friction synthesis and
// hardware-rate PCM capture for Gradium Realtime STT.

const TWO_PI = Math.PI * 2;

class TactileFrictionProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'velocity', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'a-rate' },
      { name: 'gain', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'a-rate' },
      { name: 'brightness', defaultValue: 1800, minValue: 120, maxValue: 12000, automationRate: 'k-rate' },
      { name: 'resonance', defaultValue: 1.4, minValue: 0.4, maxValue: 14, automationRate: 'k-rate' },
      { name: 'grainHz', defaultValue: 42, minValue: 4, maxValue: 320, automationRate: 'k-rate' },
      { name: 'grainDepth', defaultValue: 0.25, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'materialId', defaultValue: 0, minValue: 0, maxValue: 8, automationRate: 'k-rate' },
      { name: 'ducking', defaultValue: 1, minValue: 0.05, maxValue: 1, automationRate: 'k-rate' },
    ];
  }

  constructor() {
    super();
    this._seed = 0x6d2b79f5;
    // Pink noise 3-stage state
    this._b0 = 0;
    this._b1 = 0;
    this._b2 = 0;
    // Cytomic TPT state-variable filter state
    this._ic1eq = 0;
    this._ic2eq = 0;
    // Secondary resonator state (metal/wood/string shimmer)
    this._res1 = 0;
    this._res2 = 0;
    // Grain & water LFO phase
    this._grainPhase = 0;
    this._lfoPhase = 0;
    // Smoothed envelope to eliminate clicks on stop/start
    this._env = 0;
    this._smoothDuck = 1;
    this._active = true;

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (msg && msg.type === 'reset') {
        this._env = 0;
        this._ic1eq = 0;
        this._ic2eq = 0;
        this._res1 = 0;
        this._res2 = 0;
      } else if (msg && msg.type === 'dispose') {
        this._active = false;
      }
    };
  }

  _nextNoise() {
    let x = this._seed;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this._seed = x >>> 0;
    return (this._seed / 0xffffffff) * 2 - 1;
  }

  process(_inputs, outputs, parameters) {
    if (!this._active) {
      return false;
    }

    const output = outputs[0];
    if (!output || output.length === 0) {
      return true;
    }

    const left = output[0];
    const right = output.length > 1 ? output[1] : null;
    const frames = left.length;

    const velocityArr = parameters.velocity;
    const gainArr = parameters.gain;
    const baseBrightness = parameters.brightness[0];
    const baseResonance = parameters.resonance[0];
    const grainHz = parameters.grainHz[0];
    const grainDepth = parameters.grainDepth[0];
    const materialId = Math.round(parameters.materialId[0]);
    const targetDuck = parameters.ducking[0];

    const invSr = 1 / sampleRate;
    const envSmoothCoeff = 1 - Math.exp(-invSr / 0.012);
    const duckSmoothCoeff = 1 - Math.exp(-invSr / 0.025);
    const maxCutoff = sampleRate * 0.38;

    for (let i = 0; i < frames; i += 1) {
      const vel = velocityArr.length > 1 ? velocityArr[i] : velocityArr[0];
      const gParam = gainArr.length > 1 ? gainArr[i] : gainArr[0];

      const targetEnv = vel > 0.002 ? Math.min(1, gParam * (0.18 + 0.82 * Math.sqrt(vel))) : 0;
      this._env += (targetEnv - this._env) * envSmoothCoeff;
      this._smoothDuck += (targetDuck - this._smoothDuck) * duckSmoothCoeff;

      if (this._env < 0.00005 && targetEnv === 0) {
        left[i] = 0;
        if (right) {
          right[i] = 0;
        }
        continue;
      }

      const white = this._nextNoise();
      // Gentle pink weighting
      this._b0 = 0.99765 * this._b0 + white * 0.099046;
      this._b1 = 0.96300 * this._b1 + white * 0.2965164;
      this._b2 = 0.57000 * this._b2 + white * 1.0526913;
      const pink = (this._b0 + this._b1 + this._b2 + white * 0.1848) * 0.18;

      // Velocity scales micro-ridge grain rate
      const effGrainHz = grainHz * (0.45 + 1.35 * vel);
      this._grainPhase += effGrainHz * invSr;
      if (this._grainPhase >= 1) {
        this._grainPhase -= 1;
      }

      this._lfoPhase += (2.4 + 4.5 * vel) * invSr;
      if (this._lfoPhase >= 1) {
        this._lfoPhase -= 1;
      }

      const grainWave = 0.5 + 0.5 * Math.sin(this._grainPhase * TWO_PI);
      const grainMod = 1 - grainDepth + grainDepth * grainWave;

      // Velocity-coupled cutoff modulation
      let cutoff = baseBrightness * (0.55 + 0.95 * vel);
      let q = baseResonance;

      if (materialId === 4) {
        // Water: rippling liquid formant modulation
        cutoff *= 0.72 + 0.45 * Math.sin(this._lfoPhase * TWO_PI);
      } else if (materialId === 7) {
        // Hazard: urgent crisp modulation
        cutoff *= 0.85 + 0.35 * (this._grainPhase < 0.5 ? 1 : -0.35);
      }

      if (cutoff < 90) {
        cutoff = 90;
      } else if (cutoff > maxCutoff) {
        cutoff = maxCutoff;
      }
      if (q < 0.4) {
        q = 0.4;
      }

      // Cytomic TPT SVF
      const g = Math.tan(Math.PI * cutoff * invSr);
      const k = 1 / q;
      const a1 = 1 / (1 + g * (g + k));
      const a2 = g * a1;
      const a3 = g * a2;

      const source = materialId === 1 || materialId === 6 ? white * 0.45 + pink * 0.55 : pink;
      const v3 = source - this._ic2eq;
      const v1 = a1 * this._ic1eq + a2 * v3;
      const v2 = this._ic2eq + a2 * this._ic1eq + a3 * v3;
      this._ic1eq = 2 * v1 - this._ic1eq;
      this._ic2eq = 2 * v2 - this._ic2eq;

      const lp = v2;
      const bp = v1;

      // Blend filter outputs per physical surface material
      let sample = 0;
      switch (materialId) {
        case 0: // smooth
          sample = lp * 0.72 + bp * 0.28;
          break;
        case 1: // paper
          sample = bp * 0.82 + white * 0.12 * grainMod;
          break;
        case 2: // metal
          {
            const ring = Math.sin(this._grainPhase * TWO_PI * 3.0) * 0.14;
            sample = bp * 0.9 + ring * vel;
          }
          break;
        case 3: // organic
          sample = lp * 0.62 + bp * 0.48;
          break;
        case 4: // water
          sample = bp * 0.88 + lp * 0.22;
          break;
        case 5: // wood
          {
            const knock = this._grainPhase < 0.12 ? 0.32 * (1 - this._grainPhase / 0.12) : 0;
            sample = (lp * 0.45 + bp * 0.65) * (0.75 + knock);
          }
          break;
        case 6: // stone
          {
            const grit = Math.abs(white) > 0.78 ? white * 0.35 : 0;
            sample = bp * 0.75 + grit;
          }
          break;
        case 7: // hazard
          {
            const buzz = (this._grainPhase * 2 - 1) * 0.22;
            sample = bp * 0.65 + buzz * vel;
          }
          break;
        case 8: // string
          {
            const shimmer = Math.sin(this._grainPhase * TWO_PI * 2.0) * 0.18;
            sample = bp * 0.7 + shimmer * vel;
          }
          break;
        default:
          sample = bp * 0.7 + lp * 0.3;
          break;
      }

      const out = Math.max(-0.9, Math.min(0.9, sample * grainMod * this._env * this._smoothDuck * 0.55));
      left[i] = out;
      if (right) {
        right[i] = out;
      }
    }

    return true;
  }
}

class GradiumPcmCaptureProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const targetChunkMs =
      options &&
      options.processorOptions &&
      typeof options.processorOptions.chunkMs === 'number' &&
      options.processorOptions.chunkMs >= 20 &&
      options.processorOptions.chunkMs <= 200
        ? options.processorOptions.chunkMs
        : 80;
    this._chunkSamples = Math.max(256, Math.round((sampleRate * targetChunkMs) / 1000));
    this._buffer = new Int16Array(this._chunkSamples);
    this._offset = 0;
    this._active = true;

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (msg && msg.type === 'stop') {
        if (this._offset > 0) {
          const tail = this._buffer.slice(0, this._offset);
          this.port.postMessage({ type: 'pcm', buffer: tail.buffer, sampleRate }, [tail.buffer]);
          this._offset = 0;
        }
        this._active = false;
      }
    };
  }

  process(inputs) {
    if (!this._active) {
      return false;
    }
    const input = inputs[0];
    if (!input || input.length === 0) {
      return true;
    }
    const channel = input[0];
    if (!channel) {
      return true;
    }

    for (let i = 0; i < channel.length; i += 1) {
      const clamped = Math.max(-1, Math.min(1, channel[i]));
      this._buffer[this._offset] = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
      this._offset += 1;

      if (this._offset >= this._chunkSamples) {
        const out = this._buffer;
        this._buffer = new Int16Array(this._chunkSamples);
        this._offset = 0;
        this.port.postMessage({ type: 'pcm', buffer: out.buffer, sampleRate }, [out.buffer]);
      }
    }

    return true;
  }
}

registerProcessor('tactile-friction-processor', TactileFrictionProcessor);
registerProcessor('gradium-pcm-capture-processor', GradiumPcmCaptureProcessor);
