'use strict';

/**
 * Sliding window log.
 *
 * At most `limit` requests are allowed in any window of `windowMs` milliseconds. The
 * algorithm remembers the time of every allowed request; a request recorded at time `t`
 * counts against the limit while `now - t < windowMs` and stops counting at exactly
 * `t + windowMs`. Denied requests are not recorded.
 *
 * Like TokenBucket this is a pure function of (previous state, now).
 *
 * State shape: { timestamps: number[] }   (ascending, milliseconds)
 */
class SlidingWindow {
  constructor({ limit, windowMs }) {
    this.maxRequests = limit;
    this.windowMs = windowMs;
  }

  get limit() {
    return this.maxRequests;
  }

  /** How long an untouched state stays meaningful: after this the window is empty. */
  idleTtlMs() {
    return this.windowMs;
  }

  /**
   * Decide one request.
   *
   * @param {{timestamps: number[]}|undefined} state previous state, if any
   * @param {number} now current time in milliseconds
   * @returns {{allowed: boolean, limit: number, remaining: number, retryAfterMs: number,
   *            resetAfterMs: number, state: {timestamps: number[]}}}
   *   remaining     requests still available in the current window after this decision
   *   retryAfterMs  0 when allowed, otherwise the time until the oldest counted request
   *                 leaves the window
   *   resetAfterMs  time until the window is completely empty again
   */
  take(state, now) {
    const previous = state ? state.timestamps : [];
    const timestamps = previous.filter((t) => now - t < this.windowMs);

    const allowed = timestamps.length < this.maxRequests;
    if (allowed) timestamps.push(now);

    const oldest = timestamps[0];
    const newest = timestamps[timestamps.length - 1];
    return {
      allowed,
      limit: this.maxRequests,
      remaining: this.maxRequests - timestamps.length,
      retryAfterMs: allowed ? 0 : oldest + this.windowMs - now,
      resetAfterMs: newest === undefined ? 0 : newest + this.windowMs - now,
      state: { timestamps },
    };
  }
}

module.exports = { SlidingWindow };
