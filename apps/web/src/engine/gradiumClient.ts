import {
  GRADIUM_CONSTANTS,
  type AppLocale,
  type VoiceTokenResponse,
} from '@fingertip/shared';
import {
  fetchVoiceAudio,
  fetchVoiceToken,
  transcribeVoiceAudio,
} from '../platform/apiClient';
import { useVoiceStore } from '../state/voiceStore';

export interface WordTiming {
  readonly word: string;
  readonly startS: number;
  readonly stopS: number;
}

export interface GradiumClientCallbacks {
  readonly onSpeakingChange?: (speaking: boolean) => void;
  readonly onWord?: (timing: WordTiming) => void;
  readonly onTranscript?: (text: string, isFinal: boolean) => void;
  readonly onMicStateChange?: (active: boolean) => void;
}

interface CachedTtsEntry {
  readonly chunks: Float32Array[];
  readonly sampleRate: number;
  readonly words: WordTiming[];
}

interface ActiveWsTtsAttempt {
  readonly reqId: string;
  readonly cancelEpoch: number;
  receivedAudio: boolean;
  sampleRate: number;
  readonly firstAudioTimer: number;
  readonly resolve: (outcome: 'played' | 'fallback' | 'cancelled') => void;
  settled: boolean;
}

type GradiumPcmFormat = 'pcm_48000' | 'pcm_44100' | 'pcm_24000' | 'pcm_16000';

const MAX_TTS_LRU_ENTRIES = 64;
const MAX_CACHEABLE_LABEL_CHARS = 48;
const TTS_ROTATE_MS = GRADIUM_CONSTANTS.TTS_ROTATE_SECONDS * 1_000;
const IN_FLIGHT_TTS_TIMEOUT_MS = 15_000;
const FIRST_AUDIO_FALLBACK_TIMEOUT_MS = 3_000;
const DEFAULT_TTS_SAMPLE_RATE = 48_000;
const WORKLET_URL = '/worklets/tactile-friction.js';
const MIN_SPEECH_RATE = 0.8;
const MAX_SPEECH_RATE = 2.5;
const DEFAULT_SPEECH_RATE = 1.0;
const MIN_GRADIUM_PADDING_BONUS = -2.0;
const MAX_GRADIUM_PADDING_BONUS = 0.8;
// Cap local PCM recording buffer at ~60s @ 48 kHz mono so full long prompts survive REST STT fallback
const MAX_RECORDED_PCM_SAMPLES = 48_000 * 60;
const MIN_RECORDED_PCM_SAMPLES = 2_400;
const REST_WAV_DOWNSAMPLE_DURATION_S = 20;
const REST_WAV_TARGET_RATE_HZ = 16_000;
const MAX_REST_WAV_BYTES = 4_400_000;

function clampSpeechRate(rate: number): number {
  if (!Number.isFinite(rate)) {
    return DEFAULT_SPEECH_RATE;
  }
  return Math.round(Math.min(MAX_SPEECH_RATE, Math.max(MIN_SPEECH_RATE, rate)) * 100) / 100;
}

/**
 * Smoothly maps client speechRate [0.8, 2.5] into Gradium's safe json_config.padding_bonus
 * range [-2.0, +0.8], anchoring 1.0x exactly at GRADIUM_CONSTANTS.DEFAULT_PADDING_BONUS (-0.8).
 */
function mapSpeechRateToPaddingBonus(speechRate: number): number {
  const clamped = clampSpeechRate(speechRate);
  const baseBonus = GRADIUM_CONSTANTS.DEFAULT_PADDING_BONUS;
  const raw =
    clamped < DEFAULT_SPEECH_RATE
      ? baseBonus +
        ((DEFAULT_SPEECH_RATE - clamped) / (DEFAULT_SPEECH_RATE - MIN_SPEECH_RATE)) *
          (MAX_GRADIUM_PADDING_BONUS - baseBonus)
      : baseBonus +
        ((clamped - DEFAULT_SPEECH_RATE) / (MAX_SPEECH_RATE - DEFAULT_SPEECH_RATE)) *
          (MIN_GRADIUM_PADDING_BONUS - baseBonus);
  return (
    Math.round(Math.min(MAX_GRADIUM_PADDING_BONUS, Math.max(MIN_GRADIUM_PADDING_BONUS, raw)) * 100) /
    100
  );
}

function resolveVoiceId(locale: AppLocale, tokenVoiceId?: string): string {
  if (tokenVoiceId && tokenVoiceId.trim().length > 0) {
    return tokenVoiceId.trim();
  }
  return locale === 'de' ? GRADIUM_CONSTANTS.VOICES.dePrimary : GRADIUM_CONSTANTS.VOICES.enPrimary;
}

function negotiateSttPcmFormat(actualSampleRate: number): {
  format: GradiumPcmFormat;
  targetRate: number;
  needsResample: boolean;
} {
  if (actualSampleRate === 48_000) {
    return { format: 'pcm_48000', targetRate: 48_000, needsResample: false };
  }
  if (actualSampleRate === 44_100) {
    return { format: 'pcm_44100', targetRate: 44_100, needsResample: false };
  }
  if (actualSampleRate === 24_000) {
    return { format: 'pcm_24000', targetRate: 24_000, needsResample: false };
  }
  if (actualSampleRate === 16_000) {
    return { format: 'pcm_16000', targetRate: 16_000, needsResample: false };
  }
  return { format: 'pcm_24000', targetRate: 24_000, needsResample: true };
}

function resampleInt16Linear(input: Int16Array, fromRate: number, toRate: number): Int16Array {
  if (fromRate === toRate || input.length === 0) {
    return input;
  }
  const ratio = fromRate / toRate;
  const outLength = Math.max(1, Math.round(input.length / ratio));
  const out = new Int16Array(outLength);
  for (let i = 0; i < outLength; i += 1) {
    const srcPos = i * ratio;
    const idx0 = Math.floor(srcPos);
    const idx1 = Math.min(input.length - 1, idx0 + 1);
    const frac = srcPos - idx0;
    const s0 = input.at(idx0) ?? 0;
    const s1 = input.at(idx1) ?? s0;
    out.fill(Math.round(s0 + (s1 - s0) * frac), i, i + 1);
  }
  return out;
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

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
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

function decodePcm16OrWavToFloat32(
  bytes: Uint8Array,
  defaultSampleRate: number
): {
  samples: Float32Array;
  sampleRate: number;
} {
  let offset = 0;
  let sampleRate = defaultSampleRate;
  let dataByteLength = bytes.byteLength;

  // Detect RIFF/WAVE header and locate the actual "data" chunk cleanly
  if (
    bytes.byteLength > 44 &&
    bytes.at(0) === 0x52 &&
    bytes.at(1) === 0x49 &&
    bytes.at(2) === 0x46 &&
    bytes.at(3) === 0x46
  ) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const parsedRate = view.getUint32(24, true);
    if (parsedRate >= 8_000 && parsedRate <= 96_000) {
      sampleRate = parsedRate;
    }
    offset = 44;
    // Walk sub-chunks if non-standard chunks precede "data"
    let cursor = 12;
    while (cursor + 8 <= bytes.byteLength) {
      const id0 = bytes.at(cursor);
      const id1 = bytes.at(cursor + 1);
      const id2 = bytes.at(cursor + 2);
      const id3 = bytes.at(cursor + 3);
      const chunkSize = view.getUint32(cursor + 4, true);
      if (id0 === 0x64 && id1 === 0x61 && id2 === 0x74 && id3 === 0x61) {
        offset = cursor + 8;
        if (chunkSize > 0 && offset + chunkSize <= bytes.byteLength) {
          dataByteLength = offset + chunkSize;
        }
        break;
      }
      cursor += 8 + chunkSize + (chunkSize % 2);
    }
  }

  const byteCount = Math.max(0, dataByteLength - offset);
  const sampleCount = Math.floor(byteCount / 2);
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, sampleCount * 2);
  const samples = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i += 1) {
    const s = view.getInt16(i * 2, true);
    samples.fill(s / 32768, i, i + 1);
  }
  return { samples, sampleRate };
}

function encodePcm16ChunksToWav(chunks: readonly Int16Array[], sampleRate: number): Uint8Array {
  let totalSamples = 0;
  for (const chunk of chunks) {
    totalSamples += chunk.length;
  }
  const dataBytes = totalSamples * 2;
  const out = new Uint8Array(44 + dataBytes);
  const view = new DataView(out.buffer);

  // "RIFF"
  out.set([0x52, 0x49, 0x46, 0x46], 0);
  view.setUint32(4, 36 + dataBytes, true);
  // "WAVE"
  out.set([0x57, 0x41, 0x56, 0x45], 8);
  // "fmt "
  out.set([0x66, 0x6d, 0x74, 0x20], 12);
  view.setUint32(16, 16, true); // PCM subchunk size
  view.setUint16(20, 1, true); // PCM format = 1
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // Byte rate
  view.setUint16(32, 2, true); // Block align
  view.setUint16(34, 16, true); // Bits per sample
  // "data"
  out.set([0x64, 0x61, 0x74, 0x61], 36);
  view.setUint32(40, dataBytes, true);

  let byteOffset = 44;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i += 1) {
      view.setInt16(byteOffset, chunk.at(i) ?? 0, true);
      byteOffset += 2;
    }
  }
  return out;
}

