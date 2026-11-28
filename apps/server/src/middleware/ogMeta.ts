import path from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { plateIdSchema, plateSlugSchema, type TactilePlate } from '@fingertip/shared';
import { problemResponse } from '../app.js';

export interface OgMetaDeps {
  readonly getPlateByIdOrSlug: (
    idOrSlug: string
  ) => Promise<TactilePlate | null> | TactilePlate | null;
  readonly appOrigin: string;
  readonly webDistDir?: string;
  readonly readIndexHtml?: () => Promise<string | null> | string | null;
  readonly rateLimit?: MiddlewareHandler;
}

const SUSPICIOUS_PATH_ENCODING_RE = /%(?:2e|2f|5c|00)/i;
const HTML_ESCAPE_RE = /[&<>"']/g;
const WHITESPACE_COLLAPSE_RE = /\s+/g;

const SPA_EXACT_ROUTES: readonly string[] = [
  '/',
  '/explore',
  '/lens',
  '/maps',
  '/commons',
  '/experience',
  '/stage',
  '/download',
];

const RESERVED_PREFIXES: readonly string[] = ['/api/', '/ws/', '/feel/'];
const RESERVED_EXACT: ReadonlySet<string> = new Set([
  '/api',
  '/ws',
  '/feel',
  '/healthz',
  '/readyz',
]);

export function escapeHtml(raw: string): string {
  return raw.replace(HTML_ESCAPE_RE, (ch) => {
    switch (ch) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      case "'":
        return '&#39;';
      default:
        return ch;
    }
  });
}

function normalizeOrigin(appOrigin: string): string {
  const trimmed = appOrigin.trim().replace(/\/+$/, '');
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
    try {
      const parsed = new URL(trimmed);
      return parsed.origin;
    } catch {
      return 'https://fingertip.app';
    }
  }
  return 'https://fingertip.app';
}

function sanitizeInlineCopy(raw: string, maxLength: number): string {
  // Strip ASCII control chars (0x00..0x1f, 0x7f) and collapse whitespace without regex control-range issues
  let cleaned = '';
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) {
      cleaned += ' ';
    } else {
      cleaned += raw.charAt(i);
    }
  }
  const collapsed = cleaned.replace(WHITESPACE_COLLAPSE_RE, ' ').trim();
  if (collapsed.length <= maxLength) {
    return collapsed;
  }
  return `${collapsed.slice(0, maxLength - 3).trimEnd()}...`;
}

function stripTitleTag(html: string): string {
  const lower = html.toLowerCase();
  const start = lower.indexOf('<title');
  if (start < 0) {
    return html;
  }
  const endTag = lower.indexOf('</title>', start);
  if (endTag < 0) {
    return html;
  }
  return `${html.slice(0, start)}${html.slice(endTag + '</title>'.length)}`;
}

function stripExistingSocialMetaTags(html: string): string {
  let result = '';
  let cursor = 0;
  const lower = html.toLowerCase();

  while (cursor < html.length) {
    const metaStart = lower.indexOf('<meta', cursor);
    if (metaStart < 0) {
      result += html.slice(cursor);
      break;
    }
    const metaEnd = html.indexOf('>', metaStart);
    if (metaEnd < 0) {
      result += html.slice(cursor);
      break;
    }

    result += html.slice(cursor, metaStart);
    const tagLower = lower.slice(metaStart, metaEnd + 1);
    const isSocialMeta =
      tagLower.includes('property="og:') ||
      tagLower.includes("property='og:") ||
      tagLower.includes('name="twitter:') ||
      tagLower.includes("name='twitter:") ||
      tagLower.includes('name="description"') ||
      tagLower.includes("name='description'");

    if (!isSocialMeta) {
      result += html.slice(metaStart, metaEnd + 1);
    }
    cursor = metaEnd + 1;
  }

  return result;
}

