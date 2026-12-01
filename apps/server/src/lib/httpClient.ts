import { AppError, badRequestError, upstreamError } from './errors.js';
import { isPrivateOrMetadataIp } from './ipNet.js';

export { isPrivateOrMetadataIp };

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
const DEFAULT_MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
const LOCALHOST_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

async function readBoundedBytes(response: Response, maxBytes: number): Promise<Uint8Array<ArrayBuffer>> {
  const declared = Number.parseInt(response.headers.get('content-length') ?? '', 10);
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw upstreamError(502, 'upstream_response_too_large', 'Upstream response exceeded maximum allowed size.');
  }
  if (!response.body) return new Uint8Array(new ArrayBuffer(0));

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw upstreamError(502, 'upstream_response_too_large', 'Upstream response exceeded maximum allowed size.');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const single = chunks.length === 1 ? chunks.at(0) : undefined;
  if (single && single.buffer instanceof ArrayBuffer && single.byteOffset === 0 && single.byteLength === single.buffer.byteLength) {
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
    this.allowedHosts = new Set(
      Array.from(options.allowedHosts, (h) => h.trim().toLowerCase()).filter((h) => h.length > 0)
    );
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
    const isAllowedLocalhost = this.allowHttpLocalhost && LOCALHOST_HOSTS.has(hostname);
    if (parsed.protocol !== 'https:' && !(isAllowedLocalhost && parsed.protocol === 'http:')) {
      throw badRequestError('Outbound request protocol must be https.', 'ssrf_protocol_blocked');
    }
    if (!isAllowedLocalhost && isPrivateOrMetadataIp(hostname)) {
      throw badRequestError('Outbound request to private or link-local IP is blocked.', 'ssrf_private_ip_blocked');
    }
    if (!this.allowedHosts.has(hostname)) {
      throw badRequestError(`Outbound host "${hostname}" is not in the allowlist.`, 'ssrf_host_blocked');
    }
    return parsed;
  }

  async fetchRaw(rawUrl: string, options: SafeFetchRequestOptions = {}): Promise<SafeRawResponse> {
    const url = this.assertAllowedUrl(rawUrl);
    const timeoutSignal = AbortSignal.timeout(Math.max(1, options.timeoutMs ?? this.defaultTimeoutMs));
    const signal = options.signal ? AbortSignal.any([timeoutSignal, options.signal]) : timeoutSignal;
    const init: RequestInit = {
      method: options.method ?? 'GET',
      redirect: 'error',
      signal,
      ...(options.headers ? { headers: options.headers } : {}),
      ...(options.body !== undefined
        ? {
            body:
              typeof options.body === 'string'
                ? options.body
                : Buffer.from(options.body.buffer, options.body.byteOffset, options.body.byteLength),
          }
        : {}),
    };

    let response: Response;
    try {
      response = await this.fetchImpl(url.toString(), init);
    } catch (err) {
      if (err instanceof AppError) throw err;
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
      throw upstreamError(502, 'upstream_redirect_blocked', 'Upstream redirects are not permitted.');
    }
    const bytes = await readBoundedBytes(response, Math.max(1, options.maxResponseBytes ?? this.defaultMaxResponseBytes));
    const text = options.decodeText === false ? '' : new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    return { status: response.status, ok: response.ok, headers: response.headers, bytes, text };
  }

  async fetchJson<T>(rawUrl: string, options: SafeFetchRequestOptions = {}): Promise<SafeJsonResponse<T>> {
    const raw = await this.fetchRaw(rawUrl, options);
    const base = { status: raw.status, ok: raw.ok, headers: raw.headers, rawText: raw.text };
    if (raw.text.trim().length === 0) return { ...base, data: null };
    try {
      return { ...base, data: JSON.parse(raw.text) as T };
    } catch {
      if (!raw.ok) return { ...base, ok: false, data: null };
      throw upstreamError(502, 'upstream_invalid_json', 'Upstream service returned invalid JSON.');
    }
  }
}
