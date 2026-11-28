import {
  compileBrailleCells,
  F13_BRAND_SEED,
  TACTILE_CONSTANTS,
  type AppLocale,
  type BrailleLayoutResult,
  type TactilePlate,
} from '@fingertip/shared';

export interface SwellPaperCompileOptions {
  locale?: AppLocale;
  paperFormat?: 'A4' | 'Letter';
  includeBrailleLegend?: boolean;
}

export interface SwellPaperResult {
  svg: string;
  filename: string;
  brailleDotCount: number;
  layerCount: 3;
  specLine: string;
}

interface PageDimensionsMm {
  readonly widthMm: number;
  readonly heightMm: number;
}

interface ExtractedElement {
  readonly tag: 'path' | 'rect' | 'circle' | 'ellipse' | 'line' | 'polygon' | 'polyline';
  readonly attrs: Map<string, string>;
  readonly effectiveFill: string | undefined;
}

interface PreparedShape {
  readonly elementMm: string;
  readonly isFilled: boolean;
  readonly areaMm2: number;
  readonly isBackground: boolean;
}

const PAPER_SIZES_MM: Record<'A4' | 'Letter', PageDimensionsMm> = {
  A4: { widthMm: 210, heightMm: 297 },
  Letter: { widthMm: 215.9, heightMm: 279.4 },
};

