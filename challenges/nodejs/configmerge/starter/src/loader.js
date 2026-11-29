'use strict';

const { ConfigError } = require('./errors');
const { fromEnv } = require('./env');
const { loadJsonFile } = require('./file');
const { mergeAll } = require('./merge');
const { defaultsFrom, validate } = require('./schema');

// Building the defaults walks the whole schema, so it is done once per schema.
const defaultsCache = new WeakMap();

function cachedDefaults(schema) {
  if (!defaultsCache.has(schema)) {
    defaultsCache.set(schema, defaultsFrom(schema));
  }
  return defaultsCache.get(schema);
}

/**
 * Load a configuration: schema defaults, then each file in order, then environment
 * variables. Later layers win.
 *
 * @param {object} options
 * @param {object} options.schema
 * @param {Array<string | { path: string, optional?: boolean }>} [options.files]
 * @param {Record<string, string | undefined>} [options.env]
 * @param {string} [options.prefix]
 */
function loadConfig({ schema, files = [], env = process.env, prefix = 'APP_' }) {
  if (typeof schema !== 'object' || schema === null) {
    throw new ConfigError('loadConfig: a schema is required');
  }
  const fileLayers = files.map((file) =>
    typeof file === 'string' ? loadJsonFile(file) : loadJsonFile(file.path, { optional: file.optional }),
  );
  const config = mergeAll(cachedDefaults(schema), ...fileLayers, fromEnv(env, schema, prefix));
  validate(config, schema);
  return config;
}

module.exports = { loadConfig };
