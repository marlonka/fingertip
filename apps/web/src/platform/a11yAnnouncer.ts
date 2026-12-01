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
const pendingTimers: Record<A11yAnnouncementPriority, number | null> = { normal: null, high: null };

export function cancelPendingATAnnouncements(): void {
  if (typeof window !== 'undefined') {
    for (const key of ['normal', 'high'] as const) {
      if (pendingTimers[key] !== null) {
        window.clearTimeout(pendingTimers[key]);
        pendingTimers[key] = null;
      }
    }
  }
  if (typeof document !== 'undefined') {
    for (const id of ['ft-live-polite', 'ft-live-assertive']) {
      const el = document.getElementById(id);
      if (el) el.textContent = '';
    }
  }
}

export const clearPendingLiveRegions = cancelPendingATAnnouncements;

function getSuppression(
  priority: A11yAnnouncementPriority,
  options?: A11yAnnounceOptions
): 'mic' | 'suppressed' | null {
  const { speaking, muted, listening } = useVoiceStore.getState();
  const channel: A11yAnnouncementChannel = options?.channel ?? 'chrome';
  // Law 1: never speak into an active microphone (canvas never bypasses; chrome allows explicit opt-in).
  if (listening && (channel === 'canvas' || !options?.allowDuringListening)) return 'mic';
  // Law 2: keep OS screen readers silent on canvas events while Gradium is unmuted unless forced.
  if (channel === 'canvas') return !options?.forceFallback && !muted ? 'suppressed' : null;
  // Law 3: never talk over live Gradium narration for normal chrome chatter.
  if (speaking && priority !== 'high' && !options?.allowDuringGradiumSpeech) return 'suppressed';
  return null;
}

export function announceToAT(
  message: string,
  priority: A11yAnnouncementPriority = 'normal',
  sourceEl?: Element | null,
  options?: A11yAnnounceOptions
): void {
  if (typeof document === 'undefined') return;
  const normalized = message.trim();
  if (!normalized) return;

  const suppression = getSuppression(priority, options);
  if (suppression === 'mic') {
    cancelPendingATAnnouncements();
    return;
  }
  if (suppression === 'suppressed') return;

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

  for (const target of [sourceEl, document] as Array<AriaNotifyTarget | null | undefined>) {
    if (typeof target?.ariaNotify === 'function') {
      target.ariaNotify(normalized, { priority });
      return;
    }
  }

  if (typeof window === 'undefined') return;
  const regionId = priority === 'high' ? 'ft-live-assertive' : 'ft-live-polite';
  const region = document.getElementById(regionId);
  if (!region) return;
  if (pendingTimers[priority] !== null) window.clearTimeout(pendingTimers[priority]);
  region.textContent = '';
  pendingTimers[priority] = window.setTimeout(() => {
    pendingTimers[priority] = null;
    const deferred = getSuppression(priority, options);
    if (deferred === 'mic') {
      cancelPendingATAnnouncements();
      return;
    }
    if (deferred === 'suppressed') return;
    const el = document.getElementById(regionId);
    if (el) el.textContent = normalized;
  }, LIVE_REGION_DELAY_MS);
}
