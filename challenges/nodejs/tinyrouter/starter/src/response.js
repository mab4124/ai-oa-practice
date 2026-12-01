'use strict';

/** A finished HTTP response: status, lower-case header names and a string body. */
class Response {
  constructor(status = 200, headers = {}, body = '') {
    this.status = status;
    this.headers = {};
    for (const [name, value] of Object.entries(headers)) this.setHeader(name, value);
    this.body = body;
  }

  setHeader(name, value) {
    this.headers[String(name).toLowerCase()] = String(value);
    return this;
  }

  getHeader(name) {
    return this.headers[String(name).toLowerCase()];
  }

  /** The body parsed as JSON (for tests and clients). */
  json() {
    return JSON.parse(this.body);
  }

  static json(status, value) {
    return new Response(status, { 'content-type': 'application/json; charset=utf-8' }, JSON.stringify(value));
  }

  static text(status, text) {
    return new Response(status, { 'content-type': 'text/plain; charset=utf-8' }, String(text));
  }
}

module.exports = { Response };
