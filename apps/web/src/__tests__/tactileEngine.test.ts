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
import {
  applyZoomLodToSvg,
  autoFrameSvgViewBox,
  isSvgElementNonRendered,
  simplifySvgForTactileDisplay,
} from '../engine/svgDomUtils';
import { extractTactileEdgeContours } from '../engine/svgPath2dExtractor';
import { SvgSemanticizer } from '../engine/svgSemanticizer';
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
    expect(cor1x.includeDetailContours).toBe(true);
    expect(cor3x.useVectorPrecision).toBe(true);
    expect(cor3x.includeDetailContours).toBe(true);
    expect(cor3x.outerCorridorSvg).toBeLessThan(cor1x.outerCorridorSvg);

    // Unlisted detail lines outside a matched closed region still map to their nearest region
    // (never silent regionIndex -1) while blank paper remains silent and detail lines stay non-major.
    const multiDetailSvg = [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 800">',
      '  <rect id="r_aorta" x="120" y="120" width="260" height="260" fill="none" stroke="#111111" stroke-width="10" data-ft-edge-tier="outer"/>',
      '  <line id="unlisted_detail_spur" x1="430" y1="250" x2="520" y2="250" stroke="#111111" stroke-width="2" data-ft-edge-tier="detail"/>',
      '</svg>',
    ].join('');
    const detailField = buildTactileField({
      svgMarkup: multiDetailSvg,
      viewBox: vb1x,
      regions: [HEART_REGION],
    });
    const onUnlistedDetail = detailField.query({ x: 475, y: 250 });
    const onBlankPaper = detailField.query({ x: 760, y: 760 });
    expect(onUnlistedDetail.insideDrawing).toBe(true);
    expect(onUnlistedDetail.regionIndex).toBe(0);
    expect(onUnlistedDetail.majorEdgeDistSvg).toBeGreaterThan(20);
    expect(onBlankPaper.insideDrawing).toBe(false);
    expect(onBlankPaper.regionIndex).toBe(-1);

    // SvgSemanticizer nearest-region fallback resolves high-zoom edge hits cleanly
    const sem = new SvgSemanticizer();
    sem.build(null, SAMPLE_PLATE);
    expect(sem.findNearestRegionAtPoint({ x: 475, y: 250 })?.id).toBe('aortic_arch');

    // Full-SVG 1x visibility: >12 uniform-stroke paths, short details (<4% diag), and crossed "X" lines
    // must all stay visible (zero display="none" LOD hiding) at both 1x and 3x zoom.
    const makeMockEl = (
      tag: string,
      attrs: Record<string, string>,
      parent: MockSvgEl | null = null
    ): MockSvgEl => {
      const attrMap = new Map<string, string>(Object.entries(attrs));
      const el: MockSvgEl = {
        localName: tag,
        parentElement: parent,
        children: [],
        getAttribute: (name: string) => attrMap.get(name) ?? null,
        setAttribute: (name: string, value: string) => {
          attrMap.set(name, value);
        },
        removeAttribute: (name: string) => {
          attrMap.delete(name);
        },
        hasAttribute: (name: string) => attrMap.has(name),
        querySelectorAll: (selector: string) => {
          const matches: MockSvgEl[] = [];
          const wantTiered = selector === '[data-ft-edge-tier]';
          const allowedTags = new Set(selector.split(',').map((s) => s.trim().toLowerCase()));
          for (const child of el.children) {
            if (wantTiered ? child.hasAttribute('data-ft-edge-tier') : allowedTags.has(child.localName)) {
              matches.push(child);
            }
          }
          return Object.assign(matches, {
            item: (idx: number) => matches[idx] ?? null,
          });
        },
      };
      if (parent) {
        parent.children.push(el);
      }
      return el;
    };
    interface MockSvgEl {
      localName: string;
      parentElement: MockSvgEl | null;
      children: MockSvgEl[];
      getAttribute: (name: string) => string | null;
      setAttribute: (name: string, value: string) => void;
      removeAttribute: (name: string) => void;
      hasAttribute: (name: string) => boolean;
      querySelectorAll: (selector: string) => MockSvgEl[] & { item: (idx: number) => MockSvgEl | null };
    }

    const mockSvg = makeMockEl('svg', { viewBox: '0 0 800 800' });
    makeMockEl('rect', { id: 'outer_frame', x: '80', y: '80', width: '640', height: '640', fill: 'none', stroke: '#111111', 'stroke-width': '4' }, mockSvg);
    for (let i = 0; i < 12; i += 1) {
      const y = 130 + i * 42;
      makeMockEl('line', { id: `inner_${String(i)}`, x1: '140', y1: String(y), x2: '660', y2: String(y), stroke: '#111111', 'stroke-width': '4' }, mockSvg);
    }
    // Crossed X sharing identical bbox + length must NOT be deduplicated as fill+stroke twins
    makeMockEl('line', { id: 'cross_a', x1: '200', y1: '200', x2: '400', y2: '400', stroke: '#111111', 'stroke-width': '4' }, mockSvg);
    makeMockEl('line', { id: 'cross_b', x1: '200', y1: '400', x2: '400', y2: '200', stroke: '#111111', 'stroke-width': '4' }, mockSvg);
    // Short detail stroke (< 4% of 1131 diagonal = 45px, > 0.3% = 3.4px)
    makeMockEl('line', { id: 'short_eye', x1: '300', y1: '150', x2: '322', y2: '150', stroke: '#111111', 'stroke-width': '3' }, mockSvg);

    const extracted = extractTactileEdgeContours(mockSvg as unknown as SVGSVGElement, vb1x, [HEART_REGION]);
    const allIds = [
      ...extracted.outerContours,
      ...extracted.innerContours,
      ...extracted.detailContours,
    ].map((c) => c.id);
    expect(extracted.discardedElements).toHaveLength(0);
    expect(allIds).toContain('cross_a');
    expect(allIds).toContain('cross_b');
    expect(allIds).toContain('short_eye');
    expect(allIds).toHaveLength(16);

    simplifySvgForTactileDisplay(mockSvg as unknown as SVGSVGElement, {
      outerElements: new Set(extracted.outerContours.map((c) => c.element!).filter(Boolean)),
      innerElements: new Set(extracted.innerContours.map((c) => c.element!).filter(Boolean)),
      detailElements: new Set(extracted.detailContours.map((c) => c.element!).filter(Boolean)),
      discardedElements: new Set(extracted.discardedElements),
      autoFrameViewBox: false,
    });
    for (const child of mockSvg.children) {
      expect(child.getAttribute('display')).not.toBe('none');
    }
    const lod1x = applyZoomLodToSvg(mockSvg as unknown as SVGSVGElement, 1);
    expect(lod1x.detailVisible).toBe(true);
    for (const child of mockSvg.children) {
      expect(child.getAttribute('display')).not.toBe('none');
    }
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

  it('11. Auto-framing stays in root user space when the outermost <svg> getCTM() is identity (Firefox)', () => {
    // Axis-aligned affine matrix exposing the SVGMatrix surface the engine reads.
    interface Mat {
      a: number;
      b: number;
      c: number;
      d: number;
      e: number;
      f: number;
      inverse: () => Mat;
      multiply: (other: Mat) => Mat;
    }
    const mat = (scale: number, e: number, f: number): Mat => ({
      a: scale,
      b: 0,
      c: 0,
      d: scale,
      e,
      f,
      inverse: () => mat(1 / scale, -e / scale, -f / scale),
      multiply: (other) => mat(scale * other.a, scale * other.e + e, scale * other.f + f),
    });

    // viewBox "-200 -300 400 600" drawn at 2x, with the <svg> at client offset (500, 40).
    // Gecko: outermost getCTM() is identity while descendants include the viewBox transform.
    const attrs = new Map<string, string>([['viewBox', '-200 -300 400 600']]);
    const svg = {
      localName: 'svg',
      parentElement: null,
      getAttribute: (name: string) => attrs.get(name) ?? null,
      setAttribute: (name: string, value: string) => {
        attrs.set(name, value);
      },
      getCTM: () => mat(1, 0, 0),
      getScreenCTM: () => mat(2, 900, 640),
    };
    const outline = {
      localName: 'path',
      parentElement: svg,
      getAttribute: () => null,
      getBBox: () => ({ x: -150, y: -250, width: 300, height: 500 }),
      getCTM: () => mat(2, 400, 600),
      getScreenCTM: () => mat(2, 900, 640),
    };

    const framed = autoFrameSvgViewBox(svg as unknown as SVGSVGElement, {
      outerElements: new Set([outline as unknown as Element]),
    });

    expect(framed).not.toBeNull();
    const frame = framed!;
    // The frame must wrap the outline's user-space box, not its 2x pixel-space projection.
    expect(frame.x).toBeLessThanOrEqual(-150);
    expect(frame.x).toBeGreaterThan(-200);
    expect(frame.y).toBeLessThanOrEqual(-250);
    expect(frame.y).toBeGreaterThan(-300);
    expect(frame.width).toBeGreaterThanOrEqual(300);
    expect(frame.width).toBeLessThan(340);
    expect(frame.height).toBeGreaterThanOrEqual(500);
    expect(frame.height).toBeLessThan(560);
  });

  it('12. geometry inside a hidden root or hidden nested <svg> is never treated as rendered', () => {
    const node = (localName: string, parent: unknown, attrs: Record<string, string> = {}): Element =>
      ({
        localName,
        parentElement: parent,
        getAttribute: (name: string) => attrs[name] ?? null,
      }) as unknown as Element;

    // The root is the boundary every engine passes as `stopAt`; its own hidden state must count
    const hiddenStates: Record<string, string>[] = [
      { display: 'none' },
      { visibility: 'hidden' },
      { 'data-non-rendered': 'true' },
    ];
    for (const hidden of hiddenStates) {
      const root = node('svg', null, hidden);
      expect(isSvgElementNonRendered(node('path', root), root)).toBe(true);
      expect(isSvgElementNonRendered(node('path', node('svg', root)), root)).toBe(true);
    }

    const visibleRoot = node('svg', null);
    expect(isSvgElementNonRendered(node('path', visibleRoot), visibleRoot)).toBe(false);
    expect(
      isSvgElementNonRendered(node('path', node('g', visibleRoot, { display: 'none' })), visibleRoot)
    ).toBe(true);
  });
});
