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

const DEFAULT_ORIGINS = [
  'http://localhost:3000', 'http://localhost:5173', 'http://127.0.0.1:3000',
  'http://127.0.0.1:5173', 'https://localhost', 'capacitor://localhost',
] as const;

const JUDGE_COOKIE_NAME = 'ft_judge';
const JUDGE_UNLOCK_MAX_BODY_BYTES = 4 * 1024;
const JUDGE_SESSION_MAX_AGE_SECONDS = 60 * 60 * 12;
// Per-process signing key: cookies carry their own signed deadline and invalidate on restart.
const JUDGE_COOKIE_SIGNING_KEY = randomBytes(32);
const JUDGE_COOKIE_TOKEN_PATTERN = /^v2\.(\d{1,12})\.([0-9a-f]{64})$/;
const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]']);

const sha256 = (value: string): Buffer => createHash('sha256').update(value, 'utf8').digest();

export const constantTimeEquals = (provided: string, expected: string): boolean =>
  timingSafeEqual(sha256(provided), sha256(expected));

const signJudgeSession = (expiresAtSeconds: number): string =>
  createHmac('sha256', JUDGE_COOKIE_SIGNING_KEY).update(`fingertip-judge-v2:${String(expiresAtSeconds)}`, 'utf8').digest('hex');

function readCookieValue(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const t = part.trim();
    const eq = t.indexOf('=');
    if (eq > 0 && t.slice(0, eq).trim() === name) return t.slice(eq + 1).trim();
  }
  return null;
}

export function isJudgeSessionAuthorized(
  cookieHeader: string | undefined,
  judgePasscode: string | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!judgePasscode?.trim()) return true;
  const provided = readCookieValue(cookieHeader, JUDGE_COOKIE_NAME);
  const match = provided ? JUDGE_COOKIE_TOKEN_PATTERN.exec(provided) : null;
  const rawExpiry = match?.[1];
  const sig = match?.[2];
  if (rawExpiry === undefined || sig === undefined) return false;
  const expiresAtSeconds = Number(rawExpiry);
  return expiresAtSeconds * 1000 > nowMs && constantTimeEquals(sig, signJudgeSession(expiresAtSeconds));
}

function buildConnectSrc(allowedOrigins: Iterable<string>, isProd: boolean): string[] {
  const sources = new Set<string>([
    "'self'", 'https://api.gradium.ai', 'wss://api.gradium.ai', 'wss://generativelanguage.googleapis.com',
  ]);
  if (!isProd) {
    sources.add('ws:');
    sources.add('wss:');
    return Array.from(sources);
  }
  for (const origin of allowedOrigins) {
    try {
      const parsed = new URL(origin);
      if (parsed.protocol === 'https:') sources.add(`wss://${parsed.host}`);
    } catch { /* ignore invalid origin */ }
  }
  return Array.from(sources);
}

export function problemResponse(c: Context, problem: ProblemDetails): Response {
  const status = clampErrorStatus(problem.status, 500);
  const normalized: ProblemDetails = status === problem.status ? problem : { ...problem, status };
  const headers: Record<string, string> = { 'Content-Type': 'application/problem+json; charset=utf-8' };
  if (normalized.retryAfterSeconds !== undefined) {
    headers['Retry-After'] = String(Math.max(1, Math.ceil(normalized.retryAfterSeconds)));
  }
  return c.body(JSON.stringify(normalized), status, headers);
}

const errProblem = (c: Context, status: number, slug: string, title: string, detail: string, code: string, includeInstance = false): Response =>
  problemResponse(c, {
    type: `https://fingertip.app/problems/${slug}`, title, status, detail, code,
    ...(includeInstance ? { instance: c.req.path } : {}),
  });

