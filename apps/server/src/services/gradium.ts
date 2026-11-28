import { z } from 'zod';
import {
  GRADIUM_CONSTANTS,
  type AppLocale,
  type VoiceTokenRequest,
  type VoiceTokenResponse,
} from '@fingertip/shared';

const GRADIUM_CREDITS_ENDPOINT = `${GRADIUM_CONSTANTS.API_BASE}/usages/credits`;
const TOKEN_REQUEST_TIMEOUT_MS = 8_000;
const HEALTH_TIMEOUT_MS = 5_000;
const DEFAULT_TOKEN_TTL_SECONDS = 180;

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
    return Math.round(clampNumber(expiresIn, 30, 300));
  }
  if (expiresAt) {
    const parsedMs = Date.parse(expiresAt);
    if (Number.isFinite(parsedMs)) {
      const deltaSeconds = Math.floor((parsedMs - Date.now()) / 1_000);
      if (deltaSeconds > 0) {
        return Math.round(clampNumber(deltaSeconds, 30, 300));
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
  private readonly fetchImpl: typeof fetch;

  constructor(options: GradiumServiceOptions = {}) {
    this.apiKey = (options.apiKey ?? process.env['GRADIUM_API_KEY'] ?? '').trim();
    const rawPronunciation = options.pronunciationId?.trim();
    this.defaultPronunciationId =
      rawPronunciation && rawPronunciation.length > 0 ? rawPronunciation : undefined;
    this.logger = options.logger;
    this.fetchImpl = options.fetchImpl ?? fetch;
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

    let response: Response;
    try {
      response = await this.fetchImpl(GRADIUM_CONSTANTS.TOKEN_ENDPOINT, {
        method: 'GET',
        headers: {
          'x-api-key': this.apiKey,
          Accept: 'application/json',
        },
        redirect: 'error',
        signal: AbortSignal.timeout(TOKEN_REQUEST_TIMEOUT_MS),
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

    if (!response.ok) {
      this.logger?.warn?.(
        { channel: request.channel, status: response.status },
        'Gradium token endpoint rejected request'
      );
      throw new GradiumServiceError(
        response.status === 401
          ? 'Voice service credentials were rejected.'
          : 'Voice token service returned an error.',
        response.status === 401 ? 503 : 502,
        'gradium_token_error'
      );
    }

    let json: unknown;
    try {
      json = await response.json();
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

  async checkKeyHealth(): Promise<'ok' | 'unconfigured' | 'error'> {
    if (!this.isConfigured()) {
      return 'unconfigured';
    }
    try {
      const response = await this.fetchImpl(GRADIUM_CREDITS_ENDPOINT, {
        method: 'GET',
        headers: {
          'x-api-key': this.apiKey,
          Accept: 'application/json',
        },
        redirect: 'error',
        signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
      });
      return response.ok ? 'ok' : 'error';
    } catch {
      return 'error';
    }
  }
}
