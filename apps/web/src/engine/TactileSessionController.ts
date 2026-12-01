import {
  TACTILE_CONSTANTS, sampleChartLutY,
  type AppLocale, type HapticTelemetryKind, type SemanticRegion, type SvgPoint, type SvgViewBox, type TactilePlate,
} from '@fingertip/shared';
import { announceToAT } from '../platform/a11yAnnouncer';
import { useA11yStore, type SpeechVerbosity, type TactileDepthLayer } from '../state/a11yStore';
import { usePlateStore } from '../state/plateStore';
import { useVoiceStore } from '../state/voiceStore';
import { GradiumClient, type WordTiming } from './gradiumClient';
import { HapticScheduler } from './hapticScheduler';
import type { TactileEdgeTier, TactileHapticsPluginInterface } from './nativeHapticsTypes';
import {
  computeClockBearing, computePxPerMm, detectBezelEdge, formatAroundMeCallout,
  formatRegionSpokenText, localizeClockBearing, sortRegionsPerceptually, type FrameEdge,
} from './orientationAids';
import { TACTILE_ZOOM_MIN, applyZoomLodToSvg, clampTactileZoom, simplifySvgForTactileDisplay } from './svgDomUtils';
import { TactileEdgeIndex } from './svgPath2dExtractor';
import { SvgSemanticizer, clientPointToSvgPoint, getActiveSvgViewBox, type SpatialHitResult } from './svgSemanticizer';
import { TactileAudioEngine, type VoiceChimeKind } from './tactileAudio';

type RidgeZone = 'ridge' | 'shoulder' | 'none';
type RaisedInkHit = SpatialHitResult & Partial<{
  readonly insideDrawing: boolean; readonly inkDistanceSvg: number;
  readonly ridgeProximity: number; readonly ridgeZone: RidgeZone; readonly isMajorWall: boolean;
}>;
type IsolatedCapableSemanticizer = SvgSemanticizer & { setIsolatedRegion?: (regionId: string | null) => void };

export interface TactilePointerTelemetry {
  readonly xNorm: number; readonly yNorm: number; readonly svgX: number; readonly svgY: number;
  readonly velocityPxPerSec: number; readonly active: boolean; readonly regionId?: string;
  readonly hapticKind: HapticTelemetryKind; readonly nearEdge: boolean; readonly edgeTier?: TactileEdgeTier | null;
}
export interface TactileSessionCallbacks {
  onPointerFrame?: (t: TactilePointerTelemetry) => void;
  onRegionChange?: (r: SemanticRegion | null) => void;
  onRegionSpeak?: (r: SemanticRegion, tier: 'label' | 'detail') => void;
  onHapticEvent?: (kind: HapticTelemetryKind, intensity: number) => void;
  onFrameBump?: (edge: FrameEdge) => void;
  onGradiumSpeakingChange?: (speaking: boolean) => void;
}
export interface TactileSessionControllerOptions { haptics?: TactileHapticsPluginInterface; callbacks?: TactileSessionCallbacks }
export interface ZoomAdaptiveCorridors {
  readonly edgeRailSvg: number; readonly outerCorridorSvg: number; readonly innerCorridorSvg: number;
  readonly detailCorridorSvg: number; readonly includeDetailContours: boolean; readonly useVectorPrecision: boolean;
}

const DOUBLE_TAP_WINDOW_MS = 320;
const DOUBLE_TAP_MAX_DIST_PX = 28;
const CHART_RULER_LOCKOUT_MS = 120;
const CHART_RULER_QUARTER_MARKS = [0.25, 0.5, 0.75] as const;
const CHART_MARKER_LOCKOUT_MS = 220;
const GUIDED_TOUR_MIN_STEP_MS = 2_200;
const GUIDED_TOUR_MAX_STEP_MS = 4_500;
const PROGRESS_PULSE_INTERVAL_MS = 4_500;
const OUTER_RIDGE_AUDIO_SPACING_MM = 5.0;
const OUTER_RIDGE_MIN_SPACING_PX = 14;
const OUTER_RIDGE_AUDIO_MIN_INTERVAL_MS = 67;
const REGION_ANNOUNCE_COOLDOWN_MS = 320;
const SAME_REGION_REANNOUNCE_COOLDOWN_MS = 1_800;
const RIDGE_IDLE_SILENCE_MS = 120;
const PROMPT_LABEL_MAX_VELOCITY_PX_PER_SEC = 300;
const FAST_SWEEP_SILENCE_VELOCITY_PX_PER_SEC = 360;
const PROMPT_LABEL_DWELL_MS = 55;

export function computeZoomAdaptiveCorridors(
  vb: SvgViewBox, rectWidthPx: number, rectHeightPx: number, pxPerMm: number, zoomFactor: number
): ZoomAdaptiveCorridors {
  const safeZoom = clampTactileZoom(zoomFactor);
  const safeVbW = Math.max(1, Number.isFinite(vb.width) ? vb.width : 1);
  const safeVbH = Math.max(1, Number.isFinite(vb.height) ? vb.height : 1);
  const safeRectW = Math.max(1, Number.isFinite(rectWidthPx) && rectWidthPx > 0 ? rectWidthPx : 1);
  const safeRectH = Number.isFinite(rectHeightPx) && rectHeightPx > 0 ? rectHeightPx : Math.max(1, safeRectW * (safeVbH / safeVbW));
  const safePxPerMm = Number.isFinite(pxPerMm) && pxPerMm > 0 ? pxPerMm : 5.5;
  const mmToSvg = safePxPerMm * Math.max(safeVbW / safeRectW, safeVbH / safeRectH);
  const edgeRailSvg = TACTILE_CONSTANTS.EDGE_RAIL_HALF_WIDTH_MM * mmToSvg;
  const minVb = Math.max(1, Math.min(safeVbW, safeVbH));

  let outerCorridorSvg = Math.max(edgeRailSvg, minVb * 0.036);
  let innerCorridorSvg = Math.max(edgeRailSvg * 0.85, minVb * 0.019);
  let detailCorridorSvg = Math.max(edgeRailSvg * 0.65, minVb * 0.015);
  if (safeZoom > 1.05) {
    outerCorridorSvg = Math.min(Math.max(edgeRailSvg * 1.1, minVb * 0.036), 1.9 * mmToSvg);
    innerCorridorSvg = Math.min(Math.max(edgeRailSvg * 0.8, minVb * 0.019), 1.35 * mmToSvg);
    detailCorridorSvg = Math.min(Math.max(edgeRailSvg * 0.65, minVb * 0.015), 1.1 * mmToSvg);
  }
  return { edgeRailSvg, outerCorridorSvg, innerCorridorSvg, detailCorridorSvg, includeDetailContours: true, useVectorPrecision: safeZoom >= 2.0 };
}

const ensureSentence = (text: string): string => { const t = text.trim(); return !t ? '' : t.endsWith('.') || t.endsWith('?') ? t : `${t}.`; };
const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
const indexedProximity = (distSvg: number, corridorSvg: number): number =>
  !Number.isFinite(distSvg) || corridorSvg <= 1e-4 ? 0 : clamp01(1 - distSvg / corridorSvg);

/** 120Hz imperative tactile session controller (zero React re-renders on hot path). */
export class TactileSessionController {
  private readonly callbacks: TactileSessionCallbacks;
  private readonly semanticizer = new SvgSemanticizer();
  private readonly edgeIndex = new TactileEdgeIndex();
  private readonly audio = new TactileAudioEngine();
  private readonly haptics: HapticScheduler;
  private readonly gradium: GradiumClient;

  private svgEl: SVGSVGElement | null = null;
  private plate: TactilePlate | null = null;
  private muted = false;
  private externalVoiceActive = false;
  private bpm: number = TACTILE_CONSTANTS.RESTING_BPM;
  private deviceShortEdgeMm: number;
  private hasExplicitDeviceMm: boolean;
  private cachedPxPerMm: number;
  private cachedSvgRectWidth = 0;
  private tactileDepth: TactileDepthLayer = 'regions';
  private isolatedRegionId: string | null = null;
  private verbosity: SpeechVerbosity = 'concise';
  private cardiacPulseExplicitlyActive = false;
  private disposed = false;

