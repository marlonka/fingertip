import type { ChartLutPoint } from './types.js';

/** Binary-searches an x-sorted ChartLutPoint table to return interpolated y at x. */
export function sampleChartLutY(lut: readonly ChartLutPoint[], x: number): number | null {
  if (lut.length === 0) return null;
  const first = lut.at(0)!;
  const last = lut.at(lut.length - 1)!;
  if (x <= first.x) return first.y;
  if (x >= last.x) return last.y;
  let lo = 0;
  let hi = lut.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >>> 1;
    if ((lut.at(mid)?.x ?? first.x) <= x) lo = mid;
    else hi = mid;
  }
  const p0 = lut.at(lo) ?? first;
  const p1 = lut.at(hi) ?? last;
  const dx = p1.x - p0.x;
  return dx <= 0 ? p0.y : p0.y + ((p1.y - p0.y) * (x - p0.x)) / dx;
}
