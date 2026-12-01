import { z } from 'zod';
import {
  ESPRESSO_LANGUAGES,
  ESPRESSO_LIMITS,
  FLOW_PATH_REGEX,
  PLATE_SLUG_REGEX,
  SUPPORTED_APP_LOCALES,
} from './constants.js';

const str = (max: number, min = 1) => z.string().trim().min(min).max(max);
const optStr = (max: number, min = 0) =>
  (min > 0 ? z.string().trim().min(min).max(max) : z.string().trim().max(max)).optional();
const fin = () => z.number().finite();

export const appLocaleSchema = z.enum(SUPPORTED_APP_LOCALES);
export const espressoLanguageSchema = z.enum(ESPRESSO_LANGUAGES);
export const plateCategorySchema = z.enum(['stem', 'landmarks', 'objects', 'maps', 'charts', 'postcard']);
export const semanticRoleSchema = z.enum([
  'contour', 'region', 'path', 'poi', 'text',
  'hazard_hot', 'hazard_spill', 'touch_button', 'flow', 'non_rendered',
]);
export const surfaceMaterialSchema = z.enum([
  'smooth', 'paper', 'metal', 'organic', 'water', 'wood', 'stone', 'hazard', 'string',
]);

export const plateSlugSchema = str(64, 3)
  .regex(PLATE_SLUG_REGEX, 'Slug must be lowercase alphanumeric and hyphenated without path segments.')
  .refine((v) => !v.includes('..') && !v.includes('/') && !v.includes('\\') && !v.includes('\0'), 'Invalid slug characters.');

export const plateIdSchema = str(80, 3).regex(/^[A-Za-z0-9_-]{3,80}$/, 'Invalid identifier format.');

export const httpsUrlSchema = z.string().trim().max(2_048).refine((raw) => {
  if (!raw.startsWith('https://')) return false;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && u.hostname.length > 0;
  } catch {
    return false;
  }
}, 'URL must be a valid https:// address.');

export const svgPointSchema = z.object({ x: fin(), y: fin() });
export const normalizedPointSchema = z.object({ x: fin().min(0).max(1), y: fin().min(0).max(1) });
export const svgBBoxSchema = z.object({ minX: fin(), minY: fin(), maxX: fin(), maxY: fin() });

export const semanticRegionSchema = z.object({
  id: str(120),
  label: str(120),
  labelDe: optStr(120, 1),
  description: str(600),
  descriptionDe: optStr(600, 1),
  role: semanticRoleSchema,
  material: surfaceMaterialSchema,
  bbox: svgBBoxSchema,
  centroid: svgPointSchema,
  pathIds: z.array(str(120)).max(200),
  neighborHint: optStr(240),
  clockBearing: optStr(40),
  hazardLevel: z.enum(['none', 'caution', 'hot']).optional(),
});

function parseFlowNumbers(segment: string): number[] | null {
  const values: number[] = [];
  for (const token of segment.trim().split(/[\s,]+/)) {
    if (!token) continue;
    const num = Number(token);
    if (!Number.isFinite(num)) return null;
    values.push(num);
  }
  return values;
}

export function isValidOpenCubicFlowPath(d: string): boolean {
  const trimmed = d.trim();
  if (!FLOW_PATH_REGEX.test(trimmed)) return false;
  const segments = trimmed.slice(1).split('C');
  if (segments.length < 2) return false;
  const moveNums = parseFlowNumbers(segments.at(0) ?? '');
  if (!moveNums || moveNums.length !== 2) return false;
  for (let i = 1; i < segments.length; i += 1) {
    const nums = parseFlowNumbers(segments.at(i) ?? '');
    if (!nums || nums.length === 0 || nums.length % 6 !== 0) return false;
  }
  return true;
}

export const flowPathSpecSchema = z.object({
  id: str(80),
  regionId: str(120),
  d: str(4_000, 5).refine(isValidOpenCubicFlowPath, 'Flow path must be an open cubic Bezier path (M x y C ...).'),
  baseBpm: fin().min(20).max(240),
  directionLabel: str(120),
  color: z.string().trim().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
});

export const stringInstrumentSpecSchema = z.object({
  id: str(80),
  regionId: str(120),
  noteHz: fin().min(40).max(2_000),
  label: str(60),
  d: str(2_000, 3),
});

