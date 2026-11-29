import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SemanticRegion, TactilePlate } from '@fingertip/shared';

vi.mock('../platform/apiClient', () => ({
  fetchVoiceToken: vi.fn(async () => {
    throw new Error('voice disabled in unit test');
  }),
  fetchVoiceAudio: vi.fn(async () => new ArrayBuffer(0)),
  transcribeVoiceAudio: vi.fn(async () => ''),
  converseVoice: vi.fn(),
  fetchPlateBySlug: vi.fn(),
  streamExplore: vi.fn(),
  resolveAssetUrl: vi.fn((url: string | null) => url),
  ApiProblemError: class ApiProblemError extends Error {},
}));

import {
  INACTIVE_TALKBACK_BOUNDS,
  computeTalkBackCanvasBounds,
  computeVoiceZoomViewBox,
  serializeTalkBackBoundsKey,
  type ComputeTalkBackBoundsInput,
} from '../components/TactileSvgCanvas';
import { TactileSessionController } from '../engine/TactileSessionController';
import { cancelPendingATAnnouncements } from '../platform/a11yAnnouncer';
import { usePlateStore } from '../state/plateStore';
import { useVoiceStore } from '../state/voiceStore';

function createBaseBoundsInput(
  overrides: Partial<ComputeTalkBackBoundsInput> = {}
): ComputeTalkBackBoundsInput {
  return {
    mode: 'interactive',
    hasOpenDialog: false,
    documentHidden: false,
    threeReliefOpen: false,
    rect: {
      left: 0,
      top: 44,
      right: 390,
      bottom: 762,
      width: 390,
      height: 718,
    },
    viewportWidth: 390,
    viewportHeight: 844,
    ...overrides,
  };
}

function createSamplePlate(): TactilePlate {
  const aorta: SemanticRegion = {
    id: 'aorta',
    label: 'Aorta',
    description: 'Main artery curving out of the left ventricle.',
    role: 'region',
    material: 'organic',
    bbox: { minX: 200, minY: 160, maxX: 380, maxY: 360 },
    centroid: { x: 290, y: 260 },
    pathIds: ['aorta_path'],
  };
  const leftVentricle: SemanticRegion = {
    id: 'left-ventricle',
    label: 'Left ventricle',
    description: 'Lower left chamber pumping blood into the aorta.',
    role: 'region',
    material: 'organic',
    bbox: { minX: 420, minY: 420, maxX: 620, maxY: 640 },
    centroid: { x: 520, y: 530 },
    pathIds: ['lv_path'],
  };
  return {
    id: 'plate-talkback-integration',
    slug: 'human-heart',
    title: 'Human Heart',
    prompt: 'Human heart diagram',
    kind: 'diagram',
    category: 'stem',
    language: 'en',
    svg: '<svg viewBox="0 0 800 800"></svg>',
    viewBox: { x: 0, y: 0, width: 800, height: 800 },
    photoUrl: null,
    livingAid: {
      mode: 'cardiac',
      flowPaths: [],
      strings: [],
      chartLut: [],
      comparisonMarkers: [],
      regions: [aorta, leftVentricle],
      overviewSummary: 'Two main structures of the heart.',
    },
    citations: [],
    isPublic: true,
    isSeeded: true,
    generationMs: 0,
    createdAt: '2026-11-28T00:00:00Z',
  };
}

