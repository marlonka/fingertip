import { z } from 'zod';
import {
  GRADIUM_CONSTANTS,
  type AppLocale,
  type VoiceTokenRequest,
  type VoiceTokenResponse,
} from '@fingertip/shared';
import { SafeHttpClient } from '../lib/httpClient.js';
import { AppError } from '../lib/errors.js';

const GRADIUM_HOST = 'api.gradium.ai';
const GRADIUM_CREDITS_ENDPOINT = `${GRADIUM_CONSTANTS.API_BASE}/usages/credits`;
const GRADIUM_REST_TTS_ENDPOINT = `${GRADIUM_CONSTANTS.API_BASE}/post/speech/tts`;
const GRADIUM_REST_ASR_ENDPOINT = `${GRADIUM_CONSTANTS.API_BASE}/post/speech/asr`;

const TOKEN_REQUEST_TIMEOUT_MS = 8_000;
const HEALTH_TIMEOUT_MS = 5_000;
const REST_TTS_TIMEOUT_MS = 15_000;
const REST_ASR_TIMEOUT_MS = 15_000;
const MAX_TTS_TEXT_CHARS = 600;
const MAX_TTS_RESPONSE_BYTES = 12 * 1024 * 1024;
const MAX_ASR_INPUT_BYTES = 5 * 1024 * 1024;
const MAX_ASR_RESPONSE_BYTES = 2 * 1024 * 1024;
const DEFAULT_TOKEN_TTL_SECONDS = 180;

const MIN_SPEECH_RATE = 0.8;
const MAX_SPEECH_RATE = 2.5;
const DEFAULT_SPEECH_RATE = 1.0;
const MIN_GRADIUM_PADDING_BONUS = -2.0;
const MAX_GRADIUM_PADDING_BONUS = 0.8;

const ALLOWED_ASR_CONTENT_TYPES = new Set<string>([
  'audio/wav',
  'audio/ogg',
  'audio/webm',
  'audio/pcm',
]);

export type GradiumPcmInputFormat =
  | 'pcm'
  | 'pcm_8000'
  | 'pcm_16000'
  | 'pcm_22050'
  | 'pcm_24000'
  | 'pcm_44100'
  | 'pcm_48000';

export type GradiumOutputFormat =
  | 'pcm'
  | 'pcm_16000'
  | 'pcm_24000'
  | 'pcm_44100'
  | 'pcm_48000'
  | 'wav'
  | 'opus';

export interface GradiumServiceLogger {
  info?: (obj: Record<string, unknown>, msg?: string) => void;
  warn?: (obj: Record<string, unknown>, msg?: string) => void;
  error?: (obj: Record<string, unknown>, msg?: string) => void;
}

export interface GradiumServiceOptions {
  readonly apiKey?: string;
  readonly pronunciationId?: string;
  readonly logger?: GradiumServiceLogger;
  readonly fetchImpl?: typeof fetch;
}

export interface GradiumTtsSetupOptions {
  readonly language: AppLocale;
  readonly voiceId?: string;
  readonly outputFormat?: GradiumOutputFormat;
  readonly paddingBonus?: number;
  readonly pronunciationId?: string;
  readonly closeWsOnEos?: boolean;
}

export interface GradiumTtsSetupPayload {
  readonly type: 'setup';
  readonly model_name: 'default';
  readonly voice_id: string;
  readonly output_format: GradiumOutputFormat;
  readonly close_ws_on_eos: boolean;
  readonly pronunciation_id?: string;
  readonly json_config: {
    readonly padding_bonus: number;
    readonly rewrite_rules: AppLocale;
  };
}

export interface GradiumSttSetupOptions {
  readonly language: AppLocale;
  readonly inputFormat?: GradiumPcmInputFormat;
  readonly delayInFrames?: number;
  readonly keywords?: readonly string[];
  readonly keywordBoost?: number;
}

export interface GradiumSttSetupPayload {
  readonly type: 'setup';
  readonly model_name: 'default';
  readonly input_format: GradiumPcmInputFormat;
  readonly json_config: {
    readonly language: AppLocale;
    readonly delay_in_frames: number;
    readonly keywords?: {
      readonly words: string[];
      readonly boost: number;
    };
  };
}

export interface GradiumSynthesizeSpeechOptions {
  readonly text: string;
  readonly language: AppLocale;
  readonly speechRate?: number;
}

export class GradiumServiceError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = 'GradiumServiceError';
    this.status = status;
    this.code = code;
  }
}

const tokenPayloadSchema = z.object({
  token: z.string().trim().min(1),
  expires_at: z.string().optional(),
  expires_in: z.number().finite().positive().optional(),
});

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.min(max, Math.max(min, value));
}

