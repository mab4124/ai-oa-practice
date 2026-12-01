'use strict';

const { Context } = require('./context');
const { HttpError } = require('./errors');
const { compareSpecificity, compilePattern } = require('./pattern');
const { Response } = require('./response');

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

function assertFunctions(functions, what) {
  if (functions.length === 0) throw new TypeError(`${what} needs at least one function`);
  for (const fn of functions) {
    if (typeof fn !== 'function') throw new TypeError(`${what} expects functions, got ${typeof fn}`);
  }
}

/**
 * Runs `middleware` as an onion: each function gets `next`, which runs the rest of the chain
 * and resolves when it has finished. Not calling `next` ends the chain there.
 */
function compose(middleware) {
  return (ctx) => {
    let lastIndex = -1;
    const dispatch = async (index) => {
      if (index <= lastIndex) throw new Error('next() called multiple times');
      lastIndex = index;
      const fn = middleware[index];
      if (fn === undefined) return;
      await fn(ctx, () => dispatch(index + 1));
    };
    return dispatch(0);
  };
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
   * Finds the most specific route for the request. Returns the route and its params, or the
   * methods that would have matched the path when none matches the method.
   */
  resolve(method, path) {
    const candidates = [];
    for (const route of this.routes) {
      const params = route.matcher.match(path);
      if (params !== null) candidates.push({ route, params });
    }
    const forMethod = candidates.filter((c) => c.route.method === method);
    if (forMethod.length > 0) {
      // Array.prototype.sort is stable, so equally specific routes keep registration order.
      forMethod.sort((a, b) => compareSpecificity(a.route.matcher, b.route.matcher));
      return { match: forMethod[0], allowed: [] };
    }
    const allowed = [...new Set(candidates.map((c) => c.route.method))].sort();
    return { match: undefined, allowed };
  }

  /**
   * Handles one request and resolves with its Response. Never rejects.
   * @param {{ method?: string, url?: string, headers?: Record<string, string> }} req
   */
  async handle(req) {
    let ctx;
    try {
      ctx = new Context(req);
    } catch {
      return Response.json(400, { error: 'Bad Request' });
    }
    const endpoint = async (inner) => {
      const { match, allowed } = this.resolve(inner.method, inner.path);
      if (match === undefined) {
        if (allowed.length > 0) {
          inner.json(405, { error: 'Method Not Allowed' }).setHeader('allow', allowed.join(', '));
        } else {
          inner.json(404, { error: 'Not Found' });
        }
        return;
      }
      inner.params = match.params;
      await compose(match.route.handlers)(inner);
    };
    try {
      await compose([...this.middleware, endpoint])(ctx);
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
