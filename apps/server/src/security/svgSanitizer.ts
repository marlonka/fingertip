import { randomBytes } from 'node:crypto';
import { SaxesParser } from 'saxes';
import { SVG_SANITIZER_LIMITS, type SvgBBox, type SvgViewBox } from '@fingertip/shared';
import { payloadTooLargeError, unprocessableEntityError } from '../lib/errors.js';

export interface SanitizeSvgOptions {
  readonly diagramId?: string;
  readonly allowInternalMarkers?: boolean;
}
export interface SvgElementMetadata {
  readonly id: string | null;
  readonly tag: string;
  readonly nonRendered: boolean;
  readonly text?: string;
  readonly bboxNorm?: SvgBBox;
}
export interface SvgTextSummary {
  readonly id: string | null;
  readonly text: string;
  readonly xNorm: number;
  readonly yNorm: number;
}
export interface SvgClusterItem {
  readonly id: string;
  readonly tag: string;
  readonly count: number;
  readonly bboxNorm: SvgBBox;
  readonly fill?: string;
  readonly stroke?: string;
  readonly strokeWidth?: number;
  readonly closed: boolean;
  readonly outerHint: boolean;
  readonly clockPos: string;
}
export interface SanitizedSvgResult {
  readonly svg: string;
  readonly diagramId: string;
  readonly viewBox: SvgViewBox;
  readonly elementCount: number;
  readonly maxDepth: number;
  readonly strippedElements: readonly string[];
  readonly strippedAttributes: number;
  readonly elements: readonly SvgElementMetadata[];
  readonly texts: readonly SvgTextSummary[];
  readonly finalizedClusters: readonly SvgClusterItem[];
  readonly clusterSummaryJson: string;
}

interface AstNode {
  tag: string;
  rawId: string | null;
  classes: string[];
  rawInlineStyle: string | null;
  attrs: Map<string, string>;
  presentationAttrs: Map<string, string>;
  children: Array<AstNode | string>;
}
interface ParsedCssRule {
  tag: string | null;
  id: string | null;
  className: string | null;
  specificity: number;
  order: number;
  declarations: Map<string, string>;
}
interface RawCluster {
  id: string;
  tag: string;
  count: number;
  bboxNorm: SvgBBox;
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  closed: boolean;
}

const wordSet = (s: string): Set<string> => new Set(s.split(' '));

// Strict 21-element SVG allowlist (20 base elements + optional internal <marker>)
const BASE_ALLOWED_ELEMENTS = wordSet('svg g path circle ellipse rect line polyline polygon text tspan title desc defs clipPath mask linearGradient radialGradient stop pattern');
const TEXT_CONTAINER_ELEMENTS = wordSet('text tspan title desc');
const REFERENCED_CONTENT_ELEMENTS = wordSet('mask clipPath pattern marker');
const NESTED_REFERENCE_PROPS = wordSet('mask clip-path');
const NON_RENDERED_ELEMENTS = wordSet('defs clipPath mask pattern marker');
const PAINT_DEF_HREF_ELEMENTS = wordSet('linearGradient radialGradient pattern');
const URL_REF_PROPS = wordSet('fill stroke clip-path mask marker-start marker-mid marker-end');
const NUMERIC_PRESENTATION_PROPS = wordSet('stroke-width stroke-dashoffset stroke-miterlimit opacity fill-opacity stroke-opacity stop-opacity font-size letter-spacing word-spacing');
const SAFE_PRESENTATION_PROPS = wordSet('fill fill-opacity fill-rule stroke stroke-width stroke-opacity stroke-linecap stroke-linejoin stroke-miterlimit stroke-dasharray stroke-dashoffset opacity visibility display font-family font-size font-weight font-style text-anchor dominant-baseline letter-spacing word-spacing stop-color stop-opacity clip-rule clip-path mask marker-start marker-mid marker-end vector-effect paint-order color shape-rendering');
const ALLOWED_GEOMETRY_AND_STRUCT_ATTRS = wordSet('id class viewBox width height x y x1 y1 x2 y2 cx cy r rx ry d points dx dy rotate textLength lengthAdjust transform preserveAspectRatio gradientUnits gradientTransform spreadMethod fx fy fr offset patternUnits patternContentUnits patternTransform clipPathUnits maskUnits maskContentUnits refX refY markerWidth markerHeight markerUnits orient role aria-label aria-hidden aria-labelledby aria-describedby lang data-role');
const ARIA_ATTRS = wordSet('aria-label role aria-hidden aria-labelledby aria-describedby lang');
const KEYWORD_STRUCT_ATTRS = wordSet('gradientUnits spreadMethod patternUnits patternContentUnits clipPathUnits maskUnits maskContentUnits markerUnits lengthAdjust data-role');
const TRANSFORM_ATTRS = wordSet('transform gradientTransform patternTransform');
const NUMBER_LIST_STRUCT_ATTRS = wordSet('dx dy rotate');
const SAFE_LENGTH_UNITS = wordSet('% px pt em rem mm cm in');
const SAFE_PRESERVE_AR_ALIGN = wordSet('none xMinYMin xMidYMin xMaxYMin xMinYMid xMidYMid xMaxYMid xMinYMax xMidYMax xMaxYMax');
const ALLOWED_PAINT_ORDERS = wordSet('normal fill stroke markers');
const CLOSED_PRIMITIVE_TAGS = wordSet('circle ellipse rect polygon');
const SKIP_CLUSTER_TAGS = wordSet('svg g text tspan title desc');
const OUTER_ID_HINT_TOKENS = wordSet('outer silhouette outline contour boundary perimeter shell hull');
const WHITE_OR_NONE_COLORS = new Set(['none', 'transparent', 'white', '#fff', '#ffffff', 'rgb(255,255,255)', 'rgb(255, 255, 255)']);
const FORBIDDEN_VALUE_SUBSTRINGS = ['javascript:', 'vbscript:', 'data:', 'expression(', '@import', '-moz-binding', 'behavior:', 'http://', 'https://', '//'] as const;

