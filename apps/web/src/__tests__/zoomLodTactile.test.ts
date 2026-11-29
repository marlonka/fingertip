import { describe, expect, it, vi } from 'vitest';
import type { SvgViewBox, TactilePlate } from '@fingertip/shared';
import {
  TactileSessionController,
  computeZoomAdaptiveCorridors,
} from '../engine/TactileSessionController';
import type {
  EdgeTickOptions,
  HapticCapabilities,
  TactileHapticsPluginInterface,
} from '../engine/nativeHapticsTypes';
import {
  ZOOM_DETAIL_REVEAL_THRESHOLD,
  applyZoomLodToSvg,
  simplifySvgForTactileDisplay,
} from '../engine/svgDomUtils';
import { TactileEdgeIndex, extractTactileEdgeContours } from '../engine/svgPath2dExtractor';

interface MockSvgNode {
  readonly localName: string;
  readonly tagName: string;
  parentElement: MockSvgNode | null;
  readonly children: MockSvgNode[] & { item(index: number): MockSvgNode | null };
  readonly attrs: Map<string, string>;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  hasAttribute(name: string): boolean;
  querySelectorAll(selector: string): {
    readonly length: number;
    item(index: number): MockSvgNode | null;
    [Symbol.iterator](): Iterator<MockSvgNode>;
  };
  appendChild(child: MockSvgNode): MockSvgNode;
}

function matchesSimpleSelector(node: MockSvgNode, rawSelector: string): boolean {
  const sel = rawSelector.trim();
  if (sel === '*') {
    return true;
  }
  const attrEq = /^\[([^=\]]+)="([^"]*)"\]$/.exec(sel);
  if (attrEq) {
    return node.getAttribute(attrEq[1]!) === attrEq[2]!;
  }
  const attrHas = /^\[([^=\]]+)\]$/.exec(sel);
  if (attrHas) {
    return node.hasAttribute(attrHas[1]!);
  }
  return node.localName.toLowerCase() === sel.toLowerCase();
}

function createMockSvgNode(tag: string, initialAttrs: Record<string, string> = {}): MockSvgNode {
  const attrs = new Map<string, string>(Object.entries(initialAttrs));
  const rawChildren: MockSvgNode[] = [];
  const children = Object.assign(rawChildren, {
    item(index: number): MockSvgNode | null {
      return rawChildren[index] ?? null;
    },
  });
  const node: MockSvgNode = {
    localName: tag,
    tagName: tag,
    parentElement: null,
    children,
    attrs,
    getAttribute(name: string): string | null {
      return attrs.get(name) ?? null;
    },
    setAttribute(name: string, value: string): void {
      attrs.set(name, value);
    },
    removeAttribute(name: string): void {
      attrs.delete(name);
    },
    hasAttribute(name: string): boolean {
      return attrs.has(name);
    },
    appendChild(child: MockSvgNode): MockSvgNode {
      child.parentElement = node;
      children.push(child);
      return child;
    },
    querySelectorAll(selector: string) {
      const selectors = selector
        .split(',')
        .map((part) => part.trim())
        .filter((part) => part.length > 0);
      const matches: MockSvgNode[] = [];
      const walk = (curr: MockSvgNode): void => {
        for (const child of curr.children) {
          if (selectors.some((part) => matchesSimpleSelector(child, part))) {
            matches.push(child);
          }
          walk(child);
        }
      };
      walk(node);
      return {
        get length() {
          return matches.length;
        },
        item(index: number) {
          return matches[index] ?? null;
        },
        [Symbol.iterator]() {
          return matches[Symbol.iterator]();
        },
      };
    },
  };
  return node;
}

function parseVbString(raw: string | null, fallback: SvgViewBox): SvgViewBox {
  if (!raw) return { ...fallback };
  const parts = raw
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  if (parts.length === 4 && parts.every(Number.isFinite) && parts[2]! > 0 && parts[3]! > 0) {
    return { x: parts[0]!, y: parts[1]!, width: parts[2]!, height: parts[3]! };
  }
  return { ...fallback };
}

interface MockSvgRoot extends MockSvgNode {
  readonly viewBox: { readonly baseVal: SvgViewBox };
  readonly listeners: Map<string, Array<(e: unknown) => void>>;
  readonly releasedCaptures: number[];
  readonly capturedPointers: Set<number>;
  getBoundingClientRect(): DOMRect;
  getScreenCTM(): DOMMatrix;
  createSVGPoint(): {
    x: number;
    y: number;
    matrixTransform(m: DOMMatrix): { x: number; y: number };
  };
  addEventListener(type: string, fn: (e: unknown) => void): void;
  removeEventListener(type: string, fn: (e: unknown) => void): void;
  setPointerCapture(pointerId: number): void;
  hasPointerCapture(pointerId: number): boolean;
  releasePointerCapture(pointerId: number): void;
  dispatchPointer(type: string, event: Record<string, unknown>): void;
}

