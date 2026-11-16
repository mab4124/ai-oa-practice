'use strict';

/**
 * Job records and the in-memory store.
 *
 * The store owns the mutable job records. Everything handed to user code (handlers,
 * event listeners, `queue.get`) is a frozen snapshot, so callers cannot corrupt queue
 * state by mutating a job object.
 */

const STATES = Object.freeze({
  WAITING: 'waiting',
  DELAYED: 'delayed',
  ACTIVE: 'active',
  COMPLETED: 'completed',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
});

function createJob({ id, name, payload, maxAttempts, createdAt }) {
  return {
    id,
    name,
    payload,
    state: STATES.WAITING,
    attempts: 0,
    maxAttempts,
    createdAt,
    runAt: createdAt,
    startedAt: undefined,
    finishedAt: undefined,
    lastError: undefined,
    result: undefined,
  };
}

/** An immutable copy of a job record, safe to hand to user code. */
function snapshot(job) {
  return Object.freeze({ ...job });
}

class JobStore {
  constructor() {
    this.jobs = new Map();
    this.waitingIds = [];
  }

  insert(job) {
    this.jobs.set(job.id, job);
  }

  get(id) {
    return this.jobs.get(id);
  }

  /** Mark a job as ready to run and put it at the back of the waiting line. */
  enqueue(job) {
    job.state = STATES.WAITING;
    this.waitingIds.push(job.id);
  }

  /** Remove and return the job that has been waiting longest, or undefined. */
  dequeue() {
    while (this.waitingIds.length > 0) {
      const job = this.jobs.get(this.waitingIds.shift());
      if (job && job.state === STATES.WAITING) return job;
    }
    return undefined;
  }

  /** Jobs in the order they were added, optionally filtered by state. */
  list(state) {
    const all = [...this.jobs.values()];
    return state ? all.filter((job) => job.state === state) : all;
  }

  counts() {
    const counts = { waiting: 0, delayed: 0, active: 0, completed: 0, failed: 0, cancelled: 0 };
    for (const job of this.jobs.values()) counts[job.state] += 1;
    return counts;
  }
}

module.exports = { STATES, JobStore, createJob, snapshot };
