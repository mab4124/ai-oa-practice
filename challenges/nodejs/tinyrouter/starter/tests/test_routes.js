'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Router } = require('../src/index');
const { answer, request } = require('./helpers');

test('a static route answers with its handler', async () => {
  const router = new Router().get('/health', (ctx) => ctx.text(200, 'ok'));

  const response = await request(router, 'GET', '/health');

  assert.equal(response.status, 200);
  assert.equal(response.body, 'ok');
  assert.equal(response.getHeader('Content-Type'), 'text/plain; charset=utf-8');
});

test('an unknown path is a 404 JSON error', async () => {
  const router = new Router().get('/health', answer('health'));

  const response = await request(router, 'GET', '/nope');

  assert.equal(response.status, 404);
  assert.deepEqual(response.json(), { error: 'Not Found' });
});

test('a trailing slash and the query string do not affect matching', async () => {
  const router = new Router().get('/search', (ctx) => ctx.json(200, ctx.query));

  const response = await request(router, 'GET', '/search/?q=router&page=2');

  assert.equal(response.status, 200);
  assert.deepEqual(response.json(), { q: 'router', page: '2' });
});

test('a path parameter captures one segment', async () => {
  const router = new Router().get('/users/:id', answer('user'));

  const response = await request(router, 'GET', '/users/42');

  assert.equal(response.status, 200);
  assert.deepEqual(response.json(), { route: 'user', params: { id: '42' } });
});

test('a pattern can have several parameters', async () => {
  const router = new Router().get('/repos/:owner/:repo/issues/:number', answer('issue'));

  const response = await request(router, 'GET', '/repos/acme/widgets/issues/7');

  assert.equal(response.status, 200);
  assert.deepEqual(response.json().params, { owner: 'acme', repo: 'widgets', number: '7' });
});

test('a trailing wildcard captures the rest of the path', async () => {
  const router = new Router().get('/static/*', answer('static'));

  const response = await request(router, 'GET', '/static/css/site.css');

  assert.equal(response.status, 200);
  assert.deepEqual(response.json().params, { '*': 'css/site.css' });
});

test('a static segment wins over a parameter whatever the registration order', async () => {
  const router = new Router().get('/users/:id', answer('by-id')).get('/users/me', answer('me'));

  assert.equal((await request(router, 'GET', '/users/me')).json().route, 'me');
  assert.equal((await request(router, 'GET', '/users/7')).json().route, 'by-id');
});

test('a known path with the wrong method is a 405 with an Allow header', async () => {
  const router = new Router().get('/items', answer('list')).post('/items', answer('create'));

  const response = await request(router, 'DELETE', '/items');

  assert.equal(response.status, 405);
  assert.equal(response.getHeader('allow'), 'GET, POST');
  assert.deepEqual(response.json(), { error: 'Method Not Allowed' });
});

test('patterns must start with a slash', () => {
  assert.throws(() => new Router().get('users', answer('x')), TypeError);
});
