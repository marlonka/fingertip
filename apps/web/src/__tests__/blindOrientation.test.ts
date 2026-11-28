import { describe, expect, it } from 'vitest';
import type {
  AppLocale,
  LivingAidSpec,
  SemanticRegion,
  SvgViewBox,
  TactilePlate,
} from '@fingertip/shared';
import {
  computeClockBearing,
  detectBezelEdge,
  formatAroundMeCallout,
  formatRegionSpokenText,
  localizeClockBearing,
  type FrameEdge,
} from '../engine/orientationAids';
import { sortRegionsPerceptually } from '../engine/svgSemanticizer';

const VIEW_BOX: SvgViewBox = { x: 0, y: 0, width: 800, height: 800 };

function makeRegion(
  id: string,
  label: string,
  x: number,
  y: number,
  options: {
    labelDe?: string;
    role?: SemanticRegion['role'];
    clockBearing?: string;
    neighborHint?: string;
    hazardLevel?: SemanticRegion['hazardLevel'];
  } = {}
): SemanticRegion {
  return {
    id,
    label,
    ...(options.labelDe !== undefined ? { labelDe: options.labelDe } : {}),
    description: `${label}.`,
    role: options.role ?? 'region',
    material: 'organic',
    bbox: { minX: x - 20, minY: y - 20, maxX: x + 20, maxY: y + 20 },
    centroid: { x, y },
    pathIds: [`path_${id}`],
    ...(options.clockBearing !== undefined ? { clockBearing: options.clockBearing } : {}),
    ...(options.neighborHint !== undefined ? { neighborHint: options.neighborHint } : {}),
    ...(options.hazardLevel !== undefined ? { hazardLevel: options.hazardLevel } : {}),
  };
}

function makePlate(
  mode: LivingAidSpec['mode'],
  regions: readonly SemanticRegion[],
  language: 'en' | 'de' = 'en'
): TactilePlate {
  return {
    id: `plate-${mode}`,
    slug: `plate-${mode}`,
    title: 'Test plate',
    prompt: 'Test tactile plate',
    kind: 'diagram',
    category: 'stem',
    language,
    svg: '<svg viewBox="0 0 800 800"></svg>',
    viewBox: VIEW_BOX,
    photoUrl: null,
    livingAid: {
      mode,
      flowPaths: [],
      strings: [],
      chartLut: [],
      comparisonMarkers: [],
      regions: [...regions],
      overviewSummary: 'Test overview.',
    },
    citations: [],
    isPublic: true,
    isSeeded: true,
    generationMs: 0,
    createdAt: '2026-11-28T00:00:00Z',
  };
}

describe('computeClockBearing', () => {
  const origin = { x: 400, y: 400 };
  const radius = 200;

  it.each<{
    angleDeg: number;
    expectedHour: number;
    expectedEn: string;
    expectedDe: string;
  }>([
    { angleDeg: 0, expectedHour: 12, expectedEn: "12 o'clock", expectedDe: '12 Uhr' },
    { angleDeg: 360, expectedHour: 12, expectedEn: "12 o'clock", expectedDe: '12 Uhr' },
    { angleDeg: 14.9, expectedHour: 12, expectedEn: "12 o'clock", expectedDe: '12 Uhr' },
    { angleDeg: 15, expectedHour: 1, expectedEn: "1 o'clock", expectedDe: '1 Uhr' },
    { angleDeg: 90, expectedHour: 3, expectedEn: "3 o'clock", expectedDe: '3 Uhr' },
    { angleDeg: 180, expectedHour: 6, expectedEn: "6 o'clock", expectedDe: '6 Uhr' },
    { angleDeg: 270, expectedHour: 9, expectedEn: "9 o'clock", expectedDe: '9 Uhr' },
    { angleDeg: 344.9, expectedHour: 11, expectedEn: "11 o'clock", expectedDe: '11 Uhr' },
    { angleDeg: 345, expectedHour: 12, expectedEn: "12 o'clock", expectedDe: '12 Uhr' },
  ])(
    'maps $angleDeg deg clockwise from top to $expectedEn ($expectedDe)',
    ({ angleDeg, expectedHour, expectedEn, expectedDe }) => {
      const rad = (angleDeg * Math.PI) / 180;
      const target = {
        x: origin.x + radius * Math.sin(rad),
        y: origin.y - radius * Math.cos(rad),
      };
      const bearing = computeClockBearing(origin, target, VIEW_BOX);

      expect(bearing.hour).toBe(expectedHour);
      expect(bearing.labelEn).toBe(expectedEn);
      expect(bearing.labelDe).toBe(expectedDe);
      expect(bearing.distanceSvg).toBeCloseTo(radius, 5);
      expect(bearing.distanceNorm).toBeCloseTo(radius / Math.hypot(800, 800), 5);
    }
  );

  it('clamps distanceNorm to 1 when target lies beyond the viewBox diagonal', () => {
    const bearing = computeClockBearing(origin, { x: 400, y: -2000 }, VIEW_BOX);
    expect(bearing.hour).toBe(12);
    expect(bearing.distanceNorm).toBe(1);
  });
});

