import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'wouter';
import {
  EXPERIENCE_WS_LIMITS,
  PLATE_SLUG_REGEX,
  type AppLocale,
  type AudienceClientMessage,
  type AudienceServerMessage,
  type ExperiencePhase,
  type TactilePlate,
} from '@fingertip/shared';
import { announceToAT } from '../platform/a11yAnnouncer';
import { fetchPlateBySlug, getWsUrl, resolveSafeShareUrl } from '../platform/apiClient';
import { subscribeHardwareActions } from '../platform/hardwareKeys';
import { useA11yStore } from '../state/a11yStore';
import { usePlateStore, type WonderTracePoint } from '../state/plateStore';
import type {
  TactilePointerTelemetry,
  TactileSessionController,
} from '../engine/TactileSessionController';
import { TactileSvgCanvas } from '../components/TactileSvgCanvas';
import { F13FiducialDots, FingertipMark } from '../components/F13Icons';
import { ShareFabricateModal } from '../components/ShareFabricateModal';
import { downloadWonderReel, exportWonderReel } from '../export/replayExporter';

const MIN_SEND_INTERVAL_MS = Math.ceil(1000 / EXPERIENCE_WS_LIMITS.CLIENT_SEND_HZ);
const MAX_AUDIENCE_WS_MESSAGE_CHARS = 16_384;

const VALID_EXPERIENCE_PHASES: ReadonlySet<ExperiencePhase> = new Set([
  'lobby',
  'dark_explore',
  'reveal_reality',
  'complete',
]);

type PhoneSurfaceMode = 'dark' | 'reveal' | 'lobby';

const PHONE_SURFACE_TONES: Record<
  PhoneSurfaceMode,
  {
    readonly page: string;
    readonly header: string;
    readonly mark: string;
    readonly meta: string;
    readonly connected: string;
  }
> = {
  dark: {
    page: 'h-dvh overflow-hidden bg-[#000000] text-[var(--ft-espresso-ink)]',
    header: 'border-[var(--ft-border-interactive-tinted)] bg-[#000000]',
    mark: 'text-[var(--ft-espresso-ink)]',
    meta: 'text-[var(--ft-espresso-meta)]',
    connected: 'text-[var(--ft-success-dark)]',
  },
  reveal: {
    page: 'bg-[var(--ft-deck-canvas)] text-[var(--ft-deck-ink)]',
    header: 'border-[var(--ft-deck-rule)] bg-[var(--ft-deck-canvas)]',
    mark: 'text-[var(--ft-deck-ink)]',
    meta: 'text-[var(--ft-deck-muted)]',
    connected: 'text-[var(--ft-success-text)]',
  },
  lobby: {
    page: 'bg-[var(--ft-bg)] text-[var(--ft-fg)]',
    header: 'border-[var(--ft-hairline)] bg-[var(--ft-bg)]',
    mark: 'text-[var(--ft-fg)]',
    meta: 'text-[var(--ft-ink-secondary)]',
    connected: 'text-[var(--ft-success-text)]',
  },
};

function createAudienceSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32);
  }
  return `aud-${Date.now().toString(36)}`;
}

