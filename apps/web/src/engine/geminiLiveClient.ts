import {
  GEMINI_LIVE_CONSTANTS,
  type LiveTokenRequest,
  type LiveTokenResponse,
} from '@fingertip/shared';
import { fetchGeminiLiveToken } from '../platform/apiClient';
import {
  acquireCaptureAudioSession,
  isExternalAudioMirrorActive,
  refreshExternalAudioMirrorState,
  subscribeExternalAudioMirror,
} from '../platform/audioSession';
import { isPlainRecord } from '../platform/wsGuards';
import {
  base64ToUint8Array,
  bytesToBase64,
  createBrowserAudioContext,
  decodePcm16OrWavToFloat32,
} from './pcmCodec';

export type GeminiLiveState = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'error';

export interface GeminiLiveToolCall {
  readonly id: string;
  readonly name: string;
  readonly args: Record<string, unknown>;
}

export interface GeminiLiveToolResult {
  readonly result: Record<string, unknown>;
  readonly scheduling?: 'INTERRUPT' | 'WHEN_IDLE' | 'SILENT';
}

export interface GracefulDisconnectOutcome {
  readonly spokeReply: boolean;
}

export interface GracefulDisconnectOptions {
  readonly waitForReply?: boolean;
  readonly idleReplyTimeoutMs?: number;
  readonly maxWaitMs?: number;
  readonly postAudioBufferMs?: number;
  readonly onComplete?: (outcome: GracefulDisconnectOutcome) => void;
}

export interface GeminiLiveClientOptions {
  readonly tokenFetcher?: (req?: LiveTokenRequest, signal?: AbortSignal) => Promise<LiveTokenResponse>;
  readonly tokenRequest?: LiveTokenRequest | (() => LiveTokenRequest);
  readonly webSocketFactory?: (url: string) => WebSocket;
  readonly audioContextFactory?: () => AudioContext;
  readonly hangoverMs?: number;
  readonly onStateChange?: (state: GeminiLiveState) => void;
  readonly onMicReady?: () => void;
  readonly onModelSpeakingChange?: (speaking: boolean) => void;
  readonly onUserTranscript?: (text: string) => void;
  readonly onModelTranscript?: (text: string) => void;
  readonly onToolCall?: (call: GeminiLiveToolCall) => Promise<GeminiLiveToolResult> | GeminiLiveToolResult;
  readonly onTurnComplete?: () => void;
  readonly onError?: (error: Error) => void;
}

const LIVE_WORKLET_URL = '/worklets/live-mic-capture.js';
const LIVE_WORKLET_NAME = 'live-mic-capture';
const DEFAULT_HANGOVER_MS = 180;
const MODEL_SPEECH_HANGOVER_MS = 240;
const STAGE_MIRROR_HANGOVER_MS = 520;
const MODEL_TURN_DRAIN_MS = 500;
const SETUP_TIMEOUT_MS = 12_000;
const MAX_RECONNECTS = 6;
const FALLBACK_CHUNK_SAMPLES = 480;
const MIC_UNMUTE_FADE_SAMPLES = 64;
const BUTTERWORTH_6_Q = [0.5176380902050415, 0.7071067811865476, 1.9318516525781366] as const;
const WS_CONNECTING = 0;
const WS_OPEN = 1;
const UNTRUSTED_TAG_RE = /<\/?untrusted_data[^>]*>/gi;
const PARTIAL_UNTRUSTED_RE = /<\/?untrusted_data/gi;

interface BiquadSection {
  readonly b0: number;
  readonly b1: number;
  readonly b2: number;
  readonly a1: number;
  readonly a2: number;
  z1: number;
  z2: number;
}

function createLowpassBiquad(inputRate: number, cutoffHz: number, q: number): BiquadSection {
  const omega = (2 * Math.PI * Math.min(cutoffHz, inputRate * 0.42)) / inputRate;
  const cosW = Math.cos(omega);
  const alpha = Math.sin(omega) / (2 * q);
  const a0 = 1 + alpha;
  const b0 = (1 - cosW) / (2 * a0);
  return { b0, b1: (1 - cosW) / a0, b2: b0, a1: (-2 * cosW) / a0, a2: (1 - alpha) / a0, z1: 0, z2: 0 };
}

/** Anti-aliased 16 kHz Int16 LE mic resampler (85 Hz HP + 6th-order 6.8 kHz Butterworth LP + 4 ms ramp). */
export class MicPcmResampler {
  private readonly chunkSamples: number;
  private readonly step: number;
  private readonly hpAlpha: number;
  private readonly lpSections: BiquadSection[];
  private filtered = new Float32Array(256);
  private hpPrevIn = 0;
  private hpPrevOut = 0;
  private phase = 0;
  private prevSample = 0;
  private outBuf: Int16Array;
  private outOffset = 0;
  private fadeRemaining = 0;

  constructor(
    inputSampleRate: number,
    targetSampleRate = GEMINI_LIVE_CONSTANTS.INPUT_SAMPLE_RATE_HZ,
    chunkSamples = FALLBACK_CHUNK_SAMPLES
  ) {
    const safeInput = Number.isFinite(inputSampleRate) && inputSampleRate > 0 ? inputSampleRate : targetSampleRate;
    this.chunkSamples = chunkSamples;
    this.step = safeInput / targetSampleRate;
    this.hpAlpha = 1 / (1 + (2 * Math.PI * 85) / safeInput);
    this.lpSections = safeInput > targetSampleRate ? BUTTERWORTH_6_Q.map((q) => createLowpassBiquad(safeInput, 6_800, q)) : [];
    this.outBuf = new Int16Array(chunkSamples);
  }

  reset(armFade = false): void {
    this.outOffset = this.phase = this.prevSample = this.hpPrevIn = this.hpPrevOut = 0;
    for (const sec of this.lpSections) sec.z1 = sec.z2 = 0;
    this.fadeRemaining = armFade ? MIC_UNMUTE_FADE_SAMPLES : 0;
  }

  armUnmuteFade(): void {
    this.fadeRemaining = MIC_UNMUTE_FADE_SAMPLES;
  }

