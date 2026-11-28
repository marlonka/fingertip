import { useVoiceStore } from '../state/voiceStore';

export type A11yAnnouncementPriority = 'normal' | 'high';

export interface A11yAnnounceOptions {
  readonly allowDuringGradiumSpeech?: boolean;
}

interface AriaNotifyTarget {
  ariaNotify?: (message: string, options?: { readonly priority: A11yAnnouncementPriority }) => void;
}

const DEDUPE_WINDOW_MS = 400;
const LIVE_REGION_DELAY_MS = 40;

let lastMessage = '';
let lastPriority: A11yAnnouncementPriority = 'normal';
let lastTimestamp = 0;
let pendingPoliteTimer: number | null = null;
let pendingAssertiveTimer: number | null = null;

function scheduleLiveRegionFallback(message: string, priority: A11yAnnouncementPriority): void {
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

  // Anti-double-speak law: never talk over live Gradium narration for normal announcements.
  if (
    useVoiceStore.getState().speaking &&
    priority !== 'high' &&
    !options?.allowDuringGradiumSpeech
  ) {
    return;
  }

  // Suppress duplicate consecutive announcements inside the 400ms anti-spam window.
  const now = Date.now();
  if (
    normalized === lastMessage &&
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
  scheduleLiveRegionFallback(normalized, priority);
}
