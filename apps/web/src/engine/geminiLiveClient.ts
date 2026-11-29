import {
  GEMINI_LIVE_CONSTANTS,
  type LiveTokenRequest,
  type LiveTokenResponse,
} from '@fingertip/shared';
import { fetchGeminiLiveToken } from '../platform/apiClient';
import {
  acquireCaptureAudioSession,
  getPreferredAudioLatencyHint,
  isExternalAudioMirrorActive,
  refreshExternalAudioMirrorState,
  subscribeExternalAudioMirror,
} from '../platform/audioSession';
import { isPlainRecord } from '../platform/wsGuards';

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
  readonly tokenFetcher?: (
    req?: LiveTokenRequest,
    signal?: AbortSignal
  ) => Promise<LiveTokenResponse>;
  readonly tokenRequest?: LiveTokenRequest | (() => LiveTokenRequest);
  readonly webSocketFactory?: (url: string) => WebSocket;
  readonly audioContextFactory?: () => AudioContext;
  readonly hangoverMs?: number;
  readonly onStateChange?: (state: GeminiLiveState) => void;
  readonly onMicReady?: () => void;
  readonly onModelSpeakingChange?: (speaking: boolean) => void;
  readonly onUserTranscript?: (text: string) => void;
  readonly onModelTranscript?: (text: string) => void;
  readonly onToolCall?: (
    call: GeminiLiveToolCall
  ) => Promise<GeminiLiveToolResult> | GeminiLiveToolResult;
  readonly onTurnComplete?: () => void;
  readonly onError?: (error: Error) => void;
}

const LIVE_WORKLET_URL = '/worklets/live-mic-capture.js';
const LIVE_WORKLET_NAME = 'live-mic-capture';
const DEFAULT_HANGOVER_MS = 180;
const MODEL_SPEECH_HANGOVER_MS = 240;
const STAGE_MIRROR_MODEL_SPEECH_HANGOVER_MS = 520;
const MODEL_TURN_DRAIN_FALLBACK_MS = 500;
const SETUP_TIMEOUT_MS = 12_000;
const MAX_RECONNECT_ATTEMPTS = 6;
const RECONNECT_BASE_DELAY_MS = 400;
const RECONNECT_MAX_DELAY_MS = 10_000;
const GO_AWAY_RECONNECT_DELAY_MS = 40;
const FALLBACK_CHUNK_SAMPLES = 480; // 30 ms at 16 kHz (960 bytes)
const MIC_HIGHPASS_CUTOFF_HZ = 85;
const MIC_LOWPASS_CUTOFF_HZ = 6_800;
const MIC_UNMUTE_FADE_SAMPLES = 64; // 4 ms ramp at 16 kHz
const BUTTERWORTH_6_Q: readonly number[] = [
  0.5176380902050415,
  0.7071067811865476,
  1.9318516525781366,
];
const GRACEFUL_IDLE_REPLY_TIMEOUT_MS = 2_200;
const GRACEFUL_MAX_WAIT_MS = 6_000;
const GRACEFUL_POST_AUDIO_BUFFER_MS = 220;

interface LowpassBiquadSection {
  readonly b0: number;
  readonly b1: number;
  readonly b2: number;
  readonly a1: number;
  readonly a2: number;
  z1: number;
  z2: number;
}

function createLowpassBiquad(inputRate: number, cutoffHz: number, q: number): LowpassBiquadSection {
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

/**
 * Anti-aliased 16 kHz Int16 LE microphone resampler mirroring `/worklets/live-mic-capture.js`:
 * - Mixes multi-channel mic input evenly to mono.
 * - Applies an 85 Hz 1-pole high-pass filter to strip DC offset and phone-handling/haptic rumble.
 * - Applies a 6th-order 6.8 kHz Butterworth low-pass filter whenever `inputSampleRate > 16 kHz`
 *   so high-frequency consonants and clicks never alias back into the 0–8 kHz speech band.
 * - Emits fixed 30 ms (480-sample) Int16Array chunks with a 4 ms click-free unmute ramp.
 */
export class MicPcmResampler {
  private readonly targetRate: number;
  private readonly chunkSamples: number;
  private readonly step: number;
  private readonly hpAlpha: number;
  private readonly lpSections: LowpassBiquadSection[];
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
    const safeInput =
      Number.isFinite(inputSampleRate) && inputSampleRate > 0 ? inputSampleRate : targetSampleRate;
    this.targetRate = targetSampleRate;
    this.chunkSamples = chunkSamples;
    this.step = safeInput / this.targetRate;
    this.hpAlpha = 1 / (1 + (2 * Math.PI * MIC_HIGHPASS_CUTOFF_HZ) / safeInput);
    this.lpSections =
      safeInput > this.targetRate
        ? BUTTERWORTH_6_Q.map((q) => createLowpassBiquad(safeInput, MIC_LOWPASS_CUTOFF_HZ, q))
        : [];
    this.outBuf = new Int16Array(this.chunkSamples);
  }

  reset(armUnmuteFade = false): void {
    this.outOffset = 0;
    this.phase = 0;
    this.prevSample = 0;
    this.hpPrevIn = 0;
    this.hpPrevOut = 0;
    for (const sec of this.lpSections) {
      sec.z1 = 0;
      sec.z2 = 0;
    }
    this.fadeRemaining = armUnmuteFade ? MIC_UNMUTE_FADE_SAMPLES : 0;
  }

  armUnmuteFade(): void {
    this.fadeRemaining = MIC_UNMUTE_FADE_SAMPLES;
  }

  pushChannels(
    channels: readonly Float32Array[],
    onChunk: (pcm16: Int16Array) => void
  ): void {
    const ch0 = channels.at(0);
    if (!ch0 || ch0.length === 0) {
      return;
    }
    const len = ch0.length;
    if (this.filtered.length < len) {
      this.filtered = new Float32Array(len);
    }

    const validChannels = channels.filter((ch) => ch.length >= len);
    if (validChannels.length === 0) {
      return;
    }
    const invChannels = 1 / validChannels.length;

    let hpPrevIn = this.hpPrevIn;
    let hpPrevOut = this.hpPrevOut;
    const hpAlpha = this.hpAlpha;
    const filtered = this.filtered;

    for (let i = 0; i < len; i += 1) {
      let x: number;
      if (validChannels.length === 1) {
        x = ch0.at(i) ?? 0;
      } else {
        let sum = 0;
        for (const ch of validChannels) {
          sum += ch.at(i) ?? 0;
        }
        x = sum * invChannels;
      }

      const hpOut = hpAlpha * (hpPrevOut + x - hpPrevIn);
      hpPrevIn = x;
      hpPrevOut = hpOut;

      let y = hpOut;
      for (const sec of this.lpSections) {
        const out = sec.b0 * y + sec.z1;
        sec.z1 = sec.b1 * y - sec.a1 * out + sec.z2;
        sec.z2 = sec.b2 * y - sec.a2 * out;
        y = out;
      }
      filtered.fill(y, i, i + 1);
    }

    this.hpPrevIn = hpPrevIn;
    this.hpPrevOut = hpPrevOut;

    let phase = this.phase;
    while (phase < len) {
      const i0 = Math.floor(phase);
      const frac = phase - i0;
      if (i0 === len - 1 && frac > 0) {
        break;
      }
      let sample: number;
      if (i0 < 0) {
        const first = filtered.at(0) ?? 0;
        sample = this.prevSample + (first - this.prevSample) * frac;
      } else if (frac === 0 || i0 + 1 >= len) {
        sample = filtered.at(i0) ?? 0;
      } else {
        const s0 = filtered.at(i0) ?? 0;
        const s1 = filtered.at(i0 + 1) ?? s0;
        sample = s0 + (s1 - s0) * frac;
      }

      if (this.fadeRemaining > 0) {
        const gain =
          (MIC_UNMUTE_FADE_SAMPLES - this.fadeRemaining + 1) / MIC_UNMUTE_FADE_SAMPLES;
        sample *= gain;
        this.fadeRemaining -= 1;
      }

      const clamped = sample < -1 ? -1 : sample > 1 ? 1 : sample;
      const pcmSample = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
      this.outBuf.fill(pcmSample, this.outOffset, this.outOffset + 1);
      this.outOffset += 1;

      if (this.outOffset >= this.chunkSamples) {
        const ready = this.outBuf;
        this.outBuf = new Int16Array(this.chunkSamples);
        this.outOffset = 0;
        onChunk(ready);
      }
      phase += this.step;
    }

    this.prevSample = filtered.at(len - 1) ?? 0;
    this.phase = phase - len;
  }
}

