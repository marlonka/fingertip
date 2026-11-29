import {
  ESPRESSO_LIMITS,
  TACTILE_CONSTANTS,
  chartComparisonMarkerSchema,
  chartLutPointSchema,
  detectImageMagicBytes,
  flowPathSpecSchema,
  httpsUrlSchema,
  isValidOpenCubicFlowPath,
  livingAidSpecSchema,
  semanticRegionSchema,
  stringInstrumentSpecSchema,
  type AppLocale,
  type ChartComparisonMarker,
  type ChartLutPoint,
  type DetectedImageMime,
  type FlowPathSpec,
  type LivingAidSpec,
  type PlateKind,
  type SemanticRegion,
  type SemanticRole,
  type StringInstrumentSpec,
  type SvgBBox,
  type SvgPoint,
  type SvgViewBox,
  type VerifiedCitation,
} from '@fingertip/shared';
import type { GeminiClientTransport } from './client.js';
import {
  GEMINI_TIMEOUTS_MS,
  MAX_CLUSTER_JSON_BYTES,
  SYSTEM_BOUNDARY_PREAMBLE,
  normalizeClockBearingText,
  safeJsonParse,
  wrapUntrustedData,
} from './shared.js';

export interface ClusterHint {
  readonly id: string;
  readonly tag?: string;
  readonly text?: string;
  readonly role?: SemanticRole;
  readonly bbox: SvgBBox;
  readonly centroid: SvgPoint;
  readonly pathIds?: readonly string[];
  readonly nonRendered?: boolean;
  readonly strokeWidth?: number;
  readonly closed?: boolean;
  readonly outerHint?: boolean;
  readonly clockPos?: string;
}

export interface BindLivingAidInput {
  readonly title: string;
  readonly prompt: string;
  readonly kind: PlateKind;
  readonly appLocale?: AppLocale;
  readonly viewBox: SvgViewBox;
  readonly clusterSummaryJson?: string;
  readonly clusters?: readonly ClusterHint[];
  readonly textLabels?: readonly string[];
  readonly photoBytes?: Uint8Array | null;
  readonly referencePhotoBytes?: Uint8Array | null;
  readonly referencePhotoMimeType?: DetectedImageMime;
  readonly isFloorPlan?: boolean;
  readonly citations?: readonly VerifiedCitation[];
  readonly signal?: AbortSignal;
}

export interface SpatialClockBearing {
  readonly en: string;
  readonly zoneEn: string;
}

const LIVING_AID_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    mode: {
      type: 'string',
      enum: ['static', 'cardiac', 'strings', 'chart', 'map', 'hazard_scene', 'braille'],
    },
    baseBpm: { type: 'number' },
    sprintBpm: { type: 'number' },
    overviewSummary: { type: 'string' },
    flowPaths: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          regionId: { type: 'string' },
          d: { type: 'string' },
          baseBpm: { type: 'number' },
          directionLabel: { type: 'string' },
          color: { type: 'string' },
        },
        required: ['id', 'regionId', 'd', 'baseBpm', 'directionLabel'],
      },
    },
    strings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          regionId: { type: 'string' },
          noteHz: { type: 'number' },
          label: { type: 'string' },
          d: { type: 'string' },
        },
        required: ['id', 'regionId', 'noteHz', 'label', 'd'],
      },
    },
    chartLut: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          x: { type: 'number' },
          y: { type: 'number' },
          value: { type: 'number' },
          label: { type: 'string' },
        },
        required: ['x', 'y'],
      },
    },
    comparisonMarkers: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          xNorm: { type: 'number' },
          yNorm: { type: 'number' },
          label: { type: 'string' },
          valueText: { type: 'string' },
          sourceUrl: { type: 'string' },
          sourceTitle: { type: 'string' },
        },
        required: ['id', 'xNorm', 'yNorm', 'label', 'valueText', 'sourceUrl', 'sourceTitle'],
      },
    },
    regions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          label: { type: 'string' },
          description: { type: 'string' },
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
          bbox: {
            type: 'object',
            properties: {
              minX: { type: 'number' },
              minY: { type: 'number' },
              maxX: { type: 'number' },
              maxY: { type: 'number' },
            },
            required: ['minX', 'minY', 'maxX', 'maxY'],
          },
          centroid: {
            type: 'object',
            properties: {
              x: { type: 'number' },
              y: { type: 'number' },
            },
            required: ['x', 'y'],
          },
          pathIds: { type: 'array', items: { type: 'string' } },
          neighborHint: { type: 'string' },
          clockBearing: { type: 'string' },
        },
        required: [
          'id',
          'label',
          'description',
          'role',
          'material',
          'bbox',
          'centroid',
          'pathIds',
        ],
      },
    },
  },
  required: ['mode', 'overviewSummary', 'regions'],
};

export function deriveSpatialClockBearing(nx: number, ny: number): SpatialClockBearing {
  const dx = nx - 500;
  const dy = ny - 500;
  if (Math.hypot(dx, dy) < 120) {
    return { en: 'center', zoneEn: 'Central' };
  }
  const deg = ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360;
  const hour = Math.round(deg / 30) % 12 || 12;
  switch (hour) {
    case 12:
      return { en: "12 o'clock", zoneEn: 'Upper center' };
    case 1:
      return { en: "1 o'clock", zoneEn: 'Upper right' };
    case 2:
      return { en: "2 o'clock", zoneEn: 'Upper right' };
    case 3:
      return { en: "3 o'clock", zoneEn: 'Right side' };
    case 4:
      return { en: "4 o'clock", zoneEn: 'Lower right' };
    case 5:
      return { en: "5 o'clock", zoneEn: 'Lower right' };
    case 6:
      return { en: "6 o'clock", zoneEn: 'Bottom' };
    case 7:
      return { en: "7 o'clock", zoneEn: 'Lower left' };
    case 8:
      return { en: "8 o'clock", zoneEn: 'Lower left' };
    case 9:
      return { en: "9 o'clock", zoneEn: 'Left side' };
    case 10:
      return { en: "10 o'clock", zoneEn: 'Upper left' };
    default:
      return { en: "11 o'clock", zoneEn: 'Upper left' };
  }
}

