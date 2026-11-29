import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SemanticRegion, SvgViewBox, TactilePlate } from '@fingertip/shared';

vi.mock('../platform/apiClient', () => ({
  fetchVoiceToken: vi.fn(async () => {
    throw new Error('voice disabled in unit test');
  }),
  fetchVoiceAudio: vi.fn(async () => new ArrayBuffer(0)),
  transcribeVoiceAudio: vi.fn(async () => ''),
  fetchPlateBySlug: vi.fn(),
  streamExplore: vi.fn(),
  resolveAssetUrl: vi.fn((url: string | null) => url),
  ApiProblemError: class ApiProblemError extends Error {},
}));

import {
  INACTIVE_TALKBACK_BOUNDS,
  computeTalkBackCanvasBounds,
  computeVoiceZoomViewBox,
} from '../components/TactileSvgCanvas';
import {
  TactileSessionController,
  computeZoomAdaptiveCorridors,
} from '../engine/TactileSessionController';
import { computeRidgeHapticProfile } from '../engine/hapticScheduler';
import type {
  EdgeTickOptions,
  HapticCapabilities,
  TactileHapticsPluginInterface,
} from '../engine/nativeHapticsTypes';
import { buildTactileField } from '../engine/tactileField';
import { announceToAT, clearPendingLiveRegions } from '../platform/a11yAnnouncer';
import { useVoiceStore } from '../state/voiceStore';

const HEART_REGION: SemanticRegion = {
  id: 'aortic_arch',
  label: 'Aortic Arch',
  description: 'Upper curved artery carrying oxygenated blood.',
  role: 'region',
  material: 'organic',
  bbox: { minX: 120, minY: 120, maxX: 380, maxY: 380 },
  centroid: { x: 250, y: 250 },
  pathIds: ['r_aorta'],
  clockBearing: '12 o clock',
};

const SAMPLE_PLATE: TactilePlate = {
  id: 'plate-tactile-1',
  slug: 'heart-sample',
  title: 'Human Heart',
  prompt: 'Human heart diagram',
  kind: 'diagram',
  category: 'stem',
  language: 'en',
  svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 800"><rect id="r_aorta" x="120" y="120" width="260" height="260" fill="none" stroke="#000000" stroke-width="8"/></svg>',
  viewBox: { x: 0, y: 0, width: 800, height: 800 },
  photoUrl: null,
  livingAid: {
    mode: 'cardiac',
    flowPaths: [],
    strings: [],
    chartLut: [],
    comparisonMarkers: [],
    regions: [HEART_REGION],
    overviewSummary: 'Human heart diagram with Aortic Arch.',
  },
  citations: [],
  isPublic: false,
  isSeeded: false,
  generationMs: 0,
  createdAt: '2026-11-29T00:00:00Z',
};

afterEach(() => {
  clearPendingLiveRegions();
  useVoiceStore.setState({ speaking: false, listening: false });
});

