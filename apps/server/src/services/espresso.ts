import { createHash } from 'node:crypto';
import { ESPRESSO_LIMITS, decodeBase64ToBytes, detectImageMagicBytes, type EspressoLanguage } from '@fingertip/shared';
import {
  AppError, badRequestError, payloadTooLargeError, rateLimitError,
  serviceUnavailableError, unauthorizedError, unprocessableEntityError, upstreamError,
} from '../lib/errors.js';
import { EspressoQueue } from '../lib/espressoQueue.js';
import { SafeHttpClient } from '../lib/httpClient.js';
import type { AppLogger } from '../lib/logger.js';
import { SingleFlight } from '../lib/singleFlight.js';

export interface EspressoGenerateInput {
  readonly prompt?: string; readonly labels?: boolean; readonly language?: EspressoLanguage;
  readonly photo?: boolean; readonly signal?: AbortSignal;
}

export interface EspressoGenerateOutput {
  readonly rawSvg: string; readonly photoBytes: Uint8Array | null;
  readonly photoWidth?: number; readonly photoHeight?: number;
  readonly model: string; readonly durationMs: number;
}

export type EspressoKeyHealthStatus = 'ok' | 'unconfigured' | 'expired' | 'error';
export interface EspressoKeyHealthResult { readonly status: EspressoKeyHealthStatus; readonly checkedAt: string; readonly detail?: string }

export interface EspressoServiceOptions {
  readonly baseUrl: string | undefined; readonly apiKey: string | undefined;
  readonly httpClient?: SafeHttpClient; readonly queue?: EspressoQueue;
  readonly singleFlight?: SingleFlight<EspressoGenerateOutput>; readonly logger?: AppLogger;
  readonly allowHttpLocalhost?: boolean;
}

interface EspressoApiBody {
  readonly model?: string;
  readonly choices?: ReadonlyArray<{ readonly message?: { readonly content?: string | null } }>;
  readonly generated_image?: {
    readonly svg?: string;
    readonly image?: { readonly format?: string; readonly width?: number; readonly height?: number; readonly b64_json?: string };
  };
  readonly error?: { readonly message?: string; readonly code?: string };
}

export const TACTILE_SILHOUETTE_DIRECTIVE =
  'tall upright 9:16 vertical portrait raised-line tactile illustration standing vertically top-to-bottom filling the tall frame on pure white background, bold unbroken thick black outer outline contour with 4 to 7 crisp thinner black interior structural lines, uncluttered framing, no text labels, no arrows, no shading';
const TACTILE_LABELED_DIRECTIVE =
  'tall upright 9:16 vertical portrait raised-line tactile illustration standing vertically top-to-bottom filling the tall frame on pure white background, bold unbroken thick black outer outline contour with 4 to 7 crisp thinner black interior structural lines, uncluttered framing, no shading';
const ALREADY_TACTILE_RE = /raised-line tactile|thick black outer (?:outline|silhouette) contour/i;
const LABEL_WORD_RE = /\b(?:labelled|labeled|with labels)\b/gi;
const ZERO_LABELS_TAIL = 'no text labels, no numbers, no shading';

function buildSimplifiedRetryPrompt(rawPrompt: string): string {
  const base = rawPrompt.split(/,\s*(?:clean raised-line tactile|tall upright|bold unbroken)/i).at(0)?.replace(LABEL_WORD_RE, '').replace(/\s+/g, ' ').trim();
  return `${base && base.length >= 3 ? base.slice(0, 140) : 'a simple outline drawing'}, clean black raised-line outline illustration on white background, no text`;
}

export function applyTactileOutlinePromptStyle(rawPrompt: string, options: { readonly labels?: boolean } = {}): string {
  const trimmed = rawPrompt.trim();
  if (!trimmed) return '';
  const wantsLabels = options.labels === true;
  const cleaned = wantsLabels
    ? trimmed
    : trimmed.replace(LABEL_WORD_RE, '').split(',').map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean).join(', ') || trimmed;
  const maxChars = ESPRESSO_LIMITS.MAX_TEXT_CHARS;
  if (ALREADY_TACTILE_RE.test(cleaned)) {
    return wantsLabels || /zero text labels/i.test(cleaned)
      ? cleaned.slice(0, maxChars)
      : `${cleaned.slice(0, Math.max(16, maxChars - ZERO_LABELS_TAIL.length - 2))}, ${ZERO_LABELS_TAIL}`.slice(0, maxChars);
  }
  const directive = wantsLabels ? TACTILE_LABELED_DIRECTIVE : TACTILE_SILHOUETTE_DIRECTIVE;
  return `${cleaned.slice(0, Math.max(16, maxChars - directive.length - 2))}, ${directive}`.slice(0, maxChars);
}

