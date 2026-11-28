import { describe, expect, it } from 'vitest';
import {
  buildSortedChartLut,
  compileBrailleCells,
  computeFrequencyDomainEnergy,
  computePowerSpectrum,
  computeTimeDomainEnergy,
  extractContourHarmonics,
  fftRadix2,
  maskToUnicodeBraille,
  renderBrailleSvgGroup,
  sampleChartLutY,
  type SvgPoint,
} from '../src/index.js';

describe('DIN 32976 / ISO 17351 Marburg-Medium Braille compiler', () => {
  it('computes calibrated physical millimeter dot, cell, and line pitch coordinates', () => {
    // 'g' = dots 1-2-4-5 (col 0/1, row 0/1), 'l' = dots 1-2-3 (col 0, row 0/1/2), line 2 'a' = dot 1
    const originXMm = 10;
    const originYMm = 20;
    const layout = compileBrailleCells('gl\na', { originXMm, originYMm });

    expect(layout.dotRadiusMm).toBe(0.6);
    expect(layout.dotPitchMm).toBe(2.5);
    expect(layout.cellPitchMm).toBe(6.0);
    expect(layout.linePitchMm).toBe(10.0);
    expect(layout.inkHex).toBe('#000000');
    expect(layout.lineCount).toBe(2);

    // Cell 0 ('g'): dots 1, 2, 4, 5
    const gDot1 = layout.dots.at(0);
    const gDot2 = layout.dots.at(1);
    const gDot4 = layout.dots.at(2);
    const gDot5 = layout.dots.at(3);
    // Cell 1 ('l'): dots 1, 2, 3
    const lDot1 = layout.dots.at(4);
    const lDot3 = layout.dots.at(6);
    // Line 1, Cell 0 ('a'): dot 1
    const aDot1 = layout.dots.at(7);

    expect(gDot1).toEqual({ cxMm: 10.6, cyMm: 20.6, rMm: 0.6 });
    expect(gDot2).toEqual({ cxMm: 10.6, cyMm: 23.1, rMm: 0.6 }); // +2.5 mm vertical dot pitch
    expect(gDot4).toEqual({ cxMm: 13.1, cyMm: 20.6, rMm: 0.6 }); // +2.5 mm horizontal dot pitch
    expect(gDot5).toEqual({ cxMm: 13.1, cyMm: 23.1, rMm: 0.6 });
    expect(lDot1).toEqual({ cxMm: 16.6, cyMm: 20.6, rMm: 0.6 }); // +6.0 mm cell pitch
    expect(lDot3).toEqual({ cxMm: 16.6, cyMm: 25.6, rMm: 0.6 }); // +5.0 mm row 2
    expect(aDot1).toEqual({ cxMm: 10.6, cyMm: 30.6, rMm: 0.6 }); // +10.0 mm line pitch

    // Bounding dimensions: 2 cols -> 6.0 + 2.5 + 1.2 = 9.7 mm; 2 lines -> 10.0 + 5.0 + 1.2 = 16.2 mm
    expect(layout.widthMm).toBe(9.7);
    expect(layout.heightMm).toBe(16.2);
  });

  it.each([
    { char: 'ä', expectedMask: 0b011100, expectedUnicode: '⠜' },
    { char: 'ö', expectedMask: 0b101010, expectedUnicode: '⠪' },
    { char: 'ü', expectedMask: 0b110011, expectedUnicode: '⠳' },
    { char: 'ß', expectedMask: 0b101110, expectedUnicode: '⠮' },
    { char: 'a', expectedMask: 0b000001, expectedUnicode: '⠁' },
    { char: 'z', expectedMask: 0b110101, expectedUnicode: '⠵' },
  ])('encodes EN/DE character "$char" to DIN 32976 mask and Unicode Braille', ({
    char,
    expectedMask,
    expectedUnicode,
  }) => {
    const layout = compileBrailleCells(char);
    const cell = layout.cells.at(0);
    expect(layout.cells).toHaveLength(1);
    expect(cell?.mask).toBe(expectedMask);
    expect(cell?.unicode).toBe(expectedUnicode);
    expect(maskToUnicodeBraille(expectedMask)).toBe(expectedUnicode);
  });

  it('manages number-sign and capital-sign state transitions across spaces and letters', () => {
    const numeric = compileBrailleCells('12 a3');
    // Expected masks: [#] [1] [2] [space] [a] [#] [3]
    const masks = numeric.cells.map((cell) => cell.mask);
    expect(masks).toEqual([
      0b111100, // number sign
      0b000001, // 1
      0b000011, // 2 (reuses active number mode)
      0b000000, // space resets number mode
      0b000001, // a
      0b111100, // number sign re-emitted after letter
      0b001001, // 3
    ]);

    const cased = compileBrailleCells('Äß', { includeCapitalSign: true });
    // Uppercase 'Ä' gets dot-6 capital sign; 'ß' must never emit a capital sign.
    expect(cased.cells.map((cell) => cell.mask)).toEqual([0b100000, 0b011100, 0b101110]);
  });

  it('wraps lines strictly at maxCellsPerLine and normalizes CRLF breaks', () => {
    const wrapped = compileBrailleCells('abcdefg', { maxCellsPerLine: 3 });
    expect(wrapped.lineCount).toBe(3);
    expect(wrapped.cells.every((cell) => cell.colIndex < 3)).toBe(true);
    expect(wrapped.cells.at(3)?.lineIndex).toBe(1);
    expect(wrapped.cells.at(3)?.colIndex).toBe(0);
    expect(wrapped.cells.at(6)?.lineIndex).toBe(2);

    const crlf = compileBrailleCells('ab\r\ncd');
    const lf = compileBrailleCells('ab\ncd');
    expect(crlf.cells).toEqual(lf.cells);
    expect(crlf.dots).toEqual(lf.dots);
  });

  it('escapes XML attributes in renderBrailleSvgGroup and locks carbon-black circle dots', () => {
    const svgGroup = renderBrailleSvgGroup('herz', {
      id: 'b" onclick="alert(1)',
      ariaLabel: '<script>&"Herz"</script>',
    });
    const expectedDots = compileBrailleCells('herz').dots.length;
    const circleMatches = svgGroup.match(/<circle\b[^>]*\/>/g) ?? [];

    expect(circleMatches).toHaveLength(expectedDots);
    expect(svgGroup).toContain('id="b&quot; onclick=&quot;alert(1)"');
    expect(svgGroup).toContain('aria-label="&lt;script&gt;&amp;&quot;Herz&quot;&lt;/script&gt;"');
    expect(svgGroup).not.toContain('<script>');
    expect(svgGroup).not.toContain('style=');
    expect(circleMatches.every((tag) => tag.includes('r="0.6mm"') && tag.includes('fill="#000000"'))).toBe(
      true
    );
  });
});

