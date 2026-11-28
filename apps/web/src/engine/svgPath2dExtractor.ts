import type { SemanticRegion } from '@fingertip/shared';
import {
  buildPathIdToRegionMap,
  isSvgElementNonRendered,
  resolveSvgElementRegionId,
} from './svgDomUtils';

export interface SvgPath2dPrimitive {
  readonly path: Path2D;
  readonly regionId: string | null;
  readonly anchors: Array<{ x: number; y: number }>;
  readonly isClosed: boolean;
}

export interface ExtractSvgPath2dOptions {
  readonly maxPrimitives?: number;
  readonly maxAnchorsPerPrimitive?: number;
}

const GEOMETRY_SELECTOR = 'path, line, rect, circle, ellipse, polygon, polyline';
const CLOSED_PATH_END_REGEX = /[zZ]\s*$/;

function extractLinearNumbers(raw: string, maxNumbers = 128): number[] {
  const out: number[] = [];
  const len = Math.min(raw.length, 4_096);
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

function parseNumberPairs(raw: string): Array<{ x: number; y: number }> {
  const values = extractLinearNumbers(raw);
  const pts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i + 1 < values.length; i += 2) {
    const x = values[i];
    const y = values[i + 1];
    if (x !== undefined && y !== undefined) {
      pts.push({ x, y });
    }
  }
  return pts;
}

function sampleAnchors(
  pts: ReadonlyArray<{ x: number; y: number }>,
  maxAnchors: number
): Array<{ x: number; y: number }> {
  if (pts.length <= maxAnchors) {
    return [...pts];
  }
  const step = Math.max(1, Math.floor(pts.length / maxAnchors));
  const sampled: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < pts.length && sampled.length < maxAnchors; i += step) {
    const pt = pts[i];
    if (pt) {
      sampled.push(pt);
    }
  }
  return sampled;
}

/**
 * Extracts renderable `Path2D` primitives, Bezier anchor samples, and resolved semantic
 * `region.id` mappings from sanitized SVG markup for 2D canvas stages and Wonder Reel export.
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
  const pathIdToRegionMap = buildPathIdToRegionMap(regions);

  try {
    const doc = new DOMParser().parseFromString(svgMarkup, 'image/svg+xml');
    const root = doc.documentElement;
    if (doc.querySelector('parsererror') || !root || root.localName.toLowerCase() !== 'svg') {
      return result;
    }

    const nodes = root.querySelectorAll(GEOMETRY_SELECTOR);
    const limit = Math.min(nodes.length, maxPrimitives);

    for (let i = 0; i < limit; i += 1) {
      const node = nodes.item(i);
      if (!node || isSvgElementNonRendered(node, root)) {
        continue;
      }

      const tag = node.localName.toLowerCase();
      const regionId = resolveSvgElementRegionId(node, pathIdToRegionMap, root);

      if (tag === 'path') {
        const d = node.getAttribute('d');
        if (!d || d.trim().length < 2) {
          continue;
        }
        try {
          const path = new Path2D(d);
          const pts = parseNumberPairs(d);
          result.push({
            path,
            regionId,
            anchors: sampleAnchors(pts, maxAnchors),
            isClosed: CLOSED_PATH_END_REGEX.test(d.trim()),
          });
        } catch {
          // Ignore malformed path strings.
        }
      } else if (tag === 'line') {
        const x1 = Number(node.getAttribute('x1') ?? '0');
        const y1 = Number(node.getAttribute('y1') ?? '0');
        const x2 = Number(node.getAttribute('x2') ?? '0');
        const y2 = Number(node.getAttribute('y2') ?? '0');
        if ([x1, y1, x2, y2].every(Number.isFinite)) {
          const path = new Path2D();
          path.moveTo(x1, y1);
          path.lineTo(x2, y2);
          result.push({
            path,
            regionId,
            anchors: [
              { x: x1, y: y1 },
              { x: x2, y: y2 },
            ],
            isClosed: false,
          });
        }
      } else if (tag === 'rect') {
        const x = Number(node.getAttribute('x') ?? '0');
        const y = Number(node.getAttribute('y') ?? '0');
        const w = Number(node.getAttribute('width') ?? '0');
        const h = Number(node.getAttribute('height') ?? '0');
        if ([x, y, w, h].every(Number.isFinite) && w > 0 && h > 0) {
          const path = new Path2D();
          path.rect(x, y, w, h);
          result.push({
            path,
            regionId,
            anchors: [
              { x, y },
              { x: x + w, y },
              { x: x + w, y: y + h },
              { x, y: y + h },
            ],
            isClosed: true,
          });
        }
      } else if (tag === 'circle') {
        const cx = Number(node.getAttribute('cx') ?? '0');
        const cy = Number(node.getAttribute('cy') ?? '0');
        const r = Number(node.getAttribute('r') ?? '0');
        if ([cx, cy, r].every(Number.isFinite) && r > 0) {
          const path = new Path2D();
          path.arc(cx, cy, r, 0, Math.PI * 2);
          result.push({
            path,
            regionId,
            anchors: [
              { x: cx + r, y: cy },
              { x: cx, y: cy - r },
              { x: cx - r, y: cy },
              { x: cx, y: cy + r },
            ],
            isClosed: true,
          });
        }
      } else if (tag === 'ellipse') {
        const cx = Number(node.getAttribute('cx') ?? '0');
        const cy = Number(node.getAttribute('cy') ?? '0');
        const rx = Number(node.getAttribute('rx') ?? '0');
        const ry = Number(node.getAttribute('ry') ?? '0');
        if ([cx, cy, rx, ry].every(Number.isFinite) && rx > 0 && ry > 0) {
          const path = new Path2D();
          path.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
          result.push({
            path,
            regionId,
            anchors: [
              { x: cx + rx, y: cy },
              { x: cx, y: cy - ry },
              { x: cx - rx, y: cy },
              { x: cx, y: cy + ry },
            ],
            isClosed: true,
          });
        }
      } else if (tag === 'polygon' || tag === 'polyline') {
        const pts = parseNumberPairs(node.getAttribute('points') ?? '');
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
          result.push({
            path,
            regionId,
            anchors: pts.slice(0, maxAnchors),
            isClosed: tag === 'polygon',
          });
        }
      }
    }
  } catch {
    return result;
  }

  return result;
}
