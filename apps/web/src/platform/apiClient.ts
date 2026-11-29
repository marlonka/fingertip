import {
  ESPRESSO_LIMITS,
  type AppLocale,
  type ExploreRequest,
  type ExploreSseEvent,
  type JudgeUnlockRequest,
  type JudgeUnlockResponse,
  type LensAnalyzeRequest,
  type LensAnalyzeResponse,
  type LensUpgradeRequest,
  type LiveTokenRequest,
  type LiveTokenResponse,
  type MapsPrewalkRequest,
  type MapsPrewalkResponse,
  type PlateCategory,
  type PlateSummary,
  type ProblemDetails,
  type PublishArtifactRequest,
  type PublishArtifactResponse,
  type TactilePlate,
  type VoiceTokenRequest,
  type VoiceTokenResponse,
} from '@fingertip/shared';

export interface VoiceSpeakRequest {
  readonly text: string;
  readonly language: AppLocale;
  readonly speechRate?: number;
}

export type VoiceConverseAction =
  | 'chat'
  | 'draw'
  | 'describe'
  | 'tour'
  | 'around_me'
  | 'switch_language'
  | 'ignore_ambient';

export interface VoiceConverseRequest {
  readonly transcript: string;
  readonly language: AppLocale;
  readonly plateTitle?: string;
  readonly plateSummary?: string;
  readonly regions?: readonly {
    readonly id: string;
    readonly label: string;
    readonly description?: string;
    readonly clockBearing?: string;
  }[];
  readonly activeRegionId?: string;
  readonly pointerNorm?: { readonly x: number; readonly y: number };
  readonly previousInteractionId?: string;
}

export interface VoiceConverseResponse {
  readonly action: VoiceConverseAction;
  readonly spokenReply: string;
  readonly drawSubject?: string;
  readonly drawPrompt?: string;
  readonly targetLocale?: AppLocale;
  readonly highlightRegionIds?: string[];
  readonly bpmOverride?: number;
  readonly interactionId?: string;
}

export type VoiceTranscribeContentType = 'audio/wav' | 'audio/ogg' | 'audio/webm' | 'audio/pcm';

export class ApiProblemError extends Error {
  readonly problem: ProblemDetails;

  constructor(problem: ProblemDetails, options?: ErrorOptions) {
    super(problem.detail || problem.title || `HTTP ${String(problem.status)}`, options);
    this.name = 'ApiProblemError';
    this.problem = problem;
  }
}

const DEFAULT_JSON_TIMEOUT_MS = 30_000;
const HEAVY_AI_TIMEOUT_MS = 60_000;
const ESPRESSO_TIMEOUT_MS = ESPRESSO_LIMITS.TIMEOUT_MS + 15_000;

/**
 * Only VITE_API_BASE_URL is ever read from import.meta.env on the client.
 * Zero partner keys or secrets are permitted in client bundles.
 */