const SAFE_ID_RE = /^[A-Za-z_][A-Za-z0-9_.:-]{0,120}$/;
const SAFE_CLASS_TOKEN_RE = /^[A-Za-z_][A-Za-z0-9_-]{0,80}$/;
const SAFE_TAG_SELECTOR_RE = /^[A-Za-z][A-Za-z0-9-]{0,40}$/;
const SAFE_NUMBER_LIST_RE = /^[\d\s.,eE+-]{1,256}$/;
const SAFE_COLOR_RE = /^(?:#[0-9a-fA-F]{3,8}|none|transparent|currentColor|inherit|[a-zA-Z]{3,24}|rgba?\(\s*[\d.\s,%+-]{1,48}\)|hsla?\(\s*[\d.\s,%+-]{1,48}\))$/;
const SAFE_FONT_FAMILY_RE = /^[A-Za-z0-9\s,'"-]{1,200}$/;
const SAFE_KEYWORD_RE = /^[A-Za-z0-9_-]{1,40}$/;
const SAFE_URL_HASH_RE = /^url\(\s*#([A-Za-z_][A-Za-z0-9_.:-]{0,120})\s*\)$/i;
const SAFE_LOCAL_HASH_RE = /^#([A-Za-z_][A-Za-z0-9_.:-]{0,120})$/;
const SAFE_PATH_DATA_RE = /^[MmZzLlHhVvCcSsQqTtAa0-9\s.,eE+-]+$/;
const SAFE_POINTS_RE = /^[\d\s.,eE+-]+$/;
const SAFE_TRANSFORM_FN_RE = /^(?:translate|scale|rotate|skewX|skewY|matrix)\([\d\s.,eE+-]{1,200}\)$/;
const SAFE_ARIA_TEXT_RE = /^[^<>]{0,240}$/;
const DOCTYPE_OR_ENTITY_RE = /<!\s*(?:DOCTYPE|ENTITY|ELEMENT|ATTLIST)\b/i;
const XML_STYLESHEET_RE = /<\?\s*xml-stylesheet\b/i;

const IMPORTANT_SUFFIX = '!important';
const MAX_STYLE_BYTES = 200_000;
const MAX_CLUSTER_SUMMARY_BYTES = 14_800;

const escapeXmlText = (v: string): string => v.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const escapeXmlAttr = (v: string): string => escapeXmlText(v).replaceAll('"', '&quot;').replaceAll("'", '&#39;');

function isSafeNumber(raw: string): boolean {
  if (raw.length === 0 || raw.length > 32) return false;
  let i = raw.charCodeAt(0) === 43 || raw.charCodeAt(0) === 45 ? 1 : 0;
  let digits = 0;
  let dots = 0;
  for (; i < raw.length; i += 1) {
    const c = raw.charCodeAt(i);
    if (c >= 48 && c <= 57) digits += 1;
    else if (c === 46 && dots === 0) dots = 1;
    else return false;
  }
  return digits > 0;
}

function tokenizePathData(d: string): string[] {
  const out: string[] = [];
  const len = d.length;
  let i = 0;
  while (i < len && out.length < 16_000) {
    const c = d.charCodeAt(i);
    if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) {
      out.push(d.charAt(i));
      i += 1;
      continue;
    }
    if ((c >= 48 && c <= 57) || c === 43 || c === 45 || c === 46) {
      const start = i;
      i += 1;
      let seenDot = c === 46;
      let seenExp = false;
      while (i < len) {
        const k = d.charCodeAt(i);
        if (k >= 48 && k <= 57) i += 1;
        else if (k === 46 && !seenDot && !seenExp) { seenDot = true; i += 1; }
        else if ((k === 101 || k === 69) && !seenExp) {
          seenExp = true;
          i += 1;
          if (i < len && (d.charCodeAt(i) === 43 || d.charCodeAt(i) === 45)) i += 1;
        } else break;
      }
      out.push(d.slice(start, i));
      continue;
    }
    i += 1;
  }
  return out;
}

function isSafeLength(raw: string): boolean {
  const lower = raw.toLowerCase();
  if (isSafeNumber(lower)) return true;
  for (const unit of SAFE_LENGTH_UNITS) {
    if (lower.endsWith(unit)) return isSafeNumber(lower.slice(0, -unit.length));
  }
  return false;
}

function isSafePreserveAspectRatio(raw: string): boolean {
  const parts = raw.trim().split(/\s+/);
  return parts.length >= 1 && parts.length <= 2 && SAFE_PRESERVE_AR_ALIGN.has(parts.at(0) ?? '') &&
    (parts.length === 1 || parts.at(1) === 'meet' || parts.at(1) === 'slice');
}

function containsForbiddenUriOrScript(value: string): boolean {
  const lower = value.toLowerCase();
  if (FORBIDDEN_VALUE_SUBSTRINGS.some((needle) => lower.includes(needle))) return true;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) return true;
  }
  return false;
}

function stripCssComments(css: string): string {
  let out = '';
  let pos = 0;
  while (pos < css.length) {
    const start = css.indexOf('/*', pos);
    if (start === -1) return out + css.slice(pos);
    out += css.slice(pos, start);
    const end = css.indexOf('*/', start + 2);
    if (end === -1) return out;
    pos = end + 2;
  }
  return out;
}

function sanitizePresentationValue(prop: string, rawValue: string): string | null {
  // Linear-time string trim avoids quadratic regex backtracking on long untrusted whitespace runs.
  let val = rawValue.trim();
  if (val.toLowerCase().endsWith(IMPORTANT_SUFFIX)) val = val.slice(0, -IMPORTANT_SUFFIX.length).trimEnd();
  if (!val || val.length > 256 || /[<>{};\\]/.test(val) || containsForbiddenUriOrScript(val)) return null;

  if (URL_REF_PROPS.has(prop)) {
    const targetId = SAFE_URL_HASH_RE.exec(val)?.at(1);
    if (targetId) return `url(#${targetId})`;
    if (val.toLowerCase().includes('url(')) return null;
    if (prop === 'fill' || prop === 'stroke') return SAFE_COLOR_RE.test(val) ? val : null;
    return val === 'none' ? 'none' : null;
  }
  if (prop === 'stop-color' || prop === 'color') return SAFE_COLOR_RE.test(val) ? val : null;
  if (prop === 'font-family') return SAFE_FONT_FAMILY_RE.test(val) ? val : null;
  if (NUMERIC_PRESENTATION_PROPS.has(prop)) return isSafeLength(val) || SAFE_KEYWORD_RE.test(val) ? val : null;
  if (prop === 'stroke-dasharray') return val === 'none' || SAFE_NUMBER_LIST_RE.test(val) ? val : null;
  if (prop === 'paint-order') {
    const toks = val.split(/\s+/);
    return toks.every((t) => ALLOWED_PAINT_ORDERS.has(t)) ? toks.join(' ') : null;
  }
  return SAFE_KEYWORD_RE.test(val) ? val : null;
}

