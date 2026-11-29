import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { secureHeaders } from 'hono/secure-headers';
import {
  judgeUnlockRequestSchema,
  type HealthzResponse,
  type JudgeUnlockResponse,
  type ProblemDetails,
  type ReadyzResponse,
} from '@fingertip/shared';
import { clampErrorStatus, toProblemDetails } from './lib/errors.js';

type RouteRegistrar = (app: Hono) => void;

export interface ServerAppDeps {
  readonly nodeEnv?: string;
  readonly allowedOrigins?: readonly string[];
  readonly judgePasscode?: string;
  readonly startedAtMs?: number;
  readonly checkReadiness?: () => ReadyzResponse;
  readonly onErrorLog?: (err: unknown, path: string, status: number) => void;
  readonly registerRateLimiters?: RouteRegistrar;
  readonly registerExploreRoutes?: RouteRegistrar;
  readonly registerVoiceRoutes?: RouteRegistrar;
  readonly registerArtifactRoutes?: RouteRegistrar;
  readonly registerCommonsRoutes?: RouteRegistrar;
  readonly registerOgAndStaticRoutes?: RouteRegistrar;
}

const DEFAULT_ORIGINS: readonly string[] = [
  'http://localhost:3000',
  'http://localhost:5173',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:5173',
  'https://localhost',
  'capacitor://localhost',
];

const JUDGE_COOKIE_NAME = 'ft_judge';
const JUDGE_UNLOCK_MAX_BODY_BYTES = 4 * 1024;
const JUDGE_SESSION_MAX_AGE_SECONDS = 60 * 60 * 12;
// Per-process signing key. Judge cookies carry their own signed deadline, are never derived from
// the passcode, and stop verifying when the process restarts.
const JUDGE_COOKIE_SIGNING_KEY = randomBytes(32);
const JUDGE_COOKIE_TOKEN_PATTERN = /^v2\.(\d{1,12})\.([0-9a-f]{64})$/;
const LOOPBACK_HOSTNAMES: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]']);

function sha256Buffer(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

export function constantTimeEquals(provided: string, expected: string): boolean {
  const a = sha256Buffer(provided);
  const b = sha256Buffer(expected);
  return timingSafeEqual(a, b);
}

function signJudgeSession(expiresAtSeconds: number): string {
  return createHmac('sha256', JUDGE_COOKIE_SIGNING_KEY)
    .update(`fingertip-judge-v2:${String(expiresAtSeconds)}`, 'utf8')
    .digest('hex');
}

function issueJudgeCookieToken(nowMs: number): { token: string; expiresAtSeconds: number } {
  const expiresAtSeconds = Math.floor(nowMs / 1000) + JUDGE_SESSION_MAX_AGE_SECONDS;
  return {
    token: `v2.${String(expiresAtSeconds)}.${signJudgeSession(expiresAtSeconds)}`,
    expiresAtSeconds,
  };
}

function isValidJudgeCookieToken(token: string, nowMs: number): boolean {
  const match = JUDGE_COOKIE_TOKEN_PATTERN.exec(token);
  const rawExpiry = match?.[1];
  const signature = match?.[2];
  if (rawExpiry === undefined || signature === undefined) {
    return false;
  }
  const expiresAtSeconds = Number(rawExpiry);
  if (expiresAtSeconds * 1000 <= nowMs) {
    return false;
  }
  return constantTimeEquals(signature, signJudgeSession(expiresAtSeconds));
}

function readCookieValue(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) {
    return null;
  }
  const parts = cookieHeader.split(';');
  for (const rawPart of parts) {
    const trimmed = rawPart.trim();
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }
    const key = trimmed.slice(0, eqIndex).trim();
    if (key === name) {
      return trimmed.slice(eqIndex + 1).trim();
    }
  }
  return null;
}

export function isJudgeSessionAuthorized(
  cookieHeader: string | undefined,
  judgePasscode: string | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!judgePasscode || judgePasscode.trim().length === 0) {
    return true;
  }
  const provided = readCookieValue(cookieHeader, JUDGE_COOKIE_NAME);
  if (!provided) {
    return false;
  }
  return isValidJudgeCookieToken(provided, nowMs);
}

function buildConnectSrc(allowedOrigins: Iterable<string>, isProd: boolean): string[] {
  const sources = new Set<string>([
    "'self'",
    'https://api.gradium.ai',
    'wss://api.gradium.ai',
    'wss://generativelanguage.googleapis.com',
  ]);
  if (!isProd) {
    sources.add('ws:');
    sources.add('wss:');
    return Array.from(sources);
  }
  for (const origin of allowedOrigins) {
    try {
      const parsed = new URL(origin);
      if (parsed.protocol === 'https:') {
        sources.add(`wss://${parsed.host}`);
      }
    } catch {
      // Ignore invalid origin entries
    }
  }
  return Array.from(sources);
}

export function problemResponse(c: Context, problem: ProblemDetails): Response {
  const status = clampErrorStatus(problem.status, 500);
  const normalized: ProblemDetails = status === problem.status ? problem : { ...problem, status };
  const headers: Record<string, string> = {
    'Content-Type': 'application/problem+json; charset=utf-8',
  };
  if (normalized.retryAfterSeconds !== undefined) {
    headers['Retry-After'] = String(Math.max(1, Math.ceil(normalized.retryAfterSeconds)));
  }
  return c.body(JSON.stringify(normalized), status, headers);
}

