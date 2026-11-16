'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { JobQueue, ManualScheduler, RetryPolicy, flush } = require('../src/index');
const { deferred, makeQueue, recordEvents } = require('./helpers');

test('a job with maxAttempts 1 fails on its first error without retrying', async () => {
  const { queue } = makeQueue({ retry: { maxAttempts: 5, baseDelayMs: 0 } });
  const log = recordEvents(queue);
  queue.process('task', async () => {
    throw new Error('fatal');
  });

  const job = queue.add('task', null, { maxAttempts: 1 });
  queue.start();
  await queue.onIdle();

  assert.equal(queue.get(job.id).state, 'failed');
  assert.equal(queue.get(job.id).attempts, 1);
  assert.deepEqual(log, [`added:${job.id}`, `started:${job.id}`, `failed:${job.id}`]);
});

test('per-job maxAttempts overrides the queue default', async () => {
  const { queue } = makeQueue({ retry: { maxAttempts: 2, baseDelayMs: 0 } });
  queue.process('task', async () => {
    throw new Error('nope');
  });

  const patient = queue.add('task', null, { maxAttempts: 5 });
  const normal = queue.add('task');
  queue.start();
  await queue.onIdle();

  assert.equal(queue.get(patient.id).attempts, 5);
  assert.equal(queue.get(normal.id).attempts, 2);
});

test('retry delays use exponential backoff with a cap', async () => {
  const { queue, scheduler } = makeQueue({ retry: { maxAttempts: 6, baseDelayMs: 50, factor: 2, maxDelayMs: 300 } });
  const attemptsAt = [];
  queue.process('task', async () => {
    attemptsAt.push(scheduler.now());
    throw new Error('again');
  });

  queue.add('task');
  queue.start();
  await scheduler.advance(10_000);
  await queue.onIdle();

  // waits: 50, 100, 200, 300 (capped), 300 (capped)
  assert.deepEqual(attemptsAt, [0, 50, 150, 350, 650, 950]);
});

test('every event carries a snapshot in the matching state', async () => {
  const { queue, scheduler } = makeQueue({ retry: { maxAttempts: 2, baseDelayMs: 100 } });
  const seen = [];
  for (const event of ['added', 'started', 'retrying', 'completed', 'failed', 'cancelled']) {
    queue.on(event, (job) => seen.push(`${event}:${job.payload}:${job.state}`));
  }
  let flakyCalls = 0;
  queue.process('task', async (job) => {
    if (job.payload === 'flaky' && ++flakyCalls === 1) throw new Error('once');
    if (job.payload === 'bad') throw new Error('always');
  });

  queue.add('task', 'flaky');
  queue.add('task', 'bad', { maxAttempts: 1 });
  const later = queue.add('task', 'later', { delayMs: 500 });
  queue.cancel(later.id);
  queue.start();
  await scheduler.advance(100);
  await queue.onIdle();

  assert.deepEqual(seen.sort(), [
    'added:bad:waiting',
    'added:flaky:waiting',
    'added:later:delayed',
    'cancelled:later:cancelled',
    'completed:flaky:completed',
    'failed:bad:failed',
    'retrying:flaky:delayed',
    'started:bad:active',
    'started:flaky:active',
    'started:flaky:active',
  ]);
});

test('snapshots are frozen copies that cannot change queue state', async () => {
  const { queue } = makeQueue();
  let received;
  queue.process('task', async (job) => {
    received = job;
    assert.throws(() => {
      job.state = 'completed';
    }, TypeError);
  });

  const added = queue.add('task', { n: 1 });
  queue.start();
  await queue.onIdle();

  assert.ok(Object.isFrozen(added));
  assert.ok(Object.isFrozen(received));
  assert.ok(Object.isFrozen(queue.get(added.id)));
  assert.equal(added.state, 'waiting', 'the returned snapshot does not change later');
  assert.equal(queue.get(added.id).state, 'completed');
});

test('a retried job goes to the back of the waiting line', async () => {
  const { queue } = makeQueue({ concurrency: 1, retry: { maxAttempts: 2, baseDelayMs: 0 } });
  const order = [];
  let failedOnce = false;
  queue.process('task', async (job) => {
    order.push(job.payload);
    if (job.payload === 'a' && !failedOnce) {
      failedOnce = true;
      throw new Error('retry me');
    }
  });
  for (const name of ['a', 'b', 'c']) queue.add('task', name);
  queue.start();
  await queue.onIdle();

  assert.deepEqual(order, ['a', 'b', 'c', 'a']);
});

