import type { SemanticRegion, SvgViewBox } from '@fingertip/shared';

export const SVG_NS = 'http://www.w3.org/2000/svg';

export const MAX_SVG_CLONE_DEPTH = 32;
export const MAX_SVG_MARKUP_CHARS = 1_500_000;
export const MAX_SVG_CLONE_ELEMENTS = 5_000;

const FORBIDDEN_XML_DECL_REGEX = /<!(?:DOCTYPE|ENTITY)\b/i;

/**
 * SVG container and metadata elements whose descendants are not directly rendered
 * on the interactive tactile plane.
 */
export const NON_RENDERED_SVG_TAGS = new Set<string>([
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

/** Strict 21-element SVG allowlist mirroring the server saxes sanitizer. */
const ALLOWED_SVG_TAGS = new Set<string>([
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
  'defs',
  'lineargradient',
  'radialgradient',
  'stop',
  'clippath',
  'mask',
  'title',
  'desc',
  'marker',
  'pattern',
]);

const TEXT_BEARING_TAGS = new Set<string>(['text', 'tspan', 'title', 'desc']);

/** Paint-definition elements allowed to carry internal `#id` `href` inheritance refs. */
const PAINT_DEF_HREF_TAGS = new Set<string>(['lineargradient', 'radialgradient', 'pattern']);

/** Strict attribute allowlist aligned with `apps/server/src/security/svgSanitizer.ts`. */
const ALLOWED_SVG_ATTRS = new Set<string>([
  'id',
  'class',
  'viewbox',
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
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-miterlimit',
  'opacity',
  'transform',
  'text-anchor',
  'dominant-baseline',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'letter-spacing',
  'word-spacing',
  'dx',
  'dy',
  'rotate',
  'textlength',
  'lengthadjust',
  'offset',
  'stop-color',
  'stop-opacity',
  'gradientunits',
  'gradienttransform',
  'spreadmethod',
  'fx',
  'fy',
  'fr',
  'patternunits',
  'patterncontentunits',
  'patterntransform',
  'clippathunits',
  'maskunits',
  'maskcontentunits',
  'preserveaspectratio',
  'clip-path',
  'clip-rule',
  'mask',
  'marker-start',
  'marker-mid',
  'marker-end',
  'markerwidth',
  'markerheight',
  'markerunits',
  'refx',
  'refy',
  'orient',
  'vector-effect',
  'paint-order',
  'color',
  'shape-rendering',
  'display',
  'visibility',
  'role',
  'aria-label',
  'aria-hidden',
  'aria-labelledby',
  'aria-describedby',
  'lang',
  'data-region-id',
  'data-role',
  'data-material',
  'data-non-rendered',
]);

const INTERNAL_URL_REF_REGEX = /^url\(\s*#([A-Za-z_][A-Za-z0-9_.:-]{0,120})\s*\)$/i;
const INTERNAL_HASH_REF_REGEX = /^#([A-Za-z_][A-Za-z0-9_.:-]{0,120})$/;
const SANITIZED_ID_PREFIX_REGEX = /^ft_(?:pl_)?[^_]+_(.+)$/;

const FORBIDDEN_ATTR_SUBSTRINGS: readonly string[] = [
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

export interface ParseAllowlistedSvgOptions {
  readonly fallbackViewBox?: SvgViewBox;
  readonly preserveAspectRatio?: string;
  readonly ariaHidden?: boolean;
  readonly targetDocument?: Document;
}

/**
 * Returns true if `el` or any ancestor (up to `stopAt` or the enclosing `<svg>`)
 * is a non-rendered SVG element or explicitly hidden via `display="none"`,
 * `visibility="hidden"`, or `data-non-rendered="true"`.
 */
export function isSvgElementNonRendered(
  el: Element | null | undefined,
  stopAt?: Element | null
): boolean {
  let current: Element | null | undefined = el;
  while (current && current !== stopAt) {
    const tag = current.localName.toLowerCase();
    if (NON_RENDERED_SVG_TAGS.has(tag)) {
      return true;
    }
    const display = current.getAttribute('display');
    if (display !== null && display.trim().toLowerCase() === 'none') {
      return true;
    }
    const visibility = current.getAttribute('visibility');
    if (visibility !== null && visibility.trim().toLowerCase() === 'hidden') {
      return true;
    }
    if (current.getAttribute('data-non-rendered') === 'true') {
      return true;
    }
    if (tag === 'svg') {
      break;
    }
    current = current.parentElement;
  }
  return false;
}

function hasForbiddenAttrValue(lowered: string): boolean {
  for (const needle of FORBIDDEN_ATTR_SUBSTRINGS) {
    if (lowered.includes(needle)) {
      return true;
    }
  }
  return false;
}

function stripAsciiControlChars(value: string): string {
  let cleaned = '';
  let lastStart = 0;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      if (i > lastStart) {
        cleaned += value.slice(lastStart, i);
      }
      lastStart = i + 1;
    }
  }
  if (lastStart === 0) {
    return value;
  }
  if (lastStart < value.length) {
    cleaned += value.slice(lastStart);
  }
  return cleaned;
}

function sanitizeAttrValueControlChars(value: string): string {
  let cleaned = '';
  let lastStart = 0;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      if (i > lastStart) {
        cleaned += value.slice(lastStart, i);
      }
      if (code === 0x09 || code === 0x0a || code === 0x0d) {
        cleaned += ' ';
      }
      lastStart = i + 1;
    }
  }
  if (lastStart === 0) {
    return value;
  }
  if (lastStart < value.length) {
    cleaned += value.slice(lastStart);
  }
  return cleaned;
}

