import { zValidator } from '@hono/zod-validator';
import type { Hono, MiddlewareHandler } from 'hono';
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
  readonly rateLimit?: MiddlewareHandler;
}

const SUSPICIOUS_PATH_ENCODING_RE = /%(?:2e|2f|5c|00)/i;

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

function validateSafeSlug(rawUrl: string, rawSlug: string): string | null {
  const pathname = extractRawPathname(rawUrl);
  if (
    pathname.includes('..') ||
    pathname.includes('\\') ||
    pathname.includes('\0') ||
    SUSPICIOUS_PATH_ENCODING_RE.test(pathname)
  ) {
    return null;
  }
  const parsed = plateSlugSchema.safeParse(rawSlug);
  return parsed.success ? parsed.data : null;
}

function matchesSearchQuery(plate: PlateSummary, needle: string): boolean {
  const fields: readonly string[] = [
    plate.title,
    plate.titleDe ?? '',
    plate.prompt,
    plate.overviewSummary,
    plate.overviewSummaryDe ?? '',
    plate.slug,
    plate.category,
  ];
  for (const field of fields) {
    if (field.toLowerCase().includes(needle)) {
      return true;
    }
  }
  return false;
}

function filterPlateSummaries(
  plates: readonly PlateSummary[],
  filter: CommonsListFilter
): PlateSummary[] {
  const needle = filter.q?.toLowerCase();
  const matched: PlateSummary[] = [];

  for (const plate of plates) {
    if (filter.category !== undefined && plate.category !== filter.category) {
      continue;
    }
    if (filter.language !== undefined && plate.language !== filter.language) {
      continue;
    }
    if (needle !== undefined && !matchesSearchQuery(plate, needle)) {
      continue;
    }
    matched.push(plate);
    if (filter.limit !== undefined && matched.length >= filter.limit) {
      break;
    }
  }

  return matched;
}

export function registerCommonsRoutes(app: Hono, deps: CommonsRouteDeps): void {
  const applyReadLimit: MiddlewareHandler = (c, next) =>
    deps.rateLimit ? deps.rateLimit(c, next) : next();

  // GET /api/commons — lists public seeded & published PlateSummary[] at 0 Espresso calls
  app.get(
    '/api/commons',
    applyReadLimit,
    zValidator('query', commonsQuerySchema, (result, c) => {
      if (!result.success) {
        return problemResponse(c, {
          type: 'https://fingertip.app/problems/validation-error',
          title: 'Invalid commons query parameters',
          status: 400,
          detail: 'One or more query filters for /api/commons are invalid.',
          instance: c.req.path,
          code: 'validation_error',
        });
      }
      return undefined;
    }),
    async (c) => {
      const query = c.req.valid('query');
      const filter: CommonsListFilter = {
        ...(query.category !== undefined ? { category: query.category } : {}),
        ...(query.language !== undefined ? { language: query.language } : {}),
        ...(query.q !== undefined ? { q: query.q } : {}),
        ...(query.limit !== undefined ? { limit: query.limit } : {}),
      };

      const rawPlates = await deps.listPublicPlates(filter);
      const plates = filterPlateSummaries(rawPlates, filter);

      c.header('Cache-Control', 'public, max-age=120');
      c.header('X-Total-Count', String(plates.length));
      return c.json(plates, 200);
    }
  );

  // GET /api/commons/:slug — returns full public TactilePlate at 0 Espresso calls
  app.get('/api/commons/:slug', applyReadLimit, async (c) => {
    const slug = validateSafeSlug(c.req.url, c.req.param('slug'));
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