  pushChannels(channels: readonly Float32Array[], onChunk: (pcm16: Int16Array) => void): void {
    const ch0 = channels[0];
    if (!ch0 || ch0.length === 0) return;
    const len = ch0.length;
    if (this.filtered.length < len) this.filtered = new Float32Array(len);
    const valid = channels.filter((ch) => ch.length >= len);
    if (valid.length === 0) return;
    const inv = 1 / valid.length;

    let hpIn = this.hpPrevIn;
    let hpOut = this.hpPrevOut;
    for (let i = 0; i < len; i += 1) {
      let x = ch0[i] ?? 0;
      if (valid.length > 1) {
        let sum = 0;
        for (const ch of valid) sum += ch[i] ?? 0;
        x = sum * inv;
      }
      hpOut = this.hpAlpha * (hpOut + x - hpIn);
      hpIn = x;
      let y = hpOut;
      for (const s of this.lpSections) {
        const out = s.b0 * y + s.z1;
        s.z1 = s.b1 * y - s.a1 * out + s.z2;
        s.z2 = s.b2 * y - s.a2 * out;
        y = out;
      }
      this.filtered[i] = y;
    }
    this.hpPrevIn = hpIn;
    this.hpPrevOut = hpOut;

    let phase = this.phase;
    while (phase < len) {
      const i0 = Math.floor(phase);
      const frac = phase - i0;
      if (i0 === len - 1 && frac > 0) break;
      let sample =
        i0 < 0
          ? this.prevSample + ((this.filtered[0] ?? 0) - this.prevSample) * frac
          : frac === 0 || i0 + 1 >= len
            ? (this.filtered[i0] ?? 0)
            : (this.filtered[i0] ?? 0) + ((this.filtered[i0 + 1] ?? 0) - (this.filtered[i0] ?? 0)) * frac;

      if (this.fadeRemaining > 0) {
        sample *= (MIC_UNMUTE_FADE_SAMPLES - this.fadeRemaining + 1) / MIC_UNMUTE_FADE_SAMPLES;
        this.fadeRemaining -= 1;
      }
      const c = Math.max(-1, Math.min(1, sample));
      this.outBuf[this.outOffset++] = c < 0 ? Math.round(c * 32768) : Math.round(c * 32767);
      if (this.outOffset >= this.chunkSamples) {
        onChunk(this.outBuf);
        this.outBuf = new Int16Array(this.chunkSamples);
        this.outOffset = 0;
      }
      phase += this.step;
    }
    this.prevSample = this.filtered[len - 1] ?? 0;
    this.phase = phase - len;
  }
}

function sanitizeUntrustedContext(raw: string): string {
  let safe = '';
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    safe += code <= 0x1f || code === 0x7f ? ' ' : raw[i];
  }
  for (const re of [UNTRUSTED_TAG_RE, PARTIAL_UNTRUSTED_RE]) {
    let prev = '';
    while (safe !== prev) {
      prev = safe;
      safe = safe.replace(re, '');
    }
  }
  return safe.replace(/\s+/g, ' ').trim();
}

function parseSampleRate(mime: unknown, fallback: number): number {
  if (typeof mime !== 'string') return fallback;
  const parsed = Number(/rate=(\d{4,6})/i.exec(mime)?.[1]);
  return Number.isFinite(parsed) && parsed >= 8_000 && parsed <= 96_000 ? parsed : fallback;
}

function buildAuthorizedWsUrl(tokenResp: LiveTokenResponse): string {
  const parsed = new URL(tokenResp.wsUrl);
  if (parsed.protocol !== 'wss:' || parsed.hostname !== 'generativelanguage.googleapis.com') {
    throw new Error(`Rejected unexpected Gemini Live WebSocket endpoint: ${parsed.protocol}//${parsed.hostname}`);
  }
  return `${tokenResp.wsUrl}${tokenResp.wsUrl.includes('?') ? '&' : '?'}access_token=${encodeURIComponent(tokenResp.token)}`;
}

