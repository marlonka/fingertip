import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type JSX,
} from 'react';
import type { AppLocale, ExploreSseEvent, TactilePlate } from '@fingertip/shared';
import { AppShell } from '../components/AppShell';
import { TactileSvgCanvas } from '../components/TactileSvgCanvas';
import type {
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

type VoiceIntent =
  | { readonly kind: 'switch_language'; readonly locale: AppLocale }
  | { readonly kind: 'describe' }
  | { readonly kind: 'tour' }
  | { readonly kind: 'around_me' }
  | { readonly kind: 'question'; readonly question: string }
  | { readonly kind: 'draw'; readonly subject: string; readonly prompt: string };

const ALWAYS_ON_REARM_DELAY_MS = 420;
const MANUAL_LISTEN_MAX_MS = 14_000;

// Session-scoped guard so onboarding plays once per app launch without repeating on tab revisit.
let hasSpokenSessionOnboarding = false;

const VOICE_COPY = {
  en: {
    pageHeading: 'Fingertip tactile canvas',
    onboardingGreeting:
      'Welcome to Fingertip. Slide one finger across the screen to feel the human heart. The outer wall vibrates strongly and interior walls gently. My microphone stays on automatically, so just tell me anytime what you want to feel next.',
    switchedEn:
      'Switched to English. Just tell me anytime what you want to feel next.',
    switchedDe:
      'Sprache auf Deutsch gewechselt. Sag mir einfach jederzeit, was du als Nächstes fühlen möchtest.',
    creatingOutline: (subject: string) =>
      `Creating a tactile drawing of ${subject}. Keep listening, I will chime as soon as it is ready.`,
    plateReady: (subject: string) =>
      `Your ${subject} is ready to feel. Slide one finger across the screen to find the outer outline.`,
    didNotCatch:
      'I did not catch that. Just say what you want to feel.',
    alwaysOnEnabled:
      'Always-on microphone enabled. Just speak anytime.',
    alwaysOnPaused:
      'Always-on microphone paused.',
    micUnavailable:
      'Microphone is unavailable. Allow microphone access or open Menu to type what you want to feel.',
    errJudgeLocked:
      'Live drawing requires access unlock. Open Menu to enter the passcode.',
    errRateLimit: 'The drawing queue is busy. Wait a few seconds and try again.',
    errBadInput:
      'I could not turn that into a tactile outline. Name a concrete object, animal, or landmark.',
    errGeneric:
      'I could not finish the drawing right now. Keep exploring the current plate or try again.',
    listeningStatus: 'Listening.',
  },
  de: {
    pageHeading: 'Fingertip Tastfläche',
    onboardingGreeting:
      'Willkommen bei Fingertip. Gleite mit einem Finger über den Bildschirm, um das Herz zu ertasten. Die Außenwand vibriert stark und Innenlinien sanft. Mein Mikrofon bleibt dauerhaft aktiv, sag mir einfach jederzeit, was du als Nächstes fühlen möchtest.',
    switchedEn:
      'Switched to English. Just tell me anytime what you want to feel next.',
    switchedDe:
      'Sprache auf Deutsch gewechselt. Sag mir einfach jederzeit, was du als Nächstes fühlen möchtest.',
    creatingOutline: (subject: string) =>
      `Ich erstelle ein Tastbild von ${subject}. Bleib dran, ich gebe einen Ton, sobald es bereit ist.`,
    plateReady: (subject: string) =>
      `Dein Tastbild ${subject} ist bereit. Gleite mit einem Finger über den Bildschirm, um die Außenlinie zu finden.`,
    didNotCatch:
      'Das habe ich nicht verstanden. Sag mir einfach, was du ertasten möchtest.',
    alwaysOnEnabled:
      'Dauer-Mikrofon aktiviert. Sprich einfach jederzeit.',
    alwaysOnPaused:
      'Dauer-Mikrofon pausiert.',
    micUnavailable:
      'Kein Mikrofon verfügbar. Bitte erlaube den Mikrofonzugriff oder öffne das Menü zur Texteingabe.',
    errJudgeLocked:
      'Für neue Zeichnungen ist der Freigabe-Code erforderlich. Öffne das Menü zur Eingabe.',
    errRateLimit: 'Die Warteschlange ist gerade voll. Bitte versuche es in wenigen Sekunden erneut.',
    errBadInput:
      'Das ließ sich nicht als Tastbild zeichnen. Nenne ein konkretes Objekt, Tier oder Bauwerk.',
    errGeneric:
      'Die Zeichnung konnte gerade nicht abgeschlossen werden. Du kannst das aktuelle Bild weiter ertasten oder es erneut versuchen.',
    listeningStatus: 'Ich höre zu.',
  },
} as const;

function isNativeCapacitorRuntime(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  try {
    return typeof cap?.isNativePlatform === 'function' && cap.isNativePlatform();
  } catch {
    return false;
  }
}

function hasBrowserUserActivation(): boolean {
  if (typeof navigator === 'undefined') {
    return false;
  }
  const nav = navigator as Navigator & { userActivation?: { hasBeenActive?: boolean } };
  return Boolean(nav.userActivation?.hasBeenActive);
}

/**
 * Lightweight self-contained WebAudio earcons for voice confirmation and new-plate arrival.
 * Respects mute state and cleanly closes its transient AudioContext if no shared context exists.
 */
function playGentleChime(kind: 'confirm' | 'arrival'): void {
  if (typeof window === 'undefined' || useVoiceStore.getState().muted) {
    return;
  }
  const AudioCtxCtor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtxCtor) {
    return;
  }
  try {
    const ctx = new AudioCtxCtor();
    const now = ctx.currentTime;
    const notes: ReadonlyArray<{ hz: number; offset: number; dur: number; gain: number }> =
      kind === 'confirm'
        ? [
            { hz: 523.25, offset: 0, dur: 0.08, gain: 0.14 },
            { hz: 659.25, offset: 0.065, dur: 0.11, gain: 0.14 },
          ]
        : [
            { hz: 440, offset: 0, dur: 0.14, gain: 0.13 },
            { hz: 554.37, offset: 0.085, dur: 0.16, gain: 0.13 },
            { hz: 659.25, offset: 0.17, dur: 0.24, gain: 0.14 },
          ];

    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(note.hz, now + note.offset);
      gain.gain.setValueAtTime(0.0001, now + note.offset);
      gain.gain.linearRampToValueAtTime(note.gain, now + note.offset + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + note.offset + note.dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + note.offset);
      osc.stop(now + note.offset + note.dur + 0.02);
    }

    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 650);
  } catch {
    // Ignore audio context restrictions on headless or muted devices.
  }
}

