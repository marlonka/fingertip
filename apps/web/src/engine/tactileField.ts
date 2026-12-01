import type { SemanticRegion, SvgBBox, SvgPoint, SvgViewBox } from '@fingertip/shared';
import { NON_RENDERED_SVG_TAGS, isSvgElementNonRendered, stripSanitizedSvgIdPrefix } from './svgDomUtils';
import {
  IDENTITY_MATRIX, SVG_GEOMETRY_TAGS, buildGeometrySubpaths, isIdentityMatrix, isLightOrWhiteColor,
  isPaintVisible, multiplyMatrices, normalizeViewBox, parsePaintOpacity, parsePositiveNumber,
  parseTransformAttribute, transformSubpathsAndComputeBBox, type AffineMatrix, type Subpath,
} from './svgGeom';

export const DEFAULT_TACTILE_FIELD_SIZE = 256;
const MIN_GRID_SIZE = 64;
const MAX_GRID_SIZE = 512;
const MAX_SVG_PARSE_CHARS = 1_500_000;
const MAX_PARSED_PRIMITIVES = 2_000;
const INF_CHAMFER = 1e9;
const INF_DIST = Number.POSITIVE_INFINITY;
const BACKGROUND_RECT_AREA_RATIO = 0.85;
const SKIP_SUBTREE_TAGS = new Set([...NON_RENDERED_SVG_TAGS, 'text', 'tspan', 'foreignobject', 'image', 'use', 'iframe', 'object', 'embed']);

interface ParsedPrimitive {
  readonly tag: string; readonly subpaths: readonly Subpath[]; readonly hasClosedSubpath: boolean;
  readonly bbox: SvgBBox; readonly area: number; readonly hasStroke: boolean; readonly strokeWidth: number;
  readonly hasFill: boolean; readonly explicitOuter: boolean; readonly explicitInner: boolean;
  readonly isMajorWall: boolean; readonly solidDome: boolean; readonly isHollowRing: boolean;
  readonly regionIndex: number; readonly candidateRegionIndices: readonly number[]; readonly elementId: string | null;
}

interface InheritedSvgStyle {
  readonly tag: string; readonly nonRendered: boolean; readonly candidateRegionIndices: readonly number[];
  readonly edgeTier: 'outer' | 'inner' | null; readonly fill: string | null; readonly stroke: string | null;
  readonly strokeWidth: number | null; readonly opacity: number; readonly fillOpacity: number;
  readonly strokeOpacity: number; readonly matrix: AffineMatrix;
}

interface RegionMetric {
  readonly index: number; readonly region: SemanticRegion; readonly area: number;
  readonly effectiveArea: number; readonly diag: number; readonly isContour: boolean;
}

interface FieldGrids {
  readonly edgeMask: Uint8Array; readonly majorEdgeMask: Uint8Array; readonly fillMask: Uint8Array;
  readonly regionId: Int16Array; readonly edgeDist: Float32Array; readonly majorEdgeDist: Float32Array;
  readonly nearestInkRegion: Int16Array; hasInk: boolean;
}

export interface TactileFieldBuildInput {
  readonly svgEl?: SVGSVGElement | null;
  readonly svgMarkup?: string | null;
  readonly viewBox: SvgViewBox;
  readonly regions: readonly SemanticRegion[];
  readonly gridSize?: number;
}

export interface TactileFieldSample {
  readonly insideDrawing: boolean;
  readonly inkDistanceSvg: number;
  readonly majorEdgeDistSvg: number;
  readonly regionIndex: number;
  readonly nearestInkRegionIndex: number;
  readonly hasInk: boolean;
}

const createFieldGrids = (total: number): FieldGrids => ({
  edgeMask: new Uint8Array(total), majorEdgeMask: new Uint8Array(total), fillMask: new Uint8Array(total),
  regionId: new Int16Array(total).fill(-1), edgeDist: new Float32Array(total).fill(INF_DIST),
  majorEdgeDist: new Float32Array(total).fill(INF_DIST), nearestInkRegion: new Int16Array(total).fill(-1), hasInk: false,
});

function resetFieldGrids(g: FieldGrids): void {
  g.edgeMask.fill(0); g.majorEdgeMask.fill(0); g.fillMask.fill(0);
  g.regionId.fill(-1); g.edgeDist.fill(INF_DIST); g.majorEdgeDist.fill(INF_DIST); g.nearestInkRegion.fill(-1);
  g.hasInk = false;
}

const isExplicitOuterId = (id: string | null): boolean => {
  if (!id) return false;
  const l = id.toLowerCase();
  return l.includes('outer') || l.includes('silhouette') || l.includes('body_outline') || l.includes('contour');
};
const isExplicitInnerId = (id: string | null): boolean => {
  if (!id) return false;
  const l = id.toLowerCase();
  return l.includes('_inner_') || l.includes('-inner-') || l.startsWith('inner_');
};
const isBackgroundElementId = (id: string | null): boolean => {
  if (!id) return false;
  const l = id.toLowerCase();
  return l.endsWith('_canvas_bg') || l === 'canvas_bg' || l.endsWith('_background');
};

