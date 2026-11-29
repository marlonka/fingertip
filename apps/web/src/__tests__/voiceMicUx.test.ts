import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GEMINI_LIVE_CONSTANTS,
  type ExploreRequest,
  type ExploreSseEvent,
  type LensAnalyzeRequest,
  type LensAnalyzeResponse,
  type LiveTokenResponse,
  type TactilePlate,
} from '@fingertip/shared';

vi.mock('../platform/apiClient', () => ({
  fetchVoiceToken: vi.fn(async () => ({
    token: 'test-token',
    wsUrl: 'wss://api.gradium.ai/api/speech/asr',
    voiceId: '4SZHfMpw-p46Ywgs',
    expiresInSeconds: 180,
    mode: 'direct' as const,
  })),
  fetchGeminiLiveToken: vi.fn(async (): Promise<LiveTokenResponse> => ({
    token: 'live-ephemeral-token',
    wsUrl: GEMINI_LIVE_CONSTANTS.WS_CONSTRAINED_URL,
    model: GEMINI_LIVE_CONSTANTS.MODEL,
    expiresAt: '2026-11-29T03:00:00Z',
    newSessionExpiresAt: '2026-11-29T02:32:00Z',
    voiceName: GEMINI_LIVE_CONSTANTS.DEFAULT_VOICE_NAME,
  })),
  fetchVoiceAudio: vi.fn(async () => new ArrayBuffer(0)),
  transcribeVoiceAudio: vi.fn(async () => ''),
  fetchPlateBySlug: vi.fn(),
  streamExplore: vi.fn(),
  analyzeLens: vi.fn(),
  resolveAssetUrl: vi.fn((url: string | null) => url),
  ApiProblemError: class ApiProblemError extends Error {},
}));

import type { FloorPlanCameraApi } from '../components/FloorPlanCameraOverlay';
import type {
  TactileCanvasZoomApi,
  TactileCanvasZoomResult,
  TactileCanvasZoomTarget,
} from '../components/TactileSvgCanvas';
import { TactileSessionController } from '../engine/TactileSessionController';
import { GeminiLiveClient } from '../engine/geminiLiveClient';
import { encodeBoundedPcm16ToWav, GradiumClient } from '../engine/gradiumClient';
import {
  ExplorePage,
  createExploreToolHandler,
  createFloorPlanAnalyzer,
  formatPlateContextUpdate,
  resolveExploreHeaderStatus,
  resolveVoiceHairlineClass,
} from '../pages/ExplorePage';
import {
  fetchVoiceAudio,
  fetchVoiceToken,
} from '../platform/apiClient';
import { announceToAT, clearPendingLiveRegions } from '../platform/a11yAnnouncer';
import type { CapturedPhoto } from '../platform/cameraBridge';
import { usePlateStore } from '../state/plateStore';
import { useVoiceStore } from '../state/voiceStore';

function resetStores(): void {
  useVoiceStore.setState({
    listening: false,
    speaking: false,
    muted: false,
    interactionId: null,
    liveState: 'idle',
    cameraOpen: false,
    zoomFactor: 1,
  });
  usePlateStore.setState({
    currentPlate: null,
    activeRegionId: null,
    highlightedRegionIds: [],
    isolatedRegionId: null,
    traceLog: [],
  });
}

function makePlate(overrides: Partial<TactilePlate> = {}): TactilePlate {
  return {
    id: overrides.id ?? 'plate-test',
    slug: overrides.slug ?? 'plate-test',
    title: overrides.title ?? 'Plant cell',
    prompt: overrides.prompt ?? 'Plant cell cross section',
    kind: overrides.kind ?? 'diagram',
    category: overrides.category ?? 'stem',
    language: 'en',
    svg: overrides.svg ?? '<svg viewBox="0 0 800 800"></svg>',
    viewBox: overrides.viewBox ?? { x: 0, y: 0, width: 800, height: 800 },
    photoUrl: null,
    livingAid: overrides.livingAid ?? {
      mode: 'static',
      flowPaths: [],
      strings: [],
      chartLut: [],
      comparisonMarkers: [],
      regions: [
        {
          id: 'cell-wall',
          label: 'Cell wall',
          description: 'Rigid outer boundary surrounding the plant cell.',
          role: 'contour',
          material: 'stone',
          bbox: { minX: 100, minY: 100, maxX: 700, maxY: 700 },
          centroid: { x: 400, y: 400 },
          pathIds: ['cell_wall_path'],
          clockBearing: "12 o'clock",
        },
        {
          id: 'nucleus',
          label: 'Nucleus',
          description: 'Round control center toward 2 o clock.',
          role: 'region',
          material: 'organic',
          bbox: { minX: 460, minY: 180, maxX: 600, maxY: 320 },
          centroid: { x: 530, y: 250 },
          pathIds: ['nucleus_path'],
          clockBearing: "2 o'clock",
        },
      ],
      overviewSummary: 'Plant cell with rigid outer wall and upper-right nucleus.',
    },
    citations: [],
    isPublic: true,
    isSeeded: false,
    generationMs: 1_200,
    createdAt: '2026-11-29T00:00:00Z',
  };
}

function encodeInt16Base64(samples: readonly number[]): string {
  const buf = new ArrayBuffer(samples.length * 2);
  const view = new DataView(buf);
  for (let i = 0; i < samples.length; i += 1) {
    view.setInt16(i * 2, samples[i]!, true);
  }
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return globalThis.btoa(binary);
}

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 8; i += 1) {
    await Promise.resolve();
  }
}