const NON_RENDERED_CONTAINERS = new Set([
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

const SHAPE_TAGS = new Set([
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polygon',
  'polyline',
]);

const ANTI_SCORCH_AREA_THRESHOLD_MM2 = 40;
const HATCH_PATTERN_ID = 'ft-swell-hatch-3mm';

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function fmt(value: number): string {
  return Number(value.toFixed(3)).toString();
}

function sanitizeFilenameSlug(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return cleaned.length > 0 ? cleaned : 'fingertip-plate';
}

function isWhitespaceCode(code: number): boolean {
  return code === 32 || code === 9 || code === 10 || code === 13;
}

function isDigitCode(code: number): boolean {
  return code >= 48 && code <= 57;
}

function isAttrNameStart(code: number): boolean {
  return (
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    code === 95 || // '_'
    code === 58 // ':'
  );
}

function isAttrNameChar(code: number): boolean {
  return (
    isAttrNameStart(code) ||
    isDigitCode(code) ||
    code === 45 || // '-'
    code === 46 // '.'
  );
}

/**
 * Linear O(n) char-code attribute scanner advancing `pos` monotonically
 * to guarantee zero regex backtracking / ReDoS on untrusted or large SVG tags.
 */
function parseAttributes(attrSlice: string): Map<string, string> {
  const attrs = new Map<string, string>();
  const len = attrSlice.length;
  let pos = 0;

  while (pos < len) {
    while (pos < len && isWhitespaceCode(attrSlice.charCodeAt(pos))) {
      pos += 1;
    }
    if (pos >= len) {
      break;
    }

    if (!isAttrNameStart(attrSlice.charCodeAt(pos))) {
      pos += 1;
      continue;
    }

    const nameStart = pos;
    pos += 1;
    while (pos < len && isAttrNameChar(attrSlice.charCodeAt(pos))) {
      pos += 1;
    }
    const nameEnd = pos;

    while (pos < len && isWhitespaceCode(attrSlice.charCodeAt(pos))) {
      pos += 1;
    }
    if (pos >= len || attrSlice.charCodeAt(pos) !== 61 /* '=' */) {
      continue;
    }
    pos += 1;

    while (pos < len && isWhitespaceCode(attrSlice.charCodeAt(pos))) {
      pos += 1;
    }
    if (pos >= len) {
      break;
    }

    const quote = attrSlice.charCodeAt(pos);
    if (quote !== 34 /* '"' */ && quote !== 39 /* "'" */) {
      while (pos < len && !isWhitespaceCode(attrSlice.charCodeAt(pos))) {
        pos += 1;
      }
      continue;
    }

    pos += 1;
    const valStart = pos;
    const valEnd = attrSlice.indexOf(quote === 34 ? '"' : "'", valStart);
    if (valEnd === -1) {
      break;
    }

    const key = attrSlice.slice(nameStart, nameEnd).toLowerCase();
    const val = attrSlice.slice(valStart, valEnd);
    attrs.set(key, val);
    pos = valEnd + 1;
  }

  return attrs;
}

function isTagNameChar(code: number): boolean {
  return (
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    isDigitCode(code) ||
    code === 45 || // '-'
    code === 58 || // ':'
    code === 95 // '_'
  );
}

/**
 * Pure-TS linear-time O(n) XML scanner for sanitized SVGs that runs identically
 * in Node (Vitest) and browsers with zero regex backtracking, skipping
 * non-rendered containers and `display="none"` subtrees while preserving
 * inherited container `fill` attributes (e.g. `<g fill="none">`).
 */
function extractSvgPrimitives(svgMarkup: string): ExtractedElement[] {
  const results: ExtractedElement[] = [];
  const skippedStack: string[] = [];
  const containerFillStack: Array<{ readonly tag: string; readonly fill: string | undefined }> = [];
  const len = svgMarkup.length;
  let pos = 0;

  while (pos < len) {
    const lt = svgMarkup.indexOf('<', pos);
    if (lt === -1) {
      break;
    }

    if (svgMarkup.startsWith('<!--', lt)) {
      const commentEnd = svgMarkup.indexOf('-->', lt + 4);
      if (commentEnd === -1) {
        break;
      }
      pos = commentEnd + 3;
      continue;
    }

    // Find closing '>' outside quoted attribute values.
    let gt = lt + 1;
    let quoteChar = 0;
    while (gt < len) {
      const c = svgMarkup.charCodeAt(gt);
      if (quoteChar !== 0) {
        if (c === quoteChar) {
          quoteChar = 0;
        }
      } else if (c === 34 || c === 39) {
        quoteChar = c;
      } else if (c === 62) {
        break;
      }
      gt += 1;
    }
    if (gt >= len) {
      break;
    }

    pos = gt + 1;
    const inner = svgMarkup.slice(lt + 1, gt).trim();
    if (inner.length === 0 || inner.startsWith('?') || inner.startsWith('!')) {
      continue;
    }

    if (inner.startsWith('/')) {
      const closingTag = inner.slice(1).trim().toLowerCase();
      if (skippedStack.length > 0) {
        if (skippedStack.at(-1) === closingTag) {
          skippedStack.pop();
        }
      } else if (containerFillStack.length > 0) {
        for (let idx = containerFillStack.length - 1; idx >= 0; idx -= 1) {
          if (containerFillStack.at(idx)?.tag === closingTag) {
            containerFillStack.length = idx;
            break;
          }
        }
      }
      continue;
    }

    let nameEnd = 0;
    while (nameEnd < inner.length && isTagNameChar(inner.charCodeAt(nameEnd))) {
      nameEnd += 1;
    }
    const openTag = inner.slice(0, nameEnd).toLowerCase();
    if (openTag.length === 0) {
      continue;
    }

    const selfClosing = inner.endsWith('/');
    const attrSlice = selfClosing
      ? inner.slice(nameEnd, inner.length - 1)
      : inner.slice(nameEnd);
    const attrs = parseAttributes(attrSlice);

    const isHidden =
      NON_RENDERED_CONTAINERS.has(openTag) ||
      attrs.get('display')?.trim().toLowerCase() === 'none' ||
      attrs.get('visibility')?.trim().toLowerCase() === 'hidden' ||
      attrs.get('data-non-rendered') === 'true';

    if (skippedStack.length > 0 || isHidden) {
      if (!selfClosing) {
        skippedStack.push(openTag);
      }
      continue;
    }

    const inheritedFill = containerFillStack.at(-1)?.fill;
    const ownFillRaw = attrs.get('fill');
    const ownFillNorm = ownFillRaw?.trim().toLowerCase();
    const effectiveFill =
      ownFillRaw !== undefined && ownFillNorm !== '' && ownFillNorm !== 'inherit'
        ? ownFillRaw
        : inheritedFill;

    if (!selfClosing) {
      containerFillStack.push({ tag: openTag, fill: effectiveFill });
    }

    if (SHAPE_TAGS.has(openTag)) {
      results.push({
        tag: openTag as ExtractedElement['tag'],
        attrs,
        effectiveFill,
      });
    }
  }

  return results;
}

function parseNumber(raw: string | undefined, fallback = 0): number {
  if (raw === undefined) {
    return fallback;
  }
  const n = Number.parseFloat(raw);
  return Number.isFinite(n) ? n : fallback;
}

function readNextNumber(
  source: string,
  startIndex: number
): { value: number; nextIndex: number } | null {
  const len = source.length;
  let i = startIndex;
  while (i < len && (isWhitespaceCode(source.charCodeAt(i)) || source.charCodeAt(i) === 44)) {
    i += 1;
  }
  if (i >= len) {
    return null;
  }

  const start = i;
  if (source.charCodeAt(i) === 43 || source.charCodeAt(i) === 45) {
    i += 1;
  }

  let hasDigits = false;
  while (i < len && isDigitCode(source.charCodeAt(i))) {
    hasDigits = true;
    i += 1;
  }
  if (i < len && source.charCodeAt(i) === 46) {
    i += 1;
    while (i < len && isDigitCode(source.charCodeAt(i))) {
      hasDigits = true;
      i += 1;
    }
  }
  if (!hasDigits) {
    return null;
  }

  if (i < len && (source.charCodeAt(i) === 101 || source.charCodeAt(i) === 69)) {
    const expMark = i;
    i += 1;
    if (i < len && (source.charCodeAt(i) === 43 || source.charCodeAt(i) === 45)) {
      i += 1;
    }
    let hasExpDigits = false;
    while (i < len && isDigitCode(source.charCodeAt(i))) {
      hasExpDigits = true;
      i += 1;
    }
    if (!hasExpDigits) {
      i = expMark;
    }
  }

  const value = Number.parseFloat(source.slice(start, i));
  if (!Number.isFinite(value)) {
    return null;
  }
  return { value, nextIndex: i };
}

function parsePointPairs(raw: string | undefined): Array<{ x: number; y: number }> {
  if (!raw) {
    return [];
  }
  const nums: number[] = [];
  let idx = 0;
  while (idx < raw.length) {
    const parsed = readNextNumber(raw, idx);
    if (parsed) {
      nums.push(parsed.value);
      idx = parsed.nextIndex;
    } else {
      idx += 1;
    }
  }
  const pts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i + 1 < nums.length; i += 2) {
    const x = nums[i];
    const y = nums[i + 1];
    if (x !== undefined && y !== undefined) {
      pts.push({ x, y });
    }
  }
  return pts;
}

function computePolygonArea(pts: ReadonlyArray<{ x: number; y: number }>): number {
  if (pts.length < 3) {
    return 0;
  }
  let sum = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    if (a && b) {
      sum += a.x * b.y - b.x * a.y;
    }
  }
  return Math.abs(sum) * 0.5;
}

