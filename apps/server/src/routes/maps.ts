import { randomUUID } from 'node:crypto';
import type { Context, Hono, MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { zValidator } from '@hono/zod-validator';
import {
  mapsPrewalkRequestSchema,
  type AppLocale,
  type MapsPrewalkResponse,
  type TactilePlate,
} from '@fingertip/shared';
import { problemResponse } from '../app.js';
import type { GeminiTriadService } from '../services/gemini.js';
import type { TavilyService } from '../services/tavily.js';
import {
  buildSafeSlug,
  isEspressoUnsupportedRequestError,
  toSafeProblemDetails,
  type EspressoGenerateRequest,
  type EspressoGenerateResult,
  type RouteLogger,
  type SanitizedSvgSummary,
} from './explore.js';

const MAPS_MAX_BODY_BYTES = 32 * 1024;

export interface MapsRouteDeps {
  readonly gemini: GeminiTriadService;
  readonly tavily: TavilyService;
  readonly generateEspresso: (input: EspressoGenerateRequest) => Promise<EspressoGenerateResult>;
  readonly sanitizeSvg: (
    rawSvg: string,
    options?: { readonly diagramId?: string; readonly allowInternalMarkers?: boolean }
  ) => SanitizedSvgSummary;
  readonly savePlate: (plate: TactilePlate) => Promise<void> | void;
  readonly rateLimit?: MiddlewareHandler;
  readonly isJudgeAuthorized?: (c: Context) => boolean;
  readonly logger?: RouteLogger;
}

function buildPrewalkSafetyNotice(locale: AppLocale): string {
  if (locale === 'de') {
    return 'Vorab-Orientierungskarte für die mentale Planung vor dem Losgehen. Nicht für Echtzeit-Straßenüberquerungen oder bewegliche Hindernisse verwenden. Ortsdaten unterstützt durch Google Maps.';
  }
  return 'Pre-walk cognitive orientation map for planning before you walk. Never use for real-time street crossing or moving-obstacle avoidance. Place grounding powered by Google Maps.';
}

export function registerMapsRoutes(app: Hono, deps: MapsRouteDeps): void {
  app.use(
    '/api/maps/prewalk',
    bodyLimit({
      maxSize: MAPS_MAX_BODY_BYTES,
      onError: (c) =>
        problemResponse(c, {
          type: 'https://fingertip.app/problems/payload-too-large',
          title: 'Payload Too Large',
          status: 413,
          detail: 'Pre-walk map request exceeds 32 KB limit.',
          instance: c.req.path,
          code: 'payload_too_large',
        }),
    })
  );
  if (deps.rateLimit) {
    app.use('/api/maps/prewalk', deps.rateLimit);
  }

  app.post(
    '/api/maps/prewalk',
    zValidator('json', mapsPrewalkRequestSchema, (result, c) => {
      if (!result.success) {
        return problemResponse(c, {
          type: 'https://fingertip.app/problems/validation-error',
          title: 'Invalid pre-walk map request',
          status: 400,
          detail: 'Provide a destination name and supported language.',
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
          detail: 'Unlock judge access before generating live pre-walk maps.',
          instance: c.req.path,
          code: 'judge_unlock_required',
        });
      }

      const startedAtMs = Date.now();
      const payload = c.req.valid('json');
      const safetyNotice = buildPrewalkSafetyNotice(payload.appLocale);

      try {
        const [mapPlan, bvgResult] = await Promise.all([
          deps.gemini.planPrewalkMap({
            destination: payload.destination,
            origin: payload.origin,
            appLocale: payload.appLocale,
          }),
          payload.includeLiveAlerts
            ? deps.tavily.searchBerlinBvgAlerts(payload.destination)
            : Promise.resolve({ alerts: [], citations: [] }),
        ]);

        // Text-only Espresso map generation (maps never use reference images or photo: true)
        let espressoResult: EspressoGenerateResult;
        try {
          espressoResult = await deps.generateEspresso({
            prompt: mapPlan.espressoPrompt,
            labels: false,
            language: payload.language,
            photo: false,
          });
        } catch (firstErr) {
          if (!isEspressoUnsupportedRequestError(firstErr)) {
            throw firstErr;
          }
          const fallbackMapPrompt = `map of Berlin with ${payload.destination} marked`;
          espressoResult = await deps.generateEspresso({
            prompt: fallbackMapPrompt,
            labels: false,
            language: payload.language,
            photo: false,
          });
        }

        const plateId = `pl_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
        const sanitized = deps.sanitizeSvg(espressoResult.svg, { diagramId: plateId });

        const livingAid = await deps.gemini.bindLivingAidSpec({
          title: mapPlan.title,
          prompt: mapPlan.espressoPrompt,
          kind: 'map',
          appLocale: payload.appLocale,
          viewBox: sanitized.viewBox,
          clusterSummaryJson: sanitized.clusterSummaryJson,
          clusters: sanitized.clusters,
          textLabels: sanitized.textLabels,
          photoBytes: null,
          citations: bvgResult.citations,
        });

        const plate: TactilePlate = {
          id: plateId,
          slug: buildSafeSlug(mapPlan.title, plateId),
          title: mapPlan.title,
          prompt: mapPlan.espressoPrompt,
          kind: 'map',
          category: 'maps',
          language: payload.language,
          svg: sanitized.svg,
          viewBox: sanitized.viewBox,
          photoUrl: null,
          livingAid: {
            ...livingAid,
            mode: 'map',
            overviewSummary: mapPlan.overviewSummary || livingAid.overviewSummary,
            overviewSummaryDe: mapPlan.overviewSummaryDe || livingAid.overviewSummaryDe,
          },
          citations: bvgResult.citations,
          transitAlerts: bvgResult.alerts,
          isPublic: false,
          isSeeded: false,
          generationMs: espressoResult.generationMs ?? Date.now() - startedAtMs,
          createdAt: new Date().toISOString(),
        };

        await deps.savePlate(plate);

        const response: MapsPrewalkResponse = {
          safetyNotice,
          plate,
          landmarks: mapPlan.landmarks.map((lm) => ({
            name: lm.name,
            clockBearing: lm.clockBearing,
            distanceHint: lm.distanceHint,
            note: lm.note,
          })),
          transitAlerts: bvgResult.alerts,
          citations: bvgResult.citations,
          mapsGroundingChunks: mapPlan.mapsGroundingChunks,
        };

        return c.json(response, 200);
      } catch (err) {
        deps.logger?.error?.(
          {
            path: '/api/maps/prewalk',
            reason: err instanceof Error ? err.message : 'maps_prewalk_failed',
          },
          'Pre-walk map generation failed'
        );
        return problemResponse(c, toSafeProblemDetails(err, c.req.path));
      }
    }
  );
}
