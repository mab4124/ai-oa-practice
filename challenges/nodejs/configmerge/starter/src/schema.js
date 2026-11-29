'use strict';

/**
 * A schema is a nested object whose leaves are `{ type, default }` descriptors:
 *
 *   { server: { port: { type: 'number', default: 8080 } }, debug: { type: 'boolean', default: false } }
 */

const { ConfigError } = require('./errors');
const { TYPES } = require('./coerce');

function isLeaf(node) {
  return typeof node === 'object' && node !== null && typeof node.type === 'string';
}

/** Visit every leaf with its path (an array of keys). */
function forEachLeaf(schema, visit, path = []) {
  for (const [key, node] of Object.entries(schema)) {
    const here = [...path, key];
    if (isLeaf(node)) {
      if (!TYPES.includes(node.type)) {
        throw new ConfigError(`schema: ${here.join('.')} has unknown type "${node.type}"`, { path: here.join('.') });
      }
      visit(node, here);
    } else if (typeof node === 'object' && node !== null) {
      forEachLeaf(node, visit, here);
    } else {
      throw new ConfigError(`schema: ${here.join('.')} is neither a group nor a { type } leaf`, { path: here.join('.') });
    }
  }
}

/** The leaf descriptor at `path`, or undefined. */
function leafAt(schema, path) {
  let node = schema;
  for (const key of path) {
    if (typeof node !== 'object' || node === null || isLeaf(node) || !Object.hasOwn(node, key)) {
      return undefined;
    }
    node = node[key];
  }
  return isLeaf(node) ? node : undefined;
}

/** The configuration object made of every leaf's default. */
function defaultsFrom(schema) {
  const defaults = {};
  forEachLeaf(schema, (leaf, path) => {
    if (leaf.default === undefined) return;
    let target = defaults;
    for (const key of path.slice(0, -1)) {
      target[key] ??= {};
      target = target[key];
    }
    target[path[path.length - 1]] = leaf.default;
  });
  return defaults;
}

function matchesType(value, type) {
  switch (type) {
    case 'string':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'list':
      return Array.isArray(value) && value.every((item) => typeof item === 'string');
    default:
      return false;
  }
}

/**
 * Check a merged configuration against the schema: every value must have its leaf's type
 * and there must be no keys the schema does not know.
 */
function validate(config, schema, path = []) {
  for (const [key, value] of Object.entries(config)) {
    const here = [...path, key];
    const name = here.join('.');
    const node = Object.hasOwn(schema, key) ? schema[key] : undefined;
    if (node === undefined) {
      throw new ConfigError(`${name}: unknown setting`, { path: name });
    }
    if (isLeaf(node)) {
      if (!matchesType(value, node.type)) {
        throw new ConfigError(`${name}: expected ${node.type}, got ${JSON.stringify(value)}`, { path: name });
      }
    } else if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      validate(value, node, here);
    } else {
      throw new ConfigError(`${name}: expected a group of settings, got ${JSON.stringify(value)}`, { path: name });
    }
  }
}

module.exports = { defaultsFrom, forEachLeaf, isLeaf, leafAt, matchesType, validate };
