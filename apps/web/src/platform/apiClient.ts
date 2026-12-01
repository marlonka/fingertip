import {
  ESPRESSO_LIMITS,
  type AppLocale,
  type ExploreRequest,
  type ExploreSseEvent,
  type LiveTokenRequest,
  type LiveTokenResponse,
  type ProblemDetails,
  type TactilePlate,
  type VoiceTokenRequest,
  type VoiceTokenResponse,
} from '@fingertip/shared';

export interface VoiceSpeakRequest {
  readonly text: string;
  readonly language: AppLocale;
  readonly speechRate?: number;
}

export class ApiProblemError extends Error {
  readonly problem: ProblemDetails;
  constructor(problem: ProblemDetails, options?: ErrorOptions) {
    super(problem.detail || problem.title || `HTTP ${String(problem.status)}`, options);
    this.name = 'ApiProblemError';
    this.problem = problem;
  }
}

const DEFAULT_JSON_TIMEOUT_MS = 30_000;
const ESPRESSO_TIMEOUT_MS = ESPRESSO_LIMITS.TIMEOUT_MS + 15_000;
const STATUS_DETAILS: Record<number, string> = {
  400: 'Unsupported file or request. Check the input and try again.',
  401: 'Access required. Enter the judge passcode to continue.',
  413: 'Request payload exceeds the size limit. Shorten the request and try again.',
  422: 'Cannot draw this request. Name a concrete object, diagram, chart or map.',
  429: 'Queue busy. Retrying shortly.',
  502: 'Vector generation did not complete. Retry or open an offline plate.',
  504: 'Vector generation did not complete. Retry or open an offline plate.',
};

/** Only VITE_API_BASE_URL is ever read from import.meta.env on the client. */
export function getApiBaseUrl(): string {
  const raw = import.meta.env.VITE_API_BASE_URL;
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const u = new URL(trimmed);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.origin + u.pathname.replace(/\/+$/, '') : '';
  } catch {
    return '';
  }
}

export const resolveApiUrl = (path: string): string =>
  `${getApiBaseUrl()}${path.startsWith('/') ? path : `/${path}`}`;

function createDeadlineSignal(timeoutMs: number, userSignal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  if (!userSignal) return timeout;
  return typeof AbortSignal.any === 'function' ? AbortSignal.any([userSignal, timeout]) : userSignal;
}

async function parseProblemResponse(res: Response): Promise<ProblemDetails> {
  const retryRaw = Number(res.headers.get('Retry-After') ?? Number.NaN);
  const retryAfterSeconds = Number.isFinite(retryRaw) && retryRaw > 0 ? retryRaw : undefined;
  try {
    const body = (await res.json()) as Partial<ProblemDetails> | null;
    if (body && typeof body === 'object' && typeof body.detail === 'string') {
      return {
        type: body.type ?? 'https://fingertip.app/problems/http-error',
        title: body.title ?? (res.statusText || 'Request failed'),
        ...body,
        status: typeof body.status === 'number' && body.status ? body.status : res.status,
        detail: body.detail,
        retryAfterSeconds: body.retryAfterSeconds ?? retryAfterSeconds,
      };
    }
  } catch { /* Non-JSON error body. */ }
  return {
    type: 'https://fingertip.app/problems/http-error',
    title: res.statusText || 'Request failed',
    status: res.status,
    detail: STATUS_DETAILS[res.status] ?? 'Request could not be completed. Retry or open an offline plate.',
    retryAfterSeconds,
  };
}

function wrapTransportError(err: unknown, instance: string): ApiProblemError {
  if (err instanceof ApiProblemError) return err;
  if (err instanceof DOMException && err.name === 'TimeoutError') {
    return new ApiProblemError(
      { type: 'https://fingertip.app/problems/timeout', title: 'Request timed out', status: 504, detail: 'Vector generation did not complete in time. Retry or open an offline plate.', instance, code: 'timeout' },
      { cause: err }
    );
  }
  if (err instanceof DOMException && err.name === 'AbortError') {
    return new ApiProblemError(
      { type: 'https://fingertip.app/problems/aborted', title: 'Request cancelled', status: 499, detail: 'Request was cancelled.', instance, code: 'aborted' },
      { cause: err }
    );
  }
  return new ApiProblemError(
    { type: 'https://fingertip.app/problems/network-error', title: 'Offline', status: 0, detail: 'Network unavailable. Offline tactile plates remain active on device.', instance, code: 'network_error' },
    { cause: err }
  );
}

