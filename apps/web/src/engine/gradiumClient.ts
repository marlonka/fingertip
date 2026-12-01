import {
  GRADIUM_CONSTANTS,
  type AppLocale,
  type VoiceTokenResponse,
} from '@fingertip/shared';
import { fetchVoiceAudio, fetchVoiceToken } from '../platform/apiClient';
import { subscribeExternalAudioMirror } from '../platform/audioSession';
import { isPlainRecord } from '../platform/wsGuards';
import { useVoiceStore } from '../state/voiceStore';
import {
  base64ToUint8Array,
  createBrowserAudioContext,
  decodePcm16OrWavToFloat32,
} from './pcmCodec';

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
  readonly chunks: Float32Array<ArrayBuffer>[];
  readonly sampleRate: number;
  readonly words: WordTiming[];
}

interface ActiveWsAttempt {
  readonly reqId: string;
  receivedAudio: boolean;
  sampleRate: number;
  readonly firstAudioTimer: number;
  readonly resolve: (outcome: 'played' | 'fallback' | 'cancelled') => void;
  settled: boolean;
}

const MAX_TTS_LRU = 64;
const MAX_CACHEABLE_CHARS = 48;
const TTS_ROTATE_MS = GRADIUM_CONSTANTS.TTS_ROTATE_SECONDS * 1_000;
const IN_FLIGHT_TIMEOUT_MS = 15_000;
const FIRST_AUDIO_TIMEOUT_MS = 3_000;
const DEFAULT_SAMPLE_RATE = 48_000;

const clampSpeechRate = (rate: number): number =>
  Number.isFinite(rate) ? Math.round(Math.min(2.5, Math.max(0.8, rate)) * 100) / 100 : 1.0;

/** Maps client speechRate [0.8, 2.5] into Gradium's padding_bonus [-2.0, +0.8], anchored at 1.0x. */
function mapRateToPaddingBonus(rate: number): number {
  const clamped = clampSpeechRate(rate);
  const base = GRADIUM_CONSTANTS.DEFAULT_PADDING_BONUS;
  const raw =
    clamped < 1.0
      ? base + ((1.0 - clamped) / 0.2) * (0.8 - base)
      : base + ((clamped - 1.0) / 1.5) * (-2.0 - base);
  return Math.round(Math.min(0.8, Math.max(-2.0, raw)) * 100) / 100;
}

function buildWsUrl(tokenResp: VoiceTokenResponse): string {
  const parsed = new URL(tokenResp.wsUrl);
  if (parsed.protocol !== 'wss:' || parsed.hostname !== 'api.gradium.ai') {
    throw new Error(`Rejected unexpected Gradium WebSocket endpoint: ${parsed.protocol}//${parsed.hostname}`);
  }
  if (tokenResp.token?.trim() && !parsed.searchParams.has('token')) {
    parsed.searchParams.set('token', tokenResp.token);
  }
  return parsed.toString();
}

export class GradiumClient {
  private readonly callbacks: GradiumClientCallbacks;
  private readonly audioCtxProvider: () => AudioContext | null;
  private readonly audioOutputProvider: () => AudioNode | null;
  private internalAudioCtx: AudioContext | null = null;

  private ttsWs: WebSocket | null = null;
  private ttsConnectedAtMs = 0;
  private ttsSampleRate = DEFAULT_SAMPLE_RATE;
  private ttsReqCounter = 0;
  private ttsCancelEpoch = 0;
  private ttsConnectEpoch = 0;
  private ttsConnectPromise: Promise<boolean> | null = null;
  private currentTtsReqId: string | null = null;
  private readonly inFlightReqIds = new Set<string>();
  private readonly inFlightTimers = new Map<string, number>();
  private readonly activeWsAttempts = new Map<string, ActiveWsAttempt>();
  private pendingNext: { text: string; locale: AppLocale; priority: 'barge_in' | 'queue' } | null = null;
  private readonly lruCache = new Map<string, CachedTtsEntry>();
  private readonly pendingCache = new Map<
    string,
    { key: string; chunks: Float32Array<ArrayBuffer>[]; words: WordTiming[]; sampleRate: number }
  >();