/**
 * Encodes captured 16-bit mono PCM chunks to RIFF/WAVE for `/api/voice/transcribe`.
 * Downsamples to 16 kHz mono when duration exceeds 20s or uncompressed WAV exceeds 4.4 MB
 * so even 60s prompts stay ~1.92 MB (safely inside the 5 MB server cap).
 */
export function encodeBoundedPcm16ToWav(
  chunks: readonly Int16Array[],
  sampleRate: number
): Uint8Array {
  const safeRate =
    Number.isFinite(sampleRate) && sampleRate >= 8_000 && sampleRate <= 96_000
      ? sampleRate
      : 48_000;

  let totalSamples = 0;
  for (const chunk of chunks) {
    totalSamples += chunk.length;
  }
  if (totalSamples === 0) {
    return encodePcm16ChunksToWav([], safeRate);
  }

  const durationSec = totalSamples / safeRate;
  const estimatedBytes = 44 + totalSamples * 2;
  const maxSafeSamples = Math.floor((MAX_REST_WAV_BYTES - 44) / 2);

  if (
    (durationSec > REST_WAV_DOWNSAMPLE_DURATION_S || estimatedBytes > MAX_REST_WAV_BYTES) &&
    safeRate > REST_WAV_TARGET_RATE_HZ
  ) {
    const merged = new Int16Array(totalSamples);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.length;
    }
    let downsampled = resampleInt16Linear(merged, safeRate, REST_WAV_TARGET_RATE_HZ);
    if (downsampled.length > maxSafeSamples) {
      downsampled = downsampled.subarray(0, maxSafeSamples);
    }
    return encodePcm16ChunksToWav([downsampled], REST_WAV_TARGET_RATE_HZ);
  }

  if (estimatedBytes > MAX_REST_WAV_BYTES) {
    const capped = new Int16Array(maxSafeSamples);
    let offset = 0;
    for (const chunk of chunks) {
      const remaining = maxSafeSamples - offset;
      if (remaining <= 0) {
        break;
      }
      const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
      capped.set(slice, offset);
      offset += slice.length;
    }
    return encodePcm16ChunksToWav([capped.subarray(0, offset)], safeRate);
  }

  return encodePcm16ChunksToWav(chunks, safeRate);
}

function float32ToInt16(samples: Float32Array): Int16Array {
  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i += 1) {
    const raw = samples.at(i) ?? 0;
    const clamped = Math.max(-1, Math.min(1, raw));
    const intVal = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    out.fill(intVal, i, i + 1);
  }
  return out;
}

function buildWsUrlWithToken(tokenResp: VoiceTokenResponse): string {
  const parsed = new URL(tokenResp.wsUrl);
  if (parsed.protocol !== 'wss:' || parsed.hostname !== 'api.gradium.ai') {
    throw new Error(
      `Rejected unexpected Gradium WebSocket endpoint: ${parsed.protocol}//${parsed.hostname}`
    );
  }
  if (tokenResp.token && tokenResp.token.trim().length > 0 && !parsed.searchParams.has('token')) {
    parsed.searchParams.set('token', tokenResp.token);
  }
  return parsed.toString();
}

function sanitizeKeywords(keywords?: readonly string[]): string[] {
  if (!keywords || keywords.length === 0) {
    return [];
  }
  const unique = new Set<string>();
  for (const raw of keywords) {
    for (const token of raw.trim().split(/\s+/)) {
      const clean = token.replace(/[^A-Za-zÀ-ÖØ-öø-ÿ0-9-]/g, '');
      if (clean.length >= 2 && clean.length <= 28) {
        unique.add(clean);
      }
      if (unique.size >= 32) {
        return Array.from(unique);
      }
    }
  }
  return Array.from(unique);
}

interface SpeechRecognitionAlternativeLike {
  readonly transcript: string;
}

interface SpeechRecognitionResultLike {
  readonly isFinal: boolean;
  readonly length: number;
  item(index: number): SpeechRecognitionAlternativeLike;
  [index: number]: SpeechRecognitionAlternativeLike | undefined;
}

interface SpeechRecognitionEventLike {
  readonly results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

/**
 * Bilingual (DE/EN) Gradium Realtime TTS + STT client hardened for Android WebView / Pixel 11 Pro:
 * - Dedicated fallback AudioContext + automatic ctx.resume() (zero silent playback)
 * - Multiplexed Gradium WS TTS sending per-request `setup` + `text` + `end_of_stream` with matching `client_req_id`
 *   at native 48 kHz (`output_format: "pcm"`) so every utterance works and switches voice/rate cleanly
 * - Zero-silence guarantee: WS error/close/3s-timeout/0-frames automatically falls back to `POST /api/voice/speak`
 *   (Gradium REST WAV) played via WebAudio `decodeAudioData` -> HTML5 `Audio` Blob URL -> browser `speechSynthesis`
 * - Clean barge-in cancellation stopping WebAudio nodes, HTML5 Audio, in-flight fetch, and Web Speech immediately
 * - Smooth Hold-to-Talk & Tap-to-Talk STT: acquires mic BEFORE minting short-lived Gradium token, buffers PCM/MediaRecorder
 *   in parallel, and automatically falls back to `POST /api/voice/transcribe` (WAV) -> Web Speech API
 */
export class GradiumClient {
  private readonly callbacks: GradiumClientCallbacks;
  private audioCtxProvider: () => AudioContext | null;
  private audioOutputProvider: () => AudioNode | null;
  private internalAudioCtx: AudioContext | null = null;

  private ttsWs: WebSocket | null = null;
  private ttsConnectedAtMs = 0;
  private ttsSampleRate = DEFAULT_TTS_SAMPLE_RATE;
  private ttsReqCounter = 0;
  private ttsCancelEpoch = 0;
  private ttsConnectEpoch = 0;
  private ttsConnectPromise: Promise<boolean> | null = null;
  private currentTtsReqId: string | null = null;
  private readonly inFlightReqIds = new Set<string>();
  private readonly inFlightTimers = new Map<string, number>();
  private readonly activeWsAttempts = new Map<string, ActiveWsTtsAttempt>();
  private pendingNext: { text: string; locale: AppLocale; priority: 'barge_in' | 'queue' } | null =
    null;
  private readonly ttsLruCache = new Map<string, CachedTtsEntry>();
  private readonly pendingCacheChunks = new Map<
    string,
    { key: string; chunks: Float32Array[]; words: WordTiming[]; sampleRate: number }
  >();

  private activeSources: AudioBufferSourceNode[] = [];
  private activeHtmlAudio: HTMLAudioElement | null = null;
  private activeHtmlAudioUrl: string | null = null;
  private restSpeakAbort: AbortController | null = null;
  private scheduledEndTime = 0;
  private activePlaybackStartTime = 0;
  private speechRate = DEFAULT_SPEECH_RATE;
  private wordTimers: number[] = [];
  private muted = false;
  private disposed = false;

  // STT session state
  private sttActive = false;
  private sttSessionSeq = 0;
  private sttLocale: AppLocale = 'en';
  private sttWs: WebSocket | null = null;
  private sttStream: MediaStream | null = null;
  private sttSource: MediaStreamAudioSourceNode | null = null;
  private sttWorklet: AudioWorkletNode | null = null;
  private sttRecordedPcmChunks: Int16Array[] = [];
  private sttRecordedPcmSamples = 0;
  private sttRecordedSampleRate = 48_000;
  private sttMediaRecorder: MediaRecorder | null = null;
  private sttMediaChunks: Blob[] = [];
  private sttMediaMimeType = '';
  private sttMediaStopPromise: Promise<void> | null = null;
  private sttTokens: string[] = [];
  private sttFlushResolve: (() => void) | null = null;
  private sttFlushSent = false;
  private sttHeardSpeech = false;
  private sttFlushId = 0;
  private sttAutoEndOnSilence = false;
  private sttAutoTurnTriggered = false;
  private autoTurnEndCb: (() => void) | null = null;
  private fallbackRecognition: SpeechRecognitionLike | null = null;
  private fallbackTranscript = '';
  private fallbackCommittedTranscript = '';

  constructor(
    audioCtxProvider: () => AudioContext | null,
    audioOutputProvider: () => AudioNode | null,
    callbacks: GradiumClientCallbacks = {}
  ) {
    this.audioCtxProvider = audioCtxProvider;
    this.audioOutputProvider = audioOutputProvider;
    this.callbacks = callbacks;
  }

  setAutoTurnEndCallback(cb: (() => void) | null): void {
    this.autoTurnEndCb = cb;
  }

  private getOrCreateAudioContextSync(): AudioContext | null {
    const provided = this.audioCtxProvider();
    if (provided && provided.state !== 'closed') {
      return provided;
    }
    if (this.internalAudioCtx && this.internalAudioCtx.state !== 'closed') {
      return this.internalAudioCtx;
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
      this.internalAudioCtx = new AudioCtxCtor({ latencyHint: 'interactive' });
      return this.internalAudioCtx;
    } catch {
      return null;
    }
  }

