'use strict';

const { JobQueue, ManualScheduler } = require('../src/index');

/** A promise together with the functions that settle it. */
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** A queue on a manual scheduler. Retries are immediate unless `retry` says otherwise. */
function makeQueue(options = {}) {
  const scheduler = new ManualScheduler();
  const queue = new JobQueue({ scheduler, retry: { baseDelayMs: 0 }, ...options });
  return { queue, scheduler };
}

/** Record lifecycle events as "event:jobId" strings. */
function recordEvents(queue) {
  const log = [];
  for (const event of ['added', 'started', 'completed', 'retrying', 'failed', 'cancelled']) {
    queue.on(event, (job) => log.push(`${event}:${job.id}`));
  }
  return log;
}

module.exports = { deferred, makeQueue, recordEvents };