export function createApp(deps: ServerAppDeps = {}): Hono {
  const app = new Hono();
  const startedAtMs = deps.startedAtMs ?? Date.now();
  const isProd = (deps.nodeEnv ?? process.env['NODE_ENV']) === 'production';
  const originSet = new Set<string>(deps.allowedOrigins?.length ? deps.allowedOrigins : DEFAULT_ORIGINS);

  app.use('*', secureHeaders({
    contentSecurityPolicy: {
      defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'"],
      imgSrc: ["'self'", 'blob:', 'data:'], fontSrc: ["'self'"],
      connectSrc: buildConnectSrc(originSet, isProd),
      workerSrc: ["'self'"], childSrc: ["'self'"], mediaSrc: ["'self'", 'blob:'],
      objectSrc: ["'none'"], baseUri: ["'self'"], formAction: ["'self'"], frameAncestors: ["'none'"],
    },
    xContentTypeOptions: 'nosniff',
    xFrameOptions: 'DENY',
    referrerPolicy: 'strict-origin-when-cross-origin',
    strictTransportSecurity: isProd ? 'max-age=63072000; includeSubDomains' : false,
  }));

  app.use('/api/*', cors({
    origin: (origin) => (origin && originSet.has(origin) ? origin : ''),
    allowMethods: ['GET', 'POST', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Accept', 'X-Request-Id'],
    credentials: true,
    maxAge: 600,
  }));

  app.get('/healthz', (c) =>
    c.json<HealthzResponse>({ ok: true, uptimeSeconds: Math.floor((Date.now() - startedAtMs) / 1000) }, 200)
  );
  app.get('/readyz', (c) => {
    const status: ReadyzResponse = deps.checkReadiness?.() ?? {
      ok: true, db: 'ok', draining: false, espressoQueueDepth: 0,
      espressoKeyStatus: 'unconfigured', wsAudienceCount: 0, wsStageCount: 0,
    };
    return c.json(status, status.ok ? 200 : 503);
  });

  // Register rate limiters BEFORE auth and API routes so /api/auth/judge-unlock is covered.
  deps.registerRateLimiters?.(app);

  app.get('/api/auth/judge-status', (c) =>
    c.json<JudgeUnlockResponse>({
      unlocked: isJudgeSessionAuthorized(c.req.header('cookie'), deps.judgePasscode),
      required: Boolean(deps.judgePasscode?.trim()),
    }, 200)
  );

  const judgeUnlockLimit = bodyLimit({
    maxSize: JUDGE_UNLOCK_MAX_BODY_BYTES,
    onError: (c) => errProblem(c, 413, 'payload-too-large', 'Payload Too Large', 'Passcode payload exceeds the 4 KB limit.', 'payload_too_large', true),
  });

  app.post('/api/auth/judge-unlock', judgeUnlockLimit, async (c) => {
    const passcode = deps.judgePasscode?.trim();
    if (!passcode) return c.json<JudgeUnlockResponse>({ unlocked: true, required: false }, 200);

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return errProblem(c, 400, 'invalid-json', 'Invalid JSON body', 'Request body must be valid JSON.', 'invalid_json');
    }
    const parsed = judgeUnlockRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return errProblem(c, 400, 'validation-error', 'Invalid passcode payload', 'Provide a non-empty passcode.', 'validation_error');
    }
    if (!constantTimeEquals(parsed.data.passcode, passcode)) {
      return errProblem(c, 401, 'unauthorized', 'Invalid passcode', 'The provided judge passcode did not match.', 'invalid_passcode');
    }

    const expiresAtSeconds = Math.floor(Date.now() / 1000) + JUDGE_SESSION_MAX_AGE_SECONDS;
    const cookieVal = `v2.${String(expiresAtSeconds)}.${signJudgeSession(expiresAtSeconds)}`;
    const isLoopbackDev = !isProd && LOOPBACK_HOSTNAMES.has(new URL(c.req.url).hostname);
    c.header(
      'Set-Cookie',
      `${JUDGE_COOKIE_NAME}=${cookieVal}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${String(JUDGE_SESSION_MAX_AGE_SECONDS)}${isLoopbackDev ? '' : '; Secure'}`
    );
    return c.json<JudgeUnlockResponse>({ unlocked: true, required: true, expiresAt: new Date(expiresAtSeconds * 1000).toISOString() }, 200);
  });

  deps.registerExploreRoutes?.(app);
  deps.registerVoiceRoutes?.(app);
  deps.registerArtifactRoutes?.(app);
  deps.registerCommonsRoutes?.(app);
  deps.registerOgAndStaticRoutes?.(app);

  app.onError((err, c) => {
    const problem = toProblemDetails(err, { instance: c.req.path, isProd });
    deps.onErrorLog?.(err, c.req.path, problem.status);
    return problemResponse(c, problem);
  });
  return app;
}
