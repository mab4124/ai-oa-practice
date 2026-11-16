'use strict';

/**
 * Token bucket.
 *
 * A bucket holds up to `capacity` tokens and starts full. Each allowed request takes one
 * token. Tokens are added continuously at `refillPerSecond`, never beyond `capacity`.
 * A request that finds less than one token is denied and takes nothing.
 *
 * The algorithm is pure: it receives the previous state and the current time and returns
 * a decision together with the next state. It knows nothing about HTTP or storage.
 *
 * State shape: { tokens: number, updatedAt: number }   (updatedAt in milliseconds)
 */
class TokenBucket {
  constructor({ capacity, refillPerSecond }) {
    this.capacity = capacity;
    this.refillPerSecond = refillPerSecond;
  }

  get limit() {
    return this.capacity;
  }

  /** How long an untouched state stays meaningful: after this the bucket is full again. */
  idleTtlMs() {
    return Math.ceil((this.capacity / this.refillPerSecond) * 1000);
  }

  /**
   * Decide one request.
   *
   * @param {{tokens: number, updatedAt: number}|undefined} state previous state, if any
   * @param {number} now current time in milliseconds
   * @returns {{allowed: boolean, limit: number, remaining: number, retryAfterMs: number,
   *            resetAfterMs: number, state: {tokens: number, updatedAt: number}}}
   *   remaining     whole tokens left after this decision
   *   retryAfterMs  0 when allowed, otherwise the time until one token is available
   *   resetAfterMs  time until the bucket is completely full again
   */
  take(state, now) {
    let tokens = this.capacity;
    if (state) {
      const elapsedMs = Math.max(0, now - state.updatedAt);
      tokens = state.tokens + (elapsedMs / 1000) * this.refillPerSecond;
    }

    const allowed = tokens >= 1;
    tokens -= 1;

    return {
      allowed,
      limit: this.capacity,
      remaining: Math.max(0, Math.floor(tokens)),
      retryAfterMs: allowed ? 0 : Math.ceil((1 - tokens) / this.refillPerSecond),
      resetAfterMs: Math.ceil(((this.capacity - tokens) / this.refillPerSecond) * 1000),
      state: { tokens, updatedAt: now },
    };
  }
}

module.exports = { TokenBucket };