function buildPathIdToRegionIndicesMap(regions: readonly SemanticRegion[]): Map<string, number[]> {
  const map = new Map<string, number[]>();
  const add = (key: string, idx: number): void => {
    const arr = map.get(key);
    if (!arr) map.set(key, [idx]);
    else if (!arr.includes(idx)) arr.push(idx);
  };
  for (let i = 0; i < regions.length; i += 1) {
    const r = regions[i]!;
    if (r.role === 'non_rendered') continue;
    const rid = r.id.trim();
    if (rid) add(rid, i);
    for (const rawPid of r.pathIds) {
      const pid = rawPid.trim();
      if (!pid) continue;
      add(pid, i);
      const stripped = stripSanitizedSvgIdPrefix(pid);
      if (stripped !== pid) add(stripped, i);
    }
  }
  return map;
}

function computeNextStyle(
  parent: InheritedSvgStyle, tag: string, getAttr: (name: string) => string | null,
  pathMap: ReadonlyMap<string, readonly number[]>
): InheritedSvgStyle {
  const nonRendered = parent.nonRendered || SKIP_SUBTREE_TAGS.has(tag) ||
    getAttr('display')?.trim().toLowerCase() === 'none' ||
    getAttr('visibility')?.trim().toLowerCase() === 'hidden' ||
    getAttr('data-non-rendered')?.trim().toLowerCase() === 'true';

  let candidateRegionIndices = parent.candidateRegionIndices;
  for (const attr of ['data-region-id', 'id']) {
    const val = getAttr(attr)?.trim();
    if (!val) continue;
    const matched = pathMap.get(val) ?? pathMap.get(stripSanitizedSvgIdPrefix(val));
    if (matched?.length) candidateRegionIndices = matched;
  }

  const tierRaw = getAttr('data-ft-edge-tier')?.trim().toLowerCase();
  const edgeTier: 'outer' | 'inner' | null =
    tierRaw === 'outer' ? 'outer' : tierRaw === 'inner' || tierRaw === 'detail' ? 'inner' : parent.edgeTier;
  const ownSw = parsePositiveNumber(getAttr('stroke-width'));
  const localTf = parseTransformAttribute(getAttr('transform'));
  return {
    tag, nonRendered, candidateRegionIndices, edgeTier,
    fill: getAttr('fill') ?? parent.fill, stroke: getAttr('stroke') ?? parent.stroke,
    strokeWidth: ownSw !== null ? ownSw : parent.strokeWidth,
    opacity: parent.opacity * parsePaintOpacity(getAttr('opacity'), 1),
    fillOpacity: parsePaintOpacity(getAttr('fill-opacity'), parent.fillOpacity),
    strokeOpacity: parsePaintOpacity(getAttr('stroke-opacity'), parent.strokeOpacity),
    matrix: isIdentityMatrix(localTf) ? parent.matrix : multiplyMatrices(parent.matrix, localTf),
  };
}

function tryCreatePrimitive(
  tag: string, style: InheritedSvgStyle, getAttr: (name: string) => string | null,
  viewBoxArea: number, stepSvg: number, regionMetrics: readonly RegionMetric[]
): ParsedPrimitive | null {
  if (style.nonRendered || !SVG_GEOMETRY_TAGS.has(tag)) return null;
  const effectiveFill = style.fill ?? '#000000';
  const hasFill = tag !== 'line' && isPaintVisible(effectiveFill, style.opacity * style.fillOpacity);
  const hasStroke = isPaintVisible(style.stroke, style.opacity * style.strokeOpacity);
  if (!hasFill && !hasStroke) return null;

  const rawSubpaths = buildGeometrySubpaths(tag, getAttr, stepSvg);
  const transformed = rawSubpaths.length > 0 ? transformSubpathsAndComputeBBox(rawSubpaths, style.matrix) : null;
  if (!transformed) return null;

  const { subpaths, bbox } = transformed;
  const area = Math.max(0, (bbox.maxX - bbox.minX) * (bbox.maxY - bbox.minY));
  const elementId = getAttr('id')?.trim() || null;
  if (tag === 'rect' && area >= viewBoxArea * BACKGROUND_RECT_AREA_RATIO && (isLightOrWhiteColor(effectiveFill) || isBackgroundElementId(elementId))) {
    return null;
  }

  const exclusiveRegionIndex = style.candidateRegionIndices.length === 1 ? (style.candidateRegionIndices[0] ?? -1) : -1;
  const strokeWidth = hasStroke ? (style.strokeWidth ?? 1) : 0;
  const tierRaw = getAttr('data-ft-edge-tier')?.trim().toLowerCase() ?? null;
  const edgeTier = tierRaw === 'outer' ? 'outer' : tierRaw === 'inner' || tierRaw === 'detail' ? 'inner' : style.edgeTier;
  const dataRole = getAttr('data-role')?.trim().toLowerCase() ?? '';
  const [isDot, isSocket, isDiv] = [dataRole === 'braille-dot', dataRole === 'braille-socket', dataRole === 'braille-divider'];

  const explicitOuter = isDot || edgeTier === 'outer' || (edgeTier !== 'inner' && !isSocket && !isDiv && isExplicitOuterId(elementId));
  const explicitInner = !explicitOuter && (isSocket || isDiv || edgeTier === 'inner' || isExplicitInnerId(elementId));
  const metric = exclusiveRegionIndex >= 0 ? regionMetrics[exclusiveRegionIndex] : undefined;
  const isMajorWall = explicitOuter || (!explicitInner && (strokeWidth >= 3.5 || (metric?.isContour ?? false) || (!hasStroke && hasFill && area >= viewBoxArea * 0.04)));

  return {
    tag, subpaths, hasClosedSubpath: subpaths.some((sp) => sp.closed && sp.points.length >= 3), bbox, area,
    hasStroke, strokeWidth, hasFill, explicitOuter, explicitInner, isMajorWall,
    solidDome: isDot, isHollowRing: isSocket, regionIndex: exclusiveRegionIndex,
    candidateRegionIndices: style.candidateRegionIndices, elementId,
  };
}

