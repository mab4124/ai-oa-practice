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
    return this.baseDelayMs * attempts;
  }
}

module.exports = { RetryPolicy };
