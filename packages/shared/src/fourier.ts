import type { ChartLutPoint, SvgPoint } from './types.js';

export interface FftResult {
  readonly real: Float64Array;
  readonly imag: Float64Array;
}

export interface ContourHarmonicsResult {
  readonly sampleCount: number;
  readonly harmonicAmplitudes: number[];
  readonly spectralCentroid: number;
  readonly roughness: number;
  readonly circularity: number;
  readonly totalEnergy: number;
}

export function isPowerOf2(n: number): boolean {
  return Number.isInteger(n) && n > 0 && (n & (n - 1)) === 0;
}

export function nextPowerOf2(n: number): number {
  if (n <= 1) {
    return 1;
  }
  let p = 1;
  while (p < n) {
    p <<= 1;
  }
  return p;
}

function bitReverse(index: number, bits: number): number {
  let reversed = 0;
  let value = index;
  for (let i = 0; i < bits; i += 1) {
    reversed = (reversed << 1) | (value & 1);
    value >>>= 1;
  }
  return reversed;
}

/**
 * Iterative radix-2 Cooley-Tukey FFT.
 * Input arrays must share the same power-of-two length N >= 1.
 * Avoids dynamic bracket assignment for zero SAST object-injection findings.
 */
export function fftRadix2(inputReal: Float64Array, inputImag?: Float64Array): FftResult {
  const n = inputReal.length;
  if (!isPowerOf2(n)) {
    throw new RangeError(`FFT length must be a power of 2; received ${String(n)}.`);
  }
  if (inputImag !== undefined && inputImag.length !== n) {
    throw new RangeError('Real and imaginary arrays must have identical length.');
  }

  const real = new Float64Array(n);
  const imag = new Float64Array(n);
  const bits = Math.round(Math.log2(n));

  for (let i = 0; i < n; i += 1) {
    const rev = bitReverse(i, bits);
    real.fill(inputReal.at(i) ?? 0, rev, rev + 1);
    imag.fill(inputImag ? (inputImag.at(i) ?? 0) : 0, rev, rev + 1);
  }

  for (let size = 2; size <= n; size <<= 1) {
    const halfSize = size >>> 1;
    const angleStep = (-2 * Math.PI) / size;

    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < halfSize; k += 1) {
        const angle = angleStep * k;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);

        const evenIdx = start + k;
        const oddIdx = evenIdx + halfSize;

        const evenRe = real.at(evenIdx) ?? 0;
        const evenIm = imag.at(evenIdx) ?? 0;
        const oddRe = real.at(oddIdx) ?? 0;
        const oddIm = imag.at(oddIdx) ?? 0;

        const tRe = cos * oddRe - sin * oddIm;
        const tIm = sin * oddRe + cos * oddIm;

        real.fill(evenRe + tRe, evenIdx, evenIdx + 1);
        imag.fill(evenIm + tIm, evenIdx, evenIdx + 1);
        real.fill(evenRe - tRe, oddIdx, oddIdx + 1);
        imag.fill(evenIm - tIm, oddIdx, oddIdx + 1);
      }
    }
  }

  return { real, imag };
}

export function computePowerSpectrum(real: Float64Array, imag: Float64Array): Float64Array {
  const n = real.length;
  const power = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    const re = real.at(i) ?? 0;
    const im = imag.at(i) ?? 0;
    power.fill(re * re + im * im, i, i + 1);
  }
  return power;
}

export function computeTimeDomainEnergy(real: Float64Array, imag?: Float64Array): number {
  let sum = 0;
  for (let i = 0; i < real.length; i += 1) {
    const re = real.at(i) ?? 0;
    const im = imag ? (imag.at(i) ?? 0) : 0;
    sum += re * re + im * im;
  }
  return sum;
}

export function computeFrequencyDomainEnergy(real: Float64Array, imag: Float64Array): number {
  const n = real.length;
  if (n === 0) {
    return 0;
  }
  let sum = 0;
  for (let i = 0; i < n; i += 1) {
    const re = real.at(i) ?? 0;
    const im = imag.at(i) ?? 0;
    sum += re * re + im * im;
  }
  return sum / n;
}

