import {
  TACTILE_CONSTANTS,
  sampleChartLutY,
  type AppLocale,
  type HapticTelemetryKind,
  type SemanticRegion,
  type SurfaceMaterial,
  type SvgPoint,
  type SvgViewBox,
  type TactilePlate,
} from '@fingertip/shared';
import { announceToAT } from '../platform/a11yAnnouncer';
import {
  useA11yStore,
  type SpeechVerbosity,
  type TactileDepthLayer,
} from '../state/a11yStore';
import { usePlateStore, type WonderTracePoint } from '../state/plateStore';
import { useVoiceStore } from '../state/voiceStore';
import { GradiumClient, type WordTiming } from './gradiumClient';
import { HapticScheduler } from './hapticScheduler';
import type { TactileEdgeTier, TactileHapticsPluginInterface } from './nativeHapticsTypes';
import {
  computeClockBearing,
  computePxPerMm,
  computeSonoiceSignal,
  detectBezelEdge,
  formatAroundMeCallout,
  formatCompassHint,
  formatRegionSpokenText,
  localizeClockBearing,
  type FrameEdge,
} from './orientationAids';
import {
  TACTILE_ZOOM_MIN,
  ZOOM_DETAIL_REVEAL_THRESHOLD,
  applyZoomLodToSvg,
  clampTactileZoom,
  simplifySvgForTactileDisplay,
} from './svgDomUtils';
import { TactileEdgeIndex } from './svgPath2dExtractor';
import {
  SvgSemanticizer,
  clientPointToSvgPoint,
  getActiveSvgViewBox,
  sortRegionsPerceptually,
  type SpatialHitResult,
} from './svgSemanticizer';
import { TactileAudioEngine, type VoiceChimeKind } from './tactileAudio';
import { VoiceCuePlayer, type VoiceCueId } from './voiceCues';

type RidgeZone = 'ridge' | 'shoulder' | 'none';

type RaisedInkHit = SpatialHitResult &
  Partial<{
    readonly insideDrawing: boolean;
    readonly inkDistanceSvg: number;
    readonly ridgeProximity: number;
    readonly ridgeZone: RidgeZone;
    readonly isMajorWall: boolean;
  }>;

type IsolatedCapableSemanticizer = SvgSemanticizer & {
  setIsolatedRegion?: (regionId: string | null) => void;
};

export interface TactileSpatialPin {
  readonly xNorm: number;
  readonly yNorm: number;
  readonly svgX: number;
  readonly svgY: number;
  readonly regionId?: string;
  readonly label?: string;
}

export interface TactilePointerTelemetry {
  readonly xNorm: number;
  readonly yNorm: number;
  readonly svgX: number;
  readonly svgY: number;
  readonly velocityPxPerSec: number;
  readonly active: boolean;
  readonly regionId?: string;
  readonly hapticKind: HapticTelemetryKind;
  readonly nearEdge: boolean;
  readonly edgeTier?: TactileEdgeTier | null;
}

export interface TactileSessionCallbacks {
  onPointerFrame?: (t: TactilePointerTelemetry) => void;
  onRegionChange?: (r: SemanticRegion | null) => void;
  onRegionSpeak?: (r: SemanticRegion, tier: 'label' | 'detail') => void;
  onHapticEvent?: (kind: HapticTelemetryKind, intensity: number) => void;
  onFrameBump?: (edge: 'left' | 'right' | 'top' | 'bottom') => void;
  onBottomDockHoverChange?: (over: boolean) => void;
}

export interface TactileSessionControllerOptions {
  haptics?: TactileHapticsPluginInterface;
  hapticsOnly?: boolean;
  callbacks?: TactileSessionCallbacks;
}

const MAX_INTERNAL_TRACE_POINTS = 600;
const TRACE_SAMPLE_INTERVAL_MS = 33;
const DOUBLE_TAP_WINDOW_MS = 320;
const DOUBLE_TAP_MAX_DIST_PX = 28;
const CHART_RULER_LOCKOUT_MS = 120;
const CHART_RULER_QUARTER_MARKS: readonly number[] = [0.25, 0.5, 0.75];
const CHART_MARKER_LOCKOUT_MS = 220;
const GUIDED_TOUR_MIN_STEP_MS = 2_200;
const GUIDED_TOUR_MAX_STEP_MS = 4_500;
const PROGRESS_PULSE_INTERVAL_MS = 4_500;

// 2-tier raised-wire tactile corridor & glide pulse tuning (silent glass + raised contours)
const OUTER_CORRIDOR_VB_FRACTION = 0.036; // 3.6% of SVG min dimension for thick important outer lines
const INNER_CORRIDOR_VB_FRACTION = 0.019; // 1.9% of SVG min dimension for crisp thin inner structural lines
const DETAIL_CORRIDOR_VB_FRACTION = 0.015; // Tighter 1.5% corridor for revealed fine vector details
const ZOOM_VECTOR_PRECISION_THRESHOLD = 2.0;
const ZOOM_MAX_OUTER_CORRIDOR_MM = 1.9;
const ZOOM_MAX_INNER_CORRIDOR_MM = 1.35;
const ZOOM_MAX_DETAIL_CORRIDOR_MM = 1.1;
const ZOOM_CUE_THROTTLE_MS = 240;
const ZOOM_CUE_SAME_KEY_COOLDOWN_MS = 450;
const ZOOM_CUE_RESET_THROTTLE_MS = 140;
const OUTER_RIDGE_AUDIO_SPACING_MM = 5.0;
const OUTER_RIDGE_MIN_SPACING_PX = 14;
const OUTER_RIDGE_AUDIO_MIN_INTERVAL_MS = 67; // <= 15 Hz matching haptic cap
const REGION_ANNOUNCE_COOLDOWN_MS = 320;
const SAME_REGION_REANNOUNCE_COOLDOWN_MS = 1_800;
const RIDGE_IDLE_SILENCE_MS = 120;
const PROMPT_LABEL_MAX_VELOCITY_PX_PER_SEC = 300;
const FAST_SWEEP_SILENCE_VELOCITY_PX_PER_SEC = 360;
const PROMPT_LABEL_DWELL_MS = 55;
const DETAIL_DWELL_MS = 650;
const DETAIL_TRACE_MAX_VELOCITY_PX_PER_SEC = 175;
const DOCK_EXIT_HYSTERESIS_PX = 8;
const BRAILLE_STATIONARY_DWELL_MS = 900;
const BRAILLE_STATIONARY_MAX_VELOCITY_PX_PER_SEC = 28;

export interface ZoomAdaptiveCorridors {
  readonly edgeRailSvg: number;
  readonly outerCorridorSvg: number;
  readonly innerCorridorSvg: number;
  readonly detailCorridorSvg: number;
  readonly includeDetailContours: boolean;
  readonly useVectorPrecision: boolean;
}

/**
 * Computes zoom-compensated tactile ridge corridors in SVG units so outer, inner, and detail
 * contours preserve constant physical millimeter sharpness across 1x–8x pinch zoom without
 * turning into wide vibration blobs on large screens or deep zoom levels.
 */
export function computeZoomAdaptiveCorridors(
  vb: SvgViewBox,
  rectWidthPx: number,
  rectHeightPx: number,
  pxPerMm: number,
  zoomFactor: number
): ZoomAdaptiveCorridors {
  const safeZoom = clampTactileZoom(zoomFactor);
  const safeVbW = Math.max(1, Number.isFinite(vb.width) ? vb.width : 1);
  const safeVbH = Math.max(1, Number.isFinite(vb.height) ? vb.height : 1);
  const safeRectW = Math.max(1, Number.isFinite(rectWidthPx) && rectWidthPx > 0 ? rectWidthPx : 1);
  const safeRectH =
    Number.isFinite(rectHeightPx) && rectHeightPx > 0
      ? rectHeightPx
      : Math.max(1, safeRectW * (safeVbH / safeVbW));
  const safePxPerMm = Number.isFinite(pxPerMm) && pxPerMm > 0 ? pxPerMm : 5.5;

  // Under preserveAspectRatio="xMidYMid meet", SVG units per CSS pixel follow the constraining axis.
  const svgUnitsPerPx = Math.max(safeVbW / safeRectW, safeVbH / safeRectH);
  const mmToSvg = safePxPerMm * svgUnitsPerPx;
  const edgeRailSvg = TACTILE_CONSTANTS.EDGE_RAIL_HALF_WIDTH_MM * mmToSvg;
  const minVbDim = Math.max(1, Math.min(safeVbW, safeVbH));

  let outerCorridorSvg = Math.max(edgeRailSvg, minVbDim * OUTER_CORRIDOR_VB_FRACTION);
  let innerCorridorSvg = Math.max(edgeRailSvg * 0.85, minVbDim * INNER_CORRIDOR_VB_FRACTION);
  let detailCorridorSvg = Math.max(edgeRailSvg * 0.65, minVbDim * DETAIL_CORRIDOR_VB_FRACTION);

  if (safeZoom > 1.05) {
    outerCorridorSvg = Math.min(
      Math.max(edgeRailSvg * 1.1, minVbDim * OUTER_CORRIDOR_VB_FRACTION),
      ZOOM_MAX_OUTER_CORRIDOR_MM * mmToSvg
    );
    innerCorridorSvg = Math.min(
      Math.max(edgeRailSvg * 0.8, minVbDim * INNER_CORRIDOR_VB_FRACTION),
      ZOOM_MAX_INNER_CORRIDOR_MM * mmToSvg
    );
    detailCorridorSvg = Math.min(
      Math.max(edgeRailSvg * 0.65, minVbDim * DETAIL_CORRIDOR_VB_FRACTION),
      ZOOM_MAX_DETAIL_CORRIDOR_MM * mmToSvg
    );
  }

  return {
    edgeRailSvg,
    outerCorridorSvg,
    innerCorridorSvg,
    detailCorridorSvg,
    includeDetailContours: safeZoom >= ZOOM_DETAIL_REVEAL_THRESHOLD,
    useVectorPrecision: safeZoom >= ZOOM_VECTOR_PRECISION_THRESHOLD,
  };
}

const MATERIAL_SPEECH_LABELS: Record<AppLocale, Record<SurfaceMaterial, string>> = {
  en: {
    smooth: 'smooth surface',
    paper: 'matte paper',
    metal: 'metallic surface',
    organic: 'soft organic tissue',
    water: 'fluid surface',
    wood: 'wood grain',
    stone: 'firm stone',
    hazard: 'hazard zone',
    string: 'tensioned string',
  },
  de: {
    smooth: 'glatte Fläche',
    paper: 'mattes Papier',
    metal: 'metallische Fläche',
    organic: 'weiches Gewebe',
    water: 'flüssige Fläche',
    wood: 'Holzstruktur',
    stone: 'fester Stein',
    hazard: 'Gefahrenzone',
    string: 'gespannte Saite',
  },
};

function ensureSentenceEnding(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return '';
  }
  const last = trimmed.at(-1);
  if (last === '.' || last === '?') {
    return trimmed;
  }
  return `${trimmed}.`;
}

/**
 * 120Hz imperative tactile session controller (ZERO React re-renders on hot path).
 * Coordinates zoom-proof SVG hit-testing, RBush spatial lookup, 3-tier velocity-gated
 * Gradium voice narration, <10ms AudioWorklet friction, Fourier timbre, Karplus-Strong
 * strings, chart LUT sonification, cardiac pacemaker, and <=15Hz native/web haptics.
 */
export class TactileSessionController {
  private readonly callbacks: TactileSessionCallbacks;
  private readonly semanticizer = new SvgSemanticizer();
  private readonly edgeIndex = new TactileEdgeIndex();
  private readonly audio = new TactileAudioEngine();
  private readonly haptics: HapticScheduler;
  private readonly gradium: GradiumClient;
  private readonly voiceCues: VoiceCuePlayer;

  private svgEl: SVGSVGElement | null = null;
  private plate: TactilePlate | null = null;
  private hapticsOnly: boolean;
  private muted = false;
  private bpm: number = TACTILE_CONSTANTS.RESTING_BPM;
  private deviceShortEdgeMm: number = TACTILE_CONSTANTS.DEFAULT_MOBILE_SHORT_EDGE_MM;
  private hasExplicitDeviceMm = false;
  private cachedPxPerMm: number = computePxPerMm(TACTILE_CONSTANTS.DEFAULT_MOBILE_SHORT_EDGE_MM);
  private cachedSvgRectWidth = 0;
  private tactileDepth: TactileDepthLayer = 'regions';
  private isolatedRegionId: string | null = null;
  private verbosity: SpeechVerbosity = 'concise';
  private cardiacPulseExplicitlyActive = false;
  private spatialPin: TactileSpatialPin | null = null;
  private disposed = false;
  private holdToAskSeq = 0;

  // Cached SVG & bottom dock layout rects invalidated by ResizeObserver / scroll / zoom (zero getBoundingClientRect on pointermove)
  private cachedSvgRect: DOMRect | null = null;
  private svgRectDirty = true;
  private bottomDockEl: HTMLElement | null = null;
  private cachedDockRect: DOMRect | null = null;
  private dockRectDirty = true;
  private overBottomDock = false;

  // Imperative 120Hz pinch-to-zoom & LOD state (zero React state updates on pinch/move)
  private zoomFactor = TACTILE_ZOOM_MIN;
  private activeZoomViewBox: SvgViewBox | null = null;
  private lastAppliedLodZoom = TACTILE_ZOOM_MIN;
  private lastDetailVisible = false;
  private lastZoomCueMs = Number.NEGATIVE_INFINITY;
  private lastZoomCueKey: string | null = null;

  // Imperative 120Hz pointer state (never triggers React state updates)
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
  private lastChartRulerTickMs = Number.NEGATIVE_INFINITY;
  private lastChartMarkerId: string | null = null;
  private lastChartMarkerMs = Number.NEGATIVE_INFINITY;

  // 3-tier anti-chatter dwell timers, motion idle decay & double-tap tracker
  private tier2Timer: number | null = null;
  private tier3Timer: number | null = null;
  private motionIdleTimer: number | null = null;
  private lastSpokenLabelRegionId: string | null = null;
  private lastSpokenDetailRegionId: string | null = null;
  private lastRegionAnnounceMs = Number.NEGATIVE_INFINITY;
  private lastAnnouncedRegionId: string | null = null;
  private lastHazardAudioMs = Number.NEGATIVE_INFINITY;
  private lastTapMs = 0;
  private lastTapX = 0;
  private lastTapY = 0;

  // Cardiac pacemaker, Sonoice compass, Guided Spatial Tour & Seeing AI progress pulse timers
  private cardiacTimer: number | null = null;
  private compassTargetId: string | null = null;
  private lastSonarMs = 0;
  private tourActive = false;
  private tourTimer: number | null = null;
  private tourOnEnd: (() => void) | null = null;
  private tourEpoch = 0;
  private progressPulseTimer: number | null = null;
  private progressPulseStep = 0;
  private progressPulseLifecycleBound = false;
  private progressVoiceTimers: number[] = [];
  private progressRepeatTimer: number | null = null;
  private progressStartToggle = false;
  private progressSessionEpoch = 0;