export function getApiBaseUrl(): string {
  const raw = import.meta.env.VITE_API_BASE_URL;
  if (typeof raw !== 'string') {
    return '';
  }
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (trimmed.length === 0) {
    return '';
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return '';
    }
    return parsed.origin + parsed.pathname.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

function isLoopbackHost(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}

export function getWsUrl(path: '/ws/experience' | '/ws/stage'): string {
  const base = getApiBaseUrl();
  if (base.length > 0) {
    const parsed = new URL(base);
    const protocol =
      parsed.protocol === 'https:' || !isLoopbackHost(parsed.hostname) ? 'wss:' : 'ws:';
    return `${protocol}//${parsed.host}${path}`;
  }
  if (typeof window !== 'undefined' && window.location) {
    const { protocol, host, hostname } = window.location;
    const wsProtocol = protocol === 'https:' || !isLoopbackHost(hostname) ? 'wss:' : 'ws:';
    return `${wsProtocol}//${host}${path}`;
  }
  return `ws://127.0.0.1:3000${path}`;
}

const SINGLE_SLASH_PATH_RE = /^\/(?!\/|\\)/;
const SAFE_IMAGE_DATA_URL_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/i;

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function getWindowHttpOrigin(): string | null {
  if (typeof window === 'undefined' || !window.location) {
    return null;
  }
  const { protocol, origin } = window.location;
  if ((protocol !== 'https:' && protocol !== 'http:') || !origin || origin === 'null') {
    return null;
  }
  return origin;
}

function getApiBaseOrigin(): string | null {
  const base = getApiBaseUrl();
  if (base.length === 0) {
    return null;
  }
  try {
    return new URL(base).origin;
  } catch {
    return null;
  }
}

function isDevLoopbackHttpUrl(parsed: URL): boolean {
  if (parsed.protocol !== 'http:') {
    return false;
  }
  if (parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') {
    return false;
  }
  const isDevEnv = Boolean(import.meta.env?.DEV);
  const isLoopbackPage =
    typeof window !== 'undefined' &&
    Boolean(window.location?.hostname) &&
    isLoopbackHost(window.location.hostname);
  return isDevEnv || isLoopbackPage;
}

function isAllowedOrigin(parsed: URL): boolean {
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return false;
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    return false;
  }
  const apiOrigin = getApiBaseOrigin();
  if (apiOrigin && parsed.origin === apiOrigin) {
    return true;
  }
  const winOrigin = getWindowHttpOrigin();
  if (winOrigin && parsed.origin === winOrigin) {
    return true;
  }
  return false;
}

export function isSafeHttpsUrl(raw: string): boolean {
  if (typeof raw !== 'string') {
    return false;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0 || hasControlChars(trimmed)) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname.length > 0 &&
      parsed.username.length === 0 &&
      parsed.password.length === 0
    );
  } catch {
    return false;
  }
}

export function resolveSafeShareUrl(
  rawUrl: string | null | undefined,
  fallbackPath: string
): string {
  const fallbackOrigin = getWindowHttpOrigin() ?? 'https://fingertip.app';
  const trimmedFallback = fallbackPath.trim();
  const normalizedFallbackPath = trimmedFallback.startsWith('/')
    ? trimmedFallback
    : `/${trimmedFallback}`;
  const safeFallbackPath =
    !hasControlChars(normalizedFallbackPath) && SINGLE_SLASH_PATH_RE.test(normalizedFallbackPath)
      ? normalizedFallbackPath
      : '/';
  const fallbackUrl = `${fallbackOrigin}${safeFallbackPath}`;

  if (typeof rawUrl !== 'string') {
    return fallbackUrl;
  }
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0 || hasControlChars(trimmed)) {
    return fallbackUrl;
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    return fallbackUrl;
  }
  try {
    const parsed = new URL(trimmed);
    if (isAllowedOrigin(parsed)) {
      return parsed.href;
    }
  } catch {
    // Fall through to safe local share URL.
  }
  return fallbackUrl;
}

export function resolveAssetUrl(path: string | null): string | null {
  if (!path) {
    return null;
  }
  const trimmed = path.trim();
  if (trimmed.length === 0 || hasControlChars(trimmed)) {
    return null;
  }

  // 1. Strict base64 raster data URL allowlist (PNG / JPEG / WebP only — never SVG or HTML)
  if (SAFE_IMAGE_DATA_URL_RE.test(trimmed)) {
    return trimmed;
  }

  // 2. Single-slash relative paths resolved against configured API base or same-origin
  if (SINGLE_SLASH_PATH_RE.test(trimmed)) {
    const base = getApiBaseUrl();
    if (base.length > 0) {
      try {
        const expectedOrigin = new URL(base).origin;
        const parsed = new URL(`${base}${trimmed}`);
        if (
          parsed.origin === expectedOrigin &&
          (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
          parsed.username.length === 0 &&
          parsed.password.length === 0
        ) {
          return parsed.href;
        }
      } catch {
        return null;
      }
      return null;
    }

    const verifyOrigin = getWindowHttpOrigin() ?? 'https://fingertip.invalid';
    try {
      const parsed = new URL(trimmed, verifyOrigin);
      if (
        parsed.origin === verifyOrigin &&
        SINGLE_SLASH_PATH_RE.test(parsed.pathname) &&
        parsed.username.length === 0 &&
        parsed.password.length === 0
      ) {
        return `${parsed.pathname}${parsed.search}${parsed.hash}`;
      }
    } catch {
      return null;
    }
    return null;
  }

  // 3. Absolute http(s):// URLs strictly matching API base, same-origin, or dev loopback
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.username.length > 0 || parsed.password.length > 0) {
        return null;
      }
      if (isAllowedOrigin(parsed) || isDevLoopbackHttpUrl(parsed)) {
        return parsed.href;
      }
    } catch {
      return null;
    }
  }

  return null;
}