  private cachedSvgRect: DOMRect | null = null;
  private svgRectDirty = true;
  private zoomFactor = TACTILE_ZOOM_MIN;
  private activeZoomViewBox: SvgViewBox | null = null;
  private lastAppliedLodZoom = TACTILE_ZOOM_MIN;
  private lastDetailVisible = true;
  private lastZoomCueMs = -Infinity;
  private lastZoomCueKey: string | null = null;

  private activePointerId: number | null = null;
  private externalHoverActive = false;
  private multiTouchSuppressed = false;
  private lastClientX = 0;
  private lastClientY = 0;
  private lastSampleMs = 0;
  private lastSvgPoint: SvgPoint | null = null;
  private smoothVelocityPxPerSec = 0;
  private currentRegion: SemanticRegion | null = null;
  private activeEdgeTier: TactileEdgeTier | null = null;
  private activeEdgeContourId: string | null = null;
  private pendingOuterEdgeHit = false;
  private wasInsideDrawing = false;
  private lastOuterAudioX = Number.NaN;
  private lastOuterAudioY = Number.NaN;
  private lastOuterAudioMs = 0;
  private lastBezelEdge: FrameEdge | null = null;
  private lastHapticKind: HapticTelemetryKind = 'none';
  private lastChartProgress: number | null = null;
  private lastChartRulerIndex: number | null = null;
  private lastChartRulerTickMs = -Infinity;
  private lastChartMarkerId: string | null = null;
  private lastChartMarkerMs = -Infinity;

  private tier2Timer: number | null = null;
  private motionIdleTimer: number | null = null;
  private lastSpokenLabelRegionId: string | null = null;
  private lastRegionAnnounceMs = -Infinity;
  private lastAnnouncedRegionId: string | null = null;
  private lastHazardAudioMs = -Infinity;
  private lastTapMs = 0;
  private lastTapX = 0;
  private lastTapY = 0;

  private cardiacTimer: number | null = null;
  private tourActive = false;
  private tourTimer: number | null = null;
  private tourOnEnd: (() => void) | null = null;
  private tourEpoch = 0;
  private progressPulseTimer: number | null = null;
  private progressPulseLifecycleBound = false;
  private progressSessionEpoch = 0;
  private resizeObserver: ResizeObserver | null = null;

  private readonly onPointerDownBound = (e: PointerEvent) => this.onPointerDown(e);
  private readonly onPointerMoveBound = (e: PointerEvent) => this.onPointerMove(e);
  private readonly onPointerUpBound = (e: PointerEvent) => this.onPointerUp(e);
  private readonly onContextMenuBound = (e: Event) => e.preventDefault();
  private readonly onVisibilityBound = () => this.onVisibilityChange();
  private readonly onPageHideBound = () => this.teardownForBackground();
  private readonly onWindowBlurBound = () => this.onWindowBlur();
  private readonly onLayoutInvalidatedBound = () => this.invalidateLayoutRect();
  private readonly onProgressVisBound = () => { if (typeof document !== 'undefined' && document.visibilityState !== 'visible') this.stopProgressPulse(); };
  private readonly onProgressHideBound = () => this.stopProgressPulse();

  constructor(options: TactileSessionControllerOptions = {}) {
    this.callbacks = options.callbacks ?? {};
    this.deviceShortEdgeMm = useA11yStore.getState().deviceShortEdgeMm;
    this.hasExplicitDeviceMm =
      this.deviceShortEdgeMm !== TACTILE_CONSTANTS.DEFAULT_MOBILE_SHORT_EDGE_MM &&
      this.deviceShortEdgeMm !== TACTILE_CONSTANTS.DEFAULT_TABLET_SHORT_EDGE_MM;
    this.cachedPxPerMm = computePxPerMm(this.deviceShortEdgeMm);
    this.haptics = new HapticScheduler(options.haptics, (kind, intensity) => {
      this.lastHapticKind = kind;
      this.callbacks.onHapticEvent?.(kind, intensity);
    });
    this.gradium = new GradiumClient(
      () => this.audio.getContext(),
      () => this.audio.getMasterOutput(),
      {
        onSpeakingChange: (speaking) => { this.audio.setVoiceDucking(speaking); this.callbacks.onGradiumSpeakingChange?.(speaking); },
        onWord: (timing) => this.handleSpokenWordSync(timing),
      }
    );
  }

  invalidateLayoutRect(): void { this.svgRectDirty = true; }
  private isAudioSuppressed(): boolean { return this.muted || useVoiceStore.getState().muted; }
  private isSpeechSuppressed(): boolean { return this.externalVoiceActive || this.isAudioSuppressed(); }
  private isContactActive(): boolean { return this.activePointerId !== null || this.externalHoverActive; }

  private getSvgRect(): DOMRect | null {
    if (!this.svgEl) return null;
    if (!this.cachedSvgRect || this.svgRectDirty) {
      this.cachedSvgRect = this.svgEl.getBoundingClientRect();
      this.svgRectDirty = false;
      if (this.cachedSvgRect.width > 0) this.cachedSvgRectWidth = this.cachedSvgRect.width;
    }
    return this.cachedSvgRect;
  }

  private runWhenAudioReady(fn: () => void): void {
    if (this.disposed || this.isAudioSuppressed()) return;
    if (this.audio.getContext()?.state === 'running') { fn(); return; }
    void this.unlockAudio().then(() => { if (!this.disposed && !this.isAudioSuppressed()) fn(); }).catch(() => undefined);
  }

  private announceOrSpeak(text: string): void {
    if (this.externalVoiceActive) return;
    if (this.isAudioSuppressed()) announceToAT(text, 'normal', undefined, { channel: 'canvas', forceFallback: true, allowDuringGradiumSpeech: true });
    else void this.speakText(text, 'en', 'barge_in');
  }

  private clearTimeoutRef(id: number | null): null {
    if (id !== null && typeof window !== 'undefined') window.clearTimeout(id);
    return null;
  }

  private resetPointerState(opts: { clearLastSvgPoint?: boolean; resetHapticsTracking?: boolean } = {}): void {
    this.tier2Timer = this.clearTimeoutRef(this.tier2Timer);
    this.motionIdleTimer = this.clearTimeoutRef(this.motionIdleTimer);
    this.smoothVelocityPxPerSec = this.lastOuterAudioMs = 0;
    this.activeEdgeTier = this.activeEdgeContourId = this.lastBezelEdge = this.lastChartProgress = this.lastChartRulerIndex = this.lastChartMarkerId = null;
    this.pendingOuterEdgeHit = this.wasInsideDrawing = false;
    this.lastOuterAudioX = this.lastOuterAudioY = Number.NaN;
    if (opts.clearLastSvgPoint) this.lastSvgPoint = null;
    if (opts.resetHapticsTracking) this.haptics.resetPointerTracking();
  }

  private bindEvents(svgEl: SVGSVGElement | null, add: boolean): void {
    const svgBind = <K extends keyof SVGElementEventMap>(
      type: K, listener: (e: SVGElementEventMap[K]) => void, opts?: AddEventListenerOptions
    ): void => {
      if (!svgEl) return;
      if (add) svgEl.addEventListener(type, listener, opts);
      else svgEl.removeEventListener(type, listener);
    };
    svgBind('pointerdown', this.onPointerDownBound, { passive: false });
    svgBind('pointermove', this.onPointerMoveBound, { passive: false });
    svgBind('pointerup', this.onPointerUpBound);
    svgBind('pointercancel', this.onPointerUpBound);
    svgBind('pointerleave', this.onPointerUpBound);
    svgBind('contextmenu', this.onContextMenuBound);
    const op = add ? 'addEventListener' : 'removeEventListener';
    if (typeof document !== 'undefined') document[op]('visibilitychange', this.onVisibilityBound);
    if (typeof window !== 'undefined') {
      window[op]('pagehide', this.onPageHideBound);
      window[op]('blur', this.onWindowBlurBound);
      window[op]('resize', this.onLayoutInvalidatedBound, add ? { passive: true } : undefined);
      window[op]('scroll', this.onLayoutInvalidatedBound, add ? { passive: true, capture: true } : true);
      window.visualViewport?.[op]('resize', this.onLayoutInvalidatedBound, add ? { passive: true } : undefined);
      window.visualViewport?.[op]('scroll', this.onLayoutInvalidatedBound, add ? { passive: true } : undefined);
    }
  }

