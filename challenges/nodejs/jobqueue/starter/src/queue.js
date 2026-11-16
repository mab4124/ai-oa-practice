'use strict';

const { EVENTS, LifecycleEvents } = require('./events');
const { RetryPolicy } = require('./retry');
const { SystemScheduler } = require('./scheduler');
const { JobStore, STATES, createJob, snapshot } = require('./storage');
const { WorkerPool } = require('./worker');

class QueueClosedError extends Error {
  constructor() {
    super('the queue has been shut down and no longer accepts jobs');
    this.name = 'QueueClosedError';
  }
}

/**
 * JobQueue: an in-process background job queue.
 *
 * Current state (v0.2): jobs are run once, in the order they were added. A job whose
 * handler throws is marked as failed straight away. Delays, retries, cancellation and
 * graceful shutdown are described in README.md but are not implemented yet.
 */
class JobQueue {
  constructor(options = {}) {
    this.concurrency = options.concurrency || 1;
    this.scheduler = options.scheduler || new SystemScheduler();
    this.retry = new RetryPolicy(options.retry);
    this.store = new JobStore();
    this.pool = new WorkerPool({ concurrency: this.concurrency });
    this.events = new LifecycleEvents();
    this.handlers = new Map();
    this.running = false;
    this.nextId = 1;
  }

  // ----------------------------------------------------------------- set-up

  /** Register the handler for jobs called `name`. One handler per name. */
  process(name, handler) {
    if (typeof handler !== 'function') throw new TypeError('handler must be a function');
    this.handlers.set(name, handler);
    return this;
  }

  on(event, listener) {
    this.events.on(event, listener);
    return this;
  }

  off(event, listener) {
    this.events.off(event, listener);
    return this;
  }

  // ------------------------------------------------------------------- jobs

  /**
   * Add a job.
   *
   * @param {string} name     which handler should run the job
   * @param {*} payload       data for the handler
   * @param {{delayMs?: number, maxAttempts?: number}} [options]
   * @returns a snapshot of the new job
   */
  add(name, payload, options = {}) {
    const job = createJob({
      id: `job-${this.nextId++}`,
      name,
      payload,
      maxAttempts: options.maxAttempts ?? this.retry.maxAttempts,
      createdAt: this.scheduler.now(),
    });
    this.store.insert(job);
    this.store.enqueue(job);
    this._dispatch();
    return snapshot(job);
  }

  /** A snapshot of the job with this id, or undefined. */
  get(id) {
    const job = this.store.get(id);
    return job ? snapshot(job) : undefined;
  }

  /** Snapshots of all jobs in insertion order, optionally filtered by state. */
  list(state) {
    return this.store.list(state).map(snapshot);
  }

  counts() {
    return this.store.counts();
  }

  /** Cancel a job that has not started. Returns true if it was cancelled. */
  cancel(id) {
    void id;
    return false;
  }

  // -------------------------------------------------------------- lifecycle

  /** Begin running jobs. Jobs added earlier start now. */
  start() {
    this.running = true;
    this._dispatch();
    return this;
  }

  /** Stop the queue. */
  async shutdown() {
    this.running = false;
  }

  /** Resolves when no job is running and none is waiting to run. */
  async onIdle() {
    for (;;) {
      await this.pool.whenIdle();
      const waiting = this.store.list(STATES.WAITING).length;
      if (this.pool.active === 0 && (!this.running || waiting === 0)) return;
      await new Promise((resolve) => setImmediate(resolve));
    }
  }

  // --------------------------------------------------------------- internal

  _dispatch() {
    if (!this.running) return;
    while (this.pool.hasCapacity()) {
      const job = this.store.dequeue();
      if (!job) return;
      this.pool.run(() => this._execute(job));
    }
  }

  async _execute(job) {
    job.state = STATES.ACTIVE;
    job.attempts += 1;
    job.startedAt = this.scheduler.now();

    const handler = this.handlers.get(job.name);
    try {
      job.result = await handler(snapshot(job));
      this.events.emit(EVENTS.COMPLETED, snapshot(job));
      job.state = STATES.COMPLETED;
    } catch (error) {
      job.lastError = error && error.message ? error.message : String(error);
      job.state = STATES.FAILED;
      this.events.emit(EVENTS.FAILED, snapshot(job));
    }
    job.finishedAt = this.scheduler.now();
    this._dispatch();
  }
}

module.exports = { JobQueue, QueueClosedError };
