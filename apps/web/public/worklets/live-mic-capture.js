// Static AudioWorkletProcessor served under CSP worker-src 'self' (zero Blob/data URLs).
// Captures microphone audio (downmixing multi-channel input to mono), strips <85 Hz DC/haptic
// chassis rumble, applies a 6th-order 6.8 kHz Butterworth anti-aliasing low-pass filter when
// downsampling to exact 16,000 Hz 16-bit signed LE PCM, and transfers 480-sample (30 ms)
// Int16Array chunks to Gemini 3.8 Live with a click-free audio-thread mic gate.

const TARGET_SAMPLE_RATE = 16000;
const CHUNK_SAMPLES = 480; // 30 ms at 16 kHz (960 bytes)
const HIGHPASS_CUTOFF_HZ = 85;
const LOWPASS_CUTOFF_HZ = 6800;
const UNMUTE_FADE_SAMPLES = 64; // 4 ms ramp at 16 kHz when gate re-opens
const BUTTERWORTH_6_Q = [0.5176380902050415, 0.7071067811865476, 1.9318516525781366];

function createLowpassBiquad(inputRate, cutoffHz, q) {
  const safeCutoff = Math.min(cutoffHz, inputRate * 0.42);
  const omega = (2 * Math.PI * safeCutoff) / inputRate;
  const cosW = Math.cos(omega);
  const sinW = Math.sin(omega);
  const alpha = sinW / (2 * q);
  const a0 = 1 + alpha;
  const b0 = (1 - cosW) / (2 * a0);
  return {
    b0,
    b1: (1 - cosW) / a0,
    b2: b0,
    a1: (-2 * cosW) / a0,
    a2: (1 - alpha) / a0,
    z1: 0,
    z2: 0,
  };
}

class LiveMicCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    const inputRate = sampleRate > 0 ? sampleRate : TARGET_SAMPLE_RATE;
    this._step = inputRate / TARGET_SAMPLE_RATE;
    this._phase = 0;
    this._prevSample = 0;
    this._outBuffer = new Int16Array(CHUNK_SAMPLES);
    this._outOffset = 0;
    this._filtered = new Float32Array(128);
    this._hpAlpha = 1 / (1 + (2 * Math.PI * HIGHPASS_CUTOFF_HZ) / inputRate);
    this._hpPrevIn = 0;
    this._hpPrevOut = 0;
    this._lpSections =
      inputRate > TARGET_SAMPLE_RATE
        ? BUTTERWORTH_6_Q.map((q) => createLowpassBiquad(inputRate, LOWPASS_CUTOFF_HZ, q))
        : [];
    this._fadeRemaining = 0;
    this._muted = false;
    this._active = true;

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object') {
        return;
      }
      if (msg.type === 'gate') {
        const nextMuted = Boolean(msg.muted);
        if (nextMuted && !this._muted) {
          // Discard partial samples and filter memory so pre-gate audio never leaks after unmute.
          this._resetDspState();
        } else if (!nextMuted && this._muted) {
          this._fadeRemaining = UNMUTE_FADE_SAMPLES;
        }
        this._muted = nextMuted;
      } else if (msg.type === 'stop') {
        this._resetDspState();
        this._active = false;
      }
    };
  }

  _resetDspState() {
    this._outOffset = 0;
    this._phase = 0;
    this._prevSample = 0;
    this._hpPrevIn = 0;
    this._hpPrevOut = 0;
    for (let k = 0; k < this._lpSections.length; k += 1) {
      this._lpSections[k].z1 = 0;
      this._lpSections[k].z2 = 0;
    }
  }

  process(inputs) {
    if (!this._active) {
      return false;
    }

    const input = inputs[0];
    if (!input || input.length === 0) {
      return true;
    }
    const ch0 = input[0];
    if (!ch0 || ch0.length === 0) {
      return true;
    }

    if (this._muted) {
      return true;
    }

    const len = ch0.length;
    if (this._filtered.length < len) {
      this._filtered = new Float32Array(len);
    }

    // Count active channels once per render quantum so stereo dual-mic arrays mix cleanly to mono.
    let activeChannels = 1;
    if (input.length > 1) {
      activeChannels = 0;
      for (let c = 0; c < input.length; c += 1) {
        if (input[c] && input[c].length >= len) {
          activeChannels += 1;
        }
      }
      if (activeChannels === 0) {
        return true;
      }
    }
    const invChannels = 1 / activeChannels;
    const hpAlpha = this._hpAlpha;
    let hpPrevIn = this._hpPrevIn;
    let hpPrevOut = this._hpPrevOut;
    const lpSections = this._lpSections;
    const lpCount = lpSections.length;
    const filtered = this._filtered;

    for (let i = 0; i < len; i += 1) {
      let x;
      if (activeChannels === 1) {
        x = ch0[i];
      } else {
        let sum = 0;
        for (let c = 0; c < input.length; c += 1) {
          const ch = input[c];
          if (ch && ch.length >= len) {
            sum += ch[i];
          }
        }
        x = sum * invChannels;
      }

      // 1-pole 85 Hz high-pass: removes DC offset and phone-handling / haptic chassis rumble.
      const hpOut = hpAlpha * (hpPrevOut + x - hpPrevIn);
      hpPrevIn = x;
      hpPrevOut = hpOut;

      // 6th-order 6.8 kHz Butterworth low-pass anti-aliasing filter before 16 kHz decimation.
      let y = hpOut;
      for (let k = 0; k < lpCount; k += 1) {
        const sec = lpSections[k];
        const out = sec.b0 * y + sec.z1;
        sec.z1 = sec.b1 * y - sec.a1 * out + sec.z2;
        sec.z2 = sec.b2 * y - sec.a2 * out;
        y = out;
      }
      filtered[i] = y;
    }

    this._hpPrevIn = hpPrevIn;
    this._hpPrevOut = hpPrevOut;

    const step = this._step;
    let phase = this._phase;

    while (phase < len) {
      const i0 = Math.floor(phase);
      const frac = phase - i0;

      if (i0 === len - 1 && frac > 0) {
        // Wait for the next render quantum so interpolation between filtered[len - 1] and next[0] is exact.
        break;
      }

      let sample;
      if (i0 < 0) {
        sample = this._prevSample + (filtered[0] - this._prevSample) * frac;
      } else if (frac === 0 || i0 + 1 >= len) {
        sample = filtered[i0];
      } else {
        const s0 = filtered[i0];
        sample = s0 + (filtered[i0 + 1] - s0) * frac;
      }

      if (this._fadeRemaining > 0) {
        const gain = (UNMUTE_FADE_SAMPLES - this._fadeRemaining + 1) / UNMUTE_FADE_SAMPLES;
        sample *= gain;
        this._fadeRemaining -= 1;
      }

      const clamped = sample < -1 ? -1 : sample > 1 ? 1 : sample;
      this._outBuffer[this._outOffset] =
        clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
      this._outOffset += 1;

      if (this._outOffset >= CHUNK_SAMPLES) {
        const ready = this._outBuffer;
        this._outBuffer = new Int16Array(CHUNK_SAMPLES);
        this._outOffset = 0;
        const buf = ready.buffer;
        this.port.postMessage({ pcm16: buf }, [buf]);
      }

      phase += step;
    }

    this._prevSample = filtered[len - 1];
    this._phase = phase - len;
    return true;
  }
}

registerProcessor('live-mic-capture', LiveMicCaptureProcessor);
