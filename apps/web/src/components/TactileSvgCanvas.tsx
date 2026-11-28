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
} from '../engine/TactileSessionController';
import {
  extractRaycastSegmentsFromSvg,
  renderRaycastShadowCanvas,
  type RaycastSegment,
} from '../engine/raycastShadow';
import { resolveAssetUrl } from '../platform/apiClient';
import { useA11yStore } from '../state/a11yStore';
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
  onControllerReady?: (controller: TactileSessionController) => void;
  onPointerTelemetry?: (telemetry: TactilePointerTelemetry) => void;
  onAskRegionQuestion?: (region: SemanticRegion) => void;
  className?: string;
}

/** Strict 21-element SVG allowlist mirroring the server saxes sanitizer. */
const ALLOWED_SVG_TAGS = new Set<string>([
  'svg',
  'g',
  'path',
  'circle',
  'ellipse',
  'rect',
  'line',
  'polyline',
  'polygon',
  'text',
  'tspan',
  'defs',
  'lineargradient',
  'radialgradient',
  'stop',
  'clippath',
  'mask',
  'title',
  'desc',
  'marker',
  'pattern',
]);

const TEXT_BEARING_TAGS = new Set<string>(['text', 'tspan', 'title', 'desc']);

const ALLOWED_SVG_ATTRS = new Set<string>([
  'id',
  'class',
  'viewbox',
  'width',
  'height',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'd',
  'points',
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-miterlimit',
  'opacity',
  'transform',
  'text-anchor',
  'dominant-baseline',
  'font-size',
  'font-weight',
  'letter-spacing',
  'dx',
  'dy',
  'offset',
  'stop-color',
  'stop-opacity',
  'gradientunits',
  'gradienttransform',
  'patternunits',
  'preserveaspectratio',
  'clip-path',
  'clip-rule',
  'mask',
  'marker-start',
  'marker-mid',
  'marker-end',
  'markerwidth',
  'markerheight',
  'refx',
  'refy',
  'orient',
  'display',
  'visibility',
  'role',
  'aria-label',
  'aria-hidden',
  'data-region-id',
  'data-role',
  'data-material',
  'data-non-rendered',
]);

