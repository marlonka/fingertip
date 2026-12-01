import { z } from 'zod';
import { GRADIUM_CONSTANTS, type AppLocale, type VoiceTokenRequest, type VoiceTokenResponse } from '@fingertip/shared';
import { AppError } from '../lib/errors.js';
import { SafeHttpClient, type SafeFetchRequestOptions, type SafeRawResponse } from '../lib/httpClient.js';
import type { AppLogger } from '../lib/logger.js';

const GRADIUM_HOST = 'api.gradium.ai';
const REST_TTS_URL = `${GRADIUM_CONSTANTS.API_BASE}/post/speech/tts`;
const REST_ASR_URL = `${GRADIUM_CONSTANTS.API_BASE}/post/speech/asr`;
const MAX_TTS_RESPONSE_BYTES = 12 * 1024 * 1024;
const MAX_ASR_INPUT_BYTES = 5 * 1024 * 1024;
const ALLOWED_ASR_MIMES = new Set(['audio/wav', 'audio/ogg', 'audio/webm', 'audio/pcm']);

export interface GradiumServiceOptions { readonly apiKey?: string; readonly logger?: AppLogger; readonly fetchImpl?: typeof fetch }
export interface GradiumSynthesizeSpeechOptions { readonly text: string; readonly language?: AppLocale; readonly speechRate?: number; readonly voiceVariant?: 'primary' | 'alt' }

export class GradiumServiceError extends AppError {
  constructor(message: string, status: number, code: string) {
    super({ status, code, title: status === 503 ? 'Voice Service Unavailable' : 'Voice Service Error', detail: message, exposeDetail: true });
    this.name = 'GradiumServiceError';
  }
}

const tokenPayloadSchema = z.object({
  token: z.string().trim().min(1),
  expires_at: z.string().optional(),
  expires_in: z.number().finite().positive().optional(),
});

const clamp = (v: number, min: number, max: number): number => (Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : min);

export function mapSpeechRateToPaddingBonus(speechRate: number): number {
  const clamped = Number.isFinite(speechRate) ? Math.round(clamp(speechRate, 0.8, 2.5) * 100) / 100 : 1.0;
  const base = GRADIUM_CONSTANTS.DEFAULT_PADDING_BONUS;
  const raw = clamped < 1.0 ? base + ((1.0 - clamped) / 0.2) * (0.8 - base) : base + ((clamped - 1.0) / 1.5) * (-2.0 - base);
  return Math.round(clamp(raw, -2.0, 0.8) * 100) / 100;
}

function computeExpiresInSeconds(expiresAt?: string, expiresIn?: number): number {
  if (typeof expiresIn === 'number' && Number.isFinite(expiresIn) && expiresIn > 0) return Math.round(clamp(expiresIn, 5, 300));
  if (expiresAt) {
    const delta = Math.floor((Date.parse(expiresAt) - Date.now()) / 1_000);
    if (Number.isFinite(delta) && delta > 0) return Math.round(clamp(delta, 5, 300));
  }
  return 180;
}

export function resolveGradiumVoiceId(_language?: AppLocale, variant: 'primary' | 'alt' = 'primary'): string {
  return variant === 'alt' ? GRADIUM_CONSTANTS.VOICES.enAlt : GRADIUM_CONSTANTS.VOICES.enPrimary;
}

interface GradiumCallSpec {
  readonly label: string;
  readonly meta: Record<string, unknown>;
  readonly unreachable: string;
  readonly timeout?: readonly [msg: string, code: string];
  readonly authCode?: string;
  readonly rateMsg?: string;
  readonly badReq?: readonly [msg: string, code: string];
  readonly generic: readonly [msg: string, code: string];
}

export class GradiumService {
  private readonly apiKey: string;
  private readonly logger?: AppLogger;
  private readonly httpClient: SafeHttpClient;

  constructor(options: GradiumServiceOptions = {}) {
    this.apiKey = (options.apiKey ?? process.env['GRADIUM_API_KEY'] ?? '').trim();
    this.logger = options.logger;
    this.httpClient = new SafeHttpClient({
      allowedHosts: [GRADIUM_HOST],
      defaultTimeoutMs: 15_000,
      defaultMaxResponseBytes: MAX_TTS_RESPONSE_BYTES,
      allowHttpLocalhost: false,
      fetchImpl: options.fetchImpl,
    });
  }

