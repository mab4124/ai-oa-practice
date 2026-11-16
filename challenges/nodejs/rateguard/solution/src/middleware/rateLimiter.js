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

function toSeconds(ms) {
  return Math.max(0, Math.ceil(ms / 1000));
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

  function identify(req) {
    try {
      return normalizeClientKey(keyGenerator(req));
    } catch {
      // A key generator that throws has not identified anyone.
      return undefined;
    }
  }

  return function rateLimiter(req, res, next) {
    const key = identify(req);
    if (key === undefined) {
      if (config.onMissingKey === 'allow') {
        next();
        return;
      }
      // Never fall back to a shared bucket: one anonymous client must not be able to
      // exhaust the limit of every other anonymous client.
      sendJson(res, 400, { error: 'client_unidentified' });
      return;
    }

    const now = clock.now();
    const decision = algorithm.take(store.get(key), now);
    store.set(key, decision.state, now + algorithm.idleTtlMs());

    res.setHeader('RateLimit-Limit', String(decision.limit));
    res.setHeader('RateLimit-Remaining', String(decision.remaining));
    res.setHeader('RateLimit-Reset', String(toSeconds(decision.resetAfterMs)));

    if (decision.allowed) {
      next();
      return;
    }

    const retryAfter = Math.max(1, toSeconds(decision.retryAfterMs));
    res.setHeader('Retry-After', String(retryAfter));
    sendJson(res, config.statusCode, { error: 'rate_limited', retryAfter });
  };
}

module.exports = { createRateLimiter };
