import type { SemanticRegion, SvgBBox, SvgPoint, SvgViewBox } from '@fingertip/shared';
import {
  buildPathIdToRegionMap,
  isSvgElementNonRendered,
  NON_RENDERED_SVG_TAGS,
  stripSanitizedSvgIdPrefix,
} from './svgDomUtils';

export const DEFAULT_TACTILE_FIELD_SIZE = 256;
const MIN_GRID_SIZE = 64;
const MAX_GRID_SIZE = 512;
const MAX_SVG_PARSE_CHARS = 1_500_000;
const MAX_PARSED_PRIMITIVES = 2_000;
const MAX_PATH_SUBPATHS = 64;
const MAX_SUBPATH_POINTS = 1_024;
const INF_CHAMFER = 1e9;
const INF_DIST = Number.POSITIVE_INFINITY;
const BACKGROUND_RECT_AREA_RATIO = 0.85;
const LIGHT_LUMINANCE_THRESHOLD = 0.9;
const HOST_LITTLE_ENDIAN = (new Uint8Array(new Uint16Array([1]).buffer).at(0) ?? 1) === 1;

const GEOMETRY_TAGS = new Set<string>([
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polygon',
  'polyline',
]);

const SKIP_SUBTREE_TAGS = new Set<string>([
  ...NON_RENDERED_SVG_TAGS,
  'text',
  'tspan',
  'foreignobject',
  'image',
  'use',
  'iframe',
  'object',
  'embed',
]);

const IDENTITY_MATRIX: AffineMatrix = [1, 0, 0, 1, 0, 0];

type AffineMatrix = readonly [number, number, number, number, number, number];

interface Subpath {
  readonly points: readonly SvgPoint[];
  readonly closed: boolean;
}

interface ParsedPrimitive {
  readonly tag: string;
  readonly subpaths: readonly Subpath[];
  readonly hasClosedSubpath: boolean;
  readonly bbox: SvgBBox;
  readonly area: number;
  readonly hasStroke: boolean;
  readonly strokeWidth: number;
  readonly hasFill: boolean;
  readonly explicitOuter: boolean;
  readonly explicitInner: boolean;
  readonly isMajorWall: boolean;
  readonly solidDome: boolean;
  readonly isHollowRing: boolean;
  readonly regionIndex: number;
  readonly candidateRegionIndices: readonly number[];
  readonly elementId: string | null;
}

interface InheritedSvgStyle {
  readonly tag: string;
  readonly nonRendered: boolean;
  readonly candidateRegionIndices: readonly number[];
  readonly edgeTier: 'outer' | 'inner' | null;
  readonly fill: string | null;
  readonly stroke: string | null;
  readonly strokeWidth: number | null;
  readonly opacity: number;
  readonly fillOpacity: number;
  readonly strokeOpacity: number;
  readonly matrix: AffineMatrix;
}