function extractPrimitivesFromDom(
  svgEl: SVGSVGElement, viewBoxArea: number, stepSvg: number,
  pathMap: ReadonlyMap<string, readonly number[]>, regionMetrics: readonly RegionMetric[]
): ParsedPrimitive[] {
  const out: ParsedPrimitive[] = [];
  const rootStyle: InheritedSvgStyle = {
    tag: 'svg', nonRendered: false, candidateRegionIndices: [], edgeTier: null,
    fill: svgEl.getAttribute('fill'), stroke: svgEl.getAttribute('stroke'),
    strokeWidth: parsePositiveNumber(svgEl.getAttribute('stroke-width')),
    opacity: parsePaintOpacity(svgEl.getAttribute('opacity'), 1),
    fillOpacity: parsePaintOpacity(svgEl.getAttribute('fill-opacity'), 1),
    strokeOpacity: parsePaintOpacity(svgEl.getAttribute('stroke-opacity'), 1),
    matrix: IDENTITY_MATRIX,
  };
  const walk = (parentEl: Element, parentStyle: InheritedSvgStyle): void => {
    for (let i = 0; i < parentEl.children.length && out.length < MAX_PARSED_PRIMITIVES; i += 1) {
      const child = parentEl.children.item(i);
      if (!child || isSvgElementNonRendered(child, svgEl)) continue;
      const tag = child.localName.toLowerCase();
      if (SKIP_SUBTREE_TAGS.has(tag)) continue;
      const getAttr = (n: string): string | null => child.getAttribute(n);
      const next = computeNextStyle(parentStyle, tag, getAttr, pathMap);
      if (next.nonRendered) continue;
      if (SVG_GEOMETRY_TAGS.has(tag)) {
        const prim = tryCreatePrimitive(tag, next, getAttr, viewBoxArea, stepSvg, regionMetrics);
        if (prim) out.push(prim);
      } else if (child.children.length > 0) walk(child, next);
    }
  };
  walk(svgEl, rootStyle);
  return out;
}

function parseTagAttributes(raw: string): Map<string, string> {
  const attrs = new Map<string, string>();
  for (let i = 0, len = raw.length; i < len; ) {
    while (i < len && raw.charCodeAt(i) <= 32) i += 1;
    if (i >= len || raw.charCodeAt(i) === 47) break;
    const ns = i;
    while (i < len && raw.charCodeAt(i) > 32 && raw.charCodeAt(i) !== 61 && raw.charCodeAt(i) !== 47) i += 1;
    const name = raw.slice(ns, i).toLowerCase();
    while (i < len && raw.charCodeAt(i) <= 32) i += 1;
    if (i >= len || raw.charCodeAt(i) !== 61) continue;
    i += 1;
    while (i < len && raw.charCodeAt(i) <= 32) i += 1;
    if (i >= len) break;
    const q = raw.charCodeAt(i);
    if (q === 34 || q === 39) {
      const end = raw.indexOf(q === 34 ? '"' : "'", i + 1);
      if (end < 0) break;
      if (name) attrs.set(name, raw.slice(i + 1, end));
      i = end + 1;
    } else {
      const vs = i;
      while (i < len && raw.charCodeAt(i) > 32) i += 1;
      if (name) attrs.set(name, raw.slice(vs, i));
    }
  }
  return attrs;
}

