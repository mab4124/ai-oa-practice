'use strict';

/**
 * Option validation. `createRateLimiter` calls `normalizeOptions` once, when the
 * middleware is created, so that a misconfigured limiter fails at start-up instead of
 * silently letting traffic through (or blocking it) at request time.
 */

class ConfigError extends TypeError {
  constructor(message) {
    super(message);
    this.name = 'ConfigError';
  }
}

const ALGORITHMS = ['sliding-window', 'token-bucket'];
const MISSING_KEY_POLICIES = ['reject', 'allow'];

const DEFAULTS = {
  algorithm: 'sliding-window',
  statusCode: 429,
  onMissingKey: 'reject',
};

function requirePositiveInteger(config, name) {
  const value = config[name];
  if (value === undefined) throw new ConfigError(`${name} is required`);
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new ConfigError(`${name} must be a positive integer`);
  }
}

function requirePositiveNumber(config, name) {
  const value = config[name];
  if (value === undefined) throw new ConfigError(`${name} is required`);
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new ConfigError(`${name} must be a positive number`);
  }
}

/**
 * Validate user options and fill in defaults.
 *
 * Options
 *   algorithm        'sliding-window' (default) or 'token-bucket'
 *   limit            sliding-window: max requests per window (positive integer)
 *   windowMs         sliding-window: window length in ms (positive finite number)
 *   capacity         token-bucket: bucket size (positive integer)
 *   refillPerSecond  token-bucket: tokens added per second (positive finite number)
 *   keyGenerator     optional function (req) => string | number identifying the client
 *   onMissingKey     'reject' (default) or 'allow'
 *   statusCode       status for limited requests, integer 400-599 (default 429)
 *   store            optional object with get(key) and set(key, state, expiresAt)
 *   clock            optional object with now() returning milliseconds
 *
 * @returns a new, validated options object
 * @throws {ConfigError} when an option is missing or invalid
 */
function normalizeOptions(options = {}) {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new ConfigError('options must be an object');
  }
  const config = { ...DEFAULTS, ...options };

  if (!ALGORITHMS.includes(config.algorithm)) {
    throw new ConfigError(`algorithm must be one of: ${ALGORITHMS.join(', ')}`);
  }

  if (config.algorithm === 'sliding-window') {
    requirePositiveInteger(config, 'limit');
    requirePositiveNumber(config, 'windowMs');
  } else {
    requirePositiveInteger(config, 'capacity');
    requirePositiveNumber(config, 'refillPerSecond');
  }

  if (config.keyGenerator !== undefined && typeof config.keyGenerator !== 'function') {
    throw new ConfigError('keyGenerator must be a function');
  }
  if (!MISSING_KEY_POLICIES.includes(config.onMissingKey)) {
    throw new ConfigError(`onMissingKey must be one of: ${MISSING_KEY_POLICIES.join(', ')}`);
  }
  if (!Number.isInteger(config.statusCode) || config.statusCode < 400 || config.statusCode > 599) {
    throw new ConfigError('statusCode must be an integer between 400 and 599');
  }
  if (config.store !== undefined) {
    const { store } = config;
    if (store === null || typeof store.get !== 'function' || typeof store.set !== 'function') {
      throw new ConfigError('store must implement get(key) and set(key, state, expiresAt)');
    }
  }
  if (config.clock !== undefined && (config.clock === null || typeof config.clock.now !== 'function')) {
    throw new ConfigError('clock must implement now()');
  }

  return config;
}

module.exports = { ConfigError, normalizeOptions, ALGORITHMS, MISSING_KEY_POLICIES };
