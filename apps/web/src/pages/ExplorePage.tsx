import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from 'react';
import type { ExploreRequest, ExploreSseEvent, TactilePlate } from '@fingertip/shared';
import { AppShell } from '../components/AppShell';
import { TactileGeneratingStage } from '../components/TactileGeneratingStage';
import { TactileSvgCanvas, type TactileCanvasZoomApi } from '../components/TactileSvgCanvas';
import type { TactileSessionController } from '../engine/TactileSessionController';
import {
  GeminiLiveClient,
  type GeminiLiveState,
  type GeminiLiveToolCall,
  type GeminiLiveToolResult,
} from '../engine/geminiLiveClient';
import { announceToAT } from '../platform/a11yAnnouncer';
import { streamExplore } from '../platform/apiClient';
import {
  canExitNativeApp,
  exitNativeApp,
  getCapacitorPlatform,
  isNativeCapacitor,
  type CapacitorPlatform,
} from '../platform/capacitorEnv';
import { subscribeHardwareActions } from '../platform/hardwareKeys';
import { usePlateStore } from '../state/plateStore';
import { useVoiceStore } from '../state/voiceStore';

const PROGRESS_VOICE_INTERVAL_MS = 10_000;
const MAX_PROGRESS_UPDATES = 8;
const MAX_TOOL_REGIONS = 24;
const MAX_DRAW_PARTS = 16;

type ExploreControllerHandle = Pick<
  TactileSessionController,
  'startProgressPulse' | 'stopProgressPulse' | 'playVoiceChime'
> & { readonly stopSpeech?: () => void };

export type VoiceShutdownCommand = 'stop_voice' | 'close_app';

const SHUTDOWN_NEGATION_RE = /\b(?:don't|dont|do not|never|not|cannot|can't|cant|won't|wont)\b/;
const SHUTDOWN_PREFIXES = new Set(['hey', 'ok', 'okay', 'please', 'alright', 'thanks', 'fingertip']);
const SHUTDOWN_SUFFIXES = new Set(['please', 'now', 'thanks']);
const CLOSE_APP_RE =
  /^(?:(?:close|exit|quit) (?:(?:the |this )?(?:app|application)|fingertip)|(?:shut down|turn off|leave) (?:(?:the )?app|fingertip))$/;
const STOP_VOICE_RE =
  /^(?:stop (?:listening|talking|speaking|(?:the )?voice(?: mode| assistant| guide| session)?|live voice|(?:the )?live api|gemini(?: live)?|(?:the )?microphone|mic)|end (?:(?:the )?voice(?: session)?|live session|gemini live)|pause (?:voice|listening|gemini(?: live)?)|turn off (?:(?:the )?(?:voice|microphone|mic)|voice (?:mode|assistant)|gemini(?: live)?)|shut off (?:voice|(?:the )?microphone)|disable (?:voice|microphone)|disconnect (?:voice|gemini(?: live)?)|mute (?:voice|(?:the )?(?:microphone|mic))|silence voice|(?:be|go|stay) quiet|quiet mode|(?:voice|mic|microphone) off)$/;

/** Whole-utterance fallback matcher for explicit voice shutdown commands (zero false positives). */
export function matchExplicitVoiceShutdownCommand(transcript: string): VoiceShutdownCommand | null {
  const lowered = transcript.toLowerCase().replace(/’/g, "'").trim();
  if (!lowered || SHUTDOWN_NEGATION_RE.test(lowered)) return null;
  const normalized = lowered
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\bfinger tip\b/g, 'fingertip')
    .replace(/\bthank you\b/g, 'thanks')
    .replace(/\ball right\b/g, 'alright');
  if (!normalized) return null;

  const words = normalized.split(' ');
  if (words.length > 10) return null;
  let start = 0;
  let end = words.length;
  for (let i = 0; i < 3 && start < end && SHUTDOWN_PREFIXES.has(words[start] ?? ''); i += 1) start += 1;
  for (let i = 0; i < 3 && end > start && SHUTDOWN_SUFFIXES.has(words[end - 1] ?? ''); i += 1) end -= 1;
  if (start >= end) return null;

  const phrase = words.slice(start, end).join(' ');
  if (CLOSE_APP_RE.test(phrase)) return 'close_app';
  if (STOP_VOICE_RE.test(phrase)) return 'stop_voice';
  if (words[end - 1] === 'fingertip' && end - 1 > start && STOP_VOICE_RE.test(words.slice(start, end - 1).join(' '))) {
    return 'stop_voice';
  }
  return null;
}

