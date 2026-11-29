'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ConfigError, coerce, loadConfig } = require('../src');
const { makeSchema, writeJson } = require('./helpers');

function assertConfigError(fn, pattern) {
  assert.throws(fn, (error) => {
    assert.ok(error instanceof ConfigError, `expected a ConfigError, got ${error}`);
    if (pattern) assert.match(error.message, pattern);
    return true;
  });
}

test('only complete, finite decimal numbers are accepted', () => {
  for (const [raw, value] of [['0', 0], ['+7', 7], ['1e3', 1000], ['.5', 0.5], ['3.', 3], ['\t12\n', 12]]) {
    assert.equal(coerce(raw, 'number'), value, raw);
  }
  for (const raw of ['', '   ', '0x10', '1,5', '12px', 'Infinity', '-Infinity', 'NaN', '1e', '1e400', '--1']) {
    assertConfigError(() => coerce(raw, 'number', 'APP_N'), /APP_N/);
  }
});

test('anything that is not a documented boolean word is rejected', () => {
  assert.equal(coerce('  YES ', 'boolean'), true);
  assert.equal(coerce(' off', 'boolean'), false);
  for (const raw of ['', 'maybe', 'enabled', '2', 'tru', 'yes please']) {
    assertConfigError(() => coerce(raw, 'boolean', 'APP_DEBUG'), /APP_DEBUG/);
  }
});

test('lists drop empty items', () => {
  assert.deepEqual(coerce(' a, ,b ,, ', 'list'), ['a', 'b']);
  assert.deepEqual(coerce(',', 'list'), []);
  assert.deepEqual(coerce('single', 'list'), ['single']);
});

test('a bad environment value fails the load and names the variable', () => {
  assertConfigError(
    () => loadConfig({ schema: makeSchema(), env: { APP_SERVER__PORT: '80 80' } }),
    /APP_SERVER__PORT/,
  );
  assertConfigError(() => loadConfig({ schema: makeSchema(), env: { APP_DEBUG: 'sometimes' } }), /APP_DEBUG/);
});

test('environment lists and booleans arrive with the right types', () => {
  const config = loadConfig({
    schema: makeSchema(),
    env: { APP_FEATURES: 'search, beta,', APP_DEBUG: 'off', APP_SERVER__HOST: '', APP_UNKNOWN: 'x' },
  });

  assert.deepEqual(config.features, ['search', 'beta']);
  assert.equal(config.debug, false);
  assert.equal(config.server.host, 'localhost');
});

test('a file list replaces the default list and earlier file lists', () => {
  const schema = makeSchema();
  schema.features.default = ['metrics', 'tracing', 'search'];
  const base = writeJson('base.json', { features: ['beta', 'export'] });
  const local = writeJson('local.json', { features: ['beta'] });

  const config = loadConfig({ schema, files: [base, local], env: {} });

  assert.deepEqual(config.features, ['beta']);
  assert.deepEqual(schema.features.default, ['metrics', 'tracing', 'search']);
});

test('changing a loaded config never changes later loads or the schema', () => {
  const schema = makeSchema();
  schema.features.default = ['metrics'];

  const first = loadConfig({ schema, env: {} });
  first.features.push('hacked');
  first.server.port = 1;

  const second = loadConfig({ schema, env: {} });

  assert.deepEqual(second.features, ['metrics']);
  assert.equal(second.server.port, 8080);
  assert.deepEqual(schema.features.default, ['metrics']);
  assert.equal(schema.server.port.default, 8080);
});

test('file values are validated against the schema types', () => {
  const file = writeJson('types.json', { server: { port: '8080' } });

  assert.throws(() => loadConfig({ schema: makeSchema(), files: [file], env: {} }), (error) => {
    assert.ok(error instanceof ConfigError);
    assert.equal(error.path, 'server.port');
    return true;
  });
});

test('missing, invalid and non-object files are reported with their path', () => {
  const missing = '/nonexistent/configmerge/required.json';
  assertConfigError(() => loadConfig({ schema: makeSchema(), files: [missing], env: {} }), /required\.json/);

  const broken = writeJson('broken.json', '{ "server": ');
  assertConfigError(() => loadConfig({ schema: makeSchema(), files: [broken], env: {} }), /broken\.json/);

  const list = writeJson('list.json', '[1, 2]');
  assertConfigError(() => loadConfig({ schema: makeSchema(), files: [list], env: {} }), /list\.json/);
});

test('a malicious file cannot pollute prototypes through the loader', () => {
  try {
    const file = writeJson('evil.json', '{"__proto__": {"debug": true, "polluted": true}}');

    const config = loadConfig({ schema: makeSchema(), files: [file], env: {} });

    assert.equal({}.polluted, undefined);
    assert.equal(config.debug, false);
    assert.equal(Object.getPrototypeOf(config), Object.prototype);
  } finally {
    delete Object.prototype.polluted;
    delete Object.prototype.debug;
  }
});
