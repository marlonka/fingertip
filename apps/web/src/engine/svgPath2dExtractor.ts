import RBush from 'rbush';
import type { SemanticRegion, SvgBBox, SvgPoint, SvgViewBox } from '@fingertip/shared';
import type { TactileEdgeTier } from './nativeHapticsTypes';
import {
  buildPathIdToRegionMap,
  isSvgElementNonRendered,
  resolveSvgElementRegionId,
} from './svgDomUtils';

export type { TactileEdgeTier } from './nativeHapticsTypes';

export interface SvgPath2dPrimitive {
  readonly path: Path2D;
  readonly regionId: string | null;
  readonly anchors: Array<{ x: number; y: number }>;
  readonly isClosed: boolean;
  readonly edgeTier: TactileEdgeTier;
}

export interface ExtractSvgPath2dOptions {
  readonly maxPrimitives?: number;
  readonly maxAnchorsPerPrimitive?: number;
}

export interface TactileEdgeContour {
  readonly id: string;
  readonly edgeTier: TactileEdgeTier;
  readonly regionId: string | null;
  readonly points: readonly SvgPoint[];
  readonly subpaths: readonly (readonly SvgPoint[])[];
  readonly isClosed: boolean;
  readonly totalLength: number;
  readonly strokeWidth: number;
  readonly bbox: SvgBBox;
  readonly element: Element | null;
}

export interface TactileEdgeHit {
  readonly edgeTier: TactileEdgeTier | null;
  readonly onOuterEdge: boolean;
  readonly onInnerEdge: boolean;
  readonly crossedOuter: boolean;
  readonly crossedInner: boolean;
  readonly distanceSvg: number;
  readonly outerDistanceSvg: number;
  readonly innerDistanceSvg: number;
  readonly contourId: string | null;
  readonly regionId: string | null;
  readonly contourPoints: readonly SvgPoint[] | null;
  readonly isDetailContour?: boolean;
}

export interface TactileEdgeHitTestOptions {
  readonly includeDetailContours?: boolean;
  readonly detailCorridorSvg?: number;
}

export interface ExtractedTactileEdges {
  readonly viewBox: SvgViewBox;
  readonly outerContours: readonly TactileEdgeContour[];
  readonly innerContours: readonly TactileEdgeContour[];
  readonly detailContours: readonly TactileEdgeContour[];
  readonly allKeptContours: readonly TactileEdgeContour[];
  readonly discardedElements: readonly Element[];
}

interface IndexedEdgeSegment {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly ax: number;
  readonly ay: number;
  readonly bx: number;
  readonly by: number;
  readonly edgeTier: TactileEdgeTier;
  readonly contourId: string;
  readonly regionId: string | null;
  readonly contourPoints: readonly SvgPoint[];
}

interface CandidateContour {
  readonly id: string;
  readonly element: Element;
  readonly tag: string;
  readonly regionId: string | null;
  readonly subpaths: SvgPoint[][];
  readonly flatPoints: SvgPoint[];
  readonly isClosed: boolean;
  readonly isStraightOpenSegment: boolean;
  readonly totalLength: number;
  readonly strokeWidth: number;
  readonly hasDarkStroke: boolean;
  readonly hasVisibleFill: boolean;
  readonly bbox: SvgBBox;
  readonly bboxArea: number;
  readonly explicitOuter: boolean;
  readonly explicitInner: boolean;
  readonly sourceOrder: number;
}

interface AffineMatrix2D {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
  readonly e: number;
  readonly f: number;
}

const GEOMETRY_SELECTOR = 'path, line, rect, circle, ellipse, polygon, polyline';
const CLOSED_PATH_END_REGEX = /[zZ]\s*$/;
const IGNORED_ID_CLASS_REGEX =
  /(?:^|[_-\s])(legend|callout|leader|annotation|watermark|canvas[_-]?bg|background|backdrop|grid|tick)(?:$|[_-\s])/i;
const EXPLICIT_OUTER_REGEX =
  /(?:outer|silhouette|body[_-]?outline|primary[_-]?contour|frame[_-]?outer)/i;
const EXPLICIT_INNER_REGEX = /(?:inner|interior|septum|divider|detail|valve|soundhole|bridge)/i;
const WHITE_COLORS = new Set(['#fff', '#ffffff', 'white', 'rgb(255,255,255)']);

// Full-drawing 2-tier tactile contour classification (bold outer walls + crisp inner & fine detail contours)
const MIN_LENGTH_DIAG_FRACTION = 0.04;
const MIN_DETAIL_LENGTH_DIAG_FRACTION = 0.003;
const MAX_OUTER_CONTOURS = 4;
const MAX_EXPLICIT_OUTER_CONTOURS = 20;
const MAX_INNER_CONTOURS = 64;
const MAX_DETAIL_CONTOURS = 256;
const MAX_SCAN_ELEMENTS = 1_000;
const MAX_PATH_COMMANDS = 4_000;
const MAX_SAMPLED_POINTS_PER_ELEMENT = 128;

const IDENTITY_MATRIX: AffineMatrix2D = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

function parseViewBoxFromRoot(root: Element, fallback?: SvgViewBox): SvgViewBox {
  const svgEl = root as Partial<SVGSVGElement>;
  const animVal = svgEl.viewBox?.baseVal;
  if (
    animVal &&
    Number.isFinite(animVal.width) &&
    Number.isFinite(animVal.height) &&
    animVal.width > 0 &&
    animVal.height > 0
  ) {
    return {
      x: animVal.x,
      y: animVal.y,
      width: animVal.width,
      height: animVal.height,
    };
  }
  const attr = root.getAttribute('viewBox');
  if (attr) {
    const parts = attr
      .trim()
      .split(/[\s,]+/)
      .map(Number);
    const x = parts[0];
    const y = parts[1];
    const w = parts[2];
    const h = parts[3];
    if (
      x !== undefined &&
      y !== undefined &&
      w !== undefined &&
      h !== undefined &&
      [x, y, w, h].every(Number.isFinite) &&
      w > 0 &&
      h > 0
    ) {
      return { x, y, width: w, height: h };
    }
  }
  if (
    fallback &&
    Number.isFinite(fallback.width) &&
    Number.isFinite(fallback.height) &&
    fallback.width > 0 &&
    fallback.height > 0
  ) {
    return { ...fallback };
  }
  const wAttr = Number.parseFloat(root.getAttribute('width') ?? '');
  const hAttr = Number.parseFloat(root.getAttribute('height') ?? '');
  if (Number.isFinite(wAttr) && Number.isFinite(hAttr) && wAttr > 0 && hAttr > 0) {
    return { x: 0, y: 0, width: wAttr, height: hAttr };
  }
  return { x: 0, y: 0, width: 800, height: 800 };
}

function getInheritedAttr(el: Element, attrName: string, root: Element): string | null {
  let current: Element | null = el;
  while (current) {
    const raw = current.getAttribute(attrName);
    if (raw !== null && raw.trim().length > 0) {
      return raw.trim();
    }
    if (current === root) {
      break;
    }
    current = current.parentElement;
  }
  return null;
}

function normalizeColor(raw: string | null): string {
  return raw ? raw.trim().toLowerCase().replace(/\s+/g, '') : '';
}

function isWhiteOrNoneColor(raw: string | null): boolean {
  const norm = normalizeColor(raw);
  return norm.length === 0 || norm === 'none' || norm === 'transparent' || WHITE_COLORS.has(norm);
}

function isExplicitWhiteColor(raw: string | null): boolean {
  const norm = normalizeColor(raw);
  return WHITE_COLORS.has(norm);
}

function getEffectiveOpacity(el: Element, root: Element): number {
  let opacity = 1;
  let current: Element | null = el;
  while (current) {
    const raw = current.getAttribute('opacity');
    if (raw !== null) {
      const parsed = Number.parseFloat(raw);
      if (Number.isFinite(parsed)) {
        opacity *= Math.min(1, Math.max(0, parsed));
      }
    }
    if (current === root) {
      break;
    }
    current = current.parentElement;
  }
  return opacity;
}

function getElementIdClassChain(el: Element, root: Element): string {
  const parts: string[] = [];
  let current: Element | null = el;
  let hops = 0;
  while (current && hops < 4) {
    const id = current.getAttribute('id');
    const cls = current.getAttribute('class');
    const role = current.getAttribute('data-role');
    if (id) parts.push(id);
    if (cls) parts.push(cls);
    if (role) parts.push(role);
    if (current === root) {
      break;
    }
    current = current.parentElement;
    hops += 1;
  }
  return parts.join(' ');
}

function extractLinearNumbers(raw: string, maxNumbers = 256): number[] {
  const out: number[] = [];
  const len = Math.min(raw.length, 16_384);
  let i = 0;

  while (i < len && out.length < maxNumbers) {
    const ch = raw.charCodeAt(i);
    const isStart = (ch >= 48 && ch <= 57) || ch === 45 || ch === 43 || ch === 46;
    if (!isStart) {
      i += 1;
      continue;
    }

    const start = i;
    i += 1;
    let seenDot = ch === 46;
    let seenExp = false;

    while (i < len) {
      const c = raw.charCodeAt(i);
      if (c >= 48 && c <= 57) {
        i += 1;
      } else if (c === 46 && !seenDot && !seenExp) {
        seenDot = true;
        i += 1;
      } else if ((c === 101 || c === 69) && !seenExp) {
        seenExp = true;
        i += 1;
        if (i < len) {
          const next = raw.charCodeAt(i);
          if (next === 43 || next === 45) {
            i += 1;
          }
        }
      } else {
        break;
      }
    }

    const num = Number(raw.slice(start, i));
    if (Number.isFinite(num)) {
      out.push(num);
    }
  }

  return out;
}

function parseNumberPairs(raw: string, maxNumbers = 512): SvgPoint[] {
  const values = extractLinearNumbers(raw, maxNumbers);
  const pts: SvgPoint[] = [];
  for (let i = 0; i + 1 < values.length; i += 2) {
    const x = values[i];
    const y = values[i + 1];
    if (x !== undefined && y !== undefined) {
      pts.push({ x, y });
    }
  }
  return pts;
}

function sampleAnchors(pts: ReadonlyArray<SvgPoint>, maxAnchors: number): SvgPoint[] {
  if (pts.length <= maxAnchors) {
    return pts.map((pt) => ({ x: pt.x, y: pt.y }));
  }
  const step = Math.max(1, Math.floor(pts.length / maxAnchors));
  const sampled: SvgPoint[] = [];
  for (let i = 0; i < pts.length && sampled.length < maxAnchors; i += step) {
    const pt = pts[i];
    if (pt) {
      sampled.push({ x: pt.x, y: pt.y });
    }
  }
  return sampled;
}