  // Imperative WonderLog (flushed to cold Zustand store only on pointerup / detach)
  private traceLog: WonderTracePoint[] = [];
  private traceStartMs = 0;
  private lastTracePushMs = 0;

  // Dynamic large-screen/foldable pxPerMm ResizeObserver
  private resizeObserver: ResizeObserver | null = null;

  // Bound DOM listeners for deterministic detach
  private readonly handlePointerDownBound: (e: PointerEvent) => void;
  private readonly handlePointerMoveBound: (e: PointerEvent) => void;
  private readonly handlePointerUpBound: (e: PointerEvent) => void;
  private readonly handleContextMenuBound: (e: Event) => void;
  private readonly handleVisibilityChangeBound: () => void;
  private readonly handlePageHideBound: () => void;
  private readonly handleWindowBlurBound: () => void;
  private readonly handleLayoutInvalidationBound: () => void;
  private readonly handleProgressPulseVisibilityBound: () => void;
  private readonly handleProgressPulsePageHideBound: () => void;

  constructor(options: TactileSessionControllerOptions = {}) {
    this.callbacks = options.callbacks ?? {};
    this.hapticsOnly = Boolean(options.hapticsOnly);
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
        onSpeakingChange: (speaking) => {
          this.audio.setVoiceDucking(speaking);
        },
        onWord: (timing) => {
          this.handleSpokenWordSync(timing);
        },
        onMicStateChange: (active) => {
          if (active) {
            this.audio.enterMicCaptureMode();
          } else {
            this.audio.exitMicCaptureMode();
          }
        },
      }
    );

    this.voiceCues = new VoiceCuePlayer(
      () => this.audio.getContext(),
      () => this.audio.getMasterOutput(),
      {
        onSpeakingChange: (speaking) => {
          this.audio.setVoiceDucking(speaking);
        },
      }
    );

    this.handlePointerDownBound = (e) => this.onPointerDown(e);
    this.handlePointerMoveBound = (e) => this.onPointerMove(e);
    this.handlePointerUpBound = (e) => this.onPointerUp(e);
    this.handleContextMenuBound = (e) => e.preventDefault();
    this.handleVisibilityChangeBound = () => this.onVisibilityChange();
    this.handlePageHideBound = () => this.teardownForBackground();
    this.handleWindowBlurBound = () => this.onWindowBlur();
    this.handleLayoutInvalidationBound = () => this.invalidateLayoutRect();
    this.handleProgressPulseVisibilityBound = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        this.stopProgressPulse();
      }
    };
    this.handleProgressPulsePageHideBound = () => {
      this.stopProgressPulse();
    };
  }

  invalidateLayoutRect(): void {
    this.svgRectDirty = true;
    this.dockRectDirty = true;
  }

  setBottomDockElement(el: HTMLElement | null): void {
    if (this.bottomDockEl === el) {
      return;
    }
    if (this.resizeObserver && this.bottomDockEl) {
      try {
        this.resizeObserver.unobserve(this.bottomDockEl);
      } catch {
        // Ignore unobserve failure.
      }
    }
    this.bottomDockEl = el;
    this.cachedDockRect = null;
    this.dockRectDirty = true;
    if (this.resizeObserver && el) {
      try {
        this.resizeObserver.observe(el);
      } catch {
        // Ignore observe failure.
      }
    }
    if (!el) {
      this.resetBottomDockHover();
    }
  }

  triggerTalkButtonPress(): void {
    if (this.disposed) {
      return;
    }
    this.haptics.fireDockPress();
  }

  playVoiceChime(kind: VoiceChimeKind): void {
    if (this.disposed || this.isSpeechSuppressed()) {
      return;
    }
    if (this.audio.getContext()?.state === 'running') {
      this.audio.playVoiceChime(kind);
      return;
    }
    void this.unlockAudio()
      .then(() => {
        if (!this.disposed && !this.isSpeechSuppressed()) {
          this.audio.playVoiceChime(kind);
        }
      })
      .catch(() => undefined);
  }

  private getDockRect(): DOMRect | null {
    if (!this.bottomDockEl) {
      return null;
    }
    if (!this.cachedDockRect || this.dockRectDirty) {
      const rect = this.bottomDockEl.getBoundingClientRect();
      this.cachedDockRect = rect.width > 0 && rect.height > 0 ? rect : null;
      this.dockRectDirty = false;
    }
    return this.cachedDockRect;
  }

  private resetBottomDockHover(): void {
    if (this.overBottomDock) {
      this.overBottomDock = false;
      this.callbacks.onBottomDockHoverChange?.(false);
    }
    this.haptics.resetDockGlideTracking();
  }

  private getSvgRect(): DOMRect | null {
    if (!this.svgEl) {
      return null;
    }
    if (!this.cachedSvgRect || this.svgRectDirty) {
      this.cachedSvgRect = this.svgEl.getBoundingClientRect();
      this.svgRectDirty = false;
      if (this.cachedSvgRect.width > 0) {
        this.cachedSvgRectWidth = this.cachedSvgRect.width;
      }
    }
    return this.cachedSvgRect;
  }

  async unlockAudio(): Promise<void> {
    if (this.disposed) {
      return;
    }
    if (!this.hapticsOnly) {
      await this.audio.unlock();
      this.voiceCues.preload(this.getCurrentLocale());
    }
    usePlateStore.getState().setAudioUnlocked(true);
  }

  attach(svgEl: SVGSVGElement, plate: TactilePlate): void {
    this.detach();
    if (this.disposed) {
      return;
    }
    this.svgEl = svgEl;
    this.plate = plate;
    this.multiTouchSuppressed = false;
    this.bpm = plate.livingAid.baseBpm ?? TACTILE_CONSTANTS.RESTING_BPM;
    this.cardiacPulseExplicitlyActive = false;
    if (!this.isBraillePlate(plate)) {
      const extractedEdges = this.edgeIndex.build(svgEl, plate.viewBox, plate.livingAid.regions);
      const outerElements = new Set<Element>();
      let contourMinX = Number.POSITIVE_INFINITY;
      let contourMinY = Number.POSITIVE_INFINITY;
      let contourMaxX = Number.NEGATIVE_INFINITY;
      let contourMaxY = Number.NEGATIVE_INFINITY;
      for (const contour of extractedEdges.outerContours) {
        if (contour.element) {
          outerElements.add(contour.element);
        }
        if (contour.bbox.minX < contourMinX) contourMinX = contour.bbox.minX;
        if (contour.bbox.minY < contourMinY) contourMinY = contour.bbox.minY;
        if (contour.bbox.maxX > contourMaxX) contourMaxX = contour.bbox.maxX;
        if (contour.bbox.maxY > contourMaxY) contourMaxY = contour.bbox.maxY;
      }
      const innerElements = new Set<Element>();
      for (const contour of extractedEdges.innerContours) {
        if (contour.element) {
          innerElements.add(contour.element);
        }
        if (contour.bbox.minX < contourMinX) contourMinX = contour.bbox.minX;
        if (contour.bbox.minY < contourMinY) contourMinY = contour.bbox.minY;
        if (contour.bbox.maxX > contourMaxX) contourMaxX = contour.bbox.maxX;
        if (contour.bbox.maxY > contourMaxY) contourMaxY = contour.bbox.maxY;
      }
      const detailElements = new Set<Element>();
      for (const contour of extractedEdges.detailContours) {
        if (contour.element) {
          detailElements.add(contour.element);
        }
      }
      const discardedElements = new Set<Element>(extractedEdges.discardedElements);
      const preserveStructuredVisuals = plate.kind === 'map' || plate.kind === 'chart';
      const fallbackContourBBox =
        Number.isFinite(contourMinX) &&
        Number.isFinite(contourMinY) &&
        Number.isFinite(contourMaxX) &&
        Number.isFinite(contourMaxY) &&
        contourMaxX > contourMinX &&
        contourMaxY > contourMinY
          ? {
              minX: contourMinX,
              minY: contourMinY,
              maxX: contourMaxX,
              maxY: contourMaxY,
            }
          : null;
      simplifySvgForTactileDisplay(svgEl, {
        outerElements,
        innerElements,
        detailElements,
        discardedElements,
        preserveFills: preserveStructuredVisuals,
        preserveText: preserveStructuredVisuals,
        autoFrameViewBox: !plate.photoUrl,
        frameMarginRatio: 0.05,
        fallbackContourBBox,
      });
    }
    // Build TactileField AFTER simplification so discarded display="none" clutter is skipped,
    // data-ft-edge-tier="outer"|"inner" & thickened stroke-widths are honored, and the 256x256
    // grid fits tightly over the auto-framed viewBox. (Braille plates skip simplification above
    // to preserve fixed macro-cell framing, solid dot fills, and hollow socket rings.)
    this.semanticizer.build(svgEl, plate);
    this.cachedSvgRect = svgEl.getBoundingClientRect();
    this.svgRectDirty = false;
    this.dockRectDirty = true;
    this.recalibratePxPerMm(this.cachedSvgRect.width > 0 ? this.cachedSvgRect.width : undefined);

    svgEl.addEventListener('pointerdown', this.handlePointerDownBound, { passive: false });
    svgEl.addEventListener('pointermove', this.handlePointerMoveBound, { passive: false });
    svgEl.addEventListener('pointerup', this.handlePointerUpBound);
    svgEl.addEventListener('pointercancel', this.handlePointerUpBound);
    svgEl.addEventListener('pointerleave', this.handlePointerUpBound);
    svgEl.addEventListener('contextmenu', this.handleContextMenuBound);

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleVisibilityChangeBound);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', this.handlePageHideBound);
      window.addEventListener('blur', this.handleWindowBlurBound);
      window.addEventListener('resize', this.handleLayoutInvalidationBound, { passive: true });
      window.addEventListener('scroll', this.handleLayoutInvalidationBound, {
        passive: true,
        capture: true,
      });
      window.visualViewport?.addEventListener('resize', this.handleLayoutInvalidationBound, {
        passive: true,
      });
      window.visualViewport?.addEventListener('scroll', this.handleLayoutInvalidationBound, {
        passive: true,
      });
    }
    if (typeof ResizeObserver === 'function') {
      this.resizeObserver = new ResizeObserver((entries) => {
        this.invalidateLayoutRect();
        for (const entry of entries) {
          if (entry.target === svgEl) {
            this.recalibratePxPerMm(entry.contentRect?.width);
          }
        }
      });
      this.resizeObserver.observe(svgEl);
      if (this.bottomDockEl) {
        this.resizeObserver.observe(this.bottomDockEl);
      }
    }

    if (this.shouldRunCardiacPacemaker()) {
      this.startCardiacPacemaker();
    }
  }

  detach(): void {
    const hadActiveContact = this.isContactActive();
    this.releaseActivePointerCapture();
    this.activePointerId = null;
    this.externalHoverActive = false;
    this.smoothVelocityPxPerSec = 0;
    this.stopGuidedTour();
    this.cancelDwellTimers();
    this.clearMotionIdleTimer();
    this.stopCardiacPacemaker();
    this.audio.silenceContinuous();
    this.haptics.stop();
    if (hadActiveContact) {
      this.emitInactivePointerFrame();
    }
    this.flushTraceToStore();

    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.handleVisibilityChangeBound);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', this.handlePageHideBound);
      window.removeEventListener('blur', this.handleWindowBlurBound);
      window.removeEventListener('resize', this.handleLayoutInvalidationBound);
      window.removeEventListener('scroll', this.handleLayoutInvalidationBound, true);
      window.visualViewport?.removeEventListener('resize', this.handleLayoutInvalidationBound);
      window.visualViewport?.removeEventListener('scroll', this.handleLayoutInvalidationBound);
    }
    this.cachedSvgRect = null;
    this.svgRectDirty = true;
    this.cachedDockRect = null;
    this.dockRectDirty = true;
    this.resetBottomDockHover();

    if (this.svgEl) {
      this.svgEl.removeEventListener('pointerdown', this.handlePointerDownBound);
      this.svgEl.removeEventListener('pointermove', this.handlePointerMoveBound);
      this.svgEl.removeEventListener('pointerup', this.handlePointerUpBound);
      this.svgEl.removeEventListener('pointercancel', this.handlePointerUpBound);
      this.svgEl.removeEventListener('pointerleave', this.handlePointerUpBound);
      this.svgEl.removeEventListener('contextmenu', this.handleContextMenuBound);
      this.svgEl = null;
    }

    this.plate = null;
    this.multiTouchSuppressed = false;
    this.lastSvgPoint = null;
    this.currentRegion = null;
    this.spatialPin = null;
    this.cardiacPulseExplicitlyActive = false;
    this.lastSpokenLabelRegionId = null;
    this.lastSpokenDetailRegionId = null;
    this.lastRegionAnnounceMs = Number.NEGATIVE_INFINITY;
    this.lastAnnouncedRegionId = null;
    this.lastHazardAudioMs = Number.NEGATIVE_INFINITY;
    this.lastChartProgress = null;
    this.lastChartRulerIndex = null;
    this.lastChartRulerTickMs = Number.NEGATIVE_INFINITY;
    this.lastChartMarkerId = null;
    this.lastChartMarkerMs = Number.NEGATIVE_INFINITY;
    this.activeEdgeTier = null;
    this.activeEdgeContourId = null;
    this.pendingOuterEdgeHit = false;
    this.isolatedRegionId = null;
    this.wasInsideDrawing = false;
    this.lastOuterAudioX = Number.NaN;
    this.lastOuterAudioY = Number.NaN;
    this.lastOuterAudioMs = 0;
    this.lastBezelEdge = null;
    this.cachedSvgRectWidth = 0;
    this.zoomFactor = TACTILE_ZOOM_MIN;
    this.activeZoomViewBox = null;
    this.lastAppliedLodZoom = TACTILE_ZOOM_MIN;
    this.lastDetailVisible = false;
    this.lastZoomCueMs = Number.NEGATIVE_INFINITY;
    this.lastZoomCueKey = null;
    this.semanticizer.clear();
    this.edgeIndex.clear();
  }

  /**
   * Imperatively updates 120Hz pinch-to-zoom state and SVG progressive LOD (zero React state updates).
   * Clamps zoom to [1, 8], invalidates cached layout rect, and reveals fine detail contours >= 1.6x.
   */
  setZoomState(zoomFactor: number, activeViewBox?: SvgViewBox): void {
    const clamped = clampTactileZoom(zoomFactor);
    const nextDetailVisible = clamped >= ZOOM_DETAIL_REVEAL_THRESHOLD;
    const zoomDelta = Math.abs(clamped - this.zoomFactor);
    const lodBandChanged = nextDetailVisible !== this.lastDetailVisible;
    const strokeScaleNeedsUpdate =
      Math.abs(Math.log2(clamped / this.lastAppliedLodZoom)) >= 0.14 ||
      (clamped <= 1.001 && this.lastAppliedLodZoom > 1.001);

    this.zoomFactor = clamped;
    if (
      activeViewBox &&
      Number.isFinite(activeViewBox.x) &&
      Number.isFinite(activeViewBox.y) &&
      Number.isFinite(activeViewBox.width) &&
      Number.isFinite(activeViewBox.height) &&
      activeViewBox.width > 0 &&
      activeViewBox.height > 0
    ) {
      this.activeZoomViewBox = { ...activeViewBox };
    } else {
      this.activeZoomViewBox = null;
    }

    if (zoomDelta > 1e-4 || activeViewBox !== undefined) {
      this.invalidateLayoutRect();
    }

    if (this.svgEl && (lodBandChanged || strokeScaleNeedsUpdate)) {
      const lod = applyZoomLodToSvg(this.svgEl, clamped);
      this.lastDetailVisible = lod.detailVisible;
      this.lastAppliedLodZoom = clamped;
    }
  }

  getZoomFactor(): number {
    return this.zoomFactor;
  }

  /**
   * Immediately cancels any active single-finger drag and latches multi-touch suppression
   * when a 2nd+ finger lands so pinch-to-zoom and two-finger pan never trigger phantom ridges,
   * residual haptics, or stray region speech.
   */
  pauseSingleFingerForMultiTouch(): void {
    this.multiTouchSuppressed = true;
    this.endActivePointerSession({
      clearLastSvgPoint: true,
      flushTrace: false,
      onlyEmitIfContactWasActive: true,
    });
  }

  /**
   * Releases the multi-touch suppression latch once all pointers have lifted or tracking resets.
   */
  resumeSingleFingerAfterMultiTouch(): void {
    this.multiTouchSuppressed = false;
  }

  /**
   * Fires a crisp haptic detent and brief throttled voice/audio confirmation at zoom milestones
   * (`"2x"`, `"4x"`, etc.) or 1x reset (`"Full plate"` / `"Ganzes Tastblatt"`).
   */
  announceZoomCue(zoomFactor: number, kind: 'zoom' | 'reset'): void {
    if (this.disposed) {
      return;
    }
    const clamped = clampTactileZoom(zoomFactor);
    const nowMs = performance.now();
    const locale = this.getCurrentLocale();
    let spoken: string;
    if (kind === 'reset') {
      spoken = locale === 'de' ? 'Ganzes Tastblatt' : 'Full plate';
    } else if (Math.abs(clamped - Math.round(clamped)) < 0.08) {
      spoken = `${String(Math.round(clamped))}x`;
    } else {
      const decimal = clamped.toFixed(1);
      spoken = `${locale === 'de' ? decimal.replace('.', ',') : decimal}x`;
    }
    const cueKey = `${kind}:${spoken}`;

    const minThrottle = kind === 'reset' ? ZOOM_CUE_RESET_THROTTLE_MS : ZOOM_CUE_THROTTLE_MS;
    if (nowMs - this.lastZoomCueMs < minThrottle) {
      return;
    }
    if (
      cueKey === this.lastZoomCueKey &&
      nowMs - this.lastZoomCueMs < ZOOM_CUE_SAME_KEY_COOLDOWN_MS
    ) {
      return;
    }
    this.lastZoomCueMs = nowMs;
    this.lastZoomCueKey = cueKey;

    this.haptics.fireEdgeTick(
      kind === 'reset' ? 0.62 : 0.48,
      kind === 'reset' ? 0.78 : 0.76,
      kind === 'reset' ? 16 : 12,
      nowMs,
      'inner'
    );

    if (this.isSpeechSuppressed()) {
      announceToAT(spoken, 'normal', undefined, {
        channel: 'canvas',
        forceFallback: true,
        allowDuringGradiumSpeech: true,
      });
      return;
    }

    const pitchYNorm = kind === 'reset' ? 0.85 : Math.max(0.1, 1 - (clamped - 1) / 7);
    if (this.audio.getContext()?.state === 'running') {
      this.audio.playSpatialBeaconPing(0, pitchYNorm, kind === 'reset');
    }
    void this.speakText(spoken, locale, 'barge_in');
  }

  /**
   * Single-Part Stencil: isolate a single region's raised ink at its true coordinates
   * while silencing all sibling parts and resetting transient pointer/audio state.
   */
  setIsolatedRegion(regionId: string | null): void {
    const nextId = regionId && regionId.trim().length > 0 ? regionId : null;
    if (this.isolatedRegionId === nextId) {
      return;
    }
    this.isolatedRegionId = nextId;
    (this.semanticizer as IsolatedCapableSemanticizer).setIsolatedRegion?.(nextId);
    this.cancelDwellTimers();
    this.clearMotionIdleTimer();
    this.currentRegion = null;
    this.lastSpokenLabelRegionId = null;
    this.lastSpokenDetailRegionId = null;
    this.activeEdgeTier = null;
    this.activeEdgeContourId = null;
    this.pendingOuterEdgeHit = false;
    this.wasInsideDrawing = false;
    this.resetBottomDockHover();
    this.lastOuterAudioX = Number.NaN;
    this.lastOuterAudioY = Number.NaN;
    this.lastOuterAudioMs = 0;
    this.audio.silenceContinuous();
    this.haptics.resetPointerTracking();
  }

  setBpm(bpm: number): void {
    const clamped = Number.isFinite(bpm)
      ? Math.round(Math.min(220, Math.max(40, bpm)))
      : TACTILE_CONSTANTS.RESTING_BPM;
    if (this.bpm === clamped) {
      return;
    }
    this.bpm = clamped;
    const baseBpm = this.plate?.livingAid.baseBpm ?? TACTILE_CONSTANTS.RESTING_BPM;
    this.cardiacPulseExplicitlyActive = clamped !== baseBpm;
    usePlateStore.getState().setActiveBpm(clamped);
    if (this.shouldRunCardiacPacemaker()) {
      this.startCardiacPacemaker();
    } else {
      this.stopCardiacPacemaker();
    }
  }

  setTactileDepth(depth: TactileDepthLayer): void {
    if (depth !== 'frame' && depth !== 'regions' && depth !== 'flow') {
      return;
    }
    if (this.tactileDepth === depth) {
      return;
    }
    this.tactileDepth = depth;
    if (depth === 'frame') {
      this.cancelDwellTimers();
      this.audio.silenceSurfaceContinuous();
      this.stopCardiacPacemaker();
      return;
    }
    if (this.shouldRunCardiacPacemaker()) {
      this.startCardiacPacemaker();
    } else {
      this.stopCardiacPacemaker();
    }
  }

  setSpeechRate(rate: number): void {
    this.gradium.setSpeechRate(rate);
  }

  setVerbosity(verbosity: SpeechVerbosity): void {
    if (verbosity === 'concise' || verbosity === 'detailed') {
      this.verbosity = verbosity;
    }
  }

  lockSpatialPin(): TactileSpatialPin | null {
    if (this.disposed || !this.plate) {
      return null;
    }
    const vb = this.svgEl
      ? getActiveSvgViewBox(this.svgEl, this.plate.viewBox)
      : this.plate.viewBox;

    let targetPoint: SvgPoint | null = this.lastSvgPoint;
    let targetRegion: SemanticRegion | null = this.currentRegion;

    if (!targetPoint) {
      const activeId = usePlateStore.getState().activeRegionId;
      if (activeId) {
        targetRegion = this.semanticizer.getRegionById(activeId) ?? targetRegion;
      }
      if (targetRegion) {
        targetPoint = targetRegion.centroid;
      }
    }

    if (!targetPoint) {
      return null;
    }

    const xNorm = Math.min(1, Math.max(0, (targetPoint.x - vb.x) / Math.max(1, vb.width)));
    const yNorm = Math.min(1, Math.max(0, (targetPoint.y - vb.y) / Math.max(1, vb.height)));
    const locale = this.getCurrentLocale();

    const pin: TactileSpatialPin = {
      xNorm,
      yNorm,
      svgX: targetPoint.x,
      svgY: targetPoint.y,
      ...(targetRegion
        ? {
            regionId: targetRegion.id,
            label: this.getRegionLabel(targetRegion, locale),
          }
        : {}),
    };

    this.spatialPin = pin;
    const pan = (xNorm - 0.5) * 1.7;
    if (!this.hapticsOnly && !this.muted) {
      this.audio.playPinConfirmChime(pan);
    }
    this.haptics.fireEdgeTick(0.62, 0.74, 14);
    return pin;
  }

  getSpatialPin(): TactileSpatialPin | null {
    return this.spatialPin;
  }

  clearSpatialPin(): void {
    this.spatialPin = null;
  }

  announceVerification(regionIds: readonly string[]): void {
    if (this.disposed || !this.plate || regionIds.length === 0) {
      return;
    }
    let firstRegion: SemanticRegion | null = null;
    for (const id of regionIds) {
      firstRegion =
        this.semanticizer.getRegionById(id) ??
        this.plate.livingAid.regions.find((r) => r.id === id) ??
        null;
      if (firstRegion) {
        break;
      }
    }

    const vb = this.svgEl
      ? getActiveSvgViewBox(this.svgEl, this.plate.viewBox)
      : this.plate.viewBox;
    const xNorm = firstRegion
      ? Math.min(1, Math.max(0, (firstRegion.centroid.x - vb.x) / Math.max(1, vb.width)))
      : 0.5;
    const pan = (xNorm - 0.5) * 1.7;

    if (!this.hapticsOnly && !this.muted) {
      this.audio.playVerifyBeacon(pan);
    }
    this.haptics.fireEdgeTick(0.58, 0.66, 16);
  }

  setHapticsOnly(v: boolean): void {
    this.hapticsOnly = Boolean(v);
    if (this.hapticsOnly) {
      this.audio.silenceContinuous();
      this.voiceCues.stop();
      this.gradium.stopSpeech();
    }
  }

  setMuted(v: boolean): void {
    this.muted = Boolean(v);
    this.audio.setMuted(this.muted);
    if (this.muted) {
      this.voiceCues.stop();
    }
    this.gradium.setMuted(this.muted);
  }

  setDeviceShortEdgeMm(mm: number): void {
    if (Number.isFinite(mm) && mm >= 40 && mm <= 260) {
      this.deviceShortEdgeMm = mm;
      this.hasExplicitDeviceMm =
        mm !== TACTILE_CONSTANTS.DEFAULT_MOBILE_SHORT_EDGE_MM &&
        mm !== TACTILE_CONSTANTS.DEFAULT_TABLET_SHORT_EDGE_MM;
      this.cachedPxPerMm = computePxPerMm(this.deviceShortEdgeMm);
    }
  }

  async playVoiceCue(cueId: VoiceCueId, locale?: AppLocale): Promise<boolean> {
    if (this.isSpeechSuppressed() || this.disposed) {
      return false;
    }
    const lang = locale ?? this.getCurrentLocale();
    this.cancelDwellTimers();
    this.gradium.stopSpeech();
    return this.voiceCues.play(cueId, lang);
  }

  async speakText(
    text: string,
    locale: AppLocale,
    priority: 'barge_in' | 'queue' = 'barge_in'
  ): Promise<void> {
    if (this.isSpeechSuppressed() || this.disposed) {
      return;
    }
    if (priority === 'barge_in') {
      this.voiceCues.stop();
    }
    await this.unlockAudio();
    if (this.isSpeechSuppressed() || this.disposed) {
      return;
    }
    await this.gradium.speak(text, locale, priority);
  }

  stopSpeech(): void {
    this.cancelDwellTimers();
    this.voiceCues.stop();
    this.gradium.stopSpeech();
  }

  /**
   * Shneiderman gestalt overview: title + perceptual region count + summary,
   * paired with a centered spatial ping.
   */
  async speakOverview(): Promise<void> {
    if (this.disposed || !this.plate) {
      return;
    }
    this.stopGuidedTour();

    const locale = this.getCurrentLocale();
    const sortedRegions = sortRegionsPerceptually(this.plate, this.plate.livingAid.regions, locale);
    const rawTitle = locale === 'de' ? (this.plate.titleDe ?? this.plate.title) : this.plate.title;
    const cleanTitle = rawTitle.replace(/!+/g, '').replace(/\.+$/g, '').trim();
    const rawOverview =
      locale === 'de'
        ? (this.plate.livingAid.overviewSummaryDe ?? this.plate.livingAid.overviewSummary)
        : this.plate.livingAid.overviewSummary;
    const cleanOverview = ensureSentenceEnding(rawOverview.replace(/!+/g, '.'));
    const countPhrase =
      locale === 'de'
        ? `${String(sortedRegions.length)} ${sortedRegions.length === 1 ? 'Bereich' : 'Bereiche'}.`
        : `${String(sortedRegions.length)} ${sortedRegions.length === 1 ? 'region' : 'regions'}.`;
    const text = [cleanTitle ? `${cleanTitle}.` : '', countPhrase, cleanOverview]
      .filter((part) => part.length > 0)
      .join(' ');

    if (this.isSpeechSuppressed()) {
      announceToAT(text, 'normal', undefined, {
        channel: 'canvas',
        forceFallback: true,
        allowDuringGradiumSpeech: true,
      });
      return;
    }

    await this.unlockAudio();
    if (this.disposed || this.isSpeechSuppressed()) {
      return;
    }
    this.audio.playSpatialBeaconPing(0, 0.5, false);
    await this.speakText(text, locale, 'barge_in');
  }

  /**
   * VoiceVista / Microsoft Soundscape "Around Me" callout announcing the current region
   * and up to 3 nearest distinct neighbors with exact clock bearings.
   */
  async announceAroundMe(fromPoint?: SvgPoint): Promise<string> {
    const locale = this.getCurrentLocale();
    if (this.disposed || !this.plate) {
      return formatAroundMeCallout(
        [],
        null,
        { x: 0, y: 0 },
        { x: 0, y: 0, width: 800, height: 800 },
        locale
      );
    }

    const vb = this.svgEl
      ? getActiveSvgViewBox(this.svgEl, this.plate.viewBox)
      : this.plate.viewBox;
    const activeRegion = this.resolveActiveRegion();
    const activeCentroid =
      activeRegion &&
      Number.isFinite(activeRegion.centroid.x) &&
      Number.isFinite(activeRegion.centroid.y)
        ? activeRegion.centroid
        : null;
    const plateCenter: SvgPoint = {
      x: vb.x + vb.width / 2,
      y: vb.y + vb.height / 2,
    };
    const origin = fromPoint ?? this.lastSvgPoint ?? activeCentroid ?? plateCenter;
    const callout = formatAroundMeCallout(
      this.plate.livingAid.regions,
      activeRegion,
      origin,
      vb,
      locale
    );

    if (this.isSpeechSuppressed()) {
      announceToAT(callout, 'normal', undefined, {
        channel: 'canvas',
        forceFallback: true,
        allowDuringGradiumSpeech: true,
      });
      return callout;
    }

    await this.speakText(callout, locale, 'barge_in');
    return callout;
  }

  /**
   * Desmos Audio Trace / MAIDR perceptual region stepper with real X/Y spatial beacon,
   * crisp haptic detent, and concise localized bearing + index announcement.
   */
  stepPerceptualRegion(delta: -1 | 1 | 'first' | 'last'): SemanticRegion | null {
    if (this.disposed || !this.plate) {
      return null;
    }
    this.stopGuidedTour();

    const locale = this.getCurrentLocale();
    const sorted = sortRegionsPerceptually(this.plate, this.plate.livingAid.regions, locale);
    if (sorted.length === 0) {
      return null;
    }

    const currentId = this.currentRegion?.id ?? usePlateStore.getState().activeRegionId;
    const currentIndex = currentId ? sorted.findIndex((r) => r.id === currentId) : -1;
    let nextIndex: number;
    if (delta === 'first') {
      nextIndex = 0;
    } else if (delta === 'last') {
      nextIndex = sorted.length - 1;
    } else if (delta === 1) {
      nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % sorted.length;
    } else {
      nextIndex = currentIndex < 0 ? sorted.length - 1 : (currentIndex - 1 + sorted.length) % sorted.length;
    }

    const target = sorted[nextIndex];
    if (!target) {
      return null;
    }

    const vb = this.svgEl
      ? getActiveSvgViewBox(this.svgEl, this.plate.viewBox)
      : this.plate.viewBox;
    this.selectRegionProgrammatically(target);

    const { pan, yNorm } = this.computeRegionSpatialCoords(target, vb);
    this.triggerSpatialBeacon(pan, yNorm, true);
    this.haptics.fireEdgeTick(0.62, 0.78, 12);

    const label = this.getRegionLabel(target, locale).replace(/!+/g, '').replace(/\.+$/g, '').trim();
    const clockBearing = this.getRegionClockBearingLabel(target, vb, locale);
    const spoken =
      locale === 'de'
        ? `${label}, ${clockBearing}, ${String(nextIndex + 1)} von ${String(sorted.length)}`
        : `${label}, ${clockBearing}, ${String(nextIndex + 1)} of ${String(sorted.length)}`;

    if (this.isSpeechSuppressed()) {
      announceToAT(spoken, 'normal', undefined, {
        channel: 'canvas',
        forceFallback: true,
        allowDuringGradiumSpeech: true,
      });
    } else {
      void this.speakText(spoken, locale, 'barge_in');
    }

    return target;
  }

  /**
   * Hands-free Guided Spatial Tour stepping through perceptually sorted regions.
   * Stops immediately on first user touch, silenceAll(), stopGuidedTour(), backgrounding, or dispose().
   */
  startGuidedTour(
    onStep?: (region: SemanticRegion, index: number, total: number) => void,
    onEnd?: () => void
  ): void {
    this.stopGuidedTour();
    if (this.disposed || !this.plate) {
      onEnd?.();
      return;
    }

    const initialLocale = this.getCurrentLocale();
    const sorted = sortRegionsPerceptually(this.plate, this.plate.livingAid.regions, initialLocale);
    if (sorted.length === 0) {
      onEnd?.();
      return;
    }

    const epoch = ++this.tourEpoch;
    this.tourActive = true;
    this.tourOnEnd = onEnd ?? null;

    const runStep = (index: number): void => {
      if (this.disposed || !this.tourActive || this.tourEpoch !== epoch || !this.plate) {
        return;
      }
      const region = sorted[index];
      if (!region) {
        this.stopGuidedTour();
        return;
      }

      const stepLocale = this.getCurrentLocale();
      const vb = this.svgEl
        ? getActiveSvgViewBox(this.svgEl, this.plate.viewBox)
        : this.plate.viewBox;

      this.selectRegionProgrammatically(region);
      onStep?.(region, index, sorted.length);
      if (this.disposed || !this.tourActive || this.tourEpoch !== epoch) {
        return;
      }

      const { pan, yNorm } = this.computeRegionSpatialCoords(region, vb);
      this.triggerSpatialBeacon(pan, yNorm, true);
      this.haptics.fireEdgeTick(0.48, 0.72, 10);

      const spoken = this.formatGuidedTourStepSpeech(region, vb, stepLocale);
      if (this.isSpeechSuppressed()) {
        announceToAT(spoken, 'normal', undefined, {
          channel: 'canvas',
          forceFallback: true,
          allowDuringGradiumSpeech: true,
        });
      } else {
        void this.speakText(spoken, stepLocale, 'barge_in');
      }

      const speechRate = Math.max(0.8, this.gradium.getSpeechRate());
      const rawDelayMs = Math.round((600 + spoken.length * 42) / speechRate);
      const stepDelayMs = Math.min(
        GUIDED_TOUR_MAX_STEP_MS,
        Math.max(GUIDED_TOUR_MIN_STEP_MS, rawDelayMs)
      );

      if (typeof window === 'undefined') {
        this.stopGuidedTour();
        return;
      }

      this.tourTimer = window.setTimeout(() => {
        this.tourTimer = null;
        if (this.disposed || !this.tourActive || this.tourEpoch !== epoch) {
          return;
        }
        if (index + 1 < sorted.length) {
          runStep(index + 1);
        } else {
          this.stopGuidedTour();
        }
      }, stepDelayMs);
    };

    runStep(0);
  }

  stopGuidedTour(): void {
    this.tourEpoch += 1;
    if (this.tourTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.tourTimer);
      this.tourTimer = null;
    }
    const wasActive = this.tourActive;
    const onEnd = this.tourOnEnd;
    this.tourActive = false;
    this.tourOnEnd = null;
    if (wasActive && onEnd) {
      onEnd();
    }
  }

  isGuidedTourActive(): boolean {
    return this.tourActive;
  }

  /**
   * VoiceOver 2-finger single-tap instant silence: stops Guided Tour, Sonoice compass,
   * Gradium + Web Speech, and continuous friction/timbre, then plays a subtle 28ms ack.
   */
  silenceAll(): void {
    this.lastTapMs = 0;
    this.stopGuidedTour();
    this.compassTargetId = null;
    this.cancelDwellTimers();
    this.clearMotionIdleTimer();
    this.voiceCues.stop();
    this.gradium.stopSpeech();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore speechSynthesis cancel failure.
      }
    }
    if (this.externalHoverActive) {
      this.externalHoverActive = false;
      this.endContact();
    } else {
      this.audio.silenceContinuous();
      this.haptics.stop();
    }
    if (!this.disposed && !this.isSpeechSuppressed()) {
      this.audio.playSilenceAck();
    }
  }

  /**
   * Seeing AI mechanical camera shutter earcon for instant blind capture confirmation.
   */
  playShutterEarcon(): void {
    if (this.disposed || this.isSpeechSuppressed()) {
      return;
    }
    if (this.audio.getContext()?.state === 'running') {
      this.audio.playShutterClick();
      return;
    }
    void this.unlockAudio()
      .then(() => {
        if (!this.disposed && !this.isSpeechSuppressed()) {
          this.audio.playShutterClick();
        }
      })
      .catch(() => undefined);
  }

  /**
   * Distinct Braille navigation earcon + haptic detent for stepping cells, spaces, and line breaks.
   */
  playBrailleCue(kind: 'next' | 'space' | 'newline', pan = 0): void {
    if (this.disposed) {
      return;
    }
    if (kind === 'next') {
      this.haptics.fireBrailleDotPulse(0.55);
    } else if (kind === 'space') {
      this.haptics.fireEdgeTick(0.28, 0.35, 18, performance.now(), 'inner');
    } else {
      this.haptics.fireBrailleDotPulse(0.75);
    }
    if (this.hapticsOnly || this.muted) {
      return;
    }
    if (this.audio.getContext()?.state === 'running') {
      this.audio.playBrailleCue(kind, pan);
      return;
    }
    void this.unlockAudio()
      .then(() => {
        if (!this.disposed && !this.hapticsOnly && !this.muted) {
          this.audio.playBrailleCue(kind, pan);
        }
      })
      .catch(() => undefined);
  }

  /**
   * Blind-first generation indicator:
   * - Optional 0ms local Gradium start voice cue (`gen-start-1` / `gen-start-2`)
   * - Gentle 4.5s sonar heartbeat (automatically skipped while voice cues are speaking)
   * - Scheduled reassuring pre-baked Gradium voice check-ins at 6.5s, 14.5s, and 24s (+15s repeat)
   *   so blind users always know background Espresso rendering is alive and progressing.
   */
  startProgressPulse(options?: { readonly speakStart?: boolean; readonly locale?: AppLocale }): void {
    if (this.disposed || typeof window === 'undefined') {
      return;
    }
    this.stopProgressPulse();
    this.progressPulseStep = 0;
    const epoch = ++this.progressSessionEpoch;
    const cueLocale = options?.locale ?? this.getCurrentLocale();

    const canSpeakProgress = (): boolean =>
      !this.disposed &&
      this.progressSessionEpoch === epoch &&
      !this.hapticsOnly &&
      !this.muted &&
      !useVoiceStore.getState().muted &&
      (typeof document === 'undefined' || document.visibilityState === 'visible');

    const fireProgressVoiceCue = (cueId: VoiceCueId): void => {
      if (!canSpeakProgress()) {
        return;
      }
      this.haptics.fireEdgeTick(0.42, 0.55, 22);
      void this.voiceCues.play(cueId, cueLocale);
    };

    if (options?.speakStart) {
      const startCue: VoiceCueId = this.progressStartToggle ? 'gen-start-2' : 'gen-start-1';
      this.progressStartToggle = !this.progressStartToggle;
      if (canSpeakProgress()) {
        this.gradium.stopSpeech();
        this.haptics.fireEdgeTick(0.65, 0.72, 26);
        void this.voiceCues.play(startCue, cueLocale);
      }
    }

    const checkInSchedule: ReadonlyArray<{ readonly delayMs: number; readonly cueId: VoiceCueId }> = [
      { delayMs: 6_500, cueId: 'gen-progress-1' },
      { delayMs: 14_500, cueId: 'gen-progress-2' },
      { delayMs: 24_000, cueId: 'gen-progress-3' },
    ];

    for (const item of checkInSchedule) {
      const timerId = window.setTimeout(() => {
        if (!canSpeakProgress()) {
          return;
        }
        fireProgressVoiceCue(item.cueId);
        if (item.cueId === 'gen-progress-3' && this.progressRepeatTimer === null) {
          this.progressRepeatTimer = window.setInterval(() => {
            fireProgressVoiceCue('gen-progress-3');
          }, 15_000);
        }
      }, item.delayMs);
      this.progressVoiceTimers.push(timerId);
    }

    const tick = (): void => {
      if (
        !canSpeakProgress() ||
        useVoiceStore.getState().speaking
      ) {
        return;
      }
      const step = this.progressPulseStep;
      this.progressPulseStep += 1;
      if (this.audio.getContext()?.state === 'running') {
        this.audio.playProgressPulse(step);
      } else {
        void this.unlockAudio()
          .then(() => {
            if (
              canSpeakProgress() &&
              this.progressPulseTimer !== null &&
              !useVoiceStore.getState().speaking
            ) {
              this.audio.playProgressPulse(step);
            }
          })
          .catch(() => undefined);
      }
    };

    this.progressPulseTimer = window.setInterval(tick, PROGRESS_PULSE_INTERVAL_MS);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleProgressPulseVisibilityBound);
    }
    window.addEventListener('pagehide', this.handleProgressPulsePageHideBound);
    this.progressPulseLifecycleBound = true;
  }

  stopProgressPulse(): void {
    this.progressSessionEpoch += 1;
    if (this.progressPulseTimer !== null && typeof window !== 'undefined') {
      window.clearInterval(this.progressPulseTimer);
      this.progressPulseTimer = null;
    }
    if (this.progressRepeatTimer !== null && typeof window !== 'undefined') {
      window.clearInterval(this.progressRepeatTimer);
      this.progressRepeatTimer = null;
    }
    if (this.progressVoiceTimers.length > 0 && typeof window !== 'undefined') {
      for (const timerId of this.progressVoiceTimers) {
        window.clearTimeout(timerId);
      }
      this.progressVoiceTimers = [];
    }
    this.voiceCues.stopIfProgressCue();
    if (this.progressPulseLifecycleBound) {
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', this.handleProgressPulseVisibilityBound);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('pagehide', this.handleProgressPulsePageHideBound);
      }
      this.progressPulseLifecycleBound = false;
    }
    this.progressPulseStep = 0;
  }

  /**
   * 0ms completion cue for blind users: cancels progress timers, fires a celebratory double
   * haptic pulse on Pixel/Android LRA, and immediately speaks the pre-baked `gen-ready` voice file.
   */
  async announceGenerationComplete(locale?: AppLocale): Promise<boolean> {
    this.stopProgressPulse();
    if (this.disposed) {
      return false;
    }
    this.haptics.fireOuterEdgeHit(1.0);
    if (typeof window !== 'undefined') {
      window.setTimeout(() => {
        if (!this.disposed) {
          this.haptics.fireEdgeTick(0.95, 0.85, 36);
        }
      }, 140);
    }
    if (this.isSpeechSuppressed()) {
      return false;
    }
    const lang = locale ?? this.getCurrentLocale();
    this.cancelDwellTimers();
    this.gradium.stopSpeech();
    return this.voiceCues.play('gen-ready', lang);
  }

  setAutoVoiceTurnHandler(handler: (() => void) | null): void {
    this.gradium.setAutoTurnEndCallback(handler);
  }

  async startHoldToAsk(
    locale: AppLocale,
    keywords?: string[],
    options?: { bargeIn?: boolean; autoEndOnSilence?: boolean }
  ): Promise<void> {
    if (this.disposed) {
      return;
    }
    if (options?.bargeIn !== false) {
      this.stopGuidedTour();
      // Immediate barge-in cancel of any pending/active narration as soon as user starts speaking
      this.cancelDwellTimers();
      this.voiceCues.stop();
      this.gradium.stopSpeech();
    }
    const seq = ++this.holdToAskSeq;
    await this.unlockAudio();
    if (this.disposed || this.holdToAskSeq !== seq) {
      return;
    }
    const plateKeywords = this.semanticizer.getKeywords();
    const merged = keywords && keywords.length > 0 ? [...keywords, ...plateKeywords] : [...plateKeywords];
    await this.gradium.startHoldToAsk(locale, merged, options);
  }

  async stopHoldToAsk(): Promise<string> {
    this.holdToAskSeq += 1;
    return this.gradium.stopHoldToAsk();
  }

  getCompassHint(targetRegionId: string, currentPoint?: SvgPoint): string {
    const locale = useA11yStore.getState().locale;
    const region = this.semanticizer.getRegionById(targetRegionId);
    if (!region || !this.plate) {
      return locale === 'de' ? 'Bereich nicht gefunden.' : 'Region not found.';
    }
    this.compassTargetId = region.id;
    const vb = this.svgEl
      ? getActiveSvgViewBox(this.svgEl, this.plate.viewBox)
      : this.plate.viewBox;
    const origin: SvgPoint = currentPoint ??
      this.lastSvgPoint ?? {
        x: vb.x + vb.width / 2,
        y: vb.y + vb.height / 2,
      };
    return formatCompassHint(region, origin, vb, locale);
  }

  /**
   * Routes external Android TalkBack direct-hover events (`ACTION_HOVER_ENTER` /
   * `ACTION_HOVER_MOVE` / `ACTION_HOVER_EXIT` intercepted inside the tactile canvas bounds)
   * through the exact same tactile physics, 2-tier ridge haptics, spatial audio, dwell
   * narration, and 120Hz telemetry pipeline as direct 1-finger DOM pointer input.
   */
  public handleExternalHoverPoint(
    phase: 'start' | 'move' | 'end',
    clientX: number,
    clientY: number
  ): void {
    if (phase === 'end') {
      if (!this.externalHoverActive) {
        return;
      }
      this.externalHoverActive = false;
      if (this.activePointerId === null) {
        this.endContact();
      }
      return;
    }

    if (this.multiTouchSuppressed || this.disposed || !this.svgEl || !this.plate) {
      return;
    }
    if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) {
      return;
    }
    if (this.activePointerId !== null) {
      return;
    }

    if (phase === 'start') {
      this.externalHoverActive = true;
      this.startContact(clientX, clientY, true);
      return;
    }

    // Graceful slide-in promotion when a finger enters the canvas from header/voice chrome without a prior 'start'.
    if (!this.externalHoverActive) {
      this.externalHoverActive = true;
      this.startContact(clientX, clientY, false);
      return;
    }
    this.moveContact(clientX, clientY);
  }

  dispose(): void {
    this.disposed = true;
    this.holdToAskSeq += 1;
    this.stopGuidedTour();
    this.stopProgressPulse();
    this.detach();
    this.bottomDockEl = null;
    this.voiceCues.dispose();
    this.gradium.dispose();
    this.audio.dispose();
  }

  private isBraillePlate(plate: TactilePlate | null = this.plate): boolean {
    return Boolean(plate && (plate.livingAid.mode === 'braille' || plate.kind === 'braille'));
  }

  private resolveBrailleCellRegionAtPoint(
    svgPt: SvgPoint,
    vb: SvgViewBox
  ): SemanticRegion | null {
    const regions =
      this.plate?.livingAid.regions.filter((r) => r.role !== 'non_rendered') ?? [];
    if (regions.length === 0) {
      return null;
    }
    if (regions.length === 1) {
      return regions.at(0) ?? null;
    }
    for (const region of regions) {
      if (
        svgPt.x >= region.bbox.minX &&
        svgPt.x <= region.bbox.maxX &&
        svgPt.y >= region.bbox.minY &&
        svgPt.y <= region.bbox.maxY
      ) {
        return region;
      }
    }
    let best: SemanticRegion | null = null;
    let bestDist = Number.POSITIVE_INFINITY;
    const clampedX = Math.min(vb.x + vb.width, Math.max(vb.x, svgPt.x));
    for (const region of regions) {
      const cx = Number.isFinite(region.centroid.x)
        ? region.centroid.x
        : (region.bbox.minX + region.bbox.maxX) * 0.5;
      const dist = Math.abs(clampedX - cx);
      if (dist < bestDist) {
        bestDist = dist;
        best = region;
      }
    }
    return best;
  }

  private formatBrailleRegionSpeech(region: SemanticRegion, locale: AppLocale): string {
    const label = this.getRegionLabel(region, locale).replace(/!+/g, '').trim();
    if (label.length > 0) {
      return ensureSentenceEnding(label);
    }
    return this.formatRegionDetailSpeech(region, locale, false);
  }

  private isSpeechSuppressed(): boolean {
    return this.hapticsOnly || this.muted || useVoiceStore.getState().muted;
  }

  private resolveActiveViewBox(): SvgViewBox {
    if (this.activeZoomViewBox) {
      return this.activeZoomViewBox;
    }
    if (this.svgEl && this.plate) {
      return getActiveSvgViewBox(this.svgEl, this.plate.viewBox);
    }
    return this.plate?.viewBox ?? { x: 0, y: 0, width: 800, height: 800 };
  }

  private resolveActiveRegion(): SemanticRegion | null {
    if (this.currentRegion) {
      return this.currentRegion;
    }
    const activeId = usePlateStore.getState().activeRegionId;
    if (!activeId || !this.plate) {
      return null;
    }
    return (
      this.semanticizer.getRegionById(activeId) ??
      this.plate.livingAid.regions.find((region) => region.id === activeId) ??
      null
    );
  }

  private selectRegionProgrammatically(region: SemanticRegion): void {
    this.currentRegion = region;
    if (Number.isFinite(region.centroid.x) && Number.isFinite(region.centroid.y)) {
      this.lastSvgPoint = { x: region.centroid.x, y: region.centroid.y };
    }
    this.cancelDwellTimers();
    const plateStore = usePlateStore.getState();
    plateStore.setActiveRegion(region.id);
    plateStore.setHighlightedRegions([region.id]);
    this.callbacks.onRegionChange?.(region);
  }

  private computeRegionSpatialCoords(
    region: SemanticRegion,
    vb: SvgViewBox
  ): { readonly pan: number; readonly yNorm: number } {
    const safeWidth = Math.max(1, Number.isFinite(vb.width) ? vb.width : 800);
    const safeHeight = Math.max(1, Number.isFinite(vb.height) ? vb.height : 800);
    const safeX = Number.isFinite(vb.x) ? vb.x : 0;
    const safeY = Number.isFinite(vb.y) ? vb.y : 0;
    const cx = Number.isFinite(region.centroid.x) ? region.centroid.x : safeX + safeWidth / 2;
    const cy = Number.isFinite(region.centroid.y) ? region.centroid.y : safeY + safeHeight / 2;
    const xNorm = Math.min(1, Math.max(0, (cx - safeX) / safeWidth));
    const yNorm = Math.min(1, Math.max(0, (cy - safeY) / safeHeight));
    return {
      pan: (xNorm - 0.5) * 1.7,
      yNorm,
    };
  }

  private triggerSpatialBeacon(pan: number, yNorm: number, isAccent: boolean): void {
    if (this.disposed || this.isSpeechSuppressed()) {
      return;
    }
    if (this.audio.getContext()?.state === 'running') {
      this.audio.playSpatialBeaconPing(pan, yNorm, isAccent);
      return;
    }
    void this.unlockAudio()
      .then(() => {
        if (!this.disposed && !this.isSpeechSuppressed()) {
          this.audio.playSpatialBeaconPing(pan, yNorm, isAccent);
        }
      })
      .catch(() => undefined);
  }

  private getRegionClockBearingLabel(
    region: SemanticRegion,
    vb: SvgViewBox,
    locale: AppLocale
  ): string {
    if (Number.isFinite(region.centroid.x) && Number.isFinite(region.centroid.y)) {
      const center: SvgPoint = {
        x: vb.x + vb.width / 2,
        y: vb.y + vb.height / 2,
      };
      const bearing = computeClockBearing(center, region.centroid, vb);
      if (bearing.distanceNorm < 0.06) {
        return locale === 'de' ? 'Mitte' : 'center';
      }
      return locale === 'de' ? bearing.labelDe : bearing.labelEn;
    }
    return (
      localizeClockBearing(region.clockBearing, locale) ?? (locale === 'de' ? 'Mitte' : 'center')
    );
  }

  private formatGuidedTourStepSpeech(
    region: SemanticRegion,
    vb: SvgViewBox,
    locale: AppLocale
  ): string {
    const label = this.getRegionLabel(region, locale);
    const bearingLabel = this.getRegionClockBearingLabel(region, vb, locale);
    const rawDetail =
      this.verbosity === 'detailed'
        ? this.formatRegionDetailSpeech(region, locale, false)
        : this.getRegionDescription(region, locale);

    if (this.verbosity === 'detailed') {
      return formatRegionSpokenText(label, rawDetail, locale, bearingLabel);
    }

    const labelPrefix = formatRegionSpokenText(label, '', locale);
    const normalized = formatRegionSpokenText(label, rawDetail, locale);
    let body =
      labelPrefix.length > 0 && normalized.startsWith(labelPrefix)
        ? normalized.slice(labelPrefix.length).trimStart()
        : normalized;
    const firstSentenceEnd = body.indexOf('.');
    if (firstSentenceEnd > 0 && firstSentenceEnd < body.length - 1) {
      body = body.slice(0, firstSentenceEnd + 1).trim();
    }
    return formatRegionSpokenText(label, body, locale, bearingLabel);
  }

  private getCurrentLocale(): AppLocale {
    return useA11yStore.getState().locale;
  }

  private getRegionLabel(region: SemanticRegion, locale: AppLocale): string {
    return locale === 'de' ? (region.labelDe ?? region.label) : region.label;
  }

  private getRegionDescription(region: SemanticRegion, locale: AppLocale): string {
    return locale === 'de' ? (region.descriptionDe ?? region.description) : region.description;
  }

  private formatRegionDetailSpeech(
    region: SemanticRegion,
    locale: AppLocale,
    includeBearing = true
  ): string {
    const label = this.getRegionLabel(region, locale);
    const rawDesc = this.getRegionDescription(region, locale);
    if (this.verbosity === 'concise') {
      return formatRegionSpokenText(label, rawDesc, locale);
    }

    const rawDescLower = rawDesc.toLowerCase();
    const neighbor = region.neighborHint
      ? (localizeClockBearing(region.neighborHint, locale) ?? region.neighborHint.trim())
      : '';
    const bearing = includeBearing ? localizeClockBearing(region.clockBearing, locale) : undefined;
    const useBearingCue =
      !neighbor &&
      bearing !== undefined &&
      !rawDescLower.includes(bearing.toLowerCase());

    const parts: string[] = [];
    const primary = formatRegionSpokenText(
      label,
      rawDesc,
      locale,
      useBearingCue ? bearing : undefined
    );
    if (primary.length > 0) {
      parts.push(primary);
    }
    const primaryLower = primary.toLowerCase();

    if (neighbor.length > 0 && !primaryLower.includes(neighbor.toLowerCase())) {
      parts.push(ensureSentenceEnding(neighbor));
    }

    const materialLabel = MATERIAL_SPEECH_LABELS[locale][region.material];
    if (materialLabel && !primaryLower.includes(materialLabel.toLowerCase())) {
      parts.push(
        locale === 'de' ? `Oberfläche: ${materialLabel}.` : `Surface: ${materialLabel}.`
      );
    }

    return parts.join(' ');
  }

  private shouldRunCardiacPacemaker(): boolean {
    if (this.disposed || !this.plate || this.plate.livingAid.mode !== 'cardiac') {
      return false;
    }
    if (this.tactileDepth === 'flow') {
      return true;
    }
    return this.tactileDepth === 'regions' && this.cardiacPulseExplicitlyActive;
  }

  private recalibratePxPerMm(observedSvgWidth?: number): void {
    if (!this.hasExplicitDeviceMm && typeof window !== 'undefined') {
      const shortPx = Math.min(window.innerWidth, window.innerHeight);
      this.deviceShortEdgeMm =
        shortPx >= 720
          ? TACTILE_CONSTANTS.DEFAULT_TABLET_SHORT_EDGE_MM
          : TACTILE_CONSTANTS.DEFAULT_MOBILE_SHORT_EDGE_MM;
    }
    this.cachedPxPerMm = computePxPerMm(this.deviceShortEdgeMm);
    if (typeof observedSvgWidth === 'number' && Number.isFinite(observedSvgWidth) && observedSvgWidth > 0) {
      this.cachedSvgRectWidth = observedSvgWidth;
    } else if (this.svgEl) {
      const rect = this.svgEl.getBoundingClientRect();
      if (rect.width > 0) {
        this.cachedSvgRectWidth = rect.width;
      }
    }
  }

  private isContactActive(): boolean {
    return this.activePointerId !== null || this.externalHoverActive;
  }

  private releaseActivePointerCapture(): void {
    if (this.activePointerId === null || !this.svgEl) {
      return;
    }
    try {
      if (this.svgEl.hasPointerCapture(this.activePointerId)) {
        this.svgEl.releasePointerCapture(this.activePointerId);
      }
    } catch {
      // Ignore release error.
    }
  }

  private emitInactivePointerFrame(): void {
    if (this.disposed || !this.lastSvgPoint || !this.svgEl || !this.plate) {
      return;
    }
    const vb = this.resolveActiveViewBox();
    this.callbacks.onPointerFrame?.({
      xNorm: Math.min(1, Math.max(0, (this.lastSvgPoint.x - vb.x) / Math.max(1, vb.width))),
      yNorm: Math.min(1, Math.max(0, (this.lastSvgPoint.y - vb.y) / Math.max(1, vb.height))),
      svgX: this.lastSvgPoint.x,
      svgY: this.lastSvgPoint.y,
      velocityPxPerSec: 0,
      active: false,
      regionId: this.currentRegion?.id,
      hapticKind: 'none',
      nearEdge: false,
      edgeTier: null,
    });
  }

  private onWindowBlur(): void {
    const hadActiveContact = this.isContactActive();
    this.releaseActivePointerCapture();
    this.activePointerId = null;
    this.externalHoverActive = false;
    this.multiTouchSuppressed = false;
    if (hadActiveContact) {
      this.endContact();
      return;
    }
    this.cancelDwellTimers();
    this.clearMotionIdleTimer();
    this.audio.silenceContinuous();
    this.haptics.stop();
  }

  private onVisibilityChange(): void {
    if (typeof document !== 'undefined' && document.hidden) {
      this.teardownForBackground();
    } else if (this.shouldRunCardiacPacemaker()) {
      this.startCardiacPacemaker();
    }
  }

  private teardownForBackground(): void {
    const hadActiveContact = this.isContactActive();
    this.releaseActivePointerCapture();
    this.stopGuidedTour();
    this.stopProgressPulse();
    this.cancelDwellTimers();
    this.clearMotionIdleTimer();
    this.stopCardiacPacemaker();
    this.activePointerId = null;
    this.externalHoverActive = false;
    this.multiTouchSuppressed = false;
    this.smoothVelocityPxPerSec = 0;
    this.activeEdgeTier = null;
    this.activeEdgeContourId = null;
    this.pendingOuterEdgeHit = false;
    this.wasInsideDrawing = false;
    this.resetBottomDockHover();
    this.lastOuterAudioX = Number.NaN;
    this.lastOuterAudioY = Number.NaN;
    this.lastOuterAudioMs = 0;
    this.lastBezelEdge = null;
    this.lastChartProgress = null;
    this.lastChartRulerIndex = null;
    this.lastChartMarkerId = null;
    this.audio.suspendForBackground();
    this.gradium.stopSpeech();
    void this.gradium.stopHoldToAsk();
    this.haptics.stop();
    if (hadActiveContact) {
      this.emitInactivePointerFrame();
    }
    this.flushTraceToStore();
  }

  private cancelDwellTimers(): void {
    if (this.tier2Timer !== null) {
      if (typeof window !== 'undefined') {
        window.clearTimeout(this.tier2Timer);
      }
      this.tier2Timer = null;
    }
    if (this.tier3Timer !== null) {
      if (typeof window !== 'undefined') {
        window.clearTimeout(this.tier3Timer);
      }
      this.tier3Timer = null;
    }
  }

  private clearMotionIdleTimer(): void {
    if (this.motionIdleTimer !== null) {
      if (typeof window !== 'undefined') {
        window.clearTimeout(this.motionIdleTimer);
      }
      this.motionIdleTimer = null;
    }
  }

  private armMotionIdleTimer(): void {
    this.clearMotionIdleTimer();
    if (typeof window === 'undefined') {
      return;
    }
    this.motionIdleTimer = window.setTimeout(() => {
      this.motionIdleTimer = null;
      if (this.disposed || !this.isContactActive()) {
        return;
      }
      this.smoothVelocityPxPerSec = 0;
      this.haptics.resetOuterRidgeTracking();
      this.haptics.resetRidgeStitch();
      this.lastOuterAudioX = Number.NaN;
      this.lastOuterAudioY = Number.NaN;
      if (!this.hapticsOnly && !this.muted) {
        if (this.plate?.livingAid.mode === 'chart') {
          this.audio.silenceSurfaceContinuous();
        } else {
          this.audio.silenceContinuous();
        }
        if (!this.overBottomDock && this.tactileDepth !== 'frame' && this.currentRegion) {
          this.scheduleRegionDwellSpeech(this.currentRegion, 0);
        }
      }
    }, RIDGE_IDLE_SILENCE_MS);
  }

  private startCardiacPacemaker(): void {
    this.stopCardiacPacemaker();
    const intervalMs = Math.max(280, Math.round(60_000 / this.bpm));
    this.cardiacTimer = window.setInterval(() => {
      if (!this.shouldRunCardiacPacemaker()) {
        return;
      }
      // Pulse whenever fingertip is resting on plate or when exploring cardiac specimen
      if (this.isContactActive()) {
        if (!this.hapticsOnly && !this.muted) {
          this.audio.playHeartbeat(this.bpm, 0.68);
        }
        this.haptics.fireHeartbeat(this.bpm, 0.72);
      }
    }, intervalMs);
  }

  private stopCardiacPacemaker(): void {
    if (this.cardiacTimer !== null) {
      window.clearInterval(this.cardiacTimer);
      this.cardiacTimer = null;
    }
  }

  private handleSpokenWordSync(timing: WordTiming): void {
    if (!this.plate) {
      return;
    }
    const cleanWord = timing.word.toLowerCase().replace(/[^a-zäöüß0-9]/g, '');
    if (cleanWord.length < 3) {
      return;
    }
    for (const region of this.plate.livingAid.regions) {
      const labelEn = region.label.toLowerCase();
      const labelDe = (region.labelDe ?? '').toLowerCase();
      if (labelEn.includes(cleanWord) || labelDe.includes(cleanWord)) {
        usePlateStore.getState().setHighlightedRegions([region.id]);
        break;
      }
    }
  }

  private flushTraceToStore(): void {
    if (this.traceLog.length === 0) {
      return;
    }
    const store = usePlateStore.getState();
    if (store.traceLog.length !== this.traceLog.length) {
      usePlateStore.setState({ traceLog: [...this.traceLog] });
    }
  }

  private startContact(clientX: number, clientY: number, allowDoubleTap: boolean): void {
    if (!this.svgEl || !this.plate || this.disposed) {
      return;
    }
    this.stopGuidedTour();
    this.cancelDwellTimers();
    this.clearMotionIdleTimer();
    void this.unlockAudio().catch(() => undefined);

    const now = performance.now();
    this.lastClientX = clientX;
    this.lastClientY = clientY;
    this.lastSampleMs = now;
    this.smoothVelocityPxPerSec = 0;
    this.activeEdgeTier = null;
    this.activeEdgeContourId = null;
    this.pendingOuterEdgeHit = false;
    this.wasInsideDrawing = false;
    this.resetBottomDockHover();
    this.lastOuterAudioX = Number.NaN;
    this.lastOuterAudioY = Number.NaN;
    this.lastOuterAudioMs = 0;
    this.lastBezelEdge = null;
    this.lastSvgPoint = null;
    this.lastChartProgress = null;
    this.lastChartRulerIndex = null;
    this.lastChartMarkerId = null;
    this.haptics.resetPointerTracking();

    let isDoubleTap = false;
    if (allowDoubleTap) {
      isDoubleTap =
        now - this.lastTapMs <= DOUBLE_TAP_WINDOW_MS &&
        Math.hypot(clientX - this.lastTapX, clientY - this.lastTapY) <= DOUBLE_TAP_MAX_DIST_PX;
      this.lastTapMs = now;
      this.lastTapX = clientX;
      this.lastTapY = clientY;
    }

    // Refresh cached SVG & bottom dock rects once at gesture start so 120Hz moves avoid layout reads.
    this.cachedSvgRect = this.svgEl.getBoundingClientRect();
    this.svgRectDirty = false;
    if (this.cachedSvgRect.width > 0) {
      this.cachedSvgRectWidth = this.cachedSvgRect.width;
    }
    if (this.bottomDockEl) {
      const dockRect = this.bottomDockEl.getBoundingClientRect();
      this.cachedDockRect = dockRect.width > 0 && dockRect.height > 0 ? dockRect : null;
      this.dockRectDirty = false;
    } else {
      this.cachedDockRect = null;
      this.dockRectDirty = false;
    }

    this.processPointerSample(clientX, clientY, now, isDoubleTap);
  }

  private moveContact(clientX: number, clientY: number): void {
    if (!this.svgEl || !this.plate || this.disposed) {
      return;
    }
    this.processPointerSample(clientX, clientY, performance.now(), false);
  }

  private endActivePointerSession(options: {
    readonly clearLastSvgPoint: boolean;
    readonly flushTrace: boolean;
    readonly onlyEmitIfContactWasActive?: boolean;
  }): void {
    const hadActiveContact = this.isContactActive();
    const prevSvgPt = this.lastSvgPoint;
    this.releaseActivePointerCapture();
    this.activePointerId = null;
    this.externalHoverActive = false;

    this.cancelDwellTimers();
    this.clearMotionIdleTimer();
    this.audio.silenceContinuous();
    this.haptics.stop();
    this.smoothVelocityPxPerSec = 0;
    this.activeEdgeTier = null;
    this.activeEdgeContourId = null;
    this.pendingOuterEdgeHit = false;
    this.wasInsideDrawing = false;
    this.resetBottomDockHover();
    this.lastOuterAudioX = Number.NaN;
    this.lastOuterAudioY = Number.NaN;
    this.lastOuterAudioMs = 0;
    this.lastBezelEdge = null;
    this.lastChartProgress = null;
    this.lastChartRulerIndex = null;
    this.lastChartMarkerId = null;

    if (prevSvgPt && (!options.onlyEmitIfContactWasActive || hadActiveContact)) {
      this.emitInactivePointerFrame();
    }
    if (options.clearLastSvgPoint) {
      this.lastSvgPoint = null;
    }

    if (options.flushTrace) {
      this.flushTraceToStore();
    }
  }

  private endContact(): void {
    this.endActivePointerSession({ clearLastSvgPoint: false, flushTrace: true });
  }

  private onPointerDown(event: PointerEvent): void {
    if (this.multiTouchSuppressed || !this.svgEl || !this.plate || this.disposed) {
      return;
    }
    if (!Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) {
      return;
    }
    this.stopGuidedTour();
    if (this.activePointerId !== null && this.activePointerId !== event.pointerId) {
      return;
    }
    if (this.externalHoverActive) {
      this.externalHoverActive = false;
      this.lastTapMs = 0;
      this.endContact();
    }

    event.preventDefault();
    this.activePointerId = event.pointerId;
    try {
      this.svgEl.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic or unsupported pointer capture.
    }

    this.startContact(event.clientX, event.clientY, true);
  }

  private onPointerMove(event: PointerEvent): void {
    if (this.activePointerId !== event.pointerId || !this.svgEl || !this.plate || this.disposed) {
      return;
    }
    if (!Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) {
      return;
    }
    event.preventDefault();
    this.moveContact(event.clientX, event.clientY);
  }

  private onPointerUp(event: PointerEvent): void {
    if (this.activePointerId !== event.pointerId) {
      return;
    }
    this.endActivePointerSession({ clearLastSvgPoint: false, flushTrace: true });
  }

  private processPointerSample(
    clientX: number,
    clientY: number,
    nowMs: number,
    triggerDoubleTapDetail: boolean
  ): void {
    if (!this.svgEl || !this.plate) {
      return;
    }

    const dtSec = Math.max(0.004, (nowMs - this.lastSampleMs) / 1000);
    const distPx = Math.hypot(clientX - this.lastClientX, clientY - this.lastClientY);
    const instVel = distPx / dtSec;
    this.smoothVelocityPxPerSec =
      this.smoothVelocityPxPerSec * 0.65 + instVel * 0.35;
    this.lastClientX = clientX;
    this.lastClientY = clientY;
    this.lastSampleMs = nowMs;

    // 0. Tactile Talk-button dock seam (runs BEFORE bezel detection so sliding down onto the
    //    bottom voice bar silences the drawing cleanly and delivers the unmistakable dock cue).
    const dockRect = this.getDockRect();
    if (dockRect) {
      const withinDockX = clientX >= dockRect.left && clientX <= dockRect.right;
      const thresholdY = this.overBottomDock
        ? dockRect.top - DOCK_EXIT_HYSTERESIS_PX
        : dockRect.top;
      const isOverDock = withinDockX && clientY >= thresholdY && clientY <= dockRect.bottom + 24;

      if (isOverDock) {
        const dockPan =
          ((Math.min(dockRect.right, Math.max(dockRect.left, clientX)) - dockRect.left) /
            Math.max(1, dockRect.width) -
            0.5) *
          1.7;

        if (!this.overBottomDock) {
          this.overBottomDock = true;
          this.cancelDwellTimers();
          this.clearMotionIdleTimer();
          this.audio.silenceContinuous();
          this.activeEdgeTier = null;
          this.activeEdgeContourId = null;
          this.pendingOuterEdgeHit = false;
          this.wasInsideDrawing = false;
          this.lastBezelEdge = null;
          this.lastOuterAudioX = Number.NaN;
          this.lastOuterAudioY = Number.NaN;
          this.haptics.resetOuterRidgeTracking();
          this.haptics.resetRidgeStitch();
          this.haptics.resetDockGlideTracking(clientX, clientY);

          this.haptics.fireDockSeam(nowMs);
          if (!this.hapticsOnly && !this.muted) {
            this.audio.playDockTransition('enter', dockPan);
          }

          if (this.lastSvgPoint) {
            const vbNow = this.resolveActiveViewBox();
            this.callbacks.onPointerFrame?.({
              xNorm: Math.min(1, Math.max(0, (this.lastSvgPoint.x - vbNow.x) / Math.max(1, vbNow.width))),
              yNorm: Math.min(1, Math.max(0, (this.lastSvgPoint.y - vbNow.y) / Math.max(1, vbNow.height))),
              svgX: this.lastSvgPoint.x,
              svgY: this.lastSvgPoint.y,
              velocityPxPerSec: 0,
              active: false,
              regionId: undefined,
              hapticKind: this.lastHapticKind,
              nearEdge: false,
              edgeTier: null,
            });
          } else {
            this.callbacks.onPointerFrame?.({
              xNorm: 0.5,
              yNorm: 1,
              svgX: 0,
              svgY: 0,
              velocityPxPerSec: 0,
              active: false,
              regionId: undefined,
              hapticKind: this.lastHapticKind,
              nearEdge: false,
              edgeTier: null,
            });
          }
          this.callbacks.onBottomDockHoverChange?.(true);
        } else if (
          this.smoothVelocityPxPerSec >= TACTILE_CONSTANTS.MOTION_ACTIVE_MIN_PX_PER_SEC &&
          distPx >= 0.75
        ) {
          const glideFired = this.haptics.fireDockGlideTick(
            clientX,
            clientY,
            this.cachedPxPerMm,
            nowMs
          );
          if (glideFired && !this.hapticsOnly && !this.muted) {
            this.audio.playDockGlideTick(dockPan);
          }
        }
        return;
      }

      if (this.overBottomDock) {
        const exitPan =
          ((Math.min(dockRect.right, Math.max(dockRect.left, clientX)) - dockRect.left) /
            Math.max(1, dockRect.width) -
            0.5) *
          1.7;
        this.overBottomDock = false;
        this.haptics.resetDockGlideTracking();
        if (!this.hapticsOnly && !this.muted) {
          this.audio.playDockTransition('exit', exitPan);
        }
        this.callbacks.onBottomDockHoverChange?.(false);
      }
    }

    this.armMotionIdleTimer();

    const isBrailleMode = this.isBraillePlate();
    const isFrameDepth = this.tactileDepth === 'frame';
    const isFlowDepth = this.tactileDepth === 'flow';
    const isChartMode = this.plate.livingAid.mode === 'chart';

    const rect = this.getSvgRect();
    if (!rect) {
      return;
    }
    const bezelEdge = detectBezelEdge(clientX, clientY, rect);
    if (bezelEdge && bezelEdge !== this.lastBezelEdge) {
      this.lastBezelEdge = bezelEdge;
      if (!this.hapticsOnly && !this.muted) {
        if (isBrailleMode && isFlowDepth && (bezelEdge === 'right' || bezelEdge === 'left')) {
          this.audio.playBrailleCue('next', bezelEdge === 'right' ? 0.65 : -0.65);
        } else {
          this.audio.playFrameBump(bezelEdge);
        }
      }
      this.haptics.fireEdgeTick(0.65, 0.5, 22, nowMs);
      this.callbacks.onFrameBump?.(bezelEdge);
    } else if (!bezelEdge) {
      this.lastBezelEdge = null;
    }

    const svgPt = clientPointToSvgPoint(this.svgEl, clientX, clientY);
    if (!svgPt) {
      return;
    }

    const vb = this.resolveActiveViewBox();
    const xNorm = Math.min(1, Math.max(0, (svgPt.x - vb.x) / Math.max(1, vb.width)));
    const yNorm = Math.min(1, Math.max(0, (svgPt.y - vb.y) / Math.max(1, vb.height)));
    const pan = (xNorm - 0.5) * 1.7;
    const effectiveRectW = Math.max(1, rect.width || this.cachedSvgRectWidth);
    const effectiveRectH =
      rect.height > 0 ? rect.height : Math.max(1, effectiveRectW * (vb.height / Math.max(1, vb.width)));

    // Crisp zoom-compensated tactile corridors keeping constant physical millimeter sharpness (1x–8x).
    const corridors = computeZoomAdaptiveCorridors(
      vb,
      effectiveRectW,
      effectiveRectH,
      this.cachedPxPerMm,
      this.zoomFactor
    );
    const {
      edgeRailSvg,
      outerCorridorSvg,
      innerCorridorSvg,
      detailCorridorSvg,
      includeDetailContours,
      useVectorPrecision,
    } = corridors;

    const prevSvgPt = this.lastSvgPoint;
    const isIsolated = this.isolatedRegionId !== null;
    const edgeHit =
      isIsolated || isBrailleMode
        ? null
        : this.edgeIndex.hitTest(
            svgPt,
            outerCorridorSvg,
            innerCorridorSvg,
            prevSvgPt,
            includeDetailContours
              ? { includeDetailContours: true, detailCorridorSvg }
              : undefined
          );
    const hit: RaisedInkHit = this.semanticizer.hitTest(svgPt, edgeRailSvg, prevSvgPt);
    this.lastSvgPoint = svgPt;
    this.lastHapticKind = 'none';

    const hasFieldData = typeof hit.ridgeZone === 'string';
    const insideDrawing = hit.insideDrawing ?? Boolean(hit.region);
    const fieldRidgeZone: RidgeZone = hit.ridgeZone ?? (hit.onEdge ? 'ridge' : 'none');
    const fieldRidgeProximity =
      typeof hit.ridgeProximity === 'number' && Number.isFinite(hit.ridgeProximity)
        ? Math.min(1, Math.max(0, hit.ridgeProximity))
        : fieldRidgeZone === 'ridge'
          ? 1
          : 0;
    const fieldIsMajorWall = hit.isMajorWall ?? hit.onOuterEdge;

    const velocity = this.smoothVelocityPxPerSec;
    const velNorm = Math.min(1, velocity / 360);
    const isMoving =
      velocity >= TACTILE_CONSTANTS.MOTION_ACTIVE_MIN_PX_PER_SEC && distPx >= 0.75;

    // Blend 2-tier TactileEdgeIndex with true-ink TactileField coverage:
    // - During Single-Part Stencil isolation or Braille reading, rely strictly on TactileField.
    // - When zoomed >= 2.0x on indexed vector plates, rely strictly on exact infinite-resolution vector edgeHit
    //   distances instead of the fixed 256x256 overview raster so closely spaced details keep crisp silent gaps.
    // - At 1x–<2x full plate, combine TactileEdgeIndex (with anti-tunneling) + TactileField ridges.
    const hasIndexedContours =
      !isIsolated && !isBrailleMode && edgeHit !== null && this.edgeIndex.hasContours();
    const useVectorPrecisionZoom = hasIndexedContours && useVectorPrecision;
    const fieldOuterRidge =
      !useVectorPrecisionZoom && !isFrameDepth && fieldRidgeZone === 'ridge' && fieldIsMajorWall;
    const fieldInnerRidge =
      !useVectorPrecisionZoom && !isFrameDepth && fieldRidgeZone === 'ridge' && !fieldIsMajorWall;

    const onOuterEdge = isIsolated
      ? isFrameDepth
        ? hit.onOuterEdge
        : fieldOuterRidge
      : (hasIndexedContours ? edgeHit.onOuterEdge : hit.onOuterEdge) || fieldOuterRidge;
    const crossedOuter = hasIndexedContours ? edgeHit.crossedOuter : false;
    const onInnerEdge = isFrameDepth
      ? false
      : isIsolated
        ? fieldInnerRidge
        : (hasIndexedContours ? edgeHit.onInnerEdge : false) || fieldInnerRidge;
    const crossedInner = !isFrameDepth && hasIndexedContours ? edgeHit.crossedInner : false;
    const activeTierResult: TactileEdgeTier | null =
      onOuterEdge || crossedOuter ? 'outer' : onInnerEdge || crossedInner ? 'inner' : null;
    const activeContourId = hasIndexedContours ? edgeHit.contourId : null;

    // Anti-tunneling across adjacent Braille dots during rapid single-frame sweeps
    const minVbDim = Math.max(1, Math.min(vb.width, vb.height));
    let jumpedToNewBrailleDot = false;
    if (
      isBrailleMode &&
      onOuterEdge &&
      this.activeEdgeTier === 'outer' &&
      prevSvgPt !== null &&
      Math.hypot(svgPt.x - prevSvgPt.x, svgPt.y - prevSvgPt.y) > minVbDim * 0.09
    ) {
      const midHit = this.semanticizer.hitTest(
        { x: (prevSvgPt.x + svgPt.x) * 0.5, y: (prevSvgPt.y + svgPt.y) * 0.5 },
        edgeRailSvg
      );
      if (!midHit.onOuterEdge) {
        jumpedToNewBrailleDot = true;
      }
    }

    // Sub-millimeter center proximity in [0, 1] combining exact TactileEdgeIndex segment distance
    // with TactileField's true-ink distance field (or pure exact vector distance when zoomed >= 2.0x).
    const computeIndexedProximity = (distanceSvg: number, corridorSvg: number): number => {
      if (!Number.isFinite(distanceSvg) || corridorSvg <= 1e-4) {
        return 0;
      }
      return Math.max(0, Math.min(1, 1 - distanceSvg / corridorSvg));
    };

    const activeInnerCorridorSvg = edgeHit?.isDetailContour ? detailCorridorSvg : innerCorridorSvg;
    let centerProximity = useVectorPrecisionZoom ? 0 : fieldRidgeProximity;
    if (onOuterEdge) {
      if (hasIndexedContours && edgeHit.onOuterEdge) {
        const indexedOuterProx = computeIndexedProximity(edgeHit.outerDistanceSvg, outerCorridorSvg);
        centerProximity =
          !useVectorPrecisionZoom && hasFieldData
            ? Math.max(indexedOuterProx, fieldRidgeProximity)
            : indexedOuterProx;
      } else if (!hasFieldData) {
        centerProximity = 1;
      }
    } else if (onInnerEdge) {
      if (hasIndexedContours && edgeHit.onInnerEdge) {
        const indexedInnerProx = computeIndexedProximity(
          edgeHit.innerDistanceSvg,
          activeInnerCorridorSvg
        );
        centerProximity =
          !useVectorPrecisionZoom && hasFieldData
            ? Math.max(indexedInnerProx, fieldRidgeProximity)
            : indexedInnerProx;
      } else if (!hasFieldData) {
        centerProximity = 0.85;
      }
    } else if (crossedInner) {
      const crossedInnerProx = hasIndexedContours
        ? computeIndexedProximity(edgeHit.innerDistanceSvg, activeInnerCorridorSvg)
        : 0;
      centerProximity =
        !useVectorPrecisionZoom && hasFieldData
          ? Math.max(crossedInnerProx, fieldRidgeProximity)
          : crossedInnerProx;
    }

    const resolveTraceProximity = (
      vectorFloor: number,
      fieldFloor: number,
      fallback: number
    ): number => {
      if (useVectorPrecisionZoom) {
        return Math.max(vectorFloor, centerProximity);
      }
      if (hasFieldData) {
        return Math.max(fieldFloor, fieldRidgeProximity);
      }
      return fallback;
    };

    // 1. Chart Ruler Ticks (0%, 25%, 50%, 75%, 100%) across all depth layers on chart plates
    if (isChartMode) {
      this.processChartRulerTicks(svgPt.x, xNorm, pan, nowMs);
      if (isFlowDepth && this.plate.livingAid.comparisonMarkers.length > 0) {
        this.processChartComparisonMarkers(xNorm, pan, nowMs);
      }
    }

    // 2. SILENT OPEN SPACE + CENTER-WEIGHTED 2-TIER RAISED-WIRE HAPTICS & Y-PITCHED SPATIAL TRACE
    // Continuous fill friction & region-texture vibration remain disabled so blank paper stays dead-silent.
    if (onOuterEdge || crossedOuter) {
      if (this.activeEdgeTier !== 'outer' || jumpedToNewBrailleDot) {
        // Crossing INTO primary OUTER silhouette / major wall (or solid Braille dot dome)
        if (!this.hapticsOnly && !this.muted) {
          if (isBrailleMode) {
            this.audio.playRidgeCrossing(yNorm, pan, true, 1.0);
          } else {
            this.audio.playOuterEdgeContact(1.0, pan);
          }
        }
        const outerHitFired = this.haptics.fireOuterEdgeHit(nowMs);
        this.pendingOuterEdgeHit = onOuterEdge && !outerHitFired;
        this.haptics.resetOuterRidgeTracking(clientX, clientY);
        this.haptics.resetRidgeStitch(clientX, clientY);
        this.lastOuterAudioX = clientX;
        this.lastOuterAudioY = clientY;
        this.lastOuterAudioMs = nowMs;
      } else if (onOuterEdge && this.pendingOuterEdgeHit) {
        // Retry deferred outer wall hit once the 28ms shoulder-preemption window opens
        if (this.haptics.fireOuterEdgeHit(nowMs)) {
          this.pendingOuterEdgeHit = false;
          this.haptics.resetOuterRidgeTracking(clientX, clientY);
          this.haptics.resetRidgeStitch(clientX, clientY);
        }
      } else if (onOuterEdge && isMoving) {
        // Gliding continuously ALONG outer contour / across solid Braille dome: center-weighted crest pulses (<=15Hz)
        const ridgeHapticFired = this.haptics.fireOuterRidgePulse(
          clientX,
          clientY,
          this.cachedPxPerMm,
          nowMs,
          centerProximity
        );
        if (ridgeHapticFired) {
          this.haptics.resetRidgeStitch(clientX, clientY);
        }
        if (!isBrailleMode) {
          const ridgeSpacingPx = Math.max(
            OUTER_RIDGE_MIN_SPACING_PX,
            OUTER_RIDGE_AUDIO_SPACING_MM * this.cachedPxPerMm
          );
          const audioDist =
            Number.isFinite(this.lastOuterAudioX) && Number.isFinite(this.lastOuterAudioY)
              ? Math.hypot(clientX - this.lastOuterAudioX, clientY - this.lastOuterAudioY)
              : ridgeSpacingPx;
          if (
            !this.hapticsOnly &&
            !this.muted &&
            (ridgeHapticFired ||
              (audioDist >= ridgeSpacingPx &&
                nowMs - this.lastOuterAudioMs >= OUTER_RIDGE_AUDIO_MIN_INTERVAL_MS))
          ) {
            this.lastOuterAudioX = clientX;
            this.lastOuterAudioY = clientY;
            this.lastOuterAudioMs = nowMs;
            this.audio.playOuterRidgePulse(velNorm, pan);
          }
        }
      }
      if (!this.hapticsOnly && !this.muted) {
        const traceProx = resolveTraceProximity(0.35, 0.65, 0.9);
        this.audio.updateRidgeTrace(traceProx, yNorm, pan, isMoving ? velNorm : 0.28, true, true);
      }
      if (!onOuterEdge) {
        this.pendingOuterEdgeHit = false;
      }
      this.activeEdgeTier = onOuterEdge ? 'outer' : null;
      this.activeEdgeContourId = onOuterEdge ? activeContourId : null;
    } else if (onInnerEdge || crossedInner) {
      // Crossing an INNER structural, revealed detail line, or light empty Braille socket / divider
      this.pendingOuterEdgeHit = false;
      const switchedInnerContour =
        activeContourId !== null && activeContourId !== this.activeEdgeContourId;
      if (this.activeEdgeTier !== 'inner' || switchedInnerContour) {
        if (!this.hapticsOnly && !this.muted) {
          this.audio.playInnerEdgeTap(isBrailleMode ? 0.16 : 0.3, pan);
        }
        this.haptics.fireInnerEdgeTick(
          nowMs,
          isBrailleMode ? Math.min(0.32, centerProximity) : centerProximity
        );
        this.haptics.resetRidgeStitch(clientX, clientY);
      } else if (onInnerEdge && isMoving) {
        this.haptics.fireRidgeStitch(
          clientX,
          clientY,
          false,
          nowMs,
          isBrailleMode ? Math.min(0.28, centerProximity) : centerProximity,
          this.cachedPxPerMm
        );
      }
      if (!this.hapticsOnly && !this.muted) {
        if (isBrailleMode) {
          // Keep continuous Y-pitched trace silent on empty sockets so raised dots pop cleanly
          this.audio.silenceRidgeTrace();
        } else {
          const traceProx = resolveTraceProximity(0.3, 0.55, 0.8);
          this.audio.updateRidgeTrace(traceProx, yNorm, pan, isMoving ? velNorm : 0.28, false, true);
        }
      }
      this.haptics.resetOuterRidgeTracking();
      this.lastOuterAudioX = Number.NaN;
      this.lastOuterAudioY = Number.NaN;
      this.activeEdgeTier = onInnerEdge ? 'inner' : null;
      this.activeEdgeContourId = onInnerEdge ? activeContourId : null;
    } else if (
      !useVectorPrecisionZoom &&
      hasFieldData &&
      fieldRidgeZone === 'shoulder' &&
      ((!isFrameDepth && !isBrailleMode) || fieldIsMajorWall)
    ) {
      // Ridge SHOULDER drop-off: tapering gentle whispers while moving (silent when stationary or < 0.08);
      // activeEdgeTier stays null so stepping from shoulder onto the crest still triggers the punchy crest lock-in.
      this.pendingOuterEdgeHit = false;
      this.activeEdgeTier = null;
      this.activeEdgeContourId = null;
      this.haptics.resetOuterRidgeTracking();
      if (isMoving && fieldRidgeProximity >= 0.08) {
        this.haptics.fireRidgeStitch(
          clientX,
          clientY,
          fieldIsMajorWall,
          nowMs,
          fieldRidgeProximity,
          this.cachedPxPerMm
        );
      } else if (fieldRidgeProximity < 0.08) {
        this.haptics.resetRidgeStitch();
      }
      this.lastOuterAudioX = Number.NaN;
      this.lastOuterAudioY = Number.NaN;
      if (!this.hapticsOnly && !this.muted) {
        this.audio.updateRidgeTrace(
          fieldRidgeProximity,
          yNorm,
          pan,
          isMoving ? velNorm : 0.28,
          fieldIsMajorWall,
          true
        );
      }
    } else {
      // OPEN SPACE / QUIET INTERIOR: dead silence & zero vibration
      this.pendingOuterEdgeHit = false;
      this.activeEdgeTier = null;
      this.activeEdgeContourId = null;
      this.haptics.resetOuterRidgeTracking();
      this.haptics.resetRidgeStitch();
      this.lastOuterAudioX = Number.NaN;
      this.lastOuterAudioY = Number.NaN;
      this.audio.silenceSurfaceContinuous();
    }

    if (isFrameDepth) {
      if (!isChartMode) {
        this.audio.updateChartPitch(0, pan, false);
      }
      this.wasInsideDrawing = false;
      if (this.currentRegion !== null) {
        this.currentRegion = null;
        this.cancelDwellTimers();
        usePlateStore.getState().setActiveRegion(null);
        this.callbacks.onRegionChange?.(null);
      }
      if (isBrailleMode && triggerDoubleTapDetail && !this.hapticsOnly && !this.muted) {
        const doubleTapRegion = hit.region ?? this.resolveBrailleCellRegionAtPoint(svgPt, vb);
        if (doubleTapRegion) {
          this.cancelDwellTimers();
          this.lastSpokenLabelRegionId = doubleTapRegion.id;
          this.lastSpokenDetailRegionId = doubleTapRegion.id;
          this.lastAnnouncedRegionId = doubleTapRegion.id;
          this.lastRegionAnnounceMs = nowMs;
          const locale = this.getCurrentLocale();
          const spoken = this.formatBrailleRegionSpeech(doubleTapRegion, locale);
          this.callbacks.onRegionSpeak?.(doubleTapRegion, 'detail');
          void this.gradium.speak(spoken, locale, 'barge_in');
        }
      }
    } else {
      // 2b. Raised-Cutout Figure Step Transitions (blank paper <-> drawn figure)
      const stepInside = isBrailleMode ? insideDrawing && fieldIsMajorWall : insideDrawing;
      if (stepInside !== this.wasInsideDrawing) {
        if (!isBrailleMode || !stepInside) {
          if (!this.hapticsOnly && !this.muted) {
            this.audio.playStepTransition(stepInside ? 'enter' : 'exit', pan);
          }
          if (!isBrailleMode) {
            this.haptics.fireEdgeTick(0.32, 0.65, 9, nowMs, 'inner');
          }
        }
      }
      this.wasInsideDrawing = stepInside;

      // 3a. Acoustic Guitar / Plucked String crossings (always fire immediately even at high rake speed)
      if (hit.crossedStrings.length > 0) {
        for (const str of hit.crossedStrings) {
          if (!this.hapticsOnly && !this.muted) {
            this.audio.pluckString(str.noteHz, Math.max(0.4, velNorm), pan);
          }
          this.haptics.fireEdgeTick(0.88, 0.94, 12, nowMs, 'outer');
        }
      }

      // 3b. Line Chart continuous x-pitch sonification via sampleChartLutY
      if (isChartMode && this.plate.livingAid.chartLut.length > 0) {
        const lutY = sampleChartLutY(this.plate.livingAid.chartLut, svgPt.x);
        if (lutY !== null && !this.hapticsOnly && !this.muted) {
          const pitchNorm = 1 - Math.min(1, Math.max(0, (lutY - vb.y) / Math.max(1, vb.height)));
          this.audio.updateChartPitch(pitchNorm, pan, true);
        } else if (lutY === null) {
          this.audio.updateChartPitch(0, pan, false);
        }
      } else {
        this.audio.updateChartPitch(0, pan, false);
      }

      // 4. Hazard Pulse (hot mug / spillable object in Lens Lane 2)
      if (hit.nearHazard) {
        const severity = hit.region?.hazardLevel === 'caution' ? 'caution' : 'hot';
        if (
          !this.hapticsOnly &&
          !this.muted &&
          nowMs - this.lastHazardAudioMs >= TACTILE_CONSTANTS.TEXTURE_REPEAT_COOLDOWN_MS
        ) {
          this.lastHazardAudioMs = nowMs;
          this.audio.playHazardCue(severity, pan);
        }
        this.haptics.fireHazardPulse(severity, 0.94, nowMs);
      }

      // 5. Optional Sonoice Compass Sonar towards requested target region
      if (this.compassTargetId && !this.hapticsOnly && !this.muted) {
        const targetRegion = this.semanticizer.getRegionById(this.compassTargetId);
        if (targetRegion) {
          if (hit.region?.id === targetRegion.id) {
            this.compassTargetId = null;
          } else {
            const sonar = computeSonoiceSignal(svgPt, targetRegion.centroid, vb);
            const periodMs = 1_000 / sonar.rateHz;
            if (nowMs - this.lastSonarMs >= periodMs) {
              this.lastSonarMs = nowMs;
              this.audio.playSonarPing(sonar.proximity, sonar.pan);
            }
          }
        }
      }

      // 6. Discrete Region Transitions + Prompt Crisp Landmark Voice Naming
      const prevRegionId = this.currentRegion?.id ?? null;
      const nextRegionId = hit.region?.id ?? null;

      if (prevRegionId !== nextRegionId) {
        this.currentRegion = hit.region;
        this.cancelDwellTimers();
        this.lastSpokenLabelRegionId = null;
        this.lastSpokenDetailRegionId = null;

        // Discrete cold-path update ONLY on region boundary transition
        usePlateStore.getState().setActiveRegion(nextRegionId);
        this.callbacks.onRegionChange?.(hit.region);

        // Instant barge-in stop if finger sweeps away from previous landmark to another
        if (!this.hapticsOnly && prevRegionId !== null && nextRegionId !== null) {
          this.gradium.stopSpeech();
        }
      }

      const doubleTapRegion = isBrailleMode
        ? (hit.region ?? this.resolveBrailleCellRegionAtPoint(svgPt, vb))
        : hit.region;

      if (triggerDoubleTapDetail && doubleTapRegion && !this.hapticsOnly && !this.muted) {
        this.cancelDwellTimers();
        this.lastSpokenLabelRegionId = doubleTapRegion.id;
        this.lastSpokenDetailRegionId = doubleTapRegion.id;
        this.lastAnnouncedRegionId = doubleTapRegion.id;
        this.lastRegionAnnounceMs = nowMs;
        const locale = this.getCurrentLocale();
        const detail = isBrailleMode
          ? this.formatBrailleRegionSpeech(doubleTapRegion, locale)
          : this.formatRegionDetailSpeech(doubleTapRegion, locale);
        this.callbacks.onRegionSpeak?.(doubleTapRegion, 'detail');
        void this.gradium.speak(detail, locale, 'barge_in');
      } else if (hit.region && !this.hapticsOnly && !this.muted) {
        if (isBrailleMode) {
          // Anti-spoiler Braille gate: cancel dwell on any sweep; only allow calm 900 ms stationary dwell.
          if (velocity > BRAILLE_STATIONARY_MAX_VELOCITY_PX_PER_SEC) {
            this.cancelDwellTimers();
          } else {
            this.scheduleRegionDwellSpeech(hit.region, velocity);
          }
        } else if (velocity > FAST_SWEEP_SILENCE_VELOCITY_PX_PER_SEC) {
          // Fast sweep (> 360 px/s): ZERO TTS — sharp outer/inner haptics + raised-wire audio only
          this.cancelDwellTimers();
        } else {
          if (velocity >= DETAIL_TRACE_MAX_VELOCITY_PX_PER_SEC && this.tier3Timer !== null) {
            window.clearTimeout(this.tier3Timer);
            this.tier3Timer = null;
          }
          if (velocity <= PROMPT_LABEL_MAX_VELOCITY_PX_PER_SEC) {
            // Prompt landmark label (<= 300 px/s, 55 ms debounce) + slow trace/dwell (< 175 px/s, 650 ms detail)
            this.scheduleRegionDwellSpeech(hit.region, velocity);
          }
        }
      }
    }

    // 7. Imperative WonderLog (throttled ~30Hz, zero React re-renders)
    if (this.traceStartMs === 0) {
      this.traceStartMs = nowMs;
    }
    if (nowMs - this.lastTracePushMs >= TRACE_SAMPLE_INTERVAL_MS) {
      this.lastTracePushMs = nowMs;
      const point: WonderTracePoint = {
        tMs: Math.round(nowMs - this.traceStartMs),
        xNorm: Number(xNorm.toFixed(4)),
        yNorm: Number(yNorm.toFixed(4)),
        regionId: isFrameDepth ? undefined : hit.region?.id,
        hapticKind: this.lastHapticKind,
      };
      if (this.traceLog.length >= MAX_INTERNAL_TRACE_POINTS) {
        this.traceLog.shift();
      }
      this.traceLog.push(point);
    }

    // 8. Imperative telemetry callback (zero React setState on pointermove)
    this.callbacks.onPointerFrame?.({
      xNorm,
      yNorm,
      svgX: svgPt.x,
      svgY: svgPt.y,
      velocityPxPerSec: Math.round(velocity),
      active: true,
      regionId: isFrameDepth ? undefined : hit.region?.id,
      hapticKind: this.lastHapticKind,
      nearEdge: activeTierResult !== null || bezelEdge !== null,
      edgeTier: activeTierResult,
    });
  }

  private processChartRulerTicks(
    svgX: number,
    xNorm: number,
    pan: number,
    nowMs: number
  ): void {
    if (!this.plate) {
      return;
    }
    const lut = this.plate.livingAid.chartLut;
    let progress = xNorm;
    if (lut.length >= 2) {
      const first = lut.at(0);
      const last = lut.at(-1);
      if (first && last && last.x > first.x) {
        progress = Math.min(1, Math.max(0, (svgX - first.x) / (last.x - first.x)));
      }
    }

    const prev = this.lastChartProgress;
    this.lastChartProgress = progress;

    let triggeredIndex: number | null = null;
    let kind: 'quarter' | 'origin' | 'peak' | null = null;

    if (progress <= 0.04 && (prev === null || prev > 0.04)) {
      triggeredIndex = 0;
      kind = 'origin';
    } else if (progress >= 0.96 && (prev === null || prev < 0.96)) {
      triggeredIndex = 4;
      kind = 'peak';
    } else if (prev !== null) {
      for (let i = 0; i < CHART_RULER_QUARTER_MARKS.length; i += 1) {
        const mark = CHART_RULER_QUARTER_MARKS.at(i)!;
        const crossed = (prev < mark && progress >= mark) || (prev > mark && progress <= mark);
        if (crossed) {
          triggeredIndex = i + 1;
          kind = 'quarter';
          break;
        }
      }
    }

    if (
      triggeredIndex === null ||
      kind === null ||
      triggeredIndex === this.lastChartRulerIndex ||
      nowMs - this.lastChartRulerTickMs < CHART_RULER_LOCKOUT_MS
    ) {
      // Clear lastChartRulerIndex once finger moves clearly off the last landmark
      if (this.lastChartRulerIndex !== null) {
        const anchorPos = this.lastChartRulerIndex * 0.25;
        if (Math.abs(progress - anchorPos) > 0.05) {
          this.lastChartRulerIndex = null;
        }
      }
      return;
    }

    this.lastChartRulerIndex = triggeredIndex;
    this.lastChartRulerTickMs = nowMs;

    if (!this.hapticsOnly && !this.muted) {
      this.audio.playChartRulerTick(kind, pan);
    }
    this.haptics.fireEdgeTick(
      kind === 'quarter' ? 0.42 : 0.62,
      kind === 'peak' ? 0.9 : 0.7,
      10,
      nowMs
    );
  }

  private processChartComparisonMarkers(xNorm: number, pan: number, nowMs: number): void {
    if (!this.plate) {
      return;
    }
    let matchedId: string | null = null;
    for (const marker of this.plate.livingAid.comparisonMarkers) {
      if (Math.abs(xNorm - marker.xNorm) <= 0.032) {
        matchedId = marker.id;
        break;
      }
    }

    if (!matchedId) {
      this.lastChartMarkerId = null;
      return;
    }
    if (
      matchedId === this.lastChartMarkerId ||
      nowMs - this.lastChartMarkerMs < CHART_MARKER_LOCKOUT_MS
    ) {
      return;
    }

    this.lastChartMarkerId = matchedId;
    this.lastChartMarkerMs = nowMs;
    if (!this.hapticsOnly && !this.muted) {
      this.audio.playVerifyBeacon(pan);
    }
    this.haptics.fireEdgeTick(0.56, 0.72, 12, nowMs);
  }

  private scheduleRegionDwellSpeech(region: SemanticRegion, currentVelocityPxPerSec: number): void {
    const regionId = region.id;
    // Skip generic auto-indexed fallback regions so voice announcements stay calm and meaningful.
    const isExplicitLandmark =
      this.plate?.livingAid.regions.some((r) => r.id === regionId) ?? false;
    if (!isExplicitLandmark && regionId.startsWith('geom-')) {
      return;
    }

    if (this.isBraillePlate()) {
      // Anti-spoiler gate: NEVER schedule 55 ms auto-label speech while sweeping Braille dots.
      // Speak cell label + dot numbers ONLY after a calm 900 ms stationary dwell (or double-tap).
      if (
        this.tier3Timer === null &&
        this.lastSpokenDetailRegionId !== regionId &&
        currentVelocityPxPerSec <= BRAILLE_STATIONARY_MAX_VELOCITY_PX_PER_SEC
      ) {
        this.tier3Timer = window.setTimeout(() => {
          this.tier3Timer = null;
          if (
            this.disposed ||
            this.hapticsOnly ||
            this.muted ||
            this.tactileDepth === 'frame' ||
            this.activePointerId === null ||
            this.currentRegion?.id !== regionId ||
            this.smoothVelocityPxPerSec > BRAILLE_STATIONARY_MAX_VELOCITY_PX_PER_SEC
          ) {
            return;
          }
          this.lastSpokenLabelRegionId = regionId;
          this.lastSpokenDetailRegionId = regionId;
          this.lastAnnouncedRegionId = regionId;
          this.lastRegionAnnounceMs = performance.now();
          const locale = this.getCurrentLocale();
          const spoken = this.formatBrailleRegionSpeech(region, locale);
          this.callbacks.onRegionSpeak?.(region, 'detail');
          void this.gradium.speak(spoken, locale, 'barge_in');
        }, BRAILLE_STATIONARY_DWELL_MS);
      }
      return;
    }

    if (
      this.tier2Timer === null &&
      this.lastSpokenLabelRegionId !== regionId &&
      currentVelocityPxPerSec <= PROMPT_LABEL_MAX_VELOCITY_PX_PER_SEC
    ) {
      const elapsedSinceLast = performance.now() - this.lastRegionAnnounceMs;
      const delayMs = Math.max(
        PROMPT_LABEL_DWELL_MS,
        Math.ceil(Math.max(0, REGION_ANNOUNCE_COOLDOWN_MS - elapsedSinceLast))
      );
      this.tier2Timer = window.setTimeout(() => {
        this.tier2Timer = null;
        const nowMs = performance.now();
        if (
          this.disposed ||
          this.hapticsOnly ||
          this.muted ||
          this.tactileDepth === 'frame' ||
          !this.isContactActive() ||
          this.currentRegion?.id !== regionId ||
          this.smoothVelocityPxPerSec > PROMPT_LABEL_MAX_VELOCITY_PX_PER_SEC ||
          nowMs - this.lastRegionAnnounceMs < REGION_ANNOUNCE_COOLDOWN_MS ||
          (this.lastAnnouncedRegionId === regionId &&
            nowMs - this.lastRegionAnnounceMs < SAME_REGION_REANNOUNCE_COOLDOWN_MS)
        ) {
          return;
        }
        this.lastSpokenLabelRegionId = regionId;
        this.lastAnnouncedRegionId = regionId;
        this.lastRegionAnnounceMs = nowMs;
        const locale = this.getCurrentLocale();
        const label = this.getRegionLabel(region, locale);
        this.callbacks.onRegionSpeak?.(region, 'label');
        void this.gradium.speak(label, locale, 'barge_in');
      }, delayMs);
    }

    if (
      this.tier3Timer === null &&
      this.lastSpokenDetailRegionId !== regionId &&
      currentVelocityPxPerSec < DETAIL_TRACE_MAX_VELOCITY_PX_PER_SEC
    ) {
      this.tier3Timer = window.setTimeout(() => {
        this.tier3Timer = null;
        if (
          this.disposed ||
          this.hapticsOnly ||
          this.muted ||
          this.tactileDepth === 'frame' ||
          !this.isContactActive() ||
          this.currentRegion?.id !== regionId ||
          this.smoothVelocityPxPerSec >= DETAIL_TRACE_MAX_VELOCITY_PX_PER_SEC
        ) {
          return;
        }
        this.lastSpokenLabelRegionId = regionId;
        this.lastSpokenDetailRegionId = regionId;
        this.lastAnnouncedRegionId = regionId;
        this.lastRegionAnnounceMs = performance.now();
        const locale = this.getCurrentLocale();
        const detail = this.formatRegionDetailSpeech(region, locale);
        this.callbacks.onRegionSpeak?.(region, 'detail');
        void this.gradium.speak(detail, locale, 'barge_in');
      }, DETAIL_DWELL_MS);
    }
  }
}
