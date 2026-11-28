import { z } from 'zod';
import {
  ESPRESSO_LANGUAGES,
  ESPRESSO_LIMITS,
  FLOW_PATH_REGEX,
  PLATE_SLUG_REGEX,
  SUPPORTED_APP_LOCALES,
} from './constants.js';
import { THEME_IDS } from './brandTokens.js';

export const appLocaleSchema = z.enum(SUPPORTED_APP_LOCALES);
export const espressoLanguageSchema = z.enum(ESPRESSO_LANGUAGES);
export const themeIdSchema = z.enum(THEME_IDS);

export const plateKindSchema = z.enum([
  'drawing',
  'diagram',
  'chart',
  'map',
  'scene_polygons',
  'braille',
]);

export const plateCategorySchema = z.enum([
  'stem',
  'landmarks',
  'objects',
  'maps',
  'charts',
  'postcard',
  'lens',
]);

export const routingLaneSchema = z.enum([
  'lane_1_voice',
  'lane_2_polygons',
  'lane_3a_ref_drawing',
  'lane_3b_text_espresso',
]);

export const semanticRoleSchema = z.enum([
  'contour',
  'region',
  'path',
  'poi',
  'text',
  'hazard_hot',
  'hazard_spill',
  'touch_button',
  'flow',
  'non_rendered',
]);

export const surfaceMaterialSchema = z.enum([
  'smooth',
  'paper',
  'metal',
  'organic',
  'water',
  'wood',
  'stone',
  'hazard',
  'string',
]);

export const plateSlugSchema = z
  .string()
  .trim()
  .min(3)
  .max(64)
  .regex(PLATE_SLUG_REGEX, 'Slug must be lowercase alphanumeric and hyphenated without path segments.')
  .refine(
    (value) => !value.includes('..') && !value.includes('/') && !value.includes('\\') && !value.includes('\0'),
    'Invalid slug characters.'
  );

export const plateIdSchema = z
  .string()
  .trim()
  .min(3)
  .max(80)
  .regex(/^[A-Za-z0-9_-]{3,80}$/, 'Invalid identifier format.');

export const captureIdSchema = z
  .string()
  .trim()
  .min(8)
  .max(80)
  .regex(/^[A-Za-z0-9_-]{8,80}$/, 'Invalid capture identifier.');

export const httpsUrlSchema = z
  .string()
  .trim()
  .max(2_048)
  .refine((raw) => {
    if (!raw.startsWith('https://')) {
      return false;
    }
    try {
      const parsed = new URL(raw);
      return parsed.protocol === 'https:' && parsed.hostname.length > 0;
    } catch {
      return false;
    }
  }, 'URL must be a valid https:// address.');

export const svgPointSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
});

export const normalizedPointSchema = z.object({
  x: z.number().finite().min(0).max(1),
  y: z.number().finite().min(0).max(1),
});

export const svgBBoxSchema = z.object({
  minX: z.number().finite(),
  minY: z.number().finite(),
  maxX: z.number().finite(),
  maxY: z.number().finite(),
});

export const svgViewBoxSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite().positive(),
  height: z.number().finite().positive(),
});

export const semanticRegionSchema = z.object({
  id: z.string().trim().min(1).max(120),
  label: z.string().trim().min(1).max(120),
  labelDe: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().min(1).max(600),
  descriptionDe: z.string().trim().min(1).max(600).optional(),
  role: semanticRoleSchema,
  material: surfaceMaterialSchema,
  bbox: svgBBoxSchema,
  centroid: svgPointSchema,
  pathIds: z.array(z.string().trim().min(1).max(120)).max(200),
  neighborHint: z.string().trim().max(240).optional(),
  clockBearing: z.string().trim().max(40).optional(),
  hazardLevel: z.enum(['none', 'caution', 'hot']).optional(),
});

