import {
  GRADIUM_CONSTANTS,
  type AppLocale,
  type VoiceTokenResponse,
} from '@fingertip/shared';
import {
  fetchVoiceAudio,
  fetchVoiceToken,
} from '../platform/apiClient';
import {
  getPreferredAudioLatencyHint,
  subscribeExternalAudioMirror,
} from '../platform/audioSession';
import { isPlainRecord } from '../platform/wsGuards';
import { useVoiceStore } from '../state/voiceStore';

export interface WordTiming {
  readonly word: string;
  readonly startS: number;
  readonly stopS: number;
}

export interface GradiumClientCallbacks {
  readonly onSpeakingChange?: (speaking: boolean) => void;
  readonly onWord?: (timing: WordTiming) => void;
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

const MAX_TTS_LRU_ENTRIES = 64;
const MAX_CACHEABLE_LABEL_CHARS = 48;
const TTS_ROTATE_MS = GRADIUM_CONSTANTS.TTS_ROTATE_SECONDS * 1_000;
const IN_FLIGHT_TTS_TIMEOUT_MS = 15_000;
const FIRST_AUDIO_FALLBACK_TIMEOUT_MS = 3_000;
const DEFAULT_TTS_SAMPLE_RATE = 48_000;
const MIN_SPEECH_RATE = 0.8;
const MAX_SPEECH_RATE = 2.5;
const DEFAULT_SPEECH_RATE = 1.0;
const MIN_GRADIUM_PADDING_BONUS = -2.0;
const MAX_GRADIUM_PADDING_BONUS = 0.8;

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

function resolveVoiceId(_locale: AppLocale, tokenVoiceId?: string): string {
  if (tokenVoiceId && tokenVoiceId.trim().length > 0) {
    return tokenVoiceId.trim();
  }
  return GRADIUM_CONSTANTS.VOICES.enPrimary;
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

/**
 * English Gradium Realtime TTS client hardened for Android WebView / Pixel 11 Pro:
 * - Dedicated fallback AudioContext + automatic ctx.resume() (zero silent playback)
 * - Multiplexed Gradium WS TTS sending per-request `setup` + `text` + `end_of_stream` with matching `client_req_id`
 *   at native 48 kHz (`output_format: "pcm"`) so every utterance works and switches voice/rate cleanly
 * - Zero-silence guarantee: WS error/close/3s-timeout/0-frames automatically falls back to `POST /api/voice/speak`
 *   (Gradium REST WAV) played via WebAudio `decodeAudioData` -> HTML5 `Audio` Blob URL -> browser `speechSynthesis`
 * - Clean barge-in cancellation stopping WebAudio nodes, HTML5 Audio, in-flight fetch, and Web Speech immediately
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
  private isSpeaking = false;
  private muted = false;
  private disposed = false;
  private unsubscribeExternalMirror: (() => void) | null = null;

  constructor(
    audioCtxProvider: () => AudioContext | null,
    audioOutputProvider: () => AudioNode | null,
    callbacks: GradiumClientCallbacks = {}
  ) {
    this.audioCtxProvider = audioCtxProvider;
    this.audioOutputProvider = audioOutputProvider;
    this.callbacks = callbacks;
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
      this.internalAudioCtx = new AudioCtxCtor({ latencyHint: getPreferredAudioLatencyHint() });
      this.unsubscribeExternalMirror ??= subscribeExternalAudioMirror(() => {
        if (!this.disposed && this.internalAudioCtx) {
          const staleCtx = this.internalAudioCtx;
          this.internalAudioCtx = null;
          this.stopScheduledAudio();
          void staleCtx.close().catch(() => undefined);
        }
      });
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

  private notifySpeakingChange(speaking: boolean): void {
    if (this.isSpeaking === speaking) {
      return;
    }
    this.isSpeaking = speaking;
    useVoiceStore.getState().setSpeaking(speaking);
    this.callbacks.onSpeakingChange?.(speaking);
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
    this.notifySpeakingChange(false);
  }

  private schedulePcmChunk(samples: Float32Array, sampleRate: number): boolean {
    const ctx = this.getOrCreateAudioContextSync();
    if (!ctx || ctx.state === 'closed' || samples.length === 0 || this.muted) {
      return false;
    }
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }
    if (ctx.state !== 'running') {
      return false;
    }
    const providedOutput = this.audioOutputProvider();
    const output =
      providedOutput && providedOutput.context === ctx ? providedOutput : ctx.destination;

    const safeRate =
      Number.isFinite(sampleRate) && sampleRate >= 8_000 && sampleRate <= 96_000
        ? sampleRate
        : DEFAULT_TTS_SAMPLE_RATE;

    let buffer: AudioBuffer;
    let source: AudioBufferSourceNode;
    try {
      buffer = ctx.createBuffer(1, samples.length, safeRate);
      buffer.copyToChannel(new Float32Array(samples), 0);

      source = ctx.createBufferSource();
      source.buffer = buffer;
      // Keep Web Audio playbackRate fixed at 1 so Gradium's pitch-preserved padding_bonus controls tempo without helium shift.
      source.playbackRate.value = 1;
      source.connect(output);
    } catch {
      return false;
    }

    const now = ctx.currentTime;
    const prevScheduledEndTime = this.scheduledEndTime;
    const prevPlaybackStartTime = this.activePlaybackStartTime;
    const startAt = Math.max(now + 0.008, this.scheduledEndTime);
    if (this.activeSources.length === 0) {
      this.activePlaybackStartTime = startAt;
    }
    this.scheduledEndTime = startAt + buffer.duration;
    this.activeSources.push(source);

    source.onended = () => {
      try {
        source.disconnect();
      } catch {
        // Ignore disconnect error.
      }
      this.activeSources = this.activeSources.filter((item) => item !== source);
      if (this.activeSources.length === 0 && !this.activeHtmlAudio) {
        this.notifySpeakingChange(false);
      }
    };

    try {
      source.start(startAt);
    } catch {
      source.onended = null;
      try {
        source.disconnect();
      } catch {
        // Ignore disconnect error.
      }
      this.activeSources = this.activeSources.filter((item) => item !== source);
      this.scheduledEndTime = prevScheduledEndTime;
      this.activePlaybackStartTime = prevPlaybackStartTime;
      if (this.activeSources.length === 0 && !this.activeHtmlAudio) {
        this.notifySpeakingChange(false);
      }
      return false;
    }

    if (this.activeSources.length > 0) {
      this.notifySpeakingChange(true);
    }
    return true;
  }

  private scheduleWordCallback(timing: WordTiming): void {
    const onWord = this.callbacks.onWord;
    if (!onWord) {
      return;
    }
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
      onWord(timing);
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
  }

  /**
   * Opens and maintains a multiplexed Gradium TTS WebSocket.
   * Note: We intentionally do NOT send an anonymous `setup` on `onopen`; each logical
   * utterance sends its own `setup` + `text` + `end_of_stream` with a unique `client_req_id`
   * (so Gradium matches the logical session cleanly and supports instant voice/rate switching).
   */
  private async ensureTtsSocket(_locale: AppLocale): Promise<boolean> {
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
        tokenResp = await fetchVoiceToken({ channel: 'tts', language: 'en' });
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
        this.notifySpeakingChange(true);
      }
      this.scheduledEndTime = startAt + decodedBuffer.duration;
      this.activeSources.push(source);

      source.onended = () => {
        source.disconnect();
        this.activeSources = this.activeSources.filter((item) => item !== source);
        if (this.activeSources.length === 0 && !this.activeHtmlAudio) {
          this.notifySpeakingChange(false);
        }
        resolve(true);
      };

      try {
        source.start(startAt);
      } catch {
        source.disconnect();
        this.activeSources = this.activeSources.filter((item) => item !== source);
        if (this.activeSources.length === 0 && !this.activeHtmlAudio) {
          this.notifySpeakingChange(false);
        }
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
          this.notifySpeakingChange(false);
        }
        resolve(ok);
      };

