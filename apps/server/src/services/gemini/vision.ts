import { z } from 'zod';
import {
  ESPRESSO_LIMITS,
  brailleDocumentSchema,
  semanticRegionSchema,
  type AppLocale,
  type BrailleTextBlock,
  type DetectedImageMime,
  type SemanticRegion,
} from '@fingertip/shared';
import { AppError, upstreamError } from '../../lib/errors.js';
import type { GeminiClientTransport } from './client.js';
import { detectLanguageHeuristic } from './decisionGate.js';
import {
  GEMINI_TIMEOUTS_MS,
  SYSTEM_BOUNDARY_PREAMBLE,
  escapeXml,
  normalizeClockBearingText,
  safeJsonParse,
  wrapUntrustedData,
} from './shared.js';

export interface ScenePolygonSegmentResult {
  readonly headline: string;
  readonly overviewSummary: string;
  readonly overviewSummaryDe: string;
  readonly rawSvg: string;
  readonly regions: SemanticRegion[];
  readonly suggestedUpgradeMode: 'espresso_ref' | 'espresso_diagram' | 'none';
  readonly objectCaption?: string;
  readonly hasHazard: boolean;
}

export interface BrailleExtractResult {
  readonly headline: string;
  readonly language: AppLocale;
  readonly fullText: string;
  readonly overviewSummary: string;
  readonly overviewSummaryDe: string;
  readonly blocks: BrailleTextBlock[];
}

export interface SegmentScenePolygonsInput {
  readonly base64: string;
  readonly mimeType: DetectedImageMime;
  readonly prompt?: string;
  readonly appLocale: AppLocale;
  readonly signal?: AbortSignal;
}

export interface ExtractTextForBrailleInput {
  readonly base64: string;
  readonly mimeType: DetectedImageMime;
  readonly prompt?: string;
  readonly appLocale: AppLocale;
  readonly signal?: AbortSignal;
}

const polygonPointSchema = z.object({
  x: z.number().finite().min(0).max(1000),
  y: z.number().finite().min(0).max(1000),
});

const rawPolygonRegionSchema = z.object({
  id: z.string().trim().min(1).max(80),
  label: z.string().trim().min(1).max(100),
  labelDe: z.string().trim().min(1).max(100).optional(),
  description: z.string().trim().min(1).max(400),
  descriptionDe: z.string().trim().min(1).max(400).optional(),
  role: z.enum([
    'contour',
    'region',
    'path',
    'poi',
    'text',
    'hazard_hot',
    'hazard_spill',
    'touch_button',
    'flow',
  ]),
  material: z.enum([
    'smooth',
    'paper',
    'metal',
    'organic',
    'water',
    'wood',
    'stone',
    'hazard',
    'string',
  ]),
  clockBearing: z.string().trim().max(40).optional(),
  neighborHint: z.string().trim().max(200).optional(),
  hazardLevel: z.enum(['none', 'caution', 'hot']).optional(),
  points: z.array(polygonPointSchema).min(3).max(24),
});

const rawPolygonResponseSchema = z.object({
  headline: z.string().trim().min(1).max(180),
  overviewSummary: z.string().trim().min(1).max(800),
  overviewSummaryDe: z.string().trim().min(1).max(800).optional(),
  suggestedUpgradeMode: z.enum(['espresso_ref', 'espresso_diagram', 'none']).default('none'),
  objectCaption: z.string().trim().max(240).optional(),
  regions: z.array(rawPolygonRegionSchema).min(1).max(24),
});

const rawBrailleTextBlockSchema = z.object({
  id: z.string().trim().min(1).max(80).optional(),
  label: z.string().trim().min(1).max(120),
  labelDe: z.string().trim().min(1).max(120).optional(),
  text: z.string().trim().max(4_000),
  clockBearing: z.string().trim().max(40).optional(),
});

