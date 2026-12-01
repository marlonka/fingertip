import type { SvgBBox, SvgPoint, SvgViewBox } from '@fingertip/shared';

export type AffineMatrix = readonly [number, number, number, number, number, number];
export interface Subpath { readonly points: readonly SvgPoint[]; readonly closed: boolean; }
export interface ParsePathOptions {
  readonly maxSubpaths?: number;
  readonly maxPointsPerSubpath?: number;
  readonly maxCommands?: number;
  readonly closeEndpoint?: boolean;
}

export const IDENTITY_MATRIX: AffineMatrix = [1, 0, 0, 1, 0, 0];
export const SVG_GEOMETRY_TAGS = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polygon', 'polyline']);
export const SVG_GEOMETRY_SELECTOR = 'path, circle, ellipse, rect, line, polyline, polygon';
export const WHITE_COLOR_VALUES = new Set(['#fff', '#ffffff', 'white', 'rgb(255,255,255)']);

const LIGHT_LUMINANCE_THRESHOLD = 0.9;
const isDigit = (c: number): boolean => c >= 48 && c <= 57;

export const isFiniteSvgPoint = (pt: SvgPoint | null | undefined): pt is SvgPoint =>
  Boolean(pt && Number.isFinite(pt.x) && Number.isFinite(pt.y));

export const multiplyMatrices = (a: AffineMatrix, b: AffineMatrix): AffineMatrix => [
  a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
];

export const applyMatrix = (m: AffineMatrix, x: number, y: number): SvgPoint => ({
  x: m[0] * x + m[2] * y + m[4],
  y: m[1] * x + m[3] * y + m[5],
});

export function isIdentityMatrix(m: AffineMatrix, eps = 0): boolean {
  if (eps <= 0) return m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1 && m[4] === 0 && m[5] === 0;
  return (
    Math.abs(m[0] - 1) < eps && Math.abs(m[1]) < eps && Math.abs(m[2]) < eps &&
    Math.abs(m[3] - 1) < eps && Math.abs(m[4]) < eps && Math.abs(m[5]) < eps
  );
}

function readNextNumber(raw: string, startPos: number, len: number): { value: number; next: number } | null {
  let i = startPos;
  if (raw.charCodeAt(i) === 43 || raw.charCodeAt(i) === 45) i += 1;
  let hasDigits = false;
  let seenDot = false;
  while (i < len) {
    const c = raw.charCodeAt(i);
    if (isDigit(c)) { hasDigits = true; i += 1; }
    else if (c === 46 && !seenDot) { seenDot = true; i += 1; }
    else break;
  }
  if (!hasDigits) return null;
  if (i < len && (raw.charCodeAt(i) === 101 || raw.charCodeAt(i) === 69)) {
    const save = i;
    i += 1;
    if (i < len && (raw.charCodeAt(i) === 43 || raw.charCodeAt(i) === 45)) i += 1;
    const expStart = i;
    while (i < len && isDigit(raw.charCodeAt(i))) i += 1;
    if (i === expStart) i = save;
  }
  const value = Number(raw.slice(startPos, i));
  return Number.isFinite(value) ? { value, next: i } : null;
}

export function parseNumericList(raw: string, maxCount = 512, maxChars = 32_768): number[] {
  const out: number[] = [];
  const len = Math.min(raw.length, maxChars);
  for (let i = 0; i < len && out.length < maxCount; ) {
    const c = raw.charCodeAt(i);
    const parsed = isDigit(c) || c === 45 || c === 43 || c === 46 ? readNextNumber(raw, i, len) : null;
    if (parsed) { out.push(parsed.value); i = parsed.next; }
    else i += 1;
  }
  return out;
}

