'use strict';

/**
 * Environment variables are always strings. `coerce` turns one into the type the schema
 * declares for its key. See README.md, "Environment variables".
 */

const { ConfigError } = require('./errors');

const TYPES = ['string', 'number', 'boolean', 'list'];

// A complete decimal number: optional sign, digits with an optional fraction, optional
// exponent. Hex, "Infinity", "NaN", "1,5" and trailing text are not numbers.
const DECIMAL = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const TRUE_WORDS = new Set(['true', '1', 'yes', 'on']);
const FALSE_WORDS = new Set(['false', '0', 'no', 'off']);

/**
 * @param {string} raw the variable's value
 * @param {'string' | 'number' | 'boolean' | 'list'} type
 * @param {string} [name] used in error messages
 */
function coerce(raw, type, name = 'value') {
  if (typeof raw !== 'string') {
    throw new ConfigError(`${name}: expected a string to coerce, got ${typeof raw}`);
  }
  switch (type) {
    case 'string':
      return raw;
    case 'number': {
      const text = raw.trim();
      const value = DECIMAL.test(text) ? Number(text) : Number.NaN;
      if (!Number.isFinite(value)) {
        throw new ConfigError(`${name}: "${raw}" is not a number`);
      }
      return value;
    }
    case 'boolean': {
      const text = raw.trim().toLowerCase();
      if (TRUE_WORDS.has(text)) return true;
      if (FALSE_WORDS.has(text)) return false;
      throw new ConfigError(`${name}: "${raw}" is not a boolean (use true/false, 1/0, yes/no or on/off)`);
    }
    case 'list':
      return raw
        .split(',')
        .map((item) => item.trim())
        .filter((item) => item !== '');
    default:
      throw new ConfigError(`${name}: unknown type "${type}"`);
  }
}

module.exports = { TYPES, coerce };
