import { isIP } from 'node:net';
import type { Context, MiddlewareHandler } from 'hono';
import { problemResponse } from '../app.js';
import { DEFAULT_TRUST_PROXY_CIDRS } from '../config.js';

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

interface ParsedCidr {
  readonly family: 4 | 6;
  readonly network: bigint;
  readonly mask: bigint;
}

interface RateBucket {
  count: number;
  resetAtMs: number;
}

function stripZoneAndNormalizeIp(raw: string): string {
  const trimmed = raw.trim();
  const unwrapped =
    trimmed.startsWith('[') && trimmed.endsWith(']') ? trimmed.slice(1, -1) : trimmed;
  const zoneIdx = unwrapped.indexOf('%');
  const withoutZone = zoneIdx >= 0 ? unwrapped.slice(0, zoneIdx) : unwrapped;
  const lower = withoutZone.toLowerCase();
  if (lower.startsWith('::ffff:')) {
    const mapped = lower.slice(7);
    if (isIP(mapped) === 4) {
      return mapped;
    }
    const hexParts = mapped.split(':');
    if (hexParts.length === 2) {
      const hi = Number.parseInt(hexParts.at(0) ?? '', 16);
      const lo = Number.parseInt(hexParts.at(1) ?? '', 16);
      if (
        Number.isInteger(hi) &&
        Number.isInteger(lo) &&
        hi >= 0 &&
        hi <= 0xffff &&
        lo >= 0 &&
        lo <= 0xffff
      ) {
        return `${String((hi >> 8) & 0xff)}.${String(hi & 0xff)}.${String((lo >> 8) & 0xff)}.${String(lo & 0xff)}`;
      }
    }
  }
  return lower;
}

function parseIpv4ToBigInt(ip: string): bigint | null {
  if (isIP(ip) !== 4) {
    return null;
  }
  const octets = ip.split('.');
  if (octets.length !== 4) {
    return null;
  }
  let result = 0n;
  for (const octet of octets) {
    const val = Number.parseInt(octet, 10);
    if (!Number.isInteger(val) || val < 0 || val > 255) {
      return null;
    }
    result = (result << 8n) | BigInt(val);
  }
  return result;
}

function parseIpv6ToBigInt(ip: string): bigint | null {
  if (isIP(ip) !== 6) {
    return null;
  }
  const halves = ip.split('::');
  if (halves.length > 2) {
    return null;
  }
  const leftRaw = halves.at(0) ?? '';
  const rightRaw = halves.length === 2 ? (halves.at(1) ?? '') : '';

  const parseGroups = (part: string): number[] | null => {
    if (part.length === 0) {
      return [];
    }
    const groups: number[] = [];
    for (const seg of part.split(':')) {
      if (seg.includes('.')) {
        const ipv4Val = parseIpv4ToBigInt(seg);
        if (ipv4Val === null) {
          return null;
        }
        groups.push(Number((ipv4Val >> 16n) & 0xffffn));
        groups.push(Number(ipv4Val & 0xffffn));
      } else {
        const parsed = Number.parseInt(seg, 16);
        if (!Number.isInteger(parsed) || parsed < 0 || parsed > 0xffff) {
          return null;
        }
        groups.push(parsed);
      }
    }
    return groups;
  };

  const left = parseGroups(leftRaw);
  const right = parseGroups(rightRaw);
  if (!left || !right) {
    return null;
  }

  let fullGroups: number[];
  if (halves.length === 2) {
    const missing = 8 - (left.length + right.length);
    if (missing < 0) {
      return null;
    }
    fullGroups = [...left, ...new Array<number>(missing).fill(0), ...right];
  } else {
    if (left.length !== 8) {
      return null;
    }
    fullGroups = left;
  }

  let result = 0n;
  for (const group of fullGroups) {
    result = (result << 16n) | BigInt(group);
  }
  return result;
}

