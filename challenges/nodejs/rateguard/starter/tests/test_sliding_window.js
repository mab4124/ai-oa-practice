'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { SlidingWindow } = require('../src/algorithms/slidingWindow');

function createDriver(options) {
  const window = new SlidingWindow(options);
  let state;
  return (now) => {
    const decision = window.take(state, now);
    state = decision.state;
    return decision;
  };
}

test('allows up to the limit within one window and then denies', () => {
  const take = createDriver({ limit: 3, windowMs: 1000 });

  const decisions = [take(0), take(100), take(200), take(300)];

  assert.deepEqual(decisions.map((d) => d.allowed), [true, true, true, false]);
  assert.deepEqual(decisions.map((d) => d.remaining), [2, 1, 0, 0]);
  assert.equal(decisions[0].limit, 3);
});

test('requests leave the window after windowMs', () => {
  const take = createDriver({ limit: 2, windowMs: 1000 });
  take(0);
  take(400);
  assert.equal(take(900).allowed, false);

  assert.equal(take(1001).allowed, true, 'the request made at t=0 is outside the window');
  assert.equal(take(1002).allowed, false, 'the requests from t=400 and t=1001 fill the window');
});

test('a request stops counting exactly windowMs after it was made', () => {
  const take = createDriver({ limit: 1, windowMs: 1000 });
  assert.equal(take(0).allowed, true);

  assert.equal(take(999).allowed, false);
  assert.equal(take(1000).allowed, true);
});

test('denied requests do not extend the lockout', () => {
  const take = createDriver({ limit: 1, windowMs: 1000 });
  take(0);

  for (let now = 100; now < 1000; now += 100) {
    assert.equal(take(now).allowed, false);
  }

  assert.equal(take(1000).allowed, true);
});

test('reports how long until the oldest request leaves the window', () => {
  const take = createDriver({ limit: 2, windowMs: 1000 });
  take(0);
  const second = take(300);

  const denied = take(500);

  assert.equal(second.retryAfterMs, 0);
  assert.equal(second.resetAfterMs, 1000);
  assert.equal(denied.allowed, false);
  assert.equal(denied.retryAfterMs, 500);
});
