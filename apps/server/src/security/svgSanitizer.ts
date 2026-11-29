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

// Strict 21-element SVG allowlist (20 base elements + optional internal <marker>)
const BASE_ALLOWED_ELEMENTS = new Set<string>([
  'svg',
  'g',
  'path',
  'circle',
  'ellipse',
  'rect',
  'line',
  'polyline',
  'polygon',
  'text',
  'tspan',
  'title',
  'desc',
  'defs',
  'clipPath',
  'mask',
  'linearGradient',
  'radialGradient',
  'stop',
  'pattern',
]);

const TEXT_CONTAINER_ELEMENTS = new Set<string>(['text', 'tspan', 'title', 'desc']);

// Content of these elements is re-rendered once per reference. Letting that content reference
// further masks or clip paths makes render cost exponential in a few dozen elements.
const REFERENCED_CONTENT_ELEMENTS = new Set<string>(['mask', 'clipPath', 'pattern', 'marker']);
const NESTED_REFERENCE_PROPS = new Set<string>(['mask', 'clip-path']);

const NON_RENDERED_ELEMENTS = new Set<string>([
  'defs',
  'clipPath',
  'mask',
  'pattern',
  'marker',
]);

const PAINT_DEF_HREF_ELEMENTS = new Set<string>([
  'linearGradient',
  'radialGradient',
  'pattern',
]);

const URL_REF_PROPS = new Set<string>([
  'fill',
  'stroke',
  'clip-path',
  'mask',
  'marker-start',
  'marker-mid',
  'marker-end',
]);

const SAFE_PRESENTATION_PROPS = new Set<string>([
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-miterlimit',
  'stroke-dasharray',
  'stroke-dashoffset',
  'opacity',
  'visibility',
  'display',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'text-anchor',
  'dominant-baseline',
  'letter-spacing',
  'word-spacing',
  'stop-color',
  'stop-opacity',
  'clip-rule',
  'clip-path',
  'mask',
  'marker-start',
  'marker-mid',
  'marker-end',
  'vector-effect',
  'paint-order',
  'color',
  'shape-rendering',
]);

const ALLOWED_GEOMETRY_AND_STRUCT_ATTRS = new Set<string>([
  'id',
  'class',
  'viewBox',
  'width',
  'height',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'd',
  'points',
  'dx',
  'dy',
  'rotate',
  'textLength',
  'lengthAdjust',
  'transform',
  'preserveAspectRatio',
  'gradientUnits',
  'gradientTransform',
  'spreadMethod',
  'fx',
  'fy',
  'fr',
  'offset',
  'patternUnits',
  'patternContentUnits',
  'patternTransform',
  'clipPathUnits',
  'maskUnits',
  'maskContentUnits',
  'refX',
  'refY',
  'markerWidth',
  'markerHeight',
  'markerUnits',
  'orient',
  'role',
  'aria-label',
  'aria-hidden',
  'aria-labelledby',
  'aria-describedby',
  'lang',
  'data-role',
]);

