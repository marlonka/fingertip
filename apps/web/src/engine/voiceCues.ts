import type { AppLocale } from '@fingertip/shared';
import { useA11yStore } from '../state/a11yStore';
import { useVoiceStore } from '../state/voiceStore';

export type VoiceCueId =
  | 'welcome'
  | 'gen-start-1'
  | 'gen-start-2'
  | 'gen-progress-1'
  | 'gen-progress-2'
  | 'gen-progress-3'
  | 'gen-ready'
  | 'thinking'
  | 'gen-error'
  | 'mic-enabled'
  | 'mic-paused';

const ALLOWED_VOICE_CUE_IDS: ReadonlySet<VoiceCueId> = new Set([
  'welcome',
  'gen-start-1',
  'gen-start-2',
  'gen-progress-1',
  'gen-progress-2',
  'gen-progress-3',
  'gen-ready',
  'thinking',
  'gen-error',
  'mic-enabled',
  'mic-paused',
]);

const PRELOAD_PRIORITY_CUES: readonly VoiceCueId[] = [
  'gen-start-1',
  'gen-start-2',
  'gen-progress-1',
  'gen-progress-2',
  'gen-progress-3',
  'gen-ready',
  'thinking',
  'gen-error',
];

const PROGRESS_CUE_IDS: ReadonlySet<VoiceCueId> = new Set([
  'gen-start-1',
  'gen-start-2',
  'gen-progress-1',
  'gen-progress-2',
  'gen-progress-3',
  'thinking',
]);

export interface VoiceCuePlayerCallbacks {
  readonly onSpeakingChange?: (speaking: boolean) => void;
}

function resolveCueUrl(locale: AppLocale, id: VoiceCueId): string | null {
  if ((locale !== 'en' && locale !== 'de') || !ALLOWED_VOICE_CUE_IDS.has(id)) {
    return null;
  }
  return `/audio/cues/${locale}/${id}.mp3`;
}

function clampCuePlaybackRate(rate: number): number {
  if (!Number.isFinite(rate)) {
    return 1.0;
  }
  return Math.min(1.35, Math.max(0.85, rate));
}

/**
 * Zero-latency local pre-baked Gradium voice cue player (Harper EN / Lorena DE).
 * Bundled in /audio/cues/{en,de}/*.mp3 so blind users hear immediate, reassuring spoken
 * status indicators at generation start, during long background renders, and on completion
 * even on weak networks or offline.
 *
 * Coordinates speaking state through useVoiceStore so the always-on microphone anti-echo
 * guard automatically ignores cue playback and live TTS can cleanly barge in at any time.
 */
export class VoiceCuePlayer {
  private readonly getAudioContext: () => AudioContext | null;
  private readonly getOutputNode: () => AudioNode | null;
  private readonly callbacks: VoiceCuePlayerCallbacks;

  private readonly rawBytesCache = new Map<string, ArrayBuffer>();
  private readonly decodedCache = new Map<string, AudioBuffer>();
  private readonly inFlightFetches = new Map<string, Promise<ArrayBuffer | null>>();

  private activeSource: AudioBufferSourceNode | null = null;
  private activeHtmlAudio: HTMLAudioElement | null = null;
  private activeCueId: VoiceCueId | null = null;
  private activeResolve: ((played: boolean) => void) | null = null;
  private playEpoch = 0;
  private disposed = false;

  constructor(
    getAudioContext: () => AudioContext | null,
    getOutputNode: () => AudioNode | null,
    callbacks: VoiceCuePlayerCallbacks = {}
  ) {
    this.getAudioContext = getAudioContext;
    this.getOutputNode = getOutputNode;
    this.callbacks = callbacks;
  }

  /**
   * Warm the cache in the background for a locale so generation cues start in <10ms.
   */
  preload(locale: AppLocale): void {
    if (this.disposed || typeof fetch !== 'function') {
      return;
    }
    for (const id of PRELOAD_PRIORITY_CUES) {
      void this.loadRawBytes(locale, id).then((bytes) => {
        if (!bytes || this.disposed) {
          return;
        }
        const ctx = this.getAudioContext();
        if (ctx && ctx.state === 'running') {
          void this.decodeForContext(locale, id, bytes, ctx);
        }
      });
    }
  }

  isPlayingProgressCue(): boolean {
    return this.activeCueId !== null && PROGRESS_CUE_IDS.has(this.activeCueId);
  }

  stopIfProgressCue(): void {
    if (this.isPlayingProgressCue()) {
      this.stop();
    }
  }

  stop(): void {
    this.playEpoch += 1;
    const hadActive = this.activeSource !== null || this.activeHtmlAudio !== null;

    if (this.activeSource) {
      const src = this.activeSource;
      this.activeSource = null;
      src.onended = null;
      try {
        src.stop();
      } catch {
        // Ignore already-stopped AudioBufferSourceNode.
      }
      try {
        src.disconnect();
      } catch {
        // Ignore disconnect error.
      }
    }

    if (this.activeHtmlAudio) {
      const audioEl = this.activeHtmlAudio;
      this.activeHtmlAudio = null;
      audioEl.onended = null;
      audioEl.onerror = null;
      try {
        audioEl.pause();
        audioEl.currentTime = 0;
      } catch {
        // Ignore media pause error.
      }
    }

    this.activeCueId = null;

    if (hadActive) {
      useVoiceStore.getState().setSpeaking(false);
      this.callbacks.onSpeakingChange?.(false);
    }

    if (this.activeResolve) {
      const resolve = this.activeResolve;
      this.activeResolve = null;
      resolve(false);
    }
  }

  dispose(): void {
    this.disposed = true;
    this.stop();
    this.rawBytesCache.clear();
    this.decodedCache.clear();
    this.inFlightFetches.clear();
  }

