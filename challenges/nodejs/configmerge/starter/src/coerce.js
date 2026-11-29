'use strict';

/**
 * Environment variables are always strings. `coerce` turns one into the type the schema
 * declares for its key. See README.md, "Environment variables".
 */

const { ConfigError } = require('./errors');

const TYPES = ['string', 'number', 'boolean', 'list'];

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
      const value = Number.parseFloat(raw);
      if (Number.isNaN(value)) {
        throw new ConfigError(`${name}: "${raw}" is not a number`);
      }
      return value;
    }
    case 'boolean':
      return raw.trim().toLowerCase() !== 'false';
    case 'list':
      return raw.split(',');
    default:
      throw new ConfigError(`${name}: unknown type "${type}"`);
  }
}

module.exports = { TYPES, coerce };