interface PathTransformResult {
  readonly dMm: string;
  readonly bboxAreaMm2: number;
  readonly isClosed: boolean;
}

function readNextFlag(source: string, startIndex: number): { value: number; nextIndex: number } | null {
  let i = startIndex;
  while (i < source.length && (source[i] === ' ' || source[i] === '\t' || source[i] === '\n' || source[i] === '\r' || source[i] === ',')) {
    i += 1;
  }
  const ch = source[i];
  if (ch === '0' || ch === '1') {
    return { value: ch === '1' ? 1 : 0, nextIndex: i + 1 };
  }
  return null;
}

/**
 * Projects an SVG path `d` string into exact page-millimeter coordinates so
 * `6.0 mm` knockouts, `1.0 mm` contours, and `3x3 mm` `userSpaceOnUse` hatch
 * tiles render with zero `patternTransform` and zero transform-scale drift.
 */
function transformPathDataToMm(
  d: string,
  vbX: number,
  vbY: number,
  scale: number,
  tx: number,
  ty: number
): PathTransformResult {
  const mapX = (x: number): number => (x - vbX) * scale + tx;
  const mapY = (y: number): number => (y - vbY) * scale + ty;

  const out: string[] = [];
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let curX = tx;
  let curY = ty;
  let startX = tx;
  let startY = ty;
  let isClosed = false;

  const track = (xMm: number, yMm: number): void => {
    if (xMm < minX) minX = xMm;
    if (xMm > maxX) maxX = xMm;
    if (yMm < minY) minY = yMm;
    if (yMm > maxY) maxY = yMm;
  };

  let idx = 0;
  let activeCmd = '';

  const skipSep = (): void => {
    while (
      idx < d.length &&
      (d[idx] === ' ' || d[idx] === '\t' || d[idx] === '\n' || d[idx] === '\r' || d[idx] === ',')
    ) {
      idx += 1;
    }
  };

  while (idx < d.length) {
    skipSep();
    if (idx >= d.length) {
      break;
    }
    const ch = d[idx] ?? '';
    if (/[a-zA-Z]/.test(ch)) {
      activeCmd = ch;
      idx += 1;
    } else if (!activeCmd) {
      break;
    }

    if (activeCmd === 'Z' || activeCmd === 'z') {
      out.push('Z');
      curX = startX;
      curY = startY;
      isClosed = true;
      activeCmd = '';
      continue;
    }

    const upper = activeCmd.toUpperCase();
    const isRel = activeCmd !== upper;

    if (upper === 'M' || upper === 'L' || upper === 'T') {
      const rx = readNextNumber(d, idx);
      if (!rx) break;
      idx = rx.nextIndex;
      const ry = readNextNumber(d, idx);
      if (!ry) break;
      idx = ry.nextIndex;

      const xMm = isRel ? curX + rx.value * scale : mapX(rx.value);
      const yMm = isRel ? curY + ry.value * scale : mapY(ry.value);
      out.push(`${upper}${fmt(xMm)} ${fmt(yMm)}`);
      curX = xMm;
      curY = yMm;
      track(xMm, yMm);
      if (upper === 'M') {
        startX = xMm;
        startY = yMm;
        // Subsequent coordinate pairs after M/m are implicit L/l per SVG spec.
        activeCmd = isRel ? 'l' : 'L';
      }
      continue;
    }

    if (upper === 'H') {
      const rx = readNextNumber(d, idx);
      if (!rx) break;
      idx = rx.nextIndex;
      const xMm = isRel ? curX + rx.value * scale : mapX(rx.value);
      out.push(`H${fmt(xMm)}`);
      curX = xMm;
      track(curX, curY);
      continue;
    }

    if (upper === 'V') {
      const ry = readNextNumber(d, idx);
      if (!ry) break;
      idx = ry.nextIndex;
      const yMm = isRel ? curY + ry.value * scale : mapY(ry.value);
      out.push(`V${fmt(yMm)}`);
      curY = yMm;
      track(curX, curY);
      continue;
    }

    if (upper === 'C') {
      const nums: number[] = [];
      for (let k = 0; k < 6; k += 1) {
        const next = readNextNumber(d, idx);
        if (!next) break;
        nums.push(next.value);
        idx = next.nextIndex;
      }
      if (nums.length < 6) break;
      const x1 = isRel ? curX + (nums[0] ?? 0) * scale : mapX(nums[0] ?? 0);
      const y1 = isRel ? curY + (nums[1] ?? 0) * scale : mapY(nums[1] ?? 0);
      const x2 = isRel ? curX + (nums[2] ?? 0) * scale : mapX(nums[2] ?? 0);
      const y2 = isRel ? curY + (nums[3] ?? 0) * scale : mapY(nums[3] ?? 0);
      const x = isRel ? curX + (nums[4] ?? 0) * scale : mapX(nums[4] ?? 0);
      const y = isRel ? curY + (nums[5] ?? 0) * scale : mapY(nums[5] ?? 0);
      out.push(`C${fmt(x1)} ${fmt(y1)} ${fmt(x2)} ${fmt(y2)} ${fmt(x)} ${fmt(y)}`);
      track(x1, y1);
      track(x2, y2);
      track(x, y);
      curX = x;
      curY = y;
      continue;
    }

    if (upper === 'S' || upper === 'Q') {
      const nums: number[] = [];
      for (let k = 0; k < 4; k += 1) {
        const next = readNextNumber(d, idx);
        if (!next) break;
        nums.push(next.value);
        idx = next.nextIndex;
      }
      if (nums.length < 4) break;
      const x1 = isRel ? curX + (nums[0] ?? 0) * scale : mapX(nums[0] ?? 0);
      const y1 = isRel ? curY + (nums[1] ?? 0) * scale : mapY(nums[1] ?? 0);
      const x = isRel ? curX + (nums[2] ?? 0) * scale : mapX(nums[2] ?? 0);
      const y = isRel ? curY + (nums[3] ?? 0) * scale : mapY(nums[3] ?? 0);
      out.push(`${upper}${fmt(x1)} ${fmt(y1)} ${fmt(x)} ${fmt(y)}`);
      track(x1, y1);
      track(x, y);
      curX = x;
      curY = y;
      continue;
    }

    if (upper === 'A') {
      const r1 = readNextNumber(d, idx);
      if (!r1) break;
      idx = r1.nextIndex;
      const r2 = readNextNumber(d, idx);
      if (!r2) break;
      idx = r2.nextIndex;
      const rot = readNextNumber(d, idx);
      if (!rot) break;
      idx = rot.nextIndex;
      const largeArc = readNextFlag(d, idx);
      if (!largeArc) break;
      idx = largeArc.nextIndex;
      const sweep = readNextFlag(d, idx);
      if (!sweep) break;
      idx = sweep.nextIndex;
      const rxEnd = readNextNumber(d, idx);
      if (!rxEnd) break;
      idx = rxEnd.nextIndex;
      const ryEnd = readNextNumber(d, idx);
      if (!ryEnd) break;
      idx = ryEnd.nextIndex;

      const x = isRel ? curX + rxEnd.value * scale : mapX(rxEnd.value);
      const y = isRel ? curY + ryEnd.value * scale : mapY(ryEnd.value);
      out.push(
        `A${fmt(Math.abs(r1.value * scale))} ${fmt(Math.abs(r2.value * scale))} ${fmt(rot.value)} ${largeArc.value} ${sweep.value} ${fmt(x)} ${fmt(y)}`
      );
      track(x, y);
      curX = x;
      curY = y;
      continue;
    }

    break;
  }

  const bboxAreaMm2 =
    Number.isFinite(minX) && Number.isFinite(maxX) && Number.isFinite(minY) && Number.isFinite(maxY)
      ? Math.max(0, (maxX - minX) * (maxY - minY))
      : 0;

  return {
    dMm: out.join(' '),
    bboxAreaMm2,
    isClosed,
  };
}

