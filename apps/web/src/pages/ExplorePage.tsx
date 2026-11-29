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
  LensAnalyzeRequest,
  LensAnalyzeResponse,
  TactilePlate,
} from '@fingertip/shared';
import { AppShell } from '../components/AppShell';
import {
  FloorPlanCameraOverlay,
  type FloorPlanCameraApi,
} from '../components/FloorPlanCameraOverlay';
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
import {
  analyzeLens,
  fetchPlateBySlug,
  streamExplore,
} from '../platform/apiClient';
import type { CapturedPhoto } from '../platform/cameraBridge';
import { isNativeCapacitor } from '../platform/capacitorEnv';
import { subscribeHardwareActions } from '../platform/hardwareKeys';
import { usePlateStore } from '../state/plateStore';
import { useVoiceStore } from '../state/voiceStore';

const CAMERA_READY_WAIT_MS = 3_000;
const PROGRESS_VOICE_UPDATE_INTERVAL_MS = 10_000;
const MAX_PROGRESS_VOICE_UPDATES = 8;
const MAX_TOOL_REGIONS = 24;
const MAX_DRAW_PARTS = 16;

type ExploreControllerHandle = Pick<
  TactileSessionController,
  'startProgressPulse' | 'stopProgressPulse' | 'playVoiceChime' | 'playShutterEarcon'
>;

export interface ExploreHeaderStatusInput {
  readonly liveState: GeminiLiveState;
  readonly liveSpeaking: boolean;
  readonly micPaused: boolean;
  readonly isDrawing: boolean;
  readonly isCapturingFloorPlan: boolean;
  readonly cameraOpen: boolean;
  readonly zoomFactor: number;
}

export function resolveExploreHeaderStatus(input: ExploreHeaderStatusInput): string | undefined {
  if (input.isCapturingFloorPlan) {
    return 'Reading floor plan';
  }
  if (input.cameraOpen) {
    return 'Camera';
  }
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
  return undefined;
}