describe('a11yAnnouncer anti-mic-bleed & live-region hygiene', () => {
  let politeEl: { textContent: string };
  let assertiveEl: { textContent: string };
  let ariaNotifySpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-28T12:00:00Z'));
    resetStores();
    politeEl = { textContent: '' };
    assertiveEl = { textContent: '' };
    ariaNotifySpy = vi.fn();

    vi.stubGlobal('window', {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    });
    vi.stubGlobal('document', {
      getElementById: (id: string) => {
        if (id === 'ft-live-polite') return politeEl;
        if (id === 'ft-live-assertive') return assertiveEl;
        return null;
      },
      ariaNotify: ariaNotifySpy,
    });
  });

  afterEach(() => {
    clearPendingLiveRegions();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    resetStores();
  });

  it('suppresses AT announcements while microphone is listening unless allowDuringListening is true, without poisoning dedupe', () => {
    useVoiceStore.getState().setListening(true);

    announceToAT('Aorta.', 'normal');
    announceToAT('High priority alert.', 'high');
    expect(ariaNotifySpy).not.toHaveBeenCalled();

    announceToAT('Critical mic alert.', 'high', undefined, { allowDuringListening: true });
    expect(ariaNotifySpy).toHaveBeenCalledTimes(1);
    expect(ariaNotifySpy).toHaveBeenLastCalledWith('Critical mic alert.', { priority: 'high' });

    useVoiceStore.getState().setListening(false);
    announceToAT('Aorta.', 'normal');
    expect(ariaNotifySpy).toHaveBeenCalledTimes(2);
    expect(ariaNotifySpy).toHaveBeenLastCalledWith('Aorta.', { priority: 'normal' });
  });

  it('cancels pending 75ms live-region fallback announcements via clearPendingLiveRegions and when listening starts mid-delay', () => {
    vi.stubGlobal('document', {
      getElementById: (id: string) => {
        if (id === 'ft-live-polite') return politeEl;
        if (id === 'ft-live-assertive') return assertiveEl;
        return null;
      },
    });

    announceToAT('Queued before mic.', 'normal');
    vi.advanceTimersByTime(50);
    expect(politeEl.textContent).toBe('');

    clearPendingLiveRegions();
    vi.advanceTimersByTime(100);
    expect(politeEl.textContent).toBe('');

    vi.advanceTimersByTime(500);
    announceToAT('Late delivery.', 'normal');
    vi.advanceTimersByTime(74);
    expect(politeEl.textContent).toBe('');
    vi.advanceTimersByTime(1);
    expect(politeEl.textContent).toBe('Late delivery.');

    vi.advanceTimersByTime(500);
    announceToAT('Interrupted by mic.', 'high');
    useVoiceStore.getState().setListening(true);
    vi.advanceTimersByTime(100);
    expect(assertiveEl.textContent).toBe('');
  });
});

interface MockWsInstance {
  readonly url: string;
  readyState: number;
  sent: Array<Record<string, unknown>>;
  onopen: (() => void) | null;
  onmessage: ((ev: { data: string }) => void) | null;
  onerror: (() => void) | null;
  onclose: (() => void) | null;
  send(data: string): void;
  close(): void;
  emitServer(msg: Record<string, unknown>): void;
}

