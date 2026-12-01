import { zValidator } from '@hono/zod-validator';
import type { Hono } from 'hono';
import { z } from 'zod';
import {
  espressoLanguageSchema, plateCategorySchema, plateSlugSchema,
  type EspressoLanguage, type PlateCategory, type PlateSummary, type TactilePlate,
} from '@fingertip/shared';
import { problemResponse } from '../app.js';
import { validateSafeRouteIdentifier } from '../lib/pathGuards.js';
import { zodProblemHook } from '../lib/routeHelpers.js';

export interface CommonsListFilter {
  readonly category?: PlateCategory; readonly language?: EspressoLanguage;
  readonly q?: string; readonly limit?: number;
}
export interface CommonsRouteDeps {
  readonly listPublicPlates: (filter: CommonsListFilter) => Promise<readonly PlateSummary[]> | readonly PlateSummary[];
  readonly getPlateBySlug: (slug: string) => Promise<TactilePlate | null> | TactilePlate | null;
}

const optTrim = (max?: number) =>
  (max ? z.string().trim().max(max) : z.string().trim()).optional().transform((v) => (v ? v : undefined));

const commonsQuerySchema = z.object({
  category: optTrim().pipe(plateCategorySchema.optional()),
  language: optTrim().pipe(espressoLanguageSchema.optional()),
  q: optTrim(120),
  limit: optTrim()
    .transform((v) => (v === undefined ? undefined : Number(v)))
    .refine((v) => v === undefined || (Number.isInteger(v) && v >= 1 && v <= 100), 'Limit must be an integer between 1 and 100.'),
});

export function registerCommonsRoutes(app: Hono, deps: CommonsRouteDeps): void {
  app.get(
    '/api/commons',
    zValidator('query', commonsQuerySchema, zodProblemHook({ title: 'Invalid commons query parameters', detail: 'One or more query filters for /api/commons are invalid.' })),
    async (c) => {
      const q = c.req.valid('query');
      const plates = await deps.listPublicPlates({
        ...(q.category !== undefined ? { category: q.category } : {}),
        ...(q.language !== undefined ? { language: q.language } : {}),
        ...(q.q !== undefined ? { q: q.q } : {}),
        ...(q.limit !== undefined ? { limit: q.limit } : {}),
      });
      c.header('Cache-Control', 'public, max-age=120');
      c.header('X-Total-Count', String(plates.length));
      return c.json(plates, 200);
    }
  );

  app.get('/api/commons/:slug', async (c) => {
    const slug = validateSafeRouteIdentifier(c.req.url, c.req.param('slug'), plateSlugSchema);
    if (!slug) {
      return problemResponse(c, {
        type: 'https://fingertip.app/problems/invalid-slug', title: 'Invalid plate slug', status: 400,
        detail: 'Commons slug must be lowercase alphanumeric and hyphenated.', instance: c.req.path, code: 'invalid_slug',
      });
    }
    const plate = await deps.getPlateBySlug(slug);
    if (!plate || !plate.isPublic) {
      return problemResponse(c, {
        type: 'https://fingertip.app/problems/not-found', title: 'Commons plate not found', status: 404,
        detail: 'No public tactile plate matched the requested slug.', instance: c.req.path, code: 'commons_plate_not_found',
      });
    }
    c.header('Cache-Control', 'public, max-age=300');
    return c.json(plate, 200);
  });
}
