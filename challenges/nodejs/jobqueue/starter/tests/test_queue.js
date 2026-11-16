'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { QueueClosedError } = require('../src/index');
const { deferred, makeQueue, recordEvents } = require('./helpers');

test('a successful job transitions to completed and keeps its result', async () => {
  const { queue } = makeQueue();
  queue.process('email', async (job) => `sent to ${job.payload.to}`);

  const job = queue.add('email', { to: 'ada@example.com' });
  queue.start();
  await queue.onIdle();

  const done = queue.get(job.id);
  assert.equal(done.state, 'completed');
  assert.equal(done.result, 'sent to ada@example.com');
  assert.equal(done.attempts, 1);
  assert.deepEqual(queue.counts(), { waiting: 0, delayed: 0, active: 0, completed: 1, failed: 0, cancelled: 0 });
});

test('a failing job is retried until it succeeds', async () => {
  const { queue } = makeQueue({ retry: { maxAttempts: 4, baseDelayMs: 0 } });
  let calls = 0;
  queue.process('flaky', async () => {
    calls += 1;
    if (calls < 3) throw new Error(`attempt ${calls} failed`);
    return 'ok';
  });

  const job = queue.add('flaky');
  queue.start();
  await queue.onIdle();

  const done = queue.get(job.id);
  assert.equal(done.state, 'completed');
  assert.equal(done.attempts, 3);
  assert.equal(calls, 3);
});

test('a job that keeps failing becomes failed after maxAttempts', async () => {
  const { queue } = makeQueue({ retry: { maxAttempts: 3, baseDelayMs: 0 } });
  let calls = 0;
  queue.process('broken', async () => {
    calls += 1;
    throw new Error('upstream returned 500');
  });

  const job = queue.add('broken');
  queue.start();
  await queue.onIdle();

  const failed = queue.get(job.id);
  assert.equal(failed.state, 'failed');
  assert.equal(failed.attempts, 3);
  assert.equal(failed.lastError, 'upstream returned 500');
  assert.equal(calls, 3);
});

test('a delayed job does not run before its scheduled time', async () => {
  const { queue, scheduler } = makeQueue();
  const runs = [];
  queue.process('report', async () => runs.push(scheduler.now()));
  queue.start();

  const job = queue.add('report', null, { delayMs: 1000 });
  assert.equal(queue.get(job.id).state, 'delayed');
  assert.equal(queue.get(job.id).runAt, 1000);

  await scheduler.advance(999);
  assert.deepEqual(runs, []);
  await scheduler.advance(1);
  await queue.onIdle();

  assert.deepEqual(runs, [1000]);
  assert.equal(queue.get(job.id).state, 'completed');
});

test('a cancelled pending job is never executed', async () => {
  const { queue } = makeQueue({ concurrency: 1 });
  const gate = deferred();
  const ran = [];
  queue.process('task', async (job) => {
    ran.push(job.payload);
    if (job.payload === 'first') await gate.promise;
  });
  queue.start();

  const first = queue.add('task', 'first');
  const second = queue.add('task', 'second');

  assert.equal(queue.cancel(first.id), false, 'a running job cannot be cancelled');
  assert.equal(queue.cancel(second.id), true);
  gate.resolve();
  await queue.onIdle();

  assert.deepEqual(ran, ['first']);
  assert.equal(queue.get(second.id).state, 'cancelled');
  assert.equal(queue.get(first.id).state, 'completed');
});

test('lifecycle events are emitted in order', async () => {
  const { queue } = makeQueue({ retry: { maxAttempts: 2, baseDelayMs: 0 } });
  const log = recordEvents(queue);
  const states = [];
  queue.on('completed', (job) => states.push(job.state));
  let calls = 0;
  queue.process('task', async () => {
    calls += 1;
    if (calls === 1) throw new Error('first attempt fails');
  });

  const job = queue.add('task');
  queue.start();
  await queue.onIdle();

  assert.deepEqual(log, [`added:${job.id}`, `started:${job.id}`, `retrying:${job.id}`, `started:${job.id}`, `completed:${job.id}`]);
  assert.deepEqual(states, ['completed'], 'listeners see the job in its new state');
});

test('shutdown lets the running job finish and stops everything else', async () => {
  const { queue } = makeQueue({ concurrency: 1 });
  const gate = deferred();
  queue.process('task', async (job) => {
    if (job.payload === 'running') await gate.promise;
    return job.payload;
  });
  queue.start();
  const running = queue.add('task', 'running');
  const waiting = queue.add('task', 'waiting');

  let finished = false;
  const stopping = queue.shutdown().then(() => {
    finished = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(finished, false, 'shutdown waits for the in-flight job');

  gate.resolve();
  await stopping;

  assert.equal(queue.get(running.id).state, 'completed');
  assert.equal(queue.get(waiting.id).state, 'cancelled');
  assert.throws(() => queue.add('task', 'late'), QueueClosedError);
});