function parseSafeDeclarations(block: string): Map<string, string> {
  const decls = new Map<string, string>();
  for (const part of block.split(';')) {
    const colon = part.indexOf(':');
    if (colon <= 0) continue;
    const prop = part.slice(0, colon).trim().toLowerCase();
    if (!SAFE_PRESENTATION_PROPS.has(prop)) continue;
    const safeVal = sanitizePresentationValue(prop, part.slice(colon + 1).trim());
    if (safeVal !== null) decls.set(prop, safeVal);
  }
  return decls;
}

function parseSimpleSelector(rawSelector: string): Omit<ParsedCssRule, 'order' | 'declarations'> | null {
  const sel = rawSelector.trim();
  if (!sel || sel.length > 160 || /[ >+~[:]/.test(sel)) return null;
  const hashIdx = sel.indexOf('#');
  if (hashIdx === 0) return SAFE_ID_RE.test(sel.slice(1)) ? { tag: null, id: sel.slice(1), className: null, specificity: 100 } : null;
  if (hashIdx > 0) {
    const [tag, id] = [sel.slice(0, hashIdx), sel.slice(hashIdx + 1)];
    return SAFE_TAG_SELECTOR_RE.test(tag) && SAFE_ID_RE.test(id) ? { tag, id, className: null, specificity: 101 } : null;
  }
  const dotIdx = sel.indexOf('.');
  if (dotIdx === 0) return SAFE_CLASS_TOKEN_RE.test(sel.slice(1)) ? { tag: null, id: null, className: sel.slice(1), specificity: 10 } : null;
  if (dotIdx > 0) {
    const [tag, cls] = [sel.slice(0, dotIdx), sel.slice(dotIdx + 1)];
    return SAFE_TAG_SELECTOR_RE.test(tag) && SAFE_CLASS_TOKEN_RE.test(cls) ? { tag, id: null, className: cls, specificity: 11 } : null;
  }
  return SAFE_TAG_SELECTOR_RE.test(sel) ? { tag: sel, id: null, className: null, specificity: 1 } : null;
}

function parseStylesheetRules(cssText: string): ParsedCssRule[] {
  const stripped = stripCssComments(cssText);
  const rules: ParsedCssRule[] = [];
  let pos = 0;
  let order = 0;

  while (pos < stripped.length) {
    while (pos < stripped.length && /\s/.test(stripped.charAt(pos))) pos += 1;
    if (pos >= stripped.length) break;
    if (stripped.charAt(pos) === '@') {
      const semi = stripped.indexOf(';', pos);
      const open = stripped.indexOf('{', pos);
      if (semi !== -1 && (open === -1 || semi < open)) { pos = semi + 1; continue; }
      if (open === -1) break;
      let depth = 1;
      for (pos = open + 1; pos < stripped.length && depth > 0; pos += 1) {
        const ch = stripped.charAt(pos);
        if (ch === '{') depth += 1;
        else if (ch === '}') depth -= 1;
      }
      continue;
    }
    const open = stripped.indexOf('{', pos);
    const close = open === -1 ? -1 : stripped.indexOf('}', open + 1);
    if (open === -1 || close === -1) break;
    const declarations = parseSafeDeclarations(stripped.slice(open + 1, close));
    const selectorChunk = stripped.slice(pos, open);
    pos = close + 1;
    if (declarations.size === 0) continue;
    for (const rawSel of selectorChunk.split(',')) {
      const parsedSel = parseSimpleSelector(rawSel);
      if (parsedSel) rules.push({ ...parsedSel, order: (order += 1), declarations });
    }
  }
  return rules;
}

function sanitizeTransform(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512 || containsForbiddenUriOrScript(trimmed)) return null;
  const parts: string[] = [];
  let pos = 0;
  while (pos < trimmed.length) {
    while (pos < trimmed.length && /[\s,]/.test(trimmed.charAt(pos))) pos += 1;
    if (pos >= trimmed.length) break;
    const closeIdx = trimmed.indexOf(')', pos);
    if (closeIdx === -1) return null;
    const segment = trimmed.slice(pos, closeIdx + 1).trim();
    if (!SAFE_TRANSFORM_FN_RE.test(segment)) return null;
    parts.push(segment);
    pos = closeIdx + 1;
  }
  return parts.length > 0 ? parts.join(' ') : null;
}

function sanitizeGeometryOrStructAttr(name: string, rawValue: string): string | null {
  const value = rawValue.trim();
  if (!value || containsForbiddenUriOrScript(value)) return null;
  if (name === 'd' || name === 'points') {
    if (value.length > SVG_SANITIZER_LIMITS.MAX_PATH_ATTR_CHARS) {
      throw unprocessableEntityError(`SVG ${name === 'd' ? 'path data' : 'points attribute'} exceeds 100,000 character limit.`, 'svg_path_too_large');
    }
    return (name === 'd' ? SAFE_PATH_DATA_RE : SAFE_POINTS_RE).test(value) ? value : null;
  }
  if (TRANSFORM_ATTRS.has(name)) return sanitizeTransform(value);
  if (name === 'viewBox' || NUMBER_LIST_STRUCT_ATTRS.has(name)) return SAFE_NUMBER_LIST_RE.test(value) ? value : null;
  if (name === 'preserveAspectRatio') return isSafePreserveAspectRatio(value) ? value : null;
  if (name === 'class') {
    const safe = value.split(/\s+/).filter((t) => SAFE_CLASS_TOKEN_RE.test(t)).slice(0, 16);
    return safe.length > 0 ? safe.join(' ') : null;
  }
  if (name === 'id') return SAFE_ID_RE.test(value) ? value : null;
  if (ARIA_ATTRS.has(name)) return SAFE_ARIA_TEXT_RE.test(value) ? value : null;
  if (KEYWORD_STRUCT_ATTRS.has(name)) return SAFE_KEYWORD_RE.test(value) ? value : null;
  if (name === 'orient') return value === 'auto' || value === 'auto-start-reverse' || isSafeLength(value) ? value : null;
  return isSafeLength(value) ? value : null;
}