  isConfigured(): boolean { return this.apiKey.length > 0; }
  resolveVoiceId(language?: AppLocale, variant: 'primary' | 'alt' = 'primary'): string { return resolveGradiumVoiceId(language, variant); }

  private async request(url: string, opts: SafeFetchRequestOptions, spec: GradiumCallSpec): Promise<SafeRawResponse> {
    if (!this.isConfigured()) throw new GradiumServiceError('Voice service is not configured on this server.', 503, 'gradium_unconfigured');

    let res: SafeRawResponse;
    try {
      res = await this.httpClient.fetchRaw(url, { ...opts, headers: { 'x-api-key': this.apiKey, ...opts.headers } });
    } catch (err) {
      const isTimeout = Boolean(spec.timeout) && err instanceof AppError && err.status === 504;
      this.logger?.warn?.({ ...spec.meta, reason: err instanceof Error ? err.message : 'network_error' }, `${spec.label} failed`);
      throw new GradiumServiceError(
        isTimeout && spec.timeout ? spec.timeout[0] : spec.unreachable,
        isTimeout ? 504 : 502,
        isTimeout && spec.timeout ? spec.timeout[1] : 'gradium_upstream_unreachable'
      );
    }

    if (!res.ok) {
      this.logger?.warn?.({ ...spec.meta, status: res.status }, `${spec.label} rejected request`);
      if (res.status === 401) throw new GradiumServiceError('Voice service credentials were rejected.', 503, spec.authCode ?? 'gradium_auth_error');
      if (res.status === 429 && spec.rateMsg) throw new GradiumServiceError(spec.rateMsg, 429, 'gradium_rate_limited');
      if ((res.status === 400 || res.status === 422) && spec.badReq) throw new GradiumServiceError(spec.badReq[0], 400, spec.badReq[1]);
      throw new GradiumServiceError(spec.generic[0], 502, spec.generic[1]);
    }
    return res;
  }

  async mintClientToken(request: VoiceTokenRequest): Promise<VoiceTokenResponse> {
    const res = await this.request(
      GRADIUM_CONSTANTS.TOKEN_ENDPOINT,
      { method: 'GET', headers: { Accept: 'application/json' }, timeoutMs: 8_000, maxResponseBytes: 64 * 1024 },
      {
        label: 'Gradium token request', meta: { channel: request.channel },
        unreachable: 'Could not reach voice token service.', authCode: 'gradium_token_error',
        generic: ['Voice token service returned an error.', 'gradium_token_error'],
      }
    );

    let json: unknown;
    try { json = JSON.parse(res.text); } catch {
      throw new GradiumServiceError('Voice token service returned malformed JSON.', 502, 'gradium_invalid_response');
    }
    const parsed = tokenPayloadSchema.safeParse(json);
    if (!parsed.success) throw new GradiumServiceError('Voice token payload was incomplete.', 502, 'gradium_invalid_payload');

    return {
      token: parsed.data.token,
      wsUrl: request.channel === 'asr' ? GRADIUM_CONSTANTS.WS_ASR_URL : GRADIUM_CONSTANTS.WS_TTS_URL,
      voiceId: this.resolveVoiceId(request.language),
      expiresInSeconds: computeExpiresInSeconds(parsed.data.expires_at, parsed.data.expires_in),
      mode: 'direct',
    };
  }

