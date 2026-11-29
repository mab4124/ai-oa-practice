'use strict';

/**
 * Deep merge of configuration layers. A later layer wins over an earlier one; nested
 * plain objects are merged key by key. See README.md, "Merging".
 */

function isPlainObject(value) {
  return typeof value === 'object' && value !== null;
}

/**
 * Merge `override` on top of `base` and return the merged value.
 * @param {unknown} base
 * @param {unknown} override
 * @returns {unknown}
 */
function deepMerge(base, override) {
  if (!isPlainObject(override)) {
    return override;
  }
  const target = isPlainObject(base) ? base : {};
  for (const [key, value] of Object.entries(override)) {
    target[key] = isPlainObject(value) && isPlainObject(target[key]) ? deepMerge(target[key], value) : value;
  }
  return target;
}

/**
 * Merge any number of layers, earliest first.
 * @param {...unknown} layers
 */
function mergeAll(...layers) {
  return layers.reduce((merged, layer) => deepMerge(merged, layer), {});
}

module.exports = { deepMerge, isPlainObject, mergeAll };