function parseCidr(raw: string): ParsedCidr | null {
  const trimmed = raw.trim();
  const slashIdx = trimmed.indexOf('/');
  const ipPart = stripZoneAndNormalizeIp(slashIdx >= 0 ? trimmed.slice(0, slashIdx) : trimmed);
  const family = isIP(ipPart);
  if (family !== 4 && family !== 6) {
    return null;
  }
  const totalBits = family === 4 ? 32 : 128;
  const prefix =
    slashIdx >= 0 ? Number.parseInt(trimmed.slice(slashIdx + 1), 10) : totalBits;
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > totalBits) {
    return null;
  }
  const ipVal = family === 4 ? parseIpv4ToBigInt(ipPart) : parseIpv6ToBigInt(ipPart);
  if (ipVal === null) {
    return null;
  }
  const fullMask = (1n << BigInt(totalBits)) - 1n;
  const shift = BigInt(totalBits - prefix);
  const mask = prefix === 0 ? 0n : (fullMask << shift) & fullMask;
  return {
    family,
    network: ipVal & mask,
    mask,
  };
}

function compileCidrs(cidrs: readonly string[]): ParsedCidr[] {
  const compiled: ParsedCidr[] = [];
  for (const cidr of cidrs) {
    const parsed = parseCidr(cidr);
    if (parsed) {
      compiled.push(parsed);
    }
  }
  return compiled;
}

function matchesCompiledCidrs(ip: string, compiledCidrs: readonly ParsedCidr[]): boolean {
  const normalized = stripZoneAndNormalizeIp(ip);
  const family = isIP(normalized);
  if (family !== 4 && family !== 6) {
    return false;
  }
  const ipVal = family === 4 ? parseIpv4ToBigInt(normalized) : parseIpv6ToBigInt(normalized);
  if (ipVal === null) {
    return false;
  }
  for (const cidr of compiledCidrs) {
    if (cidr.family === family && (ipVal & cidr.mask) === cidr.network) {
      return true;
    }
  }
  return false;
}

function readHeader(req: HeaderReadableRequest, name: string): string | undefined {
  if ('header' in req && typeof req.header === 'function') {
    return req.header(name);
  }
  if ('headers' in req && req.headers instanceof Headers) {
    return req.headers.get(name) ?? undefined;
  }
  return undefined;
}

function extractValidIp(raw: string | undefined): string | null {
  if (!raw) {
    return null;
  }
  const normalized = stripZoneAndNormalizeIp(raw);
  return isIP(normalized) !== 0 ? normalized : null;
}

/**
 * Collapses an IPv6 client to its /64 so one subscriber cannot dodge every limiter by rotating
 * through the 2^64 addresses of their own prefix. IPv4 addresses are returned unchanged.
 */
function toRateLimitSubject(clientIp: string): string {
  if (isIP(clientIp) !== 6) {
    return clientIp;
  }
  const value = parseIpv6ToBigInt(clientIp);
  return value === null ? clientIp : `${(value >> 64n).toString(16)}::/64`;
}

function defaultTrustFlyClientIp(): boolean {
  return Boolean(process.env['FLY_APP_NAME'] && process.env['FLY_APP_NAME'].trim().length > 0);
}

function resolveWithCompiledCidrs(
  req: HeaderReadableRequest,
  compiledCidrs: readonly ParsedCidr[],
  remoteAddress: string | undefined,
  trustFlyClientIp: boolean
): string {
  const normalizedRemote = extractValidIp(remoteAddress);

  // Fail closed when socket remoteAddress is absent: never trust spoofable proxy headers.
  if (!normalizedRemote) {
    return 'unknown';
  }

  // If the direct socket remoteAddress is NOT a trusted proxy CIDR, ignore all proxy headers.
  if (!matchesCompiledCidrs(normalizedRemote, compiledCidrs)) {
    return normalizedRemote;
  }

  // Only honor Fly-Client-IP when actually deployed behind Fly.io edge (never on Cloud Run).
  if (trustFlyClientIp) {
    const flyClientIp = extractValidIp(readHeader(req, 'fly-client-ip'));
    if (flyClientIp) {
      return flyClientIp;
    }
  }

  // Walk X-Forwarded-For from right to left, stripping trusted proxy hops only.
  const xff = readHeader(req, 'x-forwarded-for');
  if (xff) {
    const hops = xff
      .split(',')
      .map((part) => extractValidIp(part))
      .filter((ip): ip is string => ip !== null);

    for (let idx = hops.length - 1; idx >= 0; idx -= 1) {
      const candidate = hops.at(idx);
      if (candidate && !matchesCompiledCidrs(candidate, compiledCidrs)) {
        return candidate;
      }
    }
    const leftmost = hops.at(0);
    if (leftmost) {
      return leftmost;
    }
  }

  return normalizedRemote;
}

