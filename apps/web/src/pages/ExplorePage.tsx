import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type JSX,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type { AppLocale, ExploreSseEvent, TactilePlate } from '@fingertip/shared';
import { AppShell } from '../components/AppShell';
import { TactileSvgCanvas } from '../components/TactileSvgCanvas';
import type {
  TactileSessionController,
  TactileSpatialPin,
} from '../engine/TactileSessionController';
import { announceToAT, clearPendingLiveRegions } from '../platform/a11yAnnouncer';
import {
  ApiProblemError,
  converseVoice,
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

const HOLD_TO_SPEAK_THRESHOLD_MS = 380;
const TAP_LISTEN_MAX_MS = 60_000;
const VOICE_CAPTURE_MIN_STOP_MS = 350;
const VOICE_POINTER_CLICK_DEDUP_MS = 500;

export type VoiceListenMode = 'hold' | 'tap';

export interface VoiceButtonGestureState {
  activePointerId: number | null;
  pressStartMs: number;
  startedOnDown: boolean;
  tapMode: boolean;
  lastPointerEventMs: number;
  pointerGestureHandled: boolean;
  captureStartedAtMs: number;
}

export type VoiceButtonAction =
  | { readonly kind: 'noop' }
  | { readonly kind: 'start'; readonly mode: VoiceListenMode; readonly armTapTimeout: boolean }
  | { readonly kind: 'promote_tap' }
  | { readonly kind: 'stop' };

export function createVoiceButtonGestureState(): VoiceButtonGestureState {
  return {
    activePointerId: null,
    pressStartMs: 0,
    startedOnDown: false,
    tapMode: false,
    lastPointerEventMs: Number.NEGATIVE_INFINITY,
    pointerGestureHandled: false,
    captureStartedAtMs: Number.NEGATIVE_INFINITY,
  };
}

export function reduceVoiceBarPointerDown(
  state: VoiceButtonGestureState,
  input: {
    readonly pointerId: number;
    readonly pointerType: string;
    readonly button: number;
    readonly now: number;
    readonly listening: boolean;
  }
): VoiceButtonAction {
  if (input.pointerType === 'mouse' && input.button !== 0) {
    return { kind: 'noop' };
  }
  state.activePointerId = input.pointerId;
  state.pressStartMs = input.now;
  state.lastPointerEventMs = input.now;
  state.pointerGestureHandled = true;

  if (input.listening) {
    state.startedOnDown = false;
    return { kind: 'noop' };
  }

  state.startedOnDown = true;
  state.tapMode = false;
  return { kind: 'start', mode: 'hold', armTapTimeout: false };
}

export function reduceVoiceBarPointerUp(
  state: VoiceButtonGestureState,
  input: {
    readonly pointerId: number;
    readonly now: number;
    readonly listening: boolean;
  }
): VoiceButtonAction {
  if (state.activePointerId !== input.pointerId) {
    return { kind: 'noop' };
  }
  state.activePointerId = null;
  state.lastPointerEventMs = input.now;

  if (!state.startedOnDown) {
    // Second tap while already listening -> stop only after anti-double-trigger guard.
    if (input.listening && input.now - state.captureStartedAtMs >= VOICE_CAPTURE_MIN_STOP_MS) {
      return { kind: 'stop' };
    }
    return { kind: 'noop' };
  }

  if (!input.listening) {
    return { kind: 'noop' };
  }

  const holdMs = input.now - state.pressStartMs;
  if (holdMs >= HOLD_TO_SPEAK_THRESHOLD_MS) {
    // Hold-to-talk release -> stop and send full spoken prompt.
    return { kind: 'stop' };
  }

  // Quick tap (< 380ms) or VoiceOver synthetic down+up -> stay listening in Tap-to-Talk.
  state.tapMode = true;
  return { kind: 'promote_tap' };
}

export function reduceVoiceBarPointerCancel(
  state: VoiceButtonGestureState,
  input: {
    readonly pointerId: number;
    readonly now: number;
    readonly listening: boolean;
  }
): VoiceButtonAction {
  if (state.activePointerId !== input.pointerId) {
    return { kind: 'noop' };
  }
  state.activePointerId = null;
  state.lastPointerEventMs = input.now;
  state.pointerGestureHandled = false;

  if (state.startedOnDown && input.listening) {
    const holdMs = input.now - state.pressStartMs;
    if (holdMs >= HOLD_TO_SPEAK_THRESHOLD_MS) {
      return { kind: 'stop' };
    }
    // Promote cleanly to Tap-to-Talk so the microphone is never orphaned on gesture cancel.
    state.tapMode = true;
    return { kind: 'promote_tap' };
  }

  return { kind: 'noop' };
}

export function reduceVoiceBarClick(
  state: VoiceButtonGestureState,
  input: {
    readonly now: number;
    readonly listening: boolean;
  }
): VoiceButtonAction {
  // Monotonic pointer-sequence dedup: suppresses compatibility clicks (including iOS VoiceOver
  // `detail === 0` clicks after synthetic pointerdown/pointerup) without leaking a stale
  // `pointerGestureHandled` flag if a previous pointerup never produced a click.
  const withinPointerWindow =
    input.now - state.lastPointerEventMs < VOICE_POINTER_CLICK_DEDUP_MS;
  if (withinPointerWindow || (state.pointerGestureHandled && state.activePointerId !== null)) {
    state.pointerGestureHandled = false;
    return { kind: 'noop' };
  }
  state.pointerGestureHandled = false;

  // Pure keyboard Enter/Space or pure AT click-only activation toggles Tap-to-Talk cleanly.
  if (input.listening) {
    if (input.now - state.captureStartedAtMs >= VOICE_CAPTURE_MIN_STOP_MS) {
      return { kind: 'stop' };
    }
    return { kind: 'noop' };
  }

  state.tapMode = true;
  return { kind: 'start', mode: 'tap', armTapTimeout: true };
}

// Session-scoped guard so onboarding plays once per app launch without repeating on tab revisit.
let hasSpokenSessionOnboarding = false;

const VOICE_COPY = {
  en: {
    pageHeading: 'Fingertip tactile canvas',
    readyLabel: 'Hold or tap to talk',
    listeningHoldLabel: 'Listening — release to send',
    listeningTapLabel: 'Listening — tap again to send',
    voiceBarHint:
      'Tap once to start speaking and tap again to send, or press and hold while you talk and release to send. With VoiceOver or TalkBack, double-tap once to speak and double-tap again to send.',
    thinkingLabel: 'Thinking…',
    drawingLabel: 'Drawing…',
    onboardingGreeting:
      'Welcome to Fingertip. Slide one finger across the middle of the screen to feel the human heart. The outer wall vibrates strongly and interior walls gently. Whenever you want to talk to me or feel something new, tap the wide button at the bottom once to speak and tap again to send, or hold it down while you talk.',
    plateReady: (subject: string) =>
      `Your ${subject} is ready to feel. Slide one finger across the screen to find the outer outline.`,
    didNotCatch:
      'I did not catch that. Tap the wide button at the bottom once to speak and tap again to send, or hold it down while you talk.',
    micUnavailable:
      'Microphone is unavailable. Allow microphone access or open Menu to type what you want to feel.',
    errJudgeLocked:
      'Live drawing requires access unlock. Open Menu to enter the passcode.',
    errRateLimit: 'The drawing queue is busy. Wait a few seconds and try again.',
    errBadInput:
      'I could not turn that into a tactile outline. Name a concrete object, animal, or landmark.',
    errGeneric:
      'I could not finish that drawing right now. Keep feeling this plate, or press the bottom button to ask again.',
    talkButtonFirstCue: 'Talk button. Lift and tap once to talk, or press and hold.',
    talkButtonShortCue: 'Talk button.',
  },
  de: {
    pageHeading: 'Fingertip Tastfläche',
    readyLabel: 'Halten oder tippen zum Sprechen',
    listeningHoldLabel: 'Ich höre zu — loslassen zum Senden',
    listeningTapLabel: 'Ich höre zu — erneut tippen zum Senden',
    voiceBarHint:
      'Einmal tippen zum Sprechen und erneut tippen zum Senden, oder beim Sprechen gedrückt halten und loslassen. Mit VoiceOver oder TalkBack einmal doppeltippen zum Sprechen und erneut doppeltippen zum Senden.',
    thinkingLabel: 'Denke nach…',
    drawingLabel: 'Erstelle Tastbild…',
    onboardingGreeting:
      'Willkommen bei Fingertip. Gleite mit einem Finger über die Mitte des Bildschirms, um das Herz zu ertasten. Die Außenwand vibriert stark und Innenlinien sanft. Wenn du mit mir sprechen oder etwas Neues fühlen möchtest, tippe die breite Taste ganz unten einmal an zum Sprechen und erneut zum Senden, oder halte sie beim Sprechen gedrückt.',
    plateReady: (subject: string) =>
      `Dein Tastbild ${subject} ist bereit. Gleite mit einem Finger über den Bildschirm, um die Außenlinie zu finden.`,
    didNotCatch:
      'Das habe ich nicht verstanden. Tippe die breite Taste ganz unten einmal an zum Sprechen und erneut zum Senden, oder halte sie beim Sprechen gedrückt.',
    micUnavailable:
      'Kein Mikrofon verfügbar. Bitte erlaube den Mikrofonzugriff oder öffne das Menü zur Texteingabe.',
    errJudgeLocked:
      'Für neue Zeichnungen ist der Freigabe-Code erforderlich. Öffne das Menü zur Eingabe.',
    errRateLimit: 'Die Warteschlange ist gerade voll. Bitte versuche es in wenigen Sekunden erneut.',
    errBadInput:
      'Das ließ sich nicht als Tastbild zeichnen. Nenne ein konkretes Objekt, Tier oder Bauwerk.',
    errGeneric:
      'Die Zeichnung hat gerade nicht geklappt. Du kannst dieses Bild weiter ertasten oder es über die untere Taste noch einmal versuchen.',
    talkButtonFirstCue: 'Sprechen-Taste. Finger heben, dann einmal tippen oder gedrückt halten.',
    talkButtonShortCue: 'Sprechen-Taste.',
  },
} as const;

function ensureSentenceEnding(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) {
    return '';
  }
  return /[.?:]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

function startsWithTitleBoundary(overview: string, title: string): boolean {
  if (!title || !overview) {
    return false;
  }
  if (!overview.toLowerCase().startsWith(title.toLowerCase())) {
    return false;
  }
  const remainder = overview.slice(title.length);
  return remainder.length === 0 || /^[\s.,:;—–-]/.test(remainder);
}

/**
 * Builds the immediate spoken explanation when a freshly generated plate arrives,
 * pairing the localized title with `overviewSummary` without duplicating a leading title.
 */
export function buildPlateArrivalNarration(
  plate: TactilePlate,
  fallbackSubject: string,
  locale: AppLocale,
  playedReadyCue: boolean
): string {
  const rawTitle =
    locale === 'de' && plate.titleDe ? plate.titleDe : plate.title || fallbackSubject;
  const cleanTitle = rawTitle.replace(/!+/g, '').replace(/\.+$/g, '').trim();
  const rawOverview =
    locale === 'de' && plate.livingAid.overviewSummaryDe
      ? plate.livingAid.overviewSummaryDe
      : plate.livingAid.overviewSummary;
  const cleanOverview = rawOverview.replace(/!+/g, '.').replace(/\s+/g, ' ').trim();
  const hasLeadingTitle = startsWithTitleBoundary(cleanOverview, cleanTitle);

  if (playedReadyCue) {
    if (cleanOverview) {
      if (!cleanTitle || hasLeadingTitle) {
        return ensureSentenceEnding(cleanOverview);
      }
      return `${cleanTitle}. ${ensureSentenceEnding(cleanOverview)}`;
    }
    return cleanTitle ? `${cleanTitle}.` : '';
  }

  const readyLead = VOICE_COPY[locale].plateReady(cleanTitle || fallbackSubject.trim());
  if (!cleanOverview) {
    return readyLead;
  }
  const overviewRemainder = hasLeadingTitle
    ? cleanOverview.slice(cleanTitle.length).replace(/^[\s.,:;—–-]+/, '').trim()
    : cleanOverview;
  return overviewRemainder ? `${readyLead} ${ensureSentenceEnding(overviewRemainder)}` : readyLead;
}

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

function cleanSubjectPhrase(raw: string): string {
  return raw.trim().replace(/[.?!]+$/g, '').trim() || raw.trim();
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
  const interactionId = useVoiceStore((s) => s.interactionId);
  const setListening = useVoiceStore((s) => s.setListening);
  const setLastSpokenText = useVoiceStore((s) => s.setLastSpokenText);
  const setInteractionId = useVoiceStore((s) => s.setInteractionId);

  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [isThinking, setIsThinking] = useState<boolean>(false);
  const [listenMode, setListenMode] = useState<VoiceListenMode>('hold');
  const voiceBarHintId = useId();

  const controllerRef = useRef<TactileSessionController | null>(null);
  const voiceBarRef = useRef<HTMLButtonElement | null>(null);
  const isGeneratingRef = useRef<boolean>(false);
  isGeneratingRef.current = isGenerating;
  const lastDockAnnounceMsRef = useRef<number>(Number.NEGATIVE_INFINITY);
  const hasAnnouncedDockFullRef = useRef<boolean>(false);
  const abortRef = useRef<AbortController | null>(null);
  const converseAbortRef = useRef<AbortController | null>(null);
  const hydratedRef = useRef<boolean>(false);
  const pendingOnboardingRef = useRef<boolean>(false);

  // Hybrid Hold-to-Talk + Tap-to-Start / Tap-to-Stop gesture state
  const voiceGestureRef = useRef<VoiceButtonGestureState>(createVoiceButtonGestureState());
  const tapListenTimeoutRef = useRef<number | null>(null);
  const processingTurnRef = useRef<boolean>(false);
  const lockedPinRef = useRef<TactileSpatialPin | null>(null);

  const t = VOICE_COPY[locale];

  const playVoiceChime = useCallback((kind: 'mic_open' | 'confirm' | 'arrival') => {
    controllerRef.current?.playVoiceChime(kind);
  }, []);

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
        announceToAT(clean, 'normal', undefined, {
          channel: 'canvas',
          forceFallback: true,
        });
        return;
      }
      try {
        await ctrl.speakText(clean, lang, 'barge_in');
      } catch {
        announceToAT(clean, 'normal', undefined, {
          channel: 'canvas',
          forceFallback: true,
        });
      }
    },
    [setLastSpokenText]
  );

  const speakOnboardingOnce = useCallback(async () => {
    if (hasSpokenSessionOnboarding || useVoiceStore.getState().listening) {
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
    const playedCue = await ctrl.playVoiceCue('welcome', lang);
    if (!playedCue) {
      await speakAloud(VOICE_COPY[lang].onboardingGreeting, lang);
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

  // Abort in-flight work and clear timers on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      converseAbortRef.current?.abort();
      controllerRef.current?.stopProgressPulse();
      controllerRef.current?.setAutoVoiceTurnHandler(null);
      if (tapListenTimeoutRef.current !== null) {
        window.clearTimeout(tapListenTimeoutRef.current);
        tapListenTimeoutRef.current = null;
      }
    };
  }, []);

  const handleControllerReady = useCallback(
    (ctrl: TactileSessionController) => {
      controllerRef.current = ctrl;
      // Disable semantic-VAD auto-cutoff: Tap-to-Talk stays open until the user taps again
      // (or presses Volume Down / Alt+H), and Hold-to-Talk sends on release.
      ctrl.setAutoVoiceTurnHandler(null);
      if (hasSpokenSessionOnboarding) {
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

  const handleFirstUserGesture = useCallback(
    (event: ReactPointerEvent<HTMLDivElement> | ReactMouseEvent<HTMLDivElement>) => {
      if (hasSpokenSessionOnboarding) {
        return;
      }
      const target = event.target;
      if (!(target instanceof Element)) {
        return;
      }
      // If user's very first touch is directly on the Voice Bar, skip onboarding so we never talk over their mic.
      if (target.closest('[data-voice-agent-bar="true"]')) {
        hasSpokenSessionOnboarding = true;
        pendingOnboardingRef.current = false;
        return;
      }
      // Only trigger onboarding when the first touch lands inside the tactile plate stage
      // (never over header/Menu/Talk bar so VoiceOver does not double-speak).
      if (!target.closest('[data-ft-plate-stage="true"]')) {
        return;
      }
      void speakOnboardingOnce();
    },
    [speakOnboardingOnce]
  );

  const runVoiceDraw = useCallback(
    async (subjectLabel: string, promptText: string, introReply?: string) => {
      const cleanedPrompt = promptText.trim();
      const displaySubject = subjectLabel.trim() || cleanedPrompt;
      if (!cleanedPrompt) {
        return;
      }

      const activeLocale = useA11yStore.getState().locale;

      abortRef.current?.abort();
      controllerRef.current?.stopProgressPulse();
      const ac = new AbortController();
      abortRef.current = ac;

      setIsGenerating(true);
      setLastError(null);
      setPipeline({ stage: 'analyze', elapsedMs: 0, detail: cleanedPrompt });

      // Start progress heartbeat + scheduled reassuring pre-baked voice check-ins (6.5s, 14.5s, 24s+).
      // Speak Gemini's natural personalized confirmation if provided, otherwise play 0ms instant local start cue.
      if (introReply && introReply.trim().length > 0) {
        controllerRef.current?.startProgressPulse({ speakStart: false, locale: activeLocale });
        void speakAloud(introReply, activeLocale);
      } else {
        controllerRef.current?.startProgressPulse({ speakStart: true, locale: activeLocale });
      }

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
          playVoiceChime('arrival');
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
          playVoiceChime('arrival');
          // 0ms instant local completion voice + celebratory double haptic burst, followed immediately
          // by the localized title and tactile overview summary so the user knows what arrived.
          void (async () => {
            const ctrlNow = controllerRef.current;
            const playedReadyCue = ctrlNow
              ? await ctrlNow.announceGenerationComplete(langNow)
              : false;
            if (ac.signal.aborted || abortRef.current !== ac) {
              return;
            }
            const arrivalNarration = buildPlateArrivalNarration(
              event.plate,
              displaySubject,
              langNow,
              playedReadyCue
            );
            if (arrivalNarration.length > 0) {
              await speakAloud(arrivalNarration, langNow);
            }
          })();
        } else if (event.type === 'error') {
          controllerRef.current?.stopProgressPulse();
          setLastError(event.problem.detail);
          setPipeline({ stage: 'error', elapsedMs: 0, detail: event.problem.detail });
          if (event.problem.detail) {
            void speakAloud(event.problem.detail, langNow);
          } else {
            void controllerRef.current?.playVoiceCue('gen-error', langNow).then((played) => {
              if (!played) {
                void speakAloud(copyNow.errGeneric, langNow);
              }
            });
          }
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
        let useOfflineErrorCue = true;
        if (err instanceof ApiProblemError) {
          if (err.problem.status === 401) {
            spokenError = copyNow.errJudgeLocked;
            useOfflineErrorCue = false;
            onOpenJudgeUnlock?.();
          } else if (err.problem.status === 429) {
            spokenError = copyNow.errRateLimit;
            useOfflineErrorCue = false;
          } else if (err.problem.status === 400 || err.problem.status === 422) {
            spokenError = copyNow.errBadInput;
            useOfflineErrorCue = false;
          } else if (err.problem.detail) {
            spokenError = err.problem.detail;
            useOfflineErrorCue = false;
          }
        }
        setLastError(spokenError);
        setPipeline({ stage: 'error', elapsedMs: 0, detail: 'error' });
        if (useOfflineErrorCue) {
          const playedErr = await controllerRef.current?.playVoiceCue('gen-error', langNow);
          if (!playedErr) {
            void speakAloud(spokenError, langNow);
          }
        } else {
          void speakAloud(spokenError, langNow);
        }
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
      playVoiceChime,
      speakAloud,
    ]
  );

  const clearTapListenTimeout = useCallback(() => {
    if (tapListenTimeoutRef.current !== null) {
      window.clearTimeout(tapListenTimeoutRef.current);
      tapListenTimeoutRef.current = null;
    }
  }, []);

  const stopVoiceCaptureAndHandle = useCallback(async () => {
    clearTapListenTimeout();
    voiceGestureRef.current.tapMode = false;
    setListenMode('hold');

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

      controller.stopSpeech();
      if (transcript.length < 2) {
        await speakAloud(copy.didNotCatch, activeLocale);
        return;
      }

      playVoiceChime('confirm');

      // Hand the natural spoken utterance to our Gemini 4 conversational companion so it
      // genuinely understands dialogue, side-talk, questions, and concrete draw requests.
      converseAbortRef.current?.abort();
      const ac = new AbortController();
      converseAbortRef.current = ac;
      setIsThinking(true);

      // Play 0ms local thinking cue if Gemini takes longer than 750ms so there is never dead air.
      const thinkingCueTimer = window.setTimeout(() => {
        if (!ac.signal.aborted && converseAbortRef.current === ac) {
          void controller.playVoiceCue('thinking', activeLocale);
        }
      }, 750);

      try {
        const plateNow = usePlateStore.getState().currentPlate;
        const activePin = lockedPinRef.current ?? controller.getSpatialPin() ?? null;
        const effectiveRegionId = activePin?.regionId ?? activeRegionId ?? undefined;
        const regionsForBrain = plateNow?.livingAid.regions.slice(0, 16).map((r) => ({
          id: r.id,
          label: activeLocale === 'de' && r.labelDe ? r.labelDe : r.label,
          description:
            activeLocale === 'de' && r.descriptionDe ? r.descriptionDe : r.description,
          clockBearing: r.clockBearing,
        }));

        const turn = await converseVoice(
          {
            transcript,
            language: activeLocale,
            plateTitle:
              plateNow
                ? activeLocale === 'de' && plateNow.titleDe
                  ? plateNow.titleDe
                  : plateNow.title
                : undefined,
            plateSummary:
              plateNow
                ? activeLocale === 'de' && plateNow.livingAid.overviewSummaryDe
                  ? plateNow.livingAid.overviewSummaryDe
                  : plateNow.livingAid.overviewSummary
                : undefined,
            regions: regionsForBrain,
            activeRegionId: effectiveRegionId,
            pointerNorm: activePin ? { x: activePin.xNorm, y: activePin.yNorm } : undefined,
            previousInteractionId: interactionId ?? undefined,
          },
          ac.signal
        );

        window.clearTimeout(thinkingCueTimer);
        if (ac.signal.aborted || converseAbortRef.current !== ac) {
          return;
        }
        if (turn.interactionId) {
          setInteractionId(turn.interactionId);
        }
        if (turn.highlightRegionIds && turn.highlightRegionIds.length > 0) {
          setHighlightedRegions(turn.highlightRegionIds);
          controller.announceVerification(turn.highlightRegionIds);
        }
        if (turn.bpmOverride) {
          setActiveBpm(turn.bpmOverride);
        }

        if (turn.action === 'switch_language' && turn.targetLocale) {
          setLocale(turn.targetLocale);
          await speakAloud(turn.spokenReply, turn.targetLocale);
          return;
        }

        if (turn.action === 'describe') {
          const replyWords = turn.spokenReply.trim().split(/\s+/).filter(Boolean).length;
          if (replyWords > 8) {
            await speakAloud(turn.spokenReply, activeLocale);
          } else {
            await controller.speakOverview();
          }
          return;
        }

        if (turn.action === 'tour') {
          if (plateNow && plateNow.livingAid.regions.length > 0) {
            controller.startGuidedTour();
          } else {
            await controller.speakOverview();
          }
          return;
        }

        if (turn.action === 'around_me') {
          await controller.announceAroundMe();
          return;
        }

        if (turn.action === 'draw' && turn.drawPrompt) {
          await runVoiceDraw(
            turn.drawSubject || turn.drawPrompt,
            turn.drawPrompt,
            turn.spokenReply
          );
          return;
        }

        // Natural dialogue (`chat`) or polite room side-talk acknowledgement (`ignore_ambient`) — zero unwanted drawings!
        await speakAloud(turn.spokenReply, activeLocale);
      } catch (err: unknown) {
        window.clearTimeout(thinkingCueTimer);
        if (ac.signal.aborted || converseAbortRef.current !== ac) {
          return;
        }
        if (err instanceof ApiProblemError && err.problem.status === 401) {
          onOpenJudgeUnlock?.();
          await speakAloud(copy.errJudgeLocked, activeLocale);
          return;
        }
        await speakAloud(copy.errGeneric, activeLocale);
      } finally {
        if (converseAbortRef.current === ac) {
          setIsThinking(false);
        }
      }
    } finally {
      processingTurnRef.current = false;
    }
  }, [
    clearTapListenTimeout,
    setListening,
    speakAloud,
    activeRegionId,
    interactionId,
    setInteractionId,
    setHighlightedRegions,
    setActiveBpm,
    setLocale,
    runVoiceDraw,
    onOpenJudgeUnlock,
    playVoiceChime,
  ]);

  const startVoiceCapture = useCallback(async () => {
    hasSpokenSessionOnboarding = true;
    pendingOnboardingRef.current = false;

    const controller = controllerRef.current;
    if (!controller || useVoiceStore.getState().listening || processingTurnRef.current) {
      return;
    }

    const activeLocale = useA11yStore.getState().locale;
    const copy = VOICE_COPY[activeLocale];

    // Cancel any queued AT live-region announcements, speech, or guided tour before opening mic.
    clearPendingLiveRegions();
    controller.stopGuidedTour();
    controller.stopSpeech();
    lockedPinRef.current = controller.lockSpatialPin();

    const plateNow = usePlateStore.getState().currentPlate;
    const keywords = plateNow?.livingAid.regions.map((r) =>
      activeLocale === 'de' && r.labelDe ? r.labelDe : r.label
    );

    // Immediate non-verbal earcon so the blind user knows the mic is hot without AT voice bleed.
    playVoiceChime('mic_open');
    voiceGestureRef.current.captureStartedAtMs = performance.now();
    setListening(true);

    try {
      await controller.startHoldToAsk(activeLocale, keywords, {
        bargeIn: true,
        autoEndOnSilence: false,
      });
      if (!useVoiceStore.getState().listening) {
        voiceGestureRef.current.tapMode = false;
        setListenMode('hold');
        clearTapListenTimeout();
        await speakAloud(copy.micUnavailable, activeLocale);
      }
    } catch {
      setListening(false);
      voiceGestureRef.current.tapMode = false;
      setListenMode('hold');
      clearTapListenTimeout();
      await speakAloud(copy.micUnavailable, activeLocale);
    }
  }, [setListening, clearTapListenTimeout, playVoiceChime, speakAloud]);

  const armTapListenTimeout = useCallback(() => {
    clearTapListenTimeout();
    tapListenTimeoutRef.current = window.setTimeout(() => {
      tapListenTimeoutRef.current = null;
      if (useVoiceStore.getState().listening) {
        void stopVoiceCaptureAndHandle();
      }
    }, TAP_LISTEN_MAX_MS);
  }, [clearTapListenTimeout, stopVoiceCaptureAndHandle]);

  const executeVoiceBarAction = useCallback(
    (action: VoiceButtonAction) => {
      if (action.kind === 'start') {
        setListenMode(action.mode);
        void startVoiceCapture();
        if (action.armTapTimeout) {
          armTapListenTimeout();
        }
      } else if (action.kind === 'promote_tap') {
        setListenMode('tap');
        armTapListenTimeout();
      } else if (action.kind === 'stop') {
        void stopVoiceCaptureAndHandle();
      }
    },
    [startVoiceCapture, armTapListenTimeout, stopVoiceCaptureAndHandle]
  );

  const handleDockHoverChange = useCallback(
    (over: boolean) => {
      voiceBarRef.current?.setAttribute('data-finger-over', over ? 'true' : 'false');
      if (!over || useVoiceStore.getState().listening || isGeneratingRef.current) {
        return;
      }
      const now = performance.now();
      if (now - lastDockAnnounceMsRef.current < 2_000) {
        return;
      }
      lastDockAnnounceMsRef.current = now;
      const activeLocale = useA11yStore.getState().locale;
      const copy = VOICE_COPY[activeLocale];
      const cueText = hasAnnouncedDockFullRef.current
        ? copy.talkButtonShortCue
        : copy.talkButtonFirstCue;
      hasAnnouncedDockFullRef.current = true;
      void speakAloud(cueText, activeLocale);
    },
    [speakAloud]
  );

  const handleVoiceBarPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLButtonElement>) => {
      if (e.pointerType === 'mouse' && e.button !== 0) {
        return;
      }
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore unsupported pointer capture environments.
      }
      controllerRef.current?.triggerTalkButtonPress();
      const action = reduceVoiceBarPointerDown(voiceGestureRef.current, {
        pointerId: e.pointerId,
        pointerType: e.pointerType,
        button: e.button,
        now: performance.now(),
        listening: useVoiceStore.getState().listening,
      });
      executeVoiceBarAction(action);
    },
    [executeVoiceBarAction]
  );

  const handleVoiceBarFocus = useCallback(() => {
    if (voiceGestureRef.current.activePointerId !== null || useVoiceStore.getState().listening) {
      return;
    }
    // Non-verbal tactile confirmation only — never call speakAloud onFocus so VoiceOver does not double-speak.
    controllerRef.current?.triggerTalkButtonPress();
  }, []);

  const handleVoiceBarPointerUp = useCallback(
    (e: ReactPointerEvent<HTMLButtonElement>) => {
      const action = reduceVoiceBarPointerUp(voiceGestureRef.current, {
        pointerId: e.pointerId,
        now: performance.now(),
        listening: useVoiceStore.getState().listening,
      });
      executeVoiceBarAction(action);
    },
    [executeVoiceBarAction]
  );

  const handleVoiceBarPointerCancel = useCallback(
    (e: ReactPointerEvent<HTMLButtonElement>) => {
      const action = reduceVoiceBarPointerCancel(voiceGestureRef.current, {
        pointerId: e.pointerId,
        now: performance.now(),
        listening: useVoiceStore.getState().listening,
      });
      executeVoiceBarAction(action);
    },
    [executeVoiceBarAction]
  );

  const handleVoiceBarClick = useCallback(() => {
    const action = reduceVoiceBarClick(voiceGestureRef.current, {
      now: performance.now(),
      listening: useVoiceStore.getState().listening,
    });
    executeVoiceBarAction(action);
  }, [executeVoiceBarAction]);

  // Hardware Volume Down / Alt+H hands-free voice toggle
  useEffect(() => {
    return subscribeHardwareActions((action) => {
      if (action !== 'hold_to_ask') return;
      if (useVoiceStore.getState().listening) {
        void stopVoiceCaptureAndHandle();
      } else {
        voiceGestureRef.current.tapMode = true;
        setListenMode('tap');
        void startVoiceCapture();
        armTapListenTimeout();
      }
    });
  }, [stopVoiceCaptureAndHandle, startVoiceCapture, armTapListenTimeout]);

  // Menu drawer typed fallback for noisy hackathon rooms
  const handleTypedPrompt = useCallback(
    (rawPrompt: string) => {
      hasSpokenSessionOnboarding = true;
      pendingOnboardingRef.current = false;
      const subject = cleanSubjectPhrase(rawPrompt);
      void runVoiceDraw(subject, rawPrompt);
    },
    [runVoiceDraw]
  );

  const activePlate = currentPlate ?? getFallbackPlate('human-heart');
  const isBusy = isGenerating || isThinking;

  const voiceBarLabel = listening
    ? listenMode === 'tap'
      ? t.listeningTapLabel
      : t.listeningHoldLabel
    : isGenerating
      ? t.drawingLabel
      : isThinking
        ? t.thinkingLabel
        : t.readyLabel;

  const voiceBarStyleClass = listening
    ? 'bg-[#111111] text-[#FFCF22]'
    : isBusy
      ? 'bg-[#FFFFFF] text-[#111111]'
      : 'bg-[#FFCF22] text-[#111111] hover:bg-[#FFDC5E]';

  return (
    <AppShell
      activeTab="explore"
      fullViewport
      onOpenExport={onOpenExport}
      onOpenJudgeUnlock={onOpenJudgeUnlock}
      onSubmitPrompt={handleTypedPrompt}
      promptBusy={isGenerating}
    >
      <div
        onPointerDownCapture={handleFirstUserGesture}
        onClickCapture={handleFirstUserGesture}
        className="flex min-h-0 flex-1 flex-col bg-[var(--ft-bg)]"
      >
        <h1 className="sr-only">{t.pageHeading}</h1>

        {/* ~86% Pure, Open, Edge-to-Edge Tactile SVG Canvas on F13 Signature White */}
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
            bottomDockRef={voiceBarRef}
            onBottomDockHoverChange={handleDockHoverChange}
            onControllerReady={handleControllerReady}
          />
        </section>

        {/* Wide Bottom Push-to-Talk / Tap-to-Talk Voice Companion Button */}
        <button
          ref={voiceBarRef}
          type="button"
          data-voice-agent-bar="true"
          aria-pressed={listening}
          aria-busy={isBusy}
          aria-label={voiceBarLabel}
          aria-describedby={voiceBarHintId}
          onPointerDown={handleVoiceBarPointerDown}
          onPointerUp={handleVoiceBarPointerUp}
          onPointerCancel={handleVoiceBarPointerCancel}
          onFocus={handleVoiceBarFocus}
          onClick={handleVoiceBarClick}
          className={`f13-safe-bottom flex min-h-[82px] w-full shrink-0 touch-manipulation select-none items-center justify-center rounded-none border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-6 text-[1.0625rem] font-medium leading-[1.3] tracking-[0.24px] transition-colors duration-150 ${voiceBarStyleClass}`}
        >
          <span>{voiceBarLabel}</span>
        </button>
        <span id={voiceBarHintId} className="sr-only">
          {t.voiceBarHint}
        </span>
      </div>
    </AppShell>
  );
}

export default ExplorePage;
