import type { SemanticRegion, SvgBBox, SvgViewBox } from '@fingertip/shared';
import {
  SVG_GEOMETRY_SELECTOR, WHITE_COLOR_VALUES, getInheritedSvgAttr, isWhiteOrInvisibleColor, parseElementViewBox,
} from './svgGeom';

export const SVG_NS = 'http://www.w3.org/2000/svg';
export const MAX_SVG_CLONE_DEPTH = 32;
export const MAX_SVG_MARKUP_CHARS = 1_500_000;
export const MAX_SVG_CLONE_ELEMENTS = 5_000;
export const TACTILE_ZOOM_MIN = 1;
export const TACTILE_ZOOM_MAX = 8;
export const ZOOM_STROKE_EXPONENT = 0.72;
export const ZOOM_MIN_SCALED_STROKE_WIDTH = 0.3;

export const NON_RENDERED_SVG_TAGS = new Set(
  'defs clippath mask pattern symbol marker title desc metadata style script'.split(' ')
);
const ALLOWED_SVG_TAGS = new Set(
  'svg g path circle ellipse rect line polyline polygon text tspan defs lineargradient radialgradient stop clippath mask title desc marker pattern'.split(' ')
);
const TEXT_BEARING_TAGS = new Set(['text', 'tspan', 'title', 'desc']);
const PAINT_DEF_HREF_TAGS = new Set(['lineargradient', 'radialgradient', 'pattern']);
const ALLOWED_SVG_ATTRS = new Set(
  (
    'id class viewbox width height x y x1 y1 x2 y2 cx cy r rx ry d points fill fill-opacity fill-rule ' +
    'stroke stroke-width stroke-opacity stroke-linecap stroke-linejoin stroke-dasharray stroke-dashoffset ' +
    'stroke-miterlimit opacity transform text-anchor dominant-baseline font-family font-size font-weight ' +
    'font-style letter-spacing word-spacing dx dy rotate textlength lengthadjust offset stop-color stop-opacity ' +
    'gradientunits gradienttransform spreadmethod fx fy fr patternunits patterncontentunits patterntransform ' +
    'clippathunits maskunits maskcontentunits preserveaspectratio clip-path clip-rule mask marker-start ' +
    'marker-mid marker-end markerwidth markerheight markerunits refx refy orient vector-effect paint-order ' +
    'color shape-rendering display visibility role aria-label aria-hidden aria-labelledby aria-describedby ' +
    'lang data-region-id data-role data-material data-non-rendered'
  ).split(' ')
);