function roundCoord(value: number): number {
  return Math.round(value * 100) / 100;
}

function denormX(nx: number, vb: SvgViewBox): number {
  return roundCoord(vb.x + (nx / 1000) * vb.width);
}

function denormY(ny: number, vb: SvgViewBox): number {
  return roundCoord(vb.y + (ny / 1000) * vb.height);
}

function extractNumericPairs(d: string): number[] {
  const tokens = d
    .replace(/[A-Za-z,]+/g, ' ')
    .trim()
    .split(/\s+/);
  const nums: number[] = [];
  for (const token of tokens) {
    if (token.length === 0) {
      continue;
    }
    const parsed = Number(token);
    if (Number.isFinite(parsed)) {
      nums.push(parsed);
    }
  }
  return nums;
}

function allCoordsInNormRange(coords: readonly number[]): boolean {
  if (coords.length === 0) {
    return false;
  }
  for (const n of coords) {
    if (n < -1 || n > 1001) {
      return false;
    }
  }
  return true;
}

function isIdentityNormViewBox(vb: SvgViewBox): boolean {
  return vb.x === 0 && vb.y === 0 && vb.width === 1000 && vb.height === 1000;
}

function projectOpenCubicFlowPathD(d: string, vb: SvgViewBox): string {
  const nums = extractNumericPairs(d);
  if (nums.length < 8 || (nums.length - 2) % 6 !== 0) {
    return d;
  }
  const mx = denormX(nums.at(0)!, vb);
  const my = denormY(nums.at(1)!, vb);
  const parts: string[] = [`M ${String(mx)} ${String(my)}`];
  for (let i = 2; i + 5 < nums.length; i += 6) {
    const x1 = denormX(nums.at(i)!, vb);
    const y1 = denormY(nums.at(i + 1)!, vb);
    const x2 = denormX(nums.at(i + 2)!, vb);
    const y2 = denormY(nums.at(i + 3)!, vb);
    const x3 = denormX(nums.at(i + 4)!, vb);
    const y3 = denormY(nums.at(i + 5)!, vb);
    parts.push(
      `C ${String(x1)} ${String(y1)} ${String(x2)} ${String(y2)} ${String(x3)} ${String(y3)}`
    );
  }
  const candidate = parts.join(' ');
  return isValidOpenCubicFlowPath(candidate) ? candidate : d;
}

function projectStringLinePathD(d: string, vb: SvgViewBox): string {
  const nums = extractNumericPairs(d);
  if (nums.length < 4) {
    return d;
  }
  const x1 = denormX(nums.at(0)!, vb);
  const y1 = denormY(nums.at(1)!, vb);
  const x2 = denormX(nums.at(nums.length - 2)!, vb);
  const y2 = denormY(nums.at(nums.length - 1)!, vb);
  return `M ${String(x1)} ${String(y1)} L ${String(x2)} ${String(y2)}`;
}

function isSummaryBackdropItem(item: {
  readonly tag?: unknown;
  readonly b?: unknown;
  readonly fill?: unknown;
  readonly stroke?: unknown;
}): boolean {
  if (item.tag !== 'rect' || !Array.isArray(item.b) || item.b.length < 4) {
    return false;
  }
  const width = Number(item.b.at(2)) - Number(item.b.at(0));
  const height = Number(item.b.at(3)) - Number(item.b.at(1));
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 960 || height < 960) {
    return false;
  }
  const fill = typeof item.fill === 'string' ? item.fill.trim().toLowerCase() : 'none';
  const stroke = typeof item.stroke === 'string' ? item.stroke.trim().toLowerCase() : 'none';
  const isWhiteFill =
    fill === '' || fill === 'none' || fill === 'white' || fill === '#fff' || fill === '#ffffff';
  const isBlankStroke =
    stroke === '' ||
    stroke === 'none' ||
    stroke === 'white' ||
    stroke === '#fff' ||
    stroke === '#ffffff';
  return isWhiteFill && isBlankStroke;
}