describe('GradiumClient STT turn control & bounded 60s WAV fallback', () => {
  let sockets: MockWsInstance[];

  beforeEach(() => {
    resetStores();
    sockets = [];

    class MockWebSocket implements MockWsInstance {
      static readonly CONNECTING = 0;
      static readonly OPEN = 1;
      static readonly CLOSING = 2;
      static readonly CLOSED = 3;

      readonly url: string;
      readyState = MockWebSocket.OPEN;
      sent: Array<Record<string, unknown>> = [];
      onopen: (() => void) | null = null;
      onmessage: ((ev: { data: string }) => void) | null = null;
      onerror: (() => void) | null = null;
      onclose: (() => void) | null = null;

      constructor(url: string) {
        this.url = url;
        sockets.push(this);
        queueMicrotask(() => {
          this.onopen?.();
          this.emitServer({ type: 'ready' });
        });
      }

      send(data: string): void {
        this.sent.push(JSON.parse(data) as Record<string, unknown>);
      }

      close(): void {
        this.readyState = MockWebSocket.CLOSED;
      }

      emitServer(msg: Record<string, unknown>): void {
        this.onmessage?.({ data: JSON.stringify(msg) });
      }
    }

    class MockAudioWorkletNode {
      port = {
        onmessage: null as ((ev: MessageEvent) => void) | null,
        postMessage: vi.fn(),
      };
      disconnect = vi.fn();
    }

    vi.stubGlobal('window', {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    });
    vi.stubGlobal('WebSocket', MockWebSocket);
    vi.stubGlobal('AudioWorkletNode', MockAudioWorkletNode);
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: vi.fn(async () => ({
          getTracks: () => [{ stop: vi.fn() }],
        })),
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    resetStores();
  });

  function createFakeAudioCtx(): AudioContext {
    return {
      state: 'running',
      sampleRate: 48_000,
      destination: {},
      audioWorklet: { addModule: vi.fn(async () => undefined) },
      createMediaStreamSource: vi.fn(() => ({ connect: vi.fn(), disconnect: vi.fn() })),
      resume: vi.fn(async () => undefined),
      close: vi.fn(async () => undefined),
    } as unknown as AudioContext;
  }

  it('defaults autoEndOnSilence to false so mid-sentence VAD pauses never flush or cut off the prompt', async () => {
    const autoEndSpy = vi.fn();
    const ctx = createFakeAudioCtx();
    const client = new GradiumClient(
      () => ctx,
      () => ctx.destination
    );
    client.setAutoTurnEndCallback(autoEndSpy);

    await client.startHoldToAsk('en');
    const ws = sockets[0]!;

    ws.emitServer({ type: 'text', text: 'Draw a detailed' });
    ws.emitServer({
      type: 'step',
      vad: [{ horizon_s: 2.0, inactivity_prob: 0.96 }],
    });
    ws.emitServer({ type: 'flushed' });

    expect(ws.sent.some((m) => m.type === 'flush')).toBe(false);
    expect(autoEndSpy).not.toHaveBeenCalled();
    expect(client.isListening()).toBe(true);

    ws.emitServer({ type: 'text', text: 'butterfly with four wings' });

    const stopPromise = client.stopHoldToAsk();
    ws.emitServer({ type: 'flushed' });
    const transcript = await stopPromise;

    expect(ws.sent.some((m) => m.type === 'flush')).toBe(true);
    expect(ws.sent.some((m) => m.type === 'end_of_stream')).toBe(true);
    expect(transcript).toBe('Draw a detailed butterfly with four wings');
    client.dispose();
  });

  it.each<{
    label: string;
    durationSec: number;
    inputRate: number;
    expectedRate: number;
    maxBytes: number;
  }>([
    {
      label: 'short 10s prompt preserves native 48 kHz WAV',
      durationSec: 10,
      inputRate: 48_000,
      expectedRate: 48_000,
      maxBytes: 1_000_000,
    },
    {
      label: '25s prompt downsamples to 16 kHz mono WAV',
      durationSec: 25,
      inputRate: 48_000,
      expectedRate: 16_000,
      maxBytes: 900_000,
    },
    {
      label: 'full 60s prompt downsamples to ~1.92 MB 16 kHz WAV (inside 5 MB server cap)',
      durationSec: 60,
      inputRate: 48_000,
      expectedRate: 16_000,
      maxBytes: 2_000_000,
    },
  ])('encodeBoundedPcm16ToWav: $label', ({ durationSec, inputRate, expectedRate, maxBytes }) => {
    const chunks: Int16Array[] = [];
    for (let s = 0; s < durationSec; s += 1) {
      chunks.push(new Int16Array(inputRate));
    }

    const wav = encodeBoundedPcm16ToWav(chunks, inputRate);
    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
    expect(view.getUint32(24, true)).toBe(expectedRate);
    expect(wav.byteLength).toBeLessThanOrEqual(maxBytes);
    expect(wav.byteLength).toBe(44 + durationSec * expectedRate * 2);
  });
});

