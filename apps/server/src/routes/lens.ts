import { randomUUID } from 'node:crypto';
import type { Context, Hono, MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { zValidator } from '@hono/zod-validator';
import {
  ESPRESSO_LIMITS,
  buildBraillePlateRegions,
  compileBrailleCells,
  decodeBase64ToBytes,
  detectImageMagicBytes,
  lensAnalyzeRequestSchema,
  lensUpgradeRequestSchema,
  renderMacroBraillePlateSvg,
  stripImageDataUrlPrefix,
  type AppLocale,
  type BrailleDocument,
  type DetectedImageMime,
  type LensAnalyzeResponse,
  type TactilePlate,
} from '@fingertip/shared';
import { problemResponse } from '../app.js';
import {
  inferPlateCategory,
  type BrailleExtractResult,
  type CompiledEspressoPrompt,
  type GeminiTriadService,
} from '../services/gemini.js';
import {
  buildSafeSlug,
  isEspressoUnsupportedRequestError,
  toSafeProblemDetails,
  type EspressoGenerateRequest,
  type EspressoGenerateResult,
  type RouteLogger,
  type SanitizedSvgSummary,
} from './explore.js';

const LENS_UPGRADE_MAX_BODY_BYTES = 32 * 1024;

export interface SaveCaptureInput {
  readonly bytes: Uint8Array;
  readonly mimeType: DetectedImageMime;
  readonly prompt?: string;
}

export interface StoredCaptureRecord {
  readonly captureId: string;
  readonly bytes: Uint8Array;
  readonly mimeType: DetectedImageMime;
  readonly prompt?: string;
  readonly createdAt?: string;
}

export interface LensRouteDeps {
  readonly gemini: GeminiTriadService;
  readonly generateEspresso: (input: EspressoGenerateRequest) => Promise<EspressoGenerateResult>;
  readonly sanitizeSvg: (
    rawSvg: string,
    options?: { readonly diagramId?: string; readonly allowInternalMarkers?: boolean }
  ) => SanitizedSvgSummary;
  readonly savePlate: (plate: TactilePlate) => Promise<void> | void;
  readonly saveCapture: (input: SaveCaptureInput) => Promise<string> | string;
  readonly getCapture: (
    captureId: string
  ) => Promise<StoredCaptureRecord | null> | StoredCaptureRecord | null;
  readonly savePhotoBytes?: (
    bytes: Uint8Array,
    plateId: string
  ) => Promise<string | null> | string | null;
  readonly rateLimit?: MiddlewareHandler;
  readonly isJudgeAuthorized?: (c: Context) => boolean;
  readonly logger?: RouteLogger;
}

async function buildAndSaveBraillePlate(params: {
  readonly deps: LensRouteDeps;
  readonly extracted: BrailleExtractResult;
  readonly prompt?: string;
  readonly startedAtMs: number;
}): Promise<{ readonly plate: TactilePlate; readonly brailleDocument: BrailleDocument }> {
  const { deps, extracted, prompt, startedAtMs } = params;
  const brailleDocument: BrailleDocument = {
    fullText: extracted.fullText,
    language: extracted.language,
    blocks: extracted.blocks,
  };

  const layout = compileBrailleCells(extracted.fullText, {
    locale: extracted.language,
    includeCapitalSign: true,
  });
  const initialCells = layout.cells.slice(0, 1);
  const rawBrailleSvg = renderMacroBraillePlateSvg(initialCells, {
    cellsPerFrame: 1,
    showEmptySockets: true,
  });

  const plateId = `pl_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const sanitized = deps.sanitizeSvg(rawBrailleSvg, { diagramId: plateId });
  const svgIdPrefix = `ft_${plateId.slice(0, 16)}_`;
  const rawRegions = buildBraillePlateRegions(initialCells, {
    cellsPerFrame: 1,
    locale: extracted.language,
  });
  const prefixedRegions = rawRegions.map((region) => ({
    ...region,
    pathIds: region.pathIds.map((rawPathId) =>
      rawPathId.startsWith(svgIdPrefix) ? rawPathId : `${svgIdPrefix}${rawPathId}`
    ),
  }));

  const firstBlock = extracted.blocks.at(0);
  const plateTitle =
    firstBlock?.label.trim().slice(0, 120) ||
    extracted.headline.trim().slice(0, 120) ||
    prompt?.trim().slice(0, 120) ||
    (extracted.language === 'de' ? 'Blindenschrift-Text' : 'Braille Text');
  const plateTitleDe = firstBlock?.labelDe?.trim().slice(0, 120);

  const plate: TactilePlate = {
    id: plateId,
    slug: buildSafeSlug(plateTitle, plateId),
    title: plateTitle,
    ...(plateTitleDe ? { titleDe: plateTitleDe } : {}),
    prompt:
      prompt?.trim() ||
      (extracted.language === 'de' ? 'Kamera-zu-Blindenschrift' : 'Picture to Braille'),
    kind: 'braille',
    category: inferPlateCategory('braille', prompt ?? plateTitle),
    language: extracted.language,
    svg: sanitized.svg,
    viewBox: sanitized.viewBox,
    photoUrl: null,
    livingAid: {
      mode: 'braille',
      flowPaths: [],
      strings: [],
      chartLut: [],
      comparisonMarkers: [],
      regions: prefixedRegions,
      overviewSummary: extracted.overviewSummary,
      overviewSummaryDe: extracted.overviewSummaryDe,
    },
    brailleDocument,
    citations: [],
    isPublic: false,
    isSeeded: false,
    generationMs: Date.now() - startedAtMs,
    createdAt: new Date().toISOString(),
  };

  await deps.savePlate(plate);
  return { plate, brailleDocument };
}

async function buildAndSaveEspressoPlate(params: {
  readonly deps: LensRouteDeps;
  readonly compiled: CompiledEspressoPrompt;
  readonly espressoResult: EspressoGenerateResult;
  readonly resolvedKind: Exclude<TactilePlate['kind'], 'scene_polygons'>;
  readonly language: TactilePlate['language'];
  readonly appLocale: AppLocale;
  readonly startedAtMs: number;
}): Promise<TactilePlate> {
  const { deps, compiled, espressoResult, resolvedKind, language, appLocale, startedAtMs } = params;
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

  const livingAid = await deps.gemini.bindLivingAidSpec({
    title: compiled.title,
    prompt: compiled.prompt,
    kind: resolvedKind,
    appLocale,
    viewBox: sanitized.viewBox,
    clusterSummaryJson: sanitized.clusterSummaryJson,
    clusters: sanitized.clusters,
    textLabels: sanitized.textLabels,
    photoBytes: espressoResult.photoBytes ?? null,
  });

  const plate: TactilePlate = {
    id: plateId,
    slug: buildSafeSlug(compiled.title, plateId),
    title: compiled.title,
    ...(compiled.titleDe ? { titleDe: compiled.titleDe } : {}),
    prompt: compiled.prompt,
    kind: resolvedKind,
    category: inferPlateCategory(resolvedKind, compiled.prompt),
    language,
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
    citations: [],
    isPublic: false,
    isSeeded: false,
    generationMs: espressoResult.generationMs ?? Date.now() - startedAtMs,
    createdAt: new Date().toISOString(),
  };

  await deps.savePlate(plate);
  return plate;
}

export function registerLensRoutes(app: Hono, deps: LensRouteDeps): void {
  app.use(
    '/api/lens/analyze',
    bodyLimit({
      maxSize: ESPRESSO_LIMITS.MAX_BODY_BYTES,
      onError: (c) =>
        problemResponse(c, {
          type: 'https://fingertip.app/problems/payload-too-large',
          title: 'Payload Too Large',
          status: 413,
          detail: 'Camera capture payload exceeds the 8 MB limit.',
          instance: c.req.path,
          code: 'payload_too_large',
        }),
    })
  );
  if (deps.rateLimit) {
    app.use('/api/lens/analyze', deps.rateLimit);
  }

  app.post(
    '/api/lens/analyze',
    zValidator('json', lensAnalyzeRequestSchema, (result, c) => {
      if (!result.success) {
        return problemResponse(c, {
          type: 'https://fingertip.app/problems/invalid-image',
          title: 'Invalid camera image',
          status: 400,
          detail:
            'Provide a base64-encoded PNG, JPEG, or WebP image within 5 MB. Remote URLs and SVG uploads are rejected.',
          instance: c.req.path,
          code: 'invalid_image',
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
          detail: 'Unlock judge access before running live camera analysis.',
          instance: c.req.path,
          code: 'judge_unlock_required',
        });
      }

      const startedAtMs = Date.now();
      const payload = c.req.valid('json');
      const decodedBytes = decodeBase64ToBytes(payload.imageBase64);
      const verifiedMime = decodedBytes ? detectImageMagicBytes(decodedBytes) : null;

      if (!decodedBytes || !verifiedMime) {
        return problemResponse(c, {
          type: 'https://fingertip.app/problems/invalid-image',
          title: 'Unsupported image format',
          status: 400,
          detail: 'Image magic bytes must match PNG, JPEG, or WebP within 5 MB.',
          instance: c.req.path,
          code: 'invalid_image_bytes',
        });
      }

      const cleanBase64 = stripImageDataUrlPrefix(payload.imageBase64).replace(/\s+/g, '');

      // Store opaque server-side capture so raw base64 is never passed in LLM tool args
      const captureId = await deps.saveCapture({
        bytes: decodedBytes,
        mimeType: verifiedMime,
        prompt: payload.prompt,
      });

      try {
        if (payload.mode === 'braille') {
          const [decision, extracted] = await Promise.all([
            deps.gemini.evaluateDecisionGate({
              prompt: payload.prompt,
              image: { base64: cleanBase64, mimeType: verifiedMime },
              fallbackLocale: payload.appLocale,
            }),
            deps.gemini.extractTextForBraille({
              base64: cleanBase64,
              mimeType: verifiedMime,
              prompt: payload.prompt,
              appLocale: payload.appLocale,
            }),
          ]);

          const { plate, brailleDocument } = await buildAndSaveBraillePlate({
            deps,
            extracted,
            prompt: payload.prompt,
            startedAtMs,
          });

          const response: LensAnalyzeResponse = {
            captureId,
            lane: 'lane_1_voice',
            frameQuality: decision.frameQuality ?? 'good',
            ...(decision.coachingTip ? { coachingTip: decision.coachingTip } : {}),
            headline: extracted.headline,
            plate,
            canUpgradeToEspresso: false,
            suggestedUpgradeMode: 'none',
            hasReadableText: extracted.fullText.trim().length > 0,
            brailleDocument,
          };

          return c.json(response, 200);
        }

        if (payload.mode === 'espresso_ref') {
          // 1-step direct F13 Espresso Reference-Image Drawing flow (Lane 3a)
          const [decision, compiled] = await Promise.all([
            deps.gemini.evaluateDecisionGate({
              prompt: payload.prompt,
              image: { base64: cleanBase64, mimeType: verifiedMime },
              fallbackLocale: payload.appLocale,
            }),
            deps.gemini.compileEspressoPrompt({
              userPrompt: payload.prompt,
              image: { base64: cleanBase64, mimeType: verifiedMime },
              targetMode: 'espresso_ref',
              language: payload.language,
              appLocale: payload.appLocale,
              labels: false,
            }),
          ]);

          const espressoResult = await deps.generateEspresso({
            prompt: compiled.prompt,
            labels: false,
            language: payload.language,
            photo: true,
            referenceImage: {
              bytes: decodedBytes,
              mimeType: verifiedMime,
            },
          });

          const plate = await buildAndSaveEspressoPlate({
            deps,
            compiled,
            espressoResult,
            resolvedKind: 'drawing',
            language: payload.language,
            appLocale: payload.appLocale,
            startedAtMs,
          });

          const displayTitle =
            payload.appLocale === 'de' ? compiled.titleDe || compiled.title : compiled.title;
          const headline =
            payload.appLocale === 'de'
              ? `${displayTitle} als Tastzeichnung bereit. Fahre über den Umriss und zoome für Details.`
              : `${displayTitle} tactile drawing ready. Sweep the contour and pinch to zoom for details.`;

          const response: LensAnalyzeResponse = {
            captureId,
            lane: 'lane_3a_ref_drawing',
            frameQuality: decision.frameQuality ?? 'good',
            ...(decision.coachingTip ? { coachingTip: decision.coachingTip } : {}),
            headline,
            plate,
            canUpgradeToEspresso: false,
            suggestedUpgradeMode: 'none',
          };

          return c.json(response, 200);
        }

        let decision;
        let segmented;
        if (payload.mode === 'auto') {
          decision = await deps.gemini.evaluateDecisionGate({
            prompt: payload.prompt,
            image: { base64: cleanBase64, mimeType: verifiedMime },
            fallbackLocale: payload.appLocale,
          });

          if (decision.lane === 'lane_1_voice') {
            const extracted = await deps.gemini.extractTextForBraille({
              base64: cleanBase64,
              mimeType: verifiedMime,
              prompt: payload.prompt,
              appLocale: payload.appLocale,
            });
            const { plate, brailleDocument } = await buildAndSaveBraillePlate({
              deps,
              extracted,
              prompt: payload.prompt,
              startedAtMs,
            });

            const response: LensAnalyzeResponse = {
              captureId,
              lane: 'lane_1_voice',
              frameQuality: decision.frameQuality ?? 'good',
              ...(decision.coachingTip ? { coachingTip: decision.coachingTip } : {}),
              headline: extracted.headline,
              plate,
              canUpgradeToEspresso: false,
              suggestedUpgradeMode: 'none',
              hasReadableText: extracted.fullText.trim().length > 0,
              brailleDocument,
            };

            return c.json(response, 200);
          }

          segmented = await deps.gemini.segmentScenePolygons({
            base64: cleanBase64,
            mimeType: verifiedMime,
            prompt: payload.prompt,
            appLocale: payload.appLocale,
          });
        } else {
          [decision, segmented] = await Promise.all([
            deps.gemini.evaluateDecisionGate({
              prompt: payload.prompt,
              image: { base64: cleanBase64, mimeType: verifiedMime },
              fallbackLocale: payload.appLocale,
            }),
            deps.gemini.segmentScenePolygons({
              base64: cleanBase64,
              mimeType: verifiedMime,
              prompt: payload.prompt,
              appLocale: payload.appLocale,
            }),
          ]);
        }

        const plateId = `pl_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
        const sanitized = deps.sanitizeSvg(segmented.rawSvg, { diagramId: plateId });
        const svgIdPrefix = `ft_${plateId.slice(0, 16)}_`;
        const prefixedRegions = segmented.regions.map((region) => ({
          ...region,
          pathIds: region.pathIds.map((rawPathId) =>
            rawPathId.startsWith(svgIdPrefix) ? rawPathId : `${svgIdPrefix}${rawPathId}`
          ),
        }));

        const plateTitle =
          segmented.objectCaption?.trim().slice(0, 120) ||
          payload.prompt?.trim().slice(0, 120) ||
          (payload.appLocale === 'de' ? 'Kameraszene 1:1' : 'Live Scene Geometry');

        const plate: TactilePlate = {
          id: plateId,
          slug: buildSafeSlug(plateTitle, plateId),
          title: plateTitle,
          prompt: payload.prompt ?? 'Static camera scene geometry',
          kind: 'scene_polygons',
          category: 'lens',
          language: payload.language,
          svg: sanitized.svg,
          viewBox: sanitized.viewBox,
          photoUrl: null,
          livingAid: {
            mode: 'hazard_scene',
            flowPaths: [],
            strings: [],
            chartLut: [],
            comparisonMarkers: [],
            regions: prefixedRegions,
            overviewSummary: segmented.overviewSummary,
            overviewSummaryDe: segmented.overviewSummaryDe,
          },
          citations: [],
          isPublic: false,
          isSeeded: false,
          generationMs: Date.now() - startedAtMs,
          createdAt: new Date().toISOString(),
        };

        await deps.savePlate(plate);

        // Geometry Truth Rule: personal tabletop/stove hazards remain 1:1 polygons
        let suggestedUpgradeMode: LensAnalyzeResponse['suggestedUpgradeMode'] = 'none';
        if (payload.mode === 'polygons' || segmented.hasHazard || decision.lane === 'lane_2_polygons') {
          suggestedUpgradeMode = 'none';
        } else if (payload.mode === 'espresso_diagram') {
          suggestedUpgradeMode = 'espresso_diagram';
        } else if (decision.lane === 'lane_3a_ref_drawing') {
          suggestedUpgradeMode = 'espresso_ref';
        } else if (decision.lane === 'lane_3b_text_espresso') {
          suggestedUpgradeMode = 'espresso_diagram';
        } else {
          suggestedUpgradeMode = segmented.suggestedUpgradeMode;
        }

        const hasReadableText =
          segmented.regions.some((region) => region.role === 'text') ||
          decision.lane === 'lane_1_voice';

        const response: LensAnalyzeResponse = {
          captureId,
          lane: segmented.hasHazard ? 'lane_2_polygons' : decision.lane,
          frameQuality: decision.frameQuality ?? 'good',
          ...(decision.coachingTip ? { coachingTip: decision.coachingTip } : {}),
          headline: segmented.headline,
          plate,
          canUpgradeToEspresso: suggestedUpgradeMode !== 'none',
          suggestedUpgradeMode,
          hasReadableText,
        };

        return c.json(response, 200);
      } catch (err) {
        deps.logger?.error?.(
          {
            path: '/api/lens/analyze',
            mode: payload.mode,
            reason: err instanceof Error ? err.message : 'lens_analyze_failed',
          },
          'Lens scene analysis failed'
        );
        return problemResponse(c, toSafeProblemDetails(err, c.req.path));
      }
    }
  );

  app.use(
    '/api/lens/upgrade',
    bodyLimit({
      maxSize: LENS_UPGRADE_MAX_BODY_BYTES,
      onError: (c) =>
        problemResponse(c, {
          type: 'https://fingertip.app/problems/payload-too-large',
          title: 'Payload Too Large',
          status: 413,
          detail: 'Upgrade request exceeds 32 KB limit.',
          instance: c.req.path,
          code: 'payload_too_large',
        }),
    })
  );
  if (deps.rateLimit) {
    app.use('/api/lens/upgrade', deps.rateLimit);
  }

  app.post(
    '/api/lens/upgrade',
    zValidator('json', lensUpgradeRequestSchema, (result, c) => {
      if (!result.success) {
        return problemResponse(c, {
          type: 'https://fingertip.app/problems/validation-error',
          title: 'Invalid lens upgrade request',
          status: 400,
          detail: 'Provide a valid captureId and upgrade mode.',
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
          detail: 'Unlock judge access before upgrading a camera capture.',
          instance: c.req.path,
          code: 'judge_unlock_required',
        });
      }

      const startedAtMs = Date.now();
      const payload = c.req.valid('json');
      const capture = await deps.getCapture(payload.captureId);

      if (!capture) {
        return problemResponse(c, {
          type: 'https://fingertip.app/problems/capture-not-found',
          title: 'Capture not found',
          status: 404,
          detail: 'The referenced camera capture has expired or does not exist.',
          instance: c.req.path,
          code: 'capture_not_found',
        });
      }

      const verifiedMime = detectImageMagicBytes(capture.bytes);
      if (!verifiedMime) {
        return problemResponse(c, {
          type: 'https://fingertip.app/problems/invalid-image',
          title: 'Invalid stored capture',
          status: 400,
          detail: 'Stored capture failed image magic-byte verification.',
          instance: c.req.path,
          code: 'invalid_capture_bytes',
        });
      }

      const captureBase64 = Buffer.from(capture.bytes).toString('base64');

      try {
        if (payload.mode === 'braille') {
          const extracted = await deps.gemini.extractTextForBraille({
            base64: captureBase64,
            mimeType: verifiedMime,
            prompt: payload.caption ?? capture.prompt,
            appLocale: payload.appLocale,
          });
          const { plate } = await buildAndSaveBraillePlate({
            deps,
            extracted,
            prompt: payload.caption ?? capture.prompt,
            startedAtMs,
          });
          return c.json({ plate }, 200);
        }

        const compiled = await deps.gemini.compileEspressoPrompt({
          userPrompt: payload.caption ?? capture.prompt,
          image: { base64: captureBase64, mimeType: verifiedMime },
          targetMode: payload.mode,
          language: payload.language,
          appLocale: payload.appLocale,
          labels: payload.labels,
        });

        let espressoResult: EspressoGenerateResult;
        if (payload.mode === 'espresso_ref') {
          // Lane 3a: Reference-Image Drawing (always returns a Drawing of the photo)
          espressoResult = await deps.generateEspresso({
            prompt: compiled.prompt,
            labels: payload.labels,
            language: payload.language,
            photo: payload.photo,
            referenceImage: {
              bytes: capture.bytes,
              mimeType: verifiedMime,
            },
          });
        } else {
          // Lane 3b: Text-Only Espresso for photographed textbook diagrams, charts, or maps
          // NEVER attach referenceImage here because reference images force Drawing mode
          const allowPhoto =
            payload.photo && (compiled.kind === 'drawing' || compiled.kind === 'diagram');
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
            const rephrased = await deps.gemini.rephraseRejectedEspressoPrompt(compiled.prompt);
            espressoResult = await deps.generateEspresso({
              prompt: rephrased,
              labels: payload.labels,
              language: payload.language,
              photo: allowPhoto,
            });
          }
        }

        const resolvedKind = payload.mode === 'espresso_ref' ? 'drawing' : compiled.kind;
        const plate = await buildAndSaveEspressoPlate({
          deps,
          compiled,
          espressoResult,
          resolvedKind,
          language: payload.language,
          appLocale: payload.appLocale,
          startedAtMs,
        });

        return c.json({ plate }, 200);
      } catch (err) {
        deps.logger?.error?.(
          {
            path: '/api/lens/upgrade',
            mode: payload.mode,
            reason: err instanceof Error ? err.message : 'lens_upgrade_failed',
          },
          'Lens upgrade failed'
        );
        return problemResponse(c, toSafeProblemDetails(err, c.req.path));
      }
    }
  );
}