describe('detectBezelEdge', () => {
  const stageRect = { left: 100, top: 50, right: 500, bottom: 450, width: 400, height: 400 };

  it.each<{
    label: string;
    clientX: number;
    clientY: number;
    expected: FrameEdge | null;
  }>([
    { label: 'left bezel boundary', clientX: 136, clientY: 250, expected: 'left' },
    { label: 'right bezel boundary', clientX: 464, clientY: 250, expected: 'right' },
    { label: 'top bezel boundary', clientX: 300, clientY: 68, expected: 'top' },
    { label: 'bottom bezel boundary', clientX: 300, clientY: 432, expected: 'bottom' },
    { label: 'just inside top-left interior', clientX: 137, clientY: 69, expected: null },
    { label: 'just inside bottom-right interior', clientX: 463, clientY: 431, expected: null },
    { label: 'center interior', clientX: 300, clientY: 250, expected: null },
  ])('returns $expected for $label', ({ clientX, clientY, expected }) => {
    expect(detectBezelEdge(clientX, clientY, stageRect)).toBe(expected);
  });

  it('scales gutter proportionally on compact surfaces so interior touch remains reachable', () => {
    const compactRect = { left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100 };
    expect(detectBezelEdge(14, 50, compactRect)).toBe('left');
    expect(detectBezelEdge(20, 50, compactRect)).toBeNull();
    expect(detectBezelEdge(50, 10, compactRect)).toBe('top');
    expect(detectBezelEdge(50, 15, compactRect)).toBeNull();
  });
});

describe('localizeClockBearing', () => {
  it.each<{
    input: string | undefined;
    locale: AppLocale;
    expected: string | undefined;
  }>([
    { input: '11 o clock', locale: 'en', expected: "11 o'clock" },
    { input: "11 o'clock", locale: 'en', expected: "11 o'clock" },
    { input: '11 o-clock', locale: 'en', expected: "11 o'clock" },
    { input: '11 Uhr', locale: 'en', expected: "11 o'clock" },
    { input: 'center', locale: 'en', expected: 'center' },
    { input: 'Mitte', locale: 'en', expected: 'center' },
    { input: "11 o'clock", locale: 'de', expected: '11 Uhr' },
    { input: '11 o clock', locale: 'de', expected: '11 Uhr' },
    { input: 'center', locale: 'de', expected: 'Mitte' },
    { input: 'centre', locale: 'de', expected: 'Mitte' },
    { input: '2 o clock of aorta', locale: 'en', expected: "2 o'clock of aorta" },
    { input: '2 o clock von Aorta', locale: 'de', expected: '2 Uhr von Aorta' },
    { input: undefined, locale: 'en', expected: undefined },
    { input: '   ', locale: 'de', expected: undefined },
  ])('normalizes $input for $locale to $expected', ({ input, locale, expected }) => {
    expect(localizeClockBearing(input, locale)).toBe(expected);
  });
});

