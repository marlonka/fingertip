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