      audioEl.onended = () => finish(true);
      audioEl.onerror = () => finish(false);

      this.notifySpeakingChange(true);

      void audioEl.play().catch(() => {
        finish(false);
      });
    });
  }

  private async speakViaServerRestFallback(
    text: string,
    _locale: AppLocale,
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
          language: 'en',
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
    _locale: AppLocale,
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
        utterance.lang = 'en-US';
        utterance.rate = clampSpeechRate(this.speechRate);
        utterance.onstart = () => {
          this.notifySpeakingChange(true);
        };
        utterance.onboundary = (event) => {
          const slice = text.slice(event.charIndex).split(/\s+/).at(0)?.trim() ?? '';
          if (slice.length > 0) {
            this.callbacks.onWord?.({
              word: slice,
              startS: (event.elapsedTime || 0) / 1000,
              stopS: (event.elapsedTime || 0) / 1000 + 0.2,
            });
          }
        };
        utterance.onend = () => {
          this.notifySpeakingChange(false);
          resolve();
        };
        utterance.onerror = () => {
          this.notifySpeakingChange(false);
          resolve();
        };
        window.speechSynthesis.speak(utterance);
      } catch {
        this.notifySpeakingChange(false);
        resolve();
      }
    });
  }

  async speak(
    rawText: string,
    _locale: AppLocale,
    priority: 'barge_in' | 'queue' = 'barge_in'
  ): Promise<void> {
    const locale: AppLocale = 'en';
    const text = rawText.trim();
    if (text.length === 0 || this.muted || this.disposed) {
      return;
    }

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

  dispose(): void {
    this.disposed = true;
    this.unsubscribeExternalMirror?.();
    this.unsubscribeExternalMirror = null;
    this.stopSpeech();
    this.closeTtsSocket();
    this.ttsLruCache.clear();
    if (this.internalAudioCtx) {
      const ctx = this.internalAudioCtx;
      this.internalAudioCtx = null;
      void ctx.close().catch(() => undefined);
    }
  }
}
