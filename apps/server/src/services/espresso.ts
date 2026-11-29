import { createHash } from 'node:crypto';
import {
  ESPRESSO_LIMITS,
  decodeBase64ToBytes,
  detectImageMagicBytes,
  type DetectedImageMime,
  type EspressoLanguage,
} from '@fingertip/shared';
import {
  AppError,
  badRequestError,
  payloadTooLargeError,
  rateLimitError,
  serviceUnavailableError,
  unauthorizedError,
  unprocessableEntityError,
  upstreamError,
} from '../lib/errors.js';
import { EspressoQueue } from '../lib/espressoQueue.js';
import { SafeHttpClient } from '../lib/httpClient.js';
import type { AppLogger } from '../lib/logger.js';
import { SingleFlight } from '../lib/singleFlight.js';

export type EspressoStyleMode = 'default' | 'floorplan';

export interface EspressoReferenceImage {
  readonly bytes: Uint8Array;
  readonly mimeType?: DetectedImageMime;
}

export interface EspressoGenerateInput {
  readonly prompt?: string;
  readonly labels?: boolean;
  readonly language?: EspressoLanguage;
  readonly photo?: boolean;
  readonly styleMode?: EspressoStyleMode;
  readonly referenceImage?: EspressoReferenceImage;
  readonly signal?: AbortSignal;
}

export interface EspressoGenerateOutput {
  readonly rawSvg: string;
  readonly photoBytes: Uint8Array | null;
  readonly photoWidth?: number;
  readonly photoHeight?: number;
  readonly model: string;
  readonly durationMs: number;
  readonly hasReferenceImage: boolean;
}

export type EspressoKeyHealthStatus = 'ok' | 'unconfigured' | 'expired' | 'error';

export interface EspressoKeyHealthResult {
  readonly status: EspressoKeyHealthStatus;
  readonly checkedAt: string;
  readonly detail?: string;
}

export interface EspressoServiceOptions {
  readonly baseUrl: string | undefined;
  readonly apiKey: string | undefined;
  readonly httpClient?: SafeHttpClient;
  readonly queue?: EspressoQueue;
  readonly singleFlight?: SingleFlight<EspressoGenerateOutput>;
  readonly logger?: AppLogger;
  readonly allowHttpLocalhost?: boolean;
}

interface EspressoErrorBody {
  readonly error?: {
    readonly message?: string;
    readonly type?: string;
    readonly param?: string | null;
    readonly code?: string;
  };
}

interface EspressoCompletionBody {
  readonly model?: string;
  readonly choices?: ReadonlyArray<{
    readonly message?: {
      readonly content?: string | null;
    };
  }>;
  readonly generated_image?: {
    readonly svg?: string;
    readonly image?: {
      readonly format?: string;
      readonly width?: number;
      readonly height?: number;
      readonly b64_json?: string;
    };
  };
}

const TACTILE_SILHOUETTE_DIRECTIVE =
  'tall upright 9:16 vertical portrait raised-line tactile illustration standing vertically top-to-bottom filling the tall frame on pure white background, bold unbroken thick black outer outline contour with 4 to 7 crisp thinner black interior structural lines, uncluttered framing, no text labels, no arrows, no shading';

const TACTILE_LABELED_OUTLINE_DIRECTIVE =
  'tall upright 9:16 vertical portrait raised-line tactile illustration standing vertically top-to-bottom filling the tall frame on pure white background, bold unbroken thick black outer outline contour with 4 to 7 crisp thinner black interior structural lines, uncluttered framing, no shading';

const TACTILE_REFERENCE_DETAIL_DIRECTIVE =
  'clean raised-line tactile black-and-white vector drawing on pure white background preserving the reference photo proportions and recognizable features, bold thick black outer contour and crisp thinner black interior detail lines, no text labels, no shading';

const TACTILE_REFERENCE_LABELED_DIRECTIVE =
  'clean raised-line tactile black-and-white vector drawing on pure white background preserving the reference photo proportions and recognizable features, bold thick black outer contour and crisp thinner black interior detail lines, no shading';

export const TACTILE_FLOORPLAN_DIRECTIVE =
  'clean top-down 2D architectural raised-line floor plan on pure white background, bold thick black exterior building perimeter walls, crisp thinner black interior room walls, corridors, doorways, stairs, elevators, and exits matching the reference photo, no text labels, no numbers, no shading';