function multiplyMatrix(m1: AffineMatrix2D, m2: AffineMatrix2D): AffineMatrix2D {
  return {
    a: m1.a * m2.a + m1.c * m2.b,
    b: m1.b * m2.a + m1.d * m2.b,
    c: m1.a * m2.c + m1.c * m2.d,
    d: m1.b * m2.c + m1.d * m2.d,
    e: m1.a * m2.e + m1.c * m2.f + m1.e,
    f: m1.b * m2.e + m1.d * m2.f + m1.f,
  };
}

function parseSingleTransform(raw: string): AffineMatrix2D {
  let acc = IDENTITY_MATRIX;
  const regex = /(translate|scale|rotate|matrix)\s*\(([^)]+)\)/gi;
  let match: RegExpExecArray | null = regex.exec(raw);
  while (match !== null) {
    const fn = (match[1] ?? '').toLowerCase();
    const nums = extractLinearNumbers(match[2] ?? '', 6);
    let next: AffineMatrix2D = IDENTITY_MATRIX;
    if (fn === 'translate' && nums.length >= 1) {
      next = { a: 1, b: 0, c: 0, d: 1, e: nums[0] ?? 0, f: nums[1] ?? 0 };
    } else if (fn === 'scale' && nums.length >= 1) {
      const sx = nums[0] ?? 1;
      const sy = nums[1] ?? sx;
      next = { a: sx, b: 0, c: 0, d: sy, e: 0, f: 0 };
    } else if (fn === 'rotate' && nums.length >= 1) {
      const rad = ((nums[0] ?? 0) * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const cx = nums[1] ?? 0;
      const cy = nums[2] ?? 0;
      if (cx !== 0 || cy !== 0) {
        next = multiplyMatrix(
          { a: 1, b: 0, c: 0, d: 1, e: cx, f: cy },
          multiplyMatrix(
            { a: cos, b: sin, c: -sin, d: cos, e: 0, f: 0 },
            { a: 1, b: 0, c: 0, d: 1, e: -cx, f: -cy }
          )
        );
      } else {
        next = { a: cos, b: sin, c: -sin, d: cos, e: 0, f: 0 };
      }
    } else if (fn === 'matrix' && nums.length >= 6) {
      next = {
        a: nums[0] ?? 1,
        b: nums[1] ?? 0,
        c: nums[2] ?? 0,
        d: nums[3] ?? 1,
        e: nums[4] ?? 0,
        f: nums[5] ?? 0,
      };
    }
    acc = multiplyMatrix(acc, next);
    match = regex.exec(raw);
  }
  return acc;
}

function resolveRelativeMatrix(el: Element, root: Element): AffineMatrix2D {
  try {
    const rootGraphic = root as Partial<SVGGraphicsElement>;
    const elGraphic = el as Partial<SVGGraphicsElement>;
    if (typeof rootGraphic.getCTM === 'function' && typeof elGraphic.getCTM === 'function') {
      const rootCtm = rootGraphic.getCTM();
      const elCtm = elGraphic.getCTM();
      if (rootCtm && elCtm) {
        const rel = rootCtm.inverse().multiply(elCtm);
        if (
          [rel.a, rel.b, rel.c, rel.d, rel.e, rel.f].every(Number.isFinite) &&
          (Math.abs(rel.a - 1) > 1e-4 ||
            Math.abs(rel.b) > 1e-4 ||
            Math.abs(rel.c) > 1e-4 ||
            Math.abs(rel.d - 1) > 1e-4 ||
            Math.abs(rel.e) > 1e-4 ||
            Math.abs(rel.f) > 1e-4)
        ) {
          return { a: rel.a, b: rel.b, c: rel.c, d: rel.d, e: rel.e, f: rel.f };
        }
        return IDENTITY_MATRIX;
      }
    }
  } catch {
    // Fall back to attribute-based transform parsing.
  }

  const chain: Element[] = [];
  let current: Element | null = el;
  while (current && current !== root) {
    chain.push(current);
    current = current.parentElement;
  }
  let acc = IDENTITY_MATRIX;
  for (let i = chain.length - 1; i >= 0; i -= 1) {
    const node = chain[i];
    const tf = node?.getAttribute('transform');
    if (tf && tf.trim().length > 0) {
      acc = multiplyMatrix(acc, parseSingleTransform(tf));
    }
  }
  return acc;
}

function isIdentityMatrix(m: AffineMatrix2D): boolean {
  return (
    Math.abs(m.a - 1) < 1e-4 &&
    Math.abs(m.b) < 1e-4 &&
    Math.abs(m.c) < 1e-4 &&
    Math.abs(m.d - 1) < 1e-4 &&
    Math.abs(m.e) < 1e-4 &&
    Math.abs(m.f) < 1e-4
  );
}

function applyMatrixToSubpaths(subpaths: SvgPoint[][], m: AffineMatrix2D): SvgPoint[][] {
  if (isIdentityMatrix(m)) {
    return subpaths;
  }
  return subpaths.map((pts) =>
    pts.map((pt) => ({
      x: m.a * pt.x + m.c * pt.y + m.e,
      y: m.b * pt.x + m.d * pt.y + m.f,
    }))
  );
}

function sampleArcPoints(
  x1: number,
  y1: number,
  rxIn: number,
  ryIn: number,
  phiDeg: number,
  largeArcFlag: number,
  sweepFlag: number,
  x2: number,
  y2: number,
  steps = 12
): SvgPoint[] {
  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  if (rx < 1e-6 || ry < 1e-6 || (Math.abs(x1 - x2) < 1e-6 && Math.abs(y1 - y2) < 1e-6)) {
    return [{ x: x2, y: y2 }];
  }

  const phi = (phiDeg * Math.PI) / 180;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);
  const dx2 = (x1 - x2) / 2;
  const dy2 = (y1 - y2) / 2;
  const x1p = cosPhi * dx2 + sinPhi * dy2;
  const y1p = -sinPhi * dx2 + cosPhi * dy2;

  const rxSq = rx * rx;
  const rySq = ry * ry;
  const x1pSq = x1p * x1p;
  const y1pSq = y1p * y1p;
  const lambda = x1pSq / rxSq + y1pSq / rySq;
  if (lambda > 1) {
    const scale = Math.sqrt(lambda);
    rx *= scale;
    ry *= scale;
  }

  const rx2 = rx * rx;
  const ry2 = ry * ry;
  const num = Math.max(0, rx2 * ry2 - rx2 * y1pSq - ry2 * x1pSq);
  const den = Math.max(1e-9, rx2 * y1pSq + ry2 * x1pSq);
  const sign = largeArcFlag === sweepFlag ? -1 : 1;
  const coef = sign * Math.sqrt(num / den);
  const cxp = (coef * (rx * y1p)) / ry;
  const cyp = (coef * -(ry * x1p)) / rx;

  const cx = cosPhi * cxp - sinPhi * cyp + (x1 + x2) / 2;
  const cy = sinPhi * cxp + cosPhi * cyp + (y1 + y2) / 2;

  const angleBetween = (ux: number, uy: number, vx: number, vy: number): number => {
    const dot = ux * vx + uy * vy;
    const mag = Math.max(1e-9, Math.hypot(ux, uy) * Math.hypot(vx, vy));
    const clamped = Math.min(1, Math.max(-1, dot / mag));
    const ang = Math.acos(clamped);
    return ux * vy - uy * vx < 0 ? -ang : ang;
  };

  const ux = (x1p - cxp) / rx;
  const uy = (y1p - cyp) / ry;
  const vx = (-x1p - cxp) / rx;
  const vy = (-y1p - cyp) / ry;
  const theta1 = angleBetween(1, 0, ux, uy);
  let deltaTheta = angleBetween(ux, uy, vx, vy);
  if (!sweepFlag && deltaTheta > 0) {
    deltaTheta -= Math.PI * 2;
  } else if (sweepFlag && deltaTheta < 0) {
    deltaTheta += Math.PI * 2;
  }

  const out: SvgPoint[] = [];
  for (let i = 1; i <= steps; i += 1) {
    const theta = theta1 + (deltaTheta * i) / steps;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    out.push({
      x: cx + cosPhi * rx * cosT - sinPhi * ry * sinT,
      y: cy + sinPhi * rx * cosT + cosPhi * ry * sinT,
    });
  }
  return out;
}

/**
 * Linear-time SVG path `d` evaluator preserving disjoint subpaths (`M ... Z M ... Z`)
 * and subdividing cubic/quadratic Beziers and elliptical arcs into clean polyline segments.
 */
