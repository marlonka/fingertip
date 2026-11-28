import {
  GRADIUM_CONSTANTS,
  type AppLocale,
  type VoiceTokenResponse,
} from '@fingertip/shared';
import { fetchVoiceToken } from '../platform/apiClient';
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

type GradiumPcmFormat = 'pcm_48000' | 'pcm_44100' | 'pcm_24000' | 'pcm_16000';

const MAX_TTS_LRU_ENTRIES = 64;
const MAX_CACHEABLE_LABEL_CHARS = 48;
const TTS_ROTATE_MS = GRADIUM_CONSTANTS.TTS_ROTATE_SECONDS * 1_000;
const IN_FLIGHT_TTS_TIMEOUT_MS = 15_000;
const WORKLET_URL = '/worklets/tactile-friction.js';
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
      ? baseBonus + ((DEFAULT_SPEECH_RATE - clamped) / (DEFAULT_SPEECH_RATE - MIN_SPEECH_RATE)) * (MAX_GRADIUM_PADDING_BONUS - baseBonus)
      : baseBonus + ((clamped - DEFAULT_SPEECH_RATE) / (MAX_SPEECH_RATE - DEFAULT_SPEECH_RATE)) * (MIN_GRADIUM_PADDING_BONUS - baseBonus);
  return Math.round(Math.min(MAX_GRADIUM_PADDING_BONUS, Math.max(MIN_GRADIUM_PADDING_BONUS, raw)) * 100) / 100;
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

function decodePcm16OrWavToFloat32(bytes: Uint8Array, defaultSampleRate: number): {
  samples: Float32Array;
  sampleRate: number;
} {
  let offset = 0;
  let sampleRate = defaultSampleRate;

  // Detect optional RIFF/WAVE header (44+ bytes)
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
  }

  const byteCount = bytes.byteLength - offset;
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
 * Bilingual (DE/EN) Gradium Realtime TTS + STT WebSocket client with:
 * - Server-minted short-lived token via POST /api/voice/token (zero client secrets)
 * - Dynamic ctx.sampleRate STT negotiation (pcm_48000/44100/24000/16000) + hardware AEC
 * - Semantic VAD (horizon_s: 2.0, inactivity_prob > 0.72 -> flush -> flushed)
 * - TTS json_config placement (padding_bonus: -0.8, rewrite_rules), close_ws_on_eos: false
 * - <flush> barge-in, inFlightReqIds <= 2, 240s proactive WS rotation, Tier-2 LRU cache
 * - Word-level start_s/stop_s contour sync + graceful Web Speech API offline fallback
 */
export class GradiumClient {
  private readonly callbacks: GradiumClientCallbacks;
  private audioCtxProvider: () => AudioContext | null;
  private audioOutputProvider: () => AudioNode | null;

  private ttsWs: WebSocket | null = null;
  private ttsLocale: AppLocale | null = null;
  private ttsVoiceId = '';
  private ttsConnectedAtMs = 0;
  private ttsSampleRate = 24_000;
  private ttsReqCounter = 0;
  private ttsCancelEpoch = 0;
  private ttsConnectEpoch = 0;
  private ttsConnectPromise: Promise<boolean> | null = null;
  private ttsConnectLocale: AppLocale | null = null;
  private ttsConnectPronunciationId: string | undefined = undefined;
  private ttsConnectPaddingBonus: number | null = null;
  private currentTtsReqId: string | null = null;
  private readonly inFlightReqIds = new Set<string>();
  private readonly inFlightTimers = new Map<string, number>();
  private pendingNext: { text: string; locale: AppLocale; priority: 'barge_in' | 'queue' } | null =
    null;
  private readonly ttsLruCache = new Map<string, CachedTtsEntry>();
  private readonly pendingCacheChunks = new Map<string, { key: string; chunks: Float32Array[]; words: WordTiming[]; sampleRate: number }>();

  private activeSources: AudioBufferSourceNode[] = [];
  private scheduledEndTime = 0;
  private activePlaybackStartTime = 0;
  private speechRate = DEFAULT_SPEECH_RATE;
  private ttsSocketPaddingBonus: number = GRADIUM_CONSTANTS.DEFAULT_PADDING_BONUS;
  private wordTimers: number[] = [];
  private muted = false;
  private disposed = false;

  // STT session state
  private sttActive = false;
  private sttSessionSeq = 0;
  private sttWs: WebSocket | null = null;
  private sttStream: MediaStream | null = null;
  private sttSource: MediaStreamAudioSourceNode | null = null;
  private sttWorklet: AudioWorkletNode | null = null;
  private sttTokens: string[] = [];
  private sttFlushResolve: (() => void) | null = null;
  private sttFlushSent = false;
  private sttHeardSpeech = false;
  private sttFlushId = 0;
  private fallbackRecognition: SpeechRecognitionLike | null = null;
  private fallbackTranscript = '';

