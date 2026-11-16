'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createRateLimiter, createManualClock, createApp, ConfigError } = require('../src/index');
const { fakeReq, fakeRes, send } = require('./helpers');

function slidingLimiter(overrides = {}) {
  const clock = createManualClock();
  const limiter = createRateLimiter({ algorithm: 'sliding-window', limit: 2, windowMs: 60_000, clock, ...overrides });
  return { clock, limiter };
}

test('requests within the limit reach the handler with rate limit headers', () => {
  const { limiter } = slidingLimiter();

  const first = send(limiter, { ip: '203.0.113.5' });
  const second = send(limiter, { ip: '203.0.113.5' });

  assert.equal(first.passed, true);
  assert.equal(first.res.getHeader('RateLimit-Limit'), '2');
  assert.equal(first.res.getHeader('RateLimit-Remaining'), '1');
  assert.equal(first.res.getHeader('RateLimit-Reset'), '60', 'reset is reported in whole seconds');
  assert.equal(second.passed, true);
  assert.equal(second.res.getHeader('RateLimit-Remaining'), '0');
});

test('requests over the limit receive 429 with Retry-After', () => {
  const { limiter, clock } = slidingLimiter();
  send(limiter, { ip: '203.0.113.5' });
  clock.advance(10_000);
  send(limiter, { ip: '203.0.113.5' });
  clock.advance(5_000);

  const limited = send(limiter, { ip: '203.0.113.5' });

  assert.equal(limited.nextCalls, 0);
  assert.equal(limited.res.statusCode, 429);
  assert.equal(limited.res.getHeader('Retry-After'), '45', 'the first request leaves the window 45 s from now');
  assert.equal(limited.res.getHeader('RateLimit-Remaining'), '0');
  assert.deepEqual(limited.res.json(), { error: 'rate_limited', retryAfter: 45 });
});

test('different clients have independent limits', () => {
  const { limiter } = slidingLimiter({ limit: 1 });

  assert.equal(send(limiter, { ip: '203.0.113.5' }).passed, true);
  assert.equal(send(limiter, { ip: '203.0.113.5' }).passed, false);
  assert.equal(send(limiter, { ip: '198.51.100.7' }).passed, true);
});

test('IPv6 clients are limited independently of each other', () => {
  const { limiter } = slidingLimiter({ limit: 1 });

  assert.equal(send(limiter, { ip: '2001:db8::1' }).passed, true);
  assert.equal(send(limiter, { ip: '2001:db8::2' }).passed, true);
  assert.equal(send(limiter, { ip: '2001:db8::1' }).passed, false);
});

test('one client connecting from several ports shares a single limit', () => {
  const { limiter } = slidingLimiter({ limit: 1 });

  assert.equal(send(limiter, { remoteAddress: '203.0.113.9:51234' }).passed, true);
  assert.equal(send(limiter, { remoteAddress: '203.0.113.9:51999' }).passed, false);
});

test('a request without a client identifier is rejected with 400', () => {
  const { limiter } = slidingLimiter();

  const result = send(limiter, {});

  assert.equal(result.nextCalls, 0);
  assert.equal(result.res.statusCode, 400);
  assert.deepEqual(result.res.json(), { error: 'client_unidentified' });
});

test('a custom key generator decides who the client is', () => {
  const { limiter } = slidingLimiter({ limit: 1, keyGenerator: (req) => req.headers['x-api-key'] });

  assert.equal(send(limiter, { ip: '203.0.113.5', headers: { 'x-api-key': 'alpha' } }).passed, true);
  assert.equal(send(limiter, { ip: '198.51.100.7', headers: { 'x-api-key': 'alpha' } }).passed, false);
  assert.equal(send(limiter, { ip: '203.0.113.5', headers: { 'x-api-key': 'beta' } }).passed, true);
});

test('invalid configuration is rejected when the limiter is created', () => {
  const invalid = [
    { algorithm: 'leaky-bucket', limit: 5, windowMs: 1000 },
    { algorithm: 'sliding-window', windowMs: 1000 },
    { algorithm: 'sliding-window', limit: 0, windowMs: 1000 },
    { algorithm: 'sliding-window', limit: 5, windowMs: -1 },
    { algorithm: 'token-bucket', capacity: 5 },
    { algorithm: 'token-bucket', capacity: -2, refillPerSecond: 1 },
  ];

  for (const options of invalid) {
    assert.throws(() => createRateLimiter(options), ConfigError, JSON.stringify(options));
  }
});

test('behaviour stays correct across repeated bursts', () => {
  const clock = createManualClock();
  const limiter = createRateLimiter({ algorithm: 'token-bucket', capacity: 2, refillPerSecond: 1, clock });

  for (let cycle = 0; cycle < 4; cycle++) {
    const outcomes = [1, 2, 3, 4].map(() => send(limiter, { ip: '203.0.113.5' }).res.statusCode);
    assert.deepEqual(outcomes, [200, 200, 429, 429], `cycle ${cycle}`);
    clock.advance(2000);
  }
});

test('the demo app serves requests until the client is over its limit', () => {
  const clock = createManualClock();
  const app = createApp({ rateLimit: { algorithm: 'sliding-window', limit: 1, windowMs: 1000, clock } });

  const first = fakeRes();
  app(fakeReq({ remoteAddress: '203.0.113.5', url: '/status' }), first);
  const second = fakeRes();
  app(fakeReq({ remoteAddress: '203.0.113.5', url: '/status' }), second);

  assert.equal(first.statusCode, 200);
  assert.deepEqual(first.json(), { ok: true, path: '/status' });
  assert.equal(second.statusCode, 429);
});