function parsePathDToSubpaths(d: string): { subpaths: SvgPoint[][]; isClosed: boolean } {
  const subpaths: SvgPoint[][] = [];
  let current: SvgPoint[] = [];
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let lastCubicCtrlX = 0;
  let lastCubicCtrlY = 0;
  let lastQuadCtrlX = 0;
  let lastQuadCtrlY = 0;
  let prevCmd = '';
  let isClosed = false;

  const len = Math.min(d.length, 100_000);
  let pos = 0;
  let cmd = '';
  let cmdCount = 0;

  const skipSeparators = (): void => {
    while (pos < len) {
      const ch = d.charCodeAt(pos);
      if (ch === 32 || ch === 9 || ch === 10 || ch === 13 || ch === 44) {
        pos += 1;
      } else {
        break;
      }
    }
  };

  const isCommandChar = (code: number): boolean =>
    (code >= 65 && code <= 90) || (code >= 97 && code <= 122);

  const readNumber = (): number | null => {
    skipSeparators();
    if (pos >= len) {
      return null;
    }
    const start = pos;
    const first = d.charCodeAt(pos);
    if (first === 43 || first === 45) {
      pos += 1;
    }
    let hasDigits = false;
    let seenDot = false;
    while (pos < len) {
      const c = d.charCodeAt(pos);
      if (c >= 48 && c <= 57) {
        hasDigits = true;
        pos += 1;
      } else if (c === 46 && !seenDot) {
        seenDot = true;
        pos += 1;
      } else {
        break;
      }
    }
    if (!hasDigits) {
      pos = start;
      return null;
    }
    if (pos < len) {
      const exp = d.charCodeAt(pos);
      if (exp === 101 || exp === 69) {
        const expSave = pos;
        pos += 1;
        if (pos < len && (d.charCodeAt(pos) === 43 || d.charCodeAt(pos) === 45)) {
          pos += 1;
        }
        let expDigits = false;
        while (pos < len && d.charCodeAt(pos) >= 48 && d.charCodeAt(pos) <= 57) {
          expDigits = true;
          pos += 1;
        }
        if (!expDigits) {
          pos = expSave;
        }
      }
    }
    const parsed = Number(d.slice(start, pos));
    return Number.isFinite(parsed) ? parsed : null;
  };

  const readFlag = (): number | null => {
    skipSeparators();
    if (pos >= len) {
      return null;
    }
    const ch = d.charCodeAt(pos);
    if (ch === 48 || ch === 49) {
      pos += 1;
      return ch - 48;
    }
    return null;
  };

  const flushSubpath = (): void => {
    if (current.length >= 2) {
      subpaths.push(current);
    }
    current = [];
  };

  while (pos < len && cmdCount < MAX_PATH_COMMANDS) {
    skipSeparators();
    if (pos >= len) {
      break;
    }
    const code = d.charCodeAt(pos);
    if (isCommandChar(code)) {
      cmd = d.charAt(pos);
      pos += 1;
    } else if (cmd.length === 0) {
      break;
    }

    cmdCount += 1;
    const isRel = cmd >= 'a' && cmd <= 'z';
    const upper = cmd.toUpperCase();

    if (upper === 'Z') {
      isClosed = true;
      if (current.length > 0 && Math.hypot(sx - cx, sy - cy) > 1e-4) {
        current.push({ x: sx, y: sy });
      }
      cx = sx;
      cy = sy;
      flushSubpath();
      prevCmd = upper;
      cmd = '';
      continue;
    }

    if (upper === 'M') {
      const x = readNumber();
      const y = readNumber();
      if (x === null || y === null) {
        break;
      }
      flushSubpath();
      cx = isRel ? cx + x : x;
      cy = isRel ? cy + y : y;
      sx = cx;
      sy = cy;
      current = [{ x: cx, y: cy }];
      prevCmd = upper;
      // Subsequent implicit pairs after M/m are L/l
      cmd = isRel ? 'l' : 'L';
      continue;
    }

    if (upper === 'L') {
      const x = readNumber();
      const y = readNumber();
      if (x === null || y === null) {
        break;
      }
      cx = isRel ? cx + x : x;
      cy = isRel ? cy + y : y;
      if (current.length === 0) {
        current.push({ x: cx, y: cy });
      } else {
        current.push({ x: cx, y: cy });
      }
      prevCmd = upper;
      continue;
    }

    if (upper === 'H') {
      const x = readNumber();
      if (x === null) {
        break;
      }
      cx = isRel ? cx + x : x;
      current.push({ x: cx, y: cy });
      prevCmd = upper;
      continue;
    }

    if (upper === 'V') {
      const y = readNumber();
      if (y === null) {
        break;
      }
      cy = isRel ? cy + y : y;
      current.push({ x: cx, y: cy });
      prevCmd = upper;
      continue;
    }

    if (upper === 'C') {
      const x1 = readNumber();
      const y1 = readNumber();
      const x2 = readNumber();
      const y2 = readNumber();
      const x = readNumber();
      const y = readNumber();
      if (x1 === null || y1 === null || x2 === null || y2 === null || x === null || y === null) {
        break;
      }
      const p0x = cx;
      const p0y = cy;
      const p1x = isRel ? cx + x1 : x1;
      const p1y = isRel ? cy + y1 : y1;
      const p2x = isRel ? cx + x2 : x2;
      const p2y = isRel ? cy + y2 : y2;
      const p3x = isRel ? cx + x : x;
      const p3y = isRel ? cy + y : y;
      const steps = 8;
      for (let s = 1; s <= steps; s += 1) {
        const t = s / steps;
        const mt = 1 - t;
        const px =
          mt * mt * mt * p0x +
          3 * mt * mt * t * p1x +
          3 * mt * t * t * p2x +
          t * t * t * p3x;
        const py =
          mt * mt * mt * p0y +
          3 * mt * mt * t * p1y +
          3 * mt * t * t * p2y +
          t * t * t * p3y;
        current.push({ x: px, y: py });
      }
      lastCubicCtrlX = p2x;
      lastCubicCtrlY = p2y;
      cx = p3x;
      cy = p3y;
      prevCmd = upper;
      continue;
    }

    if (upper === 'S') {
      const x2 = readNumber();
      const y2 = readNumber();
      const x = readNumber();
      const y = readNumber();
      if (x2 === null || y2 === null || x === null || y === null) {
        break;
      }
      const p0x = cx;
      const p0y = cy;
      const p1x = prevCmd === 'C' || prevCmd === 'S' ? 2 * cx - lastCubicCtrlX : cx;
      const p1y = prevCmd === 'C' || prevCmd === 'S' ? 2 * cy - lastCubicCtrlY : cy;
      const p2x = isRel ? cx + x2 : x2;
      const p2y = isRel ? cy + y2 : y2;
      const p3x = isRel ? cx + x : x;
      const p3y = isRel ? cy + y : y;
      const steps = 8;
      for (let s = 1; s <= steps; s += 1) {
        const t = s / steps;
        const mt = 1 - t;
        current.push({
          x:
            mt * mt * mt * p0x +
            3 * mt * mt * t * p1x +
            3 * mt * t * t * p2x +
            t * t * t * p3x,
          y:
            mt * mt * mt * p0y +
            3 * mt * mt * t * p1y +
            3 * mt * t * t * p2y +
            t * t * t * p3y,
        });
      }
      lastCubicCtrlX = p2x;
      lastCubicCtrlY = p2y;
      cx = p3x;
      cy = p3y;
      prevCmd = upper;
      continue;
    }

    if (upper === 'Q') {
      const x1 = readNumber();
      const y1 = readNumber();
      const x = readNumber();
      const y = readNumber();
      if (x1 === null || y1 === null || x === null || y === null) {
        break;
      }
      const p0x = cx;
      const p0y = cy;
      const p1x = isRel ? cx + x1 : x1;
      const p1y = isRel ? cy + y1 : y1;
      const p2x = isRel ? cx + x : x;
      const p2y = isRel ? cy + y : y;
      const steps = 6;
      for (let s = 1; s <= steps; s += 1) {
        const t = s / steps;
        const mt = 1 - t;
        current.push({
          x: mt * mt * p0x + 2 * mt * t * p1x + t * t * p2x,
          y: mt * mt * p0y + 2 * mt * t * p1y + t * t * p2y,
        });
      }
      lastQuadCtrlX = p1x;
      lastQuadCtrlY = p1y;
      cx = p2x;
      cy = p2y;
      prevCmd = upper;
      continue;
    }

    if (upper === 'T') {
      const x = readNumber();
      const y = readNumber();
      if (x === null || y === null) {
        break;
      }
      const p0x = cx;
      const p0y = cy;
      const p1x = prevCmd === 'Q' || prevCmd === 'T' ? 2 * cx - lastQuadCtrlX : cx;
      const p1y = prevCmd === 'Q' || prevCmd === 'T' ? 2 * cy - lastQuadCtrlY : cy;
      const p2x = isRel ? cx + x : x;
      const p2y = isRel ? cy + y : y;
      const steps = 6;
      for (let s = 1; s <= steps; s += 1) {
        const t = s / steps;
        const mt = 1 - t;
        current.push({
          x: mt * mt * p0x + 2 * mt * t * p1x + t * t * p2x,
          y: mt * mt * p0y + 2 * mt * t * p1y + t * t * p2y,
        });
      }
      lastQuadCtrlX = p1x;
      lastQuadCtrlY = p1y;
      cx = p2x;
      cy = p2y;
      prevCmd = upper;
      continue;
    }

    if (upper === 'A') {
      const rx = readNumber();
      const ry = readNumber();
      const rot = readNumber();
      const largeArc = readFlag();
      const sweep = readFlag();
      const x = readNumber();
      const y = readNumber();
      if (
        rx === null ||
        ry === null ||
        rot === null ||
        largeArc === null ||
        sweep === null ||
        x === null ||
        y === null
      ) {
        break;
      }
      const nx = isRel ? cx + x : x;
      const ny = isRel ? cy + y : y;
      const arcPts = sampleArcPoints(cx, cy, rx, ry, rot, largeArc, sweep, nx, ny, 12);
      for (const pt of arcPts) {
        current.push(pt);
      }
      cx = nx;
      cy = ny;
      prevCmd = upper;
      continue;
    }

    break;
  }

  flushSubpath();
  return { subpaths, isClosed: isClosed || CLOSED_PATH_END_REGEX.test(d.trim()) };
}

function downsampleSubpath(pts: SvgPoint[], maxPoints: number): SvgPoint[] {
  if (pts.length <= maxPoints) {
    return pts;
  }
  const out: SvgPoint[] = [];
  const lastIdx = pts.length - 1;
  for (let i = 0; i < maxPoints; i += 1) {
    const idx = Math.round((i / (maxPoints - 1)) * lastIdx);
    const pt = pts[idx];
    if (pt) {
      out.push(pt);
    }
  }
  return out;
}

