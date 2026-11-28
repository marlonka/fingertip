import { zValidator } from '@hono/zod-validator';
import type { Hono, MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import {
  plateIdSchema,
  publishArtifactRequestSchema,
  type AppLocale,
  type PlateDedication,
  type PublishArtifactResponse,
  type TactilePlate,
} from '@fingertip/shared';
import { problemResponse } from '../app.js';

export interface ArtifactsLogger {
  readonly warn?: (obj: Record<string, unknown>, msg?: string) => void;
  readonly error?: (obj: Record<string, unknown>, msg?: string) => void;
}

export interface PublishArtifactInput {
  readonly plateId: string;
  readonly title?: string;
  readonly dedicationText?: string;
  readonly senderName?: string;
  readonly language: AppLocale;
  readonly isPublic: boolean;
  readonly dedication?: PlateDedication;
}

export interface ArtifactsRouteDeps {
  readonly getPlateByIdOrSlug: (
    idOrSlug: string
  ) => Promise<TactilePlate | null> | TactilePlate | null;
  readonly readPhotoBytes: (
    idOrSlug: string,
    plate: TactilePlate
  ) => Promise<Uint8Array | Buffer | null> | Uint8Array | Buffer | null;
  readonly publishPlate: (
    input: PublishArtifactInput
  ) => Promise<TactilePlate | null> | TactilePlate | null;
  readonly appOrigin?: string;
  readonly rateLimit?: MiddlewareHandler;
  readonly publishRateLimit?: MiddlewareHandler;
  readonly logger?: ArtifactsLogger;
}

const SUSPICIOUS_PATH_ENCODING_RE = /%(?:2e|2f|5c|00)/i;
const PUBLISH_MAX_BODY_BYTES = 16 * 1024;

function extractRawPathname(rawUrl: string): string {
  const queryIndex = rawUrl.indexOf('?');
  const withoutQuery = queryIndex >= 0 ? rawUrl.slice(0, queryIndex) : rawUrl;
  const schemeIndex = withoutQuery.indexOf('://');
  if (schemeIndex >= 0) {
    const slashIndex = withoutQuery.indexOf('/', schemeIndex + 3);
    return slashIndex >= 0 ? withoutQuery.slice(slashIndex) : '/';
  }
  return withoutQuery;
}

function hasSuspiciousPathSequence(rawUrl: string): boolean {
  const pathname = extractRawPathname(rawUrl);
  return (
    pathname.includes('..') ||
    pathname.includes('\\') ||
    pathname.includes('\0') ||
    SUSPICIOUS_PATH_ENCODING_RE.test(pathname)
  );
}

function validateArtifactIdentifier(rawUrl: string, rawParam: string): string | null {
  if (hasSuspiciousPathSequence(rawUrl)) {
    return null;
  }
  if (
    rawParam.includes('..') ||
    rawParam.includes('/') ||
    rawParam.includes('\\') ||
    rawParam.includes('\0') ||
    rawParam.includes('%')
  ) {
    return null;
  }
  const parsed = plateIdSchema.safeParse(rawParam);
  return parsed.success ? parsed.data : null;
}

function isValidPngMagicBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 8) {
    return false;
  }
  return (
    bytes.at(0) === 0x89 &&
    bytes.at(1) === 0x50 &&
    bytes.at(2) === 0x4e &&
    bytes.at(3) === 0x47 &&
    bytes.at(4) === 0x0d &&
    bytes.at(5) === 0x0a &&
    bytes.at(6) === 0x1a &&
    bytes.at(7) === 0x0a
  );
}

function buildShareUrl(appOrigin: string | undefined, slugOrId: string): string {
  const encoded = encodeURIComponent(slugOrId);
  const trimmedOrigin = appOrigin?.trim().replace(/\/+$/, '') ?? '';
  return trimmedOrigin.length > 0 ? `${trimmedOrigin}/feel/${encoded}` : `/feel/${encoded}`;
}

export function registerArtifactRoutes(app: Hono, deps: ArtifactsRouteDeps): void {
  const applyReadLimit: MiddlewareHandler = (c, next) =>
    deps.rateLimit ? deps.rateLimit(c, next) : next();
  const applyPublishLimit: MiddlewareHandler = (c, next) =>
    deps.publishRateLimit ? deps.publishRateLimit(c, next) : next();
  const applyPublishBodyLimit = bodyLimit({
    maxSize: PUBLISH_MAX_BODY_BYTES,
    onError: (c) =>
      problemResponse(c, {
        type: 'https://fingertip.app/problems/payload-too-large',
        title: 'Payload too large',
        status: 413,
        detail: 'Publish payload exceeds the 16 KB limit.',
        instance: c.req.path,
        code: 'payload_too_large',
      }),
  });

  // GET /api/artifacts/:id/photo — streams persisted PNG photo bytes at 0 Espresso calls
  app.get('/api/artifacts/:id/photo', applyReadLimit, async (c) => {
    const id = validateArtifactIdentifier(c.req.url, c.req.param('id'));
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

    let photoBytes = await deps.readPhotoBytes(plate.id, plate);
    if (!photoBytes && id !== plate.id) {
      photoBytes = await deps.readPhotoBytes(id, plate);
    }

    if (!photoBytes || photoBytes.byteLength === 0) {
      return problemResponse(c, {
        type: 'https://fingertip.app/problems/photo-not-found',
        title: 'Artifact photo not found',
        status: 404,
        detail: 'This tactile plate does not have a persisted reference photo.',
        instance: c.req.path,
        code: 'photo_not_found',
      });
    }

    if (!isValidPngMagicBytes(photoBytes)) {
      deps.logger?.warn?.({ plateId: plate.id }, 'Rejected non-PNG persisted photo bytes');
      return problemResponse(c, {
        type: 'https://fingertip.app/problems/invalid-media',
        title: 'Invalid media format',
        status: 500,
        detail: 'Stored media could not be served safely.',
        instance: c.req.path,
        code: 'invalid_media',
      });
    }

    const bodyCopy = new Uint8Array(photoBytes.byteLength);
    bodyCopy.set(photoBytes);

    return c.body(bodyCopy, 200, {
      'Content-Type': 'image/png',
      'Cache-Control': 'public, max-age=86400, immutable',
      'X-Content-Type-Options': 'nosniff',
      'Content-Length': String(bodyCopy.byteLength),
    });
  });

  // GET /api/artifacts/:id — returns persisted TactilePlate at 0 Espresso calls
  app.get('/api/artifacts/:id', applyReadLimit, async (c) => {
    const id = validateArtifactIdentifier(c.req.url, c.req.param('id'));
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
    applyPublishBodyLimit,
    applyPublishLimit,
    zValidator('json', publishArtifactRequestSchema, (result, c) => {
      if (!result.success) {
        return problemResponse(c, {
          type: 'https://fingertip.app/problems/validation-error',
          title: 'Invalid publish request',
          status: 400,
          detail: 'Publish payload failed schema validation.',
          instance: c.req.path,
          code: 'validation_error',
        });
      }
      return undefined;
    }),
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

      const updated = await deps.publishPlate({
        plateId: payload.plateId,
        ...(payload.title !== undefined ? { title: payload.title } : {}),
        ...(trimmedDedication.length > 0 ? { dedicationText: trimmedDedication } : {}),
        ...(trimmedSender.length > 0 ? { senderName: trimmedSender } : {}),
        language: payload.language,
        isPublic: payload.isPublic,
        ...(dedication !== undefined ? { dedication } : {}),
      });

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
