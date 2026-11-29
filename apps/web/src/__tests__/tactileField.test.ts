import { describe, expect, it } from 'vitest';
import {
  buildBraillePlateRegions,
  compileBrailleCells,
  renderMacroBraillePlateSvg,
  type TactilePlate,
} from '@fingertip/shared';
import { HapticScheduler } from '../engine/hapticScheduler';
import type {
  EdgeTickOptions,
  TactileHapticsPluginInterface,
} from '../engine/nativeHapticsTypes';
import { sortRegionsPerceptually } from '../engine/orientationAids';
import { SvgSemanticizer } from '../engine/svgSemanticizer';
import { buildTactileField } from '../engine/tactileField';

const PLATE_MODULES = import.meta.glob<{ default: TactilePlate }>(
  '../../public/plates/{brandenburg-gate,human-heart,acoustic-guitar}.json',
  { eager: true }
);

function loadPlate(slug: 'brandenburg-gate' | 'human-heart' | 'acoustic-guitar'): TactilePlate {
  for (const [key, mod] of Object.entries(PLATE_MODULES)) {
    if (key.endsWith(`/${slug}.json`)) {
      return mod.default;
    }
  }
  throw new Error(`Missing test fixture plate: ${slug}`);
}

const brandenburgGate = loadPlate('brandenburg-gate');
const humanHeart = loadPlate('human-heart');
const acousticGuitar = loadPlate('acoustic-guitar');

function makeZeroIdLiveEspressoPlate(): TactilePlate {
  return {
    id: 'plate-live-espresso-unmatched',
    slug: 'live-espresso-unmatched',
    title: 'Live Espresso diagram without DOM IDs',
    prompt: 'simple diagram without ids',
    kind: 'diagram',
    category: 'stem',
    language: 'en',
    svg: [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400">',
      '  <rect x="0" y="0" width="400" height="400" fill="#FFFFFF" />',
      '  <path d="M 120 120 C 120 50 280 50 280 120 L 280 160 L 120 160 Z" fill="#F5F5F5" stroke="#000000" stroke-width="3" />',
      '  <rect x="110" y="180" width="180" height="140" fill="#EFF0ED" stroke="#000000" stroke-width="3" />',
      '  <line x1="200" y1="180" x2="200" y2="320" stroke="#000000" stroke-width="1" />',
      '  <line x1="20" y1="100" x2="115" y2="100" stroke="#000000" stroke-width="0.75" />',
      '  <text x="14" y="96" font-size="12" fill="#000000">Top arch</text>',
      '</svg>',
    ].join(''),
    viewBox: { x: 0, y: 0, width: 400, height: 400 },
    photoUrl: null,
    livingAid: {
      mode: 'static',
      flowPaths: [],
      strings: [],
      chartLut: [],
      comparisonMarkers: [],
      regions: [
        {
          id: 'top_arch',
          label: 'Top arch',
          description: 'Upper curved arch.',
          role: 'flow',
          material: 'organic',
          bbox: { minX: 115, minY: 45, maxX: 285, maxY: 165 },
          centroid: { x: 200, y: 110 },
          pathIds: ['unmatched_arch_1', 'unmatched_arch_2'],
        },
        {
          id: 'left_chamber',
          label: 'Left chamber',
          description: 'Lower left chamber.',
          role: 'region',
          material: 'organic',
          bbox: { minX: 108, minY: 178, maxX: 202, maxY: 324 },
          centroid: { x: 155, y: 250 },
          pathIds: ['unmatched_left_1'],
        },
        {
          id: 'right_chamber',
          label: 'Right chamber',
          description: 'Lower right chamber.',
          role: 'region',
          material: 'organic',
          bbox: { minX: 198, minY: 178, maxX: 292, maxY: 324 },
          centroid: { x: 245, y: 250 },
          pathIds: ['unmatched_right_1'],
        },
      ],
      overviewSummary: 'Unmatched Espresso test plate.',
    },
    citations: [],
    isPublic: true,
    isSeeded: false,
    generationMs: 0,
    createdAt: '2026-11-28T00:00:00Z',
  };
}