  playVoiceChime(kind: VoiceChimeKind): void { this.runWhenAudioReady(() => this.audio.playVoiceChime(kind)); }

  async unlockAudio(): Promise<void> {
    if (this.disposed) return;
    await this.audio.unlock();
    usePlateStore.getState().setAudioUnlocked(true);
  }

  attach(svgEl: SVGSVGElement, plate: TactilePlate): void {
    this.detach();
    if (this.disposed) return;
    this.svgEl = svgEl;
    this.plate = plate;
    this.multiTouchSuppressed = this.cardiacPulseExplicitlyActive = false;
    this.bpm = plate.livingAid.baseBpm ?? TACTILE_CONSTANTS.RESTING_BPM;

    const extracted = this.edgeIndex.build(svgEl, plate.viewBox, plate.livingAid.regions);
    let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
    const collect = (list: typeof extracted.outerContours): Set<Element> => {
      const set = new Set<Element>();
      for (const c of list) {
        if (c.element) set.add(c.element);
        minX = Math.min(minX, c.bbox.minX); minY = Math.min(minY, c.bbox.minY);
        maxX = Math.max(maxX, c.bbox.maxX); maxY = Math.max(maxY, c.bbox.maxY);
      }
      return set;
    };
    const [outerElements, innerElements, detailElements] = [
      collect(extracted.outerContours), collect(extracted.innerContours), collect(extracted.detailContours),
    ];
    const preserveStructured = plate.kind === 'map' || plate.kind === 'chart';
    simplifySvgForTactileDisplay(svgEl, {
      outerElements, innerElements, detailElements, discardedElements: new Set(extracted.discardedElements),
      preserveFills: preserveStructured, preserveText: preserveStructured, autoFrameViewBox: !plate.photoUrl, frameMarginRatio: 0.05,
      fallbackContourBBox: Number.isFinite(minX) && maxX > minX && maxY > minY ? { minX, minY, maxX, maxY } : null,
    });

    this.semanticizer.build(svgEl, plate);
    this.cachedSvgRect = svgEl.getBoundingClientRect();
    this.svgRectDirty = false;
    this.recalibratePxPerMm(this.cachedSvgRect.width > 0 ? this.cachedSvgRect.width : undefined);
    this.bindEvents(svgEl, true);
    if (typeof ResizeObserver === 'function') {
      this.resizeObserver = new ResizeObserver((entries) => {
        this.invalidateLayoutRect();
        for (const e of entries) if (e.target === svgEl) this.recalibratePxPerMm(e.contentRect?.width);
      });
      this.resizeObserver.observe(svgEl);
    }
    if (this.shouldRunCardiacPacemaker()) this.startCardiacPacemaker();
  }

  detach(): void {
    const hadContact = this.isContactActive();
    this.releaseActivePointerCapture();
    this.activePointerId = null;
    this.externalHoverActive = false;
    this.stopGuidedTour();
    this.stopCardiacPacemaker();
    this.resetPointerState();
    this.audio.silenceContinuous();
    this.haptics.stop();
    if (hadContact) this.emitInactivePointerFrame();

    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.bindEvents(this.svgEl, false);
    this.svgEl = this.plate = this.cachedSvgRect = this.lastSvgPoint = this.currentRegion = null;
    this.svgRectDirty = this.lastDetailVisible = true;
    this.multiTouchSuppressed = this.cardiacPulseExplicitlyActive = false;
    this.lastSpokenLabelRegionId = this.lastAnnouncedRegionId = this.isolatedRegionId = this.activeZoomViewBox = this.lastZoomCueKey = null;
    this.lastRegionAnnounceMs = this.lastHazardAudioMs = this.lastChartRulerTickMs = this.lastChartMarkerMs = this.lastZoomCueMs = -Infinity;
    this.cachedSvgRectWidth = 0;
    this.zoomFactor = this.lastAppliedLodZoom = TACTILE_ZOOM_MIN;
    this.semanticizer.clear();
    this.edgeIndex.clear();
  }

  setZoomState(zoomFactor: number, activeViewBox?: SvgViewBox): void {
    const clamped = clampTactileZoom(zoomFactor);
    const needsLod = !this.lastDetailVisible || Math.abs(Math.log2(clamped / this.lastAppliedLodZoom)) >= 0.14 || (clamped <= 1.001 && this.lastAppliedLodZoom > 1.001);
    const changed = Math.abs(clamped - this.zoomFactor) > 1e-4 || activeViewBox !== undefined;
    this.zoomFactor = clamped;
    this.activeZoomViewBox = activeViewBox && [activeViewBox.x, activeViewBox.y, activeViewBox.width, activeViewBox.height].every(Number.isFinite) && activeViewBox.width > 0 && activeViewBox.height > 0 ? { ...activeViewBox } : null;
    if (changed) this.invalidateLayoutRect();
    if (this.svgEl && needsLod) {
      this.lastDetailVisible = applyZoomLodToSvg(this.svgEl, clamped).detailVisible;
      this.lastAppliedLodZoom = clamped;
    }
  }

  pauseSingleFingerForMultiTouch(): void {
    this.multiTouchSuppressed = true;
    this.endActivePointerSession({ clearLastSvgPoint: true, onlyEmitIfContactWasActive: true });
  }
  resumeSingleFingerAfterMultiTouch(): void { this.multiTouchSuppressed = false; }

  announceZoomCue(zoomFactor: number, kind: 'zoom' | 'reset'): void {
    if (this.disposed) return;
    const clamped = clampTactileZoom(zoomFactor);
    const nowMs = performance.now();
    const spoken = kind === 'reset' ? 'Full plate' : Math.abs(clamped - Math.round(clamped)) < 0.08 ? `${String(Math.round(clamped))}x` : `${clamped.toFixed(1)}x`;
    const cueKey = `${kind}:${spoken}`;
    if (nowMs - this.lastZoomCueMs < (kind === 'reset' ? 140 : 240)) return;
    if (cueKey === this.lastZoomCueKey && nowMs - this.lastZoomCueMs < 450) return;
    this.lastZoomCueMs = nowMs;
    this.lastZoomCueKey = cueKey;
    this.haptics.fireEdgeTick(kind === 'reset' ? 0.62 : 0.48, kind === 'reset' ? 0.78 : 0.76, kind === 'reset' ? 16 : 12, nowMs, 'inner');
    if (!this.isAudioSuppressed() && this.audio.getContext()?.state === 'running') {
      this.audio.playSpatialBeaconPing(0, kind === 'reset' ? 0.85 : Math.max(0.1, 1 - (clamped - 1) / 7), kind === 'reset');
    }
    this.announceOrSpeak(spoken);
  }

  setIsolatedRegion(regionId: string | null): void {
    const nextId = regionId?.trim() ? regionId : null;
    if (this.isolatedRegionId === nextId) return;
    this.isolatedRegionId = nextId;
    (this.semanticizer as IsolatedCapableSemanticizer).setIsolatedRegion?.(nextId);
    this.currentRegion = this.lastSpokenLabelRegionId = null;
    this.resetPointerState({ resetHapticsTracking: true });
    this.audio.silenceContinuous();
  }

  setBpm(bpm: number): void {
    const clamped = Number.isFinite(bpm) ? Math.round(Math.min(220, Math.max(40, bpm))) : TACTILE_CONSTANTS.RESTING_BPM;
    if (this.bpm === clamped) return;
    this.bpm = clamped;
    this.cardiacPulseExplicitlyActive = clamped !== (this.plate?.livingAid.baseBpm ?? TACTILE_CONSTANTS.RESTING_BPM);
    usePlateStore.getState().setActiveBpm(clamped);
    if (this.shouldRunCardiacPacemaker()) this.startCardiacPacemaker();
    else this.stopCardiacPacemaker();
  }

  setTactileDepth(depth: TactileDepthLayer): void {
    if ((depth !== 'frame' && depth !== 'regions' && depth !== 'flow') || this.tactileDepth === depth) return;
    this.tactileDepth = depth;
    if (depth === 'frame') {
      this.tier2Timer = this.clearTimeoutRef(this.tier2Timer);
      this.audio.silenceSurfaceContinuous();
      this.stopCardiacPacemaker();
      return;
    }
    if (this.shouldRunCardiacPacemaker()) this.startCardiacPacemaker();
    else this.stopCardiacPacemaker();
  }