describe('ExplorePage Gemini 3.8 Live 7-tool orchestration & floor-plan analyzer', () => {
  beforeEach(() => {
    resetStores();
  });

  afterEach(() => {
    resetStores();
  });

  function createToolHarness(overrides?: {
    streamExploreFn?: (
      req: ExploreRequest,
      onEvent: (event: ExploreSseEvent) => void,
      signal?: AbortSignal
    ) => Promise<void>;
    analyzeLensFn?: (
      req: LensAnalyzeRequest,
      signal?: AbortSignal
    ) => Promise<LensAnalyzeResponse>;
    initialCameraOpen?: boolean;
    initialCameraApi?: FloorPlanCameraApi | null;
  }) {
    let activePlate: TactilePlate | null = makePlate();
    let zoomFactor = 1;
    let cameraOpen = overrides?.initialCameraOpen ?? false;
    let cameraApi: FloorPlanCameraApi | null = overrides?.initialCameraApi ?? null;
    let capturingFloorPlan = false;
    const drawingHistory: boolean[] = [];
    const capturingHistory: Array<{ busy: boolean; statusText?: string }> = [];
    const contextUpdates: string[] = [];
    let activeDrawAbort: AbortController | null = null;
    let activeFloorPlanAbort: AbortController | null = null;

    const controller = {
      startProgressPulse: vi.fn(),
      stopProgressPulse: vi.fn(),
      playVoiceChime: vi.fn(),
      playShutterEarcon: vi.fn(),
    };

    const zoomToSpy = vi.fn(
      (factor: 1 | 3, target?: TactileCanvasZoomTarget): TactileCanvasZoomResult => {
        zoomFactor = factor;
        if (factor === 3 && target?.regionName?.toLowerCase().includes('nuc')) {
          return { zoom: 3, focusedRegionLabel: 'Nucleus' };
        }
        return { zoom: factor };
      }
    );
    const zoomApi: TactileCanvasZoomApi = {
      zoomTo: zoomToSpy,
      resetZoom: vi.fn(() => {
        zoomFactor = 1;
      }),
      getZoom: () => zoomFactor,
    };

    const waitForCameraApi = vi.fn(async () => cameraApi);

    const analyzeFloorPlanPhoto = createFloorPlanAnalyzer({
      analyzeLensFn: overrides?.analyzeLensFn,
      getController: () => controller,
      getZoomApi: () => zoomApi,
      setCameraOpen: (open) => {
        cameraOpen = open;
      },
      setZoomFactor: (z) => {
        zoomFactor = z;
      },
      setPlate: (p) => {
        activePlate = p;
      },
      setCapturingState: (busy, statusText) => {
        capturingFloorPlan = busy;
        capturingHistory.push({ busy, statusText });
      },
      beginAbort: () => {
        activeFloorPlanAbort?.abort();
        activeFloorPlanAbort = new AbortController();
        return activeFloorPlanAbort;
      },
      isCurrentAbort: (ac) => activeFloorPlanAbort === ac,
      sendContextUpdate: (text) => {
        contextUpdates.push(text);
      },
    });

    const handleToolCall = createExploreToolHandler({
      getPlate: () => activePlate,
      getZoomFactor: () => zoomFactor,
      setPlate: (p) => {
        activePlate = p;
      },
      setZoomFactor: (z) => {
        zoomFactor = z;
      },
      setCameraOpen: (open) => {
        cameraOpen = open;
      },
      getCameraOpen: () => cameraOpen,
      getCameraApi: () => cameraApi,
      waitForCameraApi,
      getZoomApi: () => zoomApi,
      getController: () => controller,
      analyzeFloorPlanPhoto,
      streamExploreFn: overrides?.streamExploreFn,
      beginDrawAbort: () => {
        activeDrawAbort?.abort();
        activeDrawAbort = new AbortController();
        return activeDrawAbort;
      },
      isCurrentDrawAbort: (ac) => activeDrawAbort === ac,
      isCapturingFloorPlan: () => capturingFloorPlan,
      onDrawingChange: (d) => drawingHistory.push(d),
    });

    return {
      handleToolCall,
      analyzeFloorPlanPhoto,
      controller,
      zoomToSpy,
      waitForCameraApi,
      drawingHistory,
      capturingHistory,
      contextUpdates,
      getState: () => ({ activePlate, zoomFactor, cameraOpen }),
      setCameraApi: (api: FloorPlanCameraApi | null) => {
        cameraApi = api;
      },
      setZoomFactor: (z: number) => {
        zoomFactor = z;
      },
    };
  }

  it('executes draw_illustration with labels:false, pulse lifecycle, 1x zoom reset, arrival chime, and failure recovery', async () => {
    const volcanoPlate = makePlate({
      id: 'plate-volcano',
      title: 'Stratovolcano cross section',
      livingAid: {
        mode: 'static',
        flowPaths: [],
        strings: [],
        chartLut: [],
        comparisonMarkers: [],
        regions: [
          {
            id: 'crater',
            label: 'Crater',
            description: 'Top opening at 12 o clock.',
            role: 'poi',
            material: 'stone',
            bbox: { minX: 350, minY: 80, maxX: 450, maxY: 160 },
            centroid: { x: 400, y: 120 },
            pathIds: ['crater_path'],
            clockBearing: "12 o'clock",
          },
        ],
        overviewSummary: 'Cone silhouette with central magma conduit and summit crater.',
      },
    });

    const receivedReqs: ExploreRequest[] = [];
    const harness = createToolHarness({
      streamExploreFn: async (req, onEvent) => {
        receivedReqs.push(req);
        if (req.prompt.includes('fail')) {
          onEvent({
            type: 'error',
            problem: {
              type: 'https://fingertip.app/problems/upstream',
              title: 'Upstream error',
              status: 502,
              detail: 'Espresso queue unavailable.',
            },
          });
          return;
        }
        onEvent({ type: 'plate_ready', plate: volcanoPlate });
        onEvent({ type: 'done', elapsedMs: 1400 });
      },
    });
    harness.setZoomFactor(3);

    const okRes = await harness.handleToolCall({
      id: 'call-draw-1',
      name: 'draw_illustration',
      args: { subject: 'volcano', prompt: 'Stratovolcano cross section with magma chamber' },
    });

    expect(receivedReqs[0]).toEqual({
      prompt: 'Stratovolcano cross section with magma chamber',
      language: 'en',
      appLocale: 'en',
      labels: false,
      photo: false,
      includeLiveWeb: true,
    });
    expect(harness.controller.startProgressPulse).toHaveBeenCalledWith({
      speakStart: false,
      locale: 'en',
    });
    expect(harness.zoomToSpy).toHaveBeenCalledWith(1, { announce: false });
    expect(harness.controller.playVoiceChime).toHaveBeenCalledWith('arrival');
    expect(harness.controller.stopProgressPulse).toHaveBeenCalled();
    expect(harness.drawingHistory).toEqual([true, false]);
    expect(harness.getState().activePlate?.id).toBe('plate-volcano');
    expect(harness.getState().zoomFactor).toBe(1);
    expect(okRes).toEqual({
      result: {
        ok: true,
        title: 'Stratovolcano cross section',
        overview: 'Cone silhouette with central magma conduit and summit crater.',
        parts: ["Crater (12 o'clock)"],
      },
      scheduling: 'WHEN_IDLE',
    });

    const errRes = await harness.handleToolCall({
      id: 'call-draw-2',
      name: 'draw_illustration',
      args: { subject: 'broken', prompt: 'force fail draw' },
    });
    expect(errRes).toEqual({
      result: { ok: false, error: 'Espresso queue unavailable.' },
      scheduling: 'WHEN_IDLE',
    });
    expect(harness.drawingHistory).toEqual([true, false, true, false]);
  });

  it('orchestrates open_camera, close_camera, voice capture_floor_plan (auto-open + floorplan mode), and manual capture context sync', async () => {
    const floorPlanPlate = makePlate({
      id: 'plate-floor-2',
      title: 'Building B Floor 2',
      kind: 'map',
      category: 'floorplan',
      livingAid: {
        mode: 'map',
        flowPaths: [],
        strings: [],
        chartLut: [],
        comparisonMarkers: [],
        regions: [
          {
            id: 'room-204',
            label: 'Room 204',
            description: 'Lecture room on the north corridor.',
            role: 'region',
            material: 'paper',
            bbox: { minX: 120, minY: 120, maxX: 300, maxY: 260 },
            centroid: { x: 210, y: 190 },
            pathIds: ['r204'],
            clockBearing: "11 o'clock",
          },
          {
            id: 'exit-east',
            label: 'Emergency exit',
            description: 'Stairwell exit at the east end of the hall.',
            role: 'poi',
            material: 'metal',
            bbox: { minX: 620, minY: 340, maxX: 720, maxY: 440 },
            centroid: { x: 670, y: 390 },
            pathIds: ['exit_east'],
            clockBearing: "3 o'clock",
          },
        ],
        overviewSummary: 'East-west corridor with Room 204 at 11 o clock and emergency exit at 3 o clock.',
      },
    });

    const samplePhoto: CapturedPhoto = {
      imageBase64: 'data:image/jpeg;base64,AAAA',
      mimeType: 'image/jpeg',
      width: 1200,
      height: 900,
      source: 'webcam',
    };
    const captureFrame = vi.fn(async () => samplePhoto);
    const analyzeCalls: LensAnalyzeRequest[] = [];

    const harness = createToolHarness({
      analyzeLensFn: async (req) => {
        analyzeCalls.push(req);
        return {
          captureId: 'cap_floorplan_1234',
          lane: 'lane_3a_ref_drawing',
          frameQuality: 'good',
          headline: floorPlanPlate.title,
          plate: floorPlanPlate,
          canUpgradeToEspresso: false,
          suggestedUpgradeMode: 'none',
        };
      },
    });

    // open_camera -> opens viewfinder with flat-overhead guidance
    const openRes = await harness.handleToolCall({
      id: 'call-open',
      name: 'open_camera',
      args: { purpose: 'campus map' },
    });
    expect(harness.getState().cameraOpen).toBe(true);
    expect(openRes.scheduling).toBe('WHEN_IDLE');
    expect(openRes.result).toMatchObject({ ok: true, cameraOpen: true });
    expect(String(openRes.result.guidance)).toContain('2D floor plan');

    // close_camera -> closes viewfinder
    const closeRes = await harness.handleToolCall({
      id: 'call-close',
      name: 'close_camera',
      args: {},
    });
    expect(harness.getState().cameraOpen).toBe(false);
    expect(closeRes).toEqual({
      result: { ok: true, cameraOpen: false },
      scheduling: 'WHEN_IDLE',
    });

    // capture_floor_plan while camera is closed -> auto-opens, waits for cameraApi mount, analyzes in floorplan mode
    harness.waitForCameraApi.mockImplementationOnce(async () => {
      const api: FloorPlanCameraApi = { captureFrame };
      harness.setCameraApi(api);
      return api;
    });
    harness.setZoomFactor(3);

    const captureRes = await harness.handleToolCall({
      id: 'call-capture',
      name: 'capture_floor_plan',
      args: { focusNote: 'Find Room 204 and emergency exits' },
    });

    expect(harness.waitForCameraApi).toHaveBeenCalledWith(3_000);
    expect(captureFrame).toHaveBeenCalledTimes(1);
    expect(analyzeCalls[0]).toEqual({
      imageBase64: samplePhoto.imageBase64,
      prompt: 'Find Room 204 and emergency exits',
      language: 'en',
      appLocale: 'en',
      mode: 'floorplan',
    });
    expect(harness.controller.playShutterEarcon).toHaveBeenCalledTimes(1);
    expect(harness.controller.playVoiceChime).toHaveBeenCalledWith('arrival');
    expect(harness.getState().cameraOpen).toBe(false);
    expect(harness.getState().zoomFactor).toBe(1);
    expect(harness.getState().activePlate?.id).toBe('plate-floor-2');
    expect(harness.contextUpdates).toEqual([]);
    expect(captureRes).toEqual({
      result: {
        ok: true,
        title: 'Building B Floor 2',
        overview: floorPlanPlate.livingAid.overviewSummary,
        roomsAndLandmarks: ["Room 204 (11 o'clock)", "Emergency exit (3 o'clock)"],
      },
      scheduling: 'WHEN_IDLE',
    });

    // Manual tap capture via shared analyzer -> injects silent [CONTEXT] update into Gemini Live
    await harness.analyzeFloorPlanPhoto(samplePhoto, undefined, { syncContext: true });
    expect(harness.contextUpdates).toHaveLength(1);
    expect(harness.contextUpdates[0]).toContain('Building B Floor 2');
    expect(harness.contextUpdates[0]).toContain('Room 204');
    expect(harness.contextUpdates[0]).toContain('Emergency exit');

    // Concurrent voice capture_floor_plan while floor plan analysis is already running must NOT abort it
    let resolveInFlight: ((res: LensAnalyzeResponse) => void) | null = null;
    let inFlightSignal: AbortSignal | undefined;
    const concurrentCaptureFrame = vi.fn(async () => samplePhoto);
    const concurrentHarness = createToolHarness({
      initialCameraOpen: true,
      initialCameraApi: { captureFrame: concurrentCaptureFrame },
      analyzeLensFn: (_req, signal) => {
        inFlightSignal = signal;
        return new Promise<LensAnalyzeResponse>((resolve) => {
          resolveInFlight = resolve;
        });
      },
    });

    const manualInFlight = concurrentHarness.analyzeFloorPlanPhoto(samplePhoto, undefined, {
      syncContext: true,
    });
    const concurrentVoiceRes = await concurrentHarness.handleToolCall({
      id: 'call-capture-dup',
      name: 'capture_floor_plan',
      args: {},
    });

    expect(concurrentVoiceRes).toEqual({
      result: {
        ok: true,
        status: 'already_reading',
        message: 'Already building the tactile floor plan from your captured photo.',
      },
      scheduling: 'WHEN_IDLE',
    });
    expect(concurrentCaptureFrame).not.toHaveBeenCalled();
    expect(inFlightSignal?.aborted).toBe(false);

    resolveInFlight!({
      captureId: 'cap_floorplan_5678',
      lane: 'lane_3a_ref_drawing',
      frameQuality: 'good',
      headline: floorPlanPlate.title,
      plate: floorPlanPlate,
      canUpgradeToEspresso: false,
      suggestedUpgradeMode: 'none',
    });
    const completedPlate = await manualInFlight;
    expect(completedPlate.id).toBe('plate-floor-2');
  });

  it('executes zoom_in (3x with region match or center fallback), zoom_out (1x), and describe_current_plate', async () => {
    const harness = createToolHarness();

    const zoomRegion = await harness.handleToolCall({
      id: 'call-zoom-1',
      name: 'zoom_in',
      args: { regionName: 'nucleus' },
    });
    expect(harness.zoomToSpy).toHaveBeenCalledWith(3, { regionName: 'nucleus', announce: false });
    expect(harness.controller.playVoiceChime).toHaveBeenCalledWith('confirm');
    expect(zoomRegion).toEqual({
      result: { ok: true, zoom: 3, focusedRegion: 'Nucleus' },
      scheduling: 'WHEN_IDLE',
    });

    // describe_current_plate reflects live 3x zoom and mapped regions
    const desc = await harness.handleToolCall({
      id: 'call-desc',
      name: 'describe_current_plate',
      args: {},
    });
    expect(desc).toEqual({
      result: {
        ok: true,
        title: 'Plant cell',
        kind: 'diagram',
        category: 'stem',
        zoom: 3,
        overview: 'Plant cell with rigid outer wall and upper-right nucleus.',
        regions: [
          {
            id: 'cell-wall',
            label: 'Cell wall',
            clockBearing: "12 o'clock",
            description: 'Rigid outer boundary surrounding the plant cell.',
          },
          {
            id: 'nucleus',
            label: 'Nucleus',
            clockBearing: "2 o'clock",
            description: 'Round control center toward 2 o clock.',
          },
        ],
      },
      scheduling: 'WHEN_IDLE',
    });

    const zoomCenter = await harness.handleToolCall({
      id: 'call-zoom-2',
      name: 'zoom_in',
      args: {},
    });
    expect(zoomCenter).toEqual({
      result: { ok: true, zoom: 3, focusedRegion: 'center' },
      scheduling: 'WHEN_IDLE',
    });

    const zoomOut = await harness.handleToolCall({
      id: 'call-zoom-out',
      name: 'zoom_out',
      args: {},
    });
    expect(harness.zoomToSpy).toHaveBeenLastCalledWith(1, { announce: false });
    expect(zoomOut).toEqual({
      result: { ok: true, zoom: 1 },
      scheduling: 'WHEN_IDLE',
    });
  });
});

