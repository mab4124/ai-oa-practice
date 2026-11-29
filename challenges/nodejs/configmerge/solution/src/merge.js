'use strict';

/**
 * Deep merge of configuration layers. A later layer wins over an earlier one; nested
 * plain objects are merged key by key. See README.md, "Merging".
 */

// Keys that could reach an object's prototype. They are never copied.
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function isPlainObject(value) {
  if (typeof value !== 'object' || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** A deep copy of plain objects and arrays; any other value is returned as it is. */
function clone(value) {
  if (Array.isArray(value)) {
    return value.map(clone);
  }
  if (isPlainObject(value)) {
    const copy = {};
    for (const [key, item] of Object.entries(value)) {
      if (!UNSAFE_KEYS.has(key)) copy[key] = clone(item);
    }
    return copy;
  }
  return value;
}

/**
 * Merge `override` on top of `base` and return the merged value. Neither input is
 * modified and the result shares no plain objects or arrays with them.
 * @param {unknown} base
 * @param {unknown} override
 * @returns {unknown}
 */
function deepMerge(base, override) {
  if (override === undefined) {
    return clone(base);
  }
  if (!isPlainObject(base) || !isPlainObject(override)) {
    return clone(override);
  }
  const result = clone(base);
  for (const [key, value] of Object.entries(override)) {
    if (UNSAFE_KEYS.has(key) || value === undefined) continue;
    result[key] = deepMerge(result[key], value);
  }
  return result;
}

/**
 * Merge any number of layers, earliest first.
 * @param {...unknown} layers
 */
function mergeAll(...layers) {
  return layers.reduce((merged, layer) => deepMerge(merged, layer), {});
}

module.exports = { clone, deepMerge, isPlainObject, mergeAll };