const FORBIDDEN_XML_DECL_RE = /<!(?:DOCTYPE|ENTITY)\b/i;
const INTERNAL_URL_REF_RE = /^url\(\s*#([A-Za-z_][A-Za-z0-9_.:-]{0,120})\s*\)$/i;
const INTERNAL_HASH_REF_RE = /^#([A-Za-z_][A-Za-z0-9_.:-]{0,120})$/;
const SANITIZED_ID_PREFIX_RE = /^ft_(?:pl_)?[^_]+_(.+)$/;
const BACKDROP_ID_RE = /(?:^|[_-\s])(canvas[_-]?bg|background|backdrop|page[_-]?bg)(?:$|[_-\s])/i;
const FORBIDDEN_ATTR_SUBSTRINGS = ['javascript:', 'vbscript:', 'data:', 'expression(', '@import', '-moz-binding', 'behavior:', 'http://', 'https://', '//'];

export interface ParseAllowlistedSvgOptions {
  readonly fallbackViewBox?: SvgViewBox;
  readonly preserveAspectRatio?: string;
  readonly ariaHidden?: boolean;
  readonly targetDocument?: Document;
}
export interface AutoFrameSvgViewBoxOptions {
  readonly outerElements?: ReadonlySet<Element>;
  readonly innerElements?: ReadonlySet<Element>;
  readonly detailElements?: ReadonlySet<Element>;
  readonly marginRatio?: number;
  readonly includeVisibleText?: boolean;
  readonly fallbackBBox?: SvgBBox | null;
}
export interface ZoomLodResult { readonly detailVisible: boolean; readonly revealedCount: number; }
export interface SimplifySvgForTactileOptions {
  readonly outerElements?: ReadonlySet<Element>;
  readonly innerElements?: ReadonlySet<Element>;
  readonly detailElements?: ReadonlySet<Element>;
  readonly discardedElements?: ReadonlySet<Element>;
  readonly preserveFills?: boolean;
  readonly preserveText?: boolean;
  readonly autoFrameViewBox?: boolean;
  readonly frameMarginRatio?: number;
  readonly fallbackContourBBox?: SvgBBox | null;
}
export interface SvgAffineMatrix { readonly a: number; readonly b: number; readonly c: number; readonly d: number; readonly e: number; readonly f: number; }

type TactileDisplayTier = 'outer' | 'inner' | 'detail';
interface TieredSvgElementEntry { readonly element: Element; readonly isDetail: boolean; }
const tieredSvgNodeCache = new WeakMap<SVGSVGElement, readonly TieredSvgElementEntry[]>();

export const clampTactileZoom = (zoom: number): number =>
  Number.isFinite(zoom) ? Math.min(TACTILE_ZOOM_MAX, Math.max(TACTILE_ZOOM_MIN, zoom)) : TACTILE_ZOOM_MIN;

/** Returns true if `el` or any ancestor up to and including `stopAt` is non-rendered or hidden. */
export function isSvgElementNonRendered(el: Element | null | undefined, stopAt?: Element | null): boolean {
  for (let cur: Element | null | undefined = el; cur; cur = cur.parentElement) {
    const tag = cur.localName.toLowerCase();
    if (
      NON_RENDERED_SVG_TAGS.has(tag) ||
      cur.getAttribute('display')?.trim().toLowerCase() === 'none' ||
      cur.getAttribute('visibility')?.trim().toLowerCase() === 'hidden' ||
      cur.getAttribute('data-non-rendered') === 'true'
    ) return true;
    if (cur === stopAt || (tag === 'svg' && !stopAt)) break;
  }
  return false;
}

function cleanControlChars(value: string, preserveWs: boolean): string {
  let out = '';
  let last = 0;
  for (let i = 0; i < value.length; i += 1) {
    const c = value.charCodeAt(i);
    if (c <= 0x1f || c === 0x7f) {
      if (i > last) out += value.slice(last, i);
      if (preserveWs && (c === 0x09 || c === 0x0a || c === 0x0d)) out += ' ';
      last = i + 1;
    }
  }
  return last === 0 ? value : out + value.slice(last);
}

function resolveSafeSvgAttribute(tagLower: string, attrName: string, rawValue: string): { name: string; value: string } | null {
  const nameLower = attrName.toLowerCase();
  if (nameLower === 'style' || nameLower.startsWith('on')) return null;
  const trimmed = cleanControlChars(rawValue, false).trim();
  const lowered = trimmed.toLowerCase();
  if (FORBIDDEN_ATTR_SUBSTRINGS.some((s) => lowered.includes(s))) return null;
  if (nameLower === 'href' || nameLower === 'xlink:href') {
    return PAINT_DEF_HREF_TAGS.has(tagLower) && INTERNAL_HASH_REF_RE.test(trimmed) ? { name: 'href', value: trimmed } : null;
  }
  if (!ALLOWED_SVG_ATTRS.has(nameLower)) return null;
  if (lowered.includes('url(')) return INTERNAL_URL_REF_RE.test(trimmed) ? { name: attrName, value: trimmed } : null;
  return { name: attrName, value: cleanControlChars(rawValue, true) };
}

function cloneAllowlistedSvgNode(source: Element, targetDoc: Document, state: { count: number }, depth = 0): Element | null {
  if (depth > MAX_SVG_CLONE_DEPTH || state.count >= MAX_SVG_CLONE_ELEMENTS) return null;
  state.count += 1;
  const localLower = source.localName.toLowerCase();
  if (!ALLOWED_SVG_TAGS.has(localLower)) return null;
  const target = targetDoc.createElementNS(SVG_NS, source.localName);
  for (let i = 0; i < source.attributes.length; i += 1) {
    const attr = source.attributes.item(i);
    const safe = attr ? resolveSafeSvgAttribute(localLower, attr.name, attr.value) : null;
    if (safe) target.setAttribute(safe.name, safe.value);
  }
  for (let i = 0; i < source.childNodes.length && state.count < MAX_SVG_CLONE_ELEMENTS; i += 1) {
    const child = source.childNodes.item(i);
    if (!child) continue;
    if (child.nodeType === Node.ELEMENT_NODE) {
      const cloned = cloneAllowlistedSvgNode(child as Element, targetDoc, state, depth + 1);
      if (cloned) target.appendChild(cloned);
    } else if (child.nodeType === Node.TEXT_NODE && TEXT_BEARING_TAGS.has(localLower) && child.textContent) {
      target.appendChild(targetDoc.createTextNode(child.textContent));
    }
  }
  return target;
}

/** Parses and clones SVG markup via `DOMParser('image/svg+xml')` and strict 21-tag allowlist. */
export function parseAndCloneAllowlistedSvg(svgMarkup: string, options: ParseAllowlistedSvgOptions = {}): SVGSVGElement | null {
  if (typeof DOMParser === 'undefined' || typeof document === 'undefined' || !svgMarkup || svgMarkup.length > MAX_SVG_MARKUP_CHARS || FORBIDDEN_XML_DECL_RE.test(svgMarkup)) {
    return null;
  }
  try {
    const doc = new DOMParser().parseFromString(svgMarkup, 'image/svg+xml');
    const root = doc.documentElement;
    if (doc.querySelector('parsererror') || !root || root.localName.toLowerCase() !== 'svg') return null;
    const cloned = cloneAllowlistedSvgNode(root, options.targetDocument ?? document, { count: 0 });
    if (!cloned || !(cloned instanceof SVGSVGElement)) return null;
    if (options.fallbackViewBox && !cloned.getAttribute('viewBox')) {
      const vb = options.fallbackViewBox;
      cloned.setAttribute('viewBox', `${vb.x} ${vb.y} ${vb.width} ${vb.height}`);
    }
    if (options.preserveAspectRatio) cloned.setAttribute('preserveAspectRatio', options.preserveAspectRatio);
    if (options.ariaHidden) cloned.setAttribute('aria-hidden', 'true');
    return cloned;
  } catch { return null; }
}

export function createEmptyFallbackSvg(vb: SvgViewBox, targetDoc: Document = document): SVGSVGElement {
  const el = targetDoc.createElementNS(SVG_NS, 'svg');
  el.setAttribute('viewBox', `${vb.x} ${vb.y} ${vb.width} ${vb.height}`);
  el.setAttribute('aria-hidden', 'true');
  return el;
}

export function stripSanitizedSvgIdPrefix(id: string): string {
  const suffix = SANITIZED_ID_PREFIX_RE.exec(id)?.[1];
  return suffix || id;
}

export function buildPathIdToRegionMap(regions?: readonly SemanticRegion[]): Map<string, string> {
  const map = new Map<string, string>();
  if (!regions) return map;
  for (const r of regions) {
    if (r.role === 'non_rendered') continue;
    const rid = r.id.trim();
    if (!rid) continue;
    if (!map.has(rid)) map.set(rid, rid);
    for (const rawPid of r.pathIds) {
      const pid = rawPid.trim();
      if (!pid) continue;
      map.set(pid, rid);
      const stripped = stripSanitizedSvgIdPrefix(pid);
      if (stripped !== pid && !map.has(stripped)) map.set(stripped, rid);
    }
  }
  return map;
}

export function resolveSvgElementRegionId(
  el: Element | null | undefined, pathMap?: ReadonlyMap<string, string>, stopAt?: Element | null
): string | null {
  let fbData: string | null = null;
  let fbId: string | null = null;
  for (let cur = el; cur && cur !== stopAt && cur.localName.toLowerCase() !== 'svg'; cur = cur.parentElement) {
    for (const attr of ['data-region-id', 'id'] as const) {
      const val = cur.getAttribute(attr)?.trim();
      if (!val) continue;
      const mapped = pathMap?.size ? (pathMap.get(val) ?? pathMap.get(stripSanitizedSvgIdPrefix(val))) : undefined;
      if (mapped) return mapped;
      if (attr === 'data-region-id') fbData ??= val;
      else fbId ??= val;
    }
  }
  return fbData ?? fbId;
}

/** Affine matrix mapping `el` user space into outermost `<svg>` user space via `getScreenCTM()`. */
export function resolveElementToRootSvgMatrix(el: Element, svgEl: Element): SvgAffineMatrix | null {
  const rG = svgEl as Partial<SVGGraphicsElement>;
  const eG = el as Partial<SVGGraphicsElement>;
  if (typeof rG.getScreenCTM !== 'function' || typeof eG.getScreenCTM !== 'function') return null;
  try {
    const rCtm = rG.getScreenCTM();
    const eCtm = eG.getScreenCTM();
    if (!rCtm || !eCtm) return null;
    const rel = rCtm.inverse().multiply(eCtm);
    return [rel.a, rel.b, rel.c, rel.d, rel.e, rel.f].every(Number.isFinite)
      ? { a: rel.a, b: rel.b, c: rel.c, d: rel.d, e: rel.e, f: rel.f }
      : null;
  } catch { return null; }
}

function measureElementRootBBox(el: Element, svgEl: SVGSVGElement): SvgBBox | null {
  const graphic = el as Partial<SVGGraphicsElement>;
  if (typeof graphic.getBBox !== 'function') return null;
  try {
    const b = graphic.getBBox();
    if (![b.x, b.y, b.width, b.height].every(Number.isFinite) || (b.width <= 0 && b.height <= 0)) return null;
    const rel = resolveElementToRootSvgMatrix(el, svgEl);
    const pts = [[b.x, b.y], [b.x + b.width, b.y], [b.x + b.width, b.y + b.height], [b.x, b.y + b.height]] as const;
    const xs = pts.map(([x, y]) => (rel ? rel.a * x + rel.c * y + rel.e : x));
    const ys = pts.map(([x, y]) => (rel ? rel.b * x + rel.d * y + rel.f : y));
    const sw = Number.parseFloat(getInheritedSvgAttr(el, 'stroke-width', svgEl) ?? '0');
    const pad = Number.isFinite(sw) && sw > 0 ? sw * 0.65 : 0;
    return { minX: Math.min(...xs) - pad, minY: Math.min(...ys) - pad, maxX: Math.max(...xs) + pad, maxY: Math.max(...ys) + pad };
  } catch { return null; }
}

function collectUnique(sets: readonly (ReadonlySet<Element> | undefined)[]): Element[] {
  const seen = new Set<Element>();
  for (const s of sets) if (s) for (const el of s) seen.add(el);
  return Array.from(seen);
}

function measureUnionBBox(elements: readonly Element[], svgEl: SVGSVGElement): SvgBBox | null {
  let minX = Number.POSITIVE_INFINITY; let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY; let maxY = Number.NEGATIVE_INFINITY;
  let count = 0;
  for (const el of elements) {
    if (isSvgElementNonRendered(el, svgEl)) continue;
    const b = measureElementRootBBox(el, svgEl);
    if (!b) continue;
    if (b.minX < minX) minX = b.minX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.maxY > maxY) maxY = b.maxY;
    count += 1;
  }
  return count > 0 && Number.isFinite(minX) && Number.isFinite(maxX) ? { minX, minY, maxX, maxY } : null;
}

