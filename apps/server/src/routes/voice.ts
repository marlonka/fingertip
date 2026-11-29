import type { Context, Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import {
  appLocaleSchema,
  voiceTokenRequestSchema,
  type VoiceTokenResponse,
} from '@fingertip/shared';
import { problemResponse } from '../app.js';
import { AppError } from '../lib/errors.js';
import type { AppLogger } from '../lib/logger.js';
import { boundedBodyLimit, requireJudgeUnlock, zodProblemHook } from '../lib/routeHelpers.js';
import type { GeminiTriadService } from '../services/gemini.js';
import type { GradiumService } from '../services/gradium.js';

const VOICE_TOKEN_MAX_BODY_BYTES = 8 * 1024;
const VOICE_SPEAK_MAX_BODY_BYTES = 8 * 1024;
const VOICE_CONVERSE_MAX_BODY_BYTES = 24 * 1024;
const VOICE_TRANSCRIBE_MAX_BODY_BYTES = 5 * 1024 * 1024;

const ALLOWED_TRANSCRIBE_MIME_TYPES = new Set<string>([
  'audio/wav',
  'audio/ogg',
  'audio/webm',
  'audio/pcm',
]);

const voiceSpeakRequestSchema = z.object({
  text: z.string().trim().min(1).max(600),
  language: appLocaleSchema.default('en'),
  speechRate: z.number().finite().min(0.8).max(2.5).optional(),
});

const voiceConverseRegionSchema = z.object({
  id: z.string().trim().min(1).max(120),
  label: z.string().trim().min(1).max(160),
  description: z.string().trim().max(320).optional(),
  clockBearing: z.string().trim().max(40).optional(),
});

const voiceConverseRequestSchema = z.object({
  transcript: z.string().trim().min(1).max(1_000),
  language: appLocaleSchema.default('en'),
  plateTitle: z.string().trim().max(180).optional(),
  plateSummary: z.string().trim().max(500).optional(),
  regions: z.array(voiceConverseRegionSchema).max(32).optional(),
  activeRegionId: z.string().trim().max(120).optional(),
  pointerNorm: z
    .object({
      x: z.number().finite().min(0).max(1),
      y: z.number().finite().min(0).max(1),
    })
    .optional(),
  previousInteractionId: z.string().trim().max(160).optional(),
});

export interface VoiceRouteDeps {
  readonly gradium: GradiumService;
  readonly gemini?: GeminiTriadService;
  readonly isJudgeAuthorized?: (c: Context) => boolean;
  readonly logger?: AppLogger;
}

function extractBaseContentType(headerValue: string | undefined): string {
  if (!headerValue) {
    return '';
  }
  const semi = headerValue.indexOf(';');
  return (semi >= 0 ? headerValue.slice(0, semi) : headerValue).trim().toLowerCase();
}

function handleVoiceError(
  c: Context,
  err: unknown,
  logger: AppLogger | undefined,
  fallback: {
    readonly code: string;
    readonly title: string;
    readonly detail: string;
    readonly logMsg: string;
    readonly meta: Record<string, unknown>;
  }
): Response {
  if (err instanceof AppError) {
    return problemResponse(c, err.toProblemDetails(c.req.path));
  }
  logger?.error?.(
    {
      ...fallback.meta,
      path: c.req.path,
      reason: err instanceof Error ? err.message : fallback.code,
    },
    fallback.logMsg
  );
  return problemResponse(c, {
    type: `https://fingertip.app/problems/${fallback.code}`,
    title: fallback.title,
    status: 502,
    detail: fallback.detail,
    instance: c.req.path,
    code: fallback.code,
  });
}

export function registerVoiceRoutes(app: Hono, deps: VoiceRouteDeps): void {
  // 1. POST /api/voice/token — Short-lived single-use Gradium WS token
  app.post(
    '/api/voice/token',
    boundedBodyLimit(VOICE_TOKEN_MAX_BODY_BYTES, 'Voice token request exceeds 8 KB limit.'),
    requireJudgeUnlock(
      deps.isJudgeAuthorized,
      'Unlock judge access before minting live voice session tokens.'
    ),
    zValidator(
      'json',
      voiceTokenRequestSchema,
      zodProblemHook({
        title: 'Invalid voice token request',
        detail: 'Provide channel ("asr" or "tts") and language ("en" or "de").',
      })
    ),
    async (c) => {
      const payload = c.req.valid('json');
      try {
        const tokenResponse: VoiceTokenResponse = await deps.gradium.mintClientToken(payload);
        c.header('Cache-Control', 'no-store');
        return c.json(tokenResponse, 200);
      } catch (err) {
        return handleVoiceError(c, err, deps.logger, {
          code: 'voice_token_error',
          title: 'Voice Token Error',
          detail: 'Could not mint a live voice session token.',
          logMsg: 'Unexpected voice token minting error',
          meta: { channel: payload.channel },
        });
      }
    }
  );

  // 2. POST /api/voice/speak — Bulletproof server-side Gradium REST TTS returning audio/wav
  app.post(
    '/api/voice/speak',
    boundedBodyLimit(VOICE_SPEAK_MAX_BODY_BYTES, 'Voice synthesis request exceeds 8 KB limit.'),
    requireJudgeUnlock(
      deps.isJudgeAuthorized,
      'Unlock judge access before synthesizing live voice audio.'
    ),
    zValidator(
      'json',
      voiceSpeakRequestSchema,
      zodProblemHook({
        title: 'Invalid voice synthesis request',
        detail:
          'Provide text (1 to 600 characters), language ("en" or "de"), and optional speechRate (0.8 to 2.5).',
      })
    ),
    async (c) => {
      const payload = c.req.valid('json');
      try {
        const audioBytes = await deps.gradium.synthesizeSpeech({
          text: payload.text,
          language: payload.language,
          ...(payload.speechRate !== undefined ? { speechRate: payload.speechRate } : {}),
        });
        return c.body(audioBytes, 200, {
          'Content-Type': 'audio/wav',
          'Content-Length': String(audioBytes.byteLength),
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
      } catch (err) {
        return handleVoiceError(c, err, deps.logger, {
          code: 'voice_speak_error',
          title: 'Voice Synthesis Error',
          detail: 'Could not synthesize voice audio.',
          logMsg: 'Unexpected voice synthesis error',
          meta: { language: payload.language },
        });
      }
    }
  );

  // 3. POST /api/voice/transcribe — Bulletproof server-side Gradium REST STT returning { transcript }
  app.post(
    '/api/voice/transcribe',
    boundedBodyLimit(VOICE_TRANSCRIBE_MAX_BODY_BYTES, 'Audio recording exceeds 5 MB limit.'),
    requireJudgeUnlock(
      deps.isJudgeAuthorized,
      'Unlock judge access before transcribing live voice audio.'
    ),
    async (c) => {
      const baseContentType = extractBaseContentType(c.req.header('content-type'));
      if (!ALLOWED_TRANSCRIBE_MIME_TYPES.has(baseContentType)) {
        return problemResponse(c, {
          type: 'https://fingertip.app/problems/unsupported-media-type',
          title: 'Unsupported Media Type',
          status: 415,
          detail: 'Audio Content-Type must be audio/wav, audio/ogg, audio/webm, or audio/pcm.',
          instance: c.req.path,
          code: 'unsupported_media_type',
        });
      }

      const rawLang = c.req.query('language') ?? 'en';
      const langParsed = appLocaleSchema.safeParse(rawLang);
      if (!langParsed.success) {
        return problemResponse(c, {
          type: 'https://fingertip.app/problems/validation-error',
          title: 'Invalid language parameter',
          status: 400,
          detail: 'Query parameter language must be "en" or "de".',
          instance: c.req.path,
          code: 'validation_error',
        });
      }

      let rawBuffer: ArrayBuffer;
      try {
        rawBuffer = await c.req.arrayBuffer();
      } catch {
        return problemResponse(c, {
          type: 'https://fingertip.app/problems/invalid-audio',
          title: 'Invalid audio payload',
          status: 400,
          detail: 'Could not read audio request body.',
          instance: c.req.path,
          code: 'invalid_audio',
        });
      }

      const audioBytes = new Uint8Array(rawBuffer);
      if (audioBytes.byteLength === 0) {
        return problemResponse(c, {
          type: 'https://fingertip.app/problems/empty-audio',
          title: 'Empty audio payload',
          status: 400,
          detail: 'Provide non-empty audio bytes to transcribe.',
          instance: c.req.path,
          code: 'empty_audio',
        });
      }
      if (audioBytes.byteLength > VOICE_TRANSCRIBE_MAX_BODY_BYTES) {
        return problemResponse(c, {
          type: 'https://fingertip.app/problems/payload-too-large',
          title: 'Payload Too Large',
          status: 413,
          detail: 'Audio recording exceeds 5 MB limit.',
          instance: c.req.path,
          code: 'payload_too_large',
        });
      }

      try {
        const transcript = await deps.gradium.transcribeAudio(
          audioBytes,
          baseContentType,
          langParsed.data
        );
        c.header('Cache-Control', 'no-store');
        return c.json({ transcript }, 200);
      } catch (err) {
        return handleVoiceError(c, err, deps.logger, {
          code: 'voice_transcribe_error',
          title: 'Voice Transcription Error',
          detail: 'Could not transcribe voice audio.',
          logMsg: 'Unexpected voice transcription error',
          meta: { language: langParsed.data },
        });
      }
    }
  );

  // 4. POST /api/voice/converse — Natural multi-turn conversational companion (Gemini 4 Neon)
  app.post(
    '/api/voice/converse',
    boundedBodyLimit(
      VOICE_CONVERSE_MAX_BODY_BYTES,
      'Voice conversation request exceeds 24 KB limit.'
    ),
    requireJudgeUnlock(
      deps.isJudgeAuthorized,
      'Unlock judge access before using the live voice companion.'
    ),
    zValidator(
      'json',
      voiceConverseRequestSchema,
      zodProblemHook({
        title: 'Invalid voice conversation request',
        detail: 'Provide transcript (1 to 1000 characters) and language ("en" or "de").',
      })
    ),
    async (c) => {
      const payload = c.req.valid('json');
      if (!deps.gemini) {
        return problemResponse(c, {
          type: 'https://fingertip.app/problems/voice-companion-unavailable',
          title: 'Voice Companion Unavailable',
          status: 503,
          detail: 'Conversational AI service is not configured on this server.',
          instance: c.req.path,
          code: 'voice_companion_unavailable',
        });
      }

      try {
        const turn = await deps.gemini.converseVoiceTurn({
          transcript: payload.transcript,
          language: payload.language,
          ...(payload.plateTitle ? { plateTitle: payload.plateTitle } : {}),
          ...(payload.plateSummary ? { plateSummary: payload.plateSummary } : {}),
          ...(payload.regions ? { regions: payload.regions } : {}),
          ...(payload.activeRegionId ? { activeRegionId: payload.activeRegionId } : {}),
          ...(payload.pointerNorm ? { pointerNorm: payload.pointerNorm } : {}),
          ...(payload.previousInteractionId
            ? { previousInteractionId: payload.previousInteractionId }
            : {}),
        });
        c.header('Cache-Control', 'no-store');
        return c.json(turn, 200);
      } catch (err) {
        return handleVoiceError(c, err, deps.logger, {
          code: 'voice_converse_error',
          title: 'Voice Conversation Error',
          detail: 'Could not process voice conversation turn.',
          logMsg: 'Unexpected voice conversation error',
          meta: { language: payload.language },
        });
      }
    }
  );
}
