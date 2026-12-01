'use strict';

/** An error with an HTTP status code. The router turns it into a JSON error response. */
class HttpError extends Error {
  /**
   * @param {number} status HTTP status code (400-599)
   * @param {string} [message] sent to the client as `{ "error": message }`
   */
  constructor(status, message) {
    super(message ?? `HTTP ${status}`);
    this.name = 'HttpError';
    this.status = status;
  }
}

module.exports = { HttpError };
