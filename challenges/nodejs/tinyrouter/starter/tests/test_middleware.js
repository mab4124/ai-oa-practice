'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { HttpError, Router } = require('../src/index');
const { request, tracer } = require('./helpers');

test('middleware runs before the handler and can pass state down', async () => {
  const router = new Router()
    .use(async (ctx, next) => {
      ctx.state.user = 'ada';
      await next();
    })
    .get('/me', (ctx) => ctx.json(200, { user: ctx.state.user }));

  const response = await request(router, 'GET', '/me');

  assert.deepEqual(response.json(), { user: 'ada' });
});

test('middleware wraps the handler in registration order', async () => {
  const log = [];
  const router = new Router()
    .use(tracer(log, 'first'))
    .use(tracer(log, 'second'))
    .get('/', (ctx) => {
      log.push('handler');
      ctx.text(200, 'home');
    });

  await request(router, 'GET', '/');

  assert.deepEqual(log, ['first:before', 'second:before', 'handler', 'second:after', 'first:after']);
});

test('code after next() sees the final response', async () => {
  const router = new Router()
    .use(async (ctx, next) => {
      await next();
      ctx.response.setHeader('x-status-seen', ctx.response.status);
    })
    .get('/created', (ctx) => ctx.json(201, { ok: true }));

  const response = await request(router, 'GET', '/created');

  assert.equal(response.getHeader('x-status-seen'), '201');
});

test('a middleware that does not call next() ends the request', async () => {
  let handlerRan = false;
  const router = new Router()
    .use((ctx) => {
      ctx.json(401, { error: 'login required' });
    })
    .get('/secret', (ctx) => {
      handlerRan = true;
      ctx.text(200, 'secret');
    });

  const response = await request(router, 'GET', '/secret');

  assert.equal(response.status, 401);
  assert.equal(handlerRan, false);
});

test('route middleware runs between global middleware and the handler', async () => {
  const log = [];
  const guard = async (ctx, next) => {
    if (ctx.headers.authorization !== 'secret') {
      ctx.json(403, { error: 'forbidden' });
      return;
    }
    await next();
  };
  const router = new Router()
    .use(tracer(log, 'global'))
    .get('/admin', tracer(log, 'route'), guard, (ctx) => {
      log.push('handler');
      ctx.text(200, 'admin');
    });

  const denied = await request(router, 'GET', '/admin');
  const allowed = await request(router, 'GET', '/admin', { authorization: 'secret' });

  assert.equal(denied.status, 403);
  assert.equal(allowed.status, 200);
  assert.deepEqual(log, [
    'global:before', 'route:before', 'route:after', 'global:after',
    'global:before', 'route:before', 'handler', 'route:after', 'global:after',
  ]);
});

test('errors become JSON responses without leaking details', async () => {
  const router = new Router()
    .get('/teapot', () => {
      throw new HttpError(418, 'I am a teapot');
    })
    .get('/crash', () => {
      throw new Error('database password is hunter2');
    });

  const teapot = await request(router, 'GET', '/teapot');
  const crash = await request(router, 'GET', '/crash');

  assert.equal(teapot.status, 418);
  assert.deepEqual(teapot.json(), { error: 'I am a teapot' });
  assert.equal(crash.status, 500);
  assert.deepEqual(crash.json(), { error: 'Internal Server Error' });
});
