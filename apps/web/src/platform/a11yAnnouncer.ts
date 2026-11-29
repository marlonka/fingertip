import { useVoiceStore } from '../state/voiceStore';

export type A11yAnnouncementPriority = 'normal' | 'high';
export type A11yAnnouncementChannel = 'canvas' | 'chrome';

export interface A11yAnnounceOptions {
  readonly allowDuringGradiumSpeech?: boolean;
  readonly allowDuringListening?: boolean;
  readonly channel?: A11yAnnouncementChannel;
  readonly forceFallback?: boolean;
}

interface AriaNotifyTarget {
  ariaNotify?: (message: string, options?: { readonly priority: A11yAnnouncementPriority }) => void;
}

const DEDUPE_WINDOW_MS = 400;
const LIVE_REGION_DELAY_MS = 75;

let lastMessage = '';
let lastPriority: A11yAnnouncementPriority = 'normal';
let lastTimestamp = 0;
let pendingPoliteTimer: number | null = null;
let pendingAssertiveTimer: number | null = null;

/**
 * Cancels any pending live-region fallback announcements and empties the live regions
 * so VoiceOver / TalkBack never speak stale queued status text into an open microphone.
 */
export function cancelPendingATAnnouncements(): void {
  if (typeof window !== 'undefined') {
    if (pendingPoliteTimer !== null) {
      window.clearTimeout(pendingPoliteTimer);
      pendingPoliteTimer = null;
    }
    if (pendingAssertiveTimer !== null) {
      window.clearTimeout(pendingAssertiveTimer);
      pendingAssertiveTimer = null;
    }
  }
  if (typeof document !== 'undefined') {
    const polite = document.getElementById('ft-live-polite');
    if (polite) {
      polite.textContent = '';
    }
    const assertive = document.getElementById('ft-live-assertive');
    if (assertive) {
      assertive.textContent = '';
    }
  }
}

/**
 * Backward-compatible alias for cancelling queued `#ft-live-polite` / `#ft-live-assertive` timers.
 */
export function clearPendingLiveRegions(): void {
  cancelPendingATAnnouncements();
}

function getAnnouncementSuppression(
  priority: A11yAnnouncementPriority,
  options?: A11yAnnounceOptions
): 'mic' | 'suppressed' | null {
  const { speaking, muted, listening } = useVoiceStore.getState();
  const channel: A11yAnnouncementChannel = options?.channel ?? 'chrome';

  // Law 1 (Mic-silence): never speak into an active microphone (even for high priority,
  // forceFallback, or allowDuringGradiumSpeech). Canvas events never bypass mic-silence;
  // chrome preserves explicit allowDuringListening opt-in for critical mic alerts.
  if (listening && (channel === 'canvas' || !options?.allowDuringListening)) {
    return 'mic';
  }

  // Law 2 (Canvas single-voice): while Fingertip's Gradium voice is unmuted, OS screen
  // readers stay silent on canvas events (including high-priority frame bumps) unless
  // forceFallback is explicitly set (e.g. hapticsOnly or Gradium fallback).
  if (channel === 'canvas') {
    return !options?.forceFallback && !muted ? 'suppressed' : null;
  }

  // Law 3 (Chrome anti-double-speak): never talk over live Gradium narration for normal chrome chatter.
  if (speaking && priority !== 'high' && !options?.allowDuringGradiumSpeech) {
    return 'suppressed';
  }

  return null;
}

function scheduleLiveRegionFallback(
  message: string,
  priority: A11yAnnouncementPriority,
  options?: A11yAnnounceOptions
): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return;
  }

  const isHigh = priority === 'high';
  const regionId = isHigh ? 'ft-live-assertive' : 'ft-live-polite';
  const region = document.getElementById(regionId);
  if (!region) {
    return;
  }

  if (isHigh && pendingAssertiveTimer !== null) {
    window.clearTimeout(pendingAssertiveTimer);
    pendingAssertiveTimer = null;
  } else if (!isHigh && pendingPoliteTimer !== null) {
    window.clearTimeout(pendingPoliteTimer);
    pendingPoliteTimer = null;
  }

  region.textContent = '';
  const timerId = window.setTimeout(() => {
    if (isHigh) {
      pendingAssertiveTimer = null;
    } else {
      pendingPoliteTimer = null;
    }
    const suppression = getAnnouncementSuppression(priority, options);
    if (suppression === 'mic') {
      cancelPendingATAnnouncements();
      return;
    }
    if (suppression === 'suppressed') {
      return;
    }
    const targetRegion = document.getElementById(regionId);
    if (targetRegion) {
      targetRegion.textContent = message;
    }
  }, LIVE_REGION_DELAY_MS);

  if (isHigh) {
    pendingAssertiveTimer = timerId;
  } else {
    pendingPoliteTimer = timerId;
  }
}

/**
 * Announces discrete UI state transitions to assistive technologies via
 * Baseline Sept 2026 `Element.ariaNotify()` / `Document.ariaNotify()` (W3C ARIA27),
 * falling back exclusively to centralized `#ft-live-polite` / `#ft-live-assertive`
 * regions only when `ariaNotify` is unavailable.
 */
export function announceToAT(
  message: string,
  priority: A11yAnnouncementPriority = 'normal',
  sourceEl?: Element | null,
  options?: A11yAnnounceOptions
): void {
  if (typeof document === 'undefined') {
    return;
  }

  const normalized = message.trim();
  if (!normalized) {
    return;
  }

  const suppression = getAnnouncementSuppression(priority, options);
  if (suppression === 'mic') {
    cancelPendingATAnnouncements();
    return;
  }
  if (suppression === 'suppressed') {
    return;
  }

  // Suppress duplicate consecutive announcements inside the 400ms anti-spam window.
  const now = Date.now();
  if (
    normalized === lastMessage &&
    now >= lastTimestamp &&
    now - lastTimestamp < DEDUPE_WINDOW_MS &&
    (priority === lastPriority || lastPriority === 'high')
  ) {
    return;
  }
  lastMessage = normalized;
  lastPriority = priority;
  lastTimestamp = now;

  // Prefer native ariaNotify on sourceEl (inherits nearest lang="en" / lang="de" voice).
  const preferredTarget = (sourceEl ?? document) as AriaNotifyTarget;
  if (typeof preferredTarget.ariaNotify === 'function') {
    preferredTarget.ariaNotify(normalized, { priority });
    return;
  }

  if (sourceEl) {
    const docTarget = document as unknown as AriaNotifyTarget;
    if (typeof docTarget.ariaNotify === 'function') {
      docTarget.ariaNotify(normalized, { priority });
      return;
    }
  }

  // Progressive fallback strictly when ariaNotify is unsupported (never fire both).
  scheduleLiveRegionFallback(normalized, priority, options);
}
