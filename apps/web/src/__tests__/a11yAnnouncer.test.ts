import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  announceToAT,
  cancelPendingATAnnouncements,
  type A11yAnnounceOptions,
  type A11yAnnouncementPriority,
} from '../platform/a11yAnnouncer';
import { useVoiceStore } from '../state/voiceStore';

function resetVoiceState(): void {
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

describe('a11yAnnouncer single-voice canvas & mic-silence guards', () => {
  let politeEl: { textContent: string };
  let assertiveEl: { textContent: string };
  let ariaNotifySpy: ReturnType<typeof vi.fn>;
  let testClockMs = Date.parse('2026-11-29T00:30:00Z');

  function stubDom(withAriaNotify: boolean): void {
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
      ...(withAriaNotify ? { ariaNotify: ariaNotifySpy } : {}),
    });
  }

  beforeEach(() => {
    vi.useFakeTimers();
    testClockMs += 1_000;
    vi.setSystemTime(testClockMs);
    resetVoiceState();
    politeEl = { textContent: '' };
    assertiveEl = { textContent: '' };
    ariaNotifySpy = vi.fn();
    stubDom(true);
  });

  afterEach(() => {
    cancelPendingATAnnouncements();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    resetVoiceState();
  });

  it.each<{
    label: string;
    speaking: boolean;
    priority: A11yAnnouncementPriority;
    options: A11yAnnounceOptions;
  }>([
    {
      label: 'normal canvas event while idle & unmuted',
      speaking: false,
      priority: 'normal',
      options: { channel: 'canvas' },
    },
    {
      label: 'high-priority frame bump while Gradium is narrating',
      speaking: true,
      priority: 'high',
      options: { channel: 'canvas' },
    },
    {
      label: 'high-priority canvas event even with allowDuringGradiumSpeech',
      speaking: true,
      priority: 'high',
      options: { channel: 'canvas', allowDuringGradiumSpeech: true },
    },
  ])(
    'silences unmuted canvas announcements ($label) without poisoning dedupe for muted fallback',
    ({ speaking, priority, options }) => {
      useVoiceStore.setState({ muted: false, speaking, listening: false });

      announceToAT('Frame edge: top.', priority, undefined, options);
      expect(ariaNotifySpy).not.toHaveBeenCalled();

      // If user immediately mutes inside the 400ms window, the same text must still announce.
      useVoiceStore.getState().setMuted(true);
      announceToAT('Frame edge: top.', priority, undefined, options);
      expect(ariaNotifySpy).toHaveBeenCalledTimes(1);
      expect(ariaNotifySpy).toHaveBeenLastCalledWith('Frame edge: top.', { priority });
    }
  );

  it.each<{
    label: string;
    muted: boolean;
    speaking: boolean;
    priority: A11yAnnouncementPriority;
    options: A11yAnnounceOptions;
  }>([
    {
      label: 'muted canvas description while idle',
      muted: true,
      speaking: false,
      priority: 'normal',
      options: { channel: 'canvas' },
    },
    {
      label: 'muted canvas description even if speaking flag is still settling',
      muted: true,
      speaking: true,
      priority: 'normal',
      options: { channel: 'canvas' },
    },
    {
      label: 'hapticsOnly forceFallback while unmuted',
      muted: false,
      speaking: false,
      priority: 'normal',
      options: { channel: 'canvas', forceFallback: true },
    },
    {
      label: 'Gradium error forceFallback while speaking flag is active',
      muted: false,
      speaking: true,
      priority: 'normal',
      options: { channel: 'canvas', forceFallback: true },
    },
    {
      label: 'high-priority forceFallback frame bump while unmuted',
      muted: false,
      speaking: false,
      priority: 'high',
      options: { channel: 'canvas', forceFallback: true },
    },
  ])('delivers canvas announcements on AT fallback ($label)', ({ muted, speaking, priority, options }) => {
    useVoiceStore.setState({ muted, speaking, listening: false });

    announceToAT('Aorta, 12 o clock.', priority, undefined, options);
    expect(ariaNotifySpy).toHaveBeenCalledTimes(1);
    expect(ariaNotifySpy).toHaveBeenLastCalledWith('Aorta, 12 o clock.', { priority });
  });

  it.each<{
    label: string;
    muted: boolean;
    priority: A11yAnnouncementPriority;
    options: A11yAnnounceOptions;
  }>([
    {
      label: 'canvas forceFallback while unmuted',
      muted: false,
      priority: 'high',
      options: { channel: 'canvas', forceFallback: true },
    },
    {
      label: 'canvas while muted even if allowDuringListening is passed',
      muted: true,
      priority: 'high',
      options: { channel: 'canvas', forceFallback: true, allowDuringListening: true },
    },
    {
      label: 'chrome route change with allowDuringGradiumSpeech',
      muted: false,
      priority: 'normal',
      options: { channel: 'chrome', allowDuringGradiumSpeech: true },
    },
    {
      label: 'chrome high-priority alert',
      muted: false,
      priority: 'high',
      options: { channel: 'chrome' },
    },
  ])('suppresses AT announcements while microphone is listening ($label)', ({ muted, priority, options }) => {
    useVoiceStore.setState({ listening: true, muted, speaking: false });

    announceToAT('Should never bleed into mic.', priority, undefined, options);
    expect(ariaNotifySpy).not.toHaveBeenCalled();
  });

  it('actively cancels queued live-region timers when listening triggers suppression or user unmutes mid-delay', () => {
    stubDom(false);

    // 1. Queue polite & assertive chrome live-region timers while idle, then call announceToAT while listening.
    announceToAT('Explore · Fingertip', 'normal', undefined, { channel: 'chrome' });
    announceToAT('Queued alert.', 'high', undefined, { channel: 'chrome' });
    vi.advanceTimersByTime(20);
    expect(politeEl.textContent).toBe('');
    expect(assertiveEl.textContent).toBe('');

    useVoiceStore.getState().setListening(true);
    announceToAT('Frame edge: left.', 'high', undefined, { channel: 'canvas', forceFallback: true });

    // Even if listening turns off BEFORE the original 75ms timers would fire, both cancelled timers stay dead.
    vi.advanceTimersByTime(20);
    useVoiceStore.getState().setListening(false);
    vi.advanceTimersByTime(60);
    expect(politeEl.textContent).toBe('');
    expect(assertiveEl.textContent).toBe('');

    // 2. Queue a muted canvas announcement, then unmute before 75ms -> live region stays silent.
    vi.advanceTimersByTime(500);
    useVoiceStore.getState().setMuted(true);
    announceToAT('Left ventricle.', 'normal', undefined, { channel: 'canvas' });
    vi.advanceTimersByTime(30);
    useVoiceStore.getState().setMuted(false);
    vi.advanceTimersByTime(60);
    expect(politeEl.textContent).toBe('');

    // 3. Queue a normal chrome announcement, then Gradium starts speaking mid-delay -> suppressed.
    vi.advanceTimersByTime(500);
    announceToAT('Menu closed.', 'normal', undefined, { channel: 'chrome' });
    vi.advanceTimersByTime(30);
    useVoiceStore.getState().setSpeaking(true);
    vi.advanceTimersByTime(60);
    expect(politeEl.textContent).toBe('');
  });

  it('keeps chrome channel announcements working when idle and respects anti-double-speak during Gradium speech', () => {
    // Idle: omitted channel defaults to 'chrome' and announces cleanly even while unmuted.
    announceToAT('Menu opened.');
    expect(ariaNotifySpy).toHaveBeenCalledTimes(1);
    expect(ariaNotifySpy).toHaveBeenLastCalledWith('Menu opened.', { priority: 'normal' });

    // Explicit 'chrome' announces and deduplicates within the 400ms window.
    announceToAT('Explore · Fingertip', 'normal', undefined, { channel: 'chrome' });
    expect(ariaNotifySpy).toHaveBeenCalledTimes(2);
    expect(ariaNotifySpy).toHaveBeenLastCalledWith('Explore · Fingertip', { priority: 'normal' });

    vi.advanceTimersByTime(200);
    announceToAT('Explore · Fingertip', 'normal', undefined, { channel: 'chrome' });
    expect(ariaNotifySpy).toHaveBeenCalledTimes(2);

    // Speaking: normal chrome chatter is suppressed unless high priority or allowDuringGradiumSpeech.
    vi.advanceTimersByTime(300);
    useVoiceStore.getState().setSpeaking(true);

    announceToAT('Background status.', 'normal', undefined, { channel: 'chrome' });
    expect(ariaNotifySpy).toHaveBeenCalledTimes(2);

    announceToAT('Lens · Fingertip', 'normal', undefined, {
      channel: 'chrome',
      allowDuringGradiumSpeech: true,
    });
    expect(ariaNotifySpy).toHaveBeenCalledTimes(3);
    expect(ariaNotifySpy).toHaveBeenLastCalledWith('Lens · Fingertip', { priority: 'normal' });

    announceToAT('Connection lost.', 'high', undefined, { channel: 'chrome' });
    expect(ariaNotifySpy).toHaveBeenCalledTimes(4);
    expect(ariaNotifySpy).toHaveBeenLastCalledWith('Connection lost.', { priority: 'high' });
  });
});