function resolveSafeSvgAttribute(
  tagLower: string,
  attrName: string,
  rawValue: string
): { name: string; value: string } | null {
  const nameLower = attrName.toLowerCase();
  if (nameLower === 'style' || nameLower.startsWith('on')) {
    return null;
  }

  const strippedForCheck = stripAsciiControlChars(rawValue);
  const trimmed = strippedForCheck.trim();
  const lowered = trimmed.toLowerCase();
  if (hasForbiddenAttrValue(lowered)) {
    return null;
  }

  // Internal `#id` href references are allowed strictly on gradient/pattern paint defs.
  if (nameLower === 'href' || nameLower === 'xlink:href') {
    if (PAINT_DEF_HREF_TAGS.has(tagLower) && INTERNAL_HASH_REF_REGEX.test(trimmed)) {
      return { name: 'href', value: trimmed };
    }
    return null;
  }

  if (!ALLOWED_SVG_ATTRS.has(nameLower)) {
    return null;
  }

  if (lowered.includes('url(')) {
    return INTERNAL_URL_REF_REGEX.test(trimmed) ? { name: attrName, value: trimmed } : null;
  }

  return { name: attrName, value: sanitizeAttrValueControlChars(rawValue) };
}

function cloneAllowlistedSvgNode(
  source: Element,
  targetDoc: Document,
  state: { count: number },
  depth = 0
): Element | null {
  if (depth > MAX_SVG_CLONE_DEPTH || state.count >= MAX_SVG_CLONE_ELEMENTS) {
    return null;
  }
  state.count += 1;
  const localLower = source.localName.toLowerCase();
  if (!ALLOWED_SVG_TAGS.has(localLower)) {
    return null;
  }

  const target = targetDoc.createElementNS(SVG_NS, source.localName);
  for (let i = 0; i < source.attributes.length; i += 1) {
    const attr = source.attributes.item(i);
    if (!attr) {
      continue;
    }
    const safe = resolveSafeSvgAttribute(localLower, attr.name, attr.value);
    if (safe) {
      target.setAttribute(safe.name, safe.value);
    }
  }

  for (let i = 0; i < source.childNodes.length; i += 1) {
    if (state.count >= MAX_SVG_CLONE_ELEMENTS) {
      break;
    }
    const child = source.childNodes.item(i);
    if (!child) {
      continue;
    }
    if (child.nodeType === Node.ELEMENT_NODE) {
      const cloned = cloneAllowlistedSvgNode(child as Element, targetDoc, state, depth + 1);
      if (cloned) {
        target.appendChild(cloned);
      }
    } else if (child.nodeType === Node.TEXT_NODE && TEXT_BEARING_TAGS.has(localLower)) {
      const text = child.textContent ?? '';
      if (text.length > 0) {
        target.appendChild(targetDoc.createTextNode(text));
      }
    }
  }

  return target;
}

/**
 * Parses and clones SVG markup strictly via `DOMParser('image/svg+xml')` and an
 * explicit 21-element / attribute allowlist with depth (32) and node (5,000) caps (zero innerHTML).
 * Returns `null` when the markup exceeds size limits, contains XML declarations, fails XML parsing,
 * or lacks a valid `<svg>` root.
 */
export function parseAndCloneAllowlistedSvg(
  svgMarkup: string,
  options: ParseAllowlistedSvgOptions = {}
): SVGSVGElement | null {
  if (
    typeof DOMParser === 'undefined' ||
    typeof document === 'undefined' ||
    svgMarkup.length === 0 ||
    svgMarkup.length > MAX_SVG_MARKUP_CHARS ||
    FORBIDDEN_XML_DECL_REGEX.test(svgMarkup)
  ) {
    return null;
  }
  const targetDoc = options.targetDocument ?? document;
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(svgMarkup, 'image/svg+xml');
    const root = doc.documentElement;
    const parseError = doc.querySelector('parsererror');
    if (parseError || !root || root.localName.toLowerCase() !== 'svg') {
      return null;
    }

    const cloned = cloneAllowlistedSvgNode(root, targetDoc, { count: 0 }, 0);
    if (!cloned || !(cloned instanceof SVGSVGElement)) {
      return null;
    }

    if (options.fallbackViewBox && !cloned.getAttribute('viewBox')) {
      const vb = options.fallbackViewBox;
      cloned.setAttribute('viewBox', `${vb.x} ${vb.y} ${vb.width} ${vb.height}`);
    }
    if (options.preserveAspectRatio) {
      cloned.setAttribute('preserveAspectRatio', options.preserveAspectRatio);
    }
    if (options.ariaHidden) {
      cloned.setAttribute('aria-hidden', 'true');
    }
    return cloned;
  } catch {
    return null;
  }
}

/**
 * Runs SVG markup through `parseAndCloneAllowlistedSvg` and re-serializes it via `XMLSerializer`
 * so downstream SVG parsers (e.g. Three.js `SVGLoader.parse`) never encounter `<use>` cycles,
 * XML entities, or disallowed elements/attributes.
 */