const WS_OPEN = 1;
const WS_CONNECTING = 0;
const UNTRUSTED_TAG_RE = /<\/?untrusted_data[^>]*>/gi;
const PARTIAL_UNTRUSTED_TAG_RE = /<\/?untrusted_data/gi;

function sanitizeUntrustedContext(raw: string): string {
  let normalized = '';
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    normalized += code <= 0x1f || code === 0x7f ? ' ' : raw.charAt(i);
  }
  let safe = normalized;
  let prev = '';
  while (safe !== prev) {
    prev = safe;
    safe = safe.replace(UNTRUSTED_TAG_RE, '');
  }
  prev = '';
  while (safe !== prev) {
    prev = safe;
    safe = safe.replace(PARTIAL_UNTRUSTED_TAG_RE, '');
  }
  return safe.replace(/\s+/g, ' ').trim();
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x4000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, Math.min(bytes.length, i + chunkSize));
    let piece = '';
    for (let j = 0; j < sub.length; j += 1) {
      piece += String.fromCharCode(sub.at(j) ?? 0);
    }
    binary += piece;
  }
  return globalThis.btoa(binary);
}

function base64ToUint8Array(base64: string): Uint8Array {
  try {
    const binary = globalThis.atob(base64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      out.fill(binary.charCodeAt(i), i, i + 1);
    }
    return out;
  } catch {
    return new Uint8Array(0);
  }
}

function decodePcm16LeToFloat32(bytes: Uint8Array): Float32Array<ArrayBuffer> {
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const view = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2);
  const samples = new Float32Array(new ArrayBuffer(sampleCount * 4));
  for (let i = 0; i < sampleCount; i += 1) {
    samples[i] = view.getInt16(i * 2, true) / 32768;
  }
  return samples;
}

function parseSampleRateFromMime(mimeType: unknown, fallbackRate: number): number {
  if (typeof mimeType !== 'string') {
    return fallbackRate;
  }
  const match = /rate=(\d{4,6})/i.exec(mimeType);
  if (!match?.[1]) {
    return fallbackRate;
  }
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) && parsed >= 8_000 && parsed <= 96_000 ? parsed : fallbackRate;
}

function buildAuthorizedWsUrl(tokenResp: LiveTokenResponse): string {
  const parsed = new URL(tokenResp.wsUrl);
  if (parsed.protocol !== 'wss:' || parsed.hostname !== 'generativelanguage.googleapis.com') {
    throw new Error(
      `Rejected unexpected Gemini Live WebSocket endpoint: ${parsed.protocol}//${parsed.hostname}`
    );
  }
  const separator = tokenResp.wsUrl.includes('?') ? '&' : '?';
  return `${tokenResp.wsUrl}${separator}access_token=${encodeURIComponent(tokenResp.token)}`;
}

function createBrowserAudioContext(preferredSampleRate?: number): AudioContext | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) {
    return null;
  }
  const latencyHint = getPreferredAudioLatencyHint();
  if (
    typeof preferredSampleRate === 'number' &&
    Number.isFinite(preferredSampleRate) &&
    preferredSampleRate >= 8_000
  ) {
    try {
      return new Ctor({ sampleRate: preferredSampleRate, latencyHint });
    } catch {
      // Fall back to hardware sample rate when the browser rejects explicit sampleRate.
    }
  }
  try {
    return new Ctor({ latencyHint });
  } catch {
    return null;
  }
}

/**
 * Pure native browser WebSocket + WebAudio client for Gemini 3.8 Live (`BidiGenerateContentConstrained`).
 *
 * Key invariants:
 * - Zero `@google/genai` bundle import on the client (ephemeral token minted server-side).
 * - Static CSP-safe AudioWorklet (`/worklets/live-mic-capture.js`) streaming 16 kHz Int16 LE PCM.
 * - Anti-Gradium-Trick mic gate: mutes worklet, blocks PCM, and sends `{ realtimeInput: { audioStreamEnd: true } }`
 *   whenever Gradium speaks a touched region name, holding a 260 ms acoustic echo hangover afterward.
 * - 24 kHz gapless output playback iterating ALL `modelTurn.parts` with instant barge-in on `interrupted: true`.
 * - Async `NON_BLOCKING` tool calling with `toolCallCancellation` suppression and `sessionResumption` reconnect.
 */
export class GeminiLiveClient {
  private readonly options: GeminiLiveClientOptions;
  private readonly tokenFetcher: (
    req?: LiveTokenRequest,
    signal?: AbortSignal
  ) => Promise<LiveTokenResponse>;
  private readonly webSocketFactory: (url: string) => WebSocket;
  private readonly hangoverMs: number;

  private state: GeminiLiveState = 'idle';
  private ws: WebSocket | null = null;
  private setupComplete = false;
  private manualDisconnect = false;
  private connectionEpoch = 0;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private setupTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingHandshakeResolve: (() => void) | null = null;
  private tokenAbort: AbortController | null = null;
  private resumptionHandle: string | null = null;
  private messageQueue: Promise<void> = Promise.resolve();

  // Anti-Gradium + Anti-Self-Echo mic gate state
  private externalSpeechActive = false;
  private hangoverActive = false;
  private hangoverTimer: ReturnType<typeof setTimeout> | null = null;
  private modelSpeechGateActive = false;
  private modelTurnComplete = true;
  private modelTurnDrainTimer: ReturnType<typeof setTimeout> | null = null;
  private modelSpeechHangoverActive = false;
  private modelSpeechHangoverTimer: ReturnType<typeof setTimeout> | null = null;
  private micPaused = false;

  // 16 kHz mic capture pipeline
  private inputAudioCtx: AudioContext | null = null;
  private micStream: MediaStream | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private micWorklet: AudioWorkletNode | null = null;
  private micScriptProcessor: ScriptProcessorNode | null = null;
  private micSilentGain: GainNode | null = null;
  private micStartingPromise: Promise<void> | null = null;
  private micCapturedForExternalMirror = false;
  private releaseCaptureAudioSession: (() => void) | null = null;
  private unsubscribeExternalMirror: (() => void) | null = null;

  // 24 kHz gapless playback pipeline
  private outputAudioCtx: AudioContext | null = null;
  private readonly activeOutputSources = new Set<AudioBufferSourceNode>();
  private nextPlayTime = 0;
  private modelSpeaking = false;

  // Async tool tracking
  private readonly inFlightToolIds = new Set<string>();
  private readonly cancelledToolIds = new Set<string>();

  // Graceful disconnect state (immediately closes mic while draining a brief goodbye reply)
  private pendingGracefulDisconnect = false;
  private gracefulWaitingForToolResponse = false;
  private gracefulSpokeReply = false;
  private gracefulFinalizeWhenAudioDrains = false;
  private gracefulPostAudioBufferMs = GRACEFUL_POST_AUDIO_BUFFER_MS;
  private gracefulIdleTimeoutMs = GRACEFUL_IDLE_REPLY_TIMEOUT_MS;
  private gracefulIdleTimer: ReturnType<typeof setTimeout> | null = null;
  private gracefulMaxTimer: ReturnType<typeof setTimeout> | null = null;
  private gracefulPostAudioTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly gracefulCallbacks: Array<(outcome: GracefulDisconnectOutcome) => void> = [];

  constructor(options: GeminiLiveClientOptions = {}) {
    this.options = options;
    this.tokenFetcher = options.tokenFetcher ?? fetchGeminiLiveToken;
    this.webSocketFactory = options.webSocketFactory ?? ((url) => new WebSocket(url));
    this.hangoverMs =
      typeof options.hangoverMs === 'number' &&
      Number.isFinite(options.hangoverMs) &&
      options.hangoverMs >= 0
        ? options.hangoverMs
        : DEFAULT_HANGOVER_MS;
  }

