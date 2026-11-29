'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { deepMerge, mergeAll } = require('../src');

test('the result shares no nested objects or arrays with the inputs', () => {
  const base = { server: { tls: { enabled: false } }, features: ['a'], hosts: [{ name: 'x' }] };
  const override = { limits: { rps: 10 }, tags: ['t'] };

  const merged = deepMerge(base, override);
  merged.server.tls.enabled = true;
  merged.features.push('b');
  merged.hosts[0].name = 'changed';
  merged.limits.rps = 99;
  merged.tags.push('u');

  assert.deepEqual(base, { server: { tls: { enabled: false } }, features: ['a'], hosts: [{ name: 'x' }] });
  assert.deepEqual(override, { limits: { rps: 10 }, tags: ['t'] });
});

test('objects and arrays replace each other instead of merging', () => {
  assert.deepEqual(deepMerge({ a: [1, 2] }, { a: { x: 1 } }), { a: { x: 1 } });
  assert.deepEqual(deepMerge({ a: { x: 1 } }, { a: [3] }), { a: [3] });
  assert.deepEqual(deepMerge({ a: [1, 2, 3] }, { a: [] }), { a: [] });
  assert.deepEqual(deepMerge({ a: 'text' }, { a: { x: 1 } }), { a: { x: 1 } });
});

test('non-plain objects are values, not groups', () => {
  const when = new Date('2026-11-29T10:00:00Z');
  const merged = deepMerge({ startedAt: { year: 2025 } }, { startedAt: when });

  assert.ok(merged.startedAt instanceof Date);
  assert.equal(merged.startedAt.getTime(), when.getTime());
});

test('objects without a prototype are merged like object literals', () => {
  const base = Object.create(null);
  base.server = { port: 1 };
  base.server.host = 'h';

  assert.deepEqual({ ...deepMerge(base, { server: { port: 2 } }) }, { server: { port: 2, host: 'h' } });
});

test('mergeAll ignores undefined at every level and keeps the earliest layer intact', () => {
  const first = { a: { b: 1, c: 2 }, d: 3 };
  const merged = mergeAll(first, { a: { b: undefined } }, { d: undefined }, { a: { c: 4 } });

  assert.deepEqual(merged, { a: { b: 1, c: 4 }, d: 3 });
  assert.deepEqual(first, { a: { b: 1, c: 2 }, d: 3 });
});

test('__proto__, constructor and prototype keys never pollute prototypes', () => {
  try {
    const malicious = JSON.parse('{"__proto__": {"polluted": true}, "nested": {"constructor": {"prototype": {"polluted": true}}}}');

    const merged = deepMerge({ nested: {} }, malicious);

    assert.equal({}.polluted, undefined);
    assert.equal(Object.prototype.polluted, undefined);
    assert.equal(Object.getPrototypeOf(merged), Object.prototype);
    assert.equal(merged.polluted, undefined);
    assert.deepEqual(Object.keys(merged.nested), []);
  } finally {
    delete Object.prototype.polluted;
  }
});