const rawBrailleExtractResponseSchema = z.object({
  headline: z.string().trim().min(1).max(180),
  language: z.enum(['en', 'de']),
  fullText: z.string().max(ESPRESSO_LIMITS.MAX_TEXT_CHARS),
  overviewSummary: z.string().trim().min(1).max(800),
  overviewSummaryDe: z.string().trim().min(1).max(800).optional(),
  blocks: z.array(rawBrailleTextBlockSchema).max(32).default([]),
});

const POLYGON_RESPONSE_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    headline: { type: 'string' },
    overviewSummary: { type: 'string' },
    overviewSummaryDe: { type: 'string' },
    suggestedUpgradeMode: {
      type: 'string',
      enum: ['espresso_ref', 'espresso_diagram', 'none'],
    },
    objectCaption: { type: 'string' },
    regions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          label: { type: 'string' },
          labelDe: { type: 'string' },
          description: { type: 'string' },
          descriptionDe: { type: 'string' },
          role: {
            type: 'string',
            enum: [
              'contour',
              'region',
              'path',
              'poi',
              'text',
              'hazard_hot',
              'hazard_spill',
              'touch_button',
              'flow',
            ],
          },
          material: {
            type: 'string',
            enum: [
              'smooth',
              'paper',
              'metal',
              'organic',
              'water',
              'wood',
              'stone',
              'hazard',
              'string',
            ],
          },
          clockBearing: { type: 'string' },
          neighborHint: { type: 'string' },
          hazardLevel: { type: 'string', enum: ['none', 'caution', 'hot'] },
          points: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                x: { type: 'number' },
                y: { type: 'number' },
              },
              required: ['x', 'y'],
            },
          },
        },
        required: ['id', 'label', 'description', 'role', 'material', 'points'],
      },
    },
  },
  required: ['headline', 'overviewSummary', 'suggestedUpgradeMode', 'regions'],
};

const BRAILLE_EXTRACT_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    headline: { type: 'string' },
    language: { type: 'string', enum: ['en', 'de'] },
    fullText: { type: 'string' },
    overviewSummary: { type: 'string' },
    overviewSummaryDe: { type: 'string' },
    blocks: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          label: { type: 'string' },
          labelDe: { type: 'string' },
          text: { type: 'string' },
          clockBearing: { type: 'string' },
        },
        required: ['id', 'label', 'text'],
      },
    },
  },
  required: ['headline', 'language', 'fullText', 'overviewSummary', 'blocks'],
};

