// Static AudioWorkletProcessor served under CSP worker-src 'self' (zero Blob/data URLs).
// Captures mono microphone audio at hardware sampleRate, downsamples via continuous
// linear interpolation to exact 16,000 Hz 16-bit signed LE PCM, and transfers 800-sample
// (50 ms) Int16Array chunks to Gemini 3.8 Live with an audio-thread anti-Gradium mute gate.

const TARGET_SAMPLE_RATE = 16000;
const CHUNK_SAMPLES = 800; // 50 ms at 16 kHz

class LiveMicCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._step = sampleRate > 0 ? sampleRate / TARGET_SAMPLE_RATE : 1;
    this._phase = 0;
    this._prevSample = 0;
    this._outBuffer = new Int16Array(CHUNK_SAMPLES);
    this._outOffset = 0;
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
          // Discard any buffered partial samples so pre-gate audio never leaks after unmute.
          this._outOffset = 0;
          this._phase = 0;
          this._prevSample = 0;
        }
        this._muted = nextMuted;
      } else if (msg.type === 'stop') {
        this._outOffset = 0;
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
    if (!channel || channel.length === 0) {
      return true;
    }

    if (this._muted) {
      return true;
    }

    const len = channel.length;
    const step = this._step;
    let phase = this._phase;

    while (phase < len) {
      const i0 = Math.floor(phase);
      const frac = phase - i0;

      if (i0 === len - 1 && frac > 0) {
        // Wait for the next render quantum so interpolation between channel[len - 1] and next[0] is exact.
        break;
      }

      let sample;
      if (i0 < 0) {
        sample = this._prevSample + (channel[0] - this._prevSample) * frac;
      } else if (frac === 0 || i0 + 1 >= len) {
        sample = channel[i0];
      } else {
        const s0 = channel[i0];
        sample = s0 + (channel[i0 + 1] - s0) * frac;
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

    this._prevSample = channel[len - 1];
    this._phase = phase - len;
    return true;
  }
}

registerProcessor('live-mic-capture', LiveMicCaptureProcessor);