describe('formatRegionSpokenText', () => {
  it.each<{
    label: string;
    desc: string;
    locale: AppLocale;
    bearingCue?: string;
    expected: string;
  }>([
    {
      label: 'Aorta',
      desc: 'Aorta. Main arch leaves the left ventricle.',
      locale: 'en',
      bearingCue: '11 o clock',
      expected: "Aorta. 11 o'clock. Main arch leaves the left ventricle.",
    },
    {
      label: 'Aorta',
      desc: 'aorta: Upper arch curving left',
      locale: 'en',
      bearingCue: "11 o'clock",
      expected: "Aorta. 11 o'clock. Upper arch curving left.",
    },
    {
      label: 'Aorta',
      desc: 'Aorta — Hauptschlagader oben links!',
      locale: 'de',
      bearingCue: "11 o'clock",
      expected: 'Aorta. 11 Uhr. Hauptschlagader oben links.',
    },
    {
      label: 'Septum!',
      desc: 'Septum',
      locale: 'en',
      bearingCue: 'center',
      expected: 'Septum. center.',
    },
    {
      label: 'Aortic valve',
      desc: 'Aortic arch leads upward.',
      locale: 'en',
      expected: 'Aortic valve. Aortic arch leads upward.',
    },
  ])(
    'formats "$label" ($locale) without label stutter or exclamation marks',
    ({ label, desc, locale, bearingCue, expected }) => {
      expect(formatRegionSpokenText(label, desc, locale, bearingCue)).toBe(expected);
    }
  );
});

describe('sortRegionsPerceptually', () => {
  it('orders regions deterministically top-to-bottom and left-to-right while dropping non_rendered items', () => {
    const regions: readonly SemanticRegion[] = [
      makeRegion('bottom-right', 'Bottom right', 620, 680),
      makeRegion('hidden-helper', 'Hidden helper', 100, 100, { role: 'non_rendered' }),
      makeRegion('top-right', 'Top right', 620, 90),
      makeRegion('bottom-left', 'Bottom left', 180, 660),
      makeRegion('top-left', 'Top left', 180, 110),
      makeRegion('mid-center', 'Mid center', 400, 360),
    ];

    // Unranked cardiac regions fall back to row-band reading sweep (top-to-bottom, left-to-right).
    const plate = makePlate('cardiac', regions);
    const forward = sortRegionsPerceptually(plate, regions, 'en').map((r) => r.id);
    const reversed = sortRegionsPerceptually(plate, [...regions].reverse(), 'en').map((r) => r.id);

    expect(forward).toEqual(['top-left', 'top-right', 'mid-center', 'bottom-left', 'bottom-right']);
    expect(reversed).toEqual(forward);

    // Chart mode sorts strictly left-to-right; strings mode sorts strictly top-to-bottom.
    expect(sortRegionsPerceptually(makePlate('chart', regions), regions, 'en').map((r) => r.id)).toEqual([
      'top-left',
      'bottom-left',
      'mid-center',
      'top-right',
      'bottom-right',
    ]);
    expect(sortRegionsPerceptually(makePlate('strings', regions), regions, 'en').map((r) => r.id)).toEqual([
      'top-right',
      'top-left',
      'mid-center',
      'bottom-left',
      'bottom-right',
    ]);
  });

  it('applies cardiac flow order, prioritizes hazards, and enriches localized bearings', () => {
    const cardiacRegions: readonly SemanticRegion[] = [
      makeRegion('aorta', 'Aorta', 400, 140, { labelDe: 'Aorta' }),
      makeRegion('left-ventricle', 'Left ventricle', 500, 560, { labelDe: 'Linke Kammer' }),
      makeRegion('vena-cava', 'Vena cava', 240, 220, { labelDe: 'Hohlvene' }),
      makeRegion('right-atrium', 'Right atrium', 260, 400, { labelDe: 'Rechter Vorhof' }),
    ];
    const sortedCardiacDe = sortRegionsPerceptually(
      makePlate('cardiac', cardiacRegions, 'de'),
      cardiacRegions,
      'de'
    );
    expect(sortedCardiacDe.map((r) => r.id)).toEqual([
      'vena-cava',
      'right-atrium',
      'left-ventricle',
      'aorta',
    ]);
    expect(sortedCardiacDe[3]?.clockBearing).toBe('12 Uhr');
    expect(sortedCardiacDe[3]?.neighborHint).toContain('von');

    const hazardRegions: readonly SemanticRegion[] = [
      makeRegion('safe-north', 'Safe north', 400, 150),
      makeRegion('hot-stove', 'Hot burner', 400, 620, { role: 'hazard_hot', hazardLevel: 'hot' }),
      makeRegion('broken-nan', 'Broken', Number.NaN, 300),
    ];
    const sortedHazards = sortRegionsPerceptually(
      makePlate('hazard_scene', hazardRegions),
      hazardRegions,
      'en'
    );
    expect(sortedHazards.map((r) => r.id)).toEqual(['hot-stove', 'safe-north', 'broken-nan']);
    expect(sortedHazards[0]?.clockBearing).toBe("6 o'clock");
    expect(sortedHazards[1]?.clockBearing).toBe("12 o'clock");
  });
});

