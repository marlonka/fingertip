import RBush from 'rbush';
import type {
  AppLocale, LivingAidSpec, SemanticRegion, StringInstrumentSpec, SvgBBox, SvgPoint, SvgViewBox, TactilePlate,
} from '@fingertip/shared';
import { isHazardRegion, sortRegionsPerceptually } from './orientationAids';
import { isSvgElementNonRendered } from './svgDomUtils';
import { SVG_GEOMETRY_TAGS, distanceToPolyline, parseNumericList, segmentsIntersect } from './svgGeom';
import { buildTactileField, type TactileField } from './tactileField';

interface IndexedRegionItem {
  minX: number; minY: number; maxX: number; maxY: number; area: number;
  region: SemanticRegion; contourKey: string; contourPoints: SvgPoint[];
}
interface IndexedStringSegment { spec: StringInstrumentSpec; x1: number; y1: number; x2: number; y2: number; }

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

const isGeometryElement = (el: Element): el is SVGGeometryElement =>
  SVG_GEOMETRY_TAGS.has(el.localName.toLowerCase()) &&
  typeof (el as SVGGeometryElement).getTotalLength === 'function' &&
  typeof (el as SVGGeometryElement).getPointAtLength === 'function';

const bboxToPoints = (b: SvgBBox): SvgPoint[] => [
  { x: b.minX, y: b.minY }, { x: b.maxX, y: b.minY }, { x: b.maxX, y: b.maxY }, { x: b.minX, y: b.maxY }, { x: b.minX, y: b.minY },
];

const isPointInBox = (pt: SvgPoint, b: SvgBBox): boolean =>
  pt.x >= b.minX && pt.x <= b.maxX && pt.y >= b.minY && pt.y <= b.maxY;

const priorityBoost = (r: SemanticRegion): number => (r.role === 'poi' || r.role === 'touch_button' ? 0.25 : 1);

function sampleElementContourPoints(el: SVGGeometryElement, sampleCount = 64): SvgPoint[] {
  let len = 0;
  try { len = el.getTotalLength(); } catch { return []; }
  if (!Number.isFinite(len) || len <= 0.001) return [];
  const n = Math.max(8, sampleCount);
  const pts: SvgPoint[] = [];
  for (let i = 0; i < n; i += 1) {
    const pt = el.getPointAtLength((i / n) * len);
    pts.push({ x: pt.x, y: pt.y });
  }
  return pts;
}

/** Zoom-proof pointer conversion (1x-8x) via `svgEl.getScreenCTM()!.inverse()`. */
export function clientPointToSvgPoint(svgEl: SVGSVGElement, clientX: number, clientY: number): SvgPoint | null {
  const ctm = svgEl.getScreenCTM();
  if (!ctm) return null;
  try {
    const inv = ctm.inverse();
    if (typeof DOMPoint === 'function') {
      const t = new DOMPoint(clientX, clientY).matrixTransform(inv);
      return { x: t.x, y: t.y };
    }
    const pt = svgEl.createSVGPoint();
    pt.x = clientX; pt.y = clientY;
    const t = pt.matrixTransform(inv);
    return { x: t.x, y: t.y };
  } catch { return null; }
}

export function getActiveSvgViewBox(svgEl: SVGSVGElement, fallback: SvgViewBox): SvgViewBox {
  const bv = svgEl.viewBox?.baseVal;
  return bv && bv.width > 0 && bv.height > 0 ? { x: bv.x, y: bv.y, width: bv.width, height: bv.height } : fallback;
}