function cleanSubjectPhrase(raw: string): string {
  let cleaned = raw.trim().replace(/[.?!]+$/g, '').trim();

  const prefixes = [
    'please ',
    'can you ',
    'could you ',
    'would you ',
    'i want to feel ',
    'i would like to feel ',
    "i'd like to feel ",
    'i want to see ',
    'i want to touch ',
    'let me feel ',
    'show me ',
    'draw me ',
    'draw ',
    'create ',
    'make me ',
    'make ',
    'generate ',
    'visualize ',
    'feel ',
    'outline of ',
    'picture of ',
    'tactile outline of ',
    'bitte ',
    'kannst du mir ',
    'kannst du ',
    'ich möchte gerne ',
    'ich möchte ',
    'ich will ',
    'lass mich ',
    'zeig mir ',
    'zeige mir ',
    'zeichne mir ',
    'zeichne ',
    'erstelle mir ',
    'erstelle ',
    'mach mir ',
    'mach ',
    'bild von ',
    'tastbild von ',
  ];

  // Strip up to 3 stacked conversational prefixes (e.g. "please can you show me a cat")
  for (let pass = 0; pass < 3; pass += 1) {
    const lower = cleaned.toLowerCase();
    let stripped = false;
    for (const prefix of prefixes) {
      if (lower.startsWith(prefix) && cleaned.length > prefix.length + 1) {
        cleaned = cleaned.slice(prefix.length).trim();
        stripped = true;
        break;
      }
    }
    if (!stripped) {
      break;
    }
  }

  // Strip trailing German verb fragments like "fühlen" / "ertasten" / "sehen"
  const lowerAfter = cleaned.toLowerCase();
  for (const suffix of [' fühlen', ' ertasten', ' sehen', ' zeichnen']) {
    if (lowerAfter.endsWith(suffix) && cleaned.length > suffix.length + 1) {
      cleaned = cleaned.slice(0, cleaned.length - suffix.length).trim();
      break;
    }
  }

  return cleaned || raw.trim();
}

