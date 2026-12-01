'use strict';

/**
 * Removes a trailing slash ("/users/" -> "/users"); the root path stays "/".
 * @param {string} path
 */
function normalizePath(path) {
  if (path.length > 1 && path.endsWith('/')) return path.slice(0, -1);
  return path;
}

/**
 * Compiles a route pattern into a matcher.
 *
 * Currently only static patterns such as "/health" or "/api/users" are supported:
 * the request path must be equal to the pattern.
 *
 * @param {string} pattern
 * @returns {{ pattern: string, match(path: string): Record<string, string> | null }}
 */
function compilePattern(pattern) {
  if (typeof pattern !== 'string' || !pattern.startsWith('/')) {
    throw new TypeError(`route pattern must start with "/": ${String(pattern)}`);
  }
  const normalized = normalizePath(pattern);
  return {
    pattern: normalized,
    match(path) {
      return path === normalized ? {} : null;
    },
  };
}

module.exports = { compilePattern, normalizePath };