function parseFlowNumbers(segment: string): number[] | null {
  const tokens = segment
    .trim()
    .split(/[\s,]+/)
    .filter((token) => token.length > 0);
  const values: number[] = [];
  for (const token of tokens) {
    const num = Number(token);
    if (!Number.isFinite(num)) {
      return null;
    }
    values.push(num);
  }
  return values;
}

export function isValidOpenCubicFlowPath(d: string): boolean {
  const trimmed = d.trim();
  if (!FLOW_PATH_REGEX.test(trimmed)) {
    return false;
  }
  const segments = trimmed.slice(1).split('C');
  if (segments.length < 2) {
    return false;
  }
  const moveNums = parseFlowNumbers(segments.at(0) ?? '');
  if (!moveNums || moveNums.length !== 2) {
    return false;
  }
  for (let i = 1; i < segments.length; i += 1) {
    const nums = parseFlowNumbers(segments.at(i) ?? '');
    if (!nums || nums.length === 0 || nums.length % 6 !== 0) {
      return false;
    }
  }
  return true;
}

export const flowPathSpecSchema = z.object({
  id: z.string().trim().min(1).max(80),
  regionId: z.string().trim().min(1).max(120),
  d: z
    .string()
    .trim()
    .min(5)
    .max(4_000)
    .refine(isValidOpenCubicFlowPath, 'Flow path must be an open cubic Bezier path (M x y C ...).'),
  baseBpm: z.number().finite().min(20).max(240),
  directionLabel: z.string().trim().min(1).max(120),
  color: z.string().trim().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
});

export const stringInstrumentSpecSchema = z.object({
  id: z.string().trim().min(1).max(80),
  regionId: z.string().trim().min(1).max(120),
  noteHz: z.number().finite().min(40).max(2_000),
  label: z.string().trim().min(1).max(60),
  d: z.string().trim().min(3).max(2_000),
});

export const chartLutPointSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  value: z.number().finite().optional(),
  label: z.string().trim().max(80).optional(),
});

export const chartComparisonMarkerSchema = z.object({
  id: z.string().trim().min(1).max(80),
  xNorm: z.number().finite().min(0).max(1),
  yNorm: z.number().finite().min(0).max(1),
  label: z.string().trim().min(1).max(120),
  valueText: z.string().trim().min(1).max(80),
  sourceUrl: httpsUrlSchema,
  sourceTitle: z.string().trim().min(1).max(160),
});

export const livingAidSpecSchema = z.object({
  mode: z.enum(['static', 'cardiac', 'strings', 'chart', 'map', 'hazard_scene', 'braille']),
  baseBpm: z.number().finite().min(20).max(240).optional(),
  sprintBpm: z.number().finite().min(20).max(240).optional(),
  flowPaths: z.array(flowPathSpecSchema).max(12),
  strings: z.array(stringInstrumentSpecSchema).max(12),
  chartLut: z.array(chartLutPointSchema).max(512),
  comparisonMarkers: z.array(chartComparisonMarkerSchema).max(16),
  regions: z.array(semanticRegionSchema).max(200),
  overviewSummary: z.string().trim().min(1).max(1_000),
  overviewSummaryDe: z.string().trim().min(1).max(1_000).optional(),
});

export const brailleTextBlockSchema = z.object({
  id: z.string().trim().min(1).max(80),
  label: z.string().trim().min(1).max(120),
  labelDe: z.string().trim().min(1).max(120).optional(),
  text: z.string().trim().min(1).max(4_000),
  clockBearing: z.string().trim().max(40).optional(),
});

export const brailleDocumentSchema = z.object({
  fullText: z.string().trim().max(ESPRESSO_LIMITS.MAX_TEXT_CHARS),
  language: appLocaleSchema,
  blocks: z.array(brailleTextBlockSchema).max(32),
});

export const verifiedCitationSchema = z.object({
  title: z.string().trim().min(1).max(200),
  url: httpsUrlSchema,
  snippet: z.string().trim().min(1).max(600),
  publishedDate: z.string().trim().max(40).optional(),
});

