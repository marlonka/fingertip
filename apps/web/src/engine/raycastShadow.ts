import { F13_BRAND_SEED, type SvgPoint, type SvgViewBox } from '@fingertip/shared';

export interface RaycastSegment {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly regionId?: string;
}

export interface RaycastShadowOptions {
  readonly radius?: number;
  readonly rayCount?: number;
  readonly ambientAlpha?: number;
  readonly accentColor?: string;
}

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
]);

const GEOMETRY_SELECTOR = 'path, line, rect, circle, ellipse, polygon, polyline';
const DEFAULT_MAX_SEGMENTS = 480;
const EPSILON = 1e-7;
const RAY_ANGLE_EPSILON = 0.00018;

interface Matrix2D {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
  readonly e: number;
  readonly f: number;
}

const IDENTITY_MATRIX: Matrix2D = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

function applyMatrix(m: Matrix2D, x: number, y: number): SvgPoint {
  return {
    x: m.a * x + m.c * y + m.e,
    y: m.b * x + m.d * y + m.f,
  };
}

function getElementToRootMatrix(el: SVGGraphicsElement, svgEl: SVGSVGElement): Matrix2D {
  try {
    const rootCtm = svgEl.getCTM();
    const elCtm = el.getCTM();
    if (rootCtm && elCtm) {
      const rel = rootCtm.inverse().multiply(elCtm);
      if (
        Number.isFinite(rel.a) &&
        Number.isFinite(rel.b) &&
        Number.isFinite(rel.c) &&
        Number.isFinite(rel.d) &&
        Number.isFinite(rel.e) &&
        Number.isFinite(rel.f)
      ) {
        return { a: rel.a, b: rel.b, c: rel.c, d: rel.d, e: rel.e, f: rel.f };
      }
    }
  } catch {
    // Non-invertible or detached SVG CTM falls back to identity coordinates.
  }
  return IDENTITY_MATRIX;
}

function isHiddenOrNonRendered(el: Element, root: SVGSVGElement): boolean {
  let current: Element | null = el;
  while (current && current !== root) {
    const tag = current.tagName.toLowerCase();
    if (NON_RENDERED_TAGS.has(tag)) {
      return true;
    }
    const displayAttr = current.getAttribute('display');
    if (displayAttr !== null && displayAttr.trim().toLowerCase() === 'none') {
      return true;
    }
    const visibilityAttr = current.getAttribute('visibility');
    if (visibilityAttr !== null && visibilityAttr.trim().toLowerCase() === 'hidden') {
      return true;
    }
    if (current.getAttribute('data-non-rendered') === 'true') {
      return true;
    }
    current = current.parentElement;
  }
  return false;
}

function resolveRegionId(el: Element, root: SVGSVGElement): string | undefined {
  let current: Element | null = el;
  while (current && current !== root) {
    const regionAttr = current.getAttribute('data-region-id');
    if (regionAttr && regionAttr.trim().length > 0) {
      return regionAttr.trim();
    }
    const idAttr = current.getAttribute('id');
    if (idAttr && idAttr.trim().length > 0) {
      return idAttr.trim();
    }
    current = current.parentElement;
  }
  return undefined;
}

function parseNumericAttr(el: Element, name: string, fallback = 0): number {
  const raw = el.getAttribute(name);
  if (raw === null) {
    return fallback;
  }
  const value = Number.parseFloat(raw);
  return Number.isFinite(value) ? value : fallback;
}

function isDigitCode(code: number): boolean {
  return code >= 48 && code <= 57;
}

