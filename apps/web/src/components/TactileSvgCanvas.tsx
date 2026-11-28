import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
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
  createEmptyFallbackSvg,
  parseAndCloneAllowlistedSvg,
} from '../engine/svgDomUtils';
import { announceToAT } from '../platform/a11yAnnouncer';
import { resolveAssetUrl } from '../platform/apiClient';
import { subscribeHardwareActions } from '../platform/hardwareKeys';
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

export interface TactileSvgCanvasProps {
  plate: TactilePlate;
  mode?: 'interactive' | 'specimen' | 'dark_instrument';
  hapticsOnly?: boolean;
  showPhotoLayer?: boolean;
  showRaycast?: boolean;
  showBezierAnchors?: boolean;
  spatialPin?: TactileSpatialPin | null;
  onControllerReady?: (controller: TactileSessionController) => void;
  onPointerTelemetry?: (telemetry: TactilePointerTelemetry) => void;
  onAskRegionQuestion?: (region: SemanticRegion) => void;
  className?: string;
}

const OUTER_SILHOUETTE_ID_REGEX = /(?:silhouette|outer|frame|border|outline|axis|axes|grid)/i;
const DEPTH_ORDER: readonly TactileDepthLayer[] = ['frame', 'regions', 'flow'];

function createTwoFingerState(
  pointerId: number,
  pos: PointerPos,
  tourActiveAtSeqStart: boolean
): TwoFingerGestureState {
  return {
    active: false,
    startMs: 0,
    maxPointers: 1,
    maxTravelPx: 0,
    startCentroidX: 0,
    startCentroidY: 0,
    scrubFired: false,
    tourActiveAtSeqStart,
    starts: new Map([[pointerId, pos]]),
    currents: new Map([[pointerId, pos]]),
  };
}

/**
 * Tags interior shapes (`data-ft-interior="true"`) and flow structures (`data-ft-flow="true"`)
 * so the 3-layer Tactile Depth system (`frame` | `regions` | `flow`) visually scaffolds complexity.
 */