export function mapSpeechRateToPaddingBonus(speechRate: number): number {
  const clamped = Number.isFinite(speechRate)
    ? Math.round(clampNumber(speechRate, MIN_SPEECH_RATE, MAX_SPEECH_RATE) * 100) / 100
    : DEFAULT_SPEECH_RATE;
  const baseBonus = GRADIUM_CONSTANTS.DEFAULT_PADDING_BONUS;
  const raw =
    clamped < DEFAULT_SPEECH_RATE
      ? baseBonus +
        ((DEFAULT_SPEECH_RATE - clamped) / (DEFAULT_SPEECH_RATE - MIN_SPEECH_RATE)) *
          (MAX_GRADIUM_PADDING_BONUS - baseBonus)
      : baseBonus +
        ((clamped - DEFAULT_SPEECH_RATE) / (MAX_SPEECH_RATE - DEFAULT_SPEECH_RATE)) *
          (MIN_GRADIUM_PADDING_BONUS - baseBonus);
  return Math.round(clampNumber(raw, MIN_GRADIUM_PADDING_BONUS, MAX_GRADIUM_PADDING_BONUS) * 100) / 100;
}

function normalizeBaseMimeType(contentType: string): string {
  const semicolonIdx = contentType.indexOf(';');
  const rawBase = semicolonIdx >= 0 ? contentType.slice(0, semicolonIdx) : contentType;
  return rawBase.trim().toLowerCase();
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function sanitizeSingleTokenKeywords(rawTerms: readonly string[]): string[] {
  const unique = new Set<string>();
  for (const term of rawTerms) {
    const tokens = term.trim().split(/\s+/);
    for (const token of tokens) {
      const cleaned = token.replace(/^[,.;:!?()"'[\]]+|[,.;:!?()"'[\]]+$/g, '').trim();
      if (cleaned.length >= 2 && cleaned.length <= 48) {
        unique.add(cleaned);
        if (unique.size >= 500) {
          return Array.from(unique);
        }
      }
    }
  }
  return Array.from(unique);
}

function computeExpiresInSeconds(expiresAt?: string, expiresIn?: number): number {
  if (typeof expiresIn === 'number' && Number.isFinite(expiresIn) && expiresIn > 0) {
    return Math.round(clampNumber(expiresIn, 5, 300));
  }
  if (expiresAt) {
    const parsedMs = Date.parse(expiresAt);
    if (Number.isFinite(parsedMs)) {
      const deltaSeconds = Math.floor((parsedMs - Date.now()) / 1_000);
      if (deltaSeconds > 0) {
        return Math.round(clampNumber(deltaSeconds, 5, 300));
      }
    }
  }
  return DEFAULT_TOKEN_TTL_SECONDS;
}

export function resolveGradiumVoiceId(
  language: AppLocale,
  variant: 'primary' | 'alt' = 'primary'
): string {
  if (language === 'de') {
    return variant === 'alt' ? GRADIUM_CONSTANTS.VOICES.deAlt : GRADIUM_CONSTANTS.VOICES.dePrimary;
  }
  return variant === 'alt' ? GRADIUM_CONSTANTS.VOICES.enAlt : GRADIUM_CONSTANTS.VOICES.enPrimary;
}

/**
 * Canonical Gradium TTS WebSocket `setup` frame builder.
 * Places `padding_bonus` and `rewrite_rules` inside `json_config` and strictly omits
 * top-level `pronunciation_id` when unset/empty to avoid HTTP/WS 422 validation errors.
 */
export function buildGradiumTtsSetupPayload(
  options: GradiumTtsSetupOptions
): GradiumTtsSetupPayload {
  const voiceId = options.voiceId?.trim() || resolveGradiumVoiceId(options.language, 'primary');
  const paddingBonus = clampNumber(
    options.paddingBonus ?? GRADIUM_CONSTANTS.DEFAULT_PADDING_BONUS,
    -4.0,
    4.0
  );
  const trimmedPronunciationId = options.pronunciationId?.trim();

  const base: GradiumTtsSetupPayload = {
    type: 'setup',
    model_name: 'default',
    voice_id: voiceId,
    output_format: options.outputFormat ?? 'pcm',
    close_ws_on_eos: options.closeWsOnEos ?? false,
    json_config: {
      padding_bonus: paddingBonus,
      rewrite_rules: options.language,
    },
  };

  if (trimmedPronunciationId && trimmedPronunciationId.length > 0) {
    return {
      ...base,
      pronunciation_id: trimmedPronunciationId,
    };
  }
  return base;
}

/**
 * Canonical Gradium STT WebSocket `setup` frame builder.
 * Splits dynamic label hints into single tokens (<= 500) and keeps `delay_in_frames >= 4`.
 */
export function buildGradiumSttSetupPayload(
  options: GradiumSttSetupOptions
): GradiumSttSetupPayload {
  const delayInFrames = Math.round(
    clampNumber(options.delayInFrames ?? GRADIUM_CONSTANTS.STT_DELAY_FRAMES, 4, 24)
  );
  const keywordWords = options.keywords ? sanitizeSingleTokenKeywords(options.keywords) : [];
  const boost = clampNumber(options.keywordBoost ?? 3, -6, 6);

  return {
    type: 'setup',
    model_name: 'default',
    input_format: options.inputFormat ?? 'pcm_24000',
    json_config: {
      language: options.language,
      delay_in_frames: delayInFrames,
      ...(keywordWords.length > 0
        ? {
            keywords: {
              words: keywordWords,
              boost,
            },
          }
        : {}),
    },
  };
}

export class GradiumService {
  private readonly apiKey: string;
  private readonly defaultPronunciationId?: string;
  private readonly logger?: GradiumServiceLogger;
  private readonly httpClient: SafeHttpClient;

  constructor(options: GradiumServiceOptions = {}) {
    this.apiKey = (options.apiKey ?? process.env['GRADIUM_API_KEY'] ?? '').trim();
    const rawPronunciation = options.pronunciationId?.trim();
    this.defaultPronunciationId =
      rawPronunciation && rawPronunciation.length > 0 ? rawPronunciation : undefined;
    this.logger = options.logger;
    this.httpClient = new SafeHttpClient({
      allowedHosts: [GRADIUM_HOST],
      defaultTimeoutMs: REST_TTS_TIMEOUT_MS,
      defaultMaxResponseBytes: MAX_TTS_RESPONSE_BYTES,
      allowHttpLocalhost: false,
      fetchImpl: options.fetchImpl,
    });
  }

  isConfigured(): boolean {
    return this.apiKey.length > 0;
  }

  resolveVoiceId(language: AppLocale, variant: 'primary' | 'alt' = 'primary'): string {
    return resolveGradiumVoiceId(language, variant);
  }

  buildTtsSetup(options: GradiumTtsSetupOptions): GradiumTtsSetupPayload {
    return buildGradiumTtsSetupPayload({
      ...options,
      pronunciationId: options.pronunciationId ?? this.defaultPronunciationId,
    });
  }

  buildSttSetup(options: GradiumSttSetupOptions): GradiumSttSetupPayload {
    return buildGradiumSttSetupPayload(options);
  }

  async mintClientToken(request: VoiceTokenRequest): Promise<VoiceTokenResponse> {
    if (!this.isConfigured()) {
      throw new GradiumServiceError(
        'Voice service is not configured on this server.',
        503,
        'gradium_unconfigured'
      );
    }

    let rawResponse;
    try {
      rawResponse = await this.httpClient.fetchRaw(GRADIUM_CONSTANTS.TOKEN_ENDPOINT, {
        method: 'GET',
        headers: {
          'x-api-key': this.apiKey,
          Accept: 'application/json',
        },
        timeoutMs: TOKEN_REQUEST_TIMEOUT_MS,
        maxResponseBytes: 64 * 1024,
      });
    } catch (err) {
      this.logger?.warn?.(
        { channel: request.channel, reason: err instanceof Error ? err.message : 'network_error' },
        'Gradium token request failed'
      );
      throw new GradiumServiceError(
        'Could not reach voice token service.',
        502,
        'gradium_upstream_unreachable'
      );
    }

    if (!rawResponse.ok) {
      this.logger?.warn?.(
        { channel: request.channel, status: rawResponse.status },
        'Gradium token endpoint rejected request'
      );
      throw new GradiumServiceError(
        rawResponse.status === 401
          ? 'Voice service credentials were rejected.'
          : 'Voice token service returned an error.',
        rawResponse.status === 401 ? 503 : 502,
        'gradium_token_error'
      );
    }

    let json: unknown;
    try {
      json = JSON.parse(rawResponse.text);
    } catch {
      throw new GradiumServiceError(
        'Voice token service returned malformed JSON.',
        502,
        'gradium_invalid_response'
      );
    }

    const parsed = tokenPayloadSchema.safeParse(json);
    if (!parsed.success) {
      throw new GradiumServiceError(
        'Voice token payload was incomplete.',
        502,
        'gradium_invalid_payload'
      );
    }

    const wsUrl =
      request.channel === 'asr' ? GRADIUM_CONSTANTS.WS_ASR_URL : GRADIUM_CONSTANTS.WS_TTS_URL;
    const voiceId = this.resolveVoiceId(request.language, 'primary');
    const expiresInSeconds = computeExpiresInSeconds(
      parsed.data.expires_at,
      parsed.data.expires_in
    );

    return {
      token: parsed.data.token,
      wsUrl,
      voiceId,
      expiresInSeconds,
      mode: 'direct',
    };
  }

  /**
   * Server-side Gradium one-shot REST TTS fallback (`POST /api/post/speech/tts`).
   * Returns raw 48 kHz 16-bit mono WAV bytes for guaranteed audio playback on mobile WebViews.
   */
  async synthesizeSpeech(opts: GradiumSynthesizeSpeechOptions): Promise<ArrayBuffer> {
    if (!this.isConfigured()) {
      throw new GradiumServiceError(
        'Voice service is not configured on this server.',
        503,
        'gradium_unconfigured'
      );
    }

    const text = opts.text.trim();
    if (text.length === 0 || text.length > MAX_TTS_TEXT_CHARS) {
      throw new GradiumServiceError(
        'Speech synthesis text must be between 1 and 600 characters.',
        400,
        'gradium_invalid_text'
      );
    }

    const voiceId = this.resolveVoiceId(opts.language, 'primary');
    const paddingBonus = mapSpeechRateToPaddingBonus(opts.speechRate ?? DEFAULT_SPEECH_RATE);

    let rawResponse;
    try {
      rawResponse = await this.httpClient.fetchRaw(GRADIUM_REST_TTS_ENDPOINT, {
        method: 'POST',
        headers: {
          'x-api-key': this.apiKey,
          'Content-Type': 'application/json',
          Accept: 'audio/wav, application/octet-stream',
        },
        body: JSON.stringify({
          text,
          voice_id: voiceId,
          output_format: 'wav',
          only_audio: true,
          json_config: {
            padding_bonus: paddingBonus,
            rewrite_rules: opts.language,
            temp: 0.7,
          },
        }),
        timeoutMs: REST_TTS_TIMEOUT_MS,
        maxResponseBytes: MAX_TTS_RESPONSE_BYTES,
      });
    } catch (err) {
      const isTimeout = err instanceof AppError && err.status === 504;
      this.logger?.warn?.(
        { language: opts.language, reason: err instanceof Error ? err.message : 'network_error' },
        'Gradium REST TTS request failed'
      );
      throw new GradiumServiceError(
        isTimeout ? 'Voice synthesis timed out.' : 'Could not reach voice synthesis service.',
        isTimeout ? 504 : 502,
        isTimeout ? 'gradium_tts_timeout' : 'gradium_upstream_unreachable'
      );
    }

    if (!rawResponse.ok) {
      this.logger?.warn?.(
        { language: opts.language, status: rawResponse.status },
        'Gradium REST TTS endpoint rejected request'
      );
      if (rawResponse.status === 401) {
        throw new GradiumServiceError(
          'Voice service credentials were rejected.',
          503,
          'gradium_auth_error'
        );
      }
      if (rawResponse.status === 429) {
        throw new GradiumServiceError(
          'Voice synthesis rate limit exceeded.',
          429,
          'gradium_rate_limited'
        );
      }
      if (rawResponse.status === 400 || rawResponse.status === 422) {
        throw new GradiumServiceError(
          'Voice synthesis request was rejected.',
          400,
          'gradium_invalid_request'
        );
      }
      throw new GradiumServiceError(
        'Voice synthesis service returned an error.',
        502,
        'gradium_tts_error'
      );
    }

    if (rawResponse.bytes.byteLength < 44) {
      throw new GradiumServiceError(
        'Voice synthesis returned an empty audio stream.',
        502,
        'gradium_empty_audio'
      );
    }

    const copied = new Uint8Array(rawResponse.bytes.byteLength);
    copied.set(rawResponse.bytes);
    return copied.buffer;
  }

  /**
   * Server-side Gradium one-shot REST STT fallback (`POST /api/post/speech/asr`).
   * Streams raw audio bytes with URL-encoded `json_config` and joins NDJSON `text` tokens with spaces.
   */
  async transcribeAudio(
    audioBytes: Uint8Array,
    contentType: string,
    language: AppLocale
  ): Promise<string> {
    if (!this.isConfigured()) {
      throw new GradiumServiceError(
        'Voice service is not configured on this server.',
        503,
        'gradium_unconfigured'
      );
    }

    if (audioBytes.byteLength === 0) {
      throw new GradiumServiceError(
        'Audio payload must not be empty.',
        400,
        'gradium_empty_audio'
      );
    }

    if (audioBytes.byteLength > MAX_ASR_INPUT_BYTES) {
      throw new GradiumServiceError(
        'Audio payload exceeds 5 MB limit.',
        413,
        'gradium_audio_too_large'
      );
    }

    const baseMime = normalizeBaseMimeType(contentType);
    if (!ALLOWED_ASR_CONTENT_TYPES.has(baseMime)) {
      throw new GradiumServiceError(
        'Unsupported audio Content-Type. Use audio/wav, audio/ogg, audio/webm, or audio/pcm.',
        415,
        'gradium_unsupported_media_type'
      );
    }

    const url = new URL(GRADIUM_REST_ASR_ENDPOINT);
    url.searchParams.set('json_config', JSON.stringify({ language, delay_in_frames: 10 }));
    const upstreamContentType = baseMime === 'audio/webm' ? 'audio/ogg' : baseMime;
    if (baseMime === 'audio/webm') {
      url.searchParams.set('input_format', 'opus');
    }

    let rawResponse;
    try {
      rawResponse = await this.httpClient.fetchRaw(url.toString(), {
        method: 'POST',
        headers: {
          'x-api-key': this.apiKey,
          'Content-Type': upstreamContentType,
          Accept: 'application/x-ndjson, application/json, text/plain',
        },
        body: audioBytes,
        timeoutMs: REST_ASR_TIMEOUT_MS,
        maxResponseBytes: MAX_ASR_RESPONSE_BYTES,
      });
    } catch (err) {
      const isTimeout = err instanceof AppError && err.status === 504;
      this.logger?.warn?.(
        { language, reason: err instanceof Error ? err.message : 'network_error' },
        'Gradium REST ASR request failed'
      );
      throw new GradiumServiceError(
        isTimeout ? 'Voice transcription timed out.' : 'Could not reach voice transcription service.',
        isTimeout ? 504 : 502,
        isTimeout ? 'gradium_asr_timeout' : 'gradium_upstream_unreachable'
      );
    }

    if (!rawResponse.ok) {
      this.logger?.warn?.(
        { language, status: rawResponse.status, contentType: baseMime },
        'Gradium REST ASR endpoint rejected request'
      );
      if (rawResponse.status === 401) {
        throw new GradiumServiceError(
          'Voice service credentials were rejected.',
          503,
          'gradium_auth_error'
        );
      }
      if (rawResponse.status === 429) {
        throw new GradiumServiceError(
          'Voice transcription rate limit exceeded.',
          429,
          'gradium_rate_limited'
        );
      }
      if (rawResponse.status === 400 || rawResponse.status === 422) {
        throw new GradiumServiceError(
          'Audio could not be decoded for transcription.',
          400,
          'gradium_invalid_audio'
        );
      }
      throw new GradiumServiceError(
        'Voice transcription service returned an error.',
        502,
        'gradium_asr_error'
      );
    }

    const messages: Record<string, unknown>[] = [];
    for (const rawLine of rawResponse.text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (line.length === 0) {
        continue;
      }
      try {
        const parsed: unknown = JSON.parse(line);
        if (isPlainRecord(parsed)) {
          messages.push(parsed);
        }
      } catch {
        // Ignore non-JSON trailing fragments.
      }
    }

    const words = messages
      .filter((m) => m.type === 'text' && typeof m.text === 'string')
      .map((m) => (m.text as string).trim())
      .filter((word) => word.length > 0);

    if (words.length === 0) {
      const errorMsg = messages.find((m) => m.type === 'error');
      if (errorMsg) {
        this.logger?.warn?.(
          { language, code: typeof errorMsg.code === 'number' ? errorMsg.code : undefined },
          'Gradium REST ASR stream returned error frame'
        );
        throw new GradiumServiceError(
          'Voice transcription stream returned an error.',
          502,
          'gradium_asr_stream_error'
        );
      }
    }

    return words.join(' ').trim();
  }

  async checkKeyHealth(): Promise<'ok' | 'unconfigured' | 'error'> {
    if (!this.isConfigured()) {
      return 'unconfigured';
    }
    try {
      const response = await this.httpClient.fetchRaw(GRADIUM_CREDITS_ENDPOINT, {
        method: 'GET',
        headers: {
          'x-api-key': this.apiKey,
          Accept: 'application/json',
        },
        timeoutMs: HEALTH_TIMEOUT_MS,
        maxResponseBytes: 64 * 1024,
      });
      return response.ok ? 'ok' : 'error';
    } catch {
      return 'error';
    }
  }
}
