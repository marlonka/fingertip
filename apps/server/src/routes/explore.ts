import { randomUUID } from 'node:crypto';
import type { Context, Hono, MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { streamSSE } from 'hono/streaming';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import {
  exploreRequestSchema,
  fingerQueryRequestSchema,
  type DetectedImageMime,
  type EspressoLanguage,
  type ExploreSseEvent,
  type FingerQueryResponse,
  type ProblemDetails,
  type SvgViewBox,
  type TactilePlate,
  type VerifiedCitation,
} from '@fingertip/shared';
import { problemResponse } from '../app.js';
import { AppError, clampErrorStatus } from '../lib/errors.js';
import {
  inferPlateCategory,
  isExplicitTactileFeelIntent,
  type ClusterHint,
  type GeminiTriadService,
} from '../services/gemini.js';
import type { TavilyService } from '../services/tavily.js';

const EXPLORE_MAX_BODY_BYTES = 64 * 1024;
const QUERY_MAX_BODY_BYTES = 32 * 1024;
const SSE_HEARTBEAT_MS = 5_000;

// Blind-first defaults: pure bold outer-contour silhouettes (labels: false, photo: false)
// unless the caller explicitly requests labels or an aligned reference photo.
const blindExploreRequestSchema = exploreRequestSchema.extend({
  labels: z.boolean().default(false),
  photo: z.boolean().default(false),
});

type BlindExploreRequest = z.infer<typeof blindExploreRequestSchema>;

export interface RouteLogger {
  info?: (obj: Record<string, unknown>, msg?: string) => void;
  warn?: (obj: Record<string, unknown>, msg?: string) => void;
  error?: (obj: Record<string, unknown>, msg?: string) => void;
  debug?: (obj: Record<string, unknown>, msg?: string) => void;
}

export interface EspressoGenerateRequest {
  readonly prompt?: string;
  readonly labels?: boolean;
  readonly language?: EspressoLanguage;
  readonly photo?: boolean;
  readonly referenceImage?: {
    readonly bytes: Uint8Array;
    readonly mimeType: DetectedImageMime;
  };
}

export interface EspressoGenerateResult {
  readonly svg: string;
  readonly photoBytes?: Uint8Array | null;
  readonly photoWidth?: number;
  readonly photoHeight?: number;
  readonly generationMs?: number;
  readonly cached?: boolean;
}

export interface SanitizedSvgSummary {
  readonly svg: string;
  readonly viewBox: SvgViewBox;
  readonly clusters?: readonly ClusterHint[];
  readonly clusterSummaryJson?: string;
  readonly textLabels?: readonly string[];
  readonly elementCount?: number;
}

export interface ExploreRouteDeps {
  readonly gemini: GeminiTriadService;
  readonly tavily: TavilyService;
  readonly generateEspresso: (input: EspressoGenerateRequest) => Promise<EspressoGenerateResult>;
  readonly sanitizeSvg: (
    rawSvg: string,
    options?: { readonly diagramId?: string; readonly allowInternalMarkers?: boolean }
  ) => SanitizedSvgSummary;
  readonly savePlate: (plate: TactilePlate) => Promise<void> | void;
  readonly getPlateById: (plateId: string) => Promise<TactilePlate | null> | TactilePlate | null;
  readonly savePhotoBytes?: (
    bytes: Uint8Array,
    plateId: string
  ) => Promise<string | null> | string | null;
  readonly rateLimit?: MiddlewareHandler;
  readonly isJudgeAuthorized?: (c: Context) => boolean;
  readonly logger?: RouteLogger;
}

export function isEspressoUnsupportedRequestError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) {
    return false;
  }
  const record = err as { status?: unknown; code?: unknown; message?: unknown };
  if (record.status === 422 || record.code === 'unsupported_request') {
    return true;
  }
  const msg = typeof record.message === 'string' ? record.message.toLowerCase() : '';
  return msg.includes('422') || msg.includes('unsupported_request');
}

export function buildSafeSlug(title: string, idSuffix: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 44);
  const shortId = idSuffix.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8) || 'plate001';
  const combined = `${base || 'plate'}-${shortId}`.slice(0, 64).replace(/-+$/g, '');
  return combined.length >= 3 ? combined : `plate-${shortId}`;
}

