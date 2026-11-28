import { describe, expect, it, vi } from 'vitest';
import { computeRidgeHapticProfile, HapticScheduler } from '../engine/hapticScheduler';
import type {
  EdgeTickOptions,
  HapticCapabilities,
  TactileEdgeTier,
  TactileHapticsPluginInterface,
} from '../engine/nativeHapticsTypes';
import { TactileHapticsWeb } from '../engine/nativeHapticsWeb';
import { simplifySvgForTactileDisplay } from '../engine/svgDomUtils';
import { buildTactileField } from '../engine/tactileField';

function createRecordingPlugin(): {
  plugin: TactileHapticsPluginInterface;
  ticks: EdgeTickOptions[];
} {
  const ticks: EdgeTickOptions[] = [];
  const caps: HapticCapabilities = {
    platform: 'android',
    supported: true,
    hasLraComposition: true,
    hasCoreHaptics: false,
    hasWebVibrate: false,
  };
  const plugin: TactileHapticsPluginInterface = {
    edgeTick: async (options) => {
      ticks.push(options);
    },
    surfaceTexture: async () => undefined,
    heartbeat: async () => undefined,
    hazardPulse: async () => undefined,
    stop: async () => undefined,
    getCapabilities: async () => caps,
  };
  return { plugin, ticks };
}

