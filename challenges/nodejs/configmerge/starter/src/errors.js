'use strict';

/** Every problem with a configuration source is reported as a ConfigError. */
class ConfigError extends Error {
  /**
   * @param {string} message
   * @param {{ source?: string, path?: string }} [details]
   */
  constructor(message, details = {}) {
    super(message);
    this.name = 'ConfigError';
    this.source = details.source;
    this.path = details.path;
  }
}

module.exports = { ConfigError };