export const transitAlertSchema = z.object({
  station: z.string().trim().min(1).max(160),
  line: z.string().trim().max(40).optional(),
  status: z.enum(['operational', 'outage', 'caution']),
  summary: z.string().trim().min(1).max(400),
  sourceUrl: httpsUrlSchema,
  fetchedAt: z.string().trim().min(1).max(60),
});

// ~6.9M base64 chars covers <= 5 MiB binary plus small data-URL header.
const MAX_BASE64_IMAGE_STRING_LEN = Math.ceil((ESPRESSO_LIMITS.MAX_REF_IMAGE_BYTES * 4) / 3) + 128;
const DATA_URL_PREFIX_RE = /^data:image\/(png|jpeg|jpg|webp);base64,/i;
const BASE64_BODY_RE = /^[A-Za-z0-9+/=\s]+$/;

export type DetectedImageMime = 'image/png' | 'image/jpeg' | 'image/webp';

/**
 * Inspects decoded leading magic bytes to strictly allow PNG, JPEG, or WebP.
 * Explicitly rejects SVG, XML, HTML, GIF, or arbitrary binary payloads.
 */
export function detectImageMagicBytes(bytes: Uint8Array): DetectedImageMime | null {
  if (bytes.byteLength < 12 || bytes.byteLength > ESPRESSO_LIMITS.MAX_REF_IMAGE_BYTES) {
    return null;
  }

  const b0 = bytes.at(0);
  const b1 = bytes.at(1);
  const b2 = bytes.at(2);
  const b3 = bytes.at(3);
  const b4 = bytes.at(4);
  const b5 = bytes.at(5);
  const b6 = bytes.at(6);
  const b7 = bytes.at(7);

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    b0 === 0x89 &&
    b1 === 0x50 &&
    b2 === 0x4e &&
    b3 === 0x47 &&
    b4 === 0x0d &&
    b5 === 0x0a &&
    b6 === 0x1a &&
    b7 === 0x0a
  ) {
    return 'image/png';
  }

  // JPEG: FF D8 FF
  if (b0 === 0xff && b1 === 0xd8 && b2 === 0xff) {
    return 'image/jpeg';
  }

  // WebP: "RIFF" .... "WEBP"
  const b8 = bytes.at(8);
  const b9 = bytes.at(9);
  const b10 = bytes.at(10);
  const b11 = bytes.at(11);
  if (
    b0 === 0x52 &&
    b1 === 0x49 &&
    b2 === 0x46 &&
    b3 === 0x46 &&
    b8 === 0x57 &&
    b9 === 0x45 &&
    b10 === 0x42 &&
    b11 === 0x50
  ) {
    return 'image/webp';
  }

  return null;
}

export function stripImageDataUrlPrefix(input: string): string {
  return input.trim().replace(DATA_URL_PREFIX_RE, '');
}

export function decodeBase64ToBytes(rawInput: string): Uint8Array | null {
  const clean = stripImageDataUrlPrefix(rawInput).replace(/\s+/g, '');
  if (clean.length === 0 || clean.length > MAX_BASE64_IMAGE_STRING_LEN || !BASE64_BODY_RE.test(clean)) {
    return null;
  }
  try {
    if (typeof Buffer !== 'undefined') {
      const buf = Buffer.from(clean, 'base64');
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    }
    const binary = globalThis.atob(clean);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      out.fill(binary.charCodeAt(i), i, i + 1);
    }
    return out;
  } catch {
    return null;
  }
}

export const imageBase64InputSchema = z
  .string()
  .trim()
  .min(16)
  .max(MAX_BASE64_IMAGE_STRING_LEN)
  .refine(
    (value) => !/^https?:\/\//i.test(value) && !/^data:image\/svg\+xml/i.test(value),
    'Remote URLs and SVG uploads are rejected; provide PNG, JPEG, or WebP base64 bytes.'
  )
  .refine((value) => {
    const bytes = decodeBase64ToBytes(value);
    return bytes !== null && detectImageMagicBytes(bytes) !== null;
  }, 'Image payload must decode to valid PNG, JPEG, or WebP magic bytes within 5 MB.');