const SAFE_ID_RE = /^[A-Za-z_][A-Za-z0-9_.:-]{0,120}$/;
const SAFE_CLASS_TOKEN_RE = /^[A-Za-z_][A-Za-z0-9_-]{0,80}$/;
const SAFE_TAG_SELECTOR_RE = /^[A-Za-z][A-Za-z0-9-]{0,40}$/;
const SAFE_NUMBER_LIST_RE = /^[\d\s.,eE+-]{1,256}$/;
const SAFE_INT_RE = /^[+-]?\d+$/;
const SAFE_DEC_RE = /^[+-]?\d+\.\d+$/;
const SAFE_LEAD_DEC_RE = /^[+-]?\.\d+$/;
const SAFE_LENGTH_UNITS = new Set<string>(['%', 'px', 'pt', 'em', 'rem', 'mm', 'cm', 'in']);
const SAFE_COLOR_RE =
  /^(?:#[0-9a-fA-F]{3,8}|none|transparent|currentColor|inherit|[a-zA-Z]{3,24}|rgba?\(\s*[\d.\s,%+-]{1,48}\)|hsla?\(\s*[\d.\s,%+-]{1,48}\))$/;
const SAFE_FONT_FAMILY_RE = /^[A-Za-z0-9\s,'"-]{1,200}$/;
const SAFE_KEYWORD_RE = /^[A-Za-z0-9_-]{1,40}$/;
const SAFE_URL_HASH_RE = /^url\(\s*#([A-Za-z_][A-Za-z0-9_.:-]{0,120})\s*\)$/i;
const SAFE_LOCAL_HASH_RE = /^#([A-Za-z_][A-Za-z0-9_.:-]{0,120})$/;
const SAFE_PATH_DATA_RE = /^[MmZzLlHhVvCcSsQqTtAa0-9\s.,eE+-]+$/;
const SAFE_TRANSFORM_FN_RE =
  /^(?:translate|scale|rotate|skewX|skewY|matrix)\([\d\s.,eE+-]{1,200}\)$/;
const SAFE_PRESERVE_AR_ALIGN = new Set<string>([
  'none',
  'xMinYMin',
  'xMidYMin',
  'xMaxYMin',
  'xMinYMid',
  'xMidYMid',
  'xMaxYMid',
  'xMinYMax',
  'xMidYMax',
  'xMaxYMax',
]);
const SAFE_ARIA_TEXT_RE = /^[^<>]{0,240}$/;
const ALLOWED_PAINT_ORDERS = new Set<string>(['normal', 'fill', 'stroke', 'markers']);

function isSafeNumberString(numStr: string): boolean {
  return SAFE_INT_RE.test(numStr) || SAFE_DEC_RE.test(numStr) || SAFE_LEAD_DEC_RE.test(numStr);
}

function isSafeLength(raw: string): boolean {
  const lower = raw.toLowerCase();
  if (isSafeNumberString(lower)) {
    return true;
  }
  for (const unit of SAFE_LENGTH_UNITS) {
    if (lower.endsWith(unit)) {
      const numericPart = lower.slice(0, lower.length - unit.length);
      return isSafeNumberString(numericPart);
    }
  }
  return false;
}

function isSafePreserveAspectRatio(raw: string): boolean {
  const parts = raw.trim().split(/\s+/);
  if (parts.length < 1 || parts.length > 2) {
    return false;
  }
  const align = parts.at(0) ?? '';
  if (!SAFE_PRESERVE_AR_ALIGN.has(align)) {
    return false;
  }
  if (parts.length === 2) {
    const meetOrSlice = parts.at(1);
    return meetOrSlice === 'meet' || meetOrSlice === 'slice';
  }
  return true;
}

const FORBIDDEN_VALUE_SUBSTRINGS: readonly string[] = [
  'javascript:',
  'vbscript:',
  'data:',
  'expression(',
  '@import',
  '-moz-binding',
  'behavior:',
  'http://',
  'https://',
  '//',
];

const DOCTYPE_OR_ENTITY_RE = /<!\s*(?:DOCTYPE|ENTITY|ELEMENT|ATTLIST)\b/i;
const XML_STYLESHEET_RE = /<\?\s*xml-stylesheet\b/i;
const MAX_STYLE_BYTES = 200_000;
const MAX_CLUSTER_SUMMARY_BYTES = 14_800;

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

function escapeXmlText(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function escapeXmlAttr(value: string): string {
  return escapeXmlText(value)
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function containsForbiddenUriOrScript(value: string): boolean {
  const lower = value.toLowerCase();
  for (const needle of FORBIDDEN_VALUE_SUBSTRINGS) {
    if (lower.includes(needle)) {
      return true;
    }
  }
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) {
      return true;
    }
  }
  return false;
}

function stripCssComments(css: string): string {
  let out = '';
  let pos = 0;
  while (pos < css.length) {
    const start = css.indexOf('/*', pos);
    if (start === -1) {
      out += css.slice(pos);
      break;
    }
    out += css.slice(pos, start);
    const end = css.indexOf('*/', start + 2);
    if (end === -1) {
      break;
    }
    pos = end + 2;
  }
  return out;
}

const IMPORTANT_SUFFIX = '!important';

function sanitizePresentationValue(prop: string, rawValue: string): string | null {
  // Plain string ops only: a `\s*!important\s*$` regex backtracks quadratically on long
  // whitespace runs, and this runs on untrusted values before the length check below.
  let withoutImportant = rawValue.trim();
  if (withoutImportant.toLowerCase().endsWith(IMPORTANT_SUFFIX)) {
    withoutImportant = withoutImportant.slice(0, -IMPORTANT_SUFFIX.length).trimEnd();
  }
  if (withoutImportant.length === 0 || withoutImportant.length > 256) {
    return null;
  }
  if (
    withoutImportant.includes('<') ||
    withoutImportant.includes('>') ||
    withoutImportant.includes('{') ||
    withoutImportant.includes('}') ||
    withoutImportant.includes(';') ||
    withoutImportant.includes('\\') ||
    containsForbiddenUriOrScript(withoutImportant)
  ) {
    return null;
  }

  if (URL_REF_PROPS.has(prop)) {
    const urlMatch = SAFE_URL_HASH_RE.exec(withoutImportant);
    if (urlMatch) {
      const targetId = urlMatch.at(1);
      return targetId ? `url(#${targetId})` : null;
    }
    if (withoutImportant.toLowerCase().includes('url(')) {
      return null;
    }
    if (prop === 'fill' || prop === 'stroke') {
      return SAFE_COLOR_RE.test(withoutImportant) ? withoutImportant : null;
    }
    return withoutImportant === 'none' ? 'none' : null;
  }

  if (prop === 'stop-color' || prop === 'color') {
    return SAFE_COLOR_RE.test(withoutImportant) ? withoutImportant : null;
  }

  if (prop === 'font-family') {
    return SAFE_FONT_FAMILY_RE.test(withoutImportant) ? withoutImportant : null;
  }

  if (
    prop === 'stroke-width' ||
    prop === 'stroke-dashoffset' ||
    prop === 'stroke-miterlimit' ||
    prop === 'opacity' ||
    prop === 'fill-opacity' ||
    prop === 'stroke-opacity' ||
    prop === 'stop-opacity' ||
    prop === 'font-size' ||
    prop === 'letter-spacing' ||
    prop === 'word-spacing'
  ) {
    return isSafeLength(withoutImportant) || SAFE_KEYWORD_RE.test(withoutImportant)
      ? withoutImportant
      : null;
  }

  if (prop === 'stroke-dasharray') {
    return withoutImportant === 'none' || SAFE_NUMBER_LIST_RE.test(withoutImportant)
      ? withoutImportant
      : null;
  }

  if (prop === 'paint-order') {
    const tokens = withoutImportant.split(/\s+/);
    return tokens.every((tok) => ALLOWED_PAINT_ORDERS.has(tok)) ? tokens.join(' ') : null;
  }

  return SAFE_KEYWORD_RE.test(withoutImportant) ? withoutImportant : null;
}

function parseSafeDeclarations(block: string): Map<string, string> {
  const decls = new Map<string, string>();
  const parts = block.split(';');
  for (const part of parts) {
    const colonIdx = part.indexOf(':');
    if (colonIdx <= 0) {
      continue;
    }
    const prop = part.slice(0, colonIdx).trim().toLowerCase();
    if (!SAFE_PRESENTATION_PROPS.has(prop)) {
      continue;
    }
    const rawVal = part.slice(colonIdx + 1).trim();
    const safeVal = sanitizePresentationValue(prop, rawVal);
    if (safeVal !== null) {
      decls.set(prop, safeVal);
    }
  }
  return decls;
}

function parseSimpleSelector(rawSelector: string): {
  tag: string | null;
  id: string | null;
  className: string | null;
  specificity: number;
} | null {
  const sel = rawSelector.trim();
  if (sel.length === 0 || sel.length > 160) {
    return null;
  }
  if (
    sel.includes(' ') ||
    sel.includes('>') ||
    sel.includes('+') ||
    sel.includes('~') ||
    sel.includes('[') ||
    sel.includes(':')
  ) {
    return null;
  }

  if (sel.startsWith('#')) {
    const id = sel.slice(1);
    return SAFE_ID_RE.test(id) ? { tag: null, id, className: null, specificity: 100 } : null;
  }

  if (sel.startsWith('.')) {
    const cls = sel.slice(1);
    return SAFE_CLASS_TOKEN_RE.test(cls)
      ? { tag: null, id: null, className: cls, specificity: 10 }
      : null;
  }

  const hashIdx = sel.indexOf('#');
  if (hashIdx > 0) {
    const tag = sel.slice(0, hashIdx);
    const id = sel.slice(hashIdx + 1);
    return SAFE_TAG_SELECTOR_RE.test(tag) && SAFE_ID_RE.test(id)
      ? { tag, id, className: null, specificity: 101 }
      : null;
  }

  const dotIdx = sel.indexOf('.');
  if (dotIdx > 0) {
    const tag = sel.slice(0, dotIdx);
    const cls = sel.slice(dotIdx + 1);
    return SAFE_TAG_SELECTOR_RE.test(tag) && SAFE_CLASS_TOKEN_RE.test(cls)
      ? { tag, id: null, className: cls, specificity: 11 }
      : null;
  }

  return SAFE_TAG_SELECTOR_RE.test(sel)
    ? { tag: sel, id: null, className: null, specificity: 1 }
    : null;
}

function parseStylesheetRules(cssText: string): ParsedCssRule[] {
  const stripped = stripCssComments(cssText);
  const rules: ParsedCssRule[] = [];
  let pos = 0;
  let order = 0;

  while (pos < stripped.length) {
    while (pos < stripped.length && /\s/.test(stripped.charAt(pos))) {
      pos += 1;
    }
    if (pos >= stripped.length) {
      break;
    }

    // Skip @rules (@import, @media, @font-face, @keyframes, etc.) fail-closed
    if (stripped.charAt(pos) === '@') {
      const semi = stripped.indexOf(';', pos);
      const openBrace = stripped.indexOf('{', pos);
      if (semi !== -1 && (openBrace === -1 || semi < openBrace)) {
        pos = semi + 1;
        continue;
      }
      if (openBrace !== -1) {
        let depth = 1;
        pos = openBrace + 1;
        while (pos < stripped.length && depth > 0) {
          const ch = stripped.charAt(pos);
          if (ch === '{') {
            depth += 1;
          } else if (ch === '}') {
            depth -= 1;
          }
          pos += 1;
        }
        continue;
      }
      break;
    }

    const openBrace = stripped.indexOf('{', pos);
    if (openBrace === -1) {
      break;
    }
    const closeBrace = stripped.indexOf('}', openBrace + 1);
    if (closeBrace === -1) {
      break;
    }

    const selectorChunk = stripped.slice(pos, openBrace);
    const declChunk = stripped.slice(openBrace + 1, closeBrace);
    pos = closeBrace + 1;

    const declarations = parseSafeDeclarations(declChunk);
    if (declarations.size === 0) {
      continue;
    }

    for (const rawSelector of selectorChunk.split(',')) {
      const parsedSel = parseSimpleSelector(rawSelector);
      if (!parsedSel) {
        continue;
      }
      order += 1;
      rules.push({
        tag: parsedSel.tag,
        id: parsedSel.id,
        className: parsedSel.className,
        specificity: parsedSel.specificity,
        order,
        declarations,
      });
    }
  }

  return rules;
}

function sanitizeTransform(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 512 || containsForbiddenUriOrScript(trimmed)) {
    return null;
  }
  const parts: string[] = [];
  let pos = 0;
  while (pos < trimmed.length) {
    while (pos < trimmed.length && (trimmed.charAt(pos) === ' ' || trimmed.charAt(pos) === '\t' || trimmed.charAt(pos) === '\n' || trimmed.charAt(pos) === '\r' || trimmed.charAt(pos) === ',')) {
      pos += 1;
    }
    if (pos >= trimmed.length) {
      break;
    }
    const closeIdx = trimmed.indexOf(')', pos);
    if (closeIdx === -1) {
      return null;
    }
    const segment = trimmed.slice(pos, closeIdx + 1).trim();
    if (!SAFE_TRANSFORM_FN_RE.test(segment)) {
      return null;
    }
    parts.push(segment);
    pos = closeIdx + 1;
  }
  return parts.length > 0 ? parts.join(' ') : null;
}

function sanitizeGeometryOrStructAttr(name: string, rawValue: string): string | null {
  const value = rawValue.trim();
  if (value.length === 0 || containsForbiddenUriOrScript(value)) {
    return null;
  }

  if (name === 'd') {
    if (value.length > SVG_SANITIZER_LIMITS.MAX_PATH_ATTR_CHARS) {
      throw unprocessableEntityError('SVG path data exceeds 100,000 character limit.', 'svg_path_too_large');
    }
    return SAFE_PATH_DATA_RE.test(value) ? value : null;
  }

  if (name === 'points') {
    if (value.length > SVG_SANITIZER_LIMITS.MAX_PATH_ATTR_CHARS) {
      throw unprocessableEntityError('SVG points attribute exceeds 100,000 character limit.', 'svg_path_too_large');
    }
    return /^[\d\s.,eE+-]+$/.test(value) ? value : null;
  }

  if (name === 'transform' || name === 'gradientTransform' || name === 'patternTransform') {
    return sanitizeTransform(value);
  }

  if (name === 'viewBox') {
    return SAFE_NUMBER_LIST_RE.test(value) ? value : null;
  }

  if (name === 'preserveAspectRatio') {
    return isSafePreserveAspectRatio(value) ? value : null;
  }

  if (name === 'class') {
    const safeTokens = value
      .split(/\s+/)
      .filter((tok) => SAFE_CLASS_TOKEN_RE.test(tok))
      .slice(0, 16);
    return safeTokens.length > 0 ? safeTokens.join(' ') : null;
  }

  if (name === 'id') {
    return SAFE_ID_RE.test(value) ? value : null;
  }

  if (
    name === 'aria-label' ||
    name === 'role' ||
    name === 'aria-hidden' ||
    name === 'aria-labelledby' ||
    name === 'aria-describedby' ||
    name === 'lang'
  ) {
    return SAFE_ARIA_TEXT_RE.test(value) ? value : null;
  }

  if (
    name === 'gradientUnits' ||
    name === 'spreadMethod' ||
    name === 'patternUnits' ||
    name === 'patternContentUnits' ||
    name === 'clipPathUnits' ||
    name === 'maskUnits' ||
    name === 'maskContentUnits' ||
    name === 'markerUnits' ||
    name === 'lengthAdjust' ||
    name === 'data-role'
  ) {
    return SAFE_KEYWORD_RE.test(value) ? value : null;
  }

  if (name === 'orient') {
    return value === 'auto' || value === 'auto-start-reverse' || isSafeLength(value)
      ? value
      : null;
  }

  if (name === 'dx' || name === 'dy' || name === 'rotate') {
    return SAFE_NUMBER_LIST_RE.test(value) ? value : null;
  }

  return isSafeLength(value) ? value : null;
}

function sanitizeDiagramId(raw?: string): string {
  if (raw) {
    const cleaned = raw.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 16);
    if (cleaned.length > 0) {
      return cleaned;
    }
  }
  return randomBytes(4).toString('hex');
}

function parseNumber(raw: string | undefined): number | null {
  if (!raw) {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0 || !/^[+-]?[\d.]/.test(trimmed)) {
    return null;
  }
  const parsed = Number.parseFloat(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

function extractViewBox(root: AstNode): SvgViewBox {
  const vbRaw = root.attrs.get('viewBox');
  if (vbRaw) {
    const nums = vbRaw
      .trim()
      .split(/[\s,]+/)
      .map((tok) => Number(tok))
      .filter((n) => Number.isFinite(n));
    const x = nums.at(0);
    const y = nums.at(1);
    const w = nums.at(2);
    const h = nums.at(3);
    if (x !== undefined && y !== undefined && w !== undefined && h !== undefined && w > 0 && h > 0) {
      return { x, y, width: w, height: h };
    }
  }
  const w = parseNumber(root.attrs.get('width'));
  const h = parseNumber(root.attrs.get('height'));
  if (w !== null && h !== null && w > 0 && h > 0) {
    return { x: 0, y: 0, width: w, height: h };
  }
  return { x: 0, y: 0, width: 1000, height: 1000 };
}

function parseSimpleTranslate(transform: string | undefined): { tx: number; ty: number } {
  if (!transform) {
    return { tx: 0, ty: 0 };
  }
  const start = transform.indexOf('translate(');
  if (start === -1) {
    return { tx: 0, ty: 0 };
  }
  const end = transform.indexOf(')', start + 10);
  if (end === -1) {
    return { tx: 0, ty: 0 };
  }
  const args = transform
    .slice(start + 10, end)
    .trim()
    .split(/[\s,]+/)
    .filter((tok) => tok.length > 0);
  const tx = Number(args.at(0) ?? 0);
  const ty = Number(args.at(1) ?? 0);
  return {
    tx: Number.isFinite(tx) ? tx : 0,
    ty: Number.isFinite(ty) ? ty : 0,
  };
}

function tokenizeSvgPathData(d: string): string[] {
  const tokens: string[] = [];
  const len = d.length;
  let i = 0;

  while (i < len && tokens.length < 16_000) {
    const ch = d.charAt(i);
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === ',') {
      i += 1;
      continue;
    }
    if ((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z')) {
      tokens.push(ch);
      i += 1;
      continue;
    }
    if (ch === '+' || ch === '-' || ch === '.' || (ch >= '0' && ch <= '9')) {
      const start = i;
      if (ch === '+' || ch === '-') {
        i += 1;
      }
      let hasDot = false;
      while (i < len) {
        const c = d.charAt(i);
        if (c >= '0' && c <= '9') {
          i += 1;
        } else if (c === '.' && !hasDot) {
          hasDot = true;
          i += 1;
        } else {
          break;
        }
      }
      if (i < len && (d.charAt(i) === 'e' || d.charAt(i) === 'E')) {
        i += 1;
        if (i < len && (d.charAt(i) === '+' || d.charAt(i) === '-')) {
          i += 1;
        }
        while (i < len && d.charAt(i) >= '0' && d.charAt(i) <= '9') {
          i += 1;
        }
      }
      tokens.push(d.slice(start, i));
      continue;
    }
    i += 1;
  }

  return tokens;
}

function estimatePathBBox(d: string): SvgBBox | null {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  let curX = 0;
  let curY = 0;
  let startX = 0;
  let startY = 0;
  let cmd = '';

  const includePoint = (x: number, y: number): void => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      return;
    }
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };

  const tokens = tokenizeSvgPathData(d);

  let idx = 0;
  const readNum = (): number | null => {
    const tok = tokens.at(idx);
    if (!tok || /^[A-Za-z]$/.test(tok)) {
      return null;
    }
    idx += 1;
    const val = Number(tok);
    return Number.isFinite(val) ? val : null;
  };

  while (idx < tokens.length) {
    const peek = tokens.at(idx);
    if (peek && /^[A-Za-z]$/.test(peek)) {
      cmd = peek;
      idx += 1;
      if (cmd === 'Z' || cmd === 'z') {
        curX = startX;
        curY = startY;
        continue;
      }
    }
    if (cmd.length === 0) {
      break;
    }

    const isRel = cmd === cmd.toLowerCase();
    const upper = cmd.toUpperCase();

    if (upper === 'M' || upper === 'L' || upper === 'T') {
      const x = readNum();
      const y = readNum();
      if (x === null || y === null) break;
      curX = isRel ? curX + x : x;
      curY = isRel ? curY + y : y;
      if (upper === 'M') {
        startX = curX;
        startY = curY;
        cmd = isRel ? 'l' : 'L';
      }
      includePoint(curX, curY);
    } else if (upper === 'H') {
      const x = readNum();
      if (x === null) break;
      curX = isRel ? curX + x : x;
      includePoint(curX, curY);
    } else if (upper === 'V') {
      const y = readNum();
      if (y === null) break;
      curY = isRel ? curY + y : y;
      includePoint(curX, curY);
    } else if (upper === 'C') {
      const x1 = readNum();
      const y1 = readNum();
      const x2 = readNum();
      const y2 = readNum();
      const x = readNum();
      const y = readNum();
      if (x1 === null || y1 === null || x2 === null || y2 === null || x === null || y === null) break;
      includePoint(isRel ? curX + x1 : x1, isRel ? curY + y1 : y1);
      includePoint(isRel ? curX + x2 : x2, isRel ? curY + y2 : y2);
      curX = isRel ? curX + x : x;
      curY = isRel ? curY + y : y;
      includePoint(curX, curY);
    } else if (upper === 'S' || upper === 'Q') {
      const x1 = readNum();
      const y1 = readNum();
      const x = readNum();
      const y = readNum();
      if (x1 === null || y1 === null || x === null || y === null) break;
      includePoint(isRel ? curX + x1 : x1, isRel ? curY + y1 : y1);
      curX = isRel ? curX + x : x;
      curY = isRel ? curY + y : y;
      includePoint(curX, curY);
    } else if (upper === 'A') {
      const rx = readNum();
      const ry = readNum();
      const rot = readNum();
      const large = readNum();
      const sweep = readNum();
      const x = readNum();
      const y = readNum();
      if (rx === null || ry === null || rot === null || large === null || sweep === null || x === null || y === null) break;
      curX = isRel ? curX + x : x;
      curY = isRel ? curY + y : y;
      includePoint(curX, curY);
    } else {
      break;
    }
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
    return null;
  }
  return { minX, minY, maxX, maxY };
}

function estimateNodeBBox(node: AstNode, offsetX: number, offsetY: number): SvgBBox | null {
  const ownOffset = parseSimpleTranslate(node.attrs.get('transform'));
  const ox = offsetX + ownOffset.tx;
  const oy = offsetY + ownOffset.ty;

  if (node.tag === 'rect') {
    const x = (parseNumber(node.attrs.get('x')) ?? 0) + ox;
    const y = (parseNumber(node.attrs.get('y')) ?? 0) + oy;
    const w = parseNumber(node.attrs.get('width')) ?? 0;
    const h = parseNumber(node.attrs.get('height')) ?? 0;
    return w > 0 || h > 0 ? { minX: x, minY: y, maxX: x + w, maxY: y + h } : null;
  }

  if (node.tag === 'circle') {
    const cx = (parseNumber(node.attrs.get('cx')) ?? 0) + ox;
    const cy = (parseNumber(node.attrs.get('cy')) ?? 0) + oy;
    const r = Math.abs(parseNumber(node.attrs.get('r')) ?? 0);
    return r > 0 ? { minX: cx - r, minY: cy - r, maxX: cx + r, maxY: cy + r } : null;
  }

  if (node.tag === 'ellipse') {
    const cx = (parseNumber(node.attrs.get('cx')) ?? 0) + ox;
    const cy = (parseNumber(node.attrs.get('cy')) ?? 0) + oy;
    const rx = Math.abs(parseNumber(node.attrs.get('rx')) ?? 0);
    const ry = Math.abs(parseNumber(node.attrs.get('ry')) ?? 0);
    return rx > 0 || ry > 0 ? { minX: cx - rx, minY: cy - ry, maxX: cx + rx, maxY: cy + ry } : null;
  }

  if (node.tag === 'line') {
    const x1 = (parseNumber(node.attrs.get('x1')) ?? 0) + ox;
    const y1 = (parseNumber(node.attrs.get('y1')) ?? 0) + oy;
    const x2 = (parseNumber(node.attrs.get('x2')) ?? 0) + ox;
    const y2 = (parseNumber(node.attrs.get('y2')) ?? 0) + oy;
    return {
      minX: Math.min(x1, x2),
      minY: Math.min(y1, y2),
      maxX: Math.max(x1, x2),
      maxY: Math.max(y1, y2),
    };
  }

  if (node.tag === 'polygon' || node.tag === 'polyline') {
    const raw = node.attrs.get('points');
    if (!raw) return null;
    const nums = raw
      .trim()
      .split(/[\s,]+/)
      .map((s) => Number(s))
      .filter((n) => Number.isFinite(n));
    if (nums.length < 2) return null;
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (let i = 0; i + 1 < nums.length; i += 2) {
      const px = (nums.at(i) ?? 0) + ox;
      const py = (nums.at(i + 1) ?? 0) + oy;
      if (px < minX) minX = px;
      if (py < minY) minY = py;
      if (px > maxX) maxX = px;
      if (py > maxY) maxY = py;
    }
    return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
  }

  if (node.tag === 'path') {
    const d = node.attrs.get('d');
    if (!d) return null;
    const local = estimatePathBBox(d);
    if (!local) return null;
    return {
      minX: local.minX + ox,
      minY: local.minY + oy,
      maxX: local.maxX + ox,
      maxY: local.maxY + oy,
    };
  }

  if (node.tag === 'text') {
    const x = (parseNumber(node.attrs.get('x')) ?? 0) + ox;
    const y = (parseNumber(node.attrs.get('y')) ?? 0) + oy;
    return { minX: x, minY: y, maxX: x, maxY: y };
  }

  return null;
}

function clampNorm(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(1000, Math.round(value)));
}