function computeRidgeMetrics(inkDist: number, rail: number, shoulder: number): { ridgeZone: 'ridge' | 'shoulder' | 'none'; ridgeProximity: number } {
  if (!Number.isFinite(inkDist) || inkDist > shoulder) return { ridgeZone: 'none', ridgeProximity: 0 };
  if (inkDist <= 0) return { ridgeZone: 'ridge', ridgeProximity: 1 };
  if (inkDist <= rail) return { ridgeZone: 'ridge', ridgeProximity: Math.max(0.55, Math.min(1, 1 - 0.45 * (inkDist / rail))) };
  return { ridgeZone: 'shoulder', ridgeProximity: Math.max(0, Math.min(0.55, 0.55 * (1 - (inkDist - rail) / Math.max(1e-6, shoulder - rail)))) };
}

/** Spatial index over an attached sanitized SVG + TactilePlate using RBush + True-Ink TactileField. */
export class SvgSemanticizer {
  private readonly tree = new RBush<IndexedRegionItem>();
  private readonly regionById = new Map<string, SemanticRegion>();
  private readonly itemByRegionId = new Map<string, IndexedRegionItem>();
  private readonly indexedItems: IndexedRegionItem[] = [];
  private readonly strings: IndexedStringSegment[] = [];
  private outerFramePoints: SvgPoint[] = [];
  private hasExplicitOuterSilhouette = false;
  private field: TactileField | null = null;
  private isolatedRegionId: string | null = null;
  private plateMode: LivingAidSpec['mode'] = 'static';
  private viewBox: SvgViewBox = { x: 0, y: 0, width: 800, height: 800 };

  build(svgEl: SVGSVGElement | null, plate: TactilePlate, _locale?: AppLocale): void {
    this.clear();
    this.plateMode = plate.livingAid.mode;
    this.viewBox = svgEl ? getActiveSvgViewBox(svgEl, plate.viewBox) : plate.viewBox;

    const domById = new Map<string, Element>();
    const allElements = svgEl && typeof svgEl.querySelectorAll === 'function' ? Array.from(svgEl.querySelectorAll('*')) : [];
    for (const el of allElements) {
      if (isSvgElementNonRendered(el)) continue;
      const id = el.getAttribute('id');
      if (id) domById.set(id, el);
    }

    const items: IndexedRegionItem[] = [];
    const coveredDomIds = new Set<string>();
    const sortedRegions = sortRegionsPerceptually(plate, plate.livingAid.regions, 'en').filter((r) => r.role !== 'non_rendered');
    const pathUsage = new Map<string, number>();
    for (const r of sortedRegions) for (const pid of r.pathIds) pathUsage.set(pid, (pathUsage.get(pid) ?? 0) + 1);

    const register = (region: SemanticRegion, bbox: SvgBBox, contourPoints: SvgPoint[]): void => {
      this.regionById.set(region.id, region);
      const item: IndexedRegionItem = {
        ...bbox,
        area: Math.max(1, (bbox.maxX - bbox.minX) * (bbox.maxY - bbox.minY)),
        region,
        contourKey: `${plate.id}:${region.id}`,
        contourPoints: contourPoints.length > 0 ? contourPoints : bboxToPoints(bbox),
      };
      items.push(item);
      this.itemByRegionId.set(region.id, item);
    };

    for (const region of sortedRegions) {
      let contour: SvgPoint[] = [];
      let bestArea = -1;
      let { minX, minY, maxX, maxY } = region.bbox;
      for (const pathId of region.pathIds) {
        coveredDomIds.add(pathId);
        const shared = (pathUsage.get(pathId) ?? 0) > 1;
        const el = domById.get(pathId);
        if (!el || isSvgElementNonRendered(el) || !isGeometryElement(el)) continue;
        let elArea = 0;
        try {
          const box = el.getBBox();
          if (box.width > 0 || box.height > 0) {
            elArea = box.width * box.height;
            if (!shared) {
              minX = Math.min(minX, box.x); minY = Math.min(minY, box.y);
              maxX = Math.max(maxX, box.x + box.width); maxY = Math.max(maxY, box.y + box.height);
            }
          }
        } catch { /* Keep precomputed bbox. */ }
        if (!shared && (contour.length === 0 || elArea > bestArea)) {
          const sampled = sampleElementContourPoints(el, 48);
          if (sampled.length > 0) { contour = sampled; bestArea = elArea; }
        }
      }
      register(region, { minX, minY, maxX, maxY }, contour);
    }

    if (items.length === 0) {
      let autoIndex = 0;
      for (const el of allElements) {
        if (isSvgElementNonRendered(el) || !isGeometryElement(el)) continue;
        const domId = el.getAttribute('id') ?? `geom-${String(autoIndex)}`;
        if (coveredDomIds.has(domId)) continue;
        if (++autoIndex > 400) break;
        let box: DOMRect;
        try { box = el.getBBox(); } catch { continue; }
        if (!Number.isFinite(box.width) || !Number.isFinite(box.height) || (box.width < 2 && box.height < 2)) continue;
        const bbox: SvgBBox = { minX: box.x, minY: box.y, maxX: box.x + box.width, maxY: box.y + box.height };
        register({
          id: domId, label: el.getAttribute('aria-label') ?? `Element ${String(autoIndex)}`,
          description: `Vector contour ${String(autoIndex)}.`, role: 'contour', material: 'paper',
          bbox, centroid: { x: box.x + box.width / 2, y: box.y + box.height / 2 }, pathIds: [domId],
        }, bbox, sampleElementContourPoints(el, 32));
      }
    }

    this.indexedItems.push(...items);
    this.tree.load(items);
    this.field = buildTactileField({ svgEl, svgMarkup: plate.svg, viewBox: this.viewBox, regions: items.map((i) => i.region) });
    const outer = this.resolveOuterFramePoints(domById, items);
    this.outerFramePoints = outer.points;
    this.hasExplicitOuterSilhouette = outer.isExplicit;

    for (const spec of plate.livingAid.strings) {
      const nums = parseNumericList(spec.d, 64);
      if (nums.length >= 4) {
        this.strings.push({ spec, x1: nums[0]!, y1: nums[1]!, x2: nums[nums.length - 2]!, y2: nums[nums.length - 1]! });
      }
    }
  }