export function resolveVoiceHairlineClass(input: {
  readonly liveState: GeminiLiveState;
  readonly liveSpeaking: boolean;
  readonly micPaused: boolean;
  readonly isDrawing: boolean;
  readonly isCapturingFloorPlan: boolean;
}): string {
  if (
    input.liveState === 'connecting' ||
    input.liveState === 'reconnecting' ||
    input.micPaused
  ) {
    return 'bg-[#D9D9D9]';
  }
  if (input.liveSpeaking || input.isDrawing || input.isCapturingFloorPlan) {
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

export interface FloorPlanAnalyzerDeps {
  readonly analyzeLensFn?: (
    req: LensAnalyzeRequest,
    signal?: AbortSignal
  ) => Promise<LensAnalyzeResponse>;
  readonly getController: () => ExploreControllerHandle | null;
  readonly getZoomApi: () => TactileCanvasZoomApi | null;
  readonly setCameraOpen: (open: boolean) => void;
  readonly setZoomFactor: (zoom: number) => void;
  readonly setPlate: (plate: TactilePlate) => void;
  readonly setCapturingState: (busy: boolean, statusText?: string) => void;
  readonly beginAbort: () => AbortController;
  readonly isCurrentAbort: (ac: AbortController) => boolean;
  readonly onPlateReadyBeforeStore?: (plate: TactilePlate) => void;
  readonly sendContextUpdate?: (text: string) => void;
  readonly sendStatusPrompt?: (text: string) => void;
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

export function createFloorPlanAnalyzer(deps: FloorPlanAnalyzerDeps) {
  const analyzeFn = deps.analyzeLensFn ?? analyzeLens;

  return async (
    photo: CapturedPhoto,
    focusNote?: string,
    options?: { readonly syncContext?: boolean }
  ): Promise<TactilePlate> => {
    const ac = deps.beginAbort();
    const ctrl = deps.getController();
    ctrl?.playShutterEarcon();
    deps.setCapturingState(true, 'Reading floor plan');
    ctrl?.startProgressPulse({ speakStart: false, locale: 'en' });
    const stopVoiceUpdates = startPeriodicProgressVoiceUpdates(
      deps.sendStatusPrompt,
      (elapsedSec) =>
        `Still converting the photographed building floor plan and mapping rooms and exits (${String(elapsedSec)} seconds elapsed). Reassure the user briefly.`,
      ac.signal
    );

    try {
      const response = await analyzeFn(
        {
          imageBase64: photo.imageBase64,
          ...(focusNote ? { prompt: focusNote } : {}),
          language: 'en',
          appLocale: 'en',
          mode: 'floorplan',
        },
        ac.signal
      );

      if (ac.signal.aborted || !deps.isCurrentAbort(ac)) {
        throw new Error('Floor plan analysis was superseded.');
      }

      stopVoiceUpdates();
      deps.setCameraOpen(false);
      deps.getZoomApi()?.zoomTo(1, { announce: false });
      deps.setZoomFactor(1);
      deps.onPlateReadyBeforeStore?.(response.plate);
      deps.setPlate(response.plate);
      deps.getController()?.stopProgressPulse();
      deps.getController()?.playVoiceChime('arrival');

      if (options?.syncContext) {
        deps.sendContextUpdate?.(formatPlateContextUpdate(response.plate, 1));
      }

      return response.plate;
    } finally {
      stopVoiceUpdates();
      if (deps.isCurrentAbort(ac)) {
        deps.getController()?.stopProgressPulse();
        deps.setCapturingState(false, undefined);
      }
    }
  };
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
  readonly setCameraOpen: (open: boolean) => void;
  readonly getCameraOpen: () => boolean;
  readonly getCameraApi: () => FloorPlanCameraApi | null;
  readonly waitForCameraApi: (timeoutMs?: number) => Promise<FloorPlanCameraApi | null>;
  readonly getZoomApi: () => TactileCanvasZoomApi | null;
  readonly getController: () => ExploreControllerHandle | null;
  readonly analyzeFloorPlanPhoto: (
    photo: CapturedPhoto,
    focusNote?: string,
    options?: { readonly syncContext?: boolean }
  ) => Promise<TactilePlate>;
  readonly streamExploreFn?: (
    req: ExploreRequest,
    onEvent: (event: ExploreSseEvent) => void,
    signal?: AbortSignal
  ) => Promise<void>;
  readonly beginDrawAbort?: () => AbortController;
  readonly isCurrentDrawAbort?: (ac: AbortController) => boolean;
  readonly getActiveDrawSubject?: () => string | null;
  readonly setActiveDrawSubject?: (subject: string | null) => void;
  readonly isCapturingFloorPlan?: () => boolean;
  readonly onDrawingChange?: (drawing: boolean) => void;
  readonly onPlateReadyBeforeStore?: (plate: TactilePlate) => void;
  readonly sendStatusPrompt?: (text: string) => void;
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
                } else if (event.stage === 'bind' || event.stage === 'sanitize') {
                  currentStage = 'mapping the touchable parts';
                } else {
                  currentStage = 'preparing the tactile layout';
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
            deps.getController()?.stopProgressPulse();
            deps.onDrawingChange?.(false);
          }
        }
      }

      case 'open_camera': {
        deps.setCameraOpen(true);
        return {
          result: {
            ok: true,
            cameraOpen: true,
            guidance:
              'Live camera viewfinder is open. Hold the phone flat above the 2D floor plan and say capture when ready.',
          },
          scheduling: 'WHEN_IDLE',
        };
      }

      case 'capture_floor_plan': {
        const alreadyReadingResult: GeminiLiveToolResult = {
          result: {
            ok: true,
            status: 'already_reading',
            message: 'Already building the tactile floor plan from your captured photo.',
          },
          scheduling: 'SILENT',
        };
        if (deps.isCapturingFloorPlan?.()) {
          return alreadyReadingResult;
        }
        const focusNote = getOptionalStringArg(call.args, 'focusNote');
        let cameraApi = deps.getCameraApi();
        if (!deps.getCameraOpen() || !cameraApi) {
          deps.setCameraOpen(true);
          cameraApi = await deps.waitForCameraApi(CAMERA_READY_WAIT_MS);
          if (deps.isCapturingFloorPlan?.()) {
            return alreadyReadingResult;
          }
        }

        if (!cameraApi) {
          return {
            result: {
              ok: false,
              error: 'Camera viewfinder is not ready yet. Point at the floor plan or tap Choose photo.',
            },
            scheduling: 'WHEN_IDLE',
          };
        }

        try {
          const photo = await cameraApi.captureFrame();
          if (deps.isCapturingFloorPlan?.()) {
            return alreadyReadingResult;
          }
          const plate = await deps.analyzeFloorPlanPhoto(photo, focusNote, { syncContext: false });
          const roomsAndLandmarks = plate.livingAid.regions
            .slice(0, MAX_TOOL_REGIONS)
            .map((region) => formatRegionListEntry(region.label, region.clockBearing));
          return {
            result: {
              ok: true,
              title: plate.title,
              overview: plate.livingAid.overviewSummary,
              roomsAndLandmarks,
            },
            scheduling: 'WHEN_IDLE',
          };
        } catch (err: unknown) {
          const message =
            err instanceof Error && err.message.trim().length > 0
              ? err.message
              : 'Could not capture and read the floor plan.';
          return {
            result: { ok: false, error: message },
            scheduling: 'WHEN_IDLE',
          };
        }
      }

      case 'close_camera': {
        deps.setCameraOpen(false);
        return {
          result: { ok: true, cameraOpen: false },
          scheduling: 'WHEN_IDLE',
        };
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
  const cameraOpen = useVoiceStore((s) => s.cameraOpen);
  const zoomFactor = useVoiceStore((s) => s.zoomFactor);
  const setLiveState = useVoiceStore((s) => s.setLiveState);
  const setCameraOpenStore = useVoiceStore((s) => s.setCameraOpen);
  const setZoomFactorStore = useVoiceStore((s) => s.setZoomFactor);

  const [liveSpeaking, setLiveSpeaking] = useState<boolean>(false);
  const [micPaused, setMicPaused] = useState<boolean>(false);
  const [isDrawing, setIsDrawing] = useState<boolean>(false);
  const [isCapturingFloorPlan, setIsCapturingFloorPlan] = useState<boolean>(false);
  const [cameraStatusText, setCameraStatusText] = useState<string | undefined>(undefined);

  const controllerRef = useRef<TactileSessionController | null>(null);
  const zoomApiRef = useRef<TactileCanvasZoomApi | null>(null);
  const cameraApiRef = useRef<FloorPlanCameraApi | null>(null);
  const cameraApiWaitersRef = useRef<Set<(api: FloorPlanCameraApi | null) => void>>(new Set());
  const liveClientRef = useRef<GeminiLiveClient | null>(null);
  const drawAbortRef = useRef<AbortController | null>(null);
  const floorPlanAbortRef = useRef<AbortController | null>(null);
  const hydratedRef = useRef<boolean>(false);
  const connectingRef = useRef<boolean>(false);
  const autoConnectAttemptedRef = useRef<boolean>(false);
  const liveSpeakingRef = useRef<boolean>(false);
  const gradiumSpeakingRef = useRef<boolean>(false);
  const micPausedRef = useRef<boolean>(false);
  const activeDrawSubjectRef = useRef<string | null>(null);
  const isCapturingFloorPlanRef = useRef<boolean>(false);
  const lastSyncedPlateIdRef = useRef<string | null>(null);

  const fallbackHeartPlate = useMemo(() => getFallbackPlate('human-heart'), [getFallbackPlate]);
  const activePlate = currentPlate ?? fallbackHeartPlate;

  const setCameraOpen = useCallback(
    (open: boolean) => {
      setCameraStatusText(undefined);
      setCameraOpenStore(open);
    },
    [setCameraOpenStore]
  );

  const handleCameraApiReady = useCallback((api: FloorPlanCameraApi | null) => {
    cameraApiRef.current = api;
    if (api && cameraApiWaitersRef.current.size > 0) {
      const waiters = [...cameraApiWaitersRef.current];
      cameraApiWaitersRef.current.clear();
      for (const resolve of waiters) {
        resolve(api);
      }
    }
  }, []);

  const waitForCameraApi = useCallback(
    (timeoutMs = CAMERA_READY_WAIT_MS): Promise<FloorPlanCameraApi | null> => {
      if (cameraApiRef.current) {
        return Promise.resolve(cameraApiRef.current);
      }
      return new Promise<FloorPlanCameraApi | null>((resolve) => {
        let settled = false;
        const finish = (api: FloorPlanCameraApi | null) => {
          if (settled) {
            return;
          }
          settled = true;
          window.clearTimeout(timer);
          cameraApiWaitersRef.current.delete(finish);
          resolve(api);
        };
        const timer = window.setTimeout(() => {
          finish(cameraApiRef.current);
        }, timeoutMs);
        cameraApiWaitersRef.current.add(finish);
      });
    },
    []
  );

  const analyzeFloorPlanPhoto = useMemo(
    () =>
      createFloorPlanAnalyzer({
        getController: () => controllerRef.current,
        getZoomApi: () => zoomApiRef.current,
        setCameraOpen,
        setZoomFactor: (zoom) => {
          setZoomFactorStore(zoom);
        },
        setPlate,
        setCapturingState: (busy, status) => {
          isCapturingFloorPlanRef.current = busy;
          setIsCapturingFloorPlan(busy);
          setCameraStatusText(status);
        },
        beginAbort: () => {
          floorPlanAbortRef.current?.abort();
          const ac = new AbortController();
          floorPlanAbortRef.current = ac;
          return ac;
        },
        isCurrentAbort: (ac) => floorPlanAbortRef.current === ac,
        onPlateReadyBeforeStore: (plate) => {
          lastSyncedPlateIdRef.current = plate.id;
        },
        sendContextUpdate: (text) => {
          liveClientRef.current?.sendContextUpdate(text);
        },
        sendStatusPrompt: (text) => {
          liveClientRef.current?.sendStatusPrompt(text);
        },
      }),
    [setCameraOpen, setPlate, setZoomFactorStore]
  );

  const toolHandler = useMemo(
    () =>
      createExploreToolHandler({
        getPlate: () => usePlateStore.getState().currentPlate ?? getFallbackPlate('human-heart'),
        getZoomFactor: () => useVoiceStore.getState().zoomFactor,
        setPlate,
        setZoomFactor: (zoom) => {
          setZoomFactorStore(zoom);
        },
        setCameraOpen,
        getCameraOpen: () => useVoiceStore.getState().cameraOpen,
        getCameraApi: () => cameraApiRef.current,
        waitForCameraApi,
        getZoomApi: () => zoomApiRef.current,
        getController: () => controllerRef.current,
        analyzeFloorPlanPhoto,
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
        isCapturingFloorPlan: () => isCapturingFloorPlanRef.current,
        onDrawingChange: setIsDrawing,
        onPlateReadyBeforeStore: (plate) => {
          lastSyncedPlateIdRef.current = plate.id;
        },
        sendStatusPrompt: (text) => {
          liveClientRef.current?.sendStatusPrompt(text);
        },
      }),
    [
      analyzeFloorPlanPhoto,
      getFallbackPlate,
      setCameraOpen,
      setPlate,
      setZoomFactorStore,
      waitForCameraApi,
    ]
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

  // Hydrate initial anatomical F13 Espresso human-heart plate (fallback immediately, then live plate upgrade)
  useEffect(() => {
    if (hydratedRef.current) {
      return;
    }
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

  // Instantiate Gemini 3.8 Live client, wire bidirectional audio gates, auto-connect on native, clean teardown
  useEffect(() => {
    const client = new GeminiLiveClient({
      tokenRequest: () => {
        const plateNow =
          usePlateStore.getState().currentPlate ?? getFallbackPlate('human-heart');
        return {
          plateTitle: plateNow.title,
          plateSummary: plateNow.livingAid.overviewSummary,
          mode: useVoiceStore.getState().cameraOpen ? 'camera' : 'education',
        };
      },
      onStateChange: (next) => {
        setLiveState(next);
        if (next === 'connected') {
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
        }
      },
      onModelSpeakingChange: (speaking) => {
        liveSpeakingRef.current = speaking;
        setLiveSpeaking(speaking);
        controllerRef.current?.setExternalVoiceActive(speaking);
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

    const waitersRef = cameraApiWaitersRef;
    return () => {
      drawAbortRef.current?.abort();
      floorPlanAbortRef.current?.abort();
      controllerRef.current?.stopProgressPulse();
      controllerRef.current?.setExternalVoiceActive(false);
      client.disconnect();
      liveClientRef.current = null;
      setCameraOpenStore(false);
      setZoomFactorStore(1);
      if (waitersRef.current.size > 0) {
        const pending = [...waitersRef.current];
        waitersRef.current.clear();
        for (const resolve of pending) {
          resolve(null);
        }
      }
    };
  }, [getFallbackPlate, setCameraOpenStore, setLiveState, setZoomFactorStore, startLiveSession]);

  // Silent [CONTEXT] sync whenever the active plate changes while Gemini Live is connected
  useEffect(() => {
    if (liveState !== 'connected' || !currentPlate) {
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
    ctrl.setAutoVoiceTurnHandler(null);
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

  const handleFloorPlanPhotoCaptured = useCallback(
    (photo: CapturedPhoto) => {
      if (isCapturingFloorPlanRef.current) {
        return;
      }
      void analyzeFloorPlanPhoto(photo, undefined, { syncContext: true }).catch((err: unknown) => {
        const msg =
          err instanceof Error && err.message.trim().length > 0
            ? err.message
            : 'Could not read floor plan. Try again.';
        setCameraStatusText(msg);
      });
    },
    [analyzeFloorPlanPhoto]
  );

  const handleCloseCamera = useCallback(() => {
    setCameraOpen(false);
  }, [setCameraOpen]);

  const headerStatus = resolveExploreHeaderStatus({
    liveState,
    liveSpeaking,
    micPaused,
    isDrawing,
    isCapturingFloorPlan,
    cameraOpen,
    zoomFactor,
  });

  const showConnectButton = liveState === 'idle' || liveState === 'error';
  const hairlineBgClass = resolveVoiceHairlineClass({
    liveState,
    liveSpeaking,
    micPaused,
    isDrawing,
    isCapturingFloorPlan,
  });

  return (
    <AppShell fullViewport statusText={headerStatus}>
      <div
        onPointerDownCapture={handleFirstWorkspaceGesture}
        onClickCapture={handleFirstWorkspaceGesture}
        className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--ft-bg)]"
      >
        <h1 className="sr-only">Fingertip tactile canvas</h1>

        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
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

      <FloorPlanCameraOverlay
        open={cameraOpen}
        busy={isCapturingFloorPlan}
        statusText={cameraStatusText}
        onCaptured={handleFloorPlanPhotoCaptured}
        onClose={handleCloseCamera}
        onCaptureApiReady={handleCameraApiReady}
      />
    </AppShell>
  );
}

export default ExplorePage;
