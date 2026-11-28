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
}

export interface SafeRawResponse {
  readonly status: number;
  readonly ok: boolean;
  readonly headers: Headers;
  readonly bytes: Uint8Array;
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
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
}

function isPrivateOrMetadataIp(hostname: string): boolean {
  const cleaned = hostname.startsWith('[') && hostname.endsWith(']')
    ? hostname.slice(1, -1)
    : hostname;
  const family = isIP(cleaned);
  if (family === 4) {
    const parts = cleaned.split('.').map((octet) => Number.parseInt(octet, 10));
    const a = parts.at(0) ?? -1;
    const b = parts.at(1) ?? -1;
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
    return false;
  }
  if (family === 6) {
    const lower = cleaned.toLowerCase();
    return (
      lower === '::1' ||
      lower === '::' ||
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('fe80') ||
      lower.startsWith('::ffff:127.') ||
      lower.startsWith('::ffff:10.') ||
      lower.startsWith('::ffff:169.254.') ||
      lower.startsWith('::ffff:192.168.')
    );
  }
  return false;
}

async function readBoundedBytes(response: Response, maxBytes: number): Promise<Uint8Array> {
  const contentLengthHeader = response.headers.get('content-length');
  if (contentLengthHeader) {
    const declared = Number.parseInt(contentLengthHeader, 10);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw upstreamError(502, 'upstream_response_too_large', 'Upstream response exceeded maximum allowed size.');
    }
  }

  if (!response.body) {
    return new Uint8Array(0);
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
          throw upstreamError(502, 'upstream_response_too_large', 'Upstream response exceeded maximum allowed size.');
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(total);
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
      throw badRequestError('Outbound request URL must not contain credentials.', 'ssrf_credentials_forbidden');
    }

    const hostname = parsed.hostname.toLowerCase();
    const isAllowedLocalhost = this.allowHttpLocalhost && isLocalhostHost(hostname);

    if (parsed.protocol !== 'https:' && !(isAllowedLocalhost && parsed.protocol === 'http:')) {
      throw badRequestError('Outbound request protocol must be https.', 'ssrf_protocol_blocked');
    }

    if (!this.allowedHosts.has(hostname)) {
      throw badRequestError(`Outbound host "${hostname}" is not in the allowlist.`, 'ssrf_host_blocked');
    }

    if (!isAllowedLocalhost && isPrivateOrMetadataIp(hostname)) {
      throw badRequestError('Outbound request to private or link-local IP is blocked.', 'ssrf_private_ip_blocked');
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
      if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
        throw upstreamError(504, 'upstream_timeout', 'Upstream request timed out.');
      }
      throw upstreamError(502, 'upstream_network_error', 'Failed to reach upstream service.');
    }

    if (response.status >= 300 && response.status < 400) {
      throw upstreamError(502, 'upstream_redirect_blocked', 'Upstream redirects are not permitted.');
    }

    const bytes = await readBoundedBytes(response, maxResponseBytes);
    const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);

    return {
      status: response.status,
      ok: response.ok,
      headers: response.headers,
      bytes,
      text,
    };
  }

  async fetchJson<T>(rawUrl: string, options: SafeFetchRequestOptions = {}): Promise<SafeJsonResponse<T>> {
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
