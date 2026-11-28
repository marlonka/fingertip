import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'wouter';
import {
  EXPERIENCE_WS_LIMITS,
  type AppLocale,
  type AudienceClientMessage,
  type AudienceServerMessage,
  type ExperiencePhase,
  type TactilePlate,
} from '@fingertip/shared';
import { fetchPlateBySlug, getWsUrl } from '../platform/apiClient';
import { useA11yStore } from '../state/a11yStore';
import { usePlateStore, type WonderTracePoint } from '../state/plateStore';
import type {
  TactilePointerTelemetry,
  TactileSessionController,
} from '../engine/TactileSessionController';
import { TactileSvgCanvas } from '../components/TactileSvgCanvas';
import { F13FiducialDots, F13Mark } from '../components/F13Icons';
import { ShareFabricateModal } from '../components/ShareFabricateModal';
import { downloadWonderReel, exportWonderReel } from '../export/replayExporter';

const MIN_SEND_INTERVAL_MS = Math.ceil(1000 / EXPERIENCE_WS_LIMITS.CLIENT_SEND_HZ);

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

function parseAudienceServerMessage(raw: string): AudienceServerMessage | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !('type' in parsed)) {
      return null;
    }
    return parsed as AudienceServerMessage;
  } catch {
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
          setNarrationText(msg.text);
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
      controller.setMuted(true);
      controller.setBpm(bpm);
    },
    [bpm]
  );

  const handleReadyTap = useCallback(async () => {
    setIsReady(true);
    try {
      await controllerRef.current?.unlockAudio();
      controllerRef.current?.setHapticsOnly(true);
      controllerRef.current?.setMuted(true);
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
        Math.max(0, Math.round(Number.isFinite(telemetry.velocityPxPerSec) ? telemetry.velocityPxPerSec : 0))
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
        shareUrl: `${window.location.origin}/feel/${plate.slug}`,
      });
      downloadWonderReel(result);
      setReelStatus(copy.reelDone);
    } catch {
      setReelError(copy.reelErr);
    } finally {
      setExportingReel(false);
    }
  }, [exportingReel, plate, locale, copy.reelDone, copy.reelErr]);

  const plateTitle = locale === 'de' && plate.titleDe ? plate.titleDe : plate.title;
  const isDarkMode = phase === 'dark_explore' || (phase === 'lobby' && localPractice);
  const isRevealOrComplete = phase === 'reveal_reality' || phase === 'complete';

  const connectionLabel =
    connectionState === 'open'
      ? copy.connected
      : connectionState === 'connecting'
        ? copy.connecting
        : copy.reconnecting;

  const wsErrorText = wsError ? formatAudienceWsError(wsError, locale, copy) : null;

  return (
    <div
      className={`flex min-h-dvh w-full flex-col transition-[background-color,color] duration-[600ms] ease-[cubic-bezier(0.16,1,0.3,1)] ${
        isDarkMode
          ? 'h-dvh overflow-hidden bg-[#000000] text-[#FFFFFF]'
          : isRevealOrComplete
            ? 'bg-[#F8F9F7] text-[#20231F]'
            : 'bg-[#FFFFFF] text-[#000000]'
      }`}
    >
      {/* Top Status Strip */}
      <header
        className={`flex min-h-[48px] shrink-0 items-center justify-between border-b-[0.5px] px-4 ${
          isDarkMode
            ? 'border-[#333333] bg-[#000000]'
            : isRevealOrComplete
              ? 'border-[#D7DAD5] bg-[#F8F9F7]'
              : 'border-[#8C8C8C] bg-[#FFFFFF]'
        }`}
      >
        <div className="flex items-center gap-2.5">
          <F13Mark
            className={`h-auto w-[18px] ${
              isDarkMode ? 'text-[#FFFFFF]' : isRevealOrComplete ? 'text-[#20231F]' : 'text-[#000000]'
            }`}
          />
          <span className="text-[12px] font-medium tracking-[0.24px]">Fingertip</span>
          <span
            className={`text-[11px] tracking-[0.2px] ${
              isDarkMode ? 'text-[#8C8C8C]' : 'text-[#595959]'
            }`}
          >
            {copy.eyebrow}
          </span>
        </div>

        <div className="flex items-center gap-3 text-[11px] tabular-nums">
          <span
            className={
              connectionState === 'open'
                ? isDarkMode
                  ? 'text-[#2CE65C]'
                  : 'text-[#05661E]'
                : isDarkMode
                  ? 'text-[#BFBFBF]'
                  : 'text-[#595959]'
            }
          >
            {connectionLabel}
          </span>
          <span className={isDarkMode ? 'text-[#BFBFBF]' : 'text-[#595959]'}>
            {participantCount} {copy.handsJoined}
          </span>
        </div>
      </header>

      {wsErrorText && (
        <div
          role="alert"
          className="flex shrink-0 items-center justify-between gap-3 border-b-[0.5px] border-[#B30000] bg-[#FFFFFF] px-4 py-2 text-[12px] leading-[1.35] text-[#B30000]"
        >
          <span>{wsErrorText}</span>
          <button
            type="button"
            onClick={() => setWsError(null)}
            className="min-h-[32px] shrink-0 rounded-none border-[0.5px] border-[#B30000] bg-[#FFFFFF] px-2.5 text-[11px] font-normal text-[#B30000] transition-colors duration-150 hover:bg-[#F5F5F5]"
          >
            {copy.dismissAlert}
          </button>
        </div>
      )}

      {/* PHASE 1: LOBBY */}
      {phase === 'lobby' && !localPractice && (
        <main className="mx-auto flex w-full max-w-[520px] flex-col justify-center px-5 py-12">
          <div className="border-[0.5px] border-[#8C8C8C] bg-[#FFFFFF] p-6">
            <h1 className="text-[24px] font-normal leading-[1.16] tracking-[-0.01em] text-[#000000]">
              {copy.lobbyTitle}
            </h1>
            <p className="mt-3 text-[13px] leading-[1.45] text-[#595959]">{copy.lobbyBody}</p>

            <div className="mt-6 border-t-[0.5px] border-[#8C8C8C] pt-4 text-[12px] tabular-nums text-[#595959]">
              <span>{plateTitle}</span>
              <span className="mx-2">·</span>
              <span>{bpm} BPM</span>
              <span className="mx-2">·</span>
              <span>
                {activeTouchCount} / {participantCount}
              </span>
            </div>

            <div className="mt-6 flex flex-col gap-3">
              <button
                type="button"
                onClick={() => void handleReadyTap()}
                className="min-h-[56px] w-full rounded-none border-[0.5px] border-[#000000] bg-[#FFCF22] px-5 text-[14px] font-normal tracking-[0.24px] text-[#000000] hover:bg-[#FFDC5E]"
              >
                {copy.readyCta}
              </button>

              <button
                type="button"
                onClick={() => {
                  void handleReadyTap();
                  setLocalPractice(true);
                }}
                className="min-h-[48px] w-full rounded-none border-[0.5px] border-[#8C8C8C] bg-[#FFFFFF] px-4 text-[12px] tracking-[0.24px] text-[#000000] transition-colors duration-150 hover:bg-[#F5F5F5]"
              >
                {copy.practiceCta}
              </button>
            </div>

            {isReady && (
              <p
                role="status"
                className="mt-4 border-[0.5px] border-[#8C8C8C] bg-[#F5F5F5] px-3 py-2 text-[12px] text-[#05661E]"
              >
                {copy.readyConfirmed}
              </p>
            )}
          </div>
        </main>
      )}

      {/* PHASE 2: DARK EXPLORE (OLED PITCH-BLACK HAPTICS-ONLY SURFACE) */}
      {isDarkMode && (
        <main className="flex min-h-0 flex-1 flex-col bg-[#000000]">
          <div className="flex items-center justify-between border-b-[0.5px] border-[#222222] px-4 py-2 text-[11px] text-[#8C8C8C]">
            <span>{copy.darkHint}</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPeekContours((prev) => !prev)}
                className="min-h-[36px] border-[0.5px] border-[#444444] bg-[#000000] px-2.5 text-[11px] text-[#BFBFBF]"
              >
                {peekContours ? copy.darkDimToggleHide : copy.darkDimToggleShow}
              </button>
              {phase === 'lobby' && localPractice && (
                <button
                  type="button"
                  onClick={() => setLocalPractice(false)}
                  className="min-h-[36px] border-[0.5px] border-[#444444] bg-[#000000] px-2.5 text-[11px] text-[#BFBFBF]"
                >
                  {copy.practiceStop}
                </button>
              )}
            </div>
          </div>

          <div className="relative flex-1 bg-[#000000]">
            <div
              className={`h-full w-full transition-opacity duration-300 ${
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
                className="h-full w-full"
              />
            </div>
          </div>

          {narrationText.length > 0 && (
            <div
              role="status"
              aria-live="polite"
              className="border-t-[0.5px] border-[#333333] bg-[#222222] px-4 py-3 text-[12px] leading-[1.35] text-[#FFFFFF]"
            >
              {narrationText}
            </div>
          )}
        </main>
      )}

      {/* PHASE 3 & 4: REVEAL REALITY / COMPLETE (REGISTER B SPECIMEN TRAY) */}
      {isRevealOrComplete && (
        <main className="mx-auto max-w-[680px] px-4 py-6">
          <h1 className="text-[24px] font-normal leading-[1.15] tracking-[-0.02em] text-[#20231F]">
            {phase === 'complete' ? copy.completeTitle : copy.revealTitle}
          </h1>

          {/* Register B Borderless Specimen Tray with 4 inner #20231F fiducial dots */}
          <div className="relative mt-5 bg-[#EFF0ED] p-6">
            <F13FiducialDots variant="inner" />

            <div className="mb-2 flex justify-end">
              <div className="bg-[#222521] px-3 py-1.5 text-[12px] text-[#FAFBF9]">
                {plateTitle}
              </div>
            </div>

            <div className="bg-[#FBFCFA] p-4">
              <div className="aspect-square w-full bg-[#F4F5F2]">
                <TactileSvgCanvas
                  plate={plate}
                  mode="specimen"
                  hapticsOnly={true}
                  showPhotoLayer={true}
                  showRaycast={true}
                  showBezierAnchors={true}
                  onControllerReady={handleControllerReady}
                  onPointerTelemetry={handlePointerTelemetry}
                  className="h-full w-full"
                />
              </div>

              <p className="mt-3 text-[15px] font-normal text-[#20231F]">{plateTitle}</p>
              <p className="mt-1 text-[12px] leading-[1.4] text-[#434843]">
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
              className="min-h-[48px] rounded-none border-[0.5px] border-[#000000] bg-[#FFCF22] px-5 text-[12px] font-normal tracking-[0.24px] text-[#000000] hover:bg-[#FFDC5E] disabled:bg-[#D9D9D9]"
            >
              {exportingReel ? copy.reelBusy : copy.reelCta}
            </button>

            <Link
              href={`/feel/${plate.slug}`}
              className="inline-flex min-h-[48px] items-center rounded-none border-[0.5px] border-[#8C8C8C] bg-[#FFFFFF] px-4 text-[12px] tracking-[0.24px] text-[#000000] transition-colors duration-150 hover:bg-[#F5F5F5]"
            >
              {copy.postcardCta}
            </Link>

            <button
              type="button"
              onClick={() => setShareOpen(true)}
              className="min-h-[48px] rounded-none border-[0.5px] border-[#8C8C8C] bg-[#FFFFFF] px-4 text-[12px] tracking-[0.24px] text-[#000000] transition-colors duration-150 hover:bg-[#F5F5F5]"
            >
              {copy.shareCta}
            </button>

            <Link
              href="/"
              className="inline-flex min-h-[48px] items-center rounded-none border-[0.5px] border-[#8C8C8C] bg-[#FFFFFF] px-4 text-[12px] tracking-[0.24px] text-[#000000] transition-colors duration-150 hover:bg-[#F5F5F5]"
            >
              {copy.exploreCta}
            </Link>
          </div>

          {reelStatus.length > 0 && (
            <p role="status" className="mt-3 text-[12px] text-[#05661E]">
              {reelStatus}
            </p>
          )}
          {reelError && (
            <p role="alert" className="mt-3 text-[12px] text-[#B30000]">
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