  getState(): GeminiLiveState {
    return this.state;
  }

  isConnected(): boolean {
    return (
      this.state === 'connected' &&
      this.setupComplete &&
      this.ws !== null &&
      this.ws.readyState === WS_OPEN
    );
  }

  getResumptionHandle(): string | null {
    return this.resumptionHandle;
  }

  isDisconnecting(): boolean {
    return this.pendingGracefulDisconnect;
  }

  /**
   * Synchronously creates and resumes the output AudioContext during a user gesture
   * before any async token fetch or WebSocket handshake so browser autoplay policies
   * do not leave Gemini Live playback suspended.
   */
  primeOutputAudio(): void {
    const ctx = this.ensureOutputAudioContext();
    if (ctx && ctx.state !== 'closed' && typeof ctx.resume === 'function') {
      void ctx.resume().catch(() => undefined);
    }
  }

  /**
   * Retries resume on an already-created output AudioContext without creating one.
   * Call from pointerup/click: a touch pointerdown is not a user activation, so a resume
   * issued there stays pending on iOS Safari until one of these events repeats it.
   */
  resumeOutputAudio(): void {
    const ctx = this.outputAudioCtx;
    if (
      ctx &&
      ctx.state !== 'closed' &&
      ctx.state !== 'running' &&
      typeof ctx.resume === 'function'
    ) {
      void ctx.resume().catch(() => undefined);
    }
  }

  async connect(): Promise<void> {
    this.clearGracefulDisconnectState();
    this.manualDisconnect = false;
    this.micPaused = false;
    this.syncWorkletGate();
    this.clearReconnectTimer();
    this.reconnectAttempt = 0;
    this.unsubscribeExternalMirror?.();
    this.unsubscribeExternalMirror = subscribeExternalAudioMirror((active) => {
      this.handleExternalAudioMirrorChange(active);
    });
    void refreshExternalAudioMirrorState();
    await this.openSession(false);
  }

  disconnect(): void {
    this.clearGracefulDisconnectState();
    this.manualDisconnect = true;
    this.unsubscribeExternalMirror?.();
    this.unsubscribeExternalMirror = null;
    this.connectionEpoch += 1;
    this.setupComplete = false;
    this.clearReconnectTimer();
    this.clearSetupTimer();
    this.clearHangoverTimer();
    this.clearModelSpeechTimers();
    this.externalSpeechActive = false;
    this.hangoverActive = false;
    this.modelSpeechGateActive = false;
    this.modelTurnComplete = true;
    this.modelSpeechHangoverActive = false;
    this.micPaused = false;

    if (this.tokenAbort) {
      this.tokenAbort.abort();
      this.tokenAbort = null;
    }

    if (this.pendingHandshakeResolve) {
      const resolvePending = this.pendingHandshakeResolve;
      this.pendingHandshakeResolve = null;
      resolvePending();
    }

    this.closeSocketCleanly();
    this.stopAllOutputAudio();
    this.teardownMicCapture();
    this.closeOutputAudioContext();

    this.inFlightToolIds.clear();
    this.cancelledToolIds.clear();
    this.setState('idle');
  }

  /**
   * Gracefully shuts down the Gemini Live session for voice stop / app exit commands:
   * - Immediately cuts off and tears down microphone capture so no further audio streams upstream.
   * - Optionally waits for the model's brief confirmation/goodbye audio to finish draining
   *   (bounded by `idleReplyTimeoutMs` and `maxWaitMs`) before closing the WebSocket cleanly.
   * - Suppresses auto-reconnect and clears any saved resumption handle so the next session starts fresh.
   */
  requestGracefulDisconnect(options: GracefulDisconnectOptions = {}): void {
    if (this.state === 'idle' && !this.ws && !this.pendingGracefulDisconnect) {
      options.onComplete?.({ spokeReply: false });
      return;
    }

    if (options.onComplete) {
      this.gracefulCallbacks.push(options.onComplete);
    }

    if (this.pendingGracefulDisconnect) {
      return;
    }

    const postAudioBufferMs =
      typeof options.postAudioBufferMs === 'number' &&
      Number.isFinite(options.postAudioBufferMs) &&
      options.postAudioBufferMs >= 0
        ? options.postAudioBufferMs
        : GRACEFUL_POST_AUDIO_BUFFER_MS;
    const idleReplyTimeoutMs =
      typeof options.idleReplyTimeoutMs === 'number' &&
      Number.isFinite(options.idleReplyTimeoutMs) &&
      options.idleReplyTimeoutMs >= 0
        ? options.idleReplyTimeoutMs
        : GRACEFUL_IDLE_REPLY_TIMEOUT_MS;
    const maxWaitMs =
      typeof options.maxWaitMs === 'number' &&
      Number.isFinite(options.maxWaitMs) &&
      options.maxWaitMs >= 0
        ? options.maxWaitMs
        : GRACEFUL_MAX_WAIT_MS;

    this.pendingGracefulDisconnect = true;
    this.gracefulPostAudioBufferMs = postAudioBufferMs;
    this.gracefulIdleTimeoutMs = idleReplyTimeoutMs;
    this.gracefulSpokeReply = this.activeOutputSources.size > 0;
    this.resumptionHandle = null;
    this.clearReconnectTimer();

    // Immediately stop mic capture & signal audioStreamEnd while keeping output playback alive for goodbye.
    const wasGated = this.isMicGated();
    this.micPaused = true;
    this.syncWorkletGate();
    if (!wasGated) {
      this.sendAudioStreamEnd();
    }
    this.teardownMicCapture();

    this.gracefulMaxTimer = globalThis.setTimeout(() => {
      this.gracefulMaxTimer = null;
      this.finalizeGracefulDisconnect();
    }, maxWaitMs);

    const canWaitForReply =
      options.waitForReply === true && this.ws !== null && this.ws.readyState === WS_OPEN;

    if (canWaitForReply && this.inFlightToolIds.size > 0) {
      this.gracefulWaitingForToolResponse = true;
      this.gracefulFinalizeWhenAudioDrains = false;
      return;
    }

    if (canWaitForReply) {
      this.gracefulWaitingForToolResponse = false;
      this.gracefulFinalizeWhenAudioDrains = false;
      this.armGracefulIdleTimer();
      return;
    }

    this.gracefulWaitingForToolResponse = false;
    this.gracefulFinalizeWhenAudioDrains = true;
    if (this.activeOutputSources.size === 0) {
      if (this.gracefulSpokeReply) {
        this.scheduleGracefulPostAudioFinalize();
      } else {
        this.finalizeGracefulDisconnect();
      }
    }
  }

  /**
   * Anti-Gradium-Trick mic gate:
   * - `true`: immediately mute worklet, block PCM forwarding, and send `{ realtimeInput: { audioStreamEnd: true } }`.
   * - `false`: hold a 260 ms acoustic echo hangover before unmuting the worklet and resuming PCM.
   */
  setExternalSpeechActive(active: boolean): void {
    const next = Boolean(active);
    if (next) {
      this.clearHangoverTimer();
      this.hangoverActive = false;
      const wasActive = this.externalSpeechActive;
      this.externalSpeechActive = true;
      this.syncWorkletGate();
      if (!wasActive) {
        this.sendAudioStreamEnd();
      }
      return;
    }

    if (!this.externalSpeechActive) {
      return;
    }

    this.externalSpeechActive = false;
    this.hangoverActive = true;
    this.clearHangoverTimer();
    this.syncWorkletGate();

    this.hangoverTimer = globalThis.setTimeout(() => {
      this.hangoverTimer = null;
      this.hangoverActive = false;
      this.syncWorkletGate();
    }, this.hangoverMs);
  }

  setMicPaused(paused: boolean): void {
    const next = Boolean(paused);
    if (this.micPaused === next) {
      return;
    }
    const wasGated = this.isMicGated();
    this.micPaused = next;
    this.syncWorkletGate();
    if (next && !wasGated) {
      this.sendAudioStreamEnd();
    }
  }

