'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Router } = require('../src/index');
const { answer, request } = require('./helpers');

test('parameter values are URL-decoded', async () => {
  const router = new Router().get('/files/:name', answer('file'));

  const response = await request(router, 'GET', '/files/annual%20report%E2%9C%93.pdf');

  assert.equal(response.status, 200);
  assert.deepEqual(response.json().params, { name: 'annual report✓.pdf' });
});

test('malformed percent-encoding in a parameter is a 400', async () => {
  const router = new Router().get('/files/:name', answer('file'));

  const response = await request(router, 'GET', '/files/%E0%A4%A');

  assert.equal(response.status, 400);
  assert.equal(typeof response.json().error, 'string');
});

test('a parameter matches exactly one non-empty segment', async () => {
  const router = new Router().get('/users/:id', answer('user'));

  assert.equal((await request(router, 'GET', '/users')).status, 404);
  assert.equal((await request(router, 'GET', '/users/1/2')).status, 404);
  assert.equal((await request(router, 'GET', '/users//')).status, 404);
});

test('a wildcard also matches an empty rest of the path', async () => {
  const router = new Router().get('/static/*', answer('static'));

  const response = await request(router, 'GET', '/static');

  assert.equal(response.status, 200);
  assert.deepEqual(response.json().params, { '*': '' });
  assert.equal((await request(router, 'GET', '/other/static')).status, 404);
});

test('a wildcard is only allowed as the last segment', () => {
  assert.throws(() => new Router().get('/a/*/b', answer('x')), TypeError);
});

test('a pattern cannot repeat a parameter name', () => {
  assert.throws(() => new Router().get('/pairs/:id/:id', answer('x')), TypeError);
});

test('parameters win over a wildcard, static segments over both', async () => {
  for (const order of [['wild', 'param', 'static'], ['static', 'param', 'wild'], ['param', 'wild', 'static']]) {
    const router = new Router();
    const patterns = { wild: '/docs/*', param: '/docs/:page', static: '/docs/index' };
    for (const name of order) router.get(patterns[name], answer(name));

    assert.equal((await request(router, 'GET', '/docs/index')).json().route, 'static', order.join(','));
    assert.equal((await request(router, 'GET', '/docs/intro')).json().route, 'param', order.join(','));
    assert.equal((await request(router, 'GET', '/docs/guide/setup')).json().route, 'wild', order.join(','));
  }
});

test('specificity is decided at the first differing segment', async () => {
  const router = new Router().get('/:org/settings', answer('org-settings')).get('/teams/:id', answer('team'));

  assert.equal((await request(router, 'GET', '/teams/settings')).json().route, 'team');
  assert.equal((await request(router, 'GET', '/acme/settings')).json().route, 'org-settings');
});

test('equally specific routes match in registration order', async () => {
  const router = new Router().get('/items/:id', answer('first')).get('/items/:slug', answer('second'));

  const response = await request(router, 'GET', '/items/42');

  assert.equal(response.json().route, 'first');
  assert.deepEqual(response.json().params, { id: '42' });
});

test('an exact route wins over a wildcard that would capture nothing', async () => {
  const router = new Router().get('/assets/*', answer('wild')).get('/assets', answer('exact'));

  assert.equal((await request(router, 'GET', '/assets')).json().route, 'exact');
  assert.equal((await request(router, 'GET', '/assets/x')).json().route, 'wild');
});