describe('Bidirectional Anti-Gradium audio separation (GeminiLiveClient <-> TactileSessionController)', () => {
  let controller: TactileSessionController | null = null;
  let liveClient: GeminiLiveClient | null = null;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-29T02:00:00Z'));
    resetStores();
  });

  afterEach(() => {
    liveClient?.disconnect();
    liveClient = null;
    controller?.dispose();
    controller = null;
    vi.unstubAllGlobals();
    vi.useRealTimers();
    resetStores();
  });

  it('mutes Gemini Live mic with audioStreamEnd + 260ms hangover when Gradium speaks, and interrupts Gradium when Gemini Live speaks', async () => {
    vi.mocked(fetchVoiceToken).mockRejectedValue(new Error('force Web Speech fallback in unit test'));
    vi.mocked(fetchVoiceAudio).mockRejectedValue(new Error('force Web Speech fallback in unit test'));

    const workletPostMessages: unknown[] = [];
    const sentFrames: Array<Record<string, unknown>> = [];
    const createdWorklets: Array<{
      port: {
        onmessage: ((ev: { data: { pcm16?: ArrayBuffer } }) => void) | null;
        postMessage: ReturnType<typeof vi.fn>;
      };
      disconnect: ReturnType<typeof vi.fn>;
    }> = [];
    let activeSocket: {
      readyState: number;
      onopen: (() => void) | null;
      onmessage: ((ev: { data: unknown }) => void) | null;
      onerror: (() => void) | null;
      onclose: (() => void) | null;
      send: (d: string) => void;
      close: () => void;
    } | null = null;
    const outputSourceHolder: { onended: (() => void) | null } = { onended: null };

    class MockWorkletNode {
      port = {
        onmessage: null as ((ev: { data: { pcm16?: ArrayBuffer } }) => void) | null,
        postMessage: vi.fn((msg: unknown) => {
          workletPostMessages.push(msg);
        }),
      };
      disconnect = vi.fn();
      constructor() {
        createdWorklets.push({ port: this.port, disconnect: this.disconnect });
      }
    }

    const utterances: Array<{ onstart: (() => void) | null; onend: (() => void) | null }> = [];
    const speechCancel = vi.fn();

    vi.stubGlobal('AudioWorkletNode', MockWorkletNode);
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: vi.fn() }] })),
      },
    });
    vi.stubGlobal(
      'SpeechSynthesisUtterance',
      class {
        lang = '';
        rate = 1;
        onstart: (() => void) | null = null;
        onboundary: (() => void) | null = null;
        onend: (() => void) | null = null;
        onerror: (() => void) | null = null;
      }
    );
    vi.stubGlobal('window', {
      innerWidth: 400,
      innerHeight: 800,
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      setInterval: globalThis.setInterval.bind(globalThis),
      clearInterval: globalThis.clearInterval.bind(globalThis),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      speechSynthesis: {
        cancel: speechCancel,
        speak: vi.fn((u: { onstart: (() => void) | null; onend: (() => void) | null }) => {
          utterances.push(u);
          u.onstart?.();
        }),
      },
    });
    vi.stubGlobal('document', {
      hidden: false,
      visibilityState: 'visible',
      getElementById: () => null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });

    const createAudioCtx = (): AudioContext =>
      ({
        state: 'running',
        currentTime: 1.0,
        sampleRate: 48_000,
        destination: {},
        audioWorklet: { addModule: vi.fn(async () => undefined) },
        createMediaStreamSource: vi.fn(() => ({ connect: vi.fn(), disconnect: vi.fn() })),
        resume: vi.fn(async () => undefined),
        close: vi.fn(async () => undefined),
        createBuffer: vi.fn((_ch: number, length: number, sampleRate: number) => ({
          length,
          sampleRate,
          duration: length / sampleRate,
          copyToChannel: vi.fn(),
        })),
        createBufferSource: vi.fn(() => {
          const src = {
            buffer: null,
            onended: null as (() => void) | null,
            connect: vi.fn(),
            start: vi.fn(),
            stop: vi.fn(),
            disconnect: vi.fn(),
          };
          outputSourceHolder.onended = () => src.onended?.();
          return src;
        }),
      }) as unknown as AudioContext;

    // Wire the exact bidirectional callbacks ExplorePage sets up
    controller = new TactileSessionController({
      callbacks: {
        onGradiumSpeakingChange: (speaking) => {
          liveClient?.setExternalSpeechActive(speaking);
        },
      },
    });

    liveClient = new GeminiLiveClient({
      tokenFetcher: async () => ({
        token: 'tok-gate',
        wsUrl: GEMINI_LIVE_CONSTANTS.WS_CONSTRAINED_URL,
        model: GEMINI_LIVE_CONSTANTS.MODEL,
        expiresAt: '2026-11-29T03:00:00Z',
        newSessionExpiresAt: '2026-11-29T02:02:00Z',
        voiceName: GEMINI_LIVE_CONSTANTS.DEFAULT_VOICE_NAME,
      }),
      webSocketFactory: () => {
        activeSocket = {
          readyState: 1,
          onopen: null,
          onmessage: null,
          onerror: null,
          onclose: null,
          send: (raw: string) => {
            sentFrames.push(JSON.parse(raw) as Record<string, unknown>);
          },
          close: vi.fn(),
        };
        return activeSocket as unknown as WebSocket;
      },
      audioContextFactory: createAudioCtx,
      onModelSpeakingChange: (speaking) => {
        controller?.setExternalVoiceActive(speaking);
      },
    });

    const connectPromise = liveClient.connect();
    await flushMicrotasks();
    activeSocket!.onopen?.();
    activeSocket!.onmessage?.({ data: JSON.stringify({ setupComplete: {} }) });
    await connectPromise;
    await flushMicrotasks();

    // Direction 1: Gradium speaks touched region label -> Gemini Live mic muted + audioStreamEnd
    workletPostMessages.length = 0;
    const speakPromise = controller.speakText('Room 204', 'en', 'barge_in');
    await flushMicrotasks();
    expect(workletPostMessages).toContainEqual({ type: 'gate', muted: true });
    expect(sentFrames.at(-1)).toEqual({ realtimeInput: { audioStreamEnd: true } });

    const frameCountWhileGradiumSpeaks = sentFrames.length;
    createdWorklets[0]!.port.onmessage?.({ data: { pcm16: new Int16Array([300, -300]).buffer } });
    expect(sentFrames).toHaveLength(frameCountWhileGradiumSpeaks);

    // Gradium finishes -> 260ms echo hangover blocks unmute at 259ms, unmutes at 260ms
    utterances.at(-1)?.onend?.();
    await speakPromise;
    vi.advanceTimersByTime(259);
    expect(workletPostMessages.at(-1)).toEqual({ type: 'gate', muted: true });
    vi.advanceTimersByTime(1);
    expect(workletPostMessages.at(-1)).toEqual({ type: 'gate', muted: false });

    // Direction 2: Gradium starts speaking, then Gemini 3.8 Live audio arrives -> Gradium immediately cancelled
    void controller.speakText('Corridor', 'en', 'barge_in');
    await flushMicrotasks();
    speechCancel.mockClear();

    const pcmChunk = encodeInt16Base64(new Array<number>(480).fill(8192));
    activeSocket!.onmessage?.({
      data: JSON.stringify({
        serverContent: {
          modelTurn: {
            parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: pcmChunk } }],
          },
        },
      }),
    });
    await flushMicrotasks();
    expect(speechCancel).toHaveBeenCalled();

    // While Gemini Live is speaking, new Gradium speech is strictly suppressed
    const utteranceCountDuringLive = utterances.length;
    await controller.speakText('Stairs', 'en', 'barge_in');
    expect(utterances).toHaveLength(utteranceCountDuringLive);

    // Once Gemini Live playback ends, Gradium speech works again cleanly
    outputSourceHolder.onended?.();
    const afterLivePromise = controller.speakText('Emergency exit', 'en', 'barge_in');
    await flushMicrotasks();
    expect(utterances).toHaveLength(utteranceCountDuringLive + 1);
    utterances.at(-1)?.onend?.();
    await afterLivePromise;
  });
});

