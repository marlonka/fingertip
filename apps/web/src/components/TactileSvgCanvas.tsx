import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type JSX,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import {
  FLOW_PATH_REGEX,
  TACTILE_CONSTANTS,
  type SemanticRegion,
  type SvgPoint,
  type SvgViewBox,
  type TactilePlate,
} from '@fingertip/shared';
import type {
  TactilePointerTelemetry,
  TactileSessionController,
  TactileSpatialPin,
} from '../engine/TactileSessionController';
import {
  formatRegionSpokenText,
  localizeClockBearing,
  type FrameEdge,
} from '../engine/orientationAids';
import {
  extractRaycastSegmentsFromSvg,
  renderRaycastShadowCanvas,
  type RaycastSegment,
} from '../engine/raycastShadow';
import { sortRegionsPerceptually } from '../engine/svgSemanticizer';
import {
  SVG_NS,
  TACTILE_ZOOM_MIN,
  ZOOM_MIN_SCALED_STROKE_WIDTH,
  ZOOM_STROKE_EXPONENT,
  clampTactileZoom,
  createEmptyFallbackSvg,
  parseAndCloneAllowlistedSvg,
} from '../engine/svgDomUtils';
import { announceToAT } from '../platform/a11yAnnouncer';
import { resolveAssetUrl } from '../platform/apiClient';
import { subscribeHardwareActions } from '../platform/hardwareKeys';
import {
  setTalkBackCanvasRegion,
  subscribeTalkBackDirectHover,
  type CanvasRegionBounds,
  type DirectHoverEvent,
} from '../platform/talkBackBridge';
import { useA11yStore, type TactileDepthLayer } from '../state/a11yStore';
import { usePlateStore } from '../state/plateStore';
import { useVoiceStore } from '../state/voiceStore';
import { F13FiducialDots } from './F13Icons';

const LazyThreeReliefCanvas = lazy(() => import('../engine/ThreeReliefCanvas'));

interface PointerPos {
  readonly x: number;
  readonly y: number;
}

interface TwoFingerGestureState {
  active: boolean;
  startMs: number;
  maxPointers: number;
  maxTravelPx: number;
  startCentroidX: number;
  startCentroidY: number;
  startPinchDist: number;
  startViewBox: SvgViewBox;
  startZoom: number;
  pinchPanMode: boolean;
  scrubFired: boolean;
  tourActiveAtSeqStart: boolean;
  starts: Map<number, PointerPos>;
  currents: Map<number, PointerPos>;
}

const TWO_FINGER_TAP_MAX_MS = 300;
const TWO_FINGER_TAP_MAX_TRAVEL_PX = 18;
const MAGIC_TAP_WINDOW_MS = 520;
const TWO_FINGER_SCRUB_MIN_DX_PX = 56;
const TWO_FINGER_SCRUB_MIN_PER_FINGER_DX_PX = 24;
const THREE_FINGER_TAP_MAX_MS = 320;
const THREE_FINGER_TAP_MAX_TRAVEL_PX = 24;

const ZOOM_SNAP_ONE_THRESHOLD = 1.06;
const ZOOM_READOUT_THRESHOLD = 1.05;
const PINCH_START_DIST_DELTA_PX = 10;
const PAN_START_MIDPOINT_DELTA_PX = 6;
const KEYBOARD_ZOOM_STEP = 1.4;
const WHEEL_SYNC_DEBOUNCE_MS = 120;
const ZOOM_MILESTONES: readonly number[] = [2, 3, 4, 6, 8];

export interface TactileSvgCanvasProps {
  plate: TactilePlate;
  mode?: 'interactive' | 'specimen' | 'dark_instrument';
  hapticsOnly?: boolean;
  showPhotoLayer?: boolean;
  showRaycast?: boolean;
  showBezierAnchors?: boolean;
  showControls?: boolean;
  fillHeight?: boolean;
  spatialPin?: TactileSpatialPin | null;
  bottomDockRef?: RefObject<HTMLElement | null>;
  onBottomDockHoverChange?: (over: boolean) => void;
  onControllerReady?: (controller: TactileSessionController) => void;
  onPointerTelemetry?: (telemetry: TactilePointerTelemetry) => void;
  onAskRegionQuestion?: (region: SemanticRegion) => void;
  onFrameBump?: (edge: 'left' | 'right' | 'top' | 'bottom') => void;
  className?: string;
}

const OUTER_SILHOUETTE_ID_REGEX = /(?:silhouette|outer|frame|border|outline|axis|axes|grid)/i;
const DEPTH_ORDER: readonly TactileDepthLayer[] = ['frame', 'regions', 'flow'];

export const INACTIVE_TALKBACK_BOUNDS: CanvasRegionBounds = {
  active: false,
  leftFrac: 0,
  topFrac: 0,
  rightFrac: 0,
  bottomFrac: 0,
};

export interface TalkBackBoundsRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

export interface ComputeTalkBackBoundsInput {
  readonly mode: 'interactive' | 'specimen' | 'dark_instrument';
  readonly hasOpenDialog: boolean;
  readonly documentHidden: boolean;
  readonly threeReliefOpen: boolean;
  readonly rect: TalkBackBoundsRect | null;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
}

export function computeTalkBackCanvasBounds(
  input: ComputeTalkBackBoundsInput
): CanvasRegionBounds {
  if (
    input.mode !== 'interactive' ||
    input.hasOpenDialog ||
    input.documentHidden ||
    input.threeReliefOpen ||
    !input.rect ||
    !Number.isFinite(input.viewportWidth) ||
    !Number.isFinite(input.viewportHeight) ||
    input.viewportWidth <= 0 ||
    input.viewportHeight <= 0
  ) {
    return INACTIVE_TALKBACK_BOUNDS;
  }

  const { left, top, right, bottom, width, height } = input.rect;
  if (
    !Number.isFinite(left) ||
    !Number.isFinite(top) ||
    !Number.isFinite(right) ||
    !Number.isFinite(bottom) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return INACTIVE_TALKBACK_BOUNDS;
  }

  const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
  const leftFrac = clamp01(left / input.viewportWidth);
  const topFrac = clamp01(top / input.viewportHeight);
  const rightFrac = clamp01(right / input.viewportWidth);
  const bottomFrac = clamp01(bottom / input.viewportHeight);

  if (leftFrac >= rightFrac || topFrac >= bottomFrac) {
    return INACTIVE_TALKBACK_BOUNDS;
  }

  return {
    active: true,
    leftFrac,
    topFrac,
    rightFrac,
    bottomFrac,
  };
}

export function serializeTalkBackBoundsKey(bounds: CanvasRegionBounds): string {
  if (!bounds.active) {
    return 'inactive';
  }
  return [
    Math.round(bounds.leftFrac * 1000),
    Math.round(bounds.topFrac * 1000),
    Math.round(bounds.rightFrac * 1000),
    Math.round(bounds.bottomFrac * 1000),
  ].join(':');
}

function createTwoFingerState(
  pointerId: number,
  pos: PointerPos,
  tourActiveAtSeqStart: boolean,
  startViewBox: SvgViewBox
): TwoFingerGestureState {
  return {
    active: false,
    startMs: 0,
    maxPointers: 1,
    maxTravelPx: 0,
    startCentroidX: 0,
    startCentroidY: 0,
    startPinchDist: 0,
    startViewBox: { ...startViewBox },
    startZoom: 1,
    pinchPanMode: false,
    scrubFired: false,
    tourActiveAtSeqStart,
    starts: new Map([[pointerId, pos]]),
    currents: new Map([[pointerId, pos]]),
  };
}

function computeZoomFromViewBox(baseVb: SvgViewBox, activeVb: SvgViewBox): number {
  if (!Number.isFinite(baseVb.width) || !Number.isFinite(activeVb.width) || activeVb.width <= 0) {
    return TACTILE_ZOOM_MIN;
  }
  return clampTactileZoom(baseVb.width / activeVb.width);
}

interface SvgLetterboxMetrics {
  readonly scale: number;
  readonly originX: number;
  readonly originY: number;
  readonly innerOffsetX: number;
  readonly innerOffsetY: number;
}

function computeLetterboxMetrics(svgRect: DOMRect, vb: SvgViewBox): SvgLetterboxMetrics {
  const safeW = Math.max(1e-6, vb.width);
  const safeH = Math.max(1e-6, vb.height);
  const scale = Math.min(svgRect.width / safeW, svgRect.height / safeH);
  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
  const renderedWidth = safeW * safeScale;
  const renderedHeight = safeH * safeScale;
  const innerOffsetX = (svgRect.width - renderedWidth) / 2;
  const innerOffsetY = (svgRect.height - renderedHeight) / 2;
  return {
    scale: safeScale,
    originX: svgRect.left + innerOffsetX,
    originY: svgRect.top + innerOffsetY,
    innerOffsetX,
    innerOffsetY,
  };
}

function computeAnchoredZoomViewBox(
  baseVb: SvgViewBox,
  startVb: SvgViewBox,
  svgRect: DOMRect | null,
  anchorClientX: number,
  anchorClientY: number,
  targetClientX: number,
  targetClientY: number,
  nextZoom: number
): SvgViewBox {
  const clampedZoom = clampTactileZoom(nextZoom);
  if (clampedZoom <= TACTILE_ZOOM_MIN) {
    return { ...baseVb };
  }

  const nextWidth = baseVb.width / clampedZoom;
  const nextHeight = baseVb.height / clampedZoom;

  let nextX: number;
  let nextY: number;

  if (svgRect && svgRect.width > 0 && svgRect.height > 0) {
    const startLb = computeLetterboxMetrics(svgRect, startVb);
    const nextLb = computeLetterboxMetrics(svgRect, {
      x: baseVb.x,
      y: baseVb.y,
      width: nextWidth,
      height: nextHeight,
    });
    const anchorSvgX = startVb.x + (anchorClientX - startLb.originX) / startLb.scale;
    const anchorSvgY = startVb.y + (anchorClientY - startLb.originY) / startLb.scale;
    nextX = anchorSvgX - (targetClientX - nextLb.originX) / nextLb.scale;
    nextY = anchorSvgY - (targetClientY - nextLb.originY) / nextLb.scale;
  } else {
    const centerX = startVb.x + startVb.width / 2;
    const centerY = startVb.y + startVb.height / 2;
    nextX = centerX - nextWidth / 2;
    nextY = centerY - nextHeight / 2;
  }

  const maxX = baseVb.x + baseVb.width - nextWidth;
  const maxY = baseVb.y + baseVb.height - nextHeight;
  return {
    x: Math.min(maxX, Math.max(baseVb.x, nextX)),
    y: Math.min(maxY, Math.max(baseVb.y, nextY)),
    width: nextWidth,
    height: nextHeight,
  };
}

function formatZoomNumber(zoom: number, locale: 'en' | 'de'): string {
  const fixed = zoom.toFixed(1);
  return locale === 'de' ? fixed.replace('.', ',') : fixed;
}

function formatZoomBadgeLabel(zoom: number, locale: 'en' | 'de'): string {
  const num = formatZoomNumber(zoom, locale);
  return locale === 'de' ? `${num}× · 1×` : `${num}× · Reset`;
}

function formatZoomResetAriaLabel(zoom: number, locale: 'en' | 'de'): string {
  const num = formatZoomNumber(zoom, locale);
  return locale === 'de'
    ? `Zoom ${num}×. Auf 1× zurücksetzen`
    : `Zoom ${num}×. Reset to 1×`;
}

/**
 * Tags interior shapes (`data-ft-interior="true"`) and flow structures (`data-ft-flow="true"`)
 * so Tactile Depth layers preserve clear figure-ground contrast.
 */
function tagSvgDepthLayers(svgEl: SVGSVGElement, plate: TactilePlate): void {
  const shapes = Array.from(
    svgEl.querySelectorAll('path, circle, ellipse, rect, line, polyline, polygon')
  );
  if (shapes.length <= 1) {
    return;
  }

  if (plate.kind === 'braille' || plate.livingAid.mode === 'braille') {
    for (const shape of shapes) {
      const roleAttr = shape.getAttribute('data-role') ?? '';
      if (roleAttr === 'braille-socket' || roleAttr === 'braille-divider') {
        shape.setAttribute('data-ft-interior', 'true');
      }
    }
    return;
  }

  const flowRegionIds = new Set<string>();
  const flowPathIds = new Set<string>();
  const contourPathIds = new Set<string>();

  for (const region of plate.livingAid.regions) {
    if (region.role === 'flow') {
      flowRegionIds.add(region.id);
      for (const pid of region.pathIds) {
        flowPathIds.add(pid);
      }
    } else if (region.role === 'contour') {
      for (const pid of region.pathIds) {
        contourPathIds.add(pid);
      }
    }
  }

  const outerShapes = new Set<Element>();
  let largestShape: Element | null = null;
  let largestArea = -1;

  for (const shape of shapes) {
    const id = shape.getAttribute('id') ?? '';
    const parentId = shape.parentElement?.getAttribute('id') ?? '';
    const roleAttr = shape.getAttribute('data-role') ?? '';

    if (
      OUTER_SILHOUETTE_ID_REGEX.test(id) ||
      OUTER_SILHOUETTE_ID_REGEX.test(parentId) ||
      roleAttr === 'contour' ||
      (id.length > 0 && contourPathIds.has(id))
    ) {
      outerShapes.add(shape);
    }

    if (shape instanceof SVGGraphicsElement) {
      try {
        const box = shape.getBBox();
        const area = box.width * box.height;
        if (Number.isFinite(area) && area > largestArea) {
          largestArea = area;
          largestShape = shape;
        }
      } catch {
        // Ignore elements whose bounding box cannot be queried.
      }
    }
  }

  if (outerShapes.size === 0 && largestShape) {
    outerShapes.add(largestShape);
  }

  for (const shape of shapes) {
    const id = shape.getAttribute('id') ?? '';
    const regionId =
      shape.getAttribute('data-region-id') ?? shape.parentElement?.getAttribute('data-region-id') ?? '';
    const roleAttr = shape.getAttribute('data-role') ?? '';

    if (
      roleAttr === 'flow' ||
      (id.length > 0 && flowPathIds.has(id)) ||
      (regionId.length > 0 && flowRegionIds.has(regionId))
    ) {
      shape.setAttribute('data-ft-flow', 'true');
    }

    if (outerShapes.size > 0 && !outerShapes.has(shape)) {
      shape.setAttribute('data-ft-interior', 'true');
    }
  }
}

