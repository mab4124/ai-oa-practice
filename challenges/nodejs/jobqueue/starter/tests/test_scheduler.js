'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ManualScheduler } = require('../src/index');
const { makeQueue } = require('./helpers');

test('the manual scheduler fires timers in due order', async () => {
  const scheduler = new ManualScheduler();
  const fired = [];
  scheduler.schedule(300, () => fired.push(`c@${scheduler.now()}`));
  scheduler.schedule(100, () => fired.push(`a@${scheduler.now()}`));
  scheduler.schedule(100, () => fired.push(`b@${scheduler.now()}`));

  await scheduler.advance(250);
  assert.deepEqual(fired, ['a@100', 'b@100']);
  assert.equal(scheduler.now(), 250);
  await scheduler.advance(50);
  assert.deepEqual(fired, ['a@100', 'b@100', 'c@300']);
});

test('a cancelled timer never fires', async () => {
  const scheduler = new ManualScheduler();
  let fired = false;
  const handle = scheduler.schedule(10, () => {
    fired = true;
  });

  scheduler.cancel(handle);
  scheduler.cancel(handle);
  await scheduler.advance(100);

  assert.equal(fired, false);
  assert.equal(scheduler.pending(), 0);
});

test('jobs record times from the injected scheduler', async () => {
  const { queue, scheduler } = makeQueue();
  await scheduler.advance(5000);
  queue.process('task', async () => 'done');

  const job = queue.add('task');
  queue.start();
  await queue.onIdle();

  const done = queue.get(job.id);
  assert.equal(done.createdAt, 5000);
  assert.equal(done.startedAt, 5000);
  assert.equal(done.finishedAt, 5000);
});