export function parseTransformAttribute(raw: string | null): AffineMatrix {
  if (!raw || raw.trim().length === 0) return IDENTITY_MATRIX;
  let res: AffineMatrix = IDENTITY_MATRIX;
  const len = Math.min(raw.length, 2_048);
  for (let i = 0; i < len; ) {
    const open = raw.indexOf('(', i);
    if (open < 0 || open >= len) break;
    const close = raw.indexOf(')', open + 1);
    if (close < 0) break;
    const name = /[a-z]+$/i.exec(raw.slice(i, open).trim())?.[0].toLowerCase() ?? '';
    const args = parseNumericList(raw.slice(open + 1, close), 8);
    i = close + 1;

    if (name === 'translate' && args.length >= 1) {
      res = multiplyMatrices(res, [1, 0, 0, 1, args[0] ?? 0, args[1] ?? 0]);
    } else if (name === 'scale' && args.length >= 1) {
      const sx = args[0] ?? 1;
      res = multiplyMatrices(res, [sx, 0, 0, args[1] ?? sx, 0, 0]);
    } else if (name === 'rotate' && args.length >= 1) {
      const rad = ((args[0] ?? 0) * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const cx = args[1] ?? 0;
      const cy = args[2] ?? 0;
      const rot: AffineMatrix = [cos, sin, -sin, cos, 0, 0];
      res = cx || cy
        ? multiplyMatrices(multiplyMatrices(multiplyMatrices(res, [1, 0, 0, 1, cx, cy]), rot), [1, 0, 0, 1, -cx, -cy])
        : multiplyMatrices(res, rot);
    } else if (name === 'skewx' && args.length >= 1) {
      res = multiplyMatrices(res, [1, 0, Math.tan(((args[0] ?? 0) * Math.PI) / 180), 1, 0, 0]);
    } else if (name === 'skewy' && args.length >= 1) {
      res = multiplyMatrices(res, [1, Math.tan(((args[0] ?? 0) * Math.PI) / 180), 0, 1, 0, 0]);
    } else if (name === 'matrix' && args.length >= 6) {
      res = multiplyMatrices(res, [args[0] ?? 1, args[1] ?? 0, args[2] ?? 0, args[3] ?? 1, args[4] ?? 0, args[5] ?? 0]);
    }
  }
  return res;
}

export function parsePositiveNumber(raw: string | null): number | null {
  if (!raw) return null;
  const t = raw.trim();
  if (!t) return null;
  const n = Number(t.endsWith('px') ? t.slice(0, -2) : t);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function parsePaintOpacity(raw: string | null, fallback: number): number {
  if (raw === null) return fallback;
  const n = Number(raw.trim());
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : fallback;
}

export function isPaintVisible(paint: string | null, opacity: number, minOpacity = 0.02): boolean {
  if (opacity <= minOpacity || !paint) return false;
  const l = paint.trim().toLowerCase();
  return l.length > 0 && l !== 'none' && l !== 'transparent';
}

export function isWhiteOrInvisibleColor(raw: string | null): boolean {
  if (!raw) return true;
  const norm = raw.trim().toLowerCase().replace(/\s+/g, '');
  return !norm || norm === 'none' || norm === 'transparent' || WHITE_COLOR_VALUES.has(norm);
}

export const isExplicitWhiteColor = (raw: string | null): boolean =>
  Boolean(raw && WHITE_COLOR_VALUES.has(raw.trim().toLowerCase().replace(/\s+/g, '')));

export function isLightOrWhiteColor(color: string | null): boolean {
  if (!color) return false;
  const l = color.trim().toLowerCase();
  if (!l || l === 'none' || l === 'transparent' || l === 'white') return true;
  let rgb: [number, number, number, number] | null = null;
  if (l.startsWith('#')) {
    const h = l.slice(1);
    const w = h.length === 3 || h.length === 4 ? 1 : h.length === 6 || h.length === 8 ? 2 : 0;
    if (!w) return false;
    const ch = (k: number): number => {
      const s = h.slice(k * w, (k + 1) * w);
      return Number.parseInt(w === 1 ? s + s : s, 16) || 0;
    };
    rgb = [ch(0), ch(1), ch(2), h.length === 4 || h.length === 8 ? ch(3) / 255 : 1];
  } else if (l.startsWith('rgb(') || l.startsWith('rgba(')) {
    const n = parseNumericList(l, 4);
    if (n.length >= 3) rgb = [n[0]!, n[1]!, n[2]!, n[3] ?? 1];
  }
  return Boolean(rgb && (rgb[3] <= 0.05 || (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255 >= LIGHT_LUMINANCE_THRESHOLD));
}

export function getInheritedSvgAttr(el: Element, attrName: string, stopAt: Element): string | null {
  for (let cur: Element | null = el; cur; cur = cur === stopAt ? null : cur.parentElement) {
    const val = cur.getAttribute(attrName);
    if (val !== null && val.trim().length > 0) return val.trim();
  }
  return null;
}

export const normalizeViewBox = (vb?: SvgViewBox | null, defaultSize = 800): SvgViewBox => ({
  x: vb && Number.isFinite(vb.x) ? vb.x : 0,
  y: vb && Number.isFinite(vb.y) ? vb.y : 0,
  width: vb && Number.isFinite(vb.width) && vb.width > 0 ? vb.width : defaultSize,
  height: vb && Number.isFinite(vb.height) && vb.height > 0 ? vb.height : defaultSize,
});

export function parseSvgViewBoxAttr(raw: string | null): SvgViewBox | null {
  if (!raw) return null;
  const p = raw.trim().split(/[\s,]+/).map(Number);
  return p.length >= 4 && p.slice(0, 4).every(Number.isFinite) && p[2]! > 0 && p[3]! > 0
    ? { x: p[0]!, y: p[1]!, width: p[2]!, height: p[3]! }
    : null;
}

export function parseElementViewBox(root: Element, fallback?: SvgViewBox, defaultSize = 800): SvgViewBox {
  const bv = (root as Partial<SVGSVGElement>).viewBox?.baseVal;
  if (bv && Number.isFinite(bv.width) && Number.isFinite(bv.height) && bv.width > 0 && bv.height > 0) {
    return { x: bv.x, y: bv.y, width: bv.width, height: bv.height };
  }
  const attrVb = parseSvgViewBoxAttr(root.getAttribute('viewBox'));
  if (attrVb) return attrVb;
  if (fallback && Number.isFinite(fallback.width) && Number.isFinite(fallback.height) && fallback.width > 0 && fallback.height > 0) {
    return { ...fallback };
  }
  const w = Number.parseFloat(root.getAttribute('width') ?? '');
  const h = Number.parseFloat(root.getAttribute('height') ?? '');
  return Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0
    ? { x: 0, y: 0, width: w, height: h }
    : { x: 0, y: 0, width: defaultSize, height: defaultSize };
}

function sampleCubic(
  x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number,
  stepSvg: number, maxPts: number, out: SvgPoint[]
): void {
  const approx = Math.hypot(x1 - x0, y1 - y0) + Math.hypot(x2 - x1, y2 - y1) + Math.hypot(x3 - x2, y3 - y2);
  const steps = Math.min(24, Math.max(4, Math.ceil(approx / Math.max(1, stepSvg))));
  for (let i = 1; i <= steps && out.length < maxPts; i += 1) {
    const t = i / steps;
    const u = 1 - t;
    out.push({
      x: u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3,
      y: u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3,
    });
  }
}

function sampleQuad(
  x0: number, y0: number, x1: number, y1: number, x2: number, y2: number,
  stepSvg: number, maxPts: number, out: SvgPoint[]
): void {
  const steps = Math.min(20, Math.max(4, Math.ceil((Math.hypot(x1 - x0, y1 - y0) + Math.hypot(x2 - x1, y2 - y1)) / Math.max(1, stepSvg))));
  for (let i = 1; i <= steps && out.length < maxPts; i += 1) {
    const t = i / steps;
    const u = 1 - t;
    out.push({ x: u * u * x0 + 2 * u * t * x1 + t * t * x2, y: u * u * y0 + 2 * u * t * y1 + t * t * y2 });
  }
}

function sampleArc(
  x1: number, y1: number, rawRx: number, rawRy: number, rotDeg: number,
  largeArc: number, sweep: number, x2: number, y2: number,
  stepSvg: number, maxPts: number, out: SvgPoint[]
): void {
  if (Math.hypot(x2 - x1, y2 - y1) < 1e-6) return;
  let rx = Math.abs(rawRx);
  let ry = Math.abs(rawRy);
  if (rx < 1e-6 || ry < 1e-6) { out.push({ x: x2, y: y2 }); return; }
  const phi = (rotDeg * Math.PI) / 180;
  const cosP = Math.cos(phi);
  const sinP = Math.sin(phi);
  const dx2 = (x1 - x2) * 0.5;
  const dy2 = (y1 - y2) * 0.5;
  const x1p = cosP * dx2 + sinP * dy2;
  const y1p = -sinP * dx2 + cosP * dy2;
  const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lam > 1) { const s = Math.sqrt(lam); rx *= s; ry *= s; }
  const rx2 = rx * rx;
  const ry2 = ry * ry;
  const coef = (largeArc === sweep ? -1 : 1) * Math.sqrt(Math.max(0, rx2 * ry2 - rx2 * y1p * y1p - ry2 * x1p * x1p) / Math.max(1e-9, rx2 * y1p * y1p + ry2 * x1p * x1p));
  const cxp = coef * ((rx * y1p) / ry);
  const cyp = coef * (-(ry * x1p) / rx);
  const cx = cosP * cxp - sinP * cyp + (x1 + x2) * 0.5;
  const cy = sinP * cxp + cosP * cyp + (y1 + y2) * 0.5;
  const ang = (ux: number, uy: number, vx: number, vy: number): number => {
    const a = Math.acos(Math.min(1, Math.max(-1, (ux * vx + uy * vy) / Math.max(1e-9, Math.hypot(ux, uy) * Math.hypot(vx, vy)))));
    return ux * vy - uy * vx < 0 ? -a : a;
  };
  const ux = (x1p - cxp) / rx;
  const uy = (y1p - cyp) / ry;
  const startA = ang(1, 0, ux, uy);
  let deltaA = ang(ux, uy, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (sweep === 0 && deltaA > 0) deltaA -= Math.PI * 2;
  else if (sweep === 1 && deltaA < 0) deltaA += Math.PI * 2;
  const steps = Math.min(36, Math.max(4, Math.ceil((Math.abs(deltaA) * Math.max(rx, ry)) / Math.max(1, stepSvg))));
  for (let i = 1; i <= steps && out.length < maxPts; i += 1) {
    const a = startA + (deltaA * i) / steps;
    out.push({ x: cx + cosP * rx * Math.cos(a) - sinP * ry * Math.sin(a), y: cy + sinP * rx * Math.cos(a) + cosP * ry * Math.sin(a) });
  }
}

/** Linear-time SVG `<path d="...">` parser supporting all 20 SVG commands without regex backtracking. */
export function parseSvgPathData(d: string, stepSvg: number, options: ParsePathOptions = {}): Subpath[] {
  const maxSubpaths = options.maxSubpaths ?? 64;
  const maxPts = options.maxPointsPerSubpath ?? 1_024;
  const maxCmds = options.maxCommands ?? 8_000;
  const closeEndpoint = options.closeEndpoint ?? false;
  const subpaths: Subpath[] = [];
  const len = Math.min(d.length, 100_000);
  let i = 0;

  const skipSep = (): void => {
    while (i < len) {
      const c = d.charCodeAt(i);
      if (c === 32 || c === 9 || c === 10 || c === 13 || c === 44) i += 1;
      else break;
    }
  };
  const readNum = (): number | null => {
    skipSep();
    if (i >= len) return null;
    const res = readNextNumber(d, i, len);
    if (!res) return null;
    i = res.next;
    return res.value;
  };
  const readNums = (count: number): number[] | null => {
    const vals: number[] = [];
    for (let k = 0; k < count; k += 1) {
      const v = readNum();
      if (v === null) return null;
      vals.push(v);
    }
    return vals;
  };
  const readFlag = (): number | null => {
    skipSep();
    const c = i < len ? d.charCodeAt(i) : -1;
    if (c === 48 || c === 49) { i += 1; return c - 48; }
    return null;
  };

  let cx = 0; let cy = 0; let sx = 0; let sy = 0;
  let ctrlX = 0; let ctrlY = 0;
  let prev = ''; let cmd = ''; let cmds = 0;
  let pts: SvgPoint[] = [];
  const flush = (closed: boolean): void => {
    if (pts.length >= 2 && subpaths.length < maxSubpaths) subpaths.push({ points: pts, closed });
    pts = [];
  };

  while (i < len && subpaths.length < maxSubpaths && cmds < maxCmds) {
    skipSep();
    if (i >= len) break;
    const ch = d.charCodeAt(i);
    if ((ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122)) { cmd = d.charAt(i); i += 1; }
    else if (!cmd) break;
    cmds += 1;
    const lower = cmd.toLowerCase();
    const rel = cmd === lower;

    if (lower === 'z') {
      if (pts.length > 0) {
        if (closeEndpoint && Math.hypot(sx - cx, sy - cy) > 1e-4) pts.push({ x: sx, y: sy });
        cx = sx; cy = sy; flush(true);
      }
      prev = lower; cmd = '';
    } else if (lower === 'm' || lower === 'l') {
      const a = readNums(2);
      if (!a) break;
      if (lower === 'm') flush(false);
      cx = rel ? cx + a[0]! : a[0]!;
      cy = rel ? cy + a[1]! : a[1]!;
      if (lower === 'm') { sx = cx; sy = cy; pts = [{ x: cx, y: cy }]; cmd = rel ? 'l' : 'L'; }
      else if (pts.length < maxPts) pts.push({ x: cx, y: cy });
      prev = lower;
    } else if (lower === 'h' || lower === 'v') {
      const v = readNum();
      if (v === null) break;
      if (lower === 'h') cx = rel ? cx + v : v;
      else cy = rel ? cy + v : v;
      if (pts.length < maxPts) pts.push({ x: cx, y: cy });
      prev = lower;
    } else if (lower === 'c' || lower === 's') {
      const a = readNums(lower === 'c' ? 6 : 4);
      if (!a) break;
      const c1x = lower === 'c' ? (rel ? cx + a[0]! : a[0]!) : (prev === 'c' || prev === 's' ? 2 * cx - ctrlX : cx);
      const c1y = lower === 'c' ? (rel ? cy + a[1]! : a[1]!) : (prev === 'c' || prev === 's' ? 2 * cy - ctrlY : cy);
      const o = lower === 'c' ? 2 : 0;
      const c2x = rel ? cx + a[o]! : a[o]!;
      const c2y = rel ? cy + a[o + 1]! : a[o + 1]!;
      const px = rel ? cx + a[o + 2]! : a[o + 2]!;
      const py = rel ? cy + a[o + 3]! : a[o + 3]!;
      sampleCubic(cx, cy, c1x, c1y, c2x, c2y, px, py, stepSvg, maxPts, pts);
      ctrlX = c2x; ctrlY = c2y; cx = px; cy = py; prev = lower;
    } else if (lower === 'q' || lower === 't') {
      const a = readNums(lower === 'q' ? 4 : 2);
      if (!a) break;
      const c1x = lower === 'q' ? (rel ? cx + a[0]! : a[0]!) : (prev === 'q' || prev === 't' ? 2 * cx - ctrlX : cx);
      const c1y = lower === 'q' ? (rel ? cy + a[1]! : a[1]!) : (prev === 'q' || prev === 't' ? 2 * cy - ctrlY : cy);
      const o = lower === 'q' ? 2 : 0;
      const px = rel ? cx + a[o]! : a[o]!;
      const py = rel ? cy + a[o + 1]! : a[o + 1]!;
      sampleQuad(cx, cy, c1x, c1y, px, py, stepSvg, maxPts, pts);
      ctrlX = c1x; ctrlY = c1y; cx = px; cy = py; prev = lower;
    } else if (lower === 'a') {
      const r = readNums(3);
      const la = readFlag();
      const sw = readFlag();
      const e = readNums(2);
      if (!r || la === null || sw === null || !e) break;
      const px = rel ? cx + e[0]! : e[0]!;
      const py = rel ? cy + e[1]! : e[1]!;
      sampleArc(cx, cy, r[0]!, r[1]!, r[2]!, la, sw, px, py, stepSvg, maxPts, pts);
      cx = px; cy = py; prev = lower;
    } else break;
  }

  flush(false);
  return subpaths;
}

export function sampleCircleOrEllipse(
  cx: number, cy: number, rx: number, ry: number, stepSvg: number, closeEndpoint = false
): Subpath {
  const segs = Math.min(64, Math.max(16, Math.ceil((Math.PI * 2 * Math.max(rx, ry)) / Math.max(1, stepSvg))));
  const pts: SvgPoint[] = [];
  for (let i = 0, n = closeEndpoint ? segs + 1 : segs; i < n; i += 1) {
    const theta = (i / segs) * Math.PI * 2;
    pts.push({ x: cx + rx * Math.cos(theta), y: cy + ry * Math.sin(theta) });
  }
  return { points: pts, closed: true };
}

export function buildGeometrySubpaths(
  tag: string, getAttr: (name: string) => string | null, stepSvg: number, options: ParsePathOptions = {}
): Subpath[] {
  const close = options.closeEndpoint ?? false;
  const num = (name: string): number => Number(getAttr(name) ?? '0');
  if (tag === 'path') {
    const d = getAttr('d');
    return d && d.trim().length >= 2 ? parseSvgPathData(d, stepSvg, options) : [];
  }
  if (tag === 'rect') {
    const [x, y, w, h] = [num('x'), num('y'), num('width'), num('height')];
    if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) return [];
    const pts: SvgPoint[] = [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
    if (close) pts.push({ x, y });
    return [{ points: pts, closed: true }];
  }
  if (tag === 'circle' || tag === 'ellipse') {
    const [cx, cy, rx] = [num('cx'), num('cy'), num(tag === 'circle' ? 'r' : 'rx')];
    const ry = tag === 'circle' ? rx : num('ry');
    return [cx, cy, rx, ry].every(Number.isFinite) && rx > 0 && ry > 0
      ? [sampleCircleOrEllipse(cx, cy, rx, ry, stepSvg, close)]
      : [];
  }
  if (tag === 'line') {
    const [x1, y1, x2, y2] = [num('x1'), num('y1'), num('x2'), num('y2')];
    return [x1, y1, x2, y2].every(Number.isFinite) ? [{ points: [{ x: x1, y: y1 }, { x: x2, y: y2 }], closed: false }] : [];
  }
  if (tag === 'polygon' || tag === 'polyline') {
    const nums = parseNumericList(getAttr('points') ?? '', (options.maxPointsPerSubpath ?? 1_024) * 2);
    const minStepSq = stepSvg > 0 ? (stepSvg * 0.4) ** 2 : 0;
    const pts: SvgPoint[] = [];
    for (let i = 0; i + 1 < nums.length; i += 2) {
      const [px, py] = [nums[i]!, nums[i + 1]!];
      const prev = pts[pts.length - 1];
      if (!prev || i + 2 >= nums.length || (px - prev.x) ** 2 + (py - prev.y) ** 2 >= minStepSq) pts.push({ x: px, y: py });
    }
    if (pts.length < 2) return [];
    const closed = tag === 'polygon';
    if (closed && close && Math.hypot(pts[0]!.x - pts[pts.length - 1]!.x, pts[0]!.y - pts[pts.length - 1]!.y) > 1e-3) {
      pts.push({ x: pts[0]!.x, y: pts[0]!.y });
    }
    return [{ points: pts, closed }];
  }
  return [];
}

export function transformSubpathsAndComputeBBox(
  rawSubpaths: readonly Subpath[], matrix: AffineMatrix
): { subpaths: Subpath[]; bbox: SvgBBox } | null {
  const identity = isIdentityMatrix(matrix);
  let minX = Number.POSITIVE_INFINITY; let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY; let maxY = Number.NEGATIVE_INFINITY;
  const subpaths: Subpath[] = [];
  for (const sp of rawSubpaths) {
    if (sp.points.length < 2) continue;
    const pts: SvgPoint[] = [];
    for (const pt of sp.points) {
      const p = identity ? pt : applyMatrix(matrix, pt.x, pt.y);
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
      pts.push(p);
    }
    if (pts.length >= 2) subpaths.push({ points: pts, closed: sp.closed });
  }
  return subpaths.length > 0 && Number.isFinite(minX) ? { subpaths, bbox: { minX, minY, maxX, maxY } } : null;
}

export function pointToSegmentDistanceSq(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-9) return (px - ax) ** 2 + (py - ay) ** 2;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return (px - (ax + t * dx)) ** 2 + (py - (ay + t * dy)) ** 2;
}

export const distancePointToSegment = (px: number, py: number, ax: number, ay: number, bx: number, by: number): number =>
  Math.sqrt(pointToSegmentDistanceSq(px, py, ax, ay, bx, by));

export function distanceToPolyline(pt: SvgPoint, points: readonly SvgPoint[]): number {
  if (points.length === 0) return Number.POSITIVE_INFINITY;
  if (points.length === 1) return Math.hypot(pt.x - points[0]!.x, pt.y - points[0]!.y);
  let bestSq = Number.POSITIVE_INFINITY;
  for (let i = 1; i < points.length; i += 1) {
    const dSq = pointToSegmentDistanceSq(pt.x, pt.y, points[i - 1]!.x, points[i - 1]!.y, points[i]!.x, points[i]!.y);
    if (dSq < bestSq) bestSq = dSq;
  }
  return Math.sqrt(bestSq);
}

export function segmentsIntersect(
  ax: number, ay: number, bx: number, by: number,
  cx: number, cy: number, dx: number, dy: number,
  includeVertexHits = false
): boolean {
  const ccw = (p1x: number, p1y: number, p2x: number, p2y: number, p3x: number, p3y: number): number =>
    (p3y - p1y) * (p2x - p1x) - (p2y - p1y) * (p3x - p1x);
  const d1 = ccw(ax, ay, cx, cy, dx, dy);
  const d2 = ccw(bx, by, cx, cy, dx, dy);
  const d3 = ccw(ax, ay, bx, by, cx, cy);
  const d4 = ccw(ax, ay, bx, by, dx, dy);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  if (!includeVertexHits) return false;
  const eps = 1e-9;
  const abx = bx - ax;
  const aby = by - ay;
  const abLenSq = abx * abx + aby * aby;
  if (abLenSq <= eps) return false;
  const insideAB = (qx: number, qy: number): boolean => {
    const dot = (qx - ax) * abx + (qy - ay) * aby;
    return dot > eps * abLenSq && dot < (1 - eps) * abLenSq;
  };
  return (Math.abs(d3) <= eps && insideAB(cx, cy)) || (Math.abs(d4) <= eps && insideAB(dx, dy));
}