  /** Server-side Gradium one-shot REST TTS returning raw 48 kHz 16-bit mono WAV bytes. */
  async synthesizeSpeech(opts: GradiumSynthesizeSpeechOptions): Promise<Uint8Array<ArrayBuffer>> {
    const text = opts.text.trim();
    if (!text || text.length > 600) throw new GradiumServiceError('Speech synthesis text must be between 1 and 600 characters.', 400, 'gradium_invalid_text');

    const res = await this.request(
      REST_TTS_URL,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'audio/wav, application/octet-stream' },
        body: JSON.stringify({
          text, voice_id: this.resolveVoiceId('en', opts.voiceVariant ?? 'primary'), output_format: 'wav', only_audio: true,
          json_config: { padding_bonus: mapSpeechRateToPaddingBonus(opts.speechRate ?? 1.0), rewrite_rules: 'en', temp: 0.7 },
        }),
        timeoutMs: 15_000, maxResponseBytes: MAX_TTS_RESPONSE_BYTES, decodeText: false,
      },
      {
        label: 'Gradium REST TTS', meta: { language: 'en' },
        unreachable: 'Could not reach voice synthesis service.', timeout: ['Voice synthesis timed out.', 'gradium_tts_timeout'],
        rateMsg: 'Voice synthesis rate limit exceeded.', badReq: ['Voice synthesis request was rejected.', 'gradium_invalid_request'],
        generic: ['Voice synthesis service returned an error.', 'gradium_tts_error'],
      }
    );
    if (res.bytes.byteLength < 44) throw new GradiumServiceError('Voice synthesis returned an empty audio stream.', 502, 'gradium_empty_audio');
    return res.bytes;
  }

  /** Server-side Gradium one-shot REST STT streaming raw audio bytes and joining NDJSON `text` tokens. */
  async transcribeAudio(audioBytes: Uint8Array, contentType: string, _language: AppLocale = 'en'): Promise<string> {
    if (!this.isConfigured()) throw new GradiumServiceError('Voice service is not configured on this server.', 503, 'gradium_unconfigured');
    if (audioBytes.byteLength === 0) throw new GradiumServiceError('Audio payload must not be empty.', 400, 'gradium_empty_audio');
    if (audioBytes.byteLength > MAX_ASR_INPUT_BYTES) throw new GradiumServiceError('Audio payload exceeds 5 MB limit.', 413, 'gradium_audio_too_large');

    const semi = contentType.indexOf(';');
    const baseMime = (semi >= 0 ? contentType.slice(0, semi) : contentType).trim().toLowerCase();
    if (!ALLOWED_ASR_MIMES.has(baseMime)) {
      throw new GradiumServiceError('Unsupported audio Content-Type. Use audio/wav, audio/ogg, audio/webm, or audio/pcm.', 415, 'gradium_unsupported_media_type');
    }

    const url = new URL(REST_ASR_URL);
    url.searchParams.set('json_config', JSON.stringify({ language: 'en', delay_in_frames: 10 }));
    if (baseMime === 'audio/webm') url.searchParams.set('input_format', 'opus');

    const res = await this.request(
      url.toString(),
      {
        method: 'POST',
        headers: { 'Content-Type': baseMime === 'audio/webm' ? 'audio/ogg' : baseMime, Accept: 'application/x-ndjson, application/json, text/plain' },
        body: audioBytes, timeoutMs: 15_000, maxResponseBytes: 2 * 1024 * 1024,
      },
      {
        label: 'Gradium REST ASR', meta: { language: 'en', contentType: baseMime },
        unreachable: 'Could not reach voice transcription service.', timeout: ['Voice transcription timed out.', 'gradium_asr_timeout'],
        rateMsg: 'Voice transcription rate limit exceeded.', badReq: ['Audio could not be decoded for transcription.', 'gradium_invalid_audio'],
        generic: ['Voice transcription service returned an error.', 'gradium_asr_error'],
      }
    );

    const messages: Record<string, unknown>[] = [];
    for (const line of res.text.split(/\r?\n/)) {
      const t = line.trim();
      if (!t) continue;
      try {
        const parsed: unknown = JSON.parse(t);
        if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) messages.push(parsed as Record<string, unknown>);
      } catch { /* ignore trailing fragment */ }
    }

    const words = messages.filter((m) => m['type'] === 'text' && typeof m['text'] === 'string').map((m) => (m['text'] as string).trim()).filter(Boolean);
    if (!words.length) {
      const errorMsg = messages.find((m) => m['type'] === 'error');
      if (errorMsg) {
        this.logger?.warn?.({ language: 'en', code: typeof errorMsg['code'] === 'number' ? errorMsg['code'] : undefined }, 'Gradium REST ASR stream returned error frame');
        throw new GradiumServiceError('Voice transcription stream returned an error.', 502, 'gradium_asr_stream_error');
      }
    }
    return words.join(' ').trim();
  }
}