function isFilledAttribute(fillValue: string | undefined, closedByGeometry: boolean): boolean {
  if (fillValue === undefined) {
    return closedByGeometry;
  }
  const norm = fillValue.trim().toLowerCase();
  if (norm === 'none' || norm === 'transparent' || norm === '#ffffff' || norm === '#fff' || norm === 'white') {
    return false;
  }
  return true;
}

function prepareShapesInMm(
  elements: readonly ExtractedElement[],
  vb: { x: number; y: number; width: number; height: number },
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number
): PreparedShape[] {
  const scale = Math.min(boxW / vb.width, boxH / vb.height);
  const drawW = vb.width * scale;
  const drawH = vb.height * scale;
  const tx = boxX + (boxW - drawW) * 0.5;
  const ty = boxY + (boxH - drawH) * 0.5;
  const artAreaMm2 = Math.max(1, drawW * drawH);

  const mapX = (x: number): number => (x - vb.x) * scale + tx;
  const mapY = (y: number): number => (y - vb.y) * scale + ty;

  const shapes: PreparedShape[] = [];

  for (const el of elements) {
    const fillAttr = el.effectiveFill;

    if (el.tag === 'rect') {
      const x = mapX(parseNumber(el.attrs.get('x')));
      const y = mapY(parseNumber(el.attrs.get('y')));
      const w = parseNumber(el.attrs.get('width')) * scale;
      const h = parseNumber(el.attrs.get('height')) * scale;
      if (w <= 0 || h <= 0) continue;
      const areaMm2 = w * h;
      const isBackground = areaMm2 / artAreaMm2 > 0.88;
      shapes.push({
        elementMm: `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}" />`,
        isFilled: isFilledAttribute(fillAttr, true),
        areaMm2,
        isBackground,
      });
      continue;
    }

    if (el.tag === 'circle') {
      const cx = mapX(parseNumber(el.attrs.get('cx')));
      const cy = mapY(parseNumber(el.attrs.get('cy')));
      const r = parseNumber(el.attrs.get('r')) * scale;
      if (r <= 0) continue;
      const areaMm2 = Math.PI * r * r;
      shapes.push({
        elementMm: `<circle cx="${fmt(cx)}" cy="${fmt(cy)}" r="${fmt(r)}" />`,
        isFilled: isFilledAttribute(fillAttr, true),
        areaMm2,
        isBackground: areaMm2 / artAreaMm2 > 0.88,
      });
      continue;
    }

    if (el.tag === 'ellipse') {
      const cx = mapX(parseNumber(el.attrs.get('cx')));
      const cy = mapY(parseNumber(el.attrs.get('cy')));
      const rx = parseNumber(el.attrs.get('rx')) * scale;
      const ry = parseNumber(el.attrs.get('ry')) * scale;
      if (rx <= 0 || ry <= 0) continue;
      const areaMm2 = Math.PI * rx * ry;
      shapes.push({
        elementMm: `<ellipse cx="${fmt(cx)}" cy="${fmt(cy)}" rx="${fmt(rx)}" ry="${fmt(ry)}" />`,
        isFilled: isFilledAttribute(fillAttr, true),
        areaMm2,
        isBackground: areaMm2 / artAreaMm2 > 0.88,
      });
      continue;
    }

    if (el.tag === 'line') {
      const x1 = mapX(parseNumber(el.attrs.get('x1')));
      const y1 = mapY(parseNumber(el.attrs.get('y1')));
      const x2 = mapX(parseNumber(el.attrs.get('x2')));
      const y2 = mapY(parseNumber(el.attrs.get('y2')));
      shapes.push({
        elementMm: `<line x1="${fmt(x1)}" y1="${fmt(y1)}" x2="${fmt(x2)}" y2="${fmt(y2)}" />`,
        isFilled: false,
        areaMm2: 0,
        isBackground: false,
      });
      continue;
    }

    if (el.tag === 'polygon' || el.tag === 'polyline') {
      const rawPts = parsePointPairs(el.attrs.get('points'));
      if (rawPts.length < 2) continue;
      const mapped = rawPts.map((pt) => ({ x: mapX(pt.x), y: mapY(pt.y) }));
      const ptsAttr = mapped.map((pt) => `${fmt(pt.x)},${fmt(pt.y)}`).join(' ');
      const areaMm2 = el.tag === 'polygon' ? computePolygonArea(mapped) : 0;
      shapes.push({
        elementMm: `<${el.tag} points="${ptsAttr}" />`,
        isFilled: el.tag === 'polygon' && isFilledAttribute(fillAttr, true),
        areaMm2,
        isBackground: areaMm2 / artAreaMm2 > 0.88,
      });
      continue;
    }

    if (el.tag === 'path') {
      const rawD = el.attrs.get('d');
      if (!rawD) continue;
      const transformed = transformPathDataToMm(rawD, vb.x, vb.y, scale, tx, ty);
      if (!transformed.dMm) continue;
      const isFilled = isFilledAttribute(fillAttr, transformed.isClosed);
      const isBackground = transformed.bboxAreaMm2 / artAreaMm2 > 0.9;
      shapes.push({
        elementMm: `<path d="${escapeXml(transformed.dMm)}" />`,
        isFilled,
        areaMm2: transformed.bboxAreaMm2,
        isBackground,
      });
    }
  }

  return shapes;
}