export const chartLutPointSchema = z.object({
  x: fin(),
  y: fin(),
  value: fin().optional(),
  label: optStr(80),
});

export const chartComparisonMarkerSchema = z.object({
  id: str(80),
  xNorm: fin().min(0).max(1),
  yNorm: fin().min(0).max(1),
  label: str(120),
  valueText: str(80),
  sourceUrl: httpsUrlSchema,
  sourceTitle: str(160),
});

export const livingAidSpecSchema = z.object({
  mode: z.enum(['static', 'cardiac', 'strings', 'chart', 'map', 'hazard_scene', 'braille']),
  baseBpm: fin().min(20).max(240).optional(),
  sprintBpm: fin().min(20).max(240).optional(),
  flowPaths: z.array(flowPathSpecSchema).max(12),
  strings: z.array(stringInstrumentSpecSchema).max(12),
  chartLut: z.array(chartLutPointSchema).max(512),
  comparisonMarkers: z.array(chartComparisonMarkerSchema).max(16),
  regions: z.array(semanticRegionSchema).max(200),
  overviewSummary: str(1_000),
  overviewSummaryDe: optStr(1_000, 1),
});

export const verifiedCitationSchema = z.object({
  title: str(200),
  url: httpsUrlSchema,
  snippet: str(600),
  publishedDate: optStr(40),
});

export const transitAlertSchema = z.object({
  station: str(160),
  line: optStr(40),
  status: z.enum(['operational', 'outage', 'caution']),
  summary: str(400),
  sourceUrl: httpsUrlSchema,
  fetchedAt: str(60),
});

export const exploreRequestSchema = z.object({
  prompt: str(ESPRESSO_LIMITS.MAX_TEXT_CHARS, 2),
  language: espressoLanguageSchema.default('en'),
  appLocale: appLocaleSchema.default('en'),
  labels: z.boolean().default(true),
  photo: z.boolean().default(true),
  includeLiveWeb: z.boolean().default(true),
  previousInteractionId: optStr(160),
});

export const fingerQueryRequestSchema = z.object({
  plateId: plateIdSchema,
  question: str(1_000, 2),
  language: appLocaleSchema.default('en'),
  activeRegionId: optStr(120),
  pointerNorm: normalizedPointSchema.optional(),
  previousInteractionId: optStr(160),
});

export const voiceTokenRequestSchema = z.object({
  channel: z.enum(['asr', 'tts']),
  language: appLocaleSchema.default('en'),
});

export const liveTokenRequestSchema = z.object({
  plateTitle: optStr(180),
  plateSummary: optStr(500),
  resumptionHandle: optStr(512, 1),
});

export const publishArtifactRequestSchema = z.object({
  plateId: plateIdSchema,
  title: optStr(120, 2),
  dedicationText: optStr(280),
  senderName: optStr(64),
  language: appLocaleSchema.default('en'),
  isPublic: z.boolean().default(true),
});

export const judgeUnlockRequestSchema = z.object({ passcode: str(128) });
export const experiencePhaseSchema = z.enum(['lobby', 'dark_explore', 'reveal_reality', 'complete']);
export const hapticTelemetryKindSchema = z.enum(['edge', 'region', 'heartbeat', 'hazard', 'none']);

export const audienceClientMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('join'),
    sessionId: str(64).regex(/^[A-Za-z0-9_-]{1,64}$/),
    clientName: optStr(48),
  }),
  z.object({ type: z.literal('ready') }),
  z.object({
    type: z.literal('touch'),
    x: fin().min(0).max(1),
    y: fin().min(0).max(1),
    active: z.boolean(),
    regionId: optStr(120),
    velocity: fin().min(0).max(5_000).optional(),
    hapticKind: hapticTelemetryKindSchema.optional(),
  }),
]);

export const stageHostMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('auth'), token: str(256) }),
  z.object({ type: z.literal('set_phase'), phase: experiencePhaseSchema, plateSlug: plateSlugSchema.optional() }),
  z.object({ type: z.literal('set_bpm'), bpm: fin().min(40).max(220) }),
  z.object({ type: z.literal('broadcast_narration'), text: str(400), highlightRegionId: optStr(120) }),
]);
