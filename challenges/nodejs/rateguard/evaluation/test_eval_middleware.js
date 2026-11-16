'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createRateLimiter, createManualClock, ConfigError, MemoryStore, normalizeClientKey, normalizeOptions } = require('../src/index');
const { send } = require('./helpers');

function limiterWith(options) {
  const clock = createManualClock();
  const store = new MemoryStore();
  const limiter = createRateLimiter({ clock, store, ...options });
  return { clock, store, limiter };
}

test('Retry-After is rounded up and is never less than one second', () => {
  const { limiter, clock } = limiterWith({ algorithm: 'token-bucket', capacity: 1, refillPerSecond: 4 });
  send(limiter, { ip: '203.0.113.5' });
  clock.advance(100);

  const limited = send(limiter, { ip: '203.0.113.5' });

  assert.equal(limited.res.statusCode, 429);
  assert.equal(limited.res.getHeader('Retry-After'), '1');
  assert.equal(limited.res.json().retryAfter, 1);
});

test('RateLimit-Reset is rounded up to whole seconds', () => {
  const { limiter, clock } = limiterWith({ algorithm: 'sliding-window', limit: 5, windowMs: 1500 });

  assert.equal(send(limiter, { ip: '203.0.113.5' }).res.getHeader('RateLimit-Reset'), '2');
  clock.advance(1499);
  assert.equal(send(limiter, { ip: '203.0.113.5' }).res.getHeader('RateLimit-Reset'), '2');
});

test('a limited response carries the full contract and never reaches the handler', () => {
  const { limiter } = limiterWith({ algorithm: 'sliding-window', limit: 1, windowMs: 30_000, statusCode: 503 });
  send(limiter, { ip: '203.0.113.5' });

  const limited = send(limiter, { ip: '203.0.113.5' });

  assert.equal(limited.nextCalls, 0);
  assert.equal(limited.res.statusCode, 503);
  assert.equal(limited.res.ended, true);
  assert.equal(limited.res.getHeader('Content-Type'), 'application/json');
  assert.equal(limited.res.getHeader('RateLimit-Limit'), '1');
  assert.equal(limited.res.getHeader('RateLimit-Remaining'), '0');
  assert.equal(limited.res.getHeader('RateLimit-Reset'), '30');
  assert.equal(limited.res.getHeader('Retry-After'), '30');
  assert.deepEqual(limited.res.json(), { error: 'rate_limited', retryAfter: 30 });
});

test('allowed responses do not carry Retry-After and call the handler exactly once', () => {
  const { limiter } = limiterWith({ algorithm: 'token-bucket', capacity: 2, refillPerSecond: 1 });

  const allowed = send(limiter, { ip: '203.0.113.5' });

  assert.equal(allowed.nextCalls, 1);
  assert.equal(allowed.res.ended, false);
  assert.equal(allowed.res.hasHeader('Retry-After'), false);
  assert.equal(allowed.res.getHeader('RateLimit-Limit'), '2');
  assert.equal(allowed.res.getHeader('RateLimit-Remaining'), '1');
  assert.equal(allowed.res.getHeader('RateLimit-Reset'), '1');
});

test('unidentified requests never share a bucket with anyone', () => {
  const { limiter, store } = limiterWith({ algorithm: 'sliding-window', limit: 1, windowMs: 60_000, keyGenerator: (req) => req.headers['x-api-key'] });

  for (const key of [undefined, null, '', '   ', {}, Number.NaN]) {
    const result = send(limiter, { headers: { 'x-api-key': key } });
    assert.equal(result.res.statusCode, 400, `key ${String(key)}`);
    assert.equal(result.nextCalls, 0);
    assert.equal(result.res.hasHeader('RateLimit-Limit'), false);
  }
  assert.equal(store.size, 0, 'unidentified requests must not create state');

  // Clients whose real identifier happens to look like a fallback are unaffected.
  for (const key of ['global', 'undefined', 'null']) {
    assert.equal(send(limiter, { headers: { 'x-api-key': key } }).passed, true, key);
  }
});

test('a key generator that throws is treated as an unidentified client', () => {
  const { limiter } = limiterWith({
    algorithm: 'sliding-window',
    limit: 1,
    windowMs: 1000,
    keyGenerator: () => {
      throw new Error('session store unavailable');
    },
  });

  const result = send(limiter, { ip: '203.0.113.5' });

  assert.equal(result.res.statusCode, 400);
  assert.equal(result.nextCalls, 0);
});

test('onMissingKey "allow" lets unidentified requests through without limiting them', () => {
  const { limiter, store } = limiterWith({ algorithm: 'sliding-window', limit: 1, windowMs: 1000, onMissingKey: 'allow' });

  for (let i = 0; i < 5; i++) {
    const result = send(limiter, {});
    assert.equal(result.passed, true);
    assert.equal(result.res.hasHeader('RateLimit-Limit'), false);
  }
  assert.equal(store.size, 0);
});

