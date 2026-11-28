import type { Context, Hono, MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { zValidator } from '@hono/zod-validator';
import { voiceTokenRequestSchema, type VoiceTokenResponse } from '@fingertip/shared';
import { problemResponse } from '../app.js';
import { GradiumServiceError, type GradiumService } from '../services/gradium.js';
import type { RouteLogger } from './explore.js';

const VOICE_TOKEN_MAX_BODY_BYTES = 8 * 1024;

export interface VoiceRouteDeps {
  readonly gradium: GradiumService;
  readonly rateLimit?: MiddlewareHandler;
  readonly isJudgeAuthorized?: (c: Context) => boolean;
  readonly logger?: RouteLogger;
}

export function registerVoiceRoutes(app: Hono, deps: VoiceRouteDeps): void {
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
}
