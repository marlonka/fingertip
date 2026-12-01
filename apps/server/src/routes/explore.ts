import { randomUUID } from 'node:crypto';
import type { Context, Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import {
  exploreRequestSchema, fingerQueryRequestSchema,
  type EspressoLanguage, type ExploreSseEvent, type FingerQueryResponse,
  type ProblemDetails, type SvgViewBox, type TactilePlate, type VerifiedCitation,
} from '@fingertip/shared';
import { problemResponse } from '../app.js';
import { AppError, clampErrorStatus } from '../lib/errors.js';
import type { AppLogger } from '../lib/logger.js';
import { boundedBodyLimit, requireJudgeUnlock, zodProblemHook } from '../lib/routeHelpers.js';
import { inferPlateCategory, type ClusterHint, type GeminiTriadService } from '../services/gemini.js';
import type { TavilyService } from '../services/tavily.js';

const blindExploreRequestSchema = exploreRequestSchema.extend({ labels: z.boolean().default(false), photo: z.boolean().default(false) });
type BlindExploreRequest = z.infer<typeof blindExploreRequestSchema>;

export interface EspressoGenerateRequest {
  readonly prompt?: string; readonly labels?: boolean; readonly language?: EspressoLanguage;
  readonly photo?: boolean; readonly signal?: AbortSignal;
}
export interface EspressoGenerateResult {
  readonly svg: string; readonly photoBytes?: Uint8Array | null;
  readonly photoWidth?: number; readonly photoHeight?: number; readonly generationMs?: number; readonly cached?: boolean;
}
export interface SanitizedSvgSummary {
  readonly svg: string; readonly viewBox: SvgViewBox; readonly clusters?: readonly ClusterHint[];
  readonly clusterSummaryJson?: string; readonly textLabels?: readonly string[]; readonly elementCount?: number;
}
export interface ExploreRouteDeps {
  readonly gemini: GeminiTriadService; readonly tavily: TavilyService;
  readonly generateEspresso: (input: EspressoGenerateRequest) => Promise<EspressoGenerateResult>;
  readonly sanitizeSvg: (rawSvg: string, options?: { readonly diagramId?: string; readonly allowInternalMarkers?: boolean }) => SanitizedSvgSummary;
  readonly savePlate: (plate: TactilePlate) => Promise<void> | void;
  readonly getPlateById: (plateId: string) => Promise<TactilePlate | null> | TactilePlate | null;
  readonly savePhotoBytes?: (bytes: Uint8Array, plateId: string) => Promise<string | null> | string | null;
  readonly isJudgeAuthorized?: (c: Context) => boolean; readonly logger?: AppLogger;
}

const EXPLORE_WEB_RE = /\b(chart|graph|statistics|trend|growth|2024|2025|2026|latest|current|today|renewable)\b/i;
const QUERY_WEB_RE = /\b(2024|2025|2026|latest|current|today|compare|average|statistics|how many|why does)\b/i;

export function isEspressoUnsupportedRequestError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const r = err as { status?: unknown; code?: unknown; message?: unknown };
  const msg = typeof r.message === 'string' ? r.message.toLowerCase() : '';
  return r.status === 422 || r.code === 'unsupported_request' || msg.includes('422') || msg.includes('unsupported_request');
}

export function buildSafeSlug(title: string, idSuffix: string): string {
  const base = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 44);
  const idToken = idSuffix.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 18) || 'plate001';
  const combined = `${base || 'plate'}-${idToken}`.slice(0, 64).replace(/-+$/g, '');
  return combined.length >= 3 ? combined : `plate-${idToken}`;
}

export function toSafeProblemDetails(err: unknown, instance: string): ProblemDetails {
  const rec = typeof err === 'object' && err !== null ? (err as Record<string, unknown>) : null;
  const status = clampErrorStatus(rec?.['status'], 502);
  const rawCode = rec?.['code'];
  const code = typeof rawCode === 'string' && /^[a-z0-9_-]{2,64}$/i.test(rawCode) ? rawCode : 'generation_error';
  const rawRetry = rec?.['retryAfterSeconds'];
  const retryAfterSeconds = typeof rawRetry === 'number' && Number.isFinite(rawRetry) && rawRetry > 0 ? Math.max(1, Math.ceil(rawRetry)) : undefined;
  const detail =
    status === 429 ? 'The vector generator is currently busy. Please retry shortly.'
    : status === 422 ? 'The request could not be converted into a drawable vector picture. Try naming a specific object, diagram, chart, or map.'
    : status === 503 ? 'An upstream service is temporarily unavailable.'
    : err instanceof AppError && err.exposeDetail ? err.message
    : 'Could not complete tactile plate generation.';

  return {
    type: `https://fingertip.app/problems/${code}`,
    title: status >= 500 ? 'Upstream Generation Error' : 'Request Error',
    status, detail, instance, code,
    ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
  };
}