/** Linear-time pure-JS SVG markup scanner fallback when no DOM SVGSVGElement is attached. */
function extractPrimitivesFromMarkup(
  svgMarkup: string, viewBoxArea: number, stepSvg: number,
  pathMap: ReadonlyMap<string, readonly number[]>, regionMetrics: readonly RegionMetric[]
): ParsedPrimitive[] {
  const out: ParsedPrimitive[] = [];
  if (!svgMarkup || svgMarkup.length > MAX_SVG_PARSE_CHARS) return out;
  const stack: InheritedSvgStyle[] = [{
    tag: 'root', nonRendered: false, candidateRegionIndices: [], edgeTier: null,
    fill: null, stroke: null, strokeWidth: null, opacity: 1, fillOpacity: 1, strokeOpacity: 1, matrix: IDENTITY_MATRIX,
  }];

  for (let i = 0, len = svgMarkup.length; i < len && out.length < MAX_PARSED_PRIMITIVES; ) {
    const lt = svgMarkup.indexOf('<', i);
    if (lt < 0 || lt + 1 >= len) break;
    const nc = svgMarkup.charCodeAt(lt + 1);
    if (nc === 33 && svgMarkup.startsWith('<!--', lt)) {
      const end = svgMarkup.indexOf('-->', lt + 4);
      if (end < 0) break;
      i = end + 3;
      continue;
    }
    if (nc === 33 || nc === 63) {
      const end = svgMarkup.indexOf('>', lt + 2);
      if (end < 0) break;
      i = end + 1;
      continue;
    }
    if (nc === 47) {
      const end = svgMarkup.indexOf('>', lt + 2);
      if (end < 0) break;
      const closeName = svgMarkup.slice(lt + 2, end).trim().toLowerCase();
      for (let s = stack.length - 1; s >= 1; s -= 1) if (stack[s]?.tag === closeName) { stack.length = s; break; }
      i = end + 1;
      continue;
    }

    let pos = lt + 1;
    let inQuote = 0;
    while (pos < len) {
      const c = svgMarkup.charCodeAt(pos);
      if (inQuote) { if (c === inQuote) inQuote = 0; }
      else if (c === 34 || c === 39) inQuote = c;
      else if (c === 62) break;
      pos += 1;
    }
    if (pos >= len) break;

    const rawInside = svgMarkup.slice(lt + 1, pos).trimEnd();
    const selfClosing = rawInside.endsWith('/');
    const content = selfClosing ? rawInside.slice(0, -1) : rawInside;
    let nameEnd = 0;
    while (nameEnd < content.length && content.charCodeAt(nameEnd) > 32) nameEnd += 1;
    const rawTag = content.slice(0, nameEnd).toLowerCase();
    const tag = rawTag.includes(':') ? rawTag.slice(rawTag.indexOf(':') + 1) : rawTag;
    const attrs = parseTagAttributes(content.slice(nameEnd));
    const getAttr = (n: string): string | null => attrs.get(n) ?? null;
    const next = computeNextStyle(stack[stack.length - 1]!, tag, getAttr, pathMap);
    if (!next.nonRendered && SVG_GEOMETRY_TAGS.has(tag)) {
      const prim = tryCreatePrimitive(tag, next, getAttr, viewBoxArea, stepSvg, regionMetrics);
      if (prim) out.push(prim);
    }
    if (!selfClosing && stack.length < 64) stack.push(next);
    i = pos + 1;
  }
  return out;
}

function calibrateMajorWalls(primitives: ParsedPrimitive[]): ParsedPrimitive[] {
  let maxSw = 0;
  let minSw = Number.POSITIVE_INFINITY;
  for (const p of primitives) {
    if (p.hasStroke && p.strokeWidth > 0) {
      if (p.strokeWidth > maxSw) maxSw = p.strokeWidth;
      if (p.strokeWidth < minSw) minSw = p.strokeWidth;
    }
  }
  if (maxSw <= 0) return primitives;
  const twoTier = maxSw >= 7 && Number.isFinite(minSw) && minSw > 0 && maxSw >= minSw * 1.9;
  const thinPlate = maxSw <= 3.25;
  return primitives.map((p) => {
    if (p.explicitOuter) return p.isMajorWall ? p : { ...p, isMajorWall: true };
    if (p.explicitInner) return p.isMajorWall ? { ...p, isMajorWall: false } : p;
    if (twoTier) {
      const heavy = p.hasStroke && p.strokeWidth >= Math.max(3.5, maxSw * 0.6);
      return heavy === p.isMajorWall ? p : { ...p, isMajorWall: heavy };
    }
    if (thinPlate && !p.isMajorWall && p.hasStroke && p.strokeWidth >= Math.max(2.6, maxSw * 0.9)) return { ...p, isMajorWall: true };
    return p;
  });
}

function clipSegmentToBounds(
  x0: number, y0: number, x1: number, y1: number, minX: number, minY: number, maxX: number, maxY: number
): [number, number, number, number] | null {
  const [dx, dy] = [x1 - x0, y1 - y0];
  let [t0, t1] = [0, 1];
  for (const [p, q] of [[-dx, x0 - minX], [dx, maxX - x0], [-dy, y0 - minY], [dy, maxY - y0]] as const) {
    if (Math.abs(p) < 1e-12) { if (q < 0) return null; }
    else {
      const r = q / p;
      if (p < 0) { if (r > t1) return null; if (r > t0) t0 = r; }
      else { if (r < t0) return null; if (r < t1) t1 = r; }
    }
  }
  return [x0 + t0 * dx, y0 + t0 * dy, x0 + t1 * dx, y0 + t1 * dy];
}

function rasterizeSegmentBresenham(
  x0: number, y0: number, x1: number, y1: number, gridW: number, gridH: number, radius: number, paintPixel: (idx: number) => void
): void {
  const clipped = clipSegmentToBounds(x0, y0, x1, y1, -radius - 1, -radius - 1, gridW + radius, gridH + radius);
  if (!clipped) return;
  let [gx, gy] = [Math.floor(clipped[0]), Math.floor(clipped[1])];
  const [ex, ey] = [Math.floor(clipped[2]), Math.floor(clipped[3])];
  const [dx, dy] = [Math.abs(ex - gx), Math.abs(ey - gy)];
  const [sx, sy] = [gx < ex ? 1 : -1, gy < ey ? 1 : -1];
  let err = dx - dy;
  const rSq = radius * radius;

  for (let step = 0, maxSteps = gridW + gridH + 16; step <= maxSteps; step += 1) {
    if (radius <= 0) {
      if (gx >= 0 && gx < gridW && gy >= 0 && gy < gridH) paintPixel(gy * gridW + gx);
    } else {
      for (let py = Math.max(0, gy - radius), yEnd = Math.min(gridH - 1, gy + radius); py <= yEnd; py += 1) {
        const dy2 = (py - gy) ** 2;
        const row = py * gridW;
        for (let px = Math.max(0, gx - radius), xEnd = Math.min(gridW - 1, gx + radius); px <= xEnd; px += 1) {
          if ((px - gx) ** 2 + dy2 <= rSq) paintPixel(row + px);
        }
      }
    }
    if (gx === ex && gy === ey) break;
    const e2 = err * 2;
    if (e2 > -dy) { err -= dy; gx += sx; }
    if (e2 < dx) { err += dx; gy += sy; }
  }
}