export interface ExploreHeaderStatusInput {
  readonly liveState: GeminiLiveState;
  readonly liveSpeaking: boolean;
  readonly micPaused: boolean;
  readonly isDrawing: boolean;
  readonly zoomFactor: number;
  readonly voiceStopped?: boolean;
}

const formatZoomNum = (zoom: number): string => {
  const rounded = Math.round(zoom);
  return Math.abs(zoom - rounded) < 0.08 ? String(rounded) : zoom.toFixed(1);
};

export function resolveExploreHeaderStatus(i: ExploreHeaderStatusInput): string | undefined {
  if (i.isDrawing) return 'Drawing';
  if (i.zoomFactor >= 1.05) return `Zoom ${formatZoomNum(i.zoomFactor)}×`;
  if (i.liveSpeaking) return 'Speaking';
  if (i.liveState === 'connected') return i.micPaused ? 'Mic paused' : 'Live';
  if (i.liveState === 'connecting') return 'Connecting';
  if (i.liveState === 'reconnecting') return 'Reconnecting';
  if (i.liveState === 'error') return 'Voice offline';
  if (i.liveState === 'idle' && i.voiceStopped) return 'Voice off';
  return undefined;
}

export function resolveVoiceHairlineClass(i: {
  readonly liveState: GeminiLiveState;
  readonly liveSpeaking: boolean;
  readonly micPaused: boolean;
  readonly isDrawing: boolean;
}): string {
  if (i.liveState === 'idle' || i.liveState === 'connecting' || i.liveState === 'reconnecting' || i.micPaused) return 'bg-[#D9D9D9]';
  return i.liveSpeaking || i.isDrawing ? 'bg-[#222222]' : 'bg-[#FFCF22]';
}

const optStr = (args: Record<string, unknown>, key: string): string | undefined =>
  typeof args[key] === 'string' && args[key].trim() ? args[key].trim() : undefined;

const formatRegionEntry = (label: string, bearing?: string): string => {
  const l = label.replace(/!+/g, '').trim();
  const b = bearing?.replace(/!+/g, '').trim();
  return b ? `${l} (${b})` : l;
};

export function formatPlateContextUpdate(plate: TactilePlate, zoomFactor: number): string {
  const safeZoom = Number.isFinite(zoomFactor) && zoomFactor >= 1 ? zoomFactor : 1;
  const labels = plate.livingAid.regions.slice(0, 16).map((r) => formatRegionEntry(r.label, r.clockBearing)).filter(Boolean);
  return [
    `Current plate: ${plate.title.replace(/!+/g, '.').trim()} (${plate.kind}, zoom ${formatZoomNum(safeZoom)}x).`,
    plate.livingAid.overviewSummary.replace(/!+/g, '.').replace(/\s+/g, ' ').trim(),
    labels.length > 0 ? `Regions: ${labels.join(', ')}.` : '',
  ].filter(Boolean).join(' ');
}

function startProgressVoiceUpdates(
  sendStatusPrompt: ((text: string) => void) | undefined,
  getMsg: (elapsedSec: number) => string,
  signal: AbortSignal
): () => void {
  if (!sendStatusPrompt || typeof window === 'undefined') return () => undefined;
  const startedAt = Date.now();
  let count = 0;
  const timer = window.setInterval(() => {
    if (signal.aborted || count >= MAX_PROGRESS_UPDATES) { window.clearInterval(timer); return; }
    count += 1;
    sendStatusPrompt(getMsg(Math.max(10, Math.round((Date.now() - startedAt) / 1000))));
  }, PROGRESS_VOICE_INTERVAL_MS);
  const stop = () => window.clearInterval(timer);
  signal.addEventListener('abort', stop, { once: true });
  return stop;
}