function createMockSvgRoot(
  initialViewBox: SvgViewBox,
  rectPx: { width: number; height: number } = { width: 400, height: 400 }
): MockSvgRoot {
  const base = createMockSvgNode('svg', {
    viewBox: `${initialViewBox.x} ${initialViewBox.y} ${initialViewBox.width} ${initialViewBox.height}`,
  });
  const listeners = new Map<string, Array<(e: unknown) => void>>();
  const capturedPointers = new Set<number>();
  const releasedCaptures: number[] = [];

  const getCurrentVb = (): SvgViewBox => parseVbString(base.getAttribute('viewBox'), initialViewBox);

  const root: MockSvgRoot = Object.assign(base, {
    get viewBox() {
      return { baseVal: getCurrentVb() };
    },
    listeners,
    releasedCaptures,
    capturedPointers,
    getBoundingClientRect(): DOMRect {
      return {
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        right: rectPx.width,
        bottom: rectPx.height,
        width: rectPx.width,
        height: rectPx.height,
        toJSON: () => ({}),
      } as DOMRect;
    },
    getScreenCTM(): DOMMatrix {
      const vb = getCurrentVb();
      const scale = Math.min(rectPx.width / vb.width, rectPx.height / vb.height);
      const offsetX = (rectPx.width - vb.width * scale) / 2 - vb.x * scale;
      const offsetY = (rectPx.height - vb.height * scale) / 2 - vb.y * scale;
      return {
        a: scale,
        b: 0,
        c: 0,
        d: scale,
        e: offsetX,
        f: offsetY,
        inverse() {
          const invScale = 1 / scale;
          return {
            a: invScale,
            b: 0,
            c: 0,
            d: invScale,
            e: -offsetX * invScale,
            f: -offsetY * invScale,
          } as DOMMatrix;
        },
      } as DOMMatrix;
    },
    createSVGPoint() {
      return {
        x: 0,
        y: 0,
        matrixTransform(m: DOMMatrix) {
          return {
            x: m.a * this.x + m.c * this.y + m.e,
            y: m.b * this.x + m.d * this.y + m.f,
          };
        },
      };
    },
    addEventListener(type: string, fn: (e: unknown) => void) {
      const arr = listeners.get(type) ?? [];
      arr.push(fn);
      listeners.set(type, arr);
    },
    removeEventListener(type: string, fn: (e: unknown) => void) {
      const arr = listeners.get(type);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx !== -1) arr.splice(idx, 1);
    },
    setPointerCapture(pointerId: number) {
      capturedPointers.add(pointerId);
    },
    hasPointerCapture(pointerId: number) {
      return capturedPointers.has(pointerId);
    },
    releasePointerCapture(pointerId: number) {
      capturedPointers.delete(pointerId);
      releasedCaptures.push(pointerId);
    },
    dispatchPointer(type: string, event: Record<string, unknown>) {
      const handlers = listeners.get(type) ?? [];
      for (const fn of handlers) {
        fn({
          preventDefault: () => undefined,
          ...event,
        });
      }
    },
  });

  return root;
}

function createRecordingHaptics(): {
  plugin: TactileHapticsPluginInterface;
  ticks: EdgeTickOptions[];
  stops: number[];
} {
  const ticks: EdgeTickOptions[] = [];
  const stops: number[] = [];
  const caps: HapticCapabilities = {
    platform: 'android',
    supported: true,
    hasLraComposition: true,
    hasCoreHaptics: false,
    hasWebVibrate: false,
  };
  return {
    ticks,
    stops,
    plugin: {
      edgeTick: async (options) => {
        ticks.push(options);
      },
      surfaceTexture: async () => undefined,
      heartbeat: async () => undefined,
      hazardPulse: async () => undefined,
      stop: async () => {
        stops.push(performance.now());
      },
      getCapabilities: async () => caps,
    },
  };
}

