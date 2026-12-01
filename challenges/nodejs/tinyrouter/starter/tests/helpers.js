'use strict';

/** Sends a request through the router: request(router, 'GET', '/users/1'). */
function request(router, method, url, headers = {}) {
  return router.handle({ method, url, headers });
}

/** A handler that answers 200 with a fixed name, so tests can see which route ran. */
function answer(name) {
  return (ctx) => {
    ctx.json(200, { route: name, params: ctx.params });
  };
}

/** Middleware that records "<name>:before" and "<name>:after" around next(). */
function tracer(log, name) {
  return async (ctx, next) => {
    log.push(`${name}:before`);
    await next();
    log.push(`${name}:after`);
  };
}

module.exports = { answer, request, tracer };