interface AnchorNode {
  x: number;
  y: number;
}

function extractBezierAnchorsFromRegion(
  svgEl: SVGSVGElement,
  region: SemanticRegion | null
): AnchorNode[] {
  if (!region) {
    return [];
  }
  const nodes: AnchorNode[] = [];
  for (const pathId of region.pathIds.slice(0, 6)) {
    const el = svgEl.getElementById(pathId);
    if (el && el instanceof SVGGeometryElement) {
      try {
        const total = el.getTotalLength();
        if (Number.isFinite(total) && total > 0) {
          const steps = 6;
          for (let i = 0; i <= steps; i += 1) {
            const pt = el.getPointAtLength((total * i) / steps);
            nodes.push({ x: pt.x, y: pt.y });
          }
        }
      } catch {
        // Ignore geometry elements that cannot compute length.
      }
    }
  }
  if (nodes.length === 0) {
    nodes.push(
      { x: region.bbox.minX, y: region.bbox.minY },
      { x: region.bbox.maxX, y: region.bbox.minY },
      { x: region.bbox.maxX, y: region.bbox.maxY },
      { x: region.bbox.minX, y: region.bbox.maxY },
      { x: region.centroid.x, y: region.centroid.y }
    );
  }
  return nodes.slice(0, 28);
}

function formatViewBox(vb: SvgViewBox): string {
  return `${vb.x.toFixed(2)} ${vb.y.toFixed(2)} ${vb.width.toFixed(2)} ${vb.height.toFixed(2)}`;
}

function parseSvgViewBoxAttr(raw: string | null, fallback: SvgViewBox): SvgViewBox {
  if (!raw) {
    return { ...fallback };
  }
  const parts = raw
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  if (
    parts.length === 4 &&
    parts.every((n) => Number.isFinite(n)) &&
    (parts[2] ?? 0) > 0 &&
    (parts[3] ?? 0) > 0
  ) {
    return {
      x: parts[0]!,
      y: parts[1]!,
      width: parts[2]!,
      height: parts[3]!,
    };
  }
  return { ...fallback };
}

const CANVAS_COPY = {
  en: {
    canvasLabel: 'Tactile vector plate',
    roleDescription: 'tactile drawing',
    atInstructions:
      'Double-tap to hear the overview, then double-tap again to step through each part. To trace the raised lines directly, double-tap and hold until the tone, then slide your finger.',
    depthFrame: 'Frame',
    depthRegions: 'Regions',
    depthFlow: 'Flow',
    depthAnnouncePrefix: 'Depth',
    fullPlateAnnounce: 'Full plate.',
    tourStoppedAnnounce: 'Guided tour stopped.',
    isolatedPrefix: 'Isolated',
    beaconOffAnnounce: 'Sonar beacon off.',
    regionListLabel: 'Accessible regions',
    noRegions: 'No named regions mapped on this plate.',
    isolate: 'Isolate',
    clearIsolate: 'Show all',
    ask: 'Ask',
    splitSliderLabel: 'Vector to photo split',
    loading3d: 'Preparing 3D relief...',
    frameEdgeBump: 'Plate edge',
    edges: {
      left: 'left',
      right: 'right',
      top: 'top',
      bottom: 'bottom',
    } as Record<FrameEdge, string>,
  },
  de: {
    canvasLabel: 'Taktiles Vektor-Tastblatt',
    roleDescription: 'Tastgrafik',
    atInstructions:
      'Doppeltippen für die Übersicht, danach erneut doppeltippen, um Teil für Teil durchzugehen. Zum direkten Ertasten der Linien doppeltippen, halten bis zum Ton und dann gleiten.',
    depthFrame: 'Rahmen',
    depthRegions: 'Bereiche',
    depthFlow: 'Fluss',
    depthAnnouncePrefix: 'Tiefe',
    fullPlateAnnounce: 'Ganzes Tastblatt.',
    tourStoppedAnnounce: 'Geführte Tour beendet.',
    isolatedPrefix: 'Isoliert',
    beaconOffAnnounce: 'Sonar-Signal aus.',
    regionListLabel: 'Barrierefreie Bereiche',
    noRegions: 'Keine benannten Bereiche auf diesem Tastblatt.',
    isolate: 'Isolieren',
    clearIsolate: 'Alle zeigen',
    ask: 'Fragen',
    splitSliderLabel: 'Vektor-zu-Foto-Trenner',
    loading3d: '3D-Relief wird vorbereitet...',
    frameEdgeBump: 'Blattrand',
    edges: {
      left: 'links',
      right: 'rechts',
      top: 'oben',
      bottom: 'unten',
    } as Record<FrameEdge, string>,
  },
} as const;

