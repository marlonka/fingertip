import type { ChartLutPoint, SvgPoint } from './types.js';

/**
 * Builds an x-sorted lookup table (default 256 buckets) for deterministic
 * fingertip-x -> pitch continuous line-chart sonification.
 */
export function buildSortedChartLut(
  points: readonly SvgPoint[],
  buckets = 256
): ChartLutPoint[] {
  if (points.length === 0) {
    return [];
  }
  const sorted = [...points].sort((a, b) => a.x - b.x);
  const first = sorted.at(0)!;
  const last = sorted.at(sorted.length - 1)!;
  const minX = first.x;
  const maxX = last.x;

  if (maxX <= minX || buckets <= 1) {
    return [{ x: first.x, y: first.y }];
  }

  const lut: ChartLutPoint[] = [];
  let cursor = 0;

  for (let i = 0; i < buckets; i += 1) {
    const x = minX + ((maxX - minX) * i) / (buckets - 1);
    while (cursor < sorted.length - 2 && (sorted.at(cursor + 1)?.x ?? maxX) < x) {
      cursor += 1;
    }
    const p0 = sorted.at(cursor) ?? first;
    const p1 = sorted.at(cursor + 1) ?? last;
    const dx = p1.x - p0.x;
    const t = dx > 0 ? Math.min(1, Math.max(0, (x - p0.x) / dx)) : 0;
    const y = p0.y + (p1.y - p0.y) * t;
    lut.push({ x: Number(x.toFixed(3)), y: Number(y.toFixed(3)) });
  }

  return lut;
}

/**
 * Binary-searches an x-sorted ChartLutPoint table to return interpolated y at x.
 */
export function sampleChartLutY(lut: readonly ChartLutPoint[], x: number): number | null {
  if (lut.length === 0) {
    return null;
  }
  const first = lut.at(0)!;
  const last = lut.at(lut.length - 1)!;
  if (x <= first.x) {
    return first.y;
  }
  if (x >= last.x) {
    return last.y;
  }

  let lo = 0;
  let hi = lut.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >>> 1;
    const midX = lut.at(mid)?.x ?? first.x;
    if (midX <= x) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const p0 = lut.at(lo) ?? first;
  const p1 = lut.at(hi) ?? last;
  const dx = p1.x - p0.x;
  if (dx <= 0) {
    return p0.y;
  }
  const t = (x - p0.x) / dx;
  return p0.y + (p1.y - p0.y) * t;
}
