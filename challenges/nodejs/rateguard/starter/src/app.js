'use strict';

const http = require('node:http');
const { createRateLimiter } = require('./middleware/rateLimiter');

const DEFAULT_RATE_LIMIT = { algorithm: 'sliding-window', limit: 60, windowMs: 60_000 };

/**
 * Build a request handler for `http.createServer` with rate limiting in front of a tiny
 * JSON API. It exists to show how the middleware is wired into a real server and is used
 * by the integration-style middleware tests.
 */
function createApp(options = {}) {
  const limiter = createRateLimiter(options.rateLimit || DEFAULT_RATE_LIMIT);

  function route(req, res) {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ ok: true, path: req.url }));
  }

  return function handle(req, res) {
    limiter(req, res, () => route(req, res));
  };
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  http.createServer(createApp()).listen(port, () => {
    console.log(`rateguard demo listening on http://localhost:${port}`);
  });
}

module.exports = { createApp, DEFAULT_RATE_LIMIT };
