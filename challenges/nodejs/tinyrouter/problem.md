# TinyRouter: Path Parameters, 405s and Middleware

**Language:** Node.js · **Difficulty:** Medium · **Estimated time:** 50 minutes

## Background

TinyRouter is a small HTTP router with no dependencies. Requests go through
`router.handle({ method, url, headers })`, which resolves with a `Response`; `toNodeHandler`
plugs a router into `http.createServer`.

The first version was written for a health-check endpoint and only does the minimum:

* Routes match only when the request path is exactly the pattern, so `/users/:id` never
  matches anything.
* A request for a known path with the wrong method gets a 404.
* Middleware is a flat list that runs before the handler. `next` does nothing, so code
  "after" `await next()` runs before the handler, a middleware cannot stop the request, and
  route middleware such as an auth guard cannot keep the handler from running.

`README.md` in the repository is the specification for the next version.

## Your task

Implement the routing rules and the middleware model described in `README.md`. Keep the
public API (`Router`, `Context`, `Response`, `HttpError`, `compilePattern`,
`normalizePath`, `toNodeHandler`) compatible.

## Requirements

1. **Path parameters** - `:name` matches exactly one non-empty segment; the value is
   URL-decoded into `ctx.params.name`. Malformed percent-encoding answers 400.
2. **Wildcards** - a final `*` matches the rest of the path, possibly empty, into
   `ctx.params['*']`.
3. **Pattern validation** - a wildcard anywhere but last, or a repeated parameter name,
   throws `TypeError` when the route is registered.
4. **Specificity** - when several routes match, the most specific wins: at the first
   segment where they differ, static text beats a parameter, which beats a wildcard; an
   exact route beats a wildcard that would capture nothing. Equally specific routes keep
   registration order.
5. **405 Method Not Allowed** - if routes match the path but none for the method, answer
   405 `{ "error": "Method Not Allowed" }` with an `Allow` header listing those methods
   once each, sorted and joined with `", "`. Other unmatched requests stay 404.
6. **Middleware ordering** - `async (ctx, next)` functions run as an onion: global
   middleware in registration order, then the route's middleware, then the handler; code
   after `await next()` runs in reverse order once everything further down has finished,
   including for 404 and 405 responses.
7. **Short-circuiting** - a middleware that does not call `next()` ends the request with
   whatever response it set. Calling `next()` twice from one middleware is an error.
8. **Errors** - an error thrown anywhere down the chain rejects the `next()` that led to
   it, so a middleware can catch it; uncaught `HttpError`s become `{ "error": message }`
   with their status, anything else becomes a 500 without details.

## Working on the challenge

* Run the visible tests with **AI OA Practice: Run Tests** (or `oa-practice test`). Tests use
  `node:test` and only built-in modules; there is nothing to install.
* Your submission is also checked against additional tests for decoding, pattern
  validation, specificity, Allow headers and middleware error handling.
* `tests/` and `package.json` are restored to their original contents when your submission
  is evaluated. You may add your own test files.

## Hints for getting started

`src/pattern.js` and `Router.handle` in `src/router.js` are where the work is. Think of
the global middleware, the routing step and the route's own functions as one chain where
each step decides whether to call the next.
