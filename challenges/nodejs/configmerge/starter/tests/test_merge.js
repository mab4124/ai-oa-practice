'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { deepMerge, mergeAll } = require('../src');

test('merges nested objects key by key', () => {
  const merged = deepMerge(
    { server: { host: 'localhost', port: 8080 }, debug: false },
    { server: { port: 9090 } },
  );

  assert.deepEqual(merged, { server: { host: 'localhost', port: 9090 }, debug: false });
});

test('a later scalar or null replaces the earlier value', () => {
  const merged = mergeAll({ a: 1, b: 'x', c: { d: 1 } }, { a: 2 }, { b: null, c: null });

  assert.deepEqual(merged, { a: 2, b: null, c: null });
});

test('does not modify its inputs', () => {
  const base = { server: { host: 'localhost', port: 8080 } };
  const override = { server: { port: 9090 } };

  deepMerge(base, override);

  assert.deepEqual(base, { server: { host: 'localhost', port: 8080 } });
  assert.deepEqual(override, { server: { port: 9090 } });
});

test('arrays are replaced, not merged by index', () => {
  const merged = deepMerge({ features: ['search', 'beta', 'export'] }, { features: ['search'] });

  assert.deepEqual(merged, { features: ['search'] });
});

test('undefined values in a later layer are ignored', () => {
  const merged = deepMerge({ server: { port: 8080 } }, { server: { port: undefined } });

  assert.deepEqual(merged, { server: { port: 8080 } });
});