  private resolveOuterFramePoints(domById: Map<string, Element>, items: readonly IndexedRegionItem[]): { points: SvgPoint[]; isExplicit: boolean } {
    for (const [id, el] of domById) {
      const l = id.toLowerCase();
      if ((l.includes('outer') || l.includes('silhouette') || l.includes('body_outline')) && isGeometryElement(el)) {
        const sampled = sampleElementContourPoints(el, 64);
        if (sampled.length >= 4) return { points: sampled, isExplicit: true };
      }
    }
    if (items.length > 0) {
      let minX = Number.POSITIVE_INFINITY; let minY = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY; let maxY = Number.NEGATIVE_INFINITY;
      let largest: IndexedRegionItem | null = null;
      for (const item of items) {
        if (item.minX < minX) minX = item.minX;
        if (item.minY < minY) minY = item.minY;
        if (item.maxX > maxX) maxX = item.maxX;
        if (item.maxY > maxY) maxY = item.maxY;
        if (!largest || item.area > largest.area) largest = item;
      }
      if (largest && largest.area / Math.max(1, (maxX - minX) * (maxY - minY)) >= 0.45 && largest.contourPoints.length >= 4) {
        return { points: largest.contourPoints, isExplicit: false };
      }
      return { points: bboxToPoints({ minX, minY, maxX, maxY }), isExplicit: false };
    }
    const vb = this.viewBox;
    return { points: bboxToPoints({ minX: vb.x, minY: vb.y, maxX: vb.x + vb.width, maxY: vb.y + vb.height }), isExplicit: false };
  }

  setIsolatedRegion(regionId: string | null): void {
    this.isolatedRegionId = regionId?.trim() || null;
    this.field?.setIsolatedRegion(this.isolatedRegionId);
  }

  getRegionById(regionId: string): SemanticRegion | null { return this.regionById.get(regionId) ?? null; }