describe('TalkBack canvas bounds normalization, modal safety, and dedupe', () => {
  it('normalizes interactive canvas rect into [0..1] viewport fractions and clamps partial scroll clipping', () => {
    const standard = computeTalkBackCanvasBounds(createBaseBoundsInput());
    expect(standard.active).toBe(true);
    expect(standard.leftFrac).toBeCloseTo(0, 6);
    expect(standard.topFrac).toBeCloseTo(44 / 844, 6);
    expect(standard.rightFrac).toBeCloseTo(1, 6);
    expect(standard.bottomFrac).toBeCloseTo(762 / 844, 6);

    const partiallyScrolled = computeTalkBackCanvasBounds(
      createBaseBoundsInput({
        rect: { left: -20, top: -40, right: 410, bottom: 400, width: 430, height: 440 },
        viewportWidth: 400,
        viewportHeight: 800,
      })
    );
    expect(partiallyScrolled).toEqual({
      active: true,
      leftFrac: 0,
      topFrac: 0,
      rightFrac: 1,
      bottomFrac: 0.5,
    });
  });

  it.each<{ label: string; overrides: Partial<ComputeTalkBackBoundsInput> }>([
    { label: 'specimen postcard mode', overrides: { mode: 'specimen' } },
    { label: 'dark_instrument mode', overrides: { mode: 'dark_instrument' } },
    { label: 'open <dialog> modal', overrides: { hasOpenDialog: true } },
    { label: 'hidden background document', overrides: { documentHidden: true } },
    { label: '3D relief overlay open', overrides: { threeReliefOpen: true } },
    { label: 'missing container rect', overrides: { rect: null } },
    {
      label: 'zero-width container',
      overrides: { rect: { left: 10, top: 44, right: 10, bottom: 500, width: 0, height: 456 } },
    },
    {
      label: 'completely off-screen below viewport (degenerate after clamp)',
      overrides: { rect: { left: 0, top: 900, right: 390, bottom: 1400, width: 390, height: 500 } },
    },
    {
      label: 'completely off-screen left of viewport (degenerate after clamp)',
      overrides: { rect: { left: -500, top: 44, right: -10, bottom: 500, width: 490, height: 456 } },
    },
    { label: 'zero viewport height', overrides: { viewportHeight: 0 } },
    { label: 'non-finite viewport width', overrides: { viewportWidth: Number.NaN } },
  ])('deactivates TalkBack direct-touch region for $label', ({ overrides }) => {
    expect(computeTalkBackCanvasBounds(createBaseBoundsInput(overrides))).toEqual(
      INACTIVE_TALKBACK_BOUNDS
    );
  });

  it('dedupes sub-milli-fraction jitter while distinguishing real shifts and inactive transitions', () => {
    const base = computeTalkBackCanvasBounds(createBaseBoundsInput());
    const jittered = computeTalkBackCanvasBounds(
      createBaseBoundsInput({
        rect: { left: 0, top: 44.1, right: 390, bottom: 762.1, width: 390, height: 718 },
      })
    );
    const shifted = computeTalkBackCanvasBounds(
      createBaseBoundsInput({
        rect: { left: 0, top: 88, right: 390, bottom: 762, width: 390, height: 674 },
      })
    );

    expect(serializeTalkBackBoundsKey(jittered)).toBe(serializeTalkBackBoundsKey(base));
    expect(serializeTalkBackBoundsKey(shifted)).not.toBe(serializeTalkBackBoundsKey(base));
    expect(serializeTalkBackBoundsKey(INACTIVE_TALKBACK_BOUNDS)).toBe('inactive');
    expect(serializeTalkBackBoundsKey(base)).not.toBe('inactive');
  });
});

function createMinimalMockSvg(): SVGSVGElement {
  const attrs = new Map<string, string>([['viewBox', '0 0 800 800']]);
  const emptyList = Object.assign([] as unknown[], { item: () => null });
  return {
    localName: 'svg',
    tagName: 'svg',
    parentElement: null,
    children: { length: 0, item: () => null },
    getAttribute: (name: string) => attrs.get(name) ?? null,
    setAttribute: (name: string, value: string) => {
      attrs.set(name, value);
    },
    removeAttribute: (name: string) => {
      attrs.delete(name);
    },
    hasAttribute: (name: string) => attrs.has(name),
    querySelectorAll: () => emptyList,
    viewBox: { baseVal: { x: 0, y: 0, width: 800, height: 800 } },
    getBoundingClientRect: () => ({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 400,
      bottom: 400,
      width: 400,
      height: 400,
      toJSON: () => ({}),
    }),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  } as unknown as SVGSVGElement;
}