export const exploreRequestSchema = z.object({
  prompt: z.string().trim().min(2).max(ESPRESSO_LIMITS.MAX_TEXT_CHARS),
  language: espressoLanguageSchema.default('en'),
  appLocale: appLocaleSchema.default('en'),
  labels: z.boolean().default(true),
  photo: z.boolean().default(true),
  includeLiveWeb: z.boolean().default(true),
  previousInteractionId: z.string().trim().max(160).optional(),
});

export const lensAnalyzeRequestSchema = z.object({
  imageBase64: imageBase64InputSchema,
  prompt: z.string().trim().max(1_000).optional(),
  language: espressoLanguageSchema.default('en'),
  appLocale: appLocaleSchema.default('en'),
  mode: z.enum(['auto', 'polygons', 'espresso_ref', 'espresso_diagram', 'braille']).default('auto'),
});

export const lensUpgradeRequestSchema = z.object({
  captureId: captureIdSchema,
  mode: z.enum(['espresso_ref', 'espresso_diagram', 'braille']),
  caption: z.string().trim().max(1_000).optional(),
  language: espressoLanguageSchema.default('en'),
  appLocale: appLocaleSchema.default('en'),
  labels: z.boolean().default(true),
  photo: z.boolean().default(true),
});

export const mapsPrewalkRequestSchema = z.object({
  destination: z.string().trim().min(2).max(300),
  origin: z.string().trim().max(300).optional(),
  language: espressoLanguageSchema.default('en'),
  appLocale: appLocaleSchema.default('en'),
  includeLiveAlerts: z.boolean().default(true),
});

export const fingerQueryRequestSchema = z.object({
  plateId: plateIdSchema,
  question: z.string().trim().min(2).max(1_000),
  language: appLocaleSchema.default('en'),
  activeRegionId: z.string().trim().max(120).optional(),
  pointerNorm: normalizedPointSchema.optional(),
  previousInteractionId: z.string().trim().max(160).optional(),
});

export const voiceTokenRequestSchema = z.object({
  channel: z.enum(['asr', 'tts']),
  language: appLocaleSchema.default('en'),
});

export const publishArtifactRequestSchema = z.object({
  plateId: plateIdSchema,
  title: z.string().trim().min(2).max(120).optional(),
  dedicationText: z.string().trim().max(280).optional(),
  senderName: z.string().trim().max(64).optional(),
  language: appLocaleSchema.default('en'),
  isPublic: z.boolean().default(true),
});

export const judgeUnlockRequestSchema = z.object({
  passcode: z.string().trim().min(1).max(128),
});

export const experiencePhaseSchema = z.enum(['lobby', 'dark_explore', 'reveal_reality', 'complete']);

export const hapticTelemetryKindSchema = z.enum(['edge', 'region', 'heartbeat', 'hazard', 'none']);

export const audienceClientMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('join'),
    sessionId: z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9_-]{1,64}$/),
    clientName: z.string().trim().max(48).optional(),
  }),
  z.object({
    type: z.literal('ready'),
  }),
  z.object({
    type: z.literal('touch'),
    x: z.number().finite().min(0).max(1),
    y: z.number().finite().min(0).max(1),
    active: z.boolean(),
    regionId: z.string().trim().max(120).optional(),
    velocity: z.number().finite().min(0).max(5_000).optional(),
    hapticKind: hapticTelemetryKindSchema.optional(),
  }),
]);

export const stageHostMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('auth'),
    token: z.string().trim().min(1).max(256),
  }),
  z.object({
    type: z.literal('set_phase'),
    phase: experiencePhaseSchema,
    plateSlug: plateSlugSchema.optional(),
  }),
  z.object({
    type: z.literal('set_bpm'),
    bpm: z.number().finite().min(40).max(220),
  }),
  z.object({
    type: z.literal('broadcast_narration'),
    text: z.string().trim().min(1).max(400),
    highlightRegionId: z.string().trim().max(120).optional(),
  }),
]);
