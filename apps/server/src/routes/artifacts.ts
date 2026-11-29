import { zValidator } from '@hono/zod-validator';
import type { Context, Hono } from 'hono';
import {
  detectImageMagicBytes,
  plateIdSchema,
  publishArtifactRequestSchema,
  type PlateDedication,
  type PublishArtifactResponse,
  type TactilePlate,
} from '@fingertip/shared';
import { problemResponse } from '../app.js';
import type { StoredPhotoAsset } from '../db/artifactStore.js';
import { AppError } from '../lib/errors.js';
import type { AppLogger } from '../lib/logger.js';
import { validateSafeRouteIdentifier } from '../lib/pathGuards.js';
import { boundedBodyLimit, requireJudgeUnlock, zodProblemHook } from '../lib/routeHelpers.js';

export interface PublishArtifactInput {
  readonly plateId: string;
  readonly title?: string;
  readonly isPublic: boolean;
  readonly dedication?: PlateDedication;
}

export interface ArtifactsRouteDeps {
  readonly getPlateByIdOrSlug: (
    idOrSlug: string
  ) => Promise<TactilePlate | null> | TactilePlate | null;
  readonly readPhotoByPlateIdOrSlug: (
    idOrSlug: string
  ) => Promise<StoredPhotoAsset | null> | StoredPhotoAsset | null;
  readonly publishPlate: (
    input: PublishArtifactInput
  ) => Promise<TactilePlate | null> | TactilePlate | null;
  readonly appOrigin?: string;
  readonly isJudgeAuthorized?: (c: Context) => boolean;
  readonly logger?: AppLogger;
}

const PUBLISH_MAX_BODY_BYTES = 16 * 1024;

function buildShareUrl(appOrigin: string | undefined, slugOrId: string): string {
  const encoded = encodeURIComponent(slugOrId);
  const trimmedOrigin = appOrigin?.trim().replace(/\/+$/, '') ?? '';
  return trimmedOrigin.length > 0 ? `${trimmedOrigin}/feel/${encoded}` : `/feel/${encoded}`;
}

export function registerArtifactRoutes(app: Hono, deps: ArtifactsRouteDeps): void {
  // GET /api/artifacts/:id/photo — single-JOIN zero-copy PNG streaming at 0 Espresso calls
  app.get('/api/artifacts/:id/photo', async (c) => {
    const id = validateSafeRouteIdentifier(c.req.url, c.req.param('id'), plateIdSchema);
    if (!id) {
      return problemResponse(c, {
        type: 'https://fingertip.app/problems/invalid-artifact-id',
        title: 'Invalid artifact identifier',
        status: 400,
        detail: 'Artifact identifier contains invalid characters or path segments.',
        instance: c.req.path,
        code: 'invalid_artifact_id',
      });
    }

    const photo = await deps.readPhotoByPlateIdOrSlug(id);
    if (!photo || photo.bytes.byteLength === 0) {
      return problemResponse(c, {
        type: 'https://fingertip.app/problems/photo-not-found',
        title: 'Artifact photo not found',
        status: 404,
        detail: 'This tactile plate does not have a persisted reference photo.',
        instance: c.req.path,
        code: 'photo_not_found',
      });
    }

    if (detectImageMagicBytes(photo.bytes) !== 'image/png') {
      deps.logger?.warn?.({ plateId: id }, 'Rejected non-PNG persisted photo bytes');
      return problemResponse(c, {
        type: 'https://fingertip.app/problems/invalid-media',
        title: 'Invalid media format',
        status: 500,
        detail: 'Stored media could not be served safely.',
        instance: c.req.path,
        code: 'invalid_media',
      });
    }

    return c.body(photo.bytes, 200, {
      'Content-Type': photo.mimeType,
      'Cache-Control': 'public, max-age=86400, immutable',
      'X-Content-Type-Options': 'nosniff',
      'Content-Length': String(photo.bytes.byteLength),
    });
  });

  // GET /api/artifacts/:id — returns persisted TactilePlate at 0 Espresso calls
  app.get('/api/artifacts/:id', async (c) => {
    const id = validateSafeRouteIdentifier(c.req.url, c.req.param('id'), plateIdSchema);
    if (!id) {
      return problemResponse(c, {
        type: 'https://fingertip.app/problems/invalid-artifact-id',
        title: 'Invalid artifact identifier',
        status: 400,
        detail: 'Artifact identifier contains invalid characters or path segments.',
        instance: c.req.path,
        code: 'invalid_artifact_id',
      });
    }

    const plate = await deps.getPlateByIdOrSlug(id);
    if (!plate) {
      return problemResponse(c, {
        type: 'https://fingertip.app/problems/not-found',
        title: 'Artifact not found',
        status: 404,
        detail: 'No persisted tactile plate matched the requested identifier.',
        instance: c.req.path,
        code: 'artifact_not_found',
      });
    }

    c.header('Cache-Control', plate.isPublic ? 'public, max-age=300' : 'private, no-store');
    return c.json(plate, 200);
  });

  // POST /api/artifacts/publish — persists dedication, senderName, and public visibility
  app.post(
    '/api/artifacts/publish',
    boundedBodyLimit(PUBLISH_MAX_BODY_BYTES, 'Publish payload exceeds the 16 KB limit.'),
    // The only state-mutating artifact route: gate it like the other judge-locked POSTs.
    requireJudgeUnlock(deps.isJudgeAuthorized, 'Unlock judge access before publishing plates.'),
    zValidator(
      'json',
      publishArtifactRequestSchema,
      zodProblemHook({
        title: 'Invalid publish request',
        detail: 'Publish payload failed schema validation.',
      })
    ),
    async (c) => {
      const payload = c.req.valid('json');
      const trimmedDedication = payload.dedicationText?.trim() ?? '';
      const trimmedSender = payload.senderName?.trim() ?? '';

      const dedication: PlateDedication | undefined =
        trimmedDedication.length > 0
          ? {
              text: trimmedDedication,
              ...(trimmedSender.length > 0 ? { senderName: trimmedSender } : {}),
              language: payload.language,
            }
          : undefined;

      let updated: TactilePlate | null;
      try {
        updated = await deps.publishPlate({
          plateId: payload.plateId,
          ...(payload.title !== undefined ? { title: payload.title } : {}),
          isPublic: payload.isPublic,
          ...(dedication !== undefined ? { dedication } : {}),
        });
      } catch (err) {
        if (err instanceof AppError) {
          return problemResponse(c, err.toProblemDetails(c.req.path));
        }
        throw err;
      }

      if (!updated) {
        return problemResponse(c, {
          type: 'https://fingertip.app/problems/not-found',
          title: 'Artifact not found',
          status: 404,
          detail: 'Cannot publish because no tactile plate matched the provided plateId.',
          instance: c.req.path,
          code: 'artifact_not_found',
        });
      }

      const response: PublishArtifactResponse = {
        id: updated.id,
        slug: updated.slug,
        shareUrl: buildShareUrl(deps.appOrigin, updated.slug || updated.id),
      };

      return c.json(response, 200);
    }
  );
}
