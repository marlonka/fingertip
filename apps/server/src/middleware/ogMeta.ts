import path from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { plateIdSchema, plateSlugSchema, type TactilePlate } from '@fingertip/shared';
import { problemResponse } from '../app.js';
import { hasSuspiciousRawPath, validateSafeRouteIdentifier } from '../lib/pathGuards.js';

export interface OgMetaDeps {
  readonly getPlateByIdOrSlug: (idOrSlug: string) => Promise<TactilePlate | null> | TactilePlate | null;
  readonly appOrigin: string;
  readonly webDistDir?: string;
}

const HTML_ENTITIES = new Map<string, string>([['&', '&amp;'], ['<', '&lt;'], ['>', '&gt;'], ['"', '&quot;'], ["'", '&#39;']]);
const SPA_EXACT_ROUTES = ['/', '/explore', '/maps', '/commons', '/experience', '/stage', '/download'] as const;
const RESERVED_PREFIXES = ['/api/', '/ws/', '/feel/'] as const;
const RESERVED_EXACT = new Set(['/api', '/ws', '/feel', '/healthz', '/readyz']);
const SOCIAL_META_MARKERS = ['property="og:', "property='og:", 'name="twitter:', "name='twitter:", 'name="description"', "name='description'"] as const;

const escapeHtml = (raw: string): string => raw.replace(/[&<>"']/g, (ch) => HTML_ENTITIES.get(ch) ?? ch);

function normalizeOrigin(appOrigin: string): string {
  const trimmed = appOrigin.trim().replace(/\/+$/, '');
  if (!trimmed.startsWith('https://') && !trimmed.startsWith('http://')) return 'https://fingertip.app';
  try {
    return new URL(trimmed).origin;
  } catch {
    return 'https://fingertip.app';
  }
}

function sanitizeInlineCopy(raw: string, maxLength: number): string {
  let cleaned = '';
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    cleaned += code < 0x20 || code === 0x7f ? ' ' : raw.charAt(i);
  }
  const collapsed = cleaned.replace(/\s+/g, ' ').trim();
  return collapsed.length <= maxLength ? collapsed : `${collapsed.slice(0, maxLength - 3).trimEnd()}...`;
}

function stripTitleAndSocialMeta(html: string): string {
  const lower0 = html.toLowerCase();
  const tStart = lower0.indexOf('<title');
  const tEnd = tStart >= 0 ? lower0.indexOf('</title>', tStart) : -1;
  const noTitle = tStart >= 0 && tEnd >= 0 ? `${html.slice(0, tStart)}${html.slice(tEnd + 8)}` : html;

  let out = '';
  let cursor = 0;
  const lower = noTitle.toLowerCase();
  while (cursor < noTitle.length) {
    const start = lower.indexOf('<meta', cursor);
    const end = start >= 0 ? noTitle.indexOf('>', start) : -1;
    if (start < 0 || end < 0) return out + noTitle.slice(cursor);
    out += noTitle.slice(cursor, start);
    if (!SOCIAL_META_MARKERS.some((m) => lower.slice(start, end + 1).includes(m))) {
      out += noTitle.slice(start, end + 1);
    }
    cursor = end + 1;
  }
  return out;
}

/** Anti-spoiler OG metadata for `/feel/:id` — never leaks plate title, prompt, or region labels. */
function injectFeelOgTags(baseHtml: string, plate: TactilePlate, appOrigin: string): string {
  const origin = normalizeOrigin(appOrigin);
  const url = escapeHtml(`${origin}/feel/${encodeURIComponent(plate.slug || plate.id)}`);
  const img = escapeHtml(`${origin}/og-tactile-plate.png`);
  const sender = plate.dedication?.senderName ? sanitizeInlineCopy(plate.dedication.senderName, 64) : '';
  const dedication = plate.dedication?.text ? sanitizeInlineCopy(plate.dedication.text, 200) : '';
  const title = escapeHtml(sender ? `${sender} sent you a tactile plate — Fingertip` : 'A tactile plate to feel with your eyes closed — Fingertip');
  const desc = escapeHtml(
    dedication
      ? `"${dedication}" Close your eyes for 15 seconds and feel the edges before the reveal.`
      : 'Close your eyes for 15 seconds. Rest one finger on the plate and follow the edges before the reveal.'
  );
  const metaPairs: ReadonlyArray<readonly [string, string, string]> = [
    ['name', 'description', desc], ['property', 'og:title', title], ['property', 'og:description', desc],
    ['property', 'og:type', 'website'], ['property', 'og:url', url], ['property', 'og:image', img],
    ['property', 'og:image:alt', 'Fingertip tactile specimen plate ready for eyes-closed exploration.'],
    ['property', 'og:site_name', 'Fingertip'], ['name', 'twitter:card', 'summary_large_image'],
    ['name', 'twitter:title', title], ['name', 'twitter:description', desc], ['name', 'twitter:image', img],
  ];
  const metaBlock = [`<title>${title}</title>`, ...metaPairs.map(([a, k, v]) => `<meta ${a}="${k}" content="${v}" />`)].join('\n    ');
  const cleaned = stripTitleAndSocialMeta(baseHtml);
  const headClose = cleaned.toLowerCase().indexOf('</head>');
  return headClose >= 0
    ? `${cleaned.slice(0, headClose)}    ${metaBlock}\n  ${cleaned.slice(headClose)}`
    : `<!doctype html>\n<html lang="en">\n  <head>\n    <meta charset="UTF-8" />\n    <meta name="viewport" content="width=device-width, initial-scale=1.0" />\n    ${metaBlock}\n  </head>\n  <body>\n${cleaned}\n  </body>\n</html>`;
}

function isSafeStaticSubpath(rawUrl: string, reqPath: string, resolvedDistDir: string): boolean {
  if (hasSuspiciousRawPath(rawUrl)) return false;
  let decoded: string;
  try {
    decoded = decodeURIComponent(reqPath);
  } catch {
    return false;
  }
  if (decoded.includes('\0') || decoded.includes('\\') || decoded.includes('..')) return false;
  const segments = decoded.split('/').filter(Boolean);
  if (segments.length === 0 || segments.some((s) => s.startsWith('.'))) return false;
  const candidate = path.resolve(resolvedDistDir, ...segments);
  const rel = path.relative(resolvedDistDir, candidate);
  const distPrefix = resolvedDistDir.endsWith(path.sep) ? resolvedDistDir : `${resolvedDistDir}${path.sep}`;
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel) && candidate.startsWith(distPrefix);
}

