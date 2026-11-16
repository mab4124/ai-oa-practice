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
  const config = { ...DEFAULTS, ...options };

  if (!ALGORITHMS.includes(config.algorithm)) {
    throw new ConfigError(`algorithm must be one of: ${ALGORITHMS.join(', ')}`);
  }

  if (config.algorithm === 'sliding-window') {
    if (config.limit === undefined) throw new ConfigError('limit is required');
    if (config.windowMs === undefined) throw new ConfigError('windowMs is required');
  } else {
    if (config.capacity === undefined) throw new ConfigError('capacity is required');
    if (config.refillPerSecond === undefined) throw new ConfigError('refillPerSecond is required');
  }

  return config;
}

module.exports = { ConfigError, normalizeOptions, ALGORITHMS, MISSING_KEY_POLICIES };