const normalizeSubjectKey = (text: string): string =>
  text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\b(?:a|an|the|of|draw|drawing|diagram|illustration|tactile|outline)\b/g, ' ').replace(/\s+/g, ' ').trim();

export interface ExploreToolHandlerDeps {
  readonly getPlate: () => TactilePlate | null;
  readonly getZoomFactor: () => number;
  readonly setPlate: (plate: TactilePlate) => void;
  readonly setZoomFactor: (zoom: number) => void;
  readonly getZoomApi: () => TactileCanvasZoomApi | null;
  readonly getController: () => ExploreControllerHandle | null;
  readonly streamExploreFn?: (req: ExploreRequest, onEvent: (event: ExploreSseEvent) => void, signal?: AbortSignal) => Promise<void>;
  readonly beginDrawAbort?: () => AbortController;
  readonly isCurrentDrawAbort?: (ac: AbortController) => boolean;
  readonly getActiveDrawSubject?: () => string | null;
  readonly setActiveDrawSubject?: (subject: string | null) => void;
  readonly onDrawingChange?: (drawing: boolean) => void;
  readonly onDrawingSubjectChange?: (subject: string | null) => void;
  readonly onDrawingStageChange?: (stageLabel: string) => void;
  readonly onPlateReadyBeforeStore?: (plate: TactilePlate) => void;
  readonly sendStatusPrompt?: (text: string) => void;
  readonly cancelActiveDraw?: () => void;
  readonly canExitApp?: () => boolean;
  readonly getPlatform?: () => CapacitorPlatform;
  readonly requestStopVoice?: (options: { readonly waitForReply: boolean }) => void;
  readonly requestCloseApp?: (options: { readonly waitForReply: boolean; readonly canExit: boolean }) => void;
}

