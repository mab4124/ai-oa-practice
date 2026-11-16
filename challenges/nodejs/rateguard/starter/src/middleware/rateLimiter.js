'use strict';

const { normalizeOptions } = require('../config');
const { systemClock } = require('../clock');
const { MemoryStore } = require('../storage/memoryStore');
const { TokenBucket } = require('../algorithms/tokenBucket');
const { SlidingWindow } = require('../algorithms/slidingWindow');
const { defaultKeyGenerator, normalizeClientKey } = require('./clientKey');

function createAlgorithm(config) {
  if (config.algorithm === 'token-bucket') {
    return new TokenBucket({ capacity: config.capacity, refillPerSecond: config.refillPerSecond });
  }
  return new SlidingWindow({ limit: config.limit, windowMs: config.windowMs });
}

function sendJson(res, statusCode, body) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
}

/**
 * Create connect-style middleware: `(req, res, next)`.
 *
 * The middleware is a thin HTTP adapter. It identifies the client, asks the configured
 * algorithm for a decision, persists the new state and translates the decision into
 * headers and, when the client is over its limit, an error response.
 *
 * See README.md for the exact response contract.
 */
function createRateLimiter(options) {
  const config = normalizeOptions(options);
  const algorithm = createAlgorithm(config);
  const store = config.store || new MemoryStore();
  const clock = config.clock || systemClock;
  const keyGenerator = config.keyGenerator || defaultKeyGenerator;

  return function rateLimiter(req, res, next) {
    const key = normalizeClientKey(keyGenerator(req)) || 'global';

    const now = clock.now();
    const decision = algorithm.take(store.get(key), now);
    store.set(key, decision.state, now + algorithm.idleTtlMs());

    res.setHeader('RateLimit-Limit', String(decision.limit));
    res.setHeader('RateLimit-Remaining', String(decision.remaining));
    res.setHeader('RateLimit-Reset', String(decision.resetAfterMs));

    if (decision.allowed) {
      next();
      return;
    }

    sendJson(res, config.statusCode, { error: 'rate_limited' });
  };
}

module.exports = { createRateLimiter };