describe('ExplorePage menu-free, almost-button-free F13 DOM & status invariants', () => {
  const syncSsrVoiceState = (
    partial: Partial<Pick<ReturnType<typeof useVoiceStore.getState>, 'liveState' | 'cameraOpen' | 'zoomFactor'>>
  ): void => {
    useVoiceStore.setState(partial);
    Object.assign(useVoiceStore.getInitialState(), partial);
  };

  beforeEach(() => {
    resetStores();
    syncSsrVoiceState({ liveState: 'idle', cameraOpen: false, zoomFactor: 1 });
  });

  afterEach(() => {
    syncSsrVoiceState({ liveState: 'idle', cameraOpen: false, zoomFactor: 1 });
    resetStores();
  });

  it('renders menu-free shell with single 48px connect button in idle/error and collapses to 4px hairline when connected', () => {
    // 1. Idle state: zero Menu button, single 48px "Tap to start voice" button, zero hairline indicator
    syncSsrVoiceState({ liveState: 'idle', cameraOpen: false, zoomFactor: 1 });
    const idleHtml = renderToStaticMarkup(createElement(ExplorePage));
    expect(idleHtml).toContain('Fingertip');
    expect(idleHtml).toContain('data-voice-connect-button="true"');
    expect(idleHtml).toContain('Tap to start voice');
    expect(idleHtml).not.toContain('data-voice-agent-indicator="true"');
    expect(idleHtml).not.toMatch(/>\s*Menu\s*</i);
    expect(idleHtml).not.toContain('!');

    // 2. Error state: reconnect button label
    syncSsrVoiceState({ liveState: 'error', cameraOpen: false, zoomFactor: 1 });
    const errorHtml = renderToStaticMarkup(createElement(ExplorePage));
    expect(errorHtml).toContain('Tap to reconnect voice');
    expect(errorHtml).toContain('Voice offline');
    expect(errorHtml).not.toContain('data-voice-agent-indicator="true"');

    // 3. Connected state: button collapses into 4px #FFCF22 hairline, status shows "Live" (or "Zoom 3×")
    syncSsrVoiceState({ liveState: 'connected', cameraOpen: false, zoomFactor: 1 });
    const connectedHtml = renderToStaticMarkup(createElement(ExplorePage));
    expect(connectedHtml).not.toContain('data-voice-connect-button="true"');
    expect(connectedHtml).toContain('data-voice-agent-indicator="true"');
    expect(connectedHtml).toContain('h-[4px]');
    expect(connectedHtml).toContain('bg-[#FFCF22]');
    expect(connectedHtml).toContain('>Live<');
    expect(connectedHtml).not.toMatch(/<button\b/);

    // 4. Connected + 3x zoom: concise Zoom 3× header status
    syncSsrVoiceState({ liveState: 'connected', cameraOpen: false, zoomFactor: 3 });
    const zoomedHtml = renderToStaticMarkup(createElement(ExplorePage));
    expect(zoomedHtml).toContain('>Zoom 3×<');

    // 5. Camera open: mounts FloorPlanCameraOverlay dialog
    syncSsrVoiceState({ liveState: 'connected', cameraOpen: true, zoomFactor: 1 });
    const cameraHtml = renderToStaticMarkup(createElement(ExplorePage));
    expect(cameraHtml).toContain('data-ft-floorplan-camera="true"');
    expect(cameraHtml).toContain('>Camera<');
  });

  it('derives concise F13 header statuses, hairline colors, and silent [CONTEXT] summaries cleanly', () => {
    expect(
      resolveExploreHeaderStatus({
        liveState: 'connected',
        liveSpeaking: true,
        micPaused: false,
        isDrawing: false,
        isCapturingFloorPlan: false,
        cameraOpen: false,
        zoomFactor: 1,
      })
    ).toBe('Speaking');
    expect(
      resolveExploreHeaderStatus({
        liveState: 'connected',
        liveSpeaking: false,
        micPaused: false,
        isDrawing: true,
        isCapturingFloorPlan: false,
        cameraOpen: false,
        zoomFactor: 1,
      })
    ).toBe('Drawing');
    expect(
      resolveExploreHeaderStatus({
        liveState: 'connected',
        liveSpeaking: false,
        micPaused: false,
        isDrawing: false,
        isCapturingFloorPlan: true,
        cameraOpen: true,
        zoomFactor: 1,
      })
    ).toBe('Reading floor plan');

    expect(
      resolveVoiceHairlineClass({
        liveState: 'connected',
        liveSpeaking: true,
        micPaused: false,
        isDrawing: false,
        isCapturingFloorPlan: false,
      })
    ).toBe('bg-[#222222]');
    expect(
      resolveVoiceHairlineClass({
        liveState: 'reconnecting',
        liveSpeaking: false,
        micPaused: false,
        isDrawing: false,
        isCapturingFloorPlan: false,
      })
    ).toBe('bg-[#D9D9D9]');

    const ctxText = formatPlateContextUpdate(makePlate(), 3);
    expect(ctxText).toContain('Plant cell');
    expect(ctxText).toContain('zoom 3x');
    expect(ctxText).toContain("Cell wall (12 o'clock)");
    expect(ctxText).not.toContain('!');
  });
});
