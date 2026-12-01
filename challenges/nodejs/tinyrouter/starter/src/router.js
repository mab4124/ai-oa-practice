'use strict';

const { Context } = require('./context');
const { HttpError } = require('./errors');
const { compilePattern } = require('./pattern');
const { Response } = require('./response');

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

function assertFunctions(functions, what) {
  if (functions.length === 0) throw new TypeError(`${what} needs at least one function`);
  for (const fn of functions) {
    if (typeof fn !== 'function') throw new TypeError(`${what} expects functions, got ${typeof fn}`);
  }
}

class Router {
  constructor() {
    /** @type {Array<{ method: string, matcher: ReturnType<typeof compilePattern>, handlers: Function[] }>} */
    this.routes = [];
    /** @type {Function[]} */
    this.middleware = [];
  }

  /** Adds middleware that runs for every request: `async (ctx, next) => { ... }`. */
  use(...middleware) {
    assertFunctions(middleware, 'use()');
    this.middleware.push(...middleware);
    return this;
  }

  /** Registers `handlers` (route middleware followed by the handler) for `method` and `pattern`. */
  route(method, pattern, ...handlers) {
    const upper = String(method).toUpperCase();
    if (!METHODS.includes(upper)) throw new TypeError(`unsupported method: ${method}`);
    assertFunctions(handlers, `${upper} ${pattern}`);
    this.routes.push({ method: upper, matcher: compilePattern(pattern), handlers });
    return this;
  }

  get(pattern, ...handlers) {
    return this.route('GET', pattern, ...handlers);
  }

  post(pattern, ...handlers) {
    return this.route('POST', pattern, ...handlers);
  }

  put(pattern, ...handlers) {
    return this.route('PUT', pattern, ...handlers);
  }

  patch(pattern, ...handlers) {
    return this.route('PATCH', pattern, ...handlers);
  }

  delete(pattern, ...handlers) {
    return this.route('DELETE', pattern, ...handlers);
  }

  /**
   * Handles one request and resolves with its Response. Never rejects.
   * @param {{ method?: string, url?: string, headers?: Record<string, string> }} req
   */
  async handle(req) {
    const ctx = new Context(req);
    const noop = async () => {};
    try {
      for (const middleware of this.middleware) await middleware(ctx, noop);
      const route = this.routes.find((r) => r.method === ctx.method && r.matcher.match(ctx.path) !== null);
      if (route) {
        ctx.params = route.matcher.match(ctx.path);
        for (const handler of route.handlers) await handler(ctx, noop);
      }
    } catch (error) {
      ctx.response = errorResponse(error);
    }
    return ctx.response;
  }
}

function errorResponse(error) {
  if (error instanceof HttpError) return Response.json(error.status, { error: error.message });
  return Response.json(500, { error: 'Internal Server Error' });
}

module.exports = { Router, METHODS };