function sampleElementSubpaths(
  el: Element,
  root: Element,
  viewBoxDiag: number
): { subpaths: SvgPoint[][]; isClosed: boolean; isStraightOpenSegment: boolean } | null {
  const tag = el.localName.toLowerCase();
  const relMatrix = resolveRelativeMatrix(el, root);

  if (tag === 'line') {
    const x1 = Number(el.getAttribute('x1') ?? '0');
    const y1 = Number(el.getAttribute('y1') ?? '0');
    const x2 = Number(el.getAttribute('x2') ?? '0');
    const y2 = Number(el.getAttribute('y2') ?? '0');
    if (![x1, y1, x2, y2].every(Number.isFinite)) {
      return null;
    }
    return {
      subpaths: applyMatrixToSubpaths([[{ x: x1, y: y1 }, { x: x2, y: y2 }]], relMatrix),
      isClosed: false,
      isStraightOpenSegment: true,
    };
  }

  if (tag === 'rect') {
    const x = Number(el.getAttribute('x') ?? '0');
    const y = Number(el.getAttribute('y') ?? '0');
    const w = Number(el.getAttribute('width') ?? '0');
    const h = Number(el.getAttribute('height') ?? '0');
    if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) {
      return null;
    }
    const pts: SvgPoint[] = [
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x, y: y + h },
      { x, y },
    ];
    return {
      subpaths: applyMatrixToSubpaths([pts], relMatrix),
      isClosed: true,
      isStraightOpenSegment: false,
    };
  }

  if (tag === 'circle') {
    const cx = Number(el.getAttribute('cx') ?? '0');
    const cy = Number(el.getAttribute('cy') ?? '0');
    const r = Number(el.getAttribute('r') ?? '0');
    if (![cx, cy, r].every(Number.isFinite) || r <= 0) {
      return null;
    }
    const steps = 32;
    const pts: SvgPoint[] = [];
    for (let i = 0; i <= steps; i += 1) {
      const angle = (i / steps) * Math.PI * 2;
      pts.push({ x: cx + r * Math.cos(angle), y: cy + r * Math.sin(angle) });
    }
    return {
      subpaths: applyMatrixToSubpaths([pts], relMatrix),
      isClosed: true,
      isStraightOpenSegment: false,
    };
  }

  if (tag === 'ellipse') {
    const cx = Number(el.getAttribute('cx') ?? '0');
    const cy = Number(el.getAttribute('cy') ?? '0');
    const rx = Number(el.getAttribute('rx') ?? '0');
    const ry = Number(el.getAttribute('ry') ?? '0');
    if (![cx, cy, rx, ry].every(Number.isFinite) || rx <= 0 || ry <= 0) {
      return null;
    }
    const steps = 36;
    const pts: SvgPoint[] = [];
    for (let i = 0; i <= steps; i += 1) {
      const angle = (i / steps) * Math.PI * 2;
      pts.push({ x: cx + rx * Math.cos(angle), y: cy + ry * Math.sin(angle) });
    }
    return {
      subpaths: applyMatrixToSubpaths([pts], relMatrix),
      isClosed: true,
      isStraightOpenSegment: false,
    };
  }

  if (tag === 'polygon' || tag === 'polyline') {
    const pts = parseNumberPairs(el.getAttribute('points') ?? '', 1_024);
    if (pts.length < 2) {
      return null;
    }
    const isClosed = tag === 'polygon';
    const sampled = downsampleSubpath(pts, MAX_SAMPLED_POINTS_PER_ELEMENT);
    if (isClosed) {
      const first = sampled[0];
      const last = sampled[sampled.length - 1];
      if (first && last && Math.hypot(first.x - last.x, first.y - last.y) > 1e-3) {
        sampled.push({ x: first.x, y: first.y });
      }
    }
    return {
      subpaths: applyMatrixToSubpaths([sampled], relMatrix),
      isClosed,
      isStraightOpenSegment: !isClosed && pts.length === 2,
    };
  }

  if (tag === 'path') {
    const d = el.getAttribute('d');
    if (!d || d.trim().length < 2) {
      return null;
    }
    const trimmed = d.trim();
    const isClosed = CLOSED_PATH_END_REGEX.test(trimmed);
    const hasMultipleMoveTo = (trimmed.match(/[Mm]/g)?.length ?? 0) > 1;
    const isStraightOpenSegment =
      !isClosed &&
      !hasMultipleMoveTo &&
      !/[CcSsQqTtAa]/.test(trimmed) &&
      extractLinearNumbers(trimmed, 8).length <= 4;

    // Prefer exact native browser sampling on single-subpath live SVGGeometryElement
    const geomEl = el as Partial<SVGGeometryElement>;
    if (
      !hasMultipleMoveTo &&
      typeof geomEl.getTotalLength === 'function' &&
      typeof geomEl.getPointAtLength === 'function'
    ) {
      try {
        const total = geomEl.getTotalLength();
        if (Number.isFinite(total) && total > 0.01) {
          const stepLen = Math.max(2, viewBoxDiag * 0.012);
          const count = Math.min(
            MAX_SAMPLED_POINTS_PER_ELEMENT,
            Math.max(16, Math.ceil(total / stepLen))
          );
          const subpaths: SvgPoint[][] = [];
          let current: SvgPoint[] = [];
          const maxJump = Math.max(stepLen * 3.8, viewBoxDiag * 0.05);
          for (let i = 0; i <= count; i += 1) {
            const dist = Math.min(total, (i / count) * total);
            const pt = geomEl.getPointAtLength(dist);
            if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) {
              continue;
            }
            const prev = current[current.length - 1];
            if (prev && Math.hypot(pt.x - prev.x, pt.y - prev.y) > maxJump) {
              if (current.length >= 2) {
                subpaths.push(current);
              }
              current = [{ x: pt.x, y: pt.y }];
            } else {
              current.push({ x: pt.x, y: pt.y });
            }
          }
          if (current.length >= 2) {
            subpaths.push(current);
          }
          if (subpaths.length > 0) {
            return {
              subpaths: applyMatrixToSubpaths(subpaths, relMatrix),
              isClosed,
              isStraightOpenSegment,
            };
          }
        }
      } catch {
        // Fall through to pure-JS path parser (detached DOMParser / jsdom).
      }
    }

    const parsed = parsePathDToSubpaths(trimmed);
    if (parsed.subpaths.length === 0) {
      return null;
    }
    const bounded = parsed.subpaths.map((sp) =>
      downsampleSubpath(sp, MAX_SAMPLED_POINTS_PER_ELEMENT)
    );
    return {
      subpaths: applyMatrixToSubpaths(bounded, relMatrix),
      isClosed: parsed.isClosed,
      isStraightOpenSegment,
    };
  }

  return null;
}

function measureSubpaths(subpaths: readonly (readonly SvgPoint[])[]): {
  totalLength: number;
  bbox: SvgBBox;
  flatPoints: SvgPoint[];
} {
  let totalLength = 0;
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  const flatPoints: SvgPoint[] = [];

  for (const sp of subpaths) {
    for (let i = 0; i < sp.length; i += 1) {
      const pt = sp[i];
      if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) {
        continue;
      }
      if (pt.x < minX) minX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y > maxY) maxY = pt.y;
      flatPoints.push(pt);
      if (i > 0) {
        const prev = sp[i - 1];
        if (prev) {
          totalLength += Math.hypot(pt.x - prev.x, pt.y - prev.y);
        }
      }
    }
  }

  if (!Number.isFinite(minX)) {
    return {
      totalLength: 0,
      bbox: { minX: 0, minY: 0, maxX: 0, maxY: 0 },
      flatPoints: [],
    };
  }

  return {
    totalLength,
    bbox: { minX, minY, maxX, maxY },
    flatPoints,
  };
}

function computeBboxIntersectionArea(a: SvgBBox, b: SvgBBox): number {
  const ix = Math.max(0, Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX));
  const iy = Math.max(0, Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY));
  return ix * iy;
}

function computeMedian(values: readonly number[]): number {
  if (values.length === 0) {
    return 0;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid] ?? 0;
  }
  return ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