function scanNumericValues(raw: string): number[] {
  const out: number[] = [];
  let i = 0;
  const len = raw.length;

  while (i < len) {
    const ch = raw.charCodeAt(i);
    const isStart =
      isDigitCode(ch) ||
      ch === 45 || // '-'
      ch === 43 || // '+'
      ch === 46; // '.'
    if (!isStart) {
      i += 1;
      continue;
    }

    const start = i;
    if (ch === 45 || ch === 43) {
      i += 1;
    }
    let hasDigits = false;
    while (i < len && isDigitCode(raw.charCodeAt(i))) {
      hasDigits = true;
      i += 1;
    }
    if (i < len && raw.charCodeAt(i) === 46) {
      i += 1;
      while (i < len && isDigitCode(raw.charCodeAt(i))) {
        hasDigits = true;
        i += 1;
      }
    }
    if (!hasDigits) {
      if (i === start) {
        i += 1;
      }
      continue;
    }
    if (i < len && (raw.charCodeAt(i) === 101 || raw.charCodeAt(i) === 69)) {
      const expStart = i;
      i += 1;
      if (i < len && (raw.charCodeAt(i) === 43 || raw.charCodeAt(i) === 45)) {
        i += 1;
      }
      let expDigits = false;
      while (i < len && isDigitCode(raw.charCodeAt(i))) {
        expDigits = true;
        i += 1;
      }
      if (!expDigits) {
        i = expStart;
      }
    }

    const value = Number.parseFloat(raw.slice(start, i));
    if (Number.isFinite(value)) {
      out.push(value);
    }
  }

  return out;
}

function parsePointsList(raw: string | null): SvgPoint[] {
  if (!raw) {
    return [];
  }
  const nums = scanNumericValues(raw);
  if (nums.length < 2) {
    return [];
  }
  const pts: SvgPoint[] = [];
  for (let i = 0; i + 1 < nums.length; i += 2) {
    const x = nums[i];
    const y = nums[i + 1];
    if (x !== undefined && y !== undefined) {
      pts.push({ x, y });
    }
  }
  return pts;
}

function readViewBox(svgEl: SVGSVGElement): SvgViewBox {
  const vb = svgEl.viewBox?.baseVal;
  if (vb && vb.width > 0 && vb.height > 0) {
    return { x: vb.x, y: vb.y, width: vb.width, height: vb.height };
  }
  const attr = svgEl.getAttribute('viewBox');
  if (attr) {
    const nums = attr
      .trim()
      .split(/[\s,]+/)
      .map((part) => Number.parseFloat(part));
    if (
      nums.length === 4 &&
      nums.every((n) => Number.isFinite(n)) &&
      (nums[2] ?? 0) > 0 &&
      (nums[3] ?? 0) > 0
    ) {
      return {
        x: nums[0] ?? 0,
        y: nums[1] ?? 0,
        width: nums[2] ?? 1000,
        height: nums[3] ?? 1000,
      };
    }
  }
  return { x: 0, y: 0, width: 1000, height: 1000 };
}

function pushPolylineSegments(
  out: RaycastSegment[],
  pts: readonly SvgPoint[],
  closed: boolean,
  matrix: Matrix2D,
  regionId: string | undefined
): void {
  if (pts.length < 2) {
    return;
  }
  const count = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < count; i += 1) {
    const aRaw = pts[i];
    const bRaw = pts[(i + 1) % pts.length];
    if (!aRaw || !bRaw) {
      continue;
    }
    const a = applyMatrix(matrix, aRaw.x, aRaw.y);
    const b = applyMatrix(matrix, bRaw.x, bRaw.y);
    if (Math.hypot(b.x - a.x, b.y - a.y) >= 0.25) {
      out.push(
        regionId !== undefined
          ? { x1: a.x, y1: a.y, x2: b.x, y2: b.y, regionId }
          : { x1: a.x, y1: a.y, x2: b.x, y2: b.y }
      );
    }
  }
}

function samplePathElement(
  pathEl: SVGPathElement,
  matrix: Matrix2D,
  regionId: string | undefined,
  out: RaycastSegment[]
): void {
  if (typeof pathEl.getTotalLength === 'function' && typeof pathEl.getPointAtLength === 'function') {
    try {
      const totalLength = pathEl.getTotalLength();
      if (Number.isFinite(totalLength) && totalLength > 0.5) {
        const steps = Math.max(6, Math.min(28, Math.ceil(totalLength / 32)));
        const pts: SvgPoint[] = [];
        for (let i = 0; i <= steps; i += 1) {
          const pt = pathEl.getPointAtLength((i / steps) * totalLength);
          pts.push({ x: pt.x, y: pt.y });
        }
        pushPolylineSegments(out, pts, false, matrix, regionId);
        return;
      }
    } catch {
      // Fall through to attribute polyline extraction.
    }
  }

  const dAttr = pathEl.getAttribute('d');
  if (!dAttr) {
    return;
  }
  const fallbackPts = parsePointsList(dAttr);
  if (fallbackPts.length >= 2) {
    const isClosed = /[zZ]\s*$/.test(dAttr);
    pushPolylineSegments(out, fallbackPts, isClosed, matrix, regionId);
  }
}