function createDeadlineSignal(timeoutMs: number, userSignal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (!userSignal) {
    return timeoutSignal;
  }
  if (typeof AbortSignal.any === 'function') {
    return AbortSignal.any([userSignal, timeoutSignal]);
  }
  return userSignal;
}

function isProblemDetails(value: unknown): value is ProblemDetails {
  return (
    typeof value === 'object' &&
    value !== null &&
    'status' in value &&
    typeof (value as { status?: unknown }).status === 'number' &&
    'detail' in value &&
    typeof (value as { detail?: unknown }).detail === 'string'
  );
}

async function parseProblemResponse(response: Response): Promise<ProblemDetails> {
  const retryAfterRaw = response.headers.get('Retry-After');
  const retryAfterParsed = retryAfterRaw ? Number(retryAfterRaw) : Number.NaN;
  const retryAfterSeconds =
    Number.isFinite(retryAfterParsed) && retryAfterParsed > 0 ? retryAfterParsed : undefined;

  try {
    const body: unknown = await response.json();
    if (isProblemDetails(body)) {
      return {
        ...body,
        status: body.status || response.status,
        retryAfterSeconds: body.retryAfterSeconds ?? retryAfterSeconds,
      };
    }
    if (
      typeof body === 'object' &&
      body !== null &&
      'detail' in body &&
      typeof (body as { detail?: unknown }).detail === 'string'
    ) {
      return {
        type: 'https://fingertip.app/problems/http-error',
        title: response.statusText || 'Request failed',
        status: response.status,
        detail: (body as { detail: string }).detail,
        retryAfterSeconds,
      };
    }
  } catch {
    // Non-JSON error body.
  }

  return {
    type: 'https://fingertip.app/problems/http-error',
    title: response.statusText || 'Request failed',
    status: response.status,
    detail: defaultDetailForStatus(response.status),
    retryAfterSeconds,
  };
}

function defaultDetailForStatus(status: number): string {
  switch (status) {
    case 400:
      return 'Unsupported file or request. Check the input and try again.';
    case 401:
      return 'Access required. Enter the judge passcode to continue.';
    case 413:
      return 'File exceeds the 8 MB limit. Capture a closer, smaller frame.';
    case 422:
      return 'Cannot draw this request. Name a concrete object, diagram, chart or map.';
    case 429:
      return 'Queue busy. Retrying shortly.';
    case 502:
    case 504:
      return 'Vector generation did not complete. Retry or open an offline plate.';
    default:
      return 'Request could not be completed. Retry or open an offline plate.';
  }
}