function collectTextAnchorsAndCalloutDots(
  root: Element,
  viewBoxDiag: number
): { textAnchors: SvgPoint[]; calloutDots: SvgPoint[] } {
  const textAnchors: SvgPoint[] = [];
  const calloutDots: SvgPoint[] = [];

  const texts = root.querySelectorAll('text');
  for (let i = 0; i < texts.length; i += 1) {
    const el = texts.item(i);
    if (!el || isSvgElementNonRendered(el, root)) {
      continue;
    }
    let added = false;
    try {
      const box = (el as Partial<SVGGraphicsElement>).getBBox?.();
      if (box && Number.isFinite(box.x) && Number.isFinite(box.y)) {
        textAnchors.push({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
        added = true;
      }
    } catch {
      // Fall back to x/y attributes.
    }
    if (!added) {
      const x = Number.parseFloat(el.getAttribute('x') ?? '');
      const y = Number.parseFloat(el.getAttribute('y') ?? '');
      if (Number.isFinite(x) && Number.isFinite(y)) {
        textAnchors.push({ x, y });
      }
    }
  }

  const circles = root.querySelectorAll('circle');
  const maxDotRadius = viewBoxDiag * 0.015;
  for (let i = 0; i < circles.length; i += 1) {
    const el = circles.item(i);
    if (!el || isSvgElementNonRendered(el, root)) {
      continue;
    }
    const r = Number.parseFloat(el.getAttribute('r') ?? '0');
    const cx = Number.parseFloat(el.getAttribute('cx') ?? '');
    const cy = Number.parseFloat(el.getAttribute('cy') ?? '');
    if (Number.isFinite(r) && r > 0 && r <= maxDotRadius && Number.isFinite(cx) && Number.isFinite(cy)) {
      calloutDots.push({ x: cx, y: cy });
    }
  }

  return { textAnchors, calloutDots };
}

function isNearAnyPoint(pt: SvgPoint, targets: readonly SvgPoint[], maxDist: number): boolean {
  for (const t of targets) {
    if (Math.hypot(pt.x - t.x, pt.y - t.y) <= maxDist) {
      return true;
    }
  }
  return false;
}

function isCalloutDotCandidate(
  cand: CandidateContour,
  textAnchors: readonly SvgPoint[],
  discardedLeaderEndpoints: readonly SvgPoint[],
  viewBoxDiag: number
): boolean {
  if (cand.tag !== 'circle') {
    return false;
  }
  const radius = Math.max(cand.bbox.maxX - cand.bbox.minX, cand.bbox.maxY - cand.bbox.minY) / 2;
  if (radius > viewBoxDiag * 0.015) {
    return false;
  }
  const center: SvgPoint = {
    x: (cand.bbox.minX + cand.bbox.maxX) / 2,
    y: (cand.bbox.minY + cand.bbox.maxY) / 2,
  };
  if (
    discardedLeaderEndpoints.length > 0 &&
    isNearAnyPoint(center, discardedLeaderEndpoints, viewBoxDiag * 0.02)
  ) {
    return true;
  }
  if (textAnchors.length > 0 && isNearAnyPoint(center, textAnchors, viewBoxDiag * 0.12)) {
    return true;
  }
  if (textAnchors.length > 0 && !cand.hasDarkStroke && radius <= viewBoxDiag * 0.008) {
    return true;
  }
  return false;
}

function areFillStrokeTwins(a: CandidateContour, b: CandidateContour, viewBoxDiag: number): boolean {
  const bboxTol = Math.max(1.5, viewBoxDiag * 0.003);
  const lenTol = Math.max(2, Math.max(a.totalLength, b.totalLength) * 0.08);
  if (
    Math.abs(a.bbox.minX - b.bbox.minX) > bboxTol ||
    Math.abs(a.bbox.minY - b.bbox.minY) > bboxTol ||
    Math.abs(a.bbox.maxX - b.bbox.maxX) > bboxTol ||
    Math.abs(a.bbox.maxY - b.bbox.maxY) > bboxTol ||
    Math.abs(a.totalLength - b.totalLength) > lenTol
  ) {
    return false;
  }

  // Exact fill-layer + stroke-layer twin on the same closed contour
  const isFillAndStrokePair =
    a.isClosed &&
    b.isClosed &&
    ((a.hasDarkStroke && !b.hasDarkStroke && b.hasVisibleFill) ||
      (b.hasDarkStroke && !a.hasDarkStroke && a.hasVisibleFill));
  if (isFillAndStrokePair) {
    return true;
  }

  // For stroked pairs, verify endpoint & midpoint proximity so crossed strokes (e.g. "X") stay distinct
  const aStart = a.flatPoints[0];
  const aEnd = a.flatPoints[a.flatPoints.length - 1];
  const aMid = a.flatPoints[Math.floor(a.flatPoints.length / 2)];
  const bStart = b.flatPoints[0];
  const bEnd = b.flatPoints[b.flatPoints.length - 1];
  const bMid = b.flatPoints[Math.floor(b.flatPoints.length / 2)];
  if (!aStart || !aEnd || !aMid || !bStart || !bEnd || !bMid) {
    return false;
  }
  const ptTol = Math.max(2.5, bboxTol * 2.5);
  const sameDir =
    Math.hypot(aStart.x - bStart.x, aStart.y - bStart.y) <= ptTol &&
    Math.hypot(aEnd.x - bEnd.x, aEnd.y - bEnd.y) <= ptTol;
  const revDir =
    Math.hypot(aStart.x - bEnd.x, aStart.y - bEnd.y) <= ptTol &&
    Math.hypot(aEnd.x - bStart.x, aEnd.y - bStart.y) <= ptTol;
  const midClose = Math.hypot(aMid.x - bMid.x, aMid.y - bMid.y) <= ptTol * 1.5;
  return (sameDir || revDir) && midClose;
}

function isBetterTwinCandidate(cand: CandidateContour, existing: CandidateContour): boolean {
  return (
    cand.strokeWidth > existing.strokeWidth ||
    (cand.strokeWidth === existing.strokeWidth && cand.hasDarkStroke && !existing.hasDarkStroke) ||
    (cand.strokeWidth === existing.strokeWidth && cand.explicitOuter && !existing.explicitOuter)
  );
}

function toTactileContour(c: CandidateContour, edgeTier: TactileEdgeTier): TactileEdgeContour {
  return {
    id: c.id,
    edgeTier,
    regionId: c.regionId,
    points: c.flatPoints,
    subpaths: c.subpaths,
    isClosed: c.isClosed,
    totalLength: c.totalLength,
    strokeWidth: c.strokeWidth,
    bbox: c.bbox,
    element: c.element,
  };
}

function rankAndCapDetailCandidates(
  detailPool: readonly CandidateContour[],
  maxLength: number,
  maxStrokeWidth: number,
  discardedElements: Element[]
): TactileEdgeContour[] {
  if (detailPool.length === 0) {
    return [];
  }
  const safeMaxLen = Math.max(1, maxLength);
  const safeMaxSw = Math.max(1, maxStrokeWidth);
  const ranked = [...detailPool].sort((a, b) => {
    const scoreA =
      (a.totalLength / safeMaxLen) * 2.0 +
      (a.hasDarkStroke ? 0.4 : 0) +
      (a.strokeWidth > 0 ? Math.min(1, a.strokeWidth / safeMaxSw) * 0.5 : 0);
    const scoreB =
      (b.totalLength / safeMaxLen) * 2.0 +
      (b.hasDarkStroke ? 0.4 : 0) +
      (b.strokeWidth > 0 ? Math.min(1, b.strokeWidth / safeMaxSw) * 0.5 : 0);
    return scoreB - scoreA || b.totalLength - a.totalLength || a.sourceOrder - b.sourceOrder;
  });

  const kept: TactileEdgeContour[] = [];
  for (let i = 0; i < ranked.length; i += 1) {
    const cand = ranked[i];
    if (!cand) {
      continue;
    }
    if (kept.length < MAX_DETAIL_CONTOURS) {
      kept.push(toTactileContour(cand, 'inner'));
    } else {
      discardedElements.push(cand.element);
    }
  }
  return kept;
}

function classifyContoursFromRoot(
  root: Element,
  fallbackViewBox?: SvgViewBox,
  regions?: readonly SemanticRegion[]
): ExtractedTactileEdges {
  const viewBox = parseViewBoxFromRoot(root, fallbackViewBox);
  const viewBoxDiag = Math.max(1, Math.hypot(viewBox.width, viewBox.height));
  const minLengthSvg = viewBoxDiag * MIN_LENGTH_DIAG_FRACTION;
  const minDetailLengthSvg = viewBoxDiag * MIN_DETAIL_LENGTH_DIAG_FRACTION;
  const pathIdToRegionMap = buildPathIdToRegionMap(regions);
  const { textAnchors, calloutDots } = collectTextAnchorsAndCalloutDots(root, viewBoxDiag);

  const discardedElements: Element[] = [];
  const discardedLeaderEndpoints: SvgPoint[] = [];
  const rawPrimaryCandidates: CandidateContour[] = [];
  const rawShortDetailCandidates: CandidateContour[] = [];

  const nodes = root.querySelectorAll(GEOMETRY_SELECTOR);
  const scanLimit = Math.min(nodes.length, MAX_SCAN_ELEMENTS);

  for (let i = 0; i < scanLimit; i += 1) {
    const node = nodes.item(i);
    if (!node || isSvgElementNonRendered(node, root)) {
      continue;
    }

    const opacity = getEffectiveOpacity(node, root);
    if (opacity <= 0.05) {
      discardedElements.push(node);
      continue;
    }

    const idClassChain = getElementIdClassChain(node, root);
    if (IGNORED_ID_CLASS_REGEX.test(idClassChain)) {
      discardedElements.push(node);
      continue;
    }

    const strokeAttr = getInheritedAttr(node, 'stroke', root);
    const fillAttr = getInheritedAttr(node, 'fill', root);
    const strokeWidthRaw = Number.parseFloat(getInheritedAttr(node, 'stroke-width', root) ?? '0');
    const strokeOpacityRaw = Number.parseFloat(getInheritedAttr(node, 'stroke-opacity', root) ?? '1');
    const fillOpacityRaw = Number.parseFloat(getInheritedAttr(node, 'fill-opacity', root) ?? '1');

    const strokeOpacity = Number.isFinite(strokeOpacityRaw) ? strokeOpacityRaw : 1;
    const fillOpacity = Number.isFinite(fillOpacityRaw) ? fillOpacityRaw : 1;
    const hasDarkStroke =
      !isWhiteOrNoneColor(strokeAttr) && strokeOpacity > 0.08 && (!Number.isFinite(strokeWidthRaw) || strokeWidthRaw >= 0);
    const strokeWidth = hasDarkStroke
      ? Number.isFinite(strokeWidthRaw) && strokeWidthRaw > 0
        ? strokeWidthRaw
        : 1.5
      : 0;
    const hasVisibleFill = !isWhiteOrNoneColor(fillAttr) && fillOpacity > 0.1;

    // Drop white halo callouts (e.g. white stroke halo behind leader lines) and invisible shapes
    if (isExplicitWhiteColor(strokeAttr) && !hasVisibleFill) {
      discardedElements.push(node);
      continue;
    }
    if (!hasDarkStroke && !hasVisibleFill) {
      discardedElements.push(node);
      continue;
    }

    const tag = node.localName.toLowerCase();

    // Drop translucent unstroked background shading bands (e.g. chart tint bands)
    if (tag === 'rect' && !hasDarkStroke && fillOpacity < 0.65) {
      discardedElements.push(node);
      continue;
    }

    const sampled = sampleElementSubpaths(node, root, viewBoxDiag);
    if (!sampled || sampled.subpaths.length === 0) {
      discardedElements.push(node);
      continue;
    }

    const { totalLength, bbox, flatPoints } = measureSubpaths(sampled.subpaths);
    const bboxW = bbox.maxX - bbox.minX;
    const bboxH = bbox.maxY - bbox.minY;
    const bboxArea = Math.max(0, bboxW * bboxH);

    // 1. Discard full-canvas backdrop rectangles (unstroked or light-filled background boxes)
    const isFullCanvasBox =
      (tag === 'rect' || (sampled.isClosed && flatPoints.length <= 5)) &&
      bboxW >= viewBox.width * 0.9 &&
      bboxH >= viewBox.height * 0.9;
    if (isFullCanvasBox && (!hasDarkStroke || strokeWidth < viewBoxDiag * 0.004)) {
      discardedElements.push(node);
      continue;
    }

    // 2. Discard sub-detail micro-dust (< 0.8% of viewBox diagonal)
    if (totalLength < minDetailLengthSvg) {
      discardedElements.push(node);
      continue;
    }

    // 3. Discard callout arrows & leader lines pointing to text or tiny callout dots
    const hasMarkerArrow =
      Boolean(node.getAttribute('marker-end')) || Boolean(node.getAttribute('marker-start'));
    if (sampled.isStraightOpenSegment) {
      const startPt = flatPoints[0];
      const endPt = flatPoints[flatPoints.length - 1];
      const touchesText =
        textAnchors.length > 0 &&
        totalLength < viewBoxDiag * 0.36 &&
        Boolean(
          (startPt && isNearAnyPoint(startPt, textAnchors, viewBoxDiag * 0.11)) ||
            (endPt && isNearAnyPoint(endPt, textAnchors, viewBoxDiag * 0.11))
        );
      const touchesCalloutDot =
        textAnchors.length > 0 &&
        calloutDots.length > 0 &&
        totalLength < viewBoxDiag * 0.36 &&
        Boolean(
          (startPt && isNearAnyPoint(startPt, calloutDots, viewBoxDiag * 0.02)) ||
            (endPt && isNearAnyPoint(endPt, calloutDots, viewBoxDiag * 0.02))
        );
      if (hasMarkerArrow || touchesText || touchesCalloutDot) {
        if (startPt) discardedLeaderEndpoints.push(startPt);
        if (endPt) discardedLeaderEndpoints.push(endPt);
        discardedElements.push(node);
        continue;
      }
    }

    // 4. Discard small legend boxes sitting next to <text> labels
    if (
      tag === 'rect' &&
      textAnchors.length > 0 &&
      bboxW < viewBox.width * 0.24 &&
      bboxH < viewBox.height * 0.16
    ) {
      const center: SvgPoint = { x: (bbox.minX + bbox.maxX) / 2, y: (bbox.minY + bbox.maxY) / 2 };
      if (isNearAnyPoint(center, textAnchors, viewBoxDiag * 0.12)) {
        discardedElements.push(node);
        continue;
      }
    }

    const regionId = resolveSvgElementRegionId(node, pathIdToRegionMap, root);
    const id = node.getAttribute('id')?.trim() || `edge-${String(i)}`;
    const explicitInner = EXPLICIT_INNER_REGEX.test(idClassChain);
    const explicitOuter = !explicitInner && EXPLICIT_OUTER_REGEX.test(idClassChain);

    const candidate: CandidateContour = {
      id,
      element: node,
      tag,
      regionId,
      subpaths: sampled.subpaths,
      flatPoints,
      isClosed: sampled.isClosed,
      isStraightOpenSegment: sampled.isStraightOpenSegment,
      totalLength,
      strokeWidth,
      hasDarkStroke,
      hasVisibleFill,
      bbox,
      bboxArea,
      explicitOuter,
      explicitInner,
      sourceOrder: i,
    };

    if (totalLength < minLengthSvg) {
      rawShortDetailCandidates.push(candidate);
    } else {
      rawPrimaryCandidates.push(candidate);
    }
  }

  // Filter out callout dots (touching discarded leader lines or text labels) into permanent clutter
  const rawCandidates: CandidateContour[] = [];
  for (const cand of rawPrimaryCandidates) {
    if (isCalloutDotCandidate(cand, textAnchors, discardedLeaderEndpoints, viewBoxDiag)) {
      discardedElements.push(cand.element);
      continue;
    }
    rawCandidates.push(cand);
  }

  const filteredShortDetails: CandidateContour[] = [];
  for (const cand of rawShortDetailCandidates) {
    if (isCalloutDotCandidate(cand, textAnchors, discardedLeaderEndpoints, viewBoxDiag)) {
      discardedElements.push(cand.element);
      continue;
    }
    filteredShortDetails.push(cand);
  }

  // Deduplicate overlaid fill+stroke twins on primary candidates without dropping distinct crossing strokes
  const candidates: CandidateContour[] = [];
  for (const cand of rawCandidates) {
    const twinIdx = candidates.findIndex((existing) =>
      areFillStrokeTwins(cand, existing, viewBoxDiag)
    );
    if (twinIdx === -1) {
      candidates.push(cand);
      continue;
    }
    const existing = candidates[twinIdx];
    if (existing && isBetterTwinCandidate(cand, existing)) {
      discardedElements.push(existing.element);
      candidates[twinIdx] = cand;
    } else {
      discardedElements.push(cand.element);
    }
  }

  // Deduplicate overlaid fill+stroke twins on short detail candidates (tight tolerance preserves close eyes/pupils)
  const shortDetailCandidates: CandidateContour[] = [];
  for (const cand of filteredShortDetails) {
    const overlapsPrimaryTwin = candidates.some((kept) => areFillStrokeTwins(cand, kept, viewBoxDiag));
    if (overlapsPrimaryTwin) {
      discardedElements.push(cand.element);
      continue;
    }
    const twinIdx = shortDetailCandidates.findIndex((existing) =>
      areFillStrokeTwins(cand, existing, viewBoxDiag)
    );
    if (twinIdx === -1) {
      shortDetailCandidates.push(cand);
      continue;
    }
    const existing = shortDetailCandidates[twinIdx];
    if (existing && isBetterTwinCandidate(cand, existing)) {
      discardedElements.push(existing.element);
      shortDetailCandidates[twinIdx] = cand;
    } else {
      discardedElements.push(cand.element);
    }
  }

  if (candidates.length === 0) {
    let maxDetailLen = 1;
    let maxDetailSw = 1;
    for (const c of shortDetailCandidates) {
      if (c.totalLength > maxDetailLen) maxDetailLen = c.totalLength;
      if (c.strokeWidth > maxDetailSw) maxDetailSw = c.strokeWidth;
    }
    const detailContours = rankAndCapDetailCandidates(
      shortDetailCandidates,
      maxDetailLen,
      maxDetailSw,
      discardedElements
    );
    return {
      viewBox,
      outerContours: [],
      innerContours: [],
      detailContours,
      allKeptContours: [],
      discardedElements,
    };
  }

  // Compute global drawing metrics for strict 2-tier outer vs inner classification
  let unionMinX = Number.POSITIVE_INFINITY;
  let unionMinY = Number.POSITIVE_INFINITY;
  let unionMaxX = Number.NEGATIVE_INFINITY;
  let unionMaxY = Number.NEGATIVE_INFINITY;
  let maxLength = 1;
  const positiveStrokeWidths: number[] = [];

  for (const c of candidates) {
    if (c.bbox.minX < unionMinX) unionMinX = c.bbox.minX;
    if (c.bbox.minY < unionMinY) unionMinY = c.bbox.minY;
    if (c.bbox.maxX > unionMaxX) unionMaxX = c.bbox.maxX;
    if (c.bbox.maxY > unionMaxY) unionMaxY = c.bbox.maxY;
    if (c.totalLength > maxLength) maxLength = c.totalLength;
    if (c.strokeWidth > 0) {
      positiveStrokeWidths.push(c.strokeWidth);
    }
  }

  const unionW = Math.max(1, unionMaxX - unionMinX);
  const unionH = Math.max(1, unionMaxY - unionMinY);
  const unionArea = Math.max(1, unionW * unionH);
  const medianStrokeWidth = computeMedian(positiveStrokeWidths);
  const minStrokeWidth = positiveStrokeWidths.length > 0 ? Math.min(...positiveStrokeWidths) : 0;
  const maxStrokeWidth = positiveStrokeWidths.length > 0 ? Math.max(...positiveStrokeWidths) : 0;

  const hullMarginX = unionW * 0.065;
  const hullMarginY = unionH * 0.065;

  const getHullSides = (b: SvgBBox): { left: boolean; right: boolean; top: boolean; bottom: boolean; count: number } => {
    const left = b.minX <= unionMinX + hullMarginX;
    const right = b.maxX >= unionMaxX - hullMarginX;
    const top = b.minY <= unionMinY + hullMarginY;
    const bottom = b.maxY >= unionMaxY - hullMarginY;
    return {
      left,
      right,
      top,
      bottom,
      count: Number(left) + Number(right) + Number(top) + Number(bottom),
    };
  };

  interface ScoredCandidate {
    readonly cand: CandidateContour;
    readonly outerScore: number;
    readonly heavyStroke: boolean;
    readonly bboxAreaRatio: number;
    readonly hullSides: ReturnType<typeof getHullSides>;
  }

  const scored: ScoredCandidate[] = candidates.map((c) => {
    const bboxAreaRatio = c.bboxArea / unionArea;
    const lengthRatio = c.totalLength / maxLength;
    const hullSides = getHullSides(c.bbox);

    let enclosedCount = 0;
    if (c.isClosed && candidates.length > 1) {
      for (const other of candidates) {
        if (other === c) {
          continue;
        }
        const ocx = (other.bbox.minX + other.bbox.maxX) / 2;
        const ocy = (other.bbox.minY + other.bbox.maxY) / 2;
        if (ocx >= c.bbox.minX && ocx <= c.bbox.maxX && ocy >= c.bbox.minY && ocy <= c.bbox.maxY) {
          enclosedCount += 1;
        }
      }
    }
    const enclosureFraction = candidates.length > 1 ? enclosedCount / (candidates.length - 1) : 0;

    // Explicit heavy stroke >= 2x median stroke (or strictly >= 1.8x min when only 2 stroked paths exist)
    const heavyStroke =
      c.strokeWidth > 0 &&
      c.totalLength >= viewBoxDiag * 0.14 &&
      ((positiveStrokeWidths.length >= 3 &&
        medianStrokeWidth > 0 &&
        c.strokeWidth >= medianStrokeWidth * 2.0) ||
        (positiveStrokeWidths.length === 2 &&
          minStrokeWidth > 0 &&
          c.strokeWidth === maxStrokeWidth &&
          c.strokeWidth >= minStrokeWidth * 1.8));

    const outerScore =
      (c.explicitOuter ? 4.2 : 0) +
      (heavyStroke ? 2.8 : 0) +
      bboxAreaRatio * 2.5 +
      lengthRatio * 1.45 +
      (hullSides.count / 4) * 1.65 +
      enclosureFraction * 1.25 +
      (c.isClosed ? 0.35 : 0) -
      (c.explicitInner ? 2.5 : 0);

    return {
      cand: c,
      outerScore,
      heavyStroke,
      bboxAreaRatio,
      hullSides,
    };
  });

  scored.sort((a, b) => b.outerScore - a.outerScore || b.cand.totalLength - a.cand.totalLength);

  // Select OUTER silhouette contour(s)
  const outerPicked: ScoredCandidate[] = [];
  const outerIds = new Set<string>();

  const primary = scored[0];
  if (primary) {
    outerPicked.push(primary);
    outerIds.add(primary.cand.id);
  }

  for (let i = 1; i < scored.length; i += 1) {
    const entry = scored[i];
    if (!entry || outerIds.has(entry.cand.id)) {
      continue;
    }

    // Explicit outer-tagged or heavy-stroke (>= 2x median) silhouette contours
    if (
      (entry.cand.explicitOuter || entry.heavyStroke) &&
      outerPicked.length < MAX_EXPLICIT_OUTER_CONTOURS
    ) {
      outerPicked.push(entry);
      outerIds.add(entry.cand.id);
      continue;
    }

    // Allow a 2nd dominant outer silhouette ONLY when primary does NOT already enclose the whole figure
    // (e.g., composite silhouette like guitar body + headstock covering an uncovered outer hull side).
    if (outerPicked.length < MAX_OUTER_CONTOURS && primary && !entry.cand.explicitInner) {
      const primaryCoversWholeFigure =
        primary.bboxAreaRatio >= 0.72 ||
        (primary.hullSides.count >= 4 && primary.cand.isClosed && primary.bboxAreaRatio >= 0.52);

      if (!primaryCoversWholeFigure) {
        const interWithPrimary = computeBboxIntersectionArea(entry.cand.bbox, primary.cand.bbox);
        const containedFraction = interWithPrimary / Math.max(1, entry.cand.bboxArea);
        const coversNewHullSide =
          (entry.hullSides.left && !primary.hullSides.left) ||
          (entry.hullSides.right && !primary.hullSides.right) ||
          (entry.hullSides.top && !primary.hullSides.top) ||
          (entry.hullSides.bottom && !primary.hullSides.bottom);

        if (
          containedFraction < 0.5 &&
          coversNewHullSide &&
          entry.cand.totalLength >= primary.cand.totalLength * 0.28
        ) {
          outerPicked.push(entry);
          outerIds.add(entry.cand.id);
        }
      }
    }
  }

  // Select RARE KEY STRUCTURAL INNER LINES (strictly top 3–5 longest/most structurally significant)
  const innerPool = scored.filter((entry) => !outerIds.has(entry.cand.id));
  const scoredInner = innerPool
    .map((entry) => {
      const c = entry.cand;
      const lengthNorm = c.totalLength / maxLength;
      const strokeNorm = maxStrokeWidth > 0 ? c.strokeWidth / maxStrokeWidth : 0.4;
      const extentNorm =
        Math.hypot(c.bbox.maxX - c.bbox.minX, c.bbox.maxY - c.bbox.minY) / viewBoxDiag;
      const regionBoost = c.regionId !== null ? 0.35 : 0;
      const innerPriority = c.explicitInner ? 0.65 : 0;
      const innerScore =
        lengthNorm * 2.5 +
        extentNorm * 1.1 +
        strokeNorm * 0.75 +
        regionBoost +
        innerPriority;
      return { cand: c, innerScore };
    })
    .sort((a, b) => b.innerScore - a.innerScore || b.cand.totalLength - a.cand.totalLength);

  const innerPicked: CandidateContour[] = [];
  const detailOverflow: CandidateContour[] = [];
  for (const item of scoredInner) {
    if (innerPicked.length >= MAX_INNER_CONTOURS) {
      detailOverflow.push(item.cand);
      continue;
    }
    innerPicked.push(item.cand);
  }

  const outerContours = outerPicked.map((entry) => toTactileContour(entry.cand, 'outer'));
  const innerContours = innerPicked.map((c) => toTactileContour(c, 'inner'));
  const detailContours = rankAndCapDetailCandidates(
    [...detailOverflow, ...shortDetailCandidates],
    maxLength,
    maxStrokeWidth,
    discardedElements
  );
  const allKeptContours = [...outerContours, ...innerContours];

  return {
    viewBox,
    outerContours,
    innerContours,
    detailContours,
    allKeptContours,
    discardedElements,
  };
}

/**
 * Extracts and classifies drawable contours into 1x 2-tier tactile contours plus zoom-detail contours:
 * - `'outer'`: primary enclosing silhouette boundary (typically 1–4 dominant contours)
 * - `'inner'`: up to 8 longest/most structurally significant interior dividing lines
 * - `detailContours`: up to 64 finer drawn contours (overflow beyond 8 inner lines or down to
 *   0.8% of viewBox diagonal) revealed & haptically activated when zoomed >= 1.6x
 * Permanent clutter (`<text>`, callout dots, leader lines, legend boxes, backdrops, white halos,
 * and duplicate fill+stroke twins) is routed strictly into `discardedElements`.
 */
export function extractTactileEdgeContours(
  svgSource: SVGSVGElement | string,
  fallbackViewBox?: SvgViewBox,
  regions?: readonly SemanticRegion[]
): ExtractedTactileEdges {
  const emptyVb = fallbackViewBox ?? { x: 0, y: 0, width: 800, height: 800 };
  if (typeof svgSource === 'string') {
    if (typeof DOMParser === 'undefined' || svgSource.trim().length === 0) {
      return {
        viewBox: emptyVb,
        outerContours: [],
        innerContours: [],
        detailContours: [],
        allKeptContours: [],
        discardedElements: [],
      };
    }
    try {
      const doc = new DOMParser().parseFromString(svgSource, 'image/svg+xml');
      const root = doc.documentElement;
      if (doc.querySelector('parsererror') || !root || root.localName.toLowerCase() !== 'svg') {
        return {
          viewBox: emptyVb,
          outerContours: [],
          innerContours: [],
          detailContours: [],
          allKeptContours: [],
          discardedElements: [],
        };
      }
      return classifyContoursFromRoot(root, fallbackViewBox, regions);
    } catch {
      return {
        viewBox: emptyVb,
        outerContours: [],
        innerContours: [],
        detailContours: [],
        allKeptContours: [],
        discardedElements: [],
      };
    }
  }

  return classifyContoursFromRoot(svgSource, fallbackViewBox, regions);
}

function distancePointToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-9) {
    return Math.hypot(px - ax, py - ay);
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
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
  const eps = 1e-9;
  const ccw = (p1x: number, p1y: number, p2x: number, p2y: number, p3x: number, p3y: number): number =>
    (p3y - p1y) * (p2x - p1x) - (p2y - p1y) * (p3x - p1x);
  const d1 = ccw(ax, ay, cx, cy, dx, dy);
  const d2 = ccw(bx, by, cx, cy, dx, dy);
  const d3 = ccw(ax, ay, bx, by, cx, cy);
  const d4 = ccw(ax, ay, bx, by, dx, dy);

  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    return true;
  }

  // Catch sweeps passing directly through a polyline vertex strictly between previousPoint (A)
  // and currentPoint (B) without false-triggering when leaving a line starting on A.
  const abx = bx - ax;
  const aby = by - ay;
  const abLenSq = abx * abx + aby * aby;
  if (abLenSq <= eps) {
    return false;
  }
  const strictlyInsideAB = (qx: number, qy: number): boolean => {
    const dot = (qx - ax) * abx + (qy - ay) * aby;
    return dot > eps * abLenSq && dot < (1 - eps) * abLenSq;
  };
  if (Math.abs(d3) <= eps && strictlyInsideAB(cx, cy)) return true;
  if (Math.abs(d4) <= eps && strictlyInsideAB(dx, dy)) return true;
  return false;
}