describe('Center-weighted tactile ridge haptics', () => {
  it.each(['outer', 'inner'] as const)(
    'computeRidgeHapticProfile (%s) drops off steeply and monotonically from center -> edge -> shoulder -> null',
    (tier: TactileEdgeTier) => {
      const pxPerMm = 5.5;
      const center = computeRidgeHapticProfile(1.0, tier, pxPerMm);
      const edge = computeRidgeHapticProfile(0.55, tier, pxPerMm);
      const shoulder = computeRidgeHapticProfile(0.15, tier, pxPerMm);

      expect(center).not.toBeNull();
      expect(edge).not.toBeNull();
      expect(shoulder).not.toBeNull();

      // Strictly monotonic power-curve drop-off in intensity, duration, sharpness, and pulse density
      expect(center!.intensity).toBeGreaterThan(edge!.intensity);
      expect(edge!.intensity).toBeGreaterThan(shoulder!.intensity);

      expect(center!.durationMs).toBeGreaterThan(edge!.durationMs);
      expect(edge!.durationMs).toBeGreaterThan(shoulder!.durationMs);

      expect(center!.sharpness).toBeGreaterThan(edge!.sharpness);
      expect(edge!.sharpness).toBeGreaterThan(shoulder!.sharpness);

      // Denser pulses at centerline, sparser pulses as finger drifts toward shoulder
      expect(center!.spacingPx).toBeLessThan(edge!.spacingPx);
      expect(edge!.spacingPx).toBeLessThan(shoulder!.spacingPx);

      // Steep Weber-Fechner curvature (proximity^1.65): midpoint drops noticeably below linear interpolation
      const linearMidIntensity = shoulder!.intensity + ((0.55 - 0.15) / (1.0 - 0.15)) * (center!.intensity - shoulder!.intensity);
      expect(edge!.intensity).toBeLessThan(linearMidIntensity - 0.05);

      // Blank paper (< 0.08 or invalid) returns null
      expect(computeRidgeHapticProfile(0.079, tier, pxPerMm)).toBeNull();
      expect(computeRidgeHapticProfile(0, tier, pxPerMm)).toBeNull();
      expect(computeRidgeHapticProfile(-0.5, tier, pxPerMm)).toBeNull();
      expect(computeRidgeHapticProfile(Number.NaN, tier, pxPerMm)).toBeNull();
    }
  );

  it('keeps outer dead-center crest maximally strong yet below the double-impact crossing gate while far shoulder whispers', () => {
    const pxPerMm = 5.5;
    const outerCenter = computeRidgeHapticProfile(1.0, 'outer', pxPerMm)!;
    const outerShoulder = computeRidgeHapticProfile(0.15, 'outer', pxPerMm)!;
    const innerCenter = computeRidgeHapticProfile(1.0, 'inner', pxPerMm)!;

    // Dead-center outer glide triggers max 255 sustained crest without tripping >=0.98 && >=58ms crossing double-impact
    expect(outerCenter.intensity).toBeGreaterThanOrEqual(0.94);
    expect(outerCenter.intensity).toBeLessThan(0.98);
    expect(outerCenter.durationMs).toBeGreaterThanOrEqual(46);
    expect(outerCenter.durationMs).toBeLessThan(58);

    // Far outer shoulder drops dramatically to a whisper
    expect(outerShoulder.intensity).toBeLessThanOrEqual(0.22);
    expect(outerShoulder.durationMs).toBeLessThanOrEqual(12);

    // Outer crest remains unmistakably stronger and longer than inner crest
    expect(outerCenter.intensity).toBeGreaterThan(innerCenter.intensity + 0.12);
    expect(outerCenter.durationMs).toBeGreaterThan(innerCenter.durationMs + 12);
  });

  it('HapticScheduler enforces <= 15 Hz lockout, full crossing hit, proximity-scaled pulses/spacing, and < 0.08 silence', () => {
    const { plugin, ticks } = createRecordingPlugin();
    const scheduler = new HapticScheduler(plugin);
    const pxPerMm = 5.5;

    // 1. Initial outer crossing fires full-power [1.0, 65ms] double-impact contract
    expect(scheduler.fireOuterEdgeHit(1000)).toBe(true);
    expect(ticks.at(-1)).toMatchObject({
      intensity: 1.0,
      sharpness: 1.0,
      durationMs: 65,
      tier: 'outer',
    });

    // 2. Global <= 15 Hz lockout (>= 67 ms) rejects rapid follow-up
    expect(scheduler.fireOuterRidgePulse(0, 0, pxPerMm, 1030, 1.0)).toBe(false);
    expect(ticks).toHaveLength(1);

    // 3. Progressive outer glide from center (1.0) -> edge (0.5) -> far shoulder (0.15)
    expect(scheduler.fireOuterRidgePulse(0, 0, pxPerMm, 1100, 1.0)).toBe(true);
    // Center spacing is ~16.5px: moving 20px fires again at center
    expect(scheduler.fireOuterRidgePulse(20, 0, pxPerMm, 1200, 1.0)).toBe(true);
    // Edge (0.5) needs ~29.6px: moving 40px fires at reduced strength
    expect(scheduler.fireOuterRidgePulse(60, 0, pxPerMm, 1300, 0.5)).toBe(true);
    // Far shoulder (0.15) needs ~36.5px: a 20px slide is suppressed until spacing is reached
    expect(scheduler.fireOuterRidgePulse(80, 0, pxPerMm, 1400, 0.15)).toBe(false);
    expect(scheduler.fireOuterRidgePulse(100, 0, pxPerMm, 1500, 0.15)).toBe(true);

    const centerPulse = ticks.at(1)!;
    const edgePulse = ticks.at(3)!;
    const shoulderPulse = ticks.at(4)!;
    expect(centerPulse.intensity).toBeGreaterThan(edgePulse.intensity);
    expect(edgePulse.intensity).toBeGreaterThan(shoulderPulse.intensity);
    expect(centerPulse.durationMs!).toBeGreaterThan(edgePulse.durationMs!);
    expect(edgePulse.durationMs!).toBeGreaterThan(shoulderPulse.durationMs!);

    // 4. Below 0.08 proximity emits zero pulses for both outer glide and ridge stitch
    const countBeforeBlank = ticks.length;
    expect(scheduler.fireOuterRidgePulse(200, 0, pxPerMm, 1600, 0.05)).toBe(false);
    expect(scheduler.fireRidgeStitch(200, 0, true, 1700, 0.05, pxPerMm)).toBe(false);
    expect(scheduler.fireRidgeStitch(200, 0, false, 1800, 0.0, pxPerMm)).toBe(false);
    expect(ticks).toHaveLength(countBeforeBlank);
  });

  it('scales inner edge ticks and ridge stitch shoulder tiers cleanly while allowing outer preemption', () => {
    const { plugin, ticks } = createRecordingPlugin();
    const scheduler = new HapticScheduler(plugin);
    const pxPerMm = 5.5;

    // Inner edge tick scales smoothly from edge/fast-cross up to center without approaching outer crossing
    expect(scheduler.fireInnerEdgeTick(1000, 0.1)).toBe(true);
    expect(scheduler.fireInnerEdgeTick(1100, 1.0)).toBe(true);
    const lowInner = ticks.at(0)!;
    const highInner = ticks.at(1)!;
    expect(lowInner.tier).toBe('inner');
    expect(highInner.tier).toBe('inner');
    expect(lowInner.intensity).toBeGreaterThanOrEqual(0.44);
    expect(highInner.intensity).toBeCloseTo(0.78, 2);
    expect(highInner.durationMs).toBe(30);
    expect(lowInner.durationMs!).toBeGreaterThanOrEqual(22);
    expect(highInner.intensity).toBeGreaterThan(lowInner.intensity);

    // Outer crossing preempts a recent inner tick after >= 28ms (under 67ms global lockout)
    expect(scheduler.fireOuterEdgeHit(1135)).toBe(true);
    expect(ticks.at(2)).toMatchObject({ intensity: 1.0, durationMs: 65, tier: 'outer' });

    // Ridge stitch routes outer vs inner shoulder whispers cleanly with monotonic drop-off
    expect(scheduler.fireRidgeStitch(0, 0, false, 1250, 1.0, pxPerMm)).toBe(true);
    expect(scheduler.fireRidgeStitch(50, 0, false, 1350, 0.2, pxPerMm)).toBe(true);
    expect(scheduler.fireRidgeStitch(100, 0, true, 1450, 0.2, pxPerMm)).toBe(true);

    const innerCenterStitch = ticks.at(3)!;
    const innerShoulderStitch = ticks.at(4)!;
    const outerShoulderStitch = ticks.at(5)!;
    expect(innerCenterStitch).toMatchObject({ tier: 'inner', durationMs: 30 });
    expect(innerShoulderStitch.tier).toBe('inner');
    expect(innerCenterStitch.intensity).toBeGreaterThan(innerShoulderStitch.intensity);
    expect(outerShoulderStitch.tier).toBe('outer');
    expect(outerShoulderStitch.intensity).toBeGreaterThan(innerShoulderStitch.intensity);

    // Outer wall crossing preempts a recent low-intensity outer shoulder whisper after >= 28ms
    // so sweeping blank paper -> shoulder -> outer wall never drops the double-impact wall hit.
    expect(scheduler.fireOuterEdgeHit(1485)).toBe(true);
    expect(ticks.at(6)).toMatchObject({ intensity: 1.0, durationMs: 65, tier: 'outer' });

    // By contrast, a full-power outer crest pulse (>= 0.85) keeps the full 67ms global lockout.
    expect(scheduler.fireOuterRidgePulse(150, 0, pxPerMm, 1600, 1.0)).toBe(true);
    expect(scheduler.fireOuterEdgeHit(1635)).toBe(false);
  });

  it('fires Talk-button dock seam (with 28ms preemption), 12mm dock glide ticks, dock press, and web triple-beat vibrate pattern', async () => {
    const { plugin, ticks } = createRecordingPlugin();
    const scheduler = new HapticScheduler(plugin);
    const pxPerMm = 5.5; // 12mm = 66px

    // Crossing from a bottom drawing contour onto the Talk button preempts after 28ms
    expect(scheduler.fireInnerEdgeTick(1000, 0.7)).toBe(true);
    expect(scheduler.fireDockSeam(1035)).toBe(true);
    expect(ticks.at(-1)).toMatchObject({ tier: 'dock' });

    // Back-to-back duplicate dock seam respects full global lockout (>= 67ms)
    expect(scheduler.fireDockSeam(1070)).toBe(false);

    // Horizontal glide across Talk button fires only after >= 12mm (66px) travel at 0.38 / 10ms
    scheduler.resetDockGlideTracking(100, 700);
    expect(scheduler.fireDockGlideTick(140, 700, pxPerMm, 1200)).toBe(false);
    expect(scheduler.fireDockGlideTick(170, 700, pxPerMm, 1300)).toBe(true);
    expect(ticks.at(-1)).toMatchObject({ intensity: 0.38, durationMs: 10, tier: 'inner' });

    // Pressing Talk button right after a low-intensity glide tick preempts after 28ms at 0.88 / 24ms
    expect(scheduler.fireDockPress(1335)).toBe(true);
    expect(ticks.at(-1)).toMatchObject({ intensity: 0.88, durationMs: 24 });
    expect(ticks.at(-1)?.tier).toBeUndefined();

    // Web fallback vibrates the exact [18, 24, 18, 24, 28] triple-beat seam pattern for tier='dock'
    const vibrateMock = vi.fn(() => true);
    const origNav = globalThis.navigator;
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { vibrate: vibrateMock },
    });
    try {
      const webPlugin = new TactileHapticsWeb();
      await webPlugin.edgeTick({ intensity: 0.95, sharpness: 0.95, durationMs: 28, tier: 'dock' });
      expect(vibrateMock).toHaveBeenCalledWith([18, 24, 18, 24, 28]);
    } finally {
      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: origNav,
      });
    }
  });
});