function quantizeUnit(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  const clamped = Math.min(1, Math.max(0, value));
  return Math.round(clamped * 1000) / 1000;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isExperiencePhase(value: unknown): value is ExperiencePhase {
  return typeof value === 'string' && VALID_EXPERIENCE_PHASES.has(value as ExperiencePhase);
}

function isBoundedString(value: unknown, minLen: number, maxLen: number): value is string {
  return typeof value === 'string' && value.length >= minLen && value.length <= maxLen;
}

function isValidPlateSlug(value: unknown): value is string {
  return typeof value === 'string' && PLATE_SLUG_REGEX.test(value);
}

function isFiniteNumberInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function parseAudienceServerMessage(raw: string): AudienceServerMessage | null {
  if (raw.length === 0 || raw.length > MAX_AUDIENCE_WS_MESSAGE_CHARS) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (!isPlainRecord(parsed) || typeof parsed.type !== 'string') {
    return null;
  }

  switch (parsed.type) {
    case 'welcome': {
      if (
        !isBoundedString(parsed.participantId, 1, 128) ||
        !isExperiencePhase(parsed.phase) ||
        !isValidPlateSlug(parsed.plateSlug) ||
        !isFiniteNumberInRange(parsed.participantCount, 0, 10_000) ||
        !isFiniteNumberInRange(parsed.bpm, 40, 220)
      ) {
        return null;
      }
      return {
        type: 'welcome',
        participantId: parsed.participantId,
        phase: parsed.phase,
        plateSlug: parsed.plateSlug,
        participantCount: Math.round(parsed.participantCount),
        bpm: Math.round(parsed.bpm),
      };
    }

    case 'phase_change': {
      if (
        !isExperiencePhase(parsed.phase) ||
        !isValidPlateSlug(parsed.plateSlug) ||
        !isFiniteNumberInRange(parsed.serverTimeMs, 0, Number.MAX_SAFE_INTEGER)
      ) {
        return null;
      }
      return {
        type: 'phase_change',
        phase: parsed.phase,
        plateSlug: parsed.plateSlug,
        serverTimeMs: parsed.serverTimeMs,
      };
    }

    case 'bpm_change': {
      if (!isFiniteNumberInRange(parsed.bpm, 40, 220)) {
        return null;
      }
      return {
        type: 'bpm_change',
        bpm: Math.round(parsed.bpm),
      };
    }

    case 'narration': {
      if (!isBoundedString(parsed.text, 0, 1_000)) {
        return null;
      }
      if (parsed.highlightRegionId !== undefined && !isBoundedString(parsed.highlightRegionId, 1, 120)) {
        return null;
      }
      return {
        type: 'narration',
        text: parsed.text,
        ...(typeof parsed.highlightRegionId === 'string'
          ? { highlightRegionId: parsed.highlightRegionId }
          : {}),
      };
    }

    case 'count': {
      if (
        !isFiniteNumberInRange(parsed.participantCount, 0, 10_000) ||
        !isFiniteNumberInRange(parsed.activeTouchCount, 0, 10_000)
      ) {
        return null;
      }
      return {
        type: 'count',
        participantCount: Math.round(parsed.participantCount),
        activeTouchCount: Math.round(parsed.activeTouchCount),
      };
    }

    case 'error': {
      if (!isBoundedString(parsed.code, 1, 64) || !isBoundedString(parsed.message, 0, 400)) {
        return null;
      }
      return {
        type: 'error',
        code: parsed.code,
        message: parsed.message,
      };
    }

    default:
      return null;
  }
}

function getPhoneCopy(locale: AppLocale) {
  if (locale === 'de') {
    return {
      eyebrow: 'Publikumsmodus · Nur Haptik',
      lobbyTitle: 'Mit dem Saal gemeinsam ertasten.',
      lobbyBody:
        'Lass dein Telefon stumm. Der Saalton führt alle Hände gemeinsam. Tippe auf Bereit und schließ 20 Sekunden die Augen.',
      readyCta: 'Bereit',
      readyConfirmed: 'Bereit. Warte auf den Start der dunklen Erkundung.',
      practiceCta: 'Fläche vorab testen',
      practiceStop: 'Zurück zur Warteliste',
      connected: 'Verbunden',
      connecting: 'Verbinde',
      reconnecting: 'Verbinde neu',
      handsJoined: 'Hände verbunden',
      darkHint: 'Augen schließen. Ein Finger folgt der Kante. Telefon bleibt stumm.',
      darkDimToggleShow: 'Konturen kurz zeigen',
      darkDimToggleHide: 'Dunkelmodus',
      darkPeekShown: 'Konturen sichtbar.',
      darkPeekHidden: 'Dunkelmodus aktiv.',
      phaseLobbyAnnounce: 'Lobby. Tippe auf Bereit.',
      phaseDarkAnnounce: 'Dunkle Erkundung gestartet. Augen schließen. Ein Finger folgt der Kante.',
      revealTitle: 'Das hast du ertastet.',
      completeTitle: 'Erkundung abgeschlossen.',
      reelCta: 'Wonder Reel exportieren',
      reelBusy: 'Erstelle Reel',
      postcardCta: 'Tastkarte öffnen',
      shareCta: 'Teilen und drucken',
      exploreCta: 'Fingertip öffnen',
      reelDone: 'Wonder Reel geladen.',
      reelErr: 'Export nicht abgeschlossen. Erneut versuchen.',
      wsErrorInvalidJson:
        'Synchronisationsdaten wurden nicht erkannt. Tippe auf Bereit oder lade die Seite neu.',
      wsErrorInvalidFrame:
        'Eingabe wurde vom Raum abgelehnt. Weiter ertasten oder Seite neu laden.',
      wsErrorAction: 'Verbindung bleibt aktiv. Weiter ertasten oder Seite neu laden.',
      wsErrorFallback:
        'Sitzungsmeldung wurde abgelehnt. Weiter ertasten oder Seite neu laden.',
      dismissAlert: 'Schließen',
    };
  }
  return {
    eyebrow: 'Audience mode · Haptics only',
    lobbyTitle: 'Trace together with the room.',
    lobbyBody:
      'Keep your phone silent. Venue audio guides the room. Tap Ready and close your eyes for twenty seconds when prompted.',
    readyCta: 'Ready',
    readyConfirmed: 'Ready. Waiting for dark exploration to begin.',
    practiceCta: 'Test tactile surface',
    practiceStop: 'Return to lobby',
    connected: 'Connected',
    connecting: 'Connecting',
    reconnecting: 'Reconnecting',
    handsJoined: 'hands joined',
    darkHint: 'Close your eyes. Rest one finger on the glass. Phone audio stays silent.',
    darkDimToggleShow: 'Show contours',
    darkDimToggleHide: 'Dark glass',
    darkPeekShown: 'Contours visible.',
    darkPeekHidden: 'Dark glass active.',
    phaseLobbyAnnounce: 'Lobby. Tap Ready to join.',
    phaseDarkAnnounce: 'Dark exploration started. Close your eyes. Rest one finger on the glass.',
    revealTitle: 'What your fingertip traced.',
    completeTitle: 'Session complete.',
    reelCta: 'Export Wonder Reel',
    reelBusy: 'Exporting',
    postcardCta: 'Open postcard',
    shareCta: 'Share and print',
    exploreCta: 'Explore Fingertip',
    reelDone: 'Wonder Reel downloaded.',
    reelErr: 'Export did not complete. Retry once.',
    wsErrorInvalidJson: 'Room sync frame could not be read. Tap Ready or reload the page.',
    wsErrorInvalidFrame:
      'Touch update was rejected by the room. Continue tracing or reload the page.',
    wsErrorAction: 'Session stays active. Continue tracing or reload the page.',
    wsErrorFallback: 'Session update was rejected. Continue tracing or reload the page.',
    dismissAlert: 'Dismiss',
  };
}

function formatAudienceWsError(
  error: { code: string; message: string },
  locale: AppLocale,
  copy: ReturnType<typeof getPhoneCopy>
): string {
  if (error.code === 'invalid_json') {
    return copy.wsErrorInvalidJson;
  }
  if (error.code === 'invalid_frame') {
    return copy.wsErrorInvalidFrame;
  }
  if (locale === 'de') {
    return copy.wsErrorFallback;
  }
  const cleaned = error.message.replace(/!+/g, '.').replace(/\s+/g, ' ').trim();
  if (cleaned.length === 0) {
    return copy.wsErrorFallback;
  }
  const fact = cleaned.endsWith('.') ? cleaned : `${cleaned}.`;
  return `${fact} ${copy.wsErrorAction}`;
}

export function ExperiencePhonePage() {
  const locale = useA11yStore((state) => state.locale);
  const copy = useMemo(() => getPhoneCopy(locale), [locale]);

  const [connectionState, setConnectionState] = useState<'connecting' | 'open' | 'reconnecting'>(
    'connecting'
  );
  const [phase, setPhase] = useState<ExperiencePhase>('lobby');
  const [plateSlug, setPlateSlug] = useState<string>('human-heart');
  const [plate, setPlate] = useState<TactilePlate>(() =>
    usePlateStore.getState().getFallbackPlate('human-heart')
  );
  const [participantCount, setParticipantCount] = useState<number>(1);
  const [activeTouchCount, setActiveTouchCount] = useState<number>(0);
  const [bpm, setBpm] = useState<number>(72);
  const [isReady, setIsReady] = useState<boolean>(false);
  const [localPractice, setLocalPractice] = useState<boolean>(false);
  const [peekContours, setPeekContours] = useState<boolean>(false);
  const [narrationText, setNarrationText] = useState<string>('');
  const [shareOpen, setShareOpen] = useState<boolean>(false);
  const [exportingReel, setExportingReel] = useState<boolean>(false);
  const [reelStatus, setReelStatus] = useState<string>('');
  const [reelError, setReelError] = useState<string | null>(null);
  const [wsError, setWsError] = useState<{ code: string; message: string } | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const controllerRef = useRef<TactileSessionController | null>(null);
  const sessionIdRef = useRef<string>(createAudienceSessionId());
  const lastSendMsRef = useRef<number>(0);
  const wasActiveRef = useRef<boolean>(false);
  const traceRef = useRef<WonderTracePoint[]>([]);
  const traceStartRef = useRef<number>(0);
  const copyRef = useRef(copy);
  const prevPhaseRef = useRef<ExperiencePhase>(phase);

  copyRef.current = copy;

  // Load plate whenever server changes slug
  useEffect(() => {
    let cancelled = false;
    const loadPlate = async () => {
      try {
        const fetched = await fetchPlateBySlug(plateSlug);
        if (!cancelled) {
          setPlate(fetched);
        }
      } catch {
        if (!cancelled) {
          setPlate(usePlateStore.getState().getFallbackPlate(plateSlug));
        }
      }
    };
    void loadPlate();
    return () => {
      cancelled = true;
    };
  }, [plateSlug]);

  // Sync BPM to local haptic/cardiac controller
  useEffect(() => {
    controllerRef.current?.setBpm(bpm);
    usePlateStore.getState().setActiveBpm(bpm);
  }, [bpm]);

  const plateTitle = locale === 'de' && plate.titleDe ? plate.titleDe : plate.title;
  const plateTitleRef = useRef<string>(plateTitle);
  plateTitleRef.current = plateTitle;

  // Announce phase transitions cleanly via ariaNotify / centralized live fallback
  useEffect(() => {
    if (prevPhaseRef.current === phase) {
      return;
    }
    prevPhaseRef.current = phase;

    const currentCopy = copyRef.current;
    let message: string;
    if (phase === 'dark_explore') {
      message = currentCopy.phaseDarkAnnounce;
    } else if (phase === 'reveal_reality') {
      message = `${currentCopy.revealTitle} ${plateTitleRef.current}`;
    } else if (phase === 'complete') {
      message = `${currentCopy.completeTitle} ${plateTitleRef.current}`;
    } else {
      message = currentCopy.phaseLobbyAnnounce;
    }

    announceToAT(message, 'normal', undefined, { allowDuringGradiumSpeech: true });
  }, [phase]);

  const sendMessage = useCallback((msg: AudienceClientMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }, []);

  // Persistent audience WebSocket with bounded reconnect
  useEffect(() => {
    let disposed = false;
    let reconnectTimer: number | null = null;
    let attempt = 0;

    const connect = () => {
      if (disposed) {
        return;
      }
      setConnectionState(attempt === 0 ? 'connecting' : 'reconnecting');

      let ws: WebSocket;
      try {
        ws = new WebSocket(getWsUrl('/ws/experience'));
      } catch {
        attempt += 1;
        reconnectTimer = window.setTimeout(connect, Math.min(5_000, 1_500 * attempt));
        return;
      }
      wsRef.current = ws;

      ws.onopen = () => {
        if (disposed) {
          ws.close();
          return;
        }
        attempt = 0;
        setConnectionState('open');
        setWsError(null);
        const joinFrame: AudienceClientMessage = {
          type: 'join',
          sessionId: sessionIdRef.current,
        };
        ws.send(JSON.stringify(joinFrame));
      };

      ws.onmessage = (event: MessageEvent<string>) => {
        if (typeof event.data !== 'string') {
          return;
        }
        const msg = parseAudienceServerMessage(event.data);
        if (!msg) {
          return;
        }
        if (msg.type === 'welcome') {
          setWsError(null);
          setPhase(msg.phase);
          setPlateSlug(msg.plateSlug);
          setParticipantCount(msg.participantCount);
          setBpm(msg.bpm);
        } else if (msg.type === 'phase_change') {
          setWsError(null);
          setPhase(msg.phase);
          setPlateSlug(msg.plateSlug);
          if (msg.phase === 'dark_explore') {
            traceRef.current = [];
            traceStartRef.current = performance.now();
            setLocalPractice(false);
          }
        } else if (msg.type === 'bpm_change') {
          setBpm(msg.bpm);
        } else if (msg.type === 'narration') {
          const text = msg.text.trim();
          setNarrationText(text);
          if (text.length > 0) {
            announceToAT(text, 'normal', undefined, { allowDuringGradiumSpeech: true });
          }
          if (msg.highlightRegionId) {
            usePlateStore.getState().setHighlightedRegions([msg.highlightRegionId]);
          }
        } else if (msg.type === 'count') {
          setParticipantCount(msg.participantCount);
          setActiveTouchCount(msg.activeTouchCount);
        } else if (msg.type === 'error') {
          setWsError({
            code: typeof msg.code === 'string' ? msg.code : 'ws_error',
            message: typeof msg.message === 'string' ? msg.message : '',
          });
        }
      };

      ws.onclose = () => {
        if (wsRef.current === ws) {
          wsRef.current = null;
        }
        if (!disposed) {
          attempt += 1;
          setConnectionState('reconnecting');
          reconnectTimer = window.setTimeout(connect, Math.min(5_000, 1_200 * attempt));
        }
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, []);

  const handleControllerReady = useCallback(
    (controller: TactileSessionController) => {
      controllerRef.current = controller;
      controller.setHapticsOnly(true);
      controller.setBpm(bpm);
    },
    [bpm]
  );

  const handleReadyTap = useCallback(async () => {
    setIsReady(true);
    announceToAT(copyRef.current.readyConfirmed, 'normal', undefined, {
      allowDuringGradiumSpeech: true,
    });
    try {
      await controllerRef.current?.unlockAudio();
      controllerRef.current?.setHapticsOnly(true);
    } catch {
      // Proceed even if audio context gate is unavailable
    }
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(18);
      }
    } catch {
      // Ignore vibration permission blocks
    }
    sendMessage({ type: 'ready' });
  }, [sendMessage]);

  const handleTogglePeekContours = useCallback(() => {
    setPeekContours((prev) => {
      const next = !prev;
      announceToAT(
        next ? copyRef.current.darkPeekShown : copyRef.current.darkPeekHidden,
        'normal',
        undefined,
        { allowDuringGradiumSpeech: true }
      );
      return next;
    });
  }, []);

  const isDarkMode = phase === 'dark_explore' || (phase === 'lobby' && localPractice);
  const isRevealOrComplete = phase === 'reveal_reality' || phase === 'complete';

  // Hands-free hardware Volume Up ('capture'): taps Ready in Lobby or toggles Contour Peek in Dark Explore
  useEffect(() => {
    return subscribeHardwareActions((action) => {
      if (action !== 'capture') {
        return;
      }
      if (phase === 'lobby' && !localPractice) {
        void handleReadyTap();
      } else if (isDarkMode) {
        handleTogglePeekContours();
      }
    });
  }, [phase, localPractice, isDarkMode, handleReadyTap, handleTogglePeekContours]);

  const handlePointerTelemetry = useCallback(
    (telemetry: TactilePointerTelemetry) => {
      const now = performance.now();
      const lifting = !telemetry.active && wasActiveRef.current;
      if (!lifting && now - lastSendMsRef.current < MIN_SEND_INTERVAL_MS) {
        return;
      }

      lastSendMsRef.current = now;
      wasActiveRef.current = telemetry.active;

      const x = quantizeUnit(telemetry.xNorm);
      const y = quantizeUnit(telemetry.yNorm);
      const velocity = Math.min(
        5_000,
        Math.max(
          0,
          Math.round(Number.isFinite(telemetry.velocityPxPerSec) ? telemetry.velocityPxPerSec : 0)
        )
      );

      sendMessage({
        type: 'touch',
        x,
        y,
        active: telemetry.active,
        regionId: telemetry.regionId,
        velocity,
        hapticKind: telemetry.hapticKind,
      });

      if (telemetry.active && traceRef.current.length < 400) {
        if (traceStartRef.current === 0) {
          traceStartRef.current = now;
        }
        const pt: WonderTracePoint = {
          tMs: Math.round(now - traceStartRef.current),
          xNorm: x,
          yNorm: y,
          regionId: telemetry.regionId,
          hapticKind: telemetry.hapticKind,
        };
        traceRef.current.push(pt);
      }
    },
    [sendMessage]
  );

  const handleExportWonderReel = useCallback(async () => {
    if (exportingReel) {
      return;
    }
    setExportingReel(true);
    setReelError(null);
    setReelStatus('');
    try {
      const result = await exportWonderReel(plate, traceRef.current, {
        locale,
        shareUrl: resolveSafeShareUrl(undefined, `/feel/${encodeURIComponent(plate.slug)}`),
      });
      downloadWonderReel(result);
      setReelStatus(copy.reelDone);
      announceToAT(copy.reelDone, 'normal', undefined, { allowDuringGradiumSpeech: true });
    } catch {
      setReelError(copy.reelErr);
    } finally {
      setExportingReel(false);
    }
  }, [exportingReel, plate, locale, copy.reelDone, copy.reelErr]);

  const connectionLabel =
    connectionState === 'open'
      ? copy.connected
      : connectionState === 'connecting'
        ? copy.connecting
        : copy.reconnecting;

  const wsErrorText = wsError ? formatAudienceWsError(wsError, locale, copy) : null;
  const surfaceMode: PhoneSurfaceMode = isDarkMode
    ? 'dark'
    : isRevealOrComplete
      ? 'reveal'
      : 'lobby';
  const tone = PHONE_SURFACE_TONES[surfaceMode];

  return (
    <div
      className={`flex min-h-dvh w-full flex-col motion-safe:transition-[background-color,color] motion-safe:duration-[600ms] motion-safe:ease-[cubic-bezier(0.16,1,0.3,1)] ${tone.page}`}
    >
      {/* Top Status Strip */}
      <header
        className={`flex min-h-[48px] shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-b-[length:var(--ft-hairline-width)] px-4 py-2 ${tone.header}`}
      >
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5">
          <FingertipMark className={`h-[20px] w-auto shrink-0 ${tone.mark}`} />
          <span className="text-[0.8125rem] font-medium tracking-[0.24px]">Fingertip</span>
          <span className={`min-w-0 break-words text-[0.75rem] tracking-[0.2px] ${tone.meta}`}>
            {copy.eyebrow}
          </span>
        </div>

        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-[0.75rem] tabular-nums">
          <span className={connectionState === 'open' ? tone.connected : tone.meta}>
            {connectionLabel}
          </span>
          <span className={tone.meta}>
            {participantCount} {copy.handsJoined}
          </span>
        </div>
      </header>

      {wsErrorText && (
        <div
          role="alert"
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b-[length:var(--ft-hairline-width)] border-[var(--ft-alert-border)] bg-[var(--ft-bg)] px-4 py-2 text-[0.8125rem] leading-[1.35] text-[var(--ft-alert-text)]"
        >
          <span className="min-w-0 flex-1 break-words">{wsErrorText}</span>
          <button
            type="button"
            onClick={() => setWsError(null)}
            className="min-h-[48px] shrink-0 rounded-none border-[length:var(--ft-hairline-width)] border-[var(--ft-alert-border)] bg-[var(--ft-bg)] px-3 text-[0.75rem] font-normal text-[var(--ft-alert-text)] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)]"
          >
            {copy.dismissAlert}
          </button>
        </div>
      )}

      {/* PHASE 1: LOBBY */}
      {phase === 'lobby' && !localPractice && (
        <main className="mx-auto flex w-full max-w-[520px] flex-col justify-center px-4 py-8 sm:px-5 sm:py-12">
          <div className="w-full min-w-0 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] p-4 sm:p-6">
            <h1 className="break-words text-[1.5rem] font-normal leading-[1.16] tracking-[-0.01em] text-[var(--ft-fg)]">
              {copy.lobbyTitle}
            </h1>
            <p className="mt-3 break-words text-[length:var(--ft-min-body-size)] leading-[1.45] text-[var(--ft-ink-secondary)]">
              {copy.lobbyBody}
            </p>

            <div className="mt-6 flex flex-wrap items-center gap-x-2 gap-y-1 border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] pt-4 text-[0.8125rem] tabular-nums text-[var(--ft-ink-secondary)]">
              <span className="break-words">{plateTitle}</span>
              <span aria-hidden="true">·</span>
              <span>{bpm} BPM</span>
              <span aria-hidden="true">·</span>
              <span>
                {activeTouchCount} / {participantCount}
              </span>
            </div>

            <div className="mt-6 flex flex-col gap-3">
              <button
                type="button"
                aria-pressed={isReady}
                onClick={() => void handleReadyTap()}
                className="min-h-[56px] w-full whitespace-normal break-words rounded-none border-[length:var(--ft-hairline-width)] border-[var(--ft-fg)] bg-[var(--ft-accent)] px-5 py-2 text-center text-[0.9375rem] font-normal tracking-[0.24px] text-[var(--ft-accent-ink)] hover:bg-[var(--ft-accent-hover)]"
              >
                {copy.readyCta}
              </button>

              <button
                type="button"
                onClick={() => {
                  void handleReadyTap();
                  setLocalPractice(true);
                }}
                className="min-h-[48px] w-full whitespace-normal break-words rounded-none border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-4 py-2 text-center text-[0.8125rem] tracking-[0.24px] text-[var(--ft-fg)] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)]"
              >
                {copy.practiceCta}
              </button>
            </div>

            {isReady && (
              <p className="mt-4 break-words border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-surface-inset)] px-3 py-2 text-[0.8125rem] text-[var(--ft-success-text)]">
                {copy.readyConfirmed}
              </p>
            )}
          </div>
        </main>
      )}

      {/* PHASE 2: DARK EXPLORE (OLED PITCH-BLACK HAPTICS-ONLY SURFACE) */}
      {isDarkMode && (
        <main className="flex min-h-0 flex-1 flex-col bg-[#000000]">
          <h1 className="sr-only">
            {plateTitle} · {copy.darkHint}
          </h1>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b-[length:var(--ft-hairline-width)] border-[var(--ft-surface-espresso)] px-4 py-2 text-[0.75rem] text-[var(--ft-espresso-meta)]">
            <span className="min-w-0 flex-1 break-words">{copy.darkHint}</span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                aria-pressed={peekContours}
                onClick={handleTogglePeekContours}
                className="min-h-[48px] max-w-full whitespace-normal break-words border-[length:var(--ft-hairline-width)] border-[var(--ft-espresso-meta)] bg-[#000000] px-3 py-1.5 text-[0.75rem] text-[var(--ft-espresso-ink)]"
              >
                {peekContours ? copy.darkDimToggleHide : copy.darkDimToggleShow}
              </button>
              {phase === 'lobby' && localPractice && (
                <button
                  type="button"
                  onClick={() => setLocalPractice(false)}
                  className="min-h-[48px] max-w-full whitespace-normal break-words border-[length:var(--ft-hairline-width)] border-[var(--ft-espresso-meta)] bg-[#000000] px-3 py-1.5 text-[0.75rem] text-[var(--ft-espresso-ink)]"
                >
                  {copy.practiceStop}
                </button>
              )}
            </div>
          </div>

          <div className="relative min-h-0 flex-1 overflow-y-auto bg-[#000000]">
            <div
              className={`w-full transition-opacity duration-300 ${
                peekContours ? 'opacity-100' : 'opacity-[0.02]'
              }`}
            >
              <TactileSvgCanvas
                plate={plate}
                mode="dark_instrument"
                hapticsOnly={true}
                showPhotoLayer={false}
                showRaycast={false}
                showBezierAnchors={peekContours}
                onControllerReady={handleControllerReady}
                onPointerTelemetry={handlePointerTelemetry}
                className="w-full"
              />
            </div>
          </div>

          {narrationText.length > 0 && (
            <div
              data-ft-stage-narration="true"
              className="break-words border-t-[length:var(--ft-hairline-width)] border-[var(--ft-border-interactive-tinted)] bg-[var(--ft-surface-espresso)] px-4 py-3 text-[0.8125rem] leading-[1.35] text-[var(--ft-espresso-ink)]"
            >
              {narrationText}
            </div>
          )}
        </main>
      )}

      {/* PHASE 3 & 4: REVEAL REALITY / COMPLETE (REGISTER B SPECIMEN TRAY) */}
      {isRevealOrComplete && (
        <main className="mx-auto w-full max-w-[680px] px-4 py-6">
          <h1 className="break-words text-[1.5rem] font-normal leading-[1.15] tracking-[-0.02em] text-[var(--ft-deck-ink)]">
            {phase === 'complete' ? copy.completeTitle : copy.revealTitle}
          </h1>

          {/* Register B Borderless Specimen Tray with 4 inner fiducial dots */}
          <div className="relative mt-5 bg-[var(--ft-deck-tray)] p-4 sm:p-6">
            <F13FiducialDots variant="inner" />

            {plate.prompt.trim().length > 0 && (
              <div className="mb-2 flex justify-end">
                <div className="max-w-full break-words border-[length:var(--ft-hairline-width)] border-[var(--ft-deck-rule)] bg-[var(--ft-deck-prompt-bar)] px-3 py-1.5 text-[0.75rem] text-[var(--ft-espresso-ink)]">
                  {plate.prompt}
                </div>
              </div>
            )}

            <div className="bg-[var(--ft-deck-paper)] p-3 sm:p-4">
              <div className="w-full bg-[var(--ft-deck-paper)]">
                <TactileSvgCanvas
                  plate={plate}
                  mode="specimen"
                  hapticsOnly={true}
                  showPhotoLayer={true}
                  showRaycast={true}
                  showBezierAnchors={true}
                  onControllerReady={handleControllerReady}
                  onPointerTelemetry={handlePointerTelemetry}
                  className="w-full"
                />
              </div>

              <p className="mt-3 break-words text-[0.9375rem] font-normal text-[var(--ft-deck-ink)]">
                {plateTitle}
              </p>
              <p className="mt-1 break-words text-[0.8125rem] leading-[1.4] text-[var(--ft-deck-muted)]">
                {locale === 'de'
                  ? (plate.livingAid.overviewSummaryDe ?? plate.livingAid.overviewSummary)
                  : plate.livingAid.overviewSummary}
              </p>
            </div>
          </div>

          {/* 1-Tap Post-Reveal Viral Actions */}
          <div className="mt-5 flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={exportingReel}
              onClick={() => void handleExportWonderReel()}
              className="min-h-[48px] max-w-full whitespace-normal break-words rounded-none border-[length:var(--ft-hairline-width)] border-[var(--ft-fg)] bg-[var(--ft-accent)] px-5 py-2 text-center text-[0.8125rem] font-normal tracking-[0.24px] text-[var(--ft-accent-ink)] hover:bg-[var(--ft-accent-hover)] disabled:bg-[var(--ft-disabled)]"
            >
              {exportingReel ? copy.reelBusy : copy.reelCta}
            </button>

            <Link
              href={`/feel/${encodeURIComponent(plate.slug)}`}
              className="inline-flex min-h-[48px] max-w-full items-center whitespace-normal break-words rounded-none border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-4 py-2 text-center text-[0.8125rem] tracking-[0.24px] text-[var(--ft-fg)] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)]"
            >
              {copy.postcardCta}
            </Link>

            <button
              type="button"
              onClick={() => setShareOpen(true)}
              className="min-h-[48px] max-w-full whitespace-normal break-words rounded-none border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-4 py-2 text-center text-[0.8125rem] tracking-[0.24px] text-[var(--ft-fg)] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)]"
            >
              {copy.shareCta}
            </button>

            <Link
              href="/"
              className="inline-flex min-h-[48px] max-w-full items-center whitespace-normal break-words rounded-none border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-4 py-2 text-center text-[0.8125rem] tracking-[0.24px] text-[var(--ft-fg)] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)]"
            >
              {copy.exploreCta}
            </Link>
          </div>

          {reelStatus.length > 0 && (
            <p className="mt-3 break-words text-[0.8125rem] text-[var(--ft-success-text)]">
              {reelStatus}
            </p>
          )}
          {reelError && (
            <p role="alert" className="mt-3 break-words text-[0.8125rem] text-[var(--ft-alert-text)]">
              {reelError}
            </p>
          )}
        </main>
      )}

      <ShareFabricateModal
        open={shareOpen}
        plate={plate}
        traceLog={traceRef.current}
        onClose={() => setShareOpen(false)}
      />
    </div>
  );
}

export default ExperiencePhonePage;
