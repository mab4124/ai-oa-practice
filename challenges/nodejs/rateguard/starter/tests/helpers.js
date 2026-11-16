'use strict';

/** Minimal stand-ins for Node's request and response objects. */

function fakeReq({ ip, remoteAddress, headers = {}, url = '/' } = {}) {
  return { ip, headers, url, socket: { remoteAddress } };
}

function fakeRes() {
  const headers = new Map();
  return {
    statusCode: 200,
    body: undefined,
    ended: false,
    setHeader(name, value) {
      headers.set(String(name).toLowerCase(), String(value));
    },
    getHeader(name) {
      return headers.get(String(name).toLowerCase());
    },
    hasHeader(name) {
      return headers.has(String(name).toLowerCase());
    },
    end(body) {
      this.ended = true;
      this.body = body;
    },
    json() {
      return JSON.parse(this.body);
    },
  };
}

/** Send one fake request through `middleware` and report what happened. */
function send(middleware, reqOptions) {
  const req = fakeReq(reqOptions);
  const res = fakeRes();
  let nextCalls = 0;
  middleware(req, res, () => {
    nextCalls += 1;
  });
  return { req, res, nextCalls, passed: nextCalls === 1 };
}

module.exports = { fakeReq, fakeRes, send };