  constructor(
    audioCtxProvider: () => AudioContext | null,
    audioOutputProvider: () => AudioNode | null,
    callbacks: GradiumClientCallbacks = {}
  ) {
    this.audioCtxProvider = audioCtxProvider;
    this.audioOutputProvider = audioOutputProvider;
    this.callbacks = callbacks;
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
   * Rotates Gradium TTS WebSocket with pitch-preserved json_config.padding_bonus on the next utterance
   * and drives pitch-preserving Web Speech API utterance.rate when offline.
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

  private stopScheduledAudio(): void {
    this.clearWordTimers();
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

  private schedulePcmChunk(samples: Float32Array, sampleRate: number): void {
    const ctx = this.audioCtxProvider();
    if (!ctx || samples.length === 0 || this.muted) {
      return;
    }
    const output = this.audioOutputProvider() ?? ctx.destination;
    const buffer = ctx.createBuffer(1, samples.length, sampleRate);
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
      if (this.activeSources.length === 0) {
        useVoiceStore.getState().setSpeaking(false);
        useVoiceStore.getState().setActiveWord('');
        this.callbacks.onSpeakingChange?.(false);
      }
    };

    source.start(startAt);
  }

  private scheduleWordCallback(timing: WordTiming): void {
    const ctx = this.audioCtxProvider();
    const delayMs =
      ctx && this.activePlaybackStartTime > 0
        ? Math.max(0, Math.round((this.activePlaybackStartTime + timing.startS - ctx.currentTime) * 1000))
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
    this.ttsConnectLocale = null;
    this.ttsConnectPronunciationId = undefined;
    this.ttsConnectPaddingBonus = null;
    if (this.ttsWs) {
      try {
        this.ttsWs.onopen = null;
        this.ttsWs.onmessage = null;
        this.ttsWs.onerror = null;
        this.ttsWs.onclose = null;
        if (this.ttsWs.readyState === WebSocket.OPEN || this.ttsWs.readyState === WebSocket.CONNECTING) {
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
    this.ttsConnectedAtMs = 0;
    const store = useVoiceStore.getState();
    store.setConnectionState(store.connectedAsr, false);
  }

  private async ensureTtsSocket(locale: AppLocale, pronunciationId?: string): Promise<boolean> {
    if (this.disposed) {
      return false;
    }

    const now = Date.now();
    const expired = this.ttsConnectedAtMs > 0 && now - this.ttsConnectedAtMs >= TTS_ROTATE_MS;
    const localeChanged = this.ttsLocale !== null && this.ttsLocale !== locale;
    const targetPaddingBonus = mapSpeechRateToPaddingBonus(this.speechRate);
    const paddingBonusChanged =
      Math.abs(targetPaddingBonus - this.ttsSocketPaddingBonus) > 0.05;

    if (
      this.ttsWs &&
      this.ttsWs.readyState === WebSocket.OPEN &&
      !expired &&
      !localeChanged &&
      !paddingBonusChanged
    ) {
      return true;
    }

    if (
      this.ttsConnectPromise &&
      this.ttsConnectLocale === locale &&
      this.ttsConnectPronunciationId === pronunciationId &&
      this.ttsConnectPaddingBonus !== null &&
      Math.abs(targetPaddingBonus - this.ttsConnectPaddingBonus) <= 0.05
    ) {
      return this.ttsConnectPromise;
    }

    if (this.ttsWs || this.ttsConnectPromise) {
      this.closeTtsSocket();
    }

    const connectEpoch = ++this.ttsConnectEpoch;
    this.ttsConnectLocale = locale;
    this.ttsConnectPronunciationId = pronunciationId;
    this.ttsConnectPaddingBonus = targetPaddingBonus;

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

      const voiceId = resolveVoiceId(locale, tokenResp.voiceId);
      let wsUrl: string;
      try {
        wsUrl = buildWsUrlWithToken(tokenResp);
      } catch {
        return false;
      }

      const paddingBonus = mapSpeechRateToPaddingBonus(this.speechRate);

      return new Promise<boolean>((resolve) => {
        let settled = false;
        const finish = (ok: boolean): void => {
          if (!settled) {
            settled = true;
            resolve(ok);
          }
        };

        const ws = new WebSocket(wsUrl);
        const timer = window.setTimeout(() => {
          try {
            ws.close();
          } catch {
            // Ignore close error.
          }
          finish(false);
        }, 6_000);

        ws.onopen = () => {
          if (this.disposed || this.ttsConnectEpoch !== connectEpoch) {
            window.clearTimeout(timer);
            try {
              ws.close(1000, 'cancelled');
            } catch {
              // Ignore close error.
            }
            finish(false);
            return;
          }
          const cleanPronunciationId = pronunciationId?.trim();
          const setupPayload: Record<string, unknown> = {
            type: 'setup',
            model_name: 'default',
            voice_id: voiceId,
            output_format: 'pcm_24000',
            close_ws_on_eos: false,
            json_config: {
              padding_bonus: paddingBonus,
              rewrite_rules: locale,
            },
          };
          // Omit pronunciation_id unless strictly non-empty (sending "" or null triggers 422).
          if (cleanPronunciationId && cleanPronunciationId.length > 0) {
            setupPayload.pronunciation_id = cleanPronunciationId;
          }
          ws.send(JSON.stringify(setupPayload));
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

          const type = msg.type;
          if (type === 'ready') {
            window.clearTimeout(timer);
            if (this.disposed || this.ttsConnectEpoch !== connectEpoch) {
              try {
                ws.close(1000, 'disposed');
              } catch {
                // Ignore close error.
              }
              finish(false);
              return;
            }
            if (
              typeof msg.sample_rate === 'number' &&
              Number.isFinite(msg.sample_rate) &&
              msg.sample_rate >= 8_000 &&
              msg.sample_rate <= 96_000
            ) {
              this.ttsSampleRate = msg.sample_rate;
            } else {
              this.ttsSampleRate = 24_000;
            }
            this.ttsWs = ws;
            this.ttsLocale = locale;
            this.ttsVoiceId = voiceId;
            this.ttsSocketPaddingBonus = paddingBonus;
            this.ttsConnectedAtMs = Date.now();
            const store = useVoiceStore.getState();
            store.setConnectionState(store.connectedAsr, true);
            finish(true);
            return;
          }

          if (this.disposed || this.ttsWs !== ws) {
            return;
          }
          this.handleTtsMessage(msg);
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
            const store = useVoiceStore.getState();
            store.setConnectionState(store.connectedAsr, false);
          }
          finish(false);
        };
      });
    })().finally(() => {
      if (this.ttsConnectEpoch === connectEpoch) {
        this.ttsConnectPromise = null;
        this.ttsConnectLocale = null;
        this.ttsConnectPronunciationId = undefined;
        this.ttsConnectPaddingBonus = null;
      }
    });

    this.ttsConnectPromise = connectPromise;
    return connectPromise;
  }

  private handleTtsMessage(msg: Record<string, unknown>): void {
    const type = msg.type;
    const explicitReqId = typeof msg.client_req_id === 'string' ? msg.client_req_id : null;
    const reqId = explicitReqId ?? this.currentTtsReqId;
    const isCurrent =
      this.currentTtsReqId !== null &&
      (explicitReqId === null || explicitReqId === this.currentTtsReqId);

    if (type === 'audio' && typeof msg.audio === 'string') {
      const bytes = base64ToUint8Array(msg.audio);
      if (bytes.byteLength === 0) {
        return;
      }
      const decoded = decodePcm16OrWavToFloat32(bytes, this.ttsSampleRate);
      if (reqId) {
        const pending = this.pendingCacheChunks.get(reqId);
        if (pending) {
          pending.chunks.push(decoded.samples);
        }
      }
      if (isCurrent) {
        this.schedulePcmChunk(decoded.samples, decoded.sampleRate);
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
        this.releaseInFlightSlot(finishedReqId);
      }
    }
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
      this.stopScheduledAudio();
      // Gracefully end previous logical TTS request on server, purging its partial cache
      // while keeping its reqId in `inFlightReqIds` until server `end_of_stream`/error/timeout.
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

    const cacheBonusKey = mapSpeechRateToPaddingBonus(this.speechRate).toFixed(1);
    const voiceKey = `${locale}:${resolveVoiceId(locale, this.ttsVoiceId)}:${cacheBonusKey}:${text}`;
    if (text.length <= MAX_CACHEABLE_LABEL_CHARS) {
      const cached = this.getLru(voiceKey);
      if (cached) {
        for (const chunk of cached.chunks) {
          this.schedulePcmChunk(chunk, cached.sampleRate);
        }
        for (const word of cached.words) {
          this.scheduleWordCallback(word);
        }
        return;
      }
    }

    const connected = await this.ensureTtsSocket(locale);
    if (this.disposed || this.muted || this.ttsCancelEpoch !== cancelEpoch) {
      return;
    }
    if (!connected || !this.ttsWs || this.ttsWs.readyState !== WebSocket.OPEN) {
      await this.speakViaWebSpeechFallback(text, locale, priority);
      return;
    }

    // Strict server-slot guard: never exceed MAX_IN_FLIGHT_TTS_REQS (2); coalesce onto pendingNext.
    if (this.inFlightReqIds.size >= GRADIUM_CONSTANTS.MAX_IN_FLIGHT_TTS_REQS) {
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
      this.releaseInFlightSlot(reqId);
    }, IN_FLIGHT_TTS_TIMEOUT_MS);
    this.inFlightTimers.set(reqId, safetyTimer);

    if (text.length <= MAX_CACHEABLE_LABEL_CHARS) {
      this.pendingCacheChunks.set(reqId, {
        key: `${locale}:${this.ttsVoiceId}:${this.ttsSocketPaddingBonus.toFixed(1)}:${text}`,
        chunks: [],
        words: [],
        sampleRate: this.ttsSampleRate,
      });
    }

    try {
      this.ttsWs.send(
        JSON.stringify({
          type: 'text',
          client_req_id: reqId,
          text: `${text} <flush>`,
        })
      );
      this.ttsWs.send(
        JSON.stringify({
          type: 'end_of_stream',
          client_req_id: reqId,
        })
      );
    } catch {
      if (this.currentTtsReqId === reqId) {
        this.currentTtsReqId = null;
      }
      this.releaseInFlightSlot(reqId);
      await this.speakViaWebSpeechFallback(text, locale, priority);
    }
  }

