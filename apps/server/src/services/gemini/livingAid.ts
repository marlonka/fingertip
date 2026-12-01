import {
  ESPRESSO_LIMITS, TACTILE_CONSTANTS, chartComparisonMarkerSchema, chartLutPointSchema,
  flowPathSpecSchema, httpsUrlSchema, isValidOpenCubicFlowPath, livingAidSpecSchema,
  semanticRegionSchema, stringInstrumentSpecSchema,
  type AppLocale, type ChartComparisonMarker, type ChartLutPoint, type FlowPathSpec,
  type LivingAidSpec, type PlateKind, type SemanticRegion, type SemanticRole,
  type StringInstrumentSpec, type SvgBBox, type SvgPoint, type SvgViewBox, type VerifiedCitation,
} from '@fingertip/shared';
import type { GeminiClientTransport } from './client.js';
import {
  GEMINI_TIMEOUTS_MS, MAX_CLUSTER_JSON_BYTES, SYSTEM_BOUNDARY_PREAMBLE,
  normalizeClockBearingText, safeJsonParse, wrapUntrustedData,
} from './shared.js';

export interface ClusterHint {
  readonly id: string; readonly tag?: string; readonly text?: string; readonly role?: SemanticRole;
  readonly bbox: SvgBBox; readonly centroid: SvgPoint; readonly pathIds?: readonly string[];
  readonly nonRendered?: boolean; readonly strokeWidth?: number; readonly closed?: boolean;
  readonly outerHint?: boolean; readonly clockPos?: string;
}

export interface BindLivingAidInput {
  readonly title: string; readonly prompt: string; readonly kind: PlateKind; readonly appLocale?: AppLocale;
  readonly viewBox: SvgViewBox; readonly clusterSummaryJson?: string; readonly clusters?: readonly ClusterHint[];
  readonly textLabels?: readonly string[]; readonly photoBytes?: Uint8Array | null;
  readonly citations?: readonly VerifiedCitation[]; readonly signal?: AbortSignal;
}

export interface SpatialClockBearing { readonly en: string; readonly zoneEn: string }

const S = { type: 'string' };
const N = { type: 'number' };
const sObj = (properties: Record<string, unknown>, required: readonly string[]) => ({ type: 'object', properties, required: [...required] });
const sArr = (items: Record<string, unknown>) => ({ type: 'array', items });

const LIVING_AID_JSON_SCHEMA: Record<string, unknown> = sObj({
  mode: { type: 'string', enum: ['static', 'cardiac', 'strings', 'chart', 'map', 'hazard_scene', 'braille'] },
  baseBpm: N, sprintBpm: N, overviewSummary: S,
  flowPaths: sArr(sObj({ id: S, regionId: S, d: S, baseBpm: N, directionLabel: S, color: S }, ['id', 'regionId', 'd', 'baseBpm', 'directionLabel'])),
  strings: sArr(sObj({ id: S, regionId: S, noteHz: N, label: S, d: S }, ['id', 'regionId', 'noteHz', 'label', 'd'])),
  chartLut: sArr(sObj({ x: N, y: N, value: N, label: S }, ['x', 'y'])),
  comparisonMarkers: sArr(sObj({ id: S, xNorm: N, yNorm: N, label: S, valueText: S, sourceUrl: S, sourceTitle: S }, ['id', 'xNorm', 'yNorm', 'label', 'valueText', 'sourceUrl', 'sourceTitle'])),
  regions: sArr(sObj({
    id: S, label: S, description: S,
    role: { type: 'string', enum: ['contour', 'region', 'path', 'poi', 'text', 'hazard_hot', 'hazard_spill', 'touch_button', 'flow'] },
    material: { type: 'string', enum: ['smooth', 'paper', 'metal', 'organic', 'water', 'wood', 'stone', 'hazard', 'string'] },
    bbox: sObj({ minX: N, minY: N, maxX: N, maxY: N }, ['minX', 'minY', 'maxX', 'maxY']),
    centroid: sObj({ x: N, y: N }, ['x', 'y']),
    pathIds: sArr(S), neighborHint: S, clockBearing: S,
  }, ['id', 'label', 'description', 'role', 'material', 'bbox', 'centroid', 'pathIds'])),
}, ['mode', 'overviewSummary', 'regions']);

