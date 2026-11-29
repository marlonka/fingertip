// Static AudioWorkletProcessor served under CSP worker-src 'self' (zero data-URIs).
// Registers hardware-rate PCM capture for Gradium Realtime STT.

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

registerProcessor('gradium-pcm-capture-processor', GradiumPcmCaptureProcessor);
