import type { Context, MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { problemResponse } from '../app.js';

export function boundedBodyLimit(maxSize: number, detail: string): MiddlewareHandler {
  return bodyLimit({
    maxSize,
    onError: (c) =>
      problemResponse(c, {
        type: 'https://fingertip.app/problems/payload-too-large',
        title: 'Payload Too Large',
        status: 413,
        detail,
        instance: c.req.path,
        code: 'payload_too_large',
      }),
  });
}

export function requireJudgeUnlock(
  isJudgeAuthorized: ((c: Context) => boolean) | undefined,
  detail: string
): MiddlewareHandler {
  return async (c, next) => {
    if (isJudgeAuthorized && !isJudgeAuthorized(c)) {
      return problemResponse(c, {
        type: 'https://fingertip.app/problems/judge-unlock-required',
        title: 'Judge unlock required',
        status: 401,
        detail,
        instance: c.req.path,
        code: 'judge_unlock_required',
      });
    }
    await next();
    return undefined;
  };
}

export function zodProblemHook(options: {
  readonly title: string;
  readonly detail: string;
  readonly type?: string;
  readonly code?: string;
}) {
  const type = options.type ?? 'https://fingertip.app/problems/validation-error';
  const code = options.code ?? 'validation_error';
  return (result: { readonly success: boolean }, c: Context): Response | undefined => {
    if (!result.success) {
      return problemResponse(c, {
        type,
        title: options.title,
        status: 400,
        detail: options.detail,
        instance: c.req.path,
        code,
      });
    }
    return undefined;
  };
}