export function createExploreToolHandler(deps: ExploreToolHandlerDeps): (call: GeminiLiveToolCall) => Promise<GeminiLiveToolResult> {
  const streamFn = deps.streamExploreFn ?? streamExplore;

  return async (call: GeminiLiveToolCall): Promise<GeminiLiveToolResult> => {
    switch (call.name) {
      case 'draw_illustration': {
        const subject = optStr(call.args, 'subject');
        const prompt = optStr(call.args, 'prompt');
        const effectivePrompt = prompt ?? subject;
        const effectiveSubject = subject ?? prompt ?? 'illustration';
        if (!effectivePrompt) return { result: { ok: false, error: 'Missing illustration subject or prompt.' }, scheduling: 'WHEN_IDLE' };

        const activeSub = deps.getActiveDrawSubject?.() ?? null;
        if (activeSub !== null) {
          const [a, b] = [normalizeSubjectKey(activeSub), normalizeSubjectKey(effectiveSubject)];
          if (a && b && (a === b || a.includes(b) || b.includes(a))) {
            return { result: { ok: true, status: 'already_drawing', subject: activeSub }, scheduling: 'SILENT' };
          }
        }

        const ac = deps.beginDrawAbort ? deps.beginDrawAbort() : new AbortController();
        const isCurrent = () => (deps.isCurrentDrawAbort ? deps.isCurrentDrawAbort(ac) : true);
        deps.setActiveDrawSubject?.(effectiveSubject);
        deps.onDrawingSubjectChange?.(effectiveSubject);
        deps.onDrawingStageChange?.('Preparing tactile layout');
        deps.onDrawingChange?.(true);
        deps.getController()?.startProgressPulse({ speakStart: false, locale: 'en' });

        let currentStage = 'drawing raised outlines';
        const stopUpdates = startProgressVoiceUpdates(
          deps.sendStatusPrompt,
          (sec) => `Still working on ${effectiveSubject}: ${currentStage} (${String(sec)} seconds elapsed). Reassure the user briefly without calling any tool.`,
          ac.signal
        );

        let readyPlate: TactilePlate | null = null;
        let streamError: string | null = null;
        try {
          await streamFn(
            { prompt: effectivePrompt, language: 'en', appLocale: 'en', labels: false, photo: false, includeLiveWeb: true },
            (ev) => {
              if (ac.signal.aborted || !isCurrent()) return;
              if (ev.type === 'stage') {
                const [voiceStage, uiStage] = ev.stage === 'espresso'
                  ? ['generating the tactile vector outlines', 'Shaping raised outlines']
                  : ev.stage === 'bind' || ev.stage === 'sanitize'
                    ? ['mapping the touchable parts', 'Mapping tactile parts']
                    : ['preparing the tactile layout', 'Preparing tactile layout'];
                currentStage = voiceStage;
                deps.onDrawingStageChange?.(uiStage);
              } else if (ev.type === 'plate_ready') {
                stopUpdates();
                readyPlate = ev.plate;
                deps.getZoomApi()?.zoomTo(1, { announce: false });
                deps.setZoomFactor(1);
                deps.onPlateReadyBeforeStore?.(ev.plate);
                deps.setPlate(ev.plate);
                deps.getController()?.stopProgressPulse();
                deps.getController()?.playVoiceChime('arrival');
              } else if (ev.type === 'error' || ev.type === 'done') {
                stopUpdates();
                if (ev.type === 'error') streamError = ev.problem.detail || 'Could not generate tactile illustration.';
                deps.getController()?.stopProgressPulse();
              }
            },
            ac.signal
          );
          if (ac.signal.aborted || !isCurrent()) return { result: { ok: true, status: 'superseded' }, scheduling: 'SILENT' };
          if (readyPlate !== null) {
            const p: TactilePlate = readyPlate;
            return {
              result: {
                ok: true, title: p.title, overview: p.livingAid.overviewSummary,
                parts: p.livingAid.regions.slice(0, MAX_DRAW_PARTS).map((r) => formatRegionEntry(r.label, r.clockBearing)),
              },
              scheduling: 'WHEN_IDLE',
            };
          }
          return { result: { ok: false, error: streamError ?? `Could not draw ${effectiveSubject}.` }, scheduling: 'WHEN_IDLE' };
        } catch (err: unknown) {
          if (ac.signal.aborted || !isCurrent()) return { result: { ok: true, status: 'superseded' }, scheduling: 'SILENT' };
          return {
            result: { ok: false, error: err instanceof Error && err.message.trim() ? err.message : `Could not draw ${effectiveSubject}.` },
            scheduling: 'WHEN_IDLE',
          };
        } finally {
          stopUpdates();
          if (isCurrent()) {
            deps.setActiveDrawSubject?.(null);
            deps.onDrawingSubjectChange?.(null);
            deps.getController()?.stopProgressPulse();
            deps.onDrawingChange?.(false);
          }
        }
      }

      case 'zoom_in': {
        const regionName = optStr(call.args, 'regionName');
        const zoomRes = deps.getZoomApi()?.zoomTo(3, { ...(regionName ? { regionName } : {}), announce: false });
        deps.setZoomFactor(3);
        deps.getController()?.playVoiceChime('confirm');
        return { result: { ok: true, zoom: 3, focusedRegion: zoomRes?.focusedRegionLabel ?? 'center' }, scheduling: 'WHEN_IDLE' };
      }

      case 'zoom_out':
        deps.getZoomApi()?.zoomTo(1, { announce: false });
        deps.setZoomFactor(1);
        deps.getController()?.playVoiceChime('confirm');
        return { result: { ok: true, zoom: 1 }, scheduling: 'WHEN_IDLE' };

      case 'describe_current_plate': {
        const plate = deps.getPlate();
        if (!plate) return { result: { ok: false, error: 'No tactile plate is loaded yet.' }, scheduling: 'WHEN_IDLE' };
        return {
          result: {
            ok: true, title: plate.title, kind: plate.kind, category: plate.category,
            zoom: deps.getZoomFactor(), overview: plate.livingAid.overviewSummary,
            regions: plate.livingAid.regions.slice(0, MAX_TOOL_REGIONS).map((r) => ({
              id: r.id, label: r.label, ...(r.clockBearing ? { clockBearing: r.clockBearing } : {}), description: r.description,
            })),
          },
          scheduling: 'WHEN_IDLE',
        };
      }

      case 'stop_voice_session':
        deps.cancelActiveDraw?.();
        deps.requestStopVoice?.({ waitForReply: true });
        return { result: { ok: true, status: 'stopping_voice', canResumeByTap: true }, scheduling: 'WHEN_IDLE' };

      case 'close_app': {
        deps.cancelActiveDraw?.();
        const canExit = deps.canExitApp ? deps.canExitApp() : canExitNativeApp();
        const platform = deps.getPlatform ? deps.getPlatform() : getCapacitorPlatform();
        deps.requestCloseApp?.({ waitForReply: true, canExit });
        return {
          result: canExit
            ? { ok: true, status: 'closing_app', appWillExit: true, platform }
            : { ok: true, status: 'voice_stopped_manual_close_required', appWillExit: false, platform },
          scheduling: 'WHEN_IDLE',
        };
      }

      default:
        return { result: { ok: false, error: `Unknown tool: ${call.name}` }, scheduling: 'WHEN_IDLE' };
    }
  };
}