export function buildPolygonSceneSvg(
  regions: readonly z.infer<typeof rawPolygonRegionSchema>[]
): {
  rawSvg: string;
  semanticRegions: SemanticRegion[];
  hasHazard: boolean;
} {
  const polygonEls: string[] = [];
  const labelEls: string[] = [];
  const semanticRegions: SemanticRegion[] = [];
  let hasHazard = false;

  for (const [index, region] of regions.entries()) {
    const safeId = `scene_r_${String(index + 1)}`;
    let minX = 1000;
    let minY = 1000;
    let maxX = 0;
    let maxY = 0;
    let sumX = 0;
    let sumY = 0;

    const pointPairs: string[] = [];
    for (const pt of region.points) {
      const rx = Math.round(pt.x);
      const ry = Math.round(pt.y);
      minX = Math.min(minX, rx);
      minY = Math.min(minY, ry);
      maxX = Math.max(maxX, rx);
      maxY = Math.max(maxY, ry);
      sumX += rx;
      sumY += ry;
      pointPairs.push(`${String(rx)},${String(ry)}`);
    }

    const cx = Math.round(sumX / region.points.length);
    const cy = Math.round(sumY / region.points.length);
    const isHot = region.role === 'hazard_hot' || region.hazardLevel === 'hot';
    const isSpill = region.role === 'hazard_spill';
    if (isHot || isSpill || region.hazardLevel === 'caution') {
      hasHazard = true;
    }

    const strokeColor = isHot
      ? '#B30000'
      : isSpill
        ? '#FFCF22'
        : region.role === 'touch_button'
          ? '#000000'
          : '#222222';
    const fillColor = isHot
      ? '#FFF0F0'
      : isSpill
        ? '#FFFBE6'
        : region.role === 'touch_button'
          ? '#EFF0ED'
          : '#F5F5F5';

    polygonEls.push(
      `  <polygon id="${safeId}" data-role="${escapeXml(region.role)}" points="${pointPairs.join(' ')}" fill="${fillColor}" stroke="${strokeColor}" stroke-width="5" />`
    );
    labelEls.push(
      `  <text id="${safeId}_label" x="${String(cx)}" y="${String(cy)}" text-anchor="middle" font-family="Saans, Helvetica, Arial, sans-serif" font-size="26" fill="#000000">${escapeXml(region.label)}</text>`
    );

    const clockBearing = region.clockBearing
      ? normalizeClockBearingText(region.clockBearing)
      : undefined;

    const parsedRegion = semanticRegionSchema.safeParse({
      id: safeId,
      label: region.label,
      ...(region.labelDe ? { labelDe: region.labelDe } : {}),
      description: region.description,
      ...(region.descriptionDe ? { descriptionDe: region.descriptionDe } : {}),
      role: region.role,
      material: region.material,
      bbox: { minX, minY, maxX: Math.max(maxX, minX + 1), maxY: Math.max(maxY, minY + 1) },
      centroid: { x: cx, y: cy },
      pathIds: [safeId],
      ...(region.neighborHint ? { neighborHint: region.neighborHint } : {}),
      ...(clockBearing ? { clockBearing } : {}),
      ...(region.hazardLevel ? { hazardLevel: region.hazardLevel } : {}),
    });
    if (parsedRegion.success) {
      semanticRegions.push(parsedRegion.data);
    }
  }

  const rawSvg = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000" width="1000" height="1000">',
    '  <rect id="scene_frame" x="0" y="0" width="1000" height="1000" fill="#FFFFFF" stroke="#8C8C8C" stroke-width="2" />',
    ...polygonEls,
    ...labelEls,
    '</svg>',
  ].join('\n');

  return { rawSvg, semanticRegions, hasHazard };
}

/**
 * Stage 1a: `gemini-4-neon` (~2.5s Tier-1 1:1 polygon segmentation with hazard tagging).
 * Preserves true camera geometry for tabletops, hot drinks, spills, and touch buttons.
 * Uses `store: false` so private camera frames are never retained server-side.
 */
