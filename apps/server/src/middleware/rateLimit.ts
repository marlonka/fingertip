import { isIP } from 'node:net';
import type { Context, MiddlewareHandler } from 'hono';
import { problemResponse } from '../app.js';
import { DEFAULT_TRUST_PROXY_CIDRS } from '../config.js';
import {
  compileCidrs,
  matchesCompiledCidrs,
  normalizeIp,
  parseIpv6ToBigInt,
  type ParsedCidr,
} from '../lib/ipNet.js';

export interface RateLimitOptions {
  readonly windowMs: number;
  readonly maxRequests: number;
  readonly trustedProxyCidrs?: readonly string[];
  readonly trustFlyClientIp?: boolean;
  readonly keyPrefix?: string;
  readonly skip?: (c: Context) => boolean;
  readonly now?: () => number;
  readonly maxTrackedKeys?: number;
}

export type HeaderReadableRequest =
  | Request
  | { readonly header: (name: string) => string | undefined };

export interface ClientSubjectResolverOptions {
  readonly trustedProxyCidrs?: readonly string[];
  readonly trustFlyClientIp?: boolean;
}

export interface ConcurrencyLimitOptions {
  readonly maxConcurrent: number;
  readonly retryAfterSeconds?: number;
  readonly skip?: (c: Context) => boolean;
}

function readHeader(req: HeaderReadableRequest, name: string): string | undefined {
  if ('header' in req && typeof req.header === 'function') return req.header(name);
  if ('headers' in req && req.headers instanceof Headers) return req.headers.get(name) ?? undefined;
  return undefined;
}

function extractValidIp(raw: string | undefined): string | null {
  if (!raw) return null;
  const normalized = normalizeIp(raw);
  return isIP(normalized) !== 0 ? normalized : null;
}

/** Collapses IPv6 clients to their /64 prefix; IPv4 addresses are returned unchanged. */
function toRateLimitSubject(clientIp: string): string {
  if (isIP(clientIp) !== 6) return clientIp;
  const value = parseIpv6ToBigInt(clientIp);
  return value === null ? clientIp : `${(value >> 64n).toString(16)}::/64`;
}

const defaultTrustFlyClientIp = (): boolean => Boolean(process.env['FLY_APP_NAME']?.trim());

function resolveClientIp(
  req: HeaderReadableRequest,
  compiledCidrs: readonly ParsedCidr[],
  remoteAddress: string | undefined,
  trustFlyClientIp: boolean
): string {
  const normalizedRemote = extractValidIp(remoteAddress);
  if (!normalizedRemote) return 'unknown';
  if (!matchesCompiledCidrs(normalizedRemote, compiledCidrs)) return normalizedRemote;

  if (trustFlyClientIp) {
    const flyIp = extractValidIp(readHeader(req, 'fly-client-ip'));
    if (flyIp) return flyIp;
  }

  const xff = readHeader(req, 'x-forwarded-for');
  if (xff) {
    const hops = xff.split(',').map(extractValidIp).filter((ip): ip is string => ip !== null);
    for (let idx = hops.length - 1; idx >= 0; idx -= 1) {
      const candidate = hops.at(idx);
      if (candidate && !matchesCompiledCidrs(candidate, compiledCidrs)) return candidate;
    }
    const leftmost = hops.at(0);
    if (leftmost) return leftmost;
  }
  return normalizedRemote;
}

function extractNodeRemoteAddress(c: Context): string | undefined {
  const envObj: unknown = c.env;
  if (typeof envObj !== 'object' || envObj === null || !('incoming' in envObj)) return undefined;
  const addr = (envObj as { incoming?: { socket?: { remoteAddress?: unknown } } }).incoming?.socket?.remoteAddress;
  return typeof addr === 'string' ? addr : undefined;
}

export function createClientSubjectResolver(
  options: ClientSubjectResolverOptions = {}
): (req: HeaderReadableRequest, remoteAddress: string | undefined) => string {
  const compiledCidrs = compileCidrs(options.trustedProxyCidrs ?? DEFAULT_TRUST_PROXY_CIDRS);
  const trustFlyClientIp = options.trustFlyClientIp ?? defaultTrustFlyClientIp();
  return (req, remoteAddress) =>
    toRateLimitSubject(resolveClientIp(req, compiledCidrs, remoteAddress, trustFlyClientIp));
}

export function createRateLimitMiddleware(options: RateLimitOptions): MiddlewareHandler {
  const windowMs = Math.max(1_000, options.windowMs);
  const maxRequests = Math.max(1, options.maxRequests);
  const keyPrefix = options.keyPrefix ?? 'rl';
  const now = options.now ?? (() => Date.now());
  const maxTrackedKeys = Math.max(100, options.maxTrackedKeys ?? 10_000);
  const resolveSubject = createClientSubjectResolver(options);
  const buckets = new Map<string, { count: number; resetAtMs: number }>();

  return async (c, next) => {
    if (options.skip?.(c)) {
      await next();
      return;
    }
    const currentMs = now();
    if (buckets.size >= maxTrackedKeys) {
      for (const [k, b] of buckets) {
        if (b.resetAtMs <= currentMs) buckets.delete(k);
      }
      if (buckets.size >= maxTrackedKeys) {
        const oldest = buckets.keys().next().value;
        if (oldest !== undefined) buckets.delete(oldest);
      }
    }

    const bucketKey = `${keyPrefix}:${resolveSubject(c.req, extractNodeRemoteAddress(c))}`;
    let bucket = buckets.get(bucketKey);
    if (!bucket || bucket.resetAtMs <= currentMs) {
      bucket = { count: 0, resetAtMs: currentMs + windowMs };
      buckets.set(bucketKey, bucket);
    }

    bucket.count += 1;
    c.header('X-RateLimit-Limit', String(maxRequests));
    c.header('X-RateLimit-Remaining', String(Math.max(0, maxRequests - bucket.count)));
    c.header('X-RateLimit-Reset', String(Math.ceil(bucket.resetAtMs / 1000)));

    if (bucket.count > maxRequests) {
      const retryAfterSeconds = Math.max(1, Math.ceil((bucket.resetAtMs - currentMs) / 1000));
      return problemResponse(c, {
        type: 'https://fingertip.app/problems/rate_limit_exceeded',
        title: 'Too Many Requests',
        status: 429,
        detail: `Rate limit exceeded. Retry after ${String(retryAfterSeconds)} seconds.`,
        instance: c.req.path,
        code: 'rate_limit_exceeded',
        retryAfterSeconds,
      });
    }
    await next();
  };
}

export function createConcurrencyLimitMiddleware(options: ConcurrencyLimitOptions): MiddlewareHandler {
  const maxConcurrent = Math.max(1, Math.floor(options.maxConcurrent));
  const retryAfterSeconds = Math.max(1, Math.ceil(options.retryAfterSeconds ?? 2));
  let inFlight = 0;

  return async (c, next) => {
    if (options.skip?.(c)) {
      await next();
      return;
    }
    if (inFlight >= maxConcurrent) {
      return problemResponse(c, {
        type: 'https://fingertip.app/problems/service-busy',
        title: 'Service Busy',
        status: 503,
        detail: 'Too many requests are in progress. Please retry shortly.',
        instance: c.req.path,
        code: 'concurrency_limit_exceeded',
        retryAfterSeconds,
      });
    }
    inFlight += 1;
    try {
      await next();
    } finally {
      inFlight -= 1;
    }
  };
}
