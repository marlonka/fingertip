import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppLocale, TactilePlate } from '@fingertip/shared';

vi.mock('../platform/apiClient', () => ({
  fetchVoiceToken: vi.fn(async () => ({
    token: 'test-token',
    wsUrl: 'wss://api.gradium.ai/api/speech/asr',
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  })),
  fetchVoiceAudio: vi.fn(async () => new ArrayBuffer(0)),
  transcribeVoiceAudio: vi.fn(async () => ''),
  converseVoice: vi.fn(),
  fetchPlateBySlug: vi.fn(),
  streamExplore: vi.fn(),
  ApiProblemError: class ApiProblemError extends Error {},
}));

import { encodeBoundedPcm16ToWav, GradiumClient } from '../engine/gradiumClient';
import {
  buildPlateArrivalNarration,
  createVoiceButtonGestureState,
  reduceVoiceBarClick,
  reduceVoiceBarPointerCancel,
  reduceVoiceBarPointerDown,
  reduceVoiceBarPointerUp,
} from '../pages/ExplorePage';
import { announceToAT, clearPendingLiveRegions } from '../platform/a11yAnnouncer';
import { useVoiceStore } from '../state/voiceStore';

function resetVoiceStore(): void {
  useVoiceStore.setState({
    listening: false,
    speaking: false,
    transcript: '',
    lastSpokenText: '',
    activeWord: '',
    connectedAsr: false,
    connectedTts: false,
    muted: false,
    interactionId: null,
  });
}

function makePlate(overrides: {
  title?: string;
  titleDe?: string;
  overviewSummary?: string;
  overviewSummaryDe?: string;
}): TactilePlate {
  return {
    id: 'plate-test',
    slug: 'plate-test',
    title: overrides.title ?? 'Butterfly',
    ...(overrides.titleDe !== undefined ? { titleDe: overrides.titleDe } : {}),
    prompt: 'butterfly',
    kind: 'drawing',
    category: 'stem',
    language: 'en',
    svg: '<svg viewBox="0 0 800 800"></svg>',
    viewBox: { x: 0, y: 0, width: 800, height: 800 },
    photoUrl: null,
    livingAid: {
      mode: 'static',
      flowPaths: [],
      strings: [],
      chartLut: [],
      comparisonMarkers: [],
      regions: [],
      overviewSummary: overrides.overviewSummary ?? '',
      ...(overrides.overviewSummaryDe !== undefined
        ? { overviewSummaryDe: overrides.overviewSummaryDe }
        : {}),
    },
    citations: [],
    isPublic: true,
    isSeeded: false,
    generationMs: 1200,
    createdAt: '2026-11-28T00:00:00Z',
  };
}

