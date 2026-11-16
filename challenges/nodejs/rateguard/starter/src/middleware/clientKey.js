'use strict';

/**
 * Client identification.
 *
 * A rate limiter is only as good as its notion of "the same client". The key generator
 * extracts an identifier from the request; `normalizeClientKey` turns it into the string
 * used as the storage key, or `undefined` when the request cannot be attributed to a
 * client at all.
 */

/** Default identifier: the peer address as reported by the framework or the socket. */
function defaultKeyGenerator(req) {
  if (req.ip) return req.ip;
  if (req.socket && req.socket.remoteAddress) return req.socket.remoteAddress;
  return undefined;
}

/**
 * Normalise an identifier returned by a key generator.
 *
 *   - strings are trimmed; an empty string is not an identifier
 *   - finite numbers (for example a numeric user id) are converted to strings
 *   - an address with a port has the port removed, so one client connecting from several
 *     ports is still one client:  "203.0.113.9:51234"   -> "203.0.113.9"
 *                                 "[2001:db8::1]:443"   -> "2001:db8::1"
 *   - anything else (undefined, null, objects, NaN, ...) yields undefined
 *
 * @returns {string|undefined}
 */
function normalizeClientKey(value) {
  return String(value).trim().split(':')[0];
}

module.exports = { defaultKeyGenerator, normalizeClientKey };
