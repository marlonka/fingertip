import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  HapticTelemetryKind,
  SemanticRegion,
  SvgViewBox,
  TactilePlate,
} from '@fingertip/shared';

vi.mock('../platform/apiClient', () => ({
  fetchVoiceToken: vi.fn(async () => {
    throw new Error('voice disabled in unit test');
  }),
  fetchVoiceAudio: vi.fn(async () => new ArrayBuffer(0)),
  transcribeVoiceAudio: vi.fn(async () => ''),
  converseVoice: vi.fn(),
  fetchPlateBySlug: vi.fn(),
  streamExplore: vi.fn(),
  ApiProblemError: class ApiProblemError extends Error {},
}));

import {
  TactileSessionController,
  type TactilePointerTelemetry,
} from '../engine/TactileSessionController';
import type {
  EdgeTickOptions,
  HapticCapabilities,
  TactileHapticsPluginInterface,
} from '../engine/nativeHapticsTypes';
import { usePlateStore } from '../state/plateStore';
import { useVoiceStore } from '../state/voiceStore';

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
  querySelectorAll(selector: string): MockSvgNode[] & { item(index: number): MockSvgNode | null };
}

interface MockSvgRoot extends MockSvgNode {
  readonly viewBox: { baseVal: SvgViewBox };
  getBoundingClientRect(): DOMRect;
  getScreenCTM(): { inverse(): { a: number; b: number; c: number; d: number; e: number; f: number } };
  createSVGPoint(): {
    x: number;
    y: number;
    matrixTransform(m: { a: number; b: number; c: number; d: number; e: number; f: number }): {
      x: number;
      y: number;
    };
  };
  addEventListener(type: string, listener: EventListener): void;
  removeEventListener(type: string, listener: EventListener): void;
  dispatchPointer(type: string, pointerId: number, clientX: number, clientY: number): void;
  setPointerCapture(pointerId: number): void;
  hasPointerCapture(pointerId: number): boolean;
  releasePointerCapture(pointerId: number): void;
  svgToClient(svgX: number, svgY: number): { clientX: number; clientY: number };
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
      const matchAll = selector.trim() === '*';
      const wanted = new Set(
        selector
          .split(',')
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean)
      );
      const matches: MockSvgNode[] = [];
      const walk = (parent: MockSvgNode): void => {
        for (const child of parent.childList) {
          if (matchAll || wanted.has(child.localName.toLowerCase())) {
            matches.push(child);
          }
          walk(child);
        }
      };
      walk(node);
      return Object.assign(matches, {
        item(index: number) {
          return matches.at(index) ?? null;
        },
      });
    },
  };
  for (const child of childNodes) {
    child.parentElement = node;
  }
  return node;
}

