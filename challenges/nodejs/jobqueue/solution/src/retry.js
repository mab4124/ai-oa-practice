'use strict';

/**
 * Retry policy: how many times a job may be attempted and how long to wait before each
 * new attempt.
 *
 *   maxAttempts  total attempts including the first (default 3)
 *   baseDelayMs  delay before the second attempt (default 1000)
 *   factor       multiplier applied for each further attempt (default 2)
 *   maxDelayMs   upper bound for any delay (default 60000)
 */
class RetryPolicy {
  constructor(options = {}) {
    this.maxAttempts = options.maxAttempts ?? 3;
    this.baseDelayMs = options.baseDelayMs ?? 1000;
    this.factor = options.factor ?? 2;
    this.maxDelayMs = options.maxDelayMs ?? 60_000;

    if (!Number.isInteger(this.maxAttempts) || this.maxAttempts < 1) {
      throw new TypeError('maxAttempts must be a positive integer');
    }
    if (typeof this.baseDelayMs !== 'number' || !Number.isFinite(this.baseDelayMs) || this.baseDelayMs < 0) {
      throw new TypeError('baseDelayMs must be a non-negative number');
    }
    if (typeof this.factor !== 'number' || !Number.isFinite(this.factor) || this.factor < 1) {
      throw new TypeError('factor must be a number >= 1');
    }
    if (typeof this.maxDelayMs !== 'number' || Number.isNaN(this.maxDelayMs) || this.maxDelayMs < 0) {
      throw new TypeError('maxDelayMs must be a non-negative number');
    }
  }

  /** True if a job that has been attempted `attempts` times may be attempted again. */
  shouldRetry(attempts, maxAttempts = this.maxAttempts) {
    return attempts < maxAttempts;
  }

  /**
   * Delay in milliseconds before the next attempt of a job that has failed `attempts`
   * times (1-based: `delayFor(1)` is the wait after the first failure).
   */
  delayFor(attempts) {
    if (!Number.isInteger(attempts) || attempts < 1) throw new RangeError('attempts is 1-based');
    const delay = this.baseDelayMs * this.factor ** (attempts - 1);
    return Math.min(this.maxDelayMs, delay);
  }
}

module.exports = { RetryPolicy };