  private async ensureAudioContext(): Promise<{ ctx: AudioContext; output: AudioNode } | null> {
    const ctx = this.getOrCreateAudioContextSync();
    if (!ctx) {
      return null;
    }
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        // Browser may require a direct user gesture; callers handle suspended state safely.
      }
    }
    if (ctx.state === 'running' && ctx.audioWorklet) {
      void ctx.audioWorklet.addModule(WORKLET_URL).catch(() => undefined);
    }
    const providedOutput = this.audioOutputProvider();
    const output =
      providedOutput && providedOutput.context === ctx ? providedOutput : ctx.destination;
    return { ctx, output };
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    useVoiceStore.getState().setMuted(muted);
    if (muted) {
      this.stopSpeech();
    }
  }

  /**
   * Sets speech playback rate clamped to [0.8, 2.5].
   * Drives pitch-preserved Gradium json_config.padding_bonus on every utterance
   * and Web Speech API utterance.rate when completely offline.
   */
  setSpeechRate(rate: number): void {
    this.speechRate = clampSpeechRate(rate);
  }

  getSpeechRate(): number {
    return this.speechRate;
  }

  isListening(): boolean {
    return this.sttActive;
  }

  stop(): void {
    this.stopSpeech();
  }

  cancelSpeaking(): void {
    this.stopSpeech();
  }

  startListening(locale: AppLocale, keywords?: readonly string[]): Promise<void> {
    return this.startHoldToAsk(locale, keywords);
  }

  stopListening(): Promise<string> {
    return this.stopHoldToAsk();
  }

  private getLru(key: string): CachedTtsEntry | undefined {
    const found = this.ttsLruCache.get(key);
    if (!found) {
      return undefined;
    }
    this.ttsLruCache.delete(key);
    this.ttsLruCache.set(key, found);
    return found;
  }

  private setLru(key: string, entry: CachedTtsEntry): void {
    if (this.ttsLruCache.has(key)) {
      this.ttsLruCache.delete(key);
    } else if (this.ttsLruCache.size >= MAX_TTS_LRU_ENTRIES) {
      const oldest = this.ttsLruCache.keys().next().value;
      if (oldest !== undefined) {
        this.ttsLruCache.delete(oldest);
      }
    }
    this.ttsLruCache.set(key, entry);
  }

  private clearWordTimers(): void {
    for (const id of this.wordTimers) {
      window.clearTimeout(id);
    }
    this.wordTimers = [];
  }

  private stopHtmlAudio(): void {
    if (this.activeHtmlAudio) {
      const el = this.activeHtmlAudio;
      this.activeHtmlAudio = null;
      try {
        el.onended = null;
        el.onerror = null;
        el.pause();
        el.removeAttribute('src');
        el.load();
      } catch {
        // Ignore HTMLAudioElement stop error.
      }
    }
    if (this.activeHtmlAudioUrl) {
      const url = this.activeHtmlAudioUrl;
      this.activeHtmlAudioUrl = null;
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore blob URL revoke error.
      }
    }
  }

  private settleWsAttempt(reqId: string, outcome: 'played' | 'fallback' | 'cancelled'): void {
    const attempt = this.activeWsAttempts.get(reqId);
    if (!attempt) {
      return;
    }
    this.activeWsAttempts.delete(reqId);
    window.clearTimeout(attempt.firstAudioTimer);
    if (!attempt.settled) {
      attempt.settled = true;
      attempt.resolve(outcome);
    }
  }

  private settleAllWsAttempts(outcome: 'fallback' | 'cancelled'): void {
    for (const reqId of Array.from(this.activeWsAttempts.keys())) {
      this.settleWsAttempt(reqId, outcome);
    }
  }

  private stopScheduledAudio(): void {
    this.clearWordTimers();
    if (this.restSpeakAbort) {
      this.restSpeakAbort.abort();
      this.restSpeakAbort = null;
    }
    this.stopHtmlAudio();
    for (const src of this.activeSources) {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {
        // Ignore already-stopped source.
      }
    }
    this.activeSources = [];
    this.scheduledEndTime = 0;
    this.activePlaybackStartTime = 0;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore speech synthesis cancel error.
      }
    }
    useVoiceStore.getState().setSpeaking(false);
    useVoiceStore.getState().setActiveWord('');
    this.callbacks.onSpeakingChange?.(false);
  }

  private schedulePcmChunk(samples: Float32Array, sampleRate: number): boolean {
    const ctx = this.getOrCreateAudioContextSync();
    if (!ctx || samples.length === 0 || this.muted) {
      return false;
    }
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }
    const providedOutput = this.audioOutputProvider();
    const output =
      providedOutput && providedOutput.context === ctx ? providedOutput : ctx.destination;

    const safeRate =
      Number.isFinite(sampleRate) && sampleRate >= 8_000 && sampleRate <= 96_000
        ? sampleRate
        : DEFAULT_TTS_SAMPLE_RATE;
    const buffer = ctx.createBuffer(1, samples.length, safeRate);
    buffer.copyToChannel(new Float32Array(samples), 0);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    // Keep Web Audio playbackRate fixed at 1 so Gradium's pitch-preserved padding_bonus controls tempo without helium shift.
    source.playbackRate.value = 1;
    source.connect(output);

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.008, this.scheduledEndTime);
    if (this.activeSources.length === 0) {
      this.activePlaybackStartTime = startAt;
      useVoiceStore.getState().setSpeaking(true);
      this.callbacks.onSpeakingChange?.(true);
    }
    this.scheduledEndTime = startAt + buffer.duration;
    this.activeSources.push(source);

    source.onended = () => {
      source.disconnect();
      this.activeSources = this.activeSources.filter((item) => item !== source);
      if (this.activeSources.length === 0 && !this.activeHtmlAudio) {
        useVoiceStore.getState().setSpeaking(false);
        useVoiceStore.getState().setActiveWord('');
        this.callbacks.onSpeakingChange?.(false);
      }
    };

    source.start(startAt);
    return true;
  }

  private scheduleWordCallback(timing: WordTiming): void {
    const ctx = this.getOrCreateAudioContextSync();
    const delayMs =
      ctx && this.activePlaybackStartTime > 0
        ? Math.max(
            0,
            Math.round((this.activePlaybackStartTime + timing.startS - ctx.currentTime) * 1000)
          )
        : Math.max(0, Math.round(timing.startS * 1000));

    const timerId = window.setTimeout(() => {
      if (this.disposed || this.muted) {
        return;
      }
      useVoiceStore.getState().setActiveWord(timing.word);
      this.callbacks.onWord?.(timing);
    }, delayMs);
    this.wordTimers.push(timerId);
  }

  private clearInFlightTimer(reqId: string): void {
    const timer = this.inFlightTimers.get(reqId);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      this.inFlightTimers.delete(reqId);
    }
  }

  private clearAllInFlightTimers(): void {
    for (const timer of this.inFlightTimers.values()) {
      window.clearTimeout(timer);
    }
    this.inFlightTimers.clear();
  }

  private releaseInFlightSlot(reqId: string): void {
    this.inFlightReqIds.delete(reqId);
    this.clearInFlightTimer(reqId);
    this.pendingCacheChunks.delete(reqId);

    if (
      !this.disposed &&
      !this.muted &&
      this.pendingNext !== null &&
      this.inFlightReqIds.size < GRADIUM_CONSTANTS.MAX_IN_FLIGHT_TTS_REQS
    ) {
      const next = this.pendingNext;
      this.pendingNext = null;
      void this.speak(next.text, next.locale, next.priority);
    }
  }

  private closeTtsSocket(): void {
    this.ttsConnectEpoch += 1;
    this.ttsConnectPromise = null;
    if (this.ttsWs) {
      try {
        this.ttsWs.onopen = null;
        this.ttsWs.onmessage = null;
        this.ttsWs.onerror = null;
        this.ttsWs.onclose = null;
        if (
          this.ttsWs.readyState === WebSocket.OPEN ||
          this.ttsWs.readyState === WebSocket.CONNECTING
        ) {
          this.ttsWs.close(1000, 'rotate');
        }
      } catch {
        // Ignore close error.
      }
      this.ttsWs = null;
    }
    this.currentTtsReqId = null;
    this.inFlightReqIds.clear();
    this.clearAllInFlightTimers();
    this.pendingCacheChunks.clear();
    this.settleAllWsAttempts('fallback');
    this.ttsConnectedAtMs = 0;
    const store = useVoiceStore.getState();
    store.setConnectionState(store.connectedAsr, false);
  }

  /**
   * Opens and maintains a multiplexed Gradium TTS WebSocket.
   * Note: We intentionally do NOT send an anonymous `setup` on `onopen`; each logical
   * utterance sends its own `setup` + `text` + `end_of_stream` with a unique `client_req_id`
   * (so Gradium matches the logical session cleanly and supports instant voice/rate switching).
   */
  private async ensureTtsSocket(locale: AppLocale): Promise<boolean> {
    if (this.disposed) {
      return false;
    }

    const now = Date.now();
    const expired = this.ttsConnectedAtMs > 0 && now - this.ttsConnectedAtMs >= TTS_ROTATE_MS;

    if (this.ttsWs && this.ttsWs.readyState === WebSocket.OPEN && !expired) {
      return true;
    }

    if (this.ttsConnectPromise) {
      return this.ttsConnectPromise;
    }

    if (this.ttsWs) {
      this.closeTtsSocket();
    }

    const connectEpoch = ++this.ttsConnectEpoch;

    const connectPromise = (async (): Promise<boolean> => {
      let tokenResp: VoiceTokenResponse;
      try {
        tokenResp = await fetchVoiceToken({ channel: 'tts', language: locale });
      } catch {
        return false;
      }

      if (this.disposed || this.ttsConnectEpoch !== connectEpoch) {
        return false;
      }

      let wsUrl: string;
      try {
        wsUrl = buildWsUrlWithToken(tokenResp);
      } catch {
        return false;
      }

      return new Promise<boolean>((resolve) => {
        let settled = false;
        const finish = (ok: boolean): void => {
          if (!settled) {
            settled = true;
            resolve(ok);
          }
        };

        let ws: WebSocket;
        try {
          ws = new WebSocket(wsUrl);
        } catch {
          finish(false);
          return;
        }

        const timer = window.setTimeout(() => {
          try {
            ws.close();
          } catch {
            // Ignore close error.
          }
          finish(false);
        }, 4_500);

        ws.onopen = () => {
          window.clearTimeout(timer);
          if (this.disposed || this.ttsConnectEpoch !== connectEpoch) {
            try {
              ws.close(1000, 'cancelled');
            } catch {
              // Ignore close error.
            }
            finish(false);
            return;
          }
          this.ttsWs = ws;
          this.ttsSampleRate = DEFAULT_TTS_SAMPLE_RATE;
          this.ttsConnectedAtMs = Date.now();
          const store = useVoiceStore.getState();
          store.setConnectionState(store.connectedAsr, true);
          finish(true);
        };

        ws.onmessage = (event) => {
          if (typeof event.data !== 'string') {
            return;
          }
          let parsed: unknown;
          try {
            parsed = JSON.parse(event.data);
          } catch {
            return;
          }
          if (!isPlainRecord(parsed)) {
            return;
          }
          if (this.disposed || this.ttsWs !== ws) {
            return;
          }
          this.handleTtsMessage(parsed);
        };

        ws.onerror = () => {
          window.clearTimeout(timer);
          finish(false);
        };

        ws.onclose = () => {
          window.clearTimeout(timer);
          if (this.ttsWs === ws) {
            this.ttsWs = null;
            this.currentTtsReqId = null;
            this.inFlightReqIds.clear();
            this.clearAllInFlightTimers();
            this.pendingCacheChunks.clear();
            this.settleAllWsAttempts('fallback');
            const store = useVoiceStore.getState();
            store.setConnectionState(store.connectedAsr, false);
          }
          finish(false);
        };
      });
    })().finally(() => {
      if (this.ttsConnectEpoch === connectEpoch) {
        this.ttsConnectPromise = null;
      }
    });

    this.ttsConnectPromise = connectPromise;
    return connectPromise;
  }

  private handleTtsMessage(msg: Record<string, unknown>): void {
    const type = msg.type;
    const explicitReqId = typeof msg.client_req_id === 'string' ? msg.client_req_id : null;
    const reqId = explicitReqId ?? this.currentTtsReqId;
    const attempt = reqId ? this.activeWsAttempts.get(reqId) : undefined;
    const isCurrent =
      this.currentTtsReqId !== null &&
      (explicitReqId === null || explicitReqId === this.currentTtsReqId);

    if (type === 'ready') {
      const parsedSr =
        typeof msg.sample_rate === 'number' &&
        Number.isFinite(msg.sample_rate) &&
        msg.sample_rate >= 8_000 &&
        msg.sample_rate <= 96_000
          ? msg.sample_rate
          : DEFAULT_TTS_SAMPLE_RATE;
      this.ttsSampleRate = parsedSr;
      if (attempt) {
        attempt.sampleRate = parsedSr;
      }
      if (reqId) {
        const pending = this.pendingCacheChunks.get(reqId);
        if (pending) {
          pending.sampleRate = parsedSr;
        }
      }
      return;
    }

    if (type === 'audio' && typeof msg.audio === 'string') {
      const bytes = base64ToUint8Array(msg.audio);
      if (bytes.byteLength === 0) {
        return;
      }
      const expectedRate = attempt?.sampleRate ?? this.ttsSampleRate;
      const decoded = decodePcm16OrWavToFloat32(bytes, expectedRate);
      if (decoded.samples.length === 0) {
        return;
      }
      if (reqId) {
        const pending = this.pendingCacheChunks.get(reqId);
        if (pending) {
          pending.chunks.push(decoded.samples);
          pending.sampleRate = decoded.sampleRate;
        }
      }
      if (isCurrent) {
        const scheduled = this.schedulePcmChunk(decoded.samples, decoded.sampleRate);
        if (scheduled && attempt && !attempt.receivedAudio) {
          attempt.receivedAudio = true;
          this.settleWsAttempt(attempt.reqId, 'played');
        }
      }
      return;
    }

    if (type === 'text' && typeof msg.text === 'string') {
      const word = msg.text.trim();
      const rawStartS =
        typeof msg.start_s === 'number' && Number.isFinite(msg.start_s) ? msg.start_s : 0;
      const startS = Math.max(0, Math.min(3_600, rawStartS));
      const rawStopS =
        typeof msg.stop_s === 'number' && Number.isFinite(msg.stop_s)
          ? msg.stop_s
          : startS + 0.18;
      const stopS = Math.max(startS, Math.min(3_600, rawStopS));
      if (word.length > 0) {
        const timing: WordTiming = { word, startS, stopS };
        if (reqId) {
          const pending = this.pendingCacheChunks.get(reqId);
          if (pending) {
            pending.words.push(timing);
          }
        }
        if (isCurrent) {
          this.scheduleWordCallback(timing);
        }
      }
      return;
    }

    if (type === 'end_of_stream' || type === 'error') {
      const finishedReqId =
        explicitReqId ??
        this.inFlightReqIds.values().next().value ??
        this.currentTtsReqId;

      if (finishedReqId) {
        const finishedAttempt = this.activeWsAttempts.get(finishedReqId);
        const hadAudio = Boolean(finishedAttempt?.receivedAudio);

        const pending = this.pendingCacheChunks.get(finishedReqId);
        this.pendingCacheChunks.delete(finishedReqId);
        if (type === 'end_of_stream' && pending && pending.chunks.length > 0) {
          this.setLru(pending.key, {
            chunks: pending.chunks,
            sampleRate: pending.sampleRate,
            words: pending.words,
          });
        }

        if (this.currentTtsReqId === finishedReqId) {
          this.currentTtsReqId = null;
        }

        if (type === 'error' || !hadAudio) {
          this.settleWsAttempt(finishedReqId, 'fallback');
        } else {
          this.settleWsAttempt(finishedReqId, 'played');
        }

        this.releaseInFlightSlot(finishedReqId);
      }

      if (type === 'error' && explicitReqId === null) {
        // Socket-level protocol/auth error: tear down so next call reconnects cleanly
        this.closeTtsSocket();
      }
    }
  }

  private async playWavBufferViaWebAudio(
    wavBuffer: ArrayBuffer,
    cancelEpoch: number,
    cacheKey?: string
  ): Promise<boolean> {
    const audioEnv = await this.ensureAudioContext();
    if (!audioEnv || this.disposed || this.muted || this.ttsCancelEpoch !== cancelEpoch) {
      return false;
    }
    const { ctx, output } = audioEnv;
    if (ctx.state !== 'running') {
      return false;
    }

    let decodedBuffer: AudioBuffer | null = null;
    try {
      decodedBuffer = await ctx.decodeAudioData(wavBuffer.slice(0));
    } catch {
      // Fallback to deterministic PCM16 WAV parser if browser decodeAudioData fails
      const parsed = decodePcm16OrWavToFloat32(new Uint8Array(wavBuffer), DEFAULT_TTS_SAMPLE_RATE);
      if (parsed.samples.length > 0) {
        const buf = ctx.createBuffer(1, parsed.samples.length, parsed.sampleRate);
        buf.copyToChannel(new Float32Array(parsed.samples), 0);
        decodedBuffer = buf;
      }
    }

    if (!decodedBuffer || decodedBuffer.length === 0) {
      return false;
    }
    if (this.disposed || this.muted || this.ttsCancelEpoch !== cancelEpoch) {
      return true;
    }

    if (cacheKey) {
      const mono = new Float32Array(decodedBuffer.getChannelData(0));
      this.setLru(cacheKey, {
        chunks: [mono],
        sampleRate: decodedBuffer.sampleRate,
        words: [],
      });
    }

    return new Promise<boolean>((resolve) => {
      const source = ctx.createBufferSource();
      source.buffer = decodedBuffer;
      source.playbackRate.value = 1;
      source.connect(output);

      const now = ctx.currentTime;
      const startAt = Math.max(now + 0.008, this.scheduledEndTime);
      if (this.activeSources.length === 0) {
        this.activePlaybackStartTime = startAt;
        useVoiceStore.getState().setSpeaking(true);
        this.callbacks.onSpeakingChange?.(true);
      }
      this.scheduledEndTime = startAt + decodedBuffer.duration;
      this.activeSources.push(source);

      source.onended = () => {
        source.disconnect();
        this.activeSources = this.activeSources.filter((item) => item !== source);
        if (this.activeSources.length === 0 && !this.activeHtmlAudio) {
          useVoiceStore.getState().setSpeaking(false);
          useVoiceStore.getState().setActiveWord('');
          this.callbacks.onSpeakingChange?.(false);
        }
        resolve(true);
      };

      try {
        source.start(startAt);
      } catch {
        source.disconnect();
        this.activeSources = this.activeSources.filter((item) => item !== source);
        resolve(false);
      }
    });
  }

  private async playWavBufferViaHtmlAudio(
    wavBuffer: ArrayBuffer,
    cancelEpoch: number
  ): Promise<boolean> {
    if (
      typeof window === 'undefined' ||
      typeof Audio === 'undefined' ||
      typeof URL === 'undefined' ||
      typeof URL.createObjectURL !== 'function'
    ) {
      return false;
    }
    if (this.disposed || this.muted || this.ttsCancelEpoch !== cancelEpoch) {
      return true;
    }

    this.stopHtmlAudio();
    const blob = new Blob([wavBuffer], { type: 'audio/wav' });
    const blobUrl = URL.createObjectURL(blob);
    const audioEl = new Audio(blobUrl);
    audioEl.preload = 'auto';
    audioEl.playbackRate = 1;
    this.activeHtmlAudio = audioEl;
    this.activeHtmlAudioUrl = blobUrl;

    return new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (ok: boolean): void => {
        if (settled) {
          return;
        }
        settled = true;
        if (this.activeHtmlAudio === audioEl) {
          this.stopHtmlAudio();
        } else {
          try {
            URL.revokeObjectURL(blobUrl);
          } catch {
            // Ignore revoke error.
          }
        }
        if (this.activeSources.length === 0 && !this.activeHtmlAudio) {
          useVoiceStore.getState().setSpeaking(false);
          useVoiceStore.getState().setActiveWord('');
          this.callbacks.onSpeakingChange?.(false);
        }
        resolve(ok);
      };

      audioEl.onended = () => finish(true);
      audioEl.onerror = () => finish(false);

      useVoiceStore.getState().setSpeaking(true);
      this.callbacks.onSpeakingChange?.(true);

      void audioEl.play().catch(() => {
        finish(false);
      });
    });
  }

  private async speakViaServerRestFallback(
    text: string,
    locale: AppLocale,
    cancelEpoch: number,
    cacheKey?: string
  ): Promise<boolean> {
    if (this.disposed || this.muted || this.ttsCancelEpoch !== cancelEpoch) {
      return true;
    }

    this.restSpeakAbort?.abort();
    const ac = new AbortController();
    this.restSpeakAbort = ac;

    let wavBuffer: ArrayBuffer;
    try {
      wavBuffer = await fetchVoiceAudio(
        {
          text: text.slice(0, 600),
          language: locale,
          speechRate: this.speechRate,
        },
        ac.signal
      );
    } catch {
      return false;
    } finally {
      if (this.restSpeakAbort === ac) {
        this.restSpeakAbort = null;
      }
    }

    if (this.disposed || this.muted || this.ttsCancelEpoch !== cancelEpoch) {
      return true;
    }
    if (wavBuffer.byteLength < 44) {
      return false;
    }

    const playedWebAudio = await this.playWavBufferViaWebAudio(wavBuffer, cancelEpoch, cacheKey);
    if (playedWebAudio) {
      return true;
    }

    if (this.disposed || this.muted || this.ttsCancelEpoch !== cancelEpoch) {
      return true;
    }

    return this.playWavBufferViaHtmlAudio(wavBuffer, cancelEpoch);
  }

  private speakViaWebSpeechFallback(
    text: string,
    locale: AppLocale,
    priority: 'barge_in' | 'queue'
  ): Promise<void> {
    if (typeof window === 'undefined' || !('speechSynthesis' in window) || this.muted) {
      return Promise.resolve();
    }

    return new Promise<void>((resolve) => {
      try {
        if (priority === 'barge_in') {
          window.speechSynthesis.cancel();
        }
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = locale === 'de' ? 'de-DE' : 'en-US';
        utterance.rate = clampSpeechRate(this.speechRate);
        utterance.onstart = () => {
          useVoiceStore.getState().setSpeaking(true);
          this.callbacks.onSpeakingChange?.(true);
        };
        utterance.onboundary = (event) => {
          const slice = text.slice(event.charIndex).split(/\s+/).at(0)?.trim() ?? '';
          if (slice.length > 0) {
            useVoiceStore.getState().setActiveWord(slice);
            this.callbacks.onWord?.({
              word: slice,
              startS: (event.elapsedTime || 0) / 1000,
              stopS: (event.elapsedTime || 0) / 1000 + 0.2,
            });
          }
        };
        utterance.onend = () => {
          useVoiceStore.getState().setSpeaking(false);
          useVoiceStore.getState().setActiveWord('');
          this.callbacks.onSpeakingChange?.(false);
          resolve();
        };
        utterance.onerror = () => {
          useVoiceStore.getState().setSpeaking(false);
          this.callbacks.onSpeakingChange?.(false);
          resolve();
        };
        window.speechSynthesis.speak(utterance);
      } catch {
        resolve();
      }
    });
  }

  async speak(
    rawText: string,
    locale: AppLocale,
    priority: 'barge_in' | 'queue' = 'barge_in'
  ): Promise<void> {
    const text = rawText.trim();
    if (text.length === 0 || this.muted || this.disposed) {
      return;
    }

    useVoiceStore.getState().setLastSpokenText(text);

    const cancelEpoch = priority === 'barge_in' ? ++this.ttsCancelEpoch : this.ttsCancelEpoch;

    if (priority === 'barge_in') {
      this.pendingNext = null;
      this.settleAllWsAttempts('cancelled');
      this.stopScheduledAudio();
      // Gracefully end previous logical TTS request on server, purging its partial cache
      if (this.currentTtsReqId) {
        const cancelledId = this.currentTtsReqId;
        this.currentTtsReqId = null;
        this.pendingCacheChunks.delete(cancelledId);
        if (this.ttsWs && this.ttsWs.readyState === WebSocket.OPEN) {
          try {
            this.ttsWs.send(
              JSON.stringify({
                type: 'end_of_stream',
                client_req_id: cancelledId,
              })
            );
          } catch {
            // Ignore send failure on closing socket.
          }
        }
      }
    }

    // ALWAYS ensure AudioContext exists and attempt resume before playback
    const audioEnv = await this.ensureAudioContext();
    if (this.disposed || this.muted || this.ttsCancelEpoch !== cancelEpoch) {
      return;
    }

    const paddingBonus = mapSpeechRateToPaddingBonus(this.speechRate);
    const voiceId = resolveVoiceId(locale);
    const cacheKey =
      text.length <= MAX_CACHEABLE_LABEL_CHARS
        ? `${locale}:${voiceId}:${paddingBonus.toFixed(1)}:${text}`
        : undefined;

    if (cacheKey && audioEnv && audioEnv.ctx.state === 'running') {
      const cached = this.getLru(cacheKey);
      if (cached && cached.chunks.length > 0) {
        for (const chunk of cached.chunks) {
          this.schedulePcmChunk(chunk, cached.sampleRate);
        }
        for (const word of cached.words) {
          this.scheduleWordCallback(word);
        }
        return;
      }
    }

    // If WebAudio AudioContext is running, try live Gradium WS TTS first
    let wsOutcome: 'played' | 'fallback' | 'cancelled' = 'fallback';
    if (audioEnv && audioEnv.ctx.state === 'running') {
      const connected = await this.ensureTtsSocket(locale);
      if (this.disposed || this.muted || this.ttsCancelEpoch !== cancelEpoch) {
        return;
      }

      if (connected && this.ttsWs && this.ttsWs.readyState === WebSocket.OPEN) {
        // Strict server-slot guard: never exceed MAX_IN_FLIGHT_TTS_REQS (2), and serialize queued speech.
        if (
          this.inFlightReqIds.size >= GRADIUM_CONSTANTS.MAX_IN_FLIGHT_TTS_REQS ||
          (priority === 'queue' && this.currentTtsReqId !== null)
        ) {
          if (priority === 'barge_in') {
            for (const activeId of this.inFlightReqIds) {
              this.pendingCacheChunks.delete(activeId);
            }
          }
          this.pendingNext = { text, locale, priority };
          return;
        }

        this.ttsReqCounter += 1;
        const reqId = `ft-tts-${String(this.ttsReqCounter)}`;
        this.currentTtsReqId = reqId;
        this.inFlightReqIds.add(reqId);

        const safetyTimer = window.setTimeout(() => {
          if (this.currentTtsReqId === reqId) {
            this.currentTtsReqId = null;
          }
          this.settleWsAttempt(reqId, 'fallback');
          this.releaseInFlightSlot(reqId);
        }, IN_FLIGHT_TTS_TIMEOUT_MS);
        this.inFlightTimers.set(reqId, safetyTimer);

        if (cacheKey) {
          this.pendingCacheChunks.set(reqId, {
            key: cacheKey,
            chunks: [],
            words: [],
            sampleRate: DEFAULT_TTS_SAMPLE_RATE,
          });
        }

        wsOutcome = await new Promise<'played' | 'fallback' | 'cancelled'>((resolveAttempt) => {
          const firstAudioTimer = window.setTimeout(() => {
            if (this.currentTtsReqId === reqId) {
              this.currentTtsReqId = null;
            }
            this.settleWsAttempt(reqId, 'fallback');
            this.releaseInFlightSlot(reqId);
          }, FIRST_AUDIO_FALLBACK_TIMEOUT_MS);

          const attempt: ActiveWsTtsAttempt = {
            reqId,
            cancelEpoch,
            receivedAudio: false,
            sampleRate: DEFAULT_TTS_SAMPLE_RATE,
            firstAudioTimer,
            resolve: resolveAttempt,
            settled: false,
          };
          this.activeWsAttempts.set(reqId, attempt);

          try {
            // Send per-utterance `setup` WITH matching `client_req_id` so Gradium opens this logical session cleanly!
            const setupPayload: Record<string, unknown> = {
              type: 'setup',
              model_name: 'default',
              voice_id: voiceId,
              output_format: 'pcm',
              close_ws_on_eos: false,
              client_req_id: reqId,
              json_config: {
                padding_bonus: paddingBonus,
                rewrite_rules: locale,
              },
            };
            this.ttsWs?.send(JSON.stringify(setupPayload));
            this.ttsWs?.send(
              JSON.stringify({
                type: 'text',
                client_req_id: reqId,
                text: `${text} <flush>`,
              })
            );
            this.ttsWs?.send(
              JSON.stringify({
                type: 'end_of_stream',
                client_req_id: reqId,
              })
            );
          } catch {
            if (this.currentTtsReqId === reqId) {
              this.currentTtsReqId = null;
            }
            this.settleWsAttempt(reqId, 'fallback');
            this.releaseInFlightSlot(reqId);
          }
        });
      }
    }

    if (wsOutcome === 'played' || wsOutcome === 'cancelled') {
      return;
    }
    if (this.disposed || this.muted || this.ttsCancelEpoch !== cancelEpoch) {
      return;
    }

    // Bulletproof Server REST Fallback: POST /api/voice/speak -> real Gradium WAV (WebAudio or HTML5 Audio)
    const restPlayed = await this.speakViaServerRestFallback(text, locale, cancelEpoch, cacheKey);
    if (restPlayed) {
      return;
    }
    if (this.disposed || this.muted || this.ttsCancelEpoch !== cancelEpoch) {
      return;
    }

    // Last-resort offline fallback (only if the entire server is unreachable)
    await this.speakViaWebSpeechFallback(text, locale, priority);
  }

  stopSpeech(): void {
    this.ttsCancelEpoch += 1;
    this.pendingNext = null;
    this.settleAllWsAttempts('cancelled');
    if (this.currentTtsReqId) {
      const cancelledId = this.currentTtsReqId;
      this.currentTtsReqId = null;
      this.pendingCacheChunks.delete(cancelledId);
      if (this.ttsWs && this.ttsWs.readyState === WebSocket.OPEN) {
        try {
          this.ttsWs.send(
            JSON.stringify({
              type: 'end_of_stream',
              client_req_id: cancelledId,
            })
          );
        } catch {
          // Ignore send error.
        }
      }
    }
    this.pendingCacheChunks.clear();
    this.stopScheduledAudio();
  }

  private isSttSessionCurrent(sessionSeq: number): boolean {
    return !this.disposed && this.sttActive && this.sttSessionSeq === sessionSeq;
  }

  private startMediaRecorderCapture(stream: MediaStream): boolean {
    if (typeof MediaRecorder === 'undefined') {
      return false;
    }
    try {
      const candidates = [
        'audio/ogg;codecs=opus',
        'audio/ogg',
        'audio/webm;codecs=opus',
        'audio/webm',
      ];
      let chosenMime = '';
      for (const mime of candidates) {
        if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(mime)) {
          chosenMime = mime;
          break;
        }
      }
      const recorder = chosenMime
        ? new MediaRecorder(stream, { mimeType: chosenMime })
        : new MediaRecorder(stream);
      this.sttMediaChunks = [];
      this.sttMediaMimeType = recorder.mimeType || chosenMime || 'audio/webm';
      recorder.ondataavailable = (ev: BlobEvent) => {
        if (ev.data && ev.data.size > 0) {
          this.sttMediaChunks.push(ev.data);
        }
      };
      this.sttMediaStopPromise = new Promise<void>((resolve) => {
        recorder.onstop = () => resolve();
        recorder.onerror = () => resolve();
      });
      recorder.start(250);
      this.sttMediaRecorder = recorder;
      return true;
    } catch {
      this.sttMediaRecorder = null;
      this.sttMediaStopPromise = null;
      return false;
    }
  }

  async startHoldToAsk(
    locale: AppLocale,
    keywords?: readonly string[],
    options?: { bargeIn?: boolean; autoEndOnSilence?: boolean }
  ): Promise<void> {
    if (this.sttActive || this.disposed) {
      return;
    }

    if (options?.bargeIn !== false) {
      this.stopSpeech();
    }
    if (this.sttFlushResolve) {
      const resolvePending = this.sttFlushResolve;
      this.sttFlushResolve = null;
      resolvePending();
    }
    if (this.sttWs) {
      const staleWs = this.sttWs;
      this.sttWs = null;
      try {
        staleWs.onopen = null;
        staleWs.onmessage = null;
        staleWs.onerror = null;
        staleWs.onclose = null;
        if (staleWs.readyState === WebSocket.OPEN || staleWs.readyState === WebSocket.CONNECTING) {
          staleWs.close(1000, 'superseded');
        }
      } catch {
        // Ignore close error.
      }
    }
    const sessionSeq = ++this.sttSessionSeq;
    this.sttActive = true;
    this.sttLocale = locale;
    this.sttTokens = [];
    this.sttRecordedPcmChunks = [];
    this.sttRecordedPcmSamples = 0;
    this.sttRecordedSampleRate = 48_000;
    this.sttMediaRecorder = null;
    this.sttMediaChunks = [];
    this.sttMediaMimeType = '';
    this.sttMediaStopPromise = null;
    this.sttFlushSent = false;
    this.sttHeardSpeech = false;
    this.sttAutoEndOnSilence = options?.autoEndOnSilence === true;
    this.sttAutoTurnTriggered = false;
    this.fallbackTranscript = '';
    this.fallbackCommittedTranscript = '';
    useVoiceStore.getState().setListening(true);
    useVoiceStore.getState().setTranscript('');
    this.callbacks.onMicStateChange?.(true);

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      this.startWebSpeechRecognitionFallback(locale);
      return;
    }

    let acquiredStream: MediaStream | null = null;
    let openedWs: WebSocket | null = null;

    const cleanupLocalWs = (): void => {
      if (openedWs) {
        try {
          openedWs.onopen = null;
          openedWs.onmessage = null;
          openedWs.onerror = null;
          openedWs.onclose = null;
          if (openedWs.readyState === WebSocket.OPEN || openedWs.readyState === WebSocket.CONNECTING) {
            openedWs.close(1000, 'cancelled');
          }
        } catch {
          // Ignore close error.
        }
        if (this.sttWs === openedWs) {
          this.sttWs = null;
        }
        openedWs = null;
      }
    };

    const cleanupStream = (): void => {
      if (acquiredStream) {
        for (const track of acquiredStream.getTracks()) {
          track.stop();
        }
        if (this.sttStream === acquiredStream) {
          this.sttStream = null;
        }
        acquiredStream = null;
      }
    };

    try {
      // 1. Acquire microphone FIRST (so Android permission dialog never expires the ~5s Gradium WS token!)
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
        video: false,
      });
      acquiredStream = stream;

      if (!this.isSttSessionCurrent(sessionSeq)) {
        cleanupStream();
        return;
      }

      this.sttStream = stream;
      const audioEnv = await this.ensureAudioContext();

      if (!this.isSttSessionCurrent(sessionSeq)) {
        cleanupStream();
        return;
      }

      // 2. Start local audio capture IMMEDIATELY so zero speech is lost while WS connects
      //    (and so REST /api/voice/transcribe always has clean audio if WS fails or returns 0 tokens!)
      let workletCaptureActive = false;
      let negotiated = negotiateSttPcmFormat(48_000);

      if (audioEnv) {
        const { ctx } = audioEnv;
        negotiated = negotiateSttPcmFormat(ctx.sampleRate);
        this.sttRecordedSampleRate = negotiated.targetRate;

        if (ctx.audioWorklet) {
          try {
            await ctx.audioWorklet.addModule(WORKLET_URL);
          } catch {
            // Worklet module may already be loaded.
          }
        }

        if (!this.isSttSessionCurrent(sessionSeq)) {
          cleanupStream();
          return;
        }

        if (ctx.audioWorklet) {
          try {
            const source = ctx.createMediaStreamSource(stream);
            const worklet = new AudioWorkletNode(ctx, 'gradium-pcm-capture-processor', {
              numberOfInputs: 1,
              numberOfOutputs: 0,
              processorOptions: { chunkMs: 80 },
            });
            worklet.port.onmessage = (
              event: MessageEvent<{ type?: string; buffer?: ArrayBuffer; sampleRate?: number }>
            ) => {
              if (!this.isSttSessionCurrent(sessionSeq)) {
                return;
              }
              const data = event.data;
              if (!data || data.type !== 'pcm' || !data.buffer) {
                return;
              }

              const rawInt16 = new Int16Array(data.buffer);
              const pcm = negotiated.needsResample
                ? resampleInt16Linear(
                    rawInt16,
                    data.sampleRate ?? ctx.sampleRate,
                    negotiated.targetRate
                  )
                : rawInt16;

              // Retain EVERY PCM frame from millisecond zero (bounded to 60s) so quiet voices
              // and full spoken prompts NEVER lose opening words on REST WAV fallback.
              // Per Gradium STT docs, do NOT gate audio behind a second local RMS VAD.
              if (this.sttRecordedPcmSamples < MAX_RECORDED_PCM_SAMPLES) {
                this.sttRecordedPcmChunks.push(pcm);
                this.sttRecordedPcmSamples += pcm.length;
              }

              const activeWs = this.sttWs;
              if (activeWs && activeWs.readyState === WebSocket.OPEN) {
                const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
                try {
                  activeWs.send(
                    JSON.stringify({
                      type: 'audio',
                      audio: bytesToBase64(bytes),
                    })
                  );
                } catch {
                  // REST fallback buffer still holds complete audio.
                }
              }
            };
            source.connect(worklet);
            this.sttSource = source;
            this.sttWorklet = worklet;
            workletCaptureActive = true;
          } catch {
            workletCaptureActive = false;
          }
        }
      }

      if (!workletCaptureActive) {
        // Fallback local recorder (encoded to WAV on stop before calling POST /api/voice/transcribe)
        const recorderStarted = this.startMediaRecorderCapture(stream);
        if (!recorderStarted) {
          this.startWebSpeechRecognitionFallback(locale);
        }
        return;
      }

      // 3. Mint short-lived Gradium ASR token RIGHT BEFORE opening WebSocket
      let tokenResp: VoiceTokenResponse | null = null;
      try {
        tokenResp = await fetchVoiceToken({ channel: 'asr', language: locale });
      } catch {
        tokenResp = null;
      }

      if (!this.isSttSessionCurrent(sessionSeq)) {
        this.teardownSttAudio();
        cleanupStream();
        return;
      }

      if (!tokenResp) {
        // Keep worklet recording locally so stopHoldToAsk() automatically posts WAV to /api/voice/transcribe!
        return;
      }

      const cleanKeywords = sanitizeKeywords(keywords);
      let wsUrl: string;
      try {
        wsUrl = buildWsUrlWithToken(tokenResp);
      } catch {
        return;
      }

      const wsReady = await new Promise<WebSocket | null>((resolve) => {
        let settled = false;
        const finish = (sock: WebSocket | null): void => {
          if (!settled) {
            settled = true;
            resolve(sock);
          }
        };

        let ws: WebSocket;
        try {
          ws = new WebSocket(wsUrl);
        } catch {
          finish(null);
          return;
        }

        const timer = window.setTimeout(() => {
          try {
            ws.close();
          } catch {
            // Ignore close error.
          }
          finish(null);
        }, 4_500);

        ws.onopen = () => {
          if (!this.isSttSessionCurrent(sessionSeq)) {
            window.clearTimeout(timer);
            try {
              ws.close(1000, 'cancelled');
            } catch {
              // Ignore close error.
            }
            finish(null);
            return;
          }
          const jsonConfig: Record<string, unknown> = {
            language: locale,
            delay_in_frames: GRADIUM_CONSTANTS.STT_DELAY_FRAMES,
          };
          if (cleanKeywords.length > 0) {
            jsonConfig.keywords = {
              words: cleanKeywords,
              boost: 3,
            };
          }
          ws.send(
            JSON.stringify({
              type: 'setup',
              model_name: 'default',
              input_format: negotiated.format,
              json_config: jsonConfig,
            })
          );
        };

        ws.onmessage = (event) => {
          if (typeof event.data !== 'string') {
            return;
          }
          let parsed: unknown;
          try {
            parsed = JSON.parse(event.data);
          } catch {
            return;
          }
          if (!isPlainRecord(parsed)) {
            return;
          }
          const msg = parsed;
          if (msg.type === 'ready') {
            window.clearTimeout(timer);
            if (!this.isSttSessionCurrent(sessionSeq)) {
              try {
                ws.close(1000, 'cancelled');
              } catch {
                // Ignore close error.
              }
              finish(null);
              return;
            }
            this.sttWs = ws;
            const store = useVoiceStore.getState();
            store.setConnectionState(true, store.connectedTts);
            // Stream any pre-buffered PCM captured during WS handshake so the opening word is never clipped!
            for (const bufferedChunk of this.sttRecordedPcmChunks) {
              const bytes = new Uint8Array(
                bufferedChunk.buffer,
                bufferedChunk.byteOffset,
                bufferedChunk.byteLength
              );
              try {
                ws.send(JSON.stringify({ type: 'audio', audio: bytesToBase64(bytes) }));
              } catch {
                break;
              }
            }
            finish(ws);
            return;
          }
          if (this.disposed || this.sttWs !== ws) {
            return;
          }
          this.handleSttMessage(msg, ws);
        };

        ws.onerror = () => {
          window.clearTimeout(timer);
          finish(null);
        };
        ws.onclose = () => {
          window.clearTimeout(timer);
          if (this.sttWs === ws) {
            const store = useVoiceStore.getState();
            store.setConnectionState(false, store.connectedTts);
          }
          finish(null);
        };
      });
      openedWs = wsReady;

      if (!this.isSttSessionCurrent(sessionSeq)) {
        cleanupLocalWs();
        this.teardownSttAudio();
        cleanupStream();
        return;
      }

      if (wsReady) {
        this.sttWs = wsReady;
      }
      // Note: If wsReady is null, keep local worklet PCM recording alive so stopHoldToAsk()
      // transcribes cleanly via POST /api/voice/transcribe!
    } catch {
      cleanupLocalWs();
      if (this.sttSessionSeq === sessionSeq) {
        this.teardownSttAudio();
      }
      cleanupStream();
      if (this.isSttSessionCurrent(sessionSeq)) {
        const started = this.startWebSpeechRecognitionFallback(locale);
        if (!started) {
          this.sttActive = false;
          useVoiceStore.getState().setListening(false);
          this.callbacks.onMicStateChange?.(false);
        }
      }
    }
  }

  private handleSttMessage(msg: Record<string, unknown>, ws: WebSocket): void {
    const type = msg.type;
    if (type === 'text' && typeof msg.text === 'string') {
      const token = msg.text.trim();
      if (token.length > 0) {
        this.sttHeardSpeech = true;
        this.sttFlushSent = false;
        this.sttTokens.push(token);
        const joined = this.sttTokens.join(' ');
        useVoiceStore.getState().setTranscript(joined);
        this.callbacks.onTranscript?.(joined, false);
      }
      return;
    }

    // Semantic VAD turn-taking check (horizon_s: 2.0, inactivity_prob > 0.72 -> flush).
    // Only auto-flush when the caller explicitly opted into silence-ended turns (`autoEndOnSilence: true`);
    // otherwise keep streaming continuously until explicit `stopHoldToAsk()`.
    if (
      type === 'step' &&
      this.sttAutoEndOnSilence &&
      this.sttHeardSpeech &&
      !this.sttFlushSent
    ) {
      const vadList: readonly unknown[] = Array.isArray(msg.vad)
        ? msg.vad
        : Array.isArray(msg.steps)
          ? msg.steps
          : [];

      for (const entry of vadList) {
        if (!isPlainRecord(entry)) {
          continue;
        }
        const horizon =
          typeof entry.horizon_s === 'number' && Number.isFinite(entry.horizon_s)
            ? entry.horizon_s
            : -1;
        const inactivity =
          typeof entry.inactivity_prob === 'number' && Number.isFinite(entry.inactivity_prob)
            ? entry.inactivity_prob
            : 0;
        if (
          Math.abs(horizon - GRADIUM_CONSTANTS.VAD_HORIZON_S) <= 0.35 &&
          inactivity > GRADIUM_CONSTANTS.VAD_INACTIVITY_THRESHOLD
        ) {
          this.sttFlushSent = true;
          this.sttFlushId += 1;
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'flush', flush_id: this.sttFlushId }));
          }
          break;
        }
      }
      return;
    }

    if (type === 'flushed' || type === 'end_of_stream') {
      this.sttFlushResolve?.();
      this.sttFlushResolve = null;
      if (
        this.sttAutoEndOnSilence &&
        this.sttHeardSpeech &&
        !this.sttAutoTurnTriggered &&
        this.autoTurnEndCb
      ) {
        this.sttAutoTurnTriggered = true;
        this.autoTurnEndCb();
      }
    }
  }

  private startWebSpeechRecognitionFallback(locale: AppLocale): boolean {
    if (typeof window === 'undefined' || this.disposed || !this.sttActive) {
      return false;
    }
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const Ctor = win.SpeechRecognition ?? win.webkitSpeechRecognition;
    if (!Ctor) {
      return false;
    }
    try {
      const rec = new Ctor();
      let hadError = false;
      rec.lang = locale === 'de' ? 'de-DE' : 'en-US';
      rec.continuous = true;
      rec.interimResults = true;
      rec.onresult = (ev) => {
        const pieces: string[] = [];
        let sawFinal = false;
        for (let i = 0; i < ev.results.length; i += 1) {
          const res = ev.results[i];
          if (res?.isFinal) {
            sawFinal = true;
          }
          const alt = res?.item(0);
          if (alt?.transcript) {
            pieces.push(alt.transcript.trim());
          }
        }
        const liveTranscript = pieces.filter(Boolean).join(' ').trim();
        this.fallbackTranscript = [this.fallbackCommittedTranscript, liveTranscript]
          .filter(Boolean)
          .join(' ')
          .trim();
        useVoiceStore.getState().setTranscript(this.fallbackTranscript);
        this.callbacks.onTranscript?.(this.fallbackTranscript, sawFinal);
        if (
          this.sttAutoEndOnSilence &&
          sawFinal &&
          this.fallbackTranscript.length > 0 &&
          !this.sttAutoTurnTriggered &&
          this.autoTurnEndCb
        ) {
          this.sttAutoTurnTriggered = true;
          this.autoTurnEndCb();
        }
      };
      rec.onerror = () => {
        hadError = true;
      };
      rec.onend = () => {
        if (
          !hadError &&
          !this.disposed &&
          this.sttActive &&
          !this.sttAutoEndOnSilence &&
          this.fallbackRecognition === rec
        ) {
          this.fallbackCommittedTranscript = this.fallbackTranscript;
          try {
            rec.start();
          } catch {
            // Ignore restart failure if audio focus or permissions changed.
          }
        }
      };
      rec.start();
      this.fallbackRecognition = rec;
      return true;
    } catch {
      this.fallbackRecognition = null;
      return false;
    }
  }

  private teardownSttAudio(): void {
    if (this.sttWorklet) {
      try {
        this.sttWorklet.port.postMessage({ type: 'stop' });
        this.sttWorklet.disconnect();
      } catch {
        // Ignore worklet stop error.
      }
      this.sttWorklet = null;
    }
    if (this.sttSource) {
      try {
        this.sttSource.disconnect();
      } catch {
        // Ignore disconnect error.
      }
      this.sttSource = null;
    }
    if (this.sttStream) {
      for (const track of this.sttStream.getTracks()) {
        track.stop();
      }
      this.sttStream = null;
    }
  }

  private async transcribeRecordedFallback(locale: AppLocale): Promise<string> {
    // 1. Prefer captured PCM chunks -> deterministic 16-bit mono WAV (downsampled to 16 kHz when >20s or >4.4 MB) -> POST /api/voice/transcribe
    if (this.sttRecordedPcmSamples >= MIN_RECORDED_PCM_SAMPLES && this.sttRecordedPcmChunks.length > 0) {
      try {
        const wavBytes = encodeBoundedPcm16ToWav(
          this.sttRecordedPcmChunks,
          this.sttRecordedSampleRate
        );
        return await transcribeVoiceAudio(wavBytes, 'audio/wav', locale);
      } catch {
        // Fall through to MediaRecorder or Web Speech fallback
      }
    }

    // 2. Otherwise use MediaRecorder chunks (convert WebM -> WAV via AudioContext.decodeAudioData so Gradium always accepts it)
    if (this.sttMediaChunks.length > 0) {
      const mimeLower = this.sttMediaMimeType.toLowerCase();
      const recordedBlob = new Blob(this.sttMediaChunks, {
        type: this.sttMediaMimeType || 'audio/webm',
      });
      if (recordedBlob.size === 0) {
        return '';
      }

      if (mimeLower.startsWith('audio/ogg')) {
        try {
          return await transcribeVoiceAudio(recordedBlob, 'audio/ogg', locale);
        } catch {
          return '';
        }
      }

      if (mimeLower.startsWith('audio/wav')) {
        try {
          return await transcribeVoiceAudio(recordedBlob, 'audio/wav', locale);
        } catch {
          return '';
        }
      }

      // Decode WebM/MP4 blob into PCM -> clean bounded RIFF/WAV
      const ctx = this.getOrCreateAudioContextSync();
      if (ctx) {
        try {
          const rawArr = await recordedBlob.arrayBuffer();
          const decoded = await ctx.decodeAudioData(rawArr.slice(0));
          const channel = decoded.getChannelData(0);
          if (channel.length >= MIN_RECORDED_PCM_SAMPLES) {
            const wavBytes = encodeBoundedPcm16ToWav([float32ToInt16(channel)], decoded.sampleRate);
            return await transcribeVoiceAudio(wavBytes, 'audio/wav', locale);
          }
        } catch {
          // Fall through to raw webm upload attempt
        }
      }

      try {
        return await transcribeVoiceAudio(recordedBlob, 'audio/webm', locale);
      } catch {
        return '';
      }
    }

    return '';
  }

  async stopHoldToAsk(): Promise<string> {
    this.sttSessionSeq += 1;
    if (!this.sttActive) {
      return '';
    }
    this.sttActive = false;
    const sessionLocale = this.sttLocale;

    try {
      if (this.fallbackRecognition) {
        try {
          this.fallbackRecognition.stop();
        } catch {
          // Ignore fallback stop error.
        }
        this.fallbackRecognition = null;
      }

      // Stop MediaRecorder cleanly before releasing mic tracks so final data chunk is flushed
      if (this.sttMediaRecorder && this.sttMediaRecorder.state !== 'inactive') {
        const stopPromise = this.sttMediaStopPromise;
        try {
          this.sttMediaRecorder.stop();
        } catch {
          // Ignore stop error.
        }
        if (stopPromise) {
          await Promise.race([
            stopPromise,
            new Promise<void>((resolve) => window.setTimeout(resolve, 500)),
          ]);
        }
      }
      this.sttMediaRecorder = null;
      this.sttMediaStopPromise = null;

      // Stop mic tracks immediately before waiting for flushed transcript.
      this.teardownSttAudio();

      const ws = this.sttWs;
      if (ws && ws.readyState === WebSocket.OPEN) {
        await new Promise<void>((resolve) => {
          const timer = window.setTimeout(() => {
            this.sttFlushResolve = null;
            resolve();
          }, 1_800);
          this.sttFlushResolve = () => {
            window.clearTimeout(timer);
            resolve();
          };
          try {
            if (!this.sttFlushSent) {
              this.sttFlushSent = true;
              this.sttFlushId += 1;
              ws.send(JSON.stringify({ type: 'flush', flush_id: this.sttFlushId }));
            }
            ws.send(JSON.stringify({ type: 'end_of_stream' }));
          } catch {
            window.clearTimeout(timer);
            resolve();
          }
        });
        try {
          ws.close(1000, 'done');
        } catch {
          // Ignore close error.
        }
      } else if (ws && ws.readyState === WebSocket.CONNECTING) {
        try {
          ws.close(1000, 'cancelled');
        } catch {
          // Ignore close error.
        }
      }
      if (this.sttWs === ws) {
        this.sttWs = null;
      }

      let finalTranscript = this.sttTokens.join(' ').trim();

      // Bulletproof fallback: if WS STT produced nothing, send recorded WAV/Ogg to POST /api/voice/transcribe
      if (finalTranscript.length === 0) {
        finalTranscript = (await this.transcribeRecordedFallback(sessionLocale)).trim();
      }

      // Last-resort offline fallback: browser Web Speech API transcript
      if (finalTranscript.length === 0) {
        finalTranscript = this.fallbackTranscript.trim();
      }

      useVoiceStore.getState().setTranscript(finalTranscript);
      this.callbacks.onTranscript?.(finalTranscript, true);
      return finalTranscript;
    } finally {
      this.sttAutoEndOnSilence = false;
      this.sttRecordedPcmChunks = [];
      this.sttRecordedPcmSamples = 0;
      this.sttMediaChunks = [];
      this.fallbackCommittedTranscript = '';
      useVoiceStore.getState().setListening(false);
      const store = useVoiceStore.getState();
      store.setConnectionState(false, store.connectedTts);
      // Restore iOS Safari audioSession back to 'playback' loudspeaker immediately!
      this.callbacks.onMicStateChange?.(false);
    }
  }

  dispose(): void {
    this.disposed = true;
    this.sttSessionSeq += 1;
    this.stopSpeech();
    if (this.sttActive) {
      void this.stopHoldToAsk();
    }
    this.closeTtsSocket();
    this.ttsLruCache.clear();
    if (this.internalAudioCtx) {
      const ctx = this.internalAudioCtx;
      this.internalAudioCtx = null;
      void ctx.close().catch(() => undefined);
    }
  }
}
