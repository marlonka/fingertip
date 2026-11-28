import type { Context } from 'hono';
import type { ProblemDetails } from '@fingertip/shared';
import { problemResponse } from '../app.js';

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
  [400, 'Bad Request'],
  [401, 'Unauthorized'],
  [403, 'Forbidden'],
  [404, 'Not Found'],
  [413, 'Payload Too Large'],
  [415, 'Unsupported Media Type'],
  [422, 'Unprocessable Entity'],
  [429, 'Too Many Requests'],
  [500, 'Internal Server Error'],
  [502, 'Bad Gateway'],
  [503, 'Service Unavailable'],
  [504, 'Gateway Timeout'],
]);

function defaultTitleForStatus(status: number): string {
  return DEFAULT_TITLES.get(status) ?? (status >= 500 ? 'Internal Server Error' : 'Request Error');
}

export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  readonly title: string;
  readonly retryAfterSeconds: number | undefined;
  readonly exposeDetail: boolean;

  constructor(options: AppErrorOptions) {
    super(options.detail, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'AppError';
    this.status = options.status;
    this.code = options.code;
    this.title = options.title ?? defaultTitleForStatus(options.status);
    this.retryAfterSeconds = options.retryAfterSeconds;
    this.exposeDetail = options.exposeDetail ?? options.status < 500;
  }

  toProblemDetails(instance?: string, isProd = process.env['NODE_ENV'] === 'production'): ProblemDetails {
    const safeDetail =
      this.exposeDetail || !isProd
        ? this.message
        : defaultTitleForStatus(this.status);

    const problem: ProblemDetails = {
      type: `https://fingertip.app/problems/${this.code}`,
      title: this.title,
      status: this.status,
      detail: safeDetail,
      code: this.code,
    };
    if (instance !== undefined) {
      problem.instance = instance;
    }
    if (this.retryAfterSeconds !== undefined) {
      problem.retryAfterSeconds = Math.max(1, Math.ceil(this.retryAfterSeconds));
    }
    return problem;
  }
}

export function isAppError(err: unknown): err is AppError {
  return err instanceof AppError;
}

export function toProblemDetails(
  err: unknown,
  options: { instance?: string; isProd?: boolean } = {}
): ProblemDetails {
  const isProd = options.isProd ?? process.env['NODE_ENV'] === 'production';

  if (err instanceof AppError) {
    return err.toProblemDetails(options.instance, isProd);
  }

  const rawStatus =
    typeof err === 'object' &&
    err !== null &&
    'status' in err &&
    typeof (err as { status?: unknown }).status === 'number'
      ? (err as { status: number }).status
      : 500;

  const status = Number.isInteger(rawStatus) && rawStatus >= 400 && rawStatus <= 599 ? rawStatus : 500;

  const rawCode =
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    typeof (err as { code?: unknown }).code === 'string' &&
    /^[a-z0-9_-]{2,64}$/i.test((err as { code: string }).code)
      ? (err as { code: string }).code
      : status >= 500
        ? 'internal_error'
        : 'request_error';

  const detail =
    status >= 500
      ? 'An unexpected server error occurred.'
      : err instanceof Error && !isProd
        ? err.message
        : err instanceof Error
          ? err.message
          : 'Request could not be processed.';

  const problem: ProblemDetails = {
    type: `https://fingertip.app/problems/${rawCode}`,
    title: defaultTitleForStatus(status),
    status,
    detail,
    code: rawCode,
  };
  if (options.instance !== undefined) {
    problem.instance = options.instance;
  }
  return problem;
}

export function sendProblem(c: Context, errOrProblem: AppError | ProblemDetails): Response {
  const problem =
    errOrProblem instanceof AppError
      ? errOrProblem.toProblemDetails(c.req.path)
      : errOrProblem;
  return problemResponse(c, problem);
}

export function badRequestError(detail: string, code = 'invalid_request'): AppError {
  return new AppError({ status: 400, code, detail });
}

export function unauthorizedError(detail: string, code = 'unauthorized'): AppError {
  return new AppError({ status: 401, code, detail });
}

export function notFoundError(detail: string, code = 'not_found'): AppError {
  return new AppError({ status: 404, code, detail });
}

export function payloadTooLargeError(detail: string, code = 'request_too_large'): AppError {
  return new AppError({ status: 413, code, detail });
}

export function unprocessableEntityError(detail: string, code = 'unsupported_request'): AppError {
  return new AppError({ status: 422, code, detail });
}

export function rateLimitError(
  detail: string,
  retryAfterSeconds: number,
  code = 'rate_limit_exceeded'
): AppError {
  return new AppError({
    status: 429,
    code,
    detail,
    retryAfterSeconds: Math.max(1, Math.ceil(retryAfterSeconds)),
  });
}

export function upstreamError(
  status: number,
  code: string,
  detail: string,
  retryAfterSeconds?: number
): AppError {
  return new AppError({
    status,
    code,
    detail,
    retryAfterSeconds,
    exposeDetail: true,
  });
}

export function serviceUnavailableError(detail: string, code = 'service_unavailable'): AppError {
  return new AppError({ status: 503, code, detail, exposeDetail: true });
}