export function serializeAllowlistedSvg(
  svgMarkup: string,
  options: ParseAllowlistedSvgOptions = {}
): string | null {
  if (typeof XMLSerializer === 'undefined') {
    return null;
  }
  const safeSvg = parseAndCloneAllowlistedSvg(svgMarkup, options);
  if (!safeSvg) {
    return null;
  }
  try {
    return new XMLSerializer().serializeToString(safeSvg);
  } catch {
    return null;
  }
}

export function createEmptyFallbackSvg(
  fallbackViewBox: SvgViewBox,
  targetDoc: Document = document
): SVGSVGElement {
  const fallback = targetDoc.createElementNS(SVG_NS, 'svg');
  fallback.setAttribute(
    'viewBox',
    `${fallbackViewBox.x} ${fallbackViewBox.y} ${fallbackViewBox.width} ${fallbackViewBox.height}`
  );
  fallback.setAttribute('aria-hidden', 'true');
  return fallback;
}

/**
 * Strips the server sanitizer's `ft_<diagramId>_` prefix from an SVG ID if present.
 */
export function stripSanitizedSvgIdPrefix(id: string): string {
  const match = SANITIZED_ID_PREFIX_REGEX.exec(id);
  const suffix = match?.[1];
  return suffix && suffix.length > 0 ? suffix : id;
}

/**
 * Maps every region `pathId` (both full sanitized ID and stripped `ft_<diagramId>_` suffix,
 * plus `region.id` itself) to its semantic `region.id`.
 */
export function buildPathIdToRegionMap(
  regions?: readonly SemanticRegion[]
): Map<string, string> {
  const map = new Map<string, string>();
  if (!regions || regions.length === 0) {
    return map;
  }
  for (const region of regions) {
    if (region.role === 'non_rendered') {
      continue;
    }
    const regionId = region.id.trim();
    if (!regionId) {
      continue;
    }
    if (!map.has(regionId)) {
      map.set(regionId, regionId);
    }
    for (const rawPathId of region.pathIds) {
      const pathId = rawPathId.trim();
      if (!pathId) {
        continue;
      }
      map.set(pathId, regionId);
      const stripped = stripSanitizedSvgIdPrefix(pathId);
      if (stripped !== pathId && !map.has(stripped)) {
        map.set(stripped, regionId);
      }
    }
  }
  return map;
}

/**
 * Collects candidate region/element identifiers from `el` up to `stopAt` / `<svg>`.
 * `data-region-id` attributes are ordered before raw `id` attributes at each level.
 */
export function collectSvgElementCandidateIds(
  el: Element | null | undefined,
  stopAt?: Element | null
): string[] {
  const ids: string[] = [];
  let current: Element | null | undefined = el;
  while (current && current !== stopAt) {
    if (current.localName.toLowerCase() === 'svg') {
      break;
    }
    const dataRegion = current.getAttribute('data-region-id')?.trim();
    if (dataRegion) {
      ids.push(dataRegion);
    }
    const idAttr = current.getAttribute('id')?.trim();
    if (idAttr) {
      ids.push(idAttr);
    }
    current = current.parentElement;
  }
  return ids;
}

/**
 * Resolves an SVG element (or its ancestor group) to a semantic `region.id` using
 * `pathIdToRegionMap`, falling back to `data-region-id` or stripped/raw `id` when unmapped.
 */
export function resolveSvgElementRegionId(
  el: Element | null | undefined,
  pathIdToRegionMap?: ReadonlyMap<string, string>,
  stopAt?: Element | null
): string | null {
  let fallbackDataRegion: string | null = null;
  let fallbackId: string | null = null;
  let current: Element | null | undefined = el;

  while (current && current !== stopAt) {
    if (current.localName.toLowerCase() === 'svg') {
      break;
    }
    const dataRegion = current.getAttribute('data-region-id')?.trim();
    if (dataRegion) {
      if (pathIdToRegionMap && pathIdToRegionMap.size > 0) {
        const mapped =
          pathIdToRegionMap.get(dataRegion) ??
          pathIdToRegionMap.get(stripSanitizedSvgIdPrefix(dataRegion));
        if (mapped) {
          return mapped;
        }
      }
      if (!fallbackDataRegion) {
        fallbackDataRegion = dataRegion;
      }
    }

    const idAttr = current.getAttribute('id')?.trim();
    if (idAttr) {
      if (pathIdToRegionMap && pathIdToRegionMap.size > 0) {
        const mapped =
          pathIdToRegionMap.get(idAttr) ??
          pathIdToRegionMap.get(stripSanitizedSvgIdPrefix(idAttr));
        if (mapped) {
          return mapped;
        }
      }
      if (!fallbackId) {
        fallbackId = idAttr;
      }
    }

    current = current.parentElement;
  }

  return fallbackDataRegion ?? fallbackId;
}

export interface AutoFrameSvgViewBoxOptions {
  /** Pre-classified primary outer contour elements to frame tightly around. */
  readonly outerElements?: ReadonlySet<Element>;
  /** Optional inner contour elements included so kept inner lines never clip. */
  readonly innerElements?: ReadonlySet<Element>;
  /** Optional fine detail contour elements included so protruding details never clip. */
  readonly detailElements?: ReadonlySet<Element>;
  /** Safe margin fraction on each side (defaults to 0.05 = 5%). */
  readonly marginRatio?: number;
  /** Include visible <text> elements in bbox (e.g., for charts/maps). Defaults to false. */
  readonly includeVisibleText?: boolean;
  /** Precomputed root-space bounding box fallback when getBBox() is unavailable (e.g. jsdom/SSR). */
  readonly fallbackBBox?: {
    readonly minX: number;
    readonly minY: number;
    readonly maxX: number;
    readonly maxY: number;
  } | null;
}