export function autoFrameSvgViewBox(svgEl: SVGSVGElement, options: AutoFrameSvgViewBoxOptions = {}): SvgViewBox | null {
  const vb = parseElementViewBox(svgEl, undefined, 400);
  const margin = typeof options.marginRatio === 'number' && Number.isFinite(options.marginRatio)
    ? Math.min(0.2, Math.max(0.01, options.marginRatio))
    : 0.025;
  const targets = collectUnique([options.outerElements, options.innerElements, options.detailElements]);
  if (targets.length === 0) {
    for (const s of Array.from(svgEl.querySelectorAll(SVG_GEOMETRY_SELECTOR))) {
      if (isSvgElementNonRendered(s, svgEl) || BACKDROP_ID_RE.test(`${s.getAttribute('id') ?? ''} ${s.getAttribute('class') ?? ''}`)) continue;
      if (s.localName.toLowerCase() === 'rect') {
        const w = Number.parseFloat(s.getAttribute('width') ?? '0');
        const h = Number.parseFloat(s.getAttribute('height') ?? '0');
        if (w >= vb.width * 0.9 && h >= vb.height * 0.9 && isWhiteOrInvisibleColor(getInheritedSvgAttr(s, 'stroke', svgEl))) continue;
      }
      targets.push(s);
    }
  }
  if (options.includeVisibleText) {
    for (const t of Array.from(svgEl.querySelectorAll('text'))) if (!isSvgElementNonRendered(t, svgEl)) targets.push(t);
  }

  let union = measureUnionBBox(targets, svgEl);
  if (!union && options.fallbackBBox) {
    const fb = options.fallbackBBox;
    if ([fb.minX, fb.minY, fb.maxX, fb.maxY].every(Number.isFinite) && fb.maxX > fb.minX && fb.maxY > fb.minY) {
      let maxSw = 0;
      for (const el of targets) {
        if (isSvgElementNonRendered(el, svgEl)) continue;
        const sw = Number.parseFloat(getInheritedSvgAttr(el, 'stroke-width', svgEl) ?? '0');
        if (Number.isFinite(sw) && sw > maxSw) maxSw = sw;
      }
      const pad = maxSw * 0.65;
      union = { minX: fb.minX - pad, minY: fb.minY - pad, maxX: fb.maxX + pad, maxY: fb.maxY + pad };
    }
  }
  if (!union) return null;
  const rawW = union.maxX - union.minX;
  const rawH = union.maxY - union.minY;
  if (!Number.isFinite(rawW) || !Number.isFinite(rawH) || rawW < 2 || rawH < 2) return null;
  const minSide = Math.min(rawW, rawH);
  const padX = Math.max(rawW * margin, minSide * margin * 0.7);
  const padY = Math.max(rawH * margin, minSide * margin * 0.7);
  const framed: SvgViewBox = {
    x: Number((union.minX - padX).toFixed(2)),
    y: Number((union.minY - padY).toFixed(2)),
    width: Number((rawW + padX * 2).toFixed(2)),
    height: Number((rawH + padY * 2).toFixed(2)),
  };
  svgEl.setAttribute('viewBox', `${framed.x} ${framed.y} ${framed.width} ${framed.height}`);
  if (!svgEl.getAttribute('preserveAspectRatio')) svgEl.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  return framed;
}