function parseRetryAfterSeconds(headers: Headers): number {
  const raw = headers.get('retry-after')?.trim();
  if (!raw) return 2;
  const asNum = Number.parseInt(raw, 10);
  if (Number.isFinite(asNum) && asNum > 0) return Math.min(300, asNum);
  const delta = Math.ceil((Date.parse(raw) - Date.now()) / 1000);
  return Number.isFinite(delta) && delta > 0 ? Math.min(300, delta) : 2;
}

const sleepAbortable = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
  });

export class EspressoService {
  private readonly baseUrl: string | undefined;
  private readonly apiKey: string | undefined;
  private readonly httpClient: SafeHttpClient | null;
  private readonly queue: EspressoQueue;
  private readonly singleFlight: SingleFlight<EspressoGenerateOutput>;
  private readonly logger: AppLogger | undefined;
  private lastHealthStatus: EspressoKeyHealthStatus;

  constructor(options: EspressoServiceOptions) {
    this.baseUrl = options.baseUrl?.replace(/\/+$/, '');
    this.apiKey = options.apiKey;
    this.queue = options.queue ?? new EspressoQueue();
    this.singleFlight = options.singleFlight ?? new SingleFlight<EspressoGenerateOutput>();
    this.logger = options.logger;
    this.httpClient = this.baseUrl && this.apiKey
      ? (options.httpClient ?? new SafeHttpClient({ allowedHosts: [new URL(this.baseUrl).hostname], defaultTimeoutMs: ESPRESSO_LIMITS.TIMEOUT_MS, allowHttpLocalhost: options.allowHttpLocalhost ?? false }))
      : null;
    this.lastHealthStatus = this.httpClient ? 'ok' : 'unconfigured';
  }

  get isConfigured(): boolean { return Boolean(this.baseUrl && this.apiKey && this.httpClient); }
  get queueDepth(): number { return this.queue.depth; }
  get lastKeyHealthStatus(): EspressoKeyHealthStatus { return this.lastHealthStatus; }

  async checkKeyHealth(timeoutMs = 10_000): Promise<EspressoKeyHealthResult> {
    const checkedAt = new Date().toISOString();
    if (!this.baseUrl || !this.apiKey || !this.httpClient) {
      this.lastHealthStatus = 'unconfigured';
      return { status: 'unconfigured', checkedAt, detail: 'Espresso credentials not configured.' };
    }
    try {
      const res = await this.httpClient.fetchJson<Record<string, unknown>>(`${this.baseUrl}/models`, {
        method: 'GET', headers: { Authorization: `Bearer ${this.apiKey}`, Accept: 'application/json' }, timeoutMs,
      });
      if (res.ok) { this.lastHealthStatus = 'ok'; return { status: 'ok', checkedAt }; }
      const expired = res.status === 401 || res.status === 403;
      this.lastHealthStatus = expired ? 'expired' : 'error';
      return { status: this.lastHealthStatus, checkedAt, detail: `${expired ? 'Key rejected' : 'Models probe returned'} with HTTP ${String(res.status)}.` };
    } catch (err) {
      this.lastHealthStatus = 'error';
      this.logger?.warn?.({ err }, 'Espresso key health check failed');
      return { status: 'error', checkedAt, detail: 'Unable to reach Espresso models endpoint.' };
    }
  }