export const ZOOM_DETAIL_REVEAL_THRESHOLD = 1.6;
export const TACTILE_ZOOM_MIN = 1;
export const TACTILE_ZOOM_MAX = 8;
export const ZOOM_STROKE_EXPONENT = 0.72;
export const ZOOM_MIN_SCALED_STROKE_WIDTH = 0.3;

export function clampTactileZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) {
    return TACTILE_ZOOM_MIN;
  }
  return Math.min(TACTILE_ZOOM_MAX, Math.max(TACTILE_ZOOM_MIN, zoom));
}

type TactileDisplayTier = 'outer' | 'inner' | 'detail';

interface TieredSvgElementEntry {
  readonly element: Element;
  readonly isDetail: boolean;
}

const tieredSvgNodeCache = new WeakMap<SVGSVGElement, readonly TieredSvgElementEntry[]>();

export interface ZoomLodResult {
  readonly detailVisible: boolean;
  readonly revealedCount: number;
}

export interface SimplifySvgForTactileOptions {
  /** Pre-classified primary outer silhouette elements to render bold & clear. */
  readonly outerElements?: ReadonlySet<Element>;
  /** Pre-classified rare key inner structural line elements to render crisply thinner. */
  readonly innerElements?: ReadonlySet<Element>;
  /** Pre-classified progressive-zoom detail contour elements hidden at 1x and revealed at >= 1.6x. */
  readonly detailElements?: ReadonlySet<Element>;
  /** Cluttered leader lines, callout dots, legend boxes, and micro-noise elements to hide. */
  readonly discardedElements?: ReadonlySet<Element>;
  /** Keep shape fills (e.g., for pre-walk cognitive maps or data charts). Defaults to false. */
  readonly preserveFills?: boolean;
  /** Keep <text>/<tspan> labels visible (e.g., for data chart axes). Defaults to false. */
  readonly preserveText?: boolean;
  /** Auto-trim empty Espresso whitespace margins around real contours (+5% safe margin). Defaults to true. */
  readonly autoFrameViewBox?: boolean;
  /** Optional safe margin fraction for viewBox auto-framing (defaults to 0.05). */
  readonly frameMarginRatio?: number;
  /** Optional precomputed root-space contour bbox fallback for viewBox auto-framing. */
  readonly fallbackContourBBox?: {
    readonly minX: number;
    readonly minY: number;
    readonly maxX: number;
    readonly maxY: number;
  } | null;
}

const WHITE_COLOR_VALUES = new Set(['#fff', '#ffffff', 'white', 'rgb(255,255,255)']);
const TACTILE_GEOMETRY_SELECTOR = 'path, circle, ellipse, rect, line, polyline, polygon';
const BACKDROP_ID_REGEX = /(?:^|[_-\s])(canvas[_-]?bg|background|backdrop|page[_-]?bg)(?:$|[_-\s])/i;

function parseSvgViewBoxRect(svgEl: SVGSVGElement): SvgViewBox {
  const baseVal = svgEl.viewBox?.baseVal;
  if (baseVal && baseVal.width > 0 && baseVal.height > 0) {
    return {
      x: baseVal.x,
      y: baseVal.y,
      width: baseVal.width,
      height: baseVal.height,
    };
  }
  const raw = svgEl.getAttribute('viewBox');
  if (raw) {
    const parts = raw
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
  return { x: 0, y: 0, width: 400, height: 400 };
}

function parseSvgViewBoxMinDim(svgEl: SVGSVGElement): { minDim: number; diag: number } {
  const vb = parseSvgViewBoxRect(svgEl);
  return {
    minDim: Math.min(vb.width, vb.height),
    diag: Math.hypot(vb.width, vb.height),
  };
}

function measureElementRootBBox(
  el: Element,
  svgEl: SVGSVGElement
): { minX: number; minY: number; maxX: number; maxY: number } | null {
  const graphic = el as Partial<SVGGraphicsElement>;
  if (typeof graphic.getBBox !== 'function') {
    return null;
  }
  try {
    const box = graphic.getBBox();
    if (
      !Number.isFinite(box.x) ||
      !Number.isFinite(box.y) ||
      !Number.isFinite(box.width) ||
      !Number.isFinite(box.height) ||
      (box.width <= 0 && box.height <= 0)
    ) {
      return null;
    }

    const corners: Array<{ x: number; y: number }> = [
      { x: box.x, y: box.y },
      { x: box.x + box.width, y: box.y },
      { x: box.x + box.width, y: box.y + box.height },
      { x: box.x, y: box.y + box.height },
    ];

    let transformed = corners;
    if (typeof svgEl.getCTM === 'function' && typeof graphic.getCTM === 'function') {
      const rootCtm = svgEl.getCTM();
      const elCtm = graphic.getCTM();
      if (rootCtm && elCtm) {
        const rel = rootCtm.inverse().multiply(elCtm);
        if ([rel.a, rel.b, rel.c, rel.d, rel.e, rel.f].every(Number.isFinite)) {
          transformed = corners.map((pt) => ({
            x: rel.a * pt.x + rel.c * pt.y + rel.e,
            y: rel.b * pt.x + rel.d * pt.y + rel.f,
          }));
        }
      }
    }

    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const pt of transformed) {
      if (pt.x < minX) minX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y > maxY) maxY = pt.y;
    }

    const sw = Number.parseFloat(getInheritedSvgAttr(el, 'stroke-width', svgEl) ?? '0');
    const strokePad = Number.isFinite(sw) && sw > 0 ? sw * 0.65 : 0;

    return {
      minX: minX - strokePad,
      minY: minY - strokePad,
      maxX: maxX + strokePad,
      maxY: maxY + strokePad,
    };
  } catch {
    return null;
  }
}

