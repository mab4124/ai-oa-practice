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

function errorMessage(error) {
  return error && error.message ? error.message : String(error);
}

/**
 * JobQueue: an in-process background job queue with delayed jobs, retries with
 * exponential backoff, cancellation and graceful shutdown. See README.md.
 */
class JobQueue {
  constructor(options = {}) {
    const concurrency = options.concurrency ?? 1;
    if (!Number.isInteger(concurrency) || concurrency < 1) {
      throw new TypeError('concurrency must be a positive integer');
    }
    this.concurrency = concurrency;
    this.scheduler = options.scheduler || new SystemScheduler();
    this.retry = new RetryPolicy(options.retry);
    this.store = new JobStore();
    this.pool = new WorkerPool({ concurrency });
    this.events = new LifecycleEvents();
    this.handlers = new Map();
    this.timers = new Map();
    this.running = false;
    this.closed = false;
    this.shutdownPromise = undefined;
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
    if (this.closed) throw new QueueClosedError();
    if (typeof name !== 'string' || name === '') throw new TypeError('a job needs a non-empty name');
    const delayMs = options.delayMs ?? 0;
    if (typeof delayMs !== 'number' || !Number.isFinite(delayMs) || delayMs < 0) {
      throw new TypeError('delayMs must be a non-negative number');
    }
    const maxAttempts = options.maxAttempts ?? this.retry.maxAttempts;
    if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
      throw new TypeError('maxAttempts must be a positive integer');
    }

    const now = this.scheduler.now();
    const job = createJob({ id: `job-${this.nextId++}`, name, payload, maxAttempts, createdAt: now });
    this.store.insert(job);
    if (delayMs > 0) this._delay(job, now, delayMs);
    else this.store.enqueue(job);

    // Captured before dispatching: a job may start synchronously below.
    const added = snapshot(job);
    this.events.emit(EVENTS.ADDED, added);
    this._dispatch();
    return added;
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
    const job = this.store.get(id);
    if (!job || (job.state !== STATES.WAITING && job.state !== STATES.DELAYED)) return false;
    this._clearTimer(job);
    job.state = STATES.CANCELLED;
    job.finishedAt = this.scheduler.now();
    this.events.emit(EVENTS.CANCELLED, snapshot(job));
    return true;
  }

  // -------------------------------------------------------------- lifecycle

  /** Begin running jobs. Jobs added earlier start now. Has no effect after shutdown. */
  start() {
    if (this.closed) return this;
    this.running = true;
    this._dispatch();
    return this;
  }

  /**
   * Stop the queue gracefully: refuse new jobs, start nothing new, cancel every waiting
   * and delayed job, and resolve once every in-flight job has settled. A job that fails
   * while the queue is shutting down is marked failed rather than retried.
   * Calling it again returns the same promise.
   */
  shutdown() {
    if (this.shutdownPromise) return this.shutdownPromise;
    this.closed = true;
    this.running = false;
    for (const job of this.store.list()) {
      if (job.state === STATES.WAITING || job.state === STATES.DELAYED) this.cancel(job.id);
    }
    this.shutdownPromise = this.pool.whenIdle();
    return this.shutdownPromise;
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

  _delay(job, now, delayMs) {
    job.state = STATES.DELAYED;
    job.runAt = now + delayMs;
    const handle = this.scheduler.schedule(delayMs, () => {
      this.timers.delete(job.id);
      if (job.state !== STATES.DELAYED) return;
      this.store.enqueue(job);
      this._dispatch();
    });
    this.timers.set(job.id, handle);
  }

  _clearTimer(job) {
    const handle = this.timers.get(job.id);
    if (handle !== undefined) {
      this.scheduler.cancel(handle);
      this.timers.delete(job.id);
    }
  }

  _dispatch() {
    if (!this.running || this.closed) return;
    while (this.pool.hasCapacity()) {
      const job = this.store.dequeue();
      if (!job) return;
      // Dispatch again only once the pool has released this job's slot.
      this.pool.run(() => this._execute(job)).then(() => this._dispatch());
    }
  }

  async _execute(job) {
    job.state = STATES.ACTIVE;
    job.attempts += 1;
    job.startedAt = this.scheduler.now();
    this.events.emit(EVENTS.STARTED, snapshot(job));

    const handler = this.handlers.get(job.name);
    let failure;
    let result;
    try {
      if (!handler) throw new Error(`no handler registered for "${job.name}"`);
      result = await handler(snapshot(job));
    } catch (error) {
      failure = error;
    }

    const now = this.scheduler.now();
    if (failure === undefined) {
      job.state = STATES.COMPLETED;
      job.result = result;
      job.finishedAt = now;
      this.events.emit(EVENTS.COMPLETED, snapshot(job));
      return;
    }

    job.lastError = errorMessage(failure);
    if (!this.closed && this.retry.shouldRetry(job.attempts, job.maxAttempts)) {
      const delayMs = this.retry.delayFor(job.attempts);
      if (delayMs > 0) {
        this._delay(job, now, delayMs);
      } else {
        job.runAt = now;
        this.store.enqueue(job);
      }
      this.events.emit(EVENTS.RETRYING, snapshot(job), { delayMs, error: job.lastError });
      return;
    }

    job.state = STATES.FAILED;
    job.finishedAt = now;
    this.events.emit(EVENTS.FAILED, snapshot(job));
  }
}

module.exports = { JobQueue, QueueClosedError };
