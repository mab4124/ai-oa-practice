'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { TokenBucket } = require('../src/algorithms/tokenBucket');
const { SlidingWindow } = require('../src/algorithms/slidingWindow');

function drive(algorithm) {
  let state;
  const take = (now) => {
    const decision = algorithm.take(state, now);
    state = decision.state;
    return decision;
  };
  take.state = () => state;
  return take;
}

test('token bucket keeps fractional tokens between requests', () => {
  const take = drive(new TokenBucket({ capacity: 2, refillPerSecond: 1 }));
  take(0);
  take(0);

  const half = take(500);
  assert.equal(half.allowed, false);
  assert.equal(half.retryAfterMs, 500);

  assert.equal(take(1000).allowed, true, 'two half-second refills add up to one token');
  assert.equal(take(1000).allowed, false);
});

test('token bucket retry time shrinks as the bucket refills', () => {
  const take = drive(new TokenBucket({ capacity: 1, refillPerSecond: 4 }));
  take(0);

  assert.equal(take(0).retryAfterMs, 250);
  assert.equal(take(100).retryAfterMs, 150);
  assert.equal(take(249).retryAfterMs, 1);
  assert.equal(take(250).allowed, true);
});

test('token bucket reports the time until it is full again', () => {
  const take = drive(new TokenBucket({ capacity: 4, refillPerSecond: 2 }));

  assert.equal(take(0).resetAfterMs, 500);
  assert.equal(take(0).resetAfterMs, 1000);
  const idle = take(10_000);
  assert.equal(idle.remaining, 3);
  assert.equal(idle.resetAfterMs, 500);
});

test('token bucket never reports negative remaining and survives a long denial streak', () => {
  const take = drive(new TokenBucket({ capacity: 2, refillPerSecond: 1 }));
  take(0);
  take(0);

  for (let i = 0; i < 50; i++) {
    const denied = take(0);
    assert.equal(denied.allowed, false);
    assert.equal(denied.remaining, 0);
    assert.equal(denied.retryAfterMs, 1000);
  }
  assert.ok(take.state().tokens >= 0, 'stored tokens must not go negative');
  assert.equal(take(2000).allowed, true);
  assert.equal(take(2000).allowed, true);
  assert.equal(take(2000).allowed, false);
});

test('token bucket ignores a clock that moves backwards', () => {
  const take = drive(new TokenBucket({ capacity: 1, refillPerSecond: 1 }));
  take(5000);

  const earlier = take(1000);

  assert.equal(earlier.allowed, false);
  assert.ok(take.state().tokens >= 0);
});

test('token bucket tolerates floating point refill amounts', () => {
  const take = drive(new TokenBucket({ capacity: 1, refillPerSecond: 3 }));
  take(0);

  assert.equal(take(333).allowed, false);
  assert.equal(take(334).allowed, true);
});

test('sliding window rolls continuously instead of resetting in blocks', () => {
  const take = drive(new SlidingWindow({ limit: 3, windowMs: 1000 }));
  take(0);
  take(400);
  take(800);

  assert.equal(take(1000).allowed, true, 't=0 has left the window');
  const denied = take(1200);
  assert.equal(denied.allowed, false);
  assert.equal(denied.retryAfterMs, 200, 't=400 leaves at 1400');
  assert.equal(take(1400).allowed, true);
});

test('sliding window state never grows beyond the limit', () => {
  const take = drive(new SlidingWindow({ limit: 3, windowMs: 1000 }));

  for (let now = 0; now < 900; now += 10) take(now);

  assert.equal(take.state().timestamps.length, 3);
  assert.deepEqual(take.state().timestamps, [0, 10, 20]);
});

test('sliding window reports remaining and reset accurately', () => {
  const take = drive(new SlidingWindow({ limit: 3, windowMs: 2000 }));

  const first = take(0);
  const second = take(500);
  assert.deepEqual([first.remaining, first.resetAfterMs], [2, 2000]);
  assert.deepEqual([second.remaining, second.resetAfterMs], [1, 2000]);

  take(600);
  const denied = take(1500);
  assert.equal(denied.remaining, 0);
  assert.equal(denied.retryAfterMs, 500);
  assert.equal(denied.resetAfterMs, 1100, 'the newest counted request (t=600) leaves at 2600');

  const recovered = take(2000);
  assert.equal(recovered.allowed, true);
  assert.equal(recovered.remaining, 0);
});

test('algorithms are pure: the previous state is not modified', () => {
  const bucket = new TokenBucket({ capacity: 3, refillPerSecond: 1 });
  const bucketState = Object.freeze({ tokens: 2, updatedAt: 0 });
  assert.deepEqual(bucket.take(bucketState, 0).state, { tokens: 1, updatedAt: 0 });
  assert.deepEqual(bucket.take(bucketState, 0).state, { tokens: 1, updatedAt: 0 });

  const window = new SlidingWindow({ limit: 3, windowMs: 1000 });
  const timestamps = Object.freeze([100, 200]);
  const windowState = Object.freeze({ timestamps });
  assert.deepEqual(window.take(windowState, 300).state.timestamps, [100, 200, 300]);
  assert.deepEqual(window.take(windowState, 300).state.timestamps, [100, 200, 300]);
  assert.deepEqual([...timestamps], [100, 200]);
});
