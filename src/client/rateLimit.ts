// A limit on how fast the client sends requests to Cloud ALM.
//
// Cloud ALM allows a tenant 500 API requests per 5 seconds, counted over all clients of the tenant
// together. A host that sends many requests by itself, such as one that reads at intervals, takes a
// share of that and leaves the rest to the others. Without a limit of its own, such a host learns
// about the tenant's limit only from 429 answers, which every other client of the tenant gets too.

import { ApiError } from './errors.js';

/** Something every request waits for before it is sent. */
export interface RateLimiter {
  /**
   * Resolves when one request may be sent.
   *
   * @param signal - Ends the wait; the promise then rejects with a cancellation `ApiError`.
   */
  acquire(signal?: AbortSignal): Promise<void>;
}

/** Settings of a {@link RequestBudget}. */
export interface RequestBudgetOptions {
  /** How many requests may be sent within one window. A whole number of at least 1. */
  requests: number;
  /** Length of the window in milliseconds. */
  windowMs: number;
  /** The clock, for tests. Defaults to `Date.now`. */
  now?: () => number;
}

interface Waiter {
  resolve: () => void;
  reject: (error: Error) => void;
  signal?: AbortSignal;
  onAbort?: () => void;
}

/**
 * At most `requests` requests in any span of `windowMs`: a sliding window, not a refilled bucket.
 *
 * A bucket of the same size lets through up to twice its size within one window, a full bucket and
 * its refill, which is exactly the burst a limit counted per window forbids. Here the time of each
 * request is kept until it leaves the window, so the limit holds for every window, wherever it
 * starts. Requests that have to wait are served in the order they came.
 *
 * The times are those at which the client sends. Cloud ALM counts on arrival, a little later and
 * not evenly so; set the budget below the tenant's limit, not at it.
 */
export class RequestBudget implements RateLimiter {
  private readonly requests: number;
  private readonly windowMs: number;
  private readonly now: () => number;
  /** Send times of the requests still inside the window, oldest first. */
  private readonly sent: number[] = [];
  private readonly waiters: Waiter[] = [];
  private timer?: ReturnType<typeof setTimeout>;

  constructor(options: RequestBudgetOptions) {
    if (!Number.isInteger(options.requests) || options.requests < 1) {
      throw new RangeError(
        `requests must be a whole number of at least 1, not ${options.requests}`,
      );
    }
    if (!Number.isFinite(options.windowMs) || options.windowMs <= 0) {
      throw new RangeError(`windowMs must be greater than 0, not ${options.windowMs}`);
    }
    this.requests = options.requests;
    this.windowMs = options.windowMs;
    this.now = options.now ?? Date.now;
  }

  /** How many requests are waiting for their turn. */
  get waiting(): number {
    return this.waiters.length;
  }

  /** @inheritdoc */
  acquire(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return Promise.reject(cancelled());
    // Nobody may overtake a request that is already waiting.
    if (this.waiters.length === 0 && this.take()) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      const waiter: Waiter = { resolve, reject, signal };
      if (signal) {
        waiter.onAbort = () => {
          const index = this.waiters.indexOf(waiter);
          if (index >= 0) this.waiters.splice(index, 1);
          reject(cancelled());
        };
        signal.addEventListener('abort', waiter.onAbort, { once: true });
      }
      this.waiters.push(waiter);
      this.schedule();
    });
  }

  /** Count one request now, if the window has room for it. */
  private take(): boolean {
    const now = this.now();
    while (this.sent.length > 0 && (this.sent[0] as number) <= now - this.windowMs) {
      this.sent.shift();
    }
    if (this.sent.length >= this.requests) return false;
    this.sent.push(now);
    return true;
  }

  /** Wake up when the oldest request leaves the window. */
  private schedule(): void {
    if (this.timer !== undefined || this.waiters.length === 0) return;
    const oldest = this.sent[0];
    const wait = oldest === undefined ? 0 : Math.max(0, oldest + this.windowMs - this.now());
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.release();
    }, wait);
  }

  /** Let waiting requests through, oldest first, while the window has room. */
  private release(): void {
    while (this.waiters.length > 0 && this.take()) {
      const waiter = this.waiters.shift() as Waiter;
      if (waiter.onAbort) waiter.signal?.removeEventListener('abort', waiter.onAbort);
      waiter.resolve();
    }
    this.schedule();
  }
}

function cancelled(): ApiError {
  return new ApiError('Request cancelled while waiting for its turn in the request budget', 0, {
    transport: 'cancelled',
  });
}