  stopSpeech(): void {
    this.ttsCancelEpoch += 1;
    this.pendingNext = null;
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

  async startHoldToAsk(locale: AppLocale, keywords?: readonly string[]): Promise<void> {
    if (this.sttActive || this.disposed) {
      return;
    }

    this.stopSpeech();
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
    this.sttTokens = [];
    this.sttFlushSent = false;
    this.sttHeardSpeech = false;
    this.fallbackTranscript = '';
    useVoiceStore.getState().setListening(true);
    useVoiceStore.getState().setTranscript('');
    this.callbacks.onMicStateChange?.(true);

    // Try Gradium Realtime STT WebSocket first
    let tokenResp: VoiceTokenResponse | null = null;
    try {
      tokenResp = await fetchVoiceToken({ channel: 'asr', language: locale });
    } catch {
      tokenResp = null;
    }

    if (!this.isSttSessionCurrent(sessionSeq)) {
      return;
    }

    if (!tokenResp || !navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      this.startWebSpeechRecognitionFallback(locale);
      return;
    }

    let acquiredStream: MediaStream | null = null;
    let openedWs: WebSocket | null = null;

    const cleanupLocalResources = (): void => {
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
        cleanupLocalResources();
        return;
      }

      this.sttStream = stream;
      const ctx = this.audioCtxProvider();
      if (!ctx) {
        throw new Error('AudioContext unavailable');
      }

      if (ctx.state === 'suspended') {
        await ctx.resume();
      }

      if (!this.isSttSessionCurrent(sessionSeq)) {
        cleanupLocalResources();
        return;
      }

      const negotiated = negotiateSttPcmFormat(ctx.sampleRate);
      const cleanKeywords = sanitizeKeywords(keywords);
      const wsUrl = buildWsUrlWithToken(tokenResp);

      const wsReady = await new Promise<WebSocket | null>((resolve) => {
        let settled = false;
        const finish = (sock: WebSocket | null): void => {
          if (!settled) {
            settled = true;
            resolve(sock);
          }
        };

        const ws = new WebSocket(wsUrl);
        const timer = window.setTimeout(() => {
          try {
            ws.close();
          } catch {
            // Ignore close error.
          }
          finish(null);
        }, 5_000);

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
        cleanupLocalResources();
        return;
      }

      if (!wsReady) {
        cleanupLocalResources();
        this.teardownSttAudio();
        if (this.isSttSessionCurrent(sessionSeq)) {
          this.startWebSpeechRecognitionFallback(locale);
        }
        return;
      }

      this.sttWs = wsReady;

      // Ensure static worklet is loaded (CSP worker-src 'self')
      if (ctx.audioWorklet) {
        try {
          await ctx.audioWorklet.addModule(WORKLET_URL);
        } catch {
          // Worklet module may already be loaded.
        }
      }

      if (!this.isSttSessionCurrent(sessionSeq)) {
        cleanupLocalResources();
        this.teardownSttAudio();
        return;
      }

      const source = ctx.createMediaStreamSource(stream);
      this.sttSource = source;

      if (ctx.audioWorklet) {
        const worklet = new AudioWorkletNode(ctx, 'gradium-pcm-capture-processor', {
          numberOfInputs: 1,
          numberOfOutputs: 0,
          processorOptions: { chunkMs: 80 },
        });
        worklet.port.onmessage = (event: MessageEvent<{ type?: string; buffer?: ArrayBuffer; sampleRate?: number }>) => {
          if (
            !this.isSttSessionCurrent(sessionSeq) ||
            this.sttWs !== wsReady ||
            wsReady.readyState !== WebSocket.OPEN
          ) {
            return;
          }
          const data = event.data;
          if (!data || data.type !== 'pcm' || !data.buffer) {
            return;
          }
          const rawInt16 = new Int16Array(data.buffer);
          const pcm = negotiated.needsResample
            ? resampleInt16Linear(rawInt16, data.sampleRate ?? ctx.sampleRate, negotiated.targetRate)
            : rawInt16;
          const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
          wsReady.send(
            JSON.stringify({
              type: 'audio',
              audio: bytesToBase64(bytes),
            })
          );
        };
        source.connect(worklet);
        this.sttWorklet = worklet;
      }
    } catch {
      cleanupLocalResources();
      if (this.sttSessionSeq === sessionSeq) {
        this.teardownSttAudio();
      }
      if (this.isSttSessionCurrent(sessionSeq)) {
        this.startWebSpeechRecognitionFallback(locale);
      }
    }
  }

  private handleSttMessage(msg: Record<string, unknown>, ws: WebSocket): void {
    const type = msg.type;
    if (type === 'text' && typeof msg.text === 'string') {
      const token = msg.text.trim();
      if (token.length > 0) {
        this.sttHeardSpeech = true;
        this.sttTokens.push(token);
        const joined = this.sttTokens.join(' ');
        useVoiceStore.getState().setTranscript(joined);
        this.callbacks.onTranscript?.(joined, false);
      }
      return;
    }

    // Semantic VAD turn-taking check (horizon_s: 2.0, inactivity_prob > 0.72 -> flush)
    if (type === 'step' && this.sttHeardSpeech && !this.sttFlushSent) {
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
    }
  }

  private startWebSpeechRecognitionFallback(locale: AppLocale): void {
    if (typeof window === 'undefined' || this.disposed || !this.sttActive) {
      return;
    }
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const Ctor = win.SpeechRecognition ?? win.webkitSpeechRecognition;
    if (!Ctor) {
      return;
    }
    try {
      const rec = new Ctor();
      rec.lang = locale === 'de' ? 'de-DE' : 'en-US';
      rec.continuous = true;
      rec.interimResults = true;
      rec.onresult = (ev) => {
        const pieces: string[] = [];
        for (let i = 0; i < ev.results.length; i += 1) {
          const res = ev.results[i];
          const alt = res?.item(0);
          if (alt?.transcript) {
            pieces.push(alt.transcript.trim());
          }
        }
        this.fallbackTranscript = pieces.filter(Boolean).join(' ').trim();
        useVoiceStore.getState().setTranscript(this.fallbackTranscript);
        this.callbacks.onTranscript?.(this.fallbackTranscript, false);
      };
      rec.onerror = () => undefined;
      rec.start();
      this.fallbackRecognition = rec;
    } catch {
      this.fallbackRecognition = null;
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

  async stopHoldToAsk(): Promise<string> {
    this.sttSessionSeq += 1;
    if (!this.sttActive) {
      return '';
    }
    this.sttActive = false;

    try {
      if (this.fallbackRecognition) {
        try {
          this.fallbackRecognition.stop();
        } catch {
          // Ignore fallback stop error.
        }
        this.fallbackRecognition = null;
      }

      // Stop mic tracks immediately before waiting for flushed transcript.
      this.teardownSttAudio();

      const ws = this.sttWs;
      if (ws && ws.readyState === WebSocket.OPEN) {
        await new Promise<void>((resolve) => {
          const timer = window.setTimeout(() => {
            this.sttFlushResolve = null;
            resolve();
          }, 900);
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

      const finalTranscript =
        this.sttTokens.length > 0
          ? this.sttTokens.join(' ').trim()
          : this.fallbackTranscript.trim();

      useVoiceStore.getState().setTranscript(finalTranscript);
      this.callbacks.onTranscript?.(finalTranscript, true);
      return finalTranscript;
    } finally {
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
  }
}