const hideClutter = (el: Element): void => {
  el.setAttribute('display', 'none');
  el.setAttribute('data-ft-tactile-hidden', 'true');
};

export function simplifySvgForTactileDisplay(svgEl: SVGSVGElement, options: SimplifySvgForTactileOptions = {}): SvgViewBox | null {
  const vb = parseElementViewBox(svgEl, undefined, 400);
  const diag = Math.hypot(vb.width, vb.height);
  const preserveFills = Boolean(options.preserveFills);
  const preserveText = Boolean(options.preserveText);
  if (!preserveText) for (const t of Array.from(svgEl.querySelectorAll('text, tspan'))) hideClutter(t);

  const { outerElements: outerSet, innerElements: innerSet, detailElements: detailSet, discardedElements } = options;
  if (discardedElements) {
    for (const el of discardedElements) if (!outerSet?.has(el) && !innerSet?.has(el) && !detailSet?.has(el)) hideClutter(el);
  } else {
    for (const s of Array.from(svgEl.querySelectorAll(SVG_GEOMETRY_SELECTOR))) {
      if (isSvgElementNonRendered(s, svgEl)) continue;
      const idCls = `${s.getAttribute('id') ?? ''} ${s.getAttribute('class') ?? ''} ${s.parentElement?.getAttribute('id') ?? ''}`.toLowerCase();
      const stroke = getInheritedSvgAttr(s, 'stroke', svgEl);
      const isWhiteHalo = stroke !== null && WHITE_COLOR_VALUES.has(stroke.toLowerCase().replace(/\s+/g, '')) && isWhiteOrInvisibleColor(getInheritedSvgAttr(s, 'fill', svgEl));
      const isTinyDot = s.localName.toLowerCase() === 'circle' && (() => { const r = Number.parseFloat(s.getAttribute('r') ?? '0'); return Number.isFinite(r) && r > 0 && r < diag * 0.014; })();
      if (/(?:legend|callout|leader|annotation)/.test(idCls) || isWhiteHalo || isTinyDot) hideClutter(s);
    }
  }

  const union = measureUnionBBox(collectUnique([outerSet, innerSet, detailSet]), svgEl) ?? options.fallbackContourBBox;
  const framedMinDim = union && [union.minX, union.minY, union.maxX, union.maxY].every(Number.isFinite) && union.maxX - union.minX >= 2 && union.maxY - union.minY >= 2
    ? Math.min(union.maxX - union.minX, union.maxY - union.minY)
    : Math.min(vb.width, vb.height);
  const outerSw = Math.max(Math.max(4.0, framedMinDim * 0.03), Math.max(4.5, framedMinDim * 0.036));
  const innerSw = Math.max(1.2, framedMinDim * 0.0095);
  const detailSw = Math.max(0.9, framedMinDim * 0.006);

  tieredSvgNodeCache.delete(svgEl);
  const cached: TieredSvgElementEntry[] = [];
  const styled = new Set<Element>();
  const tiers: ReadonlyArray<[ReadonlySet<Element> | undefined, TactileDisplayTier, number, string | null, number | undefined, number | undefined]> = [
    [outerSet, 'outer', outerSw, null, outerSw, undefined],
    [innerSet, 'inner', innerSw, '0.65', undefined, Math.max(1.6, outerSw * 0.3)],
    [detailSet, 'detail', detailSw, '0.68', undefined, Math.max(1.2, innerSw * 0.85)],
  ];

  for (const [set, tier, targetSw, op, minSw, maxSw] of tiers) {
    if (!set) continue;
    for (const el of set) {
      if (styled.has(el)) continue;
      styled.add(el);
      el.removeAttribute('data-ft-tactile-hidden');
      el.setAttribute('data-ft-edge-tier', tier);
      el.removeAttribute('display');
      el.removeAttribute('data-ft-lod-hidden');
      const hasDark = !isWhiteOrInvisibleColor(getInheritedSvgAttr(el, 'stroke', svgEl));
      const curSw = Number.parseFloat(getInheritedSvgAttr(el, 'stroke-width', svgEl) ?? '0');
      el.setAttribute('stroke', '#111111');
      if (!hasDark || !Number.isFinite(curSw) || curSw <= 0 || (minSw !== undefined && curSw < minSw) || (maxSw !== undefined && curSw > maxSw)) {
        const fmt = Number(targetSw.toFixed(2)).toString();
        el.setAttribute('stroke-width', fmt);
        if (el.hasAttribute('data-ft-base-sw')) el.setAttribute('data-ft-base-sw', fmt);
      }
      if (op === null) el.removeAttribute('stroke-opacity');
      else el.setAttribute('stroke-opacity', op);
      el.setAttribute('stroke-linecap', 'round');
      el.setAttribute('stroke-linejoin', 'round');
      if (!preserveFills) el.setAttribute('fill', 'none');
      cached.push({ element: el, isDetail: tier === 'detail' });
    }
  }
  if (cached.length > 0) tieredSvgNodeCache.set(svgEl, cached);

  return options.autoFrameViewBox !== false
    ? autoFrameSvgViewBox(svgEl, {
        outerElements: outerSet, innerElements: innerSet, detailElements: detailSet,
        marginRatio: options.frameMarginRatio ?? 0.025, includeVisibleText: preserveText, fallbackBBox: options.fallbackContourBBox,
      })
    : null;
}

