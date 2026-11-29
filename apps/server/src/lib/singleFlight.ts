function createAbortError(signal?: AbortSignal): Error {
  if (signal?.reason instanceof Error) {
    return signal.reason;
  }
  const err = new Error('Operation aborted.');
  err.name = 'AbortError';
  return err;
}

interface FlightEntry<T> {
  readonly promise: Promise<T>;
  readonly controller: AbortController;
  waiters: number;
}

export class SingleFlight<T> {
  private readonly inFlight = new Map<string, FlightEntry<T>>();

  run(key: string, fn: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) {
      return Promise.reject(createAbortError(signal));
    }

    let entry = this.inFlight.get(key);
    if (!entry) {
      const controller = new AbortController();
      const promise = Promise.resolve()
        .then(() => fn(controller.signal))
        .finally(() => {
          if (this.inFlight.get(key)?.promise === promise) {
            this.inFlight.delete(key);
          }
        });
      entry = { promise, controller, waiters: 0 };
      this.inFlight.set(key, entry);
    }

    const activeEntry = entry;
    activeEntry.waiters += 1;

    if (!signal) {
      return activeEntry.promise;
    }

    return new Promise<T>((resolve, reject) => {
      let settled = false;
      const onAbort = (): void => {
        if (settled) {
          return;
        }
        settled = true;
        activeEntry.waiters = Math.max(0, activeEntry.waiters - 1);
        if (activeEntry.waiters === 0) {
          activeEntry.controller.abort(signal.reason);
        }
        reject(createAbortError(signal));
      };

      signal.addEventListener('abort', onAbort, { once: true });
      activeEntry.promise.then(
        (value) => {
          if (settled) {
            return;
          }
          settled = true;
          signal.removeEventListener('abort', onAbort);
          resolve(value);
        },
        (err: unknown) => {
          if (settled) {
            return;
          }
          settled = true;
          signal.removeEventListener('abort', onAbort);
          reject(err);
        }
      );
    });
  }
}

interface ExpiringEntry<V> {
  readonly value: V;
  readonly expiresAtMs: number;
}

export class BoundedTtlMap<V> {
  private readonly entries = new Map<string, ExpiringEntry<V>>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;

  constructor(maxEntries = 256, ttlMs = 15 * 60 * 1000) {
    this.maxEntries = Math.max(1, maxEntries);
    this.ttlMs = Math.max(1, ttlMs);
  }

  private pruneExpired(nowMs: number): void {
    for (const [key, entry] of this.entries) {
      if (entry.expiresAtMs <= nowMs) {
        this.entries.delete(key);
      }
    }
  }

  set(key: string, value: V, ttlMs = this.ttlMs): void {
    const nowMs = Date.now();
    this.pruneExpired(nowMs);
    if (this.entries.has(key)) {
      this.entries.delete(key);
    }
    while (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      this.entries.delete(oldestKey);
    }
    this.entries.set(key, { value, expiresAtMs: nowMs + Math.max(1, ttlMs) });
  }

  get(key: string): V | undefined {
    const entry = this.entries.get(key);
    if (!entry) {
      return undefined;
    }
    if (entry.expiresAtMs <= Date.now()) {
      this.entries.delete(key);
      return undefined;
    }
    return entry.value;
  }

  delete(key: string): void {
    this.entries.delete(key);
  }
}
