import { describe, expect, it } from 'vitest';
import type { AppLocale, SemanticRegion, SvgViewBox } from '@fingertip/shared';
import { formatAroundMeCallout } from '../engine/orientationAids';

const VIEW_BOX: SvgViewBox = { x: 0, y: 0, width: 800, height: 800 };

function makeRegion(
  id: string,
  label: string,
  x: number,
  y: number,
  options: {
    labelDe?: string;
    role?: SemanticRegion['role'];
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
  };
}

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
    expect(callout).not.toContain('Aorta.');
    expect(callout).not.toContain('!');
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
    expect(callout).not.toContain('NaN');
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