function buildIndexedSegments(
  contours: readonly TactileEdgeContour[],
  tierOverride?: TactileEdgeTier
): IndexedEdgeSegment[] {
  const segments: IndexedEdgeSegment[] = [];
  for (const contour of contours) {
    const edgeTier = tierOverride ?? contour.edgeTier;
    for (const sp of contour.subpaths) {
      for (let i = 1; i < sp.length; i += 1) {
        const a = sp[i - 1];
        const b = sp[i];
        if (!a || !b) {
          continue;
        }
        if (Math.hypot(b.x - a.x, b.y - a.y) < 1e-4) {
          continue;
        }
        segments.push({
          minX: Math.min(a.x, b.x),
          minY: Math.min(a.y, b.y),
          maxX: Math.max(a.x, b.x),
          maxY: Math.max(a.y, b.y),
          ax: a.x,
          ay: a.y,
          bx: b.x,
          by: b.y,
          edgeTier,
          contourId: contour.id,
          regionId: contour.regionId,
          contourPoints: contour.points,
        });
      }
    }
  }
  return segments;
}

function buildSegmentSearchBox(
  point: SvgPoint,
  previousPoint: SvgPoint | null | undefined,
  hasMoveSegment: boolean,
  pad: number
): { minX: number; minY: number; maxX: number; maxY: number } {
  if (hasMoveSegment && previousPoint) {
    return {
      minX: Math.min(point.x, previousPoint.x) - pad,
      minY: Math.min(point.y, previousPoint.y) - pad,
      maxX: Math.max(point.x, previousPoint.x) + pad,
      maxY: Math.max(point.y, previousPoint.y) + pad,
    };
  }
  return {
    minX: point.x - pad,
    minY: point.y - pad,
    maxX: point.x + pad,
    maxY: point.y + pad,
  };
}