export function registerOgAndStaticRoutes(app: Hono, deps: OgMetaDeps): void {
  const resolvedDistDir = deps.webDistDir?.trim() ? path.resolve(deps.webDistDir) : null;
  let cachedDistHtml: string | null = null;
  let indexReaderApp: Hono | null = null;

  const loadBaseIndexHtml = async (): Promise<string> => {
    if (cachedDistHtml !== null) return cachedDistHtml;
    if (resolvedDistDir !== null) {
      if (indexReaderApp === null) {
        indexReaderApp = new Hono();
        indexReaderApp.get('/index.html', serveStatic({ root: resolvedDistDir, path: 'index.html' }));
      }
      try {
        const res = await indexReaderApp.request('http://localhost/index.html');
        const text = res.ok ? await res.text() : '';
        if (text.trim()) return (cachedDistHtml = text);
      } catch { /* fallback below when dist is not built */ }
    }
    const origin = escapeHtml(normalizeOrigin(deps.appOrigin));
    return `<!doctype html>\n<html lang="en">\n  <head>\n    <meta charset="UTF-8" />\n    <meta name="viewport" content="width=device-width, initial-scale=1.0" />\n    <title>Fingertip — Feel the visual world.</title>\n    <meta name="description" content="Pixels are flat glass. Vectors have edges. Feel diagrams, maps, and drawings by touch and sound." />\n    <meta property="og:type" content="website" />\n    <meta property="og:url" content="${origin}" />\n    <meta property="og:title" content="Fingertip — Feel the visual world." />\n    <meta property="og:description" content="Voice-first tactile vector graphics for blind and visually impaired explorers." />\n  </head>\n  <body>\n    <div id="root"></div>\n  </body>\n</html>`;
  };

  const badId = (c: Context, slug: string, title: string, detail: string, code: string): Response =>
    problemResponse(c, { type: `https://fingertip.app/problems/${slug}`, title, status: 400, detail, instance: c.req.path, code });

  app.get('/feel/:id', async (c) => {
    const id = validateSafeRouteIdentifier(c.req.url, c.req.param('id'), plateIdSchema);
    if (!id) return badId(c, 'invalid-artifact-id', 'Invalid tactile postcard identifier', 'Postcard identifier contains invalid characters or path segments.', 'invalid_artifact_id');
    const [baseHtml, plate] = await Promise.all([loadBaseIndexHtml(), deps.getPlateByIdOrSlug(id)]);
    if (!plate) {
      c.header('Cache-Control', 'no-store');
      return c.html(baseHtml, 404);
    }
    c.header('Cache-Control', 'public, max-age=60');
    return c.html(injectFeelOgTags(baseHtml, plate, deps.appOrigin), 200);
  });

  const serveSpaShell = async (c: Context): Promise<Response> => {
    const html = await loadBaseIndexHtml();
    c.header('Cache-Control', 'no-cache');
    return c.html(html, 200);
  };
  for (const spaRoute of SPA_EXACT_ROUTES) app.get(spaRoute, serveSpaShell);

  app.get('/commons/:slug', async (c) => {
    if (!validateSafeRouteIdentifier(c.req.url, c.req.param('slug'), plateSlugSchema)) {
      return badId(c, 'invalid-slug', 'Invalid plate slug', 'Commons slug must be lowercase alphanumeric and hyphenated.', 'invalid_slug');
    }
    return serveSpaShell(c);
  });

  let staticMiddleware: MiddlewareHandler | null = null;
  app.get('*', async (c, next) => {
    const reqPath = c.req.path;
    if (RESERVED_EXACT.has(reqPath) || RESERVED_PREFIXES.some((p) => reqPath.startsWith(p))) return next();
    if (resolvedDistDir === null || !isSafeStaticSubpath(c.req.url, reqPath, resolvedDistDir)) return c.notFound();
    staticMiddleware ??= serveStatic({ root: resolvedDistDir });
    const res = await staticMiddleware(c, next);
    if (res instanceof Response && res.ok) {
      res.headers.set('Cache-Control', reqPath.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'public, max-age=300');
    }
    return res;
  });
}