const CLOCK_ZONES = [
  'Upper center', 'Upper right', 'Upper right', 'Right side', 'Lower right', 'Lower right',
  'Bottom', 'Lower left', 'Lower left', 'Left side', 'Upper left', 'Upper left',
] as const;
const BLANK_COLORS = new Set(['', 'none', 'white', '#fff', '#ffffff']);
const GUITAR_TUNING: ReadonlyArray<[string, number]> = [
  ['Low E string', 82.41], ['A string', 110.0], ['D string', 146.83],
  ['G string', 196.0], ['B string', 246.94], ['High E string', 329.63],
];

export function deriveSpatialClockBearing(nx: number, ny: number): SpatialClockBearing {
  const [dx, dy] = [nx - 500, ny - 500];
  if (Math.hypot(dx, dy) < 120) return { en: 'center', zoneEn: 'Central' };
  const hour = Math.round((((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360) / 30) % 12 || 12;
  return { en: `${String(hour)} o'clock`, zoneEn: CLOCK_ZONES.at(hour % 12) ?? 'Upper left' };
}

const roundCoord = (v: number): number => Math.round(v * 100) / 100;
const denormX = (nx: number, vb: SvgViewBox): number => roundCoord(vb.x + (nx / 1000) * vb.width);
const denormY = (ny: number, vb: SvgViewBox): number => roundCoord(vb.y + (ny / 1000) * vb.height);
const isIdentityNormViewBox = (vb: SvgViewBox): boolean => vb.x === 0 && vb.y === 0 && vb.width === 1000 && vb.height === 1000;
const allInNormRange = (coords: readonly number[]): boolean => coords.length > 0 && coords.every((n) => n >= -1 && n <= 1001);
const extractNums = (d: string): number[] => d.replace(/[A-Za-z,]+/g, ' ').trim().split(/\s+/).map(Number).filter(Number.isFinite);

function projectCubicPath(d: string, vb: SvgViewBox): string {
  const n = extractNums(d);
  if (n.length < 8 || (n.length - 2) % 6 !== 0) return d;
  const parts = [`M ${String(denormX(n.at(0) ?? 0, vb))} ${String(denormY(n.at(1) ?? 0, vb))}`];
  for (let i = 2; i + 5 < n.length; i += 6) {
    parts.push(`C ${String(denormX(n.at(i) ?? 0, vb))} ${String(denormY(n.at(i + 1) ?? 0, vb))} ${String(denormX(n.at(i + 2) ?? 0, vb))} ${String(denormY(n.at(i + 3) ?? 0, vb))} ${String(denormX(n.at(i + 4) ?? 0, vb))} ${String(denormY(n.at(i + 5) ?? 0, vb))}`);
  }
  const out = parts.join(' ');
  return isValidOpenCubicFlowPath(out) ? out : d;
}

function projectLinePath(d: string, vb: SvgViewBox): string {
  const n = extractNums(d);
  return n.length < 4 ? d : `M ${String(denormX(n.at(0) ?? 0, vb))} ${String(denormY(n.at(1) ?? 0, vb))} L ${String(denormX(n.at(-2) ?? 0, vb))} ${String(denormY(n.at(-1) ?? 0, vb))}`;
}

function isSummaryBackdrop(item: Record<string, unknown>): boolean {
  if (item['tag'] !== 'rect' || !Array.isArray(item['b']) || item['b'].length < 4) return false;
  const [w, h] = [Number(item['b'].at(2)) - Number(item['b'].at(0)), Number(item['b'].at(3)) - Number(item['b'].at(1))];
  if (!Number.isFinite(w) || !Number.isFinite(h) || w < 960 || h < 960) return false;
  const fill = typeof item['fill'] === 'string' ? item['fill'].trim().toLowerCase() : 'none';
  const stroke = typeof item['stroke'] === 'string' ? item['stroke'].trim().toLowerCase() : 'none';
  return BLANK_COLORS.has(fill) && BLANK_COLORS.has(stroke);
}

function parseEnrichedSummaryClusters(json: string | undefined, vb: SvgViewBox): ClusterHint[] {
  const parsed = json?.trim() ? safeJsonParse(json) : null;
  const rawList = typeof parsed === 'object' && parsed !== null ? (parsed as { clusters?: unknown }).clusters : null;
  if (!Array.isArray(rawList)) return [];

  const out: ClusterHint[] = [];
  for (const raw of rawList.slice(0, 64)) {
    if (typeof raw !== 'object' || raw === null) continue;
    const item = raw as Record<string, unknown>;
    if (typeof item['id'] !== 'string' || !item['id'] || isSummaryBackdrop(item) || !Array.isArray(item['b']) || item['b'].length < 4) continue;
    const c = item['b'].slice(0, 4).map(Number);
    if (c.some((v) => !Number.isFinite(v))) continue;
    const [x1, y1, x2, y2] = [denormX(c.at(0) ?? 0, vb), denormY(c.at(1) ?? 0, vb), denormX(c.at(2) ?? 0, vb), denormY(c.at(3) ?? 0, vb)];
    out.push({
      id: item['id'],
      ...(typeof item['tag'] === 'string' ? { tag: item['tag'] } : {}),
      bbox: { minX: Math.min(x1, x2), minY: Math.min(y1, y2), maxX: Math.max(x1, x2), maxY: Math.max(y1, y2) },
      centroid: { x: roundCoord((x1 + x2) / 2), y: roundCoord((y1 + y2) / 2) },
      pathIds: [item['id']], nonRendered: false,
      ...(typeof item['sw'] === 'number' && Number.isFinite(item['sw']) && item['sw'] > 0 ? { strokeWidth: item['sw'] } : {}),
      ...(typeof item['closed'] === 'boolean' ? { closed: item['closed'] } : {}),
      ...(typeof item['outerHint'] === 'boolean' ? { outerHint: item['outerHint'] } : {}),
      ...(typeof item['clockPos'] === 'string' && item['clockPos'] ? { clockPos: item['clockPos'] } : {}),
    });
  }
  return out;
}

function fitClustersPayload(
  base: { readonly viewBox?: SvgViewBox; readonly elementCount?: number; readonly labels?: readonly string[]; readonly clusters: readonly unknown[] },
  maxBytes: number
): string {
  const clusters = [...base.clusters];
  const labels = base.labels ? [...base.labels] : undefined;
  const encode = () => JSON.stringify({
    ...(base.viewBox ? { viewBox: base.viewBox } : {}),
    ...(base.elementCount !== undefined ? { elementCount: base.elementCount } : {}),
    ...(labels ? { labels } : {}),
    clusters,
  });
  let s = encode();
  while (Buffer.byteLength(s, 'utf8') > maxBytes && clusters.length > 0) { clusters.pop(); s = encode(); }
  while (labels && Buffer.byteLength(s, 'utf8') > maxBytes && labels.length > 0) { labels.pop(); s = encode(); }
  return Buffer.byteLength(s, 'utf8') <= maxBytes ? s : JSON.stringify({ clusters: [] });
}

export function buildCompactClusterJson(input: BindLivingAidInput): string {
  const trimmed = input.clusterSummaryJson?.trim() ?? '';
  if (trimmed) {
    if (Buffer.byteLength(trimmed, 'utf8') <= MAX_CLUSTER_JSON_BYTES) return trimmed;
    const parsed = safeJsonParse(trimmed);
    if (typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as { clusters?: unknown }).clusters)) {
      const rec = parsed as { elementCount?: unknown; labels?: unknown; clusters: unknown[] };
      const labels = Array.isArray(rec.labels) ? rec.labels.filter((x): x is string => typeof x === 'string').slice(0, 40) : undefined;
      return fitClustersPayload({
        viewBox: input.viewBox,
        ...(typeof rec.elementCount === 'number' && Number.isFinite(rec.elementCount) ? { elementCount: rec.elementCount } : {}),
        ...(labels ? { labels } : {}),
        clusters: rec.clusters.slice(0, 64),
      }, MAX_CLUSTER_JSON_BYTES);
    }
  }

  const nx = (x: number) => Math.round(((x - input.viewBox.x) / Math.max(1, input.viewBox.width)) * 1000);
  const ny = (y: number) => Math.round(((y - input.viewBox.y) / Math.max(1, input.viewBox.height)) * 1000);
  const clusters = (input.clusters ?? []).filter((c) => !c.nonRendered).slice(0, 64).map((c) => ({
    id: c.id, tag: c.tag ?? 'path',
    ...(c.text ? { text: c.text.slice(0, 80) } : {}),
    ...(c.role ? { role: c.role } : {}),
    b: [nx(c.bbox.minX), ny(c.bbox.minY), nx(c.bbox.maxX), ny(c.bbox.maxY)],
    centroid: [nx(c.centroid.x), ny(c.centroid.y)],
    ...(c.strokeWidth !== undefined ? { sw: c.strokeWidth } : {}),
    ...(c.closed !== undefined ? { closed: c.closed } : {}),
    ...(c.outerHint !== undefined ? { outerHint: c.outerHint } : {}),
    ...(c.clockPos ? { clockPos: c.clockPos } : {}),
    pathIds: (c.pathIds ?? [c.id]).slice(0, 12),
  }));
  return fitClustersPayload({ viewBox: input.viewBox, labels: (input.textLabels ?? []).slice(0, 40), clusters }, MAX_CLUSTER_JSON_BYTES);
}