  setSpeechRate(rate: number): void { this.gradium.setSpeechRate(rate); }
  setVerbosity(v: SpeechVerbosity): void { if (v === 'concise' || v === 'detailed') this.verbosity = v; }
  setExternalVoiceActive(active: boolean): void {
    const next = Boolean(active);
    if (this.externalVoiceActive === next) return;
    this.externalVoiceActive = next;
    if (next) this.stopSpeech();
  }
  setMuted(v: boolean): void { this.muted = Boolean(v); this.audio.setMuted(this.muted); this.gradium.setMuted(this.muted); }
  setDeviceShortEdgeMm(mm: number): void {
    if (!Number.isFinite(mm) || mm < 40 || mm > 260) return;
    this.deviceShortEdgeMm = mm;
    this.hasExplicitDeviceMm = mm !== TACTILE_CONSTANTS.DEFAULT_MOBILE_SHORT_EDGE_MM && mm !== TACTILE_CONSTANTS.DEFAULT_TABLET_SHORT_EDGE_MM;
    this.cachedPxPerMm = computePxPerMm(mm);
  }

  async speakText(text: string, _locale: AppLocale, priority: 'barge_in' | 'queue' = 'barge_in'): Promise<void> {
    if (this.isSpeechSuppressed() || this.disposed) return;
    await this.unlockAudio();
    if (this.isSpeechSuppressed() || this.disposed) return;
    await this.gradium.speak(text, 'en', priority);
  }

  stopSpeech(): void { this.tier2Timer = this.clearTimeoutRef(this.tier2Timer); this.gradium.stopSpeech(); }

  async speakOverview(): Promise<void> {
    if (this.disposed || !this.plate) return;
    this.stopGuidedTour();
    const sorted = sortRegionsPerceptually(this.plate, this.plate.livingAid.regions, 'en');
    const title = this.plate.title.replace(/!+/g, '').replace(/\.+$/g, '').trim();
    const text = [title ? `${title}.` : '', `${String(sorted.length)} ${sorted.length === 1 ? 'region' : 'regions'}.`, ensureSentence(this.plate.livingAid.overviewSummary.replace(/!+/g, '.'))].filter(Boolean).join(' ');
    if (!this.isAudioSuppressed()) {
      await this.unlockAudio();
      if (this.disposed || this.isAudioSuppressed()) return;
      this.audio.playSpatialBeaconPing(0, 0.5, false);
    }
    this.announceOrSpeak(text);
  }

  async announceAroundMe(fromPoint?: SvgPoint): Promise<string> {
    if (this.disposed || !this.plate) return formatAroundMeCallout([], null, { x: 0, y: 0 }, { x: 0, y: 0, width: 800, height: 800 }, 'en');
    const vb = this.svgEl ? getActiveSvgViewBox(this.svgEl, this.plate.viewBox) : this.plate.viewBox;
    const active = this.currentRegion ?? (() => {
      const id = usePlateStore.getState().activeRegionId;
      return id ? (this.semanticizer.getRegionById(id) ?? this.plate.livingAid.regions.find((r) => r.id === id) ?? null) : null;
    })();
    const centroid = active && Number.isFinite(active.centroid.x) && Number.isFinite(active.centroid.y) ? active.centroid : null;
    const callout = formatAroundMeCallout(this.plate.livingAid.regions, active, fromPoint ?? this.lastSvgPoint ?? centroid ?? { x: vb.x + vb.width / 2, y: vb.y + vb.height / 2 }, vb, 'en');
    this.announceOrSpeak(callout);
    return callout;
  }

  stepPerceptualRegion(delta: -1 | 1 | 'first' | 'last'): SemanticRegion | null {
    if (this.disposed || !this.plate) return null;
    this.stopGuidedTour();
    const sorted = sortRegionsPerceptually(this.plate, this.plate.livingAid.regions, 'en');
    if (sorted.length === 0) return null;
    const currentId = this.currentRegion?.id ?? usePlateStore.getState().activeRegionId;
    const idx = currentId ? sorted.findIndex((r) => r.id === currentId) : -1;
    const nextIdx = delta === 'first' ? 0 : delta === 'last' ? sorted.length - 1 : delta === 1 ? (idx < 0 ? 0 : (idx + 1) % sorted.length) : (idx < 0 ? sorted.length - 1 : (idx - 1 + sorted.length) % sorted.length);
    const target = sorted[nextIdx];
    if (!target) return null;
    const vb = this.svgEl ? getActiveSvgViewBox(this.svgEl, this.plate.viewBox) : this.plate.viewBox;
    this.selectRegionProgrammatically(target);
    const { pan, yNorm } = this.computeRegionSpatialCoords(target, vb);
    this.runWhenAudioReady(() => this.audio.playSpatialBeaconPing(pan, yNorm, true));
    this.haptics.fireEdgeTick(0.62, 0.78, 12);
    this.announceOrSpeak(target.label.replace(/!+/g, '').replace(/\.+$/g, '').trim());
    return target;
  }

  startGuidedTour(onStep?: (region: SemanticRegion, index: number, total: number) => void, onEnd?: () => void): void {
    this.stopGuidedTour();
    const sorted = !this.disposed && this.plate ? sortRegionsPerceptually(this.plate, this.plate.livingAid.regions, 'en') : [];
    if (sorted.length === 0) { onEnd?.(); return; }
    const epoch = ++this.tourEpoch;
    this.tourActive = true;
    this.tourOnEnd = onEnd ?? null;
    const runStep = (index: number): void => {
      if (this.disposed || !this.tourActive || this.tourEpoch !== epoch || !this.plate) return;
      const region = sorted[index];
      if (!region) { this.stopGuidedTour(); return; }
      const vb = this.svgEl ? getActiveSvgViewBox(this.svgEl, this.plate.viewBox) : this.plate.viewBox;
      this.selectRegionProgrammatically(region);
      onStep?.(region, index, sorted.length);
      if (this.disposed || !this.tourActive || this.tourEpoch !== epoch) return;
      const { pan, yNorm } = this.computeRegionSpatialCoords(region, vb);
      this.runWhenAudioReady(() => this.audio.playSpatialBeaconPing(pan, yNorm, true));
      this.haptics.fireEdgeTick(0.48, 0.72, 10);
      const spoken = this.formatTourSpeech(region, vb);
      this.announceOrSpeak(spoken);
      if (typeof window === 'undefined') { this.stopGuidedTour(); return; }
      const delayMs = Math.min(GUIDED_TOUR_MAX_STEP_MS, Math.max(GUIDED_TOUR_MIN_STEP_MS, Math.round((600 + spoken.length * 42) / Math.max(0.8, this.gradium.getSpeechRate()))));
      this.tourTimer = window.setTimeout(() => {
        this.tourTimer = null;
        if (this.disposed || !this.tourActive || this.tourEpoch !== epoch) return;
        if (index + 1 < sorted.length) runStep(index + 1);
        else this.stopGuidedTour();
      }, delayMs);
    };
    runStep(0);
  }

  stopGuidedTour(): void {
    this.tourEpoch += 1;
    this.tourTimer = this.clearTimeoutRef(this.tourTimer);
    const [wasActive, onEnd] = [this.tourActive, this.tourOnEnd];
    this.tourActive = false;
    this.tourOnEnd = null;
    if (wasActive && onEnd) onEnd();
  }

  isGuidedTourActive(): boolean { return this.tourActive; }