const ALREADY_TACTILE_STYLE_RE =
  /raised-line tactile|thick black outer (?:outline|silhouette) contour|architectural raised-line floor plan/i;

const ZERO_LABELS_GUARD_TAIL = 'no text labels, no numbers, no shading';

const LABEL_WORD_RE = /\b(?:labelled|labeled|with labels)\b/gi;

const TRANSIENT_RETRY_DELAY_MS = 800;

function buildSimplifiedRetryPrompt(
  rawPrompt: string,
  styleMode: EspressoStyleMode,
  hasReferenceImage: boolean
): string {
  const base = rawPrompt
    .split(
      /,\s*(?:clean raised-line tactile|clean top-down 2D architectural|tall upright|bold unbroken|crisp top-down 2D architectural)/i
    )
    .at(0)
    ?.replace(LABEL_WORD_RE, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (styleMode === 'floorplan') {
    const subject = base && base.length >= 3 ? base.slice(0, 140) : '2D building floor plan';
    return `${subject}, clean black line architectural floor plan on white background, no text`;
  }
  if (hasReferenceImage) {
    const subject = base && base.length >= 3 ? base.slice(0, 140) : 'the photographed subject';
    return `${subject}, clean black line drawing on white background, no text`;
  }
  const subject = base && base.length >= 3 ? base.slice(0, 140) : 'a simple outline drawing';
  return `${subject}, clean black raised-line outline illustration on white background, no text`;
}

function resolveTactileDirective(
  isReference: boolean,
  wantsLabels: boolean,
  styleMode: EspressoStyleMode
): string {
  if (styleMode === 'floorplan') {
    return TACTILE_FLOORPLAN_DIRECTIVE;
  }
  if (isReference) {
    return wantsLabels ? TACTILE_REFERENCE_LABELED_DIRECTIVE : TACTILE_REFERENCE_DETAIL_DIRECTIVE;
  }
  return wantsLabels ? TACTILE_LABELED_OUTLINE_DIRECTIVE : TACTILE_SILHOUETTE_DIRECTIVE;
}

export function applyTactileOutlinePromptStyle(
  rawPrompt: string,
  options: {
    readonly labels?: boolean;
    readonly hasReferenceImage?: boolean;
    readonly styleMode?: EspressoStyleMode;
  } = {}
): string {
  const trimmed = rawPrompt.trim();
  const styleMode: EspressoStyleMode = options.styleMode ?? 'default';
  const wantsLabels = styleMode === 'floorplan' ? false : options.labels === true;
  const isReference = options.hasReferenceImage === true;
  const directive = resolveTactileDirective(isReference, wantsLabels, styleMode);

  if (trimmed.length === 0) {
    return isReference || styleMode === 'floorplan'
      ? directive.slice(0, ESPRESSO_LIMITS.MAX_TEXT_CHARS)
      : '';
  }

  const cleanedBase = wantsLabels
    ? trimmed
    : trimmed
        .replace(LABEL_WORD_RE, '')
        .split(',')
        .map((part) => part.replace(/\s+/g, ' ').trim())
        .filter((part) => part.length > 0)
        .join(', ') || trimmed;

  if (ALREADY_TACTILE_STYLE_RE.test(cleanedBase)) {
    if (wantsLabels || /zero text labels/i.test(cleanedBase)) {
      return cleanedBase.slice(0, ESPRESSO_LIMITS.MAX_TEXT_CHARS);
    }
    const maxAlreadyLen = Math.max(16, ESPRESSO_LIMITS.MAX_TEXT_CHARS - ZERO_LABELS_GUARD_TAIL.length - 2);
    return `${cleanedBase.slice(0, maxAlreadyLen)}, ${ZERO_LABELS_GUARD_TAIL}`.slice(
      0,
      ESPRESSO_LIMITS.MAX_TEXT_CHARS
    );
  }

  const maxBaseLen = Math.max(16, ESPRESSO_LIMITS.MAX_TEXT_CHARS - directive.length - 2);
  return `${cleanedBase.slice(0, maxBaseLen)}, ${directive}`.slice(0, ESPRESSO_LIMITS.MAX_TEXT_CHARS);
}

function parseRetryAfterSeconds(headers: Headers): number {
  const raw = headers.get('retry-after')?.trim();
  if (!raw) {
    return 2;
  }
  const asNumber = Number.parseInt(raw, 10);
  if (Number.isFinite(asNumber) && asNumber > 0) {
    return Math.min(300, asNumber);
  }
  const parsedDate = Date.parse(raw);
  if (Number.isFinite(parsedDate)) {
    const deltaSeconds = Math.ceil((parsedDate - Date.now()) / 1000);
    if (deltaSeconds > 0) {
      return Math.min(300, deltaSeconds);
    }
  }
  return 2;
}

function computeRequestDigest(
  prompt: string,
  labels: boolean,
  language: EspressoLanguage | undefined,
  photo: boolean,
  styleMode: EspressoStyleMode,
  refBytes: Uint8Array | undefined
): string {
  const hasher = createHash('sha256');
  hasher.update('espresso-v1\0');
  hasher.update(prompt);
  hasher.update('\0');
  hasher.update(String(labels));
  hasher.update('\0');
  hasher.update(language ?? '');
  hasher.update('\0');
  hasher.update(String(photo));
  hasher.update('\0');
  hasher.update(styleMode);
  hasher.update('\0');
  if (refBytes) {
    hasher.update(refBytes);
  }
  return hasher.digest('hex');
}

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

    if (this.baseUrl && this.apiKey) {
      const parsed = new URL(this.baseUrl);
      this.httpClient =
        options.httpClient ??
        new SafeHttpClient({
          allowedHosts: [parsed.hostname],
          defaultTimeoutMs: ESPRESSO_LIMITS.TIMEOUT_MS,
          allowHttpLocalhost: options.allowHttpLocalhost ?? false,
        });
      this.lastHealthStatus = 'ok';
    } else {
      this.httpClient = null;
      this.lastHealthStatus = 'unconfigured';
    }
  }

  get isConfigured(): boolean {
    return Boolean(this.baseUrl && this.apiKey && this.httpClient);
  }

  get queueDepth(): number {
    return this.queue.depth;
  }

  get lastKeyHealthStatus(): EspressoKeyHealthStatus {
    return this.lastHealthStatus;
  }

  async checkKeyHealth(timeoutMs = 10_000): Promise<EspressoKeyHealthResult> {
    const checkedAt = new Date().toISOString();
    if (!this.baseUrl || !this.apiKey || !this.httpClient) {
      this.lastHealthStatus = 'unconfigured';
      return { status: 'unconfigured', checkedAt, detail: 'Espresso credentials not configured.' };
    }

    try {
      const res = await this.httpClient.fetchJson<Record<string, unknown>>(
        `${this.baseUrl}/models`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            Accept: 'application/json',
          },
          timeoutMs,
        }
      );

      if (res.ok) {
        this.lastHealthStatus = 'ok';
        return { status: 'ok', checkedAt };
      }
      if (res.status === 401 || res.status === 403) {
        this.lastHealthStatus = 'expired';
        return {
          status: 'expired',
          checkedAt,
          detail: `Key rejected with HTTP ${String(res.status)}.`,
        };
      }
      this.lastHealthStatus = 'error';
      return {
        status: 'error',
        checkedAt,
        detail: `Models probe returned HTTP ${String(res.status)}.`,
      };
    } catch (err) {
      this.lastHealthStatus = 'error';
      this.logger?.warn?.({ err }, 'Espresso key health check failed');
      return { status: 'error', checkedAt, detail: 'Unable to reach Espresso models endpoint.' };
    }
  }

  async generate(input: EspressoGenerateInput): Promise<EspressoGenerateOutput> {
    if (!this.baseUrl || !this.apiKey || !this.httpClient) {
      throw serviceUnavailableError(
        'F13 Espresso API is not configured on this server.',
        'espresso_unconfigured'
      );
    }

    const rawPrompt = (input.prompt ?? '').trim();
    const refImage = input.referenceImage;

    if (!refImage && rawPrompt.length === 0) {
      throw badRequestError('A text prompt or reference image is required.', 'invalid_request');
    }
    if (rawPrompt.length > ESPRESSO_LIMITS.MAX_TEXT_CHARS) {
      throw badRequestError(
        `Espresso prompt exceeds ${String(ESPRESSO_LIMITS.MAX_TEXT_CHARS)} character limit.`,
        'invalid_request'
      );
    }

    // Blind-first tactile defaults: zero text labels & zero aligned photo unless caller opts in
    const hasReferenceImage = Boolean(refImage);
    const styleMode: EspressoStyleMode = input.styleMode ?? 'default';
    const effectiveLabels = styleMode === 'floorplan' ? false : (input.labels ?? false);
    const effectivePhoto = input.photo ?? false;
    const prompt =
      rawPrompt.length > 0 || hasReferenceImage || styleMode === 'floorplan'
        ? applyTactileOutlinePromptStyle(rawPrompt, {
            labels: effectiveLabels,
            hasReferenceImage,
            styleMode,
          })
        : '';

    let detectedMime: ReturnType<typeof detectImageMagicBytes> = null;
    if (refImage) {
      detectedMime = detectImageMagicBytes(refImage.bytes);
      if (!detectedMime) {
        throw badRequestError(
          'Reference image must be valid PNG, JPEG, or WebP bytes within 5 MB.',
          'invalid_reference_image'
        );
      }
    }

    // Algebraic size check + SHA-256 dedup key BEFORE allocating ~14 MB base64/JSON strings
    const estimatedBase64Bytes = refImage ? Math.ceil(refImage.bytes.byteLength / 3) * 4 + 64 : 0;
    const estimatedBodyBytes = Buffer.byteLength(prompt, 'utf8') + estimatedBase64Bytes + 256;
    if (estimatedBodyBytes > ESPRESSO_LIMITS.MAX_BODY_BYTES) {
      throw payloadTooLargeError(
        'Espresso request JSON body exceeds 8 MB limit.',
        'request_too_large'
      );
    }

    const dedupKey = computeRequestDigest(
      prompt,
      effectiveLabels,
      input.language,
      effectivePhoto,
      styleMode,
      refImage?.bytes
    );

    const httpClient = this.httpClient;
    const endpoint = `${this.baseUrl}/chat/completions`;
    const authHeader = `Bearer ${this.apiKey}`;

    return this.singleFlight.run(
      dedupKey,
      (sharedSignal) =>
        this.queue.enqueue(async () => {
          const refDataUrl =
            refImage && detectedMime
              ? `data:${detectedMime};base64,${Buffer.from(
                  refImage.bytes.buffer,
                  refImage.bytes.byteOffset,
                  refImage.bytes.byteLength
                ).toString('base64')}`
              : null;

          const buildBodyJson = (attemptPrompt: string): string => {
            let userContent:
              | string
              | Array<
                  | { readonly type: 'text'; readonly text: string }
                  | { readonly type: 'image_url'; readonly image_url: { readonly url: string } }
                >;

            if (refDataUrl) {
              const parts: Array<
                | { readonly type: 'text'; readonly text: string }
                | { readonly type: 'image_url'; readonly image_url: { readonly url: string } }
              > = [];
              if (attemptPrompt.length > 0) {
                parts.push({ type: 'text', text: attemptPrompt });
              }
              parts.push({ type: 'image_url', image_url: { url: refDataUrl } });
              userContent = parts;
            } else {
              userContent = attemptPrompt;
            }

            // Omit default false flags (labels/photo/language) so Espresso receives minimal canonical payloads.
            const requestPayload: Record<string, unknown> = {
              model: ESPRESSO_LIMITS.MODEL,
              messages: [{ role: 'user', content: userContent }],
            };
            if (effectiveLabels) {
              requestPayload['labels'] = true;
              if (input.language !== undefined) {
                requestPayload['language'] = input.language;
              }
            }
            if (effectivePhoto) {
              requestPayload['photo'] = true;
            }

            const serialized = JSON.stringify(requestPayload);
            if (Buffer.byteLength(serialized, 'utf8') > ESPRESSO_LIMITS.MAX_BODY_BYTES) {
              throw payloadTooLargeError(
                'Espresso request JSON body exceeds 8 MB limit.',
                'request_too_large'
              );
            }
            return serialized;
          };

          const sendAttempt = (attemptPrompt: string) =>
            httpClient.fetchJson<EspressoCompletionBody & EspressoErrorBody>(endpoint, {
              method: 'POST',
              headers: {
                Authorization: authHeader,
                'Content-Type': 'application/json',
                Accept: 'application/json',
              },
              body: buildBodyJson(attemptPrompt),
              timeoutMs: ESPRESSO_LIMITS.TIMEOUT_MS,
              signal: sharedSignal,
            });

          const startedAtMs = Date.now();
          let response = await sendAttempt(prompt);

          // Per F13 Espresso API spec: 502 generation_failed / 504 timeout are transient and safe to retry once.
          if (!response.ok && (response.status === 502 || response.status === 504) && !sharedSignal.aborted) {
            const firstErr = response.data?.error;
            this.logger?.warn?.(
              {
                status: response.status,
                upstreamCode: firstErr?.code ?? 'espresso_error',
                upstreamMsg: firstErr?.message ?? `HTTP ${String(response.status)}`,
              },
              'Espresso transient 502/504; retrying once with simplified tactile prompt'
            );
            await new Promise<void>((resolve) => {
              const timer = setTimeout(resolve, TRANSIENT_RETRY_DELAY_MS);
              sharedSignal.addEventListener(
                'abort',
                () => {
                  clearTimeout(timer);
                  resolve();
                },
                { once: true }
              );
            });
            if (!sharedSignal.aborted) {
              const retryPrompt = buildSimplifiedRetryPrompt(rawPrompt, styleMode, hasReferenceImage);
              response = await sendAttempt(retryPrompt);
            }
          }

          const durationMs = Date.now() - startedAtMs;

          if (!response.ok) {
            const upstreamErr = response.data?.error;
            const upstreamCode = upstreamErr?.code ?? 'espresso_error';
            const upstreamMsg =
              upstreamErr?.message ?? `Espresso returned HTTP ${String(response.status)}.`;

            this.logger?.warn?.(
              { status: response.status, upstreamCode, upstreamMsg },
              'Espresso upstream rejected request'
            );

            if (response.status === 429) {
              const retryAfterSeconds = parseRetryAfterSeconds(response.headers);
              this.queue.backoffUntil(retryAfterSeconds);
              throw rateLimitError(
                'The vector generator is currently busy. Please retry shortly.',
                retryAfterSeconds,
                'rate_limit_exceeded'
              );
            }
            if (response.status === 422) {
              throw unprocessableEntityError(
                'The request could not be converted into a drawable vector picture.',
                upstreamCode === 'unsupported_request'
                  ? 'unsupported_request'
                  : 'espresso_unprocessable'
              );
            }
            if (response.status === 401 || response.status === 403) {
              this.lastHealthStatus = 'expired';
              throw unauthorizedError(
                'Espresso API key is invalid or expired.',
                'invalid_api_key'
              );
            }
            if (response.status === 413) {
              throw payloadTooLargeError(
                'Espresso request payload exceeded upstream size limit.',
                'request_too_large'
              );
            }
            if (response.status === 400 || response.status === 404 || response.status === 415) {
              throw badRequestError(
                'Vector generation request could not be processed.',
                'espresso_bad_request'
              );
            }
            throw new AppError({
              status: response.status === 504 ? 504 : 502,
              code: response.status === 504 ? 'espresso_timeout' : 'espresso_upstream_error',
              detail:
                response.status === 504
                  ? 'Vector generation timed out.'
                  : 'Vector generator returned an upstream error.',
              exposeDetail: false,
            });
          }

          const completion = response.data;
          const primarySvg =
            completion?.choices?.at(0)?.message?.content ?? completion?.generated_image?.svg ?? '';
          if (typeof primarySvg !== 'string' || primarySvg.trim().length === 0) {
            throw upstreamError(
              502,
              'espresso_empty_svg',
              'Espresso response did not include an SVG payload.'
            );
          }

          let photoBytes: Uint8Array | null = null;
          let photoWidth: number | undefined;
          let photoHeight: number | undefined;

          const genImg = completion?.generated_image?.image;
          if (genImg?.b64_json) {
            const decoded = decodeBase64ToBytes(genImg.b64_json);
            if (decoded && detectImageMagicBytes(decoded) === 'image/png') {
              photoBytes = decoded;
              if (
                typeof genImg.width === 'number' &&
                Number.isInteger(genImg.width) &&
                genImg.width > 0
              ) {
                photoWidth = genImg.width;
              }
              if (
                typeof genImg.height === 'number' &&
                Number.isInteger(genImg.height) &&
                genImg.height > 0
              ) {
                photoHeight = genImg.height;
              }
            } else {
              this.logger?.warn?.({}, 'Discarded invalid generated_image PNG payload from Espresso');
            }
          }

          this.lastHealthStatus = 'ok';

          return {
            rawSvg: primarySvg,
            photoBytes,
            ...(photoWidth !== undefined ? { photoWidth } : {}),
            ...(photoHeight !== undefined ? { photoHeight } : {}),
            model: completion?.model ?? ESPRESSO_LIMITS.MODEL,
            durationMs,
            hasReferenceImage: Boolean(refImage),
          };
        }, sharedSignal),
      input.signal
    );
  }
}
