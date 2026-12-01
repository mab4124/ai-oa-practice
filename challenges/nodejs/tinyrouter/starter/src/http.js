'use strict';

/**
 * Adapts a Router to Node's http module: `http.createServer(toNodeHandler(router))`.
 * Request bodies are not read; handlers that need one can consume `ctx.req.raw`.
 * @param {import('./router').Router} router
 */
function toNodeHandler(router) {
  return (req, res) => {
    const request = { method: req.method, url: req.url, headers: req.headers, raw: req };
    router.handle(request).then(
      (response) => {
        res.writeHead(response.status, response.headers);
        res.end(response.body);
      },
      () => {
        res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('Internal Server Error');
      },
    );
  };
}

module.exports = { toNodeHandler };
