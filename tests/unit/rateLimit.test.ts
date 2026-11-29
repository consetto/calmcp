import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../src/client/errors.js';
import { RequestBudget } from '../../src/client/rateLimit.js';

/** Resolve order of acquires, recorded as they are let through. */
function tracker() {
  const order: number[] = [];
  const times: number[] = [];
  const track = (budget: RequestBudget, id: number, signal?: AbortSignal) =>
    budget.acquire(signal).then(() => {
      order.push(id);
      times.push(Date.now());
    });
  return { order, times, track };
}

describe('RequestBudget', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('lets the budget of a window through at once', async () => {
    const budget = new RequestBudget({ requests: 3, windowMs: 1000 });
    const { order, track } = tracker();
    await Promise.all([track(budget, 1), track(budget, 2), track(budget, 3)]);
    expect(order).toEqual([1, 2, 3]);
    expect(budget.waiting).toBe(0);
  });

  it('holds the next request until the oldest one has left the window', async () => {
    const budget = new RequestBudget({ requests: 2, windowMs: 1000 });
    const { order, track } = tracker();
    void track(budget, 1);
    await vi.advanceTimersByTimeAsync(400);
    void track(budget, 2);
    void track(budget, 3);
    await vi.advanceTimersByTimeAsync(0);
    expect(order).toEqual([1, 2]);
    expect(budget.waiting).toBe(1);

    // Request 1 was sent at 0, so the window has room again at 1000, not earlier.
    await vi.advanceTimersByTimeAsync(599);
    expect(order).toEqual([1, 2]);
    await vi.advanceTimersByTimeAsync(1);
    expect(order).toEqual([1, 2, 3]);
  });

  it('counts a request for the whole window, also when nobody is waiting', async () => {
    const budget = new RequestBudget({ requests: 2, windowMs: 1000 });
    const { order, track } = tracker();
    await Promise.all([track(budget, 1), track(budget, 2)]);

    // Late in the window, with an empty queue: both requests still count.
    await vi.advanceTimersByTimeAsync(900);
    void track(budget, 3);
    await vi.advanceTimersByTimeAsync(99);
    expect(order).toEqual([1, 2]);
    await vi.advanceTimersByTimeAsync(1);
    expect(order).toEqual([1, 2, 3]);
  });

  it('never lets more than the budget through in any window, however requests arrive', async () => {
    const requests = 5;
    const windowMs = 1000;
    const budget = new RequestBudget({ requests, windowMs });
    const { times, track } = tracker();
    // A burst, a trickle and a second burst: 60 requests over three seconds of arrivals.
    let id = 0;
    for (let n = 0; n < 20; n++) void track(budget, id++);
    for (let n = 0; n < 20; n++) {
      await vi.advanceTimersByTimeAsync(137);
      void track(budget, id++);
    }
    for (let n = 0; n < 20; n++) void track(budget, id++);
    await vi.advanceTimersByTimeAsync(60_000);

    expect(times).toHaveLength(60);
    // For every request: the request `budget` places later must be a full window away.
    for (let n = 0; n + requests < times.length; n++) {
      expect((times[n + requests] as number) - (times[n] as number)).toBeGreaterThanOrEqual(
        windowMs,
      );
    }
    // And it does not waste the budget: 60 requests at 5 per second take 11 windows, not more.
    expect((times.at(-1) as number) - (times[0] as number)).toBeLessThanOrEqual(11 * windowMs);
  });

  it('serves waiting requests in the order they came', async () => {
    const budget = new RequestBudget({ requests: 1, windowMs: 100 });
    const { order, track } = tracker();
    for (let id = 1; id <= 4; id++) void track(budget, id);
    await vi.advanceTimersByTimeAsync(1000);
    expect(order).toEqual([1, 2, 3, 4]);
  });

  it('lets no newcomer overtake a request that is already waiting', async () => {
    // A clock of its own, so that time can pass before the timer of the budget has fired: the
    // moment in which the window has room again while request 2 has not been woken yet.
    let clock = 0;
    const budget = new RequestBudget({ requests: 1, windowMs: 100, now: () => clock });
    const { order, track } = tracker();
    void track(budget, 1);
    void track(budget, 2);
    clock = 150;
    void track(budget, 3);
    await vi.advanceTimersByTimeAsync(0);
    expect(order).toEqual([1]);

    await vi.advanceTimersByTimeAsync(100);
    expect(order).toEqual([1, 2]);
    clock = 300;
    await vi.advanceTimersByTimeAsync(100);
    expect(order).toEqual([1, 2, 3]);
  });

  it('ends a wait when the caller gives up, without using budget', async () => {
    const budget = new RequestBudget({ requests: 1, windowMs: 1000 });
    const { order, track } = tracker();
    await track(budget, 1);
    const abort = new AbortController();
    const cancelled = budget.acquire(abort.signal);
    void track(budget, 3);
    expect(budget.waiting).toBe(2);

    abort.abort();
    await expect(cancelled).rejects.toMatchObject({ status: 0, transport: 'cancelled' });
    await expect(cancelled).rejects.toBeInstanceOf(ApiError);
    expect(budget.waiting).toBe(1);

    // The cancelled request took no place: request 3 goes at the first opening.
    await vi.advanceTimersByTimeAsync(1000);
    expect(order).toEqual([1, 3]);
  });

  it('refuses a caller that has already given up', async () => {
    const budget = new RequestBudget({ requests: 1, windowMs: 1000 });
    await expect(budget.acquire(AbortSignal.abort())).rejects.toMatchObject({
      transport: 'cancelled',
    });
    // No budget was used.
    await expect(budget.acquire()).resolves.toBeUndefined();
  });

  it('refuses settings that would not limit anything', () => {
    expect(() => new RequestBudget({ requests: 0, windowMs: 1000 })).toThrow(RangeError);
    expect(() => new RequestBudget({ requests: 1.5, windowMs: 1000 })).toThrow(RangeError);
    expect(() => new RequestBudget({ requests: 5, windowMs: 0 })).toThrow(RangeError);
    expect(() => new RequestBudget({ requests: 5, windowMs: Number.NaN })).toThrow(RangeError);
  });
});
