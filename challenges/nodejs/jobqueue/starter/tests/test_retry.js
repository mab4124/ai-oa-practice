'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { RetryPolicy } = require('../src/index');
const { makeQueue } = require('./helpers');

test('retry delays grow exponentially and are capped', () => {
  const policy = new RetryPolicy({ baseDelayMs: 100, factor: 2, maxDelayMs: 1000 });

  assert.deepEqual([1, 2, 3, 4, 5, 6].map((n) => policy.delayFor(n)), [100, 200, 400, 800, 1000, 1000]);
});

test('shouldRetry counts the first attempt', () => {
  const policy = new RetryPolicy({ maxAttempts: 3 });

  assert.equal(policy.shouldRetry(1), true);
  assert.equal(policy.shouldRetry(2), true);
  assert.equal(policy.shouldRetry(3), false);
  assert.equal(policy.shouldRetry(1, 1), false, 'a per-job limit overrides the default');
});

test('the queue waits for the backoff delay before each retry', async () => {
  const { queue, scheduler } = makeQueue({ retry: { maxAttempts: 3, baseDelayMs: 100, factor: 3 } });
  const attemptsAt = [];
  const delays = [];
  queue.on('retrying', (_job, info) => delays.push(info.delayMs));
  queue.process('task', async () => {
    attemptsAt.push(scheduler.now());
    throw new Error('nope');
  });

  const job = queue.add('task');
  queue.start();
  await queue.onIdle();
  assert.deepEqual(attemptsAt, [0]);

  await scheduler.advance(99);
  assert.deepEqual(attemptsAt, [0], 'the retry must not run early');
  await scheduler.advance(1);
  await scheduler.advance(300);
  await queue.onIdle();

  assert.deepEqual(attemptsAt, [0, 100, 400]);
  assert.deepEqual(delays, [100, 300]);
  assert.equal(queue.get(job.id).state, 'failed');
});
