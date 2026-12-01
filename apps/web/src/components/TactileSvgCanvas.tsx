import {
  useCallback, useEffect, useId, useMemo, useRef, useState,
  type JSX, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent,
} from 'react';
import { TACTILE_CONSTANTS, type SemanticRegion, type SvgPoint, type SvgViewBox, type TactilePlate } from '@fingertip/shared';
import type { TactilePointerTelemetry, TactileSessionController } from '../engine/TactileSessionController';
import { formatRegionSpokenText, sortRegionsPerceptually, type FrameEdge } from '../engine/orientationAids';
import {
  TACTILE_ZOOM_MIN, ZOOM_MIN_SCALED_STROKE_WIDTH, ZOOM_STROKE_EXPONENT,
  clampTactileZoom, createEmptyFallbackSvg, parseAndCloneAllowlistedSvg,
} from '../engine/svgDomUtils';
import { parseSvgViewBoxAttr, SVG_GEOMETRY_SELECTOR } from '../engine/svgGeom';
import { announceToAT } from '../platform/a11yAnnouncer';
import { subscribeHardwareActions } from '../platform/hardwareKeys';
import { setTalkBackCanvasRegion, subscribeTalkBackDirectHover, type CanvasRegionBounds, type DirectHoverEvent } from '../platform/talkBackBridge';
import { useA11yStore, type TactileDepthLayer } from '../state/a11yStore';
import { usePlateStore } from '../state/plateStore';
import { useVoiceStore } from '../state/voiceStore';
import { F13FiducialDots } from './F13Icons';

interface PointerPos { readonly x: number; readonly y: number }
interface TwoFingerGestureState {
  active: boolean; startMs: number; maxPointers: number; maxTravelPx: number;
  startCentroidX: number; startCentroidY: number; startPinchDist: number;
  startViewBox: SvgViewBox; startZoom: number;
  pinchPanMode: boolean; scrubFired: boolean; tourActiveAtSeqStart: boolean;
  starts: Map<number, PointerPos>; currents: Map<number, PointerPos>;
}

const ZOOM_SNAP_ONE = 1.06;
const ZOOM_READOUT_MIN = 1.05;
const KEYBOARD_ZOOM_STEP = 1.4;
const WHEEL_SYNC_DEBOUNCE_MS = 120;
const ZOOM_MILESTONES = [2, 3, 4, 6, 8] as const;
const OUTER_SILHOUETTE_ID_RE = /(?:silhouette|outer|frame|border|outline|axis|axes|grid)/i;
const DEPTH_ORDER: readonly TactileDepthLayer[] = ['frame', 'regions', 'flow'];
const DEPTH_LABELS: Record<TactileDepthLayer, string> = { frame: 'Frame', regions: 'Regions', flow: 'Flow' };
const EDGE_LABELS: Record<FrameEdge, string> = { left: 'left', right: 'right', top: 'top', bottom: 'bottom' };

export interface TactileCanvasZoomTarget {
  readonly regionName?: string; readonly regionId?: string; readonly centerNorm?: SvgPoint; readonly announce?: boolean;
}
export interface TactileCanvasZoomResult { readonly zoom: number; readonly focusedRegionLabel?: string }
export interface TactileCanvasZoomApi {
  zoomTo(factor: 1 | 3, target?: TactileCanvasZoomTarget): TactileCanvasZoomResult;
  resetZoom(announce?: boolean): void;
  getZoom(): number;
}
export interface TactileSvgCanvasProps {
  plate: TactilePlate;
  fillHeight?: boolean;
  onControllerReady?: (controller: TactileSessionController) => void;
  onZoomApiReady?: (api: TactileCanvasZoomApi | null) => void;
  onZoomChange?: (zoom: number) => void;
  onGradiumSpeakingChange?: (speaking: boolean) => void;
  className?: string;
}
export interface TalkBackBoundsRect {
  readonly left: number; readonly top: number; readonly right: number; readonly bottom: number;
  readonly width: number; readonly height: number;
}
export interface ComputeTalkBackBoundsInput {
  readonly mode: 'interactive' | 'specimen' | 'dark_instrument';
  readonly hasOpenDialog: boolean; readonly documentHidden: boolean; readonly threeReliefOpen?: boolean;
  readonly rect: TalkBackBoundsRect | null; readonly viewportWidth: number; readonly viewportHeight: number;
}
export interface ComputeVoiceZoomInput {
  readonly baseViewBox: SvgViewBox; readonly currentViewBox: SvgViewBox;
  readonly regions: readonly SemanticRegion[]; readonly target?: TactileCanvasZoomTarget; readonly latestPointerNorm: SvgPoint | null;
}
export interface ComputeVoiceZoomOutput { readonly viewBox: SvgViewBox; readonly focusedRegionLabel?: string }

export const INACTIVE_TALKBACK_BOUNDS: CanvasRegionBounds = { active: false, leftFrac: 0, topFrac: 0, rightFrac: 0, bottomFrac: 0 };

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
const formatViewBox = (vb: SvgViewBox): string => `${vb.x.toFixed(2)} ${vb.y.toFixed(2)} ${vb.width.toFixed(2)} ${vb.height.toFixed(2)}`;
const parseVbOrFallback = (raw: string | null, fb: SvgViewBox): SvgViewBox => parseSvgViewBoxAttr(raw) ?? { ...fb };