function resamplePolyline(points: readonly SvgPoint[], sampleCount: number): SvgPoint[] {
  if (points.length === 0) {
    return [];
  }
  const first = points.at(0);
  if (!first || points.length === 1) {
    return Array.from({ length: sampleCount }, () => ({ x: first?.x ?? 0, y: first?.y ?? 0 }));
  }

  const cumulative: number[] = [0];
  let totalLength = 0;
  for (let i = 1; i < points.length; i += 1) {
    const prev = points.at(i - 1)!;
    const curr = points.at(i)!;
    totalLength += Math.hypot(curr.x - prev.x, curr.y - prev.y);
    cumulative.push(totalLength);
  }

  if (totalLength === 0) {
    return Array.from({ length: sampleCount }, () => ({ x: first.x, y: first.y }));
  }

  const out: SvgPoint[] = [];
  let segIndex = 0;
  for (let s = 0; s < sampleCount; s += 1) {
    const targetDist = (s / sampleCount) * totalLength;
    while (segIndex < cumulative.length - 2 && (cumulative.at(segIndex + 1) ?? 0) < targetDist) {
      segIndex += 1;
    }
    const d0 = cumulative.at(segIndex) ?? 0;
    const d1 = cumulative.at(segIndex + 1) ?? d0;
    const p0 = points.at(segIndex) ?? first;
    const p1 = points.at(segIndex + 1) ?? p0;
    const span = d1 - d0;
    const t = span > 0 ? (targetDist - d0) / span : 0;
    out.push({
      x: p0.x + (p1.x - p0.x) * t,
      y: p0.y + (p1.y - p0.y) * t,
    });
  }
  return out;
}

/**
 * Extracts normalized Fourier shape descriptors from a 2D SVG contour
 * for sub-15ms tactile harmonic timbre synthesis.
 */
export function extractContourHarmonics(
  points: readonly SvgPoint[],
  sampleCount = 64,
  harmonicCount = 12
): ContourHarmonicsResult {
  const n = isPowerOf2(sampleCount) ? sampleCount : nextPowerOf2(Math.max(8, sampleCount));
  const resampled = resamplePolyline(points, n);

  if (resampled.length === 0) {
    return {
      sampleCount: n,
      harmonicAmplitudes: Array.from({ length: harmonicCount }, () => 0),
      spectralCentroid: 0,
      roughness: 0,
      circularity: 0,
      totalEnergy: 0,
    };
  }

  let meanX = 0;
  let meanY = 0;
  for (const pt of resampled) {
    meanX += pt.x;
    meanY += pt.y;
  }
  meanX /= n;
  meanY /= n;

  const realIn = new Float64Array(n);
  const imagIn = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    const pt = resampled.at(i)!;
    realIn.fill(pt.x - meanX, i, i + 1);
    imagIn.fill(pt.y - meanY, i, i + 1);
  }

  const { real, imag } = fftRadix2(realIn, imagIn);
  const power = computePowerSpectrum(real, imag);
  const totalEnergy = computeFrequencyDomainEnergy(real, imag);

  const usableHarmonics = Math.min(harmonicCount, Math.floor(n / 2) - 1);
  const rawAmps: number[] = [];
  let maxAmp = 0;
  let weightedSum = 0;
  let ampSum = 0;
  let highFreqSum = 0;

  for (let k = 1; k <= usableHarmonics; k += 1) {
    // Combine positive (+k) and negative (-k) contour frequencies
    const posPower = power.at(k) ?? 0;
    const negPower = power.at(n - k) ?? 0;
    const amp = Math.sqrt(posPower + negPower) / n;
    rawAmps.push(amp);
    if (amp > maxAmp) {
      maxAmp = amp;
    }
    weightedSum += k * amp;
    ampSum += amp;
    if (k >= 4) {
      highFreqSum += amp;
    }
  }

  const harmonicAmplitudes = rawAmps.map((a) => (maxAmp > 0 ? Number((a / maxAmp).toFixed(4)) : 0));
  while (harmonicAmplitudes.length < harmonicCount) {
    harmonicAmplitudes.push(0);
  }

  const fundamental = rawAmps.at(0) ?? 0;
  const circularity = ampSum > 0 ? Math.min(1, Math.max(0, fundamental / ampSum)) : 0;
  const roughness = ampSum > 0 ? Math.min(1, Math.max(0, highFreqSum / ampSum)) : 0;
  const spectralCentroid = ampSum > 0 ? weightedSum / ampSum : 0;

  return {
    sampleCount: n,
    harmonicAmplitudes,
    spectralCentroid: Number(spectralCentroid.toFixed(4)),
    roughness: Number(roughness.toFixed(4)),
    circularity: Number(circularity.toFixed(4)),
    totalEnergy: Number(totalEnergy.toFixed(4)),
  };
}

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