describe('TactileField + SvgSemanticizer true-ink geometry', () => {
  it('Brandenburg Gate sweep at y=390 resolves 6 distinct raised columns separated by 5 silent gaps with a wider center gap', () => {
    const sem = new SvgSemanticizer();
    sem.build(null, brandenburgGate, 'en');

    const edgeRailSvg = 7;
    const columnRuns: Array<{
      startX: number;
      endX: number;
      sawRidge: boolean;
      sawMajorWall: boolean;
      regionIds: Set<string>;
    }> = [];
    const gapRuns: Array<{ startX: number; endX: number; silentNoneCount: number }> = [];

    let inColumn = false;
    let activeCol: (typeof columnRuns)[number] | null = null;
    let activeGap: (typeof gapRuns)[number] | null = null;

    // Sweep strictly across the 6-column colonnade span (x=162..638 at y=390)
    for (let x = 162; x <= 638; x += 2) {
      const hit = sem.hitTest({ x, y: 390 }, edgeRailSvg);
      if (hit.insideDrawing) {
        if (!inColumn) {
          if (activeGap && columnRuns.length > 0) {
            gapRuns.push(activeGap);
            activeGap = null;
          }
          inColumn = true;
          activeCol = {
            startX: x,
            endX: x,
            sawRidge: hit.ridgeZone === 'ridge',
            sawMajorWall: hit.isMajorWall,
            regionIds: new Set(hit.region ? [hit.region.id] : []),
          };
        } else if (activeCol) {
          activeCol.endX = x;
          if (hit.ridgeZone === 'ridge') activeCol.sawRidge = true;
          if (hit.isMajorWall) activeCol.sawMajorWall = true;
          if (hit.region) activeCol.regionIds.add(hit.region.id);
        }
      } else {
        if (inColumn && activeCol) {
          columnRuns.push(activeCol);
          activeCol = null;
          inColumn = false;
          activeGap = {
            startX: x,
            endX: x,
            silentNoneCount: hit.ridgeZone === 'none' && hit.region === null ? 1 : 0,
          };
        } else if (activeGap) {
          activeGap.endX = x;
          if (hit.ridgeZone === 'none' && hit.region === null && hit.ridgeProximity === 0) {
            activeGap.silentNoneCount += 1;
          }
        }
      }
    }
    if (activeCol) {
      columnRuns.push(activeCol);
    }

    expect(columnRuns).toHaveLength(6);
    for (const col of columnRuns) {
      expect(col.sawRidge).toBe(true);
      expect(col.sawMajorWall).toBe(true);
      expect(col.regionIds.has('doric-columns')).toBe(true);
    }

    expect(gapRuns).toHaveLength(5);
    const gapWidths = gapRuns.map((g) => g.endX - g.startX);
    for (const gap of gapRuns) {
      expect(gap.silentNoneCount).toBeGreaterThanOrEqual(4);
    }
    // Center passage (gap index 2, between columns 3 and 4) must be distinctly wider than outer passages
    const centerGapWidth = gapWidths.at(2)!;
    const outerGapWidths = [gapWidths.at(0)!, gapWidths.at(1)!, gapWidths.at(3)!, gapWidths.at(4)!];
    for (const outerWidth of outerGapWidths) {
      expect(centerGapWidth).toBeGreaterThan(outerWidth + 8);
    }

    // Center of each passage must be completely silent blank paper
    for (const gapCenterX of [232, 312, 400, 488, 568]) {
      const gapHit = sem.hitTest({ x: gapCenterX, y: 390 }, edgeRailSvg);
      expect(gapHit.insideDrawing).toBe(false);
      expect(gapHit.ridgeZone).toBe('none');
      expect(gapHit.ridgeProximity).toBe(0);
      expect(gapHit.region).toBeNull();
      expect(gapHit.onEdge).toBe(false);
    }

    // Full-canvas white background <rect> must be ignored so empty sky corners stay completely silent
    for (const skyPt of [
      { x: 60, y: 40 },
      { x: 740, y: 40 },
      { x: 100, y: 120 },
    ]) {
      const skyHit = sem.hitTest(skyPt, edgeRailSvg);
      expect(skyHit.insideDrawing).toBe(false);
      expect(skyHit.ridgeZone).toBe('none');
      expect(skyHit.region).toBeNull();
      expect(skyHit.onEdge).toBe(false);
      expect(skyHit.onOuterEdge).toBe(false);
    }
  });

  it('Real Espresso Human Heart (8 regions) & Acoustic Guitar silhouettes resolve all distinct regions, 2-tier outer vs inner walls, and silent corners', () => {
    const heartSem = new SvgSemanticizer();
    heartSem.build(null, humanHeart, 'en');
    const edgeRailSvg = 7;

    // Verify real Espresso heart viewBox (-189 -332 387 561) & 8 anatomical regions
    expect(humanHeart.viewBox).toEqual({ x: -189, y: -332, width: 387, height: 561 });
    expect(humanHeart.livingAid.regions).toHaveLength(8);

    // Blank corners outside the real Espresso heart silhouette must stay dead silent
    for (const corner of [
      { x: -181, y: -324 },
      { x: 190, y: -324 },
      { x: -181, y: 221 },
      { x: 190, y: 221 },
    ]) {
      const hit = heartSem.hitTest(corner, edgeRailSvg);
      expect(hit.insideDrawing).toBe(false);
      expect(hit.region).toBeNull();
      expect(hit.ridgeZone).toBe('none');
      expect(hit.ridgeProximity).toBe(0);
      expect(hit.onEdge).toBe(false);
    }

    // Heavy 7.5px outer heart silhouette stroke hits major wall; 3.4px inner dividers hit gentle non-major ridges
    const outerApexHit = heartSem.hitTest({ x: 60, y: 215 }, edgeRailSvg);
    expect(outerApexHit.insideDrawing).toBe(true);
    expect(outerApexHit.ridgeZone).toBe('ridge');
    expect(outerApexHit.isMajorWall).toBe(true);
    expect(outerApexHit.onOuterEdge).toBe(true);
    expect(outerApexHit.region?.id).toBe('outer_heart_silhouette');

    const innerUpperDividerHit = heartSem.hitTest({ x: -32, y: -96 }, edgeRailSvg);
    expect(innerUpperDividerHit.insideDrawing).toBe(true);
    expect(innerUpperDividerHit.ridgeZone).toBe('ridge');
    expect(innerUpperDividerHit.isMajorWall).toBe(false);
    expect(innerUpperDividerHit.onOuterEdge).toBe(false);

    const innerSeptumHit = heartSem.hitTest({ x: 52, y: -12 }, edgeRailSvg);
    expect(innerSeptumHit.insideDrawing).toBe(true);
    expect(innerSeptumHit.ridgeZone).toBe('ridge');
    expect(innerSeptumHit.isMajorWall).toBe(false);
    expect(innerSeptumHit.onOuterEdge).toBe(false);

    // All 8 anatomical heart regions (outer wall, 3 vessels, 4 chambers) resolve distinctly
    const heartExpected: ReadonlyArray<readonly [number, number, string]> = [
      [60, 215, 'outer_heart_silhouette'],
      [2, -318, 'aorta_arch'],
      [180, -172, 'pulmonary_artery'],
      [-124, -110, 'vena_cava'],
      [-95, -42, 'right_atrium'],
      [112, -42, 'left_atrium'],
      [-42, 98, 'right_ventricle'],
      [96, 108, 'left_ventricle'],
    ];
    for (const [x, y, expectedId] of heartExpected) {
      const hit = heartSem.hitTest({ x, y }, edgeRailSvg);
      expect(hit.insideDrawing).toBe(true);
      expect(hit.region?.id).toBe(expectedId);
    }

    // Acoustic Guitar: shared outer_silhouette + open inner lines resolve all distinct parts & blank margins beside neck
    const guitarSem = new SvgSemanticizer();
    guitarSem.build(null, acousticGuitar, 'en');

    const blankBesideNeck = guitarSem.hitTest({ x: 60, y: 180 }, edgeRailSvg);
    expect(blankBesideNeck.insideDrawing).toBe(false);
    expect(blankBesideNeck.region).toBeNull();
    expect(blankBesideNeck.ridgeZone).toBe('none');

    const guitarExpected: ReadonlyArray<readonly [number, number, string]> = [
      [180, 64, 'headstock'],
      [180, 180, 'neck'],
      [180, 342, 'sound_hole'],
      [180, 472, 'bridge'],
      [100, 460, 'resonant_body'],
    ];
    for (const [x, y, expectedId] of guitarExpected) {
      const hit = guitarSem.hitTest({ x, y }, edgeRailSvg);
      expect(hit.insideDrawing).toBe(true);
      expect(hit.region?.id).toBe(expectedId);
    }
  });

  it('synthetic 0-ID live Espresso SVG keeps blank corners silent while resolving real strokes, 2-tier walls, and distinct regions', () => {
    const livePlate = makeZeroIdLiveEspressoPlate();
    const sem = new SvgSemanticizer();
    sem.build(null, livePlate, 'en');

    const edgeRailSvg = 6;

    // Blank corners outside the drawn shapes stay silent even though no DOM IDs match
    for (const corner of [
      { x: 30, y: 30 },
      { x: 370, y: 30 },
      { x: 370, y: 370 },
      { x: 120, y: 50 }, // inside top_arch bbox corner, outside the curved arch ink
    ]) {
      const hit = sem.hitTest(corner, edgeRailSvg);
      expect(hit.insideDrawing).toBe(false);
      expect(hit.region).toBeNull();
      expect(hit.ridgeZone).toBe('none');
      expect(hit.onEdge).toBe(false);
    }

    // Heavy 3px contour hits major wall; thin 0.75px leader hits gentle non-major ridge
    const majorArchWall = sem.hitTest({ x: 200, y: 68 }, edgeRailSvg);
    expect(majorArchWall.insideDrawing).toBe(true);
    expect(majorArchWall.ridgeZone).toBe('ridge');
    expect(majorArchWall.isMajorWall).toBe(true);

    const thinLeader = sem.hitTest({ x: 60, y: 100 }, edgeRailSvg);
    expect(thinLeader.ridgeZone).toBe('ridge');
    expect(thinLeader.isMajorWall).toBe(false);

    expect(sem.hitTest({ x: 200, y: 120 }, edgeRailSvg).region?.id).toBe('top_arch');
    expect(sem.hitTest({ x: 155, y: 250 }, edgeRailSvg).region?.id).toBe('left_chamber');
    expect(sem.hitTest({ x: 245, y: 250 }, edgeRailSvg).region?.id).toBe('right_chamber');

    // Single-Part Stencil on 0-ID live Espresso plate clips ink strictly to isolated region
    sem.setIsolatedRegion('top_arch');
    expect(sem.hitTest({ x: 200, y: 120 }, edgeRailSvg).region?.id).toBe('top_arch');
    const silencedLower = sem.hitTest({ x: 155, y: 250 }, edgeRailSvg);
    expect(silencedLower.insideDrawing).toBe(false);
    expect(silencedLower.region).toBeNull();
    expect(silencedLower.ridgeZone).toBe('none');
  });

  it('distance field and ridgeProximity decrease monotonically from ink center through shoulder into blank space', () => {
    const sem = new SvgSemanticizer();
    sem.build(null, brandenburgGate, 'en');

    const edgeRailSvg = 8;
    const shoulderSvg = 20;

    // Sweep outward from Column 3 right stroke (x=368) to center of the wide middle passage (x=400)
    const samples = [];
    for (let x = 368; x <= 400; x += 2) {
      samples.push({ x, hit: sem.hitTest({ x, y: 390 }, edgeRailSvg, null, shoulderSvg) });
    }

    const onStroke = samples.at(0)!.hit;
    expect(onStroke.inkDistanceSvg).toBe(0);
    expect(onStroke.ridgeZone).toBe('ridge');
    expect(onStroke.ridgeProximity).toBe(1);

    const midGap = samples.at(samples.length - 1)!.hit;
    expect(midGap.ridgeZone).toBe('none');
    expect(midGap.ridgeProximity).toBe(0);
    expect(midGap.insideDrawing).toBe(false);

    const zoneRank = (zone: 'ridge' | 'shoulder' | 'none'): number =>
      zone === 'ridge' ? 0 : zone === 'shoulder' ? 1 : 2;

    let sawShoulder = false;
    for (let i = 1; i < samples.length; i += 1) {
      const prev = samples.at(i - 1)!.hit;
      const curr = samples.at(i)!.hit;
      expect(curr.inkDistanceSvg).toBeGreaterThanOrEqual(prev.inkDistanceSvg - 1e-4);
      expect(curr.ridgeProximity).toBeLessThanOrEqual(prev.ridgeProximity + 1e-4);
      expect(zoneRank(curr.ridgeZone)).toBeGreaterThanOrEqual(zoneRank(prev.ridgeZone));
      if (curr.ridgeZone === 'shoulder') {
        sawShoulder = true;
        expect(curr.ridgeProximity).toBeGreaterThan(0);
        expect(curr.ridgeProximity).toBeLessThan(0.55);
      }
    }
    expect(sawShoulder).toBe(true);
  });

  it('Single-Part Stencil isolates matched and shared-pathId regions at true coordinates while silencing all siblings', () => {
    const edgeRailSvg = 7;

    // 1. Exclusive matched-ID plate: Brandenburg Gate -> isolate 'quadriga'
    const gateSem = new SvgSemanticizer();
    gateSem.build(null, brandenburgGate, 'en');
    gateSem.setIsolatedRegion('quadriga');

    const quadrigaCrown = gateSem.hitTest({ x: 400, y: 84 }, edgeRailSvg);
    expect(quadrigaCrown.insideDrawing).toBe(true);
    expect(quadrigaCrown.ridgeZone).toBe('ridge');
    expect(quadrigaCrown.region?.id).toBe('quadriga');
    expect(quadrigaCrown.onEdge).toBe(true);

    const quadrigaCenter = gateSem.hitTest({ x: 400, y: 126 }, edgeRailSvg);
    expect(quadrigaCenter.insideDrawing).toBe(true);
    expect(quadrigaCenter.region?.id).toBe('quadriga');

    for (const silencedPt of [
      { x: 176, y: 390 }, // column 1 stroke
      { x: 192, y: 390 }, // column 1 interior
      { x: 400, y: 248 }, // entablature
      { x: 103, y: 427 }, // west pavilion
    ]) {
      const silenced = gateSem.hitTest(silencedPt, edgeRailSvg);
      expect(silenced.insideDrawing).toBe(false);
      expect(silenced.region).toBeNull();
      expect(silenced.ridgeZone).toBe('none');
      expect(silenced.ridgeProximity).toBe(0);
      expect(silenced.onEdge).toBe(false);
      expect(silenced.onOuterEdge).toBe(false);
    }

    // Clearing isolation restores the full gate immediately
    gateSem.setIsolatedRegion(null);
    const restoredCol = gateSem.hitTest({ x: 176, y: 390 }, edgeRailSvg);
    expect(restoredCol.insideDrawing).toBe(true);
    expect(restoredCol.ridgeZone).toBe('ridge');
    expect(restoredCol.region?.id).toBe('doric-columns');

    // 2. Real Espresso shared-pathId plate: Human Heart -> isolate 'aorta_arch'
    const heartSem = new SvgSemanticizer();
    heartSem.build(null, humanHeart, 'en');
    heartSem.setIsolatedRegion('aorta_arch');

    const aortaCrown = heartSem.hitTest({ x: 2, y: -318 }, edgeRailSvg);
    expect(aortaCrown.insideDrawing).toBe(true);
    expect(aortaCrown.ridgeZone).toBe('ridge');
    expect(aortaCrown.isMajorWall).toBe(true);
    expect(aortaCrown.region?.id).toBe('aorta_arch');

    for (const silencedPt of [
      { x: 180, y: -172 }, // pulmonary artery right branch
      { x: -124, y: -110 }, // vena cava
      { x: -95, y: -42 }, // right atrium
      { x: 112, y: -42 }, // left atrium
      { x: -42, y: 98 }, // right ventricle
      { x: 96, y: 108 }, // left ventricle
    ]) {
      const silenced = heartSem.hitTest(silencedPt, edgeRailSvg);
      expect(silenced.insideDrawing).toBe(false);
      expect(silenced.region).toBeNull();
      expect(silenced.ridgeZone).toBe('none');
      expect(silenced.ridgeProximity).toBe(0);
      expect(silenced.onEdge).toBe(false);
    }

    heartSem.setIsolatedRegion(null);
    const restoredVentricle = heartSem.hitTest({ x: 96, y: 108 }, edgeRailSvg);
    expect(restoredVentricle.insideDrawing).toBe(true);
    expect(restoredVentricle.region?.id).toBe('left_ventricle');
  });

  it('skips non-rendered defs/clipPath/mask/text/hidden nodes and full-canvas light background rects', () => {
    const svgMarkup = [
      '<svg viewBox="0 0 400 400">',
      '  <rect x="0" y="0" width="380" height="380" fill="#F8F9F7" />',
      '  <defs><rect x="20" y="20" width="80" height="80" fill="#000000" stroke="#000000" stroke-width="4" /></defs>',
      '  <clipPath id="cp"><circle cx="150" cy="60" r="30" fill="#000000" /></clipPath>',
      '  <mask id="mk"><path d="M 220 20 L 280 80" stroke="#000000" stroke-width="6" /></mask>',
      '  <g display="none"><rect x="300" y="20" width="60" height="60" fill="#000000" /></g>',
      '  <text x="50" y="200" font-size="24" fill="#000000">Silent text label</text>',
      '  <line x1="80" y1="320" x2="320" y2="320" stroke="#000000" stroke-width="4" />',
      '</svg>',
    ].join('');

    const field = buildTactileField({
      svgMarkup,
      viewBox: { x: 0, y: 0, width: 400, height: 400 },
      regions: [],
    });

    // Non-rendered shapes & text must remain blank paper
    for (const ghostPt of [
      { x: 60, y: 60 }, // inside <defs>
      { x: 150, y: 60 }, // inside <clipPath>
      { x: 250, y: 50 }, // inside <mask>
      { x: 330, y: 50 }, // inside display="none"
      { x: 100, y: 200 }, // on <text>
    ]) {
      const sample = field.query(ghostPt);
      expect(sample.insideDrawing).toBe(false);
      expect(sample.inkDistanceSvg).toBeGreaterThan(80);
    }

    // Real rendered line at y=320 must be detected cleanly
    const realLine = field.query({ x: 200, y: 320 });
    expect(realLine.insideDrawing).toBe(true);
    expect(realLine.inkDistanceSvg).toBe(0);
    expect(realLine.majorEdgeDistSvg).toBe(0);
  });

  it('Braille macro plates render solid raised-dome dots, hollow non-major sockets/dividers, and dead-silent blank paper', () => {
    const viewBox = { x: 0, y: 0, width: 1000, height: 1000 };
    const edgeRailSvg = 15;

    const makeBraillePlate = (
      text: string,
      cellsPerFrame: 1 | 2,
      showEmptySockets = true
    ): TactilePlate => {
      const cells = compileBrailleCells(text, { locale: 'en' }).cells.slice(0, cellsPerFrame);
      const svg = renderMacroBraillePlateSvg(cells, { cellsPerFrame, showEmptySockets });
      const regions = buildBraillePlateRegions(cells, { cellsPerFrame, locale: 'en' });
      return {
        id: `plate-braille-${text}-${String(cellsPerFrame)}`,
        slug: `braille-${String(cellsPerFrame)}`,
        title: `Braille ${text}`,
        prompt: text,
        kind: 'braille',
        category: 'lens',
        language: 'en',
        svg,
        viewBox,
        photoUrl: null,
        livingAid: {
          mode: 'braille',
          flowPaths: [],
          strings: [],
          chartLut: [],
          comparisonMarkers: [],
          regions,
          overviewSummary: `Braille cells for ${text}.`,
        },
        citations: [],
        isPublic: false,
        isSeeded: false,
        generationMs: 0,
        createdAt: '2026-11-28T00:00:00Z',
      };
    };

    // 1. Single-cell 'h' (dots 1=[310,210], 2=[310,500], 5=[690,500], r=76; empty sockets at 3, 4, 6, r=55)
    const singleCellPlate = makeBraillePlate('h', 1, true);
    const singleField = buildTactileField({
      svgMarkup: singleCellPlate.svg,
      viewBox,
      regions: singleCellPlate.livingAid.regions,
    });
    const singleSem = new SvgSemanticizer();
    singleSem.build(null, singleCellPlate, 'en');

    // Exact center of every raised data-role="braille-dot" must be a solid dome (zero distance, major wall)
    for (const dotCenter of [
      { x: 310, y: 210 },
      { x: 310, y: 500 },
      { x: 690, y: 500 },
    ]) {
      const raw = singleField.query(dotCenter);
      expect(raw.insideDrawing).toBe(true);
      expect(raw.inkDistanceSvg).toBe(0);
      expect(raw.majorEdgeDistSvg).toBe(0);

      const hit = singleSem.hitTest(dotCenter, edgeRailSvg);
      expect(hit.insideDrawing).toBe(true);
      expect(hit.ridgeZone).toBe('ridge');
      expect(hit.ridgeProximity).toBe(1);
      expect(hit.isMajorWall).toBe(true);
      expect(hit.onOuterEdge).toBe(true);
      expect(hit.region?.id).toBe('braille_cell_0');
    }

    // Outer shoulder just past dot 1 rim (310 + 76 + 24 = 410) tapers smoothly
    const dotShoulder = singleSem.hitTest({ x: 410, y: 210 }, edgeRailSvg);
    expect(dotShoulder.ridgeZone).toBe('shoulder');
    expect(dotShoulder.isMajorWall).toBe(true);
    expect(dotShoulder.ridgeProximity).toBeGreaterThan(0);
    expect(dotShoulder.ridgeProximity).toBeLessThan(0.55);

    // Blank paper between dots & corners must stay completely silent
    for (const blankPt of [
      { x: 310, y: 355 },
      { x: 500, y: 500 },
      { x: 500, y: 210 },
      { x: 80, y: 80 },
    ]) {
      const blankHit = singleSem.hitTest(blankPt, edgeRailSvg);
      expect(blankHit.insideDrawing).toBe(false);
      expect(blankHit.ridgeZone).toBe('none');
      expect(blankHit.ridgeProximity).toBe(0);
      expect(blankHit.isMajorWall).toBe(false);
      expect(blankHit.onOuterEdge).toBe(false);
      expect(blankHit.region).toBeNull();
    }

    // Empty data-role="braille-socket" (dot 4 at [690,210], r=55): light hollow inner ring, never major wall
    const socketRim = singleSem.hitTest({ x: 690 + 55, y: 210 }, edgeRailSvg);
    expect(socketRim.ridgeZone).toBe('ridge');
    expect(socketRim.isMajorWall).toBe(false);
    expect(socketRim.onOuterEdge).toBe(false);

    const socketCenter = singleSem.hitTest({ x: 690, y: 210 }, edgeRailSvg);
    expect(socketCenter.insideDrawing).toBe(false);
    expect(socketCenter.ridgeZone).toBe('none');
    expect(socketCenter.isMajorWall).toBe(false);

    // 2. Two-cell 'hi': left-to-right region order, distinct solid dots per cell, non-major divider at x=500
    const twoCellPlate = makeBraillePlate('hi', 2, true);
    expect(sortRegionsPerceptually(twoCellPlate, undefined, 'en').map((r) => r.id)).toEqual([
      'braille_cell_0',
      'braille_cell_1',
    ]);
    const twoSem = new SvgSemanticizer();
    twoSem.build(null, twoCellPlate, 'en');

    const cell0Dot1 = twoSem.hitTest({ x: 175, y: 210 }, edgeRailSvg);
    expect(cell0Dot1.insideDrawing).toBe(true);
    expect(cell0Dot1.isMajorWall).toBe(true);
    expect(cell0Dot1.onOuterEdge).toBe(true);
    expect(cell0Dot1.region?.id).toBe('braille_cell_0');

    const cell1Dot4 = twoSem.hitTest({ x: 825, y: 210 }, edgeRailSvg);
    expect(cell1Dot4.insideDrawing).toBe(true);
    expect(cell1Dot4.isMajorWall).toBe(true);
    expect(cell1Dot4.onOuterEdge).toBe(true);
    expect(cell1Dot4.region?.id).toBe('braille_cell_1');

    const dividerHit = twoSem.hitTest({ x: 500, y: 500 }, edgeRailSvg);
    expect(dividerHit.ridgeZone).toBe('ridge');
    expect(dividerHit.isMajorWall).toBe(false);
    expect(dividerHit.onOuterEdge).toBe(false);

    // 3. Space cell: empty sockets must never auto-promote to major wall; socketless space stays dead silent
    const spaceWithSockets = makeBraillePlate(' ', 1, true);
    const spaceSem = new SvgSemanticizer();
    spaceSem.build(null, spaceWithSockets, 'en');
    const spaceSocketRim = spaceSem.hitTest({ x: 310 + 55, y: 210 }, edgeRailSvg);
    expect(spaceSocketRim.ridgeZone).toBe('ridge');
    expect(spaceSocketRim.isMajorWall).toBe(false);
    expect(spaceSocketRim.onOuterEdge).toBe(false);

    const blankSpacePlate = makeBraillePlate(' ', 1, false);
    const blankSpaceSem = new SvgSemanticizer();
    blankSpaceSem.build(null, blankSpacePlate, 'en');
    const blankSpaceHit = blankSpaceSem.hitTest({ x: 310, y: 210 }, edgeRailSvg);
    expect(blankSpaceHit.insideDrawing).toBe(false);
    expect(blankSpaceHit.ridgeZone).toBe('none');
    expect(blankSpaceHit.onOuterEdge).toBe(false);
    expect(blankSpaceHit.region).toBeNull();
  });

  it('HapticScheduler.fireBrailleDotPulse fires full-power dot hit, preempts socket whisper, and enforces <= 15 Hz cap', () => {
    const ticks: EdgeTickOptions[] = [];
    const plugin: TactileHapticsPluginInterface = {
      edgeTick: async (opts) => {
        ticks.push(opts);
      },
      surfaceTexture: async () => undefined,
      heartbeat: async () => undefined,
      hazardPulse: async () => undefined,
      stop: async () => undefined,
      getCapabilities: async () => ({
        platform: 'android',
        supported: true,
        hasLraComposition: true,
        hasCoreHaptics: false,
        hasWebVibrate: false,
      }),
    };
    const scheduler = new HapticScheduler(plugin);

    // Soft empty socket whisper followed 32ms later by raised Braille dot entry preempts cleanly
    expect(scheduler.fireInnerEdgeTick(1000, 0.3)).toBe(true);
    expect(scheduler.fireBrailleDotPulse(1.0, 1032)).toBe(true);
    expect(ticks.at(1)).toMatchObject({
      intensity: 1.0,
      sharpness: 1.0,
      durationMs: 65,
      tier: 'outer',
    });

    // Global <= 15 Hz lockout (>= 67ms) blocks rapid repeat after full-power dot pulse
    expect(scheduler.fireBrailleDotPulse(1.0, 1070)).toBe(false);
    expect(ticks).toHaveLength(2);

    // Lighter Braille navigation cue fires cleanly after global lockout as inner tier
    expect(scheduler.fireBrailleDotPulse(0.55, 1110)).toBe(true);
    expect(ticks.at(2)).toMatchObject({
      intensity: 0.55,
      tier: 'inner',
    });
  });
});
