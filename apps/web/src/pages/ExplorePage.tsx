import {
  useCallback,
  useEffect,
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
import { announceToAT } from '../platform/a11yAnnouncer';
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
const TAP_LISTEN_MAX_MS = 14_000;

// Session-scoped guard so onboarding plays once per app launch without repeating on tab revisit.
let hasSpokenSessionOnboarding = false;

const VOICE_COPY = {
  en: {
    pageHeading: 'Fingertip tactile canvas',
    readyLabel: 'Hold or tap to talk',
    listeningLabel: 'Listening — release when done',
    thinkingLabel: 'Thinking…',
    drawingLabel: 'Drawing…',
    onboardingGreeting:
      'Welcome to Fingertip. Slide one finger across the middle of the screen to feel the human heart. The outer wall vibrates strongly and interior walls gently. Whenever you want to talk to me or feel something new, press and hold the wide button at the very bottom of your phone screen, speak naturally, and release.',
    plateReady: (subject: string) =>
      `Your ${subject} is ready to feel. Slide one finger across the screen to find the outer outline.`,
    didNotCatch:
      'I did not catch that. Press and hold the wide button at the bottom of your screen, speak naturally, and release.',
    micUnavailable:
      'Microphone is unavailable. Allow microphone access or open Menu to type what you want to feel.',
    errJudgeLocked:
      'Live drawing requires access unlock. Open Menu to enter the passcode.',
    errRateLimit: 'The drawing queue is busy. Wait a few seconds and try again.',
    errBadInput:
      'I could not turn that into a tactile outline. Name a concrete object, animal, or landmark.',
    errGeneric:
      'I could not finish that drawing right now. Keep feeling this plate, or press the bottom button to ask again.',
    listeningStatus: 'Listening.',
  },
  de: {
    pageHeading: 'Fingertip Tastfläche',
    readyLabel: 'Halten oder tippen zum Sprechen',
    listeningLabel: 'Ich höre zu — loslassen zum Senden',
    thinkingLabel: 'Denke nach…',
    drawingLabel: 'Erstelle Tastbild…',
    onboardingGreeting:
      'Willkommen bei Fingertip. Gleite mit einem Finger über die Mitte des Bildschirms, um das Herz zu ertasten. Die Außenwand vibriert stark und Innenlinien sanft. Wenn du mit mir sprechen oder etwas Neues fühlen möchtest, halte die breite Taste ganz unten am Bildschirmrand gedrückt, sprich ganz natürlich und lass wieder los.',
    plateReady: (subject: string) =>
      `Dein Tastbild ${subject} ist bereit. Gleite mit einem Finger über den Bildschirm, um die Außenlinie zu finden.`,
    didNotCatch:
      'Das habe ich nicht verstanden. Halte die breite Taste ganz unten am Bildschirm gedrückt, sprich ganz natürlich und lass wieder los.',
    micUnavailable:
      'Kein Mikrofon verfügbar. Bitte erlaube den Mikrofonzugriff oder öffne das Menü zur Texteingabe.',
    errJudgeLocked:
      'Für neue Zeichnungen ist der Freigabe-Code erforderlich. Öffne das Menü zur Eingabe.',
    errRateLimit: 'Die Warteschlange ist gerade voll. Bitte versuche es in wenigen Sekunden erneut.',
    errBadInput:
      'Das ließ sich nicht als Tastbild zeichnen. Nenne ein konkretes Objekt, Tier oder Bauwerk.',
    errGeneric:
      'Die Zeichnung hat gerade nicht geklappt. Du kannst dieses Bild weiter ertasten oder es über die untere Taste noch einmal versuchen.',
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
 * Lightweight self-contained WebAudio earcons for mic-ready, voice confirmation, and arrival.
 * Respects mute state and cleanly closes its transient AudioContext.
 */
function playGentleChime(kind: 'mic_open' | 'confirm' | 'arrival'): void {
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
      kind === 'mic_open'
        ? [
            { hz: 440, offset: 0, dur: 0.055, gain: 0.13 },
            { hz: 587.33, offset: 0.045, dur: 0.075, gain: 0.14 },
          ]
        : kind === 'confirm'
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

  const controllerRef = useRef<TactileSessionController | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const converseAbortRef = useRef<AbortController | null>(null);
  const hydratedRef = useRef<boolean>(false);
  const pendingOnboardingRef = useRef<boolean>(false);

  // Hybrid Hold-to-Talk + Tap-to-Start / Tap-to-Stop gesture refs
  const voicePointerIdRef = useRef<number | null>(null);
  const voicePressStartMsRef = useRef<number>(0);
  const voiceStartedOnDownRef = useRef<boolean>(false);
  const voiceTapModeRef = useRef<boolean>(false);
  const lastVoicePointerUpMsRef = useRef<number>(0);
  const tapListenTimeoutRef = useRef<number | null>(null);
  const processingTurnRef = useRef<boolean>(false);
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
      // In Tap-to-Talk mode, let Gradium's own semantic VAD cleanly finish the turn when the user stops speaking.
      ctrl.setAutoVoiceTurnHandler(() => {
        if (voiceTapModeRef.current) {
          handleAutoTurnRef.current();
        }
      });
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
      // If user's very first touch is directly on the Voice Bar, skip onboarding so we never talk over their mic.
      const target = event.target;
      if (target instanceof Element && target.closest('[data-voice-agent-bar="true"]')) {
        hasSpokenSessionOnboarding = true;
        pendingOnboardingRef.current = false;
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
          // 0ms instant local completion voice + celebratory double haptic burst, followed by plate title.
          void (async () => {
            const ctrlNow = controllerRef.current;
            const playedReadyCue = ctrlNow
              ? await ctrlNow.announceGenerationComplete(langNow)
              : false;
            if (ac.signal.aborted || abortRef.current !== ac) {
              return;
            }
            if (playedReadyCue) {
              if (readyTitle.trim().length > 0) {
                await speakAloud(readyTitle, langNow);
              }
            } else {
              await speakAloud(copyNow.plateReady(readyTitle), langNow);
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
    voiceTapModeRef.current = false;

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

      playGentleChime('confirm');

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
          await controller.speakOverview();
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
  ]);

  useEffect(() => {
    handleAutoTurnRef.current = () => {
      void stopVoiceCaptureAndHandle();
    };
  }, [stopVoiceCaptureAndHandle]);

  const startVoiceCapture = useCallback(async () => {
    hasSpokenSessionOnboarding = true;
    pendingOnboardingRef.current = false;

    const controller = controllerRef.current;
    if (!controller || useVoiceStore.getState().listening || processingTurnRef.current) {
      return;
    }

    const activeLocale = useA11yStore.getState().locale;
    const copy = VOICE_COPY[activeLocale];

    // Barge-in cancel any active speech or tour and capture current touched coordinate.
    controller.stopGuidedTour();
    controller.stopSpeech();
    lockedPinRef.current = controller.lockSpatialPin();

    const plateNow = usePlateStore.getState().currentPlate;
    const keywords = plateNow?.livingAid.regions.map((r) =>
      activeLocale === 'de' && r.labelDe ? r.labelDe : r.label
    );

    // Immediate tactile/audio feedback so the blind user knows the mic is hot on the very first try.
    playGentleChime('mic_open');
    setListening(true);
    announceToAT(copy.listeningStatus, 'normal', undefined, { allowDuringGradiumSpeech: true });

    try {
      await controller.startHoldToAsk(activeLocale, keywords, { bargeIn: true });
      if (!useVoiceStore.getState().listening) {
        voiceTapModeRef.current = false;
        clearTapListenTimeout();
        await speakAloud(copy.micUnavailable, activeLocale);
      }
    } catch {
      setListening(false);
      voiceTapModeRef.current = false;
      clearTapListenTimeout();
      await speakAloud(copy.micUnavailable, activeLocale);
    }
  }, [setListening, clearTapListenTimeout, speakAloud]);

  const armTapListenTimeout = useCallback(() => {
    clearTapListenTimeout();
    tapListenTimeoutRef.current = window.setTimeout(() => {
      tapListenTimeoutRef.current = null;
      if (useVoiceStore.getState().listening) {
        void stopVoiceCaptureAndHandle();
      }
    }, TAP_LISTEN_MAX_MS);
  }, [clearTapListenTimeout, stopVoiceCaptureAndHandle]);

  const handleVoiceBarPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLButtonElement>) => {
      if (e.pointerType === 'mouse' && e.button !== 0) {
        return;
      }
      voicePointerIdRef.current = e.pointerId;
      voicePressStartMsRef.current = performance.now();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore unsupported pointer capture environments.
      }

      if (useVoiceStore.getState().listening) {
        voiceStartedOnDownRef.current = false;
        return;
      }

      voiceStartedOnDownRef.current = true;
      voiceTapModeRef.current = false;
      void startVoiceCapture();
    },
    [startVoiceCapture]
  );

  const handleVoiceBarPointerUp = useCallback(
    (e: ReactPointerEvent<HTMLButtonElement>) => {
      if (voicePointerIdRef.current !== e.pointerId) {
        return;
      }
      voicePointerIdRef.current = null;
      lastVoicePointerUpMsRef.current = performance.now();

      if (!voiceStartedOnDownRef.current) {
        // Second tap while already listening -> stop and process!
        void stopVoiceCaptureAndHandle();
        return;
      }

      const holdMs = performance.now() - voicePressStartMsRef.current;
      if (holdMs >= HOLD_TO_SPEAK_THRESHOLD_MS) {
        // Hold-to-talk release -> stop and process!
        void stopVoiceCaptureAndHandle();
      } else {
        // Quick tap -> stay in Tap-to-Talk mode until second tap or Gradium semantic VAD end.
        voiceTapModeRef.current = true;
        armTapListenTimeout();
      }
    },
    [stopVoiceCaptureAndHandle, armTapListenTimeout]
  );

  const handleVoiceBarPointerCancel = useCallback(
    (e: ReactPointerEvent<HTMLButtonElement>) => {
      if (voicePointerIdRef.current !== e.pointerId) {
        return;
      }
      voicePointerIdRef.current = null;
      const holdMs = performance.now() - voicePressStartMsRef.current;
      if (holdMs >= HOLD_TO_SPEAK_THRESHOLD_MS && useVoiceStore.getState().listening) {
        void stopVoiceCaptureAndHandle();
      }
    },
    [stopVoiceCaptureAndHandle]
  );

  const handleVoiceBarClick = useCallback(
    (e: ReactMouseEvent<HTMLButtonElement>) => {
      // Ignore synthetic click following touch/mouse pointerup.
      if (e.detail !== 0 && performance.now() - lastVoicePointerUpMsRef.current < 450) {
        return;
      }
      // Keyboard Enter/Space or TalkBack double-tap toggles tap-to-talk cleanly.
      if (useVoiceStore.getState().listening) {
        void stopVoiceCaptureAndHandle();
      } else {
        voiceTapModeRef.current = true;
        void startVoiceCapture();
        armTapListenTimeout();
      }
    },
    [stopVoiceCaptureAndHandle, startVoiceCapture, armTapListenTimeout]
  );

  // Hardware Volume Down / Alt+H hands-free voice toggle
  useEffect(() => {
    return subscribeHardwareActions((action) => {
      if (action !== 'hold_to_ask') return;
      if (useVoiceStore.getState().listening) {
        void stopVoiceCaptureAndHandle();
      } else {
        voiceTapModeRef.current = true;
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
    ? t.listeningLabel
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
            onControllerReady={handleControllerReady}
          />
        </section>

        {/* Wide Bottom Push-to-Talk / Tap-to-Talk Voice Companion Button */}
        <button
          type="button"
          data-voice-agent-bar="true"
          aria-pressed={listening}
          aria-busy={isBusy}
          aria-label={voiceBarLabel}
          onPointerDown={handleVoiceBarPointerDown}
          onPointerUp={handleVoiceBarPointerUp}
          onPointerCancel={handleVoiceBarPointerCancel}
          onClick={handleVoiceBarClick}
          className={`f13-safe-bottom flex min-h-[82px] w-full shrink-0 touch-manipulation select-none items-center justify-center rounded-none border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-6 text-[1.0625rem] font-medium leading-[1.3] tracking-[0.24px] transition-colors duration-150 ${voiceBarStyleClass}`}
        >
          <span>{voiceBarLabel}</span>
        </button>
      </div>
    </AppShell>
  );
}

export default ExplorePage;