export function toSafeProblemDetails(err: unknown, instance: string): ProblemDetails {
  const rawStatus =
    typeof err === 'object' && err !== null && 'status' in err
      ? (err as { status?: unknown }).status
      : undefined;
  const status = clampErrorStatus(rawStatus, 502);

  let code = 'generation_error';
  if (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    typeof (err as { code?: unknown }).code === 'string' &&
    /^[a-z0-9_-]{2,64}$/i.test((err as { code: string }).code)
  ) {
    code = (err as { code: string }).code;
  }

  const rawRetryAfter =
    typeof err === 'object' && err !== null && 'retryAfterSeconds' in err
      ? (err as { retryAfterSeconds?: unknown }).retryAfterSeconds
      : undefined;
  const retryAfterSeconds =
    typeof rawRetryAfter === 'number' && Number.isFinite(rawRetryAfter) && rawRetryAfter > 0
      ? Math.max(1, Math.ceil(rawRetryAfter))
      : undefined;

  let detail: string;
  if (status === 429) {
    detail = 'The vector generator is currently busy. Please retry shortly.';
  } else if (status === 422) {
    detail =
      'The request could not be converted into a drawable vector picture. Try naming a specific object, diagram, chart, or map.';
  } else if (status === 503) {
    detail = 'An upstream service is temporarily unavailable.';
  } else if (err instanceof AppError && err.exposeDetail) {
    detail = err.message;
  } else {
    detail = 'Could not complete tactile plate generation.';
  }

  return {
    type: `https://fingertip.app/problems/${code}`,
    title: status >= 500 ? 'Upstream Generation Error' : 'Request Error',
    status,
    detail,
    instance,
    code,
    ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
  };
}

function shouldFetchQuestionWebContext(question: string): boolean {
  const lower = question.toLowerCase();
  return /\b(2024|2025|2026|latest|current|today|compare|average|statistics|how many|why does|aktuell|heute|vergleich|wie viele)\b/.test(
    lower
  );
}

interface ParsedSummaryCluster {
  readonly id?: unknown;
  readonly tag?: unknown;
  readonly b?: unknown;
  readonly sw?: unknown;
  readonly closed?: unknown;
  readonly outerHint?: unknown;
  readonly clockPos?: unknown;
}

function enrichClustersFromSummary(
  sanitized: SanitizedSvgSummary
): readonly ClusterHint[] | undefined {
  const rawSummary = sanitized.clusterSummaryJson;
  if (!rawSummary || rawSummary.trim().length === 0) {
    return sanitized.clusters;
  }

  let parsedClusters: ParsedSummaryCluster[] = [];
  try {
    const parsed = JSON.parse(rawSummary) as { clusters?: unknown };
    if (Array.isArray(parsed?.clusters)) {
      parsedClusters = parsed.clusters as ParsedSummaryCluster[];
    }
  } catch {
    return sanitized.clusters;
  }

  if (parsedClusters.length === 0) {
    return sanitized.clusters;
  }

  const metaById = new Map<
    string,
    {
      strokeWidth?: number;
      closed?: boolean;
      outerHint?: boolean;
      clockPos?: string;
    }
  >();

  for (const item of parsedClusters) {
    if (typeof item.id !== 'string' || item.id.length === 0) {
      continue;
    }
    metaById.set(item.id, {
      ...(typeof item.sw === 'number' && Number.isFinite(item.sw) && item.sw > 0
        ? { strokeWidth: item.sw }
        : {}),
      ...(typeof item.closed === 'boolean' ? { closed: item.closed } : {}),
      ...(typeof item.outerHint === 'boolean' ? { outerHint: item.outerHint } : {}),
      ...(typeof item.clockPos === 'string' && item.clockPos.length > 0
        ? { clockPos: item.clockPos }
        : {}),
    });
  }

  if (sanitized.clusters && sanitized.clusters.length > 0) {
    return sanitized.clusters.map((cluster) => {
      const meta = metaById.get(cluster.id);
      if (!meta) {
        return cluster;
      }
      return {
        ...cluster,
        ...(meta.strokeWidth !== undefined ? { strokeWidth: meta.strokeWidth } : {}),
        ...(meta.closed !== undefined ? { closed: meta.closed } : {}),
        ...(meta.outerHint !== undefined ? { outerHint: meta.outerHint } : {}),
        ...(meta.clockPos !== undefined ? { clockPos: meta.clockPos } : {}),
      };
    });
  }

  // Live SVGs without explicit element IDs still have spatial clusters in clusterSummaryJson.
  const vb = sanitized.viewBox;
  const toSvgX = (nx: number): number => Math.round((vb.x + (nx / 1000) * vb.width) * 100) / 100;
  const toSvgY = (ny: number): number => Math.round((vb.y + (ny / 1000) * vb.height) * 100) / 100;
  const synthesized: ClusterHint[] = [];

  for (const item of parsedClusters.slice(0, 64)) {
    if (typeof item.id !== 'string' || !Array.isArray(item.b) || item.b.length < 4) {
      continue;
    }
    const nMinX = Number(item.b.at(0));
    const nMinY = Number(item.b.at(1));
    const nMaxX = Number(item.b.at(2));
    const nMaxY = Number(item.b.at(3));
    if (
      !Number.isFinite(nMinX) ||
      !Number.isFinite(nMinY) ||
      !Number.isFinite(nMaxX) ||
      !Number.isFinite(nMaxY)
    ) {
      continue;
    }
    const minX = toSvgX(nMinX);
    const minY = toSvgY(nMinY);
    const maxX = toSvgX(nMaxX);
    const maxY = toSvgY(nMaxY);
    synthesized.push({
      id: item.id,
      ...(typeof item.tag === 'string' ? { tag: item.tag } : {}),
      bbox: { minX, minY, maxX, maxY },
      centroid: {
        x: Math.round(((minX + maxX) / 2) * 100) / 100,
        y: Math.round(((minY + maxY) / 2) * 100) / 100,
      },
      pathIds: [item.id],
      nonRendered: false,
      ...(typeof item.sw === 'number' && Number.isFinite(item.sw) && item.sw > 0
        ? { strokeWidth: item.sw }
        : {}),
      ...(typeof item.closed === 'boolean' ? { closed: item.closed } : {}),
      ...(typeof item.outerHint === 'boolean' ? { outerHint: item.outerHint } : {}),
      ...(typeof item.clockPos === 'string' && item.clockPos.length > 0
        ? { clockPos: item.clockPos }
        : {}),
    });
  }

  return synthesized.length > 0 ? synthesized : sanitized.clusters;
}