/**
 * Injects HTML-escaped Open Graph & Twitter card metadata for `/feel/:id`.
 *
 * Strict anti-spoiler invariant:
 * - Never includes `plate.title`, `plate.titleDe`, `plate.prompt`, `overviewSummary`,
 *   or region labels in the social card so blind / eyes-closed exploration is never spoiled.
 * - Uses a neutral tactile specimen card image rather than leaking the revealed photo.
 * - Strictly HTML-escapes sender name, dedication text, and canonical URLs.
 */
export function injectFeelOgTags(baseHtml: string, plate: TactilePlate, appOrigin: string): string {
  const origin = normalizeOrigin(appOrigin);
  const identifier = plate.slug || plate.id;
  const shareUrl = `${origin}/feel/${encodeURIComponent(identifier)}`;
  const previewImageUrl = `${origin}/og-tactile-plate.png`;

  const isGerman = plate.dedication?.language === 'de' || plate.language === 'de';
  const rawSender = plate.dedication?.senderName
    ? sanitizeInlineCopy(plate.dedication.senderName, 64)
    : '';
  const rawDedication = plate.dedication?.text
    ? sanitizeInlineCopy(plate.dedication.text, 200)
    : '';

  const ogTitle =
    rawSender.length > 0
      ? isGerman
        ? `${rawSender} hat dir eine Tastgrafik gesendet — Fingertip`
        : `${rawSender} sent you a tactile plate — Fingertip`
      : isGerman
        ? 'Eine Tastgrafik zum Ertasten — Fingertip'
        : 'A tactile plate to feel with your eyes closed — Fingertip';

  const ogDescription =
    rawDedication.length > 0
      ? isGerman
        ? `"${rawDedication}" Schließe 15 Sekunden die Augen und ertaste die Linien vor der Enthüllung.`
        : `"${rawDedication}" Close your eyes for 15 seconds and feel the edges before the reveal.`
      : isGerman
        ? 'Schließe 15 Sekunden die Augen. Lege einen Finger auf die Fläche und folge den Linien vor der Enthüllung.'
        : 'Close your eyes for 15 seconds. Rest one finger on the plate and follow the edges before the reveal.';

  const ogImageAlt = isGerman
    ? 'Fingertip Tastgrafik bereit zum Ertasten mit geschlossenen Augen.'
    : 'Fingertip tactile specimen plate ready for eyes-closed exploration.';

  const escapedTitle = escapeHtml(ogTitle);
  const escapedDescription = escapeHtml(ogDescription);
  const escapedUrl = escapeHtml(shareUrl);
  const escapedImage = escapeHtml(previewImageUrl);
  const escapedImageAlt = escapeHtml(ogImageAlt);

  const metaBlock = [
    `<title>${escapedTitle}</title>`,
    `<meta name="description" content="${escapedDescription}" />`,
    `<meta property="og:title" content="${escapedTitle}" />`,
    `<meta property="og:description" content="${escapedDescription}" />`,
    '<meta property="og:type" content="website" />',
    `<meta property="og:url" content="${escapedUrl}" />`,
    `<meta property="og:image" content="${escapedImage}" />`,
    `<meta property="og:image:alt" content="${escapedImageAlt}" />`,
    '<meta property="og:site_name" content="Fingertip" />',
    '<meta name="twitter:card" content="summary_large_image" />',
    `<meta name="twitter:title" content="${escapedTitle}" />`,
    `<meta name="twitter:description" content="${escapedDescription}" />`,
    `<meta name="twitter:image" content="${escapedImage}" />`,
  ].join('\n    ');

  const cleanedHtml = stripExistingSocialMetaTags(stripTitleTag(baseHtml));
  const headCloseIndex = cleanedHtml.toLowerCase().indexOf('</head>');
  if (headCloseIndex >= 0) {
    return `${cleanedHtml.slice(0, headCloseIndex)}    ${metaBlock}\n  ${cleanedHtml.slice(headCloseIndex)}`;
  }

  return `<!doctype html>\n<html lang="${isGerman ? 'de' : 'en'}">\n  <head>\n    <meta charset="UTF-8" />\n    <meta name="viewport" content="width=device-width, initial-scale=1.0" />\n    ${metaBlock}\n  </head>\n  <body>\n${cleanedHtml}\n  </body>\n</html>`;
}