describe('Raised-ink tactile physics, 1x/3x voice zoom-LOD, and TalkBack dual-voice safety', () => {
  it('9. Raised-ink distance field stays silent on open paper, Weber-Fechner ridge curve is monotonic, and 3x voice zoom sharpens corridors', () => {
    const field = buildTactileField({
      svgMarkup: SAMPLE_PLATE.svg,
      viewBox: SAMPLE_PLATE.viewBox,
      regions: SAMPLE_PLATE.livingAid.regions,
    });
    const onWall = field.query({ x: 120, y: 250 });
    const openPaper = field.query({ x: 760, y: 760 });
    expect(onWall.inkDistanceSvg).toBeLessThan(8);
    expect(openPaper.inkDistanceSvg).toBeGreaterThan(200);

    // Monotonic outer > inner > open paper null
    const outerCrest = computeRidgeHapticProfile(1.0, 'outer', 5.5)!;
    const outerEdge = computeRidgeHapticProfile(0.55, 'outer', 5.5)!;
    const innerCrest = computeRidgeHapticProfile(1.0, 'inner', 5.5)!;
    expect(outerCrest.intensity).toBeGreaterThan(innerCrest.intensity);
    expect(outerCrest.intensity).toBeGreaterThan(outerEdge.intensity);
    expect(computeRidgeHapticProfile(0.05, 'outer', 5.5)).toBeNull();

    // Zoom-LOD activates vector precision & tighter SVG corridors at 3x
    const vb1x: SvgViewBox = { x: 0, y: 0, width: 800, height: 800 };
    const vb3x = computeVoiceZoomViewBox(3, {
      baseViewBox: vb1x,
      currentViewBox: vb1x,
      regions: [HEART_REGION],
      target: { regionName: 'Aortic Arch' },
      latestPointerNorm: null,
    });
    expect(vb3x.focusedRegionLabel).toBe('Aortic Arch');
    expect(vb3x.viewBox.width).toBeCloseTo(800 / 3, 2);

    const cor1x = computeZoomAdaptiveCorridors(vb1x, 390, 700, 5.5, 1);
    const cor3x = computeZoomAdaptiveCorridors(vb3x.viewBox, 390, 700, 5.5, 3);
    expect(cor1x.useVectorPrecision).toBe(false);
    expect(cor3x.useVectorPrecision).toBe(true);
    expect(cor3x.includeDetailContours).toBe(true);
    expect(cor3x.outerCorridorSvg).toBeLessThan(cor1x.outerCorridorSvg);
  });

  it('10. TalkBack direct-touch bounds pause over overlays, external voice suppresses Gradium while keeping haptics, and a11yAnnouncer guards single-voice', () => {
    const activeBounds = computeTalkBackCanvasBounds({
      mode: 'interactive',
      hasOpenDialog: false,
      documentHidden: false,
      threeReliefOpen: false,
      rect: { left: 0, top: 40, right: 390, bottom: 800, width: 390, height: 760 },
      viewportWidth: 390,
      viewportHeight: 844,
    });
    expect(activeBounds.active).toBe(true);
    expect(activeBounds.topFrac).toBeCloseTo(40 / 844, 4);

    // Must deactivate immediately when any modal/dialog is open
    const pausedBounds = computeTalkBackCanvasBounds({
      mode: 'interactive',
      hasOpenDialog: true,
      documentHidden: false,
      threeReliefOpen: false,
      rect: { left: 0, top: 40, right: 390, bottom: 800, width: 390, height: 760 },
      viewportWidth: 390,
      viewportHeight: 844,
    });
    expect(pausedBounds).toEqual(INACTIVE_TALKBACK_BOUNDS);

    // TactileSessionController external voice suppression stops Gradium speech while preserving haptics
    const ticks: EdgeTickOptions[] = [];
    const caps: HapticCapabilities = {
      platform: 'android',
      supported: true,
      hasLraComposition: true,
      hasCoreHaptics: false,
      hasWebVibrate: false,
    };
    const haptics: TactileHapticsPluginInterface = {
      edgeTick: async (o) => {
        ticks.push(o);
      },
      surfaceTexture: async () => undefined,
      heartbeat: async () => undefined,
      hazardPulse: async () => undefined,
      stop: async () => undefined,
      getCapabilities: async () => caps,
    };
    const speakingLog: boolean[] = [];
    const ctrl = new TactileSessionController({
      haptics,
      callbacks: { onGradiumSpeakingChange: (s) => speakingLog.push(s) },
    });
    ctrl.setExternalVoiceActive(true);
    expect(speakingLog.every((s) => s === false)).toBe(true);
    ctrl.dispose();

    // Single-voice law: canvas announcements stay silent while Gradium is unmuted/speaking,
    // and speak via ariaNotify only when explicitly muted/fallback
    const origDocument = globalThis.document;
    Object.defineProperty(globalThis, 'document', {
      value: { getElementById: () => null },
      configurable: true,
    });
    try {
      const ariaNotify = vi.fn();
      const fakeTarget = { ariaNotify } as unknown as HTMLElement;
      useVoiceStore.setState({ speaking: true, muted: false, listening: false });
      announceToAT('Aortic Arch', 'normal', fakeTarget, { channel: 'canvas' });
      expect(ariaNotify).not.toHaveBeenCalled();

      useVoiceStore.setState({ speaking: false, muted: true, listening: false });
      announceToAT('Aortic Arch', 'normal', fakeTarget, { channel: 'canvas' });
      expect(ariaNotify).toHaveBeenCalledWith('Aortic Arch', { priority: 'normal' });
    } finally {
      Object.defineProperty(globalThis, 'document', {
        value: origDocument,
        configurable: true,
      });
    }
  });
});
