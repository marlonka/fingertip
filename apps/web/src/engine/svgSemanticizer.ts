import RBush from 'rbush';
import type {
  AppLocale,
  LivingAidSpec,
  SemanticRegion,
  StringInstrumentSpec,
  SvgBBox,
  SvgPoint,
  SvgViewBox,
  TactilePlate,
} from '@fingertip/shared';
import { sampleElementContourPoints } from './fourierTimbre';
import { computeClockBearing } from './orientationAids';
import { isSvgElementNonRendered } from './svgDomUtils';
import { buildTactileField, type TactileField } from './tactileField';
import { useA11yStore } from '../state/a11yStore';

const GEOMETRY_TAGS = new Set([
  'path',
  'circle',
  'ellipse',
  'rect',
  'polygon',
  'polyline',
  'line',
]);

interface IndexedRegionItem {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  area: number;
  region: SemanticRegion;
  contourKey: string;
  contourPoints: SvgPoint[];
}

interface IndexedStringSegment {
  spec: StringInstrumentSpec;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface SpatialHitResult {
  readonly region: SemanticRegion | null;
  readonly onEdge: boolean;
  readonly onOuterEdge: boolean;
  readonly edgeDistanceSvg: number;
  readonly contourKey: string | null;
  readonly contourPoints: readonly SvgPoint[] | null;
  readonly crossedStrings: readonly StringInstrumentSpec[];
  readonly nearHazard: boolean;
  readonly insideDrawing: boolean;
  readonly inkDistanceSvg: number;
  readonly ridgeProximity: number;
  readonly ridgeZone: 'ridge' | 'shoulder' | 'none';
  readonly isMajorWall: boolean;
}

const CARDIAC_FLOW_RULES: ReadonlyArray<readonly [number, readonly string[]]> = [
  [0, ['vena cava', 'hohlvene']],
  [1, ['right atrium', 'rechter vorhof']],
  [2, ['right ventricle', 'rechte herzkammer', 'rechte kammer']],
  [3, ['pulmonary', 'lungenarterie', 'lungen']],
  [4, ['left atrium', 'linker vorhof']],
  [5, ['left ventricle', 'linke herzkammer', 'linke kammer']],
  [6, ['aortic valve', 'aortenklappe', 'valve', 'klappe']],
  [7, ['aorta']],
  [8, ['septum', 'herzscheidewand', 'scheidewand']],
];

function isFinitePoint(pt: SvgPoint | undefined | null): pt is SvgPoint {
  return Boolean(pt && Number.isFinite(pt.x) && Number.isFinite(pt.y));
}

function isHazardRegion(region: SemanticRegion): boolean {
  return (
    region.role === 'hazard_hot' ||
    region.role === 'hazard_spill' ||
    region.hazardLevel === 'hot' ||
    region.hazardLevel === 'caution'
  );
}

function getCardiacFlowRank(region: SemanticRegion): number {
  const haystack = `${region.id} ${region.label} ${region.labelDe ?? ''}`.toLowerCase();
  for (const [rank, needles] of CARDIAC_FLOW_RULES) {
    for (const needle of needles) {
      if (haystack.includes(needle)) {
        return rank;
      }
    }
  }
  return 99;
}

function clockwiseAngleFrom12(point: SvgPoint, center: SvgPoint): number {
  const dx = point.x - center.x;
  const dy = point.y - center.y;
  // SVG Y grows downward: 12 o'clock (dx=0, dy<0) maps to 0 deg, increasing clockwise.
  return ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360;
}

function compareInvalidCentroids(a: SemanticRegion, b: SemanticRegion): number | null {
  const aValid = isFinitePoint(a.centroid);
  const bValid = isFinitePoint(b.centroid);
  if (!aValid && !bValid) {
    return a.id.localeCompare(b.id);
  }
  if (!aValid) {
    return 1;
  }
  if (!bValid) {
    return -1;
  }
  return null;
}

function compareReadingSweep(a: SemanticRegion, b: SemanticRegion, viewBox: SvgViewBox): number {
  const invalidCmp = compareInvalidCentroids(a, b);
  if (invalidCmp !== null) {
    return invalidCmp;
  }
  const vbHeight = Number.isFinite(viewBox.height) && viewBox.height > 0 ? viewBox.height : 800;
  const vbY = Number.isFinite(viewBox.y) ? viewBox.y : 0;
  const rowBand = Math.max(16, vbHeight / 6);
  const rowA = Math.floor((a.centroid.y - vbY) / rowBand);
  const rowB = Math.floor((b.centroid.y - vbY) / rowBand);
  if (rowA !== rowB) {
    return rowA - rowB;
  }
  if (a.centroid.x !== b.centroid.x) {
    return a.centroid.x - b.centroid.x;
  }
  if (a.centroid.y !== b.centroid.y) {
    return a.centroid.y - b.centroid.y;
  }
  return a.id.localeCompare(b.id);
}

function compareClockwiseFrom12(a: SemanticRegion, b: SemanticRegion, center: SvgPoint): number {
  const invalidCmp = compareInvalidCentroids(a, b);
  if (invalidCmp !== null) {
    return invalidCmp;
  }
  const angleA = clockwiseAngleFrom12(a.centroid, center);
  const angleB = clockwiseAngleFrom12(b.centroid, center);
  if (Math.abs(angleA - angleB) > 0.5) {
    return angleA - angleB;
  }
  const distA = Math.hypot(a.centroid.x - center.x, a.centroid.y - center.y);
  const distB = Math.hypot(b.centroid.x - center.x, b.centroid.y - center.y);
  if (Math.abs(distA - distB) > 0.5) {
    return distA - distB;
  }
  return a.id.localeCompare(b.id);
}

/**
 * Perceptually congruent semantic tree ordering (Benthic, ACM ASSETS '25).
 * Orders regions by domain/perceptual structure rather than raw SVG paint order
 * and enriches missing neighborHint / clockBearing cues from valid centroids.
 */
export function sortRegionsPerceptually(
  plate: TactilePlate,
  regions?: readonly SemanticRegion[],
  locale?: AppLocale
): SemanticRegion[] {
  const input = (regions ?? plate.livingAid.regions).filter((r) => r.role !== 'non_rendered');
  if (input.length === 0) {
    return [];
  }

  const vb: SvgViewBox = {
    x: Number.isFinite(plate.viewBox.x) ? plate.viewBox.x : 0,
    y: Number.isFinite(plate.viewBox.y) ? plate.viewBox.y : 0,
    width: Number.isFinite(plate.viewBox.width) && plate.viewBox.width > 0 ? plate.viewBox.width : 800,
    height: Number.isFinite(plate.viewBox.height) && plate.viewBox.height > 0 ? plate.viewBox.height : 800,
  };
  const viewBoxCenter: SvgPoint = {
    x: vb.x + vb.width / 2,
    y: vb.y + vb.height / 2,
  };

  const validCentroids = input.map((r) => r.centroid).filter(isFinitePoint);
  const plateCentroid: SvgPoint =
    validCentroids.length > 0
      ? {
          x: validCentroids.reduce((sum, pt) => sum + pt.x, 0) / validCentroids.length,
          y: validCentroids.reduce((sum, pt) => sum + pt.y, 0) / validCentroids.length,
        }
      : viewBoxCenter;

  let isLinearVertical = false;
  if (validCentroids.length >= 2) {
    let minX = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const pt of validCentroids) {
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.y > maxY) maxY = pt.y;
    }
    const spanX = maxX - minX;
    const spanY = maxY - minY;
    isLinearVertical =
      spanX < Math.max(24, vb.width * 0.16) && spanY >= Math.max(24, vb.height * 0.2);
  }

  const mode = plate.livingAid.mode;
  const sorted = [...input].sort((a, b) => {
    switch (mode) {
      case 'cardiac': {
        const rankA = getCardiacFlowRank(a);
        const rankB = getCardiacFlowRank(b);
        if (rankA !== rankB) {
          return rankA - rankB;
        }
        return compareReadingSweep(a, b, vb);
      }
      case 'braille':
      case 'chart': {
        const invalidCmp = compareInvalidCentroids(a, b);
        if (invalidCmp !== null) {
          return invalidCmp;
        }
        if (a.centroid.x !== b.centroid.x) {
          return a.centroid.x - b.centroid.x;
        }
        if (a.centroid.y !== b.centroid.y) {
          return a.centroid.y - b.centroid.y;
        }
        return a.id.localeCompare(b.id);
      }
      case 'strings': {
        const invalidCmp = compareInvalidCentroids(a, b);
        if (invalidCmp !== null) {
          return invalidCmp;
        }
        if (a.centroid.y !== b.centroid.y) {
          return a.centroid.y - b.centroid.y;
        }
        if (a.centroid.x !== b.centroid.x) {
          return a.centroid.x - b.centroid.x;
        }
        return a.id.localeCompare(b.id);
      }
      case 'hazard_scene': {
        const hazA = isHazardRegion(a) ? 0 : 1;
        const hazB = isHazardRegion(b) ? 0 : 1;
        if (hazA !== hazB) {
          return hazA - hazB;
        }
        return compareClockwiseFrom12(a, b, viewBoxCenter);
      }
      case 'map':
      case 'static':
      default: {
        if (isLinearVertical) {
          const invalidCmp = compareInvalidCentroids(a, b);
          if (invalidCmp !== null) {
            return invalidCmp;
          }
          if (a.centroid.y !== b.centroid.y) {
            return a.centroid.y - b.centroid.y;
          }
          if (a.centroid.x !== b.centroid.x) {
            return a.centroid.x - b.centroid.x;
          }
          return a.id.localeCompare(b.id);
        }
        return compareClockwiseFrom12(a, b, plateCentroid);
      }
    }
  });

  const isGerman = (locale ?? (plate.language === 'de' ? 'de' : 'en')) === 'de';

  return sorted.map((region) => {
    if (!isFinitePoint(region.centroid)) {
      return region;
    }

    const existingHint = region.neighborHint?.trim() ?? '';
    const existingBearing = region.clockBearing?.trim() ?? '';
    let nextHint = existingHint;
    let nextBearing = existingBearing;

    if (nextBearing.length === 0) {
      const centerBearing = computeClockBearing(viewBoxCenter, region.centroid, vb);
      nextBearing =
        centerBearing.distanceNorm < 0.06
          ? isGerman
            ? 'Mitte'
            : 'center'
          : isGerman
            ? centerBearing.labelDe
            : centerBearing.labelEn;
    }

    if (nextHint.length === 0 && sorted.length >= 2) {
      let nearestAnchor: SemanticRegion | null = null;
      let nearestDist = Number.POSITIVE_INFINITY;
      for (const candidate of sorted) {
        if (candidate.id === region.id || !isFinitePoint(candidate.centroid)) {
          continue;
        }
        const dist = Math.hypot(
          region.centroid.x - candidate.centroid.x,
          region.centroid.y - candidate.centroid.y
        );
        if (dist > 1 && dist < nearestDist) {
          nearestDist = dist;
          nearestAnchor = candidate;
        }
      }

      if (nearestAnchor) {
        const anchorLabel = isGerman
          ? (nearestAnchor.labelDe ?? nearestAnchor.label)
          : nearestAnchor.label;
        const rel = computeClockBearing(nearestAnchor.centroid, region.centroid, vb);
        nextHint = isGerman
          ? `${rel.labelDe} von ${anchorLabel}`
          : `${rel.labelEn} of ${anchorLabel}`;
      }
    }

    if (nextHint === existingHint && nextBearing === existingBearing) {
      return region;
    }

    return {
      ...region,
      ...(nextHint.length > 0 ? { neighborHint: nextHint } : {}),
      ...(nextBearing.length > 0 ? { clockBearing: nextBearing } : {}),
    };
  });
}
function bboxToPoints(bbox: SvgBBox): SvgPoint[] {
  return [
    { x: bbox.minX, y: bbox.minY },
    { x: bbox.maxX, y: bbox.minY },
    { x: bbox.maxX, y: bbox.maxY },
    { x: bbox.minX, y: bbox.maxY },
    { x: bbox.minX, y: bbox.minY },
  ];
}

function distancePointToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-9) {
    return Math.hypot(px - ax, py - ay);
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function distanceToPolyline(pt: SvgPoint, points: readonly SvgPoint[]): number {
  if (points.length === 0) {
    return Number.POSITIVE_INFINITY;
  }
  if (points.length === 1) {
    const single = points.at(0)!;
    return Math.hypot(pt.x - single.x, pt.y - single.y);
  }
  let best = Number.POSITIVE_INFINITY;
  for (let i = 1; i < points.length; i += 1) {
    const a = points.at(i - 1)!;
    const b = points.at(i)!;
    const d = distancePointToSegment(pt.x, pt.y, a.x, a.y, b.x, b.y);
    if (d < best) {
      best = d;
    }
  }
  return best;
}

function segmentsIntersect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number
): boolean {
  const ccw = (p1x: number, p1y: number, p2x: number, p2y: number, p3x: number, p3y: number): number =>
    (p3y - p1y) * (p2x - p1x) - (p2y - p1y) * (p3x - p1x);
  const d1 = ccw(ax, ay, cx, cy, dx, dy);
  const d2 = ccw(bx, by, cx, cy, dx, dy);
  const d3 = ccw(ax, ay, bx, by, cx, cy);
  const d4 = ccw(ax, ay, bx, by, dx, dy);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

function parseLineSegmentFromD(d: string): { x1: number; y1: number; x2: number; y2: number } | null {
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
  if (nums.length < 4) {
    return null;
  }
  const x1 = nums.at(0);
  const y1 = nums.at(1);
  const x2 = nums.at(nums.length - 2);
  const y2 = nums.at(nums.length - 1);
  if (x1 === undefined || y1 === undefined || x2 === undefined || y2 === undefined) {
    return null;
  }
  return { x1, y1, x2, y2 };
}

function isGeometryElement(el: Element): el is SVGGeometryElement {
  return (
    GEOMETRY_TAGS.has(el.localName.toLowerCase()) &&
    typeof (el as SVGGeometryElement).getTotalLength === 'function' &&
    typeof (el as SVGGeometryElement).getPointAtLength === 'function'
  );
}

/**
 * Zoom-proof pointer conversion (1x-8x) via svgEl.getScreenCTM()!.inverse().
 */
export function clientPointToSvgPoint(
  svgEl: SVGSVGElement,
  clientX: number,
  clientY: number
): SvgPoint | null {
  const ctm = svgEl.getScreenCTM();
  if (!ctm) {
    return null;
  }
  try {
    const inv = ctm.inverse();
    if (typeof DOMPoint === 'function') {
      const transformed = new DOMPoint(clientX, clientY).matrixTransform(inv);
      return { x: transformed.x, y: transformed.y };
    }
    const pt = svgEl.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const transformed = pt.matrixTransform(inv);
    return { x: transformed.x, y: transformed.y };
  } catch {
    return null;
  }
}

export function getActiveSvgViewBox(svgEl: SVGSVGElement, fallback: SvgViewBox): SvgViewBox {
  const animVal = svgEl.viewBox?.baseVal;
  if (animVal && animVal.width > 0 && animVal.height > 0) {
    return {
      x: animVal.x,
      y: animVal.y,
      width: animVal.width,
      height: animVal.height,
    };
  }
  return fallback;
}

function computeRidgeMetrics(
  inkDistanceSvg: number,
  edgeRailHalfWidthSvg: number,
  shoulderHalfWidthSvg: number
): { ridgeZone: 'ridge' | 'shoulder' | 'none'; ridgeProximity: number } {
  if (!Number.isFinite(inkDistanceSvg) || inkDistanceSvg > shoulderHalfWidthSvg) {
    return { ridgeZone: 'none', ridgeProximity: 0 };
  }
  if (inkDistanceSvg <= 0) {
    return { ridgeZone: 'ridge', ridgeProximity: 1 };
  }
  if (inkDistanceSvg <= edgeRailHalfWidthSvg) {
    const t = inkDistanceSvg / edgeRailHalfWidthSvg;
    return {
      ridgeZone: 'ridge',
      ridgeProximity: Math.max(0.55, Math.min(1, 1 - 0.45 * t)),
    };
  }
  const span = Math.max(1e-6, shoulderHalfWidthSvg - edgeRailHalfWidthSvg);
  const t = (inkDistanceSvg - edgeRailHalfWidthSvg) / span;
  return {
    ridgeZone: 'shoulder',
    ridgeProximity: Math.max(0, Math.min(0.55, 0.55 * (1 - t))),
  };
}

/**
 * Spatial index over an attached sanitized SVG + TactilePlate using RBush + True-Ink TactileField.
 * Sub-8ms bulk indexing and O(1) distance-field hit-testing while skipping non-rendered SVG defs.
 */
export class SvgSemanticizer {
  private readonly tree = new RBush<IndexedRegionItem>();
  private readonly regionById = new Map<string, SemanticRegion>();
  private readonly itemByRegionId = new Map<string, IndexedRegionItem>();
  private readonly indexedItems: IndexedRegionItem[] = [];
  private readonly strings: IndexedStringSegment[] = [];
  private readonly keywords: string[] = [];
  private outerFramePoints: SvgPoint[] = [];
  private hasExplicitOuterSilhouette = false;
  private field: TactileField | null = null;
  private isolatedRegionId: string | null = null;
  private plateMode: LivingAidSpec['mode'] = 'static';
  private viewBox: SvgViewBox = { x: 0, y: 0, width: 800, height: 800 };

  build(svgEl: SVGSVGElement | null, plate: TactilePlate, locale?: AppLocale): void {
    this.clear();
    this.plateMode = plate.livingAid.mode;
    this.viewBox = svgEl ? getActiveSvgViewBox(svgEl, plate.viewBox) : plate.viewBox;

    const domById = new Map<string, Element>();
    const allElements: Element[] =
      svgEl && typeof svgEl.querySelectorAll === 'function'
        ? Array.from(svgEl.querySelectorAll('*'))
        : [];
    const keywordSet = new Set<string>();

    for (const el of allElements) {
      if (isSvgElementNonRendered(el)) {
        continue;
      }
      const id = el.getAttribute('id');
      if (id) {
        domById.set(id, el);
      }
      if (el.localName.toLowerCase() === 'text') {
        const rawText = (el.textContent ?? '').trim();
        for (const token of rawText.split(/\s+/)) {
          const clean = token.replace(/[^A-Za-zÀ-ÖØ-öø-ÿ0-9-]/g, '');
          if (clean.length >= 3 && clean.length <= 28) {
            keywordSet.add(clean);
          }
        }
      }
    }

    const items: IndexedRegionItem[] = [];
    const coveredDomIds = new Set<string>();
    const effectiveLocale = locale ?? useA11yStore.getState().locale;
    const sortedRegions = sortRegionsPerceptually(plate, plate.livingAid.regions, effectiveLocale);

    // Count pathId sharing across regions so shared silhouettes do not expand sub-region bboxes
    const pathIdUsageCount = new Map<string, number>();
    for (const region of sortedRegions) {
      if (region.role === 'non_rendered') {
        continue;
      }
      for (const pathId of region.pathIds) {
        pathIdUsageCount.set(pathId, (pathIdUsageCount.get(pathId) ?? 0) + 1);
      }
    }

    // 1. Index perceptually ordered and enriched semantic regions from LivingAidSpec
    for (const region of sortedRegions) {
      if (region.role === 'non_rendered') {
        continue;
      }
      this.regionById.set(region.id, region);

      for (const word of `${region.label} ${region.labelDe ?? ''}`.split(/\s+/)) {
        const clean = word.replace(/[^A-Za-zÀ-ÖØ-öø-ÿ0-9-]/g, '');
        if (clean.length >= 3 && clean.length <= 28) {
          keywordSet.add(clean);
        }
      }

      let contourPoints: SvgPoint[] = [];
      let bestContourArea = -1;
      let minX = region.bbox.minX;
      let minY = region.bbox.minY;
      let maxX = region.bbox.maxX;
      let maxY = region.bbox.maxY;

      for (const pathId of region.pathIds) {
        coveredDomIds.add(pathId);
        const isSharedPath = (pathIdUsageCount.get(pathId) ?? 0) > 1;
        const targetEl = domById.get(pathId);
        if (targetEl && !isSvgElementNonRendered(targetEl) && isGeometryElement(targetEl)) {
          let elArea = 0;
          try {
            const box = targetEl.getBBox();
            if (box.width > 0 || box.height > 0) {
              elArea = box.width * box.height;
              if (!isSharedPath) {
                minX = Math.min(minX, box.x);
                minY = Math.min(minY, box.y);
                maxX = Math.max(maxX, box.x + box.width);
                maxY = Math.max(maxY, box.y + box.height);
              }
            }
          } catch {
            // Keep precomputed bbox if getBBox fails on detached/hidden element.
          }
          if (!isSharedPath && (contourPoints.length === 0 || elArea > bestContourArea)) {
            const sampled = sampleElementContourPoints(targetEl, 48);
            if (sampled.length > 0) {
              contourPoints = sampled;
              bestContourArea = elArea;
            }
          }
        }
      }

      if (contourPoints.length === 0) {
        contourPoints = bboxToPoints({ minX, minY, maxX, maxY });
      }

      const area = Math.max(1, (maxX - minX) * (maxY - minY));
      const indexedItem: IndexedRegionItem = {
        minX,
        minY,
        maxX,
        maxY,
        area,
        region,
        contourKey: `${plate.id}:${region.id}`,
        contourPoints,
      };
      items.push(indexedItem);
      this.itemByRegionId.set(region.id, indexedItem);
    }

    // 2. Fallback geometry indexing for raw Espresso SVGs with sparse or unmapped regions
    if (items.length === 0) {
      let autoIndex = 0;
      for (const el of allElements) {
        if (isSvgElementNonRendered(el) || !isGeometryElement(el)) {
          continue;
        }
        const domId = el.getAttribute('id') ?? `geom-${String(autoIndex)}`;
        if (coveredDomIds.has(domId)) {
          continue;
        }
        autoIndex += 1;
        if (autoIndex > 400) {
          break;
        }
        let box: DOMRect;
        try {
          box = el.getBBox();
        } catch {
          continue;
        }
        if (!Number.isFinite(box.width) || !Number.isFinite(box.height) || (box.width < 2 && box.height < 2)) {
          continue;
        }
        const contourPoints = sampleElementContourPoints(el, 32);
        const bbox: SvgBBox = {
          minX: box.x,
          minY: box.y,
          maxX: box.x + box.width,
          maxY: box.y + box.height,
        };
        const region: SemanticRegion = {
          id: domId,
          label: el.getAttribute('aria-label') ?? `Element ${String(autoIndex)}`,
          description: `Vector contour ${String(autoIndex)}.`,
          role: 'contour',
          material: 'paper',
          bbox,
          centroid: { x: box.x + box.width / 2, y: box.y + box.height / 2 },
          pathIds: [domId],
        };
        this.regionById.set(region.id, region);
        const indexedItem: IndexedRegionItem = {
          minX: bbox.minX,
          minY: bbox.minY,
          maxX: bbox.maxX,
          maxY: bbox.maxY,
          area: Math.max(1, box.width * box.height),
          region,
          contourKey: `${plate.id}:${region.id}`,
          contourPoints: contourPoints.length > 0 ? contourPoints : bboxToPoints(bbox),
        };
        items.push(indexedItem);
        this.itemByRegionId.set(region.id, indexedItem);
      }
    }

    this.indexedItems.push(...items);
    this.tree.load(items);

    // 2a. Build true-ink 256x256 TactileField directly from real SVG geometry
    this.field = buildTactileField({
      svgEl,
      svgMarkup: plate.svg,
      viewBox: this.viewBox,
      regions: items.map((item) => item.region),
    });

    // 2b. Resolve outer silhouette contour for Layer 1 ('frame') global mental map
    const resolvedOuter = this.resolveOuterFramePoints(domById, items);
    this.outerFramePoints = resolvedOuter.points;
    this.hasExplicitOuterSilhouette = resolvedOuter.isExplicit;

    // 3. Index playable strings for exact line-crossing detection
    for (const strSpec of plate.livingAid.strings) {
      const seg = parseLineSegmentFromD(strSpec.d);
      if (seg) {
        this.strings.push({
          spec: strSpec,
          ...seg,
        });
      }
    }

    this.keywords.push(...Array.from(keywordSet).slice(0, 32));
  }

  private resolveOuterFramePoints(
    domById: Map<string, Element>,
    items: readonly IndexedRegionItem[]
  ): { points: SvgPoint[]; isExplicit: boolean } {
    // Prefer an explicit outer silhouette element when present (e.g. ft_heart_outer, ft_guitar_body_outline)
    for (const [id, el] of domById) {
      const lower = id.toLowerCase();
      if (
        (lower.includes('outer') || lower.includes('silhouette') || lower.includes('body_outline')) &&
        isGeometryElement(el)
      ) {
        const sampled = sampleElementContourPoints(el, 64);
        if (sampled.length >= 4) {
          return { points: sampled, isExplicit: true };
        }
      }
    }

    // Fallback to the largest single region contour if it covers >= 45% of the union footprint
    if (items.length > 0) {
      let unionMinX = Number.POSITIVE_INFINITY;
      let unionMinY = Number.POSITIVE_INFINITY;
      let unionMaxX = Number.NEGATIVE_INFINITY;
      let unionMaxY = Number.NEGATIVE_INFINITY;
      let largestItem: IndexedRegionItem | null = null;

      for (const item of items) {
        if (item.minX < unionMinX) unionMinX = item.minX;
        if (item.minY < unionMinY) unionMinY = item.minY;
        if (item.maxX > unionMaxX) unionMaxX = item.maxX;
        if (item.maxY > unionMaxY) unionMaxY = item.maxY;
        if (!largestItem || item.area > largestItem.area) {
          largestItem = item;
        }
      }

      const unionArea = Math.max(1, (unionMaxX - unionMinX) * (unionMaxY - unionMinY));
      if (largestItem && largestItem.area / unionArea >= 0.45 && largestItem.contourPoints.length >= 4) {
        return { points: largestItem.contourPoints, isExplicit: false };
      }

      return {
        points: bboxToPoints({
          minX: unionMinX,
          minY: unionMinY,
          maxX: unionMaxX,
          maxY: unionMaxY,
        }),
        isExplicit: false,
      };
    }

    return {
      points: bboxToPoints({
        minX: this.viewBox.x,
        minY: this.viewBox.y,
        maxX: this.viewBox.x + this.viewBox.width,
        maxY: this.viewBox.y + this.viewBox.height,
      }),
      isExplicit: false,
    };
  }

  setIsolatedRegion(regionId: string | null): void {
    const normalized = regionId && regionId.trim().length > 0 ? regionId.trim() : null;
    this.isolatedRegionId = normalized;
    this.field?.setIsolatedRegion(normalized);
  }

  getRegionById(regionId: string): SemanticRegion | null {
    return this.regionById.get(regionId) ?? null;
  }

  getKeywords(): readonly string[] {
    return this.keywords;
  }

  hitTest(
    point: SvgPoint,
    edgeRailHalfWidthSvg: number,
    previousPoint?: SvgPoint | null,
    shoulderHalfWidthSvg?: number
  ): SpatialHitResult {
    const safeRail =
      Number.isFinite(edgeRailHalfWidthSvg) && edgeRailHalfWidthSvg > 0
        ? edgeRailHalfWidthSvg
        : 8;
    const safeShoulder =
      shoulderHalfWidthSvg !== undefined && Number.isFinite(shoulderHalfWidthSvg)
        ? Math.max(safeRail + 1e-3, shoulderHalfWidthSvg)
        : safeRail * 2.4;

    // Check acoustic string crossings between previous and current fingertip sample
    const crossedStrings: StringInstrumentSpec[] = [];
    if (this.strings.length > 0 && previousPoint) {
      const moveDist = Math.hypot(point.x - previousPoint.x, point.y - previousPoint.y);
      if (moveDist > 0.5) {
        for (const seg of this.strings) {
          if (
            segmentsIntersect(
              previousPoint.x,
              previousPoint.y,
              point.x,
              point.y,
              seg.x1,
              seg.y1,
              seg.x2,
              seg.y2
            )
          ) {
            crossedStrings.push(seg.spec);
          }
        }
      }
    }

    // Primary path: O(1) true-ink TactileField query
    if (
      this.field &&
      (this.field.hasInk || this.isolatedRegionId !== null || this.plateMode === 'braille')
    ) {
      const sample = this.field.query(point);
      const { ridgeZone, ridgeProximity } = computeRidgeMetrics(
        sample.inkDistanceSvg,
        safeRail,
        safeShoulder
      );

      if (this.isolatedRegionId !== null) {
        const isolatedItem = this.itemByRegionId.get(this.isolatedRegionId) ?? null;
        const touchingIsolated = Boolean(
          isolatedItem && (sample.insideDrawing || ridgeZone !== 'none')
        );
        if (!touchingIsolated) {
          return {
            region: null,
            onEdge: false,
            onOuterEdge: false,
            edgeDistanceSvg: sample.inkDistanceSvg,
            contourKey: null,
            contourPoints: null,
            crossedStrings,
            nearHazard: false,
            insideDrawing: false,
            inkDistanceSvg: sample.inkDistanceSvg,
            ridgeProximity: 0,
            ridgeZone: 'none',
            isMajorWall: false,
          };
        }

        const cellStep = Math.max(this.field.cellWidthSvg, this.field.cellHeightSvg);
        const majorThreshold = ridgeZone === 'ridge' ? safeRail : safeShoulder;
        const isMajorWall =
          ridgeZone !== 'none' &&
          sample.majorEdgeDistSvg <= majorThreshold &&
          sample.majorEdgeDistSvg <= sample.inkDistanceSvg + cellStep * 1.5;
        const onOuterEdge = ridgeZone === 'ridge';
        const onEdge = ridgeZone === 'ridge' || onOuterEdge;

        return {
          region: isolatedItem!.region,
          onEdge,
          onOuterEdge,
          edgeDistanceSvg: sample.inkDistanceSvg,
          contourKey: isolatedItem!.contourKey,
          contourPoints: isolatedItem!.contourPoints,
          crossedStrings,
          nearHazard: isHazardRegion(isolatedItem!.region),
          insideDrawing: sample.insideDrawing,
          inkDistanceSvg: sample.inkDistanceSvg,
          ridgeProximity,
          ridgeZone,
          isMajorWall,
        };
      }

      const cellStep = Math.max(this.field.cellWidthSvg, this.field.cellHeightSvg);
      const majorThreshold = ridgeZone === 'ridge' ? safeRail : safeShoulder;
      const isMajorWall =
        ridgeZone !== 'none' &&
        sample.majorEdgeDistSvg <= majorThreshold &&
        sample.majorEdgeDistSvg <= sample.inkDistanceSvg + cellStep * 1.5;

      const explicitOuterDist =
        this.hasExplicitOuterSilhouette && this.outerFramePoints.length > 0
          ? distanceToPolyline(point, this.outerFramePoints)
          : Number.POSITIVE_INFINITY;
      const onOuterEdge = sample.majorEdgeDistSvg <= safeRail || explicitOuterDist <= safeRail;
      const onEdge = ridgeZone === 'ridge' || onOuterEdge;

      let chosen: IndexedRegionItem | null = null;
      if (sample.regionIndex >= 0) {
        chosen = this.indexedItems.at(sample.regionIndex) ?? null;
      } else if (ridgeZone === 'ridge' && sample.nearestInkRegionIndex >= 0) {
        chosen = this.indexedItems.at(sample.nearestInkRegionIndex) ?? null;
      }

      let nearHazard = chosen ? isHazardRegion(chosen.region) : false;
      if (!nearHazard && (sample.insideDrawing || ridgeZone !== 'none')) {
        const pad = Math.max(2, safeRail * 1.6);
        const hazardCandidates = this.tree.search({
          minX: point.x - pad,
          minY: point.y - pad,
          maxX: point.x + pad,
          maxY: point.y + pad,
        });
        for (const candidate of hazardCandidates) {
          if (
            isHazardRegion(candidate.region) &&
            point.x >= candidate.minX &&
            point.x <= candidate.maxX &&
            point.y >= candidate.minY &&
            point.y <= candidate.maxY
          ) {
            nearHazard = true;
            break;
          }
        }
      }

      return {
        region: chosen ? chosen.region : null,
        onEdge,
        onOuterEdge,
        edgeDistanceSvg: sample.inkDistanceSvg,
        contourKey: chosen ? chosen.contourKey : null,
        contourPoints: chosen ? chosen.contourPoints : onOuterEdge ? this.outerFramePoints : null,
        crossedStrings,
        nearHazard,
        insideDrawing: sample.insideDrawing,
        inkDistanceSvg: sample.inkDistanceSvg,
        ridgeProximity,
        ridgeZone,
        isMajorWall,
      };
    }

    // Fallback for empty-SVG fixtures with no rendered geometry primitives
    const pad = Math.max(2, safeRail * 1.6);
    const candidates = this.tree.search({
      minX: point.x - pad,
      minY: point.y - pad,
      maxX: point.x + pad,
      maxY: point.y + pad,
    });

    let bestContaining: IndexedRegionItem | null = null;
    let bestEdgeItem: IndexedRegionItem | null = null;
    let minEdgeDist = Number.POSITIVE_INFINITY;
    let nearHazard = false;

    for (const item of candidates) {
      const dist = distanceToPolyline(point, item.contourPoints);
      if (dist < minEdgeDist) {
        minEdgeDist = dist;
        bestEdgeItem = item;
      }

      const inside =
        point.x >= item.minX &&
        point.x <= item.maxX &&
        point.y >= item.minY &&
        point.y <= item.maxY;

      if (inside) {
        if (isHazardRegion(item.region)) {
          nearHazard = true;
        }
        const priorityBoost = item.region.role === 'poi' || item.region.role === 'touch_button' ? 0.25 : 1;
        const bestBoost =
          bestContaining &&
          (bestContaining.region.role === 'poi' || bestContaining.region.role === 'touch_button')
            ? 0.25
            : 1;
        if (!bestContaining || item.area * priorityBoost < bestContaining.area * bestBoost) {
          bestContaining = item;
        }
      }
    }

    const outerDist =
      this.outerFramePoints.length > 0
        ? distanceToPolyline(point, this.outerFramePoints)
        : Number.POSITIVE_INFINITY;
    const inkDistanceSvg = Math.min(minEdgeDist, outerDist);
    const { ridgeZone, ridgeProximity } = computeRidgeMetrics(
      inkDistanceSvg,
      safeRail,
      safeShoulder
    );
    const onOuterEdge = outerDist <= safeRail;
    const onEdge = ridgeZone === 'ridge' || onOuterEdge;
    const chosen = bestContaining ?? (minEdgeDist <= safeRail ? bestEdgeItem : null);

    return {
      region: chosen ? chosen.region : null,
      onEdge,
      onOuterEdge,
      edgeDistanceSvg: inkDistanceSvg,
      contourKey: chosen ? chosen.contourKey : null,
      contourPoints: chosen ? chosen.contourPoints : onOuterEdge ? this.outerFramePoints : null,
      crossedStrings,
      nearHazard,
      insideDrawing: Boolean(bestContaining || ridgeZone === 'ridge'),
      inkDistanceSvg,
      ridgeProximity,
      ridgeZone,
      isMajorWall: onOuterEdge,
    };
  }

  clear(): void {
    this.tree.clear();
    this.regionById.clear();
    this.itemByRegionId.clear();
    this.indexedItems.length = 0;
    this.strings.length = 0;
    this.keywords.length = 0;
    this.outerFramePoints = [];
    this.hasExplicitOuterSilhouette = false;
    this.field = null;
    this.isolatedRegionId = null;
    this.plateMode = 'static';
  }
}
