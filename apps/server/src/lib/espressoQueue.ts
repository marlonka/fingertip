import { ESPRESSO_LIMITS } from '@fingertip/shared';
import { serviceUnavailableError } from './errors.js';

export interface EspressoQueueOptions {
  readonly minSpacingMs?: number;
  readonly maxDepth?: number;
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export class EspressoQueue {
  private readonly minSpacingMs: number;
  private readonly maxDepth: number;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  private tail: Promise<void> = Promise.resolve();
  private pendingCount = 0;
  private lastDispatchAtMs = 0;
  private backoffUntilMs = 0;

  constructor(options: EspressoQueueOptions = {}) {
    this.minSpacingMs = Math.max(0, options.minSpacingMs ?? ESPRESSO_LIMITS.MIN_QUEUE_SPACING_MS);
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

  enqueue<T>(fn: () => Promise<T>): Promise<T> {
    if (this.pendingCount >= this.maxDepth) {
      return Promise.reject(
        serviceUnavailableError(
          'Vector generation queue is temporarily full. Please try again shortly.',
          'espresso_queue_full'
        )
      );
    }

    this.pendingCount += 1;

    const runTask = async (): Promise<T> => {
      try {
        const currentMs = this.now();
        const nextAllowedBySpacing =
          this.lastDispatchAtMs > 0 ? this.lastDispatchAtMs + this.minSpacingMs : currentMs;
        const earliestDispatchMs = Math.max(nextAllowedBySpacing, this.backoffUntilMs);
        const waitMs = earliestDispatchMs - currentMs;
        if (waitMs > 0) {
          await this.sleep(waitMs);
        }
        this.lastDispatchAtMs = this.now();
        return await fn();
      } finally {
        this.pendingCount = Math.max(0, this.pendingCount - 1);
      }
    };

    const resultPromise = this.tail.then(runTask, runTask);
    this.tail = resultPromise.then(
      () => undefined,
      () => undefined
    );
    return resultPromise;
  }
}
