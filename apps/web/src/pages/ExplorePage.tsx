import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
} from 'react';
import type {
  ExploreRequest,
  ExploreSseEvent,
  TactilePlate,
} from '@fingertip/shared';
import { AppShell } from '../components/AppShell';
import { TactileGeneratingStage } from '../components/TactileGeneratingStage';
import {
  TactileSvgCanvas,
  type TactileCanvasZoomApi,
} from '../components/TactileSvgCanvas';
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

const PROGRESS_VOICE_UPDATE_INTERVAL_MS = 10_000;
const MAX_PROGRESS_VOICE_UPDATES = 8;
const MAX_TOOL_REGIONS = 24;
const MAX_DRAW_PARTS = 16;

type ExploreControllerHandle = Pick<
  TactileSessionController,
  'startProgressPulse' | 'stopProgressPulse' | 'playVoiceChime'
> & {
  readonly stopSpeech?: () => void;
};

export type VoiceShutdownCommand = 'stop_voice' | 'close_app';

const SHUTDOWN_NEGATION_RE = /\b(?:don't|dont|do not|never|not|cannot|can't|cant|won't|wont)\b/;
const SHUTDOWN_PREFIX_WORDS = new Set([
  'hey',
  'ok',
  'okay',
  'please',
  'alright',
  'thanks',
  'fingertip',
]);
const SHUTDOWN_SUFFIX_WORDS = new Set(['please', 'now', 'thanks']);

const EXPLICIT_CLOSE_APP_PHRASES = new Set([
  'close app',
  'close the app',
  'close this app',
  'close application',
  'close the application',
  'close fingertip',
  'exit app',
  'exit the app',
  'exit this app',
  'exit application',
  'exit the application',
  'exit fingertip',
  'quit app',
  'quit the app',
  'quit this app',
  'quit application',
  'quit the application',
  'quit fingertip',
  'shut down app',
  'shut down the app',
  'shut down fingertip',
  'turn off app',
  'turn off the app',
  'turn off fingertip',
  'leave app',
  'leave the app',
  'leave fingertip',
]);

const EXPLICIT_STOP_VOICE_PHRASES = new Set([
  'stop listening',
  'stop talking',
  'stop speaking',
  'stop voice',
  'stop the voice',
  'stop voice mode',
  'stop voice assistant',
  'stop the voice assistant',
  'stop voice guide',
  'stop the voice guide',
  'stop voice session',
  'stop live voice',
  'stop live api',
  'stop the live api',
  'stop gemini',
  'stop gemini live',
  'stop microphone',
  'stop the microphone',
  'stop mic',
  'end voice',
  'end voice session',
  'end the voice session',
  'end live session',
  'end gemini live',
  'pause voice',
  'pause listening',
  'pause gemini',
  'pause gemini live',
  'turn off voice',
  'turn off the voice',
  'turn off voice mode',
  'turn off voice assistant',
  'turn off gemini',
  'turn off gemini live',
  'turn off microphone',
  'turn off the microphone',
  'turn off mic',
  'turn off the mic',
  'shut off voice',
  'shut off microphone',
  'shut off the microphone',
  'disable voice',
  'disable microphone',
  'disconnect voice',
  'disconnect gemini',
  'disconnect gemini live',
  'mute voice',
  'mute microphone',
  'mute the microphone',
  'mute mic',
  'mute the mic',
  'silence voice',
  'be quiet',
  'go quiet',
  'stay quiet',
  'quiet mode',
  'voice off',
  'mic off',
  'microphone off',
]);

/**
 * Strict whole-utterance safety net for explicit blind-accessibility voice shutdown commands.
 * Runs only at turn completion when Gemini Live fails to invoke `stop_voice_session` or `close_app`,
 * rejecting negations and educational prompts to guarantee zero false positives.
 */
export function matchExplicitVoiceShutdownCommand(transcript: string): VoiceShutdownCommand | null {
  const lowered = transcript.toLowerCase().replace(/’/g, "'").trim();
  if (lowered.length === 0 || SHUTDOWN_NEGATION_RE.test(lowered)) {
    return null;
  }

  const normalized = lowered
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\bfinger tip\b/g, 'fingertip')
    .replace(/\bthank you\b/g, 'thanks')
    .replace(/\ball right\b/g, 'alright');

  if (normalized.length === 0) {
    return null;
  }

  const words = normalized.split(' ');
  if (words.length > 10) {
    return null;
  }

  let start = 0;
  let end = words.length;

  for (let i = 0; i < 3 && start < end; i += 1) {
    const first = words[start];
    if (first && SHUTDOWN_PREFIX_WORDS.has(first)) {
      start += 1;
    } else {
      break;
    }
  }

  for (let i = 0; i < 3 && end > start; i += 1) {
    const last = words[end - 1];
    if (last && SHUTDOWN_SUFFIX_WORDS.has(last)) {
      end -= 1;
    } else {
      break;
    }
  }

  if (start >= end) {
    return null;
  }

  const trimmedPhrase = words.slice(start, end).join(' ');
  if (EXPLICIT_CLOSE_APP_PHRASES.has(trimmedPhrase)) {
    return 'close_app';
  }
  if (EXPLICIT_STOP_VOICE_PHRASES.has(trimmedPhrase)) {
    return 'stop_voice';
  }

  if (words[end - 1] === 'fingertip' && end - 1 > start) {
    const withoutTrailingBrand = words.slice(start, end - 1).join(' ');
    if (EXPLICIT_STOP_VOICE_PHRASES.has(withoutTrailingBrand)) {
      return 'stop_voice';
    }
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

export function resolveExploreHeaderStatus(input: ExploreHeaderStatusInput): string | undefined {
  if (input.isDrawing) {
    return 'Drawing';
  }
  if (input.zoomFactor >= 1.05) {
    const rounded = Math.round(input.zoomFactor);
    const formatted =
      Math.abs(input.zoomFactor - rounded) < 0.08
        ? String(rounded)
        : input.zoomFactor.toFixed(1);
    return `Zoom ${formatted}×`;
  }
  if (input.liveSpeaking) {
    return 'Speaking';
  }
  if (input.liveState === 'connected') {
    return input.micPaused ? 'Mic paused' : 'Live';
  }
  if (input.liveState === 'connecting') {
    return 'Connecting';
  }
  if (input.liveState === 'reconnecting') {
    return 'Reconnecting';
  }
  if (input.liveState === 'error') {
    return 'Voice offline';
  }
  if (input.liveState === 'idle' && input.voiceStopped) {
    return 'Voice off';
  }
  return undefined;
}

export function resolveVoiceHairlineClass(input: {
  readonly liveState: GeminiLiveState;
  readonly liveSpeaking: boolean;
  readonly micPaused: boolean;
  readonly isDrawing: boolean;
}): string {
  if (
    input.liveState === 'idle' ||
    input.liveState === 'connecting' ||
    input.liveState === 'reconnecting' ||
    input.micPaused
  ) {
    return 'bg-[#D9D9D9]';
  }
  if (input.liveSpeaking || input.isDrawing) {
    return 'bg-[#222222]';
  }
  return 'bg-[#FFCF22]';
}

function getOptionalStringArg(args: Record<string, unknown>, key: string): string | undefined {
  const raw = args[key];
  if (typeof raw !== 'string') {
    return undefined;
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function formatRegionListEntry(label: string, clockBearing?: string): string {
  const cleanLabel = label.replace(/!+/g, '').trim();
  const cleanBearing = clockBearing?.replace(/!+/g, '').trim();
  if (cleanBearing && cleanBearing.length > 0) {
    return `${cleanLabel} (${cleanBearing})`;
  }
  return cleanLabel;
}

export function formatPlateContextUpdate(plate: TactilePlate, zoomFactor: number): string {
  const safeZoom = Number.isFinite(zoomFactor) && zoomFactor >= 1 ? zoomFactor : 1;
  const rounded = Math.round(safeZoom);
  const zoomText =
    Math.abs(safeZoom - rounded) < 0.08 ? `${String(rounded)}x` : `${safeZoom.toFixed(1)}x`;
  const cleanTitle = plate.title.replace(/!+/g, '.').trim();
  const cleanOverview = plate.livingAid.overviewSummary
    .replace(/!+/g, '.')
    .replace(/\s+/g, ' ')
    .trim();
  const labels = plate.livingAid.regions
    .slice(0, 16)
    .map((r) => formatRegionListEntry(r.label, r.clockBearing))
    .filter((entry) => entry.length > 0);

  const segments = [`Current plate: ${cleanTitle} (${plate.kind}, zoom ${zoomText}).`];
  if (cleanOverview.length > 0) {
    segments.push(cleanOverview);
  }
  if (labels.length > 0) {
    segments.push(`Regions: ${labels.join(', ')}.`);
  }
  return segments.join(' ');
}

function startPeriodicProgressVoiceUpdates(
  sendStatusPrompt: ((text: string) => void) | undefined,
  getStageMessage: (elapsedSec: number) => string,
  signal: AbortSignal
): () => void {
  if (!sendStatusPrompt || typeof window === 'undefined') {
    return () => undefined;
  }
  const startedAt = Date.now();
  let count = 0;
  const timer = window.setInterval(() => {
    if (signal.aborted || count >= MAX_PROGRESS_VOICE_UPDATES) {
      window.clearInterval(timer);
      return;
    }
    count += 1;
    const elapsedSec = Math.max(10, Math.round((Date.now() - startedAt) / 1000));
    sendStatusPrompt(getStageMessage(elapsedSec));
  }, PROGRESS_VOICE_UPDATE_INTERVAL_MS);

  const stop = (): void => {
    window.clearInterval(timer);
  };
  signal.addEventListener('abort', stop, { once: true });
  return stop;
}

function normalizeDrawSubjectKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(?:a|an|the|of|draw|drawing|diagram|illustration|tactile|outline)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isSameDrawSubject(activeKey: string, nextKey: string): boolean {
  if (!activeKey || !nextKey) {
    return false;
  }
  return activeKey === nextKey || activeKey.includes(nextKey) || nextKey.includes(activeKey);
}

export interface ExploreToolHandlerDeps {
  readonly getPlate: () => TactilePlate | null;
  readonly getZoomFactor: () => number;
  readonly setPlate: (plate: TactilePlate) => void;
  readonly setZoomFactor: (zoom: number) => void;
  readonly getZoomApi: () => TactileCanvasZoomApi | null;
  readonly getController: () => ExploreControllerHandle | null;
  readonly streamExploreFn?: (
    req: ExploreRequest,
    onEvent: (event: ExploreSseEvent) => void,
    signal?: AbortSignal
  ) => Promise<void>;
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
  readonly requestCloseApp?: (options: {
    readonly waitForReply: boolean;
    readonly canExit: boolean;
  }) => void;
}

export function createExploreToolHandler(
  deps: ExploreToolHandlerDeps
): (call: GeminiLiveToolCall) => Promise<GeminiLiveToolResult> {
  const streamFn = deps.streamExploreFn ?? streamExplore;

  return async (call: GeminiLiveToolCall): Promise<GeminiLiveToolResult> => {
    switch (call.name) {
      case 'draw_illustration': {
        const subject = getOptionalStringArg(call.args, 'subject');
        const prompt = getOptionalStringArg(call.args, 'prompt');
        const effectivePrompt = prompt ?? subject;
        const effectiveSubject = subject ?? prompt ?? 'illustration';

        if (!effectivePrompt) {
          return {
            result: { ok: false, error: 'Missing illustration subject or prompt.' },
            scheduling: 'WHEN_IDLE',
          };
        }

        // In-flight dedup guard: never abort/restart an active Espresso render for the same subject,
        // and respond SILENT so Gemini Live does not repeat "Drafting..." while generation runs.
        const activeSubject = deps.getActiveDrawSubject?.() ?? null;
        if (
          activeSubject !== null &&
          isSameDrawSubject(
            normalizeDrawSubjectKey(activeSubject),
            normalizeDrawSubjectKey(effectiveSubject)
          )
        ) {
          return {
            result: {
              ok: true,
              status: 'already_drawing',
              subject: activeSubject,
            },
            scheduling: 'SILENT',
          };
        }

        const ac = deps.beginDrawAbort ? deps.beginDrawAbort() : new AbortController();
        const isCurrent = (): boolean =>
          deps.isCurrentDrawAbort ? deps.isCurrentDrawAbort(ac) : true;

        deps.setActiveDrawSubject?.(effectiveSubject);
        deps.onDrawingSubjectChange?.(effectiveSubject);
        deps.onDrawingStageChange?.('Preparing tactile layout');
        deps.onDrawingChange?.(true);
        deps.getController()?.startProgressPulse({ speakStart: false, locale: 'en' });

        let currentStage = 'drawing raised outlines';
        const stopVoiceUpdates = startPeriodicProgressVoiceUpdates(
          deps.sendStatusPrompt,
          (elapsedSec) =>
            `Still working on ${effectiveSubject}: ${currentStage} (${String(elapsedSec)} seconds elapsed). Reassure the user briefly without calling any tool.`,
          ac.signal
        );

        let readyPlate: TactilePlate | null = null;
        let streamError: string | null = null;

        try {
          await streamFn(
            {
              prompt: effectivePrompt,
              language: 'en',
              appLocale: 'en',
              labels: false,
              photo: false,
              includeLiveWeb: true,
            },
            (event) => {
              if (ac.signal.aborted || !isCurrent()) {
                return;
              }
              if (event.type === 'stage') {
                if (event.stage === 'espresso') {
                  currentStage = 'generating the tactile vector outlines';
                  deps.onDrawingStageChange?.('Shaping raised outlines');
                } else if (event.stage === 'bind' || event.stage === 'sanitize') {
                  currentStage = 'mapping the touchable parts';
                  deps.onDrawingStageChange?.('Mapping tactile parts');
                } else {
                  currentStage = 'preparing the tactile layout';
                  deps.onDrawingStageChange?.('Preparing tactile layout');
                }
              } else if (event.type === 'plate_ready') {
                stopVoiceUpdates();
                readyPlate = event.plate;
                deps.getZoomApi()?.zoomTo(1, { announce: false });
                deps.setZoomFactor(1);
                deps.onPlateReadyBeforeStore?.(event.plate);
                deps.setPlate(event.plate);
                deps.getController()?.stopProgressPulse();
                deps.getController()?.playVoiceChime('arrival');
              } else if (event.type === 'error') {
                stopVoiceUpdates();
                streamError = event.problem.detail || 'Could not generate tactile illustration.';
                deps.getController()?.stopProgressPulse();
              } else if (event.type === 'done') {
                stopVoiceUpdates();
                deps.getController()?.stopProgressPulse();
              }
            },
            ac.signal
          );

          if (ac.signal.aborted || !isCurrent()) {
            return {
              result: { ok: true, status: 'superseded' },
              scheduling: 'SILENT',
            };
          }

          if (readyPlate !== null) {
            const plate: TactilePlate = readyPlate;
            const parts = plate.livingAid.regions
              .slice(0, MAX_DRAW_PARTS)
              .map((region) => formatRegionListEntry(region.label, region.clockBearing));
            return {
              result: {
                ok: true,
                title: plate.title,
                overview: plate.livingAid.overviewSummary,
                parts,
              },
              scheduling: 'WHEN_IDLE',
            };
          }

          return {
            result: {
              ok: false,
              error: streamError ?? `Could not draw ${effectiveSubject}.`,
            },
            scheduling: 'WHEN_IDLE',
          };
        } catch (err: unknown) {
          if (ac.signal.aborted || !isCurrent()) {
            return {
              result: { ok: true, status: 'superseded' },
              scheduling: 'SILENT',
            };
          }
          const message =
            err instanceof Error && err.message.trim().length > 0
              ? err.message
              : `Could not draw ${effectiveSubject}.`;
          return {
            result: { ok: false, error: message },
            scheduling: 'WHEN_IDLE',
          };
        } finally {
          stopVoiceUpdates();
          if (isCurrent()) {
            deps.setActiveDrawSubject?.(null);
            deps.onDrawingSubjectChange?.(null);
            deps.getController()?.stopProgressPulse();
            deps.onDrawingChange?.(false);
          }
        }
      }

      case 'zoom_in': {
        const regionName = getOptionalStringArg(call.args, 'regionName');
        const zoomResult = deps.getZoomApi()?.zoomTo(3, {
          ...(regionName ? { regionName } : {}),
          announce: false,
        });
        deps.setZoomFactor(3);
        deps.getController()?.playVoiceChime('confirm');
        return {
          result: {
            ok: true,
            zoom: 3,
            focusedRegion: zoomResult?.focusedRegionLabel ?? 'center',
          },
          scheduling: 'WHEN_IDLE',
        };
      }

      case 'zoom_out': {
        deps.getZoomApi()?.zoomTo(1, { announce: false });
        deps.setZoomFactor(1);
        deps.getController()?.playVoiceChime('confirm');
        return {
          result: { ok: true, zoom: 1 },
          scheduling: 'WHEN_IDLE',
        };
      }

      case 'describe_current_plate': {
        const plate = deps.getPlate();
        const zoom = deps.getZoomFactor();
        if (!plate) {
          return {
            result: { ok: false, error: 'No tactile plate is loaded yet.' },
            scheduling: 'WHEN_IDLE',
          };
        }
        const regions = plate.livingAid.regions.slice(0, MAX_TOOL_REGIONS).map((region) => ({
          id: region.id,
          label: region.label,
          ...(region.clockBearing ? { clockBearing: region.clockBearing } : {}),
          description: region.description,
        }));
        return {
          result: {
            ok: true,
            title: plate.title,
            kind: plate.kind,
            category: plate.category,
            zoom,
            overview: plate.livingAid.overviewSummary,
            regions,
          },
          scheduling: 'WHEN_IDLE',
        };
      }

      case 'stop_voice_session': {
        deps.cancelActiveDraw?.();
        deps.requestStopVoice?.({ waitForReply: true });
        return {
          result: {
            ok: true,
            status: 'stopping_voice',
            canResumeByTap: true,
          },
          scheduling: 'WHEN_IDLE',
        };
      }

      case 'close_app': {
        deps.cancelActiveDraw?.();
        const canExit = deps.canExitApp ? deps.canExitApp() : canExitNativeApp();
        const platform = deps.getPlatform ? deps.getPlatform() : getCapacitorPlatform();
        deps.requestCloseApp?.({ waitForReply: true, canExit });
        return {
          result: canExit
            ? {
                ok: true,
                status: 'closing_app',
                appWillExit: true,
                platform,
              }
            : {
                ok: true,
                status: 'voice_stopped_manual_close_required',
                appWillExit: false,
                platform,
              },
          scheduling: 'WHEN_IDLE',
        };
      }

      default:
        return {
          result: { ok: false, error: `Unknown tool: ${call.name}` },
          scheduling: 'WHEN_IDLE',
        };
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

  const [liveSpeaking, setLiveSpeaking] = useState<boolean>(false);
  const [micPaused, setMicPaused] = useState<boolean>(false);
  const [voiceStoppedByUser, setVoiceStoppedByUser] = useState<boolean>(false);
  const [isDrawing, setIsDrawing] = useState<boolean>(false);
  const [drawingSubject, setDrawingSubject] = useState<string | null>(null);
  const [drawingStageLabel, setDrawingStageLabel] = useState<string>('Shaping raised outlines');

  const controllerRef = useRef<TactileSessionController | null>(null);
  const zoomApiRef = useRef<TactileCanvasZoomApi | null>(null);
  const liveClientRef = useRef<GeminiLiveClient | null>(null);
  const drawAbortRef = useRef<AbortController | null>(null);
  const connectingRef = useRef<boolean>(false);
  const autoConnectAttemptedRef = useRef<boolean>(false);
  const liveSpeakingRef = useRef<boolean>(false);
  const gradiumSpeakingRef = useRef<boolean>(false);
  const micPausedRef = useRef<boolean>(false);
  const activeDrawSubjectRef = useRef<string | null>(null);
  const lastSyncedPlateIdRef = useRef<string | null>(null);
  const openingGreetingSentRef = useRef<boolean>(false);
  const turnUserTranscriptRef = useRef<string>('');
  const shutdownHandledInTurnRef = useRef<boolean>(false);
  const isMountedRef = useRef<boolean>(true);

  const fallbackHeartPlate = useMemo(() => getFallbackPlate(), [getFallbackPlate]);
  const activePlate = currentPlate ?? fallbackHeartPlate;

  const cancelActiveDraw = useCallback(() => {
    drawAbortRef.current?.abort();
    drawAbortRef.current = null;
    activeDrawSubjectRef.current = null;
    setDrawingSubject(null);
    setIsDrawing(false);
    controllerRef.current?.stopProgressPulse();
  }, []);

  const requestStopVoice = useCallback(
    ({ waitForReply }: { readonly waitForReply: boolean }) => {
      shutdownHandledInTurnRef.current = true;
      turnUserTranscriptRef.current = '';
      micPausedRef.current = true;
      setMicPaused(true);
      cancelActiveDraw();

      const finalizeStop = (spokeReply: boolean): void => {
        if (!isMountedRef.current) {
          return;
        }
        setVoiceStoppedByUser(true);
        controllerRef.current?.playVoiceChime('confirm');
        if (!spokeReply) {
          announceToAT(
            'Voice off. Tap the bottom of the screen to start voice again.',
            'high',
            undefined,
            { channel: 'chrome' }
          );
        }
      };

      const client = liveClientRef.current;
      if (!client || client.getState() === 'idle') {
        finalizeStop(false);
        return;
      }

      client.requestGracefulDisconnect({
        waitForReply,
        onComplete: ({ spokeReply }) => {
          finalizeStop(spokeReply);
        },
      });
    },
    [cancelActiveDraw]
  );

  const requestCloseApp = useCallback(
    ({ waitForReply, canExit }: { readonly waitForReply: boolean; readonly canExit: boolean }) => {
      shutdownHandledInTurnRef.current = true;
      turnUserTranscriptRef.current = '';
      micPausedRef.current = true;
      setMicPaused(true);
      cancelActiveDraw();

      const announceManualClose = (spokeReply: boolean): void => {
        controllerRef.current?.playVoiceChime('confirm');
        if (!spokeReply) {
          const platform = getCapacitorPlatform();
          announceToAT(
            platform === 'ios'
              ? 'Voice off. Use your home gesture to close Fingertip.'
              : 'Voice off. You can close this tab now.',
            'high',
            undefined,
            { channel: 'chrome' }
          );
        }
      };

      const finalizeClose = (spokeReply: boolean): void => {
        if (!isMountedRef.current) {
          return;
        }
        setVoiceStoppedByUser(true);
        if (canExit) {
          controllerRef.current?.stopSpeech();
          void exitNativeApp().then((exited) => {
            if (!exited && isMountedRef.current) {
              announceManualClose(spokeReply);
            }
          });
          return;
        }
        announceManualClose(spokeReply);
      };

      const client = liveClientRef.current;
      if (!client || client.getState() === 'idle') {
        finalizeClose(false);
        return;
      }

      client.requestGracefulDisconnect({
        waitForReply,
        onComplete: ({ spokeReply }) => {
          finalizeClose(spokeReply);
        },
      });
    },
    [cancelActiveDraw]
  );

  const requestStopVoiceRef = useRef(requestStopVoice);
  requestStopVoiceRef.current = requestStopVoice;
  const requestCloseAppRef = useRef(requestCloseApp);
  requestCloseAppRef.current = requestCloseApp;

  const toolHandler = useMemo(
    () =>
      createExploreToolHandler({
        getPlate: () => usePlateStore.getState().currentPlate ?? getFallbackPlate(),
        getZoomFactor: () => useVoiceStore.getState().zoomFactor,
        setPlate,
        setZoomFactor: (zoom) => {
          setZoomFactorStore(zoom);
        },
        getZoomApi: () => zoomApiRef.current,
        getController: () => controllerRef.current,
        beginDrawAbort: () => {
          drawAbortRef.current?.abort();
          const ac = new AbortController();
          drawAbortRef.current = ac;
          return ac;
        },
        isCurrentDrawAbort: (ac) => drawAbortRef.current === ac,
        getActiveDrawSubject: () => activeDrawSubjectRef.current,
        setActiveDrawSubject: (subject) => {
          activeDrawSubjectRef.current = subject;
        },
        onDrawingChange: setIsDrawing,
        onDrawingSubjectChange: setDrawingSubject,
        onDrawingStageChange: setDrawingStageLabel,
        onPlateReadyBeforeStore: (plate) => {
          lastSyncedPlateIdRef.current = plate.id;
        },
        sendStatusPrompt: (text) => {
          liveClientRef.current?.sendStatusPrompt(text);
        },
        cancelActiveDraw,
        canExitApp: canExitNativeApp,
        getPlatform: getCapacitorPlatform,
        requestStopVoice,
        requestCloseApp,
      }),
    [cancelActiveDraw, getFallbackPlate, requestCloseApp, requestStopVoice, setPlate, setZoomFactorStore]
  );

  const toolHandlerRef = useRef(toolHandler);
  toolHandlerRef.current = toolHandler;

  const startLiveSession = useCallback(async () => {
    if (connectingRef.current) {
      return;
    }
    const client = liveClientRef.current;
    if (!client) {
      return;
    }
    const state = client.getState();
    if (state === 'connecting' || state === 'connected' || state === 'reconnecting') {
      return;
    }
    setVoiceStoppedByUser(false);
    turnUserTranscriptRef.current = '';
    shutdownHandledInTurnRef.current = false;
    client.primeOutputAudio();
    connectingRef.current = true;
    autoConnectAttemptedRef.current = true;
    try {
      await controllerRef.current?.unlockAudio().catch(() => undefined);
      await client.connect();
    } catch {
      // GeminiLiveClient reports failure via onStateChange('error').
    } finally {
      connectingRef.current = false;
    }
  }, []);

  // Ensure the bundled F13 Espresso human-heart plate is active in store with zero network flash/remount
  useEffect(() => {
    if (!usePlateStore.getState().currentPlate) {
      setPlate(getFallbackPlate());
    }
  }, [getFallbackPlate, setPlate]);

  // Instantiate Gemini 3.8 Live client, wire bidirectional audio gates, auto-connect on native, clean teardown
  useEffect(() => {
    isMountedRef.current = true;
    const client = new GeminiLiveClient({
      tokenRequest: () => {
        const plateNow =
          usePlateStore.getState().currentPlate ?? getFallbackPlate();
        return {
          plateTitle: plateNow.title,
          plateSummary: plateNow.livingAid.overviewSummary,
        };
      },
      onStateChange: (next) => {
        setLiveState(next);
        if (next === 'connecting') {
          setVoiceStoppedByUser(false);
          return;
        }
        if (next === 'connected') {
          setVoiceStoppedByUser(false);
          turnUserTranscriptRef.current = '';
          shutdownHandledInTurnRef.current = false;
          if (gradiumSpeakingRef.current) {
            client.setExternalSpeechActive(true);
          }
          return;
        }
        if (next === 'idle' || next === 'error') {
          liveSpeakingRef.current = false;
          setLiveSpeaking(false);
          micPausedRef.current = false;
          setMicPaused(false);
          liveClientRef.current?.setMicPaused(false);
          controllerRef.current?.setExternalVoiceActive(false);
          lastSyncedPlateIdRef.current = null;
          turnUserTranscriptRef.current = '';
          shutdownHandledInTurnRef.current = false;
        }
      },
      onMicReady: () => {
        if (openingGreetingSentRef.current || client.isDisconnecting()) {
          return;
        }
        const plateNow =
          usePlateStore.getState().currentPlate ?? getFallbackPlate();
        const plateContext =
          lastSyncedPlateIdRef.current !== plateNow.id
            ? formatPlateContextUpdate(plateNow, useVoiceStore.getState().zoomFactor)
            : undefined;
        if (client.sendSessionStart(plateContext)) {
          openingGreetingSentRef.current = true;
          if (plateContext !== undefined) {
            lastSyncedPlateIdRef.current = plateNow.id;
          }
        }
      },
      onModelSpeakingChange: (speaking) => {
        liveSpeakingRef.current = speaking;
        setLiveSpeaking(speaking);
        controllerRef.current?.setExternalVoiceActive(speaking);
      },
      onUserTranscript: (chunk) => {
        if (shutdownHandledInTurnRef.current) {
          return;
        }
        const combined = turnUserTranscriptRef.current + chunk;
        turnUserTranscriptRef.current = combined.length > 240 ? combined.slice(-240) : combined;
      },
      onTurnComplete: () => {
        const utterance = turnUserTranscriptRef.current;
        const alreadyHandled = shutdownHandledInTurnRef.current;
        turnUserTranscriptRef.current = '';
        shutdownHandledInTurnRef.current = false;
        if (alreadyHandled || utterance.trim().length === 0) {
          return;
        }
        const fallbackCmd = matchExplicitVoiceShutdownCommand(utterance);
        if (fallbackCmd === 'stop_voice') {
          requestStopVoiceRef.current({ waitForReply: false });
        } else if (fallbackCmd === 'close_app') {
          requestCloseAppRef.current({
            waitForReply: false,
            canExit: canExitNativeApp(),
          });
        }
      },
      onToolCall: (call) => toolHandlerRef.current(call),
      onError: (err) => {
        console.error('[Fingertip Live]', err.message);
      },
    });

    liveClientRef.current = client;

    if (isNativeCapacitor()) {
      void startLiveSession();
    }

    return () => {
      isMountedRef.current = false;
      drawAbortRef.current?.abort();
      controllerRef.current?.stopProgressPulse();
      controllerRef.current?.setExternalVoiceActive(false);
      client.disconnect();
      liveClientRef.current = null;
      setZoomFactorStore(1);
    };
  }, [getFallbackPlate, setLiveState, setZoomFactorStore, startLiveSession]);

  // Silent [CONTEXT] sync whenever the active plate changes while Gemini Live is connected
  useEffect(() => {
    if (liveState !== 'connected' || !currentPlate || !openingGreetingSentRef.current) {
      return;
    }
    if (lastSyncedPlateIdRef.current === currentPlate.id) {
      return;
    }
    const client = liveClientRef.current;
    if (!client?.isConnected()) {
      return;
    }
    lastSyncedPlateIdRef.current = currentPlate.id;
    client.sendContextUpdate(
      formatPlateContextUpdate(currentPlate, useVoiceStore.getState().zoomFactor)
    );
  }, [currentPlate, liveState]);

  // Hardware Volume Down / Alt+H toggles live mic pause/resume (or connects when idle/error)
  useEffect(() => {
    return subscribeHardwareActions((action) => {
      if (action !== 'hold_to_ask') {
        return;
      }
      const client = liveClientRef.current;
      if (!client) {
        return;
      }
      const state = client.getState();
      if (state === 'idle' || state === 'error') {
        void startLiveSession();
        return;
      }
      if (state === 'connected') {
        if (client.isDisconnecting()) {
          return;
        }
        const nextPaused = !micPausedRef.current;
        micPausedRef.current = nextPaused;
        setMicPaused(nextPaused);
        client.setMicPaused(nextPaused);
        controllerRef.current?.playVoiceChime(nextPaused ? 'confirm' : 'mic_open');
      }
    });
  }, [startLiveSession]);

  const handleControllerReady = useCallback((ctrl: TactileSessionController) => {
    controllerRef.current = ctrl;
    ctrl.setExternalVoiceActive(liveSpeakingRef.current);
  }, []);

  const handleZoomApiReady = useCallback((api: TactileCanvasZoomApi | null) => {
    zoomApiRef.current = api;
  }, []);

  const handleZoomChange = useCallback(
    (zoom: number) => {
      setZoomFactorStore(zoom);
    },
    [setZoomFactorStore]
  );

  // Strict Anti-Gradium-Trick gate: Gradium speaking immediately mutes Gemini Live mic + sends audioStreamEnd
  const handleGradiumSpeakingChange = useCallback((speaking: boolean) => {
    gradiumSpeakingRef.current = speaking;
    liveClientRef.current?.setExternalSpeechActive(speaking);
  }, []);

  const handleFirstWorkspaceGesture = useCallback(() => {
    if (isNativeCapacitor() || autoConnectAttemptedRef.current) {
      return;
    }
    if (useVoiceStore.getState().liveState !== 'idle') {
      return;
    }
    void startLiveSession();
  }, [startLiveSession]);

  // A touch pointerdown is not a user activation (iOS Safari grants it on pointerup/click), so
  // audio contexts resumed there stay suspended until the resume is repeated on these events.
  const handleActivationGesture = useCallback(() => {
    void controllerRef.current?.unlockAudio().catch(() => undefined);
    liveClientRef.current?.resumeOutputAudio();
  }, []);

  const handleWorkspaceClick = useCallback(() => {
    handleActivationGesture();
    handleFirstWorkspaceGesture();
  }, [handleActivationGesture, handleFirstWorkspaceGesture]);

  const headerStatus = resolveExploreHeaderStatus({
    liveState,
    liveSpeaking,
    micPaused,
    isDrawing,
    zoomFactor,
    voiceStopped: voiceStoppedByUser,
  });

  // On native Capacitor we auto-connect immediately on mount, so never flash the 48px
  // "Tap to start voice" button while idle — show it on error, after an explicit voice
  // stop (so the user can tap to restart hands-free), or on web where a gesture unlocks audio.
  const isNative = isNativeCapacitor();
  const showConnectButton =
    liveState === 'error' ||
    (voiceStoppedByUser && liveState === 'idle') ||
    (!isNative && liveState === 'idle');
  const hairlineBgClass = resolveVoiceHairlineClass({
    liveState,
    liveSpeaking,
    micPaused,
    isDrawing,
  });

  return (
    <AppShell fullViewport statusText={headerStatus}>
      <div
        onPointerDownCapture={handleFirstWorkspaceGesture}
        onPointerUpCapture={handleActivationGesture}
        onClickCapture={handleWorkspaceClick}
        className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--ft-bg)]"
      >
        <h1 className="sr-only">Fingertip tactile canvas</h1>

        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
          <div
            aria-hidden={isDrawing}
            className={
              isDrawing
                ? 'pointer-events-none flex min-h-0 flex-1 flex-col overflow-hidden opacity-0'
                : 'flex min-h-0 flex-1 flex-col overflow-hidden'
            }
          >
            <TactileSvgCanvas
              plate={activePlate}
              fillHeight
              showControls={false}
              onControllerReady={handleControllerReady}
              onZoomApiReady={handleZoomApiReady}
              onZoomChange={handleZoomChange}
              onGradiumSpeakingChange={handleGradiumSpeakingChange}
            />
          </div>

          {isDrawing ? (
            <TactileGeneratingStage
              subject={drawingSubject}
              stageLabel={drawingStageLabel}
            />
          ) : null}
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
            className={`h-[4px] w-full shrink-0 transition-colors duration-150 ${hairlineBgClass}`}
          />
        )}
      </div>
    </AppShell>
  );
}

export default ExplorePage;