describe('a11yAnnouncer anti-mic-bleed & live-region hygiene', () => {
  let politeEl: { textContent: string };
  let assertiveEl: { textContent: string };
  let ariaNotifySpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-28T12:00:00Z'));
    resetVoiceStore();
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
    resetVoiceStore();
  });

  it('suppresses AT announcements while microphone is listening unless allowDuringListening is true, without poisoning dedupe', () => {
    useVoiceStore.getState().setListening(true);

    announceToAT('Aorta.', 'normal');
    announceToAT('High priority alert.', 'high');
    expect(ariaNotifySpy).not.toHaveBeenCalled();

    announceToAT('Critical mic alert.', 'high', undefined, { allowDuringListening: true });
    expect(ariaNotifySpy).toHaveBeenCalledTimes(1);
    expect(ariaNotifySpy).toHaveBeenLastCalledWith('Critical mic alert.', { priority: 'high' });

    // Once listening stops, the previously suppressed message must announce cleanly without dedupe collision.
    useVoiceStore.getState().setListening(false);
    announceToAT('Aorta.', 'normal');
    expect(ariaNotifySpy).toHaveBeenCalledTimes(2);
    expect(ariaNotifySpy).toHaveBeenLastCalledWith('Aorta.', { priority: 'normal' });
  });

  it('cancels pending 75ms live-region fallback announcements via clearPendingLiveRegions and when listening starts mid-delay', () => {
    // Remove ariaNotify so live-region fallback path executes.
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

    // Verify 75ms delay delivers when not listening, and suppresses if listening turns on mid-delay.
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
    resetVoiceStore();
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
    resetVoiceStore();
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
    const ws = sockets[0];
    expect(ws).toBeDefined();

    ws!.emitServer({ type: 'text', text: 'Draw a detailed' });
    // High-inactivity VAD step during mid-sentence thinking pause must NOT flush or end the turn.
    ws!.emitServer({
      type: 'step',
      vad: [{ horizon_s: 2.0, inactivity_prob: 0.96 }],
    });
    ws!.emitServer({ type: 'flushed' });

    expect(ws!.sent.some((m) => m.type === 'flush')).toBe(false);
    expect(autoEndSpy).not.toHaveBeenCalled();
    expect(client.isListening()).toBe(true);

    // User resumes speaking the second half of their prompt.
    ws!.emitServer({ type: 'text', text: 'butterfly with four wings' });

    const stopPromise = client.stopHoldToAsk();
    // Simulate server flushing after explicit user stop.
    ws!.emitServer({ type: 'flushed' });
    const transcript = await stopPromise;

    expect(ws!.sent.some((m) => m.type === 'flush')).toBe(true);
    expect(ws!.sent.some((m) => m.type === 'end_of_stream')).toBe(true);
    expect(transcript).toBe('Draw a detailed butterfly with four wings');
    expect(autoEndSpy).not.toHaveBeenCalled();
    client.dispose();
  });

  it('still honors explicit autoEndOnSilence: true when a caller opts into VAD turn-ending', async () => {
    const autoEndSpy = vi.fn();
    const ctx = createFakeAudioCtx();
    const client = new GradiumClient(
      () => ctx,
      () => ctx.destination
    );
    client.setAutoTurnEndCallback(autoEndSpy);

    await client.startHoldToAsk('en', undefined, { autoEndOnSilence: true });
    const ws = sockets[0];
    expect(ws).toBeDefined();

    ws!.emitServer({ type: 'text', text: 'Show me a violin' });
    ws!.emitServer({
      type: 'step',
      vad: [{ horizon_s: 2.0, inactivity_prob: 0.91 }],
    });

    expect(ws!.sent.some((m) => m.type === 'flush')).toBe(true);
    ws!.emitServer({ type: 'flushed' });
    expect(autoEndSpy).toHaveBeenCalledTimes(1);

    const stopPromise = client.stopHoldToAsk();
    ws!.emitServer({ type: 'end_of_stream' });
    await stopPromise;
    client.dispose();
  });

  it('accumulates continuous Web Speech clauses across pauses and restarts when autoEndOnSilence is false', async () => {
    const autoEndSpy = vi.fn();
    const recognitions: MockSpeechRecognition[] = [];

    class MockSpeechRecognition {
      lang = '';
      continuous = false;
      interimResults = false;
      onresult:
        | ((ev: {
            results: ArrayLike<{
              isFinal: boolean;
              length: number;
              item: (i: number) => { transcript: string };
            }>;
          }) => void)
        | null = null;
      onerror: (() => void) | null = null;
      onend: (() => void) | null = null;
      start = vi.fn();
      stop = vi.fn();
      constructor() {
        recognitions.push(this);
      }
    }

    vi.stubGlobal('navigator', {});
    vi.stubGlobal('window', {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      SpeechRecognition: MockSpeechRecognition,
    });

    const client = new GradiumClient(
      () => null,
      () => null
    );
    client.setAutoTurnEndCallback(autoEndSpy);

    await client.startHoldToAsk('en');
    const activeRec = recognitions[0];
    expect(activeRec).toBeDefined();

    activeRec!.onresult?.({
      results: [
        {
          isFinal: true,
          length: 1,
          item: () => ({ transcript: 'Draw a suspension bridge' }),
        },
      ],
    });
    expect(autoEndSpy).not.toHaveBeenCalled();

    // Simulate browser ending continuous recognition during a mid-prompt pause.
    activeRec!.onend?.();
    expect(activeRec!.start).toHaveBeenCalledTimes(2);

    activeRec!.onresult?.({
      results: [
        {
          isFinal: true,
          length: 1,
          item: () => ({ transcript: 'with two tall towers' }),
        },
      ],
    });

    const transcript = await client.stopHoldToAsk();
    expect(transcript).toBe('Draw a suspension bridge with two tall towers');
    expect(autoEndSpy).not.toHaveBeenCalled();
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
      label: 'full 60s prompt downsamples to ~1.92 MB 16 kHz WAV (well inside 5 MB server cap)',
      durationSec: 60,
      inputRate: 48_000,
      expectedRate: 16_000,
      maxBytes: 2_000_000,
    },
  ])('encodeBoundedPcm16ToWav: $label', ({ durationSec, inputRate, expectedRate, maxBytes }) => {
    const chunkSamples = inputRate; // 1s chunks
    const chunks: Int16Array[] = [];
    for (let s = 0; s < durationSec; s += 1) {
      chunks.push(new Int16Array(chunkSamples));
    }

    const wav = encodeBoundedPcm16ToWav(chunks, inputRate);
    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
    const headerSampleRate = view.getUint32(24, true);

    expect(headerSampleRate).toBe(expectedRate);
    expect(wav.byteLength).toBeLessThanOrEqual(maxBytes);
    expect(wav.byteLength).toBeLessThan(4_400_000);
    expect(wav.byteLength).toBe(44 + durationSec * expectedRate * 2);
  });
});