export function extractRaycastSegmentsFromSvg(
  svgEl: SVGSVGElement,
  maxSegments = DEFAULT_MAX_SEGMENTS
): RaycastSegment[] {
  const limit = Math.max(8, Math.floor(maxSegments));
  const vb = readViewBox(svgEl);
  const viewBoxArea = Math.max(1, vb.width * vb.height);
  const collected: RaycastSegment[] = [];
  const elements = svgEl.querySelectorAll(GEOMETRY_SELECTOR);

  for (const el of elements) {
    if (isHiddenOrNonRendered(el, svgEl)) {
      continue;
    }

    const tag = el.tagName.toLowerCase();
    const graphicsEl = el as SVGGraphicsElement;
    const matrix = getElementToRootMatrix(graphicsEl, svgEl);
    const regionId = resolveRegionId(el, svgEl);

    if (tag === 'line') {
      const x1 = parseNumericAttr(el, 'x1');
      const y1 = parseNumericAttr(el, 'y1');
      const x2 = parseNumericAttr(el, 'x2');
      const y2 = parseNumericAttr(el, 'y2');
      pushPolylineSegments(
        collected,
        [
          { x: x1, y: y1 },
          { x: x2, y: y2 },
        ],
        false,
        matrix,
        regionId
      );
      continue;
    }

    if (tag === 'rect') {
      const x = parseNumericAttr(el, 'x');
      const y = parseNumericAttr(el, 'y');
      const w = parseNumericAttr(el, 'width');
      const h = parseNumericAttr(el, 'height');
      if (w <= 0 || h <= 0) {
        continue;
      }
      // Skip full-bleed background plates so canvas backdrops do not cast false interior shadows.
      if ((w * h) / viewBoxArea > 0.9) {
        continue;
      }
      pushPolylineSegments(
        collected,
        [
          { x, y },
          { x: x + w, y },
          { x: x + w, y: y + h },
          { x, y: y + h },
        ],
        true,
        matrix,
        regionId
      );
      continue;
    }

    if (tag === 'circle' || tag === 'ellipse') {
      const cx = parseNumericAttr(el, 'cx');
      const cy = parseNumericAttr(el, 'cy');
      const rx = tag === 'circle' ? parseNumericAttr(el, 'r') : parseNumericAttr(el, 'rx');
      const ry = tag === 'circle' ? rx : parseNumericAttr(el, 'ry');
      if (rx <= 0 || ry <= 0) {
        continue;
      }
      const steps = 16;
      const ring: SvgPoint[] = [];
      for (let i = 0; i < steps; i += 1) {
        const angle = (i / steps) * Math.PI * 2;
        ring.push({ x: cx + Math.cos(angle) * rx, y: cy + Math.sin(angle) * ry });
      }
      pushPolylineSegments(collected, ring, true, matrix, regionId);
      continue;
    }

    if (tag === 'polygon' || tag === 'polyline') {
      const pts = parsePointsList(el.getAttribute('points'));
      pushPolylineSegments(collected, pts, tag === 'polygon', matrix, regionId);
      continue;
    }

    if (tag === 'path') {
      samplePathElement(el as SVGPathElement, matrix, regionId, collected);
    }
  }

  if (collected.length <= limit) {
    return collected;
  }

  // Deterministic strided downsampling preserves spatial distribution within the frame budget.
  const sampled: RaycastSegment[] = [];
  const stride = collected.length / limit;
  for (let i = 0; i < limit; i += 1) {
    const seg = collected[Math.floor(i * stride)];
    if (seg) {
      sampled.push(seg);
    }
  }
  return sampled;
}