export function synthesizeFallbackLivingAid(input: BindLivingAidInput): LivingAidSpec {
  const title = input.title.trim().replace(/!+/g, '') || 'Tactile illustration';
  const lower = `${title} ${input.prompt}`.toLowerCase();
  const mode: LivingAidSpec['mode'] =
    input.kind === 'map' || input.kind === 'braille' || input.kind === 'chart'
      ? input.kind
      : /\b(heart|aorta|ventricle|cardiac|circulation)\b/.test(lower) ? 'cardiac'
      : /\b(guitar|violin|harp|cello|strings)\b/.test(lower) ? 'strings' : 'static';

  const { x: ox, y: oy, width: w, height: h } = input.viewBox;
  const toNX = (x: number) => Math.max(0, Math.min(1000, ((x - ox) / Math.max(1, w)) * 1000));
  const toNY = (y: number) => Math.max(0, Math.min(1000, ((y - oy) / Math.max(1, h)) * 1000));

  const summaryClusters = parseEnrichedSummaryClusters(input.clusterSummaryJson, input.viewBox);
  const summaryById = new Map(summaryClusters.map((c) => [c.id, c]));
  const rendered = input.clusters?.some((c) => !c.nonRendered)
    ? input.clusters.filter((c) => !c.nonRendered).map((c) => {
        const e = summaryById.get(c.id);
        return e ? { ...c, strokeWidth: c.strokeWidth ?? e.strokeWidth, closed: c.closed ?? e.closed, outerHint: c.outerHint ?? e.outerHint, clockPos: c.clockPos ?? e.clockPos } : c;
      })
    : summaryClusters;

  const prioritized = rendered
    .filter((c) => !(c.tag === 'rect' && toNX(c.bbox.maxX) - toNX(c.bbox.minX) >= 960 && toNY(c.bbox.maxY) - toNY(c.bbox.minY) >= 960 && c.outerHint === false))
    .sort((a, b) => ((b.outerHint ? 1 : 0) - (a.outerHint ? 1 : 0)) ||
      (Math.max(1, (b.bbox.maxX - b.bbox.minX) * (b.bbox.maxY - b.bbox.minY)) - Math.max(1, (a.bbox.maxX - a.bbox.minX) * (a.bbox.maxY - a.bbox.minY))));

  const regions: SemanticRegion[] = [];
  const usedLabels = new Set<string>();
  const material: SemanticRegion['material'] = mode === 'strings' ? 'string' : mode === 'cardiac' ? 'organic' : 'paper';

  for (const cl of prioritized.slice(0, 12)) {
    const b = deriveSpatialClockBearing(toNX(cl.centroid.x), toNY(cl.centroid.y));
    const isOuter = cl.outerHint === true;
    const rawText = cl.text?.trim();
    const baseLabel = rawText || (isOuter ? `Outer contour of ${title}` : b.en === 'center' ? 'Central interior structure' : `${b.zoneEn} interior detail (${b.en})`);
    const label = rawText ? rawText : usedLabels.has(baseLabel) ? `${b.zoneEn} ${isOuter ? 'outer boundary' : 'structural line'} (${b.en})` : baseLabel;
    const description = rawText
      ? `${label.slice(0, 110)} sits at ${b.en} on the ${title} plate, marked by raised tactile contours.`
      : isOuter
        ? `Bold thick outer contour of ${title} spanning ${b.en === 'center' ? 'the main vertical frame' : b.en}, giving the unmistakable primary silhouette.`
        : `Crisp thinner interior structural line of ${title} at ${b.en}, contrasting clearly against the heavier outer boundary.`;
    const neighborHint = rawText ? `positioned near ${b.en} inside the outer contour`
      : isOuter ? 'encloses the finer interior structural lines inside the shape'
      : `inside the thick outer contour near ${b.en}`;
    usedLabels.add(label);

    const parsed = semanticRegionSchema.safeParse({
      id: cl.id, label: label.slice(0, 110), description: description.slice(0, 560),
      role: isOuter ? 'contour' : (cl.role ?? (rawText ? 'text' : cl.closed ? 'region' : 'path')),
      material, bbox: cl.bbox, centroid: cl.centroid,
      pathIds: cl.pathIds?.length ? [...cl.pathIds] : [cl.id], clockBearing: b.en, neighborHint,
    });
    if (parsed.success) regions.push(parsed.data);
  }

  if (!regions.length) {
    regions.push({
      id: 'plate_primary', label: `Outer contour of ${title}`.slice(0, 110),
      description: `Bold primary tactile silhouette of ${title} centered on the vertical canvas.`,
      role: 'contour', material,
      bbox: { minX: ox, minY: oy, maxX: ox + w, maxY: oy + h },
      centroid: { x: Math.round(ox + w / 2), y: Math.round(oy + h / 2) },
      pathIds: ['plate_primary'], clockBearing: 'center', neighborHint: 'main vertical outline filling the screen',
    });
  }

  const primaryId = regions.at(0)?.id ?? 'plate_primary';
  const flowPaths: FlowPathSpec[] = [];
  if (mode === 'cardiac') {
    const d = `M ${String(Math.round(ox + w * 0.45))} ${String(Math.round(oy + h * 0.68))} C ${String(Math.round(ox + w * 0.48))} ${String(Math.round(oy + h * 0.46))} ${String(Math.round(ox + w * 0.56))} ${String(Math.round(oy + h * 0.25))} ${String(Math.round(ox + w * 0.62))} ${String(Math.round(oy + h * 0.16))}`;
    if (isValidOpenCubicFlowPath(d)) {
      flowPaths.push({ id: 'flow_aorta_arch', regionId: primaryId, d, baseBpm: TACTILE_CONSTANTS.RESTING_BPM, directionLabel: 'Left ventricle into aortic arch', color: '#FFCF22' });
    }
  }
  const strings: StringInstrumentSpec[] = mode === 'strings'
    ? GUITAR_TUNING.map(([label, noteHz], idx) => {
        const y = Math.round(oy + h * (0.35 + idx * 0.055));
        return { id: `string_${String(idx + 1)}`, regionId: primaryId, noteHz, label, d: `M ${String(Math.round(ox + w * 0.18))} ${String(y)} L ${String(Math.round(ox + w * 0.82))} ${String(y)}` };
      })
    : [];
  const firstCite = mode === 'chart' ? input.citations?.at(0) : undefined;
  const comparisonMarkers: ChartComparisonMarker[] = firstCite && httpsUrlSchema.safeParse(firstCite.url).success
    ? [{ id: 'cmp_live_1', xNorm: 0.78, yNorm: 0.32, label: 'Verified reference point', valueText: firstCite.title.slice(0, 60), sourceUrl: firstCite.url, sourceTitle: firstCite.title.slice(0, 140) }]
    : [];

  const interiorBearings = [...new Set(regions.filter((r) => r.role !== 'contour').map((r) => r.clockBearing ?? 'center'))].slice(0, 3);
  const overviewSummary = interiorBearings.length
    ? `${title} fills the upright canvas with a bold thick outer contour framing the main silhouette. Finer interior structural lines sit near ${interiorBearings.join(', ')} so you can trace the outline first and then explore inner parts.`
    : `${title} stands centered on the upright canvas with a bold thick outer contour defining its primary silhouette. Sweep slowly along the heavy outer ridge first, then move inward to feel finer structural details.`;

  return {
    mode,
    ...(mode === 'cardiac' ? { baseBpm: TACTILE_CONSTANTS.RESTING_BPM, sprintBpm: TACTILE_CONSTANTS.SPRINT_BPM } : {}),
    flowPaths, strings, chartLut: [], comparisonMarkers, regions, overviewSummary,
  };
}

