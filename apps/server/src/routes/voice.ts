import type { Context, Hono, MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import {
  appLocaleSchema,
  voiceTokenRequestSchema,
  type VoiceTokenResponse,
} from '@fingertip/shared';
import { problemResponse } from '../app.js';
import type { GeminiTriadService } from '../services/gemini.js';
import { GradiumServiceError, type GradiumService } from '../services/gradium.js';
import type { RouteLogger } from './explore.js';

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
  readonly rateLimit?: MiddlewareHandler;
  readonly isJudgeAuthorized?: (c: Context) => boolean;
  readonly logger?: RouteLogger;
}

function extractBaseContentType(headerValue: string | undefined): string {
  if (!headerValue) {
    return '';
  }
  const semi = headerValue.indexOf(';');
  return (semi >= 0 ? headerValue.slice(0, semi) : headerValue).trim().toLowerCase();
}

export function registerVoiceRoutes(app: Hono, deps: VoiceRouteDeps): void {
  // 1. POST /api/voice/token — Short-lived single-use Gradium WS token
  app.use(
    '/api/voice/token',
    bodyLimit({
      maxSize: VOICE_TOKEN_MAX_BODY_BYTES,
      onError: (c) =>
        problemResponse(c, {
          type: 'https://fingertip.app/problems/payload-too-large',
          title: 'Payload Too Large',
          status: 413,
          detail: 'Voice token request exceeds 8 KB limit.',
          instance: c.req.path,
          code: 'payload_too_large',
        }),
    })
  );
  if (deps.rateLimit) {
    app.use('/api/voice/token', deps.rateLimit);
  }

  app.post(
    '/api/voice/token',
    zValidator('json', voiceTokenRequestSchema, (result, c) => {
      if (!result.success) {
        return problemResponse(c, {
          type: 'https://fingertip.app/problems/validation-error',
          title: 'Invalid voice token request',
          status: 400,
          detail: 'Provide channel ("asr" or "tts") and language ("en" or "de").',
          instance: c.req.path,
          code: 'validation_error',
        });
      }
      return undefined;
    }),
    async (c) => {
      if (deps.isJudgeAuthorized && !deps.isJudgeAuthorized(c)) {
        return problemResponse(c, {
          type: 'https://fingertip.app/problems/judge-unlock-required',
          title: 'Judge unlock required',
          status: 401,
          detail: 'Unlock judge access before minting live voice session tokens.',
          instance: c.req.path,
          code: 'judge_unlock_required',
        });
      }

      const payload = c.req.valid('json');
      try {
        const tokenResponse: VoiceTokenResponse = await deps.gradium.mintClientToken(payload);
        c.header('Cache-Control', 'no-store');
        return c.json(tokenResponse, 200);
      } catch (err) {
        if (err instanceof GradiumServiceError) {
          return problemResponse(c, {
            type: `https://fingertip.app/problems/${err.code}`,
            title: err.status === 503 ? 'Voice Service Unavailable' : 'Voice Token Error',
            status: err.status,
            detail: err.message,
            instance: c.req.path,
            code: err.code,
          });
        }
        deps.logger?.error?.(
          {
            path: '/api/voice/token',
            channel: payload.channel,
            reason: err instanceof Error ? err.message : 'voice_token_error',
          },
          'Unexpected voice token minting error'
        );
        return problemResponse(c, {
          type: 'https://fingertip.app/problems/voice-token-error',
          title: 'Voice Token Error',
          status: 502,
          detail: 'Could not mint a live voice session token.',
          instance: c.req.path,
          code: 'voice_token_error',
        });
      }
    }
  );

  // 2. POST /api/voice/speak — Bulletproof server-side Gradium REST TTS returning audio/wav
  app.use(
    '/api/voice/speak',
    bodyLimit({
      maxSize: VOICE_SPEAK_MAX_BODY_BYTES,
      onError: (c) =>
        problemResponse(c, {
          type: 'https://fingertip.app/problems/payload-too-large',
          title: 'Payload Too Large',
          status: 413,
          detail: 'Voice synthesis request exceeds 8 KB limit.',
          instance: c.req.path,
          code: 'payload_too_large',
        }),
    })
  );
  if (deps.rateLimit) {
    app.use('/api/voice/speak', deps.rateLimit);
  }

  app.post(
    '/api/voice/speak',
    zValidator('json', voiceSpeakRequestSchema, (result, c) => {
      if (!result.success) {
        return problemResponse(c, {
          type: 'https://fingertip.app/problems/validation-error',
          title: 'Invalid voice synthesis request',
          status: 400,
          detail: 'Provide text (1 to 600 characters), language ("en" or "de"), and optional speechRate (0.8 to 2.5).',
          instance: c.req.path,
          code: 'validation_error',
        });
      }
      return undefined;
    }),
    async (c) => {
      if (deps.isJudgeAuthorized && !deps.isJudgeAuthorized(c)) {
        return problemResponse(c, {
          type: 'https://fingertip.app/problems/judge-unlock-required',
          title: 'Judge unlock required',
          status: 401,
          detail: 'Unlock judge access before synthesizing live voice audio.',
          instance: c.req.path,
          code: 'judge_unlock_required',
        });
      }

      const payload = c.req.valid('json');
      try {
        const audioBuffer = await deps.gradium.synthesizeSpeech({
          text: payload.text,
          language: payload.language,
          ...(payload.speechRate !== undefined ? { speechRate: payload.speechRate } : {}),
        });
        return c.body(audioBuffer, 200, {
          'Content-Type': 'audio/wav',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
      } catch (err) {
        if (err instanceof GradiumServiceError) {
          return problemResponse(c, {
            type: `https://fingertip.app/problems/${err.code}`,
            title: err.status === 503 ? 'Voice Service Unavailable' : 'Voice Synthesis Error',
            status: err.status,
            detail: err.message,
            instance: c.req.path,
            code: err.code,
          });
        }
        deps.logger?.error?.(
          {
            path: '/api/voice/speak',
            language: payload.language,
            reason: err instanceof Error ? err.message : 'voice_speak_error',
          },
          'Unexpected voice synthesis error'
        );
        return problemResponse(c, {
          type: 'https://fingertip.app/problems/voice-speak-error',
          title: 'Voice Synthesis Error',
          status: 502,
          detail: 'Could not synthesize voice audio.',
          instance: c.req.path,
          code: 'voice_speak_error',
        });
      }
    }
  );

  // 3. POST /api/voice/transcribe — Bulletproof server-side Gradium REST STT returning { transcript }
  app.use(
    '/api/voice/transcribe',
    bodyLimit({
      maxSize: VOICE_TRANSCRIBE_MAX_BODY_BYTES,
      onError: (c) =>
        problemResponse(c, {
          type: 'https://fingertip.app/problems/payload-too-large',
          title: 'Payload Too Large',
          status: 413,
          detail: 'Audio recording exceeds 5 MB limit.',
          instance: c.req.path,
          code: 'payload_too_large',
        }),
    })
  );
  if (deps.rateLimit) {
    app.use('/api/voice/transcribe', deps.rateLimit);
  }

  app.post('/api/voice/transcribe', async (c) => {
    if (deps.isJudgeAuthorized && !deps.isJudgeAuthorized(c)) {
      return problemResponse(c, {
        type: 'https://fingertip.app/problems/judge-unlock-required',
        title: 'Judge unlock required',
        status: 401,
        detail: 'Unlock judge access before transcribing live voice audio.',
        instance: c.req.path,
        code: 'judge_unlock_required',
      });
    }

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
      if (err instanceof GradiumServiceError) {
        return problemResponse(c, {
          type: `https://fingertip.app/problems/${err.code}`,
          title: err.status === 503 ? 'Voice Service Unavailable' : 'Voice Transcription Error',
          status: err.status,
          detail: err.message,
          instance: c.req.path,
          code: err.code,
        });
      }
      deps.logger?.error?.(
        {
          path: '/api/voice/transcribe',
          language: langParsed.data,
          reason: err instanceof Error ? err.message : 'voice_transcribe_error',
        },
        'Unexpected voice transcription error'
      );
      return problemResponse(c, {
        type: 'https://fingertip.app/problems/voice-transcribe-error',
        title: 'Voice Transcription Error',
        status: 502,
        detail: 'Could not transcribe voice audio.',
        instance: c.req.path,
        code: 'voice_transcribe_error',
      });
    }
  });

  // 4. POST /api/voice/converse — Natural multi-turn conversational companion (Gemini 4 Neon)
  app.use(
    '/api/voice/converse',
    bodyLimit({
      maxSize: VOICE_CONVERSE_MAX_BODY_BYTES,
      onError: (c) =>
        problemResponse(c, {
          type: 'https://fingertip.app/problems/payload-too-large',
          title: 'Payload Too Large',
          status: 413,
          detail: 'Voice conversation request exceeds 24 KB limit.',
          instance: c.req.path,
          code: 'payload_too_large',
        }),
    })
  );
  if (deps.rateLimit) {
    app.use('/api/voice/converse', deps.rateLimit);
  }

  app.post(
    '/api/voice/converse',
    zValidator('json', voiceConverseRequestSchema, (result, c) => {
      if (!result.success) {
        return problemResponse(c, {
          type: 'https://fingertip.app/problems/validation-error',
          title: 'Invalid voice conversation request',
          status: 400,
          detail: 'Provide transcript (1 to 1000 characters) and language ("en" or "de").',
          instance: c.req.path,
          code: 'validation_error',
        });
      }
      return undefined;
    }),
    async (c) => {
      if (deps.isJudgeAuthorized && !deps.isJudgeAuthorized(c)) {
        return problemResponse(c, {
          type: 'https://fingertip.app/problems/judge-unlock-required',
          title: 'Judge unlock required',
          status: 401,
          detail: 'Unlock judge access before using the live voice companion.',
          instance: c.req.path,
          code: 'judge_unlock_required',
        });
      }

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
        deps.logger?.error?.(
          {
            path: '/api/voice/converse',
            language: payload.language,
            reason: err instanceof Error ? err.message : 'voice_converse_error',
          },
          'Unexpected voice conversation error'
        );
        return problemResponse(c, {
          type: 'https://fingertip.app/problems/voice-converse-error',
          title: 'Voice Conversation Error',
          status: 502,
          detail: 'Could not process voice conversation turn.',
          instance: c.req.path,
          code: 'voice_converse_error',
        });
      }
    }
  );
}
