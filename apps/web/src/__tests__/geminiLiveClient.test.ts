import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GEMINI_LIVE_CONSTANTS, type LiveTokenResponse } from '@fingertip/shared';
import {
  GeminiLiveClient,
  type GeminiLiveState,
  type GeminiLiveToolCall,
  type GeminiLiveToolResult,
} from '../engine/geminiLiveClient';

interface MockAudioSource {
  buffer: AudioBuffer | null;
  startedAt: number | null;
  onended: (() => void) | null;
  connect: ReturnType<typeof vi.fn>;
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
}

interface MockAudioContextHarness {
  readonly ctx: AudioContext;
  readonly sources: MockAudioSource[];
  readonly createdBuffers: Array<{ length: number; sampleRate: number; data: Float32Array }>;
  readonly closeSpy: ReturnType<typeof vi.fn>;
  readonly addModuleSpy: ReturnType<typeof vi.fn>;
  currentTime: number;
}

class FakeWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  readonly url: string;
  readyState = FakeWebSocket.CONNECTING;
  readonly sentRaw: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  onclose: ((ev: unknown) => void) | null = null;
  readonly closeSpy = vi.fn();

  constructor(url: string) {
    this.url = url;
  }

  get sent(): Array<Record<string, unknown>> {
    return this.sentRaw.map((raw) => JSON.parse(raw) as Record<string, unknown>);
  }

  open(): void {
    this.readyState = FakeWebSocket.OPEN;
    this.onopen?.();
  }

  send(data: string): void {
    this.sentRaw.push(data);
  }

  close(code?: number, reason?: string): void {
    this.closeSpy(code, reason);
    this.readyState = FakeWebSocket.CLOSED;
  }

  emitServer(payload: Record<string, unknown> | ArrayBuffer | Blob): void {
    if (payload instanceof ArrayBuffer || (typeof Blob !== 'undefined' && payload instanceof Blob)) {
      this.onmessage?.({ data: payload });
      return;
    }
    this.onmessage?.({ data: JSON.stringify(payload) });
  }

  emitUnexpectedClose(): void {
    this.readyState = FakeWebSocket.CLOSED;
    this.onclose?.({ code: 1006 });
  }
}

class FakeAudioWorkletNode {
  static instances: FakeAudioWorkletNode[] = [];
  readonly port = {
    onmessage: null as ((ev: { data: { pcm16?: ArrayBuffer | Int16Array } }) => void) | null,
    postMessage: vi.fn(),
  };
  readonly disconnect = vi.fn();

  constructor() {
    FakeAudioWorkletNode.instances.push(this);
  }

  emitPcm16(samples: Int16Array): void {
    const copy = new Int16Array(samples);
    this.port.onmessage?.({ data: { pcm16: copy.buffer } });
  }
}

function createMockAudioContext(): MockAudioContextHarness {
  const sources: MockAudioSource[] = [];
  const createdBuffers: Array<{ length: number; sampleRate: number; data: Float32Array }> = [];
  const closeSpy = vi.fn(async () => undefined);
  const addModuleSpy = vi.fn(async () => undefined);
  let state: AudioContextState = 'running';

  let currentTime = 1.0;

  const ctx = {
    get state() {
      return state;
    },
    get currentTime() {
      return currentTime;
    },
    sampleRate: 48_000,
    destination: {} as AudioDestinationNode,
    audioWorklet: { addModule: addModuleSpy },
    createMediaStreamSource: vi.fn(() => ({ connect: vi.fn(), disconnect: vi.fn() })),
    resume: vi.fn(async () => {
      state = 'running';
    }),
    close: vi.fn(async () => {
      state = 'closed';
      await closeSpy();
    }),
    createBuffer: vi.fn((_channels: number, length: number, sampleRate: number) => {
      const store = new Float32Array(length);
      const entry = { length, sampleRate, data: store };
      createdBuffers.push(entry);
      return {
        length,
        sampleRate,
        duration: length / sampleRate,
        copyToChannel: (src: Float32Array) => {
          store.set(src);
        },
        getChannelData: () => store,
      } as unknown as AudioBuffer;
    }),
    createBufferSource: vi.fn(() => {
      const src: MockAudioSource = {
        buffer: null,
        startedAt: null,
        onended: null,
        connect: vi.fn(),
        start: vi.fn((when = 0) => {
          src.startedAt = when;
        }),
        stop: vi.fn(),
        disconnect: vi.fn(),
      };
      sources.push(src);
      return src as unknown as AudioBufferSourceNode;
    }),
  } as unknown as AudioContext;

  return {
    ctx,
    sources,
    createdBuffers,
    closeSpy,
    addModuleSpy,
    get currentTime() {
      return currentTime;
    },
    set currentTime(val: number) {
      currentTime = val;
    },
  };
}