function buildPortraitSvgTree(): {
  svg: MockSvgRoot;
  nodes: Record<string, MockSvgNode>;
} {
  const svg = createMockSvgRoot({ x: 0, y: 0, width: 400, height: 400 });
  const nodes: Record<string, MockSvgNode> = {};

  const add = (key: string, tag: string, attrs: Record<string, string>): MockSvgNode => {
    const el = createMockSvgNode(tag, attrs);
    svg.appendChild(el);
    nodes[key] = el;
    return el;
  };

  // True clutter (must remain in discardedElements & permanently hidden)
  add('backdrop', 'rect', { x: '0', y: '0', width: '400', height: '400', fill: '#FFFFFF' });
  add('whiteHalo', 'path', {
    id: 'halo_line',
    d: 'M 80 80 L 160 80',
    stroke: '#FFFFFF',
    'stroke-width': '4',
    fill: 'none',
  });
  add('labelText', 'text', { id: 'lbl_glasses', x: '340', y: '70', fill: '#111111' });
  add('leaderLine', 'line', {
    id: 'leader_to_text',
    x1: '260',
    y1: '70',
    x2: '332',
    y2: '70',
    stroke: '#111111',
    'stroke-width': '1',
  });
  add('calloutDot', 'circle', {
    id: 'dot_on_leader',
    cx: '260',
    cy: '70',
    r: '3',
    fill: '#111111',
  });
  add('legendBox', 'rect', {
    id: 'legend_swatch',
    x: '325',
    y: '58',
    width: '30',
    height: '20',
    stroke: '#111111',
    'stroke-width': '1',
    fill: '#EEEEEE',
  });
  add('microDust', 'line', {
    id: 'micro_speck',
    x1: '12',
    y1: '12',
    x2: '15',
    y2: '12',
    stroke: '#111111',
    'stroke-width': '1',
  });

  // 1x primary outer silhouette
  add('outerHead', 'path', {
    id: 'portrait_outer_silhouette',
    d: 'M 90 90 L 310 90 L 310 340 L 90 340 Z',
    stroke: '#111111',
    'stroke-width': '6',
    fill: 'none',
  });

  // 10 medium inner contours (>= 0.04 * diag = 22.6px): top 8 stay 1x inner, remaining 2 overflow to detailContours
  for (let i = 0; i < 10; i += 1) {
    const y = 115 + i * 20;
    const len = 140 - i * 10; // 140 down to 50 (>= 22.6)
    add(`inner_${String(i)}`, 'line', {
      id: `structural_inner_${String(i)}`,
      x1: '120',
      y1: String(y),
      x2: String(120 + len),
      y2: String(y),
      stroke: '#111111',
      'stroke-width': '2',
    });
  }

  // Short legitimate facial details (0.008 * 565 = 4.52 <= len < 22.6)
  add('leftEyebrow', 'path', {
    id: 'left_eyebrow',
    d: 'M 145 148 Q 154 144 163 148',
    stroke: '#111111',
    'stroke-width': '1.4',
    fill: 'none',
  });
  add('leftEye', 'path', {
    id: 'left_eye',
    d: 'M 146 158 Q 154 154 162 158',
    stroke: '#111111',
    'stroke-width': '1.4',
    fill: 'none',
  });
  // Fill+stroke twin of leftEye (must be deduplicated into discardedElements!)
  add('leftEyeFillTwin', 'path', {
    id: 'left_eye_twin',
    d: 'M 146 158 Q 154 154 162 158',
    stroke: 'none',
    fill: '#333333',
  });
  add('leftPupil', 'circle', {
    id: 'left_pupil',
    cx: '154',
    cy: '166',
    r: '2.5',
    stroke: '#111111',
    'stroke-width': '1',
    fill: '#111111',
  });

  return { svg, nodes };
}

