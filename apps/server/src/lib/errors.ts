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

export function clampErrorStatus(
  rawStatus: unknown,
  fallback: ContentfulStatusCode = 500
): ContentfulStatusCode {
  if (
    typeof rawStatus === 'number' &&
    Number.isInteger(rawStatus) &&
    rawStatus >= 400 &&
    rawStatus <= 599
  ) {
    return rawStatus as ContentfulStatusCode;
  }
  return fallback;
}

function defaultTitleForStatus(status: number): string {
  return DEFAULT_TITLES.get(status) ?? (status >= 500 ? 'Internal Server Error' : 'Request Error');
}

export class AppError extends Error {
  readonly status: ContentfulStatusCode;
  readonly code: string;
  readonly title: string;
  readonly retryAfterSeconds: number | undefined;
  readonly exposeDetail: boolean;

  constructor(options: AppErrorOptions) {
    super(options.detail, options.cause !== undefined ? { cause: options.cause } : undefined);
    const clampedStatus = clampErrorStatus(options.status, 500);
    this.name = 'AppError';
    this.status = clampedStatus;
    this.code = options.code;
    this.title = options.title ?? defaultTitleForStatus(clampedStatus);
    this.retryAfterSeconds = options.retryAfterSeconds;
    this.exposeDetail = options.exposeDetail ?? clampedStatus < 500;
  }

  toProblemDetails(
    instance?: string,
    isProd = process.env['NODE_ENV'] === 'production'
  ): ProblemDetails {
    let safeDetail: string;
    if (this.exposeDetail || !isProd) {
      safeDetail = this.message;
    } else {
      safeDetail = defaultTitleForStatus(this.status);
    }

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

export function toProblemDetails(
  err: unknown,
  options: { instance?: string; isProd?: boolean; fallbackStatus?: ContentfulStatusCode } = {}
): ProblemDetails {
  const isProd = options.isProd ?? process.env['NODE_ENV'] === 'production';

  if (err instanceof AppError) {
    return err.toProblemDetails(options.instance, isProd);
  }

  const rawStatus =
    typeof err === 'object' && err !== null && 'status' in err
      ? (err as { status?: unknown }).status
      : undefined;
  const status = clampErrorStatus(rawStatus, options.fallbackStatus ?? 500);

  let code: string;
  if (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    typeof (err as { code?: unknown }).code === 'string' &&
    /^[a-z0-9_-]{2,64}$/i.test((err as { code: string }).code)
  ) {
    code = (err as { code: string }).code;
  } else if (status >= 500) {
    code = 'internal_error';
  } else {
    code = 'request_error';
  }

  let detail: string;
  if (status >= 500) {
    detail = 'An unexpected server error occurred.';
  } else if (err instanceof Error && err.message.trim().length > 0) {
    detail = err.message;
  } else {
    detail = 'Request could not be processed.';
  }

  const problem: ProblemDetails = {
    type: `https://fingertip.app/problems/${code}`,
    title: defaultTitleForStatus(status),
    status,
    detail,
    code,
  };
  if (options.instance !== undefined) {
    problem.instance = options.instance;
  }
  return problem;
}

export function badRequestError(detail: string, code = 'invalid_request'): AppError {
  return new AppError({ status: 400, code, detail });
}

export function unauthorizedError(detail: string, code = 'unauthorized'): AppError {
  return new AppError({ status: 401, code, detail });
}

export function forbiddenError(detail: string, code = 'forbidden'): AppError {
  return new AppError({ status: 403, code, detail });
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
    status: clampErrorStatus(status, 502),
    code,
    detail,
    retryAfterSeconds,
    exposeDetail: true,
  });
}

export function serviceUnavailableError(detail: string, code = 'service_unavailable'): AppError {
  return new AppError({ status: 503, code, detail, exposeDetail: true });
}