function tagSvgDepthLayers(svgEl: SVGSVGElement, plate: TactilePlate): void {
  const shapes = Array.from(
    svgEl.querySelectorAll('path, circle, ellipse, rect, line, polyline, polygon')
  );
  if (shapes.length <= 1) {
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

const CANVAS_COPY = {
  en: {
    canvasLabel: 'Tactile vector plate',
    speechRateGroupLabel: 'Speech rate',
    slowerSpeech: 'Decrease speech rate',
    fasterSpeech: 'Increase speech rate',
    speechRatePrefix: 'Speech rate',
    resetView: 'Reset view',
    depthGroupLabel: 'Tactile depth layer',
    depthFrame: 'Frame',
    depthRegions: 'Regions',
    depthFlow: 'Flow',
    depthAnnouncePrefix: 'Depth',
    sensoryActionsLabel: 'Spatial audio actions',
    overview: 'Overview',
    tour: 'Tour',
    aroundMe: 'Around me',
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
    screenCurtainActive: 'Screen curtain active. Touch, haptics and voice remain live.',
    curtainOnAnnounce: 'Screen curtain on.',
    curtainOffAnnounce: 'Screen curtain off.',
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
    speechRateGroupLabel: 'Sprechtempo',
    slowerSpeech: 'Sprechtempo verringern',
    fasterSpeech: 'Sprechtempo erhöhen',
    speechRatePrefix: 'Sprechtempo',
    resetView: 'Zurücksetzen',
    depthGroupLabel: 'Tast-Tiefenebene',
    depthFrame: 'Rahmen',
    depthRegions: 'Bereiche',
    depthFlow: 'Fluss',
    depthAnnouncePrefix: 'Tiefe',
    sensoryActionsLabel: 'Raum-Audio-Aktionen',
    overview: 'Überblick',
    tour: 'Führung',
    aroundMe: 'Um mich',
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
    screenCurtainActive: 'Bildschirmvorhang aktiv. Berührung, Haptik und Stimme bleiben aktiv.',
    curtainOnAnnounce: 'Bildschirmvorhang an.',
    curtainOffAnnounce: 'Bildschirmvorhang aus.',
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
  showPhotoLayer = true,
  showRaycast = true,
  showBezierAnchors = true,
  spatialPin = null,
  onControllerReady,
  onPointerTelemetry,
  onAskRegionQuestion,
  className = '',
}: TactileSvgCanvasProps): JSX.Element {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgHostRef = useRef<HTMLDivElement | null>(null);
  const photoImgRef = useRef<HTMLImageElement | null>(null);
  const splitDividerRef = useRef<HTMLSpanElement | null>(null);
  const splitHandleRef = useRef<HTMLDivElement | null>(null);
  const depthRadioRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const mountedSvgRef = useRef<SVGSVGElement | null>(null);
  const overlaySvgRef = useRef<SVGSVGElement | null>(null);
  const raycastCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const raycastSegmentsRef = useRef<RaycastSegment[]>([]);
  const loupeRef = useRef<HTMLDivElement | null>(null);
  const loupeCoordRef = useRef<HTMLSpanElement | null>(null);
  const loupeRegionRef = useRef<HTMLSpanElement | null>(null);
  const controllerRef = useRef<TactileSessionController | null>(null);
  const activePointersRef = useRef<Set<number>>(new Set());
  const tripleTapTimesRef = useRef<number[]>([]);
  const twoFingerStateRef = useRef<TwoFingerGestureState | null>(null);
  const twoFingerLastTapMsRef = useRef<number>(0);
  const tourWasActiveOnFirstTwoFingerTapRef = useRef<boolean>(false);
  const tourActiveRef = useRef<boolean>(false);
  const lastTourStoppedAtMsRef = useRef<number>(Number.NEGATIVE_INFINITY);
  const beaconRegionIdRef = useRef<string | null>(null);
  const currentViewBoxRef = useRef<SvgViewBox>({ ...plate.viewBox });
  const targetViewBoxRef = useRef<SvgViewBox>({ ...plate.viewBox });
  const flowLayerRef = useRef<SVGGElement | null>(null);
  const latestPointerNormRef = useRef<SvgPoint | null>(null);
  const cachedContainerRectRef = useRef<DOMRect | null>(null);
  const cachedSvgRectRef = useRef<DOMRect | null>(null);
  const cachedRaycastRectRef = useRef<DOMRect | null>(null);
  const layoutRectsDirtyRef = useRef<boolean>(true);
  const pendingPointerTelemetryRef = useRef<TactilePointerTelemetry | null>(null);
  const pointerVisualRafRef = useRef<number | null>(null);

  const [tourActive, setTourActive] = useState<boolean>(false);
  const [syncedViewBox, setSyncedViewBox] = useState<SvgViewBox>(() => ({ ...plate.viewBox }));
  const [anchors, setAnchors] = useState<AnchorNode[]>([]);
  const [pointerNormFor3D, setPointerNormFor3D] = useState<SvgPoint | null>(null);

  const locale = useA11yStore((s) => s.locale);
  const theme = useA11yStore((s) => s.theme);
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
  const setSpeechRate = useA11yStore((s) => s.setSpeechRate);
  const setTactileDepth = useA11yStore((s) => s.setTactileDepth);
  const setVectorPhotoBlend = useA11yStore((s) => s.setVectorPhotoBlend);
  const toggleScreenCurtain = useA11yStore((s) => s.toggleScreenCurtain);

  const activeRegionId = usePlateStore((s) => s.activeRegionId);
  const highlightedRegionIds = usePlateStore((s) => s.highlightedRegionIds);
  const isolatedRegionId = usePlateStore((s) => s.isolatedRegionId);
  const activeBpm = usePlateStore((s) => s.activeBpm);
  const audioUnlocked = usePlateStore((s) => s.audioUnlocked);
  const setActiveRegion = usePlateStore((s) => s.setActiveRegion);
  const setIsolatedRegion = usePlateStore((s) => s.setIsolatedRegion);
  const setAudioUnlocked = usePlateStore((s) => s.setAudioUnlocked);

  const muted = useVoiceStore((s) => s.muted);

  const showInteractiveChrome = mode === 'interactive' || (mode === 'specimen' && !hapticsOnly);
  const t = CANVAS_COPY[locale];
  const resolvedPhotoUrl = useMemo(() => resolveAssetUrl(plate.photoUrl), [plate.photoUrl]);
  const isCurtain = theme === 'oled-screen-curtain';
  const labelHaloActive = (showPhotoLayer && vectorPhotoBlend > 0) || theme !== 'f13-signature';

  const sortedRegions = useMemo(
    () => sortRegionsPerceptually(plate, plate.livingAid.regions, locale),
    [plate, locale]
  );

  const depthOptions = useMemo<
    ReadonlyArray<{ id: TactileDepthLayer; index: string; label: string }>
  >(
    () => [
      { id: 'frame', index: '01', label: t.depthFrame },
      { id: 'regions', index: '02', label: t.depthRegions },
      { id: 'flow', index: '03', label: t.depthFlow },
    ],
    [t.depthFrame, t.depthRegions, t.depthFlow]
  );

  const onControllerReadyRef = useRef(onControllerReady);
  onControllerReadyRef.current = onControllerReady;
  const onPointerTelemetryRef = useRef(onPointerTelemetry);
  onPointerTelemetryRef.current = onPointerTelemetry;
  const plateRef = useRef(plate);
  plateRef.current = plate;
  const hapticsOnlyRef = useRef(hapticsOnly);
  hapticsOnlyRef.current = hapticsOnly;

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

  const clearPointerTracking = useCallback(() => {
    activePointersRef.current.clear();
    twoFingerStateRef.current = null;
  }, []);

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
        allowDuringGradiumSpeech: true,
      });
    },
    [setTactileDepth]
  );

  const adjustSpeechRate = useCallback(
    (delta: number) => {
      const state = useA11yStore.getState();
      const next = Math.min(2.5, Math.max(0.8, Math.round((state.speechRate + delta) * 10) / 10));
      setSpeechRate(next);
      const copy = CANVAS_COPY[state.locale];
      announceToAT(`${copy.speechRatePrefix}: ${next.toFixed(1)}x.`, 'normal', containerRef.current, {
        allowDuringGradiumSpeech: true,
      });
    },
    [setSpeechRate]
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
          allowDuringGradiumSpeech: true,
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
      announceToAT(spoken, 'normal', containerRef.current, { allowDuringGradiumSpeech: true });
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
        allowDuringGradiumSpeech: true,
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
      allowDuringGradiumSpeech: true,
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
        allowDuringGradiumSpeech: true,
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
      announceToAT(text, 'normal', containerRef.current, { allowDuringGradiumSpeech: true });
    } else {
      void ctrl.speakText(text, loc, 'barge_in');
    }
  }, [sortedRegions, handleSilenceAll]);

  const handleResetPlateView = useCallback(() => {
    setIsolatedRegion(null);
    handleStopTour(false);
    const copy = CANVAS_COPY[useA11yStore.getState().locale];
    announceToAT(copy.fullPlateAnnounce, 'normal', containerRef.current, {
      allowDuringGradiumSpeech: true,
    });
  }, [setIsolatedRegion, handleStopTour]);

  // Wire hardware / keyboard depth cycling & VoiceVista/NVDA sensory shortcuts on interactive & specimen plates
  useEffect(() => {
    if (!showInteractiveChrome) {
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
    showInteractiveChrome,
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
      if (!showRaycast || isCurtain || reducedMotion) {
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
    [showRaycast, isCurtain, reducedMotion, mode]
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
  }, [syncCachedLayoutRects, showRaycast, threeReliefOpen, plate]);

  // Repaint or clear raycast overlay when visual flags change without recreating controller or SVG
  useEffect(() => {
    drawRaycastFrame(latestPointerNormRef.current);
  }, [drawRaycastFrame]);

  // Initialize imperative TactileSessionController ONCE via async dynamic import so audio/Gradium WS
  // stay alive across Screen Curtain / Raycast toggles and heavy DSP/RBush stays off critical TTI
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

              // Coalesce raycast draw and loupe style writes into one rAF per vblank (zero getBoundingClientRect on pointermove)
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
                  containerRef.current
                );
              }
              if (latestPointerNormRef.current && useA11yStore.getState().threeReliefOpen) {
                setPointerNormFor3D({ ...latestPointerNormRef.current });
              }
            },
            onFrameBump: (edge) => {
              const copy = CANVAS_COPY[useA11yStore.getState().locale];
              announceToAT(
                `${copy.frameEdgeBump}: ${copy.edges[edge]}.`,
                'high',
                containerRef.current
              );
            },
          },
        });

        const initialA11y = useA11yStore.getState();
        controller.setMuted(useVoiceStore.getState().muted);
        controller.setDeviceShortEdgeMm(initialA11y.deviceShortEdgeMm);
        controller.setTactileDepth(initialA11y.tactileDepth);
        controller.setSpeechRate(initialA11y.speechRate);
        controller.setVerbosity(initialA11y.verbosity);

        controllerRef.current = controller;

        if (mountedSvgRef.current) {
          controller.attach(mountedSvgRef.current, plateRef.current);
        }
        controller.setBpm(usePlateStore.getState().activeBpm);

        onControllerReadyRef.current?.(controller);
      })
      .catch(() => {
        // Degrade gracefully to static SVG and accessible region list if dynamic chunk load fails.
      });
    return () => {
      disposed = true;
      if (pointerVisualRafRef.current !== null) {
        cancelAnimationFrame(pointerVisualRafRef.current);
        pointerVisualRafRef.current = null;
      }
      pendingPointerTelemetryRef.current = null;
      const controller = controllerRef.current;
      if (controller) {
        controller.dispose();
        controllerRef.current = null;
      }
    };
  }, []);

  // Keep controller runtime settings synced without recreating it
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
    if (!loupeEnabled && loupeRef.current) {
      loupeRef.current.style.opacity = '0';
    }
  }, [loupeEnabled]);

  useEffect(() => {
    const clamped = Math.min(100, Math.max(0, vectorPhotoBlend));
    if (photoImgRef.current) {
      photoImgRef.current.style.clipPath = `inset(0 ${100 - clamped}% 0 0)`;
    }
    if (splitDividerRef.current) {
      splitDividerRef.current.style.left = `${clamped}%`;
    }
    if (splitHandleRef.current) {
      splitHandleRef.current.style.left = `clamp(24px, ${clamped}%, calc(100% - 24px))`;
    }
  }, [vectorPhotoBlend, showPhotoLayer, resolvedPhotoUrl, threeReliefOpen]);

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

    currentViewBoxRef.current = { ...plate.viewBox };
    targetViewBoxRef.current = { ...plate.viewBox };
    clearPointerTracking();
    syncTourStopped();
    beaconRegionIdRef.current = null;
    setSyncedViewBox({ ...plate.viewBox });
    overlaySvgRef.current?.setAttribute('viewBox', formatViewBox(plate.viewBox));

    raycastSegmentsRef.current = extractRaycastSegmentsFromSvg(svgEl);
    controllerRef.current?.attach(svgEl, plate);
    drawRaycastFrameRef.current(null);

    return () => {
      clearPointerTracking();
      controllerRef.current?.stopGuidedTour();
      controllerRef.current?.detach();
      syncTourStopped();
      beaconRegionIdRef.current = null;
      mountedSvgRef.current = null;
      while (host.firstChild) {
        host.removeChild(host.firstChild);
      }
    };
  }, [plate, syncTourStopped, clearPointerTracking]);

  // Sync active/highlighted/isolated region styling & low-vision strokeScale on SVG DOM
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

    const shapes = svgEl.querySelectorAll('path, circle, ellipse, rect, line, polyline, polygon');
    for (const shape of Array.from(shapes)) {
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

      if (isolatedRegionId && !isActive) {
        shape.setAttribute('data-ft-dimmed', 'true');
      } else {
        shape.removeAttribute('data-ft-dimmed');
      }

      if (strokeScale > 1.01) {
        const baseSw =
          shape.getAttribute('data-ft-base-sw') ?? shape.getAttribute('stroke-width') ?? '1.5';
        if (!shape.getAttribute('data-ft-base-sw')) {
          shape.setAttribute('data-ft-base-sw', baseSw);
        }
        const parsed = Number.parseFloat(baseSw);
        if (Number.isFinite(parsed) && parsed > 0) {
          shape.setAttribute('stroke-width', (parsed * strokeScale).toFixed(2));
        }
      } else {
        const baseSw = shape.getAttribute('data-ft-base-sw');
        if (baseSw) {
          shape.setAttribute('stroke-width', baseSw);
        }
      }
    }

    if (showBezierAnchors) {
      const activeReg =
        plate.livingAid.regions.find((r) => r.id === activeRegionId) ??
        plate.livingAid.regions.find((r) => r.id === isolatedRegionId) ??
        null;
      setAnchors(extractBezierAnchorsFromRegion(svgEl, activeReg));
    }
  }, [plate, activeRegionId, highlightedRegionIds, isolatedRegionId, strokeScale, showBezierAnchors]);

  // Smooth viewBox interpolation for Region Isolation & full-plate reset
  useEffect(() => {
    const base = plate.viewBox;
    let nextTarget: SvgViewBox = { ...base };

    if (isolatedRegionId) {
      const reg = plate.livingAid.regions.find((r) => r.id === isolatedRegionId);
      if (reg) {
        const padX = Math.max(18, (reg.bbox.maxX - reg.bbox.minX) * 0.25);
        const padY = Math.max(18, (reg.bbox.maxY - reg.bbox.minY) * 0.25);
        const w = Math.max(base.width / 8, reg.bbox.maxX - reg.bbox.minX + padX * 2);
        const h = Math.max(base.height / 8, reg.bbox.maxY - reg.bbox.minY + padY * 2);
        nextTarget = {
          x: reg.bbox.minX - padX,
          y: reg.bbox.minY - padY,
          width: w,
          height: h,
        };
      }
    }

    targetViewBoxRef.current = nextTarget;
    const svgEl = mountedSvgRef.current;
    if (!svgEl) return;

    const applyViewBox = (vb: SvgViewBox) => {
      const vbStr = formatViewBox(vb);
      svgEl.setAttribute('viewBox', vbStr);
      overlaySvgRef.current?.setAttribute('viewBox', vbStr);
      layoutRectsDirtyRef.current = true;
      controllerRef.current?.invalidateLayoutRect();
      if (latestPointerNormRef.current) {
        drawRaycastFrameRef.current(latestPointerNormRef.current);
      }
    };

    if (reducedMotion) {
      currentViewBoxRef.current = { ...nextTarget };
      applyViewBox(nextTarget);
      setSyncedViewBox({ ...nextTarget });
      return;
    }

    let rafId = 0;
    const step = () => {
      const cur = currentViewBoxRef.current;
      const tgt = targetViewBoxRef.current;
      const dx = tgt.x - cur.x;
      const dy = tgt.y - cur.y;
      const dw = tgt.width - cur.width;
      const dh = tgt.height - cur.height;

      if (Math.abs(dx) + Math.abs(dy) + Math.abs(dw) + Math.abs(dh) < 0.4) {
        currentViewBoxRef.current = { ...tgt };
        applyViewBox(tgt);
        setSyncedViewBox({ ...tgt });
        return;
      }

      cur.x += dx * 0.22;
      cur.y += dy * 0.22;
      cur.width += dw * 0.22;
      cur.height += dh * 0.22;
      applyViewBox(cur);
      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [plate, isolatedRegionId, reducedMotion]);

  // Keep overlay SVG viewBox locked to currentViewBoxRef when toggling back from 3D relief
  useEffect(() => {
    if (!threeReliefOpen && overlaySvgRef.current) {
      overlaySvgRef.current.setAttribute('viewBox', formatViewBox(currentViewBoxRef.current));
    }
  }, [threeReliefOpen]);

  // Regex-guarded cardiac flowPaths animation (72 <-> 150 BPM), gated by Tactile Depth layer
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

    if (validFlowPaths.length === 0 || isCurtain || tactileDepth === 'frame') {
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
  }, [validFlowPaths, reducedMotion, isCurtain, tactileDepth]);

  const handleUnlockAudio = useCallback(async () => {
    const controller = controllerRef.current;
    if (!controller) return;
    await controller.unlockAudio();
    setAudioUnlocked(true);
  }, [setAudioUnlocked]);

  const finishTrackedPointer = useCallback(
    (pointerId: number, cancelled: boolean) => {
      if (!activePointersRef.current.has(pointerId)) {
        return;
      }

      const gesture = twoFingerStateRef.current;
      if (cancelled && gesture) {
        gesture.maxPointers = 99;
      }
      activePointersRef.current.delete(pointerId);
      gesture?.currents.delete(pointerId);

      if (activePointersRef.current.size > 0) {
        return;
      }

      const isCleanTwoFingerTap = Boolean(
        gesture &&
          gesture.active &&
          gesture.maxPointers === 2 &&
          !gesture.scrubFired &&
          performance.now() - gesture.startMs <= TWO_FINGER_TAP_MAX_MS &&
          gesture.maxTravelPx < TWO_FINGER_TAP_MAX_TRAVEL_PX
      );
      const tourWasActiveAtSeqStart = gesture?.tourActiveAtSeqStart ?? false;
      twoFingerStateRef.current = null;

      if (!isCleanTwoFingerTap) {
        return;
      }

      const now = performance.now();
      if (now - twoFingerLastTapMsRef.current <= MAGIC_TAP_WINDOW_MS) {
        // 2-finger double tap ("Magic Tap"): stop active tour via handleSilenceAll(), or start tour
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
        // 2-finger single tap: VoiceOver instant silence + soft audio ack
        twoFingerLastTapMsRef.current = now;
        tourWasActiveOnFirstTwoFingerTapRef.current = tourWasActiveAtSeqStart;
        handleSilenceAll();
      }
    },
    [handleSilenceAll, handleStartTour]
  );

  // Window-level pointerup/pointercancel/blur & visibilitychange guards prevent wedged multi-touch state
  useEffect(() => {
    const handleWindowPointerEnd = (event: PointerEvent) => {
      finishTrackedPointer(event.pointerId, event.type === 'pointercancel');
    };
    const handleWindowBlur = () => {
      clearPointerTracking();
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        clearPointerTracking();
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

  const handlePointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (layoutRectsDirtyRef.current || !cachedContainerRectRef.current) {
        syncCachedLayoutRects();
      }
      const now = performance.now();
      const wasEmpty = activePointersRef.current.size === 0;
      const pos: PointerPos = { x: e.clientX, y: e.clientY };
      activePointersRef.current.add(e.pointerId);

      let gesture = twoFingerStateRef.current;
      if (wasEmpty || !gesture) {
        gesture = createTwoFingerState(
          e.pointerId,
          pos,
          tourActiveRef.current || now - lastTourStoppedAtMsRef.current < 80
        );
        twoFingerStateRef.current = gesture;
      } else {
        gesture.currents.set(e.pointerId, pos);
        gesture.maxPointers = Math.max(gesture.maxPointers, activePointersRef.current.size);
        if (activePointersRef.current.size === 2 && !gesture.active) {
          // Anchor both simultaneous fingers at the exact instant 2-finger contact begins
          gesture.active = true;
          gesture.startMs = now;
          gesture.maxTravelPx = 0;
          gesture.scrubFired = false;
          gesture.starts.clear();
          let sumX = 0;
          let sumY = 0;
          let count = 0;
          for (const [pid, pt] of gesture.currents.entries()) {
            gesture.starts.set(pid, { x: pt.x, y: pt.y });
            sumX += pt.x;
            sumY += pt.y;
            count += 1;
          }
          if (count > 0) {
            gesture.startCentroidX = sumX / count;
            gesture.startCentroidY = sumY / count;
          }
        }
      }

      // 3-finger triple-tap gesture toggles OLED Screen Curtain
      if (activePointersRef.current.size === 3) {
        gesture.maxPointers = 3;
        const recent = tripleTapTimesRef.current.filter((ts) => now - ts < 1200);
        recent.push(now);
        tripleTapTimesRef.current = recent;
        if (recent.length >= 3) {
          tripleTapTimesRef.current = [];
          const state = useA11yStore.getState();
          const wasCurtain = state.theme === 'oled-screen-curtain';
          toggleScreenCurtain();
          const copy = CANVAS_COPY[state.locale];
          announceToAT(
            wasCurtain ? copy.curtainOffAnnounce : copy.curtainOnAnnounce,
            'high',
            containerRef.current,
            { allowDuringGradiumSpeech: true }
          );
          return;
        }
      }

      if (!audioUnlocked && !hapticsOnly) {
        void handleUnlockAudio();
      }
    },
    [audioUnlocked, hapticsOnly, handleUnlockAudio, toggleScreenCurtain, syncCachedLayoutRects]
  );

  const handlePointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (!activePointersRef.current.has(e.pointerId)) {
        return;
      }
      const gesture = twoFingerStateRef.current;
      if (!gesture) {
        return;
      }
      gesture.currents.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (!gesture.active || gesture.maxPointers !== 2 || gesture.scrubFired) {
        return;
      }

      const startPos = gesture.starts.get(e.pointerId);
      if (startPos) {
        const travel = Math.hypot(e.clientX - startPos.x, e.clientY - startPos.y);
        if (travel > gesture.maxTravelPx) {
          gesture.maxTravelPx = travel;
        }
      }

      // 2-finger horizontal scrub requires BOTH fingers moving in the same horizontal direction
      // (>= 24px per finger, >= 56px centroid dx) so asymmetric pinches never misfire a scrub
      if (gesture.currents.size === 2 && gesture.starts.size === 2) {
        const entries = Array.from(gesture.currents.entries());
        const first = entries[0];
        const second = entries[1];
        if (first && second) {
          const start1 = gesture.starts.get(first[0]);
          const start2 = gesture.starts.get(second[0]);
          if (start1 && start2) {
            const dx1 = first[1].x - start1.x;
            const dx2 = second[1].x - start2.x;
            const centroidDx = Math.abs((first[1].x + second[1].x) / 2 - gesture.startCentroidX);
            const centroidDy = Math.abs((first[1].y + second[1].y) / 2 - gesture.startCentroidY);
            if (
              dx1 * dx2 > 0 &&
              Math.abs(dx1) >= TWO_FINGER_SCRUB_MIN_PER_FINGER_DX_PX &&
              Math.abs(dx2) >= TWO_FINGER_SCRUB_MIN_PER_FINGER_DX_PX &&
              centroidDx >= TWO_FINGER_SCRUB_MIN_DX_PX &&
              centroidDx > centroidDy * 1.2
            ) {
              gesture.scrubFired = true;
              twoFingerLastTapMsRef.current = 0;
              handleResetPlateView();
            }
          }
        }
      }
    },
    [handleResetPlateView]
  );

  const handlePointerUpOrCancel = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      finishTrackedPointer(e.pointerId, e.type === 'pointercancel');
    },
    [finishTrackedPointer]
  );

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
      setIsolatedRegion,
      handleSilenceAll,
    ]
  );

  // Allow Escape anywhere outside dialogs to stop an active Guided Spatial Tour (e.g. while Tour button has focus)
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

  const handleDepthRadioKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLButtonElement>, currentIdx: number) => {
      let nextIdx = -1;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        nextIdx = (currentIdx + 1) % DEPTH_ORDER.length;
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        nextIdx = (currentIdx - 1 + DEPTH_ORDER.length) % DEPTH_ORDER.length;
      } else if (e.key === 'Home') {
        nextIdx = 0;
      } else if (e.key === 'End') {
        nextIdx = DEPTH_ORDER.length - 1;
      }
      if (nextIdx >= 0) {
        e.preventDefault();
        const nextDepth = DEPTH_ORDER[nextIdx] ?? 'regions';
        selectDepthLayer(nextDepth);
        depthRadioRefs.current[nextIdx]?.focus();
      }
    },
    [selectDepthLayer]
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
        announceToAT(atSummary, 'normal', containerRef.current);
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

  const frameClass = isSpecimen
    ? 'relative w-full bg-[var(--ft-deck-tray)] p-3 sm:p-5'
    : isDarkInstrument
      ? 'relative w-full border-[length:var(--ft-hairline-width)] border-[var(--ft-border-interactive-tinted)] bg-[var(--ft-surface-espresso)] text-[var(--ft-espresso-ink)]'
      : 'relative mx-auto w-full max-w-[560px] xl:max-w-[600px] border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-surface-stage)]';

  const stageBgClass = isSpecimen
    ? 'bg-[var(--ft-deck-paper)]'
    : isDarkInstrument
      ? 'bg-[var(--ft-surface-espresso)]'
      : 'bg-[var(--ft-bg)]';

  const stageSizeClass =
    mode === 'interactive'
      ? 'aspect-square w-full max-h-[560px] xl:max-h-[600px]'
      : 'aspect-square w-full';

  const pinSizeSvg = Number(
    ((syncedViewBox.width / Math.max(1, plate.viewBox.width)) * 6).toFixed(2)
  );
  const pinHalfSvg = pinSizeSvg / 2;

  return (
    <div id="tactile-plate" tabIndex={-1} className={`flex flex-col gap-2 ${className}`}>
      {isCurtain ? <p className="visually-hidden">{t.screenCurtainActive}</p> : null}

      {/* Main 4-Dot Framed Specimen / Interactive Stage (first touch unlocks tactile audio automatically) */}
      <div className={frameClass}>
        {isSpecimen ? <F13FiducialDots variant="inner" /> : null}

        {/* Non-clipping wrapper keeps Vector<->Photo slider focus ring outside overflow-hidden & clip-path */}
        <div className="relative w-full">
          {!isSpecimen ? (
            <F13FiducialDots
              variant="inner"
              className={isDarkInstrument ? 'z-[6] f13-fiducial-on-dark' : 'z-[6]'}
            />
          ) : null}
          {/* Bezel dead-zone gutter (36px X / 18px Y prevents OS swipe-back on Android/iOS) */}
          {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- W3C ARIA 1.2 role="application" tactile plate requires direct keyboard & multi-touch handling */}
          <div
            ref={containerRef}
            role="application"
            // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- W3C ARIA 1.2 role="application" surface must be keyboard-focusable for Braille/arrow stepping
            tabIndex={0}
            data-ft-plate-stage="true"
            aria-label={`${t.canvasLabel}: ${locale === 'de' && plate.titleDe ? plate.titleDe : plate.title}`}
            data-bezel-x={TACTILE_CONSTANTS.BEZEL_DEAD_ZONE_GUTTER_X_PX}
            data-bezel-y={TACTILE_CONSTANTS.BEZEL_DEAD_ZONE_GUTTER_Y_PX}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUpOrCancel}
            onPointerCancel={handlePointerUpOrCancel}
            onKeyDown={handleStageKeyDown}
            onContextMenu={(e) => e.preventDefault()}
            className={`f13-tactile-surface f13-bezel-gutter relative overflow-hidden ${stageSizeClass} ${stageBgClass}`}
          >
            {/* Optional 3D Swiss Plaster Relief (strictly lazy-loaded so Three.js stays out of critical path) */}
            {threeReliefOpen ? (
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

            {/* Aligned Espresso photo: true split/blend layer above vector left of divider */}
            {showPhotoLayer && resolvedPhotoUrl && vectorPhotoBlend > 0 && !threeReliefOpen ? (
              <img
                ref={photoImgRef}
                src={resolvedPhotoUrl}
                alt=""
                aria-hidden="true"
                draggable={false}
                className="f13-bezel-gutter pointer-events-none absolute inset-0 z-[2] h-full w-full object-contain"
              />
            ) : null}

            {/* Exact 1px visual photo-split rule inside stage */}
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

            {/* Overlay SVG for Bézier anchors, comparison markers, cardiac flowPaths & spatial pin */}
            {!threeReliefOpen ? (
              <svg
                ref={overlaySvgRef}
                viewBox={formatViewBox(syncedViewBox)}
                preserveAspectRatio="xMidYMid meet"
                aria-hidden="true"
                className="f13-bezel-gutter pointer-events-none absolute inset-0 z-[3] h-full w-full"
              >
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
                {/* Select -> Confirm -> Ask -> Verify 6x6px Spatial Pin + 0.5px Swiss Crosshair */}
                {spatialPin && !isCurtain ? (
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
              </svg>
            ) : null}

            {/* 2D Raycast Visibility Shadow Canvas (imperative <4ms/frame, bezel-aligned to SVG viewport) */}
            {showRaycast && !threeReliefOpen ? (
              <canvas
                ref={raycastCanvasRef}
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-[36px] inset-y-[18px] z-[4] h-[calc(100%-36px)] w-[calc(100%-72px)]"
              />
            ) : null}

            {/* -48px Offset Tactile Loupe (imperatively positioned on hot path, zero re-renders) */}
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
          </div>

          {/* Focus-Safe & Keyboard-Accessible Vector <-> Photo Split Handle (outside overflow-hidden & clip-path) */}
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

      {/* Flush 2-Row Architectural Control & Sensory Bar */}
      {showInteractiveChrome ? (
        <div
          className={`${chromeWidthClass} overflow-hidden border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)]`}
        >
          {/* Row 1: 3-Layer Tactile Depth (01 Frame | 02 Regions | 03 Flow) + Speech Rate (- 1.0x +) */}
          <div className="overflow-hidden">
            <div className="-ml-[var(--ft-hairline-width)] -mt-[var(--ft-hairline-width)] flex flex-col items-stretch sm:flex-row">
              <div
                role="radiogroup"
                aria-label={t.depthGroupLabel}
                className="grid min-w-0 flex-1 grid-cols-3 items-stretch"
              >
                {depthOptions.map((opt, idx) => {
                  const selected = tactileDepth === opt.id;
                  return (
                    <button
                      key={opt.id}
                      ref={(el) => {
                        depthRadioRefs.current[idx] = el;
                      }}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      tabIndex={selected ? 0 : -1}
                      onClick={() => selectDepthLayer(opt.id)}
                      onKeyDown={(e) => handleDepthRadioKeyDown(e, idx)}
                      className={`flex min-h-[48px] min-w-0 items-center justify-center gap-1 rounded-none border-l-[length:var(--ft-hairline-width)] border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-1.5 text-[0.8125rem] leading-[1.25] tracking-[0.24px] transition-colors duration-150 sm:gap-1.5 sm:px-2.5 ${
                        selected
                          ? 'bg-[var(--ft-fg)] font-medium text-[var(--ft-bg)]'
                          : 'bg-[var(--ft-bg)] text-[var(--ft-fg)] hover:bg-[var(--ft-surface-inset)]'
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`f13-tnum ${
                          selected ? 'text-[var(--ft-bg)] opacity-80' : 'text-[var(--ft-ink-secondary)]'
                        }`}
                      >
                        {opt.index}
                      </span>
                      <span className="truncate">{opt.label}</span>
                    </button>
                  );
                })}
              </div>

              <div
                role="group"
                aria-label={t.speechRateGroupLabel}
                className="grid shrink-0 grid-cols-3 items-stretch sm:flex"
              >
                <button
                  type="button"
                  onClick={() => adjustSpeechRate(-0.1)}
                  disabled={speechRate <= 0.8}
                  aria-label={t.slowerSpeech}
                  className="flex min-h-[48px] min-w-[44px] items-center justify-center rounded-none border-l-[length:var(--ft-hairline-width)] border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-2 text-[1rem] leading-none text-[var(--ft-fg)] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)] disabled:text-[var(--ft-muted)]"
                >
                  -
                </button>
                <span className="f13-tnum flex min-h-[48px] items-center justify-center border-l-[length:var(--ft-hairline-width)] border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-2.5 text-[0.8125rem] leading-[1.25] text-[var(--ft-ink-secondary)]">
                  {speechRate.toFixed(1)}x
                </span>
                <button
                  type="button"
                  onClick={() => adjustSpeechRate(0.1)}
                  disabled={speechRate >= 2.5}
                  aria-label={t.fasterSpeech}
                  className="flex min-h-[48px] min-w-[44px] items-center justify-center rounded-none border-l-[length:var(--ft-hairline-width)] border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-2 text-[1rem] leading-none text-[var(--ft-fg)] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)] disabled:text-[var(--ft-muted)]"
                >
                  +
                </button>
              </div>
            </div>
          </div>

          {/* Row 2: Overview | Tour | Around me (+ Reset view when isolated) */}
          <div
            role="group"
            aria-label={t.sensoryActionsLabel}
            className="overflow-hidden border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)]"
          >
            <div className="-ml-[var(--ft-hairline-width)] -mt-[var(--ft-hairline-width)] flex flex-wrap items-stretch">
              <button
                type="button"
                onClick={handleSpeakOverview}
                className="flex min-h-[48px] flex-1 items-center justify-center rounded-none border-l-[length:var(--ft-hairline-width)] border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-3 text-[0.8125rem] leading-[1.25] tracking-[0.24px] text-[var(--ft-fg)] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)]"
              >
                {t.overview}
              </button>
              <button
                type="button"
                aria-pressed={tourActive}
                onClick={handleToggleTour}
                className={`flex min-h-[48px] flex-1 items-center justify-center rounded-none border-l-[length:var(--ft-hairline-width)] border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-3 text-[0.8125rem] leading-[1.25] tracking-[0.24px] transition-colors duration-150 ${
                  tourActive
                    ? 'bg-[var(--ft-fg)] font-medium text-[var(--ft-bg)]'
                    : 'bg-[var(--ft-bg)] text-[var(--ft-fg)] hover:bg-[var(--ft-surface-inset)]'
                }`}
              >
                {t.tour}
              </button>
              <button
                type="button"
                onClick={handleAroundMe}
                className="flex min-h-[48px] flex-1 items-center justify-center rounded-none border-l-[length:var(--ft-hairline-width)] border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-3 text-[0.8125rem] leading-[1.25] tracking-[0.24px] text-[var(--ft-fg)] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)]"
              >
                {t.aroundMe}
              </button>
              {isolatedRegionId ? (
                <button
                  type="button"
                  onClick={handleResetPlateView}
                  className="flex min-h-[48px] flex-1 items-center justify-center rounded-none border-l-[length:var(--ft-hairline-width)] border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-3 text-[0.8125rem] leading-[1.25] tracking-[0.24px] text-[var(--ft-fg)] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)]"
                >
                  {t.resetView}
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {/* Perceptually Sorted Accessible Region List Mode (Mobile VoiceOver / TalkBack Parity) */}
      {showInteractiveChrome && regionListMode ? (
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