/**
 * Sub-0.2ms RBush spatial index over strictly classified `'outer'`, `'inner'`, and
 * progressive-zoom `'detail'` contour segments.
 * Supports both tactile corridor proximity AND exact previous->current segment crossing detection
 * so fast finger sweeps never tunnel across thin raised-wire lines.
 */
export class TactileEdgeIndex {
  private readonly tree = new RBush<IndexedEdgeSegment>();
  private readonly detailTree = new RBush<IndexedEdgeSegment>();
  private outerContours: readonly TactileEdgeContour[] = [];
  private innerContours: readonly TactileEdgeContour[] = [];
  private detailContours: readonly TactileEdgeContour[] = [];

  build(
    svgSource: SVGSVGElement | string,
    fallbackViewBox?: SvgViewBox,
    regions?: readonly SemanticRegion[]
  ): ExtractedTactileEdges {
    this.clear();
    const extracted = extractTactileEdgeContours(svgSource, fallbackViewBox, regions);
    this.outerContours = extracted.outerContours;
    this.innerContours = extracted.innerContours;
    this.detailContours = extracted.detailContours;

    const segments = buildIndexedSegments(extracted.allKeptContours);
    if (segments.length > 0) {
      this.tree.load(segments);
    }

    const detailSegments = buildIndexedSegments(extracted.detailContours, 'inner');
    if (detailSegments.length > 0) {
      this.detailTree.load(detailSegments);
    }

    return extracted;
  }

  hasContours(): boolean {
    return this.outerContours.length > 0 || this.innerContours.length > 0;
  }