export function TactileSvgCanvas({
  plate,
  mode = 'interactive',
  hapticsOnly = false,
  showPhotoLayer = false,
  showRaycast = false,
  showBezierAnchors = false,
  showControls = false,
  fillHeight = false,
  spatialPin = null,
  bottomDockRef,
  onBottomDockHoverChange,
  onControllerReady,
  onPointerTelemetry,
  onAskRegionQuestion,
  onFrameBump,
  className = '',
}: TactileSvgCanvasProps): JSX.Element {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgHostRef = useRef<HTMLDivElement | null>(null);
  const photoClipRef = useRef<HTMLDivElement | null>(null);
  const photoImgRef = useRef<HTMLImageElement | null>(null);
  const splitDividerRef = useRef<HTMLSpanElement | null>(null);
  const splitHandleRef = useRef<HTMLDivElement | null>(null);
  const mountedSvgRef = useRef<SVGSVGElement | null>(null);
  const overlaySvgRef = useRef<SVGSVGElement | null>(null);
  const raycastCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const raycastSegmentsRef = useRef<RaycastSegment[]>([]);
  const loupeRef = useRef<HTMLDivElement | null>(null);
  const loupeCoordRef = useRef<HTMLSpanElement | null>(null);
  const loupeRegionRef = useRef<HTMLSpanElement | null>(null);
  const controllerRef = useRef<TactileSessionController | null>(null);
  const activePointersRef = useRef<Set<number>>(new Set());
  const twoFingerStateRef = useRef<TwoFingerGestureState | null>(null);
  const twoFingerLastTapMsRef = useRef<number>(0);
  const tourWasActiveOnFirstTwoFingerTapRef = useRef<boolean>(false);
  const tourActiveRef = useRef<boolean>(false);
  const lastTourStoppedAtMsRef = useRef<number>(Number.NEGATIVE_INFINITY);
  const beaconRegionIdRef = useRef<string | null>(null);
  const baseViewBoxRef = useRef<SvgViewBox>({ ...plate.viewBox });
  const currentViewBoxRef = useRef<SvgViewBox>({ ...plate.viewBox });
  const zoomFactorRef = useRef<number>(TACTILE_ZOOM_MIN);
  const lastAnnouncedZoomTierRef = useRef<number>(TACTILE_ZOOM_MIN);
  const wheelSyncTimerRef = useRef<number | null>(null);
  const pendingPinchFrameRef = useRef<{ vb: SvgViewBox; zoom: number } | null>(null);
  const pinchRafRef = useRef<number | null>(null);
  const flowLayerRef = useRef<SVGGElement | null>(null);
  const latestPointerNormRef = useRef<SvgPoint | null>(null);
  const cachedContainerRectRef = useRef<DOMRect | null>(null);
  const cachedSvgRectRef = useRef<DOMRect | null>(null);
  const cachedRaycastRectRef = useRef<DOMRect | null>(null);
  const layoutRectsDirtyRef = useRef<boolean>(true);
  const pendingPointerTelemetryRef = useRef<TactilePointerTelemetry | null>(null);
  const pointerVisualRafRef = useRef<number | null>(null);
  const fingerDotGroupRef = useRef<SVGGElement | null>(null);
  const fingerRingRef = useRef<SVGCircleElement | null>(null);
  const fingerCoreRef = useRef<SVGCircleElement | null>(null);
  const singlePointerDragRef = useRef<{
    pointerId: number;
    x: number;
    y: number;
    dragged: boolean;
  } | null>(null);
  const lastTouchDragMsRef = useRef<number>(Number.NEGATIVE_INFINITY);
  const overviewSpokenPlateIdRef = useRef<string | null>(null);
  const canvasDescId = useId();

  const [tourActive, setTourActive] = useState<boolean>(false);
  const [syncedViewBox, setSyncedViewBox] = useState<SvgViewBox>(() => ({ ...plate.viewBox }));
  const [zoomLevel, setZoomLevel] = useState<number>(TACTILE_ZOOM_MIN);
  const [anchors, setAnchors] = useState<AnchorNode[]>([]);
  const [fallbackHighlightRegions, setFallbackHighlightRegions] = useState<
    readonly SemanticRegion[]
  >([]);
  const [pointerNormFor3D, setPointerNormFor3D] = useState<SvgPoint | null>(null);

  const locale = useA11yStore((s) => s.locale);
  const strokeScale = useA11yStore((s) => s.strokeScale);
  const speechRate = useA11yStore((s) => s.speechRate);
  const verbosity = useA11yStore((s) => s.verbosity);
  const tactileDepth = useA11yStore((s) => s.tactileDepth);
  const loupeEnabled = useA11yStore((s) => s.loupeEnabled);
  const regionListMode = useA11yStore((s) => s.regionListMode);
  const vectorPhotoBlend = useA11yStore((s) => s.vectorPhotoBlend);
  const threeReliefOpen = useA11yStore((s) => s.threeReliefOpen);
  const reducedMotion = useA11yStore((s) => s.reducedMotion);
  const deviceShortEdgeMm = useA11yStore((s) => s.deviceShortEdgeMm);
  const setTactileDepth = useA11yStore((s) => s.setTactileDepth);
  const setVectorPhotoBlend = useA11yStore((s) => s.setVectorPhotoBlend);

  const activeRegionId = usePlateStore((s) => s.activeRegionId);
  const highlightedRegionIds = usePlateStore((s) => s.highlightedRegionIds);
  const isolatedRegionId = usePlateStore((s) => s.isolatedRegionId);
  const activeBpm = usePlateStore((s) => s.activeBpm);
  const audioUnlocked = usePlateStore((s) => s.audioUnlocked);
  const setActiveRegion = usePlateStore((s) => s.setActiveRegion);
  const setIsolatedRegion = usePlateStore((s) => s.setIsolatedRegion);
  const setAudioUnlocked = usePlateStore((s) => s.setAudioUnlocked);

  const muted = useVoiceStore((s) => s.muted);

  const allowKeyboardShortcuts = mode === 'interactive' || (mode === 'specimen' && !hapticsOnly);
  const t = CANVAS_COPY[locale];
  const resolvedPhotoUrl = useMemo(() => resolveAssetUrl(plate.photoUrl), [plate.photoUrl]);
  const labelHaloActive = showPhotoLayer && vectorPhotoBlend > 0;

  const sortedRegions = useMemo(
    () => sortRegionsPerceptually(plate, plate.livingAid.regions, locale),
    [plate, locale]
  );

  const onControllerReadyRef = useRef(onControllerReady);
  onControllerReadyRef.current = onControllerReady;
  const onPointerTelemetryRef = useRef(onPointerTelemetry);
  onPointerTelemetryRef.current = onPointerTelemetry;
  const onFrameBumpRef = useRef(onFrameBump);
  onFrameBumpRef.current = onFrameBump;
  const onBottomDockHoverChangeRef = useRef(onBottomDockHoverChange);
  onBottomDockHoverChangeRef.current = onBottomDockHoverChange;
  const bottomDockRefRef = useRef(bottomDockRef);
  bottomDockRefRef.current = bottomDockRef;
  const plateRef = useRef(plate);
  plateRef.current = plate;
  const hapticsOnlyRef = useRef(hapticsOnly);
  hapticsOnlyRef.current = hapticsOnly;
  const audioUnlockedRef = useRef(audioUnlocked);
  audioUnlockedRef.current = audioUnlocked;
  const threeReliefOpenRef = useRef(threeReliefOpen);
  threeReliefOpenRef.current = threeReliefOpen;
  const talkBackRegionActiveRef = useRef(false);
  const syncTalkBackBoundsRef = useRef<(reliefOpen: boolean) => void>(() => {});

  const syncCachedLayoutRects = useCallback(() => {
    const containerEl = containerRef.current;
    cachedContainerRectRef.current = containerEl ? containerEl.getBoundingClientRect() : null;
    const svgEl = mountedSvgRef.current ?? containerEl;
    cachedSvgRectRef.current = svgEl ? svgEl.getBoundingClientRect() : null;
    const raycastEl = raycastCanvasRef.current;
    cachedRaycastRectRef.current = raycastEl ? raycastEl.getBoundingClientRect() : null;
    layoutRectsDirtyRef.current = false;
  }, []);

  const syncCachedLayoutRectsRef = useRef(syncCachedLayoutRects);
  syncCachedLayoutRectsRef.current = syncCachedLayoutRects;

  const selectDepthLayer = useCallback(
    (nextDepth: TactileDepthLayer) => {
      setTactileDepth(nextDepth);
      const loc = useA11yStore.getState().locale;
      const copy = CANVAS_COPY[loc];
      const depthName =
        nextDepth === 'frame'
          ? copy.depthFrame
          : nextDepth === 'regions'
            ? copy.depthRegions
            : copy.depthFlow;
      announceToAT(`${copy.depthAnnouncePrefix}: ${depthName}.`, 'normal', containerRef.current, {
        channel: 'canvas',
        forceFallback: hapticsOnlyRef.current,
      });
    },
    [setTactileDepth]
  );

  const syncTourStopped = useCallback(() => {
    if (tourActiveRef.current) {
      lastTourStoppedAtMsRef.current = performance.now();
    }
    tourActiveRef.current = false;
    setTourActive(false);
  }, []);

  const handleSilenceAll = useCallback(() => {
    syncTourStopped();
    beaconRegionIdRef.current = null;
    const ctrl = controllerRef.current;
    if (ctrl) {
      ctrl.silenceAll();
      return;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore speechSynthesis cancel errors in unsupported runtimes.
      }
    }
  }, [syncTourStopped]);

  const handleSpeakOverview = useCallback(() => {
    syncTourStopped();
    const ctrl = controllerRef.current;
    if (!ctrl) {
      return;
    }
    void ctrl.speakOverview();
  }, [syncTourStopped]);

  const handleStartTour = useCallback(() => {
    if (sortedRegions.length === 0) {
      handleSpeakOverview();
      return;
    }
    const ctrl = controllerRef.current;
    if (!ctrl) {
      return;
    }
    tourActiveRef.current = true;
    setTourActive(true);
    ctrl.startGuidedTour(undefined, syncTourStopped);
  }, [sortedRegions.length, handleSpeakOverview, syncTourStopped]);

  const handleStopTour = useCallback(
    (announce = false) => {
      const ctrl = controllerRef.current;
      const wasActive = tourActiveRef.current || Boolean(ctrl?.isGuidedTourActive());
      ctrl?.stopGuidedTour();
      syncTourStopped();
      if (announce && wasActive) {
        const copy = CANVAS_COPY[useA11yStore.getState().locale];
        announceToAT(copy.tourStoppedAnnounce, 'normal', containerRef.current, {
          channel: 'canvas',
          forceFallback: hapticsOnlyRef.current,
        });
      }
    },
    [syncTourStopped]
  );

  const handleToggleTour = useCallback(() => {
    const ctrl = controllerRef.current;
    const isActive = tourActiveRef.current || Boolean(ctrl?.isGuidedTourActive());
    if (isActive) {
      handleStopTour(true);
      return;
    }
    handleStartTour();
  }, [handleStartTour, handleStopTour]);

  const handleAroundMe = useCallback(() => {
    const ctrl = controllerRef.current;
    if (!ctrl) {
      return;
    }
    void ctrl.announceAroundMe();
  }, []);

  const handleStepRegion = useCallback(
    (delta: -1 | 1 | 'first' | 'last'): SemanticRegion | null => {
      const ctrl = controllerRef.current;
      if (!ctrl) {
        return null;
      }
      if (tourActiveRef.current || ctrl.isGuidedTourActive()) {
        handleStopTour(false);
      }
      return ctrl.stepPerceptualRegion(delta);
    },
    [handleStopTour]
  );

  const handleSpeakActiveRegionDetail = useCallback(() => {
    const activeId = usePlateStore.getState().activeRegionId;
    const region = sortedRegions.find((r) => r.id === activeId) ?? sortedRegions[0] ?? null;
    if (!region) {
      handleSpeakOverview();
      return;
    }
    if (activeId !== region.id) {
      setActiveRegion(region.id);
      usePlateStore.getState().setHighlightedRegions([region.id]);
    }
    const loc = useA11yStore.getState().locale;
    const label = loc === 'de' && region.labelDe ? region.labelDe : region.label;
    const desc = loc === 'de' && region.descriptionDe ? region.descriptionDe : region.description;
    const spoken = formatRegionSpokenText(
      label,
      desc,
      loc,
      region.clockBearing ?? region.neighborHint
    );
    const ctrl = controllerRef.current;
    const isVoiceMuted = useVoiceStore.getState().muted;
    if (hapticsOnlyRef.current || isVoiceMuted || !ctrl) {
      if (!ctrl) {
        useVoiceStore.getState().setLastSpokenText(spoken);
      }
      announceToAT(spoken, 'normal', containerRef.current, {
        channel: 'canvas',
        forceFallback: true,
      });
    } else {
      void ctrl.speakText(spoken, loc, 'barge_in');
    }
  }, [sortedRegions, handleSpeakOverview, setActiveRegion]);

  const handleToggleIsolateActiveRegion = useCallback(() => {
    const loc = useA11yStore.getState().locale;
    const copy = CANVAS_COPY[loc];
    const plateState = usePlateStore.getState();
    if (plateState.isolatedRegionId) {
      setIsolatedRegion(null);
      announceToAT(copy.fullPlateAnnounce, 'normal', containerRef.current, {
        channel: 'canvas',
        forceFallback: hapticsOnlyRef.current,
      });
      return;
    }
    const target =
      sortedRegions.find((r) => r.id === plateState.activeRegionId) ?? sortedRegions[0] ?? null;
    if (!target) {
      return;
    }
    setActiveRegion(target.id);
    setIsolatedRegion(target.id);
    const label = loc === 'de' && target.labelDe ? target.labelDe : target.label;
    announceToAT(`${copy.isolatedPrefix}: ${label}.`, 'normal', containerRef.current, {
      channel: 'canvas',
      forceFallback: hapticsOnlyRef.current,
    });
  }, [sortedRegions, setActiveRegion, setIsolatedRegion]);

  const handleToggleBeaconActiveRegion = useCallback(() => {
    const loc = useA11yStore.getState().locale;
    const copy = CANVAS_COPY[loc];
    const activeId = usePlateStore.getState().activeRegionId;
    const target = sortedRegions.find((r) => r.id === activeId) ?? sortedRegions[0] ?? null;
    if (!target) {
      return;
    }
    if (beaconRegionIdRef.current === target.id) {
      handleSilenceAll();
      announceToAT(copy.beaconOffAnnounce, 'normal', containerRef.current, {
        channel: 'canvas',
        forceFallback: hapticsOnlyRef.current || !controllerRef.current,
      });
      return;
    }
    beaconRegionIdRef.current = target.id;
    const ctrl = controllerRef.current;
    const hint = ctrl?.getCompassHint(target.id);
    const label = loc === 'de' && target.labelDe ? target.labelDe : target.label;
    const localizedBearing = localizeClockBearing(target.clockBearing, loc);
    const text = hint ?? (localizedBearing ? `${label}, ${localizedBearing}.` : `${label}.`);
    const isVoiceMuted = useVoiceStore.getState().muted;
    if (hapticsOnlyRef.current || isVoiceMuted || !ctrl) {
      announceToAT(text, 'normal', containerRef.current, {
        channel: 'canvas',
        forceFallback: true,
      });
    } else {
      void ctrl.speakText(text, loc, 'barge_in');
    }
  }, [sortedRegions, handleSilenceAll]);

  const clearWheelSyncTimer = useCallback(() => {
    if (wheelSyncTimerRef.current !== null) {
      window.clearTimeout(wheelSyncTimerRef.current);
      wheelSyncTimerRef.current = null;
    }
  }, []);

  const syncPhotoLayerTransform = useCallback((vb: SvgViewBox, zoom: number) => {
    const img = photoImgRef.current;
    if (!img) {
      return;
    }
    img.style.transformOrigin = '0 0';
    if (zoom <= 1.001) {
      img.style.transform = '';
      return;
    }
    const svgRect = cachedSvgRectRef.current;
    if (!svgRect || svgRect.width <= 0 || svgRect.height <= 0) {
      img.style.transform = '';
      return;
    }
    const baseVb = baseViewBoxRef.current;
    const baseLb = computeLetterboxMetrics(svgRect, baseVb);
    const tx = baseLb.innerOffsetX * (1 - zoom) - (vb.x - baseVb.x) * baseLb.scale * zoom;
    const ty = baseLb.innerOffsetY * (1 - zoom) - (vb.y - baseVb.y) * baseLb.scale * zoom;
    img.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) scale(${zoom.toFixed(4)})`;
  }, []);

  const applyZoomViewBoxImperative = useCallback(
    (
      nextVb: SvgViewBox,
      nextZoom: number,
      options?: {
        announceMilestones?: boolean;
        syncReact?: boolean;
        invalidateRects?: boolean;
      }
    ): boolean => {
      const clampedZoom = clampTactileZoom(nextZoom);
      const effectiveVb = clampedZoom <= TACTILE_ZOOM_MIN ? { ...baseViewBoxRef.current } : nextVb;
      const prevZoom = zoomFactorRef.current;

      currentViewBoxRef.current = effectiveVb;
      zoomFactorRef.current = clampedZoom;

      const vbStr = formatViewBox(effectiveVb);
      if (mountedSvgRef.current && mountedSvgRef.current.getAttribute('viewBox') !== vbStr) {
        mountedSvgRef.current.setAttribute('viewBox', vbStr);
      }
      if (overlaySvgRef.current && overlaySvgRef.current.getAttribute('viewBox') !== vbStr) {
        overlaySvgRef.current.setAttribute('viewBox', vbStr);
      }
      syncPhotoLayerTransform(effectiveVb, clampedZoom);

      const ctrl = controllerRef.current;
      ctrl?.setZoomState(clampedZoom, effectiveVb);

      let milestoneAnnounced = false;
      if (options?.announceMilestones) {
        if (prevZoom > ZOOM_READOUT_THRESHOLD && clampedZoom <= TACTILE_ZOOM_MIN) {
          if (lastAnnouncedZoomTierRef.current !== TACTILE_ZOOM_MIN) {
            lastAnnouncedZoomTierRef.current = TACTILE_ZOOM_MIN;
            if (ctrl) {
              ctrl.announceZoomCue(TACTILE_ZOOM_MIN, 'reset');
              milestoneAnnounced = true;
            }
          }
        } else if (clampedZoom > prevZoom) {
          let crossedUp: number | null = null;
          for (const milestone of ZOOM_MILESTONES) {
            if (prevZoom < milestone && clampedZoom >= milestone) {
              crossedUp = milestone;
            }
          }
          if (crossedUp !== null && lastAnnouncedZoomTierRef.current !== crossedUp) {
            lastAnnouncedZoomTierRef.current = crossedUp;
            if (ctrl) {
              ctrl.announceZoomCue(crossedUp, 'zoom');
              milestoneAnnounced = true;
            }
          }
        } else if (clampedZoom < prevZoom) {
          let crossedDown: number | null = null;
          for (const milestone of ZOOM_MILESTONES) {
            if (
              prevZoom > milestone &&
              clampedZoom <= milestone &&
              clampedZoom >= ZOOM_SNAP_ONE_THRESHOLD
            ) {
              crossedDown = milestone;
              break;
            }
          }
          if (crossedDown !== null && lastAnnouncedZoomTierRef.current !== crossedDown) {
            lastAnnouncedZoomTierRef.current = crossedDown;
            if (ctrl) {
              ctrl.announceZoomCue(crossedDown, 'zoom');
              milestoneAnnounced = true;
            }
          }
        }
      }

      if (options?.invalidateRects) {
        layoutRectsDirtyRef.current = true;
        ctrl?.invalidateLayoutRect();
      }
      if (options?.syncReact) {
        setSyncedViewBox({ ...effectiveVb });
        setZoomLevel(clampedZoom);
      }
      return milestoneAnnounced;
    },
    [syncPhotoLayerTransform]
  );

  const cancelPendingPinchRaf = useCallback(() => {
    if (pinchRafRef.current !== null) {
      cancelAnimationFrame(pinchRafRef.current);
      pinchRafRef.current = null;
    }
    pendingPinchFrameRef.current = null;
  }, []);

  const flushPendingPinchRaf = useCallback(() => {
    if (pinchRafRef.current !== null) {
      cancelAnimationFrame(pinchRafRef.current);
      pinchRafRef.current = null;
    }
    const pending = pendingPinchFrameRef.current;
    pendingPinchFrameRef.current = null;
    if (pending) {
      applyZoomViewBoxImperative(pending.vb, pending.zoom, {
        announceMilestones: true,
        syncReact: false,
        invalidateRects: false,
      });
    }
  }, [applyZoomViewBoxImperative]);

  const syncMountedBaseViewBox = useCallback(
    (
      svgEl: SVGSVGElement,
      fallbackVb: SvgViewBox,
      ctrl?: TactileSessionController | null
    ): SvgViewBox => {
      const vb = parseSvgViewBoxAttr(svgEl.getAttribute('viewBox'), fallbackVb);
      baseViewBoxRef.current = { ...vb };
      currentViewBoxRef.current = { ...vb };
      zoomFactorRef.current = TACTILE_ZOOM_MIN;
      lastAnnouncedZoomTierRef.current = TACTILE_ZOOM_MIN;
      overlaySvgRef.current?.setAttribute('viewBox', formatViewBox(vb));
      syncPhotoLayerTransform(vb, TACTILE_ZOOM_MIN);
      ctrl?.setZoomState(TACTILE_ZOOM_MIN, vb);
      setSyncedViewBox({ ...vb });
      setZoomLevel(TACTILE_ZOOM_MIN);
      return vb;
    },
    [syncPhotoLayerTransform]
  );

  const syncMountedBaseViewBoxRef = useRef(syncMountedBaseViewBox);
  syncMountedBaseViewBoxRef.current = syncMountedBaseViewBox;

  const clearPointerTracking = useCallback(
    (syncInterruptedPinch = false) => {
      if (syncInterruptedPinch && twoFingerStateRef.current?.pinchPanMode) {
        flushPendingPinchRaf();
        if (zoomFactorRef.current < ZOOM_SNAP_ONE_THRESHOLD) {
          lastAnnouncedZoomTierRef.current = TACTILE_ZOOM_MIN;
          applyZoomViewBoxImperative({ ...baseViewBoxRef.current }, TACTILE_ZOOM_MIN, {
            announceMilestones: false,
            syncReact: true,
            invalidateRects: true,
          });
        } else {
          layoutRectsDirtyRef.current = true;
          controllerRef.current?.invalidateLayoutRect();
          setSyncedViewBox({ ...currentViewBoxRef.current });
          setZoomLevel(zoomFactorRef.current);
        }
      } else {
        cancelPendingPinchRaf();
      }
      activePointersRef.current.clear();
      twoFingerStateRef.current = null;
      singlePointerDragRef.current = null;
      controllerRef.current?.resumeSingleFingerAfterMultiTouch();
    },
    [applyZoomViewBoxImperative, cancelPendingPinchRaf, flushPendingPinchRaf]
  );

  const resetZoom = useCallback(
    (announce = true) => {
      clearWheelSyncTimer();
      cancelPendingPinchRaf();
      const wasZoomed = zoomFactorRef.current > ZOOM_READOUT_THRESHOLD;
      const baseVb: SvgViewBox = { ...baseViewBoxRef.current };
      lastAnnouncedZoomTierRef.current = TACTILE_ZOOM_MIN;
      applyZoomViewBoxImperative(baseVb, TACTILE_ZOOM_MIN, {
        announceMilestones: false,
        syncReact: true,
        invalidateRects: true,
      });
      if (announce && wasZoomed) {
        const ctrl = controllerRef.current;
        if (ctrl) {
          ctrl.announceZoomCue(TACTILE_ZOOM_MIN, 'reset');
        } else {
          const copy = CANVAS_COPY[useA11yStore.getState().locale];
          announceToAT(copy.fullPlateAnnounce, 'normal', containerRef.current, {
            channel: 'canvas',
            forceFallback: true,
          });
        }
      }
    },
    [applyZoomViewBoxImperative, cancelPendingPinchRaf, clearWheelSyncTimer]
  );

  const zoomByMultiplier = useCallback(
    (
      multiplier: number,
      anchorClient?: PointerPos,
      options?: { debounceSync?: boolean; announceAt?: boolean }
    ) => {
      cancelPendingPinchRaf();
      if (layoutRectsDirtyRef.current || !cachedSvgRectRef.current) {
        syncCachedLayoutRectsRef.current();
      }
      const svgRect = cachedSvgRectRef.current;
      const baseVb = baseViewBoxRef.current;
      const curVb = currentViewBoxRef.current;
      const curZoom = zoomFactorRef.current;
      const rawZoom = curZoom * multiplier;
      const nextZoom =
        multiplier < 1 && rawZoom < ZOOM_SNAP_ONE_THRESHOLD
          ? TACTILE_ZOOM_MIN
          : clampTactileZoom(rawZoom);

      const anchorX =
        anchorClient?.x ?? (svgRect ? svgRect.left + svgRect.width / 2 : 0);
      const anchorY =
        anchorClient?.y ?? (svgRect ? svgRect.top + svgRect.height / 2 : 0);

      const nextVb = computeAnchoredZoomViewBox(
        baseVb,
        curVb,
        svgRect,
        anchorX,
        anchorY,
        anchorX,
        anchorY,
        nextZoom
      );

      let milestoneAnnounced = false;
      if (options?.debounceSync) {
        milestoneAnnounced = applyZoomViewBoxImperative(nextVb, nextZoom, {
          announceMilestones: true,
          syncReact: false,
          invalidateRects: false,
        });
        clearWheelSyncTimer();
        wheelSyncTimerRef.current = window.setTimeout(() => {
          wheelSyncTimerRef.current = null;
          layoutRectsDirtyRef.current = true;
          controllerRef.current?.invalidateLayoutRect();
          setSyncedViewBox({ ...currentViewBoxRef.current });
          setZoomLevel(zoomFactorRef.current);
        }, WHEEL_SYNC_DEBOUNCE_MS);
      } else {
        clearWheelSyncTimer();
        milestoneAnnounced = applyZoomViewBoxImperative(nextVb, nextZoom, {
          announceMilestones: true,
          syncReact: true,
          invalidateRects: true,
        });
      }

      if (options?.announceAt) {
        const ctrl = controllerRef.current;
        const isVoiceMuted = useVoiceStore.getState().muted;
        if (!ctrl || (!milestoneAnnounced && (hapticsOnlyRef.current || isVoiceMuted))) {
          const loc = useA11yStore.getState().locale;
          const msg =
            nextZoom <= TACTILE_ZOOM_MIN
              ? CANVAS_COPY[loc].fullPlateAnnounce
              : `Zoom ${formatZoomNumber(nextZoom, loc)}×.`;
          announceToAT(msg, 'normal', containerRef.current, {
            channel: 'canvas',
            forceFallback: !ctrl || hapticsOnlyRef.current,
          });
        }
      }
    },
    [applyZoomViewBoxImperative, cancelPendingPinchRaf, clearWheelSyncTimer]
  );

  const handleResetPlateView = useCallback(() => {
    const wasZoomed = zoomFactorRef.current > ZOOM_READOUT_THRESHOLD;
    setIsolatedRegion(null);
    handleStopTour(false);
    resetZoom(false);
    const ctrl = controllerRef.current;
    if (wasZoomed && ctrl) {
      ctrl.announceZoomCue(TACTILE_ZOOM_MIN, 'reset');
      return;
    }
    const copy = CANVAS_COPY[useA11yStore.getState().locale];
    announceToAT(copy.fullPlateAnnounce, 'normal', containerRef.current, {
      channel: 'canvas',
      forceFallback: !ctrl || hapticsOnlyRef.current,
    });
  }, [setIsolatedRegion, handleStopTour, resetZoom]);

  // Wire hardware / keyboard sensory shortcuts silently in the background
  useEffect(() => {
    if (!allowKeyboardShortcuts) {
      return;
    }
    return subscribeHardwareActions((action) => {
      if (action === 'depth_prev' || action === 'depth_next') {
        const current = useA11yStore.getState().tactileDepth;
        const currentIdx = DEPTH_ORDER.indexOf(current);
        const safeIdx = currentIdx === -1 ? 1 : currentIdx;
        const nextIdx =
          action === 'depth_prev'
            ? Math.max(0, safeIdx - 1)
            : Math.min(DEPTH_ORDER.length - 1, safeIdx + 1);
        const nextDepth = DEPTH_ORDER[nextIdx] ?? 'regions';
        selectDepthLayer(nextDepth);
      } else if (action === 'speak_overview') {
        handleSpeakOverview();
      } else if (action === 'toggle_tour') {
        handleToggleTour();
      } else if (action === 'around_me') {
        handleAroundMe();
      } else if (action === 'silence_speech') {
        handleSilenceAll();
      }
    });
  }, [
    allowKeyboardShortcuts,
    selectDepthLayer,
    handleSpeakOverview,
    handleToggleTour,
    handleAroundMe,
    handleSilenceAll,
  ]);

  const drawRaycastFrame = useCallback(
    (originNorm: SvgPoint | null) => {
      const canvas = raycastCanvasRef.current;
      if (!canvas) {
        return;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      if (!showRaycast || reducedMotion) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        return;
      }
      if (layoutRectsDirtyRef.current || !cachedRaycastRectRef.current) {
        syncCachedLayoutRectsRef.current();
      }
      const rect = cachedRaycastRectRef.current;
      if (!rect || rect.width <= 0 || rect.height <= 0) {
        return;
      }
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.max(1, Math.round(rect.width * dpr));
      const targetH = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      renderRaycastShadowCanvas(
        ctx,
        canvas.width,
        canvas.height,
        originNorm,
        raycastSegmentsRef.current,
        currentViewBoxRef.current,
        {
          accentColor: '#FFCF22',
          ambientAlpha: mode === 'dark_instrument' ? 0.72 : 0.42,
        }
      );
    },
    [showRaycast, reducedMotion, mode]
  );

  const drawRaycastFrameRef = useRef(drawRaycastFrame);
  drawRaycastFrameRef.current = drawRaycastFrame;

  // Keep cached container/SVG/canvas DOMRects synced via ResizeObserver + scroll/zoom invalidation
  useEffect(() => {
    const containerEl = containerRef.current;
    if (!containerEl) {
      return;
    }

    const invalidate = () => {
      layoutRectsDirtyRef.current = true;
      controllerRef.current?.invalidateLayoutRect();
    };
    const handleResize = () => {
      syncCachedLayoutRects();
      syncPhotoLayerTransform(currentViewBoxRef.current, zoomFactorRef.current);
      controllerRef.current?.invalidateLayoutRect();
      if (latestPointerNormRef.current) {
        drawRaycastFrameRef.current(latestPointerNormRef.current);
      }
    };

    syncCachedLayoutRects();

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(handleResize);
      resizeObserver.observe(containerEl);
      if (raycastCanvasRef.current) {
        resizeObserver.observe(raycastCanvasRef.current);
      }
    }

    window.addEventListener('resize', invalidate, { passive: true });
    window.addEventListener('scroll', invalidate, { passive: true, capture: true });
    window.visualViewport?.addEventListener('resize', invalidate, { passive: true });
    window.visualViewport?.addEventListener('scroll', invalidate, { passive: true });

    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener('resize', invalidate);
      window.removeEventListener('scroll', invalidate, true);
      window.visualViewport?.removeEventListener('resize', invalidate);
      window.visualViewport?.removeEventListener('scroll', invalidate);
    };
  }, [syncCachedLayoutRects, syncPhotoLayerTransform, showRaycast, threeReliefOpen, plate]);

  // Native non-passive wheel listener for Ctrl+wheel (and wheel when zoomed)
  useEffect(() => {
    const containerEl = containerRef.current;
    if (!containerEl) {
      return;
    }

    const handleWheel = (event: WheelEvent) => {
      if (threeReliefOpen) {
        return;
      }
      const isZoomWheel =
        event.ctrlKey || event.metaKey || zoomFactorRef.current > ZOOM_READOUT_THRESHOLD;
      if (!isZoomWheel || event.deltaY === 0) {
        return;
      }
      event.preventDefault();
      const clampedDelta = Math.max(-120, Math.min(120, event.deltaY));
      const factor = Math.exp(-clampedDelta * 0.0028);
      zoomByMultiplier(
        factor,
        { x: event.clientX, y: event.clientY },
        { debounceSync: true }
      );
    };

    containerEl.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      containerEl.removeEventListener('wheel', handleWheel);
      clearWheelSyncTimer();
    };
  }, [threeReliefOpen, zoomByMultiplier, clearWheelSyncTimer]);

  useEffect(() => {
    drawRaycastFrame(latestPointerNormRef.current);
  }, [drawRaycastFrame]);

  // Initialize imperative TactileSessionController ONCE via async dynamic import
  useEffect(() => {
    let disposed = false;

    void import('../engine/TactileSessionController')
      .then(({ TactileSessionController }) => {
        if (disposed) {
          return;
        }

        const controller = new TactileSessionController({
          hapticsOnly: hapticsOnlyRef.current,
          callbacks: {
            onPointerFrame: (telemetry) => {
              latestPointerNormRef.current = telemetry.active
                ? { x: telemetry.xNorm, y: telemetry.yNorm }
                : null;
              pendingPointerTelemetryRef.current = telemetry;

              if (pointerVisualRafRef.current === null) {
                pointerVisualRafRef.current = requestAnimationFrame(() => {
                  pointerVisualRafRef.current = null;
                  const latest = pendingPointerTelemetryRef.current;
                  if (!latest) {
                    return;
                  }
                  if (layoutRectsDirtyRef.current || !cachedContainerRectRef.current) {
                    syncCachedLayoutRectsRef.current();
                  }

                  drawRaycastFrameRef.current(
                    latest.active ? { x: latest.xNorm, y: latest.yNorm } : null
                  );

                  // 120Hz imperative F13 Signature Yellow fingertip indicator (visible in demo videos, zero React re-renders)
                  const fingerGroup = fingerDotGroupRef.current;
                  const fingerCore = fingerCoreRef.current;
                  const fingerRing = fingerRingRef.current;
                  if (fingerGroup && fingerCore && fingerRing) {
                    const liveVbStr = mountedSvgRef.current?.getAttribute('viewBox');
                    if (
                      liveVbStr &&
                      overlaySvgRef.current &&
                      overlaySvgRef.current.getAttribute('viewBox') !== liveVbStr
                    ) {
                      overlaySvgRef.current.setAttribute('viewBox', liveVbStr);
                    }
                    if (latest.active && Number.isFinite(latest.svgX) && Number.isFinite(latest.svgY)) {
                      const vbNow = parseSvgViewBoxAttr(liveVbStr ?? null, currentViewBoxRef.current);
                      const minVb = Math.max(1, Math.min(vbNow.width, vbNow.height));
                      const isOuter = latest.edgeTier === 'outer';
                      const isInner = latest.edgeTier === 'inner';
                      const coreRadius = minVb * (isOuter ? 0.036 : isInner ? 0.03 : 0.028);
                      const ringRadius = minVb * (isOuter ? 0.062 : 0.046);
                      const cx = latest.svgX.toFixed(1);
                      const cy = latest.svgY.toFixed(1);
                      fingerCore.setAttribute('cx', cx);
                      fingerCore.setAttribute('cy', cy);
                      fingerCore.setAttribute('r', coreRadius.toFixed(2));
                      fingerRing.setAttribute('cx', cx);
                      fingerRing.setAttribute('cy', cy);
                      fingerRing.setAttribute('r', ringRadius.toFixed(2));
                      fingerRing.setAttribute('opacity', isOuter ? '0.92' : isInner ? '0.58' : '0');
                      fingerGroup.setAttribute('opacity', '1');
                    } else {
                      fingerGroup.setAttribute('opacity', '0');
                      fingerRing.setAttribute('opacity', '0');
                    }
                  }

                  const loupeEl = loupeRef.current;
                  const containerRect = cachedContainerRectRef.current;
                  const svgRect = cachedSvgRectRef.current ?? containerRect;
                  if (loupeEl && containerRect && svgRect) {
                    if (latest.active && useA11yStore.getState().loupeEnabled) {
                      const px = svgRect.left - containerRect.left + latest.xNorm * svgRect.width;
                      const py = Math.max(
                        12,
                        svgRect.top - containerRect.top + latest.yNorm * svgRect.height - 48
                      );
                      loupeEl.style.transform = `translate3d(${Math.round(px)}px, ${Math.round(py)}px, 0) translate(-50%, -100%)`;
                      loupeEl.style.opacity = '1';
                      if (loupeCoordRef.current) {
                        loupeCoordRef.current.textContent = `x ${Math.round(latest.svgX)} · y ${Math.round(latest.svgY)}`;
                      }
                    } else {
                      loupeEl.style.opacity = '0';
                    }
                  }
                });
              }

              onPointerTelemetryRef.current?.(telemetry);
            },
            onRegionChange: (region) => {
              usePlateStore.getState().setActiveRegion(region ? region.id : null);
              const loc = useA11yStore.getState().locale;
              const label = region
                ? loc === 'de' && region.labelDe
                  ? region.labelDe
                  : region.label
                : '';
              if (loupeRegionRef.current) {
                loupeRegionRef.current.textContent = label;
              }
              if (label && hapticsOnlyRef.current) {
                const localizedBearing = localizeClockBearing(region?.clockBearing, loc);
                announceToAT(
                  localizedBearing ? `${label}, ${localizedBearing}.` : `${label}.`,
                  'normal',
                  containerRef.current,
                  {
                    channel: 'canvas',
                    forceFallback: true,
                  }
                );
              }
              if (latestPointerNormRef.current && useA11yStore.getState().threeReliefOpen) {
                setPointerNormFor3D({ ...latestPointerNormRef.current });
              }
            },
            onFrameBump: (edge) => {
              onFrameBumpRef.current?.(edge);
              const activePlate = plateRef.current;
              const isBrailleFlowStep =
                (activePlate.kind === 'braille' || activePlate.livingAid.mode === 'braille') &&
                useA11yStore.getState().tactileDepth === 'flow' &&
                (edge === 'left' || edge === 'right') &&
                Boolean(onFrameBumpRef.current);
              if (!isBrailleFlowStep) {
                const copy = CANVAS_COPY[useA11yStore.getState().locale];
                announceToAT(
                  `${copy.frameEdgeBump}: ${copy.edges[edge]}.`,
                  'high',
                  containerRef.current,
                  {
                    channel: 'canvas',
                    forceFallback: hapticsOnlyRef.current,
                  }
                );
              }
            },
            onBottomDockHoverChange: (over) => {
              onBottomDockHoverChangeRef.current?.(over);
            },
          },
        });

        const initialA11y = useA11yStore.getState();
        controller.setMuted(useVoiceStore.getState().muted);
        controller.setDeviceShortEdgeMm(initialA11y.deviceShortEdgeMm);
        controller.setTactileDepth(initialA11y.tactileDepth);
        controller.setSpeechRate(initialA11y.speechRate);
        controller.setVerbosity(initialA11y.verbosity);
        controller.setBottomDockElement(bottomDockRefRef.current?.current ?? null);

        controllerRef.current = controller;

        if (mountedSvgRef.current) {
          controller.attach(mountedSvgRef.current, plateRef.current);
          controller.setIsolatedRegion(usePlateStore.getState().isolatedRegionId);
          syncMountedBaseViewBoxRef.current(
            mountedSvgRef.current,
            plateRef.current.viewBox,
            controller
          );
        }
        controller.setBpm(usePlateStore.getState().activeBpm);

        onControllerReadyRef.current?.(controller);
      })
      .catch(() => {
        // Degrade gracefully if dynamic chunk load fails.
      });
    return () => {
      disposed = true;
      if (pointerVisualRafRef.current !== null) {
        cancelAnimationFrame(pointerVisualRafRef.current);
        pointerVisualRafRef.current = null;
      }
      if (pinchRafRef.current !== null) {
        cancelAnimationFrame(pinchRafRef.current);
        pinchRafRef.current = null;
      }
      pendingPinchFrameRef.current = null;
      pendingPointerTelemetryRef.current = null;
      const controller = controllerRef.current;
      if (controller) {
        controller.dispose();
        controllerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    controllerRef.current?.setBpm(activeBpm);
  }, [activeBpm]);

  useEffect(() => {
    controllerRef.current?.setHapticsOnly(hapticsOnly);
  }, [hapticsOnly]);

  useEffect(() => {
    controllerRef.current?.setMuted(muted);
  }, [muted]);

  useEffect(() => {
    controllerRef.current?.setDeviceShortEdgeMm(deviceShortEdgeMm);
  }, [deviceShortEdgeMm]);

  useEffect(() => {
    controllerRef.current?.setTactileDepth(tactileDepth);
  }, [tactileDepth]);

  useEffect(() => {
    controllerRef.current?.setSpeechRate(speechRate);
  }, [speechRate]);

  useEffect(() => {
    controllerRef.current?.setVerbosity(verbosity);
  }, [verbosity]);

  useEffect(() => {
    controllerRef.current?.setIsolatedRegion(isolatedRegionId);
  }, [isolatedRegionId, plate]);

  useEffect(() => {
    controllerRef.current?.setBottomDockElement(bottomDockRef?.current ?? null);
  }, [bottomDockRef, plate]);

  useEffect(() => {
    if (!loupeEnabled && loupeRef.current) {
      loupeRef.current.style.opacity = '0';
    }
  }, [loupeEnabled]);

  useEffect(() => {
    const clamped = Math.min(100, Math.max(0, vectorPhotoBlend));
    if (photoClipRef.current) {
      photoClipRef.current.style.clipPath = `inset(0 ${100 - clamped}% 0 0)`;
    }
    if (splitDividerRef.current) {
      splitDividerRef.current.style.left = `${clamped}%`;
    }
    if (splitHandleRef.current) {
      splitHandleRef.current.style.left = `clamp(24px, ${clamped}%, calc(100% - 24px))`;
    }
    if (layoutRectsDirtyRef.current || !cachedSvgRectRef.current) {
      syncCachedLayoutRectsRef.current();
    }
    syncPhotoLayerTransform(currentViewBoxRef.current, zoomFactorRef.current);
  }, [vectorPhotoBlend, showPhotoLayer, resolvedPhotoUrl, threeReliefOpen, syncPhotoLayerTransform]);

  // Mount sanitized SVG via DOMParser allowlist cloner & attach TactileSessionController
  useEffect(() => {
    const host = svgHostRef.current;
    if (!host) return;

    while (host.firstChild) {
      host.removeChild(host.firstChild);
    }

    const svgEl =
      parseAndCloneAllowlistedSvg(plate.svg, {
        fallbackViewBox: plate.viewBox,
        preserveAspectRatio: 'xMidYMid meet',
        ariaHidden: true,
      }) ?? createEmptyFallbackSvg(plate.viewBox);
    host.appendChild(svgEl);
    tagSvgDepthLayers(svgEl, plate);
    mountedSvgRef.current = svgEl;
    syncCachedLayoutRectsRef.current();

    clearWheelSyncTimer();
    clearPointerTracking(false);
    syncTourStopped();
    beaconRegionIdRef.current = null;
    overviewSpokenPlateIdRef.current = null;

    raycastSegmentsRef.current = showRaycast ? extractRaycastSegmentsFromSvg(svgEl) : [];
    controllerRef.current?.attach(svgEl, plate);
    controllerRef.current?.setIsolatedRegion(usePlateStore.getState().isolatedRegionId);
    syncMountedBaseViewBox(svgEl, plate.viewBox, controllerRef.current);
    drawRaycastFrameRef.current(null);

    return () => {
      clearWheelSyncTimer();
      clearPointerTracking(false);
      controllerRef.current?.stopGuidedTour();
      controllerRef.current?.detach();
      syncTourStopped();
      beaconRegionIdRef.current = null;
      mountedSvgRef.current = null;
      while (host.firstChild) {
        host.removeChild(host.firstChild);
      }
    };
  }, [plate, showRaycast, syncTourStopped, clearPointerTracking, clearWheelSyncTimer, syncMountedBaseViewBox]);

  // Sync active/highlighted/isolated region styling on SVG DOM
  useEffect(() => {
    const svgEl = mountedSvgRef.current;
    if (!svgEl) return;

    const highlightedSet = new Set<string>(highlightedRegionIds);
    if (activeRegionId) highlightedSet.add(activeRegionId);
    if (isolatedRegionId) highlightedSet.add(isolatedRegionId);

    const activePathIds = new Set<string>();
    for (const region of plate.livingAid.regions) {
      if (highlightedSet.has(region.id)) {
        for (const pid of region.pathIds) {
          activePathIds.add(pid);
        }
      }
    }

    const shapes = Array.from(
      svgEl.querySelectorAll('path, circle, ellipse, rect, line, polyline, polygon')
    );
    const domIds = new Set<string>();
    const domDataRegions = new Set<string>();
    for (const shape of shapes) {
      const id = shape.getAttribute('id') ?? '';
      const dataRegion = shape.getAttribute('data-region-id') ?? '';
      if (id.length > 0) domIds.add(id);
      if (dataRegion.length > 0) domDataRegions.add(dataRegion);
    }

    const isBraillePlate = plate.kind === 'braille' || plate.livingAid.mode === 'braille';
    const unmatchedRegions: SemanticRegion[] = [];
    let isolatedHasDomMatch = false;
    for (const region of plate.livingAid.regions) {
      if (!highlightedSet.has(region.id)) {
        continue;
      }
      const hasDomMatch =
        domDataRegions.has(region.id) || region.pathIds.some((pid) => domIds.has(pid));
      if (region.id === isolatedRegionId && hasDomMatch) {
        isolatedHasDomMatch = true;
      }
      if (!hasDomMatch && !isBraillePlate) {
        unmatchedRegions.push(region);
      }
    }
    setFallbackHighlightRegions(unmatchedRegions);

    const activeZoom = zoomFactorRef.current;
    const strokeZoomDivisor =
      activeZoom > 1.001 ? Math.pow(activeZoom, ZOOM_STROKE_EXPONENT) : 1;

    for (const shape of shapes) {
      const id = shape.getAttribute('id') ?? '';
      const dataRegion = shape.getAttribute('data-region-id') ?? '';
      const isActive =
        (id.length > 0 && activePathIds.has(id)) ||
        (dataRegion.length > 0 && highlightedSet.has(dataRegion));

      if (isActive) {
        shape.setAttribute('data-ft-active', 'true');
      } else {
        shape.removeAttribute('data-ft-active');
      }

      if (isolatedRegionId && isolatedHasDomMatch && !isActive) {
        shape.setAttribute('data-ft-dimmed', 'true');
      } else {
        shape.removeAttribute('data-ft-dimmed');
      }

      const isTiered = shape.hasAttribute('data-ft-edge-tier');
      const existingBaseSw = shape.getAttribute('data-ft-base-sw');
      const canonicalBaseStr =
        existingBaseSw ??
        shape.getAttribute('data-ft-lod-base-sw') ??
        shape.getAttribute('stroke-width');

      if (strokeScale > 1.01) {
        const resolvedBase = canonicalBaseStr ?? '1.5';
        if (!existingBaseSw) {
          shape.setAttribute('data-ft-base-sw', resolvedBase);
        }
        const parsed = Number.parseFloat(resolvedBase);
        if (Number.isFinite(parsed) && parsed > 0) {
          const effectiveBase = parsed * strokeScale;
          const effectiveBaseStr = Number(effectiveBase.toFixed(2)).toString();
          if (isTiered) {
            shape.setAttribute('data-ft-lod-base-sw', effectiveBaseStr);
          }
          const finalSw =
            isTiered && strokeZoomDivisor > 1
              ? Math.max(ZOOM_MIN_SCALED_STROKE_WIDTH, effectiveBase / strokeZoomDivisor)
              : effectiveBase;
          const finalStr = Number(finalSw.toFixed(2)).toString();
          if (shape.getAttribute('stroke-width') !== finalStr) {
            shape.setAttribute('stroke-width', finalStr);
          }
        }
      } else if (existingBaseSw || (isTiered && canonicalBaseStr)) {
        const parsed = Number.parseFloat(canonicalBaseStr ?? '');
        if (Number.isFinite(parsed) && parsed > 0) {
          const effectiveBaseStr = Number(parsed.toFixed(2)).toString();
          if (isTiered) {
            shape.setAttribute('data-ft-lod-base-sw', effectiveBaseStr);
          }
          const finalSw =
            isTiered && strokeZoomDivisor > 1
              ? Math.max(ZOOM_MIN_SCALED_STROKE_WIDTH, parsed / strokeZoomDivisor)
              : parsed;
          const finalStr = Number(finalSw.toFixed(2)).toString();
          if (shape.getAttribute('stroke-width') !== finalStr) {
            shape.setAttribute('stroke-width', finalStr);
          }
        }
      }
    }

    if (showBezierAnchors && !isBraillePlate) {
      const activeReg =
        plate.livingAid.regions.find((r) => r.id === activeRegionId) ??
        plate.livingAid.regions.find((r) => r.id === isolatedRegionId) ??
        null;
      setAnchors(extractBezierAnchorsFromRegion(svgEl, activeReg));
    } else if (anchors.length > 0) {
      setAnchors([]);
    }
  }, [
    plate,
    activeRegionId,
    highlightedRegionIds,
    isolatedRegionId,
    strokeScale,
    showBezierAnchors,
    anchors.length,
  ]);

  // Keep viewBox anchored at the auto-framed baseViewBoxRef during tactile stencil isolation
  // so blind spatial muscle memory stays exact without clobbering Marlon's auto-framing.
  useEffect(() => {
    const svgEl = mountedSvgRef.current;
    if (!svgEl) return;

    cancelPendingPinchRaf();
    const anchorVb: SvgViewBox = { ...baseViewBoxRef.current };
    lastAnnouncedZoomTierRef.current = TACTILE_ZOOM_MIN;
    applyZoomViewBoxImperative(anchorVb, TACTILE_ZOOM_MIN, {
      announceMilestones: false,
      syncReact: true,
      invalidateRects: true,
    });
    if (latestPointerNormRef.current) {
      drawRaycastFrameRef.current(latestPointerNormRef.current);
    }
  }, [plate, isolatedRegionId, applyZoomViewBoxImperative, cancelPendingPinchRaf]);

  useEffect(() => {
    if (!threeReliefOpen && overlaySvgRef.current) {
      overlaySvgRef.current.setAttribute('viewBox', formatViewBox(currentViewBoxRef.current));
    }
  }, [threeReliefOpen]);

  // Regex-guarded flowPaths overlay (only shown when non-minimal mode has flow paths)
  const validFlowPaths = useMemo(
    () => plate.livingAid.flowPaths.filter((fp) => FLOW_PATH_REGEX.test(fp.d.trim())),
    [plate.livingAid.flowPaths]
  );

  useEffect(() => {
    const layer = flowLayerRef.current;
    if (!layer) {
      return;
    }
    while (layer.firstChild) {
      layer.removeChild(layer.firstChild);
    }

    if (fillHeight || validFlowPaths.length === 0 || tactileDepth === 'frame') {
      return;
    }

    const isFlowEmphasis = tactileDepth === 'flow';
    const pathEls: Array<{
      path: SVGPathElement;
      total: number;
      dot: SVGRectElement;
      baseBpm: number;
    }> = [];

    for (const fp of validFlowPaths) {
      const pathEl = document.createElementNS(SVG_NS, 'path');
      pathEl.setAttribute('d', fp.d);
      pathEl.setAttribute('fill', 'none');
      pathEl.setAttribute('stroke', fp.color ?? 'var(--ft-accent)');
      pathEl.setAttribute('stroke-width', isFlowEmphasis ? '2.5' : '1.5');
      pathEl.setAttribute('stroke-dasharray', '4 4');
      pathEl.setAttribute('opacity', isFlowEmphasis ? '0.95' : '0.55');
      pathEl.setAttribute('data-ft-flow', 'true');
      layer.appendChild(pathEl);

      if (!reducedMotion) {
        const dotEl = document.createElementNS(SVG_NS, 'rect');
        dotEl.setAttribute('width', '6');
        dotEl.setAttribute('height', '6');
        dotEl.setAttribute('fill', 'var(--ft-accent)');
        dotEl.setAttribute('stroke', 'var(--ft-accent-ink)');
        dotEl.setAttribute('stroke-width', '0.75');
        dotEl.setAttribute('data-ft-flow', 'true');
        layer.appendChild(dotEl);

        let total = 0;
        try {
          total = pathEl.getTotalLength();
        } catch {
          total = 0;
        }
        if (total > 0) {
          pathEls.push({ path: pathEl, total, dot: dotEl, baseBpm: fp.baseBpm || 72 });
        }
      }
    }

    if (reducedMotion || pathEls.length === 0) {
      return () => {
        while (layer.firstChild) {
          layer.removeChild(layer.firstChild);
        }
      };
    }

    let rafId = 0;
    const startTs = performance.now();
    const tick = (now: number) => {
      const elapsedSec = (now - startTs) / 1000;
      const bpm = usePlateStore.getState().activeBpm || TACTILE_CONSTANTS.RESTING_BPM;
      for (const item of pathEls) {
        const speedCyclesPerSec = (bpm / item.baseBpm) * 0.45;
        const frac = (elapsedSec * speedCyclesPerSec) % 1;
        const pt = item.path.getPointAtLength(frac * item.total);
        item.dot.setAttribute('x', (pt.x - 3).toFixed(1));
        item.dot.setAttribute('y', (pt.y - 3).toFixed(1));
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      while (layer.firstChild) {
        layer.removeChild(layer.firstChild);
      }
    };
  }, [fillHeight, validFlowPaths, reducedMotion, tactileDepth]);

  const handleUnlockAudio = useCallback(async () => {
    const controller = controllerRef.current;
    if (!controller) return;
    await controller.unlockAudio();
    setAudioUnlocked(true);
  }, [setAudioUnlocked]);

  const handleUnlockAudioRef = useRef(handleUnlockAudio);
  handleUnlockAudioRef.current = handleUnlockAudio;

  // Wire Android TalkBack Direct-Touch canvas bounds & hover stream strictly in interactive mode.
  // Automatically deactivates whenever any <dialog> modal opens, 3D relief opens, tab backgrounds,
  // or bounds are zero/degenerate so TalkBack always stays 100% functional on app chrome & modals.
  useEffect(() => {
    if (
      mode !== 'interactive' ||
      typeof window === 'undefined' ||
      typeof document === 'undefined'
    ) {
      talkBackRegionActiveRef.current = false;
      syncTalkBackBoundsRef.current = () => {};
      return;
    }

    let lastBoundsKey: string | null = null;

    const pushBounds = (bounds: CanvasRegionBounds): void => {
      const wasActive = talkBackRegionActiveRef.current;
      talkBackRegionActiveRef.current = bounds.active;
      if (wasActive && !bounds.active) {
        controllerRef.current?.handleExternalHoverPoint('end', 0, 0);
      }
      const key = serializeTalkBackBoundsKey(bounds);
      if (key === lastBoundsKey) {
        return;
      }
      lastBoundsKey = key;
      void setTalkBackCanvasRegion(bounds);
    };

    const syncBounds = (reliefOpen = threeReliefOpenRef.current): void => {
      const containerEl = containerRef.current;
      const hasOpenDialog = document.querySelector('dialog[open]') !== null;
      const rect = containerEl ? containerEl.getBoundingClientRect() : null;
      const next = computeTalkBackCanvasBounds({
        mode,
        hasOpenDialog,
        documentHidden: document.hidden,
        threeReliefOpen: reliefOpen,
        rect,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
      });
      pushBounds(next);
    };

    const handleBoundsSignal = (): void => {
      syncBounds();
    };

    syncTalkBackBoundsRef.current = (reliefOpen: boolean) => {
      syncBounds(reliefOpen);
    };
    syncBounds();

    let resizeObserver: ResizeObserver | null = null;
    const containerEl = containerRef.current;
    if (containerEl && typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(handleBoundsSignal);
      resizeObserver.observe(containerEl);
    }

    let mutationObserver: MutationObserver | null = null;
    if (document.body && typeof MutationObserver !== 'undefined') {
      mutationObserver = new MutationObserver(handleBoundsSignal);
      mutationObserver.observe(document.body, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['open'],
      });
    }

    window.addEventListener('resize', handleBoundsSignal, { passive: true });
    window.addEventListener('scroll', handleBoundsSignal, { passive: true, capture: true });
    window.visualViewport?.addEventListener('resize', handleBoundsSignal, { passive: true });
    window.visualViewport?.addEventListener('scroll', handleBoundsSignal, { passive: true });
    document.addEventListener('visibilitychange', handleBoundsSignal);

    const unsubscribeHover = subscribeTalkBackDirectHover((event: DirectHoverEvent) => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const hasViewport = Number.isFinite(vw) && vw > 0 && Number.isFinite(vh) && vh > 0;
      const clientX = hasViewport ? event.xFrac * vw : 0;
      const clientY = hasViewport ? event.yFrac * vh : 0;

      if (event.phase === 'end') {
        lastTouchDragMsRef.current = performance.now();
        controllerRef.current?.handleExternalHoverPoint('end', clientX, clientY);
        return;
      }

      if (!talkBackRegionActiveRef.current) {
        controllerRef.current?.handleExternalHoverPoint('end', clientX, clientY);
        return;
      }

      if (layoutRectsDirtyRef.current || !cachedContainerRectRef.current) {
        syncCachedLayoutRectsRef.current();
      }
      if (bottomDockRefRef.current) {
        controllerRef.current?.setBottomDockElement(bottomDockRefRef.current.current);
      }

      if (event.phase === 'start') {
        if (!audioUnlockedRef.current && !hapticsOnlyRef.current) {
          void handleUnlockAudioRef.current();
        }
      } else {
        lastTouchDragMsRef.current = performance.now();
      }

      if (hasViewport) {
        controllerRef.current?.handleExternalHoverPoint(event.phase, clientX, clientY);
      }
    });

    return () => {
      unsubscribeHover();
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
      window.removeEventListener('resize', handleBoundsSignal);
      window.removeEventListener('scroll', handleBoundsSignal, true);
      window.visualViewport?.removeEventListener('resize', handleBoundsSignal);
      window.visualViewport?.removeEventListener('scroll', handleBoundsSignal);
      document.removeEventListener('visibilitychange', handleBoundsSignal);
      syncTalkBackBoundsRef.current = () => {};
      if (talkBackRegionActiveRef.current) {
        talkBackRegionActiveRef.current = false;
        controllerRef.current?.handleExternalHoverPoint('end', 0, 0);
      }
      void setTalkBackCanvasRegion(INACTIVE_TALKBACK_BOUNDS);
    };
  }, [mode]);

  useEffect(() => {
    syncTalkBackBoundsRef.current(threeReliefOpen);
  }, [threeReliefOpen]);

  const finishTrackedPointer = useCallback(
    (pointerId: number, cancelled: boolean) => {
      if (!activePointersRef.current.has(pointerId)) {
        return;
      }

      const containerEl = containerRef.current;
      if (containerEl) {
        try {
          if (containerEl.hasPointerCapture(pointerId)) {
            containerEl.releasePointerCapture(pointerId);
          }
        } catch {
          // Ignore unsupported pointer capture release.
        }
      }

      const gesture = twoFingerStateRef.current;
      if (cancelled && gesture) {
        gesture.maxPointers = 99;
      }
      if (singlePointerDragRef.current?.pointerId === pointerId) {
        if (singlePointerDragRef.current.dragged) {
          lastTouchDragMsRef.current = performance.now();
        }
        singlePointerDragRef.current = null;
      }
      if (gesture && gesture.maxPointers >= 2) {
        lastTouchDragMsRef.current = performance.now();
      }
      activePointersRef.current.delete(pointerId);
      gesture?.currents.delete(pointerId);

      if (activePointersRef.current.size > 0) {
        return;
      }

      const now = performance.now();
      const wasPinchPan = Boolean(gesture?.pinchPanMode);
      const isCleanThreeFingerTap = Boolean(
        gesture &&
          !cancelled &&
          gesture.maxPointers === 3 &&
          !gesture.pinchPanMode &&
          !gesture.scrubFired &&
          gesture.startMs > 0 &&
          now - gesture.startMs <= THREE_FINGER_TAP_MAX_MS &&
          gesture.maxTravelPx < THREE_FINGER_TAP_MAX_TRAVEL_PX
      );
      const isCleanTwoFingerTap = Boolean(
        gesture &&
          gesture.active &&
          gesture.maxPointers === 2 &&
          !gesture.pinchPanMode &&
          !gesture.scrubFired &&
          now - gesture.startMs <= TWO_FINGER_TAP_MAX_MS &&
          gesture.maxTravelPx < TWO_FINGER_TAP_MAX_TRAVEL_PX
      );
      const tourWasActiveAtSeqStart = gesture?.tourActiveAtSeqStart ?? false;
      twoFingerStateRef.current = null;
      controllerRef.current?.resumeSingleFingerAfterMultiTouch();

      if (wasPinchPan) {
        flushPendingPinchRaf();
        if (zoomFactorRef.current < ZOOM_SNAP_ONE_THRESHOLD) {
          lastAnnouncedZoomTierRef.current = TACTILE_ZOOM_MIN;
          applyZoomViewBoxImperative({ ...baseViewBoxRef.current }, TACTILE_ZOOM_MIN, {
            announceMilestones: false,
            syncReact: true,
            invalidateRects: true,
          });
        } else {
          layoutRectsDirtyRef.current = true;
          controllerRef.current?.invalidateLayoutRect();
          setSyncedViewBox({ ...currentViewBoxRef.current });
          setZoomLevel(zoomFactorRef.current);
        }
        if (latestPointerNormRef.current) {
          drawRaycastFrameRef.current(latestPointerNormRef.current);
        }
        return;
      }

      if (isCleanThreeFingerTap) {
        if (zoomFactorRef.current > ZOOM_READOUT_THRESHOLD) {
          resetZoom(true);
        }
        return;
      }

      if (!isCleanTwoFingerTap) {
        return;
      }

      if (now - twoFingerLastTapMsRef.current <= MAGIC_TAP_WINDOW_MS) {
        twoFingerLastTapMsRef.current = 0;
        if (
          tourWasActiveOnFirstTwoFingerTapRef.current ||
          tourActiveRef.current ||
          Boolean(controllerRef.current?.isGuidedTourActive())
        ) {
          tourWasActiveOnFirstTwoFingerTapRef.current = false;
          handleSilenceAll();
        } else {
          handleStartTour();
        }
      } else {
        twoFingerLastTapMsRef.current = now;
        tourWasActiveOnFirstTwoFingerTapRef.current = tourWasActiveAtSeqStart;
        handleSilenceAll();
      }
    },
    [
      applyZoomViewBoxImperative,
      flushPendingPinchRaf,
      handleSilenceAll,
      handleStartTour,
      resetZoom,
    ]
  );

  useEffect(() => {
    const handleWindowPointerEnd = (event: PointerEvent) => {
      finishTrackedPointer(event.pointerId, event.type === 'pointercancel');
    };
    const handleWindowBlur = () => {
      clearPointerTracking(true);
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        clearPointerTracking(true);
      }
    };

    window.addEventListener('pointerup', handleWindowPointerEnd);
    window.addEventListener('pointercancel', handleWindowPointerEnd);
    window.addEventListener('blur', handleWindowBlur);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.removeEventListener('pointerup', handleWindowPointerEnd);
      window.removeEventListener('pointercancel', handleWindowPointerEnd);
      window.removeEventListener('blur', handleWindowBlur);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [finishTrackedPointer, clearPointerTracking]);

  const handlePointerDownCapture = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    if (activePointersRef.current.size >= 1 && !activePointersRef.current.has(e.pointerId)) {
      controllerRef.current?.pauseSingleFingerForMultiTouch();
    }
  }, []);

  const handlePointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (layoutRectsDirtyRef.current || !cachedContainerRectRef.current || !cachedSvgRectRef.current) {
        syncCachedLayoutRects();
      }
      if (bottomDockRefRef.current) {
        controllerRef.current?.setBottomDockElement(bottomDockRefRef.current.current);
      }
      const now = performance.now();
      const wasEmpty = activePointersRef.current.size === 0;
      const pos: PointerPos = { x: e.clientX, y: e.clientY };
      activePointersRef.current.add(e.pointerId);
      if (wasEmpty) {
        singlePointerDragRef.current = {
          pointerId: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          dragged: false,
        };
      } else if (singlePointerDragRef.current) {
        singlePointerDragRef.current.dragged = true;
        lastTouchDragMsRef.current = now;
      }

      let gesture = twoFingerStateRef.current;
      if (wasEmpty || !gesture) {
        gesture = createTwoFingerState(
          e.pointerId,
          pos,
          tourActiveRef.current || now - lastTourStoppedAtMsRef.current < 80,
          currentViewBoxRef.current
        );
        twoFingerStateRef.current = gesture;
      } else {
        gesture.currents.set(e.pointerId, pos);
        gesture.maxPointers = Math.max(gesture.maxPointers, activePointersRef.current.size);

        if (activePointersRef.current.size >= 2) {
          controllerRef.current?.pauseSingleFingerForMultiTouch();
          fingerDotGroupRef.current?.setAttribute('opacity', '0');
          fingerRingRef.current?.setAttribute('opacity', '0');
          if (loupeRef.current) {
            loupeRef.current.style.opacity = '0';
          }
          for (const pid of activePointersRef.current) {
            try {
              e.currentTarget.setPointerCapture(pid);
            } catch {
              // Ignore unsupported pointer capture.
            }
          }
        }

        if (activePointersRef.current.size === 2 && (!gesture.active || gesture.pinchPanMode)) {
          const isRepinch = gesture.pinchPanMode;
          gesture.active = true;
          if (!isRepinch) {
            gesture.startMs = now;
            gesture.maxTravelPx = 0;
            gesture.scrubFired = false;
            gesture.pinchPanMode = false;
          }
          gesture.startViewBox = { ...currentViewBoxRef.current };
          gesture.startZoom = computeZoomFromViewBox(
            baseViewBoxRef.current,
            currentViewBoxRef.current
          );
          gesture.starts.clear();
          const pts: PointerPos[] = [];
          for (const [pid, pt] of gesture.currents.entries()) {
            const copy = { x: pt.x, y: pt.y };
            gesture.starts.set(pid, copy);
            pts.push(copy);
          }
          if (pts.length === 2 && pts[0] && pts[1]) {
            gesture.startCentroidX = (pts[0].x + pts[1].x) / 2;
            gesture.startCentroidY = (pts[0].y + pts[1].y) / 2;
            gesture.startPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
          }
        } else if (activePointersRef.current.size === 3) {
          gesture.starts.set(e.pointerId, pos);
        }
      }

      if (!audioUnlocked && !hapticsOnly) {
        void handleUnlockAudio();
      }
    },
    [audioUnlocked, hapticsOnly, handleUnlockAudio, syncCachedLayoutRects]
  );

  const handlePointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (!activePointersRef.current.has(e.pointerId)) {
        return;
      }
      const dragTrack = singlePointerDragRef.current;
      if (dragTrack && dragTrack.pointerId === e.pointerId && !dragTrack.dragged) {
        if (Math.hypot(e.clientX - dragTrack.x, e.clientY - dragTrack.y) > 10) {
          dragTrack.dragged = true;
          lastTouchDragMsRef.current = performance.now();
        }
      }
      const gesture = twoFingerStateRef.current;
      if (!gesture) {
        return;
      }
      gesture.currents.set(e.pointerId, { x: e.clientX, y: e.clientY });

      const startPos = gesture.starts.get(e.pointerId);
      if (startPos) {
        const travel = Math.hypot(e.clientX - startPos.x, e.clientY - startPos.y);
        if (travel > gesture.maxTravelPx) {
          gesture.maxTravelPx = travel;
        }
      }

      if (
        !gesture.active ||
        gesture.maxPointers !== 2 ||
        gesture.scrubFired ||
        gesture.currents.size !== 2 ||
        gesture.starts.size !== 2
      ) {
        return;
      }

      const [first, second] = Array.from(gesture.currents.entries());
      if (!first || !second) {
        return;
      }
      const start1 = gesture.starts.get(first[0]);
      const start2 = gesture.starts.get(second[0]);
      if (!start1 || !start2) {
        return;
      }

      const p1 = first[1];
      const p2 = second[1];
      const curDist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      const distDelta = Math.abs(curDist - gesture.startPinchDist);
      const curMidX = (p1.x + p2.x) / 2;
      const curMidY = (p1.y + p2.y) / 2;
      const midShift = Math.hypot(
        curMidX - gesture.startCentroidX,
        curMidY - gesture.startCentroidY
      );

      if (!gesture.pinchPanMode) {
        const enteredPinchPan =
          distDelta >= PINCH_START_DIST_DELTA_PX ||
          (gesture.startZoom > ZOOM_READOUT_THRESHOLD &&
            midShift >= PAN_START_MIDPOINT_DELTA_PX);
        if (enteredPinchPan) {
          gesture.pinchPanMode = true;
          twoFingerLastTapMsRef.current = 0;
        } else if (gesture.startZoom <= ZOOM_READOUT_THRESHOLD) {
          const dx1 = p1.x - start1.x;
          const dx2 = p2.x - start2.x;
          const centroidDx = Math.abs(curMidX - gesture.startCentroidX);
          const centroidDy = Math.abs(curMidY - gesture.startCentroidY);
          const isHorizontalScrub =
            dx1 * dx2 > 0 &&
            Math.abs(dx1) >= TWO_FINGER_SCRUB_MIN_PER_FINGER_DX_PX &&
            Math.abs(dx2) >= TWO_FINGER_SCRUB_MIN_PER_FINGER_DX_PX &&
            centroidDx >= TWO_FINGER_SCRUB_MIN_DX_PX &&
            centroidDx > centroidDy * 1.2;
          if (isHorizontalScrub) {
            gesture.scrubFired = true;
            twoFingerLastTapMsRef.current = 0;
            handleResetPlateView();
            return;
          }
        }
      }

      if (!gesture.pinchPanMode || threeReliefOpen) {
        return;
      }

      const safeStartDist = Math.max(12, gesture.startPinchDist);
      const rawZoom = gesture.startZoom * (curDist / safeStartDist);
      const latestZoom = pendingPinchFrameRef.current?.zoom ?? zoomFactorRef.current;
      const nextZoom =
        rawZoom < latestZoom && rawZoom < ZOOM_SNAP_ONE_THRESHOLD
          ? TACTILE_ZOOM_MIN
          : clampTactileZoom(rawZoom);
      const nextVb = computeAnchoredZoomViewBox(
        baseViewBoxRef.current,
        gesture.startViewBox,
        cachedSvgRectRef.current,
        gesture.startCentroidX,
        gesture.startCentroidY,
        curMidX,
        curMidY,
        nextZoom
      );

      pendingPinchFrameRef.current = { vb: nextVb, zoom: nextZoom };
      if (pinchRafRef.current === null) {
        pinchRafRef.current = requestAnimationFrame(() => {
          pinchRafRef.current = null;
          const latest = pendingPinchFrameRef.current;
          pendingPinchFrameRef.current = null;
          if (!latest) {
            return;
          }
          applyZoomViewBoxImperative(latest.vb, latest.zoom, {
            announceMilestones: true,
            syncReact: false,
            invalidateRects: false,
          });
        });
      }
    },
    [handleResetPlateView, threeReliefOpen, applyZoomViewBoxImperative]
  );

  const handlePointerUpOrCancel = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      finishTrackedPointer(e.pointerId, e.type === 'pointercancel');
    },
    [finishTrackedPointer]
  );

  const handleStageClick = useCallback(() => {
    const now = performance.now();
    if (singlePointerDragRef.current?.dragged || now - lastTouchDragMsRef.current < 450) {
      return;
    }
    if (overviewSpokenPlateIdRef.current !== plate.id) {
      overviewSpokenPlateIdRef.current = plate.id;
      handleSpeakOverview();
    } else {
      handleStepRegion(1);
    }
  }, [plate.id, handleSpeakOverview, handleStepRegion]);

  const handleStageKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLDivElement>) => {
      if (e.altKey || e.ctrlKey || e.metaKey) {
        return;
      }
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        e.preventDefault();
        handleStepRegion(1);
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        e.preventDefault();
        handleStepRegion(-1);
      } else if (e.key === 'Home') {
        e.preventDefault();
        handleStepRegion('first');
      } else if (e.key === 'End') {
        e.preventDefault();
        handleStepRegion('last');
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        handleSpeakActiveRegionDetail();
      } else if (e.key === 'o' || e.key === 'O') {
        e.preventDefault();
        handleSpeakOverview();
      } else if (e.key === 't' || e.key === 'T') {
        e.preventDefault();
        handleToggleTour();
      } else if (e.key === 'w' || e.key === 'W') {
        e.preventDefault();
        handleAroundMe();
      } else if (e.key === 'i' || e.key === 'I') {
        e.preventDefault();
        handleToggleIsolateActiveRegion();
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        handleToggleBeaconActiveRegion();
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        zoomByMultiplier(KEYBOARD_ZOOM_STEP, undefined, { announceAt: true });
      } else if (e.key === '-') {
        e.preventDefault();
        zoomByMultiplier(1 / KEYBOARD_ZOOM_STEP, undefined, { announceAt: true });
      } else if (e.key === '0') {
        e.preventDefault();
        resetZoom(true);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        setIsolatedRegion(null);
        handleSilenceAll();
      }
    },
    [
      handleStepRegion,
      handleSpeakActiveRegionDetail,
      handleSpeakOverview,
      handleToggleTour,
      handleAroundMe,
      handleToggleIsolateActiveRegion,
      handleToggleBeaconActiveRegion,
      zoomByMultiplier,
      resetZoom,
      setIsolatedRegion,
      handleSilenceAll,
    ]
  );

  useEffect(() => {
    if (!tourActive || typeof window === 'undefined') {
      return;
    }
    const handleWindowEscape = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key !== 'Escape') {
        return;
      }
      if (typeof document !== 'undefined' && document.querySelector('dialog[open]') !== null) {
        return;
      }
      event.preventDefault();
      handleSilenceAll();
    };
    window.addEventListener('keydown', handleWindowEscape);
    return () => {
      window.removeEventListener('keydown', handleWindowEscape);
    };
  }, [tourActive, handleSilenceAll]);

  const handleSplitSliderKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLDivElement>) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
        e.preventDefault();
        setVectorPhotoBlend(Math.max(0, vectorPhotoBlend - 5));
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
        e.preventDefault();
        setVectorPhotoBlend(Math.min(100, vectorPhotoBlend + 5));
      } else if (e.key === 'Home') {
        e.preventDefault();
        setVectorPhotoBlend(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        setVectorPhotoBlend(100);
      } else if (e.key === 'PageDown') {
        e.preventDefault();
        setVectorPhotoBlend(Math.max(0, vectorPhotoBlend - 20));
      } else if (e.key === 'PageUp') {
        e.preventDefault();
        setVectorPhotoBlend(Math.min(100, vectorPhotoBlend + 20));
      }
    },
    [vectorPhotoBlend, setVectorPhotoBlend]
  );

  const handleSplitPointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.buttons === 0 && e.pointerType === 'mouse') return;
      const rect = cachedContainerRectRef.current;
      if (!rect || rect.width <= 0) return;
      const pct = ((e.clientX - rect.left) / rect.width) * 100;
      setVectorPhotoBlend(Math.min(100, Math.max(0, Math.round(pct))));
    },
    [setVectorPhotoBlend]
  );

  const handleRegionButtonClick = useCallback(
    (region: SemanticRegion) => {
      setActiveRegion(region.id);
      const label = locale === 'de' && region.labelDe ? region.labelDe : region.label;
      const desc = locale === 'de' && region.descriptionDe ? region.descriptionDe : region.description;
      const rawBearing = region.clockBearing ?? region.neighborHint;
      const localizedBearing = localizeClockBearing(rawBearing, locale);
      const spoken = formatRegionSpokenText(label, desc, locale, rawBearing);
      const atSummary = localizedBearing ? `${label}, ${localizedBearing}.` : `${label}.`;
      const isVoiceMuted = useVoiceStore.getState().muted;
      if (hapticsOnly || isVoiceMuted || !controllerRef.current) {
        announceToAT(atSummary, 'normal', containerRef.current, {
          channel: 'canvas',
          forceFallback: true,
        });
        if (!controllerRef.current) {
          useVoiceStore.getState().setLastSpokenText(spoken);
        }
      } else {
        void controllerRef.current.speakText(spoken, locale, 'barge_in');
      }
    },
    [locale, hapticsOnly, setActiveRegion]
  );

  const isSpecimen = mode === 'specimen';
  const isDarkInstrument = mode === 'dark_instrument';

  const chromeWidthClass = isSpecimen
    ? 'w-full'
    : 'mx-auto w-full max-w-[560px] xl:max-w-[600px]';

  const frameClass = fillHeight
    ? 'relative flex h-full min-h-0 w-full flex-1 bg-[var(--ft-bg)]'
    : isSpecimen
      ? 'relative w-full bg-[var(--ft-deck-tray)] p-3 sm:p-5'
      : isDarkInstrument
        ? 'relative w-full border-[length:var(--ft-hairline-width)] border-[var(--ft-border-interactive-tinted)] bg-[var(--ft-surface-espresso)] text-[var(--ft-espresso-ink)]'
        : 'relative mx-auto w-full max-w-[560px] xl:max-w-[600px] border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)]';

  const stageBgClass = isSpecimen
    ? 'bg-[var(--ft-deck-paper)]'
    : isDarkInstrument
      ? 'bg-[var(--ft-surface-espresso)]'
      : 'bg-[var(--ft-bg)]';

  const stageSizeClass = fillHeight
    ? 'h-full min-h-0 w-full flex-1'
    : 'min-h-[65dvh] w-full sm:min-h-[540px]';

  const stagePaddingClass = fillHeight ? 'px-3 py-2' : 'f13-bezel-gutter';

  const pinSizeSvg = Number(
    ((syncedViewBox.width / Math.max(1, plate.viewBox.width)) * 6).toFixed(2)
  );
  const pinHalfSvg = pinSizeSvg / 2;

  return (
    <div
      id="tactile-plate"
      tabIndex={-1}
      className={
        fillHeight
          ? `flex h-full min-h-0 w-full flex-1 flex-col ${className}`
          : `flex flex-col gap-2 ${className}`
      }
    >
      {/* Pure 4-Dot Framed Tactile Stage */}
      <div className={frameClass}>
        {isSpecimen ? <F13FiducialDots variant="inner" /> : null}

        <div className={fillHeight ? 'relative flex h-full min-h-0 w-full flex-1' : 'relative w-full'}>
          {!isSpecimen ? (
            <F13FiducialDots
              variant="inner"
              className={isDarkInstrument ? 'z-[6] f13-fiducial-on-dark' : 'z-[6]'}
            />
          ) : null}

          {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- W3C ARIA 1.2 role="application" tactile plate requires direct keyboard, AT double-tap & multi-touch handling */}
          <div
            ref={containerRef}
            role="application"
            // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- W3C ARIA 1.2 role="application" surface must be keyboard-focusable for Braille/arrow stepping
            tabIndex={0}
            data-ft-plate-stage="true"
            aria-label={`${t.canvasLabel}: ${locale === 'de' && plate.titleDe ? plate.titleDe : plate.title}`}
            aria-roledescription={t.roleDescription}
            aria-describedby={canvasDescId}
            data-bezel-x={TACTILE_CONSTANTS.BEZEL_DEAD_ZONE_GUTTER_X_PX}
            data-bezel-y={TACTILE_CONSTANTS.BEZEL_DEAD_ZONE_GUTTER_Y_PX}
            onClick={handleStageClick}
            onPointerDownCapture={handlePointerDownCapture}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUpOrCancel}
            onPointerCancel={handlePointerUpOrCancel}
            onKeyDown={handleStageKeyDown}
            onContextMenu={(e) => e.preventDefault()}
            className={`f13-tactile-surface ${stagePaddingClass} relative overflow-hidden ${stageSizeClass} ${stageBgClass}`}
          >
            {/* Optional 3D Swiss Plaster Relief (only on non-minimal pages that opt in) */}
            {threeReliefOpen && !fillHeight ? (
              <div className="absolute inset-0 z-10">
                <Suspense
                  fallback={
                    <div className="flex h-full w-full items-center justify-center bg-[var(--ft-deck-tray)] text-[0.875rem] leading-[1.35] text-[var(--ft-deck-muted)]">
                      {t.loading3d}
                    </div>
                  }
                >
                  <LazyThreeReliefCanvas
                    svgMarkup={plate.svg}
                    regions={plate.livingAid.regions}
                    photoUrl={resolvedPhotoUrl}
                    activeRegionId={activeRegionId}
                    pointerNorm={pointerNormFor3D}
                    variant={isDarkInstrument ? 'stage-dark' : 'register-b'}
                    className="h-full w-full"
                  />
                </Suspense>
              </div>
            ) : null}

            {/* Aligned Espresso photo split layer (subpages only, pixel-synced with zoomed viewBox) */}
            {showPhotoLayer && resolvedPhotoUrl && vectorPhotoBlend > 0 && !threeReliefOpen ? (
              <div
                ref={photoClipRef}
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 z-[2] overflow-hidden"
              >
                <div className={`${stagePaddingClass} h-full w-full`}>
                  <div className="relative h-full w-full overflow-hidden">
                    <img
                      ref={photoImgRef}
                      src={resolvedPhotoUrl}
                      alt=""
                      aria-hidden="true"
                      draggable={false}
                      className="block h-full w-full object-contain will-change-transform"
                    />
                  </div>
                </div>
              </div>
            ) : null}

            {showPhotoLayer && resolvedPhotoUrl && vectorPhotoBlend > 0 && !threeReliefOpen ? (
              <span
                ref={splitDividerRef}
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-0 z-[5] w-[1px] bg-[var(--ft-fg)]"
              />
            ) : null}

            {/* Sanitized SVG Viewport mounted strictly via DOMParser allowlist cloner */}
            <div
              ref={svgHostRef}
              data-tactile-depth={tactileDepth}
              data-label-halo={labelHaloActive ? 'true' : 'false'}
              className="f13-svg-host relative z-[1] h-full w-full"
              aria-hidden="true"
            />

            {/* SVG overlay for 120Hz yellow fingertip contact circle (always active) plus subpage markers/pins */}
            {!threeReliefOpen ? (
              <svg
                ref={overlaySvgRef}
                viewBox={formatViewBox(syncedViewBox)}
                preserveAspectRatio="xMidYMid meet"
                aria-hidden="true"
                className={`${stagePaddingClass} pointer-events-none absolute inset-0 z-[3] h-full w-full`}
              >
                {!fillHeight ? (
                  <>
                    <g ref={flowLayerRef} data-ft-flow="true" />
                    {tactileDepth !== 'frame'
                      ? plate.livingAid.comparisonMarkers.map((marker) => {
                          const mx = plate.viewBox.x + marker.xNorm * plate.viewBox.width;
                          const my = plate.viewBox.y + marker.yNorm * plate.viewBox.height;
                          return (
                            <g key={marker.id}>
                              <line
                                x1={mx}
                                y1={plate.viewBox.y}
                                x2={mx}
                                y2={plate.viewBox.y + plate.viewBox.height}
                                stroke="var(--ft-accent)"
                                strokeWidth="1"
                                strokeDasharray="3 3"
                              />
                              <rect
                                x={mx - 4}
                                y={my - 4}
                                width="8"
                                height="8"
                                fill="var(--ft-accent)"
                                stroke="var(--ft-accent-ink)"
                                strokeWidth="1"
                              />
                            </g>
                          );
                        })
                      : null}
                    {/* Crisp F13 #FFCF22 bounding outline for active/isolated regions without matching DOM IDs */}
                    {tactileDepth !== 'frame' && fallbackHighlightRegions.length > 0 ? (
                      <g data-ft-region-overlay="true">
                        {fallbackHighlightRegions.map((region) => {
                          const { minX, minY, maxX, maxY } = region.bbox;
                          const width = maxX - minX;
                          const height = maxY - minY;
                          if (
                            !Number.isFinite(minX) ||
                            !Number.isFinite(minY) ||
                            !Number.isFinite(width) ||
                            !Number.isFinite(height) ||
                            width <= 0 ||
                            height <= 0
                          ) {
                            return null;
                          }
                          const isIsolatedOverlay = isolatedRegionId === region.id;
                          return (
                            <rect
                              key={region.id}
                              x={minX}
                              y={minY}
                              width={width}
                              height={height}
                              fill="#FFCF22"
                              fillOpacity={isIsolatedOverlay ? '0.09' : '0.04'}
                              stroke="#FFCF22"
                              strokeWidth={isIsolatedOverlay ? '2' : '1.5'}
                              vectorEffect="non-scaling-stroke"
                            />
                          );
                        })}
                      </g>
                    ) : null}
                    {showBezierAnchors
                      ? anchors.map((pt, idx) => (
                          <rect
                            key={`${pt.x.toFixed(1)}-${pt.y.toFixed(1)}-${idx}`}
                            x={pt.x - 3}
                            y={pt.y - 3}
                            width="6"
                            height="6"
                            fill="var(--ft-surface-inset)"
                            stroke="var(--ft-ink-secondary)"
                            strokeWidth="0.6"
                          />
                        ))
                      : null}
                    {spatialPin ? (
                      <g data-spatial-pin="true">
                        <line
                          x1={syncedViewBox.x}
                          y1={spatialPin.svgY}
                          x2={syncedViewBox.x + syncedViewBox.width}
                          y2={spatialPin.svgY}
                          stroke="var(--ft-accent)"
                          strokeWidth="0.5"
                          vectorEffect="non-scaling-stroke"
                          opacity="0.9"
                        />
                        <line
                          x1={spatialPin.svgX}
                          y1={syncedViewBox.y}
                          x2={spatialPin.svgX}
                          y2={syncedViewBox.y + syncedViewBox.height}
                          stroke="var(--ft-accent)"
                          strokeWidth="0.5"
                          vectorEffect="non-scaling-stroke"
                          opacity="0.9"
                        />
                        <rect
                          x={spatialPin.svgX - pinHalfSvg}
                          y={spatialPin.svgY - pinHalfSvg}
                          width={pinSizeSvg}
                          height={pinSizeSvg}
                          fill="var(--ft-accent)"
                          stroke="var(--ft-accent-ink)"
                          strokeWidth="0.75"
                          vectorEffect="non-scaling-stroke"
                        />
                      </g>
                    ) : null}
                  </>
                ) : null}
                {/* 120Hz F13 Signature Yellow fingertip contact circle (visible in screen recordings & demos) */}
                <g ref={fingerDotGroupRef} data-ft-finger-dot="true" opacity="0">
                  <circle
                    ref={fingerRingRef}
                    cx="0"
                    cy="0"
                    r="0"
                    fill="none"
                    stroke="#FFCF22"
                    strokeWidth="2.5"
                    vectorEffect="non-scaling-stroke"
                    opacity="0"
                  />
                  <circle
                    ref={fingerCoreRef}
                    cx="0"
                    cy="0"
                    r="0"
                    fill="#FFCF22"
                    fillOpacity="0.9"
                    stroke="#111111"
                    strokeWidth="1.5"
                    vectorEffect="non-scaling-stroke"
                  />
                </g>
              </svg>
            ) : null}

            {/* Optional 2D Raycast Visibility Shadow Canvas */}
            {showRaycast && !threeReliefOpen ? (
              <canvas
                ref={raycastCanvasRef}
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-[28px] inset-y-[18px] z-[4] h-[calc(100%-36px)] w-[calc(100%-56px)]"
              />
            ) : null}

            {/* Optional Offset Tactile Loupe */}
            {!fillHeight ? (
              <div
                ref={loupeRef}
                aria-hidden="true"
                className="pointer-events-none absolute left-0 top-0 z-[7] border-[length:var(--ft-hairline-width)] border-[var(--ft-accent)] bg-[var(--ft-surface-espresso)] px-2.5 py-1.5 text-[0.75rem] leading-[1.35] text-[var(--ft-espresso-ink)] opacity-0"
              >
                <span ref={loupeRegionRef} className="block font-medium text-[var(--ft-accent)]" />
                <span
                  ref={loupeCoordRef}
                  className="f13-tnum block text-[0.6875rem] leading-[1.3] text-[var(--ft-espresso-meta)]"
                />
              </div>
            ) : null}
          </div>

          <p id={canvasDescId} className="sr-only">
            {t.atInstructions}
          </p>

          {/* Minimal F13 Zoom Readout & Reset Control (renders NOTHING at 1x) */}
          {zoomLevel > ZOOM_READOUT_THRESHOLD && !threeReliefOpen ? (
            <button
              type="button"
              onClick={() => resetZoom(true)}
              aria-label={formatZoomResetAriaLabel(zoomLevel, locale)}
              className="f13-tnum absolute right-2 top-2 z-[9] min-h-[48px] min-w-[48px] rounded-none border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-3 text-[0.75rem] font-normal leading-[1.35] tracking-[0.24px] text-[var(--ft-fg)] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)]"
            >
              {formatZoomBadgeLabel(zoomLevel, locale)}
            </button>
          ) : null}

          {/* Vector <-> Photo Split Handle (only when photo layer explicitly requested) */}
          {showPhotoLayer && resolvedPhotoUrl && !threeReliefOpen ? (
            <div
              ref={splitHandleRef}
              role="slider"
              tabIndex={0}
              aria-label={t.splitSliderLabel}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(vectorPhotoBlend)}
              aria-valuetext={`${Math.round(vectorPhotoBlend)}%`}
              onKeyDown={handleSplitSliderKeyDown}
              onPointerMove={handleSplitPointerMove}
              onPointerDown={(e) => {
                e.stopPropagation();
                syncCachedLayoutRects();
                try {
                  e.currentTarget.setPointerCapture(e.pointerId);
                } catch {
                  // ignore
                }
              }}
              className="absolute inset-y-0 left-0 z-[8] flex w-[48px] -translate-x-1/2 cursor-ew-resize items-center justify-center touch-none"
            >
              <span aria-hidden="true" className="h-full w-[1px] bg-[var(--ft-fg)] opacity-60" />
              <span
                aria-hidden="true"
                className="absolute size-[12px] border-[length:var(--ft-hairline-width)] border-[var(--ft-fg)] bg-[var(--ft-accent)]"
              />
            </div>
          ) : null}
        </div>
      </div>

      {/* Perceptually Sorted Accessible Region List Mode (enabled on specimen postcards & opt-in controls, never on /) */}
      {(showControls || (!fillHeight && mode === 'specimen')) && regionListMode ? (
        <section
          aria-label={t.regionListLabel}
          className={`${chromeWidthClass} border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)]`}
        >
          <div className="flex min-h-[48px] items-center justify-between border-b-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-3 py-2">
            <h2 className="text-[0.875rem] font-medium leading-[1.35] tracking-[0.24px]">
              {t.regionListLabel}
            </h2>
            <span className="f13-tnum text-[0.75rem] leading-[1.35] text-[var(--ft-ink-secondary)]">
              {sortedRegions.length}
            </span>
          </div>
          {sortedRegions.length === 0 ? (
            <p className="p-3 text-[0.875rem] leading-[1.35] text-[var(--ft-ink-secondary)]">
              {t.noRegions}
            </p>
          ) : (
            <ul className="m-0 list-none p-0">
              {sortedRegions.map((region, idx) => {
                const label = locale === 'de' && region.labelDe ? region.labelDe : region.label;
                const desc =
                  locale === 'de' && region.descriptionDe
                    ? region.descriptionDe
                    : region.description;
                const localizedBearing = localizeClockBearing(region.clockBearing, locale);
                const localizedNeighbor = localizeClockBearing(region.neighborHint, locale);
                const isSelected = activeRegionId === region.id;
                const isIsolated = isolatedRegionId === region.id;
                return (
                  <li
                    key={region.id}
                    className={`flex items-stretch justify-between ${
                      idx > 0
                        ? 'border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)]'
                        : ''
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleRegionButtonClick(region)}
                      aria-pressed={isSelected}
                      className={`flex min-h-[48px] flex-1 flex-col items-start justify-center rounded-none px-3 py-2 text-left transition-colors duration-150 ${
                        isSelected
                          ? 'bg-[var(--ft-fg)] text-[var(--ft-bg)]'
                          : 'bg-[var(--ft-bg)] text-[var(--ft-fg)] hover:bg-[var(--ft-surface-inset)]'
                      }`}
                    >
                      <span
                        className={`flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[0.875rem] leading-[1.35] ${
                          isSelected ? 'text-[var(--ft-bg)]' : 'text-[var(--ft-fg)]'
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className={`f13-tnum ${
                            isSelected ? 'text-[var(--ft-bg)] opacity-80' : 'text-[var(--ft-ink-secondary)]'
                          }`}
                        >
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        <span className="font-medium">{label}</span>
                        {localizedBearing ? (
                          <span
                            className={`text-[0.75rem] leading-[1.35] ${
                              isSelected ? 'text-[var(--ft-bg)]' : 'text-[var(--ft-ink-secondary)]'
                            }`}
                          >
                            · {localizedBearing}
                          </span>
                        ) : null}
                        {localizedNeighbor ? (
                          <span
                            className={`text-[0.75rem] leading-[1.35] ${
                              isSelected ? 'text-[var(--ft-bg)]' : 'text-[var(--ft-ink-secondary)]'
                            }`}
                          >
                            · {localizedNeighbor}
                          </span>
                        ) : null}
                      </span>
                      <span
                        className={`mt-0.5 text-[0.75rem] leading-[1.35] ${
                          isSelected ? 'text-[var(--ft-bg)]' : 'text-[var(--ft-ink-secondary)]'
                        }`}
                      >
                        {desc}
                      </span>
                    </button>

                    <div className="flex items-stretch border-l-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)]">
                      <button
                        type="button"
                        aria-pressed={isIsolated}
                        onClick={() => setIsolatedRegion(isIsolated ? null : region.id)}
                        className={`min-h-[48px] min-w-[48px] rounded-none px-3 text-[0.75rem] leading-[1.35] transition-colors duration-150 ${
                          isIsolated
                            ? 'bg-[var(--ft-fg)] font-medium text-[var(--ft-bg)]'
                            : 'bg-[var(--ft-bg)] text-[var(--ft-fg)] hover:bg-[var(--ft-surface-inset)]'
                        }`}
                      >
                        {isIsolated ? t.clearIsolate : t.isolate}
                      </button>
                      {onAskRegionQuestion ? (
                        <button
                          type="button"
                          onClick={() => onAskRegionQuestion(region)}
                          className="min-h-[48px] min-w-[48px] rounded-none border-l-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-3 text-[0.75rem] leading-[1.35] text-[var(--ft-fg)] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)]"
                        >
                          {t.ask}
                        </button>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      ) : null}
    </div>
  );
}

export default TactileSvgCanvas;