function createMockSvgRoot(children: MockSvgNode[], rectSize = 400): MockSvgRoot {
  const base = createMockSvgNode('svg', { viewBox: '0 0 800 800' }, children);
  let activeVb: SvgViewBox = { x: 0, y: 0, width: 800, height: 800 };
  const listeners = new Map<string, Set<EventListener>>();
  const captured = new Set<number>();

  const parseViewBox = (raw: string): void => {
    const parts = raw
      .trim()
      .split(/[\s,]+/)
      .map(Number);
    if (parts.length === 4 && parts.every(Number.isFinite) && parts[2]! > 0 && parts[3]! > 0) {
      activeVb = { x: parts[0]!, y: parts[1]!, width: parts[2]!, height: parts[3]! };
    }
  };

  const origSetAttribute = base.setAttribute.bind(base);
  const root: MockSvgRoot = {
    ...base,
    setAttribute(name: string, value: string) {
      origSetAttribute(name, value);
      if (name === 'viewBox') {
        parseViewBox(value);
      }
    },
    viewBox: {
      get baseVal() {
        return activeVb;
      },
    },
    getBoundingClientRect() {
      return {
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        right: rectSize,
        bottom: rectSize,
        width: rectSize,
        height: rectSize,
        toJSON: () => ({}),
      } as DOMRect;
    },
    getScreenCTM() {
      const scaleX = activeVb.width / rectSize;
      const scaleY = activeVb.height / rectSize;
      return {
        inverse: () => ({
          a: scaleX,
          b: 0,
          c: 0,
          d: scaleY,
          e: activeVb.x,
          f: activeVb.y,
        }),
      };
    },
    createSVGPoint() {
      return {
        x: 0,
        y: 0,
        matrixTransform(m) {
          return {
            x: this.x * m.a + this.y * m.c + m.e,
            y: this.x * m.b + this.y * m.d + m.f,
          };
        },
      };
    },
    addEventListener(type: string, listener: EventListener) {
      let bucket = listeners.get(type);
      if (!bucket) {
        bucket = new Set();
        listeners.set(type, bucket);
      }
      bucket.add(listener);
    },
    removeEventListener(type: string, listener: EventListener) {
      listeners.get(type)?.delete(listener);
    },
    dispatchPointer(type: string, pointerId: number, clientX: number, clientY: number) {
      const bucket = listeners.get(type);
      if (!bucket) {
        return;
      }
      const event = {
        type,
        pointerId,
        clientX,
        clientY,
        preventDefault: vi.fn(),
      } as unknown as PointerEvent;
      for (const listener of [...bucket]) {
        listener(event);
      }
    },
    setPointerCapture(pointerId: number) {
      captured.add(pointerId);
    },
    hasPointerCapture(pointerId: number) {
      return captured.has(pointerId);
    },
    releasePointerCapture(pointerId: number) {
      captured.delete(pointerId);
    },
    svgToClient(svgX: number, svgY: number) {
      return {
        clientX: ((svgX - activeVb.x) / activeVb.width) * rectSize,
        clientY: ((svgY - activeVb.y) / activeVb.height) * rectSize,
      };
    },
  };

  for (const child of children) {
    child.parentElement = root;
  }
  return root;
}

function createRecordingHaptics(): {
  plugin: TactileHapticsPluginInterface;
  ticks: EdgeTickOptions[];
  getStopCount: () => number;
} {
  const ticks: EdgeTickOptions[] = [];
  let stopCount = 0;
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
    stop: async () => {
      stopCount += 1;
    },
    getCapabilities: async () => caps,
  };
  return { plugin, ticks, getStopCount: () => stopCount };
}

function createHeartFixture(): { svg: MockSvgRoot; plate: TactilePlate } {
  // Indented top cleft at (320, 320) keeps an outer silhouette wall well inside the screen bezel gutter.
  const outerBox = createMockSvgNode('path', {
    id: 'heart_outline',
    d: 'M 200 200 L 320 320 L 600 200 L 600 600 L 200 600 Z',
    stroke: '#111111',
    'stroke-width': '10',
    fill: 'none',
  });
  const innerSeptum = createMockSvgNode('line', {
    id: 'septum_line',
    x1: '400',
    y1: '300',
    x2: '400',
    y2: '560',
    stroke: '#111111',
    'stroke-width': '3',
  });
  const svg = createMockSvgRoot([outerBox, innerSeptum]);

  const aorta: SemanticRegion = {
    id: 'aorta',
    label: 'Aorta',
    description: 'Main artery curving out of the left ventricle.',
    role: 'region',
    material: 'organic',
    bbox: { minX: 200, minY: 200, maxX: 350, maxY: 600 },
    centroid: { x: 275, y: 400 },
    pathIds: ['heart_outline'],
  };
  const rightVentricle: SemanticRegion = {
    id: 'right-ventricle',
    label: 'Right ventricle',
    description: 'Lower chamber pumping blood toward the lungs.',
    role: 'region',
    material: 'organic',
    bbox: { minX: 380, minY: 200, maxX: 600, maxY: 600 },
    centroid: { x: 490, y: 400 },
    pathIds: ['heart_outline', 'septum_line'],
  };

  const plate: TactilePlate = {
    id: 'plate-heart-hover',
    slug: 'human-heart',
    title: 'Human Heart',
    prompt: 'Human heart cross-section',
    kind: 'diagram',
    category: 'stem',
    language: 'en',
    svg: '<svg viewBox="0 0 800 800"></svg>',
    viewBox: { x: 0, y: 0, width: 800, height: 800 },
    photoUrl: null,
    livingAid: {
      mode: 'static',
      flowPaths: [],
      strings: [],
      chartLut: [],
      comparisonMarkers: [],
      regions: [aorta, rightVentricle],
      overviewSummary: 'Cross-section of the human heart.',
    },
    citations: [],
    isPublic: true,
    isSeeded: true,
    generationMs: 0,
    createdAt: '2026-11-28T00:00:00Z',
  };

  return { svg, plate };
}