  findNearestRegionAtPoint(point: SvgPoint): SemanticRegion | null {
    if (this.indexedItems.length === 0 || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
    let bestEnc: SemanticRegion | null = null; let bestEncScore = Number.POSITIVE_INFINITY;
    let bestNear: SemanticRegion | null = null; let bestNearDist = Number.POSITIVE_INFINITY;

    for (const { region } of this.indexedItems) {
      if (region.role === 'non_rendered') continue;
      const { bbox, centroid } = region;
      if (isPointInBox(point, bbox)) {
        const w = Math.max(1, bbox.maxX - bbox.minX);
        const h = Math.max(1, bbox.maxY - bbox.minY);
        const score = w * h * priorityBoost(region) * (0.65 + 0.35 * (Math.hypot(point.x - centroid.x, point.y - centroid.y) / Math.max(1, Math.hypot(w, h))));
        if (score < bestEncScore) { bestEncScore = score; bestEnc = region; }
      } else if (!bestEnc) {
        const dx = point.x < bbox.minX ? bbox.minX - point.x : point.x > bbox.maxX ? point.x - bbox.maxX : 0;
        const dy = point.y < bbox.minY ? bbox.minY - point.y : point.y > bbox.maxY ? point.y - bbox.maxY : 0;
        const dist = Math.hypot(dx, dy) + Math.hypot(point.x - centroid.x, point.y - centroid.y) * 0.05;
        if (dist < bestNearDist) { bestNearDist = dist; bestNear = region; }
      }
    }
    return bestEnc ?? bestNear;
  }

  hitTest(point: SvgPoint, edgeRailHalfWidthSvg: number, previousPoint?: SvgPoint | null, shoulderHalfWidthSvg?: number): SpatialHitResult {
    const rail = Number.isFinite(edgeRailHalfWidthSvg) && edgeRailHalfWidthSvg > 0 ? edgeRailHalfWidthSvg : 8;
    const shoulder = shoulderHalfWidthSvg !== undefined && Number.isFinite(shoulderHalfWidthSvg) ? Math.max(rail + 1e-3, shoulderHalfWidthSvg) : rail * 2.4;

    const crossedStrings: StringInstrumentSpec[] = [];
    if (this.strings.length > 0 && previousPoint && Math.hypot(point.x - previousPoint.x, point.y - previousPoint.y) > 0.5) {
      for (const s of this.strings) {
        if (segmentsIntersect(previousPoint.x, previousPoint.y, point.x, point.y, s.x1, s.y1, s.x2, s.y2)) crossedStrings.push(s.spec);
      }
    }

    const makeResult = (
      chosen: IndexedRegionItem | null, onOuterEdge: boolean, inkDistanceSvg: number,
      ridgeZone: 'ridge' | 'shoulder' | 'none', ridgeProximity: number,
      insideDrawing: boolean, nearHazard: boolean, isMajorWall: boolean
    ): SpatialHitResult => ({
      region: chosen?.region ?? null,
      onEdge: ridgeZone === 'ridge' || onOuterEdge,
      onOuterEdge,
      edgeDistanceSvg: inkDistanceSvg,
      contourKey: chosen?.contourKey ?? null,
      contourPoints: chosen?.contourPoints ?? (onOuterEdge ? this.outerFramePoints : null),
      crossedStrings,
      nearHazard,
      insideDrawing,
      inkDistanceSvg,
      ridgeProximity,
      ridgeZone,
      isMajorWall,
    });

    if (this.field && (this.field.hasInk || this.isolatedRegionId !== null || this.plateMode === 'braille')) {
      const sample = this.field.query(point);
      const { ridgeZone, ridgeProximity } = computeRidgeMetrics(sample.inkDistanceSvg, rail, shoulder);
      const cellStep = Math.max(this.field.cellWidthSvg, this.field.cellHeightSvg);
      const isMajorWall = ridgeZone !== 'none' &&
        sample.majorEdgeDistSvg <= (ridgeZone === 'ridge' ? rail : shoulder) &&
        sample.majorEdgeDistSvg <= sample.inkDistanceSvg + cellStep * 1.5;

      if (this.isolatedRegionId !== null) {
        const iso = this.itemByRegionId.get(this.isolatedRegionId) ?? null;
        if (!iso || (!sample.insideDrawing && ridgeZone === 'none')) {
          return makeResult(null, false, sample.inkDistanceSvg, 'none', 0, false, false, false);
        }
        return makeResult(iso, ridgeZone === 'ridge', sample.inkDistanceSvg, ridgeZone, ridgeProximity, sample.insideDrawing, isHazardRegion(iso.region), isMajorWall);
      }

      const explicitOuterDist = this.hasExplicitOuterSilhouette && this.outerFramePoints.length > 0
        ? distanceToPolyline(point, this.outerFramePoints)
        : Number.POSITIVE_INFINITY;
      const onOuterEdge = sample.majorEdgeDistSvg <= rail || explicitOuterDist <= rail;
      const chosen = sample.regionIndex >= 0
        ? (this.indexedItems[sample.regionIndex] ?? null)
        : ridgeZone === 'ridge' && sample.nearestInkRegionIndex >= 0 ? (this.indexedItems[sample.nearestInkRegionIndex] ?? null) : null;
      let nearHazard = chosen ? isHazardRegion(chosen.region) : false;
      if (!nearHazard && (sample.insideDrawing || ridgeZone !== 'none')) {
        const pad = Math.max(2, rail * 1.6);
        nearHazard = this.tree.search({ minX: point.x - pad, minY: point.y - pad, maxX: point.x + pad, maxY: point.y + pad })
          .some((c) => isHazardRegion(c.region) && isPointInBox(point, c));
      }
      return makeResult(chosen, onOuterEdge, sample.inkDistanceSvg, ridgeZone, ridgeProximity, sample.insideDrawing, nearHazard, isMajorWall);
    }

    const pad = Math.max(2, rail * 1.6);
    let bestContaining: IndexedRegionItem | null = null;
    let bestEdgeItem: IndexedRegionItem | null = null;
    let minEdgeDist = Number.POSITIVE_INFINITY;
    let nearHazard = false;

    for (const item of this.tree.search({ minX: point.x - pad, minY: point.y - pad, maxX: point.x + pad, maxY: point.y + pad })) {
      const dist = distanceToPolyline(point, item.contourPoints);
      if (dist < minEdgeDist) { minEdgeDist = dist; bestEdgeItem = item; }
      if (isPointInBox(point, item)) {
        if (isHazardRegion(item.region)) nearHazard = true;
        if (!bestContaining || item.area * priorityBoost(item.region) < bestContaining.area * priorityBoost(bestContaining.region)) {
          bestContaining = item;
        }
      }
    }

    const outerDist = this.outerFramePoints.length > 0 ? distanceToPolyline(point, this.outerFramePoints) : Number.POSITIVE_INFINITY;
    const inkDist = Math.min(minEdgeDist, outerDist);
    const { ridgeZone, ridgeProximity } = computeRidgeMetrics(inkDist, rail, shoulder);
    const onOuterEdge = outerDist <= rail;
    const chosen = bestContaining ?? (minEdgeDist <= rail ? bestEdgeItem : null);
    return makeResult(chosen, onOuterEdge, inkDist, ridgeZone, ridgeProximity, Boolean(bestContaining || ridgeZone === 'ridge'), nearHazard, onOuterEdge);
  }

  clear(): void {
    this.tree.clear();
    this.regionById.clear();
    this.itemByRegionId.clear();
    this.indexedItems.length = 0;
    this.strings.length = 0;
    this.outerFramePoints = [];
    this.hasExplicitOuterSilhouette = false;
    this.field = null;
    this.isolatedRegionId = null;
    this.plateMode = 'static';
  }
}