type ExplorePipelineOutcome =
  | {
      readonly kind: 'voice_answer';
      readonly text: string;
      readonly brailleOffered: boolean;
      readonly citations: VerifiedCitation[];
    }
  | {
      readonly kind: 'plate';
      readonly plate: TactilePlate;
    };

async function runExplorePipeline(params: {
  readonly deps: ExploreRouteDeps;
  readonly payload: BlindExploreRequest;
  readonly startedAtMs: number;
  readonly pathLabel: string;
  readonly emit?: (event: ExploreSseEvent) => Promise<void>;
}): Promise<ExplorePipelineOutcome> {
  const { deps, payload, startedAtMs, pathLabel, emit } = params;

  await emit?.({
    type: 'stage',
    stage: 'analyze',
    elapsedMs: Date.now() - startedAtMs,
    detail:
      payload.appLocale === 'de'
        ? 'Anfrage wird geprüft und eingeordnet.'
        : 'Evaluating spatial utility and routing lane.',
  });

  const rawDecision = await deps.gemini.evaluateDecisionGate({
    prompt: payload.prompt,
    fallbackLocale: payload.appLocale,
  });

  // Never drop explicit blind feel/draw voice requests ("I want to feel a cat",
  // "Show me the Eiffel Tower", "Draw a sailing boat") into text-only voice answers.
  const decision =
    rawDecision.lane === 'lane_1_voice' && isExplicitTactileFeelIntent(payload.prompt)
      ? {
          ...rawDecision,
          lane: 'lane_3b_text_espresso' as const,
          needsTactileSvg: true,
          espressoKind: rawDecision.espressoKind === 'none' ? ('drawing' as const) : rawDecision.espressoKind,
        }
      : rawDecision;

  await emit?.({ type: 'decision', decision });

  let citations: VerifiedCitation[] = [];
  let liveSnippets: string[] = [];

  if (payload.includeLiveWeb && decision.needsLiveWebContext) {
    await emit?.({
      type: 'stage',
      stage: 'ground',
      elapsedMs: Date.now() - startedAtMs,
      detail:
        payload.appLocale === 'de'
          ? 'Aktuelle Quellen werden über Tavily geprüft.'
          : 'Verifying live context via Tavily.',
    });
    const bundle = await deps.tavily.searchParallelContext(payload.prompt, {
      language: payload.appLocale,
      timeRange: 'year',
      includeExtract: true,
    });
    citations = bundle.citations;
    liveSnippets = bundle.extractedExcerpt
      ? [bundle.extractedExcerpt, ...bundle.summarySnippets]
      : bundle.summarySnippets;
    if (citations.length > 0) {
      await emit?.({ type: 'citations', citations });
    }
  }

  // Lane 1 Smart Restraint: fast voice answer when pure text beats SVG
  if (decision.lane === 'lane_1_voice') {
    const voiceAnswer = await deps.gemini.answerVoiceDirect({
      prompt: payload.prompt,
      language: payload.appLocale,
      liveContextSnippets: liveSnippets,
    });
    await emit?.({
      type: 'voice_answer',
      text: voiceAnswer.text,
      brailleOffered: voiceAnswer.brailleOffered,
      citations,
    });
    return {
      kind: 'voice_answer',
      text: voiceAnswer.text,
      brailleOffered: voiceAnswer.brailleOffered,
      citations,
    };
  }

  // Lane 3b: Text-Only F13 Espresso generation (minimalist outer-contour tactile silhouette)
  const compiled = await deps.gemini.compileEspressoPrompt({
    userPrompt: payload.prompt,
    targetMode: 'auto',
    decisionKind: decision.espressoKind,
    language: payload.language,
    appLocale: payload.appLocale,
    labels: payload.labels,
    liveContextSnippets: liveSnippets,
  });

  await emit?.({
    type: 'stage',
    stage: 'espresso',
    elapsedMs: Date.now() - startedAtMs,
    detail:
      payload.appLocale === 'de'
        ? 'Tast-Umriss wird über F13 Espresso erzeugt.'
        : 'Generating tactile outline plate via F13 Espresso.',
  });

  const allowPhoto =
    payload.photo && (compiled.kind === 'drawing' || compiled.kind === 'diagram');

  let espressoResult: EspressoGenerateResult;
  try {
    espressoResult = await deps.generateEspresso({
      prompt: compiled.prompt,
      labels: payload.labels,
      language: payload.language,
      photo: allowPhoto,
    });
  } catch (firstErr) {
    if (!isEspressoUnsupportedRequestError(firstErr)) {
      throw firstErr;
    }
    // Single 422 auto-rephrase retry for text-only Espresso
    deps.logger?.info?.(
      { path: pathLabel },
      'Espresso returned 422; auto-rephrasing prompt once via Gemini'
    );
    const rephrased = await deps.gemini.rephraseRejectedEspressoPrompt(compiled.prompt);
    espressoResult = await deps.generateEspresso({
      prompt: rephrased,
      labels: payload.labels,
      language: payload.language,
      photo: allowPhoto,
    });
  }

  await emit?.({
    type: 'stage',
    stage: 'sanitize',
    elapsedMs: Date.now() - startedAtMs,
    detail:
      payload.appLocale === 'de'
        ? 'SVG wird sicherheitsgeprüft und indiziert.'
        : 'Sanitizing SVG geometry and extracting semantic clusters.',
  });

  const plateId = `pl_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const sanitized = deps.sanitizeSvg(espressoResult.svg, { diagramId: plateId });

  let photoUrl: string | null = null;
  if (
    espressoResult.photoBytes &&
    espressoResult.photoBytes.byteLength > 0 &&
    deps.savePhotoBytes
  ) {
    photoUrl = await deps.savePhotoBytes(espressoResult.photoBytes, plateId);
  }

  await emit?.({
    type: 'stage',
    stage: 'bind',
    elapsedMs: Date.now() - startedAtMs,
    detail:
      payload.appLocale === 'de'
        ? 'Taktile Bereiche und Audio-Signatur werden gebunden.'
        : 'Binding tactile regions, flow paths, and audio signature.',
  });

  const enrichedClusters = enrichClustersFromSummary(sanitized);
  const livingAid = await deps.gemini.bindLivingAidSpec({
    title: compiled.title,
    prompt: compiled.prompt,
    kind: compiled.kind,
    appLocale: payload.appLocale,
    viewBox: sanitized.viewBox,
    clusterSummaryJson: sanitized.clusterSummaryJson,
    clusters: enrichedClusters,
    textLabels: sanitized.textLabels,
    photoBytes: espressoResult.photoBytes ?? null,
    citations,
  });

  const totalMs = Date.now() - startedAtMs;
  const plate: TactilePlate = {
    id: plateId,
    slug: buildSafeSlug(compiled.title, plateId),
    title: compiled.title,
    ...(compiled.titleDe ? { titleDe: compiled.titleDe } : {}),
    prompt: payload.prompt,
    kind: compiled.kind,
    category: inferPlateCategory(compiled.kind, payload.prompt),
    language: payload.language,
    svg: sanitized.svg,
    viewBox: sanitized.viewBox,
    photoUrl,
    ...(espressoResult.photoWidth !== undefined
      ? { photoWidth: espressoResult.photoWidth }
      : {}),
    ...(espressoResult.photoHeight !== undefined
      ? { photoHeight: espressoResult.photoHeight }
      : {}),
    livingAid,
    citations,
    isPublic: false,
    isSeeded: false,
    generationMs: espressoResult.generationMs ?? totalMs,
    createdAt: new Date().toISOString(),
  };

  await deps.savePlate(plate);
  await emit?.({ type: 'plate_ready', plate });
  return { kind: 'plate', plate };
}

function handleExploreSse(c: Context, deps: ExploreRouteDeps, payload: BlindExploreRequest, pathLabel: string) {
  const startedAtMs = Date.now();

  // Mandatory proxy-safe SSE headers (Fly.io / Cloud Run / Nginx zero-buffering)
  c.header('Content-Type', 'text/event-stream; charset=utf-8');
  c.header('Cache-Control', 'no-cache, no-transform');
  c.header('Connection', 'keep-alive');
  c.header('X-Accel-Buffering', 'no');

  return streamSSE(c, async (stream) => {
    const emit = async (event: ExploreSseEvent): Promise<void> => {
      if (stream.aborted || stream.closed) {
        return;
      }
      await stream.writeSSE({
        event: event.type,
        data: JSON.stringify(event),
      });
    };

    const heartbeatTimer = setInterval(() => {
      if (!stream.aborted && !stream.closed) {
        void stream.write(': ping\n\n').catch(() => undefined);
      }
    }, SSE_HEARTBEAT_MS);

    stream.onAbort(() => {
      clearInterval(heartbeatTimer);
    });

    try {
      await runExplorePipeline({ deps, payload, startedAtMs, pathLabel, emit });
      await emit({ type: 'done', elapsedMs: Date.now() - startedAtMs });
    } catch (err) {
      deps.logger?.error?.(
        {
          path: pathLabel,
          reason: err instanceof Error ? err.message : 'explore_stream_failed',
        },
        'Explore SSE pipeline failed'
      );
      await emit({
        type: 'error',
        problem: toSafeProblemDetails(err, pathLabel),
      });
      await emit({ type: 'done', elapsedMs: Date.now() - startedAtMs });
    } finally {
      clearInterval(heartbeatTimer);
    }
  });
}

export function registerExploreRoutes(app: Hono, deps: ExploreRouteDeps): void {
  const exploreBodyLimit = bodyLimit({
    maxSize: EXPLORE_MAX_BODY_BYTES,
    onError: (c) =>
      problemResponse(c, {
        type: 'https://fingertip.app/problems/payload-too-large',
        title: 'Payload Too Large',
        status: 413,
        detail: 'Explore text payload exceeds 64 KB limit.',
        instance: c.req.path,
        code: 'payload_too_large',
      }),
  });

  app.use('/api/explore', exploreBodyLimit);
  app.use('/api/explore/draft', exploreBodyLimit);
  if (deps.rateLimit) {
    app.use('/api/explore', deps.rateLimit);
    app.use('/api/explore/draft', deps.rateLimit);
  }

  app.post(
    '/api/explore',
    zValidator('json', blindExploreRequestSchema, (result, c) => {
      if (!result.success) {
        return problemResponse(c, {
          type: 'https://fingertip.app/problems/validation-error',
          title: 'Invalid explore request',
          status: 400,
          detail: 'Provide a valid prompt, language, and generation options.',
          instance: c.req.path,
          code: 'validation_error',
        });
      }
      return undefined;
    }),
    (c) => {
      if (deps.isJudgeAuthorized && !deps.isJudgeAuthorized(c)) {
        return problemResponse(c, {
          type: 'https://fingertip.app/problems/judge-unlock-required',
          title: 'Judge unlock required',
          status: 401,
          detail: 'Unlock judge access before running live generation.',
          instance: c.req.path,
          code: 'judge_unlock_required',
        });
      }
      return handleExploreSse(c, deps, c.req.valid('json'), '/api/explore');
    }
  );

  app.post(
    '/api/explore/draft',
    zValidator('json', blindExploreRequestSchema, (result, c) => {
      if (!result.success) {
        return problemResponse(c, {
          type: 'https://fingertip.app/problems/validation-error',
          title: 'Invalid explore draft request',
          status: 400,
          detail: 'Provide a valid prompt, language, and generation options.',
          instance: c.req.path,
          code: 'validation_error',
        });
      }
      return undefined;
    }),
    async (c) => {
      if (deps.isJudgeAuthorized && !deps.isJudgeAuthorized(c)) {
        return problemResponse(c, {
          type: 'https://fingertip.app/problems/judge-unlock-required',
          title: 'Judge unlock required',
          status: 401,
          detail: 'Unlock judge access before running live generation.',
          instance: c.req.path,
          code: 'judge_unlock_required',
        });
      }

      const payload = c.req.valid('json');
      const acceptHeader = (c.req.header('accept') ?? '').toLowerCase();
      if (acceptHeader.includes('text/event-stream')) {
        return handleExploreSse(c, deps, payload, '/api/explore/draft');
      }

      const startedAtMs = Date.now();
      try {
        const outcome = await runExplorePipeline({
          deps,
          payload,
          startedAtMs,
          pathLabel: '/api/explore/draft',
        });
        if (outcome.kind === 'voice_answer') {
          return c.json(
            {
              voiceAnswer: outcome.text,
              brailleOffered: outcome.brailleOffered,
              citations: outcome.citations,
            },
            200
          );
        }
        return c.json({ plate: outcome.plate }, 200);
      } catch (err) {
        deps.logger?.error?.(
          {
            path: '/api/explore/draft',
            reason: err instanceof Error ? err.message : 'explore_draft_failed',
          },
          'Explore draft pipeline failed'
        );
        return problemResponse(c, toSafeProblemDetails(err, '/api/explore/draft'));
      }
    }
  );

  app.use(
    '/api/explore/query',
    bodyLimit({
      maxSize: QUERY_MAX_BODY_BYTES,
      onError: (c) =>
        problemResponse(c, {
          type: 'https://fingertip.app/problems/payload-too-large',
          title: 'Payload Too Large',
          status: 413,
          detail: 'Query payload exceeds 32 KB limit.',
          instance: c.req.path,
          code: 'payload_too_large',
        }),
    })
  );
  if (deps.rateLimit) {
    app.use('/api/explore/query', deps.rateLimit);
  }

  app.post(
    '/api/explore/query',
    zValidator('json', fingerQueryRequestSchema, (result, c) => {
      if (!result.success) {
        return problemResponse(c, {
          type: 'https://fingertip.app/problems/validation-error',
          title: 'Invalid finger query',
          status: 400,
          detail: 'Provide a valid plateId, question, and language.',
          instance: c.req.path,
          code: 'validation_error',
        });
      }
      return undefined;
    }),
    async (c) => {
      if (deps.isJudgeAuthorized && !deps.isJudgeAuthorized(c)) {
        return problemResponse(c, {
          type: 'https://fingertip.app/problems/judge-unlock-required',
          title: 'Judge unlock required',
          status: 401,
          detail: 'Unlock judge access before running live voice queries.',
          instance: c.req.path,
          code: 'judge_unlock_required',
        });
      }

      const payload = c.req.valid('json');
      const plate = await deps.getPlateById(payload.plateId);
      if (!plate) {
        return problemResponse(c, {
          type: 'https://fingertip.app/problems/not-found',
          title: 'Plate not found',
          status: 404,
          detail: 'The requested tactile plate could not be found.',
          instance: c.req.path,
          code: 'plate_not_found',
        });
      }

      let liveCitations: VerifiedCitation[] = [];
      if (shouldFetchQuestionWebContext(payload.question)) {
        const bundle = await deps.tavily.searchQuestionContext(
          payload.question,
          plate.title,
          payload.language
        );
        liveCitations = bundle.citations;
      }

      const response: FingerQueryResponse = await deps.gemini.answerFingerQuery({
        plate,
        question: payload.question,
        language: payload.language,
        activeRegionId: payload.activeRegionId,
        pointerNorm: payload.pointerNorm,
        previousInteractionId: payload.previousInteractionId,
        liveCitations,
      });

      return c.json(response, 200);
    }
  );
}