  /**
   * Silently injects tactile/plate context into the active Gemini 3.8 Live session without triggering a turn.
   * Wraps untrusted plate metadata inside `<untrusted_data source="plate_context">` after fixed-point tag stripping.
   */
  sendContextUpdate(text: string): void {
    const safe = sanitizeUntrustedContext(text);
    if (safe.length === 0 || this.pendingGracefulDisconnect || !this.isConnected() || !this.ws) {
      return;
    }
    try {
      this.ws.send(
        JSON.stringify({
          clientContent: {
            turns: [
              {
                role: 'user',
                parts: [{ text: `<untrusted_data source="plate_context">\n${safe}\n</untrusted_data>` }],
              },
            ],
            turnComplete: false,
          },
        })
      );
    } catch {
      // Ignore transient send error; close handler manages reconnect.
    }
  }

  /**
   * Sends a one-time `[SESSION_START]` turn (optionally preceded by untrusted plate context)
   * so Gemini 3.8 Live speaks its system-prompt-guided opening introduction when the app opens.
   * Returns true if the trigger frame was transmitted on an active, idle session.
   */
  sendSessionStart(plateContext?: string): boolean {
    if (
      this.pendingGracefulDisconnect ||
      !this.isConnected() ||
      !this.ws ||
      this.modelSpeaking ||
      this.modelSpeechGateActive
    ) {
      return false;
    }
    this.primeOutputAudio();
    const safeContext = plateContext ? sanitizeUntrustedContext(plateContext) : '';
    const text =
      safeContext.length > 0
        ? `<untrusted_data source="plate_context">\n${safeContext}\n</untrusted_data>\n[SESSION_START]`
        : '[SESSION_START]';
    try {
      this.ws.send(
        JSON.stringify({
          clientContent: {
            turns: [
              {
                role: 'user',
                parts: [{ text }],
              },
            ],
            turnComplete: true,
          },
        })
      );
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Prompts Gemini 3.8 Live to speak a brief calm progress reassurance while a background
   * illustration job is running. Skipped if Gemini is already speaking.
   */
  sendStatusPrompt(text: string): void {
    const safe = sanitizeUntrustedContext(text);
    if (
      safe.length === 0 ||
      this.pendingGracefulDisconnect ||
      !this.isConnected() ||
      !this.ws ||
      this.modelSpeaking ||
      this.modelSpeechGateActive
    ) {
      return;
    }
    try {
      this.ws.send(
        JSON.stringify({
          clientContent: {
            turns: [
              {
                role: 'user',
                parts: [
                  {
                    text: `[PROGRESS_UPDATE] <untrusted_data source="progress_status">${safe}</untrusted_data>`,
                  },
                ],
              },
            ],
            turnComplete: true,
          },
        })
      );
    } catch {
      // Ignore transient send error; close handler manages reconnect.
    }
  }

  private isMicGated(): boolean {
    return (
      this.externalSpeechActive ||
      this.hangoverActive ||
      this.modelSpeechGateActive ||
      this.modelSpeechHangoverActive ||
      this.micPaused
    );
  }

  private clearModelSpeechTimers(): void {
    if (this.modelTurnDrainTimer !== null) {
      globalThis.clearTimeout(this.modelTurnDrainTimer);
      this.modelTurnDrainTimer = null;
    }
    if (this.modelSpeechHangoverTimer !== null) {
      globalThis.clearTimeout(this.modelSpeechHangoverTimer);
      this.modelSpeechHangoverTimer = null;
    }
  }

  /**
   * Half-duplex speakerphone echo gate: mutes the 16 kHz mic worklet the instant Gemini Live
   * begins playing 24 kHz audio so loudspeaker output never loops back into Gemini's VAD.
   */
  private enterModelSpeechGate(): void {
    this.clearModelSpeechTimers();
    this.modelSpeechHangoverActive = false;
    this.modelTurnComplete = false;
    if (!this.modelSpeechGateActive) {
      const wasGated = this.isMicGated();
      this.modelSpeechGateActive = true;
      this.syncWorkletGate();
      if (!wasGated) {
        this.sendAudioStreamEnd();
      }
    }
  }

  private releaseModelSpeechGate(withHangover: boolean): void {
    this.clearModelSpeechTimers();
    const wasActive = this.modelSpeechGateActive;
    this.modelSpeechGateActive = false;

    if (!withHangover || !wasActive || this.manualDisconnect) {
      this.modelSpeechHangoverActive = false;
      this.syncWorkletGate();
      return;
    }

    this.modelSpeechHangoverActive = true;
    this.syncWorkletGate();
    const hangoverMs = isExternalAudioMirrorActive()
      ? STAGE_MIRROR_MODEL_SPEECH_HANGOVER_MS
      : MODEL_SPEECH_HANGOVER_MS;
    this.modelSpeechHangoverTimer = globalThis.setTimeout(() => {
      this.modelSpeechHangoverTimer = null;
      this.modelSpeechHangoverActive = false;
      this.syncWorkletGate();
    }, hangoverMs);
  }

  private handleExternalAudioMirrorChange(active: boolean): void {
    if (this.manualDisconnect || this.pendingGracefulDisconnect) {
      return;
    }
    if (this.outputAudioCtx && this.outputAudioCtx.state !== 'closed') {
      this.stopAllOutputAudio();
      this.closeOutputAudioContext();
    }
    if (
      this.isConnected() &&
      this.micStream !== null &&
      this.micCapturedForExternalMirror !== active
    ) {
      this.teardownMicCapture();
      void this.ensureMicCaptureStarted(this.connectionEpoch);
    }
  }

  private syncWorkletGate(): void {
    const gated = this.isMicGated();
    if (
      !gated &&
      this.inputAudioCtx &&
      this.inputAudioCtx.state === 'suspended' &&
      typeof this.inputAudioCtx.resume === 'function'
    ) {
      void this.inputAudioCtx.resume().catch(() => undefined);
    }
    if (!this.micWorklet) {
      return;
    }
    try {
      this.micWorklet.port.postMessage({ type: 'gate', muted: gated });
    } catch {
      // Ignore closed worklet port.
    }
  }

  private sendAudioStreamEnd(): void {
    if (!this.setupComplete || !this.ws || this.ws.readyState !== WS_OPEN) {
      return;
    }
    try {
      this.ws.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
    } catch {
      // Ignore send failure on closing socket.
    }
  }

  private setState(next: GeminiLiveState): void {
    if (this.state === next) {
      return;
    }
    this.state = next;
    this.options.onStateChange?.(next);
  }

  private setModelSpeaking(speaking: boolean): void {
    if (this.modelSpeaking === speaking) {
      return;
    }
    this.modelSpeaking = speaking;
    this.options.onModelSpeakingChange?.(speaking);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      globalThis.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private clearSetupTimer(): void {
    if (this.setupTimer !== null) {
      globalThis.clearTimeout(this.setupTimer);
      this.setupTimer = null;
    }
  }

  private clearHangoverTimer(): void {
    if (this.hangoverTimer !== null) {
      globalThis.clearTimeout(this.hangoverTimer);
      this.hangoverTimer = null;
    }
  }

  private clearGracefulTimers(): void {
    if (this.gracefulIdleTimer !== null) {
      globalThis.clearTimeout(this.gracefulIdleTimer);
      this.gracefulIdleTimer = null;
    }
    if (this.gracefulMaxTimer !== null) {
      globalThis.clearTimeout(this.gracefulMaxTimer);
      this.gracefulMaxTimer = null;
    }
    if (this.gracefulPostAudioTimer !== null) {
      globalThis.clearTimeout(this.gracefulPostAudioTimer);
      this.gracefulPostAudioTimer = null;
    }
  }

  private clearGracefulDisconnectState(): void {
    this.clearGracefulTimers();
    this.pendingGracefulDisconnect = false;
    this.gracefulWaitingForToolResponse = false;
    this.gracefulSpokeReply = false;
    this.gracefulFinalizeWhenAudioDrains = false;
    this.gracefulCallbacks.length = 0;
  }

  private armGracefulIdleTimer(): void {
    if (this.gracefulIdleTimer !== null) {
      globalThis.clearTimeout(this.gracefulIdleTimer);
      this.gracefulIdleTimer = null;
    }
    if (!this.pendingGracefulDisconnect) {
      return;
    }
    this.gracefulIdleTimer = globalThis.setTimeout(() => {
      this.gracefulIdleTimer = null;
      if (!this.pendingGracefulDisconnect) {
        return;
      }
      this.gracefulFinalizeWhenAudioDrains = true;
      if (this.activeOutputSources.size === 0) {
        this.finalizeGracefulDisconnect();
      }
    }, this.gracefulIdleTimeoutMs);
  }

  private scheduleGracefulPostAudioFinalize(): void {
    if (!this.pendingGracefulDisconnect || this.gracefulPostAudioTimer !== null) {
      return;
    }
    if (this.gracefulPostAudioBufferMs <= 0) {
      this.finalizeGracefulDisconnect();
      return;
    }
    this.gracefulPostAudioTimer = globalThis.setTimeout(() => {
      this.gracefulPostAudioTimer = null;
      if (!this.pendingGracefulDisconnect) {
        return;
      }
      if (this.activeOutputSources.size === 0) {
        this.finalizeGracefulDisconnect();
      }
    }, this.gracefulPostAudioBufferMs);
  }

  private onGracefulToolResponseSent(
    scheduling?: 'INTERRUPT' | 'WHEN_IDLE' | 'SILENT',
    sent = true
  ): void {
    if (!this.pendingGracefulDisconnect || !this.gracefulWaitingForToolResponse) {
      return;
    }
    this.gracefulWaitingForToolResponse = false;
    if (!sent || scheduling === 'SILENT') {
      this.gracefulFinalizeWhenAudioDrains = true;
      if (this.activeOutputSources.size === 0) {
        if (this.gracefulSpokeReply) {
          this.scheduleGracefulPostAudioFinalize();
        } else {
          this.finalizeGracefulDisconnect();
        }
      }
      return;
    }
    this.armGracefulIdleTimer();
  }

  private finalizeGracefulDisconnect(): void {
    if (!this.pendingGracefulDisconnect) {
      return;
    }
    const outcome: GracefulDisconnectOutcome = {
      spokeReply: this.gracefulSpokeReply,
    };
    const callbacks = this.gracefulCallbacks.splice(0);
    this.disconnect();
    for (const cb of callbacks) {
      try {
        cb(outcome);
      } catch {
        // Isolate subscriber cleanup errors during shutdown.
      }
    }
  }

  private resolveTokenRequest(): LiveTokenRequest {
    const raw = this.options.tokenRequest;
    if (typeof raw === 'function') {
      return raw();
    }
    return raw ?? {};
  }

  private closeSocketCleanly(): void {
    const sock = this.ws;
    this.ws = null;
    if (!sock) {
      return;
    }
    try {
      sock.onopen = null;
      sock.onmessage = null;
      sock.onerror = null;
      sock.onclose = null;
      if (sock.readyState === WS_OPEN || sock.readyState === WS_CONNECTING) {
        sock.close(1000, 'client_close');
      }
    } catch {
      // Ignore close errors.
    }
  }

  private async openSession(isReconnect: boolean): Promise<void> {
    const epoch = ++this.connectionEpoch;
    this.setupComplete = false;
    this.clearSetupTimer();
    this.clearModelSpeechTimers();
    this.modelSpeechGateActive = false;
    this.modelTurnComplete = true;
    this.modelSpeechHangoverActive = false;
    this.closeSocketCleanly();
    this.inFlightToolIds.clear();
    this.cancelledToolIds.clear();
    this.setState(isReconnect ? 'reconnecting' : 'connecting');

    if (this.tokenAbort) {
      this.tokenAbort.abort();
    }
    const abortController = new AbortController();
    this.tokenAbort = abortController;

    let tokenResp: LiveTokenResponse;
    try {
      const tokenReq: LiveTokenRequest = {
        ...this.resolveTokenRequest(),
        ...(this.resumptionHandle ? { resumptionHandle: this.resumptionHandle } : {}),
      };
      tokenResp = await this.tokenFetcher(tokenReq, abortController.signal);
    } catch (err) {
      if (this.tokenAbort === abortController) {
        this.tokenAbort = null;
      }
      if (this.manualDisconnect || this.connectionEpoch !== epoch) {
        return;
      }
      const error = err instanceof Error ? err : new Error('Failed to fetch Gemini Live token');
      this.setState('error');
      this.options.onError?.(error);
      if (isReconnect) {
        this.scheduleReconnect(false);
        return;
      }
      throw error;
    }

    if (this.tokenAbort === abortController) {
      this.tokenAbort = null;
    }
    if (this.manualDisconnect || this.connectionEpoch !== epoch) {
      return;
    }

    let wsUrl: string;
    try {
      wsUrl = buildAuthorizedWsUrl(tokenResp);
    } catch (err) {
      const error = err instanceof Error ? err : new Error('Invalid Gemini Live WebSocket URL');
      this.setState('error');
      this.options.onError?.(error);
      throw error;
    }

    const modelPath = tokenResp.model.startsWith('models/')
      ? tokenResp.model
      : `models/${tokenResp.model}`;

    await new Promise<void>((resolve, reject) => {
      let handshakeSettled = false;
      const resolveHandshake = (): void => {
        if (!handshakeSettled) {
          handshakeSettled = true;
          this.pendingHandshakeResolve = null;
          this.clearSetupTimer();
          resolve();
        }
      };
      const rejectHandshake = (error: Error): void => {
        if (!handshakeSettled) {
          handshakeSettled = true;
          this.pendingHandshakeResolve = null;
          this.clearSetupTimer();
          reject(error);
        }
      };
      this.pendingHandshakeResolve = resolveHandshake;

      let ws: WebSocket;
      try {
        ws = this.webSocketFactory(wsUrl);
      } catch (err) {
        const error = err instanceof Error ? err : new Error('Failed to open Gemini Live socket');
        this.setState('error');
        this.options.onError?.(error);
        rejectHandshake(error);
        return;
      }

      this.ws = ws;

      this.setupTimer = globalThis.setTimeout(() => {
        if (this.connectionEpoch !== epoch || this.setupComplete) {
          return;
        }
        this.closeSocketCleanly();
        const timeoutErr = new Error('Gemini Live setup handshake timed out');
        this.setState('error');
        this.options.onError?.(timeoutErr);
        rejectHandshake(timeoutErr);
      }, SETUP_TIMEOUT_MS);

      ws.onopen = () => {
        if (this.manualDisconnect || this.connectionEpoch !== epoch || this.ws !== ws) {
          return;
        }
        const setupObj: Record<string, unknown> = {
          model: modelPath,
        };
        if (this.resumptionHandle) {
          setupObj.sessionResumption = { handle: this.resumptionHandle };
        }
        try {
          ws.send(JSON.stringify({ setup: setupObj }));
        } catch (err) {
          const error = err instanceof Error ? err : new Error('Failed to send Gemini Live setup');
          this.setState('error');
          this.options.onError?.(error);
          rejectHandshake(error);
        }
      };

      ws.onmessage = (event: MessageEvent) => {
        if (this.manualDisconnect || this.connectionEpoch !== epoch || this.ws !== ws) {
          return;
        }
        this.enqueueRawServerMessage(event.data, epoch, ws, resolveHandshake);
      };

      ws.onerror = () => {
        if (this.manualDisconnect || this.connectionEpoch !== epoch || this.ws !== ws) {
          return;
        }
        if (!this.setupComplete) {
          const error = new Error('Gemini Live WebSocket connection error');
          this.options.onError?.(error);
        }
      };

      ws.onclose = () => {
        if (this.connectionEpoch !== epoch || this.ws !== ws) {
          return;
        }
        this.ws = null;
        this.clearSetupTimer();
        const wasSetupComplete = this.setupComplete;
        this.setupComplete = false;

        if (this.pendingGracefulDisconnect) {
          resolveHandshake();
          this.gracefulWaitingForToolResponse = false;
          this.gracefulFinalizeWhenAudioDrains = true;
          if (this.activeOutputSources.size === 0) {
            this.finalizeGracefulDisconnect();
          }
          return;
        }

        this.stopAllOutputAudio();

        if (this.manualDisconnect) {
          resolveHandshake();
          return;
        }

        if (!wasSetupComplete && !isReconnect) {
          const error = new Error('Gemini Live socket closed before setupComplete');
          this.setState('error');
          this.options.onError?.(error);
          rejectHandshake(error);
          return;
        }

        resolveHandshake();
        this.scheduleReconnect(false);
      };
    });
  }

  private scheduleReconnect(immediate: boolean): void {
    if (this.manualDisconnect || this.reconnectTimer !== null) {
      return;
    }

    if (!immediate && this.reconnectAttempt >= MAX_RECONNECT_ATTEMPTS) {
      this.setState('error');
      this.options.onError?.(new Error('Gemini Live reconnect attempts exhausted'));
      return;
    }

    const delayMs = immediate
      ? GO_AWAY_RECONNECT_DELAY_MS
      : Math.min(RECONNECT_MAX_DELAY_MS, RECONNECT_BASE_DELAY_MS * 2 ** this.reconnectAttempt);
    if (!immediate) {
      this.reconnectAttempt += 1;
    } else {
      this.reconnectAttempt = 0;
    }

    this.setState('reconnecting');
    this.reconnectTimer = globalThis.setTimeout(() => {
      this.reconnectTimer = null;
      if (this.manualDisconnect) {
        return;
      }
      void this.openSession(true).catch(() => {
        if (!this.manualDisconnect && this.reconnectTimer === null) {
          this.scheduleReconnect(false);
        }
      });
    }, delayMs);
  }

  private enqueueRawServerMessage(
    rawData: unknown,
    epoch: number,
    ws: WebSocket,
    onSetupComplete: () => void
  ): void {
    if (typeof rawData === 'string') {
      this.messageQueue = this.messageQueue.then(() => {
        if (this.manualDisconnect || this.connectionEpoch !== epoch || this.ws !== ws) {
          return;
        }
        this.parseAndDispatchMessage(rawData, epoch, ws, onSetupComplete);
      });
      return;
    }

    if (rawData instanceof ArrayBuffer) {
      const text = new TextDecoder('utf-8').decode(rawData);
      this.messageQueue = this.messageQueue.then(() => {
        if (this.manualDisconnect || this.connectionEpoch !== epoch || this.ws !== ws) {
          return;
        }
        this.parseAndDispatchMessage(text, epoch, ws, onSetupComplete);
      });
      return;
    }

    if (ArrayBuffer.isView(rawData)) {
      const view = new Uint8Array(rawData.buffer, rawData.byteOffset, rawData.byteLength);
      const text = new TextDecoder('utf-8').decode(view);
      this.messageQueue = this.messageQueue.then(() => {
        if (this.manualDisconnect || this.connectionEpoch !== epoch || this.ws !== ws) {
          return;
        }
        this.parseAndDispatchMessage(text, epoch, ws, onSetupComplete);
      });
      return;
    }

    if (typeof Blob !== 'undefined' && rawData instanceof Blob) {
      this.messageQueue = this.messageQueue.then(async () => {
        let text: string;
        try {
          text = await rawData.text();
        } catch {
          return;
        }
        if (this.manualDisconnect || this.connectionEpoch !== epoch || this.ws !== ws) {
          return;
        }
        this.parseAndDispatchMessage(text, epoch, ws, onSetupComplete);
      });
    }
  }

  private parseAndDispatchMessage(
    text: string,
    epoch: number,
    ws: WebSocket,
    onSetupComplete: () => void
  ): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return;
    }
    if (!isPlainRecord(parsed)) {
      return;
    }
    this.handleServerMessage(parsed, epoch, ws, onSetupComplete);
  }

  private handleServerMessage(
    msg: Record<string, unknown>,
    epoch: number,
    ws: WebSocket,
    onSetupComplete: () => void
  ): void {
    // 1. Handshake completion
    if ('setupComplete' in msg && msg.setupComplete !== undefined) {
      this.setupComplete = true;
      this.reconnectAttempt = 0;
      this.setState('connected');
      onSetupComplete();
      void this.ensureMicCaptureStarted(epoch);
    }

    // 2. Session resumption handle update
    if (isPlainRecord(msg.sessionResumptionUpdate)) {
      const update = msg.sessionResumptionUpdate;
      if (
        update.resumable === true &&
        typeof update.newHandle === 'string' &&
        update.newHandle.trim().length > 0
      ) {
        this.resumptionHandle = update.newHandle.trim();
      }
    }

    // 3. Server goAway notice -> graceful reconnect with saved resumption handle (unless shutting down)
    if (isPlainRecord(msg.goAway)) {
      this.setupComplete = false;
      this.closeSocketCleanly();
      if (this.pendingGracefulDisconnect) {
        this.gracefulWaitingForToolResponse = false;
        this.gracefulFinalizeWhenAudioDrains = true;
        if (this.activeOutputSources.size === 0) {
          this.finalizeGracefulDisconnect();
        }
        return;
      }
      this.scheduleReconnect(true);
      return;
    }

    // 4. Server content (instant barge-in, 24 kHz audio parts, transcripts)
    if (isPlainRecord(msg.serverContent)) {
      this.handleServerContent(msg.serverContent);
    }

    // 5. Async tool cancellations (process before/alongside tool calls)
    if (isPlainRecord(msg.toolCallCancellation) && Array.isArray(msg.toolCallCancellation.ids)) {
      for (const rawId of msg.toolCallCancellation.ids) {
        if (typeof rawId === 'string' && rawId.length > 0) {
          this.cancelledToolIds.add(rawId);
          this.inFlightToolIds.delete(rawId);
        }
      }
    }

    // 6. Async NON_BLOCKING tool calls (skip once graceful disconnect is already underway)
    if (
      !this.pendingGracefulDisconnect &&
      isPlainRecord(msg.toolCall) &&
      Array.isArray(msg.toolCall.functionCalls)
    ) {
      this.handleToolCalls(msg.toolCall.functionCalls, epoch, ws);
    }
  }

  private handleServerContent(content: Record<string, unknown>): void {
    // Instant barge-in: stop all active/queued output buffers immediately.
    if (content.interrupted === true) {
      this.modelTurnComplete = true;
      this.stopAllOutputAudio();
      if (this.pendingGracefulDisconnect && !this.gracefulWaitingForToolResponse) {
        this.finalizeGracefulDisconnect();
        return;
      }
    }

    // Iterate ALL parts in modelTurn.parts (never only parts[0]!).
    if (isPlainRecord(content.modelTurn) && Array.isArray(content.modelTurn.parts)) {
      for (const part of content.modelTurn.parts) {
        if (!isPlainRecord(part) || !isPlainRecord(part.inlineData)) {
          continue;
        }
        const data = part.inlineData.data;
        if (typeof data !== 'string' || data.length === 0) {
          continue;
        }
        const mime = part.inlineData.mimeType;
        if (typeof mime === 'string' && !mime.toLowerCase().startsWith('audio/pcm')) {
          continue;
        }
        const sampleRate = parseSampleRateFromMime(mime, GEMINI_LIVE_CONSTANTS.OUTPUT_SAMPLE_RATE_HZ);
        this.scheduleOutputAudioChunk(data, sampleRate);
      }
    }

    if (
      isPlainRecord(content.inputTranscription) &&
      typeof content.inputTranscription.text === 'string' &&
      content.inputTranscription.text.length > 0
    ) {
      this.options.onUserTranscript?.(content.inputTranscription.text);
    }

    if (
      isPlainRecord(content.outputTranscription) &&
      typeof content.outputTranscription.text === 'string' &&
      content.outputTranscription.text.length > 0
    ) {
      this.options.onModelTranscript?.(content.outputTranscription.text);
    }

    if (content.turnComplete === true) {
      this.modelTurnComplete = true;
      if (this.activeOutputSources.size === 0 && this.modelSpeechGateActive) {
        this.releaseModelSpeechGate(true);
        this.setModelSpeaking(false);
      }
      if (this.pendingGracefulDisconnect && !this.gracefulWaitingForToolResponse) {
        if (this.gracefulIdleTimer !== null) {
          globalThis.clearTimeout(this.gracefulIdleTimer);
          this.gracefulIdleTimer = null;
        }
        this.gracefulFinalizeWhenAudioDrains = true;
        if (this.activeOutputSources.size === 0) {
          this.scheduleGracefulPostAudioFinalize();
        }
      }
      this.options.onTurnComplete?.();
    }
  }

  private handleToolCalls(rawCalls: readonly unknown[], epoch: number, ws: WebSocket): void {
    for (const item of rawCalls) {
      if (!isPlainRecord(item)) {
        continue;
      }
      const id = typeof item.id === 'string' ? item.id : '';
      const name = typeof item.name === 'string' ? item.name : '';
      if (id.length === 0 || name.length === 0) {
        continue;
      }
      const args = isPlainRecord(item.args) ? item.args : {};

      if (this.cancelledToolIds.has(id)) {
        this.cancelledToolIds.delete(id);
        continue;
      }

      this.inFlightToolIds.add(id);
      const call: GeminiLiveToolCall = { id, name, args };

      void (async () => {
        let out: GeminiLiveToolResult;
        try {
          if (this.options.onToolCall) {
            out = await this.options.onToolCall(call);
          } else {
            out = { result: { error: `No handler registered for tool ${name}` } };
          }
        } catch (err) {
          out = {
            result: {
              error: err instanceof Error ? err.message : 'Tool execution failed',
            },
          };
        }

        this.inFlightToolIds.delete(id);

        if (this.cancelledToolIds.has(id)) {
          this.cancelledToolIds.delete(id);
          this.onGracefulToolResponseSent(out.scheduling, false);
          return;
        }

        if (
          this.manualDisconnect ||
          this.connectionEpoch !== epoch ||
          this.ws !== ws ||
          ws.readyState !== WS_OPEN
        ) {
          this.onGracefulToolResponseSent(out.scheduling, false);
          return;
        }

        const fnResp: Record<string, unknown> = {
          id,
          name,
          response: out.result,
        };
        if (out.scheduling) {
          fnResp.scheduling = out.scheduling;
        }

        let sent = false;
        try {
          ws.send(
            JSON.stringify({
              toolResponse: {
                functionResponses: [fnResp],
              },
            })
          );
          sent = true;
        } catch {
          // Ignore send failure on closing socket.
        }
        this.onGracefulToolResponseSent(out.scheduling, sent);
      })();
    }
  }

  private ensureOutputAudioContext(): AudioContext | null {
    if (this.outputAudioCtx && this.outputAudioCtx.state !== 'closed') {
      return this.outputAudioCtx;
    }
    const created = this.options.audioContextFactory
      ? this.options.audioContextFactory()
      : createBrowserAudioContext();
    this.outputAudioCtx = created;
    return created;
  }

  private scheduleOutputAudioChunk(base64Pcm: string, sampleRate: number): void {
    const bytes = base64ToUint8Array(base64Pcm);
    if (bytes.byteLength < 2) {
      return;
    }
    const samples = decodePcm16LeToFloat32(bytes);
    if (samples.length === 0) {
      return;
    }

    const ctx = this.ensureOutputAudioContext();
    if (!ctx || ctx.state === 'closed') {
      return;
    }
    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      void ctx.resume().catch(() => undefined);
    }
    if (ctx.state !== 'running') {
      return;
    }

    let source: AudioBufferSourceNode | null = null;
    const prevNextPlayTime = this.nextPlayTime;
    try {
      const buffer = ctx.createBuffer(1, samples.length, sampleRate);
      buffer.copyToChannel(samples, 0);

      source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);

      const leadSec = this.activeOutputSources.size === 0 ? 0.06 : 0.015;
      const startAt = Math.max(ctx.currentTime + leadSec, this.nextPlayTime);
      this.nextPlayTime = startAt + buffer.duration;

      this.enterModelSpeechGate();
      this.activeOutputSources.add(source);
      if (this.pendingGracefulDisconnect) {
        this.gracefulSpokeReply = true;
        if (this.gracefulIdleTimer !== null) {
          globalThis.clearTimeout(this.gracefulIdleTimer);
          this.gracefulIdleTimer = null;
        }
        if (this.gracefulPostAudioTimer !== null) {
          globalThis.clearTimeout(this.gracefulPostAudioTimer);
          this.gracefulPostAudioTimer = null;
        }
      }

      const boundSource = source;
      boundSource.onended = () => {
        try {
          boundSource.disconnect();
        } catch {
          // Ignore disconnect errors.
        }
        this.activeOutputSources.delete(boundSource);
        if (this.activeOutputSources.size === 0) {
          this.nextPlayTime = 0;
          if (this.modelTurnComplete) {
            this.releaseModelSpeechGate(true);
            this.setModelSpeaking(false);
            if (this.pendingGracefulDisconnect && this.gracefulFinalizeWhenAudioDrains) {
              this.scheduleGracefulPostAudioFinalize();
            }
          } else if (this.pendingGracefulDisconnect && this.gracefulFinalizeWhenAudioDrains) {
            this.releaseModelSpeechGate(true);
            this.setModelSpeaking(false);
            this.scheduleGracefulPostAudioFinalize();
          } else if (this.modelTurnDrainTimer === null) {
            this.modelTurnDrainTimer = globalThis.setTimeout(() => {
              this.modelTurnDrainTimer = null;
              if (this.activeOutputSources.size === 0) {
                this.modelTurnComplete = true;
                this.releaseModelSpeechGate(true);
                this.setModelSpeaking(false);
                if (this.pendingGracefulDisconnect && !this.gracefulWaitingForToolResponse) {
                  this.gracefulFinalizeWhenAudioDrains = true;
                  this.scheduleGracefulPostAudioFinalize();
                }
              }
            }, MODEL_TURN_DRAIN_FALLBACK_MS);
          }
        }
      };

      boundSource.start(startAt);
      if (this.activeOutputSources.size > 0) {
        this.setModelSpeaking(true);
      }
    } catch {
      if (source) {
        source.onended = null;
        try {
          source.disconnect();
        } catch {
          // Ignore disconnect errors.
        }
        this.activeOutputSources.delete(source);
      }
      this.nextPlayTime = prevNextPlayTime;
      if (this.activeOutputSources.size === 0) {
        this.nextPlayTime = 0;
        this.setModelSpeaking(false);
      }
    }
  }

  private stopAllOutputAudio(): void {
    for (const source of this.activeOutputSources) {
      try {
        source.onended = null;
        source.stop();
      } catch {
        // Ignore already-stopped source.
      }
      try {
        source.disconnect();
      } catch {
        // Ignore disconnect error.
      }
    }
    this.activeOutputSources.clear();
    this.nextPlayTime = 0;
    this.modelTurnComplete = true;
    this.releaseModelSpeechGate(false);
    this.setModelSpeaking(false);
  }

  private closeOutputAudioContext(): void {
    if (this.outputAudioCtx) {
      const ctx = this.outputAudioCtx;
      this.outputAudioCtx = null;
      if (ctx.state !== 'closed' && typeof ctx.close === 'function') {
        void ctx.close().catch(() => undefined);
      }
    }
  }

  private handleMicCaptureFailure(error: Error, epoch: number): void {
    if (this.manualDisconnect || this.connectionEpoch !== epoch) {
      return;
    }
    this.connectionEpoch += 1;
    this.setupComplete = false;
    this.clearReconnectTimer();
    this.clearSetupTimer();
    this.closeSocketCleanly();
    this.stopAllOutputAudio();
    this.teardownMicCapture();
    this.setState('error');
    this.options.onError?.(error);
  }

  private async ensureMicCaptureStarted(epoch: number): Promise<void> {
    if (this.manualDisconnect || this.connectionEpoch !== epoch) {
      return;
    }
    if (this.micStream !== null) {
      this.syncWorkletGate();
      if (!this.pendingGracefulDisconnect && this.isConnected()) {
        this.options.onMicReady?.();
      }
      return;
    }
    if (this.micStartingPromise) {
      return this.micStartingPromise;
    }
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      this.handleMicCaptureFailure(
        new Error('Microphone capture is unavailable on this device.'),
        epoch
      );
      return;
    }

    const startPromise = this.startMicCapture(epoch).finally(() => {
      if (this.micStartingPromise === startPromise) {
        this.micStartingPromise = null;
      }
    });
    this.micStartingPromise = startPromise;
    await startPromise;

    if (
      !this.manualDisconnect &&
      !this.pendingGracefulDisconnect &&
      this.connectionEpoch === epoch &&
      this.isConnected() &&
      this.micStream !== null
    ) {
      this.options.onMicReady?.();
    }
  }

  private async startMicCapture(epoch: number): Promise<void> {
    // WebKit rejects getUserMedia({ audio }) with InvalidStateError, without showing the permission
    // prompt, while navigator.audioSession.type is 'playback' (set by the tactile engine on touch).
    this.releaseCaptureAudioSession ??= acquireCaptureAudioSession();

    await refreshExternalAudioMirrorState();
    if (this.manualDisconnect || this.connectionEpoch !== epoch) {
      return;
    }
    const bypassCommMode = isExternalAudioMirrorActive();

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: !bypassCommMode,
          noiseSuppression: !bypassCommMode,
          autoGainControl: !bypassCommMode,
          channelCount: 1,
          sampleRate: { ideal: GEMINI_LIVE_CONSTANTS.INPUT_SAMPLE_RATE_HZ },
        },
      });
    } catch (primaryErr) {
      const errName = primaryErr instanceof Error ? primaryErr.name : '';
      const canFallback =
        errName === 'OverconstrainedError' ||
        errName === 'NotFoundError' ||
        errName === 'NotReadableError' ||
        errName === 'AbortError';
      if (!canFallback) {
        this.handleMicCaptureFailure(
          primaryErr instanceof Error ? primaryErr : new Error('Microphone permission denied'),
          epoch
        );
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: bypassCommMode
            ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
            : true,
        });
      } catch (fallbackErr) {
        this.handleMicCaptureFailure(
          fallbackErr instanceof Error ? fallbackErr : new Error('Microphone capture failed'),
          epoch
        );
        return;
      }
    }

    if (this.manualDisconnect || this.connectionEpoch !== epoch) {
      for (const track of stream.getTracks()) {
        track.stop();
      }
      return;
    }

    this.micStream = stream;
    this.micCapturedForExternalMirror = bypassCommMode;

    // Active capture lifts WebKit's autoplay gate, so resume playback now and the opening
    // greeting is audible even when the original resume ran outside a user activation.
    this.primeOutputAudio();

    // Prefer native 16 kHz AudioContext so Chromium/Android WebView uses its native polyphase
    // sinc resampler when supported; fall back to hardware rate + worklet Butterworth anti-aliasing.
    const ctx = this.options.audioContextFactory
      ? this.options.audioContextFactory()
      : createBrowserAudioContext(GEMINI_LIVE_CONSTANTS.INPUT_SAMPLE_RATE_HZ);
    if (!ctx) {
      return;
    }
    this.inputAudioCtx = ctx;

    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      try {
        await ctx.resume();
      } catch {
        // Ignore resume rejection if awaiting user gesture.
      }
    }

    if (this.manualDisconnect || this.inputAudioCtx !== ctx) {
      return;
    }

    const source = ctx.createMediaStreamSource(stream);
    this.micSource = source;

    // Preferred path: static CSP-compliant AudioWorklet (`/worklets/live-mic-capture.js`)
    if (ctx.audioWorklet && typeof ctx.audioWorklet.addModule === 'function' && typeof AudioWorkletNode !== 'undefined') {
      try {
        await ctx.audioWorklet.addModule(LIVE_WORKLET_URL);
        if (this.manualDisconnect || this.inputAudioCtx !== ctx) {
          return;
        }
        const worklet = new AudioWorkletNode(ctx, LIVE_WORKLET_NAME, {
          numberOfInputs: 1,
          numberOfOutputs: 0,
          channelCount: 1,
        });
        worklet.port.onmessage = (event: MessageEvent<{ pcm16?: ArrayBuffer | Int16Array }>) => {
          const payload = event.data?.pcm16;
          if (!payload) {
            return;
          }
          if (payload instanceof ArrayBuffer) {
            this.forwardMicPcm16(new Uint8Array(payload));
          } else if (ArrayBuffer.isView(payload)) {
            this.forwardMicPcm16(
              new Uint8Array(payload.buffer, payload.byteOffset, payload.byteLength)
            );
          }
        };
        source.connect(worklet);
        this.micWorklet = worklet;
        this.syncWorkletGate();
        return;
      } catch {
        // Fall through to safe ScriptProcessor fallback when AudioWorklet is unavailable.
      }
    }

    if (this.manualDisconnect || this.inputAudioCtx !== ctx) {
      return;
    }

    // Safe fallback if AudioWorklet is unavailable
    if (typeof ctx.createScriptProcessor === 'function') {
      this.attachScriptProcessorFallback(ctx, source);
    }
  }

  private attachScriptProcessorFallback(ctx: AudioContext, source: MediaStreamAudioSourceNode): void {
    const processor = ctx.createScriptProcessor(2048, 1, 1);
    const silentGain = ctx.createGain();
    silentGain.gain.value = 0;

    const resampler = new MicPcmResampler(
      ctx.sampleRate,
      GEMINI_LIVE_CONSTANTS.INPUT_SAMPLE_RATE_HZ,
      FALLBACK_CHUNK_SAMPLES
    );
    let wasGated = false;

    processor.onaudioprocess = (ev: AudioProcessingEvent) => {
      if (this.manualDisconnect || this.isMicGated()) {
        if (!wasGated) {
          resampler.reset(false);
          wasGated = true;
        }
        return;
      }
      if (wasGated) {
        wasGated = false;
        resampler.armUnmuteFade();
      }
      const channels: Float32Array[] = [];
      for (let c = 0; c < ev.inputBuffer.numberOfChannels; c += 1) {
        channels.push(ev.inputBuffer.getChannelData(c));
      }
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
    if (
      this.manualDisconnect ||
      !this.setupComplete ||
      !this.ws ||
      this.ws.readyState !== WS_OPEN ||
      this.isMicGated() ||
      bytes.byteLength === 0
    ) {
      return;
    }
    try {
      this.ws.send(
        JSON.stringify({
          realtimeInput: {
            audio: {
              data: bytesToBase64(bytes),
              mimeType: 'audio/pcm;rate=16000',
            },
          },
        })
      );
    } catch {
      // Ignore send failure; socket close triggers reconnect.
    }
  }

  private teardownMicCapture(): void {
    if (this.micWorklet) {
      try {
        this.micWorklet.port.onmessage = null;
        this.micWorklet.port.postMessage({ type: 'stop' });
        this.micWorklet.disconnect();
      } catch {
        // Ignore worklet teardown error.
      }
      this.micWorklet = null;
    }

    if (this.micScriptProcessor) {
      try {
        this.micScriptProcessor.onaudioprocess = null;
        this.micScriptProcessor.disconnect();
      } catch {
        // Ignore processor disconnect error.
      }
      this.micScriptProcessor = null;
    }

    if (this.micSilentGain) {
      try {
        this.micSilentGain.disconnect();
      } catch {
        // Ignore gain disconnect error.
      }
      this.micSilentGain = null;
    }

    if (this.micSource) {
      try {
        this.micSource.disconnect();
      } catch {
        // Ignore source disconnect error.
      }
      this.micSource = null;
    }

    if (this.micStream) {
      for (const track of this.micStream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore track stop error.
        }
      }
      this.micStream = null;
    }

    if (this.inputAudioCtx) {
      const ctx = this.inputAudioCtx;
      this.inputAudioCtx = null;
      if (ctx.state !== 'closed' && typeof ctx.close === 'function') {
        void ctx.close().catch(() => undefined);
      }
    }

    if (this.releaseCaptureAudioSession) {
      const release = this.releaseCaptureAudioSession;
      this.releaseCaptureAudioSession = null;
      release();
    }
  }
}