describe('Zoom-adaptive tactile LOD & detail contour engine', () => {
  it('preserves overflow + short drawn details in detailContours (capped at 64) while discarding all clutter categories', () => {
    const { svg, nodes } = buildPortraitSvgTree();
    const extracted = extractTactileEdgeContours(svg as unknown as SVGSVGElement);

    // 1x classification remains strict: 1 outer + 8 inner max
    expect(extracted.outerContours.map((c) => c.id)).toEqual(['portrait_outer_silhouette']);
    expect(extracted.innerContours).toHaveLength(8);
    expect(extracted.allKeptContours).toHaveLength(9);

    // Legitimate overflow contours (inner_8, inner_9) + short facial features preserved in detailContours
    const detailIds = new Set(extracted.detailContours.map((c) => c.id));
    expect(detailIds.has('structural_inner_8')).toBe(true);
    expect(detailIds.has('structural_inner_9')).toBe(true);
    expect(detailIds.has('left_eyebrow')).toBe(true);
    expect(detailIds.has('left_eye')).toBe(true);
    expect(detailIds.has('left_pupil')).toBe(true);

    // Every clutter category stays strictly inside discardedElements and never leaks into detailContours
    const discardedSet = new Set(extracted.discardedElements);
    for (const clutterKey of [
      'backdrop',
      'whiteHalo',
      'leaderLine',
      'calloutDot',
      'legendBox',
      'microDust',
      'leftEyeFillTwin',
    ]) {
      const el = nodes[clutterKey] as unknown as Element;
      expect(discardedSet.has(el)).toBe(true);
      expect(detailIds.has(el.getAttribute('id') ?? '')).toBe(false);
    }

    // Verify MAX_DETAIL_CONTOURS = 64 cap with excess pushed cleanly to discardedElements
    const denseSvg = createMockSvgRoot({ x: 0, y: 0, width: 400, height: 400 });
    denseSvg.appendChild(
      createMockSvgNode('rect', {
        id: 'outer_frame',
        x: '20',
        y: '20',
        width: '360',
        height: '360',
        stroke: '#111111',
        'stroke-width': '6',
        fill: 'none',
      })
    );
    for (let i = 0; i < 80; i += 1) {
      const col = i % 10;
      const row = Math.floor(i / 10);
      const x1 = 45 + col * 30;
      const y1 = 45 + row * 35;
      denseSvg.appendChild(
        createMockSvgNode('line', {
          id: `hair_strand_${String(i)}`,
          x1: String(x1),
          y1: String(y1),
          x2: String(x1 + 14),
          y2: String(y1),
          stroke: '#111111',
          'stroke-width': '1.2',
        })
      );
    }
    const denseExtracted = extractTactileEdgeContours(denseSvg as unknown as SVGSVGElement);
    expect(denseExtracted.detailContours).toHaveLength(64);
    expect(denseExtracted.discardedElements.length).toBeGreaterThanOrEqual(16);
  });

  it('hides detail contours at 1x, reveals/hides them at 1.6x, never unhides clutter, and scales stroke-widths without clobbering data-ft-base-sw', () => {
    const { svg, nodes } = buildPortraitSvgTree();
    const extracted = extractTactileEdgeContours(svg as unknown as SVGSVGElement);

    const outerElements = new Set(
      extracted.outerContours.map((c) => c.element).filter((el): el is Element => el !== null)
    );
    const innerElements = new Set(
      extracted.innerContours.map((c) => c.element).filter((el): el is Element => el !== null)
    );
    const detailElements = new Set(
      extracted.detailContours.map((c) => c.element).filter((el): el is Element => el !== null)
    );
    const discardedElements = new Set<Element>(extracted.discardedElements);

    simplifySvgForTactileDisplay(svg as unknown as SVGSVGElement, {
      outerElements,
      innerElements,
      detailElements,
      discardedElements,
      autoFrameViewBox: true,
      fallbackContourBBox: { minX: 90, minY: 90, maxX: 310, maxY: 340 },
    });

    // Simulate low-vision strokeScale recording data-ft-base-sw after simplification to assert composability
    const simplifiedOuterSw = nodes.outerHead!.getAttribute('stroke-width')!;
    nodes.outerHead!.setAttribute('data-ft-base-sw', simplifiedOuterSw);

    // At 1x: detail elements are styled crisply & LOD-hidden (distinct from permanent clutter)
    expect(nodes.leftEyebrow!.getAttribute('data-ft-edge-tier')).toBe('detail');
    expect(nodes.leftEyebrow!.getAttribute('stroke')).toBe('#111111');
    expect(nodes.leftEyebrow!.getAttribute('stroke-opacity')).toBe('0.62');
    expect(nodes.leftEyebrow!.getAttribute('fill')).toBe('none');
    expect(nodes.leftEyebrow!.getAttribute('display')).toBe('none');
    expect(nodes.leftEyebrow!.getAttribute('data-ft-lod-hidden')).toBe('true');
    expect(nodes.leftEyebrow!.getAttribute('data-ft-tactile-hidden')).toBeNull();

    // Permanent clutter stays permanently marked
    expect(nodes.leaderLine!.getAttribute('display')).toBe('none');
    expect(nodes.leaderLine!.getAttribute('data-ft-tactile-hidden')).toBe('true');
    expect(nodes.labelText!.getAttribute('display')).toBe('none');
    expect(nodes.labelText!.getAttribute('data-ft-tactile-hidden')).toBe('true');

    // Below 1.6x threshold: details remain hidden
    const belowThreshold = applyZoomLodToSvg(
      svg as unknown as SVGSVGElement,
      ZOOM_DETAIL_REVEAL_THRESHOLD - 0.05
    );
    expect(belowThreshold).toEqual({ detailVisible: false, revealedCount: 0 });
    expect(nodes.leftEyebrow!.getAttribute('display')).toBe('none');
    expect(nodes.leftEyebrow!.getAttribute('data-ft-lod-hidden')).toBe('true');

    // At 4x zoom: details reveal, permanent clutter stays hidden, stroke widths scale inversely by zoom^0.72
    const outerBaseSw = Number.parseFloat(
      nodes.outerHead!.getAttribute('data-ft-lod-base-sw') ?? simplifiedOuterSw
    );
    const at4x = applyZoomLodToSvg(svg as unknown as SVGSVGElement, 4);
    expect(at4x.detailVisible).toBe(true);
    expect(at4x.revealedCount).toBe(extracted.detailContours.length);
    expect(nodes.leftEyebrow!.getAttribute('display')).toBeNull();
    expect(nodes.leftEyebrow!.getAttribute('data-ft-lod-hidden')).toBeNull();
    expect(nodes.leaderLine!.getAttribute('display')).toBe('none');
    expect(nodes.leaderLine!.getAttribute('data-ft-tactile-hidden')).toBe('true');
    expect(nodes.labelText!.getAttribute('display')).toBe('none');

    const outerSwAt4x = Number.parseFloat(nodes.outerHead!.getAttribute('stroke-width')!);
    const expectedAt4x = Number((outerBaseSw / Math.pow(4, 0.72)).toFixed(2));
    expect(outerSwAt4x).toBeCloseTo(expectedAt4x, 2);
    // Low-vision data-ft-base-sw is never clobbered by zoom LOD scaling
    expect(nodes.outerHead!.getAttribute('data-ft-base-sw')).toBe(simplifiedOuterSw);
    expect(nodes.outerHead!.getAttribute('data-ft-lod-base-sw')).toBe(String(outerBaseSw));

    // Returning to 1x hides details again and restores exact base stroke-width
    const backTo1x = applyZoomLodToSvg(svg as unknown as SVGSVGElement, 1);
    expect(backTo1x).toEqual({ detailVisible: false, revealedCount: 0 });
    expect(nodes.leftEyebrow!.getAttribute('display')).toBe('none');
    expect(nodes.leftEyebrow!.getAttribute('data-ft-lod-hidden')).toBe('true');
    expect(Number.parseFloat(nodes.outerHead!.getAttribute('stroke-width')!)).toBeCloseTo(
      outerBaseSw,
      2
    );
  });

  it('TactileEdgeIndex gates detailTree on includeDetailContours, enforces tight detailCorridorSvg, and prevents fast-sweep tunneling', () => {
    const { svg } = buildPortraitSvgTree();
    const index = new TactileEdgeIndex();
    index.build(svg as unknown as SVGSVGElement);

    expect(index.getDetailContours().length).toBeGreaterThanOrEqual(5);

    // Point directly on left_eyebrow (x=154, y=146): ignored at 1x when includeDetailContours is false/omitted
    const eyebrowPt = { x: 154, y: 146 };
    const hit1x = index.hitTest(eyebrowPt, 12, 8);
    expect(hit1x.onInnerEdge).toBe(false);
    expect(hit1x.edgeTier).toBeNull();
    expect(hit1x.contourId).toBeNull();

    // Enabled with tight detailCorridorSvg=3: activates as 'inner' tier with exact detail contour ID
    const hitDetail = index.hitTest(eyebrowPt, 6, 4.5, null, {
      includeDetailContours: true,
      detailCorridorSvg: 3,
    });
    expect(hitDetail.onInnerEdge).toBe(true);
    expect(hitDetail.edgeTier).toBe('inner');
    expect(hitDetail.contourId).toBe('left_eyebrow');
    expect(hitDetail.isDetailContour).toBe(true);

    // Point 4px away from eyebrow: inside innerCorridorSvg (4.5) but outside tight detailCorridorSvg (2.5) -> silent miss!
    const nearMiss = index.hitTest({ x: 154, y: 142 }, 6, 4.5, null, {
      includeDetailContours: true,
      detailCorridorSvg: 2.5,
    });
    expect(nearMiss.onInnerEdge).toBe(false);
    expect(nearMiss.edgeTier).toBeNull();

    // Fast finger sweep jumping cleanly across left_eyebrow vertex (y=138 -> y=150, clear of inner_2 at y=155)
    const tunnelJump = index.hitTest({ x: 154, y: 150 }, 4, 3, { x: 154, y: 138 }, {
      includeDetailContours: true,
      detailCorridorSvg: 2.0,
    });
    expect(tunnelJump.crossedInner).toBe(true);
    expect(tunnelJump.edgeTier).toBe('inner');
    expect(tunnelJump.contourId).toBe('left_eyebrow');
  });

  it('TactileEdgeIndex attributes pure-crossing outer, inner, and detail hits to the crossed contour even when ending closer to an un-crossed neighbor', () => {
    const svg = createMockSvgRoot({ x: 0, y: 0, width: 400, height: 400 });
    // Outer pair: crossed vertical wall at x=100 vs closer un-crossed diagonal passing (130, 200)
    svg.appendChild(
      createMockSvgNode('line', {
        id: 'outer_crossed',
        'data-region-id': 'reg_outer_a',
        x1: '100',
        y1: '50',
        x2: '100',
        y2: '350',
        stroke: '#111111',
        'stroke-width': '6',
      })
    );
    svg.appendChild(
      createMockSvgNode('line', {
        id: 'outer_uncrossed',
        'data-region-id': 'reg_outer_b',
        x1: '118',
        y1: '188',
        x2: '168',
        y2: '238',
        stroke: '#111111',
        'stroke-width': '6',
      })
    );
    // Inner pair: crossed horizontal divider at y=120 vs closer un-crossed diagonal passing (220, 148)
    svg.appendChild(
      createMockSvgNode('line', {
        id: 'inner_crossed',
        'data-region-id': 'reg_inner_a',
        x1: '180',
        y1: '120',
        x2: '320',
        y2: '120',
        stroke: '#111111',
        'stroke-width': '2',
      })
    );
    svg.appendChild(
      createMockSvgNode('line', {
        id: 'inner_uncrossed',
        'data-region-id': 'reg_inner_b',
        x1: '200',
        y1: '128',
        x2: '250',
        y2: '178',
        stroke: '#111111',
        'stroke-width': '2',
      })
    );
    // Detail pair (< 22.6 SVG units): crossed horizontal detail at y=260 vs closer un-crossed diagonal passing (208, 280)
    svg.appendChild(
      createMockSvgNode('line', {
        id: 'detail_crossed',
        'data-region-id': 'reg_detail_a',
        x1: '200',
        y1: '260',
        x2: '216',
        y2: '260',
        stroke: '#111111',
        'stroke-width': '1.2',
      })
    );
    svg.appendChild(
      createMockSvgNode('line', {
        id: 'detail_uncrossed',
        'data-region-id': 'reg_detail_b',
        x1: '200',
        y1: '272',
        x2: '212',
        y2: '284',
        stroke: '#111111',
        'stroke-width': '1.2',
      })
    );

    const index = new TactileEdgeIndex();
    index.build(svg as unknown as SVGSVGElement);

    const outerHit = index.hitTest({ x: 120, y: 200 }, 4, 3, { x: 90, y: 200 });
    expect(outerHit.onOuterEdge).toBe(false);
    expect(outerHit.crossedOuter).toBe(true);
    expect(outerHit.edgeTier).toBe('outer');
    expect(outerHit.contourId).toBe('outer_crossed');
    expect(outerHit.regionId).toBe('reg_outer_a');

    const innerHit = index.hitTest({ x: 220, y: 140 }, 4, 3, { x: 220, y: 105 });
    expect(innerHit.onInnerEdge).toBe(false);
    expect(innerHit.crossedInner).toBe(true);
    expect(innerHit.edgeTier).toBe('inner');
    expect(innerHit.contourId).toBe('inner_crossed');
    expect(innerHit.regionId).toBe('reg_inner_a');

    const detailHit = index.hitTest({ x: 208, y: 275 }, 4, 3, { x: 208, y: 250 }, {
      includeDetailContours: true,
      detailCorridorSvg: 2.5,
    });
    expect(detailHit.onInnerEdge).toBe(false);
    expect(detailHit.crossedInner).toBe(true);
    expect(detailHit.edgeTier).toBe('inner');
    expect(detailHit.isDetailContour).toBe(true);
    expect(detailHit.contourId).toBe('detail_crossed');
    expect(detailHit.regionId).toBe('reg_detail_a');
  });

  it('computeZoomAdaptiveCorridors keeps physical millimeter ridge widths constant across 2x-8x zoom on mobile and wide screens', () => {
    const pxPerMm = 5.9;
    const rectW = 390;
    const rectH = 680;
    const baseSize = 400;

    const c2x = computeZoomAdaptiveCorridors(
      { x: 100, y: 100, width: baseSize / 2, height: baseSize / 2 },
      rectW,
      rectH,
      pxPerMm,
      2
    );
    const c4x = computeZoomAdaptiveCorridors(
      { x: 150, y: 150, width: baseSize / 4, height: baseSize / 4 },
      rectW,
      rectH,
      pxPerMm,
      4
    );
    const c8x = computeZoomAdaptiveCorridors(
      { x: 175, y: 175, width: baseSize / 8, height: baseSize / 8 },
      rectW,
      rectH,
      pxPerMm,
      8
    );

    // SVG corridors shrink linearly by 1/zoom -> exact constant physical millimeters on screen
    expect(c4x.outerCorridorSvg).toBeCloseTo(c2x.outerCorridorSvg / 2, 4);
    expect(c8x.outerCorridorSvg).toBeCloseTo(c2x.outerCorridorSvg / 4, 4);
    expect(c4x.detailCorridorSvg).toBeCloseTo(c2x.detailCorridorSvg / 2, 4);
    expect(c8x.detailCorridorSvg).toBeCloseTo(c2x.detailCorridorSvg / 4, 4);

    // Physical mm widths stay crisp & ordered: detail < inner < outer <= 1.9mm
    const mmAt4x = (svgUnits: number): number => (svgUnits / ((baseSize / 4) / rectW)) / pxPerMm;
    expect(mmAt4x(c4x.detailCorridorSvg)).toBeLessThan(mmAt4x(c4x.innerCorridorSvg));
    expect(mmAt4x(c4x.innerCorridorSvg)).toBeLessThan(mmAt4x(c4x.outerCorridorSvg));
    expect(mmAt4x(c4x.outerCorridorSvg)).toBeLessThanOrEqual(1.91);

    // Threshold flags flip strictly at 1.6x (detail LOD) and 2.0x (vector precision)
    expect(computeZoomAdaptiveCorridors({ x: 0, y: 0, width: 400, height: 400 }, rectW, rectH, pxPerMm, 1.5)).toMatchObject({
      includeDetailContours: false,
      useVectorPrecision: false,
    });
    expect(computeZoomAdaptiveCorridors({ x: 0, y: 0, width: 250, height: 250 }, rectW, rectH, pxPerMm, 1.6)).toMatchObject({
      includeDetailContours: true,
      useVectorPrecision: false,
    });
    expect(c2x.includeDetailContours).toBe(true);
    expect(c2x.useVectorPrecision).toBe(true);
  });

  it('TactileSessionController clamps zoom, toggles LOD, cancels single-finger drags on multi-touch, keeps tight gaps silent at >=2x, and fires zoom cues', () => {
    // Portrait plate with two closely spaced facial contours (eyebrow at y=148, eye at y=160 -> 12 SVG units apart)
    const svg = createMockSvgRoot({ x: 0, y: 0, width: 400, height: 400 }, { width: 400, height: 400 });
    const outerEl = createMockSvgNode('rect', {
      id: 'head_outer',
      x: '60',
      y: '60',
      width: '280',
      height: '280',
      stroke: '#111111',
      'stroke-width': '6',
      fill: 'none',
    });
    const eyebrowEl = createMockSvgNode('line', {
      id: 'eyebrow_detail',
      x1: '146',
      y1: '148',
      x2: '164',
      y2: '148',
      stroke: '#111111',
      'stroke-width': '1.4',
    });
    const eyeEl = createMockSvgNode('line', {
      id: 'eye_detail',
      x1: '146',
      y1: '160',
      x2: '164',
      y2: '160',
      stroke: '#111111',
      'stroke-width': '1.4',
    });
    svg.appendChild(outerEl);
    svg.appendChild(eyebrowEl);
    svg.appendChild(eyeEl);

    const plate: TactilePlate = {
      id: 'plate-portrait-zoom',
      slug: 'portrait-zoom',
      title: 'Portrait zoom test',
      prompt: 'portrait',
      kind: 'drawing',
      category: 'stem',
      language: 'en',
      svg: [
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400">',
        '  <rect id="head_outer" x="60" y="60" width="280" height="280" stroke="#111111" stroke-width="6" fill="none" />',
        '  <line id="eyebrow_detail" x1="146" y1="148" x2="164" y2="148" stroke="#111111" stroke-width="1.4" />',
        '  <line id="eye_detail" x1="146" y1="160" x2="164" y2="160" stroke="#111111" stroke-width="1.4" />',
        '</svg>',
      ].join(''),
      viewBox: { x: 0, y: 0, width: 400, height: 400 },
      photoUrl: 'https://example.invalid/aligned.png',
      livingAid: {
        mode: 'static',
        flowPaths: [],
        strings: [],
        chartLut: [],
        comparisonMarkers: [],
        regions: [],
        overviewSummary: 'Portrait test.',
      },
      citations: [],
      isPublic: true,
      isSeeded: false,
      generationMs: 0,
      createdAt: '2026-11-28T00:00:00Z',
    };

    const { plugin, ticks, stops } = createRecordingHaptics();
    const frames: Array<{ active: boolean; edgeTier: string | null | undefined }> = [];
    const controller = new TactileSessionController({
      haptics: plugin,
      hapticsOnly: true,
      callbacks: {
        onPointerFrame: (t) => {
          frames.push({ active: t.active, edgeTier: t.edgeTier });
        },
      },
    });
    let clockMs = 1_000;
    const nowSpy = vi.spyOn(performance, 'now').mockImplementation(() => clockMs);
    try {
      controller.setDeviceShortEdgeMm(66);
      controller.attach(svg as unknown as SVGSVGElement, plate);

      // 1. Default zoom is 1; clamps cleanly into [1, 8]; LOD flips at >= 1.6x
      expect(controller.getZoomFactor()).toBe(1);
      expect(eyebrowEl.getAttribute('display')).toBe('none');

      controller.setZoomState(12);
      expect(controller.getZoomFactor()).toBe(8);
      expect(eyebrowEl.getAttribute('display')).toBeNull();

      controller.setZoomState(0.2);
      expect(controller.getZoomFactor()).toBe(1);
      expect(eyebrowEl.getAttribute('display')).toBe('none');

      // 2. Zoom to 4x centered on the eye/eyebrow region (viewBox 105..205 x 105..205)
      const zoomedVb: SvgViewBox = { x: 105, y: 105, width: 100, height: 100 };
      svg.setAttribute('viewBox', '105 105 100 100');
      controller.setZoomState(4, zoomedVb);
      expect(controller.getZoomFactor()).toBe(4);
      expect(eyebrowEl.getAttribute('display')).toBeNull();

      // Map SVG coords inside zoomed 100x100 viewBox onto 400x400 rect -> client = (svg - 105) * 4
      const toClient = (svgX: number, svgY: number): { clientX: number; clientY: number } => ({
        clientX: (svgX - 105) * 4,
        clientY: (svgY - 105) * 4,
      });

      // Touch eyebrow (y=148) -> crisp inner ridge hit
      const pEyebrow = toClient(155, 148);
      svg.dispatchPointer('pointerdown', { pointerId: 7, ...pEyebrow });
      expect(frames.at(-1)?.edgeTier).toBe('inner');

      // Move into tight 12-SVG-unit gap midpoint (y=154, 6 SVG units from each line) -> DEAD SILENT gap!
      clockMs += 90;
      const pGap = toClient(155, 154);
      svg.dispatchPointer('pointermove', { pointerId: 7, ...pGap });
      expect(frames.at(-1)?.edgeTier).toBeNull();

      // Move onto eye (y=160) -> crisp inner ridge hit again
      clockMs += 90;
      const pEye = toClient(155, 160);
      svg.dispatchPointer('pointermove', { pointerId: 7, ...pEye });
      expect(frames.at(-1)?.edgeTier).toBe('inner');

      // 3. Multi-touch handoff cancels single-finger drag, releases capture, stops haptics, ignores stray moves
      clockMs += 40;
      const stopsBefore = stops.length;
      const framesBeforePause = frames.length;
      controller.pauseSingleFingerForMultiTouch();
      expect(svg.releasedCaptures).toContain(7);
      expect(stops.length).toBeGreaterThan(stopsBefore);
      expect(frames.at(-1)?.active).toBe(false);

      const framesAfterPause = frames.length;
      expect(framesAfterPause).toBeGreaterThan(framesBeforePause);
      clockMs += 40;
      svg.dispatchPointer('pointermove', { pointerId: 7, ...pEyebrow });
      expect(frames.length).toBe(framesAfterPause); // ignored!

      // Phantom 3rd-finger pointerdown while multi-touch latch is held is strictly blocked
      clockMs += 100;
      const ticksBeforeSuppressed = ticks.length;
      svg.dispatchPointer('pointerdown', { pointerId: 9, ...pEyebrow });
      expect(svg.capturedPointers.has(9)).toBe(false);
      expect(frames.length).toBe(framesAfterPause);
      expect(ticks.length).toBe(ticksBeforeSuppressed);

      // Releasing the multi-touch latch restores normal single-finger pointerdown capture
      controller.resumeSingleFingerAfterMultiTouch();
      clockMs += 40;
      svg.dispatchPointer('pointerdown', { pointerId: 10, ...pEyebrow });
      expect(svg.capturedPointers.has(10)).toBe(true);
      expect(frames.length).toBe(framesAfterPause + 1);
      expect(frames.at(-1)).toMatchObject({ active: true, edgeTier: 'inner' });
      svg.dispatchPointer('pointerup', { pointerId: 10, ...pEyebrow });

      // 4. announceZoomCue fires crisp haptic detent even in hapticsOnly mode and respects throttling
      clockMs += 100; // clear global 67ms haptic lockout
      const ticksBeforeCue = ticks.length;
      controller.announceZoomCue(4, 'zoom');
      expect(ticks.length).toBe(ticksBeforeCue + 1);
      expect(ticks.at(-1)?.tier).toBe('inner');

      // Immediate duplicate call within throttle window is suppressed (even past 67ms haptic lockout)
      clockMs += 100;
      controller.announceZoomCue(4, 'zoom');
      expect(ticks.length).toBe(ticksBeforeCue + 1);

      // Reset cue fires distinct detent once reset throttle window clears
      clockMs += 160;
      controller.announceZoomCue(1, 'reset');
      expect(ticks.length).toBe(ticksBeforeCue + 2);
      expect(ticks.at(-1)?.durationMs).toBe(16);

      // 5. detach resets zoom factor back to 1
      controller.detach();
      expect(controller.getZoomFactor()).toBe(1);
    } finally {
      nowSpy.mockRestore();
      controller.dispose();
    }
  });
});