function normalizeBBox(bbox: SvgBBox, vb: SvgViewBox): SvgBBox {
  const minX = clampNorm(((bbox.minX - vb.x) / vb.width) * 1000);
  const minY = clampNorm(((bbox.minY - vb.y) / vb.height) * 1000);
  const maxX = clampNorm(((bbox.maxX - vb.x) / vb.width) * 1000);
  const maxY = clampNorm(((bbox.maxY - vb.y) / vb.height) * 1000);
  return {
    minX: Math.min(minX, maxX),
    minY: Math.min(minY, maxY),
    maxX: Math.max(minX, maxX),
    maxY: Math.max(minY, maxY),
  };
}

function mergeBBoxes(a: SvgBBox, b: SvgBBox): SvgBBox {
  return {
    minX: Math.min(a.minX, b.minX),
    minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX),
    maxY: Math.max(a.maxY, b.maxY),
  };
}

function collectNodeText(node: AstNode): string {
  const pieces: string[] = [];
  for (const child of node.children) {
    if (typeof child === 'string') {
      pieces.push(child);
    } else if (child.tag === 'tspan') {
      pieces.push(collectNodeText(child));
    }
  }
  return pieces.join(' ').replace(/\s+/g, ' ').trim();
}

const CLOSED_PRIMITIVE_TAGS = new Set<string>(['circle', 'ellipse', 'rect', 'polygon']);