describe('ExplorePage voice button Tap-vs-Hold & VoiceOver/TalkBack state machine', () => {
  it('prevents iOS VoiceOver double-tap synthetic click (detail === 0) from self-canceling Tap-to-Talk', () => {
    const state = createVoiceButtonGestureState();
    let listening = false;

    // 1st VoiceOver double-tap: synthetic pointerdown -> pointerup (<380ms) -> click (detail === 0)
    const down1 = reduceVoiceBarPointerDown(state, {
      pointerId: 1,
      pointerType: 'touch',
      button: 0,
      now: 1_000,
      listening,
    });
    expect(down1).toEqual({ kind: 'start', mode: 'hold', armTapTimeout: false });
    listening = true;
    state.captureStartedAtMs = 1_000;

    const up1 = reduceVoiceBarPointerUp(state, { pointerId: 1, now: 1_025, listening });
    expect(up1).toEqual({ kind: 'promote_tap' });
    expect(state.tapMode).toBe(true);

    // Trailing synthetic click with detail === 0 must be suppressed (previously canceled capture!).
    const click1 = reduceVoiceBarClick(state, { now: 1_030, listening });
    expect(click1).toEqual({ kind: 'noop' });
    expect(listening).toBe(true);

    // 2nd VoiceOver double-tap after speaking 12s -> stops cleanly and trailing click never re-opens mic.
    const down2 = reduceVoiceBarPointerDown(state, {
      pointerId: 2,
      pointerType: 'touch',
      button: 0,
      now: 13_000,
      listening,
    });
    expect(down2).toEqual({ kind: 'noop' });

    const up2 = reduceVoiceBarPointerUp(state, { pointerId: 2, now: 13_025, listening });
    expect(up2).toEqual({ kind: 'stop' });
    listening = false;

    const click2 = reduceVoiceBarClick(state, { now: 13_030, listening });
    expect(click2).toEqual({ kind: 'noop' });
    expect(listening).toBe(false);
  });

  it('supports Hold-to-Talk (>= 380ms) sending on release without trailing click restarting capture', () => {
    const state = createVoiceButtonGestureState();
    let listening = false;

    const down = reduceVoiceBarPointerDown(state, {
      pointerId: 7,
      pointerType: 'touch',
      button: 0,
      now: 2_000,
      listening,
    });
    expect(down).toEqual({ kind: 'start', mode: 'hold', armTapTimeout: false });
    listening = true;
    state.captureStartedAtMs = 2_000;

    const up = reduceVoiceBarPointerUp(state, { pointerId: 7, now: 4_500, listening });
    expect(up).toEqual({ kind: 'stop' });
    listening = false;

    const click = reduceVoiceBarClick(state, { now: 4_505, listening });
    expect(click).toEqual({ kind: 'noop' });
  });

  it('enforces 350ms anti-double-trigger guard on both pointer and click-only AT/keyboard activation', () => {
    const state = createVoiceButtonGestureState();
    let listening = false;

    // Pure keyboard Enter / TalkBack click-only start
    const startClick = reduceVoiceBarClick(state, { now: 1_000, listening });
    expect(startClick).toEqual({ kind: 'start', mode: 'tap', armTapTimeout: true });
    listening = true;
    state.captureStartedAtMs = 1_000;

    // Accidental rapid duplicate click at +120ms must NOT cancel listening.
    expect(reduceVoiceBarClick(state, { now: 1_120, listening })).toEqual({ kind: 'noop' });

    // Accidental rapid pointer tap at +200ms while listening must NOT cancel listening.
    expect(
      reduceVoiceBarPointerDown(state, {
        pointerId: 3,
        pointerType: 'touch',
        button: 0,
        now: 1_180,
        listening,
      })
    ).toEqual({ kind: 'noop' });
    expect(reduceVoiceBarPointerUp(state, { pointerId: 3, now: 1_220, listening })).toEqual({
      kind: 'noop',
    });

    // After >= 350ms and outside 500ms pointer dedup window, pure click stops cleanly.
    expect(reduceVoiceBarClick(state, { now: 1_750, listening })).toEqual({ kind: 'stop' });
  });

  it('promotes quick pointercancel (<380ms) to Tap-to-Talk, stops held pointercancel (>=380ms), and ignores right-click', () => {
    const state = createVoiceButtonGestureState();

    // Non-primary mouse button ignored completely.
    expect(
      reduceVoiceBarPointerDown(state, {
        pointerId: 9,
        pointerType: 'mouse',
        button: 2,
        now: 500,
        listening: false,
      })
    ).toEqual({ kind: 'noop' });

    // Quick touch interrupted by iOS gesture recognizer -> promotes to Tap-to-Talk (never orphaned).
    expect(
      reduceVoiceBarPointerDown(state, {
        pointerId: 10,
        pointerType: 'touch',
        button: 0,
        now: 1_000,
        listening: false,
      })
    ).toEqual({ kind: 'start', mode: 'hold', armTapTimeout: false });
    state.captureStartedAtMs = 1_000;

    expect(reduceVoiceBarPointerCancel(state, { pointerId: 10, now: 1_060, listening: true })).toEqual({
      kind: 'promote_tap',
    });

    // Stray click within 500ms after pointercancel is blocked; later keyboard click (>= 500ms) stops cleanly.
    expect(reduceVoiceBarClick(state, { now: 1_100, listening: true })).toEqual({ kind: 'noop' });
    expect(reduceVoiceBarClick(state, { now: 1_600, listening: true })).toEqual({ kind: 'stop' });

    // Held press (>=380ms) interrupted by OS notification -> submits spoken prompt cleanly.
    expect(
      reduceVoiceBarPointerDown(state, {
        pointerId: 11,
        pointerType: 'touch',
        button: 0,
        now: 3_000,
        listening: false,
      })
    ).toEqual({ kind: 'start', mode: 'hold', armTapTimeout: false });
    state.captureStartedAtMs = 3_000;

    expect(reduceVoiceBarPointerCancel(state, { pointerId: 11, now: 3_900, listening: true })).toEqual({
      kind: 'stop',
    });
  });
});

