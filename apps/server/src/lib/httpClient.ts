import { isIP } from 'node:net';
import { AppError, badRequestError, upstreamError } from './errors.js';

export interface SafeHttpClientOptions {
  readonly allowedHosts: Iterable<string>;
  readonly defaultTimeoutMs?: number;
  readonly defaultMaxResponseBytes?: number;
  readonly allowHttpLocalhost?: boolean;
  readonly fetchImpl?: typeof fetch;
}

export interface SafeFetchRequestOptions {
  readonly method?: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'HEAD';
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string | Uint8Array;
  readonly timeoutMs?: number;
  readonly maxResponseBytes?: number;
  readonly signal?: AbortSignal;
  readonly decodeText?: boolean;
}

export interface SafeRawResponse {
  readonly status: number;
  readonly ok: boolean;
  readonly headers: Headers;
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly text: string;
}

export interface SafeJsonResponse<T> {
  readonly status: number;
  readonly ok: boolean;
  readonly headers: Headers;
  readonly data: T | null;
  readonly rawText: string;
}

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_RESPONSE_BYTES = 16 * 1024 * 1024; // 16 MiB (handles SVG + 1024x1024 PNG JSON)

function isLocalhostHost(hostname: string): boolean {
  return (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '::1' ||
    hostname === '[::1]'
  );
}

function isPrivateOrMetadataIpv4Octets(a: number, b: number): boolean {
  if (a === 0 || a === 10 || a === 127) {
    return true;
  }
  if (a === 169 && b === 254) {
    return true;
  }
  if (a === 172 && b >= 16 && b <= 31) {
    return true;
  }
  if (a === 192 && b === 168) {
    return true;
  }
  if (a === 100 && b >= 64 && b <= 127) {
    return true;
  }
  if (a >= 224) {
    return true;
  }
  return false;
}

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  if (isIP(ip) !== 4) {
    return null;
  }
  const parts = ip.split('.').map((octet) => Number.parseInt(octet, 10));
  if (parts.length !== 4) {
    return null;
  }
  const a = parts.at(0);
  const b = parts.at(1);
  const c = parts.at(2);
  const d = parts.at(3);
  if (
    a === undefined ||
    b === undefined ||
    c === undefined ||
    d === undefined ||
    !Number.isInteger(a) ||
    !Number.isInteger(b) ||
    !Number.isInteger(c) ||
    !Number.isInteger(d)
  ) {
    return null;
  }
  return [a, b, c, d];
}