const OUTER_ID_HINT_TOKENS = new Set<string>([
  'outer',
  'silhouette',
  'outline',
  'contour',
  'boundary',
  'perimeter',
  'shell',
  'hull',
]);

const WHITE_OR_NONE_COLORS = new Set<string>([
  'none',
  'transparent',
  'white',
  '#fff',
  '#ffffff',
  'rgb(255,255,255)',
  'rgb(255, 255, 255)',
]);

function deriveClusterClockPos(bboxNorm: SvgBBox): string {
  const cx = (bboxNorm.minX + bboxNorm.maxX) / 2;
  const cy = (bboxNorm.minY + bboxNorm.maxY) / 2;
  const vert = cy < 333 ? 'upper' : cy > 667 ? 'lower' : 'middle';
  const horiz = cx < 333 ? 'left' : cx > 667 ? 'right' : 'center';
  if (vert === 'middle' && horiz === 'center') {
    return 'center';
  }
  if (vert === 'middle') {
    return horiz;
  }
  if (horiz === 'center') {
    return vert === 'upper' ? 'top' : 'bottom';
  }
  return `${vert}-${horiz}`;
}

function hasExplicitOuterIdHint(clusterId: string): boolean {
  const tokens = clusterId.toLowerCase().split(/[^a-z0-9]+/);
  return tokens.some((tok) => OUTER_ID_HINT_TOKENS.has(tok));
}