function wrapTransportError(err: unknown, url: string): ApiProblemError {
  if (err instanceof ApiProblemError) {
    return err;
  }
  if (err instanceof DOMException && err.name === 'TimeoutError') {
    return new ApiProblemError(
      {
        type: 'https://fingertip.app/problems/timeout',
        title: 'Request timed out',
        status: 504,
        detail: 'Vector generation did not complete in time. Retry or open an offline plate.',
        instance: url,
        code: 'timeout',
      },
      { cause: err }
    );
  }
  if (err instanceof DOMException && err.name === 'AbortError') {
    return new ApiProblemError(
      {
        type: 'https://fingertip.app/problems/aborted',
        title: 'Request cancelled',
        status: 499,
        detail: 'Request was cancelled.',
        instance: url,
        code: 'aborted',
      },
      { cause: err }
    );
  }
  return new ApiProblemError(
    {
      type: 'https://fingertip.app/problems/network-error',
      title: 'Offline',
      status: 0,
      detail: 'Network unavailable. Offline tactile plates remain active on device.',
      instance: url,
      code: 'network_error',
    },
    { cause: err }
  );
}

async function fetchJson<T>(
  path: string,
  init: RequestInit,
  timeoutMs = DEFAULT_JSON_TIMEOUT_MS,
  userSignal?: AbortSignal
): Promise<T> {
  const url = `${getApiBaseUrl()}${path}`;
  const signal = createDeadlineSignal(timeoutMs, userSignal);

  try {
    const response = await fetch(url, {
      ...init,
      credentials: 'include',
      signal,
      headers: {
        Accept: 'application/json',
        ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(init.headers ?? {}),
      },
    });

    if (!response.ok) {
      const problem = await parseProblemResponse(response);
      throw new ApiProblemError(problem);
    }

    return (await response.json()) as T;
  } catch (err) {
    throw wrapTransportError(err, url);
  }
}

function extractPlate(raw: unknown): TactilePlate {
  if (
    typeof raw === 'object' &&
    raw !== null &&
    'plate' in raw &&
    typeof (raw as { plate?: unknown }).plate === 'object' &&
    (raw as { plate?: unknown }).plate !== null
  ) {
    return (raw as { plate: TactilePlate }).plate;
  }
  return raw as TactilePlate;
}

function parseSseDataBlock(block: string): ExploreSseEvent | null {
  const lines = block.split(/\r?\n/);
  const dataLines: string[] = [];
  for (const line of lines) {
    if (line.startsWith(':') || line.trim().length === 0) {
      continue;
    }
    if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trimStart());
    }
  }
  if (dataLines.length === 0) {
    return null;
  }
  const payload = dataLines.join('\n').trim();
  if (payload.length === 0 || payload === '[DONE]') {
    return null;
  }
  try {
    return JSON.parse(payload) as ExploreSseEvent;
  } catch {
    return null;
  }
}

export async function streamExplore(
  req: ExploreRequest,
  onEvent: (event: ExploreSseEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  const base = getApiBaseUrl();
  const primaryUrl = `${base}/api/explore`;
  const deadline = createDeadlineSignal(ESPRESSO_TIMEOUT_MS, signal);

  let response: Response;
  try {
    response = await fetch(primaryUrl, {
      method: 'POST',
      credentials: 'include',
      signal: deadline,
      headers: {
        Accept: 'text/event-stream, application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(req),
    });
  } catch (err) {
    throw wrapTransportError(err, primaryUrl);
  }

  if (!response.ok) {
    const problem = await parseProblemResponse(response);
    throw new ApiProblemError(problem);
  }

  const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
  if (contentType.includes('application/json') || !response.body) {
    const data: unknown = await response.json();
    const plate = extractPlate(data);
    onEvent({ type: 'plate_ready', plate });
    onEvent({ type: 'done', elapsedMs: plate.generationMs ?? 0 });
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }
      buffer += decoder.decode(value, { stream: true });

      let sepIndex = buffer.search(/\r?\n\r?\n/);
      while (sepIndex !== -1) {
        const block = buffer.slice(0, sepIndex);
        const match = buffer.slice(sepIndex).match(/^\r?\n\r?\n/);
        buffer = buffer.slice(sepIndex + (match ? match[0].length : 2));

        const parsed = parseSseDataBlock(block);
        if (parsed) {
          onEvent(parsed);
        }
        sepIndex = buffer.search(/\r?\n\r?\n/);
      }
    }

    buffer += decoder.decode();
    if (buffer.trim().length > 0) {
      const parsed = parseSseDataBlock(buffer);
      if (parsed) {
        onEvent(parsed);
      }
    }
  } catch (err) {
    throw wrapTransportError(err, primaryUrl);
  } finally {
    reader.releaseLock();
  }
}