/**
 * Tightly auto-frames an attached `<svg>` `viewBox` around its real outer/kept contour paths
 * using live `getBBox()` (transformed into root SVG space) plus ~5% safe margin, trimming empty
 * Espresso whitespace margins so tactile outlines fill the Pixel 11 Pro 9:16 touch surface.
 */
export function autoFrameSvgViewBox(
  svgEl: SVGSVGElement,
  options: AutoFrameSvgViewBoxOptions = {}
): SvgViewBox | null {
  const currentVb = parseSvgViewBoxRect(svgEl);
  const marginRatio =
    typeof options.marginRatio === 'number' && Number.isFinite(options.marginRatio)
      ? Math.min(0.2, Math.max(0.01, options.marginRatio))
      : 0.025;

  const targetElements: Element[] = [];
  if (
    (options.outerElements && options.outerElements.size > 0) ||
    (options.innerElements && options.innerElements.size > 0) ||
    (options.detailElements && options.detailElements.size > 0)
  ) {
    const seen = new Set<Element>();
    const addUnique = (set?: ReadonlySet<Element>): void => {
      if (!set) return;
      for (const el of set) {
        if (!seen.has(el)) {
          seen.add(el);
          targetElements.push(el);
        }
      }
    };
    addUnique(options.outerElements);
    addUnique(options.innerElements);
    addUnique(options.detailElements);
  } else {
    const shapes = Array.from(svgEl.querySelectorAll(TACTILE_GEOMETRY_SELECTOR));
    for (const shape of shapes) {
      if (isSvgElementNonRendered(shape, svgEl)) {
        continue;
      }
      const idAttr = `${shape.getAttribute('id') ?? ''} ${shape.getAttribute('class') ?? ''}`;
      if (BACKDROP_ID_REGEX.test(idAttr)) {
        continue;
      }
      const tag = shape.localName.toLowerCase();
      if (tag === 'rect') {
        const w = Number.parseFloat(shape.getAttribute('width') ?? '0');
        const h = Number.parseFloat(shape.getAttribute('height') ?? '0');
        const stroke = getInheritedSvgAttr(shape, 'stroke', svgEl);
        if (
          Number.isFinite(w) &&
          Number.isFinite(h) &&
          w >= currentVb.width * 0.9 &&
          h >= currentVb.height * 0.9 &&
          isWhiteOrInvisibleColor(stroke)
        ) {
          continue;
        }
      }
      targetElements.push(shape);
    }
  }

  if (options.includeVisibleText) {
    const textEls = Array.from(svgEl.querySelectorAll('text'));
    for (const textEl of textEls) {
      if (!isSvgElementNonRendered(textEl, svgEl)) {
        targetElements.push(textEl);
      }
    }
  }

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let measuredCount = 0;

  for (const el of targetElements) {
    if (isSvgElementNonRendered(el, svgEl)) {
      continue;
    }
    const box = measureElementRootBBox(el, svgEl);
    if (!box) {
      continue;
    }
    if (box.minX < minX) minX = box.minX;
    if (box.minY < minY) minY = box.minY;
    if (box.maxX > maxX) maxX = box.maxX;
    if (box.maxY > maxY) maxY = box.maxY;
    measuredCount += 1;
  }

  if (measuredCount === 0 && options.fallbackBBox) {
    const fb = options.fallbackBBox;
    if (
      [fb.minX, fb.minY, fb.maxX, fb.maxY].every(Number.isFinite) &&
      fb.maxX > fb.minX &&
      fb.maxY > fb.minY
    ) {
      let maxSw = 0;
      for (const el of targetElements) {
        if (isSvgElementNonRendered(el, svgEl)) {
          continue;
        }
        const sw = Number.parseFloat(getInheritedSvgAttr(el, 'stroke-width', svgEl) ?? '0');
        if (Number.isFinite(sw) && sw > maxSw) {
          maxSw = sw;
        }
      }
      const fbStrokePad = maxSw > 0 ? maxSw * 0.65 : 0;
      minX = fb.minX - fbStrokePad;
      minY = fb.minY - fbStrokePad;
      maxX = fb.maxX + fbStrokePad;
      maxY = fb.maxY + fbStrokePad;
      measuredCount = 1;
    }
  }

  if (measuredCount === 0 || !Number.isFinite(minX) || !Number.isFinite(maxX)) {
    return null;
  }

  const rawW = maxX - minX;
  const rawH = maxY - minY;
  if (!Number.isFinite(rawW) || !Number.isFinite(rawH) || rawW < 2 || rawH < 2) {
    return null;
  }

  const padX = Math.max(rawW * marginRatio, Math.min(rawW, rawH) * (marginRatio * 0.7));
  const padY = Math.max(rawH * marginRatio, Math.min(rawW, rawH) * (marginRatio * 0.7));

  const framed: SvgViewBox = {
    x: Number((minX - padX).toFixed(2)),
    y: Number((minY - padY).toFixed(2)),
    width: Number((rawW + padX * 2).toFixed(2)),
    height: Number((rawH + padY * 2).toFixed(2)),
  };

  svgEl.setAttribute('viewBox', `${framed.x} ${framed.y} ${framed.width} ${framed.height}`);
  if (!svgEl.getAttribute('preserveAspectRatio')) {
    svgEl.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  }
  return framed;
}