function parseValidItems<T>(
  raw: unknown,
  schema: { safeParse: (v: unknown) => { success: true; data: T } | { success: false } },
  filter?: (item: T) => boolean
): T[] {
  if (!Array.isArray(raw)) return [];
  const out: T[] = [];
  for (const item of raw) {
    const p = schema.safeParse(item);
    if (p.success && (!filter || filter(p.data))) out.push(p.data);
  }
  return out;
}

export function sanitizeLivingAidFromModel(raw: unknown, fallback: LivingAidSpec, viewBox?: SvgViewBox): LivingAidSpec {
  if (typeof raw !== 'object' || raw === null) return fallback;
  const obj = raw as Record<string, unknown>;

  let flowPaths = parseValidItems<FlowPathSpec>(obj['flowPaths'], flowPathSpecSchema, (fp) => isValidOpenCubicFlowPath(fp.d));
  let strings = parseValidItems<StringInstrumentSpec>(obj['strings'], stringInstrumentSpecSchema);
  let chartLut = parseValidItems<ChartLutPoint>(obj['chartLut'], chartLutPointSchema).sort((a, b) => a.x - b.x);
  const comparisonMarkers = parseValidItems<ChartComparisonMarker>(obj['comparisonMarkers'], chartComparisonMarkerSchema);
  let regions = parseValidItems<SemanticRegion>(obj['regions'], semanticRegionSchema).map((r) => ({
    ...r,
    description: r.description.replace(/!+/g, '.').trim(),
    ...(r.clockBearing ? { clockBearing: normalizeClockBearingText(r.clockBearing) } : {}),
  }));

  if (viewBox && viewBox.width > 0 && viewBox.height > 0 && !isIdentityNormViewBox(viewBox)) {
    if (allInNormRange(regions.flatMap((r) => [r.bbox.minX, r.bbox.minY, r.bbox.maxX, r.bbox.maxY, r.centroid.x, r.centroid.y]))) {
      regions = regions.map((r) => {
        const [xA, xB, yA, yB] = [denormX(r.bbox.minX, viewBox), denormX(r.bbox.maxX, viewBox), denormY(r.bbox.minY, viewBox), denormY(r.bbox.maxY, viewBox)];
        return { ...r, bbox: { minX: Math.min(xA, xB), minY: Math.min(yA, yB), maxX: Math.max(xA, xB), maxY: Math.max(yA, yB) }, centroid: { x: denormX(r.centroid.x, viewBox), y: denormY(r.centroid.y, viewBox) } };
      });
    }
    if (allInNormRange(flowPaths.flatMap((fp) => extractNums(fp.d)))) flowPaths = flowPaths.map((fp) => ({ ...fp, d: projectCubicPath(fp.d, viewBox) }));
    if (allInNormRange(strings.flatMap((s) => extractNums(s.d)))) strings = strings.map((s) => ({ ...s, d: projectLinePath(s.d, viewBox) }));
    if (allInNormRange(chartLut.flatMap((pt) => [pt.x, pt.y]))) chartLut = chartLut.map((pt) => ({ ...pt, x: denormX(pt.x, viewBox), y: denormY(pt.y, viewBox) })).sort((a, b) => a.x - b.x);
  }

  const baseBpm = typeof obj['baseBpm'] === 'number' ? obj['baseBpm'] : fallback.baseBpm;
  const sprintBpm = typeof obj['sprintBpm'] === 'number' ? obj['sprintBpm'] : fallback.sprintBpm;
  const summary = typeof obj['overviewSummary'] === 'string' ? obj['overviewSummary'].replace(/!+/g, '.').trim() : '';

  const validated = livingAidSpecSchema.safeParse({
    mode: typeof obj['mode'] === 'string' ? obj['mode'] : fallback.mode,
    ...(baseBpm !== undefined ? { baseBpm } : {}),
    ...(sprintBpm !== undefined ? { sprintBpm } : {}),
    flowPaths: flowPaths.length ? flowPaths : fallback.flowPaths,
    strings: strings.length ? strings : fallback.strings,
    chartLut: chartLut.slice(0, 256),
    comparisonMarkers: comparisonMarkers.length ? comparisonMarkers : fallback.comparisonMarkers,
    regions: regions.length ? regions : fallback.regions,
    overviewSummary: summary ? summary.slice(0, 950) : fallback.overviewSummary,
  });
  return validated.success ? validated.data : fallback;
}