function rasterizeScanlineFill(
  gridSubpaths: readonly (readonly SvgPoint[])[], gridW: number, gridH: number,
  paintSpan: (rowOffset: number, xStart: number, xEnd: number) => void
): void {
  let minY = gridH; let maxY = -1;
  for (const pts of gridSubpaths) {
    if (pts.length < 3) continue;
    for (const pt of pts) { if (pt.y < minY) minY = pt.y; if (pt.y > maxY) maxY = pt.y; }
  }
  const [yStart, yEnd] = [Math.max(0, Math.floor(minY)), Math.min(gridH - 1, Math.ceil(maxY))];
  if (yStart > yEnd) return;
  const crossings: number[] = [];
  for (let gy = yStart; gy <= yEnd; gy += 1) {
    const sy = gy + 0.5;
    crossings.length = 0;
    for (const pts of gridSubpaths) {
      const n = pts.length;
      if (n < 3) continue;
      let prev = pts[n - 1]!;
      for (let i = 0; i < n; i += 1) {
        const curr = pts[i]!;
        if ((prev.y <= sy && curr.y > sy) || (curr.y <= sy && prev.y > sy)) {
          crossings.push(prev.x + ((sy - prev.y) / (curr.y - prev.y)) * (curr.x - prev.x));
        }
        prev = curr;
      }
    }
    if (crossings.length < 2) continue;
    crossings.sort((a, b) => a - b);
    const row = gy * gridW;
    for (let k = 0; k + 1 < crossings.length; k += 2) {
      const gx0 = Math.max(0, Math.ceil(crossings[k]! - 0.5));
      const gx1 = Math.min(gridW - 1, Math.floor(crossings[k + 1]! - 0.5));
      if (gx0 <= gx1) paintSpan(row, gx0, gx1);
    }
  }
}

/** Fast anisotropic 2-pass Chamfer distance transform in SVG units (<1ms on 256x256). */
function computeAnisotropicChamferDistanceField(
  edgeMask: Uint8Array, gridW: number, gridH: number, dx: number, dy: number,
  outDist: Float32Array, seedRegionIn?: Int16Array, outNearestRegion?: Int16Array
): boolean {
  const total = gridW * gridH;
  const nr = seedRegionIn && outNearestRegion ? outNearestRegion : null;
  let hasInk = false;
  for (let i = 0; i < total; i += 1) {
    if (edgeMask[i] !== 0) { outDist[i] = 0; hasInk = true; }
    else outDist[i] = INF_CHAMFER;
  }
  if (!hasInk) { outDist.fill(INF_DIST); outNearestRegion?.fill(-1); return false; }
  if (nr && seedRegionIn) nr.set(seedRegionIn);
  const dd = Math.hypot(dx, dy);

  const relax = (idx: number, nIdx: number, step: number): void => {
    const cand = outDist[nIdx]! + step;
    if (cand < outDist[idx]!) { outDist[idx] = cand; if (nr) nr[idx] = nr[nIdx]!; }
  };

  for (const dir of [1, -1] as const) {
    const yStart = dir === 1 ? 0 : gridH - 1;
    const xStart = dir === 1 ? 0 : gridW - 1;
    for (let y = yStart; y >= 0 && y < gridH; y += dir) {
      const row = y * gridW;
      const adjRow = (y - dir) * gridW;
      const hasAdjY = y - dir >= 0 && y - dir < gridH;
      for (let x = xStart; x >= 0 && x < gridW; x += dir) {
        const idx = row + x;
        if (outDist[idx] === 0) continue;
        if (x - dir >= 0 && x - dir < gridW) relax(idx, idx - dir, dx);
        if (hasAdjY) {
          const adj = adjRow + x;
          relax(idx, adj, dy);
          if (x - dir >= 0 && x - dir < gridW) relax(idx, adj - dir, dd);
          if (x + dir >= 0 && x + dir < gridW) relax(idx, adj + dir, dd);
        }
      }
    }
  }
  return true;
}

/** Offscreen 256x256 tactile distance & semantic geometry field (browser + Node/Vitest). */
export class TactileField {
  readonly gridSize: number;
  readonly viewBox: SvgViewBox;
  readonly cellWidthSvg: number;
  readonly cellHeightSvg: number;

  private readonly regions: readonly SemanticRegion[];
  private readonly regionMetrics: readonly RegionMetric[];
  private readonly regionIndexById = new Map<string, number>();
  private readonly primitives: readonly ParsedPrimitive[];
  private readonly matchedRegionFlags: Uint8Array;
  private readonly full: FieldGrids;
  private iso: FieldGrids | null = null;
  private active: FieldGrids;
  private isolatedRegionId: string | null = null;