interface MockSvgNode {
  readonly localName: string;
  readonly tagName: string;
  parentElement: MockSvgNode | null;
  readonly childList: MockSvgNode[];
  readonly children: {
    readonly length: number;
    item(index: number): MockSvgNode | null;
  };
  readonly attrs: Map<string, string>;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  hasAttribute(name: string): boolean;
  querySelectorAll(selector: string): MockSvgNode[];
}

function createMockSvgNode(
  localName: string,
  initialAttrs: Record<string, string> = {},
  childNodes: MockSvgNode[] = []
): MockSvgNode {
  const attrs = new Map<string, string>(Object.entries(initialAttrs));
  const node: MockSvgNode = {
    localName,
    tagName: localName,
    parentElement: null,
    childList: childNodes,
    children: {
      get length() {
        return childNodes.length;
      },
      item(index: number) {
        return childNodes.at(index) ?? null;
      },
    },
    attrs,
    getAttribute(name: string) {
      return attrs.get(name) ?? null;
    },
    setAttribute(name: string, value: string) {
      attrs.set(name, value);
    },
    removeAttribute(name: string) {
      attrs.delete(name);
    },
    hasAttribute(name: string) {
      return attrs.has(name);
    },
    querySelectorAll(selector: string) {
      const wanted = new Set(
        selector
          .split(',')
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean)
      );
      const matches: MockSvgNode[] = [];
      const walk = (parent: MockSvgNode): void => {
        for (const child of parent.childList) {
          if (wanted.has(child.localName.toLowerCase())) {
            matches.push(child);
          }
          walk(child);
        }
      };
      walk(node);
      return matches;
    },
  };
  for (const child of childNodes) {
    child.parentElement = node;
  }
  return node;
}