function intersectRaySegment(
  ox: number,
  oy: number,
  dx: number,
  dy: number,
  seg: RaycastSegment
): number {
  const sx = seg.x2 - seg.x1;
  const sy = seg.y2 - seg.y1;
  const denom = dx * sy - dy * sx;
  if (Math.abs(denom) < EPSILON) {
    return Number.POSITIVE_INFINITY;
  }
  const qpx = seg.x1 - ox;
  const qpy = seg.y1 - oy;
  const t = (qpx * sy - qpy * sx) / denom;
  if (t < 0) {
    return Number.POSITIVE_INFINITY;
  }
  const u = (qpx * dy - qpy * dx) / denom;
  if (u < -1e-5 || u > 1 + 1e-5) {
    return Number.POSITIVE_INFINITY;
  }
  return t;
}

function computeVisibilityPolygonInternal(
  origin: SvgPoint,
  segments: readonly RaycastSegment[],
  bounds: SvgViewBox,
  radius: number,
  baselineRayCount: number
): SvgPoint[] {
  const safeRadius = Math.max(1, radius);
  const minX = bounds.x;
  const minY = bounds.y;
  const maxX = bounds.x + bounds.width;
  const maxY = bounds.y + bounds.height;

  const boundaryWalls: RaycastSegment[] = [
    { x1: minX, y1: minY, x2: maxX, y2: minY },
    { x1: maxX, y1: minY, x2: maxX, y2: maxY },
    { x1: maxX, y1: maxY, x2: minX, y2: maxY },
    { x1: minX, y1: maxY, x2: minX, y2: minY },
  ];

  // Cull segments outside the active illumination bounding box.
  const cullMinX = origin.x - safeRadius;
  const cullMaxX = origin.x + safeRadius;
  const cullMinY = origin.y - safeRadius;
  const cullMaxY = origin.y + safeRadius;

  const nearby: RaycastSegment[] = [];
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    if (!seg) {
      continue;
    }
    const segMaxX = seg.x1 > seg.x2 ? seg.x1 : seg.x2;
    const segMinX = seg.x1 < seg.x2 ? seg.x1 : seg.x2;
    const segMaxY = seg.y1 > seg.y2 ? seg.y1 : seg.y2;
    const segMinY = seg.y1 < seg.y2 ? seg.y1 : seg.y2;
    if (segMaxX < cullMinX || segMinX > cullMaxX || segMaxY < cullMinY || segMinY > cullMaxY) {
      continue;
    }
    nearby.push(seg);
  }

  // Cap active occluders per frame to guarantee <4ms total render time.
  const maxActiveOccluders = 200;
  const activeOccluders: RaycastSegment[] = [...boundaryWalls];
  if (nearby.length <= maxActiveOccluders) {
    for (let i = 0; i < nearby.length; i += 1) {
      const seg = nearby[i];
      if (seg) {
        activeOccluders.push(seg);
      }
    }
  } else {
    const stride = nearby.length / maxActiveOccluders;
    for (let i = 0; i < maxActiveOccluders; i += 1) {
      const seg = nearby[Math.floor(i * stride)];
      if (seg) {
        activeOccluders.push(seg);
      }
    }
  }

  const angles: number[] = [];
  const ringRays = Math.max(24, Math.min(180, Math.floor(baselineRayCount)));
  for (let i = 0; i < ringRays; i += 1) {
    angles.push(-Math.PI + (i / ringRays) * Math.PI * 2);
  }

  // Cast corner-grazing rays at nearby segment endpoints for crisp architectural shadow fans.
  const endpointBudget = 90;
  const step = nearby.length > endpointBudget ? nearby.length / endpointBudget : 1;
  const count = Math.min(nearby.length, endpointBudget);
  for (let i = 0; i < count; i += 1) {
    const seg = nearby[Math.floor(i * step)];
    if (!seg) {
      continue;
    }
    const a1 = Math.atan2(seg.y1 - origin.y, seg.x1 - origin.x);
    const a2 = Math.atan2(seg.y2 - origin.y, seg.x2 - origin.x);
    angles.push(a1 - RAY_ANGLE_EPSILON, a1, a1 + RAY_ANGLE_EPSILON);
    angles.push(a2 - RAY_ANGLE_EPSILON, a2, a2 + RAY_ANGLE_EPSILON);
  }

  angles.sort((a, b) => a - b);

  // Deduplicate near-identical ray directions.
  const uniqueAngles: number[] = [];
  let prevAngle = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < angles.length; i += 1) {
    const angle = angles[i];
    if (angle === undefined) {
      continue;
    }
    if (angle - prevAngle >= 0.00012) {
      uniqueAngles.push(angle);
      prevAngle = angle;
    }
  }

  const polygon: SvgPoint[] = [];
  for (let i = 0; i < uniqueAngles.length; i += 1) {
    const angle = uniqueAngles[i];
    if (angle === undefined) {
      continue;
    }
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    let minT = safeRadius;

    for (let j = 0; j < activeOccluders.length; j += 1) {
      const seg = activeOccluders[j];
      if (!seg) {
        continue;
      }
      const t = intersectRaySegment(origin.x, origin.y, dx, dy, seg);
      if (t < minT) {
        minT = t;
      }
    }

    polygon.push({
      x: origin.x + dx * minT,
      y: origin.y + dy * minT,
    });
  }

  return polygon;
}