  async play(id: VoiceCueId, locale: AppLocale): Promise<boolean> {
    if (this.disposed || useVoiceStore.getState().muted) {
      return false;
    }
    const url = resolveCueUrl(locale, id);
    if (!url) {
      return false;
    }

    this.stop();
    const epoch = ++this.playEpoch;
    const playbackRate = clampCuePlaybackRate(useA11yStore.getState().speechRate);

    // 1. Prefer low-latency WebAudio playback when AudioContext is unlocked & running.
    const ctx = this.getAudioContext();
    const out = this.getOutputNode();
    if (ctx && out && ctx.state === 'running') {
      const cacheKey = `${locale}:${id}`;
      let buffer = this.decodedCache.get(cacheKey) ?? null;
      if (!buffer) {
        const bytes = await this.loadRawBytes(locale, id);
        if (!bytes || this.disposed || this.playEpoch !== epoch || useVoiceStore.getState().muted) {
          return false;
        }
        buffer = await this.decodeForContext(locale, id, bytes, ctx);
      }
      if (buffer && !this.disposed && this.playEpoch === epoch && !useVoiceStore.getState().muted) {
        return this.playBufferViaWebAudio(id, buffer, ctx, out, playbackRate, epoch);
      }
    }

    if (this.disposed || this.playEpoch !== epoch || useVoiceStore.getState().muted) {
      return false;
    }

    // 2. Fallback to HTML5 Audio (works on cold Capacitor launch before first touch).
    return this.playUrlViaHtmlAudio(id, url, playbackRate, epoch);
  }

  private async loadRawBytes(locale: AppLocale, id: VoiceCueId): Promise<ArrayBuffer | null> {
    const key = `${locale}:${id}`;
    const cached = this.rawBytesCache.get(key);
    if (cached) {
      return cached;
    }
    const existing = this.inFlightFetches.get(key);
    if (existing) {
      return existing;
    }
    const url = resolveCueUrl(locale, id);
    if (!url || typeof fetch !== 'function') {
      return null;
    }

    const req = fetch(url, { cache: 'force-cache' })
      .then(async (resp) => {
        if (!resp.ok) {
          return null;
        }
        const buf = await resp.arrayBuffer();
        if (buf.byteLength < 256) {
          return null;
        }
        this.rawBytesCache.set(key, buf);
        return buf;
      })
      .catch(() => null)
      .finally(() => {
        this.inFlightFetches.delete(key);
      });

    this.inFlightFetches.set(key, req);
    return req;
  }

  private async decodeForContext(
    locale: AppLocale,
    id: VoiceCueId,
    bytes: ArrayBuffer,
    ctx: AudioContext
  ): Promise<AudioBuffer | null> {
    const key = `${locale}:${id}`;
    const cached = this.decodedCache.get(key);
    if (cached) {
      return cached;
    }
    try {
      const decoded = await ctx.decodeAudioData(bytes.slice(0));
      if (decoded.length > 0) {
        this.decodedCache.set(key, decoded);
        return decoded;
      }
      return null;
    } catch {
      return null;
    }
  }

  private playBufferViaWebAudio(
    id: VoiceCueId,
    buffer: AudioBuffer,
    ctx: AudioContext,
    out: AudioNode,
    playbackRate: number,
    epoch: number
  ): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      if (this.disposed || this.playEpoch !== epoch || useVoiceStore.getState().muted) {
        resolve(false);
        return;
      }
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = playbackRate;
      source.connect(out);

      this.activeSource = source;
      this.activeCueId = id;
      this.activeResolve = resolve;
      useVoiceStore.getState().setSpeaking(true);
      this.callbacks.onSpeakingChange?.(true);

      source.onended = () => {
        try {
          source.disconnect();
        } catch {
          // Ignore disconnect error.
        }
        if (this.activeSource === source) {
          this.activeSource = null;
          this.activeCueId = null;
          this.activeResolve = null;
          useVoiceStore.getState().setSpeaking(false);
          this.callbacks.onSpeakingChange?.(false);
          resolve(true);
        }
      };

      try {
        source.start(ctx.currentTime + 0.004);
      } catch {
        this.activeSource = null;
        this.activeCueId = null;
        this.activeResolve = null;
        useVoiceStore.getState().setSpeaking(false);
        this.callbacks.onSpeakingChange?.(false);
        resolve(false);
      }
    });
  }

  private playUrlViaHtmlAudio(
    id: VoiceCueId,
    url: string,
    playbackRate: number,
    epoch: number
  ): Promise<boolean> {
    if (typeof window === 'undefined' || typeof Audio === 'undefined') {
      return Promise.resolve(false);
    }

    return new Promise<boolean>((resolve) => {
      if (this.disposed || this.playEpoch !== epoch || useVoiceStore.getState().muted) {
        resolve(false);
        return;
      }

      const audioEl = new Audio(url);
      audioEl.preload = 'auto';
      audioEl.playbackRate = playbackRate;

      const finish = (ok: boolean): void => {
        if (this.activeHtmlAudio === audioEl) {
          this.activeHtmlAudio = null;
          this.activeCueId = null;
          this.activeResolve = null;
          useVoiceStore.getState().setSpeaking(false);
          this.callbacks.onSpeakingChange?.(false);
          resolve(ok);
        }
      };

      this.activeHtmlAudio = audioEl;
      this.activeCueId = id;
      this.activeResolve = resolve;
      useVoiceStore.getState().setSpeaking(true);
      this.callbacks.onSpeakingChange?.(true);

      audioEl.onended = () => finish(true);
      audioEl.onerror = () => finish(false);

      void audioEl.play().catch(() => {
        finish(false);
      });
    });
  }
}
