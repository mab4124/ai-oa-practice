'use strict';

const { createRateLimiter } = require('./middleware/rateLimiter');
const { defaultKeyGenerator, normalizeClientKey } = require('./middleware/clientKey');
const { TokenBucket } = require('./algorithms/tokenBucket');
const { SlidingWindow } = require('./algorithms/slidingWindow');
const { MemoryStore } = require('./storage/memoryStore');
const { ConfigError, normalizeOptions } = require('./config');
const { systemClock, createManualClock } = require('./clock');
const { createApp } = require('./app');

module.exports = {
  ConfigError,
  MemoryStore,
  SlidingWindow,
  TokenBucket,
  createApp,
  createManualClock,
  createRateLimiter,
  defaultKeyGenerator,
  normalizeClientKey,
  normalizeOptions,
  systemClock,
};
