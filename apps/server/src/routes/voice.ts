import type { Context, Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import {
  appLocaleSchema, liveTokenRequestSchema, voiceTokenRequestSchema,
  type LiveTokenResponse, type VoiceTokenResponse,
} from '@fingertip/shared';
import { problemResponse } from '../app.js';
import { AppError } from '../lib/errors.js';
import type { AppLogger } from '../lib/logger.js';
import { boundedBodyLimit, requireJudgeUnlock, zodProblemHook } from '../lib/routeHelpers.js';
import type { GeminiLiveTokenService } from '../services/geminiLive.js';
import type { GradiumService } from '../services/gradium.js';

const JSON_LIMIT = 8 * 1024;
const AUDIO_LIMIT = 5 * 1024 * 1024;
const ALLOWED_AUDIO_MIMES = new Set(['audio/wav', 'audio/ogg', 'audio/webm', 'audio/pcm']);
const voiceSpeakRequestSchema = z.object({
  text: z.string().trim().min(1).max(600),
  language: appLocaleSchema.default('en'),
  speechRate: z.number().finite().min(0.8).max(2.5).optional(),
});

export interface VoiceRouteDeps {
  readonly gradium: GradiumService;
  readonly geminiLive?: GeminiLiveTokenService;
  readonly isJudgeAuthorized?: (c: Context) => boolean;
  readonly logger?: AppLogger;
}

function voiceProblem(c: Context, status: number, code: string, title: string, detail: string, slug = code.replaceAll('_', '-')): Response {
  return problemResponse(c, { type: `https://fingertip.app/problems/${slug}`, title, status, detail, instance: c.req.path, code });
}

function handleVoiceError(c: Context, err: unknown, logger: AppLogger | undefined, code: string, title: string, detail: string, meta: Record<string, unknown> = {}): Response {
  if (err instanceof AppError) return problemResponse(c, err.toProblemDetails(c.req.path));
  logger?.error?.({ ...meta, path: c.req.path, errorName: err instanceof Error ? err.name : code }, `Unexpected ${title.toLowerCase()}`);
  return voiceProblem(c, 502, code, title, detail, code);
}

export function registerVoiceRoutes(app: Hono, deps: VoiceRouteDeps): void {
  const gate = (detail: string) => requireJudgeUnlock(deps.isJudgeAuthorized, detail);

  app.post(
    '/api/live/token',
    boundedBodyLimit(JSON_LIMIT, 'Live voice token request exceeds 8 KB limit.'),
    gate('Unlock judge access before minting live voice session tokens.'),
    zValidator('json', liveTokenRequestSchema, zodProblemHook({ title: 'Invalid live token request', detail: 'Provide optional plateTitle, plateSummary, and resumptionHandle.' })),
    async (c) => {
      if (!deps.geminiLive) return voiceProblem(c, 503, 'gemini_live_unconfigured', 'Live Voice Service Unavailable', 'Gemini Live voice service is not configured on this server.');
      try {
        const res: LiveTokenResponse = await deps.geminiLive.mintEphemeralToken(c.req.valid('json'));
        c.header('Cache-Control', 'no-store');
        return c.json(res, 200);
      } catch (err) {
        return handleVoiceError(c, err, deps.logger, 'gemini_live_token_error', 'Live Voice Token Error', 'Could not mint a Gemini Live session token.');
      }
    }
  );

  app.post(
    '/api/voice/token',
    boundedBodyLimit(JSON_LIMIT, 'Voice token request exceeds 8 KB limit.'),
    gate('Unlock judge access before minting live voice session tokens.'),
    zValidator('json', voiceTokenRequestSchema, zodProblemHook({ title: 'Invalid voice token request', detail: 'Provide channel ("asr" or "tts") and language ("en").' })),
    async (c) => {
      const payload = c.req.valid('json');
      try {
        const res: VoiceTokenResponse = await deps.gradium.mintClientToken({ channel: payload.channel, language: 'en' });
        c.header('Cache-Control', 'no-store');
        return c.json(res, 200);
      } catch (err) {
        return handleVoiceError(c, err, deps.logger, 'voice_token_error', 'Voice Token Error', 'Could not mint a live voice session token.', { channel: payload.channel });
      }
    }
  );

  app.post(
    '/api/voice/speak',
    boundedBodyLimit(JSON_LIMIT, 'Voice synthesis request exceeds 8 KB limit.'),
    gate('Unlock judge access before synthesizing live voice audio.'),
    zValidator('json', voiceSpeakRequestSchema, zodProblemHook({ title: 'Invalid voice synthesis request', detail: 'Provide text (1 to 600 characters), language ("en"), and optional speechRate (0.8 to 2.5).' })),
    async (c) => {
      const payload = c.req.valid('json');
      try {
        const bytes = await deps.gradium.synthesizeSpeech({ text: payload.text, language: 'en', ...(payload.speechRate !== undefined ? { speechRate: payload.speechRate } : {}) });
        return c.body(bytes, 200, {
          'Content-Type': 'audio/wav', 'Content-Length': String(bytes.byteLength),
          'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
        });
      } catch (err) {
        return handleVoiceError(c, err, deps.logger, 'voice_speak_error', 'Voice Synthesis Error', 'Could not synthesize voice audio.', { language: 'en' });
      }
    }
  );

  app.post(
    '/api/voice/transcribe',
    boundedBodyLimit(AUDIO_LIMIT, 'Audio recording exceeds 5 MB limit.'),
    gate('Unlock judge access before transcribing live voice audio.'),
    async (c) => {
      const rawCt = c.req.header('content-type') ?? '';
      const semi = rawCt.indexOf(';');
      const baseMime = (semi >= 0 ? rawCt.slice(0, semi) : rawCt).trim().toLowerCase();
      if (!ALLOWED_AUDIO_MIMES.has(baseMime)) return voiceProblem(c, 415, 'unsupported_media_type', 'Unsupported Media Type', 'Audio Content-Type must be audio/wav, audio/ogg, audio/webm, or audio/pcm.');
      if (!appLocaleSchema.safeParse(c.req.query('language') ?? 'en').success) return voiceProblem(c, 400, 'validation_error', 'Invalid language parameter', 'Query parameter language must be "en".');

      let audioBytes: Uint8Array;
      try { audioBytes = new Uint8Array(await c.req.arrayBuffer()); } catch { return voiceProblem(c, 400, 'invalid_audio', 'Invalid audio payload', 'Could not read audio request body.'); }
      if (audioBytes.byteLength === 0) return voiceProblem(c, 400, 'empty_audio', 'Empty audio payload', 'Provide non-empty audio bytes to transcribe.');
      if (audioBytes.byteLength > AUDIO_LIMIT) return voiceProblem(c, 413, 'payload_too_large', 'Payload Too Large', 'Audio recording exceeds 5 MB limit.');

      try {
        const transcript = await deps.gradium.transcribeAudio(audioBytes, baseMime, 'en');
        c.header('Cache-Control', 'no-store');
        return c.json({ transcript }, 200);
      } catch (err) {
        return handleVoiceError(c, err, deps.logger, 'voice_transcribe_error', 'Voice Transcription Error', 'Could not transcribe voice audio.', { language: 'en' });
      }
    }
  );
}