  getDetailContours(): readonly TactileEdgeContour[] {
    return this.detailContours;
  }
  hitTest(
    point: SvgPoint,
    outerCorridorSvg: number,
    innerCorridorSvg: number,
    previousPoint?: SvgPoint | null,
    options?: TactileEdgeHitTestOptions
  ): TactileEdgeHit {
    const includeDetail =
      Boolean(options?.includeDetailContours) && this.detailContours.length > 0;

    if (!this.hasContours() && !includeDetail) {
      return {
        edgeTier: null,
        onOuterEdge: false,
        onInnerEdge: false,
        crossedOuter: false,
        crossedInner: false,
        distanceSvg: Number.POSITIVE_INFINITY,
        outerDistanceSvg: Number.POSITIVE_INFINITY,
        innerDistanceSvg: Number.POSITIVE_INFINITY,
        contourId: null,
        regionId: null,
        contourPoints: null,
      };
    }

    const pad = Math.max(1, outerCorridorSvg, innerCorridorSvg);
    const hasMoveSegment =
      previousPoint !== null &&
      previousPoint !== undefined &&
      Math.hypot(point.x - previousPoint.x, point.y - previousPoint.y) > 0.25;

    const candidates = this.hasContours()
      ? this.tree.search(buildSegmentSearchBox(point, previousPoint, hasMoveSegment, pad))
      : [];

    let outerDistanceSvg = Number.POSITIVE_INFINITY;
    let regularInnerDistanceSvg = Number.POSITIVE_INFINITY;
    let bestOuter: IndexedEdgeSegment | null = null;
    let bestRegularInner: IndexedEdgeSegment | null = null;
    let crossedOuter = false;
    let crossedOuterDistanceSvg = Number.POSITIVE_INFINITY;
    let bestCrossedOuter: IndexedEdgeSegment | null = null;
    let crossedRegularInner = false;
    let crossedRegularInnerDistanceSvg = Number.POSITIVE_INFINITY;
    let bestCrossedRegularInner: IndexedEdgeSegment | null = null;

    for (const seg of candidates) {
      const dist = distancePointToSegment(point.x, point.y, seg.ax, seg.ay, seg.bx, seg.by);
      const crossed =
        hasMoveSegment &&
        segmentsIntersect(
          previousPoint.x,
          previousPoint.y,
          point.x,
          point.y,
          seg.ax,
          seg.ay,
          seg.bx,
          seg.by
        );

      if (seg.edgeTier === 'outer') {
        if (dist < outerDistanceSvg) {
          outerDistanceSvg = dist;
          bestOuter = seg;
        }
        if (crossed) {
          crossedOuter = true;
          if (dist < crossedOuterDistanceSvg) {
            crossedOuterDistanceSvg = dist;
            bestCrossedOuter = seg;
          }
        }
      } else {
        if (dist < regularInnerDistanceSvg) {
          regularInnerDistanceSvg = dist;
          bestRegularInner = seg;
        }
        if (crossed) {
          crossedRegularInner = true;
          if (dist < crossedRegularInnerDistanceSvg) {
            crossedRegularInnerDistanceSvg = dist;
            bestCrossedRegularInner = seg;
          }
        }
      }
    }

    const detailCorridorSvg = options?.detailCorridorSvg ?? innerCorridorSvg;
    let detailDistanceSvg = Number.POSITIVE_INFINITY;
    let bestDetail: IndexedEdgeSegment | null = null;
    let crossedDetail = false;
    let crossedDetailDistanceSvg = Number.POSITIVE_INFINITY;
    let bestCrossedDetail: IndexedEdgeSegment | null = null;

    if (includeDetail) {
      const detailPad = Math.max(1, detailCorridorSvg);
      const detailCandidates = this.detailTree.search(
        buildSegmentSearchBox(point, previousPoint, hasMoveSegment, detailPad)
      );

      for (const seg of detailCandidates) {
        const dist = distancePointToSegment(point.x, point.y, seg.ax, seg.ay, seg.bx, seg.by);
        const crossed =
          hasMoveSegment &&
          segmentsIntersect(
            previousPoint.x,
            previousPoint.y,
            point.x,
            point.y,
            seg.ax,
            seg.ay,
            seg.bx,
            seg.by
          );

        if (dist < detailDistanceSvg) {
          detailDistanceSvg = dist;
          bestDetail = seg;
        }
        if (crossed) {
          crossedDetail = true;
          if (dist < crossedDetailDistanceSvg) {
            crossedDetailDistanceSvg = dist;
            bestCrossedDetail = seg;
          }
        }
      }
    }

    const onOuterEdge = outerDistanceSvg <= outerCorridorSvg;
    const onRegularInner = !onOuterEdge && regularInnerDistanceSvg <= innerCorridorSvg;
    const onDetailInner = !onOuterEdge && includeDetail && detailDistanceSvg <= detailCorridorSvg;
    const onInnerEdge = onRegularInner || onDetailInner;
    const crossedInner = crossedRegularInner || crossedDetail;

    let innerWinner: IndexedEdgeSegment | null = null;
    let reportedInnerDistanceSvg = Math.min(regularInnerDistanceSvg, detailDistanceSvg);
    let isDetailContour = false;

    if (onRegularInner && onDetailInner) {
      if (detailDistanceSvg < regularInnerDistanceSvg) {
        innerWinner = bestDetail;
        reportedInnerDistanceSvg = detailDistanceSvg;
        isDetailContour = true;
      } else {
        innerWinner = bestRegularInner;
        reportedInnerDistanceSvg = regularInnerDistanceSvg;
      }
    } else if (onDetailInner) {
      innerWinner = bestDetail;
      reportedInnerDistanceSvg = detailDistanceSvg;
      isDetailContour = true;
    } else if (onRegularInner) {
      innerWinner = bestRegularInner;
      reportedInnerDistanceSvg = regularInnerDistanceSvg;
    } else if (
      crossedDetail &&
      (!crossedRegularInner || crossedDetailDistanceSvg < crossedRegularInnerDistanceSvg)
    ) {
      innerWinner = bestCrossedDetail;
      reportedInnerDistanceSvg = crossedDetailDistanceSvg;
      isDetailContour = true;
    } else if (crossedRegularInner) {
      innerWinner = bestCrossedRegularInner;
      reportedInnerDistanceSvg = crossedRegularInnerDistanceSvg;
    }

    let edgeTier: TactileEdgeTier | null = null;
    let winner: IndexedEdgeSegment | null = null;
    let reportedOuterDistanceSvg = outerDistanceSvg;
    if (onOuterEdge) {
      edgeTier = 'outer';
      winner = bestOuter;
      isDetailContour = false;
    } else if (crossedOuter) {
      edgeTier = 'outer';
      winner = bestCrossedOuter;
      reportedOuterDistanceSvg = crossedOuterDistanceSvg;
      isDetailContour = false;
    } else if (onInnerEdge || crossedInner) {
      edgeTier = 'inner';
      winner = innerWinner;
    }

    return {
      edgeTier,
      onOuterEdge,
      onInnerEdge,
      crossedOuter,
      crossedInner,
      distanceSvg: Math.min(reportedOuterDistanceSvg, reportedInnerDistanceSvg),
      outerDistanceSvg: reportedOuterDistanceSvg,
      innerDistanceSvg: reportedInnerDistanceSvg,
      contourId: winner ? winner.contourId : null,
      regionId: winner ? winner.regionId : null,
      contourPoints: winner ? winner.contourPoints : null,
      ...(isDetailContour ? { isDetailContour: true } : {}),
    };
  }

  clear(): void {
    this.tree.clear();
    this.detailTree.clear();
    this.outerContours = [];
    this.innerContours = [];
    this.detailContours = [];
  }
}

function buildPath2dFromElement(node: Element): Path2D | null {
  const tag = node.localName.toLowerCase();
  if (tag === 'path') {
    const d = node.getAttribute('d');
    if (!d || d.trim().length < 2) {
      return null;
    }
    try {
      return new Path2D(d);
    } catch {
      return null;
    }
  }
  if (tag === 'line') {
    const x1 = Number(node.getAttribute('x1') ?? '0');
    const y1 = Number(node.getAttribute('y1') ?? '0');
    const x2 = Number(node.getAttribute('x2') ?? '0');
    const y2 = Number(node.getAttribute('y2') ?? '0');
    if ([x1, y1, x2, y2].every(Number.isFinite)) {
      const path = new Path2D();
      path.moveTo(x1, y1);
      path.lineTo(x2, y2);
      return path;
    }
    return null;
  }
  if (tag === 'rect') {
    const x = Number(node.getAttribute('x') ?? '0');
    const y = Number(node.getAttribute('y') ?? '0');
    const w = Number(node.getAttribute('width') ?? '0');
    const h = Number(node.getAttribute('height') ?? '0');
    if ([x, y, w, h].every(Number.isFinite) && w > 0 && h > 0) {
      const path = new Path2D();
      path.rect(x, y, w, h);
      return path;
    }
    return null;
  }
  if (tag === 'circle') {
    const cx = Number(node.getAttribute('cx') ?? '0');
    const cy = Number(node.getAttribute('cy') ?? '0');
    const r = Number(node.getAttribute('r') ?? '0');
    if ([cx, cy, r].every(Number.isFinite) && r > 0) {
      const path = new Path2D();
      path.arc(cx, cy, r, 0, Math.PI * 2);
      return path;
    }
    return null;
  }
  if (tag === 'ellipse') {
    const cx = Number(node.getAttribute('cx') ?? '0');
    const cy = Number(node.getAttribute('cy') ?? '0');
    const rx = Number(node.getAttribute('rx') ?? '0');
    const ry = Number(node.getAttribute('ry') ?? '0');
    if ([cx, cy, rx, ry].every(Number.isFinite) && rx > 0 && ry > 0) {
      const path = new Path2D();
      path.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      return path;
    }
    return null;
  }
  if (tag === 'polygon' || tag === 'polyline') {
    const pts = parseNumberPairs(node.getAttribute('points') ?? '', 512);
    const first = pts[0];
    if (first && pts.length >= 2) {
      const path = new Path2D();
      path.moveTo(first.x, first.y);
      for (let j = 1; j < pts.length; j += 1) {
        const pt = pts[j];
        if (pt) {
          path.lineTo(pt.x, pt.y);
        }
      }
      if (tag === 'polygon') {
        path.closePath();
      }
      return path;
    }
  }
  return null;
}

/**
 * Extracts renderable 2-tier (`'outer' | 'inner'`) `Path2D` primitives, Bezier anchor samples,
 * and resolved semantic `region.id` mappings from sanitized SVG markup for 2D canvas stages
 * and Wonder Reel export while filtering out text, leader lines, legend boxes, and micro-noise.
 */
export function extractSvgPath2dPrimitives(
  svgMarkup: string,
  regions?: readonly SemanticRegion[],
  options: ExtractSvgPath2dOptions = {}
): SvgPath2dPrimitive[] {
  const result: SvgPath2dPrimitive[] = [];
  if (typeof DOMParser === 'undefined' || typeof Path2D === 'undefined') {
    return result;
  }

  const maxPrimitives = Math.max(1, Math.floor(options.maxPrimitives ?? 320));
  const maxAnchors = Math.max(2, Math.floor(options.maxAnchorsPerPrimitive ?? 6));

  try {
    const extracted = extractTactileEdgeContours(svgMarkup, undefined, regions);
    const combinedContours = [...extracted.allKeptContours, ...extracted.detailContours];
    const limit = Math.min(combinedContours.length, maxPrimitives);
    for (let i = 0; i < limit; i += 1) {
      const contour = combinedContours[i];
      if (!contour?.element) {
        continue;
      }
      const path = buildPath2dFromElement(contour.element);
      if (!path) {
        continue;
      }
      result.push({
        path,
        regionId: contour.regionId,
        anchors: sampleAnchors(contour.points, maxAnchors),
        isClosed: contour.isClosed,
        edgeTier: contour.edgeTier,
      });
    }
  } catch {
    return result;
  }

  return result;
}