export async function bindLivingAidSpec(transport: GeminiClientTransport, input: BindLivingAidInput): Promise<LivingAidSpec> {
  const fallback = synthesizeFallbackLivingAid(input);
  if (!transport.v1Client) return fallback;

  const citations = input.citations?.length
    ? input.citations.slice(0, 4).map((c) => `${c.title} (${c.url}): ${c.snippet}`).join('\n')
    : '';
  const textPrompt = [
    `Bind a spatially accurate English-only LivingAidSpec for this blind-first tactile educational illustration (kind: ${input.kind}).`,
    'svg_cluster_summary entries have id, tag, b ([minX,minY,maxX,maxY] in [0..1000]), optional sw (heavier = thick outer contours), closed, outerHint (true = primary outer silhouette), and clockPos.',
    '1. overviewSummary: 2 calm spoken English sentences (20-45 words, zero exclamation marks/emojis/markdown) describing the 2D shape, outer contour, and key interior parts by clock-face position.',
    '2. regions: 5-12 regions covering the primary outer silhouette (role: "contour") and distinct interior landmarks. Copy exact cluster ids into pathIds, emit [0..1000] bbox/centroid, clockBearing, concrete neighborHint, 1-4 word label, and 1 informative sentence (never generic filler).',
    '3. Domain living aids: cardiac/anatomy -> 1-4 open cubic Bezier flowPaths ("M x y C x1 y1 x2 y2 x3 y3" in [0..1000], never Z, baseBpm 72, sprintBpm 150); stringed instruments -> 6 straight strings ("M x1 y1 L x2 y2", E2 82.41..E4 329.63); charts -> 6-24 ordered chartLut points in [0..1000] and optional comparisonMarkers using verified https:// citation URLs.',
    wrapUntrustedData('plate_title', input.title.slice(0, 160)),
    wrapUntrustedData('plate_prompt', input.prompt.slice(0, 1_000)),
    wrapUntrustedData('svg_cluster_summary', buildCompactClusterJson(input)),
    citations ? wrapUntrustedData('verified_citations', citations) : '',
  ].filter(Boolean).join('\n');

  const blocks: Array<{ type: 'text'; text: string } | { type: 'image'; data: string; mime_type: 'image/png'; resolution: 'low' }> = [{ type: 'text', text: textPrompt }];
  if (input.photoBytes && input.photoBytes.byteLength > 0 && input.photoBytes.byteLength <= ESPRESSO_LIMITS.MAX_REF_IMAGE_BYTES) {
    blocks.push({ type: 'image', data: Buffer.from(input.photoBytes).toString('base64'), mime_type: 'image/png', resolution: 'low' });
  }

  try {
    const { outputText } = await transport.runNeon({
      input: [{ type: 'user_input', content: blocks }],
      systemInstruction: `${SYSTEM_BOUNDARY_PREAMBLE} Return strict JSON conforming to the LivingAidSpec schema.`,
      responseFormatSchema: LIVING_AID_JSON_SCHEMA,
      thinkingLevel: 'low',
      store: false,
      timeoutMs: GEMINI_TIMEOUTS_MS.VISION,
      signal: input.signal,
    });
    return sanitizeLivingAidFromModel(safeJsonParse(outputText), fallback, input.viewBox);
  } catch (err) {
    transport.logger?.warn?.({ reason: err instanceof Error ? err.message : 'living_aid_bind_error' }, 'LivingAidSpec binder failed; using deterministic fallback');
    return fallback;
  }
}