describe('Thick-line visual hierarchy & post-simplification TactileField sync', () => {
  it('thickens primary outer contours from framedMinDim (>=3.5x inner), pads auto-framed viewBox, and eliminates ghost clutter from TactileField', () => {
    const outerBox = createMockSvgNode('path', {
      id: 'main_outline',
      d: 'M 300 300 L 700 300 L 700 700 L 300 700 Z',
      stroke: '#111111',
      'stroke-width': '2',
      fill: '#FFFFFF',
    });
    const thickOuterPreserved = createMockSvgNode('path', {
      id: 'already_thick',
      d: 'M 340 340 L 380 340',
      stroke: '#111111',
      'stroke-width': '20',
      fill: 'none',
    });
    const innerDivider = createMockSvgNode('line', {
      id: 'septum_line',
      x1: '500',
      y1: '320',
      x2: '500',
      y2: '680',
      stroke: '#111111',
      'stroke-width': '9',
    });
    const clutterLeader = createMockSvgNode('line', {
      id: 'callout_leader',
      x1: '60',
      y1: '500',
      x2: '240',
      y2: '500',
      stroke: '#111111',
      'stroke-width': '1.5',
    });
    const labelText = createMockSvgNode('text', { x: '40', y: '500' });

    const svgEl = createMockSvgNode(
      'svg',
      { viewBox: '0 0 1000 1000' },
      [outerBox, thickOuterPreserved, innerDivider, clutterLeader, labelText]
    );

    const framed = simplifySvgForTactileDisplay(svgEl as unknown as SVGSVGElement, {
      outerElements: new Set([
        outerBox as unknown as Element,
        thickOuterPreserved as unknown as Element,
      ]),
      innerElements: new Set([innerDivider as unknown as Element]),
      discardedElements: new Set([clutterLeader as unknown as Element]),
      fallbackContourBBox: { minX: 300, minY: 300, maxX: 700, maxY: 700 },
    });

    // Stroke scaling uses framedMinDim=400 (NOT uncropped 1000): outer=14.4, inner=3.8 (>3.5x contrast)
    const outerSw = Number(outerBox.getAttribute('stroke-width'));
    const preservedSw = Number(thickOuterPreserved.getAttribute('stroke-width'));
    const innerSw = Number(innerDivider.getAttribute('stroke-width'));

    expect(outerSw).toBeCloseTo(14.4, 1);
    expect(preservedSw).toBe(20);
    expect(innerSw).toBeCloseTo(3.8, 1);
    expect(outerSw / innerSw).toBeGreaterThanOrEqual(3.5);
    expect(outerBox.getAttribute('data-ft-edge-tier')).toBe('outer');
    expect(outerBox.getAttribute('stroke')).toBe('#111111');
    expect(outerBox.getAttribute('stroke-linecap')).toBe('round');
    expect(outerBox.getAttribute('fill')).toBe('none');
    expect(innerDivider.getAttribute('data-ft-edge-tier')).toBe('inner');
    expect(innerDivider.getAttribute('stroke-opacity')).toBe('0.65');
    expect(clutterLeader.getAttribute('display')).toBe('none');
    expect(labelText.getAttribute('display')).toBe('none');

    // Auto-framed viewBox adds >= 0.65 * maxSw stroke padding plus safe margin so thick lines never clip
    expect(framed).not.toBeNull();
    const expectedStrokePad = preservedSw * 0.65;
    expect(framed!.x).toBeLessThan(300 - expectedStrokePad);
    expect(framed!.x + framed!.width).toBeGreaterThan(700 + expectedStrokePad);

    // Building TactileField AFTER simplification skips display="none" clutter and honors data-ft-edge-tier
    const field = buildTactileField({
      svgEl: svgEl as unknown as SVGSVGElement,
      viewBox: { x: 0, y: 0, width: 1000, height: 1000 },
      regions: [],
    });

    const ghostClutter = field.query({ x: 150, y: 500 });
    expect(ghostClutter.insideDrawing).toBe(false);
    expect(ghostClutter.inkDistanceSvg).toBeGreaterThan(100);

    const onOuterWall = field.query({ x: 300, y: 500 });
    expect(onOuterWall.insideDrawing).toBe(true);
    expect(onOuterWall.inkDistanceSvg).toBe(0);
    expect(onOuterWall.majorEdgeDistSvg).toBe(0);

    const onInnerLine = field.query({ x: 500, y: 500 });
    expect(onInnerLine.insideDrawing).toBe(true);
    expect(onInnerLine.inkDistanceSvg).toBe(0);
    expect(onInnerLine.majorEdgeDistSvg).toBeGreaterThan(100);
  });

  it('rasterizes data-ft-edge-tier="outer" walls physically wider than thin "inner" lines while keeping blank paper silent', () => {
    const svgMarkup = [
      '<svg viewBox="0 0 256 256">',
      '  <line x1="60" y1="30" x2="60" y2="226" stroke="#111111" stroke-width="2" data-ft-edge-tier="outer" />',
      '  <line x1="196" y1="30" x2="196" y2="226" stroke="#111111" stroke-width="2" data-ft-edge-tier="inner" />',
      '</svg>',
    ].join('');

    const field = buildTactileField({
      svgMarkup,
      viewBox: { x: 0, y: 0, width: 256, height: 256 },
      regions: [],
      gridSize: 256,
    });

    let outerZeroCells = 0;
    let innerZeroCells = 0;
    for (let x = 50; x <= 70; x += 1) {
      if (field.query({ x: x + 0.5, y: 128.5 }).inkDistanceSvg === 0) {
        outerZeroCells += 1;
      }
    }
    for (let x = 186; x <= 206; x += 1) {
      if (field.query({ x: x + 0.5, y: 128.5 }).inkDistanceSvg === 0) {
        innerZeroCells += 1;
      }
    }

    // Major wall (>= 2 cell radius -> >= 5 cells wide) vs thin inner line (1 cell radius -> 3 cells wide)
    expect(outerZeroCells).toBeGreaterThanOrEqual(5);
    expect(innerZeroCells).toBeLessThan(outerZeroCells);
    expect(field.query({ x: 60.5, y: 128.5 }).majorEdgeDistSvg).toBe(0);
    expect(field.query({ x: 196.5, y: 128.5 }).majorEdgeDistSvg).toBeGreaterThan(100);

    // Blank open space in the middle stays completely silent
    const openSpace = field.query({ x: 128.5, y: 128.5 });
    expect(openSpace.insideDrawing).toBe(false);
    expect(openSpace.inkDistanceSvg).toBeGreaterThan(50);
  });
});
