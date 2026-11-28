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

export interface TactileSvgCanvasProps {
  plate: TactilePlate;
  mode?: 'interactive' | 'specimen' | 'dark_instrument';
  hapticsOnly?: boolean;
  showPhotoLayer?: boolean;
  showRaycast?: boolean;
  showBezierAnchors?: boolean;
  spatialPin?: TactileSpatialPin | null;
  onDepthChange?: (depth: TactileDepthLayer) => void;
  onControllerReady?: (controller: TactileSessionController) => void;
  onPointerTelemetry?: (telemetry: TactilePointerTelemetry) => void;
  onAskRegionQuestion?: (region: SemanticRegion) => void;
  className?: string;
}

const OUTER_SILHOUETTE_ID_REGEX = /(?:silhouette|outer|frame|border|outline|axis|axes|grid)/i;
const DEPTH_ORDER: readonly TactileDepthLayer[] = ['frame', 'regions', 'flow'];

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
    unlockHint: 'Tap once to enable tactile audio.',
    enableAudio: 'Enable audio',
    zoomIn: 'Zoom in',
    zoomOut: 'Zoom out',
    resetView: 'Reset view',
    depthGroupLabel: 'Tactile depth layer',
    depthFrame: 'Frame',
    depthRegions: 'Regions',
    depthFlow: 'Flow',
    depthAnnouncePrefix: 'Depth',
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
  },
  de: {
    canvasLabel: 'Taktiles Vektor-Tastblatt',
    unlockHint: 'Einmal tippen, um Tast-Audio zu aktivieren.',
    enableAudio: 'Audio aktivieren',
    zoomIn: 'Vergrößern',
    zoomOut: 'Verkleinern',
    resetView: 'Zurücksetzen',
    depthGroupLabel: 'Tast-Tiefenebene',
    depthFrame: 'Rahmen',
    depthRegions: 'Bereiche',
    depthFlow: 'Fluss',
    depthAnnouncePrefix: 'Tiefe',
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
  onDepthChange,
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

  const [zoomFactor, setZoomFactor] = useState<number>(1);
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
  const onDepthChangeRef = useRef(onDepthChange);
  onDepthChangeRef.current = onDepthChange;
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

  const selectDepthLayer = useCallback(
    (nextDepth: TactileDepthLayer) => {
      setTactileDepth(nextDepth);
      onDepthChangeRef.current?.(nextDepth);
      const loc = useA11yStore.getState().locale;
      const copy = CANVAS_COPY[loc];
      const depthName =
        nextDepth === 'frame'
          ? `01 ${copy.depthFrame}`
          : nextDepth === 'regions'
            ? `02 ${copy.depthRegions}`
            : `03 ${copy.depthFlow}`;
      announceToAT(`${copy.depthAnnouncePrefix}: ${depthName}.`, 'normal', containerRef.current, {
        allowDuringGradiumSpeech: true,
      });
    },
    [setTactileDepth]
  );

  // Wire hardware / keyboard depth cycling (`[` / `]`) on interactive plates
  useEffect(() => {
    if (mode !== 'interactive') {
      return;
    }
    return subscribeHardwareActions((action) => {
      if (action !== 'depth_prev' && action !== 'depth_next') {
        return;
      }
      const current = useA11yStore.getState().tactileDepth;
      const currentIdx = DEPTH_ORDER.indexOf(current);
      const safeIdx = currentIdx === -1 ? 1 : currentIdx;
      const nextIdx =
        action === 'depth_prev'
          ? Math.max(0, safeIdx - 1)
          : Math.min(DEPTH_ORDER.length - 1, safeIdx + 1);
      const nextDepth = DEPTH_ORDER[nextIdx] ?? 'regions';
      selectDepthLayer(nextDepth);
    });
  }, [mode, selectDepthLayer]);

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
                announceToAT(
                  region?.clockBearing ? `${label}, ${region.clockBearing}.` : `${label}.`,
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
              announceToAT(`${copy.frameEdgeBump}: ${edge}.`, 'high', containerRef.current);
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
    setZoomFactor(1);
    setSyncedViewBox({ ...plate.viewBox });
    overlaySvgRef.current?.setAttribute('viewBox', formatViewBox(plate.viewBox));

    raycastSegmentsRef.current = extractRaycastSegmentsFromSvg(svgEl);
    controllerRef.current?.attach(svgEl, plate);
    drawRaycastFrameRef.current(null);

    return () => {
      controllerRef.current?.detach();
      mountedSvgRef.current = null;
      while (host.firstChild) {
        host.removeChild(host.firstChild);
      }
    };
  }, [plate]);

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

  // Smooth viewBox interpolation for 1x-8x zoom & Region Isolation
  useEffect(() => {
    const base = plate.viewBox;
    let nextTarget: SvgViewBox;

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
      } else {
        nextTarget = { ...base };
      }
    } else {
      const clampedZoom = Math.min(8, Math.max(1, zoomFactor));
      const w = base.width / clampedZoom;
      const h = base.height / clampedZoom;
      nextTarget = {
        x: base.x + (base.width - w) / 2,
        y: base.y + (base.height - h) / 2,
        width: w,
        height: h,
      };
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
  }, [plate, zoomFactor, isolatedRegionId, reducedMotion]);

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
      pathEl.setAttribute('stroke', fp.color ?? '#FFCF22');
      pathEl.setAttribute('stroke-width', isFlowEmphasis ? '2.5' : '1.5');
      pathEl.setAttribute('stroke-dasharray', '4 4');
      pathEl.setAttribute('opacity', isFlowEmphasis ? '0.95' : '0.55');
      pathEl.setAttribute('data-ft-flow', 'true');
      layer.appendChild(pathEl);

      if (!reducedMotion) {
        const dotEl = document.createElementNS(SVG_NS, 'rect');
        dotEl.setAttribute('width', '6');
        dotEl.setAttribute('height', '6');
        dotEl.setAttribute('fill', '#FFCF22');
        dotEl.setAttribute('stroke', '#000000');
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

  const handlePointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (layoutRectsDirtyRef.current || !cachedContainerRectRef.current) {
        syncCachedLayoutRects();
      }
      activePointersRef.current.add(e.pointerId);

      // 3-finger triple-tap gesture toggles OLED Screen Curtain
      if (activePointersRef.current.size === 3) {
        const now = performance.now();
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

  const handlePointerUpOrCancel = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    activePointersRef.current.delete(e.pointerId);
  }, []);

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
      const bearingCue = region.clockBearing ?? region.neighborHint;
      const spoken = bearingCue ? `${label}. ${bearingCue}. ${desc}` : `${label}. ${desc}`;
      const atSummary = bearingCue ? `${label}, ${bearingCue}.` : `${label}.`;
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

  const frameClass = isSpecimen
    ? 'relative bg-[var(--ft-deck-tray)] p-4 sm:p-6'
    : isDarkInstrument
      ? 'relative w-full border-[length:var(--ft-hairline-width)] border-[#595959] bg-[#222222] text-white'
      : 'relative mx-auto w-full max-w-[500px] xl:max-w-[520px] border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-surface-stage)]';

  const stageBgClass = isSpecimen
    ? 'bg-[var(--ft-deck-paper)]'
    : isDarkInstrument
      ? 'bg-[#222222]'
      : 'bg-[var(--ft-bg)]';

  const stageSizeClass =
    mode === 'interactive'
      ? 'aspect-square w-full max-h-[500px] xl:max-h-[520px]'
      : 'aspect-square w-full';

  const pinSizeSvg = Number(
    ((syncedViewBox.width / Math.max(1, plate.viewBox.width)) * 6).toFixed(2)
  );
  const pinHalfSvg = pinSizeSvg / 2;

  return (
    <div className={`flex flex-col gap-2 ${className}`}>
      {isCurtain ? <p className="visually-hidden">{t.screenCurtainActive}</p> : null}

      {/* Ultra-compact Single-Row Audio Gate Banner (iOS Safari / First User Tap) */}
      {!audioUnlocked && !hapticsOnly ? (
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-2.5 py-0.5 text-[0.8125rem] leading-[1.3]">
          <span className="min-w-[min(100%,10rem)] flex-1 text-[var(--ft-ink-secondary)]">
            {t.unlockHint}
          </span>
          <button
            type="button"
            onClick={() => void handleUnlockAudio()}
            className="min-h-[48px] shrink-0 bg-[var(--ft-fg)] px-3 text-[0.8125rem] leading-[1.3] text-[var(--ft-bg)] hover:opacity-85"
          >
            {t.enableAudio}
          </button>
        </div>
      ) : null}

      {/* Main 4-Dot Framed Specimen / Interactive Stage */}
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
          <div
            ref={containerRef}
            role="application"
            aria-label={`${t.canvasLabel}: ${locale === 'de' && plate.titleDe ? plate.titleDe : plate.title}`}
            data-bezel-x={TACTILE_CONSTANTS.BEZEL_DEAD_ZONE_GUTTER_X_PX}
            data-bezel-y={TACTILE_CONSTANTS.BEZEL_DEAD_ZONE_GUTTER_Y_PX}
            onPointerDown={handlePointerDown}
            onPointerUp={handlePointerUpOrCancel}
            onPointerCancel={handlePointerUpOrCancel}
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
                            stroke="#FFCF22"
                            strokeWidth="1"
                            strokeDasharray="3 3"
                          />
                          <rect
                            x={mx - 4}
                            y={my - 4}
                            width="8"
                            height="8"
                            fill="#FFCF22"
                            stroke="#000000"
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
                        fill="#F5F5F5"
                        stroke="#595959"
                        strokeWidth="0.6"
                      />
                    ))
                  : null}
                {/* Select -> Confirm -> Ask -> Verify 6x6px #FFCF22 Spatial Pin + 0.5px Swiss Crosshair */}
                {spatialPin && !isCurtain ? (
                  <g data-spatial-pin="true">
                    <line
                      x1={syncedViewBox.x}
                      y1={spatialPin.svgY}
                      x2={syncedViewBox.x + syncedViewBox.width}
                      y2={spatialPin.svgY}
                      stroke="#FFCF22"
                      strokeWidth="0.5"
                      vectorEffect="non-scaling-stroke"
                      opacity="0.9"
                    />
                    <line
                      x1={spatialPin.svgX}
                      y1={syncedViewBox.y}
                      x2={spatialPin.svgX}
                      y2={syncedViewBox.y + syncedViewBox.height}
                      stroke="#FFCF22"
                      strokeWidth="0.5"
                      vectorEffect="non-scaling-stroke"
                      opacity="0.9"
                    />
                    <rect
                      x={spatialPin.svgX - pinHalfSvg}
                      y={spatialPin.svgY - pinHalfSvg}
                      width={pinSizeSvg}
                      height={pinSizeSvg}
                      fill="#FFCF22"
                      stroke="#000000"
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

      {/* Compact Zoom, 3-Layer Tactile Depth & Isolation Control Bar */}
      {mode === 'interactive' ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] p-1.5">
          <div className="flex items-center border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)]">
            <button
              type="button"
              onClick={() => setZoomFactor((z) => Math.max(1, Number((z - 1).toFixed(1))))}
              aria-label={t.zoomOut}
              className="flex min-h-[48px] min-w-[48px] items-center justify-center border-r-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] text-[1rem] leading-none hover:bg-[var(--ft-surface-inset)]"
            >
              -
            </button>
            <span className="f13-tnum px-3 text-[0.875rem] leading-[1.35] text-[var(--ft-ink-secondary)]">
              {zoomFactor.toFixed(1)}x
            </span>
            <button
              type="button"
              onClick={() => setZoomFactor((z) => Math.min(8, Number((z + 1).toFixed(1))))}
              aria-label={t.zoomIn}
              className="flex min-h-[48px] min-w-[48px] items-center justify-center border-l-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] text-[1rem] leading-none hover:bg-[var(--ft-surface-inset)]"
            >
              +
            </button>
          </div>

          {/* 3-Layer Tactile Depth Radiogroup (01 Frame | 02 Regions | 03 Flow) */}
          <div
            role="radiogroup"
            aria-label={t.depthGroupLabel}
            className="flex max-w-full flex-wrap items-stretch border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)]"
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
                  className={`flex min-h-[48px] items-center gap-1.5 px-2.5 text-[0.8125rem] leading-[1.25] tracking-[0.24px] transition-colors duration-150 ${
                    idx > 0
                      ? 'border-l-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)]'
                      : ''
                  } ${
                    selected
                      ? 'bg-[var(--ft-fg)] font-medium text-[var(--ft-bg)]'
                      : 'bg-[var(--ft-bg)] text-[var(--ft-fg)] hover:bg-[var(--ft-surface-inset)]'
                  }`}
                >
                  <span className="f13-tnum opacity-75">{opt.index}</span>
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>

          {isolatedRegionId || zoomFactor > 1 ? (
            <button
              type="button"
              onClick={() => {
                setIsolatedRegion(null);
                setZoomFactor(1);
              }}
              className="min-h-[48px] border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-3 text-[0.8125rem] leading-[1.35] hover:bg-[var(--ft-surface-inset)]"
            >
              {t.resetView}
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Perceptually Sorted Accessible Region List Mode (Mobile VoiceOver / TalkBack Parity) */}
      {regionListMode ? (
        <section
          aria-label={t.regionListLabel}
          className="border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)]"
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
                const isSelected = activeRegionId === region.id;
                const isIsolated = isolatedRegionId === region.id;
                const rowBorderClass = isSelected
                  ? 'border-[var(--ft-border-interactive-tinted)]'
                  : 'border-[var(--ft-hairline)]';
                return (
                  <li
                    key={region.id}
                    className={`flex items-stretch justify-between ${
                      idx > 0
                        ? `border-t-[length:var(--ft-hairline-width)] ${rowBorderClass}`
                        : ''
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleRegionButtonClick(region)}
                      aria-pressed={isSelected}
                      className={`flex min-h-[48px] flex-1 flex-col items-start justify-center px-3 py-2 text-left transition-colors duration-150 ${
                        isSelected
                          ? 'bg-[var(--ft-surface-stage)]'
                          : 'bg-[var(--ft-bg)] hover:bg-[var(--ft-surface-inset)]'
                      }`}
                    >
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[0.875rem] leading-[1.35] text-[var(--ft-fg)]">
                        <span className="f13-tnum text-[var(--ft-ink-secondary)]">
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        <span className="font-medium">{label}</span>
                        {region.clockBearing ? (
                          <span className="text-[0.75rem] leading-[1.35] text-[var(--ft-ink-secondary)]">
                            · {region.clockBearing}
                          </span>
                        ) : null}
                        {region.neighborHint ? (
                          <span className="text-[0.75rem] leading-[1.35] text-[var(--ft-ink-secondary)]">
                            · {region.neighborHint}
                          </span>
                        ) : null}
                      </span>
                      <span className="mt-0.5 text-[0.75rem] leading-[1.35] text-[var(--ft-ink-secondary)]">
                        {desc}
                      </span>
                    </button>

                    <div
                      className={`flex items-stretch border-l-[length:var(--ft-hairline-width)] ${rowBorderClass}`}
                    >
                      <button
                        type="button"
                        onClick={() => setIsolatedRegion(isIsolated ? null : region.id)}
                        className="min-h-[48px] min-w-[48px] px-3 text-[0.75rem] leading-[1.35] hover:bg-[var(--ft-surface-inset)]"
                      >
                        {isIsolated ? t.clearIsolate : t.isolate}
                      </button>
                      {onAskRegionQuestion ? (
                        <button
                          type="button"
                          onClick={() => onAskRegionQuestion(region)}
                          className={`min-h-[48px] min-w-[48px] border-l-[length:var(--ft-hairline-width)] ${rowBorderClass} px-3 text-[0.75rem] leading-[1.35] hover:bg-[var(--ft-surface-inset)]`}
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
