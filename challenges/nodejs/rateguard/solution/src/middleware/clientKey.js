'use strict';

/**
 * Client identification.
 *
 * A rate limiter is only as good as its notion of "the same client". The key generator
 * extracts an identifier from the request; `normalizeClientKey` turns it into the string
 * used as the storage key, or `undefined` when the request cannot be attributed to a
 * client at all.
 */

const IPV4_WITH_PORT = /^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/;
const BRACKETED_IPV6 = /^\[([^\]]+)\](?::\d+)?$/;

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
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : undefined;
  }
  if (typeof value !== 'string') return undefined;

  const trimmed = value.trim();
  if (trimmed === '') return undefined;

  const ipv4 = IPV4_WITH_PORT.exec(trimmed);
  if (ipv4) return ipv4[1];

  const ipv6 = BRACKETED_IPV6.exec(trimmed);
  if (ipv6) return ipv6[1];

  // Bare IPv6 addresses contain colons that are part of the address, not a port.
  return trimmed;
}

module.exports = { defaultKeyGenerator, normalizeClientKey };