describe('formatAroundMeCallout (VoiceVista spatial orientation)', () => {
  const heartRegions: readonly SemanticRegion[] = [
    makeRegion('left-ventricle', 'Left ventricle', 500, 540, { labelDe: 'Linke Kammer' }),
    makeRegion('aortic-valve', 'Aortic valve', 440, 440, { labelDe: 'Aortenklappe' }), // ~11 o'clock, dist ~116.6
    makeRegion('septum', 'Septum', 380, 540, { labelDe: 'Herzscheidewand' }), // 9 o'clock, dist 120
    makeRegion('left-atrium', 'Left atrium', 500, 380, { labelDe: 'Linker Vorhof' }), // 12 o'clock, dist 160
    makeRegion('aorta', 'Aorta', 320, 180, { labelDe: 'Aorta' }), // farther 4th region
    makeRegion('right-atrium', 'Right atrium', 220, 340, { labelDe: 'Rechter Vorhof' }), // farthest 5th region
  ];

  it('excludes activeRegion and speaks exact EN clock bearings for the 3 nearest neighbors', () => {
    const active = heartRegions[0]!;
    const callout = formatAroundMeCallout(
      heartRegions,
      active,
      active.centroid,
      VIEW_BOX,
      'en'
    );

    expect(callout).toBe(
      "On Left ventricle. 11 o'clock: Aortic valve. 9 o'clock: Septum. 12 o'clock: Left atrium."
    );
  });

  it('formats German bearings with Uhr, Auf prefix, and labelDe fallback', () => {
    const regionsWithFallback: readonly SemanticRegion[] = [
      makeRegion('left-ventricle', 'Left ventricle', 500, 540, { labelDe: 'Linke Kammer' }),
      makeRegion('aortic-valve', 'Aortic valve', 440, 440, { labelDe: 'Aortenklappe' }),
      makeRegion('septum', 'Septum', 380, 540, { labelDe: 'Herzscheidewand' }),
      makeRegion('left-atrium', 'Left atrium', 500, 380), // intentionally omits labelDe to test fallback
    ];

    const callout = formatAroundMeCallout(
      regionsWithFallback,
      regionsWithFallback[0]!,
      regionsWithFallback[0]!.centroid,
      VIEW_BOX,
      'de'
    );

    expect(callout).toBe(
      'Auf Linke Kammer. 11 Uhr: Aortenklappe. 9 Uhr: Herzscheidewand. 12 Uhr: Left atrium.'
    );
  });

  it.each<{ locale: AppLocale; expected: string }>([
    {
      locale: 'en',
      expected: "Open canvas. 11 o'clock: Aorta. 2 o'clock: Pulmonary artery. 9 o'clock: Right atrium.",
    },
    {
      locale: 'de',
      expected: 'Freie Fläche. 11 Uhr: Aorta. 2 Uhr: Lungenarterie. 9 Uhr: Rechter Vorhof.',
    },
  ])('formats open-canvas callout cleanly without an active region ($locale)', ({
    locale,
    expected,
  }) => {
    const openCanvasRegions: readonly SemanticRegion[] = [
      makeRegion('pulmonary-artery', 'Pulmonary artery', 530, 325, { labelDe: 'Lungenarterie' }), // ~2 o'clock, dist ~150
      makeRegion('right-atrium', 'Right atrium', 200, 400, { labelDe: 'Rechter Vorhof' }), // 9 o'clock, dist 200
      makeRegion('aorta', 'Aorta', 340, 296, { labelDe: 'Aorta' }), // ~11 o'clock, dist ~120
      makeRegion('far-apex', 'Apex', 400, 760, { labelDe: 'Herzspitze' }), // 6 o'clock, dist 360 (excluded by top-3 cap)
    ];

    const callout = formatAroundMeCallout(
      openCanvasRegions,
      null,
      { x: 400, y: 400 },
      VIEW_BOX,
      locale
    );

    expect(callout).toBe(expected);
  });

  it('sorts strictly by ascending Euclidean distance and deduplicates repeated region IDs', () => {
    const regions: readonly SemanticRegion[] = [
      makeRegion('far-south', 'South', 400, 750), // dist 350
      makeRegion('east', 'East', 560, 400), // dist 160 (3rd)
      makeRegion('north', 'North', 400, 300), // dist 100 (1st)
      makeRegion('north', 'North duplicate', 400, 250), // duplicate id should not occupy a second slot
      makeRegion('west', 'West', 270, 400), // dist 130 (2nd)
      makeRegion('south-east', 'South-East', 550, 550), // dist ~212 (4th)
    ];

    const callout = formatAroundMeCallout(regions, null, { x: 400, y: 400 }, VIEW_BOX, 'en');

    expect(callout).toBe(
      "Open canvas. 12 o'clock: North. 9 o'clock: West. 3 o'clock: East."
    );
  });

  it('skips non-finite centroids and non_rendered regions and falls back safely on non-finite fromPoint', () => {
    const regions: readonly SemanticRegion[] = [
      makeRegion('broken-nan', 'Broken NaN', Number.NaN, 200),
      makeRegion('broken-inf', 'Broken Inf', 400, Number.POSITIVE_INFINITY),
      makeRegion('hidden', 'Hidden helper', 405, 400, { role: 'non_rendered' }),
      makeRegion('north-valid', 'North gate', 400, 200),
      makeRegion('east-valid', 'East plaza', 650, 400),
    ];

    const callout = formatAroundMeCallout(
      regions,
      null,
      { x: Number.NaN, y: Number.NEGATIVE_INFINITY },
      VIEW_BOX,
      'en'
    );

    expect(callout).toBe("Open canvas. 12 o'clock: North gate. 3 o'clock: East plaza.");
  });

  it.each<{ locale: AppLocale; expected: string }>([
    { locale: 'en', expected: 'No named regions mapped on this plate.' },
    { locale: 'de', expected: 'Keine benannten Bereiche auf diesem Tastblatt.' },
  ])('returns clean empty-plate guidance when regions are empty or unmappable ($locale)', ({
    locale,
    expected,
  }) => {
    expect(formatAroundMeCallout([], null, { x: 400, y: 400 }, VIEW_BOX, locale)).toBe(expected);
    expect(
      formatAroundMeCallout(
        [makeRegion('invalid', 'Invalid', Number.NaN, Number.NaN)],
        null,
        { x: 400, y: 400 },
        VIEW_BOX,
        locale
      )
    ).toBe(expected);
  });

  it('handles a single active region with no neighbors and strips trailing punctuation or exclamations', () => {
    const soleRegion = makeRegion('sole', 'Aortic arch!.', 400, 200, { labelDe: 'Aortenbogen!' });

    expect(
      formatAroundMeCallout([soleRegion], soleRegion, soleRegion.centroid, VIEW_BOX, 'en')
    ).toBe('On Aortic arch.');
    expect(
      formatAroundMeCallout([soleRegion], soleRegion, soleRegion.centroid, VIEW_BOX, 'de')
    ).toBe('Auf Aortenbogen.');
  });
});
