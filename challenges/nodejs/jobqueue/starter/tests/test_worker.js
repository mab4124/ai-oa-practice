'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { WorkerPool, flush } = require('../src/index');
const { deferred, makeQueue } = require('./helpers');

test('the pool reports capacity according to its concurrency', () => {
  const pool = new WorkerPool({ concurrency: 2 });
  const never = () => new Promise(() => {});

  assert.equal(pool.hasCapacity(), true);
  pool.run(never);
  assert.equal(pool.hasCapacity(), true);
  pool.run(never);
  assert.equal(pool.hasCapacity(), false);
  assert.equal(pool.active, 2);
});

test('the pool becomes idle once every task has settled', async () => {
  const pool = new WorkerPool({ concurrency: 3 });
  const a = deferred();
  const b = deferred();
  pool.run(() => a.promise);
  pool.run(() => b.promise);

  let idle = false;
  const waiting = pool.whenIdle().then(() => {
    idle = true;
  });
  a.resolve();
  await flush();
  assert.equal(idle, false);
  b.reject(new Error('task errors do not reject the pool'));
  await waiting;

  assert.equal(pool.active, 0);
  assert.equal(pool.peak, 2);
});

test('the queue never runs more jobs at once than its concurrency', async () => {
  const { queue } = makeQueue({ concurrency: 2 });
  const gates = [];
  let active = 0;
  let maxActive = 0;
  queue.process('slow', async () => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    const gate = deferred();
    gates.push(gate);
    await gate.promise;
    active -= 1;
  });
  for (let i = 0; i < 5; i++) queue.add('slow', i);
  queue.start();

  await flush();
  assert.equal(active, 2);
  while (gates.length > 0) {
    gates.shift().resolve();
    await flush();
    assert.ok(active <= 2, `at most 2 jobs may run at once, saw ${active}`);
  }
  await queue.onIdle();

  assert.equal(maxActive, 2);
  assert.equal(queue.counts().completed, 5);
});

test('with concurrency 1 jobs run one after another in the order they were added', async () => {
  const { queue } = makeQueue({ concurrency: 1 });
  const order = [];
  queue.process('task', async (job) => {
    order.push(`start ${job.payload}`);
    await flush();
    order.push(`end ${job.payload}`);
  });
  for (const name of ['a', 'b', 'c']) queue.add('task', name);
  queue.start();
  await queue.onIdle();

  assert.deepEqual(order, ['start a', 'end a', 'start b', 'end b', 'start c', 'end c']);
});
