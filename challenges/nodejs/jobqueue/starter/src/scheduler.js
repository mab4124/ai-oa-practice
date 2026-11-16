'use strict';

/**
 * Schedulers: the queue's only source of time.
 *
 * The queue never calls Date.now() or setTimeout() directly. It asks a scheduler for the
 * current time and for timers, which lets tests run delayed jobs and retry backoff
 * instantly and deterministically with a ManualScheduler.
 *
 * Scheduler interface
 *   now()                       current time in milliseconds
 *   schedule(delayMs, callback) run callback once after delayMs; returns a handle
 *   cancel(handle)              cancel a scheduled callback; safe to call twice
 */

class SystemScheduler {
  now() {
    return Date.now();
  }

  schedule(delayMs, callback) {
    return setTimeout(callback, Math.max(0, delayMs));
  }

  cancel(handle) {
    clearTimeout(handle);
  }
}

/** Let promise callbacks and other queued work run before continuing. */
function flush() {
  return new Promise((resolve) => setImmediate(resolve));
}

/**
 * A scheduler whose time only moves when `advance()` is called.
 *
 * `advance(ms)` runs every timer that becomes due, in order of due time (timers due at
 * the same time run in the order they were scheduled), and gives asynchronous work a
 * chance to finish after each one. Timers scheduled by a callback are honoured if they
 * fall inside the advanced interval.
 */
class ManualScheduler {
  constructor(start = 0) {
    this.current = start;
    this.timers = [];
    this.sequence = 0;
  }

  now() {
    return this.current;
  }

  schedule(delayMs, callback) {
    const timer = { at: this.current + Math.max(0, delayMs), sequence: this.sequence++, callback };
    this.timers.push(timer);
    return timer;
  }

  cancel(handle) {
    const index = this.timers.indexOf(handle);
    if (index !== -1) this.timers.splice(index, 1);
  }

  /** Number of timers that have not fired or been cancelled. */
  pending() {
    return this.timers.length;
  }

  async advance(ms) {
    if (!Number.isFinite(ms) || ms < 0) throw new RangeError('time cannot move backwards');
    const target = this.current + ms;
    await flush();
    for (;;) {
      const due = this.timers
        .filter((timer) => timer.at <= target)
        .sort((a, b) => a.at - b.at || a.sequence - b.sequence)[0];
      if (!due) break;
      this.cancel(due);
      this.current = Math.max(this.current, due.at);
      due.callback();
      await flush();
    }
    this.current = target;
    await flush();
  }
}

module.exports = { SystemScheduler, ManualScheduler, flush };
