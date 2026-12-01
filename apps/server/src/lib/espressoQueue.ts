import { ESPRESSO_LIMITS } from '@fingertip/shared';
import { serviceUnavailableError } from './errors.js';

export interface EspressoQueueOptions {
  readonly minSpacingMs?: number;
  readonly maxConcurrency?: number;
  readonly maxDepth?: number;
  readonly now?: () => number;
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

function abortError(signal?: AbortSignal): Error {
  if (signal?.reason instanceof Error) return signal.reason;
  const err = new Error('Queued Espresso request aborted.');
  err.name = 'AbortError';
  return err;
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(abortError(signal));
  return new Promise((resolve, reject) => {
    const onAbort = (): void => { clearTimeout(timer); reject(abortError(signal)); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export class EspressoQueue {
  private readonly minSpacingMs: number;
  private readonly maxConcurrency: number;
  private readonly maxDepth: number;
  private readonly now: () => number;
  private readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  private pacingTail: Promise<void> = Promise.resolve();
  private readonly slotWaiters: Array<() => void> = [];
  private activeSlots = 0;
  private pendingCount = 0;
  private lastDispatchAtMs = 0;
  private backoffUntilMs = 0;

  constructor(options: EspressoQueueOptions = {}) {
    this.minSpacingMs = Math.max(0, options.minSpacingMs ?? ESPRESSO_LIMITS.MIN_QUEUE_SPACING_MS);
    this.maxConcurrency = Math.max(1, options.maxConcurrency ?? 4);
    this.maxDepth = Math.max(1, options.maxDepth ?? 24);
    this.now = options.now ?? (() => Date.now());
    this.sleep = options.sleep ?? defaultSleep;
  }

  get depth(): number { return this.pendingCount; }

  backoffUntil(retryAfterSeconds: number): void {
    const target = this.now() + Math.max(1, Math.min(300, Math.ceil(retryAfterSeconds))) * 1000;
    if (target > this.backoffUntilMs) this.backoffUntilMs = target;
  }

  private acquireSlot(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return Promise.reject(abortError(signal));
    if (this.activeSlots < this.maxConcurrency) {
      this.activeSlots += 1;
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      const wake = (): void => { signal?.removeEventListener('abort', onAbort); resolve(); };
      const onAbort = (): void => {
        const idx = this.slotWaiters.indexOf(wake);
        if (idx >= 0) this.slotWaiters.splice(idx, 1);
        reject(abortError(signal));
      };
      this.slotWaiters.push(wake);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  private acquireDispatchTicket(signal?: AbortSignal): Promise<void> {
    const ticket = this.pacingTail.then(async () => {
      for (;;) {
        if (signal?.aborted) throw abortError(signal);
        const nowMs = this.now();
        const waitMs = Math.max(this.lastDispatchAtMs > 0 ? this.lastDispatchAtMs + this.minSpacingMs : nowMs, this.backoffUntilMs) - nowMs;
        if (waitMs <= 0) break;
        await this.sleep(waitMs, signal);
      }
      this.lastDispatchAtMs = this.now();
    });
    this.pacingTail = ticket.then(() => undefined, () => undefined);
    return ticket;
  }

  enqueue<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) return Promise.reject(abortError(signal));
    if (this.pendingCount >= this.maxDepth) {
      return Promise.reject(serviceUnavailableError('Vector generation queue is temporarily full. Please try again shortly.', 'espresso_queue_full'));
    }
    this.pendingCount += 1;
    return (async (): Promise<T> => {
      let slotAcquired = false;
      try {
        await this.acquireSlot(signal);
        slotAcquired = true;
        await this.acquireDispatchTicket(signal);
        if (signal?.aborted) throw abortError(signal);
        return await fn();
      } finally {
        if (slotAcquired) {
          const next = this.slotWaiters.shift();
          if (next) next();
          else this.activeSlots = Math.max(0, this.activeSlots - 1);
        }
        this.pendingCount = Math.max(0, this.pendingCount - 1);
      }
    })();
  }
}
