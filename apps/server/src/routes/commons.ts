import { zValidator } from '@hono/zod-validator';
import type { Hono } from 'hono';
import { z } from 'zod';
import {
  espressoLanguageSchema,
  plateCategorySchema,
  plateSlugSchema,
  type EspressoLanguage,
  type PlateCategory,
  type PlateSummary,
  type TactilePlate,
} from '@fingertip/shared';
import { problemResponse } from '../app.js';
import { validateSafeRouteIdentifier } from '../lib/pathGuards.js';
import { zodProblemHook } from '../lib/routeHelpers.js';

export interface CommonsListFilter {
  readonly category?: PlateCategory;
  readonly language?: EspressoLanguage;
  readonly q?: string;
  readonly limit?: number;
}

export interface CommonsRouteDeps {
  readonly listPublicPlates: (
    filter: CommonsListFilter
  ) => Promise<readonly PlateSummary[]> | readonly PlateSummary[];
  readonly getPlateBySlug: (slug: string) => Promise<TactilePlate | null> | TactilePlate | null;
}

const commonsQuerySchema = z.object({
  category: z
    .string()
    .trim()
    .optional()
    .transform((value) => (value === undefined || value.length === 0 ? undefined : value))
    .pipe(plateCategorySchema.optional()),
  language: z
    .string()
    .trim()
    .optional()
    .transform((value) => (value === undefined || value.length === 0 ? undefined : value))
    .pipe(espressoLanguageSchema.optional()),
  q: z
    .string()
    .trim()
    .max(120)
    .optional()
    .transform((value) => (value === undefined || value.length === 0 ? undefined : value)),
  limit: z
    .string()
    .trim()
    .optional()
    .transform((value) => {
      if (value === undefined || value.length === 0) {
        return undefined;
      }
      return Number(value);
    })
    .refine(
      (value) => value === undefined || (Number.isInteger(value) && value >= 1 && value <= 100),
      'Limit must be an integer between 1 and 100.'
    ),
});

export function registerCommonsRoutes(app: Hono, deps: CommonsRouteDeps): void {
  // GET /api/commons — lists public seeded & published PlateSummary[] at 0 Espresso calls
  app.get(
    '/api/commons',
    zValidator(
      'query',
      commonsQuerySchema,
      zodProblemHook({
        title: 'Invalid commons query parameters',
        detail: 'One or more query filters for /api/commons are invalid.',
      })
    ),
    async (c) => {
      const query = c.req.valid('query');
      const filter: CommonsListFilter = {
        ...(query.category !== undefined ? { category: query.category } : {}),
        ...(query.language !== undefined ? { language: query.language } : {}),
        ...(query.q !== undefined ? { q: query.q } : {}),
        ...(query.limit !== undefined ? { limit: query.limit } : {}),
      };

      const plates = await deps.listPublicPlates(filter);

      c.header('Cache-Control', 'public, max-age=120');
      c.header('X-Total-Count', String(plates.length));
      return c.json(plates, 200);
    }
  );

  // GET /api/commons/:slug — returns full public TactilePlate at 0 Espresso calls
  app.get('/api/commons/:slug', async (c) => {
    const slug = validateSafeRouteIdentifier(c.req.url, c.req.param('slug'), plateSlugSchema);
    if (!slug) {
      return problemResponse(c, {
        type: 'https://fingertip.app/problems/invalid-slug',
        title: 'Invalid plate slug',
        status: 400,
        detail: 'Commons slug must be lowercase alphanumeric and hyphenated.',
        instance: c.req.path,
        code: 'invalid_slug',
      });
    }

    const plate = await deps.getPlateBySlug(slug);
    if (!plate || !plate.isPublic) {
      return problemResponse(c, {
        type: 'https://fingertip.app/problems/not-found',
        title: 'Commons plate not found',
        status: 404,
        detail: 'No public tactile plate matched the requested slug.',
        instance: c.req.path,
        code: 'commons_plate_not_found',
      });
    }

    c.header('Cache-Control', 'public, max-age=300');
    return c.json(plate, 200);
  });
}