export async function analyzeLens(
  req: LensAnalyzeRequest,
  signal?: AbortSignal
): Promise<LensAnalyzeResponse> {
  const timeoutMs =
    req.mode === undefined || req.mode === 'floorplan' || req.mode === 'espresso_ref'
      ? ESPRESSO_TIMEOUT_MS
      : HEAVY_AI_TIMEOUT_MS;
  return fetchJson<LensAnalyzeResponse>(
    '/api/lens/analyze',
    {
      method: 'POST',
      body: JSON.stringify(req),
    },
    timeoutMs,
    signal
  );
}

export async function upgradeLens(
  req: LensUpgradeRequest,
  signal?: AbortSignal
): Promise<TactilePlate> {
  const timeoutMs = req.mode === 'braille' ? HEAVY_AI_TIMEOUT_MS : ESPRESSO_TIMEOUT_MS;
  const raw = await fetchJson<unknown>(
    '/api/lens/upgrade',
    {
      method: 'POST',
      body: JSON.stringify(req),
    },
    timeoutMs,
    signal
  );
  return extractPlate(raw);
}

/**
 * @deprecated Retained temporarily during Wave 2 migration; removed once MapsPage is deleted.
 */
export async function fetchMapsPrewalk(
  req: MapsPrewalkRequest,
  signal?: AbortSignal
): Promise<MapsPrewalkResponse> {
  return fetchJson<MapsPrewalkResponse>(
    '/api/maps/prewalk',
    {
      method: 'POST',
      body: JSON.stringify(req),
    },
    ESPRESSO_TIMEOUT_MS,
    signal
  );
}

