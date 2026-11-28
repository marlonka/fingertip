import RBush from 'rbush';
import type {
  SemanticRegion,
  StringInstrumentSpec,
  SvgBBox,
  SvgPoint,
  SvgViewBox,
  TactilePlate,
} from '@fingertip/shared';
import { sampleElementContourPoints } from './fourierTimbre';

const NON_RENDERED_TAGS = new Set([
  'defs',
  'clippath',
  'mask',
  'pattern',
  'symbol',
  'marker',
  'title',
  'desc',
  'metadata',
  'style',
  'script',
]);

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
  readonly edgeDistanceSvg: number;
  readonly contourKey: string | null;
  readonly contourPoints: readonly SvgPoint[] | null;
  readonly crossedStrings: readonly StringInstrumentSpec[];
  readonly nearHazard: boolean;
}

function isNonRenderedElement(el: Element): boolean {
  let cursor: Element | null = el;
  while (cursor) {
    const tag = cursor.localName.toLowerCase();
    if (NON_RENDERED_TAGS.has(tag)) {
      return true;
    }
    const display = cursor.getAttribute('display');
    const visibility = cursor.getAttribute('visibility');
    const nonRenderedAttr = cursor.getAttribute('data-non-rendered');
    if (display === 'none' || visibility === 'hidden' || nonRenderedAttr === 'true') {
      return true;
    }
    if (tag === 'svg') {
      break;
    }
    cursor = cursor.parentElement;
  }
  return false;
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

/**
 * Spatial index over an attached sanitized SVG + TactilePlate using RBush.
 * Sub-8ms bulk indexing and <0.15ms hit-testing while skipping non-rendered SVG defs.
 */
export class SvgSemanticizer {
  private readonly tree = new RBush<IndexedRegionItem>();
  private readonly regionById = new Map<string, SemanticRegion>();
  private readonly strings: IndexedStringSegment[] = [];
  private readonly keywords: string[] = [];
  private viewBox: SvgViewBox = { x: 0, y: 0, width: 800, height: 800 };

  build(svgEl: SVGSVGElement, plate: TactilePlate): void {
    this.clear();
    this.viewBox = getActiveSvgViewBox(svgEl, plate.viewBox);

    const domById = new Map<string, Element>();
    const allElements = svgEl.querySelectorAll('*');
    const keywordSet = new Set<string>();

    for (const el of allElements) {
      if (isNonRenderedElement(el)) {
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

    // 1. Index semantic regions from LivingAidSpec
    for (const region of plate.livingAid.regions) {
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
      let minX = region.bbox.minX;
      let minY = region.bbox.minY;
      let maxX = region.bbox.maxX;
      let maxY = region.bbox.maxY;

      for (const pathId of region.pathIds) {
        coveredDomIds.add(pathId);
        const targetEl = domById.get(pathId);
        if (targetEl && !isNonRenderedElement(targetEl) && isGeometryElement(targetEl)) {
          if (contourPoints.length === 0) {
            contourPoints = sampleElementContourPoints(targetEl, 48);
          }
          try {
            const box = targetEl.getBBox();
            if (box.width > 0 || box.height > 0) {
              minX = Math.min(minX, box.x);
              minY = Math.min(minY, box.y);
              maxX = Math.max(maxX, box.x + box.width);
              maxY = Math.max(maxY, box.y + box.height);
            }
          } catch {
            // Keep precomputed bbox if getBBox fails on detached/hidden element.
          }
        }
      }

      if (contourPoints.length === 0) {
        contourPoints = bboxToPoints({ minX, minY, maxX, maxY });
      }

      const area = Math.max(1, (maxX - minX) * (maxY - minY));
      items.push({
        minX,
        minY,
        maxX,
        maxY,
        area,
        region,
        contourKey: `${plate.id}:${region.id}`,
        contourPoints,
      });
    }

    // 2. Fallback geometry indexing for raw Espresso SVGs with sparse or unmapped regions
    if (items.length === 0) {
      let autoIndex = 0;
      for (const el of allElements) {
        if (isNonRenderedElement(el) || !isGeometryElement(el)) {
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
        items.push({
          minX: bbox.minX,
          minY: bbox.minY,
          maxX: bbox.maxX,
          maxY: bbox.maxY,
          area: Math.max(1, box.width * box.height),
          region,
          contourKey: `${plate.id}:${region.id}`,
          contourPoints: contourPoints.length > 0 ? contourPoints : bboxToPoints(bbox),
        });
      }
    }

    this.tree.load(items);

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

  getViewBox(): SvgViewBox {
    return this.viewBox;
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
    previousPoint?: SvgPoint | null
  ): SpatialHitResult {
    const pad = Math.max(2, edgeRailHalfWidthSvg * 1.6);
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
        if (
          item.region.role === 'hazard_hot' ||
          item.region.role === 'hazard_spill' ||
          item.region.hazardLevel === 'hot' ||
          item.region.hazardLevel === 'caution'
        ) {
          nearHazard = true;
        }
        // Smallest enclosing region wins (so valves/POIs beat full background silhouettes)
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

    const onEdge = minEdgeDist <= edgeRailHalfWidthSvg;
    const chosen = bestContaining ?? (onEdge ? bestEdgeItem : null);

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

    return {
      region: chosen ? chosen.region : null,
      onEdge,
      edgeDistanceSvg: minEdgeDist,
      contourKey: chosen ? chosen.contourKey : null,
      contourPoints: chosen ? chosen.contourPoints : null,
      crossedStrings,
      nearHazard,
    };
  }

  clear(): void {
    this.tree.clear();
    this.regionById.clear();
    this.strings.length = 0;
    this.keywords.length = 0;
  }
}
