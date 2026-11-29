'use strict';

/**
 * Map environment variables onto schema paths:
 *
 *   APP_SERVER__PORT=9090        -> server.port = 9090
 *   APP_DATABASE__POOL_SIZE=20   -> database.poolSize = 20
 */

const { ConfigError } = require('./errors');
const { coerce } = require('./coerce');
const { leafAt } = require('./schema');

/** `POOL_SIZE` -> `poolSize` */
function segmentToKey(segment) {
  return segment.toLowerCase().replace(/_([a-z0-9])/g, (_, char) => char.toUpperCase());
}

/** The schema path for a variable name, or undefined if it lacks the prefix. */
function pathForVariable(name, prefix) {
  if (!name.startsWith(prefix) || name.length === prefix.length) return undefined;
  const segments = name.slice(prefix.length).split('__');
  if (segments.some((segment) => segment === '')) return undefined;
  return segments.map(segmentToKey);
}

/**
 * Build a configuration layer from `env` for the keys in `schema`.
 * @param {Record<string, string | undefined>} env
 * @param {object} schema
 * @param {string} prefix
 */
function fromEnv(env, schema, prefix) {
  const layer = {};
  for (const name of Object.keys(env).sort()) {
    const raw = env[name];
    if (raw === undefined || raw === '') continue;
    const path = pathForVariable(name, prefix);
    if (!path) continue;
    const leaf = leafAt(schema, path);
    if (!leaf) continue;
    let value;
    try {
      value = coerce(raw, leaf.type, name);
    } catch (error) {
      throw new ConfigError(error.message, { source: 'env', path: path.join('.') });
    }
    let target = layer;
    for (const key of path.slice(0, -1)) {
      target[key] ??= {};
      target = target[key];
    }
    target[path[path.length - 1]] = value;
  }
  return layer;
}

module.exports = { fromEnv, pathForVariable, segmentToKey };