const INTERNAL_URL_REF_REGEX = /^url\(#([A-Za-z_][A-Za-z0-9_:-]*)\)$/;
const SVG_NS = 'http://www.w3.org/2000/svg';

function isSafeSvgAttribute(nameLower: string, value: string): boolean {
  if (nameLower === 'style' || nameLower.startsWith('on')) {
    return false;
  }
  if (!ALLOWED_SVG_ATTRS.has(nameLower)) {
    return false;
  }
  const trimmed = value.trim();
  const lowered = trimmed.toLowerCase();
  if (
    lowered.includes('javascript:') ||
    lowered.includes('vbscript:') ||
    lowered.includes('data:') ||
    lowered.includes('expression(')
  ) {
    return false;
  }
  if (lowered.includes('url(')) {
    return INTERNAL_URL_REF_REGEX.test(trimmed);
  }
  return true;
}

function cloneAllowlistedSvgNode(source: Element, depth = 0): Element | null {
  if (depth > 32) {
    return null;
  }
  const localLower = source.localName.toLowerCase();
  if (!ALLOWED_SVG_TAGS.has(localLower)) {
    return null;
  }

  const target = document.createElementNS(SVG_NS, source.localName);
  for (const attr of Array.from(source.attributes)) {
    const attrLower = attr.name.toLowerCase();
    if (isSafeSvgAttribute(attrLower, attr.value)) {
      target.setAttribute(attr.name, attr.value);
    }
  }

  for (const child of Array.from(source.childNodes)) {
    if (child.nodeType === Node.ELEMENT_NODE) {
      const cloned = cloneAllowlistedSvgNode(child as Element, depth + 1);
      if (cloned) {
        target.appendChild(cloned);
      }
    } else if (child.nodeType === Node.TEXT_NODE && TEXT_BEARING_TAGS.has(localLower)) {
      const text = child.textContent ?? '';
      if (text.length > 0) {
        target.appendChild(document.createTextNode(text));
      }
    }
  }

  return target;
}

/**
 * Mounts sanitized SVG markup exclusively via DOMParser('image/svg+xml')
 * and an explicit element/attribute allowlist node-cloner (zero innerHTML).
 */
function parseAndCloneSvg(svgMarkup: string, fallbackViewBox: SvgViewBox): SVGSVGElement {
  const parser = new DOMParser();
  const doc = parser.parseFromString(svgMarkup, 'image/svg+xml');
  const root = doc.documentElement;
  const parseError = doc.querySelector('parsererror');

  if (!parseError && root && root.localName.toLowerCase() === 'svg') {
    const cloned = cloneAllowlistedSvgNode(root);
    if (cloned && cloned instanceof SVGSVGElement) {
      if (!cloned.getAttribute('viewBox')) {
        cloned.setAttribute(
          'viewBox',
          `${fallbackViewBox.x} ${fallbackViewBox.y} ${fallbackViewBox.width} ${fallbackViewBox.height}`
        );
      }
      cloned.setAttribute('preserveAspectRatio', 'xMidYMid meet');
      cloned.setAttribute('aria-hidden', 'true');
      return cloned;
    }
  }

  const fallback = document.createElementNS(SVG_NS, 'svg');
  fallback.setAttribute(
    'viewBox',
    `${fallbackViewBox.x} ${fallbackViewBox.y} ${fallbackViewBox.width} ${fallbackViewBox.height}`
  );
  fallback.setAttribute('aria-hidden', 'true');
  return fallback;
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
    regionListLabel: 'Accessible regions',
    noRegions: 'No named regions mapped on this plate.',
    isolate: 'Isolate',
    clearIsolate: 'Show all',
    ask: 'Ask',
    splitSliderLabel: 'Vector to aligned photograph split',
    loading3d: 'Preparing 3D relief...',
    screenCurtainActive: 'Screen curtain active. Touch, haptics and voice remain live.',
    frameEdgeBump: 'Plate edge',
  },
  de: {
    canvasLabel: 'Taktiles Vektor-Tastblatt',
    unlockHint: 'Einmal tippen, um Tast-Audio zu aktivieren.',
    enableAudio: 'Audio aktivieren',
    zoomIn: 'Vergrößern',
    zoomOut: 'Verkleinern',
    resetView: 'Zurücksetzen',
    regionListLabel: 'Barrierefreie Bereiche',
    noRegions: 'Keine benannten Bereiche auf diesem Tastblatt.',
    isolate: 'Isolieren',
    clearIsolate: 'Alle zeigen',
    ask: 'Fragen',
    splitSliderLabel: 'Trenner zwischen Vektor und Foto',
    loading3d: '3D-Relief wird vorbereitet...',
    screenCurtainActive: 'Bildschirmvorhang aktiv. Berührung, Haptik und Stimme bleiben aktiv.',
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
  onControllerReady,
  onPointerTelemetry,
  onAskRegionQuestion,
  className = '',
}: TactileSvgCanvasProps): JSX.Element {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgHostRef = useRef<HTMLDivElement | null>(null);
  const photoImgRef = useRef<HTMLImageElement | null>(null);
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
  const tripleTapTimesRef = useRef<number[]>([]);
  const currentViewBoxRef = useRef<SvgViewBox>({ ...plate.viewBox });
  const targetViewBoxRef = useRef<SvgViewBox>({ ...plate.viewBox });
  const flowLayerRef = useRef<SVGGElement | null>(null);
  const latestPointerNormRef = useRef<SvgPoint | null>(null);

  const [zoomFactor, setZoomFactor] = useState<number>(1);
  const [syncedViewBox, setSyncedViewBox] = useState<SvgViewBox>(() => ({ ...plate.viewBox }));
  const [liveAssertive, setLiveAssertive] = useState<string>('');
  const [livePolite, setLivePolite] = useState<string>('');
  const [anchors, setAnchors] = useState<AnchorNode[]>([]);
  const [pointerNormFor3D, setPointerNormFor3D] = useState<SvgPoint | null>(null);

  const locale = useA11yStore((s) => s.locale);
  const theme = useA11yStore((s) => s.theme);
  const strokeScale = useA11yStore((s) => s.strokeScale);
  const loupeEnabled = useA11yStore((s) => s.loupeEnabled);
  const regionListMode = useA11yStore((s) => s.regionListMode);
  const vectorPhotoBlend = useA11yStore((s) => s.vectorPhotoBlend);
  const threeReliefOpen = useA11yStore((s) => s.threeReliefOpen);
  const reducedMotion = useA11yStore((s) => s.reducedMotion);
  const deviceShortEdgeMm = useA11yStore((s) => s.deviceShortEdgeMm);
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

  const onControllerReadyRef = useRef(onControllerReady);
  onControllerReadyRef.current = onControllerReady;
  const onPointerTelemetryRef = useRef(onPointerTelemetry);
  onPointerTelemetryRef.current = onPointerTelemetry;
  const plateRef = useRef(plate);
  plateRef.current = plate;
  const hapticsOnlyRef = useRef(hapticsOnly);
  hapticsOnlyRef.current = hapticsOnly;
  const showBezierAnchorsRef = useRef(showBezierAnchors);
  showBezierAnchorsRef.current = showBezierAnchors;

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
      const rect = canvas.getBoundingClientRect();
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

  // Repaint or clear raycast overlay when visual flags change without recreating controller or SVG
  useEffect(() => {
    drawRaycastFrame(latestPointerNormRef.current);
  }, [drawRaycastFrame]);

  // Initialize imperative TactileSessionController ONCE via async dynamic import so audio/Gradium WS
  // stay alive across Screen Curtain / Raycast toggles and heavy DSP/RBush stays off critical TTI
  useEffect(() => {
    let disposed = false;

    void import('../engine/TactileSessionController').then(({ TactileSessionController }) => {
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
            drawRaycastFrameRef.current(latestPointerNormRef.current);

            const loupeEl = loupeRef.current;
            const containerEl = containerRef.current;
            if (loupeEl && containerEl) {
              if (telemetry.active && useA11yStore.getState().loupeEnabled) {
                const containerRect = containerEl.getBoundingClientRect();
                const svgRect = (mountedSvgRef.current ?? containerEl).getBoundingClientRect();
                const px = svgRect.left - containerRect.left + telemetry.xNorm * svgRect.width;
                const py = Math.max(
                  12,
                  svgRect.top - containerRect.top + telemetry.yNorm * svgRect.height - 48
                );
                loupeEl.style.transform = `translate3d(${Math.round(px)}px, ${Math.round(py)}px, 0) translate(-50%, -100%)`;
                loupeEl.style.opacity = '1';
                if (loupeCoordRef.current) {
                  loupeCoordRef.current.textContent = `x ${Math.round(telemetry.svgX)} · y ${Math.round(telemetry.svgY)}`;
                }
              } else {
                loupeEl.style.opacity = '0';
              }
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
            if (label) {
              setLivePolite(
                region?.clockBearing ? `${label}, ${region.clockBearing}.` : `${label}.`
              );
            }
            if (mountedSvgRef.current && showBezierAnchorsRef.current) {
              setAnchors(extractBezierAnchorsFromRegion(mountedSvgRef.current, region));
            }
            if (latestPointerNormRef.current && useA11yStore.getState().threeReliefOpen) {
              setPointerNormFor3D({ ...latestPointerNormRef.current });
            }
          },
          onRegionSpeak: (region, tier) => {
            const loc = useA11yStore.getState().locale;
            const text =
              tier === 'detail'
                ? loc === 'de' && region.descriptionDe
                  ? region.descriptionDe
                  : region.description
                : loc === 'de' && region.labelDe
                  ? region.labelDe
                  : region.label;
            setLivePolite(text);
          },
          onFrameBump: (edge) => {
            setLiveAssertive(`${CANVAS_COPY[useA11yStore.getState().locale].frameEdgeBump}: ${edge}.`);
          },
        },
      });

      controller.setMuted(useVoiceStore.getState().muted);
      controller.setDeviceShortEdgeMm(useA11yStore.getState().deviceShortEdgeMm);

      controllerRef.current = controller;

      if (mountedSvgRef.current) {
        controller.attach(mountedSvgRef.current, plateRef.current);
      }
      controller.setBpm(usePlateStore.getState().activeBpm);

      onControllerReadyRef.current?.(controller);
    });

    return () => {
      disposed = true;
      const controller = controllerRef.current;
      if (controller) {
        controller.dispose();
        controllerRef.current = null;
      }
    };
  }, []);

  // Keep controller runtime settings synced without recreating it
  useEffect(() => {
    const controller = controllerRef.current;
    if (!controller) return;
    controller.setBpm(activeBpm);
  }, [activeBpm]);

  useEffect(() => {
    const controller = controllerRef.current;
    if (!controller) return;
    controller.setHapticsOnly(hapticsOnly);
  }, [hapticsOnly]);

  useEffect(() => {
    const controller = controllerRef.current;
    if (!controller) return;
    controller.setMuted(muted);
  }, [muted]);

  useEffect(() => {
    const controller = controllerRef.current;
    if (!controller) return;
    controller.setDeviceShortEdgeMm(deviceShortEdgeMm);
  }, [deviceShortEdgeMm]);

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
    if (splitHandleRef.current) {
      splitHandleRef.current.style.left = `${clamped}%`;
    }
  }, [vectorPhotoBlend, showPhotoLayer, resolvedPhotoUrl, threeReliefOpen]);

  // Mount sanitized SVG via DOMParser allowlist cloner & attach TactileSessionController
  useEffect(() => {
    const host = svgHostRef.current;
    if (!host) return;

    while (host.firstChild) {
      host.removeChild(host.firstChild);
    }

    const svgEl = parseAndCloneSvg(plate.svg, plate.viewBox);
    host.appendChild(svgEl);
    mountedSvgRef.current = svgEl;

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
        const baseSw = shape.getAttribute('data-ft-base-sw') ?? shape.getAttribute('stroke-width') ?? '1.5';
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

  // Regex-guarded cardiac flowPaths animation (72 <-> 150 BPM)
  const validFlowPaths = useMemo(
    () => plate.livingAid.flowPaths.filter((fp) => FLOW_PATH_REGEX.test(fp.d.trim())),
    [plate.livingAid.flowPaths]
  );

  useEffect(() => {
    const layer = flowLayerRef.current;
    if (!layer || validFlowPaths.length === 0 || reducedMotion || isCurtain) {
      return;
    }

    const pathEls: Array<{ path: SVGPathElement; total: number; dot: SVGRectElement; baseBpm: number }> = [];
    while (layer.firstChild) {
      layer.removeChild(layer.firstChild);
    }

    for (const fp of validFlowPaths) {
      const pathEl = document.createElementNS(SVG_NS, 'path');
      pathEl.setAttribute('d', fp.d);
      pathEl.setAttribute('fill', 'none');
      pathEl.setAttribute('stroke', fp.color ?? '#FFCF22');
      pathEl.setAttribute('stroke-width', '1.5');
      pathEl.setAttribute('stroke-dasharray', '4 4');
      pathEl.setAttribute('opacity', '0.85');
      layer.appendChild(pathEl);

      const dotEl = document.createElementNS(SVG_NS, 'rect');
      dotEl.setAttribute('width', '6');
      dotEl.setAttribute('height', '6');
      dotEl.setAttribute('fill', '#FFCF22');
      dotEl.setAttribute('stroke', '#000000');
      dotEl.setAttribute('stroke-width', '0.75');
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

    let rafId = 0;
    let startTs = performance.now();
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

    startTs = performance.now();
    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      while (layer.firstChild) {
        layer.removeChild(layer.firstChild);
      }
    };
  }, [validFlowPaths, reducedMotion, isCurtain]);

  const handleUnlockAudio = useCallback(async () => {
    const controller = controllerRef.current;
    if (!controller) return;
    await controller.unlockAudio();
    setAudioUnlocked(true);
  }, [setAudioUnlocked]);

  const handlePointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      activePointersRef.current.add(e.pointerId);

      // 3-finger triple-tap gesture toggles OLED Screen Curtain
      if (activePointersRef.current.size === 3) {
        const now = performance.now();
        const recent = tripleTapTimesRef.current.filter((ts) => now - ts < 1200);
        recent.push(now);
        tripleTapTimesRef.current = recent;
        if (recent.length >= 3) {
          tripleTapTimesRef.current = [];
          toggleScreenCurtain();
          return;
        }
      }

      if (!audioUnlocked && !hapticsOnly) {
        void handleUnlockAudio();
      }
    },
    [audioUnlocked, hapticsOnly, handleUnlockAudio, toggleScreenCurtain]
  );

  const handlePointerUpOrCancel = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    activePointersRef.current.delete(e.pointerId);
  }, []);

  const handleSplitSliderKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLDivElement>) => {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setVectorPhotoBlend(Math.max(0, vectorPhotoBlend - 5));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setVectorPhotoBlend(Math.min(100, vectorPhotoBlend + 5));
      }
    },
    [vectorPhotoBlend, setVectorPhotoBlend]
  );

  const handleSplitPointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.buttons === 0 && e.pointerType === 'mouse') return;
      const stage = containerRef.current;
      if (!stage) return;
      const rect = stage.getBoundingClientRect();
      if (rect.width <= 0) return;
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
      const spoken = region.clockBearing
        ? `${label}. ${region.clockBearing}. ${desc}`
        : `${label}. ${desc}`;
      setLivePolite(spoken);
      if (!hapticsOnly) {
        void controllerRef.current?.speakText(spoken, locale, 'barge_in');
      }
    },
    [locale, hapticsOnly, setActiveRegion]
  );

  const isSpecimen = mode === 'specimen';
  const isDarkInstrument = mode === 'dark_instrument';

  const frameClass = isSpecimen
    ? 'relative bg-[var(--ft-deck-tray)] p-4 sm:p-6'
    : isDarkInstrument
      ? 'relative mx-[2px] my-[4px] border-[0.5px] border-[#595959] bg-[#222222] text-white sm:mx-0 sm:my-0'
      : 'relative mx-[2px] my-[4px] border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-surface-stage)] sm:mx-0 sm:my-0';

  const stageBgClass = isSpecimen
    ? 'bg-[var(--ft-deck-paper)]'
    : isDarkInstrument
      ? 'bg-[#222222]'
      : 'bg-[var(--ft-bg)]';

  return (
    <div className={`flex flex-col gap-2 ${className}`}>
      {/* Centralized ARIA Live Regions (100% live even under OLED Screen Curtain) */}
      <div className="visually-hidden" aria-live="polite" aria-atomic="true">
        {livePolite}
      </div>
      <div className="visually-hidden" aria-live="assertive" aria-atomic="true">
        {liveAssertive}
      </div>

      {isCurtain ? (
        <p className="visually-hidden">{t.screenCurtainActive}</p>
      ) : null}

      {/* Audio Gate Banner (iOS Safari / First User Tap) */}
      {!audioUnlocked && !hapticsOnly ? (
        <div className="flex items-center justify-between border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-3 py-2 text-[12px]">
          <span className="text-[var(--ft-ink-secondary)]">{t.unlockHint}</span>
          <button
            type="button"
            onClick={() => void handleUnlockAudio()}
            className="min-h-[36px] bg-[var(--ft-fg)] px-3 text-[12px] text-[var(--ft-bg)] hover:opacity-85"
          >
            {t.enableAudio}
          </button>
        </div>
      ) : null}

      {/* Main 4-Dot Framed Specimen / Interactive Stage */}
      <div className={frameClass}>
        <F13FiducialDots variant={isSpecimen ? 'inner' : 'outer'} />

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
          className={`f13-tactile-surface f13-bezel-gutter relative aspect-square w-full overflow-hidden ${stageBgClass}`}
        >
          {/* Optional 3D Swiss Plaster Relief (strictly lazy-loaded so Three.js stays out of critical path) */}
          {threeReliefOpen ? (
            <div className="absolute inset-0 z-10">
              <Suspense
                fallback={
                  <div className="flex h-full w-full items-center justify-center bg-[var(--ft-deck-tray)] text-[12px] text-[var(--ft-deck-muted)]">
                    {t.loading3d}
                  </div>
                }
              >
                <LazyThreeReliefCanvas
                  svgMarkup={plate.svg}
                  photoUrl={resolvedPhotoUrl}
                  activeRegionId={activeRegionId}
                  pointerNorm={pointerNormFor3D}
                  variant={isDarkInstrument ? 'stage-dark' : 'register-b'}
                  className="h-full w-full"
                />
              </Suspense>
            </div>
          ) : null}

          {/* Aligned Espresso photo: true split/blend layer */}
          {showPhotoLayer && resolvedPhotoUrl && vectorPhotoBlend > 0 && !threeReliefOpen ? (
            <img
              ref={photoImgRef}
              src={resolvedPhotoUrl}
              alt=""
              aria-hidden="true"
              draggable={false}
              className="f13-bezel-gutter pointer-events-none absolute inset-0 h-full w-full object-contain"
            />
          ) : null}

          {/* Sanitized SVG Viewport mounted strictly via DOMParser allowlist cloner */}
          <div
            ref={svgHostRef}
            className="f13-svg-host relative z-[2] h-full w-full"
            aria-hidden="true"
          />

          {/* Overlay SVG for Bézier anchor squares (6x6px), comparison markers & cardiac flowPaths */}
          {!threeReliefOpen ? (
            <svg
              ref={overlaySvgRef}
              viewBox={formatViewBox(syncedViewBox)}
              preserveAspectRatio="xMidYMid meet"
              aria-hidden="true"
              className="f13-bezel-gutter pointer-events-none absolute inset-0 z-[3] h-full w-full"
            >
              <g ref={flowLayerRef} />
              {plate.livingAid.comparisonMarkers.map((marker) => {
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
              })}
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

          {/* Vector <-> Photo Split Comparison Handle (F13 Deck 9x9 / 28x28 touch hitbox) */}
          {showPhotoLayer && resolvedPhotoUrl && !threeReliefOpen ? (
            <div
              ref={splitHandleRef}
              role="slider"
              tabIndex={0}
              aria-label={t.splitSliderLabel}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(vectorPhotoBlend)}
              onKeyDown={handleSplitSliderKeyDown}
              onPointerMove={handleSplitPointerMove}
              onPointerDown={(e) => {
                e.stopPropagation();
                try {
                  e.currentTarget.setPointerCapture(e.pointerId);
                } catch {
                  // ignore
                }
              }}
              className="absolute inset-y-0 left-0 z-[6] flex w-[28px] -translate-x-1/2 cursor-ew-resize items-center justify-center touch-none"
            >
              <span aria-hidden="true" className="h-full w-[1px] bg-[var(--ft-fg)]" />
              <span
                aria-hidden="true"
                className="absolute size-[12px] border-[0.5px] border-[var(--ft-fg)] bg-[var(--ft-accent)]"
              />
            </div>
          ) : null}

          {/* -48px Offset Tactile Loupe (imperatively positioned on hot path, zero re-renders) */}
          <div
            ref={loupeRef}
            aria-hidden="true"
            className="pointer-events-none absolute left-0 top-0 z-[7] border-[0.5px] border-[var(--ft-accent)] bg-[var(--ft-surface-espresso)] px-2.5 py-1.5 text-[11px] text-[var(--ft-espresso-ink)] opacity-0"
          >
            <span ref={loupeRegionRef} className="block font-medium text-[var(--ft-accent)]" />
            <span ref={loupeCoordRef} className="f13-tnum block text-[10px] text-[var(--ft-espresso-meta)]" />
          </div>
        </div>
      </div>

      {/* Compact Zoom & Isolation Control Bar */}
      {mode === 'interactive' ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-2 py-1">
          <div className="flex items-center">
            <button
              type="button"
              onClick={() => setZoomFactor((z) => Math.max(1, Number((z - 1).toFixed(1))))}
              aria-label={t.zoomOut}
              className="flex min-h-[40px] min-w-[40px] items-center justify-center border-r-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] text-[14px] hover:bg-[var(--ft-surface-inset)]"
            >
              -
            </button>
            <span className="f13-tnum px-3 text-[12px] text-[var(--ft-ink-secondary)]">
              {zoomFactor.toFixed(1)}x
            </span>
            <button
              type="button"
              onClick={() => setZoomFactor((z) => Math.min(8, Number((z + 1).toFixed(1))))}
              aria-label={t.zoomIn}
              className="flex min-h-[40px] min-w-[40px] items-center justify-center border-l-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] text-[14px] hover:bg-[var(--ft-surface-inset)]"
            >
              +
            </button>
          </div>

          <div className="flex items-center gap-2">
            {isolatedRegionId || zoomFactor > 1 ? (
              <button
                type="button"
                onClick={() => {
                  setIsolatedRegion(null);
                  setZoomFactor(1);
                }}
                className="min-h-[40px] border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-3 text-[12px] hover:bg-[var(--ft-surface-inset)]"
              >
                {t.resetView}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* First-Class Accessible Region List Mode (Mobile VoiceOver / TalkBack Parity) */}
      {regionListMode ? (
        <section
          aria-label={t.regionListLabel}
          className="border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)]"
        >
          <div className="flex items-center justify-between border-b-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-3 py-2">
            <h2 className="text-[12px] font-medium tracking-[0.24px]">{t.regionListLabel}</h2>
            <span className="f13-tnum text-[11px] text-[var(--ft-ink-secondary)]">
              {plate.livingAid.regions.length}
            </span>
          </div>
          {plate.livingAid.regions.length === 0 ? (
            <p className="p-3 text-[12px] text-[var(--ft-ink-secondary)]">{t.noRegions}</p>
          ) : (
            <ul className="m-0 list-none divide-y-[0.5px] divide-[var(--ft-hairline)] p-0">
              {plate.livingAid.regions.map((region, idx) => {
                const label = locale === 'de' && region.labelDe ? region.labelDe : region.label;
                const desc =
                  locale === 'de' && region.descriptionDe
                    ? region.descriptionDe
                    : region.description;
                const isSelected = activeRegionId === region.id;
                const isIsolated = isolatedRegionId === region.id;
                return (
                  <li key={region.id} className="flex items-stretch justify-between">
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
                      <span className="flex items-center gap-2 text-[12px] text-[var(--ft-fg)]">
                        <span className="f13-tnum text-[var(--ft-ink-secondary)]">
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        <span className="font-medium">{label}</span>
                        {region.clockBearing ? (
                          <span className="text-[11px] text-[var(--ft-ink-secondary)]">
                            · {region.clockBearing}
                          </span>
                        ) : null}
                      </span>
                      <span className="mt-0.5 text-[11px] text-[var(--ft-ink-secondary)]">
                        {desc}
                      </span>
                    </button>

                    <div className="flex items-stretch border-l-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)]">
                      <button
                        type="button"
                        onClick={() => setIsolatedRegion(isIsolated ? null : region.id)}
                        className="min-h-[48px] px-3 text-[11px] hover:bg-[var(--ft-surface-inset)]"
                      >
                        {isIsolated ? t.clearIsolate : t.isolate}
                      </button>
                      {onAskRegionQuestion ? (
                        <button
                          type="button"
                          onClick={() => onAskRegionQuestion(region)}
                          className="min-h-[48px] border-l-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-3 text-[11px] hover:bg-[var(--ft-surface-inset)]"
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
