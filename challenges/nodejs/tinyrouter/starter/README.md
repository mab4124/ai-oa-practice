# TinyRouter

A small HTTP router for Node.js with Koa-style middleware and no dependencies.

```js
const http = require('node:http');
const { HttpError, Router, toNodeHandler } = require('./src');

const router = new Router()
  .use(async (ctx, next) => {
    const started = Date.now();
    await next();
    console.log(ctx.method, ctx.path, ctx.response.status, `${Date.now() - started} ms`);
  })
  .get('/users/:id', requireLogin, (ctx) => ctx.json(200, { id: ctx.params.id }))
  .get('/static/*', (ctx) => ctx.text(200, `file ${ctx.params['*']}`));

http.createServer(toNodeHandler(router)).listen(3000);
```

## Layout

| Path              | Responsibility |
| ----------------- | -------------- |
| `src/router.js`   | `Router`: route registration, matching, middleware dispatch |
| `src/pattern.js`  | `compilePattern`, `normalizePath`: route patterns and path matching |
| `src/context.js`  | `Context`: method, path, query, headers, params, state, response |
| `src/response.js` | `Response`: status, lower-case headers, string body; `json`/`text` factories |
| `src/errors.js`   | `HttpError` |
| `src/http.js`     | `toNodeHandler`: adapter for `http.createServer` |
| `src/index.js`    | public exports |
| `tests/`          | `node:test` suites (`node --test tests/test_*.js`) |

## Status

Version 0.3 matches static paths only and runs middleware as a flat list. Everything below
is the contract for version 0.4.

## Requests and responses

`router.handle({ method, url, headers })` resolves with a `Response` and never rejects.
The `Context` given to middleware and handlers has `method` (upper case), `path` (no query
string, no trailing slash except for `/`), `query` (an object of strings), `headers`,
`params`, `state` (an empty object per request) and `response`, which starts as
`404 { "error": "Not Found" }`. `ctx.json(status, value)` and `ctx.text(status, text)`
replace the response.

## Route patterns

Routes are registered with `router.get/post/put/patch/delete(pattern, ...functions)` or
`router.route(method, pattern, ...functions)`. A pattern starts with `/`; a trailing slash
is ignored. Each segment is one of:

| Segment  | Matches | Value |
| -------- | ------- | ----- |
| `users`  | exactly that text | - |
| `:id`    | exactly one non-empty segment | `ctx.params.id`, URL-decoded (`a%20b` → `a b`) |
| `*`      | the rest of the path, zero or more segments; only allowed as the last segment | `ctx.params['*']`, URL-decoded, segments joined with `/` (`''` when empty) |

Registering a pattern that does not start with `/`, has a `*` that is not the last
segment, or uses the same parameter name twice throws a `TypeError`. A request whose
parameter contains malformed percent-encoding is answered with a 400 JSON error.

### Which route wins

When several routes match a request path, the **most specific** one handles it. Compare
the patterns segment by segment; at the first segment where they differ, static text beats
a parameter and a parameter beats a wildcard. A pattern that has ended beats a wildcard
that would capture nothing (`/assets` beats `/assets/*` for `/assets`). Routes that are
equally specific are tried in registration order.

```
/docs/index   beats  /docs/:page  beats  /docs/*
/teams/:id    beats  /:org/settings      for /teams/settings
```

### 404 and 405

If no route matches the path, the response is `404 { "error": "Not Found" }`. If routes
match the path but none of them is registered for the request method, the response is
`405 { "error": "Method Not Allowed" }` with an `Allow` header listing the methods of the
matching routes once each, sorted alphabetically and joined with `", "` (for example
`Allow: DELETE, GET, PUT`).

## Middleware

Middleware and route functions have the signature `async (ctx, next) => {}`. They form one
chain, like an onion:

1. global middleware added with `router.use(...)`, in registration order;
2. routing: find the route (or produce the 404 / 405 response) and set `ctx.params`;
3. the route's functions, in the order they were passed; the last one is the handler.

Calling `await next()` runs the rest of the chain and resolves once it has completed, so
code after it runs in reverse order and sees the final `ctx.response`. This also applies to
404 and 405 responses, so a logging middleware sees every request. A function that does
not call `next()` ends the request with the response it set. Calling `next()` more than
once from the same function is an error.

## Errors

An error thrown (or a rejected promise) anywhere down the chain rejects the `next()` call
that led to it, so a middleware can catch it with `try { await next() } catch (e) { ... }`.
If nothing catches it, an `HttpError` becomes `{ "error": message }` with its status, and
any other error becomes `500 { "error": "Internal Server Error" }` without details.