  constructor(input: TactileFieldBuildInput) {
    this.gridSize = Number.isFinite(input.gridSize)
      ? Math.min(MAX_GRID_SIZE, Math.max(MIN_GRID_SIZE, Math.round(input.gridSize!)))
      : DEFAULT_TACTILE_FIELD_SIZE;
    this.viewBox = normalizeViewBox(input.viewBox);
    this.cellWidthSvg = this.viewBox.width / this.gridSize;
    this.cellHeightSvg = this.viewBox.height / this.gridSize;
    this.regions = input.regions;

    this.regionMetrics = input.regions.map((region, index) => {
      this.regionIndexById.set(region.id, index);
      const w = Math.max(1, region.bbox.maxX - region.bbox.minX);
      const h = Math.max(1, region.bbox.maxY - region.bbox.minY);
      const area = w * h;
      const boost = region.role === 'poi' || region.role === 'touch_button' ? 0.25 : 1;
      return { index, region, area, effectiveArea: area * boost, diag: Math.hypot(w, h), isContour: region.role === 'contour' };
    });

    const pathMap = buildPathIdToRegionIndicesMap(input.regions);
    const viewBoxArea = Math.max(1, this.viewBox.width * this.viewBox.height);
    const stepSvg = Math.max(this.cellWidthSvg, this.cellHeightSvg) * 1.25;

    let rawPrims: ParsedPrimitive[] = input.svgEl && typeof input.svgEl.querySelectorAll === 'function'
      ? extractPrimitivesFromDom(input.svgEl, viewBoxArea, stepSvg, pathMap, this.regionMetrics)
      : [];
    if (rawPrims.length === 0 && input.svgMarkup) {
      rawPrims = extractPrimitivesFromMarkup(input.svgMarkup, viewBoxArea, stepSvg, pathMap, this.regionMetrics);
    }

    this.primitives = calibrateMajorWalls(rawPrims);
    this.matchedRegionFlags = new Uint8Array(input.regions.length);
    for (const p of this.primitives) {
      if (p.regionIndex >= 0 && p.regionIndex < this.matchedRegionFlags.length && (p.hasClosedSubpath || (p.hasFill && p.tag !== 'polyline' && p.area > 0))) {
        this.matchedRegionFlags[p.regionIndex] = 1;
      }
    }

    this.full = createFieldGrids(this.gridSize * this.gridSize);
    this.rasterizePrimitives(this.primitives, this.full);
    this.assignUnmatchedRegionsToInk(this.full);
    this.finalizeDistances(this.full);
    this.active = this.full;
  }

  get hasInk(): boolean { return this.active.hasInk; }

  private svgToGridX = (x: number): number => ((x - this.viewBox.x) / this.viewBox.width) * this.gridSize;
  private svgToGridY = (y: number): number => ((y - this.viewBox.y) / this.viewBox.height) * this.gridSize;

  private finalizeDistances(g: FieldGrids): void {
    g.hasInk = computeAnisotropicChamferDistanceField(g.edgeMask, this.gridSize, this.gridSize, this.cellWidthSvg, this.cellHeightSvg, g.edgeDist, g.regionId, g.nearestInkRegion);
    computeAnisotropicChamferDistanceField(g.majorEdgeMask, this.gridSize, this.gridSize, this.cellWidthSvg, this.cellHeightSvg, g.majorEdgeDist);
  }