function extractNodeRemoteAddress(c: Context): string | undefined {
  const envObj: unknown = c.env;
  if (typeof envObj !== 'object' || envObj === null || !('incoming' in envObj)) {
    return undefined;
  }
  const incoming = (envObj as { incoming?: { socket?: { remoteAddress?: unknown } } }).incoming;
  const addr = incoming?.socket?.remoteAddress;
  return typeof addr === 'string' ? addr : undefined;
}

export interface ClientSubjectResolverOptions {
  readonly trustedProxyCidrs?: readonly string[];
  readonly trustFlyClientIp?: boolean;
}

/**
 * Resolves the same proxy-aware client subject the HTTP rate limiters key on, for callers that
 * only have raw headers and a socket address (WebSocket upgrades).
 */
export function createClientSubjectResolver(
  options: ClientSubjectResolverOptions = {}
): (req: HeaderReadableRequest, remoteAddress: string | undefined) => string {
  const compiledCidrs = compileCidrs(options.trustedProxyCidrs ?? DEFAULT_TRUST_PROXY_CIDRS);
  const trustFlyClientIp = options.trustFlyClientIp ?? defaultTrustFlyClientIp();
  return (req, remoteAddress) =>
    toRateLimitSubject(resolveWithCompiledCidrs(req, compiledCidrs, remoteAddress, trustFlyClientIp));
}

export function createRateLimitMiddleware(options: RateLimitOptions): MiddlewareHandler {
  const windowMs = Math.max(1_000, options.windowMs);
  const maxRequests = Math.max(1, options.maxRequests);
  const keyPrefix = options.keyPrefix ?? 'rl';
  const now = options.now ?? (() => Date.now());
  const maxTrackedKeys = Math.max(100, options.maxTrackedKeys ?? 10_000);
  const compiledCidrs = compileCidrs(options.trustedProxyCidrs ?? DEFAULT_TRUST_PROXY_CIDRS);
  const trustFlyClientIp = options.trustFlyClientIp ?? defaultTrustFlyClientIp();
  const buckets = new Map<string, RateBucket>();

  function pruneExpired(currentMs: number): void {
    for (const [key, bucket] of buckets) {
      if (bucket.resetAtMs <= currentMs) {
        buckets.delete(key);
      }
    }
  }

  return async (c, next) => {
    if (options.skip?.(c)) {
      await next();
      return;
    }

    const currentMs = now();
    if (buckets.size >= maxTrackedKeys) {
      pruneExpired(currentMs);
      if (buckets.size >= maxTrackedKeys) {
        const oldestKey = buckets.keys().next().value;
        if (oldestKey !== undefined) {
          buckets.delete(oldestKey);
        }
      }
    }

    const remoteAddress = extractNodeRemoteAddress(c);
    const clientIp = resolveWithCompiledCidrs(
      c.req,
      compiledCidrs,
      remoteAddress,
      trustFlyClientIp
    );
    const bucketKey = `${keyPrefix}:${toRateLimitSubject(clientIp)}`;

    let bucket = buckets.get(bucketKey);
    if (!bucket || bucket.resetAtMs <= currentMs) {
      bucket = { count: 0, resetAtMs: currentMs + windowMs };
      buckets.set(bucketKey, bucket);
    }

    bucket.count += 1;
    const remaining = Math.max(0, maxRequests - bucket.count);
    const resetEpochSec = Math.ceil(bucket.resetAtMs / 1000);

    c.header('X-RateLimit-Limit', String(maxRequests));
    c.header('X-RateLimit-Remaining', String(remaining));
    c.header('X-RateLimit-Reset', String(resetEpochSec));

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

export interface ConcurrencyLimitOptions {
  readonly maxConcurrent: number;
  readonly retryAfterSeconds?: number;
  readonly skip?: (c: Context) => boolean;
}

/**
 * Caps how many requests run at once across all clients. Per-IP rate limits alone do not bound
 * total in-flight provider calls or buffered request bodies when many addresses are used.
 */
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