function buildFallbackIndexHtml(appOrigin: string): string {
  const origin = escapeHtml(normalizeOrigin(appOrigin));
  return [
    '<!doctype html>',
    '<html lang="en">',
    '  <head>',
    '    <meta charset="UTF-8" />',
    '    <meta name="viewport" content="width=device-width, initial-scale=1.0" />',
    '    <title>Fingertip — Feel the visual world.</title>',
    '    <meta name="description" content="Pixels are flat glass. Vectors have edges. Feel diagrams, maps, and drawings by touch and sound." />',
    '    <meta property="og:type" content="website" />',
    `    <meta property="og:url" content="${origin}" />`,
    '    <meta property="og:title" content="Fingertip — Feel the visual world." />',
    '    <meta property="og:description" content="Voice-first tactile vector graphics for blind and visually impaired explorers." />',
    '  </head>',
    '  <body>',
    '    <div id="root"></div>',
    '  </body>',
    '</html>',
  ].join('\n');
}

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

function hasSuspiciousRawPath(rawUrl: string): boolean {
  const pathname = extractRawPathname(rawUrl);
  return (
    pathname.includes('..') ||
    pathname.includes('\\') ||
    pathname.includes('\0') ||
    SUSPICIOUS_PATH_ENCODING_RE.test(pathname)
  );
}

function validateFeelIdentifier(rawUrl: string, rawId: string): string | null {
  if (hasSuspiciousRawPath(rawUrl)) {
    return null;
  }
  if (
    rawId.includes('..') ||
    rawId.includes('/') ||
    rawId.includes('\\') ||
    rawId.includes('\0') ||
    rawId.includes('%')
  ) {
    return null;
  }
  const parsed = plateIdSchema.safeParse(rawId);
  return parsed.success ? parsed.data : null;
}

function isSafeStaticSubpath(
  rawUrl: string,
  reqPath: string,
  resolvedDistDir: string
): boolean {
  if (hasSuspiciousRawPath(rawUrl)) {
    return false;
  }

  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(reqPath);
  } catch {
    return false;
  }

  if (decodedPath.includes('\0') || decodedPath.includes('\\') || decodedPath.includes('..')) {
    return false;
  }

  const segments = decodedPath.split('/').filter((segment) => segment.length > 0);
  if (segments.length === 0) {
    return false;
  }

  for (const segment of segments) {
    // Strictly block dotfiles (.env, .git, .DS_Store, etc.) and dot segments
    if (segment.startsWith('.')) {
      return false;
    }
  }

  const candidate = path.resolve(resolvedDistDir, ...segments);
  const relative = path.relative(resolvedDistDir, candidate);
  if (relative.length === 0 || relative.startsWith('..') || path.isAbsolute(relative)) {
    return false;
  }
  const distPrefix = resolvedDistDir.endsWith(path.sep)
    ? resolvedDistDir
    : `${resolvedDistDir}${path.sep}`;
  return candidate.startsWith(distPrefix);
}

function isReservedPath(reqPath: string): boolean {
  if (RESERVED_EXACT.has(reqPath)) {
    return true;
  }
  for (const prefix of RESERVED_PREFIXES) {
    if (reqPath.startsWith(prefix)) {
      return true;
    }
  }
  return false;
}