describe('Radix-2 FFT, contour harmonic descriptors, and chart LUT DSP', () => {
  it('preserves Parseval energy invariance and rejects invalid FFT lengths', () => {
    const n = 256;
    const real = new Float64Array(n);
    const imag = new Float64Array(n);

    for (let i = 0; i < n; i += 1) {
      const t = (2 * Math.PI * i) / n;
      real.fill(1.25 + 2.0 * Math.cos(3 * t) - 0.7 * Math.sin(11 * t), i, i + 1);
      imag.fill(0.5 * Math.sin(5 * t) + 0.3 * Math.cos(19 * t), i, i + 1);
    }

    const timeEnergy = computeTimeDomainEnergy(real, imag);
    const spectrum = fftRadix2(real, imag);
    const freqEnergy = computeFrequencyDomainEnergy(spectrum.real, spectrum.imag);

    expect(Math.abs(timeEnergy - freqEnergy) / timeEnergy).toBeLessThan(1e-10);
    expect(() => fftRadix2(new Float64Array(12))).toThrow(RangeError);
    expect(() => fftRadix2(new Float64Array(8), new Float64Array(4))).toThrow(RangeError);
  });

  it('concentrates a pure sinusoid into its exact symmetric frequency bins', () => {
    const n = 128;
    const targetBin = 7;
    const signal = new Float64Array(n);
    for (let i = 0; i < n; i += 1) {
      signal.fill(Math.cos((2 * Math.PI * targetBin * i) / n), i, i + 1);
    }

    const { real, imag } = fftRadix2(signal);
    const power = computePowerSpectrum(real, imag);

    const posPower = power.at(targetBin) ?? 0;
    const negPower = power.at(n - targetBin) ?? 0;
    let totalPower = 0;
    let maxLeakage = 0;

    for (let k = 0; k < n; k += 1) {
      const binPower = power.at(k) ?? 0;
      totalPower += binPower;
      if (k !== targetBin && k !== n - targetBin && binPower > maxLeakage) {
        maxLeakage = binPower;
      }
    }

    expect(posPower).toBeCloseTo((n / 2) ** 2, 6);
    expect(negPower).toBeCloseTo((n / 2) ** 2, 6);
    expect((posPower + negPower) / totalPower).toBeGreaterThan(0.999999);
    expect(maxLeakage).toBeLessThan(1e-10);
  });

  it('distinguishes smooth circles from jagged polygons within the 15 ms tactile budget', () => {
    const circlePts: SvgPoint[] = [];
    for (let i = 0; i <= 128; i += 1) {
      const theta = (2 * Math.PI * i) / 128;
      circlePts.push({ x: 500 + Math.cos(theta) * 200, y: 500 + Math.sin(theta) * 200 });
    }

    const starPts: SvgPoint[] = [];
    const starSpikes = 6;
    for (let i = 0; i <= starSpikes * 2; i += 1) {
      const theta = (Math.PI * i) / starSpikes;
      const radius = i % 2 === 0 ? 220 : 75;
      starPts.push({ x: 500 + Math.cos(theta) * radius, y: 500 + Math.sin(theta) * radius });
    }

    const squarePts: SvgPoint[] = [
      { x: 100, y: 100 },
      { x: 400, y: 100 },
      { x: 400, y: 400 },
      { x: 100, y: 400 },
      { x: 100, y: 100 },
    ];

    // Warm up JIT before measuring the 15 ms tactile budget
    extractContourHarmonics(circlePts, 64, 12);

    const startMs = performance.now();
    const circle = extractContourHarmonics(circlePts, 64, 12);
    const star = extractContourHarmonics(starPts, 64, 12);
    const square = extractContourHarmonics(squarePts, 64, 12);
    const elapsedMs = performance.now() - startMs;

    expect(circle.circularity).toBeGreaterThan(0.9);
    expect(circle.roughness).toBeLessThan(0.05);
    expect(star.roughness).toBeGreaterThan(circle.roughness + 0.15);
    expect(star.circularity).toBeLessThan(circle.circularity - 0.15);
    expect(square.roughness).toBeGreaterThan(circle.roughness);
    expect(square.circularity).toBeLessThan(circle.circularity);
    expect(elapsedMs).toBeLessThan(15);
  });

  it('sorts unsorted chart points into a monotonic LUT with exact interpolation and clamping', () => {
    const unsorted: SvgPoint[] = [
      { x: 100, y: 300 },
      { x: 0, y: 100 },
      { x: 50, y: 200 },
    ];

    const lut = buildSortedChartLut(unsorted, 256);
    expect(lut).toHaveLength(256);

    for (let i = 1; i < lut.length; i += 1) {
      const prev = lut.at(i - 1);
      const curr = lut.at(i);
      expect(curr?.x).toBeGreaterThanOrEqual(prev?.x ?? Number.NEGATIVE_INFINITY);
    }

    expect(sampleChartLutY(lut, 0)).toBeCloseTo(100, 3);
    expect(sampleChartLutY(lut, 25)).toBeCloseTo(150, 1);
    expect(sampleChartLutY(lut, 75)).toBeCloseTo(250, 1);
    expect(sampleChartLutY(lut, 100)).toBeCloseTo(300, 3);
    // Boundary clamping outside [minX, maxX]
    expect(sampleChartLutY(lut, -50)).toBeCloseTo(100, 3);
    expect(sampleChartLutY(lut, 500)).toBeCloseTo(300, 3);
    expect(sampleChartLutY([], 25)).toBeNull();
  });
});