function parseIpv6Groups(ip: string): number[] | null {
  if (isIP(ip) !== 6) {
    return null;
  }
  const halves = ip.split('::');
  if (halves.length > 2) {
    return null;
  }

  const parsePart = (part: string): number[] | null => {
    if (part.length === 0) {
      return [];
    }
    const groups: number[] = [];
    for (const seg of part.split(':')) {
      if (seg.includes('.')) {
        const octets = parseIpv4Octets(seg);
        if (!octets) {
          return null;
        }
        groups.push((octets[0] << 8) | octets[1]);
        groups.push((octets[2] << 8) | octets[3]);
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

  const left = parsePart(halves.at(0) ?? '');
  const right = halves.length === 2 ? parsePart(halves.at(1) ?? '') : [];
  if (!left || !right) {
    return null;
  }

  if (halves.length === 2) {
    const missing = 8 - (left.length + right.length);
    if (missing < 0) {
      return null;
    }
    return [...left, ...new Array<number>(missing).fill(0), ...right];
  }
  return left.length === 8 ? left : null;
}

export function isPrivateOrMetadataIp(hostname: string): boolean {
  const unwrapped =
    hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
  const zoneIdx = unwrapped.indexOf('%');
  const cleaned = (zoneIdx >= 0 ? unwrapped.slice(0, zoneIdx) : unwrapped).toLowerCase();
  const family = isIP(cleaned);

  if (family === 4) {
    const octets = parseIpv4Octets(cleaned);
    return octets ? isPrivateOrMetadataIpv4Octets(octets[0], octets[1]) : true;
  }

  if (family === 6) {
    const groups = parseIpv6Groups(cleaned);
    if (!groups || groups.length !== 8) {
      return true;
    }
    const g0 = groups.at(0) ?? 0;
    const g1 = groups.at(1) ?? 0;
    const g2 = groups.at(2) ?? 0;
    const g3 = groups.at(3) ?? 0;
    const g4 = groups.at(4) ?? 0;
    const g5 = groups.at(5) ?? 0;
    const g6 = groups.at(6) ?? 0;
    const g7 = groups.at(7) ?? 0;

    // Unspecified (::) and loopback (::1)
    if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
      if (g6 === 0 && (g7 === 0 || g7 === 1)) {
        return true;
      }
      // Deprecated IPv4-compatible IPv6 (::/96)
      return isPrivateOrMetadataIpv4Octets((g6 >> 8) & 0xff, g6 & 0xff);
    }

    // Unique local (fc00::/7), link-local (fe80::/10), multicast (ff00::/8)
    if ((g0 & 0xfe00) === 0xfc00 || (g0 & 0xffc0) === 0xfe80 || (g0 & 0xff00) === 0xff00) {
      return true;
    }

    // IPv4-mapped IPv6 (::ffff:0:0/96) — covers both dotted and hex canonical forms ([::ffff:7f00:1], [::ffff:a9fe:a9fe])
    if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
      return isPrivateOrMetadataIpv4Octets((g6 >> 8) & 0xff, g6 & 0xff);
    }

    // IPv4-translated (::ffff:0:0:0/96) and NAT64 well-known prefix (64:ff9b::/96)
    if (
      (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0xffff && g5 === 0) ||
      (g0 === 0x0064 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0)
    ) {
      return isPrivateOrMetadataIpv4Octets((g6 >> 8) & 0xff, g6 & 0xff);
    }

    return false;
  }

  return false;
}

async function readBoundedBytes(
  response: Response,
  maxBytes: number
): Promise<Uint8Array<ArrayBuffer>> {
  const contentLengthHeader = response.headers.get('content-length');
  if (contentLengthHeader) {
    const declared = Number.parseInt(contentLengthHeader, 10);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw upstreamError(
        502,
        'upstream_response_too_large',
        'Upstream response exceeded maximum allowed size.'
      );
    }
  }

  if (!response.body) {
    return new Uint8Array(new ArrayBuffer(0));
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          throw upstreamError(
            502,
            'upstream_response_too_large',
            'Upstream response exceeded maximum allowed size.'
          );
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  const single = chunks.length === 1 ? chunks.at(0) : undefined;
  if (
    single &&
    single.buffer instanceof ArrayBuffer &&
    single.byteOffset === 0 &&
    single.byteLength === single.buffer.byteLength
  ) {
    return single as Uint8Array<ArrayBuffer>;
  }

  const combined = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

export class SafeHttpClient {
  private readonly allowedHosts: Set<string>;
  private readonly defaultTimeoutMs: number;
  private readonly defaultMaxResponseBytes: number;
  private readonly allowHttpLocalhost: boolean;
  private readonly fetchImpl: typeof fetch;

  constructor(options: SafeHttpClientOptions) {
    this.allowedHosts = new Set<string>();
    for (const host of options.allowedHosts) {
      const normalized = host.trim().toLowerCase();
      if (normalized.length > 0) {
        this.allowedHosts.add(normalized);
      }
    }
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.defaultMaxResponseBytes = options.defaultMaxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
    this.allowHttpLocalhost = options.allowHttpLocalhost ?? false;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  assertAllowedUrl(rawUrl: string): URL {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      throw badRequestError('Outbound request URL is invalid.', 'ssrf_invalid_url');
    }

    if (parsed.username.length > 0 || parsed.password.length > 0) {
      throw badRequestError(
        'Outbound request URL must not contain credentials.',
        'ssrf_credentials_forbidden'
      );
    }

    const hostname = parsed.hostname.toLowerCase();
    const isAllowedLocalhost = this.allowHttpLocalhost && isLocalhostHost(hostname);

    if (parsed.protocol !== 'https:' && !(isAllowedLocalhost && parsed.protocol === 'http:')) {
      throw badRequestError('Outbound request protocol must be https.', 'ssrf_protocol_blocked');
    }

    if (!isAllowedLocalhost && isPrivateOrMetadataIp(hostname)) {
      throw badRequestError(
        'Outbound request to private or link-local IP is blocked.',
        'ssrf_private_ip_blocked'
      );
    }

    if (!this.allowedHosts.has(hostname)) {
      throw badRequestError(
        `Outbound host "${hostname}" is not in the allowlist.`,
        'ssrf_host_blocked'
      );
    }

    return parsed;
  }

  async fetchRaw(rawUrl: string, options: SafeFetchRequestOptions = {}): Promise<SafeRawResponse> {
    const url = this.assertAllowedUrl(rawUrl);
    const timeoutMs = Math.max(1, options.timeoutMs ?? this.defaultTimeoutMs);
    const maxResponseBytes = Math.max(1, options.maxResponseBytes ?? this.defaultMaxResponseBytes);

    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const signal = options.signal
      ? AbortSignal.any([timeoutSignal, options.signal])
      : timeoutSignal;

    const init: RequestInit = {
      method: options.method ?? 'GET',
      redirect: 'error',
      signal,
    };

    if (options.headers) {
      init.headers = options.headers;
    }
    if (options.body !== undefined) {
      init.body =
        typeof options.body === 'string'
          ? options.body
          : Buffer.from(options.body.buffer, options.body.byteOffset, options.body.byteLength);
    }

    let response: Response;
    try {
      response = await this.fetchImpl(url.toString(), init);
    } catch (err) {
      if (err instanceof AppError) {
        throw err;
      }
      if (options.signal?.aborted) {
        const abortErr = new Error('Outbound request aborted by caller.');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
        throw upstreamError(504, 'upstream_timeout', 'Upstream request timed out.');
      }
      throw upstreamError(502, 'upstream_network_error', 'Failed to reach upstream service.');
    }

    if (response.status >= 300 && response.status < 400) {
      throw upstreamError(
        502,
        'upstream_redirect_blocked',
        'Upstream redirects are not permitted.'
      );
    }

    const bytes = await readBoundedBytes(response, maxResponseBytes);
    const text =
      options.decodeText === false ? '' : new TextDecoder('utf-8', { fatal: false }).decode(bytes);

    return {
      status: response.status,
      ok: response.ok,
      headers: response.headers,
      bytes,
      text,
    };
  }

  async fetchJson<T>(
    rawUrl: string,
    options: SafeFetchRequestOptions = {}
  ): Promise<SafeJsonResponse<T>> {
    const raw = await this.fetchRaw(rawUrl, options);
    if (raw.text.trim().length === 0) {
      return {
        status: raw.status,
        ok: raw.ok,
        headers: raw.headers,
        data: null,
        rawText: raw.text,
      };
    }

    try {
      const parsed = JSON.parse(raw.text) as T;
      return {
        status: raw.status,
        ok: raw.ok,
        headers: raw.headers,
        data: parsed,
        rawText: raw.text,
      };
    } catch {
      if (!raw.ok) {
        return {
          status: raw.status,
          ok: false,
          headers: raw.headers,
          data: null,
          rawText: raw.text,
        };
      }
      throw upstreamError(502, 'upstream_invalid_json', 'Upstream service returned invalid JSON.');
    }
  }
}