function isWhiteOrNoneColor(color: string | undefined): boolean {
  if (!color) {
    return true;
  }
  return WHITE_OR_NONE_COLORS.has(color.trim().toLowerCase());
}

function isCanvasBackdropCluster(c: {
  readonly tag: string;
  readonly bboxNorm: SvgBBox;
  readonly fill?: string;
  readonly stroke?: string;
}): boolean {
  if (c.tag !== 'rect') {
    return false;
  }
  const width = c.bboxNorm.maxX - c.bboxNorm.minX;
  const height = c.bboxNorm.maxY - c.bboxNorm.minY;
  if (width < 960 || height < 960) {
    return false;
  }
  return isWhiteOrNoneColor(c.fill) && isWhiteOrNoneColor(c.stroke);
}

function finalizeClusters(
  rawClusters: ReadonlyArray<{
    readonly id: string;
    readonly tag: string;
    readonly count: number;
    readonly bboxNorm: SvgBBox;
    readonly fill?: string;
    readonly stroke?: string;
    readonly strokeWidth?: number;
    readonly closed: boolean;
  }>
): SvgClusterItem[] {
  let maxStrokeWidth = 0;
  let minPositiveStrokeWidth = Number.POSITIVE_INFINITY;
  for (const c of rawClusters) {
    if (isCanvasBackdropCluster(c)) {
      continue;
    }
    if (c.strokeWidth !== undefined && c.strokeWidth > 0) {
      if (c.strokeWidth > maxStrokeWidth) {
        maxStrokeWidth = c.strokeWidth;
      }
      if (c.strokeWidth < minPositiveStrokeWidth) {
        minPositiveStrokeWidth = c.strokeWidth;
      }
    }
  }
  const hasStrokeHierarchy =
    Number.isFinite(minPositiveStrokeWidth) &&
    maxStrokeWidth >= minPositiveStrokeWidth * 1.65 &&
    maxStrokeWidth >= 3;

  const preliminary = rawClusters.map((c) => {
    const backdrop = isCanvasBackdropCluster(c);
    const width = c.bboxNorm.maxX - c.bboxNorm.minX;
    const height = c.bboxNorm.maxY - c.bboxNorm.minY;
    const area = width * height;
    const explicitOuter = !backdrop && hasExplicitOuterIdHint(c.id);
    const heavyStroke =
      !backdrop &&
      c.strokeWidth !== undefined &&
      ((hasStrokeHierarchy && c.strokeWidth >= minPositiveStrokeWidth * 1.65) ||
        (c.strokeWidth >= 5 && c.strokeWidth >= maxStrokeWidth * 0.78));
    const explicitlyThinInterior =
      hasStrokeHierarchy &&
      c.strokeWidth !== undefined &&
      c.strokeWidth < minPositiveStrokeWidth * 1.4;
    const dominantContour =
      !backdrop &&
      (!explicitlyThinInterior
        ? area >= 220_000 || (c.closed && area >= 120_000 && (width >= 380 || height >= 380))
        : area >= 480_000 && c.closed);

    return {
      item: {
        id: c.id,
        tag: c.tag,
        count: c.count,
        bboxNorm: c.bboxNorm,
        ...(c.fill ? { fill: c.fill } : {}),
        ...(c.stroke ? { stroke: c.stroke } : {}),
        ...(c.strokeWidth !== undefined ? { strokeWidth: Math.round(c.strokeWidth * 10) / 10 } : {}),
        closed: c.closed,
        outerHint: explicitOuter || heavyStroke || dominantContour,
        clockPos: deriveClusterClockPos(c.bboxNorm),
      } satisfies SvgClusterItem,
      backdrop,
      area,
      span: Math.max(width, height),
    };
  });

  // If no cluster triggered outerHint via explicit id/heavy stroke/large area, promote the single
  // largest non-backdrop shape spanning >= 25% of the viewBox so Gemini always has an outer anchor.
  if (!preliminary.some((entry) => entry.item.outerHint)) {
    let bestIdx = -1;
    let bestArea = 0;
    for (let i = 0; i < preliminary.length; i += 1) {
      const entry = preliminary.at(i);
      if (!entry || entry.backdrop) {
        continue;
      }
      if (entry.area >= 40_000 && entry.span >= 250 && entry.area > bestArea) {
        bestArea = entry.area;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0) {
      const target = preliminary.at(bestIdx);
      if (target) {
        target.item = { ...target.item, outerHint: true };
      }
    }
  }

  // Sort primary outer contours first, then non-backdrop clusters by area descending, and
  // full-canvas white backdrops last so salient structural parts always survive budget trims.
  return preliminary
    .sort((a, b) => {
      const backdropA = a.backdrop ? 1 : 0;
      const backdropB = b.backdrop ? 1 : 0;
      if (backdropA !== backdropB) {
        return backdropA - backdropB;
      }
      if (a.item.outerHint !== b.item.outerHint) {
        return a.item.outerHint ? -1 : 1;
      }
      return b.area - a.area;
    })
    .map((entry) => entry.item);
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
    const payload = {
      viewBox,
      elementCount,
      texts: texts.slice(0, maxTexts).map((t) => ({
        id: t.id,
        text: t.text.slice(0, 120),
        x: t.xNorm,
        y: t.yNorm,
      })),
      clusters: sortedClusters.slice(0, maxClusters).map((c) => ({
        id: c.id,
        tag: c.tag,
        n: c.count,
        b: [c.bboxNorm.minX, c.bboxNorm.minY, c.bboxNorm.maxX, c.bboxNorm.maxY],
        ...(c.fill ? { fill: c.fill } : {}),
        ...(c.stroke ? { stroke: c.stroke } : {}),
        ...(c.strokeWidth !== undefined ? { sw: c.strokeWidth } : {}),
        closed: c.closed,
        outerHint: c.outerHint,
        clockPos: c.clockPos,
      })),
    };
    const json = JSON.stringify(payload);
    if (Buffer.byteLength(json, 'utf8') <= MAX_CLUSTER_SUMMARY_BYTES) {
      return json;
    }
    if (maxClusters > 8) {
      maxClusters = Math.floor(maxClusters * 0.7);
    } else if (maxTexts > 8) {
      maxTexts = Math.floor(maxTexts * 0.7);
    } else {
      return JSON.stringify({
        viewBox,
        elementCount,
        texts: texts.slice(0, 4).map((t) => ({ text: t.text.slice(0, 60), x: t.xNorm, y: t.yNorm })),
        clusters: sortedClusters.slice(0, 4).map((c) => ({
          id: c.id,
          b: [c.bboxNorm.minX, c.bboxNorm.minY, c.bboxNorm.maxX, c.bboxNorm.maxY],
          ...(c.strokeWidth !== undefined ? { sw: c.strokeWidth } : {}),
          outerHint: c.outerHint,
          clockPos: c.clockPos,
        })),
      });
    }
  }
}

