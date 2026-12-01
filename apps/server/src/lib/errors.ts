import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { ProblemDetails } from '@fingertip/shared';

export interface AppErrorOptions {
  readonly status: number;
  readonly code: string;
  readonly title?: string;
  readonly detail: string;
  readonly retryAfterSeconds?: number;
  readonly exposeDetail?: boolean;
  readonly cause?: unknown;
}

const DEFAULT_TITLES = new Map<number, string>([
  [400, 'Bad Request'], [401, 'Unauthorized'], [403, 'Forbidden'], [404, 'Not Found'],
  [413, 'Payload Too Large'], [415, 'Unsupported Media Type'], [422, 'Unprocessable Entity'],
  [429, 'Too Many Requests'], [500, 'Internal Server Error'], [502, 'Bad Gateway'],
  [503, 'Service Unavailable'], [504, 'Gateway Timeout'],
]);
const CODE_RE = /^[a-z0-9_-]{2,64}$/i;

export function clampErrorStatus(rawStatus: unknown, fallback: ContentfulStatusCode = 500): ContentfulStatusCode {
  return typeof rawStatus === 'number' && Number.isInteger(rawStatus) && rawStatus >= 400 && rawStatus <= 599
    ? (rawStatus as ContentfulStatusCode)
    : fallback;
}

const defaultTitle = (status: number): string =>
  DEFAULT_TITLES.get(status) ?? (status >= 500 ? 'Internal Server Error' : 'Request Error');

export class AppError extends Error {
  readonly status: ContentfulStatusCode;
  readonly code: string;
  readonly title: string;
  readonly retryAfterSeconds: number | undefined;
  readonly exposeDetail: boolean;

  constructor(options: AppErrorOptions) {
    super(options.detail, options.cause !== undefined ? { cause: options.cause } : undefined);
    const status = clampErrorStatus(options.status, 500);
    this.name = 'AppError';
    this.status = status;
    this.code = options.code;
    this.title = options.title ?? defaultTitle(status);
    this.retryAfterSeconds = options.retryAfterSeconds;
    this.exposeDetail = options.exposeDetail ?? status < 500;
  }

  toProblemDetails(instance?: string, isProd = process.env['NODE_ENV'] === 'production'): ProblemDetails {
    return {
      type: `https://fingertip.app/problems/${this.code}`,
      title: this.title,
      status: this.status,
      detail: this.exposeDetail || !isProd ? this.message : defaultTitle(this.status),
      code: this.code,
      ...(instance !== undefined ? { instance } : {}),
      ...(this.retryAfterSeconds !== undefined ? { retryAfterSeconds: Math.max(1, Math.ceil(this.retryAfterSeconds)) } : {}),
    };
  }
}

export function toProblemDetails(
  err: unknown,
  options: { instance?: string; isProd?: boolean; fallbackStatus?: ContentfulStatusCode } = {}
): ProblemDetails {
  const isProd = options.isProd ?? process.env['NODE_ENV'] === 'production';
  if (err instanceof AppError) return err.toProblemDetails(options.instance, isProd);

  const errObj = typeof err === 'object' && err !== null ? (err as { status?: unknown; code?: unknown }) : null;
  const status = clampErrorStatus(errObj?.status, options.fallbackStatus ?? 500);
  const code = typeof errObj?.code === 'string' && CODE_RE.test(errObj.code) ? errObj.code : status >= 500 ? 'internal_error' : 'request_error';
  const detail = status >= 500
    ? 'An unexpected server error occurred.'
    : err instanceof Error && err.message.trim() ? err.message : 'Request could not be processed.';

  return {
    type: `https://fingertip.app/problems/${code}`,
    title: defaultTitle(status),
    status,
    detail,
    code,
    ...(options.instance !== undefined ? { instance: options.instance } : {}),
  };
}

export const badRequestError = (detail: string, code = 'invalid_request'): AppError => new AppError({ status: 400, code, detail });
export const unauthorizedError = (detail: string, code = 'unauthorized'): AppError => new AppError({ status: 401, code, detail });
export const forbiddenError = (detail: string, code = 'forbidden'): AppError => new AppError({ status: 403, code, detail });
export const payloadTooLargeError = (detail: string, code = 'request_too_large'): AppError => new AppError({ status: 413, code, detail });
export const unprocessableEntityError = (detail: string, code = 'unsupported_request'): AppError => new AppError({ status: 422, code, detail });
export const rateLimitError = (detail: string, retryAfterSeconds: number, code = 'rate_limit_exceeded'): AppError =>
  new AppError({ status: 429, code, detail, retryAfterSeconds: Math.max(1, Math.ceil(retryAfterSeconds)) });
export const upstreamError = (status: number, code: string, detail: string, retryAfterSeconds?: number): AppError =>
  new AppError({ status: clampErrorStatus(status, 502), code, detail, retryAfterSeconds, exposeDetail: true });
export const serviceUnavailableError = (detail: string, code = 'service_unavailable'): AppError =>
  new AppError({ status: 503, code, detail, exposeDetail: true });