function getInheritedSvgAttr(el: Element, attrName: string, stopAt: Element): string | null {
  let current: Element | null = el;
  while (current) {
    const val = current.getAttribute(attrName);
    if (val !== null && val.trim().length > 0) {
      return val.trim();
    }
    if (current === stopAt) {
      break;
    }
    current = current.parentElement;
  }
  return null;
}

function isWhiteOrInvisibleColor(raw: string | null): boolean {
  if (!raw) {
    return true;
  }
  const normalized = raw.trim().toLowerCase().replace(/\s+/g, '');
  return normalized === 'none' || normalized === 'transparent' || WHITE_COLOR_VALUES.has(normalized);
}

function hideTactileClutterElement(el: Element): void {
  el.setAttribute('display', 'none');
  el.setAttribute('data-ft-tactile-hidden', 'true');
}

function hideLodDetailElement(el: Element): void {
  if (el.getAttribute('display') !== 'none') {
    el.setAttribute('display', 'none');
  }
  if (el.getAttribute('data-ft-lod-hidden') !== 'true') {
    el.setAttribute('data-ft-lod-hidden', 'true');
  }
}

interface StyleTactileContourOptions {
  readonly tier: TactileDisplayTier;
  readonly targetStrokeWidth: number;
  readonly minStrokeWidth?: number;
  readonly maxStrokeWidth?: number;
  readonly strokeOpacity: string | null;
  readonly preserveFills: boolean;
  readonly hideForLod: boolean;
}

function styleTactileContourElement(
  el: Element,
  svgEl: SVGSVGElement,
  opts: StyleTactileContourOptions
): void {
  el.removeAttribute('data-ft-tactile-hidden');
  el.setAttribute('data-ft-edge-tier', opts.tier);

  if (opts.hideForLod) {
    hideLodDetailElement(el);
  } else {
    el.removeAttribute('display');
    el.removeAttribute('data-ft-lod-hidden');
  }

  const existingStroke = getInheritedSvgAttr(el, 'stroke', svgEl);
  const existingSw = Number.parseFloat(getInheritedSvgAttr(el, 'stroke-width', svgEl) ?? '0');
  const hasDarkStroke = !isWhiteOrInvisibleColor(existingStroke);

  el.setAttribute('stroke', '#111111');
  const needsStrokeOverride =
    !hasDarkStroke ||
    !Number.isFinite(existingSw) ||
    existingSw <= 0 ||
    (opts.minStrokeWidth !== undefined && existingSw < opts.minStrokeWidth) ||
    (opts.maxStrokeWidth !== undefined && existingSw > opts.maxStrokeWidth);
  if (needsStrokeOverride) {
    setStrokeWidthSafely(el, opts.targetStrokeWidth);
  }

  if (opts.strokeOpacity === null) {
    el.removeAttribute('stroke-opacity');
  } else {
    el.setAttribute('stroke-opacity', opts.strokeOpacity);
  }
  el.setAttribute('stroke-linecap', 'round');
  el.setAttribute('stroke-linejoin', 'round');

  if (!opts.preserveFills) {
    el.setAttribute('fill', 'none');
  }
}

function getCachedTieredNodes(svgEl: SVGSVGElement): readonly TieredSvgElementEntry[] {
  const cached = tieredSvgNodeCache.get(svgEl);
  if (cached) {
    return cached;
  }
  const tieredNodes = svgEl.querySelectorAll('[data-ft-edge-tier]');
  const entries: TieredSvgElementEntry[] = [];
  for (let i = 0; i < tieredNodes.length; i += 1) {
    const el = tieredNodes.item(i);
    if (!el) {
      continue;
    }
    entries.push({
      element: el,
      isDetail: el.getAttribute('data-ft-edge-tier') === 'detail',
    });
  }
  tieredSvgNodeCache.set(svgEl, entries);
  return entries;
}

function setStrokeWidthSafely(el: Element, widthPx: number): void {
  const formatted = Number(widthPx.toFixed(2)).toString();
  el.setAttribute('stroke-width', formatted);
  if (el.hasAttribute('data-ft-base-sw')) {
    el.setAttribute('data-ft-base-sw', formatted);
  }
}