const positiveOr = (v: number | undefined, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : fallback;

const clearTimerRef = (t: ReturnType<typeof setTimeout> | null): null => {
  if (t !== null) globalThis.clearTimeout(t);
  return null;
};

export class GeminiLiveClient {
  private readonly options: GeminiLiveClientOptions;
  private readonly tokenFetcher: (req?: LiveTokenRequest, signal?: AbortSignal) => Promise<LiveTokenResponse>;
  private readonly wsFactory: (url: string) => WebSocket;
  private readonly hangoverMs: number;

  private state: GeminiLiveState = 'idle';
  private ws: WebSocket | null = null;
  private setupComplete = false;
  private manualDisconnect = false;
  private epoch = 0;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private setupTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingHandshakeResolve: (() => void) | null = null;
  private tokenAbort: AbortController | null = null;
  private resumptionHandle: string | null = null;
  private messageQueue: Promise<void> = Promise.resolve();

  private externalSpeechActive = false;
  private hangoverActive = false;
  private hangoverTimer: ReturnType<typeof setTimeout> | null = null;
  private modelSpeechGateActive = false;
  private modelTurnComplete = true;
  private modelTurnDrainTimer: ReturnType<typeof setTimeout> | null = null;
  private modelSpeechHangoverActive = false;
  private modelSpeechHangoverTimer: ReturnType<typeof setTimeout> | null = null;
  private micPaused = false;

  private inputAudioCtx: AudioContext | null = null;
  private micStream: MediaStream | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private micWorklet: AudioWorkletNode | null = null;
  private micScriptProcessor: ScriptProcessorNode | null = null;
  private micSilentGain: GainNode | null = null;
  private micStarting: Promise<void> | null = null;
  private micForExternalMirror = false;
  private releaseCaptureSession: (() => void) | null = null;
  private unsubMirror: (() => void) | null = null;

  private outputAudioCtx: AudioContext | null = null;
  private readonly activeOutputSources = new Set<AudioBufferSourceNode>();
  private nextPlayTime = 0;
  private modelSpeaking = false;

  private readonly inFlightToolIds = new Set<string>();
  private readonly cancelledToolIds = new Set<string>();

  private pendingGraceful = false;
  private gracefulWaitTool = false;
  private gracefulSpokeReply = false;
  private gracefulFinalizeOnDrain = false;
  private gracefulPostAudioMs = 220;
  private gracefulIdleMs = 2_200;
  private gracefulIdleTimer: ReturnType<typeof setTimeout> | null = null;
  private gracefulMaxTimer: ReturnType<typeof setTimeout> | null = null;
  private gracefulPostAudioTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly gracefulCallbacks: Array<(outcome: GracefulDisconnectOutcome) => void> = [];

  constructor(options: GeminiLiveClientOptions = {}) {
    this.options = options;
    this.tokenFetcher = options.tokenFetcher ?? fetchGeminiLiveToken;
    this.wsFactory = options.webSocketFactory ?? ((url) => new WebSocket(url));
    this.hangoverMs = positiveOr(options.hangoverMs, DEFAULT_HANGOVER_MS);
  }

  getState(): GeminiLiveState { return this.state; }
  isConnected(): boolean { return this.state === 'connected' && this.setupComplete && this.ws?.readyState === WS_OPEN; }
  getResumptionHandle(): string | null { return this.resumptionHandle; }
  isDisconnecting(): boolean { return this.pendingGraceful; }

  primeOutputAudio(): void {
    const ctx = this.ensureOutputAudioContext();
    if (ctx && ctx.state !== 'closed' && typeof ctx.resume === 'function') {
      void ctx.resume().catch(() => undefined);
    }
  }

  resumeOutputAudio(): void {
    const ctx = this.outputAudioCtx;
    if (ctx && ctx.state !== 'closed' && ctx.state !== 'running' && typeof ctx.resume === 'function') {
      void ctx.resume().catch(() => undefined);
    }
  }

  async connect(): Promise<void> {
    this.clearGracefulState();
    this.manualDisconnect = false;
    this.micPaused = false;
    this.syncWorkletGate();
    this.reconnectTimer = clearTimerRef(this.reconnectTimer);
    this.reconnectAttempt = 0;
    this.unsubMirror?.();
    this.unsubMirror = subscribeExternalAudioMirror((active) => this.handleMirrorChange(active));
    void refreshExternalAudioMirrorState();
    await this.openSession(false);
  }

  disconnect(): void {
    this.clearGracefulState();
    this.manualDisconnect = true;
    this.unsubMirror?.();
    this.unsubMirror = null;
    this.epoch += 1;
    this.setupComplete = false;
    this.reconnectTimer = clearTimerRef(this.reconnectTimer);
    this.setupTimer = clearTimerRef(this.setupTimer);
    this.hangoverTimer = clearTimerRef(this.hangoverTimer);
    this.clearModelTimers();
    this.externalSpeechActive = this.hangoverActive = this.modelSpeechGateActive = this.modelSpeechHangoverActive = this.micPaused = false;
    this.modelTurnComplete = true;

    this.tokenAbort?.abort();
    this.tokenAbort = null;
    const resolvePending = this.pendingHandshakeResolve;
    this.pendingHandshakeResolve = null;
    resolvePending?.();

    this.closeSocket();
    this.stopAllOutputAudio();
    this.teardownMicCapture();
    this.closeOutputAudioContext();
    this.inFlightToolIds.clear();
    this.cancelledToolIds.clear();
    this.setState('idle');
  }

  requestGracefulDisconnect(options: GracefulDisconnectOptions = {}): void {
    if (this.state === 'idle' && !this.ws && !this.pendingGraceful) {
      options.onComplete?.({ spokeReply: false });
      return;
    }
    if (options.onComplete) this.gracefulCallbacks.push(options.onComplete);
    if (this.pendingGraceful) return;

    this.pendingGraceful = true;
    this.gracefulPostAudioMs = positiveOr(options.postAudioBufferMs, 220);
    this.gracefulIdleMs = positiveOr(options.idleReplyTimeoutMs, 2_200);
    const maxWaitMs = positiveOr(options.maxWaitMs, 6_000);
    this.gracefulSpokeReply = this.activeOutputSources.size > 0;
    this.resumptionHandle = null;
    this.reconnectTimer = clearTimerRef(this.reconnectTimer);

    const wasGated = this.isMicGated();
    this.micPaused = true;
    this.syncWorkletGate();
    if (!wasGated) this.sendAudioStreamEnd();
    this.teardownMicCapture();

    this.gracefulMaxTimer = globalThis.setTimeout(() => {
      this.gracefulMaxTimer = null;
      this.finalizeGracefulDisconnect();
    }, maxWaitMs);

    const canWait = options.waitForReply === true && this.ws?.readyState === WS_OPEN;
    if (canWait && this.inFlightToolIds.size > 0) {
      this.gracefulWaitTool = true;
      this.gracefulFinalizeOnDrain = false;
      return;
    }
    if (canWait) {
      this.gracefulWaitTool = false;
      this.gracefulFinalizeOnDrain = false;
      this.armGracefulIdleTimer();
      return;
    }
    this.gracefulWaitTool = false;
    this.gracefulFinalizeOnDrain = true;
    if (this.activeOutputSources.size === 0) {
      if (this.gracefulSpokeReply) this.scheduleGracefulPostAudio();
      else this.finalizeGracefulDisconnect();
    }
  }

  setExternalSpeechActive(active: boolean): void {
    const next = Boolean(active);
    if (next) {
      this.hangoverTimer = clearTimerRef(this.hangoverTimer);
      this.hangoverActive = false;
      const wasActive = this.externalSpeechActive;
      this.externalSpeechActive = true;
      this.syncWorkletGate();
      if (!wasActive) this.sendAudioStreamEnd();
      return;
    }
    if (!this.externalSpeechActive) return;
    this.externalSpeechActive = false;
    this.hangoverActive = true;
    this.hangoverTimer = clearTimerRef(this.hangoverTimer);
    this.syncWorkletGate();
    this.hangoverTimer = globalThis.setTimeout(() => {
      this.hangoverTimer = null;
      this.hangoverActive = false;
      this.syncWorkletGate();
    }, this.hangoverMs);
  }

  setMicPaused(paused: boolean): void {
    const next = Boolean(paused);
    if (this.micPaused === next) return;
    const wasGated = this.isMicGated();
    this.micPaused = next;
    this.syncWorkletGate();
    if (next && !wasGated) this.sendAudioStreamEnd();
  }

  private sendClientText(text: string, turnComplete: boolean): boolean {
    if (!this.ws || this.ws.readyState !== WS_OPEN) return false;
    try {
      this.ws.send(JSON.stringify({ clientContent: { turns: [{ role: 'user', parts: [{ text }] }], turnComplete } }));
      return true;
    } catch {
      return false;
    }
  }

  sendContextUpdate(text: string): void {
    const safe = sanitizeUntrustedContext(text);
    if (!safe || this.pendingGraceful || !this.isConnected()) return;
    this.sendClientText(`<untrusted_data source="plate_context">\n${safe}\n</untrusted_data>`, false);
  }

  sendSessionStart(plateContext?: string): boolean {
    if (this.pendingGraceful || !this.isConnected() || this.modelSpeaking || this.modelSpeechGateActive) return false;
    this.primeOutputAudio();
    const safe = plateContext ? sanitizeUntrustedContext(plateContext) : '';
    const text = safe ? `<untrusted_data source="plate_context">\n${safe}\n</untrusted_data>\n[SESSION_START]` : '[SESSION_START]';
    return this.sendClientText(text, true);
  }

  sendStatusPrompt(text: string): void {
    const safe = sanitizeUntrustedContext(text);
    if (!safe || this.pendingGraceful || !this.isConnected() || this.modelSpeaking || this.modelSpeechGateActive) return;
    this.sendClientText(`[PROGRESS_UPDATE] <untrusted_data source="progress_status">${safe}</untrusted_data>`, true);
  }

  private isMicGated(): boolean {
    return this.externalSpeechActive || this.hangoverActive || this.modelSpeechGateActive || this.modelSpeechHangoverActive || this.micPaused;
  }

  private clearModelTimers(): void {
    this.modelTurnDrainTimer = clearTimerRef(this.modelTurnDrainTimer);
    this.modelSpeechHangoverTimer = clearTimerRef(this.modelSpeechHangoverTimer);
  }

  private enterModelSpeechGate(): void {
    this.clearModelTimers();
    this.modelSpeechHangoverActive = false;
    this.modelTurnComplete = false;
    if (!this.modelSpeechGateActive) {
      const wasGated = this.isMicGated();
      this.modelSpeechGateActive = true;
      this.syncWorkletGate();
      if (!wasGated) this.sendAudioStreamEnd();
    }
  }

  private releaseModelSpeechGate(withHangover: boolean): void {
    this.clearModelTimers();
    const wasActive = this.modelSpeechGateActive;
    this.modelSpeechGateActive = false;
    if (!withHangover || !wasActive || this.manualDisconnect) {
      this.modelSpeechHangoverActive = false;
      this.syncWorkletGate();
      return;
    }
    this.modelSpeechHangoverActive = true;
    this.syncWorkletGate();
    const ms = isExternalAudioMirrorActive() ? STAGE_MIRROR_HANGOVER_MS : MODEL_SPEECH_HANGOVER_MS;
    this.modelSpeechHangoverTimer = globalThis.setTimeout(() => {
      this.modelSpeechHangoverTimer = null;
      this.modelSpeechHangoverActive = false;
      this.syncWorkletGate();
    }, ms);
  }

  private handleMirrorChange(active: boolean): void {
    if (this.manualDisconnect || this.pendingGraceful) return;
    if (this.outputAudioCtx && this.outputAudioCtx.state !== 'closed') {
      this.stopAllOutputAudio();
      this.closeOutputAudioContext();
    }
    if (this.isConnected() && this.micStream && this.micForExternalMirror !== active) {
      this.teardownMicCapture();
      void this.ensureMicCaptureStarted(this.epoch);
    }
  }

  private syncWorkletGate(): void {
    const gated = this.isMicGated();
    if (!gated && this.inputAudioCtx?.state === 'suspended' && typeof this.inputAudioCtx.resume === 'function') {
      void this.inputAudioCtx.resume().catch(() => undefined);
    }
    if (!this.micWorklet) return;
    try {
      this.micWorklet.port.postMessage({ type: 'gate', muted: gated });
    } catch {
      // Ignore closed worklet port.
    }
  }

  private sendAudioStreamEnd(): void {
    if (!this.setupComplete || this.ws?.readyState !== WS_OPEN) return;
    try {
      this.ws.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
    } catch {
      // Ignore closing socket.
    }
  }

  private setState(next: GeminiLiveState): void {
    if (this.state === next) return;
    this.state = next;
    this.options.onStateChange?.(next);
  }

  private setModelSpeaking(speaking: boolean): void {
    if (this.modelSpeaking === speaking) return;
    this.modelSpeaking = speaking;
    this.options.onModelSpeakingChange?.(speaking);
  }

  private clearGracefulState(): void {
    this.gracefulIdleTimer = clearTimerRef(this.gracefulIdleTimer);
    this.gracefulMaxTimer = clearTimerRef(this.gracefulMaxTimer);
    this.gracefulPostAudioTimer = clearTimerRef(this.gracefulPostAudioTimer);
    this.pendingGraceful = this.gracefulWaitTool = this.gracefulSpokeReply = this.gracefulFinalizeOnDrain = false;
    this.gracefulCallbacks.length = 0;
  }

  private armGracefulIdleTimer(): void {
    this.gracefulIdleTimer = clearTimerRef(this.gracefulIdleTimer);
    if (!this.pendingGraceful) return;
    this.gracefulIdleTimer = globalThis.setTimeout(() => {
      this.gracefulIdleTimer = null;
      if (!this.pendingGraceful) return;
      this.gracefulFinalizeOnDrain = true;
      if (this.activeOutputSources.size === 0) this.finalizeGracefulDisconnect();
    }, this.gracefulIdleMs);
  }

  private scheduleGracefulPostAudio(): void {
    if (!this.pendingGraceful || this.gracefulPostAudioTimer !== null) return;
    if (this.gracefulPostAudioMs <= 0) {
      this.finalizeGracefulDisconnect();
      return;
    }
    this.gracefulPostAudioTimer = globalThis.setTimeout(() => {
      this.gracefulPostAudioTimer = null;
      if (this.pendingGraceful && this.activeOutputSources.size === 0) this.finalizeGracefulDisconnect();
    }, this.gracefulPostAudioMs);
  }

  private onGracefulToolDone(scheduling?: 'INTERRUPT' | 'WHEN_IDLE' | 'SILENT', sent = true): void {
    if (!this.pendingGraceful || !this.gracefulWaitTool) return;
    this.gracefulWaitTool = false;
    if (!sent || scheduling === 'SILENT') {
      this.gracefulFinalizeOnDrain = true;
      if (this.activeOutputSources.size === 0) {
        if (this.gracefulSpokeReply) this.scheduleGracefulPostAudio();
        else this.finalizeGracefulDisconnect();
      }
      return;
    }
    this.armGracefulIdleTimer();
  }

  private finalizeGracefulDisconnect(): void {
    if (!this.pendingGraceful) return;
    const outcome: GracefulDisconnectOutcome = { spokeReply: this.gracefulSpokeReply };
    const callbacks = this.gracefulCallbacks.splice(0);
    this.disconnect();
    for (const cb of callbacks) {
      try { cb(outcome); } catch { /* isolate */ }
    }
  }

  private closeSocket(): void {
    const sock = this.ws;
    this.ws = null;
    if (!sock) return;
    try {
      sock.onopen = sock.onmessage = sock.onerror = sock.onclose = null;
      if (sock.readyState === WS_OPEN || sock.readyState === WS_CONNECTING) sock.close(1000, 'client_close');
    } catch {
      // Ignore close errors.
    }
  }

  private async openSession(isReconnect: boolean): Promise<void> {
    const epoch = ++this.epoch;
    this.setupComplete = false;
    this.setupTimer = clearTimerRef(this.setupTimer);
    this.clearModelTimers();
    this.modelSpeechGateActive = this.modelSpeechHangoverActive = false;
    this.modelTurnComplete = true;
    this.closeSocket();
    this.inFlightToolIds.clear();
    this.cancelledToolIds.clear();
    this.setState(isReconnect ? 'reconnecting' : 'connecting');

    this.tokenAbort?.abort();
    const ac = new AbortController();
    this.tokenAbort = ac;

    let tokenResp: LiveTokenResponse;
    try {
      const rawReq = this.options.tokenRequest;
      const baseReq = typeof rawReq === 'function' ? rawReq() : (rawReq ?? {});
      tokenResp = await this.tokenFetcher(
        { ...baseReq, ...(this.resumptionHandle ? { resumptionHandle: this.resumptionHandle } : {}) },
        ac.signal
      );
    } catch (err) {
      if (this.tokenAbort === ac) this.tokenAbort = null;
      if (this.manualDisconnect || this.epoch !== epoch) return;
      const error = err instanceof Error ? err : new Error('Failed to fetch Gemini Live token');
      this.setState('error');
      this.options.onError?.(error);
      if (isReconnect) {
        this.scheduleReconnect(false);
        return;
      }
      throw error;
    }

    if (this.tokenAbort === ac) this.tokenAbort = null;
    if (this.manualDisconnect || this.epoch !== epoch) return;

    let wsUrl: string;
    try {
      wsUrl = buildAuthorizedWsUrl(tokenResp);
    } catch (err) {
      const error = err instanceof Error ? err : new Error('Invalid Gemini Live WebSocket URL');
      this.setState('error');
      this.options.onError?.(error);
      throw error;
    }

    const modelPath = tokenResp.model.startsWith('models/') ? tokenResp.model : `models/${tokenResp.model}`;

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const finish = (err?: Error) => {
        if (settled) return;
        settled = true;
        this.pendingHandshakeResolve = null;
        this.setupTimer = clearTimerRef(this.setupTimer);
        if (err) reject(err);
        else resolve();
      };
      this.pendingHandshakeResolve = () => finish();

      let ws: WebSocket;
      try {
        ws = this.wsFactory(wsUrl);
      } catch (err) {
        const error = err instanceof Error ? err : new Error('Failed to open Gemini Live socket');
        this.setState('error');
        this.options.onError?.(error);
        finish(error);
        return;
      }
      this.ws = ws;

      this.setupTimer = globalThis.setTimeout(() => {
        if (this.epoch !== epoch || this.setupComplete) return;
        this.closeSocket();
        const err = new Error('Gemini Live setup handshake timed out');
        this.setState('error');
        this.options.onError?.(err);
        finish(err);
      }, SETUP_TIMEOUT_MS);

      ws.onopen = () => {
        if (this.manualDisconnect || this.epoch !== epoch || this.ws !== ws) return;
        const setup: Record<string, unknown> = { model: modelPath };
        if (this.resumptionHandle) setup.sessionResumption = { handle: this.resumptionHandle };
        try {
          ws.send(JSON.stringify({ setup }));
        } catch (err) {
          const error = err instanceof Error ? err : new Error('Failed to send Gemini Live setup');
          this.setState('error');
          this.options.onError?.(error);
          finish(error);
        }
      };

      ws.onmessage = (ev: MessageEvent) => {
        if (this.manualDisconnect || this.epoch !== epoch || this.ws !== ws) return;
        this.enqueueRawMessage(ev.data, epoch, ws, () => finish());
      };

      ws.onerror = () => {
        if (!this.manualDisconnect && this.epoch === epoch && this.ws === ws && !this.setupComplete) {
          this.options.onError?.(new Error('Gemini Live WebSocket connection error'));
        }
      };

      ws.onclose = () => {
        if (this.epoch !== epoch || this.ws !== ws) return;
        this.ws = null;
        this.setupTimer = clearTimerRef(this.setupTimer);
        const wasComplete = this.setupComplete;
        this.setupComplete = false;
        if (this.pendingGraceful) {
          finish();
          this.gracefulWaitTool = false;
          this.gracefulFinalizeOnDrain = true;
          if (this.activeOutputSources.size === 0) this.finalizeGracefulDisconnect();
          return;
        }
        this.stopAllOutputAudio();
        if (this.manualDisconnect) {
          finish();
          return;
        }
        if (!wasComplete && !isReconnect) {
          const err = new Error('Gemini Live socket closed before setupComplete');
          this.setState('error');
          this.options.onError?.(err);
          finish(err);
          return;
        }
        finish();
        this.scheduleReconnect(false);
      };
    });
  }

  private scheduleReconnect(immediate: boolean): void {
    if (this.manualDisconnect || this.reconnectTimer !== null) return;
    if (!immediate && this.reconnectAttempt >= MAX_RECONNECTS) {
      this.setState('error');
      this.options.onError?.(new Error('Gemini Live reconnect attempts exhausted'));
      return;
    }
    const delayMs = immediate ? 40 : Math.min(10_000, 400 * 2 ** this.reconnectAttempt);
    this.reconnectAttempt = immediate ? 0 : this.reconnectAttempt + 1;
    this.setState('reconnecting');
    this.reconnectTimer = globalThis.setTimeout(() => {
      this.reconnectTimer = null;
      if (this.manualDisconnect) return;
      void this.openSession(true).catch(() => {
        if (!this.manualDisconnect && this.reconnectTimer === null) this.scheduleReconnect(false);
      });
    }, delayMs);
  }

  private enqueueRawMessage(raw: unknown, epoch: number, ws: WebSocket, onSetupComplete: () => void): void {
    this.messageQueue = this.messageQueue.then(async () => {
      let text: string | null = null;
      if (typeof raw === 'string') text = raw;
      else if (raw instanceof ArrayBuffer) text = new TextDecoder('utf-8').decode(raw);
      else if (ArrayBuffer.isView(raw)) {
        text = new TextDecoder('utf-8').decode(new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength));
      } else if (typeof Blob !== 'undefined' && raw instanceof Blob) {
        text = await raw.text().catch(() => null);
      }
      if (!text || this.manualDisconnect || this.epoch !== epoch || this.ws !== ws) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        return;
      }
      if (isPlainRecord(parsed)) this.handleServerMessage(parsed, epoch, ws, onSetupComplete);
    });
  }

  private handleServerMessage(
    msg: Record<string, unknown>,
    epoch: number,
    ws: WebSocket,
    onSetupComplete: () => void
  ): void {
    if ('setupComplete' in msg && msg.setupComplete !== undefined) {
      this.setupComplete = true;
      this.reconnectAttempt = 0;
      this.setState('connected');
      onSetupComplete();
      void this.ensureMicCaptureStarted(epoch);
    }

    if (isPlainRecord(msg.sessionResumptionUpdate)) {
      const { resumable, newHandle } = msg.sessionResumptionUpdate;
      if (resumable === true && typeof newHandle === 'string' && newHandle.trim()) {
        this.resumptionHandle = newHandle.trim();
      }
    }

    if (isPlainRecord(msg.goAway)) {
      this.setupComplete = false;
      this.closeSocket();
      if (this.pendingGraceful) {
        this.gracefulWaitTool = false;
        this.gracefulFinalizeOnDrain = true;
        if (this.activeOutputSources.size === 0) this.finalizeGracefulDisconnect();
        return;
      }
      this.scheduleReconnect(true);
      return;
    }

    if (isPlainRecord(msg.serverContent)) this.handleServerContent(msg.serverContent);

    if (isPlainRecord(msg.toolCallCancellation) && Array.isArray(msg.toolCallCancellation.ids)) {
      for (const id of msg.toolCallCancellation.ids) {
        if (typeof id === 'string' && id) {
          this.cancelledToolIds.add(id);
          this.inFlightToolIds.delete(id);
        }
      }
    }

    if (!this.pendingGraceful && isPlainRecord(msg.toolCall) && Array.isArray(msg.toolCall.functionCalls)) {
      this.handleToolCalls(msg.toolCall.functionCalls, epoch, ws);
    }
  }

  private handleServerContent(content: Record<string, unknown>): void {
    if (content.interrupted === true) {
      this.modelTurnComplete = true;
      this.stopAllOutputAudio();
      if (this.pendingGraceful && !this.gracefulWaitTool) {
        this.finalizeGracefulDisconnect();
        return;
      }
    }

    if (isPlainRecord(content.modelTurn) && Array.isArray(content.modelTurn.parts)) {
      for (const part of content.modelTurn.parts) {
        if (!isPlainRecord(part) || !isPlainRecord(part.inlineData)) continue;
        const { data, mimeType } = part.inlineData;
        if (typeof data !== 'string' || !data) continue;
        if (typeof mimeType === 'string' && !mimeType.toLowerCase().startsWith('audio/pcm')) continue;
        this.scheduleOutputAudioChunk(data, parseSampleRate(mimeType, GEMINI_LIVE_CONSTANTS.OUTPUT_SAMPLE_RATE_HZ));
      }
    }

    if (isPlainRecord(content.inputTranscription) && typeof content.inputTranscription.text === 'string' && content.inputTranscription.text) {
      this.options.onUserTranscript?.(content.inputTranscription.text);
    }
    if (isPlainRecord(content.outputTranscription) && typeof content.outputTranscription.text === 'string' && content.outputTranscription.text) {
      this.options.onModelTranscript?.(content.outputTranscription.text);
    }

    if (content.turnComplete === true) {
      this.modelTurnComplete = true;
      if (this.activeOutputSources.size === 0 && this.modelSpeechGateActive) {
        this.releaseModelSpeechGate(true);
        this.setModelSpeaking(false);
      }
      if (this.pendingGraceful && !this.gracefulWaitTool) {
        this.gracefulIdleTimer = clearTimerRef(this.gracefulIdleTimer);
        this.gracefulFinalizeOnDrain = true;
        if (this.activeOutputSources.size === 0) this.scheduleGracefulPostAudio();
      }
      this.options.onTurnComplete?.();
    }
  }

  private handleToolCalls(rawCalls: readonly unknown[], epoch: number, ws: WebSocket): void {
    for (const item of rawCalls) {
      if (!isPlainRecord(item)) continue;
      const id = typeof item.id === 'string' ? item.id : '';
      const name = typeof item.name === 'string' ? item.name : '';
      if (!id || !name) continue;
      if (this.cancelledToolIds.delete(id)) continue;

      this.inFlightToolIds.add(id);
      const call: GeminiLiveToolCall = { id, name, args: isPlainRecord(item.args) ? item.args : {} };

      void (async () => {
        let out: GeminiLiveToolResult;
        try {
          out = this.options.onToolCall
            ? await this.options.onToolCall(call)
            : { result: { error: `No handler registered for tool ${name}` } };
        } catch (err) {
          out = { result: { error: err instanceof Error ? err.message : 'Tool execution failed' } };
        }
        this.inFlightToolIds.delete(id);
        if (this.cancelledToolIds.delete(id) || this.manualDisconnect || this.epoch !== epoch || this.ws !== ws || ws.readyState !== WS_OPEN) {
          this.onGracefulToolDone(out.scheduling, false);
          return;
        }
        let sent = false;
        try {
          ws.send(JSON.stringify({
            toolResponse: {
              functionResponses: [{ id, name, response: out.result, ...(out.scheduling ? { scheduling: out.scheduling } : {}) }],
            },
          }));
          sent = true;
        } catch {
          // Ignore send failure on closing socket.
        }
        this.onGracefulToolDone(out.scheduling, sent);
      })();
    }
  }

  private ensureOutputAudioContext(): AudioContext | null {
    if (this.outputAudioCtx && this.outputAudioCtx.state !== 'closed') return this.outputAudioCtx;
    this.outputAudioCtx = this.options.audioContextFactory ? this.options.audioContextFactory() : createBrowserAudioContext();
    return this.outputAudioCtx;
  }

  private scheduleOutputAudioChunk(base64Pcm: string, sampleRate: number): void {
    const bytes = base64ToUint8Array(base64Pcm);
    if (bytes.byteLength < 2) return;
    const { samples } = decodePcm16OrWavToFloat32(bytes, sampleRate, false);
    if (samples.length === 0) return;

    const ctx = this.ensureOutputAudioContext();
    if (!ctx || ctx.state === 'closed') return;
    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') void ctx.resume().catch(() => undefined);
    if (ctx.state !== 'running') return;

    let source: AudioBufferSourceNode | null = null;
    const prevNext = this.nextPlayTime;
    try {
      const buffer = ctx.createBuffer(1, samples.length, sampleRate);
      buffer.copyToChannel(samples, 0);
      source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);

      const startAt = Math.max(ctx.currentTime + (this.activeOutputSources.size === 0 ? 0.06 : 0.015), this.nextPlayTime);
      this.nextPlayTime = startAt + buffer.duration;
      this.enterModelSpeechGate();
      this.activeOutputSources.add(source);
      if (this.pendingGraceful) {
        this.gracefulSpokeReply = true;
        this.gracefulIdleTimer = clearTimerRef(this.gracefulIdleTimer);
        this.gracefulPostAudioTimer = clearTimerRef(this.gracefulPostAudioTimer);
      }

      const bound = source;
      bound.onended = () => {
        try { bound.disconnect(); } catch { /* ignore */ }
        this.activeOutputSources.delete(bound);
        if (this.activeOutputSources.size > 0) return;
        this.nextPlayTime = 0;
        if (this.modelTurnComplete || (this.pendingGraceful && this.gracefulFinalizeOnDrain)) {
          this.releaseModelSpeechGate(true);
          this.setModelSpeaking(false);
          if (this.pendingGraceful && this.gracefulFinalizeOnDrain) this.scheduleGracefulPostAudio();
        } else if (this.modelTurnDrainTimer === null) {
          this.modelTurnDrainTimer = globalThis.setTimeout(() => {
            this.modelTurnDrainTimer = null;
            if (this.activeOutputSources.size > 0) return;
            this.modelTurnComplete = true;
            this.releaseModelSpeechGate(true);
            this.setModelSpeaking(false);
            if (this.pendingGraceful && !this.gracefulWaitTool) {
              this.gracefulFinalizeOnDrain = true;
              this.scheduleGracefulPostAudio();
            }
          }, MODEL_TURN_DRAIN_MS);
        }
      };

      bound.start(startAt);
      if (this.activeOutputSources.size > 0) this.setModelSpeaking(true);
    } catch {
      if (source) {
        source.onended = null;
        try { source.disconnect(); } catch { /* ignore */ }
        this.activeOutputSources.delete(source);
      }
      this.nextPlayTime = prevNext;
      if (this.activeOutputSources.size === 0) {
        this.nextPlayTime = 0;
        this.setModelSpeaking(false);
      }
    }
  }

  private stopAllOutputAudio(): void {
    for (const src of this.activeOutputSources) {
      try { src.onended = null; src.stop(); } catch { /* ignore */ }
      try { src.disconnect(); } catch { /* ignore */ }
    }
    this.activeOutputSources.clear();
    this.nextPlayTime = 0;
    this.modelTurnComplete = true;
    this.releaseModelSpeechGate(false);
    this.setModelSpeaking(false);
  }

  private closeOutputAudioContext(): void {
    const ctx = this.outputAudioCtx;
    this.outputAudioCtx = null;
    if (ctx && ctx.state !== 'closed' && typeof ctx.close === 'function') void ctx.close().catch(() => undefined);
  }

  private failMic(error: Error, epoch: number): void {
    if (this.manualDisconnect || this.epoch !== epoch) return;
    this.epoch += 1;
    this.setupComplete = false;
    this.reconnectTimer = clearTimerRef(this.reconnectTimer);
    this.setupTimer = clearTimerRef(this.setupTimer);
    this.closeSocket();
    this.stopAllOutputAudio();
    this.teardownMicCapture();
    this.setState('error');
    this.options.onError?.(error);
  }

  private async ensureMicCaptureStarted(epoch: number): Promise<void> {
    if (this.manualDisconnect || this.epoch !== epoch) return;
    if (this.micStream) {
      this.syncWorkletGate();
      if (!this.pendingGraceful && this.isConnected()) this.options.onMicReady?.();
      return;
    }
    if (this.micStarting) return this.micStarting;
    if (typeof navigator === 'undefined' || typeof navigator.mediaDevices?.getUserMedia !== 'function') {
      this.failMic(new Error('Microphone capture is unavailable on this device.'), epoch);
      return;
    }
    const p = this.startMicCapture(epoch).finally(() => {
      if (this.micStarting === p) this.micStarting = null;
    });
    this.micStarting = p;
    await p;
    if (!this.manualDisconnect && !this.pendingGraceful && this.epoch === epoch && this.isConnected() && this.micStream) {
      this.options.onMicReady?.();
    }
  }

  private async startMicCapture(epoch: number): Promise<void> {
    this.releaseCaptureSession ??= acquireCaptureAudioSession();
    await refreshExternalAudioMirrorState();
    if (this.manualDisconnect || this.epoch !== epoch) return;

    const bypassComm = isExternalAudioMirrorActive();
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: !bypassComm,
          noiseSuppression: !bypassComm,
          autoGainControl: !bypassComm,
          channelCount: 1,
          sampleRate: { ideal: GEMINI_LIVE_CONSTANTS.INPUT_SAMPLE_RATE_HZ },
        },
      });
    } catch (primaryErr) {
      const name = primaryErr instanceof Error ? primaryErr.name : '';
      if (!['OverconstrainedError', 'NotFoundError', 'NotReadableError', 'AbortError'].includes(name)) {
        this.failMic(primaryErr instanceof Error ? primaryErr : new Error('Microphone permission denied'), epoch);
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: bypassComm ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false } : true,
        });
      } catch (fallbackErr) {
        this.failMic(fallbackErr instanceof Error ? fallbackErr : new Error('Microphone capture failed'), epoch);
        return;
      }
    }

    if (this.manualDisconnect || this.epoch !== epoch) {
      for (const track of stream.getTracks()) track.stop();
      return;
    }

    this.micStream = stream;
    this.micForExternalMirror = bypassComm;
    this.primeOutputAudio();

    const ctx = this.options.audioContextFactory
      ? this.options.audioContextFactory()
      : createBrowserAudioContext(GEMINI_LIVE_CONSTANTS.INPUT_SAMPLE_RATE_HZ);
    if (!ctx) return;
    this.inputAudioCtx = ctx;
    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') await ctx.resume().catch(() => undefined);
    if (this.manualDisconnect || this.inputAudioCtx !== ctx) return;

    const source = ctx.createMediaStreamSource(stream);
    this.micSource = source;

    if (typeof ctx.audioWorklet?.addModule === 'function' && typeof AudioWorkletNode !== 'undefined') {
      try {
        await ctx.audioWorklet.addModule(LIVE_WORKLET_URL);
        if (this.manualDisconnect || this.inputAudioCtx !== ctx) return;
        const worklet = new AudioWorkletNode(ctx, LIVE_WORKLET_NAME, { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 1 });
        worklet.port.onmessage = (ev: MessageEvent<{ pcm16?: ArrayBuffer | Int16Array }>) => {
          const payload = ev.data?.pcm16;
          if (payload instanceof ArrayBuffer) this.forwardMicPcm16(new Uint8Array(payload));
          else if (payload && ArrayBuffer.isView(payload)) {
            this.forwardMicPcm16(new Uint8Array(payload.buffer, payload.byteOffset, payload.byteLength));
          }
        };
        source.connect(worklet);
        this.micWorklet = worklet;
        this.syncWorkletGate();
        return;
      } catch {
        // Fall through to ScriptProcessor fallback.
      }
    }

    if (this.manualDisconnect || this.inputAudioCtx !== ctx || typeof ctx.createScriptProcessor !== 'function') return;
    const processor = ctx.createScriptProcessor(2048, 1, 1);
    const silentGain = ctx.createGain();
    silentGain.gain.value = 0;
    const resampler = new MicPcmResampler(ctx.sampleRate, GEMINI_LIVE_CONSTANTS.INPUT_SAMPLE_RATE_HZ, FALLBACK_CHUNK_SAMPLES);
    let wasGated = false;
    processor.onaudioprocess = (ev: AudioProcessingEvent) => {
      if (this.manualDisconnect || this.isMicGated()) {
        if (!wasGated) { resampler.reset(false); wasGated = true; }
        return;
      }
      if (wasGated) { wasGated = false; resampler.armUnmuteFade(); }
      const channels = Array.from({ length: ev.inputBuffer.numberOfChannels }, (_, c) => ev.inputBuffer.getChannelData(c));
      resampler.pushChannels(channels, (ready) => {
        this.forwardMicPcm16(new Uint8Array(ready.buffer, ready.byteOffset, ready.byteLength));
      });
    };
    source.connect(processor);
    processor.connect(silentGain);
    silentGain.connect(ctx.destination);
    this.micScriptProcessor = processor;
    this.micSilentGain = silentGain;
  }

  private forwardMicPcm16(bytes: Uint8Array): void {
    if (this.manualDisconnect || !this.setupComplete || this.ws?.readyState !== WS_OPEN || this.isMicGated() || bytes.byteLength === 0) {
      return;
    }
    try {
      this.ws.send(JSON.stringify({ realtimeInput: { audio: { data: bytesToBase64(bytes), mimeType: 'audio/pcm;rate=16000' } } }));
    } catch {
      // Socket close handler manages reconnect.
    }
  }

  private teardownMicCapture(): void {
    if (this.micWorklet) {
      try {
        this.micWorklet.port.onmessage = null;
        this.micWorklet.port.postMessage({ type: 'stop' });
        this.micWorklet.disconnect();
      } catch { /* ignore */ }
      this.micWorklet = null;
    }
    if (this.micScriptProcessor) {
      try { this.micScriptProcessor.onaudioprocess = null; this.micScriptProcessor.disconnect(); } catch { /* ignore */ }
      this.micScriptProcessor = null;
    }
    for (const node of [this.micSilentGain, this.micSource]) {
      if (node) try { node.disconnect(); } catch { /* ignore */ }
    }
    this.micSilentGain = null;
    this.micSource = null;
    if (this.micStream) {
      for (const track of this.micStream.getTracks()) try { track.stop(); } catch { /* ignore */ }
      this.micStream = null;
    }
    const ctx = this.inputAudioCtx;
    this.inputAudioCtx = null;
    if (ctx && ctx.state !== 'closed' && typeof ctx.close === 'function') void ctx.close().catch(() => undefined);
    const release = this.releaseCaptureSession;
    this.releaseCaptureSession = null;
    release?.();
  }
}