function parseEnrichedSummaryClusters(
  clusterSummaryJson: string | undefined,
  viewBox: SvgViewBox
): ClusterHint[] {
  if (!clusterSummaryJson || clusterSummaryJson.trim().length === 0) {
    return [];
  }
  const parsed = safeJsonParse(clusterSummaryJson);
  if (typeof parsed !== 'object' || parsed === null) {
    return [];
  }
  const rawClusters = (parsed as { clusters?: unknown }).clusters;
  if (!Array.isArray(rawClusters)) {
    return [];
  }

  const out: ClusterHint[] = [];
  for (const raw of rawClusters.slice(0, 64)) {
    if (typeof raw !== 'object' || raw === null) {
      continue;
    }
    const item = raw as {
      id?: unknown;
      tag?: unknown;
      b?: unknown;
      fill?: unknown;
      stroke?: unknown;
      sw?: unknown;
      closed?: unknown;
      outerHint?: unknown;
      clockPos?: unknown;
    };
    if (typeof item.id !== 'string' || item.id.length === 0 || isSummaryBackdropItem(item)) {
      continue;
    }
    if (!Array.isArray(item.b) || item.b.length < 4) {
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
    const minX = denormX(nMinX, viewBox);
    const minY = denormY(nMinY, viewBox);
    const maxX = denormX(nMaxX, viewBox);
    const maxY = denormY(nMaxY, viewBox);
    out.push({
      id: item.id,
      ...(typeof item.tag === 'string' ? { tag: item.tag } : {}),
      bbox: {
        minX: Math.min(minX, maxX),
        minY: Math.min(minY, maxY),
        maxX: Math.max(minX, maxX),
        maxY: Math.max(minY, maxY),
      },
      centroid: {
        x: roundCoord((minX + maxX) / 2),
        y: roundCoord((minY + maxY) / 2),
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
  return out;
}

function fitClustersPayloadToByteLimit(
  basePayload: {
    readonly viewBox?: SvgViewBox;
    readonly elementCount?: number;
    readonly labels?: readonly string[];
    readonly clusters: readonly unknown[];
  },
  maxBytes: number
): string {
  const clusters = [...basePayload.clusters];
  const labels = basePayload.labels ? [...basePayload.labels] : undefined;

  const serialize = (): string =>
    JSON.stringify({
      ...(basePayload.viewBox ? { viewBox: basePayload.viewBox } : {}),
      ...(basePayload.elementCount !== undefined ? { elementCount: basePayload.elementCount } : {}),
      ...(labels ? { labels } : {}),
      clusters,
    });

  let serialized = serialize();
  while (Buffer.byteLength(serialized, 'utf8') > maxBytes && clusters.length > 0) {
    clusters.pop();
    serialized = serialize();
  }
  while (labels && Buffer.byteLength(serialized, 'utf8') > maxBytes && labels.length > 0) {
    labels.pop();
    serialized = serialize();
  }
  if (Buffer.byteLength(serialized, 'utf8') > maxBytes) {
    return JSON.stringify({ clusters: [] });
  }
  return serialized;
}

/**
 * Serializes cluster hints strictly within `MAX_CLUSTER_JSON_BYTES` UTF-8 bytes by dropping
 * whole trailing cluster/label entries — never slicing mid-JSON.
 */
export function buildCompactClusterJson(input: BindLivingAidInput): string {
  if (input.clusterSummaryJson && input.clusterSummaryJson.trim().length > 0) {
    const trimmed = input.clusterSummaryJson.trim();
    if (Buffer.byteLength(trimmed, 'utf8') <= MAX_CLUSTER_JSON_BYTES) {
      return trimmed;
    }
    const parsed = safeJsonParse(trimmed);
    if (typeof parsed === 'object' && parsed !== null) {
      const record = parsed as {
        elementCount?: unknown;
        labels?: unknown;
        clusters?: unknown;
      };
      if (Array.isArray(record.clusters)) {
        const parsedLabels = Array.isArray(record.labels)
          ? record.labels.filter((item): item is string => typeof item === 'string').slice(0, 40)
          : undefined;
        return fitClustersPayloadToByteLimit(
          {
            viewBox: input.viewBox,
            ...(typeof record.elementCount === 'number' && Number.isFinite(record.elementCount)
              ? { elementCount: record.elementCount }
              : {}),
            ...(parsedLabels ? { labels: parsedLabels } : {}),
            clusters: record.clusters.slice(0, 64),
          },
          MAX_CLUSTER_JSON_BYTES
        );
      }
    }
  }

  const vw = Math.max(1, input.viewBox.width);
  const vh = Math.max(1, input.viewBox.height);
  const normX = (x: number): number => Math.round(((x - input.viewBox.x) / vw) * 1000);
  const normY = (y: number): number => Math.round(((y - input.viewBox.y) / vh) * 1000);

  const normalizedClusters = (input.clusters ?? [])
    .filter((c) => !c.nonRendered)
    .slice(0, 64)
    .map((c) => ({
      id: c.id,
      tag: c.tag ?? 'path',
      ...(c.text ? { text: c.text.slice(0, 80) } : {}),
      ...(c.role ? { role: c.role } : {}),
      b: [
        normX(c.bbox.minX),
        normY(c.bbox.minY),
        normX(c.bbox.maxX),
        normY(c.bbox.maxY),
      ],
      centroid: [normX(c.centroid.x), normY(c.centroid.y)],
      ...(c.strokeWidth !== undefined ? { sw: c.strokeWidth } : {}),
      ...(c.closed !== undefined ? { closed: c.closed } : {}),
      ...(c.outerHint !== undefined ? { outerHint: c.outerHint } : {}),
      ...(c.clockPos ? { clockPos: c.clockPos } : {}),
      pathIds: (c.pathIds ?? [c.id]).slice(0, 12),
    }));

  return fitClustersPayloadToByteLimit(
    {
      viewBox: input.viewBox,
      labels: (input.textLabels ?? []).slice(0, 40),
      clusters: normalizedClusters,
    },
    MAX_CLUSTER_JSON_BYTES
  );
}

export function synthesizeFallbackLivingAid(input: BindLivingAidInput): LivingAidSpec {
  const cleanTitle =
    input.title.trim().replace(/!+/g, '') ||
    (input.isFloorPlan ? 'Building Floor Plan' : 'Tactile illustration');
  const lower = `${cleanTitle} ${input.prompt}`.toLowerCase();
  let mode: LivingAidSpec['mode'] = 'static';
  if (input.isFloorPlan || input.kind === 'map') {
    mode = 'map';
  } else if (input.kind === 'scene_polygons') {
    mode = 'hazard_scene';
  } else if (input.kind === 'braille') {
    mode = 'braille';
  } else if (input.kind === 'chart') {
    mode = 'chart';
  } else if (/\b(heart|aorta|ventricle|cardiac|circulation)\b/.test(lower)) {
    mode = 'cardiac';
  } else if (/\b(guitar|violin|harp|cello|strings)\b/.test(lower)) {
    mode = 'strings';
  }

  const vw = Math.max(1, input.viewBox.width);
  const vh = Math.max(1, input.viewBox.height);
  const toNormX = (x: number): number =>
    Math.max(0, Math.min(1000, ((x - input.viewBox.x) / vw) * 1000));
  const toNormY = (y: number): number =>
    Math.max(0, Math.min(1000, ((y - input.viewBox.y) / vh) * 1000));

  const summaryClusters = parseEnrichedSummaryClusters(input.clusterSummaryJson, input.viewBox);
  const summaryById = new Map(summaryClusters.map((c) => [c.id, c]));

  const rawRenderedClusters: ClusterHint[] =
    input.clusters && input.clusters.some((c) => !c.nonRendered)
      ? input.clusters
          .filter((c) => !c.nonRendered)
          .map((c) => {
            const enriched = summaryById.get(c.id);
            if (!enriched) {
              return c;
            }
            return {
              ...c,
              ...(c.strokeWidth === undefined && enriched.strokeWidth !== undefined
                ? { strokeWidth: enriched.strokeWidth }
                : {}),
              ...(c.closed === undefined && enriched.closed !== undefined
                ? { closed: enriched.closed }
                : {}),
              ...(c.outerHint === undefined && enriched.outerHint !== undefined
                ? { outerHint: enriched.outerHint }
                : {}),
              ...(c.clockPos === undefined && enriched.clockPos !== undefined
                ? { clockPos: enriched.clockPos }
                : {}),
            };
          })
      : summaryClusters;

  const prioritizedClusters = [...rawRenderedClusters]
    .filter((c) => {
      const wNorm = toNormX(c.bbox.maxX) - toNormX(c.bbox.minX);
      const hNorm = toNormY(c.bbox.maxY) - toNormY(c.bbox.minY);
      return !(c.tag === 'rect' && wNorm >= 960 && hNorm >= 960 && c.outerHint === false);
    })
    .sort((a, b) => {
      const aOuter = a.outerHint ? 1 : 0;
      const bOuter = b.outerHint ? 1 : 0;
      if (aOuter !== bOuter) {
        return bOuter - aOuter;
      }
      const areaA = Math.max(1, (a.bbox.maxX - a.bbox.minX) * (a.bbox.maxY - a.bbox.minY));
      const areaB = Math.max(1, (b.bbox.maxX - b.bbox.minX) * (b.bbox.maxY - b.bbox.minY));
      return areaB - areaA;
    });

  const regions: SemanticRegion[] = [];
  const usedLabels = new Set<string>();
  const defaultMaterial: SemanticRegion['material'] =
    mode === 'strings'
      ? 'string'
      : mode === 'cardiac'
        ? 'organic'
        : input.isFloorPlan
          ? 'stone'
          : 'paper';

  for (const cluster of prioritizedClusters.slice(0, 12)) {
    const cxNorm = toNormX(cluster.centroid.x);
    const cyNorm = toNormY(cluster.centroid.y);
    const bearing = deriveSpatialClockBearing(cxNorm, cyNorm);
    const isOuter = cluster.outerHint === true;
    const rawText = cluster.text?.trim();

    let label: string;
    let description: string;
    let neighborHint: string;

    if (rawText && rawText.length > 0) {
      label = rawText.slice(0, 110);
      description = `${label} sits at ${bearing.en} on the ${cleanTitle} plate, marked by raised tactile contours.`;
      neighborHint = `positioned near ${bearing.en} inside the outer contour`;
    } else if (isOuter) {
      const baseLabel = input.isFloorPlan
        ? `Exterior perimeter of ${cleanTitle}`
        : `Outer contour of ${cleanTitle}`;
      label = usedLabels.has(baseLabel)
        ? `${bearing.zoneEn} outer boundary (${bearing.en})`
        : baseLabel;
      description = input.isFloorPlan
        ? `Bold thick exterior building wall of ${cleanTitle} spanning ${bearing.en === 'center' ? 'the main floor plan perimeter' : bearing.en}.`
        : `Bold thick outer contour of ${cleanTitle} spanning ${bearing.en === 'center' ? 'the main vertical frame' : bearing.en}, giving the unmistakable primary silhouette.`;
      neighborHint = 'encloses the finer interior structural lines inside the shape';
    } else {
      const baseLabel =
        bearing.en === 'center'
          ? input.isFloorPlan
            ? 'Central corridor zone'
            : 'Central interior structure'
          : input.isFloorPlan
            ? `${bearing.zoneEn} room or zone (${bearing.en})`
            : `${bearing.zoneEn} interior detail (${bearing.en})`;
      label = usedLabels.has(baseLabel)
        ? `${bearing.zoneEn} structural line (${bearing.en})`
        : baseLabel;
      description = input.isFloorPlan
        ? `Interior room or corridor wall of ${cleanTitle} at ${bearing.en}, framed inside the thicker exterior building wall.`
        : `Crisp thinner interior structural line of ${cleanTitle} at ${bearing.en}, contrasting clearly against the heavier outer boundary.`;
      neighborHint = `inside the thick outer contour near ${bearing.en}`;
    }

    usedLabels.add(label);

    const parsed = semanticRegionSchema.safeParse({
      id: cluster.id,
      label: label.slice(0, 110),
      description: description.slice(0, 560),
      role: isOuter
        ? 'contour'
        : (cluster.role ?? (rawText ? 'text' : cluster.closed ? 'region' : 'path')),
      material: defaultMaterial,
      bbox: cluster.bbox,
      centroid: cluster.centroid,
      pathIds:
        cluster.pathIds && cluster.pathIds.length > 0 ? [...cluster.pathIds] : [cluster.id],
      clockBearing: bearing.en,
      neighborHint,
    });
    if (parsed.success) {
      regions.push(parsed.data);
    }
  }

  if (regions.length === 0) {
    const cx = Math.round(input.viewBox.x + input.viewBox.width / 2);
    const cy = Math.round(input.viewBox.y + input.viewBox.height / 2);
    regions.push({
      id: 'plate_primary',
      label: (input.isFloorPlan
        ? `Exterior perimeter of ${cleanTitle}`
        : `Outer contour of ${cleanTitle}`
      ).slice(0, 110),
      description: `Bold primary tactile silhouette of ${cleanTitle} centered on the vertical canvas.`,
      role: 'contour',
      material: defaultMaterial,
      bbox: {
        minX: input.viewBox.x,
        minY: input.viewBox.y,
        maxX: input.viewBox.x + input.viewBox.width,
        maxY: input.viewBox.y + input.viewBox.height,
      },
      centroid: { x: cx, y: cy },
      pathIds: ['plate_primary'],
      clockBearing: 'center',
      neighborHint: 'main vertical outline filling the screen',
    });
  }

  const flowPaths: FlowPathSpec[] = [];
  if (mode === 'cardiac') {
    const w = input.viewBox.width;
    const h = input.viewBox.height;
    const ox = input.viewBox.x;
    const oy = input.viewBox.y;
    const candidatePath = `M ${String(Math.round(ox + w * 0.45))} ${String(Math.round(oy + h * 0.68))} C ${String(Math.round(ox + w * 0.48))} ${String(Math.round(oy + h * 0.46))} ${String(Math.round(ox + w * 0.56))} ${String(Math.round(oy + h * 0.25))} ${String(Math.round(ox + w * 0.62))} ${String(Math.round(oy + h * 0.16))}`;
    if (isValidOpenCubicFlowPath(candidatePath)) {
      flowPaths.push({
        id: 'flow_aorta_arch',
        regionId: regions.at(0)?.id ?? 'plate_primary',
        d: candidatePath,
        baseBpm: TACTILE_CONSTANTS.RESTING_BPM,
        directionLabel: 'Left ventricle into aortic arch',
        color: '#FFCF22',
      });
    }
  }

  const strings: StringInstrumentSpec[] = [];
  if (mode === 'strings') {
    const tuning: ReadonlyArray<{ label: string; noteHz: number }> = [
      { label: 'Low E string', noteHz: 82.41 },
      { label: 'A string', noteHz: 110.0 },
      { label: 'D string', noteHz: 146.83 },
      { label: 'G string', noteHz: 196.0 },
      { label: 'B string', noteHz: 246.94 },
      { label: 'High E string', noteHz: 329.63 },
    ];
    const ox = input.viewBox.x;
    const oy = input.viewBox.y;
    const w = input.viewBox.width;
    const h = input.viewBox.height;
    for (const [idx, note] of tuning.entries()) {
      const y = Math.round(oy + h * (0.35 + idx * 0.055));
      strings.push({
        id: `string_${String(idx + 1)}`,
        regionId: regions.at(0)?.id ?? 'plate_primary',
        noteHz: note.noteHz,
        label: note.label,
        d: `M ${String(Math.round(ox + w * 0.18))} ${String(y)} L ${String(Math.round(ox + w * 0.82))} ${String(y)}`,
      });
    }
  }

  const comparisonMarkers: ChartComparisonMarker[] = [];
  if (mode === 'chart' && input.citations && input.citations.length > 0) {
    const firstCite = input.citations.at(0);
    if (firstCite && httpsUrlSchema.safeParse(firstCite.url).success) {
      comparisonMarkers.push({
        id: 'cmp_live_1',
        xNorm: 0.78,
        yNorm: 0.32,
        label: 'Verified reference point',
        valueText: firstCite.title.slice(0, 60),
        sourceUrl: firstCite.url,
        sourceTitle: firstCite.title.slice(0, 140),
      });
    }
  }

  const interiorBearingsEn: string[] = [];
  for (const r of regions) {
    if (r.role === 'contour') {
      continue;
    }
    const bEn = r.clockBearing ?? 'center';
    if (!interiorBearingsEn.includes(bEn)) {
      interiorBearingsEn.push(bEn);
    }
    if (interiorBearingsEn.length >= 3) {
      break;
    }
  }

  const overviewSummary = input.isFloorPlan
    ? interiorBearingsEn.length > 0
      ? `${cleanTitle} shows bold exterior building perimeter walls framing interior rooms and corridors near ${interiorBearingsEn.join(', ')}. Sweep along the perimeter first, then explore inward or say zoom in to inspect rooms and exits.`
      : `${cleanTitle} shows a raised-line 2D floor plan with bold exterior building perimeter walls and finer interior rooms and hallways. Sweep along the perimeter first, then move inward to feel corridors and exits.`
    : interiorBearingsEn.length > 0
      ? `${cleanTitle} fills the upright canvas with a bold thick outer contour framing the main silhouette. Finer interior structural lines sit near ${interiorBearingsEn.join(', ')} so you can trace the outline first and then explore inner parts.`
      : `${cleanTitle} stands centered on the upright canvas with a bold thick outer contour defining its primary silhouette. Sweep slowly along the heavy outer ridge first, then move inward to feel finer structural details.`;

  return {
    mode,
    ...(mode === 'cardiac'
      ? { baseBpm: TACTILE_CONSTANTS.RESTING_BPM, sprintBpm: TACTILE_CONSTANTS.SPRINT_BPM }
      : {}),
    flowPaths,
    strings,
    chartLut: [],
    comparisonMarkers,
    regions,
    overviewSummary,
  };
}

export function sanitizeLivingAidFromModel(
  raw: unknown,
  fallback: LivingAidSpec,
  viewBox?: SvgViewBox
): LivingAidSpec {
  if (typeof raw !== 'object' || raw === null) {
    return fallback;
  }
  const obj = raw as Record<string, unknown>;

  let validFlowPaths: FlowPathSpec[] = [];
  if (Array.isArray(obj['flowPaths'])) {
    for (const item of obj['flowPaths']) {
      const parsed = flowPathSpecSchema.safeParse(item);
      if (parsed.success && isValidOpenCubicFlowPath(parsed.data.d)) {
        validFlowPaths.push(parsed.data);
      }
    }
  }

  let validStrings: StringInstrumentSpec[] = [];
  if (Array.isArray(obj['strings'])) {
    for (const item of obj['strings']) {
      const parsed = stringInstrumentSpecSchema.safeParse(item);
      if (parsed.success) {
        validStrings.push(parsed.data);
      }
    }
  }

  let validLut: ChartLutPoint[] = [];
  if (Array.isArray(obj['chartLut'])) {
    for (const item of obj['chartLut']) {
      const parsed = chartLutPointSchema.safeParse(item);
      if (parsed.success) {
        validLut.push(parsed.data);
      }
    }
    validLut.sort((a, b) => a.x - b.x);
  }

  const validMarkers: ChartComparisonMarker[] = [];
  if (Array.isArray(obj['comparisonMarkers'])) {
    for (const item of obj['comparisonMarkers']) {
      const parsed = chartComparisonMarkerSchema.safeParse(item);
      if (parsed.success) {
        validMarkers.push(parsed.data);
      }
    }
  }

  let validRegions: SemanticRegion[] = [];
  if (Array.isArray(obj['regions'])) {
    for (const item of obj['regions']) {
      const parsed = semanticRegionSchema.safeParse(item);
      if (parsed.success) {
        validRegions.push({
          ...parsed.data,
          description: parsed.data.description.replace(/!+/g, '.').trim(),
          ...(parsed.data.clockBearing
            ? { clockBearing: normalizeClockBearingText(parsed.data.clockBearing) }
            : {}),
        });
      }
    }
  }

  // Project Gemini's [0..1000] cluster-grid coordinates deterministically into true SVG viewBox space
  // before falling back to fallback.* (which is already computed in viewBox space).
  if (viewBox && viewBox.width > 0 && viewBox.height > 0 && !isIdentityNormViewBox(viewBox)) {
    const regionCoords: number[] = [];
    for (const r of validRegions) {
      regionCoords.push(
        r.bbox.minX,
        r.bbox.minY,
        r.bbox.maxX,
        r.bbox.maxY,
        r.centroid.x,
        r.centroid.y
      );
    }
    if (allCoordsInNormRange(regionCoords)) {
      validRegions = validRegions.map((r) => {
        const xA = denormX(r.bbox.minX, viewBox);
        const xB = denormX(r.bbox.maxX, viewBox);
        const yA = denormY(r.bbox.minY, viewBox);
        const yB = denormY(r.bbox.maxY, viewBox);
        return {
          ...r,
          bbox: {
            minX: Math.min(xA, xB),
            minY: Math.min(yA, yB),
            maxX: Math.max(xA, xB),
            maxY: Math.max(yA, yB),
          },
          centroid: {
            x: denormX(r.centroid.x, viewBox),
            y: denormY(r.centroid.y, viewBox),
          },
        };
      });
    }

    const flowCoords = validFlowPaths.flatMap((fp) => extractNumericPairs(fp.d));
    if (allCoordsInNormRange(flowCoords)) {
      validFlowPaths = validFlowPaths.map((fp) => ({
        ...fp,
        d: projectOpenCubicFlowPathD(fp.d, viewBox),
      }));
    }

    const stringCoords = validStrings.flatMap((s) => extractNumericPairs(s.d));
    if (allCoordsInNormRange(stringCoords)) {
      validStrings = validStrings.map((s) => ({
        ...s,
        d: projectStringLinePathD(s.d, viewBox),
      }));
    }

    const lutCoords = validLut.flatMap((pt) => [pt.x, pt.y]);
    if (allCoordsInNormRange(lutCoords)) {
      validLut = validLut
        .map((pt) => ({
          ...pt,
          x: denormX(pt.x, viewBox),
          y: denormY(pt.y, viewBox),
        }))
        .sort((a, b) => a.x - b.x);
    }
  }

  const candidate = {
    mode: typeof obj['mode'] === 'string' ? obj['mode'] : fallback.mode,
    ...(typeof obj['baseBpm'] === 'number'
      ? { baseBpm: obj['baseBpm'] }
      : fallback.baseBpm !== undefined
        ? { baseBpm: fallback.baseBpm }
        : {}),
    ...(typeof obj['sprintBpm'] === 'number'
      ? { sprintBpm: obj['sprintBpm'] }
      : fallback.sprintBpm !== undefined
        ? { sprintBpm: fallback.sprintBpm }
        : {}),
    flowPaths: validFlowPaths.length > 0 ? validFlowPaths : fallback.flowPaths,
    strings: validStrings.length > 0 ? validStrings : fallback.strings,
    chartLut: validLut.slice(0, 256),
    comparisonMarkers:
      validMarkers.length > 0 ? validMarkers : fallback.comparisonMarkers,
    regions: validRegions.length > 0 ? validRegions : fallback.regions,
    overviewSummary:
      typeof obj['overviewSummary'] === 'string' && obj['overviewSummary'].trim().length > 0
        ? obj['overviewSummary'].replace(/!+/g, '.').trim().slice(0, 950)
        : fallback.overviewSummary,
  };

  const validated = livingAidSpecSchema.safeParse(candidate);
  return validated.success ? validated.data : fallback;
}

/**
 * Zero-Rasterizer `LivingAidSpec` Binder (`gemini-4-neon`, `thinking_level: 'medium'`, `store: false`).
 * Grounded on `< 15 KB` `[0..1000]` cluster JSON plus optional aligned PNG and (for 2D floor plans)
 * the original photographed floor-plan image so Gemini reads map legends, room numbers, room names,
 * stairs, elevators, corridors, entrances, and emergency exits into `livingAid.regions`.
 */
export async function bindLivingAidSpec(
  transport: GeminiClientTransport,
  input: BindLivingAidInput
): Promise<LivingAidSpec> {
  const fallback = synthesizeFallbackLivingAid(input);
  if (!transport.v1Client) {
    return fallback;
  }

  const compactClusterJson = buildCompactClusterJson(input);
  const citationContext =
    input.citations && input.citations.length > 0
      ? input.citations
          .slice(0, 4)
          .map((c) => `${c.title} (${c.url}): ${c.snippet}`)
          .join('\n')
      : '';

  const hasOriginalFloorPlanPhoto = Boolean(
    input.isFloorPlan &&
      input.referencePhotoBytes &&
      input.referencePhotoBytes.byteLength > 0 &&
      input.referencePhotoBytes.byteLength <= ESPRESSO_LIMITS.MAX_REF_IMAGE_BYTES
  );
  const hasAlignedEspressoPhoto = Boolean(
    input.photoBytes &&
      input.photoBytes.byteLength > 0 &&
      input.photoBytes.byteLength <= ESPRESSO_LIMITS.MAX_REF_IMAGE_BYTES
  );

  const textPrompt = input.isFloorPlan
    ? [
        'Bind a spatially accurate English-only LivingAidSpec (mode: "map") for this photographed 2D building floor plan or campus map converted into a clean text-free tactile vector plate.',
        hasOriginalFloorPlanPhoto
          ? hasAlignedEspressoPhoto
            ? 'Attached images: Image 1 is the ORIGINAL photographed 2D building floor plan containing the printed map legend, symbols, room numbers, room names, stairs, elevators, corridors, entrances, and emergency exits. Image 2 is the aligned text-free raised-line vector preview corresponding 1:1 to svg_cluster_summary.'
            : 'Attached image: The ORIGINAL photographed 2D building floor plan containing the printed map legend, symbols, room numbers, room names, stairs, elevators, corridors, entrances, and emergency exits.'
          : 'Use svg_cluster_summary to identify the exterior perimeter walls and interior rooms, corridors, and emergency exits.',
        'CRITICAL FLOOR PLAN LEGEND & ROOM MAPPING INSTRUCTIONS (ENGLISH ONLY):',
        '1. Carefully read the printed map legend, color/symbol key, room numbers, room names, departments, hallways/corridors, lobbies, staircases, elevators, restrooms, main entrances, and emergency exits from the original floor plan photo.',
        '2. Map every distinct room, corridor, entrance, stair, elevator, and emergency exit accurately onto livingAid.regions in [0..1000] x [0..1000] normalized coordinates aligned to the corresponding SVG geometry in svg_cluster_summary (emit 8 to 24 well-separated regions covering the perimeter plus all major rooms, corridors, stairs, elevators, and exits).',
        '3. pathIds: copy exact cluster id strings from svg_cluster_summary.clusters whenever matching wall/room clusters exist so fingertip touch and 3x voice zoom highlight the exact room or corridor.',
        '4. label (English ONLY): keep each region label ultra-concise (1 to 4 words, e.g. "Room 204", "Main Entrance", "Emergency Exit East", "North Stairs", "Elevator", "Central Corridor", "Lecture Hall B") so fast Gradium touch narration speaks instantaneously under the moving finger.',
        '5. description (English ONLY): write 1 calm, practical orientation and security sentence (zero exclamation marks, zero emojis, zero markdown) stating what the room or landmark is, how it connects to corridors, and its nearest stairs or emergency exit.',
        '6. clockBearing (e.g. "12 o\'clock", "3 o\'clock", "6 o\'clock", "center") and concrete neighborHint (e.g. "along the north corridor next to Elevator 1 and Emergency Exit") on EVERY region.',
        '7. overviewSummary (English ONLY): write 2 calm spoken sentences (25 to 55 words, zero exclamation marks, zero markdown) orienting a blind user to the building shape, main entrance, primary corridor spine, stairs/elevators, and emergency exits by clock-face bearing.',
        wrapUntrustedData('plate_title', input.title.slice(0, 160)),
        wrapUntrustedData('plate_prompt', input.prompt.slice(0, 1_000)),
        wrapUntrustedData('svg_cluster_summary', compactClusterJson),
      ]
        .filter((part) => part.length > 0)
        .join('\n')
    : [
        `Bind a rich, spatially accurate English-only LivingAidSpec for this blind-first tactile illustration (kind: ${input.kind}).`,
        'How to read svg_cluster_summary: each cluster entry has id (exact SVG element/group id), tag, b ([minX, minY, maxX, maxY] in [0..1000]), optional sw (stroke width — heavier values mark the extra-thick primary outer contours), closed (true for closed contours), outerHint (true for primary outer silhouette walls), and clockPos ("top", "upper-left", "center", "lower-right", etc.). Use outerHint, sw, closed, and clockPos together to identify which cluster is the bold outer contour vs each interior structural landmark even when no photo or text labels are attached.',
        'REQUIRED OUTPUT QUALITY (ENGLISH ONLY):',
        '1. overviewSummary (English): write exactly 2 calm, vivid spoken sentences (20 to 45 words total, strictly zero exclamation marks, zero emojis, zero markdown). Immediately describe the overall unmistakable 2D shape, where the bold thick outer outline sits on the tall canvas, and where the key interior structural parts sit by clock-face position (e.g. 12 o\'clock, 3 o\'clock, 6 o\'clock, center) so a blind explorer forms a clear mental picture before touching the screen.',
        '2. regions: emit 5 to 9 well-separated, non-overlapping semantic regions covering the primary thick outer silhouette (role: "contour") plus the major top, middle, bottom, left, and right structural landmarks of the subject:',
        '   - pathIds: copy exact cluster id strings from svg_cluster_summary.clusters whenever available so touch hit-testing and single-part highlighting align 1:1 with the real SVG paths.',
        '   - bbox and centroid: emit ALL coordinates strictly in the [0..1000] x [0..1000] normalized cluster grid closely matching the real cluster positions (the server projects them deterministically into SVG viewBox coordinates).',
        '   - clockBearing (e.g. "12 o\'clock", "2 o\'clock", "3 o\'clock", "6 o\'clock", "9 o\'clock", "center") and concrete neighborHint (e.g. "just below the aortic arch", "inside the outer shell to the right of the center") on EVERY region.',
        '   - label (concise 1 to 4 English words for fast touch narration) and description (1 crisp, genuinely informative English sentence, zero exclamation marks, zero emojis) describing BOTH how the structure feels/is shaped in 2D space AND what it is or does — NEVER write generic filler like "Part of the illustration" or "Region 1".',
        '3. Domain living aids: for cardiac/anatomy flow, emit 1-4 directional open cubic Bezier flowPaths strictly matching "M x y C x1 y1 x2 y2 x3 y3" in [0..1000] coordinates (NEVER closed Z paths) with baseBpm 72 and sprintBpm 150. For stringed instruments (guitar, violin, harp), emit all 6 playable strings (E2 82.41, A2 110, D3 146.83, G3 196, B3 246.94, E4 329.63) as straight line paths "M x1 y1 L x2 y2" in [0..1000] coordinates. For charts, emit an ordered chartLut array of 6 to 24 key { x, y, value, label } points along the primary data curve in [0..1000] coordinates for continuous pitch sonification, and with live citations optionally emit comparisonMarkers using ONLY verified https:// URLs from the provided citations.',
        wrapUntrustedData('plate_title', input.title.slice(0, 160)),
        wrapUntrustedData('plate_prompt', input.prompt.slice(0, 1_000)),
        wrapUntrustedData('svg_cluster_summary', compactClusterJson),
        citationContext ? wrapUntrustedData('verified_citations', citationContext) : '',
      ]
        .filter((part) => part.length > 0)
        .join('\n');

  const blocks: Array<
    | { type: 'text'; text: string }
    | { type: 'image'; data: string; mime_type: DetectedImageMime; resolution: 'low' | 'high' }
  > = [{ type: 'text', text: textPrompt }];

  if (hasOriginalFloorPlanPhoto && input.referencePhotoBytes) {
    const refMime =
      input.referencePhotoMimeType ?? detectImageMagicBytes(input.referencePhotoBytes);
    if (refMime) {
      blocks.push({
        type: 'image',
        data: Buffer.from(input.referencePhotoBytes).toString('base64'),
        mime_type: refMime,
        resolution: 'high',
      });
    }
  }

  if (hasAlignedEspressoPhoto && input.photoBytes) {
    blocks.push({
      type: 'image',
      data: Buffer.from(input.photoBytes).toString('base64'),
      mime_type: 'image/png',
      resolution: 'low',
    });
  }

  try {
    const { outputText } = await transport.runNeon({
      input: [{ type: 'user_input', content: blocks }],
      systemInstruction: `${SYSTEM_BOUNDARY_PREAMBLE} Return strict JSON conforming to the LivingAidSpec schema.`,
      responseFormatSchema: LIVING_AID_JSON_SCHEMA,
      thinkingLevel: input.isFloorPlan ? 'medium' : 'low',
      store: false,
      timeoutMs: GEMINI_TIMEOUTS_MS.VISION,
      signal: input.signal,
    });

    const parsedJson = safeJsonParse(outputText);
    return sanitizeLivingAidFromModel(parsedJson, fallback, input.viewBox);
  } catch (err) {
    transport.logger?.warn?.(
      { reason: err instanceof Error ? err.message : 'living_aid_bind_error' },
      'LivingAidSpec binder failed; using deterministic fallback'
    );
    return fallback;
  }
}
