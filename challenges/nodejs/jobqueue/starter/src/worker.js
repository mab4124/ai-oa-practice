'use strict';

/**
 * WorkerPool: runs asynchronous tasks while keeping count of how many are in flight.
 *
 * The pool does not know anything about jobs. The queue asks `hasCapacity()` before
 * handing it a task, and uses `whenIdle()` to wait for in-flight work.
 */
class WorkerPool {
  constructor({ concurrency = 1 } = {}) {
    this.concurrency = concurrency;
    this.active = 0;
    this.peak = 0;
    this.idleWaiters = [];
  }

  /** True if another task may be started right now. */
  hasCapacity() {
    return this.active <= this.concurrency;
  }

  /**
   * Start `task` (a function returning a promise) immediately and track it until it
   * settles. The returned promise never rejects.
   */
  run(task) {
    this.active += 1;
    this.peak = Math.max(this.peak, this.active);

    const finish = () => {
      this.active -= 1;
      if (this.active === 0) {
        const waiters = this.idleWaiters;
        this.idleWaiters = [];
        for (const resolve of waiters) resolve();
      }
    };

    let running;
    try {
      running = Promise.resolve(task());
    } catch (error) {
      running = Promise.reject(error);
    }
    return running.then(finish, finish);
  }

  /** Resolves once no task is in flight (immediately if the pool is already idle). */
  whenIdle() {
    if (this.active === 0) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.push(resolve));
  }
}

module.exports = { WorkerPool };
