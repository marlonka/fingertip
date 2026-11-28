import {
  TACTILE_CONSTANTS,
  sampleChartLutY,
  type AppLocale,
  type HapticTelemetryKind,
  type SemanticRegion,
  type SvgPoint,
  type TactilePlate,
} from '@fingertip/shared';
import { useA11yStore } from '../state/a11yStore';
import { usePlateStore, type WonderTracePoint } from '../state/plateStore';
import { GradiumClient, type WordTiming } from './gradiumClient';
import { HapticScheduler } from './hapticScheduler';
import type { TactileHapticsPluginInterface } from './nativeHapticsTypes';
import {
  computeEdgeRailHalfWidthSvg,
  computeSonoiceSignal,
  detectBezelEdge,
  formatCompassHint,
  type FrameEdge,
} from './orientationAids';
import {
  SvgSemanticizer,
  clientPointToSvgPoint,
  getActiveSvgViewBox,
} from './svgSemanticizer';
import { TactileAudioEngine } from './tactileAudio';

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
}

export interface TactileSessionCallbacks {
  onPointerFrame?: (t: TactilePointerTelemetry) => void;
  onRegionChange?: (r: SemanticRegion | null) => void;
  onRegionSpeak?: (r: SemanticRegion, tier: 'label' | 'detail') => void;
  onHapticEvent?: (kind: HapticTelemetryKind, intensity: number) => void;
  onFrameBump?: (edge: 'left' | 'right' | 'top' | 'bottom') => void;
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

/**
 * 120Hz imperative tactile session controller (ZERO React re-renders on hot path).
 * Coordinates zoom-proof SVG hit-testing, RBush spatial lookup, 3-tier velocity-gated
 * Gradium voice narration, <10ms AudioWorklet friction, Fourier timbre, Karplus-Strong
 * strings, chart LUT sonification, cardiac pacemaker, and <=15Hz native/web haptics.
 */
export class TactileSessionController {
  private readonly callbacks: TactileSessionCallbacks;
  private readonly semanticizer = new SvgSemanticizer();
  private readonly audio = new TactileAudioEngine();
  private readonly haptics: HapticScheduler;
  private readonly gradium: GradiumClient;

  private svgEl: SVGSVGElement | null = null;
  private plate: TactilePlate | null = null;
  private hapticsOnly: boolean;
  private muted = false;
  private bpm: number = TACTILE_CONSTANTS.RESTING_BPM;
  private deviceShortEdgeMm: number = TACTILE_CONSTANTS.DEFAULT_MOBILE_SHORT_EDGE_MM;
  private disposed = false;

  // Imperative 120Hz pointer state (never triggers React state updates)
  private activePointerId: number | null = null;
  private lastClientX = 0;
  private lastClientY = 0;
  private lastSampleMs = 0;
  private lastSvgPoint: SvgPoint | null = null;
  private smoothVelocityPxPerSec = 0;
  private currentRegion: SemanticRegion | null = null;
  private wasOnEdge = false;
  private lastBezelEdge: FrameEdge | null = null;
  private lastHapticKind: HapticTelemetryKind = 'none';

  // 3-tier anti-chatter dwell timers, motion idle decay & double-tap tracker
  private tier2Timer: number | null = null;
  private tier3Timer: number | null = null;
  private motionIdleTimer: number | null = null;
  private lastSpokenLabelRegionId: string | null = null;
  private lastSpokenDetailRegionId: string | null = null;
  private lastHazardAudioMs = Number.NEGATIVE_INFINITY;
  private lastTapMs = 0;
  private lastTapX = 0;
  private lastTapY = 0;

  // Cardiac pacemaker & Sonoice compass timers
  private cardiacTimer: number | null = null;
  private compassTargetId: string | null = null;
  private lastSonarMs = 0;

  // Imperative WonderLog (flushed to cold Zustand store only on pointerup / detach)
  private traceLog: WonderTracePoint[] = [];
  private traceStartMs = 0;
  private lastTracePushMs = 0;

  // Bound DOM listeners for deterministic detach
  private readonly handlePointerDownBound: (e: PointerEvent) => void;
  private readonly handlePointerMoveBound: (e: PointerEvent) => void;
  private readonly handlePointerUpBound: (e: PointerEvent) => void;
  private readonly handleContextMenuBound: (e: Event) => void;