export function createApp(deps: ServerAppDeps = {}): Hono {
  const app = new Hono();
  const startedAtMs = deps.startedAtMs ?? Date.now();
  const isProd = (deps.nodeEnv ?? process.env['NODE_ENV']) === 'production';

  const originSet = new Set<string>(
    deps.allowedOrigins && deps.allowedOrigins.length > 0 ? deps.allowedOrigins : DEFAULT_ORIGINS
  );
  const connectSrc = buildConnectSrc(originSet, isProd);

  // Strict security headers & CSP (Aikido 0-vuln + AudioWorklet worker-src 'self')
  app.use(
    '*',
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'blob:', 'data:'],
        fontSrc: ["'self'"],
        connectSrc,
        workerSrc: ["'self'"],
        childSrc: ["'self'"],
        mediaSrc: ["'self'", 'blob:'],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
      },
      xContentTypeOptions: 'nosniff',
      xFrameOptions: 'DENY',
      referrerPolicy: 'strict-origin-when-cross-origin',
      strictTransportSecurity: isProd ? 'max-age=63072000; includeSubDomains' : false,
    })
  );

  // Strict origin allowlist — never '*' with credentials
  app.use(
    '/api/*',
    cors({
      origin: (origin) => (origin && originSet.has(origin) ? origin : ''),
      allowMethods: ['GET', 'POST', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Accept', 'X-Request-Id'],
      credentials: true,
      maxAge: 600,
    })
  );

  // Health & readiness probes
  app.get('/healthz', (c) => {
    const body: HealthzResponse = {
      ok: true,
      uptimeSeconds: Math.floor((Date.now() - startedAtMs) / 1000),
    };
    return c.json(body, 200);
  });

  app.get('/readyz', (c) => {
    const status: ReadyzResponse = deps.checkReadiness
      ? deps.checkReadiness()
      : {
          ok: true,
          db: 'ok',
          draining: false,
          espressoQueueDepth: 0,
          espressoKeyStatus: 'unconfigured',
          wsAudienceCount: 0,
          wsStageCount: 0,
        };
    return c.json(status, status.ok ? 200 : 503);
  });

  // Register rate limiters BEFORE auth and API route handlers so Hono applies them to /api/auth/judge-unlock
  deps.registerRateLimiters?.(app);

  // Judge Unlock Passcode gate (constant-time comparison + HttpOnly SameSite=Strict cookie)
  app.get('/api/auth/judge-status', (c) => {
    const required = Boolean(deps.judgePasscode && deps.judgePasscode.trim().length > 0);
    const unlocked = isJudgeSessionAuthorized(c.req.header('cookie'), deps.judgePasscode);
    const payload: JudgeUnlockResponse = { unlocked, required };
    return c.json(payload, 200);
  });

  // Unauthenticated endpoint: cap the body before c.req.json() buffers it into memory.
  const judgeUnlockBodyLimit = bodyLimit({
    maxSize: JUDGE_UNLOCK_MAX_BODY_BYTES,
    onError: (c) =>
      problemResponse(c, {
        type: 'https://fingertip.app/problems/payload-too-large',
        title: 'Payload Too Large',
        status: 413,
        detail: 'Passcode payload exceeds the 4 KB limit.',
        instance: c.req.path,
        code: 'payload_too_large',
      }),
  });

  app.post('/api/auth/judge-unlock', judgeUnlockBodyLimit, async (c) => {
    const passcode = deps.judgePasscode?.trim();
    if (!passcode) {
      const payload: JudgeUnlockResponse = { unlocked: true, required: false };
      return c.json(payload, 200);
    }

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return problemResponse(c, {
        type: 'https://fingertip.app/problems/invalid-json',
        title: 'Invalid JSON body',
        status: 400,
        detail: 'Request body must be valid JSON.',
        code: 'invalid_json',
      });
    }

    const parsed = judgeUnlockRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return problemResponse(c, {
        type: 'https://fingertip.app/problems/validation-error',
        title: 'Invalid passcode payload',
        status: 400,
        detail: 'Provide a non-empty passcode.',
        code: 'validation_error',
      });
    }

    if (!constantTimeEquals(parsed.data.passcode, passcode)) {
      return problemResponse(c, {
        type: 'https://fingertip.app/problems/unauthorized',
        title: 'Invalid passcode',
        status: 401,
        detail: 'The provided judge passcode did not match.',
        code: 'invalid_passcode',
      });
    }

    const { token, expiresAtSeconds } = issueJudgeCookieToken(Date.now());
    const expiresAt = new Date(expiresAtSeconds * 1000).toISOString();
    // Secure everywhere except plain-http loopback development, whatever NODE_ENV says.
    const isLoopbackDev = !isProd && LOOPBACK_HOSTNAMES.has(new URL(c.req.url).hostname);
    const secureFlag = isLoopbackDev ? '' : '; Secure';
    c.header(
      'Set-Cookie',
      `${JUDGE_COOKIE_NAME}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${String(JUDGE_SESSION_MAX_AGE_SECONDS)}${secureFlag}`
    );

    const payload: JudgeUnlockResponse = {
      unlocked: true,
      required: true,
      expiresAt,
    };
    return c.json(payload, 200);
  });

  // Plug in route groups cleanly without editing this file
  deps.registerExploreRoutes?.(app);
  deps.registerVoiceRoutes?.(app);
  deps.registerArtifactRoutes?.(app);
  deps.registerCommonsRoutes?.(app);
  deps.registerOgAndStaticRoutes?.(app);

  // RFC 9457 global error boundary — never leaks stack traces or raw SQL in production
  app.onError((err, c) => {
    const problem = toProblemDetails(err, {
      instance: c.req.path,
      isProd,
    });
    deps.onErrorLog?.(err, c.req.path, problem.status);
    return problemResponse(c, problem);
  });

  return app;
}