export function sanitizeSvg(rawSvg: string, options: SanitizeSvgOptions = {}): SanitizedSvgResult {
  if (typeof rawSvg !== 'string') {
    throw unprocessableEntityError('SVG input must be a string.', 'invalid_svg_input');
  }

  const trimmed = rawSvg.replace(/^\uFEFF/, '').trim();
  if (trimmed.length === 0) {
    throw unprocessableEntityError('SVG input is empty.', 'invalid_svg_input');
  }

  const byteLen = Buffer.byteLength(trimmed, 'utf8');
  if (byteLen > SVG_SANITIZER_LIMITS.MAX_INPUT_BYTES) {
    throw payloadTooLargeError('SVG exceeds 1.5 MB maximum input limit.', 'svg_too_large');
  }

  if (DOCTYPE_OR_ENTITY_RE.test(trimmed)) {
    throw unprocessableEntityError(
      'SVG must not contain DOCTYPE or ENTITY declarations.',
      'svg_doctype_forbidden'
    );
  }
  if (XML_STYLESHEET_RE.test(trimmed)) {
    throw unprocessableEntityError(
      'SVG must not contain xml-stylesheet processing instructions.',
      'svg_pi_forbidden'
    );
  }

  const allowInternalMarkers = options.allowInternalMarkers ?? true;
  const diagramId = sanitizeDiagramId(options.diagramId);
  const idPrefix = `ft_${diagramId}_`;

  const parser = new SaxesParser({ xmlns: false, position: false });

  const parseState: { rootNode: AstNode | null } = {
    rootNode: null,
  };
  const nodeStack: AstNode[] = [];
  let totalElements = 0;
  let currentDepth = 0;
  let maxDepth = 0;
  let skipDepth = 0;
  let styleDepth = 0;
  let styleBuffer = '';
  let strippedAttributes = 0;
  const strippedElementSet = new Set<string>();

  parser.on('doctype', () => {
    throw unprocessableEntityError(
      'SVG must not contain DOCTYPE declarations.',
      'svg_doctype_forbidden'
    );
  });

  parser.on('processinginstruction', (pi) => {
    if (pi.target.toLowerCase() !== 'xml') {
      throw unprocessableEntityError(
        'SVG processing instructions are not permitted.',
        'svg_pi_forbidden'
      );
    }
  });

  // Abort on the first well-formedness error: saxes otherwise keeps going and builds one Error
  // per bad character, which takes seconds on a payload near the byte cap.
  parser.on('error', () => {
    throw unprocessableEntityError('SVG payload is not well-formed XML.', 'invalid_svg_xml');
  });

  parser.on('opentag', (tag) => {
    totalElements += 1;
    if (totalElements > SVG_SANITIZER_LIMITS.MAX_ELEMENTS) {
      throw unprocessableEntityError(
        `SVG exceeds maximum ${String(SVG_SANITIZER_LIMITS.MAX_ELEMENTS)} elements.`,
        'svg_too_many_elements'
      );
    }

    currentDepth += 1;
    if (currentDepth > SVG_SANITIZER_LIMITS.MAX_DEPTH) {
      throw unprocessableEntityError(
        `SVG exceeds maximum nesting depth of ${String(SVG_SANITIZER_LIMITS.MAX_DEPTH)}.`,
        'svg_too_deep'
      );
    }
    if (currentDepth > maxDepth) {
      maxDepth = currentDepth;
    }

    const attrEntries = Object.entries(tag.attributes);
    if (attrEntries.length > SVG_SANITIZER_LIMITS.MAX_ATTRS_PER_ELEMENT) {
      throw unprocessableEntityError(
        `SVG element <${tag.name}> exceeds maximum ${String(SVG_SANITIZER_LIMITS.MAX_ATTRS_PER_ELEMENT)} attributes.`,
        'svg_too_many_attributes'
      );
    }

    // Root element gate
    if (currentDepth === 1 && tag.name !== 'svg') {
      throw unprocessableEntityError('Root element must be <svg>.', 'invalid_svg_root');
    }

    // Already inside a stripped subtree
    if (skipDepth > 0) {
      skipDepth += 1;
      strippedElementSet.add(tag.name);
      return;
    }

    if (tag.name === 'style') {
      styleDepth += 1;
      skipDepth += 1;
      strippedElementSet.add('style');
      return;
    }

    const isAllowed =
      BASE_ALLOWED_ELEMENTS.has(tag.name) ||
      (allowInternalMarkers && tag.name === 'marker');

    if (!isAllowed) {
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
      const lowerName = attrName.toLowerCase();

      // Strip all event handlers unconditionally
      if (lowerName.startsWith('on')) {
        strippedAttributes += 1;
        continue;
      }

      // Capture inline style strictly for cascade promotion, never emit style="..."
      if (lowerName === 'style') {
        rawInlineStyle = attrValue;
        strippedAttributes += 1;
        continue;
      }

      // Skip xmlns declarations (we emit canonical xmlns="http://www.w3.org/2000/svg" on root)
      if (lowerName === 'xmlns' || lowerName.startsWith('xmlns:')) {
        continue;
      }

      // Strict href/xlink:href guard: ONLY local #id references on gradient/pattern paint defs
      if (lowerName === 'href' || lowerName === 'xlink:href') {
        if (PAINT_DEF_HREF_ELEMENTS.has(tag.name)) {
          const localMatch = SAFE_LOCAL_HASH_RE.exec(attrValue.trim());
          const target = localMatch?.at(1);
          if (target) {
            attrs.set('href', `#${target}`);
            continue;
          }
        }
        strippedAttributes += 1;
        continue;
      }

      if (SAFE_PRESENTATION_PROPS.has(lowerName)) {
        const safePres = sanitizePresentationValue(lowerName, attrValue);
        if (safePres !== null) {
          presentationAttrs.set(lowerName, safePres);
        } else {
          strippedAttributes += 1;
        }
        continue;
      }

      if (ALLOWED_GEOMETRY_AND_STRUCT_ATTRS.has(attrName)) {
        const safeAttr = sanitizeGeometryOrStructAttr(attrName, attrValue);
        if (safeAttr !== null) {
          if (attrName === 'id') {
            rawId = safeAttr;
          } else if (attrName === 'class') {
            classes = safeAttr.split(/\s+/).filter((tok) => tok.length > 0);
            attrs.set('class', safeAttr);
          } else {
            attrs.set(attrName, safeAttr);
          }
        } else {
          strippedAttributes += 1;
        }
        continue;
      }

      strippedAttributes += 1;
    }

    const node: AstNode = {
      tag: tag.name,
      rawId,
      classes,
      rawInlineStyle,
      attrs,
      presentationAttrs,
      children: [],
    };

    const parent = nodeStack.at(-1);
    if (parent) {
      parent.children.push(node);
    } else {
      parseState.rootNode = node;
    }
    nodeStack.push(node);
  });

  parser.on('text', (text) => {
    if (styleDepth > 0) {
      if (styleBuffer.length + text.length <= MAX_STYLE_BYTES) {
        styleBuffer += text;
      }
      return;
    }
    if (skipDepth > 0) {
      return;
    }
    const current = nodeStack.at(-1);
    if (current && TEXT_CONTAINER_ELEMENTS.has(current.tag)) {
      current.children.push(text);
    }
  });

  parser.on('cdata', (cdata) => {
    if (styleDepth > 0) {
      if (styleBuffer.length + cdata.length <= MAX_STYLE_BYTES) {
        styleBuffer += cdata;
      }
      return;
    }
    if (skipDepth > 0) {
      return;
    }
    // Inside text elements, treat CDATA strictly as plain text that will be XML-escaped on output
    const current = nodeStack.at(-1);
    if (current && TEXT_CONTAINER_ELEMENTS.has(current.tag)) {
      current.children.push(cdata);
    }
  });

  parser.on('closetag', (tag) => {
    currentDepth = Math.max(0, currentDepth - 1);
    if (skipDepth > 0) {
      skipDepth -= 1;
      if (tag.name === 'style' && styleDepth > 0) {
        styleDepth -= 1;
      }
      return;
    }
    nodeStack.pop();
  });

  parser.write(trimmed).close();

  const rootNode = parseState.rootNode;
  if (!rootNode) {
    throw unprocessableEntityError('No valid <svg> root element found.', 'invalid_svg_root');
  }

  // Pass 2a: Parse and index captured <style> rules by #id / .class / tag for O(1) lookup
  const cssRules = styleBuffer.length > 0 ? parseStylesheetRules(styleBuffer) : [];
  const rulesById = new Map<string, ParsedCssRule[]>();
  const rulesByClass = new Map<string, ParsedCssRule[]>();
  const rulesByTag = new Map<string, ParsedCssRule[]>();

  for (const rule of cssRules) {
    if (rule.id !== null) {
      const list = rulesById.get(rule.id);
      if (list) {
        list.push(rule);
      } else {
        rulesById.set(rule.id, [rule]);
      }
    } else if (rule.className !== null) {
      const list = rulesByClass.get(rule.className);
      if (list) {
        list.push(rule);
      } else {
        rulesByClass.set(rule.className, [rule]);
      }
    } else if (rule.tag !== null) {
      const list = rulesByTag.get(rule.tag);
      if (list) {
        list.push(rule);
      } else {
        rulesByTag.set(rule.tag, [rule]);
      }
    }
  }

  // Pass 2b: Collect every surviving ID and map to ft_<diagramId>_<id>
  const idMap = new Map<string, string>();
  const collectIds = (node: AstNode): void => {
    if (node.rawId) {
      const prefixed = node.rawId.startsWith(idPrefix)
        ? node.rawId
        : `${idPrefix}${node.rawId}`;
      idMap.set(node.rawId, prefixed);
    }
    for (const child of node.children) {
      if (typeof child !== 'string') {
        collectIds(child);
      }
    }
  };
  collectIds(rootNode);

  const prefixRefId = (rawRef: string): string => {
    const mapped = idMap.get(rawRef);
    if (mapped) {
      return mapped;
    }
    return rawRef.startsWith(idPrefix) ? rawRef : `${idPrefix}${rawRef}`;
  };

  // Pass 2c: Resolve CSS cascade (inline > #id > .class > tag > xml-attr) & rewrite IDs/refs
  const applyCascadeAndPrefix = (node: AstNode, insideReferencedContent = false): void => {
    const resolved = new Map<string, { value: string; specificity: number; order: number }>();

    // Specificity 0: Existing XML presentation attributes
    for (const [prop, value] of node.presentationAttrs) {
      resolved.set(prop, { value, specificity: 0, order: 0 });
    }

    // Specificity 1..101: Matching <style> rules via O(1) #id / .class / tag index lookup
    if (cssRules.length > 0) {
      const applyRuleList = (rules: readonly ParsedCssRule[] | undefined): void => {
        if (!rules) {
          return;
        }
        for (const rule of rules) {
          if (rule.tag !== null && rule.tag !== node.tag) {
            continue;
          }
          for (const [prop, value] of rule.declarations) {
            const prev = resolved.get(prop);
            if (
              !prev ||
              rule.specificity > prev.specificity ||
              (rule.specificity === prev.specificity && rule.order >= prev.order)
            ) {
              resolved.set(prop, { value, specificity: rule.specificity, order: rule.order });
            }
          }
        }
      };

      applyRuleList(rulesByTag.get(node.tag));
      for (const cls of node.classes) {
        applyRuleList(rulesByClass.get(cls));
      }
      if (node.rawId !== null) {
        applyRuleList(rulesById.get(node.rawId));
      }
    }

    // Specificity 1000: Inline style="..." safe presentation overrides (style attr itself is never emitted)
    if (node.rawInlineStyle) {
      const inlineDecls = parseSafeDeclarations(node.rawInlineStyle);
      for (const [prop, value] of inlineDecls) {
        resolved.set(prop, { value, specificity: 1000, order: Number.MAX_SAFE_INTEGER });
      }
    }

    // Write resolved presentation props into node.attrs, prefixing internal url(#ref)
    for (const [prop, entry] of resolved) {
      if (insideReferencedContent && NESTED_REFERENCE_PROPS.has(prop)) {
        strippedAttributes += 1;
        continue;
      }
      if (URL_REF_PROPS.has(prop)) {
        const urlMatch = SAFE_URL_HASH_RE.exec(entry.value);
        const refId = urlMatch?.at(1);
        if (refId) {
          node.attrs.set(prop, `url(#${prefixRefId(refId)})`);
        } else {
          node.attrs.set(prop, entry.value);
        }
      } else {
        node.attrs.set(prop, entry.value);
      }
    }

    // Prefix element ID
    if (node.rawId) {
      node.attrs.set('id', prefixRefId(node.rawId));
    }

    // Prefix local gradient/pattern href="#id"
    const localHref = node.attrs.get('href');
    if (localHref && localHref.startsWith('#')) {
      const targetId = localHref.slice(1);
      node.attrs.set('href', `#${prefixRefId(targetId)}`);
    }

    // Prefix aria-labelledby / aria-describedby ID lists
    for (const ariaAttr of ['aria-labelledby', 'aria-describedby'] as const) {
      const ariaVal = node.attrs.get(ariaAttr);
      if (ariaVal) {
        const remapped = ariaVal
          .split(/\s+/)
          .filter((tok) => SAFE_ID_RE.test(tok))
          .map((tok) => prefixRefId(tok))
          .join(' ');
        if (remapped.length > 0) {
          node.attrs.set(ariaAttr, remapped);
        } else {
          node.attrs.delete(ariaAttr);
        }
      }
    }

    for (const child of node.children) {
      if (typeof child !== 'string') {
        applyCascadeAndPrefix(
          child,
          insideReferencedContent || REFERENCED_CONTENT_ELEMENTS.has(node.tag)
        );
      }
    }
  };
  applyCascadeAndPrefix(rootNode);

  // Extract canonical viewBox and ensure root attributes
  const viewBox = extractViewBox(rootNode);
  rootNode.attrs.set('viewBox', `${String(viewBox.x)} ${String(viewBox.y)} ${String(viewBox.width)} ${String(viewBox.height)}`);

  // Pass 2d: Extract metadata (with nonRendered: true tagging), texts, and [0..1000] semantic clusters
  const elements: SvgElementMetadata[] = [];
  const texts: SvgTextSummary[] = [];
  const clusterMap = new Map<
    string,
    {
      id: string;
      tag: string;
      count: number;
      bboxNorm: SvgBBox;
      fill?: string;
      stroke?: string;
      strokeWidth?: number;
      closed: boolean;
    }
  >();
  let survivingElementCount = 0;

  const extractMetadata = (
    node: AstNode,
    ancestorNonRendered: boolean,
    offsetX: number,
    offsetY: number,
    groupKey: string | null,
    inheritedStroke: string | undefined,
    inheritedStrokeWidth: number | undefined
  ): void => {
    survivingElementCount += 1;

    const display = node.attrs.get('display')?.toLowerCase();
    const visibility = node.attrs.get('visibility')?.toLowerCase();
    const isSelfNonRendered =
      NON_RENDERED_ELEMENTS.has(node.tag) || display === 'none' || visibility === 'hidden';
    const nonRendered = ancestorNonRendered || isSelfNonRendered;

    const ownId = node.attrs.get('id') ?? null;
    const rawBBox = !nonRendered ? estimateNodeBBox(node, offsetX, offsetY) : null;
    const bboxNorm = rawBBox ? normalizeBBox(rawBBox, viewBox) : undefined;

    const ownStroke = node.attrs.get('stroke');
    const effectiveStroke = ownStroke ?? inheritedStroke;
    const parsedOwnStrokeWidth = parseNumber(node.attrs.get('stroke-width'));
    const effectiveStrokeWidth =
      parsedOwnStrokeWidth !== null && parsedOwnStrokeWidth > 0
        ? parsedOwnStrokeWidth
        : inheritedStrokeWidth;

    if (node.tag === 'text' && !nonRendered) {
      const textContent = collectNodeText(node);
      if (textContent.length > 0) {
        const tx = bboxNorm ? bboxNorm.minX : 0;
        const ty = bboxNorm ? bboxNorm.minY : 0;
        texts.push({ id: ownId, text: textContent, xNorm: tx, yNorm: ty });
      }
      elements.push({
        id: ownId,
        tag: node.tag,
        nonRendered,
        ...(textContent.length > 0 ? { text: textContent } : {}),
        ...(bboxNorm ? { bboxNorm } : {}),
      });
    } else {
      elements.push({
        id: ownId,
        tag: node.tag,
        nonRendered,
        ...(bboxNorm ? { bboxNorm } : {}),
      });
    }

    // Aggregate rendered geometry shapes into normalized clusters
    if (
      !nonRendered &&
      bboxNorm &&
      node.tag !== 'svg' &&
      node.tag !== 'g' &&
      node.tag !== 'text' &&
      node.tag !== 'tspan' &&
      node.tag !== 'title' &&
      node.tag !== 'desc'
    ) {
      const clusterId =
        ownId ??
        groupKey ??
        `${node.tag}_${String(Math.floor(bboxNorm.minX / 125))}_${String(Math.floor(bboxNorm.minY / 125))}`;
      const existing = clusterMap.get(clusterId);
      const fill = node.attrs.get('fill');
      const pathData = node.tag === 'path' ? (node.attrs.get('d') ?? '') : '';
      const isClosed =
        CLOSED_PRIMITIVE_TAGS.has(node.tag) ||
        (node.tag === 'path' && (pathData.includes('Z') || pathData.includes('z')));

      if (existing) {
        existing.count += 1;
        existing.bboxNorm = mergeBBoxes(existing.bboxNorm, bboxNorm);
        if (isClosed) {
          existing.closed = true;
        }
        if (
          effectiveStrokeWidth !== undefined &&
          (existing.strokeWidth === undefined || effectiveStrokeWidth > existing.strokeWidth)
        ) {
          existing.strokeWidth = effectiveStrokeWidth;
        }
        if (!existing.fill && fill && fill !== 'none') {
          existing.fill = fill;
        }
        if (!existing.stroke && effectiveStroke && effectiveStroke !== 'none') {
          existing.stroke = effectiveStroke;
        }
      } else {
        clusterMap.set(clusterId, {
          id: clusterId,
          tag: node.tag,
          count: 1,
          bboxNorm,
          ...(fill && fill !== 'none' ? { fill } : {}),
          ...(effectiveStroke && effectiveStroke !== 'none' ? { stroke: effectiveStroke } : {}),
          ...(effectiveStrokeWidth !== undefined ? { strokeWidth: effectiveStrokeWidth } : {}),
          closed: isClosed,
        });
      }
    }

    const ownTranslate = parseSimpleTranslate(node.attrs.get('transform'));
    const nextOffsetX = offsetX + ownTranslate.tx;
    const nextOffsetY = offsetY + ownTranslate.ty;
    const nextGroupKey =
      node.tag === 'g' && (ownId || node.classes.length > 0)
        ? (ownId ?? node.classes.at(0) ?? groupKey)
        : groupKey;

    for (const child of node.children) {
      if (typeof child !== 'string') {
        extractMetadata(
          child,
          nonRendered,
          nextOffsetX,
          nextOffsetY,
          nextGroupKey,
          effectiveStroke,
          effectiveStrokeWidth
        );
      }
    }
  };
  extractMetadata(rootNode, false, 0, 0, null, undefined, undefined);

  // Pass 2e: Safe XML re-serialization with array-buffer string building & strict entity escaping
  const serializedParts: string[] = [];
  const serializeNodeInto = (node: AstNode, isRoot: boolean): void => {
    serializedParts.push('<', node.tag);
    if (isRoot) {
      serializedParts.push(' xmlns="http://www.w3.org/2000/svg"');
    }
    for (const [name, value] of node.attrs) {
      serializedParts.push(' ', name, '="', escapeXmlAttr(value), '"');
    }
    if (node.children.length === 0) {
      serializedParts.push('/>');
      return;
    }
    serializedParts.push('>');
    for (const child of node.children) {
      if (typeof child === 'string') {
        serializedParts.push(escapeXmlText(child));
      } else {
        serializeNodeInto(child, false);
      }
    }
    serializedParts.push('</', node.tag, '>');
  };

  serializeNodeInto(rootNode, true);
  const sanitizedSvg = serializedParts.join('');
  const finalizedClusters = finalizeClusters(Array.from(clusterMap.values()));
  const clusterSummaryJson = buildClusterSummaryJson(
    viewBox,
    survivingElementCount,
    texts,
    finalizedClusters
  );

  return {
    svg: sanitizedSvg,
    diagramId,
    viewBox,
    elementCount: survivingElementCount,
    maxDepth,
    strippedElements: Array.from(strippedElementSet),
    strippedAttributes,
    elements,
    texts,
    finalizedClusters,
    clusterSummaryJson,
  };
}
