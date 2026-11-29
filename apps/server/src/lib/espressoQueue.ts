import { ESPRESSO_LIMITS } from '@fingertip/shared';
import { serviceUnavailableError } from './errors.js';

export interface EspressoQueueOptions {
  readonly minSpacingMs?: number;
  readonly maxConcurrency?: number;
  readonly maxDepth?: number;
  readonly now?: () => number;
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

const DEFAULT_MAX_CONCURRENCY = 4;

function createAbortError(signal?: AbortSignal): Error {
  if (signal?.reason instanceof Error) {
    return signal.reason;
  }
  const err = new Error('Queued Espresso request aborted.');
  err.name = 'AbortError';
  return err;
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError(signal));
  }
  return new Promise((resolve, reject) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(createAbortError(signal));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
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
    this.maxConcurrency = Math.max(1, options.maxConcurrency ?? DEFAULT_MAX_CONCURRENCY);
    this.maxDepth = Math.max(1, options.maxDepth ?? 24);
    this.now = options.now ?? (() => Date.now());
    this.sleep = options.sleep ?? defaultSleep;
  }

  get depth(): number {
    return this.pendingCount;
  }

  backoffUntil(retryAfterSeconds: number): void {
    const safeSeconds = Math.max(1, Math.min(300, Math.ceil(retryAfterSeconds)));
    const targetMs = this.now() + safeSeconds * 1000;
    if (targetMs > this.backoffUntilMs) {
      this.backoffUntilMs = targetMs;
    }
  }

  private acquireSlot(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) {
      return Promise.reject(createAbortError(signal));
    }
    if (this.activeSlots < this.maxConcurrency) {
      this.activeSlots += 1;
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      const wake = (): void => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      };
      const onAbort = (): void => {
        const idx = this.slotWaiters.indexOf(wake);
        if (idx >= 0) {
          this.slotWaiters.splice(idx, 1);
        }
        reject(createAbortError(signal));
      };
      this.slotWaiters.push(wake);
      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }
    });
  }

  private releaseSlot(): void {
    const nextWaiter = this.slotWaiters.shift();
    if (nextWaiter) {
      // Transfer the slot directly to the next FIFO waiter
      nextWaiter();
      return;
    }
    this.activeSlots = Math.max(0, this.activeSlots - 1);
  }

  private acquireDispatchTicket(signal?: AbortSignal): Promise<void> {
    const ticket = this.pacingTail.then(async () => {
      if (signal?.aborted) {
        throw createAbortError(signal);
      }
      for (;;) {
        const currentMs = this.now();
        const nextAllowedBySpacing =
          this.lastDispatchAtMs > 0 ? this.lastDispatchAtMs + this.minSpacingMs : currentMs;
        const earliestDispatchMs = Math.max(nextAllowedBySpacing, this.backoffUntilMs);
        const waitMs = earliestDispatchMs - currentMs;
        if (waitMs <= 0) {
          break;
        }
        await this.sleep(waitMs, signal);
        if (signal?.aborted) {
          throw createAbortError(signal);
        }
      }
      this.lastDispatchAtMs = this.now();
    });
    // Advance pacing chain immediately after dispatch so slow HTTP round-trips run concurrently
    this.pacingTail = ticket.then(
      () => undefined,
      () => undefined
    );
    return ticket;
  }

  enqueue<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) {
      return Promise.reject(createAbortError(signal));
    }
    if (this.pendingCount >= this.maxDepth) {
      return Promise.reject(
        serviceUnavailableError(
          'Vector generation queue is temporarily full. Please try again shortly.',
          'espresso_queue_full'
        )
      );
    }

    this.pendingCount += 1;

    return (async (): Promise<T> => {
      let slotAcquired = false;
      try {
        await this.acquireSlot(signal);
        slotAcquired = true;
        await this.acquireDispatchTicket(signal);
        if (signal?.aborted) {
          throw createAbortError(signal);
        }
        return await fn();
      } finally {
        if (slotAcquired) {
          this.releaseSlot();
        }
        this.pendingCount = Math.max(0, this.pendingCount - 1);
      }
    })();
  }
}
