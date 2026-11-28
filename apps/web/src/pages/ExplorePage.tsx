import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type JSX,
  type ReactNode,
} from 'react';
import {
  ESPRESSO_LANGUAGES,
  TACTILE_CONSTANTS,
  type EspressoLanguage,
  type ExploreSseEvent,
  type SemanticRegion,
  type TactilePlate,
} from '@fingertip/shared';
import { AppShell } from '../components/AppShell';
import { TactileSvgCanvas } from '../components/TactileSvgCanvas';
import { sortRegionsPerceptually } from '../engine/svgSemanticizer';
import type {
  TactilePointerTelemetry,
  TactileSessionController,
  TactileSpatialPin,
} from '../engine/TactileSessionController';
import { announceToAT } from '../platform/a11yAnnouncer';
import {
  ApiProblemError,
  askFingerQuery,
  fetchPlateBySlug,
  streamExplore,
} from '../platform/apiClient';
import { subscribeHardwareActions } from '../platform/hardwareKeys';
import { useA11yStore } from '../state/a11yStore';
import { usePlateStore } from '../state/plateStore';
import { useVoiceStore } from '../state/voiceStore';

export interface CorePageProps {
  onOpenExport?: () => void;
  onOpenJudgeUnlock?: () => void;
}

type BlindNativeSessionController = TactileSessionController & {
  startProgressPulse?: () => void;
  stopProgressPulse?: () => void;
};

const SUPPORTS_UNTIL_FOUND =
  typeof HTMLElement !== 'undefined' && 'onbeforematch' in HTMLElement.prototype;

interface RegionAccordionPanelProps {
  id: string;
  isOpen: boolean;
  onBeforeMatch: () => void;
  children: ReactNode;
}

function RegionAccordionPanel({
  id,
  isOpen,
  onBeforeMatch,
  children,
}: RegionAccordionPanelProps): JSX.Element {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const onBeforeMatchRef = useRef(onBeforeMatch);
  onBeforeMatchRef.current = onBeforeMatch;

  useEffect(() => {
    const el = panelRef.current;
    if (!el || !SUPPORTS_UNTIL_FOUND) return;
    const handleBeforeMatch = () => {
      onBeforeMatchRef.current();
    };
    el.addEventListener('beforematch', handleBeforeMatch);
    return () => {
      el.removeEventListener('beforematch', handleBeforeMatch);
    };
  }, []);

  useLayoutEffect(() => {
    const el = panelRef.current;
    if (!el) return;
    if (isOpen) {
      el.removeAttribute('hidden');
    } else if (SUPPORTS_UNTIL_FOUND) {
      el.setAttribute('hidden', 'until-found');
    } else {
      el.hidden = true;
    }
  }, [isOpen]);

  return (
    <div
      ref={panelRef}
      id={id}
      className="f13-accordion-body"
      data-open={isOpen ? 'true' : 'false'}
    >
      {children}
    </div>
  );
}

const HERO_PRESETS = {
  en: [
    {
      label: 'Human heart',
      prompt: 'Show the human heart in frontal section with chambers labeled.',
    },
    {
      label: 'Renewables 2026',
      prompt: 'Plot Germany 2026 renewable electricity share as a line chart.',
    },
    {
      label: 'Brandenburg Gate',
      prompt: 'Map Brandenburg Gate and Pariser Platz before a walk.',
    },
    {
      label: 'Stratovolcano',
      prompt: 'Draw a cross-section of a stratovolcano with the magma chamber labeled.',
    },
    {
      label: 'Acoustic guitar',
      prompt: 'Illustrate an acoustic guitar with sound hole, bridge and six strings.',
    },
  ],
  de: [
    {
      label: 'Menschliches Herz',
      prompt: 'Zeige das menschliche Herz im Frontalschnitt mit beschrifteten Kammern.',
    },
    {
      label: 'Erneuerbare 2026',
      prompt: 'Zeichne den Anteil erneuerbarer Energien in Deutschland 2026 als Liniendiagramm.',
    },
    {
      label: 'Brandenburger Tor',
      prompt: 'Zeige das Brandenburger Tor und den Pariser Platz als Vorab-Tastkarte.',
    },
    {
      label: 'Schichtvulkan',
      prompt: 'Zeichne den Querschnitt eines Schichtvulkans mit beschrifteter Magmakammer.',
    },
    {
      label: 'Akustikgitarre',
      prompt: 'Zeichne eine akustische Gitarre mit Schallloch, Steg und sechs Saiten.',
    },
  ],
} as const;

const COPY = {
  en: {
    heroTitle: 'Feel any diagram.',
    promptLabel: 'Diagram prompt',
    promptPlaceholder: 'Describe a diagram, chart, object or map',
    visualize: 'Visualize',
    drafting: 'Drafting',
    holdToAsk: 'Hold to ask',
    listening: 'Listening',
    grounding: 'Grounding',
    labelsOpt: 'Labels',
    photoOpt: 'Aligned photo',
    webOpt: 'Live web',
    langOpt: 'Plate language',
    optionsBtn: 'Options',
    presetsLabel: 'Example subjects',
    stageAnalyze: '01 - Analyze',
    stageGround: '02 - Ground',
    stageEspresso: '03 - Espresso',
    stageSanitize: '04 - Sanitize',
    stageBind: '05 - Bind',
    announceAnalyze: 'Analyzing',
    announceGround: 'Checking sources',
    announceEspresso: 'Drawing vectors',
    announceSanitize: 'Checking safety',
    announceBind: 'Mapping regions',
    announcePlateReady: 'Plate ready',
    tactilePlateTitle: 'Tactile plate',
    telemetryTitle: 'Espresso engine',
    modelRow: 'Model',
    regionsRow: 'Regions',
    coordsRow: 'Pointer',
    velocityRow: 'Velocity',
    pulseRow: 'Pulse',
    activeRow: 'Active',
    noneText: 'None',
    doneLabel: 'done',
    vectorPhotoBtn: 'Vector / Photo',
    raycastBtn: 'Raycast',
    reliefBtn: '3D relief',
    regionListBtn: 'Region list',
    sprintBtn: '150 BPM sprint',
    restingBtn: '72 BPM rest',
    exportBtn: 'Export',
    qaTitle: 'Ask about this plate',
    qaLabel: 'Spatial question',
    qaPlaceholder: 'Ask about this plate or say isolate',
    qaSubmit: 'Ask',
    regionsTitle: 'Regions',
    isolate: 'Isolate',
    showAll: 'Show all',
    compass: 'Bearing',
    citationsTitle: 'Verified sources',
    retry: 'Retry',
    errBadInput: 'Unsupported request. Name a concrete object, diagram, chart or map.',
    errRateLimit: 'Queue busy. Retry in a few seconds.',
    errTimeout: 'Vector generation did not complete. Retry or open a plate in Commons.',
    errJudgeLocked: 'Live generation requires judge unlock. Enter the passcode to continue.',
    errPromptRequired: 'Prompt required. Describe a concrete diagram, chart, object or map.',
    errQaRequired: 'Question required. Ask about a structure on this plate.',
    pinLocked: 'Pinned',
    pinClear: 'Clear pin',
    voiceAnswerPrefix: 'Voice summary',
  },
  de: {
    heroTitle: 'Jede Grafik ertasten.',
    promptLabel: 'Grafik-Beschreibung',
    promptPlaceholder: 'Diagramm, Grafik, Objekt oder Karte beschreiben',
    visualize: 'Zeichnen',
    drafting: 'Entwurf',
    holdToAsk: 'Halten zum Fragen',
    listening: 'Hört zu',
    grounding: 'Prüft',
    labelsOpt: 'Beschriftung',
    photoOpt: 'Referenzfoto',
    webOpt: 'Webdaten',
    langOpt: 'Sprache',
    optionsBtn: 'Optionen',
    presetsLabel: 'Beispiele',
    stageAnalyze: '01 - Analyse',
    stageGround: '02 - Fakten',
    stageEspresso: '03 - Espresso',
    stageSanitize: '04 - Prüfen',
    stageBind: '05 - Binden',
    announceAnalyze: 'Analysiere',
    announceGround: 'Prüfe Quellen',
    announceEspresso: 'Zeichne Vektoren',
    announceSanitize: 'Prüfe Sicherheit',
    announceBind: 'Ordne Bereiche zu',
    announcePlateReady: 'Tastblatt bereit',
    tactilePlateTitle: 'Tastblatt',
    telemetryTitle: 'Espresso-Engine',
    modelRow: 'Modell',
    regionsRow: 'Bereiche',
    coordsRow: 'Position',
    velocityRow: 'Tempo',
    pulseRow: 'Puls',
    activeRow: 'Aktiv',
    noneText: 'Keiner',
    doneLabel: 'fertig',
    vectorPhotoBtn: 'Vektor / Foto',
    raycastBtn: 'Lichtkegel',
    reliefBtn: '3D-Relief',
    regionListBtn: 'Bereichsliste',
    sprintBtn: '150 BPM Sprint',
    restingBtn: '72 BPM Ruhe',
    exportBtn: 'Exportieren',
    qaTitle: 'Frage zum Tastblatt',
    qaLabel: 'Räumliche Frage',
    qaPlaceholder: 'Zu diesem Blatt fragen oder isolieren',
    qaSubmit: 'Fragen',
    regionsTitle: 'Bereiche',
    isolate: 'Isolieren',
    showAll: 'Alle zeigen',
    compass: 'Richtung',
    citationsTitle: 'Belegte Quellen',
    retry: 'Erneut',
    errBadInput: 'Das lässt sich nicht zeichnen. Nenn ein konkretes Objekt, Diagramm oder eine Karte.',
    errRateLimit: 'Warteschlange belegt. In wenigen Sekunden erneut versuchen.',
    errTimeout: 'Erstellung nicht abgeschlossen. Erneut versuchen oder Bibliothek öffnen.',
    errJudgeLocked: 'Live-Generierung erfordert Freigabe. Passcode eingeben zum Fortfahren.',
    errPromptRequired: 'Beschreibung fehlt. Nenn ein konkretes Diagramm, Objekt oder eine Karte.',
    errQaRequired: 'Frage fehlt. Frag nach einem Bereich auf diesem Tastblatt.',
    pinLocked: 'Fixiert',
    pinClear: 'Punkt lösen',
    voiceAnswerPrefix: 'Sprachantwort',
  },
} as const;

function isSafeHttpsUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function ElapsedStopwatch({
  active,
  runId,
  className,
}: {
  active: boolean;
  runId: number;
  className?: string;
}): JSX.Element {
  const spanRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    if (!active) return;
    const start = performance.now();
    const update = () => {
      if (spanRef.current) {
        spanRef.current.textContent = `${((performance.now() - start) / 1000).toFixed(2)} s`;
      }
    };
    update();
    const id = window.setInterval(update, 100);
    return () => window.clearInterval(id);
  }, [active, runId]);

  return (
    <span ref={spanRef} aria-hidden="true" className={className}>
      0.00 s
    </span>
  );
}

export function ExplorePage({ onOpenExport, onOpenJudgeUnlock }: CorePageProps): JSX.Element {
  const promptInputId = useId();
  const promptErrorId = useId();
  const langSelectId = useId();
  const qaInputId = useId();
  const qaErrorId = useId();
  const accordionBaseId = useId();

  const locale = useA11yStore((s) => s.locale);
  const regionListMode = useA11yStore((s) => s.regionListMode);
  const threeReliefOpen = useA11yStore((s) => s.threeReliefOpen);
  const vectorPhotoBlend = useA11yStore((s) => s.vectorPhotoBlend);
  const setRegionListMode = useA11yStore((s) => s.setRegionListMode);
  const setThreeReliefOpen = useA11yStore((s) => s.setThreeReliefOpen);
  const setVectorPhotoBlend = useA11yStore((s) => s.setVectorPhotoBlend);

  const currentPlate = usePlateStore((s) => s.currentPlate);
  const activeRegionId = usePlateStore((s) => s.activeRegionId);
  const isolatedRegionId = usePlateStore((s) => s.isolatedRegionId);
  const activeBpm = usePlateStore((s) => s.activeBpm);
  const pipeline = usePlateStore((s) => s.pipeline);
  const citations = usePlateStore((s) => s.citations);
  const lastError = usePlateStore((s) => s.lastError);

  const setPlate = usePlateStore((s) => s.setPlate);
  const setActiveRegion = usePlateStore((s) => s.setActiveRegion);
  const setHighlightedRegions = usePlateStore((s) => s.setHighlightedRegions);
  const setIsolatedRegion = usePlateStore((s) => s.setIsolatedRegion);
  const setActiveBpm = usePlateStore((s) => s.setActiveBpm);
  const setPipeline = usePlateStore((s) => s.setPipeline);
  const setCitations = usePlateStore((s) => s.setCitations);
  const setLastError = usePlateStore((s) => s.setLastError);
  const getFallbackPlate = usePlateStore((s) => s.getFallbackPlate);

  const listening = useVoiceStore((s) => s.listening);
  const interactionId = useVoiceStore((s) => s.interactionId);
  const setListening = useVoiceStore((s) => s.setListening);
  const setLastSpokenText = useVoiceStore((s) => s.setLastSpokenText);
  const setInteractionId = useVoiceStore((s) => s.setInteractionId);

  const [prompt, setPrompt] = useState<string>('');
  const [promptInvalid, setPromptInvalid] = useState<boolean>(false);
  const [plateLangOverride, setPlateLangOverride] = useState<{
    forLocale: typeof locale;
    lang: EspressoLanguage;
  } | null>(null);
  const [labelsEnabled, setLabelsEnabled] = useState<boolean>(true);
  const [photoEnabled, setPhotoEnabled] = useState<boolean>(true);
  const [liveWebEnabled, setLiveWebEnabled] = useState<boolean>(true);
  const [optionsOpen, setOptionsOpen] = useState<boolean>(false);
  const [showPhotoLayer, setShowPhotoLayer] = useState<boolean>(true);
  const [showRaycast, setShowRaycast] = useState<boolean>(true);
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [runId, setRunId] = useState<number>(0);
  const [question, setQuestion] = useState<string>('');
  const [qaError, setQaError] = useState<string | null>(null);
  const [isAsking, setIsAsking] = useState<boolean>(false);
  const [voiceOnlyAnswer, setVoiceOnlyAnswer] = useState<string | null>(null);
  const [spatialPin, setSpatialPin] = useState<TactileSpatialPin | null>(null);
  const [regionExpandOverride, setRegionExpandOverride] = useState<{
    forActiveId: string | null;
    expandedId: string | null;
  } | null>(null);

  const controllerRef = useRef<BlindNativeSessionController | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const qaAbortRef = useRef<AbortController | null>(null);
  const hydratedRef = useRef<boolean>(false);
  const telemetryRef = useRef<TactilePointerTelemetry | null>(null);
  const coordsDdRef = useRef<HTMLElement | null>(null);
  const velocityDdRef = useRef<HTMLElement | null>(null);
  const telemetryTsRef = useRef<number>(0);
  const holdPointerActiveRef = useRef<boolean>(false);
  const lastHoldPointerUpTsRef = useRef<number>(0);
  const spatialPinRef = useRef<TactileSpatialPin | null>(null);

  const plateLang: EspressoLanguage =
    plateLangOverride?.forLocale === locale ? plateLangOverride.lang : locale;
  const expandedRegionId: string | null =
    regionExpandOverride && regionExpandOverride.forActiveId === activeRegionId
      ? regionExpandOverride.expandedId
      : activeRegionId;

  const t = COPY[locale];
  const presets = HERO_PRESETS[locale];

  const updateSpatialPin = useCallback((pin: TactileSpatialPin | null) => {
    spatialPinRef.current = pin;
    setSpatialPin(pin);
  }, []);

  // Hydrate initial plate immediately (offline fallback first, then live upgrade without cancelling on state set)
  useEffect(() => {
    if (hydratedRef.current) return;
    const existing = usePlateStore.getState().currentPlate;
    const fallback = getFallbackPlate('human-heart');
    if (existing && existing.id !== fallback.id) {
      hydratedRef.current = true;
      return;
    }

    hydratedRef.current = true;
    if (!existing) {
      setPlate(fallback);
    }

    const ac = new AbortController();
    void fetchPlateBySlug('human-heart', ac.signal)
      .then((livePlate) => {
        const latest = usePlateStore.getState().currentPlate;
        if (!ac.signal.aborted && (!latest || latest.id === fallback.id)) {
          setPlate(livePlate);
        }
      })
      .catch(() => {
        // Offline fallback plate is already active.
      });

    return () => {
      ac.abort();
      if (usePlateStore.getState().currentPlate?.id === fallback.id) {
        hydratedRef.current = false;
      }
    };
  }, [getFallbackPlate, setPlate]);

  // Clear any stale spatial pin when switching to a different plate
  const currentPlateId = currentPlate?.id ?? null;
  useEffect(() => {
    controllerRef.current?.clearSpatialPin();
    updateSpatialPin(null);
  }, [currentPlateId, updateSpatialPin]);

  // Abort any in-flight generation or spatial Q&A request and stop progress pulse on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      qaAbortRef.current?.abort();
      controllerRef.current?.stopProgressPulse?.();
    };
  }, []);

  const handlePointerTelemetry = useCallback((frame: TactilePointerTelemetry) => {
    telemetryRef.current = frame;
    const now = performance.now();
    if (now - telemetryTsRef.current >= 90 || !frame.active) {
      telemetryTsRef.current = now;
      if (coordsDdRef.current) {
        coordsDdRef.current.textContent = frame.active
          ? `x ${Math.round(frame.svgX)} · y ${Math.round(frame.svgY)}`
          : 'x 0 · y 0';
      }
      if (velocityDdRef.current) {
        velocityDdRef.current.textContent = `${Math.round(frame.velocityPxPerSec)} px/s`;
      }
    }
  }, []);

  const runExplorePrompt = useCallback(
    async (textToRun: string) => {
      const cleaned = textToRun.trim();
      if (!cleaned) {
        setPromptInvalid(true);
        setLastError(t.errPromptRequired);
        announceToAT(t.errPromptRequired, 'high', undefined, { allowDuringGradiumSpeech: true });
        return;
      }

      abortRef.current?.abort();
      qaAbortRef.current?.abort();
      controllerRef.current?.stopProgressPulse?.();
      const ac = new AbortController();
      abortRef.current = ac;

      setIsGenerating(true);
      setPromptInvalid(false);
      setRunId((n) => n + 1);
      setLastError(null);
      setVoiceOnlyAnswer(null);
      setPipeline({ stage: 'analyze', elapsedMs: 0, detail: cleaned });
      controllerRef.current?.startProgressPulse?.();

      const stageAnnouncementMap = {
        analyze: t.announceAnalyze,
        ground: t.announceGround,
        espresso: t.announceEspresso,
        sanitize: t.announceSanitize,
        bind: t.announceBind,
      } as const;
      let lastAnnouncedStage: keyof typeof stageAnnouncementMap = 'analyze';
      announceToAT(t.announceAnalyze, 'normal', undefined, { allowDuringGradiumSpeech: true });

      const onEvent = (event: ExploreSseEvent) => {
        if (ac.signal.aborted || abortRef.current !== ac) return;
        if (event.type === 'stage') {
          setPipeline({
            stage: event.stage,
            elapsedMs: event.elapsedMs,
            detail: event.detail,
          });
          if (event.stage !== lastAnnouncedStage) {
            lastAnnouncedStage = event.stage;
            announceToAT(stageAnnouncementMap[event.stage], 'normal', undefined, {
              allowDuringGradiumSpeech: true,
            });
          }
        } else if (event.type === 'citations') {
          setCitations(event.citations);
        } else if (event.type === 'tier1_preview') {
          const basePlate = usePlateStore.getState().currentPlate ?? getFallbackPlate('human-heart');
          const previewPlate: TactilePlate = {
            ...basePlate,
            id: `preview-${Date.now()}`,
            title: event.headline || cleaned,
            prompt: cleaned,
            svg: event.svg,
            livingAid: {
              ...basePlate.livingAid,
              regions: event.regions,
              overviewSummary: event.headline,
            },
          };
          setPlate(previewPlate);
          if (event.headline) {
            if (useVoiceStore.getState().muted || !controllerRef.current) {
              announceToAT(event.headline, 'normal');
            }
            void controllerRef.current?.speakText(event.headline, locale, 'barge_in');
          }
        } else if (event.type === 'voice_answer') {
          controllerRef.current?.stopProgressPulse?.();
          setVoiceOnlyAnswer(event.text);
          setCitations(event.citations);
          setLastSpokenText(event.text);
          if (useVoiceStore.getState().muted || !controllerRef.current) {
            announceToAT(event.text, 'normal');
          }
          void controllerRef.current?.speakText(event.text, locale, 'barge_in');
        } else if (event.type === 'plate_ready') {
          controllerRef.current?.stopProgressPulse?.();
          controllerRef.current?.clearSpatialPin();
          updateSpatialPin(null);
          setPlate(event.plate);
          setCitations(event.plate.citations);
          setIsolatedRegion(null);
          setHighlightedRegions([]);
          if (event.plate.livingAid.baseBpm) {
            setActiveBpm(event.plate.livingAid.baseBpm);
          }
          const readyTitle =
            locale === 'de' && event.plate.titleDe ? event.plate.titleDe : event.plate.title;
          const readyCue =
            locale === 'de'
              ? `${t.announcePlateReady}. ${readyTitle}. Leg deinen Finger auf das Glas.`
              : `${t.announcePlateReady}. ${readyTitle}. Rest your finger on the screen.`;
          setLastSpokenText(readyCue);
          announceToAT(`${t.announcePlateReady}. ${readyTitle}.`, 'normal');
          void controllerRef.current?.speakText(readyCue, locale, 'barge_in');
        } else if (event.type === 'error') {
          controllerRef.current?.stopProgressPulse?.();
          setPromptInvalid(true);
          setLastError(event.problem.detail);
          setPipeline({ stage: 'error', elapsedMs: 0, detail: event.problem.detail });
          announceToAT(event.problem.detail, 'high', undefined, {
            allowDuringGradiumSpeech: true,
          });
        } else if (event.type === 'done') {
          controllerRef.current?.stopProgressPulse?.();
          setPipeline({ stage: 'done', elapsedMs: event.elapsedMs, detail: t.doneLabel });
        }
      };

      try {
        await streamExplore(
          {
            prompt: cleaned,
            language: plateLang,
            appLocale: locale,
            labels: labelsEnabled,
            photo: photoEnabled,
            includeLiveWeb: liveWebEnabled,
            previousInteractionId: interactionId ?? undefined,
          },
          onEvent,
          ac.signal
        );
      } catch (err: unknown) {
        if (ac.signal.aborted || abortRef.current !== ac) return;
        let errMessage: string = t.errTimeout;
        if (err instanceof ApiProblemError) {
          if (err.problem.status === 401) {
            errMessage = t.errJudgeLocked;
            onOpenJudgeUnlock?.();
          } else if (err.problem.status === 429) {
            errMessage = t.errRateLimit;
          } else if (err.problem.status === 400 || err.problem.status === 422) {
            errMessage = err.problem.detail || t.errBadInput;
          } else {
            errMessage = err.problem.detail || t.errTimeout;
          }
        }
        setPromptInvalid(true);
        setLastError(errMessage);
        announceToAT(errMessage, 'high', undefined, { allowDuringGradiumSpeech: true });
        setPipeline({ stage: 'error', elapsedMs: 0, detail: 'error' });
      } finally {
        if (abortRef.current === ac) {
          controllerRef.current?.stopProgressPulse?.();
          setIsGenerating(false);
        }
      }
    },
    [
      plateLang,
      locale,
      labelsEnabled,
      photoEnabled,
      liveWebEnabled,
      interactionId,
      setLastError,
      setPipeline,
      setCitations,
      setPlate,
      setIsolatedRegion,
      setHighlightedRegions,
      setActiveBpm,
      setLastSpokenText,
      getFallbackPlate,
      onOpenJudgeUnlock,
      updateSpatialPin,
      t,
    ]
  );

  const handleSubmitPrompt = useCallback(
    (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      void runExplorePrompt(prompt);
    },
    [prompt, runExplorePrompt]
  );

  const runFingerQuestion = useCallback(
    async (
      rawQuestion: string,
      regionOverride?: SemanticRegion,
      pinOverride?: TactileSpatialPin | null
    ) => {
      const cleaned = rawQuestion.trim();
      if (!cleaned) {
        setQaError(t.errQaRequired);
        announceToAT(t.errQaRequired, 'high', undefined, { allowDuringGradiumSpeech: true });
        return;
      }
      const plate = usePlateStore.getState().currentPlate;
      if (!plate) return;
      const plateId = plate.id;

      qaAbortRef.current?.abort();
      const ac = new AbortController();
      qaAbortRef.current = ac;

      setIsAsking(true);
      setQaError(null);
      setLastError(null);
      const liveTelemetry = telemetryRef.current;
      const activePin =
        pinOverride ?? spatialPinRef.current ?? controllerRef.current?.getSpatialPin() ?? null;
      const effectiveRegionId = regionOverride?.id ?? activePin?.regionId ?? activeRegionId ?? undefined;
      const regionCentroidNorm =
        regionOverride &&
        !pinOverride &&
        Number.isFinite(regionOverride.centroid.x) &&
        Number.isFinite(regionOverride.centroid.y) &&
        plate.viewBox.width > 0 &&
        plate.viewBox.height > 0
          ? {
              x: Math.min(
                1,
                Math.max(0, (regionOverride.centroid.x - plate.viewBox.x) / plate.viewBox.width)
              ),
              y: Math.min(
                1,
                Math.max(0, (regionOverride.centroid.y - plate.viewBox.y) / plate.viewBox.height)
              ),
            }
          : undefined;
      const effectivePointerNorm =
        regionOverride && !pinOverride
          ? regionCentroidNorm
          : activePin
            ? { x: activePin.xNorm, y: activePin.yNorm }
            : liveTelemetry && liveTelemetry.active
              ? { x: liveTelemetry.xNorm, y: liveTelemetry.yNorm }
              : undefined;
      try {
        const res = await askFingerQuery(
          {
            plateId,
            question: cleaned,
            language: locale,
            activeRegionId: effectiveRegionId,
            pointerNorm: effectivePointerNorm,
            previousInteractionId: interactionId ?? undefined,
          },
          ac.signal
        );

        if (
          ac.signal.aborted ||
          qaAbortRef.current !== ac ||
          usePlateStore.getState().currentPlate?.id !== plateId
        ) {
          return;
        }

        setHighlightedRegions(res.highlightRegionIds);
        if (res.highlightRegionIds.length > 0) {
          controllerRef.current?.announceVerification(res.highlightRegionIds);
        }
        if (res.isolateRegionId) {
          setIsolatedRegion(res.isolateRegionId);
        }
        if (res.bpmOverride) {
          setActiveBpm(res.bpmOverride);
        }
        if (res.citations.length > 0) {
          setCitations(res.citations);
        }
        if (res.interactionId) {
          setInteractionId(res.interactionId);
        }
        setLastSpokenText(res.answer);
        if (useVoiceStore.getState().muted || !controllerRef.current) {
          announceToAT(res.answer, 'normal');
        }
        await controllerRef.current?.speakText(res.answer, locale, 'barge_in');
        if (!ac.signal.aborted && qaAbortRef.current === ac) {
          setQuestion('');
        }
      } catch (err: unknown) {
        if (
          ac.signal.aborted ||
          qaAbortRef.current !== ac ||
          usePlateStore.getState().currentPlate?.id !== plateId
        ) {
          return;
        }
        let errMessage: string = t.errTimeout;
        if (err instanceof ApiProblemError && err.problem.status === 401) {
          errMessage = t.errJudgeLocked;
          onOpenJudgeUnlock?.();
        } else if (err instanceof Error && err.message) {
          errMessage = err.message;
        }
        setQaError(errMessage);
        announceToAT(errMessage, 'high', undefined, { allowDuringGradiumSpeech: true });
      } finally {
        if (qaAbortRef.current === ac) {
          setIsAsking(false);
        }
      }
    },
    [
      locale,
      activeRegionId,
      interactionId,
      setLastError,
      setHighlightedRegions,
      setIsolatedRegion,
      setActiveBpm,
      setCitations,
      setInteractionId,
      setLastSpokenText,
      onOpenJudgeUnlock,
      t,
    ]
  );

  const handleAskSubmit = useCallback(
    (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      void runFingerQuestion(question);
    },
    [question, runFingerQuestion]
  );

  const handleHoldStart = useCallback(async () => {
    const controller = controllerRef.current;
    if (!controller || useVoiceStore.getState().listening) return;

    // Select -> Confirm -> Ask -> Verify: lock coordinate pin before lifting finger to speak
    const lockedPin = controller.lockSpatialPin();
    if (lockedPin) {
      updateSpatialPin(lockedPin);
      const pinMsg = lockedPin.label ? `${t.pinLocked}: ${lockedPin.label}.` : `${t.pinLocked}.`;
      announceToAT(pinMsg, 'normal', undefined, { allowDuringGradiumSpeech: true });
    }

    const keywords = currentPlate?.livingAid.regions.map((r) =>
      locale === 'de' && r.labelDe ? r.labelDe : r.label
    );
    setListening(true);
    try {
      await controller.startHoldToAsk(locale, keywords);
    } catch {
      setListening(false);
    }
  }, [currentPlate, locale, setListening, t.pinLocked, updateSpatialPin]);

  const handleHoldEnd = useCallback(async () => {
    const controller = controllerRef.current;
    if (!controller || !useVoiceStore.getState().listening) return;
    setListening(false);
    try {
      const transcript = (await controller.stopHoldToAsk()).trim();
      if (!transcript) return;
      const pinned = spatialPinRef.current ?? controller.getSpatialPin();
      if (currentPlate && (pinned || activeRegionId || transcript.endsWith('?'))) {
        setQuestion(transcript);
        await runFingerQuestion(transcript, undefined, pinned);
      } else {
        setPrompt(transcript);
        await runExplorePrompt(transcript);
      }
    } catch {
      // Keep UI clean if mic capture produced no speech.
    }
  }, [currentPlate, activeRegionId, setListening, runFingerQuestion, runExplorePrompt]);

  // Guided Frame hardware Volume Down / Alt+H triggers Hold-to-Ask hands-free
  useEffect(() => {
    return subscribeHardwareActions((action) => {
      if (action !== 'hold_to_ask') return;
      if (useVoiceStore.getState().listening) {
        void handleHoldEnd();
      } else {
        void handleHoldStart();
      }
    });
  }, [handleHoldStart, handleHoldEnd]);

  const safeCitations = useMemo(
    () => citations.filter((c) => isSafeHttpsUrl(c.url)),
    [citations]
  );

  const activePlate = currentPlate ?? getFallbackPlate('human-heart');
  const sortedRegions = useMemo(
    () => sortRegionsPerceptually(activePlate, activePlate.livingAid.regions, locale),
    [activePlate, locale]
  );

  const plateTitle = locale === 'de' && activePlate.titleDe ? activePlate.titleDe : activePlate.title;
  const plateSummary =
    locale === 'de' && activePlate.livingAid.overviewSummaryDe
      ? activePlate.livingAid.overviewSummaryDe
      : activePlate.livingAid.overviewSummary;
  const isCardiac = activePlate.livingAid.mode === 'cardiac';

  const activeRegionIndex = activeRegionId
    ? sortedRegions.findIndex((r) => r.id === activeRegionId)
    : -1;
  const activeRegionObj = activeRegionIndex >= 0 ? (sortedRegions[activeRegionIndex] ?? null) : null;
  const activeRegionCounter = `(${String(activeRegionIndex >= 0 ? activeRegionIndex + 1 : 0).padStart(2, '0')}) / ${String(sortedRegions.length).padStart(2, '0')}`;

  const promptHasError = promptInvalid && Boolean(lastError);
  const qaHasError = Boolean(qaError);

  const pipelineStages = [
    { key: 'analyze', label: t.stageAnalyze },
    { key: 'ground', label: t.stageGround },
    { key: 'espresso', label: t.stageEspresso },
    { key: 'sanitize', label: t.stageSanitize },
    { key: 'bind', label: t.stageBind },
  ] as const;

  const currentStageIndex = pipelineStages.findIndex((s) => s.key === pipeline.stage);

  return (
    <AppShell
      activeTab="explore"
      onOpenExport={onOpenExport}
      onOpenJudgeUnlock={onOpenJudgeUnlock}
    >
      <div className="mx-auto flex w-full max-w-[1320px] flex-1 flex-col">
        {/* Slim Voice-First Command Bar (keeps full tactile plate above the fold on mobile with zero scrolling) */}
        <section className="border-b-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-[12px] py-1.5 sm:px-5 sm:py-2.5">
          <div className="flex flex-col gap-1.5 lg:flex-row lg:items-center lg:justify-between">
            <h1 className="sr-only break-words text-[1.25rem] font-normal leading-[1.15] tracking-[0.24px] text-[var(--ft-fg)] lg:not-sr-only lg:text-[1.45rem]">
              {t.heroTitle}
            </h1>

            {/* Voice-First Primary Bar: Signal-Yellow Hold to Ask + Compact Prompt + Visualize + Collapsible Options */}
            <form
              noValidate
              onSubmit={handleSubmitPrompt}
              className="flex w-full max-w-[760px] flex-col gap-1.5 sm:flex-row sm:items-stretch sm:gap-0"
            >
              <button
                type="button"
                onPointerDown={(e) => {
                  if (e.pointerType === 'mouse' && e.button !== 0) return;
                  holdPointerActiveRef.current = true;
                  try {
                    e.currentTarget.setPointerCapture(e.pointerId);
                  } catch {
                    // Ignore unsupported pointer capture environments.
                  }
                  void handleHoldStart();
                }}
                onPointerUp={() => {
                  if (!holdPointerActiveRef.current) return;
                  holdPointerActiveRef.current = false;
                  lastHoldPointerUpTsRef.current = performance.now();
                  void handleHoldEnd();
                }}
                onPointerCancel={() => {
                  holdPointerActiveRef.current = false;
                  void handleHoldEnd();
                }}
                onClick={(e) => {
                  if (
                    e.detail !== 0 &&
                    performance.now() - lastHoldPointerUpTsRef.current < 400
                  ) {
                    return;
                  }
                  if (useVoiceStore.getState().listening) {
                    void handleHoldEnd();
                  } else {
                    void handleHoldStart();
                  }
                }}
                aria-pressed={listening}
                className={`min-h-[48px] shrink-0 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-4 text-[length:var(--ft-min-body-size)] font-medium leading-[1.35] tracking-[0.24px] transition-colors duration-150 sm:border-r-0 ${
                  listening
                    ? 'bg-[var(--ft-surface-espresso)] text-[var(--ft-accent)]'
                    : 'bg-[var(--ft-accent)] text-[var(--ft-accent-ink)] hover:bg-[var(--ft-accent-hover)]'
                }`}
              >
                {listening ? t.listening : isAsking ? t.grounding : t.holdToAsk}
              </button>

              <div className="flex min-w-0 flex-1 flex-wrap items-stretch gap-[var(--ft-hairline-width)] bg-[var(--ft-hairline)] p-[var(--ft-hairline-width)]">
                <label htmlFor={promptInputId} className="visually-hidden">
                  {t.promptLabel}
                </label>
                <input
                  id={promptInputId}
                  type="text"
                  value={prompt}
                  aria-invalid={promptHasError ? 'true' : 'false'}
                  aria-describedby={promptHasError ? promptErrorId : undefined}
                  onChange={(e) => {
                    setPrompt(e.target.value);
                    if (promptInvalid) setPromptInvalid(false);
                    if (lastError) setLastError(null);
                  }}
                  placeholder={t.promptPlaceholder}
                  className="min-h-[48px] min-w-[140px] flex-[999_1_140px] bg-[var(--ft-bg)] px-3 text-[length:var(--ft-min-body-size)] leading-[1.35] tracking-[0.24px] text-[var(--ft-fg)]"
                />
                <div className="flex min-w-0 flex-[1_0_auto] flex-wrap items-stretch gap-[var(--ft-hairline-width)]">
                  <button
                    type="submit"
                    disabled={isGenerating || prompt.trim().length === 0}
                    className="grid min-h-[48px] flex-auto place-items-center bg-[var(--ft-fg)] px-3.5 text-[length:var(--ft-min-body-size)] leading-[1.35] tracking-[0.24px] text-[var(--ft-bg)] hover:opacity-85 disabled:bg-[var(--ft-disabled)] disabled:text-[var(--ft-ink-secondary)]"
                  >
                    <span className="invisible col-start-1 row-start-1" aria-hidden="true">
                      {t.visualize}
                    </span>
                    <span className="col-start-1 row-start-1">
                      {isGenerating ? t.drafting : t.visualize}
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-expanded={optionsOpen}
                    onClick={() => setOptionsOpen((v) => !v)}
                    className={`min-h-[48px] flex-auto px-2.5 text-[0.75rem] leading-[1.35] tracking-[0.24px] transition-colors duration-150 ${
                      optionsOpen
                        ? 'bg-[var(--ft-surface-stage)] text-[var(--ft-fg)]'
                        : 'bg-[var(--ft-bg)] text-[var(--ft-ink-secondary)] hover:bg-[var(--ft-surface-inset)] hover:text-[var(--ft-fg)]'
                    }`}
                  >
                    {t.optionsBtn}
                  </button>
                </div>
              </div>
            </form>
          </div>

          {/* Collapsible Espresso Generation Options (hidden by default; smart defaults stay active) */}
          {optionsOpen ? (
            <div className="mt-2 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] pt-2 text-[0.75rem] leading-[1.35]">
              <label className="inline-flex min-h-[48px] cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={labelsEnabled}
                  onChange={(e) => setLabelsEnabled(e.target.checked)}
                  className="size-[16px] shrink-0 accent-[var(--ft-fg)]"
                />
                <span>{t.labelsOpt}</span>
              </label>
              <label className="inline-flex min-h-[48px] cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={photoEnabled}
                  onChange={(e) => setPhotoEnabled(e.target.checked)}
                  className="size-[16px] shrink-0 accent-[var(--ft-fg)]"
                />
                <span>{t.photoOpt}</span>
              </label>
              <label className="inline-flex min-h-[48px] cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={liveWebEnabled}
                  onChange={(e) => setLiveWebEnabled(e.target.checked)}
                  className="size-[16px] shrink-0 accent-[var(--ft-fg)]"
                />
                <span>{t.webOpt}</span>
              </label>
              <span className="inline-flex min-h-[48px] items-center gap-1.5">
                <label htmlFor={langSelectId} className="text-[var(--ft-ink-secondary)]">
                  {t.langOpt}
                </label>
                <select
                  id={langSelectId}
                  value={plateLang}
                  onChange={(e) =>
                    setPlateLangOverride({
                      forLocale: locale,
                      lang: e.target.value as EspressoLanguage,
                    })
                  }
                  className="min-h-[48px] border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-2 text-[0.75rem] leading-[1.35] text-[var(--ft-fg)]"
                >
                  {ESPRESSO_LANGUAGES.map((code) => (
                    <option key={code} value={code}>
                      {code}
                    </option>
                  ))}
                </select>
              </span>
            </div>
          ) : null}

          {/* Honest Async Espresso Runway (Zero Fake Spinners; stage transitions announced via announceToAT) */}
          {isGenerating ? (
            <div
              className="mt-2 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-surface-inset)] p-3"
              role="status"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-3 text-[0.8125rem] leading-[1.35]">
                  {pipelineStages.map((stage, idx) => {
                    const isCurrent = stage.key === pipeline.stage;
                    const isCompleted = currentStageIndex > idx || pipeline.stage === 'done';
                    return (
                      <span
                        key={stage.key}
                        className={`inline-flex items-center gap-1.5 ${
                          isCurrent
                            ? 'font-medium text-[var(--ft-fg)]'
                            : isCompleted
                              ? 'text-[var(--ft-success-text)]'
                              : 'text-[var(--ft-ink-secondary)]'
                        }`}
                      >
                        {isCurrent ? (
                          <span aria-hidden="true" className="inline-block size-[5px] bg-[var(--ft-accent)]" />
                        ) : null}
                        <span className="f13-tnum">{stage.label}</span>
                        {isCompleted ? <span aria-hidden="true">(+)</span> : null}
                      </span>
                    );
                  })}
                </div>
                <ElapsedStopwatch
                  active={isGenerating}
                  runId={runId}
                  className="f13-tnum text-[0.8125rem] leading-[1.35] text-[var(--ft-fg)]"
                />
              </div>
            </div>
          ) : null}

          {voiceOnlyAnswer ? (
            <div className="mt-2 break-words border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-surface-espresso)] px-3 py-2 text-[length:var(--ft-min-body-size)] leading-[1.35] text-[var(--ft-espresso-ink)]">
              <span className="mr-2 text-[var(--ft-accent)]">{t.voiceAnswerPrefix}:</span>
              <span>{voiceOnlyAnswer}</span>
            </div>
          ) : null}

          {lastError ? (
            <div
              id={promptErrorId}
              role="alert"
              className="mt-2 flex flex-wrap items-center justify-between gap-3 border-[length:var(--ft-hairline-width)] border-[var(--ft-alert-border)] bg-[var(--ft-bg)] px-3 py-2 text-[length:var(--ft-min-body-size)] leading-[1.35] text-[var(--ft-alert-text)]"
            >
              <span className="min-w-0 flex-1 break-words">{lastError}</span>
              <button
                type="button"
                onClick={() => void runExplorePrompt(prompt || activePlate.prompt)}
                className="min-h-[48px] border-[length:var(--ft-hairline-width)] border-[var(--ft-alert-border)] px-3 text-[length:var(--ft-min-body-size)] leading-[1.35] text-[var(--ft-fg)] hover:bg-[var(--ft-surface-inset)]"
              >
                {t.retry}
              </button>
            </div>
          ) : null}
        </section>

        {/* Main 3-Zone Precision Drafting Workbench */}
        <div className="f13-workbench-grid grid flex-1 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_350px]">
          {/* Primary Tactile Specimen Canvas Column (dominates initial screen estate) */}
          <div className="f13-drafting-grid flex min-w-0 flex-col gap-2.5 p-2 sm:p-4">
            <div className="mx-auto w-full max-w-[640px]">
              <h2 className="visually-hidden">{t.tactilePlateTitle}</h2>
              <TactileSvgCanvas
                plate={activePlate}
                mode="interactive"
                showPhotoLayer={showPhotoLayer}
                showRaycast={showRaycast}
                showBezierAnchors
                spatialPin={spatialPin}
                onControllerReady={(ctrl) => {
                  controllerRef.current = ctrl;
                }}
                onPointerTelemetry={handlePointerTelemetry}
                onAskRegionQuestion={(reg) => {
                  const name = locale === 'de' && reg.labelDe ? reg.labelDe : reg.label;
                  const q =
                    locale === 'de'
                      ? `Erkläre ${name} und seine Nachbarn.`
                      : `Explain ${name} and its neighboring structures.`;
                  setQuestion(q);
                  void runFingerQuestion(q, reg);
                }}
              />

              {/* Canvas Modality Controls (Non-Button-Wall Segmented Bar, reflow-safe at 200% zoom) */}
              <div className="mt-3 overflow-hidden border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)]">
                <div className="-mb-[var(--ft-hairline-width)] -mr-[var(--ft-hairline-width)] flex flex-wrap items-stretch">
                  {activePlate.photoUrl ? (
                    <button
                      type="button"
                      aria-pressed={showPhotoLayer && vectorPhotoBlend > 0}
                      onClick={() => {
                        if (!showPhotoLayer) {
                          setShowPhotoLayer(true);
                          if (vectorPhotoBlend === 0) setVectorPhotoBlend(50);
                        } else {
                          setVectorPhotoBlend(vectorPhotoBlend > 0 ? 0 : 50);
                        }
                      }}
                      className={`min-h-[48px] flex-auto border-b-[length:var(--ft-hairline-width)] border-r-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-3 text-[0.8125rem] leading-[1.35] transition-colors duration-150 ${
                        showPhotoLayer && vectorPhotoBlend > 0
                          ? 'bg-[var(--ft-fg)] text-[var(--ft-bg)]'
                          : 'hover:bg-[var(--ft-surface-inset)]'
                      }`}
                    >
                      {t.vectorPhotoBtn}
                    </button>
                  ) : null}

                  <button
                    type="button"
                    aria-pressed={showRaycast}
                    onClick={() => setShowRaycast((v) => !v)}
                    className={`min-h-[48px] flex-auto border-b-[length:var(--ft-hairline-width)] border-r-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-3 text-[0.8125rem] leading-[1.35] transition-colors duration-150 ${
                      showRaycast
                        ? 'bg-[var(--ft-surface-stage)] text-[var(--ft-fg)]'
                        : 'hover:bg-[var(--ft-surface-inset)]'
                    }`}
                  >
                    {t.raycastBtn}
                  </button>

                  <button
                    type="button"
                    aria-pressed={threeReliefOpen}
                    onClick={() => setThreeReliefOpen(!threeReliefOpen)}
                    className={`min-h-[48px] flex-auto border-b-[length:var(--ft-hairline-width)] border-r-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-3 text-[0.8125rem] leading-[1.35] transition-colors duration-150 ${
                      threeReliefOpen
                        ? 'bg-[var(--ft-fg)] text-[var(--ft-bg)]'
                        : 'hover:bg-[var(--ft-surface-inset)]'
                    }`}
                  >
                    {t.reliefBtn}
                  </button>

                  <button
                    type="button"
                    aria-pressed={regionListMode}
                    onClick={() => setRegionListMode(!regionListMode)}
                    className={`min-h-[48px] flex-auto border-b-[length:var(--ft-hairline-width)] border-r-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-3 text-[0.8125rem] leading-[1.35] transition-colors duration-150 ${
                      regionListMode
                        ? 'bg-[var(--ft-fg)] text-[var(--ft-bg)]'
                        : 'hover:bg-[var(--ft-surface-inset)]'
                    }`}
                  >
                    {t.regionListBtn}
                  </button>

                  {isCardiac ? (
                    <button
                      type="button"
                      onClick={() =>
                        setActiveBpm(
                          activeBpm >= TACTILE_CONSTANTS.SPRINT_BPM
                            ? TACTILE_CONSTANTS.RESTING_BPM
                            : TACTILE_CONSTANTS.SPRINT_BPM
                        )
                      }
                      className="f13-tnum min-h-[48px] flex-auto border-b-[length:var(--ft-hairline-width)] border-r-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-3 text-[0.8125rem] leading-[1.35] hover:bg-[var(--ft-surface-inset)]"
                    >
                      {activeBpm >= TACTILE_CONSTANTS.SPRINT_BPM ? t.restingBtn : t.sprintBtn}
                    </button>
                  ) : null}

                  {onOpenExport ? (
                    <button
                      type="button"
                      onClick={onOpenExport}
                      className="min-h-[48px] flex-auto border-b-[length:var(--ft-hairline-width)] border-r-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-3.5 text-[0.8125rem] leading-[1.35] hover:bg-[var(--ft-surface-inset)]"
                    >
                      {t.exportBtn}
                    </button>
                  ) : null}
                </div>
              </div>

              {/* Editorial Specimen Legend */}
              <div className="mt-3 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] p-3">
                <h3 className="break-words text-[1rem] font-normal leading-[1.2] tracking-[0.24px] text-[var(--ft-fg)]">
                  {plateTitle}
                </h3>
                <p className="mt-1 break-words text-[length:var(--ft-min-body-size)] leading-[1.35] text-[var(--ft-ink-secondary)]">
                  {plateSummary}
                </p>
              </div>

              {/* Quick Subject Presets (tucked cleanly below the tactile plate so zero scroll is needed to feel) */}
              <div
                className="mt-2.5 flex w-full min-w-0 max-w-full flex-nowrap items-center gap-1.5 overflow-x-auto md:flex-wrap md:overflow-visible"
                aria-label={t.presetsLabel}
              >
                {presets.map((preset, idx) => (
                  <button
                    key={preset.prompt}
                    type="button"
                    onClick={() => {
                      setPrompt(preset.prompt);
                      setPromptInvalid(false);
                      void runExplorePrompt(preset.prompt);
                    }}
                    className="min-h-[48px] shrink-0 whitespace-nowrap border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-2.5 py-2 text-left text-[0.75rem] leading-[1.35] text-[var(--ft-ink-secondary)] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)] hover:text-[var(--ft-fg)] md:whitespace-normal"
                  >
                    <span aria-hidden="true" className="f13-tnum mr-1">0{idx + 1}</span>
                    <span>{preset.label}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Right Utility Rail: #222222 Telemetry + Q&A + Regions Accordion */}
          <aside className="flex min-w-0 flex-col border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] lg:border-l-[length:var(--ft-hairline-width)] lg:border-t-0">
            {/* Localized #222222 Espresso Telemetry Panel */}
            <div className="border-b-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-surface-espresso)] p-4 text-[0.8125rem] leading-[1.35] text-[var(--ft-espresso-ink)]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] pb-2">
                <span className="font-medium">{t.telemetryTitle}</span>
                <span className="f13-tnum text-[0.75rem] leading-[1.35] text-[var(--ft-success-dark)]">
                  {(activePlate.generationMs / 1000).toFixed(2)} s {t.doneLabel}
                </span>
              </div>

              <dl className="mt-2.5 grid grid-cols-2 gap-x-2 gap-y-1.5 text-[0.75rem] leading-[1.35]">
                <dt className="min-w-0 break-words text-[var(--ft-espresso-meta)]">{t.modelRow}</dt>
                <dd className="min-w-0 truncate text-right">espresso · {activePlate.kind}</dd>

                <dt className="min-w-0 break-words text-[var(--ft-espresso-meta)]">{t.regionsRow}</dt>
                <dd className="f13-tnum min-w-0 text-right">{sortedRegions.length}</dd>

                <dt className="min-w-0 break-words text-[var(--ft-espresso-meta)]">{t.coordsRow}</dt>
                <dd ref={coordsDdRef} className="f13-tnum min-w-0 text-right">
                  x 0 · y 0
                </dd>

                <dt className="min-w-0 break-words text-[var(--ft-espresso-meta)]">{t.velocityRow}</dt>
                <dd ref={velocityDdRef} className="f13-tnum min-w-0 text-right">
                  0 px/s
                </dd>

                {isCardiac ? (
                  <>
                    <dt className="min-w-0 break-words text-[var(--ft-espresso-meta)]">{t.pulseRow}</dt>
                    <dd className="f13-tnum min-w-0 text-right text-[var(--ft-accent)]">{activeBpm} BPM</dd>
                  </>
                ) : null}

                <dt className="min-w-0 break-words text-[var(--ft-espresso-meta)]">{t.activeRow}</dt>
                <dd className="min-w-0 truncate text-right text-[var(--ft-accent)]">
                  {activeRegionObj
                    ? locale === 'de' && activeRegionObj.labelDe
                      ? activeRegionObj.labelDe
                      : activeRegionObj.label
                    : t.noneText}
                </dd>
              </dl>
            </div>

            {/* Fingertip-Anchored Spatial Q&A */}
            <div className="border-b-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] p-4">
              <h2 className="text-[0.875rem] font-medium leading-[1.35] tracking-[0.24px]">{t.qaTitle}</h2>
              {spatialPin ? (
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-surface-inset)] px-2.5 py-1 text-[0.75rem] leading-[1.35]">
                  <span className="f13-tnum min-w-0 truncate text-[var(--ft-fg)]">
                    {t.pinLocked}:{' '}
                    {spatialPin.label ?? `x ${Math.round(spatialPin.svgX)} · y ${Math.round(spatialPin.svgY)}`}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      controllerRef.current?.clearSpatialPin();
                      updateSpatialPin(null);
                    }}
                    className="min-h-[48px] shrink-0 px-2 text-[0.75rem] leading-[1.35] text-[var(--ft-ink-secondary)] hover:text-[var(--ft-fg)]"
                  >
                    {t.pinClear}
                  </button>
                </div>
              ) : null}
              <form noValidate onSubmit={handleAskSubmit} className="mt-2 flex min-w-0 flex-wrap items-stretch sm:flex-nowrap">
                <label htmlFor={qaInputId} className="visually-hidden">
                  {t.qaLabel}
                </label>
                <input
                  id={qaInputId}
                  type="text"
                  value={question}
                  aria-invalid={qaHasError ? 'true' : 'false'}
                  aria-describedby={qaHasError ? qaErrorId : undefined}
                  onChange={(e) => {
                    setQuestion(e.target.value);
                    if (qaError) setQaError(null);
                  }}
                  placeholder={t.qaPlaceholder}
                  className="min-h-[48px] min-w-0 flex-1 border-[length:var(--ft-hairline-width)] border-r-0 border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-2.5 text-[length:var(--ft-min-body-size)] leading-[1.35]"
                />
                <button
                  type="submit"
                  disabled={isAsking || question.trim().length === 0}
                  className="min-h-[48px] shrink-0 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-fg)] px-3 text-[length:var(--ft-min-body-size)] leading-[1.35] text-[var(--ft-bg)] hover:opacity-85 disabled:border-[var(--ft-hairline)] disabled:bg-[var(--ft-disabled)] disabled:text-[var(--ft-ink-secondary)]"
                >
                  {t.qaSubmit}
                </button>
              </form>
              {qaError ? (
                <p id={qaErrorId} role="alert" className="mt-2 break-words text-[0.75rem] leading-[1.35] text-[var(--ft-alert-text)]">
                  {qaError}
                </p>
              ) : null}
            </div>

            {/* Verified Tavily Citations */}
            {safeCitations.length > 0 ? (
              <div className="border-b-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] p-4">
                <h2 className="text-[0.875rem] font-medium leading-[1.35] tracking-[0.24px]">{t.citationsTitle}</h2>
                <ul className="mt-2 flex list-none flex-col gap-1 p-0 text-[0.75rem] leading-[1.35]">
                  {safeCitations.slice(0, 4).map((c) => (
                    <li key={c.url} className="min-w-0">
                      <a
                        href={c.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-[48px] max-w-full items-center break-words underline decoration-[0.5px] underline-offset-2 hover:text-[var(--ft-ink-secondary)]"
                      >
                        {c.title}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {/* Semantic Regions Accordion (hidden when Accessible Region List is active to avoid duplicate rows) */}
            {!regionListMode ? (
              <div className="flex flex-1 flex-col">
                <div className="flex items-center justify-between gap-2 border-b-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-4 py-2.5">
                  <h2 className="text-[0.875rem] font-medium leading-[1.35] tracking-[0.24px]">{t.regionsTitle}</h2>
                  <span aria-hidden="true" className="f13-tnum text-[0.75rem] leading-[1.35] text-[var(--ft-ink-secondary)]">
                    {activeRegionCounter}
                  </span>
                </div>

                <div className="divide-y-[length:var(--ft-hairline-width)] divide-[var(--ft-hairline)]">
                  {sortedRegions.map((region, idx) => {
                    const isOpen = expandedRegionId === region.id;
                    const isIsolated = isolatedRegionId === region.id;
                    const label = locale === 'de' && region.labelDe ? region.labelDe : region.label;
                    const desc =
                      locale === 'de' && region.descriptionDe
                        ? region.descriptionDe
                        : region.description;
                    const indexLabel = String(idx + 1).padStart(2, '0');
                    const safeBase = accordionBaseId.replace(/[^A-Za-z0-9_-]/g, '');
                    const panelId = `ft-acc-${safeBase}-${region.id}`;
                    const spatialMeta = [region.clockBearing, region.neighborHint]
                      .filter((part): part is string => Boolean(part && part.trim().length > 0))
                      .join(' · ');
                    return (
                      <div key={region.id}>
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          aria-controls={panelId}
                          onClick={() => {
                            setRegionExpandOverride({
                              forActiveId: region.id,
                              expandedId: isOpen ? null : region.id,
                            });
                            setActiveRegion(region.id);
                            if (!isOpen) {
                              void controllerRef.current?.speakText(
                                `${label}. ${desc}`,
                                locale,
                                'barge_in'
                              );
                            }
                          }}
                          className="flex min-h-[48px] w-full items-baseline justify-between gap-2 px-4 py-2 text-left text-[length:var(--ft-min-body-size)] leading-[1.35] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)]"
                        >
                          <span className="min-w-0 break-words">
                            <span
                              aria-hidden="true"
                              className="f13-tnum inline-block w-[2.4ch] text-[var(--ft-ink-secondary)]"
                            >
                              {indexLabel}
                            </span>
                            <span aria-hidden="true">- </span>
                            <span>{label}</span>
                          </span>
                          <span aria-hidden="true" className="shrink-0 text-[var(--ft-ink-secondary)]">
                            {isOpen ? '(-)' : '(+)'}
                          </span>
                        </button>

                        <RegionAccordionPanel
                          id={panelId}
                          isOpen={isOpen}
                          onBeforeMatch={() => {
                            setRegionExpandOverride({
                              forActiveId: region.id,
                              expandedId: region.id,
                            });
                            setActiveRegion(region.id);
                          }}
                        >
                          <div>
                            <div className="px-4 pb-3 pt-1 text-[length:var(--ft-min-body-size)] leading-[1.35] text-[var(--ft-ink-secondary)]">
                              <p className="break-words leading-[1.35]">{desc}</p>
                              {spatialMeta ? (
                                <p className="mt-1 break-words text-[0.75rem] leading-[1.35] text-[var(--ft-fg)]">{spatialMeta}</p>
                              ) : null}
                              <div className="mt-2 flex flex-wrap gap-2">
                                <button
                                  type="button"
                                  onClick={() => setIsolatedRegion(isIsolated ? null : region.id)}
                                  className="min-h-[48px] border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-3 text-[0.75rem] leading-[1.35] text-[var(--ft-fg)] hover:bg-[var(--ft-surface-inset)]"
                                >
                                  {isIsolated ? t.showAll : t.isolate}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const hint = controllerRef.current?.getCompassHint(region.id);
                                    if (hint) {
                                      setLastSpokenText(hint);
                                      if (useVoiceStore.getState().muted || !controllerRef.current) {
                                        announceToAT(hint, 'normal');
                                      }
                                      void controllerRef.current?.speakText(hint, locale, 'barge_in');
                                    }
                                  }}
                                  className="min-h-[48px] border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-3 text-[0.75rem] leading-[1.35] text-[var(--ft-fg)] hover:bg-[var(--ft-surface-inset)]"
                                >
                                  {t.compass}
                                </button>
                              </div>
                            </div>
                          </div>
                        </RegionAccordionPanel>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </aside>
        </div>
      </div>
    </AppShell>
  );
}

export default ExplorePage;