function resolveFramedContourMinDim(
  svgEl: SVGSVGElement,
  outerSet: ReadonlySet<Element> | undefined,
  innerSet: ReadonlySet<Element> | undefined,
  detailSet: ReadonlySet<Element> | undefined,
  fallbackContourBBox: SimplifySvgForTactileOptions['fallbackContourBBox'],
  fallbackMinDim: number
): number {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let measuredCount = 0;

  const candidates: Element[] = [];
  const seen = new Set<Element>();
  const addSet = (set?: ReadonlySet<Element>): void => {
    if (!set) return;
    for (const el of set) {
      if (!seen.has(el)) {
        seen.add(el);
        candidates.push(el);
      }
    }
  };
  addSet(outerSet);
  addSet(innerSet);
  addSet(detailSet);

  for (const el of candidates) {
    if (isSvgElementNonRendered(el, svgEl)) {
      continue;
    }
    const box = measureElementRootBBox(el, svgEl);
    if (!box) {
      continue;
    }
    if (box.minX < minX) minX = box.minX;
    if (box.minY < minY) minY = box.minY;
    if (box.maxX > maxX) maxX = box.maxX;
    if (box.maxY > maxY) maxY = box.maxY;
    measuredCount += 1;
  }

  if (measuredCount > 0 && Number.isFinite(minX) && Number.isFinite(maxX)) {
    const rawW = maxX - minX;
    const rawH = maxY - minY;
    if (Number.isFinite(rawW) && Number.isFinite(rawH) && rawW >= 2 && rawH >= 2) {
      return Math.min(rawW, rawH);
    }
  }

  if (
    fallbackContourBBox &&
    [
      fallbackContourBBox.minX,
      fallbackContourBBox.minY,
      fallbackContourBBox.maxX,
      fallbackContourBBox.maxY,
    ].every(Number.isFinite)
  ) {
    const fbW = fallbackContourBBox.maxX - fallbackContourBBox.minX;
    const fbH = fallbackContourBBox.maxY - fallbackContourBBox.minY;
    if (fbW >= 2 && fbH >= 2) {
      return Math.min(fbW, fbH);
    }
  }

  return fallbackMinDim;
}

/**
 * Pure-outline visual cleaning pass (strictly presentation/data attributes, zero inline `style`):
 * - Hides cluttered `<text>` / `<tspan>` callouts, leader ticks, callout dots, legend boxes,
 *   and discarded interior micro-noise so sighted viewers and blind users share the exact same
 *   uncluttered tactile raised-wire plate.
 * - Renders primary `'outer'` silhouette contours bold & unmistakable (#111111) and rare `'inner'`
 *   structural lines crisply thinner (~3.5x contrast) so the 2-tier visual & tactile hierarchy is 1:1 aligned.
 * - Styles progressive `'detail'` vector contours crisply thinner (`stroke-opacity="0.62"`) and
 *   hides them at 1x via `data-ft-lod-hidden="true"` until zoomed `>= 1.6x`.
 */
export function simplifySvgForTactileDisplay(
  svgEl: SVGSVGElement,
  options: SimplifySvgForTactileOptions = {}
): SvgViewBox | null {
  const { minDim, diag } = parseSvgViewBoxMinDim(svgEl);
  const preserveFills = Boolean(options.preserveFills);
  const preserveText = Boolean(options.preserveText);
  const shouldAutoFrame = options.autoFrameViewBox !== false;

  if (!preserveText) {
    const textNodes = svgEl.querySelectorAll('text, tspan');
    for (const textEl of Array.from(textNodes)) {
      hideTactileClutterElement(textEl);
    }
  }

  const outerSet = options.outerElements;
  const innerSet = options.innerElements;
  const detailSet = options.detailElements;
  const discardedSet = options.discardedElements;

  if (discardedSet) {
    for (const el of discardedSet) {
      if (!outerSet?.has(el) && !innerSet?.has(el) && !detailSet?.has(el)) {
        hideTactileClutterElement(el);
      }
    }
  } else {
    // Standalone fallback pass when caller does not supply pre-classified contour sets:
    // hide white halo callout strokes, tiny callout dots, and explicit legend/callout/leader groups.
    const allShapes = Array.from(svgEl.querySelectorAll(TACTILE_GEOMETRY_SELECTOR));
    for (const shape of allShapes) {
      if (isSvgElementNonRendered(shape, svgEl)) {
        continue;
      }
      const tag = shape.localName.toLowerCase();
      const idClass = `${shape.getAttribute('id') ?? ''} ${shape.getAttribute('class') ?? ''} ${shape.parentElement?.getAttribute('id') ?? ''}`.toLowerCase();
      if (/(?:legend|callout|leader|annotation)/.test(idClass)) {
        hideTactileClutterElement(shape);
        continue;
      }
      const stroke = getInheritedSvgAttr(shape, 'stroke', svgEl);
      const fill = getInheritedSvgAttr(shape, 'fill', svgEl);
      if (
        stroke !== null &&
        WHITE_COLOR_VALUES.has(stroke.toLowerCase().replace(/\s+/g, '')) &&
        isWhiteOrInvisibleColor(fill)
      ) {
        hideTactileClutterElement(shape);
        continue;
      }
      if (tag === 'circle') {
        const r = Number.parseFloat(shape.getAttribute('r') ?? '0');
        if (Number.isFinite(r) && r > 0 && r < diag * 0.014) {
          hideTactileClutterElement(shape);
        }
      }
    }
  }

  const framedMinDim = resolveFramedContourMinDim(
    svgEl,
    outerSet,
    innerSet,
    detailSet,
    options.fallbackContourBBox,
    minDim
  );
  const targetOuterSw = Math.max(4.5, framedMinDim * 0.036);
  const minOuterSw = Math.max(4.0, framedMinDim * 0.030);
  const enforcedOuterSw = Math.max(minOuterSw, targetOuterSw);
  const targetInnerSw = Math.max(1.2, framedMinDim * 0.0095);
  const maxInnerSw = Math.max(1.6, targetOuterSw * 0.30);
  const targetDetailSw = Math.max(0.9, framedMinDim * 0.006);
  const maxDetailSw = Math.max(1.2, targetInnerSw * 0.85);

  tieredSvgNodeCache.delete(svgEl);
  const cachedEntries: TieredSvgElementEntry[] = [];

  if (outerSet) {
    for (const el of outerSet) {
      styleTactileContourElement(el, svgEl, {
        tier: 'outer',
        targetStrokeWidth: enforcedOuterSw,
        minStrokeWidth: enforcedOuterSw,
        strokeOpacity: null,
        preserveFills,
        hideForLod: false,
      });
      cachedEntries.push({ element: el, isDetail: false });
    }
  }

  if (innerSet) {
    for (const el of innerSet) {
      if (outerSet?.has(el)) {
        continue;
      }
      styleTactileContourElement(el, svgEl, {
        tier: 'inner',
        targetStrokeWidth: targetInnerSw,
        maxStrokeWidth: maxInnerSw,
        strokeOpacity: '0.65',
        preserveFills,
        hideForLod: false,
      });
      cachedEntries.push({ element: el, isDetail: false });
    }
  }

  if (detailSet) {
    for (const el of detailSet) {
      if (outerSet?.has(el) || innerSet?.has(el)) {
        continue;
      }
      styleTactileContourElement(el, svgEl, {
        tier: 'detail',
        targetStrokeWidth: targetDetailSw,
        maxStrokeWidth: maxDetailSw,
        strokeOpacity: '0.68',
        preserveFills,
        hideForLod: false,
      });
      cachedEntries.push({ element: el, isDetail: true });
    }
  }

  if (cachedEntries.length > 0) {
    tieredSvgNodeCache.set(svgEl, cachedEntries);
  }

  if (shouldAutoFrame) {
    return autoFrameSvgViewBox(svgEl, {
      outerElements: outerSet,
      innerElements: innerSet,
      detailElements: detailSet,
      marginRatio: options.frameMarginRatio ?? 0.025,
      includeVisibleText: preserveText,
      fallbackBBox: options.fallbackContourBBox,
    });
  }
  return null;
}