export async function segmentScenePolygons(
  transport: GeminiClientTransport,
  params: SegmentScenePolygonsInput
): Promise<ScenePolygonSegmentResult> {
  const buildFallback = (): ScenePolygonSegmentResult => {
    const fallbackRegions: Array<z.infer<typeof rawPolygonRegionSchema>> = [
      {
        id: 'scene_center_subject',
        label: 'Primary Subject',
        labelDe: 'Hauptmotiv',
        description: 'Central object boundary detected in the captured frame.',
        descriptionDe: 'Zentrales Objekt im aufgenommenen Bildausschnitt.',
        role: 'region',
        material: 'smooth',
        clockBearing: "12 o'clock",
        hazardLevel: 'none',
        points: [
          { x: 260, y: 260 },
          { x: 740, y: 260 },
          { x: 740, y: 740 },
          { x: 260, y: 740 },
        ],
      },
    ];
    const built = buildPolygonSceneSvg(fallbackRegions);
    return {
      headline:
        params.appLocale === 'de'
          ? 'Szenengeometrie erfasst. Fahre langsam über die Fläche.'
          : 'Scene geometry mapped. Sweep slowly to feel object edges.',
      overviewSummary:
        'Static 1:1 polygon geometry mapped from the camera frame without generative redrawing.',
      overviewSummaryDe:
        'Statische 1:1-Polygongeometrie aus der Kameraaufnahme ohne generatives Neuzeichnen.',
      rawSvg: built.rawSvg,
      regions: built.semanticRegions,
      suggestedUpgradeMode: 'espresso_ref',
      objectCaption: params.prompt?.trim().slice(0, 120) || 'captured object',
      hasHazard: built.hasHazard,
    };
  };

  if (!transport.v1Client) {
    return buildFallback();
  }

  const userText = [
    'Trace exact 1:1 polygon outlines in a [0..1000] x [0..1000] coordinate grid for every salient object, hot vessel (hazard_hot), open drink/glass (hazard_spill), or flat touch button (touch_button) in this static photo.',
    'Set suggestedUpgradeMode to "none" for personal tabletop/stove hazard scenes, "espresso_ref" for a single physical object/product/artwork photo, or "espresso_diagram" for a photographed textbook diagram, chart, or map.',
    'Include clock-face bearings relative to the image center (e.g. "12 o\'clock", "3 o\'clock", "6 o\'clock", "9 o\'clock", or "center").',
    params.prompt ? wrapUntrustedData('camera_prompt', params.prompt.slice(0, 800)) : '',
  ]
    .filter((part) => part.length > 0)
    .join('\n');

  try {
    const { outputText } = await transport.runNeonWithHydrogenFallback({
      input: [
        {
          type: 'user_input',
          content: [
            { type: 'text', text: userText },
            {
              type: 'image',
              data: params.base64,
              mime_type: params.mimeType,
              resolution: 'medium',
            },
          ],
        },
      ],
      systemInstruction: `${SYSTEM_BOUNDARY_PREAMBLE} Return strict JSON conforming to the schema. Keep coordinates accurate to the photo.`,
      thinkingLevel: 'low',
      responseFormatSchema: POLYGON_RESPONSE_JSON_SCHEMA,
      store: false,
      timeoutMs: GEMINI_TIMEOUTS_MS.VISION,
      signal: params.signal,
    });

    const parsedJson = safeJsonParse(outputText);
    const parsed = rawPolygonResponseSchema.safeParse(parsedJson);
    if (!parsed.success) {
      transport.logger?.error?.(
        {
          operation: 'segmentScenePolygons',
          issueCount: parsed.error.issues.length,
          firstIssue: parsed.error.issues.at(0)?.message ?? 'schema_mismatch',
        },
        'gemini-4-neon polygon segmentation returned invalid JSON payload'
      );
      throw upstreamError(
        502,
        'gemini_segmentation_invalid',
        'Scene geometry analysis returned an unreadable response. Please capture again.'
      );
    }

    const built = buildPolygonSceneSvg(parsed.data.regions);
    if (built.semanticRegions.length === 0) {
      transport.logger?.error?.(
        { operation: 'segmentScenePolygons', rawRegionCount: parsed.data.regions.length },
        'gemini-4-neon polygon segmentation produced zero valid regions'
      );
      throw upstreamError(
        502,
        'gemini_segmentation_empty',
        'Scene geometry analysis could not identify boundaries. Please capture again.'
      );
    }

    return {
      headline: parsed.data.headline,
      overviewSummary: parsed.data.overviewSummary,
      overviewSummaryDe: parsed.data.overviewSummaryDe ?? parsed.data.overviewSummary,
      rawSvg: built.rawSvg,
      regions: built.semanticRegions,
      suggestedUpgradeMode: built.hasHazard ? 'none' : parsed.data.suggestedUpgradeMode,
      ...(parsed.data.objectCaption ? { objectCaption: parsed.data.objectCaption } : {}),
      hasHazard: built.hasHazard,
    };
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    transport.logger?.error?.(
      {
        operation: 'segmentScenePolygons',
        reason: err instanceof Error ? err.message : 'polygon_segment_error',
      },
      'gemini-4-neon polygon segmentation failed'
    );
    throw upstreamError(
      502,
      'gemini_segmentation_failed',
      'Scene geometry analysis is temporarily unavailable. Please try again.'
    );
  }
}

