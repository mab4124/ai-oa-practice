'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Router, toNodeHandler } = require('../src/index');

/** A stand-in for http.ServerResponse that resolves when end() is called. */
function fakeResponse() {
  const res = { status: undefined, headers: undefined, body: undefined };
  res.done = new Promise((resolve) => {
    res.writeHead = (status, headers) => {
      res.status = status;
      res.headers = headers;
    };
    res.end = (body) => {
      res.body = body;
      resolve();
    };
  });
  return res;
}

test('toNodeHandler writes the status, headers and body', async () => {
  const router = new Router().get('/ping', (ctx) => ctx.json(200, { pong: true }));
  const res = fakeResponse();

  toNodeHandler(router)({ method: 'GET', url: '/ping?x=1', headers: {} }, res);
  await res.done;

  assert.equal(res.status, 200);
  assert.equal(res.headers['content-type'], 'application/json; charset=utf-8');
  assert.equal(res.body, '{"pong":true}');
});