function normalizeSpokenLower(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[.,!?;:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const GERMAN_SWITCH_PHRASES = new Set([
  'german',
  'deutsch',
  'speak german',
  'switch to german',
  'in german',
  'german please',
  'use german',
  'auf deutsch',
  'sprich deutsch',
  'deutsch bitte',
  'wechsle auf deutsch',
  'wechsel auf deutsch',
  'sprache deutsch',
  'stell auf deutsch',
]);

const ENGLISH_SWITCH_PHRASES = new Set([
  'english',
  'englisch',
  'speak english',
  'switch to english',
  'in english',
  'english please',
  'use english',
  'auf englisch',
  'sprich englisch',
  'englisch bitte',
  'wechsle auf englisch',
  'wechsel auf englisch',
  'sprache englisch',
  'stell auf englisch',
]);

const EXPLICIT_DRAW_VERBS = [
  'draw ',
  'show me ',
  'show ',
  'i want to feel ',
  'i would like to feel ',
  "i'd like to feel ",
  'let me feel ',
  'feel a ',
  'feel an ',
  'feel the ',
  'i want to see ',
  'create ',
  'make a ',
  'make an ',
  'generate ',
  'visualize ',
  'sketch ',
  'zeichne ',
  'zeig mir ',
  'zeige mir ',
  'lass mich ',
  'erstelle ',
  'ich möchte ',
  'ich will ',
];

const QUESTION_STARTERS = [
  'what am i',
  'what is under',
  'what is here',
  'what part',
  'which part',
  'where is',
  'where are',
  'why ',
  'how does',
  'how do',
  'how many',
  'how big',
  'how much',
  'how fast',
  'explain ',
  'tell me about',
  'is this ',
  'are there ',
  'was berühre',
  'was fühle',
  'welcher teil',
  'wo ist',
  'wo sind',
  'warum ',
  'wieso ',
  'wie funktioniert',
  'wie viele',
  'wie groß',
  'erklär ',
  'erkläre ',
  'ist das ',
  'gibt es ',
];

export function classifyVoiceIntent(rawTranscript: string, hasCurrentPlate: boolean): VoiceIntent {
  const trimmed = rawTranscript.trim();
  const norm = normalizeSpokenLower(trimmed);

  // 1. Language switch
  if (
    GERMAN_SWITCH_PHRASES.has(norm) ||
    norm.includes('switch to german') ||
    norm.includes('speak german') ||
    norm.includes('auf deutsch') ||
    norm.includes('sprich deutsch')
  ) {
    return { kind: 'switch_language', locale: 'de' };
  }
  if (
    ENGLISH_SWITCH_PHRASES.has(norm) ||
    norm.includes('switch to english') ||
    norm.includes('speak english') ||
    norm.includes('auf englisch') ||
    norm.includes('sprich englisch')
  ) {
    return { kind: 'switch_language', locale: 'en' };
  }

  // 2. Tour / Guide / Around Me / Describe current plate
  if (
    norm === 'tour' ||
    norm === 'guided tour' ||
    norm === 'guide me' ||
    norm === 'führung' ||
    norm === 'führ mich' ||
    norm.includes('guided tour') ||
    norm.includes('guide me through')
  ) {
    return { kind: 'tour' };
  }
  if (
    norm === 'around me' ||
    norm === 'um mich' ||
    norm.includes('around me') ||
    norm.includes('what is around') ||
    norm.includes('was ist um mich') ||
    norm.includes('was ist daneben')
  ) {
    return { kind: 'around_me' };
  }
  if (
    norm === 'describe' ||
    norm === 'describe this' ||
    norm === 'describe it' ||
    norm === 'overview' ||
    norm === 'what is this' ||
    norm === 'what is on screen' ||
    norm === 'what is on the screen' ||
    norm === 'was ist das' ||
    norm === 'beschreib' ||
    norm === 'beschreibe das' ||
    norm === 'überblick'
  ) {
    return { kind: 'describe' };
  }

  // 3. Explicit draw / feel / "what does X look like" request ALWAYS routes to drawing
  if (norm.startsWith('what does ') && norm.includes(' look like')) {
    const subject = norm
      .replace(/^what does\s+/, '')
      .replace(/\s+look like.*$/, '')
      .trim();
    const clean = subject || trimmed;
    return { kind: 'draw', subject: clean, prompt: clean };
  }
  if (norm.startsWith('wie sieht ') && norm.includes(' aus')) {
    const subject = norm
      .replace(/^wie sieht\s+/, '')
      .replace(/\s+aus.*$/, '')
      .trim();
    const clean = subject || trimmed;
    return { kind: 'draw', subject: clean, prompt: clean };
  }
  for (const verb of EXPLICIT_DRAW_VERBS) {
    if (norm.startsWith(verb) || norm.includes(` ${verb}`)) {
      const subject = cleanSubjectPhrase(trimmed);
      return { kind: 'draw', subject, prompt: subject };
    }
  }

  // 4. Question about what they are currently touching
  if (hasCurrentPlate) {
    const startsWithQuestion = QUESTION_STARTERS.some((starter) => norm.startsWith(starter));
    const endsWithQuestionMark = trimmed.endsWith('?');
    if (startsWithQuestion || endsWithQuestionMark) {
      return { kind: 'question', question: trimmed };
    }
  }

  // 5. Default: ANY noun/object/landmark phrase creates a simple tactile outline!
  const subject = cleanSubjectPhrase(trimmed);
  return { kind: 'draw', subject, prompt: subject };
}

export function ExplorePage({ onOpenExport, onOpenJudgeUnlock }: CorePageProps): JSX.Element {
  const locale = useA11yStore((s) => s.locale);
  const setLocale = useA11yStore((s) => s.setLocale);

  const currentPlate = usePlateStore((s) => s.currentPlate);
  const activeRegionId = usePlateStore((s) => s.activeRegionId);
  const setPlate = usePlateStore((s) => s.setPlate);
  const setHighlightedRegions = usePlateStore((s) => s.setHighlightedRegions);
  const setIsolatedRegion = usePlateStore((s) => s.setIsolatedRegion);
  const setActiveBpm = usePlateStore((s) => s.setActiveBpm);
  const setPipeline = usePlateStore((s) => s.setPipeline);
  const setCitations = usePlateStore((s) => s.setCitations);
  const setLastError = usePlateStore((s) => s.setLastError);
  const getFallbackPlate = usePlateStore((s) => s.getFallbackPlate);

  const listening = useVoiceStore((s) => s.listening);
  const speaking = useVoiceStore((s) => s.speaking);
  const interactionId = useVoiceStore((s) => s.interactionId);
  const setListening = useVoiceStore((s) => s.setListening);
  const setLastSpokenText = useVoiceStore((s) => s.setLastSpokenText);
  const setInteractionId = useVoiceStore((s) => s.setInteractionId);

  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [isAsking, setIsAsking] = useState<boolean>(false);
  const [alwaysOnMic, setAlwaysOnMic] = useState<boolean>(true);
  const [onboardingReady, setOnboardingReady] = useState<boolean>(
    () => hasSpokenSessionOnboarding
  );
  const [turnEpoch, setTurnEpoch] = useState<number>(0);

  const controllerRef = useRef<TactileSessionController | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const qaAbortRef = useRef<AbortController | null>(null);
  const hydratedRef = useRef<boolean>(false);
  const pendingOnboardingRef = useRef<boolean>(false);
  const mountedRef = useRef<boolean>(true);

  const alwaysOnMicRef = useRef<boolean>(true);
  const micUnavailableRef = useRef<boolean>(false);
  const processingTurnRef = useRef<boolean>(false);
  const rearmTimerRef = useRef<number | null>(null);
  const manualListenTimeoutRef = useRef<number | null>(null);
  const lockedPinRef = useRef<TactileSpatialPin | null>(null);
  const handleAutoTurnRef = useRef<() => void>(() => {});

  const t = VOICE_COPY[locale];

  const speakAloud = useCallback(
    async (text: string, targetLocale?: AppLocale): Promise<void> => {
      const lang = targetLocale ?? useA11yStore.getState().locale;
      const clean = text.replace(/!+/g, '.').trim();
      if (!clean) {
        return;
      }
      setLastSpokenText(clean);
      const ctrl = controllerRef.current;
      if (useVoiceStore.getState().muted || !ctrl) {
        announceToAT(clean, 'normal', undefined, { allowDuringGradiumSpeech: true });
        return;
      }
      try {
        await ctrl.speakText(clean, lang, 'barge_in');
      } catch {
        announceToAT(clean, 'normal', undefined, { allowDuringGradiumSpeech: true });
      }
    },
    [setLastSpokenText]
  );

  const speakOnboardingOnce = useCallback(async () => {
    if (hasSpokenSessionOnboarding || useVoiceStore.getState().listening) {
      if (mountedRef.current) {
        setOnboardingReady(true);
      }
      return;
    }
    const ctrl = controllerRef.current;
    if (!ctrl) {
      pendingOnboardingRef.current = true;
      return;
    }
    hasSpokenSessionOnboarding = true;
    pendingOnboardingRef.current = false;
    const lang = useA11yStore.getState().locale;
    try {
      await ctrl.unlockAudio();
    } catch {
      // Continue cleanly; speakAloud handles muted/AT fallback.
    }
    try {
      await speakAloud(VOICE_COPY[lang].onboardingGreeting, lang);
    } finally {
      if (mountedRef.current) {
        setOnboardingReady(true);
      }
    }
  }, [speakAloud]);

  // Hydrate initial anatomical F13 Espresso human-heart plate (fallback immediately, then live plate upgrade)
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
        // Offline fallback plate remains active.
      });

    return () => {
      ac.abort();
      if (usePlateStore.getState().currentPlate?.id === fallback.id) {
        hydratedRef.current = false;
      }
    };
  }, [getFallbackPlate, setPlate]);

  // Abort in-flight work, clear timers, and detach auto-turn callback on unmount
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
      qaAbortRef.current?.abort();
      controllerRef.current?.stopProgressPulse();
      controllerRef.current?.setAutoVoiceTurnHandler(null);
      if (rearmTimerRef.current !== null) {
        window.clearTimeout(rearmTimerRef.current);
        rearmTimerRef.current = null;
      }
      if (manualListenTimeoutRef.current !== null) {
        window.clearTimeout(manualListenTimeoutRef.current);
        manualListenTimeoutRef.current = null;
      }
    };
  }, []);

  const handleControllerReady = useCallback(
    (ctrl: TactileSessionController) => {
      controllerRef.current = ctrl;
      ctrl.setAutoVoiceTurnHandler(() => {
        handleAutoTurnRef.current();
      });
      if (hasSpokenSessionOnboarding) {
        setOnboardingReady(true);
        return;
      }
      if (
        pendingOnboardingRef.current ||
        isNativeCapacitorRuntime() ||
        hasBrowserUserActivation() ||
        usePlateStore.getState().audioUnlocked
      ) {
        void speakOnboardingOnce();
      }
    },
    [speakOnboardingOnce]
  );

  const handleFirstUserGesture = useCallback(() => {
    if (hasSpokenSessionOnboarding) {
      return;
    }
    void speakOnboardingOnce();
  }, [speakOnboardingOnce]);

  const runVoiceDraw = useCallback(
    async (subjectLabel: string, promptText: string) => {
      const cleanedPrompt = promptText.trim();
      const displaySubject = subjectLabel.trim() || cleanedPrompt;
      if (!cleanedPrompt) {
        return;
      }

      const activeLocale = useA11yStore.getState().locale;
      const copy = VOICE_COPY[activeLocale];

      abortRef.current?.abort();
      qaAbortRef.current?.abort();
      controllerRef.current?.stopProgressPulse();
      const ac = new AbortController();
      abortRef.current = ac;

      setIsGenerating(true);
      setLastError(null);
      setPipeline({ stage: 'analyze', elapsedMs: 0, detail: cleanedPrompt });

      // Immediately tell the blind user we are drawing in the background.
      void speakAloud(copy.creatingOutline(displaySubject), activeLocale);
      controllerRef.current?.startProgressPulse();

      const onEvent = (event: ExploreSseEvent) => {
        if (ac.signal.aborted || abortRef.current !== ac) return;
        const langNow = useA11yStore.getState().locale;
        const copyNow = VOICE_COPY[langNow];

        if (event.type === 'stage') {
          setPipeline({
            stage: event.stage,
            elapsedMs: event.elapsedMs,
            detail: event.detail,
          });
        } else if (event.type === 'citations') {
          setCitations(event.citations);
        } else if (event.type === 'tier1_preview') {
          const basePlate = usePlateStore.getState().currentPlate ?? getFallbackPlate('human-heart');
          const previewPlate: TactilePlate = {
            ...basePlate,
            id: `preview-${Date.now()}`,
            title: event.headline || displaySubject,
            prompt: cleanedPrompt,
            svg: event.svg,
            photoUrl: null,
            livingAid: {
              ...basePlate.livingAid,
              regions: event.regions,
              overviewSummary: event.headline,
            },
          };
          setPlate(previewPlate);
        } else if (event.type === 'voice_answer') {
          controllerRef.current?.stopProgressPulse();
          setCitations(event.citations);
          playGentleChime('arrival');
          void speakAloud(event.text, langNow);
        } else if (event.type === 'plate_ready') {
          controllerRef.current?.stopProgressPulse();
          controllerRef.current?.clearSpatialPin();
          lockedPinRef.current = null;
          setPlate(event.plate);
          setCitations(event.plate.citations);
          setIsolatedRegion(null);
          setHighlightedRegions([]);
          if (event.plate.livingAid.baseBpm) {
            setActiveBpm(event.plate.livingAid.baseBpm);
          }
          const readyTitle =
            langNow === 'de' && event.plate.titleDe
              ? event.plate.titleDe
              : event.plate.title || displaySubject;
          playGentleChime('arrival');
          void speakAloud(copyNow.plateReady(readyTitle), langNow);
        } else if (event.type === 'error') {
          controllerRef.current?.stopProgressPulse();
          setLastError(event.problem.detail);
          setPipeline({ stage: 'error', elapsedMs: 0, detail: event.problem.detail });
          void speakAloud(event.problem.detail || copyNow.errGeneric, langNow);
        } else if (event.type === 'done') {
          controllerRef.current?.stopProgressPulse();
          setPipeline({ stage: 'done', elapsedMs: event.elapsedMs, detail: 'done' });
        }
      };

      try {
        await streamExplore(
          {
            prompt: cleanedPrompt,
            language: activeLocale,
            appLocale: activeLocale,
            labels: false,
            photo: false,
            includeLiveWeb: true,
            previousInteractionId: interactionId ?? undefined,
          },
          onEvent,
          ac.signal
        );
      } catch (err: unknown) {
        if (ac.signal.aborted || abortRef.current !== ac) return;
        const langNow = useA11yStore.getState().locale;
        const copyNow = VOICE_COPY[langNow];
        let spokenError: string = copyNow.errGeneric;
        if (err instanceof ApiProblemError) {
          if (err.problem.status === 401) {
            spokenError = copyNow.errJudgeLocked;
            onOpenJudgeUnlock?.();
          } else if (err.problem.status === 429) {
            spokenError = copyNow.errRateLimit;
          } else if (err.problem.status === 400 || err.problem.status === 422) {
            spokenError = copyNow.errBadInput;
          } else if (err.problem.detail) {
            spokenError = err.problem.detail;
          }
        }
        setLastError(spokenError);
        setPipeline({ stage: 'error', elapsedMs: 0, detail: 'error' });
        void speakAloud(spokenError, langNow);
      } finally {
        if (abortRef.current === ac) {
          controllerRef.current?.stopProgressPulse();
          setIsGenerating(false);
        }
      }
    },
    [
      interactionId,
      setLastError,
      setPipeline,
      setCitations,
      setPlate,
      setIsolatedRegion,
      setHighlightedRegions,
      setActiveBpm,
      getFallbackPlate,
      onOpenJudgeUnlock,
      speakAloud,
    ]
  );

  const runFingerQuestion = useCallback(
    async (rawQuestion: string, pinOverride?: TactileSpatialPin | null) => {
      const cleaned = rawQuestion.trim();
      if (!cleaned) {
        return;
      }
      const plate = usePlateStore.getState().currentPlate;
      if (!plate) {
        return;
      }
      const plateId = plate.id;
      const activeLocale = useA11yStore.getState().locale;

      qaAbortRef.current?.abort();
      const ac = new AbortController();
      qaAbortRef.current = ac;

      setIsAsking(true);
      setLastError(null);

      const activePin =
        pinOverride ?? lockedPinRef.current ?? controllerRef.current?.getSpatialPin() ?? null;
      const effectiveRegionId = activePin?.regionId ?? activeRegionId ?? undefined;
      const effectivePointerNorm = activePin
        ? { x: activePin.xNorm, y: activePin.yNorm }
        : undefined;

      try {
        const res = await askFingerQuery(
          {
            plateId,
            question: cleaned,
            language: activeLocale,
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
        await speakAloud(res.answer, activeLocale);
      } catch (err: unknown) {
        if (
          ac.signal.aborted ||
          qaAbortRef.current !== ac ||
          usePlateStore.getState().currentPlate?.id !== plateId
        ) {
          return;
        }
        const copyNow = VOICE_COPY[activeLocale];
        if (err instanceof ApiProblemError && err.problem.status === 401) {
          onOpenJudgeUnlock?.();
          await speakAloud(copyNow.errJudgeLocked, activeLocale);
          return;
        }
        // Graceful offline/local spatial fallback so blind users still hear what they touched.
        const region = plate.livingAid.regions.find((r) => r.id === effectiveRegionId);
        const fallbackDesc = region
          ? activeLocale === 'de' && region.descriptionDe
            ? region.descriptionDe
            : region.description
          : activeLocale === 'de' && plate.livingAid.overviewSummaryDe
            ? plate.livingAid.overviewSummaryDe
            : plate.livingAid.overviewSummary;
        await speakAloud(fallbackDesc || copyNow.errGeneric, activeLocale);
      } finally {
        if (qaAbortRef.current === ac) {
          setIsAsking(false);
        }
      }
    },
    [
      activeRegionId,
      interactionId,
      setLastError,
      setHighlightedRegions,
      setIsolatedRegion,
      setActiveBpm,
      setCitations,
      setInteractionId,
      onOpenJudgeUnlock,
      speakAloud,
    ]
  );

  const clearManualListenTimeout = useCallback(() => {
    if (manualListenTimeoutRef.current !== null) {
      window.clearTimeout(manualListenTimeoutRef.current);
      manualListenTimeoutRef.current = null;
    }
  }, []);

  const stopVoiceCaptureAndHandle = useCallback(
    async (isAutoTurn: boolean) => {
      clearManualListenTimeout();
      if (processingTurnRef.current) {
        return;
      }

      const controller = controllerRef.current;
      if (!controller || !useVoiceStore.getState().listening) {
        return;
      }

      processingTurnRef.current = true;
      setListening(false);
      const activeLocale = useA11yStore.getState().locale;
      const copy = VOICE_COPY[activeLocale];

      try {
        let transcript = '';
        try {
          transcript = (await controller.stopHoldToAsk()).trim();
        } catch {
          transcript = '';
        }

        // Suppress ambient noise silently in always-on mode so the app never nags the user.
        if (transcript.length < 2) {
          if (!isAutoTurn) {
            controller.stopSpeech();
            await speakAloud(copy.didNotCatch, activeLocale);
          }
          return;
        }

        controller.stopSpeech();
        playGentleChime('confirm');
        lockedPinRef.current = controller.lockSpatialPin();

        const plateNow = usePlateStore.getState().currentPlate;
        const intent = classifyVoiceIntent(transcript, Boolean(plateNow));

        if (intent.kind === 'switch_language') {
          setLocale(intent.locale);
          const confirmMsg =
            intent.locale === 'de' ? VOICE_COPY.de.switchedDe : VOICE_COPY.en.switchedEn;
          await speakAloud(confirmMsg, intent.locale);
          return;
        }

        if (intent.kind === 'describe') {
          await controller.speakOverview();
          return;
        }

        if (intent.kind === 'tour') {
          if (plateNow && plateNow.livingAid.regions.length > 0) {
            controller.startGuidedTour();
          } else {
            await controller.speakOverview();
          }
          return;
        }

        if (intent.kind === 'around_me') {
          await controller.announceAroundMe();
          return;
        }

        if (intent.kind === 'question') {
          await runFingerQuestion(intent.question, lockedPinRef.current);
          return;
        }

        await runVoiceDraw(intent.subject, intent.prompt);
      } finally {
        processingTurnRef.current = false;
        if (mountedRef.current) {
          setTurnEpoch((n) => n + 1);
        }
      }
    },
    [
      clearManualListenTimeout,
      setListening,
      setLocale,
      speakAloud,
      runFingerQuestion,
      runVoiceDraw,
    ]
  );

  // Keep auto-turn callback pointing at latest handler without re-registering controller.
  useEffect(() => {
    handleAutoTurnRef.current = () => {
      void stopVoiceCaptureAndHandle(true);
    };
  }, [stopVoiceCaptureAndHandle]);

  const startVoiceCapture = useCallback(
    async (mode: 'always_on' | 'manual') => {
      if (
        !mountedRef.current ||
        processingTurnRef.current ||
        (mode === 'always_on' && (!alwaysOnMicRef.current || micUnavailableRef.current))
      ) {
        return;
      }

      const controller = controllerRef.current;
      if (!controller || useVoiceStore.getState().listening) {
        return;
      }
      if (mode === 'always_on' && useVoiceStore.getState().speaking) {
        return;
      }

      hasSpokenSessionOnboarding = true;
      pendingOnboardingRef.current = false;

      const activeLocale = useA11yStore.getState().locale;
      const copy = VOICE_COPY[activeLocale];

      if (mode === 'manual') {
        controller.stopGuidedTour();
        controller.stopSpeech();
        lockedPinRef.current = controller.lockSpatialPin();
        announceToAT(copy.listeningStatus, 'normal', undefined, { allowDuringGradiumSpeech: true });
      }

      const plateNow = usePlateStore.getState().currentPlate;
      const keywords = plateNow?.livingAid.regions.map((r) =>
        activeLocale === 'de' && r.labelDe ? r.labelDe : r.label
      );

      try {
        await controller.startHoldToAsk(activeLocale, keywords, {
          bargeIn: mode === 'manual',
        });
        if (!useVoiceStore.getState().listening) {
          micUnavailableRef.current = true;
          if (mode === 'manual') {
            await speakAloud(copy.micUnavailable, activeLocale);
          }
        }
      } catch {
        setListening(false);
        micUnavailableRef.current = true;
        if (mode === 'manual') {
          clearManualListenTimeout();
          await speakAloud(copy.micUnavailable, activeLocale);
        }
      }
    },
    [setListening, clearManualListenTimeout, speakAloud]
  );

  // Always-on hands-free auto-arm loop: opens mic smoothly right after speech finishes.
  useEffect(() => {
    if (rearmTimerRef.current !== null) {
      window.clearTimeout(rearmTimerRef.current);
      rearmTimerRef.current = null;
    }
    if (
      !alwaysOnMic ||
      !onboardingReady ||
      listening ||
      speaking ||
      isGenerating ||
      isAsking ||
      micUnavailableRef.current ||
      processingTurnRef.current
    ) {
      return;
    }

    rearmTimerRef.current = window.setTimeout(() => {
      rearmTimerRef.current = null;
      void startVoiceCapture('always_on');
    }, ALWAYS_ON_REARM_DELAY_MS);

    return () => {
      if (rearmTimerRef.current !== null) {
        window.clearTimeout(rearmTimerRef.current);
        rearmTimerRef.current = null;
      }
    };
  }, [
    alwaysOnMic,
    onboardingReady,
    listening,
    speaking,
    isGenerating,
    isAsking,
    turnEpoch,
    startVoiceCapture,
  ]);

  const handleToggleAlwaysOnMic = useCallback(() => {
    const next = !alwaysOnMicRef.current;
    alwaysOnMicRef.current = next;
    setAlwaysOnMic(next);
    const activeLocale = useA11yStore.getState().locale;
    const copy = VOICE_COPY[activeLocale];

    if (!next) {
      if (rearmTimerRef.current !== null) {
        window.clearTimeout(rearmTimerRef.current);
        rearmTimerRef.current = null;
      }
      if (useVoiceStore.getState().listening) {
        setListening(false);
        void controllerRef.current?.stopHoldToAsk().catch(() => {});
      }
      void speakAloud(copy.alwaysOnPaused, activeLocale);
    } else {
      micUnavailableRef.current = false;
      hasSpokenSessionOnboarding = true;
      setOnboardingReady(true);
      void speakAloud(copy.alwaysOnEnabled, activeLocale);
    }
  }, [setListening, speakAloud]);

  // Hardware Volume Down / Alt+H hands-free voice turn trigger
  useEffect(() => {
    return subscribeHardwareActions((action) => {
      if (action !== 'hold_to_ask') return;
      if (useVoiceStore.getState().listening) {
        void stopVoiceCaptureAndHandle(false);
      } else {
        micUnavailableRef.current = false;
        void startVoiceCapture('manual');
        clearManualListenTimeout();
        manualListenTimeoutRef.current = window.setTimeout(() => {
          manualListenTimeoutRef.current = null;
          if (useVoiceStore.getState().listening) {
            void stopVoiceCaptureAndHandle(false);
          }
        }, MANUAL_LISTEN_MAX_MS);
      }
    });
  }, [stopVoiceCaptureAndHandle, startVoiceCapture, clearManualListenTimeout]);

  // Menu drawer typed fallback for noisy hackathon rooms
  const handleTypedPrompt = useCallback(
    (rawPrompt: string) => {
      hasSpokenSessionOnboarding = true;
      pendingOnboardingRef.current = false;
      setOnboardingReady(true);
      const subject = cleanSubjectPhrase(rawPrompt);
      void runVoiceDraw(subject, rawPrompt);
    },
    [runVoiceDraw]
  );

  const activePlate = currentPlate ?? getFallbackPlate('human-heart');
  const isBusy = isGenerating || isAsking;

  const voiceIndicatorState = isBusy
    ? 'busy'
    : listening
      ? 'listening'
      : speaking
        ? 'speaking'
        : alwaysOnMic
          ? 'armed'
          : 'paused';

  const voiceIndicatorClass = isBusy
    ? 'bg-[#111111]'
    : listening || speaking
      ? 'bg-[#FFCF22]'
      : alwaysOnMic
        ? 'bg-[#FFCF22]/55'
        : 'bg-[var(--ft-hairline)]';

  return (
    <AppShell
      activeTab="explore"
      fullViewport
      onOpenExport={onOpenExport}
      onOpenJudgeUnlock={onOpenJudgeUnlock}
      onSubmitPrompt={handleTypedPrompt}
      promptBusy={isGenerating}
      alwaysOnMic={alwaysOnMic}
      onToggleAlwaysOnMic={handleToggleAlwaysOnMic}
    >
      <div
        onPointerDownCapture={handleFirstUserGesture}
        onClickCapture={handleFirstUserGesture}
        className="flex min-h-0 flex-1 flex-col bg-[var(--ft-bg)]"
      >
        <h1 className="sr-only">{t.pageHeading}</h1>

        {/* ~95% Pure, Edge-to-Edge Tactile SVG Canvas on F13 Signature White — zero bottom buttons */}
        <section className="flex min-h-0 flex-1 flex-col bg-[var(--ft-bg)]">
          <TactileSvgCanvas
            plate={activePlate}
            mode="interactive"
            fillHeight
            showControls={false}
            showPhotoLayer={false}
            showRaycast={false}
            showBezierAnchors={false}
            spatialPin={null}
            onControllerReady={handleControllerReady}
          />
        </section>

        {/* Razor-thin 4px Swiss always-on voice status hairline (visual cue only, zero tap chrome) */}
        <div
          data-voice-agent-indicator="true"
          data-voice-state={voiceIndicatorState}
          aria-hidden="true"
          className={`f13-safe-bottom h-[4px] w-full shrink-0 transition-colors duration-200 ${voiceIndicatorClass}`}
        />
      </div>
    </AppShell>
  );
}

export default ExplorePage;
