import { zValidator } from '@hono/zod-validator';
import type { Context, Hono } from 'hono';
import {
  detectImageMagicBytes, plateIdSchema, publishArtifactRequestSchema,
  type PlateDedication, type PublishArtifactResponse, type TactilePlate,
} from '@fingertip/shared';
import { problemResponse } from '../app.js';
import type { StoredPhotoAsset } from '../db/artifactStore.js';
import { AppError } from '../lib/errors.js';
import type { AppLogger } from '../lib/logger.js';
import { validateSafeRouteIdentifier } from '../lib/pathGuards.js';
import { boundedBodyLimit, requireJudgeUnlock, zodProblemHook } from '../lib/routeHelpers.js';

export interface PublishArtifactInput {
  readonly plateId: string; readonly title?: string; readonly isPublic: boolean; readonly dedication?: PlateDedication;
}
export interface ArtifactsRouteDeps {
  readonly getPlateByIdOrSlug: (idOrSlug: string) => Promise<TactilePlate | null> | TactilePlate | null;
  readonly readPhotoByPlateIdOrSlug: (idOrSlug: string) => Promise<StoredPhotoAsset | null> | StoredPhotoAsset | null;
  readonly publishPlate: (input: PublishArtifactInput) => Promise<TactilePlate | null> | TactilePlate | null;
  readonly appOrigin?: string; readonly isJudgeAuthorized?: (c: Context) => boolean; readonly logger?: AppLogger;
}

function artifactProblem(c: Context, status: number, code: string, title: string, detail: string, slug = code.replaceAll('_', '-')): Response {
  return problemResponse(c, { type: `https://fingertip.app/problems/${slug}`, title, status, detail, instance: c.req.path, code });
}

export function registerArtifactRoutes(app: Hono, deps: ArtifactsRouteDeps): void {
  const invalidId = (c: Context) =>
    artifactProblem(c, 400, 'invalid_artifact_id', 'Invalid artifact identifier', 'Artifact identifier contains invalid characters or path segments.');

  app.get('/api/artifacts/:id/photo', async (c) => {
    const id = validateSafeRouteIdentifier(c.req.url, c.req.param('id'), plateIdSchema);
    if (!id) return invalidId(c);

    const photo = await deps.readPhotoByPlateIdOrSlug(id);
    if (!photo || photo.bytes.byteLength === 0) {
      return artifactProblem(c, 404, 'photo_not_found', 'Artifact photo not found', 'This tactile plate does not have a persisted reference photo.');
    }
    if (detectImageMagicBytes(photo.bytes) !== 'image/png') {
      deps.logger?.warn?.({ plateId: id }, 'Rejected non-PNG persisted photo bytes');
      return artifactProblem(c, 500, 'invalid_media', 'Invalid media format', 'Stored media could not be served safely.');
    }
    return c.body(photo.bytes, 200, {
      'Content-Type': photo.mimeType, 'Cache-Control': 'public, max-age=86400, immutable',
      'X-Content-Type-Options': 'nosniff', 'Content-Length': String(photo.bytes.byteLength),
    });
  });

  app.get('/api/artifacts/:id', async (c) => {
    const id = validateSafeRouteIdentifier(c.req.url, c.req.param('id'), plateIdSchema);
    if (!id) return invalidId(c);
    const plate = await deps.getPlateByIdOrSlug(id);
    if (!plate) return artifactProblem(c, 404, 'artifact_not_found', 'Artifact not found', 'No persisted tactile plate matched the requested identifier.', 'not-found');
    c.header('Cache-Control', plate.isPublic ? 'public, max-age=300' : 'private, no-store');
    return c.json(plate, 200);
  });

  app.post(
    '/api/artifacts/publish',
    boundedBodyLimit(16 * 1024, 'Publish payload exceeds the 16 KB limit.'),
    requireJudgeUnlock(deps.isJudgeAuthorized, 'Unlock judge access before publishing plates.'),
    zValidator('json', publishArtifactRequestSchema, zodProblemHook({ title: 'Invalid publish request', detail: 'Publish payload failed schema validation.' })),
    async (c) => {
      const payload = c.req.valid('json');
      const text = payload.dedicationText?.trim() ?? '';
      const sender = payload.senderName?.trim() ?? '';
      const dedication: PlateDedication | undefined = text ? { text, ...(sender ? { senderName: sender } : {}), language: payload.language } : undefined;

      let updated: TactilePlate | null;
      try {
        updated = await deps.publishPlate({
          plateId: payload.plateId,
          ...(payload.title !== undefined ? { title: payload.title } : {}),
          isPublic: payload.isPublic,
          ...(dedication ? { dedication } : {}),
        });
      } catch (err) {
        if (err instanceof AppError) return problemResponse(c, err.toProblemDetails(c.req.path));
        throw err;
      }
      if (!updated) return artifactProblem(c, 404, 'artifact_not_found', 'Artifact not found', 'Cannot publish because no tactile plate matched the provided plateId.', 'not-found');

      const origin = deps.appOrigin?.trim().replace(/\/+$/, '') ?? '';
      const encoded = encodeURIComponent(updated.slug || updated.id);
      const response: PublishArtifactResponse = { id: updated.id, slug: updated.slug, shareUrl: origin ? `${origin}/feel/${encoded}` : `/feel/${encoded}` };
      return c.json(response, 200);
    }
  );
}