export function computeVisibilityPolygon(
  origin: SvgPoint,
  segments: readonly RaycastSegment[],
  bounds: SvgViewBox,
  radius?: number
): SvgPoint[] {
  const defaultRadius = Math.hypot(bounds.width, bounds.height) * 0.45;
  const resolvedRadius = radius !== undefined && radius > 0 ? radius : defaultRadius;
  return computeVisibilityPolygonInternal(origin, segments, bounds, resolvedRadius, 48);
}

export function renderRaycastShadowCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  originNorm: SvgPoint | null,
  segments: readonly RaycastSegment[],
  viewBox: SvgViewBox,
  options?: RaycastShadowOptions
): void {
  ctx.clearRect(0, 0, width, height);

  if (
    originNorm === null ||
    width <= 0 ||
    height <= 0 ||
    viewBox.width <= 0 ||
    viewBox.height <= 0
  ) {
    return;
  }

  const normX = Math.min(1, Math.max(0, originNorm.x));
  const normY = Math.min(1, Math.max(0, originNorm.y));
  const originSvg: SvgPoint = {
    x: viewBox.x + normX * viewBox.width,
    y: viewBox.y + normY * viewBox.height,
  };

  // Match standard SVG preserveAspectRatio="xMidYMid meet" projection onto canvas pixels.
  const scale = Math.min(width / viewBox.width, height / viewBox.height);
  const drawnWidth = viewBox.width * scale;
  const drawnHeight = viewBox.height * scale;
  const offsetX = (width - drawnWidth) * 0.5;
  const offsetY = (height - drawnHeight) * 0.5;

  const toCanvasX = (svgX: number): number => offsetX + (svgX - viewBox.x) * scale;
  const toCanvasY = (svgY: number): number => offsetY + (svgY - viewBox.y) * scale;

  const maxDimSvg = Math.max(viewBox.width, viewBox.height);
  const rawRadius = options?.radius;
  const radiusSvg =
    rawRadius !== undefined && rawRadius > 0
      ? rawRadius <= 1.5
        ? rawRadius * maxDimSvg
        : rawRadius
      : maxDimSvg * 0.42;

  const rayCount = options?.rayCount ?? 56;
  const ambientAlpha = Math.min(0.75, Math.max(0.05, options?.ambientAlpha ?? 0.34));
  const accentColor = options?.accentColor ?? F13_BRAND_SEED.registerA.accent;

  const polygon = computeVisibilityPolygonInternal(
    originSvg,
    segments,
    viewBox,
    radiusSvg,
    rayCount
  );

  const originCanvasX = toCanvasX(originSvg.x);
  const originCanvasY = toCanvasY(originSvg.y);
  const radiusCanvas = Math.max(12, radiusSvg * scale);

  ctx.save();

  // 1. Lay down a calibrated architectural shadow veil over the sibling photo layer.
  ctx.fillStyle = `rgba(32, 35, 31, ${ambientAlpha.toFixed(3)})`;
  ctx.fillRect(0, 0, width, height);

  // 2. Carve the illuminated visibility fan around the active fingertip using destination-out.
  if (polygon.length >= 3) {
    ctx.save();
    ctx.beginPath();
    const firstPt = polygon[0];
    if (firstPt) {
      ctx.moveTo(toCanvasX(firstPt.x), toCanvasY(firstPt.y));
      for (let i = 1; i < polygon.length; i += 1) {
        const pt = polygon[i];
        if (pt) {
          ctx.lineTo(toCanvasX(pt.x), toCanvasY(pt.y));
        }
      }
      ctx.closePath();
    }

    ctx.globalCompositeOperation = 'destination-out';
    const cutoutGradient = ctx.createRadialGradient(
      originCanvasX,
      originCanvasY,
      radiusCanvas * 0.05,
      originCanvasX,
      originCanvasY,
      radiusCanvas
    );
    cutoutGradient.addColorStop(0, 'rgba(0, 0, 0, 1)');
    cutoutGradient.addColorStop(0.68, 'rgba(0, 0, 0, 0.92)');
    cutoutGradient.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = cutoutGradient;
    ctx.fill();
    ctx.restore();

    // 3. Subtle raking edge highlight clipped cleanly to the visibility polygon.
    ctx.save();
    ctx.beginPath();
    if (firstPt) {
      ctx.moveTo(toCanvasX(firstPt.x), toCanvasY(firstPt.y));
      for (let i = 1; i < polygon.length; i += 1) {
        const pt = polygon[i];
        if (pt) {
          ctx.lineTo(toCanvasX(pt.x), toCanvasY(pt.y));
        }
      }
      ctx.closePath();
    }
    ctx.clip();

    ctx.strokeStyle = accentColor;
    ctx.globalAlpha = 0.24;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < segments.length; i += 1) {
      const seg = segments[i];
      if (!seg) {
        continue;
      }
      const midX = (seg.x1 + seg.x2) * 0.5;
      const midY = (seg.y1 + seg.y2) * 0.5;
      if (Math.hypot(midX - originSvg.x, midY - originSvg.y) > radiusSvg * 1.05) {
        continue;
      }
      ctx.moveTo(toCanvasX(seg.x1), toCanvasY(seg.y1));
      ctx.lineTo(toCanvasX(seg.x2), toCanvasY(seg.y2));
    }
    ctx.stroke();
    ctx.restore();
  }

  // 4. F13 crisp 0px architectural focal marker at the active fingertip (no glow, no blur).
  const reticleArm = 10;
  ctx.strokeStyle = F13_BRAND_SEED.registerA.foreground;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(originCanvasX - reticleArm, originCanvasY);
  ctx.lineTo(originCanvasX - 4, originCanvasY);
  ctx.moveTo(originCanvasX + 4, originCanvasY);
  ctx.lineTo(originCanvasX + reticleArm, originCanvasY);
  ctx.moveTo(originCanvasX, originCanvasY - reticleArm);
  ctx.lineTo(originCanvasX, originCanvasY - 4);
  ctx.moveTo(originCanvasX, originCanvasY + 4);
  ctx.lineTo(originCanvasX, originCanvasY + reticleArm);
  ctx.stroke();

  const handleSize = 6;
  ctx.fillStyle = accentColor;
  ctx.fillRect(
    originCanvasX - handleSize * 0.5,
    originCanvasY - handleSize * 0.5,
    handleSize,
    handleSize
  );
  ctx.strokeStyle = F13_BRAND_SEED.registerA.foreground;
  ctx.lineWidth = 1;
  ctx.strokeRect(
    originCanvasX - handleSize * 0.5,
    originCanvasY - handleSize * 0.5,
    handleSize,
    handleSize
  );

  ctx.restore();
}