describe('TactileSessionController canvas AT fallback channel compliance', () => {
  let ariaNotifySpy: ReturnType<typeof vi.fn>;
  let controller: TactileSessionController | null = null;
  let testClockMs = Date.parse('2026-11-29T01:00:00Z');

  beforeEach(() => {
    vi.useFakeTimers();
    testClockMs += 1_000;
    vi.setSystemTime(testClockMs);
    ariaNotifySpy = vi.fn();

    useVoiceStore.setState({
      listening: false,
      speaking: false,
      muted: false,
      interactionId: null,
    });
    usePlateStore.setState({
      activeRegionId: null,
      highlightedRegionIds: [],
      isolatedRegionId: null,
      traceLog: [],
    });

    vi.stubGlobal('window', {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      setInterval: globalThis.setInterval.bind(globalThis),
      clearInterval: globalThis.clearInterval.bind(globalThis),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    vi.stubGlobal('document', {
      hidden: false,
      visibilityState: 'visible',
      getElementById: () => null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      ariaNotify: ariaNotifySpy,
    });

    controller = new TactileSessionController({ hapticsOnly: true });
    controller.attach(createMinimalMockSvg(), createSamplePlate());
  });

  afterEach(() => {
    controller?.dispose();
    controller = null;
    cancelPendingATAnnouncements();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('delivers all 5 speech-suppressed canvas commands in hapticsOnly mode while unmuted, and silences all 5 when mic is listening', async () => {
    expect(controller).not.toBeNull();
    const ctrl = controller!;

    // 1. hapticsOnly=true with voiceStore.muted=false -> forceFallback: true must allow AT delivery.
    await ctrl.speakOverview();
    expect(ariaNotifySpy).toHaveBeenCalledTimes(1);
    expect(ariaNotifySpy.mock.calls[0]?.[0]).toContain('Human Heart');

    vi.advanceTimersByTime(500);
    await ctrl.announceAroundMe();
    expect(ariaNotifySpy).toHaveBeenCalledTimes(2);
    expect(ariaNotifySpy.mock.calls[1]?.[0]).toMatch(/o'clock:/);

    vi.advanceTimersByTime(500);
    ctrl.stepPerceptualRegion(1);
    expect(ariaNotifySpy).toHaveBeenCalledTimes(3);
    expect(ariaNotifySpy.mock.calls[2]?.[0]).toMatch(/1 of 2/);

    vi.advanceTimersByTime(500);
    ctrl.startGuidedTour();
    expect(ariaNotifySpy).toHaveBeenCalledTimes(4);
    ctrl.stopGuidedTour();

    vi.advanceTimersByTime(1_000);
    ctrl.announceZoomCue(2, 'zoom');
    expect(ariaNotifySpy).toHaveBeenCalledTimes(5);
    expect(ariaNotifySpy.mock.calls[4]?.[0]).toBe('2x');

    // 2. While microphone is listening, channel:'canvas' must suppress ALL 5 (zero mic bleed).
    ariaNotifySpy.mockClear();
    vi.advanceTimersByTime(1_000);
    useVoiceStore.getState().setListening(true);

    await ctrl.speakOverview();
    await ctrl.announceAroundMe();
    ctrl.stepPerceptualRegion(1);
    ctrl.startGuidedTour();
    ctrl.stopGuidedTour();
    ctrl.announceZoomCue(4, 'zoom');

    expect(ariaNotifySpy).not.toHaveBeenCalled();
  });
});

describe('Voice 1x / 3x zoom target geometry (computeVoiceZoomViewBox)', () => {
  const baseViewBox = { x: 0, y: 0, width: 900, height: 900 };
  const sampleRegions = createSamplePlate().livingAid.regions;

  it('centers 3x viewBox by precedence: regionId/regionName -> centerNorm -> last pointer on currentViewBox -> center, clamped inside baseViewBox', () => {
    // (a) regionId takes precedence over regionName & centerNorm -> centers on Left ventricle (520, 530)
    const byId = computeVoiceZoomViewBox(3, {
      baseViewBox,
      currentViewBox: baseViewBox,
      regions: sampleRegions,
      target: {
        regionId: 'LEFT-VENTRICLE',
        regionName: 'aorta',
        centerNorm: { x: 0.1, y: 0.1 },
      },
      latestPointerNorm: { x: 0.9, y: 0.9 },
    });
    expect(byId.focusedRegionLabel).toBe('Left ventricle');
    expect(byId.viewBox).toEqual({ x: 370, y: 380, width: 300, height: 300 });

    // (b) regionName case-insensitive substring match -> centers on region centroid (290, 260)
    const byName = computeVoiceZoomViewBox(3, {
      baseViewBox,
      currentViewBox: baseViewBox,
      regions: sampleRegions,
      target: { regionName: 'aor' },
      latestPointerNorm: { x: 0.9, y: 0.9 },
    });
    expect(byName.focusedRegionLabel).toBe('Aorta');
    expect(byName.viewBox).toEqual({ x: 140, y: 110, width: 300, height: 300 });

    // (c) centerNorm fallback -> clamped at right/top corner so viewBox never escapes baseViewBox
    const byNormClamped = computeVoiceZoomViewBox(3, {
      baseViewBox,
      currentViewBox: baseViewBox,
      regions: sampleRegions,
      target: { centerNorm: { x: 0.99, y: 0.02 } },
      latestPointerNorm: null,
    });
    expect(byNormClamped.focusedRegionLabel).toBeUndefined();
    expect(byNormClamped.viewBox).toEqual({ x: 600, y: 0, width: 300, height: 300 });

    // (d) latestPointerNorm fallback maps onto currentViewBox (not baseViewBox)
    const byPointer = computeVoiceZoomViewBox(3, {
      baseViewBox,
      currentViewBox: { x: 0, y: 0, width: 300, height: 300 },
      regions: sampleRegions,
      latestPointerNorm: { x: 0.5, y: 0.5 },
    });
    expect(byPointer.viewBox).toEqual({ x: 0, y: 0, width: 300, height: 300 });

    // (e) no target & no pointer -> center of baseViewBox; factor 1 -> exact baseViewBox reset
    const byCenter = computeVoiceZoomViewBox(3, {
      baseViewBox,
      currentViewBox: baseViewBox,
      regions: sampleRegions,
      latestPointerNorm: null,
    });
    expect(byCenter.viewBox).toEqual({ x: 300, y: 300, width: 300, height: 300 });
    expect(
      computeVoiceZoomViewBox(1, {
        baseViewBox,
        currentViewBox: byCenter.viewBox,
        regions: sampleRegions,
        latestPointerNorm: { x: 0.1, y: 0.1 },
      })
    ).toEqual({ viewBox: baseViewBox });
  });
});
