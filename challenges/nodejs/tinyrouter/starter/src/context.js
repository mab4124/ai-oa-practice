'use strict';

const { normalizePath } = require('./pattern');
const { Response } = require('./response');

/** Everything a middleware or handler needs about one request. */
class Context {
  /**
   * @param {{ method?: string, url?: string, headers?: Record<string, string> }} req
   */
  constructor(req) {
    const url = new URL(req.url ?? '/', 'http://localhost');
    this.req = req;
    this.method = String(req.method ?? 'GET').toUpperCase();
    this.path = normalizePath(url.pathname);
    this.query = Object.fromEntries(url.searchParams);
    this.headers = req.headers ?? {};
    /** Route parameters, e.g. { id: "42" } for "/users/:id". */
    this.params = {};
    /** Free space for middleware to pass data downstream. */
    this.state = {};
    /** The response sent when the chain finishes. */
    this.response = Response.json(404, { error: 'Not Found' });
  }

  json(status, value) {
    this.response = Response.json(status, value);
    return this.response;
  }

  text(status, text) {
    this.response = Response.text(status, text);
    return this.response;
  }
}

module.exports = { Context };