export function applyZoomLodToSvg(svgEl: SVGSVGElement, zoomFactor: number): ZoomLodResult {
  const safeZoom = clampTactileZoom(zoomFactor);
  const divisor = safeZoom > 1.001 ? Math.pow(safeZoom, ZOOM_STROKE_EXPONENT) : 1;
  let entries = tieredSvgNodeCache.get(svgEl);
  if (!entries) {
    const nodes = svgEl.querySelectorAll('[data-ft-edge-tier]');
    const built: TieredSvgElementEntry[] = [];
    for (let i = 0; i < nodes.length; i += 1) {
      const el = nodes.item(i);
      if (el) built.push({ element: el, isDetail: el.getAttribute('data-ft-edge-tier') === 'detail' });
    }
    tieredSvgNodeCache.set(svgEl, built);
    entries = built;
  }

  let revealedCount = 0;
  for (const { element: el, isDetail } of entries) {
    if (el.getAttribute('data-ft-tactile-hidden') === 'true') continue;
    if (isDetail) {
      if (el.hasAttribute('display')) el.removeAttribute('display');
      if (el.hasAttribute('data-ft-lod-hidden')) el.removeAttribute('data-ft-lod-hidden');
      revealedCount += 1;
    }
    if (safeZoom <= 1.001) {
      const saved = el.getAttribute('data-ft-lod-base-sw');
      if (saved !== null && el.getAttribute('stroke-width') !== saved) el.setAttribute('stroke-width', saved);
    } else {
      let baseAttr = el.getAttribute('data-ft-lod-base-sw');
      if (!baseAttr) {
        const cur = Number.parseFloat(el.getAttribute('stroke-width') ?? getInheritedSvgAttr(el, 'stroke-width', svgEl) ?? '');
        if (Number.isFinite(cur) && cur > 0) {
          baseAttr = Number(cur.toFixed(2)).toString();
          el.setAttribute('data-ft-lod-base-sw', baseAttr);
        }
      }
      const baseSw = Number.parseFloat(baseAttr ?? '');
      if (Number.isFinite(baseSw) && baseSw > 0) {
        const fmt = Number(Math.max(ZOOM_MIN_SCALED_STROKE_WIDTH, baseSw / divisor).toFixed(2)).toString();
        if (el.getAttribute('stroke-width') !== fmt) el.setAttribute('stroke-width', fmt);
      }
    }
  }
  return { detailVisible: true, revealedCount };
}
