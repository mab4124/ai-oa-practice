'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { TokenBucket } = require('../src/algorithms/tokenBucket');

/** Drive a bucket through a sequence of takes, threading the state for us. */
function createDriver(options) {
  const bucket = new TokenBucket(options);
  let state;
  return (now) => {
    const decision = bucket.take(state, now);
    state = decision.state;
    return decision;
  };
}

test('allows a burst up to capacity and then denies', () => {
  const take = createDriver({ capacity: 3, refillPerSecond: 1 });

  const decisions = [take(0), take(0), take(0), take(0)];

  assert.deepEqual(decisions.map((d) => d.allowed), [true, true, true, false]);
  assert.deepEqual(decisions.map((d) => d.remaining), [2, 1, 0, 0]);
  assert.equal(decisions[0].limit, 3);
});

test('refills tokens as time passes', () => {
  const take = createDriver({ capacity: 2, refillPerSecond: 2 });
  take(0);
  take(0);

  assert.equal(take(500).allowed, true, 'one token is back after 500 ms at 2 tokens/s');
  assert.equal(take(500).allowed, false);
});

test('never holds more than capacity tokens', () => {
  const take = createDriver({ capacity: 2, refillPerSecond: 1 });
  take(0);

  const oneHour = 60 * 60 * 1000;
  const afterIdle = [take(oneHour), take(oneHour), take(oneHour)];

  assert.deepEqual(afterIdle.map((d) => d.allowed), [true, true, false]);
});

test('a denied request does not consume a token', () => {
  const take = createDriver({ capacity: 1, refillPerSecond: 1 });
  assert.equal(take(0).allowed, true);

  for (let i = 0; i < 3; i++) assert.equal(take(0).allowed, false);

  assert.equal(take(1000).allowed, true, 'one second refills the single token regardless of earlier denials');
});

test('reports how long to wait for the next token', () => {
  const take = createDriver({ capacity: 1, refillPerSecond: 0.5 });
  assert.equal(take(0).retryAfterMs, 0);

  assert.equal(take(0).retryAfterMs, 2000);
  assert.equal(take(500).retryAfterMs, 1500);
});