function createIndexHtmlLoader(deps: OgMetaDeps, resolvedDistDir: string | null) {
  let cachedDistHtml: string | null = null;
  let indexReaderApp: Hono | null = null;

  return async (): Promise<string> => {
    if (deps.readIndexHtml) {
      const injected = await deps.readIndexHtml();
      if (injected !== null && injected.length > 0) {
        return injected;
      }
    }

    if (cachedDistHtml !== null) {
      return cachedDistHtml;
    }

    if (resolvedDistDir !== null) {
      if (indexReaderApp === null) {
        indexReaderApp = new Hono();
        indexReaderApp.get(
          '/index.html',
          serveStatic({
            root: resolvedDistDir,
            path: 'index.html',
          })
        );
      }
      try {
        const res = await indexReaderApp.request('http://localhost/index.html');
        if (res.ok) {
          const text = await res.text();
          if (text.trim().length > 0) {
            cachedDistHtml = text;
            return text;
          }
        }
      } catch {
        // Fall through cleanly to minimal CSP-safe HTML fallback when dist is not built yet
      }
    }

    return buildFallbackIndexHtml(deps.appOrigin);
  };
}

export function registerOgAndStaticRoutes(app: Hono, deps: OgMetaDeps): void {
  const resolvedDistDir =
    deps.webDistDir && deps.webDistDir.trim().length > 0 ? path.resolve(deps.webDistDir) : null;
  const loadBaseIndexHtml = createIndexHtmlLoader(deps, resolvedDistDir);
  const applyReadLimit: MiddlewareHandler = (c, next) =>
    deps.rateLimit ? deps.rateLimit(c, next) : next();

  // SSR Open Graph injection for Living Tactile Postcards (/feel/:id)
  app.get('/feel/:id', applyReadLimit, async (c) => {
    const id = validateFeelIdentifier(c.req.url, c.req.param('id'));
    if (!id) {
      return problemResponse(c, {
        type: 'https://fingertip.app/problems/invalid-artifact-id',
        title: 'Invalid tactile postcard identifier',
        status: 400,
        detail: 'Postcard identifier contains invalid characters or path segments.',
        instance: c.req.path,
        code: 'invalid_artifact_id',
      });
    }

    const baseHtml = await loadBaseIndexHtml();
    const plate = await deps.getPlateByIdOrSlug(id);
    if (!plate) {
      c.header('Cache-Control', 'no-store');
      return c.html(baseHtml, 404);
    }

    const html = injectFeelOgTags(baseHtml, plate, deps.appOrigin);
    c.header('Cache-Control', 'public, max-age=60');
    return c.html(html, 200);
  });

  // SPA client routes (always served with index.html or clean fallback)
  const serveSpaShell = async (c: Context): Promise<Response> => {
    const html = await loadBaseIndexHtml();
    c.header('Cache-Control', 'no-cache');
    return c.html(html, 200);
  };

  for (const spaRoute of SPA_EXACT_ROUTES) {
    app.get(spaRoute, applyReadLimit, serveSpaShell);
  }

  // Deep-linked public Commons plate route (/commons/:slug)
  app.get('/commons/:slug', applyReadLimit, async (c) => {
    const rawSlug = c.req.param('slug');
    if (hasSuspiciousRawPath(c.req.url) || !plateSlugSchema.safeParse(rawSlug).success) {
      return problemResponse(c, {
        type: 'https://fingertip.app/problems/invalid-slug',
        title: 'Invalid plate slug',
        status: 400,
        detail: 'Commons slug must be lowercase alphanumeric and hyphenated.',
        instance: c.req.path,
        code: 'invalid_slug',
      });
    }
    return serveSpaShell(c);
  });

  // Hardened static asset serving from webDistDir (blocks dotfiles & traversal strictly)
  let staticMiddleware: MiddlewareHandler | null = null;

  app.get('*', applyReadLimit, async (c, next) => {
    const reqPath = c.req.path;
    if (isReservedPath(reqPath)) {
      return next();
    }

    if (resolvedDistDir === null) {
      return c.notFound();
    }

    if (!isSafeStaticSubpath(c.req.url, reqPath, resolvedDistDir)) {
      return c.notFound();
    }

    if (staticMiddleware === null) {
      staticMiddleware = serveStatic({
        root: resolvedDistDir,
      });
    }

    const res = await staticMiddleware(c, next);
    if (res instanceof Response && res.ok) {
      res.headers.set(
        'Cache-Control',
        reqPath.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'public, max-age=300'
      );
      return res;
    }
    return res;
  });
}