  silenceAll(): void {
    this.lastTapMs = 0;
    this.stopGuidedTour();
    this.tier2Timer = this.clearTimeoutRef(this.tier2Timer);
    this.motionIdleTimer = this.clearTimeoutRef(this.motionIdleTimer);
    this.gradium.stopSpeech();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try { window.speechSynthesis.cancel(); } catch { /* ignore */ }
    }
    if (this.externalHoverActive) {
      this.externalHoverActive = false;
      this.endActivePointerSession({ clearLastSvgPoint: false });
    } else {
      this.audio.silenceContinuous();
      this.haptics.stop();
    }
    if (!this.disposed && !this.isAudioSuppressed()) this.audio.playSilenceAck();
  }

  startProgressPulse(_options?: { readonly speakStart?: boolean; readonly locale?: AppLocale }): void {
    if (this.disposed || typeof window === 'undefined') return;
    this.stopProgressPulse();
    const epoch = ++this.progressSessionEpoch;
    const isActive = () => !this.disposed && this.progressSessionEpoch === epoch && (typeof document === 'undefined' || document.visibilityState === 'visible');
    if (isActive()) this.haptics.fireEdgeTick(0.45, 0.65, 20);
    this.progressPulseTimer = window.setInterval(() => { if (isActive()) this.haptics.fireEdgeTick(0.38, 0.55, 18); }, PROGRESS_PULSE_INTERVAL_MS);
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.onProgressVisBound);
    window.addEventListener('pagehide', this.onProgressHideBound);
    this.progressPulseLifecycleBound = true;
  }

  stopProgressPulse(): void {
    this.progressSessionEpoch += 1;
    if (this.progressPulseTimer !== null && typeof window !== 'undefined') { window.clearInterval(this.progressPulseTimer); this.progressPulseTimer = null; }
    if (this.progressPulseLifecycleBound) {
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onProgressVisBound);
      if (typeof window !== 'undefined') window.removeEventListener('pagehide', this.onProgressHideBound);
      this.progressPulseLifecycleBound = false;
    }
  }

  handleExternalHoverPoint(phase: 'start' | 'move' | 'end', clientX: number, clientY: number): void {
    if (phase === 'end') {
      if (!this.externalHoverActive) return;
      this.externalHoverActive = false;
      if (this.activePointerId === null) this.endActivePointerSession({ clearLastSvgPoint: false });
      return;
    }
    if (this.multiTouchSuppressed || this.disposed || !this.svgEl || !this.plate || this.activePointerId !== null || !Number.isFinite(clientX) || !Number.isFinite(clientY)) return;
    if (phase === 'start' || !this.externalHoverActive) { this.externalHoverActive = true; this.startContact(clientX, clientY, phase === 'start'); return; }
    this.processPointerSample(clientX, clientY, performance.now(), false);
  }

  dispose(): void {
    this.disposed = true;
    this.stopGuidedTour(); this.stopProgressPulse(); this.detach();
    this.gradium.dispose(); this.audio.dispose();
  }

  private resolveActiveViewBox(): SvgViewBox {
    if (this.activeZoomViewBox) return this.activeZoomViewBox;
    if (this.svgEl && this.plate) return getActiveSvgViewBox(this.svgEl, this.plate.viewBox);
    return this.plate?.viewBox ?? { x: 0, y: 0, width: 800, height: 800 };
  }

  private selectRegionProgrammatically(region: SemanticRegion): void {
    this.currentRegion = region;
    if (Number.isFinite(region.centroid.x) && Number.isFinite(region.centroid.y)) this.lastSvgPoint = { x: region.centroid.x, y: region.centroid.y };
    this.tier2Timer = this.clearTimeoutRef(this.tier2Timer);
    usePlateStore.getState().setActiveRegion(region.id);
    usePlateStore.getState().setHighlightedRegions([region.id]);
    this.callbacks.onRegionChange?.(region);
  }

  private computeRegionSpatialCoords(region: SemanticRegion, vb: SvgViewBox): { pan: number; yNorm: number } {
    const [w, h, x0, y0] = [Math.max(1, Number.isFinite(vb.width) ? vb.width : 800), Math.max(1, Number.isFinite(vb.height) ? vb.height : 800), Number.isFinite(vb.x) ? vb.x : 0, Number.isFinite(vb.y) ? vb.y : 0];
    const [cx, cy] = [Number.isFinite(region.centroid.x) ? region.centroid.x : x0 + w / 2, Number.isFinite(region.centroid.y) ? region.centroid.y : y0 + h / 2];
    return { pan: (clamp01((cx - x0) / w) - 0.5) * 1.7, yNorm: clamp01((cy - y0) / h) };
  }

  private formatTourSpeech(region: SemanticRegion, vb: SvgViewBox): string {
    let bearing = localizeClockBearing(region.clockBearing, 'en') ?? 'center';
    if (Number.isFinite(region.centroid.x) && Number.isFinite(region.centroid.y)) {
      const b = computeClockBearing({ x: vb.x + vb.width / 2, y: vb.y + vb.height / 2 }, region.centroid, vb);
      bearing = b.distanceNorm < 0.06 ? 'center' : b.labelEn;
    }
    if (this.verbosity === 'detailed') return formatRegionSpokenText(region.label, region.description, 'en', bearing);
    const prefix = formatRegionSpokenText(region.label, '', 'en');
    const norm = formatRegionSpokenText(region.label, region.description, 'en');
    let body = prefix && norm.startsWith(prefix) ? norm.slice(prefix.length).trimStart() : norm;
    const dot = body.indexOf('.');
    if (dot > 0 && dot < body.length - 1) body = body.slice(0, dot + 1).trim();
    return formatRegionSpokenText(region.label, body, 'en', bearing);
  }

  private shouldRunCardiacPacemaker(): boolean {
    return !this.disposed && this.plate?.livingAid.mode === 'cardiac' && (this.tactileDepth === 'flow' || (this.tactileDepth === 'regions' && this.cardiacPulseExplicitlyActive));
  }

  private recalibratePxPerMm(observedWidth?: number): void {
    if (!this.hasExplicitDeviceMm && typeof window !== 'undefined') {
      this.deviceShortEdgeMm = Math.min(window.innerWidth, window.innerHeight) >= 720
        ? TACTILE_CONSTANTS.DEFAULT_TABLET_SHORT_EDGE_MM : TACTILE_CONSTANTS.DEFAULT_MOBILE_SHORT_EDGE_MM;
    }
    this.cachedPxPerMm = computePxPerMm(this.deviceShortEdgeMm);
    const w = observedWidth ?? this.svgEl?.getBoundingClientRect().width;
    if (typeof w === 'number' && Number.isFinite(w) && w > 0) this.cachedSvgRectWidth = w;
  }

  private releaseActivePointerCapture(): void {
    if (this.activePointerId === null || !this.svgEl) return;
    try { if (this.svgEl.hasPointerCapture(this.activePointerId)) this.svgEl.releasePointerCapture(this.activePointerId); } catch { /* ignore */ }
  }

  private emitInactivePointerFrame(): void {
    if (this.disposed || !this.lastSvgPoint || !this.svgEl || !this.plate) return;
    const vb = this.resolveActiveViewBox();
    this.callbacks.onPointerFrame?.({
      xNorm: clamp01((this.lastSvgPoint.x - vb.x) / Math.max(1, vb.width)),
      yNorm: clamp01((this.lastSvgPoint.y - vb.y) / Math.max(1, vb.height)),
      svgX: this.lastSvgPoint.x, svgY: this.lastSvgPoint.y,
      velocityPxPerSec: 0, active: false, regionId: this.currentRegion?.id, hapticKind: 'none', nearEdge: false, edgeTier: null,
    });
  }

  private onWindowBlur(): void {
    const hadContact = this.isContactActive();
    this.releaseActivePointerCapture();
    this.activePointerId = null; this.externalHoverActive = this.multiTouchSuppressed = false;
    if (hadContact) { this.endActivePointerSession({ clearLastSvgPoint: false }); return; }
    this.tier2Timer = this.clearTimeoutRef(this.tier2Timer);
    this.motionIdleTimer = this.clearTimeoutRef(this.motionIdleTimer);
    this.audio.silenceContinuous(); this.haptics.stop();
  }

  private onVisibilityChange(): void {
    if (typeof document !== 'undefined' && document.hidden) this.teardownForBackground();
    else if (this.shouldRunCardiacPacemaker()) this.startCardiacPacemaker();
  }

  private teardownForBackground(): void {
    const hadContact = this.isContactActive();
    this.releaseActivePointerCapture();
    this.stopGuidedTour(); this.stopProgressPulse(); this.stopCardiacPacemaker();
    this.activePointerId = null; this.externalHoverActive = this.multiTouchSuppressed = false;
    this.resetPointerState();
    this.audio.suspendForBackground(); this.gradium.stopSpeech(); this.haptics.stop();
    if (hadContact) this.emitInactivePointerFrame();
  }

  private armMotionIdleTimer(): void {
    this.motionIdleTimer = this.clearTimeoutRef(this.motionIdleTimer);
    if (typeof window === 'undefined') return;
    this.motionIdleTimer = window.setTimeout(() => {
      this.motionIdleTimer = null;
      if (this.disposed || !this.isContactActive()) return;
      this.smoothVelocityPxPerSec = 0;
      this.haptics.resetOuterRidgeTracking(); this.haptics.resetRidgeStitch();
      this.lastOuterAudioX = this.lastOuterAudioY = Number.NaN;
      if (!this.muted) {
        if (this.plate?.livingAid.mode === 'chart') this.audio.silenceSurfaceContinuous();
        else this.audio.silenceContinuous();
        if (this.tactileDepth !== 'frame' && this.currentRegion && !this.externalVoiceActive) this.scheduleRegionDwellSpeech(this.currentRegion, 0);
      }
    }, RIDGE_IDLE_SILENCE_MS);
  }

  private startCardiacPacemaker(): void {
    this.stopCardiacPacemaker();
    this.cardiacTimer = window.setInterval(() => {
      if (!this.shouldRunCardiacPacemaker() || !this.isContactActive()) return;
      if (!this.muted) this.audio.playHeartbeat(this.bpm, 0.68);
      this.haptics.fireHeartbeat(this.bpm, 0.72);
    }, Math.max(280, Math.round(60_000 / this.bpm)));
  }

  private stopCardiacPacemaker(): void {
    if (this.cardiacTimer !== null) { window.clearInterval(this.cardiacTimer); this.cardiacTimer = null; }
  }

  private handleSpokenWordSync(timing: WordTiming): void {
    const clean = timing.word.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!this.plate || clean.length < 3) return;
    const match = this.plate.livingAid.regions.find((r) => r.label.toLowerCase().includes(clean));
    if (match) usePlateStore.getState().setHighlightedRegions([match.id]);
  }

  private startContact(clientX: number, clientY: number, allowDoubleTap: boolean): void {
    if (!this.svgEl || !this.plate || this.disposed) return;
    this.stopGuidedTour();
    this.resetPointerState({ clearLastSvgPoint: true, resetHapticsTracking: true });
    void this.unlockAudio().catch(() => undefined);
    const now = performance.now();
    this.lastClientX = clientX; this.lastClientY = clientY; this.lastSampleMs = now;
    let isDoubleTap = false;
    if (allowDoubleTap) {
      isDoubleTap = now - this.lastTapMs <= DOUBLE_TAP_WINDOW_MS && Math.hypot(clientX - this.lastTapX, clientY - this.lastTapY) <= DOUBLE_TAP_MAX_DIST_PX;
      this.lastTapMs = now; this.lastTapX = clientX; this.lastTapY = clientY;
    }
    this.cachedSvgRect = this.svgEl.getBoundingClientRect();
    this.svgRectDirty = false;
    if (this.cachedSvgRect.width > 0) this.cachedSvgRectWidth = this.cachedSvgRect.width;
    this.processPointerSample(clientX, clientY, now, isDoubleTap);
  }

  private endActivePointerSession(opts: { clearLastSvgPoint: boolean; onlyEmitIfContactWasActive?: boolean }): void {
    const [hadContact, hadSvgPt] = [this.isContactActive(), this.lastSvgPoint !== null];
    this.releaseActivePointerCapture();
    this.activePointerId = null; this.externalHoverActive = false;
    this.resetPointerState();
    this.audio.silenceContinuous(); this.haptics.stop();
    if (hadSvgPt && (!opts.onlyEmitIfContactWasActive || hadContact)) this.emitInactivePointerFrame();
    if (opts.clearLastSvgPoint) this.lastSvgPoint = null;
  }

  private onPointerDown(e: PointerEvent): void {
    if (this.multiTouchSuppressed || !this.svgEl || !this.plate || this.disposed || !Number.isFinite(e.clientX) || !Number.isFinite(e.clientY)) return;
    this.stopGuidedTour();
    if (this.activePointerId !== null && this.activePointerId !== e.pointerId) return;
    if (this.externalHoverActive) { this.externalHoverActive = false; this.lastTapMs = 0; this.endActivePointerSession({ clearLastSvgPoint: false }); }
    e.preventDefault();
    this.activePointerId = e.pointerId;
    try { this.svgEl.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    this.startContact(e.clientX, e.clientY, true);
  }

  private onPointerMove(e: PointerEvent): void {
    if (this.activePointerId !== e.pointerId || !this.svgEl || !this.plate || this.disposed || !Number.isFinite(e.clientX) || !Number.isFinite(e.clientY)) return;
    e.preventDefault();
    this.processPointerSample(e.clientX, e.clientY, performance.now(), false);
  }

  private onPointerUp(e: PointerEvent): void {
    if (this.activePointerId === e.pointerId) this.endActivePointerSession({ clearLastSvgPoint: false });
  }

  private processPointerSample(clientX: number, clientY: number, nowMs: number, triggerDoubleTapDetail: boolean): void {
    if (!this.svgEl || !this.plate) return;
    const dtSec = Math.max(0.004, (nowMs - this.lastSampleMs) / 1000);
    const distPx = Math.hypot(clientX - this.lastClientX, clientY - this.lastClientY);
    this.smoothVelocityPxPerSec = this.smoothVelocityPxPerSec * 0.65 + (distPx / dtSec) * 0.35;
    this.lastClientX = clientX; this.lastClientY = clientY; this.lastSampleMs = nowMs;
    this.armMotionIdleTimer();

    const [isFrameDepth, isFlowDepth, isChartMode] = [this.tactileDepth === 'frame', this.tactileDepth === 'flow', this.plate.livingAid.mode === 'chart'];
    const rect = this.getSvgRect();
    if (!rect) return;
    const bezelEdge = detectBezelEdge(clientX, clientY, rect);
    if (bezelEdge && bezelEdge !== this.lastBezelEdge) {
      this.lastBezelEdge = bezelEdge;
      if (!this.muted) this.audio.playFrameBump(bezelEdge);
      this.haptics.fireEdgeTick(0.65, 0.5, 22, nowMs);
      this.callbacks.onFrameBump?.(bezelEdge);
    } else if (!bezelEdge) this.lastBezelEdge = null;

    const svgPt = clientPointToSvgPoint(this.svgEl, clientX, clientY);
    if (!svgPt) return;
    const vb = this.resolveActiveViewBox();
    const xNorm = clamp01((svgPt.x - vb.x) / Math.max(1, vb.width));
    const yNorm = clamp01((svgPt.y - vb.y) / Math.max(1, vb.height));
    const pan = (xNorm - 0.5) * 1.7;
    const effW = Math.max(1, rect.width || this.cachedSvgRectWidth);
    const effH = rect.height > 0 ? rect.height : Math.max(1, effW * (vb.height / Math.max(1, vb.width)));
    const { edgeRailSvg, outerCorridorSvg, innerCorridorSvg, detailCorridorSvg, includeDetailContours, useVectorPrecision } =
      computeZoomAdaptiveCorridors(vb, effW, effH, this.cachedPxPerMm, this.zoomFactor);

    const prevSvgPt = this.lastSvgPoint;
    const isIsolated = this.isolatedRegionId !== null;
    const edgeHit = isIsolated ? null : this.edgeIndex.hitTest(svgPt, outerCorridorSvg, innerCorridorSvg, prevSvgPt, includeDetailContours ? { includeDetailContours: true, detailCorridorSvg } : undefined);
    const hit: RaisedInkHit = this.semanticizer.hitTest(svgPt, edgeRailSvg, prevSvgPt);
    this.lastSvgPoint = svgPt;
    this.lastHapticKind = 'none';

    const hasFieldData = typeof hit.ridgeZone === 'string';
    const insideDrawing = hit.insideDrawing ?? Boolean(hit.region);
    const fieldRidgeZone: RidgeZone = hit.ridgeZone ?? (hit.onEdge ? 'ridge' : 'none');
    const fieldProx = typeof hit.ridgeProximity === 'number' && Number.isFinite(hit.ridgeProximity) ? clamp01(hit.ridgeProximity) : (fieldRidgeZone === 'ridge' ? 1 : 0);
    const fieldMajor = hit.isMajorWall ?? hit.onOuterEdge;
    const velocity = this.smoothVelocityPxPerSec;
    const velNorm = Math.min(1, velocity / 360);
    const isMoving = velocity >= TACTILE_CONSTANTS.MOTION_ACTIVE_MIN_PX_PER_SEC && distPx >= 0.75;

    const hasIndexed = !isIsolated && edgeHit !== null && this.edgeIndex.hasContours();
    const vectorZoom = hasIndexed && useVectorPrecision;
    const fieldOuter = !vectorZoom && !isFrameDepth && fieldRidgeZone === 'ridge' && fieldMajor;
    const fieldInner = !vectorZoom && !isFrameDepth && fieldRidgeZone === 'ridge' && !fieldMajor;
    const onOuter = isIsolated ? (isFrameDepth ? hit.onOuterEdge : fieldOuter) : (hasIndexed ? edgeHit.onOuterEdge : hit.onOuterEdge) || fieldOuter;
    const crossedOuter = hasIndexed ? edgeHit.crossedOuter : false;
    const onInner = isFrameDepth ? false : isIsolated ? fieldInner : (hasIndexed ? edgeHit.onInnerEdge : false) || fieldInner;
    const crossedInner = !isFrameDepth && hasIndexed ? edgeHit.crossedInner : false;
    const tier: TactileEdgeTier | null = onOuter || crossedOuter ? 'outer' : onInner || crossedInner ? 'inner' : null;
    const contourId = hasIndexed ? edgeHit.contourId : null;

    let resolvedRegion: SemanticRegion | null = hit.region;
    if (!isIsolated && edgeHit && tier !== null) {
      const edgeReg = edgeHit.regionId ? this.semanticizer.getRegionById(edgeHit.regionId) : null;
      if (edgeReg && (!resolvedRegion || (resolvedRegion.role === 'contour' && edgeReg.role !== 'contour'))) resolvedRegion = edgeReg;
      else if (!resolvedRegion) resolvedRegion = this.semanticizer.findNearestRegionAtPoint(svgPt);
    }

    const activeInnerCorridor = edgeHit?.isDetailContour ? detailCorridorSvg : innerCorridorSvg;
    const blendProx = (p: number) => (!vectorZoom && hasFieldData ? Math.max(p, fieldProx) : p);
    let centerProx = vectorZoom ? 0 : fieldProx;
    if (onOuter) centerProx = hasIndexed && edgeHit.onOuterEdge ? blendProx(indexedProximity(edgeHit.outerDistanceSvg, outerCorridorSvg)) : hasFieldData ? centerProx : 1;
    else if (onInner) centerProx = hasIndexed && edgeHit.onInnerEdge ? blendProx(indexedProximity(edgeHit.innerDistanceSvg, activeInnerCorridor)) : hasFieldData ? centerProx : 0.85;
    else if (crossedInner) centerProx = blendProx(hasIndexed ? indexedProximity(edgeHit.innerDistanceSvg, activeInnerCorridor) : 0);
    const traceProx = (vecFloor: number, fldFloor: number, fb: number): number =>
      vectorZoom ? Math.max(vecFloor, centerProx) : hasFieldData ? Math.max(fldFloor, fieldProx) : fb;

    if (isChartMode) {
      this.processChartRulerTicks(svgPt.x, xNorm, pan, nowMs);
      if (isFlowDepth && this.plate.livingAid.comparisonMarkers.length > 0) this.processChartComparisonMarkers(xNorm, pan, nowMs);
    }

    // Center-weighted 2-tier raised-wire haptics & Y-pitched trace (open space remains silent)
    if (onOuter || crossedOuter) {
      if (this.activeEdgeTier !== 'outer') {
        if (!this.muted) this.audio.playOuterEdgeContact(1.0, pan);
        this.pendingOuterEdgeHit = onOuter && !this.haptics.fireOuterEdgeHit(nowMs);
        this.haptics.resetOuterRidgeTracking(clientX, clientY);
        this.haptics.resetRidgeStitch(clientX, clientY);
        this.lastOuterAudioX = clientX; this.lastOuterAudioY = clientY; this.lastOuterAudioMs = nowMs;
      } else if (onOuter && this.pendingOuterEdgeHit) {
        if (this.haptics.fireOuterEdgeHit(nowMs)) {
          this.pendingOuterEdgeHit = false;
          this.haptics.resetOuterRidgeTracking(clientX, clientY);
          this.haptics.resetRidgeStitch(clientX, clientY);
        }
      } else if (onOuter && isMoving) {
        const fired = this.haptics.fireOuterRidgePulse(clientX, clientY, this.cachedPxPerMm, nowMs, centerProx);
        if (fired) this.haptics.resetRidgeStitch(clientX, clientY);
        const spacingPx = Math.max(OUTER_RIDGE_MIN_SPACING_PX, OUTER_RIDGE_AUDIO_SPACING_MM * this.cachedPxPerMm);
        const audioDist = Number.isFinite(this.lastOuterAudioX) && Number.isFinite(this.lastOuterAudioY) ? Math.hypot(clientX - this.lastOuterAudioX, clientY - this.lastOuterAudioY) : spacingPx;
        if (!this.muted && (fired || (audioDist >= spacingPx && nowMs - this.lastOuterAudioMs >= OUTER_RIDGE_AUDIO_MIN_INTERVAL_MS))) {
          this.lastOuterAudioX = clientX; this.lastOuterAudioY = clientY; this.lastOuterAudioMs = nowMs;
          this.audio.playOuterRidgePulse(velNorm, pan);
        }
      }
      if (!this.muted) this.audio.updateRidgeTrace(traceProx(0.35, 0.65, 0.9), yNorm, pan, isMoving ? velNorm : 0.28, true, true);
      if (!onOuter) this.pendingOuterEdgeHit = false;
      this.activeEdgeTier = onOuter ? 'outer' : null;
      this.activeEdgeContourId = onOuter ? contourId : null;
    } else if (onInner || crossedInner) {
      this.pendingOuterEdgeHit = false;
      if (this.activeEdgeTier !== 'inner' || (contourId !== null && contourId !== this.activeEdgeContourId)) {
        if (!this.muted) this.audio.playInnerEdgeTap(0.3, pan);
        this.haptics.fireInnerEdgeTick(nowMs, centerProx);
        this.haptics.resetRidgeStitch(clientX, clientY);
      } else if (onInner && isMoving) {
        this.haptics.fireRidgeStitch(clientX, clientY, false, nowMs, centerProx, this.cachedPxPerMm);
      }
      if (!this.muted) this.audio.updateRidgeTrace(traceProx(0.3, 0.55, 0.8), yNorm, pan, isMoving ? velNorm : 0.28, false, true);
      this.haptics.resetOuterRidgeTracking();
      this.lastOuterAudioX = this.lastOuterAudioY = Number.NaN;
      this.activeEdgeTier = onInner ? 'inner' : null;
      this.activeEdgeContourId = onInner ? contourId : null;
    } else if (!vectorZoom && hasFieldData && fieldRidgeZone === 'shoulder' && (!isFrameDepth || fieldMajor)) {
      this.pendingOuterEdgeHit = false; this.activeEdgeTier = this.activeEdgeContourId = null;
      this.haptics.resetOuterRidgeTracking();
      if (isMoving && fieldProx >= 0.08) this.haptics.fireRidgeStitch(clientX, clientY, fieldMajor, nowMs, fieldProx, this.cachedPxPerMm);
      else if (fieldProx < 0.08) this.haptics.resetRidgeStitch();
      this.lastOuterAudioX = this.lastOuterAudioY = Number.NaN;
      if (!this.muted) this.audio.updateRidgeTrace(fieldProx, yNorm, pan, isMoving ? velNorm : 0.28, fieldMajor, true);
    } else {
      this.pendingOuterEdgeHit = false; this.activeEdgeTier = this.activeEdgeContourId = null;
      this.haptics.resetOuterRidgeTracking(); this.haptics.resetRidgeStitch();
      this.lastOuterAudioX = this.lastOuterAudioY = Number.NaN;
      this.audio.silenceSurfaceContinuous();
    }

    if (isFrameDepth) {
      if (!isChartMode) this.audio.updateChartPitch(0, pan, false);
      this.wasInsideDrawing = false;
      if (this.currentRegion !== null) {
        this.currentRegion = null; this.tier2Timer = this.clearTimeoutRef(this.tier2Timer);
        usePlateStore.getState().setActiveRegion(null); this.callbacks.onRegionChange?.(null);
      }
    } else {
      if (insideDrawing !== this.wasInsideDrawing) {
        if (!this.muted) this.audio.playStepTransition(insideDrawing ? 'enter' : 'exit', pan);
        this.haptics.fireEdgeTick(0.32, 0.65, 9, nowMs, 'inner');
      }
      this.wasInsideDrawing = insideDrawing;
      for (const str of hit.crossedStrings) {
        if (!this.muted) this.audio.pluckString(str.noteHz, Math.max(0.4, velNorm), pan);
        this.haptics.fireEdgeTick(0.88, 0.94, 12, nowMs, 'outer');
      }
      if (isChartMode && this.plate.livingAid.chartLut.length > 0) {
        const lutY = sampleChartLutY(this.plate.livingAid.chartLut, svgPt.x);
        if (lutY !== null && !this.muted) this.audio.updateChartPitch(1 - clamp01((lutY - vb.y) / Math.max(1, vb.height)), pan, true);
        else if (lutY === null) this.audio.updateChartPitch(0, pan, false);
      } else this.audio.updateChartPitch(0, pan, false);

      if (hit.nearHazard) {
        const sev = resolvedRegion?.hazardLevel === 'caution' ? 'caution' : 'hot';
        if (!this.muted && nowMs - this.lastHazardAudioMs >= TACTILE_CONSTANTS.TEXTURE_REPEAT_COOLDOWN_MS) {
          this.lastHazardAudioMs = nowMs; this.audio.playHazardCue(sev, pan);
        }
        this.haptics.fireHazardPulse(sev, 0.94, nowMs);
      }

      const [prevId, nextId] = [this.currentRegion?.id ?? null, resolvedRegion?.id ?? null];
      if (prevId !== nextId) {
        this.currentRegion = resolvedRegion;
        this.tier2Timer = this.clearTimeoutRef(this.tier2Timer);
        this.lastSpokenLabelRegionId = null;
        usePlateStore.getState().setActiveRegion(nextId);
        this.callbacks.onRegionChange?.(resolvedRegion);
        if (prevId !== null && nextId !== null) this.gradium.stopSpeech();
      }
      if (triggerDoubleTapDetail && resolvedRegion && !this.isSpeechSuppressed()) {
        this.tier2Timer = this.clearTimeoutRef(this.tier2Timer);
        this.lastSpokenLabelRegionId = this.lastAnnouncedRegionId = resolvedRegion.id;
        this.lastRegionAnnounceMs = nowMs;
        this.callbacks.onRegionSpeak?.(resolvedRegion, 'detail');
        void this.gradium.speak(formatRegionSpokenText(resolvedRegion.label, resolvedRegion.description, 'en'), 'en', 'barge_in');
      } else if (resolvedRegion && !this.isSpeechSuppressed()) {
        if (velocity > FAST_SWEEP_SILENCE_VELOCITY_PX_PER_SEC) this.tier2Timer = this.clearTimeoutRef(this.tier2Timer);
        else if (velocity <= PROMPT_LABEL_MAX_VELOCITY_PX_PER_SEC) this.scheduleRegionDwellSpeech(resolvedRegion, velocity);
      }
    }

    this.callbacks.onPointerFrame?.({
      xNorm, yNorm, svgX: svgPt.x, svgY: svgPt.y, velocityPxPerSec: Math.round(velocity), active: true,
      regionId: isFrameDepth ? undefined : resolvedRegion?.id, hapticKind: this.lastHapticKind,
      nearEdge: tier !== null || bezelEdge !== null, edgeTier: tier,
    });
  }

  private processChartRulerTicks(svgX: number, xNorm: number, pan: number, nowMs: number): void {
    if (!this.plate) return;
    const lut = this.plate.livingAid.chartLut;
    let progress = xNorm;
    if (lut.length >= 2 && lut[0] && lut[lut.length - 1] && lut[lut.length - 1]!.x > lut[0].x) {
      progress = clamp01((svgX - lut[0].x) / (lut[lut.length - 1]!.x - lut[0].x));
    }
    const prev = this.lastChartProgress;
    this.lastChartProgress = progress;
    let triggered: number | null = null;
    let kind: 'quarter' | 'origin' | 'peak' | null = null;
    if (progress <= 0.04 && (prev === null || prev > 0.04)) { triggered = 0; kind = 'origin'; }
    else if (progress >= 0.96 && (prev === null || prev < 0.96)) { triggered = 4; kind = 'peak'; }
    else if (prev !== null) {
      for (let i = 0; i < CHART_RULER_QUARTER_MARKS.length; i += 1) {
        const m = CHART_RULER_QUARTER_MARKS[i]!;
        if ((prev < m && progress >= m) || (prev > m && progress <= m)) { triggered = i + 1; kind = 'quarter'; break; }
      }
    }
    if (triggered === null || kind === null || triggered === this.lastChartRulerIndex || nowMs - this.lastChartRulerTickMs < CHART_RULER_LOCKOUT_MS) {
      if (this.lastChartRulerIndex !== null && Math.abs(progress - this.lastChartRulerIndex * 0.25) > 0.05) this.lastChartRulerIndex = null;
      return;
    }
    this.lastChartRulerIndex = triggered; this.lastChartRulerTickMs = nowMs;
    if (!this.muted) this.audio.playChartRulerTick(kind, pan);
    this.haptics.fireEdgeTick(kind === 'quarter' ? 0.42 : 0.62, kind === 'peak' ? 0.9 : 0.7, 10, nowMs);
  }

  private processChartComparisonMarkers(xNorm: number, pan: number, nowMs: number): void {
    const matched = this.plate?.livingAid.comparisonMarkers.find((m) => Math.abs(xNorm - m.xNorm) <= 0.032)?.id ?? null;
    if (!matched) { this.lastChartMarkerId = null; return; }
    if (matched === this.lastChartMarkerId || nowMs - this.lastChartMarkerMs < CHART_MARKER_LOCKOUT_MS) return;
    this.lastChartMarkerId = matched; this.lastChartMarkerMs = nowMs;
    if (!this.muted) this.audio.playVerifyBeacon(pan);
    this.haptics.fireEdgeTick(0.56, 0.72, 12, nowMs);
  }

  private scheduleRegionDwellSpeech(region: SemanticRegion, velocity: number): void {
    if (this.isSpeechSuppressed()) return;
    const regionId = region.id;
    const isExplicit = this.plate?.livingAid.regions.some((r) => r.id === regionId) ?? false;
    if ((!isExplicit && regionId.startsWith('geom-')) || this.tier2Timer !== null || this.lastSpokenLabelRegionId === regionId || velocity > PROMPT_LABEL_MAX_VELOCITY_PX_PER_SEC) return;
    const delayMs = Math.max(PROMPT_LABEL_DWELL_MS, Math.ceil(Math.max(0, REGION_ANNOUNCE_COOLDOWN_MS - (performance.now() - this.lastRegionAnnounceMs))));
    this.tier2Timer = window.setTimeout(() => {
      this.tier2Timer = null;
      const nowMs = performance.now();
      if (
        this.disposed || this.isSpeechSuppressed() || this.tactileDepth === 'frame' || !this.isContactActive() ||
        this.currentRegion?.id !== regionId || this.smoothVelocityPxPerSec > PROMPT_LABEL_MAX_VELOCITY_PX_PER_SEC ||
        nowMs - this.lastRegionAnnounceMs < REGION_ANNOUNCE_COOLDOWN_MS ||
        (this.lastAnnouncedRegionId === regionId && nowMs - this.lastRegionAnnounceMs < SAME_REGION_REANNOUNCE_COOLDOWN_MS)
      ) return;
      this.lastSpokenLabelRegionId = this.lastAnnouncedRegionId = regionId;
      this.lastRegionAnnounceMs = nowMs;
      this.callbacks.onRegionSpeak?.(region, 'label');
      void this.gradium.speak(region.label, 'en', 'barge_in');
    }, delayMs);
  }
}