describe('TactileSessionController external TalkBack direct-hover stream', () => {
  let windowListeners: Map<string, Set<EventListener>>;
  let documentListeners: Map<string, Set<EventListener>>;
  let docHidden = false;
  let controller: TactileSessionController | null = null;

  const dispatchWindowEvent = (type: string): void => {
    for (const listener of [...(windowListeners.get(type) ?? [])]) {
      listener({ type } as Event);
    }
  };

  const dispatchDocumentEvent = (type: string): void => {
    for (const listener of [...(documentListeners.get(type) ?? [])]) {
      listener({ type } as Event);
    }
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-28T12:00:00Z'));
    // Advance past t=0 so HapticScheduler's initial lastFireMs=0 lockout window is open.
    vi.advanceTimersByTime(1_000);
    docHidden = false;
    windowListeners = new Map();
    documentListeners = new Map();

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
      innerWidth: 400,
      innerHeight: 800,
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      setInterval: globalThis.setInterval.bind(globalThis),
      clearInterval: globalThis.clearInterval.bind(globalThis),
      addEventListener: (type: string, listener: EventListener) => {
        let bucket = windowListeners.get(type);
        if (!bucket) {
          bucket = new Set();
          windowListeners.set(type, bucket);
        }
        bucket.add(listener);
      },
      removeEventListener: (type: string, listener: EventListener) => {
        windowListeners.get(type)?.delete(listener);
      },
    });
    vi.stubGlobal('document', {
      get hidden() {
        return docHidden;
      },
      get visibilityState() {
        return docHidden ? 'hidden' : 'visible';
      },
      addEventListener: (type: string, listener: EventListener) => {
        let bucket = documentListeners.get(type);
        if (!bucket) {
          bucket = new Set();
          documentListeners.set(type, bucket);
        }
        bucket.add(listener);
      },
      removeEventListener: (type: string, listener: EventListener) => {
        documentListeners.get(type)?.delete(listener);
      },
    });
  });

  afterEach(() => {
    controller?.dispose();
    controller = null;
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('routes external hover through SVG mapping, 2-tier ridge haptics, dwell narration, 120Hz telemetry, and idempotent end cleanup', () => {
    const { svg, plate } = createHeartFixture();
    const haptics = createRecordingHaptics();
    const frames: TactilePointerTelemetry[] = [];
    const regionChanges: Array<string | null> = [];
    const spoken: Array<{ regionId: string; tier: 'label' | 'detail' }> = [];
    const hapticEvents: Array<{ kind: HapticTelemetryKind; intensity: number }> = [];

    controller = new TactileSessionController({
      haptics: haptics.plugin,
      callbacks: {
        onPointerFrame: (frame) => frames.push(frame),
        onRegionChange: (region) => regionChanges.push(region?.id ?? null),
        onRegionSpeak: (region, tier) => spoken.push({ regionId: region.id, tier }),
        onHapticEvent: (kind, intensity) => hapticEvents.push({ kind, intensity }),
      },
    });
    controller.attach(svg as unknown as SVGSVGElement, plate);

    // 1. Touch down via external hover directly on the outer silhouette cleft inside Aorta (svg 320, 320)
    const onOuterAorta = svg.svgToClient(320, 320);
    controller.handleExternalHoverPoint('start', onOuterAorta.clientX, onOuterAorta.clientY);

    expect(frames).toHaveLength(1);
    expect(frames[0]).toMatchObject({
      active: true,
      regionId: 'aorta',
      edgeTier: 'outer',
    });
    expect(frames[0]!.svgX).toBeCloseTo(320, 1);
    expect(frames[0]!.svgY).toBeCloseTo(320, 1);
    expect(haptics.ticks).toHaveLength(1);
    expect(haptics.ticks[0]).toMatchObject({ intensity: 1.0, durationMs: 65, tier: 'outer' });
    expect(regionChanges.at(-1)).toBe('aorta');
    expect(hapticEvents.at(-1)).toEqual({ kind: 'edge', intensity: 1.0 });

    // 2. Dwelling under external hover triggers BOTH prompt label (55ms) and detail narration (650ms)
    vi.advanceTimersByTime(60);
    expect(spoken).toEqual([{ regionId: 'aorta', tier: 'label' }]);
    vi.advanceTimersByTime(620);
    expect(spoken).toEqual([
      { regionId: 'aorta', tier: 'label' },
      { regionId: 'aorta', tier: 'detail' },
    ]);

    // 3. Move slowly across inner septum line into Right ventricle (svg 400, 400)
    vi.advanceTimersByTime(500);
    const onInnerSeptum = svg.svgToClient(400, 400);
    controller.handleExternalHoverPoint('move', onInnerSeptum.clientX, onInnerSeptum.clientY);

    expect(frames.at(-1)).toMatchObject({
      active: true,
      regionId: 'right-ventricle',
      edgeTier: 'inner',
    });
    expect(haptics.ticks.at(-1)?.tier).toBe('inner');
    expect(regionChanges.at(-1)).toBe('right-ventricle');

    // 4. Lift finger ('end') BEFORE dwell fires: hides yellow dot, stops haptics, cancels pending dwell speech
    const stopsBeforeEnd = haptics.getStopCount();
    const spokenCountBeforeEnd = spoken.length;
    controller.handleExternalHoverPoint('end', onInnerSeptum.clientX, onInnerSeptum.clientY);

    expect(haptics.getStopCount()).toBe(stopsBeforeEnd + 1);
    expect(frames.at(-1)).toMatchObject({
      active: false,
      velocityPxPerSec: 0,
      nearEdge: false,
      edgeTier: null,
    });
    vi.advanceTimersByTime(1_000);
    expect(spoken).toHaveLength(spokenCountBeforeEnd);

    // 5. Duplicate 'end' is strictly idempotent (no duplicate telemetry or stop calls)
    const framesAfterEnd = frames.length;
    const stopsAfterEnd = haptics.getStopCount();
    controller.handleExternalHoverPoint('end', onInnerSeptum.clientX, onInnerSeptum.clientY);
    expect(frames).toHaveLength(framesAfterEnd);
    expect(haptics.getStopCount()).toBe(stopsAfterEnd);
  });

  it('promotes slide-in move without prior start, ignores non-finite start/move coords, and finalizes end even with non-finite coords', () => {
    const { svg, plate } = createHeartFixture();
    const haptics = createRecordingHaptics();
    const frames: TactilePointerTelemetry[] = [];
    const spoken: Array<{ regionId: string; tier: 'label' | 'detail' }> = [];

    controller = new TactileSessionController({
      haptics: haptics.plugin,
      callbacks: {
        onPointerFrame: (frame) => frames.push(frame),
        onRegionSpeak: (region, tier) => spoken.push({ regionId: region.id, tier }),
      },
    });
    controller.attach(svg as unknown as SVGSVGElement, plate);

    // Non-finite coords on start/move must be rejected without mutating state
    controller.handleExternalHoverPoint('start', Number.NaN, 200);
    controller.handleExternalHoverPoint('move', 200, Number.POSITIVE_INFINITY);
    expect(frames).toHaveLength(0);
    expect(haptics.ticks).toHaveLength(0);

    // Sliding directly into the canvas ('move' without prior 'start') promotes seamlessly
    const onOuterAorta = svg.svgToClient(320, 320);
    controller.handleExternalHoverPoint('move', onOuterAorta.clientX, onOuterAorta.clientY);

    expect(frames).toHaveLength(1);
    expect(frames[0]).toMatchObject({ active: true, regionId: 'aorta', edgeTier: 'outer' });
    expect(haptics.ticks).toHaveLength(1);
    expect(haptics.ticks[0]).toMatchObject({ intensity: 1.0, durationMs: 65, tier: 'outer' });

    vi.advanceTimersByTime(60);
    expect(spoken).toEqual([{ regionId: 'aorta', tier: 'label' }]);

    // Even if native bridge sends NaN coords on 'end', active hover must still finalize cleanly
    const stopsBeforeEnd = haptics.getStopCount();
    controller.handleExternalHoverPoint('end', Number.NaN, Number.NaN);
    expect(haptics.getStopCount()).toBe(stopsBeforeEnd + 1);
    expect(frames.at(-1)?.active).toBe(false);
  });

  it('enforces mutual exclusion between real DOM pointers and external hover in both directions', () => {
    const { svg, plate } = createHeartFixture();
    const haptics = createRecordingHaptics();
    const frames: TactilePointerTelemetry[] = [];
    const spoken: Array<{ regionId: string; tier: 'label' | 'detail' }> = [];

    controller = new TactileSessionController({
      haptics: haptics.plugin,
      callbacks: {
        onPointerFrame: (frame) => frames.push(frame),
        onRegionSpeak: (region, tier) => spoken.push({ regionId: region.id, tier }),
      },
    });
    controller.attach(svg as unknown as SVGSVGElement, plate);

    const aortaPt = svg.svgToClient(320, 320);
    const rvPt = svg.svgToClient(400, 400);

    // Direction 1: Active DOM pointer ignores external hover start/move AND is not killed by external end
    svg.dispatchPointer('pointerdown', 7, aortaPt.clientX, aortaPt.clientY);
    const framesAfterDomDown = frames.length;
    const ticksAfterDomDown = haptics.ticks.length;
    const stopsBeforeExt = haptics.getStopCount();

    controller.handleExternalHoverPoint('start', rvPt.clientX, rvPt.clientY);
    controller.handleExternalHoverPoint('move', rvPt.clientX, rvPt.clientY);
    controller.handleExternalHoverPoint('end', rvPt.clientX, rvPt.clientY);

    expect(frames).toHaveLength(framesAfterDomDown);
    expect(haptics.ticks).toHaveLength(ticksAfterDomDown);
    expect(haptics.getStopCount()).toBe(stopsBeforeExt);

    // DOM pointer remains active and keeps routing pointermove
    vi.advanceTimersByTime(200);
    svg.dispatchPointer('pointermove', 7, rvPt.clientX, rvPt.clientY);
    expect(frames.at(-1)).toMatchObject({ active: true, regionId: 'right-ventricle' });
    svg.dispatchPointer('pointerup', 7, rvPt.clientX, rvPt.clientY);
    expect(frames.at(-1)?.active).toBe(false);

    // Direction 2: Real DOM pointerdown while external hover is active cleanly finalizes external hover
    // without triggering a phantom double-tap detail announcement at the handoff point
    vi.advanceTimersByTime(500);
    spoken.length = 0;
    const stopsBeforeHandoff = haptics.getStopCount();

    controller.handleExternalHoverPoint('start', aortaPt.clientX, aortaPt.clientY);
    vi.advanceTimersByTime(20);
    svg.dispatchPointer('pointerdown', 9, aortaPt.clientX, aortaPt.clientY);

    // External hover finalized (stop called once for handoff) + no immediate double-tap 'detail' speech
    expect(haptics.getStopCount()).toBe(stopsBeforeHandoff + 1);
    expect(spoken).toEqual([]);
    expect(frames.at(-1)).toMatchObject({ active: true, regionId: 'aorta' });

    // Subsequent external hover moves stay suppressed while DOM pointer 9 owns the gesture
    const framesDuringDom = frames.length;
    controller.handleExternalHoverPoint('move', rvPt.clientX, rvPt.clientY);
    expect(frames).toHaveLength(framesDuringDom);
  });

  it.each([
    {
      name: 'window blur',
      trigger: (_ctrl: TactileSessionController) => dispatchWindowEvent('blur'),
    },
    {
      name: 'visibilitychange hidden',
      trigger: (_ctrl: TactileSessionController) => {
        docHidden = true;
        dispatchDocumentEvent('visibilitychange');
      },
    },
    {
      name: 'silenceAll()',
      trigger: (ctrl: TactileSessionController) => ctrl.silenceAll(),
    },
    {
      name: 'detach()',
      trigger: (ctrl: TactileSessionController) => ctrl.detach(),
    },
  ])(
    'cleans up active external hover on $name so audio/haptics/yellow dot/dwell never get stuck',
    ({ trigger }) => {
      const { svg, plate } = createHeartFixture();
      const haptics = createRecordingHaptics();
      const frames: TactilePointerTelemetry[] = [];
      const spoken: Array<{ regionId: string; tier: 'label' | 'detail' }> = [];

      controller = new TactileSessionController({
        haptics: haptics.plugin,
        callbacks: {
          onPointerFrame: (frame) => frames.push(frame),
          onRegionSpeak: (region, tier) => spoken.push({ regionId: region.id, tier }),
        },
      });
      controller.attach(svg as unknown as SVGSVGElement, plate);

      const aortaPt = svg.svgToClient(320, 320);
      controller.handleExternalHoverPoint('start', aortaPt.clientX, aortaPt.clientY);
      expect(frames.at(-1)?.active).toBe(true);

      const stopsBefore = haptics.getStopCount();
      trigger(controller);

      expect(haptics.getStopCount()).toBeGreaterThan(stopsBefore);
      expect(frames.at(-1)?.active).toBe(false);

      // Pending dwell speech from before cleanup must never fire
      vi.advanceTimersByTime(1_000);
      expect(spoken).toEqual([]);

      // Subsequent 'end' is a clean no-op because externalHoverActive was already reset
      const framesAfterCleanup = frames.length;
      const stopsAfterCleanup = haptics.getStopCount();
      controller.handleExternalHoverPoint('end', aortaPt.clientX, aortaPt.clientY);
      expect(frames).toHaveLength(framesAfterCleanup);
      expect(haptics.getStopCount()).toBe(stopsAfterCleanup);
    }
  );

  it('ignores external hover calls cleanly after dispose()', () => {
    const { svg, plate } = createHeartFixture();
    const haptics = createRecordingHaptics();
    const frames: TactilePointerTelemetry[] = [];

    controller = new TactileSessionController({
      haptics: haptics.plugin,
      callbacks: {
        onPointerFrame: (frame) => frames.push(frame),
      },
    });
    controller.attach(svg as unknown as SVGSVGElement, plate);
    const aortaPt = svg.svgToClient(320, 320);
    controller.handleExternalHoverPoint('start', aortaPt.clientX, aortaPt.clientY);

    const framesBeforeDispose = frames.length;
    const ticksBeforeDispose = haptics.ticks.length;
    controller.dispose();

    controller.handleExternalHoverPoint('start', aortaPt.clientX, aortaPt.clientY);
    controller.handleExternalHoverPoint('move', aortaPt.clientX, aortaPt.clientY);
    controller.handleExternalHoverPoint('end', aortaPt.clientX, aortaPt.clientY);

    expect(frames).toHaveLength(framesBeforeDispose);
    expect(haptics.ticks).toHaveLength(ticksBeforeDispose);
  });

  it('suppresses region TTS during setExternalVoiceActive(true) while keeping direct-hover haptics & zoom-LOD active, and emits balanced onGradiumSpeakingChange', async () => {
    const { svg, plate } = createHeartFixture();
    const haptics = createRecordingHaptics();
    const frames: TactilePointerTelemetry[] = [];
    const spoken: Array<{ regionId: string; tier: 'label' | 'detail' }> = [];
    const gradiumSpeakingEvents: boolean[] = [];

    // Stub Web Speech synthesis so Gradium fallback fires deterministic start/end transitions.
    const utterances: Array<{ onstart: (() => void) | null; onend: (() => void) | null }> = [];
    const speechCancel = vi.fn();
    vi.stubGlobal(
      'SpeechSynthesisUtterance',
      class {
        lang = '';
        rate = 1;
        onstart: (() => void) | null = null;
        onboundary: (() => void) | null = null;
        onend: (() => void) | null = null;
        onerror: (() => void) | null = null;
      }
    );
    (globalThis.window as unknown as Record<string, unknown>).speechSynthesis = {
      cancel: speechCancel,
      speak: vi.fn((u: { onstart: (() => void) | null; onend: (() => void) | null }) => {
        utterances.push(u);
        u.onstart?.();
      }),
    };

    controller = new TactileSessionController({
      haptics: haptics.plugin,
      callbacks: {
        onPointerFrame: (frame) => frames.push(frame),
        onRegionSpeak: (region, tier) => spoken.push({ regionId: region.id, tier }),
        onGradiumSpeakingChange: (speaking) => gradiumSpeakingEvents.push(speaking),
      },
    });
    controller.attach(svg as unknown as SVGSVGElement, plate);

    const flushMicrotasks = async (): Promise<void> => {
      for (let i = 0; i < 8; i += 1) {
        await Promise.resolve();
      }
    };

    // 1. Touch Aorta -> dwell triggers Gradium speech -> onGradiumSpeakingChange(true)
    const onOuterAorta = svg.svgToClient(320, 320);
    controller.handleExternalHoverPoint('start', onOuterAorta.clientX, onOuterAorta.clientY);
    vi.advanceTimersByTime(60);
    await flushMicrotasks();
    expect(spoken).toEqual([{ regionId: 'aorta', tier: 'label' }]);
    expect(gradiumSpeakingEvents).toEqual([true]);

    // 2. Gemini 3.8 Live starts speaking -> setExternalVoiceActive(true) immediately interrupts Gradium
    controller.setExternalVoiceActive(true);
    expect(speechCancel).toHaveBeenCalled();
    expect(gradiumSpeakingEvents).toEqual([true, false]);

    // 3. While external voice is active: TalkBack direct hover, 2-tier ridge haptics, and setZoomState keep working 100%,
    //    but new region dwell TTS stays strictly suppressed!
    controller.setZoomState(3);
    expect(controller.getZoomFactor()).toBe(3);

    vi.advanceTimersByTime(400);
    const ticksBeforeMove = haptics.ticks.length;
    const onInnerSeptum = svg.svgToClient(400, 400);
    controller.handleExternalHoverPoint('move', onInnerSeptum.clientX, onInnerSeptum.clientY);
    expect(frames.at(-1)).toMatchObject({
      active: true,
      regionId: 'right-ventricle',
      edgeTier: 'inner',
    });
    expect(haptics.ticks.length).toBeGreaterThan(ticksBeforeMove);

    vi.advanceTimersByTime(800);
    expect(spoken).toEqual([{ regionId: 'aorta', tier: 'label' }]);
    expect(gradiumSpeakingEvents).toEqual([true, false]);

    // 4. Gemini 3.8 Live stops speaking -> setExternalVoiceActive(false) restores region TTS cleanly
    controller.setExternalVoiceActive(false);
    controller.handleExternalHoverPoint('end', onInnerSeptum.clientX, onInnerSeptum.clientY);
    vi.advanceTimersByTime(400);
    controller.handleExternalHoverPoint('start', onInnerSeptum.clientX, onInnerSeptum.clientY);
    vi.advanceTimersByTime(60);
    await flushMicrotasks();
    expect(spoken).toEqual([
      { regionId: 'aorta', tier: 'label' },
      { regionId: 'right-ventricle', tier: 'label' },
    ]);
    expect(gradiumSpeakingEvents).toEqual([true, false, true]);
    utterances.at(-1)?.onend?.();
    expect(gradiumSpeakingEvents).toEqual([true, false, true, false]);
  });
});