async function requestChecked<T = Response>(
  path: string,
  init: RequestInit,
  timeoutMs: number,
  userSignal?: AbortSignal,
  readBody?: (res: Response) => Promise<T>
): Promise<T> {
  const url = resolveApiUrl(path);
  try {
    const res = await fetch(url, { ...init, credentials: 'include', signal: createDeadlineSignal(timeoutMs, userSignal) });
    if (!res.ok) throw new ApiProblemError(await parseProblemResponse(res));
    return readBody ? await readBody(res) : (res as unknown as T);
  } catch (err) {
    throw wrapTransportError(err, url);
  }
}

function postJson<T>(path: string, body: unknown, timeoutMs = DEFAULT_JSON_TIMEOUT_MS, signal?: AbortSignal): Promise<T> {
  return requestChecked<T>(
    path,
    { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
    timeoutMs,
    signal,
    (res) => res.json() as Promise<T>
  );
}

function parseSseDataBlock(block: string): ExploreSseEvent | null {
  const payload = block
    .split(/\r?\n/)
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).trimStart())
    .join('\n')
    .trim();
  if (!payload || payload === '[DONE]') return null;
  try { return JSON.parse(payload) as ExploreSseEvent; } catch { return null; }
}

export async function streamExplore(req: ExploreRequest, onEvent: (event: ExploreSseEvent) => void, signal?: AbortSignal): Promise<void> {
  const res = await requestChecked(
    '/api/explore',
    { method: 'POST', headers: { Accept: 'text/event-stream, application/json', 'Content-Type': 'application/json' }, body: JSON.stringify(req) },
    ESPRESSO_TIMEOUT_MS,
    signal
  );
  if ((res.headers.get('content-type') ?? '').toLowerCase().includes('application/json') || !res.body) {
    const data = (await res.json()) as TactilePlate | { plate?: TactilePlate };
    const plate = data && typeof data === 'object' && 'plate' in data && data.plate ? data.plate : (data as TactilePlate);
    onEvent({ type: 'plate_ready', plate });
    onEvent({ type: 'done', elapsedMs: plate.generationMs ?? 0 });
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      for (let sep = buffer.search(/\r?\n\r?\n/); sep !== -1; sep = buffer.search(/\r?\n\r?\n/)) {
        const block = buffer.slice(0, sep);
        const match = buffer.slice(sep).match(/^\r?\n\r?\n/);
        buffer = buffer.slice(sep + (match ? match[0].length : 2));
        const parsed = parseSseDataBlock(block);
        if (parsed) onEvent(parsed);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      const parsed = parseSseDataBlock(buffer);
      if (parsed) onEvent(parsed);
    }
  } catch (err) {
    throw wrapTransportError(err, resolveApiUrl('/api/explore'));
  } finally {
    reader.releaseLock();
  }
}

export const fetchGeminiLiveToken = (req: LiveTokenRequest = {}, signal?: AbortSignal): Promise<LiveTokenResponse> =>
  postJson('/api/live/token', req, 12_000, signal);

export const fetchVoiceToken = (req: VoiceTokenRequest, signal?: AbortSignal): Promise<VoiceTokenResponse> =>
  postJson('/api/voice/token', req, 12_000, signal);

export function fetchVoiceAudio(req: VoiceSpeakRequest, signal?: AbortSignal): Promise<ArrayBuffer> {
  return requestChecked(
    '/api/voice/speak',
    { method: 'POST', headers: { Accept: 'audio/wav, application/octet-stream', 'Content-Type': 'application/json' }, body: JSON.stringify(req) },
    18_000,
    signal,
    (res) => res.arrayBuffer()
  );
}