interface RegionMetric {
  readonly index: number;
  readonly region: SemanticRegion;
  readonly area: number;
  readonly effectiveArea: number;
  readonly diag: number;
  readonly isContour: boolean;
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

function clampGridSize(size?: number): number {
  if (!Number.isFinite(size)) {
    return DEFAULT_TACTILE_FIELD_SIZE;
  }
  return Math.min(MAX_GRID_SIZE, Math.max(MIN_GRID_SIZE, Math.round(size!)));
}

function normalizeViewBox(vb: SvgViewBox): SvgViewBox {
  const x = Number.isFinite(vb.x) ? vb.x : 0;
  const y = Number.isFinite(vb.y) ? vb.y : 0;
  const width = Number.isFinite(vb.width) && vb.width > 0 ? vb.width : 800;
  const height = Number.isFinite(vb.height) && vb.height > 0 ? vb.height : 800;
  return { x, y, width, height };
}

function multiplyMatrices(a: AffineMatrix, b: AffineMatrix): AffineMatrix {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

function applyMatrix(m: AffineMatrix, x: number, y: number): SvgPoint {
  return {
    x: m[0] * x + m[2] * y + m[4],
    y: m[1] * x + m[3] * y + m[5],
  };
}

function isIdentityMatrix(m: AffineMatrix): boolean {
  return (
    m[0] === 1 &&
    m[1] === 0 &&
    m[2] === 0 &&
    m[3] === 1 &&
    m[4] === 0 &&
    m[5] === 0
  );
}

function parseNumericList(raw: string, maxCount = 512): number[] {
  const out: number[] = [];
  const len = Math.min(raw.length, 32_768);
  let i = 0;

  while (i < len && out.length < maxCount) {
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

function parseTransformAttribute(raw: string | null): AffineMatrix {
  if (!raw || raw.trim().length === 0) {
    return IDENTITY_MATRIX;
  }
  let result: AffineMatrix = IDENTITY_MATRIX;
  const len = Math.min(raw.length, 2_048);
  let i = 0;

  while (i < len) {
    while (i < len && !((raw.charCodeAt(i) >= 65 && raw.charCodeAt(i) <= 90) || (raw.charCodeAt(i) >= 97 && raw.charCodeAt(i) <= 122))) {
      i += 1;
    }
    const nameStart = i;
    while (i < len && ((raw.charCodeAt(i) >= 65 && raw.charCodeAt(i) <= 90) || (raw.charCodeAt(i) >= 97 && raw.charCodeAt(i) <= 122))) {
      i += 1;
    }
    const name = raw.slice(nameStart, i).toLowerCase();
    while (i < len && raw.charCodeAt(i) !== 40) {
      i += 1;
    }
    if (i >= len) {
      break;
    }
    const argsStart = i + 1;
    const argsEnd = raw.indexOf(')', argsStart);
    if (argsEnd < 0) {
      break;
    }
    const args = parseNumericList(raw.slice(argsStart, argsEnd), 8);
    i = argsEnd + 1;

    if (name === 'translate' && args.length >= 1) {
      const tx = args.at(0) ?? 0;
      const ty = args.at(1) ?? 0;
      result = multiplyMatrices(result, [1, 0, 0, 1, tx, ty]);
    } else if (name === 'scale' && args.length >= 1) {
      const sx = args.at(0) ?? 1;
      const sy = args.at(1) ?? sx;
      result = multiplyMatrices(result, [sx, 0, 0, sy, 0, 0]);
    } else if (name === 'rotate' && args.length >= 1) {
      const angleRad = ((args.at(0) ?? 0) * Math.PI) / 180;
      const cos = Math.cos(angleRad);
      const sin = Math.sin(angleRad);
      const cx = args.at(1) ?? 0;
      const cy = args.at(2) ?? 0;
      if (cx !== 0 || cy !== 0) {
        result = multiplyMatrices(result, [1, 0, 0, 1, cx, cy]);
        result = multiplyMatrices(result, [cos, sin, -sin, cos, 0, 0]);
        result = multiplyMatrices(result, [1, 0, 0, 1, -cx, -cy]);
      } else {
        result = multiplyMatrices(result, [cos, sin, -sin, cos, 0, 0]);
      }
    } else if (name === 'skewx' && args.length >= 1) {
      const t = Math.tan(((args.at(0) ?? 0) * Math.PI) / 180);
      result = multiplyMatrices(result, [1, 0, t, 1, 0, 0]);
    } else if (name === 'skewy' && args.length >= 1) {
      const t = Math.tan(((args.at(0) ?? 0) * Math.PI) / 180);
      result = multiplyMatrices(result, [1, t, 0, 1, 0, 0]);
    } else if (name === 'matrix' && args.length >= 6) {
      result = multiplyMatrices(result, [
        args.at(0) ?? 1,
        args.at(1) ?? 0,
        args.at(2) ?? 0,
        args.at(3) ?? 1,
        args.at(4) ?? 0,
        args.at(5) ?? 0,
      ]);
    }
  }

  return result;
}

function parsePaintOpacity(raw: string | null, fallback: number): number {
  if (raw === null) {
    return fallback;
  }
  const parsed = Number(raw.trim());
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.min(1, Math.max(0, parsed));
}

function parsePositiveNumber(raw: string | null): number | null {
  if (raw === null) {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const cleaned = trimmed.endsWith('px') ? trimmed.slice(0, -2) : trimmed;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function isPaintVisible(paint: string | null, opacity: number): boolean {
  if (opacity <= 0.02 || !paint) {
    return false;
  }
  const lower = paint.trim().toLowerCase();
  return lower.length > 0 && lower !== 'none' && lower !== 'transparent';
}

function parseHexChannel(hex: string, offset: number, width: number): number {
  const slice = hex.slice(offset, offset + width);
  const val = Number.parseInt(width === 1 ? slice + slice : slice, 16);
  return Number.isFinite(val) ? val : 0;
}

function isLightOrWhiteColor(color: string | null): boolean {
  if (!color) {
    return false;
  }
  const lower = color.trim().toLowerCase();
  if (lower.length === 0 || lower === 'none' || lower === 'transparent' || lower === 'white') {
    return true;
  }
  if (lower.startsWith('#')) {
    const hex = lower.slice(1);
    let r = 0;
    let g = 0;
    let b = 0;
    let a = 1;
    if (hex.length === 3 || hex.length === 4) {
      r = parseHexChannel(hex, 0, 1);
      g = parseHexChannel(hex, 1, 1);
      b = parseHexChannel(hex, 2, 1);
      if (hex.length === 4) {
        a = parseHexChannel(hex, 3, 1) / 255;
      }
    } else if (hex.length === 6 || hex.length === 8) {
      r = parseHexChannel(hex, 0, 2);
      g = parseHexChannel(hex, 2, 2);
      b = parseHexChannel(hex, 4, 2);
      if (hex.length === 8) {
        a = parseHexChannel(hex, 6, 2) / 255;
      }
    } else {
      return false;
    }
    if (a <= 0.05) {
      return true;
    }
    const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    return luminance >= LIGHT_LUMINANCE_THRESHOLD;
  }
  if (lower.startsWith('rgb(') || lower.startsWith('rgba(')) {
    const nums = parseNumericList(lower, 4);
    if (nums.length >= 3) {
      const r = nums.at(0) ?? 0;
      const g = nums.at(1) ?? 0;
      const b = nums.at(2) ?? 0;
      const a = nums.at(3) ?? 1;
      if (a <= 0.05) {
        return true;
      }
      const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      return luminance >= LIGHT_LUMINANCE_THRESHOLD;
    }
  }
  return false;
}

function sampleCubicBezier(
  p0x: number,
  p0y: number,
  p1x: number,
  p1y: number,
  p2x: number,
  p2y: number,
  p3x: number,
  p3y: number,
  stepSvg: number,
  out: SvgPoint[]
): void {
  const approxLen =
    Math.hypot(p1x - p0x, p1y - p0y) +
    Math.hypot(p2x - p1x, p2y - p1y) +
    Math.hypot(p3x - p2x, p3y - p2y);
  const steps = Math.min(24, Math.max(4, Math.ceil(approxLen / Math.max(1, stepSvg))));
  for (let i = 1; i <= steps && out.length < MAX_SUBPATH_POINTS; i += 1) {
    const t = i / steps;
    const u = 1 - t;
    const u2 = u * u;
    const t2 = t * t;
    const x = u2 * u * p0x + 3 * u2 * t * p1x + 3 * u * t2 * p2x + t2 * t * p3x;
    const y = u2 * u * p0y + 3 * u2 * t * p1y + 3 * u * t2 * p2y + t2 * t * p3y;
    out.push({ x, y });
  }
}

function sampleQuadraticBezier(
  p0x: number,
  p0y: number,
  p1x: number,
  p1y: number,
  p2x: number,
  p2y: number,
  stepSvg: number,
  out: SvgPoint[]
): void {
  const approxLen = Math.hypot(p1x - p0x, p1y - p0y) + Math.hypot(p2x - p1x, p2y - p1y);
  const steps = Math.min(20, Math.max(4, Math.ceil(approxLen / Math.max(1, stepSvg))));
  for (let i = 1; i <= steps && out.length < MAX_SUBPATH_POINTS; i += 1) {
    const t = i / steps;
    const u = 1 - t;
    const x = u * u * p0x + 2 * u * t * p1x + t * t * p2x;
    const y = u * u * p0y + 2 * u * t * p1y + t * t * p2y;
    out.push({ x, y });
  }
}

function sampleEllipticalArc(
  x1: number,
  y1: number,
  rawRx: number,
  rawRy: number,
  xAxisRotDeg: number,
  largeArcFlag: number,
  sweepFlag: number,
  x2: number,
  y2: number,
  stepSvg: number,
  out: SvgPoint[]
): void {
  if (Math.hypot(x2 - x1, y2 - y1) < 1e-6) {
    return;
  }
  let rx = Math.abs(rawRx);
  let ry = Math.abs(rawRy);
  if (rx < 1e-6 || ry < 1e-6) {
    out.push({ x: x2, y: y2 });
    return;
  }

  const phi = (xAxisRotDeg * Math.PI) / 180;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);

  const dx2 = (x1 - x2) * 0.5;
  const dy2 = (y1 - y2) * 0.5;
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
  const coef = (largeArcFlag === sweepFlag ? -1 : 1) * Math.sqrt(num / den);
  const cxp = coef * ((rx * y1p) / ry);
  const cyp = coef * (-(ry * x1p) / rx);

  const cx = cosPhi * cxp - sinPhi * cyp + (x1 + x2) * 0.5;
  const cy = sinPhi * cxp + cosPhi * cyp + (y1 + y2) * 0.5;

  const vectorAngle = (ux: number, uy: number, vx: number, vy: number): number => {
    const dot = ux * vx + uy * vy;
    const len = Math.max(1e-9, Math.hypot(ux, uy) * Math.hypot(vx, vy));
    const clamped = Math.min(1, Math.max(-1, dot / len));
    const sign = ux * vy - uy * vx < 0 ? -1 : 1;
    return sign * Math.acos(clamped);
  };

  const ux = (x1p - cxp) / rx;
  const uy = (y1p - cyp) / ry;
  const vx = (-x1p - cxp) / rx;
  const vy = (-y1p - cyp) / ry;

  const startAngle = vectorAngle(1, 0, ux, uy);
  let deltaAngle = vectorAngle(ux, uy, vx, vy);
  if (sweepFlag === 0 && deltaAngle > 0) {
    deltaAngle -= Math.PI * 2;
  } else if (sweepFlag === 1 && deltaAngle < 0) {
    deltaAngle += Math.PI * 2;
  }

  const approxLen = Math.abs(deltaAngle) * Math.max(rx, ry);
  const steps = Math.min(36, Math.max(4, Math.ceil(approxLen / Math.max(1, stepSvg))));
  for (let i = 1; i <= steps && out.length < MAX_SUBPATH_POINTS; i += 1) {
    const angle = startAngle + (deltaAngle * i) / steps;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const x = cx + cosPhi * rx * cosA - sinPhi * ry * sinA;
    const y = cy + sinPhi * rx * cosA + cosPhi * ry * sinA;
    out.push({ x, y });
  }
}

/**
 * Linear-time SVG `<path d="...">` parser supporting all 20 SVG commands
 * (`M/m L/l H/h V/v C/c S/s Q/q T/t A/a Z/z`) with zero regex backtracking.
 */
function parseSvgPathData(d: string, stepSvg: number): Subpath[] {
  const subpaths: Subpath[] = [];
  const len = Math.min(d.length, 100_000);
  let i = 0;

  const skipSeparators = (): void => {
    while (i < len) {
      const c = d.charCodeAt(i);
      if (c === 32 || c === 9 || c === 10 || c === 13 || c === 44) {
        i += 1;
      } else {
        break;
      }
    }
  };

  const isCommandChar = (code: number): boolean =>
    (code >= 65 && code <= 90) || (code >= 97 && code <= 122);

  const readNumber = (): number | null => {
    skipSeparators();
    if (i >= len) {
      return null;
    }
    const first = d.charCodeAt(i);
    if (!((first >= 48 && first <= 57) || first === 45 || first === 43 || first === 46)) {
      return null;
    }
    const start = i;
    i += 1;
    let seenDot = first === 46;
    let seenExp = false;

    while (i < len) {
      const c = d.charCodeAt(i);
      if (c >= 48 && c <= 57) {
        i += 1;
      } else if (c === 46 && !seenDot && !seenExp) {
        seenDot = true;
        i += 1;
      } else if ((c === 101 || c === 69) && !seenExp) {
        seenExp = true;
        i += 1;
        if (i < len) {
          const next = d.charCodeAt(i);
          if (next === 43 || next === 45) {
            i += 1;
          }
        }
      } else {
        break;
      }
    }
    const parsed = Number(d.slice(start, i));
    return Number.isFinite(parsed) ? parsed : null;
  };

  const readArcFlag = (): number | null => {
    skipSeparators();
    if (i >= len) {
      return null;
    }
    const c = d.charCodeAt(i);
    if (c === 48 || c === 49) {
      i += 1;
      return c - 48;
    }
    return null;
  };

  let curX = 0;
  let curY = 0;
  let startX = 0;
  let startY = 0;
  let lastCtrlX = 0;
  let lastCtrlY = 0;
  let prevCmd = '';
  let activeCmd = '';
  let currentPts: SvgPoint[] = [];

  const flushSubpath = (closed: boolean): void => {
    if (currentPts.length >= 2 && subpaths.length < MAX_PATH_SUBPATHS) {
      subpaths.push({ points: currentPts, closed });
    }
    currentPts = [];
  };

  while (i < len && subpaths.length < MAX_PATH_SUBPATHS) {
    skipSeparators();
    if (i >= len) {
      break;
    }
    const ch = d.charCodeAt(i);
    if (isCommandChar(ch)) {
      activeCmd = d.charAt(i);
      i += 1;
    } else if (activeCmd.length === 0) {
      break;
    }

    const cmd = activeCmd;
    const lower = cmd.toLowerCase();
    const rel = cmd === lower;

    if (lower === 'z') {
      if (currentPts.length > 0) {
        curX = startX;
        curY = startY;
        flushSubpath(true);
      }
      prevCmd = cmd;
      activeCmd = '';
      continue;
    }

    if (lower === 'm') {
      const nx = readNumber();
      const ny = readNumber();
      if (nx === null || ny === null) {
        break;
      }
      flushSubpath(false);
      curX = rel ? curX + nx : nx;
      curY = rel ? curY + ny : ny;
      startX = curX;
      startY = curY;
      currentPts = [{ x: curX, y: curY }];
      prevCmd = cmd;
      // Per SVG spec, subsequent coordinate pairs after M/m are implicit L/l.
      activeCmd = rel ? 'l' : 'L';
      continue;
    }

    if (lower === 'l') {
      const nx = readNumber();
      const ny = readNumber();
      if (nx === null || ny === null) {
        break;
      }
      curX = rel ? curX + nx : nx;
      curY = rel ? curY + ny : ny;
      if (currentPts.length === 0) {
        currentPts.push({ x: curX, y: curY });
      } else if (currentPts.length < MAX_SUBPATH_POINTS) {
        currentPts.push({ x: curX, y: curY });
      }
      prevCmd = cmd;
      continue;
    }

    if (lower === 'h') {
      const nx = readNumber();
      if (nx === null) {
        break;
      }
      curX = rel ? curX + nx : nx;
      if (currentPts.length < MAX_SUBPATH_POINTS) {
        currentPts.push({ x: curX, y: curY });
      }
      prevCmd = cmd;
      continue;
    }

    if (lower === 'v') {
      const ny = readNumber();
      if (ny === null) {
        break;
      }
      curY = rel ? curY + ny : ny;
      if (currentPts.length < MAX_SUBPATH_POINTS) {
        currentPts.push({ x: curX, y: curY });
      }
      prevCmd = cmd;
      continue;
    }

    if (lower === 'c') {
      const x1 = readNumber();
      const y1 = readNumber();
      const x2 = readNumber();
      const y2 = readNumber();
      const x = readNumber();
      const y = readNumber();
      if (x1 === null || y1 === null || x2 === null || y2 === null || x === null || y === null) {
        break;
      }
      const p1x = rel ? curX + x1 : x1;
      const p1y = rel ? curY + y1 : y1;
      const p2x = rel ? curX + x2 : x2;
      const p2y = rel ? curY + y2 : y2;
      const px = rel ? curX + x : x;
      const py = rel ? curY + y : y;
      sampleCubicBezier(curX, curY, p1x, p1y, p2x, p2y, px, py, stepSvg, currentPts);
      lastCtrlX = p2x;
      lastCtrlY = p2y;
      curX = px;
      curY = py;
      prevCmd = cmd;
      continue;
    }

    if (lower === 's') {
      const x2 = readNumber();
      const y2 = readNumber();
      const x = readNumber();
      const y = readNumber();
      if (x2 === null || y2 === null || x === null || y === null) {
        break;
      }
      const prevLower = prevCmd.toLowerCase();
      const p1x = prevLower === 'c' || prevLower === 's' ? 2 * curX - lastCtrlX : curX;
      const p1y = prevLower === 'c' || prevLower === 's' ? 2 * curY - lastCtrlY : curY;
      const p2x = rel ? curX + x2 : x2;
      const p2y = rel ? curY + y2 : y2;
      const px = rel ? curX + x : x;
      const py = rel ? curY + y : y;
      sampleCubicBezier(curX, curY, p1x, p1y, p2x, p2y, px, py, stepSvg, currentPts);
      lastCtrlX = p2x;
      lastCtrlY = p2y;
      curX = px;
      curY = py;
      prevCmd = cmd;
      continue;
    }

    if (lower === 'q') {
      const x1 = readNumber();
      const y1 = readNumber();
      const x = readNumber();
      const y = readNumber();
      if (x1 === null || y1 === null || x === null || y === null) {
        break;
      }
      const p1x = rel ? curX + x1 : x1;
      const p1y = rel ? curY + y1 : y1;
      const px = rel ? curX + x : x;
      const py = rel ? curY + y : y;
      sampleQuadraticBezier(curX, curY, p1x, p1y, px, py, stepSvg, currentPts);
      lastCtrlX = p1x;
      lastCtrlY = p1y;
      curX = px;
      curY = py;
      prevCmd = cmd;
      continue;
    }

    if (lower === 't') {
      const x = readNumber();
      const y = readNumber();
      if (x === null || y === null) {
        break;
      }
      const prevLower = prevCmd.toLowerCase();
      const p1x = prevLower === 'q' || prevLower === 't' ? 2 * curX - lastCtrlX : curX;
      const p1y = prevLower === 'q' || prevLower === 't' ? 2 * curY - lastCtrlY : curY;
      const px = rel ? curX + x : x;
      const py = rel ? curY + y : y;
      sampleQuadraticBezier(curX, curY, p1x, p1y, px, py, stepSvg, currentPts);
      lastCtrlX = p1x;
      lastCtrlY = p1y;
      curX = px;
      curY = py;
      prevCmd = cmd;
      continue;
    }

    if (lower === 'a') {
      const rx = readNumber();
      const ry = readNumber();
      const xRot = readNumber();
      const largeArc = readArcFlag();
      const sweep = readArcFlag();
      const x = readNumber();
      const y = readNumber();
      if (
        rx === null ||
        ry === null ||
        xRot === null ||
        largeArc === null ||
        sweep === null ||
        x === null ||
        y === null
      ) {
        break;
      }
      const px = rel ? curX + x : x;
      const py = rel ? curY + y : y;
      sampleEllipticalArc(curX, curY, rx, ry, xRot, largeArc, sweep, px, py, stepSvg, currentPts);
      curX = px;
      curY = py;
      prevCmd = cmd;
      continue;
    }

    break;
  }

  flushSubpath(false);
  return subpaths;
}

function sampleCircleOrEllipse(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  stepSvg: number
): Subpath {
  const approxCirc = Math.PI * 2 * Math.max(rx, ry);
  const segs = Math.min(64, Math.max(16, Math.ceil(approxCirc / Math.max(1, stepSvg))));
  const pts: SvgPoint[] = [];
  for (let i = 0; i < segs; i += 1) {
    const theta = (i / segs) * Math.PI * 2;
    pts.push({
      x: cx + rx * Math.cos(theta),
      y: cy + ry * Math.sin(theta),
    });
  }
  return { points: pts, closed: true };
}

function buildGeometrySubpaths(
  tag: string,
  getAttr: (name: string) => string | null,
  stepSvg: number
): Subpath[] {
  if (tag === 'path') {
    const d = getAttr('d');
    if (!d || d.trim().length < 2) {
      return [];
    }
    return parseSvgPathData(d, stepSvg);
  }
  if (tag === 'rect') {
    const x = Number(getAttr('x') ?? '0');
    const y = Number(getAttr('y') ?? '0');
    const w = Number(getAttr('width') ?? '0');
    const h = Number(getAttr('height') ?? '0');
    if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) {
      return [];
    }
    return [
      {
        points: [
          { x, y },
          { x: x + w, y },
          { x: x + w, y: y + h },
          { x, y: y + h },
        ],
        closed: true,
      },
    ];
  }
  if (tag === 'circle') {
    const cx = Number(getAttr('cx') ?? '0');
    const cy = Number(getAttr('cy') ?? '0');
    const r = Number(getAttr('r') ?? '0');
    if (![cx, cy, r].every(Number.isFinite) || r <= 0) {
      return [];
    }
    return [sampleCircleOrEllipse(cx, cy, r, r, stepSvg)];
  }
  if (tag === 'ellipse') {
    const cx = Number(getAttr('cx') ?? '0');
    const cy = Number(getAttr('cy') ?? '0');
    const rx = Number(getAttr('rx') ?? '0');
    const ry = Number(getAttr('ry') ?? '0');
    if (![cx, cy, rx, ry].every(Number.isFinite) || rx <= 0 || ry <= 0) {
      return [];
    }
    return [sampleCircleOrEllipse(cx, cy, rx, ry, stepSvg)];
  }
  if (tag === 'line') {
    const x1 = Number(getAttr('x1') ?? '0');
    const y1 = Number(getAttr('y1') ?? '0');
    const x2 = Number(getAttr('x2') ?? '0');
    const y2 = Number(getAttr('y2') ?? '0');
    if (![x1, y1, x2, y2].every(Number.isFinite)) {
      return [];
    }
    return [{ points: [{ x: x1, y: y1 }, { x: x2, y: y2 }], closed: false }];
  }
  if (tag === 'polygon' || tag === 'polyline') {
    const raw = getAttr('points') ?? '';
    const nums = parseNumericList(raw, MAX_SUBPATH_POINTS * 2);
    const minStepSq = (stepSvg * 0.4) * (stepSvg * 0.4);
    const pts: SvgPoint[] = [];
    let lastX = Number.NaN;
    let lastY = Number.NaN;
    for (let i = 0; i + 1 < nums.length; i += 2) {
      const px = nums.at(i);
      const py = nums.at(i + 1);
      if (px !== undefined && py !== undefined) {
        if (
          pts.length === 0 ||
          i + 2 >= nums.length ||
          (px - lastX) * (px - lastX) + (py - lastY) * (py - lastY) >= minStepSq
        ) {
          pts.push({ x: px, y: py });
          lastX = px;
          lastY = py;
        }
      }
    }
    if (pts.length < 2) {
      return [];
    }
    return [{ points: pts, closed: tag === 'polygon' }];
  }
  return [];
}

function transformSubpathsAndComputeBBox(
  rawSubpaths: readonly Subpath[],
  matrix: AffineMatrix
): { subpaths: Subpath[]; bbox: SvgBBox } | null {
  const identity = isIdentityMatrix(matrix);
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  const transformed: Subpath[] = [];

  for (const sp of rawSubpaths) {
    if (sp.points.length < 2) {
      continue;
    }
    const pts: SvgPoint[] = [];
    for (const pt of sp.points) {
      const p = identity ? pt : applyMatrix(matrix, pt.x, pt.y);
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) {
        continue;
      }
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
      pts.push(p);
    }
    if (pts.length >= 2) {
      transformed.push({ points: pts, closed: sp.closed });
    }
  }

  if (transformed.length === 0 || !Number.isFinite(minX)) {
    return null;
  }
  return {
    subpaths: transformed,
    bbox: { minX, minY, maxX, maxY },
  };
}

function isExplicitOuterId(elementId: string | null): boolean {
  if (!elementId) {
    return false;
  }
  const lower = elementId.toLowerCase();
  return (
    lower.includes('outer') ||
    lower.includes('silhouette') ||
    lower.includes('body_outline') ||
    lower.includes('contour')
  );
}

function isExplicitInnerId(elementId: string | null): boolean {
  if (!elementId) {
    return false;
  }
  const lower = elementId.toLowerCase();
  return lower.includes('_inner_') || lower.includes('-inner-') || lower.startsWith('inner_');
}

function isBackgroundElementId(elementId: string | null): boolean {
  if (!elementId) {
    return false;
  }
  const lower = elementId.toLowerCase();
  return lower.endsWith('_canvas_bg') || lower === 'canvas_bg' || lower.endsWith('_background');
}

function buildPathIdToRegionIndicesMap(
  regions: readonly SemanticRegion[],
  regionIndexById: ReadonlyMap<string, number>
): Map<string, number[]> {
  const map = new Map<string, number[]>();
  const addEntry = (key: string, idx: number): void => {
    const existing = map.get(key);
    if (existing) {
      if (!existing.includes(idx)) {
        existing.push(idx);
      }
    } else {
      map.set(key, [idx]);
    }
  };

  // Preserve buildPathIdToRegionMap's region.id + full/stripped pathId normalization while retaining ALL sharing regions.
  const baseMap = buildPathIdToRegionMap(regions);
  for (const [key, regionId] of baseMap) {
    const idx = regionIndexById.get(regionId);
    if (idx !== undefined) {
      addEntry(key, idx);
    }
  }

  for (let i = 0; i < regions.length; i += 1) {
    const region = regions.at(i)!;
    if (region.role === 'non_rendered') {
      continue;
    }
    const regionId = region.id.trim();
    if (regionId.length > 0) {
      addEntry(regionId, i);
    }
    for (const rawPathId of region.pathIds) {
      const pathId = rawPathId.trim();
      if (pathId.length === 0) {
        continue;
      }
      addEntry(pathId, i);
      const stripped = stripSanitizedSvgIdPrefix(pathId);
      if (stripped !== pathId) {
        addEntry(stripped, i);
      }
    }
  }
  return map;
}

function computeNextStyle(
  parent: InheritedSvgStyle,
  tag: string,
  getAttr: (name: string) => string | null,
  pathIdToRegionIndices: ReadonlyMap<string, readonly number[]>
): InheritedSvgStyle {
  const display = getAttr('display')?.trim().toLowerCase();
  const visibility = getAttr('visibility')?.trim().toLowerCase();
  const nonRenderedAttr = getAttr('data-non-rendered')?.trim().toLowerCase();
  const nonRendered =
    parent.nonRendered ||
    SKIP_SUBTREE_TAGS.has(tag) ||
    display === 'none' ||
    visibility === 'hidden' ||
    nonRenderedAttr === 'true';

  const dataRegion = getAttr('data-region-id')?.trim() ?? '';
  const idAttr = getAttr('id')?.trim() ?? '';
  let candidateRegionIndices = parent.candidateRegionIndices;
  if (dataRegion.length > 0) {
    const matched =
      pathIdToRegionIndices.get(dataRegion) ??
      pathIdToRegionIndices.get(stripSanitizedSvgIdPrefix(dataRegion));
    if (matched && matched.length > 0) {
      candidateRegionIndices = matched;
    }
  }
  if (idAttr.length > 0) {
    const matched =
      pathIdToRegionIndices.get(idAttr) ??
      pathIdToRegionIndices.get(stripSanitizedSvgIdPrefix(idAttr));
    if (matched && matched.length > 0) {
      candidateRegionIndices = matched;
    }
  }

  const ownEdgeTierRaw = getAttr('data-ft-edge-tier')?.trim().toLowerCase();
  const edgeTier: 'outer' | 'inner' | null =
    ownEdgeTierRaw === 'outer' || ownEdgeTierRaw === 'inner'
      ? ownEdgeTierRaw
      : parent.edgeTier;

  const ownFill = getAttr('fill');
  const ownStroke = getAttr('stroke');
  const ownStrokeWidth = parsePositiveNumber(getAttr('stroke-width'));
  const ownOpacity = parsePaintOpacity(getAttr('opacity'), 1);
  const ownFillOpacity = parsePaintOpacity(getAttr('fill-opacity'), parent.fillOpacity);
  const ownStrokeOpacity = parsePaintOpacity(getAttr('stroke-opacity'), parent.strokeOpacity);
  const localTransform = parseTransformAttribute(getAttr('transform'));
  const matrix = isIdentityMatrix(localTransform)
    ? parent.matrix
    : multiplyMatrices(parent.matrix, localTransform);

  return {
    tag,
    nonRendered,
    candidateRegionIndices,
    edgeTier,
    fill: ownFill !== null ? ownFill : parent.fill,
    stroke: ownStroke !== null ? ownStroke : parent.stroke,
    strokeWidth: ownStrokeWidth !== null ? ownStrokeWidth : parent.strokeWidth,
    opacity: parent.opacity * ownOpacity,
    fillOpacity: ownFillOpacity,
    strokeOpacity: ownStrokeOpacity,
    matrix,
  };
}

function tryCreatePrimitive(
  tag: string,
  style: InheritedSvgStyle,
  getAttr: (name: string) => string | null,
  viewBoxArea: number,
  stepSvg: number,
  regionMetrics: readonly RegionMetric[]
): ParsedPrimitive | null {
  if (style.nonRendered || !GEOMETRY_TAGS.has(tag)) {
    return null;
  }

  const effectiveFill = style.fill ?? '#000000';
  const effectiveStroke = style.stroke;
  const hasFill =
    tag !== 'line' && isPaintVisible(effectiveFill, style.opacity * style.fillOpacity);
  const hasStroke = isPaintVisible(effectiveStroke, style.opacity * style.strokeOpacity);
  if (!hasFill && !hasStroke) {
    return null;
  }

  const rawSubpaths = buildGeometrySubpaths(tag, getAttr, stepSvg);
  if (rawSubpaths.length === 0) {
    return null;
  }

  const transformed = transformSubpathsAndComputeBBox(rawSubpaths, style.matrix);
  if (!transformed) {
    return null;
  }

  const { subpaths, bbox } = transformed;
  const area = Math.max(0, (bbox.maxX - bbox.minX) * (bbox.maxY - bbox.minY));
  const elementId = getAttr('id')?.trim() || null;

  // Strictly skip full-canvas light/white background <rect>s covering >= 85% of the viewBox.
  if (
    tag === 'rect' &&
    area >= viewBoxArea * BACKGROUND_RECT_AREA_RATIO &&
    (isLightOrWhiteColor(effectiveFill) || isBackgroundElementId(elementId))
  ) {
    return null;
  }

  const hasClosedSubpath = subpaths.some((sp) => sp.closed && sp.points.length >= 3);
  const exclusiveRegionIndex =
    style.candidateRegionIndices.length === 1 ? (style.candidateRegionIndices.at(0) ?? -1) : -1;

  const strokeWidth = hasStroke ? (style.strokeWidth ?? 1) : 0;
  const edgeTierAttr = getAttr('data-ft-edge-tier')?.trim().toLowerCase() ?? style.edgeTier ?? null;
  const dataRole = getAttr('data-role')?.trim().toLowerCase() ?? '';
  const isBrailleDot = dataRole === 'braille-dot';
  const isBrailleSocket = dataRole === 'braille-socket';
  const isBrailleDivider = dataRole === 'braille-divider';

  const explicitOuter =
    isBrailleDot ||
    edgeTierAttr === 'outer' ||
    (edgeTierAttr !== 'inner' && !isBrailleSocket && !isBrailleDivider && isExplicitOuterId(elementId));
  const explicitInner =
    !explicitOuter &&
    (isBrailleSocket ||
      isBrailleDivider ||
      edgeTierAttr === 'inner' ||
      isExplicitInnerId(elementId));

  const regionMetric =
    exclusiveRegionIndex >= 0 ? (regionMetrics.at(exclusiveRegionIndex) ?? null) : null;
  const isMajorWall =
    explicitOuter ||
    (!explicitInner &&
      (strokeWidth >= 3.5 ||
        (regionMetric?.isContour ?? false) ||
        (!hasStroke && hasFill && area >= viewBoxArea * 0.04)));

  return {
    tag,
    subpaths,
    hasClosedSubpath,
    bbox,
    area,
    hasStroke,
    strokeWidth,
    hasFill,
    explicitOuter,
    explicitInner,
    isMajorWall,
    solidDome: isBrailleDot,
    isHollowRing: isBrailleSocket,
    regionIndex: exclusiveRegionIndex,
    candidateRegionIndices: style.candidateRegionIndices,
    elementId,
  };
}

function extractPrimitivesFromDom(
  svgEl: SVGSVGElement,
  viewBoxArea: number,
  stepSvg: number,
  pathIdToRegionIndices: ReadonlyMap<string, readonly number[]>,
  regionMetrics: readonly RegionMetric[]
): ParsedPrimitive[] {
  const out: ParsedPrimitive[] = [];
  const rootStyle: InheritedSvgStyle = {
    tag: 'svg',
    nonRendered: false,
    candidateRegionIndices: [],
    edgeTier: null,
    fill: svgEl.getAttribute('fill'),
    stroke: svgEl.getAttribute('stroke'),
    strokeWidth: parsePositiveNumber(svgEl.getAttribute('stroke-width')),
    opacity: parsePaintOpacity(svgEl.getAttribute('opacity'), 1),
    fillOpacity: parsePaintOpacity(svgEl.getAttribute('fill-opacity'), 1),
    strokeOpacity: parsePaintOpacity(svgEl.getAttribute('stroke-opacity'), 1),
    matrix: IDENTITY_MATRIX,
  };

  const walk = (parentEl: Element, parentStyle: InheritedSvgStyle): void => {
    const children = parentEl.children;
    for (let i = 0; i < children.length && out.length < MAX_PARSED_PRIMITIVES; i += 1) {
      const child = children.item(i);
      if (!child || isSvgElementNonRendered(child, svgEl)) {
        continue;
      }
      const tag = child.localName.toLowerCase();
      if (SKIP_SUBTREE_TAGS.has(tag)) {
        continue;
      }
      const getAttr = (name: string): string | null => child.getAttribute(name);
      const nextStyle = computeNextStyle(parentStyle, tag, getAttr, pathIdToRegionIndices);
      if (nextStyle.nonRendered) {
        continue;
      }
      if (GEOMETRY_TAGS.has(tag)) {
        const prim = tryCreatePrimitive(
          tag,
          nextStyle,
          getAttr,
          viewBoxArea,
          stepSvg,
          regionMetrics
        );
        if (prim) {
          out.push(prim);
        }
      } else if (child.children.length > 0) {
        walk(child, nextStyle);
      }
    }
  };

  walk(svgEl, rootStyle);
  return out;
}

function parseTagAttributes(rawAttrs: string): Map<string, string> {
  const attrs = new Map<string, string>();
  const len = rawAttrs.length;
  let i = 0;

  while (i < len) {
    while (i < len && rawAttrs.charCodeAt(i) <= 32) {
      i += 1;
    }
    if (i >= len || rawAttrs.charCodeAt(i) === 47) {
      break;
    }
    const nameStart = i;
    while (i < len) {
      const c = rawAttrs.charCodeAt(i);
      if (c <= 32 || c === 61 || c === 47) {
        break;
      }
      i += 1;
    }
    const name = rawAttrs.slice(nameStart, i).toLowerCase();
    while (i < len && rawAttrs.charCodeAt(i) <= 32) {
      i += 1;
    }
    if (i >= len || rawAttrs.charCodeAt(i) !== 61) {
      continue;
    }
    i += 1; // skip '='
    while (i < len && rawAttrs.charCodeAt(i) <= 32) {
      i += 1;
    }
    if (i >= len) {
      break;
    }
    const quote = rawAttrs.charCodeAt(i);
    if (quote === 34 || quote === 39) {
      i += 1;
      const valStart = i;
      const valEnd = rawAttrs.indexOf(quote === 34 ? '"' : "'", valStart);
      if (valEnd < 0) {
        break;
      }
      if (name.length > 0) {
        attrs.set(name, rawAttrs.slice(valStart, valEnd));
      }
      i = valEnd + 1;
    } else {
      const valStart = i;
      while (i < len && rawAttrs.charCodeAt(i) > 32) {
        i += 1;
      }
      if (name.length > 0) {
        attrs.set(name, rawAttrs.slice(valStart, i));
      }
    }
  }
  return attrs;
}

/**
 * Linear-time zero-regex-backtracking SVG markup scanner used as a deterministic
 * pure-JS geometry extractor when no DOM SVGSVGElement is attached (e.g. Node/Vitest).
 */
function extractPrimitivesFromMarkup(
  svgMarkup: string,
  viewBoxArea: number,
  stepSvg: number,
  pathIdToRegionIndices: ReadonlyMap<string, readonly number[]>,
  regionMetrics: readonly RegionMetric[]
): ParsedPrimitive[] {
  const out: ParsedPrimitive[] = [];
  if (svgMarkup.length === 0 || svgMarkup.length > MAX_SVG_PARSE_CHARS) {
    return out;
  }

  const stack: InheritedSvgStyle[] = [
    {
      tag: 'root',
      nonRendered: false,
      candidateRegionIndices: [],
      edgeTier: null,
      fill: null,
      stroke: null,
      strokeWidth: null,
      opacity: 1,
      fillOpacity: 1,
      strokeOpacity: 1,
      matrix: IDENTITY_MATRIX,
    },
  ];

  const len = svgMarkup.length;
  let i = 0;

  while (i < len && out.length < MAX_PARSED_PRIMITIVES) {
    const lt = svgMarkup.indexOf('<', i);
    if (lt < 0 || lt + 1 >= len) {
      break;
    }

    const nextCode = svgMarkup.charCodeAt(lt + 1);
    // Comment <!-- ... -->
    if (nextCode === 33 && svgMarkup.startsWith('<!--', lt)) {
      const closeComment = svgMarkup.indexOf('-->', lt + 4);
      if (closeComment < 0) {
        break;
      }
      i = closeComment + 3;
      continue;
    }
    // Declaration or processing instruction (<!... or <?...)
    if (nextCode === 33 || nextCode === 63) {
      const closeDecl = svgMarkup.indexOf('>', lt + 2);
      if (closeDecl < 0) {
        break;
      }
      i = closeDecl + 1;
      continue;
    }

    // Closing tag </tag>
    if (nextCode === 47) {
      const closeTagEnd = svgMarkup.indexOf('>', lt + 2);
      if (closeTagEnd < 0) {
        break;
      }
      const closeName = svgMarkup.slice(lt + 2, closeTagEnd).trim().toLowerCase();
      for (let s = stack.length - 1; s >= 1; s -= 1) {
        if (stack.at(s)?.tag === closeName) {
          stack.length = s;
          break;
        }
      }
      i = closeTagEnd + 1;
      continue;
    }

    // Opening or self-closing tag: scan to closing '>' outside quotes
    let pos = lt + 1;
    let inQuote = 0;
    while (pos < len) {
      const c = svgMarkup.charCodeAt(pos);
      if (inQuote !== 0) {
        if (c === inQuote) {
          inQuote = 0;
        }
      } else if (c === 34 || c === 39) {
        inQuote = c;
      } else if (c === 62) {
        break;
      }
      pos += 1;
    }
    if (pos >= len) {
      break;
    }

    const rawInside = svgMarkup.slice(lt + 1, pos);
    const selfClosing = rawInside.trimEnd().endsWith('/');
    const content = selfClosing ? rawInside.trimEnd().slice(0, -1) : rawInside;

    let nameEnd = 0;
    while (nameEnd < content.length && content.charCodeAt(nameEnd) > 32) {
      nameEnd += 1;
    }
    const rawTag = content.slice(0, nameEnd).toLowerCase();
    const colonIdx = rawTag.indexOf(':');
    const tag = colonIdx >= 0 ? rawTag.slice(colonIdx + 1) : rawTag;
    const parentStyle = stack.at(stack.length - 1)!;

    const attrs = parseTagAttributes(content.slice(nameEnd));
    const getAttr = (name: string): string | null => attrs.get(name) ?? null;
    const nextStyle = computeNextStyle(parentStyle, tag, getAttr, pathIdToRegionIndices);

    if (!nextStyle.nonRendered && GEOMETRY_TAGS.has(tag)) {
      const prim = tryCreatePrimitive(
        tag,
        nextStyle,
        getAttr,
        viewBoxArea,
        stepSvg,
        regionMetrics
      );
      if (prim) {
        out.push(prim);
      }
    }

    if (!selfClosing && stack.length < 64) {
      stack.push(nextStyle);
    }

    i = pos + 1;
  }

  return out;
}

/**
 * Calibrates 2-tier outer major walls vs subtle inner lines across plate styles:
 * - Explicit outer/inner tags (`data-ft-edge-tier`, `*_outer_*`, `*_inner_*`) always win.
 * - Heavy-outer / thin-inner silhouette plates (e.g. 10px outer vs 3.5px inner on heart/guitar)
 *   promote only the heavy outer stroke tier to major walls.
 * - Thin-scale live Espresso diagrams (`maxStrokeWidth <= 3.25`) promote their top contour tier.
 */
function calibrateMajorWalls(primitives: ParsedPrimitive[]): ParsedPrimitive[] {
  let maxStrokeWidth = 0;
  let minStrokeWidth = Number.POSITIVE_INFINITY;
  for (const prim of primitives) {
    if (prim.hasStroke && prim.strokeWidth > 0) {
      if (prim.strokeWidth > maxStrokeWidth) maxStrokeWidth = prim.strokeWidth;
      if (prim.strokeWidth < minStrokeWidth) minStrokeWidth = prim.strokeWidth;
    }
  }
  if (maxStrokeWidth <= 0) {
    return primitives;
  }

  const hasTwoTierStrokes =
    maxStrokeWidth >= 7 &&
    Number.isFinite(minStrokeWidth) &&
    minStrokeWidth > 0 &&
    maxStrokeWidth >= minStrokeWidth * 1.9;
  const isThinScalePlate = maxStrokeWidth <= 3.25;

  return primitives.map((prim) => {
    if (prim.explicitOuter) {
      return prim.isMajorWall ? prim : { ...prim, isMajorWall: true };
    }
    if (prim.explicitInner) {
      return prim.isMajorWall ? { ...prim, isMajorWall: false } : prim;
    }
    if (hasTwoTierStrokes) {
      const heavy = prim.hasStroke && prim.strokeWidth >= Math.max(3.5, maxStrokeWidth * 0.6);
      return heavy === prim.isMajorWall ? prim : { ...prim, isMajorWall: heavy };
    }
    if (isThinScalePlate) {
      const adaptiveThreshold = Math.max(2.6, maxStrokeWidth * 0.9);
      if (!prim.isMajorWall && prim.hasStroke && prim.strokeWidth >= adaptiveThreshold) {
        return { ...prim, isMajorWall: true };
      }
    }
    return prim;
  });
}

/**
 * Clips a 2D line segment to `[minX, maxX] x [minY, maxY]` using Liang-Barsky
 * so extreme off-canvas coordinates never cause excessive Bresenham steps.
 */
function clipSegmentToBounds(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number
): [number, number, number, number] | null {
  const dx = x1 - x0;
  const dy = y1 - y0;
  let t0 = 0;
  let t1 = 1;

  const checks: ReadonlyArray<readonly [number, number]> = [
    [-dx, x0 - minX],
    [dx, maxX - x0],
    [-dy, y0 - minY],
    [dy, maxY - y0],
  ];

  for (const [p, q] of checks) {
    if (Math.abs(p) < 1e-12) {
      if (q < 0) {
        return null;
      }
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return null;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return null;
        if (r < t1) t1 = r;
      }
    }
  }

  return [x0 + t0 * dx, y0 + t0 * dy, x0 + t1 * dx, y0 + t1 * dy];
}

function rasterizeSegmentBresenham(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  gridW: number,
  gridH: number,
  radiusCells: number,
  paintPixel: (idx: number) => void
): void {
  const clipped = clipSegmentToBounds(
    x0,
    y0,
    x1,
    y1,
    -radiusCells - 1,
    -radiusCells - 1,
    gridW + radiusCells,
    gridH + radiusCells
  );
  if (!clipped) {
    return;
  }

  let gx = Math.floor(clipped[0]);
  let gy = Math.floor(clipped[1]);
  const endX = Math.floor(clipped[2]);
  const endY = Math.floor(clipped[3]);

  const dx = Math.abs(endX - gx);
  const dy = Math.abs(endY - gy);
  const sx = gx < endX ? 1 : -1;
  const sy = gy < endY ? 1 : -1;
  let err = dx - dy;

  const stamp = (cx: number, cy: number): void => {
    if (radiusCells <= 0) {
      if (cx >= 0 && cx < gridW && cy >= 0 && cy < gridH) {
        paintPixel(cy * gridW + cx);
      }
      return;
    }
    const rSq = radiusCells * radiusCells;
    const yStart = Math.max(0, cy - radiusCells);
    const yEnd = Math.min(gridH - 1, cy + radiusCells);
    const xStart = Math.max(0, cx - radiusCells);
    const xEnd = Math.min(gridW - 1, cx + radiusCells);
    for (let py = yStart; py <= yEnd; py += 1) {
      const dy2 = (py - cy) * (py - cy);
      const rowOffset = py * gridW;
      for (let px = xStart; px <= xEnd; px += 1) {
        const dx2 = (px - cx) * (px - cx);
        if (dx2 + dy2 <= rSq) {
          paintPixel(rowOffset + px);
        }
      }
    }
  };

  const maxSteps = gridW + gridH + 16;
  for (let step = 0; step <= maxSteps; step += 1) {
    stamp(gx, gy);
    if (gx === endX && gy === endY) {
      break;
    }
    const e2 = err * 2;
    if (e2 > -dy) {
      err -= dy;
      gx += sx;
    }
    if (e2 < dx) {
      err += dx;
      gy += sy;
    }
  }
}

function rasterizeScanlineFill(
  gridSubpaths: readonly (readonly SvgPoint[])[],
  gridW: number,
  gridH: number,
  paintSpan: (rowOffset: number, xStart: number, xEnd: number) => void
): void {
  let minY = gridH;
  let maxY = -1;
  for (const pts of gridSubpaths) {
    if (pts.length < 3) {
      continue;
    }
    for (const pt of pts) {
      if (pt.y < minY) minY = pt.y;
      if (pt.y > maxY) maxY = pt.y;
    }
  }

  const yStart = Math.max(0, Math.floor(minY));
  const yEnd = Math.min(gridH - 1, Math.ceil(maxY));
  if (yStart > yEnd) {
    return;
  }

  const crossings: number[] = [];
  for (let gy = yStart; gy <= yEnd; gy += 1) {
    const sy = gy + 0.5;
    crossings.length = 0;

    for (const pts of gridSubpaths) {
      const count = pts.length;
      if (count < 3) {
        continue;
      }
      let prev = pts.at(count - 1)!;
      for (let i = 0; i < count; i += 1) {
        const curr = pts.at(i)!;
        if ((prev.y <= sy && curr.y > sy) || (curr.y <= sy && prev.y > sy)) {
          const t = (sy - prev.y) / (curr.y - prev.y);
          crossings.push(prev.x + t * (curr.x - prev.x));
        }
        prev = curr;
      }
    }

    if (crossings.length < 2) {
      continue;
    }
    crossings.sort((a, b) => a - b);

    const rowOffset = gy * gridW;
    for (let k = 0; k + 1 < crossings.length; k += 2) {
      const left = crossings.at(k);
      const right = crossings.at(k + 1);
      if (left === undefined || right === undefined) {
        continue;
      }
      const gx0 = Math.max(0, Math.ceil(left - 0.5));
      const gx1 = Math.min(gridW - 1, Math.floor(right - 0.5));
      if (gx0 <= gx1) {
        paintSpan(rowOffset, gx0, gx1);
      }
    }
  }
}

/**
 * Fast anisotropic 2-pass Chamfer distance transform in SVG units (<1ms on 256x256).
 * Uses DataView stores (JIT-inlined with zero bracket indexing) and optionally
 * propagates Voronoi nearest ink region index alongside distances.
 */
function computeAnisotropicChamferDistanceField(
  edgeMask: Uint8Array,
  gridW: number,
  gridH: number,
  cellW: number,
  cellH: number,
  outDist: Float32Array,
  seedRegionIn?: Int16Array,
  outNearestRegion?: Int16Array
): boolean {
  const total = gridW * gridH;
  const propagateSeed = Boolean(seedRegionIn && outNearestRegion);
  const maskView = new DataView(edgeMask.buffer, edgeMask.byteOffset, edgeMask.byteLength);
  const distView = new DataView(outDist.buffer, outDist.byteOffset, outDist.byteLength);
  const nrView =
    propagateSeed && outNearestRegion
      ? new DataView(
          outNearestRegion.buffer,
          outNearestRegion.byteOffset,
          outNearestRegion.byteLength
        )
      : null;

  let hasInk = false;
  for (let i = 0; i < total; i += 1) {
    if (maskView.getUint8(i) !== 0) {
      distView.setFloat32(i << 2, 0, HOST_LITTLE_ENDIAN);
      hasInk = true;
    } else {
      distView.setFloat32(i << 2, INF_CHAMFER, HOST_LITTLE_ENDIAN);
    }
  }

  if (!hasInk) {
    outDist.fill(INF_DIST);
    if (outNearestRegion) {
      outNearestRegion.fill(-1);
    }
    return false;
  }

  if (propagateSeed && seedRegionIn && outNearestRegion) {
    outNearestRegion.set(seedRegionIn);
  }

  const dx = cellW;
  const dy = cellH;
  const dd = Math.hypot(dx, dy);

  // Pass 1: top-left -> bottom-right
  for (let y = 0; y < gridH; y += 1) {
    const row = y * gridW;
    const prevRow = row - gridW;
    for (let x = 0; x < gridW; x += 1) {
      const idx = row + x;
      let best = distView.getFloat32(idx << 2, HOST_LITTLE_ENDIAN);
      if (best === 0) {
        continue;
      }
      const orig = best;
      let bestRegion = nrView ? nrView.getInt16(idx << 1, HOST_LITTLE_ENDIAN) : -1;

      if (x > 0) {
        const nIdx = idx - 1;
        const cand = distView.getFloat32(nIdx << 2, HOST_LITTLE_ENDIAN) + dx;
        if (cand < best) {
          best = cand;
          if (nrView) bestRegion = nrView.getInt16(nIdx << 1, HOST_LITTLE_ENDIAN);
        }
      }
      if (y > 0) {
        const topIdx = prevRow + x;
        const candTop = distView.getFloat32(topIdx << 2, HOST_LITTLE_ENDIAN) + dy;
        if (candTop < best) {
          best = candTop;
          if (nrView) bestRegion = nrView.getInt16(topIdx << 1, HOST_LITTLE_ENDIAN);
        }
        if (x > 0) {
          const tlIdx = topIdx - 1;
          const candTl = distView.getFloat32(tlIdx << 2, HOST_LITTLE_ENDIAN) + dd;
          if (candTl < best) {
            best = candTl;
            if (nrView) bestRegion = nrView.getInt16(tlIdx << 1, HOST_LITTLE_ENDIAN);
          }
        }
        if (x + 1 < gridW) {
          const trIdx = topIdx + 1;
          const candTr = distView.getFloat32(trIdx << 2, HOST_LITTLE_ENDIAN) + dd;
          if (candTr < best) {
            best = candTr;
            if (nrView) bestRegion = nrView.getInt16(trIdx << 1, HOST_LITTLE_ENDIAN);
          }
        }
      }

      if (best < orig) {
        distView.setFloat32(idx << 2, best, HOST_LITTLE_ENDIAN);
        if (nrView) {
          nrView.setInt16(idx << 1, bestRegion, HOST_LITTLE_ENDIAN);
        }
      }
    }
  }

  // Pass 2: bottom-right -> top-left
  for (let y = gridH - 1; y >= 0; y -= 1) {
    const row = y * gridW;
    const nextRow = row + gridW;
    for (let x = gridW - 1; x >= 0; x -= 1) {
      const idx = row + x;
      let best = distView.getFloat32(idx << 2, HOST_LITTLE_ENDIAN);
      if (best === 0) {
        continue;
      }
      const orig = best;
      let bestRegion = nrView ? nrView.getInt16(idx << 1, HOST_LITTLE_ENDIAN) : -1;

      if (x + 1 < gridW) {
        const nIdx = idx + 1;
        const cand = distView.getFloat32(nIdx << 2, HOST_LITTLE_ENDIAN) + dx;
        if (cand < best) {
          best = cand;
          if (nrView) bestRegion = nrView.getInt16(nIdx << 1, HOST_LITTLE_ENDIAN);
        }
      }
      if (y + 1 < gridH) {
        const botIdx = nextRow + x;
        const candBot = distView.getFloat32(botIdx << 2, HOST_LITTLE_ENDIAN) + dy;
        if (candBot < best) {
          best = candBot;
          if (nrView) bestRegion = nrView.getInt16(botIdx << 1, HOST_LITTLE_ENDIAN);
        }
        if (x + 1 < gridW) {
          const brIdx = botIdx + 1;
          const candBr = distView.getFloat32(brIdx << 2, HOST_LITTLE_ENDIAN) + dd;
          if (candBr < best) {
            best = candBr;
            if (nrView) bestRegion = nrView.getInt16(brIdx << 1, HOST_LITTLE_ENDIAN);
          }
        }
        if (x > 0) {
          const blIdx = botIdx - 1;
          const candBl = distView.getFloat32(blIdx << 2, HOST_LITTLE_ENDIAN) + dd;
          if (candBl < best) {
            best = candBl;
            if (nrView) bestRegion = nrView.getInt16(blIdx << 1, HOST_LITTLE_ENDIAN);
          }
        }
      }

      if (best < orig) {
        distView.setFloat32(idx << 2, best, HOST_LITTLE_ENDIAN);
        if (nrView) {
          nrView.setInt16(idx << 1, bestRegion, HOST_LITTLE_ENDIAN);
        }
      }
    }
  }

  return true;
}

/**
 * Fast offscreen 256x256 (configurable) tactile distance & semantic geometry field.
 * Works identically in browser and Node/Vitest without requiring `<canvas>` or DOM mocks.
 */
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

  // Full-plate cached grids
  private readonly fullEdgeMask: Uint8Array;
  private readonly fullMajorEdgeMask: Uint8Array;
  private readonly fullFillMaskGrid: Uint8Array;
  private readonly fullRegionIdGrid: Int16Array;
  private readonly fullEdgeDistGrid: Float32Array;
  private readonly fullMajorEdgeDistGrid: Float32Array;
  private readonly fullNearestInkRegionGrid: Int16Array;
  private readonly fullHasInk: boolean;

  // Active grids (point to full-plate grids when not isolated, or isolated buffers when isolated)
  private activeFillMaskGrid: Uint8Array;
  private activeRegionIdGrid: Int16Array;
  private activeEdgeDistGrid: Float32Array;
  private activeMajorEdgeDistGrid: Float32Array;
  private activeNearestInkRegionGrid: Int16Array;
  private activeHasInk: boolean;

  // Reusable isolated stencil buffers (allocated lazily on first isolate call)
  private isoEdgeMask: Uint8Array | null = null;
  private isoMajorEdgeMask: Uint8Array | null = null;
  private isoFillMaskGrid: Uint8Array | null = null;
  private isoRegionIdGrid: Int16Array | null = null;
  private isoEdgeDistGrid: Float32Array | null = null;
  private isoMajorEdgeDistGrid: Float32Array | null = null;
  private isoNearestInkRegionGrid: Int16Array | null = null;
  private isolatedRegionId: string | null = null;

  constructor(input: TactileFieldBuildInput) {
    this.gridSize = clampGridSize(input.gridSize);
    this.viewBox = normalizeViewBox(input.viewBox);
    this.cellWidthSvg = this.viewBox.width / this.gridSize;
    this.cellHeightSvg = this.viewBox.height / this.gridSize;
    this.regions = input.regions;

    const regionMetrics: RegionMetric[] = [];
    for (let i = 0; i < input.regions.length; i += 1) {
      const region = input.regions.at(i)!;
      this.regionIndexById.set(region.id, i);
      const w = Math.max(1, region.bbox.maxX - region.bbox.minX);
      const h = Math.max(1, region.bbox.maxY - region.bbox.minY);
      const area = w * h;
      const priorityBoost = region.role === 'poi' || region.role === 'touch_button' ? 0.25 : 1;
      regionMetrics.push({
        index: i,
        region,
        area,
        effectiveArea: area * priorityBoost,
        diag: Math.hypot(w, h),
        isContour: region.role === 'contour',
      });
    }
    this.regionMetrics = regionMetrics;

    const pathIdToRegionIndices = buildPathIdToRegionIndicesMap(
      input.regions,
      this.regionIndexById
    );

    const viewBoxArea = Math.max(1, this.viewBox.width * this.viewBox.height);
    const stepSvg = Math.max(this.cellWidthSvg, this.cellHeightSvg) * 1.25;

    let rawPrimitives: ParsedPrimitive[] = [];
    if (input.svgEl && typeof input.svgEl.querySelectorAll === 'function') {
      rawPrimitives = extractPrimitivesFromDom(
        input.svgEl,
        viewBoxArea,
        stepSvg,
        pathIdToRegionIndices,
        regionMetrics
      );
    }
    if (rawPrimitives.length === 0 && input.svgMarkup) {
      rawPrimitives = extractPrimitivesFromMarkup(
        input.svgMarkup,
        viewBoxArea,
        stepSvg,
        pathIdToRegionIndices,
        regionMetrics
      );
    }

    this.primitives = calibrateMajorWalls(rawPrimitives);
    // Track regions fully owned by >=1 exclusive closed shape (skipping bbox fallback for those regions).
    this.matchedRegionFlags = new Uint8Array(input.regions.length);
    const matchedView = new DataView(
      this.matchedRegionFlags.buffer,
      this.matchedRegionFlags.byteOffset,
      this.matchedRegionFlags.byteLength
    );
    for (const prim of this.primitives) {
      if (
        prim.regionIndex >= 0 &&
        prim.regionIndex < this.matchedRegionFlags.length &&
        (prim.hasClosedSubpath || (prim.hasFill && prim.tag !== 'polyline' && prim.area > 0))
      ) {
        matchedView.setUint8(prim.regionIndex, 1);
      }
    }

    const total = this.gridSize * this.gridSize;
    this.fullEdgeMask = new Uint8Array(total);
    this.fullMajorEdgeMask = new Uint8Array(total);
    this.fullFillMaskGrid = new Uint8Array(total);
    this.fullRegionIdGrid = new Int16Array(total).fill(-1);
    this.fullEdgeDistGrid = new Float32Array(total).fill(INF_DIST);
    this.fullMajorEdgeDistGrid = new Float32Array(total).fill(INF_DIST);
    this.fullNearestInkRegionGrid = new Int16Array(total).fill(-1);

    this.rasterizePrimitives(
      this.primitives,
      this.fullEdgeMask,
      this.fullMajorEdgeMask,
      this.fullFillMaskGrid,
      this.fullRegionIdGrid
    );

    // Map drawn ink pixels for plates where region pathIds do not match SVG DOM IDs (e.g. human-heart.json)
    this.assignUnmatchedRegionsToInk(this.fullFillMaskGrid, this.fullRegionIdGrid);

    this.fullHasInk = computeAnisotropicChamferDistanceField(
      this.fullEdgeMask,
      this.gridSize,
      this.gridSize,
      this.cellWidthSvg,
      this.cellHeightSvg,
      this.fullEdgeDistGrid,
      this.fullRegionIdGrid,
      this.fullNearestInkRegionGrid
    );

    computeAnisotropicChamferDistanceField(
      this.fullMajorEdgeMask,
      this.gridSize,
      this.gridSize,
      this.cellWidthSvg,
      this.cellHeightSvg,
      this.fullMajorEdgeDistGrid
    );

    this.activeFillMaskGrid = this.fullFillMaskGrid;
    this.activeRegionIdGrid = this.fullRegionIdGrid;
    this.activeEdgeDistGrid = this.fullEdgeDistGrid;
    this.activeMajorEdgeDistGrid = this.fullMajorEdgeDistGrid;
    this.activeNearestInkRegionGrid = this.fullNearestInkRegionGrid;
    this.activeHasInk = this.fullHasInk;
  }

  get edgeDistGrid(): Float32Array {
    return this.activeEdgeDistGrid;
  }

  get majorEdgeDistGrid(): Float32Array {
    return this.activeMajorEdgeDistGrid;
  }

  get fillMaskGrid(): Uint8Array {
    return this.activeFillMaskGrid;
  }

  get regionIdGrid(): Int16Array {
    return this.activeRegionIdGrid;
  }

  get hasInk(): boolean {
    return this.activeHasInk;
  }

  get activeIsolatedRegionId(): string | null {
    return this.isolatedRegionId;
  }

  private svgToGridX(x: number): number {
    return ((x - this.viewBox.x) / this.viewBox.width) * this.gridSize;
  }

  private svgToGridY(y: number): number {
    return ((y - this.viewBox.y) / this.viewBox.height) * this.gridSize;
  }

  private rasterizePrimitives(
    primitives: readonly ParsedPrimitive[],
    edgeMask: Uint8Array,
    majorEdgeMask: Uint8Array,
    fillMask: Uint8Array,
    regionIdGrid: Int16Array,
    forcedRegionIndex?: number
  ): void {
    const gridW = this.gridSize;
    const gridH = this.gridSize;
    const minCellSvg = Math.min(this.cellWidthSvg, this.cellHeightSvg);
    const edgeView = new DataView(edgeMask.buffer, edgeMask.byteOffset, edgeMask.byteLength);
    const majorView = new DataView(
      majorEdgeMask.buffer,
      majorEdgeMask.byteOffset,
      majorEdgeMask.byteLength
    );
    const fillView = new DataView(fillMask.buffer, fillMask.byteOffset, fillMask.byteLength);
    const regionView = new DataView(
      regionIdGrid.buffer,
      regionIdGrid.byteOffset,
      regionIdGrid.byteLength
    );

    // Paint matched regions from largest effective area to smallest so small POIs/valves win overlaps.
    const ordered = [...primitives].sort((a, b) => {
      const aHas = a.regionIndex >= 0 ? 1 : 0;
      const bHas = b.regionIndex >= 0 ? 1 : 0;
      if (aHas !== bHas) {
        return aHas - bHas;
      }
      const metricA = a.regionIndex >= 0 ? this.regionMetrics.at(a.regionIndex) : undefined;
      const metricB = b.regionIndex >= 0 ? this.regionMetrics.at(b.regionIndex) : undefined;
      const areaA = metricA ? metricA.effectiveArea : a.area;
      const areaB = metricB ? metricB.effectiveArea : b.area;
      return areaB - areaA;
    });

    for (const prim of ordered) {
      const targetRegionIdx = forcedRegionIndex !== undefined ? forcedRegionIndex : prim.regionIndex;
      const gridSubpaths: SvgPoint[][] = [];

      for (const sp of prim.subpaths) {
        const mapped: SvgPoint[] = [];
        for (const pt of sp.points) {
          mapped.push({
            x: this.svgToGridX(pt.x),
            y: this.svgToGridY(pt.y),
          });
        }
        gridSubpaths.push(mapped);
      }

      // 1. Fill interior for filled shapes, solid raised Braille domes, and closed stroked silhouettes
      //    (hollow Braille socket rings skip interior fill so their centers stay silent blank paper).
      if (prim.hasFill || prim.solidDome) {
        rasterizeScanlineFill(gridSubpaths, gridW, gridH, (rowOffset, gx0, gx1) => {
          const spanStart = rowOffset + gx0;
          const spanEnd = rowOffset + gx1 + 1;
          fillMask.fill(1, spanStart, spanEnd);
          if (prim.solidDome) {
            edgeMask.fill(1, spanStart, spanEnd);
            if (prim.isMajorWall) {
              majorEdgeMask.fill(1, spanStart, spanEnd);
            }
          }
          if (targetRegionIdx >= 0) {
            regionIdGrid.fill(targetRegionIdx, spanStart, spanEnd);
          }
        });
      } else if (prim.hasClosedSubpath && !prim.isHollowRing) {
        const closedOnly: SvgPoint[][] = [];
        for (let s = 0; s < gridSubpaths.length; s += 1) {
          const sp = prim.subpaths.at(s);
          const pts = gridSubpaths.at(s);
          if (sp?.closed && pts && pts.length >= 3) {
            closedOnly.push(pts);
          }
        }
        if (closedOnly.length > 0) {
          rasterizeScanlineFill(closedOnly, gridW, gridH, (rowOffset, gx0, gx1) => {
            fillMask.fill(1, rowOffset + gx0, rowOffset + gx1 + 1);
            if (targetRegionIdx >= 0) {
              regionIdGrid.fill(targetRegionIdx, rowOffset + gx0, rowOffset + gx1 + 1);
            }
          });
        }
      }

      // 2. Stroke edges (and outline boundary when shape has fill without stroke):
      // Explicit outer contours and heavy major walls rasterize physically wider (>= 2 cells,
      // scaled cleanly from strokeWidth up to 4 cells) while moderate contours and thin inner
      // lines stay crisp (1 cell) so narrow architectural gaps remain silent.
      const safeMinCell = Math.max(0.5, minCellSvg);
      let strokeRadiusCells = 0;
      if (
        prim.explicitOuter ||
        (prim.isMajorWall && prim.hasStroke && prim.strokeWidth >= safeMinCell * 2.4)
      ) {
        const halfCells = prim.hasStroke
          ? Math.round((prim.strokeWidth * 0.5) / safeMinCell)
          : 2;
        strokeRadiusCells = Math.min(4, Math.max(2, halfCells));
      } else if (prim.isMajorWall) {
        strokeRadiusCells = 1;
      } else if (prim.hasStroke) {
        const halfCells = Math.floor((prim.strokeWidth * 0.5) / safeMinCell);
        strokeRadiusCells = Math.min(2, Math.max(1, halfCells));
      }

      const paintEdgePixel = (idx: number): void => {
        edgeView.setUint8(idx, 1);
        fillView.setUint8(idx, 1);
        if (prim.isMajorWall) {
          majorView.setUint8(idx, 1);
        }
        if (targetRegionIdx >= 0) {
          regionView.setInt16(idx << 1, targetRegionIdx, HOST_LITTLE_ENDIAN);
        }
      };

      for (let s = 0; s < gridSubpaths.length; s += 1) {
        const pts = gridSubpaths.at(s)!;
        const rawSp = prim.subpaths.at(s)!;
        if (pts.length < 2) {
          continue;
        }
        for (let i = 1; i < pts.length; i += 1) {
          const a = pts.at(i - 1)!;
          const b = pts.at(i)!;
          rasterizeSegmentBresenham(
            a.x,
            a.y,
            b.x,
            b.y,
            gridW,
            gridH,
            strokeRadiusCells,
            paintEdgePixel
          );
        }
        if (rawSp.closed || (!prim.hasStroke && prim.hasFill && pts.length >= 3)) {
          const first = pts.at(0)!;
          const last = pts.at(pts.length - 1)!;
          rasterizeSegmentBresenham(
            last.x,
            last.y,
            first.x,
            first.y,
            gridW,
            gridH,
            strokeRadiusCells,
            paintEdgePixel
          );
        }
      }
    }
  }

  /**
   * Maps drawn-ink pixels (`fillMask === 1`) for unmatched semantic regions
   * (such as `human-heart.json` where 0/67 pathIds match DOM IDs).
   * Strictly ignores blank paper (`fillMask === 0`) so empty corners stay silent.
   */
  private assignUnmatchedRegionsToInk(fillMask: Uint8Array, regionIdGrid: Int16Array): void {
    const unmatched: RegionMetric[] = [];
    for (const metric of this.regionMetrics) {
      if ((this.matchedRegionFlags.at(metric.index) ?? 0) === 0) {
        unmatched.push(metric);
      }
    }
    if (unmatched.length === 0) {
      return;
    }

    const fillView = new DataView(fillMask.buffer, fillMask.byteOffset, fillMask.byteLength);
    const regionView = new DataView(
      regionIdGrid.buffer,
      regionIdGrid.byteOffset,
      regionIdGrid.byteLength
    );
    const nearBBoxMargin = Math.max(
      10,
      Math.min(this.viewBox.width, this.viewBox.height) * 0.035
    );
    const nearBBoxMarginSq = nearBBoxMargin * nearBBoxMargin;
    const gridW = this.gridSize;
    const gridH = this.gridSize;

    for (let gy = 0; gy < gridH; gy += 1) {
      const sy = this.viewBox.y + (gy + 0.5) * this.cellHeightSvg;
      const rowOffset = gy * gridW;

      for (let gx = 0; gx < gridW; gx += 1) {
        const idx = rowOffset + gx;
        if (fillView.getUint8(idx) === 0 || regionView.getInt16(idx << 1, HOST_LITTLE_ENDIAN) >= 0) {
          continue;
        }
        const sx = this.viewBox.x + (gx + 0.5) * this.cellWidthSvg;

        let bestEnclosingIdx = -1;
        let bestEnclosingScore = Number.POSITIVE_INFINITY;
        let bestNearIdx = -1;
        let bestNearDist = Number.POSITIVE_INFINITY;

        for (const metric of unmatched) {
          const { bbox, centroid } = metric.region;
          const inside =
            sx >= bbox.minX && sx <= bbox.maxX && sy >= bbox.minY && sy <= bbox.maxY;

          if (inside) {
            const cdx = sx - centroid.x;
            const cdy = sy - centroid.y;
            const normDist = Math.sqrt(cdx * cdx + cdy * cdy) / Math.max(1, metric.diag);
            const score = metric.effectiveArea * (0.65 + 0.35 * normDist);
            if (score < bestEnclosingScore) {
              bestEnclosingScore = score;
              bestEnclosingIdx = metric.index;
            }
          } else if (bestEnclosingIdx < 0) {
            const dx = sx < bbox.minX ? bbox.minX - sx : sx > bbox.maxX ? sx - bbox.maxX : 0;
            if (dx > nearBBoxMargin) {
              continue;
            }
            const dy = sy < bbox.minY ? bbox.minY - sy : sy > bbox.maxY ? sy - bbox.maxY : 0;
            const boxDistSq = dx * dx + dy * dy;
            if (boxDistSq <= nearBBoxMarginSq) {
              const cdx = sx - centroid.x;
              const cdy = sy - centroid.y;
              const weightedDist = Math.sqrt(boxDistSq) + Math.sqrt(cdx * cdx + cdy * cdy) * 0.05;
              if (weightedDist < bestNearDist) {
                bestNearDist = weightedDist;
                bestNearIdx = metric.index;
              }
            }
          }
        }

        const resolved = bestEnclosingIdx >= 0 ? bestEnclosingIdx : bestNearIdx;
        if (resolved >= 0) {
          regionView.setInt16(idx << 1, resolved, HOST_LITTLE_ENDIAN);
        }
      }
    }
  }

  private ensureIsolatedBuffers(): void {
    if (this.isoEdgeMask) {
      return;
    }
    const total = this.gridSize * this.gridSize;
    this.isoEdgeMask = new Uint8Array(total);
    this.isoMajorEdgeMask = new Uint8Array(total);
    this.isoFillMaskGrid = new Uint8Array(total);
    this.isoRegionIdGrid = new Int16Array(total);
    this.isoEdgeDistGrid = new Float32Array(total);
    this.isoMajorEdgeDistGrid = new Float32Array(total);
    this.isoNearestInkRegionGrid = new Int16Array(total);
  }

  /**
   * Single-Part Stencil: isolates a single semantic region at its exact true viewBox
   * coordinates while silencing every other part of the drawing (<3ms).
   */
  setIsolatedRegion(regionId: string | null): void {
    const normalized = regionId && regionId.trim().length > 0 ? regionId.trim() : null;
    if (normalized === this.isolatedRegionId) {
      return;
    }
    this.isolatedRegionId = normalized;

    if (normalized === null) {
      this.activeFillMaskGrid = this.fullFillMaskGrid;
      this.activeRegionIdGrid = this.fullRegionIdGrid;
      this.activeEdgeDistGrid = this.fullEdgeDistGrid;
      this.activeMajorEdgeDistGrid = this.fullMajorEdgeDistGrid;
      this.activeNearestInkRegionGrid = this.fullNearestInkRegionGrid;
      this.activeHasInk = this.fullHasInk;
      return;
    }

    this.ensureIsolatedBuffers();
    const edgeMask = this.isoEdgeMask!;
    const majorEdgeMask = this.isoMajorEdgeMask!;
    const fillMask = this.isoFillMaskGrid!;
    const regionIdGrid = this.isoRegionIdGrid!;
    const edgeDistGrid = this.isoEdgeDistGrid!;
    const majorEdgeDistGrid = this.isoMajorEdgeDistGrid!;
    const nearestInkRegionGrid = this.isoNearestInkRegionGrid!;

    edgeMask.fill(0);
    majorEdgeMask.fill(0);
    fillMask.fill(0);
    regionIdGrid.fill(-1);
    edgeDistGrid.fill(INF_DIST);
    majorEdgeDistGrid.fill(INF_DIST);
    nearestInkRegionGrid.fill(-1);

    const targetIndex = this.regionIndexById.get(normalized);
    if (targetIndex === undefined) {
      this.activeFillMaskGrid = fillMask;
      this.activeRegionIdGrid = regionIdGrid;
      this.activeEdgeDistGrid = edgeDistGrid;
      this.activeMajorEdgeDistGrid = majorEdgeDistGrid;
      this.activeNearestInkRegionGrid = nearestInkRegionGrid;
      this.activeHasInk = false;
      return;
    }

    const exclusivePrims = this.primitives.filter((p) => p.regionIndex === targetIndex);
    const sharedPrims =
      exclusivePrims.length === 0
        ? this.primitives.filter((p) => p.candidateRegionIndices.includes(targetIndex))
        : [];
    const targetRegion = this.regions.at(targetIndex)!;
    const targetRegionArea = Math.max(
      1,
      (targetRegion.bbox.maxX - targetRegion.bbox.minX) *
        (targetRegion.bbox.maxY - targetRegion.bbox.minY)
    );
    const sharedOwnsFullContour =
      sharedPrims.length > 0 &&
      targetRegion.role === 'contour' &&
      sharedPrims.every((p) => p.area <= targetRegionArea * 1.35);

    if (exclusivePrims.length > 0) {
      this.rasterizePrimitives(
        exclusivePrims,
        edgeMask,
        majorEdgeMask,
        fillMask,
        regionIdGrid,
        targetIndex
      );
    } else if (sharedOwnsFullContour) {
      this.rasterizePrimitives(
        sharedPrims,
        edgeMask,
        majorEdgeMask,
        fillMask,
        regionIdGrid,
        targetIndex
      );
    } else {
      // Shared sub-region (e.g. heart aorta_arch/chambers) or 0-ID SVG: clip rendered full-plate ink strictly to padded bbox
      const pad = Math.max(4, Math.min(this.viewBox.width, this.viewBox.height) * 0.012);
      const minX = targetRegion.bbox.minX - pad;
      const minY = targetRegion.bbox.minY - pad;
      const maxX = targetRegion.bbox.maxX + pad;
      const maxY = targetRegion.bbox.maxY + pad;

      const gx0 = Math.max(0, Math.floor(this.svgToGridX(minX)));
      const gx1 = Math.min(this.gridSize - 1, Math.ceil(this.svgToGridX(maxX)));
      const gy0 = Math.max(0, Math.floor(this.svgToGridY(minY)));
      const gy1 = Math.min(this.gridSize - 1, Math.ceil(this.svgToGridY(maxY)));

      const fullFillView = new DataView(
        this.fullFillMaskGrid.buffer,
        this.fullFillMaskGrid.byteOffset,
        this.fullFillMaskGrid.byteLength
      );
      const fullEdgeView = new DataView(
        this.fullEdgeMask.buffer,
        this.fullEdgeMask.byteOffset,
        this.fullEdgeMask.byteLength
      );
      const fullMajorView = new DataView(
        this.fullMajorEdgeMask.buffer,
        this.fullMajorEdgeMask.byteOffset,
        this.fullMajorEdgeMask.byteLength
      );
      const isoFillView = new DataView(fillMask.buffer, fillMask.byteOffset, fillMask.byteLength);
      const isoEdgeView = new DataView(edgeMask.buffer, edgeMask.byteOffset, edgeMask.byteLength);
      const isoMajorView = new DataView(
        majorEdgeMask.buffer,
        majorEdgeMask.byteOffset,
        majorEdgeMask.byteLength
      );
      const isoRegionView = new DataView(
        regionIdGrid.buffer,
        regionIdGrid.byteOffset,
        regionIdGrid.byteLength
      );

      for (let gy = gy0; gy <= gy1; gy += 1) {
        const sy = this.viewBox.y + (gy + 0.5) * this.cellHeightSvg;
        if (sy < minY || sy > maxY) {
          continue;
        }
        const rowOffset = gy * this.gridSize;
        for (let gx = gx0; gx <= gx1; gx += 1) {
          const sx = this.viewBox.x + (gx + 0.5) * this.cellWidthSvg;
          if (sx < minX || sx > maxX) {
            continue;
          }
          const idx = rowOffset + gx;
          if (fullFillView.getUint8(idx) !== 0) {
            isoFillView.setUint8(idx, 1);
            isoRegionView.setInt16(idx << 1, targetIndex, HOST_LITTLE_ENDIAN);
          }
          if (fullEdgeView.getUint8(idx) !== 0) {
            isoEdgeView.setUint8(idx, 1);
            isoFillView.setUint8(idx, 1);
            isoRegionView.setInt16(idx << 1, targetIndex, HOST_LITTLE_ENDIAN);
          }
          if (fullMajorView.getUint8(idx) !== 0) {
            isoMajorView.setUint8(idx, 1);
          }
        }
      }
    }

    const isoHasInk = computeAnisotropicChamferDistanceField(
      edgeMask,
      this.gridSize,
      this.gridSize,
      this.cellWidthSvg,
      this.cellHeightSvg,
      edgeDistGrid,
      regionIdGrid,
      nearestInkRegionGrid
    );

    computeAnisotropicChamferDistanceField(
      majorEdgeMask,
      this.gridSize,
      this.gridSize,
      this.cellWidthSvg,
      this.cellHeightSvg,
      majorEdgeDistGrid
    );

    this.activeFillMaskGrid = fillMask;
    this.activeRegionIdGrid = regionIdGrid;
    this.activeEdgeDistGrid = edgeDistGrid;
    this.activeMajorEdgeDistGrid = majorEdgeDistGrid;
    this.activeNearestInkRegionGrid = nearestInkRegionGrid;
    this.activeHasInk = isoHasInk;
  }

  private sampleBilinearDistance(grid: Float32Array, gxFloat: number, gyFloat: number): number {
    const maxIdx = this.gridSize - 1;
    const cellX = Math.min(maxIdx, Math.max(0, Math.floor(gxFloat)));
    const cellY = Math.min(maxIdx, Math.max(0, Math.floor(gyFloat)));
    const direct = grid.at(cellY * this.gridSize + cellX) ?? INF_DIST;
    if (direct === 0 || !Number.isFinite(direct)) {
      return direct;
    }

    const fx = Math.min(maxIdx, Math.max(0, gxFloat - 0.5));
    const fy = Math.min(maxIdx, Math.max(0, gyFloat - 0.5));
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const x1 = Math.min(maxIdx, x0 + 1);
    const y1 = Math.min(maxIdx, y0 + 1);
    const tx = fx - x0;
    const ty = fy - y0;

    const d00 = grid.at(y0 * this.gridSize + x0) ?? INF_DIST;
    const d10 = grid.at(y0 * this.gridSize + x1) ?? INF_DIST;
    const d01 = grid.at(y1 * this.gridSize + x0) ?? INF_DIST;
    const d11 = grid.at(y1 * this.gridSize + x1) ?? INF_DIST;

    if (!Number.isFinite(d00) || !Number.isFinite(d10) || !Number.isFinite(d01) || !Number.isFinite(d11)) {
      return direct;
    }

    const top = d00 * (1 - tx) + d10 * tx;
    const bottom = d01 * (1 - tx) + d11 * tx;
    return top * (1 - ty) + bottom * ty;
  }

  /**
   * O(1) tactile distance, fill-mask, and semantic region lookup at an SVG coordinate.
   */
  query(point: SvgPoint): TactileFieldSample {
    if (!this.activeHasInk || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
      return {
        insideDrawing: false,
        inkDistanceSvg: INF_DIST,
        majorEdgeDistSvg: INF_DIST,
        regionIndex: -1,
        nearestInkRegionIndex: -1,
        hasInk: this.activeHasInk,
      };
    }

    const gxFloat = this.svgToGridX(point.x);
    const gyFloat = this.svgToGridY(point.y);
    const outOfBounds =
      gxFloat < 0 || gxFloat >= this.gridSize || gyFloat < 0 || gyFloat >= this.gridSize;

    const maxIdx = this.gridSize - 1;
    const gx = Math.min(maxIdx, Math.max(0, Math.floor(gxFloat)));
    const gy = Math.min(maxIdx, Math.max(0, Math.floor(gyFloat)));
    const idx = gy * this.gridSize + gx;

    const outDx =
      point.x < this.viewBox.x
        ? this.viewBox.x - point.x
        : point.x > this.viewBox.x + this.viewBox.width
          ? point.x - (this.viewBox.x + this.viewBox.width)
          : 0;
    const outDy =
      point.y < this.viewBox.y
        ? this.viewBox.y - point.y
        : point.y > this.viewBox.y + this.viewBox.height
          ? point.y - (this.viewBox.y + this.viewBox.height)
          : 0;
    const outExtra = outOfBounds ? Math.hypot(outDx, outDy) : 0;

    const inkDistanceSvg =
      this.sampleBilinearDistance(this.activeEdgeDistGrid, gxFloat, gyFloat) + outExtra;
    const majorEdgeDistSvg =
      this.sampleBilinearDistance(this.activeMajorEdgeDistGrid, gxFloat, gyFloat) + outExtra;

    return {
      insideDrawing: !outOfBounds && (this.activeFillMaskGrid.at(idx) ?? 0) !== 0,
      inkDistanceSvg,
      majorEdgeDistSvg,
      regionIndex: outOfBounds ? -1 : (this.activeRegionIdGrid.at(idx) ?? -1),
      nearestInkRegionIndex: this.activeNearestInkRegionGrid.at(idx) ?? -1,
      hasInk: this.activeHasInk,
    };
  }
}

export function buildTactileField(input: TactileFieldBuildInput): TactileField {
  return new TactileField(input);
}