  private rasterizePrimitives(primitives: readonly ParsedPrimitive[], g: FieldGrids, forcedRegionIndex?: number): void {
    const gridW = this.gridSize;
    const safeMinCell = Math.max(0.5, Math.min(this.cellWidthSvg, this.cellHeightSvg));
    const ordered = [...primitives].sort((a, b) => {
      const d = (a.regionIndex >= 0 ? 1 : 0) - (b.regionIndex >= 0 ? 1 : 0);
      if (d !== 0) return d;
      const areaA = a.regionIndex >= 0 ? (this.regionMetrics[a.regionIndex]?.effectiveArea ?? a.area) : a.area;
      const areaB = b.regionIndex >= 0 ? (this.regionMetrics[b.regionIndex]?.effectiveArea ?? b.area) : b.area;
      return areaB - areaA;
    });

    for (const prim of ordered) {
      const targetRegion = forcedRegionIndex !== undefined ? forcedRegionIndex : prim.regionIndex;
      const gridSubpaths = prim.subpaths.map((sp) => sp.points.map((pt) => ({ x: this.svgToGridX(pt.x), y: this.svgToGridY(pt.y) })));

      if (prim.hasFill || prim.solidDome) {
        rasterizeScanlineFill(gridSubpaths, gridW, gridW, (row, gx0, gx1) => {
          const [s, e] = [row + gx0, row + gx1 + 1];
          g.fillMask.fill(1, s, e);
          if (prim.solidDome) { g.edgeMask.fill(1, s, e); if (prim.isMajorWall) g.majorEdgeMask.fill(1, s, e); }
          if (targetRegion >= 0) g.regionId.fill(targetRegion, s, e);
        });
      } else if (prim.hasClosedSubpath && !prim.isHollowRing) {
        const closedOnly = gridSubpaths.filter((pts, s) => prim.subpaths[s]?.closed && pts.length >= 3);
        if (closedOnly.length > 0) {
          rasterizeScanlineFill(closedOnly, gridW, gridW, (row, gx0, gx1) => {
            g.fillMask.fill(1, row + gx0, row + gx1 + 1);
            if (targetRegion >= 0) g.regionId.fill(targetRegion, row + gx0, row + gx1 + 1);
          });
        }
      }

      const radius = prim.explicitOuter || (prim.isMajorWall && prim.hasStroke && prim.strokeWidth >= safeMinCell * 2.4)
        ? Math.min(4, Math.max(2, prim.hasStroke ? Math.round((prim.strokeWidth * 0.5) / safeMinCell) : 2))
        : prim.isMajorWall ? 1
        : prim.hasStroke ? Math.min(2, Math.max(1, Math.floor((prim.strokeWidth * 0.5) / safeMinCell))) : 0;

      const paintEdge = (idx: number): void => {
        g.edgeMask[idx] = 1; g.fillMask[idx] = 1;
        if (prim.isMajorWall) g.majorEdgeMask[idx] = 1;
        if (targetRegion >= 0) g.regionId[idx] = targetRegion;
      };

      for (let s = 0; s < gridSubpaths.length; s += 1) {
        const pts = gridSubpaths[s]!;
        if (pts.length < 2) continue;
        for (let i = 1; i < pts.length; i += 1) {
          rasterizeSegmentBresenham(pts[i - 1]!.x, pts[i - 1]!.y, pts[i]!.x, pts[i]!.y, gridW, gridW, radius, paintEdge);
        }
        if (prim.subpaths[s]!.closed || (!prim.hasStroke && prim.hasFill && pts.length >= 3)) {
          rasterizeSegmentBresenham(pts[pts.length - 1]!.x, pts[pts.length - 1]!.y, pts[0]!.x, pts[0]!.y, gridW, gridW, radius, paintEdge);
        }
      }
    }
  }

  private assignUnmatchedRegionsToInk(g: FieldGrids): void {
    if (this.regionMetrics.length === 0) return;
    for (let gy = 0; gy < this.gridSize; gy += 1) {
      const sy = this.viewBox.y + (gy + 0.5) * this.cellHeightSvg;
      const row = gy * this.gridSize;
      for (let gx = 0; gx < this.gridSize; gx += 1) {
        const idx = row + gx;
        if (g.fillMask[idx] === 0 || g.regionId[idx]! >= 0) continue;
        const sx = this.viewBox.x + (gx + 0.5) * this.cellWidthSvg;
        let bestEnc = -1; let bestEncScore = Number.POSITIVE_INFINITY;
        let bestNear = -1; let bestNearDist = Number.POSITIVE_INFINITY;

        for (const m of this.regionMetrics) {
          const { bbox, centroid } = m.region;
          if (sx >= bbox.minX && sx <= bbox.maxX && sy >= bbox.minY && sy <= bbox.maxY) {
            const score = m.effectiveArea * (this.matchedRegionFlags[m.index] === 0 ? 0.96 : 1) *
              (0.65 + 0.35 * (Math.hypot(sx - centroid.x, sy - centroid.y) / Math.max(1, m.diag)));
            if (score < bestEncScore) { bestEncScore = score; bestEnc = m.index; }
          } else if (bestEnc < 0) {
            const dx = sx < bbox.minX ? bbox.minX - sx : sx > bbox.maxX ? sx - bbox.maxX : 0;
            const dy = sy < bbox.minY ? bbox.minY - sy : sy > bbox.maxY ? sy - bbox.maxY : 0;
            const dist = Math.hypot(dx, dy) + Math.hypot(sx - centroid.x, sy - centroid.y) * 0.05;
            if (dist < bestNearDist) { bestNearDist = dist; bestNear = m.index; }
          }
        }
        const resolved = bestEnc >= 0 ? bestEnc : bestNear;
        if (resolved >= 0) g.regionId[idx] = resolved;
      }
    }
  }

