'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { HttpError, Router } = require('../src/index');
const { answer, request, tracer } = require('./helpers');

test('the Allow header lists every method of the matching routes once, sorted', async () => {
  const router = new Router()
    .put('/orders/:id', answer('replace'))
    .get('/orders/:id', answer('show'))
    .delete('/orders/:id', answer('remove'))
    .get('/orders/:id', answer('duplicate'))
    .post('/orders', answer('create'));

  const response = await request(router, 'POST', '/orders/9');

  assert.equal(response.status, 405);
  assert.equal(response.getHeader('allow'), 'DELETE, GET, PUT');
});

test('a path no route matches stays a 404 whatever the method', async () => {
  const router = new Router().get('/orders/:id', answer('show'));

  const response = await request(router, 'PATCH', '/invoices/9');

  assert.equal(response.status, 404);
  assert.equal(response.getHeader('allow'), undefined);
});

test('global middleware also wraps 404 and 405 responses', async () => {
  const seen = [];
  const router = new Router()
    .use(async (ctx, next) => {
      await next();
      seen.push(`${ctx.method} ${ctx.path} ${ctx.response.status}`);
    })
    .get('/ok', answer('ok'));

  await request(router, 'GET', '/ok');
  await request(router, 'GET', '/missing');
  await request(router, 'POST', '/ok');

  assert.deepEqual(seen, ['GET /ok 200', 'GET /missing 404', 'POST /ok 405']);
});

test('route middleware sees the route parameters', async () => {
  const router = new Router().get(
    '/accounts/:id',
    async (ctx, next) => {
      if (ctx.params.id === 'locked') throw new HttpError(423, 'Account locked');
      ctx.state.loadedBy = ctx.params.id;
      await next();
    },
    (ctx) => ctx.json(200, { loadedBy: ctx.state.loadedBy }),
  );

  assert.deepEqual((await request(router, 'GET', '/accounts/a1')).json(), { loadedBy: 'a1' });
  const locked = await request(router, 'GET', '/accounts/locked');
  assert.equal(locked.status, 423);
  assert.deepEqual(locked.json(), { error: 'Account locked' });
});

test('an error middleware can catch errors from further down the chain', async () => {
  const log = [];
  const router = new Router()
    .use(async (ctx, next) => {
      try {
        await next();
      } catch (error) {
        log.push(`caught ${error.message}`);
        ctx.json(503, { error: 'try again later' });
      }
    })
    .use(tracer(log, 'inner'))
    .get('/flaky', async () => {
      await Promise.resolve();
      throw new Error('upstream timeout');
    });

  const response = await request(router, 'GET', '/flaky');

  assert.equal(response.status, 503);
  assert.deepEqual(log, ['inner:before', 'caught upstream timeout']);
});

test('async middleware is awaited before the outer middleware resumes', async () => {
  const log = [];
  const router = new Router()
    .use(tracer(log, 'outer'))
    .use(async (ctx, next) => {
      await new Promise((resolve) => setImmediate(resolve));
      log.push('slow:before');
      await next();
      await new Promise((resolve) => setImmediate(resolve));
      log.push('slow:after');
    })
    .get('/', async (ctx) => {
      await Promise.resolve();
      log.push('handler');
      ctx.text(200, 'done');
    });

  const response = await request(router, 'GET', '/');

  assert.equal(response.body, 'done');
  assert.deepEqual(log, ['outer:before', 'slow:before', 'handler', 'slow:after', 'outer:after']);
});

test('calling next() twice is an error and becomes a 500', async () => {
  let handlerCalls = 0;
  const router = new Router()
    .use(async (ctx, next) => {
      await next();
      await next();
    })
    .get('/twice', (ctx) => {
      handlerCalls += 1;
      ctx.text(200, 'once');
    });

  const response = await request(router, 'GET', '/twice');

  assert.equal(response.status, 500);
  assert.equal(handlerCalls, 1);
});

test('a handler that sets no response leaves the default 404', async () => {
  const router = new Router().get('/quiet', () => {});

  const response = await request(router, 'GET', '/quiet');

  assert.equal(response.status, 404);
});

test('each request gets fresh state and parameters', async () => {
  const router = new Router()
    .use(async (ctx, next) => {
      ctx.state.count = (ctx.state.count ?? 0) + 1;
      await next();
    })
    .get('/n/:value', (ctx) => ctx.json(200, { count: ctx.state.count, value: ctx.params.value }));

  const [first, second] = await Promise.all([request(router, 'GET', '/n/1'), request(router, 'GET', '/n/2')]);

  assert.deepEqual(first.json(), { count: 1, value: '1' });
  assert.deepEqual(second.json(), { count: 1, value: '2' });
});