  async generate(input: EspressoGenerateInput): Promise<EspressoGenerateOutput> {
    if (!this.baseUrl || !this.apiKey || !this.httpClient) {
      throw serviceUnavailableError('F13 Espresso API is not configured on this server.', 'espresso_unconfigured');
    }

    const rawPrompt = (input.prompt ?? '').trim();
    if (!rawPrompt) throw badRequestError('A text prompt is required.', 'invalid_request');
    if (rawPrompt.length > ESPRESSO_LIMITS.MAX_TEXT_CHARS) {
      throw badRequestError(`Espresso prompt exceeds ${String(ESPRESSO_LIMITS.MAX_TEXT_CHARS)} character limit.`, 'invalid_request');
    }

    const effectiveLabels = input.labels ?? false;
    const effectivePhoto = input.photo ?? false;
    const prompt = applyTactileOutlinePromptStyle(rawPrompt, { labels: effectiveLabels });
    if (Buffer.byteLength(prompt, 'utf8') + 256 > ESPRESSO_LIMITS.MAX_BODY_BYTES) {
      throw payloadTooLargeError('Espresso request JSON body exceeds 8 MB limit.', 'request_too_large');
    }

    const dedupKey = createHash('sha256')
      .update(`espresso-v1\0${prompt}\0${String(effectiveLabels)}\0${input.language ?? ''}\0${String(effectivePhoto)}`)
      .digest('hex');
    const httpClient = this.httpClient;
    const endpoint = `${this.baseUrl}/chat/completions`;
    const headers = { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' };

    return this.singleFlight.run(
      dedupKey,
      (sharedSignal) =>
        this.queue.enqueue(async () => {
          const send = (attemptPrompt: string) => {
            const body = JSON.stringify({
              model: ESPRESSO_LIMITS.MODEL,
              messages: [{ role: 'user', content: attemptPrompt }],
              ...(effectiveLabels ? { labels: true, ...(input.language !== undefined ? { language: input.language } : {}) } : {}),
              ...(effectivePhoto ? { photo: true } : {}),
            });
            if (Buffer.byteLength(body, 'utf8') > ESPRESSO_LIMITS.MAX_BODY_BYTES) {
              throw payloadTooLargeError('Espresso request JSON body exceeds 8 MB limit.', 'request_too_large');
            }
            return httpClient.fetchJson<EspressoApiBody>(endpoint, { method: 'POST', headers, body, timeoutMs: ESPRESSO_LIMITS.TIMEOUT_MS, signal: sharedSignal });
          };

          const startedAtMs = Date.now();
          let response = await send(prompt);
          if (!response.ok && (response.status === 502 || response.status === 504) && !sharedSignal.aborted) {
            this.logger?.warn?.({ status: response.status, upstreamCode: response.data?.error?.code ?? 'espresso_error' }, 'Espresso transient 502/504; retrying once with simplified tactile prompt');
            await sleepAbortable(800, sharedSignal);
            if (!sharedSignal.aborted) response = await send(buildSimplifiedRetryPrompt(rawPrompt));
          }

          const durationMs = Date.now() - startedAtMs;
          if (!response.ok) this.throwUpstreamError(response.status, response.headers, response.data?.error);

          const completion = response.data;
          const primarySvg = completion?.choices?.at(0)?.message?.content ?? completion?.generated_image?.svg ?? '';
          if (typeof primarySvg !== 'string' || !primarySvg.trim()) {
            throw upstreamError(502, 'espresso_empty_svg', 'Espresso response did not include an SVG payload.');
          }

          let photoBytes: Uint8Array | null = null;
          let photoWidth: number | undefined;
          let photoHeight: number | undefined;
          const img = completion?.generated_image?.image;
          if (img?.b64_json) {
            const decoded = decodeBase64ToBytes(img.b64_json);
            if (decoded && detectImageMagicBytes(decoded) === 'image/png') {
              photoBytes = decoded;
              if (typeof img.width === 'number' && Number.isInteger(img.width) && img.width > 0) photoWidth = img.width;
              if (typeof img.height === 'number' && Number.isInteger(img.height) && img.height > 0) photoHeight = img.height;
            } else {
              this.logger?.warn?.({}, 'Discarded invalid generated_image PNG payload from Espresso');
            }
          }

          this.lastHealthStatus = 'ok';
          return {
            rawSvg: primarySvg, photoBytes,
            ...(photoWidth !== undefined ? { photoWidth } : {}),
            ...(photoHeight !== undefined ? { photoHeight } : {}),
            model: completion?.model ?? ESPRESSO_LIMITS.MODEL, durationMs,
          };
        }, sharedSignal),
      input.signal
    );
  }

  private throwUpstreamError(status: number, headers: Headers, err?: EspressoApiBody['error']): never {
    const code = err?.code ?? 'espresso_error';
    this.logger?.warn?.({ status, upstreamCode: code, upstreamMsg: err?.message ?? `HTTP ${String(status)}` }, 'Espresso upstream rejected request');
    if (status === 429) {
      const retry = parseRetryAfterSeconds(headers);
      this.queue.backoffUntil(retry);
      throw rateLimitError('The vector generator is currently busy. Please retry shortly.', retry, 'rate_limit_exceeded');
    }
    if (status === 422) throw unprocessableEntityError('The request could not be converted into a drawable vector picture.', code === 'unsupported_request' ? 'unsupported_request' : 'espresso_unprocessable');
    if (status === 401 || status === 403) { this.lastHealthStatus = 'expired'; throw unauthorizedError('Espresso API key is invalid or expired.', 'invalid_api_key'); }
    if (status === 413) throw payloadTooLargeError('Espresso request payload exceeded upstream size limit.', 'request_too_large');
    if (status === 400 || status === 404 || status === 415) throw badRequestError('Vector generation request could not be processed.', 'espresso_bad_request');
    throw new AppError({
      status: status === 504 ? 504 : 502,
      code: status === 504 ? 'espresso_timeout' : 'espresso_upstream_error',
      detail: status === 504 ? 'Vector generation timed out.' : 'Vector generator returned an upstream error.',
      exposeDetail: false,
    });
  }
}
