'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { QueueClosedError, flush } = require('../src/index');
const { deferred, makeQueue, recordEvents } = require('./helpers');

test('an in-flight job that fails during shutdown is marked failed, not retried', async () => {
  const { queue } = makeQueue({ retry: { maxAttempts: 5, baseDelayMs: 0 } });
  const gate = deferred();
  const log = recordEvents(queue);
  queue.process('task', () => gate.promise);
  queue.start();
  const job = queue.add('task');
  await flush();

  const stopping = queue.shutdown();
  gate.reject(new Error('connection reset'));
  await stopping;

  const failed = queue.get(job.id);
  assert.equal(failed.state, 'failed');
  assert.equal(failed.attempts, 1);
  assert.equal(failed.lastError, 'connection reset');
  assert.deepEqual(log, [`added:${job.id}`, `started:${job.id}`, `failed:${job.id}`]);
});

test('shutdown waits for every in-flight job', async () => {
  const { queue } = makeQueue({ concurrency: 3 });
  const gates = [deferred(), deferred(), deferred()];
  let index = 0;
  queue.process('task', () => gates[index++].promise);
  queue.start();
  for (let i = 0; i < 3; i++) queue.add('task', i);
  await flush();

  let done = false;
  const stopping = queue.shutdown().then(() => {
    done = true;
  });
  gates[0].resolve();
  gates[2].resolve();
  await flush();
  assert.equal(done, false);
  gates[1].resolve();
  await stopping;

  assert.equal(done, true);
  assert.equal(queue.counts().completed, 3);
});

test('shutdown cancels delayed jobs and jobs waiting for a retry, and clears their timers', async () => {
  const { queue, scheduler } = makeQueue({ retry: { maxAttempts: 3, baseDelayMs: 1000 } });
  let calls = 0;
  queue.process('task', async (job) => {
    calls += 1;
    if (job.payload === 'retry') throw new Error('fails');
  });
  queue.start();
  const retrying = queue.add('task', 'retry');
  const delayed = queue.add('task', 'later', { delayMs: 5000 });
  await queue.onIdle();
  assert.equal(scheduler.pending(), 2);

  await queue.shutdown();
  await scheduler.advance(60_000);

  assert.equal(queue.get(retrying.id).state, 'cancelled');
  assert.equal(queue.get(delayed.id).state, 'cancelled');
  assert.equal(scheduler.pending(), 0);
  assert.equal(calls, 1);
});

test('shutdown is idempotent and nothing runs afterwards', async () => {
  const { queue } = makeQueue();
  let ran = 0;
  queue.process('task', async () => {
    ran += 1;
  });
  const before = queue.add('task');

  const first = queue.shutdown();
  const second = queue.shutdown();
  assert.equal(first, second, 'a second call returns the same promise');
  await first;
  queue.start();
  await flush();

  assert.equal(ran, 0);
  assert.equal(queue.get(before.id).state, 'cancelled');
  assert.throws(() => queue.add('task'), QueueClosedError);
  assert.throws(() => queue.add('task'), /shut down/);
});

test('shutdown of an idle queue resolves immediately', async () => {
  const { queue } = makeQueue();
  queue.start();
  await queue.shutdown();
  assert.deepEqual(queue.counts(), { waiting: 0, delayed: 0, active: 0, completed: 0, failed: 0, cancelled: 0 });
});

test('counts always account for every job', async () => {
  const { queue, scheduler } = makeQueue({ concurrency: 2, retry: { maxAttempts: 2, baseDelayMs: 100 } });
  const gate = deferred();
  queue.process('ok', async () => 'ok');
  queue.process('bad', async () => {
    throw new Error('bad');
  });
  queue.process('slow', () => gate.promise);
  const total = () => Object.values(queue.counts()).reduce((a, b) => a + b, 0);

  queue.add('slow');
  queue.add('bad');
  queue.add('ok');
  const cancelled = queue.add('ok', null, { delayMs: 50 });
  queue.cancel(cancelled.id);
  queue.start();
  await flush();
  assert.equal(total(), 4);
  assert.equal(queue.counts().active, 1);

  await scheduler.advance(100);
  await flush();
  gate.resolve();
  await queue.onIdle();

  assert.deepEqual(queue.counts(), { waiting: 0, delayed: 0, active: 0, completed: 2, failed: 1, cancelled: 1 });
});