export function resolveApiUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${getApiBaseUrl()}${normalizedPath}`;
}

export async function fetchGeminiLiveToken(
  req: LiveTokenRequest = {},
  signal?: AbortSignal
): Promise<LiveTokenResponse> {
  return fetchJson<LiveTokenResponse>(
    '/api/live/token',
    {
      method: 'POST',
      body: JSON.stringify(req),
    },
    12_000,
    signal
  );
}

export async function fetchVoiceToken(
  req: VoiceTokenRequest,
  signal?: AbortSignal
): Promise<VoiceTokenResponse> {
  return fetchJson<VoiceTokenResponse>(
    '/api/voice/token',
    {
      method: 'POST',
      body: JSON.stringify(req),
    },
    12_000,
    signal
  );
}

export async function fetchVoiceAudio(
  req: VoiceSpeakRequest,
  signal?: AbortSignal
): Promise<ArrayBuffer> {
  const url = resolveApiUrl('/api/voice/speak');
  const deadline = createDeadlineSignal(18_000, signal);

  try {
    const response = await fetch(url, {
      method: 'POST',
      credentials: 'include',
      signal: deadline,
      headers: {
        Accept: 'audio/wav, application/octet-stream',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(req),
    });

    if (!response.ok) {
      const problem = await parseProblemResponse(response);
      throw new ApiProblemError(problem);
    }

    return await response.arrayBuffer();
  } catch (err) {
    throw wrapTransportError(err, url);
  }
}

export async function transcribeVoiceAudio(
  audio: Blob | Uint8Array | ArrayBuffer,
  contentType: VoiceTranscribeContentType,
  language: AppLocale,
  signal?: AbortSignal
): Promise<string> {
  const url = resolveApiUrl(`/api/voice/transcribe?language=${encodeURIComponent(language)}`);
  const deadline = createDeadlineSignal(20_000, signal);

  let body: Blob;
  if (audio instanceof Blob) {
    body = audio;
  } else if (audio instanceof Uint8Array) {
    const copied = new Uint8Array(audio.byteLength);
    copied.set(audio);
    body = new Blob([copied.buffer], { type: contentType });
  } else {
    body = new Blob([audio], { type: contentType });
  }

  try {
    const response = await fetch(url, {
      method: 'POST',
      credentials: 'include',
      signal: deadline,
      headers: {
        Accept: 'application/json',
        'Content-Type': contentType,
      },
      body,
    });

    if (!response.ok) {
      const problem = await parseProblemResponse(response);
      throw new ApiProblemError(problem);
    }

    const parsed: unknown = await response.json();
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'transcript' in parsed &&
      typeof (parsed as { transcript?: unknown }).transcript === 'string'
    ) {
      return (parsed as { transcript: string }).transcript.trim();
    }
    return '';
  } catch (err) {
    throw wrapTransportError(err, url);
  }
}

/**
 * @deprecated Retained temporarily during Wave 2 migration; replaced by Gemini 3.8 Live voice sessions.
 */
export async function converseVoice(
  req: VoiceConverseRequest,
  signal?: AbortSignal
): Promise<VoiceConverseResponse> {
  return fetchJson<VoiceConverseResponse>(
    '/api/voice/converse',
    {
      method: 'POST',
      body: JSON.stringify(req),
    },
    18_000,
    signal
  );
}

export async function fetchCommons(
  category?: PlateCategory,
  signal?: AbortSignal
): Promise<PlateSummary[]> {
  const params = new URLSearchParams();
  if (category) {
    params.set('category', category);
  }
  const suffix = params.toString();
  const path = suffix.length > 0 ? `/api/commons?${suffix}` : '/api/commons';
  const raw = await fetchJson<unknown>(path, { method: 'GET' }, 15_000, signal);
  if (Array.isArray(raw)) {
    return raw as PlateSummary[];
  }
  if (typeof raw === 'object' && raw !== null) {
    if ('items' in raw && Array.isArray((raw as { items?: unknown }).items)) {
      return (raw as { items: PlateSummary[] }).items;
    }
    if ('plates' in raw && Array.isArray((raw as { plates?: unknown }).plates)) {
      return (raw as { plates: PlateSummary[] }).plates;
    }
  }
  return [];
}

export async function fetchPlateBySlug(
  slugOrId: string,
  signal?: AbortSignal
): Promise<TactilePlate> {
  const clean = encodeURIComponent(slugOrId.trim());
  try {
    const raw = await fetchJson<unknown>(
      `/api/artifacts/${clean}`,
      { method: 'GET' },
      15_000,
      signal
    );
    return extractPlate(raw);
  } catch (apiErr) {
    if (signal?.aborted) {
      throw apiErr;
    }
    // Fall back to static pre-baked offline plate bundled under /plates/<slug>.json
    try {
      const response = await fetch(`/plates/${clean}.json`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: createDeadlineSignal(8_000, signal),
      });
      if (response.ok) {
        const staticData: unknown = await response.json();
        return extractPlate(staticData);
      }
    } catch {
      // Rethrow primary API error so callers can decide whether to use in-memory fallback.
    }
    throw apiErr;
  }
}

export async function publishArtifact(
  req: PublishArtifactRequest
): Promise<PublishArtifactResponse> {
  return fetchJson<PublishArtifactResponse>(
    '/api/artifacts/publish',
    {
      method: 'POST',
      body: JSON.stringify(req),
    },
    20_000
  );
}

export async function getJudgeStatus(): Promise<JudgeUnlockResponse> {
  return fetchJson<JudgeUnlockResponse>('/api/auth/judge-status', { method: 'GET' }, 10_000);
}

export async function unlockJudge(req: JudgeUnlockRequest): Promise<JudgeUnlockResponse> {
  return fetchJson<JudgeUnlockResponse>(
    '/api/auth/judge-unlock',
    {
      method: 'POST',
      body: JSON.stringify(req),
    },
    10_000
  );
}