test('client keys are normalised without merging distinct clients', () => {
  assert.equal(normalizeClientKey('203.0.113.9:51234'), '203.0.113.9');
  assert.equal(normalizeClientKey('  203.0.113.9  '), '203.0.113.9');
  assert.equal(normalizeClientKey('[2001:db8::1]:443'), '2001:db8::1');
  assert.equal(normalizeClientKey('[2001:db8::1]'), '2001:db8::1');
  assert.equal(normalizeClientKey('2001:db8::1'), '2001:db8::1');
  assert.equal(normalizeClientKey('::ffff:203.0.113.9'), '::ffff:203.0.113.9');
  assert.equal(normalizeClientKey('user:alice'), 'user:alice');
  assert.equal(normalizeClientKey(42), '42');
  assert.equal(normalizeClientKey(''), undefined);
  assert.equal(normalizeClientKey(undefined), undefined);
  assert.equal(normalizeClientKey(null), undefined);
  assert.equal(normalizeClientKey({}), undefined);
  assert.equal(normalizeClientKey(Number.POSITIVE_INFINITY), undefined);
});

test('numeric and namespaced identifiers are tracked per client', () => {
  const { limiter } = limiterWith({ algorithm: 'sliding-window', limit: 1, windowMs: 1000, keyGenerator: (req) => req.headers.user });

  assert.equal(send(limiter, { headers: { user: 42 } }).passed, true);
  assert.equal(send(limiter, { headers: { user: '42' } }).passed, false);
  assert.equal(send(limiter, { headers: { user: 'tenant:a' } }).passed, true);
  assert.equal(send(limiter, { headers: { user: 'tenant:b' } }).passed, true);
  assert.equal(send(limiter, { headers: { user: 'tenant:a' } }).passed, false);
});

test('invalid option values are rejected with ConfigError', () => {
  const base = { algorithm: 'sliding-window', limit: 5, windowMs: 1000 };
  const bucket = { algorithm: 'token-bucket', capacity: 5, refillPerSecond: 1 };
  const invalid = [
    { ...base, limit: '10' },
    { ...base, limit: 1.5 },
    { ...base, limit: Number.NaN },
    { ...base, windowMs: 0 },
    { ...base, windowMs: Number.POSITIVE_INFINITY },
    { ...base, windowMs: '1000' },
    { ...bucket, capacity: 0 },
    { ...bucket, capacity: 2.5 },
    { ...bucket, refillPerSecond: 0 },
    { ...bucket, refillPerSecond: -1 },
    { ...base, keyGenerator: 'ip' },
    { ...base, onMissingKey: 'share' },
    { ...base, statusCode: 200 },
    { ...base, statusCode: '429' },
    { ...base, store: {} },
    { ...base, clock: {} },
  ];

  for (const options of invalid) {
    assert.throws(() => createRateLimiter(options), ConfigError, JSON.stringify(options));
  }
  assert.throws(() => createRateLimiter(null), ConfigError);
  assert.ok(new ConfigError('x') instanceof TypeError);
});

test('valid options are accepted and defaults are filled in', () => {
  const config = normalizeOptions({ limit: 10, windowMs: 60_000 });

  assert.equal(config.algorithm, 'sliding-window');
  assert.equal(config.statusCode, 429);
  assert.equal(config.onMissingKey, 'reject');
  assert.doesNotThrow(() => createRateLimiter({ algorithm: 'token-bucket', capacity: 1, refillPerSecond: 0.1 }));
});

test('state is stored per client and expires once it is no longer meaningful', () => {
  const { limiter, store, clock } = limiterWith({ algorithm: 'sliding-window', limit: 2, windowMs: 1000 });
  send(limiter, { ip: '203.0.113.5' });
  send(limiter, { ip: '198.51.100.7' });
  clock.advance(600);
  send(limiter, { ip: '198.51.100.7' });

  assert.equal(store.size, 2);
  clock.advance(400);
  assert.equal(store.prune(clock.now()), 1, 'only the client idle for a full window is forgotten');
  assert.equal(store.size, 1);
});

test('limiters sharing a store share limits; separate stores are independent', () => {
  const clock = createManualClock();
  const shared = new MemoryStore();
  const options = { algorithm: 'sliding-window', limit: 1, windowMs: 1000, clock };
  const a = createRateLimiter({ ...options, store: shared });
  const b = createRateLimiter({ ...options, store: shared });
  const c = createRateLimiter(options);

  assert.equal(send(a, { ip: '203.0.113.5' }).passed, true);
  assert.equal(send(b, { ip: '203.0.113.5' }).passed, false);
  assert.equal(send(c, { ip: '203.0.113.5' }).passed, true);
});
