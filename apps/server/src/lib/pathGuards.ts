import type { ZodType } from 'zod';

const SUSPICIOUS_PATH_ENCODING_RE = /%(?:2e|2f|5c|00)/i;

export function extractRawPathname(rawUrl: string): string {
  const queryIndex = rawUrl.indexOf('?');
  const withoutQuery = queryIndex >= 0 ? rawUrl.slice(0, queryIndex) : rawUrl;
  const schemeIndex = withoutQuery.indexOf('://');
  if (schemeIndex >= 0) {
    const slashIndex = withoutQuery.indexOf('/', schemeIndex + 3);
    return slashIndex >= 0 ? withoutQuery.slice(slashIndex) : '/';
  }
  return withoutQuery;
}

export function hasSuspiciousRawPath(rawUrl: string): boolean {
  const pathname = extractRawPathname(rawUrl);
  return (
    pathname.includes('..') ||
    pathname.includes('\\') ||
    pathname.includes('\0') ||
    SUSPICIOUS_PATH_ENCODING_RE.test(pathname)
  );
}

export function validateSafeRouteIdentifier(
  rawUrl: string,
  rawParam: string,
  schema: ZodType<string>
): string | null {
  if (hasSuspiciousRawPath(rawUrl)) {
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
  const parsed = schema.safeParse(rawParam);
  return parsed.success ? parsed.data : null;
}