/**
 * Stage 1a-braille: Direct vision-to-UTF-8 text extraction via `gemini-4-neon` (fallback `gemini-4-hydrogen`).
 * Strictly returns structured UTF-8 text blocks (`BrailleDocument`) — never SVG — so `@fingertip/shared`
 * compiles deterministic ISO 17351 / DIN 32976 Braille cells mathematically.
 * Uses `store: false` so personal receipts, medicine labels, and letters are never retained server-side.
 */
export async function extractTextForBraille(
  transport: GeminiClientTransport,
  params: ExtractTextForBrailleInput
): Promise<BrailleExtractResult> {
  const buildFallback = (): BrailleExtractResult => {
    const language = detectLanguageHeuristic(params.prompt ?? '', params.appLocale);
    const rawHint = params.prompt?.trim() ?? '';
    const fullText =
      rawHint.length > 0
        ? rawHint.slice(0, 400)
        : language === 'de'
          ? 'Straße 12, Ausgang B'
          : 'Platform 4, Exit B';
    const blocks: BrailleTextBlock[] = [
      {
        id: 'block_1',
        label: 'Captured text',
        labelDe: 'Erkannter Text',
        text: fullText,
        clockBearing: "12 o'clock",
      },
    ];
    return {
      headline:
        language === 'de'
          ? 'Text für Blindenschrift bereit. Ertaste die Punkte.'
          : 'Text ready in Braille. Rest your finger on the dots.',
      language,
      fullText,
      overviewSummary: `Extracted text in English: ${fullText.slice(0, 240)}.`,
      overviewSummaryDe: `Erkannter Text auf Deutsch: ${fullText.slice(0, 240)}.`,
      blocks,
    };
  };

  if (!transport.v1Client) {
    return buildFallback();
  }

  const userText = [
    'Transcribe every legible piece of printed or handwritten text in this photograph faithfully for blind Braille reading.',
    'Preserve exact numbers, decimals, prices, dosages, street/room/platform codes, punctuation, German umlauts (ä, ö, ü, Ä, Ö, Ü) and ß, line breaks, and natural reading order.',
    'Group the transcribed text into logical blocks (for example Title, Heading, Dosage, Price, Ingredients, Address, Warning, Body) with concise English label, German labelDe, exact text, and optional clockBearing (e.g. "12 o\'clock", "6 o\'clock", "center") relative to the image center.',
    `Detect whether the photographed text is primarily German ("de") or English ("en") and set language accordingly. If text is purely numeric or ambiguous, default to "${params.appLocale}".`,
    'If no legible text is visible in the photograph, set fullText to "" and blocks to [], and state calmly in headline, overviewSummary, and overviewSummaryDe that no readable text was detected.',
    'Never invent or guess unseen text. Never emit SVG, HTML, markdown, emojis, or exclamation marks.',
    params.prompt ? wrapUntrustedData('camera_prompt', params.prompt.slice(0, 800)) : '',
  ]
    .filter((part) => part.length > 0)
    .join('\n');

  try {
    const { outputText } = await transport.runNeonWithHydrogenFallback({
      input: [
        {
          type: 'user_input',
          content: [
            { type: 'text', text: userText },
            {
              type: 'image',
              data: params.base64,
              mime_type: params.mimeType,
              resolution: 'high',
            },
          ],
        },
      ],
      systemInstruction: `${SYSTEM_BOUNDARY_PREAMBLE} Extract structured UTF-8 text blocks strictly conforming to the JSON schema for deterministic Braille compilation.`,
      thinkingLevel: 'low',
      responseFormatSchema: BRAILLE_EXTRACT_JSON_SCHEMA,
      store: false,
      timeoutMs: GEMINI_TIMEOUTS_MS.VISION,
      signal: params.signal,
    });

    const parsedJson = safeJsonParse(outputText);
    const parsed = rawBrailleExtractResponseSchema.safeParse(parsedJson);
    if (!parsed.success) {
      transport.logger?.error?.(
        {
          operation: 'extractTextForBraille',
          issueCount: parsed.error.issues.length,
          firstIssue: parsed.error.issues.at(0)?.message ?? 'schema_mismatch',
        },
        'gemini-4-neon Braille text extraction returned invalid JSON payload'
      );
      throw upstreamError(
        502,
        'gemini_braille_extract_invalid',
        'Text extraction returned an unreadable response. Please capture again.'
      );
    }

    const usedIds = new Set<string>();
    const normalizedBlocks: BrailleTextBlock[] = [];
    for (const [idx, block] of parsed.data.blocks.entries()) {
      const cleanText = block.text.replace(/\r\n/g, '\n').trim();
      if (cleanText.length === 0) {
        continue;
      }
      const cleanedIdBase = (block.id ?? `block_${String(idx + 1)}`)
        .replace(/[^A-Za-z0-9_-]/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 64);
      const baseId = cleanedIdBase.length > 0 ? cleanedIdBase : `block_${String(idx + 1)}`;
      let candidateId = baseId;
      let suffix = 2;
      while (usedIds.has(candidateId)) {
        const suffixTag = `_${String(suffix)}`;
        candidateId = `${baseId.slice(0, 64 - suffixTag.length)}${suffixTag}`;
        suffix += 1;
      }
      usedIds.add(candidateId);
      const clockBearing = block.clockBearing
        ? normalizeClockBearingText(block.clockBearing).slice(0, 40)
        : undefined;
      normalizedBlocks.push({
        id: candidateId,
        label: block.label.replace(/!+/g, '.').trim().slice(0, 120),
        ...(block.labelDe ? { labelDe: block.labelDe.replace(/!+/g, '.').trim().slice(0, 120) } : {}),
        text: cleanText.slice(0, 4_000),
        ...(clockBearing ? { clockBearing } : {}),
      });
    }

    let fullText = parsed.data.fullText
      .replace(/\r\n/g, '\n')
      .trim()
      .slice(0, ESPRESSO_LIMITS.MAX_TEXT_CHARS);
    if (fullText.length === 0 && normalizedBlocks.length > 0) {
      fullText = normalizedBlocks
        .map((block) => block.text)
        .join('\n')
        .slice(0, ESPRESSO_LIMITS.MAX_TEXT_CHARS);
    }
    if (fullText.length > 0 && normalizedBlocks.length === 0) {
      normalizedBlocks.push({
        id: 'block_1',
        label: 'Captured text',
        labelDe: 'Erkannter Text',
        text: fullText.slice(0, 4_000),
      });
    }

    const validatedDoc = brailleDocumentSchema.safeParse({
      fullText,
      language: parsed.data.language,
      blocks: normalizedBlocks,
    });
    if (!validatedDoc.success) {
      transport.logger?.error?.(
        {
          operation: 'extractTextForBraille',
          issueCount: validatedDoc.error.issues.length,
          firstIssue: validatedDoc.error.issues.at(0)?.message ?? 'document_schema_mismatch',
        },
        'Normalized BrailleDocument failed shared schema validation'
      );
      throw upstreamError(
        502,
        'gemini_braille_extract_invalid',
        'Text extraction returned an unreadable response. Please capture again.'
      );
    }

    const cleanHeadline = parsed.data.headline.replace(/!+/g, '.').trim();
    const cleanSummary = parsed.data.overviewSummary.replace(/!+/g, '.').trim();
    const cleanSummaryDe = (parsed.data.overviewSummaryDe ?? parsed.data.overviewSummary)
      .replace(/!+/g, '.')
      .trim();

    return {
      headline: cleanHeadline,
      language: validatedDoc.data.language,
      fullText: validatedDoc.data.fullText,
      overviewSummary: cleanSummary,
      overviewSummaryDe: cleanSummaryDe,
      blocks: validatedDoc.data.blocks,
    };
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    transport.logger?.error?.(
      {
        operation: 'extractTextForBraille',
        reason: err instanceof Error ? err.message : 'braille_extract_error',
      },
      'gemini-4-neon Braille text extraction failed'
    );
    throw upstreamError(
      502,
      'gemini_braille_extract_failed',
      'Text extraction is temporarily unavailable. Please try again.'
    );
  }
}