function makeTokenResponse(token = 'ephemeral-tok-1'): LiveTokenResponse {
  return {
    token,
    wsUrl: GEMINI_LIVE_CONSTANTS.WS_CONSTRAINED_URL,
    model: GEMINI_LIVE_CONSTANTS.MODEL,
    expiresAt: '2026-11-29T02:30:00Z',
    newSessionExpiresAt: '2026-11-29T02:02:00Z',
    voiceName: GEMINI_LIVE_CONSTANTS.DEFAULT_VOICE_NAME,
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

describe('GeminiLiveClient protocol, Anti-Gradium mic gate, barge-in, tools & resumption', () => {
  let sockets: FakeWebSocket[];
  let trackStopSpy: ReturnType<typeof vi.fn>;
  let audioHarnesses: MockAudioContextHarness[];
  let client: GeminiLiveClient | null;

  beforeEach(() => {
    vi.useFakeTimers();
    sockets = [];
    audioHarnesses = [];
    FakeAudioWorkletNode.instances = [];
    trackStopSpy = vi.fn();
    client = null;

    vi.stubGlobal('AudioWorkletNode', FakeAudioWorkletNode);
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: vi.fn(async () => ({
          getTracks: () => [{ stop: trackStopSpy }],
        })),
      },
    });
  });

  afterEach(() => {
    client?.disconnect();
    client = null;
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  function createAudioContextFactory(): () => AudioContext {
    return () => {
      const h = createMockAudioContext();
      audioHarnesses.push(h);
      return h.ctx;
    };
  }

  it('completes constrained WS setup handshake with models/gemini-3.8-live and gates mic PCM until setupComplete', async () => {
    const states: GeminiLiveState[] = [];
    const tokenFetcher = vi.fn(async () => makeTokenResponse('tok/with+special'));

    client = new GeminiLiveClient({
      tokenFetcher,
      webSocketFactory: (url) => {
        const ws = new FakeWebSocket(url);
        sockets.push(ws);
        return ws as unknown as WebSocket;
      },
      audioContextFactory: createAudioContextFactory(),
      onStateChange: (s) => states.push(s),
    });

    const connectPromise = client.connect();
    await flushMicrotasks();

    expect(tokenFetcher).toHaveBeenCalledTimes(1);
    expect(sockets).toHaveLength(1);
    const ws = sockets[0]!;
    expect(ws.url).toBe(
      `${GEMINI_LIVE_CONSTANTS.WS_CONSTRAINED_URL}?access_token=${encodeURIComponent('tok/with+special')}`
    );

    ws.open();
    expect(ws.sent).toEqual([{ setup: { model: 'models/gemini-3.8-live' } }]);
    expect(client.getState()).toBe('connecting');
    expect(client.isConnected()).toBe(false);
    // Mic worklet must NOT start streaming before setupComplete
    expect(FakeAudioWorkletNode.instances).toHaveLength(0);

    ws.emitServer({ setupComplete: {} });
    await connectPromise;
    await flushMicrotasks();

    expect(client.getState()).toBe('connected');
    expect(client.isConnected()).toBe(true);
    expect(states).toEqual(['connecting', 'connected']);
    expect(FakeAudioWorkletNode.instances).toHaveLength(1);

    // Emit 16 kHz PCM chunk from static worklet -> forwarded as realtimeInput.audio
    const worklet = FakeAudioWorkletNode.instances[0]!;
    worklet.emitPcm16(new Int16Array([100, -100, 32767, -32768]));

    const audioMsgs = ws.sent.filter((m) => 'realtimeInput' in m);
    expect(audioMsgs).toHaveLength(1);
    expect(audioMsgs[0]).toEqual({
      realtimeInput: {
        audio: {
          data: encodeInt16Base64([100, -100, 32767, -32768]),
          mimeType: 'audio/pcm;rate=16000',
        },
      },
    });
  });

  it('enforces the Anti-Gradium-Trick mic gate with audioStreamEnd and a 260 ms acoustic echo hangover', async () => {
    client = new GeminiLiveClient({
      tokenFetcher: async () => makeTokenResponse(),
      webSocketFactory: (url) => {
        const ws = new FakeWebSocket(url);
        sockets.push(ws);
        return ws as unknown as WebSocket;
      },
      audioContextFactory: createAudioContextFactory(),
    });

    const connectPromise = client.connect();
    await flushMicrotasks();
    const ws = sockets[0]!;
    ws.open();
    ws.emitServer({ setupComplete: {} });
    await connectPromise;
    await flushMicrotasks();

    const worklet = FakeAudioWorkletNode.instances[0]!;
    worklet.port.postMessage.mockClear();

    // 1. Gradium starts speaking a touched room name -> immediate worklet mute + audioStreamEnd + drop PCM
    client.setExternalSpeechActive(true);
    expect(worklet.port.postMessage).toHaveBeenLastCalledWith({ type: 'gate', muted: true });
    expect(ws.sent.at(-1)).toEqual({ realtimeInput: { audioStreamEnd: true } });

    const countBeforeBlockedPcm = ws.sent.length;
    worklet.emitPcm16(new Int16Array([500, 600]));
    expect(ws.sent).toHaveLength(countBeforeBlockedPcm);

    // 2. Gradium finishes -> 260 ms echo hangover keeps mic muted at 259 ms
    client.setExternalSpeechActive(false);
    vi.advanceTimersByTime(259);
    worklet.emitPcm16(new Int16Array([700, 800]));
    expect(ws.sent).toHaveLength(countBeforeBlockedPcm);
    expect(worklet.port.postMessage).not.toHaveBeenCalledWith({ type: 'gate', muted: false });

    // 3. Re-triggering Gradium mid-hangover cancels pending unmute
    client.setExternalSpeechActive(true);
    vi.advanceTimersByTime(260);
    worklet.emitPcm16(new Int16Array([900, 1000]));
    expect(ws.sent.filter((m) => Boolean((m.realtimeInput as Record<string, unknown> | undefined)?.audio))).toHaveLength(0);

    // 4. Final release -> unmutes cleanly at exactly 260 ms and resumes PCM forwarding
    client.setExternalSpeechActive(false);
    vi.advanceTimersByTime(259);
    expect(worklet.port.postMessage).not.toHaveBeenCalledWith({ type: 'gate', muted: false });
    vi.advanceTimersByTime(1);
    expect(worklet.port.postMessage).toHaveBeenLastCalledWith({ type: 'gate', muted: false });

    worklet.emitPcm16(new Int16Array([123, -456]));
    const forwarded = ws.sent.filter((m) =>
      Boolean((m.realtimeInput as Record<string, unknown> | undefined)?.audio)
    );
    expect(forwarded).toHaveLength(1);
    expect(forwarded[0]).toEqual({
      realtimeInput: {
        audio: {
          data: encodeInt16Base64([123, -456]),
          mimeType: 'audio/pcm;rate=16000',
        },
      },
    });
  });

  it('schedules all 24 kHz modelTurn parts gaplessly, emits transcripts, and stops all sources immediately on interrupted: true', async () => {
    const speakingHistory: boolean[] = [];
    const userTranscripts: string[] = [];
    const modelTranscripts: string[] = [];

    client = new GeminiLiveClient({
      tokenFetcher: async () => makeTokenResponse(),
      webSocketFactory: (url) => {
        const ws = new FakeWebSocket(url);
        sockets.push(ws);
        return ws as unknown as WebSocket;
      },
      audioContextFactory: createAudioContextFactory(),
      onModelSpeakingChange: (s) => speakingHistory.push(s),
      onUserTranscript: (t) => userTranscripts.push(t),
      onModelTranscript: (t) => modelTranscripts.push(t),
    });

    const connectPromise = client.connect();
    await flushMicrotasks();
    const ws = sockets[0]!;
    ws.open();
    ws.emitServer({ setupComplete: {} });
    await connectPromise;
    await flushMicrotasks();

    // Deliver serverContent as binary ArrayBuffer with a non-audio parts[0] and TWO 24 kHz audio parts
    const chunk1 = new Array<number>(480).fill(16384); // 20 ms at 24 kHz
    const chunk2 = new Array<number>(960).fill(-16384); // 40 ms at 24 kHz
    const binaryPayload = new TextEncoder().encode(
      JSON.stringify({
        serverContent: {
          inputTranscription: { text: 'Zoom in on Room 204' },
          outputTranscription: { text: 'Zooming to Room 204.' },
          modelTurn: {
            parts: [
              { text: 'Zooming to Room 204.' },
              { inlineData: { mimeType: 'audio/pcm;rate=24000', data: encodeInt16Base64(chunk1) } },
              { inlineData: { mimeType: 'audio/pcm;rate=24000', data: encodeInt16Base64(chunk2) } },
            ],
          },
        },
      })
    );
    ws.emitServer(binaryPayload.buffer.slice(binaryPayload.byteOffset, binaryPayload.byteOffset + binaryPayload.byteLength));
    await flushMicrotasks();

    // Output AudioContext is the second created context (first is mic input context)
    const outputHarness = audioHarnesses.at(-1)!;
    expect(outputHarness.createdBuffers).toHaveLength(2);
    expect(outputHarness.createdBuffers[0]!.sampleRate).toBe(24_000);
    expect(outputHarness.createdBuffers[0]!.length).toBe(480);
    expect(outputHarness.createdBuffers[1]!.length).toBe(960);

    // Gapless scheduling: second chunk starts immediately after first chunk ends
    expect(outputHarness.sources).toHaveLength(2);
    const s0 = outputHarness.sources[0]!;
    const s1 = outputHarness.sources[1]!;
    expect(s0.startedAt).toBeCloseTo(1.015, 5);
    expect(s1.startedAt).toBeCloseTo(1.015 + 480 / 24_000, 5);
    expect(speakingHistory).toEqual([true]);
    expect(userTranscripts).toEqual(['Zoom in on Room 204']);
    expect(modelTranscripts).toEqual(['Zooming to Room 204.']);

    // Instant barge-in via interrupted: true (delivered via Blob frame)
    const interruptBlob = new Blob([JSON.stringify({ serverContent: { interrupted: true } })]);
    ws.emitServer(interruptBlob);
    await flushMicrotasks();

    expect(s0.stop).toHaveBeenCalledTimes(1);
    expect(s0.disconnect).toHaveBeenCalledTimes(1);
    expect(s1.stop).toHaveBeenCalledTimes(1);
    expect(s1.disconnect).toHaveBeenCalledTimes(1);
    expect(speakingHistory).toEqual([true, false]);
  });

  it('handles async NON_BLOCKING toolCall with scheduling, suppresses cancelled toolCallCancellation IDs, and injects silent context', async () => {
    const resolvers = new Map<string, (res: GeminiLiveToolResult) => void>();
    const receivedCalls: GeminiLiveToolCall[] = [];

    client = new GeminiLiveClient({
      tokenFetcher: async () => makeTokenResponse(),
      webSocketFactory: (url) => {
        const ws = new FakeWebSocket(url);
        sockets.push(ws);
        return ws as unknown as WebSocket;
      },
      audioContextFactory: createAudioContextFactory(),
      onToolCall: (call) => {
        receivedCalls.push(call);
        return new Promise<GeminiLiveToolResult>((resolve) => {
          resolvers.set(call.id, resolve);
        });
      },
    });

    const connectPromise = client.connect();
    await flushMicrotasks();
    const ws = sockets[0]!;
    ws.open();
    ws.emitServer({ setupComplete: {} });
    await connectPromise;
    await flushMicrotasks();

    // Silent context injection (turnComplete: false)
    client.sendContextUpdate('Active region: Emergency Exit North');
    expect(ws.sent.at(-1)).toEqual({
      clientContent: {
        turns: [
          {
            role: 'user',
            parts: [{ text: '[CONTEXT] Active region: Emergency Exit North' }],
          },
        ],
        turnComplete: false,
      },
    });

    // Two concurrent async tool calls; cancel one before either resolves
    ws.emitServer({
      toolCall: {
        functionCalls: [
          { id: 'call-zoom', name: 'zoom_in', args: { regionName: 'Exit North' } },
          { id: 'call-draw', name: 'draw_illustration', args: { subject: 'compass' } },
        ],
      },
    });
    await flushMicrotasks();
    expect(receivedCalls.map((c) => c.id)).toEqual(['call-zoom', 'call-draw']);

    ws.emitServer({ toolCallCancellation: { ids: ['call-draw'] } });
    await flushMicrotasks();

    resolvers.get('call-draw')!({ result: { status: 'started' }, scheduling: 'WHEN_IDLE' });
    resolvers.get('call-zoom')!({
      result: { zoom: 3, focusedRegionLabel: 'Exit North' },
      scheduling: 'SILENT',
    });
    await flushMicrotasks();

    const toolResponses = ws.sent.filter((m) => 'toolResponse' in m);
    expect(toolResponses).toEqual([
      {
        toolResponse: {
          functionResponses: [
            {
              id: 'call-zoom',
              name: 'zoom_in',
              response: { zoom: 3, focusedRegionLabel: 'Exit North' },
              scheduling: 'SILENT',
            },
          ],
        },
      },
    ]);
  });

  it('persists sessionResumptionUpdate handle across goAway reconnect and tears down all resources cleanly on disconnect', async () => {
    let tokenCounter = 0;
    const tokenFetcher = vi.fn(async () => {
      tokenCounter += 1;
      return makeTokenResponse(`tok-${String(tokenCounter)}`);
    });

    client = new GeminiLiveClient({
      tokenFetcher,
      webSocketFactory: (url) => {
        const ws = new FakeWebSocket(url);
        sockets.push(ws);
        return ws as unknown as WebSocket;
      },
      audioContextFactory: createAudioContextFactory(),
    });

    const connectPromise = client.connect();
    await flushMicrotasks();
    const ws1 = sockets[0]!;
    ws1.open();
    ws1.emitServer({ setupComplete: {} });
    await connectPromise;
    await flushMicrotasks();

    // Save handle when resumable === true; ignore non-resumable updates
    ws1.emitServer({
      sessionResumptionUpdate: { newHandle: 'resume-handle-42', resumable: true },
    });
    ws1.emitServer({
      sessionResumptionUpdate: { newHandle: 'non-resumable-ignore', resumable: false },
    });
    await flushMicrotasks();
    expect(client.getResumptionHandle()).toBe('resume-handle-42');

    // Server sends goAway -> triggers reconnect with fresh token + saved handle
    ws1.emitServer({ goAway: { timeLeft: '10s' } });
    await flushMicrotasks();
    expect(client.getState()).toBe('reconnecting');

    vi.advanceTimersByTime(60);
    await flushMicrotasks();

    expect(tokenFetcher).toHaveBeenCalledTimes(2);
    expect(sockets).toHaveLength(2);
    const ws2 = sockets[1]!;
    expect(ws2.url).toContain('access_token=tok-2');

    ws2.open();
    expect(ws2.sent[0]).toEqual({
      setup: {
        model: 'models/gemini-3.8-live',
        sessionResumption: { handle: 'resume-handle-42' },
      },
    });

    ws2.emitServer({ setupComplete: {} });
    await flushMicrotasks();
    expect(client.isConnected()).toBe(true);

    // Clean teardown stops tracks, disconnects worklet, closes AudioContexts, closes WS, and never reconnects
    client.disconnect();
    expect(client.getState()).toBe('idle');
    expect(client.isConnected()).toBe(false);
    expect(trackStopSpy).toHaveBeenCalledTimes(1);
    expect(FakeAudioWorkletNode.instances[0]!.disconnect).toHaveBeenCalledTimes(1);
    expect(ws2.closeSpy).toHaveBeenCalledTimes(1);
    for (const h of audioHarnesses) {
      expect(h.closeSpy).toHaveBeenCalledTimes(1);
    }

    vi.advanceTimersByTime(30_000);
    await flushMicrotasks();
    expect(sockets).toHaveLength(2);
  });
});