  private activeSources: AudioBufferSourceNode[] = [];
  private activeHtmlAudio: HTMLAudioElement | null = null;
  private activeHtmlAudioUrl: string | null = null;
  private restAbort: AbortController | null = null;
  private scheduledEndTime = 0;
  private activePlaybackStartTime = 0;
  private speechRate = 1.0;
  private wordTimers: number[] = [];
  private isSpeaking = false;
  private muted = false;
  private disposed = false;
  private unsubMirror: (() => void) | null = null;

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
    if (muted) this.stopSpeech();
  }

  setSpeechRate(rate: number): void {
    this.speechRate = clampSpeechRate(rate);
  }

  getSpeechRate(): number {
    return this.speechRate;
  }

  private getAudioCtxSync(): AudioContext | null {
    const provided = this.audioCtxProvider();
    if (provided && provided.state !== 'closed') return provided;
    if (this.internalAudioCtx && this.internalAudioCtx.state !== 'closed') return this.internalAudioCtx;
    if (this.disposed) return null;
    this.internalAudioCtx = createBrowserAudioContext();
    if (this.internalAudioCtx) {
      this.unsubMirror ??= subscribeExternalAudioMirror(() => {
        if (!this.disposed && this.internalAudioCtx) {
          const stale = this.internalAudioCtx;
          this.internalAudioCtx = null;
          this.stopScheduledAudio();
          void stale.close().catch(() => undefined);
        }
      });
    }
    return this.internalAudioCtx;
  }

  private resolveOutput(ctx: AudioContext): AudioNode {
    const provided = this.audioOutputProvider();
    return provided && provided.context === ctx ? provided : ctx.destination;
  }

  private async ensureAudioEnv(): Promise<{ ctx: AudioContext; output: AudioNode } | null> {
    const ctx = this.getAudioCtxSync();
    if (!ctx) return null;
    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => undefined);
    }
    return { ctx, output: this.resolveOutput(ctx) };
  }

  private setLru(key: string, entry: CachedTtsEntry): void {
    this.lruCache.delete(key);
    if (this.lruCache.size >= MAX_TTS_LRU) {
      const oldest = this.lruCache.keys().next().value;
      if (oldest !== undefined) this.lruCache.delete(oldest);
    }
    this.lruCache.set(key, entry);
  }

  private notifySpeaking(speaking: boolean): void {
    if (this.isSpeaking === speaking) return;
    this.isSpeaking = speaking;
    useVoiceStore.getState().setSpeaking(speaking);
    this.callbacks.onSpeakingChange?.(speaking);
  }

  private stopHtmlAudio(): void {
    const el = this.activeHtmlAudio;
    this.activeHtmlAudio = null;
    if (el) {
      try {
        el.onended = null;
        el.onerror = null;
        el.pause();
        el.removeAttribute('src');
        el.load();
      } catch {
        // Ignore teardown error.
      }
    }
    const url = this.activeHtmlAudioUrl;
    this.activeHtmlAudioUrl = null;
    if (url) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore revoke error.
      }
    }
  }

  private stopScheduledAudio(): void {
    for (const id of this.wordTimers) window.clearTimeout(id);
    this.wordTimers = [];
    this.restAbort?.abort();
    this.restAbort = null;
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
        // Ignore synthesis cancel error.
      }
    }
    this.notifySpeaking(false);
  }

  private startAudioBuffer(
    ctx: AudioContext,
    output: AudioNode,
    buffer: AudioBuffer,
    onDone?: (ok: boolean) => void
  ): boolean {
    let source: AudioBufferSourceNode;
    try {
      source = ctx.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = 1;
      source.connect(output);
    } catch {
      onDone?.(false);
      return false;
    }

    const prevEnd = this.scheduledEndTime;
    const prevStart = this.activePlaybackStartTime;
    const startAt = Math.max(ctx.currentTime + 0.008, this.scheduledEndTime);
    if (this.activeSources.length === 0) this.activePlaybackStartTime = startAt;
    this.scheduledEndTime = startAt + buffer.duration;
    this.activeSources.push(source);

    const cleanup = (ok: boolean) => {
      try {
        source.disconnect();
      } catch {
        // Ignore disconnect error.
      }
      this.activeSources = this.activeSources.filter((item) => item !== source);
      if (this.activeSources.length === 0 && !this.activeHtmlAudio) this.notifySpeaking(false);
      onDone?.(ok);
    };

    source.onended = () => cleanup(true);
    try {
      source.start(startAt);
      if (this.activeSources.length > 0) this.notifySpeaking(true);
      return true;
    } catch {
      source.onended = null;
      this.scheduledEndTime = prevEnd;
      this.activePlaybackStartTime = prevStart;
      cleanup(false);
      return false;
    }
  }

  private schedulePcmChunk(samples: Float32Array<ArrayBuffer>, sampleRate: number): boolean {
    const ctx = this.getAudioCtxSync();
    if (!ctx || ctx.state === 'closed' || samples.length === 0 || this.muted) return false;
    if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
    if (ctx.state !== 'running') return false;
    const rate = Number.isFinite(sampleRate) && sampleRate >= 8_000 && sampleRate <= 96_000 ? sampleRate : DEFAULT_SAMPLE_RATE;
    try {
      const buffer = ctx.createBuffer(1, samples.length, rate);
      buffer.copyToChannel(samples, 0);
      return this.startAudioBuffer(ctx, this.resolveOutput(ctx), buffer);
    } catch {
      return false;
    }
  }

  private scheduleWordCallback(timing: WordTiming): void {
    const onWord = this.callbacks.onWord;
    if (!onWord) return;
    const ctx = this.getAudioCtxSync();
    const delayMs =
      ctx && this.activePlaybackStartTime > 0
        ? Math.max(0, Math.round((this.activePlaybackStartTime + timing.startS - ctx.currentTime) * 1000))
        : Math.max(0, Math.round(timing.startS * 1000));
    this.wordTimers.push(
      window.setTimeout(() => {
        if (!this.disposed && !this.muted) onWord(timing);
      }, delayMs)
    );
  }

  private settleWsAttempt(reqId: string, outcome: 'played' | 'fallback' | 'cancelled'): void {
    const attempt = this.activeWsAttempts.get(reqId);
    if (!attempt) return;
    this.activeWsAttempts.delete(reqId);
    window.clearTimeout(attempt.firstAudioTimer);
    if (!attempt.settled) {
      attempt.settled = true;
      attempt.resolve(outcome);
    }
  }

  private settleAllWsAttempts(outcome: 'fallback' | 'cancelled'): void {
    for (const reqId of Array.from(this.activeWsAttempts.keys())) this.settleWsAttempt(reqId, outcome);
  }

  private cancelCurrentWsReq(): void {
    const id = this.currentTtsReqId;
    if (!id) return;
    this.currentTtsReqId = null;
    this.pendingCache.delete(id);
    if (this.ttsWs?.readyState === WebSocket.OPEN) {
      try {
        this.ttsWs.send(JSON.stringify({ type: 'end_of_stream', client_req_id: id }));
      } catch {
        // Ignore closing socket.
      }
    }
  }

  private releaseInFlightSlot(reqId: string): void {
    this.inFlightReqIds.delete(reqId);
    const timer = this.inFlightTimers.get(reqId);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      this.inFlightTimers.delete(reqId);
    }
    this.pendingCache.delete(reqId);
    if (!this.disposed && !this.muted && this.pendingNext && this.inFlightReqIds.size < GRADIUM_CONSTANTS.MAX_IN_FLIGHT_TTS_REQS) {
      const next = this.pendingNext;
      this.pendingNext = null;
      void this.speak(next.text, next.locale, next.priority);
    }
  }

  private resetSocketTracking(): void {
    this.currentTtsReqId = null;
    this.inFlightReqIds.clear();
    for (const timer of this.inFlightTimers.values()) window.clearTimeout(timer);
    this.inFlightTimers.clear();
    this.pendingCache.clear();
    this.settleAllWsAttempts('fallback');
  }

  private closeTtsSocket(): void {
    this.ttsConnectEpoch += 1;
    this.ttsConnectPromise = null;
    const ws = this.ttsWs;
    this.ttsWs = null;
    if (ws) {
      try {
        ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) ws.close(1000, 'rotate');
      } catch {
        // Ignore close error.
      }
    }
    this.resetSocketTracking();
    this.ttsConnectedAtMs = 0;
  }

  private async ensureTtsSocket(): Promise<boolean> {
    if (this.disposed) return false;
    const expired = this.ttsConnectedAtMs > 0 && Date.now() - this.ttsConnectedAtMs >= TTS_ROTATE_MS;
    if (this.ttsWs?.readyState === WebSocket.OPEN && !expired) return true;
    if (this.ttsConnectPromise) return this.ttsConnectPromise;
    if (this.ttsWs) this.closeTtsSocket();

    const epoch = ++this.ttsConnectEpoch;
    const promise = (async (): Promise<boolean> => {
      let wsUrl: string;
      try {
        const tokenResp = await fetchVoiceToken({ channel: 'tts', language: 'en' });
        if (this.disposed || this.ttsConnectEpoch !== epoch) return false;
        wsUrl = buildWsUrl(tokenResp);
      } catch {
        return false;
      }

      return new Promise<boolean>((resolve) => {
        let settled = false;
        const finish = (ok: boolean) => {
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
          try { ws.close(); } catch { /* ignore */ }
          finish(false);
        }, 4_500);

        ws.onopen = () => {
          window.clearTimeout(timer);
          if (this.disposed || this.ttsConnectEpoch !== epoch) {
            try { ws.close(1000, 'cancelled'); } catch { /* ignore */ }
            finish(false);
            return;
          }
          this.ttsWs = ws;
          this.ttsSampleRate = DEFAULT_SAMPLE_RATE;
          this.ttsConnectedAtMs = Date.now();
          finish(true);
        };
        ws.onmessage = (ev) => {
          if (typeof ev.data !== 'string' || this.disposed || this.ttsWs !== ws) return;
          try {
            const parsed: unknown = JSON.parse(ev.data);
            if (isPlainRecord(parsed)) this.handleTtsMessage(parsed);
          } catch {
            // Ignore malformed JSON.
          }
        };
        ws.onerror = () => {
          window.clearTimeout(timer);
          finish(false);
        };
        ws.onclose = () => {
          window.clearTimeout(timer);
          if (this.ttsWs === ws) {
            this.ttsWs = null;
            this.resetSocketTracking();
          }
          finish(false);
        };
      });
    })().finally(() => {
      if (this.ttsConnectEpoch === epoch) this.ttsConnectPromise = null;
    });

    this.ttsConnectPromise = promise;
    return promise;
  }

  private handleTtsMessage(msg: Record<string, unknown>): void {
    const type = msg.type;
    const explicitId = typeof msg.client_req_id === 'string' ? msg.client_req_id : null;
    const reqId = explicitId ?? this.currentTtsReqId;
    const attempt = reqId ? this.activeWsAttempts.get(reqId) : undefined;
    const isCurrent = this.currentTtsReqId !== null && (explicitId === null || explicitId === this.currentTtsReqId);

    if (type === 'ready') {
      const sr =
        typeof msg.sample_rate === 'number' && Number.isFinite(msg.sample_rate) && msg.sample_rate >= 8_000 && msg.sample_rate <= 96_000
          ? msg.sample_rate
          : DEFAULT_SAMPLE_RATE;
      this.ttsSampleRate = sr;
      if (attempt) attempt.sampleRate = sr;
      const pending = reqId ? this.pendingCache.get(reqId) : undefined;
      if (pending) pending.sampleRate = sr;
      return;
    }

    if (type === 'audio' && typeof msg.audio === 'string') {
      const bytes = base64ToUint8Array(msg.audio);
      if (bytes.byteLength === 0) return;
      const decoded = decodePcm16OrWavToFloat32(bytes, attempt?.sampleRate ?? this.ttsSampleRate);
      if (decoded.samples.length === 0) return;
      const pending = reqId ? this.pendingCache.get(reqId) : undefined;
      if (pending) {
        pending.chunks.push(decoded.samples);
        pending.sampleRate = decoded.sampleRate;
      }
      if (isCurrent && this.schedulePcmChunk(decoded.samples, decoded.sampleRate) && attempt && !attempt.receivedAudio) {
        attempt.receivedAudio = true;
        this.settleWsAttempt(attempt.reqId, 'played');
      }
      return;
    }

    if (type === 'text' && typeof msg.text === 'string') {
      const word = msg.text.trim();
      if (!word) return;
      const startS = Math.max(0, Math.min(3_600, typeof msg.start_s === 'number' && Number.isFinite(msg.start_s) ? msg.start_s : 0));
      const stopS = Math.max(startS, Math.min(3_600, typeof msg.stop_s === 'number' && Number.isFinite(msg.stop_s) ? msg.stop_s : startS + 0.18));
      const timing: WordTiming = { word, startS, stopS };
      if (reqId) this.pendingCache.get(reqId)?.words.push(timing);
      if (isCurrent) this.scheduleWordCallback(timing);
      return;
    }

    if (type === 'end_of_stream' || type === 'error') {
      const doneId = explicitId ?? this.inFlightReqIds.values().next().value ?? this.currentTtsReqId;
      if (doneId) {
        const hadAudio = Boolean(this.activeWsAttempts.get(doneId)?.receivedAudio);
        const pending = this.pendingCache.get(doneId);
        this.pendingCache.delete(doneId);
        if (type === 'end_of_stream' && pending && pending.chunks.length > 0) {
          this.setLru(pending.key, { chunks: pending.chunks, sampleRate: pending.sampleRate, words: pending.words });
        }
        if (this.currentTtsReqId === doneId) this.currentTtsReqId = null;
        this.settleWsAttempt(doneId, type === 'error' || !hadAudio ? 'fallback' : 'played');
        this.releaseInFlightSlot(doneId);
      }
      if (type === 'error' && explicitId === null) this.closeTtsSocket();
    }
  }

  private async playWavViaWebAudio(wav: ArrayBuffer, epoch: number, cacheKey?: string): Promise<boolean> {
    const env = await this.ensureAudioEnv();
    if (!env || env.ctx.state !== 'running' || this.disposed || this.muted || this.ttsCancelEpoch !== epoch) {
      return false;
    }
    let decoded: AudioBuffer | null = null;
    try {
      decoded = await env.ctx.decodeAudioData(wav.slice(0));
    } catch {
      const parsed = decodePcm16OrWavToFloat32(new Uint8Array(wav), DEFAULT_SAMPLE_RATE);
      if (parsed.samples.length > 0) {
        decoded = env.ctx.createBuffer(1, parsed.samples.length, parsed.sampleRate);
        decoded.copyToChannel(parsed.samples, 0);
      }
    }
    if (!decoded || decoded.length === 0) return false;
    if (this.disposed || this.muted || this.ttsCancelEpoch !== epoch) return true;
    if (cacheKey) {
      const mono = new Float32Array(new ArrayBuffer(decoded.length * 4));
      mono.set(decoded.getChannelData(0));
      this.setLru(cacheKey, { chunks: [mono], sampleRate: decoded.sampleRate, words: [] });
    }
    return new Promise<boolean>((resolve) => {
      this.startAudioBuffer(env.ctx, env.output, decoded, resolve);
    });
  }

  private async playWavViaHtmlAudio(wav: ArrayBuffer, epoch: number): Promise<boolean> {
    if (typeof window === 'undefined' || typeof Audio === 'undefined' || typeof URL?.createObjectURL !== 'function') {
      return false;
    }
    if (this.disposed || this.muted || this.ttsCancelEpoch !== epoch) return true;
    this.stopHtmlAudio();
    const blobUrl = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
    const el = new Audio(blobUrl);
    el.preload = 'auto';
    el.playbackRate = 1;
    this.activeHtmlAudio = el;
    this.activeHtmlAudioUrl = blobUrl;

    return new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        if (this.activeHtmlAudio === el) this.stopHtmlAudio();
        else try { URL.revokeObjectURL(blobUrl); } catch { /* ignore */ }
        if (this.activeSources.length === 0 && !this.activeHtmlAudio) this.notifySpeaking(false);
        resolve(ok);
      };
      el.onended = () => finish(true);
      el.onerror = () => finish(false);
      this.notifySpeaking(true);
      void el.play().catch(() => finish(false));
    });
  }

  private async speakViaRest(text: string, epoch: number, cacheKey?: string): Promise<boolean> {
    if (this.disposed || this.muted || this.ttsCancelEpoch !== epoch) return true;
    this.restAbort?.abort();
    const ac = new AbortController();
    this.restAbort = ac;
    let wav: ArrayBuffer;
    try {
      wav = await fetchVoiceAudio({ text: text.slice(0, 600), language: 'en', speechRate: this.speechRate }, ac.signal);
    } catch {
      return false;
    } finally {
      if (this.restAbort === ac) this.restAbort = null;
    }
    if (this.disposed || this.muted || this.ttsCancelEpoch !== epoch) return true;
    if (wav.byteLength < 44) return false;
    if (await this.playWavViaWebAudio(wav, epoch, cacheKey)) return true;
    if (this.disposed || this.muted || this.ttsCancelEpoch !== epoch) return true;
    return this.playWavViaHtmlAudio(wav, epoch);
  }

  private speakViaWebSpeech(text: string, priority: 'barge_in' | 'queue'): Promise<void> {
    if (typeof window === 'undefined' || !('speechSynthesis' in window) || this.muted) return Promise.resolve();
    return new Promise<void>((resolve) => {
      try {
        if (priority === 'barge_in') window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(text);
        u.lang = 'en-US';
        u.rate = clampSpeechRate(this.speechRate);
        u.onstart = () => this.notifySpeaking(true);
        u.onboundary = (ev) => {
          const word = text.slice(ev.charIndex).split(/\s+/).at(0)?.trim() ?? '';
          if (word) this.callbacks.onWord?.({ word, startS: (ev.elapsedTime || 0) / 1000, stopS: (ev.elapsedTime || 0) / 1000 + 0.2 });
        };
        u.onend = u.onerror = () => {
          this.notifySpeaking(false);
          resolve();
        };
        window.speechSynthesis.speak(u);
      } catch {
        this.notifySpeaking(false);
        resolve();
      }
    });
  }

  async speak(rawText: string, _locale: AppLocale, priority: 'barge_in' | 'queue' = 'barge_in'): Promise<void> {
    const locale: AppLocale = 'en';
    const text = rawText.trim();
    if (!text || this.muted || this.disposed) return;

    const epoch = priority === 'barge_in' ? ++this.ttsCancelEpoch : this.ttsCancelEpoch;
    if (priority === 'barge_in') {
      this.pendingNext = null;
      this.settleAllWsAttempts('cancelled');
      this.stopScheduledAudio();
      this.cancelCurrentWsReq();
    }

    const env = await this.ensureAudioEnv();
    if (this.disposed || this.muted || this.ttsCancelEpoch !== epoch) return;

    const paddingBonus = mapRateToPaddingBonus(this.speechRate);
    const voiceId = GRADIUM_CONSTANTS.VOICES.enPrimary;
    const cacheKey = text.length <= MAX_CACHEABLE_CHARS ? `${locale}:${voiceId}:${paddingBonus.toFixed(1)}:${text}` : undefined;

    if (cacheKey && env?.ctx.state === 'running') {
      const cached = this.lruCache.get(cacheKey);
      if (cached && cached.chunks.length > 0) {
        this.setLru(cacheKey, cached);
        for (const chunk of cached.chunks) this.schedulePcmChunk(chunk, cached.sampleRate);
        for (const word of cached.words) this.scheduleWordCallback(word);
        return;
      }
    }

    let wsOutcome: 'played' | 'fallback' | 'cancelled' = 'fallback';
    if (env?.ctx.state === 'running') {
      const connected = await this.ensureTtsSocket();
      if (this.disposed || this.muted || this.ttsCancelEpoch !== epoch) return;
      if (connected && this.ttsWs?.readyState === WebSocket.OPEN) {
        if (this.inFlightReqIds.size >= GRADIUM_CONSTANTS.MAX_IN_FLIGHT_TTS_REQS || (priority === 'queue' && this.currentTtsReqId !== null)) {
          if (priority === 'barge_in') {
            for (const id of this.inFlightReqIds) this.pendingCache.delete(id);
          }
          this.pendingNext = { text, locale, priority };
          return;
        }

        const reqId = `ft-tts-${String(++this.ttsReqCounter)}`;
        this.currentTtsReqId = reqId;
        this.inFlightReqIds.add(reqId);
        const failReq = () => {
          if (this.currentTtsReqId === reqId) this.currentTtsReqId = null;
          this.settleWsAttempt(reqId, 'fallback');
          this.releaseInFlightSlot(reqId);
        };
        this.inFlightTimers.set(reqId, window.setTimeout(failReq, IN_FLIGHT_TIMEOUT_MS));
        if (cacheKey) {
          this.pendingCache.set(reqId, { key: cacheKey, chunks: [], words: [], sampleRate: DEFAULT_SAMPLE_RATE });
        }

        wsOutcome = await new Promise<'played' | 'fallback' | 'cancelled'>((resolve) => {
          this.activeWsAttempts.set(reqId, {
            reqId,
            receivedAudio: false,
            sampleRate: DEFAULT_SAMPLE_RATE,
            firstAudioTimer: window.setTimeout(failReq, FIRST_AUDIO_TIMEOUT_MS),
            resolve,
            settled: false,
          });
          try {
            this.ttsWs?.send(JSON.stringify({
              type: 'setup',
              model_name: 'default',
              voice_id: voiceId,
              output_format: 'pcm',
              close_ws_on_eos: false,
              client_req_id: reqId,
              json_config: { padding_bonus: paddingBonus, rewrite_rules: locale },
            }));
            this.ttsWs?.send(JSON.stringify({ type: 'text', client_req_id: reqId, text: `${text} <flush>` }));
            this.ttsWs?.send(JSON.stringify({ type: 'end_of_stream', client_req_id: reqId }));
          } catch {
            failReq();
          }
        });
      }
    }

    if (wsOutcome === 'played' || wsOutcome === 'cancelled' || this.disposed || this.muted || this.ttsCancelEpoch !== epoch) return;
    if (await this.speakViaRest(text, epoch, cacheKey)) return;
    if (this.disposed || this.muted || this.ttsCancelEpoch !== epoch) return;
    await this.speakViaWebSpeech(text, priority);
  }

  stopSpeech(): void {
    this.ttsCancelEpoch += 1;
    this.pendingNext = null;
    this.settleAllWsAttempts('cancelled');
    this.cancelCurrentWsReq();
    this.pendingCache.clear();
    this.stopScheduledAudio();
  }

  dispose(): void {
    this.disposed = true;
    this.unsubMirror?.();
    this.unsubMirror = null;
    this.stopSpeech();
    this.closeTtsSocket();
    this.lruCache.clear();
    const ctx = this.internalAudioCtx;
    this.internalAudioCtx = null;
    if (ctx) void ctx.close().catch(() => undefined);
  }
}