  constructor(options: TactileSessionControllerOptions = {}) {
    this.callbacks = options.callbacks ?? {};
    this.hapticsOnly = Boolean(options.hapticsOnly);
    this.deviceShortEdgeMm = useA11yStore.getState().deviceShortEdgeMm;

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

    this.handlePointerDownBound = (e) => this.onPointerDown(e);
    this.handlePointerMoveBound = (e) => this.onPointerMove(e);
    this.handlePointerUpBound = (e) => this.onPointerUp(e);
    this.handleContextMenuBound = (e) => e.preventDefault();
  }

  async unlockAudio(): Promise<void> {
    if (this.disposed) {
      return;
    }
    if (!this.hapticsOnly) {
      await this.audio.unlock();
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
    this.bpm = plate.livingAid.baseBpm ?? TACTILE_CONSTANTS.RESTING_BPM;
    this.semanticizer.build(svgEl, plate);

    svgEl.addEventListener('pointerdown', this.handlePointerDownBound, { passive: false });
    svgEl.addEventListener('pointermove', this.handlePointerMoveBound, { passive: false });
    svgEl.addEventListener('pointerup', this.handlePointerUpBound);
    svgEl.addEventListener('pointercancel', this.handlePointerUpBound);
    svgEl.addEventListener('pointerleave', this.handlePointerUpBound);
    svgEl.addEventListener('contextmenu', this.handleContextMenuBound);

    if (plate.livingAid.mode === 'cardiac') {
      this.startCardiacPacemaker();
    }
  }

  detach(): void {
    this.cancelDwellTimers();
    this.clearMotionIdleTimer();
    this.stopCardiacPacemaker();
    this.audio.silenceContinuous();
    this.haptics.stop();
    this.flushTraceToStore();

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
    this.activePointerId = null;
    this.lastSvgPoint = null;
    this.currentRegion = null;
    this.lastSpokenLabelRegionId = null;
    this.lastSpokenDetailRegionId = null;
    this.lastHazardAudioMs = Number.NEGATIVE_INFINITY;
    this.wasOnEdge = false;
    this.lastBezelEdge = null;
    this.semanticizer.clear();
  }

  setBpm(bpm: number): void {
    const clamped = Number.isFinite(bpm)
      ? Math.round(Math.min(220, Math.max(40, bpm)))
      : TACTILE_CONSTANTS.RESTING_BPM;
    if (this.bpm === clamped) {
      return;
    }
    this.bpm = clamped;
    usePlateStore.getState().setActiveBpm(clamped);
    if (this.plate?.livingAid.mode === 'cardiac') {
      this.startCardiacPacemaker();
    }
  }

  setHapticsOnly(v: boolean): void {
    this.hapticsOnly = Boolean(v);
    if (this.hapticsOnly) {
      this.audio.silenceContinuous();
      this.gradium.stopSpeech();
    }
  }

  setMuted(v: boolean): void {
    this.muted = Boolean(v);
    this.audio.setMuted(this.muted);
    this.gradium.setMuted(this.muted);
  }

  setDeviceShortEdgeMm(mm: number): void {
    if (Number.isFinite(mm) && mm >= 40 && mm <= 260) {
      this.deviceShortEdgeMm = mm;
    }
  }

  async speakText(
    text: string,
    locale: AppLocale,
    priority: 'barge_in' | 'queue' = 'barge_in'
  ): Promise<void> {
    if (this.hapticsOnly || this.muted || this.disposed) {
      return;
    }
    await this.unlockAudio();
    await this.gradium.speak(text, locale, priority);
  }

  stopSpeech(): void {
    this.cancelDwellTimers();
    this.gradium.stopSpeech();
  }

  async startHoldToAsk(locale: AppLocale, keywords?: string[]): Promise<void> {
    if (this.disposed) {
      return;
    }
    await this.unlockAudio();
    const plateKeywords = this.semanticizer.getKeywords();
    const merged = keywords && keywords.length > 0 ? [...keywords, ...plateKeywords] : [...plateKeywords];
    await this.gradium.startHoldToAsk(locale, merged);
  }

  async stopHoldToAsk(): Promise<string> {
    return this.gradium.stopHoldToAsk();
  }

  getTraceLog(): readonly WonderTracePoint[] {
    return this.traceLog;
  }

  clearTraceLog(): void {
    this.traceLog = [];
    this.traceStartMs = 0;
    this.lastTracePushMs = 0;
    usePlateStore.getState().clearTraceLog();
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

  dispose(): void {
    this.disposed = true;
    this.detach();
    this.gradium.dispose();
    this.audio.dispose();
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

  private cancelDwellTimers(): void {
    if (this.tier2Timer !== null) {
      window.clearTimeout(this.tier2Timer);
      this.tier2Timer = null;
    }
    if (this.tier3Timer !== null) {
      window.clearTimeout(this.tier3Timer);
      this.tier3Timer = null;
    }
  }

  private clearMotionIdleTimer(): void {
    if (this.motionIdleTimer !== null) {
      window.clearTimeout(this.motionIdleTimer);
      this.motionIdleTimer = null;
    }
  }

  private armMotionIdleTimer(): void {
    this.clearMotionIdleTimer();
    this.motionIdleTimer = window.setTimeout(() => {
      this.motionIdleTimer = null;
      if (this.disposed || this.activePointerId === null) {
        return;
      }
      this.smoothVelocityPxPerSec = 0;
      if (!this.hapticsOnly && !this.muted) {
        if (this.plate?.livingAid.mode === 'chart') {
          this.audio.silenceSurfaceContinuous();
        } else {
          this.audio.silenceContinuous();
        }
        if (this.currentRegion) {
          this.scheduleRegionDwellSpeech(this.currentRegion);
        }
      }
    }, 70);
  }

  private startCardiacPacemaker(): void {
    this.stopCardiacPacemaker();
    const intervalMs = Math.max(280, Math.round(60_000 / this.bpm));
    this.cardiacTimer = window.setInterval(() => {
      if (this.disposed || !this.plate || this.plate.livingAid.mode !== 'cardiac') {
        return;
      }
      // Pulse whenever fingertip is resting on plate or when exploring cardiac specimen
      if (this.activePointerId !== null) {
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

  private onPointerDown(event: PointerEvent): void {
    if (!this.svgEl || !this.plate || this.disposed) {
      return;
    }
    if (this.activePointerId !== null && this.activePointerId !== event.pointerId) {
      return;
    }

    event.preventDefault();
    this.activePointerId = event.pointerId;
    try {
      this.svgEl.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic or unsupported pointer capture.
    }

    void this.unlockAudio();

    const now = performance.now();
    this.lastClientX = event.clientX;
    this.lastClientY = event.clientY;
    this.lastSampleMs = now;
    this.smoothVelocityPxPerSec = 0;
    this.wasOnEdge = false;
    this.lastBezelEdge = null;
    this.lastSvgPoint = null;
    this.haptics.resetPointerTracking();

    const isDoubleTap =
      now - this.lastTapMs <= DOUBLE_TAP_WINDOW_MS &&
      Math.hypot(event.clientX - this.lastTapX, event.clientY - this.lastTapY) <= DOUBLE_TAP_MAX_DIST_PX;
    this.lastTapMs = now;
    this.lastTapX = event.clientX;
    this.lastTapY = event.clientY;

    this.processPointerSample(event.clientX, event.clientY, now, isDoubleTap);
  }

  private onPointerMove(event: PointerEvent): void {
    if (this.activePointerId !== event.pointerId || !this.svgEl || !this.plate || this.disposed) {
      return;
    }
    event.preventDefault();
    this.processPointerSample(event.clientX, event.clientY, performance.now(), false);
  }

  private onPointerUp(event: PointerEvent): void {
    if (this.activePointerId !== event.pointerId) {
      return;
    }
    if (this.svgEl) {
      try {
        if (this.svgEl.hasPointerCapture(event.pointerId)) {
          this.svgEl.releasePointerCapture(event.pointerId);
        }
      } catch {
        // Ignore release error.
      }
    }

    this.activePointerId = null;
    this.cancelDwellTimers();
    this.clearMotionIdleTimer();
    this.audio.silenceContinuous();
    this.haptics.stop();
    this.wasOnEdge = false;
    this.lastBezelEdge = null;

    if (this.lastSvgPoint && this.svgEl && this.plate) {
      const vb = getActiveSvgViewBox(this.svgEl, this.plate.viewBox);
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
      });
    }

    this.flushTraceToStore();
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
    this.armMotionIdleTimer();

    const rect = this.svgEl.getBoundingClientRect();
    const bezelEdge = detectBezelEdge(clientX, clientY, rect);
    if (bezelEdge && bezelEdge !== this.lastBezelEdge) {
      this.lastBezelEdge = bezelEdge;
      if (!this.hapticsOnly && !this.muted) {
        this.audio.playFrameBump(bezelEdge);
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

    const vb = getActiveSvgViewBox(this.svgEl, this.plate.viewBox);
    const xNorm = Math.min(1, Math.max(0, (svgPt.x - vb.x) / Math.max(1, vb.width)));
    const yNorm = Math.min(1, Math.max(0, (svgPt.y - vb.y) / Math.max(1, vb.height)));
    const pan = (xNorm - 0.5) * 1.7;
    const edgeRailSvg = computeEdgeRailHalfWidthSvg(
      rect.width,
      vb.width,
      this.deviceShortEdgeMm
    );

    const hit = this.semanticizer.hitTest(svgPt, edgeRailSvg, this.lastSvgPoint);
    this.lastSvgPoint = svgPt;
    this.lastHapticKind = 'none';

    const velocity = this.smoothVelocityPxPerSec;
    const velNorm = Math.min(1, velocity / 360);

    // 1. Acoustic Guitar / Plucked String crossings (always fire immediately even at high rake speed)
    if (hit.crossedStrings.length > 0) {
      for (const str of hit.crossedStrings) {
        if (!this.hapticsOnly && !this.muted) {
          this.audio.pluckString(str.noteHz, Math.max(0.4, velNorm), pan);
        }
        this.haptics.fireEdgeTick(0.88, 0.94, 12, nowMs);
      }
    }

    // 2. Line Chart continuous x-pitch sonification via sampleChartLutY
    const isChartMode = this.plate.livingAid.mode === 'chart';
    if (isChartMode && this.plate.livingAid.chartLut.length > 0) {
      const lutY = sampleChartLutY(this.plate.livingAid.chartLut, svgPt.x);
      if (lutY !== null && !this.hapticsOnly && !this.muted) {
        const pitchNorm = 1 - Math.min(1, Math.max(0, (lutY - vb.y) / Math.max(1, vb.height)));
        this.audio.updateChartPitch(pitchNorm, pan, true);
      } else if (lutY === null) {
        this.audio.updateChartPitch(0, pan, false);
      }
    }

    // 3. Structural Edge Crossing (AudioWorklet/Woodblock FIRST <10ms, then LRA/CoreHaptics <=15Hz)
    if (hit.onEdge && !this.wasOnEdge) {
      if (!this.hapticsOnly && !this.muted) {
        this.audio.playEdgeTick(0.75 + velNorm * 0.25, pan);
        if (hit.contourKey && hit.contourPoints) {
          this.audio.triggerContourAccent(hit.contourKey, hit.contourPoints, pan);
        }
      }
      this.haptics.fireEdgeTick(0.85, 0.88, 15, nowMs);
    }
    this.wasOnEdge = hit.onEdge;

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

    // 5. Continuous Material Friction + Fourier Contour Timbre + Region Texture Haptics
    const isMoving = velocity >= TACTILE_CONSTANTS.MOTION_ACTIVE_MIN_PX_PER_SEC;
    if (hit.region) {
      if (!this.hapticsOnly && !this.muted) {
        this.audio.updateFriction(hit.region.material, isMoving ? velocity : 0, pan, isMoving);
        if (isMoving && hit.contourKey && hit.contourPoints) {
          this.audio.updateContourTimbre(hit.contourKey, hit.contourPoints, velNorm, pan);
        } else {
          this.audio.silenceContourTimbre();
        }
      }

      if (isMoving) {
        this.haptics.fireRegionTexture(hit.region.material, clientX, clientY, velNorm, nowMs);
      }
    } else if (isChartMode) {
      this.audio.silenceSurfaceContinuous();
    } else {
      this.audio.silenceContinuous();
    }

    // 6. Optional Sonoice Compass Sonar towards requested target region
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

    // 7. Discrete Region Transitions + 3-Tier Velocity-Gated Anti-Chatter Speech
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

      // Instant barge-in stop if finger sweeps away from previous region
      if (!this.hapticsOnly && prevRegionId !== null) {
        this.gradium.stopSpeech();
      }
    }

    if (triggerDoubleTapDetail && hit.region && !this.hapticsOnly && !this.muted) {
      this.cancelDwellTimers();
      this.lastSpokenLabelRegionId = hit.region.id;
      this.lastSpokenDetailRegionId = hit.region.id;
      const locale = this.getCurrentLocale();
      const detail = this.getRegionDescription(hit.region, locale);
      this.callbacks.onRegionSpeak?.(hit.region, 'detail');
      void this.gradium.speak(detail, locale, 'barge_in');
    } else if (hit.region && !this.hapticsOnly && !this.muted) {
      if (velocity > TACTILE_CONSTANTS.FAST_SWEEP_SILENCE_PX_PER_SEC) {
        // Tier 1 Fast Sweep (> 180 px/s): ZERO TTS — haptics + non-speech audio only
        this.cancelDwellTimers();
      } else if (velocity < TACTILE_CONSTANTS.SLOW_SPEAK_MAX_PX_PER_SEC) {
        // Tier 2 Label (150ms dwell) + Tier 3 Deep Explain (850ms dwell)
        this.scheduleRegionDwellSpeech(hit.region);
      }
    }

    // 8. Imperative WonderLog (throttled ~30Hz, zero React re-renders)
    if (this.traceStartMs === 0) {
      this.traceStartMs = nowMs;
    }
    if (nowMs - this.lastTracePushMs >= TRACE_SAMPLE_INTERVAL_MS) {
      this.lastTracePushMs = nowMs;
      const point: WonderTracePoint = {
        tMs: Math.round(nowMs - this.traceStartMs),
        xNorm: Number(xNorm.toFixed(4)),
        yNorm: Number(yNorm.toFixed(4)),
        regionId: hit.region?.id,
        hapticKind: this.lastHapticKind,
      };
      if (this.traceLog.length >= MAX_INTERNAL_TRACE_POINTS) {
        this.traceLog.shift();
      }
      this.traceLog.push(point);
    }

    // 9. Zero-alloc imperative telemetry callback (used by raycastShadow, loupe & /experience WS)
    this.callbacks.onPointerFrame?.({
      xNorm,
      yNorm,
      svgX: svgPt.x,
      svgY: svgPt.y,
      velocityPxPerSec: Math.round(velocity),
      active: true,
      regionId: hit.region?.id,
      hapticKind: this.lastHapticKind,
      nearEdge: hit.onEdge || bezelEdge !== null,
    });
  }

  private scheduleRegionDwellSpeech(region: SemanticRegion): void {
    const regionId = region.id;
    if (this.tier2Timer === null && this.lastSpokenLabelRegionId !== regionId) {
      this.tier2Timer = window.setTimeout(() => {
        this.tier2Timer = null;
        if (
          this.disposed ||
          this.hapticsOnly ||
          this.muted ||
          this.activePointerId === null ||
          this.currentRegion?.id !== regionId ||
          this.smoothVelocityPxPerSec >= TACTILE_CONSTANTS.SLOW_SPEAK_MAX_PX_PER_SEC
        ) {
          return;
        }
        this.lastSpokenLabelRegionId = regionId;
        const locale = this.getCurrentLocale();
        const label = this.getRegionLabel(region, locale);
        this.callbacks.onRegionSpeak?.(region, 'label');
        void this.gradium.speak(label, locale, 'barge_in');
      }, TACTILE_CONSTANTS.TIER2_NAME_DWELL_MS);
    }

    if (this.tier3Timer === null && this.lastSpokenDetailRegionId !== regionId) {
      this.tier3Timer = window.setTimeout(() => {
        this.tier3Timer = null;
        if (
          this.disposed ||
          this.hapticsOnly ||
          this.muted ||
          this.activePointerId === null ||
          this.currentRegion?.id !== regionId ||
          this.smoothVelocityPxPerSec >= TACTILE_CONSTANTS.SLOW_SPEAK_MAX_PX_PER_SEC
        ) {
          return;
        }
        this.lastSpokenLabelRegionId = regionId;
        this.lastSpokenDetailRegionId = regionId;
        const locale = this.getCurrentLocale();
        const detail = this.getRegionDescription(region, locale);
        this.callbacks.onRegionSpeak?.(region, 'detail');
        void this.gradium.speak(detail, locale, 'barge_in');
      }, TACTILE_CONSTANTS.TIER3_EXPLAIN_DWELL_MS);
    }
  }
}