function parseNumber(raw: string | undefined): number | null {
  const trimmed = raw?.trim();
  if (!trimmed || !/^[+-]?[\d.]/.test(trimmed)) return null;
  const parsed = Number.parseFloat(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

function extractViewBox(root: AstNode): SvgViewBox {
  const vbRaw = root.attrs.get('viewBox');
  if (vbRaw) {
    const [x, y, w, h] = vbRaw.trim().split(/[\s,]+/).map(Number).filter(Number.isFinite);
    if (x !== undefined && y !== undefined && w !== undefined && h !== undefined && w > 0 && h > 0) return { x, y, width: w, height: h };
  }
  const [w, h] = [parseNumber(root.attrs.get('width')), parseNumber(root.attrs.get('height'))];
  return w !== null && h !== null && w > 0 && h > 0 ? { x: 0, y: 0, width: w, height: h } : { x: 0, y: 0, width: 1000, height: 1000 };
}

function parseSimpleTranslate(transform: string | undefined): { tx: number; ty: number } {
  const start = transform ? transform.indexOf('translate(') : -1;
  const end = start >= 0 && transform ? transform.indexOf(')', start + 10) : -1;
  if (start < 0 || end < 0 || !transform) return { tx: 0, ty: 0 };
  const [txRaw, tyRaw] = transform.slice(start + 10, end).trim().split(/[\s,]+/).filter(Boolean).map(Number);
  return { tx: Number.isFinite(txRaw) ? (txRaw ?? 0) : 0, ty: Number.isFinite(tyRaw) ? (tyRaw ?? 0) : 0 };
}

function estimatePathBBox(d: string): SvgBBox | null {
  let [minX, minY, maxX, maxY, curX, curY, startX, startY] = [Infinity, Infinity, -Infinity, -Infinity, 0, 0, 0, 0];
  let cmd = '';
  const include = (x: number, y: number): void => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };
  const tokens = tokenizePathData(d);
  let idx = 0;
  const readNums = (count: number): number[] | null => {
    const out: number[] = [];
    for (let k = 0; k < count; k += 1) {
      const tok = tokens.at(idx);
      if (!tok || /^[A-Za-z]$/.test(tok)) return null;
      idx += 1;
      const val = Number(tok);
      if (!Number.isFinite(val)) return null;
      out.push(val);
    }
    return out;
  };

  while (idx < tokens.length) {
    const peek = tokens.at(idx);
    if (peek && /^[A-Za-z]$/.test(peek)) {
      cmd = peek;
      idx += 1;
      if (cmd === 'Z' || cmd === 'z') { curX = startX; curY = startY; continue; }
    }
    if (!cmd) break;
    const isRel = cmd === cmd.toLowerCase();
    const upper = cmd.toUpperCase();
    const step = (x: number, y: number): void => { curX = isRel ? curX + x : x; curY = isRel ? curY + y : y; include(curX, curY); };
    const pt = (x: number, y: number): void => include(isRel ? curX + x : x, isRel ? curY + y : y);

    if (upper === 'M' || upper === 'L' || upper === 'T') {
      const p = readNums(2);
      if (!p) break;
      step(p[0] ?? 0, p[1] ?? 0);
      if (upper === 'M') { startX = curX; startY = curY; cmd = isRel ? 'l' : 'L'; }
    } else if (upper === 'H' || upper === 'V') {
      const p = readNums(1);
      if (!p) break;
      if (upper === 'H') curX = isRel ? curX + (p[0] ?? 0) : (p[0] ?? 0);
      else curY = isRel ? curY + (p[0] ?? 0) : (p[0] ?? 0);
      include(curX, curY);
    } else if (upper === 'C') {
      const p = readNums(6);
      if (!p) break;
      pt(p[0] ?? 0, p[1] ?? 0);
      pt(p[2] ?? 0, p[3] ?? 0);
      step(p[4] ?? 0, p[5] ?? 0);
    } else if (upper === 'S' || upper === 'Q') {
      const p = readNums(4);
      if (!p) break;
      pt(p[0] ?? 0, p[1] ?? 0);
      step(p[2] ?? 0, p[3] ?? 0);
    } else if (upper === 'A') {
      const p = readNums(7);
      if (!p) break;
      step(p[5] ?? 0, p[6] ?? 0);
    } else break;
  }
  return Number.isFinite(minX) && Number.isFinite(minY) ? { minX, minY, maxX, maxY } : null;
}

function estimateNodeBBox(node: AstNode, offsetX: number, offsetY: number): SvgBBox | null {
  const own = parseSimpleTranslate(node.attrs.get('transform'));
  const [ox, oy] = [offsetX + own.tx, offsetY + own.ty];
  const num = (attr: string): number => parseNumber(node.attrs.get(attr)) ?? 0;

  switch (node.tag) {
    case 'rect': {
      const [x, y, w, h] = [num('x') + ox, num('y') + oy, num('width'), num('height')];
      return w > 0 || h > 0 ? { minX: x, minY: y, maxX: x + w, maxY: y + h } : null;
    }
    case 'circle': {
      const [cx, cy, r] = [num('cx') + ox, num('cy') + oy, Math.abs(num('r'))];
      return r > 0 ? { minX: cx - r, minY: cy - r, maxX: cx + r, maxY: cy + r } : null;
    }
    case 'ellipse': {
      const [cx, cy, rx, ry] = [num('cx') + ox, num('cy') + oy, Math.abs(num('rx')), Math.abs(num('ry'))];
      return rx > 0 || ry > 0 ? { minX: cx - rx, minY: cy - ry, maxX: cx + rx, maxY: cy + ry } : null;
    }
    case 'line': {
      const [x1, y1, x2, y2] = [num('x1') + ox, num('y1') + oy, num('x2') + ox, num('y2') + oy];
      return { minX: Math.min(x1, x2), minY: Math.min(y1, y2), maxX: Math.max(x1, x2), maxY: Math.max(y1, y2) };
    }
    case 'polygon':
    case 'polyline': {
      const nums = node.attrs.get('points')?.trim().split(/[\s,]+/).map(Number).filter(Number.isFinite) ?? [];
      if (nums.length < 2) return null;
      let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
      for (let i = 0; i + 1 < nums.length; i += 2) {
        const [px, py] = [(nums.at(i) ?? 0) + ox, (nums.at(i + 1) ?? 0) + oy];
        if (px < minX) minX = px;
        if (py < minY) minY = py;
        if (px > maxX) maxX = px;
        if (py > maxY) maxY = py;
      }
      return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
    }
    case 'path': {
      const d = node.attrs.get('d');
      const local = d ? estimatePathBBox(d) : null;
      return local ? { minX: local.minX + ox, minY: local.minY + oy, maxX: local.maxX + ox, maxY: local.maxY + oy } : null;
    }
    case 'text': {
      const [x, y] = [num('x') + ox, num('y') + oy];
      return { minX: x, minY: y, maxX: x, maxY: y };
    }
    default: return null;
  }
}

const clampNorm = (v: number): number => (Number.isFinite(v) ? Math.max(0, Math.min(1000, Math.round(v))) : 0);

function normalizeBBox(b: SvgBBox, vb: SvgViewBox): SvgBBox {
  const [x1, y1, x2, y2] = [
    clampNorm(((b.minX - vb.x) / vb.width) * 1000), clampNorm(((b.minY - vb.y) / vb.height) * 1000),
    clampNorm(((b.maxX - vb.x) / vb.width) * 1000), clampNorm(((b.maxY - vb.y) / vb.height) * 1000),
  ];
  return { minX: Math.min(x1, x2), minY: Math.min(y1, y2), maxX: Math.max(x1, x2), maxY: Math.max(y1, y2) };
}

function collectNodeText(node: AstNode): string {
  const pieces: string[] = [];
  for (const child of node.children) {
    if (typeof child === 'string') pieces.push(child);
    else if (child.tag === 'tspan') pieces.push(collectNodeText(child));
  }
  return pieces.join(' ').replace(/\s+/g, ' ').trim();
}

function deriveClusterClockPos(b: SvgBBox): string {
  const [cx, cy] = [(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2];
  const vert = cy < 333 ? 'upper' : cy > 667 ? 'lower' : 'middle';
  const horiz = cx < 333 ? 'left' : cx > 667 ? 'right' : 'center';
  if (vert === 'middle') return horiz;
  return horiz === 'center' ? (vert === 'upper' ? 'top' : 'bottom') : `${vert}-${horiz}`;
}

const isCanvasBackdrop = (c: RawCluster): boolean =>
  c.tag === 'rect' &&
  c.bboxNorm.maxX - c.bboxNorm.minX >= 960 &&
  c.bboxNorm.maxY - c.bboxNorm.minY >= 960 &&
  (!c.fill || WHITE_OR_NONE_COLORS.has(c.fill.trim().toLowerCase())) &&
  (!c.stroke || WHITE_OR_NONE_COLORS.has(c.stroke.trim().toLowerCase()));

function finalizeClusters(rawClusters: readonly RawCluster[]): SvgClusterItem[] {
  let [maxSw, minPosSw] = [0, Infinity];
  for (const c of rawClusters) {
    if (isCanvasBackdrop(c) || c.strokeWidth === undefined || c.strokeWidth <= 0) continue;
    if (c.strokeWidth > maxSw) maxSw = c.strokeWidth;
    if (c.strokeWidth < minPosSw) minPosSw = c.strokeWidth;
  }
  const hasHierarchy = Number.isFinite(minPosSw) && maxSw >= minPosSw * 1.65 && maxSw >= 3;

  const entries = rawClusters.map((c) => {
    const backdrop = isCanvasBackdrop(c);
    const [w, h] = [c.bboxNorm.maxX - c.bboxNorm.minX, c.bboxNorm.maxY - c.bboxNorm.minY];
    const area = w * h;
    const explicitOuter = !backdrop && c.id.toLowerCase().split(/[^a-z0-9]+/).some((t) => OUTER_ID_HINT_TOKENS.has(t));
    const heavyStroke = !backdrop && c.strokeWidth !== undefined &&
      ((hasHierarchy && c.strokeWidth >= minPosSw * 1.65) || (c.strokeWidth >= 5 && c.strokeWidth >= maxSw * 0.78));
    const thinInterior = hasHierarchy && c.strokeWidth !== undefined && c.strokeWidth < minPosSw * 1.4;
    const dominant = !backdrop && (!thinInterior
      ? area >= 220_000 || (c.closed && area >= 120_000 && (w >= 380 || h >= 380))
      : area >= 480_000 && c.closed);

    const item: SvgClusterItem = {
      id: c.id, tag: c.tag, count: c.count, bboxNorm: c.bboxNorm, closed: c.closed,
      outerHint: explicitOuter || heavyStroke || dominant, clockPos: deriveClusterClockPos(c.bboxNorm),
      ...(c.fill ? { fill: c.fill } : {}),
      ...(c.stroke ? { stroke: c.stroke } : {}),
      ...(c.strokeWidth !== undefined ? { strokeWidth: Math.round(c.strokeWidth * 10) / 10 } : {}),
    };
    return { item, backdrop, area, span: Math.max(w, h) };
  });

  if (!entries.some((e) => e.item.outerHint)) {
    let best: (typeof entries)[number] | undefined;
    for (const e of entries) if (!e.backdrop && e.area >= 40_000 && e.span >= 250 && (!best || e.area > best.area)) best = e;
    if (best) best.item = { ...best.item, outerHint: true };
  }

  return entries
    .sort((a, b) => Number(a.backdrop) - Number(b.backdrop) || Number(b.item.outerHint) - Number(a.item.outerHint) || b.area - a.area)
    .map((e) => e.item);
}

function buildClusterSummaryJson(
  viewBox: SvgViewBox,
  elementCount: number,
  texts: readonly SvgTextSummary[],
  sortedClusters: readonly SvgClusterItem[]
): string {
  let maxClusters = Math.min(sortedClusters.length, 80);
  let maxTexts = Math.min(texts.length, 80);
  for (;;) {
    const json = JSON.stringify({
      viewBox, elementCount,
      texts: texts.slice(0, maxTexts).map((t) => ({ id: t.id, text: t.text.slice(0, 120), x: t.xNorm, y: t.yNorm })),
      clusters: sortedClusters.slice(0, maxClusters).map((c) => ({
        id: c.id, tag: c.tag, n: c.count, b: [c.bboxNorm.minX, c.bboxNorm.minY, c.bboxNorm.maxX, c.bboxNorm.maxY],
        ...(c.fill ? { fill: c.fill } : {}), ...(c.stroke ? { stroke: c.stroke } : {}),
        ...(c.strokeWidth !== undefined ? { sw: c.strokeWidth } : {}),
        closed: c.closed, outerHint: c.outerHint, clockPos: c.clockPos,
      })),
    });
    if (Buffer.byteLength(json, 'utf8') <= MAX_CLUSTER_SUMMARY_BYTES) return json;
    if (maxClusters > 8) maxClusters = Math.floor(maxClusters * 0.7);
    else if (maxTexts > 8) maxTexts = Math.floor(maxTexts * 0.7);
    else {
      return JSON.stringify({
        viewBox, elementCount,
        texts: texts.slice(0, 4).map((t) => ({ text: t.text.slice(0, 60), x: t.xNorm, y: t.yNorm })),
        clusters: sortedClusters.slice(0, 4).map((c) => ({
          id: c.id, b: [c.bboxNorm.minX, c.bboxNorm.minY, c.bboxNorm.maxX, c.bboxNorm.maxY],
          ...(c.strokeWidth !== undefined ? { sw: c.strokeWidth } : {}), outerHint: c.outerHint, clockPos: c.clockPos,
        })),
      });
    }
  }
}

export function sanitizeSvg(rawSvg: string, options: SanitizeSvgOptions = {}): SanitizedSvgResult {
  if (typeof rawSvg !== 'string') throw unprocessableEntityError('SVG input must be a string.', 'invalid_svg_input');
  const trimmed = rawSvg.replace(/^\uFEFF/, '').trim();
  if (!trimmed) throw unprocessableEntityError('SVG input is empty.', 'invalid_svg_input');
  if (Buffer.byteLength(trimmed, 'utf8') > SVG_SANITIZER_LIMITS.MAX_INPUT_BYTES) {
    throw payloadTooLargeError('SVG exceeds 1.5 MB maximum input limit.', 'svg_too_large');
  }
  if (DOCTYPE_OR_ENTITY_RE.test(trimmed)) throw unprocessableEntityError('SVG must not contain DOCTYPE or ENTITY declarations.', 'svg_doctype_forbidden');
  if (XML_STYLESHEET_RE.test(trimmed)) throw unprocessableEntityError('SVG must not contain xml-stylesheet processing instructions.', 'svg_pi_forbidden');

  const allowInternalMarkers = options.allowInternalMarkers ?? true;
  const diagramId = options.diagramId?.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 16) || randomBytes(4).toString('hex');
  const idPrefix = `ft_${diagramId}_`;

  const parser = new SaxesParser({ xmlns: false, position: false });
  const parseState: { rootNode: AstNode | null } = { rootNode: null };
  const nodeStack: AstNode[] = [];
  const strippedElementSet = new Set<string>();
  let [totalElements, currentDepth, maxDepth, skipDepth, styleDepth, strippedAttributes] = [0, 0, 0, 0, 0, 0];
  let styleBuffer = '';

  parser.on('doctype', () => { throw unprocessableEntityError('SVG must not contain DOCTYPE declarations.', 'svg_doctype_forbidden'); });
  parser.on('processinginstruction', (pi) => {
    if (pi.target.toLowerCase() !== 'xml') throw unprocessableEntityError('SVG processing instructions are not permitted.', 'svg_pi_forbidden');
  });
  parser.on('error', () => { throw unprocessableEntityError('SVG payload is not well-formed XML.', 'invalid_svg_xml'); });

  parser.on('opentag', (tag) => {
    if ((totalElements += 1) > SVG_SANITIZER_LIMITS.MAX_ELEMENTS) {
      throw unprocessableEntityError(`SVG exceeds maximum ${String(SVG_SANITIZER_LIMITS.MAX_ELEMENTS)} elements.`, 'svg_too_many_elements');
    }
    if ((currentDepth += 1) > SVG_SANITIZER_LIMITS.MAX_DEPTH) {
      throw unprocessableEntityError(`SVG exceeds maximum nesting depth of ${String(SVG_SANITIZER_LIMITS.MAX_DEPTH)}.`, 'svg_too_deep');
    }
    if (currentDepth > maxDepth) maxDepth = currentDepth;

    const attrEntries = Object.entries(tag.attributes);
    if (attrEntries.length > SVG_SANITIZER_LIMITS.MAX_ATTRS_PER_ELEMENT) {
      throw unprocessableEntityError(`SVG element <${tag.name}> exceeds maximum ${String(SVG_SANITIZER_LIMITS.MAX_ATTRS_PER_ELEMENT)} attributes.`, 'svg_too_many_attributes');
    }
    if (currentDepth === 1 && tag.name !== 'svg') throw unprocessableEntityError('Root element must be <svg>.', 'invalid_svg_root');
    if (skipDepth > 0 || tag.name === 'style' || (!BASE_ALLOWED_ELEMENTS.has(tag.name) && !(allowInternalMarkers && tag.name === 'marker'))) {
      if (skipDepth === 0 && tag.name === 'style') styleDepth += 1;
      skipDepth += 1;
      strippedElementSet.add(tag.name);
      return;
    }

    const attrs = new Map<string, string>();
    const presentationAttrs = new Map<string, string>();
    let rawId: string | null = null;
    let classes: string[] = [];
    let rawInlineStyle: string | null = null;

    for (const [attrName, attrValue] of attrEntries) {
      const lower = attrName.toLowerCase();
      if (lower.startsWith('on')) strippedAttributes += 1;
      else if (lower === 'style') { rawInlineStyle = attrValue; strippedAttributes += 1; }
      else if (lower === 'xmlns' || lower.startsWith('xmlns:')) continue;
      else if (lower === 'href' || lower === 'xlink:href') {
        const target = PAINT_DEF_HREF_ELEMENTS.has(tag.name) ? SAFE_LOCAL_HASH_RE.exec(attrValue.trim())?.at(1) : undefined;
        if (target) attrs.set('href', `#${target}`);
        else strippedAttributes += 1;
      } else if (SAFE_PRESENTATION_PROPS.has(lower)) {
        const safe = sanitizePresentationValue(lower, attrValue);
        if (safe !== null) presentationAttrs.set(lower, safe);
        else strippedAttributes += 1;
      } else if (ALLOWED_GEOMETRY_AND_STRUCT_ATTRS.has(attrName)) {
        const safe = sanitizeGeometryOrStructAttr(attrName, attrValue);
        if (safe === null) strippedAttributes += 1;
        else if (attrName === 'id') rawId = safe;
        else if (attrName === 'class') { classes = safe.split(/\s+/).filter(Boolean); attrs.set('class', safe); }
        else attrs.set(attrName, safe);
      } else strippedAttributes += 1;
    }

    const node: AstNode = { tag: tag.name, rawId, classes, rawInlineStyle, attrs, presentationAttrs, children: [] };
    const parent = nodeStack.at(-1);
    if (parent) parent.children.push(node);
    else parseState.rootNode = node;
    nodeStack.push(node);
  });

  const handleText = (chunk: string): void => {
    if (styleDepth > 0) { if (styleBuffer.length + chunk.length <= MAX_STYLE_BYTES) styleBuffer += chunk; return; }
    if (skipDepth > 0) return;
    const current = nodeStack.at(-1);
    if (current && TEXT_CONTAINER_ELEMENTS.has(current.tag)) current.children.push(chunk);
  };
  parser.on('text', handleText);
  parser.on('cdata', handleText);
  parser.on('closetag', (tag) => {
    currentDepth = Math.max(0, currentDepth - 1);
    if (skipDepth > 0) { skipDepth -= 1; if (tag.name === 'style' && styleDepth > 0) styleDepth -= 1; return; }
    nodeStack.pop();
  });

  parser.write(trimmed).close();
  const { rootNode } = parseState;
  if (!rootNode) throw unprocessableEntityError('No valid <svg> root element found.', 'invalid_svg_root');

  const cssRules = styleBuffer ? parseStylesheetRules(styleBuffer) : [];
  const [rulesById, rulesByClass, rulesByTag] = [new Map<string, ParsedCssRule[]>(), new Map<string, ParsedCssRule[]>(), new Map<string, ParsedCssRule[]>()];
  const pushRule = (map: Map<string, ParsedCssRule[]>, key: string, rule: ParsedCssRule): void => {
    const list = map.get(key);
    if (list) list.push(rule);
    else map.set(key, [rule]);
  };
  for (const rule of cssRules) {
    if (rule.id !== null) pushRule(rulesById, rule.id, rule);
    else if (rule.className !== null) pushRule(rulesByClass, rule.className, rule);
    else if (rule.tag !== null) pushRule(rulesByTag, rule.tag, rule);
  }

  const idMap = new Map<string, string>();
  const collectIds = (node: AstNode): void => {
    if (node.rawId) idMap.set(node.rawId, node.rawId.startsWith(idPrefix) ? node.rawId : `${idPrefix}${node.rawId}`);
    for (const child of node.children) if (typeof child !== 'string') collectIds(child);
  };
  collectIds(rootNode);
  const prefixRefId = (ref: string): string => idMap.get(ref) ?? (ref.startsWith(idPrefix) ? ref : `${idPrefix}${ref}`);

  const applyCascadeAndPrefix = (node: AstNode, insideReferenced = false): void => {
    const resolved = new Map<string, { value: string; specificity: number; order: number }>();
    for (const [prop, value] of node.presentationAttrs) resolved.set(prop, { value, specificity: 0, order: 0 });
    if (cssRules.length > 0) {
      const applyList = (list: readonly ParsedCssRule[] | undefined): void => {
        if (!list) return;
        for (const rule of list) {
          if (rule.tag !== null && rule.tag !== node.tag) continue;
          for (const [prop, value] of rule.declarations) {
            const prev = resolved.get(prop);
            if (!prev || rule.specificity > prev.specificity || (rule.specificity === prev.specificity && rule.order >= prev.order)) {
              resolved.set(prop, { value, specificity: rule.specificity, order: rule.order });
            }
          }
        }
      };
      applyList(rulesByTag.get(node.tag));
      for (const cls of node.classes) applyList(rulesByClass.get(cls));
      if (node.rawId !== null) applyList(rulesById.get(node.rawId));
    }
    if (node.rawInlineStyle) {
      for (const [prop, value] of parseSafeDeclarations(node.rawInlineStyle)) {
        resolved.set(prop, { value, specificity: 1000, order: Number.MAX_SAFE_INTEGER });
      }
    }
    for (const [prop, entry] of resolved) {
      if (insideReferenced && NESTED_REFERENCE_PROPS.has(prop)) { strippedAttributes += 1; continue; }
      const refId = URL_REF_PROPS.has(prop) ? SAFE_URL_HASH_RE.exec(entry.value)?.at(1) : undefined;
      node.attrs.set(prop, refId ? `url(#${prefixRefId(refId)})` : entry.value);
    }
    if (node.rawId) node.attrs.set('id', prefixRefId(node.rawId));
    const localHref = node.attrs.get('href');
    if (localHref?.startsWith('#')) node.attrs.set('href', `#${prefixRefId(localHref.slice(1))}`);
    for (const ariaAttr of ['aria-labelledby', 'aria-describedby'] as const) {
      const ariaVal = node.attrs.get(ariaAttr);
      if (!ariaVal) continue;
      const remapped = ariaVal.split(/\s+/).filter((t) => SAFE_ID_RE.test(t)).map(prefixRefId).join(' ');
      if (remapped) node.attrs.set(ariaAttr, remapped);
      else node.attrs.delete(ariaAttr);
    }
    const childInsideRef = insideReferenced || REFERENCED_CONTENT_ELEMENTS.has(node.tag);
    for (const child of node.children) if (typeof child !== 'string') applyCascadeAndPrefix(child, childInsideRef);
  };
  applyCascadeAndPrefix(rootNode);

  const viewBox = extractViewBox(rootNode);
  rootNode.attrs.set('viewBox', `${String(viewBox.x)} ${String(viewBox.y)} ${String(viewBox.width)} ${String(viewBox.height)}`);

  const elements: SvgElementMetadata[] = [];
  const texts: SvgTextSummary[] = [];
  const clusterMap = new Map<string, RawCluster>();
  let survivingElementCount = 0;

  const extractMetadata = (
    node: AstNode, ancestorNonRendered: boolean, offsetX: number, offsetY: number,
    groupKey: string | null, inheritedStroke: string | undefined, inheritedSw: number | undefined
  ): void => {
    survivingElementCount += 1;
    const nonRendered =
      ancestorNonRendered || NON_RENDERED_ELEMENTS.has(node.tag) ||
      node.attrs.get('display')?.toLowerCase() === 'none' || node.attrs.get('visibility')?.toLowerCase() === 'hidden';
    const ownId = node.attrs.get('id') ?? null;
    const rawBBox = nonRendered ? null : estimateNodeBBox(node, offsetX, offsetY);
    const bboxNorm = rawBBox ? normalizeBBox(rawBBox, viewBox) : undefined;
    const effectiveStroke = node.attrs.get('stroke') ?? inheritedStroke;
    const parsedSw = parseNumber(node.attrs.get('stroke-width'));
    const effectiveSw = parsedSw !== null && parsedSw > 0 ? parsedSw : inheritedSw;

    const textContent = node.tag === 'text' && !nonRendered ? collectNodeText(node) : '';
    if (textContent) texts.push({ id: ownId, text: textContent, xNorm: bboxNorm?.minX ?? 0, yNorm: bboxNorm?.minY ?? 0 });
    elements.push({ id: ownId, tag: node.tag, nonRendered, ...(textContent ? { text: textContent } : {}), ...(bboxNorm ? { bboxNorm } : {}) });

    if (!nonRendered && bboxNorm && !SKIP_CLUSTER_TAGS.has(node.tag)) {
      const clusterId = ownId ?? groupKey ?? `${node.tag}_${String(Math.floor(bboxNorm.minX / 125))}_${String(Math.floor(bboxNorm.minY / 125))}`;
      const fill = node.attrs.get('fill');
      const dAttr = node.tag === 'path' ? (node.attrs.get('d') ?? '') : '';
      const isClosed = CLOSED_PRIMITIVE_TAGS.has(node.tag) || (node.tag === 'path' && (dAttr.includes('Z') || dAttr.includes('z')));
      const existing = clusterMap.get(clusterId);
      if (existing) {
        existing.count += 1;
        existing.bboxNorm = {
          minX: Math.min(existing.bboxNorm.minX, bboxNorm.minX), minY: Math.min(existing.bboxNorm.minY, bboxNorm.minY),
          maxX: Math.max(existing.bboxNorm.maxX, bboxNorm.maxX), maxY: Math.max(existing.bboxNorm.maxY, bboxNorm.maxY),
        };
        if (isClosed) existing.closed = true;
        if (effectiveSw !== undefined && (existing.strokeWidth === undefined || effectiveSw > existing.strokeWidth)) existing.strokeWidth = effectiveSw;
        if (!existing.fill && fill && fill !== 'none') existing.fill = fill;
        if (!existing.stroke && effectiveStroke && effectiveStroke !== 'none') existing.stroke = effectiveStroke;
      } else {
        clusterMap.set(clusterId, {
          id: clusterId, tag: node.tag, count: 1, bboxNorm, closed: isClosed,
          ...(fill && fill !== 'none' ? { fill } : {}),
          ...(effectiveStroke && effectiveStroke !== 'none' ? { stroke: effectiveStroke } : {}),
          ...(effectiveSw !== undefined ? { strokeWidth: effectiveSw } : {}),
        });
      }
    }

    const ownTr = parseSimpleTranslate(node.attrs.get('transform'));
    const nextGroupKey = node.tag === 'g' && (ownId || node.classes.length > 0) ? (ownId ?? node.classes.at(0) ?? groupKey) : groupKey;
    for (const child of node.children) {
      if (typeof child !== 'string') extractMetadata(child, nonRendered, offsetX + ownTr.tx, offsetY + ownTr.ty, nextGroupKey, effectiveStroke, effectiveSw);
    }
  };
  extractMetadata(rootNode, false, 0, 0, null, undefined, undefined);

  const parts: string[] = [];
  const serialize = (node: AstNode, isRoot: boolean): void => {
    parts.push('<', node.tag);
    if (isRoot) parts.push(' xmlns="http://www.w3.org/2000/svg"');
    for (const [name, value] of node.attrs) parts.push(' ', name, '="', escapeXmlAttr(value), '"');
    if (node.children.length === 0) { parts.push('/>'); return; }
    parts.push('>');
    for (const child of node.children) {
      if (typeof child === 'string') parts.push(escapeXmlText(child));
      else serialize(child, false);
    }
    parts.push('</', node.tag, '>');
  };
  serialize(rootNode, true);

  const finalizedClusters = finalizeClusters(Array.from(clusterMap.values()));
  return {
    svg: parts.join(''), diagramId, viewBox, elementCount: survivingElementCount, maxDepth,
    strippedElements: Array.from(strippedElementSet), strippedAttributes, elements, texts, finalizedClusters,
    clusterSummaryJson: buildClusterSummaryJson(viewBox, survivingElementCount, texts, finalizedClusters),
  };
}