function injectAttributesIntoSelfClosingTag(tagMarkup: string, extraAttrs: string): string {
  return tagMarkup.replace(/\s*\/>$/, ` ${extraAttrs} />`);
}

function renderUnitlessBrailleGroup(
  layout: BrailleLayoutResult,
  id: string,
  ariaLabel: string,
  inkHex: string
): string {
  const circles = layout.dots
    .map(
      (dot) =>
        `<circle cx="${fmt(dot.cxMm)}" cy="${fmt(dot.cyMm)}" r="${fmt(dot.rMm)}" fill="${inkHex}" />`
    )
    .join('');
  return `<g data-role="braille" id="${escapeXml(id)}" aria-label="${escapeXml(ariaLabel)}">${circles}</g>`;
}

export function compileSwellPaperSvg(
  plate: TactilePlate,
  options: SwellPaperCompileOptions = {}
): SwellPaperResult {
  const locale: AppLocale = options.locale ?? 'en';
  const paperFormat: 'A4' | 'Letter' = options.paperFormat ?? 'A4';
  const includeBrailleLegend = options.includeBrailleLegend ?? true;

  const page = PAPER_SIZES_MM[paperFormat];
  const marginMm = 15;
  const notchMm = TACTILE_CONSTANTS.SWELL_ORIENTATION_NOTCH_MM; // 12.0 mm
  const knockoutStrokeMm = TACTILE_CONSTANTS.SWELL_KNOCKOUT_STROKE_MM; // 6.0 mm
  const contourStrokeMm = TACTILE_CONSTANTS.MIN_SWELL_STROKE_MM; // 1.0 mm
  const inkBlack = F13_BRAND_SEED.invariants.brailleExportInk; // #000000

  const title =
    locale === 'de' && plate.titleDe && plate.titleDe.trim().length > 0
      ? plate.titleDe.trim()
      : plate.title.trim();

  const brailleDoc = plate.kind === 'braille' ? plate.brailleDocument : undefined;
  const isBrailleDocumentPlate = Boolean(brailleDoc && brailleDoc.fullText.trim().length > 0);
  const effectiveBrailleLocale: AppLocale = brailleDoc?.language ?? locale;

  const usableWidthMm = page.widthMm - marginMm * 2;
  const maxTitleCells = Math.max(
    8,
    Math.floor((usableWidthMm - notchMm - 6) / TACTILE_CONSTANTS.BRAILLE_CELL_PITCH_MM)
  );
  const titleBrailleOptions = {
    originXMm: marginMm,
    originYMm: marginMm,
    maxCellsPerLine: maxTitleCells,
    dotRadiusMm: TACTILE_CONSTANTS.BRAILLE_DOT_PRE_SWELL_RADIUS_MM,
    dotPitchMm: TACTILE_CONSTANTS.BRAILLE_DOT_PITCH_MM,
    cellPitchMm: TACTILE_CONSTANTS.BRAILLE_CELL_PITCH_MM,
    linePitchMm: TACTILE_CONSTANTS.BRAILLE_LINE_PITCH_MM,
    includeCapitalSign: isBrailleDocumentPlate,
    locale: effectiveBrailleLocale,
  };
  const titleBrailleLayout = compileBrailleCells(title, titleBrailleOptions);
  const titleBrailleSvg = renderUnitlessBrailleGroup(
    titleBrailleLayout,
    'braille-title',
    title,
    inkBlack
  );

  // Top-right 12.0 mm tactile orientation notch (right-angle raised marker).
  const notchRightX = page.widthMm - marginMm;
  const notchTopY = marginMm;
  const notchSvg = `<path id="tactile-orientation-notch" d="M${fmt(notchRightX - notchMm)} ${fmt(notchTopY)} L${fmt(notchRightX)} ${fmt(notchTopY)} L${fmt(notchRightX)} ${fmt(notchTopY + notchMm)} Z" fill="${inkBlack}" stroke="${inkBlack}" stroke-width="${fmt(contourStrokeMm)}" stroke-linejoin="miter" />`;

  const specFooterReserveMm = 14;
  const specRuleY = page.heightMm - marginMm - 7;
  const specTextY = page.heightMm - marginMm - 2;

  if (isBrailleDocumentPlate && brailleDoc) {
    const bodyOriginYMm = Math.max(
      marginMm + notchMm + 6,
      marginMm + titleBrailleLayout.heightMm + 10
    );
    const maxBodyCells = Math.max(
      10,
      Math.floor(usableWidthMm / TACTILE_CONSTANTS.BRAILLE_CELL_PITCH_MM)
    );
    const rawBodyLayout = compileBrailleCells(brailleDoc.fullText.trim(), {
      originXMm: marginMm,
      originYMm: bodyOriginYMm,
      maxCellsPerLine: maxBodyCells,
      dotRadiusMm: TACTILE_CONSTANTS.BRAILLE_DOT_PRE_SWELL_RADIUS_MM,
      dotPitchMm: TACTILE_CONSTANTS.BRAILLE_DOT_PITCH_MM,
      cellPitchMm: TACTILE_CONSTANTS.BRAILLE_CELL_PITCH_MM,
      linePitchMm: TACTILE_CONSTANTS.BRAILLE_LINE_PITCH_MM,
      includeCapitalSign: true,
      locale: effectiveBrailleLocale,
    });
    const maxDotBottomMm = specRuleY - 3;
    const boundedDots = rawBodyLayout.dots.filter((dot) => dot.cyMm + dot.rMm <= maxDotBottomMm);
    const boundedBodyLayout: BrailleLayoutResult = {
      ...rawBodyLayout,
      dots: boundedDots,
    };
    const bodyBrailleSvg = renderUnitlessBrailleGroup(
      boundedBodyLayout,
      'braille-body',
      effectiveBrailleLocale === 'de' ? 'Blindenschrift-Text' : 'Braille document text',
      inkBlack
    );
    const brailleDotCount = titleBrailleLayout.dots.length + boundedDots.length;
    const specLine = `${title} · ${paperFormat} · 300 DPI · DIN 32976 Marburg Medium (${effectiveBrailleLocale.toUpperCase()}) · Fingertip Braille`;
    const dividerY = bodyOriginYMm - 4;

    const svg = [
      `<?xml version="1.0" encoding="UTF-8"?>`,
      `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(page.widthMm)}mm" height="${fmt(page.heightMm)}mm" viewBox="0 0 ${fmt(page.widthMm)} ${fmt(page.heightMm)}" role="img" aria-label="${escapeXml(specLine)}">`,
      `  <title>${escapeXml(title)}</title>`,
      `  <defs>`,
      `    <pattern id="${HATCH_PATTERN_ID}" width="3" height="3" patternUnits="userSpaceOnUse">`,
      `      <line x1="0" y1="1.5" x2="1.5" y2="0" stroke="${inkBlack}" stroke-width="0.35" stroke-linecap="square" />`,
      `      <line x1="1.5" y1="3" x2="3" y2="1.5" stroke="${inkBlack}" stroke-width="0.35" stroke-linecap="square" />`,
      `    </pattern>`,
      `  </defs>`,
      `  <rect x="0" y="0" width="${fmt(page.widthMm)}" height="${fmt(page.heightMm)}" fill="#FFFFFF" />`,
      `  <g id="layer-1-fills">`,
      `  </g>`,
      `  <g id="layer-2-knockouts">`,
      `  </g>`,
      `  <g id="layer-3-contours-braille">`,
      `    ${notchSvg}`,
      `    ${titleBrailleSvg}`,
      `    <line x1="${fmt(marginMm)}" y1="${fmt(dividerY)}" x2="${fmt(page.widthMm - marginMm)}" y2="${fmt(dividerY)}" stroke="${inkBlack}" stroke-width="${fmt(contourStrokeMm)}" stroke-linecap="square" />`,
      `    ${bodyBrailleSvg}`,
      `    <line x1="${fmt(marginMm)}" y1="${fmt(specRuleY)}" x2="${fmt(page.widthMm - marginMm)}" y2="${fmt(specRuleY)}" stroke="#8C8C8C" stroke-width="0.25" />`,
      `    <text x="${fmt(marginMm)}" y="${fmt(specTextY)}" fill="#595959" font-family="Inter, Helvetica Neue, Arial, sans-serif" font-size="3.2" font-weight="400">${escapeXml(specLine)}</text>`,
      `  </g>`,
      `</svg>`,
    ].join('\n');

    const filename = `${sanitizeFilenameSlug(plate.slug || plate.title)}-braille-${paperFormat.toLowerCase()}.svg`;

    return {
      svg,
      filename,
      brailleDotCount,
      layerCount: 3,
      specLine,
    };
  }

  // Build optional Braille region legend at bottom above the F13 drafting spec line.
  const legendEntries = includeBrailleLegend
    ? plate.livingAid.regions
        .filter((region) => region.role !== 'non_rendered')
        .slice(0, 6)
        .map((region, idx) => {
          const regionLabel =
            locale === 'de' && region.labelDe && region.labelDe.trim().length > 0
              ? region.labelDe.trim()
              : region.label.trim();
          return `${String(idx + 1)} ${regionLabel}`;
        })
    : [];

  const maxLegendCells = Math.max(
    10,
    Math.floor(usableWidthMm / TACTILE_CONSTANTS.BRAILLE_CELL_PITCH_MM)
  );
  const legendText = legendEntries.join('\n');
  const legendMeasure =
    legendText.length > 0
      ? compileBrailleCells(legendText, { maxCellsPerLine: maxLegendCells, locale: effectiveBrailleLocale })
      : null;

  const legendHeightMm = legendMeasure ? Math.min(68, legendMeasure.heightMm + 6) : 0;
  const artTopMm = Math.max(marginMm + notchMm + 4, marginMm + titleBrailleLayout.heightMm + 8);
  const artBottomMm = page.heightMm - marginMm - specFooterReserveMm - legendHeightMm;
  const artHeightMm = Math.max(60, artBottomMm - artTopMm);

  const legendOriginYMm = artTopMm + artHeightMm + 6;
  const legendBrailleOptions = {
    originXMm: marginMm,
    originYMm: legendOriginYMm,
    maxCellsPerLine: maxLegendCells,
    dotRadiusMm: TACTILE_CONSTANTS.BRAILLE_DOT_PRE_SWELL_RADIUS_MM,
    dotPitchMm: TACTILE_CONSTANTS.BRAILLE_DOT_PITCH_MM,
    cellPitchMm: TACTILE_CONSTANTS.BRAILLE_CELL_PITCH_MM,
    linePitchMm: TACTILE_CONSTANTS.BRAILLE_LINE_PITCH_MM,
    locale: effectiveBrailleLocale,
  };
  const legendBrailleLayout =
    legendText.length > 0 ? compileBrailleCells(legendText, legendBrailleOptions) : null;
  const legendBrailleSvg = legendBrailleLayout
    ? renderUnitlessBrailleGroup(
        legendBrailleLayout,
        'braille-legend',
        locale === 'de' ? 'Braille Legende' : 'Braille legend',
        inkBlack
      )
    : '';

  const brailleDotCount =
    titleBrailleLayout.dots.length + (legendBrailleLayout?.dots.length ?? 0);

  const vb = {
    x: plate.viewBox.x,
    y: plate.viewBox.y,
    width: Math.max(1, plate.viewBox.width),
    height: Math.max(1, plate.viewBox.height),
  };
  const rawElements = extractSvgPrimitives(plate.svg);
  const preparedShapes = prepareShapesInMm(
    rawElements,
    vb,
    marginMm,
    artTopMm,
    usableWidthMm,
    artHeightMm
  );

  // Layer 1: Anti-scorch fills (> 40 mm² uses sparse 3x3 mm 45° hatch with ZERO patternTransform).
  const layer1Parts: string[] = [];
  for (const shape of preparedShapes) {
    if (!shape.isFilled || shape.isBackground) {
      continue;
    }
    const fillPaint =
      shape.areaMm2 > ANTI_SCORCH_AREA_THRESHOLD_MM2 ? `url(#${HATCH_PATTERN_ID})` : inkBlack;
    layer1Parts.push(
      injectAttributesIntoSelfClosingTag(shape.elementMm, `fill="${fillPaint}" stroke="none"`)
    );
  }

  // Layer 2: BANA 6.0 mm #FFFFFF knockouts under every primary contour (2.5 mm thermal gap/side).
  const layer2Parts: string[] = [];
  for (const shape of preparedShapes) {
    if (shape.isBackground) {
      continue;
    }
    layer2Parts.push(
      injectAttributesIntoSelfClosingTag(
        shape.elementMm,
        `fill="none" stroke="#FFFFFF" stroke-width="${fmt(knockoutStrokeMm)}" stroke-linecap="round" stroke-linejoin="round"`
      )
    );
  }

  // Layer 3: 1.0 mm #000000 raised contours + 12.0 mm top-right orientation notch + DIN 32976 Braille.
  const layer3Contours: string[] = [];
  for (const shape of preparedShapes) {
    if (shape.isBackground) {
      continue;
    }
    layer3Contours.push(
      injectAttributesIntoSelfClosingTag(
        shape.elementMm,
        `fill="none" stroke="${inkBlack}" stroke-width="${fmt(contourStrokeMm)}" stroke-linecap="round" stroke-linejoin="round"`
      )
    );
  }

  const specLine = `${title} · ${paperFormat} · 300 DPI · DIN 32976 Marburg Medium · F13 Espresso`;

  const svg = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(page.widthMm)}mm" height="${fmt(page.heightMm)}mm" viewBox="0 0 ${fmt(page.widthMm)} ${fmt(page.heightMm)}" role="img" aria-label="${escapeXml(specLine)}">`,
    `  <title>${escapeXml(title)}</title>`,
    `  <defs>`,
    `    <pattern id="${HATCH_PATTERN_ID}" width="3" height="3" patternUnits="userSpaceOnUse">`,
    `      <line x1="0" y1="1.5" x2="1.5" y2="0" stroke="${inkBlack}" stroke-width="0.35" stroke-linecap="square" />`,
    `      <line x1="1.5" y1="3" x2="3" y2="1.5" stroke="${inkBlack}" stroke-width="0.35" stroke-linecap="square" />`,
    `    </pattern>`,
    `  </defs>`,
    `  <rect x="0" y="0" width="${fmt(page.widthMm)}" height="${fmt(page.heightMm)}" fill="#FFFFFF" />`,
    `  <g id="layer-1-fills">`,
    ...layer1Parts.map((part) => `    ${part}`),
    `  </g>`,
    `  <g id="layer-2-knockouts">`,
    ...layer2Parts.map((part) => `    ${part}`),
    `  </g>`,
    `  <g id="layer-3-contours-braille">`,
    `    ${notchSvg}`,
    ...layer3Contours.map((part) => `    ${part}`),
    `    ${titleBrailleSvg}`,
    ...(legendBrailleSvg ? [`    ${legendBrailleSvg}`] : []),
    `    <line x1="${fmt(marginMm)}" y1="${fmt(specRuleY)}" x2="${fmt(page.widthMm - marginMm)}" y2="${fmt(specRuleY)}" stroke="#8C8C8C" stroke-width="0.25" />`,
    `    <text x="${fmt(marginMm)}" y="${fmt(specTextY)}" fill="#595959" font-family="Inter, Helvetica Neue, Arial, sans-serif" font-size="3.2" font-weight="400">${escapeXml(specLine)}</text>`,
    `  </g>`,
    `</svg>`,
  ].join('\n');

  const filename = `${sanitizeFilenameSlug(plate.slug || plate.title)}-swell-${paperFormat.toLowerCase()}.svg`;

  return {
    svg,
    filename,
    brailleDotCount,
    layerCount: 3,
    specLine,
  };
}

export function downloadSwellPaperSvg(
  plate: TactilePlate,
  options?: SwellPaperCompileOptions
): SwellPaperResult {
  const result = compileSwellPaperSvg(plate, options);

  if (typeof document !== 'undefined' && typeof URL !== 'undefined') {
    const blob = new Blob([result.svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = result.filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }

  return result;
}