describe('buildPlateArrivalNarration (auto-explain newly generated illustrations)', () => {
  it.each<{
    label: string;
    locale: AppLocale;
    playedReadyCue: boolean;
    plate: TactilePlate;
    expected: string;
  }>([
    {
      label: 'speaks title + overview summary in EN after ready cue',
      locale: 'en',
      playedReadyCue: true,
      plate: makePlate({
        title: 'Butterfly',
        overviewSummary:
          "Two symmetrical upper wings spread toward 10 and 2 o'clock around a slender center body",
      }),
      expected:
        "Butterfly. Two symmetrical upper wings spread toward 10 and 2 o'clock around a slender center body.",
    },
    {
      label: 'avoids duplicating leading title when overview already starts with title',
      locale: 'en',
      playedReadyCue: true,
      plate: makePlate({
        title: 'Butterfly',
        overviewSummary: 'Butterfly. Wide upper wings frame a narrow center thorax!',
      }),
      expected: 'Butterfly. Wide upper wings frame a narrow center thorax.',
    },
    {
      label: 'does not falsely clip partial-word title match',
      locale: 'en',
      playedReadyCue: true,
      plate: makePlate({
        title: 'Heart',
        overviewSummary: 'Heartfelt contour curves downward to 6 o clock.',
      }),
      expected: 'Heart. Heartfelt contour curves downward to 6 o clock.',
    },
    {
      label: 'uses localized German titleDe and overviewSummaryDe',
      locale: 'de',
      playedReadyCue: true,
      plate: makePlate({
        title: 'Butterfly',
        titleDe: 'Schmetterling',
        overviewSummary: 'English overview',
        overviewSummaryDe: 'Zwei große Flügel links und rechts eines schmalen Körpers in der Mitte',
      }),
      expected:
        'Schmetterling. Zwei große Flügel links und rechts eines schmalen Körpers in der Mitte.',
    },
    {
      label: 'prepends plateReady intro and deduplicates overview title when local ready cue did not play',
      locale: 'en',
      playedReadyCue: false,
      plate: makePlate({
        title: 'Butterfly',
        overviewSummary: 'Butterfly: Upper wings sit at 10 and 2 o clock.',
      }),
      expected:
        'Your Butterfly is ready to feel. Slide one finger across the screen to find the outer outline. Upper wings sit at 10 and 2 o clock.',
    },
  ])('$label', ({ locale, playedReadyCue, plate, expected }) => {
    expect(buildPlateArrivalNarration(plate, 'Fallback', locale, playedReadyCue)).toBe(expected);
  });
});