export function computeTalkBackCanvasBounds(i: ComputeTalkBackBoundsInput): CanvasRegionBounds {
  if (i.mode !== 'interactive' || i.hasOpenDialog || i.documentHidden || i.threeReliefOpen || !i.rect ||
      !Number.isFinite(i.viewportWidth) || !Number.isFinite(i.viewportHeight) || i.viewportWidth <= 0 || i.viewportHeight <= 0) {
    return INACTIVE_TALKBACK_BOUNDS;
  }
  const { left, top, right, bottom, width, height } = i.rect;
  if (![left, top, right, bottom, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return INACTIVE_TALKBACK_BOUNDS;
  const [leftFrac, topFrac, rightFrac, bottomFrac] = [
    clamp01(left / i.viewportWidth), clamp01(top / i.viewportHeight), clamp01(right / i.viewportWidth), clamp01(bottom / i.viewportHeight),
  ];
  return leftFrac < rightFrac && topFrac < bottomFrac ? { active: true, leftFrac, topFrac, rightFrac, bottomFrac } : INACTIVE_TALKBACK_BOUNDS;
}

export const serializeTalkBackBoundsKey = (b: CanvasRegionBounds): string =>
  b.active ? [b.leftFrac, b.topFrac, b.rightFrac, b.bottomFrac].map((v) => Math.round(v * 1000)).join(':') : 'inactive';

function findTargetRegion(regions: readonly SemanticRegion[], target?: TactileCanvasZoomTarget): SemanticRegion | null {
  if (!target || regions.length === 0) return null;
  const id = target.regionId?.trim();
  if (id) {
    const low = id.toLowerCase();
    const hit = regions.find((r) => r.id === id) ?? regions.find((r) => r.id.toLowerCase() === low);
    if (hit) return hit;
  }
  const name = target.regionName?.trim().toLowerCase();
  if (!name) return null;
  return (
    regions.find((r) => r.label.toLowerCase() === name || r.id.toLowerCase() === name) ??
    regions.find((r) => r.label.toLowerCase().includes(name) || r.id.toLowerCase().includes(name)) ??
    regions.find((r) => r.label.trim().length >= 2 && name.includes(r.label.toLowerCase())) ??
    null
  );
}

export function computeVoiceZoomViewBox(factor: 1 | 3, input: ComputeVoiceZoomInput): ComputeVoiceZoomOutput {
  const { baseViewBox: base, currentViewBox: cur, regions, target, latestPointerNorm } = input;
  if (factor === 1) return { viewBox: { ...base } };
  let cx = base.x + base.width / 2;
  let cy = base.y + base.height / 2;
  let focusedRegionLabel: string | undefined;
  const matched = findTargetRegion(regions, target);
  if (matched && Number.isFinite(matched.centroid.x) && Number.isFinite(matched.centroid.y)) {
    cx = matched.centroid.x; cy = matched.centroid.y; focusedRegionLabel = matched.label;
  } else if (target?.centerNorm && Number.isFinite(target.centerNorm.x) && Number.isFinite(target.centerNorm.y)) {
    cx = base.x + clamp01(target.centerNorm.x) * base.width; cy = base.y + clamp01(target.centerNorm.y) * base.height;
  } else if (latestPointerNorm && Number.isFinite(latestPointerNorm.x) && Number.isFinite(latestPointerNorm.y)) {
    cx = cur.x + clamp01(latestPointerNorm.x) * cur.width; cy = cur.y + clamp01(latestPointerNorm.y) * cur.height;
  }
  const [width, height] = [base.width / factor, base.height / factor];
  return {
    viewBox: {
      x: Math.min(base.x + base.width - width, Math.max(base.x, cx - width / 2)),
      y: Math.min(base.y + base.height - height, Math.max(base.y, cy - height / 2)),
      width, height,
    },
    focusedRegionLabel,
  };
}

function computeAnchoredZoomViewBox(
  base: SvgViewBox, start: SvgViewBox, svgRect: DOMRect | null,
  anchorX: number, anchorY: number, targetX: number, targetY: number, nextZoom: number
): SvgViewBox {
  const clamped = clampTactileZoom(nextZoom);
  if (clamped <= TACTILE_ZOOM_MIN) return { ...base };
  const [width, height] = [base.width / clamped, base.height / clamped];
  let x = start.x + start.width / 2 - width / 2;
  let y = start.y + start.height / 2 - height / 2;
  if (svgRect && svgRect.width > 0 && svgRect.height > 0) {
    const lb = (vb: SvgViewBox) => {
      const [w, h] = [Math.max(1e-6, vb.width), Math.max(1e-6, vb.height)];
      const raw = Math.min(svgRect.width / w, svgRect.height / h);
      const scale = Number.isFinite(raw) && raw > 0 ? raw : 1;
      return { scale, ox: svgRect.left + (svgRect.width - w * scale) / 2, oy: svgRect.top + (svgRect.height - h * scale) / 2 };
    };
    const s = lb(start);
    const n = lb({ x: base.x, y: base.y, width, height });
    x = start.x + (anchorX - s.ox) / s.scale - (targetX - n.ox) / n.scale;
    y = start.y + (anchorY - s.oy) / s.scale - (targetY - n.oy) / n.scale;
  }
  return {
    x: Math.min(base.x + base.width - width, Math.max(base.x, x)),
    y: Math.min(base.y + base.height - height, Math.max(base.y, y)),
    width, height,
  };
}

function subscribeViewportEvents(handler: () => void): () => void {
  window.addEventListener('resize', handler, { passive: true });
  window.addEventListener('scroll', handler, { passive: true, capture: true });
  window.visualViewport?.addEventListener('resize', handler, { passive: true });
  window.visualViewport?.addEventListener('scroll', handler, { passive: true });
  return () => {
    window.removeEventListener('resize', handler);
    window.removeEventListener('scroll', handler, true);
    window.visualViewport?.removeEventListener('resize', handler);
    window.visualViewport?.removeEventListener('scroll', handler);
  };
}

function tagSvgDepthLayers(svgEl: SVGSVGElement, plate: TactilePlate): void {
  const shapes = Array.from(svgEl.querySelectorAll(SVG_GEOMETRY_SELECTOR));
  if (shapes.length <= 1) return;
  const flowRegions = new Set<string>();
  const flowPaths = new Set<string>();
  const contourPaths = new Set<string>();
  for (const r of plate.livingAid.regions) {
    if (r.role === 'flow') { flowRegions.add(r.id); r.pathIds.forEach((id) => flowPaths.add(id)); }
    else if (r.role === 'contour') r.pathIds.forEach((id) => contourPaths.add(id));
  }
  const outer = new Set<Element>();
  let largest: Element | null = null;
  let largestArea = -1;
  for (const el of shapes) {
    const id = el.getAttribute('id') ?? '';
    const pid = el.parentElement?.getAttribute('id') ?? '';
    if (OUTER_SILHOUETTE_ID_RE.test(id) || OUTER_SILHOUETTE_ID_RE.test(pid) || el.getAttribute('data-role') === 'contour' || (id && contourPaths.has(id))) {
      outer.add(el);
    }
    if (el instanceof SVGGraphicsElement) {
      try {
        const b = el.getBBox();
        if (Number.isFinite(b.width * b.height) && b.width * b.height > largestArea) { largestArea = b.width * b.height; largest = el; }
      } catch { /* ignore */ }
    }
  }
  if (outer.size === 0 && largest) outer.add(largest);
  for (const el of shapes) {
    const id = el.getAttribute('id') ?? '';
    const reg = el.getAttribute('data-region-id') ?? el.parentElement?.getAttribute('data-region-id') ?? '';
    if (el.getAttribute('data-role') === 'flow' || (id && flowPaths.has(id)) || (reg && flowRegions.has(reg))) el.setAttribute('data-ft-flow', 'true');
    if (outer.size > 0 && !outer.has(el)) el.setAttribute('data-ft-interior', 'true');
  }
}

export function TactileSvgCanvas({
  plate, fillHeight = true, onControllerReady, onZoomApiReady, onZoomChange, onGradiumSpeakingChange, className = '',
}: TactileSvgCanvasProps): JSX.Element {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgHostRef = useRef<HTMLDivElement | null>(null);
  const mountedSvgRef = useRef<SVGSVGElement | null>(null);
  const overlaySvgRef = useRef<SVGSVGElement | null>(null);
  const controllerRef = useRef<TactileSessionController | null>(null);
  const fingerDotGroupRef = useRef<SVGGElement | null>(null);
  const fingerRingRef = useRef<SVGCircleElement | null>(null);
  const fingerCoreRef = useRef<SVGCircleElement | null>(null);
  const canvasDescId = useId();

  const rt = useRef({
    activePointers: new Set<number>(), twoFinger: null as TwoFingerGestureState | null,
    twoFingerLastTapMs: 0, tourWasActiveFirstTap: false, tourActive: false, lastTourStoppedMs: -Infinity,
    baseVb: { ...plate.viewBox } as SvgViewBox, curVb: { ...plate.viewBox } as SvgViewBox,
    cachedLiveVbStr: null as string | null, cachedLiveVb: { ...plate.viewBox } as SvgViewBox,
    zoom: TACTILE_ZOOM_MIN, lastAnnouncedTier: TACTILE_ZOOM_MIN, lastNotifiedZoom: TACTILE_ZOOM_MIN,
    wheelTimer: null as number | null, pendingPinch: null as { vb: SvgViewBox; zoom: number } | null,
    pinchRaf: null as number | null, pointerRaf: null as number | null,
    latestPointerNorm: null as SvgPoint | null, pendingTelemetry: null as TactilePointerTelemetry | null,
    cachedSvgRect: null as DOMRect | null, layoutDirty: true,
    singleDrag: null as { pointerId: number; x: number; y: number; dragged: boolean } | null,
    lastTouchDragMs: -Infinity, overviewSpokenPlateId: null as string | null, talkBackActive: false,
  });

  const [tourActive, setTourActive] = useState(false);
  const [syncedViewBox, setSyncedViewBox] = useState<SvgViewBox>(() => ({ ...plate.viewBox }));
  const [zoomLevel, setZoomLevel] = useState<number>(TACTILE_ZOOM_MIN);

  const speechRate = useA11yStore((s) => s.speechRate);
  const verbosity = useA11yStore((s) => s.verbosity);
  const tactileDepth = useA11yStore((s) => s.tactileDepth);
  const deviceShortEdgeMm = useA11yStore((s) => s.deviceShortEdgeMm);
  const setTactileDepth = useA11yStore((s) => s.setTactileDepth);
  const activeRegionId = usePlateStore((s) => s.activeRegionId);
  const highlightedRegionIds = usePlateStore((s) => s.highlightedRegionIds);
  const isolatedRegionId = usePlateStore((s) => s.isolatedRegionId);
  const activeBpm = usePlateStore((s) => s.activeBpm);
  const audioUnlocked = usePlateStore((s) => s.audioUnlocked);
  const setActiveRegion = usePlateStore((s) => s.setActiveRegion);
  const setIsolatedRegion = usePlateStore((s) => s.setIsolatedRegion);
  const setAudioUnlocked = usePlateStore((s) => s.setAudioUnlocked);
  const muted = useVoiceStore((s) => s.muted);

  const sortedRegions = useMemo(() => sortRegionsPerceptually(plate, plate.livingAid.regions, 'en'), [plate]);
  const propsRef = useRef({ plate, audioUnlocked, onControllerReady, onZoomChange, onGradiumSpeakingChange });
  propsRef.current = { plate, audioUnlocked, onControllerReady, onZoomChange, onGradiumSpeakingChange };

  const reportZoom = useCallback((zoom: number) => {
    useVoiceStore.getState().setZoomFactor(zoom);
    if (rt.current.lastNotifiedZoom !== zoom) {
      rt.current.lastNotifiedZoom = zoom;
      propsRef.current.onZoomChange?.(zoom);
    }
  }, []);

  const syncLayoutRects = useCallback(() => {
    const svgEl = mountedSvgRef.current ?? containerRef.current;
    rt.current.cachedSvgRect = svgEl ? svgEl.getBoundingClientRect() : null;
    rt.current.layoutDirty = false;
  }, []);

  const syncZoomReact = useCallback(() => {
    rt.current.layoutDirty = true;
    controllerRef.current?.invalidateLayoutRect();
    setSyncedViewBox({ ...rt.current.curVb });
    setZoomLevel(rt.current.zoom);
    reportZoom(rt.current.zoom);
  }, [reportZoom]);

  const syncTourStopped = useCallback(() => {
    if (rt.current.tourActive) rt.current.lastTourStoppedMs = performance.now();
    rt.current.tourActive = false;
    setTourActive(false);
  }, []);

  const handleSilenceAll = useCallback(() => {
    syncTourStopped();
    if (controllerRef.current) { controllerRef.current.silenceAll(); return; }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try { window.speechSynthesis.cancel(); } catch { /* ignore */ }
    }
  }, [syncTourStopped]);

  const handleSpeakOverview = useCallback(() => { syncTourStopped(); void controllerRef.current?.speakOverview(); }, [syncTourStopped]);

  const handleStartTour = useCallback(() => {
    if (sortedRegions.length === 0) { handleSpeakOverview(); return; }
    if (!controllerRef.current) return;
    rt.current.tourActive = true;
    setTourActive(true);
    controllerRef.current.startGuidedTour(undefined, syncTourStopped);
  }, [sortedRegions.length, handleSpeakOverview, syncTourStopped]);

  const handleStopTour = useCallback((announce = false) => {
    const wasActive = rt.current.tourActive || Boolean(controllerRef.current?.isGuidedTourActive());
    controllerRef.current?.stopGuidedTour();
    syncTourStopped();
    if (announce && wasActive) announceToAT('Guided tour stopped.', 'normal', containerRef.current, { channel: 'canvas' });
  }, [syncTourStopped]);

  const handleToggleTour = useCallback(() => {
    if (rt.current.tourActive || controllerRef.current?.isGuidedTourActive()) handleStopTour(true);
    else handleStartTour();
  }, [handleStartTour, handleStopTour]);

  const handleStepRegion = useCallback((delta: -1 | 1 | 'first' | 'last'): SemanticRegion | null => {
    const ctrl = controllerRef.current;
    if (!ctrl) return null;
    if (rt.current.tourActive || ctrl.isGuidedTourActive()) handleStopTour(false);
    return ctrl.stepPerceptualRegion(delta);
  }, [handleStopTour]);

  const speakOrAnnounce = useCallback((text: string) => {
    const ctrl = controllerRef.current;
    if (useVoiceStore.getState().muted || !ctrl) announceToAT(text, 'normal', containerRef.current, { channel: 'canvas', forceFallback: true });
    else void ctrl.speakText(text, 'en', 'barge_in');
  }, []);

  const handleSpeakActiveDetail = useCallback(() => {
    const activeId = usePlateStore.getState().activeRegionId;
    const region = sortedRegions.find((r) => r.id === activeId) ?? sortedRegions[0] ?? null;
    if (!region) { handleSpeakOverview(); return; }
    if (activeId !== region.id) {
      setActiveRegion(region.id);
      usePlateStore.getState().setHighlightedRegions([region.id]);
    }
    speakOrAnnounce(formatRegionSpokenText(region.label, region.description, 'en'));
  }, [sortedRegions, handleSpeakOverview, setActiveRegion, speakOrAnnounce]);

  const handleToggleIsolate = useCallback(() => {
    const st = usePlateStore.getState();
    if (st.isolatedRegionId) {
      setIsolatedRegion(null);
      announceToAT('Full plate.', 'normal', containerRef.current, { channel: 'canvas' });
      return;
    }
    const target = sortedRegions.find((r) => r.id === st.activeRegionId) ?? sortedRegions[0] ?? null;
    if (!target) return;
    setActiveRegion(target.id);
    setIsolatedRegion(target.id);
    announceToAT(`Isolated: ${target.label}.`, 'normal', containerRef.current, { channel: 'canvas' });
  }, [sortedRegions, setActiveRegion, setIsolatedRegion]);

  const clearWheelTimer = useCallback(() => {
    if (rt.current.wheelTimer !== null) { window.clearTimeout(rt.current.wheelTimer); rt.current.wheelTimer = null; }
  }, []);

  const cancelPinchRaf = useCallback(() => {
    if (rt.current.pinchRaf !== null) { cancelAnimationFrame(rt.current.pinchRaf); rt.current.pinchRaf = null; }
    rt.current.pendingPinch = null;
  }, []);

  const applyZoomImperative = useCallback(
    (nextVb: SvgViewBox, nextZoom: number, opts?: { announceMilestones?: boolean; syncReact?: boolean; invalidateRects?: boolean }): boolean => {
      const clamped = clampTactileZoom(nextZoom);
      const vb = clamped <= TACTILE_ZOOM_MIN ? { ...rt.current.baseVb } : nextVb;
      const prevZoom = rt.current.zoom;
      rt.current.curVb = vb;
      rt.current.zoom = clamped;
      const vbStr = formatViewBox(vb);
      if (mountedSvgRef.current?.getAttribute('viewBox') !== vbStr) mountedSvgRef.current?.setAttribute('viewBox', vbStr);
      if (overlaySvgRef.current?.getAttribute('viewBox') !== vbStr) overlaySvgRef.current?.setAttribute('viewBox', vbStr);

      const ctrl = controllerRef.current;
      ctrl?.setZoomState(clamped, vb);

      let announced = false;
      if (opts?.announceMilestones && ctrl) {
        let cue: [number, 'zoom' | 'reset'] | null = null;
        if (prevZoom > ZOOM_READOUT_MIN && clamped <= TACTILE_ZOOM_MIN) cue = [TACTILE_ZOOM_MIN, 'reset'];
        else if (clamped > prevZoom) {
          const m = [...ZOOM_MILESTONES].reverse().find((v) => prevZoom < v && clamped >= v);
          if (m !== undefined) cue = [m, 'zoom'];
        } else if (clamped < prevZoom) {
          const m = ZOOM_MILESTONES.find((v) => prevZoom > v && clamped <= v && clamped >= ZOOM_SNAP_ONE);
          if (m !== undefined) cue = [m, 'zoom'];
        }
        if (cue && rt.current.lastAnnouncedTier !== cue[0]) {
          rt.current.lastAnnouncedTier = cue[0];
          ctrl.announceZoomCue(cue[0], cue[1]);
          announced = true;
        }
      }

      if (opts?.invalidateRects) { rt.current.layoutDirty = true; ctrl?.invalidateLayoutRect(); }
      if (opts?.syncReact) { setSyncedViewBox({ ...vb }); setZoomLevel(clamped); reportZoom(clamped); }
      return announced;
    },
    [reportZoom]
  );

  const commitPinchZoom = useCallback(() => {
    const pending = rt.current.pendingPinch;
    cancelPinchRaf();
    if (pending) applyZoomImperative(pending.vb, pending.zoom, { announceMilestones: true });
    if (rt.current.zoom < ZOOM_SNAP_ONE) {
      rt.current.lastAnnouncedTier = TACTILE_ZOOM_MIN;
      applyZoomImperative({ ...rt.current.baseVb }, TACTILE_ZOOM_MIN, { syncReact: true, invalidateRects: true });
    } else syncZoomReact();
  }, [applyZoomImperative, cancelPinchRaf, syncZoomReact]);

  const syncBaseViewBox = useCallback((svgEl: SVGSVGElement, fallback: SvgViewBox, ctrl?: TactileSessionController | null) => {
    const vb = parseVbOrFallback(svgEl.getAttribute('viewBox'), fallback);
    rt.current.baseVb = { ...vb };
    rt.current.curVb = { ...vb };
    rt.current.zoom = rt.current.lastAnnouncedTier = TACTILE_ZOOM_MIN;
    overlaySvgRef.current?.setAttribute('viewBox', formatViewBox(vb));
    ctrl?.setZoomState(TACTILE_ZOOM_MIN, vb);
    setSyncedViewBox({ ...vb });
    setZoomLevel(TACTILE_ZOOM_MIN);
    reportZoom(TACTILE_ZOOM_MIN);
  }, [reportZoom]);

  const clearPointerTracking = useCallback((syncInterruptedPinch = false) => {
    if (syncInterruptedPinch && rt.current.twoFinger?.pinchPanMode) commitPinchZoom();
    else cancelPinchRaf();
    rt.current.activePointers.clear();
    rt.current.twoFinger = null;
    rt.current.singleDrag = null;
    controllerRef.current?.resumeSingleFingerAfterMultiTouch();
  }, [cancelPinchRaf, commitPinchZoom]);

  const resetZoom = useCallback((announce = true) => {
    clearWheelTimer(); cancelPinchRaf();
    const wasZoomed = rt.current.zoom > ZOOM_READOUT_MIN;
    rt.current.lastAnnouncedTier = TACTILE_ZOOM_MIN;
    applyZoomImperative({ ...rt.current.baseVb }, TACTILE_ZOOM_MIN, { syncReact: true, invalidateRects: true });
    if (announce && wasZoomed) {
      if (controllerRef.current) controllerRef.current.announceZoomCue(TACTILE_ZOOM_MIN, 'reset');
      else announceToAT('Full plate.', 'normal', containerRef.current, { channel: 'canvas', forceFallback: true });
    }
  }, [applyZoomImperative, cancelPinchRaf, clearWheelTimer]);

  const zoomTo = useCallback((factor: 1 | 3, target?: TactileCanvasZoomTarget): TactileCanvasZoomResult => {
    if (factor === 1) { resetZoom(target?.announce ?? false); return { zoom: 1 }; }
    clearWheelTimer(); cancelPinchRaf();
    const computed = computeVoiceZoomViewBox(3, {
      baseViewBox: rt.current.baseVb, currentViewBox: rt.current.curVb,
      regions: propsRef.current.plate.livingAid.regions, target, latestPointerNorm: rt.current.latestPointerNorm,
    });
    rt.current.lastAnnouncedTier = 3;
    applyZoomImperative(computed.viewBox, 3, { syncReact: true, invalidateRects: true });
    if (target?.announce) controllerRef.current?.announceZoomCue(3, 'zoom');
    return { zoom: 3, focusedRegionLabel: computed.focusedRegionLabel };
  }, [applyZoomImperative, cancelPinchRaf, clearWheelTimer, resetZoom]);

  const zoomByMultiplier = useCallback((multiplier: number, anchor?: PointerPos, opts?: { debounceSync?: boolean; announceAt?: boolean }) => {
    cancelPinchRaf();
    if (rt.current.layoutDirty || !rt.current.cachedSvgRect) syncLayoutRects();
    const rect = rt.current.cachedSvgRect;
    const raw = rt.current.zoom * multiplier;
    const nextZoom = multiplier < 1 && raw < ZOOM_SNAP_ONE ? TACTILE_ZOOM_MIN : clampTactileZoom(raw);
    const [ax, ay] = [anchor?.x ?? (rect ? rect.left + rect.width / 2 : 0), anchor?.y ?? (rect ? rect.top + rect.height / 2 : 0)];
    const nextVb = computeAnchoredZoomViewBox(rt.current.baseVb, rt.current.curVb, rect, ax, ay, ax, ay, nextZoom);
    let announced = false;
    if (opts?.debounceSync) {
      announced = applyZoomImperative(nextVb, nextZoom, { announceMilestones: true });
      clearWheelTimer();
      rt.current.wheelTimer = window.setTimeout(() => { rt.current.wheelTimer = null; syncZoomReact(); }, WHEEL_SYNC_DEBOUNCE_MS);
    } else {
      clearWheelTimer();
      announced = applyZoomImperative(nextVb, nextZoom, { announceMilestones: true, syncReact: true, invalidateRects: true });
    }
    if (opts?.announceAt && (!controllerRef.current || (!announced && useVoiceStore.getState().muted))) {
      const msg = nextZoom <= TACTILE_ZOOM_MIN ? 'Full plate.' : `Zoom ${nextZoom.toFixed(1)}×.`;
      announceToAT(msg, 'normal', containerRef.current, { channel: 'canvas', forceFallback: !controllerRef.current });
    }
  }, [applyZoomImperative, cancelPinchRaf, clearWheelTimer, syncLayoutRects, syncZoomReact]);

  const handleResetView = useCallback(() => {
    const wasZoomed = rt.current.zoom > ZOOM_READOUT_MIN;
    setIsolatedRegion(null); handleStopTour(false); resetZoom(false);
    if (wasZoomed && controllerRef.current) { controllerRef.current.announceZoomCue(TACTILE_ZOOM_MIN, 'reset'); return; }
    announceToAT('Full plate.', 'normal', containerRef.current, { channel: 'canvas', forceFallback: !controllerRef.current });
  }, [setIsolatedRegion, handleStopTour, resetZoom]);

  const handleUnlockAudio = useCallback(async () => {
    if (!controllerRef.current) return;
    await controllerRef.current.unlockAudio();
    setAudioUnlocked(true);
  }, [setAudioUnlocked]);

  const fnsRef = useRef({ zoomTo, resetZoom, syncBaseViewBox, syncLayoutRects, handleUnlockAudio });
  fnsRef.current = { zoomTo, resetZoom, syncBaseViewBox, syncLayoutRects, handleUnlockAudio };

  const zoomApi = useMemo<TactileCanvasZoomApi>(() => ({
    zoomTo: (f, t) => fnsRef.current.zoomTo(f, t),
    resetZoom: (a) => fnsRef.current.resetZoom(a),
    getZoom: () => rt.current.zoom,
  }), []);
  useEffect(() => { onZoomApiReady?.(zoomApi); return () => onZoomApiReady?.(null); }, [onZoomApiReady, zoomApi]);

  useEffect(() => subscribeHardwareActions((action) => {
    if (action === 'depth_prev' || action === 'depth_next') {
      const idx = DEPTH_ORDER.indexOf(useA11yStore.getState().tactileDepth);
      const safe = idx === -1 ? 1 : idx;
      const next = DEPTH_ORDER[action === 'depth_prev' ? Math.max(0, safe - 1) : Math.min(DEPTH_ORDER.length - 1, safe + 1)] ?? 'regions';
      setTactileDepth(next);
      announceToAT(`Depth: ${DEPTH_LABELS[next]}.`, 'normal', containerRef.current, { channel: 'canvas' });
    } else if (action === 'speak_overview') handleSpeakOverview();
    else if (action === 'toggle_tour') handleToggleTour();
    else if (action === 'around_me') void controllerRef.current?.announceAroundMe();
    else if (action === 'silence_speech') handleSilenceAll();
  }), [setTactileDepth, handleSpeakOverview, handleToggleTour, handleSilenceAll]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const invalidate = () => { rt.current.layoutDirty = true; controllerRef.current?.invalidateLayoutRect(); };
    syncLayoutRects();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => { syncLayoutRects(); controllerRef.current?.invalidateLayoutRect(); }) : null;
    ro?.observe(el);
    const unsubVp = subscribeViewportEvents(invalidate);
    return () => { ro?.disconnect(); unsubVp(); };
  }, [syncLayoutRects, plate]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey || rt.current.zoom > ZOOM_READOUT_MIN) || e.deltaY === 0) return;
      e.preventDefault();
      zoomByMultiplier(Math.exp(-Math.max(-120, Math.min(120, e.deltaY)) * 0.0028), { x: e.clientX, y: e.clientY }, { debounceSync: true });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => { el.removeEventListener('wheel', onWheel); clearWheelTimer(); };
  }, [zoomByMultiplier, clearWheelTimer]);

  // Initialize TactileSessionController once via dynamic import
  useEffect(() => {
    let disposed = false;
    void import('../engine/TactileSessionController').then(({ TactileSessionController }) => {
      if (disposed) return;
      const ctrl = new TactileSessionController({
        callbacks: {
          onPointerFrame: (telemetry) => {
            rt.current.latestPointerNorm = telemetry.active ? { x: telemetry.xNorm, y: telemetry.yNorm } : null;
            rt.current.pendingTelemetry = telemetry;
            if (rt.current.pointerRaf !== null) return;
            rt.current.pointerRaf = requestAnimationFrame(() => {
              rt.current.pointerRaf = null;
              const t = rt.current.pendingTelemetry;
              const [grp, core, ring] = [fingerDotGroupRef.current, fingerCoreRef.current, fingerRingRef.current];
              if (!t || !grp || !core || !ring) return;
              const liveVbStr = mountedSvgRef.current?.getAttribute('viewBox');
              if (liveVbStr && overlaySvgRef.current?.getAttribute('viewBox') !== liveVbStr) overlaySvgRef.current?.setAttribute('viewBox', liveVbStr);
              if (t.active && Number.isFinite(t.svgX) && Number.isFinite(t.svgY)) {
                let vb = rt.current.curVb;
                if (liveVbStr) {
                  if (rt.current.cachedLiveVbStr !== liveVbStr) {
                    rt.current.cachedLiveVbStr = liveVbStr;
                    rt.current.cachedLiveVb = parseVbOrFallback(liveVbStr, vb);
                  }
                  vb = rt.current.cachedLiveVb;
                }
                const minVb = Math.max(1, Math.min(vb.width, vb.height));
                const [isOuter, isInner] = [t.edgeTier === 'outer', t.edgeTier === 'inner'];
                const [cx, cy] = [t.svgX.toFixed(1), t.svgY.toFixed(1)];
                core.setAttribute('cx', cx); core.setAttribute('cy', cy);
                core.setAttribute('r', (minVb * (isOuter ? 0.036 : isInner ? 0.03 : 0.028)).toFixed(2));
                ring.setAttribute('cx', cx); ring.setAttribute('cy', cy);
                ring.setAttribute('r', (minVb * (isOuter ? 0.062 : 0.046)).toFixed(2));
                ring.setAttribute('opacity', isOuter ? '0.92' : isInner ? '0.58' : '0');
                grp.setAttribute('opacity', '1');
              } else {
                grp.setAttribute('opacity', '0'); ring.setAttribute('opacity', '0');
              }
            });
          },
          onRegionChange: (r) => usePlateStore.getState().setActiveRegion(r ? r.id : null),
          onFrameBump: (edge) => announceToAT(`Plate edge: ${EDGE_LABELS[edge]}.`, 'high', containerRef.current, { channel: 'canvas' }),
          onGradiumSpeakingChange: (s) => propsRef.current.onGradiumSpeakingChange?.(s),
        },
      });
      const a11y = useA11yStore.getState();
      ctrl.setMuted(useVoiceStore.getState().muted);
      ctrl.setDeviceShortEdgeMm(a11y.deviceShortEdgeMm);
      ctrl.setTactileDepth(a11y.tactileDepth);
      ctrl.setSpeechRate(a11y.speechRate);
      ctrl.setVerbosity(a11y.verbosity);
      controllerRef.current = ctrl;
      if (mountedSvgRef.current) {
        ctrl.attach(mountedSvgRef.current, propsRef.current.plate);
        ctrl.setIsolatedRegion(usePlateStore.getState().isolatedRegionId);
        fnsRef.current.syncBaseViewBox(mountedSvgRef.current, propsRef.current.plate.viewBox, ctrl);
      }
      ctrl.setBpm(usePlateStore.getState().activeBpm);
      propsRef.current.onControllerReady?.(ctrl);
    }).catch(() => {});

    const cur = rt.current;
    return () => {
      disposed = true;
      if (cur.pointerRaf !== null) cancelAnimationFrame(cur.pointerRaf);
      if (cur.pinchRaf !== null) cancelAnimationFrame(cur.pinchRaf);
      cur.pointerRaf = cur.pinchRaf = null;
      cur.pendingPinch = cur.pendingTelemetry = null;
      controllerRef.current?.dispose();
      controllerRef.current = null;
    };
  }, []);

  useEffect(() => { controllerRef.current?.setBpm(activeBpm); }, [activeBpm]);
  useEffect(() => { controllerRef.current?.setMuted(muted); }, [muted]);
  useEffect(() => { controllerRef.current?.setDeviceShortEdgeMm(deviceShortEdgeMm); }, [deviceShortEdgeMm]);
  useEffect(() => { controllerRef.current?.setTactileDepth(tactileDepth); }, [tactileDepth]);
  useEffect(() => { controllerRef.current?.setSpeechRate(speechRate); }, [speechRate]);
  useEffect(() => { controllerRef.current?.setVerbosity(verbosity); }, [verbosity]);

  // Safe DOMParser allowlist SVG mount
  useEffect(() => {
    const host = svgHostRef.current;
    if (!host) return;
    while (host.firstChild) host.removeChild(host.firstChild);
    const svgEl =
      parseAndCloneAllowlistedSvg(plate.svg, { fallbackViewBox: plate.viewBox, preserveAspectRatio: 'xMidYMid meet', ariaHidden: true }) ??
      createEmptyFallbackSvg(plate.viewBox);
    host.appendChild(svgEl);
    tagSvgDepthLayers(svgEl, plate);
    mountedSvgRef.current = svgEl;
    fnsRef.current.syncLayoutRects();
    clearWheelTimer(); clearPointerTracking(false); syncTourStopped();
    rt.current.overviewSpokenPlateId = null;
    controllerRef.current?.attach(svgEl, plate);
    controllerRef.current?.setIsolatedRegion(usePlateStore.getState().isolatedRegionId);
    syncBaseViewBox(svgEl, plate.viewBox, controllerRef.current);
    return () => {
      clearWheelTimer(); clearPointerTracking(false);
      controllerRef.current?.stopGuidedTour(); controllerRef.current?.detach();
      syncTourStopped(); mountedSvgRef.current = null;
      while (host.firstChild) host.removeChild(host.firstChild);
    };
  }, [plate, syncTourStopped, clearPointerTracking, clearWheelTimer, syncBaseViewBox]);

  useEffect(() => { controllerRef.current?.setIsolatedRegion(isolatedRegionId); }, [isolatedRegionId, plate]);

  // Sync active/highlighted/isolated SVG attributes & stroke scaling
  useEffect(() => {
    const svgEl = mountedSvgRef.current;
    if (!svgEl) return;
    const highlighted = new Set<string>(highlightedRegionIds);
    if (activeRegionId) highlighted.add(activeRegionId);
    if (isolatedRegionId) highlighted.add(isolatedRegionId);
    const activePaths = new Set<string>();
    for (const r of plate.livingAid.regions) if (highlighted.has(r.id)) r.pathIds.forEach((id) => activePaths.add(id));

    const shapes = Array.from(svgEl.querySelectorAll(SVG_GEOMETRY_SELECTOR));
    const domIds = new Set(shapes.map((s) => s.getAttribute('id')).filter((v): v is string => Boolean(v)));
    const domRegs = new Set(shapes.map((s) => s.getAttribute('data-region-id')).filter((v): v is string => Boolean(v)));
    const isolatedHasDom = isolatedRegionId !== null &&
      plate.livingAid.regions.some((r) => r.id === isolatedRegionId && (domRegs.has(r.id) || r.pathIds.some((p) => domIds.has(p))));

    const zoomDiv = rt.current.zoom > 1.001 ? Math.pow(rt.current.zoom, ZOOM_STROKE_EXPONENT) : 1;
    for (const shape of shapes) {
      const id = shape.getAttribute('id') ?? '';
      const reg = shape.getAttribute('data-region-id') ?? '';
      const isActive = (id.length > 0 && activePaths.has(id)) || (reg.length > 0 && highlighted.has(reg));
      if (isActive) shape.setAttribute('data-ft-active', 'true'); else shape.removeAttribute('data-ft-active');
      if (isolatedHasDom && !isActive) shape.setAttribute('data-ft-dimmed', 'true'); else shape.removeAttribute('data-ft-dimmed');

      const isTiered = shape.hasAttribute('data-ft-edge-tier');
      const baseAttr = shape.getAttribute('data-ft-base-sw');
      const rawSw = baseAttr ?? shape.getAttribute('data-ft-lod-base-sw') ?? shape.getAttribute('stroke-width');
      if (baseAttr || (isTiered && rawSw)) {
        const parsed = Number.parseFloat(rawSw ?? '');
        if (Number.isFinite(parsed) && parsed > 0) {
          if (isTiered) shape.setAttribute('data-ft-lod-base-sw', Number(parsed.toFixed(2)).toString());
          const swStr = Number((isTiered && zoomDiv > 1 ? Math.max(ZOOM_MIN_SCALED_STROKE_WIDTH, parsed / zoomDiv) : parsed).toFixed(2)).toString();
          if (shape.getAttribute('stroke-width') !== swStr) shape.setAttribute('stroke-width', swStr);
        }
      }
    }
  }, [plate, activeRegionId, highlightedRegionIds, isolatedRegionId]);

  useEffect(() => {
    if (!mountedSvgRef.current) return;
    cancelPinchRaf();
    rt.current.lastAnnouncedTier = TACTILE_ZOOM_MIN;
    applyZoomImperative({ ...rt.current.baseVb }, TACTILE_ZOOM_MIN, { syncReact: true, invalidateRects: true });
  }, [plate, isolatedRegionId, applyZoomImperative, cancelPinchRaf]);

  // Android TalkBack direct-touch bridge
  useEffect(() => {
    const cur = rt.current;
    if (typeof window === 'undefined' || typeof document === 'undefined') { cur.talkBackActive = false; return; }
    let lastKey: string | null = null;
    const syncBounds = () => {
      const next = computeTalkBackCanvasBounds({
        mode: 'interactive',
        hasOpenDialog: document.querySelector('dialog[open], [data-ft-modal-overlay="true"]') !== null,
        documentHidden: document.hidden,
        rect: containerRef.current ? containerRef.current.getBoundingClientRect() : null,
        viewportWidth: window.innerWidth, viewportHeight: window.innerHeight,
      });
      if (cur.talkBackActive && !next.active) controllerRef.current?.handleExternalHoverPoint('end', 0, 0);
      cur.talkBackActive = next.active;
      const key = serializeTalkBackBoundsKey(next);
      if (key !== lastKey) { lastKey = key; void setTalkBackCanvasRegion(next); }
    };
    syncBounds();
    const ro = containerRef.current && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncBounds) : null;
    if (containerRef.current) ro?.observe(containerRef.current);
    const mo = document.body && typeof MutationObserver !== 'undefined' ? new MutationObserver(syncBounds) : null;
    if (document.body) mo?.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open', 'data-ft-modal-overlay'] });
    const unsubVp = subscribeViewportEvents(syncBounds);
    document.addEventListener('visibilitychange', syncBounds);
    const unsubHover = subscribeTalkBackDirectHover((ev: DirectHoverEvent) => {
      const [vw, vh] = [window.innerWidth, window.innerHeight];
      const hasVp = Number.isFinite(vw) && vw > 0 && Number.isFinite(vh) && vh > 0;
      const [cx, cy] = [hasVp ? ev.xFrac * vw : 0, hasVp ? ev.yFrac * vh : 0];
      if (ev.phase === 'end' || !cur.talkBackActive) {
        if (ev.phase === 'end') cur.lastTouchDragMs = performance.now();
        controllerRef.current?.handleExternalHoverPoint('end', cx, cy);
        return;
      }
      if (cur.layoutDirty) fnsRef.current.syncLayoutRects();
      if (ev.phase === 'start') { if (!propsRef.current.audioUnlocked) void fnsRef.current.handleUnlockAudio(); }
      else cur.lastTouchDragMs = performance.now();
      if (hasVp) controllerRef.current?.handleExternalHoverPoint(ev.phase, cx, cy);
    });
    return () => {
      unsubHover(); ro?.disconnect(); mo?.disconnect(); unsubVp();
      document.removeEventListener('visibilitychange', syncBounds);
      if (cur.talkBackActive) { cur.talkBackActive = false; controllerRef.current?.handleExternalHoverPoint('end', 0, 0); }
      void setTalkBackCanvasRegion(INACTIVE_TALKBACK_BOUNDS);
    };
  }, []);

  const finishTrackedPointer = useCallback((pointerId: number, cancelled: boolean) => {
    const cur = rt.current;
    if (!cur.activePointers.has(pointerId)) return;
    try { if (containerRef.current?.hasPointerCapture(pointerId)) containerRef.current.releasePointerCapture(pointerId); } catch { /* ignore */ }
    const g = cur.twoFinger;
    if (cancelled && g) g.maxPointers = 99;
    if (cur.singleDrag?.pointerId === pointerId) {
      if (cur.singleDrag.dragged) cur.lastTouchDragMs = performance.now();
      cur.singleDrag = null;
    }
    if (g && g.maxPointers >= 2) cur.lastTouchDragMs = performance.now();
    cur.activePointers.delete(pointerId);
    g?.currents.delete(pointerId);
    if (cur.activePointers.size > 0) return;

    const now = performance.now();
    cur.twoFinger = null;
    controllerRef.current?.resumeSingleFingerAfterMultiTouch();
    if (g?.pinchPanMode) { commitPinchZoom(); return; }
    if (g && !cancelled && g.maxPointers === 3 && !g.scrubFired && g.startMs > 0 && now - g.startMs <= 320 && g.maxTravelPx < 24) {
      if (cur.zoom > ZOOM_READOUT_MIN) resetZoom(true);
      return;
    }
    if (!(g && g.active && g.maxPointers === 2 && !g.scrubFired && now - g.startMs <= 300 && g.maxTravelPx < 18)) return;
    if (now - cur.twoFingerLastTapMs <= 520) {
      cur.twoFingerLastTapMs = 0;
      if (cur.tourWasActiveFirstTap || cur.tourActive || controllerRef.current?.isGuidedTourActive()) {
        cur.tourWasActiveFirstTap = false; handleSilenceAll();
      } else handleStartTour();
    } else {
      cur.twoFingerLastTapMs = now;
      cur.tourWasActiveFirstTap = g.tourActiveAtSeqStart;
      handleSilenceAll();
    }
  }, [commitPinchZoom, handleSilenceAll, handleStartTour, resetZoom]);

  useEffect(() => {
    const onEnd = (e: PointerEvent) => finishTrackedPointer(e.pointerId, e.type === 'pointercancel');
    const onBlur = () => clearPointerTracking(true);
    const onVis = () => { if (document.visibilityState === 'hidden') clearPointerTracking(true); };
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [finishTrackedPointer, clearPointerTracking]);

  const handlePointerDownCapture = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    if (rt.current.activePointers.size >= 1 && !rt.current.activePointers.has(e.pointerId)) {
      controllerRef.current?.pauseSingleFingerForMultiTouch();
    }
  }, []);

  const handlePointerDown = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    const cur = rt.current;
    if (cur.layoutDirty || !cur.cachedSvgRect) syncLayoutRects();
    const now = performance.now();
    const wasEmpty = cur.activePointers.size === 0;
    const pos: PointerPos = { x: e.clientX, y: e.clientY };
    cur.activePointers.add(e.pointerId);
    if (wasEmpty) cur.singleDrag = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, dragged: false };
    else if (cur.singleDrag) { cur.singleDrag.dragged = true; cur.lastTouchDragMs = now; }

    let g = cur.twoFinger;
    if (wasEmpty || !g) {
      g = {
        active: false, startMs: 0, maxPointers: 1, maxTravelPx: 0, startCentroidX: 0, startCentroidY: 0, startPinchDist: 0,
        startViewBox: { ...cur.curVb }, startZoom: 1, pinchPanMode: false, scrubFired: false,
        tourActiveAtSeqStart: cur.tourActive || now - cur.lastTourStoppedMs < 80,
        starts: new Map([[e.pointerId, pos]]), currents: new Map([[e.pointerId, pos]]),
      };
      cur.twoFinger = g;
    } else {
      g.currents.set(e.pointerId, pos);
      g.maxPointers = Math.max(g.maxPointers, cur.activePointers.size);
      if (cur.activePointers.size >= 2) {
        controllerRef.current?.pauseSingleFingerForMultiTouch();
        fingerDotGroupRef.current?.setAttribute('opacity', '0');
        fingerRingRef.current?.setAttribute('opacity', '0');
        for (const pid of cur.activePointers) try { e.currentTarget.setPointerCapture(pid); } catch { /* ignore */ }
      }
      if (cur.activePointers.size === 2 && (!g.active || g.pinchPanMode)) {
        if (!g.pinchPanMode) { g.startMs = now; g.maxTravelPx = 0; g.scrubFired = false; }
        g.active = true;
        g.startViewBox = { ...cur.curVb };
        g.startZoom = clampTactileZoom(cur.baseVb.width / Math.max(1e-6, cur.curVb.width));
        g.starts.clear();
        const pts: PointerPos[] = [];
        for (const [pid, pt] of g.currents.entries()) { const copy = { x: pt.x, y: pt.y }; g.starts.set(pid, copy); pts.push(copy); }
        if (pts[0] && pts[1]) {
          g.startCentroidX = (pts[0].x + pts[1].x) / 2;
          g.startCentroidY = (pts[0].y + pts[1].y) / 2;
          g.startPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        }
      } else if (cur.activePointers.size === 3) g.starts.set(e.pointerId, pos);
    }
    if (!audioUnlocked) void handleUnlockAudio();
  }, [audioUnlocked, handleUnlockAudio, syncLayoutRects]);

  const handlePointerMove = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    const cur = rt.current;
    if (!cur.activePointers.has(e.pointerId)) return;
    if (cur.singleDrag?.pointerId === e.pointerId && !cur.singleDrag.dragged && Math.hypot(e.clientX - cur.singleDrag.x, e.clientY - cur.singleDrag.y) > 10) {
      cur.singleDrag.dragged = true;
      cur.lastTouchDragMs = performance.now();
    }
    const g = cur.twoFinger;
    if (!g) return;
    g.currents.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const sp = g.starts.get(e.pointerId);
    if (sp) g.maxTravelPx = Math.max(g.maxTravelPx, Math.hypot(e.clientX - sp.x, e.clientY - sp.y));
    if (!g.active || g.maxPointers !== 2 || g.scrubFired || g.currents.size !== 2 || g.starts.size !== 2) return;

    const [a, b] = Array.from(g.currents.entries());
    const [sa, sb] = [a ? g.starts.get(a[0]) : undefined, b ? g.starts.get(b[0]) : undefined];
    if (!a || !b || !sa || !sb) return;
    const curDist = Math.hypot(b[1].x - a[1].x, b[1].y - a[1].y);
    const [curMidX, curMidY] = [(a[1].x + b[1].x) / 2, (a[1].y + b[1].y) / 2];

    if (!g.pinchPanMode) {
      if (Math.abs(curDist - g.startPinchDist) >= 10 || (g.startZoom > ZOOM_READOUT_MIN && Math.hypot(curMidX - g.startCentroidX, curMidY - g.startCentroidY) >= 6)) {
        g.pinchPanMode = true; cur.twoFingerLastTapMs = 0;
      } else if (g.startZoom <= ZOOM_READOUT_MIN) {
        const [dx1, dx2, cdx, cdy] = [a[1].x - sa.x, b[1].x - sb.x, Math.abs(curMidX - g.startCentroidX), Math.abs(curMidY - g.startCentroidY)];
        if (dx1 * dx2 > 0 && Math.abs(dx1) >= 24 && Math.abs(dx2) >= 24 && cdx >= 56 && cdx > cdy * 1.2) {
          g.scrubFired = true; cur.twoFingerLastTapMs = 0; handleResetView(); return;
        }
      }
    }
    if (!g.pinchPanMode) return;
    const raw = g.startZoom * (curDist / Math.max(12, g.startPinchDist));
    const latest = cur.pendingPinch?.zoom ?? cur.zoom;
    const nextZoom = raw < latest && raw < ZOOM_SNAP_ONE ? TACTILE_ZOOM_MIN : clampTactileZoom(raw);
    const nextVb = computeAnchoredZoomViewBox(cur.baseVb, g.startViewBox, cur.cachedSvgRect, g.startCentroidX, g.startCentroidY, curMidX, curMidY, nextZoom);
    cur.pendingPinch = { vb: nextVb, zoom: nextZoom };
    if (cur.pinchRaf === null) {
      cur.pinchRaf = requestAnimationFrame(() => {
        cur.pinchRaf = null;
        const p = cur.pendingPinch; cur.pendingPinch = null;
        if (p) applyZoomImperative(p.vb, p.zoom, { announceMilestones: true });
      });
    }
  }, [handleResetView, applyZoomImperative]);

  const handlePointerUpOrCancel = useCallback((e: ReactPointerEvent<HTMLDivElement>) => finishTrackedPointer(e.pointerId, e.type === 'pointercancel'), [finishTrackedPointer]);

  const handleStageClick = useCallback((e: ReactMouseEvent<HTMLDivElement>) => {
    if (rt.current.singleDrag?.dragged || performance.now() - rt.current.lastTouchDragMs < 450 || e.detail > 0) return;
    if (rt.current.overviewSpokenPlateId !== plate.id) { rt.current.overviewSpokenPlateId = plate.id; handleSpeakOverview(); }
    else handleStepRegion(1);
  }, [plate.id, handleSpeakOverview, handleStepRegion]);

  const handleStageKeyDown = useCallback((e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const key = e.key.toLowerCase();
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') handleStepRegion(1);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') handleStepRegion(-1);
    else if (e.key === 'Home') handleStepRegion('first');
    else if (e.key === 'End') handleStepRegion('last');
    else if (e.key === 'Enter' || e.key === ' ') handleSpeakActiveDetail();
    else if (key === 'o') handleSpeakOverview();
    else if (key === 't') handleToggleTour();
    else if (key === 'w') void controllerRef.current?.announceAroundMe();
    else if (key === 'i') handleToggleIsolate();
    else if (key === 'f') {
      const target = sortedRegions.find((r) => r.id === usePlateStore.getState().activeRegionId) ?? sortedRegions[0];
      if (target) speakOrAnnounce(`${target.label}.`);
    } else if (e.key === '+' || e.key === '=') zoomByMultiplier(KEYBOARD_ZOOM_STEP, undefined, { announceAt: true });
    else if (e.key === '-') zoomByMultiplier(1 / KEYBOARD_ZOOM_STEP, undefined, { announceAt: true });
    else if (e.key === '0') resetZoom(true);
    else if (e.key === 'Escape') { setIsolatedRegion(null); handleSilenceAll(); }
    else return;
    e.preventDefault();
  }, [handleStepRegion, handleSpeakActiveDetail, handleSpeakOverview, handleToggleTour, handleToggleIsolate, sortedRegions, speakOrAnnounce, zoomByMultiplier, resetZoom, setIsolatedRegion, handleSilenceAll]);

  useEffect(() => {
    if (!tourActive || typeof window === 'undefined') return;
    const onEscape = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.key !== 'Escape' || document.querySelector('dialog[open], [data-ft-modal-overlay="true"]')) return;
      e.preventDefault(); handleSilenceAll();
    };
    window.addEventListener('keydown', onEscape);
    return () => window.removeEventListener('keydown', onEscape);
  }, [tourActive, handleSilenceAll]);

  const padClass = fillHeight ? 'px-3 py-2' : 'f13-bezel-gutter';
  return (
    <div id="tactile-plate" tabIndex={-1} className={`flex h-full min-h-0 w-full flex-1 flex-col ${className}`}>
      <div className="relative flex h-full min-h-0 w-full flex-1 bg-[var(--ft-bg)]">
        <F13FiducialDots className="z-[6]" />
        {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- W3C ARIA 1.2 role="application" tactile plate requires direct keyboard, AT double-tap & multi-touch handling */}
        <div
          ref={containerRef}
          role="application"
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- W3C ARIA 1.2 role="application" surface must be keyboard-focusable for arrow stepping
          tabIndex={0}
          data-ft-plate-stage="true"
          aria-label={`Tactile vector plate: ${plate.title}`}
          aria-roledescription="tactile drawing"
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
          className={`f13-tactile-surface ${padClass} relative h-full min-h-0 w-full flex-1 overflow-hidden bg-[var(--ft-bg)]`}
        >
          <div ref={svgHostRef} data-tactile-depth={tactileDepth} className="f13-svg-host relative z-[1] h-full w-full" aria-hidden="true" />
          <svg ref={overlaySvgRef} viewBox={formatViewBox(syncedViewBox)} preserveAspectRatio="xMidYMid meet" aria-hidden="true" className={`${padClass} pointer-events-none absolute inset-0 z-[3] h-full w-full`}>
            <g ref={fingerDotGroupRef} data-ft-finger-dot="true" opacity="0">
              <circle ref={fingerRingRef} cx="0" cy="0" r="0" fill="none" stroke="#FFCF22" strokeWidth="2.5" vectorEffect="non-scaling-stroke" opacity="0" />
              <circle ref={fingerCoreRef} cx="0" cy="0" r="0" fill="#FFCF22" fillOpacity="0.9" stroke="#111111" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
            </g>
          </svg>
        </div>
        <p id={canvasDescId} className="sr-only">
          Double-tap to hear the overview, then double-tap again to step through each part. To trace the raised lines directly, double-tap and hold until the tone, then slide your finger.
        </p>
        {zoomLevel > ZOOM_READOUT_MIN ? (
          <button
            type="button"
            onClick={() => resetZoom(true)}
            aria-label={`Zoom ${zoomLevel.toFixed(1)}×. Reset to 1×`}
            className="f13-tnum absolute right-2 top-2 z-[9] min-h-[48px] min-w-[48px] rounded-none border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-3 text-[0.75rem] font-normal leading-[1.35] tracking-[0.24px] text-[var(--ft-fg)] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)]"
          >
            {`${zoomLevel.toFixed(1)}× · Reset`}
          </button>
        ) : null}
      </div>
    </div>
  );
}

export default TactileSvgCanvas;
