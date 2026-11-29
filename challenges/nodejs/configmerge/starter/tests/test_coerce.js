'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ConfigError, coerce } = require('../src');

test('strings are kept exactly as they are', () => {
  assert.equal(coerce('  hello world ', 'string'), '  hello world ');
});

test('numbers are parsed', () => {
  assert.equal(coerce('8080', 'number'), 8080);
  assert.equal(coerce('-2.5', 'number'), -2.5);
  assert.equal(coerce(' 42 ', 'number'), 42);
});

test('a number with trailing text is rejected', () => {
  assert.throws(() => coerce('8080abc', 'number', 'APP_SERVER__PORT'), (error) => {
    assert.ok(error instanceof ConfigError);
    assert.match(error.message, /APP_SERVER__PORT/);
    return true;
  });
});

test('booleans accept the documented words in any case', () => {
  for (const raw of ['true', 'TRUE', '1', 'yes', 'On']) assert.equal(coerce(raw, 'boolean'), true, raw);
  for (const raw of ['false', 'False', '0', 'no', 'OFF']) assert.equal(coerce(raw, 'boolean'), false, raw);
});

test('lists are split at commas and trimmed', () => {
  assert.deepEqual(coerce('search, beta ,export', 'list'), ['search', 'beta', 'export']);
});