/**
 * Applies zoom-adaptive stroke scaling to a simplified tactile `<svg>`:
 * - Keeps all real outer, inner, and detail contours visible across 1x-8x while NEVER unhiding
 *   permanent clutter (`[data-ft-tactile-hidden="true"]`).
 * - Scales contour stroke-widths smoothly inverse to zoom (`baseSw / zoomFactor^0.72`) using a
 *   dedicated `data-ft-lod-base-sw` attribute so it stays cleanly composable with `data-ft-base-sw`.
 */
export function applyZoomLodToSvg(svgEl: SVGSVGElement, zoomFactor: number): ZoomLodResult {
  const safeZoom = clampTactileZoom(zoomFactor);
  const detailVisible = true;
  const strokeDivisor = safeZoom > 1.001 ? Math.pow(safeZoom, ZOOM_STROKE_EXPONENT) : 1;

  let revealedCount = 0;
  const entries = getCachedTieredNodes(svgEl);

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (!entry) {
      continue;
    }
    const { element: el, isDetail } = entry;
    if (el.getAttribute('data-ft-tactile-hidden') === 'true') {
      continue;
    }

    if (isDetail) {
      if (el.hasAttribute('display')) {
        el.removeAttribute('display');
      }
      if (el.hasAttribute('data-ft-lod-hidden')) {
        el.removeAttribute('data-ft-lod-hidden');
      }
      revealedCount += 1;
    }

    if (safeZoom <= 1.001) {
      const savedBase = el.getAttribute('data-ft-lod-base-sw');
      if (savedBase !== null && el.getAttribute('stroke-width') !== savedBase) {
        el.setAttribute('stroke-width', savedBase);
      }
    } else {
      let baseAttr = el.getAttribute('data-ft-lod-base-sw');
      if (!baseAttr) {
        const rawSw =
          el.getAttribute('stroke-width') ?? getInheritedSvgAttr(el, 'stroke-width', svgEl);
        const parsedCurrent = Number.parseFloat(rawSw ?? '');
        if (Number.isFinite(parsedCurrent) && parsedCurrent > 0) {
          baseAttr = Number(parsedCurrent.toFixed(2)).toString();
          el.setAttribute('data-ft-lod-base-sw', baseAttr);
        }
      }
      const baseSw = Number.parseFloat(baseAttr ?? '');
      if (Number.isFinite(baseSw) && baseSw > 0) {
        const scaled = Math.max(ZOOM_MIN_SCALED_STROKE_WIDTH, baseSw / strokeDivisor);
        const formatted = Number(scaled.toFixed(2)).toString();
        if (el.getAttribute('stroke-width') !== formatted) {
          el.setAttribute('stroke-width', formatted);
        }
      }
    }
  }

  return { detailVisible, revealedCount };
}