test('jobs added before start wait for start, including delayed ones that come due', async () => {
  const { queue, scheduler } = makeQueue();
  const ran = [];
  queue.process('task', async (job) => ran.push(job.payload));

  const now = queue.add('task', 'now');
  const soon = queue.add('task', 'soon', { delayMs: 100 });
  await scheduler.advance(200);

  assert.deepEqual(ran, []);
  assert.equal(queue.get(now.id).state, 'waiting');
  assert.equal(queue.get(soon.id).state, 'waiting');
  queue.start();
  await queue.onIdle();
  assert.deepEqual(ran, ['now', 'soon']);
});

test('cancelling a delayed job clears its timer', async () => {
  const { queue, scheduler } = makeQueue();
  let ran = false;
  queue.process('task', async () => {
    ran = true;
  });
  queue.start();
  const log = recordEvents(queue);

  const job = queue.add('task', null, { delayMs: 1000 });
  assert.equal(scheduler.pending(), 1);
  assert.equal(queue.cancel(job.id), true);
  assert.equal(queue.cancel(job.id), false);
  assert.equal(scheduler.pending(), 0);
  await scheduler.advance(5000);

  assert.equal(ran, false);
  assert.equal(queue.get(job.id).state, 'cancelled');
  assert.equal(queue.get(job.id).finishedAt, 0);
  assert.deepEqual(log, [`added:${job.id}`, `cancelled:${job.id}`]);
});

test('a job waiting for its retry backoff can be cancelled', async () => {
  const { queue, scheduler } = makeQueue({ retry: { maxAttempts: 3, baseDelayMs: 1000 } });
  let calls = 0;
  queue.process('task', async () => {
    calls += 1;
    throw new Error('fails');
  });
  const job = queue.add('task');
  queue.start();
  await queue.onIdle();
  assert.equal(queue.get(job.id).state, 'delayed');

  assert.equal(queue.cancel(job.id), true);
  await scheduler.advance(10_000);

  assert.equal(calls, 1);
  assert.equal(queue.get(job.id).state, 'cancelled');
});

test('finished, running and unknown jobs cannot be cancelled', async () => {
  const { queue } = makeQueue();
  const gate = deferred();
  queue.process('fast', async () => 'done');
  queue.process('slow', () => gate.promise);
  queue.start();
  const fast = queue.add('fast');
  await queue.onIdle();
  const slow = queue.add('slow');

  assert.equal(queue.cancel(fast.id), false);
  assert.equal(queue.cancel(slow.id), false);
  assert.equal(queue.cancel('job-999'), false);
  gate.resolve();
  await queue.onIdle();
  assert.equal(queue.get(slow.id).state, 'completed');
});

test('a job without a registered handler fails with a clear error', async () => {
  const { queue } = makeQueue({ retry: { maxAttempts: 1 } });
  const job = queue.add('unknown-type');
  queue.start();
  await queue.onIdle();

  assert.equal(queue.get(job.id).state, 'failed');
  assert.match(queue.get(job.id).lastError, /unknown-type/);
});

test('invalid options are rejected', () => {
  const { queue } = makeQueue();
  assert.throws(() => queue.add('task', null, { delayMs: -1 }), TypeError);
  assert.throws(() => queue.add('task', null, { delayMs: Number.NaN }), TypeError);
  assert.throws(() => queue.add('task', null, { maxAttempts: 0 }), TypeError);
  assert.throws(() => queue.add('task', null, { maxAttempts: 1.5 }), TypeError);
  assert.throws(() => new JobQueue({ concurrency: 0, scheduler: new ManualScheduler() }), TypeError);
  assert.throws(() => new JobQueue({ concurrency: 2.5, scheduler: new ManualScheduler() }), TypeError);
  assert.throws(() => new RetryPolicy({ maxAttempts: 0 }), TypeError);
  assert.throws(() => new RetryPolicy({ baseDelayMs: -5 }), TypeError);
  assert.throws(() => new RetryPolicy({ factor: 0.5 }), TypeError);
  assert.equal(queue.counts().waiting, 0, 'rejected jobs are not stored');
});

test('concurrency stays within its limit while jobs are retried', async () => {
  const { queue } = makeQueue({ concurrency: 3, retry: { maxAttempts: 2, baseDelayMs: 0 } });
  let active = 0;
  let maxActive = 0;
  let attempts = 0;
  const failedOnce = new Set();
  queue.process('task', async (job) => {
    attempts += 1;
    active += 1;
    maxActive = Math.max(maxActive, active);
    await flush();
    active -= 1;
    if (!failedOnce.has(job.id)) {
      failedOnce.add(job.id);
      throw new Error('first attempt fails');
    }
  });
  for (let i = 0; i < 10; i++) queue.add('task', i);
  queue.start();
  await queue.onIdle();

  assert.equal(maxActive, 3);
  assert.equal(attempts, 20);
  assert.equal(queue.counts().completed, 10);
  assert.equal(queue.pool.peak, 3);
});