  /** Single-Part Stencil: isolates one semantic region at its exact true viewBox coordinates (<3ms). */
  setIsolatedRegion(regionId: string | null): void {
    const normalized = regionId?.trim() || null;
    if (normalized === this.isolatedRegionId) return;
    this.isolatedRegionId = normalized;
    if (normalized === null) { this.active = this.full; return; }

    this.iso ??= createFieldGrids(this.gridSize * this.gridSize);
    resetFieldGrids(this.iso);
    const targetIndex = this.regionIndexById.get(normalized);
    if (targetIndex === undefined) { this.active = this.iso; return; }

    const exclusive = this.primitives.filter((p) => p.regionIndex === targetIndex);
    const shared = exclusive.length === 0 ? this.primitives.filter((p) => p.candidateRegionIndices.includes(targetIndex)) : [];
    const target = this.regions[targetIndex]!;
    const targetArea = Math.max(1, (target.bbox.maxX - target.bbox.minX) * (target.bbox.maxY - target.bbox.minY));
    const sharedOwnsContour = shared.length > 0 && target.role === 'contour' && shared.every((p) => p.area <= targetArea * 1.35);

    if (exclusive.length > 0) this.rasterizePrimitives(exclusive, this.iso, targetIndex);
    else if (sharedOwnsContour) this.rasterizePrimitives(shared, this.iso, targetIndex);
    else {
      const pad = Math.max(4, Math.min(this.viewBox.width, this.viewBox.height) * 0.012);
      const [minX, minY, maxX, maxY] = [target.bbox.minX - pad, target.bbox.minY - pad, target.bbox.maxX + pad, target.bbox.maxY + pad];
      const [gx0, gx1] = [Math.max(0, Math.floor(this.svgToGridX(minX))), Math.min(this.gridSize - 1, Math.ceil(this.svgToGridX(maxX)))];
      const [gy0, gy1] = [Math.max(0, Math.floor(this.svgToGridY(minY))), Math.min(this.gridSize - 1, Math.ceil(this.svgToGridY(maxY)))];

      for (let gy = gy0; gy <= gy1; gy += 1) {
        const sy = this.viewBox.y + (gy + 0.5) * this.cellHeightSvg;
        if (sy < minY || sy > maxY) continue;
        const row = gy * this.gridSize;
        for (let gx = gx0; gx <= gx1; gx += 1) {
          const sx = this.viewBox.x + (gx + 0.5) * this.cellWidthSvg;
          if (sx < minX || sx > maxX) continue;
          const idx = row + gx;
          if (this.full.fillMask[idx] !== 0) { this.iso.fillMask[idx] = 1; this.iso.regionId[idx] = targetIndex; }
          if (this.full.edgeMask[idx] !== 0) { this.iso.edgeMask[idx] = 1; this.iso.fillMask[idx] = 1; this.iso.regionId[idx] = targetIndex; }
          if (this.full.majorEdgeMask[idx] !== 0) this.iso.majorEdgeMask[idx] = 1;
        }
      }
    }
    this.finalizeDistances(this.iso);
    this.active = this.iso;
  }

  private sampleBilinear(grid: Float32Array, gxFloat: number, gyFloat: number): number {
    const maxIdx = this.gridSize - 1;
    const direct = grid[Math.min(maxIdx, Math.max(0, Math.floor(gyFloat))) * this.gridSize + Math.min(maxIdx, Math.max(0, Math.floor(gxFloat)))] ?? INF_DIST;
    if (direct === 0 || !Number.isFinite(direct)) return direct;
    const [fx, fy] = [Math.min(maxIdx, Math.max(0, gxFloat - 0.5)), Math.min(maxIdx, Math.max(0, gyFloat - 0.5))];
    const [x0, y0] = [Math.floor(fx), Math.floor(fy)];
    const [x1, y1] = [Math.min(maxIdx, x0 + 1), Math.min(maxIdx, y0 + 1)];
    const [tx, ty] = [fx - x0, fy - y0];
    const [d00, d10, d01, d11] = [
      grid[y0 * this.gridSize + x0] ?? INF_DIST, grid[y0 * this.gridSize + x1] ?? INF_DIST,
      grid[y1 * this.gridSize + x0] ?? INF_DIST, grid[y1 * this.gridSize + x1] ?? INF_DIST,
    ];
    return [d00, d10, d01, d11].every(Number.isFinite)
      ? (d00 * (1 - tx) + d10 * tx) * (1 - ty) + (d01 * (1 - tx) + d11 * tx) * ty
      : direct;
  }

  query(point: SvgPoint): TactileFieldSample {
    if (!this.active.hasInk || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
      return { insideDrawing: false, inkDistanceSvg: INF_DIST, majorEdgeDistSvg: INF_DIST, regionIndex: -1, nearestInkRegionIndex: -1, hasInk: this.active.hasInk };
    }
    const [gxF, gyF] = [this.svgToGridX(point.x), this.svgToGridY(point.y)];
    const oob = gxF < 0 || gxF >= this.gridSize || gyF < 0 || gyF >= this.gridSize;
    const maxIdx = this.gridSize - 1;
    const idx = Math.min(maxIdx, Math.max(0, Math.floor(gyF))) * this.gridSize + Math.min(maxIdx, Math.max(0, Math.floor(gxF)));
    const outDx = point.x < this.viewBox.x ? this.viewBox.x - point.x : point.x > this.viewBox.x + this.viewBox.width ? point.x - (this.viewBox.x + this.viewBox.width) : 0;
    const outDy = point.y < this.viewBox.y ? this.viewBox.y - point.y : point.y > this.viewBox.y + this.viewBox.height ? point.y - (this.viewBox.y + this.viewBox.height) : 0;
    const outExtra = oob ? Math.hypot(outDx, outDy) : 0;
    return {
      insideDrawing: !oob && (this.active.fillMask[idx] ?? 0) !== 0,
      inkDistanceSvg: this.sampleBilinear(this.active.edgeDist, gxF, gyF) + outExtra,
      majorEdgeDistSvg: this.sampleBilinear(this.active.majorEdgeDist, gxF, gyF) + outExtra,
      regionIndex: oob ? -1 : (this.active.regionId[idx] ?? -1),
      nearestInkRegionIndex: this.active.nearestInkRegion[idx] ?? -1,
      hasInk: this.active.hasInk,
    };
  }
}

export const buildTactileField = (input: TactileFieldBuildInput): TactileField => new TactileField(input);
