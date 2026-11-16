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

// Guards against values such as 0.9999999999999999 produced by floating-point refills.
const EPSILON = 1e-9;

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
      const refilled = state.tokens + (elapsedMs / 1000) * this.refillPerSecond;
      tokens = Math.min(this.capacity, refilled);
    }

    const allowed = tokens + EPSILON >= 1;
    if (allowed) tokens = Math.max(0, tokens - 1);

    const msPerToken = 1000 / this.refillPerSecond;
    return {
      allowed,
      limit: this.capacity,
      remaining: Math.floor(tokens + EPSILON),
      retryAfterMs: allowed ? 0 : Math.ceil((1 - tokens) * msPerToken - EPSILON),
      resetAfterMs: Math.ceil((this.capacity - tokens) * msPerToken - EPSILON),
      state: { tokens, updatedAt: now },
    };
  }
}

module.exports = { TokenBucket };
