'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ConfigError, loadConfig } = require('../src');
const { makeSchema, writeJson } = require('./helpers');

test('uses the schema defaults when there are no files or variables', () => {
  const config = loadConfig({ schema: makeSchema(), env: {} });

  assert.deepEqual(config, {
    server: { host: 'localhost', port: 8080 },
    database: { poolSize: 10 },
    features: [],
    debug: false,
  });
});

test('applies files in order and environment variables last', () => {
  const base = writeJson('base.json', { server: { host: '0.0.0.0', port: 8000 }, database: { url: 'postgres://db/app' } });
  const local = writeJson('local.json', { server: { port: 8001 } });

  const config = loadConfig({
    schema: makeSchema(),
    files: [base, local],
    env: { APP_SERVER__PORT: '9090', APP_DATABASE__POOL_SIZE: '20', OTHER_DEBUG: 'true' },
  });

  assert.deepEqual(config.server, { host: '0.0.0.0', port: 9090 });
  assert.deepEqual(config.database, { url: 'postgres://db/app', poolSize: 20 });
  assert.equal(config.debug, false);
});

test('rejects settings the schema does not know', () => {
  const file = writeJson('typo.json', { server: { prot: 9000 } });

  assert.throws(() => loadConfig({ schema: makeSchema(), files: [file], env: {} }), (error) => {
    assert.ok(error instanceof ConfigError);
    assert.equal(error.path, 'server.prot');
    return true;
  });
});

test('a second load of the same schema is not affected by the first', () => {
  const schema = makeSchema();
  const staging = writeJson('staging.json', { server: { host: 'staging.internal' } });

  const first = loadConfig({ schema, files: [staging], env: { APP_DEBUG: 'true' } });
  const second = loadConfig({ schema, env: {} });

  assert.equal(first.server.host, 'staging.internal');
  assert.equal(first.debug, true);
  assert.equal(second.server.host, 'localhost');
  assert.equal(second.debug, false);
});

test('an optional file that does not exist is skipped', () => {
  const config = loadConfig({
    schema: makeSchema(),
    files: [{ path: '/nonexistent/configmerge/local.json', optional: true }],
    env: {},
  });

  assert.equal(config.server.port, 8080);
});