export function ExplorePage(): JSX.Element {
  const currentPlate = usePlateStore((s) => s.currentPlate);
  const setPlate = usePlateStore((s) => s.setPlate);
  const getFallbackPlate = usePlateStore((s) => s.getFallbackPlate);
  const liveState = useVoiceStore((s) => s.liveState);
  const zoomFactor = useVoiceStore((s) => s.zoomFactor);
  const setLiveState = useVoiceStore((s) => s.setLiveState);
  const setZoomFactorStore = useVoiceStore((s) => s.setZoomFactor);

  const [liveSpeaking, setLiveSpeaking] = useState(false);
  const [micPaused, setMicPaused] = useState(false);
  const [voiceStoppedByUser, setVoiceStoppedByUser] = useState(false);
  const [isDrawing, setIsDrawing] = useState(false);
  const [drawingSubject, setDrawingSubject] = useState<string | null>(null);
  const [drawingStageLabel, setDrawingStageLabel] = useState('Shaping raised outlines');

  const controllerRef = useRef<TactileSessionController | null>(null);
  const zoomApiRef = useRef<TactileCanvasZoomApi | null>(null);
  const liveClientRef = useRef<GeminiLiveClient | null>(null);
  const drawAbortRef = useRef<AbortController | null>(null);
  const rt = useRef({
    connecting: false, autoConnectAttempted: false, liveSpeaking: false, gradiumSpeaking: false,
    micPaused: false, activeDrawSubject: null as string | null, lastSyncedPlateId: null as string | null,
    openingGreetingSent: false, turnTranscript: '', shutdownHandled: false, mounted: true,
  });

  const fallbackHeartPlate = useMemo(() => getFallbackPlate(), [getFallbackPlate]);
  const activePlate = currentPlate ?? fallbackHeartPlate;

  const cancelActiveDraw = useCallback(() => {
    drawAbortRef.current?.abort();
    drawAbortRef.current = null;
    rt.current.activeDrawSubject = null;
    setDrawingSubject(null);
    setIsDrawing(false);
    controllerRef.current?.stopProgressPulse();
  }, []);

  const beginShutdown = useCallback((waitForReply: boolean, onDone: (spokeReply: boolean) => void) => {
    rt.current.shutdownHandled = true;
    rt.current.turnTranscript = '';
    rt.current.micPaused = true;
    setMicPaused(true);
    cancelActiveDraw();
    const client = liveClientRef.current;
    if (!client || client.getState() === 'idle') { onDone(false); return; }
    client.requestGracefulDisconnect({ waitForReply, onComplete: ({ spokeReply }) => onDone(spokeReply) });
  }, [cancelActiveDraw]);

  const requestStopVoice = useCallback(({ waitForReply }: { readonly waitForReply: boolean }) => {
    beginShutdown(waitForReply, (spokeReply) => {
      if (!rt.current.mounted) return;
      setVoiceStoppedByUser(true);
      controllerRef.current?.playVoiceChime('confirm');
      if (!spokeReply) announceToAT('Voice off. Tap the bottom of the screen to start voice again.', 'high', undefined, { channel: 'chrome' });
    });
  }, [beginShutdown]);

  const requestCloseApp = useCallback(({ waitForReply, canExit }: { readonly waitForReply: boolean; readonly canExit: boolean }) => {
    const announceManual = (spokeReply: boolean) => {
      controllerRef.current?.playVoiceChime('confirm');
      if (!spokeReply) {
        const msg = getCapacitorPlatform() === 'ios' ? 'Voice off. Use your home gesture to close Fingertip.' : 'Voice off. You can close this tab now.';
        announceToAT(msg, 'high', undefined, { channel: 'chrome' });
      }
    };
    beginShutdown(waitForReply, (spokeReply) => {
      if (!rt.current.mounted) return;
      setVoiceStoppedByUser(true);
      if (canExit) {
        controllerRef.current?.stopSpeech();
        void exitNativeApp().then((exited) => { if (!exited && rt.current.mounted) announceManual(spokeReply); });
        return;
      }
      announceManual(spokeReply);
    });
  }, [beginShutdown]);

  const toolHandler = useMemo(() => createExploreToolHandler({
    getPlate: () => usePlateStore.getState().currentPlate ?? getFallbackPlate(),
    getZoomFactor: () => useVoiceStore.getState().zoomFactor,
    setPlate, setZoomFactor: setZoomFactorStore,
    getZoomApi: () => zoomApiRef.current, getController: () => controllerRef.current,
    beginDrawAbort: () => { drawAbortRef.current?.abort(); const ac = new AbortController(); drawAbortRef.current = ac; return ac; },
    isCurrentDrawAbort: (ac) => drawAbortRef.current === ac,
    getActiveDrawSubject: () => rt.current.activeDrawSubject,
    setActiveDrawSubject: (s) => { rt.current.activeDrawSubject = s; },
    onDrawingChange: setIsDrawing, onDrawingSubjectChange: setDrawingSubject, onDrawingStageChange: setDrawingStageLabel,
    onPlateReadyBeforeStore: (p) => { rt.current.lastSyncedPlateId = p.id; },
    sendStatusPrompt: (text) => liveClientRef.current?.sendStatusPrompt(text),
    cancelActiveDraw, canExitApp: canExitNativeApp, getPlatform: getCapacitorPlatform, requestStopVoice, requestCloseApp,
  }), [cancelActiveDraw, getFallbackPlate, requestCloseApp, requestStopVoice, setPlate, setZoomFactorStore]);

  const handlersRef = useRef({ requestStopVoice, requestCloseApp, toolHandler });
  handlersRef.current = { requestStopVoice, requestCloseApp, toolHandler };

  const startLiveSession = useCallback(async () => {
    const client = liveClientRef.current;
    if (rt.current.connecting || !client) return;
    const state = client.getState();
    if (state === 'connecting' || state === 'connected' || state === 'reconnecting') return;
    setVoiceStoppedByUser(false);
    rt.current.turnTranscript = '';
    rt.current.shutdownHandled = false;
    client.primeOutputAudio();
    rt.current.connecting = rt.current.autoConnectAttempted = true;
    try {
      await controllerRef.current?.unlockAudio().catch(() => undefined);
      await client.connect();
    } catch { /* Reported via onStateChange('error'). */ }
    finally { rt.current.connecting = false; }
  }, []);

  useEffect(() => {
    if (!usePlateStore.getState().currentPlate) setPlate(getFallbackPlate());
  }, [getFallbackPlate, setPlate]);

  useEffect(() => {
    const cur = rt.current;
    cur.mounted = true;
    const client = new GeminiLiveClient({
      tokenRequest: () => {
        const p = usePlateStore.getState().currentPlate ?? getFallbackPlate();
        return { plateTitle: p.title, plateSummary: p.livingAid.overviewSummary };
      },
      onStateChange: (next) => {
        setLiveState(next);
        if (next === 'connecting') setVoiceStoppedByUser(false);
        else if (next === 'connected') {
          setVoiceStoppedByUser(false);
          cur.turnTranscript = '';
          cur.shutdownHandled = false;
          if (cur.gradiumSpeaking) client.setExternalSpeechActive(true);
        } else if (next === 'idle' || next === 'error') {
          cur.liveSpeaking = cur.micPaused = cur.shutdownHandled = false;
          setLiveSpeaking(false); setMicPaused(false);
          liveClientRef.current?.setMicPaused(false);
          controllerRef.current?.setExternalVoiceActive(false);
          cur.lastSyncedPlateId = null;
          cur.turnTranscript = '';
        }
      },
      onMicReady: () => {
        if (cur.openingGreetingSent || client.isDisconnecting()) return;
        const p = usePlateStore.getState().currentPlate ?? getFallbackPlate();
        const ctx = cur.lastSyncedPlateId !== p.id ? formatPlateContextUpdate(p, useVoiceStore.getState().zoomFactor) : undefined;
        if (client.sendSessionStart(ctx)) {
          cur.openingGreetingSent = true;
          if (ctx !== undefined) cur.lastSyncedPlateId = p.id;
        }
      },
      onModelSpeakingChange: (speaking) => {
        cur.liveSpeaking = speaking;
        setLiveSpeaking(speaking);
        controllerRef.current?.setExternalVoiceActive(speaking);
      },
      onUserTranscript: (chunk) => {
        if (cur.shutdownHandled) return;
        const next = cur.turnTranscript + chunk;
        cur.turnTranscript = next.length > 240 ? next.slice(-240) : next;
      },
      onTurnComplete: () => {
        const { turnTranscript: utterance, shutdownHandled: handled } = cur;
        cur.turnTranscript = '';
        cur.shutdownHandled = false;
        if (handled || !utterance.trim()) return;
        const cmd = matchExplicitVoiceShutdownCommand(utterance);
        if (cmd === 'stop_voice') handlersRef.current.requestStopVoice({ waitForReply: false });
        else if (cmd === 'close_app') handlersRef.current.requestCloseApp({ waitForReply: false, canExit: canExitNativeApp() });
      },
      onToolCall: (call) => handlersRef.current.toolHandler(call),
      onError: (err) => console.error('[Fingertip Live]', err.message),
    });

    liveClientRef.current = client;
    if (isNativeCapacitor()) void startLiveSession();
    return () => {
      cur.mounted = cur.connecting = false;
      drawAbortRef.current?.abort();
      controllerRef.current?.stopProgressPulse();
      controllerRef.current?.setExternalVoiceActive(false);
      client.disconnect();
      liveClientRef.current = null;
      setZoomFactorStore(1);
    };
  }, [getFallbackPlate, setLiveState, setZoomFactorStore, startLiveSession]);

  useEffect(() => {
    if (liveState !== 'connected' || !currentPlate || !rt.current.openingGreetingSent || rt.current.lastSyncedPlateId === currentPlate.id) return;
    if (!liveClientRef.current?.isConnected()) return;
    rt.current.lastSyncedPlateId = currentPlate.id;
    liveClientRef.current.sendContextUpdate(formatPlateContextUpdate(currentPlate, useVoiceStore.getState().zoomFactor));
  }, [currentPlate, liveState]);

  useEffect(() => subscribeHardwareActions((action) => {
    const client = liveClientRef.current;
    if (action !== 'hold_to_ask' || !client) return;
    const state = client.getState();
    if (state === 'idle' || state === 'error') void startLiveSession();
    else if (state === 'connected' && !client.isDisconnecting()) {
      const paused = !rt.current.micPaused;
      rt.current.micPaused = paused;
      setMicPaused(paused);
      client.setMicPaused(paused);
      controllerRef.current?.playVoiceChime(paused ? 'confirm' : 'mic_open');
    }
  }), [startLiveSession]);

  const handleControllerReady = useCallback((ctrl: TactileSessionController) => {
    controllerRef.current = ctrl;
    ctrl.setExternalVoiceActive(rt.current.liveSpeaking);
  }, []);
  const handleZoomApiReady = useCallback((api: TactileCanvasZoomApi | null) => { zoomApiRef.current = api; }, []);
  const handleGradiumSpeakingChange = useCallback((speaking: boolean) => {
    rt.current.gradiumSpeaking = speaking;
    liveClientRef.current?.setExternalSpeechActive(speaking);
  }, []);
  const handleFirstGesture = useCallback(() => {
    if (!isNativeCapacitor() && !rt.current.autoConnectAttempted && useVoiceStore.getState().liveState === 'idle') void startLiveSession();
  }, [startLiveSession]);
  const handleActivation = useCallback(() => {
    void controllerRef.current?.unlockAudio().catch(() => undefined);
    liveClientRef.current?.resumeOutputAudio();
  }, []);
  const handleWorkspaceClick = useCallback(() => { handleActivation(); handleFirstGesture(); }, [handleActivation, handleFirstGesture]);

  const headerStatus = resolveExploreHeaderStatus({ liveState, liveSpeaking, micPaused, isDrawing, zoomFactor, voiceStopped: voiceStoppedByUser });
  const showConnectButton = liveState === 'error' || (voiceStoppedByUser && liveState === 'idle') || (!isNativeCapacitor() && liveState === 'idle');
  const hairlineClass = resolveVoiceHairlineClass({ liveState, liveSpeaking, micPaused, isDrawing });

  return (
    <AppShell fullViewport statusText={headerStatus}>
      <div
        onPointerDownCapture={handleFirstGesture}
        onPointerUpCapture={handleActivation}
        onClickCapture={handleWorkspaceClick}
        className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--ft-bg)]"
      >
        <h1 className="sr-only">Fingertip tactile canvas</h1>
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
          <div aria-hidden={isDrawing} className={`flex min-h-0 flex-1 flex-col overflow-hidden ${isDrawing ? 'pointer-events-none opacity-0' : ''}`}>
            <TactileSvgCanvas
              plate={activePlate}
              fillHeight
              onControllerReady={handleControllerReady}
              onZoomApiReady={handleZoomApiReady}
              onZoomChange={setZoomFactorStore}
              onGradiumSpeakingChange={handleGradiumSpeakingChange}
            />
          </div>
          {isDrawing ? <TactileGeneratingStage subject={drawingSubject} stageLabel={drawingStageLabel} /> : null}
        </div>
        {showConnectButton ? (
          <button
            type="button"
            data-voice-connect-button="true"
            onClick={() => void startLiveSession()}
            className="flex min-h-[48px] w-full shrink-0 items-center justify-center rounded-none border-0 border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-accent)] px-4 py-2 text-[0.875rem] font-medium leading-normal tracking-[0.24px] text-[var(--ft-accent-ink)] hover:bg-[var(--ft-accent-hover)]"
          >
            {liveState === 'error' ? 'Tap to reconnect voice' : 'Tap to start voice'}
          </button>
        ) : (
          <div
            aria-hidden="true"
            data-voice-agent-indicator="true"
            data-live-state={liveState}
            className={`h-[4px] w-full shrink-0 transition-colors duration-150 ${hairlineClass}`}
          />
        )}
      </div>
    </AppShell>
  );
}

export default ExplorePage;