function throwIfAborted(signal: AbortSignal): void {
  if (!signal.aborted) return;
  const err = new Error('Explore stream aborted by client.');
  err.name = 'AbortError';
  throw err;
}

async function runExplorePipeline(
  deps: ExploreRouteDeps, payload: BlindExploreRequest, startedAtMs: number,
  signal: AbortSignal, emit: (event: ExploreSseEvent) => Promise<void>
): Promise<void> {
  const emitStage = (stage: 'analyze' | 'ground' | 'espresso' | 'sanitize' | 'bind', detail: string) =>
    emit({ type: 'stage', stage, elapsedMs: Date.now() - startedAtMs, detail });

  throwIfAborted(signal);
  await emitStage('analyze', 'Preparing tactile illustration prompt.');

  let citations: VerifiedCitation[] = [];
  let liveSnippets: string[] = [];
  if (payload.includeLiveWeb && EXPLORE_WEB_RE.test(payload.prompt)) {
    await emitStage('ground', 'Verifying live context via Tavily.');
    const bundle = await deps.tavily.searchParallelContext(payload.prompt, { language: 'en', timeRange: 'year', includeExtract: true, signal });
    throwIfAborted(signal);
    citations = bundle.citations;
    liveSnippets = bundle.extractedExcerpt ? [bundle.extractedExcerpt, ...bundle.summarySnippets] : bundle.summarySnippets;
    if (citations.length > 0) await emit({ type: 'citations', citations });
  }

  const compiled = await deps.gemini.compileEspressoPrompt({
    userPrompt: payload.prompt, language: 'en', appLocale: 'en', labels: payload.labels, liveContextSnippets: liveSnippets, signal,
  });
  throwIfAborted(signal);
  await emitStage('espresso', 'Generating tactile outline plate via F13 Espresso.');

  const allowPhoto = payload.photo && (compiled.kind === 'drawing' || compiled.kind === 'diagram');
  const runEspresso = (prompt: string) => deps.generateEspresso({ prompt, labels: payload.labels, language: 'en', photo: allowPhoto, signal });
  let espressoResult: EspressoGenerateResult;
  try {
    espressoResult = await runEspresso(compiled.prompt);
  } catch (err) {
    throwIfAborted(signal);
    if (!isEspressoUnsupportedRequestError(err)) throw err;
    deps.logger?.info?.({ path: '/api/explore' }, 'Espresso returned 422; auto-rephrasing prompt once via Gemini');
    const rephrased = await deps.gemini.rephraseRejectedEspressoPrompt(compiled.prompt, { signal });
    throwIfAborted(signal);
    espressoResult = await runEspresso(rephrased);
  }
  throwIfAborted(signal);
  await emitStage('sanitize', 'Sanitizing SVG geometry and extracting semantic clusters.');

  const plateId = `pl_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const sanitized = deps.sanitizeSvg(espressoResult.svg, { diagramId: plateId });
  await emitStage('bind', 'Binding tactile regions, flow paths, and audio signature.');

  const livingAid = await deps.gemini.bindLivingAidSpec({
    title: compiled.title, prompt: compiled.prompt, kind: compiled.kind, appLocale: 'en',
    viewBox: sanitized.viewBox, clusterSummaryJson: sanitized.clusterSummaryJson,
    clusters: sanitized.clusters, textLabels: sanitized.textLabels,
    photoBytes: espressoResult.photoBytes ?? null, citations, signal,
  });
  throwIfAborted(signal);

  const photoUrl = espressoResult.photoBytes?.byteLength && deps.savePhotoBytes
    ? await deps.savePhotoBytes(espressoResult.photoBytes, plateId) : null;

  const plate: TactilePlate = {
    id: plateId, slug: buildSafeSlug(compiled.title, plateId), title: compiled.title, prompt: payload.prompt,
    kind: compiled.kind, category: inferPlateCategory(compiled.kind, payload.prompt), language: 'en',
    svg: sanitized.svg, viewBox: sanitized.viewBox, photoUrl,
    ...(espressoResult.photoWidth !== undefined ? { photoWidth: espressoResult.photoWidth } : {}),
    ...(espressoResult.photoHeight !== undefined ? { photoHeight: espressoResult.photoHeight } : {}),
    livingAid, citations, isPublic: false, isSeeded: false,
    generationMs: espressoResult.generationMs ?? (Date.now() - startedAtMs), createdAt: new Date().toISOString(),
  };

  throwIfAborted(signal);
  await deps.savePlate(plate);
  await emit({ type: 'plate_ready', plate });
}

function handleExploreSse(c: Context, deps: ExploreRouteDeps, payload: BlindExploreRequest) {
  const startedAtMs = Date.now();
  c.header('Content-Type', 'text/event-stream; charset=utf-8');
  c.header('Cache-Control', 'no-cache, no-transform');
  c.header('Connection', 'keep-alive');
  c.header('X-Accel-Buffering', 'no');

  return streamSSE(c, async (stream) => {
    const ac = new AbortController();
    const emit = async (event: ExploreSseEvent): Promise<void> => {
      if (!stream.aborted && !stream.closed && !ac.signal.aborted) {
        await stream.writeSSE({ event: event.type, data: JSON.stringify(event) });
      }
    };
    const heartbeat = setInterval(() => {
      if (!stream.aborted && !stream.closed) void stream.write(': ping\n\n').catch(() => undefined);
    }, 5_000);
    stream.onAbort(() => { clearInterval(heartbeat); ac.abort(new Error('Client disconnected from explore SSE stream')); });

    try {
      await runExplorePipeline(deps, payload, startedAtMs, ac.signal, emit);
      await emit({ type: 'done', elapsedMs: Date.now() - startedAtMs });
    } catch (err) {
      if (ac.signal.aborted || stream.aborted) {
        deps.logger?.debug?.({ path: '/api/explore' }, 'Explore SSE cancelled after client disconnect');
        return;
      }
      deps.logger?.error?.({ path: '/api/explore', reason: err instanceof Error ? err.message : 'explore_stream_failed' }, 'Explore SSE pipeline failed');
      await emit({ type: 'error', problem: toSafeProblemDetails(err, '/api/explore') });
      await emit({ type: 'done', elapsedMs: Date.now() - startedAtMs });
    } finally {
      clearInterval(heartbeat);
    }
  });
}

export function registerExploreRoutes(app: Hono, deps: ExploreRouteDeps): void {
  app.post(
    '/api/explore',
    boundedBodyLimit(64 * 1024, 'Explore text payload exceeds 64 KB limit.'),
    requireJudgeUnlock(deps.isJudgeAuthorized, 'Unlock judge access before running live generation.'),
    zValidator('json', blindExploreRequestSchema, zodProblemHook({ title: 'Invalid explore request', detail: 'Provide a valid prompt, language, and generation options.' })),
    (c) => handleExploreSse(c, deps, c.req.valid('json'))
  );

  app.post(
    '/api/explore/query',
    boundedBodyLimit(32 * 1024, 'Query payload exceeds 32 KB limit.'),
    requireJudgeUnlock(deps.isJudgeAuthorized, 'Unlock judge access before running live voice queries.'),
    zValidator('json', fingerQueryRequestSchema, zodProblemHook({ title: 'Invalid finger query', detail: 'Provide a valid plateId and question.' })),
    async (c) => {
      const payload = c.req.valid('json');
      const plate = await deps.getPlateById(payload.plateId);
      if (!plate) {
        return problemResponse(c, {
          type: 'https://fingertip.app/problems/not-found', title: 'Plate not found', status: 404,
          detail: 'The requested tactile plate could not be found.', instance: c.req.path, code: 'plate_not_found',
        });
      }
      const liveCitations = QUERY_WEB_RE.test(payload.question)
        ? (await deps.tavily.searchQuestionContext(payload.question, plate.title, 'en')).citations : [];
      const response: FingerQueryResponse = await deps.gemini.answerFingerQuery({
        plate, question: payload.question, language: 'en', activeRegionId: payload.activeRegionId,
        pointerNorm: payload.pointerNorm, previousInteractionId: payload.previousInteractionId, liveCitations,
      });
      return c.json(response, 200);
    }
  );
}
